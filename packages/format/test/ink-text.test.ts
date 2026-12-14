// 白板手写转成文字（task-276m4）：识别出的字写成白板 md 里一张普通卡，位置行上记 ink-from（来自哪几组笔迹），笔迹文件不动；
// 打开再保存不变、挪卡 / 摆回原样 / 拖回列里都留着来源；旧版本（只认 x、y 的读法）读新文件不丢这一项
import { describe, expect, it } from 'vitest'
import {
  addInkText,
  addNote,
  appendFree,
  appendPlaced,
  duplicateUnit,
  groupStrokeIds,
  inkSig,
  leftSection,
  moveUnit,
  convertedGroups,
  inkBlocks,
  inkCardFrom,
  clearSpot,
  BOARD_COL_GAP,
  inkSourceOf,
  inkTextBody,
  placeUnit,
  resetLayout,
  splitDoc,
  unplaceUnit,
} from '../src'

const BOARD = '---\ntype: board\n---\n# 物理复习\n\n## 牛顿定律\n\n第一定律：物体不受力时，保持静止或匀速直线运动。\n'

describe('addInkText：写成一张卡', () => {
  it('文末加一张空白处的卡，位置行带 ink-from，前面的字一个字节不动', () => {
    const r = addInkText(BOARD, '牛二 $F = ma$\n力大 → $a$ 大', { x: 668, y: 760 }, { groups: ['k2m9q4ta', 'x8d0p2lm'], strokes: [] })
    expect(r.text.startsWith(BOARD)).toBe(true)
    expect(r.text.slice(BOARD.length)).toBe(`\n<!-- card id=${r.id} x=668 y=760 free=1 ink-from=k2m9q4ta,x8d0p2lm -->\n牛二 $F = ma$\n力大 → $a$ 大\n`)
    const b = splitDoc(r.text)
    expect(b.placed).toHaveLength(1)
    expect(b.placed[0]!.text).toBe('牛二 $F = ma$\n力大 → $a$ 大')
    expect(inkSourceOf(b.placed[0]!.attrs)).toEqual({ groups: ['k2m9q4ta', 'x8d0p2lm'], strokes: [] })
    // 列里那张原样
    expect(b.columns.find((c) => c.title === '牛顿定律')!.cards.map((u) => u.text)).toEqual(['第一定律：物体不受力时，保持静止或匀速直线运动。'])
  })

  it('只选了一组里的几笔：多记 ink-strokes', () => {
    const r = addInkText(BOARD, 'abc', { x: 10, y: 20 }, { groups: ['g1'], strokes: ['s1', 's2'] })
    expect(r.text).toContain('<!-- card id=d1 x=10 y=20 free=1 ink-from=g1 ink-strokes=s1,s2 -->\nabc\n')
    expect(inkSourceOf(splitDoc(r.text).placed[0]!.attrs)).toEqual({ groups: ['g1'], strokes: ['s1', 's2'] })
  })

  it('识别结果里有空行、标题记号、分隔线：仍然只成一张卡，正文不变成列和空隙', () => {
    const r = addInkText(BOARD, '# 第一行\n\n---\n第三行\n\n\n$$\\frac{a}{b}$$\n最后', { x: 0, y: 0 }, { groups: ['g1'], strokes: [] })
    const b = splitDoc(r.text)
    expect(b.columns.map((c) => c.title)).toEqual(['牛顿定律'])
    expect(b.placed).toHaveLength(1)
    expect(b.placed[0]!.text).toBe('\\# 第一行\n\\---\n第三行\n$\\frac{a}{b}$\n最后')
  })

  it('整块只有一个公式：写成 $$…$$ 一张公式卡', () => {
    for (const raw of ['$$\\int_0^1 x^2 dx = \\frac{1}{3}$$', '\\[\\int_0^1 x^2 dx = \\frac{1}{3}\\]', '$$\n\\int_0^1 x^2 dx\n= \\frac{1}{3}\n$$']) {
      const r = addInkText(BOARD, raw, { x: 0, y: 0 }, { groups: ['g1'], strokes: [] })
      const u = splitDoc(r.text).placed[0]!
      expect(u.kind).toBe('math')
      expect(u.text.startsWith('$$') && u.text.endsWith('$$')).toBe(true)
    }
  })

  it('没字（AI 回了空、只有空白）：抛错，不写', () => {
    expect(() => addInkText(BOARD, '  \n\n ', { x: 0, y: 0 }, { groups: ['g1'], strokes: [] })).toThrow()
    expect(inkTextBody('```\n\n```')).toBe('')
  })

  it('编号不合法（带空格、引号）：不写进位置行', () => {
    expect(() => addInkText(BOARD, 'a', { x: 0, y: 0 }, { groups: ['a b'], strokes: [] })).toThrow()
    expect(inkSourceOf({ 'ink-from': 'g1,"x",g2' })).toEqual({ groups: ['g1', 'g2'], strokes: [] })
    expect(inkSourceOf({ ink: '1' })).toBeNull()
  })
})

describe('来源留着：挪卡、拖回列里、摆回原样，旧版本读法', () => {
  const made = addInkText(BOARD, '牛二 F=ma', { x: 668, y: 760 }, { groups: ['g1', 'g2'], strokes: [] })

  it('打开再保存不变：splitDoc 读一遍什么都不写', () => {
    const b = splitDoc(made.text)
    expect(b.placed[0]!.attrs).toEqual({ free: '1', 'ink-from': 'g1,g2' })
    // 没动的卡位置不变：原样写回就是原文
    expect(placeUnit(made.text, b.placed[0]!, 668, 760)).toBe(made.text)
  })

  it('挪到别处：ink-from 跟着位置行走', () => {
    const u = splitDoc(made.text).placed[0]!
    const moved = placeUnit(made.text, u, 900, 100)
    expect(moved).toContain(`<!-- card id=${made.id} x=900 y=100 free=1 ink-from=g1,g2 -->`)
  })

  it('摆回原样、拖回列里：位置去掉，编号和 ink-from 留在一行只记编号的注释上', () => {
    expect(resetLayout(made.text)).toContain(`<!-- card id=${made.id} ink-from=g1,g2 -->\n牛二 F=ma`)
    expect(unplaceUnit(made.text, splitDoc(made.text).placed[0]!)).toContain(`<!-- card id=${made.id} ink-from=g1,g2 -->`)
    expect(convertedGroups(splitDoc(resetLayout(made.text)))).toEqual(new Map([['g1', made.id], ['g2', made.id]]))
  })

  it('旧版本的读法（只认 id、x、y，别的原样带着）：照旧当一张空白处的卡，挪的时候认不出的属性不丢', () => {
    // 旧版本没有 inkSourceOf，挪卡走的是同一个 placeUnit（attrs 原样写回）：上面那条已经是旧版本的行为。这里再按旧版本的正则读一遍位置行
    const line = made.text.split('\n').find((l) => l.startsWith('<!-- card'))!
    const m = /^<!--\s*card\s+(.*?)\s*-->$/.exec(line)!
    const attrs = Object.fromEntries([...m[1]!.matchAll(/([A-Za-z][\w-]*)=(?:"([^"]*)"|(\S+))/g)].map((x) => [x[1], x[2] ?? x[3]]))
    expect(attrs).toEqual({ id: made.id, x: '668', y: '760', free: '1', 'ink-from': 'g1,g2' })
  })
})

describe('inkBlocks：离得近的并成一块', () => {
  it('隔得不到 150 的组并成一块，块里记着组号；按笔数从多到少', () => {
    const bs = inkBlocks([
      { group: 'a', box: { x: 0, y: 0, w: 50, h: 20 } },
      { group: 'a', box: { x: 60, y: 0, w: 50, h: 20 } },
      { group: 'b', box: { x: 0, y: 60, w: 80, h: 20 } },
      { group: 'c', box: { x: 600, y: 600, w: 40, h: 40 } },
    ])
    expect(bs.map((b) => b.groups)).toEqual([['a', 'b'], ['c']])
    expect(bs[0]).toMatchObject({ strokes: 3, box: { x: 0, y: 0, w: 110, h: 80 } })
  })
})

describe('手写转成文字的卡放在哪：inkCardFrom 定起点，找空处走 clearSpot（和别的新卡同一套，task-03bb7）', () => {
  const src = { x: 100, y: 300, w: 200, h: 120 }
  const size = { w: 400, h: 90 }
  const none = { x: 0, y: 0, w: 0, h: 0 }
  const spot = (taken: { x: number; y: number; w: number; h: number }[], view = none) => {
    const f = inkCardFrom(src)
    const s = clearSpot(size, f.near, view, [src, ...taken], BOARD_COL_GAP, f.alt)
    return { x: s.x, y: s.y }
  }
  it('起点：右边空 24、顶对齐；下边空 24、左对齐', () => {
    expect(inkCardFrom(src)).toEqual({ near: { x: 324, y: 300 }, alt: { x: 100, y: 444 } })
  })
  it('右边空着：放右边', () => {
    expect(spot([])).toEqual({ x: 324, y: 300 })
  })
  it('右边压到列：放下边空 24、左对齐', () => {
    expect(spot([{ x: 330, y: 200, w: 400, h: 200 }])).toEqual({ x: 100, y: 444 })
  })
  it('右边、下边都压着：同一行跳到占着的右边，不压任何东西，也不压原手写', () => {
    const taken = [
      { x: 330, y: 200, w: 400, h: 400 },
      { x: 0, y: 430, w: 800, h: 300 },
    ]
    const p = spot(taken)
    expect(p).toEqual({ x: 730 + BOARD_COL_GAP, y: 300 })
    for (const r of [src, ...taken]) expect(r.x < p.x + size.w && r.x + r.w > p.x && r.y < p.y + size.h && r.y + r.h > p.y).toBe(false)
  })
  it('右边出了画面：放下边', () => {
    expect(spot([], { x: 0, y: 0, w: 600, h: 800 })).toEqual({ x: 100, y: 444 })
  })
  it('右边、下边都出了画面：在画面里找空处，不压原手写', () => {
    const view = { x: 0, y: 0, w: 600, h: 500 }
    const p = spot([], view)
    expect(p.x + size.w <= 600 && p.y + size.h <= 500).toBe(true)
    expect(src.x < p.x + size.w && src.x + src.w > p.x && src.y < p.y + size.h && src.y + src.h > p.y).toBe(false)
  })
})

describe('「N 张卡已离开所属节」只数真从一节里拖出去的（task-276m4：转好一张就弹这条）', () => {
  const col = (t: string, name: string) => splitDoc(t).columns.find((c) => c.title === name)!
  it('生来在空白处的卡（新放的、手写转成的、便签）：在一节后面也不算离开；从一节里拖出去的算', () => {
    const fresh = appendFree(BOARD, '新放的一张', 900, 100)
    expect(fresh).toContain('<!-- card id=d1 x=900 y=100 free=1 -->\n新放的一张\n')
    const ink = addInkText(fresh, '牛二', { x: 300, y: 300 }, { groups: ['g1'], strokes: [] }).text
    const note = addNote(ink, '便签的字', 50, 600, 'yellow', 2)
    expect(splitDoc(note).placed.map((u) => [u.section, leftSection(u)])).toEqual([
      ['牛顿定律', false],
      ['牛顿定律', false],
      ['牛顿定律', false],
    ])
    // 从列里把第一定律拖出去：算离开了
    const u = col(note, '牛顿定律').cards[0]!
    const dragged = placeUnit(note, u, 500, 500)
    expect(splitDoc(dragged).placed.filter(leftSection).map((x) => x.text)).toEqual(['第一定律：物体不受力时，保持静止或匀速直线运动。'])
  })

  it('旧的写法（appendPlaced，没有 free）照旧算离开：不改已有文件的样子', () => {
    expect(splitDoc(appendPlaced(BOARD, '旧版放的', 1, 2)).placed.map(leftSection)).toEqual([true])
  })

  it('生来在空白处的卡放回一节、摆回原样以后再拖出来：free 去掉，算离开；复制出来的还是生来在空白处的', () => {
    const t = appendFree(BOARD, '新放的一张', 900, 100, { ai: '2026-12-14' })
    const u = splitDoc(t).placed[0]!
    // 摆回原样：位置去掉，留下的编号行只带 ai，不带 free
    const reset = resetLayout(t)
    expect(reset).toContain('<!-- card id=d1 ai=2026-12-14 -->\n新放的一张')
    const back = col(reset, '牛顿定律').cards.find((c) => c.text === '新放的一张')!
    expect(splitDoc(placeUnit(reset, back, 10, 10)).placed.map(leftSection)).toEqual([true])
    // 拖回列里（unplace）、拖进别的列（moveUnit）：free 都去掉
    expect(unplaceUnit(t, u)).toContain('<!-- card id=d1 ai=2026-12-14 -->')
    const moved = moveUnit(t, u, col(t, '牛顿定律'), col(t, '牛顿定律').cards[0]!)
    expect(moved).toContain('<!-- card id=d1 ai=2026-12-14 -->\n新放的一张\n\n第一定律')
    expect(moved).not.toContain('free=1')
    // 复制：新的那张也带 free
    const dup = duplicateUnit(t, u)
    expect(splitDoc(dup).placed.map(leftSection)).toEqual([false, false])
  })
})

describe('转过的手写再补几笔：指纹对不上就再转（task-276m4）', () => {
  const INK = ['{"ink":1}', '{"g":"g1","x":0,"y":0}', '{"id":"s1","g":"g1","pen":"pen","c":"#1d2421","p":"0,0,300,500,0"}', '{"id":"s2","g":"g1","pen":"pen","c":"#1d2421","p":"0,0,300,500,0"}', '{"g":"g2","x":500,"y":0}', '{"id":"t1","g":"g2","pen":"pen","c":"#1d2421","p":"0,0,300,500,0"}', ''].join('\n')
  const more = INK.replace('{"g":"g2"', '{"id":"s3","g":"g1","pen":"pen","c":"#1d2421","p":"0,0,300,500,0"}\n{"g":"g2"')

  it('指纹：笔号排好序算的，先后不影响；多一笔就变', () => {
    expect(inkSig(['s2', 's1'])).toBe(inkSig(['s1', 's2']))
    expect(inkSig(['s1', 's2', 's3'])).not.toBe(inkSig(['s1', 's2']))
    expect(inkSig(['s1'])).toMatch(/^[0-9a-f]{8}$/)
    expect(groupStrokeIds(INK, ['g1'])).toEqual(['s1', 's2'])
  })

  it('整组转过、笔没变：算转过；同一组补写了一笔：不算，整块白板转时再转；只转了几笔的卡不算整组转过；旧卡没有指纹照旧算转过', () => {
    const sig = inkSig(groupStrokeIds(INK, ['g1']))
    const t = addInkText(BOARD, '牛二', { x: 300, y: 300 }, { groups: ['g1'], strokes: [], sig }).text
    expect(t).toContain(`free=1 ink-from=g1 ink-sig=${sig} -->`)
    const b = splitDoc(t)
    expect(convertedGroups(b, (gs) => groupStrokeIds(INK, gs))).toEqual(new Map([['g1', 'd1']]))
    expect(convertedGroups(b, (gs) => groupStrokeIds(more, gs))).toEqual(new Map())
    const part = addInkText(BOARD, '二', { x: 0, y: 0 }, { groups: ['g2'], strokes: ['t1'], sig: inkSig(['t1']) }).text
    expect(convertedGroups(splitDoc(part), (gs) => groupStrokeIds(INK, gs))).toEqual(new Map())
    const old = addInkText(BOARD, '旧卡', { x: 0, y: 0 }, { groups: ['g2'], strokes: [] }).text
    expect(convertedGroups(splitDoc(old), (gs) => groupStrokeIds(more, gs))).toEqual(new Map([['g2', 'd1']]))
  })
})
