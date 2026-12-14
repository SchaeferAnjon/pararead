// 假的 claude：照 2026-12-14 真跑量到的样子答（task-42rth）。一段对话的第一问（Claude Code 发出去的请求以它自己的 system 消息结尾）
// 答成 FAKE_FIRST 那份真录的流（模型没开好想的块、把乱码字和思考写成了正文）；不是第一问的（前面垫过一句、或者 --resume 接着上一段）
// 答成 FAKE_LATER 那份真录的流（先想、再答）。垫的那一句照 fake-prime.mjs 答 OK。
// stream-json 一行一条用户消息；不然话从标准输入一次给完（也是第一问）。读到的每一行用户消息原样记进 FAKE_STDIN（测试看先写了什么）。
import { appendFileSync, readFileSync } from 'node:fs'
import { answerPrime, isPrime } from './fake-prime.mjs'

const argv = process.argv.slice(2)
const flag = (n) => {
  const i = argv.indexOf(n)
  return i === -1 ? undefined : argv[i + 1]
}
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n')
// 每个进程的参数一行（测试看先起了哪几个：垫底的带 --session-id，分出去的带 --resume … --fork-session）
if (process.env.FAKE_ARGV) appendFileSync(process.env.FAKE_ARGV, JSON.stringify(argv) + '\n')
// 垫底失败（FAKE_BASE_FAIL）：带 --session-id 的起来就报错退出；底没了（FAKE_FORK_GONE）：分出去的报找不到会话
if (process.env.FAKE_BASE_FAIL && argv.includes('--session-id')) {
  process.stderr.write('API Error: 529 overloaded\n')
  process.exit(1)
}
if (process.env.FAKE_FORK_GONE && argv.includes('--fork-session')) {
  process.stderr.write(`No conversation found with session ID: ${flag('--resume')}\n`)
  process.exit(1)
}
const session = argv.includes('--fork-session') ? `fork-${process.pid}` : (flag('--resume') ?? flag('--session-id') ?? 's-first')
const replay = (file, uuid) => {
  for (const l of readFileSync(file, 'utf8').trim().split('\n')) {
    const m = JSON.parse(l)
    out({ ...m, session_id: session, ...(m.type === 'result' && uuid ? { user_message_uuids: [uuid] } : {}) })
  }
}
/** 这段对话里模型已经答过一轮（垫的那句也算）：再问就不是第一问 */
let answered = !!flag('--resume')
const ask = (uuid) => {
  replay(answered ? process.env.FAKE_LATER : process.env.FAKE_FIRST, uuid)
  answered = true
}

out({ type: 'system', subtype: 'init', session_id: session, tools: [] })
process.stdin.setEncoding('utf8')
let buf = ''
if (flag('--input-format') === 'stream-json') {
  process.stdin.on('data', (d) => {
    buf += d
    let nl
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      const m = JSON.parse(line)
      if (m.type !== 'user') continue
      if (process.env.FAKE_STDIN) appendFileSync(process.env.FAKE_STDIN, line + '\n')
      if (isPrime(m.message.content)) {
        answerPrime(out, session, m.uuid)
        answered = true
      } else ask(m.uuid)
    }
  })
  process.stdin.on('end', () => process.exit(0))
} else {
  process.stdin.on('data', (d) => (buf += d))
  process.stdin.on('end', () => {
    if (process.env.FAKE_STDIN) appendFileSync(process.env.FAKE_STDIN, JSON.stringify({ plain: buf }) + '\n')
    ask()
    process.exit(0)
  })
}
