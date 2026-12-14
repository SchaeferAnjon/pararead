// 正文引用号、作者-年份、参考文献表拆条、跳转记录（2026-12-14 task-ewzem「ParaRead 引用跳转」方向 A）
import { describe, expect, it } from 'vitest'
import { citeQuote, findAuthorYear, findCites, refParts, refSurnameYear, splitRefs } from '../src/shared/refs'
import { citeNums } from '../src/shared/matrix'
import { citedIn } from '../src/shared/explain'
import { backTo, pushJump, type JumpEntry } from '../src/shared/jumpHistory'

const cites = (s: string): string[][] => findCites(s).map((c) => c.ns)
const spans = (s: string): string[] => findCites(s).map((c) => s.slice(c.start, c.end))

describe('正文里的数字引用', () => {
  it('认 [1]、[1, 3]、[2–5]、[12]–[14]', () => {
    expect(cites('before attention narrows [1].')).toEqual([['1']])
    expect(cites('as in [1, 3] and')).toEqual([['1', '3']])
    expect(cites('see [2–5] for')).toEqual([['2', '3', '4', '5']])
    expect(cites('see [2-5] for')).toEqual([['2', '3', '4', '5']])
    expect(cites('prior work [12]–[14] showed')).toEqual([['12', '13', '14']])
    expect(spans('prior work [12]–[14] showed')).toEqual(['[12]–[14]'])
    expect(cites('[1; 4]')).toEqual([['1', '4']])
  })
  it('「[2], [6]」是两处，各管各的', () => {
    expect(cites('by several points [2], [6]. Graph')).toEqual([['2'], ['6']])
  })
  it('数字的位置：点在哪个数上看哪条', () => {
    const s = 'as in [4, 12] and'
    const [c] = findCites(s)
    expect(c.parts.map((p) => [s.slice(p.start, p.end), p.n])).toEqual([
      ['4', '4'],
      ['12', '12']
    ])
    const r = findCites('see [12]–[14].')[0]
    expect(r.parts.map((p) => p.n)).toEqual(['12', '14'])
  })
  it('不认公式里的方括号和数组下标', () => {
    expect(cites('for x ∈ [1, 5] we have')).toEqual([])
    expect(cites('let k = [1, 2, 3]')).toEqual([])
    expect(cites('the value a[1] is')).toEqual([])
    expect(cites('the state h_i[2] holds')).toEqual([])
    expect(cites('read W2[1] and')).toEqual([])
    expect(cites('f(x)[2] is')).toEqual([])
    expect(cites('a matrix A[1][2] here')).toEqual([])
    expect(cites('normalised to [0, 1] first')).toEqual([])
    expect(cites('the index [01] is')).toEqual([])
    expect(cites('the vector [1, 2]^T')).toEqual([])
    expect(cites('[3]_i denotes')).toEqual([])
  })
  it('排版丢了空格的「work[3]」照认，接连的 [1][2] 也认', () => {
    expect(cites('earlier work[3] did')).toEqual([['3']])
    expect(cites('studies [1][2] found')).toEqual([['1'], ['2']])
  })
  it('综述表、疑问讲解数引用号用同一份', () => {
    expect(citeNums('as in [3]–[5] and [4, 12]').sort((a, b) => a - b)).toEqual([3, 4, 5, 12])
    expect(citeNums('x ∈ [1, 5]')).toEqual([])
    expect(citedIn('As shown in [2], [4]–[6].')).toEqual(['2', '4', '5', '6'])
  })
})

describe('跳转记录里那一行的几个词', () => {
  it('引用前面 30 来个字从整词开始，带上引用和后面的标点', () => {
    const s = 'In a pilot with six drivers, explanations of this kind made people more willing to take the suggested break [8]. Next'
    const [c] = findCites(s)
    expect(citeQuote(s, c.start, c.end)).toBe('…to take the suggested break [8].')
    expect(citeQuote('see [2].', 4, 7)).toBe('see [2].')
  })
})

describe('作者-年份体', () => {
  const refs = [
    { n: '1', text: 'Koelstra, S., Muhl, C., Soleymani, M., 2012a. DEAP: A database for emotion analysis using physiological signals. IEEE TAC 3, 18–31.' },
    { n: '2', text: 'Koelstra, S., Patras, I., 2012b. Fusion of facial expressions and EEG for implicit affective tagging. Image and Vision Computing 31, 164–174.' },
    { n: '3', text: 'Soleymani, M., Lichtenauer, J., Pun, T., Pantic, M., 2012. A multimodal database for affect recognition. IEEE TAC 3, 42–55.' },
    { n: '4', text: 'M. Schmidt and A. Lee. 2019. Wearable stress detection. In Proc. CHI.' },
    { n: '5', text: 'van der Maaten, L., Hinton, G., 2008. Visualizing data using t-SNE. JMLR 9, 2579–2605.' }
  ]
  it('取第一作者的姓和年份', () => {
    expect(refSurnameYear(refs[0].text)).toEqual({ surname: 'Koelstra', year: '2012a' })
    expect(refSurnameYear(refs[3].text)).toEqual({ surname: 'Schmidt', year: '2019' })
    expect(refSurnameYear('Koelstra S, Patras I (2013) Fusion of facial expressions')).toEqual({ surname: 'Koelstra', year: '2013' })
    expect(refSurnameYear(refs[4].text)).toEqual({ surname: 'van der Maaten', year: '2008' })
  })
  it('认几种写法，只认表里有的姓和年份', () => {
    const s = 'as shown by Koelstra et al., 2012a and Koelstra and Patras (2012b), see also (Koelstra et al. 2012a; Soleymani et al. 2012) and Schmidt & Lee (2019); Smith et al., 2010 is not listed; van der Maaten and Hinton 2008.'
    const hits = findAuthorYear(s, refs)
    expect(hits.map((h) => s.slice(h.start, h.end))).toEqual(['Koelstra et al., 2012a', 'Koelstra and Patras (2012b)', 'Koelstra et al. 2012a', 'Soleymani et al. 2012', 'Schmidt & Lee (2019)', 'van der Maaten and Hinton 2008'])
    expect(hits.map((h) => h.ns)).toEqual([['1'], ['2'], ['1'], ['3'], ['4'], ['5']])
  })
  it('同一个姓、同一年两条，正文没写 a、b 时两条都给', () => {
    const [h] = findAuthorYear('as Koelstra et al. (2012) showed', refs)
    expect(h.ns).toEqual(['1', '2'])
  })
})

describe('参考文献表拆条', () => {
  it('PDF 一行一段：按表里写着的 [n] 拆，接行、去断字', () => {
    const lines = ['[1] J. C. Prinet and N. B. Sarter, The effects of high stress on at-', 'tention, in Proc. HFES, 2015.', '[2] P. Schmidt et al., Introducing a multimodal dataset, in Proc. ICMI, 2018.', 'as noted in [7] before', '[3] C. Banbury et al., Benchmarking tiny machine learning systems, arXiv preprint, 2021.']
    const e = splitRefs(lines)
    expect(e.map((x) => [x.n, x.seg, x.segEnd, x.numbered])).toEqual([
      ['1', 0, 1, true],
      ['2', 2, 3, true],
      ['3', 4, 4, true]
    ])
    expect(e[0].text).toBe('J. C. Prinet and N. B. Sarter, The effects of high stress on attention, in Proc. HFES, 2015.')
    expect(e[1].text).toContain('as noted in [7] before')
  })
  it('一段里好几条（重排结果）', () => {
    const e = splitRefs(['[1] A. Author, “First,” 2019. [2] B. Author, “Second,” 2020.', '[3] C. Author, “Third,” in Proc. DAC, 2021.'])
    expect(e.map((x) => x.n)).toEqual(['1', '2', '3'])
    expect(e[1].text).toBe('B. Author, “Second,” 2020.')
  })
  it('行首「n.」的编号要一条接一条往上数，「2012. 题目」那种不算', () => {
    const e = splitRefs(['1. Smith, J. A study of things, 2012.', '2. Lee, K. Another study.', 'Lee, K. 2012. Title here, more.', '3. Wu, Q. Third study of more things.'])
    expect(e.map((x) => x.n)).toEqual(['1', '2', '3'])
  })
  it('没有编号：给了每条开头就照它拆，编号是按顺序编的（不拿它对 [n]）', () => {
    const lines = ['Koelstra, S., Muhl, C., 2012a. DEAP: A database for emotion', '    analysis. IEEE TAC 3, 18–31.', 'Soleymani, M., Pun, T., 2012. A multimodal database for', '    affect recognition. IEEE TAC.']
    const e = splitRefs(lines, [true, false, true, false])
    expect(e.map((x) => [x.n, x.seg, x.segEnd, x.numbered])).toEqual([
      ['1', 0, 1, false],
      ['2', 2, 3, false]
    ])
  })
})

describe('小卡上的作者、题目、出处、年份', () => {
  it('IEEE 没引号', () => {
    expect(refParts('J. C. Prinet and N. B. Sarter, The effects of high stress on attention, in Proc. Human Factors and Ergonomics Society, 2015.')).toEqual({
      authors: ['J. C. Prinet', 'N. B. Sarter'],
      title: 'The effects of high stress on attention',
      venue: 'Proc. Human Factors and Ergonomics Society',
      year: '2015'
    })
    expect(refParts('P. Schmidt et al., Introducing a multimodal dataset for wearable stress and affect detection, in Proc. ICMI, 2018.')).toMatchObject({ authors: ['P. Schmidt', 'et al.'], title: 'Introducing a multimodal dataset for wearable stress and affect detection', venue: 'Proc. ICMI', year: '2018' })
  })
  it('IEEE 带引号、APA、ACM', () => {
    expect(refParts('A. Vaswani, N. Shazeer, and N. Parmar, “Attention is all you need,” in Proc. NeurIPS, 2017.')).toMatchObject({ title: 'Attention is all you need', venue: 'Proc. NeurIPS', year: '2017' })
    expect(refParts('Koelstra, S., & Patras, I. (2013). Fusion of facial expressions and EEG. Image and Vision Computing, 31(2), 164–174.')).toMatchObject({ authors: ['Koelstra, S.', 'Patras, I.'], title: 'Fusion of facial expressions and EEG', year: '2013' })
    expect(refParts('M. Schmidt and A. Lee. 2019. Wearable stress detection. In Proc. CHI.')).toMatchObject({ title: 'Wearable stress detection', year: '2019' })
  })
  it('拆不出就给 null', () => {
    expect(refParts('Some odd text without structure')).toBeNull()
  })
})

describe('跳转记录', () => {
  const e = (top: number, key: string): JumpEntry<null> => ({ top, at: null, where: `第 ${top} 页`, quote: '', key })
  it('步数和后退顺序', () => {
    let list: JumpEntry<null>[] = []
    list = pushJump(list, e(100, 'a'))
    list = pushJump(list, e(2000, 'b'))
    list = pushJump(list, e(4000, 'c'))
    expect(list.length).toBe(3)
    let r = backTo(list, 1)
    expect(r.to?.key).toBe('c')
    expect(r.list.map((x) => x.key)).toEqual(['a', 'b'])
    r = backTo(r.list, 1)
    expect(r.to?.key).toBe('b')
    r = backTo(r.list, 1)
    expect(r.to?.key).toBe('a')
    expect(r.list).toEqual([])
    expect(backTo(r.list, 1).to).toBeNull()
  })
  it('跳转记录里点哪一步回哪一步，后面的一起丢掉', () => {
    const list = [e(100, 'a'), e(2000, 'b'), e(4000, 'c')]
    const r = backTo(list, 3)
    expect(r.to?.key).toBe('a')
    expect(r.list).toEqual([])
  })
  it('从同一处再跳一次不重复记', () => {
    let list = pushJump([], e(100, 'a'))
    list = pushJump(list, e(300, 'a'))
    expect(list.length).toBe(1)
    expect(list[0].top).toBe(100)
    list = pushJump(list, { ...e(103, ''), where: '第 100 页' })
    expect(list.length).toBe(1)
    list = pushJump(list, e(900, 'b'))
    expect(list.length).toBe(2)
  })
})
