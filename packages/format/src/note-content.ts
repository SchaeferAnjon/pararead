/**
 * 一篇笔记（白板、文档都一样）上有什么：文字、手写、图片、嵌入物（task-7e7ls，2026-12-13）。
 * 「是不是空的」全软件只用这一个判断（isBlankContent）：四样里有任何一样就不是空的。
 * 起因：只用 iPad 手写的白板，md 里只有开头信息或一个标题，手写存在 附件/<笔记>/笔迹.ink，只看 md 的地方（AI、关标签时丢掉空的新笔记）
 * 会把它当成空的。纯函数，不碰文件；主进程读好 md、笔迹文件、附件文件夹交进来（apps/notes/src/main/note-content.ts）。
 */
import { IMAGE_EXTS } from './media'
import { inkStrokes, parseInk } from './ink'
import { parseDecorLine } from './ink-decor'

export interface NoteContent {
  /** 写的字有几个（不算空白、开头信息、开头那行「# 标题」、注释、图片和嵌入的写法） */
  text: number
  /** 手写几笔（笔迹.ink 里的笔画） */
  ink: number
  /** 贴纸、胶带几个（笔迹.ink 里的装饰行） */
  decor: number
  /** 图片几张：正文里引用的，加上这篇自己附件文件夹里的图（没引用的也算，比如 iPad 以前存的手写图） */
  images: number
  /** 嵌入物几个：![[别的笔记 / PDF]]、数据库（```base）、视频 */
  embeds: number
}

const IMAGE = new RegExp(`\\.(${IMAGE_EXTS.join('|')})$`, 'i')
const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm

/** 笔迹文件里有几笔、几个装饰（没有文件就是空字） */
export function inkContent(ink: string): { ink: number; decor: number } {
  if (!ink) return { ink: 0, decor: 0 }
  const doc = parseInk(ink)
  const decor = doc.lines.filter((l) => l.kind === 'other' && parseDecorLine(l.raw)).length
  return { ink: inkStrokes(doc).length, decor }
}

/** md 里的字、图、嵌入物 */
export function mdContent(md: string): Pick<NoteContent, 'text' | 'images' | 'embeds'> {
  let images = 0
  let embeds = 0
  let body = md.replace(/^﻿/, '').replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '')
  // 数据库表、代码块：数据库算嵌入物，别的代码块算字
  body = body.replace(FENCE, (m) => {
    if (/^ {0,3}(`{3,}|~{3,})[ \t]*base\b/.test(m)) {
      embeds++
      return ''
    }
    return m.replace(/^[^\n]*\n|\n[^\n]*$/g, '')
  })
  // 视频（剪藏的视频、白板上的视频卡写成注释）
  embeds += (body.match(/<!--\s*video\b/g) ?? []).length
  body = body.replace(/<!--[\s\S]*?-->/g, '')
  body = body.replace(/!\[\[([^\]\n]*)\]\]/g, (_m, target: string) => {
    if (IMAGE.test(target.split('|')[0]!.trim())) images++
    else embeds++
    return ''
  })
  body = body.replace(/!\[[^\]\n]*\]\((?:<[^>\n]*>|[^)\n]*)\)/g, () => {
    images++
    return ''
  })
  body = body.replace(/<img\b[^>]*>/gi, () => {
    images++
    return ''
  })
  body = body.replace(/<iframe\b[\s\S]*?(?:<\/iframe>|\/>)/gi, () => {
    embeds++
    return ''
  })
  // 开头那行「# 标题」是这篇的名字，不算写的字
  body = body.replace(/^\s*#[ \t]+[^\n]*(?:\n|$)/, '')
  return { text: body.replace(/\s+/g, '').length, images, embeds }
}

/**
 * 一篇的全部内容。own：这篇自己附件文件夹（附件/<笔记路径去掉 .md>/）里的文件名（笔迹.ink 不用交）：
 * 里面的图片都算这篇的图，和正文引用的取大的（正文里的图一般就是这里的，不重复算）
 */
export function noteContent(md: string, ink: string, own: readonly string[] = []): NoteContent {
  const m = mdContent(md)
  const k = inkContent(ink)
  const files = own.filter((f) => IMAGE.test(f)).length
  return { text: m.text, ink: k.ink, decor: k.decor, images: Math.max(m.images, files), embeds: m.embeds }
}

/** 空的：字、手写、贴纸胶带、图片、嵌入物一样都没有 */
export const isBlankContent = (c: NoteContent): boolean => !c.text && !c.ink && !c.decor && !c.images && !c.embeds

/** 有 AI 读不懂的内容（手写、贴纸胶带、图片）：AI 要删、清空、整篇覆盖它之前先问用户 */
export const hasUnreadable = (c: NoteContent): boolean => c.ink + c.decor + c.images > 0

/** 一段 md 里引用的图片和嵌入物（原样的写法）：整篇覆盖、改一段时看哪些没了 */
export function mediaRefs(md: string): string[] {
  const out: string[] = []
  for (const m of md.matchAll(/!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\((?:<[^>\n]*>|[^)\n]*)\)|<img\b[^>]*>/gi)) out.push(m[0])
  return out
}
