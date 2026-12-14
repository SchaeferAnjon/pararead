// 划线笔记搬进库（2026-12-14 task-8nwdq，用户定方案 B「每页另起一段划线笔记」、搬的时候去掉开头漏进来的「<answer>」，迁移由新版在打开那篇时自己做）真走一遍：
//  1. 旧版的样子：一个临时「画布笔记库」（真 git 仓库），连上、勾论文那一层；四道划线写进配对笔记（「划的线」那几行），
//     笔记只在 ParaRead 的数据库里（关掉软件后直接写进 SQLite，和旧版存的一样）：一条开头带「<answer>」的长 Markdown、一条普通的、
//     一条画布笔记那边已经在库里写过（库里的字和数据库里的不一样）、一条没有笔记；
//  2. 新版打开这篇：库里只多一个提交「ParaRead：把划线笔记搬进配对笔记 · …（2 条）」，只改配对笔记、只加行；第 1、2 页各多一段「划线笔记」，
//     开头的「<answer>」去掉了，库里已有的那条不覆盖、没有笔记的不写；数据库原样（带「<answer>」那条还是原字），库里已有的那条以库为准；
//     原文看法停在那道线上出整条笔记的卡，不露「<answer>」；
//  3. 关掉软件，在库里 git revert 那一个提交：配对笔记一个字节不差回到搬以前；再打开：不再搬（没有新提交），数据库里的笔记都还在，悬停卡照旧出。
// 搬的那个提交的 diff 存到 <截图目录>/hl-notes-move.diff（交付页贴这一份）。
//   node scripts/e2e/hl-notes-move.mjs <新的数据目录> [<库的文件夹>]
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { close, IS_SAMPLE, launch, PAPER, ROOT, SHOTS, shot, skip, sleep } from './drive.mjs'

if (!IS_SAMPLE) skip('这个脚本按样本论文 A 第 1、2 页的字划线（没给 E2E_PAPER 时用）')
const data = resolve(process.argv[2] ?? `${ROOT}/tmp/data-hl-notes-move`)
const vault = resolve(process.argv[3] ?? `${data}-vault`)
const DIR = '论文'
const STEM = basename(PAPER, '.pdf')
const rel = `${DIR}/${STEM}.pdf`
const noteRel = `${DIR}/${STEM} 笔记.md`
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
const commits = () => Number(git('rev-list', '--count', 'HEAD').trim())

/** 关着软件时直接读写 ParaRead 的数据库（用 Electron 自带的 Node：better-sqlite3 是照 Electron 编的） */
const sql = (code) =>
  execFileSync(`${ROOT}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`, ['-e', `const db = new (require('better-sqlite3'))(${JSON.stringify(resolve(data, 'library.sqlite'))}); ${code}; db.close()`], {
    cwd: ROOT,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8'
  })

// 存下的旧笔记（自造的字）：开头漏了「<answer>」，加粗、列表、公式
const OLD = `<answer>在这段里，**memory wall** 指小微控制器的内存上限（引用 [3]）。

- 手环芯片只有 64 KB 工作内存
- 还要装操作系统和无线协议栈

估算：$M = 64\\,\\text{KB}$</answer>`
const OLD_CLEAN = OLD.replace(/^<answer>/, '').replace(/<\/answer>$/, '')
const PLAIN = '每个通道一份指数滑动摘要，内存不随历史变长。'
const IN_DB = 'ParaRead 里的旧字'
const IN_VAULT = '画布笔记里写的'
const ANNS = [
  { id: 'mv-1', text: 'memory wall', page: 1, kind: 'key', color: 'yellow', note: OLD },
  { id: 'mv-2', text: 'exponential moving summary', page: 2, kind: 'cite', color: 'green', note: PLAIN },
  { id: 'mv-3', text: 'radio stack', page: 1, kind: 'def', color: 'blue', note: IN_DB },
  { id: 'mv-4', text: 'Graph neural networks', page: 1, kind: 'key', color: 'yellow', note: '' }
]

const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))
const until = async (f, ms = 20000) => {
  for (let t = 0; t < ms; t += 250) {
    const v = await f().catch(() => null)
    if (v) return v
    await sleep(250)
  }
  return null
}

/** 起软件、连上库、等这篇列进文献库；返回论文的 id */
async function start(theme = process.env.E2E_THEME ?? 'light') {
  const run = await launch(data, { CN_USER_DATA: cnUser, DEEPSEEK_API_KEY: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '' })
  const ev = (fn, ...a) => run.win.evaluate(fn, ...a)
  await sleep(800)
  await ev((th) => window.api.setSettings({ onboarded: true, theme: th, display: 'src', lastMode: 'pdf', rightCollapsed: true, leftCollapsed: false }), theme)
  if (theme === 'dark') await run.win.emulateMedia({ colorScheme: 'dark' })
  await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  await ev((v) => window.api.cnConnect(v), vault)
  await ev(([v, d]) => window.api.cnSetFolders(v, [d]), [vault, DIR])
  const paper = await until(async () => (await ev(() => window.api.listPapers())).find((p) => p.cn?.path === rel), 60000)
  if (!paper) throw new Error('库里那篇没列进文献库')
  return { ...run, ev, id: paper.id }
}

/** 左栏库里那一层打开这篇，原文看法，等第 1 页画好 */
async function openPaper({ win, ev, id }) {
  await win.locator(`.cn-nav .nav-item[data-cn-folder="${DIR}"]`).click()
  await win.dblclick(`[data-paper="${id}"]`)
  await win.locator('.mid-bar').waitFor()
  await ev(() => [...document.querySelectorAll('.mid-bar .seg-item')][0]?.click())
  await win.locator('.page[data-page="1"] canvas').first().waitFor({ timeout: 30000 })
  await sleep(1500)
}

/** 原文看法里停在这一道线上，等笔记卡；返回卡里的字和排版 */
async function hover({ win, ev }, annId) {
  await win.mouse.move(8, 400)
  await sleep(400)
  const sel = `.page[data-side="src"] .pdf-hl.noted[data-ann="${annId}"]`
  const seen = await until(() => ev((s) => !!document.querySelector(s), sel), 15000)
  if (!seen) return null
  await ev((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), sel)
  await sleep(500)
  const p = await ev((s) => {
    const r = document.querySelector(s).getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }, sel)
  await win.mouse.move(p.x - 30, p.y - 30)
  await win.mouse.move(p.x, p.y, { steps: 5 })
  const got = await until(() => ev(() => document.querySelector('[data-testid="note-card"]')?.innerText ?? null), 4000)
  const strong = await ev(() => !!document.querySelector('[data-testid="note-card"] .nc-body strong'))
  return got && { text: got, strong }
}

let app = null
try {
  // ---- 1. 旧版的样子 ----
  let s = await start()
  app = s.app
  const now = Date.now()
  for (const a of ANNS)
    await s.ev((x) => window.api.annSave(x), { id: a.id, paperId: s.id, mode: 'pdf', color: a.color, kind: a.kind, text: a.text, note: '', page: a.page, rects: null, blockId: null, blockHash: null, start: null, end: null, section: '', createdAt: now, updatedAt: now })
  await s.ev(() => window.api.cnSettled())
  const hls = Object.fromEntries((await s.ev((x) => window.api.annList(x), s.id)).map((a) => [a.id, a.hl]))
  ok('四道线都写进了配对笔记（「划的线」那几行）', ANNS.every((a) => hls[a.id] && note().includes(`<!-- cn:hl=${hls[a.id]} `)), JSON.stringify(hls))
  ok('这时库里还没有「划线笔记」', !note().includes('划线笔记'))
  await close(app)
  app = null
  // 笔记只在数据库里（旧版存的样子）
  sql(ANNS.map((a) => `db.prepare('UPDATE annotations SET note = ? WHERE id = ?').run(${JSON.stringify(a.note)}, ${JSON.stringify(a.id)})`).join('; '))
  // 画布笔记那边给第 3 道线写过笔记（库里的字和数据库里的不一样）
  // （放在第 1 页「划的线」那段后面，和画布笔记写的位置一样）
  writeFileSync(resolve(vault, noteRel), note().replace('\n## 第 2 页 · 划的线\n', `\n## 第 1 页 · 划线笔记\n- ==radio stack== <!-- cn:hl-note=${hls['mv-3']} -->\n  ${IN_VAULT}\n\n## 第 2 页 · 划的线\n`))
  git('add', '-A')
  git('commit', '-qm', `笔记：${STEM} 改划线笔记`)
  const before = note()
  const head0 = git('rev-parse', 'HEAD').trim()
  const n0 = commits()

  // ---- 2. 新版打开这篇：搬一次 ----
  s = await start()
  app = s.app
  ok('打开以前不搬（列进文献库时不碰笔记）', commits() === n0 && note() === before)
  await openPaper(s)
  const moved = await until(async () => commits() === n0 + 1, 15000)
  await s.ev(() => window.api.cnSettled())
  await sleep(1500)
  ok('打开这篇以后库里只多一个提交', !!moved && commits() === n0 + 1, `${n0} → ${commits()}`)
  const subject = git('log', '-1', '--format=%s').trim()
  ok('提交说明写清搬了几条', subject === `ParaRead：把划线笔记搬进配对笔记 · ${STEM}（2 条）`, subject)
  ok('只改了配对笔记', git('show', '--name-only', '--format=', 'HEAD').trim() === noteRel)
  const [add, del] = git('show', '--numstat', '--format=', 'HEAD').trim().split(/\s+/).map(Number)
  ok('只加行、不删不改别的行', add > 0 && del === 0, `+${add} -${del}`)
  const md = note()
  const body = (id) => {
    const m = new RegExp(`^- ==[^\\n]*== <!-- cn:hl-note=${id} -->\\n((?:  .*\\n|\\n)*)`, 'm').exec(md)
    return m ? m[1].replace(/\n+$/, '').split('\n').map((l) => l.slice(2)).join('\n') : null
  }
  ok('第 1 页多一段「划线笔记」，带「<answer>」那条去掉了标签、排版原样', md.includes(`## 第 1 页 · 划线笔记\n`) && body(hls['mv-1']) === OLD_CLEAN && !md.includes('<answer>') && !md.includes('</answer>'), JSON.stringify(body(hls['mv-1'])))
  ok('第 2 页另起一段「划线笔记」', md.includes(`## 第 2 页 · 划线笔记\n- ==exponential moving summary== <!-- cn:hl-note=${hls['mv-2']} -->\n  ${PLAIN}\n`))
  ok('「划线笔记」那一段紧跟在这一页「划的线」后面', md.indexOf('## 第 2 页 · 划线笔记') > md.indexOf('## 第 2 页 · 划的线') && md.indexOf('## 第 1 页 · 划线笔记') > md.indexOf('## 第 1 页 · 划的线') && md.indexOf('## 第 1 页 · 划线笔记') < md.indexOf('## 第 2 页 · 划的线'))
  ok('库里已有的那条不覆盖（还是画布笔记里写的，只有一条）', body(hls['mv-3']) === IN_VAULT && md.split(`cn:hl-note=${hls['mv-3']} `).length === 2)
  ok('没有笔记的那道线不写', !md.includes(`cn:hl-note=${hls['mv-4']} `))
  writeFileSync(`${SHOTS}/hl-notes-move.diff`, git('show', '--format=commit %h%nAuthor: %an%n%n    %s%n', 'HEAD'))
  const anns = Object.fromEntries((await s.ev((x) => window.api.annList(x), s.id)).map((a) => [a.id, a.note]))
  ok('数据库原样：带「<answer>」那条还是原字', anns['mv-1'] === OLD, JSON.stringify(anns['mv-1']).slice(0, 60))
  ok('数据库原样：普通那条没动', anns['mv-2'] === PLAIN)
  ok('库里已有的那条以库为准（数据库跟上画布笔记写的）', anns['mv-3'] === IN_VAULT, anns['mv-3'])
  const c1 = await hover(s, 'mv-1')
  ok('原文看法停在那道线上出整条笔记，不露「<answer>」、加粗排好', !!c1 && c1.text.includes('memory wall 指小微控制器的内存上限') && !c1.text.includes('<answer>') && c1.strong, c1?.text.slice(0, 80))
  console.log(await shot(s.win, 'hl-notes-move-after'))
  const c3 = await hover(s, 'mv-3')
  ok('库里已有的那条：卡里是画布笔记里写的', !!c3 && c3.text.includes(IN_VAULT) && !c3.text.includes(IN_DB), c3?.text.slice(0, 60))
  await close(app)
  app = null

  // ---- 3. 撤回那一个提交 ----
  git('revert', '--no-edit', 'HEAD')
  ok('git revert 以后配对笔记一个字节不差回到搬以前', note() === before)
  ok('撤回以后库里的历史：搬的那个提交还在，后面多一个撤回', git('rev-parse', 'HEAD~2').trim() === head0)
  const n1 = commits()
  s = await start()
  app = s.app
  await openPaper(s)
  await s.ev(() => window.api.cnSettled())
  await sleep(2500)
  ok('再打开不再搬（没有新提交，笔记不变）', commits() === n1 && note() === before, `${n1} → ${commits()}`)
  const anns2 = Object.fromEntries((await s.ev((x) => window.api.annList(x), s.id)).map((a) => [a.id, a.note]))
  ok('数据库里的笔记都还在', anns2['mv-1'] === OLD && anns2['mv-2'] === PLAIN && anns2['mv-3'] === IN_VAULT, JSON.stringify(anns2).slice(0, 120))
  const c4 = await hover(s, 'mv-1')
  ok('撤回以后悬停卡照旧出（数据库里的字，去了标签显示）', !!c4 && c4.text.includes('memory wall 指小微控制器的内存上限') && !c4.text.includes('<answer>'), c4?.text.slice(0, 60))
  console.log(await shot(s.win, 'hl-notes-move-reverted'))
} catch (e) {
  fails.push(String(e?.stack ?? e))
  console.log('出错', e)
} finally {
  if (app) await close(app).catch(() => {})
}
console.log(`\n${passed} 项通过，${fails.length} 项没过`)
if (fails.length) {
  console.log(fails.join('\n'))
  process.exit(1)
}
