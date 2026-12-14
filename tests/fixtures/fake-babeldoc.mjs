// 假 BabelDOC（tests/trRetry.test.ts 用）：照真的那样认命令行参数，每页给 ParaRead 的本机口子发一个翻译请求，写出 <out>/*.mono.pdf。
// FAKE_BABEL_CONF 指一个 JSON：crash 是这批里有就退出码 1 的页，same 是永远照抄原文的页，log 记每次跑了哪几页。
// paras（可选）：每页照 BabelDOC 0.8 的一批请求（「## Here is the input:」加 JSON 数组）把这几段发出去，段落记录里记收回的译文；
// keepTracking 给了就把段落记录另存一份（测试看 BabelDOC 收到的译文里有没有编号）。
// leak（可选）：这几页不带 --ignore-cache 时译文里夹着模型漏出的档位标记（像拿了自己缓存里以前收的坏译文）。
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makePdf, srcText, trText } from './fakePdf.mjs'

const argv = process.argv.slice(2)
const arg = (k) => argv[argv.indexOf(k) + 1]
const conf = JSON.parse(readFileSync(process.env.FAKE_BABEL_CONF, 'utf8'))
const pages = arg('--pages')
  .split(',')
  .flatMap((r) => {
    const [a, b] = r.split('-').map(Number)
    return Array.from({ length: (b ?? a) - a + 1 }, (_, i) => a + i)
  })
appendFileSync(conf.log, `${pages.join(',')}${argv.includes('--ignore-cache') ? ' fresh' : ''}\n`)

const ok = {}
const got = {}
await Promise.all(
  pages.map(async (p) => {
    const content = conf.paras ? `Translate.\n\n## Here is the input:\n\n${JSON.stringify(conf.paras.map((input, id) => ({ id, input, layout_label: 'plain text' })), null, 2)}` : `page ${p}`
    const r = await fetch(`${arg('--openai-base-url')}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${arg('--openai-api-key')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'pararead', messages: [{ role: 'user', content }] })
    })
    ok[p] = r.status === 200
    if (ok[p] && conf.paras) got[p] = JSON.parse((await r.json()).choices[0].message.content)
  })
)
if (pages.some((p) => conf.crash.includes(p))) {
  console.log('[11/25/26 10:00:00] ERROR    ERROR:babeldoc.main:Error: boom on a crash page                 main.py:778')
  process.exit(1)
}
// 请求失败的页 BabelDOC 留原文，永远照抄的页也是原文
const leaky = (p) => (conf.leak ?? []).includes(p) && !argv.includes('--ignore-cache')
const out = pages.map((p) => (ok[p] && !conf.same.includes(p) ? trText(p) + (leaky(p) ? ' x<thinking_mode>auto</thinking_mode>' : '') : srcText(p)))
writeFileSync(join(arg('--output'), 'paper.no_watermark.zh-CN.mono.pdf'), makePdf(out))
// 段落记录（真 BabelDOC 写在工作目录的 <文件名>/translate_tracking.json）：一页一段
mkdirSync(join(arg('--working-dir'), 'paper'), { recursive: true })
const paragraph = (p, i) => (got[p] ? conf.paras.map((input, id) => ({ input, output: got[p].find((o) => o.id === id)?.output ?? input })) : [{ input: srcText(p), output: out[i] }])
const tracking = JSON.stringify({ cross_page: [], cross_column: [], page: pages.map((p, i) => ({ paragraph: paragraph(p, i) })) })
writeFileSync(join(arg('--working-dir'), 'paper', 'translate_tracking.json'), tracking)
if (conf.keepTracking) writeFileSync(conf.keepTracking, tracking)
