import { FileText, Plus } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AiInput, type Lead, sendText, useComposer, useConvPick } from '@cn/ai-chat/composer'
import { AnswerTurn, UserTurn } from '@cn/ai-chat/turns'
import { AnswerBar, type AbAct, type AbMenuItem, type AbReply } from '@cn/ai-chat/answer-bar'
import { ChatToc } from '@cn/ai-chat/chat-toc'
import { NewBelow, useFollow } from '@cn/ai-chat/follow'
import { SeenStrip } from '@cn/ai-chat/seen'
import { Greeting, type Quick, QuickRow } from '@cn/ai-chat/greeting'
import { Icon } from '@cn/ai-chat/context'
import { AiError } from '@cn/ai-chat/ai-error'
import { AskBox } from '@cn/ai-chat/side/AskBox'
import { EngineLogo } from '@cn/ai-chat/engine-logo'
import { SubAgentBar } from '@cn/ai-chat/subagents'
import { QueuedAsks } from '@cn/ai-chat/queued'
import { midSendable, newMid } from '@cn/ai-chat/mid'
import type { SubAgent } from '@cn/ai-engines/shared'
import type { ChatEngine, ChatPick, StepView } from '@cn/ai-chat/host'
import type { Material } from '@cn/ai-chat/materials'
import { splitFollowups } from '@shared/followups'
import { stepLabel } from '@shared/steps'
import type { ChatBox, ChatMessage, ChatMeta, Concept, Paper, SettingsView } from '@shared/types'
import { api, errText } from '../api'
import { loadPasted, onPastedLoaded, setOwnLogo } from '../lib/aiChatHost'
import { showMenu } from '../lib/menu'
import { useToast } from '../lib/ui'
import { t } from '@shared/i18n'
import { providerOf } from '@shared/providers'
import { canInterject, canInterjectImages, type EngineId, isCli } from '@cn/ai-engines/shared'

export interface Attach {
  quote: string | null
  image: string | null
  prefill?: string
  context?: string // 框选截图所在页的文字，给看图模型做参考
  box?: ChatBox // 对照、译文看法里框的：页、框、截的哪边（写进配对笔记用）
}

const PRESETS = [
  { label: t('总结全文'), q: t('总结全文') },
  { label: t('研究问题和贡献'), q: t('这篇论文研究什么问题，主要贡献是什么？') },
  { label: t('方法怎么做的'), q: t('方法是怎么做的？请按步骤讲。') },
  { label: t('实验结果'), q: t('实验结果怎么样？关键数字有哪些？') },
  { label: t('局限和可改进处'), q: t('这篇论文有哪些局限，可以怎么改进？') }
]

/** 正在答的那一条（还没存进主进程） */
interface Live {
  reqId: string
  text: string
  reasoning: string
  steps: NonNullable<ChatMeta['steps']>
  /** AI 干活时立即发送的那几句（主进程报的全部） */
  mids?: NonNullable<ChatMeta['mids']>
  error?: string
}

/** 这一问的请求（要借画布笔记的 Key 时先搁着，同意后再发） */
interface Ask {
  content: string
  quote: string | null
  mats: Material[]
  crop: string | null
  /** 对照、译文看法里框的那块：页、框、截的哪边（写进配对笔记用） */
  box: ChatBox | null
  context: string | null
  paperIds: string[]
  pick: ChatPick
}

/** 一串对话头上那一行的时间：10 分钟以内写「现在」，今天写钟点，更早的写几月几日 + 钟点 */
function sepLabel(at: number): string {
  if (Date.now() - at < 10 * 60_000) return t('现在')
  const d = new Date(at)
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? hm : `${d.toLocaleDateString([], { month: 'numeric', day: 'numeric' })} ${hm}`
}

const short = (t_: string): string => (t_.length > 28 ? t_.slice(0, 28) + '…' : t_)

/** 命令行自己的一步（全能模式下跑命令、读写文件、上网）写成一行人话（说法在 @shared/steps，子 Agent 条也用它） */
function stepView(s: NonNullable<ChatMeta['steps']>[number]): StepView {
  return { id: s.id, ...stepLabel(s.tool, s.input), status: s.status, ...(s.detail ? { detail: s.detail } : {}) }
}

// 右栏 AI 问答（2026-11-23 起照画布笔记读 PDF 的对话）：输入框底下一键切谁来答 · 模型 · effort，贴多张图（字里 ①② 是位置），
// 会话接着问，全能模式，回答下面那排；组件是 @cn/ai-chat，和画布笔记同一份。本篇加其他文献一起问、核心概念、快速开始照旧
/** 配对笔记的名字：「课程/ecp/BST-GATNet.pdf」→「BST-GATNet 笔记」 */
const noteStem = (pdfPath: string): string => `${pdfPath.split('/').pop()!.replace(/\.pdf$/i, '')} ${t('笔记')}`

export function ChatPanel(props: {
  paper: Paper
  settings: SettingsView
  attach: Attach | null
  setAttach: (a: Attach | null) => void
  focusSignal: number
  clearSignal: number
  onSaveNote: (quote: string, answer: string) => Promise<void>
}) {
  const toast = useToast()
  const notice = (m: string): void => void toast(m)
  const [msgs, setMsgs] = useState<ChatMessage[]>([])
  const [live, setLive] = useState<Live | null>(null)
  const [ctx, setCtx] = useState<{ truncated: boolean; ratio: number } | null>(null)
  const [others, setOthers] = useState<Paper[]>([])
  const [concepts, setConcepts] = useState<{ concepts: Concept[]; questions: string[] } | null>(null)
  const [conceptsBusy, setConceptsBusy] = useState(false)
  const [openThink, setOpenThink] = useState<Set<string>>(new Set())
  const [borrow, setBorrow] = useState<{ id: string; ask: Ask } | null>(null)
  const [, bump] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  // 跟着最新的往下滚，人往上翻就停、滚回最底或点「↓ 新回答」再跟（和画布笔记同一份 @cn/ai-chat/follow）
  const fol = useFollow(listRef)
  const c = useComposer(notice)
  // 谁来答 · 模型 · effort：记在设置里（chatPick），输入框底下换了马上记
  const cp = useConvPick<ChatPick, ChatEngine>(undefined, (p) => void api.chatSetPick(p), notice)
  const canOmni = isCli(cp.pick.engine) || cp.engines.find((e) => e.id === cp.pick.engine)?.route === 'cli'
  /**
   * AI 干活时能不能立即发送（task-irkps）：全能模式（有步骤）、这家能插（设置里那家是本机 Claude Code 也算）。
   * 这家做不到（Gemini、Key 那几家只聊天）写「X 仅支持排队」；全能模式关着（只回答、没有步骤）只能排队、不写这一句
   */
  const engineCan = cp.pick.engine === 'pararead' ? canOmni : canInterject(cp.pick.engine as EngineId, { tools: true }) && canOmni
  const steerOk = engineCan && cp.omni.on
  /** 立即发送能不能带图（Claude Code 能；设置里那家是本机 Claude Code 也算） */
  const steerImages = steerOk && (cp.pick.engine === 'pararead' || canInterjectImages(cp.pick.engine as EngineId, { tools: true }))
  /** AI 在答时又发的几句（只能排队的、带材料的、刚好答完的）：这一问答完依次发 */
  const [queued, setQueued] = useState<{ text: string; mats: Material[] }[]>([])
  const paperId = props.paper.id

  // 设置里那家（'pararead'）的标志：会员画闪光，别家画服务商的
  useEffect(() => setOwnLogo({ icon: providerOf(props.settings.provider).icon, member: props.settings.provider === 'member' }), [props.settings.provider])

  const reload = (): Promise<void> =>
    api.chatList(paperId).then((list) => {
      setMsgs(list)
      loadPasted(list.flatMap((m) => (m.meta?.mats ?? []).flatMap((x) => (x.kind === 'image' ? [x.name] : []))))
    })

  useEffect(() => {
    setLive(null)
    void reload()
    void api.chatContext(paperId).then(setCtx)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperId])
  useEffect(() => onPastedLoaded(() => bump((n) => n + 1)), [])

  useEffect(() => {
    if (!props.focusSignal) return
    c.ta.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focusSignal, props.attach])

  useEffect(() => {
    if (!props.clearSignal) return
    void api.chatClear(paperId).then(() => {
      void api.chatNewConversation(paperId)
      setMsgs([])
      toast(t('已开始新对话'), {
        label: t('撤销'),
        run: () => void api.chatUndoClear(paperId).then(reload)
      })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.clearSignal])

  // 流式时只有跟着的才滚到底
  useLayoutEffect(() => fol.stick(), [msgs, live])

  function go(a: Ask): void {
    const reqId = 'c' + Date.now() + Math.random().toString(36).slice(2, 6)
    const off = watch(reqId)
    api
      .chatAsk(reqId, paperId, { content: a.content, quote: a.quote, mats: a.mats, crop: a.crop, box: a.box, context: a.context, paperIds: a.paperIds, pick: a.pick })
      .then((r) => {
        if ('borrow' in r) {
          off()
          setLive(null)
          setBorrow({ id: r.borrow, ask: a })
          return
        }
        setMsgs((m) => [...m, r.user])
      })
      .catch((e: unknown) => {
        off()
        setLive(null)
        toast.error(errText(e))
      })
  }

  /** 这一问（或子 Agent 做完以后主 Agent 自己接着说的那一轮）边生成边显示：字、想的、步骤照 reqId 来，答完重读对话 */
  function watch(reqId: string): () => void {
    const st: Live = { reqId, text: '', reasoning: '', steps: [] }
    setLive({ ...st })
    fol.follow()
    const off = api.onStream((e) => {
      if (e.reqId !== reqId) return
      if (e.delta) st.text += e.delta
      if (e.reasoning) st.reasoning += e.reasoning
      if (e.step) {
        const i = st.steps.findIndex((x) => x.id === e.step!.id)
        if (i >= 0) st.steps[i] = e.step
        else st.steps.push(e.step)
      }
      if (e.mids) st.mids = e.mids
      // 没来得及交给 AI 的：排到最前面，这一问答完就发
      if (e.back?.length) setQueued((q) => [...e.back!, ...q])
      if (e.error) st.error = e.error
      if (e.done || e.error) {
        off()
        void reload().then(() => setLive(null))
        return
      }
      setLive({ ...st, steps: [...st.steps] })
    })
    return off
  }

  // 这篇论文的对话派出去的子 Agent（task-wejy8，输入框正上方那一条）；做完以后主 Agent 自己接着说的那一轮照一问的样子显示
  const [agents, setAgents] = useState<SubAgent[]>([])
  useEffect(() => {
    let on = true
    void api.chatAgents(paperId).then((l) => on && setAgents(l))
    const off = api.onChatAgents((e) => e.key === `paper:${paperId}` && setAgents(e.list))
    return () => {
      on = false
      off()
    }
  }, [paperId])
  useEffect(() => api.onChatLater((e) => void (e.paperId === paperId && !live && watch(e.reqId))), [paperId, !!live])

  /** 发一问：输入框里的字和材料，读论文时带过来的那段 / 框的那块 */
  /** 插进正在答的这一问（task-irkps）：只能排队、带图这家收不了、这一问刚好结束的，排在后面 */
  function steer(text: string, mats: Material[]): void {
    if (!live || !steerOk || !midSendable(mats, steerImages)) return setQueued((q) => [...q, { text, mats }])
    const mid = newMid(text, 0)
    void api.chatInterject(live.reqId, { id: mid.id, text, ...(mats.length ? { mats } : {}) }).then((ok) => ok || setQueued((q) => [...q, { text, mats }]))
  }

  function send(raw?: string, how?: 'queue'): void {
    if (live) {
      // AI 在答（task-irkps）：回车、实心那颗是立即发送，插进正在答的这一问；Tab、⌄ 菜单的「排队」、只能排队的、带材料的排在后面
      const mats = raw === undefined ? c.plain() : []
      const text = (raw ?? sendText(c.text, mats)).trim()
      if (!text && !mats.length) return
      if (raw === undefined) c.clear()
      if (how === 'queue') return setQueued((q) => [...q, { text, mats }])
      return steer(text, mats)
    }
    const a = props.attach
    const mats = raw === undefined ? c.plain() : []
    const typed = raw ?? sendText(c.text, mats)
    const content = typed.trim() || (a?.image ? t('解释这块') : a?.quote ? t('解释这段') : '')
    if (!content && !mats.length) return
    const quote = a?.quote ? (a.prefill ? `${a.quote}\n\n${a.prefill}` : a.quote) : null
    if (raw === undefined) c.clear()
    props.setAttach(null)
    go({ content, quote, mats, crop: a?.image ?? null, box: a?.box ?? null, context: a?.context ?? null, paperIds: others.map((p) => p.id), pick: { engine: cp.pick.engine, ...cp.req } })
  }

  const regenerate = (i: number): void => {
    const u = [...msgs.slice(0, i)].reverse().find((m) => m.role === 'user')
    if (!u) return
    go({ content: u.content, quote: u.quote, mats: u.meta?.mats ?? [], crop: u.image, box: u.box ?? null, context: null, paperIds: u.paperIds ?? [], pick: { engine: cp.pick.engine, ...cp.req } })
  }

  const addPaperMenu = async (el: Element): Promise<void> => {
    const all = await api.listPapers()
    const pick = all
      .filter((p) => p.id !== paperId && p.kind !== 'link' && !others.some((o) => o.id === p.id))
      .sort((a, b) => (b.lastOpened ?? b.createdAt) - (a.lastOpened ?? a.createdAt))
      .slice(0, 20)
    if (!pick.length) return toast(t('文献库里没有别的论文'))
    const act = await showMenu(
      [{ type: 'section', label: t('一起问（最近读的）') }, ...pick.map((p) => ({ id: p.id, label: short(p.title), icon: <FileText size={16} />, hint: p.year ? String(p.year) : undefined }))],
      { el }
    )
    const p = pick.find((x) => x.id === act)
    if (p) setOthers((o) => [...o, p])
  }

  const loadConcepts = async (): Promise<void> => {
    setConceptsBusy(true)
    try {
      setConcepts(await api.concepts(paperId))
    } catch (e) {
      toast.error(t('没列出来：{0}', errText(e)))
    } finally {
      setConceptsBusy(false)
    }
  }

  const running = !!live
  // 这一问答完了：排着的那句接着发
  useEffect(() => {
    if (live || !queued.length) return
    const [a, ...rest] = queued
    setQueued(rest)
    if (a!.mats.length) c.restore(a!.text, a!.mats)
    else send(a!.text)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!live, queued.length])
  /** 撤销、停止：退回输入框（放在前面，打着的字接在后面） */
  const giveBack = (items: { text: string; mats: Material[] }[]): void => {
    if (!items.length) return
    const text = items.map((a) => a.text).join('\n\n')
    c.restore(c.text.trim() ? `${text}\n\n${c.text}` : text, [...items.flatMap((a) => a.mats), ...c.plain()])
  }
  const lastAns = msgs.map((m) => m.role).lastIndexOf('assistant')
  const engineLabel = cp.engines.find((e) => e.id === cp.pick.engine)?.label ?? ''
  const a = props.attach
  // 读论文时带过来的：框的那块（图）或选中的那段，放在输入框顶上那一排的第一张
  const lead: Lead | null = a?.image
    ? { img: a.image, label: t('框选的截图'), alt: t('框选的截图'), removeLabel: t('移除'), onRemove: () => props.setAttach(null) }
    : a?.quote
      ? { label: t('论文原文'), quote: a.quote, alt: '', removeLabel: t('移除'), onRemove: () => props.setAttach(null) }
      : null

  const empty = msgs.length === 0 && !live
  // 输入框上面那一排（画布笔记空对话那一排快捷命令）：总结全文、核心概念（列出来以后是那几个词，点了问它在这篇里指什么）、
  // 别的快速开始、AI 顺带给的几个问题；放不下的收进「⋯」
  const quick: Quick[] = [
    { text: PRESETS[0].label, icon: 'comment-discussion', go: () => send(PRESETS[0].q) },
    ...(concepts
      ? concepts.concepts.map((x) => ({ text: x.term, icon: 'question', tip: x.explain, go: () => send(t('「{0}」在这篇论文里指什么？', x.term)) }))
      : [{ text: conceptsBusy ? t('在读全文…') : t('列出核心概念'), icon: conceptsBusy ? 'loading' : 'question', tip: t('核心概念速查'), disabled: conceptsBusy, go: () => void loadConcepts() }]),
    ...PRESETS.slice(1).map((p) => ({ text: p.label, icon: 'comment-discussion', go: () => send(p.q) })),
    ...(concepts?.questions ?? []).map((q) => ({ text: q, icon: 'comment-discussion', go: () => send(q) }))
  ]

  /** 一条回答：回答头（谁答的）、命令行的几步、想了什么、正文、下面那排 */
  const answer = (m: ChatMessage, i: number) => {
    const body = splitFollowups(m.content)
    const ask = [...msgs.slice(0, i)].reverse().find((x) => x.role === 'user')
    const last = i === lastAns && !live
    const acts: AbAct[] = [
      { id: 'copy', icon: 'copy', label: t('拷贝'), tip: t('拷贝这条回答'), flash: { icon: 'check', label: t('已拷贝') }, onClick: () => void navigator.clipboard.writeText(body.body) },
      {
        id: 'note',
        icon: 'bookmark',
        label: t('存为笔记'),
        onClick: () => void props.onSaveNote(ask?.quote ?? ask?.content ?? '', body.body).catch((e) => toast.error(errText(e)))
      }
    ]
    const menu: AbMenuItem[] = [
      {
        id: 'quote',
        icon: 'quote',
        label: t('引用到输入框，接着问'),
        onClick: () => {
          c.add({ kind: 'quote', text: body.body.slice(0, 1200), src: t('AI 的回答') })
          c.ta.current?.focus()
        }
      },
      { id: 'again', icon: 'refresh', label: t('重新生成'), disabled: running, onClick: () => regenerate(i) },
      { id: 'export', icon: 'file-down', label: t('导出这条 Markdown'), onClick: () => void api.chatExport(paperId, m.id).then((f) => f && toast(t('已导出到 {0}', f.replace(/^.*\//, '')))) },
      {
        id: 'delete',
        icon: 'trash',
        label: t('删除这条回答'),
        onClick: () => {
          void api.chatDelete(m.id)
          setMsgs((l) => l.filter((x) => x.id !== m.id))
        }
      }
    ]
    // 右边快捷回复（最新那条，照画布笔记那一排）：AI 给的「接着问」几句在前，后面是画布笔记那两颗「还是不懂」「换个方式讲」；排不下的进 ⋯
    const replies: AbReply[] = last
      ? [
          ...body.follow.map((q) => ({ id: `follow-${q}`, label: q, icon: 'reply', onClick: () => send(q) })),
          { id: 'confused', label: t('还是不懂'), icon: 'logo', onClick: () => send(t('还是不懂')) },
          { id: 'again2', label: t('换个方式讲'), icon: 'lightbulb', onClick: () => send(t('换个方式讲')) }
        ]
      : []
    const pick = m.meta?.pick
    const by = m.meta?.label ?? (pick ? undefined : t('设置里那家'))
    const logo = <EngineLogo id={pick?.engine ?? 'pararead'} size={12} className="by-logo" />
    const thinkOpen = openThink.has(m.id)
    return (
      <AnswerTurn
        key={m.id}
        msg={i}
        src={t('AI 的回答')}
        testId="pr-answer"
        head={by ? { by } : null}
        logo={logo}
        {...(m.meta?.steps?.length ? { steps: m.meta.steps.map(stepView) } : {})}
        {...(m.meta?.mids?.length ? { mids: m.meta.mids } : {})}
        {...(body.body ? { text: m.content } : {})}
        conv={`pararead:${paperId}`}
        // 想了什么（ParaRead 自己的）：照画布笔记动手的一步那一行（12 号 --t3），点开在下面一段竖线里
        before={
          m.reasoning ? (
            <>
              <button
                type="button"
                className="read tstep ok pr-think"
                aria-expanded={thinkOpen}
                onClick={() =>
                  setOpenThink((s) => {
                    const n = new Set(s)
                    if (n.has(m.id)) n.delete(m.id)
                    else n.add(m.id)
                    return n
                  })
                }
              >
                <Icon name={thinkOpen ? 'chevron-down' : 'chevron-right'} size={12} />
                <span className="st">{m.thinkMs ? t('已思考（用时 {0} 秒）', Math.max(1, Math.round(m.thinkMs / 1000))) : t('已思考')}</span>
              </button>
              {thinkOpen && <div className="pr-thinkbody">{m.reasoning}</div>}
            </>
          ) : undefined
        }
      >
        {m.meta?.error && <AiError raw={m.meta.error} engine={{ id: pick?.engine ?? 'pararead', ...(by ? { label: by } : {}) }} {...(ask && !running ? { onRetry: () => regenerate(i), onRephrase: () => c.setText(ask.content) } : {})} />}
        {!m.meta?.error && body.body && (
          <AnswerBar
            acts={acts}
            menu={menu}
            replies={replies}
            logo={logo}
            on={last}
            text={{ more: t('这条回答还能做什么'), moreTip: t('更多'), moreReplies: t('快捷回复（这一排放不下的）') }}
            className="ans-acts"
            testId="pr-answer-bar"
          />
        )}
      </AnswerTurn>
    )
  }

  return (
    <div
      className="chat reading-ai ai"
      // 共用组件的悬停提示写在 data-tip 上（画布笔记有提示层认它）；ParaRead 没有那一层，指上去时抄进 title，系统的提示照样出
      onMouseOver={(e) => {
        const el = (e.target as Element).closest<HTMLElement>('[data-tip]')
        if (el && !el.title) el.title = el.dataset.tip ?? ''
      }}
    >
      {/* 「看得到」那一行（@cn/ai-chat SeenStrip，和画布笔记、画布今日同一个）：本篇 | 一起问的几篇 | 记入哪篇配对笔记（连着画布笔记库的论文才有）；+ 加文献 */}
      <SeenStrip
        testid="chat-sees"
        main={{ key: 'page', icon: 'file-pdf', label: short(props.paper.title), full: t('本篇 · {0}', props.paper.title) }}
        items={[
          ...(props.paper.cn
            ? [
                props.settings.chatToNote
                  ? { key: 'rec', tone: 'rec' as const, full: t('记入 {0}', noteStem(props.paper.cn.path)), testid: 'chat-note-rec', act: { label: t('停止记录'), run: () => void api.setSettings({ chatToNote: false }), testid: 'chat-note-toggle' } }
                  : { key: 'rec', tone: 'off' as const, full: t('不记入笔记'), testid: 'chat-note-rec', act: { label: t('继续记录'), run: () => void api.setSettings({ chatToNote: true }), testid: 'chat-note-toggle' } },
              ]
            : []),
          ...others.map((p) => ({ key: `paper:${p.id}`, icon: 'file-text', full: p.title, act: { label: t('移除'), run: () => setOthers((o) => o.filter((x) => x.id !== p.id)) } })),
        ]}
        extra={
          others.length < 19 ? (
            <button className="seen-st" data-tip={t('加文献')} aria-label={t('加文献')} onClick={(e) => void addPaperMenu(e.currentTarget)}>
              <Plus size={13} />
            </button>
          ) : undefined
        }
      />
      <div className={'msgs-box' + (msgs.some((m) => m.role === 'user') ? ' toc' : '')}>
      <div className={'msgs' + (empty ? ' greeting' : '')} ref={listRef}>
        {ctx?.truncated && <div className="pr-trunc">{t('论文较长，只读了前 {0}%', Math.round(ctx.ratio * 100))}</div>}
        {empty ? (
          // 空对话和画布笔记同一个样子：谁来答的标志 + 钟点问候，下面一句怎么问；快速开始、核心概念在输入框上面那一排
          <Greeting engine={cp.pick.engine || 'pararead'} ask={t('要问《{0}》哪里？选一段按 ⌘L 带进来，或者框一块图问。', short(props.paper.title))} />
        ) : (
          <>
            {msgs.map((m, i) =>
              m.role === 'user' ? (
                <Fragment key={m.id}>
                {/* 一串对话头上一行小字（照画布笔记读 PDF「现在 · 第2页」）：头一问、隔了 10 分钟以上的那一问 */}
                {(i === 0 || m.createdAt - msgs[i - 1]!.createdAt > 10 * 60_000) && <div className="daysep">{sepLabel(m.createdAt)}</div>}
                <UserTurn
                  text={m.content}
                  {...(m.meta?.mats?.length ? { mats: m.meta.mats } : {})}
                  image={m.image ? { src: m.image, alt: t('框选的截图') } : null}
                  {...(m.quote ? { quote: m.quote.length > 120 ? m.quote.slice(0, 120) + '…' : m.quote } : {})}
                  tocLabel={m.content}
                  acts={m.paperIds?.length ? <div className="pr-with">{t('和另外 {0} 篇一起问', m.paperIds.length)}</div> : undefined}
                />
                </Fragment>
              ) : (
                answer(m, i)
              )
            )}
            {live && (
              <AnswerTurn
                msg={msgs.length}
                src={t('AI 的回答')}
                testId="pr-answer-live"
                head={{ by: cp.label }}
                logo={<EngineLogo id={cp.pick.engine} size={12} className="by-logo" />}
                {...(live.steps.length ? { steps: live.steps.map(stepView) } : {})}
                {...(live.mids?.length ? { mids: live.mids } : {})}
                thinking={!live.text && !live.steps.length ? (live.reasoning ? t('正在思考…') : t('正在想…')) : null}
                {...(live.text ? { text: live.text } : {})}
                conv={`pararead:${paperId}`}
              />
            )}
          </>
        )}
      </div>
      {msgs.some((m) => m.role === 'user') && <ChatToc list={listRef} sides={[]} openSide={null} onSide={() => undefined} />}
      <NewBelow f={fol} />
      </div>
      {/* 回答里选中一句：「引用」进输入框那一排；「问这句」带着这句在这里接着问（ParaRead 没有旁支） */}
      <AskBox
        list={listRef}
        active
        onQuote={(text, src) => c.add({ kind: 'quote', text, src })}
        onAsk={(at, question) => {
          c.add({ kind: 'quote', text: at.quote, src: t('AI 的回答') })
          if (question) c.setText((v) => `${v}${question}`)
          c.ta.current?.focus()
        }}
      />
      {borrow && (
        <div className="borrow" data-testid="borrow">
          <b>{t('使用画布笔记中保存的 {0} Key？', cp.engines.find((e) => e.id === borrow.id)?.label ?? borrow.id)}</b>
          <div className="sub">{t('同意后保存一份到 ParaRead 的设置中，钥匙串会请求一次授权')}</div>
          <div className="row2">
            <button
              className="btn primary btn-sm"
              onClick={() =>
                void api.chatBorrow(borrow.id, true).then((r) => {
                  const ask = borrow.ask
                  setBorrow(null)
                  if (r.ok) go(ask)
                  else toast(t('没借成：{0}', r.message ?? ''))
                })
              }
            >
              {t('用它')}
            </button>
            <button
              className="btn ghost btn-sm"
              onClick={() =>
                void api.chatBorrow(borrow.id, false).then(() => {
                  // 没发出去：字和材料放回输入框
                  c.restore(borrow.ask.content, borrow.ask.mats)
                  setBorrow(null)
                  toast(t('在问答框底下换一家，或在 设置 › AI 服务 里填 Key'))
                })
              }
            >
              {t('不用')}
            </button>
          </div>
        </div>
      )}
      {empty && !c.text.trim() && !a && <QuickRow items={quick} testId="pr-quick" />}
      <div className="ai-input-wrap">
        <AiInput
          c={c}
          placeholder={a?.image ? t('回车直接解释这块，或者写下问题') : others.length ? t('问这 {0} 篇论文', others.length + 1) : t('跟{0}说，⌘L 带上选中的字', engineLabel)}
          hint={t('↵ 发送 · ⇧↵ 换行 · 能贴图')}
          lead={lead}
          picks={cp.picks}
          // 全能模式只对本机命令行起作用（ParaRead 的 Key 那几家只聊天）：别的家灰着
          omni={{
            ...cp.omni,
            // 设置里那家是本机 Claude Code 时（engine 是 'pararead'、route 是 cli）也能开：0.2.0 只认画布笔记那几家的 id，拨不开
            // 能做什么写在悬停提示里，开关后面不跟一句（task-wejy8，三个开关一排以后和画布笔记同样）
            on: cp.omni.on && canOmni,
            off: cp.omni.off || !canOmni,
            say: {
              disabled: t('只有本机命令行（Claude Code、Codex 这些）能动手；{0}只回答', engineLabel),
              tip: t('打开：与在终端中使用{0}相同，AI 可在研究项目文件夹中读写文件、运行命令、联网搜索，不中途确认。\n关闭：只回答，不读写文件、不运行命令。\n只对本机命令行有效。', cp.omni.engine)
            }
          }}
          running={running}
          sendDisabled={!c.text.trim() && !c.mats.length && !a}
          onSend={() => send()}
          onStop={() => {
            if (!live) return
            // AI 还没读到的立即发送和排着的几句都不发了：退回输入框（task-irkps）
            giveBack([...(live.mids ?? []).filter((m) => !m.seen).map((m) => ({ text: m.text, mats: m.mats ?? [] })), ...queued])
            setQueued([])
            void (live.reqId.startsWith('later-') ? api.chatLaterStop(paperId) : api.aiAbort(live.reqId))
          }}
          queue={{ onQueue: () => send(undefined, 'queue'), only: engineCan ? null : engineLabel, ...(engineCan && !steerOk ? { queueOnly: true } : {}), noImages: steerOk && !steerImages ? engineLabel : null }}
          agents={
            agents.length > 0 ? (
              <SubAgentBar
                agents={agents}
                onStop={(id) => void api.chatAgentStop(paperId, id)}
                onRerun={(id) =>
                  void api.chatAgentRerun(paperId, id).then((text) => {
                    if (text && !live) send(text)
                  })
                }
                onOpen={(path) => void api.reveal(path)}
                onClear={() => void api.chatAgentsClear(paperId)}
              />
            ) : null
          }
          onNotice={notice}
          list={listRef}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && !e.shiftKey && !e.metaKey) {
              e.preventDefault()
              send()
            }
          }}
          above={
            <>
              {others.length > 0 && (
                <button className="lnk" onClick={(e) => void addPaperMenu(e.currentTarget)}>
                  {t('和另外 {0} 篇一起问', others.length)}
                </button>
              )}
              {/* AI 在答时排着的几句（task-irkps，和画布笔记同一个排队条） */}
              <QueuedAsks items={queued.map((a) => ({ text: a.text, ...(midSendable(a.mats, steerImages) ? {} : { fixed: true }) }))} onCancel={(i) => (giveBack([queued[i]!]), setQueued((q) => q.filter((_, j) => j !== i)))} onNow={live && steerOk ? (i) => {
            const a = queued[i]!
            setQueued((q) => q.filter((_, j) => j !== i))
            steer(a.text, a.mats)
          } : null} testid="pr-queued" />
            </>
          }
        />
      </div>
    </div>
  )
}
