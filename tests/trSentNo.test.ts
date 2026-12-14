// 翻译时按句编号（main/trSentNo.ts、shared/sentAlign.ts 的 numberedGroups / attachGroups，task-tbr46）：
// 加编号、模型交回各种样子时去干净编号、对不上时退回按句长对齐、旧页（没有编号记录的）照旧对齐。样例都是自己编的段落。
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} }, shell: {} }))

import { BABELDOC_VERSION } from '../src/shared/layoutTr'
import { LayoutTranslator } from '../src/main/babeldoc'
import { TrProxy, type ProxyCall } from '../src/main/trProxy'
import { fakeZh } from '../src/main/trFake'
import type { ChatMsg } from '../src/main/glm'
// @ts-expect-error 测试夹具是 .mjs（假 BabelDOC 也用它）
import { makePdf, srcText } from './fixtures/fakePdf.mjs'
import { leaked, numberPara, numberRequest, readPara, readReply, SENT_RULE, stripMarks } from '../src/main/trSentNo'
import { BATCH_HEAD, SINGLE_HEAD } from '../src/main/trFix'
import { attachGroups, cleanMap, cleanTr, counterpart, enStarts, flatten, groupsFit, mergePairs, numberedGroups, sentenceMap, splitEn, splitZh, type TrPair } from '../src/shared/sentAlign'

const EN =
  'We built a small sensor board for watering house plants. The board reads soil moisture every ten minutes, e.g. at dawn and at dusk. ' +
  'Lee et al. reported a similar design in Fig. 3 of their study {v1}. <style id=\'2\'>Our board</style> costs less than five dollars.'
const ZH = ['我们制作了一块给室内植物浇水的小型传感器板。', '这块板每十分钟读取一次土壤湿度，例如在黎明和黄昏。', 'Lee 等人在其研究的图 3 中报告了类似的设计{v1}。', "<style id='2'>我们的板子</style>成本不到五美元。"]

/** 照模型的样子拼带编号的译文 */
const withMarks = (zh: string[], mark = (k: number) => `⟦${k}⟧`): string => zh.map((z, i) => mark(i + 1) + z).join('')

describe('统一写法：去掉 BabelDOC 记号时记下每个字在原文里的位置', () => {
  // 改之前的写法（一串 replace），新写法要和它一字不差
  const old = (s: string): string =>
    s
      .replace(/<\/?style[^>]*>/g, '')
      .replace(/<\/?(b|code)>/g, '')
      .replace(/\{v\d+\}/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  it('和原来的 cleanTr 一样', () => {
    for (const s of [EN, ...ZH, '  a {v1} b<b>c</b>  ', "x<style id='1'> y </style>z", '{v2}', '', ' \n ', 'a  b'])
      expect(cleanTr(s)).toBe(old(s))
  })
  it('at 指回原文里的字', () => {
    const { clean, at } = cleanMap(EN)
    for (let i = 0; i < clean.length; i++) if (clean[i] !== ' ') expect(EN[at[i]]).toBe(clean[i])
  })
  it('切句给出每句从哪开始，splitEn 用的就是它', () => {
    const t = cleanTr(EN)
    expect(enStarts(t).map((a, i, xs) => t.slice(a, xs[i + 1]).trim())).toEqual(splitEn(EN))
    expect(splitEn(EN)).toHaveLength(4)
    expect(enStarts('')).toEqual([])
  })
})

describe('加编号', () => {
  it('每句前一个，跳过 e.g.、et al.、Fig.；第一句的编号在最前面，别的在这句第一个字前面（样式标签里面也行）', () => {
    const r = numberPara(EN)!
    expect(r.n).toBe(4)
    expect(r.text.startsWith('⟦1⟧We built')).toBe(true)
    expect(r.text).toContain('minutes, e.g. at dawn')
    expect(r.text).toContain('dusk. ⟦3⟧Lee et al. reported')
    expect(r.text).toContain("{v1}. <style id='2'>⟦4⟧Our board</style>")
  })
  it('去掉编号就是原文，正文里的 [12]、(1)、1) 一个不动', () => {
    const raw = 'Two cases exist (1) and 2) as in [12]. The first is common [3, 4]. The second is rare.'
    const r = numberPara(raw)!
    expect(r.n).toBe(3)
    expect(stripMarks(r.text)).toBe(raw)
    expect(stripMarks(numberPara(EN)!.text)).toBe(EN)
  })
  it('只有一句的不加（标题、作者单位），原文本来就有 ⟦ ⟧ 的不管', () => {
    expect(numberPara('Results and Discussion')).toEqual({ text: 'Results and Discussion', n: 1 })
    expect(numberPara('The semantics ⟦e⟧ of an expression. It is defined below.')).toBeNull()
    expect(numberPara('{v1}')).toBeNull()
  })
})

describe('去编号：模型交回什么样都不留在译文里', () => {
  it('标准的、带空格的、全角数字的、中文数字的、丢了半边的、单个括号', () => {
    expect(stripMarks('⟦1⟧第一句。⟦ 2 ⟧第二句。⟦３⟧第三句。⟦四⟧第四句。')).toBe('第一句。第二句。第三句。第四句。')
    expect(stripMarks('⟦1第一句。2⟧第二句。⟦第三句。⟧')).toBe('第一句。第二句。第三句。')
    expect(stripMarks('⟦1⟧ 第一句。 ⟦2⟧ 第二句。')).toBe('第一句。第二句。')
  })
  it('西文译文：两边原来有空格的留一个空格', () => {
    expect(stripMarks('⟦1⟧Erste Satz. ⟦2⟧Zweiter Satz.')).toBe('Erste Satz. Zweiter Satz.')
    expect(stripMarks('Fin. ⟦2⟧ Suite.')).toBe('Fin. Suite.')
  })
  it('正文里的引用号、编号列表、占位符、样式标签不动', () => {
    const s = "如 [12] 所示，(1) 和 2) 两种情况{v3}，<style id='4'>见图 1</style>。"
    expect(stripMarks(s)).toBe(s)
  })
})

describe('读回带编号的一段', () => {
  const n = 4
  it('编号齐全：按编号切成四截，去掉编号就是交给 BabelDOC 的译文', () => {
    const r = readPara(withMarks(ZH), n)
    expect(r.text).toBe(ZH.join(''))
    expect(r.segs).toEqual(ZH)
  })
  it('缺号、重号、乱序、多一个、残缺：不切（这段退回按句长对齐），译文照样去干净', () => {
    const bad = [
      ZH.map((z, i) => (i === 2 ? z : `⟦${i + 1}⟧${z}`)).join(''), // 缺 3
      ZH.map((z, i) => `⟦${i === 2 ? 2 : i + 1}⟧${z}`).join(''), // 两个 2
      ZH.map((z, i) => `⟦${[1, 3, 2, 4][i]}⟧${z}`).join(''), // 乱序
      withMarks(ZH) + '⟦5⟧', // 多一个
      ZH.map((z, i) => (i === 1 ? `⟦2${z}` : `⟦${i + 1}⟧${z}`)).join('') // 半个
    ]
    for (const b of bad) {
      const r = readPara(b, n)
      expect(r.segs).toBeNull()
      expect(r.text).not.toMatch(/[⟦⟧]/)
      expect(cleanTr(r.text)).toBe(cleanTr(ZH.join('')))
    }
  })
  it('第一个编号前面的字算进第一截；只有一句的段整段是一截', () => {
    expect(readPara(`<style id='1'>x</style>⟦1⟧甲。⟦2⟧乙。`, 2).segs).toEqual([`<style id='1'>x</style>甲。`, '乙。'])
    expect(readPara('标题', 1)).toEqual({ text: '标题', segs: ['标题'] })
  })
  it('编号变了样（【1】、[1]、(1)）比原文多出来算漏进了译文；原文本来就有的不算', () => {
    expect(leaked(EN, withMarks(ZH, (k) => `【${k}】`), 4)).toBe(true)
    expect(leaked(EN, withMarks(ZH, (k) => `[${k}]`), 4)).toBe(true)
    expect(leaked(EN, withMarks(ZH, (k) => `（${k}）`), 4)).toBe(true)
    expect(leaked('See [2] and (1). Then stop.', '见 [2] 和（1）。然后停下。', 2)).toBe(false)
    expect(leaked(EN, ZH.join(''), 4)).toBe(false)
  })
})

describe('编号 → 每句的对应（numberedGroups）', () => {
  const en = cleanTr(EN)
  const zh = (segs: string[]): string => cleanTr(segs.join(''))
  it('一句对一句', () => {
    expect(numberedGroups(en, zh(ZH), ZH)?.g).toEqual([[[0], [0]], [[1], [1]], [[2], [2]], [[3], [3]]])
  })
  it('一句英文译成两句中文（编号还在一句前）：这句对两句', () => {
    const segs = [ZH[0], '这块板每十分钟读取一次土壤湿度。例如在黎明和黄昏。', ZH[2], ZH[3]]
    expect(numberedGroups(en, zh(segs), segs)?.g).toEqual([[[0], [0]], [[1], [1, 2]], [[2], [3]], [[3], [4]]])
  })
  it('两句英文译成一句中文（第二个编号在句中）：两句一组对这一句', () => {
    const segs = ['我们制作了一块给室内植物浇水的小型传感器板，', '这块板每十分钟读取一次土壤湿度，例如在黎明和黄昏。', ZH[2], ZH[3]]
    expect(numberedGroups(en, zh(segs), segs)?.g).toEqual([[[0, 1], [0]], [[2], [1]], [[3], [2]]])
  })
  it('并得分不清（两边都不止一句交叉）、有空的一截、截数不对：不记', () => {
    const cross = ['我们制作了一块给室内植物浇水的小型传感器板。这块板每十分钟', '读取一次土壤湿度，例如在黎明和黄昏。', ZH[2], ZH[3]]
    expect(numberedGroups(en, zh(cross), cross)).toBeNull()
    expect(numberedGroups(en, zh(['', ZH[0] + ZH[1], ZH[2], ZH[3]]), ['', ZH[0] + ZH[1], ZH[2], ZH[3]])).toBeNull()
    expect(numberedGroups(en, zh(ZH.slice(0, 3)), ZH.slice(0, 3))).toBeNull()
  })
  it('编号放错了句（一截的长短和这段中英比例差三倍以上）：不记', () => {
    const shifted = [ZH[0] + ZH[1] + '另外还补充了很多很多很多很多很多很多很多很多很多很多的说明文字。', '例如。', ZH[2], ZH[3]]
    expect(numberedGroups(en, zh(shifted), shifted)).toBeNull()
  })
})

describe('一个翻译请求加编号、读回', () => {
  const batch = (items: { id: number; input: string }[]): string => `You are a translator.\n\n${BATCH_HEAD}\n\n${JSON.stringify(items, null, 2)}`
  const items = [
    { id: 0, input: 'Introduction' },
    { id: 1, input: EN },
    { id: 2, input: 'Plants need water. Too much water harms the roots.' }
  ]
  it('一批：多句的段加编号，一句的不加；记下每段原样的英文', () => {
    const req = numberRequest(batch(items), batch(items))!
    expect(req.marked).toBe(true)
    const sent = JSON.parse(req.content.slice(req.content.indexOf(BATCH_HEAD) + BATCH_HEAD.length)) as { id: number; input: string }[]
    expect(sent.map((x) => x.input)).toEqual(['Introduction', numberPara(EN)!.text, '⟦1⟧Plants need water. ⟦2⟧Too much water harms the roots.'])
    expect([...req.paras.values()].map((p) => p.n)).toEqual([1, 4, 2])
  })
  it('模型保留编号（还裹了 ```json）：交给 BabelDOC 的没有编号，三段都记下对应', () => {
    const req = numberRequest(batch(items), batch(items))!
    const reply = '```json\n' + JSON.stringify([{ id: 0, output: '引言' }, { id: 1, output: withMarks(ZH) }, { id: 2, output: '⟦1⟧植物需要水。⟦2⟧水太多会伤根。' }]) + '\n```'
    const back = readReply(reply, req)
    expect(back.text).not.toMatch(/[⟦⟧]/)
    expect(JSON.parse(back.text)).toEqual([{ id: 0, output: '引言' }, { id: 1, output: ZH.join('') }, { id: 2, output: '植物需要水。水太多会伤根。' }])
    expect(back.got.map((g) => g.g.length)).toEqual([1, 4, 2])
    expect(back).toMatchObject({ ok: 3, lost: 0, leak: false })
  })
  it('模型丢了一段的编号：那段不记，别的照记；少交一段的也不记', () => {
    const req = numberRequest(batch(items), batch(items))!
    const back = readReply(JSON.stringify([{ id: 0, output: '引言' }, { id: 1, output: ZH.join('') }]), req)
    expect(back.got.map((g) => g.en)).toEqual(['Introduction'])
    expect(back).toMatchObject({ ok: 1, lost: 2, leak: false })
  })
  it('编号变成【k】：算漏进译文（转发站会不加编号重翻这个请求）', () => {
    const req = numberRequest(batch(items), batch(items))!
    expect(readReply(JSON.stringify([{ id: 1, output: withMarks(ZH, (k) => `【${k}】`) }]), req).leak).toBe(true)
  })
  it('读不出 JSON：整个去掉编号交给 BabelDOC，不记对应', () => {
    const req = numberRequest(batch(items), batch(items))!
    const back = readReply('[{"id": 1, "output": "⟦1⟧甲。⟦2⟧乙。"', req)
    expect(back.text).toBe('[{"id": 1, "output": "甲。乙。"')
    expect(back.got).toEqual([])
  })
  it('首字下沉修过的请求：编号加在修过的字上，对应按 BabelDOC 原样的英文记', () => {
    const orig = [{ id: 5, input: "<style id='1'>T</style>{v2}he board is cheap. It works well." }]
    const fixed = [{ id: 5, input: 'The board is cheap. It works well.' }]
    const req = numberRequest(batch(fixed), batch(orig))!
    expect(req.content).toContain('⟦1⟧The board is cheap. ⟦2⟧It works well.')
    expect(req.paras.get(5)).toMatchObject({ en: cleanTr(orig[0].input), n: 2 })
    const back = readReply(JSON.stringify([{ id: 5, output: '⟦1⟧板子很便宜。⟦2⟧它很好用。' }]), req)
    expect(back.got).toEqual([{ en: cleanTr(orig[0].input), zh: '板子很便宜。它很好用。', g: [[[0], [0]], [[1], [1]]] }])
  })
  it('单段请求', () => {
    const c = `Translate.\n\n${SINGLE_HEAD}\n\nPlants need water. Too much water harms the roots.`
    const req = numberRequest(c, c)!
    expect(req.content.endsWith('⟦1⟧Plants need water. ⟦2⟧Too much water harms the roots.')).toBe(true)
    const back = readReply('⟦1⟧植物需要水。⟦2⟧水太多会伤根。', req)
    expect(back.text).toBe('植物需要水。水太多会伤根。')
    expect(back.got[0].g).toEqual([[[0], [0]], [[1], [1]]])
  })
  it('不是翻译请求（读不出段的）不加编号', () => {
    expect(numberRequest('Extract the terms from this text.', 'Extract the terms from this text.')).toBeNull()
    expect(numberRequest(`${BATCH_HEAD} not json`, `${BATCH_HEAD} not json`)).toBeNull()
  })
  it('加的说明只说编号，不提段落（不和 BabelDOC 的「段数不变、不合并不拆分段落」打架）', () => {
    expect(SENT_RULE).toMatch(/⟦1⟧/)
    expect(SENT_RULE).not.toMatch(/paragraph|merge|split/i)
  })
})

describe('对照里用编号记下的对应', () => {
  // 数句号会错、按句长也拿不准的一段：英文三句，第一句译成了两句中文，后两句并成了一句中文（第三个编号在句中）；两边都是三句
  const en = 'The probe measures soil moisture near the roots of the plant. The pump starts when the soil is dry. It stops after one minute.'
  const segs = ['探头测量植物根部附近的土壤湿度。测量很快。', '土壤干燥时水泵启动，', '一分钟后停止。']
  const zh = segs.join('')
  const g = numberedGroups(en, zh, segs)!.g
  it('有编号的照编号对：第一句对两句中文，后两句英文对同一句中文', () => {
    expect(g).toEqual([[[0], [0, 1]], [[1, 2], [2]]])
    expect(sentenceMap(splitEn(en), splitZh(zh), 'en', g)).toEqual([[0, 1], [2], [2]])
    expect(sentenceMap(splitEn(en), splitZh(zh), 'zh', g)).toEqual([[0], [0], [1, 2]])
  })
  it('没编号的（旧页、模型丢了编号）照按句长加数句号：两种办法不一样，这几句对不上', () => {
    expect(sentenceMap(splitEn(en), splitZh(zh), 'en')).not.toEqual([[0, 1], [2], [2]])
    // 编号记录和句数合不上（比如切句规则改过）也照旧对齐
    expect(groupsFit([[[0], [0]]], 3, 3)).toBe(false)
    expect(sentenceMap(splitEn(en), splitZh(zh), 'en', [[[0], [0]]])).toEqual(sentenceMap(splitEn(en), splitZh(zh), 'en'))
  })
  it('counterpart：划第二句英文，对面是第三句中文（整句）', () => {
    const srcFlat = flatten(en)
    const trFlat = flatten(zh)
    const a = srcFlat.indexOf(flatten('The pump starts'))
    const cp = counterpart(srcFlat, trFlat, [{ en, zh, g }], 'en', [a, a + 10])!
    expect(cp.spans).toEqual([[trFlat.indexOf(flatten('土壤干燥')), trFlat.length]])
    expect(cp.partial).toBe(false)
    const old = counterpart(srcFlat, trFlat, [{ en, zh }], 'en', [a, a + 10])!
    expect(old.spans).not.toEqual(cp.spans)
  })
  it('段落记录里英文、中文都对得上的段才带上对应；重翻一页时新的换旧的', () => {
    const rec = { en, zh, g }
    const pairs: TrPair[] = [{ p: 1, en, zh }, { p: 1, en, zh: zh + '多' }, { p: 2, en: 'Other text here.', zh: '别的。' }]
    const got = attachGroups(pairs, [rec])
    expect(got.map((x) => !!x.g)).toEqual([true, false, false])
    // 旧页（没有 g）和新页并在一起：只重翻第 1 页，第 2 页原样留着
    const old: TrPair[] = [{ p: 1, en, zh: '旧的。旧的。' }, { p: 2, en: 'Other text here.', zh: '别的。' }]
    expect(mergePairs(old, got.slice(0, 1), [1])).toEqual([{ p: 2, en: 'Other text here.', zh: '别的。' }, { p: 1, en, zh, g }])
  })
})

describe('转发站：加编号、去编号、和「不是译文就重试」一起', () => {
  const items = [
    { id: 0, input: 'Methods' },
    { id: 1, input: EN },
    { id: 2, input: 'Plants need water. Too much water harms the roots.' }
  ]
  const body = (it = items): string => JSON.stringify({ model: 'x', messages: [{ role: 'user', content: `You are a translator.\n\n${BATCH_HEAD}\n\n${JSON.stringify(it, null, 2)}` }] })
  const post = async (p: TrProxy, b: string): Promise<{ status: number; text: string }> => {
    const r = await fetch(`${await p.start()}/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${p.token}`, 'Content-Type': 'application/json' }, body: b })
    const j = (await r.json()) as { choices?: { message: { content: string } }[] }
    return { status: r.status, text: j.choices?.[0].message.content ?? '' }
  }
  const proxy = (reply: (c: ProxyCall, n: number) => string): { p: TrProxy; seen: ProxyCall[] } => {
    const seen: ProxyCall[] = []
    const p = new TrProxy(async (c) => (seen.push(c), { text: reply(c, seen.length), prompt: 0, completion: 0 }), () => {}, { retry: { sleep: async () => {}, noJitter: true } })
    p.targetLang = 'zh-CN'
    return { p, seen }
  }
  const outputs = (text: string): string[] => (JSON.parse(text) as { output: string }[]).map((o) => o.output)

  it('模型保留编号：翻译服务收到带编号的段和说明，BabelDOC 收到的没有编号，三段记下对应', async () => {
    const { p, seen } = proxy((c) => fakeZh(c.messages, 'zh'))
    const r = await post(p, body())
    p.stop()
    expect(r.status).toBe(200)
    expect(seen[0].messages[0]).toEqual({ role: 'system', content: SENT_RULE })
    expect(String(seen[0].messages[1].content)).toContain('⟦2⟧The board reads')
    expect(r.text).not.toMatch(/[⟦⟧【】]/)
    expect(outputs(r.text)[2]).toMatch(/^第1句.*。第2句.*。$/)
    expect(p.numbered.map((x) => x.g.length)).toEqual([1, 4, 2])
    expect(p.sentNo).toEqual({ paras: 3, ok: 3, lost: 0, leak: 0 })
  })
  it('模型丢了编号：译文照用，这几段不记对应（照按句长对齐）', async () => {
    const { p, seen } = proxy((c) => fakeZh(c.messages, 'zh-drop'))
    const r = await post(p, body())
    p.stop()
    expect(seen).toHaveLength(1)
    expect(r.text).not.toMatch(/[⟦⟧]/)
    expect(p.numbered.map((x) => x.en)).toEqual(['Methods'])
    expect(p.sentNo).toMatchObject({ ok: 1, lost: 2, leak: 0 })
  })
  it('编号变成【k】印进译文：不加编号再翻一次，交给 BabelDOC 的是第二次的、一个编号样的字都没有', async () => {
    const { p, seen } = proxy((c) => fakeZh(c.messages, 'zh-leak'))
    const r = await post(p, body())
    p.stop()
    expect(seen).toHaveLength(2)
    expect(seen[1].messages.some((m) => m.content === SENT_RULE)).toBe(false)
    expect(String(seen[1].messages[0].content)).not.toMatch(/[⟦⟧]/)
    expect(r.text).not.toMatch(/[⟦⟧【】]/)
    expect(p.numbered).toEqual([])
    expect(p.sentNo).toMatchObject({ leak: 1, lost: 3 })
  })
  it('模型先说了自己的话（Wait, let me…）：照旧按「不是译文」重试，重试回来的编号照样读', async () => {
    const { p, seen } = proxy((c, n) => (n === 1 ? JSON.stringify([{ id: 1, output: "⟦1⟧Wait, that's not right. Let me redo it." }]) : fakeZh(c.messages, 'zh')))
    const r = await post(p, body())
    p.stop()
    expect(seen).toHaveLength(2)
    expect(String(seen[1].messages[1].content)).toContain('⟦1⟧')
    expect(r.text).not.toMatch(/Wait|[⟦⟧]/)
    expect(p.sentNo.ok).toBe(3)
  })
  it('和「切口在词中间的几截连成一段」一起（trFix.joinCut）：连起来那段加编号，回来先去编号再按字数分回几截，BabelDOC 收到的没有编号', async () => {
    const { p, seen } = proxy((c) => fakeZh(c.messages, 'zh'))
    p.source = { text: 'Index Terms—Emotion and personality recognition, physiological signals. Commercial sensors are cheap.', front: '' }
    const r = await post(p, body([{ id: 0, input: 'Index Terms—Emotion and personal' }, { id: 1, input: 'ity recognition, physiological signals. Commercial sensors are cheap.' }]))
    p.stop()
    expect(String(seen[0].messages[1].content)).toContain('⟦1⟧Index Terms—Emotion and personality recognition, physiological signals. ⟦2⟧Commercial')
    const out = JSON.parse(r.text) as { id: number; output: string }[]
    expect(out.map((o) => o.id)).toEqual([0, 1])
    expect(r.text).not.toMatch(/[⟦⟧]/)
  })
  it('全是一句的段：不加编号、不加说明，对应照记', async () => {
    const { p, seen } = proxy(() => JSON.stringify([{ id: 0, output: '方法' }]))
    await post(p, body([{ id: 0, input: 'Methods' }]))
    p.stop()
    expect(seen[0].messages).toHaveLength(1)
    expect(p.numbered).toEqual([{ en: 'Methods', zh: '方法', g: [[[0], [0]]] }])
  })
})

// 假 BabelDOC 是 sh 脚本：Windows 上不跑
describe.skipIf(process.platform === 'win32')('一页翻完：段落记录里的段带上编号记下的对应，存进 pairs.json', () => {
  const root = mkdtempSync(join(tmpdir(), 'pr-sentno-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const PARAS = ['Results', EN, 'Plants need water. Too much water harms the roots.']
  async function run(name: string, mode: string): Promise<{ pairs: TrPair[]; tracking: string }> {
    const dir = join(root, name)
    const comp = join(dir, 'babeldoc')
    mkdirSync(join(comp, 'venv', 'bin'), { recursive: true })
    writeFileSync(join(comp, 'installed.json'), JSON.stringify({ version: BABELDOC_VERSION }))
    const py = join(comp, 'venv', 'bin', 'python')
    writeFileSync(py, `#!/bin/sh\nshift 2\nELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "${join(__dirname, 'fixtures', 'fake-babeldoc.mjs')}" "$@"\n`)
    chmodSync(py, 0o755)
    const pdf = join(dir, 'paper.pdf')
    writeFileSync(pdf, makePdf([srcText(1)]))
    const conf = join(dir, 'conf.json')
    const tracking = join(dir, 'tracking.json')
    writeFileSync(conf, JSON.stringify({ crash: [], same: [], log: join(dir, 'runs.log'), paras: PARAS, keepTracking: tracking }))
    process.env.FAKE_BABEL_CONF = conf
    const lt = new LayoutTranslator({
      dataDir: dir,
      componentDir: comp,
      settings: { get: () => ({ targetLang: '简体中文', trOnOpen: true }) } as never,
      ai: { trWarm: async () => {}, trReady: () => null, trQps: () => 4, trConcurrency: () => 4, trLocal: () => false, trName: () => 'DeepSeek', trOnce: async (m: ChatMsg[]) => fakeZh(m, mode) } as never,
      pdfPath: () => pdf,
      broadcast: () => {},
      log: () => {},
      mineruUv: () => null,
      trRetry: { sleep: async () => {}, noJitter: true },
      retryWaitMs: () => 1
    })
    lt.focus('p', 1, 1)
    for (let i = 0; i < 300 && !Object.keys(lt.state('p').pages).length; i++) await new Promise((r) => setTimeout(r, 50))
    lt.stop()
    return { pairs: lt.pairs('p'), tracking: readFileSync(tracking, 'utf8') }
  }
  it('模型保留编号：每段带 g，BabelDOC 收到的译文里没有编号', async () => {
    const { pairs, tracking } = await run('keep', 'zh')
    expect(pairs.map((x) => x.g?.length)).toEqual([1, 4, 2])
    expect(tracking).not.toMatch(/[⟦⟧]/)
    // 对照划第 2 段第 3 句，对面是第 3 句中文（编号记下的，不靠猜）
    const two = pairs[1]
    expect(sentenceMap(splitEn(two.en), splitZh(two.zh), 'en', two.g)[2]).toEqual([2])
  }, 30_000)
  it('模型丢了编号：段照存、没有 g（对照照按句长对齐），译文里没有编号', async () => {
    const { pairs, tracking } = await run('drop', 'zh-drop')
    expect(pairs.map((x) => !!x.g)).toEqual([true, false, false])
    expect(tracking).not.toMatch(/[⟦⟧]/)
  }, 30_000)
})

describe('切句：段首单独的列表号不算一句', () => {
  it('「2. Different from…」是一句；句中的「in 2. Then」照切', () => {
    expect(splitEn('2. Different from earlier sets, ours is public. It is free.')).toEqual(['2. Different from earlier sets, ours is public.', 'It is free.'])
    expect(splitEn('ii. Second, it runs offline. Done.')).toEqual(['ii. Second, it runs offline.', 'Done.'])
    expect(splitEn('We used version 2. Then we stopped.')).toEqual(['We used version 2.', 'Then we stopped.'])
  })
})
