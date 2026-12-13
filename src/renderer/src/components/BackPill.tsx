// 跳走以后回来：点引用跳到参考文献、点 PDF 里的链接、输页码跳页之前记下读到的位置，
// 阅读区底部出「回到刚才读的地方」，点它或按 ⌘[ 回去；自己滚回那附近就收起。
import { CornerUpLeft, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { t } from '@shared/i18n'
import { kbd } from '@shared/kbd'

export type BackHandle = MutableRefObject<(() => boolean) | null>

/**
 * anchor：按内容记位置（重排看法记「哪一段、离顶多少」）。跳走以后页面的高度会变（精细重排做完换了文档、换排法），
 * 只记滚动像素回来就到了别处（2026-12-13 task-gnbb0：样本论文跳到参考文献时精细重排正好做完，⌘[ 回到了上面 265 像素）。
 * 没给或找不回那一段时照旧按像素回去。
 */
export function useJumpBack<A>(scroller: RefObject<HTMLElement | null>, handle?: BackHandle, anchor?: { save: () => A | null; restore: (a: A) => boolean }) {
  const [saved, setSavedState] = useState<{ top: number; label: string; at: A | null } | null>(null)
  // ⌘[ 经菜单调 handle.current：读的是 ref，不等这一轮渲染和 effect 跑完（机器忙时刚跳走就按，拿到的还是上一轮的「没有可回的」）
  const savedRef = useRef(saved)
  const setSaved = useCallback((v: typeof saved) => {
    savedRef.current = v
    setSavedState(v)
  }, [])
  const left = useRef(false) // 跳走以后真的离开过那里（滚回附近才算「自己回去了」）
  const anchorRef = useRef(anchor)
  anchorRef.current = anchor

  const remember = useCallback(
    (label: string) => {
      const el = scroller.current
      if (!el) return
      left.current = false
      setSaved({ top: el.scrollTop, label, at: anchorRef.current?.save() ?? null })
    },
    [scroller, setSaved]
  )

  const goBack = useCallback((): boolean => {
    const el = scroller.current
    const s = savedRef.current
    if (!el || !s) return false
    if (!(s.at !== null && anchorRef.current?.restore(s.at))) el.scrollTop = s.top
    setSaved(null)
    return true
  }, [scroller, setSaved])

  // 滚动时：离开过再回到原处附近，就不用再提示了
  const onScroll = useCallback(() => {
    const el = scroller.current
    const s = savedRef.current
    if (!el || !s) return
    const near = Math.abs(el.scrollTop - s.top) < el.clientHeight * 0.4
    if (!near) left.current = true
    else if (left.current) setSaved(null)
  }, [scroller, setSaved])

  useEffect(() => {
    if (!handle) return
    handle.current = goBack
    return () => {
      if (handle.current === goBack) handle.current = null
    }
  }, [handle, goBack])

  const node = saved ? <BackPill label={saved.label} onBack={() => void goBack()} onClose={() => setSaved(null)} /> : null
  return { remember, onScroll, node }
}

function BackPill(p: { label: string; onBack: () => void; onClose: () => void }) {
  return (
    <div className="back-pill" onMouseDown={(e) => e.stopPropagation()}>
      <button className="bp-go" onClick={p.onBack} title={kbd('⌘[')}>
        <CornerUpLeft size={15} />
        {p.label}
        <span className="kbd">{kbd('⌘[')}</span>
      </button>
      <button className="icon-btn sm" title={t('不用了')} onClick={p.onClose}>
        <X size={14} />
      </button>
    </div>
  )
}
