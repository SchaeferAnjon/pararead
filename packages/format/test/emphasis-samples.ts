/**
 * 加粗、斜体的样本（task-87ztb）：@cn/format、画布笔记（编辑器、回答、表格格子）、ParaRead、画布今日、画布订阅、MeetCaption 的测试共用这一份。
 */

/** 中文笔记里常见的写法：结束的记号前面是标点、后面紧跟字（CommonMark 关不上，这里要关上） */
export const CJK_BOLD: string[] = [
  '**离跑出第一组结果大概走了一半。**基础够了',
  '**下一步：**读 14 ASCERTAIN',
  '看**（全角括号）**里',
  '**（注）**后面',
  '这是**「直角引号」**里',
  '这是**“弯引号”**里',
  '**为什么？**因为',
  '**注意！**这里',
  '**说到这里……**后面',
  '**第一，**然后',
  '**甲、**乙',
  '**收尾。**',
  '中文**English**中文',
  '**Note：**中文',
  '**下一步:**读',
]

/** CommonMark 原来的结果（照规范的例子）：改了规则也不变。bold 是这一句里该不该出加粗 */
export const CM_KEEP: { md: string; bold: boolean }[] = [
  { md: '**foo**bar', bold: true },
  { md: 'foo**bar**', bold: true },
  { md: 'a**"foo"**', bold: false },
  { md: '** foo **', bold: false },
  { md: '**foo **', bold: false },
  { md: '**Next:**read', bold: false },
  { md: '**foo.**bar', bold: false },
  { md: '__foo__bar', bold: false },
  { md: '中__文__字', bold: false },
]

/** 删除线（GFM 的 ~~）：同样几种写法，记号换成 ~~ */
export const CJK_STRIKE: string[] = CJK_BOLD.map((s) => s.replace(/\*\*/g, '~~'))

/** 删除线照 GFM 原来的结果：strike 是这一句里该不该出删除线 */
export const CM_KEEP_STRIKE: { md: string; strike: boolean }[] = [
  { md: '~~foo~~bar', strike: true },
  { md: 'a~~"foo"~~', strike: false },
  { md: '~~ foo ~~', strike: false },
  { md: '~~Next:~~read', strike: false },
]
