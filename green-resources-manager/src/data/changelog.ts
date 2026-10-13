export interface ChangelogEntry {
  // 版本号
  version: string
  // 版本发布日期
  date: string
  // 重构
  refactor?: string[]
  // 新功能
  features?: string[]
  // 体验优化
  experience?: string[]
  // bug 修复
  bugfixes?: string[]
  /** 发版时可配置的注意事项；当前发布记录为空。 */
  notice?: string
}

/** 当前没有已发布的更新记录；保留数组和条目类型供现有调用方兼容。 */
export const changelogEntries: ChangelogEntry[] = []

/** 根据版本号取匹配的更新记录；没有已发布记录时诚实返回 undefined。 */
export function getLatestChangelogEntry(version: string): ChangelogEntry | undefined {
  const normalized = version.replace(/^v/i, '')
  const found = changelogEntries.find(
    (entry) => entry.version.replace(/^v/i, '') === normalized,
  )
  return found || changelogEntries[0]
}
