// 出错兜底（task-h0ybb）：界面出错不再整窗空白，日志里查得到。全程真点。
//  1. 右栏注入一个无限更新（React #185，同 0.2.7 用户那次）：只右栏换成出错卡「这一块出错了 · 重新载入这一块」，正文、左栏照常；
//     main.log 有一条 renderer-render，带组件栈；取消注入后点「重新载入这一块」，AI 问答回来；
//  2. 整个窗口注入渲染错误：出错页「出错了」+「重新载入」「打开日志文件夹」；点「查看原始输出」看得到错误；点「重新载入」回到文献库；
//  3. 页面进程崩掉（forcefullyCrashRenderer）：main.log 记 render-process-gone，弹提示（测试模式下只记下来、选第一项「重新载入」），页面回来；
//  4. 页面卡死（死循环）后报没有响应：main.log 记 unresponsive，选「重新载入」，页面回来。
// 用法（先 pnpm run build）：node scripts/e2e/crash-guard.mjs <新的数据目录>
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { close, launch, PAPER, shot, sleep } from './drive.mjs'

const dir = resolve(process.argv[2] ?? `${process.cwd()}/tmp/data-crash-guard`)
const { app, win } = await launch(dir)
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass || fails.push(name))
const log = () => readFileSync(`${dir}/main.log`, 'utf8')
const until = async (f, ms = 15000) => {
  for (let t = 0; t < ms; t += 200) {
    const v = await f().catch(() => null)
    if (v) return v
    await sleep(200)
  }
  return null
}
// 页面回来了没有：经主进程问（页面进程崩掉以后 Playwright 手上的那一页就不能用了）
const alive = () =>
  until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript("!!document.querySelector('.mw, .reader')").catch(() => false)), 20000)

try {
  await sleep(800)
  await ev(() => window.api.setSettings({ onboarded: true, rightCollapsed: false, chatFloat: false }))
  await win.emulateMedia({ colorScheme: 'dark' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900))
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  for (let i = 0; i < 60 && !(await ev((x) => window.api.getPaper(x), id)).reflow.ready; i++) await sleep(1000)
  await win.dblclick(`[data-paper="${id}"]`)
  await win.locator('.col-right .chat').waitFor({ timeout: 20000 })

  // 1. 右栏无限更新
  const before = log().length
  await ev(() => window.prTestCrash('right', 'loop'))
  const card = await until(() => win.locator('.col-right [data-testid=panel-crash]').count())
  ok('右栏出错：只右栏换成出错卡', !!card && (await win.locator('.reader').count()) === 1 && (await win.locator('.mid-body > *').count()) > 0)
  ok('出错卡写「这一块出错了 · 重新载入这一块」', (await win.locator('.col-right [data-testid=panel-crash] .crash-card-t').innerText()).replace(/\s+/g, ' ').trim() === '这一块出错了 · 重新载入这一块')
  ok('左栏、正文照常能点：切到重排', await win.locator('.mid-bar .mode-seg .seg-item', { hasText: '重排' }).click().then(() => true, () => false))
  await sleep(500)
  console.log(await shot(win, 'crash-panel'))
  const added = await until(async () => {
    const l = log().slice(before)
    return /\[renderer-render\] \[right\] Error: Minified React error #185|\[renderer-render\] \[right\] Error: Maximum update depth/.test(l) && /组件：/.test(l) ? l : null
  })
  ok('main.log 记了右栏这次出错，带组件栈', !!added, (added ?? log().slice(before)).slice(0, 300))
  await ev(() => window.prTestCrash('right', false))
  await win.locator('.col-right [data-testid=panel-crash] .crash-link').click()
  ok('点「重新载入这一块」：AI 问答回来了', !!(await until(() => win.locator('.col-right .chat [data-testid=ai-input]').count())))

  // 2. 整个窗口出错
  await ev(() => window.prTestCrash('window'))
  await win.locator('[data-testid=crash-page]').waitFor({ timeout: 5000 })
  ok('整窗出错：出错页「出错了」，有「重新载入」「打开日志文件夹」', (await win.locator('.crash-head').innerText()).trim() === '出错了' && (await win.locator('.crash-acts .btn', { hasText: '重新载入' }).count()) === 1 && (await win.locator('.crash-acts .btn', { hasText: '打开日志文件夹' }).count()) === 1)
  console.log(await shot(win, 'crash-window'))
  await win.locator('.crash-tg', { hasText: '查看原始输出' }).click()
  ok('「查看原始输出」：看得到哪一块、错误', /出错的地方：整个窗口[\s\S]*测试注入的渲染错误：window/.test(await win.locator('[data-testid=crash-raw]').innerText()))
  console.log(await shot(win, 'crash-window-raw'))
  await win.locator('.crash-acts .btn', { hasText: '打开日志文件夹' }).click()
  await sleep(300)
  ok('「打开日志文件夹」：在访达里显示 main.log', (await app.evaluate(() => globalThis.srScreen)).some((s) => s.includes('在访达中显示') && s.endsWith('main.log')))
  ok('main.log 记了整窗这次', /\[renderer-render\] \[window\] Error: 测试注入的渲染错误：window/.test(log()))
  await win.locator('.crash-acts .btn', { hasText: '重新载入' }).click()
  ok('点「重新载入」：软件回来了，没有出错页', !!(await alive()) && (await win.locator('[data-testid=crash-page]').count()) === 0)

  // 3. 页面进程崩掉
  const nShots = (await app.evaluate(() => globalThis.srScreen.length))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer())
  const gone = await until(async () => /\[render-process-gone\] 主窗口 reason=\w+/.test(log()))
  ok('页面进程崩掉：main.log 记了 render-process-gone', !!gone)
  ok('弹了提示（测试模式只记下来，选第一项「重新载入」）', !!(await until(() => app.evaluate((n) => globalThis.srScreen.slice(n).some((s) => s.includes('提示框')), nShots))))
  ok('页面回来了', !!(await alive()) && /\[render-process-gone\] 主窗口 重新载入/.test(log()))

  // 4. 卡死：页面里死循环，主进程收到没有响应，选「重新载入」
  await app.evaluate(({ dialog }) => {
    globalThis.__askedUnresponsive = 0
    dialog.showMessageBox = async () => (globalThis.__askedUnresponsive++, { response: 1, checkboxChecked: false })
  })
  void win.evaluate(() => {
    for (;;);
  }).catch(() => {})
  await sleep(500)
  // 系统的卡死检测要等用户有输入才报，测试窗口不上屏、没有输入：手动发一次「没有响应」，后面的处理是真的
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('unresponsive'))
  ok('没有响应：main.log 记了 unresponsive、问了一次', !!(await until(async () => /\[unresponsive\] 主窗口 没有响应/.test(log()) && (await app.evaluate(() => globalThis.__askedUnresponsive)) === 1)))
  ok('选「重新载入」：卡死的页面结束掉重新载入，回来了', !!(await alive()) && /\[unresponsive\] 主窗口 重新载入/.test(log()))
  ok('自己结束的页面进程不再弹「窗口出错了」', (await app.evaluate(() => globalThis.__askedUnresponsive)) === 1)
} catch (e) {
  fails.push(String(e?.stack ?? e))
  console.log('出错', e)
} finally {
  await close(app).catch(() => {})
}
if (fails.length) {
  console.log(`没过 ${fails.length} 项：\n${fails.join('\n')}`)
  process.exit(1)
}
console.log('全过')
