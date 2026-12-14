// 对照看法（保版面翻译）里按句对应：左边划了一处，右边对应的那一整句中文铺淡底色（2026-12-13 用户定，demo「PR译文按句标划线」）。
// BabelDOC 只按段翻译，没有句子的对应：段的英文、中文从它写的 translate_tracking.json 拿（trackingPairs），
// 这里切句、按句长对齐（Gale-Church，不花钱、不联网），再在页面文字里找到每一句的位置。
// 只管数据，不碰 DOM：页面文字由界面那头交进来（renderer/lib/selection.ts 的 flatText），位置都是「统一写法后的页面文字」里的下标。
// 对不上（找不到句子、两种对齐结果不一致）时说明哪里对不上，界面退回段左竖线。
// 2026-12-14 起（用户选「翻译时就按句编号」，task-tbr46）：翻译转发站给每句英文加编号、译文保留编号（main/trSentNo.ts），
// 收回来时记下每句英文对哪几句中文（TrPair.g）。有 g 的段照它对，不再猜；没有的（旧页、模型丢了编号）照按句长加数句号。

export type Span = [number, number]

/** 一组对应：英文第几句、中文第几句（一对一、一对二、二对一、二对二，或者一边是空的） */
export type Group = [number[], number[]]

/**
 * 一段的英文和中文（BabelDOC 交给翻译服务的那一段、收回的译文），p 是在第几页（跨栏、跨页的段没有）。
 * g 是翻译时按句编号记下的对应（下标是 splitEn(en)、splitZh(zh) 的第几句）；没有 g 的段按句长对齐。
 */
export interface TrPair {
  p?: number
  en: string
  zh: string
  g?: Group[]
}

// ---- BabelDOC 的段落记录 ----

// BabelDOC 给翻译服务的记号：样式标签、加粗、代码标签和公式、引用号的占位 {v1}
const TR_MARK = /<\/?style[^>]*>|<\/?(?:b|code)>|\{v\d+\}/y

/**
 * 去掉 BabelDOC 的记号、空白并成一个、去头尾空白；at[i] 是结果第 i 个字在原文里的位置（翻译时按句编号往原文里插编号用）
 */
export function cleanMap(s: string): { clean: string; at: number[] } {
  let clean = ''
  const at: number[] = []
  let space = -1
  for (let i = 0; i < s.length; ) {
    TR_MARK.lastIndex = i
    const m = TR_MARK.exec(s)
    if (m) {
      i += m[0].length
      continue
    }
    if (/\s/.test(s[i])) {
      if (space < 0) space = i
    } else {
      if (space >= 0 && clean) (clean += ' '), at.push(space)
      space = -1
      clean += s[i]
      at.push(i)
    }
    i++
  }
  return { clean, at }
}

/** 去掉 BabelDOC 给翻译服务的记号：样式标签、加粗、代码标签和公式、引用号的占位 {v1} */
export const cleanTr = (s: string): string => cleanMap(s).clean

type RawPara = { input?: unknown; output?: unknown }
type RawGroup = { paragraph?: unknown }

/**
 * BabelDOC 的 translate_tracking.json → 每段的英文、中文。page 里一项是一页（按翻的页从小到大），
 * 跨栏（cross_column）、跨页（cross_page）的段不知道在哪页。页数和这批的页数对不上时都不记页。
 * 不认得的写法返回 []（BabelDOC 换了版本，退回段竖线）。
 */
export function trackingPairs(raw: unknown, pages: number[]): TrPair[] {
  if (!raw || typeof raw !== 'object') return []
  const r = raw as { page?: unknown; cross_column?: unknown; cross_page?: unknown }
  const list = (v: unknown): RawGroup[] => (Array.isArray(v) ? (v as RawGroup[]) : [])
  const paras = (g: RawGroup): RawPara[] => (Array.isArray(g?.paragraph) ? (g.paragraph as RawPara[]) : [])
  const sorted = [...pages].sort((a, b) => a - b)
  const perPage = list(r.page)
  const knowPage = perPage.length === sorted.length
  const out: TrPair[] = []
  const add = (x: RawPara, p?: number): void => {
    if (typeof x?.input !== 'string' || typeof x?.output !== 'string') return
    const en = cleanTr(x.input)
    const zh = cleanTr(x.output)
    if (!en || !zh || en === zh) return
    out.push(p === undefined ? { en, zh } : { p, en, zh })
  }
  perPage.forEach((g, i) => paras(g).forEach((x) => add(x, knowPage ? sorted[i] : undefined)))
  for (const g of [...list(r.cross_column), ...list(r.cross_page)]) paras(g).forEach((x) => add(x))
  return out
}

/** 这一批翻好的页换上新的段（老的同页的去掉）；不知道页的按英文去重，新的替旧的 */
export function mergePairs(old: TrPair[], add: TrPair[], pages: number[]): TrPair[] {
  const redone = new Set(pages)
  const fresh = new Set(add.filter((x) => x.p === undefined).map((x) => x.en))
  return [...old.filter((x) => (x.p === undefined ? !fresh.has(x.en) : !redone.has(x.p))), ...add]
}

// ---- 切句、按句长对齐（demo tools/sents.py 的写法） ----

const ABBR = /\b(?:e\.g|i\.e|et al|etc|Fig|Figs|Eq|Eqs|vs|No|no|Ref|Refs|Sec|Dr|Mr|Ms|Prof|approx|resp|cf|Vol|vol|pp|Inc|Ltd|St|Jr|Sr|al|VOL|NO|Aug|Apr|Jan|Feb|Mar|Jun|Jul|Sep|Sept|Oct|Nov|Dec)\.$/

/**
 * 英文每句从第几个字开始（t 是 cleanTr 过的字）：按句号、问号、叹号切（后面跟空白和大写字母、数字、括号、引号才算），
 * 跳过 e.g.、et al.、Fig. 这类缩写、人名首字母和段首单独的列表号（「2.」）。空的字返回 []。
 * BabelDOC 交来的段落有时把句号后面的空格丢了（「…and personality.Our analysis…」）：全小写的词后面的句号紧跟一个大写开头的词也切
 * （「Yannick.Benezeth」这种邮箱里的名字前一个词是大写开头，不切）
 */
export function enStarts(t: string): number[] {
  if (!t.trim()) return []
  const out = [0]
  for (const m of t.matchAll(/[.!?](?:["”’)\]]*)\s+(?=[A-Z(“"[0-9])|(?<=(?:^|\s)\p{Ll}[\p{Ll}-]*\p{Ll})[.!?](?:["”’)\]]*)(?=\p{Lu}\p{Ll})/gu)) {
    const before = t.slice(out[out.length - 1], m.index + 1)
    // 只有一个列表号的不算一句（「2. Different from…」「ii. Second…」前面的号）
    if (ABBR.test(before) || /\b[A-Z]\.$/.test(before) || /^\s*(?:\d{1,2}|[ivx]{1,4})\.$/i.test(before)) continue
    out.push(m.index + m[0].length)
  }
  return out
}

/** 英文切句（切法见 enStarts） */
export function splitEn(text: string): string[] {
  const t = cleanTr(text)
  const at = enStarts(t)
  return at.map((a, i) => t.slice(a, at[i + 1]).trim())
}

/** 中文按「。！？」切，句末的引号、括号跟着前一句 */
export function splitZh(text: string): string[] {
  const t = cleanTr(text)
  return (t.match(/[^。！？]*[。！？]+[”’」』）)]*|[^。！？]+$/g) ?? []).map((s) => s.trim()).filter(Boolean)
}

const MOVES: [number, number, number][] = [
  [1, 1, 0],
  [1, 2, 1.5],
  [2, 1, 1.5],
  [2, 2, 3],
  [1, 0, 6],
  [0, 1, 6]
]
const range = (a: number, b: number): number[] => Array.from({ length: b - a }, (_, i) => a + i)

/** 按句长对齐（Gale-Church）：按这一段中英长度的比例，找两边句子长短最顺的配法 */
export function galeChurch(en: string[], zh: string[]): Group[] {
  const le = en.map((s) => s.length)
  const lz = zh.map((s) => s.replace(/\s/g, '').length)
  const r = (lz.reduce((a, b) => a + b, 0) || 1) / (le.reduce((a, b) => a + b, 0) || 1)
  const n = en.length
  const m = zh.length
  const cost = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity))
  const back = Array.from({ length: n + 1 }, () => new Array<[number, number] | null>(m + 1).fill(null))
  cost[0][0] = 0
  const sum = (xs: number[], a: number, b: number): number => xs.slice(a, b).reduce((x, y) => x + y, 0)
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++) {
      if (cost[i][j] === Infinity) continue
      for (const [di, dj, pen] of MOVES) {
        const a = i + di
        const b = j + dj
        if (a > n || b > m) continue
        const x = sum(le, i, a) * r
        const y = sum(lz, j, b)
        const c = pen + (di && dj ? Math.abs(Math.log((y + 5) / (x + 5))) * 4 : 0)
        if (cost[i][j] + c < cost[a][b]) {
          cost[a][b] = cost[i][j] + c
          back[a][b] = [i, j]
        }
      }
    }
  const out: Group[] = []
  let i = n
  let j = m
  while (i || j) {
    const [pi, pj] = back[i][j]!
    out.push([range(pi, i), range(pj, j)])
    i = pi
    j = pj
  }
  return out.reverse()
}

/** 编号记下的对应和这段切出来的句数合不合：两边每一句都在、只在一组里，组按顺序排 */
export function groupsFit(g: Group[], nEn: number, nZh: number): boolean {
  const seq = (side: 0 | 1, n: number): boolean => {
    const all = g.flatMap((x) => x[side])
    return all.length === n && all.every((v, i) => v === i)
  }
  return g.length > 0 && seq(0, nEn) && seq(1, nZh)
}

/**
 * 每句对到对面哪几句。翻译时按句编号记下了对应（groups，和句数合得上）就照它的。
 * 没有时按句长对齐，第二种办法是数句号：两边句数一样就一句对一句；两种办法给的不一样，这句算对不上（null）。
 * 句数不一样时只有按句长这一种，照它的。对到空的（译文漏了这句）也是 null。
 */
export function sentenceMap(en: string[], zh: string[], from: 'en' | 'zh', groups?: Group[]): (number[] | null)[] {
  const numbered = !!groups && groupsFit(groups, en.length, zh.length)
  const same = en.length === zh.length
  const n = from === 'en' ? en.length : zh.length
  const out: (number[] | null)[] = new Array(n).fill(null)
  for (const [e, z] of numbered ? groups! : galeChurch(en, zh)) {
    const [mine, theirs] = from === 'en' ? [e, z] : [z, e]
    for (const i of mine) out[i] = theirs.length && (numbered || !same || (theirs.length === 1 && theirs[0] === i)) ? theirs : null
  }
  return out
}

// ---- 翻译时按句编号收回来的对应 ----

/** 一段按句编号翻回来的：英文（cleanTr 过的、BabelDOC 交来的原样）、中文（去掉编号、cleanTr 过的）、每句对应 */
export interface NumberedPara {
  en: string
  zh: string
  g: Group[]
}

const noSpace = (s: string): string => s.replace(/\s/g, '')

/**
 * 去掉编号的整段译文 zh（cleanTr 过）和它按编号切成的几截（第 k 截是第 k 句英文的译文）→ 每句英文对哪几句中文。
 * 中文照 splitZh 切句，一截占了哪几句就对哪几句；一句中文跨了两截（两句英文译成了一句）这两句英文合成一组对它。
 * 下面这些算对不上（返回 null，这段照按句长对齐）：截数和英文句数不一样、有空的截、
 * 一组里两边都不止一句或者英文三句以上（并得太多，分不清）、一截的长短和这段中英长度的比例差太远（编号多半放错了句）。
 */
export function numberedGroups(en: string, zh: string, segs: string[]): NumberedPara | null {
  const ens = splitEn(en)
  if (ens.length !== segs.length || !segs.length) return null
  if (segs.some((x) => !/[\p{L}\p{N}]/u.test(cleanTr(x)))) return null
  const zhs = splitZh(zh)
  // 每截、每句中文在「去掉空白的中文」里的起止
  const spans = (xs: string[]): [number, number][] => {
    let k = 0
    return xs.map((x) => {
      const n = noSpace(x).length
      return [k, (k += n)]
    })
  }
  const segAt = spans(segs.map(cleanTr))
  const zhAt = spans(zhs)
  if (noSpace(cleanTr(segs.join(''))) !== noSpace(zhs.join('')) || noSpace(zh) !== noSpace(zhs.join(''))) return null
  // 连在一起的（一截和它碰到的中文句）并成一组
  const g: Group[] = []
  for (let i = 0; i < segs.length; i++) {
    const hit = zhAt.flatMap(([a, b], j) => (a < segAt[i][1] && b > segAt[i][0] ? [j] : []))
    const last = g[g.length - 1]
    if (last && hit.length && last[1].includes(hit[0])) {
      last[0].push(i)
      for (const j of hit) if (!last[1].includes(j)) last[1].push(j)
    } else g.push([[i], hit])
  }
  if (g.some(([e, z]) => e.length >= 3 || (e.length > 1 && z.length > 1))) return null
  // 长短：一组中文的字数和按这段比例算出来的差 3 倍以上（英文够 40 个字才看，作者单位、标题这种短句不看）
  const enLen = (is: number[]): number => is.reduce((n, i) => n + ens[i].length, 0)
  const zhLen = (js: number[]): number => js.reduce((n, j) => n + noSpace(zhs[j]).length, 0)
  const r = noSpace(zh).length / (ens.reduce((n, s) => n + s.length, 0) || 1)
  for (const [e, z] of g) {
    const want = enLen(e) * r
    if (enLen(e) >= 40 && (zhLen(z) > want * 3 || zhLen(z) < want / 3)) return null
  }
  return groupsFit(g, ens.length, zhs.length) ? { en, zh, g } : null
}

/** 这批 BabelDOC 段落记录里的段，按句编号收回来过的（英文、中文都一样的那一段）带上对应 */
export function attachGroups(pairs: TrPair[], got: NumberedPara[]): TrPair[] {
  if (!got.length) return pairs
  return pairs.map((x) => {
    const hit = got.find((n) => n.en === x.en && n.zh === x.zh && groupsFit(n.g, splitEn(x.en).length, splitZh(x.zh).length))
    return hit ? { ...x, g: hit.g } : x
  })
}

// ---- 页面文字的统一写法 ----

// 引用号：译文里是占位，页面上印着「[12]」「[3, 4]」「[5–7]」「[6], [7],[8]」（空白、连字符已经去掉；跟着的逗号一起去掉）
const CITE = /(?:\[\d+(?:[,，–—]\d+)*\][,，]?)+/g

/**
 * 统一写法：去掉空白和连字符、小写、兼容字换成标准字（BabelDOC 的字体里有些汉字在文字层里是长得一样的「康熙部首」字，
 * 「⽤」和「用」；连字「ﬁ」拆成 fi），再去掉引用号。at[i] 是第 i 个字在原文字里的位置（UTF-16 下标），界面拿它换回文字层的位置。
 */
export function flatWithMap(text: string): { flat: string; at: number[] } {
  let flat = ''
  const at: number[] = []
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!
    const ch = String.fromCodePoint(cp)
    if (!/[\s\-‐]/.test(ch)) {
      for (const c of ch.normalize('NFKC').toLowerCase()) {
        if (/[\s\-‐]/.test(c)) continue
        flat += c
        for (let k = 0; k < c.length; k++) at.push(i)
      }
    }
    i += ch.length
  }
  // 去掉引用号（flat 和 at 一起删）
  const cites = [...flat.matchAll(CITE)]
  if (!cites.length) return { flat, at }
  let f = ''
  const a: number[] = []
  let k = 0
  for (const m of cites) {
    f += flat.slice(k, m.index)
    a.push(...at.slice(k, m.index))
    k = m.index + m[0].length
  }
  return { flat: f + flat.slice(k), at: [...a, ...at.slice(k)] }
}

export const flatten = (s: string): string => flatWithMap(s).flat

/** 在 flat 里 from 之后找 piece：先原样找，找不到再看头 6 个字、尾 6 个字（段首放大的字母、排进句中的引用号会让原样找不到） */
export function locate(flat: string, piece: string, from = 0, within = Infinity): Span | null {
  if (piece.length < 2) return null
  const i = flat.indexOf(piece, from)
  if (i >= 0 && i - from <= within) return [i, i + piece.length]
  const k = 6
  if (piece.length < 2 * k + 2) return null
  for (let h = flat.indexOf(piece.slice(0, k), from); h >= 0 && h - from <= within; h = flat.indexOf(piece.slice(0, k), h + 1)) {
    const t = flat.indexOf(piece.slice(-k), h + k)
    if (t >= 0 && t + k - h <= piece.length * 1.5) return [h, t + k]
  }
  return null
}

// 段里前后两句在页面文字里最多隔多远（中间排着页眉、图注、脚注）
const GAP = 300
// 第一句在整页里找时至少要这么长，免得短句子碰巧在别处找到
const ANCHOR = 10

/** 一段的每一句在页面文字里的位置：第一句在整页找，后面的紧跟着前一句找；找不到的是 null。只有一句的段（标题）短的也在整页找 */
export function placeSentences(flat: string, sents: string[]): (Span | null)[] {
  let cursor = -1
  return sents.map((s) => {
    const f = flatten(s)
    const hit = cursor < 0 ? (f.length >= (sents.length === 1 ? 4 : ANCHOR) ? locate(flat, f) : null) : locate(flat, f, cursor, GAP)
    if (hit) cursor = hit[1]
    return hit
  })
}

const overlap = (a: Span, b: Span): number => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]))

/** 对面要标的：对上的句子在对面页面文字里的位置、这段在对面的范围（画段竖线用，找不到是 null），有没有对不上的部分 */
export interface Counterpart {
  spans: Span[]
  para: Span | null
  partial: boolean
}

/**
 * 一边页面上 [a0, a1) 这一处（划线）对到对面哪几句。
 * fromFlat、toFlat 是两页统一写法后的文字，from 是划线所在的那一边（原页是 en，译页是 zh）。
 * 找不到划线在哪一段时返回 null（界面按位置画竖线）。
 */
export function counterpart(fromFlat: string, toFlat: string, pairs: TrPair[], from: 'en' | 'zh', span: Span): Counterpart | null {
  const to = from === 'en' ? 'zh' : 'en'
  const split = (x: TrPair, side: 'en' | 'zh'): string[] => (side === 'en' ? splitEn(x.en) : splitZh(x.zh))
  // 划线落在哪一段：这段找得到的句子和划线重叠最多的
  let best: { pair: TrPair; mine: string[]; placed: (Span | null)[]; hit: number } | null = null
  for (const pair of pairs) {
    const mine = split(pair, from)
    const placed = placeSentences(fromFlat, mine)
    const hit = placed.reduce((n, s) => n + (s ? overlap(s, span) : 0), 0)
    if (hit > 0 && (!best || hit > best.hit)) best = { pair, mine, placed, hit }
  }
  if (!best) return null
  const theirs = split(best.pair, to)
  const map = sentenceMap(from === 'en' ? best.mine : theirs, from === 'en' ? theirs : best.mine, from, best.pair.g)
  const there = placeSentences(toFlat, theirs)
  const found = there.filter((s): s is Span => !!s)
  const para: Span | null = found.length ? [Math.min(...found.map((s) => s[0])), Math.max(...found.map((s) => s[1]))] : null
  // 划线盖到的句子（只沾一两个字的不算，拖选时容易多带一点）；划线里不在任何一句里的字多于 3 个，也算有对不上的
  const len = span[1] - span[0]
  const touched = best.placed.flatMap((s, i) => (s && overlap(s, span) >= Math.min(3, len, s[1] - s[0]) ? [i] : []))
  const inside = best.placed.reduce((n, s) => n + (s ? overlap(s, span) : 0), 0)
  let partial = len - inside > 3 || !touched.length
  const want = new Set<number>()
  for (const i of touched) {
    const m = map[i]
    if (!m || m.some((j) => !there[j])) partial = true
    else m.forEach((j) => want.add(j))
  }
  const spans = [...want].sort((a, b) => a - b).map((j) => there[j]!)
  return { spans, para, partial }
}
