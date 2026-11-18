/**
 * Round 23C 批 3 返工｜分类“更多”菜单 Teleport 浮层定位辅助（仅测试使用）
 *
 * 背景（ACCEPT-112 P1）：菜单浮层经 <Teleport to="body"> 挂载为 document.body 直接子节点，
 * 不再是 .category-card 的后代。本辅助统一提供“真实 Teleport DOM”的查询入口，
 * 供 round23-category-card-menu 等定向测试使用；只封装 document 查询，不引入生产逻辑。
 */
import { DOMWrapper } from '@vue/test-utils'

export type TeleportedMenu = DOMWrapper<HTMLElement>

/** 返回当前打开且直接挂在 document.body 下的唯一浮层根；未打开时返回 null。 */
export function findTeleportedMenu(): TeleportedMenu | null {
  for (const child of Array.from(document.body.children)) {
    if (child.matches('[data-testid="category-more-menu"]')) {
      return new DOMWrapper(child as HTMLElement)
    }
  }
  return null
}

/** 同上，但未找到时直接抛错（用于“必须已打开”的前置断言）。 */
export function requireTeleportedMenu(): TeleportedMenu {
  const menu = findTeleportedMenu()
  if (!menu) throw new Error('document.body 下未找到 category-more-menu 浮层')
  return menu
}

/** 统计 body 下当前活动浮层数量（多实例泄漏检测）。 */
export function countActiveMenus(): number {
  let n = 0
  for (const child of Array.from(document.body.children)) {
    if (child.matches('[data-testid="category-more-menu"]')) n += 1
  }
  return n
}
