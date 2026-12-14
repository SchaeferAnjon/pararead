// Claude Code 一问的正文怎么拼（claude-text.ts，task-615my）。两份录像是 2.1.346 + Opus 5.5 真跑原样录下的 stream-json
// （去掉了签名、路径、会话号）：claude-cut 是本机转发口把回答在正文第 8 段后掐断、Claude Code 补一句再答一轮；
// claude-leak 是 ParaRead「解释」时模型先写了一小段档位标记、再想、然后什么正文都没写就结束。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ClaudeText, type ClaudeTextLine, hasLeak, HOLD } from '../src/claude-text'

const lines = (name: string): ClaudeTextLine[] =>
  readFileSync(join(__dirname, 'fixtures', name), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as ClaudeTextLine)
const ev = (event: object): ClaudeTextLine => ({ type: 'stream_event', event })
const start = (type: string) => ev({ type: 'content_block_start', content_block: { type } })
const text = (t: string) => ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: t } })
const msg = ev({ type: 'message_start' })
const stop = ev({ type: 'message_stop' })
const cutLine: ClaudeTextLine = { type: 'user', isSynthetic: true }

function feed(ls: ClaudeTextLine[]) {
  const got: string[] = []
  const p = new ClaudeText((d) => got.push(d))
  for (const l of ls) p.line(l)
  return { p, streamed: got.join(''), final: p.final() }
}

describe('中途断了、Claude Code 补一轮（真录的）', () => {
  const r = feed(lines('claude-cut-2.1.346.jsonl'))

  it('补的那句「cut off mid-stream」不给出去', () => {
    expect(r.p.cuts).toBe(1)
    expect(r.streamed + r.final).not.toMatch(/cut off|Resume directly/)
  })

  it('边生成边给的：两轮照顺序接着，中间不加空行', () => {
    expect(r.streamed).toMatch(/^这里的 social contexts 指被试观看视频时的社交环境：一种是单人独自观看（individual setting），另一种是几这里的 social contexts 指观看视频时/)
  })

  it('接着写的那一轮从头又写了一遍：存下来的只有它，没有断在半截的那句', () => {
    expect(r.final.startsWith('这里的 social contexts 指观看视频时的社交环境')).toBe(true)
    expect(r.final).not.toContain('另一种是几这里')
    expect(r.final).not.toContain('individual setting')
  })
})

describe('中途断了：接着写的是从断的地方往下写', () => {
  it('两轮接起来就是完整的一段，存下来的也是', () => {
    const r = feed([msg, start('thinking'), start('text'), text('限定在情绪同质的视频内，'), text('相当于控制住刺激这个'), stop, cutLine, msg, start('text'), text('变量，剩下的差别更可能来自人格。'), stop])
    expect(r.final).toBe('限定在情绪同质的视频内，相当于控制住刺激这个变量，剩下的差别更可能来自人格。')
    expect(r.streamed).toBe(r.final)
  })
})

describe('漏出来的开头（真录的）', () => {
  it('先出的「ել<reasoning_effort>5</reasoning_effort>」后面跟着想的块：扔掉，一个字都不给；没有正文就是空的', () => {
    const r = feed(lines('claude-leak-2.1.346.jsonl'))
    expect(r.streamed).toBe('')
    expect(r.final).toBe('')
    expect(r.p.dropped).toBe(1)
  })

  it('扔掉开头那一小段以后后面的正文照常给', () => {
    const r = feed([msg, start('text'), text('ad<thinking_mode> </thinking_mode>'), start('thinking'), start('text'), text('**一句话**：'), text('social contexts 指两种观看情境。'), stop])
    expect(r.final).toBe('**一句话**：social contexts 指两种观看情境。')
    expect(r.streamed).toBe(r.final)
  })
})

// 想完以后正文开头漏出档位标记（2026-12-14 ParaRead「解释」真跑：Opus · 低，卡片开头是「<thinking_mode>disabled</thinking_mode>」；
// 看图解释开头多一个「：」）。stream-json 里先是想的块、再是正文的块，标记在正文开头，以前只扣「想之前」的那一小段，这种照样给出去
describe('想完以后正文开头漏出来的标记', () => {
  it('「<thinking_mode>disabled</thinking_mode>」去掉，后面的正文照常给，边给的和存的一样', () => {
    const r = feed([msg, start('thinking'), start('text'), text('<thinking_'), text('mode>disabled</thinking_mode>\n\n这段在论文里'), text('的作用是给出动机。'), stop])
    expect(r.final).toBe('这段在论文里的作用是给出动机。')
    expect(r.streamed).toBe(r.final)
  })
  it('前面带一两个乱码字的、「<reasoning_effort>」也去掉', () => {
    const r = feed([msg, start('thinking'), start('text'), text('ad<reasoning_effort>5</reasoning_effort>'), text('**一句话**：好。'), stop])
    expect(r.final).toBe('**一句话**：好。')
  })
  it('开头孤零零的「：」去掉', () => {
    const r = feed([msg, start('thinking'), start('text'), text('：'), text('**结论：** 这张截图是摘要的开头。'), stop])
    expect(r.final).toBe('**结论：** 这张截图是摘要的开头。')
    expect(r.streamed).toBe(r.final)
  })
  it('只有标记、没有正文：一个字都不给', () => {
    const r = feed([msg, start('thinking'), start('text'), text('<thinking_mode>disabled</thinking_mode>'), stop])
    expect(r.final).toBe('')
  })
  it('想完以后先写一句英文的自言自语再空一行写中文回答（「Text only, explain abstract’s last sentences.」，同一天看图解释真跑）：那一句去掉', () => {
    const r = feed([msg, start('thinking'), start('text'), text('Text only, explain '), text("abstract's last sentences."), text('\n\n'), text('**结论：** 这段截图是摘要的结尾。'), stop])
    expect(r.final).toBe('**结论：** 这段截图是摘要的结尾。')
    expect(r.streamed).toBe(r.final)
  })
  it('整个回答只有一个「<br>」（同一天看图解释真跑，卡片空白、还被存进缓存）：当成没有回答，调用方照「没给出回答」重问', () => {
    expect(feed([msg, start('thinking'), start('text'), text('<br>'), stop]).final).toBe('')
    expect(feed([msg, start('thinking'), start('text'), text('<br>'), text('第一行'), stop]).final).toBe('<br>第一行')
  })
  it('英文回答的第一段不动（后面不是中文）', () => {
    const r = feed([msg, start('thinking'), start('text'), text('The model works well.'), text('\n\nIt uses two signals.'), stop])
    expect(r.final).toBe('The model works well.\n\nIt uses two signals.')
  })
  it('正经的开头不多等：中文字、加粗一到就给；开头就是别的尖括号（<b>）不动', () => {
    const got: string[] = []
    const p = new ClaudeText((d) => got.push(d))
    for (const l of [msg, start('thinking'), start('text'), text('**一句话**：'), text('好')]) p.line(l)
    expect(got.join('')).toBe('**一句话**：好')
    expect(feed([msg, start('thinking'), start('text'), text('<b>x</b> 是加粗'), stop]).final).toBe('<b>x</b> 是加粗')
  })
})

describe('夹在正文中间漏出来的标记（2026-12-14 ParaRead 译页表格里印着「却<thinking_mode>auto</thinking_mode>」，task-c3zc8）', () => {
  it('开头的乱码字是汉字也连它一起去掉', () => {
    const r = feed([msg, start('thinking'), start('text'), text('却<thinking_mode>auto</thinking_mode>'), text('皮肤电阻均值。'), stop])
    expect(r.final).toBe('皮肤电阻均值。')
    expect(r.streamed).toBe(r.final)
  })
  it('没想直接写的一批译文（JSON）开头漏的：去掉', () => {
    const r = feed([msg, start('text'), text('却<thinking_mode>auto</thinking_mode>[{"id":0,"output":"统计量"}]'), stop])
    expect(r.final).toBe('[{"id":0,"output":"统计量"}]')
  })
  it('正文中间的一对标记去掉、记一次；标记拆在几块字里送来也认得，边给的和存的一样', () => {
    const r = feed([msg, start('thinking'), start('text'), text('[{"id":3,"output":"负导数比例'), text('却<thin'), text('king_mode>au'), text('to</thinking_'), text('mode>GSR 信号"}]'), stop])
    expect(r.final).toBe('[{"id":3,"output":"负导数比例却GSR 信号"}]')
    expect(r.streamed).toBe(r.final)
    expect(r.p.leaks).toBe(1)
  })
  it('正文里别的尖括号不扣：a < b、<b>加粗</b>、写到末尾的「<」', () => {
    const r = feed([msg, start('thinking'), start('text'), text('当 a < b 时，'), text('<b>加粗</b> 和 <'), stop])
    expect(r.final).toBe('当 a < b 时，<b>加粗</b> 和 <')
    expect(r.p.leaks).toBe(0)
  })
  it('hasLeak 认得出', () => {
    expect(hasLeak('负导数比例却<thinking_mode>auto</thinking_mode>')).toBe(true)
    expect(hasLeak('<reasoning_effort>5</reasoning_effort>')).toBe(true)
    expect(hasLeak('<b>x</b> thinking')).toBe(false)
  })
})

describe('正常的回答不受影响', () => {
  it('先想再写：字一到就给', () => {
    const got: string[] = []
    const p = new ClaudeText((d) => got.push(d))
    for (const l of [msg, start('thinking'), start('text'), text('第一段')]) p.line(l)
    expect(got).toEqual(['第一段'])
  })

  it('没想直接写：先扣着，这一块完了、或者超过 HOLD 个字就给出去', () => {
    const got: string[] = []
    const p = new ClaudeText((d) => got.push(d))
    for (const l of [msg, start('text'), text('直接答')]) p.line(l)
    expect(got).toEqual([])
    p.line(text('x'.repeat(HOLD)))
    expect(got.join('')).toBe('直接答' + 'x'.repeat(HOLD))
    p.line(text('后面的'))
    expect(got.at(-1)).toBe('后面的')
    expect(p.final()).toBe('直接答' + 'x'.repeat(HOLD) + '后面的')
  })

  it('没想、短短一句就答完：答完时给出去', () => {
    const r = feed([msg, start('text'), text('好的。'), stop])
    expect(r.streamed).toBe('好的。')
    expect(r.final).toBe('好的。')
  })

  it('调完工具接着说的话另起一段（和以前一样），后面消息里的字不扣', () => {
    const r = feed([msg, start('thinking'), start('text'), text('我先看看。'), start('tool_use'), stop, msg, start('text'), text('看完了。'), stop])
    expect(r.final).toBe('我先看看。\n\n看完了。')
    expect(r.streamed).toBe(r.final)
  })
})
