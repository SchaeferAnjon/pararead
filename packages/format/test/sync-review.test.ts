// 同步规则版本 5（task-urq7b 审查返修，~/.dispatch/run/cn-dispatcher/queue/urq7b-sync-spec.md）：
// 没有共同祖先的同名文件按冲突、两边都勾时副本那边在前、记录里的设备编号、状态文件的数组按项合、副本名只认设备名、
// 读到哪.json 的 PDF 和网页两半各写各的、同步按条合两半
import { describe, expect, it } from 'vitest'
import {
  applyPicks,
  conflictHunks,
  mergeForSync,
  mergeReadFile,
  mergeStateCopy,
  mergeStateFile,
  parseConflict,
  parseReadFile,
  printConflict,
  READ_AT_FILE,
  readAtJson,
  stateCopyMain,
  withPdfReadAt,
  withWebReadAt,
} from '../src'

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (b: Uint8Array | null) => (b === null ? null : new TextDecoder().decode(b))

describe('没有共同祖先（两台各建同名的一篇）', () => {
  const tpl = '# 12 月 10 日\n\n## 今天要做\n\n## 记录\n'
  it('md：真冲突，原处远程的、副本本机的整份，不首尾接成一篇', () => {
    const l = tpl.replace('## 今天要做\n', '## 今天要做\n\n- 买菜\n')
    const r = tpl.replace('## 记录\n', '## 记录\n\niPad 上写的。\n')
    const m = mergeForSync('日记/2026-12-10.md', null, enc(l), enc(r))
    expect(m?.kind).toBe('conflict')
    if (m?.kind !== 'conflict') return
    expect(dec(m.keep)).toBe(r)
    expect(dec(m.copy)).toBe(l)
  })
  it('一样的、一边是空的：不算冲突', () => {
    expect(mergeForSync('a.md', null, enc(tpl), enc(tpl))).toMatchObject({ kind: 'take' })
    expect(dec((mergeForSync('a.md', null, enc(''), enc(tpl)) as { data: Uint8Array }).data)).toBe(tpl)
    expect(dec((mergeForSync('a.md', null, enc(tpl), enc('\n')) as { data: Uint8Array }).data)).toBe(tpl)
  })
  it('笔迹：原处两边的笔都在，记一处冲突，本机整份另存', () => {
    const s = (id: string) => `{"id":"${id}","g":"g1","pen":"pen","c":"#000","p":"0,0,1,1,0"}`
    const l = ['{"ink":1}', '{"g":"g1","x":0,"y":0}', s('m1')].join('\n') + '\n'
    const r = ['{"ink":1}', '{"g":"g1","x":0,"y":0}', s('i1')].join('\n') + '\n'
    const m = mergeForSync('附件/白板/笔迹.ink', null, enc(l), enc(r))
    expect(m?.kind).toBe('conflict')
    if (m?.kind !== 'conflict') return
    expect(dec(m.keep)).toContain('"m1"')
    expect(dec(m.keep)).toContain('"i1"')
    expect(dec(m.copy)).toBe(l)
    expect(mergeForSync('附件/白板/笔迹.ink', null, enc('{"ink":1}\n'), enc(r))).toMatchObject({ kind: 'take' })
  })
})

describe('两边都勾时副本那边在前（两台同时选「都保留」拼出来一样）', () => {
  it('first 给 right：右边的段在前；只勾一边、都不勾不受影响', () => {
    const left = '# 题\n\n相同。\n\n左边的。\n'
    const right = '# 题\n\n相同。\n\n右边的。\n'
    const h = conflictHunks(left, right)
    expect(applyPicks(h, ['both'], left)).toBe('# 题\n\n相同。\n\n左边的。\n\n右边的。\n')
    expect(applyPicks(h, ['both'], left, 'right')).toBe('# 题\n\n相同。\n\n右边的。\n\n左边的。\n')
    expect(applyPicks(h, ['left'], left, 'right')).toBe(left)
    // 这台是副本那边（左边是副本）、另一台是原处那边（左边是原处）：各自把副本那边放前面，拼出来一样
    const onCopySide = applyPicks(conflictHunks(left, right), ['both'], left, 'left')
    const onKeptSide = applyPicks(conflictHunks(right, left), ['both'], right, 'right')
    expect(onKeptSide).toBe(onCopySide)
  })
})

describe('冲突记录里的设备编号', () => {
  it('copyFrom.deviceId 读写一字不差；没有的照旧；不是字的当整条读不懂', () => {
    const r = {
      v: 1 as const,
      kind: 'md' as const,
      path: '旅行.md',
      copy: '旅行（Mac 12-10 09-00）.md',
      copyFrom: { device: 'Mac', at: '2026-12-10T09:00:00+08:00', subject: '改了一句', deviceId: 'k3x9a0qz' },
      keptFrom: { device: 'Mac', at: '2026-12-10T09:05:00+08:00' },
      base: 'a'.repeat(40),
      remote: 'b'.repeat(40),
      found: '2026-12-10T09:06:00+08:00',
    }
    const text = printConflict(r)
    expect(text).toContain('"deviceId": "k3x9a0qz"')
    expect(printConflict(parseConflict(text)!)).toBe(text)
    expect(parseConflict(text.replace('"k3x9a0qz"', '3'))).toBeNull()
  })
})

describe('应用的状态文件（审查第 11 条）', () => {
  it('两边都改了的数组按项合：两边新加的都留、一边去掉的不要（以前整个取远程的）', () => {
    const b = JSON.stringify({ tags: ['a', 'b'] })
    const l = JSON.stringify({ tags: ['a', 'b', 'mac'] })
    const r = JSON.stringify({ tags: ['b', 'ipad'] })
    expect(JSON.parse(dec(mergeStateFile('.canvas-notes/书桌/读论文.json', enc(b), enc(l), enc(r)))!)).toEqual({ tags: ['b', 'ipad', 'mac'] })
  })
  it('以前的副本合回主文件：数组项取并集，主文件的在前', () => {
    expect(JSON.parse(mergeStateCopy('.canvas-notes/置顶.json', JSON.stringify({ pins: ['a', 'b'] }), JSON.stringify({ pins: ['b', 'c'] })))).toEqual({ pins: ['a', 'b', 'c'] })
  })
  it('副本名的设备只认 Mac / iPad / iPhone：用户起名「周报（第1周 12-01 09-30）」的书桌不当副本', () => {
    expect(stateCopyMain('.canvas-notes/书桌/周报（第1周 12-01 09-30）.json')).toBeNull()
    expect(stateCopyMain('.canvas-notes/书桌/周报（Mac 12-01 09-30）.json')).toBe('.canvas-notes/书桌/周报.json')
    expect(stateCopyMain('.canvas-notes/读到哪（iPhone 上的一版）.json')).toBe('.canvas-notes/读到哪.json')
  })
})

describe('读到哪.json：PDF 的（files）和网页「对着看」的（书的网址）住在一起', () => {
  const pdf = { page: 3, at: 1000, by: 'canvas-notes' }
  const web = (text: string, at: string) => ({ url: 'https://zh.d2l.ai/chapter_preliminaries/ndarray.html', text, before: '', after: '', ratio: 0.3, at })
  const both = JSON.stringify({ files: { '论文/a.pdf': pdf }, 'https://zh.d2l.ai/': web('索引和切片', '2026-12-10T01:00:00.000Z') }, null, 2) + '\n'

  it('PDF 那边写（画布笔记的 PDF、ParaRead）：网页那几条原样留着', () => {
    const next = withPdfReadAt(both, { '论文/a.pdf': { ...pdf, page: 9, at: 2000 } })
    expect(parseReadFile(next).web).toEqual(parseReadFile(both).web)
    expect(parseReadFile(next).files['论文/a.pdf']!.page).toBe(9)
  })
  it('网页那边写（read-along）：PDF 那一半原样留着', () => {
    const next = withWebReadAt(both, { ...parseReadFile(both).web, 'https://d2l.ai/': web('Indexing', '2026-12-10T02:00:00.000Z') })
    expect(parseReadFile(next).files).toEqual(parseReadFile(both).files)
    expect(Object.keys(parseReadFile(next).web).sort()).toEqual(['https://d2l.ai/', 'https://zh.d2l.ai/'])
  })
  it('写出来：顶层键按名字排（files 在网址前面），没有 PDF 时也写 files；以前只有 files 的文件写法不变', () => {
    const only = readAtJson({ '论文/a.pdf': pdf })
    expect(withPdfReadAt(null, { '论文/a.pdf': pdf })).toBe(only)
    const next = withWebReadAt(null, { 'https://zh.d2l.ai/': web('x', '2026-12-10T01:00:00.000Z') })
    expect(Object.keys(JSON.parse(next))).toEqual(['files', 'https://zh.d2l.ai/'])
    expect(next.endsWith('}\n')).toBe(true)
  })
  it('同步两边都改了：PDF 按条合，网页也按条合、同一本书取 at 晚的，分叉点有、一边删了另一边没动的照删（以前网页那几条全丢）', () => {
    const base = readFileJsonOf({ 'https://zh.d2l.ai/': web('旧', '2026-12-10T01:00:00.000Z'), 'https://old.example/': web('删', '2026-12-09T01:00:00.000Z') })
    const local = readFileJsonOf({ 'https://zh.d2l.ai/': web('Mac 读到', '2026-12-10T03:00:00.000Z'), 'https://mac.example/': web('Mac 新读', '2026-12-10T03:00:00.000Z') }, { '论文/a.pdf': pdf })
    const remote = readFileJsonOf({ 'https://zh.d2l.ai/': web('iPad 读到', '2026-12-10T02:00:00.000Z'), 'https://old.example/': web('删', '2026-12-09T01:00:00.000Z'), 'https://ipad.example/': web('iPad 新读', '2026-12-10T02:00:00.000Z') })
    const merged = parseReadFile(mergeReadFile(base, local, remote))
    expect(Object.keys(merged.web).sort()).toEqual(['https://ipad.example/', 'https://mac.example/', 'https://zh.d2l.ai/'])
    expect(merged.web['https://zh.d2l.ai/']!.text).toBe('Mac 读到')
    expect(merged.files['论文/a.pdf']).toEqual(pdf)
    // 走 mergeStateFile 也是这一套
    expect(dec(mergeStateFile(READ_AT_FILE, enc(base), enc(local), enc(remote)))).toBe(mergeReadFile(base, local, remote))
  })
  it('以前的副本合回主文件：网页每本书取 at 晚的', () => {
    const main = readFileJsonOf({ 'https://zh.d2l.ai/': web('主', '2026-12-10T01:00:00.000Z') })
    const copy = readFileJsonOf({ 'https://zh.d2l.ai/': web('副本更晚', '2026-12-10T05:00:00.000Z'), 'https://b.example/': web('副本才有', '2026-12-10T01:00:00.000Z') })
    const m = parseReadFile(mergeStateCopy(READ_AT_FILE, main, copy))
    expect(m.web['https://zh.d2l.ai/']!.text).toBe('副本更晚')
    expect(m.web['https://b.example/']!.text).toBe('副本才有')
  })
})

function readFileJsonOf(web: Record<string, Record<string, unknown>>, files: Record<string, { page: number; at: number; by: string }> = {}): string {
  return withWebReadAt(withPdfReadAt(null, files), web)
}
