/**
 * 文件夹改名、文件挪走以后，md 里写着旧路径的地方跟着改：相对链接（图片、PDF、别的笔记）和带路径的双链 [[课程/ecp/第一讲]]。
 * 只看路径，不改别的字；指的东西没挪、这篇自己也没挪的链接一个字不动（打开再保存文件不变）。
 */
import { relativeLink, resolveLink } from './blocks'
import { findLinked, findLinkedByPath, mdDest, mdLinks, unescapeDest, wikiTargetOf } from './note-link'
import { pickEmbed } from './wiki-label'

/** 库里的旧路径 → 新路径；不受影响的返回 null */
export type PathMap = (path: string) => string | null

/** 文件夹 from 改成 to：它自己和里面的东西都换前缀 */
export function folderMap(from: string, to: string): PathMap {
  return (p) => (p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : null)
}

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

/**
 * 一篇 md 里的链接按挪动改好。
 * oldPath / newPath：这篇自己挪之前 / 之后的路径（没挪就一样）；map：别的东西挪到了哪。
 */
export function remapLinks(text: string, oldPath: string, newPath: string, map: PathMap): string {
  const sameDir = dirOf(oldPath) === dirOf(newPath)
  // [字](链接)、![图](地址)：照 CommonMark 认（目标里成对的括号、<尖括号>、直接写了空格的 .md / .pdf，note-link.ts，task-r79us），只换目标那一截
  let out = ''
  let at = 0
  for (const m of mdLinks(text).sort((a, b) => a.destFrom - b.destFrom)) {
    const url = text.slice(m.destFrom, m.destTo)
    const angle = text[m.destFrom - 1] === '<'
    if (/^([a-z][a-z0-9+.-]*:|#|\/)/i.test(url)) continue
    const cut = url.search(/[#?]/)
    const path = cut === -1 ? url : url.slice(0, cut)
    const suffix = cut === -1 ? '' : url.slice(cut)
    if (!path) continue
    const abs = resolveLink(oldPath, unescapeDest(path))
    if (!abs) continue
    const target = map(abs) ?? abs
    if (sameDir && target === abs) continue
    out += text.slice(at, m.destFrom) + mdDest(relativeLink(newPath, target), angle) + suffix
    at = m.destTo
  }
  out += text.slice(at)
  // 双链平时只写名字（改名时 relink 管）；写了路径的才看
  out = out.replace(/\[\[([^\]|#^\n]+\/[^\]|#^\n]*)(?=[\]|#^])/g, (all, inner: string) => {
    const t = inner.trim()
    const direct = map(t)
    if (direct !== null) return `[[${direct}`
    const md = map(t + '.md')
    return md !== null && md.endsWith('.md') ? `[[${md.slice(0, -3)}` : all
  })
  // 数据库（```base 代码块）的数据源 file.inFolder("文件夹")：文件夹改名、挪走时跟着换，不然表变成 0 条；
  // 关联列连到的文件夹（properties 里的 to: 课程/ecp/练习）也一样，不然关联、汇总全空（数据库第三批）
  out = out.replace(/^(```base[^\n]*\n)([\s\S]*?)(^```)/gm, (_all, open: string, body: string, close: string) => {
    const next = body
      .replace(/(file\.inFolder\(\s*)(["'])([^"'\n]+)\2/g, (m, a: string, q: string, folder: string) => {
        const to = map(folder)
        return to === null ? m : a + q + to + q
      })
      .replace(/^([ \t]+to:[ \t]+)(["']?)([^"'\n#]*?[^"'\n#\s])\2([ \t]*(?:#.*)?)$/gm, (m, a: string, q: string, folder: string, tail: string) => {
        const to = map(folder.replace(/\/+$/, ''))
        return to === null ? m : a + q + to + q + tail
      })
    return open + next + close
  })
  return out
}

/**
 * 库里一个文件在原处换了名字（大 GIF 转成同名 MP4，task-va5o6）：一篇里指着它的链接都换成新文件。
 * 相对链接（`![](附件/x.gif)`）、带路径的双链照 remapLinks；只写名字（或路径后几截）的双链和嵌入（`![[x.gif]]`、`![[x.gif|300]]`、`[[x.gif]]`）
 * 照 Obsidian 的找法（pickEmbed）认出指的就是它的，才把名字换掉，| 后面的宽度、说明照留。files：库里的文件（换名之前的）
 */
export function renameFileLinks(text: string, notePath: string, from: string, to: string, files: readonly string[]): string {
  const out = remapLinks(text, notePath, notePath, (p) => (p === from ? to : null))
  const toName = to.slice(to.lastIndexOf('/') + 1)
  return out.replace(/\[\[([^\]|#^\n]+)(?=[\]|#^])/g, (all, inner: string) => {
    const t = inner.trim()
    if (t === to || pickEmbed(files, notePath, t) !== from) return all
    return `[[${t.slice(0, t.lastIndexOf('/') + 1)}${toName}`
  })
}

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/**
 * 挪了文件以后，只写名字或后几截路径的双链和嵌入（[[讲解.html]]、![[图.png]]、[[study project 2/讲解]]）还指着原来那一个。
 * 照 findLinked 的找法：挪之前认出指的是谁（before、oldNote），挪之后照样认得出它（挪了的换成新路径）就一个字不动；
 * 认不出了（写的那几截路径对不上了、同名的另一个离这篇更近了）改成新位置上认得出的写法（wikiTargetOf），| 后面的别名、宽度和 # 后面的照留。
 * 照写着的路径就认得出的（[[课程/ecp/第一讲]]，remapLinks 已经改好的）不动。
 * oldNote / newNote：这篇挪之前 / 之后的路径（没挪就一样）；before / after：挪之前 / 之后库里的文件；map：挪了的旧路径 → 新路径
 */
export function followWikiLinks(text: string, oldNote: string, newNote: string, before: readonly string[], after: readonly string[], map: PathMap): string {
  if (!text.includes('[[')) return text
  const have = new Set(after)
  return text.replace(/\[\[([^\]|#^\n]+)(?=[\]|#^])/g, (all, inner: string) => {
    const t = inner.trim()
    if (!t || findLinkedByPath(after, newNote, t)) return all
    const was = findLinked(before, oldNote, t)
    if (!was) return all
    const want = map(was) ?? was
    if (!have.has(want)) return all
    // 写了几截路径的（[[study project 2/讲解.html]]）那几截要还对得上：对不上了即使按名字还找得到也改
    const tail = t.includes('/') ? safeDecode(t).toLowerCase() : ''
    const fits = !tail || [want, want.replace(/\.md$/i, '')].some((w) => w.toLowerCase() === tail || w.toLowerCase().endsWith('/' + tail))
    if (fits && findLinked(after, newNote, t) === want) return all
    return `[[${wikiTargetOf(want, after, newNote)}`
  })
}
