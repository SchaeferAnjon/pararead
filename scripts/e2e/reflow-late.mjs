// MinerU 晚到时已经开着重排看法（2026-12-14，task-tbr46）：以前 ReflowView 在「还没排好」那一屏提前返回之后还有一个 useMemo，
// 排好的那一刻 hook 数变了，React 报 #310，整个重排面板换成出错卡片（机器忙、MinerU 慢时用户就会碰到）。
// 假 MinerU 多等 8 秒再交结果（FAKE_MINERU_DELAY），导入样本论文马上打开、切到「重排」，看到「正在重排」，等它排好：
// 正文出来、没有出错卡片、main.log 里没有渲染出错。
// node scripts/e2e/reflow-late.mjs <新的数据目录>
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { close, launch, PAPER, shot, sleep } from './drive.mjs'

const dir = process.argv[2] ?? `${process.cwd()}/tmp/data-reflow-late`
const { app, win } = await launch(dir, { FAKE_MINERU_DELAY: '8' })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))

try {
  await sleep(1000)
  await ev(() => window.api.setSettings({ onboarded: true, display: 'src' }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  await win.dblclick(`[data-paper="${id}"]`)
  await sleep(1000)
  await win.locator('.mid-bar .mode-seg .seg-item', { hasText: '重排' }).click()
  await sleep(800)
  const waiting = await ev(() => !document.querySelector('.reflow-scroller') && /正在重排/.test(document.querySelector('.col-mid')?.innerText ?? ''))
  ok('排好之前：重排看法里是「正在重排」', waiting)
  for (let i = 0; i < 120 && !(await ev((x) => window.api.getPaper(x), id)).reflow.ready; i++) await sleep(500)
  for (let i = 0; i < 40 && !(await ev(() => document.querySelectorAll('.blk.heading').length)); i++) await sleep(250)
  await sleep(800)
  const st = await ev(() => ({ heads: document.querySelectorAll('.blk.heading').length, crash: !!document.querySelector('[data-testid="panel-crash"]') }))
  ok('排好以后：正文出来了', st.heads > 0, JSON.stringify(st))
  ok('排好以后：没有出错卡片', !st.crash)
  const log = readFileSync(join(dir, 'main.log'), 'utf8')
  ok('main.log 里没有渲染出错', !/\[renderer-render\]/.test(log), (/\[renderer-render\][^\n]*/.exec(log)?.[0] ?? '').slice(0, 160))
  await shot(win, 'reflow-late')
} finally {
  await close(app)
}
console.log(`\n${passed} 项通过，${fails.length} 项没过${fails.length ? '：\n- ' + fails.join('\n- ') : ''}`)
process.exit(fails.length ? 1 : 0)
