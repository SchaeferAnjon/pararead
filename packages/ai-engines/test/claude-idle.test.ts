// Claude Code 没回应就停（task-ldtae）：这一问在答、没有工具在跑，命令行 idleMs() 什么都没吐就停掉、报「Claude Code N 秒无响应」；
// 一直在重试（system/api_retry）不算有进展，原因写进报错；慢慢吐字、先想一会儿、工具跑得久都不算没回应；命令行报错照原话报。
// 假的 claude 是 fixtures/fake-claude-idle.mjs，没回应的时限在测试里改成 2 秒（机器忙时进程起得慢，留够余量）（CN_AI_IDLE_MS）。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { claudeEngine, type EngineStep } from '../src'

const cwd = mkdtempSync(join(tmpdir(), 'cn-idle-'))
const fixture = join(__dirname, 'fixtures', 'fake-claude-idle.mjs')
const saved = process.env.CN_AI_IDLE_MS
beforeAll(() => void (process.env.CN_AI_IDLE_MS = '2000'))
afterAll(() => {
  if (saved === undefined) delete process.env.CN_AI_IDLE_MS
  else process.env.CN_AI_IDLE_MS = saved
  rmSync(cwd, { recursive: true, force: true })
})

function ask(prompt: string, o: { omni?: boolean; env?: Record<string, string> } = {}) {
  Object.assign(process.env, o.env ?? {})
  const steps: EngineStep[] = []
  let text = ''
  const t0 = Date.now()
  const p = claudeEngine(process.execPath, [fixture]).run({
    prompt,
    system: 's',
    cwd,
    omni: !!o.omni,
    signal: new AbortController().signal,
    onStep: (s) => steps.push(s),
    onText: (d) => (text += d),
  })
  const settle = p.then(
    (r) => ({ ok: true as const, text: r.text, ms: Date.now() - t0 }),
    (e: Error) => ({ ok: false as const, error: e.message, ms: Date.now() - t0 }),
  )
  return { settle, steps, text: () => text }
}

describe('Claude Code 没回应就停', { timeout: 30_000 }, () => {
  for (const omni of [false, true]) {
    const how = omni ? '全能模式（常驻进程）' : '一问一答'
    it(`${how}：起来以后什么都不吐，2 秒后停下，报「Claude Code 2 秒无响应」`, async () => {
      const r = await ask('这场会定下了哪些事？〔不回〕', { omni }).settle
      expect(r.ok).toBe(false)
      expect(r.ok ? '' : r.error).toBe('Claude Code 2 秒无响应')
      expect(r.ms).toBeGreaterThanOrEqual(1900)
      expect(r.ms).toBeLessThan(8000)
    })
  }

  it('命令行一直在重试连 API：重试那几行不算有进展，照样 2 秒停下，原因里写着最后一次重试', async () => {
    const r = await ask('这场会定下了哪些事？〔重试〕').settle
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.error).toMatch(/^Claude Code 2 秒无响应（api_retry \d+\/10 529 overloaded_error）$/)
    expect(r.ms).toBeLessThan(8000)
  })

  it('答得慢（隔 1.2 秒吐一段，一共 7.2 秒）：每吐一段重新计时，不停，字都在', async () => {
    const a = ask('这场会定下了哪些事？〔慢〕', { env: { FAKE_SLOW_MS: '1200' } })
    const r = await a.settle
    expect(r).toMatchObject({ ok: true })
    expect(r.ms).toBeGreaterThan(6000)
    expect(a.text()).toContain('这场会定下了五件事')
  })

  it('先想 1.2 秒才出字（比时限短）：照常答完', async () => {
    const r = await ask('这场会定下了哪些事？〔先想〕', { env: { FAKE_THINK_MS: '1200' } }).settle
    expect(r.ok).toBe(true)
    expect(r.ok ? r.text : '').toContain('五件事')
  })

  it('叫了工具、工具跑了 4 秒（比时限长）：工具在跑不算没回应，答完', async () => {
    const a = ask('这场会定下了哪些事？〔工具〕', { env: { FAKE_TOOL_MS: '4000' } })
    const r = await a.settle
    expect(r.ok).toBe(true)
    expect(a.steps.map((s) => s.status)).toEqual(['run', 'ok'])
  })

  it('命令行报错：照原话报，不是等到时限的「无响应」', async () => {
    const r = await ask('这场会定下了哪些事？〔出错〕').settle
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.error).toContain('Internal server error')
    expect(r.ok ? '' : r.error).not.toContain('无响应')
  })
})
