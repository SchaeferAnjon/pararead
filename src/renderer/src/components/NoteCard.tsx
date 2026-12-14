// 划线笔记的悬停卡（2026-12-14 task-8nwdq，用户「这里鼠标放上去需要弹出完整的笔记」）：卡本身、出卡收卡、放哪在 @cn/pdf-view 的 note-card.tsx，
// 画布笔记读 PDF 也用那一张（用户定「共用悬停卡挪进 @cn/pdf-view」）；这里只交 ParaRead 的样子和字：外框同引用小卡（.citepop），
// 卡头是含义的颜色和名字（打了标签的是标签，重排里的术语是术语和译名），正文 CleanMarkdown（解释框、右栏回答同一个，先去掉漏进来的「<answer>」一类标签），
// 卡底「编辑」（点开那张笔记卡，直接在改的状态）、「拷贝」、「在笔记中查看」（左栏「笔记」翻到这一条），lucide 图标。
// 原文、对照、译文三种看法（PdfView）和重排（ReflowView）都用这一个；网址提示、引用小卡、这张卡一次只出一个，由 PdfView 的 onMouseMove 排。
import { Check, Copy, Pencil, StickyNote } from 'lucide-react'
import { useMemo } from 'react'
import type { HlKind } from '@cn/format'
import { stripModelTags } from '@cn/ai-engines/shared'
import { useNoteCard as useSharedNoteCard, type NoteCardActs, type NoteCardUi } from '@cn/pdf-view'
import { kindOf, nameOfKind } from '@shared/cnLink'
import { t } from '@shared/i18n'
import type { Annotation } from '@shared/types'
import { CleanMarkdown } from '../lib/Markdown'
import { LabelChips } from './ExplainBody'

/** 鼠标下面的一处：key 认是不是同一处；note 是卡里的正文（Markdown）；ann 有就是一条划线（卡头写含义、底下有按钮），没有是重排里的术语 */
export interface NoteHit {
  key: string
  rect: DOMRect
  note: string
  ann?: Annotation
  /** 没有 ann 时卡头的字（术语和译名） */
  head?: string
}

export interface NoteActions {
  kinds: HlKind[]
  /** 点开这一条的笔记卡，直接在改的状态 */
  onEdit: (a: Annotation, rect: DOMRect) => void
  /** 左栏「笔记」翻到这一条 */
  onShow: (a: Annotation) => void
  /** 这一条的工具条或笔记卡正开着（点过它）：停在它上面不出悬停卡 */
  openId?: string | null
}

const ICON = 14

/**
 * 宿主（PdfView、ReflowView）在自己的 onMouseMove 里调 onMove，鼠标离开阅读区调 onLeave；node 放进阅读区。
 * find：屏幕上这一点下面带笔记的那一处。bounds：卡不出这一块的左右（阅读区）。
 */
export function useNoteCard(find: (x: number, y: number) => NoteHit | null, o: { bounds: () => DOMRect | null; actions?: NoteActions }) {
  const kinds = o.actions?.kinds
  const ui = useMemo(
    (): NoteCardUi<NoteHit> => ({
      cls: { card: 'citepop', head: 'cp-h', foot: 'cp-ft', btn: 'btn sm' },
      head: (h) => {
        const a = h.ann
        if (!a) return <span className="cp-t">{h.head}</span>
        if (a.label) return <LabelChips a={a} />
        return (
          <>
            <span className="hl-dot" data-color={a.color} />
            <span className="hint">{kinds ? nameOfKind(kinds, kindOf(a)) : ''}</span>
          </>
        )
      },
      md: (text) => <CleanMarkdown text={text} className="md" />,
      icons: { edit: <Pencil size={ICON} />, copy: <Copy size={ICON} />, copied: <Check size={ICON} />, show: <StickyNote size={ICON} /> },
      words: { edit: t('编辑'), copy: t('拷贝'), copied: t('已拷贝'), show: t('在笔记中查看') }
    }),
    [kinds]
  )
  const a = o.actions
  const acts = useMemo(
    (): NoteCardActs<NoteHit> | null =>
      a
        ? {
            on: (h) => !!h.ann,
            copyText: (h) => (h.ann?.note.trim() ? stripModelTags(h.note) : ''),
            edit: (h) => h.ann && a.onEdit(h.ann, h.rect),
            show: (h) => h.ann && a.onShow(h.ann),
            openKey: a.openId ?? null
          }
        : null,
    [a]
  )
  return useSharedNoteCard<NoteHit>(find, { bounds: o.bounds, ui, acts })
}
