import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isSettled } from '@shared/explain'
import type * as PdfJs from 'pdfjs-dist'
import type { Annotation, Idea, Paper, ReadPosition, Ink} from '@shared/types'
import type { LayoutTrState } from '@shared/layoutTr'
import type { TrPair } from '@shared/sentAlign'
import { IdeaGutter, useIdeaPeek, type Peek } from './IdeaMarks'
import { pdfjs } from '../lib/pdf'
import { PdfLinks, SETTLE_MS, textInBox, usePdfLinkHover, usePdfPage } from '@cn/pdf-view'
import { findTextRange, normRects, selectionText } from '../lib/selection'
import { sentMarks, type SentMark } from '../lib/sentMarks'
import { useNoteCard, type NoteActions } from './NoteCard'
import type { Jump } from './Reader'
import type { SelInfo } from './Selection'
import { t } from '@shared/i18n'
import { useJumpBack, type BackHandle } from './BackPill'
import { CiteLayer, CiteProvider, usePdfCites } from './PdfCites'

interface Size {
  w: number
  h: number
}

// 手写笔：当前选的是笔（带颜色）还是橡皮；笔画粗细（缩放 100% 时的像素）
export type InkTool = { kind: 'pen'; color: string } | { kind: 'eraser' }
export const INK_WIDTH = 2.5
export const INK_COLORS = ['#e5484d', '#2f6fde', '#1d1d1f']

/**
 * 对照、译文看法（保版面翻译）：一行一页，左原页右译页（side），窄时原页在上译页在下（stack），或者只有译页（mono）。
 * 译页是 BabelDOC 出的译文 PDF 里的一页（docs 按文件名），版面和原页一样，所以框、划线都用同一套页内比例坐标。
 * 还没翻到的页：放变灰的原页，上面一张小卡（pending 画）。
 */
export interface TrView {
  layout: 'side' | 'stack' | 'mono'
  /** 左右并排放大后自动上下排的：「适合宽度」照两页并排算，倍数接着用，页不跳大小 */
  fitPair?: boolean
  state: LayoutTrState | null
  docs: Record<string, PdfJs.PDFDocumentProxy>
  /** 翻好的页上每段的英文和中文：对面那页按句铺底色用 */
  pairs: TrPair[]
  pending: (n: number) => React.ReactNode
}
export type PageSide = 'src' | 'tr'
// 对照里页上面那一行「第 9 页 · 原文」的高
const LABEL = 24
/** 缩放范围（相对「适合宽度」）：50% 到 300% */
export const ZOOM_MIN = 0.5
export const ZOOM_MAX = 3

// 第一行页离滚动区顶的距离（.pdf-scroller 的 padding-top）
const TOP = 24
// 左右两页之间、上下两页之间
const GAP_X = 16
const GAP_Y = 8

// 原文模式：pdf.js 连续滚动。页面进入视口附近才渲染画布和文字层；高亮是盖在文字层上的矩形。
export function PdfView(props: {
  /** 对照、译文看法；原文看法没有 */
  tr?: TrView
  pdf: PdfJs.PDFDocumentProxy
  paper: Paper
  anns: Annotation[]
  ideas: Idea[]
  focusIdea: string | null
  onIdeaLibrary: (i: Idea) => void
  onIdeaRemove: (i: Idea) => void
  zoom: number
  /** 触控板捏合（ctrl + 滚轮）：要换的倍数 */
  onZoom?: (z: number) => void
  invert: boolean
  boxMode: boolean
  shot: { page: number; frac: [number, number, number, number]; side?: PageSide } | null
  jump: Jump | null
  hoverAnn: string | null
  initial: ReadPosition
  onPosition: (page: number, frac: number, progress: number) => void
  onSelect: (s: SelInfo | null) => void
  onBox: (dataUrl: string, page: number, frac: [number, number, number, number], text: string, side: PageSide) => void
  onRectsFound: (a: Annotation, rects: number[][]) => void
  inkTool: InkTool | null
  inks: Ink[]
  onInkAdd: (k: { page: number; points: [number, number][] }) => void
  onInkErase: (id: string) => void
  backHandle?: BackHandle
  /** 引用编号小卡里「⋯ › 打开」文献库里已有的那篇 */
  onOpenPaper?: (id: string) => void
  /** 划线笔记悬停卡卡头的含义名、「在笔记中查看」（「编辑」这里自己开笔记卡） */
  notes?: Omit<NoteActions, 'onEdit'>
}) {
  const ideaPeek = useIdeaPeek()
  const { pdf } = props
  const scroller = useRef<HTMLDivElement>(null)
  // 所有页（对照里原页、译页）都在这一层里：捏合时只给它 CSS transform，两边一起跟手
  const content = useRef<HTMLDivElement>(null)
  // 后退记的是「第几页、视口顶在那页的哪」（换倍数、换排法以后还是那一行），回来以后刚才点的编号再亮一下（PdfCites）
  const back = useJumpBack(scroller, props.backHandle, {
    save: () => {
      const sc = scroller.current
      if (!sc) return null
      const top = sc.getBoundingClientRect().top
      for (const el of sc.querySelectorAll<HTMLElement>('.page')) {
        const r = el.getBoundingClientRect()
        if (r.bottom > top) return { page: Number(el.dataset.page), side: el.dataset.side as PageSide, dy: (top - r.top) / r.height }
      }
      return null
    },
    restore: (a, e) => {
      const sc = scroller.current
      const el = pageEl(a.page, a.side)
      if (!sc || !el) return false
      sc.scrollTop += el.getBoundingClientRect().top + a.dy * el.getBoundingClientRect().height - sc.getBoundingClientRect().top
      if (e.key) cites.flashBack(e.key)
      return true
    }
  })
  const cites = usePdfCites({
    pdf,
    scanned: props.paper.scanned,
    scroller,
    remember: back.remember,
    onOpenPaper: (id) => props.onOpenPaper?.(id),
    // 转到参考文献那一条：滚到视口上方三分之一（只看译文时转到译页）
    goTo: (n, side, fy) => {
      const sc = scroller.current
      const el = pageEl(n, layout === 'mono' ? 'tr' : side) ?? pageEl(n)
      if (!sc || !el) return
      const r = el.getBoundingClientRect()
      sc.scrollTop += r.top + fy * r.height - sc.getBoundingClientRect().top - sc.clientHeight / 3
    }
  })
  const [sizes, setSizes] = useState<Size[] | null>(null)
  const [width, setWidth] = useState(0)
  const [visible, setVisible] = useState<Set<number>>(new Set([1, 2]))
  const [page, setPage] = useState(1)
  const [chip, setChip] = useState(false)
  const [chipEdit, setChipEdit] = useState(false)
  const [found, setFound] = useState<Record<string, number[][]>>({})
  const [flashAnn, setFlashAnn] = useState<string | null>(null)
  // 点了一边的划线（或对面的底色），另一边对应处闪一下：闪哪一边、哪几处划线的；n 每次加一，再点同一处也重新闪
  const [flashMark, setFlashMark] = useState<{ side: PageSide; ids: string[]; n: number } | null>(null)
  const flashNo = useRef(0)
  // 对照里每页对面要画的整句底色和段竖线（键是「页:边」），两页的文字层都好了才算，算过的页滚出去也留着
  const [marks, setMarks] = useState<Record<string, SentMark[]>>({})
  const [box, setBox] = useState<{ page: number; side: PageSide; x0: number; y0: number; x1: number; y1: number } | null>(null)
  const tr = props.tr
  const layout = tr?.layout
  // 这一页在页面上的那个元素：对照里一页有原页、译页两个
  const pageEl = (n: number, side: PageSide = layout === 'mono' ? 'tr' : 'src'): HTMLElement | null => scroller.current?.querySelector<HTMLElement>(`.page[data-page="${n}"][data-side="${side}"]`) ?? null
  // 对照（不含只看译文）：算第 n 页两边对面的标记。文字层好了（PageView 的 onText）、划线或段落对应变了时算
  const annsRef = useRef(props.anns)
  annsRef.current = props.anns
  const foundRef = useRef<Record<string, number[][]>>({})
  const pairs = tr?.pairs
  const markPage = useCallback(
    (n: number) => {
      if (!pairs || layout === 'mono') return
      const sc = scroller.current
      const q = (side: PageSide): Element | null => sc?.querySelector(`.page[data-page="${n}"][data-side="${side}"]:not(.pending)`) ?? null
      const m = sentMarks(q('src'), q('tr'), annsRef.current.filter((a) => a.mode === 'pdf' && a.page === n), pairs, n, foundRef.current)
      if (!m) return
      setMarks((old) => {
        const next = { ...old, [`${n}:src`]: m.src, [`${n}:tr`]: m.tr }
        return JSON.stringify(old[`${n}:src`]) === JSON.stringify(m.src) && JSON.stringify(old[`${n}:tr`]) === JSON.stringify(m.tr) ? old : next
      })
    },
    [pairs, layout]
  )
  const onText = useCallback((n: number) => markPage(n), [markPage])
  useEffect(() => {
    if (!tr || layout === 'mono') return
    const pages = new Set(props.anns.flatMap((a) => (a.mode === 'pdf' && a.page ? [a.page] : [])))
    for (const key of Object.keys(marks)) pages.add(Number(key.split(':')[0]))
    for (const n of pages) markPage(n)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.anns, markPage])
  /** 闪 side 那一边这几处划线对应的东西（划线本身、底色、竖线）；看不见时先滚到窗口中间再闪 */
  const flashOn = (side: PageSide, ids: string[]): void => {
    const sc = scroller.current
    if (!sc) return
    const els = [...sc.querySelectorAll<HTMLElement>(`.page[data-side="${side}"] [data-anns], .page[data-side="${side}"] .pdf-hl`)].filter((e) => (e.dataset.anns ?? e.dataset.ann ?? '').split(' ').some((id) => ids.includes(id)))
    // 有底色的只闪底色，没有才闪竖线
    const bg = els.filter((e) => !e.classList.contains('pdf-across'))
    const shown = bg.length ? bg : els
    if (!shown.length) return
    const box = sc.getBoundingClientRect()
    const rs = shown.map((e) => e.getBoundingClientRect())
    const top = Math.min(...rs.map((r) => r.top))
    const bottom = Math.max(...rs.map((r) => r.bottom))
    let wait = 0
    if (top < box.top + 8 || bottom > box.bottom - 8) {
      sc.scrollBy({ top: (top + bottom) / 2 - (box.top + box.height / 2), behavior: 'smooth' })
      wait = 380
    }
    const n = ++flashNo.current
    setTimeout(() => setFlashMark({ side, ids, n }), wait)
    // 闪完（1.2 秒）收掉，免得之后重画时又闪
    setTimeout(() => setFlashMark((f) => (f?.n === n ? null : f)), wait + 1400)
  }
  // 手写：正在画的这一笔（页内归一化坐标），橡皮按住时一路擦
  const [drawing, setDrawing] = useState<{ page: number; points: [number, number][] } | null>(null)
  const erasing = useRef(false)
  const restored = useRef(false)
  const chipTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      const out: Size[] = []
      for (let i = 1; i <= pdf.numPages; i++) {
        const p = await pdf.getPage(i)
        const vp = p.getViewport({ scale: 1 })
        out.push({ w: vp.width, h: vp.height })
      }
      if (alive) setSizes(out)
    })()
    return () => {
      alive = false
    }
  }, [pdf])

  // 触控板双指捏合：Chromium 发的是按着 ctrl 的滚轮。对照里两边在同一行、同一个倍数，放大哪边另一边一起放大，同一段顶边对齐。
  // 捏着的时候不改倍数：整层 content 用 CSS transform 以手指为中心拉（不排版、不重画，只有合成），停手 SETTLE_MS 后才交出新倍数，
  // 排一次版、手指下那一点钉住（下面 anchor），看得到的几页按新倍数重画（@cn/pdf-view）
  const zoomRef = useRef(props.zoom)
  zoomRef.current = props.zoom
  const onZoomRef = useRef(props.onZoom)
  onZoomRef.current = props.onZoom
  // 最近一下捏合的时间（@cn/pdf-view 用它判断要不要等停手再画）
  const lastPinch = useRef(0)
  const pinch = useRef<{ z0: number; z: number; x: number; y: number; timer?: ReturnType<typeof setTimeout> } | null>(null)
  const unpinch = (): void => {
    const c = content.current
    if (pinch.current?.timer) clearTimeout(pinch.current.timer)
    pinch.current = null
    if (c) (c.style.transform = ''), (c.style.transformOrigin = ''), (c.style.willChange = '')
  }
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const commit = (): void => {
      const p = pinch.current
      if (!p) return
      const z = Math.round(p.z * 100) / 100
      lastPinch.current = 0
      if (Math.abs(z - zoomRef.current) < 0.001 || !onZoomRef.current) return unpinch()
      pinch.current = null
      pinchAt.current = { x: p.x, y: p.y }
      zoomRef.current = z
      onZoomRef.current(z)
    }
    const wheel = (e: WheelEvent): void => {
      if (!e.ctrlKey || !onZoomRef.current) return
      e.preventDefault()
      const c = content.current
      if (!c) return
      lastPinch.current = Date.now()
      let p = pinch.current
      if (!p) {
        const r = el.getBoundingClientRect()
        p = pinch.current = { z0: zoomRef.current, z: zoomRef.current, x: e.clientX - r.left, y: e.clientY - r.top }
        c.style.transformOrigin = `${el.scrollLeft + p.x - c.offsetLeft}px ${el.scrollTop + p.y - c.offsetTop}px`
        c.style.willChange = 'transform'
      }
      p.z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, p.z * Math.exp(-e.deltaY * 0.01)))
      c.style.transform = `scale(${p.z / p.z0})`
      clearTimeout(p.timer)
      p.timer = setTimeout(commit, SETTLE_MS)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const maxW = sizes ? Math.max(...sizes.map((s) => s.w)) : 600
  const fit = width ? (layout === 'side' || tr?.fitPair ? (width - 64 - GAP_X) / 2 : width - 64) / maxW : 1
  const scale = Math.max(0.3, fit * props.zoom)
  // 一行多高：原文看法一行就是一页；对照里多一行页名，上下排时一行是原页加译页
  const label = tr ? LABEL : 0
  const rowH = (h: number, lay = layout): number => (lay === 'stack' ? 2 * (label + h) + GAP_Y : label + h)
  // 视口上下各多一屏里的页（行）：这些页画画布和文字层
  const nearRows = (st: number, ch: number, sc: number): Set<number> => {
    const vis = new Set<number>()
    let y = TOP
    for (let i = 0; i < (sizes?.length ?? 0); i++) {
      const h = rowH(sizes![i].h * sc)
      if (y + h > st - ch && y < st + ch * 2) vis.add(i + 1)
      y += h + 16
    }
    return vis
  }

  // 缩放前记住页码和页内位置，布局完滚回去。捏合时记的是手指下那一点（离视口顶 dy、在手指下那页横着的比例 hx、离视口左 px），放大后它还在手指下
  const anchor = useRef<{ page: number; frac: number; dy: number; hx: { side: PageSide; fx: number } | null; px: number } | null>(null)
  const pinchAt = useRef<{ x: number; y: number } | null>(null)
  const pageTop = useCallback(
    (n: number) => {
      if (!sizes) return 0
      let y = TOP
      for (let i = 0; i < n - 1; i++) y += rowH(sizes[i].h * scale) + 16
      return y + label
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sizes, scale, layout]
  )
  const prevScale = useRef(scale)
  // 换倍数时排法也可能跟着换（左右并排放大后自动上下排）：找钉住的那一页按换之前的排法量
  const prevLayout = useRef(layout)
  if (prevScale.current !== scale && scroller.current && sizes) {
    const el = scroller.current
    const pin = pinchAt.current
    pinchAt.current = null
    const dy = pin?.y ?? 0
    const st = el.scrollTop + dy
    let y = TOP
    let n = 1
    for (let i = 0; i < sizes.length; i++) {
      const h = rowH(sizes[i].h * prevScale.current, prevLayout.current)
      if (y + h + 16 > st) {
        n = i + 1
        break
      }
      y += h + 16
    }
    // 横着：手指下的是这一行的哪一页、在那页横着的比例（捏着时整层拉着 transform，比例不受影响）。
    // 按页记、不按整层记：左右并排放大后自动上下排时，一行从两页变一页，按整层的比例会偏出去
    let hx: { side: PageSide; fx: number } | null = null
    if (pin) {
      // 手指不在页上（两页中间、上下排时页外的空白）：取横着最近的那页
      const cx = el.getBoundingClientRect().left + pin.x
      let best = Infinity
      for (const side of ['src', 'tr'] as const) {
        const r = pageEl(n, side)?.getBoundingClientRect()
        if (!r?.width) continue
        const d = Math.max(0, r.left - cx, cx - r.right)
        if (d < best) (best = d), (hx = { side, fx: (cx - r.left) / r.width })
      }
    }
    anchor.current = { page: n, frac: (st - y - label) / (sizes[n - 1].h * prevScale.current), dy, hx, px: pin?.x ?? 0 }
    prevScale.current = scale
    prevLayout.current = layout
    // 换倍数后要画哪几页在这一次就算好（照下面钉住后滚到的位置）：滚出去的页这一次就不排版（PageView 里藏起来），
    // 不然从 100% 捏到 300% 时，100% 时看得到的十来页（对照两边）的文字层都按 300% 排一遍再丢掉，停手那一下卡 150 ms
    const a = anchor.current
    const vis = nearRows(pageTop(a.page) + a.frac * sizes[a.page - 1].h * scale - a.dy, el.clientHeight, scale)
    if (!sameSet(visible, vis)) setVisible(vis)
  } else prevLayout.current = layout
  useLayoutEffect(() => {
    // 倍数变了（捏合交出来的、⌘+ / ⌘- / 菜单）：捏合时拉的 transform 和新排的版在同一帧换
    unpinch()
    if (!anchor.current || !scroller.current || !sizes) return
    const a = anchor.current
    const el = scroller.current
    el.scrollTop = pageTop(a.page) + a.frac * sizes[a.page - 1].h * scale - a.dy
    const r = a.hx ? pageEl(a.page, a.hx.side)?.getBoundingClientRect() : null
    if (a.hx && r) el.scrollLeft += r.left + a.hx.fx * r.width - (el.getBoundingClientRect().left + a.px)
    anchor.current = null
  }, [scale, sizes, pageTop])

  // 恢复上次位置
  useLayoutEffect(() => {
    if (restored.current || !sizes || !width || !scroller.current) return
    restored.current = true
    const p = props.initial.page
    if (p && p <= sizes.length) scroller.current.scrollTop = pageTop(p) + (props.initial.pageFrac ?? 0) * sizes[p - 1].h * scale - (props.initial.pageFrac ? 0 : label)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizes, width])

  const onScroll = (): void => {
    back.onScroll()
    cites.onScroll()
    preview.onLeave()
    const el = scroller.current
    if (!el || !sizes) return
    const st = el.scrollTop
    const mid = st + el.clientHeight / 3
    let y = TOP
    let n = 1
    let frac = 0
    for (let i = 0; i < sizes.length; i++) {
      const h = rowH(sizes[i].h * scale)
      if (y <= mid) {
        n = i + 1
        frac = Math.max(0, (st - y - label) / (sizes[i].h * scale))
      }
      y += h + 16
    }
    const vis = nearRows(st, el.clientHeight, scale)
    setVisible((old) => (sameSet(old, vis) ? old : vis))
    setPage(n)
    const progress = Math.min(1, (st + el.clientHeight) / el.scrollHeight)
    props.onPosition(n, Math.min(1, frac), progress)
    setChip(true)
    if (chipTimer.current) clearTimeout(chipTimer.current)
    chipTimer.current = setTimeout(() => !chipEdit && setChip(false), 1500)
  }
  useEffect(() => {
    if (sizes && width) onScroll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizes, width, scale])

  // 跳转
  useEffect(() => {
    const j = props.jump
    if (!j || j.kind !== 'page' || !sizes || !scroller.current) return
    const p = Math.min(Math.max(1, j.page), sizes.length)
    const frac = j.frac ?? 0
    scroller.current.scrollTop = pageTop(p) + Math.max(0, frac * sizes[p - 1].h * scale - 80) - (frac ? 0 : label)
    if (j.annId) {
      setFlashAnn(j.annId)
      setTimeout(() => setFlashAnn(null), 1400)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.jump?.nonce, sizes])

  // 选区：松开鼠标时看选中了什么
  const onMouseUp = (e: React.MouseEvent): void => {
    erasing.current = false
    if (drawing) {
      if (drawing.points.length >= 2) props.onInkAdd(drawing)
      setDrawing(null)
      return
    }
    if (props.inkTool) return
    if (box) return finishBox()
    if ((e.target as Element).closest('.idea-gut, .idea-peek')) return
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      // 点在网址上：交给 links 开，不再当成点了划线
      if (links.at(e.clientX, e.clientY)) return props.onSelect(null)
      // 点在已有高亮上
      const hit = hitAnn(e.clientX, e.clientY)
      // 点在引用编号上：转到参考文献那一条（认不出那一条时出小卡）
      if (!hit && cites.onClick(e)) return props.onSelect(null)
      // 对照里点了一边的划线，另一边对应处闪；点了对面的底色、竖线，划线那处闪
      if (hit && tr && layout !== 'mono') flashOn(hit.side === 'tr' ? 'src' : 'tr', [hit.id])
      const mark = !hit && tr && layout !== 'mono' ? hitMark(e.clientX, e.clientY) : null
      if (mark) {
        flashOn(mark.side === 'tr' ? 'src' : 'tr', mark.ids)
        return props.onSelect(null)
      }
      if (hit) selectAnn(hit)
      else props.onSelect(null)
      return
    }
    const range = sel.getRangeAt(0)
    const text = selectionText(sel)
    if (text.length < 2) return props.onSelect(null)
    const pg = (range.startContainer.parentElement ?? (range.startContainer as Element)).closest('.page') as HTMLElement | null
    if (!pg || pg.classList.contains('pending')) return props.onSelect(null)
    const n = Number(pg.dataset.page)
    const rects = normRects(range, pg)
    const r = range.cloneRange()
    props.onSelect({
      text,
      paragraph: paragraphAround(pg, range),
      getRect: () => r.getBoundingClientRect(),
      bounds: cellOf(pg),
      target: { mode: 'pdf', page: n, rects, ...(pg.dataset.side === 'tr' ? { side: 'tr' as const } : {}) }
    })
  }

  // 对照左右并排时划词工具条只在选区那一页那一栏里（不盖对面那页，点左边的划线是要看右边那句闪）；别的排法不限
  const cellOf = (el: Element | null): (() => DOMRect | null) | undefined => {
    const cell = tr && layout === 'side' ? el?.closest('.tr-cell') : null
    return cell ? () => cell.getBoundingClientRect() : undefined
  }
  // 对面画的底色、竖线（竖线只有 3 像素宽，左右各放宽 4 像素好点）
  const hitMark = (x: number, y: number): { side: PageSide; ids: string[] } | null => {
    for (const el of scroller.current?.querySelectorAll<HTMLElement>('.tr-sent, .pdf-across') ?? []) {
      const r = el.getBoundingClientRect()
      const pad = el.classList.contains('pdf-across') ? 4 : 0
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top && y <= r.bottom) return { side: (el.closest('.page') as HTMLElement).dataset.side as PageSide, ids: (el.dataset.anns ?? '').split(' ') }
    }
    return null
  }
  const hitAnn = (x: number, y: number): Annotation | null => {
    for (const el of document.querySelectorAll<HTMLElement>('.pdf-hl')) {
      const r = el.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return props.anns.find((a) => a.id === el.dataset.ann) ?? null
    }
    return null
  }

  // 框选：标题栏「框选」或按住 ⌥ 拖
  // 鼠标在哪一页的哪个位置（页内 0 到 1）
  const pagePoint = (e: { clientX: number; clientY: number }, page?: number): { page: number; x: number; y: number; w: number; h: number } | null => {
    const el = (page ? pageEl(page) : document.elementFromPoint(e.clientX, e.clientY)?.closest('.page[data-side="src"]')) as HTMLElement | null
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { page: Number(el.dataset.page), x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)), w: r.width, h: r.height }
  }
  // 橡皮：碰到的笔画（离任何一段不到 8 像素）整笔擦掉
  const eraseAt = (e: { clientX: number; clientY: number }): void => {
    const q = pagePoint(e)
    if (!q) return
    const near = (k: Ink): boolean =>
      k.points.some((a, i) => {
        const b = k.points[i + 1] ?? a
        const [ax, ay, bx, by, px, py] = [a[0] * q.w, a[1] * q.h, b[0] * q.w, b[1] * q.h, q.x * q.w, q.y * q.h]
        const dx = bx - ax
        const dy = by - ay
        const t_ = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0
        return Math.hypot(px - (ax + t_ * dx), py - (ay + t_ * dy)) < 8
      })
    for (const k of props.inks) if (k.page === q.page && near(k)) props.onInkErase(k.id)
  }

  /** 点了一条划线：出它的工具条；editNote（悬停卡上点了「编辑」）直接出它的笔记卡、在改的状态 */
  const selectAnn = (a: Annotation, editNote = false): void => {
    const el = document.querySelector(`[data-ann="${a.id}"]`)
    props.onSelect({ text: a.text, paragraph: '', getRect: () => el?.getBoundingClientRect() ?? null, bounds: cellOf(el), target: null, existing: a, ...(editNote ? { editNote } : {}) })
  }

  const onMouseDown = (e: React.MouseEvent): void => {
    preview.press(e)
    if (props.inkTool && e.button === 0) {
      const q = pagePoint(e)
      if (!q) return
      e.preventDefault()
      window.getSelection()?.removeAllRanges()
      if (props.inkTool.kind === 'pen') setDrawing({ page: q.page, points: [[q.x, q.y]] })
      else ((erasing.current = true), eraseAt(e))
      return
    }
    if (!(props.boxMode || e.altKey) || e.button !== 0) return
    const pg = (e.target as Element).closest('.page') as HTMLElement | null
    if (!pg || pg.classList.contains('pending')) return
    e.preventDefault()
    window.getSelection()?.removeAllRanges()
    const r = pg.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    setBox({ page: Number(pg.dataset.page), side: (pg.dataset.side as PageSide) ?? 'src', x0: x, y0: y, x1: x, y1: y })
  }
  // 网址能点（@cn/pdf-view 的 links，画布笔记读 PDF 同一套）：PDF 自带的网址链接和字里认出来的（译页上只有字），点了用系统浏览器开（和别处的外链一样）；
  // 框选、手写、按着 Alt 框一块时不算
  // 鼠标在划线笔记的悬停卡里时不认下面压着的网址
  const links = usePdfLinkHover({ root: scroller, open: (url) => void window.open(url, '_blank'), off: (e) => !!props.boxMode || !!props.inkTool || e.altKey || preview.inside(e), tipClass: 'pop note-tip url' })
  // 带笔记（或标签）的划线：悬停出整条笔记的卡（NoteCard.tsx）
  const preview = useNoteCard(
    useCallback(
      (x: number, y: number) => {
        for (const el of document.querySelectorAll<HTMLElement>('.pdf-hl.noted')) {
          const r = el.getBoundingClientRect()
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            const a = props.anns.find((n) => n.id === el.dataset.ann)
            if (a?.note || a?.label) return { key: a.id, rect: r, note: a.note, ann: a }
          }
        }
        return null
      },
      [props.anns]
    ),
    { bounds: () => scroller.current?.getBoundingClientRect() ?? null, actions: props.notes && { ...props.notes, onEdit: (a) => selectAnn(a, true) } }
  )

  const onMouseMove = (e: React.MouseEvent): void => {
    if (drawing) {
      const q = pagePoint(e, drawing.page)
      const last = drawing.points[drawing.points.length - 1]
      if (q && Math.hypot((q.x - last[0]) * q.w, (q.y - last[1]) * q.h) >= 1.5) setDrawing({ ...drawing, points: [...drawing.points, [Math.round(q.x * 1e4) / 1e4, Math.round(q.y * 1e4) / 1e4]] })
      return
    }
    if (erasing.current) return eraseAt(e)
    // 在划线笔记的悬停卡里：卡自己管，下面压着的编号、网址、划线都不认
    if (preview.inside(e)) return
    // 一次只出一个悬停提示：停在网址上出网址的提示（links），停在引用编号上出小卡（cites），这两种时都不出划线笔记的提示
    if (links.at(e.clientX, e.clientY)) {
      cites.onLeave()
      preview.onLeave()
    } else if (!box && !props.inkTool && !props.boxMode && cites.onMove(e)) return preview.onLeave()
    else preview.onMove(e)
    if (!box) return
    const pg = pageEl(box.page, box.side)
    if (!pg) return
    const r = pg.getBoundingClientRect()
    setBox({ ...box, x1: Math.min(Math.max(0, e.clientX - r.left), r.width), y1: Math.min(Math.max(0, e.clientY - r.top), r.height) })
  }
  const finishBox = (): void => {
    const b = box!
    setBox(null)
    const w = Math.abs(b.x1 - b.x0)
    const h = Math.abs(b.y1 - b.y0)
    if (w < 8 || h < 8) return
    const pg = pageEl(b.page, b.side)
    const canvas = pg?.querySelector<HTMLCanvasElement>('canvas')
    if (!canvas || !pg) return
    const k = canvas.width / pg.clientWidth
    const out = document.createElement('canvas')
    out.width = Math.round(w * k)
    out.height = Math.round(h * k)
    const x = Math.min(b.x0, b.x1)
    const y = Math.min(b.y0, b.y1)
    out.getContext('2d')!.drawImage(canvas, x * k, y * k, w * k, h * k, 0, 0, out.width, out.height)
    // 框里的文字：中心在框里的字（和画布笔记同一套，@cn/pdf-view textInBox）
    const pr = pg.getBoundingClientRect()
    const layer = pg.querySelector('.textLayer')
    const text = layer ? textInBox(layer, new DOMRect(pr.left + x, pr.top + y, w, h)) : ''
    const W = pg.clientWidth
    const H = pg.clientHeight
    props.onBox(out.toDataURL('image/png'), b.page, [x / W, y / H, w / W, h / H], text, b.side)
  }

  const jumpTo = (n: number): void => {
    if (!sizes || !scroller.current) return
    back.remember({ where: t('第 {0} 页', page) })
    scroller.current.scrollTop = pageTop(Math.min(Math.max(1, n), sizes.length)) - label
  }

  // PDF 自己的内部链接（引用角标、图表编号）：跳到它指的那一页那一处，跳之前记下位置
  const followLink = async (dest: unknown, from: number): Promise<void> => {
    if (!sizes || !scroller.current) return
    const d = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
    if (!Array.isArray(d) || d[0] == null) return
    const index = typeof d[0] === 'number' ? d[0] : await pdf.getPageIndex(d[0] as never).catch(() => -1)
    if (index < 0 || index >= sizes.length) return
    const n = index + 1
    const kind = (d[1] as { name?: string } | undefined)?.name
    const y = kind === 'XYZ' ? d[3] : kind === 'FitH' || kind === 'FitBH' ? d[2] : null
    let frac = 0
    if (typeof y === 'number') {
      const vp = (await pdf.getPage(n)).getViewport({ scale: 1 })
      frac = Math.min(1, Math.max(0, vp.convertToViewportPoint(0, y)[1] / vp.height))
    }
    back.remember({ where: t('第 {0} 页', from) })
    scroller.current.scrollTop = pageTop(n) + Math.max(0, frac * sizes[index].h * scale - 40)
  }

  return (
    <div className={'pdf-wrap' + (props.invert ? ' invert' : '')}>
      <div
        className={'pdf-scroller' + (props.boxMode ? ' box-mode' : '') + (props.inkTool ? ` ink-mode ink-${props.inkTool.kind}` : '') + (cites.over ? ' on-cite' : '')}
        ref={scroller}
        onScroll={onScroll}
        onMouseUp={onMouseUp}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseLeave={() => (preview.onLeave(), cites.onLeave())}
      >
        {preview.node}
        {links.tip}
        <CiteProvider value={cites.ctx}>
        <div className="pdf-content" ref={content}>
          {sizes?.map((s, i) => {
            const n = i + 1
            const w = s.w * scale
            const h = s.h * scale
            const src = (
              <PageView
                key={tr ? 'src' : i}
                pdf={pdf}
                n={n}
                side="src"
                w={w}
                h={h}
                scale={scale}
                render={visible.has(n)}
                lastPinch={lastPinch}
                anns={props.anns.filter((a) => a.mode === 'pdf' && a.page === n && a.side !== 'tr')}
                sents={tr ? marks[`${n}:src`] : undefined}
                flashMark={flashMark?.side === 'src' ? flashMark : null}
                onText={tr ? onText : undefined}
                ideas={props.ideas.filter((x) => x.page === n)}
                focusIdea={props.focusIdea}
                peek={ideaPeek}
                onIdeaLibrary={props.onIdeaLibrary}
                onIdeaRemove={props.onIdeaRemove}
                found={found}
                hoverAnn={props.hoverAnn}
                flashAnn={flashAnn}
                onFound={(a, rects) => {
                  foundRef.current = { ...foundRef.current, [a.id]: rects }
                  setFound((f) => ({ ...f, [a.id]: rects }))
                  props.onRectsFound(a, rects)
                }}
                box={box && box.page === n && box.side === 'src' ? box : null}
                mirror={tr && box && box.page === n && box.side === 'tr' ? box : null}
                shot={props.shot && props.shot.page === n ? props.shot.frac : null}
                shotMirror={!!tr && props.shot?.side === 'tr'}
                inks={props.inks.filter((k) => k.page === n)}
                drawing={drawing && drawing.page === n && props.inkTool?.kind === 'pen' ? { points: drawing.points, color: props.inkTool.color } : null}
                onLink={(dest, e) => !cites.onCiteLink(e.currentTarget) && void followLink(dest, n)}
              />
            )
            if (!tr) return src
            const at = tr.state?.pages[n]
            const doc = at ? tr.docs[at.file] : undefined
            const trPage = doc ? (
              <PageView
                key="tr"
                pdf={doc}
                n={at!.at}
                page={n}
                side="tr"
                w={w}
                h={h}
                scale={scale}
                render={visible.has(n)}
                lastPinch={lastPinch}
                anns={props.anns.filter((a) => a.mode === 'pdf' && a.page === n && a.side === 'tr')}
                sents={layout === 'mono' ? undefined : marks[`${n}:tr`]}
                flashMark={flashMark?.side === 'tr' ? flashMark : null}
                onText={layout === 'mono' ? undefined : onText}
                ideas={[]}
                focusIdea={null}
                peek={ideaPeek}
                onIdeaLibrary={props.onIdeaLibrary}
                onIdeaRemove={props.onIdeaRemove}
                found={found}
                hoverAnn={props.hoverAnn}
                flashAnn={flashAnn}
                onFound={() => {}}
                box={box && box.page === n && box.side === 'tr' ? box : null}
                mirror={layout !== 'mono' && box && box.page === n && box.side === 'src' ? box : null}
                shot={props.shot && props.shot.page === n ? props.shot.frac : null}
                shotMirror={props.shot?.side !== 'tr'}
                inks={[]}
                drawing={null}
                onLink={() => {}}
              />
            ) : (
              // 还没翻到：变灰的原页，上面一张小卡说翻到哪了
              <PageView key="pending" pdf={pdf} n={n} side="tr" pending={<>{tr.pending(n)}</>} w={w} h={h} scale={scale} render={visible.has(n)} lastPinch={lastPinch} anns={[]} ideas={[]} focusIdea={null} peek={ideaPeek} onIdeaLibrary={props.onIdeaLibrary} onIdeaRemove={props.onIdeaRemove} found={found} hoverAnn={null} flashAnn={null} onFound={() => {}} box={null} mirror={null} shot={null} shotMirror={false} inks={[]} drawing={null} onLink={() => {}} />
            )
            // 页名：第一行写全「第 9 页 · 原文 / 译文」，往下只在左边写页码
            const first = i === 0 || n === page
            const srcName = first || layout === 'stack' ? t('第 {0} 页 · 原文', n) : t('第 {0} 页', n)
            const trName = layout === 'mono' ? t('第 {0} 页', n) : first || layout === 'stack' ? t('第 {0} 页 · 译文', n) : ''
            return (
              <div key={i} className={`tr-row lay-${layout}`} style={{ height: rowH(h) }}>
                {layout !== 'mono' && (
                  <div className="tr-cell">
                    <div className="tr-label num">{srcName}</div>
                    {src}
                  </div>
                )}
                <div className="tr-cell">
                  <div className="tr-label num">{trName}</div>
                  {trPage}
                </div>
              </div>
            )
          })}
        </div>
        </CiteProvider>
      </div>
      {/* 后退条钉在阅读区底部（页码小条上面），不随内容滚：放在滚动区里时滚到最后一页会被底部留白顶上去 */}
      {back.node && <div className="back-dock">{back.node}</div>}
      {cites.pop}
      {sizes && (chip || chipEdit) && (
        <div className="page-chip num" onMouseEnter={() => setChip(true)}>
          {chipEdit ? (
            <input
              autoFocus
              className="chip-input num"
              defaultValue={page}
              onBlur={() => setChipEdit(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  jumpTo(Number((e.target as HTMLInputElement).value))
                  setChipEdit(false)
                }
                if (e.key === 'Escape') setChipEdit(false)
              }}
            />
          ) : (
            <button className="chip-btn" onClick={() => setChipEdit(true)} title={t('转到页')}>
              {page} / {sizes.length}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function sameSet(a: Set<number>, b: Set<number>): boolean {
  if (a.size !== b.size) return false
  for (const x of a) if (!b.has(x)) return false
  return true
}

function paragraphAround(pageEl: Element, range: Range): string {
  const layer = pageEl.querySelector('.textLayer')
  if (!layer) return ''
  const all = layer.textContent ?? ''
  const pre = document.createRange()
  pre.selectNodeContents(layer)
  try {
    pre.setEnd(range.startContainer, range.startOffset)
  } catch {
    return ''
  }
  const at = pre.toString().length
  return all.slice(Math.max(0, at - 600), at + 600).replace(/\s+/g, ' ')
}

const HL_BG: Record<string, string> = { yellow: 'var(--hl-yellow)', green: 'var(--hl-green)', blue: 'var(--hl-blue)', red: 'var(--hl-red)' }

const PageView = memo(function PageView(p: {
  pdf: PdfJs.PDFDocumentProxy
  /** 在 pdf 里是第几页（译页是译文文件里的第几页） */
  n: number
  /** 原 PDF 的第几页（data-page），不给就是 n */
  page?: number
  side: PageSide
  /** 还没翻到的译页：画变灰的原页，盖上这张卡 */
  pending?: React.ReactNode
  /** 对照里对面那一页的划线在这边对应的：整句同色淡底色、段左竖线（lib/sentMarks.ts 算） */
  sents?: SentMark[]
  /** 这一边正在闪的划线（点了对面那处） */
  flashMark?: { ids: string[]; n: number } | null
  /** 文字层好了（对照里两页都好了才算对面的标记） */
  onText?: (page: number) => void
  /** 对面正在框的那一块：这边同一位置画虚线框 */
  mirror: { x0: number; y0: number; x1: number; y1: number } | null
  shotMirror: boolean
  w: number
  h: number
  scale: number
  render: boolean
  lastPinch: React.RefObject<number>
  anns: Annotation[]
  ideas: Idea[]
  focusIdea: string | null
  peek: Peek
  onIdeaLibrary: (i: Idea) => void
  onIdeaRemove: (i: Idea) => void
  found: Record<string, number[][]>
  hoverAnn: string | null
  flashAnn: string | null
  onFound: (a: Annotation, rects: number[][]) => void
  box: { x0: number; y0: number; x1: number; y1: number } | null
  shot: [number, number, number, number] | null
  inks: Ink[]
  drawing: { points: [number, number][]; color: string } | null
  /** 点了 PDF 自己的内部链接；e 是那一下点击（盖着引用编号的链接由 PdfCites 接，不再跟着跳） */
  onLink: (dest: unknown, e: React.MouseEvent) => void
}) {
  const holder = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const [textReady, setTextReady] = useState(0)
  // 这一页上跳到文中别处的链接（PDF 内部的目标，页内比例坐标）；网址链接在 PdfLinks 里
  const [links, setLinks] = useState<{ r: [number, number, number, number]; dest: unknown }[]>([])

  // 画布和文字层：看得到才画，换倍数先拉旧图、按新倍数画好再换上，文字层只建一次（画布笔记读 PDF 同一份）
  const onText = useCallback(() => setTextReady((x) => x + 1), [])
  usePdfPage({ doc: p.pdf, n: p.n, scale: p.scale, render: p.render, holder, text: textRef, TextLayer: pdfjs.TextLayer, OPS: pdfjs.OPS, lastPinch: p.lastPinch, onText })
  const { onText: tellText } = p
  const pageNo = p.page ?? p.n
  useEffect(() => {
    if (textReady && tellText) tellText(pageNo)
  }, [textReady, tellText, pageNo])

  // 链接是页内比例，和倍数无关：看得到时读一次
  const linksOf = useRef<PdfJs.PDFDocumentProxy | null>(null)
  useEffect(() => {
    if (!p.render || linksOf.current === p.pdf) return
    let cancelled = false
    void (async () => {
      const page = await p.pdf.getPage(p.n)
      const vp1 = page.getViewport({ scale: 1 })
      const annots = (await page.getAnnotations({ intent: 'display' }).catch(() => [])) as { subtype?: string; rect?: number[]; dest?: unknown }[]
      if (cancelled) return
      linksOf.current = p.pdf
      setLinks(
        annots
          .filter((a) => a.subtype === 'Link' && a.rect && a.dest)
          .map((a) => {
            const [x1, y1] = vp1.convertToViewportPoint(a.rect![0], a.rect![1]) as number[]
            const [x2, y2] = vp1.convertToViewportPoint(a.rect![2], a.rect![3]) as number[]
            return { r: [Math.min(x1, x2) / vp1.width, Math.min(y1, y2) / vp1.height, Math.abs(x2 - x1) / vp1.width, Math.abs(y2 - y1) / vp1.height] as [number, number, number, number], dest: a.dest }
          })
      )
    })()
    return () => {
      cancelled = true
    }
  }, [p.pdf, p.n, p.render])

  // 灵感：原文模式收的有矩形；对照模式收的按原句在这一页的文字层里找
  const [ideaFound, setIdeaFound] = useState<Record<string, number[][]>>({})
  useEffect(() => {
    if (!textReady || !textRef.current) return
    const pageEl = textRef.current.parentElement!
    const next: Record<string, number[][]> = {}
    for (const i of p.ideas) {
      if (i.rects?.length) continue
      const r = findTextRange(textRef.current, i.text)
      if (r) next[i.id] = normRects(r, pageEl)
    }
    setIdeaFound(next)
  }, [textReady, p.ideas])
  const ideaRects = (i: Idea): number[][] => (i.rects?.length ? i.rects : (ideaFound[i.id] ?? []))
  // 灯泡在页边，和句子第一行齐：句子（几行合起来）在左半页放这一栏左边，在右半页放这一栏右边；
  // 句子从行中间开始时第一行的矩形在栏中间，所以栏的边按所有行里最左、最右的算
  const ideaMarks = p.ideas
    .map((i) => ({ i, rs: ideaRects(i) }))
    .filter((x) => x.rs.length)
    .map(({ i, rs }) => {
      const l = Math.min(...rs.map((r) => r[0]))
      const rr = Math.max(...rs.map((r) => r[0] + r[2]))
      const f = rs[0]
      return { id: i.id, top: f[1] * p.h + (f[3] * p.h - 22) / 2, left: (l + rr) / 2 < 0.5 ? Math.max(2, l * p.w - 30) : Math.min(p.w - 24, rr * p.w + 8) }
    })

  // 没有矩形的高亮（从 Scholaread 导入的）在文字层里按原文找位置
  useEffect(() => {
    if (!textReady || !textRef.current) return
    const pageEl = textRef.current.parentElement!
    for (const a of p.anns) {
      if (a.rects?.length || p.found[a.id]) continue
      const r = findTextRange(textRef.current, a.text)
      if (r) {
        const rects = normRects(r, pageEl)
        if (rects.length) p.onFound(a, rects)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textReady, p.anns])

  return (
    <div className={'page' + (p.side === 'tr' ? ' tr-page' : '') + (p.pending ? ' pending' : '')} data-page={p.page ?? p.n} data-side={p.side} style={{ width: p.w, height: p.h, ['--total-scale-factor' as string]: p.scale, ['--scale-round-x' as string]: '1px', ['--scale-round-y' as string]: '1px' }}>
      {/* 不画的页（滚出去了）画布、文字层马上藏起来，不再排版；里面的东西随后由 usePdfPage 清掉 */}
      <div className="page-canvas" ref={holder} style={p.render ? undefined : { display: 'none' }} />
      <div className="hl-layer">
        {p.anns.map((a) =>
          (a.rects?.length ? a.rects : (p.found[a.id] ?? [])).map((r, i) => (
            <div
              key={a.id + i + (p.flashMark?.ids.includes(a.id) ? `-f${p.flashMark.n}` : '')}
              className={'pdf-hl' + (a.style === 'underline' ? ' ul' : '') + (a.note || a.label ? ' noted' : '') + (a.label ? ` lb-${a.label}${isSettled(a) ? ' done' : ''}` : '') + (p.hoverAnn === a.id ? ' hover' : '') + (p.flashAnn === a.id || p.flashMark?.ids.includes(a.id) ? ' flash' : '')}
              data-ann={a.id}
              data-color={a.color}
              style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%`, ...(a.label ? {} : { background: HL_BG[a.color] }) }}
            />
          ))
        )}
      </div>
      <div className="hl-layer">
        {p.ideas
          .filter((i) => p.peek.id === i.id || p.focusIdea === i.id)
          .flatMap((i) => ideaRects(i).map((r, k) => <div key={i.id + k} className="pdf-idea-line" style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` }} />))}
      </div>
      {!!p.sents?.length && (
        <div className="hl-layer">
          {p.sents.map((m) => {
            const fl = p.flashMark && m.ids.some((id) => p.flashMark!.ids.includes(id)) ? p.flashMark.n : 0
            const solo = !m.rects.length
            return [
              ...m.rects.map((r, i) => <div key={`${m.key}:${i}:${fl}`} className={'tr-sent' + (fl ? ' flash' : '')} data-color={m.color} data-anns={m.ids.join(' ')} style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` }} />),
              ...m.bars.map((b, i) => (
                <div key={`${m.key}:b${i}:${fl}`} className={'pdf-across' + (fl && solo ? ' flash' : '')} data-color={m.color} data-anns={m.ids.join(' ')} title={t('对面那页这一块划过')} style={{ left: `max(6px, calc(${b.left * 100}% - 12px))`, top: `${b.top * 100}%`, height: `${(b.bottom - b.top) * 100}%` }} />
              ))
            ]
          })}
        </div>
      )}
      <CiteLayer text={textRef} ready={textReady} page={pageNo} side={p.side} pending={!!p.pending} />
      <div className="textLayer" ref={textRef} style={p.render ? undefined : { display: 'none' }} />
      <PdfLinks doc={p.pdf} n={p.n} ready={textReady} text={textRef} hidden={!!p.pending || !p.render} />
      {p.pending && <div className="tr-pending">{p.pending}</div>}
      <div className="idea-layer">
        <IdeaGutter marks={ideaMarks} ideas={p.ideas} focus={p.focusIdea} peek={p.peek} onLibrary={p.onIdeaLibrary} onRemove={p.onIdeaRemove} />
      </div>
      {links.length > 0 && (
        <div className="link-layer">
          {links.map((l, i) => (
            <a
              key={i}
              className="pdf-link"
              style={{ left: `${l.r[0] * 100}%`, top: `${l.r[1] * 100}%`, width: `${l.r[2] * 100}%`, height: `${l.r[3] * 100}%` }}
              onClick={(e) => {
                e.preventDefault()
                p.onLink(l.dest, e)
              }}
            />
          ))}
        </div>
      )}
      {(p.inks.length > 0 || p.drawing) && (
        <svg className="ink-layer" viewBox="0 0 1 1" preserveAspectRatio="none">
          {p.inks.map((k) => (
            <polyline key={k.id} data-ink={k.id} points={k.points.map((q) => q.join(',')).join(' ')} stroke={k.color} strokeWidth={k.width * p.scale} />
          ))}
          {p.drawing && <polyline points={p.drawing.points.map((q) => q.join(',')).join(' ')} stroke={p.drawing.color} strokeWidth={INK_WIDTH * p.scale} />}
        </svg>
      )}
      {p.shot && <div className={'box-rect shot' + (p.shotMirror ? ' mirror' : '')} style={{ left: `${p.shot[0] * 100}%`, top: `${p.shot[1] * 100}%`, width: `${p.shot[2] * 100}%`, height: `${p.shot[3] * 100}%` }} />}
      {p.mirror && (
        <div className="box-rect mirror" style={{ left: Math.min(p.mirror.x0, p.mirror.x1), top: Math.min(p.mirror.y0, p.mirror.y1), width: Math.abs(p.mirror.x1 - p.mirror.x0), height: Math.abs(p.mirror.y1 - p.mirror.y0) }} />
      )}
      {p.box && (
        <div
          className="box-rect"
          style={{ left: Math.min(p.box.x0, p.box.x1), top: Math.min(p.box.y0, p.box.y1), width: Math.abs(p.box.x1 - p.box.x0), height: Math.abs(p.box.y1 - p.box.y0) }}
        />
      )}
    </div>
  )
})
