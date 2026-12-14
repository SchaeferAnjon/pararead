/**
 * 拖选时鼠标经过空白处，选区不跳（2026-12-14 ParaRead「动不动直接选了全文了」，task-j23fj）。
 *
 * 根因：文字层是一个铺满整页的绝对定位的 div，里面每行字是绝对定位的 span。拖选时鼠标停在两行字之间、行尾、栏间、图上、
 * 页面外的空白处，Chromium 要在这个 div 里找一个「离鼠标最近」的字当选区的另一头；绝对定位的子元素没有排版先后可比，
 * 它挑中的常是这一页很远的一处（另一栏的末尾、页眉、页脚），于是一小段一下选成大半页。
 *
 * 修法照 pdf.js 自己的阅读器（web/text_layer_builder.js 的 endOfContent，Apache-2.0）：文字层末尾放一个不可选的块，
 * 平时缩在页面底下；按下鼠标（或选区伸进这一页）时它铺满整个文字层、垫在字下面。鼠标在空白处时落在这个不可选的块上，
 * Chromium 148 起这时选区的另一头留在上一个字（不往远处跳），松开鼠标再缩回去。
 * 拖出页面（页与页之间、页外的灰底、旁边的栏）时鼠标落在宿主别的元素上，Chromium 同样往远处找字：拖选的这段时间里
 * 整个页面（body）设成不可选，只留文字层里的字可选（pdf.js 的 CSS 给字写明了 user-select: text），松开鼠标还原；
 * 拖到这一页下面选到这一页末尾、上面选到开头，拖到页面左右两边照那一行的行首、行尾（outside）。
 * 鼠标停在一行字的右边（行尾、段尾的空白、栏间）或左边（页边）时，选区的另一头放到这一行的末尾或开头，和普通网页、
 * 编辑器里拖过行尾一样（不然留在鼠标上次经过的那个字，往段尾多拖一点反而少选半行）；只认选区另一头现在所在那一栏的行，
 * 这一栏在这个高度没有字（段与段之间、图上、标题上方）就留在上一个字，不跳到别的栏。
 * 样式直接写在元素上，不放进 pdf.js 那份 CSS：用这个包的宿主（画布笔记读 PDF、ParaRead 原页和译页）不用各抄一份。
 */

const layers = new Map<HTMLElement, HTMLElement>()
let off: AbortController | null = null
// 拖选前 body 自己写的 user-select（拖选时换成 none，松开还原）；null 是没在拖
let bodyWas: string | null = null
// 这一次按下是在文字层的字上（拖选字）：只有这时才替浏览器挪选区的另一头（拖滚动条、拖栏宽时不碰已有的选区）
let dragging = false

const spread = (end: HTMLElement, layer: HTMLElement): void => {
  layer.classList.add('selecting')
  end.style.top = '0'
  if (bodyWas === null) {
    bodyWas = document.body.style.userSelect
    document.body.style.userSelect = 'none'
  }
}
const reset = (end: HTMLElement, layer: HTMLElement): void => {
  layer.classList.remove('selecting')
  end.style.top = ''
  if (bodyWas !== null) {
    document.body.style.userSelect = bodyWas
    bodyWas = null
  }
}

/** 一页文字层里的一行一行（pdf.js 一个文字块一个 span；对齐时加的 .tf 小块不算） */
const lines = (layer: HTMLElement): HTMLElement[] => [...layer.querySelectorAll<HTMLElement>('span:not(.markedContent):not(.tf)')].filter((s) => s.textContent?.trim())

/** 鼠标在文字层的空白处（x, y）：和它在同一高度的那一行，鼠标在行右边就把选区另一头放到行尾，在左边放到行首 */
function snap(layer: HTMLElement, x: number, y: number): void {
  const sel = document.getSelection()
  const at = sel?.focusNode
  if (!sel?.rangeCount || !at) return
  // 选区现在的另一头（鼠标上次经过的字）在哪一栏：只认这一栏里的行，不跳到别的栏
  const now = (at.nodeType === 3 ? at.parentElement : (at as Element))?.closest('.textLayer > span, .textLayer .markedContent > span:not(.markedContent)')
  if (!now || !layer.contains(now)) return
  const col = now.getBoundingClientRect()
  let best: { span: HTMLElement; d: number; end: boolean } | null = null
  for (const span of lines(layer)) {
    if (span.style.getPropertyValue('--rotate')) continue
    const r = span.getBoundingClientRect()
    if (y < r.top || y > r.bottom || r.left >= col.right || r.right <= col.left) continue
    // 鼠标在这一行字的框里（字和字之间）：交给浏览器
    if (x > r.left && x < r.right) return
    const end = x >= r.right
    const d = end ? x - r.right : r.left - x
    if (!best || d < best.d) best = { span, d, end }
  }
  if (!best) return
  const [first, last] = ends(best.span)
  if (best.end && last) sel.extend(last, last.length)
  else if (!best.end && first) sel.extend(first, 0)
}

/** 一个元素里第一个、最后一个字（文本节点） */
function ends(el: Element): [Text | null, Text | null] {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let first: Text | null = null
  let last: Text | null = null
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) ((first ??= n), (last = n))
  return [first, last]
}

/**
 * 鼠标拖出了页面（页与页之间、页外的灰底、别的栏）：在选区另一头所在那一页的下面就选到这一页的末尾，上面就选到开头，
 * 左右两边照那一行的行首、行尾（snap）。
 */
function outside(x: number, y: number): void {
  const sel = document.getSelection()
  const at = sel?.focusNode
  const layer = (at?.nodeType === 3 ? at.parentElement : (at as Element | null | undefined))?.closest<HTMLElement>('.textLayer')
  if (!sel || !layer || !layers.has(layer)) return
  const r = layer.getBoundingClientRect()
  if (y >= r.top && y <= r.bottom) return snap(layer, x, y)
  const [first, last] = ends(layer)
  if (y > r.bottom && last) sel.extend(last, last.length)
  else if (y < r.top && first) sel.extend(first, 0)
}

/** 全文档只挂一份：松开鼠标、窗口失焦、按完键时都收起；选区伸进哪一页的文字层，那一页的空白块就铺开 */
function listen(): void {
  if (off) return
  off = new AbortController()
  const { signal } = off
  let down = false
  document.addEventListener('pointerdown', () => void (down = true), { signal, capture: true })
  document.addEventListener('pointerup', () => ((down = dragging = false), layers.forEach(reset)), { signal, capture: true })
  window.addEventListener('blur', () => ((down = dragging = false), layers.forEach(reset)), { signal })
  document.addEventListener(
    'mousemove',
    (e) => {
      if (!dragging || !(e.buttons & 1)) return
      const t = e.target as Element | null
      if (t?.classList?.contains('endOfContent')) {
        const layer = t.parentElement
        if (layer && layers.get(layer) === t) snap(layer, e.clientX, e.clientY)
      } else if (!t?.closest?.('.textLayer')) outside(e.clientX, e.clientY)
    },
    { signal }
  )
  document.addEventListener('keyup', () => void (down || layers.forEach(reset)), { signal })
  document.addEventListener(
    'selectionchange',
    () => {
      const sel = document.getSelection()
      if (!sel || !sel.rangeCount) return void (down || layers.forEach(reset))
      const range = sel.getRangeAt(0)
      for (const [layer, end] of layers) {
        if (down && range.intersectsNode(layer)) spread(end, layer)
        else if (!down) reset(end, layer)
      }
    },
    { signal }
  )
}

/** 给一页的文字层（pdf.js TextLayer 画好以后）加上空白块；返回撤掉它的函数（换页、丢掉文字层时调） */
export function guardSelection(layer: HTMLElement): () => void {
  const end = document.createElement('div')
  end.className = 'endOfContent'
  end.style.cssText = 'display:block;position:absolute;left:0;right:0;top:100%;bottom:0;z-index:0;cursor:default;user-select:none;-webkit-user-select:none'
  layer.append(end)
  const press = (e: MouseEvent): void => {
    if (e.button !== 0) return
    dragging = true
    spread(end, layer)
  }
  layer.addEventListener('mousedown', press)
  layers.set(layer, end)
  listen()
  return () => {
    if (layer.classList.contains('selecting')) reset(end, layer)
    layer.removeEventListener('mousedown', press)
    end.remove()
    layers.delete(layer)
    if (!layers.size) {
      off?.abort()
      off = null
    }
  }
}
