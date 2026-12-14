#!/usr/bin/env node
// 界面文案的翻译表：收集源码里所有 t('…') 的键，补齐 src/i18n/<语言>.json 里缺的（用 DeepSeek 翻），删掉不再用的。
//   node scripts/i18n.mjs --check     只列出每种语言缺多少、多出多少，不联网；有缺的、多的退出码 1
//   （tests/i18n.test.ts 直接 import 这里的 checkTables 查，不另起进程：机器忙时起进程加扫源码会超过测试的时限）
//   DEEPSEEK_API_KEY=… node scripts/i18n.mjs            补齐缺的
//   … node scripts/i18n.mjs --lang de --redo '键'        重翻某一条（--redo 可以写多次）
//   … node scripts/i18n.mjs --renote                    重翻 NOTES 里有说明的那些条
// 键是简体中文原文（前后空白不算）。{0} {1} 是占位，译文里要原样保留。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { parse } = require('@babel/parser')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LANGS = { 'zh-Hant': '繁體中文（台灣用語）', en: 'English', ja: '日本語', ko: '한국어', de: 'Deutsch', fr: 'Français', es: 'Español', it: 'Italiano' }
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(d, e.name)] : []))
// 和画布笔记共用的 AI 包里的字（它们用 t，组件里要「说的那一刻」的语言时叫 tNow）也进 ParaRead 的表
// 私有仓库里共用包在 ../../packages，公开仓库里在 ./packages（导出时照路径带上）
const PK = [path.join(ROOT, 'packages'), path.join(ROOT, '..', '..', 'packages')].find((d) => fs.existsSync(path.join(d, 'ai-chat')))
if (!PK) throw new Error('找不到共用包 ai-chat（./packages 或 ../../packages）')
const SHARED = ['ai-engines', 'ai-chat'].map((p) => path.join(PK, p, 'src'))

/** 源码和共用 AI 包里所有 t()、i18n()、tNow() 的原句（带汉字的，前后空白不算） */
export function collectKeys() {
  const keys = new Set()
  for (const f of [path.join(ROOT, 'src'), ...SHARED].flatMap(walk)) {
    const ast = parse(fs.readFileSync(f, 'utf8'), { sourceType: 'module', plugins: ['typescript', 'jsx'] })
    // 自己走一遍语法树，不用 @babel/traverse：它给每个文件建作用域，整个扫一遍慢 3 倍（2026-12-14 量过 4.1 秒对 1.4 秒，机器忙时测试超时）
    const stack = [ast.program]
    while (stack.length) {
      const n = stack.pop()
      if (Array.isArray(n)) {
        for (const x of n) if (x && typeof x === 'object') stack.push(x)
        continue
      }
      if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && (n.callee.name === 't' || n.callee.name === 'i18n' || n.callee.name === 'tNow')) {
        const a = n.arguments[0]
        const v = a?.type === 'StringLiteral' ? a.value : a?.type === 'TemplateLiteral' && !a.expressions.length ? a.quasis[0].value.cooked : null
        const k = v?.trim()
        if (k && /[一-鿿]/.test(k)) keys.add(k)
      }
      for (const [key, v] of Object.entries(n)) if (v && typeof v === 'object' && !SKIP.has(key)) stack.push(v)
    }
  }
  return keys
}
// 语法树节点上不是子节点的那几项
const SKIP = new Set(['loc', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'comments', 'tokens'])

/** 每张语言表比源码缺哪几条、多哪几条（不联网） */
export function checkTables(keys = collectKeys()) {
  return Object.keys(LANGS).map((lang) => {
    const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/i18n', `${lang}.json`), 'utf8'))
    return { lang, missing: [...keys].filter((k) => dict[k] === undefined).sort(), extra: Object.keys(dict).filter((k) => !keys.has(k)) }
  })
}

// 单看字面翻不对的文案：告诉翻译它用在哪。改了这里的说明后 --renote 重翻这些条
const NOTES = {
  "用上了画布笔记里的 {0} Key": '另一个软件的名字「画布笔记」，英文正式名 Canvas Notes：各种语言里都原样写 Canvas Notes，不要意译',
  "用画布笔记那把 {0} Key": '另一个软件的名字「画布笔记」，英文正式名 Canvas Notes：各种语言里都原样写 Canvas Notes，不要意译',
  "使用画布笔记中保存的 {0} Key？": '另一个软件的名字「画布笔记」，英文正式名 Canvas Notes：各种语言里都原样写 Canvas Notes，不要意译',
  "画布笔记里有": '另一个软件的名字「画布笔记」，英文正式名 Canvas Notes：各种语言里都原样写 Canvas Notes，不要意译',
  "画布笔记里有这一家的 Key，第一次用时问一句": '另一个软件的名字「画布笔记」，英文正式名 Canvas Notes：各种语言里都原样写 Canvas Notes，不要意译',
  "软件自带的OpenCode不在，{name}只能聊天、不能动手：重新装一遍画布笔记。": '另一个软件的名字「画布笔记」，英文正式名 Canvas Notes：各种语言里都原样写 Canvas Notes，不要意译',
  '疑问': '阅读页右栏顶上分段的一项，和「AI 问答」并列：这篇里打了「看不懂」「有质疑」标签的地方都攒在这里，回头一条条讲。一个词（如 Questions）',
  '过一遍': '按钮：把攒下的「看不懂」「有质疑」一条条过一遍、看讲解。一两个词（如 Walk through）',
  '过一遍（{0} 条）': '按钮：把攒下的「看不懂」「有质疑」一条条过一遍，{0} 是条数（如 Walk through ({0})）',
  '本文引用 {0}': '文献列表里的小字：这篇文献是本文自己引用的那条，{0} 是参考文献编号，如 [16]（不是次数）',
  '质疑成立': '用户对标了「有质疑」那处的判断：我的质疑成立（论文这句站不住）',
  '质疑不成立': '用户对标了「有质疑」那处的判断：我的质疑不成立（论文这句没问题）',
  '还要查': '用户对标了「有质疑」那处的判断：还要再查资料才能定',
  '还不懂，换个讲法': '按钮：还没懂，让 AI 换一种讲法再讲一遍',
  '仍未懂，移回疑问': '按钮：之前标了「懂了」，其实还没懂，放回右栏「疑问」里待讲',
  '这篇的疑问': '右栏「疑问」页的标题：这篇论文里打了「看不懂」「有质疑」的地方',
  '尚无疑问': '右栏「疑问」页的空状态标题：这篇还没有打「看不懂」「有质疑」的地方',
  '意群': '阅读显示设置里一个开关的名字。意群是语言学和英语教学里的说法（sense group / thought group）：一句话里按意思切出来的一小块。打开后每句按意群切开，原文和译文里对应的块同色。位置很窄，一两个词',
  '一句一行，对应的意群同色': '「意群」开关旁边的一句说明：打开后一句原文配一句译文各占一行，原文和译文里对应的意群用同一种颜色。尽量短',
  '没拿到原文和译文的对应：{0}': '提示：向 AI 要「原文的哪一块对应译文的哪一块」没成功（意群显示、选中一边另一边跟着亮都用它），{0} 是原因',
  '模型给的意群在原文里对不上': '错误原因：AI 返回的意群片段在原文里找不到',
  '只看英文': '分段开关里的一个选项：只显示英文原文，不显示译文。位置很窄，两三个词，不要带「显示」这个动词（如 English only）',
  '只看{0}': '分段开关里的一个选项：只显示译文，{0} 是译文的语言名。位置很窄，不要带「显示」这个动词（如 {0} only）',
  '双语': '分段开关里的一个选项：原文和译文都显示。一个词',
  '浅色字': '译文样式的一个选项：译文用浅一些的字色。两个词以内',
  '浅底色': '译文样式的一个选项：译文加一块浅色的底。两个词以内',
  '排列': '阅读显示设置里的一行的名字：双语对照时原文和译文怎么排（上下，或者左右并排）。位置很窄，一个词',
  '上下': '「排列」的一个选项：译文排在每段原文的下面。一个词，尽量短',
  '左右': '「排列」的一个选项：原文在左、译文在右并排。一个词，尽量短',
  '全文翻译：一次翻完全文（一篇算一次）': '只有图标的按钮的悬停提示：先说按钮叫「全文翻译」，再说它做什么（把整篇论文一次翻译完，会员的用量里一篇只算一次）',
  '本机 Claude Code': 'AI 服务列表里的一项：用这台电脑上用户自己装好的 Claude Code 命令行。Claude Code 是产品名，原样保留',
  '用它的订阅，不用 Key': '「本机 Claude Code」这一项下面的一句说明：用的是 Claude Code 自己的订阅，不需要填 API Key。位置很窄，尽量短',
  '未找到': '输入框里的占位字：这台电脑上没找到 claude 命令',
  '正在查找…': '输入框里的占位字：正在这台电脑上找 claude 命令',
  '已找到，版本 {0}': '在这台电脑上找到了 Claude Code，{0} 是版本号',
  '未登录：在终端中运行 claude auth login，再点「重新检测」': 'claude auth login 是要在终端里原样输入的命令，不要翻译、不要改动；「重新检测」是旁边按钮的名字',
  '未登录：在终端中运行 claude auth login，再点「验证」': 'claude auth login 是要在终端里原样输入的命令，不要翻译、不要改动；「验证」是旁边按钮的名字',
  '怎么安装': '链接文字：点了打开 Claude Code 的安装说明',
  '重新检测': '按钮的提示：重新在这台电脑上找一遍 claude 命令',
  '一次买 1 个月': '按钮：一次性付款买 1 个月会员，到期不自动续费（和自动续费的订阅相对）',
  '一次买 1 年': '按钮：一次性付款买 1 年会员，到期不自动续费（和自动续费的订阅相对）',
  '一次买': '一次性付款买一段时间的会员，不自动续费',
  '{0} 等': '作者列表超过 3 人时的「等」，学术写法 et al.',
  '第 {0}': '阅读顺序里排第几（很窄的位置，尽量短，如 #{0}）',
  '新': '文件列表里的小标记：这一轮新建的文件',
  '改': '文件列表里的小标记：这一轮改过的文件（形容词，不是动词）',
  '多': '让 AI 在论文里标重点的数量三档里的「多标一些」',
  '少': '让 AI 在论文里标重点的数量三档里的「少标一些」',
  '适中': '让 AI 在论文里标重点的数量三档里的中间一档',
  '标多少': '标签：AI 标重点标多少（后面是 少 / 适中 / 多 三档）',
  '已读时长': '标签，后面跟阅读时长，如「读了 12 分钟」的「读了」，写成名词「已读时长」',
  '添加于': '标签，后面跟加入文献库的日期',
  '添加到': '标签，后面跟一个文件夹选择框：导入后放进哪个文件夹',
  '问你': '研究 Agent 的一个步骤名：Agent 向用户提问',
  '精细': '重排质量两档之一：精细重排（用 MinerU，慢、质量高）',
  '简单': '重排质量两档之一：简单重排（快、质量一般）',
  '纸张': '导出 PDF 时的纸张大小',
  '阅读': '菜单栏里的菜单名：阅读（缩放、翻页、对照这些命令）',
  '省心': '收费页会员一栏的小标签：不用自己配 Key，省事',
  '不买了': '按钮：正在等付款时点它取消这次购买',
  '卡片': '文献库两种视图之一：卡片视图（另一种是列表）',
  '出处': 'AI 回答里引用的原文位置',
  '还原': '按钮：把设置恢复成默认值',
  '最近打开': '文献库列表的列标题（也是排序项），列很窄，最多 14 个字符，如 Last opened',
  '添加时间': '文献库列表的列标题（也是排序项），列很窄，最多 14 个字符，如 Date added',
  '目录': '阅读页左栏四个标签之一，位置很窄，用最短的词，如 Contents',
  '图表': '阅读页左栏四个标签之一：论文里的图和表，用最短的词，如 Figures',
  '重点': '阅读页左栏四个标签之一：AI 标出的重点，用最短的词，如 Key points',
  '打开阅读': '文献库右侧速览栏底部的主按钮，位置窄，最多 12 个字符，如 Open',
  '继续阅读': '文献库右侧速览栏底部的主按钮（读到一半的论文），位置窄，最多 12 个字符，如 Continue',
  '查看原文': '按钮：切到原始 PDF 或原文，位置窄，最多 12 个字符，如 Original',
  '上下对照': '阅读页标题栏模式切换的一格：双语对照，译文排在每段原文下面。位置窄，两三个词（如 Stacked）',
  '左右对照': '阅读页标题栏模式切换的一格：双语对照，原文在左、译文在右并排。位置窄，两三个词（如 Side by side）',
  '显示': '阅读页标题栏的按钮或设置的一行：打开显示设置（字号、字体、译文样式）。一个词（如 Display）',
  '关': 'AI 思考强度的一档：不思考（Off），或一个开关的「关」。一个词',
  '开': 'AI 思考强度的一档：只能开关的模型打开思考（On）。一个词',
  '低': 'AI 思考强度的一档：低（Low）。一个词',
  '中': 'AI 思考强度的一档：中（Medium）。一个词',
  '高': 'AI 思考强度的一档：高（High）。一个词',
  '很高': 'AI 思考强度的一档，比「高」再高一档（Extra high）。两个词以内',
  '最高': 'AI 思考强度的最高一档（Max）。一个词',
  '思考 · {0}': '问答输入框里的小按钮：思考强度，{0} 是现在的档（关、低、高……）。位置很窄（如 Thinking · {0}）',
  '思考强度': 'AI 回答前先思考多久、多深的档位（reasoning effort）',
  '总会先想': '这个 AI 模型每次回答前都会先思考，没有档位可选、也关不掉。很短（如 Always thinks）',
  '意群样式': '意群显示的上色方式：文字着色或下划线。很短',
  '文字着色': '意群样式之一：把字换成这一块的颜色。两个词以内（如 Colored text）',
  '下划线': '意群样式之一：字不变色，底下画一条同色的线（Underline）',
  '分割线': '译文样式之一：原文和译文之间画一条虚线隔开（Divider）',
  '高亮': '译文样式之一：译文每行铺一层淡色底（Highlight）',
  '马克笔': '译文样式之一：像荧光笔一样只涂字的下半截（Marker）',
  '模糊': '译文样式之一，学习用：译文模糊，鼠标移上去才看清（Blur）',
  '透明': '译文样式之一，学习用：译文几乎透明，鼠标移上去才出来（Transparent）',
  '学习': '译文样式格子上的小标签：这一种是学习用的（先自己读英文）。一个词',
  '意群时不画': '译文样式格子上的小标签：意群用下划线显示时，这种样式先不画。很短（如 Off with sense groups）'
}

// 译文里只写了 {0|单|复} 没写数字 {0} 的，把数字补在前面
function fixPlural(key, text) {
  let out = text
  for (const [, i] of key.matchAll(/\{(\d+)\}/g)) {
    if (out.includes(`{${i}}`)) continue
    out = out.replace(new RegExp(`\\{${i}\\|[^}]*\\}`), (m) => `{${i}} ${m}`)
  }
  return out
}

async function translate(lang, batch) {
  const body = {
    model: 'deepseek-flash',
    response_format: { type: 'json_object' },
    temperature: 0.2,
    messages: [
      {
        role: 'system',
        content: [
          `你在给一个 Mac 上读英文论文的软件 ParaRead 翻译界面文案，从简体中文翻成${LANGS[lang]}。`,
          '要求：简短、自然，照 macOS 应用在这种语言里的惯用说法（按钮用动词，菜单项句末的 … 保留）。',
          '占位 {0} {1} 原样保留，位置按目标语言的语序放。要分单复数时在数字后面写 {0|单数词|复数词}，程序按第 0 个参数选一个词；它只输出词、不输出数字，所以数字的 {0} 仍然要写，例如 "{0} {0|paper|papers}"。',
          '「」换成目标语言的引号；⌘ ⌥ ⇧ ↩ 这些键位符号、产品名（ParaRead、MinerU、Zotero、Scholaread、DeepSeek、PDF、EPUB、Key、API Key、LaTeX、Markdown、Finder）不翻。',
          '术语：重排 = reflow（把 PDF 转成能逐段对照的网页排版）；对照 = side-by-side / bilingual（原文和译文逐段对照）；速览 = glance（一页看完论文要点的视图，标签上用一个短词）；文献库 = library；自带 Key = bring your own key；授权码 = license code；会员 = membership。',
          '文案可能是句子的一段（前后接变量），照字面翻，不要补全句子，不要加句号。',
          '只输出 JSON：{"1": "译文", "2": "译文", …}，编号和输入一一对应。',
          ...batch.filter((k) => NOTES[k]).map((k) => `「${k}」用在：${NOTES[k]}`)
        ].join('\n')
      },
      { role: 'user', content: JSON.stringify(Object.fromEntries(batch.map((k, i) => [i + 1, k]))) }
    ]
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch('https://api.deepseek.com/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(180_000) })
    if (!r.ok) {
      if (attempt === 2) throw new Error(`DeepSeek ${r.status}：${(await r.text()).slice(0, 200)}`)
      continue
    }
    const out = JSON.parse((await r.json()).choices[0].message.content)
    const got = batch.map((_, i) => out[String(i + 1)])
    if (got.every((x) => typeof x === 'string' && x)) return got
  }
  throw new Error(`${lang}：一批文案三次都没翻全`)
}

// 占位对不上的译文不要（{0} 少了、多了）
const holes = (s) => [...new Set([...s.matchAll(/\{(\d+)[|}]/g)].map((m) => m[1]))].sort().join(',')

async function main() {
  const check = process.argv.includes('--check')
  const only = process.argv.includes('--lang') ? process.argv[process.argv.indexOf('--lang') + 1] : null
  const keys = collectKeys()
  const all = [...keys].sort()
  console.log(`源码里 ${all.length} 条文案`)
  if (check) {
    for (const { lang, missing, extra } of checkTables(keys)) {
      console.log(`${lang}：缺 ${missing.length}，多 ${extra.length}`)
      if (missing.length || extra.length) process.exitCode = 1
    }
    return
  }
  for (const lang of Object.keys(LANGS)) {
    if (only && only !== lang) continue
    const file = path.join(ROOT, 'src/i18n', `${lang}.json`)
    const dict = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const [i, a] of process.argv.entries()) if (a === '--redo') delete dict[process.argv[i + 1]]
    if (process.argv.includes('--renote')) for (const k of Object.keys(NOTES)) delete dict[k]
    const missing = all.filter((k) => dict[k] === undefined)
    const extra = Object.keys(dict).filter((k) => !keys.has(k))
    console.log(`${lang}：缺 ${missing.length}，多 ${extra.length}`)
    if (missing.length && !process.env.DEEPSEEK_API_KEY) throw new Error('要 DEEPSEEK_API_KEY')
    const batches = []
    for (let i = 0; i < missing.length; i += 40) batches.push(missing.slice(i, i + 40))
    let bad = 0
    // 一次 6 批并发
    for (let i = 0; i < batches.length; i += 6) {
      const res = await Promise.all(batches.slice(i, i + 6).map((b) => translate(lang, b).then((got) => [b, got])))
      for (const [b, got] of res)
        b.forEach((k, j) => {
          if (holes(k) === holes(got[j])) dict[k] = fixPlural(k, got[j])
          else bad++
        })
    }
    for (const k of extra) delete dict[k]
    for (const k of Object.keys(dict)) dict[k] = fixPlural(k, dict[k])
    fs.writeFileSync(file, JSON.stringify(Object.fromEntries(Object.keys(dict).sort().map((k) => [k, dict[k]])), null, 2) + '\n')
    if (bad) console.log(`  ${bad} 条占位对不上，没收，再跑一次`)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
