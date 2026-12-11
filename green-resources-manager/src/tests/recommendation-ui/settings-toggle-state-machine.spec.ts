/**
 * SettingsView 推荐开关状态机测试（Phase 19 Round 2 v4）
 *
 * 隔离：mock saveManager（含 setDataDirectory/initialize）、PageConfigLoader、electronAPI。
 * 无 SaveData 访问。使用生产 deep watcher 和 deferred Promise 验证状态机。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import i18n, { setLanguage, getCurrentLanguage } from '../../locales'
import saveManager from '../../utils/SaveManager'
import { onRendererEvent } from '../../services/rendererEventBus'

const originalLanguage = getCurrentLanguage()

beforeEach(async () => {
  setLanguage('zh-CN')
  // 第21阶段 Round 1: 已含完整 appearance（theme/backgroundImagePath 投影一致），
  // 使挂载期迁移为 no-op，不消耗状态机测试的挂起 mock
  vi.spyOn(saveManager, 'loadSettingsResult').mockResolvedValue({ ok: true, source: 'stored', settings: {
    recommendations: { enabled: true },
    defaultTheme: 'auto',
    theme: 'auto',
    backgroundImagePath: '',
    appearance: {
      themeId: 'auto', accent: '', density: 'comfortable', fontScale: 1,
      radius: 'medium', shadow: 'normal',
      background: { source: 'none', path: '', enabled: true, fit: 'cover', fixed: true, blur: 0, overlayOpacity: 0.45 },
    },
  } })
  vi.spyOn(saveManager, 'saveSettingsDiff').mockResolvedValue(true)
  vi.spyOn(saveManager, 'saveSettingsPatch').mockResolvedValue(true)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  ;(window as any).electronAPI = {
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { defaultTheme: 'auto' } }),
    sqliteGetUser: vi.fn().mockResolvedValue({ ok: true, user: { name: '' } }),
    getAppVersion: vi.fn().mockResolvedValue('0.0.0'),
    ensureDirectory: vi.fn().mockResolvedValue({ success: true }),
    readJsonFile: vi.fn().mockResolvedValue({ success: false }),
    writeJsonFile: vi.fn().mockResolvedValue({ success: true }),
    listFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
    setAutoLaunch: vi.fn().mockResolvedValue({ success: true }),
    getAutoLaunchStatus: vi.fn().mockResolvedValue({ enabled: false }),
    getMinimizeToTrayStatus: vi.fn().mockResolvedValue({ enabled: false }),
    setMinimizeToTray: vi.fn().mockResolvedValue({ success: true }),
    setDisguiseMode: vi.fn().mockResolvedValue({ success: true }),
    getDisguiseModeStatus: vi.fn().mockResolvedValue({ enabled: false }),
    setSafetyKey: vi.fn().mockResolvedValue({ success: true }),
    getSafetyKeyStatus: vi.fn().mockResolvedValue({ enabled: false }),
    getShowWindowShortcutStatus: vi.fn().mockResolvedValue({ enabled: false }),
    setShowWindowShortcut: vi.fn().mockResolvedValue({ success: true }),
    getScreenshotKeyStatus: vi.fn().mockResolvedValue({ enabled: false }),
    setScreenshotKey: vi.fn().mockResolvedValue({ success: true }),
    getScreenshotSettings: vi.fn().mockResolvedValue({ success: true, settings: {} }),
    setScreenshotSettings: vi.fn().mockResolvedValue({ success: true }),
    selectDirectory: vi.fn().mockResolvedValue({ success: false }),
    selectFile: vi.fn().mockResolvedValue({ success: false }),
    openFolder: vi.fn().mockResolvedValue({ success: false }),
    openExternal: vi.fn().mockResolvedValue({}),
    copyDirectory: vi.fn().mockResolvedValue({ success: false }),
    setLanguage: vi.fn(),
    getLanguage: vi.fn().mockReturnValue('zh-CN'),
    isMaximized: vi.fn().mockResolvedValue(false),
    getDisplays: vi.fn().mockResolvedValue([]),
    onDisplayChange: vi.fn(),
    removeDisplayChangeListener: vi.fn(),
    platform: 'win32',
  }
  saveManager.__resetSettingsSaveStateForTest()
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  saveManager.__resetSettingsSaveStateForTest()
  setLanguage(originalLanguage)
})

async function mountSettings() {
  const SettingsView = (await import('../../pages/SettingsView.vue')).default
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
  })
  await router.push({ name: 'home' })
  await router.isReady()
  const w = mount(SettingsView, { global: { plugins: [router, i18n as any] } })
  await flushPromises()
  return { w, router }
}

describe('toggle 持久化与回滚', () => {
  it('toggle off → committed 更新为 false', async () => {
    const { w } = await mountSettings()
    const vm = w.vm as any
    await vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    expect(vm.recCommittedEnabled).toBe(false)
    w.unmount()
  })

  it('toggle 失败 → UI 回滚到 committed', async () => {
    ;vi.mocked(saveManager.saveSettingsPatch).mockResolvedValueOnce(false)
    const { w } = await mountSettings()
    const vm = w.vm as any
    vm.recCommittedEnabled = true
    await vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    expect(vm.settings.recommendations.enabled).toBe(true)
    w.unmount()
  })
})

describe('广播', () => {
  it('finalize 后广播 recommendations-toggled', async () => {
    const events: boolean[] = []
    const unsubscribe = onRendererEvent('recommendations-toggled', ({ enabled }) => events.push(enabled))
    const { w } = await mountSettings()
    const vm = w.vm as any
    vm.recCommittedEnabled = false
    vm.recLastBroadcastEnabled = true
    vm.recToggleGeneration = 99; vm.recTogglePendingCount = 0; vm.recDeferredDirty = false
    await vm.finalizeRecommendationsToggle(99)
    await flushPromises()
    expect(events).toContain(false)
    unsubscribe()
    w.unmount()
  })
})

describe('sequence/generation 竞态', () => {
  it('两次快速 toggle → 最后成功值生效', async () => {
    let ra: (v: boolean) => void = () => {}; let rb: (v: boolean) => void = () => {}
    ;vi.mocked(saveManager.saveSettingsPatch)
      .mockImplementationOnce(() => new Promise<boolean>(r => { ra = r }))
      .mockImplementationOnce(() => new Promise<boolean>(r => { rb = r }))
    const { w } = await mountSettings()
    const vm = w.vm as any
    const p1 = vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    const p2 = vm.handleRecommendationsToggleRequest(true)
    await flushPromises()
    ra(true); await flushPromises()
    rb(true); await Promise.all([p1, p2]); await flushPromises()
    expect(vm.recCommittedEnabled).toBe(true)
    w.unmount()
  })
})

describe('deferred revision', () => {
  it('同 revision 最多两次尝试', async () => {
    ;vi.mocked(saveManager.saveSettingsDiff).mockResolvedValue(false)
    const { w } = await mountSettings()
    const vm = w.vm as any
    vm.settings.customAppTitle = 'deferred fixture'
    await vm.$nextTick()
    vm.recDeferredDirty = true; vm.recDeferredRevision = 1
    vm.recDeferredAttempts = 0; vm.recToggleGeneration = 5
    vm.recTogglePendingCount = 0; vm.recCommittedEnabled = true
    await vm.finalizeRecommendationsToggle(5)
    await flushPromises()
    expect(vm.recDeferredAttempts).toBe(2)
    expect(vm.recDeferredDirty).toBe(true)
    w.unmount()
  })

  it('旧 revision finalize 晚到不清理新 dirty（deferred Promise）', async () => {
    let oldResolve: (v: boolean) => void = () => {}
    ;vi.mocked(saveManager.saveSettingsDiff)
      .mockImplementationOnce(() => new Promise<boolean>(r => { oldResolve = r }))
    const { w } = await mountSettings()
    const vm = w.vm as any
    vm.settings.customAppTitle = 'deferred fixture'
    await vm.$nextTick()
    vm.recDeferredDirty = true; vm.recDeferredRevision = 1
    vm.recDeferredAttempts = 0; vm.recToggleGeneration = 5
    vm.recTogglePendingCount = 0; vm.recCommittedEnabled = true
    // 启动 finalize → saveSettings 挂起
    const fp = vm.finalizeRecommendationsToggle(5)
    await flushPromises()
    // 模拟新 revision 到达
    vm.recDeferredRevision = 2
    // 旧请求完成
    oldResolve(true)
    await fp
    await flushPromises()
    // 新 revision=2 不应被旧 finalize 清理
    expect(vm.recDeferredRevision).toBe(2)
    expect(vm.recDeferredDirty).toBe(true) // 旧结果不能清理新 dirty
    w.unmount()
  })

  it('同一 revision 耗尽只通知一次', async () => {
    ;vi.mocked(saveManager.saveSettingsDiff).mockResolvedValue(false)
    const { w } = await mountSettings()
    const vm = w.vm as any
    vm.settings.customAppTitle = 'deferred fixture'
    await vm.$nextTick()
    vm.recDeferredDirty = true; vm.recDeferredRevision = 3
    vm.recDeferredAttempts = 0; vm.recToggleGeneration = 7
    vm.recTogglePendingCount = 0; vm.recCommittedEnabled = true
    vm.recDeferredExhaustedNotifiedRevision = null
    await vm.finalizeRecommendationsToggle(7)
    await flushPromises()
    expect(vm.recDeferredExhaustedNotifiedRevision).toBe(3)
    await vm.finalizeRecommendationsToggle(7)
    expect(vm.recDeferredExhaustedNotifiedRevision).toBe(3)
    w.unmount()
  })
})

describe('toggle-only + 普通字段同 tick', () => {
  it('toggle-only 不产生 deferred dirty', async () => {
    const { w } = await mountSettings()
    const vm = w.vm as any
    await vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    expect(vm.recTogglePendingCount).toBe(0)
    // toggle-only（只有 recChanged，没有 otherChanged）不进入 deferred
    expect(vm.recDeferredDirty).toBe(false)
    w.unmount()
  })

  it('toggle+普通字段同 tick → 生产 deep watcher 分支③ 设置 deferred dirty', async () => {
    let resolveSave: (v: boolean) => void = () => {}
    ;vi.mocked(saveManager.saveSettingsPatch).mockImplementationOnce(() => new Promise<boolean>(r => { resolveSave = r }))
    const { w } = await mountSettings()
    const vm = w.vm as any
    // mounted 已完成：isInitializing=false, recLastObservedSettingsSnapshot 已设置
    // 记录当前值以验证增量
    const oldRevision = vm.recDeferredRevision
    expect(vm.recDeferredDirty).toBe(false) // 初始清洁
    // 启动 toggle → saveSettings 挂起，pendingCount=1
    const p = vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    expect(vm.recTogglePendingCount).toBe(1)
    // 通过赋值新对象触发 deep watcher（Vue 对 reactive 嵌套属性检测需要对象引用变化）
    const newSettings = JSON.parse(JSON.stringify(vm.settings))
    newSettings.theme = newSettings.theme === 'auto' ? 'light' : 'auto'
    vm.settings = newSettings
    await vm.$nextTick()
    await flushPromises()
    // 生产 watcher branch ③: pendingCount>0 + otherChanged → deferred dirty
    expect(vm.recDeferredDirty).toBe(true)
    expect(vm.recDeferredRevision).toBe(oldRevision + 1)
    expect(vm.recDeferredAttempts).toBe(0)
    resolveSave(true)
    await p
    w.unmount()
  })
})

describe('初始化零副作用', () => {
  it('mounted 不调用 saveSettings、不广播', async () => {
    const fullSave = vi.spyOn(saveManager, 'saveSettings')
    const diffSave = vi.mocked(saveManager.saveSettingsDiff)
    const patchSave = vi.mocked(saveManager.saveSettingsPatch)
    const events: boolean[] = []
    const unsubscribe = onRendererEvent('recommendations-toggled', ({ enabled }) => events.push(enabled))
    const { w } = await mountSettings()
    expect(fullSave).not.toHaveBeenCalled()
    expect(diffSave).not.toHaveBeenCalled()
    expect(patchSave).not.toHaveBeenCalled()
    expect(events).toHaveLength(0)
    unsubscribe()
    w.unmount()
  })
})
