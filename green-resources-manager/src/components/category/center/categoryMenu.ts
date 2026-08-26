/**
 * Round 23C 批 3｜分类“更多”菜单动作模型（唯一事实来源）
 *
 * 职责：
 * - 统一定义 CategoryCard / CategoryRow 下方“更多”菜单的每一项结构。
 * - 权限矩阵（设计 v4 §11.2）由页面对每个 kind 构建动作列表时强制：
 *   system 不提供 delete/moveParent；custom 不提供 reset/moveParent。
 *   本文件不承载权限逻辑，只定义动作形状。
 */

/**
 * 单个“更多”菜单动作。
 * - id：稳定动作标识（'search' | 'edit' | 'moveUp' | 'moveDown' |
 *   'toggleHidden' | 'reset' | 'delete'），供测试/断言定位。
 * - label：用户可见文案（已本地化）。
 * - iconKey：可选图标键（受信 iconRegistry 键），null 时只显示文字。
 * - danger：危险动作（默认 false）；组件把危险项统一置底并以分隔线与普通项隔离。
 * - disabled：明确禁用（默认 false）；不可用动作由页面直接不渲染，此处为兜底。
 * - onClick：动作触发回调（必须经由既有 useCategories/useRouter 封装，禁止绕过）。
 */
export interface CategoryMenuAction {
  id: string
  label: string
  iconKey: string | null
  danger?: boolean
  disabled?: boolean
  onClick: () => void
}
