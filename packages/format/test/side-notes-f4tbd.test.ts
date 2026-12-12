// 读 PDF、网页、视频那套的旁支也挂在被问那条回答下面写成 [!side] 块（task-f4tbd，用户定「笔记里旁支照右栏样子」）：
// 找那一节（被问那条回答块）、那一句找不到时挂在回答末尾、接着问的接在同一条后面、撤销只拿掉那一轮；
// PDF 的「笔记」标签（askSectionsOf → parseReadingNote）认 [!side]，旧的「#### 旁支」照旧认。
import { describe, expect, it } from 'vitest'
import { type NoteAsk, askUnits, chatLink, parseReadingNote, removeAsk, renderAsk, sideRefs, sideUnderAsk } from '../src'

const NOTE = '课程/线代/第3讲 笔记.md'
const KEY = 'read:课程/线代/第3讲.pdf'
const TH = '第3讲-p2-1'

const main = (msg: number, q: string, a: string): NoteAsk => ({ key: KEY, msg, th: TH, q, a, by: 'Claude Code · Opus 5.5' })
const DOC = [
  '# 第3讲 笔记',
  '',
  '## 第 2 页 · 3.2 Definition',
  '',
  renderAsk({ ...main(10, '给我讲解一下', '点积的几何意义是 $\\vec a\\cdot\\vec b=|a||b|\\cos\\theta$，所以两者垂直时为 0。\n\n第二段：列就是基向量去哪。'), src: { label: '第 2 页', href: '第3讲.pdf#page=2' } }, NOTE).trimEnd(),
  '',
  renderAsk(main(20, '为什么两条规则就够了', '因为线性组合由它俩决定。'), NOTE).trimEnd(),
  '',
  '我自己补的一句。',
  '',
].join('\n')

const side = (msg: number, of: number, q: string, a: string, quote: string, o: Partial<NonNullable<NoteAsk['side']>> = {}): NoteAsk => ({
  key: KEY,
  msg,
  th: TH,
  q,
  a,
  by: 'Claude Code · Opus 5.5',
  side: { quote, parent: '给我讲解一下', of, ...o },
})

describe('读书流程的旁支写成 [!side]，挂在被问那条回答下面', () => {
  it('挂在被问的那一问（按回答编号认，不按位置）下面，不动别的问和自己写的字', () => {
    const out = sideUnderAsk(DOC, NOTE, side(11, 10, '为什么减掉门槛？', '因为要保留多出来的。', '列就是基向量去哪'))!
    expect(out).not.toBeNull()
    const i = out.indexOf('> [!side] 为什么减掉门槛？')
    expect(i).toBeGreaterThan(out.indexOf('第二段：列就是基向量去哪'))
    expect(i).toBeLessThan(out.indexOf('### 为什么两条规则就够了'))
    expect(out).toContain('> > 列就是基向量去哪')
    expect(out).toContain(`> —— [回到 AI 对话](${chatLink(KEY, 11, TH)})`)
    expect(out).not.toContain('#### 旁支')
    expect(out.endsWith('我自己补的一句。\n')).toBe(true)
  })

  it('被问那一句在原文里找不到（回答里的公式、加粗渲染后对不上）：照样写，挂在这一轮回答末尾', () => {
    const out = sideUnderAsk(DOC, NOTE, side(11, 10, '这里为什么', '答。', '点积的几何意义是 a·b=|a||b|cosθ，所以'))!
    expect(out).not.toBeNull()
    const at = out.indexOf('> [!side] 这里为什么')
    expect(at).toBeGreaterThan(out.indexOf('第二段：列就是基向量去哪'))
    expect(at).toBeLessThan(out.indexOf('### 为什么两条规则就够了'))
  })

  it('被问那条回答不在这篇里：不写（null），调用的报出来', () => {
    expect(sideUnderAsk(DOC, NOTE, side(31, 30, '问', '答', '列'))).toBeNull()
  })

  it('接着问的一轮按前几轮的编号认出同一条，接在它后面、不再引那一句；同一轮再记一次不变', () => {
    let md = sideUnderAsk(DOC, NOTE, side(11, 10, '为什么减掉门槛？', '保留多出来的。', '列就是基向量去哪', { prev: [], first: '为什么减掉门槛？' }))!
    md = sideUnderAsk(md, NOTE, side(13, 10, '那清零呢？', '会丢信息。', '列就是基向量去哪', { prev: [11], first: '为什么减掉门槛？' }))!
    expect(md.match(/> > 列就是基向量去哪/g)).toHaveLength(1)
    expect(md.indexOf('> [!side] 那清零呢？')).toBeGreaterThan(md.indexOf('> [!side] 为什么减掉门槛？'))
    expect(sideUnderAsk(md, NOTE, side(13, 10, '那清零呢？', '会丢信息。', '列就是基向量去哪', { prev: [11], first: '为什么减掉门槛？' }))).toBe(md)
    expect(sideRefs(md).map((r) => r.msg)).toEqual([11, 13])
  })

  it('撤销：只拿掉那一轮那一块；撤第一轮拿掉整条；撤主问连旁支一起拿掉；拿完回到原文一字不差', () => {
    const one = sideUnderAsk(DOC, NOTE, side(11, 10, '为什么减掉门槛？', '保留多出来的。', '列就是基向量去哪', { prev: [], first: '为什么减掉门槛？' }))!
    const two = sideUnderAsk(one, NOTE, side(13, 10, '那清零呢？', '会丢信息。', '列就是基向量去哪', { prev: [11], first: '为什么减掉门槛？' }))!
    expect(removeAsk(two, KEY, 13)).toBe(one)
    expect(removeAsk(one, KEY, 11)).toBe(DOC)
    expect(removeAsk(two, KEY, 11)).toBe(DOC)
    const gone = removeAsk(two, KEY, 10)
    expect(gone).not.toContain('[!side]')
    expect(gone).not.toContain('### 给我讲解一下')
    expect(gone).toContain('### 为什么两条规则就够了')
  })

  it('PDF 的「笔记」标签读得到：[!side] 认成那一问下面的旁支，主问还是两问', () => {
    const md = sideUnderAsk(DOC, NOTE, side(11, 10, '为什么减掉门槛？', '保留多出来的。', '列就是基向量去哪', { prev: [], first: '为什么减掉门槛？' }))!
    const secs = parseReadingNote(md, NOTE)
    expect(secs).toHaveLength(1)
    const qas = secs[0]!.qas!
    expect(qas.map((q) => q.q)).toEqual(['给我讲解一下', '为什么两条规则就够了'])
    expect(qas[0]!.sides).toEqual([{ quote: '列就是基向量去哪', turns: [{ q: '为什么减掉门槛？', a: '保留多出来的。', ref: { key: KEY, msg: 11 } }] }])
    // [!side] 不算 AI 记的一问（askUnits 只认小标题那种）
    expect(askUnits(md, NOTE).map((u) => u.ask.msg)).toEqual([10, 20])
  })

  it('旧的「#### 旁支：…」一节照旧认成旁支，和 [!side] 一起列', () => {
    const old = renderAsk({ ...side(15, 10, '旧写法的旁支', '旧的回答', '列就是基向量去哪'), side: { quote: '列就是基向量去哪', parent: '给我讲解一下', of: 10 } }, NOTE).trimEnd()
    const md = DOC.replace('\n\n### 为什么两条规则就够了', `\n\n${old}\n\n### 为什么两条规则就够了`)
    const both = sideUnderAsk(md, NOTE, side(11, 10, '新写法的旁支', '新的回答', '列就是基向量去哪', { prev: [], first: '新写法的旁支' }))!
    const sides = parseReadingNote(both, NOTE)[0]!.qas![0]!.sides
    expect(sides.map((s) => s.turns[0]!.q).sort()).toEqual(['新写法的旁支', '旧写法的旁支'].sort())
  })
})
