// PDF 看法（原文、对照、译文）里的引用编号（2026-12-14 task-ewzem 方向 A）：
// - 参考文献表：pdf.js 读每页的字（getTextContent，带坐标）拼成行，最后一个 References 标题后面的行交给 shared/refs.ts 的 splitRefs 拆条
//   （和重排看法的 findReferences 同一个拆法），每条记下在第几页、占哪几块（页内比例）。重排结果没有页码和坐标，所以 PDF 看法直接读 PDF 的字。
// - 正文里的编号：在每页 pdf.js 文字层（选字、划线也靠它）上找 findCites（作者-年份体用 findAuthorYear），量出页内比例的方框。
// 扫描版（没有文字）什么都认不出，也就什么都不标。
import type * as PdfJs from 'pdfjs-dist'
import { citeQuote, findAuthorYear, findCites, REF_HEAD, splitRefs, type CiteHit } from '@shared/refs'
import { normRects } from './selection'

/** 参考文献表里的一条：在原 PDF 第几页、占哪几块（页内比例 [x, y, w, h]，跨栏、跨页的有好几块） */
export interface RefItem {
  n: string
  text: string
  page: number
  rects: { page: number; r: number[] }[]
}
export interface RefTable {
  /** num：编号体；ay：作者-年份体；none：没认出参考文献表 */
  kind: 'num' | 'ay' | 'none'
  entries: RefItem[]
  /** 参考文献标题在第几页（认不出那一条时给「转到第 n 页」） */
  page: number | null
  /** 表认得准：正文里最大的编号不超过表里的条数（超了整张表当认不准，点哪个都是「未找到」） */
  reliable: boolean
}

interface Line {
  text: string
  page: number
  x: number
  right: number
  top: number
  bottom: number
}

/** 一页的字拼成行（页内比例坐标）。pdf.js 的字按内容流的顺序给，双栏论文一般先左栏后右栏 */
async function pageLines(pdf: PdfJs.PDFDocumentProxy, n: number): Promise<Line[]> {
  const page = await pdf.getPage(n)
  const vp = page.getViewport({ scale: 1 })
  const tc = await page.getTextContent()
  const out: Line[] = []
  let cur: (Line & { base: number; h: number }) | null = null
  const push = (): void => {
    if (cur && cur.text.trim()) out.push({ text: cur.text.replace(/\s+/g, ' ').trim(), page: n, x: cur.x / vp.width, right: cur.right / vp.width, top: (cur.base - cur.h * 0.82) / vp.height, bottom: (cur.base + cur.h * 0.22) / vp.height })
    cur = null
  }
  for (const it of tc.items) {
    if (!('str' in it)) continue
    const [x, base] = vp.convertToViewportPoint(it.transform[4], it.transform[5]) as number[]
    const h = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10
    const w = it.width
    if (cur && Math.abs(base - cur.base) < cur.h * 0.5 && x >= cur.right - cur.h) {
      if (it.str && !/\s$/.test(cur.text) && !/^\s/.test(it.str) && x - cur.right > h * 0.15) cur.text += ' '
      cur.text += it.str
      cur.right = Math.max(cur.right, x + w)
    } else if (it.str.trim()) {
      push()
      cur = { text: it.str, page: n, x, right: x + w, top: 0, bottom: 0, base, h }
    }
    if (it.hasEOL) push()
  }
  push()
  return out
}

const STOP = /^\s*(?:[A-Z]\.?\s+)?(appendix|appendices|supplementary|acknowledge?ments?)\b/i
const tables = new WeakMap<PdfJs.PDFDocumentProxy, Promise<RefTable>>()

/** 读一遍整篇的字，认出参考文献表（同一份 PDF 只读一次） */
export function refTable(pdf: PdfJs.PDFDocumentProxy): Promise<RefTable> {
  let p = tables.get(pdf)
  if (!p) {
    p = readTable(pdf)
    tables.set(pdf, p)
  }
  return p
}

async function readTable(pdf: PdfJs.PDFDocumentProxy): Promise<RefTable> {
  const none: RefTable = { kind: 'none', entries: [], page: null, reliable: false }
  // 很长的 PDF（书、论文集）只读最后 BIG 页找参考文献表，正文最大编号那一项不查（当它认得准）
  const BIG = 120
  const from = pdf.numPages > BIG ? pdf.numPages - BIG + 1 : 1
  const pages: Line[][] = Array.from({ length: pdf.numPages }, () => [])
  for (let n = from; n <= pdf.numPages; n++) pages[n - 1] = await pageLines(pdf, n).catch(() => [])
  if (!pages.some((l) => l.length)) return none
  // 最后一个 References 标题（照 matrix.ts 的 refsStart：要在全文 40% 以后，免得认到目录或引言里的一行）
  let at: { page: number; i: number } | null = null
  for (let p = pages.length - 1; p >= 0 && !at; p--) {
    if (pages.length > 2 && p + 1 <= pages.length * 0.4) break
    for (let i = pages[p].length - 1; i >= 0; i--) {
      const s = pages[p][i].text
      if (s.length <= 40 && REF_HEAD.test(s) && !/[a-z]{3,}\s+[a-z]{3,}/.test(s.replace(REF_HEAD, ''))) {
        at = { page: p, i }
        break
      }
    }
  }
  if (!at) return none
  // 标题后面的行，到附录、致谢为止；页眉页脚（页码、刊名）不要
  const lines: Line[] = []
  outer: for (let p = at.page; p < pages.length; p++)
    for (let i = p === at.page ? at.i + 1 : 0; i < pages[p].length; i++) {
      const l = pages[p][i]
      if (STOP.test(l.text) && l.text.length < 60) break outer
      if (/^\d{1,4}$/.test(l.text) || l.top < 0.045 || l.bottom > 0.955) continue
      lines.push(l)
    }
  if (!lines.length) return none
  let split = splitRefs(lines.map((l) => l.text))
  const numbered = split.some((e) => e.numbered)
  if (!numbered) split = splitRefs(lines.map((l) => l.text), hangStarts(lines))
  // 每条的方框：同一页同一栏的行并成一块，栏宽照整栏（左右齐），亮一下时是一整条
  const colOf = (l: Line): number => (l.x >= 0.45 ? 1 : 0)
  const span = new Map<string, { x: number; right: number }>()
  for (const l of lines) {
    const k = `${l.page}:${colOf(l)}`
    const s = span.get(k)
    span.set(k, s ? { x: Math.min(s.x, l.x), right: Math.max(s.right, l.right) } : { x: l.x, right: l.right })
  }
  const entries: RefItem[] = split.map((e) => {
    const groups = new Map<string, { page: number; top: number; bottom: number; k: string }>()
    for (let i = e.seg; i <= e.segEnd; i++) {
      const l = lines[i]
      const k = `${l.page}:${colOf(l)}`
      const g = groups.get(k)
      groups.set(k, g ? { ...g, top: Math.min(g.top, l.top), bottom: Math.max(g.bottom, l.bottom) } : { page: l.page, top: l.top, bottom: l.bottom, k })
    }
    const pad = 0.004
    const rects = [...groups.values()].map((g) => {
      const s = span.get(g.k)!
      return { page: g.page, r: [s.x - pad, g.top - pad, s.right - s.x + 2 * pad, g.bottom - g.top + 2 * pad].map((v) => Math.round(v * 10000) / 10000) }
    })
    return { n: e.n, text: e.text, page: rects[0].page, rects }
  })
  // 正文里最大的编号比表里的条数还多：整张表认不准
  let reliable = true
  if (numbered && from === 1) {
    let max = 0
    for (let p = 0; p <= at.page; p++) {
      const body = (p === at.page ? pages[p].slice(0, at.i) : pages[p]).map((l) => l.text).join(' ')
      for (const c of findCites(body)) for (const n of c.ns) max = Math.max(max, Number(n))
    }
    const top = Math.max(0, ...entries.map((e) => Number(e.n)))
    reliable = max <= top
  }
  return { kind: numbered ? 'num' : 'ay', entries, page: at.page + 1, reliable }
}

/** 没有编号的表（作者-年份体）：悬挂缩进的，顶格的行是一条的开头；不缩进的，上一行以句号结尾、这一行像「姓, 名」开头的算新的一条 */
function hangStarts(lines: Line[]): boolean[] {
  const key = (l: Line): string => `${l.page}:${l.x >= 0.45 ? 1 : 0}`
  const min = new Map<string, number>()
  for (const l of lines) min.set(key(l), Math.min(min.get(key(l)) ?? 1, l.x))
  const hang = lines.some((l) => l.x - min.get(key(l))! > 0.008 && l.x - min.get(key(l))! < 0.06)
  return lines.map((l, i) => {
    if (i === 0) return true
    if (hang) return l.x - min.get(key(l))! <= 0.005
    return /[.)]$/.test(lines[i - 1].text) && /^\p{Lu}[\p{L}'’-]+,\s*\p{Lu}/u.test(l.text)
  })
}

/** 正文里的一处引用编号：在这一页上的方框（页内比例）、每个数字的方框（点在哪个数上看哪条）、那一行的几个词 */
export interface CiteMark {
  key: string
  page: number
  side: 'src' | 'tr'
  ns: string[]
  rects: number[][]
  parts: { n: string; rects: number[][] }[]
  quote: string
}

/**
 * 一页文字层里的引用编号。文字层是一段段 span：两段之间没空格、又隔开了（换行、跳了一截）的补一个空格再找，
 * 免得「attention」「[7]」被当成一个词。落在参考文献表那几条里的（表里自己的 [1]、[2]）不算。
 */
export function citeMarks(layer: HTMLElement, pageEl: HTMLElement, table: RefTable, page: number, side: 'src' | 'tr'): CiteMark[] {
  if (table.kind === 'none' && !layer.textContent?.includes('[')) return []
  const nodes: Text[] = []
  const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  for (let n = w.nextNode(); n; n = w.nextNode()) if ((n as Text).data) nodes.push(n as Text)
  let all = ''
  const map: ({ node: Text; off: number } | null)[] = []
  let prevRect: DOMRect | null = null
  for (const node of nodes) {
    const rect = node.parentElement?.getBoundingClientRect() ?? null
    if (all && !/\s$/.test(all) && !/^\s/.test(node.data) && prevRect && rect && (Math.abs(rect.top - prevRect.top) > prevRect.height * 0.5 || rect.left - prevRect.right > prevRect.height * 0.15)) {
      all += ' '
      map.push(null)
    }
    for (let i = 0; i < node.data.length; i++) map.push({ node, off: i })
    all += node.data
    prevRect = rect
  }
  const hits: CiteHit[] = table.kind === 'ay' ? findAuthorYear(all, table.entries) : findCites(all)
  const range = (a: number, b: number): Range | null => {
    while (a < b && !map[a]) a++
    while (b > a && !map[b - 1]) b--
    if (a >= b) return null
    const r = document.createRange()
    r.setStart(map[a]!.node, map[a]!.off)
    r.setEnd(map[b - 1]!.node, map[b - 1]!.off + 1)
    return r
  }
  const inRefs = (r: number[]): boolean =>
    table.entries.some((e) => e.rects.some((q) => q.page === page && r[0] + r[2] / 2 >= q.r[0] && r[0] + r[2] / 2 <= q.r[0] + q.r[2] && r[1] + r[3] / 2 >= q.r[1] && r[1] + r[3] / 2 <= q.r[1] + q.r[3]))
  const out: CiteMark[] = []
  for (const h of hits) {
    const r = range(h.start, h.end)
    if (!r) continue
    const rects = normRects(r, pageEl)
    if (!rects.length || rects.some(inRefs)) continue
    const parts = h.parts.flatMap((p) => {
      const q = range(p.start, p.end)
      return q ? [{ n: p.n, rects: normRects(q, pageEl) }] : []
    })
    out.push({ key: `${page}:${side}:${out.length}`, page, side, ns: h.ns, rects, parts, quote: citeQuote(all, h.start, h.end) })
  }
  return out
}
