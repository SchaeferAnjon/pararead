/**
 * 应用的状态文件（task-urq7b，规则 ~/.dispatch/run/cn-dispatcher/queue/urq7b-sync-spec.md 第十一节）：
 * `.canvas-notes/`、`.canvas-tasks/`、`.canvas-feeds/` 下面和各文件夹的 `.首页.json`（isStateFile），读到哪、书桌、左栏、置顶、首页这些随手变的。
 * 它们不算用户「没提交的改动」（底栏不数、不列、自动提交不单为它们提交一次，跟着下一次提交、同步、退出时一起带上），
 * 同步时两边都改了按条合、从不算冲突、不出副本（mergeStateFile）；以前同步出的副本（「读到哪（iPhone 上的一版）.json」）
 * 打开库时合回主文件（mergeStateCopy）。iPad 端照它移植。不依赖 Electron 和 Node。
 */
import { APP_DIRS, APP_FILE_NAMES } from './app-files'
import { decodeNote, encodeNote } from './encoding'
import { mergeParagraphs } from './para-merge'
import { mergeReadFile, mergeReadFileCopy, READ_AT_FILE } from './read-at'

/** 应用的状态文件：三个应用文件夹里的全部、各文件夹的首页和首页模板（.gitkeep 是用户建的文件夹，不算） */
export function isStateFile(p: string): boolean {
  if (APP_DIRS.some((d) => p.startsWith(d + '/'))) return true
  const base = p.slice(p.lastIndexOf('/') + 1)
  return base !== '.gitkeep' && (APP_FILE_NAMES as readonly string[]).includes(base)
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
const isObj = (x: unknown): x is Record<string, Json> => !!x && typeof x === 'object' && !Array.isArray(x)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** 一条带时间（at 或 t，毫秒）的记录：两边都改了取新的 */
const timeOf = (x: Json | undefined) => (isObj(x) ? (typeof x.at === 'number' ? x.at : typeof x.t === 'number' ? x.t : null) : null)

/** 两边都改了同一处、合不下去时用哪边：两边都带时间取新的（一样新取远程），不然取远程 */
function later(l: Json | undefined, r: Json | undefined): Json | undefined {
  const tl = timeOf(l)
  const tr = timeOf(r)
  return tl !== null && tr !== null && tl > tr ? l : r
}

/**
 * 两边都改了的数组（书桌的标签列表、置顶）：按项合，同 .jsonl 按行合。分叉点有、一边去掉了的不要，两边新加的都留（远程的顺序在前，
 * 本机新加的接在后面）。以前整个取远程的，本机新加的那几项悄悄没了（审查第 11 条）
 */
function mergeArray(b: Json[], l: Json[], r: Json[]): Json[] {
  const key = (x: Json) => JSON.stringify(x)
  const B = new Set(b.map(key))
  const Ls = new Set(l.map(key))
  const Rs = new Set(r.map(key))
  const out = r.filter((x) => !(B.has(key(x)) && !Ls.has(key(x))))
  for (const x of l) if (!B.has(key(x)) && !Rs.has(key(x))) out.push(x)
  return out
}

/** JSON 三方合：只有一边改了用改了的；两边都是对象按键往下合；都是数组按项合；别的两边都改了取 later（删掉的那边当 undefined） */
function merge3(b: Json | undefined, l: Json | undefined, r: Json | undefined): Json | undefined {
  if (same(l, r)) return l
  if (same(l, b)) return r
  if (same(r, b)) return l
  // 一条带时间的记录（书桌里一张、一条提醒）：整条取新的，不拆开拼
  if (timeOf(l) !== null && timeOf(r) !== null) return later(l, r)
  if (Array.isArray(l) && Array.isArray(r)) return mergeArray(Array.isArray(b) ? b : [], l, r)
  if (isObj(l) && isObj(r)) {
    const bo = isObj(b) ? b : {}
    const out: Record<string, Json> = {}
    for (const k of [...Object.keys(r), ...Object.keys(l).filter((k) => !(k in r))]) {
      const v = merge3(bo[k], l[k], r[k])
      if (v !== undefined) out[k] = v
    }
    return out
  }
  // 一边删了整条、一边改了：留改过的
  if (l === undefined) return r
  if (r === undefined) return l
  return later(l, r)
}

/** 两份合（以前的副本合回主文件，没有分叉点）：键取并集，数组项取并集（主文件的在前），同一处不一样时两边都带时间取新的，不然取主文件的 */
function merge2(main: Json | undefined, copy: Json | undefined): Json | undefined {
  if (main === undefined) return copy
  if (copy === undefined || same(main, copy)) return main
  if (Array.isArray(main) && Array.isArray(copy)) return mergeArray([], copy, main)
  if (isObj(main) && isObj(copy) && timeOf(main) === null && timeOf(copy) === null) {
    const out: Record<string, Json> = {}
    for (const k of [...Object.keys(main), ...Object.keys(copy).filter((k) => !(k in main))]) out[k] = merge2(main[k], copy[k])!
    return out
  }
  const tm = timeOf(main)
  const tc = timeOf(copy)
  return tm !== null && tc !== null && tc > tm ? copy : main
}

/** 照这份字的样子写回：缩进（两格、四格、制表符或一行）、文末换行 */
function printLike(x: Json | undefined, like: string): string {
  const m = /^[{[]\r?\n([ \t]+)/.exec(like)
  const text = JSON.stringify(x ?? {}, null, m ? m[1] : undefined)
  return like.endsWith('\n') ? text + '\n' : text
}

const parse = (s: string | null): Json | undefined => {
  if (s === null) return undefined
  try {
    return JSON.parse(s) as Json
  } catch {
    return undefined
  }
}

/** 一行一条的（.jsonl、.csv）：分叉点有、一边删了的不要；两边新加的都留，远程的在前 */
function mergeLines(b: string, l: string, r: string): string {
  const lines = (s: string) => s.split('\n').filter((x) => x !== '')
  const B = new Set(lines(b))
  const L = lines(l)
  const R = lines(r)
  const Ls = new Set(L)
  const Rs = new Set(R)
  const out = R.filter((x) => !(B.has(x) && !Ls.has(x)))
  for (const x of L) if (!B.has(x) && !Rs.has(x)) out.push(x)
  return out.length ? out.join('\n') + '\n' : ''
}

const utf8 = new TextEncoder()
const utf8d = new TextDecoder()

/**
 * 同步时两边都改了的一个状态文件：按条合，从不算冲突、不出副本。null 是没有这个文件（新加的、删掉的）。
 * - 读到哪.json：每份 PDF / 网页一条，同一条位置取 at 新的、读了多久每个应用取大的（read-at.ts 的 mergeReadAtMaps）；
 * - 别的 .json（书桌、左栏、置顶、首页、命令、联动、ai-note……）：按键三方合，只有一边改了用改了的，两边都改了同一个键：
 *   都是对象往下合，带 at / t 的取新的，别的取远程；
 * - .jsonl、.csv（提醒、专注、订阅已读）：按行合，两边新加的都留；
 * - .md（AI 对话、梦游、自动化）：按段按句合，同一句两边都改了用远程的（不出副本）；
 * - 别的：远程的。
 * 一边删了、一边改了：留改过的
 */
export function mergeStateFile(path: string, base: Uint8Array | null, local: Uint8Array | null, remote: Uint8Array | null): Uint8Array | null {
  if (!local) return remote
  if (!remote) return local
  const low = path.toLowerCase()
  const [b, l, r] = [base && utf8d.decode(base), utf8d.decode(local), utf8d.decode(remote)]
  // 读到哪.json：PDF 的（files）按条合、网页「对着看」的（书的网址）也按条合，同一条取晚的（read-at.ts mergeReadFile，版本 5）
  if (path === READ_AT_FILE) return utf8.encode(mergeReadFile(b, l, r))
  if (low.endsWith('.json')) {
    const [jb, jl, jr] = [parse(b), parse(l), parse(r)]
    if (jl === undefined) return remote
    if (jr === undefined) return local
    return utf8.encode(printLike(merge3(jb, jl, jr), r))
  }
  if (low.endsWith('.jsonl') || low.endsWith('.csv')) return utf8.encode(mergeLines(b ?? '', l, r))
  if (low.endsWith('.md')) {
    const [db, dl, dr] = [decodeNote(base ?? new Uint8Array()), decodeNote(local), decodeNote(remote)]
    if (db.meta.readOnly || dl.meta.readOnly || dr.meta.readOnly) return remote
    return encodeNote(mergeParagraphs(db.text, dl.text, dr.text, 'remote').text, dr.meta)
  }
  return remote
}

/**
 * 以前同步、编辑时出的状态文件副本（「读到哪（iPhone 上的一版）.json」「左栏（冲突 2026-11-25 10-03）.json」「读到哪（Mac 11-26 20-49）.json」）：
 * 它的主文件是哪个；不是这种名字、不是状态文件、不是 .json / .jsonl 给 null
 */
export function stateCopyMain(path: string): string | null {
  if (!isStateFile(path)) return null
  // 设备名只认 Mac / iPad / iPhone：用户自己起名「周报（第1周 12-01 09-30）」的书桌不是副本（审查第 11 条）
  const m = /^(.*)（(?:.+? 上的一版|冲突 \d{4}-\d\d-\d\d \d\d-\d\d|(?:Mac|iPad|iPhone) \d\d-\d\d \d\d-\d\d)(?: \d+)?）(\.jsonl?)$/.exec(path)
  return m ? m[1]! + m[2]! : null
}

/** 副本合回主文件（没有分叉点）：读到哪按条取新的；别的 .json 键取并集、同一处取主文件的（带 at / t 的取新的）；.jsonl 行取并集 */
export function mergeStateCopy(path: string, main: string, copy: string): string {
  if (path === READ_AT_FILE) return mergeReadFileCopy(main, copy)
  if (path.toLowerCase().endsWith('.jsonl')) return mergeLines('', main, copy)
  const [jm, jc] = [parse(main), parse(copy)]
  if (jm === undefined) return jc === undefined ? main : copy
  return printLike(merge2(jm, jc), main)
}
