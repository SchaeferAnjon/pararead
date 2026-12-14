// 测试模式的假翻译服务（只在 E2E=1 时由 babeldoc.ts 用，scripts/e2e/sent-no.mjs 设 globalThis.paraReadTrFake）：
// 认 BabelDOC 的两种翻译请求（一批 JSON、单段），每个英文词换成一个汉字，BabelDOC 的记号（样式标签、占位符）原样留着，
// 每句开头写「第 k 句」（k 是编号），句末是「。」。按句编号的三种回法：zh 编号照抄，zh-drop 丢掉编号，zh-leak 把编号写成【k】。
import type { ChatMsg } from './glm'
import { BATCH_HEAD, SINGLE_HEAD } from './trFix'

const POOL = '研究数据方法结果模型信号分析实验系统网络特征识别压力情绪生理测量参与者视频图像时间空间注意力内存计算能量延迟预算传感器窗口样本精度速度设计任务处理学习训练评估比较提出使用显示表明发现结构层次'
const hash = (s: string): number => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
const MARK = /<\/?style[^>]*>|<\/?(?:b|code)>|\{v\d+\}/g

/** 一截英文（不带编号）→ 假中文：词换字，记号不动；原来以句号、问号、叹号结尾的补「。」 */
function zhText(en: string): string {
  let out = ''
  let k = 0
  const words = (t: string): string =>
    t
      .split(/\s+/)
      .filter((w) => /[A-Za-z0-9]/.test(w))
      .map((w) => (/^[\d.,%]+$/.test(w) ? w : POOL[hash(w.toLowerCase().replace(/[^a-z0-9]/g, '')) % POOL.length]))
      .join('')
  for (const m of en.matchAll(MARK)) {
    out += words(en.slice(k, m.index)) + m[0]
    k = m.index + m[0].length
  }
  out += words(en.slice(k))
  return /[.!?]["”’)\]]*\s*$/.test(en.replace(MARK, '')) ? `${out}。` : out
}

/** 一段（可能带 ⟦k⟧ 编号）→ 假译文 */
function zhPara(input: string, mode: string): string {
  const parts = input.split(/⟦(\d+)⟧/)
  if (parts.length === 1) return zhText(input)
  let out = zhText(parts[0])
  for (let i = 1; i < parts.length; i += 2) {
    const k = parts[i]
    const mark = mode === 'zh' ? `⟦${k}⟧` : mode === 'zh-leak' ? `【${k}】` : ''
    // ui-text-keep：测试模式假翻译服务编的译文，不上界面
    out += `${mark}第${k}句${zhText(parts[i + 1])}`
  }
  return out
}

/** 假翻译服务回的字 */
export function fakeZh(messages: ChatMsg[], mode: string): string {
  const last = messages[messages.length - 1]?.content
  const content = typeof last === 'string' ? last : ''
  const b = content.indexOf(BATCH_HEAD)
  if (b >= 0) {
    const items = JSON.parse(content.slice(b + BATCH_HEAD.length)) as { id: number; input: string }[]
    return JSON.stringify(items.map((it) => ({ id: it.id, output: zhPara(it.input, mode) })))
  }
  const s = content.lastIndexOf(SINGLE_HEAD)
  return s >= 0 ? zhPara(content.slice(s + SINGLE_HEAD.length).trim(), mode) : '[]'
}
