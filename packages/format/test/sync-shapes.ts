// 同步冲突测试共用的形状（packages/format/test/sync-conflict.test.ts、apps/apple/test/sync-conflict-fixtures.test.ts）

export const stroke = (id: string, g: string, c = '#1d2421', t?: number) => `{"id":"${id}","g":"${g}","pen":"pen","c":"${c}"${t ? `,"t":${t}` : ''},"p":"0,0,250,500,0;100,100,250,500,8"}`

/** 用户那次：分叉点 54 笔（6 组），一边擦 50 笔（只留第 1 组 4 笔、另 5 个组行跟着删），一边新加 1 组 14 笔 */
export function userShape() {
  const base = ['{"ink":1}']
  let n = 0
  for (let g = 1; g <= 6; g++) {
    base.push(`{"g":"ga00000${g}","x":10,"y":20}`)
    for (let i = 0; i < 9; i++) base.push(stroke(`s${String(n++).padStart(7, '0')}`, `ga00000${g}`))
  }
  const local = base.filter((l) => (!l.startsWith('{"id"') || /"id":"s000000[0-3]"/.test(l)) && (!l.startsWith('{"g"') || l.includes('ga000001')))
  const remote = [...base, '{"g":"gb000001","x":50,"y":60}', ...Array.from({ length: 14 }, (_, i) => stroke(`t${String(i).padStart(7, '0')}`, 'gb000001'))]
  const j = (xs: string[]) => xs.join('\n') + '\n'
  return { base: j(base), local: j(local), remote: j(remote) }
}
