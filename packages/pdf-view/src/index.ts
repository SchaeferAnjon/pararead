/**
 * 读 PDF 一页怎么画：画布笔记读 PDF（apps/notes PdfTab）和 ParaRead（PdfView，对照里原页、译页各一份）共用，
 * 2026-11-24 从画布笔记 PdfTab 的 PageView 搬来（ParaRead 缩放顺）。
 *
 * - 看得到才画（render 为真；看得到的范围由宿主算，两边都是视口上下各多一屏）；离开就把画布和文字层丢掉，回来重画。
 * - 换了比例：画好的那张不动，宿主改页面的 CSS 宽高，画布跟着拉（canvas 宽高 100%），文字层用 transform 跟着拉；
 *   再按新比例在一张新画布上画，画好了才换上，中间不白一下。
 * - 捏合的过程中不每一下都重画：lastPinch（最近一下捏合的时间）离现在不到 SETTLE_MS 就等停手 SETTLE_MS 后画一次；
 *   ⌘+ / ⌘−、菜单点的马上画。
 * - 一张画布最多 MAX_CANVAS_PX 像素（同 pdf.js 的 maxCanvasPixels）：放得很大时不再按 2 倍屏画，免得一页占几百 MB。
 * - 文字层只建一次，按建时的比例排好就不再动：换比例只给文字层这一个元素一个 CSS transform 跟上页面（选着的字、找到的高亮都还在）。
 *   以前换比例改页面上的 --total-scale-factor，文字层里每个字块、每个词块（textFit 一词两个 span）都要重算样式，
 *   pdf.js 的 update 还把每一行重量一遍，对照 176% 时停手那一下主线程卡一秒多（2026-12-14 task-dhekd）。文字层的字是透明的，拉伸看不出来。
 * - 文字层建好后按画布上每个字的真实位置一个词一个词对齐（textFit.ts）：pdf.js 一行一个 span 用后备字体排，行中间能偏好几个字母，
 *   划线、灵感、找原文的位置都从文字层量（2026-12-13 ParaRead 划线底色偏右）。
 * - 文字层末尾加不可选的空白块（selectGuard.ts）：拖选经过空白处选区不跳到远处（2026-12-14 ParaRead 一拖选成大半页）。
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { PDFDocumentProxy, TextLayer, OPS } from 'pdfjs-dist'
import { guardSelection } from './selectGuard'
import { fitTextLayer, glyphBoxes, type FontLike } from './textFit'

export { guardSelection } from './selectGuard'
export { charsInBox, fitTextLayer, glyphBoxes, textInBox } from './textFit'
export { domText, findRanges, findText, fold, pageText } from './find'

/** 一张画布最多这么多像素 */
export const MAX_CANVAS_PX = 2 ** 24
/** 捏合停下这么久后才按新比例重画 */
export const SETTLE_MS = 160

/** 按 scale 画一页时用的屏幕倍数：2 倍屏按 2 倍画，整张超过 MAX_CANVAS_PX 时降下来 */
export const canvasDpr = (w: number, h: number) => Math.min(globalThis.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PX / (w * h)))

export interface PdfPageOpts {
  doc: PDFDocumentProxy | null
  /** 在 doc 里是第几页 */
  n: number
  /** PDF 上 1 点画成几个 CSS 像素 */
  scale: number
  /** 看得到（或快看到了）：画；否则丢掉画布和文字层 */
  render: boolean
  /** 放画布的那一层（里面只放画布，换上新的时整个替换） */
  holder: RefObject<HTMLElement | null>
  /** 文字层（class textLayer），页面元素上要有 --total-scale-factor: scale；文字层自己钉在建时的比例上（见 follow），transform 归这里管 */
  text: RefObject<HTMLElement | null>
  /** pdf.js 的 TextLayer（宿主传进来，用宿主那一份 pdf.js） */
  TextLayer: typeof TextLayer
  /** pdf.js 的操作码（同上）：文字层按画布上每个字的真实位置对齐（textFit.ts） */
  OPS: typeof OPS
  /** 最近一下捏合（按着 ctrl / ⌘ 的滚轮）的时间，Date.now() */
  lastPinch: RefObject<number>
  /** 文字层第一次画好（这一页的划线、灵感照字找位置） */
  onText?(n: number): void
}

/** 一页的文字层：pdf.js 的 TextLayer、画好（并对齐好）了没有、撤掉拖选空白块的函数、建的时候的比例 */
interface PageText {
  layer: TextLayer
  ready: Promise<unknown>
  unguard?: () => void
  scale: number
}

/** 文字层钉在建时的比例 s0（容器上自己的 --total-scale-factor），页面换成 scale 时只用 transform 拉过去 */
const follow = (box: HTMLElement, s0: number, scale: number): void => {
  box.style.transformOrigin = '0 0'
  box.style.transform = scale === s0 ? '' : `scale(${scale / s0})`
}
const unpin = (box: HTMLElement | null): void => {
  box?.style.removeProperty('--total-scale-factor')
  if (box) box.style.transform = ''
}

export function usePdfPage(o: PdfPageOpts): void {
  const tl = useRef<PageText | null>(null)
  const onText = useRef(o.onText)
  onText.current = o.onText
  const { doc, n, scale, render, holder, text, lastPinch } = o
  const scaleNow = useRef(scale)
  scaleNow.current = scale
  const TL = o.TextLayer
  // 离开看得到的范围：画布和文字层都丢掉（回来重画）
  useEffect(() => {
    if (render) return
    holder.current?.replaceChildren()
    text.current?.replaceChildren()
    unpin(text.current)
    tl.current?.layer.cancel()
    tl.current?.unguard?.()
    tl.current = null
  }, [render, holder, text])
  // 换了一份 PDF（对照里译页翻好了换成译文那份）、关掉：文字层不要了
  useEffect(
    () => () => {
      tl.current?.layer.cancel()
      tl.current?.unguard?.()
      tl.current = null
      unpin(text.current)
    },
    [doc, n],
  )
  // 换比例：文字层和页面的新宽高在同一帧跟上（只改文字层容器的 transform，里面的字块不重算样式、不重量）
  useLayoutEffect(() => {
    const t = tl.current
    if (t && text.current) follow(text.current, t.scale, scale)
  }, [scale, text])
  useEffect(() => {
    if (!render || !doc) return
    let cancelled = false
    let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | null = null
    const had = !!holder.current?.querySelector('canvas[data-ready]')
    const wait = had && Date.now() - (lastPinch.current ?? 0) < SETTLE_MS ? SETTLE_MS : 0
    const timer = setTimeout(() => {
      void (async () => {
        const page = await doc.getPage(n)
        if (cancelled) return
        const vp = page.getViewport({ scale })
        const dpr = canvasDpr(vp.width, vp.height)
        const canvas = document.createElement('canvas')
        canvas.width = Math.floor(vp.width * dpr)
        canvas.height = Math.floor(vp.height * dpr)
        task = page.render({ canvas, viewport: vp, ...(dpr !== 1 ? { transform: [dpr, 0, 0, dpr, 0, 0] } : {}) })
        try {
          await task.promise
        } catch {
          return
        }
        if (cancelled || !holder.current || !text.current) return
        canvas.dataset.ready = '1'
        canvas.dataset.scale = String(scale)
        holder.current.replaceChildren(canvas)
        if (!tl.current) {
          // 文字层先用 PDF 里的字体排（画布已经加载过；缺字的照旧落到后备字体），再按画布上每个字的真实位置一个词一个词对齐（textFit.ts）。
          const content = await page.getTextContent()
          if (cancelled || !text.current) return
          // 和画布上画字用同一个字体（pdf.js canvas setFont 的写法：本机字体用 systemFontInfo.css，嵌进 PDF 的用 loadedName），后备字体垫在后面
          for (const [name, st] of Object.entries(content.styles)) {
            const f = page.commonObjs.has(name) ? (page.commonObjs.get(name) as { loadedName?: string; systemFontInfo?: { css?: string } }) : null
            st.fontFamily = f?.systemFontInfo?.css || `"${f?.loadedName ?? name}", ${st.fontFamily}`
          }
          // 文字层按这一次的比例排，钉住（见 follow）
          const box = text.current
          box.style.setProperty('--total-scale-factor', String(scale))
          box.style.transform = ''
          const layer = new TL({ textContentSource: content, container: box, viewport: vp })
          box.replaceChildren()
          const fit = async (): Promise<void> => {
            const ops = await page.getOperatorList()
            // 量词宽前等 PDF 的字体在文字层里也用上（不等的话先按后备字体量，换上以后宽度不对）
            await Promise.all(Object.values(content.styles).map((st) => document.fonts.load(`10px ${st.fontFamily}`).catch(() => [])))
            if (tl.current !== t) return
            const fontOf = (name: string): FontLike | undefined => (page.commonObjs.has(name) ? (page.commonObjs.get(name) as FontLike) : undefined)
            const vp1 = page.getViewport({ scale: 1 })
            fitTextLayer(box, glyphBoxes(ops, o.OPS, fontOf, vp1.transform), vp1.width)
          }
          // 取消了的文字层（翻页、关掉）不对齐；对齐出错只记一笔，文字层照 pdf.js 原样
          const t: PageText = {
            layer,
            scale,
            ready: layer.render().then(
              () => {
                if (tl.current === t) t.unguard = guardSelection(box)
                return fit().catch((e: unknown) => console.error('文字层对齐出错', e))
              },
              () => undefined
            )
          }
          tl.current = t
          // 建的这一会儿比例又变了（打开时栏宽量好又变一次）：照样跟上
          follow(box, scale, scaleNow.current)
          // 认的是这一层还在用（不是这一次 effect 没被取消）：刚打开时栏宽量好、比例马上又变一次，文字层照样画完，要告诉宿主
          void t.ready.then(() => tl.current === t && onText.current?.(n))
        }
      })()
    }, wait)
    return () => {
      cancelled = true
      clearTimeout(timer)
      task?.cancel()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, n, scale, render, holder, text, lastPinch, TL])
}

// PDF 页上的网址能点（task-blobz）：认网址在 urls.ts，方框、悬停、点了交给宿主在 links.tsx
export { findUrls, type UrlHit } from './urls'
export { annotLinks, fitToWords, lineBoxes, mergeLinks, PdfLinks, textLinks, usePdfLinkHover, type Box, type Edges, type PageLink } from './links'

// 划线笔记的悬停卡（task-8nwdq）和它的出卡、放卡（ParaRead 的引用小卡也用）：ParaRead 四种看法、画布笔记读 PDF 共用
export { placePop, useCiteHover, useNoteCard, usePopPlace, type NoteCardActs, type NoteCardUi, type NoteHit, type PopPos } from './note-card'
