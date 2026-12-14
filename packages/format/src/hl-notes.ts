/**
 * 划线笔记（2026-12-14 用户定方案 B，task-8nwdq）：ParaRead 给一道划线写的笔记（划词解释「存为笔记」存下的、自己写的）写进配对笔记，
 * 每页一段「## 第 N 页 · 划线笔记」，紧跟在这一页「划的线」那段后面；一条一项，用划线的编号认：
 *
 *   ## 第 10 页 · 划线笔记
 *   - ==DEAP== <!-- cn:hl-note=p10-h3 -->
 *     在这段里，DEAP 是作者拿来对标的先前研究……
 *
 *     **DEAP 是什么**：……
 *
 * 笔记每行缩进两格（Markdown 里是这一项的内容），空行原样。清空了的笔记留一项、下面没有字（`- ==DEAP== <!-- cn:hl-note=p10-h3 -->`）：
 * 两边都认成「这条笔记清空了」；没有这一项才是「还没写进库」（ParaRead 还用数据库里的，撤回搬家那个提交以后笔记不丢）。不写在「划的线」那一行下面（方案 A）：老版本的 upsertHighlight
 * 往一页加新划线时插在最后一条那一行后面，会插到笔记前面、笔记挂错；removeHighlight 删一行时笔记会留下挂到上一条。老版本不碰这一段。
 * 只动这一条那几行，别的字节不动（打开再保存不变）。纯函数，不碰 Electron、Node（ParaRead、画布笔记、iPad 版照这份）。
 */
import { hlText } from './highlights'

const NOTED = /^##\s+第\s*(\d+)\s*页\s*·\s*划线笔记\s*$/
const MARKED = /^##\s+第\s*(\d+)\s*页\s*·\s*划的线\s*$/
const HEAD = /^#{1,2}\s/
const ITEM = /^- ==(.*?)== <!--\s*cn:hl-note=(\S+?)\s*-->\s*$/

/** 「划线笔记」那一段的标题（写进文件的字，不跟界面语言） */
export const notedHead = (page: number) => `## 第 ${page} 页 · 划线笔记`

interface Item {
  id: string
  text: string
  page: number
  /** 在 lines 里的行号范围 [from, to) */
  from: number
  to: number
  body: string
}

/** 一篇里所有划线笔记，按出现的先后 */
function items(lines: string[]): Item[] {
  const out: Item[] = []
  let page = 0
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    if (HEAD.test(l)) {
      page = Number(NOTED.exec(l)?.[1] ?? 0)
      continue
    }
    if (!page) continue
    const m = ITEM.exec(l)
    if (!m) continue
    let j = i + 1
    let end = j
    while (j < lines.length && !HEAD.test(lines[j]!) && !ITEM.test(lines[j]!) && (lines[j] === '' || lines[j]!.startsWith('  '))) {
      if (lines[j] !== '') end = j + 1
      j++
    }
    out.push({ id: m[2]!, text: m[1]!, page, from: i, to: end, body: lines.slice(i + 1, end).map((x) => x.slice(2)).join('\n') })
    i = end - 1
  }
  return out
}

/** 一条笔记写进库再读出来是什么样（头尾空白去掉、只有空白的行成空行）：比较库里的和别处存的是不是同一段字时两边都过一遍 */
export const hlNoteAs = (body: string): string =>
  body
    .trim()
    .split('\n')
    .map((l) => (l.trim() ? l : ''))
    .join('\n')

/** 一篇里的划线笔记：划线编号 → 笔记（去掉两格缩进） */
export function hlNotesOf(md: string): Map<string, string> {
  return new Map(items(md.split('\n')).map((x) => [x.id, x.body]))
}

/** 一条写进去的几行；空的只有那一项（清空了的） */
function block(h: { id: string; text: string }, body: string): string[] {
  const head = `- ==${hlText(h.text)}== <!-- cn:hl-note=${h.id} -->`
  return body.trim() ? [head, ...body.replace(/\s+$/, '').split('\n').map((l) => (l.trim() ? `  ${l}` : ''))] : [head]
}

/** 一段（标题到下一个标题前）在 lines 里的范围 */
function sectionAt(lines: string[], re: RegExp, page: number): { from: number; to: number } | null {
  const from = lines.findIndex((l) => Number(re.exec(l)?.[1] ?? -1) === page)
  if (from < 0) return null
  let to = from + 1
  while (to < lines.length && !HEAD.test(lines[to]!)) to++
  return { from, to }
}

/** 范围末尾的空行不算（新的一条接在最后一条后面，空行留在段尾） */
const lastFilled = (lines: string[], from: number, to: number) => {
  let i = to
  while (i > from + 1 && !lines[i - 1]!.trim()) i--
  return i
}

/**
 * 写进一条（同一个编号的整条换掉）；body 空：已经有这一条就清空它（留一项、下面没有字，见文件头），没有就不写。
 * 新的一条接在这一页「划线笔记」那一段最后；没有那一段就新起一段，放在这一页「划的线」那段后面，再没有就放在文末
 */
export function upsertHlNote(md: string, h: { id: string; text: string; page: number }, body: string): string {
  const lines = md.split('\n')
  const all = items(lines)
  const same = all.find((x) => x.id === h.id)
  const keep = body.trim() !== ''
  if (same) {
    const next = block(h, body)
    if (same.body === (keep ? body.replace(/\s+$/, '') : '') && lines[same.from] === next[0]) return md
    lines.splice(same.from, same.to - same.from, ...next)
    return lines.join('\n')
  }
  if (!keep) return md
  const sec = sectionAt(lines, NOTED, h.page)
  if (sec) {
    const at = lastFilled(lines, sec.from, sec.to)
    lines.splice(at, 0, ...block(h, body))
    return lines.join('\n')
  }
  const text = [notedHead(h.page), ...block(h, body)]
  const marked = sectionAt(lines, MARKED, h.page)
  if (marked) {
    const at = lastFilled(lines, marked.from, marked.to)
    lines.splice(at, 0, '', ...text)
    return lines.join('\n')
  }
  return md.replace(/\n*$/, '\n') + '\n' + text.join('\n') + '\n'
}

/** 删掉一条划线笔记，连那一项（删划线时连着删）；这一段删空了连标题一起删 */
export function removeHlNote(md: string, id: string): string {
  const lines = md.split('\n')
  const it = items(lines).find((x) => x.id === id)
  if (!it) return md
  lines.splice(it.from, it.to - it.from)
  return dropEmpty(lines.join('\n'), it.page)
}

/** 这一页的「划线笔记」段删空了：连标题和它前面那个空行一起删 */
function dropEmpty(md: string, page: number): string {
  const lines = md.split('\n')
  const sec = sectionAt(lines, NOTED, page)
  if (!sec || lines.slice(sec.from + 1, sec.to).some((l) => l.trim())) return md
  // 标题和它前面那个空行去掉，段尾的空行（隔着下一段）留着
  let from = sec.from
  if (from > 0 && !lines[from - 1]!.trim()) from--
  lines.splice(from, lastFilled(lines, sec.from, sec.to) - from)
  return lines.join('\n').replace(/\n*$/, md.endsWith('\n') ? '\n' : '')
}

/**
 * 按条合（ParaRead 把数据库里的划线笔记搬进库时用）：库里已经有这一条的不动（以库为准，画布笔记那边可能改过），没有的才加。
 * clean：写进去之前过一遍的字（搬的时候去掉模型漏进来的「<answer>」一类标签）。返回合好的字和加了几条
 */
export function mergeHlNotes(md: string, list: { id: string; text: string; page: number; note: string }[], clean: (s: string) => string = (s) => s): { md: string; added: number } {
  const have = hlNotesOf(md)
  let out = md
  let added = 0
  for (const x of list) {
    if (have.has(x.id)) continue
    const body = clean(x.note).trim()
    if (!body) continue
    out = upsertHlNote(out, x, body)
    added++
  }
  return { md: out, added }
}
