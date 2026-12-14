// 原页文字层和画面对齐（2026-12-13：对照里划线的黄底比字往右偏两三个字母）：三篇排版不同的论文（双栏 Times、单栏 Times、讲义），
// 在原文看法里真拖选、点「重点」划几处，划线的底色左右两边和 PyMuPDF 量的字框比，差 1 像素以内；放大两档再量一次文字层。
// 正确答案在 scripts/e2e/sample/text-align.json（PyMuPDF 量的，和 pdf.js 无关）。改前（文字层用后备字体整行拉伸）这里挂。
// 框一块取字：字的中心在框里才算（和画布笔记同一套 @cn/pdf-view textInBox，2026-12-13 定），框线压着半个字时不取。
// node scripts/e2e/text-align.mjs <数据目录>
import { readFileSync } from 'node:fs'
import { close, launch, ROOT, sleep } from './drive.mjs'

const dir = process.argv[2] ?? `${ROOT}/tmp/data-text-align`
const truth = JSON.parse(readFileSync(new URL('./sample/text-align.json', import.meta.url), 'utf8')).papers
const PAPERS = {
  'paper-a.pdf': `${ROOT}/scripts/e2e/sample/paper-a.pdf`,
  'paper-b.pdf': `${ROOT}/scripts/e2e/sample/paper-b.pdf`,
  'formula.pdf': `${ROOT}/../apple/CanvasCore/Tests/CanvasCoreTests/Fixtures/formula.pdf`
}
const { app, win } = await launch(dir, {}, { mineru: null })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))

// 一段字在第 1 页文字层里的头尾（拖选用）和它的范围在页上的左右（页内像素）
const ends = (text) =>
  ev((text) => {
    const page = document.querySelector('.page[data-page="1"][data-side="src"]')
    const layer = page.querySelector('.textLayer')
    const nodes = []
    const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
    for (let n; (n = w.nextNode()); ) nodes.push(n)
    let flat = ''
    const map = []
    for (const t of nodes) for (let i = 0; i < t.data.length; i++) if (!/\s/.test(t.data[i])) (flat += t.data[i]), map.push([t, i])
    const k = flat.indexOf(text.replace(/\s/g, ''))
    if (k < 0) return null
    // 拖选前滚到看得见
    const sc = document.querySelector('.pdf-scroller')
    const at = map[k][0].parentElement.getBoundingClientRect()
    const box = sc.getBoundingClientRect()
    if (at.top < box.top + 40 || at.bottom > box.bottom - 40) sc.scrollTop += at.top - (box.top + box.height / 2)
    const one = (j) => {
      const r = document.createRange()
      r.setStart(map[j][0], map[j][1])
      r.setEnd(map[j][0], map[j][1] + 1)
      return r.getBoundingClientRect()
    }
    const a = one(k)
    const b = one(k + text.replace(/\s/g, '').length - 1)
    const pr = page.getBoundingClientRect()
    return { x0: a.left + 1, y0: a.top + a.height / 2, x1: b.right - 1, y1: b.top + b.height / 2, left: a.left - pr.left, right: b.right - pr.left, w: pr.width }
  }, text)

try {
  await sleep(800)
  await ev(() => window.api.setSettings({ onboarded: true, openView: 'pdf', trOnOpen: false, leftCollapsed: true, rightCollapsed: true }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  for (const [name, file] of Object.entries(PAPERS)) {
    const [{ paper }] = await ev((p) => window.api.importPdfs([p]), file)
    await win.dblclick(`[data-paper="${paper.id}"]`)
    for (let i = 0; i < 40 && !(await ev(() => (document.querySelector('.page[data-page="1"][data-side="src"] .textLayer')?.textContent ?? '').length > 50)); i++) await sleep(300)
    await sleep(800)
    // 真拖选、点「重点」，量存下来的划线矩形
    for (const want of truth[name]) {
      const e = await ends(want.text)
      if (!e) {
        ok(`${name}「${want.text}」在文字层里找得到`, false)
        continue
      }
      await win.mouse.move(e.x0, e.y0)
      await win.mouse.down()
      await win.mouse.move(e.x1, e.y1, { steps: 8 })
      await win.mouse.up()
      await win.waitForSelector('.sel-toolbar', { timeout: 5000 })
      await win.locator('.sel-toolbar .tb-kind[data-kind="key"]').click()
      await sleep(400)
      await win.keyboard.press('Escape')
      const anns = await ev((id) => window.api.annList(id), paper.id)
      const a = anns.find((x) => x.text.replace(/\s/g, '') === want.text.replace(/\s/g, ''))
      const rs = a?.rects ?? []
      const left = rs.length ? Math.min(...rs.map((r) => r[0])) * e.w : NaN
      const right = rs.length ? Math.max(...rs.map((r) => r[0] + r[2])) * e.w : NaN
      const dl = left - want.x0 * e.w
      const dr = right - want.x1 * e.w
      ok(`${name}「${want.text}」划线的底色盖住字：左右边差 1 像素以内`, Math.abs(dl) <= 1 && Math.abs(dr) <= 1, `左 ${dl.toFixed(2)}，右 ${dr.toFixed(2)}（页宽 ${Math.round(e.w)}）`)
    }
    // 框一块（按住 ⌥ 拖）：字的中心在框里才算。左边框线压过第一个字的一半多（中心在框外），这个字不取
    if (name === 'paper-a.pdf') {
      await ends('the main obstacle') // 滚到看得见
      await sleep(300)
      const box = await ev(() => {
        const layer = document.querySelector('.page[data-page="1"][data-side="src"] .textLayer')
        const nodes = []
        const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
        for (let n; (n = w.nextNode()); ) nodes.push(n)
        let flat = ''
        const map = []
        for (const t of nodes) for (let i = 0; i < t.data.length; i++) (flat += t.data[i]), map.push([t, i])
        const k = flat.indexOf('the main obstacle')
        const one = (j) => {
          const r = document.createRange()
          r.setStart(map[j][0], map[j][1])
          r.setEnd(map[j][0], map[j][1] + 1)
          return r.getBoundingClientRect()
        }
        const m = one(k + 4)
        const e = one(k + 16)
        return { x0: m.left + m.width * 0.6, y0: m.top + 1, x1: e.right + 0.5, y1: m.bottom - 1 }
      })
      await ev(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => void (window.__copied = t) })
      await win.keyboard.down('Alt')
      await win.mouse.move(box.x0, box.y0)
      await win.mouse.down()
      await win.mouse.move(box.x1, box.y1, { steps: 8 })
      await win.mouse.up()
      await win.keyboard.up('Alt')
      await win.waitForSelector('.sel-toolbar', { timeout: 5000 })
      await win.locator('.sel-toolbar .tb-btn', { hasText: '拷贝文字' }).click()
      const copied = await ev(() => window.__copied)
      ok('框一块：框线压过「m」的一半多，取到「ain obstacle」（字的中心在框里才算）', copied === 'ain obstacle', JSON.stringify(copied))
      await win.keyboard.press('Escape')
    }
    // 放大两档（⌘+ 两次）：文字层跟着走，还是对齐
    for (let i = 0; i < 2; i++) await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('zoom-in').click())
    await sleep(1500)
    for (const want of truth[name]) {
      const e = await ends(want.text)
      const dl = e ? e.left - want.x0 * e.w : NaN
      const dr = e ? e.right - want.x1 * e.w : NaN
      ok(`${name}「${want.text}」放大两档后文字层还对齐（1 像素以内）`, Math.abs(dl) <= 1 && Math.abs(dr) <= 1, `左 ${dl.toFixed(2)}，右 ${dr.toFixed(2)}（页宽 ${e ? Math.round(e.w) : '?'}）`)
    }
    await win.locator('.mid-bar button[title^="回文献库"]').click()
    await sleep(800)
  }
} finally {
  await close(app)
}
console.log(`\n${passed} 项通过，${fails.length} 项没过${fails.length ? '：\n- ' + fails.join('\n- ') : ''}`)
process.exit(fails.length ? 1 : 0)
