/**
 * useHomeCategoryEntries — 首页“主要分类入口”数据组合（第23阶段 23A-09，PLAN-041-v2 §5.1.9 / §10）。
 *
 * 数据来源（§10「主要分类」）：
 *  - 分类列表来自 electronAPI.categoryList()（系统 + 自定义分类）。
 *  - 分类资源数量来自 electronAPI.categoryResourceCounts()（一次调用拿全部计数，零 N+1）。
 *
 * 边界（§5.1.9 / 任务书）：
 *  1. 过滤 isHidden === true 的隐藏分类；Round 23C 批 6 起，自定义分类仅保留
 *     parentId === null 的根级分类（root-only 投影，子分类经父级树/详情/深链到达）；
 *     system 分类投影行为不变；不修改返回顺序。
 *  2. 零资源分类（count === 0）仍渲染可点击入口，绝不 disabled。
 *  3. 计数结果缺失（counts 接口失败 / 单个分类在 counts 中缺失 / 计数非有限非负）时
 *     使用稳定占位（count = null），绝不猜成 0。
 *  4. categoryList 失败（ok:false / 抛错 / 无效结构 / 能力缺失即 electronAPI 不存在或 categoryList 不是函数）
 *     → 整体错误态（稳定错误码 API_NOT_AVAILABLE），可重试，绝不冒充空分类。
 *  5. categoryResourceCounts 失败（ok:false / 抛错 / 无效结构）→ countsUnknown = true，
 *     全部计数为 null（占位），这是设计允许的稳定降级：分类仍可进入，数量不伪造为 0。
 *  6. 分类与计数在同一轮 load() / refreshPreservingSnapshot() 中取得；独立请求代次 + 卸载门禁；
 *     每个 await 后校验代次，旧代次/卸载后晚到零写入。
 *  7. retry 真实重新调用失败的数据源（对 error / countsUnknown 都重新走完整 load()）。
 *
 * Round 23C 返工（ACCEPT-110 P1-1）：新增“保留式刷新”入口。
 *  - load()：首次加载 / 显式错误重试语义——请求开始清空 entries、置 loading/status='loading'；
 *    首次 categoryList 失败 → status='error' + entries=[]（可重试，绝不伪装为空分类）。
 *  - refreshPreservingSnapshot()：已有成功快照后的广播刷新语义——请求期间不触碰 entries/status
 *    （旧入口始终可见）；categoryList 成功后才原子替换为新 entries；categoryList 的 ok:false / 抛错 /
 *    无效结构均保留旧快照并置 refreshFailed=true（非阻断刷新失败，不清空、不切换 error/empty）；
 *    下一次成功刷新清除 refreshFailed 并原子更新快照。generation 与卸载门禁与 load() 一致。
 *
 * 显示口径（复用现有分类显示名解析，不复制一套互相冲突的语言选择算法）：
 *  - 分类名称 = CategoryRecord.displayName（与 CategoryCenterView / CategoryPickerDialog /
 *    useCategoryRegistryOverlay 的既有口径完全一致）；displayName 为空时稳定回退为分类 id。
 *  - 图标经受信图标注册表 resolveIconKey(record.icon || '') 解析，未知/非法回退 placeholder。
 *
 * 类型边界：新代码零类型逃逸（六类禁用模式均为零），不手写任何路由字符串。
 */
import { ref, getCurrentScope, onScopeDispose, type Ref } from 'vue'
import { resolveIconKey, type IconKey } from '../utils/iconRegistry'
import type { CategoryKind, CategoryRecord } from '../types/category'

// ---------------------------------------------------------------------------
// 展示模型与状态
// ---------------------------------------------------------------------------

/** 首页“主要分类入口”状态（idle/loading/ready/empty/error）。 */
export type HomeCategoryStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error'

/** 首页单个分类入口展示项。count === null 表示计数缺失（稳定占位），绝不表示 0。 */
export interface HomeCategoryEntry {
  /** 稳定分类 ID（系统 = pageId；自定义 = custom-*）。 */
  readonly id: string
  /** system | custom（分类来源，用于 aria 与潜在分区语义）。 */
  readonly kind: CategoryKind
  /** 分类显示名（displayName；空时回退 id）。 */
  readonly name: string
  /** 经受信图标注册表解析的图标键。 */
  readonly iconKey: IconKey
  /** 资源数量；null = 计数缺失（稳定占位，不得显示为 0）。 */
  readonly count: number | null
  /** 原始 sortOrder（保留，不重新排序）。 */
  readonly sortOrder: number
  /** 是否隐藏（本组合已过滤 isHidden=true，恒为 false）。 */
  readonly isHidden: boolean
}

/** useHomeCategoryEntries 返回的公开 API。 */
export interface HomeCategoryEntriesApi {
  entries: Ref<HomeCategoryEntry[]>
  loading: Ref<boolean>
  status: Ref<HomeCategoryStatus>
  errorCode: Ref<string>
  /** true = 计数接口整体失败/无效（全部计数为占位，非 0）。 */
  countsUnknown: Ref<boolean>
  /** true = 已有成功快照后，保留式刷新失败（非阻断；旧 entries 保留，未切换成 error/empty）。 */
  refreshFailed: Ref<boolean>
  /** 首次加载 / 显式错误重试语义；请求开始清空 entries。 */
  load: () => Promise<void>
  /** 已有成功快照后的广播刷新语义；请求期间保留旧 entries，成功才原子替换。 */
  refreshPreservingSnapshot: () => Promise<void>
  retry: () => Promise<void>
  dispose: () => void
}

// ---------------------------------------------------------------------------
// 内部工具（无副作用、可独立测试）
// ---------------------------------------------------------------------------

/**
 * 把 categoryResourceCounts 的原始计数规范化为有限非负数；非法值返回 null（占位）。
 * 绝不把缺失/非法计数猜成 0。
 */
export function normalizeCategoryCount(value: unknown): number | null {
  if (typeof value !== 'number') return null
  if (!Number.isFinite(value)) return null
  if (value < 0) return null
  return value
}

/** 从 CategoryRecord 派生展示项（count 由调用方传入；displayName 空时回退 id）。 */
export function buildCategoryEntry(record: CategoryRecord, count: number | null): HomeCategoryEntry {
  const rawName = typeof record.displayName === 'string' ? record.displayName.trim() : ''
  return {
    id: record.id,
    kind: record.kind,
    name: rawName.length > 0 ? rawName : record.id,
    iconKey: resolveIconKey(record.icon || ''),
    count,
    sortOrder: typeof record.sortOrder === 'number' ? record.sortOrder : 0,
    isHidden: record.isHidden === true,
  }
}

/**
 * 首页入口可见性过滤。
 * - isHidden === true 过滤（隐藏语义不级联，只作用于自身）；
 * - Round 23C 批 6｜root-only 投影收紧（v4 §7 行 9）：自定义分类仅保留
 *   parentId === null 的合法可见根分类，子分类不再重复出现在首页入口
 *   （仍可经父级树、分类详情与深链导航到达）；system 分类投影行为不变。
 */
export function filterVisibleCategories(records: CategoryRecord[]): CategoryRecord[] {
  // 根判定用 (parentId ?? null) === null：缺失字段按根处理（同 overlay 口径），
  // 仅非空 parentId（真实子分类）被排除。
  return records.filter((record) =>
    record.isHidden !== true &&
    !(record.kind === 'custom' && (record.parentId ?? null) !== null)
  )
}

/**
 * 由已校验通过的分类数组与计数封套构建展示投影（纯函数，不修改任何引用状态）。
 * 前置：categories 必须为合法数组（调用方在进入前已做过 listEnvelope.ok 与 Array.isArray 校验）。
 */
function buildProjection(
  categories: CategoryRecord[],
  countsEnvelope: { ok: boolean; data?: { counts: Record<string, unknown> }; code?: string; message?: string } | null,
): { entries: HomeCategoryEntry[]; countsUnknown: boolean } {
  const countsMap = new Map<string, number>()
  let countsUnknown = false
  const countsRecord = countsEnvelope?.data?.counts
  if (
    countsEnvelope === null ||
    countsEnvelope.ok !== true ||
    countsRecord === undefined ||
    countsRecord === null ||
    typeof countsRecord !== 'object' ||
    Array.isArray(countsRecord)
  ) {
    countsUnknown = true
  } else {
    for (const [key, value] of Object.entries(countsRecord)) {
      const normalized = normalizeCategoryCount(value)
      if (normalized !== null) countsMap.set(key, normalized)
    }
  }

  const visible = filterVisibleCategories(categories)
  const result: HomeCategoryEntry[] = []
  for (const record of visible) {
    const count = countsMap.has(record.id) ? (countsMap.get(record.id) ?? null) : null
    result.push(buildCategoryEntry(record, count))
  }
  return { entries: result, countsUnknown }
}

// ---------------------------------------------------------------------------
// 组合式工厂
// ---------------------------------------------------------------------------

export function useHomeCategoryEntries(): HomeCategoryEntriesApi {
  const entries = ref<HomeCategoryEntry[]>([])
  const loading = ref(false)
  const status = ref<HomeCategoryStatus>('idle')
  const errorCode = ref('')
  const countsUnknown = ref(false)
  const refreshFailed = ref(false)

  let generation = 0
  let disposed = false

  function dispose(): void {
    disposed = true
  }
  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }

  function isCurrent(gen: number): boolean {
    return gen === generation && !disposed
  }

  /** 是否已有一份“成功快照”（ready 或 empty）。 */
  function hasSnapshot(): boolean {
    return status.value === 'ready' || status.value === 'empty'
  }

  /** 唯一错误提交出口：遵循代次与卸载门禁（首次加载失败语义：status=error + entries=[]）。 */
  function commitError(gen: number, code: string): void {
    if (!isCurrent(gen)) return
    loading.value = false
    status.value = 'error'
    errorCode.value = code
    entries.value = []
    countsUnknown.value = false
    refreshFailed.value = false
  }

  /** 稳定空态：仅 categoryList 成功且过滤隐藏项后确实为 0 项时进入。 */
  function commitEmpty(gen: number): void {
    if (!isCurrent(gen)) return
    loading.value = false
    status.value = 'empty'
    errorCode.value = ''
    entries.value = []
    countsUnknown.value = false
    refreshFailed.value = false
  }

  /** 成功提交：原子替换 entries + 派生 status；清除刷新失败状态。 */
  function commitSuccess(gen: number, result: HomeCategoryEntry[], cu: boolean): void {
    if (!isCurrent(gen)) return
    loading.value = false
    refreshFailed.value = false
    if (result.length === 0) {
      status.value = 'empty'
      errorCode.value = ''
      entries.value = []
      countsUnknown.value = false
    } else {
      status.value = 'ready'
      errorCode.value = ''
      entries.value = result
      countsUnknown.value = cu
    }
  }

  /**
   * 全量加载（首次加载 / 显式错误重试语义）：请求开始清空 entries 并置 loading/status='loading'；
   * 首次 categoryList 失败 → error（可重试），绝不冒充空分类。
   */
  async function load(): Promise<void> {
    const gen = ++generation
    loading.value = true
    status.value = 'loading'
    errorCode.value = ''
    entries.value = []
    countsUnknown.value = false
    refreshFailed.value = false

    const api = window.electronAPI
    if (!api || typeof api.categoryList !== 'function') {
      // categoryList 能力缺失（preload 未注入 / 非函数）属能力/加载失败：稳定错误态 + 可重试，绝不伪装为空分类
      commitError(gen, 'API_NOT_AVAILABLE')
      return
    }

    // 列表与计数在同一轮并发取回（零 N+1）。各自用 IIFE 独立吞错：
    // 计数接口抛错只降级为 countsUnknown（分类仍可进入），不得拖垮整个列表加载。
    const [listResult, countsResult] = await Promise.all([
      (async (): Promise<{ ok: boolean; data?: { categories: CategoryRecord[] }; code?: string; message?: string } | null> => {
        try {
          return await api.categoryList()
        } catch {
          return null
        }
      })(),
      (async (): Promise<{ ok: boolean; data?: { counts: Record<string, unknown> }; code?: string; message?: string }> => {
        if (typeof api.categoryResourceCounts !== 'function') {
          return { ok: false, code: 'UNSUPPORTED' }
        }
        try {
          return await api.categoryResourceCounts()
        } catch {
          return { ok: false, code: 'COUNTS_LOAD_FAILED' }
        }
      })(),
    ])
    if (!isCurrent(gen)) return

    const categories = listResult?.data?.categories
    if (listResult === null || listResult.ok !== true || !Array.isArray(categories)) {
      commitError(gen, listResult !== null && listResult.code ? listResult.code : 'CATEGORY_LOAD_FAILED')
      return
    }

    const { entries: result, countsUnknown: cu } = buildProjection(categories, countsResult)
    if (!isCurrent(gen)) return
    commitSuccess(gen, result, cu)
  }

  /**
   * 保留式刷新（已有成功快照后的广播刷新语义）。
   * - 请求期间不触碰 entries/status（旧入口始终可见，不置 loading/清空）。
   * - categoryList 成功后才原子替换为新 entries（commitSuccess 清除 refreshFailed）。
   * - categoryList 失败（ok:false / 抛错 / 无效结构 / 能力缺失）：
   *   已有成功快照 → 保留旧 entries/status/counts，置 refreshFailed=true（非阻断）；
   *   无成功快照（首次仍失败）→ 走首次加载失败语义（error + entries=[]）。
   * - generation 与卸载门禁与 load() 一致；晚到请求零写入。
   */
  async function refreshPreservingSnapshot(): Promise<void> {
    const gen = ++generation
    const preserve = hasSnapshot()

    const api = window.electronAPI
    if (!api || typeof api.categoryList !== 'function') {
      if (!isCurrent(gen)) return
      if (preserve) {
        loading.value = false
        refreshFailed.value = true
      } else {
        commitError(gen, 'API_NOT_AVAILABLE')
      }
      return
    }

    const [listResult, countsResult] = await Promise.all([
      (async (): Promise<{ ok: boolean; data?: { categories: CategoryRecord[] }; code?: string; message?: string } | null> => {
        try {
          return await api.categoryList()
        } catch {
          return null
        }
      })(),
      (async (): Promise<{ ok: boolean; data?: { counts: Record<string, unknown> }; code?: string; message?: string }> => {
        if (typeof api.categoryResourceCounts !== 'function') {
          return { ok: false, code: 'UNSUPPORTED' }
        }
        try {
          return await api.categoryResourceCounts()
        } catch {
          return { ok: false, code: 'COUNTS_LOAD_FAILED' }
        }
      })(),
    ])
    if (!isCurrent(gen)) return

    const categories = listResult?.data?.categories
    if (listResult === null || listResult.ok !== true || !Array.isArray(categories)) {
      if (preserve) {
        loading.value = false
        refreshFailed.value = true
        // 保留旧快照：entries / status / countsUnknown / errorCode 均不变
      } else {
        commitError(gen, listResult !== null && listResult.code ? listResult.code : 'CATEGORY_LOAD_FAILED')
      }
      return
    }

    const { entries: result, countsUnknown: cu } = buildProjection(categories, countsResult)
    if (!isCurrent(gen)) return
    commitSuccess(gen, result, cu)
  }

  /**
   * 重试：
   * - 加载中重复点击幂等（不叠加请求、不重复渲染）。
   * - error / countsUnknown 都真实重新调用失败的数据源（重新走完整 load()，新代次）。
   * - 其它状态无操作。
   */
  async function retry(): Promise<void> {
    if (loading.value) return
    if (status.value !== 'error' && !countsUnknown.value) return
    await load()
  }

  return {
    entries,
    loading,
    status,
    errorCode,
    countsUnknown,
    refreshFailed,
    load,
    refreshPreservingSnapshot,
    retry,
    dispose,
  }
}
