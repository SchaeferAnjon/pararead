// 放大、拖动不卡的防退化（2026-12-14 task-dhekd，用户 0.2.7 对照放到 176%「左右拖动了 放大了 … 有时候会卡」）。
// 卡的原因：换倍数时页面上的 --total-scale-factor 变了，文字层里每个字块、词块（textFit 一词两个 span）都要重算样式，
// pdf.js 的 update 再把每一行重量一遍，停手那一下主线程卡一秒多。现在文字层钉在建时的比例上，换倍数只给文字层容器一个 transform。
// 这里数次数、不量时间（机器忙时不误报）：
//   1. 捏合 100% → 176%：已经建好的文字层里一个字块的样式都不改（0 次），文字层容器自己带着建时的比例、transform 是新旧之比；
//      每页画布最多重画一次；放大前后同一个词在页上的位置（占页宽、页高的比例）不变（±0.2%）
//   2. ⌘+、⌘0：一样 0 次；回到建时的倍数 transform 清掉
//   3. 300% 时横着拖、在已经画好的那几页里上下拖：0 次文字层改动、0 次画布重画、0 次文字层重建
// 译页不用真翻：原 PDF 自己当译文放进保版面翻译的缓存（同 cite-jump.mjs）。
//   node scripts/e2e/zoom-cost.mjs <新的数据目录>
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { close, launch, PAPER, ROOT, shot, sleep } from './drive.mjs'

const BABELDOC_VERSION = /BABELDOC_VERSION = '([^']+)'/.exec(readFileSync(`${ROOT}/src/shared/layoutTr.ts`, 'utf8'))[1]
const dir = process.argv[2] ?? `${ROOT}/tmp/data-zoom-cost`
const babel = join(dir, 'babeldoc')
mkdirSync(join(babel, 'venv', 'bin'), { recursive: true })
writeFileSync(join(babel, 'venv', 'bin', 'python'), '')
writeFileSync(join(babel, 'installed.json'), JSON.stringify({ version: BABELDOC_VERSION }))
const { app, win } = await launch(dir, { DEEPSEEK_API_KEY: '', PARAREAD_BABELDOC_DIR: babel })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))
const until = async (f, ms = 15000) => {
  for (let t = 0; t < ms; t += 100) {
    if (await f()) return true
    await sleep(100)
  }
  return false
}
const zoomNow = async () => (await win.locator('[data-testid="zoom-btn"]').innerText()).trim()
const menuCmd = (id) => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), id)

// 记录器：已经建好的文字层各记下第一个字块（换了就是重建，不算「重排」）；数文字层里字块的属性改动、画布换上、文字层重建
const arm = () =>
  ev(() => {
    const r = (window.__cost = { touched: new Map(), canvas: {}, layers: [] })
    for (const l of document.querySelectorAll('.page .textLayer')) if (l.querySelector('.tf')) r.layers.push({ l, first: l.firstElementChild })
    r.mo = new MutationObserver((ms) => {
      for (const m of ms) {
        const t = m.target
        const l = m.type === 'attributes' && !t.classList.contains('textLayer') ? t.closest?.('.textLayer') : null
        if (l) r.touched.set(l, (r.touched.get(l) ?? 0) + 1)
        if (m.type === 'childList' && t.classList?.contains('page-canvas') && [...m.addedNodes].some((n) => n.nodeName === 'CANVAS')) {
          const p = t.closest('.page')
          const k = `${p.dataset.page}:${p.dataset.side}`
          r.canvas[k] = (r.canvas[k] ?? 0) + 1
        }
      }
    })
    r.mo.observe(document.querySelector('.pdf-scroller'), { subtree: true, childList: true, attributes: true })
  })
const read = () =>
  ev(() => {
    const r = window.__cost
    r.mo.disconnect()
    const kept = r.layers.filter((x) => x.l.isConnected && x.l.firstElementChild === x.first && x.first)
    const total = (k) => parseFloat(getComputedStyle(k.l.closest('.page')).getPropertyValue('--total-scale-factor'))
    return {
      // 留着的（没重建的）文字层里字块的属性改了几次；新进视口建的文字层不算
      relayout: kept.reduce((a, k) => a + (r.touched.get(k.l) ?? 0), 0),
      canvasMax: Math.max(0, ...Object.values(r.canvas)),
      canvasPages: Object.keys(r.canvas).length,
      rebuilt: r.layers.length - kept.length,
      kept: kept.length,
      // 文字层容器：自己的比例（建时）、transform 和页面比例对不对得上
      pinned: kept.every((k) => {
        const s0 = parseFloat(k.l.style.getPropertyValue('--total-scale-factor'))
        const m = /scale\(([\d.]+)\)/.exec(k.l.style.transform)
        const s = total(k)
        return s0 > 0 && Math.abs((m ? Number(m[1]) : 1) - s / s0) < 1e-3
      }),
      transforms: kept.slice(0, 2).map((k) => `${k.l.style.getPropertyValue('--total-scale-factor')} ${k.l.style.transform || '无'}`)
    }
  })
// 第 1 页原页上第 n 个词块在页上的位置（占页宽、页高的比例）
const wordAt = (n) =>
  ev((n) => {
    const p = document.querySelector('.page[data-page="1"][data-side="src"]')
    const w = p.querySelectorAll('.textLayer .tf > .tf')[n]
    if (!w) return null
    const a = p.getBoundingClientRect()
    const b = w.getBoundingClientRect()
    return { x: (b.left - a.left) / a.width, y: (b.top - a.top) / a.height, w: b.width / a.width, text: w.textContent }
  }, n)
const settled = () => ev(() => [...document.querySelectorAll('.page canvas[data-ready]')].every((c) => Number(c.dataset.scale) === parseFloat(getComputedStyle(c.closest('.page')).getPropertyValue('--total-scale-factor'))))
const pinch = (steps, dy) =>
  ev(
    ({ steps, dy }) =>
      new Promise((done) => {
        const el = document.querySelector('.pdf-scroller')
        const b = el.getBoundingClientRect()
        let i = 0
        const t = setInterval(() => {
          el.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: dy, clientX: b.left + b.width * 0.4, clientY: b.top + b.height * 0.4, bubbles: true, cancelable: true }))
          if (++i >= steps) clearInterval(t), done()
        }, 16)
      }),
    { steps, dy }
  )

try {
  await sleep(1000)
  await ev(() => window.api.setSettings({ onboarded: true, trOnOpen: false, dualLayout: 'side', rightCollapsed: true, leftCollapsed: true }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  const cache = join(dir, 'layout-tr', id, `zh-CN-${BABELDOC_VERSION}`)
  mkdirSync(cache, { recursive: true })
  copyFileSync(PAPER, join(cache, 'tr.pdf'))
  const pages = {}
  for (let i = 1; i <= 60; i++) pages[i] = { file: 'tr.pdf', at: i }
  writeFileSync(join(cache, 'index.json'), JSON.stringify({ started: true, pages }))
  await ev((x) => window.api.updatePaper(x, { lastMode: 'dual' }), id)
  await win.dblclick(`[data-paper="${id}"]`)
  ok(
    '对照打开：第 1 页原页、译页的文字层都对齐好了',
    await until(() => ev(() => !!document.querySelector('.page[data-page="1"][data-side="src"] .textLayer .tf') && !!document.querySelector('.page[data-page="1"][data-side="tr"]:not(.pending) .textLayer .tf')), 30000)
  )
  await sleep(1500)
  ok('缩放 100%', (await zoomNow()) === '100%', await zoomNow())

  // 1. 捏合 100% → 176%
  const w0 = await wordAt(40)
  await arm()
  await pinch(28, -Math.log(1.76) / 0.01 / 28)
  await until(settled)
  await sleep(800)
  const c1 = await read()
  const z1 = await zoomNow()
  ok('捏合到 176%', z1 === '176%', z1)
  ok('捏合：已经建好的文字层里字块的样式一次都没改（不重排）', c1.relayout === 0 && c1.kept > 0, `改了 ${c1.relayout} 次，留着的文字层 ${c1.kept} 个、重建 ${c1.rebuilt} 个`)
  ok('捏合：文字层钉在建时的比例上，transform 是新旧之比', c1.pinned, c1.transforms.join(' · '))
  ok('捏合：每页画布最多重画一次', c1.canvasMax <= 1, `最多一页 ${c1.canvasMax} 次，共 ${c1.canvasPages} 页`)
  const w1 = await wordAt(40)
  ok('捏合前后同一个词在页上的位置不变（±0.2%）', !!w0 && !!w1 && w0.text === w1.text && Math.abs(w0.x - w1.x) < 0.002 && Math.abs(w0.y - w1.y) < 0.002 && Math.abs(w0.w - w1.w) < 0.002, `${JSON.stringify(w0)} → ${JSON.stringify(w1)}`)
  await shot(win, 'zoom-cost-176')

  // 2. ⌘+、⌘0
  await arm()
  await menuCmd('zoom-in')
  await until(settled)
  await sleep(800)
  const c2 = await read()
  ok('⌘+：文字层 0 次重排、比例对得上', c2.relayout === 0 && c2.pinned && c2.kept > 0, `${await zoomNow()}，改了 ${c2.relayout} 次 · ${c2.transforms.join(' · ')}`)
  await arm()
  await menuCmd('zoom-reset')
  await until(settled)
  await sleep(800)
  const c3 = await read()
  const reset = await ev(() => [...document.querySelectorAll('.page[data-page="1"] .textLayer')].map((l) => `${l.style.getPropertyValue('--total-scale-factor')}|${l.style.transform}`))
  ok('⌘0 回 100%：0 次重排，在 100% 建的文字层 transform 清掉', c3.relayout === 0 && c3.pinned && (await zoomNow()) === '100%' && reset.some((x) => x.endsWith('|')), `改了 ${c3.relayout} 次 · ${reset.join(' · ')}`)
  const w3 = await wordAt(40)
  ok('回 100% 后那个词回到原处', !!w3 && Math.abs(w0.x - w3.x) < 0.002 && Math.abs(w0.y - w3.y) < 0.002, JSON.stringify(w3))

  // 3. 300%：横着拖、在已经画好的几页里上下拖
  await win.locator('[data-testid="zoom-btn"]').click()
  await win.locator('.pop.menu .menu-item', { hasText: '300%' }).click()
  await until(settled)
  await until(() => ev(() => [...document.querySelectorAll('.page .textLayer')].filter((l) => l.childElementCount).every((l) => l.querySelector('.tf'))))
  await sleep(1500)
  const room = await ev(() => { const s = document.querySelector('.pdf-scroller'); return { x: s.scrollWidth - s.clientWidth, top: s.scrollTop } })
  ok('300% 横着能拖', room.x > 100, `横着能滚 ${room.x}px`)
  await arm()
  for (let i = 0; i <= 20; i++) {
    await ev((x) => (document.querySelector('.pdf-scroller').scrollLeft = x), Math.round((room.x * i) / 20))
    await sleep(30)
  }
  for (let i = 0; i <= 20; i++) {
    await ev((y) => (document.querySelector('.pdf-scroller').scrollTop = y), room.top + Math.round(300 * Math.sin((i / 20) * Math.PI)))
    await sleep(30)
  }
  await sleep(800)
  const c4 = await read()
  ok('300% 拖动：文字层 0 次重排、0 次重建，画布 0 次重画', c4.relayout === 0 && c4.rebuilt === 0 && c4.canvasPages === 0 && c4.kept > 0, `重排 ${c4.relayout}，重建 ${c4.rebuilt}，画布 ${c4.canvasPages} 页`)
  await shot(win, 'zoom-cost-300')

  // 4. 高亮规则只在用得到的地方：PDF 文字层的字块上不算重排的高亮；搜索框开着时命中照样有底色，关了就不算
  await menuCmd('zoom-reset')
  await sleep(800)
  const hlOf = (name) =>
    ev((name) => {
      const span = document.querySelector('.page[data-page="1"][data-side="src"] .textLayer .tf > .tf')
      return span ? getComputedStyle(span, `::highlight(${name})`).backgroundColor : null
    }, name)
  const clear = (c) => !c || c === 'rgba(0, 0, 0, 0)' || c === 'transparent'
  ok('PDF 文字层的字块不带重排的高亮样式（hl-yellow 不算）', clear(await hlOf('hl-yellow')), String(await hlOf('hl-yellow')))
  ok('搜索框没开时文字层不算搜索命中的样式', clear(await hlOf('find-hit')), String(await hlOf('find-hit')))
  // 搜文字层里现成的一个整词（一个字块里的，跨字块的搜索不归这里管）
  const word = await ev(() => [...document.querySelectorAll('.page[data-page="1"][data-side="src"] .textLayer .tf > .tf')].map((e) => e.textContent.trim()).find((t) => /^[A-Za-z]{7,}$/.test(t)) ?? null)
  await menuCmd('find')
  if (word) await win.locator('.find input').fill(word)
  else console.log('没验 搜索命中有底色（第 1 页文字层里没找到整词）')
  const hit = word ? await until(() => ev(() => (CSS.highlights.get('find-hit')?.size ?? 0) > 0), 5000) : false
  const painted = await ev(() => {
    const all = [...(CSS.highlights.get('find-hit') ?? [])]
    const r = all.find((x) => x.startContainer.parentElement?.closest('.textLayer'))
    if (r) return getComputedStyle(r.startContainer.parentElement, '::highlight(find-hit)').backgroundColor
    return `null（${all.length} 处，第一处在 ${all[0]?.startContainer.parentElement?.className ?? '无'}）`
  })
  if (word) ok('搜索框开着：PDF 文字层上的命中有底色', hit && !clear(painted) && !painted.startsWith('null'), `${word} · ${painted}`)
  await shot(win, 'zoom-cost-find')
  await win.keyboard.press('Escape')
  await sleep(300)
  ok('搜索框关了：.finding 撤掉', await ev(() => !document.querySelector('.finding')))
  // 重排看法里的高亮样式还在（规则限在 .reflow-scroller 下面）
  await win.locator('button', { hasText: /^重排$/ }).first().click()
  const blk = await until(() => ev(() => !!document.querySelector('.reflow-scroller .blk')), 20000)
  const reflowHl = await ev(() => {
    const el = document.querySelector('.reflow-scroller .blk')
    return el ? ['hl-yellow', 'ul-blue', 'term'].map((n) => { const s = getComputedStyle(el, `::highlight(${n})`); return n === 'hl-yellow' ? s.backgroundColor : s.textDecorationLine }) : null
  })
  ok('重排看法：高亮、下划线、术语虚线的样式都在', blk && !!reflowHl && !clear(reflowHl[0]) && reflowHl[1].includes('underline') && reflowHl[2].includes('underline'), JSON.stringify(reflowHl))
} finally {
  await close(app).catch(() => {})
}
console.log(`\n${passed} 项通过，${fails.length} 项没过${fails.length ? '：' + fails.join('；') : ''}`)
process.exit(fails.length ? 1 : 0)
