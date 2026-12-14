import { describe, expect, it } from 'vitest'
import { emphasisFlags, emphasisPair } from '../src/emphasis'
import { CJK_BOLD, CJK_STRIKE, CM_KEEP, CM_KEEP_STRIKE } from './emphasis-samples'

/** `**…**` / `*…*` / `~~…~~` 整句只有一对时，这一对认不认 */
const pairs = (s: string, n: 1 | 2 = 2) => {
  const m = s.includes('~~') ? '~~' : n === 2 ? '**' : '*'
  const from = s.indexOf(m)
  const to = s.lastIndexOf(m) + n
  return emphasisPair(s, from, to, n)
}

describe('加粗、斜体的开关（markdown-cjk-friendly 修订）', () => {
  it.each(CJK_BOLD)('加粗认得出：%s', (s) => expect(pairs(s)).toBe(true))
  it.each(CJK_BOLD.map((s) => s.replace(/\*\*/g, '*')))('斜体同样认得出：%s', (s) => expect(pairs(s, 1)).toBe(true))
  it.each(CJK_STRIKE)('删除线同样认得出：%s', (s) => expect(pairs(s)).toBe(true))
  it.each(CM_KEEP_STRIKE)('删除线照 GFM 原来的结果：$md 删除线 $strike', ({ md, strike }) => expect(pairs(md)).toBe(strike))
  it('删除线的开关和 * 一样（GFM 不分 _ 那种词中间的规矩）', () => {
    for (const [pre, post] of [['a', 'b'], ['。', '基'], ['"', 'a'], [' ', '字'], ['字', ' ']]) expect(emphasisFlags(pre!, post!, '~')).toEqual(emphasisFlags(pre!, post!, '*'))
  })

  it.each(CM_KEEP.filter((x) => x.md.includes('**')))('CommonMark 原来的结果不变：$md 加粗 $bold', ({ md, bold }) => expect(pairs(md)).toBe(bold))

  it('CommonMark 原来的结果不变（单个记号、下划线）', () => {
    // 规范例子：* 可以在词中间开关
    expect(pairs('**foo**bar')).toBe(true)
    expect(pairs('foo**bar**')).toBe(true)
    // 前面是字、后面是英文标点：不算左边界（规范例子 a**"foo"**）
    expect(pairs('a**"foo"**')).toBe(false)
    expect(pairs('a*"foo"*', 1)).toBe(false)
    // 记号挨着空格
    expect(pairs('** foo **')).toBe(false)
    expect(pairs('**foo **')).toBe(false)
    // 前面英文标点、后面英文字母：英文里照旧关不上
    expect(pairs('**Next:**read')).toBe(false)
    expect(pairs('**foo.**bar')).toBe(false)
    // _ 在词中间不开不关
    expect(emphasisFlags('foo', 'bar', '_')).toEqual({ open: false, close: false })
    expect(emphasisFlags('中', '文', '_')).toEqual({ open: false, close: false })
  })

  // 规范 implementers-tips.md「Emphasis Marker Start/End Conditions」整张表：前面的字、记号、后面的字 → 能关、能开
  it.each([
    [' ', '*', ' ', false, false],
    [' ', '*', '"', false, true],
    [' ', '*', 'a', false, true],
    [' ', '*', '～', false, true],
    [' ', '*', '字', false, true],
    [' ', '_', ' ', false, false],
    [' ', '_', '"', false, true],
    [' ', '_', 'a', false, true],
    [' ', '_', '～', false, true],
    [' ', '_', '字', false, true],
    ['"', '*', '"', true, true],
    ['"', '*', 'a', false, true],
    ['"', '*', '字', true, true],
    ['～', '*', 'a', true, true],
    ['"', '_', '"', true, true],
    ['"', '_', 'a', false, true],
    ['"', '_', '字', false, true],
    ['～', '_', 'a', false, true],
    ['a', '*', 'a', true, true],
    ['a', '_', 'a', false, false],
    // 用户那两句的结束记号
    ['。', '*', '基', true, true],
    ['：', '*', '读', true, true],
    // 行首、行尾算空白
    ['', '*', '字', false, true],
    ['。', '*', '', true, false],
  ] as const)('前 %j 记号 %s 后 %j：能关 %s、能开 %s', (pre, m, post, close, open) => {
    expect(emphasisFlags(pre, post, m)).toEqual({ open, close })
  })

  it('选择符、四字节字', () => {
    // 弯引号加 U+FE01 是全角写法，算中日韩标点
    expect(emphasisFlags('”\ufe01', 'a', '*').close).toBe(true)
    expect(emphasisFlags('”', 'a', '*').close).toBe(false)
    // 字加选择符照前一个字算
    expect(emphasisFlags('。\ufe00', '字', '*').close).toBe(true)
    // 扩展区汉字（四字节）
    expect(emphasisFlags('"', '𠀀', '*').close).toBe(true)
    expect(emphasisFlags('𠀀', '"', '*').open).toBe(true)
    // 汉字异体字选择符
    expect(emphasisFlags('葛\u{e0100}', '"', '*').open).toBe(true)
    // emoji 不算中日韩字
    expect(emphasisFlags('😀', 'a', '*').close).toBe(false)
    expect(emphasisFlags('～', 'a', '*').close).toBe(true)
  })
})
