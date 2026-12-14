// 顶部搜索（2026-12-14 用户：「你能看到顶部的那个搜索 搜索不到内容」，task-c3zc8）。
// 自造一篇三页的论文（和用户那篇表注同样的结构：正体「Statistics」后面跟斜体「denote …」、行尾断词「deriva-」换行「tive」、
// 「ﬁ」连字、第 3 页再出现一次），再造它的三页译文放进保版面翻译的缓存（中文，第 1 页「统计量」折在两行），对照看法里真打字搜：
// 跨斜体的两个词、大写、跨行断词、连字、单词、译页上的中文，每种看一处数、当前那一处的字；↵ 跳到没画出来的第 3 页、⇧↵ 跳回来。
// 再在样本 A 的重排看法里搜一句跨着引用角标的（「at once [2]. Such」）。
// 改前（一个字节点一个字节点地找、只找画出来的页）这里挂：跨两块的一处都找不到，第 3 页的不算。
// node scripts/e2e/find.mjs <数据目录>
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { close, launch, ROOT, shot, sleep } from './drive.mjs'
import { SAMPLE_A } from './sample/index.mjs'

const dir = process.argv[2] ?? `${ROOT}/tmp/data-find`
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))

// ---- 自造的 PDF：Times 正体 F1、斜体 F2（标准 14 种字体，StandardEncoding 里 \256 是 ﬁ），中文用不嵌字体的 CID 字体 F3（ToUnicode 给出字） ----
const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`)
const hex = (s) => [...s].map((c) => c.codePointAt(0).toString(16).padStart(4, '0')).join('')
function pdf(pages, cjk = '') {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic >>']
  const chars = [...new Set(cjk)]
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange ${chars.length} beginbfchar ${chars.map((c) => `<${hex(c)}> <${hex(c)}>`).join(' ')} endbfchar endcmap CMapName currentdict /CMap defineresource pop end end`
  objs.push('<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 8 0 R >>')
  objs.push('<< /Type /Font /Subtype /CIDFontType2 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 1000 /FontDescriptor 7 0 R >>')
  objs.push('<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>')
  objs.push(`<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`)
  const kids = []
  for (const ops of pages) {
    const stream = ops.join('\n')
    kids.push(objs.length + 1)
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${objs.length + 2} 0 R >>`)
    objs.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`)
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${pages.length} >>`
  let out = '%PDF-1.4\n'
  const offs = []
  objs.forEach((o, i) => {
    offs.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const x = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}
const line = (x, y, runs) => `BT ${x} ${y} Td ${runs.map(([f, s]) => `/${f} 11 Tf (${s.includes('\\256') ? s : esc(s)}) Tj`).join(' ')} ET`
const zh = (x, y, s) => `BT /F3 11 Tf ${x} ${y} Td <${hex(s)}> Tj ET`
const SRC = [
  [
    line(72, 720, [['F1', 'Mean skin resistance and mean of deriva-']]),
    line(72, 706, [['F1', 'tive, mean differential for negative values.']]),
    line(72, 680, [['F1', 'Statistics '], ['F2', 'denote mean, standard deviation and kurtosis.']]),
    line(72, 650, [['F1', 'Results were signi\\256cantly higher in the second session.']])
  ],
  [line(72, 720, [['F1', 'The second page describes the sensors and the recording setup.']])],
  [line(72, 90, [['F1', 'Statistics '], ['F2', 'denote the same six measures; kurtosis is the fourth.']])]
]
const TR1 = '响应功率谱密度、心率以及 HRV 统'
const TR2 = '计量。皮肤电阻均值及导数均值。'
const TR3 = '第三页再写一次统计量。'
const TR = [[zh(72, 720, TR1), zh(72, 704, TR2)], [zh(72, 720, '第二页讲传感器。')], [zh(72, 90, TR3)]]

// 样本 A 用假 MinerU 重排（drive.mjs 的默认）；自造的那篇它照实报错，只用 PDF 看法
const { app, win } = await launch(dir)
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const hint = async () => (await win.locator('.find .hint').textContent())?.trim()
const find = async (q) => {
  await win.locator('.find input').fill(q)
  await sleep(1200)
  return hint()
}
/** 当前那一处：字、在第几页哪一边、在不在滚动区里看得到 */
const cur = () =>
  ev(() => {
    const h = CSS.highlights.get('find-cur')
    const r = h && [...h][0]
    if (!r) return null
    const page = r.startContainer.parentElement?.closest('.page')
    const sc = r.startContainer.parentElement?.closest('.pdf-scroller, .reflow-scroller')?.getBoundingClientRect()
    const b = r.getBoundingClientRect()
    return { text: r.toString(), page: Number(page?.dataset.page), side: page?.dataset.side, seen: !!sc && b.top >= sc.top && b.bottom <= sc.bottom && b.width > 0 }
  })
const hitCount = () => ev(() => CSS.highlights.get('find-hit')?.size ?? 0)

try {
  await sleep(1000)
  await ev(() => window.api.setSettings({ onboarded: true, trOnOpen: false, openView: 'dual', dualLayout: 'side', rightCollapsed: true, leftCollapsed: true, theme: 'light' }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  mkdirSync(join(dir, 'fixtures'), { recursive: true })
  const paperPdf = join(dir, 'fixtures', 'search-paper.pdf')
  writeFileSync(paperPdf, pdf(SRC))
  const [{ paper }] = await ev((p) => window.api.importPdfs([p]), paperPdf)
  const [ra] = await ev((p) => window.api.importPdfs([p]), SAMPLE_A)
  // 三页都翻好了：译文 PDF 放进这一篇的保版面翻译缓存
  const cache = join(dir, 'layout-tr', paper.id, 'zh-CN-0.8.2')
  mkdirSync(cache, { recursive: true })
  writeFileSync(join(cache, 'p1-3-1.pdf'), pdf(TR, TR1 + TR2 + TR3 + '第二页讲传感器。'))
  writeFileSync(join(cache, 'index.json'), JSON.stringify({ pages: { 1: { file: 'p1-3-1.pdf', at: 1 }, 2: { file: 'p1-3-1.pdf', at: 2 }, 3: { file: 'p1-3-1.pdf', at: 3 } }, started: true, paused: true }))
  await win.dblclick(`[data-paper="${paper.id}"]`)
  for (let i = 0; i < 40 && !(await ev(() => !!document.querySelector('.page[data-page="1"][data-side="tr"]:not(.pending) .textLayer span'))); i++) await sleep(500)
  await sleep(1500)
  ok('对照看法打开，第 1 页原页、译页的文字层都画好了', await ev(() => !!document.querySelector('.page[data-page="1"][data-side="src"] .textLayer span') && !!document.querySelector('.page[data-page="1"][data-side="tr"] .textLayer span')))
  ok('第 3 页一开始没画出来（找它要读 PDF 的字）', await ev(() => !document.querySelector('.page[data-page="3"][data-side="src"] .textLayer span')))

  await win.locator('button[title^="搜索"]').click()
  await win.locator('.find input').waitFor()
  let n = await find('Statistics d')
  let c = await cur()
  ok('跨斜体的两个词「Statistics d」：两处（第 1、3 页），当前是第 1 页原页上那一处', n === '1/2' && c?.text === 'Statistics d' && c.page === 1 && c.side === 'src', `${n} ${JSON.stringify(c)}`)
  await shot(win, 'find-跨斜体')
  n = await find('STATISTICS DENOTE')
  ok('大小写不分', n === '1/2' && /^Statistics denote$/.test((await cur())?.text ?? ''), n)
  n = await find('derivative')
  c = await cur()
  ok('跨行断词「deriva-」「tive」：找 derivative 找得到', n === '1/1' && c?.text === 'deriva-tive', `${n} ${JSON.stringify(c)}`)
  n = await find('significantly')
  ok('连字 ﬁ：找 significantly 找得到', n === '1/1' && /^signi(fi|ﬁ)cantly$/.test((await cur())?.text ?? ''), `${n} ${(await cur())?.text}`)
  n = await find('统计量')
  c = await cur()
  ok('译页上的中文（第 1 页折在两行）：两处，当前在第 1 页译页', n === '1/2' && c?.text === '统计量' && c.page === 1 && c.side === 'tr', `${n} ${JSON.stringify(c)}`)
  await shot(win, 'find-译页中文')

  n = await find('kurtosis')
  ok('单个词：两处', n === '1/2', n)
  ok('画出来的那几页铺了淡底', (await hitCount()) >= 1)
  await win.locator('.find input').press('Enter')
  for (let i = 0; i < 20 && (await cur())?.page !== 3; i++) await sleep(300)
  await sleep(800)
  c = await cur()
  ok('↵ 下一处：跳到没画出来的第 3 页，那一处高亮、滚到看得见', (await hint()) === '2/2' && c?.page === 3 && c.text === 'kurtosis' && c.seen, `${await hint()} ${JSON.stringify(c)}`)
  await shot(win, 'find-下一处第3页')
  await win.locator('.find input').press('Shift+Enter')
  for (let i = 0; i < 20 && (await cur())?.page !== 1; i++) await sleep(300)
  await sleep(800)
  c = await cur()
  ok('⇧↵ 上一处：回到第 1 页那一处', (await hint()) === '1/2' && c?.page === 1 && c.seen, `${await hint()} ${JSON.stringify(c)}`)
  await win.locator('button[title^="下一个"]').click()
  for (let i = 0; i < 20 && (await cur())?.page !== 3; i++) await sleep(300)
  ok('点「下一个」按钮也跳', (await hint()) === '2/2' && (await cur())?.page === 3)
  await win.locator('.find input').press('Escape')
  await sleep(300)
  ok('Esc 关掉，高亮清掉', (await win.locator('.find').count()) === 0 && (await hitCount()) === 0)

  // ---- 重排看法：样本 A，一句跨着引用角标 ----
  for (let i = 0; i < 90 && !(await ev((x) => window.api.getPaper(x), ra.paper.id)).reflow.ready; i++) await sleep(1000)
  // 回文献库（没有可回的位置时「返回」回文献库），打开样本 A
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('back').click())
  await win.locator(`[data-paper="${ra.paper.id}"]`).waitFor()
  await win.dblclick(`[data-paper="${ra.paper.id}"]`)
  await sleep(1500)
  await ev(() => [...document.querySelectorAll('.mid-bar .mode-seg .seg-item')][3]?.click())
  for (let i = 0; i < 30 && !(await ev(() => !!document.querySelector('.reflow-scroller .blk.paragraph'))); i++) await sleep(500)
  await win.locator('button[title^="搜索"]').click()
  n = await find('at once [2]. Such')
  c = await cur()
  ok('重排看法：跨着引用角标的一句找得到、滚到看得见', /^1\//.test(n ?? '') && /at once\s*\[2\]\.\s*Such/.test(c?.text ?? '') && c.seen, `${n} ${JSON.stringify(c)}`)
  await shot(win, 'find-重排')
} catch (e) {
  fails.push(String(e?.stack ?? e))
  console.log('出错', e)
  console.log(await shot(win, 'find-出错').catch(() => ''))
  console.log('窗口里：', await ev(() => (document.querySelector('.mid-bar') ?? document.body).innerText.slice(0, 400)).catch(() => ''))
} finally {
  await close(app)
}
console.log(`\n${passed} 过，${fails.length} 没过`)
if (fails.length) {
  console.log(fails.join('\n'))
  process.exit(1)
}
