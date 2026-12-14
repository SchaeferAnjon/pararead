// 保版面翻译：BabelDOC 发来的翻译请求在转给翻译服务前后修两种它自己排不好的段（2026-12-13，task-dm9wj）。
// 只改请求里的字和回来的译文，不改 BabelDOC 的代码（它是单独的 AGPL 程序，这里只经本机端口跟它打交道）。
// - 作者行：一串人名（逗号、and 隔开，可带「Member, IEEE」），回原样，不送去翻。BabelDOC 0.8 起译文和原文一样时整段保留原文的字和位置，
//   作者名之间的空格、ORCID 小图标都不动（以前译文里 and 换成「和」，整行用别的字体重排，空格没了、ORCID 图标压在字上）。
// - 首字下沉：IEEE 模板正文第一个词是一个大写字母加小型大写的后半截（D + ESPITE），BabelDOC 把大字母当一种样式、后半截当公式占位符，
//   译文第一个字照大字号排、后半截英文留着，还和上面的小节标题叠在一起（BabelDOC 自己说暂不支持首字放大，issue #334）。
//   这里从原文 PDF 的字里找回整个词，换成普通的字再送去翻：译文整段照正文字号排，不再有残留的英文。
// - 一行被切成几截、切口在词中间（「Index Terms—Emotion and personal」「ity recognition, … anal」「ysis, commercial sensors」）：
//   BabelDOC 的版面框只盖住这一行的一部分时，框外的字各成一段（fallback_line），每截单独翻，模型猜半个词，译文重复、意思错。
//   这里把这几截连成一段送去翻一次，译文按每截原文的长短在标点处分回去，每截照旧排在 BabelDOC 原来的位置（空译文它会留原文，所以每截都要有字）。
// 两种 BabelDOC 的请求都认：一批（JSON 数组，id / input / layout_label）和单段（「Now translate the following text:」后面一段）。

import { hasLeak } from '@cn/ai-engines'

export const BATCH_HEAD = '## Here is the input:'
export const SINGLE_HEAD = 'Now translate the following text:'

/** 去掉 BabelDOC 的样式标记和占位符，剩下读得到的字 */
export function plainText(s: string): string {
  return s
    .replace(/<\/?style[^>]*>/g, '')
    .replace(/\{v\d+\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// 人名里常见的小写连接词（van der、de la、bin…）
const PARTICLES = new Set(['de', 'da', 'di', 'du', 'del', 'della', 'der', 'den', 'van', 'von', 'la', 'le', 'dos', 'das', 'bin', 'binti', 'al', 'el', 'y', 'zu', 'ten', 'ter'])
// 论文里两三个大写开头的词连在一起、又不是人名的（小节标题、表头）：出现这些词就不当人名
const NOT_NAMES = new Set(
  'abstract introduction conclusion conclusions discussion results result method methods related work data set dataset experiments experiment evaluation analysis appendix references acknowledgment acknowledgments acknowledgement background overview model models table figure section chapter index terms keywords future the of for with from in on to by an a is are our we this that'.split(' ')
)
// 作者行里跟在名字后面的头衔（「Senior Member, IEEE」），去掉再看
const TITLES = /\b(?:(?:Life|Senior|Student|Graduate Student|Associate)\s+)?(?:Member|Fellow)(?:,?\s*(?:IEEE|ACM))?\b|\bIEEE\b|\bACM\b/g

/** 一个人名：1 到 5 段，每段大写开头（可带缩写点、连字符、撇号），或者连接词；被 ORCID 图标、带重音的字母切出来的单个小写字母也算 */
function nameish(chunk: string): boolean {
  const words = chunk.split(' ').filter(Boolean)
  if (!words.length) return true
  if (words.length > 6) return false
  return words.every((w) => {
    if (NOT_NAMES.has(w.toLowerCase())) return false
    if (PARTICLES.has(w)) return true
    if (/^[a-z]$/.test(w)) return true
    return /^\p{Lu}[\p{L}'’.\-]*$/u.test(w) || /^(?:\p{Lu}\.)+$/u.test(w)
  })
}

/** 比人名用：只留字母、小写（PDF 里的字和 BabelDOC 发来的空格、重音切法不一样） */
const letters = (s: string): string => s.toLowerCase().replace(/[^\p{L}]/gu, '')

/**
 * 这一段是不是作者行：只有人名，人名之间是逗号、and、&（可带「Senior Member, IEEE」这类头衔），而且这些名字都在论文第一页摘要前面（front）。
 * 至少两个人名；只有一个（BabelDOC 把作者行在 ORCID 图标处切开时的头一截）要 BabelDOC 标它是单独一行（fallback_line）。
 * 小节标题（layout_label 是 title）不算；不知道第一页摘要前面写了什么（front 空）不认。
 */
export function isNameList(input: string, label: string | undefined, front: string): boolean {
  if (label === 'title' || !front) return false
  const text = plainText(input).replace(TITLES, ',')
  if (!text || /\d|[.;:!?]\s|[()\[\]{}@/=+*]/.test(text.replace(/\b\p{Lu}\./gu, 'X'))) return false
  if (text.length > 400) return false
  const chunks = text
    .split(/,|\band\b|&/)
    .map((c) => c.trim())
    .filter(Boolean)
  if (!chunks.length || !chunks.every(nameish)) return false
  const real = chunks.filter((c) => c.split(' ').filter((w) => /^\p{Lu}/u.test(w)).length >= 2)
  const head = letters(front)
  if (!real.every((c) => head.includes(letters(c)))) return false
  if (real.length >= 2) return true
  return real.length === 1 && chunks.length === 1 && label === 'fallback_line'
}

/** 论文第一页摘要以前的字（作者行在这里面）：找不到「Abstract」取前 1200 个字 */
export function frontMatter(page1: string): string {
  const at = page1.search(/\bA\s?bstract\b|\bA\s?BSTRACT\b/)
  return page1.slice(0, at > 0 ? at : 1200)
}

/** 首字下沉的开头：大字母一个样式，后半截是占位符（或另一个样式里全大写的字），后面接正文 */
const DROP_CAP = /^((?:\{v\d+\})*)<style id='(\d+)'>(\p{Lu})<\/style>(?:\{v\d+\}|<style id='\d+'>(\p{Lu}{2,})<\/style>)\s*/u

/**
 * 从原文 PDF 的字里找回首字下沉的那个词：拿紧跟在后面的几个词去原文里找，前面挨着的就是它（「P SYCHOPHYSIOLOGY is a branch」）。
 * 找不到回 null。
 */
export function dropCapWord(cap: string, rest: string, tail: string | undefined, source: string): string | null {
  if (tail) return cap + tail
  // 只拿第一个占位符、样式标记以前的词：占位符在原文里是引用号「[1]」这类，对不上
  const words = rest.split(/\{v\d+\}|<\/?style/)[0].trim().split(/\s+/).filter(Boolean).slice(0, 6)
  if (words.length < 3) return null
  const flat = source.replace(/-\s*\n\s*/g, '').replace(/\s+/g, ' ')
  const at = flat.indexOf(words.join(' '))
  if (at < 0) return null
  const before = flat.slice(Math.max(0, at - 80), at).trim().split(' ')
  const last = before[before.length - 1] ?? ''
  const prev = before[before.length - 2] ?? ''
  if (prev === cap && /^\p{Lu}{2,}[,;:]?$/u.test(last)) return cap + last
  if (last.startsWith(cap) && /^\p{Lu}{2,}[,;:]?$/u.test(last)) return last
  return null
}

/** 小型大写的词照正文写法：首字母大写，其余小写（ESPITE → Despite） */
function sentenceCase(word: string): string {
  return word.charAt(0) + word.slice(1).toLowerCase()
}

/** 首字下沉的段换成普通的开头；不是首字下沉、或者原文里找不回那个词，回 null */
export function plainDropCap(input: string, source: string): string | null {
  const m = DROP_CAP.exec(input)
  if (!m) return null
  const rest = input.slice(m[0].length)
  const word = dropCapWord(m[3], rest, m[4], source)
  if (!word) return null
  return `${m[1]}${sentenceCase(word)} ${rest}`
}

interface BatchItem {
  id: number
  input: string
  layout_label?: string
}

/** 一个请求要怎么改 */
export interface TrFix {
  /** 改过的最后一条消息（没改是 null） */
  content: string | null
  /** 不用送去翻、直接回给 BabelDOC 的译文（这一请求里全是作者行时） */
  reply: string | null
  /** 一批里这些 id 的段没送去翻，译文用原文，回来时拼回去 */
  keep: Map<number, string>
  /** 连成一段送去翻的几截：头一截的 id → 每一截的 id 和原文字数（回来的译文按这个分回去） */
  joined: Map<number, Piece[]>
}

interface Piece {
  id: number
  len: number
}

/** 原文压掉空白的字，和每个字在原文里的位置（认切口用） */
function compact(source: string): { flat: string; at: number[] } {
  const at: number[] = []
  let flat = ''
  for (let i = 0; i < source.length; i++) {
    if (/\s/.test(source[i])) continue
    flat += source[i]
    at.push(i)
  }
  return { flat, at }
}

/**
 * 两截之间的切口在一个词中间：前一截以字母结尾、后一截以字母开头，原文里这两边的字紧挨着（中间没有空白）。
 * 一段接一段（小节标题后面接正文、前一栏末尾接下一栏）的切口在原文里隔着空格或换行，不算。
 */
function midWord(prev: string, next: string, src: { text: string; flat: string; at: number[] }): boolean {
  prev = unhyphen(prev, next)
  if (!/\p{L}$/u.test(prev) || !/^\p{L}/u.test(next)) return false
  const a = prev.replace(/\s+/g, '').slice(-12)
  const b = next.replace(/\s+/g, '').slice(0, 12)
  for (let k = src.flat.indexOf(a + b); k >= 0; k = src.flat.indexOf(a + b, k + 1)) {
    const j = k + a.length
    if (src.at[j] === src.at[j - 1] + 1) return true
  }
  return false
}

/**
 * 行尾断词（2026-12-14 用户那篇表 3 的「deriva-」「tive, mean differential…」，task-c3zc8）：前一截以字母加连字符结尾、后一截以小写字母开头，
 * 去掉连字符再比（原文 norm 里断词的连字符和换行已经去掉），连起来时也去掉。不然后一截单独翻，译文里留着「tive,」
 */
const unhyphen = (prev: string, next: string): string => (/\p{L}-$/u.test(prev) && /^\p{Ll}/u.test(next) ? prev.slice(0, -1) : prev)

/** 能连的几截：都是纯文字（样式标记、占位符的编号每截各算各的，连起来对不上），连起来不超过一行多 */
const joinable = (it: BatchItem): boolean => typeof it?.input === 'string' && !/<\/?style|\{v\d+\}/.test(it.input)

/** 一批里相邻、切口在词中间的几截连成一段（改 send 里的头一截、去掉后面几截），记下怎么分回去 */
function joinCut(send: BatchItem[], source: string): Map<number, Piece[]> {
  const joined = new Map<number, Piece[]>()
  if (!source) return joined
  const norm = source.replace(/-\s*\n\s*/g, '')
  const src = { text: norm, ...compact(norm) }
  for (let i = 0; i < send.length; i++) {
    let j = i
    while (j + 1 < send.length && joinable(send[j]) && joinable(send[j + 1]) && midWord(send[j].input.trim(), send[j + 1].input.trim(), src)) j++
    if (j === i) continue
    const run = send.slice(i, j + 1)
    const text = run.map((it, k) => (k < run.length - 1 ? unhyphen(it.input.trim(), run[k + 1].input.trim()) : it.input.trim())).join('')
    if (text.length > 600) continue
    joined.set(run[0].id, run.map((it) => ({ id: it.id, len: it.input.trim().length })))
    send.splice(i, run.length, { ...run[0], input: text })
  }
  return joined
}

/**
 * 一段译文按每截原文的长短分成几截：切点都落在标点或空格后面，在这个前提下离原文的比例最近；标点不够时才切在别处，
 * 但不切在英文词、数字中间。每截至少一个字（BabelDOC 收到空译文会把那截留成原文）。
 */
export function splitBack(text: string, lens: number[]): string[] {
  const n = lens.length
  const chars = [...text]
  const L = chars.length
  // 译文比截数还短（极少见）：都给头一截，后面几截空着，BabelDOC 会把它们一截一截再问
  if (L < n) return [text, ...Array<string>(n - 1).fill('')]
  const total = lens.reduce((a, b) => a + b, 0) || 1
  const soft = (p: number): boolean => /[、，,；;：:。.！!？?）)\s]/.test(chars[p - 1])
  const inWord = (p: number): boolean => /[\p{Script=Latin}\d]/u.test(chars[p - 1]) && /[\p{Script=Latin}\d]/u.test(chars[p])
  const price = (p: number): number => (soft(p) ? 0 : inWord(p) ? 1e6 : 1e3)
  const want: number[] = []
  for (let k = 0, acc = 0; k < n - 1; k++) want.push((L * (acc += lens[k])) / total)
  // cost[k][p]：第 k 个切点落在 p（前面的切点都已挑好）时最少花多少；from 记着上一个切点
  const cost: number[][] = []
  const from: number[][] = []
  for (let k = 0; k < n - 1; k++) {
    cost.push(Array<number>(L).fill(Infinity))
    from.push(Array<number>(L).fill(-1))
    for (let p = k + 1; p <= L - (n - 1 - k); p++) {
      const own = price(p) + Math.abs(p - want[k])
      if (k === 0) cost[k][p] = own
      else
        for (let q = k; q < p; q++)
          if (cost[k - 1][q] + own < cost[k][p]) {
            cost[k][p] = cost[k - 1][q] + own
            from[k][p] = q
          }
    }
  }
  const cuts: number[] = []
  let p = cost[n - 2].indexOf(Math.min(...cost[n - 2]))
  for (let k = n - 2; k >= 0; k--) {
    cuts.unshift(p)
    p = from[k][p]
  }
  return [0, ...cuts].map((c, k) => chars.slice(c, cuts[k] ?? L).join(''))
}

/** 看 BabelDOC 发来的最后一条消息，修作者行和首字下沉。source 是这批页原文的字（找首字下沉的词用），front 是论文第一页摘要以前的字（认作者行用） */
export function fixRequest(content: string, source = '', front = ''): TrFix {
  const keep = new Map<number, string>()
  const none: TrFix = { content: null, reply: null, keep, joined: new Map() }
  const b = content.indexOf(BATCH_HEAD)
  if (b >= 0) {
    let items: BatchItem[]
    try {
      items = JSON.parse(content.slice(b + BATCH_HEAD.length)) as BatchItem[]
    } catch {
      return none
    }
    if (!Array.isArray(items)) return none
    let changed = false
    const send: BatchItem[] = []
    for (const it of items) {
      if (typeof it?.input === 'string' && isNameList(it.input, it.layout_label, front)) {
        keep.set(it.id, it.input)
        changed = true
        continue
      }
      const plain = typeof it?.input === 'string' ? plainDropCap(it.input, source) : null
      if (plain) {
        it.input = plain
        changed = true
      }
      send.push(it)
    }
    if (!send.length) return { content: null, reply: JSON.stringify(items.map((it) => ({ id: it.id, output: it.input }))), keep, joined: new Map() }
    const joined = joinCut(send, source)
    if (joined.size) changed = true
    return { content: changed ? `${content.slice(0, b + BATCH_HEAD.length)}\n\n${JSON.stringify(send, null, 2)}` : null, reply: null, keep, joined }
  }
  const s = content.lastIndexOf(SINGLE_HEAD)
  if (s < 0) return none
  const text = content.slice(s + SINGLE_HEAD.length).replace(/^\s+/, '')
  // 单段请求不带 layout_label：作者行至少两个人名才认
  if (isNameList(text, 'plain text', front)) return { ...none, reply: text }
  const plain = plainDropCap(text, source)
  return plain ? { ...none, content: `${content.slice(0, s + SINGLE_HEAD.length)}\n\n${plain}` } : none
}

/**
 * 翻译服务回来的一批译文里，把没送去翻的作者行按原文拼回去、连成一段翻的几截分回去（按 id 排；
 * 译文的 JSON 读不出来就原样回，交给 BabelDOC 自己处理：缺的那几截它会一截一截再问）
 */
export function fixReply(reply: string, keep: Map<number, string>, joined: Map<number, Piece[]> = new Map()): string {
  if (!keep.size && !joined.size) return reply
  const m = /\[[\s\S]*\]/.exec(reply)
  if (!m) return reply
  try {
    const out = JSON.parse(m[0]) as { id: number; output: string }[]
    if (!Array.isArray(out)) return reply
    const split = out.flatMap((o) => {
      const run = joined.get(o?.id)
      if (!run || typeof o.output !== 'string') return [o]
      const parts = splitBack(o.output, run.map((p) => p.len))
      return run.map((p, k) => ({ id: p.id, output: parts[k] }))
    })
    const all = [...split.filter((o) => !keep.has(o.id)), ...[...keep].map(([id, output]) => ({ id, output }))]
    return JSON.stringify(all.sort((a, b) => a.id - b.id))
  } catch {
    return reply
  }
}

// ---- 回来的是不是译文（2026-12-13，调度补的 bug）：本机 Claude Code（Haiku）碰到过把自己的话「Wait, that's not right…」当译文交回，
// 译文页上就印着这段英文。这里查出来按「不是译文」（garbled）重试一次，还不对这个请求就失败，BabelDOC 那段留原文，不印模型的话。

// 模型在说自己的话：原文里没有、译文里有才算
const META = /(^|\n|[.!?。！？]\s*)\s*(wait\b|let me\b|let's\b|here is\b|here's\b|here are\b|sure[,!]|okay[,.]|i will\b|i'll\b|i need to\b|i apologi[sz]e|i misunderstood|actually,|note:|translation:)|that's not right|the user's message|以下是译文|译文如下|翻译如下/i
const CJK = /[぀-ヿ㐀-鿿가-힯]/

/** 一段译文像不像模型自己的话、或者没翻（cjk：目标语言是中文、日文、韩文）。是的话回原因，不是回 null */
export function notTranslation(input: string, output: string, cjk: boolean): string | null {
  // 模型的档位标记漏进了译文（「却<thinking_mode>auto</thinking_mode>」，2026-12-14 task-c3zc8）：哪一家翻的都不收
  if (hasLeak(output) && !hasLeak(input)) return 'reply is not a translation (model tag leaked into the text)'
  const m = META.exec(output)
  if (m && !input.toLowerCase().includes((m[2] ?? m[0]).trim().toLowerCase())) return `reply is not a translation (model wrote "${m[0].trim().slice(0, 40)}")`
  if (!cjk || CJK.test(output)) return null
  // 原样回来的（参考文献、代码、网址、作者行）不算；整段英文、又和原文不一样的才算
  const words = plainText(output).split(' ').filter((w) => /\p{L}{2,}/u.test(w))
  if (words.length < 4 || letters(output) === letters(input)) return null
  return 'reply is not a translation (English text that differs from the source)'
}

/** 看一个请求回来的译文：一批的逐段比（读不出 JSON 的不管，交给 BabelDOC），单段的整段比 */
export function badReply(content: string, reply: string, cjk: boolean): string | null {
  const b = content.indexOf(BATCH_HEAD)
  if (b >= 0) {
    let items: BatchItem[]
    let out: { id: number; output: string }[]
    try {
      items = JSON.parse(content.slice(b + BATCH_HEAD.length)) as BatchItem[]
      out = JSON.parse(/\[[\s\S]*\]/.exec(reply)?.[0] ?? '') as { id: number; output: string }[]
    } catch {
      return null
    }
    if (!Array.isArray(items) || !Array.isArray(out)) return null
    const input = new Map(items.map((it) => [it.id, it.input]))
    for (const o of out) {
      const src = input.get(o?.id)
      const why = typeof src === 'string' && typeof o.output === 'string' ? notTranslation(src, o.output, cjk) : null
      if (why) return why
    }
    return null
  }
  const s = content.lastIndexOf(SINGLE_HEAD)
  if (s < 0) return null
  return notTranslation(content.slice(s + SINGLE_HEAD.length).trim(), reply, cjk)
}
