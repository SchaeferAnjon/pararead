// 端到端用的样本论文（仓库自带，不依赖谁电脑上的论文）：两篇虚构的英文论文，内容是这里写的、版权归本仓库，照 GPL 一起发。
//   paper-a.pdf：双栏 4 页，有标题、作者、摘要、编号的小节（1 INTRODUCTION …）、正文里的引用 [1] 带跳到参考文献的链接、
//                两个公式（带编号）、一张图（Fig. 1）、一张表（TABLE I）、参考文献
//   paper-b.pdf：单栏 2 页的短文，另一个题目（要两篇的脚本用它）
// 改了内容重新生成：node scripts/e2e/sample/make.mjs，然后重录假 MinerU 的输出（见 sample/README.md）。
// 字宽照 Times-Roman 的 AFM 算（标准 14 种字体不嵌进 PDF），一行一段字、两端对齐（Tw）；引用 [1] 的链接框按同样的宽算。
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { A, B } from './text.mjs'

const W = 612
const H = 792

/** Times-Roman 的字宽（AFM，千分之一 em）；粗体、斜体按 1.08 倍算，宁宽勿窄 */
const AFM = {
  ' ': 250, '!': 333, '"': 408, '#': 500, $: 500, '%': 833, '&': 778, "'": 333, '(': 333, ')': 333, '*': 500, '+': 564, ',': 250, '-': 333, '.': 250, '/': 278,
  ':': 278, ';': 278, '<': 564, '=': 564, '>': 564, '?': 444, '@': 921, '[': 333, '\\': 278, ']': 333, '^': 469, _: 500, '`': 333, '{': 480, '|': 200, '}': 480, '~': 541,
  A: 722, B: 667, C: 667, D: 722, E: 611, F: 556, G: 722, H: 722, I: 333, J: 389, K: 722, L: 611, M: 889, N: 722, O: 722, P: 556, Q: 722, R: 667, S: 556, T: 611, U: 722, V: 722, W: 944, X: 722, Y: 722, Z: 611,
  a: 444, b: 500, c: 444, d: 500, e: 444, f: 333, g: 500, h: 500, i: 278, j: 278, k: 500, l: 278, m: 778, n: 500, o: 500, p: 500, q: 500, r: 333, s: 389, t: 278, u: 500, v: 500, w: 722, x: 500, y: 500, z: 444
}
const width = (s, size, font = 'F1') => ([...s].reduce((a, c) => a + (AFM[c] ?? (/[0-9]/.test(c) ? 500 : 600)), 0) / 1000) * size * (font === 'F1' ? 1 : 1.08)
const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`)

class Page {
  constructor() {
    this.ops = []
    this.links = [] // { rect, ref }
  }
  text(x, y, s, font = 'F1', size = 10) {
    this.ops.push(`BT /${font} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${esc(s)}) Tj ET`)
  }
  line(x1, y1, x2, y2, w = 0.6) {
    this.ops.push(`${w} w ${x1} ${y1} m ${x2} ${y2} l S`)
  }
  image(name, x, y, w, h) {
    this.ops.push(`q ${w} 0 0 ${h} ${x} ${y} cm /${name} Do Q`)
  }
}

/**
 * 排一篇：blocks 依次往下排，左栏满了换右栏，右栏满了换页。
 * 块：{ h: '1 INTRODUCTION' } 小节标题；{ p: '正文…' } 段落；{ eq: [...片段], n: 1 } 公式；{ fig: 说明 } 图；{ table: { cap, rows } } 表；
 *     { refs: ['[1] …'] } 参考文献；整页宽的标题区由 head 给。
 */
function layout(doc) {
  const pages = []
  // 左右页边距默认 54 点；画布笔记读 PDF 的标记测试要窄边距的一份（margin: 24，像 IEEE 期刊的下载版）
  const m = doc.margin ?? 54
  const cols = doc.columns === 1 ? [[m, W - m]] : [[m, 300], [312, W - m]]
  let page
  let col = 0
  let y = 0
  const top = H - 60
  const bottom = 64
  const refTargets = {} // '1' → { page, y }
  const newPage = () => {
    page = new Page()
    pages.push(page)
    col = 0
    y = top
    page.text(W / 2 - 6, 36, String(pages.length), 'F1', 9)
  }
  newPage()
  // 标题区（整页宽）
  for (const [i, t] of doc.title.entries()) {
    page.text(W / 2 - width(t, 18, 'F2') / 2, y - 8 - i * 22, t, 'F2', 18)
  }
  y -= 14 + doc.title.length * 22
  page.text(W / 2 - width(doc.authors, 11) / 2, y, doc.authors, 'F1', 11)
  y -= 14
  page.text(W / 2 - width(doc.affil, 9, 'F3') / 2, y, doc.affil, 'F3', 9)
  y -= 30
  const colTop = y

  const [x0, x1] = [() => cols[col][0], () => cols[col][1]]
  const need = (h) => {
    if (y - h >= bottom) return
    if (col + 1 < cols.length) {
      col++
      y = pages.length === 1 ? colTop : top
    } else {
      newPage()
    }
  }
  const words = (s, size, font, gap = 0, cite = true) => {
    const ws = s.split(/\s+/).filter(Boolean)
    const sp = width(' ', size, font)
    const lines = []
    let cur = []
    let w = 0
    for (const word of ws) {
      const ww = width(word, size, font)
      const room = x1() - x0() - (lines.length ? 0 : gap)
      if (cur.length && w + sp + ww > room) {
        lines.push(cur)
        cur = []
        w = 0
      }
      w += (cur.length ? sp : 0) + ww
      cur.push(word)
    }
    if (cur.length) lines.push(cur)
    for (const [li, line] of lines.entries()) {
      need(size * 1.25)
      const x = x0() + (li === 0 ? gap : 0)
      const text = line.join(' ')
      // 两端对齐：除了最后一行，多出来的宽平分到词间（Tw）
      const tw = li < lines.length - 1 && line.length > 1 ? (x1() - x - width(text, size, font)) / (line.length - 1) : 0
      page.ops.push(`BT /${font} ${size} Tf ${tw.toFixed(3)} Tw ${x.toFixed(2)} ${(y - size).toFixed(2)} Td (${esc(text)}) Tj ET`)
      let wx = x
      for (const word of line) {
        const m = cite && /^\[(\d+)\][.,;:]?$/.exec(word)
        if (m) page.links.push({ rect: [wx - 1, y - size - 2, wx + width(`[${m[1]}]`, size, font) + 1, y + 1], ref: m[1] })
        wx += width(word, size, font) + sp + tw
      }
      y -= size * 1.25
    }
  }
  for (const b of doc.blocks) {
    if (b.abstract) {
      need(24)
      page.text(x0(), y - 9, 'Abstract', 'F2', 9)
      y -= 2
      words(b.abstract, 9, 'F2', width('Abstract ', 9, 'F2'), false)
      y -= 8
    } else if (b.h) {
      need(30)
      y -= 6
      page.text(x0(), y - 10, b.h, 'F2', 10)
      y -= 18
    } else if (b.p) {
      words(b.p, 10, 'F1', 10)
      y -= 4
    } else if (b.eq) {
      need(30)
      y -= 6
      const total = b.eq.reduce((a, [s, font, size = 11]) => a + width(s, size, font), 0)
      let x = (x0() + x1()) / 2 - total / 2
      for (const [s, font, size = 11, rise = 0] of b.eq) {
        page.ops.push(`BT /${font} ${size} Tf ${rise} Ts ${x.toFixed(2)} ${(y - 12).toFixed(2)} Td (${esc(s)}) Tj ET`)
        x += width(s, size, font)
      }
      page.text(x1() - 18, y - 12, `(${b.n})`, 'F1', 10)
      y -= 26
    } else if (b.fig) {
      need(150)
      const w = x1() - x0() - 20
      page.image('Im1', x0() + 10, y - 118, w, 112)
      y -= 128
      words(b.fig, 9, 'F1', 0, false)
      y -= 8
    } else if (b.table) {
      const rows = b.table.rows
      need(26 + rows.length * 14 + 10)
      words(b.table.cap, 9, 'F1', 0, false)
      y -= 4
      const cx = [x0(), x0() + 96, x0() + 150, x0() + 200, x1()]
      page.line(cx[0], y, cx[4], y)
      for (const [ri, r] of rows.entries()) {
        r.forEach((c, ci) => page.text(cx[ci] + 4, y - 11, c, ri === 0 ? 'F2' : 'F1', 9))
        y -= 14
        if (ri === 0) page.line(cx[0], y, cx[4], y, 0.4)
      }
      page.line(cx[0], y, cx[4], y)
      y -= 12
    } else if (b.refs) {
      need(30)
      y -= 6
      page.text(x0(), y - 10, 'REFERENCES', 'F2', 10)
      y -= 18
      for (const r of b.refs) {
        need(12)
        refTargets[/^\[(\d+)\]/.exec(r)[1]] = { page: pages.length - 1, y: y + 2 }
        words(r, 8.5, 'F1', 0, false)
        y -= 2
      }
    }
  }
  // 参考文献表里没有的编号（cite-jump.mjs 拿掉一条做「未找到」那一篇）不带链接
  for (const p of pages) p.links = p.links.filter((l) => refTargets[l.ref])
  return { pages, refTargets }
}

/** 一张图：柱状图的样子（RGB，Flate 压缩） */
function chart() {
  const w = 240
  const h = 112
  const px = Buffer.alloc((w * 3 + 1) * h)
  const bars = [0.35, 0.62, 0.48, 0.81, 0.7, 0.92]
  for (let yy = 0; yy < h; yy++) {
    px[yy * (w * 3 + 1)] = 0
    for (let xx = 0; xx < w; xx++) {
      const o = yy * (w * 3 + 1) + 1 + xx * 3
      let c = [250, 250, 250]
      const bi = Math.floor((xx - 12) / 38)
      const inBar = bi >= 0 && bi < bars.length && (xx - 12) % 38 < 26 && h - yy < bars[bi] * (h - 10)
      if (inBar) c = bi % 2 ? [70, 110, 180] : [230, 140, 60]
      if (yy === h - 4 || xx === 6) c = [40, 40, 40]
      px[o] = c[0]
      px[o + 1] = c[1]
      px[o + 2] = c[2]
    }
  }
  return { w, h, data: deflateSync(px) }
}

function pdf(doc) {
  const { pages, refTargets } = layout(doc)
  const img = chart()
  const objs = []
  const add = (s) => (objs.push(s), objs.length)
  const catalog = add('')
  const pagesObj = add('')
  const fonts = {
    F1: add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>'),
    F2: add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>'),
    F3: add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic /Encoding /WinAnsiEncoding >>'),
    F4: add('<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>')
  }
  const imgObj = { n: add(null), img }
  const pageIds = pages.map(() => add(''))
  const contentIds = pages.map(() => add(''))
  const annotIds = pages.map((p) => p.links.map(() => add('')))
  const info = add(`<< /Title (${esc(doc.title.join(' '))}) /Author (${esc(doc.authors)}) /Producer (ParaRead e2e sample) >>`)
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] /Count ${pages.length} >>`
  const fontRes = Object.entries(fonts).map(([k, v]) => `/${k} ${v} 0 R`).join(' ')
  pages.forEach((p, i) => {
    const annots = annotIds[i].length ? ` /Annots [${annotIds[i].map((a) => `${a} 0 R`).join(' ')}]` : ''
    objs[pageIds[i] - 1] = `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << ${fontRes} >> /XObject << /Im1 ${imgObj.n} 0 R >> >> /Contents ${contentIds[i]} 0 R${annots} >>`
    const stream = p.ops.join('\n')
    objs[contentIds[i] - 1] = `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`
    p.links.forEach((l, j) => {
      const t = refTargets[l.ref]
      objs[annotIds[i][j] - 1] = `<< /Type /Annot /Subtype /Link /Rect [${l.rect.map((v) => v.toFixed(2)).join(' ')}] /Border [0 0 0] /Dest [${pageIds[t.page]} 0 R /XYZ 40 ${t.y.toFixed(2)} 0] >>`
    })
  })
  const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')]
  let len = chunks[0].length
  const offs = []
  objs.forEach((o, i) => {
    offs.push(len)
    let b
    if (o === null) {
      const head = `${i + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${img.w} >> /Length ${img.data.length} >>\nstream\n`
      b = Buffer.concat([Buffer.from(head, 'latin1'), img.data, Buffer.from('\nendstream\nendobj\n', 'latin1')])
    } else b = Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, 'latin1')
    chunks.push(b)
    len += b.length
  })
  const xref = len
  chunks.push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1'))
  return Buffer.concat(chunks)
}

/** 照 text.mjs 那种写法的任意一篇（cite-jump.mjs 拿 A 改一处做变体） */
export const makePaper = (doc) => pdf(doc)
/** 同一篇，页边距能改（opts.margin，点） */
export const makeA = (opts = {}) => pdf({ ...A, ...opts })
export const makeB = () => pdf(B)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = fileURLToPath(new URL('.', import.meta.url))
  writeFileSync(`${dir}/paper-a.pdf`, makeA())
  writeFileSync(`${dir}/paper-b.pdf`, makeB())
  console.log(`写好 ${dir}paper-a.pdf、paper-b.pdf`)
}
