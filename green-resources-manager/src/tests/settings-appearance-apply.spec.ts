/**
 * 第 21 阶段 Round 1 修复 — 设置页受控更新立即应用测试
 *
 * 问题：updateAppearancePath / updateAppearanceBackground 只修改 settings，
 * 没有立即调用 AppearanceManager 应用 → density/fontScale/radius/shadow/accent/
 * 背景 需要重启才生效。
 *
 * 修复后契约：
 * 1. 合法受控更新成功后立即应用规范化后的完整 appearance（DOM/data-attribute/CSS 变量）；
 * 2. 背景更新立即更新背景状态并广播**恰好一次** background-image-changed；
 * 3. 持久化继续由既有保存队列负责（不重复保存、不递归 watcher）；
 * 4. 非法更新不修改 settings / DOM / 背景状态 / 不触发保存与事件；
 * 5. 失败保持上一个有效外观（不半应用）；
 * 6. 自定义主题下修改任意字段不把 themeId 重置为 auto；
 * 7. applyAppearance 公共入口统一白名单校验（不可绕过）；
 * 8. dispose → init 后系统主题监听可重新建立。
 *
 * 全部使用纯内存 / mock，禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import saveManager from '../utils/SaveManager'
import { DEFAULT_APPEARANCE } from '../models/appearance'
import { onRendererEvent } from '../services/rendererEventBus'
import appearanceManager from '../composables/useAppearance'

const originalLanguage = getCurrentLanguage()

class MemorySettingsStore {
  data: Record<string, any> = {}
  load(): Record<string, any> { return JSON.parse(JSON.stringify(this.data)) }
  save(settings: Record<string, any>): boolean { this.data = JSON.parse(JSON.stringify(settings)); return true }
}

let store: MemorySettingsStore

beforeEach(async () => {
  setLanguage('zh-CN')
  store = new MemorySettingsStore()
  store.save({
    theme: 'auto',
    backgroundImagePath: '',
    autoStart: false,
    customAppTitle: '测试',
    recommendations: { enabled: true },
    appearance: JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)),
  })
  vi.spyOn(saveManager, 'loadSettingsResult').mockImplementation(async () => ({
    ok: true,
    source: 'stored',
    settings: store.load(),
  }))
  vi.spyOn(saveManager, 'saveSettingsDiff').mockImplementation(async (s: any) => store.save(s))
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
    getLanguage: vi.fn().mockReturnValue('zh-CN'),
    setLanguage: vi.fn(),
    platform: 'win32',
  }
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()
  // 清理 DOM 残留
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-density')
  document.documentElement.removeAttribute('data-radius')
  document.documentElement.removeAttribute('data-shadow')
  document.documentElement.style.fontSize = ''
  document.documentElement.style.removeProperty('--color-accent')
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()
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

describe('受控更新立即应用（无需重启）', () => {
  it('density → data-density 立即更新', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    const r = vm.updateAppearancePath('appearance.density', 'compact')
    expect(r.ok).toBe(true)
    expect(document.documentElement.getAttribute('data-density')).toBe('compact')
    w.unmount()
  })

  it('fontScale → html font-size 立即更新（16px × scale）', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    const r = vm.updateAppearancePath('appearance.fontScale', 1.125)
    expect(r.ok).toBe(true)
    expect(document.documentElement.style.fontSize).toBe('18px')
    w.unmount()
  })

  it('radius → data-radius 立即更新', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    const r = vm.updateAppearancePath('appearance.radius', 'large')
    expect(r.ok).toBe(true)
    expect(document.documentElement.getAttribute('data-radius')).toBe('large')
    w.unmount()
  })

  it('shadow → data-shadow 立即更新', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    const r = vm.updateAppearancePath('appearance.shadow', 'soft')
    expect(r.ok).toBe(true)
    expect(document.documentElement.getAttribute('data-shadow')).toBe('soft')
    w.unmount()
  })

  it('accentColor → --color-accent CSS 变量立即更新', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    const r = vm.updateAppearancePath('appearance.accent', '#ff0000')
    expect(r.ok).toBe(true)
    expect(document.documentElement.style.getPropertyValue('--color-accent')).toBe('#ff0000')
    w.unmount()
  })

  it('themeId → data-theme 立即更新（经 settings.theme watcher 单次应用）', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    const events: any[] = []
    const unsub = appearanceManager.onAppearanceChanged(d => events.push(d))
    vm.handleSettingUpdate({ key: 'theme', value: 'ocean' })
    await vm.$nextTick()
    expect(document.documentElement.getAttribute('data-theme')).toBe('ocean')
    expect(events.filter(e => e.themeId === 'ocean')).toHaveLength(1) // 恰好一次
    unsub()
    w.unmount()
  })
})

describe('背景立即应用（事件恰好一次）', () => {
  it('user 背景 → 立即广播带路径事件一次', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    const events: Array<{ path: string; source: string }> = []
    const handler = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('background-image-changed', handler)
    events.length = 0

    const r = vm.updateAppearanceBackground({
      source: 'user', path: 'C:\\Pictures\\wallpaper.png',
    })
    expect(r.ok).toBe(true)
    expect(events).toEqual([{ path: 'C:\\Pictures\\wallpaper.png', source: 'user' }])
    window.removeEventListener('background-image-changed', handler)
    w.unmount()
  })

  it('none 背景 → 立即广播空路径事件一次', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    const events: Array<{ path: string; source: string }> = []
    const handler = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('background-image-changed', handler)
    events.length = 0

    const r = vm.updateAppearanceBackground({ source: 'none' })
    expect(r.ok).toBe(true)
    expect(events).toEqual([{ path: '', source: 'none' }])
    window.removeEventListener('background-image-changed', handler)
    w.unmount()
  })
})

describe('非法更新零副作用', () => {
  it('非法值不修改 DOM / settings / 不触发保存与事件', async () => {
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    const w = await mountSettings()
    const vm = w.vm as any
    saveSpy.mockClear()
    const before = JSON.parse(JSON.stringify(vm.settings))
    const densityBefore = document.documentElement.getAttribute('data-density')
    const fontBefore = document.documentElement.style.fontSize
    const events: any[] = []
    const handler = (e: Event) => events.push((e as CustomEvent).detail)
    const unsubscribeAppearance = onRendererEvent('appearance-changed', detail => events.push(detail))
    window.addEventListener('background-image-changed', handler)

    // 非法枚举 / 非法类型 / 非法路径 / 危险键
    const r1 = vm.updateAppearancePath('appearance.density', 'huge')
    expect(r1.ok).toBe(false)
    const r2 = vm.updateAppearancePath('appearance.fontScale', 'big')
    expect(r2.ok).toBe(false)
    const r3 = vm.updateAppearanceBackground({ path: 'C:\\x.png' } as any) // 缺 source
    expect(r3.ok).toBe(false)
    const r4 = vm.updateAppearancePath('appearance.__proto__.x', 'x')
    expect(r4.ok).toBe(false)
    const r5 = vm.updateAppearanceBackground({ source: 'user', path: 'http://evil/x.png' })
    expect(r5.ok).toBe(false)

    // settings / DOM 未变
    expect(JSON.stringify(vm.settings)).toBe(JSON.stringify(before))
    expect(document.documentElement.getAttribute('data-density')).toBe(densityBefore)
    expect(document.documentElement.style.fontSize).toBe(fontBefore)
    // 未触发保存与任何事件
    expect(saveSpy).not.toHaveBeenCalled()
    expect(events).toHaveLength(0)
    unsubscribeAppearance()
    window.removeEventListener('background-image-changed', handler)
    w.unmount()
  })

  it('失败保持上一个有效外观（半应用被拒绝）', async () => {
    const w = await mountSettings()
    const vm = w.vm as any
    // 先应用合法值
    const ok = vm.updateAppearancePath('appearance.density', 'compact')
    expect(ok.ok).toBe(true)
    expect(document.documentElement.getAttribute('data-density')).toBe('compact')

    // 非法更新 → DOM 保持 compact
    const bad = vm.updateAppearancePath('appearance.density', 'huge')
    expect(bad.ok).toBe(false)
    expect(document.documentElement.getAttribute('data-density')).toBe('compact')
    w.unmount()
  })
})

describe('自定义主题下受控更新不重置 themeId', () => {
  it('自定义主题下修改任意外观/背景字段，themeId 保持 custom-ocean', async () => {
    // 已安装 custom-ocean
    ;(window as any).electronAPI = {
      ...(window as any).electronAPI,
      themePackagesList: vi.fn(async () => ({ ok: true, themes: [{ id: 'custom-ocean', name: 'Custom Ocean', base: 'light' }] })),
    }
    store.save({
      ...store.load(),
      theme: 'custom-ocean',
      appearance: { ...JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)), themeId: 'custom-ocean' },
    })

    const w = await mountSettings()
    const vm = w.vm as any
    expect(vm.settings.appearance.themeId).toBe('custom-ocean')

    // 修改外观字段
    const r1 = vm.updateAppearancePath('appearance.radius', 'large')
    expect(r1.ok).toBe(true)
    expect(vm.settings.appearance.themeId).toBe('custom-ocean')
    expect(appearanceManager.getAppearance()?.themeId).toBe('custom-ocean')
    expect(document.documentElement.getAttribute('data-theme')).toBe('custom-ocean')

    // 修改背景字段
    const r2 = vm.updateAppearanceBackground({ source: 'none' })
    expect(r2.ok).toBe(true)
    expect(vm.settings.appearance.themeId).toBe('custom-ocean')
    expect(appearanceManager.getAppearance()?.themeId).toBe('custom-ocean')

    await vm.autoSave()
    expect(store.data.appearance.themeId).toBe('custom-ocean')
    w.unmount()
  })

  it('自定义主题下改 accent 后 themeId 不重置为 auto', async () => {
    ;(window as any).electronAPI = {
      ...(window as any).electronAPI,
      themePackagesList: vi.fn(async () => ({ ok: true, themes: [{ id: 'custom-ocean', name: 'Custom Ocean', base: 'light' }] })),
    }
    store.save({
      ...store.load(),
      theme: 'custom-ocean',
      appearance: { ...JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)), themeId: 'custom-ocean' },
    })
    const w = await mountSettings()
    const vm = w.vm as any
    const r = vm.updateAppearancePath('appearance.accent', '#00ff00')
    expect(r.ok).toBe(true)
    expect(vm.settings.appearance.themeId).toBe('custom-ocean')
    expect(document.documentElement.style.getPropertyValue('--color-accent')).toBe('#00ff00')
    expect(document.documentElement.getAttribute('data-theme')).toBe('custom-ocean')
    w.unmount()
  })
})

describe('applyAppearance 公共入口白名单校验（不可绕过）', () => {
  it('未验证 themeId → applyAppearance 拒绝且不修改 DOM', async () => {
    const manager = appearanceManager
    manager.__resetForTest()
    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto' } }) })
    document.documentElement.setAttribute('data-theme', 'light')

    const applied = manager.applyAppearance({ ...DEFAULT_APPEARANCE, themeId: 'unverified-pack' })
    expect(applied).toBe(false)
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    // 合法内置主题仍可应用
    expect(manager.applyAppearance({ ...DEFAULT_APPEARANCE, themeId: 'ocean' })).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('ocean')
  })

  it('applyControlledSettings 非法 themeId → 结构化失败，不改 DOM/背景', async () => {
    const manager = appearanceManager
    manager.__resetForTest()
    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto' } }) })
    document.documentElement.setAttribute('data-theme', 'light')
    const events: any[] = []
    const handler = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('background-image-changed', handler)

    const r = manager.applyControlledSettings(
      { appearance: { ...DEFAULT_APPEARANCE, themeId: 'evil-theme', background: { source: 'user', path: 'C:\\x.png' } } },
      { knownThemeIds: ['custom-ocean'] },
    )
    expect(r.ok).toBe(false)
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(events).toHaveLength(0)
    window.removeEventListener('background-image-changed', handler)
  })
})

describe('dispose → init 恢复系统主题监听', () => {
  it('dispose 后重新 init，系统深色监听可重新建立', async () => {
    const manager = appearanceManager
    manager.__resetForTest()

    // 注入 fake matchMedia（happy-dom 无实现）
    let addListenerCalls = 0
    const fakeMql = {
      matches: false,
      addEventListener: vi.fn(() => { addListenerCalls++ }),
      removeEventListener: vi.fn(),
      addListener: vi.fn(() => { addListenerCalls++ }),
      removeListener: vi.fn(),
    }
    const mmSpy = vi.spyOn(window as any, 'matchMedia').mockReturnValue(fakeMql as any)

    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto' } }) })
    expect(addListenerCalls).toBe(1)

    manager.dispose()
    expect(addListenerCalls).toBe(1) // dispose 移除但不新增

    // 重新 init → 监听重新建立（disposed 标志不得永久失效）
    const result = await manager.init({ loader: async () => ({ appearance: { themeId: 'auto' } }) })
    expect(result.loaded).toBe(true)
    expect(addListenerCalls).toBe(2)
    // 系统偏好变更仍可驱动（listener 已恢复）
    expect(manager.getResolvedTheme() === 'light' || manager.getResolvedTheme() === 'dark').toBe(true)

    mmSpy.mockRestore()
  })
})
