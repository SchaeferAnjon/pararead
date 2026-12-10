/**
 * 同步停在半路（task-c4nmt，2026-11-27 那台 Mac：rebase 被杀在 87 步的第 2 步，35 个文件不见了、一个写了一半，之后自动提交、
 * 画布今日往分离的 HEAD 上又记了 16 次，再也同步不上）：
 * - 库停在 rebase、merge 上、HEAD 分离时，所有提交入口都不提交，也不推；
 * - 同步被打断留下的（记号上的进程没了、或者 0.5.15 以前没记号的）认得出来，修回同步前：卡住期间的提交、没提交的改动一个不丢，
 *   没写出来的补回来，写了一半的换回完整的，修之前的样子记在 refs/canvas-notes/ 下；修完照常同步；
 * - rebase 不再有时限，同步被停下（退出软件）时留给下次修。
 * 几百 MB 的复现在 sync-repro.ts（CN_REPRO=1 才跑）
 */
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commitAll, commitPaths, git, GitBusyError, headState, recover, revert, status, sync } from '../src'
import { diffSums, halfWrite, killedRebase, makeRepos, put, type Repos, sh, sums, waitStep, wantAfterSync } from './stuck-lib'

let root: string
let r: Repos
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cn-stuck-'))
  r = makeRepos(root, { bigCount: 8, bigBytes: 1 << 20 })
  sh(r.a, 'fetch', '-q')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const DAILY = '日记/2026-11-27.md'
/** 卡在第 step 步：rebase 被杀掉（现场是到时限被 SIGTERM，断电、强制退出是 SIGKILL），下一个大文件只写了一半（同现场） */
async function stuckAt(step: number, signal: NodeJS.Signals = 'SIGTERM') {
  expect(await killedRebase(r.a, 'origin/main', step, signal)).toBe(signal)
  expect((await headState(r.a)).busy).toBe('rebase')
  return halfWrite(r)
}
/** 旧版本卡住之后做的事：自动提交（git add -A、commit，往分离的 HEAD 上记）、画布今日在旧版的日记上勾掉一条 */
function oldAutoCommits() {
  sh(r.a, 'add', '-A')
  sh(r.a, 'commit', '-q', '-m', '自动提交（卡住期间）')
  const d = readFileSync(join(r.a, DAILY), 'utf8')
  writeFileSync(join(r.a, DAILY), d.replace('- [ ] 买菜', '- [x] 买菜'))
  sh(r.a, 'commit', '-q', '-am', '画布今日：勾掉「买菜」')
  put(r.a, '笔记/卡住时写的.md', '卡住期间新写的一篇\n')
  sh(r.a, 'add', '-A')
  sh(r.a, 'commit', '-q', '-m', '自动提交（卡住期间又一次）')
  // 还没提交的一处
  put(r.a, '笔记/卡住时写的.md', '卡住期间新写的一篇\n又加了一行，还没提交\n')
}
/** 修好后该有的：同步前的每个文件，加上卡住期间改的（日记勾掉的那条合进同步前最新的日记，新写的那篇） */
function wanted() {
  const want = new Map(r.before)
  const after = sums(r.a)
  want.set(DAILY, after.get(DAILY)!)
  want.set('笔记/卡住时写的.md', after.get('笔记/卡住时写的.md')!)
  return want
}
const aged = (dir: string) => {
  const t = new Date(Date.now() - 5 * 60_000)
  utimesSync(join(dir, '.git', 'rebase-merge'), t, t)
}

describe('库停在半路上：不提交、不推', () => {
  it('用户自己在终端里 rebase 停在冲突上：commitAll、commitPaths、revert、同步都不做，recover 什么都不动', async () => {
    put(r.a, '笔记/旅行.md', '# 旅行\n\n第一段（本机改的）\n')
    await commitAll(r.a, '本机改旅行')
    await expect(git(r.a, ['rebase', 'origin/main'])).rejects.toThrow()
    const head = sh(r.a, 'rev-parse', 'HEAD')
    put(r.a, '笔记/新的.md', '新的\n')
    await expect(commitAll(r.a, 'x')).rejects.toThrow(GitBusyError)
    await expect(commitPaths(r.a, ['笔记/新的.md'], 'x')).rejects.toThrow(/库正在变基/)
    await expect(revert(r.a, head.trim())).rejects.toThrow(GitBusyError)
    await expect(sync(r.a)).rejects.toThrow(/库正在变基/)
    expect(await recover(r.a)).toMatchObject({ kind: 'busy' })
    expect(sh(r.a, 'rev-parse', 'HEAD')).toBe(head)
    expect((await headState(r.a)).busy).toBe('rebase')
    expect(sh(r.bare, 'log', '--format=%s', 'main').trim().split('\n')[0]).toBe('b 新写一篇')
  })

  it('HEAD 分离（检出了旧提交）：不提交，同步不推', async () => {
    sh(r.a, 'checkout', '-q', 'HEAD~2')
    put(r.a, '笔记/新的.md', '新的\n')
    await expect(commitAll(r.a, 'x')).rejects.toThrow(/HEAD 未指向分支/)
    await expect(sync(r.a)).rejects.toThrow(GitBusyError)
    expect(sh(r.bare, 'log', '--format=%s', 'main').trim().split('\n')[0]).toBe('b 新写一篇')
  })
})

describe('同步被打断留下的：修回同步前', { timeout: 120_000 }, () => {
  it('现场：rebase 被杀在第 2 步、一个文件写了一半，之后旧版本往分离的 HEAD 上自动提交了 3 次：打开时修好，文件一个不少、卡住期间改的都在，再同步一次两边一样', async () => {
    const half = await stuckAt(2)
    expect(half).not.toBeNull()
    expect(statSync(join(r.a, half!)).size).toBeLessThan(r.before.get(half!)!.size)
    oldAutoCommits()
    const lost = diffSums(r.before, sums(r.a))
    // 修之前：后面的大文件都没写出来、写了一半的那个短了
    expect(lost.missing.length).toBeGreaterThan(3)
    expect(lost.truncated).toContain(half)
    const stuckHead = sh(r.a, 'rev-parse', 'HEAD').trim()
    const want = wanted()
    // rebase-merge 刚刚还在动、又没有记号：可能有人正在做，先不修
    expect(await recover(r.a)).toMatchObject({ kind: 'busy' })
    aged(r.a)

    const fixed = await recover(r.a)
    expect(fixed).toMatchObject({ kind: 'recovered' })
    if (fixed?.kind !== 'recovered') throw new Error('没修')
    expect(fixed.restored).toEqual(expect.arrayContaining([half, ...lost.missing.filter((p) => r.before.has(p))]))
    expect(fixed.kept.sort()).toEqual([DAILY, '笔记/卡住时写的.md'])
    expect(fixed.copies).toEqual([])
    // 日记：卡住时看到的是旧版，在上面勾掉一条；修好后是同步前最新的日记（后加的几行都在）加上勾掉的那条
    const daily = readFileSync(join(r.a, DAILY), 'utf8')
    expect(daily).toContain('- [x] 买菜')
    expect(daily).toContain('第 8 件事')
    want.set(DAILY, sums(r.a).get(DAILY)!)
    expect(diffSums(want, sums(r.a))).toEqual({ missing: [], truncated: [], different: [] })
    expect(await headState(r.a)).toEqual({ branch: 'main', busy: null })
    // 卡住期间提交了的进了一次提交，没提交的那一处照旧没提交
    expect(await status(r.a)).toEqual([{ path: '笔记/卡住时写的.md', code: ' M' }])
    expect(sh(r.a, 'log', '-1', '--format=%s')).toMatch(/^同步中断时的提交：/)
    expect(sh(r.a, 'show', 'HEAD:笔记/卡住时写的.md')).toBe('卡住期间新写的一篇\n')
    // 修之前的样子都还找得回来
    expect(sh(r.a, 'rev-parse', `${fixed.backup}/head`).trim()).toBe(stuckHead)
    expect(sh(r.a, 'ls-tree', '-r', '--name-only', `${fixed.backup}/worktree`)).toContain('笔记/卡住时写的.md')

    // 再同步一次：推上去，另一台拉下来什么都在
    expect(await sync(r.a)).toMatchObject({ kind: 'ok', pushed: true })
    sh(r.b, 'pull', '-q')
    const both = sums(r.a)
    expect(diffSums(both, sums(r.b))).toEqual({ missing: [], truncated: [], different: [] })
    expect(readFileSync(join(r.b, '笔记/旅行.md'), 'utf8')).toBe('# 旅行\n\n第一段（另一台改的）\n')
  })

  it('记号上的进程已经没了（断电、被杀）：下一次提交、同步自己先修回同步前，再照常做', async () => {
    // 一个已经退出的进程号
    const gone = await new Promise<number>((res) => {
      const c = spawn('true')
      c.on('exit', () => res(c.pid!))
    })
    await stuckAt(3, 'SIGKILL')
    // 直接杀掉的 git 收不了尾：杀的那一刻正写着暂存区的话 index.lock 一直留着（这里照那样放一个）
    writeFileSync(join(r.a, '.git', 'index.lock'), 'DIRC 写了一半')
    writeFileSync(join(r.a, '.git', 'AUTO_MERGE.lock'), '')
    writeFileSync(join(r.a, '.git', 'refs', 'heads', 'main.lock'), '')
    writeFileSync(join(r.a, '.git', 'canvas-notes-sync.json'), JSON.stringify({ pid: gone, since: Date.now() - 9000, branch: 'main', before: null, at: Date.now() - 5000 }))
    put(r.a, '笔记/卡住时写的.md', '没提交的\n')
    // 画布今日的提交：先修，再提交这一篇
    expect(await commitPaths(r.a, ['笔记/卡住时写的.md'], '画布今日：新写')).toMatch(/^[0-9a-f]{40}$/)
    expect(await headState(r.a)).toEqual({ branch: 'main', busy: null })
    expect(diffSums(r.before, sums(r.a))).toEqual({ missing: [], truncated: [], different: [] })
    expect(sh(r.a, 'log', '-1', '--format=%s')).toContain('画布今日：新写')
    // 被杀的 git 留下的锁挪进 .git/cn-stale-locks/ 了（不删），refs/ 里没留改了名的
    const stale = join(r.a, '.git', 'cn-stale-locks')
    expect(readdirSync(join(stale, readdirSync(stale)[0]!))).toEqual(expect.arrayContaining(['.git__AUTO_MERGE.lock', '.git__index.lock', '.git__refs__heads__main.lock']))
    expect(sh(r.a, 'for-each-ref', '--format=%(refname)', 'refs/heads')).toBe('refs/heads/main\n')
    expect(await sync(r.a)).toMatchObject({ kind: 'ok', pushed: true })
  })

  it('没有记号、被 SIGTERM 杀在写 AUTO_MERGE 那一下（留下 AUTO_MERGE.lock，「现场」那条约六次一次）：打开时修好并把这把锁挪走（不删），再同步照常推上去', async () => {
    await stuckAt(2)
    writeFileSync(join(r.a, '.git', 'AUTO_MERGE.lock'), '')
    aged(r.a)
    expect(await recover(r.a)).toMatchObject({ kind: 'recovered' })
    // 被杀的时机不同，REBASE_HEAD.lock 有时也留着：两把都只能挪进 cn-stale-locks，原处都不在了；别的锁不挪
    for (const n of ['AUTO_MERGE.lock', 'REBASE_HEAD.lock']) expect(existsSync(join(r.a, '.git', n))).toBe(false)
    const stale = join(r.a, '.git', 'cn-stale-locks')
    const moved = readdirSync(join(stale, readdirSync(stale)[0]!))
    expect(moved).toContain('.git__AUTO_MERGE.lock')
    expect(moved.filter((x) => !['.git__AUTO_MERGE.lock', '.git__REBASE_HEAD.lock'].includes(x))).toEqual([])
    expect(await sync(r.a)).toMatchObject({ kind: 'ok', pushed: true })
  })

  // task-urq7b 起同步不再走 git rebase（在内存里接、最后一次换工作区），「同步被停下」时库要么是同步前、要么是同步后，不会停在半路
  it('同步被停下（退出软件）：停在哪一下都行，库要么原样（同步前）要么已经换好，不留记号、不在 rebase 上；同步时写的那篇留着；再同步一次两边一样', async () => {
    for (const ms of [0, 40, 120, 400]) {
      const before = sh(r.a, 'rev-parse', 'HEAD').trim()
      const stop = new AbortController()
      const run = sync(r.a, { signal: stop.signal })
      await new Promise((ok) => setTimeout(ok, ms))
      // 用户这时写了一篇（还没提交），然后退出软件
      put(r.a, `笔记/同步时写的 ${ms}.md`, '同步的时候写的\n')
      stop.abort(new Error('退出软件'))
      const got = await run.then(
        () => 'done',
        (e: Error) => e.message,
      )
      expect(['done', '退出软件']).toContain(got)
      expect(await headState(r.a)).toEqual({ branch: 'main', busy: null })
      expect(existsSync(join(r.a, '.git', 'canvas-notes-sync.json'))).toBe(false)
      const head = sh(r.a, 'rev-parse', 'HEAD').trim()
      if (head === before) expect(diffSums(r.before, sums(r.a))).toMatchObject({ missing: [], truncated: [] })
      expect(readFileSync(join(r.a, `笔记/同步时写的 ${ms}.md`), 'utf8')).toBe('同步的时候写的\n')
    }
    expect(await recover(r.a)).toBe(null)
    expect(await sync(r.a)).toMatchObject({ kind: 'ok' })
    const extra = Object.fromEntries([0, 40, 120, 400].map((ms) => [`笔记/同步时写的 ${ms}.md`, '同步的时候写的\n']))
    expect(readFileSync(join(r.a, '笔记/旅行.md'), 'utf8')).toBe('# 旅行\n\n第一段（另一台改的）\n')
    expect(diffSums(wantAfterSync(r, extra), sums(r.a))).toEqual({ missing: [], truncated: [], different: [] })
    sh(r.b, 'pull', '-q')
    expect(diffSums(sums(r.a), sums(r.b))).toEqual({ missing: [], truncated: [], different: [] })
  })

  // 以前这条给 3 秒、量的是 git rebase 不受联网上限管。现在本机这一半在内存里接、不带 timeoutMs；3 秒只剩推那一下在用，
  // 这台 Mac 负载 44 时推这 8 个 1 MB 的新文件实测 2.6 秒，3 秒卡得太紧（12-09 连挂两次都是推被杀），给 15 秒
  it('联网那几步给上限：本机在内存里接提交不受这个上限管，照样做完、推上去', async () => {
    expect(await sync(r.a, { timeoutMs: 15_000 })).toMatchObject({ kind: 'ok', pushed: true })
    expect(diffSums(r.before, sums(r.a)).missing).toEqual([])
    expect(sh(r.bare, 'log', '-1', '--format=%s', 'main').trim()).toBe('本机新写一篇')
  })
})
