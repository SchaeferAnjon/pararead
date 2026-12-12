// 旧「#### 旁支：…」改成挂在回答下面的 [!side] 块（task-f4tbd，12-12 用户定「打开时问一次」）：
// 几种旧写法、多条、接着问的、找不到那一句、找不到挂在哪、新写法放不下的；问题、那一句、回答、链接、模型一字不丢；改完再改不变。
import { describe, expect, it } from 'vitest'
import { type NoteAsk, askUnits, chatLink, docAiBlocks, migrateOldSides, needsSideMigrate, parseReadingNote, renderAsk, sideUnderAsk } from '../src'

const NOTE = '课程/线代/第3讲 笔记.md'
const KEY = 'read:课程/线代/第3讲.pdf'
const TH = '第3讲-p2-1'
const BY = 'Claude Code · Opus 5.5'

const main = (msg: number, q: string, a: string, o: Partial<NoteAsk> = {}): NoteAsk => ({ key: KEY, msg, th: TH, q, a, by: BY, ...o })
const old = (msg: number, q: string, a: string, quote: string, parent = '给我讲解一下', o: Partial<NoteAsk> = {}) =>
  renderAsk({ key: KEY, msg, th: TH, q, a, by: BY, side: { quote, ...(parent ? { parent } : {}) }, ...o }, NOTE).trimEnd()
const ask1 = renderAsk({ ...main(10, '给我讲解一下', '点积的几何意义是 **长度乘长度乘夹角余弦**，所以两者垂直时为 0。\n\n第二段：列就是基向量去哪。'), src: { label: '第 2 页', href: '第3讲.pdf#page=2' } }, NOTE).trimEnd()
const ask2 = renderAsk(main(20, '为什么两条规则就够了', '因为线性组合由它俩决定。'), NOTE).trimEnd()

/** 0.5.21 以前读 PDF 记下的样子：主问后面跟着「#### 旁支」几节 */
const DOC = [
  '# 第3讲 笔记',
  '',
  '## 第 2 页 · 3.2 Definition',
  '',
  ask1,
  '',
  old(11, '为什么减掉门槛？', '因为要保留多出来的。\n\n- 第一点\n- 第二点', '列就是基向量去哪'),
  '',
  old(13, '那清零呢？', '会丢信息。', ''),
  '',
  old(15, '垂直为什么是 0', 'cos 90° = 0。', '长度乘长度乘夹角余弦'),
  '',
  ask2,
  '',
  '我自己补的一句。',
  '',
].join('\n')

const sidesOf = (md: string) => docAiBlocks(md).map((b) => b.sides.map((s) => ({ quote: s.quote, turns: s.turns.map((t) => [t.q, t.a, t.ref?.msg, t.by]) })))

describe('旧「#### 旁支」改成 [!side]', () => {
  it('三节改完：没有「#### 旁支」，挂在被问那条回答下面；接着问的跟着前一条；问题、那一句、回答、链接、模型一字不丢', () => {
    expect(needsSideMigrate(DOC)).toBe(true)
    const r = migrateOldSides(DOC)
    expect(r.n).toBe(3)
    expect(r.left).toBe(0)
    expect(r.text).not.toContain('#### 旁支')
    expect(needsSideMigrate(r.text)).toBe(false)
    // 都挂在第一问的回答下面，第二问、自己补的字不动
    expect(sidesOf(r.text)).toEqual([
      [
        { quote: '列就是基向量去哪', turns: [['为什么减掉门槛？', '因为要保留多出来的。\n\n- 第一点\n- 第二点', 11, BY], ['那清零呢？', '会丢信息。', 13, BY]] },
        // 回答里那句带加粗：照原文找得到（能出小标），那一句照旧
        { quote: '长度乘长度乘夹角余弦', turns: [['垂直为什么是 0', 'cos 90° = 0。', 15, BY]] },
      ],
      [],
    ])
    expect(r.text).toContain(`> —— [回到 AI 对话 · ${BY}](${chatLink(KEY, 11, TH)})`)
    expect(r.text.indexOf('> [!side] 为什么减掉门槛？')).toBeLessThan(r.text.indexOf('### 为什么两条规则就够了'))
    expect(r.text.endsWith('### 为什么两条规则就够了\n\n' + ask2.split('\n').slice(2).join('\n') + '\n\n我自己补的一句。\n')).toBe(true)
    // 主问还是两问，读 PDF 的「笔记」标签照样认出三轮旁支
    expect(askUnits(r.text, NOTE).map((u) => u.ask.msg)).toEqual([10, 20])
    const qas = parseReadingNote(r.text, NOTE)[0]!.qas!
    expect(qas[0]!.sides.map((s) => s.turns.map((t) => t.q))).toEqual([['为什么减掉门槛？', '那清零呢？'], ['垂直为什么是 0']])
  })

  it('改完和以前读出来的问答一样（PDF「笔记」标签看到的问题、回答一字不差）', () => {
    const turns = (md: string) =>
      parseReadingNote(md, NOTE)[0]!
        .qas!.flatMap((q) => q.sides.flatMap((s) => s.turns.map((t) => [t.q, t.a, t.ref?.msg])))
        .sort((a, b) => Number(a[2]) - Number(b[2]))
    expect(turns(migrateOldSides(DOC).text)).toEqual(turns(DOC))
  })

  it('改完再改：什么都不变', () => {
    const once = migrateOldSides(DOC).text
    const twice = migrateOldSides(once)
    expect(twice.n).toBe(0)
    expect(twice.text).toBe(once)
  })

  it('没有旧旁支的、只有新写法的：原样返回', () => {
    const md = sideUnderAsk(DOC.split('\n\n#### ')[0] + '\n', NOTE, { ...main(11, '新的', '新答'), side: { quote: '列就是基向量去哪', of: 10 } })!
    expect(needsSideMigrate(md)).toBe(false)
    expect(migrateOldSides(md)).toEqual({ text: md, n: 0, left: 0 })
  })

  it('那条回答下面已经有新记的 [!side]：旧的照对话里的先后排在前面', () => {
    const base = [ask1, '', old(11, '旧的一问', '旧答', '列就是基向量去哪'), '', ask2, ''].join('\n')
    const withNew = sideUnderAsk(base, NOTE, { ...main(30, '新的一问', '新答'), side: { quote: '第二段', of: 10 } })!
    const r = migrateOldSides(withNew)
    expect(r.n).toBe(1)
    expect(sidesOf(r.text)[0]!.map((s) => s.turns[0]![0])).toEqual(['旧的一问', '新的一问'])
  })

  it('那一句在回答里找不到（公式渲染后对不上）：挂在它原来所在那一轮的回答末尾，那一句照旧存', () => {
    const md = [ask1, '', old(11, '这里为什么', '答。', 'a·b=|a||b|cosθ'), '', ask2, ''].join('\n')
    const r = migrateOldSides(md)
    expect(r.n).toBe(1)
    expect(sidesOf(r.text)).toEqual([[{ quote: 'a·b=|a||b|cosθ', turns: [['这里为什么', '答。', 11, BY]] }], []])
  })

  it('那一句在后面那问的回答里：挂到那一问下面', () => {
    const md = [ask1, '', old(21, '为什么是它俩', '因为是基。', '线性组合由它俩决定', '为什么两条规则就够了'), '', ask2, ''].join('\n')
    const r = migrateOldSides(md)
    expect(r.n).toBe(1)
    expect(sidesOf(r.text)).toEqual([[], [{ quote: '线性组合由它俩决定', turns: [['为什么是它俩', '因为是基。', 21, BY]] }]])
  })

  it('找不到挂在哪（那一句对不上、前面那问也不是「在「…」的回答里」写的那一问）：不改，照旧显示', () => {
    const md = [ask1, '', old(11, '问', '答', '哪里都没有这句', '别的问题'), ''].join('\n')
    expect(migrateOldSides(md)).toEqual({ text: md, n: 0, left: 1 })
  })

  it('新写法放不下的（带框的图、引用材料）不改；同一篇别的照改', () => {
    const crop = old(12, '这张图呢', '图答。', '列就是基向量去哪', '给我讲解一下', { crop: { path: '附件/x.png', w: 200 } })
    const mats = old(14, '①这段呢', '材料答。', '列就是基向量去哪', '给我讲解一下', { mats: [{ kind: 'quote', text: '一段材料', src: '' }] })
    const md = [ask1, '', crop, '', mats, '', old(16, '能改的', '答', '第二段'), '', ask2, ''].join('\n')
    const r = migrateOldSides(md)
    expect(r.n).toBe(1)
    expect(r.left).toBe(2)
    expect(r.text).toContain(crop)
    expect(r.text).toContain(mats)
    expect(sidesOf(r.text)[0]!.map((s) => s.turns[0]![0])).toEqual(['能改的'])
  })

  it('第一轮不改的，接着问的那几轮也不改（不然挂到别的旁支后面）', () => {
    const crop = old(12, '这张图呢', '图答。', '列就是基向量去哪', '给我讲解一下', { crop: { path: '附件/x.png' } })
    const md = [ask1, '', crop, '', old(13, '接着问', '接着答', ''), ''].join('\n')
    expect(migrateOldSides(md).n).toBe(0)
  })

  it('问题有几行、带前置知识标签、英文库写的：照搬', () => {
    const en = renderAsk({ key: KEY, msg: 11, th: TH, q: 'Why subtract?\nAnd not reset', a: 'Keep the rest.', by: BY, pre: true, side: { quote: '列就是基向量去哪', parent: '给我讲解一下' } }, NOTE)
      .replace('#### 旁支：', '#### Side: ')
      .replace('旁支回答', 'Side answer')
      .replace('在「给我讲解一下」的回答里', 'in the answer to “给我讲解一下”')
      .trimEnd()
    const md = [ask1, '', en, ''].join('\n')
    const r = migrateOldSides(md)
    expect(r.n).toBe(1)
    expect(r.text).toContain('> [!side] Why subtract? #前置知识\n> And not reset\n> > 列就是基向量去哪')
    expect(sidesOf(r.text)[0]![0]!.turns).toEqual([['Why subtract? #前置知识\nAnd not reset', 'Keep the rest.', 11, BY]])
  })

  it('回答头上标了「改过」：和模型一起搬到链接字后面', () => {
    const md = [ask1, '', old(11, '问', '答', '第二段').replace(`旁支回答 · ${BY}`, `旁支回答 · ${BY} · 改过`), ''].join('\n')
    const r = migrateOldSides(md)
    expect(r.text).toContain(`[回到 AI 对话 · ${BY} · 改过](`)
  })

  it('旧旁支在文件最后、没有结尾换行：改完也没有', () => {
    const md = [ask1, '', old(11, '问', '答', '第二段')].join('\n')
    const r = migrateOldSides(md)
    expect(r.n).toBe(1)
    expect(r.text.endsWith('\n')).toBe(false)
    expect(r.text.endsWith(`(${chatLink(KEY, 11, TH)})`)).toBe(true)
  })

  it('旧旁支后面自己写的字留在原处', () => {
    const md = [ask1, '', old(11, '问', '答', '第二段'), '', '我在旁支后面写的。', '', ask2, ''].join('\n')
    const r = migrateOldSides(md)
    expect(r.text).toContain('我在旁支后面写的。\n\n### 为什么两条规则就够了')
    expect(r.text.indexOf('> [!side] 问')).toBeLessThan(r.text.indexOf('我在旁支后面写的。'))
  })

  it('代码块里的「#### 旁支」不算', () => {
    const md = ['```', '#### 旁支：不是真的', '```', ''].join('\n')
    expect(migrateOldSides(md)).toEqual({ text: md, n: 0, left: 0 })
  })
})
