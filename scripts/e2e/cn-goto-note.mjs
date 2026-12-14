// ParaRead「在画布笔记中查看这篇的笔记」那颗按钮（task-a7qv9），两个软件一起真点：ParaRead 点了发出的 canvas-notes://open 交给一个测试模式的画布笔记（apps/notes/out）。
//  1. 没有笔记的 PDF：按钮是画布笔记的彩色 App 图标，提示「在画布笔记中新建这篇的笔记」，右键「在画布笔记中新建笔记」；
//     点了 → 发出 create=1 → 画布笔记在 PDF 旁边新建配对笔记（属性「来源」是这份 PDF）、打开；ParaRead 提示换成「查看」，
//     再点一次 → 不带 create → 画布笔记打开同一篇，库里不多一篇；
//  2. 有笔记的 PDF：提示「查看」，点了打开那一篇；
//  3. 只挪了笔记：ParaRead 算出的路径没有笔记，带 create=1，画布笔记找到挪走的那篇打开、底部说已移到哪，不新建；
//     PDF 和笔记一起被挪走：ParaRead 先在库里找回 PDF（壬线 relocate），笔记路径照新位置算，画布笔记直接打开那一篇。
// 画布笔记没构建（apps/notes/out/main/index.js）时跳过。
//   node scripts/e2e/cn-goto-note.mjs <数据目录>      E2E_THEME=dark 深色下走一遍（截图）
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { close, launch, PAPER, PAPER2, ROOT, shot, skip, sleep } from './drive.mjs'

const { _electron } = createRequire(import.meta.url)('playwright')

const NOTES = resolve(ROOT, '../notes')
const NOTES_MAIN = process.env.E2E_NOTES_MAIN ?? join(NOTES, 'out/main/index.js')
if (!existsSync(NOTES_MAIN)) skip('画布笔记没构建（apps/notes 里 pnpm build）')

const data = resolve(process.argv[2] ?? `${process.cwd()}/tmp/data-cn-goto-note`)
const vault = mkdtempSync(join(tmpdir(), 'pr-goto-vault-'))
const dir = '项目/论文'
const A = `${dir}/${basename(PAPER)}`
const B = `${dir}/${basename(PAPER2)}`
const noteOf = (p) => p.replace(/\.pdf$/i, ' 笔记.md')
mkdirSync(join(vault, dir), { recursive: true })
copyFileSync(PAPER, join(vault, A))
copyFileSync(PAPER2, join(vault, B))
writeFileSync(join(vault, noteOf(B)), `# ${basename(noteOf(B), '.md')}\n\nB 已经有的笔记\n`)
const git = (...a) => execFileSync('git', ['-C', vault, ...a], { encoding: 'utf8' })
execFileSync('git', ['init', '-q', '-b', 'main', vault])
git('config', 'user.email', 'e2e@example.com')
git('config', 'user.name', 'e2e')
git('add', '-A')
git('commit', '-qm', '开始')
const cnUser = mkdtempSync(join(tmpdir(), 'pr-goto-cn-user-'))
const dark = process.env.E2E_THEME === 'dark'
writeFileSync(join(cnUser, 'settings.json'), JSON.stringify({ lastVault: vault, knownVaults: [vault], appearance: { followSystem: false, skin: dark ? 'petrol' : 'sky', frame: 'b', winBg: 'aurora' } }))

const fails = []
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass || fails.push(name))
const until = async (f, ms = 15000) => {
  for (let t = 0; t < ms; t += 250) {
    const v = await f().catch(() => null)
    if (v) return v
    await sleep(250)
  }
  return null
}
const mds = (d) => readdirSync(join(vault, d)).filter((f) => f.endsWith('.md')).sort()

const { app, win } = await launch(data, { CN_USER_DATA: cnUser })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
// 测试模式里 openExternal 记成「用浏览器打开 <地址>」：只留地址
const sent = async () => (await app.evaluate(() => globalThis.srScreen ?? [])).filter((s) => s.includes('canvas-notes://open')).map((s) => s.slice(s.indexOf('canvas-notes://')))
let cn = null
try {
  await sleep(800)
  await ev(() => window.api.setSettings({ onboarded: true, display: 'src', lastMode: 'pdf' }))
  if (dark) await win.emulateMedia({ colorScheme: 'dark' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800))
  await ev((v) => window.api.cnConnect(v), vault)
  await ev(([v, d]) => window.api.cnSetFolders(v, [d]), [vault, dir])
  await ev(() => window.api.cnScan())
  const papers = await until(async () => {
    const l = await ev(() => window.api.listPapers())
    const a = l.find((p) => p.cn?.path === A)
    const b = l.find((p) => p.cn?.path === B)
    return a && b ? { a, b } : null
  })
  ok('库里的两篇列进文献库', !!papers)
  ok('没有笔记的那篇 cn.note 是 false，有笔记的是 true', papers.a.cn.note === false && papers.b.cn.note === true, JSON.stringify([papers.a.cn, papers.b.cn]))

  // 画布笔记：测试模式（窗口不上屏），同一个库
  cn = await _electron.launch({
    executablePath: resolve(NOTES, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
    args: [NOTES_MAIN],
    env: { ...process.env, CN_VAULT: vault, CN_USER_DATA: cnUser, CN_E2E: '1', CN_NO_AX: '1', CN_QUICK_KEY: 'Alt+Command+Shift+F19', CN_TRASH_DIR: mkdtempSync(join(tmpdir(), 'pr-goto-trash-')) },
    timeout: 60000,
  })
  const page = await cn.firstWindow()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('.vault b').waitFor({ timeout: 30000 })
  await sleep(1500)
  const toCn = (url) => cn.evaluate(({ app }, u) => app.emit('open-url', { preventDefault() {} }, u), url)
  const editorText = () => page.locator('.pane:not([hidden]) .cm-content').innerText()
  const toastText = () => page.getByTestId('toast').last().innerText()

  // 右键菜单：没笔记的那篇写「新建笔记」，图标是画布笔记的图
  await win.locator('.cn-nav .nav-item[data-cn-folder="项目/论文"]').click()
  await win.locator(`[data-paper="${papers.a.id}"]`).click({ button: 'right' })
  const item = win.locator('.pop.menu .menu-item', { hasText: process.env.E2E_MAIN ? '在画布笔记中查看笔记' : '在画布笔记中新建笔记' })
  await item.waitFor({ timeout: 5000 })
  ok('右键：没笔记的那篇是「在画布笔记中新建笔记」，图标是画布笔记的 App 图标', (await item.locator('img.app-ic').count()) === 1)
  console.log(await shot(win, `goto-menu-${dark ? 'dark' : 'light'}`))
  await win.keyboard.press('Escape')

  // 1. 打开没有笔记的那篇
  await win.dblclick(`[data-paper="${papers.a.id}"]`)
  const btn = win.locator('.cn-open')
  await btn.waitFor({ timeout: 15000 })
  // 原文看法（对照看法没装组件时顶上有一张「先装…」的卡，挡着截图）
  await ev(() => [...document.querySelectorAll('.mid-bar .seg-item')][0]?.click())
  await sleep(500)
  ok('顶栏按钮是画布笔记的彩色 App 图标', (await btn.locator('img.app-ic').count()) === 1)
  ok('提示「在画布笔记中新建这篇的笔记」', (await btn.getAttribute('title')).startsWith('在画布笔记中新建这篇的笔记'), await btn.getAttribute('title'))
  // 系统的悬停提示截不到：照按钮的 title 在按钮下面画一个同样的小框，截一张（交付页用）
  const tipShot = async (name) => {
    await btn.hover()
    await sleep(300)
    await ev(() => {
      const b = document.querySelector('.cn-open').getBoundingClientRect()
      const d = document.createElement('div')
      d.id = 'e2e-tip'
      d.textContent = document.querySelector('.cn-open').title
      Object.assign(d.style, { position: 'fixed', top: `${b.bottom + 6}px`, right: `${innerWidth - b.right}px`, font: '12px -apple-system', padding: '3px 7px', borderRadius: '5px', background: matchMedia('(prefers-color-scheme: dark)').matches ? '#3a3a3c' : '#f6f6f6', color: matchMedia('(prefers-color-scheme: dark)').matches ? '#eee' : '#222', boxShadow: '0 2px 8px rgba(0,0,0,.25)', zIndex: 99999, whiteSpace: 'nowrap' })
      document.body.append(d)
    })
    console.log(await shot(win, name))
    await ev(() => document.getElementById('e2e-tip')?.remove())
  }
  await tipShot(`goto-tip-new-${dark ? 'dark' : 'light'}`)
  // 顶栏按钮那一小块（交付页放大看小尺寸图标）
  const box = await btn.boundingBox()
  await win.screenshot({ path: join(process.env.E2E_SHOTS ?? `${ROOT}/tmp/shots`, `goto-btn-zoom-${dark ? 'dark' : 'light'}.png`), clip: { x: box.x - 40, y: box.y - 8, width: box.width + 80, height: box.height + 16 }, scale: 'device' })
  // E2E_MAIN（跑改前那份构建，拍修前截图）：拍到这里就停
  if (process.env.E2E_MAIN) throw new Error('修前截图拍完')
  await btn.click()
  let urls = await until(async () => ((await sent()).length ? sent() : null), 5000)
  ok('点了发出 create=1', urls?.at(-1)?.includes('create=1'), urls?.at(-1))
  await toCn(urls.at(-1))
  ok('画布笔记新建了配对笔记、打开', !!(await until(async () => existsSync(join(vault, noteOf(A))) && (await editorText()).includes(basename(noteOf(A), '.md')))))
  ok('笔记的属性「来源」是这份 PDF', readFileSync(join(vault, noteOf(A)), 'utf8').includes(`[[${basename(A)}]]`))
  ok('画布笔记底部说已新建', (await until(async () => /已新建/.test(await toastText()))) !== null)
  await sleep(500)
  console.log(await shot(page, `goto-cn-created-${dark ? 'dark' : 'light'}`))
  // 回 ParaRead：指上去重新问一次，提示换成「查看」
  await btn.hover()
  await until(async () => (await btn.getAttribute('title')).startsWith('在画布笔记中查看这篇的笔记'), 5000)
  ok('建好以后提示换成「在画布笔记中查看这篇的笔记」', (await btn.getAttribute('title')).startsWith('在画布笔记中查看这篇的笔记'), await btn.getAttribute('title'))
  await tipShot(`goto-tip-view-${dark ? 'dark' : 'light'}`)
  const n0 = (await sent()).length
  await btn.click()
  urls = await until(async () => ((await sent()).length > n0 ? sent() : null), 5000)
  ok('再点：不带 create', urls && !urls.at(-1).includes('create=1'), urls?.at(-1))
  await toCn(urls.at(-1))
  await sleep(800)
  ok('画布笔记打开同一篇，库里没有多一篇', JSON.stringify(mds(dir)) === JSON.stringify([basename(noteOf(B)), basename(noteOf(A))].sort()), JSON.stringify(mds(dir)))
  await win.locator('.mid-bar button[title^="回文献库"]').click()

  // 2. 有笔记的那篇：照旧打开
  await win.dblclick(`[data-paper="${papers.b.id}"]`)
  await btn.waitFor({ timeout: 15000 })
  ok('有笔记的那篇：提示「查看」', (await btn.getAttribute('title')).startsWith('在画布笔记中查看这篇的笔记'))
  const n1 = (await sent()).length
  await btn.click()
  urls = await until(async () => ((await sent()).length > n1 ? sent() : null), 5000)
  ok('有笔记的那篇：不带 create', urls && !urls.at(-1).includes('create=1'), urls?.at(-1))
  await toCn(urls.at(-1))
  ok('画布笔记打开那一篇', !!(await until(async () => (await editorText()).includes('B 已经有的笔记'))))

  // 3. 只挪了笔记（配对关系还在：同名）：ParaRead 算出的路径没有笔记 → create=1 → 画布笔记找到挪走的那篇，不新建
  mkdirSync(join(vault, '读过'), { recursive: true })
  renameSync(join(vault, noteOf(B)), join(vault, '读过', basename(noteOf(B))))
  await btn.hover()
  await until(async () => (await btn.getAttribute('title')).startsWith('在画布笔记中新建'), 5000)
  const n2 = (await sent()).length
  await btn.click()
  urls = await until(async () => ((await sent()).length > n2 ? sent() : null), 5000)
  await toCn(urls.at(-1))
  ok('只挪了笔记：画布笔记打开挪走的那篇', !!(await until(async () => (await editorText()).includes('B 已经有的笔记'))))
  ok('只挪了笔记：底部说已移到「读过」', (await until(async () => /已移到「读过」/.test(await toastText()))) !== null)
  ok('只挪了笔记：没有在 PDF 旁边新建一篇', !existsSync(join(vault, noteOf(B))))
  await win.locator('.mid-bar button[title^="回文献库"]').click()

  // 4. PDF 和笔记一起被挪走（像 AI 整理时挪了文件夹）：ParaRead 先在库里找回 PDF，笔记路径照新位置算
  mkdirSync(join(vault, '项目/归档'), { recursive: true })
  renameSync(join(vault, A), join(vault, '项目/归档', basename(A)))
  renameSync(join(vault, noteOf(A)), join(vault, '项目/归档', basename(noteOf(A))))
  const moved = await ev((id) => window.api.cnLink(id), papers.a.id)
  ok('一起挪走：ParaRead 找回 PDF 的新位置，笔记路径跟着算', moved?.pdf === `项目/归档/${basename(A)}` && moved?.note === `项目/归档/${basename(noteOf(A))}` && moved?.noteExists === true, JSON.stringify(moved))
  const n3 = (await sent()).length
  await ev((id) => window.api.cnOpenInCn(id, 'note'), papers.a.id)
  urls = await until(async () => ((await sent()).length > n3 ? sent() : null), 5000)
  ok('一起挪走：发出新位置、不带 create', urls && urls.at(-1).includes(encodeURIComponent('项目/归档/')) && !urls.at(-1).includes('create=1'), urls?.at(-1))
  await toCn(urls.at(-1))
  ok('一起挪走：画布笔记打开新位置那篇', !!(await until(async () => (await page.locator('.pane:not([hidden])').getAttribute('data-path')) === `项目/归档/${basename(noteOf(A))}`)))
  await sleep(500)
  console.log(await shot(page, `goto-cn-moved-${dark ? 'dark' : 'light'}`))
} finally {
  if (cn) await cn.close().catch(() => {})
  await close(app)
}
console.log(`库：${vault}`)
console.log(fails.length ? `没过 ${fails.length} 项：${fails.join('；')}` : '全部通过')
process.exit(fails.length ? 1 : 0)
