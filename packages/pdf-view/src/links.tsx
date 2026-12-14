/**
 * PDF 页上的网址能点（2026-12-14 task-blobz，用户「这个网址能不能也变成可点击的状态」）：画布笔记读 PDF、ParaRead 原页和译页共用。
 *
 * - 哪些算：PDF 自带的网址链接（pdf.js 的链接注释，只收 http、https），加上文字层里认出来的网址（urls.ts：http(s)、www.、doi:、arXiv，
 *   跨行断开的拼回）。ParaRead 的译页是 BabelDOC 重新生成的，链接注释没带过去，只能靠认字。两种盖在同一处时用 PDF 自带的。
 * - 样子：每个网址底下一道淡下划线；鼠标停上去整个网址（跨行的几块一起）铺一层淡底、下划线加深，指针变手形，
 *   0.3 秒后在网址下面出悬停提示，写完整网址。颜色在 links.css，宿主用 CSS 变量换。
 * - 方框（.pdf-links 那一层）不接鼠标：选字、划线、框选照旧，从网址上开始拖照样选得了字。停在哪、点了哪由 usePdfLinkHover
 *   按坐标认（挂在宿主的滚动区上）；按下到松开挪了 4 像素以上、或者选着字，就不算点。
 * - 点了怎么开由宿主定：ParaRead 交给系统浏览器（和它别处的外链一样），画布笔记在内置浏览器（右栏网页）里开。
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { findUrls } from './urls'
import './links.css'

/** 页内比例的方框 [左, 上, 宽, 高] */
export type Box = [number, number, number, number]
export interface PageLink {
  url: string
  /** 一个网址占的几块（跨行的一行一块） */
  boxes: Box[]
  /** pdf：PDF 自带的链接；text：从字里认出来的 */
  from: 'pdf' | 'text'
}

/** 文字层里认得出的网址。layer 是 .textLayer，page 是它所在的页面元素（方框按它的大小折成比例） */
export function textLinks(layer: HTMLElement, page: HTMLElement): PageLink[] {
  // 一个字块（pdf.js 一个 span，对齐时在里面加的小块 .tf 不算）一段；同一行挨着的块直接接上、隔开的补空格，换行补 \n
  const nodes: { node: Text; start: number }[] = []
  let text = ''
  let prev: { item: Element; r: DOMRect } | null = null
  const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType === Node.ELEMENT_NODE) {
      if ((n as Element).tagName === 'BR' && text && !text.endsWith('\n')) text += '\n'
      continue
    }
    const node = n as Text
    if (!node.data) continue
    const item = node.parentElement?.closest('span:not(.tf)')
    if (!item) continue
    if (prev && prev.item !== item) {
      const r = item.getBoundingClientRect()
      const a = prev.r
      const h = Math.min(a.height, r.height) || 1
      const sameLine = Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top) > h * 0.5
      if (!sameLine) {
        if (!text.endsWith('\n')) text += '\n'
      } else if (r.left - a.right > h * 0.15 && !/\s$/.test(text) && !/^\s/.test(node.data)) text += ' '
      prev = { item, r }
    } else if (!prev) prev = { item, r: item.getBoundingClientRect() }
    nodes.push({ node, start: text.length })
    text += node.data
  }
  const hits = findUrls(text)
  if (!hits.length) return []
  const pr = page.getBoundingClientRect()
  if (!pr.width || !pr.height) return []
  return hits.map((h) => {
    const rects: DOMRect[] = []
    for (const { node, start } of nodes) {
      const a = Math.max(h.start, start)
      const b = Math.min(h.end, start + node.data.length)
      if (a >= b) continue
      const range = document.createRange()
      range.setStart(node, a - start)
      range.setEnd(node, b - start)
      for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) rects.push(r)
    }
    return { url: h.url, from: 'text' as const, boxes: lineBoxes(rects).map((r) => [(r.left - pr.left) / pr.width, (r.top - pr.top) / pr.height, r.width / pr.width, r.height / pr.height] as Box) }
  })
}

/** 屏幕上的一块（DOMRect 也行） */
export interface Edges {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * 同一行的几块并成一块（上下重叠超过矮的那块一半算同一行），按先后：一个网址、一道划线在一行里是好几块（一个词一个 span，
 * 量 Range 时外层、里层的 span 和字本身还各出一块、叠在一起），并成一行一块。网址方框、画布笔记读 PDF 的划线共用
 */
export function lineBoxes(rects: Iterable<Edges>): (Edges & { width: number; height: number })[] {
  const out: (Edges & { width: number; height: number })[] = []
  for (const r of rects) {
    const same = out.find((o) => Math.min(o.bottom, r.bottom) - Math.max(o.top, r.top) > Math.min(o.bottom - o.top, r.bottom - r.top) * 0.5)
    if (!same) out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.right - r.left, height: r.bottom - r.top })
    else {
      same.left = Math.min(same.left, r.left)
      same.top = Math.min(same.top, r.top)
      same.right = Math.max(same.right, r.right)
      same.bottom = Math.max(same.bottom, r.bottom)
      same.width = same.right - same.left
      same.height = same.bottom - same.top
    }
  }
  return out
}

/** 这一页 PDF 自带的网址链接（http、https；跳到文中别处的内部链接不在这里，宿主自己管） */
export async function annotLinks(doc: PDFDocumentProxy, n: number): Promise<PageLink[]> {
  const page = await doc.getPage(n)
  const vp = page.getViewport({ scale: 1 })
  const annots = (await page.getAnnotations({ intent: 'display' })) as { subtype?: string; rect?: number[]; url?: string }[]
  return annots
    .filter((a) => a.subtype === 'Link' && a.rect && a.url && /^https?:/i.test(a.url))
    .map((a) => {
      const [x1, y1] = vp.convertToViewportPoint(a.rect![0]!, a.rect![1]!) as [number, number]
      const [x2, y2] = vp.convertToViewportPoint(a.rect![2]!, a.rect![3]!) as [number, number]
      return { url: a.url!, from: 'pdf' as const, boxes: [[Math.min(x1, x2) / vp.width, Math.min(y1, y2) / vp.height, Math.abs(x2 - x1) / vp.width, Math.abs(y2 - y1) / vp.height] as Box] }
    })
}

/**
 * PDF 自带链接的方框常比字松（hyperref 四周多放 1 点、有的出版社整行一个框），下划线会画在字下面老远、伸出字外：
 * 换成框里那几个词（中心在框里的）每行一块；框里没有字（图上的链接）照原样
 */
export function fitToWords(links: PageLink[], layer: HTMLElement, page: HTMLElement): PageLink[] {
  const pr = page.getBoundingClientRect()
  if (!pr.width || !pr.height || !links.some((l) => l.from === 'pdf')) return links
  const words: DOMRect[] = []
  const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n as Text
    if (!t.data.trim()) continue
    const range = document.createRange()
    range.selectNodeContents(t)
    for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) words.push(r)
  }
  return links.map((l) => {
    if (l.from !== 'pdf') return l
    const inside = words.filter((r) =>
      l.boxes.some((b) => {
        const x = (r.left + r.width / 2 - pr.left) / pr.width
        const y = (r.top + r.height / 2 - pr.top) / pr.height
        return x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3]
      })
    )
    if (!inside.length) return l
    return { ...l, boxes: lineBoxes(inside).map((r) => [(r.left - pr.left) / pr.width, (r.top - pr.top) / pr.height, r.width / pr.width, r.height / pr.height] as Box) }
  })
}

/** 两种合起来：认出来的网址有一半以上盖在 PDF 自带的链接下面的，用自带的 */
export function mergeLinks(pdf: PageLink[], text: PageLink[]): PageLink[] {
  const area = (b: Box): number => b[2] * b[3]
  const inter = (a: Box, b: Box): number => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]))
  const covered = (t: PageLink): boolean => t.boxes.some((b) => pdf.some((p) => p.boxes.some((q) => inter(b, q) > area(b) * 0.5)))
  return [...pdf, ...text.filter((t) => !covered(t))]
}

const annotCache = new WeakMap<PDFDocumentProxy, Map<number, Promise<PageLink[]>>>()
function annotsOf(doc: PDFDocumentProxy, n: number): Promise<PageLink[]> {
  let m = annotCache.get(doc)
  if (!m) annotCache.set(doc, (m = new Map()))
  let p = m.get(n)
  if (!p) {
    // 读不出注释（坏的 PDF）当没有链接，字里认出来的照样能点
    p = annotLinks(doc, n).catch((e: unknown) => (console.error('读 PDF 链接出错', e), []))
    m.set(n, p)
  }
  return p
}

/**
 * 一页上的网址方框：放在页面元素里（和文字层同一个父元素），文字层画好一次 ready 加一（usePdfPage 的 onText）。
 * 方框是页内比例，换倍数不用重算；换了一份 PDF（对照里译页翻好了）、文字层重建时重认。
 */
export function PdfLinks(p: { doc: PDFDocumentProxy | null; n: number; ready: number; text: RefObject<HTMLElement | null>; hidden?: boolean }) {
  const [links, setLinks] = useState<PageLink[]>([])
  // 一个网址跨行的几块用同一个记号（悬停时一起变深）；对照里原页、译页页码一样，记号带上这一层自己的 id
  const id = useId()
  const { doc, n, ready, text, hidden } = p
  useEffect(() => {
    setLinks([])
    if (!doc || !ready || hidden) return
    let alive = true
    // 文字层排好版再量（对齐 fitTextLayer 改完 DOM 的下一帧）
    const raf = requestAnimationFrame(() => {
      const layer = text.current
      const page = layer?.parentElement
      if (!layer || !page) return
      const found = textLinks(layer, page)
      void annotsOf(doc, n).then((pdf) => alive && setLinks(mergeLinks(fitToWords(pdf, layer, page), found)))
    })
    return () => {
      alive = false
      cancelAnimationFrame(raf)
    }
  }, [doc, n, ready, text, hidden])
  if (!links.length || hidden) return null
  return (
    <div className="pdf-links">
      {links.flatMap((l, i) =>
        l.boxes.map((b, j) => <div key={`${i}:${j}`} className="pdf-url" data-link={`${id}${i}`} data-url={l.url} data-from={l.from} style={{ left: `${b[0] * 100}%`, top: `${b[1] * 100}%`, width: `${b[2] * 100}%`, height: `${b[3] * 100}%` }} />)
      )}
    </div>
  )
}

/** 屏幕上这一点下面的网址方框 */
function boxAt(root: HTMLElement, x: number, y: number): HTMLElement | null {
  for (const el of root.querySelectorAll<HTMLElement>('.pdf-url')) {
    const r = el.getBoundingClientRect()
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return el
  }
  return null
}

/** 悬停提示：先放在网址下面左对齐，量完自己的宽高再挪进窗口；下面放不下翻到网址上面 */
function Tip(p: { url: string; at: DOMRect; className: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const below = p.at.bottom + 6
    const top = below + h > innerHeight - 6 ? p.at.top - 6 - h : below
    el.style.left = `${Math.max(6, Math.min(p.at.left, innerWidth - w - 6))}px`
    el.style.top = `${Math.max(6, top)}px`
    el.style.visibility = ''
  }, [p.url, p.at])
  return (
    <div ref={ref} className={`pdf-url-tip ${p.className}`} role="tooltip" data-testid="pdf-url-tip" style={{ visibility: 'hidden' }}>
      {p.url}
    </div>
  )
}

/**
 * 挂在宿主的滚动区上（root）：停在网址上指针变手形、那个网址整个变深、0.3 秒后出悬停提示；点了交给 open。
 * off：这一下不算（框选、手写、按着 Alt 框一块时）。tipClass：悬停提示用宿主自己的提示样子。
 * 回来的 at(x, y)：宿主松开鼠标时先问一下点的是不是网址（是就不再当成点了划线、空白处）；tip 放进宿主的界面里。
 */
export function usePdfLinkHover(o: { root: RefObject<HTMLElement | null>; open: (url: string, e: MouseEvent) => void; off?: (e: MouseEvent) => boolean; tipClass: string }): { at: (x: number, y: number) => string | null; tip: ReactNode } {
  const [tip, setTip] = useState<{ url: string; at: DOMRect } | null>(null)
  const cfg = useRef(o)
  cfg.current = o
  const { root } = o
  useEffect(() => {
    const el = root.current
    if (!el) return
    let hot: string | null = null
    let timer = 0
    let down: { x: number; y: number } | null = null
    const light = (key: string | null): void => {
      if (key === hot) return
      if (hot) for (const b of el.querySelectorAll(`.pdf-url[data-link="${hot}"]`)) b.classList.remove('on')
      hot = key
      el.classList.toggle('pdf-link-hot', !!key)
      clearTimeout(timer)
      setTip(null)
      if (!key) return
      const boxes = [...el.querySelectorAll<HTMLElement>(`.pdf-url[data-link="${key}"]`)]
      for (const b of boxes) b.classList.add('on')
      const url = boxes[0]?.dataset.url
      // 跨行的网址提示放在最后一块下面（指着哪块都一样，不跟着跳）
      const last = boxes[boxes.length - 1]
      if (url && last) timer = window.setTimeout(() => setTip({ url, at: last.getBoundingClientRect() }), 300)
    }
    const move = (e: MouseEvent): void => {
      // 按着键在拖（选字、框选、手写）：不亮
      if (e.buttons || cfg.current.off?.(e)) return light(null)
      light(boxAt(el, e.clientX, e.clientY)?.dataset.link ?? null)
    }
    const leave = (): void => light(null)
    const press = (e: MouseEvent): void => {
      down = { x: e.clientX, y: e.clientY }
      light(null)
    }
    const click = (e: MouseEvent): void => {
      const d = down
      down = null
      if (e.button !== 0 || e.ctrlKey || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return
      if (cfg.current.off?.(e)) return
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed) return
      const url = boxAt(el, e.clientX, e.clientY)?.dataset.url
      if (!url) return
      e.preventDefault()
      cfg.current.open(url, e)
    }
    el.addEventListener('mousemove', move, { passive: true })
    el.addEventListener('mouseleave', leave)
    el.addEventListener('mousedown', press, true)
    el.addEventListener('click', click)
    el.addEventListener('scroll', leave, { passive: true })
    return () => {
      light(null)
      el.removeEventListener('mousemove', move)
      el.removeEventListener('mouseleave', leave)
      el.removeEventListener('mousedown', press, true)
      el.removeEventListener('click', click)
      el.removeEventListener('scroll', leave)
    }
  }, [root])
  return {
    at: (x, y) => {
      const el = root.current
      return el ? (boxAt(el, x, y)?.dataset.url ?? null) : null
    },
    tip: tip ? <Tip url={tip.url} at={tip.at} className={o.tipClass} /> : null
  }
}
