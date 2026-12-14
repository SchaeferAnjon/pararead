// 测网址能点用的两页 PDF（links.tsx、urls.ts，task-blobz）：手写 PDF 结构，不依赖别的库；画布笔记和 ParaRead 的端到端都用它。
//   第 1 页：正文里一个括号包着的网址（照用户那篇的 Psychtoolbox），一行字「project website」带 PDF 自带的网址链接（链接注释），一个邮箱、两个文件名（不该认）
//   第 2 页：只有字的网址：www.、doi:、arXiv 编号，和一个在行尾斜杠处断开、下一行接着写的网址
// links: false 时不带链接注释（照 BabelDOC 重新生成的译页：链接没带过去，只剩字）。
export const LINKS = {
  psych: 'http://psychtoolbox.org/',
  site: 'https://example.org/ascertain-code',
  wrapped: 'https://github.com/example/ascertain-toolkit/releases',
  www: 'https://www.example.com/data',
  doi: 'https://doi.org/10.1109/TAFFC.2016.2625250',
  arxiv: 'https://arxiv.org/abs/2101.00001'
}

const PAGES = [
  {
    title: 'Links Sample',
    lines: [
      'Stimuli were presented with Psychtoolbox (http://psychtoolbox.org/) on a 24-inch screen.',
      'The analysis code is described on the',
      'project website.',
      'Contact: someone@example.org. Data files are data.csv and main.py.'
    ],
    // 第 3 行整行带链接
    link: { line: 2, chars: 'project website'.length, url: LINKS.site }
  },
  {
    title: 'Plain Text Links',
    lines: [
      'Data are available at www.example.com/data, see doi:10.1109/TAFFC.2016.2625250',
      'and arXiv:2101.00001. The toolkit is at https://github.com/example/',
      'ascertain-toolkit/releases for download.'
    ]
  }
]

const W = 612
const H = 792
const SIZE = 12
const esc = (s) => s.replace(/[\\()]/g, (c) => '\\' + c)
/** 第 n 行的基线（左下角量） */
export const baseline = (k) => H - 150 - k * 22

export function linksPdf({ links = true } = {}) {
  const objs = []
  const add = (o) => (objs.push(o), objs.length)
  const catalog = add('')
  const pagesObj = add('')
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  const times = add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>')
  const kids = []
  for (const p of PAGES) {
    let s = `BT /F1 22 Tf 72 ${H - 96} Td (${esc(p.title)}) Tj ET\n`
    p.lines.forEach((l, k) => (s += `BT /F2 ${SIZE} Tf 72 ${baseline(k)} Td (${esc(l)}) Tj ET\n`))
    const content = add(`<< /Length ${Buffer.byteLength(s, 'latin1')} >>\nstream\n${s}endstream`)
    let annots = ''
    if (links && p.link) {
      // 字宽照 Times 平均半个字号估，宁宽勿窄
      const y = baseline(p.link.line)
      const a = add(`<< /Type /Annot /Subtype /Link /Rect [71 ${y - 3} ${72 + p.link.chars * SIZE * 0.47} ${y + SIZE - 1}] /Border [0 0 0] /A << /S /URI /URI (${esc(p.link.url)}) >> >>`)
      annots = ` /Annots [${a} 0 R]`
    }
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${bold} 0 R /F2 ${times} 0 R >> >> /Contents ${content} 0 R${annots} >>`))
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offs = []
  objs.forEach((o, i) => {
    offs.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}
