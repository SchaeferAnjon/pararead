// 跳走以后一键回来：重排看法点引用角标直接转到参考文献表里这一条 → 底部出「后退」→ 点它回到原处；
// 再停在角标上出小卡，点「转到参考文献」，按 ⌘[（菜单「后退」）也回原处；原文看法点 PDF 里的引用链接跳到参考文献那页，再点回来。
// （2026-12-14 task-ewzem 起点角标直接转过去、停上去才出小卡；PDF 看法的编号、跳转记录、三种后退在 cite-jump.mjs）
// E2E_PAPER=<带引用链接的 PDF，比如 arXiv 的 1706.03762> node scripts/e2e/jumpback.mjs <新的数据目录>
import { close, launch, PAPER, shot, sleep } from './drive.mjs'

const { app, win } = await launch(process.argv[2] ?? `${process.cwd()}/tmp/data-jumpback`, { DEEPSEEK_API_KEY: '' })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass || fails.push(name))
const top = (sel) => ev((s) => document.querySelector(s)?.scrollTop ?? -1, sel)
// 用户看到的位置：视口最上面那一段的头几个字和它离视口顶多少（精细重排做完换了文档时段的编号会变、上面的高度也会变，比滚动像素准）
const anchor = () => ev(() => { const sc = document.querySelector('.reflow-scroller'); const b = sc.getBoundingClientRect(); const e = [...sc.querySelectorAll('[data-block]')].find((n) => n.getBoundingClientRect().bottom > b.top + 8); return e ? { text: e.textContent.replace(/\s+/g, ' ').trim().slice(0, 40), off: Math.round(e.getBoundingClientRect().top - b.top) } : null })
const same = (a, b) => !!a && !!b && a.text === b.text && Math.abs(a.off - b.off) < 4
// 等真到了那一处（最多 5 秒），不按固定时间
const settle = async (f, n = 50) => {
  for (let i = 0; i < n && !(await f()); i++) await sleep(100)
}
try {
  await sleep(1000)
  await ev(() => window.api.setSettings({ onboarded: true }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900))
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  for (let i = 0; i < 90 && !(await ev((x) => window.api.getPaper(x), id)).reflow.ready; i++) await sleep(1000)
  await win.dblclick(`[data-paper="${id}"]`)
  await sleep(2000)

  // —— 对照模式
  await ev(() => [...document.querySelectorAll('.mid-bar .mode-seg .seg-item')][3]?.click())
  await settle(() => ev(() => !!document.querySelector('.reflow .blk.paragraph .src')))
  await sleep(1500)
  // 找正文里第一个 [n] 引用，滚到它，点它
  const at = await ev(() => {
    const sc = document.querySelector('.reflow-scroller')
    const walker = document.createTreeWalker(document.querySelector('.reflow'), NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.parentElement.closest('.blk.paragraph .src')) continue
      const m = /\[(\d+)\]/.exec(n.textContent)
      if (!m) continue
      n.parentElement.scrollIntoView({ block: 'center' })
      const rg = document.createRange()
      rg.setStart(n, m.index + 1)
      rg.setEnd(n, m.index + 1 + m[1].length)
      const b = rg.getBoundingClientRect()
      return { x: b.left + b.width / 2, y: b.top + b.height / 2, n: m[1], top: sc.scrollTop }
    }
    return null
  })
  ok('对照：正文里找到引用角标', !!at, at ? `[${at.n}]` : '')
  await sleep(300)
  const before = await top('.reflow-scroller')
  const anc0 = await anchor()
  await win.mouse.click(at.x, at.y)
  await sleep(1200)
  const after = await top('.reflow-scroller')
  const pill = win.locator('.back-pill')
  ok('点角标直接转到参考文献表，底部出「后退」', after - before > 500 && (await pill.count()) === 1 && (await pill.innerText()).startsWith('后退'), `${before} → ${after}｜${await pill.innerText().catch(() => '')}`)
  console.log(await shot(win, 'jumpback-reflow-refs'))
  await pill.locator('.bp-go').click()
  await settle(async () => same(await anchor(), anc0))
  const anc1 = await anchor()
  ok('点它回到原处，提示收起', same(anc1, anc0) && (await pill.count()) === 0, `${JSON.stringify(anc0)} → ${JSON.stringify(anc1)}`)

  // 再跳一次，用菜单「返回」（⌘[）回来；没有可回的时候 ⌘[ 才回文献库
  await win.mouse.move(at.x - 40, at.y - 30)
  await win.mouse.move(at.x, at.y, { steps: 3 })
  await win.locator('.citepop').waitFor({ timeout: 5000 })
  await win.locator('.citepop button', { hasText: '转到参考文献' }).click()
  await settle(async () => (await top('.reflow-scroller')) - before > 500 && (await win.locator('.back-pill').count()) === 1)
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('back').click())
  await settle(async () => same(await anchor(), anc0))
  const anc2 = await anchor()
  ok('⌘[ 也回到原处，还在阅读页', same(anc2, anc0) && (await win.locator('.reflow').count()) === 1, `${JSON.stringify(anc0)} → ${JSON.stringify(anc2)}`)

  // —— 原文模式：点 PDF 里的引用链接
  await ev(() => [...document.querySelectorAll('.mid-bar .mode-seg .seg-item')][0]?.click())
  await sleep(2500)
  const link = await ev(() => {
    const sc = document.querySelector('.pdf-scroller')
    for (const a of document.querySelectorAll('.page .pdf-link:not([href])')) {
      const pg = Number(a.closest('.page').dataset.page)
      if (pg < 2) continue
      a.scrollIntoView({ block: 'center' })
      const b = a.getBoundingClientRect()
      return { x: b.left + b.width / 2, y: b.top + b.height / 2, page: pg, n: document.querySelectorAll('.pdf-link').length, top: sc.scrollTop }
    }
    return { n: document.querySelectorAll('.pdf-link').length }
  })
  ok('原文：PDF 里的内部链接能点', link.page > 0, `这几页共 ${link.n} 个链接，点第 ${link.page} 页的一个`)
  await sleep(400)
  const pBefore = await top('.pdf-scroller')
  await win.mouse.click(link.x, link.y)
  await sleep(1200)
  const pAfter = await top('.pdf-scroller')
  ok('点链接跳走，底部出「后退 第 N 页」（N 是点链接的那页）', Math.abs(pAfter - pBefore) > 300 && (await pill.innerText().catch(() => '')).replace(/\s+/g, ' ').includes(`后退 第 ${link.page} 页`), `${pBefore} → ${pAfter}｜${await pill.innerText().catch(() => '')}`)
  console.log(await shot(win, 'jumpback-pdf'))
  await pill.locator('.bp-go').click()
  await sleep(600)
  ok('点它回到原来那页', Math.abs((await top('.pdf-scroller')) - pBefore) < 4 && (await pill.count()) === 0)

  // 没有可回的时候 ⌘[ 回文献库
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('back').click())
  await sleep(1200)
  ok('没有可回的时候 ⌘[ 回文献库', (await win.locator('.reflow, .pdf-scroller').count()) === 0)
} catch (e) {
  fails.push(String(e))
  console.log('出错', e)
}
await close(app)
console.log(fails.length ? `没过 ${fails.length} 项：${fails.join('；')}` : '全过')
process.exit(fails.length ? 1 : 0)
