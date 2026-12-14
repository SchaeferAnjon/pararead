// 悬停卡放哪（placePop，ParaRead 引用小卡、划线笔记卡、画布笔记读 PDF 的划线笔记卡同一个放法，task-8nwdq）
import { describe, expect, it } from 'vitest'
import { placePop } from '../src/note-card'

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
// 阅读区 0..1000 × 0..800，卡 380 宽
const B = box(0, 0, 1000, 800)

describe('悬停卡放哪', () => {
  it('下面放得下：贴着那一处下面 8，左边往左让 20', () => {
    expect(placePop(box(300, 100, 400, 118), B, 380, 200)).toEqual({ left: 280, top: 126 })
  })
  it('下面放不下、上面放得下：放上面，卡底离那一处 8', () => {
    expect(placePop(box(300, 600, 400, 618), B, 380, 300)).toEqual({ left: 280, top: 600 - 8 - 300 })
  })
  it('上下都放不下：放在空的多的那边，高度收到那边放得下', () => {
    // 上面空 600-16=584，下面空 800-618-16=166：放上面，收到 584
    expect(placePop(box(300, 600, 400, 618), B, 380, 700)).toEqual({ left: 280, top: 600 - 8 - 584, maxHeight: 584 })
    // 下面空的多：放下面，收到下面那么高
    expect(placePop(box(300, 100, 400, 118), B, 380, 700)).toEqual({ left: 280, top: 126, maxHeight: 800 - 118 - 16 })
  })
  it('收的高度不小于 120', () => {
    const tight = box(0, 0, 1000, 200)
    expect(placePop(box(300, 90, 400, 108), tight, 380, 400).maxHeight).toBe(120)
  })
  it('不出阅读区的左右：各留 12', () => {
    expect(placePop(box(5, 100, 40, 118), B, 380, 100).left).toBe(12)
    expect(placePop(box(900, 100, 960, 118), B, 380, 100).left).toBe(1000 - 380 - 12)
  })
})
