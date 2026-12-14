/**
 * 笔记里的链接：怎么从字里认出 [字](目标)、目标指库里哪个文件（task-r79us，2026-12-12）。
 * 用户报的：AI 写的 [P1 机器学习的应用](剪藏/视频/P1%20…Specialization(超爽中英!)】.md) 点了说「库中未找到」：
 * 软件好几处各用一条正则拆链接，目标写成 [^)\s]+，在第一个「)」就断了，剩下半截路径；反向链接那份索引还只按这篇所在的文件夹认相对路径。
 * 现在全软件只用这里的两样：
 * - parseMdLink / mdLinks / mdLinkAt：照 CommonMark 认链接目标（成对的半角括号、<尖括号写法>、反斜杠转义、后面带 "标题"），
 *   另外宽容一点：目标里直接写了空格、以 .md / .pdf 结尾（可带 #… 或 :行号）的也认（AI 常这样写）；
 * - findLinked：写着的目标 → 库里的文件。先按这篇所在的文件夹认相对路径，再按库根认，再按文件名（不带 .md 也行）在全库找；
 *   写了几截路径的先挑路径后几截对得上的；同名几篇挑离这篇最近的（共同的上层文件夹多的先，同一个文件夹最先），再挑路径短的。
 *   照 Obsidian 的链接解析（相对、库根、按名字找最近的），不求和它一致。
 * 纯函数，不碰 DOM、不依赖 Electron（ParaRead、iPad 版照着用）。
 */

/** 一处 [字](目标) 或 ![图](目标)；位置都是在传进来那段字里的下标 */
export interface MdLink {
  from: number
  to: number
  image: boolean
  /** 方括号里的字（原样，不去转义） */
  text: string
  textFrom: number
  textTo: number
  /** 目标：去掉 <>、去掉反斜杠转义，%xx 照原样（找文件时再解） */
  dest: string
  /** 目标在原文里那一截（<> 写法不含尖括号） */
  destFrom: number
  destTo: number
  title?: string
}

const PUNCT = /[!-/:-@[-`{-~]/
const unescape = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1')
/** 宽容认的：目标里有空格，但看得出是库里的 md / PDF（后面可带 #标题、:行号） */
const LOOSE_FILE = /\.(?:md|pdf)(?:#.*|:[\dL:–-]+)?$/i

/** src[at] 起（「[」或「![」）是不是一个链接；不是给 null。不跨行 */
export function parseMdLink(src: string, at: number): MdLink | null {
  const n = src.length
  let i = at
  const image = src[i] === '!'
  if (image) i++
  if (src[i] !== '[') return null
  // 方括号成对（[字[1]] 这种），反斜杠转义的不算
  let depth = 0
  let j = i
  for (; j < n; j++) {
    const c = src[j]!
    if (c === '\\') {
      j++
      continue
    }
    if (c === '\n') return null
    if (c === '[') depth++
    else if (c === ']' && --depth === 0) break
  }
  if (j >= n || src[j + 1] !== '(') return null
  const base = { from: at, image, text: src.slice(i + 1, j), textFrom: i + 1, textTo: j }
  let k = j + 2
  while (src[k] === ' ' || src[k] === '\t') k++
  const start = k
  let dest: { dest: string; from: number; to: number } | null = null
  if (src[k] === '<') {
    let e = k + 1
    for (; e < n; e++) {
      const c = src[e]!
      if (c === '\\') {
        e++
        continue
      }
      if (c === '\n' || c === '<') return null
      if (c === '>') break
    }
    if (e >= n) return null
    dest = { dest: unescape(src.slice(k + 1, e)), from: k + 1, to: e }
    k = e + 1
  } else {
    let d = 0
    let e = k
    for (; e < n; e++) {
      const c = src[e]!
      if (c === '\\' && e + 1 < n && PUNCT.test(src[e + 1]!)) {
        e++
        continue
      }
      if (c === ' ' || c === '\t' || c === '\n' || c < ' ') break
      if (c === '(') d++
      else if (c === ')') {
        if (d === 0) break
        d--
      }
    }
    if (d === 0) {
      dest = { dest: unescape(src.slice(k, e)), from: k, to: e }
      k = e
    }
  }
  if (dest) {
    const end = closeAfter(src, k)
    if (end) return { ...base, to: end.to, dest: dest.dest, destFrom: dest.from, destTo: dest.to, ...(end.title !== undefined ? { title: end.title } : {}) }
  }
  return start < n && src[start] !== '<' ? loose(src, start, base) : null
}

/** 目标后面：空白、可有可无的 "标题"、空白、「)」 */
function closeAfter(src: string, k: number): { to: number; title?: string } | null {
  let p = k
  while (src[p] === ' ' || src[p] === '\t') p++
  if (src[p] === ')') return { to: p + 1 }
  const open = src[p]
  if (p === k || (open !== '"' && open !== "'" && open !== '(')) return null
  const close = open === '(' ? ')' : open
  let e = p + 1
  for (; e < src.length; e++) {
    const c = src[e]!
    if (c === '\\') {
      e++
      continue
    }
    if (c === '\n') return null
    if (c === close) break
  }
  if (e >= src.length) return null
  const title = unescape(src.slice(p + 1, e))
  let q = e + 1
  while (src[q] === ' ' || src[q] === '\t') q++
  return src[q] === ')' ? { to: q + 1, title } : null
}

/** 宽容的认法：到成对的「)」为止，中间的空格也算目标；只认看得出是库里 md / PDF 的 */
function loose(src: string, k: number, base: Pick<MdLink, 'from' | 'image' | 'text' | 'textFrom' | 'textTo'>): MdLink | null {
  let d = 0
  let e = k
  for (; e < src.length; e++) {
    const c = src[e]!
    if (c === '\\') {
      e++
      continue
    }
    if (c === '\n') return null
    if (c === '(') d++
    else if (c === ')') {
      if (d === 0) break
      d--
    }
  }
  if (e >= src.length) return null
  const raw = src.slice(k, e)
  const t = /^(.*?)\s+("[^"]*"|'[^']*')\s*$/.exec(raw)
  const dest = (t ? t[1]! : raw).trimEnd()
  if (!LOOSE_FILE.test(dest) || /^[a-z][a-z0-9+.-]*:/i.test(dest)) return null
  return { ...base, to: e + 1, dest: unescape(dest), destFrom: k, destTo: k + dest.length, ...(t ? { title: t[2]!.slice(1, -1) } : {}) }
}

/** 一段字里所有的 [字](目标)、![图](目标)（按开头先后排；[[双链]] 不算）。链接的字里套着的图（[![图](a.png)](网址)）跟在那个链接后面 */
export function mdLinks(src: string): MdLink[] {
  const out: MdLink[] = []
  for (let p = src.indexOf('['); p !== -1; p = src.indexOf('[', p + 1)) {
    if (src[p + 1] === '[') {
      // [[双链]]：整个跳过
      const close = src.indexOf(']]', p + 2)
      if (close !== -1 && !src.slice(p + 2, close).includes('\n')) {
        p = close + 1
        continue
      }
    }
    if (p > 0 && src[p - 1] === '\\') continue
    const at = p > 0 && src[p - 1] === '!' ? p - 1 : p
    const m = parseMdLink(src, at)
    if (!m) continue
    out.push(m)
    if (!m.image && m.text.includes('](')) for (const x of mdLinks(m.text)) out.push({ ...x, from: x.from + m.textFrom, to: x.to + m.textFrom, textFrom: x.textFrom + m.textFrom, textTo: x.textTo + m.textFrom, destFrom: x.destFrom + m.textFrom, destTo: x.destTo + m.textFrom })
    p = m.to - 1
  }
  return out
}

/** 一行字里第 at 个字符上的 [字](目标)（含两头），没有给 null */
export function mdLinkAt(line: string, at: number): MdLink | null {
  return mdLinks(line).find((m) => at >= m.from && at <= m.to) ?? null
}

/**
 * 一整行只有一张图：`![说明](地址)`，或者套着链接的 `[![说明](地址)](网址)`（行首最多 3 个空格，行尾空白不算）。
 * 文档里把这一行画成图（md-widgets.ts）、脚注里的图（live-preview.ts）用它：文件名带括号、【】、%20、<尖括号> 的图一样认（task-r79us）。
 * at：「![」在这一行里第几个字；url：图的地址（%xx 照原样，反斜杠转义去掉）
 */
export function imageOnly(line: string): { at: number; alt: string; url: string } | null {
  const indent = /^ {0,3}/.exec(line)![0].length
  const tailOk = (to: number) => /^[ \t]*$/.test(line.slice(to))
  const m = parseMdLink(line, indent)
  if (!m || !tailOk(m.to)) return null
  if (m.image) return { at: indent, alt: m.text, url: m.dest }
  const inner = parseMdLink(line, m.textFrom)
  return inner?.image && inner.to === m.textTo ? { at: m.textFrom, alt: inner.text, url: inner.dest } : null
}

/**
 * [字](目标) 换成「字」、![图](地址) 换成说明（images: 'drop' 整个去掉）：给人读的纯文字（搜索结果那一小段，task-r79us）。
 * 目标里带括号的整条去掉，不再漏出「】.md)」「%20」；链接的字里套着的图照同一个办法处理
 */
export function stripMdLinks(md: string, images: 'alt' | 'drop' = 'alt'): string {
  if (!md.includes('](')) return md
  let out = ''
  let at = 0
  for (const m of mdLinks(md)) {
    if (m.from < at) continue
    out += md.slice(at, m.from) + (m.image ? (images === 'drop' ? '' : m.text) : stripMdLinks(m.text, images))
    at = m.to
  }
  return out + md.slice(at)
}

/** 链接目标里写进去的反斜杠转义去掉（找文件用） */
export const unescapeDest = unescape

/**
 * 改链接时新的目标怎么写（挪动笔记、改文件夹名，move-links.ts、attachments.ts）：<尖括号> 里照原来的写法留空格；
 * 不在尖括号里、括号不成对（文件名里只有半个括号）的在括号前加 \，不然读回来在那个「)」就断了
 */
export function mdDest(rel: string, angle: boolean): string {
  if (angle) return rel.replace(/%20/g, ' ')
  let depth = 0
  for (const c of rel) {
    if (c === '(') depth++
    else if (c === ')' && --depth < 0) break
  }
  return depth === 0 ? rel : rel.replace(/[()]/g, '\\$&')
}

// ---------- 找文件 ----------

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const dirParts = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')).split('/') : [])
const hasExt = (p: string) => /\.[a-z0-9]{1,5}$/i.test(baseName(p))
const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** 笔记 notePath 里写的相对路径 → 库里的路径（不解 %xx）；跑出库外是 null */
function join(notePath: string, link: string): string | null {
  const parts = notePath.split('/').slice(0, -1)
  for (const p of link.split('/')) {
    if (p === '' || p === '.') continue
    if (p === '..') {
      if (!parts.length) return null
      parts.pop()
    } else parts.push(p)
  }
  return parts.join('/') || null
}

/** 同一份文件名单只建一次表（一条回答、一篇笔记里要认几十个链接） */
const tables = new WeakMap<readonly string[], { have: Set<string>; lower: Map<string, string>; byName: Map<string, string[]> }>()
function tableOf(files: readonly string[]) {
  let t = tables.get(files)
  if (!t) {
    const byName = new Map<string, string[]>()
    const lower = new Map<string, string>()
    for (const f of files) {
      const n = baseName(f).toLowerCase()
      const list = byName.get(n)
      if (list) list.push(f)
      else byName.set(n, [f])
      if (!lower.has(f.toLowerCase())) lower.set(f.toLowerCase(), f)
    }
    t = { have: new Set(files), lower, byName }
    tables.set(files, t)
  }
  return t
}

/**
 * findLinked 的头两步：照写着的路径认（1 相对这篇所在的文件夹，2 相对库根；大小写不一样也认），不按文件名在全库找。
 * 挪文件时用它分开「照路径就认得出」的链接和「只写了名字、靠全库找」的链接（move-links.ts 的 followWikiLinks）
 */
export function findLinkedByPath(files: readonly string[], notePath: string, written: string): string | null {
  const { have, lower } = tableOf(files)
  const raw = written.trim().replace(/^\.\//, '')
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return null
  const variants = [...new Set([raw, decode(raw)])]
  const tries: string[] = []
  const add = (p: string | null) => {
    if (!p) return
    tries.push(p)
    if (!hasExt(p)) tries.push(p + '.md')
  }
  // 「/」开头的是从库根写的（Obsidian 也这样认），不按这篇的文件夹认
  for (const v of variants) if (notePath && !raw.startsWith('/')) add(join(notePath, v))
  for (const v of variants) add(join('_', v))
  for (const p of tries) if (have.has(p)) return p
  for (const p of tries) {
    const ci = lower.get(p.toLowerCase())
    if (ci) return ci
  }
  return null
}

/**
 * 写着的链接目标 → 库里的文件（相对库根，/ 分隔）；找不到是 null。
 * files：库里的文件；notePath：写着这个链接的那篇（AI 回答没有，给空串 = 库根）；written：链接目标（# 后面的已经去掉，%xx 编码过的也行）。
 * ties：同名几篇离得一样近（同样近、路径一样长）时 'first' 照字母挑第一篇（嵌图），'none' 不猜（引用：找不到时有「搜索」）
 */
export function findLinked(files: readonly string[], notePath: string, written: string, o: { ties?: 'first' | 'none' } = {}): string | null {
  const { byName } = tableOf(files)
  const raw = written.trim().replace(/^\.\//, '')
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return null
  const at = findLinkedByPath(files, notePath, raw)
  if (at) return at
  // 3 按文件名在全库找；写了几截路径（剪藏/视频/x.md）的先挑后几截对得上的。「/」开头的不找（多半是这台机器上库外的绝对路径）
  if (raw.startsWith('/')) return null
  const want = decode(raw).replace(/^(?:\.\.?\/)+/, '').toLowerCase()
  const name = baseName(want)
  if (!name) return null
  const same = [name, hasExt(name) ? '' : name + '.md'].filter(Boolean).flatMap((x) => byName.get(x) ?? [])
  if (!same.length) return null
  const tails = want.includes('/') ? [want, hasExt(want) ? '' : want + '.md'].filter(Boolean) : []
  const tailHits = tails.length ? same.filter((f) => tails.some((t) => f.toLowerCase().endsWith('/' + t))) : []
  const pool = tailHits.length ? tailHits : same
  if (pool.length === 1) return pool[0]!
  const here = dirParts(notePath)
  const near = (f: string) => {
    const d = dirParts(f)
    let k = 0
    while (k < d.length && k < here.length && d[k] === here[k]) k++
    return k
  }
  const ranked = [...pool].sort((a, b) => near(b) - near(a) || a.length - b.length || a.localeCompare(b))
  const [a, b] = ranked
  if (o.ties === 'none' && b && near(a!) === near(b) && a!.length === b.length) return null
  return a!
}

/**
 * 库里一篇写成双链时 [[ ]] 里写什么：名字（不带 .md，别的文件带扩展名）；全库同名的不止一篇时往前带上文件夹，带到全库唯一为止。
 * 写好以后照 findLinked 认一遍，认回来不是它（这篇所在的文件夹里另有同名的那种）就写全路径
 */
export function wikiTargetOf(path: string, files: readonly string[], notePath = ''): string {
  const md = /\.md$/i.test(path)
  const parts = (md ? path.slice(0, -3) : path).split('/')
  const low = files.map((f) => f.toLowerCase())
  for (let k = 1; k <= parts.length; k++) {
    const t = parts.slice(-k).join('/')
    const end = (md ? t + '.md' : t).toLowerCase()
    const count = low.filter((f) => f === end || f.endsWith('/' + end)).length
    if (count === 1 && findLinked(files, notePath, t, { ties: 'none' }) === path) return t
  }
  return md ? path.slice(0, -3) : path
}
