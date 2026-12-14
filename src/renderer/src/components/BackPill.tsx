// 跳走以后回来（2026-12-14 task-ewzem 方向 A「底部后退条」）：点引用转到参考文献、点 PDF 里的链接、输页码跳页之前记下读到的那一处，
// 连跳几次记一串（shared/jumpHistory.ts）。阅读区底部正中出「后退 第 1 页 ⌘[」，连跳两次以上旁边多一格步数，点开是跳转记录；
// 点后退条、按 ⌘[、触控板两指往右扫、鼠标的后退键都退一步；自己滚回那附近，这一步也算退过了；「×」清掉全部记录。
import { ChevronDown, ChevronLeft, CornerUpLeft, History, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { t } from '@shared/i18n'
import { kbd } from '@shared/kbd'
import { backTo, pushJump, type JumpEntry } from '@shared/jumpHistory'
import { showMenu } from '../lib/menu'

export type BackHandle = MutableRefObject<(() => boolean) | null>

/** 从哪跳走：退到哪（「第 1 页」）、那一行的几个词、是哪一处（同一个编号再点不重复记） */
export interface JumpFrom {
  where: string
  quote?: string
  key?: string
}

/** 两指往右扫多远（像素）算后退，照 Chrome */
const SWIPE = 160

/**
 * anchor：按内容记位置（重排看法记「哪一段、离顶多少」，PDF 看法记「第几页、视口顶在那页的哪」）。跳走以后页面的高度会变
 * （精细重排做完换了文档、换排法、缩放），只记滚动像素回来就到了别处（2026-12-13 task-gnbb0：样本论文跳到参考文献时精细重排正好做完，
 * ⌘[ 回到了上面 265 像素）。没给或找不回那一处时照旧按像素回去。restore 拿到整条记录（PDF 看法回来后让刚才点的编号再亮一下）。
 */
export function useJumpBack<A>(scroller: RefObject<HTMLElement | null>, handle?: BackHandle, anchor?: { save: () => A | null; restore: (a: A, e: JumpEntry<A>) => boolean }) {
  const [list, setListState] = useState<JumpEntry<A>[]>([])
  // ⌘[ 经菜单调 handle.current：读的是 ref，不等这一轮渲染和 effect 跑完（机器忙时刚跳走就按，拿到的还是上一轮的「没有可回的」）
  const listRef = useRef(list)
  const setList = useCallback((v: JumpEntry<A>[]) => {
    listRef.current = v
    setListState(v)
  }, [])
  const left = useRef(false) // 跳走以后真的离开过那里（滚回附近才算「自己回去了」）
  const anchorRef = useRef(anchor)
  anchorRef.current = anchor
  const [menuOpen, setMenuOpen] = useState(false)

  const remember = useCallback(
    (from: JumpFrom) => {
      const el = scroller.current
      if (!el) return
      left.current = false
      setList(pushJump(listRef.current, { top: el.scrollTop, at: anchorRef.current?.save() ?? null, where: from.where, quote: from.quote ?? '', key: from.key ?? '' }))
    },
    [scroller, setList]
  )

  /** 退 k 步（跳转记录里点第 k 条）；没有可退的返回 false（⌘[ 这时回文献库） */
  const goBack = useCallback(
    (k = 1): boolean => {
      const el = scroller.current
      const r = backTo(listRef.current, k)
      if (!el || !r.to) return false
      left.current = false
      setList(r.list)
      const s = r.to
      if (!(s.at !== null && anchorRef.current?.restore(s.at, s))) el.scrollTop = s.top
      return true
    },
    [scroller, setList]
  )
  const clear = useCallback(() => setList([]), [setList])

  // 滚动时：离开过再回到最近那一步附近，这一步就算退过了
  const onScroll = useCallback(() => {
    const el = scroller.current
    const s = listRef.current[listRef.current.length - 1]
    if (!el || !s) return
    const near = Math.abs(el.scrollTop - s.top) < el.clientHeight * 0.4
    if (!near) left.current = true
    else if (left.current) {
      left.current = false
      setList(listRef.current.slice(0, -1))
    }
  }, [scroller, setList])

  useEffect(() => {
    if (!handle) return
    const back = (): boolean => goBack(1)
    handle.current = back
    return () => {
      if (handle.current === back) handle.current = null
    }
  }, [handle, goBack])

  // 触控板两指往右扫（Chromium 给的是横着的滚轮）：页面横着滚不动、或已经在最左边时才算后退，不和横向滚动打架；
  // 扫的时候左边缘滑出圆形箭头，够远了变实心，停手就退。鼠标侧键的「后退」一样退一步。
  const swipeEl = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let acc = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const show = (k: number): void => {
      const s = swipeEl.current
      if (!s) return
      const r = el.getBoundingClientRect()
      s.style.top = `${r.top + r.height / 2 - 20}px`
      s.style.left = `${r.left + 12}px`
      s.style.opacity = String(k)
      s.style.transform = `translateX(${-60 + 72 * k}px)`
      s.classList.toggle('ready', k >= 1)
    }
    const wheel = (e: WheelEvent): void => {
      if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY) || !listRef.current.length || el.scrollLeft > 0) return
      acc = Math.max(0, acc - e.deltaX)
      show(Math.min(1, acc / SWIPE))
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (acc >= SWIPE) goBack(1)
        acc = 0
        show(0)
      }, 160)
    }
    const aux = (e: MouseEvent): void => {
      if (e.button === 3 && goBack(1)) e.preventDefault()
    }
    el.addEventListener('wheel', wheel, { passive: true })
    el.addEventListener('mouseup', aux)
    return () => {
      clearTimeout(timer)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('mouseup', aux)
    }
  }, [scroller, goBack])

  const openMenu = async (btn: Element): Promise<void> => {
    setMenuOpen(true)
    const items = listRef.current.map((s, i) => ({ s, k: listRef.current.length - i })).reverse()
    const id = await showMenu(
      [
        { type: 'title', label: t('跳转记录') },
        ...items.map(({ s, k }) => ({
          id: String(k),
          label: (
            <span className="jm">
              <span className="jm-pg num">{s.where}</span>
              {s.quote && <span className="jm-q">{s.quote}</span>}
            </span>
          )
        })),
        { type: 'separator' },
        { id: 'clear', label: t('清除跳转记录') }
      ],
      { el: btn, align: 'center', above: true }
    )
    setMenuOpen(false)
    if (id === 'clear') clear()
    else if (id) goBack(Number(id))
  }

  const top = list[list.length - 1]
  const node = top ? (
    <>
      <div className="back-pill" data-testid="back-pill" onMouseDown={(e) => e.stopPropagation()}>
        <button className="bp-go" onClick={() => void goBack(1)} title={kbd('⌘[')}>
          <CornerUpLeft size={15} />
          {t('后退')}
          {top.where && <span className="where">{top.where}</span>}
          <span className="kbd">{kbd('⌘[')}</span>
        </button>
        {list.length > 1 && (
          <>
            <span className="bp-sep" />
            <button className={'bp-n' + (menuOpen ? ' on' : '')} title={t('跳转记录')} onClick={(e) => void openMenu(e.currentTarget)}>
              <History size={14} />
              <b className="num">{list.length}</b>
              <ChevronDown size={12} />
            </button>
          </>
        )}
        <button className="icon-btn sm" title={t('关闭')} onClick={clear}>
          <X size={14} />
        </button>
      </div>
      <div className="swipe-back" ref={swipeEl}>
        <ChevronLeft size={20} />
      </div>
    </>
  ) : null
  return { remember, goBack, onScroll, node, steps: list.length }
}
