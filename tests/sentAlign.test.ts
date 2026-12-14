// 对照里按句对应（shared/sentAlign.ts）：切句、按句长对齐、两种对齐不一致时退回竖线、页面文字的统一写法、在页面文字里找句子。
// 样例是 demo「PR译文按句标划线」里的 UBFC-Phys（CC BY 4.0）第 1、2 页：BabelDOC 的段落记录、两份 PDF 的页面文字、逐句看过的正确对应。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanTr, counterpart, flatten, flatWithMap, galeChurch, locate, mergePairs, placeSentences, sentenceMap, splitEn, splitZh, trackingPairs, type TrPair } from '../src/shared/sentAlign'

const F = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'sent-align', 'ubfc-phys.json'), 'utf8')) as {
  tracking: unknown
  srcText: string[]
  zhText: string[]
  gold: { en: number; zh: number; map: number[][] }[]
}
const pairs = trackingPairs(F.tracking, [1, 2])
const onPage = (n: number): TrPair[] => pairs.filter((p) => p.p === undefined || p.p === n)
const abstract = pairs.find((p) => p.en.startsWith('Abstract'))!

describe('BabelDOC 的段落记录', () => {
  it('page 里一项一页，跨栏、跨页的段不记页；去掉样式标签和占位', () => {
    expect(pairs.filter((p) => p.p === 1).length).toBeGreaterThan(5)
    expect(pairs.filter((p) => p.p === 2).length).toBeGreaterThan(5)
    expect(pairs.filter((p) => p.p === undefined).length).toBeGreaterThan(0)
    for (const p of pairs) expect(p.en + p.zh).not.toMatch(/<style|\{v\d+\}|<\/?b>/)
    expect(cleanTr("<style id='1'>r </style>{v9}<b>Fan</b>  Yang")).toBe('r Fan Yang')
  })
  it('页数和这批对不上时不记页；不认得的写法给空', () => {
    expect(trackingPairs(F.tracking, [1, 2, 3]).every((p) => p.p === undefined)).toBe(true)
    expect(trackingPairs({ pages: [] }, [1])).toEqual([])
    expect(trackingPairs(null, [1])).toEqual([])
  })
  it('重翻的页换掉旧的段，不知道页的按英文去重', () => {
    const old: TrPair[] = [{ p: 1, en: 'a', zh: '甲' }, { p: 2, en: 'b', zh: '乙' }, { en: 'c', zh: '丙' }]
    expect(mergePairs(old, [{ p: 1, en: 'a', zh: '甲2' }, { en: 'c', zh: '丙2' }], [1])).toEqual([{ p: 2, en: 'b', zh: '乙' }, { p: 1, en: 'a', zh: '甲2' }, { en: 'c', zh: '丙2' }])
  })
})

describe('切句', () => {
  it('摘要英文 11 句、中文 11 句', () => {
    expect(splitEn(abstract.en)).toHaveLength(11)
    expect(splitZh(abstract.zh)).toHaveLength(11)
  })
  it('缩写、人名首字母不切；句末引号、括号跟着前一句', () => {
    expect(splitEn('As shown by Yang et al. in Fig. 2, it works. See e.g. Section 3. J. Smith agreed.')).toEqual(['As shown by Yang et al. in Fig. 2, it works.', 'See e.g. Section 3.', 'J. Smith agreed.'])
    expect(splitZh('他说：「好。」然后走了！对吗？')).toEqual(['他说：「好。」', '然后走了！', '对吗？'])
  })
  // BabelDOC 交来的段落有时把句号后面的空格丢了（「…and personality.Our analysis suggests…」，用户那篇 IEEE 论文的摘要里复现）：
  // 以前不切，英文少一句，按句长对齐就把这一句对到两句中文，右边两句都铺底色
  it('句号后面的空格丢了也切；网址、缩写、小数、e.g. 不切', () => {
    const en = 'We first examine the stress ratings of participants.Our analysis suggests that heart rate is a better cue than skin conductance. We finally train a classifier.'
    expect(splitEn(en)).toEqual(['We first examine the stress ratings of participants.', 'Our analysis suggests that heart rate is a better cue than skin conductance.', 'We finally train a classifier.'])
    const zh = '我们首先考察参与者的压力评分。我们的分析表明，心率比皮肤电导更能反映压力。最后我们训练了一个分类器。'
    expect(sentenceMap(splitEn(en), splitZh(zh), 'en')).toEqual([[0], [1], [2]])
    expect(splitEn('See www.ieee.org/Rights for more. It took 3.5 s, i.e.Twice as long, vs.Baseline.')).toEqual(['See www.ieee.org/Rights for more.', 'It took 3.5 s, i.e.Twice as long, vs.Baseline.'])
  })
})

describe('按句长对齐', () => {
  it('UBFC-Phys 两页 20 段 99 句：和逐句看过的正确对应比，对 95% 以上；数句号对不上的退回竖线后，铺了底色的对 98% 以上（97 句里 96 句）', () => {
    let n = 0
    let ok = 0
    let laid = 0
    let laidOk = 0
    // 和 demo 打分时同样的段：按 page、跨栏、跨页的顺序，英文够 40 个字的（译文和原文一样的段也算）
    const t = F.tracking as Record<'page' | 'cross_column' | 'cross_page', { paragraph: { input: string; output: string }[] }[]>
    const paras = [...t.page, ...t.cross_column, ...t.cross_page]
      .flatMap((g) => g.paragraph)
      .map((p) => ({ en: splitEn(p.input), zh: splitZh(p.output) }))
      .filter((p) => p.en.length && p.zh.length && p.en.reduce((s, x) => s + x.length, 0) >= 40)
    expect(paras.map((p) => [p.en.length, p.zh.length])).toEqual(F.gold.map((g) => [g.en, g.zh]))
    paras.forEach((p, k) => {
      const groups = galeChurch(p.en, p.zh)
      const map = sentenceMap(p.en, p.zh, 'en')
      p.en.forEach((_, i) => {
        const gold = JSON.stringify(F.gold[k].map[i])
        n++
        if (JSON.stringify(groups.find(([e]) => e.includes(i))![1]) === gold) ok++
        if (map[i]) (laid++, JSON.stringify(map[i]) === gold && laidOk++)
      })
    })
    expect(n).toBe(99)
    expect(ok / n).toBeGreaterThan(0.95)
    expect(laid / n).toBeGreaterThan(0.95)
    expect(laidOk / laid).toBeGreaterThan(0.98)
  })
  it('一句英文译成两句中文：一对二', () => {
    expect(galeChurch(['Short one.', 'This sentence is a lot longer and the translator split it into two parts.', 'End.'], ['短的。', '这句话长得多，', '译者把它拆成了两句。', '完。'].flatMap((s) => splitZh(s)))).toEqual([
      [[0], [0]],
      [[1], [1, 2]],
      [[2], [3]]
    ])
  })
  it('句数一样但按句长配出来不是一对一：这几句算对不上（null）', () => {
    const en = ['A very very long first sentence that goes on and on for quite a while indeed.', 'Tiny.', 'Mid size sentence here.']
    const zh = ['短。', '这是一句非常非常长的中文句子，说了很久很久很久很久很久。', '中等长度的句子。']
    const groups = galeChurch(en, zh)
    expect(groups.some(([e, z]) => e.length !== 1 || z.length !== 1 || e[0] !== z[0])).toBe(true)
    expect(sentenceMap(en, zh, 'en').some((m) => m === null)).toBe(true)
  })
})

describe('页面文字的统一写法', () => {
  it('康熙部首字换成标准字、连字拆开、去掉空白、连字符和引用号', () => {
    expect(flatten('使⽤ ﬁne-tuned [12], [13] 和 [5–7] 方法')).toBe('使用finetuned和方法')
  })
  it('每个字记着在原文字里的位置', () => {
    const { flat, at } = flatWithMap('a b[3]c')
    expect(flat).toBe('abc')
    expect(at).toEqual([0, 2, 6])
  })
})

describe('在页面文字里找句子', () => {
  it('中文句子在译页上找得到 95% 以上，英文句子在原页上也是', () => {
    const rate = (texts: string[], side: 'en' | 'zh'): number => {
      let n = 0
      let hit = 0
      for (const p of pairs) {
        const sents = (side === 'en' ? splitEn(p.en) : splitZh(p.zh)).filter((s) => flatten(s).length >= 4)
        const placed = (p.p ? [p.p] : [1, 2]).map((pg) => placeSentences(flatten(texts[pg - 1]), sents))
        sents.forEach((_, i) => (n++, placed.some((x) => x[i]) && hit++))
      }
      return hit / n
    }
    expect(rate(F.zhText, 'zh')).toBeGreaterThan(0.95)
    expect(rate(F.srcText, 'en')).toBeGreaterThan(0.95)
  })
  it('原样找不到时看头尾各 6 个字', () => {
    expect(locate('xx这是一句被首字下沉拆开的很长的中文句子yy', flatten('这是一句被首字下沉拆开了的很长的中文句子'))).toEqual([2, 21])
    expect(locate('完全不一样的字', '这是一句很长的中文句子啊啊啊啊')).toBeNull()
  })
})

describe('划线对到对面哪一句', () => {
  const src = flatten(F.srcText[0])
  const zh = flatten(F.zhText[0])
  const at = (text: string): [number, number] => {
    const n = flatten(text)
    const i = src.indexOf(n)
    expect(i).toBeGreaterThanOrEqual(0)
    return [i, i + n.length]
  }
  const zhOf = (text: string): string[] => counterpart(src, zh, onPage(1), 'en', at(text))!.spans.map((s) => zh.slice(s[0], s[1]))
  it('demo 的四处：半句、一整句、短词组、句中一个短词，各对到摘要里那一整句中文', () => {
    expect(zhOf('a new dataset, UBFC-Phys, collected with and without contact from participants living social stress situations')).toEqual([flatten('本文提出了一个新数据集 UBFC-Phys，数据采集自在有无接触条件下经历社会压力情境的参与者。')])
    expect(zhOf('A wristband was used to measure contact blood volume pulse (BVP) and electrodermal activity (EDA) signals')).toEqual([flatten('研究人员使用腕带测量接触式血容量脉搏（BVP）和皮肤电活动（EDA）信号。')])
    expect(zhOf('facial expression features')).toEqual([flatten('视频录制使我们能够通过远程光电容积脉搏波描记法 (RPPG) 计算远程脉搏信号，并提取面部表情特征。')])
    expect(zhOf('stress recognition')).toEqual([flatten('本文的目标是介绍这一数据集（我们将公开提供），以及接触式与非接触式数据对比和压力状态识别的实验结果。')])
  })
  it('跨两句的划线两句都铺；段的范围是整段摘要', () => {
    const cp = counterpart(src, zh, onPage(1), 'en', at('However, publicly available datasets have limitations. In this article'))!
    expect(cp.spans).toHaveLength(2)
    expect(cp.partial).toBe(false)
    expect(zh.slice(cp.para![0], cp.para![1])).toMatch(/^摘要——作为人类.*准确率。$/)
  })
  it('反过来：划在译页上的，对到原页那一句英文', () => {
    const n = flatten('研究人员使用腕带')
    const i = zh.indexOf(n)
    const cp = counterpart(zh, src, onPage(1), 'zh', [i, i + n.length])!
    expect(cp.spans.map((s) => src.slice(s[0], s[1]))).toEqual([flatten('A wristband was used to measure contact blood volume pulse (BVP) and electrodermal activity (EDA) signals.')])
  })
  it('不在任何一段里（比如页眉）：null，界面按位置画竖线', () => {
    expect(counterpart(`页眉页眉页眉${src}`, zh, onPage(1), 'en', [0, 6])).toBeNull()
  })
  it('两种对齐结果不一致：不铺底色，只画段竖线（partial，带着段的范围）', () => {
    const en = 'A very very long first sentence that goes on and on for quite a while indeed. Tiny. Mid size sentence here.'
    const tr = '短。这是一句非常非常长的中文句子，说了很久很久很久很久很久。中等长度的句子。'
    const f = flatten(en)
    const n = flatten('Tiny.')
    const cp = counterpart(f, flatten(tr), [{ en, zh: tr }], 'en', [f.indexOf(n), f.indexOf(n) + n.length])!
    expect(cp.spans).toEqual([])
    expect(cp.partial).toBe(true)
    // 段的范围从找得到的句子算（头一句「短。」太短，不在整页里单找）
    expect(cp.para).toEqual([2, flatten(tr).length])
  })
  it('对面那句在页面上找不到：也只画段竖线', () => {
    const cp = counterpart(src, zh.replace(flatten('研究人员使用腕带测量'), '某某某某某某某某某某'), onPage(1), 'en', at('A wristband was used'))!
    expect(cp.spans).toEqual([])
    expect(cp.partial).toBe(true)
    expect(cp.para).not.toBeNull()
  })
})
