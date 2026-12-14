// 回答、讲解里的 Markdown（react-markdown，lib/Markdown.tsx）：中文标点挨着 ** 也加粗、挨着 ~~ 也出删除线，和画布笔记同一份规则（@cn/format 的 emphasisFlags，task-87ztb）
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { CJK_BOLD, CJK_STRIKE, CM_KEEP, CM_KEEP_STRIKE } from '@cn/format/test/emphasis-samples'
import { Markdown } from '../src/renderer/src/lib/Markdown'

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }))

it('中文标点挨着 ** 也加粗、斜体，不露记号', () => {
  for (const md of CJK_BOLD) {
    const inner = md.slice(md.indexOf('**') + 2, md.lastIndexOf('**')).replace(/"/g, '&quot;')
    expect(html(md), md).toContain(`<strong>${inner}</strong>`)
    expect(html(md), md).not.toContain('*')
    const it1 = md.replace(/\*\*/g, '*')
    expect(html(it1), it1).toContain(`<em>${inner}</em>`)
  }
})

it('中文标点挨着 ~~ 也出删除线；GFM 原来的照旧', () => {
  for (const md of CJK_STRIKE) {
    expect(html(md), md).toContain(`<del>${md.slice(md.indexOf('~~') + 2, md.lastIndexOf('~~')).replace(/"/g, '&quot;')}</del>`)
    expect(html(md), md).not.toContain('~')
  }
  for (const { md, strike } of CM_KEEP_STRIKE) expect(html(md).includes('<del>'), md).toBe(strike)
  // 单个 ~ 照 remark-gfm 原来的（singleTilde 默认开）
  expect(html('~删。~后')).toContain('<del>删。</del>后')
})

it('CommonMark 原来的结果不变', () => {
  for (const { md, bold } of CM_KEEP) expect(html(md).includes('<strong>'), md).toBe(bold)
  // 和别的行内记号一起：删除线、链接、行内公式
  expect(html('**下一步：**读 ~~旧的~~ [论文](https://x.y) $x$')).toMatch(/<strong>下一步：<\/strong>读 <del>旧的<\/del> <a href="https:\/\/x.y"[^>]*>论文<\/a> <span class="katex"/)
})
