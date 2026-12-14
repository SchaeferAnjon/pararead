/**
 * 白板手写转成文字（task-276m4，2026-12-14 用户选方向 A「选中就转」；识别评估 queue/41mg 第五节）：识别出的字是白板 md 里一张普通的卡，
 * 放在空白处（文末一行位置 + 正文，appendFree，和 AI 往白板上加卡同一个函数；生来在空白处，位置行带 free=1），位置行上多记一项它来自哪几组笔迹：
 *
 *   <!-- card id=d7 x=860 y=312 free=1 ink-from=k2m9q4ta,x8d0p2lm -->
 *   牛二 $F = ma$
 *
 * - ink-from：这块手写所在的组号（笔迹.ink 组行的 g），逗号隔开、不带空格（值不用加引号）。记组号不记笔号：擦断一笔（splitInk）剩下的几段换新笔号、
 *   组号不变；只有「从一组里挑几笔挪走」才另起一组。
 * - ink-strokes：只选了一组里的几笔时，再记选中的那几笔（笔号，逗号隔开）。整组选的不写。
 * - ink-sig：转的时候那几笔的指纹（笔号排好序算的 8 位十六进制，inkSig）。整块白板一下转时，一组手写有一张整组转的卡、指纹和现在这组的笔对得上才算转过；
 *   后来在这一组里补写了几笔、擦断了几笔（笔号变了）就再转一张（不替换原来那张：转出来以后用户可能改过字）。挪、改色不改笔号，不重转。
 *   旧的卡没有这一项，照旧当转过。
 * - 笔迹文件一个字节不动（识别出的字不写进 笔迹.ink），原来的笔迹一笔不动。
 * - 不记识别引擎、版本、置信度：转出来以后用户会改字，重认会冲掉用户的改动。
 * - 来源找不到（那几组删了、别的设备删了）时这张就是一张普通的卡。不用 ink=1：那个是「这张卡上挂着手写」（inkCardId）。
 * - 旧版本打开不丢：位置行上认不出的属性 Mac（doc-board.ts 读进 attrs、写回带上）、iPad（DocBoard.swift extraOf）都原样留着。
 * 搜索（正文就是 md）、[[白板#^d7]]（cite.ts boardCardOf）、AI 读白板（board_list）都是现成的。
 * 不依赖 Electron（iPad 版 DocBoard.swift 照这一份移植）。
 */
import { appendFree, type BoardBox, type DocBoard, freshId, splitDoc, unitId } from './doc-board'
import { type InkDoc, inkStrokes, parseInk } from './ink'

export const INK_FROM = 'ink-from'
export const INK_STROKES = 'ink-strokes'
export const INK_SIG = 'ink-sig'

/** 一张卡来自哪几组笔迹（strokes 空 = 整组） */
export interface InkSource {
  groups: string[]
  strokes: string[]
  /** 转的时候那几笔的指纹（inkSig）；旧的卡没有 */
  sig?: string
}

/** 这几组现在的笔号（笔迹文件里的；convertedGroups 的 strokesOf 用） */
export function groupStrokeIds(ink: string | InkDoc, groups: readonly string[]): string[] {
  const doc = typeof ink === 'string' ? parseInk(ink) : ink
  const want = new Set(groups)
  return inkStrokes(doc)
    .filter((s) => want.has(s.g))
    .map((s) => s.id)
}

/** 几笔的指纹：笔号排好序、逗号连起来的 FNV-1a 32 位，8 位十六进制 */
export function inkSig(strokeIds: Iterable<string>): string {
  let h = 0x811c9dc5
  for (const ch of [...strokeIds].sort().join(',')) {
    h ^= ch.charCodeAt(0)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** 编号只认字母数字（iPad、Mac 写的都是 8 位 [0-9a-z]，inkId）：写进位置行不用加引号 */
const ID = /^[0-9A-Za-z_-]{1,40}$/
const ids = (v: string | undefined) => (v ?? '').split(',').filter((x) => ID.test(x))

/** 位置行上的 ink-from、ink-strokes；没有 ink-from（或一个合法编号都没有）是 null */
export function inkSourceOf(attrs: Readonly<Record<string, string>> | undefined): InkSource | null {
  const groups = ids(attrs?.[INK_FROM])
  const sig = attrs?.[INK_SIG]
  return groups.length ? { groups, strokes: ids(attrs?.[INK_STROKES]), ...(sig && /^[0-9a-f]{8}$/.test(sig) ? { sig } : {}) } : null
}

/** 写进位置行的那两项 */
export function inkSourceAttrs(src: InkSource): Record<string, string> {
  const groups = src.groups.filter((x) => ID.test(x))
  if (!groups.length) throw new Error('手写来源没有组号')
  const strokes = src.strokes.filter((x) => ID.test(x))
  return { [INK_FROM]: groups.join(','), ...(strokes.length ? { [INK_STROKES]: strokes.join(',') } : {}), ...(src.sig && /^[0-9a-f]{8}$/.test(src.sig) ? { [INK_SIG]: src.sig } : {}) }
}

/**
 * 识别出的字整理成一张卡的正文（白板按空行切卡、「# 」起一列、「---」是列里的空隙，这几样不能让它们出现）：
 * 去掉包着的 ``` 代码块、行尾空白；空行去掉（多行用单个换行连起来）；整块只有一个单独成行的公式（$$…$$ 或 \[…\]）写成 `$$…$$` 一行，
 * 成一张公式卡；行首的「#」「---」「<!--」前面加 \ 当普通字。没字返回空串
 */
export function inkTextBody(raw: string): string {
  let s = raw.replace(/\r\n?/g, '\n').trim()
  const fence = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(s)
  if (fence) s = fence[1]!.trim()
  const lines = s
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.trim())
  if (!lines.length) return ''
  const whole = lines.join('\n')
  const display = /^\$\$([\s\S]+?)\$\$$/.exec(whole) ?? /^\\\[([\s\S]+?)\\\]$/.exec(whole)
  if (display && !display[1]!.includes('$$')) return `$$${display[1]!.replace(/\s*\n\s*/g, ' ').trim()}$$`
  return lines
    .map((l) => {
      const t = l.trimStart()
      if (/^#{1,6}(\s|$)/.test(t) || /^(-{3,}|\*{3,}|_{3,})$/.test(t.replace(/\s/g, '')) || t.startsWith('<!--')) return '\\' + t
      // 一行单独的 $$…$$ 夹在别的字中间：照行内公式写，整块还是一张卡
      const m = /^\$\$(.+)\$\$$/.exec(t)
      return m ? `$${m[1]!.trim()}$` : l
    })
    .join('\n')
}

/**
 * 加一张转出来的卡：放在空白处 at（文末带一行位置，位置行上记来源）。返回新的全文和这张卡的编号。
 * 整理后的正文切出来不是一张卡（不该有，inkTextBody 已经挡掉）时抛错，不往文件里写半截
 */
export function addInkText(text: string, raw: string, at: { x: number; y: number }, src: InkSource): { text: string; id: string; body: string } {
  const body = inkTextBody(raw)
  if (!body) throw new Error('没有识别出文字')
  const id = freshId(text)
  const next = appendFree(text, body, Math.max(0, at.x), Math.max(0, at.y), inkSourceAttrs(src))
  const mine = splitDoc(next).placed.filter((u) => u.place?.id === id)
  if (mine.length !== 1 || mine[0]!.text.trim() !== body) throw new Error('识别结果无法写成一张卡片')
  return { text: next, id, body }
}

/**
 * 已经转过的组（组号 → 那张卡的编号）：一张整组转的卡（没有 ink-strokes）的 ink-from 记着它，而且这几组现在的笔和转的时候一样
 * （strokesOf 给了就比 ink-sig：这几组现在的笔号算出的指纹；卡上没有指纹的旧卡照旧算转过）。只转了一组里几笔的卡不算这一组转过
 */
export function convertedGroups(board: DocBoard, strokesOf?: (groups: readonly string[]) => string[]): Map<string, string> {
  const out = new Map<string, string>()
  const units = [...board.placed, ...board.columns.flatMap((c) => c.cards)]
  for (const u of units) {
    const src = inkSourceOf(u.attrs)
    const id = unitId(u)
    if (!src || !id || src.strokes.length) continue
    if (strokesOf && src.sig && inkSig(strokesOf(src.groups)) !== src.sig) continue
    for (const g of src.groups) if (!out.has(g)) out.set(g, id)
  }
  return out
}

// ---------------------------------------------------------------- 分块

/** 一笔（或一组）在白板上占的地方；group：它在哪一组 */
export interface InkPiece {
  group: string
  box: BoardBox
}

export interface InkBlock {
  box: BoardBox
  /** 块里的组号（按第一次出现的先后） */
  groups: string[]
  /** 几笔（几个 piece） */
  strokes: number
}

const gapOf = (a: BoardBox, b: BoardBox) => Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w), a.y - (b.y + b.h), b.y - (a.y + a.h))
const unionOf = (a: BoardBox, b: BoardBox): BoardBox => {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

/**
 * 手写分块：离得近的（隔得不到 gap，默认 150）并成一块，按笔数从多到少。AI 读白板（board-ink.ts 的 regions）和「手写转成文字」整块白板一下转
 * （一块一张卡）用同一份，AI 看到的几块和转出来的几张卡对得上
 */
export function inkBlocks(pieces: readonly InkPiece[], gap = 150): InkBlock[] {
  let blocks = pieces.map((p) => ({ box: p.box, groups: [p.group], strokes: 1 }))
  for (let merged = true; merged; ) {
    merged = false
    const next: InkBlock[] = []
    for (const b of blocks) {
      const hit = next.find((x) => gapOf(x.box, b.box) < gap)
      if (hit) {
        hit.box = unionOf(hit.box, b.box)
        for (const g of b.groups) if (!hit.groups.includes(g)) hit.groups.push(g)
        hit.strokes += b.strokes
        merged = true
      } else next.push({ box: b.box, groups: [...b.groups], strokes: b.strokes })
    }
    blocks = next
  }
  return blocks.sort((a, b) => b.strokes - a.strokes)
}

// ---------------------------------------------------------------- 放在哪

/** 转出来的卡离手写多远 */
export const INK_CARD_GAP = 24

/**
 * 转出来的卡放在哪（设计稿 A「落点」）：手写外框右边空 24、顶对齐；那里压到卡、列、别的笔迹（taken），或者出了画面（view，给了才看），
 * 改放下边空 24、左对齐；都不行，往右、往下一格格（24）找最近的空处。size 是卡的宽高（高按字数估）
 */
export function inkCardSpot(src: BoardBox, size: { w: number; h: number }, taken: readonly BoardBox[], view?: BoardBox): { x: number; y: number } {
  const g = INK_CARD_GAP
  const free = (x: number, y: number) => x >= 0 && y >= 0 && !taken.some((r) => r.x < x + size.w + 8 && r.x + r.w > x - 8 && r.y < y + size.h + 8 && r.y + r.h > y - 8)
  const inView = (x: number, y: number) => !view || (x >= view.x && y >= view.y && x + size.w <= view.x + view.w && y + Math.min(size.h, 80) <= view.y + view.h)
  const right = { x: Math.round(src.x + src.w + g), y: Math.round(Math.max(0, src.y)) }
  const below = { x: Math.round(Math.max(0, src.x)), y: Math.round(src.y + src.h + g) }
  for (const p of [right, below]) if (free(p.x, p.y) && inView(p.x, p.y)) return p
  let best: { x: number; y: number; d: number } | null = null
  for (let k = 1; k <= 120; k++) {
    for (const p of [
      { x: right.x + k * g, y: right.y },
      { x: below.x, y: below.y + k * g },
      { x: right.x, y: right.y + k * g },
    ]) {
      const d = Math.hypot(p.x - right.x, p.y - right.y)
      if ((!best || d < best.d) && free(p.x, p.y)) best = { ...p, d }
    }
    if (best && best.d <= k * g) break
  }
  return best ? { x: best.x, y: best.y } : right
}
