/**
 * 同步冲突（task-urq7b，规则 ~/.dispatch/run/cn-dispatcher/queue/urq7b-sync-spec.md）：在内存里接、按笔画编号合笔迹、真冲突留副本和记录、
 * 失败和冲突都不碰没变的文件（不然搜索按修改时间认文件、整个重建索引）、备份记录只留最近 3 次、换工作区被打断接着做完
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { parseConflict } from '@cn/format'
import { commitAll, git, GitBusyError, pruneBackups, status, sync } from '../src'

let root: string
let a: string
let b: string
let bare: string

async function clone(to: string, name = 'Test', email = 'test@example.com') {
  await git(root, ['clone', '-q', bare, to])
  await git(to, ['config', 'user.name', name])
  await git(to, ['config', 'user.email', email])
}
function put(dir: string, rel: string, text: string | Buffer) {
  mkdirSync(join(dir, rel, '..'), { recursive: true })
  writeFileSync(join(dir, rel), text)
}
const read = (dir: string, rel: string) => readFileSync(join(dir, rel), 'utf8')

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'cn-conflict-'))
  bare = join(root, 'remote.git')
  await git(root, ['init', '-q', '--bare', '-b', 'main', bare])
  a = join(root, 'mac')
  b = join(root, 'ipad')
  await clone(a)
  put(a, '旅行.md', '第一段\n\n第二段\n')
  await commitAll(a, '第一次')
  await git(a, ['push', '-q', '-u', 'origin', 'main'])
  // 另一台是 iPad：署名照 iPad 版（名字（iPad）、ipad@canvas-notes.local）
  await clone(b, '小明（iPad）', 'ipad@canvas-notes.local')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const stroke = (id: string, g: string) => `{"id":"${id}","g":"${g}","pen":"pen","c":"#1d2421","p":"0,0,250,500,0;100,100,250,500,8"}`
const strokes = (text: string) => text.split('\n').filter((l) => l.startsWith('{"id"')).length

/** 库里每个文件（不含 .git）的修改时间 */
function mtimes(dir: string): Map<string, number> {
  const m = new Map<string, number>()
  for (const f of readdirSync(dir, { recursive: true }) as string[]) {
    if (f === '.git' || f.startsWith('.git/')) continue
    const st = statSync(join(dir, f))
    if (st.isFile()) m.set(f, st.mtimeMs)
  }
  return m
}
const changed = (x: Map<string, number>, y: Map<string, number>) => [...new Set([...x.keys(), ...y.keys()])].filter((k) => x.get(k) !== y.get(k)).sort()

it('用户那次的形状：md 两边改的是挨着的两行，笔迹分叉点 54 笔、Mac 擦掉 50 笔、iPad 加 14 笔：同步成功、不算冲突、合出 18 笔，两台一样', async () => {
  const ink = '附件/调研/情绪识别调研/笔迹.ink'
  const md = '调研/情绪识别调研.md'
  const base = ['{"ink":1}']
  let n = 0
  for (let g = 1; g <= 6; g++) {
    base.push(`{"g":"ga00000${g}","x":10,"y":20}`)
    for (let i = 0; i < 9; i++) base.push(stroke(`s${String(n++).padStart(7, '0')}`, `ga00000${g}`))
  }
  const text = '# 情绪识别调研\n\n## 要读的论文\n\n- 多模态\n- 压力检测\n\n## 手写\n\n（见白板）\n\n## 下一步\n\n先把数据集下下来。\n'
  put(a, md, text)
  put(a, ink, base.join('\n') + '\n')
  await commitAll(a, '分叉点')
  await git(a, ['push', '-q'])
  await git(b, ['pull', '-q'])
  expect(strokes(read(a, ink))).toBe(54)
  // Mac：AI 把手写转成文字，擦掉 50 笔（只留第 1 组的前 4 笔，另 5 个组行跟着删），手写那段换成字、论文那段第二行加了字
  const kept = base.filter((l) => (!l.startsWith('{"id"') || /"id":"s000000[0-3]"/.test(l)) && (!l.startsWith('{"g"') || l.includes('ga000001')))
  put(a, ink, kept.join('\n') + '\n')
  put(a, md, text.replace('（见白板）', '- 先看公开数据集的标注方式').replace('- 压力检测', '- 压力检测（手表）'))
  await commitAll(a, 'AI 把手写转成文字')
  put(a, md, read(a, md).replace('先把数据集', '周末先把数据集'))
  await commitAll(a, 'Mac 又改了下一步')
  // iPad：论文那段第一行改了（和 Mac 改的那行挨着，Git 按行合会说冲突），新加一组 14 笔
  put(b, md, text.replace('- 多模态', '- 多模态情绪识别综述'))
  await commitAll(b, 'iPad：更新 1 个文件')
  put(b, ink, [...base, '{"g":"gb000001","x":50,"y":60}', ...Array.from({ length: 14 }, (_, i) => stroke(`t${String(i).padStart(7, '0')}`, 'gb000001'))].join('\n') + '\n')
  await commitAll(b, 'iPad：笔迹')
  await git(b, ['push', '-q'])

  const r = await sync(a)
  expect(r).toMatchObject({ kind: 'ok', pulled: 2, pushed: true, conflicts: [] })
  const merged = read(a, ink)
  expect(strokes(merged)).toBe(18)
  expect(merged.split('\n').filter((l) => l.startsWith('{"g"'))).toEqual(['{"g":"ga000001","x":10,"y":20}', '{"g":"gb000001","x":50,"y":60}'])
  expect(read(a, md)).toBe('# 情绪识别调研\n\n## 要读的论文\n\n- 多模态情绪识别综述\n- 压力检测（手表）\n\n## 手写\n\n- 先看公开数据集的标注方式\n\n## 下一步\n\n周末先把数据集下下来。\n')
  expect(existsSync(join(a, '.canvas-notes'))).toBe(false)
  expect(await status(a)).toEqual([])
  await git(b, ['pull', '-q'])
  expect(read(b, ink)).toBe(merged)
  expect(read(b, md)).toBe(read(a, md))
})

it('真冲突、取不到远程：同步前后没变的文件一个都不碰（修改时间不变，搜索不会整个重算）；.git 里不留备份记录', async () => {
  for (let i = 0; i < 6; i++) put(a, `本机/第${i}篇.md`, `本机写的第 ${i} 篇\n`)
  await commitAll(a, '本机写了 6 篇')
  put(b, '另一台.md', '另一台写的\n')
  put(b, '旅行.md', '第一段 iPad\n\n第二段\n')
  await commitAll(b, 'iPad 改了')
  await git(b, ['push', '-q'])
  put(a, '旅行.md', '第一段 Mac\n\n第二段\n')
  await commitAll(a, 'Mac 改了')
  await new Promise((r) => setTimeout(r, 30))

  // 取不到远程：一个文件都不写
  const url = (await git(a, ['remote', 'get-url', 'origin'])).trim()
  await git(a, ['remote', 'set-url', 'origin', join(root, '没有这个.git')])
  const t0 = mtimes(a)
  await expect(sync(a)).rejects.toThrow()
  expect(changed(t0, mtimes(a))).toEqual([])
  await git(a, ['remote', 'set-url', 'origin', url])

  // 有真冲突：只写真变了的（冲突那篇、副本、记录、另一台新写的），本机那 6 篇不碰
  const t1 = mtimes(a)
  const r = await sync(a)
  if (r.kind !== 'ok') throw new Error(r.kind)
  const c = r.conflicts[0]!
  expect(changed(t1, mtimes(a))).toEqual([c.record, c.copy, '另一台.md', '旅行.md'].sort())
  expect(read(a, '旅行.md')).toBe('第一段 iPad\n\n第二段\n')
  expect(parseConflict(read(a, c.record))).toMatchObject({ keptFrom: { device: 'iPad', subject: 'iPad 改了' }, copyFrom: { device: 'Mac', subject: 'Mac 改了' } })
  expect((await git(a, ['for-each-ref', 'refs/canvas-notes/'])).trim()).toBe('')
})

it('同一篇本机接连改了三次、每次都和远程撞：只出一份副本，是本机最后那一版；本机后来改回去了就没有冲突', async () => {
  put(b, '旅行.md', '第一段 iPad\n\n第二段\n')
  await commitAll(b, 'iPad')
  await git(b, ['push', '-q'])
  for (const v of ['一', '二', '三']) {
    put(a, '旅行.md', `第一段 Mac ${v}\n\n第二段\n`)
    await commitAll(a, `Mac ${v}`)
  }
  const r = await sync(a)
  if (r.kind !== 'ok') throw new Error()
  expect(r.conflicts).toHaveLength(1)
  expect(read(a, r.conflicts[0]!.copy)).toBe('第一段 Mac 三\n\n第二段\n')
  expect(readdirSync(a).filter((f) => f.startsWith('旅行'))).toHaveLength(2)

  // 改了又改回去：两头看没冲突
  put(b, '旅行.md', '第一段 iPad 又改\n\n第二段\n')
  await commitAll(b, 'iPad 2')
  await git(b, ['pull', '-q', '--rebase'])
  await git(b, ['push', '-q'])
  put(a, '旅行.md', '第一段 Mac 临时\n\n第二段\n')
  await commitAll(a, 'Mac 临时')
  put(a, '旅行.md', '第一段 iPad\n\n第二段\n')
  await commitAll(a, 'Mac 改回去')
  const r2 = await sync(a)
  expect(r2).toMatchObject({ kind: 'ok', conflicts: [] })
  expect(read(a, '旅行.md')).toBe('第一段 iPad 又改\n\n第二段\n')
})

it('图片两边都改了：原处远程的，这台的另存「封面（Mac …）.png」；一边删一边改：留改过的、不算冲突', async () => {
  put(a, '封面.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]))
  put(a, '要删的.md', '原来的\n')
  await commitAll(a, '图')
  await git(a, ['push', '-q'])
  await git(b, ['pull', '-q'])
  put(b, '封面.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 9, 9, 9]))
  rmSync(join(b, '要删的.md'))
  await commitAll(b, 'iPad 换图、删一篇')
  await git(b, ['push', '-q'])
  put(a, '封面.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 7, 7, 7, 7]))
  put(a, '要删的.md', '原来的，Mac 又加了一句\n')
  await commitAll(a, 'Mac 换图、改那篇')
  const r = await sync(a)
  if (r.kind !== 'ok') throw new Error()
  expect(r.conflicts.map((c) => [c.kind, c.path])).toEqual([['file', '封面.png']])
  expect([...readFileSync(join(a, '封面.png'))]).toEqual([0x89, 0x50, 0x4e, 0x47, 0, 9, 9, 9])
  expect(r.conflicts[0]!.copy).toMatch(/^封面（Mac \d\d-\d\d \d\d-\d\d）\.png$/)
  expect([...readFileSync(join(a, r.conflicts[0]!.copy))]).toEqual([0x89, 0x50, 0x4e, 0x47, 7, 7, 7, 7])
  expect(read(a, '要删的.md')).toBe('原来的，Mac 又加了一句\n')
})

it('笔迹真冲突（同一笔两边改了不同颜色、一边改一边擦）：原处按编号合好的，这台那份存在记录旁边，不出看得见的副本', async () => {
  const ink = '附件/白板/笔迹.ink'
  const s = (id: string, c: string, t: number) => `{"id":"${id}","g":"g1","pen":"pen","c":"${c}","t":${t},"p":"0,0,250,500,0"}`
  put(a, ink, ['{"ink":1}', '{"g":"g1","x":0,"y":0}', s('s1', '#1d2421', 1), s('s2', '#1d2421', 1)].join('\n') + '\n')
  await commitAll(a, '笔迹')
  await git(a, ['push', '-q'])
  await git(b, ['pull', '-q'])
  put(b, ink, ['{"ink":1}', '{"g":"g1","x":0,"y":0}', s('s1', '#1e4aa4', 5), s('s2', '#9f2323', 5)].join('\n') + '\n')
  await commitAll(b, 'iPad 改色')
  await git(b, ['push', '-q'])
  const mine = ['{"ink":1}', '{"g":"g1","x":0,"y":0}', s('s1', '#12805a', 3)].join('\n') + '\n'
  put(a, ink, mine)
  await commitAll(a, 'Mac 改色、擦掉一笔')
  const r = await sync(a)
  if (r.kind !== 'ok') throw new Error()
  expect(r.conflicts).toHaveLength(1)
  const c = r.conflicts[0]!
  expect(c.kind).toBe('ink')
  expect(c.copy).toMatch(/^\.canvas-notes\/冲突\/[0-9a-z]{8}\.ink$/)
  expect(read(a, c.copy)).toBe(mine)
  // 原处：s1 取后改的（iPad t=5），s2 一边擦一边改留改过的
  expect(read(a, ink)).toContain('"id":"s1","g":"g1","pen":"pen","c":"#1e4aa4"')
  expect(read(a, ink)).toContain('"id":"s2","g":"g1","pen":"pen","c":"#9f2323"')
  expect(readdirSync(join(a, '附件', '白板'))).toEqual(['笔迹.ink'])
})

it('本机改了没提交：同步先提交它再接，两边改的不是同一句就都留下', async () => {
  put(b, '旅行.md', '第一段\n\n第二段 iPad\n')
  await commitAll(b, 'iPad')
  await git(b, ['push', '-q'])
  // 本机改了没提交：同步先提交它
  put(a, '旅行.md', '第一段 Mac\n\n第二段\n')
  const r = await sync(a)
  expect(r).toMatchObject({ kind: 'ok', conflicts: [] })
  expect(read(a, '旅行.md')).toBe('第一段 Mac\n\n第二段 iPad\n')
})

it('备份记录：同步成功后 recover-<时间> 只留最近 3 次；以前版本的 stuck-<时间> 不动', async () => {
  const head = (await git(a, ['rev-parse', 'HEAD'])).trim()
  const refs = ['recover-20261201-100000', 'recover-20261202-100000', 'recover-20261203-100000', 'recover-20261204-100000', 'recover-20261205-100000', 'stuck-20261126-164300', 'stuck-20261127-090000']
  await git(a, ['update-ref', '--stdin'], { input: refs.flatMap((g) => ['orig', 'worktree', 'head', 'onto'].map((k) => `update refs/canvas-notes/${g}/${k} ${head}`)).join('\n') + '\n' })
  put(a, '新的.md', '新的\n')
  expect((await sync(a)).kind).toBe('ok')
  const left = (await git(a, ['for-each-ref', '--format=%(refname)', 'refs/canvas-notes/'])).trim().split('\n')
  expect([...new Set(left.map((r) => r.split('/')[2]))]).toEqual(['recover-20261203-100000', 'recover-20261204-100000', 'recover-20261205-100000', 'stuck-20261126-164300', 'stuck-20261127-090000'])
  expect(left).toHaveLength(20)
  expect(await pruneBackups(a)).toBe(0)
})

it('换工作区被打断（换完、分支还没挪，进程没了）：下一次提交前照记号挪好分支，不把远程的改动当成本机改的反着提交', async () => {
  put(b, '另一台.md', '另一台写的\n')
  await commitAll(b, 'iPad 写了一篇')
  await git(b, ['push', '-q'])
  await git(a, ['fetch', '-q'])
  const before = (await git(a, ['rev-parse', 'HEAD'])).trim()
  const after = (await git(a, ['rev-parse', 'origin/main'])).trim()
  // 照 applySync 的样子：记号、工作区和暂存区换成 after，分支没挪；记号上的进程已经没了
  const gone = spawn('/usr/bin/true')
  await new Promise((r) => gone.on('exit', r))
  writeFileSync(join(a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: gone.pid, since: Date.now() - 1000, branch: 'main', before, after, at: Date.now() }))
  await git(a, ['read-tree', '-m', '-u', before, after])
  expect((await git(a, ['status', '--porcelain'])).trim()).not.toBe('')
  put(a, '本机新的.md', '本机\n')
  await commitAll(a, '本机新写一篇')
  expect((await git(a, ['log', '--format=%s', '-3'])).trim().split('\n')).toEqual(['本机新写一篇', 'iPad 写了一篇', '第一次'])
  expect((await git(a, ['show', '--name-only', '--format=', 'HEAD'])).trim()).toBe('本机新的.md')
  expect(existsSync(join(a, '.git', 'canvas-notes-sync.json'))).toBe(false)
})

it('别的进程正在换工作区（画布今日来提交时，画布笔记的同步正换到一半）：报「正在同步」，不提交', async () => {
  const head = (await git(a, ['rev-parse', 'HEAD'])).trim()
  const other = spawn('/bin/sleep', ['20'])
  try {
    writeFileSync(join(a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: other.pid, since: Date.now(), branch: 'main', before: head, after: head, at: Date.now() }))
    put(a, '勾一条.md', '- [x] 买菜\n')
    const e = await commitAll(a, '画布今日').catch((x: unknown) => x)
    expect(e).toBeInstanceOf(GitBusyError)
    expect((e as GitBusyError).why).toBe('syncing')
  } finally {
    other.kill()
  }
})

const readAt = (files: Record<string, { page: number; at: number }>) =>
  JSON.stringify({ files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, { page: v.page, at: v.at, by: 'canvas-notes' }])) }, null, 2) + '\n'

it('应用的状态文件：两台各翻了不同的 PDF、同一份两边都翻了，左栏两边改了不同的键：同步不算冲突、不出副本，按条合（同一份取新的）', async () => {
  put(a, '.canvas-notes/读到哪.json', readAt({ '课程/a.pdf': { page: 1, at: 1000 }, '课程/c.pdf': { page: 1, at: 1000 } }))
  put(a, '.canvas-notes/左栏.json', JSON.stringify({ 排序: '名字', 收起: [] }, null, 2) + '\n')
  await commitAll(a, '状态')
  await git(a, ['push', '-q'])
  await git(b, ['pull', '-q'])
  put(b, '.canvas-notes/读到哪.json', readAt({ '课程/a.pdf': { page: 1, at: 1000 }, '课程/b.pdf': { page: 7, at: 3000 }, '课程/c.pdf': { page: 9, at: 5000 } }))
  put(b, '.canvas-notes/左栏.json', JSON.stringify({ 排序: '名字', 收起: ['课程'] }, null, 2) + '\n')
  await commitAll(b, 'iPad 翻页')
  await git(b, ['push', '-q'])
  put(a, '.canvas-notes/读到哪.json', readAt({ '课程/a.pdf': { page: 5, at: 2000 }, '课程/c.pdf': { page: 3, at: 4000 } }))
  put(a, '.canvas-notes/左栏.json', JSON.stringify({ 排序: '修改时间', 收起: [] }, null, 2) + '\n')
  await commitAll(a, 'Mac 翻页')
  const r = await sync(a)
  expect(r).toMatchObject({ kind: 'ok', pushed: true, conflicts: [] })
  expect(JSON.parse(read(a, '.canvas-notes/读到哪.json')).files).toEqual({
    '课程/a.pdf': { page: 5, at: 2000, by: 'canvas-notes' },
    '课程/b.pdf': { page: 7, at: 3000, by: 'canvas-notes' },
    '课程/c.pdf': { page: 9, at: 5000, by: 'canvas-notes' },
  })
  expect(JSON.parse(read(a, '.canvas-notes/左栏.json'))).toEqual({ 排序: '修改时间', 收起: ['课程'] })
  expect(readdirSync(join(a, '.canvas-notes')).sort()).toEqual(['左栏.json', '读到哪.json'])
})
