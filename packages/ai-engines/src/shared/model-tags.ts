/**
 * 模型把自己的标签当成字写进回答：去掉。不碰 Node，主进程（ClaudeText 边出边去）和界面（显示已经存下的）用同一份。
 *
 * 认三种（2026-12-14 task-8nwdq，ParaRead 用户存下的划词解释以「<answer>」开头，译文页悬停提示里露着）：
 * 1. 档位标记：thinking_mode、reasoning_effort 一类（名字里带 thinking / effort / reasoning / budget），一对标记中间是档位，
 *    在哪儿都去掉（task-615my、task-c3zc8 录到的「<thinking_mode>auto</thinking_mode>」漏在开头和正文中间）。
 * 2. 包整段回答的：answer、final_answer、response。模型照提示词里常见的「把回答放进 <answer>」的写法自己包了一层，
 *    只认整段开头的开标签（去掉）和它对应的闭标签（去掉最后一个），中间的字照留。
 * 3. 写在正文里的思考：think（DeepSeek R1、QwQ 一类）、thinking、reasoning、reflection、scratchpad。
 *    只认整段开头的一整块（开、闭标签都在），连里面的字一起去掉；只有开标签、没写完的只去掉开标签（存下的字不整段藏掉）。
 * 2、3 只认开头：讲大模型的论文时回答里会正经写到「<think>」「<answer>」，正文中间的不动。
 */

/** 档位标记的名字 */
export const CTRL_TAG = '[a-z_]*(?:thinking|effort|reasoning|budget)[a-z_]*'
/** 一对档位标记（内容最多 60 个字，不跨标记） */
export const CTRL_PAIR = new RegExp(`<(${CTRL_TAG})>[^<]{0,60}</\\1>`, 'g')
/** 包整段回答的标签 */
export const WRAP_TAGS = ['answer', 'final_answer', 'response'] as const
/** 写在正文里的思考 */
export const THINK_TAGS = ['think', 'thinking', 'reasoning', 'reflection', 'scratchpad'] as const

const WRAP_OPEN = new RegExp(`^\\s*<(${WRAP_TAGS.join('|')})>[ \\t]*\\n?`)
const THINK_BLOCK = new RegExp(`^\\s*<(${THINK_TAGS.join('|')})>[\\s\\S]*?</\\1>\\s*`)
const THINK_OPEN = new RegExp(`^\\s*<(${THINK_TAGS.join('|')})>\\s*`)
/** 末尾只有闭标签（开头那一截已经被别处去掉了） */
const WRAP_CLOSE_END = new RegExp(`\\s*</(${WRAP_TAGS.join('|')})>\\s*$`)
const ALL_HEAD = [...WRAP_TAGS, ...THINK_TAGS]

/** 一段字是不是只写了半个开头标签（「<」「<ans」「<answer」）：边出边显示时先不给 */
export const partialHeadTag = (s: string): boolean => {
  const m = /^\s*<([a-z_]*)$/.exec(s)
  return !!m && ALL_HEAD.some((n) => n.startsWith(m[1]!))
}

/**
 * 开头的包裹标签、思考块去掉。返回剩下的字和去掉的包裹标签名（调用方据此去掉它的闭标签）。
 * 开头可以连着几层：思考块后面再包一层 answer。
 */
export function stripHeadTags(s: string): { text: string; wrap: string | null } {
  let text = s
  let wrap: string | null = null
  for (let i = 0; i < 4; i++) {
    const think = THINK_BLOCK.exec(text)
    if (think) {
      text = text.slice(think[0].length)
      continue
    }
    const w = WRAP_OPEN.exec(text)
    if (w && !wrap) {
      wrap = w[1]!
      text = text.slice(w[0].length)
      continue
    }
    const open = THINK_OPEN.exec(text)
    if (open) {
      text = text.slice(open[0].length)
      continue
    }
    break
  }
  return { text: text === s ? s : text.replace(/^\s+/, ''), wrap }
}

/** 去掉包裹标签 name 的闭标签（最后一个）；边出边显示时末尾还没写完的那半截（「</ans」）也去掉 */
export function stripWrapClose(s: string, name: string): string {
  const close = `</${name}>`
  const at = s.lastIndexOf(close)
  if (at >= 0) return s.slice(0, at).replace(/\s+$/, '') + s.slice(at + close.length).replace(/\s+$/, '')
  const part = /<\/[a-z_]*$/.exec(s)
  return part && close.startsWith(part[0]) ? s.slice(0, part.index).replace(/\s+$/, '') : s
}

/** 整段字（存下的、答完的、边出边显示的）去掉模型标签；没有标签时原样返回同一个字符串 */
export function stripModelTags(s: string): string {
  if (!s.includes('<')) return s
  if (partialHeadTag(s)) return ''
  const head = stripHeadTags(s.replace(CTRL_PAIR, ''))
  const text = head.wrap ? stripWrapClose(head.text, head.wrap) : head.text.replace(WRAP_CLOSE_END, '')
  return text === s ? s : text.replace(/^\s+/, '')
}
