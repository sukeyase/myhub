/**
 * 统一资源引用类型
 *
 * resourceId + resourceType + pageId 共同用于精确定位资源。
 * 禁止使用数组下标或名称作为资源身份。
 */

export interface ResourceReference {
  /** 资源的稳定唯一 ID */
  resourceId: string
  /** 规范化的资源类型（对应数据库表名） */
  resourceType: string
  /** 资源所在页面 ID */
  pageId: string
}
