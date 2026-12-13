import { readProps } from './props'

/** 是不是微信读书同步来的书摘（开头属性里有书的编号 bookId）：软件和微信读书插件都按它认 */
export const isBookDigest = (text: string) => readProps(text).some((p) => p.key === 'bookId' && p.value.trim() !== '')
