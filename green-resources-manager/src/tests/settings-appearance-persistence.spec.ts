/**
 * SettingsView 外观持久化与重置（第 21 阶段 Round 1 修复版，组件级）
 *
 * 覆盖：
 * 1. 加载旧 settings（无 appearance）→ 生成完整规范 appearance 并落盘一次；
 * 2. 修改 theme → 双写（settings.theme 与 appearance.themeId）；
 * 3. 修改 appearance（受控 setter）→ 真实保存快照包含 appearance；
 * 4. recommendation pending 时 appearance 进入 deferred；
 * 5. 重启重新加载得到相同值；
 * 6. 非法更新不修改内存 settings、不触发保存；
 * 7. 真实 resetSettings：appearance=DEFAULT_APPEARANCE、theme='auto'、
 *    backgroundImagePath=''、appearanceManager 立即应用默认外观、保存后含完整 appearance、
 *    其他既有默认值不丢失。
 *
 * 隔离：mock saveManager + electronAPI；纯内存。禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import saveManager from '../utils/SaveManager'
import { applyAppearancePath, DEFAULT_APPEARANCE } from '../models/appearance'
import appearanceManager from '../composables/useAppearance'

const originalLanguage = getCurrentLanguage()

/** 内存设置存储：模拟 SaveData 往返（纯内存） */
class MemorySettingsStore {
  data: Record<string, any> = {}

  load(): Record<string, any> {
    return JSON.parse(JSON.stringify(this.data))
  }

  save(settings: Record<string, any>): boolean {
    this.data = JSON.parse(JSON.stringify(settings))
    return true
  }
}

let store: MemorySettingsStore

function applyMemorySettingsPatch(
  operations: Array<{ op: 'set' | 'delete'; path: string[]; value?: unknown }>,
  initialSettings?: Record<string, any>,
) {
  let next = store.load()
  if (Object.keys(next).length === 0 && initialSettings) next = JSON.parse(JSON.stringify(initialSettings))
  for (const operation of operations) {
    let target = next
    for (const key of operation.path.slice(0, -1)) {
      if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {}
      target = target[key]
    }
    const key = operation.path[operation.path.length - 1]
    if (operation.op === 'delete') delete target[key]
    else target[key] = JSON.parse(JSON.stringify(operation.value))
  }
  store.save(next)
  return { ok: true, settings: store.load(), appearanceChanged: operations.some(operation => operation.path[0] === 'appearance' || operation.path[0] === 'theme' || operation.path[0] === 'backgroundImagePath') }
}

beforeEach(async () => {
  setLanguage('zh-CN')
  store = new MemorySettingsStore()
  // 旧存档：无 appearance，含 theme + backgroundImagePath
  store.save({
    theme: 'dark',
    backgroundImagePath: 'D:\\Pictures\\wallpaper.png',
    autoStart: true,
    customAppTitle: '旧标题',
    minimizeToTray: false,
    novelFontSize: 18,
    image: { listPageSize: 30 },
    recommendations: { enabled: true },
  })

  vi.spyOn(saveManager, 'saveSettings')
  vi.spyOn(saveManager, 'saveSettingsDiff')
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  ;(window as any).electronAPI = {
    sqliteSaveSettings: vi.fn(async (settings: Record<string, any>) => {
      store.save(settings)
      return { ok: true }
    }),
    sqlitePatchSettings: vi.fn(async (operations: Array<{ op: 'set' | 'delete'; path: string[]; value?: unknown }>, initialSettings?: Record<string, any>) => applyMemorySettingsPatch(operations, initialSettings)),
    sqliteGetSettings: vi.fn(async () => ({ ok: true, settings: store.load() })),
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
  appearanceManager.__resetForTest()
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
  return w
}

describe('① 加载旧 settings 后生成 appearance', () => {
  it('settings.appearance 为完整规范对象，且迁移落盘一次', async () => {
    const patchSpy = vi.mocked((window as any).electronAPI.sqlitePatchSettings)
    const w = await mountSettings()
    const vm = w.vm as any

    expect(vm.settings.appearance).toBeDefined()
    expect(vm.settings.appearance.themeId).toBe('dark')
    expect(vm.settings.appearance.background).toMatchObject({
      source: 'user',
      path: 'D:\\Pictures\\wallpaper.png',
      enabled: true,
      fit: 'cover',
    })
    // 完整规范对象：全部字段存在
    expect(vm.settings.appearance.density).toBe('comfortable')
    expect(vm.settings.appearance.fontScale).toBe(1)
    expect(vm.settings.appearance.radius).toBe('medium')
    expect(vm.settings.appearance.shadow).toBe('normal')
    // 迁移落盘一次（经 SaveManager 队列；不覆盖其他字段）
    expect(patchSpy).toHaveBeenCalledTimes(1)
    const savedSettings = store.load()
    expect(savedSettings.appearance.themeId).toBe('dark')
    expect(savedSettings.customAppTitle).toBe('旧标题') // 其他字段保留
    expect(savedSettings.autoStart).toBe(true)
    // 旧字段投影一致
    expect(vm.settings.theme).toBe('dark')
    expect(vm.settings.backgroundImagePath).toBe('D:\\Pictures\\wallpaper.png')
    w.unmount()
  })

  it('重启重新加载得到相同值', async () => {
    const w1 = await mountSettings()
    const vm1 = w1.vm as any
    // 首次加载完成迁移落盘 → 存储已含 appearance
    expect(store.data.appearance).toBeDefined()

    // 修改值后保存
    const r = applyAppearancePath(vm1.settings, 'appearance.radius', 'large')
    vm1.settings = r.settings
    await vm1.autoSave()
    w1.unmount()

    // 模拟重启：全新实例从同一存储加载
    const w2 = await mountSettings()
    const vm2 = w2.vm as any
    expect(vm2.settings.appearance.radius).toBe('large')
    expect(vm2.settings.appearance.themeId).toBe('dark')
    expect(vm2.settings.appearance.background.source).toBe('user')
    w2.unmount()
  })
})

describe('② 修改 theme 双写', () => {
  it('handleSettingUpdate({key: theme}) → settings.theme 与 appearance.themeId 同步', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    vm.handleSettingUpdate({ key: 'theme', value: 'ocean' })
    await vm.$nextTick()
    expect(vm.settings.theme).toBe('ocean')
    expect(vm.settings.appearance.themeId).toBe('ocean')
    // 保存快照包含 appearance
    await vm.autoSave()
    expect(store.data.appearance.themeId).toBe('ocean')
    expect(store.data.theme).toBe('ocean')
    w.unmount()
  })

  it('未验证 theme 值 → 拒绝：不写入、不触发保存', async () => {
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    const w = await mountSettings()
    const vm = w.vm as any
    const before = JSON.parse(JSON.stringify(vm.settings))
    saveSpy.mockClear()

    vm.handleSettingUpdate({ key: 'theme', value: 'unverified-pack' })
    await vm.$nextTick()
    expect(vm.settings.theme).toBe('dark') // 未变
    expect(vm.settings.appearance.themeId).toBe('dark') // 未变
    expect(saveSpy).not.toHaveBeenCalled()
    expect(JSON.stringify(vm.settings)).toBe(JSON.stringify(before))
    w.unmount()
  })
})

describe('③ 修改 appearance 后真实保存快照包含 appearance', () => {
  it('updateAppearancePath → autoSave 快照含 appearance', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    const result = vm.updateAppearancePath('appearance.fontScale', 1.25)
    expect(result.ok).toBe(true)
    expect(vm.settings.appearance.fontScale).toBe(1.25)
    await vm.autoSave()
    expect(store.data.appearance.fontScale).toBe(1.25)
    expect(store.data.appearance.themeId).toBe('dark')
    w.unmount()
  })

  it('updateAppearanceBackground → autoSave 快照含背景整对象', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    const result = vm.updateAppearanceBackground({ source: 'none' })
    expect(result.ok).toBe(true)
    expect(vm.settings.appearance.background.source).toBe('none')
    expect(vm.settings.appearance.background.path).toBe('')
    expect(vm.settings.backgroundImagePath).toBe('')
    await vm.autoSave()
    expect(store.data.appearance.background.source).toBe('none')
    expect(store.data.backgroundImagePath).toBe('')
    w.unmount()
  })

  it('非法 appearance 路径 → 拒绝：不修改内存、不触发保存', async () => {
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    const w = await mountSettings()
    const vm = w.vm as any
    saveSpy.mockClear()
    const before = JSON.parse(JSON.stringify(vm.settings))

    const r1 = vm.updateAppearancePath('appearance.foo', 'x')
    expect(r1.ok).toBe(false)
    const r2 = vm.updateAppearancePath('appearance.__proto__.x', 'x')
    expect(r2.ok).toBe(false)
    const r3 = vm.updateAppearanceBackground({ path: 'D:\\x.png' } as any)
    expect(r3.ok).toBe(false) // 缺少 source

    expect(JSON.stringify(vm.settings)).toBe(JSON.stringify(before))
    expect(saveSpy).not.toHaveBeenCalled()
    w.unmount()
  })
})

describe('④ recommendation pending 时 appearance 进入 deferred', () => {
  it('pending 中改 appearance → deferred dirty；finalize 持久化含 appearance + committed', async () => {
    let resolveToggleSave: (v: boolean) => void = () => {}

    const w = await mountSettings()
    const vm = w.vm as any
    const oldRevision = vm.recDeferredRevision
    // 注意：挂载期已发生迁移保存；挂起 mock 必须在此之后设置
    const patchSpy = vi.mocked((window as any).electronAPI.sqlitePatchSettings)
    patchSpy.mockClear()
    patchSpy.mockImplementationOnce((operations: any, initialSettings: any) => new Promise<any>(resolve => {
      resolveToggleSave = value => resolve(value
        ? applyMemorySettingsPatch(operations, initialSettings)
        : { ok: false })
    }))

    const togglePromise = vm.handleRecommendationsToggleRequest(false)
    await flushPromises()
    expect(vm.recTogglePendingCount).toBe(1)

    // pending 中通过受控 setter 修改 appearance
    const r = applyAppearancePath(JSON.parse(JSON.stringify(vm.settings)), 'appearance.density', 'compact')
    vm.settings = r.settings
    await vm.$nextTick()
    await flushPromises()

    expect(vm.recDeferredDirty).toBe(true)
    expect(vm.recDeferredRevision).toBe(oldRevision + 1)

    resolveToggleSave(true)
    await togglePromise
    await flushPromises()

    // 落盘值 = 最新 appearance + 最终 committed 推荐 + 其他字段
    expect(store.data.appearance.density).toBe('compact')
    expect(store.data.recommendations.enabled).toBe(false)
    expect(store.data.customAppTitle).toBe('旧标题')
    w.unmount()
  })
})

describe('⑦ 真实 resetSettings', () => {
  it('reset 后：appearance=DEFAULT、theme=auto、背景清空、立即应用、其他默认值不丢失', async () => {
    const { default: confirmService } = await import('../utils/ConfirmService')
    vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    const saveSpy = vi.mocked(saveManager.saveSettings)

    const w = await mountSettings()
    const vm = w.vm as any
    // 先制造非默认状态
    vm.settings.autoStart = true
    vm.settings.customAppTitle = '自定义'
    vm.settings.minimizeToTray = false
    await vm.$nextTick()

    await vm.resetSettings()
    await flushPromises()

    // appearance = DEFAULT_APPEARANCE（完整）
    expect(vm.settings.appearance).toEqual(JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)))
    // 旧字段确定兼容默认值
    expect(vm.settings.theme).toBe('auto')
    expect(vm.settings.backgroundImagePath).toBe('')
    // appearanceManager 立即应用默认外观
    expect(appearanceManager.getAppearance()?.themeId).toBe('auto')
    // Round 5B-Fix 2：auto → data-theme="a"（A 包），明暗自独立 data-color-scheme
    const dataTheme = document.documentElement.getAttribute('data-theme')
    expect(dataTheme).toBe('a')
    expect(['light', 'dark']).toContain(document.documentElement.getAttribute('data-color-scheme'))
    // 保存后的 settings 含完整 appearance（取最后一次保存：reset 的 autoSave）
    const saved = saveSpy.mock.calls[saveSpy.mock.calls.length - 1][0] as any
    expect(saved.appearance).toEqual(JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)))
    expect(saved.theme).toBe('auto')
    expect(saved.backgroundImagePath).toBe('')
    // 其他既有 reset 默认值不丢失
    expect(vm.settings.safetyKeyShortcut).toBe('Esc')
    expect(vm.settings.screenshotKey).toBe('Ctrl+F12')
    expect(vm.settings.novelFontSize).toBe(16)
    expect(vm.settings.autoBackupEnabled).toBe(false)
    expect(vm.settings.minimizeToTray).toBe(true)
    w.unmount()
  })

  it('reset 广播空背景（background-image-changed {path:""}）', async () => {
    const { default: confirmService } = await import('../utils/ConfirmService')
    vi.spyOn(confirmService, 'confirm').mockResolvedValue(true)
    const events: Array<{ path: string }> = []
    const handler = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('background-image-changed', handler)

    const w = await mountSettings()
    const vm = w.vm as any
    await vm.resetSettings()
    await flushPromises()

    expect(events.some(e => e.path === '')).toBe(true)
    window.removeEventListener('background-image-changed', handler)
    w.unmount()
  })
})

describe('Personalization background controls use the existing appearance save path', () => {
  async function openPersonalization() {
    const w = await mountSettings()
    await w.get('[data-category="personalization"]').trigger('click')
    return w
  }

  it('theme artwork selected through the real control survives save and reload', async () => {
    store.save({ theme: 'd', appearance: { ...DEFAULT_APPEARANCE, themeId: 'd' } })
    const w = await openPersonalization()
    expect((w.get('[data-testid="background-source-control"] select').element as HTMLSelectElement).value).toBe('none')
    await w.get('[data-testid="background-source-control"] select').setValue('theme')
    const vm = w.vm as any
    expect(vm.settings.appearance.background).toMatchObject({ source: 'theme', path: 'raster/widescreen-integrated-day-v3.png', enabled: true })
    expect(document.documentElement.dataset.backgroundSource).toBe('theme')
    expect(vm.settings.backgroundImagePath).toBe('')
    await vm.autoSave()
    expect(store.data.appearance.background.source).toBe('theme')
    w.unmount()
    const restarted = await openPersonalization()
    expect((restarted.get('[data-testid="background-source-control"] select').element as HTMLSelectElement).value).toBe('theme')
    expect((restarted.vm as any).settings.appearance.themeId).toBe('d')
    restarted.unmount()
  })

  it('explicit none remains none when changing A/B/D themes and after reload', async () => {
    const w = await openPersonalization()
    await w.get('[data-testid="background-source-control"] select').setValue('none')
    const vm = w.vm as any
    for (const theme of ['a', 'b', 'd']) {
      vm.handleSettingUpdate({ key: 'theme', value: theme })
      await w.vm.$nextTick()
      expect(vm.settings.appearance.background.source).toBe('none')
    }
    await vm.autoSave()
    expect(store.data.appearance.background.source).toBe('none')
    w.unmount()
    const restarted = await openPersonalization()
    expect((restarted.vm as any).settings.appearance.background.source).toBe('none')
    restarted.unmount()
  })

  it('successful existing image picker selection updates user source; clear persists none', async () => {
    const w = await openPersonalization()
    const picker = w.findComponent({ name: 'SettingFilePicker' })
    picker.vm.$emit('update:modelValue', '/tmp/chosen-background.png')
    await w.vm.$nextTick()
    const vm = w.vm as any
    expect(vm.settings.appearance.background).toMatchObject({ source: 'user', path: '/tmp/chosen-background.png', enabled: true })
    await vm.autoSave()
    expect(store.data.backgroundImagePath).toBe('/tmp/chosen-background.png')
    expect(store.data.appearance.background.path).toBe('/tmp/chosen-background.png')
    await w.get('.btn-clear-background').trigger('click')
    await vm.autoSave()
    expect(store.data.appearance.background.source).toBe('none')
    expect(store.data.backgroundImagePath).toBe('')
    w.unmount()
  })

  it('cancelled custom image selection leaves the prior source and path untouched', async () => {
    const w = await openPersonalization()
    await w.get('[data-testid="background-source-control"] select').setValue('theme')
    const before = JSON.stringify((w.vm as any).settings.appearance.background)
    const picker = w.findComponent({ name: 'SettingFilePicker' })
    const browse = vi.spyOn(picker.vm as any, 'handleBrowse').mockResolvedValue(undefined)
    await w.get('[data-testid="background-source-control"] select').setValue('user')
    await flushPromises()
    expect(browse).toHaveBeenCalledOnce()
    expect(JSON.stringify((w.vm as any).settings.appearance.background)).toBe(before)
    expect((w.get('[data-testid="background-source-control"] select').element as HTMLSelectElement).value).toBe('theme')
    w.unmount()
  })
})

describe('SettingsView persistence after an initial storage read failure', () => {
  it('keeps edits read-only while storage is busy, then saves the title over the recovered latest settings and exits', async () => {
    const api = (window as any).electronAPI
    const patchSpy = vi.mocked(api.sqlitePatchSettings)
    api.sqliteGetSettings.mockResolvedValue({ ok: false, code: 'DATABASE_BUSY' })

    const w = await mountSettings()
    const vm = w.vm as any
    expect(vm.settingsPersistenceBaseline).toBeNull()
    expect(vm.settingsDraftBaseline).not.toBeNull()

    vm.handleSettingUpdate({ key: 'customAppTitle', value: 'Storage recovered title' })
    expect(await vm.autoSave()).toBe(false)
    expect(patchSpy).not.toHaveBeenCalled()
    expect(store.data.customAppTitle).toBe('旧标题')

    const failedAttempt = 'settings-busy-after-edit'
    expect(await vm.prepareExit(failedAttempt)).toEqual({ ok: false, code: 'EXIT_SAVE_FAILED' })
    expect(patchSpy).not.toHaveBeenCalled()
    expect(await vm.abortExit(failedAttempt)).toEqual({ ok: true })

    applyMemorySettingsPatch([
      { op: 'set', path: ['novel', 'readerSettings', 'fontSize'], value: 27 },
    ])
    api.sqliteGetSettings.mockImplementation(async () => ({ ok: true, settings: store.load() }))

    expect(await vm.autoSave()).toBe(true)
    expect(store.data.customAppTitle).toBe('Storage recovered title')
    expect(store.data.novel.readerSettings.fontSize).toBe(27)
    expect(patchSpy).toHaveBeenCalledOnce()
    expect(patchSpy.mock.calls[0][0]).toEqual([
      { op: 'set', path: ['customAppTitle'], value: 'Storage recovered title' },
    ])
    expect(await vm.prepareExit('settings-recovered-title-exit')).toEqual({ ok: true })
    w.unmount()
  })
})
