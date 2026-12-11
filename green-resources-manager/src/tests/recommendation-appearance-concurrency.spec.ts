/**
 * 推荐开关状态机 × appearance 并发（设计报告 §12.2 recommendation-appearance-concurrency.spec.ts，v3）
 *
 * 使用生产 SettingsView 的 deep watcher 与 deferred Promise 验证真实状态机：
 * ① toggle 成功期间修改 appearance → 进入 deferred（recDeferredDirty=true，无普通保存）
 *    → finalize 持久化值同时含最新 appearance 与最终 committed recommendation；
 * ② toggle 失败/回滚期间修改 appearance → appearance 留在 deferred 快照、不被回滚覆盖；
 * ③ 连续两个 toggle 与 appearance 交错 → 最终值 = 最后一次 committed 推荐 + 最新 appearance；
 * ④ deferred 保存失败 → 有界重试（≤2）→ 成功或单次通知；
 * ⑤ 最终快照不丢其他 settings 字段；
 * ⑥ revision/generation 不匹配的旧结果不清理新状态。
 *
 * 隔离：mock saveManager（含 setDataDirectory/initialize）、electronAPI。
 * 无 SaveData 访问。全部纯内存。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import saveManager from '../utils/SaveManager'
import { applyAppearancePath, updateAppearanceBackground } from '../models/appearance'

const originalLanguage = getCurrentLanguage()

beforeEach(async () => {
  setLanguage('zh-CN')
  vi.spyOn(saveManager, 'loadSettingsResult').mockResolvedValue({
    ok: true,
    source: 'stored',
    settings: { recommendations: { enabled: true }, theme: 'auto' },
  })
  vi.spyOn(saveManager, 'saveSettingsDiff').mockResolvedValue(true)
  vi.spyOn(saveManager, 'saveSettingsPatch').mockResolvedValue(true)
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  ;(window as any).electronAPI = {
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { theme: 'auto' } }),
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
  const SettingsView = (await import('../pages/SettingsView.vue')).default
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

/** 通过受控 setter 修改 appearance 并重赋值 settings 触发生产 deep watcher */
function changeAppearance(vm: any, mutate: (settings: any) => any) {
  const base = JSON.parse(JSON.stringify(vm.settings))
  const next = mutate(base)
  vm.settings = next
}

describe('① toggle 成功期间修改 appearance', () => {
  it('pending 中修改 appearance → 进入 deferred、无普通保存；finalize 持久化最新 appearance + committed 推荐', async () => {
    let resolveToggleSave: (v: boolean) => void = () => {}
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)

    const { w } = await mountSettings()
    const vm = w.vm as any
    const oldRevision = vm.recDeferredRevision
    // 挂载期迁移保存已消费；挂起 mock 在此之后设置
    saveSpy.mockClear()
    const patchSpy = vi.mocked(saveManager.saveSettingsPatch)
    patchSpy.mockImplementationOnce(() => new Promise<boolean>(r => { resolveToggleSave = r }))

    // 推荐开关请求进入 pending（saveSettings 挂起）
    const togglePromise = vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    expect(vm.recTogglePendingCount).toBe(1)

    // 推荐请求 pending 中修改 appearance（受控 setter）
    changeAppearance(vm, s => applyAppearancePath(s, 'appearance.density', 'compact').settings)
    await vm.$nextTick()
    await flushPromises()

    // 生产 deep watcher 分支③：pendingCount>0 + otherChanged → deferred dirty，不立即普通保存
    expect(vm.recDeferredDirty).toBe(true)
    expect(vm.recDeferredRevision).toBe(oldRevision + 1)
    expect(vm.settings.appearance.density).toBe('compact')
    // 挂起期间没有发生第二次普通保存（只有 toggle 自身的那一次调用）
    expect(patchSpy).toHaveBeenCalledExactlyOnceWith({ recommendations: { enabled: false } })
    expect(saveSpy).not.toHaveBeenCalled()

    // pending 结束 → finalize
    resolveToggleSave(true)
    await togglePromise
    await flushPromises()

    // 持久化值 = 最新 appearance + 最终 committed 推荐
    const lastCall = saveSpy.mock.calls[saveSpy.mock.calls.length - 1][0] as any
    expect(lastCall.appearance.density).toBe('compact')
    expect(lastCall.appearance.themeId).toBe('auto')
    expect(lastCall.recommendations.enabled).toBe(false)
    expect(vm.recCommittedEnabled).toBe(false)
    expect(vm.recDeferredDirty).toBe(false)
    w.unmount()
  })
})

describe('② toggle 失败/回滚期间修改 appearance', () => {
  it('toggle 保存失败回滚 → appearance 仍在 deferred 快照中、不被回滚覆盖', async () => {
    let resolveToggleSave: (v: boolean) => void = () => {}
    let resolveDeferredSave: (v: boolean) => void = () => {}
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)

    const { w } = await mountSettings()
    const vm = w.vm as any
    vm.recCommittedEnabled = true
    // 挂载期迁移保存已消费；挂起 mock 在此之后设置
    saveSpy.mockClear()
    vi.mocked(saveManager.saveSettingsPatch)
      .mockImplementationOnce(() => new Promise<boolean>(r => { resolveToggleSave = r }))
    saveSpy.mockImplementationOnce(() => new Promise<boolean>(r => { resolveDeferredSave = r }))

    const togglePromise = vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    expect(vm.recTogglePendingCount).toBe(1)

    // pending 中修改 appearance
    changeAppearance(vm, s => updateAppearanceBackground(s, { source: 'user', path: 'D:\\Pictures\\bg.png' }).settings)
    await vm.$nextTick()
    await flushPromises()
    expect(vm.recDeferredDirty).toBe(true)

    // toggle 失败 → 回滚 recommendations（guard 回滚不触碰 appearance）
    resolveToggleSave(false)
    await togglePromise
    await flushPromises()

    expect(vm.settings.recommendations.enabled).toBe(true) // 回滚到 committed
    expect(vm.recCommittedEnabled).toBe(true)
    // appearance 不被回滚覆盖：仍保留最新值；deferred 保存挂起中，dirty 尚未清理
    expect(vm.settings.appearance.background.path).toBe('D:\\Pictures\\bg.png')
    expect(vm.recDeferredDirty).toBe(true)

    // deferred 保存完成 → 持久化含 appearance 最新值 + committed 推荐
    resolveDeferredSave(true)
    await flushPromises()
    expect(vm.recDeferredDirty).toBe(false)
    const lastCall = saveSpy.mock.calls[saveSpy.mock.calls.length - 1][0] as any
    expect(lastCall.appearance.background.path).toBe('D:\\Pictures\\bg.png')
    expect(lastCall.recommendations.enabled).toBe(true)
    w.unmount()
  })
})

describe('③ 连续两个 toggle 与 appearance 交错', () => {
  it('最终值 = 最后一次 committed 推荐 + 最新 appearance', async () => {
    let resolveFirst: (v: boolean) => void = () => {}
    let resolveSecond: (v: boolean) => void = () => {}
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)

    const { w } = await mountSettings()
    const vm = w.vm as any
    saveSpy.mockClear()
    vi.mocked(saveManager.saveSettingsPatch)
      .mockImplementationOnce(() => new Promise<boolean>(r => { resolveFirst = r }))
      .mockImplementationOnce(() => new Promise<boolean>(r => { resolveSecond = r }))

    const p1 = vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    const p2 = vm.handleRecommendationsToggleRequest(true)
    await flushPromises()

    // 两次请求 pending 中修改 appearance（两次）
    changeAppearance(vm, s => applyAppearancePath(s, 'appearance.density', 'compact').settings)
    await vm.$nextTick()
    await flushPromises()
    changeAppearance(vm, s => applyAppearancePath(s, 'appearance.radius', 'large').settings)
    await vm.$nextTick()
    await flushPromises()

    // 两个请求相继完成：最后一次 committed = true
    resolveFirst(true)
    await p1
    await flushPromises()
    resolveSecond(true)
    await Promise.all([p2])
    await flushPromises()

    expect(vm.recCommittedEnabled).toBe(true)
    const lastCall = saveSpy.mock.calls[saveSpy.mock.calls.length - 1][0] as any
    // 最终 = 最后一次 committed 推荐 + 最新 appearance（两次修改都保留）
    expect(lastCall.recommendations.enabled).toBe(true)
    expect(lastCall.appearance.density).toBe('compact')
    expect(lastCall.appearance.radius).toBe('large')
    w.unmount()
  })
})

describe('④ deferred 保存失败有界重试', () => {
  it('首次 deferred 保存失败 → 重试（≤2 次）→ 成功', async () => {
    let resolveToggleSave: (v: boolean) => void = () => {}
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)

    const { w } = await mountSettings()
    const vm = w.vm as any
    saveSpy.mockClear()
    // toggle 自身保存挂起（1 次），deferred 第 1 次失败、第 2 次成功（有界重试上限 2）
    const patchSpy = vi.mocked(saveManager.saveSettingsPatch)
    patchSpy.mockImplementationOnce(() => new Promise<boolean>(r => { resolveToggleSave = r }))
    saveSpy.mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)

    const togglePromise = vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    expect(vm.recTogglePendingCount).toBe(1)

    // pending 中修改 appearance → 进入 deferred
    changeAppearance(vm, s => applyAppearancePath(s, 'appearance.density', 'compact').settings)
    await vm.$nextTick()
    await flushPromises()
    expect(vm.recDeferredDirty).toBe(true)

    // pending 结束 → finalize：deferred 第 1 次失败 → 重试第 2 次成功
    resolveToggleSave(true)
    await togglePromise
    await flushPromises()

    expect(vm.recDeferredDirty).toBe(false)
    expect(vm.recDeferredAttempts).toBe(0)
    expect(patchSpy).toHaveBeenCalledExactlyOnceWith({ recommendations: { enabled: false } })
    expect(saveSpy).toHaveBeenCalledTimes(2)
    w.unmount()
  })

  it('deferred 全部失败 → 有界重试（≤2）且只通知一次', async () => {
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    // deferred 保存全部失败（本用例不触发 toggle 自身保存）
    saveSpy.mockRejectedValue(new Error('deferred save failed'))

    const { w } = await mountSettings()
    const vm = w.vm as any
    changeAppearance(vm, s => applyAppearancePath(s, 'appearance.density', 'compact').settings)
    await vm.$nextTick()
    // 手动构造 deferred 状态（对应 pending 中修改 appearance 后的状态）
    vm.recDeferredDirty = true
    vm.recDeferredRevision = 5
    vm.recDeferredAttempts = 0
    vm.recDeferredExhaustedNotifiedRevision = null
    vm.recToggleGeneration = 9
    vm.recTogglePendingCount = 0
    vm.recCommittedEnabled = true

    await vm.finalizeRecommendationsToggle(9)
    await flushPromises()

    // 有界重试：最多 2 次
    expect(vm.recDeferredAttempts).toBe(2)
    expect(vm.recDeferredDirty).toBe(true)
    // 单次通知（notified revision 已记录，不重复）
    expect(vm.recDeferredExhaustedNotifiedRevision).toBe(5)
    await vm.finalizeRecommendationsToggle(9)
    await flushPromises()
    expect(vm.recDeferredExhaustedNotifiedRevision).toBe(5)
    w.unmount()
  })
})

describe('⑤ 不丢其他 settings 字段', () => {
  it('最终持久化快照包含全部非 appearance、非 recommendations 字段', async () => {
    const { w } = await mountSettings()
    const vm = w.vm as any

    // 填充代表性字段
    vm.settings.customAppTitle = '我的资源库'
    vm.settings.autoStart = true
    vm.settings.image.listPageSize = 50
    vm.settings.novelFontSize = 18
    await vm.$nextTick()

    // pending toggle + appearance 修改 → deferred → finalize
    let resolveSave: (v: boolean) => void = () => {}
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    vi.mocked(saveManager.saveSettingsPatch)
      .mockImplementationOnce(() => new Promise<boolean>(r => { resolveSave = r }))
    const togglePromise = vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    changeAppearance(vm, s => applyAppearancePath(s, 'appearance.fontScale', 1.125).settings)
    await vm.$nextTick()
    await flushPromises()
    resolveSave(true)
    await togglePromise
    await flushPromises()

    const lastCall = saveSpy.mock.calls[saveSpy.mock.calls.length - 1][0] as any
    expect(lastCall.appearance.fontScale).toBe(1.125)
    expect(lastCall.recommendations.enabled).toBe(false)
    expect(lastCall.customAppTitle).toBe('我的资源库')
    expect(lastCall.autoStart).toBe(true)
    expect(lastCall.image.listPageSize).toBe(50)
    expect(lastCall.novel?.listPageSize).toBe(20)
    w.unmount()
  })
})

describe('⑥ 旧异步结果不得覆盖新状态', () => {
  it('旧 finalize 晚到（revision 不匹配）不清理新 dirty、不覆盖新 appearance', async () => {
    let oldResolve: (v: boolean) => void = () => {}
    let resolveNewToggle: (v: boolean) => void = () => {}
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)

    const { w } = await mountSettings()
    const vm = w.vm as any
    saveSpy.mockClear()
    saveSpy.mockImplementationOnce(() => new Promise<boolean>(r => { oldResolve = r }))
    vi.mocked(saveManager.saveSettingsPatch)
      .mockImplementationOnce(() => new Promise<boolean>(r => { resolveNewToggle = r }))

    changeAppearance(vm, s => applyAppearancePath(s, 'appearance.density', 'compact').settings)
    await vm.$nextTick()

    vm.recDeferredDirty = true
    vm.recDeferredRevision = 1
    vm.recDeferredAttempts = 0
    vm.recToggleGeneration = 5
    vm.recTogglePendingCount = 0
    vm.recCommittedEnabled = true

    // 旧 finalize 启动 → deferred 保存挂起
    const oldFinalize = vm.finalizeRecommendationsToggle(5)
    await flushPromises()

    // 期间：新 toggle 开始（pendingCount=1），并修改 appearance → watcher 分支③ revision 递增
    const newToggle = vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    expect(vm.recTogglePendingCount).toBe(1)

    changeAppearance(vm, s => applyAppearancePath(s, 'appearance.shadow', 'soft').settings)
    await vm.$nextTick()
    await flushPromises()
    expect(vm.recDeferredRevision).toBe(2)
    expect(vm.recDeferredDirty).toBe(true)
    expect(vm.settings.appearance.shadow).toBe('soft')

    // 旧请求完成 → revision 不匹配，不得清理新 dirty
    oldResolve(true)
    await oldFinalize
    await flushPromises()
    expect(vm.recDeferredRevision).toBe(2)
    expect(vm.recDeferredDirty).toBe(true)
    expect(vm.settings.appearance.shadow).toBe('soft')

    // 新 toggle 完成 → finalize 以最新 appearance 落盘
    resolveNewToggle(true)
    await newToggle
    await flushPromises()
    const lastCall = saveSpy.mock.calls[saveSpy.mock.calls.length - 1][0] as any
    expect(lastCall.appearance.shadow).toBe('soft')
    expect(vm.recDeferredDirty).toBe(false)
    w.unmount()
  })
})
