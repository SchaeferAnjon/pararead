// PDF 自带的网址链接（annotLinks）和认出来的合在一起（mergeLinks），task-blobz
import { describe, expect, it } from 'vitest'
import { annotLinks, lineBoxes, mergeLinks, type PageLink } from '../src/links'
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

// 同一行的几块并成一块（网址方框、画布笔记读 PDF 的划线共用，task-8nwdq：一道线一行一块，不叠层）
describe('同一行的几块并成一块', () => {
  const r = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
  it('一行里一个词一块、外层里层叠着的：并成一块，从头一个词的左边到最后一个词的右边', () => {
    // 「A」「linear」「map」三个词，后两个词外层 span、里层 span、字各一块叠着
    const rows = lineBoxes([r(100, 50, 110, 66), r(114, 50, 160, 66), r(114, 51, 160, 65), r(114, 50, 160, 66), r(164, 50, 200, 66), r(164, 50, 200, 66)])
    expect(rows).toEqual([{ left: 100, top: 50, right: 200, bottom: 66, width: 100, height: 16 }])
  })
  it('两行分开两块，按先后', () => {
    const rows = lineBoxes([r(300, 50, 400, 66), r(100, 70, 180, 86), r(190, 71, 250, 85)])
    expect(rows.map((x) => [x.left, x.top, x.right, x.bottom])).toEqual([
      [300, 50, 400, 66],
      [100, 70, 250, 86],
    ])
  })
})

