// 划线笔记、划词解释、右栏回答的排版（lib/Markdown.tsx 的 CleanMarkdown，task-8nwdq）：先去掉模型漏进来的标签，再按 Markdown 排。
// 悬停卡、点开的笔记卡、解释框、右栏回答（aiChatHost 的 renderMarkdown）、左栏笔记都用它。样例是自己造的「存下的旧笔记」：开头带「<answer>」
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { CleanMarkdown } from '../src/renderer/src/lib/Markdown'

const html = (text: string) => renderToStaticMarkup(createElement(CleanMarkdown, { text, className: 'md' }))

const OLD = `<answer>在这段里，**基线数据集** 是作者拿来对标的先前研究（引用 [10]）。

**它是什么**：全称 *Database for Emotion Analysis*，有两点：
- 32 名被试
- 40 段视频

分数按 $s > 5$ 二分，平均 $$\\bar{x} = \\frac{1}{n}\\sum_i x_i$$

[主页](https://example.org/x)</answer>`

it('存下的旧笔记：开头的 <answer>、结尾的 </answer> 不显示', () => {
  const h = html(OLD)
  expect(h).not.toMatch(/&lt;\/?answer&gt;|<\/?answer>/)
  expect(h.startsWith('<div class="md"><p>在这段里')).toBe(true)
})

it('加粗、斜体、列表、行内和独立公式、链接都排好，不露星号和美元符号', () => {
  const h = html(OLD)
  expect(h).toContain('<strong>基线数据集</strong>')
  expect(h).toContain('<strong>它是什么</strong>')
  expect(h).toContain('<em>Database for Emotion Analysis</em>')
  expect(h.match(/<li>/g)?.length).toBe(2)
  expect(h.match(/class="katex"/g)?.length).toBeGreaterThanOrEqual(2)
  expect(h).toContain('href="https://example.org/x"')
  const text = h.replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, '').replace(/<[^>]+>/g, '')
  expect(text).not.toMatch(/\*\*|\$/)
})

it('思考块、档位标记也不显示；正文里提到的 <think> 照样显示', () => {
  expect(html('<thinking>先想想</thinking>\n\n**结论**：好。')).toBe('<div class="md"><p><strong>结论</strong>：好。</p></div>')
  expect(html('<thinking_mode>auto</thinking_mode>好。')).toBe('<div class="md"><p>好。</p></div>')
  expect(html('R1 要求把推理写进 `<think>` 标签。')).toContain('<code>&lt;think&gt;</code>')
})

it('自己写的普通笔记照原样排', () => {
  expect(html('记一下 **重点**')).toBe('<div class="md"><p>记一下 <strong>重点</strong></p></div>')
})
