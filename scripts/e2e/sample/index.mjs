// 端到端的样本论文和它们里面的字：没给 E2E_PAPER / E2E_PAPER2 时脚本用这两篇（drive.mjs 的 PAPER、PAPER2）。
// 脚本要找的字从这里拿：给了别的论文时，找字的那几步按这里的说法跳过或改用读出来的字（各脚本里写着）。
import { fileURLToPath } from 'node:url'
import { A, B } from './text.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
export const SAMPLE_A = `${HERE}paper-a.pdf`
export const SAMPLE_B = `${HERE}paper-b.pdf`
/** 认得这两篇的假 MinerU（输出是真 MinerU 录下来的） */
export const FAKE_MINERU = `${HERE}fake-mineru.sh`
export const TITLE_A = A.title.join(' ')
export const TITLE_B = B.title.join(' ')
/** 样本 A 的第一页（原文模式）里一定有的一句：第 1 页、引言第二段 */
export const PAGE1_PHRASE = 'memory wall'
/** 样本 A 第 1 页右栏里的一句（灵感库从原文模式收句子用） */
export const PAGE1_RIGHT = 'A key strength of attention'
/** 样本 A 的参考文献编号（引用角标、跳转用）：正文里第一次出现的是 [1] */
export const FIRST_CITE = '[1]'

/**
 * 灵感库（inspiration.mjs）在样本 A 里收的几句：[开头, 结尾]、在第几页、小节名。
 * one：对照模式里三样都填的那句；two：什么都不填的；doubt：先打「有质疑」再收的；pdf：原文模式里从文字层拖的；
 * only：只有 one 那句里有的一个词（搜索用）
 */
export const INSPIRATION = {
  one: { a: 'StreamGAT shows that graph attention can run', b: 'window of past samples', page: 3, section: /CONCLUSION/ },
  two: { a: 'Energy was measured on a development board', b: 'with a current probe' },
  doubt: { a: 'The small loss in accuracy comes from the moving summary', b: 'sixty second window' },
  pdf: { a: 'A key strength', b: 'explain its alarms', page: 1, section: /RELATED WORK/ },
  only: 'running'
}

/**
 * 选一边另一边跟着亮（link.mjs）：样本 A 引言第一段三句。second 在第二句里，third 认第三句的原文，cross 跨第二、第三句
 */
export const LINK = {
  second: 'detect stress reliably with deep networks',
  third: /Such networks|hundreds of kilobytes|full window/,
  cross: 'signal at once [2]. Such networks'
}
