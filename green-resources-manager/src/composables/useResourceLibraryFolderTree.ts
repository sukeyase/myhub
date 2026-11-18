/**
 * useResourceLibraryFolderTree — Round 23D 阶段一（第三个内部步骤）
 *
 * 专用文件夹树列的“类型化表现适配层”。它只作为 GenericResourceView 既有文件夹树
 * 所有者的表现适配：接收 GRV 已有的 useResourceFolders / useFolderTree 状态与派生输入，
 * 推导可见树行、面包屑、树搜索展示状态，并把树搜索命中映射为带祖先上下文的展示行。
 *
 * 约束（本轮强制）：
 *  - 不复制权威 folders / expandedIds / nodeStates / childrenCache（仅作为 Ref/getter 读取）。
 *  - 不调用第二次 folderList / folderChildren 加载流程；不注册 IPC listener。
 *  - 不创建全局 store、不写 URL query；不引入第二套 selection / filter / pagination / 广播状态。
 *  - 全部推导为同步 computed；无异步派生，因此不伪造 generation / requestId / dispose。
 *  - 对异常父子关系设置 visited 上界与节点数量上界，防止无限递归。
 *
 * 本文件不包含任何 IPC 调用、composable 内建数据加载、类型断言逃逸或 TS 抑制注释。
 */
import { computed, ref, type Ref } from 'vue'
import type { ResourceFolderData } from '../types/ResourceFolder'
import type { TreeNodeState, TreeChildrenCache } from './useFolderTree'

// ---------------------------------------------------------------------------
// 展示行类型
// ---------------------------------------------------------------------------

/** 文件夹树可见行（文件夹节点或资源叶子）。 */
export interface ResourceFolderTreeRow {
  kind: 'folder' | 'resource'
  /** 文件夹行 = folder.id；资源行 = 资源规范 id（字符串）。 */
  id: string
  /** 显示名称。 */
  name: string
  /** 树深度（顶层为 0）。 */
  depth: number
  /** 文件夹行的直接父级 folderId（顶层为 null）；资源行 = 所属文件夹 id。 */
  parentFolderId: string | null
  /** 文件夹行携带的真实文件夹对象。 */
  folder?: ResourceFolderData
  /** 资源行携带的真实资源对象（来自 childrenCache）。 */
  resource?: Record<string, unknown>
  /** 文件夹行是否已展开。 */
  expanded?: boolean
  /** 该节点是否正加载子项。 */
  loading?: boolean
  /** 该节点加载错误。 */
  error?: string | null
  /** 是否为当前面包屑/导航目标。 */
  isCurrent?: boolean
}

/** 面包屑段：根（id=null，页面根）到当前文件夹。 */
export interface FolderBreadcrumbSegment {
  id: string | null
  name: string
}

/** 树搜索命中展示行（带祖先上下文）。 */
export interface FolderTreeSearchRow {
  kind: 'folder' | 'resource'
  /** 命中目标标识：folder.id 或 resourceId。 */
  id: string
  name: string
  /** 祖先路径展示（根到直接父级，不含自身）。 */
  path: string[]
  /** 命中类型规范 id（resource 命中才有意义）。 */
  resourceType?: string
  /** 归一化后的 ancestor 数组（供点击后展开/定位）。 */
  ancestors: Array<{ id: string; name: string; pageId: string; parentFolderId: string | null }>
  /** 真实命中对象（folder 或 resource）。 */
  raw: unknown
}

// ---------------------------------------------------------------------------
// 配置与上界
// ---------------------------------------------------------------------------

/** 树节点数量上界：防止异常 childrenCache / 超大树导致的不可控渲染。 */
export const RESOURCE_FOLDER_TREE_MAX_ROWS = 4000

// ---------------------------------------------------------------------------
// 输入类型
// ---------------------------------------------------------------------------

export interface UseResourceLibraryFolderTreeOptions {
  /** 当前页全部文件夹（folderComposable.folders）。 */
  folders: Ref<ResourceFolderData[]>
  /** 当前 pageId（currentPageId）。 */
  pageId: Ref<string>
  /** 权威展开集合（folderTree.expandedIds）。 */
  expandedIds: Ref<Set<string>>
  /** 权威节点状态（folderTree.nodeStates）。 */
  nodeStates: Record<string, TreeNodeState>
  /** 权威子项缓存（folderTree.childrenCache）。 */
  childrenCache: Ref<Map<string, TreeChildrenCache>>
  /** 权威 isExpanded 判定（folderTree.isExpanded）。 */
  isExpanded: (folderId: string) => boolean
  /** 搜索模式（folderTree.searchMode）。 */
  searchMode: Ref<boolean>
  /** 树搜索结果（folderTree.searchResults）。 */
  searchResults: Ref<readonly unknown[]>
  /** 搜索是否截断（folderTree.searchTruncated）。 */
  searchTruncated: Ref<boolean>
  /** 搜索跳过无效行数（folderTree.searchSkippedInvalid）。 */
  searchSkippedInvalid: Ref<number>
  /** 搜索加载中（folderTree.searchLoading）。 */
  searchLoading: Ref<boolean>
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

// 构建 parentFolderId -> child folders 的索引（仅本轮派生使用，不写回任何权威状态）。
function buildChildIndex(folders: ResourceFolderData[]): Map<string | null, ResourceFolderData[]> {
  const index = new Map<string | null, ResourceFolderData[]>()
  for (const f of folders) {
    const key = f.parentFolderId
    const list = index.get(key)
    if (list) list.push(f)
    else index.set(key, [f])
  }
  return index
}

// 按 parentFolderId 走链获取 ancestors（root -> current），带 visited 环保护。
function getFolderChain(currentId: string | null, index: Map<string | null, ResourceFolderData[]>): ResourceFolderData[] {
  const byId = new Map<string, ResourceFolderData>()
  for (const f of index.values()) for (const f2 of f) byId.set(f2.id, f2)
  const chain: ResourceFolderData[] = []
  const visited = new Set<string>()
  let cur = currentId
  while (cur && !visited.has(cur)) {
    visited.add(cur)
    const f = byId.get(cur)
    if (!f) break
    chain.unshift(f)
    cur = f.parentFolderId
  }
  return chain
}

/** 运行时“对象”守卫：把未知输入收窄为 Record，避免未守卫的 unknown 断言。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** 祖先段类型（与 repository.searchFolderTree 返回一致）。 */
interface AncestorEntry {
  id: string
  name: string
  pageId: string
  parentFolderId: string | null
}

/**
 * 归一化祖先链。未提供 → 空数组；提供但非数组 → null（视为非法命中，安全跳过）；
 * 数组 → 逐项校验（仅保留含 string id 的合法对象），返回归一化祖先链。
 */
function normalizeAncestors(value: unknown): AncestorEntry[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value)) return null
  const out: AncestorEntry[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    const id = item.id
    if (typeof id !== 'string' || id.length === 0) continue
    const name = typeof item.name === 'string' ? item.name : ''
    const pageId = typeof item.pageId === 'string' ? item.pageId : ''
    const parentFolderId = typeof item.parentFolderId === 'string' ? item.parentFolderId : null
    out.push({ id, name, pageId, parentFolderId })
  }
  return out
}

/**
 * 把未知搜索命中归一化为展示行（带祖先上下文）。
 * 输入必须是满足结构的真实命中（kind、folder/resource、id、ancestors）；非法命中安全返回 null（跳过）。
 */
function toSearchRow(hit: unknown): FolderTreeSearchRow | null {
  if (!isRecord(hit)) return null
  const ancestors = normalizeAncestors(hit.ancestors)
  if (ancestors === null) return null
  const kind = hit.kind
  if (kind === 'folder') {
    if (!isRecord(hit.folder)) return null
    const f = hit.folder
    const id = f.id
    if (typeof id !== 'string' || id.length === 0) return null
    const name = typeof f.name === 'string' && f.name.length > 0 ? f.name : '(未命名)'
    return {
      kind: 'folder',
      id,
      name,
      path: ancestors.map((a) => a.name || '(未命名)'),
      ancestors,
      raw: hit,
    }
  }
  if (kind === 'resource') {
    const resourceId = hit.resourceId
    if (typeof resourceId !== 'string' || resourceId.length === 0) return null
    if (!isRecord(hit.resource)) return null
    const resource = hit.resource
    const name = typeof resource.name === 'string' && resource.name.length > 0 ? resource.name : '(未命名)'
    return {
      kind: 'resource',
      id: resourceId,
      name,
      path: ancestors.map((a) => a.name || '(未命名)'),
      resourceType: typeof hit.resourceType === 'string' ? hit.resourceType : undefined,
      ancestors,
      raw: hit,
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// composable
// ---------------------------------------------------------------------------

export function useResourceLibraryFolderTree(opts: UseResourceLibraryFolderTreeOptions) {
  // 当前面包屑/导航目标文件夹 id（树导航显示状态，非资源 selection）。
  const currentFolderId = ref<string | null>(null)

  // ---- 可见树行（同步派生） ----
  const treeRows = computed<ResourceFolderTreeRow[]>(() => {
    const folders = opts.folders.value
    const childIndex = buildChildIndex(folders)
    const byId = new Map<string, ResourceFolderData>()
    for (const f of folders) byId.set(f.id, f)

    // 顶层：parentFolderId 为空，或父级不在本页文件夹集合（孤儿/恢复根）。
    const roots = folders.filter((f) => {
      if (f.parentFolderId === null || f.parentFolderId === '') return true
      return !byId.has(f.parentFolderId)
    })

    const rows: ResourceFolderTreeRow[] = []
    const visited = new Set<string>()
    let total = 0
    let truncated = false

    const pushFolder = (folder: ResourceFolderData, depth: number): void => {
      if (total >= RESOURCE_FOLDER_TREE_MAX_ROWS) { truncated = true; return }
      if (visited.has(folder.id)) return // 环保护：同一文件夹只渲染一次
      visited.add(folder.id)
      total++
      const cache = opts.childrenCache.value.get(folder.id) ?? null
      const state = opts.nodeStates[folder.id]
      const expanded = opts.isExpanded(folder.id)
      rows.push({
        kind: 'folder',
        id: folder.id,
        name: folder.name || '(未命名)',
        depth,
        parentFolderId: folder.parentFolderId ?? null,
        folder,
        expanded,
        loading: state?.loading ?? false,
        error: state?.error ?? null,
        isCurrent: currentFolderId.value === folder.id,
      })
      if (expanded) {
        const childFolders = childIndex.get(folder.id) ?? []
        for (const child of childFolders) {
          if (total >= RESOURCE_FOLDER_TREE_MAX_ROWS) { truncated = true; return }
          if (visited.has(child.id)) continue
          pushFolder(child, depth + 1)
        }
        // 资源叶子（仅来自既有 childrenCache，不触发二次加载）。
        if (cache) {
          for (const res of cache.resources) {
            if (total >= RESOURCE_FOLDER_TREE_MAX_ROWS) { truncated = true; return }
            if (!isRecord(res)) continue
            const resIdRaw = res.id
            const resId = typeof resIdRaw === 'string' ? resIdRaw : ''
            if (!resId) continue
            rows.push({
              kind: 'resource',
              id: resId,
              name: typeof res.name === 'string' && res.name.length > 0 ? res.name : '(未命名)',
              depth: depth + 1,
              parentFolderId: folder.id,
              resource: res,
            })
          }
        }
      }
    }

    for (const root of roots) {
      if (total >= RESOURCE_FOLDER_TREE_MAX_ROWS) { truncated = true; break }
      pushFolder(root, 0)
    }

    // 孤儿/环兜底：仅对“与任何根断链且不处于折叠后代的非连通环”的文件夹降级为顶层展示。
    // 折叠后代的父级仍在 byId 中且可沿链到达 null 父级，不属于孤儿，因此不显示（正常树语义）。
    const isDisconnectedCycle = (f: ResourceFolderData): boolean => {
      const seen = new Set<string>([f.id])
      let cur = f
      while (cur.parentFolderId) {
        if (seen.has(cur.parentFolderId)) return true // 环：未命中 null 父级即回头
        seen.add(cur.parentFolderId)
        const parent = byId.get(cur.parentFolderId)
        if (!parent) return true // 父级缺失（孤儿，本应已作根，此处兜底）
        cur = parent
      }
      return false // 能沿链到达 null 父级：属于可达根链的折叠后代，不显示
    }
    for (const f of folders) {
      if (total >= RESOURCE_FOLDER_TREE_MAX_ROWS) { truncated = true; break }
      if (visited.has(f.id)) continue
      if (!isDisconnectedCycle(f)) continue
      pushFolder(f, 0)
    }

    return rows
  })

  // ---- 面包屑（同步派生：根 -> 当前文件夹） ----
  const breadcrumb = computed<FolderBreadcrumbSegment[]>(() => {
    const segments: FolderBreadcrumbSegment[] = []
    if (currentFolderId.value === null) return segments
    const childIndex = buildChildIndex(opts.folders.value)
    const chain = getFolderChain(currentFolderId.value, childIndex)
    for (const f of chain) {
      segments.push({ id: f.id, name: f.name || '(未命名)' })
    }
    return segments
  })

  // ---- 树搜索展示（同步派生：读取既有 folderTree 搜索状态） ----
  const searchActive = computed<boolean>(() => opts.searchMode.value)
  const searchLoading = computed<boolean>(() => opts.searchLoading.value)
  const searchTruncated = computed<boolean>(() => opts.searchTruncated.value)
  const searchSkippedInvalid = computed<number>(() => opts.searchSkippedInvalid.value)
  const searchRows = computed<FolderTreeSearchRow[]>(() => {
    if (!opts.searchMode.value) return []
    const out: FolderTreeSearchRow[] = []
    for (const hit of opts.searchResults.value ?? []) {
      const row = toSearchRow(hit)
      if (row) out.push(row)
    }
    return out
  })

  function setCurrentFolder(id: string | null): void {
    currentFolderId.value = id
  }

  function isCurrent(id: string): boolean {
    return currentFolderId.value === id
  }

  return {
    treeRows,
    breadcrumb,
    currentFolderId,
    setCurrentFolder,
    isCurrent,
    searchActive,
    searchRows,
    searchLoading,
    searchTruncated,
    searchSkippedInvalid,
  }
}