// 拖选字只选拖过的那一段（2026-12-14 用户：「动不动直接选了全文了」，task-j23fj）。
// 样本 A 第 2 页（两栏、图、图注、表、小节标题、段与段之间的空白），原文看法里真鼠标拖：段中到段中、拖到段尾的空白、
// 拖到栏间空隙、跨栏、拖到小节标题上方的空白、拖过图、拖到图注和正文之间、拖出页面左右下三边、双击、三击，100% 和 140% 各一遍。
// 每一种都按文字层里字的先后算出应该选中的那一段（去掉空白后逐字比，首尾字也比），有选中的字时划词工具条在选区上下 60 像素以内。
// 改前（文字层里没有 pdf.js 的 endOfContent，鼠标一到空白处 Chromium 就在整个文字层里找「最近」的字）这里挂：一拖选成大半页。
// node scripts/e2e/select-drag.mjs <数据目录>
import { close, launch, ROOT, sleep } from './drive.mjs'
import { SAMPLE_A } from './sample/index.mjs'

const dir = process.argv[2] ?? `${ROOT}/tmp/data-select-drag`
const { app, win } = await launch(dir, {}, { mineru: null })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))
const PAGE = '.page[data-page="2"][data-side="src"]'
// 样本 A 第 2 页里的点（PDF 点，页宽 612、页高 792）：栏间空隙 x、小节「5 DISCUSSION」上方的空白、图 1 中间、图注和正文之间
const PT = { gutter: 306, aboveHeading: { x: 450, y: 487 }, figure: { x: 150, y: 230 }, belowCaption: { x: 200, y: 347 } }

// 页内：文字层去掉空白后的字串和每个字的位置；一段字第一个 / 最后一个字的方框；页面的方框
const probe = (args) =>
  ev(
    ({ PAGE, args }) => {
      const page = document.querySelector(PAGE)
      const layer = page.querySelector('.textLayer')
      const nodes = []
      const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
      for (let n; (n = w.nextNode()); ) nodes.push(n)
      let flat = ''
      const map = []
      for (const t of nodes) for (let i = 0; i < t.data.length; i++) if (!/\s/.test(t.data[i])) (flat += t.data[i]), map.push([t, i])
      const at = (s) => flat.indexOf(s.replace(/\s/g, ''))
      const box = (j) => {
        const r = document.createRange()
        r.setStart(map[j][0], map[j][1])
        r.setEnd(map[j][0], map[j][1] + 1)
        const b = r.getBoundingClientRect()
        return { l: b.left, r: b.right, t: b.top, b: b.bottom, cy: b.top + b.height / 2 }
      }
      const p = page.getBoundingClientRect()
      const out = { flat, page: { l: p.left, r: p.right, t: p.top, b: p.bottom, w: p.width, h: p.height } }
      if (args.from) {
        const k = at(args.from)
        out.from = k < 0 ? null : box(k)
      }
      if (args.to) {
        const k = at(args.to)
        out.to = k < 0 ? null : box(k + args.to.replace(/\s/g, '').length - 1)
      }
      // 别的几段字最后一个字的方框（终点按它们算：某一行行尾右边、某一行的高度）
      out.ends = Object.fromEntries((args.ends ?? []).map((s) => [s, at(s) < 0 ? null : box(at(s) + s.replace(/\s/g, '').length - 1)]))
      return out
    },
    { PAGE, args }
  )

// 把一段字滚到滚动区中间（横向：要拖出右边就滚到最右，拖出左边滚到最左）
const bring = (text, edge) =>
  ev(
    ({ PAGE, text, edge }) => {
      const layer = document.querySelector(`${PAGE} .textLayer`)
      const span = [...layer.querySelectorAll('span')].find((s) => s.textContent.replace(/\s/g, '').includes(text.replace(/\s/g, '').slice(0, 10)))
      const sc = document.querySelector('.pdf-scroller')
      const box = sc.getBoundingClientRect()
      sc.scrollTop += span.getBoundingClientRect().top - (box.top + box.height * 0.4)
      if (edge === 'right') sc.scrollLeft = sc.scrollWidth
      else if (edge === 'left') sc.scrollLeft = 0
    },
    { PAGE, text, edge }
  )

const selection = () =>
  ev(() => {
    const s = window.getSelection()
    const r = s.rangeCount ? s.getRangeAt(0).getBoundingClientRect() : null
    const tb = document.querySelector('.sel-toolbar')?.getBoundingClientRect()
    return { text: s.toString().replace(/\s/g, ''), r: r && { t: r.top, b: r.bottom, l: r.left, rr: r.right }, tb: tb && { t: tb.top, b: tb.bottom, l: tb.left, r: tb.right }, vh: innerHeight }
  })

const clear = async () => {
  await win.keyboard.press('Escape')
  await ev(() => window.getSelection().removeAllRanges())
  await sleep(150)
}

const short = (s) => (s.length > 60 ? `${s.slice(0, 28)}…${s.slice(-28)}` : s)

/**
 * 一种拖法：from 是起点那段字（从它第一个字的左边按下）；to 是终点（一段字最后一个字的右边，或者一个算出来的点）；
 * want 是应该选中的字（文字层里从 a 到 b，去掉空白），或者 within 给一个范围：选中的字只能在这段里面（拖过空白时留在上一个字的几种）
 */
async function drag(name, { from, edge, to, ends = [], want, within, maxLen }) {
  await bring(from, edge)
  await sleep(250)
  let g = await probe({ from, to: typeof to === 'string' ? to : undefined, ends })
  if (!g.from || (typeof to === 'string' && !g.to) || ends.some((e) => !g.ends[e])) return ok(`${name}：在文字层里找得到要拖的字`, false)
  let P = (x, y) => ({ x: g.page.l + (x / 612) * g.page.w, y: g.page.t + (y / 792) * g.page.h })
  let a = { x: g.from.l + 1, y: g.from.cy }
  let b = typeof to === 'string' ? { x: g.to.r - 1, y: g.to.cy } : to(g, P)
  // 放大后一页比滚动区大：起点、终点有一个在看不见的地方，就滚到两点中间（要拖出左右边的那几种只竖着滚）
  const sc = await ev(() => {
    const r = document.querySelector('.pdf-scroller').getBoundingClientRect()
    return { l: r.left, r: r.right, t: r.top, b: r.bottom }
  })
  const dx = !edge && (Math.min(a.x, b.x) < sc.l + 8 || Math.max(a.x, b.x) > sc.r - 8) ? (a.x + b.x) / 2 - (sc.l + sc.r) / 2 : 0
  const dy = Math.min(a.y, b.y) < sc.t + 8 || Math.max(a.y, b.y) > sc.b - 8 ? (a.y + b.y) / 2 - (sc.t + sc.b) / 2 : 0
  if (dx || dy) {
    await ev(([dx, dy]) => {
      const el = document.querySelector('.pdf-scroller')
      el.scrollLeft += dx
      el.scrollTop += dy
    }, [dx, dy])
    await sleep(250)
    g = await probe({ from, to: typeof to === 'string' ? to : undefined, ends })
    P = (x, y) => ({ x: g.page.l + (x / 612) * g.page.w, y: g.page.t + (y / 792) * g.page.h })
    a = { x: g.from.l + 1, y: g.from.cy }
    b = typeof to === 'string' ? { x: g.to.r - 1, y: g.to.cy } : to(g, P)
  }
  await win.mouse.move(a.x, a.y)
  await win.mouse.down()
  await win.mouse.move(b.x, b.y, { steps: 14 })
  await win.mouse.up()
  await sleep(450)
  const s = await selection()
  const expect = want ? g.flat.slice(g.flat.indexOf(want[0].replace(/\s/g, '')), g.flat.indexOf(want[1].replace(/\s/g, '')) + want[1].replace(/\s/g, '').length) : null
  if (expect !== null) ok(`${name}：选中的正好是拖过的那段（${expect.length} 个字，首「${expect[0]}」尾「${expect.at(-1)}」）`, s.text === expect, `实际 ${s.text.length} 个字「${short(s.text)}」`)
  else {
    const range = g.flat.slice(g.flat.indexOf(within[0].replace(/\s/g, '')), g.flat.indexOf(within[1].replace(/\s/g, '')) + within[1].replace(/\s/g, '').length)
    ok(`${name}：选中的字不出「${short(range)}」这一段${maxLen != null ? `、最多 ${maxLen} 个字` : ''}`, range.includes(s.text) && (maxLen == null || s.text.length <= maxLen), `实际 ${s.text.length} 个字「${short(s.text)}」`)
  }
  if (s.text.length >= 2) toolbarNear(name, s)
  await clear()
}

function toolbarNear(name, s) {
  const gap = s.tb && s.r ? Math.min(Math.abs(s.tb.b - s.r.t), Math.abs(s.tb.t - s.r.b)) : Infinity
  const overlap = s.tb && s.r ? s.tb.r > s.r.l && s.tb.l < s.r.rr : false
  ok(`${name}：划词工具条在选区旁边（上下 60 像素以内、横向和选区重叠）`, gap <= 60 && overlap, s.tb ? `差 ${Math.round(gap)} 像素（选区上下 ${Math.round(s.r.t)}–${Math.round(s.r.b)}，工具条 ${Math.round(s.tb.t)}–${Math.round(s.tb.b)}，窗口高 ${s.vh}）` : '没有工具条')
}

async function click(name, text, count, check) {
  await bring(text)
  await sleep(250)
  const g = await probe({ from: text })
  await win.mouse.click(g.from.l + (g.from.r - g.from.l) / 2 + 2, g.from.cy, { clickCount: count })
  await sleep(450)
  const s = await selection()
  check(s)
  if (s.text.length >= 2) toolbarNear(name, s)
  await clear()
}

try {
  await sleep(800)
  await ev(() => window.api.setSettings({ onboarded: true, openView: 'pdf', trOnOpen: false, leftCollapsed: true, rightCollapsed: true }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  const [{ paper }] = await ev((p) => window.api.importPdfs([p]), SAMPLE_A)
  await win.dblclick(`[data-paper="${paper.id}"]`)
  const ready = async () => {
    for (let i = 0; i < 60 && !(await ev((s) => (document.querySelector(`${s} .textLayer`)?.textContent ?? '').length > 50, PAGE)); i++) {
      await ev((s) => document.querySelector(s)?.scrollIntoView({ block: 'start' }), PAGE)
      await sleep(300)
    }
    await sleep(500)
  }
  for (const zoom of [100, 140]) {
    await ready()
    for (let i = 0; i < 12 && parseInt(await win.locator('[data-testid="zoom-btn"]').innerText()) < zoom; i++) {
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('zoom-in').click())
      await sleep(400)
    }
    await sleep(1200)
    await ready()
    const z = (await win.locator('[data-testid="zoom-btn"]').innerText()).trim()
    console.log(`\n—— 缩放 ${z} ——`)
    const at = (n) => `${z} ${n}`
    await drag(at('段中拖到段中'), { from: 'exponential moving', to: 'so the memory', want: ['exponential moving', 'so the memory'] })
    // 段尾那一行「and raise when it runs low.」右边 60 像素的空白（还在左栏里）
    await drag(at('段中拖到段尾的空白'), {
      from: 'Between two refreshes',
      ends: ['it runs low.'],
      to: (g) => ({ x: g.ends['it runs low.'].r + 60, y: g.ends['it runs low.'].cy }),
      want: ['Between two refreshes', 'it runs low.']
    })
    await drag(at('拖到栏间空隙'), {
      from: 'Between two refreshes',
      ends: ['by a factor of six'],
      to: (g, P) => ({ x: P(PT.gutter, 0).x, y: g.ends['by a factor of six'].cy }),
      want: ['Between two refreshes', 'by a factor of six']
    })
    await drag(at('跨栏'), { from: 'channels such as wrist', to: 'current probe.', want: ['channels such as wrist', 'current probe.'] })
    await drag(at('拖到小节标题上方的空白'), { from: 'We also varied', to: (g, P) => P(PT.aboveHeading.x, PT.aboveHeading.y), want: ['We also varied', 'use two heads.'] })
    await drag(at('从图注往上拖进图里'), { from: 'Overview of StreamGAT', to: (g, P) => P(PT.figure.x, PT.figure.y), within: ['Fig. 1.', 'Overview'], maxLen: 6 })
    await drag(at('从正文往下拖过图到图注'), { from: 'shows the pipeline', to: 'Overview of StreamGAT', want: ['shows the pipeline', 'Overview of StreamGAT'] })
    await drag(at('拖到图注和正文之间的空白'), { from: 'The classifier is', to: (g, P) => P(PT.belowCaption.x, PT.belowCaption.y), within: ['The classifier', 'mean of the'] })
    await drag(at('拖出页面右边'), { from: 'Energy was measured', edge: 'right', to: (g) => ({ x: g.page.r + 12, y: g.from.cy }), want: ['Energy was measured', 'board with a'] })
    await drag(at('拖出页面左边'), { from: 'Between two refreshes', edge: 'left', to: (g) => ({ x: g.page.l - 12, y: g.from.cy }), want: ['sample.', 'sample.'] })
    await drag(at('拖出页面下边'), { from: 'Because the attention weights', to: (g) => ({ x: g.from.l + 40, y: g.page.b + 8 }), want: ['Because the attention weights', 'naming the channel that'] })
    await click(at('双击一个词'), 'refreshes the', 2, (s) => ok(at('双击一个词：只选这个词'), s.text === 'refreshes', `实际「${short(s.text)}」`))
    await click(at('三击'), 'Between two refreshes', 3, (s) => ok(at('三击：只选这一行'), s.text.length > 0 && 'sample.Betweentworefreshestheclassifierreusesthelast'.includes(s.text), `实际 ${s.text.length} 个字「${short(s.text)}」`))
  }
} finally {
  await close(app)
}

console.log(`\n${passed} 项通过，${fails.length} 项没过${fails.length ? '：\n- ' + fails.join('\n- ') : ''}`)
process.exit(fails.length ? 1 : 0)
