/**
 * 正文里没写成链接的网址（https://…）：文档里 ⌘点（ctx/editor-menu.ts linkAt）、表格格子里 ⌘点、AI 回答里画成能点的链接（md-render.tsx）都按这一个认。
 * 网址里不会有的空白、尖括号、圆括号、方括号、引号停下；中文标点（，。；：、！？（）「」《》“”）也停下：AI 常把网址和中文标点、括号连着写。
 * 末尾的英文标点（. , ; : ! ?）不算网址的（句子结尾的句号）。汉字照算进网址（维基百科的中文网址），所以网址后面紧跟着汉字时要隔一个空格或标点。
 * 网址里成对的圆括号算进去（维基百科的「Cross-validation_(statistics)」，真 AI 回答里就有），不成对的「)」是外面括号的，不算（「(见 https://a.b/c)」）。
 */
const IN = `[^\\s<>()[\\]"'，。；：、！？（）「」《》“”]`
const END = `[^\\s<>()[\\]"'.,;:!?，。；：、！？（）「」《》“”]`
export const BARE_URL = new RegExp(`https?://(?:${IN}|\\(${IN}*\\))*(?:${END}|\\(${IN}*\\))`, 'g')

/** 一段字里所有没写成链接的网址：[from, to) 和网址本身 */
export function bareUrls(text: string): { from: number; to: number; url: string }[] {
  return [...text.matchAll(BARE_URL)].map((m) => ({ from: m.index!, to: m.index! + m[0].length, url: m[0] }))
}
