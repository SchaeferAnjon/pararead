// 划线笔记写进配对笔记（hl-notes.ts，task-8nwdq 方案 B）：读、写、按条合、去标签、删划线连笔记、打开再保存一个字节不变、老版本的写法碰不到这一段
import { describe, expect, it } from 'vitest'
import { highlightsOf, hlNoteAs, hlNotesOf, mergeHlNotes, parseReadingNote, removeHighlight, removeHlNote, upsertHighlight, upsertHlNote } from '../src'

const NOTE = '课程/读论文/Sample 笔记.md'
const PDF = '课程/读论文/Sample.pdf'
const hl = (id: string, text: string, page: number) => ({ id, key: 'key', text, page, file: PDF })
// 一篇已有问答段、划线的配对笔记（自造）
const BASE = [
  '---',
  'pdf: "[[Sample.pdf]]"',
  '---',
  '',
  '## 第 1 页 · 划的线',
  '- ==memory wall== · 重点 · [第 1 页](Sample.pdf#page=1) <!-- cn:hl=p1-h1 k=key -->',
  '- ==radio stack== · 定义 · [第 1 页](Sample.pdf#page=1) <!-- cn:hl=p1-h2 k=def -->',
  '',
  '## 第 2 页 · 什么是窗口',
  '[第 2 页](Sample.pdf#page=2) · 16:44 <!-- cn:thread=Sample-p2-1 -->',
  '',
  '> [!question] 窗口多长',
  '',
  '六十秒。',
  '',
].join('\n')
const BODY = '在这段里，**memory wall** 指内存上限。\n\n- 64 KB\n- 还要装系统'

describe('写和读', () => {
  it('新起一段「第 1 页 · 划线笔记」，放在这一页「划的线」后面；读回来一字不差', () => {
    const md = upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY)
    expect(md).toContain('- ==radio stack== · 定义 · [第 1 页](Sample.pdf#page=1) <!-- cn:hl=p1-h2 k=def -->\n\n## 第 1 页 · 划线笔记\n- ==memory wall== <!-- cn:hl-note=p1-h1 -->\n  在这段里，**memory wall** 指内存上限。\n\n  - 64 KB\n  - 还要装系统\n\n## 第 2 页 · 什么是窗口')
    expect(hlNotesOf(md).get('p1-h1')).toBe(BODY)
    expect(highlightsOf(md, NOTE).find((h) => h.id === 'p1-h1')?.note).toBe(BODY)
    expect(highlightsOf(md, NOTE).find((h) => h.id === 'p1-h2')?.note).toBeUndefined()
  })
  it('同一页第二条接在这一段最后；同一条再写整条换掉；删掉两条，段删空连标题删，回到原样', () => {
    let md = upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY)
    md = upsertHlNote(md, hl('p1-h2', 'radio stack', 1), '无线协议栈')
    expect([...hlNotesOf(md).keys()]).toEqual(['p1-h1', 'p1-h2'])
    md = upsertHlNote(md, hl('p1-h1', 'memory wall', 1), '改过的')
    expect(hlNotesOf(md).get('p1-h1')).toBe('改过的')
    expect(hlNotesOf(md).get('p1-h2')).toBe('无线协议栈')
    md = removeHlNote(removeHlNote(md, 'p1-h1'), 'p1-h2')
    expect(md).toBe(BASE)
  })
  it('这一页没划的线那一段：放在文末', () => {
    const md = upsertHlNote(BASE, hl('p3-h1', 'summary', 3), '摘要')
    expect(md.endsWith('\n\n## 第 3 页 · 划线笔记\n- ==summary== <!-- cn:hl-note=p3-h1 -->\n  摘要\n')).toBe(true)
  })
  it('问答段读法不受影响：「划线笔记」那一段不算问过的一处', () => {
    const md = upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY)
    expect(parseReadingNote(md, NOTE).map((s) => s.id)).toEqual(parseReadingNote(BASE, NOTE).map((s) => s.id))
  })
})

describe('清空了的笔记（留一项、下面没有字）', () => {
  it('写空：留一项，读出来是空字（不是「没有」）；下一条、别的段一字不动', () => {
    let md = upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY)
    md = upsertHlNote(md, hl('p1-h2', 'radio stack', 1), '无线协议栈')
    const cleared = upsertHlNote(md, hl('p1-h1', 'memory wall', 1), '   ')
    expect(cleared).toContain('## 第 1 页 · 划线笔记\n- ==memory wall== <!-- cn:hl-note=p1-h1 -->\n- ==radio stack== <!-- cn:hl-note=p1-h2 -->\n  无线协议栈\n')
    expect(hlNotesOf(cleared).get('p1-h1')).toBe('')
    expect(hlNotesOf(cleared).has('p1-h1')).toBe(true)
    expect(highlightsOf(cleared, NOTE).find((h) => h.id === 'p1-h1')?.note).toBe('')
    expect(hlNotesOf(cleared).get('p1-h2')).toBe('无线协议栈')
    // 段里只剩它：标题和那一项都留着
    const only = upsertHlNote(upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY), hl('p1-h1', 'memory wall', 1), '')
    expect(only).toContain('\n## 第 1 页 · 划线笔记\n- ==memory wall== <!-- cn:hl-note=p1-h1 -->\n\n## 第 2 页 · 什么是窗口')
    // 再写一次：换回有字的
    expect(hlNotesOf(upsertHlNote(only, hl('p1-h1', 'memory wall', 1), '又写了')).get('p1-h1')).toBe('又写了')
  })
  it('没有这一条时写空不加（新划的线不留空项）', () => {
    expect(upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), '')).toBe(BASE)
  })
  it('搬数据库里的旧笔记时，清空了的那条不再搬回来', () => {
    const only = upsertHlNote(upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY), hl('p1-h1', 'memory wall', 1), '')
    expect(mergeHlNotes(only, [{ ...hl('p1-h1', 'memory wall', 1), note: '数据库里的旧字' }])).toEqual({ md: only, added: 0 })
  })
  it('删划线连清空了的那一项一起删，段删空连标题删', () => {
    const only = upsertHlNote(upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY), hl('p1-h1', 'memory wall', 1), '')
    expect(removeHlNote(only, 'p1-h1')).toBe(BASE)
    expect(removeHighlight(only, 'p1-h1', NOTE)).not.toContain('cn:hl-note=p1-h1')
  })
})

describe('打开再保存不变', () => {
  it('带清空了的项：再写一遍空的、写别的条、老写法往这一页加划线，那一项一个字节不变', () => {
    let md = upsertHlNote(upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY), hl('p1-h2', 'radio stack', 1), '无线协议栈')
    md = upsertHlNote(md, hl('p1-h1', 'memory wall', 1), '')
    expect(upsertHlNote(md, hl('p1-h1', 'memory wall', 1), '')).toBe(md)
    expect(upsertHlNote(md, hl('p1-h2', 'radio stack', 1), '无线协议栈')).toBe(md)
    const out = upsertHighlight(md, hl('p1-h3', 'operating system', 1), NOTE, '重点')
    expect(out.slice(out.indexOf('## 第 1 页 · 划线笔记'))).toBe(md.slice(md.indexOf('## 第 1 页 · 划线笔记')))
    expect(hlNotesOf(out).get('p1-h1')).toBe('')
  })
  it('没改过的配对笔记（带划线笔记段）：同样的字再写一遍，一个字节不变', () => {
    const md = upsertHlNote(upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY), hl('p1-h2', 'radio stack', 1), '无线协议栈')
    for (const [id, body] of hlNotesOf(md)) expect(upsertHlNote(md, hl(id, id === 'p1-h1' ? 'memory wall' : 'radio stack', 1), body)).toBe(md)
    expect(mergeHlNotes(md, [{ ...hl('p1-h1', 'memory wall', 1), note: '数据库里的旧字' }]).md).toBe(md)
  })
})

describe('按条合（ParaRead 搬数据库里的旧笔记）', () => {
  it('库里没有的才加，库里已有的那条不覆盖；去掉开头漏进来的标签', () => {
    const inVault = upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), '画布笔记里改过')
    const strip = (s: string) => s.replace(/^<answer>|<\/answer>$/g, '')
    const r = mergeHlNotes(inVault, [{ ...hl('p1-h1', 'memory wall', 1), note: '数据库里的旧字' }, { ...hl('p1-h2', 'radio stack', 1), note: '<answer>无线协议栈</answer>' }], strip)
    expect(r.added).toBe(1)
    expect(hlNotesOf(r.md).get('p1-h1')).toBe('画布笔记里改过')
    expect(hlNotesOf(r.md).get('p1-h2')).toBe('无线协议栈')
  })
  it('空笔记不写', () => {
    expect(mergeHlNotes(BASE, [{ ...hl('p1-h1', 'memory wall', 1), note: '  ' }])).toEqual({ md: BASE, added: 0 })
  })
})

describe('和划线一起改', () => {
  it('删划线连它的笔记一起删', () => {
    const md = upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY)
    const out = removeHighlight(md, 'p1-h1', NOTE)
    expect(hlNotesOf(out).has('p1-h1')).toBe(false)
    expect(out).toContain('cn:hl=p1-h2')
  })
  it('老写法往这一页加新划线：插进「划的线」那一段，笔记段不动、不挂错', () => {
    const md = upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), BODY)
    const out = upsertHighlight(md, hl('p1-h3', 'operating system', 1), NOTE, '重点')
    expect(hlNotesOf(out).get('p1-h1')).toBe(BODY)
    expect(out.indexOf('cn:hl=p1-h3')).toBeLessThan(out.indexOf('## 第 1 页 · 划线笔记'))
  })
})

describe('写进库再读出来是什么样（hlNoteAs）', () => {
  it('和真写进去再读出来的一样：头尾空白去掉、只有空白的行成空行，中间的缩进留着', () => {
    const raw = '\n  第一段  \n   \n- 一\n  - 套着的\n\n'
    const md = upsertHlNote(BASE, hl('p1-h1', 'memory wall', 1), raw.trim())
    expect(hlNotesOf(md).get('p1-h1')).toBe(hlNoteAs(raw))
    expect(hlNoteAs(raw)).toBe('第一段  \n\n- 一\n  - 套着的')
  })
})

