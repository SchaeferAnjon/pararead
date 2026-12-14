/**
 * react-markdown（micromark）认加粗、斜体、删除线时用中文友好的开关（task-87ztb）：「**下一步：**读」「**一半。**基础」「~~删掉。~~后面」照样画出来。
 *
 * micromark 自带的 attention（* 和 _）、remark-gfm 的删除线（~）照 CommonMark 判断一串记号能不能开、能不能关，
 * 结束的记号前面是标点、后面紧跟汉字就关不上。这里各套一层：记号照自带的认，认完把开、关换成 @cn/format 的 emphasisFlags
 * （全家族同一份规则），配对、拆成加粗斜体还是自带的那段。
 * micromark 自己多认的一条照留：* 和 _ 挨着别的行内记号（GFM 删除线的 ~）也能开、能关。
 */
import { emphasisFlags, type EmphasisMarker } from '@cn/format'
import { attention } from 'micromark-core-commonmark'
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough'
import type { Code, Construct, Effects, Extension, Point, Token, TokenizeContext, Tokenizer } from 'micromark-util-types'

const STAR = 42
const UNDERSCORE = 95
const TILDE = 126

/** 记号前面最多 4 个 UTF-16 码元（够认四字节字加选择符）；换行、Tab 算空白 */
function preceding(ctx: TokenizeContext, at: Point): string {
  const prev = ctx.previous
  if (prev === null || prev < 0) return ''
  if (at._bufferIndex >= 1) return ctx.sliceSerialize({ start: { ...at, _bufferIndex: Math.max(0, at._bufferIndex - 4) }, end: at })
  return String.fromCharCode(prev)
}

/** 自带的认法套一层：seq 是它记号那一串的名字，认完照 emphasisFlags 改开、关 */
function cjk(base: Construct, seq: string): Construct {
  const tokenize: Tokenizer = function (this: TokenizeContext, effects, ok, nok) {
    const ctx = this
    const pre = preceding(ctx, ctx.now())
    const prev = ctx.previous
    const markers = ctx.parser.constructs.attentionMarkers?.null ?? []
    let marker: Code = null
    let token: Token | undefined
    const fx: Effects = {
      ...effects,
      exit(type) {
        const t = effects.exit(type)
        if (type === seq) token = t
        return t
      },
    }
    const after = (code: Code) => {
      const now = ctx.now()
      const post = code === null || code < 0 ? '' : ctx.sliceSerialize({ start: now, end: { ...now, _bufferIndex: now._bufferIndex + 2 } })
      const m: EmphasisMarker = marker === STAR ? '*' : marker === TILDE ? '~' : '_'
      const f = emphasisFlags(pre, post, m)
      // micromark 多认的一条只对 * 和 _（attention 自带的那段才有）
      const extra = m !== '~'
      token!._open = f.open || (extra && code !== null && code !== STAR && code !== UNDERSCORE && markers.includes(code))
      token!._close = f.close || (extra && prev !== null && prev !== STAR && prev !== UNDERSCORE && markers.includes(prev))
      return ok(code)
    }
    const start = base.tokenize.call(ctx, fx, after, nok)
    return (code) => {
      marker = code
      return start(code)
    }
  }
  // 同一个 resolveAll：和自带的那个只跑一次
  return { name: base.name, tokenize, resolveAll: base.resolveAll }
}

const cjkAttention = cjk(attention, 'attentionSequence')
const cjkStrike = cjk((gfmStrikethrough().text as Record<number, Construct>)[TILDE]!, 'strikethroughSequenceTemporary')

export const cjkEmphasisExtension: Extension = { text: { [STAR]: cjkAttention, [UNDERSCORE]: cjkAttention, [TILDE]: cjkStrike } }

/** remark 插件：把上面的扩展交给 micromark（放在 remark-gfm 后面，先试这里的） */
export function remarkCjkEmphasis(this: { data(): { micromarkExtensions?: Extension[] } }): void {
  const data = this.data()
  ;(data.micromarkExtensions ??= []).push(cjkEmphasisExtension)
}
