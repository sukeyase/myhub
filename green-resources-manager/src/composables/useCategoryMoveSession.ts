/**
 * Round 23C 批 8 返工（ACCEPT-123）｜分类排序/移动会话 composable
 *
 * 职责（设计 v4 §7 行 8/§7-D/§13、§15 批 8；任务书二.4；ACCEPT-123 阻断修复）：
 * - 维护「单会话操作队列」，但把「当前飞行写」与「尚未提交队列」明确分离：
 *   - inFlight：当前已经发出、正在等待结果的唯一写；
 *   - pending：尚未发出的操作（语义操作，不带预计算 orderedIds）；
 *   - lastCommitted：最后一次成功提交后的完整权威分类快照；
 *   - categories/display：lastCommitted + inFlight 乐观效果 + pending 乐观效果。
 * - 硬要求：
 *   - 已发出的 in-flight 写永远不能被新操作覆盖、替换或错误 shift；
 *   - 合并只发生在尚未发出的 pending 尾部（本实现选择不合并连续排序，以避免丢失用户意图）；
 *   - 成功时只完成当前 in-flight 身份，绝不依靠可能已经变化的 queue[0]；
 *   - 同一时间最多一个实际 IPC 写请求；第二个操作在第一个响应后才发出；
 *   - pendingCount 唯一口径 = inFlight(1 或 0) + pending.length；
 *   - 不通过禁用交互规避连续操作需求。
 * - 乐观基线：后续操作以当前可见乐观树为语义基线（用语义操作表达，发送时从最新权威/已成功状态
 *   重新生成 orderedIds）；expectedVersions 只在真正发送 IPC 时从最新 lastCommitted 生成，
 *   绝不被乐观展示顺序当作版本来源。若权威成功结果与原乐观假设不同，尚未发送的操作按用户语义
 *   重新基于权威结果计算，不盲发陈旧 orderedIds；不自动无限重试。
 * - 合并规则（允许合并尚未发送的连续排序，但必须满足）：绝不合并/替换 in-flight；最终用户意图
 *   不能丢失；B 下移再上移表现为两个顺序操作；B 连续下移两次时第二次基于第一次乐观结果；
 *   反向操作不压成第一次；moveParent 与 reorder 依赖顺序保持；跨父级拖拽先 updateCategory(parentId)
 *   再按成功后的权威树提交 reorder。
 * - 成功/失败/冲突/dispose：成功用服务端权威结果推进 lastCommitted；普通失败恢复到最后一次成功
 *   状态并清除依赖提示；VERSION_CONFLICT 重载权威全集、以首个成功方为准、不重复 toast、不无限重试；
 *   dispose 后飞行结果晚到零写入、零 toast、零后续 IPC。
 * - 成功广播继续使用既有协议（主进程写成功后广播一次）；本层绝不伪造或重复广播。
 *
 * 写契约（任务书二.1/二.2）：
 * - 移动父级唯一通道 updateCategory({ categoryId, expectedVersion, updates:{ parentId } })；
 * - categoryReorder 载荷 { orderedIds, expectedVersions }，含完整分类全集、绝不含 parentId；
 * - 跨父级移动先经 updateCategory 改 parentId，再以权威结果计算排序。
 */

import { ref, watch, type Ref } from 'vue'
import type { CategoryRecord, CategoryEnvelope, CategoryErrorCode, CategoryKind } from '../types/category'
import {
  type CategoryDropIntent,
  resolveDropPlan,
  computeSiblingMoveOrderedIds,
  computeExpectedVersions,
  computeDefaultSystemOrder,
  applyWritesOptimistic,
} from '../components/category/center/reorderPlan'

export interface CategoryMoveSessionOptions {
  /** 分类数据 store（读权威列表 + 写 updateCategory/reorderFull）。 */
  store: {
    categories: Ref<CategoryRecord[]>
    updateCategory: (input: {
      categoryId: string
      expectedVersion: number
      updates: Record<string, unknown>
    }) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>
    reorderFull: (
      orderedIds: string[],
      expectedVersions: Record<string, number>,
    ) => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>
    /** 拉取权威全集并写入 store.categories；失败返回 null（不弹 loading）。 */
    fetchAuthoritative: () => Promise<CategoryRecord[] | null>
  }
  /** 稳定错误提示回调（页面传入，已封装 t() 与 notify）。 */
  onFailure: (code: CategoryErrorCode | undefined, context: 'move' | 'reorder') => void
  /** 冲突提示回调（VERSION_CONFLICT 时调用，页面展示固定冲突 toast）。 */
  onConflict: () => void
}

/**
 * 语义用户操作（队列元素）。不携带预计算 orderedIds（避免“服务端通常返回相同顺序”的假设）；
 * 在真正轮到它发送时再从最新权威/已成功状态计算。
 */
export type CategoryQueueOp =
  | { kind: 'moveSibling'; categoryId: string; direction: -1 | 1 }
  | { kind: 'moveToParent'; categoryId: string; targetParentId: string | null }
  | { kind: 'drop'; intent: CategoryDropIntent }
  | { kind: 'restoreSystemOrder' }

export interface CategoryMoveSession {
  /** 乐观展示列表（页面渲染树/卡片序列的唯一来源）；当前无排队操作时等于权威快照。 */
  categories: Ref<CategoryRecord[]>
  /** 是否正在串行处理队列。 */
  isProcessing: Ref<boolean>
  /** 唯一口径：inFlight(1 或 0) + pending.length（飞行项 + 待提交项）。 */
  pendingCount: Ref<number>
  /** 同级上移/下移（Alt+方向键 / 菜单上移下移共用同一排序算法）。 */
  moveSibling: (categoryId: string, direction: -1 | 1) => void
  /** 移动到指定父级（含根级 parentId=null；经 updateCategory parentId 通道）。 */
  moveToParent: (categoryId: string, targetParentId: string | null) => void
  /** 拖拽放置：解析意图 → 必要时 moveParent + reorder 排队提交。 */
  drop: (intent: CategoryDropIntent) => void
  /** 卸载：丢弃晚到结果，不再写入状态或弹出提示。 */
  restoreSystemOrder: () => void
  dispose: () => void
}

function deepCopyCategories(categories: readonly CategoryRecord[]): CategoryRecord[] {
  return categories.map((c) => ({ ...c }))
}

/**
 * 运行时值 → 可索引对象守卫（不依赖 unknown as X；用类型谓词收窄）。
 * 仅用于读取 IPC 成功封套的 data 字段，不冒充完整 CategoryRecord。
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 运行时逐字段验证 unknown 值是否为真实 CategoryRecord（ACCEPT-124）。
 * 不靠类型断言冒充验证；逐字段通过后才以类型谓词返回。
 * 必填字段：id(kind system/custom)/displayName/icon/color/description，
 * allowedResourceTypes:string[]，parentId:string|null（system 恒 null），
 * sortOrder:有限整数，isHidden:boolean，version:有限非负整数，createdAt/updatedAt:string。
 */
function isCategoryRecord(value: unknown): value is CategoryRecord {
  if (!isRecord(value)) return false
  if (typeof value.id !== 'string' || value.id.trim() === '') return false
  if (value.kind !== 'system' && value.kind !== 'custom') return false
  if (typeof value.displayName !== 'string') return false
  if (typeof value.icon !== 'string') return false
  if (typeof value.color !== 'string') return false
  if (typeof value.description !== 'string') return false
  const allowed = value.allowedResourceTypes
  if (!Array.isArray(allowed) || !allowed.every((x) => typeof x === 'string')) return false
  const parentId = value.parentId
  if (parentId !== null && typeof parentId !== 'string') return false
  if (value.kind === 'system' && parentId !== null) return false
  if (typeof value.sortOrder !== 'number' || !Number.isInteger(value.sortOrder)) return false
  if (typeof value.isHidden !== 'boolean') return false
  if (typeof value.version !== 'number' || !Number.isInteger(value.version) || value.version < 0) return false
  if (typeof value.createdAt !== 'string') return false
  if (typeof value.updatedAt !== 'string') return false
  return true
}

/** 单次写执行结果（OK/失败/无操作）。 */
interface OpOutcome {
  ok: boolean
  code?: CategoryErrorCode | undefined
  context: 'move' | 'reorder'
  noop?: boolean
}

export function useCategoryMoveSession(opts: CategoryMoveSessionOptions): CategoryMoveSession {
  const { store, onFailure, onConflict } = opts

  /** 最后一次成功提交后的完整权威状态快照（乐观回滚目标 + 版本来源）。 */
  let lastCommitted: CategoryRecord[] = deepCopyCategories(store.categories.value)
  /** 当前飞行写（已发出、等待结果）；同一时间最多一个。 */
  let inFlight: CategoryQueueOp | null = null
  /** 尚未发出的语义操作队列。 */
  let pending: CategoryQueueOp[] = []
  let processing = false
  let disposed = false

  const categories = ref<CategoryRecord[]>(deepCopyCategories(store.categories.value))
  const isProcessing = ref(false)
  const pendingCount = ref(0)

  /** 记录飞行项 + 待提交项的准确数量。 */
  function updatePendingCount(): void {
    pendingCount.value = (inFlight ? 1 : 0) + pending.length
  }

  /** 把一排语义操作应用到权威基线，得到乐观展示列表。 */
  function applyActionsOptimistic(
    base: readonly CategoryRecord[],
    actions: readonly CategoryQueueOp[],
  ): CategoryRecord[] {
    let working = base.map((c) => ({ ...c }))
    for (const op of actions) {
      if (op.kind === 'restoreSystemOrder') {
        working = applyWritesOptimistic(working, [{ kind: 'reorder', orderedIds: computeDefaultSystemOrder(working) }])
      } else if (op.kind === 'moveSibling') {
        const orderedIds = computeSiblingMoveOrderedIds(working, op.categoryId, op.direction)
        if (orderedIds) working = applyWritesOptimistic(working, [{ kind: 'reorder', orderedIds }])
      } else if (op.kind === 'moveToParent') {
        const item = working.find((c) => c.id === op.categoryId)
        if (item && item.parentId !== op.targetParentId) {
          working = applyWritesOptimistic(working, [
            { kind: 'moveParent', categoryId: op.categoryId, targetParentId: op.targetParentId },
          ])
        }
      } else {
        const plan = resolveDropPlan(working, op.intent)
        if (plan) {
          const item = working.find((c) => c.id === op.intent.categoryId)
          const itemParent = item ? item.parentId : null
          if (plan.targetParentId !== itemParent) {
            working = applyWritesOptimistic(working, [
              { kind: 'moveParent', categoryId: op.intent.categoryId, targetParentId: plan.targetParentId },
            ])
          }
          working = applyWritesOptimistic(working, [{ kind: 'reorder', orderedIds: plan.orderedIds }])
        }
      }
    }
    return working
  }

  /** 由权威基线 + 飞行项乐观效果 + 待提交项乐观效果重新派生乐观展示列表。 */
  function refreshDisplay(): void {
    if (disposed) return
    const actions = inFlight ? [inFlight].concat(pending) : pending.slice()
    categories.value = applyActionsOptimistic(lastCommitted, actions)
  }

  /** store 权威列表变化（初次加载/广播重载）：无排队写时同步快照与展示。 */
  watch(
    () => store.categories.value,
    (value) => {
      if (disposed) return
      if (processing || inFlight !== null || pending.length > 0) return // 队列进行中不覆盖乐观态
      lastCommitted = deepCopyCategories(value)
      categories.value = deepCopyCategories(value)
    },
  )

  /** 返回当前写入应使用的 expectedVersion（一律来自权威快照，绝不读乐观态）。 */
  function versionOf(categoryId: string): number | null {
    const hit = lastCommitted.find((c) => c.id === categoryId)
    return hit ? hit.version : null
  }

  /**
   * reorder 成功封套必须为完整全集身份（ACCEPT-124）：
   * - data.categories 是数组且每项为完整 CategoryRecord；
   * - 返回长度与提交该次请求时的权威全集长度一致；
   * - 返回 ID 无重复；
   * - 返回 ID 集合与发送前的权威 ID 集合严格相等（不依赖数组顺序比较集合；
   *   最终数组顺序仍作为服务端权威排序使用）；
   * - 不允许缺失/额外 ID。验证完成前不修改任何状态。
   * 验证基准绑定到实际发出该次 reorder 时的权威快照（expectedIds），绝不用晚到后变化的数组比较。
   */
  function isValidReorderResult(result: CategoryEnvelope<unknown>, expectedIds: readonly string[]): boolean {
    if (!result || result.ok !== true) return false
    if (!isRecord(result.data)) return false
    const cats = result.data.categories
    if (!Array.isArray(cats)) return false
    if (cats.length !== expectedIds.length) return false
    const seen = new Set<string>()
    for (const c of cats) {
      if (!isCategoryRecord(c)) return false
      if (seen.has(c.id)) return false // 重复 ID
      seen.add(c.id)
    }
    // 集合严格相等：数量一致 + 无缺失 + 无额外。
    if (seen.size !== expectedIds.length) return false
    for (const id of expectedIds) if (!seen.has(id)) return false
    return true
  }

  /**
   * moveParent 成功封套必须与本次请求身份绑定（ACCEPT-124）：
   * - category 是完整 CategoryRecord；
   * - category.id 严格等于本次请求 categoryId；
   * - category.parentId 严格等于本次提交 targetParentId；
   * - category.kind 与提交前的既有身份一致；
   * - category.version 为有限非负整数（isCategoryRecord 已确认）且大于提交前 expectedVersion；
   * - 验证完成前不推进 lastCommitted。
   */
  function isValidMoveResult(
    result: CategoryEnvelope<unknown>,
    ctx: { categoryId: string; targetParentId: string | null; expectedVersion: number; existingKind: CategoryKind },
  ): boolean {
    if (!result || result.ok !== true) return false
    if (!isRecord(result.data)) return false
    const cat = result.data.category
    if (!isCategoryRecord(cat)) return false
    if (cat.id !== ctx.categoryId) return false
    if (cat.parentId !== ctx.targetParentId) return false
    if (cat.kind !== ctx.existingKind) return false
    if (!(cat.version > ctx.expectedVersion)) return false
    return true
  }

  /** 把执行中的异常/失败折叠为统一失败结果。 */
  function failureOf(code: CategoryErrorCode | undefined, context: 'move' | 'reorder'): OpOutcome {
    const c: CategoryErrorCode = (code && code) || 'DATABASE_ERROR'
    return { ok: false, code: c, context }
  }

  /** 安全执行写：Promise reject → DATABASE_ERROR。 */
  async function safeWrite<T>(fn: () => Promise<CategoryEnvelope<T>>): Promise<CategoryEnvelope<T>> {
    try {
      return await fn()
    } catch (_) {
      return { ok: false, code: 'DATABASE_ERROR' }
    }
  }

  /** 发送 reorder（expectedVersions 从最新 lastCommitted 权威快照生成）。 */
  async function sendReorder(orderedIds: string[]): Promise<CategoryEnvelope<unknown>> {
    const expectedVersions = computeExpectedVersions(lastCommitted)
    return safeWrite(() => store.reorderFull(orderedIds, expectedVersions))
  }

  /** 发送 moveParent（version 从最新 lastCommitted 权威快照生成）。 */
  async function sendMoveParent(categoryId: string, targetParentId: string | null): Promise<CategoryEnvelope<unknown>> {
    const v = versionOf(categoryId)
    if (v === null) return { ok: false, code: 'CATEGORY_NOT_FOUND' }
    return safeWrite(() =>
      store.updateCategory({
        categoryId,
        expectedVersion: v,
        updates: { parentId: targetParentId },
      }),
    )
  }

  /** reorder 成功：推进快照 + 同步权威 store。（调用前已通过 isValidReorderResult 校验。） */
  function applyReorderSuccess(result: CategoryEnvelope<unknown>): void {
    if (!isRecord(result.data)) return
    const cats = result.data.categories
    if (!Array.isArray(cats)) return
    // 校验已保证每项为完整 CategoryRecord；用类型谓词收窄，不用 unknown as X。
    const valid = cats.filter(isCategoryRecord)
    lastCommitted = deepCopyCategories(valid)
    store.categories.value = deepCopyCategories(lastCommitted)
  }

  /** moveParent 成功：推进快照（单个分类）。（调用前已通过 isValidMoveResult 校验。） */
  function applyMoveParentSuccess(result: CategoryEnvelope<unknown>): void {
    if (!isRecord(result.data)) return
    const updated = result.data.category
    if (!isCategoryRecord(updated)) return
    lastCommitted = lastCommitted.map((c) => (c.id === updated.id ? { ...updated } : c))
  }

  /** 执行单个语义操作（可能产生 1-2 次串行写；同一时间最多一个实际写请求）。 */
  async function executeOp(op: CategoryQueueOp): Promise<OpOutcome> {
    if (op.kind === 'moveSibling' || op.kind === 'restoreSystemOrder') {
      const orderedIds = op.kind === 'restoreSystemOrder'
        ? computeDefaultSystemOrder(lastCommitted)
        : computeSiblingMoveOrderedIds(lastCommitted, op.categoryId, op.direction)
      if (!orderedIds) return { ok: true, noop: true, context: 'reorder' } // 边界：零写
      // 绑定到本次 reorder 发出时的权威全集快照（验证基准）。
      const expectedIds = lastCommitted.map((c) => c.id)
      const result = await sendReorder(orderedIds)
      if (isValidReorderResult(result, expectedIds)) {
        applyReorderSuccess(result)
        return { ok: true, context: 'reorder' }
      }
      return failureOf((result && result.code) || 'DATABASE_ERROR', 'reorder')
    }

    if (op.kind === 'moveToParent') {
      const item = lastCommitted.find((c) => c.id === op.categoryId)
      if (!item) return failureOf('CATEGORY_NOT_FOUND', 'move')
      if (item.parentId === op.targetParentId) return { ok: true, noop: true, context: 'move' } // 无变更：零写
      // 绑定到本次 move 请求的身份（categoryId / 目标 parentId / 提交前版本 / 既有 kind）。
      const moveCtx = {
        categoryId: op.categoryId,
        targetParentId: op.targetParentId,
        expectedVersion: item.version,
        existingKind: item.kind,
      }
      const result = await sendMoveParent(op.categoryId, op.targetParentId)
      if (isValidMoveResult(result, moveCtx)) {
        applyMoveParentSuccess(result)
        return { ok: true, context: 'move' }
      }
      return failureOf((result && result.code) || 'DATABASE_ERROR', 'move')
    }

    // drop：先判定是否跨父级（须在先 updateCategory 改 parentId，再做 reorder）。
    const plan = resolveDropPlan(lastCommitted, op.intent)
    if (!plan) return { ok: true, noop: true, context: 'reorder' } // 非法目标：零写
    const item = lastCommitted.find((c) => c.id === op.intent.categoryId)
    const itemParent = item ? item.parentId : null
    if (plan.targetParentId !== itemParent) {
      const moveCtx = {
        categoryId: op.intent.categoryId,
        targetParentId: plan.targetParentId,
        expectedVersion: item ? item.version : 0,
        existingKind: item ? item.kind : 'custom',
      }
      const mv = await sendMoveParent(op.intent.categoryId, plan.targetParentId)
      if (!isValidMoveResult(mv, moveCtx)) return failureOf((mv && mv.code) || 'DATABASE_ERROR', 'move')
      applyMoveParentSuccess(mv)
      // moveParent 成功后，以权威结果重新计算排序（不得用移动前旧 parentId 组）。
      const expectedIds = lastCommitted.map((c) => c.id)
      const plan2 = resolveDropPlan(lastCommitted, op.intent)
      if (!plan2) return { ok: true, noop: true, context: 'reorder' }
      const ro = await sendReorder(plan2.orderedIds)
      if (isValidReorderResult(ro, expectedIds)) {
        applyReorderSuccess(ro)
        return { ok: true, context: 'reorder' }
      }
      return failureOf((ro && ro.code) || 'DATABASE_ERROR', 'reorder')
    }
    const expectedIds = lastCommitted.map((c) => c.id)
    const ro = await sendReorder(plan.orderedIds)
    if (isValidReorderResult(ro, expectedIds)) {
      applyReorderSuccess(ro)
      return { ok: true, context: 'reorder' }
    }
    return failureOf((ro && ro.code) || 'DATABASE_ERROR', 'reorder')
  }

  /** 失败/冲突处理。 */
  async function handleFailure(outcome: OpOutcome): Promise<void> {
    pending = [] // 清除依赖失败乐观状态、尚未提交的操作；禁止继续发送陈旧 orderedIds。
    if (outcome.code === 'VERSION_CONFLICT') {
      // 以首个成功提交方为准：重载权威全集，不覆盖成功方；不无限重试。
      const fresh = await store.fetchAuthoritative()
      if (!disposed && fresh) {
        lastCommitted = deepCopyCategories(fresh)
        store.categories.value = deepCopyCategories(fresh)
      }
      refreshDisplay()
      onConflict()
    } else {
      // 恢复到最后一次成功提交后的完整权威状态。
      refreshDisplay()
      onFailure(outcome.code, outcome.context)
    }
  }

  /** 串行处理队列：同一时间最多一个实际写请求；连续操作按序排队。 */
  async function processQueue(): Promise<void> {
    if (processing) return
    processing = true
    isProcessing.value = true
    try {
      while (!disposed && (inFlight !== null || pending.length > 0)) {
        if (inFlight === null && pending.length > 0) {
          inFlight = pending.shift() as CategoryQueueOp
        }
        const op = inFlight as CategoryQueueOp
        const outcome = await executeOp(op)
        if (disposed) return
        if (outcome.ok) {
          inFlight = null
          refreshDisplay()
        } else {
          inFlight = null
          await handleFailure(outcome)
          return // 失败后停止（依赖队列已清空）
        }
      }
    } finally {
      processing = false
      isProcessing.value = false
      updatePendingCount()
    }
  }

  /** 入队一个语义操作；合并只允许发生在尚未提交的 pending 尾部（本实现不合并连续排序）。 */
  function enqueue(op: CategoryQueueOp): void {
    if (disposed) return
    pending.push(op)
    updatePendingCount()
    refreshDisplay()
    void processQueue()
  }

  function moveSibling(categoryId: string, direction: -1 | 1): void {
    if (disposed) return
    // 以当前可见乐观树为语义基线做边界判定；边界零 IPC（不入队）。
    const base = applyActionsOptimistic(lastCommitted, inFlight ? [inFlight].concat(pending) : pending.slice())
    const orderedIds = computeSiblingMoveOrderedIds(base, categoryId, direction)
    if (!orderedIds) return // 首位/末位/缺失：边界拒绝，零 IPC
    enqueue({ kind: 'moveSibling', categoryId, direction })
  }

  function moveToParent(categoryId: string, targetParentId: string | null): void {
    if (disposed) return
    const base = applyActionsOptimistic(lastCommitted, inFlight ? [inFlight].concat(pending) : pending.slice())
    const item = base.find((c) => c.id === categoryId)
    if (item && item.parentId === targetParentId) return // 与当前一致：零写
    enqueue({ kind: 'moveToParent', categoryId, targetParentId })
  }

  function drop(intent: CategoryDropIntent): void {
    if (disposed) return
    // 以当前可见乐观树为基线做非法目标判定；非法零 IPC（不入队）。
    const base = applyActionsOptimistic(lastCommitted, inFlight ? [inFlight].concat(pending) : pending.slice())
    const plan = resolveDropPlan(base, intent)
    if (!plan) return // 非法目标（自身/后代/非 custom/缺失）：零 IPC
    enqueue({ kind: 'drop', intent })
  }

  function dispose(): void {
    disposed = true
    inFlight = null
    pending = []
    updatePendingCount()
    isProcessing.value = false
  }

  return { categories, isProcessing, pendingCount, moveSibling, moveToParent, drop,
    restoreSystemOrder: () => enqueue({ kind: 'restoreSystemOrder' }), dispose }
}