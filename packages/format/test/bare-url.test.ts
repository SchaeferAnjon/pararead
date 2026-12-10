import { describe, expect, it } from 'vitest'
import { bareUrls } from '../src/bare-url'

describe('没写成链接的网址（task-xickf：AI 回答里画成链接、文档和表格里 ⌘点）', () => {
  const urls = (s: string) => bareUrls(s).map((u) => u.url)
  it('行尾、句中、带 ? # 的都认', () => {
    expect(urls('交叉验证（StatQuest，6 分钟）：https://www.youtube.com/watch?v=abc123')).toEqual(['https://www.youtube.com/watch?v=abc123'])
    expect(urls('看 https://e.org/m/cv.html#group-k-fold 这一节')).toEqual(['https://e.org/m/cv.html#group-k-fold'])
  })
  it('句末的英文、中文标点不算进去', () => {
    expect(urls('看这页 https://e.org/p.html。')).toEqual(['https://e.org/p.html'])
    expect(urls('see https://e.org/p.html.')).toEqual(['https://e.org/p.html'])
  })
  it('紧跟中文逗号、括号、书名号停下', () => {
    expect(urls('这一节 https://e.org/a，看完翻到下一页')).toEqual(['https://e.org/a'])
    expect(urls('（https://e.org/b）和《https://e.org/c》')).toEqual(['https://e.org/b', 'https://e.org/c'])
  })
  it('网址里成对的圆括号算进去，外面包着的括号不算', () => {
    expect(urls('英文维基 https://en.wikipedia.org/wiki/Cross-validation_(statistics) 偏概念')).toEqual(['https://en.wikipedia.org/wiki/Cross-validation_(statistics)'])
    expect(urls('词条（https://en.wikipedia.org/wiki/F1_(score)）。')).toEqual(['https://en.wikipedia.org/wiki/F1_(score)'])
    expect(urls('(see https://e.org/a/b)')).toEqual(['https://e.org/a/b'])
    expect(urls('see https://e.org/a_(b).')).toEqual(['https://e.org/a_(b)'])
  })
  it('位置是网址在原文里的那一截', () => {
    const s = '一 https://a.b/c 二'
    expect(bareUrls(s)).toEqual([{ from: 2, to: 15, url: 'https://a.b/c' }])
  })
  it('没有网址', () => expect(urls('只是字，http 不算，ftp://x 也不认')).toEqual([]))
})
