// 对照里按句对应（2026-12-13 用户定「译文按句铺淡底色」，demo「PR译文按句标划线」）真走一遍：真 BabelDOC、真翻（本机 Claude Code），
// 在原页上真拖选、点色点划四处（半句、一整句、短词组、句中一个短词），看译页：对应的整句铺同色淡底色、没有落在段中间的小竖条；
// 点左边那处，右边那句闪；点右边的底色，左边那处闪；对不上的那句只画段竖线；上下排时右边那句不在窗口里，先滚过去再闪。
// 论文用一页的 PDF（翻译请求少），浅色、深色各截两张：划线后、点了以后闪的那一刻。
// 2026-12-13 第二轮：原页划线的底色盖住字（和 PyMuPDF 量的字框差 1 像素以内，sample/text-align.json，论文是 UBFC-Phys 第 1 页时查）；
// 点左边的划线时工具条只在左边那一栏里，不盖右边那页。
// 量改前：E2E_MAIN=tmp/before-out/main/index.js SENT_MODE=before 跑同一个数据目录（只截图，不检查新的样子）。
// E2E_PAPER=<一页的 PDF> BABELDOC_DIR=<装好的组件> node scripts/e2e/sent-marks.mjs <数据目录>
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { close, launch, PAPER, ROOT, SHOTS, skip, sleep } from './drive.mjs'

const dir = process.argv[2] ?? `${ROOT}/tmp/data-sent-marks`
const BABEL = process.env.BABELDOC_DIR
if (!BABEL || !existsSync(join(BABEL, 'installed.json'))) skip('没给装好的 BabelDOC（BABELDOC_DIR）')
const MODE = process.env.SENT_MODE === 'before' ? 'before' : 'after'
const tag = MODE === 'before' ? '修前' : '修后'
const env = { PARAREAD_BABELDOC_DIR: BABEL }
const { app, win } = await launch(dir, env)
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))

// 划的四处（demo 里照 ASCERTAIN 上的四处挑的同类）
const MARKS = [
  { what: '半句', text: 'a new dataset, UBFC-Phys, collected with and without contact from participants living social stress situations' },
  { what: '一整句', text: 'A wristband was used to measure contact blood volume pulse (BVP) and electrodermal activity (EDA) signals.' },
  { what: '短词组', text: 'facial expression features' },
  { what: '句中一个短词', text: 'stress recognition' }
]

const trReady = () => ev(() => { const p = document.querySelector('.page[data-page="1"][data-side="tr"]'); return !!p && !p.classList.contains('pending') && !!p.querySelector('canvas')?.width && (p.querySelector('.textLayer')?.textContent ?? '').length > 5 })
// 一段字在某页文字层里的头尾坐标（不看空白和连字符）
const ends = (side, text) =>
  ev(([side, text]) => {
    const layer = document.querySelector(`.page[data-page="1"][data-side="${side}"] .textLayer`)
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
  }, [side, text])
const midShot = async (name) => {
  const box = await ev(() => { const r = document.querySelector('.col-mid').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })
  const f = `${SHOTS}/${name}.png`
  await win.screenshot({ path: f, clip: box })
  console.log(f)
}
const calls = () => app.evaluate(() => globalThis.paraReadLt?.proxy?.records?.length ?? 0)

try {
  await sleep(1000)
  await ev(() => window.api.setSettings({ onboarded: true, trService: 'claude-code', trOnOpen: true, openView: 'dual', dualLayout: 'side', rightCollapsed: true, leftCollapsed: true, theme: 'light' }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  let id = (await ev(() => window.api.listPapers?.() ?? []))?.[0]?.id
  if (!id) [{ paper: { id } }] = await ev((p) => window.api.importPdfs([p]), PAPER)
  await win.dblclick(`[data-paper="${id}"]`)
  await sleep(2500)
  const t0 = Date.now()
  for (let i = 0; i < 900 && !(await trReady()); i++) await sleep(1000)
  ok('译页翻好了', await trReady(), `${Math.round((Date.now() - t0) / 1000)} 秒，这次翻译请求 ${await calls()} 次`)
  await sleep(1500)

  // ---- 划四处：真拖选、点工具条的「重点」（黄色）。SENT_RESET=1 先删掉上次划的 ----
  let anns = await ev((id) => window.api.annList(id), id)
  if (process.env.SENT_RESET === '1') {
    for (const a of anns) await ev((x) => window.api.annDelete(x), a.id)
    anns = []
    await win.locator('.mid-bar button[title^="回文献库"]').click()
    await sleep(800)
    await win.dblclick(`[data-paper="${id}"]`)
    for (let i = 0; i < 20 && !(await trReady()); i++) await sleep(500)
    await sleep(1000)
  }
  for (const m of MARKS) {
    if (anns.some((a) => a.text.replace(/\s/g, '') === m.text.replace(/\s/g, '').replace(/\.$/, '') || a.text.replace(/\s/g, '') === m.text.replace(/\s/g, ''))) continue
    const e = await ends('src', m.text)
    await win.mouse.move(e.x0, e.y0)
    await win.mouse.down()
    await win.mouse.move(e.x1, e.y1, { steps: 10 })
    await win.mouse.up()
    await win.waitForSelector('.sel-toolbar', { timeout: 5000 })
    await win.locator('.sel-toolbar .tb-kind[data-kind="key"]').click()
    await sleep(600)
    await win.keyboard.press('Escape')
    anns = await ev((id) => window.api.annList(id), id)
  }
  const ids = MARKS.map((m) => anns.find((a) => a.text.replace(/\W/g, '').includes(m.text.replace(/\W/g, '').slice(0, 20)) && a.side !== 'tr')?.id)
  ok('四处都划上了（存成原页的标注）', ids.every(Boolean), JSON.stringify(anns.map((a) => a.text)))
  await sleep(1200)

  // 原页划线的底色盖住字：和 PyMuPDF 量的字框比，左右边差 1 像素以内
  const truth = JSON.parse(readFileSync(new URL('./sample/text-align.json', import.meta.url), 'utf8')).papers['ubfc-phys-p1.pdf']
  const pageW = await ev(() => document.querySelector('.page[data-page="1"][data-side="src"]').getBoundingClientRect().width)
  for (const want of truth) {
    const a = anns.find((x) => x.side !== 'tr' && x.text.replace(/\s/g, '').replace(/\.$/, '') === want.text.replace(/\s/g, ''))
    if (!a?.rects?.length) continue
    const dl = (Math.min(...a.rects.map((r) => r[0])) - want.x0) * pageW
    const dr = (Math.max(...a.rects.map((r) => r[0] + r[2])) - want.x1) * pageW
    ok(`「${want.text}」划线的底色盖住字：左右边差 1 像素以内`, Math.abs(dl) <= 1 && Math.abs(dr) <= 1, `左 ${dl.toFixed(2)}，右 ${dr.toFixed(2)}（页宽 ${Math.round(pageW)}）`)
  }

  // 译页的样子没变：画布的像素和页的大小，改前改后比（写进文件，两次都跑完后比）
  const canvas = await ev(() => { const p = document.querySelector('.page[data-page="1"][data-side="tr"]'); const c = p.querySelector('canvas'); const r = p.getBoundingClientRect(); return { url: c.toDataURL('image/png'), w: Math.round(r.width), h: Math.round(r.height) } })
  writeFileSync(`${SHOTS}/sent-${MODE}-canvas.json`, JSON.stringify({ hash: createHash('sha256').update(canvas.url).digest('hex'), w: canvas.w, h: canvas.h }))

  // 改前改后截同一块：滚回最上面
  await ev(() => (document.querySelector('.pdf-scroller').scrollTop = 0))
  await sleep(600)
  for (const theme of ['light', 'dark']) {
    await win.emulateMedia({ colorScheme: theme })
    await ev((th) => window.api.setSettings({ theme: th }), theme)
    await sleep(800)
    const th = theme === 'light' ? '浅色' : '深色'
    await midShot(`${tag}-${th}-划线后`)
    // 点左边第 3 处（短词组），截闪的那一刻
    const hl = await ev((id) => { const r = document.querySelector(`.page[data-side="src"] .pdf-hl[data-ann="${id}"]`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, ids[2])
    await win.mouse.click(hl.x, hl.y)
    await sleep(250)
    await midShot(`${tag}-${th}-点了闪`)
    // 工具条只在左边那一栏里（离栏边 12），不盖右边那页
    const tb = await ev(() => { const t = document.querySelector('.sel-toolbar')?.getBoundingClientRect(); const c = document.querySelector('.page[data-side="src"]').closest('.tr-cell').getBoundingClientRect(); return t && { tl: t.left, tr: t.right, cl: c.left, cr: c.right } })
    if (MODE === 'after') ok(`${th}：点左边的划线，工具条只在左边那一栏里`, !!tb && tb.tl >= tb.cl + 11 && tb.tr <= tb.cr - 11, JSON.stringify(tb))
    await win.keyboard.press('Escape')
    await sleep(1400)
    // 修后另截一张：点右边的底色，左边那处闪
    if (MODE === 'after' && theme === 'light') {
      const bg = await ev((id) => { const e = [...document.querySelectorAll('.page[data-side="tr"] .tr-sent')].find((x) => x.dataset.anns.split(' ').includes(id)); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, ids[1])
      await win.mouse.click(bg.x, bg.y)
      await sleep(250)
      await midShot(`${tag}-${th}-点右边闪`)
      await sleep(1400)
    }
  }
  await win.emulateMedia({ colorScheme: 'light' })
  await ev(() => window.api.setSettings({ theme: 'light' }))
  await sleep(600)

  if (MODE === 'after') {
    // ---- 右边对应的整句铺底色，没有落在段中间的小竖条 ----
    const sents = await ev(() => [...document.querySelectorAll('.page[data-side="tr"] .tr-sent')].map((e) => ({ anns: e.dataset.anns, color: e.dataset.color, bg: getComputedStyle(e).backgroundColor })))
    for (const [i, m] of MARKS.entries()) ok(`${m.what}：右边那一整句铺了淡底色`, sents.some((s) => s.anns.split(' ').includes(ids[i])), JSON.stringify(sents.filter((s) => s.anns.includes(ids[i]))))
    ok('底色是划线的颜色 15%', sents.every((s) => /color\(srgb .* 0\.15\)|rgba\(.*0\.15\)/.test(s.bg)), sents[0]?.bg)
    // 竖线都贴着某一行的左边（往左 12 像素），不在段落中间
    const bars = await ev(() => {
      const p = document.querySelector('.page[data-page="1"][data-side="tr"]')
      const lefts = [...p.querySelectorAll('.textLayer span:not(.tf)')].filter((s) => s.textContent.trim()).map((s) => s.getBoundingClientRect().left)
      return [...p.querySelectorAll('.pdf-across')].map((b) => { const r = b.getBoundingClientRect(); return { x: Math.round(r.left), near: lefts.some((l) => l - r.left >= 6 && l - r.left <= 16) } })
    })
    ok('段竖线都贴着段落左边，没有落在段中间的小竖条', bars.length > 0 && bars.every((b) => b.near), JSON.stringify(bars))
    // 右边的字一个没挪：译页文字层里每个字的位置和没划线时一样（底色是盖在上面的一层，不进文字）
    ok('译页上没有多出别的东西（底色和竖线都在标注层里）', await ev(() => [...document.querySelectorAll('.page[data-side="tr"] .tr-sent, .page[data-side="tr"] .pdf-across')].every((e) => e.parentElement.classList.contains('hl-layer'))))

    // ---- 点左边，右边闪；点右边，左边闪 ----
    const hl = await ev((id) => { const r = document.querySelector(`.page[data-side="src"] .pdf-hl[data-ann="${id}"]`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, ids[1])
    await win.mouse.click(hl.x, hl.y)
    await sleep(150)
    ok('点左边那处：右边那句闪', await ev((id) => [...document.querySelectorAll('.page[data-side="tr"] .tr-sent.flash')].some((e) => e.dataset.anns.split(' ').includes(id)), ids[1]))
    ok('点左边那处：左边自己不闪', !(await ev(() => !!document.querySelector('.page[data-side="src"] .pdf-hl.flash'))))
    await win.keyboard.press('Escape')
    await sleep(1500)
    const bg = await ev((id) => { const e = [...document.querySelectorAll('.page[data-side="tr"] .tr-sent')].find((x) => x.dataset.anns.split(' ').includes(id)); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, ids[3])
    await win.mouse.click(bg.x, bg.y)
    await sleep(150)
    ok('点右边的底色：左边那处闪', await ev((id) => !!document.querySelector(`.page[data-side="src"] .pdf-hl.flash[data-ann="${id}"]`), ids[3]))
    await sleep(1500)

    // ---- 对不上的那句只画竖线：把摘要那段的一句译文改得在页面上找不到（模拟译文排版时变了），重开 ----
    const trDir = join(dir, 'layout-tr', id)
    const pf = join(trDir, readdirSync(trDir)[0], 'pairs.json')
    const pairs = JSON.parse(readFileSync(pf, 'utf8'))
    const abs = pairs.find((p) => p.en.startsWith('Abstract'))
    ok('BabelDOC 的段落记录存下来了（摘要那段有英文和中文）', !!abs, `${pairs.length} 段`)
    if (abs) {
      const zhs = abs.zh.match(/[^。！？]*[。！？]+/g)
      const target = zhs.find((z) => /腕带/.test(z))
      writeFileSync(pf, JSON.stringify(pairs.map((p) => (p === abs ? { ...p, zh: p.zh.replace(target, '这一句在页面上找不到这一句在页面上找不到。') } : p))))
      await win.locator('.mid-bar button[title^="回文献库"]').click()
      await sleep(800)
      await win.dblclick(`[data-paper="${id}"]`)
      for (let i = 0; i < 20 && !(await trReady()); i++) await sleep(500)
      await sleep(1500)
      const one = await ev((id) => ({ bg: [...document.querySelectorAll('.page[data-side="tr"] .tr-sent')].filter((e) => e.dataset.anns.split(' ').includes(id)).length, bars: [...document.querySelectorAll('.page[data-side="tr"] .pdf-across')].filter((e) => e.dataset.anns.split(' ').includes(id)).map((e) => e.getBoundingClientRect().height) }), ids[1])
      const para = await ev(() => { const r = [...document.querySelectorAll('.page[data-side="tr"] .tr-sent')].map((e) => e.getBoundingClientRect()); return r.length ? Math.max(...r.map((x) => x.bottom)) - Math.min(...r.map((x) => x.top)) : 0 })
      ok('对不上的那句：不铺底色，只画段竖线（沿整段）', one.bg === 0 && one.bars.length === 1 && one.bars[0] >= para - 2, JSON.stringify({ ...one, para }))
      ok('同一段别的句子照样铺底色', await ev((id) => [...document.querySelectorAll('.page[data-side="tr"] .tr-sent')].some((e) => e.dataset.anns.split(' ').includes(id)), ids[0]))
      await midShot('修后-浅色-对不上只画竖线')
      writeFileSync(pf, JSON.stringify(pairs))
    }

    // ---- 上下排：右边那句不在窗口里，点左边先滚过去再闪 ----
    await ev(() => window.api.setSettings({ dualLayout: 'stack' }))
    await win.locator('.mid-bar button[title^="回文献库"]').click()
    await sleep(800)
    await win.dblclick(`[data-paper="${id}"]`)
    for (let i = 0; i < 20 && !(await trReady()); i++) await sleep(500)
    await sleep(1500)
    await ev(() => (document.querySelector('.pdf-scroller').scrollTop = 0))
    await sleep(500)
    const before = await ev(() => document.querySelector('.pdf-scroller').scrollTop)
    const hl2 = await ev((id) => { const r = document.querySelector(`.page[data-side="src"] .pdf-hl[data-ann="${id}"]`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, ids[0])
    await win.mouse.click(hl2.x, hl2.y)
    await sleep(700)
    const after = await ev((id) => { const sc = document.querySelector('.pdf-scroller').getBoundingClientRect(); const e = [...document.querySelectorAll('.page[data-side="tr"] .tr-sent.flash')].find((x) => x.dataset.anns.split(' ').includes(id)); const r = e?.getBoundingClientRect(); return { top: document.querySelector('.pdf-scroller').scrollTop, seen: !!r && r.top >= sc.top && r.bottom <= sc.bottom } }, ids[0])
    ok('上下排：点左边，先滚到右边那句再闪', after.top > before + 100 && after.seen, JSON.stringify({ before, ...after }))
    await ev(() => window.api.setSettings({ dualLayout: 'side' }))
  }
  console.log(`翻译请求一共 ${await calls()} 次（这次启动）`)
} finally {
  await close(app)
}
console.log(`\n${passed} 项通过，${fails.length} 项没过${fails.length ? '：\n- ' + fails.join('\n- ') : ''}`)
process.exit(fails.length ? 1 : 0)
