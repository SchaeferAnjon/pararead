// task-r79us：笔记链接带括号、从库根写的路径也能点开。用户库里 AI 写的两条（文件名、文件夹层级照用户库编的）：
// [P1 机器学习的应用](剪藏/视频/P1%20机器学习的应用【…Specialization(超爽中英!)】.md) 写在《项目/study project 2/…》里，
// 以前在第一个「)」断成半截路径，又按这篇的文件夹认相对路径，点了「库中未找到」。
import { describe, expect, it } from 'vitest'
import { canonLinks, citeOf, citeOfWiki } from '../src/cite'
import { findLinked, imageOnly, mdDest, mdLinkAt, mdLinks, parseMdLink, stripMdLinks, wikiTargetOf } from '../src/note-link'

const P1 = '剪藏/视频/P1 机器学习的应用【2024公认最好的 吴恩达机器学习 教程 Machine Learning Specialization(超爽中英!)】.md'
const P43 = '剪藏/视频/(强推 双字)最新吴恩达机器学习Deeplearning.ai课程 P43 第二课 第一周1.1 欢迎.md'
const SVM = '项目/study project 2/【SVM支持向量机】吴恩达大佬带你啃透机器学习支持向量机 P1 81优化目标.md'
const P1_RAW = '[P1 机器学习的应用](剪藏/视频/P1%20机器学习的应用【2024公认最好的%20吴恩达机器学习%20教程%20Machine%20Learning%20Specialization(超爽中英!)】.md)'
const P43_RAW = '[第二课 1.1 欢迎](剪藏/视频/(强推%20双字)最新吴恩达机器学习Deeplearning.ai课程%20P43%20第二课%20第一周1.1%20欢迎.md)'
const FILES = [
  P1,
  P43,
  SVM,
  '课程/（全角）括号.md',
  '课程/[方括号] 笔记.md',
  '课程/线代/第3讲 笔记.md',
  '课程/线代/书.md',
  '阅读/书.md',
  '日记/书.md',
  '(开头括号).md',
  '中间(括号)名字.md',
  '末尾(括号).md',
]

describe('parseMdLink / mdLinks：照 CommonMark 认链接目标', () => {
  it('用户那两条：目标里成对的半角括号不断开，整条认出来', () => {
    const line = `你库里剪过的新版有 ${P1_RAW} 和 ${P43_RAW}，可以先看着。`
    const ls = mdLinks(line)
    expect(ls.map((l) => l.text)).toEqual(['P1 机器学习的应用', '第二课 1.1 欢迎'])
    expect(decodeURIComponent(ls[0]!.dest)).toBe(P1)
    expect(decodeURIComponent(ls[1]!.dest)).toBe(P43)
    expect(line.slice(ls[0]!.from, ls[0]!.to)).toBe(P1_RAW)
    expect(line.slice(ls[1]!.to)).toBe('，可以先看着。')
  })
  it('括号在开头、中间、.md 前；不成对的括号不认；外面再包一层括号也对', () => {
    expect(parseMdLink('[a]((开头括号).md)', 0)?.dest).toBe('(开头括号).md')
    expect(parseMdLink('[a](中间(括号)名字.md)', 0)?.dest).toBe('中间(括号)名字.md')
    expect(parseMdLink('[a](末尾(括号).md)', 0)?.dest).toBe('末尾(括号).md')
    expect(parseMdLink('[a](半个(括号.md)', 0)).toBeNull()
    const wrapped = '(见 [a](末尾(括号).md))'
    const m = mdLinks(wrapped)[0]!
    expect(wrapped.slice(m.from, m.to)).toBe('[a](末尾(括号).md)')
  })
  it('<尖括号写法>、反斜杠转义的括号、"标题"、全角括号、【】、直接写空格的 .md 路径', () => {
    expect(parseMdLink('[a](<剪藏/视频/P1 机器学习(超爽).md>)', 0)?.dest).toBe('剪藏/视频/P1 机器学习(超爽).md')
    expect(parseMdLink('[a](半个\\(括号.md)', 0)?.dest).toBe('半个(括号.md')
    expect(parseMdLink('[a](课程/x.md "看这篇")', 0)).toMatchObject({ dest: '课程/x.md', title: '看这篇' })
    expect(parseMdLink('[a](课程/（全角）括号.md)', 0)?.dest).toBe('课程/（全角）括号.md')
    expect(parseMdLink('[a](剪藏/【SVM】笔记.md)', 0)?.dest).toBe('剪藏/【SVM】笔记.md')
    expect(parseMdLink('[a](课程/线代/第3讲 笔记.md#定义)', 0)?.dest).toBe('课程/线代/第3讲 笔记.md#定义')
    // 网址里直接写空格的不认（不是库里的文件）
    expect(parseMdLink('[a](https://x.com/a b)', 0)).toBeNull()
  })
  it('图、[[双链]] 不当 [字](目标)；字里成对的方括号；mdLinkAt 认光标在哪一条上', () => {
    const line = '![图](附件/a(1).png) [[课程/x]] [字[1]](b.md)'
    const ls = mdLinks(line)
    expect(ls.map((l) => [l.image, l.text, l.dest])).toEqual([
      [true, '图', '附件/a(1).png'],
      [false, '字[1]', 'b.md'],
    ])
    expect(mdLinkAt(P1_RAW, P1_RAW.length - 3)?.text).toBe('P1 机器学习的应用')
    expect(mdLinkAt('前面 [a](b.md) 后面', 1)).toBeNull()
  })
})

describe('findLinked：相对路径 → 库根 → 按文件名找最近的', () => {
  it('用户那两条：写在子文件夹的笔记里、从库根写的路径，%20 编码过，能找到', () => {
    for (const [raw, want] of [
      [P1_RAW, P1],
      [P43_RAW, P43],
    ] as const) {
      const dest = mdLinks(raw)[0]!.dest
      expect(findLinked(FILES, SVM, dest)).toBe(want)
      expect(citeOf(dest, { base: SVM, root: '/库', files: FILES })).toEqual({ kind: 'note', path: want })
    }
  })
  it('相对路径（../）、只写文件名、不带 .md、大小写不同、「/」开头从库根写', () => {
    expect(findLinked(FILES, '课程/线代/某篇.md', '../（全角）括号.md')).toBe('课程/（全角）括号.md')
    expect(findLinked(FILES, '课程/线代/某篇.md', '第3讲 笔记')).toBe('课程/线代/第3讲 笔记.md')
    expect(findLinked(FILES, '', 'P1 机器学习的应用【2024公认最好的 吴恩达机器学习 教程 Machine Learning Specialization(超爽中英!)】')).toBe(P1)
    expect(findLinked(FILES, SVM, '视频/(强推%20双字)最新吴恩达机器学习Deeplearning.ai课程%20P43%20第二课%20第一周1.1%20欢迎')).toBe(P43)
    expect(findLinked(FILES, '', '课程/[方括号] 笔记.md')).toBe('课程/[方括号] 笔记.md')
    expect(findLinked(FILES, '', '课程/线代/第3讲 笔记.MD')).toBe('课程/线代/第3讲 笔记.md')
    expect(findLinked(FILES, SVM, '/剪藏/视频/P1 机器学习的应用【2024公认最好的 吴恩达机器学习 教程 Machine Learning Specialization(超爽中英!)】.md')).toBe(P1)
  })
  it('同名几篇：同一个文件夹的先，再按共同的上层文件夹、路径短的；一样近时引用不猜、嵌图照字母挑', () => {
    expect(findLinked(FILES, '课程/线代/某篇.md', '书.md', { ties: 'none' })).toBe('课程/线代/书.md')
    expect(findLinked(FILES, '阅读/某篇.md', '书', { ties: 'none' })).toBe('阅读/书.md')
    expect(findLinked(FILES, '课程/某篇.md', '书', { ties: 'none' })).toBe('课程/线代/书.md')
    expect(findLinked(FILES, '', '书.md', { ties: 'none' })).toBeNull()
    expect(findLinked(FILES, '', '书.md', { ties: 'first' })).toBe('日记/书.md')
    expect(citeOfWiki('书', { base: '阅读/x.md', root: '/库', files: FILES })).toEqual({ kind: 'note', path: '阅读/书.md' })
  })
  it('真不存在的、库外的绝对路径：找不到', () => {
    expect(findLinked(FILES, SVM, '剪藏/视频/没有这篇.md')).toBeNull()
    expect(findLinked(FILES, SVM, '/Users/me/别处/书.md')).toBeNull()
    expect(citeOf('剪藏/视频/没有这篇.md', { base: SVM, root: '/库', files: FILES }, '没有这篇')).toEqual({ kind: 'missing', label: '没有这篇' })
  })
})

describe('wikiTargetOf / canonLinks：AI 写的链接改成 [[双链]]', () => {
  it('名字全库唯一写名字；同名的带文件夹，带到唯一为止', () => {
    expect(wikiTargetOf(P1, FILES)).toBe(P1.slice('剪藏/视频/'.length, -3))
    expect(wikiTargetOf('阅读/书.md', FILES)).toBe('阅读/书')
    expect(wikiTargetOf('课程/线代/书.md', FILES)).toBe('线代/书')
  })
  it('用户那两条改成双链，字留作别名；找不到的照原样并记下；网址、PDF、代码里的、以前就在的不动', () => {
    const ctx = { base: SVM, root: '/库', files: FILES }
    const text = [`新版有 ${P1_RAW} 和 ${P43_RAW}。`, '', '- [没有这篇](剪藏/视频/没有这篇.md)', '- [网页](https://example.com/a_(b))', '- `[代码](课程/线代/第3讲 笔记.md)`', '- [定义](课程/线代/第3讲%20笔记.md#定义)', '- [旧的](课程/线代/书.md)'].join('\n')
    const r = canonLinks(text, ctx, (raw) => raw === '[旧的](课程/线代/书.md)')
    expect(r.fixed).toBe(3)
    expect(r.text.split('\n')).toEqual([
      `新版有 [[${P1.slice(6, -3)}|P1 机器学习的应用]] 和 [[${P43.slice(6, -3)}|第二课 1.1 欢迎]]。`,
      '',
      '- [没有这篇](剪藏/视频/没有这篇.md)',
      '- [网页](https://example.com/a_(b))',
      '- `[代码](课程/线代/第3讲 笔记.md)`',
      '- [[第3讲 笔记#定义|定义]]',
      '- [旧的](课程/线代/书.md)',
    ])
    expect(r.missing).toEqual([{ label: '没有这篇', href: '剪藏/视频/没有这篇.md' }])
    // 改出来的双链照同一套找法认回原来那篇
    for (const m of r.text.matchAll(/\[\[([^\]]+)\]\]/g)) expect(citeOfWiki(m[1]!, ctx).kind).toBe('note')
  })
  it('几行、块、命令行的「路径:行号」写法：换成 #L…、#^… 留着', () => {
    const ctx = { base: '', root: '/库', files: FILES }
    expect(canonLinks('[两行](课程/线代/第3讲%20笔记.md#L3-L4) [块](课程/线代/第3讲 笔记.md#^b7) [一行](课程/线代/第3讲 笔记.md:12)', ctx).text).toBe('[[第3讲 笔记#L3-L4|两行]] [[第3讲 笔记#^b7|块]] [[第3讲 笔记#L12|一行]]')
  })
  it('全对的、没有链接的：原样返回同一个字符串', () => {
    const t = '只有 [[第3讲 笔记]] 和字。'
    expect(canonLinks(t, { base: '', root: '/库', files: FILES }).text).toBe(t)
  })
})

describe('挪动时改链接（remapLinks）也照这一套认', () => {
  it('目标里带括号的跟着挪；带图的链接里面那张图也跟着挪；没挪的一个字不动', async () => {
    const { remapLinks } = await import('../src/move-links')
    const text = '看 [P1](剪藏/视频/P1(超爽).md) 和 [![图](附件/a(1).png)](https://x.com/a_(b))，还有 [不动](别处/b.md)。'
    const out = remapLinks(text, '笔记.md', '项目/笔记.md', () => null)
    expect(out).toBe('看 [P1](../剪藏/视频/P1(超爽).md) 和 [![图](../附件/a(1).png)](https://x.com/a_(b))，还有 [不动](../别处/b.md)。')
    expect(remapLinks(text, '笔记.md', '笔记.md', () => null)).toBe(text)
  })
})

describe('一行只有一张图（imageOnly）、给人读的纯文字（stripMdLinks）、改链接时怎么写目标（mdDest）', () => {
  it('文件名带括号、【】、%20、<尖括号>、套着链接的图都认成一整行图；行里还有别的字、不是图的不算', () => {
    expect(imageOnly('![截图](附件/收件箱/图(1).png)')).toEqual({ at: 0, alt: '截图', url: '附件/收件箱/图(1).png' })
    expect(imageOnly('  ![](附件/【SVM】第%201%20页.png)  ')).toEqual({ at: 2, alt: '', url: '附件/【SVM】第%201%20页.png' })
    expect(imageOnly('![a|300](<附件/带 空格(2).png> "标题")')).toEqual({ at: 0, alt: 'a|300', url: '附件/带 空格(2).png' })
    expect(imageOnly('[![图](附件/a(1).png)](https://x.com/a_(b))')).toEqual({ at: 1, alt: '图', url: '附件/a(1).png' })
    expect(imageOnly('![图](附件/a(1).png) 后面还有字')).toBeNull()
    expect(imageOnly('[链接](附件/a(1).png)')).toBeNull()
    expect(imageOnly('    ![缩进 4 格是代码](a.png)')).toBeNull()
  })
  it('搜索结果那一小段：链接只留字，目标里的括号、%20 不漏出来；图留说明或整个去掉', () => {
    const md = `新版有 ${P1_RAW} 和 ${P43_RAW}，先看着。![图](附件/a(1).png) [![封面](附件/b(2).png)](https://x.com/(c))`
    expect(stripMdLinks(md)).toBe('新版有 P1 机器学习的应用 和 第二课 1.1 欢迎，先看着。图 封面')
    expect(stripMdLinks(md, 'drop')).toBe('新版有 P1 机器学习的应用 和 第二课 1.1 欢迎，先看着。 ')
    expect(stripMdLinks('没有链接（括号）')).toBe('没有链接（括号）')
  })
  it('新的目标：尖括号里留空格，括号不成对的加 \\，成对的照写', () => {
    expect(mdDest('../附件/带%20空格.png', true)).toBe('../附件/带 空格.png')
    expect(mdDest('../剪藏/P1(超爽).md', false)).toBe('../剪藏/P1(超爽).md')
    expect(mdDest('../半个(括号.md', false)).toBe('../半个\\(括号.md')
    expect(mdDest('../反)着(.md', false)).toBe('../反\\)着\\(.md')
  })
})
