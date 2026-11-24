/**
 * 第 21 阶段 Round 1 修复 — 自定义主题 ID 完整生产链保留测试
 *
 * 问题：syncLegacyProjection(settings) 内部 normalizeAppearance(out.appearance, {})
 * 与 updateAppearanceBackground 的 normalizeAppearance(out.appearance, {}) 使用空
 * knownThemeIds → 已安装并被识别的自定义主题 id 在 init → normalize → 投影链中被
 * 重新变成 auto；修改背景也会清除当前自定义主题。
 *
 * 本文件走**真实完整调用链**（不直接单测 normalizeAppearance）：
 * - useAppearance.init（loadSettings → 已装包集合 → migrate → normalize(known) →
 *   投影(known) → 应用 → 保存）
 * - SettingsView 组件级加载链（syncLegacyProjection 真实调用点）
 * - updateAppearanceBackground → applyControlledSettings（背景更新不清主题）
 * - 保存 + 模拟重启后自定义主题保留
 * - 未安装的 custom-evil 仍回退 auto（白名单不被取消）
 *
 * 全部使用纯内存 / mock，禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import saveManager from '../utils/SaveManager'
import GeneralSettings from '../components/settings/GeneralSettings.vue'
import {
  migrateAppearance,
  normalizeAppearance,
  syncLegacyProjection,
  updateAppearanceBackground,
} from '../models/appearance'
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

/** 已安装主题包列表 mock（主进程校验后的脱敏摘要） */
function mockThemePackages(installedIds: string[]) {
  ;(window as any).electronAPI = {
    themePackagesList: vi.fn(async () => ({ ok: true, themes: installedIds.map(id => ({ id, name: id, base: 'light' })) })),
  }
}

beforeEach(async () => {
  setLanguage('zh-CN')
  store = new MemorySettingsStore()
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => store.load())
  vi.spyOn(saveManager, 'loadSettingsResult').mockImplementation(async () => ({
    ok: true,
    source: 'stored',
    settings: store.load(),
  }))
  vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (s: any) => store.save(s))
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
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  saveManager.__resetSettingsSaveStateForTest()
  appearanceManager.__resetForTest()
  setLanguage(originalLanguage)
})

const baseSettings: Record<string, any> = {
  theme: 'auto',
  autoStart: false,
  minimizeToTray: true,
  backgroundImagePath: '',
  customAppTitle: '测试',
  image: { listPageSize: 20 },
  appearance: {
    themeId: 'custom-ocean',
    accent: '',
    density: 'comfortable',
    fontScale: 1,
    radius: 'medium',
    shadow: 'normal',
    background: { source: 'none', path: '', enabled: true, fit: 'cover', fixed: true, blur: 0, overlayOpacity: 0.45 },
  },
}

describe('完整 init 链：自定义主题 custom-ocean 全程保留', () => {
  it('安装 custom-ocean → 真实 init 链后 settings 与 appearance 均为 custom-ocean', async () => {
    mockThemePackages(['custom-ocean'])
    store.save(JSON.parse(JSON.stringify(baseSettings)))

    const { useAppearance } = await import('../composables/useAppearance')
    const manager = useAppearance()
    manager.__resetForTest()

    const result = await manager.init({ saver: async (s) => store.save(s) })
    expect(result.loaded).toBe(true)
    // appearance.themeId 保留（不被投影/归一化清成 auto）
    expect(result.appearance!.themeId).toBe('custom-ocean')
    // 落盘 settings 保留（init 链 changed 判定不把 custom-ocean 判为需修正）
    expect(store.data.appearance.themeId).toBe('custom-ocean')
    // 应用后 DOM data-theme 为自定义主题 id
    expect(document.documentElement.getAttribute('data-theme')).toBe('custom-ocean')
    // manager 内部外观一致
    expect(manager.getAppearance()?.themeId).toBe('custom-ocean')
  })

  it('syncLegacyProjection(known) 后 appearance.themeId 与 legacy theme 都保留 custom-ocean', () => {
    const projected = syncLegacyProjection(
      { ...baseSettings, appearance: { themeId: 'custom-ocean' } },
      { knownThemeIds: ['custom-ocean'] },
    )
    expect(projected.appearance.themeId).toBe('custom-ocean')
    expect(projected.theme).toBe('custom-ocean')
  })

  it('修改背景后 custom-ocean 不变（updateAppearanceBackground 携带 known）', async () => {
    const settings = JSON.parse(JSON.stringify(baseSettings))
    const r = updateAppearanceBackground(
      settings,
      { source: 'none' },
      { knownThemeIds: ['custom-ocean'] },
    )
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.settings.appearance.themeId).toBe('custom-ocean')
      expect(r.settings.theme).toBe('custom-ocean')
      expect(r.settings.appearance.background.source).toBe('none')
    }

    // 经 manager.applyControlledSettings 立即应用后 manager 内外观仍为 custom-ocean
    mockThemePackages(['custom-ocean'])
    const { useAppearance } = await import('../composables/useAppearance')
    const manager = useAppearance()
    manager.__resetForTest()
    await manager.init({ saver: async () => true })
    const apply = manager.applyControlledSettings(r.settings, { knownThemeIds: ['custom-ocean'] })
    expect(apply.ok).toBe(true)
    expect(manager.getAppearance()?.themeId).toBe('custom-ocean')
    expect(manager.getAppearance()?.background?.source).toBe('none')
  })

  it('保存并模拟重启后 custom-ocean 不变', async () => {
    mockThemePackages(['custom-ocean'])
    store.save(JSON.parse(JSON.stringify(baseSettings)))

    // 第一次 init（保存）
    const { useAppearance } = await import('../composables/useAppearance')
    const manager = useAppearance()
    manager.__resetForTest()
    await manager.init({ saver: async (s) => store.save(s) })
    expect(store.data.appearance.themeId).toBe('custom-ocean')

    // 模拟重启：全新 manager + 从同一存储加载
    manager.__resetForTest()
    const result2 = await manager.init({ saver: async (s) => store.save(s) })
    expect(result2.appearance!.themeId).toBe('custom-ocean')
    expect(store.data.appearance.themeId).toBe('custom-ocean')
    expect(store.data.theme).toBe('custom-ocean')
  })

  it('未安装的 custom-evil 仍回退为 auto（白名单不被取消）', async () => {
    mockThemePackages(['custom-ocean'])
    store.save(JSON.parse(JSON.stringify({
      ...baseSettings,
      appearance: { ...baseSettings.appearance, themeId: 'custom-evil' },
      theme: 'custom-evil',
    })))

    const { useAppearance } = await import('../composables/useAppearance')
    const manager = useAppearance()
    manager.__resetForTest()
    const result = await manager.init({ saver: async (s) => store.save(s) })
    expect(result.loaded).toBe(true)
    expect(result.appearance!.themeId).toBe('auto')
    expect(store.data.appearance.themeId).toBe('auto')
    expect(store.data.theme).toBe('auto')
  })

  it('init 链 changed 判定：custom-ocean 已规范化设置不会被误判为需修改', async () => {
    mockThemePackages(['custom-ocean'])
    // 先存一份完全一致（theme 投影与 appearance.themeId 同步）且 themeId=custom-ocean 的设置
    const consistent = JSON.parse(JSON.stringify(baseSettings))
    consistent.theme = 'custom-ocean'
    store.save(consistent)

    const { useAppearance } = await import('../composables/useAppearance')
    const manager = useAppearance()
    manager.__resetForTest()
    const result = await manager.init({ saver: async (s) => store.save(s) })
    expect(result.changed).toBe(false)
    expect(result.appearance!.themeId).toBe('custom-ocean')
  })
})

describe('SettingsView 组件级加载链（真实 syncLegacyProjection 调用点）', () => {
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

  it('存档含 custom-ocean + 已安装 → 加载后 settings.appearance.themeId 仍为 custom-ocean', async () => {
    mockThemePackages(['custom-ocean'])
    store.save(JSON.parse(JSON.stringify(baseSettings)))

    const w = await mountSettings()
    const vm = w.vm as any
    expect(vm.settings.appearance.themeId).toBe('custom-ocean')
    expect(vm.settings.theme).toBe('custom-ocean')
    expect(store.data.appearance.themeId).toBe('custom-ocean') // 未被回退落盘
    w.unmount()
  })

  it('存档含 custom-ocean 但未安装 → 回退 auto（白名单语义不变）', async () => {
    mockThemePackages([])
    store.save(JSON.parse(JSON.stringify(baseSettings)))

    const w = await mountSettings()
    const vm = w.vm as any
    expect(vm.settings.appearance.themeId).toBe('auto')
    expect(vm.settings.theme).toBe('auto')
    w.unmount()
  })

  it('存档含 canonical light → 设置页加载链迁到 a 并只保存一次', async () => {
    mockThemePackages([])
    store.save({
      ...JSON.parse(JSON.stringify(baseSettings)),
      theme: 'dark',
      appearance: { ...JSON.parse(JSON.stringify(baseSettings.appearance)), themeId: 'light' },
    })
    const saveSpy = vi.mocked(saveManager.saveSettingsDiff)
    saveSpy.mockClear()

    const w = await mountSettings()
    const vm = w.vm as any
    await flushPromises()

    expect(vm.settings.appearance.themeId).toBe('a')
    expect(vm.settings.theme).toBe('a')
    expect(store.data.appearance.themeId).toBe('a')
    expect(store.data.theme).toBe('a')
    const migrationCalls = saveSpy.mock.calls.filter(call => (call[0] as any)?.appearance?.themeId === 'a')
    expect(migrationCalls).toHaveLength(1)
    w.unmount()
  })

  it('通用设置只列 auto、dark、六个 legacy 与 A/B/D 产品主题', () => {
    const w = mount(GeneralSettings, {
      props: { settings: { ...baseSettings, theme: 'a' } },
      global: {
        plugins: [i18n as any],
        stubs: {
          SettingSelect: true,
          SettingToggle: true,
          SettingInput: true,
          SettingSlider: true,
          SettingFilePicker: true,
          FunShortcutInput: true,
          AppIcon: true,
        },
      },
    })
    const ids = (w.vm as any).themeOptions.map((option: { value: string }) => option.value).sort()
    expect(ids).toEqual(['a', 'auto', 'b', 'chinese', 'cream', 'd', 'dark', 'forest', 'ocean', 'ukiyoe'].sort())
    expect(ids).not.toContain('light')
    w.unmount()
  })

  it('handleSettingUpdate(theme=custom-ocean) → 双写 + manager 白名单同步 + 立即应用', async () => {
    mockThemePackages(['custom-ocean'])
    // 默认设置（theme=auto），随后切换到已安装的自定义主题
    store.save(JSON.parse(JSON.stringify(baseSettings)))
    const w = await mountSettings()
    const vm = w.vm as any
    expect(vm.settings.theme).toBe('custom-ocean') // 加载投影已按 known 同步
    expect(appearanceManager.getKnownThemeIds()).toContain('custom-ocean') // 加载时同步

    // 切回 auto 再切换，验证 handleSettingUpdate 路径
    vm.handleSettingUpdate({ key: 'theme', value: 'auto' })
    await vm.$nextTick()
    vm.handleSettingUpdate({ key: 'theme', value: 'custom-ocean' })
    await vm.$nextTick()
    expect(vm.settings.theme).toBe('custom-ocean')
    expect(vm.settings.appearance.themeId).toBe('custom-ocean')
    // manager 已验证集已同步（白名单仍来自主进程列表）→ watcher 立即应用
    expect(appearanceManager.getKnownThemeIds()).toContain('custom-ocean')
    expect(document.documentElement.getAttribute('data-theme')).toBe('custom-ocean')
    await vm.autoSave()
    expect(store.data.appearance.themeId).toBe('custom-ocean')
    w.unmount()
  })
})

describe('迁移链保留结构合法的自定义主题旧值', () => {
  it('migrateAppearance 保留 custom-ocean；最终可用性由已验证集合决定', () => {
    const migrated = migrateAppearance({ ...baseSettings, theme: 'custom-ocean', backgroundImagePath: '', appearance: undefined } as any)
    expect(migrated.settings.appearance.themeId).toBe('custom-ocean')
    // 已安装 → 保留
    expect(normalizeAppearance(migrated.settings.appearance, { knownThemeIds: ['custom-ocean'] }).themeId).toBe('custom-ocean')
    // 未安装 → auto
    expect(normalizeAppearance(migrated.settings.appearance, { knownThemeIds: [] }).themeId).toBe('auto')
  })
})
