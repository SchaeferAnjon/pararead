// 把一篇论文的「看不懂」「有质疑」和 AI 问答写进画布笔记库里那篇配对笔记（写法在 src/shared/pairedNote.ts，全靠 @cn/format）。
// 平时是 cnLink 写（答完一问、放进库）；pairedNote:write 是开发、端到端用的接口（指定库和路径写一次）。两边框一块问的截图都走 writeBoxCrops。
import { ipcMain } from 'electron'
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { atomicWriteSync } from '@cn/atomic'
import { notePathFor } from '@cn/format'
import { annotationSection, boxCropPaths, chatSections, writeSections } from '../shared/pairedNote'
import { pageOfText } from '../shared/refs'
import { t } from '../shared/i18n'
import type { AskSection } from '@cn/format'
import type { ChatMessage } from '../shared/types'
import type { Ctx } from './ctx'
import { listAnnotations, listChats } from './db'

export interface BoxCrops {
  /** 这张截图在库里了（写成了、或者早就是这几个字节） */
  ok: (path: string) => boolean
  /** 这次新写的（要一起提交进库的 Git） */
  files: string[]
  /** 没写成的原因（有一张没写成就有）：笔记照写、那张不写链接，下次写这一篇再试 */
  error: string | null
}

/**
 * 框一块问的截图写进库（库根的 附件/<PDF 名>/，和画布笔记读 PDF 的截图同一个文件夹，@cn/format 的 attachDirFor）：
 * 先写图，写成的才在笔记里写链接（task-up6cz：0.2.7 写笔记那条路只写链接、从没写图）。图从 ParaRead 记着的那一问里来（chats.box 的 src、tr），
 * 库里已经是同样字节的不再写；以前只写了链接的，再写这一篇时补到链接指的位置（同一个名字）。
 */
export function writeBoxCrops(root: string, pdf: string, chats: ChatMessage[]): BoxCrops {
  const ok = new Set<string>()
  const files: string[] = []
  let error: string | null = null
  for (const m of chats) {
    if (m.role !== 'user' || !m.box) continue
    const p = boxCropPaths(pdf, m)
    for (const [path, data] of [[p.src, m.box.src], [p.tr, m.box.tr]] as const) {
      if (!path || !data) continue
      try {
        const f = join(root, path)
        const png = Buffer.from(data.replace(/^data:image\/\w+;base64,/, ''), 'base64')
        if (!png.length) throw new Error(t('截图是空的'))
        if (!(existsSync(f) && readFileSync(f).equals(png))) {
          atomicWriteSync(f, png, { mkdir: true })
          files.push(path)
        }
        ok.add(path)
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        const why = code === 'EACCES' || code === 'EPERM' || code === 'EROFS' ? t('没有写入权限') : code === 'ENOSPC' ? t('磁盘空间不足') : (e as Error).message
        error ??= `${why}（${path}）`
      }
    }
  }
  return { ok: (path) => ok.has(path), files, error }
}

/** 这一篇的 AI 问答几段（截图先写进库）：cnLink 答完一问、放进库，pairedNote:write 都用这一个 */
export function chatNoteSections(c: Ctx, paperId: string, root: string, pdf: string): { sections: AskSection[]; crops: BoxCrops } {
  const chats = listChats(c.db, paperId)
  const pages = c.library.pageTexts(paperId)
  const crops = writeBoxCrops(root, pdf, chats)
  return { sections: chatSections(pdf, chats, (q) => pageOfText(pages, q), crops.ok), crops }
}

/** 截图有没写成的：笔记写完以后报出来（界面上能重试） */
export function cropFailure(crops: BoxCrops): Error | null {
  return crops.error ? new Error(t('截图未能保存到画布笔记库：{0}', crops.error)) : null
}

export interface PairedWrite {
  /** 笔记在库里的路径 */
  note: string
  /** 写了几段（问题段 + 问答段） */
  sections: number
  /** 文件变了没有（同样的内容再写一次不动文件） */
  changed: boolean
}

/** 库里的相对路径：不许绝对路径、..、反斜杠，要是 PDF */
function vaultPdf(p: unknown): string {
  if (typeof p !== 'string' || !/\.pdf$/i.test(p) || isAbsolute(p) || p.includes('\\') || p.split('/').some((s) => s === '..' || s === '')) throw new Error(`不是库里的 PDF 路径：${String(p)}`)
  return p
}

export function writePairedNote(c: Ctx, paperId: string, vaultRoot: string, pdf: string): PairedWrite {
  const note = notePathFor(pdf)
  const file = join(vaultRoot, note)
  if (!existsSync(dirname(file))) throw new Error(`库里没有这个文件夹：${dirname(note) || '（根目录）'}`)
  const chat = chatNoteSections(c, paperId, vaultRoot, pdf)
  const sections = [
    ...listAnnotations(c.db, paperId)
      .map((a) => annotationSection(pdf, a))
      .filter((s) => s !== null),
    ...chat.sections,
  ]
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null
  const next = writeSections(before, pdf, note, sections)
  if (next === before) {
    const err = cropFailure(chat.crops)
    if (err) throw err
    return { note, sections: sections.length, changed: chat.crops.files.length > 0 }
  }
  // 先写临时文件再换名：画布笔记盯着这篇，不让它读到写了一半的
  const tmp = `${file}.pararead-${process.pid}.tmp`
  writeFileSync(tmp, next)
  renameSync(tmp, file)
  const err = cropFailure(chat.crops)
  if (err) throw err
  return { note, sections: sections.length, changed: true }
}

export function registerPairedNote(c: Ctx): void {
  ipcMain.handle('pairedNote:write', (_e, paperId: unknown, vaultRoot: unknown, pdf: unknown) => {
    if (typeof paperId !== 'string' || !paperId) throw new Error('没给论文')
    if (typeof vaultRoot !== 'string' || !isAbsolute(vaultRoot) || !existsSync(vaultRoot) || !statSync(vaultRoot).isDirectory()) throw new Error(`库的文件夹不对：${String(vaultRoot)}`)
    return writePairedNote(c, paperId, vaultRoot, vaultPdf(pdf))
  })
}
