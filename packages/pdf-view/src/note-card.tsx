/**
 * 划线笔记的悬停卡（2026-12-14 task-8nwdq，用户「这里鼠标放上去需要弹出完整的笔记」；用户定「共用悬停卡挪进 @cn/pdf-view」）：
 * ParaRead 的原文、对照、译文、重排四种看法，画布笔记读 PDF，同一张卡、同一套出卡、放卡和收卡。
 *
 * - 停在带笔记的一处 0.3 秒出、移开 0.2 秒收、移进卡里不收（useCiteHover，ParaRead 的引用小卡也用它）；放在那一处下面，放不下放上面，
 *   上下都放不下放在空的多的那边、卡里那一块自己滚（usePopPlace，引用小卡也用它）。
 * - 卡里是整条笔记，按 Markdown 排（宿主自己那一套：ParaRead 的 CleanMarkdown，画布笔记右栏回答那一套），太长卡里滚，整张最高半屏；
 *   能选字，卡里按下、松开不算点在正文上。没滚到底时底边渐隐。
 * - 卡底「编辑」「拷贝」「在笔记中查看」：图标、文案、按钮样子由宿主给（ParaRead lucide，画布笔记 Codicons）。「编辑」两种：
 *   宿主自己开改的地方（ParaRead 的笔记卡），或者卡里换成文本框（画布笔记：「完成」交给宿主写回，「取消」不改；卡收起时没按「取消」的照样写回，打的字不丢）。
 * - 点一处（宿主调 openAt）：卡钉住，移开不收；点别处、Esc、宿主滚动时收。
 * 网址提示、引用小卡、这张卡一次只出一个，由宿主在自己的 onMouseMove 里排（先问网址、编号，都不是才交给 onMove）。
 * 不引 Electron、不引宿主的东西。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import './note-card.css'

type Rect = { left: number; top: number; right: number; bottom: number }
export interface PopPos {
  left: number
  top: number
  maxHeight?: number
}

/**
 * 卡放哪（纯算，usePopPlace 用；单元测试照这个）：贴着 anchor 下面、左边往左让 20；下面放不下放上面；上下都放不下放在空的多的那边、
 * 卡的高度收到那边放得下（不小于 120）；不出 bounds 的左右（各留 12）。w、h 是卡的宽和它本来多高（已经按 cap 收过）
 */
export function placePop(anchor: Rect, bounds: Rect, w: number, h: number): PopPos {
  const left = Math.max(bounds.left + 12, Math.min(anchor.left - 20, bounds.right - w - 12))
  const below = bounds.bottom - anchor.bottom - 16
  const above = anchor.top - bounds.top - 16
  let top = anchor.bottom + 8
  let maxHeight: number | undefined
  if (h > below) {
    if (h <= above || above > below) {
      if (h > above) maxHeight = Math.max(120, above)
      top = anchor.top - 8 - Math.min(h, maxHeight ?? h)
    } else maxHeight = Math.max(120, below)
  }
  return maxHeight === undefined ? { left, top } : { left, top, maxHeight }
}

/**
 * 悬停卡放哪（引用小卡、划线笔记卡同一个放法，见 placePop）。每次画完都量（卡里的字流式变长、换了一条）；
 * 卡本来多高按内容算（卡里 data-pop-scroll 那一块的整高），不按收过以后的高，免得收了又放、放了又收；最高半屏
 */
export function usePopPlace(ref: RefObject<HTMLElement | null>, anchor: () => DOMRect | null, bounds: () => DOMRect | null): PopPos | null {
  const [pos, setPos] = useState<PopPos | null>(null)
  useLayoutEffect(() => {
    const r = anchor()
    const b = bounds()
    const box = ref.current
    if (!box || !r || !b) return
    const sc = box.querySelector<HTMLElement>('[data-pop-scroll]')
    // 卡最高半屏（.note-card 的 max-height）；不读算好的样式：那是这里给过的 maxHeight
    const h = Math.min(window.innerHeight / 2, box.offsetHeight + (sc ? sc.scrollHeight - sc.clientHeight : 0))
    const next = placePop(r, b, box.offsetWidth, h)
    setPos((p) => (p && Math.abs(p.left - next.left) < 1 && Math.abs(p.top - next.top) < 1 && p.maxHeight === next.maxHeight ? p : next))
  })
  return pos
}

/**
 * 停在一处 0.3 秒出卡，移开 0.2 秒收，移进卡里不收；open 的（点出来的）钉住，不随移开收。
 * T 里的 key 认是不是同一处：在同一处上移来移去不重新计时。ParaRead 的引用小卡、这张卡都用它
 */
export function useCiteHover<T extends { key: string; n: string }>() {
  const [pop, setPopState] = useState<(T & { pinned: boolean }) | null>(null)
  const popRef = useRef(pop)
  const setPop = useCallback((v: (T & { pinned: boolean }) | null) => {
    popRef.current = v
    setPopState(v)
  }, [])
  const hoverT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const leaveT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pending = useRef<string | null>(null)
  const overPop = useRef(false)
  const close = useCallback(() => {
    clearTimeout(hoverT.current)
    clearTimeout(leaveT.current)
    leaveT.current = undefined
    pending.current = null
    overPop.current = false
    setPop(null)
  }, [setPop])
  const enter = useCallback(
    (target: T) => {
      clearTimeout(leaveT.current)
      leaveT.current = undefined
      if (popRef.current?.key === target.key || pending.current === target.key) return
      clearTimeout(hoverT.current)
      pending.current = target.key
      hoverT.current = setTimeout(() => {
        pending.current = null
        setPop({ ...target, pinned: false })
      }, 300)
    },
    [setPop]
  )
  const leave = useCallback(() => {
    clearTimeout(hoverT.current)
    pending.current = null
    // 已经在等着收的不再往后推：鼠标一路移开时每动一下都来一次，推后了就会和接着出的网址提示、别的卡叠在一起
    if (!popRef.current || popRef.current.pinned || leaveT.current !== undefined) return
    leaveT.current = setTimeout(() => {
      leaveT.current = undefined
      if (!overPop.current && popRef.current && !popRef.current.pinned) setPop(null)
    }, 200)
  }, [setPop])
  const open = useCallback(
    (target: T, pinned = true) => {
      clearTimeout(hoverT.current)
      clearTimeout(leaveT.current)
      leaveT.current = undefined
      pending.current = null
      setPop({ ...target, pinned })
    },
    [setPop]
  )
  const setN = useCallback((n: string) => popRef.current && setPop({ ...popRef.current, n }), [setPop])
  useEffect(() => () => (clearTimeout(hoverT.current), clearTimeout(leaveT.current)), [])
  return {
    pop,
    enter,
    leave,
    open,
    close,
    setN,
    popHover: {
      onMouseEnter: () => {
        overPop.current = true
        clearTimeout(leaveT.current)
        leaveT.current = undefined
      },
      onMouseLeave: () => {
        overPop.current = false
        if (popRef.current && !popRef.current.pinned) leaveT.current = setTimeout(close, 200)
      }
    }
  }
}

/** 鼠标下面的一处：key 认是不是同一处，rect 是卡贴着的那一块（跨行的划线是鼠标所在那一行），note 是卡里的正文（Markdown）。宿主往里加自己的东西 */
export interface NoteHit {
  key: string
  rect: DOMRect
  note: string
}

/** 卡的样子和字：都由宿主给 */
export interface NoteCardUi<H extends NoteHit> {
  /** 外框、卡头、卡底、按钮加宿主的 class（ParaRead：citepop、cp-h、cp-ft、btn sm） */
  cls: { card: string; head: string; foot: string; btn: string }
  /** 卡头（含义的颜色和名字、标签、术语） */
  head(h: H): ReactNode
  /** 笔记按 Markdown 排 */
  md(text: string): ReactNode
  icons: { edit: ReactNode; copy: ReactNode; copied: ReactNode; show: ReactNode }
  /** 按钮上的字（宿主按自己的界面语言翻好）；done、cancel、placeholder 只在卡里改（acts.save）时用 */
  words: { edit: string; copy: string; copied: string; show: string; done?: string; cancel?: string; placeholder?: string }
}

/** 卡底的按钮 */
export interface NoteCardActs<H extends NoteHit> {
  /** 这一处有没有卡底按钮（ParaRead 重排里的术语没有） */
  on(h: H): boolean
  /** 「拷贝」拷的字（去掉漏进来的标签）；空的不出「拷贝」 */
  copyText(h: H): string
  /** 「编辑」交给宿主开它自己改的地方（ParaRead 的笔记卡）；和 save 给一个 */
  edit?(h: H): void
  /** 「编辑」在卡里改：卡里换成文本框，「完成」交给这里写回（出错时宿主自己报，返回的 Promise 拒绝时卡留在改的状态） */
  save?(h: H, text: string): Promise<void>
  /** 「在笔记中查看」 */
  show(h: H): void
  /** 点开着的那一处（ParaRead：这一条的工具条、笔记卡开着）：停在它上面不出 */
  openKey?: string | null
}

const CARD = '.note-card'
const inCard = (e: { target: EventTarget | null }) => !!(e.target as Element | null)?.closest?.(CARD)

/**
 * 宿主在自己的 onMouseMove 里调 onMove，鼠标离开阅读区调 onLeave，onMouseDown 调 press；点一处要钉住卡的调 openAt；node 放进阅读区。
 * find：屏幕上这一点下面带笔记的那一处；why 是 hover（停上去）还是 click（点了，宿主可以给没有笔记的划线也出卡）。bounds：卡不出这一块的左右。
 */
export function useNoteCard<H extends NoteHit>(
  find: (x: number, y: number, why: 'hover' | 'click') => H | null,
  o: { bounds: () => DOMRect | null; ui: NoteCardUi<H>; acts?: NoteCardActs<H> | null }
) {
  const hover = useCiteHover<H & { n: string }>()
  const openKey = o.acts?.openKey ?? null
  const { enter, leave, close, open } = hover
  // 在一处上按下了（点开它的工具条、笔记卡，或从它上面拖选）：卡收起，鼠标离开这一处之前不再出
  const muted = useRef<string | null>(null)
  // 钉住的卡（点出来的、在卡里改着的）开着：停到别处不换、不收
  const pinnedNow = useRef(false)
  pinnedNow.current = !!hover.pop?.pinned
  const onMove = useCallback(
    (e: React.MouseEvent | MouseEvent) => {
      if (e.buttons || pinnedNow.current) return
      // 在卡里：卡自己管（下面压着的划线、编号、网址不算）
      if (inCard(e)) return
      const hit = find(e.clientX, e.clientY, 'hover')
      if (hit?.key !== muted.current) muted.current = null
      if (hit && !muted.current && hit.key !== openKey) enter({ ...hit, n: '' })
      else leave()
    },
    [find, enter, leave, openKey]
  )
  const press = useCallback(
    (e: React.MouseEvent | MouseEvent) => {
      if (inCard(e)) return
      close()
      muted.current = find(e.clientX, e.clientY, 'hover')?.key ?? null
    },
    [find, close]
  )
  /** 点了屏幕上这一点：下面有一处就出它的卡、钉住；返回出了没有 */
  const openAt = useCallback(
    (x: number, y: number): boolean => {
      const hit = find(x, y, 'click')
      if (!hit) return false
      open({ ...hit, n: '' }, true)
      return true
    },
    [find, open]
  )
  const pop = hover.pop
  // 点开了这一处的工具条、笔记卡：它的悬停卡收起
  const popKey = pop?.key
  useEffect(() => {
    if (openKey && popKey === openKey) close()
  }, [openKey, popKey, close])
  // 钉住的卡：点别处（阅读区外面也算）、Esc 收起
  const pinned = !!pop?.pinned
  useEffect(() => {
    if (!pinned) return
    const down = (e: PointerEvent): void => {
      if (!inCard(e)) close()
    }
    // Esc 先收这张卡（最上面的一层），不再交给宿主（宿主的 Esc 可能收起右栏、取消选区）；卡里改着时的 Esc 归文本框（不改、收回去看）
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || (e.target as Element | null)?.closest?.('.nc-field')) return
      e.preventDefault()
      e.stopPropagation()
      close()
    }
    document.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [pinned, close])
  const node = pop ? <NoteCard<H> key={pop.key} hit={pop} bounds={o.bounds} ui={o.ui} acts={o.acts ?? null} hover={hover.popHover} onClose={close} pin={() => open(pop, true)} /> : null
  return {
    onMove,
    press,
    openAt,
    onLeave: leave,
    close,
    /** 鼠标在卡里（宿主的别的悬停、点击不认这一下） */
    inside: inCard,
    open: !!pop,
    node
  }
}

function NoteCard<H extends NoteHit>(p: {
  hit: H
  bounds: () => DOMRect | null
  ui: NoteCardUi<H>
  acts: NoteCardActs<H> | null
  hover: { onMouseEnter: () => void; onMouseLeave: () => void }
  onClose: () => void
  /** 钉住（开始在卡里改时：移开不收） */
  pin: () => void
}) {
  const { ui, acts, hit } = p
  const ref = useRef<HTMLDivElement>(null)
  const pos = usePopPlace(ref, () => hit.rect, p.bounds)
  const [copied, setCopied] = useState(false)
  // 卡里改：正在改的字（null 是没在改）；改好写回以后卡里显示新的（宿主重读以前）
  const [draft, setDraft] = useState<string | null>(null)
  const [shown, setShown] = useState(hit.note)
  const [busy, setBusy] = useState(false)
  // 卡收起时还在改、改过了：照样写回（点别处、滚动收起的不丢字；按「取消」、Esc 的不写）
  const live = useRef({ draft, shown, acts, hit })
  live.current = { draft, shown, acts, hit }
  useEffect(
    () => () => {
      const l = live.current
      if (l.draft !== null && l.draft !== l.shown) void l.acts?.save?.(l.hit, l.draft).catch(() => undefined)
    },
    []
  )
  // 卡里还没滚到底：底边渐隐一截（不然最后一行切掉半行，像画坏了）
  const body = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const measure = useCallback(() => {
    const b = body.current
    if (b) setMore(b.scrollTop + b.clientHeight < b.scrollHeight - 2)
  }, [])
  useLayoutEffect(measure)
  const field = useRef<HTMLTextAreaElement>(null)
  const editing = draft !== null
  useEffect(() => {
    const el = field.current
    if (!editing || !el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [editing])
  // 文本框跟着字长高，最高 12 行；再高卡里滚
  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [draft])
  const on = !!acts && acts.on(hit)
  const copyText = on ? acts!.copyText({ ...hit, note: shown }) : ''
  const copy = (): void => {
    void navigator.clipboard.writeText(copyText)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  const done = async (): Promise<void> => {
    if (draft === null || !acts?.save) return
    if (draft === shown) return setDraft(null)
    setBusy(true)
    try {
      await acts.save(hit, draft)
      setShown(draft)
      setDraft(null)
    } catch {
      // 宿主报了错；留在改的状态，字还在
    } finally {
      setBusy(false)
    }
  }
  const btn = (label: string, icon: ReactNode, run: () => void, extra = '', disabled = false) => (
    <button className={`${ui.cls.btn}${extra}`} onClick={run} disabled={disabled}>
      {icon}
      {label}
    </button>
  )
  return (
    <div
      ref={ref}
      className={`${ui.cls.card} note-card${editing ? ' editing' : ''}`}
      data-testid="note-card"
      style={{ position: 'fixed', ...(pos ?? { left: -9999, top: -9999 }) }}
      // 卡里按下、松开不算点在正文上（不出选字工具条、不开框选）；能选卡里的字
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onMouseEnter={p.hover.onMouseEnter}
      onMouseLeave={p.hover.onMouseLeave}
    >
      <div className={`${ui.cls.head} nc-head`}>{ui.head(hit)}</div>
      {editing ? (
        <div ref={body} className="nc-body nc-edit" data-pop-scroll>
          <textarea
            ref={field}
            className="nc-field"
            value={draft}
            placeholder={ui.words.placeholder}
            aria-label={ui.words.edit}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Esc 不改、收回去看；⌘↵ 完成
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                setDraft(null)
              } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void done()
              }
            }}
          />
        </div>
      ) : (
        shown.trim() && (
          <div ref={body} className={'nc-body' + (more ? ' more' : '')} data-pop-scroll onScroll={measure}>
            {ui.md(shown)}
          </div>
        )
      )}
      {on && (
        // 按钮按下不拿焦点（同引用小卡）：点完空格、方向键照旧给阅读区
        <div className={`${ui.cls.foot} nc-foot`} onMouseDown={(e) => e.preventDefault()}>
          {editing ? (
            <>
              {btn(ui.words.cancel ?? '', null, () => setDraft(null), '', busy)}
              {btn(ui.words.done ?? '', null, () => void done(), ' nc-done', busy)}
            </>
          ) : (
            <>
              {btn(ui.words.edit, ui.icons.edit, () => {
                if (acts!.save) {
                  p.pin()
                  setDraft(shown)
                } else {
                  p.onClose()
                  acts!.edit?.(hit)
                }
              })}
              {copyText.trim() && btn(copied ? ui.words.copied : ui.words.copy, copied ? ui.icons.copied : ui.icons.copy, copy, copied ? ' done' : '')}
              {btn(ui.words.show, ui.icons.show, () => {
                p.onClose()
                acts!.show(hit)
              })}
            </>
          )}
        </div>
      )}
    </div>
  )
}
