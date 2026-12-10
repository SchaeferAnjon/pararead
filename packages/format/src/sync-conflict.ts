/**
 * 同步冲突（task-urq7b）：两台设备都改了同一个文件、按第二节的规矩合不上时库里留什么、记在哪、解决页怎么切段、勾完拼成什么。
 * 规则全文在 ~/.dispatch/run/cn-dispatcher/queue/urq7b-sync-spec.md（电脑和 iPad / iPhone 共用一份），这里是电脑端的代码，
 * iPad 端照它一比一移植到 CanvasCore（对照样例 apps/apple/test/sync-conflict-fixtures.test.ts 导出）。不依赖 Electron 和 Node。
 *
 * 一、同步时两边都改了一个文件（Git 按行合不上时才到 mergeForSync）：
 *    - 笔记 .md：按段、按句合（mergeParagraphs，keep = remote）；同一句两边改得不一样才是真冲突：
 *      原处 = 冲突的几句用远程的，副本 = 冲突的几句用本机的（两份只差那几句）；
 *    - 白板笔迹 .ink：按笔画编号合（mergeInk，keep = remote）；两边改了同一笔、一边改一边擦才是真冲突（clashes + erased）：
 *      原处 = 合好的（两边的笔都在），本机那一版整份另存在记录旁边；
 *    - 别的：交给调用的（Git 按行合，合不上就是真冲突：原处远程的，副本本机的）；
 *    - 一边删了、一边改了：留改过的，不算冲突。
 * 二、副本「<原名>（<设备名> <月-日> <时-分>）<扩展名>」，设备名 Mac / iPad / iPhone，时间是本机这一版最后改它的时间（syncCopyName）。
 * 三、「有冲突没解决」：库里 .canvas-notes/冲突/<编号>.json，一个冲突一个文件，跟着库同步（ConflictRecord）。
 * 四、解决页：两份现在的字切段、按段对齐（conflictHunks），一样的收起来，不一样的每处左右各一个勾；勾完拼回去（applyPicks）。
 */
import { diffIndices } from 'node-diff3'
import { decodeNote, encodeNote } from './encoding'
import { mergeInk } from './ink'
import { joinParagraphs, mergeParagraphs, splitParagraphs } from './para-merge'

/** 冲突记录放在库里哪个文件夹（软件自己的，跟着库同步） */
export const CONFLICT_DIR = '.canvas-notes/冲突'

const pad2 = (x: number) => String(x).padStart(2, '0')

/** 「情绪识别调研.md」+「Mac」+ 11-26 20:49 →「情绪识别调研（Mac 11-26 20-49）.md」；n > 1 时「（Mac 11-26 20-49 2）」；没有扩展名的直接加在后面 */
export function syncCopyName(fileName: string, device: string, when: Date, n = 1): string {
  const i = fileName.lastIndexOf('.')
  const dot = i > 0 ? i : fileName.length
  const stamp = `${pad2(when.getMonth() + 1)}-${pad2(when.getDate())} ${pad2(when.getHours())}-${pad2(when.getMinutes())}`
  return `${fileName.slice(0, dot)}（${device} ${stamp}${n > 1 ? ` ${n}` : ''}）${fileName.slice(dot)}`
}

/** 一次提交是哪台设备做的：iPad / iPhone 的署名是「名字（iPad）」、邮箱 ipad@canvas-notes.local；别的（电脑端用用户自己的 Git 署名）一律 Mac */
export function deviceOfAuthor(name: string, email: string): string {
  for (const d of ['iPad', 'iPhone']) {
    if (name.endsWith(`（${d}）`) || email.toLowerCase() === `${d.toLowerCase()}@canvas-notes.local`) return d
  }
  return 'Mac'
}

/** 时间写成带时区的 ISO 8601（2026-11-26T20:49:12+08:00），按这台设备的时区 */
export function isoLocal(d: Date): string {
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const a = Math.abs(off)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${sign}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`
}

export interface ConflictSide {
  /** Mac / iPad / iPhone */
  device: string
  /** 这一版最后改这个文件的时间（ISO 8601 带时区） */
  at: string
  /** 那次提交的说明 */
  subject?: string
  /**
   * 这台设备的编号（可没有）：两台都叫 Mac（或都是 iPad）时，解决页凭它认哪边是「这台」（规则第四节）。
   * 每台设备第一次用时随机起一个、存在本机（不进库），只写在 copyFrom 上
   */
  deviceId?: string
}

export type ConflictKind = 'md' | 'ink' | 'file'

export interface ConflictRecord {
  v: 1
  kind: ConflictKind
  /** 原处 */
  path: string
  /** 副本：md、file 是同一个文件夹里看得见的副本；ink 是 .canvas-notes/冲突/<编号>.ink */
  copy: string
  /** 副本那一版（发现冲突的这台） */
  copyFrom: ConflictSide
  /** 原处那一版（远程） */
  keptFrom: ConflictSide
  /** 分叉点的提交号 */
  base: string
  /** 发现冲突时远程那头的提交号（笔迹「另一台的」从 remote:<path> 读） */
  remote: string
  /** 什么时候发现的 */
  found: string
}

const KINDS: readonly string[] = ['md', 'ink', 'file']
const isSide = (x: unknown): x is ConflictSide => {
  const s = x as ConflictSide
  return !!s && typeof s.device === 'string' && typeof s.at === 'string' && (s.subject === undefined || typeof s.subject === 'string') && (s.deviceId === undefined || typeof s.deviceId === 'string')
}
/** 一边的键按固定顺序：device、at、subject、deviceId（没有的不写） */
const sideOf = (s: ConflictSide): ConflictSide => ({ device: s.device, at: s.at, ...(s.subject !== undefined ? { subject: s.subject } : {}), ...(s.deviceId !== undefined ? { deviceId: s.deviceId } : {}) })

/** 读一条记录；v 不认得、缺键、类型不对都当没有（null），不报错 */
export function parseConflict(text: string): ConflictRecord | null {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(text) as Record<string, unknown>
  } catch {
    return null
  }
  if (!o || o.v !== 1 || !KINDS.includes(o.kind as string)) return null
  for (const k of ['path', 'copy', 'base', 'remote', 'found']) if (typeof o[k] !== 'string' || !o[k]) return null
  if (!isSide(o.copyFrom) || !isSide(o.keptFrom)) return null
  return { v: 1, kind: o.kind as ConflictKind, path: o.path as string, copy: o.copy as string, copyFrom: sideOf(o.copyFrom), keptFrom: sideOf(o.keptFrom), base: o.base as string, remote: o.remote as string, found: o.found as string }
}

/** 写一条记录：键的顺序固定、两格缩进、文末一个换行（读进来再写出去一字不差） */
export function printConflict(r: ConflictRecord): string {
  return JSON.stringify({ v: 1, kind: r.kind, path: r.path, copy: r.copy, copyFrom: sideOf(r.copyFrom), keptFrom: sideOf(r.keptFrom), base: r.base, remote: r.remote, found: r.found }, null, 2) + '\n'
}

/** 冲突记录和笔迹那一份的路径（编号 8 个 [0-9a-z]，同 inkId） */
export const conflictRecordPath = (id: string) => `${CONFLICT_DIR}/${id}.json`
export const conflictInkPath = (id: string) => `${CONFLICT_DIR}/${id}.ink`

/** 笔迹记录挂在哪一篇上：附件/<路径>/笔迹.ink → <路径>.md（不是这种路径的给 null） */
export function noteOfInk(inkPath: string): string | null {
  const m = /^附件\/(.+)\/笔迹\.ink$/.exec(inkPath)
  return m ? `${m[1]}.md` : null
}

/**
 * 同步时两边都改了的一个文件（md 或 ink；别的交给调用的）怎么合。base / local / remote 是文件的字节，没有（新加的、删掉的）是 null。
 * 返回：
 * - take：就用这份（null 是删掉）；
 * - conflict：真冲突。keep 放原处，copy 是本机那一版（md 是「同样合好、冲突的几句用本机的」，ink 是本机整份）
 */
export type SyncMerge = { kind: 'take'; data: Uint8Array | null } | { kind: 'conflict'; type: 'md' | 'ink'; keep: Uint8Array; copy: Uint8Array }

const utf8 = new TextEncoder()
const utf8d = new TextDecoder()

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
/** 空的（只有空白；笔迹只有头一行 {"ink":1}） */
const isBlank = (x: Uint8Array) => {
  const t = utf8d.decode(x).trim()
  return t === '' || t === '{"ink":1}'
}

export function mergeForSync(path: string, base: Uint8Array | null, local: Uint8Array | null, remote: Uint8Array | null): SyncMerge | null {
  // 一边删了、一边改了：留改过的，一个字不丢
  if (!local) return { kind: 'take', data: remote }
  if (!remote) return { kind: 'take', data: local }
  const low = path.toLowerCase()
  if (!/\.(md|ink)$/.test(low)) return null
  // 没有分叉点（两台各自新建了同名的一篇，比如都用模板建了当天的日记）：不按段合（分叉点当空文件算，两份会首尾接成一篇、
  // 模板标题出现两遍），两份不一样就是真冲突（审查第 4 条）。一边是空的用另一边
  if (!base && !sameBytes(local, remote)) {
    if (isBlank(local)) return { kind: 'take', data: remote }
    if (isBlank(remote)) return { kind: 'take', data: local }
    // md：原处远程的、副本本机的（整份）
    if (low.endsWith('.md')) return { kind: 'conflict', type: 'md', keep: remote, copy: local }
    // 笔迹：原处照旧是按编号合好的（两边的笔都在、编号不会撞），本机那份存在记录旁边，解决页三选一
    if (low.endsWith('.ink')) {
      const m = mergeInk('', utf8d.decode(local), utf8d.decode(remote), 'remote')
      return { kind: 'conflict', type: 'ink', keep: utf8.encode(m.text), copy: local }
    }
  }
  if (low.endsWith('.md')) {
    const b = decodeNote(base ?? new Uint8Array())
    const l = decodeNote(local)
    const r = decodeNote(remote)
    // 不是合法 UTF-8、有单独的 \r：不按段合，当别的文件
    if (b.meta.readOnly || l.meta.readOnly || r.meta.readOnly) return null
    const m = mergeParagraphs(b.text, l.text, r.text, 'remote')
    const keep = encodeNote(m.text, r.meta)
    if (m.copy === null) return { kind: 'take', data: keep }
    return { kind: 'conflict', type: 'md', keep, copy: encodeNote(m.copy, l.meta) }
  }
  if (low.endsWith('.ink')) {
    const m = mergeInk(utf8d.decode(base ?? new Uint8Array()), utf8d.decode(local), utf8d.decode(remote), 'remote')
    const keep = utf8.encode(m.text)
    if (m.clashes + m.erased === 0) return { kind: 'take', data: keep }
    return { kind: 'conflict', type: 'ink', keep, copy: local }
  }
  return null
}

// ---------- 解决页：切段、对齐、勾完拼回去 ----------

/** 解决页上的一块：两边一样的一串段（收起来），或不一样的一处（左右各一块，各一个勾） */
export type ConflictHunk = { same: true; paras: string[]; title: string | null } | { same: false; left: string[]; right: string[] }

/**
 * 一串段里第一个小节标题的字（「## 要读的论文」→「要读的论文」）：一级标题（「# 情绪识别调研」，就是这篇的名字）只在没有别的标题时用；
 * 没有标题是 null
 */
function titleOf(paras: readonly string[]): string | null {
  let top: string | null = null
  for (const p of paras) {
    const m = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(p.split('\n')[0] ?? '')
    if (!m) continue
    if (m[1]!.length > 1) return m[2]!
    top ??= m[2]!
  }
  return top
}

/** 左右两份现在的字（解码过的，只有 \n）切段、按段对齐 */
export function conflictHunks(left: string, right: string): ConflictHunk[] {
  const L = splitParagraphs(left)
  const R = splitParagraphs(right)
  const key = (s: string) => s.trimEnd()
  const out: ConflictHunk[] = []
  const same = (ps: string[]) => ps.length && out.push({ same: true, paras: ps, title: titleOf(ps) })
  let i = 0
  for (const h of diffIndices(L.map(key), R.map(key))) {
    same(L.slice(i, h.buffer1[0]))
    out.push({ same: false, left: L.slice(h.buffer1[0], h.buffer1[0] + h.buffer1[1]), right: R.slice(h.buffer2[0], h.buffer2[0] + h.buffer2[1]) })
    i = h.buffer1[0] + h.buffer1[1]
  }
  same(L.slice(i))
  return out
}

/** 每一处不一样的勾了哪边：left 只要左边的，right 只要右边的，both 两边都要（左边的在前），none 这一处都不要 */
export type ConflictPick = 'left' | 'right' | 'both' | 'none'

/**
 * 勾完拼回去；picks 按不一样的那几处的先后，少给的当 both。文末的空白用左边那份的。
 * first：两边都勾时哪边在前。解决页传「副本那边」（发现冲突的那台的那一版）：两台各自选「都保留」后同时解决时拼出来的字一样，
 * 再同步不会同一段出现两次（规则第五节，版本 5）。不给是左边
 */
export function applyPicks(hunks: readonly ConflictHunk[], picks: readonly ConflictPick[], left: string, first: 'left' | 'right' = 'left'): string {
  const pieces: string[] = []
  let k = 0
  for (const h of hunks) {
    if (h.same) {
      pieces.push(...h.paras)
      continue
    }
    const p = picks[k++] ?? 'both'
    if (p === 'both') pieces.push(...(first === 'left' ? [...h.left, ...h.right] : [...h.right, ...h.left]))
    else if (p === 'left') pieces.push(...h.left)
    else if (p === 'right') pieces.push(...h.right)
  }
  return joinParagraphs(pieces, left.slice(left.trimEnd().length) || '\n')
}
