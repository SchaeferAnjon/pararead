// 对照图（家族对话框样式统一，和画布笔记读 PDF 的 AI、MeetCaption 问 AI 拼在一起比）：右栏 AI 问答 400 宽，截四个状态：
// 空对话、选一段 ⌘L 带进输入框、问一次答一次（发出去带引用、回答下面那排、接着问）、AI 没答出来。不要真 Key：AI 服务选「自定义」，
// 地址指到本机一个假的 OpenAI 兼容接口（按字慢慢吐一段固定的回答；问「假装出错」回 500）。顺带真点：拷贝、接着问、核心概念速查那排。
// 用法（先 pnpm run build）：E2E_PAPER=<PDF> node scripts/e2e/chat-shots.mjs <新的数据目录> <截图目录>；E2E_DARK=1 截深色。退出码 0 = 全过。
import http from 'node:http'
import { close, IS_SAMPLE, launch, PAPER, skip, sleep } from './drive.mjs'
import { PAGE1_PHRASE } from './sample/index.mjs'

// 在原文里选一行用样本第 1 页里的一句；别的论文用 E2E_PHRASE 指一句（第 1 页里一行之内的几个词）
const PHRASE = process.env.E2E_PHRASE || (IS_SAMPLE ? PAGE1_PHRASE : '')
if (!PHRASE) skip('给了别的论文、没给 E2E_PHRASE：不知道在原文里选哪一行')
const dir = process.argv[2] ?? `${process.cwd()}/tmp/data-chat-shots`
const OUT = process.argv[3] ?? `${process.cwd()}/tmp/shots`
const DARK = !!process.env.E2E_DARK

const ANSWER = [
  '这一句说的是线性映射的第二条规则：先乘一个数再映射，和先映射再乘这个数，结果一样。',
  '',
  '- 「齐次」：缩放在映射前后都可以做',
  '- 和第一条（可加）合起来，就是「保持线性组合」',
  '',
  '接着问：两条规则缺一条会怎样？｜旋转为什么是线性的？'
].join('\n')
const CONCEPTS = JSON.stringify({ concepts: [{ term: 'linear map', explain: '保持加法和数乘的映射' }, { term: 'kernel', explain: '被映到零的向量' }], questions: ['旋转矩阵怎么写？'] })

const asks = []
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    if (!req.url.includes('chat/completions')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ data: [{ id: 'fake-model' }] }))
    }
    const j = JSON.parse(body || '{}')
    const last = JSON.stringify(j.messages?.at(-1)?.content ?? '')
    if (last.includes('假装出错')) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ error: { message: '服务暂时不可用（测试用的出错）' } }))
    }
    const text = /核心概念|concepts/i.test(JSON.stringify(j.messages)) && !j.stream ? CONCEPTS : ANSWER
    if (j.stream) asks.push(last)
    if (!j.stream) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text } }] }))
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    // 先吐一小段「想了什么」（reasoning_content，DeepSeek 的写法），再吐正文
    const parts = [...['先看引用的这一段', '：它在讲齐次性。'].map((r) => ({ reasoning_content: r })), ...text.match(/[\s\S]{1,6}/g).map((c) => ({ content: c }))]
    let i = 0
    const tick = () => {
      if (res.destroyed) return
      if (i < parts.length) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: parts[i++] }] })}\n\n`)
        setTimeout(tick, 15)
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

const { app, win } = await launch(dir, {  DEEPSEEK_API_KEY: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '' })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass || fails.push(name))
const col = win.locator('.col-right')
const chat = col.locator('.chat')
const box = col.locator('[data-testid=ai-input] textarea')
const answers = col.locator('[data-testid=pr-answer]')
async function shot(name) {
  await ev(() => document.activeElement?.blur?.())
  await win.mouse.move(300, 400)
  await sleep(900)
  await chat.screenshot({ path: `${OUT}/pr-${name}-${DARK ? 'dark' : 'light'}.png` })
}
async function waitAnswer(before, ms = 30_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if ((await answers.count()) > before && (await col.locator('[data-testid=pr-answer-live]').count()) === 0) return true
    await sleep(200)
  }
  return false
}

try {
  // 设置里的主题交给系统（nativeTheme），测试窗口不上屏时界面收不到变化：照系统深色画
  await win.emulateMedia({ colorScheme: DARK ? 'dark' : 'light' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 860))
  await ev(([u, theme]) => window.api.setSettings({ onboarded: true, provider: 'custom', customBaseUrl: u, textModel: 'deepseek-fake', visionModel: 'deepseek-fake', chatPick: { engine: 'pararead' }, borrowAsked: [], rightW: 400, thinkLevels: { 'deepseek-fake': 'on' }, theme }), [base, DARK ? 'dark' : 'light'])
  await ev(() => window.api.setApiKey('custom', 'fake-key'))
  await sleep(500)
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  for (let i = 0; i < 60 && !(await ev((x) => window.api.getPaper(x), id)).reflow.ready; i++) await sleep(1000)
  await win.dblclick(`[data-paper="${id}"]`)
  await sleep(2500)
  ok('右栏 400 宽', Math.round((await col.boundingBox()).width) === 400, String((await col.boundingBox()).width))
  ok('空对话：问候和输入框上面一排（和画布笔记一样）', (await chat.locator('[data-testid=ai-greet] h2').count()) === 1 && (await chat.locator('[data-testid=pr-quick] .qc:not(.more)').count()) >= 3)
  await shot('1-empty')
  // 那一排里「列出核心概念」：列出来以后换成那几个词
  const listBtn = chat.locator('[data-testid=pr-quick] .qc', { hasText: '列出核心概念' })
  if (await listBtn.isVisible()) await listBtn.click()
  else {
    await chat.locator('[data-testid=pr-quick] .qc.more').click()
    await chat.locator('.aiq .qmenu button', { hasText: '列出核心概念' }).click()
  }
  for (let i = 0; i < 50 && !(await chat.locator('[data-testid=pr-quick] .qc', { hasText: 'linear map' }).count()); i++) await sleep(200)
  ok('列出核心概念：那一排换成概念的词', (await chat.locator('[data-testid=pr-quick] .qc', { hasText: 'linear map' }).count()) === 1)

  // 正文里选一段 ⌘L：输入框顶上是这一段
  // 换到「原文」看法（不等重排：机器忙时 MinerU 还在跑），在 PDF 的文字层上选那一行
  await win.locator('button', { hasText: '原文' }).first().click()
  const para = win.locator('.textLayer span:not(.tf)', { hasText: PHRASE }).first()
  await para.waitFor({ state: 'attached', timeout: 30_000 })
  await para.scrollIntoViewIfNeeded()
  const pb = await para.boundingBox()
  await win.mouse.move(pb.x + 2, pb.y + pb.height / 2)
  await win.mouse.down()
  await win.mouse.move(pb.x + pb.width - 2, pb.y + pb.height / 2, { steps: 8 })
  await win.mouse.up()
  ok('选中了那一段', (await ev(() => getSelection().toString())).includes(PHRASE))
  // ⌘L 是菜单栏的快捷键，playwright 按键到不了菜单：直接点那个菜单项（同 drive.mjs 的说明）
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('ask-ai').click())
  await sleep(400)
  ok('⌘L：输入框顶上是选中的那段', (await col.getByTestId('ai-mat').count()) >= 1 || (await chat.locator('.aiin .lead').count()) >= 1)
  await box.fill('这一句什么意思？')
  await shot('2-quote')

  await box.press('Enter')
  ok('问一次：答了', await waitAnswer(0))
  const bar0 = answers.last().getByTestId('pr-answer-bar')
  ok('接着问在回答下面那排右边（排不下的在 ⋯ 里）', (await bar0.locator('[data-reply^="follow-"]').count()) >= 1 || (await bar0.getAttribute('data-spill')) !== null)
  ok('想了什么那一行（照动手的一步那一行）', (await answers.last().locator('.pr-think').count()) === 1, String(await answers.last().locator('.pr-think').count()))
  if (await answers.last().locator('.pr-think').count()) {
    await answers.last().locator('.pr-think').click()
    ok('点开看得到想了什么', (await answers.last().locator('.pr-thinkbody').innerText()).includes('齐次性'))
    await answers.last().locator('.pr-think').click()
  }
  ok('发出去那条带着引用的那段', (await chat.locator('.um-wrap .uq').count()) === 1)
  ok('问到 AI 的那一问带着引用的那段', asks.some((a) => a.includes(PHRASE)), asks.at(-1)?.slice(0, 80))
  await sleep(500)
  await shot('3-answer')
  const bar = answers.last().getByTestId('pr-answer-bar')
  // 测试窗口不上屏、没有焦点，网页的 clipboard.writeText 不一定写得进系统剪贴板：记下交给它的字
  await ev(() => {
    navigator.clipboard.writeText = async (t) => void (window.__copied = t)
  })
  await bar.getByRole('button', { name: '拷贝' }).click()
  await sleep(200)
  const clip = (await ev(() => window.__copied)) ?? ''
  ok('拷贝：剪贴板里是回答（不带「接着问」那行）', clip.includes('齐次') && !clip.includes('接着问'), clip.slice(0, 30))

  // AI 没答出来
  await box.fill('假装出错')
  await box.press('Enter')
  for (let i = 0; i < 100 && !(await chat.locator('[data-testid=ai-error]').count()); i++) await sleep(200)
  ok('出错：回答里是出错卡', (await chat.locator('[data-testid=ai-error]').count()) === 1)
  await chat.locator('.msgs').evaluate((e) => (e.scrollTop = e.scrollHeight))
  await shot('4-error')
} catch (e) {
  fails.push(String(e))
  console.error(e)
  await win.screenshot({ path: `${OUT}/pr-失败时.png` }).catch(() => {})
} finally {
  await close(app)
  server.close()
}
if (fails.length) {
  console.log(`没过 ${fails.length} 项：${fails.join('；')}`)
  process.exit(1)
}
console.log('全部通过')
