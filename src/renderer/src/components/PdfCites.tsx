// PDF 看法（原文、对照、译文）里的引用编号（2026-12-14 task-ewzem 方向 A，设计页 ParaRead引用跳转）：
// 原页、译页上的每个 [n] 铺一层很淡的纸面灰底（--cite-paper），停上去深一档加下划线、0.3 秒出小卡（CitePop）；
// 点编号直接转到文末那一条，那一条滚到视口上方三分之一处，原页和译页上同时亮一下（1.6 秒淡掉）；参考文献表里没有这一条时只出小卡。
// 后退记录在 BackPill.tsx；回来以后刚才点的那个编号再亮一下。
// 编号的方框画在每页的 cite-layer 里，不接鼠标（不挡选字、划线），悬停和点击由 PdfView 按坐标问这里（hit）。
import { createContext, useCallback, useContext, useEffect, useRef, useState, type RefObject } from 'react'
import type * as PdfJs from 'pdfjs-dist'
import { t } from '@shared/i18n'
import { citeMarks, refTable, type CiteMark, type RefItem, type RefTable } from '../lib/pdfCites'
import { useCiteHover } from '@cn/pdf-view'
import { CitePop } from './CitePop'
import type { JumpFrom } from './BackPill'

type Side = 'src' | 'tr'
interface Ctx {
  table: RefTable | null
  hot: string | null
  back: { key: string; n: number } | null
  land: { rects: RefItem['rects']; n: number } | null
  put: (page: number, side: Side, marks: CiteMark[]) => void
}
const CiteCtx = createContext<Ctx | null>(null)
export const CiteProvider = CiteCtx.Provider

// px、py：编号的底色左右各放出页宽的 0.25%、上下放出页高的 0.1%（文字层的字框上下本来就比字高一截；设计稿是字框四周各 0.25%）
const box = (r: number[], px = 0, py = px): React.CSSProperties => ({ left: `${(r[0] - px) * 100}%`, top: `${(r[1] - py) * 100}%`, width: `${(r[2] + 2 * px) * 100}%`, height: `${(r[3] + 2 * py) * 100}%` })

/** 一页上的编号底色和「亮一下」：放在 PageView 里文字层上面；文字层好了（ready 变）才认 */
export function CiteLayer(p: { text: RefObject<HTMLDivElement | null>; ready: number; page: number; side: Side; pending?: boolean }) {
  const c = useContext(CiteCtx)
  const [marks, setMarks] = useState<CiteMark[]>([])
  const table = c?.table
  const put = c?.put
  useEffect(() => {
    const layer = p.text.current
    if (!table || !put || !p.ready || !layer?.parentElement || p.pending) return
    // 文字层排好版再量（usePdfPage 换倍数时先拉旧的，下一帧才排）
    const id = requestAnimationFrame(() => {
      const m = citeMarks(layer, layer.parentElement!, table, p.page, p.side)
      setMarks(m)
      put(p.page, p.side, m)
    })
    return () => cancelAnimationFrame(id)
  }, [table, put, p.ready, p.page, p.side, p.text, p.pending])
  if (!c || p.pending) return null
  const lands = c.land?.rects.filter((q) => q.page === p.page) ?? []
  if (!marks.length && !lands.length) return null
  return (
    <div className="cite-layer">
      {marks.flatMap((m) =>
        m.rects.map((r, i) => {
          const back = c.back?.key === m.key
          return <div key={`${m.key}:${i}${back ? `:b${c.back!.n}` : ''}`} className={'pdf-cite' + (c.hot === m.key ? ' on' : '') + (back ? ' back' : '')} data-cite={m.key} data-n={m.ns.join(',')} style={box(r, 0.0025, 0.001)} />
        })
      )}
      {lands.map((q, i) => (
        <div key={`${c.land!.n}:${i}`} className="pdf-land" data-testid="pdf-land" style={box(q.r)} />
      ))}
    </div>
  )
}

type Pop = { key: string; n: string; ns: string[]; mark: CiteMark }

/**
 * PdfView 用：认参考文献表、管悬停小卡、点了转过去和亮一下。
 * goTo：把第 page 页（side 那一边）页内高度 fy 那一处滚到视口上方三分之一；remember：跳之前记一步后退。
 */
export function usePdfCites(o: {
  pdf: PdfJs.PDFDocumentProxy
  scanned: boolean
  scroller: RefObject<HTMLDivElement | null>
  goTo: (page: number, side: Side, fy: number) => void
  remember: (from: JumpFrom) => void
  onOpenPaper: (id: string) => void
}) {
  const [table, setTable] = useState<RefTable | null>(null)
  useEffect(() => {
    setTable(null)
    if (o.scanned) return
    let alive = true
    void refTable(o.pdf).then((x) => alive && setTable(x))
    return () => {
      alive = false
    }
  }, [o.pdf, o.scanned])
  const marks = useRef(new Map<string, CiteMark>())
  const put = useCallback((page: number, side: Side, list: CiteMark[]) => {
    for (const k of [...marks.current.keys()]) if (k.startsWith(`${page}:${side}:`)) marks.current.delete(k)
    for (const m of list) marks.current.set(m.key, m)
  }, [])
  const [hot, setHot] = useState<string | null>(null)
  const [back, setBack] = useState<{ key: string; n: number } | null>(null)
  const [land, setLand] = useState<{ rects: RefItem['rects']; n: number } | null>(null)
  const seq = useRef(0)
  const hover = useCiteHover<Pop>()

  const entryOf = (n: string): RefItem | null => (table?.reliable ? (table.entries.find((e) => e.n === n) ?? null) : null)

  /** 屏幕上这一点下面的编号，和点的是里面哪个数 */
  const hit = (x: number, y: number): Pop | null => {
    for (const el of o.scroller.current?.querySelectorAll<HTMLElement>('.pdf-cite') ?? []) {
      const r = el.getBoundingClientRect()
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue
      const mark = marks.current.get(el.dataset.cite!)
      if (!mark) continue
      let n = mark.ns[0]
      const pr = el.closest('.page')?.getBoundingClientRect()
      if (pr && mark.parts.length) {
        let best = Infinity
        for (const p of mark.parts)
          for (const q of p.rects) {
            const l = pr.left + q[0] * pr.width
            const d = y >= pr.top + q[1] * pr.height - 2 && y <= pr.top + (q[1] + q[3]) * pr.height + 2 ? Math.max(0, l - x, x - (l + q[2] * pr.width)) : Infinity
            if (d < best) (best = d), (n = p.n)
          }
      }
      return { key: mark.key, n, ns: mark.ns, mark }
    }
    return null
  }

  const flashLand = (rects: RefItem['rects']): void => {
    const n = ++seq.current
    setLand({ rects, n })
    setTimeout(() => setLand((l) => (l?.n === n ? null : l)), 1700)
  }
  const jump = (mark: CiteMark, e: RefItem): void => {
    hover.close()
    o.remember({ where: t('第 {0} 页', mark.page), quote: mark.quote, key: mark.key })
    const first = e.rects[0]
    o.goTo(first.page, mark.side, first.r[1])
    flashLand(e.rects)
  }
  const act = (p: Pop): void => {
    const e = entryOf(p.n)
    if (e) jump(p.mark, e)
    else hover.open(p, true)
  }

  return {
    ctx: { table, hot: hover.pop?.key ?? hot, back, land, put } satisfies Ctx,
    /** 鼠标正停在编号上（指针变手形） */
    over: hot !== null,
    /** 鼠标移动：在编号上返回 true（PdfView 让指针变手形，别的悬停提示不出） */
    onMove: (e: React.MouseEvent): boolean => {
      if (e.buttons) return false
      const h = hit(e.clientX, e.clientY)
      const k = h?.key ?? null
      if (k !== hot) setHot(k)
      if (h) hover.enter(h)
      else hover.leave()
      return !!h
    },
    onLeave: () => {
      if (hot) setHot(null)
      hover.leave()
    },
    /** 松开鼠标、没选中字：点在编号上就转过去，返回 true */
    onClick: (e: React.MouseEvent): boolean => {
      const h = hit(e.clientX, e.clientY)
      if (!h) {
        if (hover.pop) hover.close()
        return false
      }
      act(h)
      return true
    },
    /**
     * PDF 自己的链接要跳之前问一下：链接盖着编号（松开鼠标时已经转过去了）就不再跟着链接跳。
     * 按链接和同一页上编号的方框相交不相交认，不按点的坐标：click 来的时候页面已经转到参考文献了，那个坐标下面早不是编号
     */
    onCiteLink: (link: Element): boolean => {
      const r = link.getBoundingClientRect()
      return [...(link.closest('.page')?.querySelectorAll('.pdf-cite') ?? [])].some((el) => {
        const q = el.getBoundingClientRect()
        return q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top
      })
    },
    /** 滚动：小卡跟不住编号，收起（鼠标在小卡里不收） */
    onScroll: () => hover.pop && !hover.pop.pinned && hover.leave(),
    /** 后退回来以后：刚才点的那个编号再亮一下 */
    flashBack: (key: string) => {
      const n = ++seq.current
      setBack({ key, n })
      setTimeout(() => setBack((b) => (b?.n === n ? null : b)), 1700)
    },
    pop: hover.pop ? (
      <CitePop
        key={hover.pop.key + hover.pop.n}
        ns={hover.pop.ns}
        n={hover.pop.n}
        label={table?.kind === 'ay' ? (n) => String(hover.pop!.ns.indexOf(n) + 1) : undefined}
        entry={entryOf(hover.pop.n)}
        anchor={() => o.scroller.current?.querySelector(`.pdf-cite[data-cite="${hover.pop!.key}"]`)?.getBoundingClientRect() ?? null}
        bounds={() => o.scroller.current?.getBoundingClientRect() ?? null}
        missingGo={
          table?.page
            ? {
                label: t('转到第 {0} 页', table.page),
                run: () => {
                  const p = hover.pop!
                  hover.close()
                  o.remember({ where: t('第 {0} 页', p.mark.page), quote: p.mark.quote, key: p.mark.key })
                  o.goTo(table.page!, p.mark.side, 0)
                }
              }
            : null
        }
        onN={hover.setN}
        onGo={() => {
          const p = hover.pop!
          const e = entryOf(p.n)
          if (e) jump(p.mark, e)
        }}
        onClose={hover.close}
        onOpenPaper={o.onOpenPaper}
        {...hover.popHover}
      />
    ) : null
  }
}
