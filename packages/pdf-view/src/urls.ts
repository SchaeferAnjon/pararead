/**
 * 从 PDF 页面的字里认网址（2026-12-14 task-blobz，用户「这个网址能不能也变成可点击的状态」）：
 * ParaRead 对照里的译页是 BabelDOC 重新生成的 PDF，原 PDF 的链接注释没带过去，只剩字；很多论文的网址本来也只是字。
 *
 * 认四种：http(s):// 开头的、www. 开头的（补成 https://）、doi:10.…（转成 https://doi.org/…）、arXiv 编号（新的 2101.00001、旧的 hep-th/9901001，转成 https://arxiv.org/abs/…）。
 * 不认：邮箱（@ 前后）、文件名和普通的 a.b 写法（没有 http、www.、doi:、arXiv 开头的一律不认）。
 * 句末的句号逗号、没配对的右括号、引号不算进网址；中文全角标点、汉字不是网址里的字，碰到就停。
 *
 * 跨行：text 里的换行（\n）是行与行的分界。网址正好在行尾断开时看下一行开头那一截像不像网址的后半截，像就拼上（规则见 joins）。
 * 行尾的连字符照留：排版软件（LaTeX 的 url、hyperref）断网址不加连字符，行尾的「-」本来就是网址里的；软连字符（U+00AD）去掉。
 */

export interface UrlHit {
  /** 在 text 里的起止（含跨行拼上的那几截和中间的换行） */
  start: number
  end: number
  /** 点了打开的网址 */
  url: string
}

// 网址里能有的字（RFC 3986 的保留字和非保留字，加 %）；空白、汉字、全角标点都不在里面
const CH = "A-Za-z0-9\\-._~:/?#\\[\\]@!$&'()*+,;=%\\u00ad"
const HEAD = new RegExp(
  [
    // http(s)://，前面不是字母（不认 xhttp://）
    `(?<![A-Za-z])https?://[${CH}]*`,
    // www.，前面不是字母、数字、@、点、斜杠（邮箱 a@www.x.org、网址中间的 www. 不算新开头）
    `(?<![A-Za-z0-9@./])www\\.[${CH}]*`,
    // doi:10.xxxx/…（也认 DOI: 10.… 中间带空格的）
    `(?<![A-Za-z])doi:\\s?10\\.\\d{4,9}/[${CH}]*`,
    // arXiv:2101.00001v2、arXiv 2101.00001、arXiv:hep-th/9901001、arXiv:math.GT/0309136
    `(?<![A-Za-z])arxiv[:\\s]\\s?(?:\\d{4}\\.\\d{4,5}(?:v\\d+)?|[a-z-]+(?:\\.[A-Z]{2})?/\\d{7}(?:v\\d+)?)`
  ].join('|'),
  'gi'
)

/** 网址后半截那一截：只有网址里的字 */
const TAIL = new RegExp(`^[${CH}]+`)

/** 行尾断开的网址要不要拼下一行开头那一截（raw：到行尾为止的原样，next：下一行开头到空白为止） */
function joins(raw: string, next: string): boolean {
  if (!next) return false
  const tail = next.replace(/[.,;:!?'")\]]+$/, '')
  if (!tail) return false
  const last = raw[raw.length - 1]!
  // 只写到 http:// 就断了：后面整段都是
  if (/^https?:\/\/$/i.test(raw)) return true
  // 停在网址中间才会出现的字上（- _ = & ? # % ~ : 软连字符）：后面一定还有
  if (/[-_=&?#%~:­]/.test(last)) return true
  // 停在点上：下一截小写字母或数字开头才是（大写多半是下一句）
  if (last === '.') return /^[a-z0-9]/.test(tail)
  // 停在斜杠上：下一截像路径（带 / . - _ ? = # 或数字），不是一个普通的词（http://psychtoolbox.org/ 后面换行接 and）
  if (last === '/') return /[/.\-_?=#&%0-9]/.test(tail)
  // 停在字母数字上：下一截以 / . ? # 这些开头，或本身带 /，或像域名的后半截（ample.com、ample.com/x）
  return /^[./?#&=%_~-]/.test(tail) || tail.includes('/') || /^[a-z0-9-]+\.[a-z]{2,}(?:[/:?#]|$)/i.test(tail)
}

/** 网址尾巴上不算的：句末标点、引号、没配对的右括号 */
function trimEnd(s: string): string {
  for (;;) {
    const c = s[s.length - 1]
    if (!c) return s
    if (/[.,;:!?'"*­]/.test(c)) s = s.slice(0, -1)
    else if (c === ')' && count(s, '(') < count(s, ')')) s = s.slice(0, -1)
    else if (c === ']' && count(s, '[') < count(s, ']')) s = s.slice(0, -1)
    else return s
  }
}
const count = (s: string, c: string): number => s.split(c).length - 1

/** 认出来的一段字变成能打开的网址；认不成的（只有 http://、www. 后面没有域名）回 null */
function toUrl(s: string): string | null {
  const flat = s.replace(/[\n­]/g, '')
  let m: RegExpMatchArray | null
  if ((m = /^https?:\/\/(.+)$/i.exec(flat))) return /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:\d+)?([/?#]|$)/.test(m[1]!) && /[A-Za-z0-9]/.test(m[1]!) ? flat.replace(/^https?/i, (x) => x.toLowerCase()) : null
  if (/^www\./i.test(flat)) return /^www\.[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/i.test(flat) ? `https://${flat}` : null
  if ((m = /^doi:\s?(10\.\d{4,9}\/.+)$/i.exec(flat))) return `https://doi.org/${m[1]}`
  if ((m = /^arxiv[:\s]\s?(.+)$/i.exec(flat))) return `https://arxiv.org/abs/${m[1]}`
  return null
}

/** text 里认得出的网址，按先后 */
export function findUrls(text: string): UrlHit[] {
  const out: UrlHit[] = []
  HEAD.lastIndex = 0
  for (let m: RegExpExecArray | null; (m = HEAD.exec(text)); ) {
    const start = m.index
    let end = start + m[0].length
    // 正好断在行尾：看下一行开头那一截（中间可以隔几个空格），能拼就拼，一直拼到不再断在行尾
    for (;;) {
      const br = /^[ \t]*\n[ \t]*/.exec(text.slice(end))
      if (!br) break
      const at = end + br[0].length
      const next = TAIL.exec(text.slice(at))?.[0] ?? ''
      if (!joins(text.slice(start, end), next)) break
      end = at + next.length
    }
    const raw = trimEnd(text.slice(start, end))
    // arXiv、doi 只认到编号为止
    const url = toUrl(raw.replace(/[ \t]*\n[ \t]*/g, '\n'))
    HEAD.lastIndex = end
    if (url) out.push({ start, end: start + raw.length, url })
  }
  return out
}
