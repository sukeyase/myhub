/**
 * useThemeAssets — 第 21 阶段 Round 5A · B3 主题资产响应式消费层
 *
 * - appearanceManager 是唯一权威主题来源：getAppearance() 播种、onAppearanceChanged 自愈；
 *   不读取 document.documentElement.dataset，不自行监听 DOM，不创建第二套主题状态源。
 * - 模块级 shallowRef 主题包 + 引用计数租约：N 个消费者共享一个 onAppearanceChanged 监听，
 *   最后一位释放时 unsubscribe 恰好一次。
 * - 租约状态机健壮性：
 *   - listenerAttempted 独立于 unsubscribe，第一个消费者生命周期内只尝试注册一次
 *     （注册返回 undefined / 抛错都不会导致后续消费者重复注册）；
 *   - 注册与清理均包裹 try/catch，acquire 与 disposer 永不向外抛错，consumerCount 不被损坏；
 *   - leaseGeneration 在 reset 时递增：旧 generation 的 disposer 对 reset 后的新租约
 *     既不减少 consumerCount，也不清理新监听器；
 *   - useThemePack 只在有效 Vue scope/setup 中可用，scope 外先抛固定错误、不 acquire、
 *     不泄漏租约。
 * - 纯消费层：只返回冻结索引中的受信路径；不读网络/磁盘/DOM，不写设置/数据库，
 *   不把 resolvedPath 写回 resource/model/playlist/currentAudio。
 */
import {
  computed,
  getCurrentScope,
  onScopeDispose,
  shallowRef,
  toValue,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue'
import appearanceManager from '../useAppearance'
import {
  resolveThemeAppMark,
  resolveThemeCover,
  resolveThemeEmptyState,
  themePackForAppearance,
} from '../../utils/themeRuntime'
import type { BuiltinThemePack } from '../../utils/themeAssetIndex'

/** 模块级响应式主题包真相（每 renderer 一份） */
const themePack = shallowRef<BuiltinThemePack>('a')
/** 当前持有租约（lease）的消费者数 */
let consumerCount = 0
/** appearanceManager.onAppearanceChanged 返回的清理函数（null = 未注册成功） */
let unsubscribe: (() => void) | null = null
/** 是否已从 appearance 播种（归零后置 false，下次 acquire 重新播种） */
let seeded = false
/** 是否已尝试注册监听器（独立于 unsubscribe：注册返回 undefined 或抛错也算已尝试） */
let listenerAttempted = false
/** 租约世代：reset 时递增，用于使 reset 前创建的旧 disposer 失效 */
let leaseGeneration = 0

/** 稳定函数引用：一次创建，永不更换（满足「重复挂载不得重复注册」） */
function handleAppearance(detail: { themeId?: unknown } | null): void {
  const pack = themePackForAppearance(detail?.themeId)
  if (pack !== themePack.value) themePack.value = pack
}

/**
 * 获取一个幂等 lease disposer。
 * - 第一个消费者进入时从 appearanceManager.getAppearance()?.themeId 播种（未初始化 → null → 'a'）；
 * - 非法 / legacy / auto / 自定义主题经 themePackForAppearance 安全回退 'a'；
 * - 第一个消费者生命周期内只尝试注册一次 onAppearanceChanged；注册抛错 / 返回 undefined
 *   不会导致后续消费者重复注册，也不会让 acquire 抛错或损坏 consumerCount；
 * - 返回的 disposer 同一 lease 最多实际释放一次；捕获创建时的 leaseGeneration，
 *   reset 后旧 disposer 对新租约无副作用；
 * - 最后一个消费者释放时在 try/finally 中完成全部状态归零，清理异常不向外传播；
 * - SSR / window 缺失：只播种不注册，disposer 仅减计数。
 */
export function acquireThemeAssets(): () => void {
  const generation = leaseGeneration
  consumerCount += 1
  if (!listenerAttempted) {
    // 第一个消费者生命周期内只尝试注册一次（无论成败）
    listenerAttempted = true
    try {
      if (!seeded) {
        // 来源 = manager，非 document.documentElement.dataset；init 未完成 → null → 'a'，
        // 随后由 appearance-changed 事件自愈。
        const app = appearanceManager.getAppearance()
        themePack.value = themePackForAppearance(app?.themeId)
        seeded = true
      }
      if (typeof window !== 'undefined') {
        const clean = appearanceManager.onAppearanceChanged(handleAppearance)
        if (typeof clean === 'function') unsubscribe = clean
      }
    } catch {
      // fail-soft：注册抛错不向外传播，不损坏已递增的 consumerCount
      unsubscribe = null
    }
  }
  let released = false
  return () => {
    if (released) return // 幂等：同一 lease 最多释放一次
    released = true
    if (generation !== leaseGeneration) return // 旧 generation disposer 不影响新租约
    consumerCount = Math.max(0, consumerCount - 1) // 防下溢
    if (consumerCount === 0) {
      try {
        if (unsubscribe) unsubscribe()
      } catch {
        // 清理异常不得从组件卸载路径向外传播
      } finally {
        unsubscribe = null
        seeded = false
        listenerAttempted = false
        consumerCount = 0
      }
    }
  }
}

/** 只读响应式主题包 ref（computed 包装，调用方无法直接改内部 shallowRef） */
const themePackReadonly: Readonly<Ref<BuiltinThemePack>> = computed(() => themePack.value)

/** 只读响应式主题包 ref：已持有 lease 的调用方读取（不注册、不 acquire） */
export function getThemePackRef(): Readonly<Ref<BuiltinThemePack>> {
  return themePackReadonly
}

/** 当前主题包（纯读，不注册、不 acquire；Options API getter 内只读调用） */
export function getThemePack(): BuiltinThemePack {
  return themePack.value
}

/**
 * Composition API：只在有效 Vue scope / setup 中可用。
 * 无有效 scope 时先抛固定、无敏感信息的错误（不 acquire、不注册、不泄漏租约）。
 * 有效 scope 内 acquire 一次租约，scope 销毁时经 onScopeDispose 自动释放。
 */
export function useThemePack(): Readonly<Ref<BuiltinThemePack>> {
  if (!getCurrentScope()) {
    throw new Error('useThemePack must be called within an active Vue effect scope')
  }
  const release = acquireThemeAssets()
  onScopeDispose(release)
  return themePackReadonly
}

/** 响应式封面：主题变化自动更新；type 支持普通值 / ref / computed / getter */
export function useThemeCover(type: MaybeRefOrGetter<unknown>): ComputedRef<string> {
  const pack = useThemePack()
  return computed(() => resolveThemeCover(toValue(type), { themeId: pack.value }))
}

/** 响应式空状态插画：主题变化自动更新；非法语义 → null；semantic 支持响应式输入 */
export function useThemeEmptyState(semantic: MaybeRefOrGetter<unknown>): ComputedRef<string | null> {
  const pack = useThemePack()
  return computed(() => resolveThemeEmptyState(pack.value, toValue(semantic)))
}

/** 响应式 App mark：主题变化自动更新；索引外 → null */
export function useThemeAppMark(): ComputedRef<string | null> {
  const pack = useThemePack()
  return computed(() => resolveThemeAppMark(pack.value))
}

/**
 * 测试专用清理（禁止生产调用）：
 * 先递增 leaseGeneration 使所有旧 disposer 失效，再释放监听器并全部状态归零
 * （unsubscribe=null、consumerCount=0、seeded=false、listenerAttempted=false、主题恢复 'a'）。
 * 清理异常不向外传播；重复调用安全；不访问 SaveData；
 * 不向生产组件暴露直接修改内部状态的能力。
 */
export function __resetThemeAssetsForTest(): void {
  leaseGeneration += 1
  try {
    if (unsubscribe) unsubscribe()
  } catch {
    // 清理异常不向外传播
  }
  unsubscribe = null
  consumerCount = 0
  seeded = false
  listenerAttempted = false
  themePack.value = 'a'
}
