// 保版面翻译：作者行回原样、首字下沉换成普通开头（src/main/trFix.ts），以及本机转发口真的照这样改请求（2026-12-13，task-dm9wj）。
// 请求的写法照 BabelDOC 0.8.2 真发来的（IEEE Transactions on Affective Computing 两篇论文第 1 页）
import { describe, expect, it } from 'vitest'
import { badReply, dropCapWord, fixReply, fixRequest, frontMatter, isNameList, notTranslation, plainDropCap } from '../src/main/trFix'
import { TrProxy } from '../src/main/trProxy'

const PAGE1 = `622 IEEE TRANSACTIONS ON AFFECTIVE COMPUTING, VOL. 14, NO. 1, JANUARY-MARCH 2023
UBFC-Phys: A Multimodal Database For Psychophysiological Studies of Social Stress
Rita Meziati Sabour , Yannick Benezeth , Pierre De Oliveira , Julien Chapp e , and Fan Yang
Abstract —As humans, we experience social stress in countless everyday-life situations.
Index Terms —Psychophysiology, stress recognition, remote photoplethysmography
1 I NTRODUCTION
P SYCHOPHYSIOLOGY is a branch of psychology that links human psychological states with physiological responses.`
const FRONT = frontMatter(PAGE1)

const batch = (items: { id: number; input: string; layout_label: string }[]): string =>
  `You are a professional zh-CN native translator.\n\n## Here is the input:\n\n${JSON.stringify(items, null, 2)}`
const single = (text: string): string => `You are a professional zh-CN native translator.\n\n## Output\n\nOutput ONLY the translated zh-CN text.\n\nNow translate the following text:\n\n${text}`

describe('作者行', () => {
  it('第一页摘要前面的字：作者行在里面，正文不在', () => {
    expect(FRONT).toContain('Fan Yang')
    expect(FRONT).not.toContain('Psychophysiology, stress')
  })
  it('认得出：ORCID 图标切开的、带「Senior Member, IEEE」的、单独一截的', () => {
    expect(isNameList("<style id='1'>r </style><style id='3'>, Yannick Benezeth </style><style id='5'>, Pierre De Oliveira </style><style id='7'>, Julien Chapp</style>{v9}<style id='10'>e </style><style id='12'>, and Fan Yang</style>", 'plain text', FRONT)).toBe(true)
    expect(isNameList('Rita Meziati Sabou', 'fallback_line', FRONT)).toBe(true)
    const front2 = 'Ramanathan Subramanian , Senior Member, IEEE , Julia Wache, Mojtaba Khomami Abadi, Radu L. Vieriu, Stefan Winkler, Senior Member, IEEE, and Nicu Sebe, Senior Member, IEEE Abstract'
    expect(isNameList('Ramanathan Subramanian{v1}, <style id=\'2\'>Senior Member, IEEE</style>, Julia Wache, Mojtaba Khomami Abadi, Radu L. Vieriu, Stefan Winkler, <style id=\'2\'>Senior Member, IEEE</style>, and Nicu Sebe, <style id=\'2\'>Senior Member, IEEE</style>', 'plain text', front2)).toBe(true)
  })
  it('不是作者行的不认：小节标题、索引词、正文里大写开头的一串词、不在摘要前面的人名', () => {
    expect(isNameList('Related Work', 'fallback_line', FRONT)).toBe(false)
    expect(isNameList('2.1 Data Collection', 'title', FRONT)).toBe(false)
    expect(isNameList('Index Terms—Psychophysiology, stress recognition, remote photoplethysmography', 'plain text', FRONT)).toBe(false)
    expect(isNameList('Heart Rate, Blood Volume Pulse, and Electrodermal Activity', 'plain text', FRONT)).toBe(false)
    expect(isNameList('Rita Meziati Sabour, Yannick Benezeth, and Fan Yang are with the ImViA Laboratory', 'abandon', FRONT)).toBe(false)
    expect(isNameList('John Smith, Jane Doe', 'plain text', FRONT)).toBe(false)
    // 不知道第一页写了什么（这批没有第 1 页）：一律不认
    expect(isNameList('Rita Meziati Sabou, Yannick Benezeth', 'plain text', '')).toBe(false)
  })
})

describe('首字下沉', () => {
  it('从原文的字里找回整个词（大字母和小型大写分开的、连在一起的）', () => {
    expect(dropCapWord('P', 'is a branch of psychology that links', undefined, PAGE1)).toBe('PSYCHOPHYSIOLOGY')
    expect(dropCapWord('D', 'the importance of emotions in human life', undefined, 'INTRODUCTION\nDESPITE the importance of emotions in human life')).toBe('DESPITE')
    expect(dropCapWord('E', 'drive most of our', 'MOTIONS', '')).toBe('EMOTIONS')
    // 后面紧跟引用号（BabelDOC 里是占位符，原文里是「[1]」）：只拿占位符以前的词去找
    expect(dropCapWord('E', 'drive most of our decisions {v4}, not only intu- itive ones', undefined, '1   I NTRODUCTION \nE MOTIONS   drive most of our decisions [1], not only intu-\nitive ones [2].')).toBe('EMOTIONS')
  })
  it('换成普通开头：去掉大字的样式和后半截的占位符，前面的占位符留着', () => {
    expect(plainDropCap("<style id='1'>P</style>{v3}is a branch of psychology that links human psychological states.", PAGE1)).toBe('Psychophysiology is a branch of psychology that links human psychological states.')
    expect(plainDropCap("{v1}<style id='4'>U</style><style id='5'>SER</style> experience is a multi-faceted concept", '')).toBe('{v1}User experience is a multi-faceted concept')
  })
  it('原文里找不回那个词、或者不是首字下沉：不动', () => {
    expect(plainDropCap("<style id='1'>P</style>{v3}is a branch of something else entirely here", PAGE1)).toBeNull()
    expect(plainDropCap("<style id='1'>Note</style> that the method {v2} works", PAGE1)).toBeNull()
    expect(plainDropCap('Psychophysiology is a branch of psychology', PAGE1)).toBeNull()
  })
})

describe('改请求', () => {
  const items = [
    { id: 0, input: 'UBFC-Phys: A Multimodal DatabaseFor Psychophysiological Studies of Social Stress', layout_label: 'title' },
    { id: 1, input: 'Rita Meziati Sabou', layout_label: 'fallback_line' },
    { id: 2, input: "<style id='1'>r </style><style id='3'>, Yannick Benezeth </style><style id='5'>, and Fan Yang</style>", layout_label: 'plain text' },
    { id: 3, input: "<style id='1'>P</style>{v3}is a branch of psychology that links human psychological states with physiological responses.", layout_label: 'plain text' }
  ]
  it('一批：作者行不送去翻，首字下沉那段换成普通开头，别的照旧', () => {
    const fx = fixRequest(batch(items), PAGE1, FRONT)
    expect([...fx.keep.keys()]).toEqual([1, 2])
    const sent = JSON.parse(fx.content!.split('## Here is the input:')[1]) as { id: number; input: string }[]
    expect(sent.map((x) => x.id)).toEqual([0, 3])
    expect(sent[1].input).toBe('Psychophysiology is a branch of psychology that links human psychological states with physiological responses.')
    expect(fx.content!.startsWith('You are a professional zh-CN native translator.')).toBe(true)
    // 译文回来：作者行按原文拼回去，按 id 排
    const reply = fixReply('```json\n[{"id": 0, "output": "UBFC-Phys：多模态数据库"}, {"id": 3, "output": "心理生理学是心理学的一个分支。"}]\n```', fx.keep)
    expect(JSON.parse(reply)).toEqual([
      { id: 0, output: 'UBFC-Phys：多模态数据库' },
      { id: 1, output: 'Rita Meziati Sabou' },
      { id: 2, output: items[2].input },
      { id: 3, output: '心理生理学是心理学的一个分支。' }
    ])
  })
  it('一批全是作者行：直接回原文，不送去翻', () => {
    const fx = fixRequest(batch(items.slice(1, 3)), PAGE1, FRONT)
    expect(fx.content).toBeNull()
    expect(JSON.parse(fx.reply!)).toEqual([
      { id: 1, output: 'Rita Meziati Sabou' },
      { id: 2, output: items[2].input }
    ])
  })
  it('单段：作者行回原文；首字下沉换开头；别的不动', () => {
    expect(fixRequest(single(items[2].input), PAGE1, FRONT).reply).toBe(items[2].input)
    expect(fixRequest(single(items[3].input), PAGE1, FRONT).content).toMatch(/Now translate the following text:\n\nPsychophysiology is a branch/)
    const fx = fixRequest(single('The experience took place in a laboratory room.'), PAGE1, FRONT)
    expect(fx).toEqual({ content: null, reply: null, keep: new Map(), joined: new Map() })
  })
  it('译文读不出 JSON：原样回，交给 BabelDOC 自己处理', () => {
    const keep = new Map([[1, 'Rita Meziati Sabou']])
    expect(fixReply('not json', keep)).toBe('not json')
  })
})

// 索引词被拆成三截（task-dm9wj，用户那篇 IEEE 论文第 1 页复现）：BabelDOC 的版面框只盖住这一行的中间，框外的字各成一段（fallback_line），
// 切口落在词中间（「…and personal」「ity recognition, … anal」「ysis, …」），每截单独翻，模型猜半个词，译文重复（「分析」两次）。
// 这里照同样的切法造 UBFC-Phys 的索引词行：几截连成一整行送去翻一次，译文按每截原文的长短在标点处分回去。
describe('一行被版面框切成几截、切口在词中间', () => {
  const cut = [
    { id: 0, input: 'Index Terms —Psychophysiology, stress recog', layout_label: 'fallback_line' },
    { id: 1, input: 'nition, remote photoplethys', layout_label: 'plain text' },
    { id: 2, input: 'mography', layout_label: 'fallback_line' },
    { id: 3, input: '1 I NTRODUCTION', layout_label: 'title' }
  ]
  it('几截连成一段送去翻，别的段不动', () => {
    const fx = fixRequest(batch(cut), PAGE1, FRONT)
    const sent = JSON.parse(fx.content!.split('## Here is the input:')[1]) as { id: number; input: string }[]
    expect(sent.map((x) => x.id)).toEqual([0, 3])
    expect(sent[0].input).toBe('Index Terms —Psychophysiology, stress recognition, remote photoplethysmography')
    expect(sent[1].input).toBe('1 I NTRODUCTION')
  })
  it('译文按每截原文的长短在标点处分回三截，每截都有字、不重复', () => {
    const fx = fixRequest(batch(cut), PAGE1, FRONT)
    const reply = fixReply('[{"id": 0, "output": "索引词—心理生理学、压力识别、远程光电容积描记"}, {"id": 3, "output": "1 引言"}]', fx.keep, fx.joined)
    // 原文三截 44、27、8 个字：切点照这个比例找最近的标点，每截都有字、合起来一字不差
    expect(JSON.parse(reply)).toEqual([
      { id: 0, output: '索引词—心理生理学、' },
      { id: 1, output: '压力识别、' },
      { id: 2, output: '远程光电容积描记' },
      { id: 3, output: '1 引言' }
    ])
  })
  it('行尾断词「deriva-」「tive, …」（表格一格里一行一截，task-c3zc8）：去掉连字符连成一段，译文分回两截，后一截不再留「tive,」', () => {
    const src = 'Mean skin resistance and mean of deriva-\ntive, mean differential for negative values\nonly (mean decrease rate during decay'
    const items = [
      { id: 0, input: 'Mean skin resistance and mean of deriva-', layout_label: 'fallback_line' },
      { id: 1, input: 'tive, mean differential for negative values', layout_label: 'fallback_line' },
      { id: 2, input: 'Self-', layout_label: 'fallback_line' },
      { id: 3, input: 'Reports were collected.', layout_label: 'fallback_line' }
    ]
    const fx = fixRequest(batch(items), src, '')
    const sent = JSON.parse(fx.content!.split('## Here is the input:')[1]) as { id: number; input: string }[]
    expect(sent.map((x) => x.input)).toEqual(['Mean skin resistance and mean of derivative, mean differential for negative values', 'Self-', 'Reports were collected.'])
    const reply = JSON.parse(fixReply('[{"id":0,"output":"平均皮肤电阻和导数均值，负值的平均差分"},{"id":2,"output":"自我"},{"id":3,"output":"报告已收集。"}]', fx.keep, fx.joined)) as { id: number; output: string }[]
    expect(reply.map((x) => x.id)).toEqual([0, 1, 2, 3])
    expect(reply[0].output + reply[1].output).toBe('平均皮肤电阻和导数均值，负值的平均差分')
    expect(reply[1].output).not.toMatch(/tive/)
  })
  it('只是一段接一段（切口在词和词之间、小节标题后面接正文）：不连', () => {
    const items = [
      { id: 0, input: 'Index Terms —Psychophysiology, stress', layout_label: 'fallback_line' },
      { id: 1, input: 'recognition, remote photoplethysmography', layout_label: 'plain text' },
      { id: 2, input: '1 I NTRODUCTION', layout_label: 'title' },
      { id: 3, input: 'Psychophysiology is a branch of psychology', layout_label: 'plain text' }
    ]
    const fx = fixRequest(batch(items), PAGE1, FRONT)
    expect(fx.content).toBeNull()
    expect(fx.joined.size).toBe(0)
  })
  it('带样式标记或占位符的截不连（标记的编号每截各算各的，拼起来对不上）', () => {
    const items = [
      { id: 0, input: "<style id='1'>Index Terms</style> —Psychophysiology, stress recog", layout_label: 'fallback_line' },
      { id: 1, input: 'nition, remote photoplethys', layout_label: 'plain text' }
    ]
    expect(fixRequest(batch(items), PAGE1, FRONT).joined.size).toBe(0)
  })
  it('本机转发口：翻译服务收到连好的一段，BabelDOC 收到三截各自的译文', async () => {
    const seen: string[] = []
    const p = new TrProxy(async (c) => {
      seen.push(c.messages[c.messages.length - 1].content as string)
      return { text: '[{"id": 0, "output": "索引词—心理生理学、压力识别、远程光电容积描记"}, {"id": 3, "output": "1 引言"}]', prompt: 1, completion: 1 }
    })
    p.source = { text: PAGE1, front: FRONT }
    const url = await p.start()
    const r = await post(url, p.token, { model: 'pararead-2', messages: [{ role: 'user', content: batch(cut) }] })
    const out = JSON.parse(((await r.json()) as { choices: { message: { content: string } }[] }).choices[0].message.content) as { id: number; output: string }[]
    expect(out.map((o) => o.id)).toEqual([0, 1, 2, 3])
    expect(out.slice(0, 3).every((o) => o.output.trim())).toBe(true)
    expect(out.slice(0, 3).map((o) => o.output).join('')).toBe('索引词—心理生理学、压力识别、远程光电容积描记')
    expect(seen[0]).toContain('stress recognition, remote photoplethysmography')
    expect(seen[0]).not.toContain('"mography"')
    p.stop()
  })
})

const post = (url: string, token: string, body: unknown): Promise<Response> =>
  fetch(`${url}/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })

describe('本机转发口照这样改', () => {
  const items = [
    { id: 0, input: 'Rita Meziati Sabou', layout_label: 'fallback_line' },
    { id: 1, input: "<style id='1'>P</style>{v3}is a branch of psychology that links human psychological states with physiological responses.", layout_label: 'plain text' }
  ]
  it('翻译服务只收到改过的那段，BabelDOC 收到的译文里作者行是原文', async () => {
    const seen: string[] = []
    const p = new TrProxy(async (c) => {
      seen.push(c.messages[c.messages.length - 1].content as string)
      return { text: '[{"id": 1, "output": "心理生理学是心理学的一个分支。"}]', prompt: 1, completion: 1 }
    })
    p.source = { text: PAGE1, front: FRONT }
    const url = await p.start()
    const r = await post(url, p.token, { model: 'pararead-2', messages: [{ role: 'user', content: batch(items) }] })
    const j = (await r.json()) as { choices: { message: { content: string } }[] }
    expect(JSON.parse(j.choices[0].message.content)).toEqual([
      { id: 0, output: 'Rita Meziati Sabou' },
      { id: 1, output: '心理生理学是心理学的一个分支。' }
    ])
    expect(seen).toHaveLength(1)
    expect(seen[0]).not.toContain('Rita Meziati Sabou')
    expect(seen[0]).toContain('Psychophysiology is a branch')
    // 只有作者行的请求不送去翻
    const r2 = await post(url, p.token, { messages: [{ role: 'user', content: batch(items.slice(0, 1)) }] })
    expect(JSON.parse(((await r2.json()) as { choices: { message: { content: string } }[] }).choices[0].message.content)).toEqual([{ id: 0, output: 'Rita Meziati Sabou' }])
    expect(seen).toHaveLength(1)
    p.stop()
  })
})

describe('回来的不是译文（模型自己的话、整段英文）', () => {
  const src = 'The remainder of this paper is organized as follows: Section 2 presents the data collection.'
  it('模型说了自己的话：认出来（真碰到过的那段）', () => {
    const reply = "> 物理上为项目获取地址\n\nWait, that's not right. Let me redo: the user's message is a translation request.\n\nTranslation:\n\n本文其余部分的组织如下"
    expect(notTranslation(src, reply, true)).toMatch(/not a translation/)
    expect(notTranslation(src, 'Here is the translation: 本文其余部分的组织如下：第 2 节介绍数据采集。', true)).toMatch(/not a translation/)
    expect(notTranslation(src, '本文其余部分的组织如下：第 2 节介绍数据采集。', true)).toBeNull()
  })
  it('原文里本来就有的说法不算（引文里的「Let me」）', () => {
    expect(notTranslation('He said "let me know" to the participants.', '他对参与者说「let me know」。', true)).toBeNull()
  })
  it('目标是中文却整段英文、又和原文不一样：算；原样回来的（参考文献、网址、作者行）不算；目标是英文的不查', () => {
    expect(notTranslation(src, 'The rest of this paper is organized as follows: Section 2 shows data collection.', true)).toMatch(/English/)
    expect(notTranslation('[3] A. Smith, "Stress and heart rate," IEEE Trans., 2019.', '[3] A. Smith, “Stress and heart rate,” IEEE Trans., 2019.', true)).toBeNull()
    expect(notTranslation('https://sites.google.com/view/ybenezeth/ubfc-phys', 'https://sites.google.com/view/ybenezeth/ubfc-phys', true)).toBeNull()
    expect(notTranslation(src, 'Der Rest dieses Artikels ist wie folgt gegliedert.', false)).toBeNull()
  })
  it('模型的档位标记漏进译文（「却<thinking_mode>auto</thinking_mode>」，task-c3zc8）：算；原文里本来就有的不算', () => {
    expect(notTranslation(src, '本文其余部分却<thinking_mode>auto</thinking_mode>的组织如下。', true)).toMatch(/model tag/)
    expect(badReply(batch([{ id: 3, input: src, layout_label: 'plain text' }]), '[{"id":3,"output":"负导数比例却<thinking_mode>auto</thinking_mode>GSR 信号"}]', true)).toMatch(/model tag/)
    expect(notTranslation('Set <thinking_mode>auto</thinking_mode> in the prompt.', '在提示词里设置 <thinking_mode>auto</thinking_mode>。', true)).toBeNull()
  })
  it('一批逐段看；单段整段看', () => {
    const content = batch([
      { id: 0, input: '2 DATASET PRESENTATION', layout_label: 'title' },
      { id: 1, input: src, layout_label: 'plain text' }
    ])
    expect(badReply(content, '[{"id":0,"output":"2 数据集介绍"},{"id":1,"output":"本文其余部分的组织如下。"}]', true)).toBeNull()
    expect(badReply(content, "[{\"id\":0,\"output\":\"2 数据集介绍\"},{\"id\":1,\"output\":\"Wait, that's not right. 本文其余部分的组织如下。\"}]", true)).toMatch(/not a translation/)
    expect(badReply(content, 'not json', true)).toBeNull()
    expect(badReply(single(src), "Sure, here's the translation: 本文其余部分", true)).toMatch(/not a translation/)
  })
})

describe('本机转发口：回来的不是译文就再试一次，还不对这段失败（BabelDOC 留原文）', () => {
  const src = 'The remainder of this paper is organized as follows: Section 2 presents the data collection.'
  it('第一次说了自己的话、第二次是译文：回译文', async () => {
    let n = 0
    const p = new TrProxy(async () => ({ text: ++n === 1 ? "Wait, that's not right. Let me redo." : '本文其余部分的组织如下。', prompt: 1, completion: 1 }), () => {}, { retry: { sleep: async () => {} } })
    p.targetLang = 'zh-CN'
    const url = await p.start()
    const r = await post(url, p.token, { messages: [{ role: 'user', content: single(src) }] })
    expect(r.status).toBe(200)
    expect(((await r.json()) as { choices: { message: { content: string } }[] }).choices[0].message.content).toBe('本文其余部分的组织如下。')
    expect([n, p.retries]).toEqual([2, 1])
    p.stop()
  })
  it('两次都不是译文：回 502、算失败，原因是「不是译文」（模型的话不交给 BabelDOC）', async () => {
    let n = 0
    const p = new TrProxy(async () => (n++, { text: 'The rest of the paper goes like this, as I understand it.', prompt: 1, completion: 1 }), () => {}, { retry: { sleep: async () => {} } })
    p.targetLang = 'zh-CN'
    const url = await p.start()
    const r = await post(url, p.token, { messages: [{ role: 'user', content: single(src) }] })
    expect(r.status).toBe(502)
    expect(n).toBe(2)
    expect([p.failed, p.lastKind]).toEqual([1, 'garbled'])
    p.stop()
  })
})
