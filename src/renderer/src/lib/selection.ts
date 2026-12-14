// 选区和文字偏移的换算。对照模式按「段落元素里的字符偏移」存高亮，原文模式按页内归一化矩形存。
import { flatten, flatWithMap } from '@shared/sentAlign'

function textNodes(root: Node): Text[] {
  const out: Text[] = []
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let n: Node | null
  while ((n = w.nextNode())) out.push(n as Text)
  return out
}

export function offsetsIn(root: Element, range: Range): { start: number; end: number } | null {
  const total = root.textContent?.length ?? 0
  const pre = document.createRange()
  pre.selectNodeContents(root)
  let start = 0
  let end = total
  if (root.contains(range.startContainer)) {
    pre.setEnd(range.startContainer, range.startOffset)
    start = pre.toString().length
  }
  if (root.contains(range.endContainer)) {
    const pre2 = document.createRange()
    pre2.selectNodeContents(root)
    pre2.setEnd(range.endContainer, range.endOffset)
    end = pre2.toString().length
  }
  if (end <= start) return null
  return { start, end }
}

export function rangeAt(root: Element, start: number, end: number): Range | null {
  let pos = 0
  const r = document.createRange()
  let hasStart = false
  for (const t of textNodes(root)) {
    const len = t.data.length
    if (!hasStart && start <= pos + len) {
      r.setStart(t, Math.max(0, start - pos))
      hasStart = true
    }
    if (hasStart && end <= pos + len) {
      r.setEnd(t, Math.max(0, end - pos))
      return r
    }
    pos += len
  }
  if (hasStart) {
    const nodes = textNodes(root)
    const last = nodes[nodes.length - 1]
    r.setEnd(last, last.data.length)
    return r
  }
  return null
}

/** 一个元素（pdf.js 文字层）里的字按统一写法（sentAlign 的 flatWithMap：去空白和连字符、小写、兼容字换标准字、去引用号）排成一串，带着每个字在哪个文字节点的哪个位置 */
export interface FlatText {
  flat: string
  pos: { node: Text; off: number; len: number }[]
}
export function flatText(root: Node): FlatText {
  const nodes = textNodes(root)
  const all = nodes.map((t) => t.data).join('')
  const { flat, at } = flatWithMap(all)
  const pos: FlatText['pos'] = []
  let k = 0
  let base = 0
  for (const i of at) {
    while (i >= base + nodes[k].data.length) base += nodes[k++].data.length
    pos.push({ node: nodes[k], off: i - base, len: (all.codePointAt(i) ?? 0) > 0xffff ? 2 : 1 })
  }
  return { flat, pos }
}
/** flat 里 [a, b) 这几个字在页面上的范围 */
export function flatRange(t: FlatText, a: number, b: number): Range {
  const r = document.createRange()
  r.setStart(t.pos[a].node, t.pos[a].off)
  const e = t.pos[b - 1]
  r.setEnd(e.node, e.off + e.len)
  return r
}

// 在一个元素（例如 pdf.js 文字层）里找一段文字，忽略空白、连字符、兼容字和引用号的差异
export function findTextRange(root: Element, needle: string): Range | null {
  const t = flatText(root)
  const n = flatten(needle)
  if (n.length < 2) return null
  const i = t.flat.indexOf(n)
  if (i >= 0) return flatRange(t, i, i + n.length)
  // Scholaread 的原文里有 ⊕、→ 之类符号，文字层可能不同；退一步只找前 30 个字母数字
  const alnum = n.replace(/[^a-z0-9]/g, '')
  const flatAlnum: number[] = []
  let s = ''
  for (let k = 0; k < t.flat.length; k++)
    if (/[a-z0-9]/.test(t.flat[k])) {
      s += t.flat[k]
      flatAlnum.push(k)
    }
  const j = s.indexOf(alnum.slice(0, 30))
  if (j < 0 || alnum.length < 4) return null
  const endIdx = Math.min(flatAlnum.length - 1, j + alnum.length - 1)
  return flatRange(t, flatAlnum[j], flatAlnum[endIdx] + 1)
}

// 选区矩形合并成行，转成相对页面的 0 到 1 坐标
export function normRects(range: Range, page: Element): number[][] {
  const pr = page.getBoundingClientRect()
  const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5)
  const lines: DOMRect[] = []
  for (const r of rects) {
    const l = lines.find((x) => Math.abs(x.top - r.top) < r.height * 0.5 && Math.abs(x.bottom - r.bottom) < r.height * 0.6 && r.left - x.right < 12)
    if (l) {
      const left = Math.min(l.left, r.left)
      const right = Math.max(l.right, r.right)
      const top = Math.min(l.top, r.top)
      const bottom = Math.max(l.bottom, r.bottom)
      lines[lines.indexOf(l)] = new DOMRect(left, top, right - left, bottom - top)
    } else lines.push(DOMRect.fromRect(r))
  }
  return lines
    .filter((r) => r.left < pr.right && r.right > pr.left && r.top < pr.bottom && r.bottom > pr.top)
    .map((r) => [(r.left - pr.left) / pr.width, (r.top - pr.top) / pr.height, r.width / pr.width, r.height / pr.height].map((v) => Math.round(v * 10000) / 10000))
}

export function selectionText(sel: Selection): string {
  return sel
    .toString()
    .replace(/\s*\n\s*/g, ' ')
    .replace(/(\w)- (\w)/g, '$1$2')
    .trim()
}
