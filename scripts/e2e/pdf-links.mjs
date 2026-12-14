// PDF 里的网址能点（2026-12-14 task-blobz，用户「这个网址能不能也变成可点击的状态」）真走一遍：
// 对照看法里原页用 PDF 自带的网址链接，译页（BabelDOC 重新生成、链接没带过去）从字里认网址；停上去指针变手形、整个网址变深、出完整网址的悬停提示；
// 点原页的自带链接、译页上括号包着的网址、跨行断开的网址，系统浏览器开的是完整网址（测试模式里记进 srScreen，不真开）；
// 邮箱、文件名不标；从网址上开始拖照样选得了字，松开不开网址。
// 论文是 @cn/pdf-view 测试样本 links-pdf.mjs 现生成的两页（第 1 页带链接注释，第 2 页只有字），译页是同一份去掉链接注释，放进保版面翻译的缓存（不装 950 MB 的 BabelDOC）。
// E2E_SHOTS=<目录> E2E_THEME=light|dark（dark 时纸反色）node scripts/e2e/pdf-links.mjs <新的数据目录>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { close, launch, ROOT, shot, sleep } from './drive.mjs'

const { LINKS, linksPdf } = await import(new URL('../test/fixtures/links-pdf.mjs', import.meta.resolve('@cn/pdf-view')).href)
const BABELDOC_VERSION = /BABELDOC_VERSION = '([^']+)'/.exec(readFileSync(`${ROOT}/src/shared/layoutTr.ts`, 'utf8'))[1]
const dir = process.argv[2] ?? `${ROOT}/tmp/data-pdf-links`
mkdirSync(dir, { recursive: true })
const paper = join(dir, 'links-sample.pdf')
writeFileSync(paper, linksPdf({ links: true }))
// 保版面翻译组件当作装好了（只放版本记号和一个空的 python）：译页都在缓存里，不会真去翻
const babel = join(dir, 'babeldoc')
mkdirSync(join(babel, 'venv', 'bin'), { recursive: true })
writeFileSync(join(babel, 'venv', 'bin', 'python'), '')
writeFileSync(join(babel, 'installed.json'), JSON.stringify({ version: BABELDOC_VERSION }))

const { app, win } = await launch(dir, { DEEPSEEK_API_KEY: '' })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))
const until = async (f, ms = 8000) => {
  for (let t = 0; t < ms; t += 100) {
    const v = await f().catch(() => null)
    if (v) return v
    await sleep(100)
  }
  return null
}
const opened = async () => (await app.evaluate(() => globalThis.srScreen ?? [])).filter((s) => s.startsWith('用浏览器打开 ')).map((s) => s.slice('用浏览器打开 '.length))
const urlsOn = (page, side) => ev(([page, side]) => [...new Set([...document.querySelectorAll(`.page[data-page="${page}"][data-side="${side}"] .pdf-url`)].map((e) => `${e.dataset.from} ${e.dataset.url}`))], [page, side])
// 一个网址的第 i 块（跨行的有几块）的正中，先滚到视口里
const boxOf = async (page, side, url, i = 0) => {
  await ev(([page, side]) => document.querySelector(`.page[data-page="${page}"][data-side="${side}"]`).scrollIntoView({ block: 'center' }), [page, side])
  await sleep(300)
  return ev(([page, side, url, i]) => {
    const r = [...document.querySelectorAll(`.page[data-page="${page}"][data-side="${side}"] .pdf-url`)].filter((e) => e.dataset.url === url)[i]?.getBoundingClientRect()
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null
  }, [page, side, url, i])
}

try {
  await sleep(1000)
  // 深色时纸也反色（显示 › 深色反色）：网址的淡线、淡底换成白的
  await ev((th) => window.api.setSettings({ onboarded: true, theme: th, pdfInvert: th === 'dark', dualLayout: 'side', rightCollapsed: true, leftCollapsed: true }), process.env.E2E_THEME ?? 'light')
  // 看不见的窗口跟不上 nativeTheme，深色照 cn-goto-note 那样直接换媒体查询
  if (process.env.E2E_THEME === 'dark') await win.emulateMedia({ colorScheme: 'dark' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  const [r] = await ev((p) => window.api.importPdfs([p]), paper)
  const id = r.paper.id
  const cache = join(dir, 'layout-tr', id, `zh-CN-${BABELDOC_VERSION}`)
  mkdirSync(cache, { recursive: true })
  writeFileSync(join(cache, 'tr.pdf'), linksPdf({ links: false }))
  writeFileSync(join(cache, 'index.json'), JSON.stringify({ started: true, pages: { 1: { file: 'tr.pdf', at: 1 }, 2: { file: 'tr.pdf', at: 2 } } }))
  await ev((x) => window.api.updatePaper(x, { lastMode: 'dual' }), id)
  await win.dblclick(`[data-paper="${id}"]`)

  // ---- 标出来的：原页第 1 页有自带链接和认出来的；译页只有认出来的 ----
  const ready = await until(async () => (await urlsOn(1, 'tr')).length > 0 && (await urlsOn(1, 'src')).length > 1, 20000)
  ok('对照看法：原页、译页第 1 页都标出网址', !!ready)
  const s1 = await urlsOn(1, 'src')
  ok('原页第 1 页：PDF 自带的链接（project website）和字里的 Psychtoolbox 网址', s1.includes(`pdf ${LINKS.site}`) && s1.includes(`text ${LINKS.psych}`), JSON.stringify(s1))
  const t1 = await urlsOn(1, 'tr')
  ok('译页第 1 页：只有字里认出来的那一个（自带链接没带过去，邮箱、data.csv、main.py 不标）', JSON.stringify(t1) === JSON.stringify([`text ${LINKS.psych}`]), JSON.stringify(t1))
  await ev(() => document.querySelector('.page[data-page="2"][data-side="tr"]').scrollIntoView({ block: 'center' }))
  await until(async () => (await urlsOn(2, 'tr')).length >= 4, 10000)
  const t2 = await urlsOn(2, 'tr')
  ok('译页第 2 页：www.、doi:、arXiv、跨行断开的网址（拼回完整的）', [LINKS.www, LINKS.doi, LINKS.arxiv, LINKS.wrapped].every((u) => t2.includes(`text ${u}`)) && t2.length === 4, JSON.stringify(t2))
  const wrappedBoxes = await ev((u) => [...document.querySelectorAll('.page[data-page="2"][data-side="tr"] .pdf-url')].filter((e) => e.dataset.url === u).length, LINKS.wrapped)
  ok('跨行的网址两行各一块', wrappedBoxes === 2, String(wrappedBoxes))

  // ---- 悬停：手形、整个网址变深、0.3 秒后出完整网址 ----
  const psych = await boxOf(1, 'tr', LINKS.psych)
  await win.mouse.move(psych.x, psych.y, { steps: 4 })
  const tip = await until(() => ev(() => document.querySelector('[data-testid="pdf-url-tip"]')?.textContent), 3000)
  ok('停在译页的网址上出悬停提示，写完整网址', tip === LINKS.psych, String(tip))
  const look = await ev(([x, y]) => ({ cursor: getComputedStyle(document.elementFromPoint(x, y)).cursor, on: document.querySelectorAll('.page[data-side="tr"] .pdf-url.on').length, hot: document.querySelector('.pdf-scroller').classList.contains('pdf-link-hot') }), [psych.x, psych.y])
  ok('指针变手形、这个网址变深', look.cursor === 'pointer' && look.on === 1 && look.hot, JSON.stringify(look))
  await shot(win, 'pdf-links-hover')
  // 跨行的：停在第二行那块，两块一起变深，提示写拼好的整条
  const w2 = await boxOf(2, 'tr', LINKS.wrapped, 1)
  await win.mouse.move(w2.x, w2.y, { steps: 4 })
  const tip2 = await until(() => ev((u) => (document.querySelector('[data-testid="pdf-url-tip"]')?.textContent === u ? document.querySelectorAll('.page[data-side="tr"] .pdf-url.on').length : 0), LINKS.wrapped), 3000)
  ok('跨行的网址：停在第二行，两块一起变深，提示是拼好的整条', tip2 === 2, String(tip2))
  await shot(win, 'pdf-links-hover-wrapped')
  await win.mouse.move(5, 5)
  ok('移开：提示收起、指针还原', await until(() => ev(() => !document.querySelector('[data-testid="pdf-url-tip"]') && !document.querySelector('.pdf-scroller').classList.contains('pdf-link-hot')), 2000))

  // ---- 点：原页自带链接、译页认出来的、跨行的第二行 ----
  const before = (await opened()).length
  const site = await boxOf(1, 'src', LINKS.site)
  await win.mouse.click(site.x, site.y)
  ok('点原页 PDF 自带的链接：系统浏览器开它的网址', !!(await until(async () => (await opened()).slice(before).includes(LINKS.site), 3000)), JSON.stringify((await opened()).slice(before)))
  const p2 = await boxOf(1, 'tr', LINKS.psych)
  await win.mouse.click(p2.x, p2.y)
  ok('点译页括号里的网址：开的是 http://psychtoolbox.org/（不带右括号）', !!(await until(async () => (await opened()).slice(before).includes(LINKS.psych), 3000)))
  const w3 = await boxOf(2, 'tr', LINKS.wrapped, 1)
  await win.mouse.click(w3.x, w3.y)
  ok('点跨行网址的第二行：开的是拼好的完整网址', !!(await until(async () => (await opened()).slice(before).includes(LINKS.wrapped), 3000)), JSON.stringify((await opened()).slice(before)))
  const n0 = (await opened()).length
  const sel0 = await ev(() => !!document.querySelector('.sel-toolbar'))
  ok('点网址不出选字工具条', !sel0)

  // ---- 从网址上开始拖：照样选得了字，松开不开网址 ----
  await win.mouse.click(5, 5)
  const a = await boxOf(1, 'src', LINKS.psych)
  await win.mouse.move(a.left + 6, a.y)
  await win.mouse.down()
  await win.mouse.move(a.right + 80, a.y, { steps: 12 })
  await win.mouse.up()
  await sleep(500)
  const picked = await ev(() => window.getSelection()?.toString() ?? '')
  ok('从网址上开始拖：选中了字（从网址里开始，跨过网址）', /ychtoolbox\.org\/\)\s*on/.test(picked.replace(/\s+/g, ' ')), JSON.stringify(picked))
  ok('拖完松开：没开网址，出选字工具条', (await opened()).length === n0 && !!(await until(() => ev(() => !!document.querySelector('.sel-toolbar')), 3000)))
  await shot(win, 'pdf-links-drag')
} catch (e) {
  fails.push(String(e?.stack ?? e))
  console.error(e)
} finally {
  await close(app)
}
console.log(`\n${passed} 项通过，${fails.length} 项没过`)
if (fails.length) {
  console.log(fails.join('\n'))
  process.exit(1)
}
