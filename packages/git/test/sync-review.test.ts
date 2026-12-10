/**
 * 同步改写的审查返修（task-urq7b，审查报告 ~/.dispatch/run/cn-dispatcher/sync-review/审查报告.md）：
 * - 第 1 条：改名加冲突时本机那句不丢（B2 本机先改后改名、B4 远程改名又改），本机那次提交的内容进副本、推上去；
 * - 第 3 条：写工作区时被 kill -9（断电、强制退出）：下次打开把被杀的 git 留下的锁挪走、写了一半的文件补完、分支挪过去，
 *   不把半截文件当成改动提交（A1、A2 是造出来的现场，「真杀」那条用真 git、真 kill -9）；
 * - 第 4 条：两台各建同名笔记（没有共同祖先）按冲突出副本，不首尾接成一篇（B1）；
 * - 第 5 条：同步一开头就记号，别的进程这时不提交；算合并时分支被挪了（终端里提交）就重新算；
 * - 同步开头查 Git 版本，不够直接报。
 * B3、B5 是审查时验证过没问题的两种，留着防回退。
 */
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseConflict } from '@cn/format'
import { busyNowSync, commitAll, git, GitBusyError, parseGitVersion, status, sync } from '../src'
import { putBig } from './stuck-lib'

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
const all = (dir: string) => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => !f.startsWith('.git') && statSync(join(dir, f)).isFile()).sort()
const mds = (dir: string) => all(dir).filter((f) => f.endsWith('.md'))
const rev = async (dir: string, r: string) => (await git(dir, ['rev-parse', r])).trim()
/** 一个已经退出的进程号（断电、被杀以后记号上的进程） */
const deadPid = () =>
  new Promise<number>((res) => {
    const c = spawn('true')
    c.on('exit', () => res(c.pid!))
  })
const sha = (file: string) => createHash('sha1').update(readFileSync(file)).digest('hex')

const TRAVEL = '第一段。\n\n第二段，去冰岛。\n\n第三段。\n'
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'cn-review-'))
  bare = join(root, 'remote.git')
  await git(root, ['init', '-q', '--bare', '-b', 'main', bare])
  a = join(root, 'mac')
  b = join(root, 'ipad')
  await clone(a)
  put(a, '旅行.md', TRAVEL)
  put(a, '长文.md', Array.from({ length: 50 }, (_, i) => `第${i}段。`).join('\n\n') + '\n')
  await commitAll(a, '第一次')
  await git(a, ['push', '-q', '-u', 'origin', 'main'])
  await clone(b, '小明（iPad）', 'ipad@canvas-notes.local')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('第 1 条：改名加冲突，本机那句不丢', () => {
  it('B2 本机第 1 次提交改了一句（和远程同一句冲突），第 2 次提交把这篇改名：新名字上是合好的，本机那句在副本里，旧名字不再冒出来', async () => {
    put(b, '旅行.md', TRAVEL.replace('冰岛', '挪威'))
    await commitAll(b, 'iPad 改')
    await git(b, ['push', '-q'])
    put(a, '旅行.md', TRAVEL.replace('冰岛', '芬兰（Mac 写的）'))
    await commitAll(a, 'Mac 改')
    await git(a, ['mv', '旅行.md', '北欧旅行.md'])
    await commitAll(a, 'Mac 改名')
    const r = await sync(a)
    expect(r).toMatchObject({ kind: 'ok', pushed: true })
    if (r.kind !== 'ok') throw new Error('没同步')
    expect(r.conflicts).toHaveLength(1)
    const c = r.conflicts[0]!
    expect(c).toMatchObject({ kind: 'md', path: '北欧旅行.md' })
    expect(c.copy).toMatch(/^北欧旅行（Mac \d\d-\d\d \d\d-\d\d）\.md$/)
    expect(mds(a)).toEqual(['北欧旅行.md', c.copy, '长文.md'].sort())
    expect(read(a, '北欧旅行.md')).toBe(TRAVEL.replace('冰岛', '挪威'))
    expect(read(a, c.copy)).toBe(TRAVEL.replace('冰岛', '芬兰（Mac 写的）'))
    expect(parseConflict(read(a, c.record))).toMatchObject({ kind: 'md', path: '北欧旅行.md', copy: c.copy })
    // iPad 拉下来：改名、副本、记录都在
    await git(b, ['pull', '-q'])
    expect(mds(b)).toEqual(mds(a))
  })

  it('B4 远程把这篇改名并改了一句，本机只改了同一句：以前本机这次提交整个丢掉、推都不推；现在本机那句进副本，推上去', async () => {
    await git(b, ['mv', '旅行.md', '北欧旅行.md'])
    put(b, '北欧旅行.md', TRAVEL.replace('冰岛', '挪威'))
    await commitAll(b, 'iPad 改名并改')
    await git(b, ['push', '-q'])
    put(a, '旅行.md', TRAVEL.replace('冰岛', '芬兰（Mac 写的）'))
    await commitAll(a, 'Mac 改')
    const r = await sync(a)
    expect(r).toMatchObject({ kind: 'ok', pushed: true })
    if (r.kind !== 'ok') throw new Error('没同步')
    expect(r.conflicts.map((c) => c.path)).toEqual(['北欧旅行.md'])
    const copy = r.conflicts[0]!.copy
    expect(mds(a)).toEqual(['北欧旅行.md', copy, '长文.md'].sort())
    expect(read(a, copy)).toContain('芬兰（Mac 写的）')
    expect(read(a, '北欧旅行.md')).toContain('挪威')
    await git(b, ['pull', '-q'])
    expect(read(b, copy)).toContain('芬兰（Mac 写的）')
  })

  it('B5 本机改一句后又改别处（两次提交），远程改同一句：只出一份副本，副本里两处本机的改动都在', async () => {
    put(b, '旅行.md', TRAVEL.replace('冰岛', '挪威'))
    await commitAll(b, 'iPad 改')
    await git(b, ['push', '-q'])
    put(a, '旅行.md', TRAVEL.replace('冰岛', '芬兰'))
    await commitAll(a, 'Mac 改1')
    put(a, '旅行.md', TRAVEL.replace('冰岛', '芬兰').replace('第三段。', '第三段，Mac 加的。'))
    await commitAll(a, 'Mac 改2')
    const r = await sync(a)
    if (r.kind !== 'ok') throw new Error('没同步')
    expect(r.conflicts).toHaveLength(1)
    expect(read(a, r.conflicts[0]!.copy)).toBe(TRAVEL.replace('冰岛', '芬兰').replace('第三段。', '第三段，Mac 加的。'))
    expect(read(a, '旅行.md')).toBe(TRAVEL.replace('冰岛', '挪威').replace('第三段。', '第三段，Mac 加的。'))
  })

  it('B3 本机加文件「资料」，远程加文件夹「资料/a.md」：两样都在，不丢东西', async () => {
    put(b, '资料/a.md', 'iPad\n')
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    put(a, '资料', 'Mac 的文件\n')
    await commitAll(a, 'Mac')
    expect(await sync(a)).toMatchObject({ kind: 'ok', pushed: true })
    expect(read(a, '资料/a.md')).toBe('iPad\n')
    const mine = all(a).filter((f) => f.startsWith('资料~'))
    expect(mine).toHaveLength(1)
    expect(read(a, mine[0]!)).toBe('Mac 的文件\n')
  })
})

describe('第 4 条：两台各建同名的一篇（没有共同祖先）', () => {
  it('B1 两台各自从模板新建同名日记：不首尾接成一篇，原处是远程那份、这台的另存副本', async () => {
    const tpl = '# 12 月 10 日\n\n## 今天要做\n\n## 记录\n'
    const ipad = tpl.replace('## 记录\n', '## 记录\n\niPad 上写的。\n')
    const mac = tpl.replace('## 今天要做\n', '## 今天要做\n\n- 买菜\n')
    put(b, '日记/2026-12-10.md', ipad)
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    put(a, '日记/2026-12-10.md', mac)
    await commitAll(a, 'Mac')
    const r = await sync(a)
    if (r.kind !== 'ok') throw new Error('没同步')
    expect(r.conflicts).toMatchObject([{ kind: 'md', path: '日记/2026-12-10.md' }])
    expect(read(a, '日记/2026-12-10.md')).toBe(ipad)
    expect(read(a, r.conflicts[0]!.copy)).toBe(mac)
    expect(read(a, '日记/2026-12-10.md').match(/# 12 月 10 日/g)).toHaveLength(1)
  })

  it('两台各自新建同名笔迹：原处是两边的笔都在（编号不撞），这台那份存在记录旁边，记一处冲突', async () => {
    const stroke = (id: string) => `{"id":"${id}","g":"g1","pen":"pen","c":"#1d2421","p":"0,0,250,500,0;100,100,250,500,8"}`
    const ink = '附件/白板/笔迹.ink'
    put(b, ink, ['{"ink":1}', '{"g":"g1","x":0,"y":0}', stroke('sipad001')].join('\n') + '\n')
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    put(a, ink, ['{"ink":1}', '{"g":"g1","x":0,"y":0}', stroke('smac0001')].join('\n') + '\n')
    await commitAll(a, 'Mac')
    const r = await sync(a)
    if (r.kind !== 'ok') throw new Error('没同步')
    expect(r.conflicts).toMatchObject([{ kind: 'ink', path: ink }])
    expect(read(a, ink)).toContain('sipad001')
    expect(read(a, ink)).toContain('smac0001')
    expect(read(a, r.conflicts[0]!.copy)).toContain('smac0001')
    expect(read(a, r.conflicts[0]!.copy)).not.toContain('sipad001')
  })

  it('一边新建的是空的：用另一边，不算冲突', async () => {
    put(b, '空.md', '')
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    put(a, '空.md', '本机写了字\n')
    await commitAll(a, 'Mac')
    const r = await sync(a)
    expect(r).toMatchObject({ kind: 'ok', conflicts: [] })
    expect(read(a, '空.md')).toBe('本机写了字\n')
  })
})

describe('第 3 条：写工作区时被强制杀掉', () => {
  it('A1 造出来的现场（index.lock 留着、前面的已是新版、长文写了一半、暂存区还是旧的）：下次提交前补完，锁挪走不删，什么都不当成改动提交，再同步两边一样', async () => {
    put(b, '旅行.md', '第一段 iPad\n\n第二段\n')
    const full = Array.from({ length: 50 }, (_, i) => `第${i}段 iPad 改了。`).join('\n\n') + '\n'
    put(b, '长文.md', full)
    await commitAll(b, 'iPad 改')
    await git(b, ['push', '-q'])
    await git(a, ['fetch', '-q'])
    const from = await rev(a, 'HEAD')
    const to = await rev(a, 'origin/main')
    const gitDir = join(a, '.git')
    writeFileSync(join(gitDir, 'canvas-notes-sync.json'), JSON.stringify({ pid: await deadPid(), since: 1, branch: 'main', before: from, after: to, at: Date.now() - 1000 }))
    copyFileSync(join(gitDir, 'index'), join(gitDir, 'index.lock'))
    put(a, '旅行.md', read(b, '旅行.md'))
    put(a, '长文.md', full.slice(0, Math.floor(full.length / 3)))

    expect(await commitAll(a, '自动提交')).toBeNull()
    expect(existsSync(join(gitDir, 'index.lock'))).toBe(false)
    expect(existsSync(join(gitDir, 'canvas-notes-sync.json'))).toBe(false)
    // 锁挪进 .git/cn-stale-locks/<时间>/，不删
    const moved = readdirSync(join(gitDir, 'cn-stale-locks'), { recursive: true }) as string[]
    expect(moved.some((m) => m.endsWith('index.lock'))).toBe(true)
    expect(read(a, '长文.md')).toBe(full)
    expect(await status(a)).toEqual([])
    expect(await rev(a, 'HEAD')).toBe(to)
    expect(await sync(a)).toMatchObject({ kind: 'ok', pushed: false })
    expect(await rev(b, 'HEAD')).toBe(await rev(a, 'HEAD'))
  })

  it('A2 写了一半的是远程新加的一篇：补成整篇，不拼成 46 段', async () => {
    const full = Array.from({ length: 30 }, (_, i) => `新的第${i}段。`).join('\n\n') + '\n'
    put(b, '新篇.md', full)
    await commitAll(b, 'iPad 新篇')
    await git(b, ['push', '-q'])
    await git(a, ['fetch', '-q'])
    const from = await rev(a, 'HEAD')
    const to = await rev(a, 'origin/main')
    writeFileSync(join(a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: await deadPid(), since: 1, branch: 'main', before: from, after: to, at: Date.now() - 1000 }))
    put(a, '新篇.md', full.slice(0, Math.floor(full.length / 2)))
    expect(await commitAll(a, '自动提交')).toBeNull()
    expect(await sync(a)).toMatchObject({ kind: 'ok', pushed: false, conflicts: [] })
    expect(read(a, '新篇.md')).toBe(full)
    expect(await rev(a, 'HEAD')).toBe(to)
  })

  it('被杀的这一会儿编辑器存了要换的那篇（不是新版、不是旧版、也不是新版的开头）：和远程那版按段合，两边改的都在，不把远程那句改回去', async () => {
    put(b, '旅行.md', TRAVEL.replace('冰岛', '挪威'))
    await commitAll(b, 'iPad 改')
    await git(b, ['push', '-q'])
    await git(a, ['fetch', '-q'])
    writeFileSync(join(a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: await deadPid(), since: 1, branch: 'main', before: await rev(a, 'HEAD'), after: await rev(a, 'origin/main'), at: Date.now() - 1000 }))
    put(a, '旅行.md', TRAVEL.replace('第三段。', '第三段，刚刚在编辑器里加的。'))
    await commitAll(a, '自动提交')
    expect(await rev(a, 'HEAD~1')).toBe(await rev(a, 'origin/main'))
    expect(read(a, '旅行.md')).toBe(TRAVEL.replace('冰岛', '挪威').replace('第三段。', '第三段，刚刚在编辑器里加的。'))
    expect(mds(a)).toEqual(['旅行.md', '长文.md'])
    expect((await git(a, ['diff', 'HEAD~1', 'HEAD', '--stat'])).trim()).toMatch(/旅行\.md \| 2 \+-/)
  })

  it('被杀的这一会儿编辑器存的那句和远程改的是同一句：原处是远程那版，编辑器存的另存冲突副本', async () => {
    put(b, '旅行.md', TRAVEL.replace('冰岛', '挪威'))
    await commitAll(b, 'iPad 改')
    await git(b, ['push', '-q'])
    await git(a, ['fetch', '-q'])
    writeFileSync(join(a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: await deadPid(), since: 1, branch: 'main', before: await rev(a, 'HEAD'), after: await rev(a, 'origin/main'), at: Date.now() - 1000 }))
    put(a, '旅行.md', TRAVEL.replace('冰岛', '瑞典'))
    await commitAll(a, '自动提交')
    expect(read(a, '旅行.md')).toBe(TRAVEL.replace('冰岛', '挪威'))
    const copies = mds(a).filter((f) => f.startsWith('旅行（冲突'))
    expect(copies).toHaveLength(1)
    expect(read(a, copies[0]!)).toBe(TRAVEL.replace('冰岛', '瑞典'))
  })

  it('被杀在内存里算合并的时候（记号 after 还空着，一个文件没写）：删掉记号，照常提交', async () => {
    writeFileSync(join(a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: await deadPid(), since: 1, branch: 'main', before: await rev(a, 'HEAD'), after: '', at: Date.now() - 1000 }))
    put(a, '新的.md', '新写的\n')
    expect(await commitAll(a, '自动提交')).not.toBeNull()
    expect(existsSync(join(a, '.git', 'canvas-notes-sync.json'))).toBe(false)
    expect((await git(a, ['show', '--name-only', '--format=', 'HEAD'])).trim()).toBe('新的.md')
  })

  it('真杀：一次同步要换 3000 篇和一个 200 MB 的文件，用真 git 写工作区、写到大文件一半时 kill -9；下次提交前补完，文件和远程一模一样，再同步不推不拉', { timeout: 300_000 }, async () => {
    for (let i = 0; i < 1500; i++) put(b, `a/${String(i).padStart(4, '0')}.md`, `第 ${i} 篇（前）\n`)
    putBig(b, 'm/录像.bin', 200 << 20)
    for (let i = 0; i < 1500; i++) put(b, `z/${String(i).padStart(4, '0')}.md`, `第 ${i} 篇（后）\n`)
    await git(b, ['add', '-A'], { timeoutMs: 0 })
    await git(b, ['commit', '-q', '-m', 'iPad 加了一大批'], { timeoutMs: 0 })
    await git(b, ['push', '-q'], { timeoutMs: 0 })
    await git(a, ['fetch', '-q'], { timeoutMs: 0 })
    const from = await rev(a, 'HEAD')
    const to = await rev(a, 'origin/main')
    // 软件这边已经被杀（记号上的进程没了），写工作区的 git 还在写：照 applySync 记的样子记号，起真 git
    writeFileSync(join(a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: await deadPid(), since: 1, branch: 'main', before: from, after: to, at: Date.now() - 1000 }))
    const big = join(a, 'm/录像.bin')
    const child = spawn('git', ['read-tree', '-m', '-u', from, to], { cwd: a, stdio: 'ignore' })
    const exited = new Promise<void>((res) => child.on('exit', () => res()))
    let killedAt = -1
    for (let i = 0; i < 20_000 && killedAt < 0; i++) {
      const size = existsSync(big) ? statSync(big).size : 0
      if (size > 20 << 20) {
        process.kill(child.pid!, 'SIGKILL')
        killedAt = size
      } else await new Promise((r) => setTimeout(r, 2))
    }
    await exited
    expect(killedAt).toBeGreaterThan(0)
    // 现场：锁在、大文件写了一半、后面的没写出来
    expect(existsSync(join(a, '.git', 'index.lock'))).toBe(true)
    expect(statSync(big).size).toBeLessThan(200 << 20)
    expect(existsSync(join(a, 'z/1499.md'))).toBe(false)

    expect(await commitAll(a, '自动提交')).toBeNull()
    expect(await status(a)).toEqual([])
    expect(await rev(a, 'HEAD')).toBe(to)
    expect(sha(big)).toBe(sha(join(b, 'm/录像.bin')))
    expect(all(a)).toEqual(all(b))
    expect(read(a, 'z/1499.md')).toBe('第 1499 篇（后）\n')
    expect(existsSync(join(a, '.git', 'index.lock'))).toBe(false)
    expect(await sync(a)).toMatchObject({ kind: 'ok', pulled: 0, pushed: false })
  })
})

describe('第 5 条：同步途中别的进程不提交', () => {
  it('记号在、记它的进程还活着（另一个进程正在算合并，after 还空着）：提交报「正在同步」，退出前那次提交也不做', async () => {
    const other = spawn('sleep', ['30'])
    try {
      const since = Date.parse(execFileSync('ps', ['-o', 'lstart=', '-p', String(other.pid)], { encoding: 'utf8' }).trim())
      writeFileSync(join(a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: other.pid, since, branch: 'main', before: await rev(a, 'HEAD'), after: '', at: Date.now() }))
      put(a, '新的.md', '新写的\n')
      await expect(commitAll(a, '画布今日来提交')).rejects.toBeInstanceOf(GitBusyError)
      expect(busyNowSync(a)).toBe('syncing')
    } finally {
      other.kill()
    }
  })

  it('同步一开头就记号（算合并时就在，不是换工作区时才记）；算的时候终端里有人提交了：这次不换，重新提交、重新算，终端那次的改动照常推上去', { timeout: 120_000 }, async () => {
    put(b, '远程.md', '远程的\n')
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    // 本机攒 40 次提交，算合并要一会儿
    for (let i = 0; i < 40; i++) {
      put(a, `本机/${i}.md`, `第 ${i} 篇\n`)
      await commitAll(a, `本机 ${i}`)
    }
    const mark = join(a, '.git', 'canvas-notes-sync.json')
    let sawMerging = false
    let terminal = false
    const watch = (async () => {
      for (let i = 0; i < 5000 && !terminal; i++) {
        const raw = existsSync(mark) ? readFileSync(mark, 'utf8') : ''
        if (raw && (JSON.parse(raw) as { after?: string }).after === '') {
          sawMerging = true
          // 终端里的 git 不看记号：直接提交一篇
          put(a, '终端.md', '终端里写的\n')
          execFileSync('git', ['add', '终端.md'], { cwd: a })
          execFileSync('git', ['commit', '-q', '-m', '终端提交'], { cwd: a })
          terminal = true
        } else await new Promise((r) => setTimeout(r, 1))
      }
    })()
    const r = await sync(a)
    await watch
    expect(sawMerging).toBe(true)
    expect(terminal).toBe(true)
    expect(r).toMatchObject({ kind: 'ok', pushed: true, conflicts: [] })
    expect(await status(a)).toEqual([])
    await git(b, ['pull', '-q'])
    expect(read(b, '终端.md')).toBe('终端里写的\n')
    // 终端那次提交只动它自己那篇（没把远程的改动当成本机改的）
    const log = (await git(b, ['log', '--format=%s', '--name-only', '--grep=终端提交'])).trim().split('\n').filter(Boolean)
    expect(log).toEqual(['终端提交', '终端.md'])
  })
})

describe('Git 版本', () => {
  it('认版本号', () => {
    expect(parseGitVersion('git version 2.39.5 (Apple Git-154)\n')).toEqual([2, 39])
    expect(parseGitVersion('git version 2.56.1\n')).toEqual([2, 56])
    expect(parseGitVersion('不是 git')).toBeNull()
  })

  it('老的苹果 git（2.39）：同步一开头就报要 2.43 以上，库一点没动（不悄悄变成全出副本）', async () => {
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
    const fake = join(root, 'old-git')
    const bin = join(fake, 'libexec', 'git-core')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nfor x in "$@"; do [ "$x" = "--version" ] && { echo "git version 2.39.5 (Apple Git-154)"; exit 0; }; done\nunset GIT_EXEC_PATH GIT_TEMPLATE_DIR\nexec "${real}" "$@"\n`)
    chmodSync(join(bin, 'git'), 0o755)
    put(b, '远程.md', '远程的\n')
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    put(a, '本机.md', '本机的\n')
    await commitAll(a, 'Mac')
    const head = await rev(a, 'HEAD')
    const was = process.env.CN_GIT_DIR
    process.env.CN_GIT_DIR = fake
    try {
      await expect(sync(a)).rejects.toThrow(/同步需要 Git 2\.43 以上，当前为 2\.39/)
    } finally {
      if (was === undefined) delete process.env.CN_GIT_DIR
      else process.env.CN_GIT_DIR = was
    }
    expect(await rev(a, 'HEAD')).toBe(head)
    expect(existsSync(join(a, '远程.md'))).toBe(false)
    expect(existsSync(join(a, '.git', 'canvas-notes-sync.json'))).toBe(false)
  })
})

// ---------- 第二轮复查（~/.dispatch/run/cn-dispatcher/sync-review/第二轮/复查报告.md） ----------

const LONG = '第一段，很长的一段话用来让改名认得出来。\n\n第二段，去冰岛。\n\n第三段，也是很长的一段话，让相似度够高。\n\n第四段。\n'
const said = (who: string) => LONG.replace('去冰岛', `去${who}`)
/** 库里每篇 md（不含软件自己的文件夹）和内容 */
const notes = (dir: string) => Object.fromEntries(mds(dir).filter((f) => !f.startsWith('.canvas-notes')).map((f) => [f, read(dir, f)]))
const noMarkers = (dir: string) => Object.values(notes(dir)).every((t) => !/^(<{7,}|>{7,})/m.test(t))
/** 提交报的错里有「正在同步」就标出来（这时报错报错了地方） */
const notBusy = (m: string) => (m.includes('正在同步') ? `错报成了「正在同步」：${m}` : m)

describe('第二轮：改名的几种形状（复查 R1 到 R7）', () => {
  beforeEach(async () => {
    put(a, '旅行.md', LONG)
    await commitAll(a, '长一点')
    await git(a, ['push', '-q'])
    await git(b, ['pull', '-q'])
  })

  it('R4 两边把同一篇改成不同的名字、又改了同一句：两个名字各留自己那一版，记一处冲突，没有一个文件带 git 的冲突标记', async () => {
    await git(b, ['mv', '旅行.md', '挪威行.md'])
    put(b, '挪威行.md', said('挪威'))
    await commitAll(b, 'iPad 改名')
    await git(b, ['push', '-q'])
    await git(a, ['mv', '旅行.md', '芬兰行.md'])
    put(a, '芬兰行.md', said('芬兰'))
    await commitAll(a, 'Mac 改名')
    const r = await sync(a)
    if (r.kind !== 'ok') throw new Error('没同步')
    expect(r.conflicts).toMatchObject([{ kind: 'md', path: '挪威行.md', copy: '芬兰行.md' }])
    expect(read(a, '挪威行.md')).toBe(said('挪威'))
    expect(read(a, '芬兰行.md')).toBe(said('芬兰'))
    expect(existsSync(join(a, '旅行.md'))).toBe(false)
    expect(noMarkers(a)).toBe(true)
    await git(b, ['pull', '-q'])
    expect(noMarkers(b)).toBe(true)
    expect(read(b, '芬兰行.md')).toBe(said('芬兰'))
  })

  it('R7 本机改名撞上远程新建的同名笔记：远程那篇原样留着，合好的放在旧名字上，本机那句另存副本、记一处冲突', async () => {
    put(b, '旅行.md', said('挪威'))
    put(b, '北欧.md', '远程自己的北欧笔记。\n')
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    await git(a, ['mv', '旅行.md', '北欧.md'])
    put(a, '北欧.md', said('芬兰'))
    await commitAll(a, 'Mac 改名')
    const r = await sync(a)
    if (r.kind !== 'ok') throw new Error('没同步')
    expect(read(a, '北欧.md')).toBe('远程自己的北欧笔记。\n')
    expect(read(a, '旅行.md')).toBe(said('挪威'))
    expect(r.conflicts).toHaveLength(1)
    expect(read(a, r.conflicts[0]!.copy)).toBe(said('芬兰'))
    await git(b, ['pull', '-q'])
    expect(read(b, '北欧.md')).toBe('远程自己的北欧笔记。\n')
  })

  it('R1 本机改一句、连改两次名（挪进新文件夹），远程改同一句：新名字上是远程那句，本机那句在副本里，没有冲突标记', async () => {
    put(b, '旅行.md', said('挪威'))
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    put(a, '旅行.md', said('芬兰'))
    await commitAll(a, 'm1')
    await git(a, ['mv', '旅行.md', '北欧.md'])
    await commitAll(a, 'm2')
    mkdirSync(join(a, '归档'))
    await git(a, ['mv', '北欧.md', '归档/北欧旅行.md'])
    await commitAll(a, 'm3')
    const r = await sync(a)
    if (r.kind !== 'ok') throw new Error('没同步')
    expect(read(a, '归档/北欧旅行.md')).toBe(said('挪威'))
    expect(Object.values(notes(a)).join('\n')).toContain('去芬兰')
    expect(noMarkers(a)).toBe(true)
  })

  it('认冲突标记的规则：三样都在才算；一行等号的分隔线、只提到一种标记的笔记不算', async () => {
    const { hasConflictMarkers } = await import('../src')
    expect(hasConflictMarkers('a\n<<<<<<<< up:x.md\n1\n========\n2\n>>>>>>>> main:x.md\n')).toBe(true)
    expect(hasConflictMarkers('a\n<<<<<<< HEAD\n1\n=======\n2\n>>>>>>> b\n')).toBe(true)
    expect(hasConflictMarkers('标题\n=======\n正文\n')).toBe(false)
    expect(hasConflictMarkers('用 <<<<<<< 开头的是冲突标记\n')).toBe(false)
  })
})

describe('第二轮：记号（复查 C1 到 C3、第 8 条）', () => {
  it('C3 0.5.16 那版留下的记号（没有 after、库不在 rebase 上、进程没了）：下次提交挪掉它照常提交，不再永远「正在同步」', async () => {
    writeFileSync(join(a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: await deadPid(), since: 1, branch: 'main', before: await rev(a, 'HEAD'), at: Date.now() - 86400_000 }))
    put(a, '旅行.md', '改了一句。\n')
    expect(await commitAll(a, '提交')).not.toBeNull()
    expect(existsSync(join(a, '.git', 'canvas-notes-sync.json'))).toBe(false)
  })

  it('C1 收拾失败（一把比记号还早的旧锁挡着）：报真正的原因（锁），记号还给原来那个没了的进程、记下失败；再提交也报锁；删了锁以后收拾完', async () => {
    put(b, '旅行.md', TRAVEL.replace('冰岛', '挪威'))
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    await git(a, ['fetch', '-q'])
    const dead = await deadPid()
    const mark = join(a, '.git', 'canvas-notes-sync.json')
    writeFileSync(mark, JSON.stringify({ pid: dead, since: 1, branch: 'main', before: await rev(a, 'HEAD'), after: await rev(a, 'origin/main'), at: Date.now() - 1000 }))
    const lock = join(a, '.git', 'index.lock')
    writeFileSync(lock, '')
    const old = (Date.now() - 3600_000) / 1000
    utimesSync(lock, old, old)
    expect(notBusy(await commitAll(a, '提交').then(() => '', (e: Error) => e.message))).toMatch(/index\.lock/)
    const m = JSON.parse(readFileSync(mark, 'utf8')) as { pid: number; failed?: { why: string } }
    expect(m.pid).toBe(dead)
    expect(m.failed?.why).toMatch(/index\.lock/)
    expect(notBusy(await commitAll(a, '再提交').then(() => '', (e: Error) => e.message))).toMatch(/index\.lock/)
    rmSync(lock)
    expect(await commitAll(a, '删锁后')).toBeNull()
    expect(existsSync(mark)).toBe(false)
    expect(read(a, '旅行.md')).toBe(TRAVEL.replace('冰岛', '挪威'))
  })

  it('C2 被杀两分钟以后用户在别的编辑器里把它删短（正好是新版的开头）：修改时间晚得多，算用户改的，不换回新版整篇', async () => {
    put(a, '旅行.md', '第一段。\n\n第二段。\n')
    await commitAll(a, '底')
    await git(a, ['push', '-q'])
    await git(b, ['pull', '-q'])
    put(b, '旅行.md', '第一段 iPad。\n\n第二段。\n')
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    await git(a, ['fetch', '-q'])
    const mark = join(a, '.git', 'canvas-notes-sync.json')
    writeFileSync(mark, JSON.stringify({ pid: await deadPid(), since: 1, branch: 'main', before: await rev(a, 'HEAD'), after: await rev(a, 'origin/main'), at: Date.now() - 120_000 }))
    const t = (Date.now() - 120_000) / 1000
    utimesSync(mark, t, t)
    put(a, '旅行.md', '第一段 iPad。\n')
    await commitAll(a, '提交')
    expect(read(a, '旅行.md')).toBe('第一段 iPad。\n')
  })

  it('占位文件留下了、占着它的进程已经没了：下一个进程照样收拾（以前按 60 秒算）', async () => {
    put(b, '旅行.md', TRAVEL.replace('冰岛', '挪威'))
    await commitAll(b, 'iPad')
    await git(b, ['push', '-q'])
    await git(a, ['fetch', '-q'])
    writeFileSync(join(a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: await deadPid(), since: 1, branch: 'main', before: await rev(a, 'HEAD'), after: await rev(a, 'origin/main'), at: Date.now() - 1000 }))
    writeFileSync(join(a, '.git', 'canvas-notes-sync.claim'), JSON.stringify({ pid: await deadPid(), since: 1 }))
    expect(await commitAll(a, '提交')).toBeNull()
    expect(read(a, '旅行.md')).toBe(TRAVEL.replace('冰岛', '挪威'))
    expect(existsSync(join(a, '.git', 'canvas-notes-sync.claim'))).toBe(false)
  })
})
