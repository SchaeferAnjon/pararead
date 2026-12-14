// @vitest-environment jsdom
// 在读到的字里找（find.ts，task-c3zc8）：PDF 文字层里斜体的词、pdf.js 补的空格、对齐时拆的小块都是单独的字节点，
// 一处要能跨好几个；连字、软连字符、行尾断词、中文折行、大小写都找得到。文字层照 pdf.js 的样子造（一块一个 span，行尾 <br>）。
import { describe, expect, it } from 'vitest'
import { domText, findRanges, findText, fold, pageText } from '../src/find'

/** 照 pdf.js 的文字层造：items 是 getTextContent 的块；split 为真时再照 textFit 把每块拆成一词一个 .tf 小块 */
function layer(items: { str: string; hasEOL?: boolean }[], split = false): HTMLElement {
  const root = document.createElement('div')
  root.className = 'textLayer'
  for (const it of items) {
    if (it.str) {
      const span = document.createElement('span')
      if (split)
        for (const w of it.str.match(/\S+|\s+/g) ?? []) {
          const o = document.createElement('span')
          o.className = 'tf'
          const i = document.createElement('span')
          i.className = 'tf'
          i.textContent = w
          o.append(i)
          span.append(o)
        }
      else span.textContent = it.str
      root.append(span)
    }
    if (it.hasEOL) root.append(document.createElement('br'))
  }
  document.body.append(root)
  return root
}

// 和用户那张表下面的表注同样的结构：正体「Statistics」、pdf.js 补的空格、斜体「denote …」各是一块；断词、连字、软连字符
const ITEMS = [
  { str: 'Mean skin resistance and mean of deriva-', hasEOL: true },
  { str: 'tive, mean differential for negative values', hasEOL: true },
  { str: 'Statistics' },
  { str: ' ' },
  { str: 'denote mean, standard deviation (std), skewness', hasEOL: true },
  { str: 'were signiﬁcantly higher in the ﬁrst ses­sion', hasEOL: true },
  { str: 'self-', hasEOL: true },
  { str: 'reports of personality' },
]
const ZH = [
  { str: '响应功率谱密度、心率以及 HRV 统', hasEOL: true },
  { str: '计量。皮肤电阻均值', hasEOL: true },
]
const texts = (rs: Range[]): string[] => rs.map((r) => r.toString().replace(/\s+/g, ' '))

describe('统一写法（fold）', () => {
  it('连字展开、软连字符去掉、空白连成一个、大小写不分，每个字记得原文的位置', () => {
    const f = fold('Sig­niﬁ  CANT')
    expect(f.hay).toBe('signifi cant')
    // ﬁ 展开的两个字都指回原文那一个字
    expect(f.from[5]).toBe(f.from[6])
    expect(f.to[5]! - f.from[5]!).toBe(1)
  })
  it('中文两个字之间的换行不算，中英之间的换行算一个空格', () => {
    expect(fold('统\n计 HRV\n量').hay).toBe('统计 hrv 量')
  })
})

describe('在字里找（findText）', () => {
  const raw = pageText(ITEMS)
  const hit = (q: string, caseSens = false): string[] => findText(raw, q, caseSens).map(([a, b]) => raw.slice(a, b))
  it('跨斜体的两个词', () => expect(hit('Statistics d')).toEqual(['Statistics d']))
  it('大小写不分；分大小写时照原样', () => {
    expect(hit('STATISTICS DENOTE')).toEqual(['Statistics denote'])
    expect(hit('STATISTICS', true)).toEqual([])
  })
  it('跨行断词：derivative、deriva-tive 都找得到', () => {
    expect(hit('derivative')).toEqual(['deriva-\ntive'])
    expect(hit('deriva-tive')).toEqual(['deriva-\ntive'])
  })
  it('行尾的连字符是词里本来就有的（self-reports）：带不带连字符都找得到', () => {
    expect(hit('self-reports')).toEqual(['self-\nreports'])
    expect(hit('selfreports')).toEqual(['self-\nreports'])
  })
  it('连字：significantly、first 找得到 ﬁ 写的', () => {
    expect(hit('significantly')).toEqual(['signiﬁcantly'])
    expect(hit('first ses')).toEqual(['ﬁrst ses'])
  })
  it('软连字符：session 找得到 ses\\u00adsion', () => expect(hit('session')).toEqual(['ses­sion']))
  it('找的字里多打的空格、少了的空格', () => {
    expect(hit('standard  deviation')).toEqual(['standard deviation'])
    // 文字层漏了空格（斜体的词挨着前一个词）：找「Statistics denote」也对得上
    expect(findText('Statisticsdenote mean', 'Statistics denote')).toEqual([[0, 16]])
  })
  it('单个词不会跨词对上（ain 不对上 a in）', () => expect(findText('a in the rain', 'ain').length).toBe(1))
  it('中文译文折到下一行的词', () => {
    const zh = pageText(ZH)
    expect(findText(zh, '统计量').map(([a, b]) => zh.slice(a, b))).toEqual(['统\n计量'])
  })
})

describe('在画出来的文字层里找（findRanges）', () => {
  for (const split of [false, true])
    it(`${split ? '对齐后一词一个小块' : 'pdf.js 一块一个 span'}：一处跨好几个字节点，Range 的字就是那一处`, () => {
      const root = layer(ITEMS, split)
      expect(texts(findRanges(root, 'Statistics d'))).toEqual(['Statistics d'])
      expect(texts(findRanges(root, 'derivative'))).toEqual(['deriva-tive'])
      expect(texts(findRanges(root, 'significantly'))).toEqual(['signiﬁcantly'])
      expect(texts(findRanges(root, 'mean'))).toEqual(['Mean', 'mean', 'mean', 'mean'])
      expect(texts(findRanges(layer(ZH, split), '统计量'))).toEqual(['统计量'])
    })
  it('画出来的字连起来和 pdf.js 那一页的字一样（找到第几处两边对得上）', () => {
    expect(domText(layer(ITEMS, true)).raw).toBe(pageText(ITEMS))
  })
  it('重排的网页：段和段之间算换行，跳过的元素不算', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>first para ends</p><p>here <em>italic</em> word<span class="skip">here</span></p>'
    // 两段的字之间没有空白字节点：Range 里的字连着，找的时候算一个空格
    expect(texts(findRanges(root, 'ends here'))).toEqual(['endshere'])
    expect(texts(findRanges(root, 'here', { skip: '.skip' }))).toEqual(['here'])
    expect(texts(findRanges(root, 'here italic word'))).toEqual(['here italic word'])
  })
})
