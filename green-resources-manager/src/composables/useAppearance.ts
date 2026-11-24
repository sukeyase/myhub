/**
 * 外观单一入口（设计报告 §6.2-3 / §10.2 / §6.5 修复版）
 *
 * 替换 App.vue / SettingsView.vue / GeneralSettings.vue 三处重复 applyTheme：
 * - light / dark / auto；auto 监听 prefers-color-scheme 实时切换；
 * - data-theme 与 CSS 令牌应用（density / fontScale / radius / shadow / accent）；
 * - appearance-changed 广播；保留 background-image-changed 兼容事件；
 * - 主题加载失败回退 auto（绝不白屏，不丢失原设置）；
 * - 模块级单例：listener 正确移除，禁止重复注册与泄漏。
 *
 * 初始化契约（§6.5）：
 *   loadSettings → 查询主进程已安装主题包（knownThemeIds）→ migrateAppearance →
 *   normalizeAppearance(knownThemeIds) → syncLegacyProjection → 应用（theme/令牌/背景）
 *   → 仅当迁移/归一化实际改变设置时经 SaveManager 现有队列保存一次（不覆盖其他字段）。
 *
 * 本模块不直接写数据库（保存复用 saveManager 队列）；settings 的日常持久化
 * 仍走 SettingsView 的自动保存链路（含推荐开关状态机）。
 */

import { computed, ref } from 'vue'

import {
  type CategoryCardStyle,
  resolveCategoryCardStyle,
  resolveCharacterScenePack,
  type CharacterSceneContext,
  DEFAULT_APPEARANCE,
  resolveSurfaceMaterial,
  migrateAppearance,
  normalizeAppearance,
  syncLegacyProjection,
  isKnownThemeId,
  type AppearanceSettings,
  type AppearanceBackground,
} from '../models/appearance'
import { getKnownThemeIds } from '../utils/themePackage'
import saveManager from '../utils/SaveManager'
import { resolveRuntimeCharacterPanel, resolveRuntimeThemeBackground } from '../utils/themeRuntime'

// Read-only UI projection owned by the same appearance application pipeline.
const categoryCardStyle = ref<CategoryCardStyle>('minimal')
const categoryCardStyleView = computed(() => categoryCardStyle.value)
export function useCategoryCardStyle() { return categoryCardStyleView }
const characterSceneContext = ref<Readonly<CharacterSceneContext>>(Object.freeze({ pack: null, mode: 'light', available: false, enabled: false }))
const characterSceneContextView = computed(() => characterSceneContext.value)
export function useCharacterSceneContext() { return characterSceneContextView }
const characterMotionEligibleView = computed(() => characterSceneContext.value.available && characterSceneContext.value.enabled)
export function useCharacterMotionEligible() { return characterMotionEligibleView }

function projectCharacterSceneMetadata(appearance: AppearanceSettings | null, mode: 'light' | 'dark'): void {
  const next: CharacterSceneContext = {
    pack: appearance ? resolveCharacterScenePack(appearance.themeId) : null,
    mode, available: false, enabled: false,
  }
  const previous = characterSceneContext.value
  if (previous.pack !== next.pack || previous.mode !== next.mode || previous.available !== next.available || previous.enabled !== next.enabled) {
    characterSceneContext.value = Object.freeze(next)
  }
}

export type ResolvedTheme = 'light' | 'dark'

export interface AppearanceInitResult {
  appearance: AppearanceSettings
  settings: Record<string, any> | null
  loaded: boolean
  /** 迁移/归一化/投影是否实际改变了设置（此时已保存一次） */
  changed: boolean
}

/** 解析 auto → 系统偏好 */
export function resolveThemeId(themeId: string, prefersDark?: boolean): ResolvedTheme {
  if (themeId !== 'auto') return themeId === 'dark' ? 'dark' : 'light'
  let dark = false
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      dark = window.matchMedia('(prefers-color-scheme: dark)').matches
    } catch {
      dark = false
    }
  }
  if (prefersDark !== undefined) dark = prefersDark
  return dark ? 'dark' : 'light'
}

class AppearanceManager {
  private appearance: AppearanceSettings | null = null
  private resolvedTheme: ResolvedTheme = 'light'
  private mediaQuery: MediaQueryList | null = null
  private mediaListener: ((e: MediaQueryListEvent) => void) | null = null
  private disposed = false
  private stopCommittedListener: (() => void) | null = null
  private committedReadGeneration = 0
  private initializationGeneration = 0
  private initializing = false
  private committedWhileInitializing = false

  private listenForCommittedAppearance(): void {
    this.stopCommittedListener?.()
    this.stopCommittedListener = null
    this.committedReadGeneration++
    if (typeof window === 'undefined') return
    this.stopCommittedListener = window.electronAPI?.onAppearanceCommitted?.(() => {
      if (this.disposed) return
      if (this.initializing) { this.committedWhileInitializing = true; return }
      void this.refreshCommittedAppearance()
    }) ?? null
  }

  private async refreshCommittedAppearance(): Promise<void> {
    const generation = ++this.committedReadGeneration
    try {
      // SaveManager's cache belongs to this renderer; a remote commit needs a fresh read.
      const result = await window.electronAPI?.sqliteGetSettings?.()
      if (!result?.ok || !result.settings?.appearance) return
      const known = await getKnownThemeIds()
      if (this.disposed || generation !== this.committedReadGeneration) return
      this.applyControlledSettings(result.settings, { knownThemeIds: known })
    } catch { /* Retain the last valid appearance if the fresh read fails. */ }
  }
  /** 主进程已验证安装的主题包 id 集合（内置 ∪ 已装包），init/list 时刷新 */
  private knownThemeIds: string[] = []

  /** 当前外观（未初始化时为 null） */
  getAppearance(): AppearanceSettings | null {
    return this.appearance ? JSON.parse(JSON.stringify(this.appearance)) : null
  }

  getResolvedTheme(): ResolvedTheme {
    return this.resolvedTheme
  }

  /** 已安装主题包 id 集合（内置 ∪ 已验证包） */
  getKnownThemeIds(): string[] {
    return [...this.knownThemeIds]
  }

  /** 刷新已安装主题包集合（主进程校验后脱敏数据） */
  async refreshKnownThemeIds(): Promise<string[]> {
    const generation = this.initializationGeneration
    let known: string[]
    try {
      known = await getKnownThemeIds()
    } catch {
      // 失败时保持内置集（fail-soft：主题包 UI 不可用不影响内置主题）
      known = []
    }
    if (generation === this.initializationGeneration) this.knownThemeIds = known
    return [...known]
  }

  /**
   * 同步已验证主题集（Round 1 修复）。
   * 白名单语义不变：ids 仍来自主进程 themePackages:list 校验后的集合
   * （渲染进程只是转发主进程已验证列表，不产生新的信任）。
   * 用于 SettingsView 受控更新后立即应用自定义主题时，保证 manager 的白名单与
   * 当前已装包一致（避免已装包因 manager 启动时列表过期而被误拒）。
   */
  setKnownThemeIds(ids: Iterable<string>): void {
    this.knownThemeIds = [...ids]
  }

  private get root(): HTMLElement | null {
    return typeof document !== 'undefined' ? document.documentElement : null
  }

  /**
   * 应用 CSS 令牌（density/fontScale/radius/shadow/accent + 主题）
   * Round 1 修复：入口统一校验 themeId ∈ 内置 ∪ knownThemeIds（已验证包）——
   * 不允许调用方绕过白名单直接把任意字符串写入 data-theme / localStorage。
   * 校验失败 → 不修改任何 DOM/状态，返回 false（保持上一个有效外观）。
   * @returns 是否接受并应用
   */
  applyAppearance(appearance: AppearanceSettings): boolean {
    this.committedReadGeneration++ // Includes controlled previews, resets and legacy theme setters.
    const root = this.root
    if (!root) return false
    const themeId = appearance.themeId || 'auto'
    if (!isKnownThemeId(themeId, this.knownThemeIds)) {
      console.warn('[useAppearance] applyAppearance 拒绝未验证 themeId:', String(themeId))
      return false
    }

    // Round 5B-Fix 2：系统浅色/深色作为独立的 color-scheme 状态。
    // auto / a / b / d → data-theme = 主题包 id（auto→a），color-scheme = 系统明暗；
    // 绝不把 A 主题重新映射成旧 data-theme="light/dark"（那会命中 legacy.css 仓鼠娘橙色）。
    let prefersDark = false
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      } catch {
        prefersDark = false
      }
    }
    const isPackTheme = themeId === 'auto' || ['a', 'b', 'd'].includes(themeId)
    const packId = themeId === 'auto' ? 'a' : themeId
    const resolvedTheme: ResolvedTheme = isPackTheme
      ? (prefersDark ? 'dark' : 'light')
      : themeId === 'dark' ? 'dark' : 'light'
    this.resolvedTheme = resolvedTheme
    root.setAttribute('data-theme', isPackTheme ? packId : themeId)
    root.setAttribute('data-color-scheme', resolvedTheme)
    root.setAttribute('data-surface-material', resolveSurfaceMaterial(appearance))
    projectCharacterSceneMetadata(this.disposed ? null : appearance, resolvedTheme)
    categoryCardStyle.value = resolveCategoryCardStyle(appearance)
    root.setAttribute('data-category-card-style', categoryCardStyle.value)
    try {
      root.style.colorScheme = resolvedTheme
    } catch { /* 忽略 */ }
    const themeBackground = resolveRuntimeThemeBackground(packId, prefersDark, resolveSurfaceMaterial(appearance))
    const characterPanel = resolveRuntimeCharacterPanel(packId, prefersDark)
    root.setAttribute('data-theme-pack', isPackTheme ? packId : 'a')
    // Background choice controls artwork independently of the selected palette.
    root.setAttribute('data-background-source', appearance.background?.enabled === false
      ? 'none' : appearance.background?.source ?? 'none')
    if (themeBackground) root.style.setProperty('--theme-background-image', `url("${themeBackground}")`)
    else root.style.removeProperty('--theme-background-image')
    if (characterPanel) root.style.setProperty('--theme-character-image', `url("${characterPanel}")`)
    else root.style.removeProperty('--theme-character-image')
    try {
      localStorage.setItem('butter-manager-theme', themeId)
    } catch { /* 隐私模式等场景忽略 */ }

    // density / radius / shadow 档位
    root.setAttribute('data-density', appearance.density || 'comfortable')
    root.setAttribute('data-radius', appearance.radius || 'medium')
    root.setAttribute('data-shadow', appearance.shadow || 'normal')

    // fontScale → html font-size（§5.2：html { font-size: 16px × font-scale }）
    const scale = typeof appearance.fontScale === 'number' ? appearance.fontScale : 1
    root.style.fontSize = `${16 * scale}px`

    // 自定义强调色（空 → 主题默认）
    if (appearance.accent) {
      root.style.setProperty('--color-accent', appearance.accent)
    } else {
      root.style.removeProperty('--color-accent')
    }

    this.appearance = JSON.parse(JSON.stringify(appearance))

    // auto 与 A/B/D 的明暗背景都跟随系统偏好；先移除旧监听，防重复注册/泄漏。
    this.updateSystemThemeListener()

    // 广播（§6.2-3 / §10.2-3）
    try {
      window.dispatchEvent(new CustomEvent('appearance-changed', {
        detail: { appearance: this.getAppearance(), themeId, resolvedTheme: this.resolvedTheme },
      }))
    } catch { /* 非浏览器环境忽略 */ }
    return true
  }

  /**
   * 兼容入口：仅切换 themeId（App.vue / SettingsView / GeneralSettings 的
   * applyTheme 委托到这里，DOM 写入收敛到本单例）。
   * 输入校验（§6.5）：必须是内置主题或主进程已验证存在的包 id；
   * 未验证的任意字符串不得写入 data-theme / localStorage。
   * @returns 是否接受并应用
   */
  applyThemeOnly(themeId: string): boolean {
    if (typeof themeId !== 'string') return false
    if (!isKnownThemeId(themeId, this.knownThemeIds)) {
      console.warn('[useAppearance] 拒绝未验证的 themeId:', String(themeId))
      return false
    }
    const current = this.appearance || normalizeAppearance(DEFAULT_APPEARANCE, {
      knownThemeIds: this.knownThemeIds,
    })
    this.applyAppearance({ ...current, themeId })
    return true
  }

  /**
   * 背景应用（§10.5 基础）：每次调用**始终**广播 background-image-changed 兼容事件：
   * - user：携带绝对路径（加载/重启时文件缺失由读取方回退纯色，配置保留）；
   * - none：空路径 —— 清理旧背景显示；
   * - theme：Round 5 渲染接入前广播空兼容路径 —— 显式清理旧用户背景，
   *   保证旧 backgroundImagePath 中的旧用户图片不得继续错误显示。
   */
  applyBackground(source: 'user' | 'theme' | 'none', path: string): void {
    this.committedReadGeneration++
    this.root?.setAttribute('data-background-source', source)
    projectCharacterSceneMetadata(this.disposed ? null : this.appearance, this.resolvedTheme)
    let compatPath = ''
    if (source === 'user' && path) compatPath = path
    try {
      window.dispatchEvent(new CustomEvent('background-image-changed', {
        detail: { path: compatPath, source },
      }))
    } catch { /* 忽略 */ }
  }

  private applyBackgroundState(bg: AppearanceBackground | undefined): void {
    if (!bg) {
      this.applyBackground('none', '')
      return
    }
    this.applyBackground(bg.enabled === false ? 'none' : bg.source, bg.path)
  }

  /**
   * 受控更新立即应用（Round 1 修复；SettingsView.updateAppearancePath /
   * updateAppearanceBackground 在合法写入 settings 后调用）：
   * - 立即应用规范化后的完整 appearance（DOM / data-attribute / CSS 令牌）；
   * - 立即应用背景状态并广播恰好一次 background-image-changed；
   * - 只应用、不保存（持久化仍走 SettingsView 既有保存队列 → 不重复保存、不触发 watcher）；
   * - themeId 再次经 knownThemeIds 白名单校验（防御绕过受控入口直接调用）；
   * - 同步 manager 已验证主题集（白名单仍来自主进程 themePackages:list，语义不变）；
   * - 非法输入 → 不修改 DOM / 背景状态 / 事件，返回结构化失败。
   * @param settings 已通过 applyAppearancePath/updateAppearanceBackground 校验的 settings 快照
   */
  applyControlledSettings(
    settings: Record<string, any>,
    opts: { knownThemeIds?: Iterable<string> } = {},
  ): { ok: boolean; error?: string } {
    const known = opts.knownThemeIds !== undefined ? [...opts.knownThemeIds] : this.knownThemeIds
    const raw = settings && typeof settings === 'object' ? settings.appearance : undefined
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'appearance.missing' }
    // 防御：themeId 必须白名单合法（不允许绕过受控入口）。
    // 不把未知 id 静默映射成 auto——受控路径（applyAppearancePath）已保证合法，
    // 直接调用传入未知/恶意 id 属非法 → 结构化失败，保持上一个有效外观
    if (!isKnownThemeId(raw.themeId, known)) return { ok: false, error: 'appearance.invalidThemeId' }
    const appearance = normalizeAppearance(raw, { knownThemeIds: known })
    if (!isKnownThemeId(appearance.themeId, known)) return { ok: false, error: 'appearance.invalidThemeId' }
    // 同步已验证集（使 applyAppearance 入口校验通过；白名单仍来自主进程列表）
    this.knownThemeIds = known
    const applied = this.applyAppearance(appearance)
    if (!applied) return { ok: false, error: 'appearance.invalidThemeId' }
    this.applyBackgroundState(appearance.background)
    return { ok: true }
  }

  /**
   * 初始化（唯一入口；App 主窗口与 folder window 各调用一次，每个 renderer 一套监听）：
   * loadSettings → 已装包集合 → migrate → normalize(known) → 投影 →
   * 应用（theme/令牌/背景）→ 仅当实际改变时保存一次（复用 SaveManager 队列）。
   * 失败 → 回退 auto（不保存、不丢失原设置）。
   */
  async init(opts: {
    loader?: () => Promise<Record<string, any>>
    saver?: (settings: Record<string, any>) => Promise<boolean>
  } = {}): Promise<AppearanceInitResult> {
    // Round 1 修复：dispose 后重新 init 必须恢复系统主题监听等全部能力
    // （disposed 标志不得使重新初始化永久失效）
    this.disposed = false
    const generation = ++this.initializationGeneration
    const isCurrentInitialization = () => !this.disposed && generation === this.initializationGeneration
    const inactiveResult = (): AppearanceInitResult => ({
      appearance: this.getAppearance() ?? normalizeAppearance(DEFAULT_APPEARANCE),
      settings: null,
      loaded: false,
      changed: false,
    })
    this.initializing = true
    this.committedWhileInitializing = false
    this.listenForCommittedAppearance()
    // 已装包集合：主进程校验后脱敏；失败保持内置集
    const known = await this.refreshKnownThemeIds()
    try {
      if (!isCurrentInitialization()) return inactiveResult()
      let settings: Record<string, any> | null
      if (opts.loader) {
        settings = await opts.loader()
      } else {
        const read = await saveManager.loadSettingsResult()
        if (!read.ok) throw new Error('Settings read failed')
        settings = read.settings
      }
      if (!isCurrentInitialization()) return inactiveResult()
      const raw = settings || {}

      const migrated = migrateAppearance(raw)
      const appearance = normalizeAppearance(migrated.settings.appearance, { knownThemeIds: known })
      // Round 1 修复：投影必须携带 knownThemeIds——否则已安装自定义主题 id
      // 会在 normalizeAppearance 空集合下被回退成 auto（init → 投影 → 落盘链破坏主题）
      const projected = syncLegacyProjection({ ...migrated.settings, appearance }, { knownThemeIds: known })

      // 仅当迁移/归一化/投影实际改变设置才保存（复用 SaveManager 队列，不覆盖其他字段）
      let changed = false
      try {
        changed = JSON.stringify(projected) !== JSON.stringify(raw)
      } catch {
        changed = true // 序列化失败视为需落盘（保守）
      }
      if (changed) {
        try {
          if (opts.saver) await opts.saver(projected)
          else await saveManager.saveSettingsDiff(projected, raw)
        } catch (error) {
          console.warn('[useAppearance] 迁移保存失败（不影响本次应用）:', error)
        }
      }
      if (!isCurrentInitialization()) return inactiveResult()

      this.applyAppearance(appearance)
      // 每次 init 都应用背景状态：user 广播路径 / none、theme 广播空（清理旧背景）
      this.applyBackgroundState(appearance.background)
      return { appearance: this.getAppearance()!, settings: projected, loaded: true, changed }
    } catch (error) {
      if (!isCurrentInitialization()) return inactiveResult()
      console.warn('[useAppearance] 主题加载失败，回退 auto（不丢失原设置）:', error)
      const fallback = normalizeAppearance(DEFAULT_APPEARANCE, { knownThemeIds: known })
      this.applyAppearance({ ...fallback, themeId: 'auto' })
      this.applyBackgroundState(fallback.background)
      return { appearance: this.getAppearance()!, settings: null, loaded: false, changed: false }
    } finally {
      if (isCurrentInitialization()) {
        this.initializing = false
        if (this.committedWhileInitializing) {
          this.committedWhileInitializing = false
          void this.refreshCommittedAppearance()
        }
      }
    }
  }

  /** 注册/更新系统深色监听（auto 或 A/B/D 主题背景启用；先移除旧监听，防重复注册） */
  private updateSystemThemeListener(): void {
    if (this.disposed) return
    this.removeSystemThemeListener()
    const themeId = this.appearance?.themeId ?? 'auto'
    if (themeId !== 'auto' && !['a', 'b', 'd'].includes(themeId)) return
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    let mq: MediaQueryList | null = null
    try {
      mq = window.matchMedia('(prefers-color-scheme: dark)')
    } catch {
      mq = null
    }
    if (!mq) return
    this.mediaQuery = mq
    const handler = (e: MediaQueryListEvent) => {
      const current = this.appearance
      if (!current) return
      if (current.themeId !== 'auto' && !['a', 'b', 'd'].includes(current.themeId)) return
      const root = this.root
      // Round 5B-Fix 2：auto/A/B/D 的 data-theme 恒为主题包 id（auto→a），
      // 明暗只更新独立的 data-color-scheme 与 color-scheme。
      this.resolvedTheme = e.matches ? 'dark' : 'light'
      // Keep theme pack/mode metadata synchronized; scene availability remains disabled.
      projectCharacterSceneMetadata(this.disposed ? null : current, this.resolvedTheme)
      const isPack = current.themeId === 'auto' || ['a', 'b', 'd'].includes(current.themeId)
      const packId = current.themeId === 'auto' ? 'a' : current.themeId
      if (root) {
        root.setAttribute('data-theme', isPack ? packId : current.themeId)
        root.setAttribute('data-color-scheme', this.resolvedTheme)
        try {
          root.style.colorScheme = this.resolvedTheme
        } catch { /* 忽略 */ }
      }
      if (root) {
        const themeBackground = resolveRuntimeThemeBackground(packId, e.matches, resolveSurfaceMaterial(current))
        const characterPanel = resolveRuntimeCharacterPanel(packId, e.matches)
        if (themeBackground) root.style.setProperty('--theme-background-image', `url("${themeBackground}")`)
        else root.style.removeProperty('--theme-background-image')
        if (characterPanel) root.style.setProperty('--theme-character-image', `url("${characterPanel}")`)
        else root.style.removeProperty('--theme-character-image')
      }
      try {
        window.dispatchEvent(new CustomEvent('appearance-changed', {
          detail: {
            appearance: this.getAppearance(),
            themeId: current.themeId,
            resolvedTheme: this.resolvedTheme,
          },
        }))
      } catch { /* 忽略 */ }
    }
    this.mediaListener = handler
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handler)
    } else if (typeof (mq as unknown as { addListener: (cb: (e: MediaQueryListEvent) => void) => void }).addListener === 'function') {
      // 旧式 API 降级
      (mq as unknown as { addListener: (cb: (e: MediaQueryListEvent) => void) => void }).addListener(handler)
    }
  }

  private removeSystemThemeListener(): void {
    const mq = this.mediaQuery
    const handler = this.mediaListener
    this.mediaQuery = null
    this.mediaListener = null
    if (!mq || !handler) return
    if (typeof mq.removeEventListener === 'function') {
      mq.removeEventListener('change', handler)
    } else if (typeof (mq as unknown as { removeListener: (cb: (e: MediaQueryListEvent) => void) => void }).removeListener === 'function') {
      (mq as unknown as { removeListener: (cb: (e: MediaQueryListEvent) => void) => void }).removeListener(handler)
    }
  }

  /** 监听外观变更；返回取消订阅函数 */
  onAppearanceChanged(cb: (detail: { appearance: AppearanceSettings | null; themeId: string; resolvedTheme: ResolvedTheme }) => void): () => void {
    const handler = (e: Event) => {
      cb((e as CustomEvent).detail)
    }
    window.addEventListener('appearance-changed', handler)
    return () => window.removeEventListener('appearance-changed', handler)
  }

  /** 释放所有监听（防泄漏；beforeUnmount/dispose 时调用） */
  dispose(): void {
    this.disposed = true
    this.initializationGeneration++
    this.initializing = false
    this.committedWhileInitializing = false
    projectCharacterSceneMetadata(null, this.resolvedTheme)
    this.committedReadGeneration++
    this.stopCommittedListener?.()
    this.stopCommittedListener = null
    this.removeSystemThemeListener()
  }

  /**
   * 测试用：重置单例监听/状态（防跨测试污染；禁止在生产代码中调用）
   */
  __resetForTest(): void {
    this.dispose()
    this.initializing = false
    this.committedWhileInitializing = false
    this.disposed = false
    this.removeSystemThemeListener()
    this.appearance = null
    categoryCardStyle.value = 'minimal'
    projectCharacterSceneMetadata(null, 'light')
    this.knownThemeIds = []
  }
}

/** 模块级单例：任何调用方共享同一 DOM 写入与监听生命周期 */
const appearanceManager = new AppearanceManager()

/**
 * useAppearance 组合式入口（单例）：返回 AppearanceManager 实例。
 * 禁止在各组件内自行 new AppearanceManager（会造成监听重复注册与泄漏）。
 */
export function useAppearance(): AppearanceManager {
  return appearanceManager
}

export default appearanceManager
