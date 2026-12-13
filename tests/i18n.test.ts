import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { t as shared } from '@cn/ai-engines/shared'
import { setUiLang } from '../src/shared/i18n'

const ROOT = join(__dirname, '..')

describe('界面语言表', () => {
  afterEach(() => setUiLang('zh'))

  it('八张表覆盖源码和共用 AI 包里所有 t() 的原句，没有多出来的（scripts/i18n.mjs --check 退出码 0）', () => {
    const out = execFileSync(process.execPath, [join(ROOT, 'scripts/i18n.mjs'), '--check'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    expect(out).toMatch(/it：缺 0，多 0/)
  })

  it('共用 AI 包里带 {n|单数|复数} 的译文按数选词，不把占位原样露出来', () => {
    setUiLang('en')
    expect(shared('{n} 张图', { n: 1 })).toBe('1 image')
    expect(shared('{n} 张图', { n: 2 })).toBe('2 images')
    expect(shared('指令 {n}', { n: 3 })).toBe('3 instructions')
    expect(shared('记忆 · {n} 条', { n: 1 })).toBe('Memory · 1 item')
    expect(shared('已记住：{text}', { text: 'x' })).toBe('Remembered: x')
    setUiLang('fr')
    expect(shared('记忆 {n}', { n: 0 })).toBe('0 souvenir')
    setUiLang('zh')
    expect(shared('记忆 {n}', { n: 2 })).toBe('记忆 2')
  })
})
