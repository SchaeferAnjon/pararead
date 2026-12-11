// 命令行自己的一步（全能模式下跑命令、读写文件、上网）写成一行人话：对话里的步骤行、子 Agent 条「在做哪一步」用同一个说法（task-wejy8 从 ChatPanel 搬来）
import { t } from './i18n'

export function stepLabel(tool: string, input: Record<string, unknown>): { label: string; code?: string } {
  const str = (k: string): string => (typeof input[k] === 'string' ? (input[k] as string) : '')
  const cut = (x: string, n = 40): string => {
    const one = x.replace(/\s+/g, ' ').trim()
    return one.length > n ? one.slice(0, n) + '…' : one
  }
  const tail = (p: string): string => (p.length > 44 ? '…' + p.slice(-43) : p)
  switch (tool) {
    case 'Bash':
      return { label: t('运行命令'), code: cut(str('command')) }
    case 'Read':
      return { label: t('读'), code: tail(str('file_path')) }
    case 'Write':
      return { label: t('写'), code: tail(str('file_path')) }
    case 'Edit':
    case 'MultiEdit':
      return { label: t('改'), code: tail(str('file_path')) }
    case 'Glob':
      return { label: t('查找文件'), code: cut(str('pattern')) }
    case 'Grep':
      return { label: t('搜「{0}」', cut(str('pattern'), 24)) }
    case 'WebSearch':
      return { label: t('联网搜索「{0}」', cut(str('query'), 24)) }
    case 'WebFetch':
      return { label: t('读网页'), code: cut(str('url')) }
    case 'Task':
    case 'Agent':
      return { label: t('开子 Agent：{0}', cut(str('description') || str('prompt'), 24)) }
    default:
      return { label: t('用 {0}', tool) }
  }
}
