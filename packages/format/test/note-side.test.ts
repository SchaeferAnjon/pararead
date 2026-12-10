// 笔记里记下的 AI 回答，右栏 AI 对话的旁支挂在它下面就地展开（task-63npl，存法 1「原文加链接」，格式说明 sidechat-spec.md）：
// `> [!side]` 块挂在 `> [!ai]` 回答块下面，回答最后一行链回对话里旁支那条回答；读回来对得上，打开再保存一字不变，旧写法照旧。
import { describe, expect, it } from 'vitest'
import { type NoteAsk, askUnits, chatLink, docAiBlocks, EN_CALLOUT_WORDS, hasAsk, removeAsk, setCalloutWords, sideBlockMd, sideRefs, sideUnderAsk, ZH_CALLOUT_WORDS } from '../src'

const NOTE = '项目/机器学习/12 数据泄露.md'
const KEY = `file:${NOTE}`

const DOC = [
  '# 12 数据泄露',
  '',
  '### fit 是什么',
  '',
  `> [!ai] AI 回答 · Claude Code · Opus 5.5 · [回到 AI 对话](${chatLink(KEY, 12)})`,
  '> fit 在 **scikit-learn** 里的意思是「从数据里学东西」。训练模型是 fit，但预处理里也有 fit：',
  '>',
  '> - 标准化时算平均值和标准差，这是 fit；',
  '',
  '我的理解：先切开，再 fit。',
  '',
].join('\n')

const side = (msg: number, q: string, a: string, o: Partial<NonNullable<NoteAsk['side']>> = {}): NoteAsk => ({ key: KEY, msg, q, a, by: 'Claude Code · Opus 5.5', side: { quote: 'scikit-learn', parent: 'fit 是什么', of: 12, ...o } })

describe('右栏的旁支记进笔记：挂在 AI 回答块下面', () => {
  it('第一轮写成 [!side]，带那一句（原文里找得到的那几个字）、回答、最后一行链回对话；自己写的字不动', () => {
    const out = sideUnderAsk(DOC, NOTE, side(14, '这个库是干嘛的', 'scikit-learn 是工具包。\n\n- 现成的模型'))!
    expect(out).toBe(
      DOC.replace(
        '\n\n我的理解',
        [
          '',
          '',
          '> [!side] 这个库是干嘛的',
          '> > scikit-learn',
          '>',
          '> scikit-learn 是工具包。',
          '>',
          '> - 现成的模型',
          '>',
          `> —— [回到 AI 对话](${chatLink(KEY, 14)})`,
          '',
          '我的理解',
        ].join('\n'),
      ),
    )
    // 读回来：一条旁支、一轮，链接不算回答
    const [b] = docAiBlocks(out)
    expect(b!.sides).toHaveLength(1)
    expect(b!.sides[0]!.quote).toBe('scikit-learn')
    expect(b!.sides[0]!.turns).toEqual([{ q: '这个库是干嘛的', a: 'scikit-learn 是工具包。\n\n- 现成的模型', ref: { key: KEY, msg: 14 } }])
    // 主对话那一问照旧认得出，AI 块范围不变
    expect(askUnits(out, NOTE).map((u) => u.ask.msg)).toEqual([12])
    expect(askUnits(out, NOTE)[0]!.ask.a).toBe(askUnits(DOC, NOTE)[0]!.ask.a)
  })

  it('接着问的一轮按链接认出同一条，接在它后面、不带那一句；同一句再开一条写在最后、带那一句', () => {
    let md = sideUnderAsk(DOC, NOTE, side(14, '这个库是干嘛的', '工具包。'))!
    md = sideUnderAsk(md, NOTE, side(30, 'sklearn 和 pandas 什么关系', '一个建模一个读表。'))!
    md = sideUnderAsk(md, NOTE, side(16, '它能跑深度学习吗', '不太行。', { prev: [14], first: '这个库是干嘛的' }))!
    const [b] = docAiBlocks(md)
    expect(b!.sides.map((s) => s.turns.map((t) => [t.q, t.ref?.msg]))).toEqual([
      [
        ['这个库是干嘛的', 14],
        ['它能跑深度学习吗', 16],
      ],
      [['sklearn 和 pandas 什么关系', 30]],
    ])
    expect(md.indexOf('它能跑深度学习吗')).toBeLessThan(md.indexOf('sklearn 和 pandas'))
    // 接着问的那块不带「> > 那一句」
    expect(md).toContain('> [!side] 它能跑深度学习吗\n>\n> 不太行。')
    expect(md.endsWith('\n\n我的理解：先切开，再 fit。\n')).toBe(true)
  })

  it('笔记里改过问的话、那一句，接着问照样按链接接在同一条后面', () => {
    let md = sideUnderAsk(DOC, NOTE, side(14, '这个库是干嘛的', '工具包。'))!
    md = md.replace('> [!side] 这个库是干嘛的', '> [!side] 这个库干嘛用（我改过）')
    md = sideUnderAsk(md, NOTE, side(16, '它能跑深度学习吗', '不太行。', { prev: [14], first: '这个库是干嘛的' }))!
    expect(docAiBlocks(md)[0]!.sides.map((s) => s.turns.length)).toEqual([2])
  })

  it('同一轮记过一次：原样返回（补进去、重记都不重复）', () => {
    const once = sideUnderAsk(DOC, NOTE, side(14, '这个库是干嘛的', '工具包。'))!
    expect(sideUnderAsk(once, NOTE, side(14, '这个库是干嘛的', '工具包。'))).toBe(once)
  })

  it('被问那一问没记进这篇：null（调用的照旧写成「#### 旁支」一节）', () => {
    expect(sideUnderAsk(DOC, NOTE, side(14, '这个库是干嘛的', '工具包。', { of: 99 }))).toBeNull()
    expect(sideUnderAsk(DOC, NOTE, { ...side(14, 'q', 'a'), key: 'file:别的.md' })).toBeNull()
    expect(sideUnderAsk(DOC, NOTE, { key: KEY, msg: 13, q: 'q', a: 'a' })).toBeNull()
  })

  it('「插进文档」插进来、没有小标题的那块 AI 回答，旁支照样挂在它下面', () => {
    const bare = DOC.replace('### fit 是什么\n\n', '')
    const out = sideUnderAsk(bare, NOTE, side(14, '这个库是干嘛的', '工具包。'))!
    expect(docAiBlocks(out)[0]!.sides[0]!.turns[0]!.ref).toEqual({ key: KEY, msg: 14 })
  })

  it('「已记进」认得出旁支那几轮：hasAsk 认主对话的，sideRefs 认旁支的', () => {
    const md = sideUnderAsk(DOC, NOTE, side(14, '这个库是干嘛的', '工具包。'))!
    expect(hasAsk(md, KEY, 12)).toBe(true)
    expect(sideRefs(md)).toEqual([{ key: KEY, msg: 14 }])
    expect(sideRefs(DOC)).toEqual([])
  })

  it('撤回主对话那一问：挂在下面的旁支一起拿掉，后面自己写的字留着', () => {
    let md = sideUnderAsk(DOC, NOTE, side(14, '这个库是干嘛的', '工具包。'))!
    md = sideUnderAsk(md, NOTE, side(16, '接着问', '接着答。', { prev: [14] }))!
    expect(removeAsk(md, KEY, 12)).toBe('# 12 数据泄露\n\n我的理解：先切开，再 fit。\n')
  })

  it('英文库写 Back to AI chat；两种都认', () => {
    setCalloutWords(EN_CALLOUT_WORDS)
    try {
      const md = sideUnderAsk(DOC, NOTE, side(14, 'What is it', 'A toolkit.'))!
      expect(md).toContain(`> —— [Back to AI chat](${chatLink(KEY, 14)})`)
      expect(docAiBlocks(md)[0]!.sides[0]!.turns[0]).toEqual({ q: 'What is it', a: 'A toolkit.', ref: { key: KEY, msg: 14 } })
    } finally {
      setCalloutWords(ZH_CALLOUT_WORDS)
    }
  })
})

describe('读写往返、打开再保存不变、旧写法照旧', () => {
  it('读出来再写回去一字不差（带链接的、不带链接的）', () => {
    const withRef = sideBlockMd({ q: '这个库是干嘛的', a: '工具包。\n\n- 模型', ref: { key: KEY, msg: 14 } }, 'scikit-learn')
    const plain = sideBlockMd({ q: '那 K 呢？', a: 'K 是用来比的。' })
    const md = DOC.replace('\n\n我的理解', `\n\n${withRef}\n\n${plain}\n\n我的理解`)
    const [b] = docAiBlocks(md)
    const back = b!.sides.flatMap((s) => s.turns.map((t, i) => sideBlockMd(t, i === 0 ? s.quote : undefined)))
    expect(back.join('\n\n')).toBe(`${withRef}\n\n${plain}`)
    expect(b!.sides[0]!.turns.map((t) => t.ref ?? null)).toEqual([{ key: KEY, msg: 14 }, null])
  })

  it('回答里正文中间的链接、最后一段不只是链接的，都不当成链回对话那一行', () => {
    const md = DOC.replace('\n\n我的理解', `\n\n> [!side] 问\n> > scikit-learn\n>\n> 看 [这里](canvas-notes://chat?key=a&msg=1) 和别处\n>\n> —— [回到 AI 对话](canvas-notes://chat?key=a&msg=2) 还有字\n\n我的理解`)
    const t = docAiBlocks(md)[0]!.sides[0]!.turns[0]!
    expect(t.ref).toBeUndefined()
    expect(t.a).toContain('还有字')
  })

  it('以前写成「#### 旁支」一节的笔记：照旧认成一问，不当 [!side]，sideRefs 为空', () => {
    const old = [
      DOC.trimEnd(),
      '',
      '#### 旁支：这个库是干嘛的',
      '',
      '> scikit-learn',
      '> —— 在「fit 是什么」的回答里',
      '',
      `> [!ai] 旁支回答 · Claude Code · Opus 5.5 · [回到 AI 对话](${chatLink(KEY, 14)})`,
      '> 工具包。',
      '',
    ].join('\n')
    const units = askUnits(old, NOTE)
    expect(units.map((u) => [u.ask.msg, !!u.ask.side])).toEqual([
      [12, false],
      [14, true],
    ])
    expect(docAiBlocks(old).every((b) => b.sides.length === 0)).toBe(true)
    expect(sideRefs(old)).toEqual([])
  })
})
