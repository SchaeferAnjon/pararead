/**
 * Claude Code（claude -p --output-format stream-json --include-partial-messages）吐的一行行里，一问的正文怎么拼。
 * 跑 claude -p 的三处共用这一份：claude-proc.ts（画布笔记的 AI 对话、读 PDF，ParaRead 的 AI 问答）、ParaRead 的
 * main/claudeCode.ts（解释、翻译、讲解……）和画布笔记的 mindmap/vision.ts（认导图照片、视频框一块问，2026-12-14 起）。两件事（task-615my，2.1.346 + Opus 5.5 真跑核过）：
 *
 * 1. 漏出来的开头：偶尔一条回答先出一小段字、再出想的块，然后才是正文，或者想完就结束、一个正文字都没有。
 *    那一小段是模型把自己的档位标记写成了字（录到的原样：「ել<reasoning_effort>5</reasoning_effort>」「ad<thinking_mode> </thinking_mode>」），
 *    ParaRead 里同样的「解释」十几次有 3 次。根子（task-42rth）：Claude Code 第一问的请求以它自己的一条 system 消息结尾，模型接着它开口时
 *    开不好想的块；起 claude 的三处第一问先垫一句（claude-prime.ts）以后不再出现，下面的去法留着兜底。一问的第一条消息第一块是字、这条消息还没出过想的块时先扣着（最多 HOLD 个字），
 *    后面跟着出了想的块就扔掉，没跟（这一问没想、直接答）就照常给出去。扣着的那一会儿界面上晚一点出字。
 *    想完以后的正文开头也会漏（2026-12-14 ParaRead「解释」真跑，Opus · 低：「<thinking_mode>disabled</thinking_mode>」接着正文；
 *    看图解释开头多一个「：」）：第一条消息的第一块正文先扣几个字，看得出不是标记（来了汉字、空格，或者超过几个字没出「<」）就放；
 *    给出去之前去掉开头的标记（cleanHead）；
 *    整个回答只有「<br>」的当成没有回答（调用方照「一个正文字都没有」重问）。
 *    正文中间也会漏（2026-12-14 ParaRead 译页表格里印着「却<thinking_mode>auto</thinking_mode>」，task-c3zc8）：开头那一小段乱码字
 *    可以是汉字（「却」），开头的照样连它一起去掉；中间的一对标记去掉（前面的字分不清是不是乱码，留着），记在 leaks 里，
 *    要整段干净的调用方（翻译）看 leaks 拒收重问。一块字的末尾像是还没写完的标记（「<thin」）时先扣着，等写完再定。
 *    回答包一层「<answer>…</answer>」、正文开头写一整块「<thinking>…</thinking>」（2026-12-14 task-8nwdq，用户存下的解释以「<answer>」开头）：
 *    开头扣着的那一段放出去时一起去掉（shared/model-tags.ts 的 stripHeadTags），记下包的是哪个标签，后面来的它的闭标签不给；
 *    final() 再按整段去一遍（stripModelTags），存下来的、缓存的都是干净的。
 * 2. 中途断了：流断了、到了输出上限，Claude Code 自己往对话里补一条 isSynthetic 的用户消息
 *    （「Your response above was cut off mid-stream. Resume directly…」「Output token limit hit. Resume directly…」），模型再答一轮。
 *    补的那句不给；两轮照顺序接上，中间不加空行（接着写的是从断的地方往下写）；接着写的那一轮又从头写起
 *    （开头和断掉那一轮的开头一样）时 final() 只留新的那一轮。断掉的那一轮已经给出去了：界面在一问答完时换成 final() 的字。
 */

import { CTRL_TAG, partialHeadTag, stripHeadTags, stripModelTags } from './shared/model-tags'

/** stream-json 里这里用得到的几样 */
export interface ClaudeTextLine {
  type?: string
  isSynthetic?: boolean
  isReplay?: boolean
  event?: { type?: string; delta?: { type?: string; text?: string }; content_block?: { type?: string } }
}

/** 一问第一条消息开头先扣着的字最多这么多：漏出来的那一小段都在 50 字以内，正经的开头超过它就照常往外给 */
export const HOLD = 200
/** 接着写的那一轮和断掉那一轮开头这么多个字一样：算从头又写了一遍 */
const SAME_START = 6

/** 档位标记的名字：thinking_mode、reasoning_effort、max_thinking_length 一类（shared/model-tags.ts，界面去存下的字用同一个） */
const CTRL = CTRL_TAG
/** 漏出来的开头：几个乱码字（也可能是汉字）、一对档位标记（<thinking_mode>…</thinking_mode>、<reasoning_effort>…），或者孤零零的标点 */
const LEAK = new RegExp(`^\\s*(?:[^\\s<]{0,4}<(${CTRL})>[^<]{0,60}<\\/\\1>\\s*)?[：:，,；;、]*\\s*`, 'u')
/** 还看不出是不是漏出来的开头（可能是乱码字、标记的前半截）：乱码字是汉字的只等两个（录到的乱码都是一两个字），中文回答不多等 */
const MAYBE_LEAK = /^\s*(?:[^\s<\p{Script=Han}]{0,4}|[^\s<]{0,2})(?:<[a-z_]{0,40}(?:>[^<]{0,60}(?:<(?:\/[a-z_]{0,40}>?)?)?)?)?$/u
/** 夹在正文中间的一对档位标记 */
const LEAK_TAG = new RegExp(`<(${CTRL})>[^<]{0,60}</\\1>`, 'g')
/** 末尾可能是还没写完的标记：一个「<」加半截名字，或者整个开头标记加内容、半截结尾标记 */
const PART_TAG = new RegExp(`<(?:/?[a-z_]{0,40}|${CTRL}>[^<]{0,60}(?:<(?:/[a-z_]{0,40}>?)?)?)$`)

/** 字里有没有漏出来的档位标记（翻译照它拒收：tr 那头 trFix.ts） */
export const hasLeak = (s: string): boolean => new RegExp(LEAK_TAG.source).test(s)

/**
 * 正文开头漏出来的那一段去掉。以前还去掉「先写一句英文、空一行再写中文」的开头（「Text only, explain abstract's last sentences.」，task-615my），
 * 那是模型把思考写成了正文，根子在 Claude Code 第一问的请求以它自己的 system 消息结尾（claude-prime.ts 垫一句以后不再出现，task-42rth）；
 * 那条按样子认的规则会把正经以英文一句开头的回答（「Note: …」）删掉，2026-12-14 拿掉
 */
export const cleanHead = (s: string): string => s.replace(LEAK, '').replace(/^(?:\s|<br\s*\/?>)+$/i, '')

export class ClaudeText {
  /** 给出去的字（界面上显示的） */
  shown = ''
  /** Claude Code 补过几次「接着写」 */
  cuts = 0
  /** 扔掉过几段漏出来的开头 */
  dropped = 0
  /** 正文中间去掉过几对档位标记 */
  leaks = 0
  /** 开头去掉的包裹标签（answer 一类）：它的闭标签不给 */
  private wrap: string | null = null
  /** 末尾扣着的半截标记（还看不出是不是） */
  private tail = ''
  /** 扣着的字；null 是没在扣 */
  private held: string | null = null
  /** 扣着的那一块前面要接的空行 */
  private heldSep = ''
  /** 想完以后扣着的：看得出不是漏出来的开头就放 */
  private probe = false
  /** 这一问的第几条消息 */
  private messages = 0
  /** 这条消息出过想的块；这一问出过正文的块 */
  private thought = false
  private text0 = false
  /** 下一块字是接着断掉的那一轮写的：前面不加空行 */
  private joinNext = false
  /** 这条消息的字从 shown 的哪里开始；断掉那一轮、接着写那一轮从哪里开始 */
  private msgStart = 0
  private cutStart = -1
  private contStart = -1

  constructor(private emit: (delta: string) => void = () => undefined) {}

  line(m: ClaudeTextLine): void {
    if (m.type === 'user' && m.isSynthetic && !m.isReplay) return this.synthetic()
    if (m.type !== 'stream_event' || !m.event) return
    const ev = m.event
    if (ev.type === 'message_start') {
      this.flush()
      this.messages++
      this.thought = false
      this.msgStart = this.shown.length
      if (this.joinNext) this.contStart = this.shown.length
      return
    }
    if (ev.type === 'content_block_start') {
      const kind = ev.content_block?.type
      if (kind === 'thinking' || kind === 'redacted_thinking') {
        // 先出的那一小段字后面跟着想的块：是漏出来的标记，不是回答
        if (this.held !== null) {
          this.held = null
          this.dropped++
        }
        this.thought = true
      } else this.flush()
      if (kind === 'text') {
        const sep = this.shown && !this.joinNext ? '\n\n' : ''
        this.joinNext = false
        if (this.messages === 1 && !this.text0) {
          this.text0 = true
          this.held = ''
          this.heldSep = sep
          this.probe = this.thought
        } else if (sep) this.put(sep)
      }
      return
    }
    if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
      if (this.held === null) return this.put(ev.delta.text)
      this.held += ev.delta.text
      if (this.held.length > HOLD || (this.probe && !MAYBE_LEAK.test(this.held) && !partialHeadTag(this.held))) this.release()
      return
    }
    if (ev.type === 'message_stop') this.flush()
  }

  /** 一问答完：整段的字（接着写的那一轮从头又写了一遍时只留它） */
  final(): string {
    this.flush()
    return stripModelTags(this.whole())
  }

  private whole(): string {
    if (this.cutStart < 0 || this.contStart < 0) return this.shown
    const cut = this.shown.slice(this.cutStart, this.contStart).trim()
    const cont = this.shown.slice(this.contStart).trimStart()
    const k = Math.min(SAME_START, cut.length)
    if (k >= 2 && cont.startsWith(cut.slice(0, k))) return this.shown.slice(0, this.cutStart) + cont
    return this.shown
  }

  private synthetic() {
    this.flush()
    this.cuts++
    this.cutStart = this.msgStart
    this.contStart = -1
    this.joinNext = true
  }

  /** 开头扣着的放出去（去掉漏出来的那一段） */
  private release() {
    if (this.held === null) return
    const head = stripHeadTags(cleanHead(this.held))
    if (head.wrap) this.wrap = head.wrap
    const body = head.text
    const s = body ? this.heldSep + body : ''
    this.held = null
    this.probe = false
    if (s) this.put(s)
  }

  /** 一块、一条消息写完了：开头扣着的放出去；末尾扣着的半截不是标记，照原样给 */
  private flush() {
    this.release()
    const rest = this.tail
    this.tail = ''
    if (rest) this.give(rest)
  }

  /** 给出去之前去掉中间的标记；末尾的半截先扣着 */
  private put(d: string) {
    let s = (this.tail + d).replace(LEAK_TAG, () => (this.leaks++, ''))
    if (this.wrap) s = s.split(`</${this.wrap}>`).map((x, i, all) => (i < all.length - 1 ? x.replace(/[ \t]*\n?$/, '') : x)).join('')
    this.tail = ''
    const m = PART_TAG.exec(s)
    if (m) {
      this.tail = s.slice(m.index)
      s = s.slice(0, m.index)
    }
    if (s) this.give(s)
  }

  private give(s: string) {
    this.shown += s
    this.emit(s)
  }
}
