// BabelDOC 从 0.7.1 换到 0.8.2（2026-12-13，task-dm9wj）：装过旧版本的算「要升级」不算「装好」；
// 以前翻好的页挪到新版本的缓存文件夹接着用，只有第 1 页（作者行、首字下沉在那）拿掉重翻
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} }, shell: {} }))

import { BABELDOC_VERSION } from '../src/shared/layoutTr'
import { BabelInstaller, babelCommand } from '../src/main/babeldocInstall'
import { LayoutTranslator } from '../src/main/babeldoc'

const root = mkdtempSync(join(tmpdir(), 'pr-ltup-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function component(name: string, version: string | null): string {
  const comp = join(root, name)
  // 组件里 python 的位置照软件自己的找法（Windows 是 venv\\Scripts\\python.exe）
  const py = babelCommand(comp)[0]
  mkdirSync(dirname(py), { recursive: true })
  writeFileSync(py, '')
  if (version) writeFileSync(join(comp, 'installed.json'), JSON.stringify({ version }))
  return comp
}

describe('组件版本', () => {
  it('锁的是 0.8.2', () => expect(BABELDOC_VERSION).toBe('0.8.2'))
  it('装的是这一版：装好了，不用升级', () => {
    const i = new BabelInstaller(component('cur', BABELDOC_VERSION), () => {})
    expect([i.installed(), i.outdated(), i.state.phase]).toEqual([true, false, 'done'])
  })
  it('装的是 0.7.1：要升级（启动时自己换），这时不算装好、不起 BabelDOC', () => {
    const i = new BabelInstaller(component('old', '0.7.1'), () => {})
    expect([i.installed(), i.outdated(), i.version()]).toEqual([false, true, '0.7.1'])
  })
  it('没装：既不算装好也不算要升级（等用户点下载）', () => {
    const i = new BabelInstaller(component('none', null), () => {})
    expect([i.installed(), i.outdated()]).toEqual([false, false])
  })
})

describe('旧版本翻好的页', () => {
  it('挪到新版本的文件夹接着用，第 1 页拿掉重翻', () => {
    const dataDir = join(root, 'data')
    const old = join(dataDir, 'layout-tr', 'p', 'zh-CN-0.7.1')
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 'p1-3-1.pdf'), 'x')
    writeFileSync(join(old, 'index.json'), JSON.stringify({ pages: { 1: { file: 'p1-3-1.pdf', at: 1 }, 2: { file: 'p1-3-1.pdf', at: 2 }, 3: { file: 'p1-3-1.pdf', at: 3 } }, started: true }))
    const logs: string[] = []
    const lt = new LayoutTranslator({
      dataDir,
      componentDir: component('lt', BABELDOC_VERSION),
      settings: { get: () => ({ targetLang: '简体中文', trOnOpen: false }) } as never,
      ai: {} as never,
      pdfPath: () => '',
      broadcast: () => {},
      log: (m) => logs.push(m),
      mineruUv: () => null
    })
    const s = lt.state('p', 10)
    expect(Object.keys(s.pages)).toEqual(['2', '3'])
    expect(s.started).toBe(true)
    const now = join(dataDir, 'layout-tr', 'p', `zh-CN-${BABELDOC_VERSION}`)
    expect(existsSync(join(now, 'p1-3-1.pdf'))).toBe(true)
    expect(existsSync(old)).toBe(false)
    expect(Object.keys((JSON.parse(readFileSync(join(now, 'index.json'), 'utf8')) as { pages: object }).pages)).toEqual(['2', '3'])
    expect(logs.join('\n')).toMatch(/第 1 页重翻/)
    lt.stop()
  })
})
