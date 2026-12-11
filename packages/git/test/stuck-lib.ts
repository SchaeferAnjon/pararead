/**
 * 同步停在半路的测试用的库（task-c4nmt）：照 2026-11-27 那台 Mac 造——本机攒了一串没推的提交（里面一批大的动图、视频，
 * 还有反复改的日记），另一台设备推了新的，同步要把本机这一串 rebase 到远程上。内容都是编的、随机的字节。
 * 单元测试（stuck.test.ts）用小的，复现脚本（sync-repro.ts）用几百 MB 的。
 */
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

export const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 256 * 1024 * 1024 })

export function put(dir: string, rel: string, data: string | Buffer) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  writeFileSync(join(dir, rel), data)
}

/** 随机字节的大文件（压不小，和动图、视频一样），一块一块写，不整个放进内存 */
export function putBig(dir: string, rel: string, bytes: number) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  const fd = openSync(join(dir, rel), 'w')
  try {
    for (let left = bytes; left > 0; left -= 4 << 20) writeSync(fd, randomBytes(Math.min(left, 4 << 20)))
  } finally {
    closeSync(fd)
  }
}

/** 另一台设备推上去的两处（makeRepos 里 b 做的）：同步做完后本机这两个文件就是这样 */
export const REMOTE_FILES: Record<string, string> = {
  '笔记/旅行.md': '# 旅行\n\n第一段（另一台改的）\n',
  '笔记/从另一台来的.md': '另一台写的\n',
}

const daily = (lines: string[]) => `# 2026-11-27\n\n${lines.map((l) => `- [ ] ${l}`).join('\n')}\n`

export interface Repos {
  bare: string
  /** 「用户的 Mac」 */
  a: string
  /** 另一台设备 */
  b: string
  /** 大文件的路径，按提交的先后 */
  bigs: string[]
  /** 同步前 a 的样子（每个文件的大小和 sha1），比对用 */
  before: Map<string, FileSum>
}

export interface FileSum {
  size: number
  sha: string
}

/**
 * 造库：远程裸仓库、a、b。b 推了两次（改了一篇、加了一篇）；a 攒着 bigCount 个大文件（每个 bigBytes 上下浮动）的提交，
 * 中间夹着改日记（日记/2026-11-27.md 一次次加一行）、改笔记的提交。返回同步前 a 的每个文件
 */
export function makeRepos(root: string, o: { bigCount: number; bigBytes: number; aName?: string }): Repos {
  const bare = join(root, 'remote.git')
  const a = join(root, o.aName ?? 'a')
  const b = join(root, 'b')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  for (const d of [a, b]) {
    execFileSync('git', ['clone', '-q', bare, d], { stdio: 'pipe' })
    sh(d, 'config', 'user.name', 'Test')
    sh(d, 'config', 'user.email', 'test@example.com')
    sh(d, 'config', 'core.autocrlf', 'false')
  }
  put(a, '笔记/旅行.md', '# 旅行\n\n第一段\n')
  put(a, '日记/2026-11-27.md', daily(['买菜']))
  sh(a, 'add', '-A')
  sh(a, 'commit', '-q', '-m', '第一次')
  sh(a, 'push', '-q', '-u', 'origin', 'main')
  sh(b, 'pull', '-q')
  // 另一台设备
  put(b, '笔记/旅行.md', REMOTE_FILES['笔记/旅行.md']!)
  sh(b, 'commit', '-q', '-am', 'b 改了旅行')
  put(b, '笔记/从另一台来的.md', REMOTE_FILES['笔记/从另一台来的.md']!)
  sh(b, 'add', '-A')
  sh(b, 'commit', '-q', '-m', 'b 新写一篇')
  sh(b, 'push', '-q')
  // 本机：大文件一个一个提交，日记隔几次加一行
  const bigs: string[] = []
  const tasks = ['买菜']
  for (let i = 0; i < o.bigCount; i++) {
    const rel = `附件/动图/片段 ${String(i + 1).padStart(2, '0')}.${i % 3 === 2 ? 'mp4' : 'gif'}`
    putBig(a, rel, o.bigBytes + ((i * 7919) % 5) * 64 * 1024 + 4321)
    bigs.push(rel)
    sh(a, 'add', '-A')
    sh(a, 'commit', '-q', '-m', `加了 ${rel}`)
    if (i % 2 === 1) {
      tasks.push(`第 ${i + 1} 件事`)
      put(a, '日记/2026-11-27.md', daily(tasks))
      sh(a, 'commit', '-q', '-am', `日记加一行：第 ${i + 1} 件事`)
    }
  }
  put(a, '笔记/新写的.md', '本机新写的\n')
  sh(a, 'add', '-A')
  sh(a, 'commit', '-q', '-m', '本机新写一篇')
  return { bare, a, b, bigs, before: sums(a) }
}

/** 文件夹里每个文件（.git 不算）的大小和 sha1 */
export function sums(dir: string): Map<string, FileSum> {
  const out = new Map<string, FileSum>()
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) out.set(relative(dir, p), { size: statSync(p).size, sha: createHash('sha1').update(readFileSync(p)).digest('hex') })
    }
  }
  walk(dir)
  return out
}

/**
 * 同步做完以后 a 该是的样子：同步前 a 的每个文件（本机没改过旅行.md，所以它换成另一台改的那一版），加上另一台新写的那篇，
 * 再加上 extra（卡住期间、同步途中本机写的，路径 → 全文）。skip 里的不比（日记：内容另外按行查）
 */
export function wantAfterSync(r: Repos, extra: Record<string, string> = {}, skip: string[] = []): Map<string, FileSum> {
  const want = new Map(r.before)
  const sum = (text: string): FileSum => ({ size: Buffer.byteLength(text), sha: createHash('sha1').update(text).digest('hex') })
  for (const [p, text] of Object.entries({ ...REMOTE_FILES, ...extra })) want.set(p, sum(text))
  for (const p of skip) want.delete(p)
  return want
}

/** 和该有的比：少了的、截短了的（比该有的短）、内容不一样的 */
export function diffSums(want: Map<string, FileSum>, got: Map<string, FileSum>) {
  const missing: string[] = []
  const truncated: string[] = []
  const different: string[] = []
  for (const [p, w] of want) {
    const g = got.get(p)
    if (!g) missing.push(p)
    else if (g.sha !== w.sha) (g.size < w.size ? truncated : different).push(p)
  }
  return { missing, truncated, different }
}

/** 等这个 rebase 走到第 n 步（rebase-merge/msgnum），最多等 ms */
export async function waitStep(dir: string, n: number, ms = 60_000): Promise<boolean> {
  const f = join(dir, '.git', 'rebase-merge', 'msgnum')
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (existsSync(f) && Number(readFileSync(f, 'utf8').trim() || 0) >= n) return true
    await new Promise((r) => setTimeout(r, 2))
  }
  return false
}

/**
 * 起一个 git rebase（和同步里那个一样），走到第 step 步时用 signal 杀掉它（只杀 git 本身，同旧版到时限杀的那样）；返回它退出的样子。
 * 等它起的子进程也都走完再返回：这台 Mac 全局 core.hooksPath 里有 Git LFS 的钩子，每一步提交后 rebase 起一个 git lfs post-commit，
 * git 被杀了钩子还在跑、还占着 index.lock，测试紧接着 git add -A 会撞上。git 是这一组进程的头（detached），组里没人了才算走完；
 * SIGTERM 时 git 自己会删锁，再等 index.lock 没了（SIGKILL 留下的锁本来就是要测的现场，不等）
 */
/** detached 起的进程（组长）那一组里还有没有人：组长被杀了，它起的 git、钩子可能还在跑 */
export function groupAliveOf(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    // macOS：组里只剩还没被收走的僵尸进程时，kill(-组号, 0) 报 EPERM 不报 ESRCH（测试起的 git 和钩子都不是 setuid，不会是真没权限）
    if (code === 'ESRCH' || code === 'EPERM') return false
    throw e
  }
}

export async function killedRebase(dir: string, upstream: string, step: number, signal: NodeJS.Signals = 'SIGKILL'): Promise<string> {
  const child = spawn('git', ['rebase', upstream], { cwd: dir, stdio: 'ignore', detached: true })
  const exited = new Promise<string>((r) => child.on('exit', (code, sig) => r(sig ?? `退出码 ${code}`)))
  if (await waitStep(dir, step)) child.kill(signal)
  const how = await exited
  const groupAlive = () => groupAliveOf(child.pid!)
  const lock = join(dir, '.git', 'index.lock')
  for (const end = Date.now() + 20_000; Date.now() < end && (groupAlive() || (signal !== 'SIGKILL' && existsSync(lock))); ) await new Promise((r) => setTimeout(r, 20))
  if (groupAlive()) throw new Error('被杀的 rebase 起的子进程 20 秒还没走完')
  // 组里没人了 index.lock 还在：git 被 SIGTERM 时偶尔收不完尾（这台 Mac 的 git 2.56 实测约四十次一次，去掉全局配置和钩子也一样，
  // AUTO_MERGE.lock 也会这样留下，修回同步前那边已经处理）。这几条要的是 SIGTERM 收好了尾的现场（同 2026-11-27 那台 Mac），
  // 没人占着的这把锁挪到一边（不删），不让这一次测试因为 git 自己的偶发而挂
  if (signal !== 'SIGKILL' && !groupAlive() && existsSync(lock)) renameSync(lock, `${lock}.sigterm-left-${Date.now()}`)
  return how
}

/**
 * 照现场做出「停住那一刻正在写出的那个文件只写了一半」：下一步要写的那个大文件只留前面 64 KB 的整数倍（现场 33,939,305 字节剩 23,592,960）。
 * 返回它的路径（现在没有下一个大文件了就是 null）
 */
export function halfWrite(r: Repos): string | null {
  const next = r.bigs.find((p) => !existsSync(join(r.a, p)))
  if (!next) return null
  const full = r.before.get(next)!.size
  const keep = Math.floor((full * 0.7) / 65536) * 65536
  const orig = readFileSync(join(r.a, '.git', 'rebase-merge', 'orig-head'), 'utf8').trim()
  const blob = execFileSync('git', ['cat-file', 'blob', `${orig}:${next}`], { cwd: r.a, maxBuffer: 1 << 30 })
  put(r.a, next, blob.subarray(0, keep))
  return next
}
