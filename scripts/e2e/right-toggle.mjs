// 点右栏开关整窗不再变空（task-h0ybb，0.2.7 用户：读论文、右栏 AI 问答开着、谁来答是本机 Claude Code，点标题栏最右那颗开关，整窗只剩红黄绿）。
// 根因：右栏从 0 展开到 400 的动画里，输入框底行有一帧只有 150 多宽，「谁来答 · 模型 · 想多久」收不收（@cn/ai-chat useTightRow）
// 两种状态量出来的不一样，画一次翻一次，React 连着更新 50 次报 #185，整棵树卸掉。
//  1. 对话里先问两次（假 AI），谁来答换成 Claude Code（底行三颗都在，最容易挤）；
//  2. 原文、对照、译文、重排、速览五种看法，各点右栏开关 10 次（收、开轮流），每次查阅读页还在、正文还在、右栏开关对得上；
//  3. 右栏宽度从 100 到 420 一像素一像素地扫一遍（不靠动画碰运气），页面不出错。
// 不要真 Key：AI 服务选「自定义」指到本机假接口。用法（先 pnpm run build）：node scripts/e2e/right-toggle.mjs <新的数据目录>
import http from 'node:http'
import { close, launch, PAPER, shot, sleep } from './drive.mjs'

const dir = process.argv[2] ?? `${process.cwd()}/tmp/data-right-toggle`
const ANSWER = '这一段讲的是方法。\n\n- 第一步\n- 第二步\n\n接着问：为什么这样做？｜还有别的办法吗？'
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
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: ANSWER } }] }))
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const parts = [{ reasoning_content: '先看这一段' }, ...ANSWER.match(/[\s\S]{1,6}/g).map((c) => ({ content: c }))]
    let i = 0
    const tick = () => {
      if (res.destroyed) return
      if (i < parts.length) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: parts[i++] }] })}\n\n`)
        setTimeout(tick, 5)
      } else {
        res.write('data: [DONE]\n\n')
        res.end()
      }
    }
    tick()
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}/v1`

const { app, win } = await launch(dir, { DEEPSEEK_API_KEY: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '' })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass || fails.push(name))
const errors = []
win.on('pageerror', (e) => errors.push(e.message))
const HIDE = '.right-bar button[title^="隐藏右栏"]'
const SHOW = '.mid-bar button[title^="显示 AI 问答"]'
// 正文那一格里画着东西：原文 / 对照 / 译文是 PDF 页，重排是文章，速览是速览卡（还没出时是它的空状态）
const midHas = () => ev(() => !!document.querySelector('.mid-body .page[data-page], .mid-body article.reflow, .mid-body .glance, .mid-body .center-note, .mid-body .tr-banner, .mid-body > *'))

try {
  await win.emulateMedia({ colorScheme: 'dark' })
  await ev((u) => window.api.setSettings({ onboarded: true, provider: 'custom', customBaseUrl: u, textModel: 'fake-model', visionModel: 'fake-model', chatPick: { engine: 'pararead' }, borrowAsked: [], rightCollapsed: false, chatFloat: false, rightW: 400 }), base)
  await ev(() => window.api.setApiKey('custom', 'fake-key'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900))
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  for (let i = 0; i < 60 && !(await ev((x) => window.api.getPaper(x), id)).reflow.ready; i++) await sleep(1000)
  await win.dblclick(`[data-paper="${id}"]`)
  await win.locator('.col-right [data-testid=ai-input] textarea').waitFor({ timeout: 20000 })

  // 1. 问两次，再把谁来答换成 Claude Code（底行三颗：谁来答、模型、想多久）
  const box = win.locator('.col-right [data-testid=ai-input] textarea')
  for (const [n, q] of [[1, '这篇讲什么？'], [2, '方法呢？']]) {
    await box.fill(q)
    await box.press('Enter')
    for (let i = 0; i < 100 && (await win.locator('.col-right [data-testid=pr-answer]').count()) < n; i++) await sleep(200)
  }
  ok('对话里有两问两答', (await win.locator('.col-right [data-testid=pr-answer]').count()) === 2)
  await ev(() => window.api.chatSetPick({ engine: 'claude' }))
  await sleep(800)
  console.log('底行：', await ev(() => [...document.querySelectorAll('.col-right .aiin .ft > *')].map((e) => e.className).join(' | ')))

  // 2. 五种看法各点 10 次
  for (const m of ['原文', '对照', '译文', '重排', '速览']) {
    await win.locator('.mid-bar .mode-seg .seg-item', { hasText: m }).click()
    await sleep(1200)
    let bad = ''
    for (let i = 0; i < 10 && !bad; i++) {
      const open = (await win.locator(HIDE).count()) > 0
      await win.locator(open ? HIDE : SHOW).click()
      await sleep(350) // 右栏展开的动画 200 毫秒，等它走完
      const st = await ev(() => ({ reader: !!document.querySelector('.reader'), right: !!document.querySelector('.col-right'), crash: !!document.querySelector('[data-testid=crash-page], [data-testid=panel-crash]') }))
      if (!st.reader) bad = `第 ${i + 1} 次点完整窗空了`
      else if (st.crash) bad = `第 ${i + 1} 次点完出了出错卡`
      else if (st.right === open) bad = `第 ${i + 1} 次点完右栏${open ? '没收起' : '没打开'}`
      else if (!(await midHas())) bad = `第 ${i + 1} 次点完正文空了`
      if (bad) await shot(win, `right-toggle-${m}-${i + 1}`)
    }
    ok(`${m}：右栏开关点 10 次，阅读页、正文都在，右栏跟着收起打开`, !bad, bad)
  }
  // 交付页的三张：对照看法、右栏开着 → 点「隐藏右栏」→ 点「显示 AI 问答」
  await win.locator('.mid-bar .mode-seg .seg-item', { hasText: '对照' }).click()
  await sleep(1200)
  if (!(await win.locator(HIDE).count())) await win.locator(SHOW).click()
  await sleep(600)
  console.log(await shot(win, 'right-toggle-1-open'))
  await win.locator(HIDE).click()
  await sleep(600)
  console.log(await shot(win, 'right-toggle-2-hidden'))
  await win.locator(SHOW).click()
  await sleep(600)
  console.log(await shot(win, 'right-toggle-3-reopened'))

  // 3. 右栏宽度一像素一像素地扫（直接改阅读页三栏的列宽，不走动画）：底行每个宽度都停得住
  const sweep = await ev(async () => {
    const reader = document.querySelector('.reader')
    const keep = reader.style.gridTemplateColumns
    reader.style.transition = 'none'
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    for (let w = 100; w <= 420; w++) {
      reader.style.gridTemplateColumns = `0px minmax(0, 1fr) ${w}px`
      await frame()
      if (!document.querySelector('.reader')) return w
    }
    reader.style.gridTemplateColumns = keep
    reader.style.transition = ''
    return 0
  })
  ok('右栏宽 100 到 420 每个宽度都画得住（输入框底行不来回翻）', sweep === 0, sweep ? `宽 ${sweep} 时整窗没了` : '')
  ok('整个过程页面没有报错', errors.length === 0, errors.slice(0, 3).join(' | '))
} catch (e) {
  fails.push(String(e?.stack ?? e))
  console.log('出错', e)
} finally {
  await close(app).catch(() => {})
  server.close()
}
if (fails.length) {
  console.log(`没过 ${fails.length} 项：\n${fails.join('\n')}`)
  process.exit(1)
}
console.log('全过')
