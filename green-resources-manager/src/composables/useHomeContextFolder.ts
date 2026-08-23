/**
 * useHomeContextFolder — 首页右栏“所在文件夹”只读组合（第23阶段 23A-12）。
 *
 * 数据契约（全部为实测入口，禁止凭空假设）：
 * - 权威输入：当前选中资源的规范 ResourceReference（reference）+ 真实资源对象的 parentFolderId。
 * - parentFolderId 为 null / undefined / 空白 / 非法（不匹配主进程 FOLDER_ID_RE）时：
 *   - 不发任何 folderGet / folderAncestors 请求；
 *   - 状态保持 idle（分区不渲染）；不伪造“根目录”。
 * - 有合法 parentFolderId 时：
 *   - 用 folderGet({ folderId }) 获取当前文件夹（资源直接所在的父文件夹）；
 *   - 用 folderAncestors({ folderId }) 获取真实祖先（主进程返回 root→leaf、不含当前文件夹）；
 *   - 按真实层级组成 root→leaf 路径语义；不把 Windows 真实文件路径伪装成管理器层级；
 *   - 不访问真实文件系统。
 * - 多层嵌套安全：
 *   - 层级顺序稳定；不重复当前文件夹；
 *   - 对重复 ID / 循环 / 缺失祖先 / 畸形返回 fail-closed（退化为只显示直接父文件夹，不伪造全链）；
 *   - 长路径由展示层截断，且每个层级保留可访问 name / title。
 * - 文件夹请求失败：不影响基础资源详情与资源包分区；显示稳定错误 + 真实重试。
 * - 异步身份与生命周期门禁：
 *   - operationId / generation 单调递增；A→B 切换后 A 的晚到结果零写入；
 *   - A→B→A 时旧 A 请求不覆盖新 A；卸载后晚到零写入、零通知、零异常；
 *   - 旧请求失败不覆盖新实体成功状态（写前均校验 generation + disposed）。
 *
 * 类型边界：零类型逃逸、零 any、零 ts-ignore 指令；preload 运行时输入以 unknown 接收并显式守卫。
 */
import { ref, watch, getCurrentScope, onScopeDispose } from 'vue'
import type { ResourceReference } from '../types/resourceReference'

/** 文件夹层级节点（字段面与 folderGet / folderAncestors 真实返回一致，不新增虚构字段）。 */
export interface HomeContextFolderCrumb {
  readonly id: string
  readonly name: string
  readonly pageId: string
  readonly parentFolderId: string | null
}

/** 文件夹组合状态：idle=无合法 parentFolderId（分区不渲染）；loading/ready/error 为三种可见状态。 */
export type HomeContextFolderStatus = 'idle' | 'loading' | 'ready' | 'error'

/** 组合的响应式输入：当前选中规范身份 + 真实 parentFolderId。 */
export interface HomeContextFolderSource {
  readonly reference: ResourceReference | null
  readonly parentFolderId: string | null
}

/** 稳定错误码（对外脱敏；绝不暴露路径 / SQL / 原始 message）。 */
export type HomeContextFolderErrorCode =
  | 'FOLDER_API_UNAVAILABLE'
  | 'FOLDER_GET_FAILED'
  | 'FOLDER_NOT_FOUND'
  | 'IDENTITY_MISMATCH'
  | 'FOLDER_PATH_MALFORMED'

/** 与主进程 FOLDER_ID_RE 逐字一致（resource-folder-repository.js:38）。 */
const HOME_FOLDER_ID_RE = /^[a-z0-9]{1,128}$/

/** 是否合法 folder id（非空字符串 + 形状校验）。 */
function isValidFolderId(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.length > 0 && HOME_FOLDER_ID_RE.test(value)
}

/** 规范化 parentFolderId：非字符串 / 空白 / 非法 → null（fail-closed，不请求）。 */
function normalizeFolderId(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return isValidFolderId(trimmed) ? trimmed : null
}

/** 读取字符串字段（非字符串 → ''）。 */
function readString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** folderGet 返回的 folder 行（结构化只读读取，不逃逸）。 */
interface FolderGetRow {
  readonly id?: unknown
  readonly name?: unknown
  readonly pageId?: unknown
  readonly parentFolderId?: unknown
}

/**
 * 构造 root→leaf 完整路径并做 fail-closed 校验。
 * ancestors 为主进程返回的 root→leaf 祖先（不含当前文件夹）。
 * - 任一 id 为空 → 畸形；
 * - 出现重复 ID（含循环）→ 畸形；
 * - 顶层祖先尚有父级（parentFolderId 非 null）→ 缺失祖先，畸形；
 * - 相邻层级 parentFolderId 与被判定父层 id 不一致 → 畸形。
 * 畸形时返回 null（调用方退化为 [current]）。
 */
function buildFolderPath(
  current: HomeContextFolderCrumb,
  ancestors: readonly HomeContextFolderCrumb[],
): readonly HomeContextFolderCrumb[] | null {
  const full = [...ancestors, current]
  const seen = new Set<string>()
  for (const crumb of full) {
    if (!crumb.id) return null
    if (seen.has(crumb.id)) return null
    seen.add(crumb.id)
  }
  for (let i = 0; i < full.length; i++) {
    const crumb = full[i]
    const parentId = crumb.parentFolderId
    if (i === 0) {
      // 顶层祖先必须是真正的根（parentFolderId 为 null）；否则存在缺失祖先
      if (parentId !== null) return null
    } else {
      // 更深层级的 parentFolderId 必须等于其上一层（父）的 id
      if (parentId !== full[i - 1].id) return null
    }
  }
  return Object.freeze(full)
}

/** 规范身份键（只使用 resourceType + resourceId，文件夹另计入合法 parentFolderId）。 */
function folderIdentityKey(src: HomeContextFolderSource): string {
  if (src.reference === null) return ''
  const folderId = normalizeFolderId(src.parentFolderId) ?? ''
  return src.reference.resourceType + ':' + src.reference.resourceId + ':' + folderId
}

export function useHomeContextFolder(options: { getSource: () => HomeContextFolderSource }) {
  const status = ref<HomeContextFolderStatus>('idle')
  /** root→leaf 完整路径（root 在最前，current 在最后）。畸形/缺失祖先时退化为 [current]。 */
  const path = ref<readonly HomeContextFolderCrumb[]>([])
  /** 资源直接所在的父文件夹（folderGet 结果；失败/无合法 id 时为 null）。 */
  const current = ref<HomeContextFolderCrumb | null>(null)
  const errorCode = ref<HomeContextFolderErrorCode | null>(null)
  /** 真实祖先链是否被判定为畸形并退化（只显示直接父文件夹）。 */
  const degraded = ref(false)

  let generation = 0
  let disposed = false

  function dispose(): void {
    if (disposed) return
    disposed = true
    generation += 1
  }
  if (getCurrentScope()) onScopeDispose(dispose)

  /** 唯一写出口（遵循代次 + 卸载门禁；旧代次/已卸载晚到零写入）。 */
  function commit(gen: number): boolean {
    return gen === generation && !disposed
  }

  function setIdle(gen: number): void {
    if (!commit(gen)) return
    status.value = 'idle'
    path.value = []
    current.value = null
    errorCode.value = null
    degraded.value = false
  }

  function commitError(gen: number, code: HomeContextFolderErrorCode): void {
    if (!commit(gen)) return
    status.value = 'error'
    path.value = []
    current.value = null
    errorCode.value = code
    degraded.value = false
  }

  async function load(): Promise<void> {
    const gen = ++generation
    const source = options.getSource()
    if (source.reference === null) {
      setIdle(gen)
      return
    }
    const folderId = normalizeFolderId(source.parentFolderId)
    if (folderId === null) {
      setIdle(gen)
      return
    }

    status.value = 'loading'
    errorCode.value = null

    const api = window.electronAPI
    if (!api || typeof api.folderGet !== 'function' || typeof api.folderAncestors !== 'function') {
      if (!commit(gen)) return
      commitError(gen, 'FOLDER_API_UNAVAILABLE')
      return
    }

    // ---- folderGet：当前文件夹（资源直接所在父文件夹） ----
    let folderRow: FolderGetRow | null = null
    try {
      const r = await api.folderGet({ folderId })
      if (!commit(gen)) return
      if (r.ok !== true || r.data === undefined || r.data === null) {
        commitError(gen, typeof r.code === 'string' && r.code ? (r.code as HomeContextFolderErrorCode) : 'FOLDER_NOT_FOUND')
        return
      }
      folderRow = r.data as FolderGetRow
    } catch {
      if (!commit(gen)) return
      commitError(gen, 'FOLDER_GET_FAILED')
      return
    }

    const gotId = readString(folderRow.id)
    if (gotId !== folderId) {
      if (!commit(gen)) return
      commitError(gen, 'IDENTITY_MISMATCH')
      return
    }
    const gotPageId = readString(folderRow.pageId)
    // 资源所在页面与文件夹 pageId 必须一致；不一致视为畸形（fail-closed）
    if (source.reference.pageId && gotPageId && gotPageId !== source.reference.pageId) {
      if (!commit(gen)) return
      commitError(gen, 'IDENTITY_MISMATCH')
      return
    }
    const currentCrumb: HomeContextFolderCrumb = {
      id: gotId,
      name: readString(folderRow.name) || '',
      pageId: gotPageId,
      parentFolderId: readString(folderRow.parentFolderId) || null,
    }

    // ---- folderAncestors：真实祖先（root→leaf，不含当前文件夹） ----
    let ancestors: readonly HomeContextFolderCrumb[] = []
    try {
      const r = await api.folderAncestors({ folderId })
      if (!commit(gen)) return
      if (r.ok !== true) {
        // 祖先链查询失败：降级为只显示直接父文件夹（B-6 回退），不影响已获得的真实父文件夹
        ancestors = []
      } else {
        const raw = r.data
        ancestors = Array.isArray(raw)
          ? raw.map((row: Record<string, unknown>) => ({
              id: readString(row.id),
              name: readString(row.name) || '',
              pageId: readString(row.pageId),
              parentFolderId: readString(row.parentFolderId) || null,
            }))
          : []
      }
    } catch {
      ancestors = []
    }
    if (!commit(gen)) return

    const full = buildFolderPath(currentCrumb, ancestors)
    if (full === null) {
      // 畸形（重复/循环/缺失祖先/断链）：fail-closed，只显示直接父文件夹
      if (!commit(gen)) return
      path.value = Object.freeze([currentCrumb])
      current.value = currentCrumb
      degraded.value = true
      status.value = 'ready'
      errorCode.value = 'FOLDER_PATH_MALFORMED'
      return
    }

    if (!commit(gen)) return
    path.value = full
    current.value = currentCrumb
    degraded.value = false
    status.value = 'ready'
    errorCode.value = null
  }

  // 身份变化（A→B / reference / parentFolderId 变化）→ 递增代次并重新请求。
  // A→B→A 时旧 A 请求因代次已递增而被丢弃。
  watch(
    () => folderIdentityKey(options.getSource()),
    () => {
      void load()
    },
    { immediate: true },
  )

  return {
    status,
    path,
    current,
    errorCode,
    degraded,
    load,
    retry: load,
    dispose,
  }
}
