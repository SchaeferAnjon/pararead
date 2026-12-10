/**
 * 联网那几步（fetch、push）什么时候算卡住（task-9qvqk）。
 *
 * 以前只看 git 的 stderr：3 分钟一个字都没有就杀。可推送走 https 时，git 先把整包写进内存里的缓冲（「Writing objects: 100%」
 * 「Total …」几秒就出来），真往网上传的那几分钟到几十分钟 stderr 一个字都没有：2026-12-09 用户的库要推 239 MB，
 * 推了 3 分多钟就被当成卡住杀掉，每次定时同步都从头再来、都被杀。
 *
 * 现在看两样，哪样动了都算有进展：
 * - git 的 stderr（进度行、remote: 说的话）；
 * - git 和它起的子进程（git-remote-https、ssh）在网上收发的字节数（macOS 的 nettop，按进程记），
 *   传得再慢、远程只回保活的几个字节，数都在涨。
 * 推送分两段：包还没传完（发出去的字节数还不到包的大小）时，3 分钟（idleMs）一点进展都没有算网络断了；
 * 包传完了、等远程收下（GitHub 收完要解包、查一遍）时，宽松些，10 分钟（waitMs）没有一点动静才算远程不回。
 * 量不到字节数（nettop 不在、出错）时退回只看 stderr：包写完以后等的那一段按包的大小加长（按最慢 64 KB/s 算上传要多久），
 * 免得把慢的上传当成卡住；真断网也有个头，不会一直挂着。
 * 这里只有判断，不起进程、不碰计时器：单元测试直接喂字和数。
 */

/** 正在传的时候：这么久 stderr 没字、网上一个字节都没收发，算网络断了 */
export const NET_IDLE_MS = 3 * 60_000
/** 包传完了、等远程收下：这么久一点动静都没有，算远程不回 */
export const REMOTE_WAIT_MS = 10 * 60_000
/** 量不到字节数时，按这个速度估上传要多久（64 KB/s，很慢的网也比这快） */
export const SLOW_UPLOAD_BPS = 64 * 1024

/** git 和它的子进程一共在网上收发了多少字节 */
export interface NetCounters {
  sent: number
  got: number
}

export type NetStall = { kind: 'stalled'; ms: number } | { kind: 'no-reply'; ms: number }

const UNIT: Record<string, number> = { bytes: 1, byte: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 }

/**
 * 「Writing objects: 100% (69/69), 36.01 MiB | 12.00 MiB/s, done.」里的大小（字节）；没写大小的给 null。
 * git 按两位小数四舍五入写，取它能是的最小值（12.01 MiB 实际可能只有 12.005 MiB：按写的数算，传完了也以为还差几 KB）
 */
export function writtenBytes(line: string): number | null {
  const m = /Writing objects:\s+\d+% \(\d+\/\d+\), ([\d.]+) (bytes?|KiB|MiB|GiB)/.exec(line)
  if (!m) return null
  const unit = UNIT[m[2]!]!
  return unit === 1 ? Number(m[1]) : Math.floor((Number(m[1]) - 0.005) * unit)
}

export class NetWatch {
  private last: number
  private rest = ''
  private counters: NetCounters | null = null
  /** 量到过的最多发出字节数（子进程退出后它的数不在合计里了，取最大的） */
  private sentMax = 0
  /** 包多大（「Writing objects」那一行写的） */
  packBytes: number | null = null
  /** 本机这边整包写完了（出了「Total …」那一行） */
  written = false
  /** 量得到字节数 */
  measurable = false

  constructor(
    readonly idleMs = NET_IDLE_MS,
    readonly waitMs = REMOTE_WAIT_MS,
    now = Date.now(),
  ) {
    this.last = now
  }

  /** git 在 stderr 说了一段 */
  said(chunk: string, now = Date.now()) {
    this.last = now
    const lines = (this.rest + chunk).split(/\r\n|\r|\n/)
    this.rest = lines.pop() ?? ''
    for (const l of lines) this.line(l)
    // 进度行用 \r 刷新，最后一段常常没有换行：也看一眼
    if (this.rest) this.line(this.rest)
  }

  private line(l: string) {
    const b = writtenBytes(l)
    if (b !== null) this.packBytes = b
    // 本机 pack-objects 写完整包的那一行；fetch 时远程说的「remote: Total」不算
    if (/^Total \d+ \(delta \d+\)/.test(l)) this.written = true
  }

  /** 量了一次字节数；null = 量不到 */
  sample(c: NetCounters | null, now = Date.now()) {
    if (!c) return
    if (this.counters && (c.sent !== this.counters.sent || c.got !== this.counters.got)) this.last = now
    // 第一次量到就有数：从起进程到现在已经收发过的，算这一刻有进展
    if (!this.counters && (c.sent > 0 || c.got > 0)) this.last = now
    this.counters = c
    this.sentMax = Math.max(this.sentMax, c.sent)
    this.measurable = true
  }

  /** 推送里包传完了没有：传完了是在等远程收下 */
  get uploaded(): boolean {
    if (!this.written) return false
    if (!this.measurable || this.packBytes === null) return true
    return this.sentMax >= this.packBytes
  }

  /** 推送传了多少（字节），给界面写百分比；不知道是 null */
  progress(): { sent: number; total: number } | null {
    if (this.packBytes === null || !this.measurable) return null
    return { sent: Math.min(this.sentMax, this.packBytes), total: this.packBytes }
  }

  /** 现在这一段多久没动静算卡住 */
  limit(): number {
    if (!this.uploaded) return this.idleMs
    // 量不到字节数：上传可能还在悄悄进行，按包的大小加长
    if (!this.measurable) return this.waitMs + Math.ceil(((this.packBytes ?? 0) / SLOW_UPLOAD_BPS) * 1000)
    return this.waitMs
  }

  /** 该不该杀；不该是 null */
  overdue(now = Date.now()): NetStall | null {
    const ms = this.limit()
    if (now - this.last <= ms) return null
    return this.uploaded ? { kind: 'no-reply', ms } : { kind: 'stalled', ms }
  }
}

/** 一串进程（pid → 父 pid）里 root 和它所有的子孙 */
export function descendants(root: number, ps: string): number[] {
  const kids = new Map<number, number[]>()
  for (const line of ps.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number)
    if (!pid || ppid === undefined || Number.isNaN(ppid)) continue
    kids.set(ppid, [...(kids.get(ppid) ?? []), pid])
  }
  const out = [root]
  for (let i = 0; i < out.length; i++) for (const k of kids.get(out[i]!) ?? []) if (!out.includes(k)) out.push(k)
  return out
}

/** nettop -x -J bytes_in,bytes_out 的输出加起来（「git-remote-http.59387,837,13418545,」一行一个进程） */
export function parseNettop(out: string): NetCounters {
  let sent = 0
  let got = 0
  for (const line of out.split('\n')) {
    const m = /^.+\.\d+,(\d+),(\d+),?\s*$/.exec(line.trim())
    if (!m) continue
    got += Number(m[1])
    sent += Number(m[2])
  }
  return { sent, got }
}
