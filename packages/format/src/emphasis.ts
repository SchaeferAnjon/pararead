/**
 * 加粗、斜体的一串 `*` / `_`、删除线的 `~~` 能不能开、能不能关：全家族只这一份（task-87ztb）。
 *
 * 照 CommonMark 0.31.2 第 6.2 节，按 markdown-cjk-friendly 修订（https://github.com/tats-u/markdown-cjk-friendly ，specification.md）：
 * 原规则里「`**` 前面是标点、后面紧跟字」不算右边界，中文「**下一步：**读」「**一半。**基础」这样写加粗关不上，`**` 原样露出来。
 * 修订只把「标点」换成「非中日韩标点」，再许中日韩字挨着标点：英文的老写法结果不变（`a**"foo"**` 照旧不加粗，`__foo__bar` 照旧不算）。
 * GFM 删除线的 `~` 和 `*` 一样只看左右边界（规范作者的 micromark-extension-cjk-friendly-gfm-strikethrough 同一条修订）：「~~删掉。~~后面」照样出删除线。
 *
 * 各家解析器的适配都调这里：编辑器（Lezer，apps/notes renderer/md-lang.ts）、回答和卡片（md-render 等手写的认法，emphasisPair）、
 * ParaRead 的 micromark（apps/pararead lib/cjk-emphasis.ts）。MeetCaption（纯 JS、公开仓库没有这个包）和 iPad 版各有一份抄本，
 * 对照测试见 test/emphasis.test.ts。
 */

/** `~` 是 GFM 删除线，开关照 `*` 算 */
export type EmphasisMarker = '*' | '_' | '~'

/** 中日韩字（规范 ranges.md 的「CJK characters」，Unicode 18）：东亚宽度 W / F / H 且不是默认显示成 emoji 的，加上谚文 */
const CJK =
  /^[ᄀ-ᇿ₩〈-〉☰-☷⚊-⚏⺀-⺙⺛-⻳⼀-⿕⿰-〾ぁ-ゖ゙-ヿㄅ-ㄯㄱ-ㆎ㆐-㇥㇯-㈞㈠-㉇㉐-ꒌ꒐-꓆ꥠ-ꥼ가-힣ힰ-ퟆퟋ-ퟻ豈-﫿︐-︙︰-﹒﹔-﹦﹨-﹫！-ﾾￂ-ￇￊ-ￏￒ-ￗￚ-ￜ￠-￦￨-￮\u{16fe0}-\u{16fe4}\u{16ff0}-\u{16ff6}\u{17000}-\u{18cda}\u{18cff}-\u{18d20}\u{18d80}-\u{18df2}\u{18e00}-\u{19191}\u{191a0}-\u{191d2}\u{1aff0}-\u{1aff3}\u{1aff5}-\u{1affb}\u{1affd}-\u{1affe}\u{1b000}-\u{1b128}\u{1b132}\u{1b150}-\u{1b152}\u{1b155}\u{1b164}-\u{1b168}\u{1b170}-\u{1b2fb}\u{1d300}-\u{1d356}\u{1d360}-\u{1d376}\u{1f1ae}\u{1f200}\u{1f202}\u{1f210}-\u{1f219}\u{1f21b}-\u{1f22e}\u{1f230}-\u{1f231}\u{1f237}\u{1f23b}\u{1f240}-\u{1f248}\u{1f260}-\u{1f265}\u{1f7da}\u{20000}-\u{3fffd}]/u
/** CommonMark 的 Unicode 标点：P 类和 S 类 */
const PUNCT = /^[\p{P}\p{S}]/u
/** CommonMark 的 Unicode 空白：Zs 类和 Tab、换行、换页、回车 */
const SPACE = /^[\t\n\f\r\p{Zs}]/u

type Side = { space: boolean; punct: boolean; cjk: boolean; ivs: boolean }

const sideOf = (ch: string): Side => (ch ? { space: SPACE.test(ch), punct: PUNCT.test(ch), cjk: CJK.test(ch), ivs: false } : { space: true, punct: false, cjk: false, ivs: false })

/** 记号前面那个字：跳过一个异体字选择符（U+FE00–FE0E，「字＋选择符」照前一个字算）；汉字异体字选择符（U+E0100–E01EF）单算 */
function before(text: string): Side {
  const cps = Array.from(text.slice(-4))
  const last = cps[cps.length - 1] ?? ''
  const cp = last.codePointAt(0) ?? 0
  if (cp >= 0xe0100 && cp <= 0xe01ef) return { space: false, punct: false, cjk: false, ivs: true }
  if (cp >= 0xfe00 && cp <= 0xfe0e) {
    const base = cps[cps.length - 2] ?? ''
    // 弯引号加 U+FE01 是全角写法，算中日韩标点
    if (cp === 0xfe01 && /^[‘’“”]$/.test(base)) return { space: false, punct: true, cjk: true, ivs: false }
    return sideOf(base)
  }
  return sideOf(last)
}

/**
 * 一串 `*`、`_` 或 `~` 能不能开、能不能关。
 * `pre` 是这串记号前面的字（只看最后一两个字，传整行或最后几个字都行），`post` 是后面的字（只看第一个）；空串是行首、行尾。
 */
export function emphasisFlags(pre: string, post: string, marker: EmphasisMarker): { open: boolean; close: boolean } {
  const b = before(pre)
  const a = sideOf(Array.from(post.slice(0, 2))[0] ?? '')
  const bNonCjkPunct = b.punct && !b.cjk
  const aNonCjkPunct = a.punct && !a.cjk
  const left = !a.space && (!aNonCjkPunct || b.space || bNonCjkPunct || b.cjk || b.ivs)
  const right = !b.space && (!bNonCjkPunct || a.space || aNonCjkPunct || a.cjk)
  if (marker !== '_') return { open: left, close: right }
  return { open: left && (!right || b.punct), close: right && (!left || a.punct) }
}

/**
 * 手写的认法（md-render 这类先用正则找出 `**…**`、`~~…~~` 的）问一句：`s` 里 from 起的 n 个记号能开、to 之前的 n 个能关，才算一对。
 * 前后紧挨着的同一种记号算进这一串（`***a***` 里的 `**` 看的是整串外面的字）。
 */
export function emphasisPair(s: string, from: number, to: number, n: number): boolean {
  const m = s[from] as EmphasisMarker
  let a = from
  while (a > 0 && s[a - 1] === m) a--
  let z = to
  while (z < s.length && s[z] === m) z++
  return emphasisFlags(s.slice(Math.max(0, a - 4), a), s.slice(from + n, from + n + 2), m).open && emphasisFlags(s.slice(Math.max(0, to - n - 4), to - n), s.slice(z, z + 2), m).close
}
