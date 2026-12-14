// 翻译时按句编号（task-tbr46）真走一遍：真 BabelDOC，翻译服务是测试模式里的假的（src/main/trFake.ts，每个英文词换一个汉字、
// 每句开头写「第 k 句」，不花钱）。三条路：
// 1. 模型保留编号：译页上没有编号；pairs.json 里多句的段都带编号记下的对应；在原页真拖选第 2 段第 2 句里的一个词组、点「重点」，
//    右边铺底色的正是「第 2 句」那一整句；
// 2. 模型丢了编号（点「重新翻译这页」）：译页上没有编号；这一页的段不带对应，照按句长对齐，铺底色的要么还是第 2 句、要么不铺只画竖线，不铺错；
// 3. 编号写成【k】印进译文：转发站不加编号再翻一次，译页上没有【k】，段不带对应。
// BabelDOC 自己的译文缓存一律不用（--ignore-cache），免得假译文写进装好的组件里。
// BABELDOC_DIR=<装好的组件> node scripts/e2e/sent-no.mjs <数据目录>
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { close, launch, SHOTS, skip, sleep } from './drive.mjs'
import { SAMPLE_A } from './sample/index.mjs'

const dir = process.argv[2]
if (!dir) throw new Error('给一个新的数据目录')
const BABEL = process.env.BABELDOC_DIR
if (!BABEL || !existsSync(join(BABEL, 'installed.json'))) skip('没给装好的 BabelDOC（BABELDOC_DIR）')
const { app, win } = await launch(dir, { PARAREAD_BABELDOC_DIR: BABEL })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))
const fake = (v) => app.evaluate((_e, v) => (globalThis.paraReadTrFake = v), v)
const st = (id) => ev((id) => window.api.layoutTrState(id, 0), id)

// 原页上划的一处：引言第 2 段的第 2 句（样本 A，sample/text.mjs）
const PHRASE = 'memory wall of small microcontrollers'
const PAGES = [1, 2, 3]

const trText = () => ev((pages) => pages.map((n) => document.querySelector(`.page[data-page="${n}"][data-side="tr"] .textLayer`)?.textContent ?? '').join('\n'), PAGES)
const trReady = (n) => ev((n) => { const p = document.querySelector(`.page[data-page="${n}"][data-side="tr"]`); return !!p && !p.classList.contains('pending') && !!p.querySelector('canvas')?.width && (p.querySelector('.textLayer')?.textContent ?? '').length > 5 }, n)
/** 一段字在原页文字层里的头尾坐标（不看空白和连字符） */
const ends = (text) =>
  ev((text) => {
    const layer = document.querySelector('.page[data-page="1"][data-side="src"] .textLayer')
    const nodes = []
    const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
    for (let n; (n = w.nextNode()); ) nodes.push(n)
    let flat = ''
    const map = []
    for (const t of nodes) for (let i = 0; i < t.data.length; i++) if (!/[\s\-‐]/.test(t.data[i])) (flat += t.data[i]), map.push([t, i])
    const k = flat.indexOf(text.replace(/[\s\-‐]/g, ''))
    if (k < 0) return null
    const box = (j) => {
      const r = document.createRange()
      r.setStart(map[j][0], map[j][1])
      r.setEnd(map[j][0], map[j][1] + 1)
      return r.getBoundingClientRect()
    }
    const a = box(k)
    const b = box(k + text.replace(/[\s\-‐]/g, '').length - 1)
    return { x0: a.left + 1, y0: a.top + a.height / 2, x1: b.right - 1, y1: b.top + b.height / 2 }
  }, text)
/** 右页上这处划线铺了底色的字（字的中心落在底色里的） */
const underSent = (annId) =>
  ev((id) => {
    const page = document.querySelector('.page[data-page="1"][data-side="tr"]')
    const boxes = [...page.querySelectorAll('.tr-sent')].filter((e) => e.dataset.anns.split(' ').includes(id)).map((e) => e.getBoundingClientRect())
    if (!boxes.length) return null
    let out = ''
    const w = document.createTreeWalker(page.querySelector('.textLayer'), NodeFilter.SHOW_TEXT)
    for (let n; (n = w.nextNode()); )
      for (let i = 0; i < n.data.length; i++) {
        const r = document.createRange()
        r.setStart(n, i)
        r.setEnd(n, i + 1)
        const b = r.getBoundingClientRect()
        const x = b.left + b.width / 2
        const y = b.top + b.height / 2
        if (b.width && boxes.some((q) => x >= q.left && x <= q.right && y >= q.top && y <= q.bottom)) out += n.data[i]
      }
    return out
  }, annId)
const pairsFile = (id) => {
  const d = join(dir, 'layout-tr', id)
  return join(d, readdirSync(d)[0], 'pairs.json')
}
const pairs = (id) => JSON.parse(readFileSync(pairsFile(id), 'utf8'))
/** 等这一页翻好（重翻时先等它从缓存里拿掉） */
const waitPage = async (id, n, since = 0) => {
  for (let i = 0; i < 900; i++) {
    const s = await st(id)
    if (!s.busy.length && s.pages[n] && (!since || (await app.evaluate(() => globalThis.paraReadLt.proxy.records.length)) > since)) break
    await sleep(1000)
  }
  for (let i = 0; i < 40 && !(await trReady(n)); i++) await sleep(500)
  await sleep(1500)
}
const proxyStats = () => app.evaluate(() => ({ ...globalThis.paraReadLt.proxy.sentNo, calls: globalThis.paraReadLt.proxy.records.length }))
const RESIDUE = /[⟦⟧]|【\s*\d+\s*】|\[\[\s*\d+\s*\]\]/

try {
  await sleep(1000)
  await ev(() => window.api.setSettings({ onboarded: true, trService: 'claude-code', trOnOpen: false, openView: 'dual', dualLayout: 'side', rightCollapsed: true, leftCollapsed: true, theme: 'light' }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  await fake('zh')
  const [{ paper }] = await ev((p) => window.api.importPdfs([p]), SAMPLE_A)
  const id = paper.id
  // 不用 BabelDOC 自己的译文缓存（假译文不写进装好的组件里，以前存过的真译文也不拿出来用）
  await app.evaluate((_e, [id, pages]) => pages.forEach((p) => globalThis.paraReadLt.fresh.add(`${id}:${p}`)), [id, PAGES])
  await win.dblclick(`[data-paper="${id}"]`)
  await sleep(2500)
  await win.locator('[data-testid="tr-first"] button', { hasText: '翻成对照' }).click()
  await waitPage(id, 1)
  for (const n of PAGES) await waitPage(id, n)

  // ---- 1. 模型保留编号 ----
  let s = await proxyStats()
  ok('保留编号：转发站给多句的段加了编号，读回来都对上了', s.paras > 5 && s.ok === s.paras && s.lost === 0 && s.leak === 0, JSON.stringify(s))
  ok('保留编号：译页上没有编号', !RESIDUE.test(await trText()), (await trText()).match(RESIDUE)?.[0] ?? '')
  let ps = pairs(id)
  const multi = (p) => /[a-z]{2}[.?!]\s+[A-Z]/.test(p.en)
  ok('保留编号：多句的段都带编号记下的对应', ps.filter(multi).length > 3 && ps.filter(multi).every((p) => p.g?.length > 1), `${ps.filter((p) => p.g).length} / ${ps.length} 段带对应`)
  // 真拖选、点工具条的「重点」
  const e = await ends(PHRASE)
  await win.mouse.move(e.x0, e.y0)
  await win.mouse.down()
  await win.mouse.move(e.x1, e.y1, { steps: 10 })
  await win.mouse.up()
  await win.waitForSelector('.sel-toolbar', { timeout: 5000 })
  await win.locator('.sel-toolbar .tb-kind[data-kind="key"]').click()
  await sleep(600)
  await win.keyboard.press('Escape')
  const ann = (await ev((id) => window.api.annList(id), id)).find((a) => a.text.replace(/\s/g, '').includes(PHRASE.replace(/\s/g, '')))
  ok('划上了', !!ann, ann?.text)
  await sleep(1500)
  let under = await underSent(ann?.id)
  ok('保留编号：右边铺底色的正是第 2 句那一整句', !!under && under.includes('第2句') && !/第[13]句/.test(under), under ?? '没有底色')
  await win.screenshot({ path: `${SHOTS}/sent-no-保留编号.png` })

  // ---- 2. 模型丢了编号：重新翻译这页 ----
  await fake('zh-drop')
  let since = (await proxyStats()).calls
  await win.locator('[data-testid="tr-progress"]').click()
  await win.locator('.pop.menu .menu-item', { hasText: '重新翻译这页（第 1 页）' }).click()
  await sleep(1000)
  await waitPage(id, 1, since)
  s = await proxyStats()
  ok('丢编号：读回来一段都没对上（一句的段除外），没有重翻', s.lost > 3 && s.leak === 0, JSON.stringify(s))
  ok('丢编号：译页上没有编号', !RESIDUE.test(await trText()))
  ps = pairs(id).filter((p) => p.p === 1)
  ok('丢编号：第 1 页多句的段不带对应（照按句长对齐）', ps.filter(multi).length > 0 && ps.filter(multi).every((p) => !p.g), `${ps.filter((p) => p.g).length} / ${ps.length} 段带对应`)
  under = await underSent(ann.id)
  const bars = await ev((id) => [...document.querySelectorAll('.page[data-page="1"][data-side="tr"] .pdf-across')].filter((e) => e.dataset.anns.split(' ').includes(id)).length, ann.id)
  ok('丢编号：退回按句长对齐，铺底色的还是第 2 句或者只画竖线，不铺错', under === null ? bars > 0 : under.includes('第2句') && !/第[13]句/.test(under), under ?? `只画竖线 ${bars} 道`)
  await win.screenshot({ path: `${SHOTS}/sent-no-丢编号.png` })

  // ---- 3. 编号写成【k】印进译文：不加编号再翻 ----
  await fake('zh-leak')
  since = (await proxyStats()).calls
  await win.locator('[data-testid="tr-progress"]').click()
  await win.locator('.pop.menu .menu-item', { hasText: '重新翻译这页（第 1 页）' }).click()
  await sleep(1000)
  await waitPage(id, 1, since)
  s = await proxyStats()
  ok('编号变样：转发站看出来，不加编号重翻', s.leak > 0, JSON.stringify(s))
  ok('编号变样：译页上没有【k】', !RESIDUE.test(await trText()), (await trText()).match(RESIDUE)?.[0] ?? '')
  ps = pairs(id).filter((p) => p.p === 1)
  ok('编号变样：第 1 页多句的段不带对应', ps.filter(multi).every((p) => !p.g))
} finally {
  await close(app)
}
console.log(`\n${passed} 项通过，${fails.length} 项没过${fails.length ? '：\n- ' + fails.join('\n- ') : ''}`)
process.exit(fails.length ? 1 : 0)
