// 译页上印着模型漏出的档位标记（2026-12-14 用户的译页表格里「却<thinking_mode>auto</thinking_mode>」，task-c3zc8）：
// 以前翻好、缓存着的这种页，打开时查出来自动重新翻译（不用 BabelDOC 自己的译文缓存）；新翻出来的这种页不进缓存、不用缓存再翻一次。
// 假 BabelDOC（fixtures/fake-babeldoc.mjs）照真的命令行参数写译文 PDF，conf.leak 的页不带 --ignore-cache 时译文里夹着标记。
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} }, shell: {} }))

import { BABELDOC_VERSION, printedLeak, type LayoutTrState } from '../src/shared/layoutTr'
import { LayoutTranslator } from '../src/main/babeldoc'
import { pageTexts } from '../src/main/pdftext'
// @ts-expect-error 测试夹具是 .mjs（假 BabelDOC 也用它）
import { makePdf, srcText, trText } from './fixtures/fakePdf.mjs'

const TOTAL = 6
const TAG = ' x<thinking_mode>auto</thinking_mode>'

describe('认得出印在页上的标记（printedLeak）', () => {
  it('译页有、原页没有才算；字之间多了空格也认', () => {
    expect(printedLeak('Statistics of HRV', '负导数比例却<thinking_mode>auto</thinking_mode>')).toBe(true)
    expect(printedLeak('Statistics of HRV', '却 < thinking_mode > auto </ thinking_mode >')).toBe(true)
    expect(printedLeak('Statistics of HRV', '<b>统计量</b>')).toBe(false)
    expect(printedLeak('Set <reasoning_effort>5</reasoning_effort>.', '设置 <reasoning_effort>5</reasoning_effort>。')).toBe(false)
  })
})

describe.skipIf(process.platform === 'win32')('印着标记的译页重新翻译', () => {
  const root = mkdtempSync(join(tmpdir(), 'pr-trleak-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  function setup(name: string, conf: { leak?: number[] }, o: { ready?: string | null; paused?: boolean; cached?: number[] } = {}) {
    const dir = join(root, name)
    const comp = join(dir, 'babeldoc')
    mkdirSync(join(comp, 'venv', 'bin'), { recursive: true })
    writeFileSync(join(comp, 'installed.json'), JSON.stringify({ version: BABELDOC_VERSION }))
    const py = join(comp, 'venv', 'bin', 'python')
    writeFileSync(py, `#!/bin/sh\nshift 2\nELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "${join(__dirname, 'fixtures', 'fake-babeldoc.mjs')}" "$@"\n`)
    chmodSync(py, 0o755)
    const pdf = join(dir, 'paper.pdf')
    writeFileSync(pdf, makePdf(Array.from({ length: TOTAL }, (_, i) => srcText(i + 1))))
    const log = join(dir, 'runs.log')
    writeFileSync(join(dir, 'conf.json'), JSON.stringify({ crash: [], same: [], ...conf, log }))
    // 以前翻好、缓存着的整篇（cached 的页上印着标记）；没给 cached 的是一页都没翻过
    const cache = join(dir, 'layout-tr', 'p', `zh-CN-${BABELDOC_VERSION}`)
    mkdirSync(cache, { recursive: true })
    if (o.cached) {
      writeFileSync(join(cache, 'p1-6-1.pdf'), makePdf(Array.from({ length: TOTAL }, (_, i) => trText(i + 1) + (o.cached!.includes(i + 1) ? TAG : ''))))
      const pages = Object.fromEntries(Array.from({ length: TOTAL }, (_, i) => [i + 1, { file: 'p1-6-1.pdf', at: i + 1 }]))
      writeFileSync(join(cache, 'index.json'), JSON.stringify({ pages, started: true, paused: !!o.paused }))
    }
    const logs: string[] = []
    const lt = new LayoutTranslator({
      dataDir: dir,
      componentDir: comp,
      settings: { get: () => ({ targetLang: '简体中文', trOnOpen: true }) } as never,
      ai: { trWarm: async () => {}, trReady: () => o.ready ?? null, trQps: () => 4, trConcurrency: () => 4, trLocal: () => false, trName: () => 'DeepSeek', trOnce: async () => '好' } as never,
      pdfPath: () => pdf,
      broadcast: () => {},
      log: (m) => void logs.push(m),
      mineruUv: () => null,
      trRetry: { sleep: async () => {}, noJitter: true },
      retryWaitMs: () => 1
    })
    process.env.FAKE_BABEL_CONF = join(dir, 'conf.json')
    const runs = (): string[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])
    const index = () => JSON.parse(readFileSync(join(cache, 'index.json'), 'utf8')) as { pages: LayoutTrState['pages']; leakChecked?: boolean }
    const pageText = async (n: number): Promise<string> => {
      const at = lt.state('p').pages[n]!
      return (await pageTexts(new Uint8Array(lt.file('p', at.file)), [at.at]))[0]!
    }
    return { lt, logs, runs, index, pageText }
  }
  /** 等到不再翻、第 n 页又翻好了 */
  async function settle(lt: LayoutTranslator, n: number): Promise<LayoutTrState> {
    for (let i = 0; i < 600; i++) {
      await new Promise((r) => setTimeout(r, 100))
      const s = lt.state('p')
      if (!(lt as unknown as { running: boolean }).running && !s.busy.length && s.pages[n]) return s
    }
    throw new Error('翻译一直没停下')
  }

  it('以前翻好的第 3 页印着标记：打开时自动重新翻译这一页（不用缓存），别的页不动；查过记下，下次不再查', async () => {
    const { lt, logs, runs, index, pageText } = setup('old', {}, { cached: [3] })
    lt.focus('p', 1, TOTAL)
    await new Promise((r) => setTimeout(r, 300))
    const s = await settle(lt, 3)
    lt.stop()
    expect(runs()).toEqual(['3 fresh'])
    expect(s.pages[3]!.file).not.toBe('p1-6-1.pdf')
    expect(s.pages[1]!.file).toBe('p1-6-1.pdf')
    expect(await pageText(3)).not.toMatch(/thinking_mode/)
    expect(index().leakChecked).toBe(true)
    expect(logs.some((m) => /第 3 页的译文里夹着模型的标记，重新翻译/.test(m))).toBe(true)
  }, 60_000)

  it('暂停着、翻译服务用不了：不动那一页，只记一笔，下次打开再查', async () => {
    for (const [name, o] of [['paused', { paused: true }], ['noKey', { ready: '没填 Key' }]] as const) {
      const { lt, logs, runs, index } = setup(name, {}, { cached: [3], ...o })
      lt.focus('p', 1, TOTAL)
      await new Promise((r) => setTimeout(r, 1500))
      lt.stop()
      expect(runs()).toEqual([])
      expect(lt.state('p').pages[3]?.file).toBe('p1-6-1.pdf')
      expect(index().leakChecked).toBeFalsy()
      expect(logs.some((m) => /下次打开再重新翻译/.test(m))).toBe(true)
    }
  }, 60_000)

  it('新翻出来的第 2 页印着标记（BabelDOC 拿了缓存里的坏译文）：不进缓存，不用缓存再翻一次，翻好的没有标记', async () => {
    const { lt, runs, pageText } = setup('new', { leak: [2] })
    lt.focus('p', 1, TOTAL)
    const s = await settle(lt, 2)
    lt.stop()
    expect(Object.keys(s.pages).length).toBe(TOTAL)
    expect(runs()[0]).toBe('1,2,3')
    expect(runs().some((l) => /^2 fresh$/.test(l))).toBe(true)
    expect(await pageText(2)).not.toMatch(/thinking_mode/)
  }, 60_000)
})
