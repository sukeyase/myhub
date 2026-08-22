/**
 * 资源卡片展示类型
 *
 * 继承 ResourceReference 的精确引用能力，并包含卡片展示所需的完整字段。
 */

import type { ResourceReference } from './resourceReference'

export interface ResourceCardItem extends ResourceReference {
  /** 资源名称 */
  name: string
  /** 分类/来源标签 */
  category?: string
  /** 描述 */
  description?: string
  /** 缩略图 */
  thumbnail?: string
  /** 图片（兼容字段） */
  image?: string
  /** 封面（兼容字段） */
  cover?: string
  /** 最后访问时间 */
  lastAccessed?: string | null
  /** 徽章文本 */
  badge?: string
  /** 额外元数据 */
  metadata?: Record<string, unknown>
}
