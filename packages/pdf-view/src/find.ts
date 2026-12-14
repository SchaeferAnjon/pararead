/**
 * 在读到的字里找（2026-12-14 ParaRead「顶部搜索搜不到」，task-c3zc8）：画布笔记读 PDF（PdfFind）、白板（BoardFind）和
 * ParaRead 顶部的搜索共用这一份，PDF 页的字（pdf.js getTextContent）和画出来的字（文字层、重排的网页）同一种找法。
 *
 * 根因：ParaRead 以前一个字节点一个字节点地找。PDF 的文字层里换了字体（斜体的 denote）、pdf.js 补的空格都是单独的字块，
 * 文字层按画布对齐（textFit.ts）以后更是一个词一个小块，所以「Statistics d」这种跨两个词的一处都找不到；只找画出来的几页，
 * 没滚到的页不算。这里先把一块里所有的字连起来再找，一处可以跨好几个字节点。
 *
 * 连起来以后再统一写法（fold），找的字也照这样写，所以下面这些都找得到：
 * - 大小写不分（caseSens 为真时分）；连字（ﬁ ﬂ）、全角字母按 NFKC 展开；软连字符、零宽字符去掉；
 * - 空白（空格、换行、pdf.js 补的空格）连成一个空格；找的字里的空格也能对上没有空格（文字层偶尔漏一个空格）；
 * - 行尾断词「deriva-」换行「tive」：找 derivative、deriva-tive 都对得上；
 * - 中文、日文、韩文两个字之间的换行、空白不算（译文页一行排不下折到下一行）。
 */

/** 行尾断词的连字符折成这个字（找的时候两个字母之间可有可无，找的字里的「-」也认它） */
const BREAK = '\u0001'
const SOFT = /[­​-‍⁠﻿]/
const HYPHEN = /[-‐‑]/
const LETTER = /\p{L}/u
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿＀-￯]/u

/** 统一写法后的字（hay）；hay 里第 k 个字是从原文的 from[k] 到 to[k]（不含）来的 */
export interface Folded {
  hay: string
  from: number[]
  to: number[]
}

/** 统一写法：见文件开头 */
export function fold(raw: string, caseSens = false): Folded {
  let hay = ''
  const from: number[] = []
  const to: number[] = []
  const push = (s: string, a: number, b: number): void => {
    for (const ch of s) {
      hay += ch
      for (let k = 0; k < ch.length; k++) from.push(a), to.push(b)
    }
  }
  // 还没落下的一段空白：从哪儿开始、里面有没有换行
  let gap = -1
  let newline = false
  for (let i = 0; i < raw.length; ) {
    const cp = raw.codePointAt(i)!
    const len = cp > 0xffff ? 2 : 1
    const c = raw.slice(i, i + len)
    if (SOFT.test(c)) {
      i += len
      continue
    }
    if (/\s/.test(c)) {
      if (gap < 0) gap = i
      if (c === '\n' || c === '\r') newline = true
      i += len
      continue
    }
    let s = c.normalize('NFKC')
    if (!caseSens) s = s.toLowerCase()
    if (gap >= 0) {
      const last = hay.slice(-1)
      const first = s[0] ?? ''
      if (!hay) {
        // 开头的空白不要
      } else if (newline && HYPHEN.test(last) && LETTER.test(hay.slice(-2, -1)) && LETTER.test(first)) {
        hay = hay.slice(0, -1) + BREAK
      } else if (!(CJK.test(last) && CJK.test(first))) push(' ', gap, gap + 1)
      gap = -1
      newline = false
    }
    push(s, i, i + len)
    i += len
  }
  return { hay, from, to }
}

const esc = (c: string): string => c.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')

/** 找的字 → 正则（统一写法以后，空格可有可无，两个字母之间可隔一个行尾断词，「-」认断词） */
export function pattern(q: string, caseSens = false): RegExp | null {
  const { hay } = fold(q.trim(), caseSens)
  if (!hay) return null
  const chars = [...hay]
  let src = ''
  chars.forEach((ch, k) => {
    const prev = chars[k - 1]
    if (prev && LETTER.test(prev) && LETTER.test(ch)) src += `${BREAK}?`
    src += ch === ' ' ? ' ?' : HYPHEN.test(ch) ? `[-‐${BREAK}]` : esc(ch)
  })
  return new RegExp(src, 'g')
}

/** 在 raw 里找 q：每一处在 raw 里的起止（止不含） */
export function findText(raw: string, q: string, caseSens = false): [number, number][] {
  const re = pattern(q, caseSens)
  if (!re) return []
  const f = fold(raw, caseSens)
  const out: [number, number][] = []
  for (const m of f.hay.matchAll(re)) {
    const k = m.index ?? 0
    if (!m[0].length) continue
    out.push([f.from[k]!, f.to[k + m[0].length - 1]!])
  }
  return out
}

/** pdf.js 一页的字（getTextContent 的 items）连起来：每块的字，块后面带换行的加「\n」，和画出来的文字层（块 + <br>）一样 */
export function pageText(items: readonly unknown[]): string {
  let s = ''
  for (const it of items as { str?: string; hasEOL?: boolean }[]) {
    if (typeof it.str !== 'string') continue
    s += it.str
    if (it.hasEOL) s += '\n'
  }
  return s
}

// 块级的元素：前后各算一个换行（重排看法里一段一段、表格一格一格）
const BLOCK = 'p,div,li,ul,ol,h1,h2,h3,h4,h5,h6,td,th,tr,table,blockquote,pre,figcaption,figure,section,article,header,footer,dt,dd'

/** 一块里画出来的字连起来：<br> 和换了块级元素的地方算一个换行；skip 选中的元素（连同里面）不算 */
export function domText(root: Element, skip = ''): { raw: string; nodes: Text[]; starts: number[] } {
  const nodes: Text[] = []
  const starts: number[] = []
  let raw = ''
  let block: Element | null = null
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (skip && n.nodeType === 1 && (n as Element).matches(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === 1) {
      if ((n as Element).tagName === 'BR') raw += '\n'
      continue
    }
    const b = n.parentElement?.closest(BLOCK) ?? null
    const here = b && root.contains(b) ? b : root
    if (block && here !== block) raw += '\n'
    block = here
    starts.push(raw.length)
    nodes.push(n as Text)
    raw += (n as Text).data
  }
  return { raw, nodes, starts }
}

/** 在一块画出来的字里找 q：每一处一个 Range（可跨好几个字节点），先后照字的先后 */
export function findRanges(root: Element, q: string, o: { caseSens?: boolean; skip?: string } = {}): Range[] {
  const { raw, nodes, starts } = domText(root, o.skip)
  if (!nodes.length) return []
  // 第 pos 个字落在哪个字节点：starts 里最后一个不大于 pos 的
  const node = (pos: number): number => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid]! <= pos) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  return findText(raw, q, o.caseSens).map(([a, b]) => {
    const r = root.ownerDocument.createRange()
    const s = node(a)
    const e = node(b - 1)
    r.setStart(nodes[s]!, Math.min(a - starts[s]!, nodes[s]!.data.length))
    r.setEnd(nodes[e]!, Math.min(b - starts[e]!, nodes[e]!.data.length))
    return r
  })
}
