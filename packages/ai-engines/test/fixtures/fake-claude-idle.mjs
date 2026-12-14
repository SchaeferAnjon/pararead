// 假的 claude：测「没回应就停」（task-ldtae）。照 stream-json 的样子吐，怎么吐看话里的记号（或 FAKE_CLAUDE_MODE）：
// 〔不回〕起来以后只吐 init 就再也不吐；〔重试〕一直吐 system/api_retry（连不上 API 时命令行自己重试的样子）；
// 〔慢〕每 FAKE_SLOW_MS 吐一小段字，一共 6 段再答完；〔先想〕先空等 FAKE_THINK_MS 再答（比没回应的时限短）；
// 〔工具〕叫一个 Bash，FAKE_TOOL_MS 以后才回结果，再答；〔出错〕直接回一个出错的 result；别的：答「定下了五件事」那一段。
// 有 --input-format（stream-json，全能模式、带图）时一行一条用户消息，不然话从标准输入一次给完。
// 软件另外问的几样照真的回：--version、auth status、问有哪些模型（control_request initialize），MeetCaption 的端到端放在临时家目录里当本机 Claude Code 用。
import { answerPrime, isPrime } from './fake-prime.mjs'

const argv = process.argv.slice(2)
if (argv[0] === '--version') {
  process.stdout.write('2.1.346 (Claude Code)\n')
  process.exit(0)
}
if (argv[0] === 'auth') {
  process.stdout.write(JSON.stringify({ loggedIn: true }) + '\n')
  process.exit(0)
}
const stream = argv.includes('--input-format')
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const session = 's-idle'
/** 一问一段正文：第一次吐字时开一段，后面的接在同一段里 */
let opened = false
const text = (t) => {
  if (!opened) out({ type: 'stream_event', session_id: session, event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } })
  opened = true
  out({ type: 'stream_event', session_id: session, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } } })
}
const done = (uuid) => out({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: session, ...(uuid ? { user_message_uuids: [uuid] } : {}) })

export const DECIDED = '这场会定下了五件事：发布挪到 1 月 15 日；仪表盘用方案 B；Alice 负责数据迁移，12 月 20 日前；深色模式重做挪到二月；周会改到周四上午 10 点。'

async function answer(said, uuid) {
  opened = false
  const mode = process.env.FAKE_CLAUDE_MODE || /〔(不回|重试|慢|先想|工具|出错)〕/.exec(said)?.[1] || ''
  if (mode === '不回') return new Promise(() => setInterval(() => {}, 1 << 30))
  if (mode === '重试') {
    for (let i = 1; ; i++) {
      out({ type: 'system', subtype: 'api_retry', attempt: Math.min(i, 10), max_retries: 10, retry_delay_ms: 200, error_status: 529, error: 'overloaded_error', session_id: session })
      await sleep(200)
    }
  }
  if (mode === '出错') {
    out({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}', session_id: session })
    return
  }
  if (mode === '慢') {
    for (const part of DECIDED.match(/[\s\S]{1,12}/g).slice(0, 6)) {
      await sleep(Number(process.env.FAKE_SLOW_MS ?? 300))
      text(part)
    }
    return done(uuid)
  }
  if (mode === '先想') await sleep(Number(process.env.FAKE_THINK_MS ?? 500))
  if (mode === '工具') {
    out({ type: 'assistant', session_id: session, parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'sleep 1' } }] } })
    await sleep(Number(process.env.FAKE_TOOL_MS ?? 1500))
    out({ type: 'user', session_id: session, parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok', is_error: false }] } })
  }
  text(DECIDED)
  done(uuid)
}

out({ type: 'system', subtype: 'init', session_id: session, tools: [] })
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  if (!stream) return
  let nl
  while ((nl = buf.indexOf('\n')) !== -1) {
    const line = buf.slice(0, nl).trim()
    buf = buf.slice(nl + 1)
    if (!line) continue
    const m = JSON.parse(line)
    if (m.type === 'control_request' && m.request?.subtype === 'initialize')
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: [{ value: 'claude-opus-5-5', displayName: 'Opus 5.5', supportedEffortLevels: ['low', 'medium', 'high'] }], claude_code_version: '2.1.346' } } })
    if (m.type !== 'user') continue
    const c = m.message.content
    if (isPrime(c)) {
      answerPrime(out, session, m.uuid)
      continue
    }
    void answer(typeof c === 'string' ? c : c.map((b) => b.text ?? '').join(''), m.uuid)
  }
})
process.stdin.on('end', () => {
  if (!stream) void answer(buf).then(() => process.exit(0))
  else process.exit(0)
})
