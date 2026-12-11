/**
 * 复现脚本（sync-repro.test.ts）起的「软件」：在一个单独的进程里用新版或旧版（开发版合并前那一份）的 @cn/git 同步一次，
 * 好让测试把它真的杀掉（断电）、叫它退出（退出软件时同步还在跑）。用 node --experimental-transform-types 跑，不经打包。
 *
 *   node child.ts <库> <新版或旧版的 index.ts> sync [联网上限毫秒]
 *     同步一次，结果一行 JSON 写到标准输出。收到 SIGUSR2 = 用户退出软件：照那一版画布笔记退出时做的（见 quit）
 *   node child.ts <库> <新版的 index.ts> pack
 *     打开库时打包旧版的 stuck-* 备份记号（packOldBackups），结果一行 JSON；pack-old-refs.test.ts 在半路把它杀掉
 */
import { execFileSync } from 'node:child_process'

const [dir, lib, what, timeout] = process.argv.slice(2) as [string, string, string, string | undefined]
const git = (await import(lib)) as typeof import('../../src/index.ts')
const isNew = 'recover' in git

/**
 * 退出软件：照画布笔记 main/index.ts 的 before-quit 做。新版先停下正在跑的同步（等它最多 5 秒），提交前看库是不是停在半路；
 * 旧版不停同步，直接 git add -A、git commit（库停在 rebase 上也照样提交到分离的 HEAD 上），然后进程退出（rebase 的 git 留着没人管）
 */
async function quit(stop: AbortController, run: Promise<unknown>) {
  if (isNew) {
    stop.abort(new Error('退出软件'))
    await Promise.race([run.catch(() => undefined), new Promise((r) => setTimeout(r, 5_000))])
  }
  const g = git.gitEnv()
  const sh = (args: string[]) => execFileSync(g.file, ['-c', 'core.quotepath=false', ...args], { cwd: dir, timeout: 10_000, encoding: 'utf8', stdio: 'pipe', env: g.env })
  let said = ''
  try {
    if (isNew && git.busyNowSync(dir)) said = '没提交：库停在半路上'
    else {
      const st = git.parseStatus(sh(git.STATUS_ARGS))
      if (st.length) {
        sh(['add', '-A'])
        sh(['commit', '-q', '-m', git.describeChanges(st)])
        said = `退出前提交了 ${st.length} 个文件`
      } else said = '没有要提交的'
    }
  } catch (e) {
    said = `退出前没提交上：${String((e as Error).message).split('\n')[0]}`
  }
  process.stdout.write(JSON.stringify({ quit: said }) + '\n')
  process.exit(0)
}

if (what === 'sync') {
  const stop = new AbortController()
  const run = git.sync(dir, { ...(timeout ? { timeoutMs: Number(timeout) } : {}), signal: stop.signal })
  process.on('SIGUSR2', () => void quit(stop, run))
  try {
    process.stdout.write(JSON.stringify({ result: await run }) + '\n')
  } catch (e) {
    process.stdout.write(JSON.stringify({ error: String((e as Error).message) }) + '\n')
  }
  // 等一下退出信号（测试有时在同步结束的那一刻才叫退出）
  setTimeout(() => process.exit(0), 200)
}

if (what === 'pack') {
  process.stdout.write(JSON.stringify({ result: await git.packOldBackups(dir) }) + '\n')
  process.exit(0)
}
