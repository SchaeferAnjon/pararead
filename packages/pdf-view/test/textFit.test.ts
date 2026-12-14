// 文字层对齐画面（textFit.ts）：按 pdf.js 的操作表算出的每个字的位置，和 PyMuPDF 量的一样；文字块里的字一个个对上；拆词时字距调整的宽不摊进字里。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { charsInBox, glyphBoxes, matchSpans, words, type CharBox, type GlyphBox } from '../src/textFit'

const ROOT = join(__dirname, '..', '..', '..')
const PDFS: Record<string, string> = {
  'paper-a': join(ROOT, 'apps/pararead/scripts/e2e/sample/paper-a.pdf'),
  formula: join(ROOT, 'apps/apple/CanvasCore/Tests/CanvasCoreTests/Fixtures/formula.pdf')
}
const truth = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'glyph-truth.json'), 'utf8')) as { pages: Record<string, [string, number, number][]> }

async function boxesOf(file: string): Promise<GlyphBox[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const fonts = join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/'
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(file)), standardFontDataUrl: fonts }).promise
  const page = await doc.getPage(1)
  const ops = await page.getOperatorList()
  const vp = page.getViewport({ scale: 1 })
  const out = glyphBoxes(ops, pdfjs.OPS, (n) => (page.commonObjs.has(n) ? page.commonObjs.get(n) : undefined), vp.transform)
  return out
}

describe('每个字在页面上的位置（照画布的算法）', () => {
  for (const name of Object.keys(PDFS))
    it(`${name}：和 PyMuPDF 量的字的起点一样（误差 0.05 点以内）`, async () => {
      const got = await boxesOf(PDFS[name]!)
      const want = truth.pages[name]!
      let worst = 0
      for (const [c, x, y] of want) {
        const near = got.filter((g) => g.u.normalize('NFKC') === c.normalize('NFKC') && Math.abs(g.y - y) < 0.5)
        expect(near.length, `${c} @ ${x},${y}`).toBeGreaterThan(0)
        worst = Math.max(worst, Math.min(...near.map((g) => Math.abs(g.x0 - x))))
      }
      expect(worst).toBeLessThan(0.05)
    })
})

const box = (x0: number, x1: number): { x0: number; x1: number } => ({ x0, x1 })

describe('文字块里的字一个个对上', () => {
  it('pdf.js 自己补的空格跳过；连字（ﬁ）几个字平分它的宽', () => {
    const glyphs: GlyphBox[] = [
      { u: 'a', x0: 0, x1: 5, y: 10 },
      { u: 'ﬁ', x0: 5, x1: 15, y: 10 },
      { u: 'b', x0: 30, x1: 35, y: 10 }
    ]
    expect(matchSpans(['afi', ' b'], glyphs)).toEqual([[box(0, 5), box(5, 10), box(10, 15)], [null, box(30, 35)]])
  })
  it('文字块里多出来的字（操作表里没有）是 null，不打乱后面的', () => {
    expect(matchSpans(['a?b'], [{ u: 'a', x0: 0, x1: 1, y: 0 }, { u: 'b', x0: 2, x1: 3, y: 0 }])).toEqual([[box(0, 1), null, box(2, 3)]])
  })
})

describe('拆词', () => {
  it('词只占它自己的字；两端对齐多出来的宽给空白', () => {
    expect(words('ab  cd', [box(0, 2), box(2, 4), null, null, box(10, 12), box(12, 14)])).toEqual([
      { text: 'ab', left: 0, width: 4, chars: [box(0, 2), box(2, 4)] },
      { text: '  ', left: 4, width: 6 },
      { text: 'cd', left: 10, width: 4, chars: [box(10, 12), box(12, 14)] }
    ])
  })
  it('对上的字不到八成、或者有词一个字都没对上：照原样（null）', () => {
    expect(words('abcde', [box(0, 1), null, null, box(3, 4), box(4, 5)])).toBeNull()
    expect(words('abcdefgh i', [...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => box(k, k + 1)), null, null])).toBeNull()
  })
  it('词从右往左排（对错了）：照原样', () => {
    expect(words('ab cd', [box(10, 11), box(11, 12), null, box(0, 1), box(1, 2)])).toBeNull()
  })
})

// 一行字：每个字宽 10，从 x 起排，上下 0 到 20
const line = (text: string, x = 0, top = 0): CharBox[] => [...text].map((c, i) => ({ c, left: x + i * 10, right: x + i * 10 + 10, top, bottom: top + 20 }))

describe('框一块取框里的字：字的中心在框里才算', () => {
  it('框边压着半个字（中心正好在框边上）：不取；压过一半（中心在框里）：取', () => {
    // 「abcdef」：c 是 20 到 30，中心 25
    expect(charsInBox([line('abcdef')], { left: 25, top: -5, right: 100, bottom: 25 })).toBe('def')
    expect(charsInBox([line('abcdef')], { left: 24, top: -5, right: 100, bottom: 25 })).toBe('cdef')
    // 右边同理：e 是 40 到 50，中心 45
    expect(charsInBox([line('abcdef')], { left: -5, top: -5, right: 45, bottom: 25 })).toBe('abcd')
  })
  it('上下也一样：一行只露出下半截（中心在框外）的不取', () => {
    const two = [line('upper', 0, 0), line('lower', 0, 30)]
    // 第一行 0 到 20，中心 10；框从 10 起
    expect(charsInBox(two, { left: -5, top: 10, right: 100, bottom: 60 })).toBe('lower')
    expect(charsInBox(two, { left: -5, top: 9, right: 100, bottom: 60 })).toBe('upper lower')
  })
  it('只碰到框的字（以前「碰到就算」会取）现在不取', () => {
    expect(charsInBox([line('ab')], { left: 19, top: -5, right: 40, bottom: 25 })).toBe('')
  })
  it('一行里取到的字中间隔着没取的：空一格；空宽的字不算', () => {
    const l = line('ab cd')
    l[2] = { ...l[2]!, right: l[2]!.left }
    expect(charsInBox([l], { left: -5, top: -5, right: 100, bottom: 25 })).toBe('ab cd')
  })
})
