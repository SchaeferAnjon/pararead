/**
 * 本机的慢远程（task-9qvqk）：git http-backend 接在一个 http 服务上（和 GitHub 的 https 一样走 smart HTTP），
 * 端口让系统挑，只听 127.0.0.1，不连外网。能限上传速度、半路断网（不再收字节，连接还开着）、
 * 收完包以后一声不吭（远程处理时既不回进度也不发保活）。单元测试、复现脚本、端到端测试都用它。
 */
import { execFileSync, spawn } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface SlowRemote {
  /** 远程地址：http://127.0.0.1:<端口>/<名字>.git */
  url(name: string): string
  /** 上传限速（字节 / 秒） */
  rate: number
  /** 收到这么多字节以后断网：不再收，连接留着（0 = 不断） */
  stallAfter: number
  /** 断网 / 接上 */
  stalled: boolean
  /** 收完包以后这么久不往回发任何东西（远程不回）；0 = 照常 */
  muteMs: number
  /** 推送那次请求收了多少字节、花了多久 */
  log: { method: string; bytes: number; ms: number }[]
  /** 关掉（断开所有连接、杀掉 http-backend 那一串）；调几次都行 */
  close(): Promise<void>
}

/** root 是放裸仓库的文件夹（GIT_PROJECT_ROOT） */
export function startSlowRemote(root: string, o: { rate: number; stallAfter?: number }): Promise<SlowRemote> {
  const cgis = new Set<ReturnType<typeof spawn>>()
  let closing: Promise<void> | undefined
  const me: SlowRemote = {
    url: (name) => `http://127.0.0.1:${(srv.address() as AddressInfo).port}/${name}.git`,
    rate: o.rate,
    stallAfter: o.stallAfter ?? 0,
    stalled: false,
    muteMs: 0,
    log: [],
    close: () =>
      (closing ??= new Promise((res) => {
        // 连 http-backend 起的 receive-pack、index-pack 一起杀（单独一个进程组），不留在后台
        for (const c of cgis) if (c.pid) process.kill(-c.pid, 'SIGKILL')
        srv.closeAllConnections()
        srv.close(() => res())
      })),
  }
  const srv: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      GIT_PROJECT_ROOT: root,
      GIT_HTTP_EXPORT_ALL: '1',
      REMOTE_USER: 'test',
      REMOTE_ADDR: '127.0.0.1',
      REQUEST_METHOD: req.method,
      PATH_INFO: decodeURIComponent(u.pathname),
      QUERY_STRING: u.search.slice(1),
      CONTENT_TYPE: req.headers['content-type'] ?? '',
      ...(req.headers['content-length'] ? { CONTENT_LENGTH: req.headers['content-length'] } : {}),
      ...(req.headers['content-encoding'] ? { HTTP_CONTENT_ENCODING: String(req.headers['content-encoding']) } : {}),
      ...(req.headers['git-protocol'] ? { GIT_PROTOCOL: String(req.headers['git-protocol']) } : {}),
    }
    const cgi = spawn('git', ['http-backend'], { env, detached: true })
    cgis.add(cgi)
    cgi.on('close', () => cgis.delete(cgi))
    cgi.stdin.on('error', () => undefined)
    const start = Date.now()
    let got = 0
    let ended = 0
    req.on('data', (c: Buffer) => {
      got += c.length
      cgi.stdin.write(c)
      if (me.stallAfter && got >= me.stallAfter) me.stalled = true
      const ahead = (got / me.rate) * 1000 - (Date.now() - start)
      if (ahead > 0 || me.stalled) {
        req.pause()
        const wake = () => (me.stalled ? setTimeout(wake, 100) : req.resume())
        setTimeout(wake, Math.max(ahead, 0))
      }
    })
    req.on('end', () => {
      ended = Date.now()
      me.log.push({ method: req.method ?? '', bytes: got, ms: ended - start })
      cgi.stdin.end()
    })
    // 返回的东西：CGI 的头换成 http 的头；muteMs 时收完包以后先压着，到点按原来的先后一起发
    let head = Buffer.alloc(0)
    let sent = false
    const held: (Buffer | null)[] = []
    let flushAt = 0
    const flush = () => {
      for (const c of held.splice(0)) c ? res.write(c) : res.end()
    }
    const send = (c: Buffer | null) => {
      if (!flushAt && me.muteMs && u.pathname.endsWith('/git-receive-pack') && ended) {
        flushAt = ended + me.muteMs
        setTimeout(flush, Math.max(0, flushAt - Date.now()))
      }
      if (flushAt && Date.now() < flushAt) held.push(c)
      else (flush(), c ? res.write(c) : res.end())
    }
    cgi.stdout.on('data', (c: Buffer) => {
      if (sent) return send(c)
      head = Buffer.concat([head, c])
      const crlf = head.indexOf('\r\n\r\n')
      const lf = crlf < 0 ? head.indexOf('\n\n') : -1
      if (crlf < 0 && lf < 0) return
      const cut = crlf >= 0 ? crlf : lf
      let status = 200
      for (const l of head.subarray(0, cut).toString().split(/\r?\n/)) {
        const i = l.indexOf(':')
        const k = l.slice(0, i).trim()
        const v = l.slice(i + 1).trim()
        if (k.toLowerCase() === 'status') status = Number(v.split(' ')[0])
        else if (k) res.setHeader(k, v)
      }
      res.writeHead(status)
      sent = true
      send(head.subarray(cut + (crlf >= 0 ? 4 : 2)))
    })
    cgi.stdout.on('end', () => send(null))
  })
  return new Promise((res) => srv.listen(0, '127.0.0.1', () => res(me)))
}

/** 远程的裸仓库：收推送（http.receivepack），名字 name.git 放在 root 下 */
export function bareRemote(root: string, name: string): string {
  const dir = `${root}/${name}.git`
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', dir])
  execFileSync('git', ['config', 'http.receivepack', 'true'], { cwd: dir })
  return dir
}
