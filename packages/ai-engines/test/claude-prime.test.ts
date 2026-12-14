// Claude Code 一段新对话的第一问先垫一句（claude-prime.ts，task-42rth）。
// 假的 claude（fixtures/fake-claude-firstturn.mjs）照 2026-12-14 真跑量到的样子答：第一问答成真录的漏了的流，垫过一句以后答成真录的干净的流。
// 三份漏了的流（2.1.346 + Opus 5.5，去掉了会话号、路径、账户）：
//   claude-firstturn-note：ParaRead「解释」整个回答只有「件 Note: Reply in Chinese.」（用户报的那一种）；
//   claude-firstturn-garbage：「解释」整个回答只有「服务」两个字；
//   claude-firstturn-tag：右栏问答开头「<accept_tool_calls>false</accept_tool_calls>」再接正文。
// claude-primed：先垫一句、第二轮的「解释」，先想再答。
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { CLAUDE_MODEL, CLAUDE_PRIME, claudeEngine, claudeNeedsPrime, claudePrime, claudePrimeLine } from '../src'
// @ts-expect-error 测试用的 .mjs，没有类型
import { PRIME } from './fixtures/fake-prime.mjs'

const fx = (n: string) => join(__dirname, 'fixtures', n)
const fake = fx('fake-claude-firstturn.mjs')
const tmp = mkdtempSync(join(tmpdir(), 'cn-prime-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

/** 真录的干净那一轮最后给的字 */
const clean = (() => {
  const lines = readFileSync(fx('claude-primed-2.1.346.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { type: string; result?: string })
  return lines.find((l) => l.type === 'result')!.result!
})()

let n = 0
async function ask(first: string, o: { omni?: boolean; session?: string; keepSession?: boolean; images?: boolean; model?: string | null; system?: string; env?: Record<string, string> } = {}) {
  const stdin = join(tmp, `stdin-${++n}.jsonl`)
  const argvFile = join(tmp, `argv-${n}.jsonl`)
  for (const k of ['FAKE_BASE_FAIL', 'FAKE_FORK_GONE']) delete process.env[k]
  Object.assign(process.env, { FAKE_FIRST: fx(first), FAKE_LATER: fx('claude-primed-2.1.346.jsonl'), FAKE_STDIN: stdin, FAKE_ARGV: argvFile, ...(o.env ?? {}) })
  let streamed = ''
  const r = await claudeEngine(process.execPath, [fake]).run({
    prompt: '论文标题：A Toy Study of Affect Sensing with Wearables\n\n选中的内容：\nDEAP',
    system: o.system ?? '你在给一位计算机工程硕士讲论文。用简体中文解释他选中的那部分内容。',
    cwd: tmp,
    ...(o.model === null ? {} : { model: o.model ?? 'opus' }),
    effort: 'low',
    omni: !!o.omni,
    ...(o.session ? { session: o.session } : {}),
    ...(o.keepSession ? { keepSession: true } : {}),
    ...(o.images ? { images: [{ mime: 'image/png', data: 'iVBORw0KGgo=', path: join(tmp, 'a.png') }] } : {}),
    signal: AbortSignal.timeout(20_000),
    onText: (d) => (streamed += d),
  })
  const sent = existsSync(stdin) ? readFileSync(stdin, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { message?: { content: unknown }; plain?: string }) : []
  const procs = existsSync(argvFile) ? readFileSync(argvFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as string[]) : []
  for (const k of ['FAKE_BASE_FAIL', 'FAKE_FORK_GONE']) delete process.env[k]
  return { text: r.text, streamed, sent, procs }
}
const after = (a: string[], f: string) => a[a.indexOf(f) + 1]

describe('垫的那一句', () => {
  it('假的 claude 认的和软件写的是同一句', () => {
    expect(PRIME).toBe(CLAUDE_PRIME)
    expect(JSON.parse(claudePrimeLine())).toEqual({ type: 'user', message: { role: 'user', content: CLAUDE_PRIME }, parent_tool_use_id: null })
  })

  it('先写垫的那一句；它那一轮的行都吃掉，答完（result）写真正的那一问；之后的行照常给调用方', () => {
    const wrote: string[] = []
    let asked = 0
    const f = claudePrime((l) => wrote.push(l), () => asked++)
    expect(wrote).toEqual([claudePrimeLine()])
    expect(f({ type: 'system' })).toBe(true)
    expect(f({ type: 'stream_event' })).toBe(true)
    expect(asked).toBe(0)
    expect(f({ type: 'result', subtype: 'success', is_error: false })).toBe(true)
    expect(asked).toBe(1)
    expect(f({ type: 'stream_event' })).toBe(false)
    expect(f({ type: 'result', subtype: 'success' })).toBe(false)
    expect(asked).toBe(1)
  })

  it('垫的那一轮出错了（没登录、额度用完）：这一行交给调用方照出错报，真正的那一问照样写进去', () => {
    let asked = 0
    const f = claudePrime(() => undefined, () => asked++)
    expect(f({ type: 'result', subtype: 'success', is_error: true })).toBe(false)
    expect(asked).toBe(1)
    const g = claudePrime(() => undefined, () => asked++)
    expect(g({ type: 'result', subtype: 'error_during_execution' })).toBe(false)
  })
})

describe('只给会漏的模型垫（claudeNeedsPrime）', () => {
  it('Opus 的别名、完整 ID、云上的 ID 垫；没写名字、default 垫；Sonnet、Haiku 和没量过的不垫', () => {
    for (const m of ['opus', 'Opus', 'opus[1m]', 'opusplan', 'claude-opus-5-5', 'anthropic.claude-opus-5-5', 'us.anthropic.claude-opus-4-8', '', '  ', 'default', null, undefined])
      expect(claudeNeedsPrime(m), String(m)).toBe(true)
    for (const m of ['sonnet', 'sonnet[1m]', 'claude-sonnet-5-5', 'haiku', 'claude-haiku-5-5', 'claude-fable-5-2'])
      expect(claudeNeedsPrime(m), m).toBe(false)
    // 画布笔记没选模型时传的就是它
    expect(claudeNeedsPrime(CLAUDE_MODEL)).toBe(true)
  })

  it('给了不用垫的模型：不写垫的那句，马上写真正的那一问，过滤器什么都不吃', () => {
    const wrote: string[] = []
    let asked = 0
    const f = claudePrime((l) => wrote.push(l), () => asked++, 'sonnet')
    expect(wrote).toEqual([])
    expect(asked).toBe(1)
    expect(f({ type: 'result', subtype: 'success' })).toBe(false)
    // 给了要垫的、没给模型的照垫
    expect(wrote.length).toBe(0)
    claudePrime((l) => wrote.push(l), () => asked++, 'claude-opus-5-5')
    claudePrime((l) => wrote.push(l), () => asked++)
    expect(wrote).toEqual([claudePrimeLine(), claudePrimeLine()])
    expect(asked).toBe(1)
  })
})

describe('不垫的那条路（Sonnet、Haiku）：第一问就是真正的那一问', { timeout: 30_000 }, () => {
  for (const model of ['sonnet', 'claude-haiku-5-5']) {
    for (const omni of [false, true]) {
      it(`${model}，${omni ? '全能模式（常驻进程）' : '一问一答'}：标准输入里没有垫的那句，回答照常`, async () => {
        // 假的 claude 第一问答成干净的那份（Sonnet 量过不漏）
        const r = await ask('claude-primed-2.1.346.jsonl', { model, omni })
        expect(r.text).toBe(clean)
        expect(r.sent.some((m) => m.message?.content === CLAUDE_PRIME)).toBe(false)
        // 一问一答的不垫就照以前从标准输入一次给完，全能模式照旧 stream-json 一行
        if (omni) expect(r.sent.map((m) => m.message?.content)).toEqual([expect.stringContaining('选中的内容')])
        else expect(r.sent).toEqual([{ plain: expect.stringContaining('选中的内容') }])
      })
    }
  }

  it('没给模型（用 CLAUDE_MODEL，Opus）：照垫（从垫好的底分出去）', async () => {
    const r = await ask('claude-firstturn-note-2.1.346.jsonl', { model: null, system: '没给模型' })
    expect(r.text).toBe(clean)
    expect(r.sent[0]!.message!.content).toBe(CLAUDE_PRIME)
    expect(r.procs.at(-1)).toContain('--fork-session')
  })
})

describe('一段新对话（Opus）：从垫好的底分出去，一次请求就答（真录的流）', { timeout: 30_000 }, () => {
  for (const [first, what] of [
    ['claude-firstturn-note-2.1.346.jsonl', '「件 Note: Reply in Chinese.」'],
    ['claude-firstturn-garbage-2.1.346.jsonl', '「服务」'],
    ['claude-firstturn-tag-2.1.346.jsonl', '「<accept_tool_calls>false</accept_tool_calls>」'],
  ] as const) {
    for (const omni of [false, true]) {
      it(`${omni ? '全能模式（常驻进程）' : '一问一答'}：第一问会漏成${what}的，答出来是先想再答的那一份，边给的和存的一样`, async () => {
        const r = await ask(first, { omni, system: `底 ${first} ${omni}` })
        expect(r.text).toBe(clean)
        expect(r.streamed).toBe(clean)
        expect(r.text).not.toMatch(/Note: Reply|服务|accept_tool_calls/)
        // 先起一个进程垫底（--session-id，写垫的那句），这一问另起一个从它分出去（--resume 底 --fork-session），标准输入只有这一问
        expect(r.procs).toHaveLength(2)
        const base = after(r.procs[0]!, '--session-id')
        expect(base).toBeTruthy()
        expect(after(r.procs[1]!, '--resume')).toBe(base)
        expect(r.procs[1]).toContain('--fork-session')
        expect(r.sent.map((m) => m.message?.content ?? m.plain)).toEqual([CLAUDE_PRIME, expect.stringContaining('选中的内容')])
      })
    }
  }

  it('同一份系统提示词、同样的参数：底只垫一次，再开新对话直接分出去', async () => {
    const a = await ask('claude-firstturn-note-2.1.346.jsonl', { system: '只垫一次' })
    const b = await ask('claude-firstturn-note-2.1.346.jsonl', { system: '只垫一次' })
    expect(a.procs).toHaveLength(2)
    expect(b.procs).toHaveLength(1)
    expect(after(b.procs[0]!, '--resume')).toBe(after(a.procs[0]!, '--session-id'))
    expect(b.text).toBe(clean)
  })

  it('垫底失败（比如 API 忙）：这一问当场先垫一句，还是干净的', async () => {
    const r = await ask('claude-firstturn-note-2.1.346.jsonl', { system: '垫底失败', env: { FAKE_BASE_FAIL: '1' } })
    expect(r.text).toBe(clean)
    expect(r.procs.at(-1)).not.toContain('--fork-session')
    expect(r.sent.map((m) => m.message?.content)).toEqual([CLAUDE_PRIME, expect.stringContaining('选中的内容')])
  })

  it('底的会话文件没了（分出去报找不到会话）：丢掉这个底，这一问当场垫一句', async () => {
    await ask('claude-firstturn-note-2.1.346.jsonl', { system: '底没了' })
    const r = await ask('claude-firstturn-note-2.1.346.jsonl', { system: '底没了', env: { FAKE_FORK_GONE: '1' } })
    expect(r.text).toBe(clean)
    expect(r.procs[0]).toContain('--fork-session')
    expect(r.procs.at(-1)).not.toContain('--fork-session')
    // 再问一次：重垫一个新底
    const c = await ask('claude-firstturn-note-2.1.346.jsonl', { system: '底没了' })
    expect(c.procs[0]).toContain('--session-id')
  })

  it('带图的第一问也从底分出去（图跟着真正的那一问）', async () => {
    const r = await ask('claude-firstturn-note-2.1.346.jsonl', { images: true, system: '带图' })
    expect(r.text).toBe(clean)
    expect(r.sent[0]!.message!.content).toBe(CLAUDE_PRIME)
    expect(JSON.stringify(r.sent[1]!.message!.content)).toContain('image/png')
    expect(r.procs.at(-1)).toContain('--fork-session')
  })

  it('接着上一段会话（--resume）的不垫：最后一条已经是用户的话', async () => {
    const r = await ask('claude-firstturn-note-2.1.346.jsonl', { session: 's-old', keepSession: true })
    expect(r.text).toBe(clean)
    expect(r.sent.some((m) => m.message?.content === CLAUDE_PRIME)).toBe(false)
  })
})
