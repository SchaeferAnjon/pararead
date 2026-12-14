import { afterEach, describe, expect, it } from 'vitest'
import { t as shared } from '@cn/ai-engines/shared'
import { setUiLang } from '../src/shared/i18n'

describe('界面语言表', () => {
  afterEach(() => setUiLang('zh'))

  // 直接调检查函数（scripts/i18n.mjs --check 用的同一个），不另起进程：起进程加扫源码在机器忙时超过 5 秒（2026-12-13 挂过）
  it('八张表覆盖源码和共用 AI 包里所有 t() 的原句，没有多出来的（scripts/i18n.mjs --check 同一个检查）', async () => {
    // @ts-expect-error 脚本是 .mjs，没有类型
    const { checkTables } = (await import('../scripts/i18n.mjs')) as { checkTables: () => { lang: string; missing: string[]; extra: string[] }[] }
    const tables = checkTables()
    expect(tables.map((x) => x.lang)).toEqual(['zh-Hant', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'it'])
    for (const x of tables) expect({ lang: x.lang, missing: x.missing, extra: x.extra }).toEqual({ lang: x.lang, missing: [], extra: [] })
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
