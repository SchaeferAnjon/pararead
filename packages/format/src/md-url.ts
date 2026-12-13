/** 网址写进 Markdown 链接的括号里：括号、空白换成 %xx，链接不断 */
export const mdUrl = (url: string) => url.replace(/[()\s]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))
