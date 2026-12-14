// 引用跳转（2026-12-14 task-ewzem，用户选方向 A「底部后退条」，设计页 ParaRead引用跳转）真走一遍：
// 对照看法里原页、译页的 [n] 都标出来（参考文献表自己的编号不标）；停上去 0.3 秒出小卡（题目、作者 · 出处 · 年份、转到参考文献 / 拷贝 / Google 学术）；
// 点编号转到文末那一条，两边那一条亮一下，底部出「后退 第 1 页 ⌘[」；连跳三次，步数格写 3，跳转记录列三步；
// 依次用后退条、⌘[（菜单「后退」那一项）、触控板两指往右扫（真鼠标滚轮横着滚，Chromium 收到的就是 deltaX 的 wheel）退三次，每次回到原来那一行、刚才点的编号再亮一下；
// 从同一处再跳一次不重复记；原文看法里编号上 PDF 自带的链接不再多跳一次；扫描版（只有图、没有文字层）一个编号都不标。
// 译页：没给 E2E_TR_PDF 时拿原 PDF 自己当译文放进保版面翻译的缓存（版面一样，测的是译页上也认、也亮），截图时给照 BabelDOC 排的中文页。
// E2E_SHOTS=<目录> E2E_THEME=light|dark E2E_TR_PDF=<译文 PDF> node scripts/e2e/cite-jump.mjs <新的数据目录>
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { close, IS_SAMPLE, launch, PAPER, ROOT, shot, skip, sleep } from './drive.mjs'
import { makePaper } from './sample/make.mjs'
import { A } from './sample/text.mjs'

const BABELDOC_VERSION = /BABELDOC_VERSION = '([^']+)'/.exec(readFileSync(`${ROOT}/src/shared/layoutTr.ts`, 'utf8'))[1]
if (!IS_SAMPLE) skip('这个脚本按样本论文 A 里的编号和参考文献走（没给 E2E_PAPER 时用）')
const dir = process.argv[2] ?? `${ROOT}/tmp/data-cite-jump`
// 保版面翻译组件当作装好了（只放版本记号和一个空的 python，不真装 950 MB）：译页都在缓存里，不会真去翻；不然译页上盖着「先装保版面翻译组件」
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
    if (await f()) return true
    await sleep(100)
  }
  return false
}
const top = () => ev(() => Math.round(document.querySelector('.pdf-scroller').scrollTop))
const pill = () => ev(() => document.querySelector('.back-pill')?.innerText.replace(/\s+/g, ' ').trim() ?? null)
const cite = (page, side, n, i = 0) => `.page[data-page="${page}"][data-side="${side}"] .pdf-cite[data-n="${n}"] >> nth=${i}`
// 编号的正中（先滚到视口里，block 给 center 时编号在视口中间）
const at = async (sel, block = 'center') => {
  const loc = win.locator(sel)
  await loc.evaluate((e, b) => e.scrollIntoView({ block: b }), block)
  await sleep(250)
  const b = await loc.boundingBox()
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
// 亮一下只有 1.6 秒，机器忙时脚本问一次就过去了：点之前在页面里装一个记录器，记下第一次出现时有几块、那一条的框顶离视口顶占视口高的几成、
// 当时滚动区是不是已经滚到底（滚到底了就摆不到三分之一处）；小卡里出没出过「已拷贝」、哪个编号亮过「再亮一下」
const watch = () =>
  ev(() => {
    window.__seen = { land: null, copied: false, back: [] }
    new MutationObserver(() => {
      const s = window.__seen
      const sc = document.querySelector('.pdf-scroller')
      const l = [...document.querySelectorAll('.pdf-land')].map((e) => e.getBoundingClientRect())
      if (l.length && sc && !s.land) {
        const b = sc.getBoundingClientRect()
        s.land = { n: l.length, frac: (Math.min(...l.map((r) => r.top)) - b.top) / b.height, atEnd: sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 24 }
      }
      if (document.querySelector('.citepop')?.innerText.includes('已拷贝')) s.copied = true
      for (const e of document.querySelectorAll('.pdf-cite.back')) s.back.push(`${e.closest('.page').dataset.page}:${e.closest('.page').dataset.side}:${e.dataset.n}`)
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  })
const seen = () => ev(() => window.__seen)
const landAt = () => ev(() => document.querySelectorAll('.pdf-land').length)
const menuBack = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('back').click())

try {
  await sleep(1000)
  await ev(() => window.api.setSettings({ onboarded: true }))
  if (process.env.E2E_THEME) await win.emulateMedia({ colorScheme: process.env.E2E_THEME })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 915))
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  // 保版面翻译的缓存：三页都「翻好了」（本机不装 950 MB 的 BabelDOC）
  const cache = join(dir, 'layout-tr', id, `zh-CN-${BABELDOC_VERSION}`)
  mkdirSync(cache, { recursive: true })
  copyFileSync(process.env.E2E_TR_PDF ?? PAPER, join(cache, 'tr.pdf'))
  writeFileSync(join(cache, 'index.json'), JSON.stringify({ started: true, pages: { 1: { file: 'tr.pdf', at: 1 }, 2: { file: 'tr.pdf', at: 2 }, 3: { file: 'tr.pdf', at: 3 } } }))
  await ev((x) => window.api.updatePaper(x, { lastMode: 'dual' }), id)
  await win.dblclick(`[data-paper="${id}"]`)
  ok('对照看法：原页、译页上的编号都标出来', await until(() => ev(() => !!document.querySelector('.page[data-page="1"][data-side="src"] .pdf-cite') && !!document.querySelector('.page[data-page="1"][data-side="tr"] .pdf-cite')), 20000))
  await sleep(800)
  const counts = await ev(() => Object.fromEntries(['src', 'tr'].map((s) => [s, [...document.querySelectorAll(`.page[data-page="1"][data-side="${s}"] .pdf-cite`)].map((e) => e.dataset.n)])))
  ok('第 1 页原页的编号：[1] 到 [7]，「[2], [6]」是两处', counts.src.length === 11 && ['1', '2', '3', '4', '5', '6', '7'].every((n) => counts.src.includes(n)), JSON.stringify(counts.src))
  ok('译页上同样的编号', counts.tr.length >= 11, JSON.stringify(counts.tr))
  await ev(() => (document.querySelector('.pdf-scroller').scrollTop = document.querySelector('.page[data-page="3"]').offsetTop))
  await until(() => ev(() => !!document.querySelector('.page[data-page="3"][data-side="src"] .pdf-cite')))
  await sleep(400)
  const p3 = await ev(() => [...document.querySelectorAll('.page[data-page="3"][data-side="src"] .pdf-cite')].map((e) => e.dataset.n))
  ok('第 3 页只标正文里的 [8]，参考文献表自己的 [1] 到 [8] 不标', JSON.stringify(p3) === '["8"]', JSON.stringify(p3))

  // —— 悬停小卡
  await ev(() => (document.querySelector('.pdf-scroller').scrollTop = 0))
  await sleep(300)
  const c4 = await at(cite(1, 'src', 4))
  await win.mouse.move(c4.x - 60, c4.y - 40)
  // 记下编号变深、小卡出来各是什么时候（机器忙时脚本问得慢，不按问的时刻算）
  await ev(() => {
    const t = (window.__hov = { on: 0, pop: 0 })
    new MutationObserver(() => {
      if (!t.on && document.querySelector('.pdf-cite.on')) t.on = performance.now()
      if (!t.pop && document.querySelector('.citepop')) t.pop = performance.now()
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  })
  await win.mouse.move(c4.x, c4.y, { steps: 4 })
  ok('停 0.3 秒出小卡', await until(() => win.locator('.citepop').count().then((n) => n === 1), 3000))
  const hov = await ev(() => window.__hov)
  ok('停上去马上深一档，过 0.3 秒才出小卡', hov.on > 0 && hov.pop - hov.on >= 280, `变深后 ${Math.round(hov.pop - hov.on)} 毫秒出小卡`)
  const card = await win.locator('.citepop').innerText()
  ok('小卡：题目、作者 · 出处 · 年份、三个按钮', /Detecting stress during real-world driving tasks using physiological sensors/.test(card) && /2005/.test(card) && /转到参考文献/.test(card) && /拷贝/.test(card) && /Google 学术/.test(card), card.replace(/\s+/g, ' '))
  await shot(win, 'cite-hover')
  await watch()
  await win.locator('.citepop button', { hasText: '拷贝' }).click()
  await sleep(300)
  ok('拷贝：按钮变「已拷贝」，剪贴板里是这一条参考文献的原文', (await seen()).copied && /^J\. A\. Healey and R\. W\. Picard, Detecting stress/.test(await app.evaluate(({ clipboard }) => clipboard.readText())))
  await win.locator('.citepop a', { hasText: 'Google 学术' }).click()
  await sleep(400)
  const opened = (await app.evaluate(() => globalThis.srScreen ?? [])).filter((s) => s.includes('scholar.google.com'))
  ok('Google 学术：用题目在浏览器里搜', opened.some((s) => s.includes('q=Detecting%20stress%20during%20real-world')), opened.join(' | '))
  ok('空格照旧翻页（小卡不抢键盘）', await ev(() => !document.activeElement || !document.activeElement.closest('.citepop')))
  await win.mouse.move(c4.x + 300, c4.y + 300, { steps: 3 })
  ok('移开 0.2 秒小卡收起', await until(() => win.locator('.citepop').count().then((n) => n === 0), 2000))

  // —— 点编号转过去、亮一下、后退条
  const t4 = await at(cite(1, 'tr', 4))
  const o1 = await top()
  await watch()
  await win.mouse.click(t4.x, t4.y)
  await sleep(400)
  const l1 = (await seen()).land
  ok('点译页的 [4]：转到第 3 页那一条，原页、译页同时亮', l1?.n === 2 && (await top()) > o1 + 500, JSON.stringify(l1))
  ok('那一条在视口上方三分之一处（样本只有 3 页，滚到底了就停在底）', !!l1 && (Math.abs(l1.frac - 1 / 3) < 0.06 || l1.atEnd), JSON.stringify(l1))
  ok('底部出「后退 第 1 页 ⌘[」，没有步数格', /^后退 第 1 页 ⌘\[$/.test(await pill()) && (await win.locator('.bp-n').count()) === 0, await pill())
  await shot(win, 'cite-jump')
  ok('1.6 秒后亮的那层淡掉', await until(async () => (await landAt()) === 0, 4000))
  await watch()
  await win.locator('.bp-go').click()
  await sleep(400)
  ok('点后退：回到原来那一行，后退条收起', Math.abs((await top()) - o1) <= 2 && (await pill()) === null, `${o1} → ${await top()}`)
  ok('刚才点的那个编号再亮一下', (await seen()).back.includes('1:tr:4'), JSON.stringify((await seen()).back))

  // —— 连跳三次、跳转记录、三种后退
  const origins = []
  // 三处隔开一页左右（隔得近了，滚去下一处时就「滚回了上一处附近」，那一步算自己退过了）
  const s1 = await at(cite(1, 'src', 1))
  origins.push(await top())
  await win.mouse.click(s1.x, s1.y)
  await sleep(300)
  const s6 = await at(cite(2, 'src', 6), 'center')
  origins.push(await top())
  await win.mouse.click(s6.x, s6.y)
  await sleep(300)
  const s8 = await at(cite(3, 'src', 8), 'start')
  origins.push(await top())
  await win.mouse.click(s8.x, s8.y)
  await sleep(300)
  ok('连跳三次：步数格写 3', (await ev(() => document.querySelector('.bp-n')?.innerText.trim())) === '3', await pill())
  // 从同一处再点一次：不重复记
  const again = await ev(() => { const e = document.querySelector('.page[data-page="3"][data-side="src"] .pdf-cite[data-n="8"]'); const r = e.getBoundingClientRect(); const sc = document.querySelector('.pdf-scroller').getBoundingClientRect(); return r.top > sc.top && r.bottom < sc.bottom ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null })
  if (again) {
    await win.mouse.click(again.x, again.y)
    await sleep(300)
    ok('从同一处再跳一次不重复记（还是 3 步，退回的还是第一次点之前那一行）', (await ev(() => document.querySelector('.bp-n')?.innerText.trim())) === '3')
  }
  await win.locator('.bp-n').click()
  await sleep(300)
  const menu = await ev(() => [...document.querySelectorAll('.menu .menu-title, .menu .menu-item')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()))
  ok('跳转记录：标题、三步（新的在上）、清除', menu[0] === '跳转记录' && menu.length === 5 && /^第 3 页/.test(menu[1]) && /^第 2 页/.test(menu[2]) && /^第 1 页/.test(menu[3]) && menu[4] === '清除跳转记录', JSON.stringify(menu))
  await shot(win, 'cite-menu')
  await win.keyboard.press('Escape')
  await sleep(200)
  await win.locator('.bp-go').click()
  await sleep(300)
  ok('第一次后退（后退条）：回到第 3 页点 [8] 的那一行，还剩 2 步', Math.abs((await top()) - origins[2]) <= 2 && /^后退 第 2 页/.test(await pill()), `${origins[2]} → ${await top()}｜${await pill()}`)
  await menuBack()
  await sleep(300)
  ok('第二次后退（⌘[）：回到第 2 页那一行，还剩 1 步', Math.abs((await top()) - origins[1]) <= 2 && /^后退 第 1 页/.test(await pill()), `${origins[1]} → ${await top()}｜${await pill()}`)
  const mid = await ev(() => { const r = document.querySelector('.pdf-scroller').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
  await win.mouse.move(mid.x, mid.y)
  for (let i = 0; i < 4; i++) {
    await win.mouse.wheel(-30, 0)
    await sleep(16)
  }
  const half = await ev(() => { const s = document.querySelector('.swipe-back'); return s ? { op: Number(s.style.opacity), ready: s.classList.contains('ready') } : null })
  ok('两指往右扫一半：左边缘滑出圆形箭头，还没变实心', !!half && half.op > 0.3 && half.op < 1 && !half.ready, JSON.stringify(half))
  for (let i = 0; i < 4; i++) {
    await win.mouse.wheel(-30, 0)
    await sleep(16)
  }
  ok('扫够了箭头变实心', await ev(() => !!document.querySelector('.swipe-back.ready')))
  await shot(win, 'cite-swipe')
  await sleep(400)
  ok('第三次后退（两指右扫）：回到第 1 页那一行，后退条收起', Math.abs((await top()) - origins[0]) <= 2 && (await pill()) === null, `${origins[0]} → ${await top()}`)
  await menuBack()
  await sleep(1000)
  ok('退到底以后 ⌘[ 回文献库', (await win.locator('.pdf-scroller').count()) === 0)

  // —— 原文看法：编号上 PDF 自带的链接不再多跳一次
  await ev((x) => window.api.updatePaper(x, { lastMode: 'pdf' }), id)
  await win.dblclick(`[data-paper="${id}"]`)
  // 打开时回到上次读到的地方，第 1 页可能在视口外、还没画文字层：先滚到顶
  await until(() => ev(() => !!document.querySelector('.pdf-scroller .page')), 15000)
  await ev(() => (document.querySelector('.pdf-scroller').scrollTop = 0))
  await until(() => ev(() => !!document.querySelector('.page[data-page="1"][data-side="src"] .pdf-cite[data-n="1"]')), 15000)
  await sleep(500)
  const hasLink = await ev(() => document.querySelectorAll('.page[data-page="1"] .pdf-link').length)
  const c1 = await at(cite(1, 'src', 1))
  await watch()
  await win.mouse.click(c1.x, c1.y)
  await sleep(500)
  ok('原文看法：点 [1] 转过去只记一步（PDF 自带的链接没再跳一次），那一条亮一下', /^后退 第 1 页/.test(await pill()) && (await win.locator('.bp-n').count()) === 0 && (await seen()).land?.n === 1, `${hasLink} 个链接｜${await pill()}｜${JSON.stringify((await seen()).land)}`)

  // —— 参考文献表里没有这一条：同一篇拿掉第 4 条，点 [4] 不跳，只出小卡，给「转到第 3 页」
  await win.locator('.bp-go').click()
  await sleep(300)
  await menuBack()
  await sleep(800)
  const A4 = structuredClone(A)
  const refsBlk = A4.blocks.find((b) => b.refs)
  refsBlk.refs = refsBlk.refs.filter((x) => !x.startsWith('[4]'))
  A4.title = ['Streaming Graph Attention without', 'Reference Four']
  const miss = join(dir, 'no-ref-4.pdf')
  writeFileSync(miss, makePaper(A4))
  const [m] = await ev((p) => window.api.importPdfs([p]), miss)
  await ev((x) => window.api.updatePaper(x, { lastMode: 'pdf' }), m.paper.id)
  await win.dblclick(`[data-paper="${m.paper.id}"]`)
  await until(() => ev(() => !!document.querySelector('.pdf-scroller .page')), 15000)
  await ev(() => (document.querySelector('.pdf-scroller').scrollTop = 0))
  await until(() => ev(() => !!document.querySelector('.page[data-page="1"][data-side="src"] .pdf-cite[data-n="4"]')), 15000)
  await sleep(500)
  const m4 = await at(cite(1, 'src', 4))
  const mTop = await top()
  await win.mouse.click(m4.x, m4.y)
  await until(() => win.locator('.citepop').count().then((n) => n === 1), 3000)
  const mcard = (await win.locator('.citepop').innerText()).replace(/\s+/g, ' ')
  ok('表里没有第 4 条：点 [4] 不跳，只出小卡「参考文献表中未找到第 4 条。」', (await top()) === mTop && (await pill()) === null && /参考文献表中未找到第 4 条。/.test(mcard) && /转到第 3 页/.test(mcard), mcard)
  await shot(win, 'cite-missing')
  await win.locator('.citepop button', { hasText: '转到第 3 页' }).click()
  await sleep(400)
  ok('「转到第 3 页」：转到参考文献表那页，能后退', (await top()) > mTop + 500 && /^后退 第 1 页/.test(await pill()), `${mTop} → ${await top()}｜${await pill()}`)
  await win.locator('.bp-go').click()
  await sleep(300)
  await menuBack()
  await sleep(800)

  // —— 扫描版：把样本第 1 页截成图做成只有图的 PDF，一个编号都不标
  await win.dblclick(`[data-paper="${id}"]`)
  await until(() => ev(() => !!document.querySelector('.page[data-page="1"][data-side="src"] canvas')?.width), 15000)
  await sleep(800)
  await ev(() => (document.querySelector('.pdf-scroller').scrollTop = 0))
  await sleep(300)
  // 这一页画好的画布直接存成 JPEG（整页，不受窗口高矮限制）
  const shotJpg = await ev(() => { const c = document.querySelector('.page[data-page="1"][data-side="src"] canvas'); return { url: c.toDataURL('image/jpeg', 0.85), w: c.width, h: c.height } })
  const jpg = Buffer.from(shotJpg.url.split(',')[1], 'base64')
  const scan = join(dir, 'scan.pdf')
  writeFileSync(scan, jpegPdf(jpg, shotJpg.w, shotJpg.h))
  await menuBack()
  await sleep(800)
  const [s] = await ev((p) => window.api.importPdfs([p]), scan)
  await ev((x) => window.api.updatePaper(x, { lastMode: 'pdf' }), s.paper.id)
  await win.dblclick(`[data-paper="${s.paper.id}"]`)
  await until(() => ev(() => !!document.querySelector('.page[data-page="1"] canvas')?.width), 15000)
  await sleep(2500)
  const scanned = (await ev((x) => window.api.getPaper(x), s.paper.id)).scanned
  ok('扫描版：页面上看得到 [n]，但一个编号都不标', (await ev(() => document.querySelectorAll('.pdf-cite').length)) === 0 && (await ev(() => (document.querySelector('.textLayer')?.textContent ?? '').trim().length)) === 0, `软件认作扫描件：${scanned}`)
  await shot(win, 'cite-scan')
} catch (e) {
  fails.push(String(e))
  console.log('出错', e)
}
await close(app)
console.log(fails.length ? `没过 ${fails.length} 项：${fails.join('；')}` : `全过（${passed} 项）`)
process.exit(fails.length ? 1 : 0)

/** 一页只有一张 JPEG 的 PDF（扫描版的样子：没有文字层） */
function jpegPdf(jpg, w, h) {
  const W = 612
  const H = Math.round((612 * h) / w)
  const parts = []
  const offs = []
  let len = 0
  const add = (b) => (parts.push(b), (len += b.length))
  add(Buffer.from('%PDF-1.4\n'))
  const obj = (n, body, stream) => {
    offs[n] = len
    add(Buffer.from(`${n} 0 obj\n${body}\n${stream ? 'stream\n' : ''}`))
    if (stream) add(stream), add(Buffer.from('\nendstream'))
    add(Buffer.from('\nendobj\n'))
  }
  const content = Buffer.from(`q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`)
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`)
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>`, jpg)
  obj(5, `<< /Length ${content.length} >>`, content)
  const xref = len
  add(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offs.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`))
  return Buffer.concat(parts)
}
