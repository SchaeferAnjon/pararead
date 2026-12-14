import { familyIcon } from '@cn/family/icons'

/**
 * 画布笔记的彩色 App 图标（task-a7qv9，偏好「去画布笔记用彩色图标」）：ParaRead 里去画布笔记的入口（顶栏、右键菜单、回画布笔记）都用它。
 * 图在 @cn/family/icons，家族几个软件共用一份；14 到 24 像素用简化版
 */
export function CnIcon({ size = 16 }: { size?: number }) {
  return <img className="app-ic" src={familyIcon('canvas-notes', size)} width={size} height={size} alt="" draggable={false} />
}
