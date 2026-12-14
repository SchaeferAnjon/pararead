// 跳转记录（2026-12-14 task-ewzem 方向 A）：点引用、PDF 里的链接、输页码跳走之前记下读到的那一处，一串，最新的在最后。
// 阅读区底部的后退条、⌘[、触控板两指右扫都从这里退；不碰界面，能单测。

export interface JumpEntry<A> {
  /** 跳之前滚动区的 scrollTop（按内容找不回时的退路） */
  top: number
  /** 按内容记的位置（PDF：第几页、视口顶在那页的哪；重排：哪一段、离顶多少） */
  at: A | null
  /** 退到哪：「第 1 页」 */
  where: string
  /** 那一行的几个词（跳转记录菜单里显示） */
  quote: string
  /** 从哪一处跳的（同一个编号再点一次就是同一个 key）；空串表示不认得 */
  key: string
}

/** 最多记这么多步，再多丢最早的 */
export const JUMP_MAX = 50

/** 记一步。从同一处（同一个 key，或同一页、上下差不到 8 像素）再跳一次不重复记：留着第一次的，退回的还是第一次跳之前那一行 */
export function pushJump<A>(list: JumpEntry<A>[], e: JumpEntry<A>): JumpEntry<A>[] {
  const last = list[list.length - 1]
  const same = !!last && ((!!e.key && e.key === last.key) || (last.where === e.where && Math.abs(last.top - e.top) < 8))
  if (same) return list
  const next = [...list, e]
  return next.length > JUMP_MAX ? next.slice(next.length - JUMP_MAX) : next
}

/** 退 k 步：回到倒数第 k 条，它和它后面的都丢掉 */
export function backTo<A>(list: JumpEntry<A>[], k = 1): { to: JumpEntry<A> | null; list: JumpEntry<A>[] } {
  if (k < 1 || k > list.length) return { to: null, list }
  return { to: list[list.length - k], list: list.slice(0, list.length - k) }
}
