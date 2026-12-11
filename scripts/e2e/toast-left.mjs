// 提示弹在左栏底部（偏好「提示弹在左栏底部」，task-ga8e5）：ParaRead 和画布笔记同一份提示（@cn/design/toast）。
// 真点：文献库里双击仅链接的一篇（「这篇尚无 PDF…」）、⌘⌫ 删一篇（「已删除 · 撤销」，两条往上叠），点「撤销」论文回来；
// 补 PDF 时选了一个不是 PDF 的文件（「没补上：…」出错的样子，role=alert）；打开一篇 PDF，阅读页左栏收着时导出对话（贴窗口左下角），
// 显示左栏再导出一次（在阅读页左栏最下面）。量：框在左栏里、在底下「会员 / 自带 Key」那块上面、不压中间。
// E2E_PAPER=<一篇 PDF> [E2E_THEME=dark] node scripts/e2e/toast-left.mjs <新的数据目录>
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { close, launch, PAPER, shot, sleep } from './drive.mjs'

if (!PAPER) throw new Error('要 E2E_PAPER：一篇 PDF')
const PORT = 27600 + Math.floor(Math.random() * 300)
const { app, win } = await launch(process.argv[2] ?? mkdtempSync(join(tmpdir(), 'pararead-toast-')), { DEEPSEEK_API_KEY: '', PARAREAD_CONNECTOR_PORT: String(PORT) })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass || fails.push(name))
const box = (l) => l.boundingBox()
const inside = (a, b) => !!a && !!b && a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.width <= b.x + b.width + 0.5 && a.y + a.height <= b.y + b.height + 0.5
const apart = (a, b) => a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5
/** 等进场动画走完：位置连着两次量一样 */
async function settled(l) {
  let last = ''
  for (let i = 0; i < 40; i++) {
    const b = JSON.stringify(await l.boundingBox())
    if (b === last && b !== 'null') return
    last = b
    await sleep(120)
  }
}
// .toast：改之前、改之后都有这个类（E2E_MAIN 指到旧构建时截修前的图）
const toastOf = (text) => win.locator('.toast', { hasText: text })

try {
  await sleep(1000)
  await ev((theme) => window.api.setSettings({ onboarded: true, theme }), process.env.E2E_THEME ?? 'light')
  // 测试模式里窗口不上屏，系统外观的变化传不到页面：直接换页面的 prefers-color-scheme
  await win.emulateMedia({ colorScheme: process.env.E2E_THEME === 'dark' ? 'dark' : 'light' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  const a = (await ev(() => window.api.importLink({ title: 'A Field Study of Reading Habits', doi: '10.5555/fake.0001', url: 'https://example.org/paper/1', authors: ['Lin Wei'], year: 2021 }))).paper
  const b = (await ev(() => window.api.importLink({ title: 'Notes on Margin Annotations', doi: '10.5555/fake.0002', url: 'https://example.org/paper/2', authors: ['Ada Moss'], year: 2022 }))).paper
  await sleep(800)

  // 1. 双击仅链接的一篇：「这篇尚无 PDF」
  await win.dblclick(`[data-paper="${a.id}"]`)
  const noPdf = toastOf('尚无 PDF')
  await noPdf.waitFor()
  // 2. 选另一篇 ⌘⌫ 删：「已删除 · 撤销」，叠在下面
  await win.click(`[data-paper="${b.id}"]`)
  await win.keyboard.press('Meta+Backspace')
  const del = toastOf('已删除')
  await del.waitFor()
  await settled(del)
  // 改之前只有一条（后来的盖掉先来的）：量不到就当没有
  if (await noPdf.count()) await settled(noPdf)
  const sb = await box(win.locator('aside.sb'))
  const foot = await box(win.locator('.sb-foot'))
  const main = await box(win.locator('.mw-main'))
  const t1 = (await noPdf.count()) ? await box(noPdf) : null
  const t2 = await box(del)
  ok('两条都在文献库左栏里', !!t1 && inside(t1, sb) && inside(t2, sb), JSON.stringify({ t1, t2, sb }))
  ok('不压中间、不压底下「会员 / 自带 Key」那块', !!t1 && apart(t1, main) && apart(t2, main) && apart(t1, foot) && apart(t2, foot))
  ok('新的在下面、贴着底下那块上面 8；旧的往上叠', !!t1 && t2.y >= t1.y + t1.height && Math.abs(foot.y - 8 - (t2.y + t2.height)) <= 1, JSON.stringify({ t2, foot }))
  ok('宽跟着左栏（两边各让 8）', Math.abs(t2.x - (sb.x + 8)) <= 1 && Math.abs(t2.width - (sb.width - 16)) <= 1)
  ok('读屏：status', (await del.getAttribute('role')) === 'status')
  console.log(await shot(win, 'toast-left-library'))
  await del.getByRole('button', { name: '撤销' }).click()
  await sleep(800)
  ok('点「撤销」：删的那篇回来了', (await ev(() => window.api.listPapers())).some((p) => p.id === b.id))

  // 3. 补 PDF 选了个不是 PDF 的：出错的样子
  const bad = join(tmpdir(), `not-a-pdf-${Date.now()}.txt`)
  writeFileSync(bad, 'just text')
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })
  }, bad)
  await win.click(`[data-paper="${a.id}"]`)
  await win.locator('.insp-link button', { hasText: '补上 PDF' }).click()
  const err = toastOf('没补上')
  await err.waitFor({ timeout: 15000 }).catch(() => {})
  ok('补上一个不是 PDF 的：出错的提示（role=alert、红色）', (await err.count()) === 1 && (await err.getAttribute('role')) === 'alert' && (await err.getAttribute('data-tone')) === 'error', (await win.locator('.toast').allInnerTexts()).join(' | '))
  if (await err.count()) ok('出错的提示也在左栏里', inside(await box(err), sb))

  // 4. 阅读页：导出对话，提示在阅读页左栏最下面
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  for (let i = 0; i < 60; i++) {
    await sleep(1000)
    if ((await ev((x) => window.api.getPaper(x), r.paper.id)).reflow.ready) break
  }
  await win.locator(`[data-paper="${r.paper.id}"]`).waitFor()
  await win.dblclick(`[data-paper="${r.paper.id}"]`)
  await win.locator('.reader').waitFor()
  const out = join(tmpdir(), `chat-${Date.now()}.md`)
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })
  }, out)
  const exp = toastOf('已导出到')
  const exportChat = async () => {
    await win.locator('.reader button[title="导出对话 Markdown"]').click()
    await exp.waitFor({ timeout: 15000 })
    await sleep(300)
    await settled(exp)
  }
  // 阅读页左栏收着（打开时默认）：贴窗口左下角（这一页没有图标栏和底栏，离左、离底 8）
  if (await win.locator('.reader .col-left').count()) await win.locator('.reader .col-left button[title^="隐藏左栏"]').click()
  await exportChat()
  const f = await box(exp)
  const vh = await ev(() => innerHeight)
  ok('阅读页左栏收起：贴窗口左下角（离左、离底 8）', Math.abs(f.x - 8) <= 1 && Math.abs(vh - 8 - (f.y + f.height)) <= 1, JSON.stringify(f))
  console.log(await shot(win, 'toast-left-reader-folded'))
  // 显示左栏再导出一次：在阅读页左栏最下面
  await win.locator('.reader button[title^="显示左栏"]').click()
  await win.locator('.reader .col-left').waitFor()
  await sleep(300)
  await exportChat()
  const col = await box(win.locator('.reader .col-left'))
  const e = await box(exp)
  ok('阅读页：在左栏里、贴左栏底上面 8', inside(e, col) && Math.abs(col.y + col.height - 8 - (e.y + e.height)) <= 1, JSON.stringify({ e, col }))
  console.log(await shot(win, 'toast-left-reader'))
} finally {
  await close(app)
}
if (fails.length) {
  console.log(`没过 ${fails.length} 项：${fails.join('；')}`)
  process.exit(1)
}
console.log('全部通过')
