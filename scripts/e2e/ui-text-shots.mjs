// 界面文字施工（task-7p6yu，家族术语）的修前修后截图：新数据目录（空文献库），浅色、深色各一套：文献库、设置每一页（按左栏顺序）。
// node scripts/e2e/ui-text-shots.mjs <新的数据目录> <before|after>   截图放 E2E_SHOTS；修前那份构建用 E2E_MAIN 指过去
import { close, launch, shot, sleep } from './drive.mjs'

const [dataDir, tag = 'after'] = process.argv.slice(2)
if (!dataDir) throw new Error('用法：node scripts/e2e/ui-text-shots.mjs <新的数据目录> <before|after>')

const { app, win } = await launch(dataDir)
win.on('pageerror', (e) => console.log('pageerror:', e.message))
try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820))
  await sleep(1500)
  for (const theme of ['light', 'dark']) {
    // 首次引导算走过（截文献库）；主题设置照存，测试模式里不上屏的窗口不跟 nativeTheme 换 prefers-color-scheme，另用 emulateMedia 换
    await win.evaluate((t) => window.api.setSettings({ onboarded: true, theme: t }), theme)
    await win.reload()
    await win.emulateMedia({ colorScheme: theme })
    await sleep(1500)
    console.log(await shot(win, `pararead-${theme}-01-文献库-${tag}`))
    const opened = app.waitForEvent('window', { timeout: 5000 }).catch(() => null)
    await win.evaluate(() => window.api.openSettings('general'))
    const sw = (await opened) ?? app.windows().find((w) => w !== win)
    await sw.waitForLoadState('domcontentloaded')
    await sw.emulateMedia({ colorScheme: theme })
    await sleep(900)
    const items = sw.locator('.set-nav .nav-item')
    const n = await items.count()
    for (let i = 0; i < n; i++) {
      await items.nth(i).click()
      await sleep(i === 2 ? 2000 : 700)
      console.log(await shot(sw, `pararead-${theme}-set-${String(i + 1).padStart(2, '0')}-${tag}`))
    }
    await sw.close()
    await sleep(300)
  }
} finally {
  await close(app).catch((e) => console.log('退出:', e.message))
}
