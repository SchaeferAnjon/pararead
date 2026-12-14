// 翻译时按句编号（2026-12-14 用户在 demo「PR译文按句标划线」里选了「翻译时就按句编号」，task-tbr46）：
// BabelDOC 交来一段英文，转发站（trProxy.ts）在每句前加编号 ⟦1⟧ ⟦2⟧…，要求译文保留编号；收回来去掉编号再交给 BabelDOC，
// 同时按编号记下每句英文对哪几句中文（shared/sentAlign.ts 的 numberedGroups），翻好的页存进 pairs.json 的 g。
// 编号用 ⟦ ⟧（数学里的白方括号）：论文正文、BabelDOC 的记号（{v1}、<style>）、引用号（[12]）、编号列表（(1)、1)）都不用它，
// 去的时候只认它，不会误删正文；原文里本来就有 ⟦ ⟧ 的段不加编号。
// 一个编号都不许印到译文页上：交给 BabelDOC 的字里 ⟦ ⟧ 一律去掉（连同残缺的半个）；编号变了样（【1】、[1]、(1)…比原文多出来）
// 时这个请求不加编号再翻一次。编号缺、重、乱序、并得分不清时这段不记对应，照按句长对齐。
import { BATCH_HEAD, SINGLE_HEAD } from './trFix'
import { cleanMap, cleanTr, enStarts, numberedGroups, type NumberedPara } from '../shared/sentAlign'

/**
 * 加在翻译请求前面的说明（system）。只说编号怎么留，不提段落：和 BabelDOC 自己的「段数不变、不合并不拆分段落、记号不动」不冲突。
 * 写短：2026-12-14 拿用户论文的请求重放过，长的一版（逐条说不许改号、并句时怎么放）模型更常先想一阵再答，慢一倍；短的编号一样一个不丢
 */
export const SENT_RULE = 'Sentence markers: each source sentence starts with a marker such as ⟦1⟧ or ⟦2⟧. Keep every marker unchanged, in the same order, at the start of the translation of its sentence.'

const mark = (k: number): string => `⟦${k}⟧`

/** 一段英文每句前加编号，n 是句数；只有一句的不加（n 是 1），空的、原文里本来就有 ⟦ ⟧ 的不管（null） */
export function numberPara(raw: string): { text: string; n: number } | null {
  if (/[⟦⟧]/.test(raw)) return null
  const { clean, at } = cleanMap(raw)
  const starts = enStarts(clean)
  if (!starts.length) return null
  if (starts.length === 1) return { text: raw, n: 1 }
  let text = ''
  let k = 0
  starts.forEach((c, i) => {
    // 第一句的编号放在最前面（样式标签、占位符前面），别的放在这句第一个字前面
    const pos = i === 0 ? 0 : at[c]
    text += raw.slice(k, pos) + mark(i + 1)
    k = pos
  })
  return { text: text + raw.slice(k), n: starts.length }
}

// 编号和残缺的编号：⟦3⟧、⟦ 3 ⟧、⟦３⟧、⟦三⟧、⟦iv⟧，丢了一边的 ⟦3、3⟧，单个的 ⟦、⟧（括号里只认编号样的字，不吞正文）
const ANY_MARK = /[ \t]*(?:⟦\s*[0-9０-９零一二三四五六七八九十百ivxIVX]{0,4}\s*⟧|⟦\s*[0-9０-９]{0,3}|[0-9０-９]{0,3}\s*⟧)[ \t]*/g
// 中文、日文、韩文和全角标点：编号两边是这些时去掉编号不留空格
const CJK = /[　-〿぀-ヿ㐀-鿿가-힯＀-￯]/

/** 去掉所有编号（连同残缺的）：两边原来有空格、又都不是中文时留一个空格（西文译文「end. ⟦2⟧Next」→「end. Next」） */
export function stripMarks(s: string): string {
  return s.replace(ANY_MARK, (m: string, off: number, all: string) => {
    const prev = all[off - 1]
    const next = all[off + m.length]
    const spaced = /^[ \t]|[ \t]$/.test(m)
    return spaced && prev && next && !/\s/.test(prev) && !/\s/.test(next) && !CJK.test(prev) && !CJK.test(next) ? ' ' : ''
  })
}

const CANON = /⟦\s*([0-9０-９]{1,3})\s*⟧/g

/**
 * 读一段带编号的译文：text 是去掉编号的译文（交给 BabelDOC 的）；segs 是按编号切开的几截（第 k 截是第 k 句的译文，带着 BabelDOC 的记号），
 * 编号不是正好 1 到 n 各一次、按顺序（缺号、重号、乱序、残缺）时是 null。第一个编号前面的字算进第一截。
 */
export function readPara(out: string, n: number): { text: string; segs: string[] | null } {
  const text = stripMarks(out)
  if (n === 1) return { text, segs: /[⟦⟧]/.test(out) ? null : [out] }
  const marks = [...out.matchAll(CANON)]
  const brackets = (out.match(/[⟦⟧]/g) ?? []).length
  const nums = marks.map((m) => Number(m[1].normalize('NFKC')))
  if (brackets !== 2 * n || nums.length !== n || nums.some((v, i) => v !== i + 1)) return { text, segs: null }
  const segs = marks.map((m, i) => out.slice(m.index + m[0].length, marks[i + 1]?.index ?? out.length))
  segs[0] = out.slice(0, marks[0].index) + segs[0]
  return { text, segs }
}

// 编号变了样漏进译文：方括号、圆括号、尖括号、花括号、【】〖〗〔〕«» 里只有一个数字（全角先换半角）
const LOOKALIKE = /[[【〖〔(<{«]\s*(\d{1,3})\s*[\]】〗〕)>}»]/g
const lookalikes = (s: string, n: number): number => [...s.normalize('NFKC').matchAll(LOOKALIKE)].filter((m) => Number(m[1]) >= 1 && Number(m[1]) <= n).length

/** 去掉编号的译文里，像编号的（括号里一个 1 到 n 的数）比原文多：编号多半变了样印进了译文 */
export function leaked(input: string, text: string, n: number): boolean {
  return n > 1 && lookalikes(text, n) > lookalikes(input, n)
}

interface Item {
  id: number
  input: string
  layout_label?: string
}

/** 这个请求加了编号的样子：每段（一批里按 id，单段是 -1）的英文原样（cleanTr 过，存对应时和段落记录对上用）、句数、加编号前的字 */
export interface NumberedReq {
  /** 加好编号的最后一条消息 */
  content: string
  /** 有没有哪段真加了编号（都是一句的段不加，也不用加说明） */
  marked: boolean
  paras: Map<number, { en: string; n: number; input: string }>
}

/**
 * 给 BabelDOC 的翻译请求加编号。content 是要送去翻的最后一条消息（作者行、首字下沉修过的，trFix.ts），
 * original 是 BabelDOC 发来的原样（段落记录里的英文是这个，对应按它记）。认不出的请求（不是翻译、读不出 JSON）回 null，照原样转。
 */
export function numberRequest(content: string, original: string): NumberedReq | null {
  const paras: NumberedReq['paras'] = new Map()
  let marked = false
  const b = content.indexOf(BATCH_HEAD)
  if (b >= 0) {
    let items: Item[]
    let orig: Item[]
    try {
      items = JSON.parse(content.slice(b + BATCH_HEAD.length)) as Item[]
      const ob = original.indexOf(BATCH_HEAD)
      orig = ob >= 0 ? (JSON.parse(original.slice(ob + BATCH_HEAD.length)) as Item[]) : []
    } catch {
      return null
    }
    if (!Array.isArray(items) || !Array.isArray(orig)) return null
    for (const it of items) {
      if (typeof it?.input !== 'string' || typeof it.id !== 'number' || paras.has(it.id)) continue
      const num = numberPara(it.input)
      if (!num) continue
      const src = orig.find((o) => o?.id === it.id)?.input
      paras.set(it.id, { en: cleanTr(typeof src === 'string' ? src : it.input), n: num.n, input: it.input })
      if (num.n > 1) (it.input = num.text), (marked = true)
    }
    if (!paras.size) return null
    return { content: marked ? `${content.slice(0, b + BATCH_HEAD.length)}\n\n${JSON.stringify(items, null, 2)}` : content, marked, paras }
  }
  const s = content.lastIndexOf(SINGLE_HEAD)
  if (s < 0) return null
  const text = content.slice(s + SINGLE_HEAD.length).replace(/^\s+/, '')
  const num = numberPara(text)
  if (!num) return null
  const os = original.lastIndexOf(SINGLE_HEAD)
  paras.set(-1, { en: cleanTr(os >= 0 ? original.slice(os + SINGLE_HEAD.length) : text), n: num.n, input: text })
  marked = num.n > 1
  return { content: marked ? `${content.slice(0, s + SINGLE_HEAD.length)}\n\n${num.text}` : content, marked, paras }
}

/** 收回来的一次译文：交给 BabelDOC 的字（编号去干净了）、记下的对应、编号有没有变样漏进译文、几段对上几段没对上 */
export interface NumberedReply {
  text: string
  got: NumberedPara[]
  leak: boolean
  ok: number
  lost: number
}

/** 读回加了编号的请求的译文（一批的按 id 逐段读；读不出 JSON 的整个去掉编号、不记对应） */
export function readReply(reply: string, req: NumberedReq): NumberedReply {
  const got: NumberedPara[] = []
  let leak = false
  let ok = 0
  let lost = 0
  const one = (p: { en: string; n: number; input: string }, out: string): string => {
    const r = readPara(out, p.n)
    if (leaked(p.input, r.text, p.n)) leak = true
    const g = r.segs ? numberedGroups(p.en, cleanTr(r.text), r.segs) : null
    if (g) (got.push(g), ok++)
    else lost++
    return r.text
  }
  const single = req.paras.get(-1)
  if (single) {
    const text = one(single, reply)
    return { text: req.marked ? text : reply, got, leak, ok, lost }
  }
  const m = /\[[\s\S]*\]/.exec(reply)
  let out: { id: number; output: unknown }[] | null = null
  try {
    out = m ? (JSON.parse(m[0]) as { id: number; output: unknown }[]) : null
  } catch {
    out = null
  }
  if (!Array.isArray(out)) {
    const text = req.marked ? stripMarks(reply) : reply
    const all = [...req.paras.values()]
    return { text, got, leak: req.marked && leaked(all.map((p) => p.input).join('\n'), text, Math.max(...all.map((p) => p.n))), ok, lost: req.paras.size }
  }
  for (const o of out) {
    if (typeof o?.output !== 'string') continue
    const p = req.paras.get(o.id)
    if (p) o.output = one(p, o.output)
    else if (req.marked) o.output = stripMarks(o.output)
  }
  lost += [...req.paras.keys()].filter((id) => !out!.some((o) => o?.id === id)).length
  return { text: req.marked ? JSON.stringify(out) : reply, got, leak, ok, lost }
}
