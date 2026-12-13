// 综述对比表（学术 AI 的一种会话）：几篇论文一行一篇，列是问题、方法、结果、局限和你的批注；
// 另外两种看法是论文之间的「关系」和同一种数字的「指标」。这里是不碰 AI、不碰数据库的部分，能单测：
// 原文句子在哪一页、一篇论文在哪些句子里提到另一篇、关系图怎么排。

export const BASE_COLS = ['q', 'm', 'r', 'l'] as const
export const NOTE_COL = 'n'

export interface MatrixCol {
  id: string // q m r l 是固定的四列；用户加的列是 c1、c2…
  name: string
  ask?: string // 用户加的列：要 AI 填什么
}

/** 一格：AI 写的一句话，和原文里支撑它的那一句 */
export interface Cell {
  text: string
  quote: string // 原文原句（英文），找不到出处时是空的
  zh: string // 原句的译文
  page: number | null
  found: boolean // 原句在全文里一字不差地找到了
  inferred?: boolean // 原文没有直接说，AI 推断的
}

export interface Metric {
  name: string
  value: number
  unit: string
  what: string // 测的是什么
  cond: string // 条件：位宽、数据集、近似与否
  quote: string
  page: number | null
  found: boolean
}

export interface MatrixRow {
  paperId: string
  status: 'queued' | 'running' | 'done' | 'failed'
  error?: string
  cells: Record<string, Cell>
  metrics: Metric[]
}

export type RelKind = 'base' | 'cmp' | 'bad'

/** 一条关系：from（后一篇）怎么说 to（前一篇）。a 是 from 里提到 to 的原句，b 是 to 那边被说到的那一格 */
export interface Relation {
  id: string
  from: string
  to: string
  kind: RelKind
  label: string
  a: { quote: string; zh: string; page: number | null }
  b: { col: string; quote: string; zh: string; page: number | null }
}

export interface MetricGroup {
  name: string
  unit: string
  better: 'lower' | 'higher'
  rows: { paperId: string; value: number; ok: boolean; note: string; what: string; quote: string; page: number | null; found: boolean }[]
}

export type Org = 'evo' | 'method' | 'problem'
export interface OutlineItem {
  h: string
  cells: string[]
}
/** 段落里的一句：t 带句末标点，不带引用号；cites 是论文 id；src 是它用到的格子（或关系、灵感）；
 *  pages：这句原样引了某篇的原句（直接引的灵感），引用带上页码 */
export interface Sentence {
  t: string
  cites: string[]
  src: string[]
  pages?: Record<string, number>
}
export interface SentenceCheck {
  ok: boolean
  why: string
}
export interface Draft {
  org: Org
  lang: 'zh' | 'en'
  outline: OutlineItem[]
  sentences: Sentence[] | null
  checks: SentenceCheck[] | null
}

export interface MatrixState {
  cols: MatrixCol[]
  rows: MatrixRow[]
  relations: Relation[] | null
  relStatus: 'none' | 'running' | 'done' | 'failed'
  relError?: string
  metrics: MetricGroup[] | null
  metStatus: 'none' | 'running' | 'done' | 'failed'
  metError?: string
  selected: string[]
  draft: Draft | null
}

/** 「你的批注」那一列：这篇论文里写了批注或打了标签的标注 */
export interface NoteItem {
  annId: string
  text: string
  note: string
  label: 'confused' | 'doubt' | null
  page: number | null
}

/** 格子的编号：论文 id 加列，比如 0XKDlhHO:m；关系是 rel:<id> */
export const cellId = (paperId: string, col: string): string => `${paperId}:${col}`
export const splitCell = (id: string): { paperId: string; col: string } => {
  const i = id.lastIndexOf(':')
  return { paperId: id.slice(0, i), col: id.slice(i + 1) }
}
export const relCellId = (relId: string): string => `rel:${relId}`
export const isRel = (id: string): boolean => id.startsWith('rel:')
/** 「写一段」里加进来的灵感：idea:<灵感 id> */
export const ideaCellId = (ideaId: string): string => `idea:${ideaId}`
export const isIdea = (id: string): boolean => id.startsWith('idea:')

// —— 原文定位 ——

/** 比对用：统一连字、去掉一切非字母数字（换行、断字的连字符、空格都不算） */
export function squash(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/** 原句在第几页（从 1 起）：整句找，找不到再用开头和结尾各 60 个字符找；hint 那一页先找 */
export function findQuote(pages: string[], quote: string, hint: number | null = null): number | null {
  const q = squash(quote)
  if (q.length < 12) return null
  const sq = pages.map(squash)
  const order = [...(hint && hint >= 1 && hint <= pages.length ? [hint - 1] : []), ...sq.map((_, i) => i)]
  for (const i of order) if (sq[i].includes(q)) return i + 1
  // 跨页的句子、模型改了中间几个字：开头和结尾都对得上才算
  if (q.length >= 80) {
    const head = q.slice(0, 60)
    const tail = q.slice(-60)
    for (const i of order) {
      const here = sq[i] + (sq[i + 1] ?? '')
      if (here.includes(head) && here.includes(tail)) return i + 1
    }
  }
  return null
}

/** 粗分句：句号、问号、叹号后面跟空白和大写字母或方括号 */
export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z[(])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20)
}

/** 句子里的数字引用 [3]、[1, 4]、[5]–[7]、[2-4] 展开成编号 */
export function citeNums(s: string): number[] {
  const out = new Set<number>()
  const re = /\[(\d+(?:\s*[-–,]\s*\d+)*)\](?:\s*[-–]\s*\[(\d+)\])?/g
  for (let m = re.exec(s); m; m = re.exec(s)) {
    for (const part of m[1].split(',')) {
      const [a, b] = part.split(/[-–]/).map((x) => Number(x.trim()))
      if (b && b >= a && b - a < 50) for (let k = a; k <= b; k++) out.add(k)
      else out.add(a)
    }
    if (m[2]) {
      const last = Number(m[1].split(/[-–,]/).pop())
      for (let k = last; k <= Number(m[2]) && k - last < 50; k++) out.add(k)
    }
  }
  return [...out]
}

/** 参考文献表从哪里开始（整篇拼起来的下标）：最后一个 References 标题 */
function refsStart(full: string): number {
  let at = -1
  const re = /\b(?:REFERENCES|References|Bibliography|BIBLIOGRAPHY)\b/g
  for (let m = re.exec(full); m; m = re.exec(full)) at = m.index
  return at > full.length * 0.4 ? at : -1
}

/** 在 A 的参考文献表里找 B（按题目），返回 B 在 A 里的编号 */
export function refNumber(pages: string[], title: string): number | null {
  const full = pages.join('\n')
  const start = refsStart(full)
  if (start < 0) return null
  const refs = full.slice(start)
  // 参考文献表里逐字找题目：在压缩后的文字里找，再换回原文位置前面最近的 [n]
  const want = squash(title).slice(0, 32)
  if (want.length < 12) return null
  let sq = ''
  const pos: number[] = []
  for (let i = 0; i < refs.length; i++) {
    const c = squash(refs[i])
    if (c) {
      sq += c
      for (let k = 0; k < c.length; k++) pos.push(i)
    }
  }
  const at = sq.indexOf(want)
  if (at < 0) return null
  const before = refs.slice(Math.max(0, pos[at] - 400), pos[at])
  const nums = [...before.matchAll(/\[(\d{1,3})\]/g)]
  return nums.length ? Number(nums[nums.length - 1][1]) : null
}

/** 题目里能认出这篇的词：全大写的缩写（MAGIC、SIMPLER）、冒号前的名字（MultPIM） */
export function titleMarks(title: string): string[] {
  const marks = new Set<string>()
  for (const w of title.match(/\b[A-Z][A-Za-z]*[A-Z][A-Za-z]*\b/g) ?? []) if (w.length >= 4 && /[A-Z].*[A-Z]/.test(w) && !/^(IEEE|ACM|DNA|CMOS|DRAM|SRAM)$/.test(w)) marks.add(w)
  const head = /^([^:—–]{3,30})[:—–]/.exec(title)?.[1].trim()
  if (head && !/\s/.test(head)) marks.add(head)
  return [...marks]
}

/** A 的正文里提到 B 的句子：按 B 在 A 参考文献表里的编号，或者 B 的第一作者姓加 et al.，或者题目里的缩写 */
export function mentions(pages: string[], b: { title: string; authors: string[] }, limit = 6): { page: number; text: string }[] {
  const full = pages.join('\n')
  const start = refsStart(full)
  const n = refNumber(pages, b.title)
  const last = b.authors[0] ? b.authors[0].trim().split(/[\s,]+/).filter(Boolean) : []
  const surname = (b.authors[0]?.includes(',') ? last[0] : last[last.length - 1]) ?? ''
  const marks = titleMarks(b.title)
  const hits: { page: number; text: string; score: number; at: number }[] = []
  const seen = new Set<string>()
  const nameRe = surname.replace(/[^A-Za-z-]/g, '').length >= 3 ? new RegExp(`\\b${surname.replace(/[^A-Za-z-]/g, '')}\\s+et\\s+al`, 'i') : null
  let offset = 0
  for (let i = 0; i < pages.length; i++) {
    if (start >= 0 && offset >= start) break
    const body = start >= 0 && offset + pages[i].length > start ? pages[i].slice(0, start - offset) : pages[i]
    offset += pages[i].length + 1
    for (const s of splitSentences(body)) {
      // 编号命中最可靠，其次第一作者姓，题目缩写最弱（别的论文也可能用同一个词）；缩写要都对上才算
      const score = (n !== null && citeNums(s).includes(n) ? 4 : 0) + (nameRe?.test(s) ? 2 : 0) + (marks.length && marks.every((m) => new RegExp(`\\b${m}\\b`).test(s)) ? 1 : 0)
      const k = squash(s)
      if (score && !seen.has(k)) {
        seen.add(k)
        hits.push({ page: i + 1, text: s.length > 400 ? s.slice(0, 400) + '…' : s, score, at: hits.length })
      }
    }
  }
  return hits
    .sort((x, y) => y.score - x.score || x.at - y.at)
    .slice(0, limit)
    .sort((x, y) => x.at - y.at)
    .map(({ page, text }) => ({ page, text }))
}

// —— 关系图怎么排 ——

/** 按年份分栏，从左到右；同一年的上下排开。返回每篇的左上角和整张图的大小 */
export function layoutGraph(nodes: { id: string; year: number | null }[], o = { w: 190, h: 58, gapX: 110, gapY: 64 }): { pos: Record<string, [number, number]>; width: number; height: number; years: { year: number | null; x: number }[] } {
  const years = [...new Set(nodes.map((n) => n.year))].sort((a, b) => (a ?? 9999) - (b ?? 9999))
  const cols = years.map((y) => nodes.filter((n) => n.year === y))
  const tallest = Math.max(1, ...cols.map((c) => c.length))
  const height = tallest * o.h + (tallest - 1) * o.gapY
  const pos: Record<string, [number, number]> = {}
  cols.forEach((col, ci) => {
    const x = ci * (o.w + o.gapX)
    const top = (height - (col.length * o.h + (col.length - 1) * o.gapY)) / 2
    col.forEach((n, ri) => (pos[n.id] = [x, top + ri * (o.h + o.gapY)]))
  })
  return { pos, width: years.length * o.w + (years.length - 1) * o.gapX, height, years: years.map((year, i) => ({ year, x: i * (o.w + o.gapX) })) }
}

/** 从 a 的框边到 b 的框边的一条线（两个框中心连线和框边的交点） */
export function edgeLine(a: [number, number], b: [number, number], w: number, h: number): [number, number, number, number] {
  const ca = [a[0] + w / 2, a[1] + h / 2]
  const cb = [b[0] + w / 2, b[1] + h / 2]
  const clip = (c: number[], d: number[]): [number, number] => {
    const dx = d[0] - c[0]
    const dy = d[1] - c[1]
    const k = Math.min(dx ? w / 2 / Math.abs(dx) : Infinity, dy ? h / 2 / Math.abs(dy) : Infinity)
    return [c[0] + dx * k, c[1] + dy * k]
  }
  const p = clip(ca, cb)
  const q = clip(cb, ca)
  return [p[0], p[1], q[0], q[1]]
}

/** 关系图里一条关系怎么画：线（SVG path）、写着关系的标签的中心（标签画在线和论文框上面） */
export interface RelDraw {
  id: string
  d: string
  /** 线上取的点（查有没有穿过别的论文框、算整张图多大用） */
  pts: [number, number][]
  mx: number
  my: number
}

/**
 * 关系图的线和标签（2026-12-13 task-gnbb0：同一年三篇上下排一栏时，隔一篇的线直穿中间那篇、标签压在它的框底下点不到，
 * 看着像是中间那篇连过去的；两篇互相提到时两个标签叠在一处，下面那个点不到）：
 * - 不同栏、隔壁：从两个框相对的那条边的中点连直线（不会经过同一栏别的框）。
 * - 不同栏、隔了一栏以上：从上面绕过去，一条比一条高；框是那一栏最上面的从框顶出发，不是的从朝对方那条边的中点出发。
 * - 同一栏：上下挨着的连竖线；隔了一篇以上的从框右边绕过去，不穿过中间那篇。
 * - 同一对论文两条（两个方向都有）：隔壁两栏画成上下两条平行线；同一栏一条从框左边绕、一条从框右边绕。
 * - 标签压在自己那条线上：先放线的正中，压到论文框、框下面那行「有质疑」、别的标签或别的线时，沿着这条线挪到线上别的空处
 *   （贴着框时线可以穿过标签靠边的那一头）；整条线上都没有空处才离开线（tw：每个标签的宽）。
 */
export function relLayout(
  rels: { id: string; from: string; to: string; tw: number }[],
  g: { pos: Record<string, [number, number]> },
  w: number,
  h: number,
  noted: (paperId: string) => boolean = () => false
): RelDraw[] {
  const ids = Object.keys(g.pos)
  const colOf = (id: string): number => g.pos[id][0]
  const above = (id: string): boolean => ids.some((o) => o !== id && colOf(o) === colOf(id) && g.pos[o][1] < g.pos[id][1])
  const between = (a: string, b: string): boolean => {
    const [lo, hi] = [g.pos[a][1], g.pos[b][1]].sort((x, y) => x - y)
    return ids.some((o) => colOf(o) === colOf(a) && g.pos[o][1] > lo && g.pos[o][1] < hi)
  }
  // 线上取 41 个点：标签沿线挪、查别的线压没压都用它
  const N = 40
  const quad = (x1: number, y1: number, cx: number, cy: number, x2: number, y2: number): Omit<RelDraw, 'id'> => {
    const pts = Array.from({ length: N + 1 }, (_, i): [number, number] => {
      const t = i / N
      return [(1 - t) ** 2 * x1 + 2 * (1 - t) * t * cx + t * t * x2, (1 - t) ** 2 * y1 + 2 * (1 - t) * t * cy + t * t * y2]
    })
    return { d: `M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}`, pts, mx: (x1 + 2 * cx + x2) / 4, my: (y1 + 2 * cy + y2) / 4 }
  }
  const straight = (x1: number, y1: number, x2: number, y2: number): Omit<RelDraw, 'id'> => ({
    d: `M${x1} ${y1}L${x2} ${y2}`,
    pts: Array.from({ length: N + 1 }, (_, i): [number, number] => [x1 + ((x2 - x1) * i) / N, y1 + ((y2 - y1) * i) / N]),
    mx: (x1 + x2) / 2,
    my: (y1 + y2) / 2
  })
  // 同一栏从框的一边绕过去（side 1 右、-1 左），一条比一条往外
  const sides = { 1: 0, [-1]: 0 } as Record<number, number>
  // 绕出去的弧记下怎么重画：标签在弧上找不到空处时换一个弧度再找（bulge：比原来多绕或少绕几像素）
  const redo = new Map<string, (bulge: number) => Omit<RelDraw, 'id'>>()
  const around = (id: string, a: [number, number], b: [number, number], side: 1 | -1): Omit<RelDraw, 'id'> => {
    const x = side > 0 ? a[0] + w : a[0]
    const out = 150 + 40 * sides[side]++
    const make = (bulge: number): Omit<RelDraw, 'id'> => quad(x, a[1] + h / 2, x + side * (out + bulge), (a[1] + b[1]) / 2 + h / 2, x, b[1] + h / 2)
    redo.set(id, make)
    return make(0)
  }
  const key = (r: { from: string; to: string }): string => [r.from, r.to].sort().join(' ')
  const count = new Map<string, number>()
  for (const r of rels) count.set(key(r), (count.get(key(r)) ?? 0) + 1)
  const seen = new Set<string>()
  let arc = 0
  const draws = rels.map((r): RelDraw => {
    const [ax, ay] = g.pos[r.from]
    const [bx, by] = g.pos[r.to]
    const pair = key(r)
    // 两篇互相提到：-1 / 1 各占一边；只有一条是 0
    const bend = (count.get(pair) ?? 1) > 1 ? (seen.has(pair) ? 1 : -1) : 0
    seen.add(pair)
    if (ax === bx) {
      if (bend) {
        // 一条从左边、一条从右边绕；哪边已经挤（这两篇上下这一段里有连到隔壁那栏的线、或已经有绕出去的弧）就让给另一边，两边一样挤时左右各一条
        const cols = [...new Set(ids.map(colOf))].sort((x, y) => x - y)
        const ci = cols.indexOf(ax)
        const [top, bottom] = [Math.min(ay, by), Math.max(ay, by) + h]
        const inSpan = (e: string): boolean => colOf(e) === ax && g.pos[e][1] + h > top && g.pos[e][1] < bottom
        const load = (sd: number): number =>
          sides[sd] + (cols[ci + sd] === undefined ? 0 : rels.filter((o) => [o.from, o.to].some(inSpan) && [o.from, o.to].some((e) => colOf(e) === cols[ci + sd])).length)
        const [l, rr] = [load(-1), load(1)]
        const sd: 1 | -1 = l === rr ? (bend as 1 | -1) : l < rr ? -1 : 1
        return { id: r.id, ...around(r.id, g.pos[r.from], g.pos[r.to], sd) }
      }
      if (between(r.from, r.to)) return { id: r.id, ...around(r.id, g.pos[r.from], g.pos[r.to], 1) }
      const [x1, y1, x2, y2] = edgeLine(g.pos[r.from], g.pos[r.to], w, h)
      return { id: r.id, ...straight(x1, y1, x2, y2) }
    }
    const right = bx > ax
    // 朝对方那条边的中点
    const facing = (x: number, y: number, toRight: boolean): [number, number] => [toRight ? x + w : x, y + h / 2]
    const lo = Math.min(ax, bx)
    const hi = Math.max(ax, bx)
    const midCols = [...new Set(ids.map(colOf))].filter((x) => x > lo && x < hi)
    if (!midCols.length) {
      const [x1, y1] = facing(ax, ay, right)
      const [x2, y2] = facing(bx, by, !right)
      // 互相提到：两条平行线，一条往上挪 14、一条往下挪 14（都还在框的边里）
      const off = bend * 14
      return { id: r.id, ...straight(x1, y1 + off, x2, y2 + off) }
    }
    // 从上面绕：顶比两头和中间几栏所有框都高
    const top = Math.min(...ids.filter((o) => colOf(o) >= lo && colOf(o) <= hi).map((o) => g.pos[o][1]))
    const k = arc++
    const from: [number, number] = above(r.from) ? facing(ax, ay, right) : [ax + w / 2 + (right ? 20 : -20) + (right ? 14 : -14) * k, ay]
    const to: [number, number] = above(r.to) ? facing(bx, by, !right) : [bx + w / 2 + (right ? -20 : 20) + (right ? -14 : 14) * k, by]
    // 两头的框比中间几栏低时，弧的两肩也要高过中间那几栏的框顶
    let cy = top - 70 - 56 * k
    const overMid = (q: Omit<RelDraw, 'id'>): boolean => q.pts.some(([x, y]) => midCols.some((c) => x > c - 6 && x < c + w + 6) && y > top - 16)
    let q = quad(from[0], from[1], (from[0] + to[0]) / 2, cy, to[0], to[1])
    for (let i = 0; i < 20 && overMid(q); i++) q = quad(from[0], from[1], (from[0] + to[0]) / 2, (cy -= 30), to[0], to[1])
    return { id: r.id, ...q }
  })
  // 标签放哪：别压到论文框（连同框下面那行「有质疑」）、前面的标签；最好也不压别的线
  const boxes = ids.map((id) => [g.pos[id][0], g.pos[id][1], w, h + (noted(id) ? 30 : 0)])
  const placed: number[][] = []
  const hit = (x: number, y: number, bw: number): boolean =>
    [...boxes, ...placed].some(([bx, by, ww, hh]) => x - bw / 2 < bx + ww + 3 && x + bw / 2 > bx - 3 && y - 13 < by + hh + 3 && y + 13 > by - 3)
  // 短的线先放：它上面能放标签的地方少，长的弧线让着它
  const len = (d: RelDraw): number => d.pts.reduce((n, p, k) => (k ? n + Math.hypot(p[0] - d.pts[k - 1][0], p[1] - d.pts[k - 1][1]) : 0), 0)
  const order = draws.map((_, i) => i).sort((a, b) => len(draws[a]) - len(draws[b]))
  const out: RelDraw[] = [...draws]
  for (const i of order) out[i] = place(draws[i], i)
  return out
  function place(d0: RelDraw, i: number): RelDraw {
    // 绕出去的弧：这一弧度上没有空处，换几个弧度再找；都不行用原来的
    for (const bulge of redo.has(d0.id) ? [0, -40, 40, -70, 80, 120] : [0]) {
      const d = bulge ? { ...d0, ...redo.get(d0.id)!(bulge) } : d0
      const got = spot(d, i, true)
      if (got) return got
    }
    return spot(d0, i, false)!
  }
  function spot(d: RelDraw, i: number, strict: boolean): RelDraw | null {
    const bw = rels[i].tw
    const others = draws.filter((_, j) => j !== i).flatMap((o) => o.pts)
    const onLine = (x: number, y: number): boolean => others.some(([px, py]) => Math.abs(px - x) < bw / 2 + 2 && Math.abs(py - y) < 15)
    // 沿着自己这条线：从正中往两头，挪到线上最近的空处。标签始终压在自己的线上：线穿过标签的正中，
    // 或者（贴着框、边上挤的时候）穿过标签靠左、靠右、靠上、靠下的那一头
    const slide: [number, number][] = [[0, 0], [bw / 2 - 10, 0], [-(bw / 2 - 10), 0], [0, 8], [0, -8]]
    const along = d.pts
      .map((p, k): [[number, number], number] => [p, Math.abs(k - N / 2)])
      .filter(([, far]) => far < N / 2 - 1) // 两头贴着论文框的那一小段不放
      .sort((a, b) => a[1] - b[1])
      .flatMap(([p]) => slide.map(([sx, sy]): [number, number] => [p[0] + sx, p[1] + sy]))
    const free = (p: [number, number]): boolean => !hit(p[0], p[1], bw)
    // 线上没有空处（比如上下挨着的两篇中间那一小段）才离开线，上下、左右找近的
    const near = [30, -30, 60, -60, 90, -90, 120, -120]
      .flatMap((sy) => [0, bw / 2 + 12, -(bw / 2 + 12)].map((sx): [number, number] => [d.mx + sx, d.my + sy]))
      .sort((a, b) => Math.abs(a[0] - d.mx) + Math.abs(a[1] - d.my) - Math.abs(b[0] - d.mx) - Math.abs(b[1] - d.my))
    const onOwn = along.find((p) => free(p) && !onLine(p[0], p[1])) ?? along.find(free)
    if (strict && !onOwn) return null
    const [x, y] = onOwn ?? near.find(free) ?? [d.mx, d.my]
    placed.push([x - bw / 2, y - 13, bw, 26])
    return { ...d, mx: x, my: y }
  }
}
