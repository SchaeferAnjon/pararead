// 画布笔记库里的文件夹挪走、改名以后 ParaRead 跟得上（task-h0ybb，0.2.7 用户：「课程/study project 2」挪到「项目/study project 2」以后，
// main.log 一直是「盯不了笔记所在的文件夹：ENOENT」，打开是空白）。一个临时库（真 git 仓库），全程真点：
//  1. 连上库、勾「课程/study project 2」，打开那篇、划一条 → 配对笔记写在课程/study project 2 里；
//  2. 退出，把文件夹挪到「项目/study project 2」，再打开 ParaRead：勾着的文件夹换成新位置，这篇指到新位置，
//     打开原文看得到 PDF，再划一条写进新位置的笔记，旧位置没被建回来；main.log 没有 ENOENT，记了一行「跟上」；
//  3. 退出，把整个文件夹挪出库：设置 › 画布笔记 列出「找不到的文件夹」；打开那篇，正文写「找不到 PDF：…」加「重新选择…」，
//     还弹一条带「重新选择…」的提示；点「重新选择…」选挪出去的那份（测试模式下打开面板换成直接回这个文件）→ PDF 打开了；
//     设置里点「移除」→ 找不到的文件夹没了。
// 用法（先 pnpm run build）：node scripts/e2e/vault-move.mjs <新的数据目录>
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { close, launch, PAPER, shot, sleep } from './drive.mjs'

const data = resolve(process.argv[2] ?? `${process.cwd()}/tmp/data-vault-move`)
const vault = `${data}-vault`
const outside = `${data}-outside`
const OLD = '课程/study project 2'
const NEW = '项目/study project 2'
const name = basename(PAPER)
const noteName = name.replace(/\.pdf$/i, ' 笔记.md')
mkdirSync(resolve(vault, OLD), { recursive: true })
mkdirSync(resolve(vault, '课程/线代'), { recursive: true })
copyFileSync(PAPER, resolve(vault, OLD, name))
const git = (...a) => execFileSync('git', ['-C', vault, ...a], { encoding: 'utf8' })
execFileSync('git', ['init', '-q', vault])
git('config', 'user.email', 'e2e@example.com')
git('config', 'user.name', 'e2e')
git('add', '-A')
git('commit', '-qm', '开始')
const cnUser = `${data}-cn-user`
mkdirSync(cnUser, { recursive: true })
writeFileSync(resolve(cnUser, 'settings.json'), JSON.stringify({ lastVault: vault, knownVaults: [vault] }))

const fails = []
const ok = (n, pass, info = '') => (console.log(pass ? '通过' : '没过', n, info), pass || fails.push(n))
const log = () => (existsSync(`${data}/main.log`) ? readFileSync(`${data}/main.log`, 'utf8') : '')
const until = async (f, ms = 15000) => {
  for (let t = 0; t < ms; t += 250) {
    const v = await f().catch(() => null)
    if (v) return v
    await sleep(250)
  }
  return null
}
let app, win
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const start = async () => {
  ;({ app, win } = await launch(data, { CN_USER_DATA: cnUser }))
  await sleep(800)
  await win.emulateMedia({ colorScheme: 'dark' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900))
}
const mark = (id, n) => ev(([x, n]) => window.api.annSave({ id: `m${n}`, paperId: x, mode: 'pdf', color: 'yellow', kind: 'key', style: 'highlight', label: null, text: `moved folder highlight ${n}`, note: '', page: 1, rects: [[0.1, 0.1 + n * 0.05, 0.3, 0.02]], blockId: null, blockHash: null, start: null, end: null, section: '', createdAt: n, updatedAt: n }), [id, n])
async function openPaper(folder, id) {
  await win.locator(`.cn-nav .nav-item[data-cn-folder="${folder}"]`).click()
  await win.locator(`[data-paper="${id}"]`).dblclick()
  await win.locator('.mid-bar .mode-seg .seg-item', { hasText: '原文' }).click()
}
async function openSettings() {
  await ev(() => window.api.openSettings('cn'))
  const s = await until(async () => app.windows().find((p) => p.url().includes('#settings')))
  await s.waitForLoadState('domcontentloaded')
  await s.emulateMedia({ colorScheme: 'dark' })
  await s.locator('.nav-item', { hasText: '画布笔记' }).click()
  return s
}

try {
  // 1. 连上库、勾旧文件夹、划一条
  await start()
  await ev(() => window.api.setSettings({ onboarded: true }))
  await ev((v) => window.api.cnConnect(v), vault)
  await ev(([v, f]) => window.api.cnSetFolders(v, [f]), [vault, OLD])
  const id = await until(async () => (await ev(() => window.api.listPapers())).find((p) => p.cn?.path === `${OLD}/${name}`)?.id)
  ok('勾上旧文件夹：这篇列进文献库', !!id)
  await openPaper(OLD, id)
  await win.locator('.page[data-page]').first().waitFor({ timeout: 20000 })
  await mark(id, 1)
  ok('划一条：写进旧位置的配对笔记', !!(await until(async () => existsSync(resolve(vault, OLD, noteName)) && readFileSync(resolve(vault, OLD, noteName), 'utf8').includes('moved folder highlight 1'))))
  await close(app)

  // 2. 在「画布笔记」里把文件夹挪走（这里直接挪），再打开
  mkdirSync(resolve(vault, '项目'), { recursive: true })
  renameSync(resolve(vault, OLD), resolve(vault, NEW))
  const logAt = log().length
  await start()
  const st = await until(async () => {
    const s = await ev(() => window.api.cnState())
    return s.vaults[0].folders.includes(NEW) ? s : null
  })
  ok('勾着的文件夹换成了新位置，没有找不到的', !!st && JSON.stringify(st.vaults[0].folders) === JSON.stringify([NEW]) && st.vaults[0].missingFolders.length === 0, JSON.stringify(st?.vaults[0]))
  const p = await ev((x) => window.api.getPaper(x), id)
  ok('这篇指到新位置', p.cn?.path === `${NEW}/${name}` && !p.cn.missing, JSON.stringify(p.cn))
  await openPaper(NEW, id)
  ok('打开原文：PDF 出来了', !!(await until(() => win.locator('.page[data-page]').count(), 20000)) && (await win.locator('[data-testid=lost-pdf]').count()) === 0)
  await mark(id, 2)
  const noteNew = resolve(vault, NEW, noteName)
  ok('再划一条：写进新位置的笔记（两条都在），旧位置没被建回来', !!(await until(async () => readFileSync(noteNew, 'utf8').includes('moved folder highlight 2'))) && readFileSync(noteNew, 'utf8').includes('moved folder highlight 1') && !existsSync(resolve(vault, OLD)))
  const after = log().slice(logAt)
  ok('main.log：记了跟上，没有 ENOENT', /跟上：课程\/study project 2\//.test(after) && !/ENOENT/.test(after), after.split('\n').filter((l) => /跟上|ENOENT/.test(l)).join(' | '))
  console.log(await shot(win, 'vault-move-followed'))
  await close(app)

  // 3. 整个文件夹挪出库：提示重新选
  mkdirSync(outside, { recursive: true })
  renameSync(resolve(vault, NEW), resolve(outside, 'study project 2'))
  const moved = resolve(outside, 'study project 2', name)
  await start()
  const set = await openSettings()
  await set.locator('[data-testid=cn-lost-folders]').waitFor({ timeout: 10000 })
  ok('设置 › 画布笔记：列出找不到的文件夹', (await set.locator('[data-testid=cn-lost-folders] .cn-hidden-row').innerText()).includes(NEW))
  console.log(await shot(set, 'vault-move-settings-lost'))
  await win.locator(`.cn-nav .nav-item[data-cn-folder="${NEW}"]`).click()
  await win.locator(`[data-paper="${id}"]`).dblclick()
  await win.locator('.mid-bar .mode-seg .seg-item', { hasText: '原文' }).click()
  await win.locator('[data-testid=lost-pdf]').waitFor({ timeout: 15000 })
  ok('打开那篇：正文写「找不到 PDF：<原来的路径>」和「重新选择…」', (await win.locator('[data-testid=lost-pdf]').innerText()).includes(`找不到 PDF：${NEW}/${name}`) && (await win.locator('[data-testid=lost-pdf] .btn', { hasText: '重新选择…' }).count()) === 1)
  ok('还弹了一条带「重新选择…」的提示', (await win.locator('.toast, [role=status]').filter({ hasText: '找不到 PDF' }).count()) >= 1)
  console.log(await shot(win, 'vault-move-lost'))
  // 测试模式下打开面板不真弹：换成直接回挪出去的那份
  await app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), moved)
  await win.locator('[data-testid=lost-pdf] .btn', { hasText: '重新选择…' }).click()
  ok('选好那份：PDF 打开了，不再是库里的一篇（拷进 ParaRead 自己存）', !!(await until(() => win.locator('.page[data-page]').count(), 20000)) && (await win.locator('[data-testid=lost-pdf]').count()) === 0 && !(await ev((x) => window.api.getPaper(x), id)).cn)
  console.log(await shot(win, 'vault-move-relinked'))
  await set.locator('[data-testid=cn-lost-folders] .btn', { hasText: '移除' }).click()
  ok('设置里点「移除」：找不到的文件夹没了', !!(await until(async () => (await set.locator('[data-testid=cn-lost-folders]').count()) === 0)))
} catch (e) {
  fails.push(String(e?.stack ?? e))
  console.log('出错', e)
} finally {
  if (app) await close(app).catch(() => {})
}
if (fails.length) {
  console.log(`没过 ${fails.length} 项：\n${fails.join('\n')}`)
  process.exit(1)
}
console.log('全过')
