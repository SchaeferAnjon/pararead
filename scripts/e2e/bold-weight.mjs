// AI 的字和笔记里的加粗用 600（2026-12-14 用户定，task-8nwdq；家族一致，画布笔记 AI 回答同一条规则，在 @cn/ai-chat 的 chat.css）真走一遍：
// AI 是本机假的 OpenAI 兼容接口，回答里带加粗；原文看法里一处带加粗笔记的划线。
// 悬停卡、划词「解释」的结果卡、点开的笔记卡（380 宽，同悬停卡）、右栏回答，四处的加粗量出来都是 600。
// E2E_SHOTS=<目录> E2E_THEME=light|dark node scripts/e2e/bold-weight.mjs <新的数据目录>
import http from 'node:http'
import { mkdirSync } from 'node:fs'
import { close, dragSelect, IS_SAMPLE, launch, PAPER, ROOT, shot, skip, sleep } from './drive.mjs'

if (!IS_SAMPLE) skip('这个脚本按样本论文 A 第 1 页的字走（没给 E2E_PAPER 时用）')
const dir = process.argv[2] ?? `${ROOT}/tmp/data-bold-weight`
mkdirSync(dir, { recursive: true })

const ANSWER = '**一句话**：这里说的是 **深度网络**，要看好几分钟的信号。\n\n- **窗口**：一次看完整段\n- 参数多，放不进手环'
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    if (!req.url.includes('chat/completions')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ data: [{ id: 'fake-model' }] }))
    }
    const j = JSON.parse(body || '{}')
    if (!j.stream) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '{}' } }] }))
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const c of ANSWER.match(/[\s\S]{1,8}/g)) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`)
    res.write('data: [DONE]\n\n')
    res.end()
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}/v1`

const { app, win } = await launch(dir, { DEEPSEEK_API_KEY: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '' })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))
const until = async (f, ms = 10000) => {
  for (let t = 0; t < ms; t += 100) {
    const v = await f().catch(() => null)
    if (v) return v
    await sleep(100)
  }
  return null
}
/** sel 里第一个 strong 的字重 */
const weight = (sel) => ev((s) => {
  const b = document.querySelector(`${s} strong, ${s} b`)
  return b ? getComputedStyle(b).fontWeight : null
}, sel)
const hlCenter = () =>
  ev(() => {
    const r = document.querySelector('.page[data-page="1"][data-side="src"] .pdf-hl.noted')?.getBoundingClientRect()
    return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })

try {
  await sleep(1000)
  await ev(([u, th]) => window.api.setSettings({ onboarded: true, theme: th, provider: 'custom', customBaseUrl: u, textModel: 'deepseek-fake', visionModel: 'deepseek-fake', chatPick: { engine: 'pararead' }, borrowAsked: [], rightCollapsed: false, leftCollapsed: true, rightW: 400, lastColor: 'yellow' }), [base, process.env.E2E_THEME ?? 'light'])
  await ev(() => window.api.setApiKey('custom', 'fake-key'))
  if (process.env.E2E_THEME === 'dark') await win.emulateMedia({ colorScheme: 'dark' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  const now = Date.now()
  await ev((a) => window.api.annSave(a), { id: 'bw-1', paperId: id, mode: 'pdf', color: 'yellow', kind: 'key', text: 'memory wall', note: '**内存墙**：手环芯片只有 64 KB 工作内存，还要装 **操作系统** 和无线协议栈。', page: 1, rects: null, blockId: null, blockHash: null, start: null, end: null, section: '', createdAt: now, updatedAt: now })
  await ev((x) => window.api.updatePaper(x, { lastMode: 'pdf' }), id)
  await win.dblclick(`[data-paper="${id}"]`)
  ok('原文看法：带笔记的划线画出来', !!(await until(() => ev(() => !!document.querySelector('.page[data-page="1"][data-side="src"] .pdf-hl.noted')), 20000)))

  // 1. 划词「解释」的结果卡
  await until(() => ev(() => !!document.querySelector('.page[data-page="1"] .textLayer span:not(.tf)')), 20000)
  await sleep(800)
  await dragSelect(win, '.page[data-page="1"] .textLayer', 'Laboratory', 'networks')
  await win.locator('.sel-toolbar .tb-btn', { hasText: '解释' }).click()
  await until(() => ev(() => !!document.querySelector('.result-card .card-body strong') && !document.querySelector('.result-card button[title="存为笔记"]')?.disabled), 15000)
  const w3 = await weight('.result-card .card-body')
  ok('解释卡：加粗 600', w3 === '600', String(w3))
  await shot(win, 'bold-explain')
  await win.keyboard.press('Escape')
  await win.mouse.move(8, 450)
  await sleep(500)

  // 2. 悬停卡
  await ev(() => document.querySelector('.page[data-page="1"][data-side="src"] .pdf-hl.noted').scrollIntoView({ block: 'center' }))
  await sleep(500)
  const p = await hlCenter()
  await win.mouse.move(p.x - 30, p.y - 20)
  await win.mouse.move(p.x, p.y, { steps: 5 })
  await until(() => ev(() => !!document.querySelector('[data-testid="note-card"] strong')), 4000)
  const w1 = await weight('[data-testid="note-card"]')
  ok('悬停卡：加粗 600', w1 === '600', String(w1))
  await shot(win, 'bold-hover')
  await win.mouse.move(8, 450, { steps: 3 })
  await sleep(500)

  // 3. 点开的笔记卡：380 宽（同悬停卡）
  const q = await hlCenter()
  await win.mouse.click(q.x, q.y)
  await win.locator('.sel-toolbar .tb-btn', { hasText: '笔记' }).click()
  await until(() => ev(() => !!document.querySelector('.note-pop strong')), 4000)
  const w2 = await weight('.note-pop')
  const width = await ev(() => Math.round(document.querySelector('.note-pop')?.getBoundingClientRect().width ?? 0))
  ok('点开的笔记卡：加粗 600', w2 === '600', String(w2))
  ok('点开的笔记卡 380 宽，和悬停卡一样', width === 380, String(width))
  await shot(win, 'bold-click')
  await win.keyboard.press('Escape')
  await win.mouse.move(8, 450)
  await sleep(500)

  // 4. 右栏回答
  const box = win.locator('.chat textarea').first()
  await box.click()
  await box.fill('讲讲加粗')
  await box.press('Enter')
  await until(() => ev(() => [...document.querySelectorAll('.chat .am .txt')].some((e) => e.querySelector('strong'))), 20000)
  await sleep(800)
  const w4 = await weight('.chat .am .txt')
  ok('右栏回答：加粗 600', w4 === '600', String(w4))
  await shot(win, 'bold-chat')
} catch (e) {
  fails.push(String(e?.stack ?? e))
  console.error(e)
} finally {
  await close(app)
  server.close()
}
console.log(`\n${passed} 项通过，${fails.length} 项没过`)
if (fails.length) {
  console.log(fails.join('\n'))
  process.exit(1)
}
