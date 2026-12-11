/**
 * 打开库时打包旧版备份记号（task-urq7b）：0.5.16 及以前「修回同步前」每次在 refs/canvas-notes/stuck-<时间>/ 下记一组，从来不清，
 * 用户库里攒了 384 个。新版打开库时先打包进 .canvas-notes/回收/<日期>/，核对通过再清；打包失败一个不清；被杀在半路下次再来、结果一样。
 * 库是编的（old-refs-lib.ts），只在临时文件夹里。
 */
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, cpSync, type Dirent, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dayOf, RECYCLE_DIR } from '@cn/atomic'
import { OLD_BACKUP_BUNDLE, OLD_BACKUP_LIST, packOldBackups } from '../src'
import { makeOldRefsVault, type OldRefsVault, recoverRefs, stuckRefs } from './old-refs-lib'
import { groupAliveOf, sh } from './stuck-lib'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cn-oldrefs-'))
})
afterEach(() => {
  // 测「目录不可写」时改过权限，改回来才删得掉
  for (const d of readdirSync(root, { recursive: true, withFileTypes: true }) as Dirent[]) if (d.isDirectory() && d.name === '回收') chmodSync(join(d.parentPath, d.name), 0o755)
  rmSync(root, { recursive: true, force: true })
})

const DAY = () => `${RECYCLE_DIR}/${dayOf(new Date())}`
const recordLines = (a: string) => {
  const f = join(a, RECYCLE_DIR, '记录.txt')
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []
}
/** 回收处里所有文件（相对库根目录） */
const recycled = (a: string) => {
  const d = join(a, RECYCLE_DIR)
  if (!existsSync(d)) return []
  return (readdirSync(d, { recursive: true, withFileTypes: true }) as Dirent[])
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(a.length + 1))
    .sort()
}
/** 对象库（松散对象、包）的样子：打包、清记号都不该动它 */
const objects = (a: string) => sh(a, 'count-objects', '-v')
/** 用户照抄到终端里跑的样子 */
const shell = (cwd: string, cmd: string) => execFileSync('/bin/sh', ['-c', cmd], { cwd, encoding: 'utf8', stdio: 'pipe' })

/** 照 记录.txt 那一行写的办法找回：新克隆一份，回收处拷过去，在库文件夹里跑行里写的每一条命令。返回新克隆的 stuck-* 记号 */
function restoreByRecord(v: OldRefsVault, line: string, into = join(root, 'fresh')) {
  if (!existsSync(into)) {
    execFileSync('git', ['clone', '-q', v.bare, into], { stdio: 'pipe' })
    cpSync(join(v.a, '.canvas-notes'), join(into, '.canvas-notes'), { recursive: true })
  }
  const say = '恢复：在库文件夹里运行 '
  for (const cmd of line.slice(line.indexOf(say) + say.length).split('；')) shell(into, cmd)
  return stuckRefs(into)
}

// 每条都造一个几百个记号的库（fast-import、几十个 git 进程），有一条起子进程再整组杀掉：照 stuck.test.ts「修回同步前」那组给 120 秒。
// 不靠根目录 vitest.config.ts 的 30 秒：在 packages/git 里单跑时那份配置不生效，默认只有 5 秒，机器忙时光造库就要 5 秒
describe('打开库时打包旧版备份记号', { timeout: 120_000 }, () => {
  it('400 个旧版记号：打开时打包进回收处、记录.txt 记一行，stuck-* 一个不剩，recover-* 不动，对象库不动；新克隆里照记录那行找回，400 个名字、提交号全对上', async () => {
    const v = makeOldRefsVault(root, { groups: 100 })
    expect(v.stuck.size).toBe(400)
    const objs = objects(v.a)
    const t0 = performance.now()
    const p = await packOldBackups(v.a)
    const ms = performance.now() - t0
    expect(p).toEqual({
      refs: 400,
      bundled: v.only.size,
      listed: 400 - v.only.size,
      bundle: `${DAY()}/${OLD_BACKUP_BUNDLE}`,
      list: `${DAY()}/${OLD_BACKUP_LIST}`,
      deleted: 400,
      kept: [],
    })
    expect(stuckRefs(v.a).size).toBe(0)
    expect(recoverRefs(v.a)).toEqual(v.recover)
    expect(objects(v.a)).toBe(objs)
    expect(recycled(v.a)).toEqual([`${DAY()}/${OLD_BACKUP_BUNDLE}`, `${DAY()}/${OLD_BACKUP_LIST}`, `${RECYCLE_DIR}/记录.txt`].sort())
    const lines = recordLines(v.a)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d 旧版（0\.5\.16 及以前）同步留下的 400 个备份记号 refs\/canvas-notes\/stuck-\* 已打包到 /)
    // 回收处不进提交
    expect(sh(v.a, 'status', '--porcelain', '--untracked-files=all')).toBe('')
    const size = statSync(join(v.a, p!.bundle!)).size
    console.log(`400 个记号（${p!.bundled} 个装进 bundle、${p!.listed} 个写进文本文件）：打包 ${Math.round(ms)} 毫秒，bundle ${size} 字节`)
    console.log(`记录.txt：${lines[0]}`)

    // 新克隆里照记录那行找回
    expect(restoreByRecord(v, lines[0]!)).toEqual(v.stuck)
    // 再打开一次什么都不做
    expect(await packOldBackups(v.a)).toBeNull()
    expect(recordLines(v.a)).toHaveLength(1)
  })

  it('打包失败（回收处不可写）：一个记号都不清，什么都没留下；能写了再打开就打包上', async () => {
    const v = makeOldRefsVault(root, { groups: 10 })
    mkdirSync(join(v.a, RECYCLE_DIR), { recursive: true })
    chmodSync(join(v.a, RECYCLE_DIR), 0o555)
    await expect(packOldBackups(v.a)).rejects.toThrow(/EACCES|permission/i)
    expect(stuckRefs(v.a)).toEqual(v.stuck)
    expect(recycled(v.a)).toEqual([])
    chmodSync(join(v.a, RECYCLE_DIR), 0o755)
    expect((await packOldBackups(v.a))?.deleted).toBe(40)
    expect(stuckRefs(v.a).size).toBe(0)
  })

  it('打包失败（bundle 打不出来：只有记号指着的一个文件在对象库里坏了）：一个记号都不清，不留半截的 bundle、不记记录', async () => {
    const v = makeOldRefsVault(root, { groups: 10 })
    // 再记一次（照旧版：当时工作区里一篇没提交的字搭成提交），那篇的对象（松散的）删掉
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: v.a, input: '当时没提交的字\n', encoding: 'utf8' }).trim()
    const tree = execFileSync('git', ['mktree'], { cwd: v.a, input: `100644 blob ${blob}\t坏了的.md\n`, encoding: 'utf8' }).trim()
    const commit = sh(v.a, 'commit-tree', tree, '-p', 'HEAD', '-m', '同步中断时的工作区').trim()
    sh(v.a, 'update-ref', 'refs/canvas-notes/stuck-20261130-120000/worktree', commit)
    const all = stuckRefs(v.a)
    rmSync(join(v.a, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: false })
    await expect(packOldBackups(v.a)).rejects.toThrow(/bundle/)
    expect(stuckRefs(v.a)).toEqual(all)
    expect(recycled(v.a).filter((f) => f.endsWith('.bundle') || f.includes('.tmp'))).toEqual([])
    expect(recordLines(v.a)).toEqual([])
  })

  it('删的时候有一个记号正被别的进程动着（锁着）：那一个不删、别的照删；下次打开另起名打包剩下的，不盖掉上一份', async () => {
    const v = makeOldRefsVault(root, { groups: 10 })
    const busy = [...v.only][0]!
    const lock = join(v.a, '.git', `${busy}.lock`)
    writeFileSync(lock, '')
    const p = await packOldBackups(v.a)
    expect(p).toMatchObject({ refs: 40, deleted: 39, kept: [busy] })
    expect([...stuckRefs(v.a)]).toEqual([[busy, v.stuck.get(busy)]])
    rmSync(lock)
    const p2 = await packOldBackups(v.a)
    expect(p2).toMatchObject({ refs: 1, bundled: 1, listed: 0, bundle: `${DAY()}/旧版同步备份记号-2.bundle`, list: null, deleted: 1 })
    expect(stuckRefs(v.a).size).toBe(0)
    const lines = recordLines(v.a)
    expect(lines).toHaveLength(2)
    // 两份合起来找回全部 40 个
    restoreByRecord(v, lines[0]!)
    expect(restoreByRecord(v, lines[1]!)).toEqual(v.stuck)
  })

  it('被杀在半路（git bundle 正在写临时文件时整组进程 SIGKILL）：一个没清；再打开一次，结果和一次做完一样，不留半截文件', async () => {
    const t = [performance.now()]
    const lap = () => Math.round(performance.now() - t[t.push(performance.now()) - 2]!)
    const v = makeOldRefsVault(root, { groups: 100, bigGroups: 6, bigBytes: 6 << 20 })
    const made = lap()
    const day = join(v.a, DAY())
    const jiti = join(REPO, 'node_modules', '.pnpm', 'node_modules', 'jiti', 'lib', 'jiti-register.mjs')
    const child = spawn(process.execPath, ['--no-deprecation', '--import', jiti, join(HERE, 'repro', 'child.ts'), v.a, join(HERE, '..', 'src', 'index.ts'), 'pack'], { detached: true, stdio: 'ignore' })
    let gone: string | null = null
    const exited = new Promise<string>((r) => child.on('exit', (code, sig) => r((gone = sig ?? String(code)))))
    // 等 git bundle 真的在写临时文件（和 waitStep 一样每 2 毫秒看一眼，最多 60 秒）；子进程先自己退出了（没赶上）就别再等
    let half: string | undefined
    for (const end = Date.now() + 60_000; !half && gone === null && Date.now() < end; ) {
      half = existsSync(day) ? readdirSync(day).find((f) => f.endsWith('.tmp') && f.includes('.bundle.')) : undefined
      if (!half) await new Promise((r) => setTimeout(r, 2))
    }
    const waited = lap()
    expect(gone, '子进程在 bundle 写临时文件之前就退出了').toBeNull()
    expect(half).toBeTruthy()
    process.kill(-child.pid!, 'SIGKILL')
    expect(await exited).toBe('SIGKILL')
    // 整组（node 和它起的 git bundle）都没了才看现场，同 killedRebase
    for (const end = Date.now() + 20_000; Date.now() < end && groupAliveOf(child.pid!); ) await new Promise((r) => setTimeout(r, 20))
    expect(groupAliveOf(child.pid!), '被杀的打包进程起的 git 20 秒还没走完').toBe(false)
    const killed = lap()
    expect(stuckRefs(v.a)).toEqual(v.stuck)
    expect(readdirSync(day)).toContain(half)
    expect(recordLines(v.a)).toEqual([])

    const p = await packOldBackups(v.a)
    const reopened = lap()
    expect(p).toMatchObject({ refs: 400, deleted: 400, bundle: `${DAY()}/${OLD_BACKUP_BUNDLE}`, list: `${DAY()}/${OLD_BACKUP_LIST}` })
    expect(recycled(v.a)).toEqual([`${DAY()}/${OLD_BACKUP_BUNDLE}`, `${DAY()}/${OLD_BACKUP_LIST}`, `${RECYCLE_DIR}/记录.txt`].sort())
    expect(recordLines(v.a)).toHaveLength(1)
    expect(restoreByRecord(v, recordLines(v.a)[0]!)).toEqual(v.stuck)
    console.log(`[被杀在半路] 造库 ${made} 毫秒，起子进程到看见临时文件 ${waited}，杀掉到整组没了 ${killed}，再打开打包 ${reopened}，恢复核对 ${lap()}`)
  })

  it('打包、记好了没来得及删就被杀（记号都还在、回收处已有完整的一份）：再打开盖掉同名的那份、不重记一行，结果一样', async () => {
    const v = makeOldRefsVault(root, { groups: 20 })
    const first = await packOldBackups(v.a)
    // 比装了什么，不比字节：git 打包时多线程找差异，同样的内容两次打出来字节常常不一样（这台 Mac 上 30 次里 9 次）
    const heads = () => sh(v.a, 'bundle', 'list-heads', first!.bundle!)
    const firstHeads = heads()
    const line = recordLines(v.a)[0]!
    // 记号原样放回去（就是被杀在删之前的样子）
    const back = [...v.stuck].map(([r, sha]) => `create ${r} ${sha}`).join('\n') + '\n'
    execFileSync('git', ['update-ref', '--stdin'], { cwd: v.a, input: back })
    expect(stuckRefs(v.a)).toEqual(v.stuck)
    const again = await packOldBackups(v.a)
    expect(again).toEqual(first)
    expect(recycled(v.a)).toEqual([first!.bundle!, first!.list!, `${RECYCLE_DIR}/记录.txt`].sort())
    expect(heads()).toBe(firstHeads)
    sh(v.a, 'bundle', 'verify', '--quiet', first!.bundle!)
    expect(recordLines(v.a)).toEqual([line])
    expect(stuckRefs(v.a).size).toBe(0)
  })

  it('没有 stuck-* 的库：什么都不做（不建回收处），recover-* 照旧不动；同时开两次只跑一遍', async () => {
    const v = makeOldRefsVault(root, { groups: 0 })
    expect(await packOldBackups(v.a)).toBeNull()
    expect(existsSync(join(v.a, RECYCLE_DIR))).toBe(false)
    expect(recoverRefs(v.a)).toEqual(v.recover)

    const w = makeOldRefsVault(join(root, 'w'), { groups: 5 })
    const [x, y] = await Promise.all([packOldBackups(w.a), packOldBackups(w.a)])
    expect(x).toBe(y)
    expect(x?.deleted).toBe(20)
    expect(recordLines(w.a)).toHaveLength(1)
  })
})
