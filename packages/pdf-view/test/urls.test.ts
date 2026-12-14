// 从页面的字里认网址（urls.ts，task-blobz）：四种写法、跨行拼回、括号和句末标点不算进去、不误认邮箱文件名
import { describe, expect, it } from 'vitest'
import { findUrls } from '../src/urls'

const urls = (s: string): string[] => findUrls(s).map((h) => h.url)
const spans = (s: string): string[] => findUrls(s).map((h) => s.slice(h.start, h.end))

describe('认得出的写法', () => {
  it('http 和 https', () => {
    expect(urls('see http://psychtoolbox.org/ for details')).toEqual(['http://psychtoolbox.org/'])
    expect(urls('code: https://github.com/a/b-c_d?x=1&y=2#top here')).toEqual(['https://github.com/a/b-c_d?x=1&y=2#top'])
    expect(urls('HTTPS://Example.org/Path')).toEqual(['https://Example.org/Path'])
  })
  it('www. 开头的补成 https://', () => {
    expect(urls('Visit www.example.com/data now.')).toEqual(['https://www.example.com/data'])
  })
  it('doi:10.… 转成 doi.org', () => {
    expect(urls('doi:10.1109/TAFFC.2016.2625250')).toEqual(['https://doi.org/10.1109/TAFFC.2016.2625250'])
    expect(urls('DOI: 10.1145/3292500.3330701.')).toEqual(['https://doi.org/10.1145/3292500.3330701'])
  })
  it('arXiv 新编号（四位、五位、带版本）和旧编号', () => {
    expect(urls('arXiv:2101.00001')).toEqual(['https://arxiv.org/abs/2101.00001'])
    expect(urls('arXiv preprint arXiv:1706.03762v5, 2017.')).toEqual(['https://arxiv.org/abs/1706.03762v5'])
    expect(urls('see arXiv 0704.0001.')).toEqual(['https://arxiv.org/abs/0704.0001'])
    expect(urls('arXiv:hep-th/9901001 and arXiv:math.GT/0309136')).toEqual(['https://arxiv.org/abs/hep-th/9901001', 'https://arxiv.org/abs/math.GT/0309136'])
  })
  it('一行里好几个', () => {
    expect(urls('A http://a.org, B www.b.com; C doi:10.1000/182.')).toEqual(['http://a.org', 'https://www.b.com', 'https://doi.org/10.1000/182'])
  })
})

describe('括号和标点', () => {
  it('括号包着的不带右括号，括号是网址自己的照留', () => {
    expect(urls('Psychtoolbox (http://psychtoolbox.org/) was used')).toEqual(['http://psychtoolbox.org/'])
    expect(spans('(http://psychtoolbox.org/).')).toEqual(['http://psychtoolbox.org/'])
    expect(urls('see https://en.wikipedia.org/wiki/Foo_(bar).')).toEqual(['https://en.wikipedia.org/wiki/Foo_(bar)'])
    expect(urls('[https://a.org/x]')).toEqual(['https://a.org/x'])
  })
  it('句末句号、逗号、分号、引号不算', () => {
    expect(urls('at http://a.org/x.')).toEqual(['http://a.org/x'])
    expect(urls('at http://a.org/x, and')).toEqual(['http://a.org/x'])
    expect(urls('"http://a.org/x";')).toEqual(['http://a.org/x'])
  })
  it('中文全角括号、句号、汉字紧挨着', () => {
    expect(urls('使用 Psychtoolbox（http://psychtoolbox.org/）呈现刺激。')).toEqual(['http://psychtoolbox.org/'])
    expect(urls('见http://a.org/x。下一句')).toEqual(['http://a.org/x'])
    expect(urls('网址http://a.org来自')).toEqual(['http://a.org'])
  })
})

describe('跨行拼回', () => {
  it('不带连字符：断在斜杠后、点后、字母中间', () => {
    expect(urls('Available at https://github.com/example/\nascertain-toolkit/releases for download')).toEqual(['https://github.com/example/ascertain-toolkit/releases'])
    expect(urls('see doi:10.1109/TAFFC.\n2016.2625250 for')).toEqual(['https://doi.org/10.1109/TAFFC.2016.2625250'])
    expect(urls('at http://psychtoolbox\n.org/ now')).toEqual(['http://psychtoolbox.org/'])
    expect(urls('at http://www.ex\nample.com/a now')).toEqual(['http://www.example.com/a'])
    expect(urls('at http://\npsychtoolbox.org/ now')).toEqual(['http://psychtoolbox.org/'])
    expect(urls('at https://a.org/x/y\nz/w now')).toEqual(['https://a.org/x/yz/w'])
  })
  it('行尾连字符照留（网址断行不加连字符）；软连字符去掉', () => {
    expect(urls('see https://www.example-\nsite.org/a.')).toEqual(['https://www.example-site.org/a'])
    expect(urls('see https://www.exam­\nple.org/a')).toEqual(['https://www.example.org/a'])
  })
  it('拼了三行', () => {
    expect(urls('x https://a.org/one/\ntwo/\nthree.html y')).toEqual(['https://a.org/one/two/three.html'])
  })
  it('起止盖住跨的几行（画可点区域用）', () => {
    const s = 'Available at https://github.com/example/\nascertain/x for'
    const [h] = findUrls(s)
    expect(s.slice(h!.start, h!.end)).toBe('https://github.com/example/\nascertain/x')
  })
  it('下一行是普通的词、大写开头的下一句：不拼', () => {
    expect(urls('at http://psychtoolbox.org/\nand then')).toEqual(['http://psychtoolbox.org/'])
    expect(urls('at http://psychtoolbox.org.\nThe next')).toEqual(['http://psychtoolbox.org'])
    expect(urls('at http://a.org/x\nfor details')).toEqual(['http://a.org/x'])
    expect(urls('at http://a.org/x\ne.g. this')).toEqual(['http://a.org/x'])
  })
})

describe('不误认', () => {
  it('邮箱', () => {
    expect(urls('Contact: someone@example.org or a.b@www.example.org.')).toEqual([])
  })
  it('文件名、普通的 a.b、版本号、数字', () => {
    expect(urls('see data.csv, main.py and e.g. Fig. 1.2 in v2.0; i.e. 10.5 Hz')).toEqual([])
  })
  it('只写了 http:// 或 www. 后面没域名', () => {
    expect(urls('the http:// prefix and www. alone')).toEqual([])
  })
  it('单词里的 http、arxiv 不算开头', () => {
    expect(urls('xhttp://a.org notarXiv:2101.00001')).toEqual([])
  })
})
