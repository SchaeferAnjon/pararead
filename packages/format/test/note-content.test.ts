// 「是不是空的」全软件一个判断（task-7e7ls）：字、手写、贴纸胶带、图片、嵌入物有一样就不是空的。
// 12-13 的事：只用 iPad 手写的白板 md 里只有开头信息，AI 只看 md 当成空的删了
import { describe, expect, it } from 'vitest'
import { encodePoints, hasUnreadable, inkContent, isBlankContent, mdContent, mediaRefs, noteContent } from '../src'

const pt = (x: number, y: number) => ({ x, y, w: 3, f: 0.5, t: 0, az: 0, al: Math.PI / 2, h: 3, o: 1 })
const INK = ['{"ink":1}', '{"g":"g1","x":100,"y":80}', `{"id":"s1","g":"g1","pen":"pen","c":"#1d2421","p":"${encodePoints([pt(0, 0), pt(20, 10)])}"}`, `{"id":"s2","g":"g1","pen":"pen","c":"#1d2421","p":"${encodePoints([pt(0, 30), pt(20, 40)])}"}`, ''].join('\n')
const BOARD = '---\ntype: board\ncolor: #5A8F8A\n---\n'

describe('noteContent / isBlankContent', () => {
  it('只有手写的白板（md 只有开头信息）：不空，手写 2 笔', () => {
    const c = noteContent(BOARD, INK)
    expect(c).toMatchObject({ text: 0, ink: 2, images: 0 })
    expect(isBlankContent(c)).toBe(false)
    expect(hasUnreadable(c)).toBe(true)
  })

  it('md 只有标题、白板看法上有手写的文档（12-13 的 svm、朴素贝叶斯）：不空', () => {
    expect(isBlankContent(noteContent('# svm\n', INK))).toBe(false)
  })

  it('只有图片的笔记：不空；图片在正文里引用、或只在自己的附件文件夹里都算', () => {
    expect(isBlankContent(noteContent('# 图\n\n![](附件/图/a.png)\n', ''))).toBe(false)
    expect(noteContent('# 图\n\n![[a.png]]\n', '').images).toBe(1)
    expect(noteContent('# 图\n', '', ['手写-1.png']).images).toBe(1)
    expect(hasUnreadable(noteContent('# 图\n\n![](a.png)\n', ''))).toBe(true)
  })

  it('嵌入物：![[另一篇]]、数据库、视频；不算读不懂的', () => {
    const c = noteContent('# 表\n\n```base\nviews: []\n```\n\n![[别的笔记]]\n\n<!-- video video=youtube:x -->\n', '')
    expect(c).toMatchObject({ text: 0, embeds: 3 })
    expect(isBlankContent(c)).toBe(false)
    expect(hasUnreadable(c)).toBe(false)
  })

  it('贴纸、胶带也算（笔迹文件里的装饰行）', () => {
    const c = noteContent(BOARD, '{"ink":1}\n{"sticker":"s1cccccc","k":"coffee","x":648,"y":50,"w":76,"rot":10}\n')
    expect(c).toMatchObject({ ink: 0, decor: 1 })
    expect(isBlankContent(c)).toBe(false)
  })

  it('真空的：只有「# 标题」、只有开头信息、笔迹文件只有头一行', () => {
    expect(isBlankContent(noteContent('# 未命名\n', ''))).toBe(true)
    expect(isBlankContent(noteContent(BOARD, '{"ink":1}\n'))).toBe(true)
    expect(isBlankContent(noteContent('\n\n', ''))).toBe(true)
  })

  it('字：标题以外的一个字就算；注释（白板的位置行）不算', () => {
    expect(mdContent('# a\n\nb\n').text).toBe(1)
    expect(mdContent('# a\n\n<!-- card id=d1 x=1 y=2 -->\n').text).toBe(0)
    expect(mdContent('# a\n\n```js\nx\n```\n').text).toBe(1)
  })

  it('inkContent 只数笔画（同一个编号两行只算一笔）；mediaRefs 列出图片和嵌入的原样写法', () => {
    expect(inkContent(INK)).toEqual({ ink: 2, decor: 0 })
    expect(inkContent('')).toEqual({ ink: 0, decor: 0 })
    expect(mediaRefs('a ![x](a.png) b ![[c.pdf]] <img src="d.png">')).toEqual(['![x](a.png)', '![[c.pdf]]', '<img src="d.png">'])
  })
})
