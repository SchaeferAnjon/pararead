// PDF 自带的网址链接（annotLinks）和认出来的合在一起（mergeLinks），task-blobz
import { describe, expect, it } from 'vitest'
import { annotLinks, mergeLinks, type PageLink } from '../src/links'
// @ts-expect-error 测试样本是 .mjs（端到端脚本也用它）
import { LINKS, linksPdf } from './fixtures/links-pdf.mjs'

async function open(links: boolean) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  return pdfjs.getDocument({ data: new Uint8Array(linksPdf({ links })) }).promise
}

describe('PDF 自带的网址链接', () => {
  it('读出网址和页内比例的方框；没带链接的页、译页（不带注释）是空的', async () => {
    const doc = await open(true)
    const p1 = await annotLinks(doc, 1)
    expect(p1.map((l) => l.url)).toEqual([LINKS.site])
    const [x, y, w, h] = p1[0]!.boxes[0]!
    expect(x).toBeCloseTo(71 / 612, 3)
    expect(y).toBeGreaterThan(0.2)
    expect(y + h).toBeLessThan(0.3)
    expect(w).toBeGreaterThan(0.1)
    expect(await annotLinks(doc, 2)).toEqual([])
    expect(await annotLinks(await open(false), 1)).toEqual([])
  })
})

describe('合在一起', () => {
  const pdf: PageLink = { url: 'https://a.org/full', from: 'pdf', boxes: [[0.1, 0.1, 0.3, 0.02]] }
  it('认出来的大半盖在自带链接下面：用自带的', () => {
    const text: PageLink = { url: 'https://a.org/fu', from: 'text', boxes: [[0.12, 0.1, 0.2, 0.02]] }
    expect(mergeLinks([pdf], [text])).toEqual([pdf])
  })
  it('不重叠的都留着', () => {
    const text: PageLink = { url: 'https://b.org', from: 'text', boxes: [[0.1, 0.5, 0.2, 0.02]] }
    expect(mergeLinks([pdf], [text])).toEqual([pdf, text])
  })
})
