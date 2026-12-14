import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTION_MS, createToastStore, DEFAULT_MS, LEAVE_MS, paneToastBox, TOAST_CENTER_GAP, TOAST_CENTER_MAX, TOAST_GAP, toastBox } from '../src/toast-store'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const live = (s: ReturnType<typeof createToastStore>) => s.list().filter((x) => !x.leaving)

describe('提示的先后和收起（task-ga8e5）', () => {
  it('几条一起来往上叠：新的 seq 大（画在最下面），旧的留着', () => {
    const s = createToastStore()
    s.show({ text: '已保存' })
    s.show({ text: '已关闭「周记」', actions: [{ label: '撤销', run() {} }] })
    s.show({ text: '保存失败：磁盘已满', tone: 'error' })
    const l = live(s)
    expect(l.map((x) => x.text)).toEqual(['已保存', '已关闭「周记」', '保存失败：磁盘已满'])
    expect(l[2]!.seq).toBeGreaterThan(l[1]!.seq)
  })

  it('没按钮 5 秒收起，有按钮 8 秒；收起先淡出再拿走', () => {
    const s = createToastStore()
    s.show({ text: '已保存' })
    s.show({ text: '已关闭「周记」', actions: [{ label: '撤销', run() {} }] })
    vi.advanceTimersByTime(DEFAULT_MS)
    expect(live(s).map((x) => x.text)).toEqual(['已关闭「周记」'])
    expect(s.list().find((x) => x.text === '已保存')!.leaving).toBe(true)
    vi.advanceTimersByTime(LEAVE_MS)
    expect(s.list()).toHaveLength(1)
    vi.advanceTimersByTime(ACTION_MS - DEFAULT_MS - LEAVE_MS)
    expect(live(s)).toHaveLength(0)
  })

  it('同一个 key 只留一条：换了字挪到最下面、重新计时；同样的字只更新不挪', () => {
    const s = createToastStore()
    const a = s.show({ key: 'notice', text: '已保存' })
    s.show({ key: 'video', text: '记进了《周记》 · 04:07' })
    vi.advanceTimersByTime(4000)
    const b = s.show({ key: 'notice', text: '已关闭「周记」' })
    expect(b).toBe(a)
    expect(live(s)).toHaveLength(2)
    expect(live(s).sort((x, y) => y.seq - x.seq)[0]!.text).toBe('已关闭「周记」')
    vi.advanceTimersByTime(4000)
    // 「记进了」到时间收起了，换过字的那条从换的时候起算，还在
    expect(live(s).map((x) => x.text)).toEqual(['已关闭「周记」'])
    const seq = live(s)[0]!.seq
    s.show({ key: 'notice', text: '已关闭「周记」', sub: '第二行' })
    expect(live(s)[0]!.seq).toBe(seq)
    expect(live(s)[0]!.sub).toBe('第二行')
  })

  it('盖掉同一个 key 时上一句的按钮不留下', () => {
    const s = createToastStore()
    s.show({ key: 'n', text: '已关闭「周记」', actions: [{ label: '撤销', run() {} }] })
    s.show({ key: 'n', text: '已保存' })
    expect(live(s)[0]!.actions).toBeUndefined()
  })

  it('鼠标停在上面不计时，移开从头再计', () => {
    const s = createToastStore()
    const id = s.show({ text: '已保存' })
    vi.advanceTimersByTime(4000)
    s.hover(id, true)
    vi.advanceTimersByTime(20_000)
    expect(live(s)).toHaveLength(1)
    s.hover(id, false)
    vi.advanceTimersByTime(DEFAULT_MS - 1)
    expect(live(s)).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(live(s)).toHaveLength(0)
  })

  it('ms 为 0 不自己收起；点 × 报 close，点按钮报 action，owner 拿走不报', () => {
    const s = createToastStore()
    const how: string[] = []
    const a = s.show({ text: '大文件', ms: 0, onClose: (h) => how.push(h) })
    vi.advanceTimersByTime(60_000)
    expect(live(s)).toHaveLength(1)
    s.close(a, 'close')
    const b = s.show({ text: '转换？', onClose: (h) => how.push(h) })
    s.close(b, 'action')
    const c = s.show({ key: 'k', text: '跟着组件', onClose: (h) => how.push(h) })
    s.close('k', 'owner')
    expect(c).toBeTruthy()
    expect(how).toEqual(['close', 'action'])
  })
})

describe('摆在哪', () => {
  const side = { left: 48, top: 40, width: 260, bottom: 700 }
  it('展开：左右让 8、宽跟左栏，下沿在底下那一行上面 8，最高到左栏顶', () => {
    const b = toastBox({ side, floorTop: 660, railRight: 48, barTop: 724, titleBottom: 40, lastSideW: 260 }, 1400)
    expect(b).toEqual({ left: 48 + TOAST_GAP, width: 260 - 2 * TOAST_GAP, bottom: 660 - TOAST_GAP, top: 40 + TOAST_GAP, folded: false })
  })
  it('没有底下那一行：在左栏底上面 8', () => {
    expect(toastBox({ side, floorTop: null, railRight: 48, barTop: 724, titleBottom: 40, lastSideW: 260 }, 1400).bottom).toBe(700 - TOAST_GAP)
  })
  it('收起：贴图标栏右边、底栏上面 8，宽同上次展开的左栏', () => {
    const b = toastBox({ side: null, floorTop: null, railRight: 48, barTop: 724, titleBottom: 40, lastSideW: 300 }, 1400)
    expect(b).toEqual({ left: 48 + TOAST_GAP, width: 300 - 2 * TOAST_GAP, bottom: 724 - TOAST_GAP, top: 40 + TOAST_GAP, folded: true })
  })
  it('收起、没量到过左栏：照默认 248；窗口窄时不超过一半', () => {
    expect(toastBox({ side: null, floorTop: null, railRight: 0, barTop: 800, titleBottom: 0, lastSideW: 0 }, 1400).width).toBe(248 - 2 * TOAST_GAP)
    expect(toastBox({ side: null, floorTop: null, railRight: 0, barTop: 800, titleBottom: 0, lastSideW: 600 }, 700).width).toBe(350 - 2 * TOAST_GAP)
  })
})

describe('同一句话只显示一条', () => {
  it('白板和软件都报了同一句冲突：留带「打开」的那条；别的句子不动', async () => {
    const { dedupe } = await import('../src/toast-store')
    const s = createToastStore()
    s.show({ key: 'board', text: '同一段在外部被修改', actions: [{ label: '打开', run() {} }] })
    s.show({ key: 'notice', text: '同一段在外部被修改' })
    s.show({ key: 'other', text: '已保存' })
    expect(dedupe(s.list()).map((x) => x.key)).toEqual(['board', 'other'])
  })
})

describe('弹在哪一栏（偏好「提示按四类放」，task-vv9nd）', () => {
  it('不写 at：弹出那一刻的当前栏；没告诉过是 left', () => {
    const s = createToastStore()
    s.show({ key: 'a', text: '已保存' })
    expect(s.list()[0]!.at).toBe('left')
    let now = 'center'
    s.setAt(() => now)
    s.show({ key: 'b', text: '已导出 PDF' })
    expect(s.list().find((x) => x.key === 'b')!.at).toBe('center')
  })

  it('同一句再说一次（组件每次画都报）不挪栏；换了一句才照现在的栏重新认；写了 at 照写的', () => {
    const s = createToastStore()
    let now = 'center'
    s.setAt(() => now)
    s.show({ key: 'n', text: '已关闭「周记」' })
    now = 'g1'
    s.show({ key: 'n', text: '已关闭「周记」' })
    expect(s.list()[0]!.at).toBe('center')
    s.show({ key: 'n', text: '已插入《周记》' })
    expect(s.list()[0]!.at).toBe('g1')
    s.show({ key: 'n', text: '已插入《周记》', at: 'bar' })
    expect(s.list()[0]!.at).toBe('bar')
  })

  it('中间栏：底部正中，宽最宽 520（左右至少各留 16），下沿离底 12', () => {
    const b = paneToastBox({ left: 300, top: 40, width: 900, bottom: 860 }, true)
    expect(b).toMatchObject({ left: 300 + (900 - TOAST_CENTER_MAX) / 2, width: TOAST_CENTER_MAX, bottom: 860 - TOAST_CENTER_GAP, top: 40 + TOAST_GAP, folded: false })
    expect(paneToastBox({ left: 0, top: 0, width: 400, bottom: 800 }, true).width).toBe(368)
  })

  it('右栏一组：左右各让 8；有输入框时下沿在输入框上面 8，没有在这一组底上面 8', () => {
    expect(paneToastBox({ left: 1000, top: 60, width: 400, bottom: 860, floorTop: 760 }, false)).toMatchObject({ left: 1008, width: 384, bottom: 752, top: 68 })
    expect(paneToastBox({ left: 1000, top: 60, width: 400, bottom: 860 }, false)).toMatchObject({ bottom: 852 })
  })
})
