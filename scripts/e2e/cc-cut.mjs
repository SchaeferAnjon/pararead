// 「解释」时本机 Claude Code 的回答中途断了（task-615my）：真的 claude、真问，经 cut-proxy.mjs 把这一问的第一次回答在正文写出几段后掐断，
// Claude Code 自己补一句「接着写」再答一轮。修好以后：ParaRead 停掉那一次、清掉卡片上作废的字、重问一次，卡片和缓存里都是一份完整的解释。
// 对照看法里，原文页上拖选一段 → 工具条「解释」→ 等卡片写完 → 浅色、深色各截一张 → 关掉再点一次（走缓存，不再问）看缓存里存的是什么。
//   npx electron-vite build
//   E2E_PAPER=<论文 PDF> E2E_SELECT='social contexts' node scripts/e2e/cc-cut.mjs <新的数据目录>
//   E2E_MAIN=<改前那份构建的 main/index.js> E2E_TAG=before …：拍改前的样子（只记录，不判过没过）
// 要这台电脑上装好并登录了 claude；用 4 次左右的 Claude Code 调用（opus）。对照译文页走翻译那一家（有 DEEPSEEK_API_KEY 用它）。
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { close, dragSelect, launch, PAPER, shot, SHOTS, skip, sleep } from './drive.mjs'
import { cutProxy } from '@cn/ai-engines/test/cut-proxy'

const dir = process.argv[2]
if (!dir) throw new Error('用法：E2E_PAPER=… E2E_SELECT=… node scripts/e2e/cc-cut.mjs <数据目录>')
const SELECT = process.env.E2E_SELECT
if (!SELECT) skip('没给 E2E_SELECT（在论文第 1 页上选哪几个词）')
try {
  execFileSync('/bin/sh', ['-lc', 'command -v claude'])
} catch {
  skip('这台电脑上没有 claude 命令')
}
const TAG = process.env.E2E_TAG ?? 'after'
const before = TAG === 'before'
const fails = []
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info ? `：${info}` : ''), pass || fails.push(name))

// 只掐「解释」这一问：请求体里有划词解释提示词里的「选中的内容：」（导入时抽标题那一问也带着第 1 页的字，不能按选中的字认）
const proxy = await cutProxy({ mark: '选中的内容：' })
// 浏览器插件的接收口换一个（27485 是正在用的那个 ParaRead 的）
const { app, win } = await launch(dir, { ANTHROPIC_BASE_URL: proxy.url, PARAREAD_CONNECTOR_PORT: String(27600 + Math.floor(Math.random() * 300)) }, { mineru: null })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const until = async (what, fn, secs = 120) => {
  for (let i = 0; i < secs * 2; i++) {
    const v = await fn()
    if (v) return v
    await sleep(500)
  }
  throw new Error(`等不到：${what}`)
}
const out = { tag: TAG, shots: [] }
try {
  await sleep(1000)
  // 导入时 AI 抽标题先走 DeepSeek（不花 Claude Code 的调用），打开论文前再换成本机 Claude Code · Opus
  await ev(() => window.api.setSettings({ onboarded: true, provider: 'deepseek', theme: 'light' }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  await sleep(1500)
  await ev(() => window.api.setSettings({ provider: 'claude-code', textModel: 'opus', visionModel: 'opus' }))
  await win.dblclick(`[data-paper="${id}"]`)
  await win.locator('.mid-bar .mode-seg .seg-item', { hasText: '对照' }).click()
  await win.waitForSelector('.page[data-page="1"] .textLayer span:not(.tf)', { timeout: 60000 })
  await sleep(3000)

  // 卡片收到的每一件事：字、作废（restart）、完
  const st = { text: '', restarts: 0, cutText: '', done: false, err: '' }
  await win.exposeFunction('__cut', (e) => {
    if (e.restart) (st.restarts++, (st.cutText = st.text), (st.text = ''))
    if (e.delta) st.text += e.delta
    if (e.done) st.done = true
    if (e.error) st.err = e.error
  })
  await ev(() => window.api.onStream((e) => window.__cut(e)))

  const explain = async () => {
    Object.assign(st, { text: '', done: false, err: '' })
    const [a, ...rest] = SELECT.split(' ')
    await dragSelect(win, '.page[data-page="1"] .textLayer', SELECT, rest.length ? rest.at(-1) : a)
    await win.locator('.sel-toolbar .tb-btn', { hasText: '解释' }).click()
    await until('解释写完', () => st.done || st.err, 240)
    await until('卡片显示完', async () => (await win.locator('.result-card .card-body .md').count()) > 0, 30)
    await sleep(800)
    return (await win.locator('.result-card .card-body').innerText()).trim()
  }

  const first = await explain()
  out.first = { card: first, restarts: st.restarts, cutText: st.cutText, cuts: proxy.cuts(), err: st.err }
  console.log(`转发口：${proxy.log().join(' → ')}`)
  console.log(`第一次：掐断 ${proxy.cuts()} 次，作废 ${st.restarts} 次\n卡片：${first.slice(0, 400)}`)
  for (const theme of ['light', 'dark']) {
    await ev((t) => window.api.setSettings({ theme: t }), theme)
    await sleep(1200)
    const f = await shot(win, `cc-cut-${TAG}-${theme}`)
    out.shots.push(f)
    console.log('截图', f)
    // 交付页框卡片用（屏幕像素 × 2）
    const b = await win.locator('.result-card').boundingBox()
    if (b) writeFileSync(`${SHOTS}/cc-cut-${TAG}-${theme}.rects.json`, JSON.stringify([{ n: 1, what: '解释卡片', box: [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 2)) }]))
  }
  await ev(() => window.api.setSettings({ theme: 'light' }))

  // 关掉再点一次：同一处走缓存，不再问
  await win.keyboard.press('Escape')
  await sleep(600)
  const again = await explain()
  out.again = { card: again, cuts: proxy.cuts() }
  console.log(`再点一次（缓存）：${again.slice(0, 400)}`)

  if (!before) {
    ok('这一问真被掐断过一次', proxy.cuts() === 1, `${proxy.cuts()} 次`)
    ok('ParaRead 停掉那一次、卡片上作废的字清掉一次', out.first.restarts === 1, `${out.first.restarts} 次；作废的：${out.first.cutText.slice(0, 80)}`)
    ok('卡片里没有续写、道歉一类的话', !/抱歉|续写|截断|接着写/.test(first), first.slice(0, 60))
    ok('卡片上是一份完整的解释，作废的半截没留在前面', first.replace(/\s+/g, '').length > 80 && !!out.first.cutText && !first.includes(out.first.cutText.trim()), `${first.length} 字`)
    ok('再点一次走缓存，和第一次一样', again === first, again.slice(0, 60))
  }
  writeFileSync(`${SHOTS}/cc-cut-${TAG}.json`, JSON.stringify(out, null, 2))
} finally {
  await close(app)
  await proxy.close()
}
console.log(fails.length ? `没过 ${fails.length} 条：${fails.join('；')}` : before ? '改前的样子记下了' : '全过')
process.exit(fails.length ? 1 : 0)
