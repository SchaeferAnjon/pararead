// 同步冲突的规则（task-urq7b，~/.dispatch/run/cn-dispatcher/queue/urq7b-sync-spec.md）：副本名、认设备、按笔画编号合笔迹、什么算真冲突、
// 记录读写、解决页切段和勾完拼回去
import { describe, expect, it } from 'vitest'
import { applyPicks, conflictHunks, deviceOfAuthor, isStateFile, mergeForSync, mergeInk, mergeStateCopy, mergeStateFile, noteOfInk, parseConflict, printConflict, stateCopyMain, syncCopyName } from '../src'
import { userShape } from './sync-shapes'

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (b: Uint8Array | null) => (b === null ? null : new TextDecoder().decode(b))

describe('副本名、设备名', () => {
  it('「设备名 + 月-日 时-分」，重名加序号，没扩展名加在后面', () => {
    const when = new Date(2026, 10, 26, 16, 43)
    expect(syncCopyName('情绪识别调研.md', 'Mac', when)).toBe('情绪识别调研（Mac 11-26 16-43）.md')
    expect(syncCopyName('情绪识别调研.md', 'Mac', when, 2)).toBe('情绪识别调研（Mac 11-26 16-43 2）.md')
    expect(syncCopyName('封面.png', 'iPad', new Date(2026, 0, 5, 9, 5))).toBe('封面（iPad 01-05 09-05）.png')
    expect(syncCopyName('README', 'Mac', when)).toBe('README（Mac 11-26 16-43）')
  })
  it('提交是哪台做的：iPad、iPhone 认署名，别的都是 Mac', () => {
    expect(deviceOfAuthor('小明（iPad）', 'x@y')).toBe('iPad')
    expect(deviceOfAuthor('Canvas Notes', 'iphone@canvas-notes.local')).toBe('iPhone')
    expect(deviceOfAuthor('Schaefer', 's@mbp.local')).toBe('Mac')
  })
  it('笔迹记录挂在哪一篇', () => {
    expect(noteOfInk('附件/项目/调研/情绪识别调研/笔迹.ink')).toBe('项目/调研/情绪识别调研.md')
    expect(noteOfInk('别处/笔迹.ink')).toBe(null)
  })
})

describe('笔迹按笔画编号合', () => {
  it('用户那次：分叉点 54 笔，一边擦 50 笔、一边加 14 笔 → 18 笔，组行跟着笔走，不算冲突', () => {
    const u = userShape()
    const m = mergeInk(u.base, u.local, u.remote, 'remote')
    expect(m.text.split('\n').filter((l) => l.startsWith('{"id"'))).toHaveLength(18)
    expect(m.text.split('\n').filter((l) => l.startsWith('{"g"'))).toEqual(['{"g":"ga000001","x":10,"y":20}', '{"g":"gb000001","x":50,"y":60}'])
    expect([m.clashes, m.erased]).toEqual([0, 0])
    expect(mergeForSync('附件/白板/笔迹.ink', enc(u.base), enc(u.local), enc(u.remote))).toEqual({ kind: 'take', data: enc(m.text) })
  })
  const head = '{"ink":1}\n{"g":"g1","x":0,"y":0}\n'
  const s = (id: string, c: string, t: number, from?: string) => `{"id":"${id}","g":"g1","pen":"pen","c":"${c}","t":${t}${from ? `,"from":"${from}"` : ''},"p":"0,0,250,500,0"}\n`
  it('一边改色、一边整笔擦掉：留改过的，是真冲突（erased 1）', () => {
    const m = mergeInk(head + s('s1', '#1d2421', 1), head, head + s('s1', '#9f2323', 5), 'remote')
    expect(m.text).toBe(head + s('s1', '#9f2323', 5))
    expect([m.clashes, m.erased]).toEqual([0, 1])
    const r = mergeForSync('附件/白板/笔迹.ink', enc(head + s('s1', '#1d2421', 1)), enc(head), enc(head + s('s1', '#9f2323', 5)))
    expect(r && r.kind === 'conflict' && [r.type, dec(r.keep), dec(r.copy)]).toEqual(['ink', head + s('s1', '#9f2323', 5), head])
  })
  it('一边擦断、一边整笔擦掉：留擦剩的几段，是真冲突', () => {
    const base = head + s('s1', '#1d2421', 1)
    const split = head + s('p1', '#1d2421', 2, 's1') + s('p2', '#1d2421', 2, 's1')
    const m = mergeInk(base, split, head, 'remote')
    expect(m.text).toBe(split)
    expect(m.clashes + m.erased).toBe(1)
  })
  it('同一笔两边改色：取后改的，是真冲突（clashes 1）', () => {
    const m = mergeInk(head + s('s1', '#1d2421', 1), head + s('s1', '#12805a', 3), head + s('s1', '#9f2323', 5), 'remote')
    expect(m.text).toBe(head + s('s1', '#9f2323', 5))
    expect([m.clashes, m.erased]).toEqual([1, 0])
  })
  it('两边都只擦、或都只加：不算冲突', () => {
    const base = head + s('s1', '#1d2421', 1) + s('s2', '#1d2421', 1)
    expect(mergeInk(base, head + s('s2', '#1d2421', 1), head + s('s1', '#1d2421', 1), 'remote')).toEqual({ text: head, clashes: 0, erased: 0 })
  })
})

describe('笔记按段按句合：同一句两边改了才算冲突', () => {
  it('挨着的两行（Git 按行合会说冲突）：两边的都留', () => {
    const r = mergeForSync('调研.md', enc('- 多模态\n- 压力检测\n'), enc('- 多模态\n- 压力检测（手表）\n'), enc('- 多模态综述\n- 压力检测\n'))
    expect(r && r.kind === 'take' && dec(r.data)).toBe('- 多模态综述\n- 压力检测（手表）\n')
  })
  it('同一句：原处远程的、副本本机的，别处两边的改动两份都有', () => {
    const r = mergeForSync('旅行.md', enc('第一段。\n\n第二段。\n'), enc('第一段，Mac。\n\n第二段，Mac。\n'), enc('第一段，iPad。\n\n第二段。\n'))
    expect(r && r.kind === 'conflict' && [dec(r.keep), dec(r.copy)]).toEqual(['第一段，iPad。\n\n第二段，Mac。\n', '第一段，Mac。\n\n第二段，Mac。\n'])
  })
  it('一边删了一边改了：留改过的；别的文件交给调用的', () => {
    expect(mergeForSync('旅行.md', enc('a\n'), null, enc('b\n'))).toEqual({ kind: 'take', data: enc('b\n') })
    expect(mergeForSync('图.png', enc('a'), enc('b'), enc('c'))).toBe(null)
  })
})

describe('冲突记录', () => {
  const rec = {
    v: 1 as const,
    kind: 'md' as const,
    path: '项目/调研/情绪识别调研.md',
    copy: '项目/调研/情绪识别调研（Mac 11-26 20-49）.md',
    copyFrom: { device: 'Mac', at: '2026-11-26T20:49:12+08:00', subject: 'AI 把手写转成文字' },
    keptFrom: { device: 'iPad', at: '2026-11-26T23:22:40+08:00' },
    base: 'a'.repeat(40),
    remote: 'b'.repeat(40),
    found: '2026-12-09T22:10:05+08:00',
  }
  it('读进来再写出去一字不差；认不得的当没有', () => {
    const text = printConflict(rec)
    expect(printConflict(parseConflict(text)!)).toBe(text)
    expect(parseConflict(text)).toEqual(rec)
    expect(parseConflict(JSON.stringify({ ...rec, v: 2 }))).toBe(null)
    expect(parseConflict(JSON.stringify({ ...rec, path: '' }))).toBe(null)
    expect(parseConflict('{')).toBe(null)
  })
})

describe('解决页：切段、勾完拼回去', () => {
  const L = '# 调研\n\n## 要读的论文\n\n- 综述\n\n## 手写\n\n- 先看数据集\n- 按 60 秒一个窗口\n\n## 下一步\n\n下载数据集。\n'
  const R = '# 调研\n\n## 要读的论文\n\n- 综述\n\n## 手写\n\n（iPad 上的手写，见白板）\n- 周五问导师\n\n## 下一步\n\n下载数据集。\n'
  const h = conflictHunks(L, R)
  it('一样的收起来（带第一个标题），不一样的一处左右各一块', () => {
    expect(h.map((x) => (x.same ? `同 ${x.title} ${x.paras.length}` : `异 ${x.left.length}/${x.right.length}`))).toEqual(['同 要读的论文 4', '异 1/1', '同 下一步 2'])
  })
  it('四种勾法', () => {
    expect(applyPicks(h, ['left'], L)).toBe(L)
    expect(applyPicks(h, ['right'], L)).toBe(R)
    expect(applyPicks(h, ['both'], L)).toBe(L.replace('- 按 60 秒一个窗口\n', '- 按 60 秒一个窗口\n\n（iPad 上的手写，见白板）\n- 周五问导师\n'))
    expect(applyPicks(h, ['none'], L)).toBe('# 调研\n\n## 要读的论文\n\n- 综述\n\n## 手写\n\n## 下一步\n\n下载数据集。\n')
  })
})

describe('应用的状态文件', () => {
  it('哪些算：三个应用文件夹里的、各文件夹的首页；建文件夹的 .gitkeep、笔记不算', () => {
    expect(['.canvas-notes/读到哪.json', '.canvas-notes/书桌/读论文.json', '.canvas-tasks/提醒/mac/2026-12.jsonl', '课程/.首页.json'].map(isStateFile)).toEqual([true, true, true, true])
    expect(['课程/.gitkeep', '课程/a.md', '附件/白板/笔迹.ink'].map(isStateFile)).toEqual([false, false, false])
  })
  it('以前的副本认得出主文件；合回去：读到哪按条取新的，别的 JSON 键取并集、同一处留主文件的', () => {
    expect(stateCopyMain('.canvas-notes/读到哪（iPhone 上的一版）.json')).toBe('.canvas-notes/读到哪.json')
    expect(stateCopyMain('.canvas-notes/左栏（冲突 2026-11-25 10-03 2）.json')).toBe('.canvas-notes/左栏.json')
    expect(stateCopyMain('.canvas-notes/读到哪（Mac 11-26 20-49）.json')).toBe('.canvas-notes/读到哪.json')
    expect(stateCopyMain('课程/读到哪（iPhone 上的一版）.json')).toBe(null)
    expect(stateCopyMain('.canvas-notes/对话/x（iPhone 上的一版）.md')).toBe(null)
    const main = JSON.stringify({ files: { 'a.pdf': { page: 2, at: 10, by: 'canvas-notes' } } })
    const copy = JSON.stringify({ files: { 'a.pdf': { page: 9, at: 5, by: 'canvas-notes' }, 'b.pdf': { page: 3, at: 7, by: 'canvas-notes' } } })
    expect(JSON.parse(mergeStateCopy('.canvas-notes/读到哪.json', main, copy)).files).toEqual({ 'a.pdf': { page: 2, at: 10, by: 'canvas-notes' }, 'b.pdf': { page: 3, at: 7, by: 'canvas-notes' } })
    expect(mergeStateCopy('.canvas-notes/左栏.json', '{\n  "a": 1,\n  "b": {\n    "x": 1\n  }\n}\n', '{"a":2,"b":{"y":2},"c":3}')).toBe('{\n  "a": 1,\n  "b": {\n    "x": 1,\n    "y": 2\n  },\n  "c": 3\n}\n')
  })
  it('同步时按条三方合：只有一边改了用改了的，同一键两边都改了带 at 的取新的、别的取远程；一行一条的两边新加的都留', () => {
    const e = (x: unknown) => new TextEncoder().encode(typeof x === 'string' ? x : JSON.stringify(x, null, 2) + '\n')
    const out = (b: Uint8Array | null) => JSON.parse(new TextDecoder().decode(b!))
    expect(out(mergeStateFile('.canvas-notes/置顶.json', e({ a: 1, b: 1, c: 1 }), e({ a: 2, b: 1, c: 1 }), e({ a: 1, b: 3 })))).toEqual({ a: 2, b: 3 })
    expect(out(mergeStateFile('.canvas-notes/书桌/x.json', e({ w: { at: 1 } }), e({ w: { at: 9, v: 'mac' } }), e({ w: { at: 5, v: 'ipad' } })))).toEqual({ w: { at: 9, v: 'mac' } })
    expect(out(mergeStateFile('.canvas-notes/首页.json', e({ k: 1 }), e({ k: 2 }), e({ k: 3 })))).toEqual({ k: 3 })
    expect(new TextDecoder().decode(mergeStateFile('.canvas-tasks/提醒/mac/2026-12.jsonl', e('a\nb\n'), e('a\nb\nmac\n'), e('a\nipad\n'))!)).toBe('a\nipad\nmac\n')
  })
})
