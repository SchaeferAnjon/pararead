/**
 * Claude Code 一段新对话的第一问先垫一句（task-42rth）。起 claude -p 的三处共用：claude-proc.ts（画布笔记的 AI 对话、读 PDF、/ 命令，
 * ParaRead 的 AI 问答）、ParaRead 的 main/claudeCode.ts（解释、翻译、讲解……）、画布笔记的 mindmap/vision.ts（看图）。
 *
 * 为什么：Claude Code（2.1.333、2.1.340、2.1.346 都这样）发给模型的第一次请求里，在我们的用户消息后面另放一条 system 消息
 * （「# Environment」：工作目录、系统、模型名、今天的日期），模型紧接着这条 system 消息开口。Opus 5.5 这时常开不好想的块：
 * 先吐一个乱码字或一个内部标签（「件」「服务」「<reasoning_effort>5</reasoning_effort>」「<accept_tool_calls>false</accept_tool_calls>」），
 * 再把自己的思考当正文写出来（「Note: Reply in Chinese.」「Selected text … doesn't appear in the paragraph shown. Need to say so…」），
 * 有时写完思考就结束、一个回答字都没有，有时被安全分类器当成泄露思考拒掉。2026-12-14 真跑：ParaRead「解释」、右栏问答 Opus 约 4 成这样，
 * Sonnet 5.5 18 次 0 次。本机转发口把那条 system 挪进顶层 system 再发（模型接着用户的话开口）12 次 0 次；
 * 先垫一句、真正的一问放到第二轮（第二轮的请求以用户消息结尾，Claude Code 不再加那条 system）12 次 0 次。
 * 加一句提示词（「只写回答、不写内部标签」，16 次还漏 3 次）、关掉 thinking display updates（16 次漏 6 次）都不管用；
 * Claude Code 没有参数、环境变量能把那条 system 挪走，所以在我们这边垫一句。
 *
 * 怎么垫：进程用 --input-format stream-json 起，先写 CLAUDE_PRIME 这一句；它答完（result）再写真正的那一问。
 * 垫的这一轮的所有行（字、想的块、result）调用方都不管。多花一次很短的请求（系统提示词在 Claude Code 的缓存里，第二轮读缓存）。
 * 接着上一段会话（--resume）的不垫：那时最后一条是用户的话。
 *
 * 只给会漏的模型垫（claudeNeedsPrime）：同一天量到 Sonnet 5.5 18 次 0 次、翻译 12 次 0 次，垫了只是白多一次请求（解释慢约 3 秒）。
 *
 * 不每问都多等一轮（用户嫌慢，task-42rth 第三轮）：垫过的那段会话存盘当「底」（ClaudeBases），以后每一问 --resume <底> --fork-session
 * 从它分出去，请求是「垫的那句、Claude Code 那条 system、OK、真正的一问」，以用户的话结尾，一次请求就答。同一个底能分很多次
 * （分出去的不写回底），所以一个模型、一份系统提示词、一个工作目录每天只垫一次；调用方还能在用户真问之前先垫好（ParaRead 一选中字就垫）。
 * 底里 Claude Code 写着垫那天的日期，换一天另垫。分不出去（底的会话文件没了）时丢掉这个底、当场垫一句。
 */
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'

/**
 * 这个模型要不要垫（--model 给的那个名字）：
 * - 名字里带 opus 的垫：别名 opus、opus[1m]、opusplan，完整 ID claude-opus-5-5，云上的 anthropic.claude-opus-…、us.anthropic.claude-opus-…；
 * - 没写名字（空）或写 default 的也垫：Claude Code 这时用账户的默认模型，会员账户默认是 Opus，看不出不是就当是；
 * - 别的不垫：sonnet、haiku（别名和完整 ID），以及没量过的（fable 等），量到漏了再加进来。
 * 三处起 claude 时都传了 --model（画布笔记没选时是 CLAUDE_MODEL，即 claude-opus-5-5），所以「没写名字」只在调用方传空时出现。
 */
export function claudeNeedsPrime(model: string | null | undefined): boolean {
  const m = (model ?? '').trim().toLowerCase()
  return !m || m === 'default' || m.includes('opus')
}

/** 垫的那一句：只让它回个 OK，下一条才是要做的事 */
export const CLAUDE_PRIME = 'Reply with only: OK. The actual request comes in the next message.'

/** 垫的那一句写成 stream-json 的一行 */
export const claudePrimeLine = (): string => JSON.stringify({ type: 'user', message: { role: 'user', content: CLAUDE_PRIME }, parent_tool_use_id: null }) + '\n'

/**
 * 垫一句：马上写进 write，返回一个过滤器。调用方读到的每一行先给它：垫的那一轮的行它返回 true（调用方不管这一行）；
 * 垫的那一轮答完（result）时调 then() 写真正的那一问，这一行也返回 true；垫的这一轮出错了（没登录、额度用完）这一行返回 false，
 * 调用方照这一问出错报（真正的那一问照样写进去，答成了以它为准）。之后的行一律返回 false。
 * 给了 model 且它不用垫（claudeNeedsPrime）：不写垫的那句，马上调 then()，过滤器一律返回 false
 */
export function claudePrime(write: (line: string) => void, then: () => void, model?: string | null): (m: { type?: string; subtype?: string; is_error?: boolean }) => boolean {
  if (model !== undefined && !claudeNeedsPrime(model)) {
    then()
    return () => false
  }
  let pending = true
  write(claudePrimeLine())
  return (m) => {
    if (!pending) return false
    if (m.type !== 'result') return true
    pending = false
    then()
    return m.subtype === 'success' && !m.is_error
  }
}

/** 本地日期（底里 Claude Code 写着垫那天的日期：换一天另垫） */
const today = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

/**
 * 垫好的底会话（见文件头）。key 由调用方给：模型、系统提示词、工具这些参数、工作目录（会话文件按工作目录存）；这里再加上今天的日期。
 * 同一个 key 同时只垫一次；垫不成记下、给 null（调用方当场垫一句），下一问再试
 */
export class ClaudeBases {
  private ids = new Map<string, Promise<string | null>>()

  static key(parts: readonly string[]): string {
    return createHash('sha256').update(JSON.stringify([...parts, today()])).digest('hex').slice(0, 24)
  }

  /** 有就给；没有就用 make 垫一个（在垫的等它）；垫不成给 null */
  get(key: string, make: () => Promise<string>): Promise<string | null> {
    let p = this.ids.get(key)
    if (!p) {
      p = make().catch(() => null)
      this.ids.set(key, p)
      void p.then((id) => {
        if (!id && this.ids.get(key) === p) this.ids.delete(key)
      })
    }
    return p
  }

  /** 这个底用不了了（分不出去）：丢掉，下一问重垫 */
  drop(key: string): void {
    this.ids.delete(key)
  }
}

/** 分不出去的那种出错：底的会话文件没了（清过 ~/.claude、换了工作目录） */
export const baseGone = (s: string): boolean => /No conversation found|conversation .*not found|session .*not found/i.test(s)

/**
 * 垫一个底：照调用方问的那一问的参数起一次 claude（不带 --resume、--no-session-persistence，带 --session-id，标准输入 stream-json），
 * 写垫的那一句，等它答完（result 成功）就关标准输入，给会话号。出错、超时报错（调用方当场垫一句）
 */
export function primeBase(exe: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs = 90_000): Promise<string> {
  const id = randomUUID()
  const drop = new Set(['--no-session-persistence'])
  const argv = args.filter((a) => !drop.has(a))
  if (!argv.includes('--input-format')) argv.push('--input-format', 'stream-json')
  argv.push('--session-id', id)
  return new Promise((resolve, reject) => {
    const child = spawn(exe, argv, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let buf = ''
    let ok = false
    let why = ''
    const timer = setTimeout(() => (why = 'timeout', child.kill('SIGTERM')), timeoutMs)
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      buf += d
      let nl: number
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        let m: { type?: string; subtype?: string; is_error?: boolean; result?: string }
        try {
          m = JSON.parse(line)
        } catch {
          continue
        }
        if (m.type !== 'result') continue
        ok = m.subtype === 'success' && !m.is_error
        if (!ok) why = m.result || m.subtype || 'error'
        child.stdin.end()
      }
    })
    child.stderr.setEncoding('utf8').on('data', (d: string) => (why = (why + d).slice(-300)))
    child.stdin.on('error', () => undefined)
    child.on('error', (e) => (clearTimeout(timer), reject(e)))
    child.on('close', () => {
      clearTimeout(timer)
      if (ok) resolve(id)
      else reject(new Error(`claude prime failed: ${why.trim() || 'no result'}`))
    })
    child.stdin.write(claudePrimeLine())
  })
}
