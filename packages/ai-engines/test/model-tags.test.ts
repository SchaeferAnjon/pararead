// 模型标签（shared/model-tags.ts，task-8nwdq）：界面显示存下的字、ClaudeText 边出边去用同一份
import { describe, expect, it } from 'vitest'
import { partialHeadTag, stripModelTags } from '../src/shared/model-tags'

describe('stripModelTags', () => {
  it('开头的 <answer> 和结尾的 </answer> 去掉（用户那条的样子）', () => {
    expect(stripModelTags('<answer>在这段里，DEAP 是一个数据集（引用 [10]）。\n\n**DEAP 是什么**：全称 *Database*。</answer>')).toBe('在这段里，DEAP 是一个数据集（引用 [10]）。\n\n**DEAP 是什么**：全称 *Database*。')
  })
  it('只有开头没有结尾（存的时候被截断了）也去掉开头', () => {
    expect(stripModelTags('<answer>在这段里，DEAP 是一个数据集')).toBe('在这段里，DEAP 是一个数据集')
  })
  it('final_answer、response 一样', () => {
    expect(stripModelTags('<final_answer>好。</final_answer>')).toBe('好。')
    expect(stripModelTags('  <response>\n好。\n</response>\n')).toBe('好。')
  })
  it('开头的思考块连内容去掉：think、thinking、reasoning、reflection、scratchpad', () => {
    for (const tag of ['think', 'thinking', 'reasoning', 'reflection', 'scratchpad']) expect(stripModelTags(`<${tag}>先想想\n再想想</${tag}>\n\n答案是 2。`)).toBe('答案是 2。')
  })
  it('思考块没写完：只去掉开标签，存下的字不整段藏掉', () => {
    expect(stripModelTags('<thinking>先想想')).toBe('先想想')
  })
  it('档位标记在哪儿都去掉：开头、中间', () => {
    expect(stripModelTags('<thinking_mode>auto</thinking_mode>好。')).toBe('好。')
    expect(stripModelTags('负导数比例<thinking_mode>auto</thinking_mode>却小')).toBe('负导数比例却小')
  })
  it('只剩结尾的 </answer>（开头那截已经被去掉了）也去掉', () => {
    expect(stripModelTags('DEAP 是基线。\n</answer>')).toBe('DEAP 是基线。')
  })
  it('正文中间的标签不动：讲 R1 论文、写 HTML 的', () => {
    const s = '格式奖励要求把推理写进 <think> 标签、答案写进 <answer> 标签。'
    expect(stripModelTags(s)).toBe(s)
    expect(stripModelTags('H<sub>2</sub>O，a < b')).toBe('H<sub>2</sub>O，a < b')
    expect(stripModelTags('`<answer>` 是标签')).toBe('`<answer>` 是标签')
  })
  it('没有标签时返回同一个字符串', () => {
    const s = '普通的笔记 **加粗**'
    expect(stripModelTags(s)).toBe(s)
  })
  it('边出边显示：开头只写了半个标签先不给，闭标签写到一半也不给', () => {
    expect(stripModelTags('<ans')).toBe('')
    expect(stripModelTags('<')).toBe('')
    expect(stripModelTags('<answer>DEAP 是基线。</ans')).toBe('DEAP 是基线。')
    expect(partialHeadTag('<b')).toBe(false)
  })
})
