// 回答中途断了以后 Claude Code 自己补一句「接着写」（task-615my）：ParaRead 不收这种拼起来的回答，停掉重问。
// 假的 claude 照 2.1.346 真跑录下来的样子吐 stream-json：第一次在正文写到一半断开、补一条 isSynthetic 的用户消息、接着写一轮
// （开头就是用户看到的那句「抱歉…续写」），result 只有后一轮；第二次起一问一答答完。
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { delimiter, dirname, join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CLAUDE_PRIME } from '@cn/ai-engines'
import { ccStream, ccWarm, findClaude } from '../src/main/claudeCode'
import type { ChatMsg } from '../src/main/glm'
import { explainMessages } from '../src/main/prompts'

const ev = (event: object) => JSON.stringify({ type: 'stream_event', event })
const text = (s: string) => ev({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: s } })
const think = (s: string) => ev({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: s } })
const result = (s: string) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: s })
const SORRY = '抱歉，这是一个处理过程中意外截断的回复的续写——我会直接把解释写完。\n\n'
const GOOD = '**一句话**：emotionally homogeneous 指情绪属性相同的一组视频。'

/** 中途断了、Claude Code 补了一句、模型接着写 */
const CUT = [
  JSON.stringify({ type: 'system', subtype: 'init' }),
  ev({ type: 'message_start' }),
  think('先想想'),
  text('**一句话**：在本文中，'),
  text('"emotionally homogeneous" 指把观看后引'),
  ev({ type: 'message_stop' }),
  JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Your response above was cut off mid-stream. Resume directly from where it stops — no apology, no recap. If none of it survived, answer the request from the start.' }] }, isSynthetic: true }),
  ev({ type: 'message_start' }),
  text(SORRY),
  text(GOOD),
  ev({ type: 'message_stop' }),
  result(SORRY + GOOD)
]
/** 一问一答答完 */
const CLEAN = [JSON.stringify({ type: 'system', subtype: 'init' }), think('想好了'), text('**一句话**：'), text('emotionally homogeneous 指情绪属性相同的一组视频。'), result(GOOD)]

/** 模型先漏出一小段档位标记、再想，想完就结束，一个正文字都没有（ParaRead 里真录到的样子，task-615my） */
const msg = ev({ type: 'message_start' })
const block = (type: string) => ev({ type: 'content_block_start', content_block: { type } })
const LEAK = [JSON.stringify({ type: 'system', subtype: 'init' }), msg, block('text'), text('ել'), text('<reasoning_effort>5</reasoning_effort>'), block('thinking'), think(''), ev({ type: 'message_stop' }), result('')]
/** 漏出来一小段、想、然后照常写了正文 */
const LEAK_THEN_GOOD = [JSON.stringify({ type: 'system', subtype: 'init' }), msg, block('text'), text('ad<thinking_mode> </thinking_mode>'), block('thinking'), think('想'), block('text'), text(GOOD), ev({ type: 'message_stop' }), result('ad<thinking_mode> </thinking_mode>' + GOOD)]

/** 垫的那一句的回答（真的是一段字 OK 和一个 result） */
const PRIME_ANSWER = [JSON.stringify({ type: 'system', subtype: 'init' }), ev({ type: 'message_start' }), ev({ type: 'content_block_start', content_block: { type: 'text' } }), text('OK'), ev({ type: 'message_stop' }), result('OK')].join('\n')

let bin: string
let runs: string
let oldPath: string | undefined

/** 第 n 次调用吐哪一份：plan 一行一份 */
function plan(...files: string[][]) {
  files.forEach((lines, i) => writeFileSync(join(bin, `run${i + 1}.jsonl`), lines.join('\n') + '\n'))
  writeFileSync(join(bin, 'count'), '0')
}

// 假的 claude 是一个 sh 脚本（POSIX），Windows 上起不了：整个文件在 Windows 上跳过（公开仓库的 Windows 工作流跑单元测试）
const POSIX = process.platform !== 'win32'
beforeAll(async () => {
  if (!POSIX) return
  bin = mkdtempSync(join(tmpdir(), 'pr-cc-cut-'))
  runs = join(bin, 'count')
  // prettier-ignore
  writeFileSync(join(bin, 'claude'), [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then echo "2.1.346 (Claude Code)"; exit 0; fi',
    // 垫底会话（--session-id，@cn/ai-engines 的 primeBase，task-42rth）：读垫的那句、答 OK，把会话号记进 bases，不占「第几次」
    `case " $* " in *" --session-id "*) IFS= read -r first; printf '%s' "$first" | grep -qF '${CLAUDE_PRIME}' || exit 9; for a in "$@"; do [ "$prev" = "--session-id" ] && echo "$a" >> "${bin}/bases"; prev="$a"; done; printf '%s\\n' '${PRIME_ANSWER}'; cat > /dev/null; exit 0;; esac`,
    `n=$(( $(cat "${runs}") + 1 )); echo $n > "${runs}"`,
    // 记下这一次的参数、系统提示词、标准输入（拼法的测试看）
    `printf '%s\\n' "$@" > "${bin}/argv$n"`,
    `cp "$3" "${bin}/system$n"`,
    // 第一行是垫的那一句（@cn/ai-engines 的 claude-prime.ts，task-42rth）：照真的答一个 OK，记下垫过；真正的那一问是后面的行
    'IFS= read -r first',
    `if printf '%s' "$first" | grep -qF '${CLAUDE_PRIME}'; then printf '%s\\n' '${PRIME_ANSWER}'; echo 1 > "${bin}/primed$n"; first=''; fi`,
    `{ [ -n "$first" ] && printf '%s\\n' "$first"; cat; } > "${bin}/stdin$n"`,
    // 从底分出去的（--resume … --fork-session）也不是第一问；给了 gone：底的会话文件没了，照真的报一次找不到
    `case " $* " in *" --resume "*) echo 1 > "${bin}/forked$n"; if [ -f "${bin}/gone" ]; then rm "${bin}/gone"; echo 'No conversation found with session ID: x' >&2; printf '%s\\n' '{"type":"result","subtype":"error_during_execution","is_error":true}'; exit 1; fi;; esac`,
    // 没垫过、给了 unprimed.jsonl：照真跑量到的样子，第一问答成漏了的那份
    `if [ ! -f "${bin}/primed$n" ] && [ ! -f "${bin}/forked$n" ] && [ -f "${bin}/unprimed.jsonl" ]; then cat "${bin}/unprimed.jsonl"; else cat "${bin}/run$n.jsonl"; fi`
  ].join('\n'))
  chmodSync(join(bin, 'claude'), 0o755)
  oldPath = process.env.PATH
  process.env.PATH = `${bin}${delimiter}${oldPath ?? ''}`
  expect((await findClaude(true))?.path).toBe(join(bin, 'claude'))
})
afterAll(async () => {
  if (!POSIX) return
  process.env.PATH = oldPath
  await findClaude(true)
})
beforeEach(() => {
  if (!POSIX) return
  writeFileSync(runs, '0')
  for (const f of readdirSync(bin)) if (/^(primed\d+|forked\d+|unprimed\.jsonl|bases|gone)$/.test(f)) rmSync(join(bin, f))
})

async function ask(messages: ChatMsg[] = [
  { role: 'system', content: '你在给一位计算机工程硕士讲论文。' },
  { role: 'user', content: '选中的内容：\nemotionally homogeneous' }
]) {
  const seen: string[] = []
  let shown = ''
  let thought = ''
  let restarts = 0
  const out = await ccStream(
    {
      dir: join(bin, 'work'),
      model: 'opus',
      messages,
      onReasoning: (r) => (thought += r),
      onRestart: () => {
        restarts++
        seen.push(shown)
        shown = thought = ''
      }
    },
    (d) => (shown += d)
  )
  return { out, shown, thought, restarts, seen, runs: Number(readFileSync(runs, 'utf8')) }
}

describe('本机 Claude Code：回答中途断了，Claude Code 自己补了一句「接着写」', () => {
  it.skipIf(!POSIX)('停掉那一次、界面上的字作废、原样重问一次：交出去的是重问那次的完整回答，没有「抱歉…续写」', async () => {
    plan(CUT, CLEAN)
    const r = await ask()
    expect(r.runs).toBe(2)
    expect(r.restarts).toBe(1)
    // 作废的是断开前给出去的半截
    expect(r.seen[0]).toBe('**一句话**：在本文中，"emotionally homogeneous" 指把观看后引')
    expect(r.out).toBe(GOOD)
    expect(r.shown).toBe(GOOD)
    expect(r.thought).toBe('想好了')
    expect(r.out + r.shown).not.toMatch(/抱歉|续写|截断/)
  })

  it.skipIf(!POSIX)('一次答完：只跑一个进程，不重问', async () => {
    plan(CLEAN)
    const r = await ask()
    expect(r).toMatchObject({ runs: 1, restarts: 0, out: GOOD, shown: GOOD })
  })

  it.skipIf(!POSIX)('重问又断了：报错，不把拼起来的回答交出去', async () => {
    plan(CUT, CUT)
    await expect(ask()).rejects.toThrow('回答两次中途断开，请重试')
    expect(Number(readFileSync(runs, 'utf8'))).toBe(2)
  })

  it.skipIf(!POSIX)('两次调用的系统提示词临时文件都删掉了', async () => {
    plan(CUT, CLEAN)
    await ask()
    expect(readdirSync(join(bin, 'work')).filter((f) => f.endsWith('.txt'))).toEqual([])
  })
})

describe('本机 Claude Code：模型先漏出一小段档位标记（「ել<reasoning_effort>5</reasoning_effort>」）', () => {
  it.skipIf(!POSIX)('后面照常写了正文：那一小段扔掉，界面上和交出去的都只有正文，只跑一次', async () => {
    plan(LEAK_THEN_GOOD)
    const r = await ask()
    expect(r).toMatchObject({ runs: 1, restarts: 0, out: GOOD, shown: GOOD })
  })

  it.skipIf(!POSIX)('想完就结束、一个正文字都没有：原样重问一次，交出去的是重问那次的回答', async () => {
    plan(LEAK, CLEAN)
    const r = await ask()
    expect(r).toMatchObject({ runs: 2, restarts: 1, out: GOOD, shown: GOOD })
  })

  it.skipIf(!POSIX)('两次都没有正文：报错，不交一个空回答', async () => {
    plan(LEAK, LEAK)
    await expect(ask()).rejects.toThrow('两次都没有给出回答，请重试')
  })
})

/** 翻译时正文中间漏了档位标记（2026-12-14 用户译页表格里印着「却<thinking_mode>auto</thinking_mode>」，task-c3zc8） */
const MID_OUT = '[{"id":3,"output":"负导数比例却GSR 信号"}]'
const MID = [JSON.stringify({ type: 'system', subtype: 'init' }), msg, block('thinking'), think('想'), block('text'), text('[{"id":3,"output":"负导数比例却<thinking_'), text('mode>auto</thinking_mode>GSR 信号"}]'), ev({ type: 'message_stop' }), result('')]

describe('本机 Claude Code：正文中间漏了档位标记', () => {
  it.skipIf(!POSIX)('解释这类（不 strict）：标记去掉，界面上和交出去的都没有它', async () => {
    plan(MID)
    const r = await ask()
    expect(r.out).toBe(MID_OUT)
    expect(r.shown).toBe(MID_OUT)
  })
  it.skipIf(!POSIX)('翻译这类（strict）：不收，报 garbled（trProxy 按它重试）', async () => {
    plan(MID)
    const e = await ccStream({ dir: join(bin, 'work'), model: 'haiku', messages: [{ role: 'user', content: 'x' }], strict: true }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(Error)
    expect((e as { kind?: string }).kind).toBe('garbled')
  })
})

describe('划词解释交给本机 Claude Code 的拼法（task-615my 排查过的几条路，锁住）', () => {
  const read = (f: string) => readFileSync(join(bin, f), 'utf8')
  const msgs = explainMessages({
    title: 'ASCERTAIN: Emotion and Personality Recognition using Commercial Sensors',
    paragraph: 'Experimental results cumulatively confirm that personality differences are better revealed while comparing user responses to emotionally homogeneous videos.',
    text: 'emotionally homogeneous',
    lang: '简体中文'
  })

  it.skipIf(!POSIX)('每次一个新进程、不存会话、不接着哪个会话：上一问断在半截的回答带不进来', async () => {
    plan(CUT, CLEAN)
    await ask(msgs)
    for (const n of [1, 2]) {
      const argv = read(`argv${n}`).trim().split('\n')
      expect(argv).toContain('--no-session-persistence')
      expect(argv.some((a) => /^--(continue|session-id)$/.test(a))).toBe(false)
      // Opus 从垫好的底分出去（task-42rth）：接的只能是那个底（里面只有垫的那句和 OK），两次是同一个底
      expect(argv[argv.indexOf('--resume') + 1]).toBe(read('argv1').trim().split('\n')[read('argv1').trim().split('\n').indexOf('--resume') + 1])
      expect(argv).toContain('--fork-session')
      expect(argv[argv.indexOf('--tools') + 1]).toBe('')
    }
  })

  it.skipIf(!POSIX)('从垫好的底分出去，这一问的标准输入只有一条用户消息，没有助手的话垫在前面；重问那次和第一次一字不差', async () => {
    plan(CUT, CLEAN)
    await ask(msgs)
    // 两次都从底分出去（不再当场垫一句），垫的那句不在这一问的标准输入里
    expect(existsSync(join(bin, 'forked1')) && existsSync(join(bin, 'forked2'))).toBe(true)
    expect(existsSync(join(bin, 'primed1')) || existsSync(join(bin, 'primed2'))).toBe(false)
    const first = read('stdin1').trim().split('\n')
    expect(first).toHaveLength(1)
    const m = JSON.parse(first[0])
    expect(m).toMatchObject({ type: 'user', message: { role: 'user' } })
    expect(m.message.content).toEqual([{ type: 'text', text: msgs[1].content }])
    expect(read('stdin2')).toBe(read('stdin1'))
    expect(read('system2')).toBe(read('system1'))
  })

  it.skipIf(!POSIX)('划词解释的提示词里没有截断、续写一类的字（只给选中的那段和所在段落，不带全文）', async () => {
    plan(CLEAN)
    await ask(msgs)
    const all = read('system1') + read('stdin1')
    expect(all).toContain('emotionally homogeneous')
    expect(all).not.toMatch(/截断|续写|前一部分|全文到这里|cut off|truncat/i)
  })
})

// 2026-12-14 真跑（task-42rth）：Claude Code 第一问的请求以它自己的 system 消息结尾，Opus 接着它开口时常开不好想的块，
// 整个回答只有「件 Note: Reply in Chinese.」一类（@cn/ai-engines test/fixtures/claude-firstturn-note-2.1.346.jsonl 是那次原样的流）。
// 假的 claude 照这个样子：没垫过一句就答成那份，垫过就照 plan 答
describe('本机 Claude Code：Opus 从垫好的底分出去（task-42rth）', () => {
  const NOTE = readFileSync(join(dirname(createRequire(import.meta.url).resolve('@cn/ai-engines')), '../test/fixtures/claude-firstturn-note-2.1.346.jsonl'), 'utf8')
  const bases = () => (existsSync(join(bin, 'bases')) ? readFileSync(join(bin, 'bases'), 'utf8').trim().split('\n') : [])
  const sys = (s: string): ChatMsg[] => [
    { role: 'system', content: s },
    { role: 'user', content: '选中的内容：\nemotionally homogeneous' }
  ]
  it.skipIf(!POSIX)('分出去答，交出去的、界面上的都是正经的回答，没有「件 Note: Reply in Chinese.」，垫的那句的「OK」也不露出来', async () => {
    writeFileSync(join(bin, 'unprimed.jsonl'), NOTE)
    plan(CLEAN)
    const r = await ask(sys('分出去答'))
    expect(r).toMatchObject({ runs: 1, restarts: 0, out: GOOD, shown: GOOD })
    expect(r.out + r.shown).not.toMatch(/Note: Reply|^OK/)
    expect(existsSync(join(bin, 'forked1'))).toBe(true)
  })
  it.skipIf(!POSIX)('同一份系统提示词只垫一次底：连问三次，底一个，三次都从它分出去，一次请求就答', async () => {
    plan(CLEAN, CLEAN, CLEAN)
    for (let i = 0; i < 3; i++) expect((await ask(sys('连问三次'))).out).toBe(GOOD)
    expect(bases()).toHaveLength(1)
    for (const n of [1, 2, 3]) expect(readFileSync(join(bin, `argv${n}`), 'utf8')).toContain(`--resume\n${bases()[0]}\n--fork-session`)
  })
  it.skipIf(!POSIX)('先垫好（ccWarm，划词工具条一出来就调）：再垫不重垫；真问时直接分出去', async () => {
    plan(CLEAN)
    const o = { dir: join(bin, 'work'), model: 'opus', messages: sys('先垫好') }
    await ccWarm(o)
    await ccWarm(o)
    expect(bases()).toHaveLength(1)
    expect(Number(readFileSync(runs, 'utf8'))).toBe(0)
    expect((await ask(sys('先垫好'))).out).toBe(GOOD)
    expect(bases()).toHaveLength(1)
    expect(readFileSync(join(bin, 'argv1'), 'utf8')).toContain(`--resume\n${bases()[0]}`)
  })
  it.skipIf(!POSIX)('Sonnet 先垫好也不垫', async () => {
    await ccWarm({ dir: join(bin, 'work'), model: 'sonnet', messages: sys('Sonnet 不垫') })
    expect(bases()).toHaveLength(0)
  })
  it.skipIf(!POSIX)('底的会话文件没了（分出去报找不到）：丢掉它，重垫一个再问，交出去的是正经回答', async () => {
    plan(CLEAN, CLEAN)
    await ask(sys('底没了'))
    writeFileSync(join(bin, 'gone'), '')
    writeFileSync(runs, '0')
    const r = await ask(sys('底没了'))
    expect(r.out).toBe(GOOD)
    expect(bases()).toHaveLength(2)
  })
  it.skipIf(!POSIX)('翻译这类（noPrime）：不垫底、不当场垫，第一行就是这一问', async () => {
    plan(CLEAN)
    const out = await ccStream({ dir: join(bin, 'work'), model: 'opus', messages: sys('翻译不垫'), noPrime: true })
    expect(out).toBe(GOOD)
    expect(bases()).toHaveLength(0)
    expect(existsSync(join(bin, 'forked1')) || existsSync(join(bin, 'primed1'))).toBe(false)
  })
  it.skipIf(!POSIX)('Sonnet、Haiku 不垫（claudeNeedsPrime：量过不漏）：标准输入第一行就是这一问', async () => {
    plan(CLEAN, CLEAN)
    const msgs: ChatMsg[] = [{ role: 'user', content: '选中的内容：\nemotionally homogeneous' }]
    for (const [n, model] of [[1, 'sonnet'], [2, 'haiku']] as const) {
      const out = await ccStream({ dir: join(bin, 'work'), model, messages: msgs })
      expect(out).toBe(GOOD)
      expect(existsSync(join(bin, `primed${n}`))).toBe(false)
      expect(JSON.parse(readFileSync(join(bin, `stdin${n}`), 'utf8').trim()).message.content).toEqual([{ type: 'text', text: msgs[0].content }])
    }
  })
})
