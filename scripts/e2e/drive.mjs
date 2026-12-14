// 端到端驱动：用 playwright 的 _electron 启动开发构建（先 npm run build），数据放隔离目录（--data-dir），不碰真实文献库。
// 在 macOS 上带 E2E=1 启动（测试模式，见 src/main/testMode.ts）：窗口不出现在屏幕上、不抢焦点，访达、打开面板、右键菜单只记到 globalThis.srScreen。
// 用法见 scripts/e2e/smoke.mjs。原生右键菜单 playwright 点不到：菜单栏命令用 app.evaluate 调菜单项的 click()，
// 右键菜单里的动作直接调 window.api 的同一个接口。
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FAKE_MINERU, SAMPLE_A, SAMPLE_B } from './sample/index.mjs'

// playwright 用工作区里装的那份（devDependencies，和画布笔记的 @playwright/test 同一版）；PLAYWRIGHT_ROOT 能指到别处的
const require = createRequire(process.env.PLAYWRIGHT_ROOT ?? import.meta.url)
const { _electron } = require('playwright')

// fileURLToPath：Windows 上 URL 的 pathname 是 /D:/…，当不了工作目录
export const ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '')
export const SHOTS = process.env.E2E_SHOTS ?? `${ROOT}/tmp/shots`
// 测试论文：E2E_PAPER=<一篇双栏英文论文的 PDF>、E2E_PAPER2=<另一篇>；没给就用仓库自带的样本（scripts/e2e/sample，虚构的两篇）
export const PAPER = process.env.E2E_PAPER || SAMPLE_A
export const PAPER2 = process.env.E2E_PAPER2 || SAMPLE_B
/** 用的是仓库自带的样本 A（脚本里按样本里的字找东西的那几步只在这时做） */
export const IS_SAMPLE = PAPER === SAMPLE_A
mkdirSync(SHOTS, { recursive: true })

/**
 * MinerU 用哪个：E2E_MINERU=real 用设置里默认的那个（~/.mineru-venv，没装就是没装）；E2E_MINERU=<mineru-kit 的路径> 用那个；
 * 不给时样本论文用假 MinerU（sample/fake-mineru.sh，输出是真 MinerU 录下来的，几百毫秒出结果），别的论文用默认的。
 * 只在新数据目录（还没有 settings.json）时写进设置，脚本自己后面再改 mineruPath 的照它改的。
 */
export const MINERU = process.env.E2E_MINERU === 'real' ? null : process.env.E2E_MINERU || (IS_SAMPLE ? FAKE_MINERU : null)

/** 跳过：打一行原因，退出码 77（all.mjs 记成「跳过」，不算过） */
export const SKIP_CODE = 77
export function skip(reason) {
  console.log(`跳过：${reason}`)
  process.exit(SKIP_CODE)
}
/**
 * 起 Playwright 自己的浏览器（connector、word、writing、inspiration）：E2E_CHROME 给一个 Chrome / Chromium 的可执行文件就用它；
 * 不给用 Playwright 装的那份（PLAYWRIGHT_BROWSERS_PATH 能指别处），没装就跳过并说怎么装。persistent 给数据目录时起带插件的持久会话。
 */
export async function launchBrowser(opts = {}, persistent = null) {
  const { chromium } = require('playwright')
  const o = { ...opts, ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}) }
  try {
    return persistent ? await chromium.launchPersistentContext(persistent, o) : await chromium.launch(o)
  } catch (e) {
    if (/Executable doesn't exist/.test(e.message)) skip(`没装 Playwright 的浏览器：在 apps/pararead 下 pnpm exec playwright install ${persistent ? 'chromium' : 'chromium-headless-shell'}，或给 E2E_CHROME=<可执行文件>`)
    throw e
  }
}
/** 要用固定端口的脚本（Word 插件 27484、浏览器插件 27485）：那个口已经有程序在听（多半是正在用的 ParaRead）就跳过，免得测到它身上 */
export async function needFreePort(port, what) {
  const busy = await new Promise((res) => {
    const s = createServer()
    s.once('error', () => res(true))
    s.listen(port, '127.0.0.1', () => s.close(() => res(false)))
  })
  if (busy) skip(`${port} 端口已经有程序在听（多半是正在用的 ParaRead）：${what}要用这个口，先退出它再跑`)
}
/** 真问 DeepSeek 的脚本：没有 Key 就跳过 */
export function needDeepseek(what = '这个脚本真问 DeepSeek') {
  if (!process.env.DEEPSEEK_API_KEY) skip(`没有 DEEPSEEK_API_KEY（${what}）`)
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** opts.mineru：这个数据目录用的 MinerU，默认 MINERU；null 表示不写（导入的不是样本论文、想让软件照它自己的找法来） */
export async function launch(dir, env = {}, opts = {}) {
  const mineru = 'mineru' in opts ? opts.mineru : MINERU
  const dataDir = resolve(dir) // --data-dir 要绝对路径
  mkdirSync(dataDir, { recursive: true })
  // 新数据目录：onboarded 写明 false（设置文件里没有这一项时软件当成老用户、不出引导）
  if (mineru && !existsSync(`${dataDir}/settings.json`)) writeFileSync(`${dataDir}/settings.json`, JSON.stringify({ onboarded: false, mineruPath: mineru }), { mode: 0o600 })
  // E2E_APP=装好的 .app 里的可执行文件（/Applications/ParaRead.app/Contents/MacOS/ParaRead）时测打包后的正式版
  const packaged = process.env.E2E_APP
  const app = await _electron.launch({
    executablePath: packaged ?? `${ROOT}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`,
    // E2E_MAIN=<另一份构建的 main/index.js>（放在 apps/pararead 里面，好找到 node_modules）：量改前改后时跑改前那份
    args: packaged ? [`--data-dir=${dataDir}`] : [process.env.E2E_MAIN ?? `${ROOT}/out/main/index.js`, `--data-dir=${dataDir}`],
    cwd: ROOT,
    // 界面语言固定简体中文（脚本按中文文案找按钮）；要截别的语言传 PARAREAD_UI_LANG
    // 测试模式只在 macOS 上开：Windows 上从不显示的窗口截不了图（CI 是 GitHub 的机器，照旧显示窗口）
    env: { PARAREAD_UI_LANG: 'zh', ...process.env, ...(process.platform === 'darwin' ? { E2E: '1' } : {}), ...env },
    timeout: 60000
  })
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  // E2E_OFFSCREEN=1：测试窗口挪到屏幕外，不挡正在用这台电脑的人（截图照样能拍）
  if (process.env.E2E_OFFSCREEN) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.setPosition(-3000, 60)))
  return { app, win }
}

// 在 root 里从 a 开头拖到 b 结尾（真鼠标），先把它滚到眼前
export async function dragSelect(win, rootSel, a, b) {
  const p = await win.evaluate(
    ({ rootSel, a, b }) => {
      const root = [...document.querySelectorAll(rootSel)].find((x) => x.textContent.replace(/\s+/g, ' ').includes(a))
      if (!root) return null
      root.scrollIntoView({ block: 'center' })
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const nodes = []
      for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n)
      const flat = nodes.map((n) => n.data).join('')
      const at = (k) => {
        for (const n of nodes) {
          if (k < n.data.length) return [n, k]
          k -= n.data.length
        }
        return null
      }
      const i = flat.indexOf(a)
      const j = flat.indexOf(b, i) + b.length
      const [n1, o1] = at(i)
      const [n2, o2] = at(j - 1)
      const r1 = document.createRange()
      r1.setStart(n1, o1)
      r1.setEnd(n1, o1 + 1)
      const r2 = document.createRange()
      r2.setStart(n2, o2)
      r2.setEnd(n2, o2 + 1)
      const x = r1.getBoundingClientRect()
      const z = r2.getBoundingClientRect()
      return { x1: x.left + 1, y1: x.top + x.height / 2, x2: z.right - 1, y2: z.top + z.height / 2 }
    },
    { rootSel, a, b }
  )
  if (!p) throw new Error(`没找到：${a}`)
  await sleep(300)
  // 滚动以后再量一次
  await win.mouse.move(p.x1, p.y1)
  await win.mouse.down()
  await win.mouse.move(p.x2, p.y2, { steps: 12 })
  await win.mouse.up()
  await sleep(500)
}

export async function shot(win, name) {
  const f = `${SHOTS}/${name}.png`
  await win.screenshot({ path: f })
  return f
}

// 退出：走 app.quit()，10 秒没退就杀掉并报错（退出卡住本身就是 bug）
export async function close(app) {
  const pid = app.process().pid
  app.evaluate(({ app }) => app.quit()).catch(() => {})
  for (let i = 0; i < 20; i++) {
    await sleep(500)
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
  }
  process.kill(pid, 'SIGKILL')
  throw new Error('应用 10 秒没退出')
}
