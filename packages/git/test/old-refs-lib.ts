/**
 * 打开库时打包旧版备份记号的测试用的库（task-urq7b，pack-old-refs.test.ts 和端到端 urq7b-pack-old-refs.spec.ts 共用）：
 * 照 0.5.16 及以前「修回同步前」留的样子，每次在 refs/canvas-notes/stuck-<时间>/ 下记 orig、worktree、head、onto 四个。
 * orig（同步前的分支）和一部分 head、onto 指分支历史里的提交；worktree（当时的工作区搭的提交）、另一部分 head（卡住期间的提交）、
 * onto（远程那头）指只有记号指着的提交。另有这一版自己的 recover-<时间> 三次，不该动。内容都是编的。
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { sh } from './stuck-lib'

export interface OldRefsVault {
  bare: string
  a: string
  /** stuck-* 记号名 → 提交号 */
  stuck: Map<string, string>
  /** 指的提交只有记号指着（分支历史里没有）的那些 */
  only: Set<string>
  /** recover-* 记号名 → 提交号 */
  recover: Map<string, string>
}

const p2 = (n: number) => String(n).padStart(2, '0')
/** stuck-20261101-090000 起每次隔 37 分钟 */
export const stuckName = (i: number) => {
  const d = new Date(2026, 10, 1, 9, 0, 0)
  d.setMinutes(d.getMinutes() + i * 37)
  return `stuck-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`
}

const refsOf = (dir: string, prefix: string) =>
  new Map(
    sh(dir, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/canvas-notes/')
      .split('\n')
      .filter((l) => l.startsWith(prefix))
      .map((l) => l.split(' ') as [string, string]),
  )
export const stuckRefs = (dir: string) => refsOf(dir, 'refs/canvas-notes/stuck-')
export const recoverRefs = (dir: string) => refsOf(dir, 'refs/canvas-notes/recover-')

/**
 * 造库：远程裸仓库、本机 a（分支 main 上 history 次提交，推上去了）、groups 次「修回同步前」留的 4 个记号 = groups × 4 个 stuck-*。
 * bigGroups 次的 worktree 带一个 bigBytes 的随机文件（打包要一阵子，好在半路杀掉）
 */
export function makeOldRefsVault(root: string, o: { groups: number; history?: number; bigGroups?: number; bigBytes?: number; aName?: string }): OldRefsVault {
  const bare = join(root, 'remote.git')
  const a = join(root, o.aName ?? 'a')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  execFileSync('git', ['clone', '-q', bare, a], { stdio: 'pipe' })
  sh(a, 'config', 'user.name', 'Test')
  sh(a, 'config', 'user.email', 'test@example.com')
  const history = o.history ?? 40
  const at = 1_764_000_000
  // 一次 fast-import 写完分支历史和所有记号（一个一个 commit-tree 要起几千个进程）
  const chunks: Buffer[] = []
  const out = (s: string | Buffer) => chunks.push(typeof s === 'string' ? Buffer.from(s) : s)
  const data = (b: string | Buffer) => {
    const buf = typeof b === 'string' ? Buffer.from(b) : b
    out(`data ${buf.length}\n`)
    out(buf)
    out('\n')
  }
  let mark = 0
  const commit = (ref: string, from: string | null, files: [string, string | Buffer][], msg: string, t: number) => {
    const m = ++mark
    out(`commit ${ref}\nmark :${m}\ncommitter Test <test@example.com> ${t} +0800\n`)
    data(msg)
    if (from) out(`from ${from}\n`)
    for (const [path, body] of files) {
      out(`M 100644 inline ${path}\n`)
      data(body)
    }
    return `:${m}`
  }
  const main: string[] = []
  for (let i = 0; i < history; i++) main.push(commit('refs/heads/main', main.at(-1) ?? null, [[`笔记/第${i}篇.md`, `# 第 ${i} 篇\n\n编的内容 ${i}\n`]], `更新 1 个文件：笔记/第${i}篇`, at + i * 600))
  const want: [string, string][] = []
  const only = new Set<string>()
  for (let g = 0; g < o.groups; g++) {
    const base = `refs/canvas-notes/${stuckName(g)}`
    const onBranch = main[(g * 7) % history]!
    const t = at + history * 600 + g * 60
    const big: [string, Buffer][] = g < (o.bigGroups ?? 0) ? [[`附件/动图/片段${g}.gif`, randomBytes(o.bigBytes ?? 0)]] : []
    // orig：同步前的分支，后来修回去了，在分支历史里
    want.push([`${base}/orig`, onBranch])
    // worktree：当时的工作区搭的提交，只有记号指着
    const w = commit(`${base}/worktree`, onBranch, [[`笔记/第${g % history}篇.md`, `# 当时的工作区 ${g}\n\n没提交的字 ${g}\n`], ...big], '同步中断时的工作区（恢复到同步前之前记下的）', t)
    want.push([`${base}/worktree`, w])
    only.add(`${base}/worktree`)
    // head：一半是卡住期间往分离的 HEAD 上的提交（只有记号指着），一半就是分支上的
    if (g % 2 === 0) {
      want.push([`${base}/head`, commit(`${base}/head`, onBranch, [[`日记/2026-11-${p2((g % 28) + 1)}.md`, `- [x] 卡住时勾掉的 ${g}\n`]], '画布今日：勾掉一条', t + 1)])
      only.add(`${base}/head`)
    } else want.push([`${base}/head`, onBranch])
    // onto：远程那头，三次里有一次是另一台推的、后来没合进来的
    if (g % 3 === 0) {
      want.push([`${base}/onto`, commit(`${base}/onto`, onBranch, [[`笔记/从另一台来的${g}.md`, `另一台写的 ${g}\n`]], 'b 新写一篇', t + 2)])
      only.add(`${base}/onto`)
    } else want.push([`${base}/onto`, main[(g * 7 + 3) % history]!])
  }
  // 分支上的那几个用 reset 指过去（fast-import 里 reset 一个记号到某个 mark）
  for (const [ref, sha] of want) if (!only.has(ref)) out(`reset ${ref}\nfrom ${sha}\n\n`)
  // 这一版自己留的 recover-<时间>（最近 3 次）
  for (const r of ['recover-20261205-100000', 'recover-20261206-100000', 'recover-20261207-100000'])
    for (const k of ['orig', 'worktree', 'head', 'onto']) out(`reset refs/canvas-notes/${r}/${k}\nfrom ${main.at(-1)}\n\n`)
  out('done\n')
  execFileSync('git', ['fast-import', '--quiet', '--done'], { cwd: a, input: Buffer.concat(chunks), stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 << 20 })
  sh(a, 'checkout', '-q', 'main')
  sh(a, 'push', '-q', '-u', 'origin', 'main')
  const stuck = stuckRefs(a)
  if (stuck.size !== o.groups * 4) throw new Error(`造出 ${stuck.size} 个 stuck 记号，该有 ${o.groups * 4} 个`)
  return { bare, a, stuck, only, recover: recoverRefs(a) }
}
