/**
 * 大推送在慢远程上被当成卡住杀掉（task-9qvqk）。2026-12-09 用户的库合好后要推 123 个提交、239 MB（最大几张动图 47、36、34、27 MB），
 * 0.5.16 自动同步时 git push 跑了 3 分多钟就被杀：走 https 时 git 几秒就把整包写进缓冲、打出「Total …」，
 * 之后真往网上传的那几分钟 stderr 一个字都没有，旧版 3 分钟没字就杀。
 *
 * 远程是本机的慢远程（slow-remote.ts：git http-backend + 限速，端口系统挑），不连 GitHub。
 * 旧版（这次修改之前开发版 62be4cd76 的 src/index.ts，放在 repro/.old/push-9qvqk/，测完挪走）和新版各推一遍。
 * 默认按比例缩小（12 MB、1 MB/s 传 12 秒、卡住的上限 4 秒），平时就跑；照现场的大小和 3 分钟上限跑：
 *   CN_REPRO=1 npx vitest run packages/git/test/push-repro.test.ts
 *   CN_REPRO_RATE 上传速度（字节 / 秒，默认 1 MiB/s）
 * 另外几条只跑新版：正在传时断网（3 分钟上限缩成 4 秒）停下、报「没有进展」；推完远程一声不吭停下、报「远程仓库没有回应」；
 * 远程处理一会儿再回（比等的上限短）照样推完。
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { bareRemote, type SlowRemote, startSlowRemote } from './slow-remote'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OLD_DIR = join(HERE, 'repro', '.old', 'push-9qvqk')
const OLD = join(OLD_DIR, 'index.ts')
const REAL = !!process.env.CN_REPRO
const MiB = 1024 ** 2
type Lib = typeof import('../src/index')

/** 照现场：四张大动图 + 一堆小些的，合起来 239 MB、123 个提交；缩小版 4 个 3 MB、12 个提交 */
const BIGS = REAL ? [47, 36, 34, 27, ...Array(19).fill(5)].map((m) => m * MiB) : [3, 3, 3, 3].map((m) => m * MiB)
const COMMITS = REAL ? 123 : 12
const RATE = Number(process.env.CN_REPRO_RATE) || MiB
/**
 * 新版、旧版卡住的上限：照现场是画布笔记默认的（不传：3 分钟、10 分钟）；缩小版正在传时 4 秒，等远程收下 20 秒
 * （本机的慢远程收完包要解包写盘，这台 Mac 盘忙时十几秒，那一段 receive-pack 不发保活）
 */
const LIMITS = REAL ? {} : { idleMs: 4_000, waitMs: 20_000 }

/** 用安装包里的那份 git（和用户的画布笔记一样；pnpm install 时下好的），没有就用系统的 */
const BUNDLED = join(REPO, 'apps', 'notes', 'resources', 'git', `darwin-${process.arch}`)
if (existsSync(join(BUNDLED, 'libexec', 'git-core', 'git')) && !process.env.CN_GIT_DIR) process.env.CN_GIT_DIR = BUNDLED

const g = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' })

/** 远程裸仓库（已经有第一次提交）、本机库 a（攒着 COMMITS 个没推的提交、大文件 BIGS），a 的 origin 指着慢远程 */
function makeVault(root: string, url: string) {
  const bare = bareRemote(join(root, 'srv'), 'vault')
  const a = join(root, 'a')
  g(root, 'init', '-q', '-b', 'main', a)
  g(a, 'config', 'user.name', 'Test')
  g(a, 'config', 'user.email', 'test@example.com')
  writeFileSync(join(a, '旅行.md'), '# 旅行\n')
  g(a, 'add', '-A')
  g(a, 'commit', '-q', '-m', '第一次')
  g(a, 'push', '-q', bare, 'main')
  // 先指着裸仓库取一次（有 origin/main），再换成慢远程的地址：慢远程在这个进程里跑，这里同步等着它会卡死
  g(a, 'remote', 'add', 'origin', bare)
  g(a, 'fetch', '-q', 'origin')
  g(a, 'remote', 'set-url', 'origin', url)
  mkdirSync(join(a, '附件'), { recursive: true })
  for (let i = 0; i < COMMITS; i++) {
    const big = BIGS[Math.floor((i * BIGS.length) / COMMITS)]
    if (Math.floor((i * BIGS.length) / COMMITS) !== Math.floor(((i - 1) * BIGS.length) / COMMITS) || i === 0) writeFileSync(join(a, '附件', `动图${i}.gif`), randomBytes(big!))
    appendFileSync(join(a, '日记.md'), `- 第 ${i} 条\n`)
    g(a, 'add', '-A')
    g(a, 'commit', '-q', '-m', `第 ${i} 次`)
  }
  return { a, bare }
}

async function withRemote<T>(fn: (root: string, r: SlowRemote) => Promise<T>, o: { stallAfter?: number } = {}): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), 'cn-push-'))
  mkdirSync(join(root, 'srv'))
  const r = await startSlowRemote(join(root, 'srv'), { rate: RATE, ...o })
  try {
    return await fn(root, r)
  } finally {
    await r.close()
    rmSync(root, { recursive: true, force: true })
  }
}

const rows: Record<string, unknown>[] = []
const mb = (n: number) => `${(n / MiB).toFixed(0)} MB`

describe(`慢远程上推 ${mb(BIGS.reduce((s, b) => s + b, 0))}、${COMMITS} 个提交，上传 ${(RATE / MiB).toFixed(1)} MB/s`, () => {
  mkdirSync(OLD_DIR, { recursive: true })
  writeFileSync(OLD, execFileSync('git', ['show', '62be4cd76:packages/git/src/index.ts'], { cwd: REPO }))
  afterAll(() => {
    rmSync(OLD_DIR, { recursive: true, force: true })
    process.stderr.write(`\nPUSH-REPRO ${JSON.stringify(rows, null, 1)}\n`)
  })

  for (const version of ['旧版', '新版'] as const)
    it(
      `${version}：${version === '旧版' ? 'stderr 不出字就当卡住，传到一半被杀' : '看着发出去的字节数，推完'}`,
      async () =>
        withRemote(async (root, remote) => {
          const lib: Lib = version === '新版' ? await import('../src/index') : await import(/* @vite-ignore */ OLD)
          const { a, bare } = makeVault(root, remote.url('vault'))
          const t0 = Date.now()
          // git push 那个进程什么时候没了（旧版：被杀的那一刻；它起的 git-remote-https 可能还在后台传，同步要等它传完才报错）
          let pushSeen = 0
          let pushGone = 0
          const watcher = setInterval(() => {
            const on = execFileSync('ps', ['-axww', '-o', 'command=']).toString().split('\n').some((l) => l.includes('core.quotepath=false push --progress -u origin'))
            if (on && !pushSeen) pushSeen = Date.now()
            if (!on && pushSeen && !pushGone) pushGone = Date.now()
            // 旧版杀的只是 git push，它起的 git-remote-https 没人管，还在后台传、同步一直等着它（用户那台上这个也没了、远程没动）：
            // git push 没了 5 秒后断开慢远程，让它也停下
            if (version === '旧版' && pushGone && Date.now() - pushGone > 5_000) void remote.close()
          }, 500)
          let result: string
          try {
            result = JSON.stringify(await lib.sync(a, LIMITS))
          } catch (e) {
            result = `出错：${(e as Error).message}`
          }
          clearInterval(watcher)
          const ms = Date.now() - t0
          const post = remote.log.filter((l) => l.method === 'POST').sort((x, y) => y.bytes - x.bytes)[0]
          const pushed = g(bare, 'rev-parse', 'main').trim() === g(a, 'rev-parse', 'main').trim()
          const sec = (n: number) => Math.round(n / 100) / 10
          const row = { version, result, seconds: sec(ms), pushRanSeconds: pushSeen && pushGone ? sec(pushGone - pushSeen) : null, uploaded: post ? mb(post.bytes) : '没收完', uploadSeconds: post ? sec(post.ms) : null, pushed }
          rows.push(row)
          process.stderr.write(`PUSH-REPRO ${JSON.stringify(row)}\n`)
          if (version === '旧版') {
            // 修前：传到一半被当成卡住，这次同步报错（git 本身被杀；它起的 git-remote-https 有时还在后台接着传）
            expect(result).toMatch(/没有回音：\d+ 秒没有进展/)
          } else {
            expect(result).toMatch(/"kind":"ok".*"pushed":true/)
            expect(pushed).toBe(true)
          }
        }),
      REAL ? 30 * 60_000 : 90_000,
    )

  it.skipIf(REAL)('新版：正在传时断网（远程不再收字节，连接还开着），过了上限停下，报「没有进展」，不一直挂着', async () =>
    withRemote(
      async (root, remote) => {
        const lib = await import('../src/index')
        const { a, bare } = makeVault(root, remote.url('vault'))
        const t0 = Date.now()
        await expect(lib.sync(a, LIMITS)).rejects.toThrow(/git push 没有进展：1 分钟没有传输数据/)
        // 断网（传了 4 MB，约 4 秒）之后最多再等上限（4 秒）加量字节、杀进程的工夫
        expect(Date.now() - t0).toBeLessThan(25_000)
        expect(remote.stalled).toBe(true)
        expect(g(bare, 'log', '--format=%s', 'main').trim()).toBe('第一次')
      },
      { stallAfter: 4 * MiB },
    ),
    90_000,
  )

  it.skipIf(REAL)('新版：包传完了远程一声不吭（不回进度也不发保活），等的上限到了停下，报「远程仓库没有回应」', async () =>
    withRemote(async (root, remote) => {
      const lib = await import('../src/index')
      const { a } = makeVault(root, remote.url('vault'))
      remote.muteMs = 60_000
      await expect(lib.sync(a, LIMITS)).rejects.toThrow(/git push 没有回音：远程仓库 1 分钟没有回应/)
    }),
    90_000,
  )

  it.skipIf(REAL)('新版：远程收完包处理一会儿（比等的上限短）再回：照样推完', async () =>
    withRemote(async (root, remote) => {
      const lib = await import('../src/index')
      const { a, bare } = makeVault(root, remote.url('vault'))
      remote.muteMs = 2_000
      await expect(lib.sync(a, LIMITS)).resolves.toMatchObject({ kind: 'ok', pushed: true })
      expect(g(bare, 'rev-parse', 'main')).toBe(g(a, 'rev-parse', 'main'))
    }),
    90_000,
  )
})
