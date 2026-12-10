/**
 * 复现 2026-11-27 那台 Mac 上同步停在半路、文件不见了（task-c4nmt），新版、旧版（开发版合并这次修改之前那一份）各跑一遍，比丢了几个文件。
 * 几百 MB 的随机大文件，平时不跑：CN_REPRO=1 npx vitest run packages/git/test/sync-repro.test.ts
 *   CN_REPRO_MB    每个大文件多少 MB（默认 22）    CN_REPRO_FILES 几个大文件（默认 14，合起来 300 多 MB）
 *   CN_REPRO_OLD   旧版取哪次提交的 packages/git/src/index.ts（默认 5a515b1c，这次修改之前的开发版）
 *
 * 每一种打断：
 * - 超时：旧版的 60 秒上限按比例缩成 1.5 秒（它也管 rebase，到点杀掉）；新版照画布笔记实际的调法（不给总上限：rebase 不限时，
 *   联网看 3 分钟里有没有进展）
 * - 退出软件时同步还在跑：rebase 走到第 2 步时叫「软件」退出（照那一版 before-quit 做的：新版停下同步、不提交；旧版照常提交、进程退出）
 * - 断电：rebase 走到第 2 步时把「软件」连同 git 一起 SIGKILL
 * 打断之后照现场再来几下：重新打开（新版先修），画布今日在日记上勾掉一条（commitPaths），自动提交两次（commitAll，中间新写一篇），
 * 然后同步一次。最后数：同步前的文件少了几个、截短了几个，同步成没成，HEAD 在不在分支上，另一台设备拉下来一样不一样。
 * 每一步 rebase 提交后等 0.3 秒（core.hooksPath 里一个 post-commit），像装了 Git LFS 钩子、盘忙的 Mac
 */
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { diffSums, makeRepos, put, type Repos, sh, sums, waitStep } from './stuck-lib'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const NEW = join(HERE, '..', 'src', 'index.ts')
const OLD_DIR = join(HERE, 'repro', '.old')
const OLD = join(OLD_DIR, 'index.ts')
const MB = Number(process.env.CN_REPRO_MB) || 22
const FILES = Number(process.env.CN_REPRO_FILES) || 14
const DAILY = '日记/2026-11-27.md'

type Kind = '超时' | '退出软件' | '断电'
type Lib = typeof import('../src/index')
interface Row {
  version: '旧版' | '新版'
  kind: Kind
  firstSync: string
  quit?: string
  afterOpen: string
  stuckCommits: string
  secondSync: string
  missing: number
  truncated: number
  branch: string
  otherDevice: string
}
const rows: Row[] = []

/** 起「软件」同步一次（单独的进程，用 jiti 直接跑 TypeScript）；返回它的进程、输出 */
function app(dir: string, lib: string, timeout?: number) {
  const jiti = join(REPO, 'node_modules', '.pnpm', 'node_modules', 'jiti', 'lib', 'jiti-register.mjs')
  const child = spawn(process.execPath, ['--no-deprecation', '--import', jiti, join(HERE, 'repro', 'child.ts'), dir, lib, 'sync', ...(timeout ? [String(timeout)] : [])], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  child.stdout.on('data', (b) => (out += b))
  child.stderr.on('data', (b) => (err += b))
  const exited = new Promise<string>((r) => child.on('exit', (code, sig) => r(sig ?? String(code))))
  return { child, exited, said: () => out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>), err: () => err }
}

const short = (s: unknown) => String(s).replace(/\s+/g, ' ').slice(0, 90)
async function attempt<T>(fn: () => Promise<T>, show: (v: T) => string): Promise<string> {
  try {
    return show(await fn())
  } catch (e) {
    return `出错：${short((e as Error).message)}`
  }
}

async function scenario(version: Row['version'], kind: Kind): Promise<Row> {
  const root = mkdtempSync(join(tmpdir(), 'cn-repro-'))
  try {
    const lib: Lib = version === '新版' ? await import('../src/index') : await import(/* @vite-ignore */ OLD)
    const libPath = version === '新版' ? NEW : OLD
    const r: Repos = makeRepos(root, { bigCount: FILES, bigBytes: MB << 20 })
    const hooks = join(root, 'hooks')
    put(hooks, 'post-commit', '#!/bin/sh\nsleep 0.3\n')
    chmodSync(join(hooks, 'post-commit'), 0o755)
    sh(r.a, 'config', 'core.hooksPath', hooks)

    // 1. 同步，被打断
    const run = app(r.a, libPath, kind === '超时' && version === '旧版' ? 1500 : undefined)
    let quit: string | undefined
    if (kind !== '超时') {
      expect(await waitStep(r.a, 2, 120_000)).toBe(true)
      if (kind === '断电') process.kill(-run.child.pid!, 'SIGKILL')
      else run.child.kill('SIGUSR2')
    }
    const exit = await run.exited
    const said = run.said()
    quit = said.find((s) => s.quit)?.quit as string | undefined
    const res = said.find((s) => s.result || s.error)
    const firstSync = kind === '断电' ? `进程被杀（${exit}）` : res ? (res.error ? `出错：${short(res.error)}` : short(JSON.stringify(res.result))) : `没说结果（${exit}）`
    // 旧版退出后，rebase 的那个 git 没人管：等它自己结束
    for (let i = 0; i < 200 && existsSync(join(r.a, '.git', 'rebase-merge', 'msgnum')) && execFileSync('ps', ['-Ao', 'command']).toString().includes(`rebase origin/main`); i++) await new Promise((x) => setTimeout(x, 100))

    // 2. 重新打开：新版先修
    const afterOpen = version === '新版' ? await attempt(() => lib.recover(r.a), (v) => (v ? (v.kind === 'recovered' ? `修回同步前：补回 ${v.restored.length} 个文件` : `没修：${v.message}`) : '不用修')) : '旧版不看'
    // 3. 照现场：画布今日勾掉一条、自动提交两次（中间新写一篇）
    const did: string[] = []
    const d = readFileSync(join(r.a, DAILY), 'utf8')
    writeFileSync(join(r.a, DAILY), d.replace('- [ ] 买菜', '- [x] 买菜'))
    did.push(await attempt(() => lib.commitPaths(r.a, [DAILY], '画布今日：勾掉「买菜」'), (h) => (h ? '今日提交了' : '今日没提交')))
    did.push(await attempt(async () => (await lib.status(r.a)).length && lib.commitAll(r.a, '自动提交'), (h) => (h ? '自动提交了' : '没有要提交的')))
    put(r.a, '笔记/卡住时写的.md', '卡住期间新写的一篇\n')
    did.push(await attempt(() => lib.commitAll(r.a, '自动提交'), (h) => (h ? '自动提交了' : '没有要提交的')))
    // 4. 再同步一次
    const second = await attempt(() => lib.sync(r.a), (v) => short(JSON.stringify(v)))

    const now = sums(r.a)
    const want = new Map(r.before)
    want.delete(DAILY)
    const lost = diffSums(want, now)
    let branch: string
    try {
      branch = sh(r.a, 'symbolic-ref', '--short', 'HEAD').trim()
    } catch {
      branch = `HEAD 分离（${existsSync(join(r.a, '.git', 'rebase-merge')) ? '停在 rebase 上' : '没在 rebase'}）`
    }
    let otherDevice = '没比'
    if (second.includes('"ok"')) {
      sh(r.b, 'pull', '-q')
      const o = diffSums(now, sums(r.b))
      otherDevice = o.missing.length + o.truncated.length + o.different.length ? `不一样：${JSON.stringify(o)}` : '一样'
    }
    // 卡住期间改的都在（新版）
    if (version === '新版') {
      expect(readFileSync(join(r.a, DAILY), 'utf8')).toContain('- [x] 买菜')
      expect(existsSync(join(r.a, '笔记/卡住时写的.md'))).toBe(true)
    }
    return { version, kind, firstSync, quit, afterOpen, stuckCommits: did.join('，'), secondSync: second, missing: lost.missing.length, truncated: lost.truncated.length, branch, otherDevice }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe.runIf(process.env.CN_REPRO)(`同步中途打断：${FILES} 个约 ${MB} MB 的大文件`, () => {
  // 旧版：开发版这次修改之前的 packages/git/src/index.ts，放在 repro/.old/（测试完挪走）。放在 beforeAll 里：不跑时 describe 的回调照样执行，
  // 直接写在这里会在每次 vitest 收集时取一遍，公开仓库（没有这段历史）里整个文件报错
  beforeAll(() => {
    mkdirSync(OLD_DIR, { recursive: true })
    writeFileSync(OLD, execFileSync('git', ['show', `${process.env.CN_REPRO_OLD ?? '5a515b1c'}:packages/git/src/index.ts`], { cwd: REPO }))
  })
  afterAll(() => {
    rmSync(OLD_DIR, { recursive: true, force: true })
    process.stderr.write(`\n${JSON.stringify(rows, null, 1)}\n`)
  })

  for (const kind of ['超时', '退出软件', '断电'] as const)
    for (const version of ['旧版', '新版'] as const)
      it(`${kind}：${version}`, async () => {
        const row = await scenario(version, kind)
        rows.push(row)
        process.stderr.write(`REPRO ${JSON.stringify(row)}\n`)
        if (version === '新版') {
          expect(row).toMatchObject({ missing: 0, truncated: 0, branch: 'main', otherDevice: '一样' })
          expect(row.secondSync).toContain('"ok"')
        }
      }, 900_000)
})
