/**
 * 旧写法的旁支改成新写法（2026-12-12 用户定，task-f4tbd）：以前读 PDF、网页、视频时记下的旁支是单独一节
 *
 *   #### 旁支：为什么减掉门槛？                 ← 问题第一行（末尾可能带 #前置知识）
 *   问题后面几行（有的话）
 *
 *   > 把水位减掉一个门槛的量                    ← 被问那一句
 *   > —— 在「给我讲解一下」的回答里              ← 它挂在哪一问的回答上
 *
 *   > [!ai] 旁支回答 · Claude Code · Opus 5.5 · [回到 AI 对话](canvas-notes://chat?key=…&msg=14&th=…)
 *   > 回答原文
 *
 * 改成挂在被问那条回答下面的 `> [!side]` 块（doc-side.ts，和新记的旁支一个写法）：
 *
 *   > [!side] 为什么减掉门槛？
 *   > 问题后面几行
 *   > > 把水位减掉一个门槛的量
 *   >
 *   > 回答原文
 *   >
 *   > —— [回到 AI 对话 · Claude Code · Opus 5.5](canvas-notes://chat?key=…&msg=14&th=…)
 *
 * 规则：
 * 1. 挂在哪条回答下面：同一段对话（链接里的 key 一样）的主问里，回答原文找得到被问那一句的那条；先找这一节（## 下面）里排在它前面的、
 *    近的先，再找别的节排在前面的，最后找排在后面的；几条都找得到时，「在「…」的回答里」写的那一问对得上的优先。
 *    找不到那一句（回答里的公式、加粗对不上，回答改过）：挂在这一节里排在它前面最近的那一问（它原来所在的那一轮）的回答末尾，
 *    但那一问要是同一段对话、「在「…」的回答里」写的问题也对得上，不然不改。
 * 2. 接着问的（旧写法里不带被问那一句的「#### 旁支」）跟着它前面那条旁支，写成同一条旁支后面的一块；前面那条不改时它也不改。
 * 3. 那条回答下面已经有 [!side] 的：照对话里的先后排（链接里回答编号小的在前），旧的一般排在新记的前面。
 * 4. 一字不丢：问题（连同前置知识标签）、被问那一句、回答原文、链回对话的链接照原样搬；「旁支回答」头上的哪家哪个模型（和「改过」这类）
 *    搬到链接字后面。「旁支：」「旁支回答」这两个词、「在「…」的回答里」那一行是写法本身，换成挂的位置。
 *    带框的图、引用材料（①②）、问题和引用之间夹着别的字的，新写法放不下，这一节不改；改完再从新文件里读回来逐条核对
 *    （问题、那一句、回答、链接），对不上的那一条也不改。
 * 5. 用户写在旧旁支回答后面的字留在原处。改完再跑一遍什么都不变（已经没有能改的了）。
 * 不依赖 Electron（iPad 以后照搬）。
 */
import { type AskUnit, askUnits } from './ai-note'
import { EN_CALLOUT_WORDS, ZH_CALLOUT_WORDS } from './ai-callout'
import { parseChatLink } from './ai-block'
import { type ChatRef, type DocAiBlock, type DocSideTurn, docAiBlocks, foldQuote, locateQuote, mdPlain, rawQuoteOf, sideBlockMd } from './doc-side'

/** 文件里还有旧写法的旁支（只看小标题，便宜；真能改几条看 migrateOldSides 的 n） */
export const needsSideMigrate = (md: string): boolean => /^####[ \t]+(?:旁支：|Side: )/m.test(md)

export interface SideMigrated {
  /** 改好的全文（没改的原样） */
  text: string
  /** 改了几节「#### 旁支」 */
  n: number
  /** 还剩几节没改（新写法放不下、找不到挂在哪） */
  left: number
}

const SIDE_HEADS = [ZH_CALLOUT_WORDS.sideHead, EN_CALLOUT_WORDS.sideHead]
const SIDE_LABELS = [ZH_CALLOUT_WORDS.sideAnswer, EN_CALLOUT_WORDS.sideAnswer]
const PARENT = /^——\s*(?:在「(.*)」的回答里|in the answer to “(.*)”)\s*$/
const MARKS = /^[①-⑳]/
const LINK = /^\[([^\]]*)\]\((canvas-notes:\/\/chat\?[^)\s]+)\)$/

/** 旧的一节读出来的东西 */
interface Old {
  unit: AskUnit
  /** 问题（第一行是小标题去掉「旁支：」，带标签；后面几行） */
  q: string
  quote: string
  parent: string
  a: string
  ref: ChatRef
  by: string
}

/** 新写的一条旁支：挂在哪一问的回答下面、那一句（原文）、几轮 */
interface Plan {
  target: AskUnit
  quote: string
  /** 旧文件里那一句（核对用） */
  was: string
  turns: Old[]
}

const lineAt = (text: string, pos: number) => text.slice(0, pos).split('\n').length - 1
const unquote = (l: string) => l.replace(/^\s*>\s?/, '')
/** 比问题时不看空白、①② 编号、前置知识标签 */
const normQ = (s: string) => foldQuote(s.replace(/[①-⑳]/g, ' ').replace(/#前置知识|#prerequisite/g, ' '))

function parentOk(parent: string, target: AskUnit): boolean {
  if (!parent.trim()) return true
  const a = normQ(parent)
  const b = normQ(target.ask.q)
  return !!a && !!b && (a === b || a.startsWith(b) || b.startsWith(a))
}

/** 读旧的一节；新写法放不下（带图、带材料、夹着别的字、头上不是「旁支回答」）是 null */
function readOld(lines: string[], text: string, u: AskUnit): Old | null {
  const hl = lineAt(text, u.from)
  const al = lineAt(text, u.ai)
  const last = lineAt(text, u.end) - (u.end < text.length || text.endsWith('\n') ? 1 : 0)
  const head = /^####[ \t]+(.*)$/.exec(lines[hl]!)?.[1]?.trim() ?? ''
  const prefix = SIDE_HEADS.find((p) => head.startsWith(p))
  if (prefix === undefined) return null
  const q = [head.slice(prefix.length).trim()]
  // 标题和回答块之间：问题后面几行（第一段，不带「>」）、被问那一句和「在「…」的回答里」（一段「>」）；别的都放不下
  const paras: string[][] = []
  let cur: string[] = []
  for (let i = hl + 1; i < al; i++) {
    const l = lines[i]!
    if (l.trim()) cur.push(l)
    else if (cur.length) {
      paras.push(cur)
      cur = []
    }
  }
  if (cur.length) paras.push(cur)
  let quote = ''
  let parent = ''
  let quoted = false
  for (const [k, p] of paras.entries()) {
    if (p.every((l) => /^\s*>/.test(l))) {
      if (quoted) return null
      quoted = true
      const body = p.map(unquote)
      const m = PARENT.exec(body[body.length - 1]!.trim())
      if (m) parent = m[1] ?? m[2] ?? ''
      const qs = m ? body.slice(0, -1) : body
      if (qs.some((l) => /^\s*(>|——)/.test(l)) || MARKS.test(qs[0]?.trim() ?? '')) return null
      quote = qs.join('\n').trim()
      if (!quote && !m) return null
    } else if (k === 0 && !quoted && p.every((l) => !/^\s*(>|!\[|——)/.test(l))) q.push(...p.map((l) => l.trim()))
    else return null
  }
  // 回答块头上：「旁支回答」· 哪家哪个模型（「改过」这类也算进来）· 链回对话的链接
  const parts = lines[al]!.replace(/^\s*>\s*\[!ai\][+-]?\s*/i, '').split(' · ').map((s) => s.trim())
  if (!SIDE_LABELS.includes(parts[0] ?? '')) return null
  const li = parts.findIndex((p) => LINK.test(p))
  if (li < 1) return null
  const ref = parseChatLink(LINK.exec(parts[li]!)![2]!)
  if (!ref) return null
  const by = parts.filter((p, i) => i !== 0 && i !== li).join(' · ')
  if (/[[\]\n]/.test(by)) return null
  const a = lines
    .slice(al + 1, last + 1)
    .map(unquote)
    .join('\n')
    .trim()
  return { unit: u, q: q.join('\n'), quote, parent, a, ref, by }
}

/** 一问的 AI 回答块 */
function blockOf(blocks: DocAiBlock[], text: string, u: AskUnit): DocAiBlock | undefined {
  const line = lineAt(text, u.ai)
  return blocks.find((b) => b.head === line)
}

/** 那一句在这块回答里的原文（找不到是 null） */
function quoteIn(text: string, b: DocAiBlock, quote: string): string | null {
  if (!quote) return null
  if (locateQuote(text, b, quote)) return foldQuote(quote)
  return rawQuoteOf(text, b, quote)
}

/** 这一轮写成的 [!side] 那几行 */
const turnOf = (o: Old): DocSideTurn => ({ q: o.q, a: o.a || '…', ref: o.ref, ...(o.by ? { by: o.by } : {}) })
const sideMd = (p: Plan) => p.turns.map((t, i) => sideBlockMd(turnOf(t), i === 0 ? p.quote : undefined)).join('\n\n')

/** 定下每一节挂在哪（skip：这几节不改，按标题行的位置认） */
function planOf(text: string, skip: Set<number>): Plan[] {
  const lines = text.split('\n')
  const units = askUnits(text, '')
  const blocks = docAiBlocks(text)
  const mains = units.filter((u) => !u.ask.side && blockOf(blocks, text, u))
  const plans: Plan[] = []
  let cur: Plan | null = null
  for (const u of units) {
    if (!u.ask.side) {
      cur = null
      continue
    }
    const o = u.level === 4 && !skip.has(u.from) ? readOld(lines, text, u) : null
    if (!o) {
      cur = null
      continue
    }
    if (!o.quote) {
      // 接着问的：跟着前面那条（同一段对话）
      if (cur && cur.target.ask.key === o.ref.key) cur.turns.push(o)
      else cur = null
      continue
    }
    const before = mains.filter((m) => m.from < u.from).reverse()
    const order = [...before.filter((m) => m.chunk === u.chunk), ...before.filter((m) => m.chunk !== u.chunk), ...mains.filter((m) => m.from > u.from)].filter((m) => m.ask.key === o.ref.key)
    const found = order.flatMap((m) => {
      const raw = quoteIn(text, blockOf(blocks, text, m)!, o.quote)
      return raw === null ? [] : [{ m, raw }]
    })
    const hit = found.find((f) => parentOk(o.parent, f.m)) ?? found[0]
    const near = before.find((m) => m.chunk === u.chunk)
    const fall = !hit && near && near.ask.key === o.ref.key && parentOk(o.parent, near) ? near : null
    if (!hit && !fall) {
      cur = null
      continue
    }
    cur = { target: hit ? hit.m : fall!, quote: hit ? hit.raw : foldQuote(o.quote), was: o.quote, turns: [o] }
    plans.push(cur)
  }
  return plans
}

/** 照定下的改：先拿掉旧的那几节，再挂到回答下面 */
function apply(md: string, plans: Plan[]): string {
  const gone = plans.flatMap((p) => p.turns.map((t) => t.unit)).sort((a, b) => b.from - a.from)
  let text = md
  for (const u of gone) {
    let end = u.end
    while (text[end] === '\n') end++
    text = text.slice(0, u.from) + text.slice(end)
  }
  // 按回答分组，靠后的回答先挂（前面的位置不变）
  const groups = new Map<string, Plan[]>()
  for (const p of plans) {
    const k = `${p.target.ask.key}\n${p.target.ask.msg}`
    groups.set(k, [...(groups.get(k) ?? []), p])
  }
  const heads = [...groups.values()].map((ps) => ({ ps, b: aiBlock(text, ps[0]!.target) })).sort((x, y) => (y.b?.head ?? -1) - (x.b?.head ?? -1))
  for (const { ps, b } of heads) {
    if (!b) continue
    const lines = text.split('\n')
    const starts: number[] = []
    let at = 0
    for (const l of lines) {
      starts.push(at)
      at += l.length + 1
    }
    // 排在已有的哪一条前面：同一段对话里回答编号比它大的第一条；没有就接在最后
    const slot = (p: Plan) => {
      const k = b.sides.findIndex((s) => {
        const r = s.turns[0]?.ref
        return !!r && r.key === p.turns[0]!.ref.key && r.msg > p.turns[0]!.ref.msg
      })
      return k < 0 ? b.sides.length : k
    }
    const bySlot = new Map<number, Plan[]>()
    for (const p of ps) bySlot.set(slot(p), [...(bySlot.get(slot(p)) ?? []), p])
    for (const k of [...bySlot.keys()].sort((x, y) => y - x)) {
      const body = bySlot.get(k)!.map(sideMd).join('\n\n')
      if (k < b.sides.length) {
        const pos = starts[b.sides[k]!.first]!
        text = text.slice(0, pos) + body + '\n\n' + text.slice(pos)
      } else {
        const after = b.tail ? b.tail.to : b.end
        const next = lines[after + 1]
        const pos = starts[after]! + lines[after]!.length
        text = text.slice(0, pos) + '\n\n' + body + (next !== undefined && next.trim() !== '' ? '\n' : '') + text.slice(pos)
      }
    }
  }
  return text.replace(/\n*$/, '') + /\n*$/.exec(md)![0]
}

/** 链回这一问那条回答的那块（头一行带链接） */
function aiBlock(text: string, u: AskUnit): DocAiBlock | undefined {
  const units = askUnits(text, '')
  const m = units.find((x) => !x.ask.side && x.ask.key === u.ask.key && x.ask.msg === u.ask.msg)
  return m ? blockOf(docAiBlocks(text), text, m) : undefined
}

/** 改完从新文件里读回来核对：这一条的几轮（问题、那一句、回答、链接、模型）一字不差；对不上的返回它第一节的位置 */
function check(out: string, plans: Plan[], before: string): number[] {
  const bad: number[] = []
  const blocksOut = docAiBlocks(out)
  const sidesOut = blocksOut.flatMap((b) => b.sides)
  for (const p of plans) {
    const b = aiBlock(out, p.target)
    const r0 = p.turns[0]!.ref
    const s = b?.sides.find((x) => x.turns[0]?.ref?.key === r0.key && x.turns[0]?.ref?.msg === r0.msg)
    const ok =
      !!s &&
      mdPlain(s.quote) === mdPlain(p.was) &&
      s.turns.length === p.turns.length &&
      s.turns.every((t, i) => {
        const o = p.turns[i]!
        return foldQuote(t.q) === foldQuote(o.q) && t.a === (o.a || '…') && t.ref?.key === o.ref.key && t.ref.msg === o.ref.msg && (t.ref.th ?? '') === (o.ref.th ?? '') && (t.by ?? '') === o.by
      })
    if (!ok) bad.push(p.turns[0]!.unit.from)
  }
  // 原来就有的旁支、主问一条不少、一字不改
  const key = (x: unknown) => JSON.stringify(x)
  const had = docAiBlocks(before).flatMap((b) => b.sides.map((s) => key({ quote: s.quote, turns: s.turns })))
  const now = new Set(sidesOut.map((s) => key({ quote: s.quote, turns: s.turns })))
  const mains = (t: string) => askUnits(t, '').filter((u) => !u.ask.side).map((u) => key(u.ask))
  if (had.some((h) => !now.has(h)) || key(mains(before)) !== key(mains(out))) return plans.map((p) => p.turns[0]!.unit.from)
  return bad
}

/**
 * 一篇里旧写法的旁支都改成挂在回答下面的 [!side] 块（规则见文件头）。纯函数：给字、还字；没有能改的原样返回（n 是 0）。
 * \r\n 换行的文件不动
 */
export function migrateOldSides(md: string): SideMigrated {
  const olds = () => askUnits(md, '').filter((u) => u.ask.side && u.level === 4).length
  if (!needsSideMigrate(md) || md.includes('\r')) return { text: md, n: 0, left: needsSideMigrate(md) ? olds() : 0 }
  const skip = new Set<number>()
  const total = olds()
  for (let round = 0; round <= total; round++) {
    const plans = planOf(md, skip)
    if (!plans.length) break
    const out = apply(md, plans)
    const bad = check(out, plans, md)
    if (!bad.length) {
      const n = plans.reduce((s, p) => s + p.turns.length, 0)
      return { text: out, n, left: total - n }
    }
    for (const b of bad) skip.add(b)
  }
  return { text: md, n: 0, left: total }
}
