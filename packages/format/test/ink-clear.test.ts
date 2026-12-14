import { describe, expect, it } from 'vitest'
import { BOARD_COL_GAP, BOARD_COL_W, type BoardBox, clearSpot, encodePoints, flowPastInk, freeInkBoxes, type InkPoint, newReadingNote, notePathFor, splitDoc } from '../src'

/** 一笔：从 (x0,y0) 画到 (x1,y1)，宽 w（相对组原点） */
const line = (x0: number, y0: number, x1: number, y1: number, w = 4): string =>
  encodePoints(
    Array.from({ length: 5 }, (_, i): InkPoint => ({ x: x0 + ((x1 - x0) * i) / 4, y: y0 + ((y1 - y0) * i) / 4, w, f: 0.5, t: i * 0.01, az: 0, al: Math.PI / 2, h: w, o: 1 })),
  )
const inkFile = (rows: object[]) => ['{"ink":1}', ...rows.map((r) => JSON.stringify(r))].join('\n') + '\n'

describe('freeInkBoxes：钉在白板上的手写各占哪一块', () => {
  it('一组一块，算上笔宽；挂在卡上的、读 PDF 上写的不算', () => {
    const ink = inkFile([
      { g: 'free0001', x: 1000, y: 100 },
      { id: 's1', g: 'free0001', pen: 'pen', c: '#1d2421', p: line(0, 0, 200, 50) },
      { id: 's2', g: 'free0001', pen: 'pen', c: '#1d2421', p: line(0, 80, 100, 120) },
      { g: 'card0001', on: 'a1', x: 10, y: 10 },
      { id: 's3', g: 'card0001', pen: 'pen', c: '#1d2421', p: line(0, 0, 50, 50) },
      { g: 'page0001', pg: 2, x: 10, y: 10 },
      { id: 's4', g: 'page0001', pen: 'pen', c: '#1d2421', p: line(0, 0, 50, 50) },
    ])
    expect(freeInkBoxes(ink)).toEqual([{ x: 998, y: 98, w: 204, h: 124 }])
  })
  it('没有手写、点列认不出：没有', () => {
    expect(freeInkBoxes('{"ink":1}\n')).toEqual([])
    expect(freeInkBoxes(inkFile([{ g: 'g1', x: 0, y: 0 }, { id: 's', g: 'g1', pen: 'pen', c: '#000000', p: 'x,y' }]))).toEqual([])
  })
})

describe('flowPastInk：一排里的列让开手写', () => {
  const W = BOARD_COL_W
  const G = BOARD_COL_GAP
  const at = { x: 92, y: 64 }
  const col = (h: number) => ({ w: W, h })
  const overlaps = (xs: number[], cols: { w: number; h: number }[], ink: { x: number; y: number; w: number; h: number }[]) =>
    xs.some((x, i) => ink.some((b) => b.x < x + cols[i]!.w && b.x + b.w > x && b.y < at.y + cols[i]!.h && b.y + b.h > at.y))

  it('没有手写：照原来一列挨一列', () => {
    expect(flowPastInk([col(300), col(500), col(200)], at, [])).toEqual([92, 92 + W + G, 92 + 2 * (W + G)])
  })

  it('手写写在最后一列右边的空处：新记的一列不落在手写上，跳到手写右边', () => {
    // 两列，手写在第三列本该在的地方
    const ink = [{ x: 92 + 2 * (W + G) + 30, y: 120, w: 300, h: 200 }]
    const before = flowPastInk([col(400), col(400)], at, ink)
    expect(before).toEqual([92, 92 + W + G])
    const cols = [col(400), col(400), col(600)]
    const after = flowPastInk(cols, at, ink)
    expect(after.slice(0, 2)).toEqual(before)
    expect(after[2]).toBe(ink[0]!.x + ink[0]!.w + G)
    expect(overlaps(after, cols, ink)).toBe(false)
  })

  it('一排中间多了一列（同一处接着问）：后面被挤过去的列也让开手写，手写不动', () => {
    const ink = [{ x: 92 + 3 * (W + G) + 10, y: 70, w: 200, h: 150 }]
    const cols = [col(300), col(300), col(300), col(300)]
    const xs = flowPastInk(cols, at, ink)
    expect(xs.slice(0, 3)).toEqual([92, 92 + W + G, 92 + 2 * (W + G)])
    expect(xs[3]).toBe(ink[0]!.x + 200 + G)
    expect(overlaps(xs, cols, ink)).toBe(false)
  })

  it('手写在一列下面：列不够高碰不到就不动；列长高了碰到就整列跳开', () => {
    const ink = [{ x: 150, y: 900, w: 200, h: 80 }]
    expect(flowPastInk([col(500)], at, ink)).toEqual([92])
    const tall = [col(1200)]
    const xs = flowPastInk(tall, at, ink)
    expect(xs[0]).toBe(150 + 200 + G)
    expect(overlaps(xs, tall, ink)).toBe(false)
  })

  it('几块手写连着挡：一直跳到都不挡的地方', () => {
    const ink = [
      { x: 100, y: 64, w: 300, h: 100 },
      { x: 420, y: 300, w: 300, h: 100 },
    ]
    const cols = [col(600)]
    const xs = flowPastInk(cols, at, ink)
    expect(xs[0]).toBe(420 + 300 + G)
    expect(overlaps(xs, cols, ink)).toBe(false)
  })

  it('手写在这一排上面（比列头还高）不挡', () => {
    expect(flowPastInk([col(300)], at, [{ x: 92, y: -200, w: 400, h: 100 }])).toEqual([92])
  })
})

describe('clearSpot：新卡放在画面里不压手写、不压别的卡的空处（和 iPad ClearSpotTests 同样 7 条）', () => {
  const card = { w: 400, h: 96 }
  const view = { x: 100, y: 100, w: 900, h: 600 }
  const G = BOARD_COL_GAP
  const hits = (x: number, y: number, w: number, h: number, boxes: BoardBox[]) => boxes.some((b) => b.x < x + w && b.x + b.w > x && b.y < y + h && b.y + b.h > y)

  it('near 那里本来就空：原地放', () => {
    expect(clearSpot(card, { x: 300, y: 200 }, view, [{ x: 0, y: 600, w: 100, h: 50 }])).toEqual({ x: 300, y: 200, inView: true })
  })
  it('near 压着一行手写、右边有空：跳到手写右边再空一个列间距（同 flowPastInk）', () => {
    expect(clearSpot(card, { x: 300, y: 200 }, view, [{ x: 250, y: 180, w: 200, h: 60 }])).toEqual({ x: 450 + G, y: 200, inView: true })
  })
  it('画面中间一行行写满、上面有空：放到上面的空处，不压手写', () => {
    const ink = Array.from({ length: 8 }, (_, i) => ({ x: 40, y: 330 + i * 96, w: 1660, h: 56 }))
    const s = clearSpot(card, { x: 400, y: 300 }, view, ink)
    expect(s.inView).toBe(true)
    expect(hits(s.x - G, s.y - G, card.w + 2 * G, card.h + 2 * G, ink)).toBe(false)
    expect(s.y + card.h <= 330 - G && s.y >= view.y).toBe(true)
  })
  it('别的卡也让开：near 压着一张卡就换到旁边', () => {
    const cards = [{ x: 280, y: 180, w: 400, h: 140 }]
    const s = clearSpot(card, { x: 300, y: 200 }, view, cards)
    expect(s.inView).toBe(true)
    expect(hits(s.x, s.y, card.w, card.h, cards)).toBe(false)
  })
  it('画面里写满了：放在 near 那一行、所有手写的右边（画面外，inView 假）', () => {
    const ink = Array.from({ length: 12 }, (_, i) => ({ x: 40, y: 60 + i * 70, w: 1660, h: 56 }))
    const s = clearSpot(card, { x: 400, y: 300 }, view, ink)
    expect(s).toEqual({ x: 1700 + G, y: 300, inView: false })
    expect(hits(s.x, s.y, card.w, card.h, ink)).toBe(false)
  })
  it('画面比卡还窄：不在画面里找，直接放手写外沿；画面给空框也一样（AI 加卡）', () => {
    const ink = [{ x: 0, y: 0, w: 300, h: 300 }]
    expect(clearSpot(card, { x: 10, y: 10 }, { x: 0, y: 0, w: 300, h: 600 }, ink)).toEqual({ x: 300 + G, y: 10, inView: false })
    expect(clearSpot(card, { x: 10, y: 10 }, { x: 0, y: 0, w: 0, h: 0 }, ink)).toEqual({ x: 300 + G, y: 10, inView: false })
  })
  it('上下一样近时先往下', () => {
    const ink = [{ x: 0, y: 400, w: 2000, h: 50 }]
    expect(clearSpot(card, { x: 300, y: 377 }, { x: 0, y: 0, w: 2000, h: 2000 }, ink)).toEqual({ x: 300, y: 450 + G, inView: true })
  })
})

describe('配对笔记：一篇 PDF 只有一篇笔记', () => {
  it('新建的配对笔记就是 notePathFor 那一篇，开头配上这份 PDF；白板看法下只有标题、没有列', () => {
    const pdf = '课程/ecp/Lecture05.pdf'
    expect(notePathFor(pdf)).toBe('课程/ecp/Lecture05 笔记.md')
    const md = newReadingNote(pdf, new Date(2026, 11, 13))
    expect(md).toContain('来源: "[[Lecture05.pdf]]"')
    expect(md.endsWith('# Lecture05 笔记\n')).toBe(true)
    const b = splitDoc(md)
    expect(b.title).toBe('Lecture05 笔记')
    expect(b.columns.filter((c) => c.cards.length || c.head)).toEqual([])
  })
})
