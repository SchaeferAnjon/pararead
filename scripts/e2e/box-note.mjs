// 框一块问记进配对笔记的图（task-up6cz，0.2.7 用户：画布笔记里那一问下面「图片打不开：我框的」，库里根本没有那张图）走查，全程真点：
//  1. 临时「画布笔记库」（真 git 仓库），论文放在四层深的文件夹里、文件名带空格和括号（像用户那样）；连上库、勾论文所在的文件夹；
//  2. 左栏「画布笔记库」里那个文件夹打开这篇，原文看法点「截图翻译」框一块 → 小条「问 AI」→ 输入框里带着截图，问一句（AI 是本机假的 OpenAI 兼容接口）；
//     答完一秒后笔记里这一问下面有「我框的」图，链接按笔记的位置解出来的文件在库里、是 PNG，和笔记一起提交进库的 Git；
//  3. 对照看法里框的（用户那几处，两边都带）：照界面发的那一问（chat:ask 带 box）问一句 → 「我框的」「我框的 · 译文」两张图都在库里
//     （对照要装 BabelDOC，这一步不点对照，只走主进程同一条路）；
//  4. 写图失败（这一篇的附件文件夹只读）：再框一块问 → 左下角红色提示「截图未能保存到画布笔记库」带「重试」，笔记里这一问没有坏链接；
//     文件夹改回可写，点「重试」→ 图和链接都补上。
// 最后把库里的 PDF、笔记、附件拷到 <数据目录>-cn（画布笔记 e2e/pararead-note.spec.ts 用 PR_VAULT 指它，核对画布笔记里图都画得出来）。
//   node scripts/e2e/box-note.mjs <新的数据目录> [<库的文件夹>]；E2E_PAPER=<PDF> 换论文（E2E_STEM 换库里的文件名，默认原名）
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { basename, posix, resolve } from 'node:path'
import { close, IS_SAMPLE, launch, PAPER, shot, sleep } from './drive.mjs'

const data = resolve(process.argv[2] ?? `${process.cwd()}/tmp/data-box-note`)
const vault = resolve(process.argv[3] ?? `${data}-vault`)
const STEM = process.env.E2E_STEM ?? (IS_SAMPLE ? 'StreamGAT (2018) sample v2' : basename(PAPER).replace(/\.pdf$/i, ''))
const DIR = '项目/study project 2/论文/情绪识别 Emo'
const rel = `${DIR}/${STEM}.pdf`
const noteRel = `${DIR}/${STEM} 笔记.md`
const attachDir = resolve(vault, '附件', STEM)
mkdirSync(resolve(vault, DIR), { recursive: true })
copyFileSync(PAPER, resolve(vault, rel))
const git = (...a) => execFileSync('git', ['-C', vault, ...a], { encoding: 'utf8' })
if (!existsSync(resolve(vault, '.git'))) {
  execFileSync('git', ['init', '-q', vault])
  git('config', 'user.email', 'e2e@example.com')
  git('config', 'user.name', 'e2e')
  git('add', '-A')
  git('commit', '-qm', '开始')
}
// 画布笔记的设置目录（假的）：ParaRead 从这里知道画布笔记开过这个库
const cnUser = `${data}-cn-user`
mkdirSync(cnUser, { recursive: true })
writeFileSync(resolve(cnUser, 'settings.json'), JSON.stringify({ lastVault: vault, knownVaults: [vault] }))

const note = () => (existsSync(resolve(vault, noteRel)) ? readFileSync(resolve(vault, noteRel), 'utf8') : '')
/** 笔记里的图：说明、链接、按笔记的位置解出来的库里路径 */
const imgs = (md = note()) =>
  [...md.matchAll(/^!\[([^\]|]*)(?:\|\d+)?\]\(([^)]+)\)$/gm)].map((m) => ({ cap: m[1], link: m[2], path: posix.normalize(posix.join(posix.dirname(noteRel), decodeURIComponent(m[2]))) }))
const isPng = (p) => existsSync(resolve(vault, p)) && readFileSync(resolve(vault, p)).subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

// 本机假的 OpenAI 兼容接口：不花钱、不要 Key，按字吐一段固定的回答
const ANSWER = '这张表列出了每个模态从一个 trial 里提取的特征，括号里是维数。四个模态加起来是 223 维。'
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

const { app, win } = await launch(data, { CN_USER_DATA: cnUser, DEEPSEEK_API_KEY: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '' })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))
const until = async (f, ms = 20000) => {
  for (let t = 0; t < ms; t += 250) {
    const v = await f()
    if (v) return v
    await sleep(250)
  }
  return null
}
const col = win.locator('.col-right')
const input = col.locator('[data-testid=ai-input] textarea')
const answers = col.locator('[data-testid=pr-answer]')
const asks = () => git('log', '--format=%s').split('\n').filter((l) => /问 AI/.test(l)).length

/** 原文看法里点「截图翻译」框住第 page 页的一块，小条上「问 AI」，问一句，等答完 */
async function boxAsk(page, q, frac = [0.12, 0.12, 0.76, 0.22]) {
  await win.locator(`.page[data-page="${page}"]`).first().scrollIntoViewIfNeeded()
  // 框的那块顶上滚到中栏上面一点
  await ev(([n, f]) => {
    const pg = document.querySelector(`.page[data-page="${n}"]`)
    const q = pg.getBoundingClientRect()
    pg.closest('.pdf-scroller')?.scrollBy(0, q.top + q.height * f[1] - 170)
  }, [page, frac])
  await sleep(800)
  await win.locator('.mid-bar button', { hasText: '截图翻译' }).click()
  const r = await ev(([n, f]) => {
    const q = document.querySelector(`.page[data-page="${n}"]`).getBoundingClientRect()
    return { x: q.x + q.width * f[0], y: Math.max(q.y + q.height * f[1], 130), w: q.width * f[2], h: q.height * f[3] }
  }, [page, frac])
  await win.mouse.move(r.x, r.y)
  await win.mouse.down()
  await win.mouse.move(r.x + r.w, r.y + r.h, { steps: 10 })
  await win.mouse.up()
  await win.locator('.sel-toolbar').waitFor({ timeout: 10000 })
  await win.locator('.sel-toolbar button', { hasText: '问 AI' }).first().click()
  await sleep(500)
  const n0 = await answers.count()
  await input.fill(q)
  await input.press('Enter')
  return until(async () => (await answers.count()) > n0 && (await col.locator('[data-testid=pr-answer-live]').count()) === 0, 30000)
}

try {
  await sleep(1000)
  await ev(([u]) => window.api.setSettings({ onboarded: true, display: 'src', lastMode: 'pdf', provider: 'custom', customBaseUrl: u, textModel: 'deepseek-fake', visionModel: 'deepseek-fake', chatPick: { engine: 'pararead' }, borrowAsked: [], rightW: 400 }), [base])
  await ev(() => window.api.setApiKey('custom', 'fake-key'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))

  // 1. 连上库、勾「项目」，左栏打开这篇
  await ev((v) => window.api.cnConnect(v), vault)
  // 勾的是论文所在的那一层（列库只列勾的文件夹里直接放着的 PDF）
  await ev(([v, d]) => window.api.cnSetFolders(v, [d]), [vault, DIR])
  const paper = await until(async () => (await ev(() => window.api.listPapers())).find((p) => p.cn?.path === rel), 60000)
  ok('库里四层深、带空格和括号的那篇列进文献库', !!paper, paper ? rel : JSON.stringify({ papers: (await ev(() => window.api.listPapers())).map((p) => [p.title, p.cn]), state: await ev(() => window.api.cnState()) }).slice(0, 600))
  if (!paper) throw new Error('没列进来')
  const id = paper.id
  await win.locator(`.cn-nav .nav-item[data-cn-folder="${DIR}"]`).click()
  await win.dblclick(`[data-paper="${id}"]`)
  await win.locator('.mid-bar').waitFor()
  await ev(() => [...document.querySelectorAll('.mid-bar .seg-item')][0]?.click())
  await win.locator('.page[data-page="1"] canvas').first().waitFor({ timeout: 30000 })
  await sleep(1500)

  // 2. 原文看法框一块问
  // E2E_BOX_PAGE、E2E_BOX_FRAC（[左, 上, 宽, 高]，页上的比例）：换论文时框哪一页哪一块（默认第 1 页上面一块）
  const P1 = Number(process.env.E2E_BOX_PAGE ?? 1)
  ok('原文看法框一块问：AI 答了', !!(await boxAsk(P1, '你给我讲一下这个表', process.env.E2E_BOX_FRAC ? JSON.parse(process.env.E2E_BOX_FRAC) : undefined)))
  ok('输入框带着截图问的（问题上有框选的截图）', (await col.locator('img[alt="框选的截图"]').count()) >= 1)
  const md1 = await until(() => (imgs().length && asks() > 0 ? note() : null))
  const i1 = imgs(md1 ?? '')
  ok('答完以后笔记里这一问下面有「我框的」图', i1.length === 1 && i1[0].cap === '我框的' && new RegExp(`^## 第 ${P1} 页 · 你给我讲一下这个表`, 'm').test(md1 ?? ''), JSON.stringify(i1))
  ok('图在库根的「附件/<PDF 名>/」里，链接按笔记的位置解出来就是它，是 PNG', i1.length === 1 && i1[0].path.startsWith(`附件/${STEM}/`) && isPng(i1[0].path), i1[0]?.path)
  ok('链接写成相对笔记的「../../../../附件/…」（空格、括号编码）', i1.length === 1 && i1[0].link.startsWith('../../../../') && !/[ ()]/.test(i1[0].link), i1[0]?.link)
  if (i1.length) await until(() => git('ls-files').includes(i1[0].path), 10000)
  ok('图和笔记一起提交进库的 Git', i1.length === 1 && git('ls-files', '-z').split('\0').includes(i1[0].path), git('log', '--format=%s', '-2').trim().replace(/\n/g, ' | '))
  console.log(await shot(win, 'box-note-1-asked'))

  // 3. 对照看法里框的、两边都带（用户那几处）：主进程同一条路
  // 截图用上一步写进库的那张（修前没写：拍一块窗口当截图）
  const pngBuf = i1.length && isPng(i1[0].path) ? readFileSync(resolve(vault, i1[0].path)) : await win.screenshot({ clip: { x: 320, y: 200, width: 400, height: 160 } })
  const png = `data:image/png;base64,${pngBuf.toString('base64')}`
  await ev(([pid, src]) => window.api.chatAsk(`e2e-${Date.now()}`, pid, { content: '对照里框的这块讲一下', quote: null, crop: src, box: { page: 2, rect: [0.1, 0.3, 0.8, 0.2], side: 'both', src, tr: src }, pick: { engine: 'pararead' } }), [id, png])
  /** 笔记里某一问那一段（到下一个 ## 为止） */
  const sectionOf = (title) => {
    const md = note()
    const at = md.indexOf(`· ${title}`)
    return at < 0 ? '' : md.slice(at).split(/\n## /)[0]
  }
  await until(() => imgs(sectionOf('对照里框的这块讲一下')).length >= 2 || (sectionOf('对照里框的这块讲一下').includes('223 维') && asks() > 1), 20000)
  await sleep(1500)
  const i2 = imgs(sectionOf('对照里框的这块讲一下'))
  ok('对照里框的两边都带：「我框的」「我框的 · 译文」两张都在库里', i2.length === 2 && i2[0].cap === '我框的' && i2[1].cap === '我框的 · 译文' && i2.every((i) => isPng(i.path)) && /\.zh\.png$/.test(i2[1].path), JSON.stringify(i2.map((i) => ({ ...i, 在库里: isPng(i.path) }))))

  // 4. 写图失败：附件文件夹只读 → 红色提示带「重试」，不留坏链接；改回可写、点「重试」→ 补上
  mkdirSync(attachDir, { recursive: true })
  chmodSync(attachDir, 0o555)
  let failed = false
  try {
    await boxAsk(2, '第二页这块呢', [0.1, 0.5, 0.8, 0.2])
    const toast = win.locator('[data-testid=toast]', { hasText: '截图未能保存到画布笔记库' })
    failed = !!(await until(() => toast.count(), 15000))
    ok('写图失败：左下角红色提示「截图未能保存到画布笔记库」，带「重试」', failed && (await toast.getByRole('button', { name: '重试' }).count()) === 1, await toast.first().innerText().catch(() => ''))
    const md3 = note()
    const sec = md3.slice(md3.indexOf('## 第 2 页 · 第二页这块呢'))
    ok('笔记里这一问照写（回答在），没有坏链接', /## 第 2 页 · 第二页这块呢/.test(md3) && sec.includes('223 维') && imgs(sec.split(/\n## /)[0]).length === 0, sec.split('\n').slice(0, 4).join(' ⏎ '))
    console.log(await shot(win, 'box-note-2-failed'))
  } finally {
    chmodSync(attachDir, 0o755)
  }
  if (failed) {
    await win.locator('[data-testid=toast]', { hasText: '截图未能保存到画布笔记库' }).getByRole('button', { name: '重试' }).click()
    ok('点「重试」：提示「已保存到画布笔记」', !!(await until(() => win.locator('[data-testid=toast]', { hasText: '已保存到画布笔记' }).count(), 10000)))
    const md4 = note()
    const sec = md4.slice(md4.indexOf('## 第 2 页 · 第二页这块呢')).split(/\n## /)[0]
    const i4 = imgs(sec)
    ok('重试以后这一问的图和链接都补上', i4.length === 1 && isPng(i4[0].path), JSON.stringify(i4))
  }
  const all = imgs()
  ok('笔记里每张图在库里都有', all.length >= 4 && all.every((i) => isPng(i.path)), all.map((i) => `${i.cap}:${isPng(i.path)}`).join(' '))
  await ev(() => window.api.cnSettled())

  // 给画布笔记那头的 e2e：PDF、笔记、附件原样拷一份（不带 .git）
  const out = `${data}-cn`
  for (const p of [rel, noteRel]) {
    mkdirSync(resolve(out, posix.dirname(p)), { recursive: true })
    copyFileSync(resolve(vault, p), resolve(out, p))
  }
  cpSync(resolve(vault, '附件'), resolve(out, '附件'), { recursive: true })
  console.log(`画布笔记那头：PR_VAULT=${out}`)
} finally {
  server.close()
  await close(app)
}
console.log(`\n${passed} 项通过，${fails.length} 项没过${fails.length ? '：\n- ' + fails.join('\n- ') : ''}`)
process.exit(fails.length ? 1 : 0)
