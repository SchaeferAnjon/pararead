// 假的 claude 认出软件第一问前垫的那一句（src/claude-prime.ts 的 CLAUDE_PRIME，test/claude-prime.test.ts 核对两边一样，task-42rth）：
// 照真的答一个 OK（一段字、一个 result），不做别的（不调 MCP、不派子 Agent、不写参数之外的东西）。
export const PRIME = 'Reply with only: OK. The actual request comes in the next message.'

/** 一条 stream-json 用户消息的字是不是垫的那一句 */
export const isPrime = (content) => (typeof content === 'string' ? content : (content ?? []).map((b) => b.text ?? '').join('')) === PRIME

/** 答垫的那一句 */
export function answerPrime(out, session, uuid) {
  out({ type: 'stream_event', session_id: session, event: { type: 'message_start' } })
  out({ type: 'stream_event', session_id: session, event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } })
  out({ type: 'stream_event', session_id: session, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } } })
  out({ type: 'stream_event', session_id: session, event: { type: 'message_stop' } })
  out({ type: 'result', subtype: 'success', is_error: false, result: 'OK', session_id: session, ...(uuid ? { user_message_uuids: [uuid] } : {}) })
}

/**
 * 这个进程是不是从垫好的底分出去的（软件的 primeBase 用 --session-id <uuid> 垫底，问的时候 --resume <uuid> --fork-session）：
 * 假 claude 把它当成一段新对话（会话号照新的给、不算接着聊）
 */
export const fromBase = (argv) => {
  const i = argv.indexOf('--resume')
  return i >= 0 && argv.includes('--fork-session') && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/.test(argv[i + 1] ?? '')
}
