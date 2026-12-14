import type { Block } from './types'

// 参考文献：在重排结果里找 References 小节，拆成一条条；正文里的 [12]、[3]–[5]、[1, 4] 认成引用号。
// 作者-年份体（Smith et al., 2020）的论文没有编号，按顺序编号，弹层里按作者和年份找。

export interface RefEntry {
  n: string // 编号（IEEE 体就是方括号里的数）或顺序号
  text: string
  blockId: string
  /** 编号是表里自己写着的（不是按顺序编出来的）：正文里的 [n] 只拿这种对 */
  numbered: boolean
}

export const REF_HEAD = /^(?:[IVX]+\.?\s*|\d+\.?\s*)?(r\s*e\s*f\s*e\s*r\s*e\s*n\s*c\s*e\s*s|bibliography|works cited|literature cited|参考文献)\b/i

export function plain(md: string): string {
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\$([^$]*)\$/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function findReferences(blocks: Block[]): RefEntry[] {
  const start = blocks.findIndex((b) => b.type === 'heading' && REF_HEAD.test(plain(b.md)))
  if (start < 0) return []
  const level = blocks[start].level ?? 1
  const segs: { text: string; blockId: string }[] = []
  for (let i = start + 1; i < blocks.length; i++) {
    const b = blocks[i]
    if (b.type === 'heading' && (b.level ?? 1) <= level && !/^\[\d+\]/.test(b.md)) break
    if (b.type !== 'paragraph' && b.type !== 'heading') continue
    segs.push({ text: plain(b.md), blockId: b.id })
  }
  return splitRefs(segs.map((x) => x.text)).map((e) => ({ n: e.n, text: e.text, blockId: segs[e.seg].blockId, numbered: e.numbered }))
}

/**
 * 参考文献表的一段段字（重排结果是一块一段，PDF 文字层是一行一段）拆成一条条：只认表里自己写着的编号 [n] 或行首「n.」，
 * 编号要一条接一条往上数（中间最多缺两条），正文里夹的 [n] 不算新的一条。认不出编号（作者-年份体）时：
 * starts 给了（PDF 行按悬挂缩进算出来的每条开头）照它分，没给就一段一条；这种条目的编号是按顺序编的（numbered 为 false），
 * 正文里的 [n] 不能拿它对（2026-12-14 task-ewzem：按顺序编出来的一律当「未找到」）。
 */
export function splitRefs(segs: string[], starts?: boolean[]): { n: string; text: string; seg: number; segEnd: number; numbered: boolean }[] {
  type Mark = { seg: number; at: number; n: number; len: number }
  const marks: Mark[] = []
  let prev = 0
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    const re = /(^|\s)\[(\d{1,4})\]\s*/g
    for (let m = re.exec(s); m; m = re.exec(s)) {
      const n = Number(m[2])
      if (n > prev && n <= prev + 3 && (prev > 0 || n <= 2)) {
        marks.push({ seg: i, at: m.index + m[1].length, n, len: m[0].length - m[1].length })
        prev = n
      }
    }
    const d = /^\s*(\d{1,3})\.\s+(?=\S)/.exec(s)
    if (d && !marks.some((k) => k.seg === i && k.at === 0)) {
      const n = Number(d[1])
      if (n > prev && n <= prev + 3 && (prev > 0 || n <= 2)) {
        marks.push({ seg: i, at: 0, n, len: d[0].length })
        prev = n
      }
    }
  }
  const out: { n: string; text: string; seg: number; segEnd: number; numbered: boolean }[] = []
  if (marks.length >= 2 || (marks.length === 1 && segs.length <= 3)) {
    marks.sort((a, b) => a.seg - b.seg || a.at - b.at)
    for (let k = 0; k < marks.length; k++) {
      const a = marks[k]
      const b = marks[k + 1]
      const parts: string[] = []
      const endSeg = b ? (b.at === 0 ? b.seg - 1 : b.seg) : segs.length - 1
      for (let i = a.seg; i <= endSeg; i++) {
        const from = i === a.seg ? a.at + a.len : 0
        const to = b && i === b.seg ? b.at : segs[i].length
        parts.push(segs[i].slice(from, to))
      }
      out.push({ n: String(a.n), text: joinLines(parts), seg: a.seg, segEnd: Math.max(a.seg, endSeg), numbered: true })
    }
    return out.filter((e) => e.text.length > 0)
  }
  let seq = 0
  let cur: { from: number; parts: string[] } | null = null
  const flush = (end: number): void => {
    if (!cur) return
    const text = joinLines(cur.parts)
    if (text.length > 20) out.push({ n: String(++seq), text, seg: cur.from, segEnd: end, numbered: false })
    cur = null
  }
  for (let i = 0; i < segs.length; i++) {
    if (!starts || starts[i] || !cur) {
      flush(i - 1)
      cur = { from: i, parts: [] }
    }
    cur.parts.push(segs[i])
  }
  flush(segs.length - 1)
  return out
}

/** PDF 一行一段时接起来：行尾断字的连字符（下一行小写开头）去掉，别的行之间补一个空格 */
function joinLines(parts: string[]): string {
  let s = ''
  for (const p0 of parts) {
    const p = p0.trim()
    if (!p) continue
    if (!s) s = p
    else if (/[a-z]-$/.test(s) && /^[a-z]/.test(p)) s = s.slice(0, -1) + p
    else s += ' ' + p
  }
  return s.replace(/\s+/g, ' ').trim()
}

// 正文里的引用号：[12]、[3]–[5]、[3-5]、[1, 4, 7]。返回展开后的编号
export const CITE_RE = /\[(\d{1,4}(?:\s*[–—-]\s*\d{1,4})?(?:\s*,\s*\d{1,4}(?:\s*[–—-]\s*\d{1,4})?)*)\]/g

export function expandCite(inner: string): string[] {
  const out: string[] = []
  for (const part of inner.split(/\s*[,;]\s*/)) {
    const r = /^(\d+)\s*[–—-]\s*(\d+)$/.exec(part)
    if (r) {
      const [a, b] = [Number(r[1]), Number(r[2])]
      if (b >= a && b - a < 50) for (let k = a; k <= b; k++) out.push(String(k))
    } else if (/^\d+$/.test(part)) out.push(part)
  }
  return out
}

/** 正文里的一处引用：在 text 里从 start 到 end；ns 是它指的几条（范围已展开）；parts 是里面每个数字的位置（点在哪个数上就看哪条） */
export interface CiteHit {
  start: number
  end: number
  ns: string[]
  parts: { start: number; end: number; n: string }[]
}

const CITE_ONE = /\[(\d{1,4}(?:\s*[–—-]\s*\d{1,4})?(?:\s*[,;]\s*\d{1,4}(?:\s*[–—-]\s*\d{1,4})?)*)\]/g
// 紧挨在方括号前、说明它是公式或代码的字：x ∈ [1, 5]、k = [1, 2]、a[1]、f(x)[2]
const MATH_BEFORE = /[∈∉=<>≤≥≠≈×∗·^_+−*/|∀∃→←⊂⊆∪∩]/

/**
 * 正文里的数字引用（2026-12-14 task-ewzem，对照、原文、译文、重排四种看法和别处数引用号都用这一份）：
 * 「[2], [6]」是两处；「[12]–[14]」是一处（范围展开成 12、13、14）；数组下标（a[1]、h_i[2]）、公式里的区间（x ∈ [1, 5]）、
 * 带 0 或前导 0 的（[0, 1]）不算。
 */
export function findCites(text: string): CiteHit[] {
  const out: CiteHit[] = []
  let lastEnd = -1
  let lastOk = false
  for (const m of text.matchAll(CITE_ONE)) {
    const start = m.index!
    if (start < lastEnd) continue
    let end = start + m[0].length
    const inner = m[1]
    const nums = inner.match(/\d+/g) ?? []
    let ok = nums.every((x) => !/^0/.test(x))
    // 紧挨在前面的字
    const before = text.slice(0, start)
    const prevCh = before.slice(-1)
    if (ok && /[A-Za-z0-9_]/.test(prevCh)) {
      const word = /[A-Za-z0-9_]+$/.exec(before)![0]
      // 「work[3]」（排版丢了空格）算；「x[1]」「h_i[2]」「W2[1]」不算
      ok = /^[A-Za-z]{3,}$/.test(word) && !/^[A-Z]+$/.test(word)
    } else if (ok && prevCh === ']') ok = lastOk && lastEnd === start
    else if (ok && /[)}'′’]/.test(prevCh)) ok = false
    else if (ok && MATH_BEFORE.test(before.trimEnd().slice(-1))) ok = false
    if (ok && /^[\^_=′'(]/.test(text.slice(end, end + 1))) ok = false
    lastOk = ok
    lastEnd = end
    if (!ok) continue
    const parts: CiteHit['parts'] = []
    for (const d of inner.matchAll(/\d+/g)) parts.push({ start: start + 1 + d.index!, end: start + 1 + d.index! + d[0].length, n: d[0] })
    let ns = expandCite(inner)
    // [12]–[14]：后面跟着「– [m]」的，和前面这个合成一个范围
    const rng = /^\s*[–—-]\s*\[(\d{1,4})\]/.exec(text.slice(end))
    if (rng && ns.length === 1 && /^\d+$/.test(inner.trim())) {
      const a = Number(ns[0])
      const b = Number(rng[1])
      if (b > a && b - a < 50) {
        const at = end + rng[0].lastIndexOf('[')
        ns = Array.from({ length: b - a + 1 }, (_, k) => String(a + k))
        parts.push({ start: at + 1, end: at + 1 + rng[1].length, n: rng[1] })
        end += rng[0].length
        lastEnd = end
      }
    }
    if (ns.length) out.push({ start, end, ns, parts })
  }
  return out
}

/** 跳转记录里那一行的几个词：引用前面 30 来个字（从整词开始，前面加「…」）加引用本身和后面一个标点 */
export function citeQuote(text: string, start: number, end: number): string {
  const before = text.slice(Math.max(0, start - 32), start)
  const lead = start > 32 ? '…' + before.replace(/^\S*\s/, '') : before
  return (lead + text.slice(start, end + 1)).replace(/\s+/g, ' ').trim()
}

// —— 作者-年份体（Koelstra et al., 2012）——

const SURNAME = "[\\p{Lu}][\\p{L}'’-]+"
const PARTICLE = '(?:(?:van|von|de|der|den|da|di|du|le|la|dos|del|ten|ter)\\s+)*'

/** 一条参考文献的第一作者姓和年份（年份可能带 a、b）：「Koelstra, S., …, 2012」「S. Koelstra, …」「Koelstra S, …」 */
export function refSurnameYear(text: string): { surname: string; year: string } | null {
  const s = text.trim()
  const year = /\b((?:1[89]|20)\d\d[a-z]?)\b/.exec(s)?.[1]
  if (!year) return null
  const m =
    new RegExp(`^(${PARTICLE}${SURNAME})\\s*,`, 'u').exec(s) ??
    new RegExp(`^(?:\\p{Lu}\\.\\s*(?:-?\\p{Lu}\\.\\s*)*)(${PARTICLE}${SURNAME})`, 'u').exec(s) ??
    new RegExp(`^(${SURNAME})\\s+\\p{Lu}{1,3}\\b`, 'u').exec(s)
  if (!m) return null
  return { surname: m[1], year }
}

const reEsc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 正文里提到某个姓的写法（不管年份）：「Koelstra et al.」「Koelstra and Patras」「Koelstra & Patras」「Koelstra (」「Koelstra,」。
 * 综述表找「A 的正文里提到 B 的句子」（matrix.ts 的 mentions）和这里认作者-年份引用用同一个说法
 */
export function surnameCiteRe(surnames: string[], flags = 'gu'): RegExp {
  const alt = surnames.map(reEsc).sort((a, b) => b.length - a.length).join('|')
  return new RegExp(`(?<!\\p{L})(${alt})(\\s+et\\s+al\\.?|\\s+(?:and|&)\\s+(?:${PARTICLE}${SURNAME}))?`, flags)
}

/**
 * 作者-年份体的引用：Koelstra et al., 2012 / Koelstra and Patras (2012) / (Koelstra et al. 2012a; Soleymani et al. 2012)。
 * entries 是参考文献表；只认表里有的「姓 + 年份」，同一个姓同一年有两条（或正文没写 a、b）时 ns 里两条都给。
 */
export function findAuthorYear(text: string, entries: { n: string; text: string }[]): CiteHit[] {
  const keys = new Map<string, { year: string; n: string }[]>()
  for (const e of entries) {
    const k = refSurnameYear(e.text)
    if (!k) continue
    const list = keys.get(k.surname) ?? []
    list.push({ year: k.year, n: e.n })
    keys.set(k.surname, list)
  }
  if (!keys.size) return []
  const out: CiteHit[] = []
  const re = surnameCiteRe([...keys.keys()])
  for (const m of text.matchAll(re)) {
    const start = m.index!
    let end = start + m[0].length
    const tail = /^(\s*,\s*|\s*\(\s*|\s+)((?:1[89]|20)\d\d[a-z]?)\b(\))?/.exec(text.slice(end))
    if (!tail) continue
    const year = tail[2]
    const cands = keys.get(m[1])!.filter((c) => c.year === year || (/\d$/.test(year) && c.year.slice(0, 4) === year) || (/\d$/.test(c.year) && year.slice(0, 4) === c.year))
    if (!cands.length) continue
    // 括号是这里开的才把后面的「)」算进来：「(Koelstra et al. 2012a; Soleymani et al. 2012)」的「)」不算第二处的
    end += tail[0].length - (tail[3] && !tail[1].includes('(') ? 1 : 0)
    out.push({ start, end, ns: cands.map((c) => c.n), parts: [] })
  }
  return out
}

/** 一条参考文献原文拆成作者、题目、出处、年份（小卡先显示这些，网上查到了再换）；拆不出的给 null，只放题目 = 原文 */
export function refParts(text: string): { authors: string[]; title: string; venue: string; year: string } | null {
  const s = text.replace(/\s+/g, ' ').trim()
  const year = [...s.matchAll(/\b((?:1[89]|20)\d\d)[a-z]?\b/g)].pop()?.[1] ?? ''
  const name = new RegExp(`^(?:and\\s+|&\\s*)?(?:(?:\\p{Lu}\\.\\s*(?:-?\\p{Lu}\\.\\s*)*)${PARTICLE}${SURNAME}|${PARTICLE}${SURNAME}(?:\\s+\\p{Lu}{1,3})?)(?:\\s+et\\s+al\\.?)?$`, 'u')
  const clean = (x: string): string => x.replace(/^[\s,.;:]+|[\s,;:]+$/g, '').replace(/\.$/, '')
  // 带引号的题目（IEEE）：引号前是作者，后面是出处
  const q = /[“"]([^”"]{8,}?)[,.]?[”"]/.exec(s)
  if (q) {
    const authors = splitAuthors(s.slice(0, q.index))
    const venue = clean(s.slice(q.index + q[0].length).replace(/\b(?:1[89]|20)\d\d[a-z]?\b\.?$/, '').replace(/^\s*,?\s*in\s+/i, ''))
    return { authors, title: clean(q[1]), venue: clean(venue), year }
  }
  // APA：作者 (2012). 题目. 出处
  const apa = /^(.+?)\s*\(((?:1[89]|20)\d\d)[a-z]?\)\.?\s*(.+)$/.exec(s)
  if (apa) {
    const [title, ...rest] = apa[3].split(SENT_END)
    return { authors: splitAuthors(apa[1]), title: clean(title), venue: clean(rest.join('. ')), year: apa[2] }
  }
  // ACM：作者. 2012. 题目. 出处
  const acm = /^(.+?)\.\s+((?:1[89]|20)\d\d)[a-z]?\.\s+(.+)$/.exec(s)
  if (acm) {
    const [title, ...rest] = acm[3].split(SENT_END)
    return { authors: splitAuthors(acm[1]), title: clean(title), venue: clean(rest.join('. ')), year: acm[2] }
  }
  // IEEE 没引号：作者, 题目, in 出处, 年份.
  const parts = s.split(/,\s+/)
  let i = 0
  while (i < parts.length - 1 && (name.test(parts[i].trim()) || /^et\s+al\.?$/.test(parts[i].trim()) || parts[i].split(/\s+and\s+|\s*&\s*/).every((x) => name.test(x.trim())))) i++
  if (i === 0 || i >= parts.length - 1) return null
  const title = clean(parts[i])
  const venue = clean(parts.slice(i + 1).join(', ').replace(/,?\s*\b(?:1[89]|20)\d\d[a-z]?\b\.?$/, '').replace(/^in\s+/i, ''))
  return { authors: splitAuthors(parts.slice(0, i).join(', ')), title, venue, year }
}

// 题目和出处之间的句号（不是缩写 J. 那种单个大写字母后面的点）
const SENT_END = /(?<!(?:^|\s)\p{Lu})\.\s+/u

function splitAuthors(s: string): string[] {
  const t = s.replace(/[\s,]+$/, '').trim()
  if (!t) return []
  const etal = /\s*,?\s*et\s+al\.?$/i.test(t)
  const list = t
    .replace(/\s*,?\s*et\s+al\.?$/i, '')
    .split(/\s*,\s*(?:and\s+|&\s*)?|\s+and\s+|\s*&\s*/)
    .map((x) => x.trim())
    .filter(Boolean)
  // 「Koelstra, S., Muhl, C.」：姓和缩写被逗号拆开了，两两并回去
  const merged: string[] = []
  for (const x of list) {
    if (/^(?:\p{Lu}\.\s*)+$/u.test(x) && merged.length && !/\p{Lu}\.$/u.test(merged[merged.length - 1])) merged[merged.length - 1] += `, ${x}`
    else merged.push(x)
  }
  return etal ? [...merged, 'et al.'] : merged
}

// 图、表、公式的引用：Fig. 3、Figure 3(a)、Table II、Eq. (2)
export const XREF_RE = /\b(Fig(?:ure)?s?\.?|Tables?|Eqs?\.?|Equations?)\s*\(?([IVX]+|\d+)\)?/g

export function xrefKind(word: string): 'figure' | 'table' | 'equation' {
  if (/^fig/i.test(word)) return 'figure'
  if (/^tab/i.test(word)) return 'table'
  return 'equation'
}

// 图表清单：图片块配上紧挨着的图注；表格配上前面的表注
export interface FigureItem {
  kind: 'figure' | 'table'
  label: string // Fig. 3、TABLE II
  num: string
  caption: string
  blockId: string // 图片或表格所在块
  captionId: string | null
}

export function listFigures(blocks: Block[]): FigureItem[] {
  const out: FigureItem[] = []
  const capRe = /^(Fig\.|Figure|FIG\.|TABLE|Table)\s*([IVX]+|\d+)[.:]?\s*/
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (b.type !== 'image' && b.type !== 'table') continue
    const near = [blocks[i + 1], blocks[i - 1], blocks[i + 2]].find((x) => x && (x.type === 'caption' || capRe.test(plain(x.md))))
    const cap = near ? plain(near.md) : ''
    const m = capRe.exec(cap)
    const kind = b.type === 'table' || (m && /^tab/i.test(m[1])) ? 'table' : 'figure'
    out.push({
      kind,
      label: m ? `${/^tab/i.test(m[1]) ? 'Table' : 'Fig.'} ${m[2]}` : kind === 'table' ? '表' : '图',
      num: m?.[2] ?? '',
      caption: m ? cap.slice(m[0].length) : cap,
      blockId: b.id,
      captionId: near?.id ?? null
    })
  }
  return out
}

/**
 * 一段摘录在原文的第几页（从 1 起）：只看字母和数字，拿开头的 40 个去每页的文字里找，找不到再拿 20 个试一次。
 * 对照模式里的标注用它补页码；摘的是译文（没有英文字母）的找不到，返回 null。
 */
export function pageOfText(pages: string[], text: string): number | null {
  const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const all = squash(text)
  if (all.length < 8) return null
  const flat = pages.map(squash)
  for (const n of [40, 20]) {
    const needle = all.slice(0, n)
    const i = flat.findIndex((p) => p.includes(needle))
    if (i >= 0) return i + 1
  }
  return null
}
