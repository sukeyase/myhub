export interface ImportedCategoryMember {
  resourceType: string
  resourceId: string
}

export interface ImportedCategoryLinkOutcome {
  ok: boolean
  addedCount: number
  message?: string
}

export interface ApplyImportedCategoryMembershipsOptions {
  api: (input: {
    members: ImportedCategoryMember[]
    addCategoryIds: string[]
    removeCategoryIds: string[]
  }) => Promise<{ ok: boolean; data?: { addedCount?: number }; code?: string; message?: string }>
  categoryIds: string[]
  members: ImportedCategoryMember[]
  /** Empty allowed type list means unrestricted, matching categoryMembersApply. */
  allowedResourceTypesByCategory: Map<string, string[]>
}

/**
 * Attach successfully saved resources to compatible custom categories. Each
 * categoryMembersApply call respects the IPC's 500-member and 32-category caps.
 */
export async function applyImportedCategoryMemberships(
  options: ApplyImportedCategoryMembershipsOptions,
): Promise<ImportedCategoryLinkOutcome> {
  const categoryIds = [...new Set((options.categoryIds || []).filter(id => typeof id === 'string' && id.length > 0))]
  if (categoryIds.length > 32) return { ok: false, addedCount: 0, message: '一次最多加入 32 个分类' }
  const members = [...new Map((options.members || [])
    .filter(member => member && typeof member.resourceType === 'string' && typeof member.resourceId === 'string' && member.resourceId)
    .map(member => [`${member.resourceType}\u0000${member.resourceId}`, member])).values()]
  if (categoryIds.length === 0 || members.length === 0) return { ok: true, addedCount: 0 }

  let hadInvalidCategory = false
  const groups = new Map<string, { categoryIds: string[]; allowedTypes: string[] }>()
  for (const categoryId of categoryIds) {
    const allowedTypes = options.allowedResourceTypesByCategory.get(categoryId)
    if (!allowedTypes) { hadInvalidCategory = true; continue }
    const normalizedTypes = [...new Set(allowedTypes)].sort()
    const signature = JSON.stringify(normalizedTypes)
    const group = groups.get(signature) || { categoryIds: [], allowedTypes: normalizedTypes }
    group.categoryIds.push(categoryId)
    groups.set(signature, group)
  }

  let addedCount = 0
  let failureMessage = hadInvalidCategory ? '部分所选分类已失效，无法关联' : ''
  let anyCompatibleMembers = false
  for (const group of groups.values()) {
    const compatible = group.allowedTypes.length === 0
      ? members
      : members.filter(member => group.allowedTypes.includes(member.resourceType))
    if (compatible.length === 0) continue
    anyCompatibleMembers = true
    for (let start = 0; start < compatible.length; start += 500) {
      try {
        const result = await options.api({
          members: compatible.slice(start, start + 500),
          addCategoryIds: group.categoryIds,
          removeCategoryIds: [],
        })
        if (result?.ok) addedCount += result.data?.addedCount || 0
        else failureMessage = result?.message || '资源已保存，但分类关联失败'
      } catch {
        failureMessage = '资源已保存，但分类关联失败'
      }
    }
  }
  if (groups.size > 0 && !anyCompatibleMembers && !failureMessage) failureMessage = '所选分类与已导入资源类型不兼容'
  return { ok: !failureMessage, addedCount, ...(failureMessage ? { message: failureMessage } : {}) }
}
