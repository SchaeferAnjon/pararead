/**
 * 起 git 进程。用哪个 git 看 CN_GIT_DIR（gitProgram）：打包好的画布笔记在主进程一开头设成安装包里那份，子进程继承；
 * 没设时用 PATH 里的系统 git（开发、测试、还没带 git 的画布今日这些）。每个调用都有超时；git 报错原样抛出。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { copyFile, lstat, mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { atomicAppend, atomicWrite, atomicWriteSync, dayOf, finishTemp, processAlive, RECYCLE_DIR, TEMP_GLOB, TEMP_RE, tempPathFor, timeOf, unlinkTemp } from '@cn/atomic'
import { conflictCopyName, conflictInkPath, type ConflictKind, type ConflictRecord, conflictRecordPath, deviceOfAuthor, inkId, isoLocal, isStateFile, mergeForSync, noteOfInk, mergeStateFile, mergeVaultText, printConflict, READ_AT_FILE, syncCopyName } from '@cn/format'
import { APP_DIRS, APP_FILE_NAMES, isHiddenPath } from '@cn/format/app-files'
import { descendants, NET_IDLE_MS, type NetCounters, type NetStall, NetWatch, parseNettop, REMOTE_WAIT_MS } from './net-watch'

export { NET_IDLE_MS, NetWatch, REMOTE_WAIT_MS, writtenBytes } from './net-watch'

export class GitError extends Error {
  constructor(
    message: string,
    readonly args: string[],
    readonly stderr: string,
  ) {
    super(message)
  }
}

export interface GitOptions {
  /**
   * 超过这么久就杀掉这个 git（默认 30 秒）。0 = 不限时：本机改工作区、改分支的那几步（rebase、它的 abort、revert、cherry-pick）
   * 用 0，半路杀掉会让库停在一半（2026-11-27 那台 Mac：rebase 被 60 秒的上限杀在 87 步的第 2 步，35 个文件不见了）
   */
  timeoutMs?: number
  /**
   * 联网那几步（fetch、push，带 --progress）：正在传的时候这么久 stderr 没字、网上一个字节都没收发，才算卡住、杀掉（net-watch.ts）。
   * 传着几百 MB 时字节数一直在涨，总时长不设上限
   */
  idleMs?: number
  /** 推送的包传完了、等远程收下：这么久一点动静都没有算远程不回（默认 10 分钟，net-watch.ts 的 REMOTE_WAIT_MS） */
  waitMs?: number
  /** 推送传了多少（量到字节数、知道包多大时，每量一次说一次） */
  onProgress?(p: { sent: number; total: number }): void
  /** 再加的环境变量（同步途中 rebase --continue 不开编辑器：GIT_EDITOR=true） */
  env?: Record<string, string>
  /** 停下时杀掉这个 git（导入「停下」时正在记进历史的那一批），拒绝的理由是 signal.reason */
  signal?: AbortSignal
  /** 喂给 git 的标准输入（update-index --index-info、cat-file --batch-check、hash-object --stdin 的字节） */
  input?: string | Uint8Array
  /** 这些退出码也算成功、照常给输出（merge-tree 有冲突时退出 1） */
  exitOk?: number[]
  /** git 进程起来了：它的 pid（同步把正在 rebase 的那个 git 记下来，别的进程、下次打开时认得出它还在不在跑） */
  onSpawn?(pid: number): void
}

/**
 * 从访达、程序坞打开的软件只拿到 /usr/bin:/bin 这样的 PATH，Homebrew 装的 git-lfs 这类 git 钩子要用的程序找不到
 * （用户全局 core.hooksPath 里有 Git LFS 的 post-checkout 钩子时，git worktree 会直接失败）。补上常见安装位置，排在继承来的后面。
 */
export function gitPath(path = process.env.PATH ?? ''): string {
  const dirs = [...path.split(':'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
  return [...new Set(dirs.filter(Boolean))].join(':')
}

/** 安装包里 git 的目录结构（scripts/fetch-git.mjs 放成这样）：root 是 Resources/git */
export function bundledGitLayout(root: string) {
  const execPath = join(root, 'libexec', 'git-core')
  return { bin: join(execPath, 'git'), execPath, templateDir: join(root, 'share', 'git-core', 'templates') }
}

/**
 * 苹果 git 的系统设置里写着用钥匙串存 https 的账号密码（credential.helper=osxkeychain），自带的 git 不读那份设置：
 * 这台 Mac 装着命令行工具或 Xcode 时，借它们那个钥匙串小程序（直接写绝对路径，不经过会弹安装窗口的 /usr/bin 那些壳），
 * 以前用 https 同步、密码存在钥匙串里的照样能推能拉。都没装就不加（用户全局设置里的照样生效）
 */
export const KEYCHAIN_HELPERS = [
  '/Library/Developer/CommandLineTools/usr/libexec/git-core/git-credential-osxkeychain',
  '/Applications/Xcode.app/Contents/Developer/usr/libexec/git-core/git-credential-osxkeychain',
]

/**
 * 这一次起哪个 git、带什么环境变量。dir 是自带 git 的目录（CN_GIT_DIR）；没给就是系统 git（execFile 照 PATH 找 'git'）。
 * 给了却找不到：抛错，不退回系统 git（没装命令行工具的 Mac 上系统 git 一跑就弹安装窗口）。
 * GIT_EXEC_PATH、GIT_TEMPLATE_DIR 指进安装包（这份 git 编的时候前缀是 /，不设就找不到 git-remote-https、git-upload-pack 和模板）；
 * https 证书用 macOS 系统的（它连的是系统的 libcurl），不另设
 */
export function gitProgram(dir = process.env.CN_GIT_DIR, exists: (p: string) => boolean = existsSync, path = process.env.PATH): { file: string; env: Record<string, string> } {
  const base = { PATH: gitPath(path), GIT_TERMINAL_PROMPT: '0' }
  if (!dir) return { file: 'git', env: base }
  const g = bundledGitLayout(dir)
  if (!exists(g.bin)) throw new GitError('安装包里的 Git 不见了：重新安装画布笔记', [], `找不到 ${g.bin}`)
  const helper = KEYCHAIN_HELPERS.find(exists)
  return {
    file: g.bin,
    env: {
      ...base,
      GIT_EXEC_PATH: g.execPath,
      GIT_TEMPLATE_DIR: g.templateDir,
      ...(helper ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: helper } : {}),
    },
  }
}

/** 起 git 子进程时用的环境（execFile / spawn 的 env），配 gitProgram().file 用 */
export function gitEnv(extra: Record<string, string | undefined> = {}): { file: string; env: NodeJS.ProcessEnv } {
  const p = gitProgram()
  return { file: p.file, env: { ...process.env, ...p.env, ...extra } }
}

export function git(cwd: string, args: string[], opts: GitOptions = {}, tries = 3): Promise<string> {
  return new Promise((resolve, reject) => {
    let prog: ReturnType<typeof gitEnv>
    try {
      prog = gitEnv(opts.env)
    } catch (e) {
      reject(e)
      return
    }
    const ms = opts.timeoutMs ?? 30_000
    const timers: NodeJS.Timeout[] = []
    // git 退出了：计时器都停；还在路上的那次量字节数回来也不再报进度（不然同步做完以后底栏又变回「正在推送」）
    let finished = false
    const stop = () => ((finished = true), timers.forEach((t) => (clearTimeout(t), clearInterval(t))))
    let stalled: NetStall | null = null
    try {
      const child = execFile(
        prog.file,
        ['-c', 'core.quotepath=false', ...args],
        { cwd, timeout: ms, maxBuffer: 64 * 1024 * 1024, env: prog.env, ...(opts.signal ? { signal: opts.signal } : {}) },
        (err, stdout, stderr) => {
          stop()
          const said = args.includes('--progress') ? dropProgress(stderr) : stderr
          if (err && typeof err.code === 'number' && opts.exitOk?.includes(err.code) && !opts.signal?.aborted) resolve(stdout)
          else if (err && opts.signal?.aborted) reject(opts.signal.reason)
          else if (err && stalled) reject(new GitError(stallText(args[0]!, stalled), args, said))
          else if (err) reject(new GitError(`git ${args[0]} 失败：${said.trim() || err.message}`, args, said))
          else resolve(stdout)
        },
      )
      if (opts.input !== undefined) child.stdin?.end(opts.input)
      if (child.pid) opts.onSpawn?.(child.pid)
      // 兜底：软件里偶尔 git 已经退出（ps 里是 <defunct>）、Node 却一直没收到它退出的消息，回调永远不来（端到端测试里约百分之一，
      // 退出软件时就卡在提交上）。超时后再等 5 秒还没回音就算失败，不让调用的一直等；不限时的每 30 秒看一眼它是不是已经成了僵尸
      const lost = () => (stop(), reject(new GitError(`git ${args[0]} 没有回音`, args, '')))
      if (ms > 0) timers.push(setTimeout(lost, ms + 5_000))
      else if (child.pid && process.platform !== 'win32') {
        const pid = child.pid
        timers.push(setInterval(() => void psField(pid, 'stat').then((s) => s.startsWith('Z') && timers.push(setTimeout(lost, 5_000))), 30_000))
      }
      if (opts.idleMs) {
        // 卡没卡住看 stderr 和网上收发的字节数（net-watch.ts）：每隔一会儿看一次，跑了一阵还没完的量一次字节数
        const watch = new NetWatch(opts.idleMs, opts.waitMs ?? REMOTE_WAIT_MS)
        child.stdout?.on('data', () => watch.said(''))
        child.stderr?.on('data', (d) => watch.said(String(d)))
        const every = Math.min(10_000, Math.max(50, Math.round(opts.idleMs / 6)))
        const started = Date.now()
        let measuring = false
        const measure = () => {
          measuring = true
          return netCounters(child.pid!)
            .then((c) => {
              if (finished) return
              watch.sample(c)
              const p = watch.progress()
              if (p) opts.onProgress?.(p)
            })
            .finally(() => (measuring = false))
        }
        timers.push(
          setInterval(() => {
            if (stalled || measuring || !child.pid) return
            if (watch.overdue()) {
              // 到点了先再量一次（量得慢、合盖睡了一觉回来时别冤枉它），还是没动静才杀：连同它起的子进程
              // （git-remote-https、ssh 卡在写一个不再收的连接上，不杀它们 stderr 一直开着，这次调用就永远等着）
              void measure().then(() => {
                const s = watch.overdue()
                if (!s || stalled || finished) return
                stalled = s
                void killTree(child.pid!)
              })
              return
            }
            if (Date.now() - started >= every) void measure()
          }, every),
        )
      }
    } catch (e) {
      stop()
      // macOS 上别的线程正好在关文件时（收下几百处、库里几百个文件一起变），起子进程偶尔当场报 EBADF；
      // 进程根本没起来，隔一会儿再起一次就好
      if ((e as NodeJS.ErrnoException).code === 'EBADF' && tries > 1) setTimeout(() => git(cwd, args, opts, tries - 1).then(resolve, reject), 50)
      else reject(e)
    }
  })
}

/** 卡住时报的错：正在传时是网络断了或太慢，包传完了是远程不回（同步的报错照这两句认，见 notes 的 shared/git-errors.ts） */
function stallText(cmd: string, s: NetStall): string {
  const min = Math.max(1, Math.round(s.ms / 60_000))
  return s.kind === 'stalled' ? `git ${cmd} 没有进展：${min} 分钟没有传输数据` : `git ${cmd} 没有回音：远程仓库 ${min} 分钟没有回应`
}

/** nettop 用不了（不在、不是 macOS）：以后不再试，只看 stderr */
let nettopOff = process.platform !== 'darwin'
/**
 * git（pid）和它起的子进程（git-remote-https、ssh）一共在网上收发了多少字节：ps 找子孙，nettop 按进程记的数加起来。
 * 量不到给 null（这时 NetWatch 退回只看 stderr）
 */
function netCounters(pid: number): Promise<NetCounters | null> {
  if (nettopOff) return Promise.resolve(null)
  const run = (file: string, args: string[]) =>
    new Promise<string>((res, rej) => execFile(file, args, { timeout: 5_000, env: { ...process.env, LC_ALL: 'C' } }, (err, out) => (err ? rej(err) : res(out))))
  return run('ps', ['-ax', '-o', 'pid=,ppid='])
    .then((ps) => run('/usr/bin/nettop', ['-P', '-L', '1', '-x', '-J', 'bytes_in,bytes_out', ...descendants(pid, ps).flatMap((p) => ['-p', String(p)])]))
    .then(parseNettop, (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') nettopOff = true
      return null
    })
}

/** 杀掉 pid 和它所有的子孙（先杀子孙）；ps 量不到时只杀它自己 */
async function killTree(pid: number): Promise<void> {
  const ps = await new Promise<string>((res) => execFile('ps', ['-ax', '-o', 'pid=,ppid='], { timeout: 5_000 }, (err, out) => res(err ? '' : out)))
  for (const p of descendants(pid, ps).reverse()) {
    try {
      process.kill(p, 'SIGTERM')
    } catch (e) {
      // 已经退出了的不管
      if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e
    }
  }
}

/** --progress 的进度行（「Writing objects: 45% (40/87)」，一行里用 \r 刷新）不算 git 说的话：报错时只留真正的那几句 */
export function dropProgress(stderr: string): string {
  return stderr
    .split(/\r\n|\r|\n/)
    .filter((l) => l.trim() && !/^(remote: )?(Enumerating|Counting|Compressing|Writing|Receiving|Resolving|Total|Delta compression|Unpacking|Finding sources|Indexing)\b|^remote:\s*$/.test(l))
    .join('\n')
}

/** ps 里这个进程的一项（stat、lstart）；进程没了是空的 */
function psField(pid: number, field: 'stat' | 'lstart'): Promise<string> {
  return new Promise((res) => execFile('ps', ['-o', `${field}=`, '-p', String(pid)], { timeout: 5_000, env: { ...process.env, LC_ALL: 'C' } }, (err, out) => res(err ? '' : out.trim())))
}

/**
 * 这个文件夹自己是不是一个 Git 仓库（它就是仓库的最上层）。
 * 只是放在别的仓库下面的不算（2026-11-26 收件箱「新 Mac、空文件夹当库，CPU 被 git 占满」）：以前问的是「在不在某个仓库里」，
 * 空文件夹放在一个本身是仓库的目录下面（主目录被做成了放配置文件的仓库、某个项目仓库里）时答「在」，软件就不建自己的仓库，
 * 拿上层那个当库的仓库用：每次刷新底栏都对整个上层跑 git status（主目录几十万个文件，一次几十秒），
 * 自动提交、退出前的提交把上层的东西整个 add 进去（实测上层 3000 个文件、一半改过：提交了 1500 个不属于这个库的文件）。
 * 比的是「仓库最上层」和这个文件夹是不是同一个目录（按设备号和节点号比，不管路径写法、大小写、/tmp 和 /private/tmp）
 */
export async function isRepo(dir: string): Promise<boolean> {
  let top: string
  try {
    top = (await git(dir, ['rev-parse', '--show-toplevel'])).trim()
  } catch (e) {
    if (e instanceof GitError) return false
    throw e
  }
  const [a, b] = await Promise.all([stat(top), stat(dir)])
  return a.dev === b.dev && a.ino === b.ino
}

export async function init(dir: string): Promise<void> {
  await git(dir, ['init', '-b', 'main'])
  await ensureExcludes(dir)
}

/**
 * Git 不看的软件内部文件（task-8dula）：原子写的临时文件（`.<名字>.cn-<进程>-<随机>.tmp`，保存那一下才有，崩溃会留下）、
 * 崩溃残留挪去的回收处。写进这个库自己的 .git/info/exclude（不进提交、不改用户的 .gitignore）：
 * 软件里的提交、状态（左栏「没提交的」）和终端里的 git 都看不见它们
 */
export const EXCLUDES = [TEMP_GLOB, `/${RECYCLE_DIR}/`]
const excluded = new Map<string, Promise<void>>()
export function ensureExcludes(dir: string): Promise<void> {
  let p = excluded.get(dir)
  if (!p) {
    p = (async () => {
      const rel = (await git(dir, ['rev-parse', '--git-path', 'info/exclude'])).trim()
      const file = isAbsolute(rel) ? rel : join(dir, rel)
      const cur = await readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return ''
        throw e
      })
      const have = new Set(cur.split(/\r?\n/).map((l) => l.trim()))
      const missing = EXCLUDES.filter((l) => !have.has(l))
      if (!missing.length) return
      const head = cur && !cur.endsWith('\n') ? cur + '\n' : cur
      await atomicWrite(file, `${head}# 画布笔记：保存时的临时文件、崩溃残留的回收处\n${missing.join('\n')}\n`, { mkdir: true })
    })()
    // 不是仓库、读不到：下次再试，不把失败记住
    p.catch(() => excluded.delete(dir))
    excluded.set(dir, p)
  }
  return p
}

/** 当前分支；还没有提交时也能拿到名字 */
export async function currentBranch(dir: string): Promise<string> {
  try {
    return (await git(dir, ['symbolic-ref', '--short', 'HEAD'])).trim()
  } catch (e) {
    // HEAD 分离（停在 rebase 的半路上、检出了旧提交）：说清是哪样，不给 git 的原话「ref HEAD is not a symbolic ref」
    if (!(e instanceof GitError) || !/not a symbolic ref/.test(e.stderr)) throw e
    throw busyError(stateOf(await gitFiles(dir)).busy ?? 'detached')
  }
}

/** 库里正在进行的 rebase / merge（同步时 pull --rebase 那一会儿 HEAD 是分离的，symbolic-ref 会失败） */
export type GitBusy = 'rebase' | 'merge' | null

/**
 * 分支和是否正在 rebase / merge：git:state 用，同步途中也不抛错。
 * rebase 时 HEAD 分离，分支名从 rebase-merge/head-name（或 rebase-apply/head-name）读；别的分离 HEAD（检出了某个提交）分支是 null。
 */
export async function headState(dir: string): Promise<{ branch: string | null; busy: GitBusy }> {
  const { busy, rebaseDir } = stateOf(await gitFiles(dir))
  let branch: string | null
  try {
    branch = (await git(dir, ['symbolic-ref', '-q', '--short', 'HEAD'])).trim()
  } catch (e) {
    // -q：HEAD 分离时不说话、退出码 1；别的失败照样抛
    if (!(e instanceof GitError) || e.stderr.trim()) throw e
    branch = null
  }
  if (branch === null && rebaseDir) {
    const name = await readFile(join(rebaseDir, 'head-name'), 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return ''
      throw e
    })
    branch = name.trim().replace(/^refs\/heads\//, '') || null
  }
  return { branch, busy }
}


// ---------- 同步停在半路（task-c4nmt）：认出来、拦住提交、修回同步前 ----------
//
// 2026-11-27 那台 Mac：同步的 git rebase 被 60 秒的上限杀在 87 步的第 2 步（正在写一个 30 多 MB 的动图），库停在半路：
// HEAD 分离，后面 35 个文件还没写出来，写了一半的那个留在文件夹里。之后自动提交、画布今日照常往分离的 HEAD 上提交，
// 把半截文件和「消失」当成用户的改动收进去；下一次同步一到 symbolic-ref 就报错，再也同步不上。
// 现在：rebase 不限时；同步开始前在 .git 里记一笔（谁在同步、同步前在哪）；库停在 rebase 上时所有提交入口都不提交；
// 认出是同步被打断留下的（记那笔的进程已经没了，或者是 0.5.15 以前没记号的），就先修回同步前再做别的（recover）。

/** 同步正在 rebase 的记号（.git 里，画布笔记、画布今日都看）：谁在同步（进程号和起来的时间，防进程号被别人重用）、正在跑的那个 git */
const MARK = 'canvas-notes-sync.json'
interface SyncMark {
  pid: number
  since: number
  git?: number
  gitSince?: number
  branch: string
  before: string | null
  /**
   * 这一版的同步（integrate 一开头就记，别的进程这时不提交）：'' 是还在内存里算、一个文件没写；换工作区那一下（applySync）起是换成哪次提交。
   * 没有这个键的是以前版本 rebase 时记的
   */
  after?: string
  at: number
  /**
   * 收拾这个记号失败过（版本 6，复查 C1）：谁试的、什么时候、为什么。进程号还是原来那个已经没了的，别的程序见到它不当成「正在同步」，
   * 自己再试一次，失败就报真正的原因（锁文件、Git 版本不够……）
   */
  failed?: { by: number; at: number; why: string; markedAt: number }
}
/** 这个进程起来的时间（毫秒） */
const procSince = Date.now() - process.uptime() * 1000
/** 这个进程里正在同步的库 */
const syncing = new Set<string>()

/** 这个库里 git 自己的几个文件在哪（--git-path：工作副本各有各的）；同一个库问一次就记住 */
interface GitFiles {
  rebaseMerge: string
  rebaseApply: string
  mergeHead: string
  head: string
  index: string
  mark: string
  /** 放分支、标签的 refs/（工作副本共用的那一份） */
  refs: string
}
const filesKnown = new Map<string, GitFiles>()
const GIT_FILES = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'HEAD', 'index', MARK, 'refs']
function toFiles(dir: string, out: string): GitFiles {
  const [rebaseMerge, rebaseApply, mergeHead, head, index, mark, refs] = out
    .trim()
    .split('\n')
    .map((x) => (isAbsolute(x) ? x : join(dir, x)))
  const f = { rebaseMerge: rebaseMerge!, rebaseApply: rebaseApply!, mergeHead: mergeHead!, head: head!, index: index!, mark: mark!, refs: refs! }
  filesKnown.set(dir, f)
  return f
}
async function gitFiles(dir: string): Promise<GitFiles> {
  return filesKnown.get(dir) ?? toFiles(dir, await git(dir, ['rev-parse', ...GIT_FILES.flatMap((p) => ['--git-path', p])]))
}

interface RepoState {
  busy: GitBusy
  rebaseDir: string | null
  /** HEAD 没指着分支（rebase 途中，或者检出了某次旧提交） */
  detached: boolean
}
function stateOf(f: GitFiles): RepoState {
  const rebaseDir = existsSync(f.rebaseMerge) ? f.rebaseMerge : existsSync(f.rebaseApply) ? f.rebaseApply : null
  let head = ''
  try {
    head = readFileSync(f.head, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  return { busy: rebaseDir ? 'rebase' : existsSync(f.mergeHead) ? 'merge' : null, rebaseDir, detached: !!head && !head.startsWith('ref:') }
}

/**
 * 退出软件前那次同步的提交、推用（不靠事件循环）：库停在 rebase、merge 上，HEAD 没指着分支，或者 .git 里有同步的记号
 * （这个进程或别的进程正在同步、换工作区，或者上次同步被打断还没收拾：这时提交会把换了一半的工作区当成本机改动记下来）时说是哪样，好的时候是 null
 */
export function busyNowSync(dir: string): GitBusy | 'detached' | 'syncing' | null {
  let f = filesKnown.get(dir)
  if (!f) {
    const g = gitEnv()
    f = toFiles(dir, execFileSync(g.file, ['rev-parse', ...GIT_FILES.flatMap((p) => ['--git-path', p])], { cwd: dir, env: g.env, encoding: 'utf8', timeout: 10_000, stdio: 'pipe' }))
  }
  const s = stateOf(f)
  return s.busy ?? (s.detached ? 'detached' : existsSync(f.mark) ? 'syncing' : null)
}

/**
 * 要写暂存区、提交的那一步之前再看一眼（每次撞锁重来前也看）：别的进程正在同步（记号在、不是这个进程自己在同步）就不写，报「正在同步」。
 * ensureReady 只在一开头看一次；那之后别的进程开始同步、换工作区时，add 会把换了一半的文件收进暂存区，commit 会在分支挪过去以前
 * 把远程的改动当成本机改动记下来（审查第 5 条）
 */
async function guardSync(dir: string): Promise<void> {
  const f = filesKnown.get(dir)
  if (!f || syncing.has(dir) || !existsSync(f.mark)) return
  // 只认这一版、还有人占着的记号（版本 6，复查 C3）：0.5.16 那版 rebase 留下的（没有 after）、记它的进程已经没了的、收拾失败过的
  // 都不算「正在同步」，交给 ensureReady 收拾、报真正的原因。以前见记号就挡，旧版留下的记号让所有提交永远卡住
  const raw = await readText(f.mark)
  if (!raw) return
  const m = JSON.parse(raw) as SyncMark
  if (m.after !== undefined && (await markLive(dir, m))) throw busyError('syncing')
}

/** 库停在 rebase、merge 上，或者 HEAD 没指着分支：提交、同步都先不做，message 是给人看的那句 */
export class GitBusyError extends GitError {
  constructor(
    message: string,
    readonly why: 'syncing' | 'rebase' | 'merge' | 'detached',
  ) {
    super(message, [], '')
  }
}
const busyError = (why: GitBusyError['why']) =>
  new GitBusyError(
    {
      syncing: '正在同步：同步完成后再提交',
      rebase: '库正在变基（rebase，非画布笔记发起）：请在终端完成或放弃（git rebase --continue 或 --abort）后再提交',
      merge: '库正在合并（merge）：请在终端完成或放弃（git merge --continue 或 --abort）后再提交',
      detached: 'HEAD 未指向分支（已检出旧提交）：请在终端切回分支（git switch main）后再提交',
    }[why],
    why,
  )

const readText = (p: string) =>
  readFile(p, 'utf8').then(
    (s) => s.trim(),
    (e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? '' : Promise.reject(e)),
  )

/** 这个进程还在不在（进程号被别的进程重用了不算：比起来的时间） */
async function running(pid: number, since: number): Promise<boolean> {
  try {
    process.kill(pid, 0)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ESRCH') return false
    if (code !== 'EPERM') throw e
  }
  if (process.platform === 'win32') return true
  const at = await psField(pid, 'lstart')
  if (!at) return false
  const t = Date.parse(at)
  return Number.isNaN(t) || Math.abs(t - since) < 3_000
}

/**
 * 库停在 rebase 上是哪一种：live 有人正在做（这个进程里正在同步、记号上的进程或那个 git 还在跑），
 * user 用户自己在终端里做的（停在冲突上、交互式的 edit 这些、git am），stuck 同步被打断留下的、该修回去
 */
async function rebaseKind(dir: string, f: GitFiles, rebaseDir: string): Promise<'live' | 'user' | 'stuck'> {
  const raw = await readText(f.mark)
  if (raw) {
    const m = JSON.parse(raw) as SyncMark
    if (m.pid === process.pid && Math.abs(m.since - procSince) < 3_000) return syncing.has(dir) ? 'live' : 'stuck'
    if (m.git && (await running(m.git, m.gitSince ?? 0))) return 'live'
    return (await running(m.pid, m.since)) ? 'live' : 'stuck'
  }
  // 没有记号：0.5.15 及以前的画布笔记被打断留下的，或者是用户自己在终端里 rebase
  if (rebaseDir !== f.rebaseMerge) return 'user'
  if ((await git(dir, ['diff', '--name-only', '--diff-filter=U'])).trim()) return 'user'
  const steps = `${await readText(join(rebaseDir, 'done'))}\n${await readText(join(rebaseDir, 'git-rebase-todo'))}`
  if (steps.split('\n').some((l) => l.trim() && !l.startsWith('#') && !/^(pick|p) /.test(l))) return 'user'
  // 刚刚还在动：可能有人正在做（旧版本的画布笔记、终端），过一会儿再看
  if (Date.now() - (await stat(rebaseDir)).mtimeMs < 60_000) return 'live'
  return 'stuck'
}

/**
 * 提交入口（commitAll、commitPending、commitPaths、revert、revertPaths）先过这一关，在提交队里调：
 * 库停在同步被打断的 rebase 上就先修回同步前（recover），别的 rebase、merge、HEAD 分离一律不提交（GitBusyError），
 * 不往分离的 HEAD 上记、更不把 rebase 写了一半的文件当改动收进去
 */
export async function ensureReady(dir: string): Promise<void> {
  const f = await gitFiles(dir)
  const s = stateOf(f)
  if (!s.busy && existsSync(f.mark)) await settleApply(dir, f)
  if (!s.busy && !s.detached) return
  if (s.busy === 'rebase') {
    const kind = await rebaseKind(dir, f, s.rebaseDir!)
    if (kind === 'stuck') return void (await recoverNow(dir, f, s.rebaseDir!))
    throw busyError(kind === 'live' ? 'syncing' : 'rebase')
  }
  throw busyError(s.busy ?? 'detached')
}

export interface Recovered {
  kind: 'recovered'
  /** 修之前的样子都记在这下面：head（卡住时的 HEAD）、orig（同步前）、onto（远程那头）、worktree（卡住时的工作区，含没提交的） */
  backup: string
  /** 换回同步前那份的文件：没写出来的、写了一半的、卡住期间不见了的 */
  restored: string[]
  /** 卡住期间真改了的，留下了（和同步前的合在一起） */
  kept: string[]
  /** 卡住期间改了、和同步前合不到一起的：同步前那份留在原处，卡住期间那份另存在这些冲突副本里 */
  copies: string[]
  /** 修好后分支指着的提交 */
  head: string
}

/**
 * 打开库时（画布笔记、画布今日）先看一眼：库停在同步被打断的 rebase 上就修回同步前（见 recoverNow）。
 * 没停在半路返回 null；别人正在同步、或是用户自己在终端里 rebase 的返回 busy 和那句话，什么都不动
 */
export function recover(dir: string): Promise<Recovered | { kind: 'busy'; message: string } | null> {
  return withCommitLock(dir, async () => {
    const f = await gitFiles(dir)
    const s = stateOf(f)
    if (!s.busy && !s.detached) await clearRebaseLeftovers(dir, f)
    if (!s.busy && existsSync(f.mark)) await settleApply(dir, f)
    if (s.busy !== 'rebase') return null
    const kind = await rebaseKind(dir, f, s.rebaseDir!)
    if (kind === 'stuck') return recoverNow(dir, f, s.rebaseDir!)
    return { kind: 'busy', message: busyError(kind === 'live' ? 'syncing' : 'rebase').message }
  })
}

/** HEAD 的 reflog 里这次 rebase 最后做成的那一步（「rebase (pick): …」）；这次 rebase 还没动过 HEAD、没有 reflog 时是 null */
async function lastRebaseStep(dir: string): Promise<string | null> {
  let out: string
  try {
    out = await git(dir, ['reflog', 'show', '--format=%H%x1f%gs', '-n', '2000', 'HEAD'])
  } catch (e) {
    if (e instanceof GitError) return null
    throw e
  }
  for (const line of out.split('\n')) {
    const [hash, what = ''] = line.split('\x1f')
    if (!what.startsWith('rebase')) continue
    return /^rebase \((finish|abort)\)/.test(what) ? null : hash!
  }
  return null
}

/** git diff --raw / log --raw 加 -z 的输出 → 每一条：旧、新的模式和对象号，状态，路径 */
function parseRaw(out: string): { srcMode: string; dstMode: string; src: string; dst: string; status: string; path: string }[] {
  const items: ReturnType<typeof parseRaw> = []
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const head = parts[i]!.replace(/^\n+/, '')
    if (!head.startsWith(':')) continue
    const [srcMode, dstMode, src, dst, status] = head.slice(1).split(' ') as [string, string, string, string, string]
    items.push({ srcMode, dstMode, src, dst, status: status[0]!, path: parts[++i]! })
  }
  return items
}

/** 这个对象（前 n 个字节，不给是整个）的 sha1：一边读一边算，几百 MB 的视频也不整个读进内存 */
function blobDigest(dir: string, sha: string, n = Infinity): Promise<string> {
  return new Promise((resolve, reject) => {
    const g = gitEnv()
    const child = spawn(g.file, ['cat-file', 'blob', sha], { cwd: dir, env: g.env, stdio: ['ignore', 'pipe', 'ignore'] })
    const h = createHash('sha1')
    let left = n
    let done = false
    const finish = () => {
      done = true
      resolve(h.digest('hex'))
    }
    child.stdout.on('data', (b: Buffer) => {
      if (done) return
      const take = b.subarray(0, Math.min(b.length, left))
      h.update(take)
      left -= take.length
      if (left <= 0) {
        finish()
        child.kill()
      }
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (done) return
      if (code === 0) finish()
      else reject(new GitError(`git cat-file 失败：读不出 ${sha}`, ['cat-file', 'blob', sha], ''))
    })
  })
}

const NO_OBJECT = /^0+$/

/**
 * 修回同步前：库停在被打断的 rebase 上（HEAD 分离、文件写了一半、后面的没写出来，上面可能又被自动提交了几次）。
 *
 * 1. 先把现在的样子都记下来，什么都不丢：卡住时的工作区（含没提交的）拍成一次提交，连同卡住时的 HEAD、同步前（orig-head）、
 *    远程那头（onto）记进 refs/canvas-notes/recover-<时间>/ 下面，用 git log 这几个名字随时找得回来（同步成功后只留最近 3 次，pruneBackups；
 *    0.5.16 及以前记的叫 stuck-<时间>，打开库时打包进回收处再清，packOldBackups）。
 * 2. 以同步前（orig-head）为底，看卡住期间（rebase 最后做成的那一步 → 现在的工作区）每个变了的文件：
 *    - 不见了（删了、没写出来）、内容是历史里某一版或某一版的开头（rebase 写出来的、写了一半的）、还在冲突里的：用同步前那份；
 *    - 真改了的：同步前那份和卡住时看到的一样就用改了的，不一样就三方合（底是卡住时看到的那份），合不上的同步前那份留在原处、
 *      改了的那份另存成冲突副本。宁可把真删的文件找回来，也不丢。
 * 3. 有卡住期间的改动就在同步前那次上面再记一次提交；工作区换成这个样子（只动不一样的文件，拍完之后又有人改了就不动、报错），
 *    分支指回去，rebase 的状态清掉（rebase --quit，不 reset --hard），记号删掉。之后照常同步一次就和远程合上了。
 * 中途又被打断：rebase 的状态还在，下次再修一遍，结果一样。
 */
async function recoverNow(dir: string, f: GitFiles, rebaseDir: string): Promise<Recovered> {
  const orig = await readText(join(rebaseDir, 'orig-head'))
  const onto = await readText(join(rebaseDir, 'onto'))
  const headName = await readText(join(rebaseDir, 'head-name'))
  if (!orig || !headName.startsWith('refs/heads/')) throw new GitError('库正在变基，无法识别同步前的分支：此库未改动，请在终端运行 git rebase --abort 后重试', [], '')
  const branch = headName.slice('refs/heads/'.length)
  const stuckHead = await revParse(dir, 'HEAD')
  const markText = await readText(f.mark)
  const mark = markText ? (JSON.parse(markText) as SyncMark) : null
  await ensureExcludes(dir)
  const snap = `${f.index}.cn-recover`
  const build = `${f.index}.cn-recover-tree`
  try {
    // 1. 拍下现在的工作区（从现在的暂存区抄一份再 add -A：没改的文件不用再读一遍）
    await copyFile(f.index, snap).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? undefined : Promise.reject(e)))
    const inSnap = { env: { GIT_INDEX_FILE: snap } }
    await git(dir, ['add', '-A'], { ...inSnap, timeoutMs: WRITE_MS })
    const wTree = (await git(dir, ['write-tree'], inSnap)).trim()
    const wCommit = (await git(dir, ['commit-tree', wTree, ...(stuckHead ? ['-p', stuckHead] : []), '-m', '同步中断时的工作区（恢复到同步前之前记下的）'])).trim()
    const d = new Date()
    const p2 = (n: number) => String(n).padStart(2, '0')
    const backup = `refs/canvas-notes/recover-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`
    const keep = [`update ${backup}/orig ${orig}`, `update ${backup}/worktree ${wCommit}`, ...(stuckHead ? [`update ${backup}/head ${stuckHead}`] : []), ...(onto ? [`update ${backup}/onto ${onto}`] : [])]
    await git(dir, ['update-ref', '--stdin'], { input: keep.join('\n') + '\n' })

    // 2. 卡住期间变了的文件，一个一个定
    const stuckAt = (await lastRebaseStep(dir)) ?? orig
    const unmerged = new Set((await git(dir, ['ls-files', '-u', '-z'])).split('\0').filter(Boolean).map((l) => l.slice(l.indexOf('\t') + 1)))
    const treeOf = async (rev: string) => {
      const m = new Map<string, { mode: string; sha: string }>()
      for (const e of (await git(dir, ['ls-tree', '-r', '-z', '--full-tree', rev])).split('\0')) {
        const tab = e.indexOf('\t')
        if (tab < 0) continue
        const [mode, , sha] = e.slice(0, tab).split(' ')
        m.set(e.slice(tab + 1), { mode: mode!, sha: sha! })
      }
      return m
    }
    const origTree = await treeOf(orig)
    // 历史里出现过的每一版（同步前那一边、远程那一边，从分开的地方算起）：rebase 写出来的文件都是其中某一版
    const known = new Map<string, Set<string>>()
    const addKnown = (path: string, sha: string) => !NO_OBJECT.test(sha) && (known.get(path) ?? known.set(path, new Set()).get(path)!).add(sha)
    const fork = onto ? await git(dir, ['merge-base', orig, onto]).then((s) => s.trim(), () => '') : ''
    const ranges = fork ? [`${fork}..${orig}`, `${fork}..${onto}`] : [orig, ...(onto ? [onto] : [])]
    for (const r of parseRaw(await git(dir, ['log', '--format=', '--raw', '--no-renames', '--no-abbrev', '-z', ...ranges]))) {
      addKnown(r.path, r.src)
      addKnown(r.path, r.dst)
    }
    for (const [path, e] of origTree) addKnown(path, e.sha)
    if (onto) for (const [path, e] of await treeOf(onto)) addKnown(path, e.sha)
    const sizes = new Map<string, number>()
    /** 写了一半的：比它长的那几版，开头是不是就是它 */
    const isPartOfKnown = async (path: string, sha: string): Promise<boolean> => {
      const versions = known.get(path)
      if (!versions) return false
      if (versions.has(sha)) return true
      const ask = [sha, ...versions].filter((v) => !sizes.has(v))
      if (ask.length) {
        const out = await git(dir, ['cat-file', '--batch-check=%(objectname) %(objectsize)'], { input: ask.join('\n') + '\n' })
        for (const l of out.trim().split('\n')) {
          const [obj, size] = l.split(' ')
          sizes.set(obj!, size && /^\d+$/.test(size) ? Number(size) : 0)
        }
      }
      const size = sizes.get(sha) ?? 0
      const longer = [...versions].filter((v) => (sizes.get(v) ?? 0) > size)
      if (!longer.length) return false
      const mine = await blobDigest(dir, sha)
      for (const v of longer) if ((await blobDigest(dir, v, size)) === mine) return true
      return false
    }

    /**
     * 卡住时（stuckAt）到 to 之间变了的文件一个一个定，在同步前那次上面搭出一棵树。提交用卡住时的 HEAD 搭（卡住期间提交了的），
     * 工作区用拍下来的工作区搭（再加上没提交的）：没提交的改完照旧是没提交的，画布今日、自动提交照常各提交各的
     */
    const decide = async (to: string) => {
      const kept: { path: string; code: string }[] = []
      const copies: string[] = []
      const put: string[] = []
      for (const c of parseRaw(await git(dir, ['diff', '--raw', '--no-renames', '--no-abbrev', '-z', stuckAt, to]))) {
        const o = origTree.get(c.path)
        if (unmerged.has(c.path) || c.status === 'D' || (await isPartOfKnown(c.path, c.dst))) continue
        const at = c.status === 'A' ? null : c.src
        if (!o || o.sha === at) {
          put.push(`${c.dstMode} ${c.dst}\t${c.path}`)
          kept.push({ path: c.path, code: o ? ' M' : '??' })
          continue
        }
        // 两边都改了：三方合，底是卡住时看到的那份（日记在旧版上勾掉一条，同步前那份后来又加了几行：都留下）
        const m = at ? await mergeStuck(dir, c.path, at, o.sha, c.dst) : { merged: null, copy: c.dst }
        if (m.merged) {
          put.push(`${o.mode} ${m.merged}\t${c.path}`)
          kept.push({ path: c.path, code: ' M' })
        }
        if (m.copy) {
          const slash = c.path.lastIndexOf('/')
          let copy = ''
          for (let n = 1; !copy || origTree.has(copy) || copies.includes(copy); n++) copy = c.path.slice(0, slash + 1) + conflictCopyName(c.path.slice(slash + 1), d, n)
          put.push(`${c.dstMode} ${m.copy}\t${copy}`)
          copies.push(copy)
          kept.push({ path: copy, code: '??' })
        }
      }
      let tree = (await git(dir, ['rev-parse', `${orig}^{tree}`])).trim()
      if (put.length) {
        const inBuild = { env: { GIT_INDEX_FILE: build } }
        await git(dir, ['read-tree', orig], inBuild)
        await git(dir, ['update-index', '-z', '--add', '--index-info'], { ...inBuild, input: put.join('\0') + '\0' })
        tree = (await git(dir, ['write-tree'], inBuild)).trim()
        await rm(build, { force: true })
      }
      return { tree, kept, copies }
    }
    const done = stuckHead && stuckHead !== stuckAt ? await decide(stuckHead) : null
    const head = done?.kept.length ? (await git(dir, ['commit-tree', done.tree, '-p', orig, '-m', `同步中断时的提交：${describeChanges(done.kept)}`])).trim() : orig
    const work = await decide(wTree)

    // 3. 换回同步前那份的：工作区里会变、最后是同步前那份的（没写出来的、写了一半的、卡住期间不见了的）
    const mine = new Set(work.kept.map((k) => k.path))
    const restored = (await git(dir, ['diff', '--name-only', '--no-renames', '-z', wTree, work.tree])).split('\0').filter((p) => p && origTree.has(p) && !mine.has(p))
    // 工作区换成修好的样子：只动和拍下来时不一样的文件；拍完之后又被改了的，git 不覆盖、报错，下次再修。
    // 暂存区换成修好的那次提交（一棵树的 read-tree -m：内容一样的照用拍下来时的文件信息，不用再读一遍）
    await git(dir, ['read-tree', '-m', '-u', wTree, work.tree], { ...inSnap, timeoutMs: 0 })
    await git(dir, ['read-tree', '-m', head], inSnap)
    await moveStaleLocks(f, mark)
    await takeIndex(snap, f.index)
    await git(dir, ['update-ref', '-m', '修回同步前', `refs/heads/${branch}`, head])
    await git(dir, ['rebase', '--quit'])
    await git(dir, ['symbolic-ref', '-m', '修回同步前', 'HEAD', `refs/heads/${branch}`])
    await clearRebaseLeftovers(dir, f)
    await rm(f.mark, { force: true })
    return { kind: 'recovered', backup, restored, kept: work.kept.filter((k) => !work.copies.includes(k.path)).map((k) => k.path), copies: work.copies, head }
  } finally {
    await rm(snap, { force: true })
    await rm(build, { force: true })
  }
}

/**
 * rebase --quit 只收掉 rebase-merge/，停在冲突上时 git 写的 REBASE_HEAD（停在哪次提交）、AUTO_MERGE（冲突那一步合出来的树）、
 * MERGE_MSG（那次提交的说明加「# Conflicts:」）都还在 .git 里（git 2.56 实测）。同步冲突、修回同步前之后库已经好好地在分支上，
 * 这几个留着看上去像「还停在 rebase 中途」（2026-12-09 用户的库就是这样：REBASE_HEAD、AUTO_MERGE 在，其实没在 rebase），
 * 在终端里 git commit 不带 -m 时还会把那句旧说明填进去。没有正在做的 rebase、merge、cherry-pick、revert 时收掉（和 rebase --abort 收的一样）
 */
async function clearRebaseLeftovers(dir: string, f: GitFiles): Promise<void> {
  const gitDir = dirname(f.head)
  if (!existsSync(join(gitDir, 'REBASE_HEAD'))) return
  if (stateOf(f).busy || ['CHERRY_PICK_HEAD', 'REVERT_HEAD', 'MERGE_HEAD'].some((n) => existsSync(join(gitDir, n)))) return
  // 被杀掉的 git 留下的 AUTO_MERGE.lock 这类锁还在（不是这次同步留下的，moveStaleLocks 不动）：收不掉就留着，
  // 它们只是看着像，不挡提交、同步；不能因为这一步让修回同步前整个失败
  try {
    await git(dir, ['update-ref', '-d', 'REBASE_HEAD'])
    if (existsSync(join(gitDir, 'AUTO_MERGE'))) await git(dir, ['update-ref', '-d', 'AUTO_MERGE'])
  } catch (e) {
    if (isLocked(e)) return
    throw e
  }
  await rm(join(gitDir, 'MERGE_MSG'), { force: true })
}

/**
 * 卡住期间改了、同步前那份也和卡住时看到的不一样的文件：三方合（base 卡住时看到的，ours 同步前的，theirs 卡住期间改的）。
 * 笔记（.md）、白板笔迹（.ink）用同步时合并的那一套（@cn/format mergeVaultText：按段、按笔画）；别的文字文件 git merge-file。
 * merged 是合好的对象号（同一处两边都改了的地方留同步前那份）；copy 是要另存成冲突副本的对象号（卡住期间那一版），合得干净时没有
 */
async function mergeStuck(dir: string, path: string, base: string, ours: string, theirs: string): Promise<{ merged: string | null; copy: string | null }> {
  const blob = (text: string) => git(dir, ['hash-object', '-w', '--stdin'], { input: text }).then((s) => s.trim())
  if (/\.(md|ink)$/i.test(path)) {
    const [b, o, t] = await Promise.all([base, ours, theirs].map((x) => git(dir, ['cat-file', 'blob', x])))
    const r = mergeVaultText(path, b!, t!, o!, 'remote')!
    return { merged: await blob(r.text), copy: r.copy === null ? null : await blob(r.copy) }
  }
  const merged = await git(dir, ['merge-file', '--object-id', ours, base, theirs]).then(
    (s) => s.trim(),
    (e) => (e instanceof GitError ? null : Promise.reject(e)),
  )
  return merged ? { merged, copy: null } : { merged: null, copy: theirs }
}

/**
 * 同步的 git 被直接杀掉（断电、强制退出，SIGKILL 收不到）时留下的锁：index.lock、HEAD.lock、AUTO_MERGE.lock、refs/heads/main.lock
 * 这些一直在，之后谁都写不了暂存区、改不了分支，下一次 rebase 也做不下去。
 * 记号上的进程和那个 git 都已经没了（rebaseKind 认过）、锁是这次同步开始以后才有的，就是它留下的：挪进 .git/cn-stale-locks/<时间>/
 * （不删；也不能留在 refs/ 里改个名，git 会把它当成一个分支来读）。
 * 没有记号（0.5.15 以前的同步、终端里被打断的 rebase）时只挪 rebase 自己的锁（REBASE_LOCKS）：别的锁（index.lock、HEAD.lock、
 * 分支的锁）可能是用户自己正在跑的 git，照常报「库里留着一个Git锁文件」，交给人
 */
async function moveStaleLocks(f: GitFiles, mark: SyncMark | null): Promise<void> {
  const gitDir = dirname(f.head)
  const to = join(gitDir, 'cn-stale-locks', String(Date.now()))
  const move = async (lock: string) => {
    const dest = join(to, relative(dirname(gitDir), lock).replace(/[/\\]/g, '__'))
    await mkdir(to, { recursive: true })
    await rename(lock, dest)
  }
  if (!mark) {
    for (const name of REBASE_LOCKS) {
      const lock = join(gitDir, name)
      if (existsSync(lock)) await move(lock)
    }
    return
  }
  const locks = async (d: string, deep: boolean): Promise<string[]> => {
    const items = await readdir(d, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? [] : Promise.reject(e)))
    const out: string[] = []
    for (const e of items) {
      if (e.isFile() && e.name.endsWith('.lock')) out.push(join(d, e.name))
      else if (deep && e.isDirectory()) out.push(...(await locks(join(d, e.name), true)))
    }
    return out
  }
  for (const lock of [...(await locks(gitDir, false)), ...(await locks(f.refs, true))]) {
    const st = await stat(lock).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? null : Promise.reject(e)))
    if (!st || st.mtimeMs < mark.at - 2_000) continue
    await move(lock)
  }
}

/**
 * 只有 rebase、merge、cherry-pick 停下或每一步做完时 git 自己写的那两个引用的锁。修回同步前时这次 rebase 的进程已经没了
 * （rebaseKind 认过、又在提交队里），这两把锁不会是别人正在用的。git rebase 被 SIGTERM 杀在写 AUTO_MERGE 的那一下时会留下
 * AUTO_MERGE.lock（stuck.test「现场」那条约六次一次）：以前没记号时不挪，修回同步前以后下一次同步的 rebase 第一步就写不了 AUTO_MERGE，
 * 同步又失败、退回
 */
const REBASE_LOCKS = ['AUTO_MERGE.lock', 'REBASE_HEAD.lock']

/** 拍快照用的暂存区换成库的暂存区：占着 index.lock 换（别的 git 正占着就报错，下次再修） */
async function takeIndex(from: string, index: string): Promise<void> {
  const lock = `${index}.lock`
  try {
    await (await open(lock, 'wx')).close()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new GitError(`git 正在使用 ${lock}：完成后再修复`, [], `Unable to create '${lock}': File exists.`)
    throw e
  }
  try {
    await rename(from, lock)
    await rename(lock, index)
  } catch (e) {
    await rm(lock, { force: true })
    throw e
  }
}

export interface FileStatus {
  path: string
  /** 两个字母的状态，同 git status --porcelain：' M'、'??'、'A ' 等 */
  code: string
  /** 改名（R）、复制（C）的旧路径 */
  from?: string
}

export async function status(dir: string): Promise<FileStatus[]> {
  await ensureExcludes(dir)
  // 不抢 index.lock：界面随时在查状态，抢了锁会让同时进行的提交、撤回失败
  return parseStatus(await git(dir, STATUS_ARGS))
}

export const STATUS_ARGS = ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all']

/** git status --porcelain=v1 -z 的输出 → 每个文件的状态 */
export function parseStatus(out: string): FileStatus[] {
  const items: FileStatus[] = []
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!
    if (!p) continue
    const code = p.slice(0, 2)
    // 改名时下一段是旧路径
    if (code[0] === 'R' || code[0] === 'C') items.push({ path: p.slice(3), code, from: parts[++i]! })
    else items.push({ path: p.slice(3), code })
  }
  return items
}

/** 别的 git 进程正占着 index.lock */
export const isLocked = (e: unknown) => e instanceof GitError && /index\.lock|Unable to create .*\.lock|another git process/i.test(e.stderr || e.message)

/**
 * 要写 index 的那一步（add、commit）撞上别的 git 进程正占着 index.lock（终端、编辑器、测试里不带 --no-optional-locks 的
 * git status 都会短暂占着，软件自己两处同时提交也会）：等一下这一步再来，最多 6 次（共约 1.8 秒）。
 * 不等的话 add 已经暂存、commit 却失败，暂存的改动就一直挂着没提交（删文件夹后留下「D 写作/冰岛/.gitkeep」）。
 * 只重来撞锁的那一步：add 成功后整段重来，已经暂存的删除再 add 会报「pathspec did not match」。
 * 锁一直不放（上次 git 崩了留下的）照样报错。
 */
/**
 * add、commit 要把改了的文件整个读一遍、压一遍：库里一下子多了几百 MB（导入、拖进一大堆 PDF）时机器忙的话要好几分钟。
 * 以前用默认的 30 秒：超时杀掉、下一轮（自动提交每 10 分钟）从头再来，永远做不完、风扇一直转（2026-11-26 导入卡死）
 */
const WRITE_MS = 20 * 60_000

async function gitLocking(dir: string, args: string[]): Promise<string> {
  for (let i = 0; ; i++) {
    await guardSync(dir)
    try {
      return await git(dir, args, { timeoutMs: WRITE_MS })
    } catch (e) {
      if (!isLocked(e) || i >= 5) throw e
      await new Promise((r) => setTimeout(r, 120 * (i + 1)))
    }
  }
}

/**
 * 提交这一步：查过有要提交的、到真的 commit 之间，软件里另一处提交（自动提交、「现在提交」、AI 那次）可能已经把它们收进去了，
 * git 这时说「nothing to commit」、退出码不是 0。再看一眼还有没有要提交的：没有了就当没有要提交的（返回 false），还有才照样报错
 */
async function commitStep(dir: string, args: string[], pending: () => Promise<boolean>): Promise<boolean> {
  try {
    await gitLocking(dir, args)
    return true
  } catch (e) {
    if (e instanceof GitError && !(await pending())) return false
    throw e
  }
}

/** 正在占着哪个库的提交队（同一段异步调用里再提交不用再排，免得自己等自己） */
const holding = new AsyncLocalStorage<Set<string>>()
const queues = new Map<string, Promise<void>>()

/**
 * 同一个库的提交排队，同一时刻只有一个在 add / commit / 撤回（2026-11-26「AI 这一轮提交没成功」）：
 * 以前自动提交、AI 这一轮结束时的提交、导入的提交各跑各的，你刚 add 完他就把你的改动一起提交走了，
 * 后面的那个照自己的清单再提交时清单对不上。排队的只是提交这一下（几百毫秒），不是谁的整件事
 */
export function withCommitLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const mine = holding.getStore()
  if (mine?.has(dir)) return fn()
  const prev = queues.get(dir) ?? Promise.resolve()
  const run = prev.then(() => holding.run(new Set([...(mine ?? []), dir]), fn))
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  queues.set(dir, tail)
  void tail.then(() => {
    if (queues.get(dir) === tail) queues.delete(dir)
  })
  return run
}

/** 把所有改动提交成一次；没有改动时返回 null */
export function commitAll(dir: string, message: string): Promise<string | null> {
  return withCommitLock(dir, () => commitAllNow(dir, message))
}
async function commitAllNow(dir: string, message: string): Promise<string | null> {
  await ensureReady(dir)
  await ensureExcludes(dir)
  await gitLocking(dir, ['add', '-A'])
  if ((await status(dir)).length === 0) return null
  if (!(await commitStep(dir, ['commit', '-q', '-m', message], async () => (await status(dir)).length > 0))) return null
  return (await git(dir, ['rev-parse', 'HEAD'])).trim()
}

/**
 * 工作区里没提交的都提交，说明按改了什么写：先暂存再看状态，git 才认得出改名（「挪了 1 个文件：a → b」，
 * 不是「新增 1 个文件：b；删除 1 个：a」）。没有要提交的返回 null
 */
export function commitPending(dir: string): Promise<string | null> {
  return withCommitLock(dir, () => commitPendingNow(dir))
}
async function commitPendingNow(dir: string): Promise<string | null> {
  await ensureReady(dir)
  await ensureExcludes(dir)
  await gitLocking(dir, ['add', '-A'])
  const st = await status(dir)
  if (!st.length) return null
  if (!(await commitStep(dir, ['commit', '-q', '-m', describeChanges(st)], async () => (await status(dir)).length > 0))) return null
  return (await git(dir, ['rev-parse', 'HEAD'])).trim()
}

export interface Commit {
  hash: string
  date: string
  subject: string
  files: { path: string; added: number; removed: number }[]
}

/**
 * 软件自己的文件（CN-116）：清单在 @cn/format 的 app-files.ts（扫库也用这一份）。`.canvas-notes/` 下面的全部（首页、左栏、置顶、对话、字幕）、
 * 画布今日的 `.canvas-tasks/`、画布订阅的 `.canvas-feeds/`、各文件夹的 `.首页.json` 和 `.首页模板.json`、空文件夹的 `.gitkeep`，
 * 还有一切 . 开头的（.DS_Store、.obsidian/……）。提交说明不写它们，历史默认不列。白板笔迹（附件/<白板>/笔迹.ink）是用户写的，不算
 */
export function isInternalPath(p: string): boolean {
  return isHiddenPath(p)
}

/**
 * 读历史时排除的路径（git 自己跳过只动了这些的提交，「最近100次」全是用户的改动；混着的提交只列用户的文件）。
 * `.gitkeep` 不排除：新建文件夹那次只有它，历史里列成「课程/ecpc/」一行。别的 . 开头的：. 开头的文件夹里的全部、.DS_Store
 * （pathspec 写不出「. 开头但不是 .gitkeep」，.gitignore 这种单个的隐藏文件照列）
 */
export const HIDE_INTERNAL = [
  '.',
  ...APP_DIRS.map((d) => `:(exclude)${d}`),
  ...APP_FILE_NAMES.filter((n) => n !== '.gitkeep').map((n) => `:(exclude)*/${n}`),
  ':(exclude).*/*',
  ':(exclude)*/.*/*',
  ':(exclude).DS_Store',
  ':(exclude)*/.DS_Store',
]

/** rev：从哪次提交往前数（不给是 HEAD）；paths：只看这些路径（git 的 pathspec，比如 HIDE_INTERNAL） */
export async function log(dir: string, limit = 50, rev?: string, paths?: readonly string[]): Promise<Commit[]> {
  if (rev !== undefined && !/^[0-9a-f]{7,40}$/.test(rev)) throw new Error('提交号不对')
  let out: string
  try {
    out = await git(dir, ['log', `-n${limit}`, '--format=%x1e%H%x1f%aI%x1f%s', '--numstat', '-z', ...(rev ? [rev] : []), ...(paths ? ['--', ...paths] : [])])
  } catch (e) {
    // 还没有任何提交
    if (e instanceof GitError && /does not have any commits|bad default revision/.test(e.stderr)) return []
    throw e
  }
  const commits: Commit[] = []
  for (const rec of out.split('\x1e')) {
    if (!rec.trim()) continue
    // 用了 -z 之后头一行以 \0 结尾
    const nl = rec.search(/[\0\n]/)
    const head = nl === -1 ? rec : rec.slice(0, nl)
    const [hash, date, subject] = head.split('\x1f') as [string, string, string]
    const files: Commit['files'] = []
    const rest = nl === -1 ? '' : rec.slice(nl + 1)
    const parts = rest.split('\0')
    for (let i = 0; i < parts.length; i++) {
      const m = parts[i]!.trimStart().match(/^(\d+|-)\t(\d+|-)\t(.*)$/)
      if (!m) continue
      // 挪了、改了名的：-z 下这一条路径是空的，后面跟着旧路径、新路径两段；记新路径
      let path = m[3]!
      if (!path) {
        path = parts[i + 2] ?? ''
        i += 2
      }
      if (path) files.push({ path, added: m[1] === '-' ? 0 : Number(m[1]), removed: m[2] === '-' ? 0 : Number(m[2]) })
    }
    commits.push({ hash, date, subject, files })
  }
  return commits
}

export async function hasRemote(dir: string): Promise<boolean> {
  return (await git(dir, ['remote'])).trim() !== ''
}

/** 第一个远程仓库的名字和地址；没有远程时是 null */
export async function remote(dir: string): Promise<{ name: string; url: string } | null> {
  const name = (await git(dir, ['remote'])).trim().split('\n')[0]
  if (!name) return null
  return { name, url: (await git(dir, ['remote', 'get-url', name])).trim() }
}

/** 设远程仓库地址：已有就改第一个，没有就加一个叫 origin 的。只改本机配置，不联网 */
export async function setRemote(dir: string, url: string): Promise<void> {
  const u = url.trim()
  if (!u || /\s/.test(u) || u.startsWith('-')) throw new Error('远程地址不对')
  const cur = await remote(dir)
  if (cur) await git(dir, ['remote', 'set-url', cur.name, u])
  else await git(dir, ['remote', 'add', 'origin', u])
}

export interface Identity {
  name: string
  email: string
  /** 写在这个库自己的配置里（.git/config），不是全局的 */
  local: boolean
}

/** 读一项配置；没设返回 null（git config --get 没找到时退出码是 1） */
async function configGet(dir: string, key: string, scope: string[] = []): Promise<string | null> {
  try {
    return (await git(dir, ['config', ...scope, '--get', key])).trim() || null
  } catch (e) {
    if (e instanceof GitError) return null
    throw e
  }
}

/** 提交用的署名（全局、系统、库里哪层设的都算）；名字或邮箱缺一样就是 null */
export async function identity(dir: string): Promise<Identity | null> {
  const [name, email, localName, localEmail] = await Promise.all([
    configGet(dir, 'user.name'),
    configGet(dir, 'user.email'),
    configGet(dir, 'user.name', ['--local']),
    configGet(dir, 'user.email', ['--local']),
  ])
  if (!name || !email) return null
  return { name, email, local: !!(localName && localEmail) }
}

/** 给这个库设署名（只写 .git/config，不碰全局） */
export async function setIdentity(dir: string, name: string, email: string): Promise<void> {
  const n = name.trim()
  const m = email.trim()
  if (!n || /[<>\n]/.test(n)) throw new Error('名字不能空着，也不能有尖括号')
  if (!/^[^\s<>@]+@[^\s<>@]+$/.test(m)) throw new Error('邮箱要写成「名字@地方」的样子')
  await git(dir, ['config', '--local', 'user.name', n])
  await git(dir, ['config', '--local', 'user.email', m])
}

/**
 * 这台 Mac 上 git 没有署名（新 Mac 常见：全局、库里都没设）时，所有提交都会报「作者身份未知」。
 * 缺哪样就在这个库里补哪样（fallback 是软件猜的名字和邮箱），返回补了什么；已经有就什么都不做、返回 null
 */
export async function ensureIdentity(dir: string, fallback: { name: string; email: string }): Promise<{ name?: string; email?: string } | null> {
  const [name, email] = await Promise.all([configGet(dir, 'user.name'), configGet(dir, 'user.email')])
  if (name && email) return null
  const set: { name?: string; email?: string } = {}
  if (!name) await git(dir, ['config', '--local', 'user.name', (set.name = fallback.name)])
  if (!email) await git(dir, ['config', '--local', 'user.email', (set.email = fallback.email)])
  return set
}

/**
 * 只动了软件自己的文件时，这一处的人话（「修改左栏设置」「修改「ecp」的首页」「新建文件夹：课程/ecpc」）。
 * 2026-12-10 照家族词表改过（以前写「改了左栏设置」「记了提醒」「同步了订阅和已读」）：旧提交照旧显示；
 * 认提交是不是只动了软件自己的文件看的是改了哪些文件（isInternalPath），不认这几句话，新旧两种都一样认
 */
function internalSay(f: FileStatus): string {
  const p = f.path
  const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
  const last = dir.slice(dir.lastIndexOf('/') + 1)
  const base = p.slice(p.lastIndexOf('/') + 1)
  if (base === '.gitkeep') return f.code.includes('D') ? `删除文件夹：${dir}` : `新建文件夹：${dir}`
  if (base === '.首页.json') return `修改「${last}」的首页`
  if (base === '.首页模板.json') return `修改「${last}」的首页模板`
  if (p === '.canvas-notes/左栏.json') return '修改左栏设置'
  if (p === '.canvas-notes/置顶.json') return '修改置顶'
  if (p === '.canvas-notes/首页.json') return '修改首页'
  if (p === '.canvas-notes/anki.json') return '记录送进 Anki 的疑惑'
  if (p.startsWith('.canvas-notes/对话/')) return '保存 AI 对话'
  if (p === '.canvas-notes/梦游/时间线.json') return '更新梦游时间线'
  if (p === '.canvas-notes/梦游/待定.json') return '更新梦游待定'
  if (p.startsWith('.canvas-notes/字幕/')) return '保存字幕'
  if (p.startsWith('.canvas-tasks/提醒/')) return '记录提醒'
  if (p.startsWith('.canvas-feeds/')) return '同步订阅和已读'
  return '修改应用设置'
}

/**
 * 提交说明：「更新 3 个文件：所思所想、旅行、收件箱/2026-11-15 1403」；新加的写「新增」，删掉的写「删除」，
 * 挪走的（这边删了、别处新加了同名的）写「移动 1 个：删测/丁 → 写作/丁」；几样都有时按 更新、新增、移动、删除 分开写，
 * 第一样写「个文件」（「更新 2 个文件：甲、乙；删除 1 个：丙」）。
 * 软件自己的文件（isInternalPath）不写进说明、不算个数；只动了它们时写人话「修改左栏设置」（CN-116）
 */
export function describeChanges(all: FileStatus[]): string {
  const files = all.filter((f) => !isInternalPath(f.path))
  if (!files.length) return [...new Set(all.map(internalSay))].join('；')
  const name = (p: string) => p.replace(/\.md$/i, '')
  const list = (fs: string[]) => fs.slice(0, 3).join('、') + (fs.length > 3 ? ' 等' : '')
  const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)
  const isNew = (f: FileStatus) => f.code === '??' || f.code[0] === 'A'
  const gone = files.filter((f) => f.code.includes('D'))
  const added = files.filter((f) => !f.code.includes('D') && isNew(f))
  // 挪走：这边删了、别处新加了同名的（或者 git 自己认出的改名）
  const moves: string[] = files.filter((f) => f.code[0] === 'R' && f.from).map((f) => `${name(f.from!)} → ${name(f.path)}`)
  const paired = new Set<FileStatus>()
  for (const g of gone) {
    const to = added.find((a) => !paired.has(a) && base(a.path) === base(g.path))
    if (!to) continue
    paired.add(g).add(to)
    moves.push(`${name(g.path)} → ${name(to.path)}`)
  }
  const groups: [string, string[]][] = [
    ['更新', files.filter((f) => !f.code.includes('D') && !isNew(f) && f.code[0] !== 'R').map((f) => name(f.path))],
    ['新增', added.filter((f) => !paired.has(f)).map((f) => name(f.path))],
    ['移动', moves],
    ['删除', gone.filter((f) => !paired.has(f)).map((f) => name(f.path))],
  ]
  return groups
    .filter(([, fs]) => fs.length)
    .map(([what, fs], i) => `${what} ${fs.length} 个${i === 0 ? '文件' : ''}：${list(fs)}`)
    .join('；')
}

/** 从 since 起的提交数 */
export async function countCommitsSince(dir: string, since: Date): Promise<number> {
  try {
    return Number((await git(dir, ['rev-list', '--count', `--since=${since.toISOString()}`, 'HEAD'])).trim())
  } catch (e) {
    if (e instanceof GitError && /unknown revision|ambiguous argument 'HEAD'/.test(e.stderr)) return 0
    throw e
  }
}

// ---------- 同步（task-urq7b）：在内存里把本机的提交接到远程后面，最后只动变了的文件 ----------
//
// 规则全文 ~/.dispatch/run/cn-dispatcher/queue/urq7b-sync-spec.md（电脑和 iPad 共用）。以前用 git rebase：它先把工作区整个换成远程那一版，
// 一个个重放，合不上（md 只要 Git 按行合不上就算，哪怕两边改的是挨着的两行）再整个换回同步前，两边不一样的文件全被写了两遍，
// 修改时间都变了：文件监听以为全变了，搜索按「修改时间 + 大小」认文件，全部重算（用户看到「一同步失败就建一遍索引」）；
// 一处合不上整库退回，用户的库 13 天没同步上；每次退回还在 refs/canvas-notes/ 下记 4 个备份。
// 现在：git merge-tree 在内存里一个个接，合不上的文件按 @cn/format 的 mergeForSync 合（md 按段按句、ink 按笔画编号），
// 真冲突留副本和记录（.canvas-notes/冲突/），别的照常同步；全算完才动工作区，只写两版之间真变了的文件；失败一个文件都不写。

/** 同步出的一个真冲突：原处、副本、记录在库里的路径 */
export interface SyncConflict {
  kind: ConflictKind
  path: string
  copy: string
  record: string
}

export type SyncResult = { kind: 'no-remote' } | { kind: 'ok'; committed: string | null; pulled: number; pushed: boolean; conflicts: SyncConflict[] }

export type PullResult = { kind: 'no-remote' } | { kind: 'ok'; committed: string | null; pulled: number; conflicts: SyncConflict[] }

export interface PullOptions extends GitOptions {
  /** 这台设备叫什么（副本名、冲突记录里写）：Mac 上一律 Mac */
  device?: string
  /** 这台设备的编号（冲突记录 copyFrom.deviceId）：两台都叫 Mac 时认哪边是这台（审查第 8 条） */
  deviceId?: string
  /** 同步走到哪一步了（界面底栏写「正在同步」「正在推送 · 45%」）：开始推时说一次 push，推的途中量到字节数时带上传了多少 */
  onStep?(s: { step: 'push'; sent?: number; total?: number }): void
  /** 先提交本地改动时留着不提交的（后台子 Agent 正在写的，它做完单独提交）；不给是全提交 */
  keep?(path: string): boolean
}

/** 读 git 输出的原始字节（笔记可能不是 UTF-8，图片、PDF 更不是） */
function gitBytes(cwd: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const g = gitEnv()
    execFile(g.file, ['-c', 'core.quotepath=false', ...args], { cwd, env: g.env, encoding: 'buffer', maxBuffer: 1024 * 1024 * 1024, timeout: WRITE_MS }, (err, stdout, stderr) => {
      if (err) reject(new GitError(`git ${args[0]} 失败：${stderr.toString().trim() || err.message}`, args, stderr.toString()))
      else resolve(stdout)
    })
  })
}

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const ZERO = '0'.repeat(40)

interface Entry {
  mode: string
  sha: string
}

/** 某次提交里某个路径的文件（模式、对象号）；没有是 null */
async function entryAt(dir: string, rev: string, path: string): Promise<Entry | null> {
  const out = await git(dir, ['ls-tree', '-z', '--full-tree', rev, '--', path])
  for (const e of out.split('\0')) {
    const tab = e.indexOf('\t')
    if (tab < 0 || e.slice(tab + 1) !== path) continue
    const [mode, type, sha] = e.slice(0, tab).split(' ')
    if (type === 'blob') return { mode: mode!, sha: sha! }
  }
  return null
}

const readBlob = (dir: string, sha: string) => gitBytes(dir, ['cat-file', 'blob', sha])
const writeBlob = (dir: string, data: Uint8Array | string) => git(dir, ['hash-object', '-w', '--stdin'], { input: data }).then((s) => s.trim())

/** 合一个两边都改了的文件的结果：sha null 是删掉；real 是真冲突（keep 放原处，copy 是本机那一版） */
interface Decided {
  sha: string | null
  mode: string
  real: { type: ConflictKind; copy: string } | null
}

/**
 * 两边都改了的一个文件（base 分叉点、local 本机、remote 远程，都是对象）：照规则文件第二节合。
 * md、ink 交给 @cn/format 的 mergeForSync；别的文字文件 git merge-file 按行合；合不上、二进制：原处远程的，副本本机的
 */
async function decide(dir: string, path: string, base: Entry | null, local: Entry | null, remote: Entry | null): Promise<Decided> {
  const mode = (remote ?? local ?? base)!.mode
  if (local?.sha === remote?.sha) return { sha: local?.sha ?? null, mode, real: null }
  // 一边删了、一边改了：留改过的
  if (!local) return { sha: remote!.sha, mode, real: null }
  if (!remote) return { sha: local.sha, mode, real: null }
  // 应用的状态文件（读到哪、书桌、左栏……）：按条合，从不算冲突、不出副本（@cn/format state-merge.ts）
  if (isStateFile(path)) {
    const [b, l, r] = await Promise.all([base ? readBlob(dir, base.sha) : null, readBlob(dir, local.sha), readBlob(dir, remote.sha)])
    const m = mergeStateFile(path, b, l, r)
    return { sha: m ? await writeBlob(dir, m) : null, mode, real: null }
  }
  if (/\.(md|ink)$/i.test(path)) {
    const [b, l, r] = await Promise.all([base ? readBlob(dir, base.sha) : null, readBlob(dir, local.sha), readBlob(dir, remote.sha)])
    const m = mergeForSync(path, b, l, r)
    if (m?.kind === 'take') return { sha: m.data ? await writeBlob(dir, m.data) : null, mode, real: null }
    if (m?.kind === 'conflict') return { sha: await writeBlob(dir, m.keep), mode, real: { type: m.type, copy: await writeBlob(dir, m.copy) } }
  }
  if (base) {
    const merged = await git(dir, ['merge-file', '--object-id', remote.sha, base.sha, local.sha]).then(
      (s) => s.trim(),
      (e) => (e instanceof GitError ? null : Promise.reject(e)),
    )
    if (merged) return { sha: merged, mode, real: null }
  }
  return { sha: remote.sha, mode, real: { type: 'file', copy: local.sha } }
}

/**
 * 读到哪.json 要跟着同步（规则第十一节，iPad / iPhone 也读，网页「对着看」读到哪也在里面）：2026-11-23 ParaRead 联动时把它写进了
 * .git/info/exclude（那时只有 PDF 读到哪，换电脑靠笔记属性），和后来定的规则对不上，从没提交过它的库里它根本不同步。
 * 画布笔记、ParaRead 写它时顺手把那一行去掉（复查第 7 条）。.git 是文件（工作副本）时不管
 */
export function unexcludeReadAt(root: string): void {
  const gitDir = join(root, '.git')
  if (!existsSync(gitDir) || !statSync(gitDir).isDirectory()) return
  const ex = join(gitDir, 'info', 'exclude')
  if (!existsSync(ex)) return
  const cur = readFileSync(ex, 'utf8')
  const lines = cur.split('\n')
  const line = `/${READ_AT_FILE}`
  if (!lines.includes(line)) return
  atomicWriteSync(ex, lines.filter((l) => l !== line).join('\n'))
}

/** 文字里有 git 的冲突标记（<<<<<<< / ======= / >>>>>>> 三样都在，行首；改名时 git 会用更长的 8 个） */
export function hasConflictMarkers(text: string): boolean {
  return /^<{7,}(?: |$)/m.test(text) && /^={7,}\r?$/m.test(text) && /^>{7,}(?: |$)/m.test(text)
}

/** 一棵树改几个路径（sha null 是删掉），返回新树 */
async function patchTree(dir: string, f: GitFiles, tree: string, put: { path: string; mode: string; sha: string | null }[]): Promise<string> {
  if (!put.length) return tree
  const index = `${f.index}.cn-sync-${process.pid}`
  const env = { env: { GIT_INDEX_FILE: index } }
  try {
    await git(dir, ['read-tree', tree], env)
    const info = put.map((p) => (p.sha ? `${p.mode} ${p.sha}\t${p.path}` : `0 ${ZERO}\t${p.path}`))
    await git(dir, ['update-index', '-z', '--index-info'], { ...env, input: info.join('\0') + '\0' })
    return (await git(dir, ['write-tree'], env)).trim()
  } finally {
    await rm(index, { force: true })
  }
}

interface CommitMeta {
  hash: string
  parent: string | null
  name: string
  email: string
  date: string
  message: string
}

/** 这几次提交的作者、时间、说明、第一个父提交（一次 git log 读完） */
async function commitMetas(dir: string, hashes: string[]): Promise<CommitMeta[]> {
  if (!hashes.length) return []
  const out = await git(dir, ['log', '--no-walk=unsorted', '--stdin', '--format=%H%x00%P%x00%an%x00%ae%x00%ad%x00%B%x01', '--date=raw'], { input: hashes.join('\n') + '\n', timeoutMs: WRITE_MS })
  return out
    .split('\x01')
    .map((s) => s.replace(/^\n/, ''))
    .filter(Boolean)
    .map((s) => {
      const [hash, parents, name, email, date, ...rest] = s.split('\0')
      return { hash: hash!, parent: parents!.split(' ')[0] || null, name: name!, email: email!, date: date!, message: rest.join('\0').replace(/\n+$/, '') }
    })
}

/** 两次提交之间：b 是不是 a 的祖先（或就是 a） */
async function contains(dir: string, a: string, b: string): Promise<boolean> {
  return Number((await git(dir, ['rev-list', '--count', `${a}..${b}`])).trim()) === 0
}

/** 工作区在写的时候本机又改了要换的文件（编辑器刚存）：这一次不换，重新提交、重新算 */
class WorktreeMoved extends GitError {}

/**
 * 同步开始算（integrate 一开头）就在 .git 里记一笔（谁在同步、同步前在哪，after 先空着）：画布今日、ParaRead、画布订阅这些别的进程、
 * 退出前那次提交这时都不提交（GitBusyError syncing、busyNowSync），不然它们在「暂存区、工作区已经换成同步后，分支还在同步前」时提交，
 * 会把远程的改动当成本机改动记下来（审查第 5 条）。返回收尾用的（删记号）
 */
async function markSync(dir: string, f: GitFiles, branch: string, before: string | null): Promise<SyncMark> {
  const mark: SyncMark = { pid: process.pid, since: procSince, branch, before, after: '', at: Date.now() }
  await atomicWrite(f.mark, JSON.stringify(mark))
  syncing.add(dir)
  return mark
}
async function unmarkSync(dir: string, f: GitFiles): Promise<void> {
  syncing.delete(dir)
  await rm(f.mark, { force: true })
}

/**
 * 工作区、暂存区从 from 换成 to，分支挪过去。只写两版之间不一样的文件（read-tree -m -u 两棵树：没变的文件一个字节不碰、修改时间不变）；
 * 本机没提交的改动在不相干的文件上照留着，在要换的文件上就不换、报 WorktreeMoved。
 * 换之前记号补上 after（换成哪次），正在写的那个 git 的进程号也记上：被杀在换工作区途中（断电、强制退出），下次谁先 ensureReady
 * 谁照这一笔把换了一半的工作区补完、把分支挪过去（finishApply）。换之前分支要还在 from：算的这一会儿别的进程提交了（不该有，
 * 记号挡着；终端里的 git 挡不住），这次不换，重新提交、重新算（WorktreeMoved）
 */
/** 正在换工作区的库（applySync 从查分支到挪完分支）：whileApplying 等它 */
const applyingNow = new Map<string, Promise<void>>()

/**
 * 编辑器存盘前等这一下（审查第 7 条）：同步正在换工作区时，git 先查过文件没动、稍后才删掉旧的写新的，存盘落在这两步之间时
 * 刚存的字会被远程那一版盖掉，编辑器还以为存上了。等换完再存：盘上已经是远程那一版，存盘的「先比后写」对不上，
 * 照外部改动交给编辑器合（Vault.write），不丢字
 */
export function whileApplying(dir: string): Promise<void> {
  return applyingNow.get(dir) ?? Promise.resolve()
}

async function applySync(dir: string, f: GitFiles, mark: SyncMark, to: string): Promise<void> {
  let done!: () => void
  applyingNow.set(dir, new Promise<void>((r) => (done = r)))
  try {
    await applySyncNow(dir, f, mark, to)
  } finally {
    applyingNow.delete(dir)
    done()
  }
}
async function applySyncNow(dir: string, f: GitFiles, mark: SyncMark, to: string): Promise<void> {
  const { branch, before: from } = mark
  if ((await revParse(dir, `refs/heads/${branch}`)) !== from) throw new WorktreeMoved('同步计算合并时分支被其他程序移动', [], '')
  mark.after = to
  await atomicWrite(f.mark, JSON.stringify(mark))
  // 写工作区的那个 git 的进程号记进记号：软件被杀了它可能还在写，别的进程、下次打开时看它还在不在跑。
  // 等这一笔写完再往下走（不然 read-tree 很快时，它会在收尾删掉记号之后才落盘，留下一个永远「有人在同步」的记号）
  let noted: Promise<void> = Promise.resolve()
  try {
    await git(dir, ['read-tree', '-m', '-u', from ?? EMPTY_TREE, to], {
      timeoutMs: 0,
      onSpawn: (pid) => void (noted = atomicWrite(f.mark, JSON.stringify({ ...mark, git: pid, gitSince: Date.now() }))),
    })
  } catch (e) {
    await noted
    if (e instanceof GitError && /not uptodate|would be overwritten|Entry .* not uptodate/i.test(e.stderr)) throw new WorktreeMoved('同步时本机正好改了要换的文件', e.args, e.stderr)
    throw e
  }
  await noted
  await git(dir, ['update-ref', '-m', '同步', `refs/heads/${branch}`, to, from ?? ZERO])
  if (!(await git(dir, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')).trim()) await git(dir, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
}

/** 记号上的同步还有人在做：这个进程自己正在同步，或者记它的进程、它起的写工作区的 git 还在跑 */
async function markLive(dir: string, m: SyncMark): Promise<boolean> {
  if (m.pid === process.pid && Math.abs(m.since - procSince) < 3_000) return syncing.has(dir)
  if (m.git && (await running(m.git, m.gitSince ?? 0))) return true
  return running(m.pid, m.since)
}

/**
 * 记它的进程已经没了：谁来收拾。两个进程（画布笔记刚重开、画布今日正好来提交）同时看到时只能一个做：
 * 占着 .git/canvas-notes-sync.claim（open wx，里面写占着它的进程号和起来的时间）重读一遍记号、确认还是没人做，
 * 把记号上的进程换成自己再放开。返回换好的记号和原来的记号（收拾失败时还原用）；别人刚收拾完（记号没了）是 null；别人正在收拾报 syncing。
 * 占位文件留下了（占着它的进程被杀在这几行里）：按里面的进程号认，进程没了才算没人占（以前按 60 秒算，两个进程同时认定超时、
 * 都去删，会两个一起收拾：复查第 8 条）。认定没人占的那个先把它换名挪开，挪开的要还是刚才读到的那份才接着占；
 * 两边挪的不是同一份（别人抢先占了新的）就还回去、报 syncing
 */
async function claimMark(dir: string, f: GitFiles): Promise<{ mine: SyncMark; orig: SyncMark } | null> {
  const claim = `${f.mark.replace(/\.json$/, '')}.claim`
  let fh
  for (let i = 0; ; i++) {
    try {
      fh = await open(claim, 'wx')
      await fh.writeFile(JSON.stringify({ pid: process.pid, since: procSince }))
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || i > 0) throw (e as NodeJS.ErrnoException).code === 'EEXIST' ? busyError('syncing') : e
      const seen = await readText(claim)
      const who = (() => {
        try {
          return JSON.parse(seen) as { pid: number; since: number }
        } catch {
          return null
        }
      })()
      // 刚 open 还没写进程号的那一下读到空的：当有人占着
      if (!who || (await running(who.pid, who.since))) throw busyError('syncing')
      const away = `${claim}.dead-${process.pid}-${Date.now()}`
      try {
        await rename(claim, away)
      } catch (e2) {
        if ((e2 as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw e2
      }
      if ((await readText(away)) !== seen) {
        await rename(away, claim).catch(() => undefined)
        throw busyError('syncing')
      }
      await rm(away, { force: true })
    }
  }
  try {
    const raw = await readText(f.mark)
    if (!raw) return null
    const m = JSON.parse(raw) as SyncMark
    if (await markLive(dir, m)) throw busyError('syncing')
    const mine: SyncMark = { pid: process.pid, since: procSince, branch: m.branch, before: m.before, ...(m.after !== undefined ? { after: m.after } : {}), at: m.at }
    await atomicWrite(f.mark, JSON.stringify(mine))
    return { mine, orig: m }
  } finally {
    await fh.close()
    await rm(claim, { force: true })
  }
}

/** 工作区里一个文件现在是什么：没有（null）、是文件夹、或者它的对象号（同 git hash-object）和大小 */
async function worktreeBlob(abs: string): Promise<null | 'dir' | 'link' | { sha: string; size: number; mtime: number }> {
  const st = await lstat(abs).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' || e.code === 'ENOTDIR' ? null : Promise.reject(e)))
  if (!st) return null
  if (st.isDirectory()) return 'dir'
  if (st.isSymbolicLink()) return 'link'
  const h = createHash('sha1').update(`blob ${st.size}\0`)
  const fh = await open(abs, 'r')
  try {
    for await (const chunk of fh.createReadStream()) h.update(chunk as Buffer)
  } finally {
    await fh.close().catch(() => undefined)
  }
  return { sha: h.digest('hex'), size: st.size, mtime: st.mtimeMs }
}
/** 内容的 sha1（不带 blob 头），和 blobDigest 比：工作区那份是不是这个对象的开头 */
async function fileDigest(abs: string): Promise<string> {
  const h = createHash('sha1')
  const fh = await open(abs, 'r')
  try {
    for await (const chunk of fh.createReadStream()) h.update(chunk as Buffer)
  } finally {
    await fh.close().catch(() => undefined)
  }
  return h.digest('hex')
}

/**
 * 被杀在换工作区途中（read-tree -m -u 写到一半，断电、强制退出）留下的：暂存区还是 before、分支还在 before，
 * 前面的文件已经是 after 那一版、正在写的那个只写了开头、后面的还是 before 那一版。照两版之间要换的每个文件看硬盘上现在是什么：
 * - 已经是 after 那一版：不动；
 * - 不见了、还是 before 那一版、是 after 那一版的开头（写了一半的）：换成 after 那一版；after 里删了的删掉。
 *   「写了一半」还要看修改时间：不晚于 git 被杀前最后写的那一会儿（已经写好的文件、记号里最晚的修改时间）10 秒。
 *   被杀以后、下次打开以前用户在别的编辑器里把它删短、正好删成新版的开头（复查 C2）：修改时间晚得多，算用户改的，不换回去；
 * - 别的（这一会儿编辑器正好存了一次）：和同步后那版三方合（底是同步前那版，同修回同步前的 mergeStuck），合好的写回原处，
 *   合不上的地方留同步后那版、编辑器存的那份另存冲突副本；after 里删了的留着改过的。下次提交照常提交，一个字不丢，也不把远程的改动改回去。
 * 暂存区换成 after（两棵树的 read-tree -m -i：没变的文件照用原来的文件信息，不用整个库再读一遍）。返回换了、合了、另存的路径
 */
async function repairWorktree(dir: string, before: string | null, after: string, markedAt: number): Promise<{ wrote: string[]; kept: string[]; copies: string[] }> {
  const from = before ?? EMPTY_TREE
  const items = parseRaw(await git(dir, ['diff-tree', '-r', '-z', '--raw', '--no-renames', from, after], { timeoutMs: WRITE_MS }))
  const wrote: string[] = []
  const dropped: string[] = []
  const kept: string[] = []
  const merges: { path: string; merged: string; copy: string | null }[] = []
  const seen = await Promise.all(items.map(async (e) => (e.srcMode === '160000' || e.dstMode === '160000' ? null : await worktreeBlob(join(dir, e.path)))))
  // git 被杀前最后写的那一会儿：已经写成 after 那一版的文件、记号里最晚的修改时间
  let lastWrite = markedAt
  items.forEach((e, i) => {
    const w = seen[i]
    if (w && typeof w === 'object' && w.sha === e.dst) lastWrite = Math.max(lastWrite, w.mtime)
  })
  for (const [i, e] of items.entries()) {
    if (e.srcMode === '160000' || e.dstMode === '160000') continue
    const src = NO_OBJECT.test(e.src) ? null : e.src
    const dst = NO_OBJECT.test(e.dst) ? null : e.dst
    const abs = join(dir, e.path)
    const w = seen[i]!
    if (w === null) {
      if (dst) wrote.push(e.path)
      continue
    }
    if (w === 'dir' || w === 'link') {
      if (dst) kept.push(e.path)
      continue
    }
    if (w.sha === dst) continue
    if (w.sha === src) {
      if (dst) wrote.push(e.path)
      else dropped.push(e.path)
      continue
    }
    // 写了一半的：after 那一版的开头（git 先删掉旧文件、再从头往后写新的）
    if (dst && w.mtime <= lastWrite + 10_000 && (await blobDigest(dir, dst, w.size)) === (await fileDigest(abs))) {
      const full = Number((await git(dir, ['cat-file', '-s', dst])).trim())
      if (w.size < full) {
        wrote.push(e.path)
        continue
      }
    }
    kept.push(e.path)
    if (dst) {
      const theirs = (await git(dir, ['hash-object', '-w', '--', e.path])).trim()
      const m = src ? await mergeStuck(dir, e.path, src, dst, theirs) : { merged: null, copy: theirs }
      merges.push({ path: e.path, merged: m.merged ?? dst, copy: m.copy })
    }
  }
  // 暂存区换成 after：-i 不看工作区（写了一半的文件这时还对不上，不加 -i 会报 not uptodate）。暂存区不是 before（很少见）就整个读 after
  try {
    await git(dir, ['read-tree', '-m', '-i', from, after], { timeoutMs: WRITE_MS })
  } catch (e) {
    if (!(e instanceof GitError)) throw e
    await git(dir, ['read-tree', after], { timeoutMs: WRITE_MS })
  }
  if (wrote.length) await git(dir, ['checkout-index', '-f', '-q', '-z', '--stdin'], { input: wrote.join('\0') + '\0', timeoutMs: 0 })
  for (const p of dropped) await rm(join(dir, p), { force: true })
  const copies: string[] = []
  const now = new Date()
  // 先写冲突副本、再写合好的（复查第 8 条）：收拾到一半又被杀，原处还是编辑器存的那份，下次照样再合一次（最多多一份一样的副本），
  // 不会出现「合好的写下了、副本还没写」那一下编辑器存的字只剩在没人引用的对象里
  for (const m of merges) {
    if (m.copy) {
      const slash = m.path.lastIndexOf('/')
      let copy = ''
      for (let n = 1; !copy || existsSync(join(dir, copy)); n++) copy = m.path.slice(0, slash + 1) + conflictCopyName(m.path.slice(slash + 1), now, n)
      await atomicWrite(join(dir, copy), await readBlob(dir, m.copy))
      copies.push(copy)
    }
    await atomicWrite(join(dir, m.path), await readBlob(dir, m.merged))
  }
  await git(dir, ['update-index', '-q', '--refresh'], { exitOk: [1], timeoutMs: WRITE_MS })
  return { wrote, kept, copies }
}

/**
 * 记号上的同步，记它的进程已经没了（claimMark 换成了这个进程）：
 * - after 是空的（被杀在内存里算的时候）：一个文件都没写，删掉记号就好；
 * - 分支还在 before：被杀在换工作区途中或刚换完。被杀的 git 留下的锁（index.lock 这些，记号以后才有的）挪进 .git/cn-stale-locks/，
 *   换了一半的工作区补完（repairWorktree），分支挪到 after。不补的话下次提交会把写了一半的文件、把远程的改动当成本机改动提交（审查第 3 条）；
 * - 分支已经在 after：只差删记号。
 * 分支既不在 before 也不在 after（有人在终端里动过）：不动工作区，删掉记号
 */
async function finishApply(dir: string, f: GitFiles, m: SyncMark, markedAt: number): Promise<void> {
  await moveStaleLocks(f, m)
  if (m.after && m.branch) {
    const ref = `refs/heads/${m.branch}`
    const head = await revParse(dir, ref)
    if (head === m.before) {
      await repairWorktree(dir, m.before, m.after, markedAt)
      await git(dir, ['update-ref', '-m', '同步（接着做完上次被打断的）', ref, m.after, m.before ?? ZERO])
    }
    if ((head === m.before || head === m.after) && !(await git(dir, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')).trim()) await git(dir, ['symbolic-ref', 'HEAD', ref])
  }
  // 算合并时用的临时暂存区（patchTree）
  const gitDir = dirname(f.index)
  for (const n of await readdir(gitDir)) if (n.startsWith(`${basename(f.index)}.cn-sync-`) && n !== `${basename(f.index)}.cn-sync-${process.pid}`) await rm(join(gitDir, n), { force: true })
  await rm(f.mark, { force: true })
}

/**
 * .git 里有这一版同步的记号（带 after 键）：有人正在同步（这个进程或别的进程）就报 syncing、等一会儿；
 * 记它的进程已经没了就占下来照记号收拾完（finishApply）。以前版本 rebase 时记的（没有 after）不在这里管，rebaseKind 看
 */
async function settleApply(dir: string, f: GitFiles): Promise<void> {
  const raw = await readText(f.mark)
  if (!raw) return
  const m = JSON.parse(raw) as SyncMark
  if (m.after === undefined) {
    // 0.5.16 以前 rebase 那版的记号（版本 6，复查 C3）。库还停在 rebase 上：交给 rebaseKind / recoverNow（修回同步前）；
    // 不在 rebase 上：rebase 已经做完、旧版死在删记号以前。记它的进程还在跑（旧版正在同步）就等它，没了就把它留下的锁挪走、删掉记号
    if (stateOf(f).busy) return
    if (await markLive(dir, m)) throw busyError('syncing')
    await moveStaleLocks(f, m)
    await rm(f.mark, { force: true })
    return
  }
  if (await markLive(dir, m)) throw busyError('syncing')
  // 收拾要用 read-tree -m -i、merge-file --object-id：画布今日、ParaRead、画布订阅用的系统 git 不够新就不抢，留给画布笔记（自带 2.56）
  try {
    await needGitVersion(dir)
  } catch (e) {
    throw new GitError(`上次同步被打断，库要先收拾一下才能提交；${(e as Error).message.replace(/：没有同步、没有改动库。.*$/, '')}，收拾不了。打开画布笔记会自动收拾`, [], '')
  }
  // 记号最后一次写下的时间（换工作区那一下、记写工作区的 git 那一下）：认「写了一半」时用。占下记号会改写它，先记下
  const markedAt = m.failed?.markedAt ?? (await stat(f.mark).catch(() => null))?.mtimeMs ?? m.at
  const c = await claimMark(dir, f)
  if (!c) return
  syncing.add(dir)
  try {
    await finishApply(dir, f, c.mine, markedAt)
  } catch (e) {
    // 收拾失败（复查 C1）：记号还给原来那个已经没了的进程，记下为什么失败；别的程序见到它不报「正在同步」，自己再试、报真正的原因
    await atomicWrite(f.mark, JSON.stringify({ ...c.orig, failed: { by: process.pid, at: Date.now(), why: String((e as Error).message).slice(0, 300), markedAt } }))
    throw e
  } finally {
    syncing.delete(dir)
  }
}

/** 一次提交里改了名、挪了地方的文件（git 认改名）：旧路径 → 新路径（撤回 AI 挪动以后，本机记着的读 PDF 进度跟回去） */
export async function renamesIn(dir: string, hash: string): Promise<Map<string, string>> {
  if (!/^[0-9a-f]{7,40}$/.test(hash)) throw new Error('提交号不对')
  return renamesBetween(dir, `${hash}^`, hash)
}

/** a → b 之间改了名的文件（git 认改名，同 merge-tree 的默认）：旧路径 → 新路径 */
async function renamesBetween(dir: string, a: string, b: string): Promise<Map<string, string>> {
  const parts = (await git(dir, ['diff-tree', '-r', '-z', '-M', '--name-status', '--diff-filter=R', a, b], { timeoutMs: WRITE_MS })).split('\0')
  const out = new Map<string, string>()
  for (let i = 0; i + 2 < parts.length; i += 3) if (parts[i]!.startsWith('R')) out.set(parts[i + 1]!, parts[i + 2]!)
  return out
}

/**
 * from → to 一路上的改名，一次提交一次提交地接（只看第一个父提交那条线）：分叉点时叫什么 → 现在叫什么（final），
 * 路上用过的每个名字 → 分叉点时叫什么（origin）。只比两头会漏：改了一句又改了名，两头比相似度不到一半，git 认不出是改名（审查第 1 条 B2）。
 * 两头比认出来、一路上没认出来的（改名在合并提交里）也补上
 */
async function renameChain(dir: string, from: string, to: string): Promise<{ final: Map<string, string>; origin: Map<string, string> }> {
  const final = new Map<string, string>()
  const origin = new Map<string, string>()
  const parts = (await git(dir, ['log', '--reverse', '--first-parent', '-M', '--diff-filter=R', '--name-status', '-z', '--format=%x01', `${from}..${to}`], { timeoutMs: WRITE_MS })).split('\0')
  for (let i = 0; i < parts.length; i++) {
    if (!/^R\d*$/.test(parts[i]!.replace(/^\n+/, ''))) continue
    const [o, n] = [parts[i + 1]!, parts[i + 2]!]
    i += 2
    const root = origin.get(o) ?? o
    origin.set(n, root)
    final.set(root, n)
  }
  for (const [o, n] of await renamesBetween(dir, from, to)) {
    if (final.has(o) || origin.has(n)) continue
    final.set(o, n)
    origin.set(n, o)
  }
  return { final, origin }
}

/**
 * 把本机的提交在内存里接到远程那头（upstream）后面，再换工作区（applySync）。在提交队里调。返回拉下了几次、真冲突。
 * 一开头就在 .git 里记一笔（markSync），算完、换完（或失败）删掉
 */
async function integrate(dir: string, f: GitFiles, branch: string, upstream: string, opts: PullOptions): Promise<{ pulled: number; conflicts: SyncConflict[] }> {
  const local = await revParse(dir, 'HEAD')
  if (local && (await contains(dir, local, upstream))) return { pulled: 0, conflicts: [] }
  const mark = await markSync(dir, f, branch, local)
  try {
    return await integrateMarked(dir, f, mark, local, upstream, opts)
  } finally {
    await unmarkSync(dir, f)
  }
}

async function integrateMarked(dir: string, f: GitFiles, mark: SyncMark, local: string | null, upstream: string, opts: PullOptions): Promise<{ pulled: number; conflicts: SyncConflict[] }> {
  const pulled = Number((await git(dir, ['rev-list', '--count', local ? `${local}..${upstream}` : upstream])).trim())
  // 只落后：快进
  if (!local || (await contains(dir, upstream, local))) {
    opts.signal?.throwIfAborted()
    await applySync(dir, f, mark, upstream)
    return { pulled, conflicts: [] }
  }

  // 两边都有新提交：本机的一个个接到远程后面（和 git rebase 一样跳过合并提交、接完变空的不要）
  const fork = (await git(dir, ['merge-base', local, upstream])).trim()
  const mine = (await git(dir, ['rev-list', '--reverse', '--no-merges', '--topo-order', `${upstream}..${local}`], { timeoutMs: WRITE_MS })).trim().split('\n').filter(Boolean)
  let cur = upstream
  let curTree = (await git(dir, ['rev-parse', `${upstream}^{tree}`])).trim()
  /**
   * 接的过程中合出过真冲突的文件：最后按两头再合一次，出副本和记录。按分叉点那时的路径记（fork），两边谁改了名最后都跟着找得到
   * （审查第 1 条：以前按这一步的路径记，最后三版都按同一个路径找，本机改了名、远程改了名时本机那句找不到、静默丢掉）；
   * 分叉点没有这个文件的（两边各自新加的同名文件）fork 是 null，按它自己的路径
   */
  const touched = new Map<string, { fork: string | null; path: string; apart?: true }>()
  for (const c of await commitMetas(dir, mine)) {
    opts.signal?.throwIfAborted()
    const out = await git(dir, ['merge-tree', '--write-tree', '-z', '--no-messages', `--merge-base=${c.parent ?? EMPTY_TREE}`, cur, c.hash], { exitOk: [1], timeoutMs: WRITE_MS })
    const parts = out.split('\0')
    let tree = parts[0]!.trim()
    const stages = new Map<string, Record<number, Entry>>()
    for (let i = 1; i < parts.length && parts[i] !== ''; i++) {
      const m = /^(\d+) ([0-9a-f]+) (\d)\t([\s\S]*)$/.exec(parts[i]!)
      if (!m) continue
      const st = stages.get(m[4]!) ?? stages.set(m[4]!, {}).get(m[4]!)!
      st[Number(m[3])] = { mode: m[1]!, sha: m[2]! }
    }
    // 应用的状态文件（.json 这些）Git 按行合好了也不信：两边都改了的按条再合一次（按行合出的 JSON 可能同一条出两回、少个逗号）
    const stateBoth: string[] = []
    if (c.parent) {
      for (const path of (await git(dir, ['diff-tree', '-r', '--no-commit-id', '--name-only', '-z', c.parent, c.hash])).split('\0')) {
        if (!path || stages.has(path) || !isStateFile(path) || !/\.(json|jsonl|csv)$/i.test(path)) continue
        const [b, r] = await Promise.all([entryAt(dir, c.parent, path), entryAt(dir, cur, path)])
        if ((b?.sha ?? null) !== (r?.sha ?? null)) stateBoth.push(path)
      }
    }
    for (const path of stateBoth) {
      const [b, l, r] = await Promise.all([entryAt(dir, c.parent!, path), entryAt(dir, c.hash, path), entryAt(dir, cur, path)])
      const st: Record<number, Entry> = {}
      if (b) st[1] = b
      if (r) st[2] = r
      if (l) st[3] = l
      stages.set(path, st)
    }
    if (stages.size) {
      const put: { path: string; mode: string; sha: string | null }[] = []
      // 两边把同一篇改成了不同的名字（rename/rename）：merge-tree 把带冲突标记的合并结果同时记在两个新名字上（各只有一个 stage，
      // 对象号一样）。以前当成「一边删一边改」照收，两份都写进了 <<<<<<<（复查 R4）。现在两个名字各放自己那边原来的那一版，
      // 记成真冲突（最后按两头再定），绝不把带标记的写进工作区
      const only = (st: Record<number, Entry>, k: number) => (Object.keys(st).length === 1 && st[k] ? st[k] : null)
      for (const [q2, st2] of [...stages]) {
        const e2 = only(st2, 2)
        if (!e2) continue
        const hit = [...stages].find(([q3, st3]) => q3 !== q2 && only(st3, 3)?.sha === e2.sha)
        if (!hit) continue
        const q3 = hit[0]
        const [r, l, byMine, byTheirs] = await Promise.all([entryAt(dir, cur, q2), entryAt(dir, c.hash, q3), renameChain(dir, fork, c.hash), renameChain(dir, fork, upstream)])
        stages.delete(q2)
        stages.delete(q3)
        put.push({ path: q2, mode: r?.mode ?? e2.mode, sha: r?.sha ?? null }, { path: q3, mode: l?.mode ?? e2.mode, sha: l?.sha ?? null })
        const was = byMine.origin.get(q3) ?? byTheirs.origin.get(q2) ?? null
        touched.set(was ?? `\0${q2}`, { fork: was, path: q2, apart: true })
      }
      for (const [path, st] of stages) {
        // merge-tree 里 2 是已经接好的远程那边，3 是正在接的本机这次提交（改了名的，三版都记在合出来的新路径上）
        const d = await decide(dir, path, st[1] ?? null, st[3] ?? null, st[2] ?? null)
        if (d.real) {
          // 这个路径在分叉点叫什么：本机这次提交改的名、远程（和前面接好的）改的名都倒着找
          const [byMine, byTheirs] = await Promise.all([renameChain(dir, fork, c.hash), renameChain(dir, fork, upstream)])
          const was = byMine.origin.get(path) ?? byTheirs.origin.get(path) ?? ((await entryAt(dir, fork, path)) ? path : null)
          if (!touched.get(was ?? `\0${path}`)?.apart) touched.set(was ?? `\0${path}`, { fork: was, path })
        }
        put.push({ path, mode: d.mode, sha: d.sha })
      }
      tree = await patchTree(dir, f, tree, put)
    }
    // 接完和远程那边一样（冲突那步先用了远程的）：这次提交不要；本机那一版最后按两头再合时另存副本，不丢（审查第 1 条 B4）
    if (tree === curTree) continue
    cur = (
      await git(dir, ['commit-tree', tree, '-p', cur, '-F', '-'], {
        input: c.message + '\n',
        env: { GIT_AUTHOR_NAME: c.name, GIT_AUTHOR_EMAIL: c.email, GIT_AUTHOR_DATE: c.date },
      })
    ).trim()
    curTree = tree
  }

  // 真冲突：按两头（分叉点、本机同步前、远程）再合一次，原处放合好的，副本、记录另放
  const conflicts: SyncConflict[] = []
  const device = opts.device ?? 'Mac'
  const now = new Date()
  const put: { path: string; mode: string; sha: string | null }[] = []
  const taken = new Set<string>()
  const said: string[] = []
  /**
   * 记一处真冲突：path 原处（放 keep），本机那一版另存。copyAt 给了就存在那个路径（两边改成不同名字时是本机起的名字），
   * 没给照规则起副本名（笔迹存在记录旁边）
   */
  const addConflict = async (type: ConflictKind, path: string, mode: string, copySha: string, mineAt: string, theirAt: string, copyAt?: string) => {
    const id = inkId()
    const [mineLog, theirLog] = await Promise.all([
      git(dir, ['log', '-1', '--format=%at%x00%s', local, '--', mineAt]),
      git(dir, ['log', '-1', '--format=%an%x00%ae%x00%at%x00%s', upstream, '--', theirAt]),
    ])
    const [mAt, mSubject] = mineLog.trim().split('\0')
    const [tName, tEmail, tAt, tSubject] = theirLog.trim().split('\0')
    const mineWhen = mAt ? new Date(Number(mAt) * 1000) : now
    let copy = copyAt ?? ''
    if (!copyAt && type === 'ink') copy = conflictInkPath(id)
    else if (!copyAt) {
      const slash = path.lastIndexOf('/')
      const folder = path.slice(0, slash + 1)
      for (let n = 1; !copy || taken.has(copy) || (await entryAt(dir, cur, copy)); n++) copy = folder + syncCopyName(path.slice(slash + 1), device, mineWhen, n)
    }
    taken.add(copy)
    put.push({ path: copy, mode: type === 'ink' && !copyAt ? '100644' : mode, sha: copySha })
    const record: ConflictRecord = {
      v: 1,
      kind: type,
      path,
      copy,
      copyFrom: { device, at: isoLocal(mineWhen), ...(mSubject ? { subject: mSubject } : {}), ...(opts.deviceId ? { deviceId: opts.deviceId } : {}) },
      keptFrom: { device: deviceOfAuthor(tName ?? '', tEmail ?? ''), at: isoLocal(tAt ? new Date(Number(tAt) * 1000) : now), ...(tSubject ? { subject: tSubject } : {}) },
      base: fork,
      remote: upstream,
      found: isoLocal(now),
    }
    put.push({ path: conflictRecordPath(id), mode: '100644', sha: await writeBlob(dir, printConflict(record)) })
    conflicts.push({ kind: type, path, copy, record: conflictRecordPath(id) })
    const note = type === 'ink' && !copyAt ? noteOfInk(path) : null
    const name = (note ?? path).slice((note ?? path).lastIndexOf('/') + 1).replace(/\.md$/i, '')
    const copyName = copy.slice(copy.lastIndexOf('/') + 1)
    said.push(copyAt ? `${name}，两台改成了不同的名字，这台的是「${copyName}」` : type === 'ink' ? `${name}的笔迹，这台的另存了一份` : `${name}，这台的另存成「${copyName}」`)
  }
  const kindOf = (p: string): ConflictKind => (/\.md$/i.test(p) ? 'md' : 'file')

  if (touched.size) {
    const [toMine, toTheirs] = await Promise.all([renameChain(dir, fork, local), renameChain(dir, fork, upstream)])
    const where = await Promise.all(
      [...touched.values()].map(async (t) => {
        if (!t.fork) return { mineAt: t.path, theirAt: t.path, at: t.path, fork: null, apart: false, moved: [] as string[] }
        const mineAt = toMine.final.get(t.fork) ?? t.fork
        const theirAt = toTheirs.final.get(t.fork) ?? t.fork
        // 合好的放哪：接完的那一版里它叫什么（谁改了名跟谁，同 merge-tree）。这个名字在另一边已经是另一篇（本机改名撞上远程新建的
        // 同名笔记，或者反过来）：不能放在那里，不然那一篇被盖掉、什么记录都没有（复查 R7）。换一个名字放，被占的那一篇照它那边的样子留着
        const elsewhere = async (p: string) => {
          const [u, l] = await Promise.all([entryAt(dir, upstream, p), entryAt(dir, local, p)])
          return (!!u && p !== theirAt) || (!!l && p !== mineAt)
        }
        const moved: string[] = []
        let at: string | null = null
        for (const p of [mineAt, theirAt, t.fork]) {
          if (at) break
          if (await elsewhere(p)) moved.push(p)
          else if (await entryAt(dir, cur, p)) at = p
        }
        if (!at) for (const p of [mineAt, theirAt, t.fork]) if (!at && !moved.includes(p)) at = p
        return { mineAt, theirAt, at: at ?? mineAt, fork: t.fork, apart: !!t.apart, moved }
      }),
    )
    // 笔记在前、笔迹在后（提交说明、列表的先后）
    for (const w of where.sort((x, y) => Number(/\.ink$/i.test(x.at)) - Number(/\.ink$/i.test(y.at)) || x.at.localeCompare(y.at))) {
      const [b, l, r] = await Promise.all([w.fork ? entryAt(dir, fork, w.fork) : null, entryAt(dir, local, w.mineAt), entryAt(dir, upstream, w.theirAt)])
      if (w.apart && w.mineAt !== w.theirAt) {
        // 两边改成了不同的名字：各名字放自己那边最后那一版，记一处冲突（原处是远程起的名字，副本是本机起的名字）
        for (const [p, e] of [[w.theirAt, r], [w.mineAt, l]] as const) if ((await entryAt(dir, cur, p))?.sha !== e?.sha) put.push({ path: p, mode: e?.mode ?? '100644', sha: e?.sha ?? null })
        if (l && r && l.sha !== r.sha) await addConflict(kindOf(w.theirAt), w.theirAt, l.mode, l.sha, w.mineAt, w.theirAt, w.mineAt)
        continue
      }
      // 被另一篇占着的名字：照占着它的那一边留（远程新建的就是远程那份）
      for (const p of w.moved) {
        const [u, lo] = await Promise.all([entryAt(dir, upstream, p), entryAt(dir, local, p)])
        const keep = u && p !== w.theirAt ? u : lo
        if (keep && (await entryAt(dir, cur, p))?.sha !== keep.sha) put.push({ path: p, mode: keep.mode, sha: keep.sha })
      }
      const path = w.at
      const at = await entryAt(dir, cur, path)
      const d = await decide(dir, path, b, l, r)
      if (d.sha !== (at?.sha ?? null)) put.push({ path, mode: d.mode, sha: d.sha })
      // 挪了地方放（原来的名字被另一篇占着）：本机那一版和放下的不一样就算冲突，另存一份
      const real = d.real ?? (w.moved.length && l && l.sha !== d.sha ? { type: kindOf(path), copy: l.sha } : null)
      if (real) await addConflict(real.type, path, d.mode, real.copy, w.mineAt, w.theirAt)
    }
  }

  // 兜底：要写进工作区、要提交的笔记和笔迹里出现 git 的冲突标记（两边原来都没有，是合出来的）：不写，按冲突处理，
  // 原处放远程那一版、本机那一版另存。两边都没有这个文件（认不出该放哪一版）：这次不同步，库一个字不动
  let tree = await patchTree(dir, f, curTree, put)
  const fresh = new Set((await git(dir, ['diff-tree', '-r', '--name-only', '-z', local, tree], { timeoutMs: WRITE_MS })).split('\0').filter(Boolean))
  const marked: string[] = []
  for (const p of (await git(dir, ['diff-tree', '-r', '--name-only', '-z', upstream, tree], { timeoutMs: WRITE_MS })).split('\0')) {
    if (!p || !fresh.has(p) || !/\.(md|ink)$/i.test(p)) continue
    const e = await entryAt(dir, tree, p)
    if (e && hasConflictMarkers((await readBlob(dir, e.sha)).toString('utf8'))) marked.push(p)
  }
  if (marked.length) {
    for (const p of marked) {
      const [l, r] = await Promise.all([entryAt(dir, local, p), entryAt(dir, upstream, p)])
      const keep = r ?? l
      if (!keep) throw new GitError(`合并「${p}」时出了 Git 的冲突标记，认不出该留哪一版：这次没同步，库没有改动`, [], '')
      put.push({ path: p, mode: keep.mode, sha: keep.sha })
      if (l && r && l.sha !== r.sha) await addConflict(/\.ink$/i.test(p) ? 'ink' : 'md', p, keep.mode, l.sha, p, p)
    }
    tree = await patchTree(dir, f, curTree, put)
  }
  if (tree !== curTree) {
    const msg = conflicts.length ? `同步冲突：${said.join('；')}` : '同步：两边都改了的文件按两头合好'
    cur = (await git(dir, ['commit-tree', tree, '-p', cur, '-m', msg])).trim()
  }
  opts.signal?.throwIfAborted()
  await applySync(dir, f, mark, cur)
  return { pulled, conflicts }
}

/**
 * 同步要的 Git 版本：merge-tree --merge-base 要 2.40，merge-file --object-id 要 2.43。打包的软件用自带的 2.56.1；
 * 开发时（没设 CN_GIT_DIR）用 PATH 里的系统 git，老的苹果命令行工具（约 2.39）没有这两个：--merge-base 直接报错，
 * merge-file 的失败会被当成「合不上」吞掉、每个文字冲突都变成副本。所以同步一开头查一次，不够就直接报，不悄悄降级
 */
export const MIN_SYNC_GIT: readonly [number, number] = [2, 43]
const gitVersionOk = new Map<string, Promise<void>>()
export function parseGitVersion(out: string): [number, number] | null {
  const m = /git version (\d+)\.(\d+)/.exec(out)
  return m ? [Number(m[1]), Number(m[2])] : null
}
function needGitVersion(dir: string): Promise<void> {
  const file = gitEnv().file
  let p = gitVersionOk.get(file)
  if (!p) {
    p = git(dir, ['--version']).then((out) => {
      const v = parseGitVersion(out)
      if (v && (v[0] > MIN_SYNC_GIT[0] || (v[0] === MIN_SYNC_GIT[0] && v[1] >= MIN_SYNC_GIT[1]))) return
      throw new GitError(`同步需要 Git ${MIN_SYNC_GIT.join('.')} 以上，当前为 ${v ? v.join('.') : out.trim()}（${file}）：未同步，库未改动。请安装新版 Git，或设置 CN_GIT_DIR 使用应用自带的 Git`, ['--version'], '')
    })
    gitVersionOk.set(file, p)
    p.catch(() => gitVersionOk.delete(file))
  }
  return p
}

/** 联网那几步（fetch、push）：不设总时长，卡没卡住看有没有进展（net-watch.ts：stderr 和网上收发的字节数） */
const net = (o: PullOptions): GitOptions => ({
  timeoutMs: o.timeoutMs ?? 0,
  idleMs: o.idleMs ?? NET_IDLE_MS,
  ...(o.waitMs ? { waitMs: o.waitMs } : {}),
  ...(o.signal ? { signal: o.signal } : {}),
})

/** 同一个库的同步排队（自动同步、点「同步」、打开时先拉撞在一起时）：一个做完再做下一个 */
const syncQueues = new Map<string, Promise<unknown>>()
function oneSyncAtATime<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const run = (syncQueues.get(dir) ?? Promise.resolve()).then(fn, fn)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  syncQueues.set(dir, tail)
  void tail.then(() => syncQueues.get(dir) === tail && syncQueues.delete(dir))
  return run
}

/**
 * 拉：取远程，在提交队里先把本地改动提交，再把本机的提交在内存里接到远程后面、换工作区（不推）。打开库时先拉一次（设置 › Git和同步）用它，同步也是先走这一步。
 * 库停在上次被打断的同步上：先修回同步前（ensureReady）再拉。换工作区时本机正好改了要换的文件：重新提交、重新算，最多 3 次。
 * opts.timeoutMs 只管联网那几步的总时长（默认不限），卡住看的是 idleMs、waitMs（net-watch.ts：正在传时 3 分钟没有进展、推完等远程 10 分钟没回应）
 */
export function pull(dir: string, opts: PullOptions = {}): Promise<PullResult> {
  return oneSyncAtATime(dir, async () => {
    const p = await pullNow(dir, opts)
    return p.kind === 'ok' ? { kind: 'ok', committed: p.committed, pulled: p.pulled, conflicts: p.conflicts } : p
  })
}
async function pullNow(dir: string, opts: PullOptions): Promise<PullResult | { kind: 'ok'; committed: string | null; pulled: number; conflicts: SyncConflict[]; remote: string; branch: string; remoteHead: string | null }> {
  // 排在前一次后面、轮到时已经被停下（退出软件）：不开始
  opts.signal?.throwIfAborted()
  if (!(await hasRemote(dir))) return { kind: 'no-remote' }
  await needGitVersion(dir)
  await withCommitLock(dir, () => ensureReady(dir))
  const branch = await currentBranch(dir)
  const remote = (await git(dir, ['remote'])).trim().split('\n')[0]!
  await git(dir, ['fetch', '--progress', remote], net(opts))
  const remoteHead = await revParse(dir, `${remote}/${branch}`)
  const f = await gitFiles(dir)
  let committed: string | null = null
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await withCommitLock(dir, async () => {
        const all = await status(dir)
        const st = opts.keep ? all.filter((x) => !opts.keep!(x.path)) : all
        if (st.length) committed = (st.length === all.length ? await commitAllNow(dir, describeChanges(st)) : await commitPathsNow(dir, st.map((x) => x.path), describeChanges(st))) ?? committed
        if ((await currentBranch(dir)) !== branch) throw new GitError(`同步过程中分支已切换（原为 ${branch}）：本次未拉取`, [], '')
        return remoteHead ? integrate(dir, f, branch, remoteHead, opts) : { pulled: 0, conflicts: [] }
      })
      return { kind: 'ok', committed, pulled: r.pulled, conflicts: r.conflicts, remote, branch, remoteHead }
    } catch (e) {
      if (!(e instanceof WorktreeMoved) || attempt >= 2) throw e
    }
  }
}

/** 推被拒（别人刚推了，不是快进） */
const rejected = (e: unknown) => e instanceof GitError && /\[rejected\]|non-fast-forward|fetch first|\[remote rejected\].*(stale|lock)/i.test(e.stderr)

/**
 * 同步：先提交、拉（pull 那里：在内存里接、真冲突留副本和记录、只动变了的文件），再推。推被拒（别人刚推了）再来一轮，最多 3 次。
 * 推的是分支本身（refs/heads/<分支>），推之前再看一眼库没停在半路上、HEAD 指着这个分支：不往远程推分离的 HEAD。
 * 成功以后清掉更早的「修回同步前」备份记录（只留最近 3 次，pruneBackups）
 */
export function sync(dir: string, opts: PullOptions = {}): Promise<SyncResult> {
  return oneSyncAtATime(dir, async () => {
    let committed: string | null = null
    let pulledAll = 0
    const conflicts: SyncConflict[] = []
    for (let round = 0; ; round++) {
      const p = await pullNow(dir, opts)
      if (p.kind !== 'ok') return { kind: 'no-remote' }
      const { remote, branch, remoteHead } = p as Extract<typeof p, { remote: string }>
      committed ??= p.committed
      pulledAll += p.pulled
      conflicts.push(...p.conflicts)
      const local = `refs/heads/${branch}`
      const ahead = remoteHead ? Number((await git(dir, ['rev-list', '--count', `${remote}/${branch}..${local}`])).trim()) : (await revParse(dir, 'HEAD')) ? 1 : 0
      if (ahead > 0) {
        await withCommitLock(dir, () => ensureReady(dir))
        if ((await currentBranch(dir)) !== branch) throw new GitError(`同步过程中分支已切换（原为 ${branch}）：本次未推送`, [], '')
        try {
          opts.onStep?.({ step: 'push' })
          await git(dir, ['push', '--progress', '-u', remote, `${local}:${local}`], { ...net(opts), onProgress: (p) => opts.onStep?.({ step: 'push', ...p }) })
        } catch (e) {
          if (rejected(e) && round < 2) continue
          throw e
        }
      }
      await pruneBackups(dir)
      return { kind: 'ok', committed, pulled: pulledAll, pushed: ahead > 0, conflicts }
    }
  })
}

/** 「修回同步前」留的备份记录（refs/canvas-notes/recover-<时间>/…）只留最近几次（规则文件第六节） */
export const KEEP_BACKUPS = 3

/**
 * 清掉更早的备份记录：只清这一版自己留的 recover-<时间>，按名字里的时间留最近 KEEP_BACKUPS 次。
 * 以前版本留的 stuck-<时间>（用户库里 384 个）不在这里清：打开库时先打包进回收处再清（packOldBackups）
 */
export async function pruneBackups(dir: string, keep = KEEP_BACKUPS): Promise<number> {
  const refs = (await git(dir, ['for-each-ref', '--format=%(refname)', 'refs/canvas-notes/'])).trim().split('\n').filter(Boolean)
  const groups = new Map<string, string[]>()
  for (const r of refs) {
    const m = /^refs\/canvas-notes\/(recover-\d{8}-\d{6}(?:-\d+)?)\//.exec(r)
    if (m) (groups.get(m[1]!) ?? groups.set(m[1]!, []).get(m[1]!)!).push(r)
  }
  const old = [...groups.keys()].sort().reverse().slice(keep)
  if (!old.length) return 0
  await git(dir, ['update-ref', '--stdin'], { input: old.flatMap((g) => groups.get(g)!.map((r) => `delete ${r}`)).join('\n') + '\n' })
  return old.length
}

/**
 * 备一份整个库的历史（设置 › Git和同步「每天备份一份到」）：git bundle 打成一个文件，先写临时文件再换名，
 * 写到一半断了也不坏上一份。要找回时 git clone 这个文件就是一个完整的库
 */
export function bundle(dir: string, file: string): Promise<void> {
  return bundleTo(dir, file, ['--all'])
}

/**
 * git bundle 打进 file：先写临时文件，check（拿临时文件核对，不对就抛）过了才换名，写到一半断了、核对不过都不留半截。
 * revs 是 bundle create 的参数；input 给了就加 --stdin、从标准输入读（几百个记号名不挤在命令行上）
 */
/** git bundle 的每一步（打包、verify、list-heads）都可能读整个包：大库、机器很忙时都给 10 分钟（默认的 30 秒在负载 150 时 list-heads 也会被杀） */
const BUNDLE_MS = 10 * 60_000

async function bundleTo(dir: string, file: string, revs: string[], input?: string, check?: (tmp: string) => Promise<void>): Promise<void> {
  const tmp = tempPathFor(file)
  try {
    await git(dir, ['bundle', 'create', tmp, ...revs, ...(input === undefined ? [] : ['--stdin'])], { timeoutMs: BUNDLE_MS, ...(input === undefined ? {} : { input }) })
    await check?.(tmp)
  } catch (e) {
    await unlinkTemp(tmp)
    throw e
  }
  await finishTemp(tmp, file)
}

/** 0.5.16 及以前「修回同步前」留的备份记号（refs/canvas-notes/stuck-<时间>/orig、worktree、head、onto），从来不清 */
export const OLD_BACKUP_PREFIX = 'refs/canvas-notes/stuck-'
/** 打包进回收处的文件名（回收/<日期>/ 下面）：bundle 装只有记号指着的提交；已在分支历史里的那些记号名和提交号另写文本文件 */
export const OLD_BACKUP_BUNDLE = '旧版同步备份记号.bundle'
export const OLD_BACKUP_LIST = '旧版同步备份记号-已在分支历史里.txt'

export interface PackedOldBackups {
  /** 一共几个 stuck-* 记号 */
  refs: number
  /** 装进 bundle 的几个、写进文本文件的几个（两样加起来等于 refs） */
  bundled: number
  listed: number
  /** 相对库根目录；没有要装的就是 null */
  bundle: string | null
  list: string | null
  /** 删掉了几个；删的时候被别的进程动过、没删的记号名 */
  deleted: number
  kept: string[]
}

/** 同一个库的打包同一时间只跑一个（换库又换回来时前一次还没完） */
const packing = new Map<string, Promise<PackedOldBackups | null>>()

/**
 * 打开库时收拾以前版本留的 stuck-* 记号（用户库里攒了 384 个）：先打包进回收处，核对通过再清。没有就什么都不做，返回 null。
 * 1. 记下每个记号指着哪个提交。指的提交已在现在分支（HEAD）历史里的，bundle 装不进去（它只装 HEAD 以外的东西），
 *    「记号名 → 提交号」写进 OLD_BACKUP_LIST（git update-ref --stdin 能直接读的 create 行）；别的装进 OLD_BACKUP_BUNDLE。
 *    两个文件放在 回收/<日期>/，同名的已经在、里面的记号都还在（上次被杀在半路）就盖掉，不然另起名（-2、-3）。
 * 2. 核对：git bundle verify 过、list-heads 正好是要装的那些（名字、提交号都对），文本文件读回来正好是另外那些，两边加起来等于记号总数。
 * 3. 回收/记录.txt 记一行：哪天、多少个、文件名、怎么找回（同一行已经有了不再记：上次记完没删就被杀了）。
 * 4. update-ref --stdin 带旧值删（一次全删）；有的已经被别的进程动过、整批删不了时一个一个删，动过的那个留着。
 * 任何一步出错就抛，一个都不删，下次打开再来一遍。不跑 gc、不动对象库
 */
export function packOldBackups(dir: string, now = new Date()): Promise<PackedOldBackups | null> {
  const run = packing.get(dir) ?? packOldBackupsNow(dir, now).finally(() => packing.delete(dir))
  packing.set(dir, run)
  return run
}

async function packOldBackupsNow(dir: string, now: Date): Promise<PackedOldBackups | null> {
  const refs = new Map<string, string>()
  for (const line of (await git(dir, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/canvas-notes/'])).split('\n')) {
    const [sha, ref] = [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]
    if (ref.startsWith(OLD_BACKUP_PREFIX)) refs.set(ref, sha)
  }
  if (!refs.size) return null
  const head = await revParse(dir, 'HEAD')
  const merged = new Set(head ? (await git(dir, ['for-each-ref', '--merged', head, '--format=%(refname)', 'refs/canvas-notes/'])).split('\n').filter((r) => refs.has(r)) : [])
  const listed = [...refs].filter(([r]) => merged.has(r))
  const bundled = new Map([...refs].filter(([r]) => !merged.has(r)))

  // 回收处不进提交、不同步
  await ensureExcludes(dir)
  const recycle = join(dir, RECYCLE_DIR)
  const day = join(recycle, dayOf(now))
  await mkdir(day, { recursive: true })
  await dropDeadTemps(recycle)
  const [bundleFile, listFile] = await freeOldBackupNames(dir, day, refs)
  const rel = (abs: string) => relative(dir, abs).split('\\').join('/')

  if (listed.length) {
    await atomicWrite(listFile, listed.map(([r, sha]) => `create ${r} ${sha}\n`).join(''))
    const back = parseRefLines(await readFile(listFile, 'utf8'), 'list')
    if (!sameRefs(back, new Map(listed))) throw new GitError(`${rel(listFile)} 读回来和记号对不上`, [], '')
  }
  if (bundled.size)
    await bundleTo(dir, bundleFile, head ? [`^${head}`] : [], [...bundled.keys()].join('\n') + '\n', async (tmp) => {
      await git(dir, ['bundle', 'verify', '--quiet', tmp], { timeoutMs: BUNDLE_MS })
      const heads = parseRefLines(await git(dir, ['bundle', 'list-heads', tmp], { timeoutMs: BUNDLE_MS }), 'heads')
      if (!sameRefs(heads, bundled)) throw new GitError(`打包出的 bundle 里有 ${heads.size} 个记号，该有 ${bundled.size} 个（或提交号不对）`, [], '')
    })
  if (bundled.size + listed.length !== refs.size) throw new GitError('打包的记号数和记号总数对不上', [], '')

  const where = [bundled.size ? `${rel(bundleFile)}（${bundled.size} 个）` : '', listed.length ? `${rel(listFile)}（${listed.length} 个，指的提交已在分支历史里）` : ''].filter(Boolean).join('、')
  const how = [bundled.size ? `git fetch "${rel(bundleFile)}" "refs/canvas-notes/*:refs/canvas-notes/*"` : '', listed.length ? `git update-ref --stdin < "${rel(listFile)}"` : ''].filter(Boolean).join('；')
  const say = `旧版（0.5.16 及以前）同步留下的 ${refs.size} 个备份记号 ${OLD_BACKUP_PREFIX}* 已打包到 ${where}，核对无误后从库里清掉；恢复：在库文件夹里运行 ${how}\n`
  const log = join(recycle, '记录.txt')
  const was = await readFile(log, 'utf8').catch((e: unknown) => ((e as NodeJS.ErrnoException).code === 'ENOENT' ? '' : Promise.reject(e)))
  if (!was.split('\n').some((l) => l.endsWith(say.trimEnd()))) await atomicAppend(log, `${timeOf(now)} ${say}`)

  const del = [...refs].map(([r, sha]) => `delete ${r} ${sha}`)
  const kept: string[] = []
  try {
    await git(dir, ['update-ref', '--stdin'], { input: del.join('\n') + '\n' })
  } catch (e) {
    if (!(e instanceof GitError)) throw e
    // 整批是一个事务，有一个被动过（指向变了、正被锁着）就一个都没删：一个一个删，动过的那个留着
    for (const [r, sha] of refs)
      await git(dir, ['update-ref', '-d', r, sha]).catch((e2: unknown) => (e2 instanceof GitError ? void kept.push(r) : Promise.reject(e2)))
  }
  return { refs: refs.size, bundled: bundled.size, listed: listed.length, bundle: bundled.size ? rel(bundleFile) : null, list: listed.length ? rel(listFile) : null, deleted: refs.size - kept.length, kept }
}

/** 「<提交号> <记号名>」（list-heads）或「create <记号名> <提交号>」（文本文件）一行一个 */
function parseRefLines(text: string, kind: 'heads' | 'list'): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of text.split('\n').filter(Boolean)) {
    const m = kind === 'heads' ? /^([0-9a-f]{40,64}) (\S+)$/.exec(line) : /^create (\S+) ([0-9a-f]{40,64})$/.exec(line)
    if (!m) throw new GitError(`读不懂这一行：${line}`, [], '')
    const [ref, sha] = kind === 'heads' ? [m[2]!, m[1]!] : [m[1]!, m[2]!]
    out.set(ref, sha)
  }
  return out
}

const sameRefs = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...b].every(([r, sha]) => a.get(r) === sha)

/**
 * 回收/<日期>/ 下用哪对名字：同名的不在，或者在、里面的记号都还在、指的提交没变（上次打包完没来得及删就被杀了：盖掉，结果一样）；
 * 不然（上次删了一部分，那份装着已经删掉的记号，盖掉就找不回了）另起名 -2、-3…
 */
async function freeOldBackupNames(dir: string, day: string, refs: Map<string, string>): Promise<[string, string]> {
  const covered = async (bundleFile: string, listFile: string) => {
    if (existsSync(bundleFile)) {
      const heads = await git(dir, ['bundle', 'list-heads', bundleFile], { timeoutMs: BUNDLE_MS }).then((t) => parseRefLines(t, 'heads')).catch(() => null)
      if (!heads || [...heads].some(([r, sha]) => refs.get(r) !== sha)) return false
    }
    if (existsSync(listFile)) {
      const list = await readFile(listFile, 'utf8').then((t) => parseRefLines(t, 'list')).catch(() => null)
      if (!list || [...list].some(([r, sha]) => refs.get(r) !== sha)) return false
    }
    return true
  }
  for (let n = 1; ; n++) {
    const tag = n === 1 ? '' : `-${n}`
    const pair: [string, string] = [join(day, OLD_BACKUP_BUNDLE.replace(/\.bundle$/, `${tag}.bundle`)), join(day, OLD_BACKUP_LIST.replace(/\.txt$/, `${tag}.txt`))]
    if (await covered(...pair)) return pair
  }
}

/** 回收处里以前打包被杀在半路留下的临时文件（写它的进程已经不在）：只是半截，删掉 */
async function dropDeadTemps(recycle: string) {
  const ours = new Set([OLD_BACKUP_BUNDLE, OLD_BACKUP_LIST].map((n) => n.replace(/\.(bundle|txt)$/, '')))
  for (const d of await readdir(recycle, { withFileTypes: true })) {
    if (!d.isDirectory()) continue
    for (const f of await readdir(join(recycle, d.name))) {
      const m = TEMP_RE.exec(f)
      if (!m || ![...ours].some((o) => m[1]!.startsWith(o)) || processAlive(Number(m[2]))) continue
      await unlinkTemp(join(recycle, d.name, f))
    }
  }
}

async function revParse(dir: string, ref: string): Promise<string | null> {
  try {
    return (await git(dir, ['rev-parse', '--verify', '--quiet', ref])).trim() || null
  } catch (e) {
    if (e instanceof GitError) return null
    throw e
  }
}

/** 只提交这几个路径（新建、修改、删除都算）；返回提交号，没有改动返回 null */
export function commitPaths(dir: string, paths: string[], message: string): Promise<string | null> {
  if (!paths.length) return Promise.resolve(null)
  return withCommitLock(dir, () => commitPathsNow(dir, paths, message))
}
async function commitPathsNow(dir: string, paths: string[], message: string): Promise<string | null> {
  await ensureReady(dir)
  await ensureExcludes(dir)
  // 已经暂存了删除的（文件不在了、index 里也没了）不再 add：add 会报「pathspec did not match」，整次提交失败
  const inIndex = new Set((await git(dir, ['ls-files', '-z', '--', ...paths])).split('\0'))
  const onDisk = await Promise.all(paths.map((p) => stat(join(dir, p)).then(() => true, () => false)))
  const toAdd = paths.filter((p, i) => onDisk[i] || inIndex.has(p))
  if (toAdd.length) await gitLocking(dir, ['add', '-A', '--', ...toAdd])
  const staged = (await git(dir, ['diff', '--cached', '--no-renames', '--name-only', '-z', '--', ...paths])).split('\0').filter(Boolean)
  if (!staged.length) return null
  // 只把真有改动要提交的交给 commit（2026-11-26「AI 这一轮提交没成功」）：清单里已经被别的提交带走的删除——文件不在了、
  // 暂存区和上一次提交里也都没有它——交给 git commit 就是「pathspec did not match any file(s) known to git」，整次失败，
  // 「再提交一次」点几次都一样。staged 是 git 自己给的名字，一定认得
  const pending = async () => (await git(dir, ['status', '--porcelain', '-z', '--', ...staged])).split('\0').some(Boolean)
  if (!(await commitStep(dir, ['commit', '-q', '-m', message, '--', ...staged], pending))) return null
  // 取「最近一次改了这几个文件的提交」，不取 HEAD：提交完到这里之间软件里别处（视频条存字幕全文、自动提交）可能又提交了一次，
  // HEAD 就是别人的那次了，AI 回答下面的改动块、「打开」、撤回会指到别人那次上
  return (await git(dir, ['log', '-1', '--format=%H', '--', ...staged])).trim()
}

export interface RevertOptions {
  /** 提交说明（不给是「撤销」+ 原来那次的说明，比如「撤销AI：加一行」） */
  message?: string
  /**
   * 按行合不了的文件再试一次：base 是要撤回的那次提交里的样子，ours 是现在的，theirs 是那次提交之前的；
   * 返回合好的字，合不了给 null
   */
  resolve?(base: string, ours: string, theirs: string, path: string): string | null
  /** 还是合不了时报的那句（files 是合不了的文件） */
  conflict?(files: string[]): string
}

/** 撤回一次提交：再做一次反向提交，返回新的提交号。合不了就退回撤回之前，什么都不动 */
export function revert(dir: string, hash: string, o: RevertOptions = {}): Promise<string> {
  return withCommitLock(dir, () => revertNow(dir, hash, o))
}
async function revertNow(dir: string, hash: string, o: RevertOptions): Promise<string> {
  if (!/^[0-9a-f]{7,40}$/.test(hash)) throw new Error('提交号不对')
  await ensureReady(dir)
  const fail = async (files: string[]) => {
    // 退回撤回之前没成功（以前吞掉，库就一直停在撤回的半路上）：照实报
    try {
      await git(dir, ['revert', '--abort'], { timeoutMs: 0 })
    } catch (e) {
      if (!(e instanceof GitError)) throw e
      return new GitError(`无法撤销，也无法退回撤销前的状态：${e.message.replace(/^git \w+ 失败：/, '')}`, e.args, e.stderr)
    }
    return new Error(o.conflict?.(files) ?? '无法撤销：之后这几处又被修改过，需要手动处理。')
  }
  // 不给说明：用中文「撤销」接上原来那次的说明（AI、剪藏、导入、视频的撤回都走这里；git 自己的是英文「Revert "…"」）
  const message = o.message ?? `撤销${(await git(dir, ['log', '-1', '--format=%s', hash])).trim()}`
  try {
    if (!o.resolve) {
      // 不用按字合并的：照旧一步撤回（git 要求暂存区干净，不会把别的东西带进来），再把说明换成中文
      await git(dir, ['revert', '--no-edit', hash], { timeoutMs: 0 })
    } else await git(dir, ['revert', '--no-commit', hash], { timeoutMs: 0 })
  } catch (e) {
    if (!(e instanceof GitError)) throw e
    const files = (await git(dir, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean)
    if (!o.resolve || !files.length) throw await fail(files)
    const merged: [string, string][] = []
    for (const f of files) {
      const stage = (n: number) => git(dir, ['show', `:${n}:${f}`]).catch(() => null)
      const [base, ours, theirs] = await Promise.all([stage(1), stage(2), stage(3)])
      const text = base !== null && ours !== null && theirs !== null ? o.resolve(base, ours, theirs, f) : null
      if (text === null) throw await fail(files)
      merged.push([f, text])
    }
    for (const [f, text] of merged) await atomicWrite(join(dir, f), text)
    await git(dir, ['add', '--', ...files])
  }
  await git(dir, o.resolve ? ['commit', '-q', '-m', message] : ['commit', '--amend', '-q', '-m', message])
  return (await git(dir, ['rev-parse', 'HEAD'])).trim()
}

/** 最近一次改到这几个路径的提交号；从没提交过返回 null */
export async function lastCommitOf(dir: string, paths: string[]): Promise<string | null> {
  if (!paths.length) return null
  try {
    return (await git(dir, ['log', '-1', '--format=%H', '--', ...paths])).trim() || null
  } catch (e) {
    if (e instanceof GitError && /does not have any commits|bad default revision/.test(e.stderr)) return null
    throw e
  }
}

/**
 * 只撤回一次提交里 paths 这几个文件的改动（自动提交把 AI 改的和别处正写着的字一起收进去了，撤回只撤 AI 的那几个）：
 * 把那几个文件的改动反着打回去，再只提交它们，返回新的提交号。那之后这几个文件又被改过、打不回去：什么都不动，报「撤回不了」
 */
export function revertPaths(dir: string, hash: string, paths: string[], message: string): Promise<string> {
  return withCommitLock(dir, () => revertPathsNow(dir, hash, paths, message))
}
async function revertPathsNow(dir: string, hash: string, paths: string[], message: string): Promise<string> {
  if (!/^[0-9a-f]{7,40}$/.test(hash)) throw new Error('提交号不对')
  await ensureReady(dir)
  const patch = await git(dir, ['diff', '--binary', '-M', `${hash}^`, hash, '--', ...paths])
  if (!patch.trim()) throw new Error('那次提交里没有这几个文件的改动')
  const rel = (await git(dir, ['rev-parse', '--git-path', 'cn-revert.patch'])).trim()
  const file = isAbsolute(rel) ? rel : join(dir, rel)
  await atomicWrite(file, patch)
  try {
    // 不加 --3way：打不上就整个不动（git apply 要么全打上，要么一个文件都不改）
    await git(dir, ['apply', '-R', file], { timeoutMs: 0 })
  } catch (e) {
    if (!(e instanceof GitError)) throw e
    throw new Error('无法撤销：之后这几处又被修改过，需要手动处理。')
  } finally {
    await rm(file, { force: true })
  }
  const done = await commitPaths(dir, paths, message)
  if (!done) throw new Error('那次提交里没有这几个文件的改动')
  return done
}

/** since 以来每次提交的时间（毫秒）和改了哪些文件，新的在前 */
export async function commitsSince(dir: string, since: Date): Promise<{ t: number; files: string[] }[]> {
  let out: string
  try {
    out = await git(dir, ['log', `--since=${since.toISOString()}`, '--format=%x1e%at', '--name-only'])
  } catch (e) {
    if (e instanceof GitError && /does not have any commits|bad default revision/.test(e.stderr)) return []
    throw e
  }
  return out
    .split('\x1e')
    .filter((r) => r.trim())
    .map((r) => {
      const [t, ...files] = r.trim().split('\n')
      return { t: Number(t) * 1000, files: files.filter(Boolean) }
    })
}

export interface LineTimes {
  /** 工作区里这个文件的每一行 */
  lines: string[]
  /** 每一行所在提交的作者时间（毫秒）；还没提交的行是 0 */
  at: number[]
}

/**
 * 解析 `git blame --porcelain`：每一行字前面一行头「提交号 原行号 现行号 [行数]」，同一提交第一次出现时跟着 author-time 等几行，
 * 再出现就不带了，所以按提交号记时间；字是 tab 开头的那一行。全 0 的提交号是还没提交的字（时间记 0）。
 */
export function parseBlame(out: string): LineTimes {
  const time = new Map<string, number>()
  const lines: string[] = []
  const at: number[] = []
  let sha = ''
  for (const l of out.split('\n')) {
    if (l.startsWith('\t')) {
      lines.push(l.slice(1))
      at.push(/^0+$/.test(sha) ? 0 : (time.get(sha) ?? 0))
      continue
    }
    const head = /^([0-9a-f]{40}) \d+ \d+/.exec(l)
    if (head) sha = head[1]!
    else if (l.startsWith('author-time ')) time.set(sha, Number(l.slice('author-time '.length)) * 1000)
  }
  return { lines, at }
}

/** 这个文件（工作区里的字）每一行是哪次提交写的、作者时间；库里还没有它的历史（没跟踪、还没有任何提交）返回 null */
export async function lineTimes(dir: string, path: string): Promise<LineTimes | null> {
  try {
    return parseBlame(await git(dir, ['blame', '--porcelain', '--', path]))
  } catch (e) {
    if (e instanceof GitError && /no such ref: HEAD|no such path .* in HEAD|does not have any commits/.test(e.stderr)) return null
    throw e
  }
}
