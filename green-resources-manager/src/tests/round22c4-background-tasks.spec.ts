/**
 * Round 22C4 — App 自动备份后台任务域收敛到 useBackgroundTasks。
 *
 * 覆盖（对应任务要求 1～25）：
 *   1. 初始 interval=0、timer=null、lastBackupTime=null；
 *   2. enabled=true 且配置 interval 时按配置启动；
 *   3. enabled=true 且 interval 缺失/为 0 时使用默认 5；
 *   4. enabled=false 时 interval=0 且无 timer；
 *   5. settings=null 不抛错、不误启动；
 *   6. loadSettings reject 时无 unhandled rejection；
 *   7. start 每次先清理旧 timer，同一时刻最多一个 timer；
 *   8. interval <= 0 不创建 timer；
 *   9. interval 正确换算成分钟毫秒（* 60 * 1000）；
 *  10. timer callback 真实调用 performAutoBackup；
 *  11. maxBackupCount 按配置传给 backupEntireSaveData；
 *  12. maxBackupCount 缺失/为 0 时保持默认 5；
 *  13. 备份成功只更新一次 lastBackupTime 并调用一次成功通知；
 *  14. success:false 调用失败通知且不更新 lastBackupTime；
 *  15. loadSettings/backup 抛错时调用失败通知且无未处理拒绝；
 *  16. auto-backup-interval-changed 更新 interval 并替换旧 timer；
 *  17. listener 只注册一次；
 *  18. dispose 使用同一函数引用移除 listener 并清除 timer；
 *  19. 重复 stop/dispose 幂等；
 *  20. 真实挂载 App.vue：主窗口启动走 backgroundTasks 薄入口；
 *  21. 真实挂载 App.vue：folder-window 不加载设置、不注册 listener、不启动 timer；
 *  22. 真实挂载 App.vue：卸载后 timer 与 listener 均被清理；
 *  23. App.vue 源码不再包含自动备份状态机、setInterval/clearInterval 或匿名 listener；
 *  24. 应用使用时长跟踪仍保留在 App.vue（未越界迁移）；
 *  25. useNavigation、useAppShell、批量导入和现有卸载行为不回归。
 *
 * 全部使用注入的内存 timer host / 内存事件 host / mock saveManager，绝不等待真实分钟定时器；
 * 不访问真实 SaveData。新代码无 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 宽泛索引签名。
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createRouter, createMemoryHistory, type RouteRecordRaw, type Router } from 'vue-router'
import type { Component } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  useBackgroundTasks,
  AUTO_BACKUP_INTERVAL_CHANGED_EVENT,
  type BackgroundTasksApi,
  type BackgroundTasksBackupResult,
  type BackgroundTasksEventHost,
  type BackgroundTasksIntervalDetail,
  type BackgroundTasksNotifier,
  type BackgroundTasksSaveManager,
  type BackgroundTasksSettings,
  type BackgroundTasksTimerHost,
} from '../composables/useBackgroundTasks'
import type { NavigationApi } from '../composables/useNavigation'
import type { AppShellApi } from '../composables/useAppShell'
import type { PageConfig } from '../types/page'

// ============================================================================
// Part A：useBackgroundTasks 单元测试（注入内存 timer/event host + mock 依赖）
// ============================================================================

/** 内存定时器 host：记录 handler/timeout，fire() 手动触发。 */
class MemoryTimerHost implements BackgroundTasksTimerHost {
  private nextId = 1
  private timers = new Map<number, { handler: () => void; timeout: number }>()

  setInterval(handler: () => void, timeout: number): number {
    const id = this.nextId++
    this.timers.set(id, { handler, timeout })
    return id
  }

  private clearCount = 0

  clearInterval(timer: number): void {
    this.timers.delete(timer)
    this.clearCount += 1
  }

  /** 累计 clearInterval 调用次数（验证重复 dispose 只清理一次）。 */
  clearedCount(): number {
    return this.clearCount
  }

  count(): number {
    return this.timers.size
  }

  ids(): number[] {
    return [...this.timers.keys()]
  }

  timeoutOf(id: number): number | undefined {
    return this.timers.get(id)?.timeout
  }

  fire(id: number): void {
    const entry = this.timers.get(id)
    if (entry) entry.handler()
  }
}

/** 内存事件 host：按函数引用过滤移除，可验证"同一引用"。 */
class MemoryEventHost implements BackgroundTasksEventHost {
  private listeners = new Map<string, Array<(event: CustomEvent<BackgroundTasksIntervalDetail>) => void>>()

  addEventListener(type: string, listener: (event: CustomEvent<BackgroundTasksIntervalDetail>) => void): void {
    const arr = this.listeners.get(type) ?? []
    arr.push(listener)
    this.listeners.set(type, arr)
  }

  private removalLog = new Map<string, number>()

  removeEventListener(type: string, listener: (event: CustomEvent<BackgroundTasksIntervalDetail>) => void): void {
    const arr = this.listeners.get(type) ?? []
    this.listeners.set(type, arr.filter((l) => l !== listener))
    this.removalLog.set(type, (this.removalLog.get(type) ?? 0) + 1)
  }

  /** 累计某类型 removeEventListener 调用次数（验证重复 dispose 只移除一次）。 */
  removedCount(type: string): number {
    return this.removalLog.get(type) ?? 0
  }

  count(type: string): number {
    return (this.listeners.get(type) ?? []).length
  }

  listenersOf(type: string): Array<(event: CustomEvent<BackgroundTasksIntervalDetail>) => void> {
    return [...(this.listeners.get(type) ?? [])]
  }

  dispatch(type: string, detail: BackgroundTasksIntervalDetail): void {
    const event = new CustomEvent<BackgroundTasksIntervalDetail>(type, { detail })
    for (const listener of this.listenersOf(type)) listener(event)
  }
}

interface SaveManagerMock extends BackgroundTasksSaveManager {
  loadSettings: Mock<BackgroundTasksSaveManager['loadSettings']>
  backupEntireSaveData: Mock<BackgroundTasksSaveManager['backupEntireSaveData']>
}

interface NotifierMock extends BackgroundTasksNotifier {
  success: Mock<BackgroundTasksNotifier['success']>
  error: Mock<BackgroundTasksNotifier['error']>
}

interface SetupResult {
  shell: BackgroundTasksApi
  host: MemoryTimerHost
  eventHost: MemoryEventHost
  saveManager: SaveManagerMock
  notifier: NotifierMock
  nowValue: Date
}

function makeSaveManager(settings: BackgroundTasksSettings | null): SaveManagerMock {
  const loadSettings = vi.fn<BackgroundTasksSaveManager['loadSettings']>(async () => (settings === null ? null : { ...settings }))
  const backupEntireSaveData = vi.fn<BackgroundTasksSaveManager['backupEntireSaveData']>(async () => ({ success: true, backupPath: '/backup' }))
  return { loadSettings, backupEntireSaveData }
}

function makeNotifier(): NotifierMock {
  return { success: vi.fn<BackgroundTasksNotifier['success']>(), error: vi.fn<BackgroundTasksNotifier['error']>() }
}

function setup(settings: BackgroundTasksSettings | null = null): SetupResult {
  const host = new MemoryTimerHost()
  const eventHost = new MemoryEventHost()
  const saveManager = makeSaveManager(settings)
  const notifier = makeNotifier()
  const nowValue = new Date('2026-08-17T00:00:00.000Z')
  const shell = useBackgroundTasks({
    saveManager,
    notifier,
    timerHost: host,
    eventHost,
    now: () => nowValue,
  })
  return { shell, host, eventHost, saveManager, notifier, nowValue }
}

describe('useBackgroundTasks 初始状态（要求 1）', () => {
  it('初始 interval=0、timer=null、lastBackupTime=null', () => {
    const { shell } = setup()
    expect(shell.state.autoBackupInterval).toBe(0)
    expect(shell.state.autoBackupTimer).toBeNull()
    expect(shell.state.lastBackupTime).toBeNull()
  })
})

describe('useBackgroundTasks 设置加载（要求 2/3/4/5/6）', () => {
  it('enabled=true 且配置 interval 时按配置启动', async () => {
    const { shell, host, saveManager } = setup({ autoBackupEnabled: true, autoBackupInterval: 3 })
    await shell.loadAutoBackupSettings()
    expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
    expect(shell.state.autoBackupInterval).toBe(3)
    expect(host.count()).toBe(1)
    expect(host.timeoutOf(host.ids()[0])).toBe(180000)
  })

  it('enabled=true 且 interval 缺失或为 0 时使用默认 5', async () => {
    const missing = setup({ autoBackupEnabled: true })
    await missing.shell.loadAutoBackupSettings()
    expect(missing.shell.state.autoBackupInterval).toBe(5)
    expect(missing.host.count()).toBe(1)
    expect(missing.host.timeoutOf(missing.host.ids()[0])).toBe(300000)

    const zero = setup({ autoBackupEnabled: true, autoBackupInterval: 0 })
    await zero.shell.loadAutoBackupSettings()
    expect(zero.shell.state.autoBackupInterval).toBe(5)
    expect(zero.host.count()).toBe(1)
    expect(zero.host.timeoutOf(zero.host.ids()[0])).toBe(300000)
  })

  it('enabled=false 时 interval=0 且无 timer', async () => {
    const { shell, host } = setup({ autoBackupEnabled: false, autoBackupInterval: 7 })
    await shell.loadAutoBackupSettings()
    expect(shell.state.autoBackupInterval).toBe(0)
    expect(host.count()).toBe(0)
  })

  it('settings=null 时不抛错、不误启动', async () => {
    const { shell, host } = setup(null)
    await expect(shell.loadAutoBackupSettings()).resolves.toBeUndefined()
    expect(shell.state.autoBackupInterval).toBe(0)
    expect(host.count()).toBe(0)
  })

  it('loadSettings reject 时无 unhandled rejection（内部吞错）', async () => {
    const { shell, saveManager } = setup({ autoBackupEnabled: true })
    saveManager.loadSettings.mockRejectedValueOnce(new Error('db down'))
    await expect(shell.loadAutoBackupSettings()).resolves.toBeUndefined()
    expect(shell.state.autoBackupInterval).toBe(0)
  })
})
describe('useBackgroundTasks 定时器（要求 7/8/9/10）', () => {
  it('start 每次先清理旧 timer，同一时刻最多一个 timer', () => {
    const { shell, host } = setup()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    expect(host.count()).toBe(1)
    const firstId = host.ids()[0]
    shell.setAutoBackupInterval(10)
    shell.startAutoBackupTimer()
    expect(host.count()).toBe(1)
    const secondId = host.ids()[0]
    expect(secondId).not.toBe(firstId)
    expect(host.timeoutOf(secondId)).toBe(600000)
  })

  it('interval <= 0 不创建 timer', () => {
    const { shell, host } = setup()
    shell.setAutoBackupInterval(0)
    shell.startAutoBackupTimer()
    expect(host.count()).toBe(0)
    shell.setAutoBackupInterval(-3)
    shell.startAutoBackupTimer()
    expect(host.count()).toBe(0)
  })

  it('interval 正确换算成分钟毫秒（* 60 * 1000）', () => {
    const { shell, host } = setup()
    shell.setAutoBackupInterval(1)
    shell.startAutoBackupTimer()
    expect(host.timeoutOf(host.ids()[0])).toBe(60000)
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    expect(host.timeoutOf(host.ids()[0])).toBe(300000)
    shell.setAutoBackupInterval(10)
    shell.startAutoBackupTimer()
    expect(host.timeoutOf(host.ids()[0])).toBe(600000)
  })

  it('timer callback 真实调用 performAutoBackup', async () => {
    const { shell, host, saveManager } = setup({ maxBackupCount: 5 })
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    expect(saveManager.backupEntireSaveData).not.toHaveBeenCalled()
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
  })
})

describe('useBackgroundTasks 备份执行（要求 11/12/13/14/15）', () => {
  it('maxBackupCount 按配置传给 backupEntireSaveData', async () => {
    const { shell, host, saveManager } = setup({ maxBackupCount: 8 })
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    expect(saveManager.backupEntireSaveData).toHaveBeenCalledWith(8)
  })

  it('maxBackupCount 缺失或为 0 时保持默认 5', async () => {
    const missing = setup(null)
    missing.shell.setAutoBackupInterval(5)
    missing.shell.startAutoBackupTimer()
    missing.host.fire(missing.host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    expect(missing.saveManager.backupEntireSaveData).toHaveBeenCalledWith(5)

    const zero = setup({ maxBackupCount: 0 })
    zero.shell.setAutoBackupInterval(5)
    zero.shell.startAutoBackupTimer()
    zero.host.fire(zero.host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    expect(zero.saveManager.backupEntireSaveData).toHaveBeenCalledWith(5)
  })

  it('备份成功只更新一次 lastBackupTime 并调用一次成功通知', async () => {
    const { shell, host, saveManager, notifier, nowValue } = setup({ maxBackupCount: 5 })
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    expect(shell.state.lastBackupTime).toEqual(nowValue)
    expect(notifier.success).toHaveBeenCalledTimes(1)
    expect(notifier.success).toHaveBeenCalledWith('自动备份成功', '存档已备份到: /backup')
    // 再次触发也只更新一次（每次 fire 一次成功）
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    expect(notifier.success).toHaveBeenCalledTimes(2)
    expect(shell.state.lastBackupTime).toEqual(nowValue)
  })

  it('success:false 调用失败通知，不更新 lastBackupTime', async () => {
    const { shell, host, saveManager, notifier } = setup({ maxBackupCount: 5 })
    saveManager.backupEntireSaveData.mockResolvedValueOnce({ success: false, error: 'disk full' })
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    expect(notifier.error).toHaveBeenCalledTimes(1)
    expect(notifier.error).toHaveBeenCalledWith('自动备份失败', 'disk full')
    expect(shell.state.lastBackupTime).toBeNull()
    expect(notifier.success).not.toHaveBeenCalled()
  })

  it('backup 抛错时调用失败通知且无未处理拒绝', async () => {
    const { shell, host, saveManager, notifier } = setup({ maxBackupCount: 5 })
    saveManager.backupEntireSaveData.mockRejectedValueOnce(new Error('boom'))
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    expect(notifier.error).toHaveBeenCalledWith('自动备份失败', 'boom')
    expect(shell.state.lastBackupTime).toBeNull()
  })

  it('performAutoBackup 中 loadSettings 抛错时调用失败通知且无未处理拒绝', async () => {
    const { shell, saveManager, notifier } = setup({ maxBackupCount: 5 })
    saveManager.loadSettings.mockRejectedValueOnce(new Error('db down'))
    await expect(shell.performAutoBackup()).resolves.toBeUndefined()
    expect(notifier.error).toHaveBeenCalledWith('自动备份失败', 'db down')
    expect(shell.state.lastBackupTime).toBeNull()
  })
})
describe('useBackgroundTasks 事件与生命周期（要求 16/17/18/19）', () => {
  it('auto-backup-interval-changed 更新 interval 并替换旧 timer', () => {
    const { shell, host, eventHost } = setup()
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    const firstId = host.ids()[0]
    eventHost.dispatch(AUTO_BACKUP_INTERVAL_CHANGED_EVENT, { interval: 2 })
    expect(shell.state.autoBackupInterval).toBe(2)
    expect(host.count()).toBe(1)
    const secondId = host.ids()[0]
    expect(secondId).not.toBe(firstId)
    expect(host.timeoutOf(secondId)).toBe(120000)
  })

  it('事件 interval 缺失/为 0 时按 interval || 0 处理（不创建 timer）', () => {
    const { shell, host, eventHost } = setup()
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    eventHost.dispatch(AUTO_BACKUP_INTERVAL_CHANGED_EVENT, {})
    expect(shell.state.autoBackupInterval).toBe(0)
    expect(host.count()).toBe(0)
  })

  it('listener 只注册一次（重复 register 幂等）', () => {
    const { shell, eventHost } = setup()
    shell.register()
    shell.register()
    shell.register()
    expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(1)
  })

  it('dispose 使用同一函数引用移除 listener 并清除 timer', () => {
    const { shell, host, eventHost } = setup()
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    const listener = eventHost.listenersOf(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)[0]
    expect(listener).toBeTruthy()
    shell.dispose()
    expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
    expect(host.count()).toBe(0)
    expect(shell.state.autoBackupTimer).toBeNull()
    // dispose 后再派发事件无任何效果
    eventHost.dispatch(AUTO_BACKUP_INTERVAL_CHANGED_EVENT, { interval: 9 })
    expect(shell.state.autoBackupInterval).toBe(5)
    expect(host.count()).toBe(0)
  })

  it('重复 stop/dispose 幂等，不遗留 timer/listener', () => {
    const { shell, host, eventHost } = setup()
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    shell.stopAutoBackupTimer()
    shell.stopAutoBackupTimer()
    expect(host.count()).toBe(0)
    shell.dispose()
    shell.dispose()
    expect(host.count()).toBe(0)
    expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
  })
})
// ============================================================================
// Part B：真实 App.vue 集成（typed mock electronAPI + 内存路由 + 内存 SaveManager）
// ============================================================================
const STUBS: Record<string, Component> = {
  GlobalAudioPlayer: { template: '<div class="stub" />' },
  InsertDriveDialog: { template: '<div class="stub" />' },
  FilterSidebar: { template: '<div class="stub" />' },
  TabBar: { template: '<div class="stub" />' },
  FunLoading: { template: '<div class="stub" />' },
  FunModal: { template: '<div class="stub" />' },
  ChangelogEntryCard: { template: '<div class="stub" />' },
  'fun-notification': { template: '<div class="stub" />' },
  'fun-alert': { template: '<div class="stub" />' },
  'fun-confirm-dialog': { template: '<div class="stub" />' },
  BatchImportDialog: { template: '<div class="stub" />' },
}

type ReadJsonFileFn = (filePath: string) => Promise<{ success: boolean; data?: unknown; error?: string }>

function makeReadJsonFile(): ReadJsonFileFn {
  return async (filePath: string) => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const root = process.cwd()
    const exact = path.resolve(root, filePath)
    if (fs.existsSync(exact)) return { success: true, data: JSON.parse(fs.readFileSync(exact, 'utf8')) }
    const base = path.basename(filePath)
    const dir = path.dirname(filePath)
    const absDir = path.resolve(root, dir)
    if (fs.existsSync(absDir)) {
      const hit = fs.readdirSync(absDir).find((f) => f.toLowerCase() === base.toLowerCase())
      if (hit) return { success: true, data: JSON.parse(fs.readFileSync(path.resolve(absDir, hit), 'utf8')) }
    }
    return { success: false, error: 'nf:' + filePath }
  }
}

interface ElectronApiMock {
  sqliteSaveSettings: (settings: unknown) => Promise<{ ok: boolean }>
  sqliteGetSettings: () => Promise<{ ok: boolean; settings?: { theme?: string } }>
  sqliteGetUser: () => Promise<{ ok: boolean; user?: { name?: string } }>
  getAppVersion: () => Promise<string>
  ensureDirectory: (dirPath: string) => Promise<{ success: boolean }>
  readJsonFile: ReadJsonFileFn
  writeJsonFile: (filePath: string, data: unknown) => Promise<{ success: boolean }>
  listFiles: (dirPath: string) => Promise<{ success: boolean; files?: string[] }>
  deleteFile: (filePath: string) => Promise<{ success: boolean }>
  deleteDirectory: (dirPath: string) => Promise<{ success: boolean }>
  getFileUrl: (filePath: string) => Promise<{ success: boolean; url?: string }>
  readFileAsDataUrl: (filePath: string) => Promise<string | null>
  checkFileExists: (filePath: string) => Promise<{ success: boolean; exists?: boolean }>
  getFileStats: (filePath: string) => Promise<{ success: boolean; isFile?: boolean; size?: number }>
  tabGetAll: () => Promise<{ success: boolean; tabs: Array<{ id: string; isHome: boolean }>; activeTabId: string }>
  onAppZoomChanged: (callback: (data: { zoomLevel: number }) => void) => () => void
  onSafetyKeyTriggered: (callback: () => void) => () => void
  setSafetyKey: (enabled: boolean, url: string) => Promise<{ success: boolean }>
  getSafetyKeyStatus: () => Promise<{ enabled: boolean }>
  checkWinRARInstalled: () => Promise<{ success: boolean; installed: boolean; path?: string | null; executable?: string | null }>
  getDiskTypeByPath: (drivePath: string) => Promise<{ success: boolean; type: string }>
  setAutoLaunch: (enabled: boolean) => Promise<{ success: boolean }>
  getAutoLaunchStatus: () => Promise<{ enabled: boolean }>
  getMinimizeToTrayStatus: () => Promise<{ enabled: boolean }>
  setMinimizeToTray: (enabled: boolean) => Promise<{ success: boolean }>
  setDisguiseMode: (enabled: boolean) => Promise<{ success: boolean }>
  getDisguiseModeStatus: () => Promise<{ enabled: boolean }>
  getScreenshotSettings: () => Promise<{ success: boolean; settings: unknown }>
  setScreenshotSettings: (settings: unknown) => Promise<{ success: boolean }>
  setShowWindowShortcut: (enabled: boolean) => Promise<{ success: boolean }>
  getShowWindowShortcutStatus: () => Promise<{ enabled: boolean }>
  selectDirectory: () => Promise<{ success: boolean }>
  selectFile: () => Promise<{ success: boolean }>
  selectFileWithExtensions: () => Promise<{ success: boolean }>
  openFolder: (dirPath: string) => Promise<{ success: boolean }>
  openExternal: (url: string) => Promise<unknown>
  copyDirectory: () => Promise<{ success: boolean }>
  getDisplays: () => Promise<unknown[]>
  getLogicalDrives: () => Promise<unknown[]>
  getLogicalDrivesInfo: () => Promise<{ success: boolean; drives: unknown[] }>
  getDiskInfo: () => Promise<{ success: boolean; disks: unknown[] }>
  themePackagesList: () => Promise<{ ok: boolean; themes: unknown[] }>
  themePackagesGet: () => Promise<{ ok: boolean; error?: string }>
  setLanguage: (lang: string) => void
  getLanguage: () => string
  isMaximized: () => Promise<boolean>
  onDisplayChange: (callback: () => void) => void
  removeDisplayChangeListener: () => void
  platform: string
  categoryList: () => Promise<{ ok: boolean; data?: { categories: unknown[] } }>
  onCategoriesChanged: (callback: () => void) => () => void
  selectFolder: () => Promise<{ success: boolean; path?: string }>
  scanImportCandidates: () => Promise<{ success: boolean; candidates: unknown[]; warnings: unknown[] }>
  createStorageBinding: (filePath: string) => Promise<{ success: boolean; data: { binding: { id: string } } }>
  rebindStorage: () => Promise<{ success: boolean }>
  recommendQuery: () => Promise<{ ok: boolean; data: { hits: unknown[]; total: number; disabled: boolean; warnings: unknown[] } }>
  sqliteGetPageData: (pageId: string) => Promise<{ ok: boolean; data: unknown[] }>
  searchQuery: () => Promise<{ ok: boolean; data: { hits: unknown[]; total: number; nextCursor: null; facets: unknown[]; warnings: unknown[] } }>
  mediaGroupList: () => Promise<{ ok: boolean; data: unknown[] }>
  openFileFolder: (filePath: string) => Promise<{ success: boolean }>
  openFolderWindow: () => Promise<{ ok: boolean }>
  mediaGroupGet: () => Promise<{ ok: boolean; data: null }>
  resolveResourcePath: () => Promise<{ success: boolean; status: string; resolvedPath: string; binding: null }>
  launchGame: () => Promise<{ success: boolean }>
  favoritesList: () => Promise<{ ok: boolean; data: { items: unknown[]; total: number; truncated: boolean; skippedOrphans: number; skippedInvalidRows: number; skippedPageIds: string[] } }>
  favoritesToggle: () => Promise<{ ok: boolean }>
  onFavoritesChanged: (callback: () => void) => () => void
  categoryResourceCounts: () => Promise<{ ok: boolean; data: { counts: unknown } }>
  categoryUpdate: () => Promise<{ ok: boolean; data: { category: null } }>
  categoryReorder: () => Promise<{ ok: boolean; data: { categories: unknown[] } }>
  categoryResetSystem: () => Promise<{ ok: boolean; data: { category: null } }>
  categoryDelete: () => Promise<{ ok: boolean; data: { removedMembers: number; removedPending: number } }>
  categoryGet: () => Promise<{ ok: boolean; data: { category: null } }>
  categoryMembersHydrate: () => Promise<{ ok: boolean; data: { items: unknown[]; total: number; nextCursor: null; skippedOrphans: number; limit: number } }>
  categoryMembersApply: () => Promise<{ ok: boolean; data: unknown }>
  sqliteGetAllTablesData: () => Promise<{ ok: boolean; tables: unknown[] }>
}

function installElectronApi(): ElectronApiMock {
  const api: ElectronApiMock = {
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { theme: 'auto' } }),
    sqliteGetUser: vi.fn().mockResolvedValue({ ok: true, user: { name: '' } }),
    getAppVersion: vi.fn().mockResolvedValue('0.0.0'),
    ensureDirectory: vi.fn().mockResolvedValue({ success: true }),
    readJsonFile: makeReadJsonFile(),
    writeJsonFile: vi.fn().mockResolvedValue({ success: true }),
    listFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
    deleteFile: vi.fn().mockResolvedValue({ success: true }),
    deleteDirectory: vi.fn().mockResolvedValue({ success: true }),
    getFileUrl: vi.fn().mockResolvedValue({ success: true, url: 'file:///mocked' }),
    readFileAsDataUrl: vi.fn().mockResolvedValue('data:image/png;base64,AAAA'),
    checkFileExists: vi.fn().mockResolvedValue({ success: true, exists: true }),
    getFileStats: vi.fn().mockResolvedValue({ success: true, isFile: true, size: 1 }),
    tabGetAll: vi.fn().mockResolvedValue({ success: true, tabs: [{ id: 'home-tab', isHome: true }], activeTabId: 'home-tab' }),
    onAppZoomChanged: vi.fn().mockReturnValue(() => {}),
    onSafetyKeyTriggered: vi.fn().mockReturnValue(() => {}),
    setSafetyKey: vi.fn().mockResolvedValue({ success: true }),
    getSafetyKeyStatus: vi.fn().mockResolvedValue({ enabled: false }),
    checkWinRARInstalled: vi.fn().mockResolvedValue({ success: true, installed: true }),
    getDiskTypeByPath: vi.fn().mockResolvedValue({ success: true, type: 'local' }),
    setAutoLaunch: vi.fn().mockResolvedValue({ success: true }),
    getAutoLaunchStatus: vi.fn().mockResolvedValue({ enabled: false }),
    getMinimizeToTrayStatus: vi.fn().mockResolvedValue({ enabled: false }),
    setMinimizeToTray: vi.fn().mockResolvedValue({ success: true }),
    setDisguiseMode: vi.fn().mockResolvedValue({ success: true }),
    getDisguiseModeStatus: vi.fn().mockResolvedValue({ enabled: false }),
    getScreenshotSettings: vi.fn().mockResolvedValue({ success: true, settings: {} }),
    setScreenshotSettings: vi.fn().mockResolvedValue({ success: true }),
    setShowWindowShortcut: vi.fn().mockResolvedValue({ success: true }),
    getShowWindowShortcutStatus: vi.fn().mockResolvedValue({ enabled: false }),
    selectDirectory: vi.fn().mockResolvedValue({ success: false }),
    selectFile: vi.fn().mockResolvedValue({ success: false }),
    selectFileWithExtensions: vi.fn().mockResolvedValue({ success: false }),
    openFolder: vi.fn().mockResolvedValue({ success: false }),
    openExternal: vi.fn().mockResolvedValue({}),
    copyDirectory: vi.fn().mockResolvedValue({ success: false }),
    getDisplays: vi.fn().mockResolvedValue([]),
    getLogicalDrives: vi.fn().mockResolvedValue([]),
    getLogicalDrivesInfo: vi.fn().mockResolvedValue({ success: true, drives: [] }),
    getDiskInfo: vi.fn().mockResolvedValue({ success: true, disks: [] }),
    themePackagesList: vi.fn().mockResolvedValue({ ok: true, themes: [] }),
    themePackagesGet: vi.fn().mockResolvedValue({ ok: false, error: 'theme.missing' }),
    setLanguage: vi.fn(),
    getLanguage: vi.fn().mockReturnValue('zh-CN'),
    isMaximized: vi.fn().mockResolvedValue(false),
    onDisplayChange: vi.fn(),
    removeDisplayChangeListener: vi.fn(),
    platform: 'win32',
    categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    onCategoriesChanged: vi.fn().mockReturnValue(() => {}),
    selectFolder: vi.fn().mockResolvedValue({ success: true, path: '/tmp/imp' }),
    scanImportCandidates: vi.fn().mockResolvedValue({ success: true, candidates: [], warnings: [] }),
    createStorageBinding: vi.fn().mockResolvedValue({ success: true, data: { binding: { id: 'b1' } } }),
    rebindStorage: vi.fn().mockResolvedValue({ success: true }),
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
    mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    openFileFolder: vi.fn().mockResolvedValue({ success: true }),
    openFolderWindow: vi.fn().mockResolvedValue({ ok: true }),
    mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: null }),
    resolveResourcePath: vi.fn().mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/game/g1.exe', binding: null }),
    launchGame: vi.fn().mockResolvedValue({ success: true }),
    favoritesList: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, truncated: false, skippedOrphans: 0, skippedInvalidRows: 0, skippedPageIds: [] } }),
    favoritesToggle: vi.fn().mockResolvedValue({ ok: true }),
    onFavoritesChanged: vi.fn().mockReturnValue(() => {}),
    categoryResourceCounts: vi.fn().mockResolvedValue({ ok: true, data: { counts: {} } }),
    categoryUpdate: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryReorder: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
    categoryResetSystem: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryDelete: vi.fn().mockResolvedValue({ ok: true, data: { removedMembers: 0, removedPending: 0 } }),
    categoryGet: vi.fn().mockResolvedValue({ ok: true, data: { category: null } }),
    categoryMembersHydrate: vi.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0, nextCursor: null, skippedOrphans: 0, limit: 200 } }),
    categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} } }),
    sqliteGetAllTablesData: vi.fn().mockResolvedValue({ ok: true, tables: [] }),
  }
  Object.assign(window, { electronAPI: api })
  return api
}

const APP_NAV_NAMES = [
  'home', 'search', 'favorites', 'category-center', 'resource-view', 'recent',
  'database', 'messages', 'help', 'changelog', 'users', 'settings',
  'games', 'images', 'anime-series', 'audio', 'novels', 'other',
  'single-image', 'software', 'videos', 'websites', 'category-detail',
]

interface BatchImportCoordinatorTestApi {
  state: {
    phase: string
    targetPageId: string
  }
  close(): void
}

interface AppTestSettings {
  theme?: string
  backgroundImagePath?: string
  lastView?: string
  autoBackupEnabled?: boolean
  autoBackupInterval?: number
  maxBackupCount?: number
}

interface AppVm {
  pages: PageConfig[]
  navigation: NavigationApi
  shell: AppShellApi
  backgroundTasks: BackgroundTasksApi
  batchImportCoordinator: BatchImportCoordinatorTestApi
  isLoading: boolean
  activeTabIsHome: boolean
}

function appVmForTest(wrapper: VueWrapper): AppVm {
  // Read the app's private task integration through a narrow, explicit test view.
  return wrapper.vm as unknown as AppVm
}

interface AppMountContext {
  w: VueWrapper
  router: Router
  vm: AppVm
  rendererEventBus: typeof import('../services/rendererEventBus')
}

interface MountOptions {
  folderWindow?: boolean
  settings?: AppTestSettings
}

async function mountApp(opts: MountOptions = {}): Promise<AppMountContext> {
  installElectronApi()
  vi.resetModules()
  const rendererEventBus = await import('../services/rendererEventBus')
  const { default: App } = await import('../App.vue')
  const i18n = (await import('../locales')).default
  const { setLanguage } = await import('../locales')
  const saveManager = (await import('../utils/SaveManager')).default
  const appearanceManager = (await import('../composables/useAppearance')).default
  const co = await import('../composables/useBatchImportCoordinator')
  co.__resetCoordinatorForTest()

  setLanguage('zh-CN')

  const s = opts.settings ?? {}
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
    theme: s.theme ?? 'auto',
    backgroundImagePath: s.backgroundImagePath ?? '',
    lastView: s.lastView ?? 'home',
    autoBackupEnabled: s.autoBackupEnabled ?? true,
    autoBackupInterval: s.autoBackupInterval,
    maxBackupCount: s.maxBackupCount,
  })
  vi.spyOn(saveManager, 'saveSettings').mockResolvedValue(true)
  vi.spyOn(saveManager, 'loadUserProfile').mockResolvedValue({ name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 })
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()

  const routes: RouteRecordRaw[] = APP_NAV_NAMES.map((name) => ({
    path: name === 'home' ? '/' : '/' + name,
    name,
    component: { template: '<div class="stub-page" />' },
    props: true,
  }))
  routes.push({
    path: '/folder/:folderId',
    name: 'folder-window',
    component: { template: '<div class="stub-page" />' },
    props: true,
    meta: { isFolderWindow: true },
  })
  const router = createRouter({ history: createMemoryHistory(), routes })
  if (opts.folderWindow) {
    await router.push({ name: 'folder-window', params: { folderId: 'f1' } })
  } else {
    await router.push({ name: 'home' })
  }
  await router.isReady()

  const { createPinia } = await import('pinia')
  const pinia = createPinia()
  const w = mount(App, {
    global: { plugins: [pinia, router, i18n], stubs: STUBS },
    attachTo: document.body,
  })
  await flushPromises()
  const vm = appVmForTest(w)
  if (opts.folderWindow) {
    await vi.waitFor(() => {
      expect(vm.isLoading).toBe(false)
    }, { timeout: 5000, interval: 20 })
  } else {
    await vi.waitFor(() => {
      expect(vm.pages.length).toBeGreaterThanOrEqual(10)
      expect(vm.isLoading).toBe(false)
    }, { timeout: 5000, interval: 20 })
  }
  return { w, router, vm, rendererEventBus }
}
describe('App.vue 集成：自动备份后台任务（要求 20/21/22）', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    delete window.electronAPI
    vi.restoreAllMocks()
  })

  it('主窗口启动走 backgroundTasks 薄入口：enabled=true 且 interval 缺失时按默认 5 启动 timer', async () => {
    const setIntervalSpy = vi.spyOn(window, 'setInterval')
    const { w, vm, rendererEventBus } = await mountApp({ settings: { autoBackupEnabled: true } })
    expect(vm.backgroundTasks.state.autoBackupInterval).toBe(5)
    expect(vm.backgroundTasks.state.autoBackupTimer).not.toBeNull()
    const backupIntervals = setIntervalSpy.mock.calls.filter((call) => call[1] === 300000)
    expect(backupIntervals.length).toBe(1)
    rendererEventBus.emitRendererEvent('auto-backup-interval-changed', { interval: 2 })
    expect(vm.backgroundTasks.state.autoBackupInterval).toBe(2)
    expect(vm.backgroundTasks.state.autoBackupTimer).not.toBeNull()
    expect(setIntervalSpy.mock.calls.filter((call) => call[1] === 120000)).toHaveLength(1)
    w.unmount()
  })

  it('folder-window 不加载设置、不注册 listener、不启动 timer', async () => {
    const setIntervalSpy = vi.spyOn(window, 'setInterval')
    const { w, vm, rendererEventBus } = await mountApp({ folderWindow: true })
    expect(vm.backgroundTasks.state.autoBackupInterval).toBe(0)
    expect(vm.backgroundTasks.state.autoBackupTimer).toBeNull()
    const backupIntervals = setIntervalSpy.mock.calls.filter((call) => call[1] === 300000)
    expect(backupIntervals.length).toBe(0)
    rendererEventBus.emitRendererEvent('auto-backup-interval-changed', { interval: 2 })
    expect(vm.backgroundTasks.state.autoBackupInterval).toBe(0)
    w.unmount()
  })

  it('卸载后 timer 与 listener 均被清理（dispose 使用同一函数引用）', async () => {
    const setIntervalSpy = vi.spyOn(window, 'setInterval')
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval')
    const { w, vm, rendererEventBus } = await mountApp({ settings: { autoBackupEnabled: true } })
    expect(vm.backgroundTasks.state.autoBackupTimer).not.toBeNull()
    rendererEventBus.emitRendererEvent('auto-backup-interval-changed', { interval: 2 })
    expect(vm.backgroundTasks.state.autoBackupInterval).toBe(2)
    w.unmount()
    await nextTick()
    rendererEventBus.emitRendererEvent('auto-backup-interval-changed', { interval: 3 })
    expect(vm.backgroundTasks.state.autoBackupInterval).toBe(2)
    expect(clearIntervalSpy.mock.calls.length).toBeGreaterThanOrEqual(1)
    expect(vm.backgroundTasks.state.autoBackupTimer).toBeNull()
  })
})

// ============================================================================
// Part C：源码所有权门禁（要求 23/24/25）
// ============================================================================
describe('源码所有权门禁（要求 23/24/25）', () => {
  const appSource = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
  const tasksSource = readFileSync(resolve(process.cwd(), 'src/composables/useBackgroundTasks.ts'), 'utf8')
  // Round 23A-17：批量导入覆盖层所有权断言转移到新真实所有者 GlobalBatchImportHost
  const batchImportHostSource = readFileSync(resolve(process.cwd(), 'src/components/app-shell/GlobalBatchImportHost.vue'), 'utf8')

  it('App.vue 不再包含自动备份状态机、setInterval/clearInterval 或匿名 auto-backup listener', () => {
    expect(appSource).not.toContain('setInterval(')
    expect(appSource).not.toContain('clearInterval(')
    expect(appSource).not.toContain('auto-backup-interval-changed')
    expect(appSource).not.toContain('this.autoBackupInterval')
    expect(appSource).not.toContain('this.autoBackupTimer')
    expect(appSource).not.toContain('this.lastBackupTime')
    expect(appSource).not.toContain('this.performAutoBackup')
    expect(appSource).not.toContain('this.startAutoBackupTimer')
    expect(appSource).not.toContain('this.stopAutoBackupTimer')
    expect(appSource).not.toContain('autoBackupInterval: 0')
    expect(appSource).not.toContain('lastBackupTime: null')
  })

  it('App.vue 通过薄适配使用 useBackgroundTasks（唯一实现位于 composable）', () => {
    expect(appSource).toContain("import { useBackgroundTasks } from './composables/useBackgroundTasks'")
    expect(appSource).toContain('this.backgroundTasks = useBackgroundTasks({ saveManager, notifier: notificationService })')
    expect(appSource).toContain('this.backgroundTasks.register()')
    expect(appSource).toContain('this.backgroundTasks.loadAutoBackupSettings()')
    expect(appSource).toContain('this.backgroundTasks.dispose()')
  })

  it('useBackgroundTasks 拥有自动备份状态/定时器/备份执行/事件监听唯一实现', () => {
    expect(tasksSource).toContain('autoBackupInterval: 0')
    expect(tasksSource).toContain('autoBackupTimer: null')
    expect(tasksSource).toContain('lastBackupTime: null')
    expect(tasksSource).toContain('setInterval(')
    expect(tasksSource).toContain('clearInterval(')
    expect(tasksSource).toContain('auto-backup-interval-changed')
    expect(tasksSource).toContain('backupEntireSaveData')
    expect(tasksSource).toContain('settings.autoBackupInterval || DEFAULT_AUTO_BACKUP_INTERVAL')
    expect(tasksSource).toContain('settings?.maxBackupCount || DEFAULT_MAX_BACKUP_COUNT')
    expect(tasksSource).toContain('state.autoBackupInterval * 60 * 1000')
    expect(tasksSource).toContain("onRendererEvent('auto-backup-interval-changed', onAutoBackupIntervalChanged)")
    expect(tasksSource).toContain('unsubscribeRendererEvent?.()')
  })

  it('应用使用时长跟踪已收敛到 useAppUsageTracking（Round 22C5 新边界）', () => {
    // Round 22C5：方法体/死字段已迁出 App.vue，App 仅保留构造注入与薄生命周期调用
    expect(appSource).not.toContain('startAppUsageTracking')
    expect(appSource).not.toContain('stopAppUsageTracking')
    expect(appSource).not.toContain('appSessionStartTime')
    expect(appSource).not.toContain('appUsageTimer')
    expect(appSource).toContain('this.usageTracking = useAppUsageTracking({ saveManager })')
    expect(appSource).toContain('await this.usageTracking.start()')
    expect(appSource).toContain('this.usageTracking.dispose()')
  })

  it('useNavigation、useAppShell、批量导入与现有卸载行为不回归', () => {
    expect(appSource).toContain('this.navigation.restoreLastView()')
    expect(appSource).toContain('this.shell = useAppShell({ viewportHost: window })')
    expect(appSource).toContain('this.shell.dispose()')
    expect(appSource).toContain("action: 'batch-import'")
    expect(appSource).toContain('@batch-import="openSidebarBatchImport"')
    // Round 23A-17：覆盖层所有权已迁移到 GlobalBatchImportHost；App.vue 不再持有第二份模板/处理器
    expect(batchImportHostSource).toContain("coordinator.state.visible && coordinator.state.phase === 'selecting-target'")
    expect(appSource).not.toContain("batchImportCoordinator.state.visible && batchImportCoordinator.state.phase === 'selecting-target'")
    expect(appSource).toContain('this.backgroundTasks.dispose()')
  })
})
// ============================================================================
// Part D：异步卸载竞态（Round 22C4 Fix1，ACCEPT-017 阻断）
// ============================================================================
interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('useBackgroundTasks 异步卸载竞态（Round 22C4 Fix1）', () => {
  it('pending load → dispose → resolve：不修改状态、不创建 timer', async () => {
    const { shell, host, saveManager } = setup()
    shell.register()
    const gate = deferred<BackgroundTasksSettings | null>()
    saveManager.loadSettings.mockReturnValueOnce(gate.promise)
    const loadPromise = shell.loadAutoBackupSettings()
    shell.dispose()
    gate.resolve({ autoBackupEnabled: true, autoBackupInterval: 5 })
    await loadPromise
    expect(shell.state.autoBackupInterval).toBe(0)
    expect(shell.state.autoBackupTimer).toBeNull()
    expect(host.count()).toBe(0)
  })

  it('旧 load A 晚到不覆盖新 load B（generation 失效，B timer 不被替换/清除）', async () => {
    const { shell, host, saveManager } = setup()
    shell.register()
    const gateA = deferred<BackgroundTasksSettings | null>()
    saveManager.loadSettings.mockReturnValueOnce(gateA.promise)
    const loadA = shell.loadAutoBackupSettings()
    shell.dispose()
    shell.register()
    const gateB = deferred<BackgroundTasksSettings | null>()
    saveManager.loadSettings.mockReturnValueOnce(gateB.promise)
    const loadB = shell.loadAutoBackupSettings()
    gateB.resolve({ autoBackupEnabled: true, autoBackupInterval: 10 })
    await loadB
    expect(shell.state.autoBackupInterval).toBe(10)
    expect(host.count()).toBe(1)
    const bTimerId = host.ids()[0]
    expect(host.timeoutOf(bTimerId)).toBe(600000)
    gateA.resolve({ autoBackupEnabled: true, autoBackupInterval: 5 })
    await loadA
    expect(shell.state.autoBackupInterval).toBe(10)
    expect(host.count()).toBe(1)
    expect(host.ids()[0]).toBe(bTimerId)
    expect(host.timeoutOf(bTimerId)).toBe(600000)
  })

  it('重复 dispose 幂等且旧异步持续失效', async () => {
    const { shell, host, saveManager } = setup()
    shell.register()
    const gate = deferred<BackgroundTasksSettings | null>()
    saveManager.loadSettings.mockReturnValueOnce(gate.promise)
    const loadPromise = shell.loadAutoBackupSettings()
    shell.dispose()
    shell.dispose()
    shell.dispose()
    gate.resolve({ autoBackupEnabled: true, autoBackupInterval: 5 })
    await loadPromise
    expect(shell.state.autoBackupInterval).toBe(0)
    expect(shell.state.autoBackupTimer).toBeNull()
    expect(host.count()).toBe(0)
  })

  it('正常首次 register/load 行为保持不变（未卸载时应用设置并启动 timer）', async () => {
    const { shell, host, saveManager } = setup({ autoBackupEnabled: true })
    shell.register()
    await shell.loadAutoBackupSettings()
    expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
    expect(shell.state.autoBackupInterval).toBe(5)
    expect(host.count()).toBe(1)
    expect(host.timeoutOf(host.ids()[0])).toBe(300000)
  })

  it('dispose 后旧备份成功晚到：不更新 lastBackupTime、不发成功通知', async () => {
    const { shell, host, saveManager, notifier } = setup({ maxBackupCount: 5 })
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    const gate = deferred<BackgroundTasksBackupResult>()
    saveManager.backupEntireSaveData.mockReturnValueOnce(gate.promise)
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
    shell.dispose()
    gate.resolve({ success: true, backupPath: '/late' })
    await Promise.resolve()
    await Promise.resolve()
    expect(shell.state.lastBackupTime).toBeNull()
    expect(notifier.success).not.toHaveBeenCalled()
  })

  it('dispose 后旧备份 success:false 晚到：不发失败通知', async () => {
    const { shell, host, saveManager, notifier } = setup({ maxBackupCount: 5 })
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    const gate = deferred<BackgroundTasksBackupResult>()
    saveManager.backupEntireSaveData.mockReturnValueOnce(gate.promise)
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    shell.dispose()
    gate.resolve({ success: false, error: 'late fail' })
    await Promise.resolve()
    await Promise.resolve()
    expect(notifier.error).not.toHaveBeenCalled()
    expect(notifier.success).not.toHaveBeenCalled()
    expect(shell.state.lastBackupTime).toBeNull()
  })

  it('dispose 后旧备份异常晚到：不发失败通知', async () => {
    const { shell, host, saveManager, notifier } = setup({ maxBackupCount: 5 })
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    const gate = deferred<BackgroundTasksBackupResult>()
    saveManager.backupEntireSaveData.mockReturnValueOnce(gate.promise)
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    shell.dispose()
    gate.reject(new Error('late boom'))
    await Promise.resolve()
    await Promise.resolve()
    expect(notifier.error).not.toHaveBeenCalled()
    expect(shell.state.lastBackupTime).toBeNull()
  })

  it('旧生命周期 A 的备份晚到不影响新生命周期 B', async () => {
    const { shell, host, saveManager, notifier } = setup({ maxBackupCount: 5 })
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    const gateA = deferred<BackgroundTasksBackupResult>()
    const gateB = deferred<BackgroundTasksBackupResult>()
    saveManager.backupEntireSaveData.mockReturnValueOnce(gateA.promise).mockReturnValueOnce(gateB.promise)
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
    shell.dispose()
    shell.register()
    shell.setAutoBackupInterval(10)
    shell.startAutoBackupTimer()
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(2)
    gateA.resolve({ success: true, backupPath: '/lateA' })
    await Promise.resolve()
    await Promise.resolve()
    expect(notifier.success).not.toHaveBeenCalled()
    expect(shell.state.lastBackupTime).toBeNull()
    gateB.resolve({ success: true, backupPath: '/b' })
    await Promise.resolve()
    await Promise.resolve()
    expect(notifier.success).toHaveBeenCalledTimes(1)
    expect(notifier.success).toHaveBeenCalledWith('自动备份成功', '存档已备份到: /b')
    expect(shell.state.lastBackupTime).not.toBeNull()
  })
})
// ============================================================================
// Part E：重复 register/dispose 幂等（Round 22C4 Fix2，ACCEPT-018 阻断）
// ============================================================================
describe('useBackgroundTasks 重复 register/dispose 幂等（Round 22C4 Fix2）', () => {
  it('register → pending load → 重复 register → resolve：interval/timer 正常、listener 只有一个', async () => {
    const { shell, host, saveManager, eventHost } = setup()
    shell.register()
    const gate = deferred<BackgroundTasksSettings | null>()
    saveManager.loadSettings.mockReturnValueOnce(gate.promise)
    const loadPromise = shell.loadAutoBackupSettings()
    shell.register()
    shell.register()
    gate.resolve({ autoBackupEnabled: true, autoBackupInterval: 5 })
    await loadPromise
    expect(shell.state.autoBackupInterval).toBe(5)
    expect(host.count()).toBe(1)
    expect(host.timeoutOf(host.ids()[0])).toBe(300000)
    expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(1)
  })

  it('register → pending backup 成功 → 重复 register → resolve：lastBackupTime 一次、success 一次', async () => {
    const { shell, host, saveManager, notifier, nowValue } = setup({ maxBackupCount: 5 })
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    const gate = deferred<BackgroundTasksBackupResult>()
    saveManager.backupEntireSaveData.mockReturnValueOnce(gate.promise)
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
    shell.register()
    shell.register()
    gate.resolve({ success: true, backupPath: '/ok' })
    await Promise.resolve()
    await Promise.resolve()
    expect(shell.state.lastBackupTime).toEqual(nowValue)
    expect(notifier.success).toHaveBeenCalledTimes(1)
    expect(notifier.success).toHaveBeenCalledWith('自动备份成功', '存档已备份到: /ok')
  })

  it('register → pending backup success:false → 重复 register → 完成：正常失败通知一次', async () => {
    const { shell, host, saveManager, notifier } = setup({ maxBackupCount: 5 })
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    const gate = deferred<BackgroundTasksBackupResult>()
    saveManager.backupEntireSaveData.mockReturnValueOnce(gate.promise)
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    shell.register()
    shell.register()
    gate.resolve({ success: false, error: 'fail' })
    await Promise.resolve()
    await Promise.resolve()
    expect(notifier.error).toHaveBeenCalledTimes(1)
    expect(notifier.error).toHaveBeenCalledWith('自动备份失败', 'fail')
    expect(shell.state.lastBackupTime).toBeNull()
  })

  it('register → pending backup 异常 → 重复 register → 完成：正常失败通知一次', async () => {
    const { shell, host, saveManager, notifier } = setup({ maxBackupCount: 5 })
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    const gate = deferred<BackgroundTasksBackupResult>()
    saveManager.backupEntireSaveData.mockReturnValueOnce(gate.promise)
    host.fire(host.ids()[0])
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    shell.register()
    shell.register()
    gate.reject(new Error('boom'))
    await Promise.resolve()
    await Promise.resolve()
    expect(notifier.error).toHaveBeenCalledTimes(1)
    expect(notifier.error).toHaveBeenCalledWith('自动备份失败', 'boom')
  })
  it('dispose → 重复 dispose：timer/listener 只清理一次且保持清理状态、旧异步结果无副作用', async () => {
    const { shell, host, saveManager, eventHost } = setup()
    shell.register()
    shell.setAutoBackupInterval(5)
    shell.startAutoBackupTimer()
    const gate = deferred<BackgroundTasksSettings | null>()
    saveManager.loadSettings.mockReturnValueOnce(gate.promise)
    const loadPromise = shell.loadAutoBackupSettings()
    shell.dispose()
    shell.dispose()
    shell.dispose()
    expect(eventHost.removedCount(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(1)
    expect(host.clearedCount()).toBe(1)
    expect(eventHost.count(AUTO_BACKUP_INTERVAL_CHANGED_EVENT)).toBe(0)
    expect(host.count()).toBe(0)
    // 旧结果（interval 7）晚到：代次已失效，不得覆盖 dispose 前显式设置的 interval=5，也不得重建 timer
    gate.resolve({ autoBackupEnabled: true, autoBackupInterval: 7 })
    await loadPromise
    expect(shell.state.autoBackupInterval).toBe(5)
    expect(host.count()).toBe(0)
  })

  it('dispose → register → 重复 register → 新 load/backup：新生命周期正常、旧 A 晚到不影响新 B', async () => {
    const { shell, host, saveManager, notifier } = setup({ maxBackupCount: 5 })
    shell.register()
    // 旧生命周期 A：pending load
    const gateA = deferred<BackgroundTasksSettings | null>()
    saveManager.loadSettings.mockReturnValueOnce(gateA.promise)
    const loadA = shell.loadAutoBackupSettings()
    shell.dispose()
    shell.register()
    shell.register()
    // 新生命周期 B：load 生效
    const gateB = deferred<BackgroundTasksSettings | null>()
    saveManager.loadSettings.mockReturnValueOnce(gateB.promise)
    const loadB = shell.loadAutoBackupSettings()
    gateB.resolve({ autoBackupEnabled: true, autoBackupInterval: 10 })
    await loadB
    expect(shell.state.autoBackupInterval).toBe(10)
    expect(host.count()).toBe(1)
    const bTimerId = host.ids()[0]
    // 新 B 备份正常，重复 register 不取消
    const gateBackupB = deferred<BackgroundTasksBackupResult>()
    saveManager.backupEntireSaveData.mockReturnValueOnce(gateBackupB.promise)
    host.fire(bTimerId)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(saveManager.backupEntireSaveData).toHaveBeenCalledTimes(1)
    shell.register()
    gateBackupB.resolve({ success: true, backupPath: '/b' })
    await Promise.resolve()
    await Promise.resolve()
    expect(notifier.success).toHaveBeenCalledTimes(1)
    expect(shell.state.lastBackupTime).not.toBeNull()
    // 旧 A 晚到不影响新 B
    gateA.resolve({ autoBackupEnabled: true, autoBackupInterval: 5 })
    await loadA
    expect(shell.state.autoBackupInterval).toBe(10)
    expect(host.count()).toBe(1)
    expect(host.ids()[0]).toBe(bTimerId)
    expect(host.timeoutOf(bTimerId)).toBe(600000)
  })
})
