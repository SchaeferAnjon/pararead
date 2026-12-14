// 不许有全局的 ::highlight 规则（2026-12-14 task-dhekd，用户对照 176% 放大、拖动卡）：
// 全局的 ::highlight(名字) 让页面上每个元素都要多算一遍这种高亮的样式，PDF 文字层一页几千个字块（textFit 一词两个 span），
// 41 条全局规则时建一页文字层的样式从 20 毫秒涨到 400 多毫秒，换倍数、翻到新页时卡。高亮规则要写在用得到的那一块下面
// （重排的 .reflow-scroller、搜索框开着时的 .finding）。
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '../src/renderer/src')
const cssFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? cssFiles(p) : p.endsWith('.css') ? [p] : []
  })

/** 一份 CSS 里每个选择器（逗号分开的每一项）里 ::highlight 前面没有别的东西的 */
function globalHighlights(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: string[] = []
  for (const m of text.matchAll(/([^{}]*)\{/g)) {
    for (const sel of m[1].split(',')) {
      const s = sel.trim()
      if (/^(\*\s*)?::highlight\(/.test(s)) out.push(s)
    }
  }
  return out
}

describe('::highlight 规则都限在用得到的那一块里', () => {
  it('认得出全局的', () => {
    expect(globalHighlights('::highlight(a) { color: red }\n.x ::highlight(b) { color: red }\n.y, *::highlight(c) {}')).toEqual(['::highlight(a)', '*::highlight(c)'])
  })
  it('ParaRead 界面的样式里一条全局的都没有', () => {
    const bad = cssFiles(SRC).flatMap((f) => globalHighlights(readFileSync(f, 'utf8')).map((s) => `${f.slice(SRC.length + 1)}: ${s}`))
    expect(bad).toEqual([])
  })
})
