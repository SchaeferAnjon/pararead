// 划线笔记的悬停卡（2026-12-14 task-8nwdq，用户「这里鼠标放上去需要弹出完整的笔记」）真走一遍：
// 原页、译页第 1 页各有一处带笔记的划线（「memory wall」），笔记是一段长 Markdown，开头漏着模型的「<answer>」（用户那条存下的样子，测试自己造的字）。
// 对照（原页、译页）、原文、译文三种看法：停上去出整条笔记的卡，加粗、斜体、列表、公式、链接都排好，不露「**」和「<answer>」，太长卡里滚、整张不过半屏，
// 鼠标移进卡里不收、在卡里滚轮只滚卡；卡里能选字（不出选字工具条），「拷贝」拷的是去掉标签的笔记；「编辑」出笔记卡、在改的状态；
// 「在笔记中查看」左栏换到「笔记」、翻到这一条、亮一下，那里也排好；点划线出工具条点「笔记」，点开的卡同样排好，「编辑」换成文本框。
// 和引用小卡、网址提示一次只出一个：整个脚本里一直数着三种弹层同时有几个。网址那一段用 @cn/pdf-view 的网址样本（links-pdf.mjs）另开一篇。
// E2E_SHOTS=<目录> E2E_THEME=light|dark node scripts/e2e/note-hover.mjs <新的数据目录>
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { close, IS_SAMPLE, launch, PAPER, ROOT, shot, skip, sleep } from './drive.mjs'

const { LINKS, linksPdf } = await import(new URL('../test/fixtures/links-pdf.mjs', import.meta.resolve('@cn/pdf-view')).href)
const BABELDOC_VERSION = /BABELDOC_VERSION = '([^']+)'/.exec(readFileSync(`${ROOT}/src/shared/layoutTr.ts`, 'utf8'))[1]
if (!IS_SAMPLE) skip('这个脚本按样本论文 A 第 1 页的「memory wall」和编号 [3] 走（没给 E2E_PAPER 时用）')
const dir = process.argv[2] ?? `${ROOT}/tmp/data-note-hover`
const babel = join(dir, 'babeldoc')
mkdirSync(join(babel, 'venv', 'bin'), { recursive: true })
writeFileSync(join(babel, 'venv', 'bin', 'python'), '')
writeFileSync(join(babel, 'installed.json'), JSON.stringify({ version: BABELDOC_VERSION }))

// 存下的笔记：开头漏了「<answer>」、结尾「</answer>」；中间加粗、斜体、列表、行内和独立公式、链接；够长，卡里要滚
const FILLER = Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 点：手环芯片的工作内存要同时装下模型、操作系统和无线协议栈，所以模型只能留一小段过去的摘要。`).join('\n\n')
const NOTE = `<answer>在这段里，**memory wall** 指小微控制器的内存上限（引用 [3]）。

全称 *working memory limit*，有两层意思：
- 手环芯片只有 64 KB 工作内存
- 还要装操作系统和无线协议栈

估算：$M = 64\\,\\text{KB}$，所以 $$W_{\\max} \\le M - M_{os}$$

${FILLER}

[项目主页](https://example.org/notes)

最后一句：到此为止。</answer>`
const NOTE_CLEAN = NOTE.replace(/^<answer>/, '').replace(/<\/answer>$/, '')

const { app, win } = await launch(dir, { DEEPSEEK_API_KEY: '' })
const ev = (fn, ...a) => win.evaluate(fn, ...a)
const fails = []
let passed = 0
const ok = (name, pass, info = '') => (console.log(pass ? '通过' : '没过', name, info), pass ? passed++ : fails.push(name))
const until = async (f, ms = 8000) => {
  for (let t = 0; t < ms; t += 100) {
    const v = await f().catch(() => null)
    if (v) return v
    await sleep(100)
  }
  return null
}
const cards = () => win.locator('[data-testid="note-card"]').count()
const scrollTop = () => ev(() => Math.round(document.querySelector('.pdf-scroller').scrollTop))
// 一个元素的正中（先滚到视口中间）
const center = async (sel) => {
  await ev((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), sel)
  await sleep(350)
  return ev((s) => {
    const r = document.querySelector(s)?.getBoundingClientRect()
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, bottom: r.bottom, left: r.left, right: r.right, top: r.top } : null
  }, sel)
}
const hl = (side) => `.page[data-page="1"][data-side="${side}"] .pdf-hl.noted`
/** 从旁边慢慢移到这一处划线上，等卡出来 */
const hoverHl = async (side) => {
  await win.mouse.move(8, 400)
  await until(async () => (await cards()) === 0, 2000)
  const p = await center(hl(side))
  if (!p) return null
  await ev((y) => (window.__hoverY = y), p.top)
  await win.mouse.move(p.x - 40, p.y - 30)
  await win.mouse.move(p.x, p.y, { steps: 5 })
  return (await until(async () => (await cards()) === 1, 3000)) ? p : null
}
// 一直数着：划线笔记卡、引用小卡、网址提示同时有几个（一次只出一个）
const watchPops = () =>
  ev(() => {
    window.__pops = { max: 0, both: [] }
    const count = () => {
      const s = window.__pops
      const on = ['[data-testid="note-card"]', '[data-testid="citepop"]', '[data-testid="pdf-url-tip"]'].filter((q) => document.querySelector(q))
      if (on.length > s.max) s.max = on.length
      if (on.length > 1) s.both.push(on.join(' + '))
    }
    new MutationObserver(count).observe(document.body, { subtree: true, childList: true })
  })

/** 卡里排好了没有：加粗、斜体、列表、公式、链接，整条到最后一句，不露星号和标签 */
const cardLook = () =>
  ev(() => {
    const c = document.querySelector('[data-testid="note-card"]')
    const b = c?.querySelector('.nc-body')
    if (!c || !b) return null
    const r = c.getBoundingClientRect()
    return {
      text: c.innerText,
      strong: b.querySelector('strong')?.textContent ?? '',
      em: b.querySelector('em')?.textContent ?? '',
      li: b.querySelectorAll('li').length,
      katex: b.querySelectorAll('.katex').length,
      link: b.querySelector('a')?.getAttribute('href') ?? '',
      scrolls: b.scrollHeight > b.clientHeight + 10,
      h: r.height,
      half: window.innerHeight / 2,
      buttons: [...c.querySelectorAll('.cp-ft button')].map((x) => x.textContent.trim()),
      // 卡压没压着停的那一处划线
      covers: [...document.querySelectorAll('.pdf-hl.noted')].some((e) => {
        const q = e.getBoundingClientRect()
        return q.width > 0 && q.top < innerHeight && q.bottom > 0 && document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)?.closest('[data-testid="note-card"]') && Math.abs(q.top - window.__hoverY) < 30
      })
    }
  })
const checkCard = async (where) => {
  const l = await cardLook()
  ok(`${where}：卡不压着停的那一处划线`, !!l && !l.covers)
  ok(`${where}：卡里是整条笔记（到最后一句）`, !!l && l.text.includes('最后一句：到此为止') && l.text.includes('第 10 点'), l?.text.slice(0, 40))
  ok(`${where}：加粗、斜体、列表、公式、链接都排好`, !!l && l.strong === 'memory wall' && l.em === 'working memory limit' && l.li === 2 && l.katex >= 2 && l.link === 'https://example.org/notes', JSON.stringify(l && { s: l.strong, e: l.em, li: l.li, k: l.katex, a: l.link }))
  ok(`${where}：不露「<answer>」和星号`, !!l && !/<\/?answer>|\*\*|\$\$/.test(l.text))
  ok(`${where}：太长卡里滚，整张不过半屏`, !!l && l.scrolls && l.h <= l.half + 1, l && `卡高 ${Math.round(l.h)}，半屏 ${Math.round(l.half)}`)
  ok(`${where}：底下「编辑」「拷贝」「在笔记中查看」`, !!l && l.buttons.join('|') === '编辑|拷贝|在笔记中查看', l?.buttons.join('|'))
}
/** 鼠标移进卡里不收；在卡里滚轮只滚卡，正文不动 */
const checkStay = async (where) => {
  const b = await ev(() => {
    const r = document.querySelector('[data-testid="note-card"] .nc-body')?.getBoundingClientRect()
    return r && { x: r.left + r.width / 2, y: r.top + Math.min(60, r.height / 2) }
  })
  if (!b) return ok(`${where}：移进卡里`, false, '没有卡')
  await win.mouse.move(b.x, b.y, { steps: 10 })
  await sleep(800)
  ok(`${where}：鼠标移进卡里，卡不收`, (await cards()) === 1)
  const top0 = await scrollTop()
  await win.mouse.wheel(0, 400)
  await sleep(500)
  const inner = await ev(() => document.querySelector('[data-testid="note-card"] .nc-body')?.scrollTop ?? -1)
  ok(`${where}：在卡里滚轮，卡里滚了、正文没动、卡还在`, inner > 0 && (await scrollTop()) === top0 && (await cards()) === 1, `卡里 ${inner}，正文 ${top0} → ${await scrollTop()}`)
  await win.mouse.move(8, 400, { steps: 4 })
  ok(`${where}：移开以后卡收起`, !!(await until(async () => (await cards()) === 0, 2000)))
}
/** 回文献库：菜单「后退」，退到底就是文献库 */
const back = async () => {
  for (let i = 0; i < 6 && (await win.locator('.pdf-scroller').count()); i++) {
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('back').click())
    await sleep(700)
  }
}
const mode = async (name) => {
  await win.locator('.mid-bar .mode-seg .seg-item', { hasText: name }).click()
  await sleep(1200)
}

try {
  await sleep(1000)
  await ev((th) => window.api.setSettings({ onboarded: true, theme: th, dualLayout: 'side', rightCollapsed: true, leftCollapsed: false, lastColor: 'yellow' }), process.env.E2E_THEME ?? 'light')
  if (process.env.E2E_THEME === 'dark') await win.emulateMedia({ colorScheme: 'dark' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 915))
  const [r] = await ev((p) => window.api.importPdfs([p]), PAPER)
  const id = r.paper.id
  const cache = join(dir, 'layout-tr', id, `zh-CN-${BABELDOC_VERSION}`)
  mkdirSync(cache, { recursive: true })
  copyFileSync(PAPER, join(cache, 'tr.pdf'))
  writeFileSync(join(cache, 'index.json'), JSON.stringify({ started: true, pages: { 1: { file: 'tr.pdf', at: 1 }, 2: { file: 'tr.pdf', at: 2 }, 3: { file: 'tr.pdf', at: 3 } } }))
  // 两处带笔记的划线：原页、译页各一处（框不给，按字找）；笔记是存下的旧样子，开头带「<answer>」
  const now = Date.now()
  const ann = (aid, side) => ({ id: aid, paperId: id, mode: 'pdf', color: 'yellow', kind: 'key', text: 'memory wall', note: NOTE, page: 1, rects: null, blockId: null, blockHash: null, start: null, end: null, section: '', createdAt: now, updatedAt: now, ...(side ? { side } : {}) })
  await ev((a) => window.api.annSave(a), ann('nh-src', null))
  await ev((x) => window.api.updatePaper(x, { lastMode: 'dual' }), id)
  await win.dblclick(`[data-paper="${id}"]`)
  // 译页上的划线要带框（ParaRead 在译页上只按框画，不按字找）：原页那一条按字找到以后存下了框，译页版面一样，照抄过去再打开一次
  const rects = await until(async () => (await ev((x) => window.api.annList(x), id)).find((a) => a.id === 'nh-src')?.rects, 20000)
  await back()
  await ev((a) => window.api.annSave(a), { ...ann('nh-tr', 'tr'), rects })
  await win.dblclick(`[data-paper="${id}"]`)
  ok('对照看法：原页、译页上的两处划线都画出来', !!(await until(() => ev(() => !!document.querySelector('.page[data-side="src"] .pdf-hl.noted') && !!document.querySelector('.page[data-side="tr"] .pdf-hl.noted')), 20000)))
  await watchPops()

  // ---- 对照：原页、译页 ----
  ok('对照 · 原页：停上去出卡', !!(await hoverHl('src')))
  await checkCard('对照 · 原页')
  await shot(win, 'note-hover-dual')
  await checkStay('对照 · 原页')
  ok('对照 · 译页：停上去出卡', !!(await hoverHl('tr')))
  await checkCard('对照 · 译页')
  await shot(win, 'note-hover-dual-tr')
  await checkStay('对照 · 译页')

  // ---- 和引用小卡一次只出一个 ----
  const p = await hoverHl('src')
  const cite = await ev(() => {
    const r = [...document.querySelectorAll('.page[data-page="1"][data-side="src"] .pdf-cite')].find((e) => e.dataset.n === '3')?.getBoundingClientRect()
    return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  if (p && cite) {
    await win.mouse.move(cite.x, cite.y, { steps: 6 })
    const swapped = await until(() => ev(() => !!document.querySelector('[data-testid="citepop"]') && !document.querySelector('[data-testid="note-card"]')), 3000)
    ok('从划线移到编号 [3]：笔记卡收起、出引用小卡', !!swapped)
    await win.mouse.move(p.x, p.y, { steps: 6 })
    ok('移回划线：引用小卡收起、笔记卡回来', !!(await until(() => ev(() => !document.querySelector('[data-testid="citepop"]') && !!document.querySelector('[data-testid="note-card"]')), 3000)))
  } else ok('同一段里找得到划线和编号 [3]', false, JSON.stringify({ p, cite }))

  // ---- 卡里选字、拷贝 ----
  const para = await ev(() => {
    const e = document.querySelector('[data-testid="note-card"] .nc-body p')
    const r = e?.getBoundingClientRect()
    return r && { x1: r.left + 2, x2: r.right - 4, y: r.top + 8 }
  })
  if (para) {
    await win.mouse.move(para.x1 + 30, para.y, { steps: 6 })
    await win.mouse.down()
    await win.mouse.move(para.x2, para.y, { steps: 8 })
    await win.mouse.up()
    await sleep(500)
    const sel = await ev(() => {
      const s = window.getSelection()
      return { text: s?.toString() ?? '', inCard: !!s?.anchorNode?.parentElement?.closest('[data-testid="note-card"]') }
    })
    ok('卡里能拖选字（选区在卡里）', sel.inCard && sel.text.length >= 6, JSON.stringify(sel))
    ok('在卡里选字不出选字工具条、卡还在', (await win.locator('.sel-toolbar').count()) === 0 && (await cards()) === 1)
    await app.evaluate(({ clipboard }) => clipboard.writeText(''))
    await win.keyboard.press('Meta+C')
    await sleep(300)
    const got = await app.evaluate(({ clipboard }) => clipboard.readText())
    ok('⌘C 拷贝选中的字', got.length >= 6 && sel.text.includes(got.trim().slice(0, 6)), JSON.stringify(got.slice(0, 30)))
    await shot(win, 'note-hover-select')
  } else ok('卡里有段落', false)
  await win.locator('[data-testid="note-card"] .cp-ft button', { hasText: '拷贝' }).click()
  await sleep(300)
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText())
  ok('「拷贝」：剪贴板里是整条笔记、去掉了「<answer>」', copied === NOTE_CLEAN.trim(), JSON.stringify(copied.slice(0, 30)))
  ok('点了「拷贝」焦点不在卡里（空格照旧翻页）', await ev(() => !document.activeElement?.closest('[data-testid="note-card"]')))
  ok('卡里没滚到底时底边渐隐', await ev(() => !!document.querySelector('[data-testid="note-card"] .nc-body.more')))

  // ---- 在笔记中查看 ----
  await ev(() => {
    window.__flash = []
    new MutationObserver(() => {
      const e = document.querySelector('.note-item.flash')
      if (e) window.__flash.push({ id: e.dataset.note, seen: document.elementFromPoint(e.getBoundingClientRect().left + 12, e.getBoundingClientRect().top + 10)?.closest('.note-item') === e })
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  })
  await win.locator('[data-testid="note-card"] .cp-ft button', { hasText: '在笔记中查看' }).click()
  // 亮一下只有 1.9 秒，机器忙时一问一答就过去了：按页面里装的记录器认（亮的时候这一条在左栏里看得见）
  const lit = await until(() => ev(() => window.__flash.find((f) => f.id === 'nh-src' && f.seen) ?? null), 4000)
  const item = await ev(() => {
    const e = document.querySelector('.note-item[data-note="nh-src"] .note-text')
    return { tab: document.querySelector('.lp-tabs .seg-item.on')?.textContent, strong: e?.querySelector('strong')?.textContent, raw: /<\/?answer>|\*\*/.test(e?.textContent ?? 'x') }
  })
  ok('「在笔记中查看」：左栏换到「笔记」、翻到这一条、亮一下', item.tab === '笔记' && !!lit, JSON.stringify({ item, flashes: await ev(() => window.__flash.slice(0, 3)) }))
  ok('左栏这一条的笔记也排好、不露标签', item.strong === 'memory wall' && !item.raw, JSON.stringify(item))
  ok('点了以后悬停卡收起', (await cards()) === 0)
  await shot(win, 'note-hover-show-in-notes')

  // ---- 编辑：悬停卡点「编辑」出笔记卡，在改的状态，字是去掉标签的 ----
  await hoverHl('tr')
  await win.locator('[data-testid="note-card"] .cp-ft button', { hasText: '编辑' }).click()
  const ed = await until(() => ev(() => {
    const ta = document.querySelector('.note-pop textarea')
    return ta && { focus: document.activeElement === ta, head: ta.value.slice(0, 12), card: !!document.querySelector('[data-testid="note-card"]') }
  }), 3000)
  ok('「编辑」：出笔记卡，文本框拿到焦点，悬停卡收起', !!ed && ed.focus && !ed.card, JSON.stringify(ed))
  ok('文本框里的字不带「<answer>」', !!ed && !ed.head.startsWith('<'), JSON.stringify(ed?.head))
  await shot(win, 'note-hover-edit')
  await win.keyboard.press('End')
  await win.keyboard.type('补一句')
  await sleep(900)
  const saved = (await ev((x) => window.api.annList(x), id)).find((a) => a.id === 'nh-tr')
  ok('改了就存（输入即存）', !!saved?.note.endsWith('补一句'), JSON.stringify(saved?.note.slice(-12)))
  await win.keyboard.press('Escape')
  await win.mouse.click(8, 400)
  await sleep(400)

  // ---- 点开的卡（点划线 → 工具条「笔记」）：先排好给你看，「编辑」换成文本框 ----
  const q = await center(hl('src'))
  await win.mouse.click(q.x, q.y)
  await win.locator('.sel-toolbar .tb-btn', { hasText: '笔记' }).click()
  const view = await until(() => ev(() => {
    const v = document.querySelector('.note-pop .note-view')
    return v && { strong: v.querySelector('strong')?.textContent, em: v.querySelector('em')?.textContent, li: v.querySelectorAll('li').length, katex: v.querySelectorAll('.katex').length, raw: /<\/?answer>|\*\*|\$\$/.test(v.innerText), scrolls: v.scrollHeight > v.clientHeight + 10, ta: !!document.querySelector('.note-pop textarea') }
  }), 3000)
  ok('点开的卡：加粗、斜体、列表、公式都排好，不露星号和标签', !!view && view.strong === 'memory wall' && view.em === 'working memory limit' && view.li === 2 && view.katex >= 2 && !view.raw && !view.ta, JSON.stringify(view))
  ok('点开的卡：太长在卡里滚', !!view?.scrolls)
  const popBox = await ev(() => {
    const r = document.querySelector('.note-pop')?.getBoundingClientRect()
    return r && { top: Math.round(r.top), bottom: Math.round(r.bottom), h: innerHeight }
  })
  ok('点开的卡整张在窗口里', !!popBox && popBox.top >= 0 && popBox.bottom <= popBox.h, JSON.stringify(popBox))
  await win.mouse.move(q.x + 3, q.y + 1, { steps: 3 })
  await sleep(700)
  ok('点开的卡开着、鼠标还停在划线上：不再出悬停卡', (await cards()) === 0)
  await shot(win, 'note-click-card')
  await win.locator('.note-pop .note-foot button[title="编辑"]').click()
  ok('点开的卡点「编辑」换成文本框', !!(await until(() => ev(() => document.activeElement === document.querySelector('.note-pop textarea')), 2000)))
  await win.keyboard.press('Escape')
  await win.mouse.click(8, 400)
  await sleep(400)

  // ---- 原文、译文看法 ----
  await mode('原文')
  ok('原文看法：划线画出来', !!(await until(() => ev(() => !!document.querySelector('.page[data-side="src"] .pdf-hl.noted')), 15000)))
  ok('原文看法：停上去出卡', !!(await hoverHl('src')))
  await checkCard('原文')
  await shot(win, 'note-hover-pdf')
  await checkStay('原文')
  await mode('译文')
  ok('译文看法：划线画出来', !!(await until(() => ev(() => !!document.querySelector('.page[data-side="tr"] .pdf-hl.noted')), 15000)))
  ok('译文看法：停上去出卡', !!(await hoverHl('tr')))
  await checkCard('译文')
  await shot(win, 'note-hover-mono')
  await checkStay('译文')

  // ---- 和网址提示一次只出一个（网址样本另开一篇，「Stimuli」那一处带笔记，同一行有 Psychtoolbox 的网址）----
  const pops1 = await ev(() => window.__pops)
  await back()
  const links = join(dir, 'links-sample.pdf')
  writeFileSync(links, linksPdf({ links: true }))
  const [l] = await ev((x) => window.api.importPdfs([x]), links)
  await ev((a) => window.api.annSave(a), { ...ann('nh-url', null), paperId: l.paper.id, text: 'Stimuli were presented', note: '刺激用 **Psychtoolbox** 放。' })
  await ev((x) => window.api.updatePaper(x, { lastMode: 'pdf' }), l.paper.id)
  await watchPops()
  await win.dblclick(`[data-paper="${l.paper.id}"]`)
  const urlHl = await until(() => ev(() => !!document.querySelector('.page[data-side="src"] .pdf-hl.noted') && !!document.querySelector('.page[data-side="src"] .pdf-url')), 15000)
  ok('网址样本：带笔记的划线和网址都在第 1 页', !!urlHl)
  const h = await hoverHl('src')
  const u = await ev((url) => {
    const r = [...document.querySelectorAll('.page[data-side="src"] .pdf-url')].find((e) => e.dataset.url === url)?.getBoundingClientRect()
    return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }, LINKS.psych)
  if (h && u) {
    await win.mouse.move(u.x, u.y, { steps: 6 })
    ok('从划线移到网址：笔记卡收起、出网址提示', !!(await until(() => ev(() => !!document.querySelector('[data-testid="pdf-url-tip"]') && !document.querySelector('[data-testid="note-card"]')), 3000)))
    await win.mouse.move(h.x, h.y, { steps: 6 })
    ok('移回划线：网址提示收起、笔记卡回来', !!(await until(() => ev(() => !document.querySelector('[data-testid="pdf-url-tip"]') && !!document.querySelector('[data-testid="note-card"]')), 3000)))
  } else ok('网址样本上找得到划线和网址', false, JSON.stringify({ h, u }))
  const pops = await ev(() => window.__pops)
  ok('整个过程里笔记卡、引用小卡、网址提示一次只出一个', pops1.max <= 1 && pops.max <= 1, JSON.stringify({ pops1, pops }))
} catch (e) {
  fails.push(String(e?.stack ?? e))
  console.error(e)
} finally {
  await close(app)
}
console.log(`\n${passed} 项通过，${fails.length} 项没过`)
if (fails.length) {
  console.log(fails.join('\n'))
  process.exit(1)
}
