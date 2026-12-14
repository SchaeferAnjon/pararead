// 对照放大、拖动顺不顺（2026-12-14 task-dhekd，用户 0.2.7 对照放到 176%「左右拖动了 放大了 … 有时候会卡」）：
// 对照看法、左右并排、右栏开着，照用户那台的窗口（默认 2048×1130，2 倍屏）。四段，每段量 requestAnimationFrame 的帧间隔：
//   zoom   从 100% 捏到 176%（照触控板：每 16.7 ms 一个按着 ctrl 的滚轮，主线程忙时到点的几个一起发），停手后再看 1.5 秒（排版、重画算在里面）
//   hdrag  176% 时两指左右扫：CDP Input.synthesizeScrollGesture（走 Chromium 真的输入管线，和触控板一样合成线程滚），往右 600、再往左 600
//   vdrag  176% 时两指上下扫：往下 2400（跨过几页，新进来的页要画），再往上 1200
//   pinch  176% 时捏合来回（放大一点再缩回 176%），停手后再看 1.5 秒
// 每段报：帧数、每秒帧数、最长一帧、第 95 百分位、超过 50 ms 的帧数，和这一段里画布换了几张（canvas 换上）、文字层建了几次 / 重排了几次。
// 译页不用真翻：原 PDF 自己当译文放进保版面翻译的缓存（版面一样，两页都有画布和文字层）。
//   [E2E_PAPER=<论文>] [PERF_ROOT=<要量的那份 apps/pararead，默认这一份>] [PERF_MAIN=<同一份里另一个构建的 main/index.js>] [PERF_DATA=<数据目录放哪>]
//   [PERF_W=2048 PERF_H=1130] node scripts/e2e/dual-perf.mjs [轮数，默认 3]
// 没给 E2E_PAPER 时用样本论文 A 的字排一篇 14 页的（tmp/perf-paper.pdf）。
// 找慢在哪：PERF_TRACE=zoom|hdrag|vdrag|pinch：最后一轮那一段录时间线，列最长一帧里主线程在做什么、JS 自身耗时最多的函数。
import { createRequire } from 'node:module'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT, sleep } from './drive.mjs'
import { makePaper } from './sample/make.mjs'
import { A } from './sample/text.mjs'

const require = createRequire(import.meta.url)
const { _electron } = require('playwright')
const rounds = Number(process.argv[2] ?? 3)
const AT = ROOT_OF(process.env.PERF_ROOT)
function ROOT_OF(p) {
  return (p ?? ROOT).replace(/\/$/, '')
}
const W = Number(process.env.PERF_W ?? 2048)
const H = Number(process.env.PERF_H ?? 1130)
const TRACE = process.env.PERF_TRACE ?? ''

// 论文：给了就用；没给用样本 A 的正文排五遍（14 页上下，双栏、小节、公式、图、表、引用链接）
let PAPER = process.env.E2E_PAPER
if (!PAPER) {
  mkdirSync(`${ROOT}/tmp`, { recursive: true })
  PAPER = `${ROOT}/tmp/perf-paper.pdf`
  const body = A.blocks.filter((b) => !b.refs)
  const refs = A.blocks.filter((b) => b.refs)
  writeFileSync(PAPER, makePaper({ ...A, blocks: [...body, ...body, ...body, ...body, ...body, ...refs] }))
}

const BABELDOC_VERSION = /BABELDOC_VERSION = '([^']+)'/.exec(readFileSync(`${AT}/src/shared/layoutTr.ts`, 'utf8'))[1]
const dir = mkdtempSync(join(process.env.PERF_DATA ?? tmpdir(), 'pr-dualperf-'))
const babel = join(dir, 'babeldoc')
mkdirSync(join(babel, 'venv', 'bin'), { recursive: true })
writeFileSync(join(babel, 'venv', 'bin', 'python'), '')
writeFileSync(join(babel, 'installed.json'), JSON.stringify({ version: BABELDOC_VERSION }))

const app = await _electron.launch({
  executablePath: `${AT}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`,
  args: ['--force-device-scale-factor=2', process.env.PERF_MAIN ?? `${AT}/out/main/index.js`, `--data-dir=${dir}`],
  cwd: AT,
  env: { ...process.env, PARAREAD_UI_LANG: 'zh', E2E: '1', PARAREAD_BABELDOC_DIR: babel, DEEPSEEK_API_KEY: '' },
  timeout: 180000
})
const win = await app.firstWindow()
await win.waitForLoadState('domcontentloaded')
const ev = (fn, a) => win.evaluate(fn, a)
const cdp = await win.context().newCDPSession(win)
const until = async (f, ms = 20000) => {
  for (let t = 0; t < ms; t += 100) {
    if (await f()) return true
    await sleep(100)
  }
  return false
}

/** 页面里装记录器：rAF 帧时间、长动画帧，画布换上、文字层建 / 重排几次（看 DOM：.page-canvas 换孩子、.textLayer 换孩子、文字层 span 的 font-size 变） */
const arm = () =>
  ev(() => {
    const r = (window.__perf = { frames: [], loaf: [], canvas: 0, textBuild: 0, textRelayout: 0, on: true })
    const tick = (t) => {
      r.frames.push(t)
      if (r.on) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    r.po = new PerformanceObserver((l) => {
      for (const e of l.getEntries()) r.loaf.push({ t: e.startTime, d: e.duration })
    })
    r.po.observe({ type: 'long-animation-frame', buffered: false })
    r.mo = new MutationObserver((ms) => {
      for (const m of ms) {
        const el = m.target
        if (m.type === 'childList' && el.classList?.contains('page-canvas') && [...m.addedNodes].some((n) => n.nodeName === 'CANVAS')) r.canvas++
        else if (m.type === 'childList' && el.classList?.contains('textLayer') && m.addedNodes.length > 3) r.textBuild++
        else if (m.type === 'attributes' && el.parentElement?.classList?.contains('textLayer') && el === el.parentElement.firstElementChild) r.textRelayout++
      }
    })
    r.mo.observe(document.querySelector('.pdf-scroller'), { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
    r.t0 = performance.now()
  })
const collect = () =>
  ev(() => {
    const r = window.__perf
    r.on = false
    r.po.disconnect()
    r.mo.disconnect()
    const end = performance.now()
    const fs = r.frames.filter((t) => t >= r.t0)
    const gaps = fs.slice(1).map((t, k) => t - fs[k])
    const sorted = [...gaps].sort((a, b) => a - b)
    const worstAt = gaps.indexOf(sorted[sorted.length - 1])
    return {
      ms: Math.round(end - r.t0),
      frames: fs.length,
      fps: Math.round((fs.length / (end - r.t0)) * 10000) / 10,
      worst: Math.round(sorted[sorted.length - 1] ?? 0),
      worstAt: Math.round((fs[worstAt] ?? r.t0) - r.t0),
      p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0),
      over50: gaps.filter((g) => g > 50).length,
      longFrames: r.loaf.filter((e) => e.t >= r.t0).length,
      busy: Math.round(r.loaf.filter((e) => e.t >= r.t0).reduce((a, e) => a + e.d, 0)),
      canvas: r.canvas,
      textBuild: r.textBuild,
      textRelayout: r.textRelayout
    }
  })

// 捏合：照触控板，每 16.7 ms 一个按着 ctrl 的滚轮（deltaY 负是放大）；到点的几下一起发
const pinchIn = (plan) =>
  ev(
    (plan) =>
      new Promise((done) => {
        const el = document.querySelector('.pdf-scroller')
        const b = el.getBoundingClientRect()
        const x = b.left + b.width * 0.4
        const y = b.top + b.height * 0.5
        const t0 = performance.now()
        let i = 0
        const pump = () => {
          const due = Math.min(plan.length, Math.floor((performance.now() - t0) / (1000 / 60)) + 1)
          for (; i < due; i++) el.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: plan[i], clientX: x, clientY: y, bubbles: true, cancelable: true }))
          if (i < plan.length) setTimeout(pump, 4)
          else done()
        }
        pump()
      }),
    plan
  )
// 两指扫：走 Chromium 的输入管线（合成线程滚，和触控板一样），手指在滚动区中间
const swipe = async (dx, dy, speed) => {
  const b = await ev(() => {
    const r = document.querySelector('.pdf-scroller').getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(b.x), y: Math.round(b.y), xDistance: dx, yDistance: dy, speed, gestureSourceType: 'mouse', preventFling: true })
}
const census = () => ev(() => ({ all: document.querySelectorAll('*').length, text: document.querySelectorAll('.textLayer *').length, layers: [...document.querySelectorAll('.textLayer')].filter((l) => l.childElementCount).length, canvases: document.querySelectorAll('.page canvas').length }))
const zoomText = async () => (await win.locator('[data-testid="zoom-btn"]').innerText()).trim()
const STEP = Math.log(1.76) / 0.01 / 28 // 28 下（约半秒）从 100% 到 176%
const scrollState = () => ev(() => { const s = document.querySelector('.pdf-scroller'); return { left: Math.round(s.scrollLeft), top: Math.round(s.scrollTop), w: s.scrollWidth, cw: s.clientWidth } })

/** 量一段：f 做动作；PERF_TRACE 点名这一段时最后一轮录时间线 */
const measure = async (name, f, k, settle = 1500) => {
  const trace = TRACE === name && k === rounds - 1
  const evs = []
  if (trace) {
    cdp.on('Tracing.dataCollected', (d) => evs.push(...d.value))
    await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink,cc,v8,disabled-by-default-v8.cpu_profiler' + (process.env.PERF_CSS ? ',disabled-by-default-blink.debug' : ''), transferMode: 'ReportEvents' })
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
    await cdp.send('Profiler.start')
  }
  await arm()
  await f()
  await sleep(settle)
  const r = await collect()
  console.log(`第 ${k + 1} 轮 ${name}`, JSON.stringify(r), '缩放', await zoomText(), '滚动', JSON.stringify(await scrollState()), '元素', JSON.stringify(await census()))
  if (trace) {
    const { profile } = await cdp.send('Profiler.stop')
    const done = new Promise((res) => cdp.once('Tracing.tracingComplete', res))
    await cdp.send('Tracing.end')
    await done
    report(evs, profile)
  }
  return r
}

/** 时间线：主线程最长的几个任务，每个任务里按事件名加总（排版、样式、画、画布、JS 各多久）；JS 自身耗时最多的函数 */
function report(evs, profile) {
  const names = new Map(evs.filter((e) => e.name === 'thread_name').map((e) => [`${e.pid}:${e.tid}`, e.args?.name]))
  const main = evs.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain')
  const tid = main?.tid
  // 各线程上超过 30 ms 的事件（主线程之外：合成、光栅、GPU）
  const t0 = evs.reduce((a, e) => (e.ts && e.ts < a ? e.ts : a), Infinity)
  const big = evs.filter((e) => e.ph === 'X' && e.dur > 30000).sort((a, b) => a.ts - b.ts)
  console.log('--- 超过 30 ms 的事件：\n' + big.slice(0, 60).map((e) => `${Math.round((e.ts - t0) / 1000)}ms +${Math.round(e.dur / 1000)} ${e.name} @${names.get(`${e.pid}:${e.tid}`) ?? e.tid} ${JSON.stringify(e.args?.data ?? {}).slice(0, 100)}`).join('\n'))
  const xs = evs.filter((e) => e.ph === 'X' && e.tid === tid && e.dur)
  const tasks = xs.filter((e) => e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask').sort((a, b) => b.dur - a.dur).slice(0, 5)
  for (const t of tasks) {
    const inner = xs.filter((e) => e !== t && e.ts >= t.ts && e.ts + e.dur <= t.ts + t.dur)
    const sum = new Map()
    for (const e of inner) {
      const key = e.name === 'FunctionCall' || e.name === 'EventDispatch' || e.name === 'TimerFire' || e.name === 'FireAnimationFrame' ? `${e.name}(${e.args?.data?.type ?? e.args?.data?.functionName ?? ''}${e.args?.data?.url ? ' ' + e.args.data.url.split('/').pop() + ':' + e.args.data.lineNumber : ''})` : e.name
      sum.set(key, (sum.get(key) ?? 0) + e.dur)
    }
    console.log(`--- 主线程任务 ${Math.round(t.dur / 1000)} ms：` + [...sum].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k} ${Math.round(v / 1000)}`).join(' · '))
  }
  // PERF_CSS=1：哪几条选择器最费时（SelectorStats）
  const css = new Map()
  for (const e of evs) for (const x of e.args?.selector_stats?.selector_timings ?? []) {
    const o = css.get(x.selector) ?? { us: 0, n: 0 }
    o.us += x['elapsed (us)'] ?? 0
    o.n += x.match_attempts ?? 0
    css.set(x.selector, o)
  }
  if (css.size) console.log(`--- 选择器（${css.size} 条，共 ${Math.round([...css.values()].reduce((a, v) => a + v.us, 0) / 1000)}ms）：\n` + [...css].sort((a, b) => b[1].us - a[1].us).slice(0, 15).map(([k, v]) => `${Math.round(v.us / 1000)}ms ${v.n}次 ${k}`).join('\n'))
  const self = new Map()
  const dt = new Map()
  profile.samples.forEach((id, i) => dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)))
  for (const n of profile.nodes) {
    const f = n.callFrame
    const key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber}`
    self.set(key, (self.get(key) ?? 0) + (dt.get(n.id) ?? 0))
  }
  console.log('--- JS 自身耗时：\n' + [...self].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${Math.round(v / 1000)}ms ${k}`).join('\n'))
}

try {
  await sleep(1000)
  await ev(() => window.api.setSettings({ onboarded: true, trOnOpen: false, dualLayout: 'side', rightCollapsed: false, leftCollapsed: true }))
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [W, H])
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  // 保版面翻译的缓存：每页都「翻好了」，译文就是原文自己
  const cache = join(dir, 'layout-tr', id, `zh-CN-${BABELDOC_VERSION}`)
  mkdirSync(cache, { recursive: true })
  copyFileSync(PAPER, join(cache, 'tr.pdf'))
  const pages = {}
  for (let i = 1; i <= 200; i++) pages[i] = { file: 'tr.pdf', at: i }
  writeFileSync(join(cache, 'index.json'), JSON.stringify({ started: true, pages }))
  await ev((x) => window.api.updatePaper(x, { lastMode: 'dual' }), id)
  await win.dblclick(`[data-paper="${id}"]`)
  if (!(await until(() => ev(() => !!document.querySelector('.page[data-page="1"][data-side="tr"]:not(.pending) canvas[data-ready]') && !!document.querySelector('.page[data-page="1"][data-side="src"] canvas[data-ready]')))))
    throw new Error('对照两页没画出来')
  await sleep(2000)
  const info = await ev(() => ({
    pages: document.querySelectorAll('.page[data-side="src"]').length,
    scroller: Math.round(document.querySelector('.pdf-scroller').clientWidth),
    pageW: Math.round(document.querySelector('.page[data-side="src"]').getBoundingClientRect().width),
    dpr: devicePixelRatio
  }))
  console.log(`构建 ${AT}，论文 ${PAPER.split('/').pop()}（${info.pages} 页），窗口 ${W}×${H}，阅读区宽 ${info.scroller}，第 1 页宽 ${info.pageW}，屏幕倍数 ${info.dpr}，缩放 ${await zoomText()}`)
  const res = { zoom: [], hdrag: [], vdrag: [], pinch: [], zoomOut: [] }
  for (let k = 0; k < rounds; k++) {
    // 每轮从第 2 页开头、100% 开始
    await ev(() => (document.querySelector('.pdf-scroller').scrollTop = 1200))
    await sleep(1500)
    res.zoom.push(await measure('zoom', () => pinchIn(Array(28).fill(-STEP)), k))
    const el = await ev(() => document.querySelectorAll('.page[data-side="src"]')[0].getBoundingClientRect().width)
    if (k === 0) console.log(`176% 时第 1 页宽 ${Math.round(el)}，排法 ${await ev(() => document.querySelector('.tr-row')?.className)}`)
    res.hdrag.push(await measure('hdrag', async () => (await swipe(-600, 0, 1200), await swipe(600, 0, 1200)), k, 600))
    res.vdrag.push(await measure('vdrag', async () => (await swipe(0, -2400, 1500), await swipe(0, 1200, 1500)), k, 600))
    res.pinch.push(await measure('pinch', () => pinchIn([...Array(12).fill(-1.5), ...Array(12).fill(1.5)]), k))
    res.zoomOut.push(await measure('zoomOut', () => pinchIn(Array(28).fill(STEP)), k))
  }
  const avg = (rs) => {
    const f = (key) => Math.round((rs.reduce((a, r) => a + r[key], 0) / rs.length) * 10) / 10
    const mx = (key) => Math.max(...rs.map((r) => r[key]))
    return JSON.stringify({ fps: f('fps'), worst: f('worst'), worstMax: mx('worst'), p95: f('p95'), over50: f('over50'), canvas: f('canvas'), textBuild: f('textBuild'), textRelayout: f('textRelayout') })
  }
  for (const [k, v] of Object.entries(res)) console.log(`平均（${rounds} 轮）${k}`, avg(v))
} finally {
  await app.close().catch(() => {})
}
