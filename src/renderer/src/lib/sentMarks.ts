// 对照看法里对面那页要画的：划线对上的整句铺同色淡底色，段左一道竖线（2026-12-13 用户定，demo「PR译文按句标划线」）。
// 对哪几句由 @shared/sentAlign 算（切句、按句长对齐），这里只管在两页的文字层里取字、把对上的句子换成页内矩形。
import type { Annotation } from '@shared/types'
import { counterpart, flatten, type TrPair } from '@shared/sentAlign'
import { flatRange, flatText, normRects, type FlatText } from './selection'

/** 对面那页上的一处：rects 是整句的底色（对不上时空），bars 是段左竖线（页内比例：left 是这段的左边，top、bottom 是上下） */
export interface SentMark {
  key: string
  ids: string[]
  color: string
  rects: number[][]
  bars: { left: number; top: number; bottom: number }[]
}

const near = (a: number[], b: number[]): number => Math.abs(a[1] - b[1]) * 4 + Math.abs(a[0] - b[0])

/** 划线在这页文字里的位置：同样的字出现几次时，挑页面上离划线的矩形最近的那一处 */
function spanOf(t: FlatText, page: Element, text: string, rect: number[] | undefined): [number, number] | null {
  const n = flatten(text)
  if (n.length < 2) return null
  const hits: number[] = []
  for (let i = t.flat.indexOf(n); i >= 0; i = t.flat.indexOf(n, i + 1)) hits.push(i)
  if (hits.length <= 1 || !rect) return hits.length ? [hits[0], hits[0] + n.length] : null
  let best = hits[0]
  let d = Infinity
  for (const i of hits) {
    const r = normRects(flatRange(t, i, i + n.length), page)[0]
    if (r && near(r, rect) < d) (d = near(r, rect)), (best = i)
  }
  return [best, best + n.length]
}

/**
 * 竖线：每个矩形归到它那一栏（和它左右有重叠的段落行里最左的那个就是这一栏的左边），一栏画一道，从最上画到最下。
 * cols 是这段（或这一带）的行矩形。
 */
function barsOf(rs: number[][], cols: number[][]): SentMark['bars'] {
  const out: SentMark['bars'] = []
  for (const r of rs) {
    const same = cols.filter((c) => c[0] < r[0] + r[2] && r[0] < c[0] + c[2])
    const left = Math.min(r[0], ...same.map((c) => c[0]))
    const bar = out.find((b) => Math.abs(b.left - left) < 0.01)
    if (bar) (bar.top = Math.min(bar.top, r[1])), (bar.bottom = Math.max(bar.bottom, r[1] + r[3]))
    else out.push({ left, top: r[1], bottom: r[1] + r[3] })
  }
  return out
}

const layerOf = (page: Element | null): Element | null => {
  // 滚出去的页文字层藏着（量不出位置），不算
  const l = page?.querySelector('.textLayer')
  return l && (l.textContent ?? '').trim().length > 0 && l.getClientRects().length > 0 ? l : null
}

/**
 * 一行两页（原页、译页）都有文字层时，算出每一页上要画的对面的标记。
 * anns 是这一页上的划线（side 是 tr 的在译页，别的在原页），found 是没有矩形的划线在文字层里找到的位置。
 * 文字层还没好的返回 null（等它好了再算）。
 */
export function sentMarks(src: Element | null, tr: Element | null, anns: Annotation[], pairs: TrPair[], n: number, found: Record<string, number[][]>): { src: SentMark[]; tr: SentMark[] } | null {
  const ls = layerOf(src)
  const lt = layerOf(tr)
  if (!src || !tr || !ls || !lt) return null
  const flat = { src: flatText(ls), tr: flatText(lt) }
  const here = pairs.filter((x) => x.p === undefined || x.p === n)
  const out: { src: SentMark[]; tr: SentMark[] } = { src: [], tr: [] }
  // 整页的行（对不上段落时找这一带的栏左边用），用到时才算
  const lines: Partial<Record<'src' | 'tr', number[][]>> = {}
  const pageLines = (side: 'src' | 'tr'): number[][] => {
    if (!lines[side]) {
      const r = document.createRange()
      r.selectNodeContents(side === 'src' ? ls : lt)
      lines[side] = normRects(r, side === 'src' ? src : tr)
    }
    return lines[side]!
  }
  for (const a of anns) {
    const fromSide = a.side === 'tr' ? 'tr' : 'src'
    const toSide = fromSide === 'tr' ? 'src' : 'tr'
    const fromEl = fromSide === 'src' ? src : tr
    const toEl = toSide === 'src' ? src : tr
    const own = a.rects?.length ? a.rects : (found[a.id] ?? [])
    const span = spanOf(flat[fromSide], fromEl, a.text, own[0])
    const cp = span ? counterpart(flat[fromSide].flat, flat[toSide].flat, here, fromSide === 'src' ? 'en' : 'zh', span) : null
    const rectsOf = (s: [number, number]): number[][] => normRects(flatRange(flat[toSide], s[0], s[1]), toEl)
    const rects = cp ? cp.spans.flatMap(rectsOf) : []
    let bars: SentMark['bars']
    if (cp?.para) {
      // 对上了：竖线沿着对上的句子；有对不上的部分（或一句都没对上）沿整段
      const para = rectsOf(cp.para)
      bars = barsOf(cp.partial || !rects.length ? para : rects, para)
    } else {
      // 找不到是哪段：竖线照划线的上下，放在对面这一带那一栏的左边（不再落到段落中间）
      if (!own.length) continue
      const top = Math.min(...own.map((r) => r[1]))
      const bottom = Math.max(...own.map((r) => r[1] + r[3]))
      const band = pageLines(toSide).filter((r) => r[1] < bottom && r[1] + r[3] > top)
      bars = barsOf(own, band).map((b) => ({ ...b, top, bottom }))
      bars = bars.slice(0, 1).map((b) => ({ ...b, left: Math.min(...bars.map((x) => x.left)) }))
    }
    const key = rects.length ? rects.map((r) => r.join(',')).join(';') : `${a.id}`
    const list = out[toSide]
    const same = list.find((m) => m.key === key)
    if (same) {
      same.ids.push(a.id)
      for (const b of bars) if (!same.bars.some((x) => Math.abs(x.left - b.left) < 0.01 && x.top <= b.top && x.bottom >= b.bottom)) same.bars.push(b)
    } else list.push({ key, ids: [a.id], color: a.color, rects, bars })
  }
  return out
}
