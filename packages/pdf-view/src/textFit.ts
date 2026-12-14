/**
 * 文字层对齐画面（2026-12-13，ParaRead 对照里划线的底色比字往右偏两三个字母）。
 *
 * 根因：pdf.js 的文字层一个文字块（多半是一整行）一个 span，用后备字体（sans-serif / serif）排，再整体横向拉到这一块的宽度。
 * 后备字体每个字的宽和 PDF 里的字体不成比例（窄的空格、PDF 自己的字宽表、字间距），行首行尾对得上，行中间越往后偏得越多，
 * 一行中间能差好几个字母（量过一页摘要：中位 4 像素，一成的字差 30 像素以上）。划线、灵感、找原文的位置都从文字层量，跟着偏。
 *
 * 修法：照 pdf.js 画画布时走的同一份操作表（operator list），一个字一个字算出它在页面上的左右边（和画布上画的位置一样），
 * 再把文字层每个 span 拆成一个词一个 span，每个词放在它真正的起点、横向拉到它真正的宽。字还是那些字、顺序不变，选字、复制照旧。
 * 这里只管算和改 DOM，不引 pdf.js：操作码（OPS）和字体由宿主那份 pdf.js 交进来。
 */

/** 一个字在页面上的位置：viewport（scale 1）里的像素，x0、x1 是左右，y 是基线；u 是它的 Unicode（连字是几个字） */
export interface GlyphBox {
  u: string
  x0: number
  x1: number
  y: number
}

type M = [number, number, number, number, number, number]
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]
const apply = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
const ID: M = [1, 0, 0, 1, 0, 0]
// 操作表里的矩阵有时是普通数组，有时是 Float32Array（数组的第一项）
const mat = (v: unknown): M | null => (v && typeof v === 'object' && typeof (v as ArrayLike<number>)[0] === 'number' ? (Array.from(v as ArrayLike<number>).slice(0, 6) as M) : null)

/** 用到的操作码（pdf.js 的 OPS 里取，名字一样） */
export interface TextOps {
  save: number
  restore: number
  transform: number
  beginText: number
  setCharSpacing: number
  setWordSpacing: number
  setHScale: number
  setLeading: number
  setFont: number
  setTextRise: number
  moveText: number
  setLeadingMoveText: number
  setTextMatrix: number
  nextLine: number
  showText: number
  showSpacedText: number
  nextLineShowText: number
  nextLineSetSpacingShowText: number
  paintFormXObjectBegin: number
  paintFormXObjectEnd: number
}
/** 字体里要用的：字形矩阵、竖排（竖排的不算） */
export interface FontLike {
  fontMatrix?: number[]
  vertical?: boolean
}
type Glyph = { unicode?: string; width?: number; isSpace?: boolean } | number

/**
 * 照画布 showText 的算法（pdf.js canvas.js），一个字一个字算位置。vp 是 scale 1 的 viewport 变换。
 * 竖排、旋转的字（基线不水平）不收：文字层那几块照 pdf.js 原样。
 */
export function glyphBoxes(ops: { fnArray: number[]; argsArray: unknown[] }, O: TextOps, fontOf: (name: string) => FontLike | undefined, vp: number[]): GlyphBox[] {
  const out: GlyphBox[] = []
  let ctm: M = vp.slice(0, 6) as M
  const stack: { ctm: M; t: typeof t }[] = []
  let t = { tm: null as M | null, x: 0, y: 0, lineX: 0, lineY: 0, font: undefined as FontLike | undefined, size: 0, dir: 1, cs: 0, ws: 0, hs: 1, leading: 0, rise: 0 }
  const moveText = (x: number, y: number): void => {
    t.x = t.lineX += x
    t.y = t.lineY += y
  }
  const show = (glyphs: Glyph[]): void => {
    const f = t.font
    if (!f || !t.size) return
    const fm = f.fontMatrix ?? [0.001, 0, 0, 0.001, 0, 0]
    const adv = t.size * (fm[0] ?? 0.001)
    const hs = t.hs * t.dir
    const base = mul(mul(ctm, t.tm ?? ID), [1, 0, 0, 1, t.x, t.y + t.rise])
    const m = mul(base, [hs, 0, 0, 1, 0, 0])
    const flat = Math.abs(m[1]) < 1e-6 * Math.abs(m[0]) && m[0] > 0
    let x = 0
    for (const g of glyphs) {
      if (typeof g === 'number') {
        x -= (g * t.size) / 1000
        continue
      }
      const w = (g.width ?? 0) * adv
      if (flat && !f.vertical && g.unicode) {
        const [x0, y] = apply(m, x, 0)
        const [x1] = apply(m, x + w, 0)
        out.push({ u: g.unicode, x0, x1, y })
      }
      x += w + ((g.isSpace ? t.ws : 0) + t.cs) * t.dir
    }
    t.x += x * hs
  }
  const { fnArray, argsArray } = ops
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]
    const a = (argsArray[i] ?? []) as unknown[]
    switch (fn) {
      case O.save:
        stack.push({ ctm, t: { ...t } })
        break
      case O.restore: {
        const s = stack.pop()
        if (s) ((ctm = s.ctm), (t = s.t))
        break
      }
      case O.transform:
        ctm = mul(ctm, mat(a) ?? ID)
        break
      case O.paintFormXObjectBegin:
        stack.push({ ctm, t: { ...t } })
        if (mat(a[0])) ctm = mul(ctm, mat(a[0])!)
        break
      case O.paintFormXObjectEnd: {
        const s = stack.pop()
        if (s) ((ctm = s.ctm), (t = s.t))
        break
      }
      case O.beginText:
        t.tm = null
        t.x = t.lineX = t.y = t.lineY = 0
        break
      case O.setCharSpacing:
        t.cs = a[0] as number
        break
      case O.setWordSpacing:
        t.ws = a[0] as number
        break
      case O.setHScale:
        t.hs = (a[0] as number) / 100
        break
      case O.setLeading:
        t.leading = -(a[0] as number)
        break
      case O.setTextRise:
        t.rise = a[0] as number
        break
      case O.setFont: {
        const size = a[1] as number
        t.font = fontOf(a[0] as string)
        t.size = Math.abs(size)
        t.dir = size < 0 ? -1 : 1
        break
      }
      case O.moveText:
        moveText(a[0] as number, a[1] as number)
        break
      case O.setLeadingMoveText:
        t.leading = a[1] as number
        moveText(a[0] as number, a[1] as number)
        break
      case O.setTextMatrix:
        t.tm = mat(a[0]) ?? mat(a)
        t.x = t.lineX = t.y = t.lineY = 0
        break
      case O.nextLine:
        moveText(0, t.leading)
        break
      case O.showText:
      case O.showSpacedText:
        show(a[0] as Glyph[])
        break
      case O.nextLineShowText:
        moveText(0, t.leading)
        show(a[0] as Glyph[])
        break
      case O.nextLineSetSpacingShowText:
        t.ws = a[0] as number
        t.cs = a[1] as number
        moveText(0, t.leading)
        show(a[2] as Glyph[])
        break
    }
  }
  return out
}

const norm = (s: string): string => s.normalize('NFKC')

/**
 * 每个文字块（span）里每个字的位置：照字的先后和 glyphBoxes 一个个对（文字块是从同一份操作表按同样的先后拼出来的，
 * 中间 pdf.js 自己补的空格在操作表里没有，跳过）。对不上的字是 null。
 */
export function matchSpans(texts: string[], glyphs: GlyphBox[]): ({ x0: number; x1: number } | null)[][] {
  // 字形拆成一个个字：连字（ﬁ）几个字平分它的宽
  const chars: { c: string; x0: number; x1: number }[] = []
  for (const g of glyphs) {
    const u = [...norm(g.u)]
    const w = (g.x1 - g.x0) / Math.max(1, u.length)
    u.forEach((c, k) => chars.push({ c, x0: g.x0 + k * w, x1: g.x0 + (k + 1) * w }))
  }
  let p = 0
  return texts.map((text) =>
    [...text].map((c): { x0: number; x1: number } | null => {
      if (/\s/.test(c)) return null
      const want = norm(c)
      for (let k = p; k < Math.min(chars.length, p + 40); k++) {
        const g = chars[k]!
        if (g.c === want) {
          p = k + 1
          return { x0: g.x0, x1: g.x1 }
        }
      }
      return null
    })
  )
}

type Box = { x0: number; x1: number }

/** 一个词（或两个词之间的空白）：文字，在页面上的左边和宽（viewport scale 1 的像素）；词里每个字的位置（对不上的是 null，空白没有） */
export interface Word {
  text: string
  left: number
  width: number
  chars?: (Box | null)[]
}

/**
 * 一个 span 拆成词和空白：词从它第一个字的左边到最后一个字的右边（PDF 两端对齐、字距调整多出来的宽都在词和词之间，不摊进字里），
 * 空白从前一个词的右边到下一个词的左边。对上的字不到八成、有词一个字都没对上、或者词是从右往左排的，返回 null（这一块照原样）。
 */
export function words(text: string, boxes: (Box | null)[]): Word[] | null {
  const chars = [...text]
  const solid = chars.filter((c) => !/\s/.test(c)).length
  const known = boxes.filter(Boolean).length
  if (!solid || known < solid * 0.8) return null
  const out: { text: string; blank: boolean; chars: (Box | null)[] }[] = []
  let i = 0
  for (const m of text.matchAll(/\S+|\s+/g)) {
    const n = [...m[0]].length
    out.push({ text: m[0], blank: !m[0].trim(), chars: boxes.slice(i, i + n) })
    i += n
  }
  const res: Word[] = []
  const edge = (w: (typeof out)[number]): [number, number] | null => {
    const bs = w.chars.filter((b): b is Box => !!b)
    const first = bs[0]
    const last = bs[bs.length - 1]
    return first && last && last.x1 > first.x0 ? [first.x0, last.x1] : null
  }
  for (const [k, w] of out.entries()) {
    if (!w.blank) {
      const e = edge(w)
      const prev = res[res.length - 1]
      if (!e || (prev && e[0] < prev.left)) return null
      res.push({ text: w.text, left: e[0], width: e[1] - e[0], chars: w.chars })
      continue
    }
    const prev = res[res.length - 1]
    const nx = out.slice(k + 1).find((x) => !x.blank)
    const next = nx ? edge(nx) : null
    const left = prev ? prev.left + prev.width : (next?.[0] ?? 1) - 1
    const right = next ? next[0] : left + 1
    res.push({ text: w.text, left, width: Math.max(0.01, right - left) })
  }
  return res
}

// 词里的字比真实位置偏多少（PDF 点，常见的缩放下不到半个像素）以上，就把这个词拆成一个字一个 span
const SPLIT_PT = 0.2
// 量字宽用的画布：按 100px 量，换成字高的倍数（和缩放比例无关）
const REF = 100
let measureCtx: CanvasRenderingContext2D | null = null

/**
 * 文字层每个 span（pdf.js 一个文字块一个，多半是一整行）里面按词（和词之间的空白）分成小块，每块的宽是画面上那个词真正的宽，
 * 块里的字横向拉到这个宽（glyphs 是 glyphBoxes 的结果，pageWidth 是 scale 1 的页宽）。外面那个 span 不动（还是一行一个，
 * 文字、先后、位置都照旧，别处按行找字、框字照旧），只是不再整体拉伸。宽按字高的倍数（em）写、拉伸用画布量的字宽算
 * （和文字层同一个字体），换缩放比例不用重算，也不读页面排版（不卡）。词里的字照这个拉伸还偏 SPLIT_PT 以上的
 * （文字层的字体和 PDF 的字宽表不一样），这个词再按字分块。返回对齐了几个 span（对不上的照原样）。
 */
export function fitTextLayer(container: HTMLElement, glyphs: GlyphBox[], pageWidth: number): number {
  const spans = [...container.querySelectorAll<HTMLElement>('span:not(.markedContent)')].filter((s) => s.firstChild?.nodeType === 3 && s.childNodes.length === 1)
  const boxes = matchSpans(
    spans.map((s) => s.textContent ?? ''),
    glyphs
  )
  measureCtx ??= document.createElement('canvas').getContext('2d')
  const ctx = measureCtx
  if (!ctx) return 0
  let fitted = 0
  spans.forEach((span, i) => {
    if (span.style.getPropertyValue('--rotate')) return
    const ws = words(span.textContent ?? '', boxes[i] ?? [])
    const fontHeight = parseFloat(span.style.getPropertyValue('--font-height'))
    if (!ws?.length || !fontHeight) return
    ctx.font = `${REF}px ${span.style.fontFamily}`
    // 不拉伸时这段字多宽（scale 1 的像素）
    const wide = (t: string): number => (ctx.measureText(t).width / REF) * fontHeight
    // 一块：外层占住它该有的宽（em，跟着字号走），里层的字横向拉到它真正的宽
    const block = (text: string, room: number, ink: number): HTMLElement => {
      const outer = document.createElement('span')
      outer.className = 'tf'
      outer.style.cssText = `position:static;display:inline-block;white-space:pre;font-size:inherit;transform:none;width:${(room / fontHeight).toFixed(5)}em`
      const inner = document.createElement('span')
      inner.className = 'tf'
      const w = wide(text)
      inner.style.cssText = `position:static;display:inline-block;white-space:pre;font-size:inherit;transform-origin:0 0;transform:scaleX(${w > 0 ? ink / w : 1})`
      inner.textContent = text
      outer.append(inner)
      return outer
    }
    const parts = ws.flatMap((w, k) => {
      const room = (ws[k + 1]?.left ?? w.left + w.width) - w.left
      const cs = w.chars
      const all = [...w.text]
      if (cs && all.length > 1 && cs.every(Boolean)) {
        const sx = w.width / Math.max(1e-6, wide(w.text))
        const off = all.some((_, j) => Math.abs(w.left + wide(all.slice(0, j).join('')) * sx - cs[j]!.x0) > SPLIT_PT)
        if (off)
          return all.map((c, j) => {
            const b = cs[j]!
            const next = j + 1 < all.length ? cs[j + 1]!.x0 : w.left + room
            return block(c, next - b.x0, b.x1 - b.x0)
          })
      }
      return [block(w.text, room, w.width)]
    })
    span.style.left = `${((100 * ws[0]!.left) / pageWidth).toFixed(4)}%`
    span.style.transform = 'scale(var(--min-font-size-inv))'
    span.replaceChildren(...parts)
    fitted++
  })
  return fitted
}

/** 一个字和它在屏幕上的方框 */
export interface CharBox {
  c: string
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * 框一块取框里的字（画布笔记 PdfTab、ParaRead PdfView 共用，2026-12-13 定）：字的中心在框里才算，框边只压着一点（中心在框外）的字不取，
 * 和 Acrobat、预览的框选一样。lines 是按先后排好的文字块（一行一个），每块里的字按先后；一块里取到的字连着的接在一起，
 * 中间隔着没取的字就空一格，块和块之间空一格。
 */
export function charsInBox(lines: CharBox[][], box: { left: number; top: number; right: number; bottom: number }): string {
  const out: string[] = []
  for (const line of lines) {
    let run = ''
    let gap = false
    for (const ch of line) {
      const cx = (ch.left + ch.right) / 2
      const cy = (ch.top + ch.bottom) / 2
      const inside = ch.right > ch.left && cx > box.left && cx < box.right && cy > box.top && cy < box.bottom
      if (inside) {
        if (gap && run) run += ' '
        run += ch.c
        gap = false
      } else if (run) gap = true
    }
    if (run) out.push(run)
  }
  return out.join(' ').replace(/\s+/g, ' ').trim()
}

/** 文字层里框（屏幕坐标）里的字：一个文字块一个 span（对齐时加的小块 .tf 不算），量每个字的方框，交给 charsInBox */
export function textInBox(layer: Element, box: { left: number; top: number; right: number; bottom: number }): string {
  const lines: CharBox[][] = []
  for (const span of layer.querySelectorAll<HTMLElement>('span:not(.markedContent):not(.tf)')) {
    const r = span.getBoundingClientRect()
    if (r.right < box.left || r.left > box.right || r.bottom < box.top || r.top > box.bottom) continue
    const line: CharBox[] = []
    const walk = document.createTreeWalker(span, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      for (let i = 0; i < n.data.length; ) {
        const len = (n.data.codePointAt(i) ?? 0) > 0xffff ? 2 : 1
        range.setStart(n, i)
        range.setEnd(n, i + len)
        const b = range.getBoundingClientRect()
        line.push({ c: n.data.slice(i, i + len), left: b.left, top: b.top, right: b.right, bottom: b.bottom })
        i += len
      }
    }
    lines.push(line)
  }
  return charsInBox(lines, box)
}
