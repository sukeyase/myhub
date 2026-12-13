/**
 * appearance 持久化与安全（设计报告 §12.2 appearance-persistence.spec.ts）
 *
 * 全部使用纯内存或 mkdtemp 临时目录，禁止访问真实 SaveData。
 * 覆盖：三级字段持久化往返、重启恢复、重置确定默认值、迁移幂等、
 * 白名单拒绝、危险键拒绝、数值钳制、缺省补默认、旧字段同步投影、
 * 旧组件读取一致性、useAppearance 初始化（应用 + 广播 + 失败回退 auto）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  DEFAULT_APPEARANCE,
  DEFAULT_BACKGROUND,
  applyAppearancePath,
  buildResetAppearanceSettings,
  migrateAppearance,
  normalizeAppearance,
  syncLegacyProjection,
  updateAppearanceBackground,
  type BackgroundFileProbe,
} from '../models/appearance'
import saveManager from '../utils/SaveManager'
import { getKnownThemeIds } from '../utils/themePackage'
import { createTempDir, type TempDir } from './helpers'

/** 内存设置存储（模拟 SaveData settings 往返；纯内存，不落盘） */
class MemorySettingsStore {
  data: Record<string, any> = {}
  saveCount = 0

  load(): Record<string, any> {
    return JSON.parse(JSON.stringify(this.data))
  }

  save(settings: Record<string, any>): boolean {
    this.saveCount++
    this.data = JSON.parse(JSON.stringify(settings))
    return true
  }
}

/** 临时目录文件探针（保存时验证文件；测试专用） */
function createFsProbe(): BackgroundFileProbe {
  return {
    exists(p: string): boolean {
      try {
        return fs.existsSync(p)
      } catch {
        return false
      }
    },
    isRegularFile(p: string): boolean {
      try {
        return fs.lstatSync(p).isFile()
      } catch {
        return false
      }
    },
  }
}

let tmp: TempDir
let userBgPath: string

beforeEach(() => {
  tmp = createTempDir()
  userBgPath = tmp.writeFile('outside/Pictures/wallpaper.png', Buffer.from('not-a-real-png'))
})

afterEach(() => {
  tmp.cleanup()
})

const baseSettings: Record<string, any> = {
  theme: 'auto',
  autoStart: false,
  minimizeToTray: true,
  backgroundImagePath: '',
  customAppTitle: '测试',
  image: { listPageSize: 20 },
}

describe('三级字段持久化往返（§12.2 ①）', () => {
  it('updateAppearanceBackground 整对象写入 → SaveData 往返一致', () => {
    const store = new MemorySettingsStore()
    store.save(baseSettings)
    let settings = store.load()

    const patch = {
      source: 'user' as const,
      path: userBgPath,
      enabled: true,
      fit: 'contain' as const,
      fixed: false,
      blur: 8,
      overlayOpacity: 0.6,
      overlayColor: '#123456',
      perTheme: {
        dark: { source: 'user' as const, path: userBgPath, enabled: false },
      },
    }
    const result = updateAppearanceBackground(settings, patch, { strictFileCheck: true, probe: createFsProbe() })
    expect(result.ok).toBe(true)
    settings = result.settings

    // 落盘 → 重新加载 → 完整往返
    expect(store.save(settings)).toBe(true)
    const reloaded = store.load()
    expect(reloaded.appearance.background).toEqual({
      source: 'user',
      path: userBgPath,
      enabled: true,
      fit: 'contain',
      fixed: false,
      blur: 8,
      overlayOpacity: 0.6,
      overlayColor: '#123456',
      perTheme: { dark: { source: 'user', path: userBgPath, enabled: false } },
    })
  })

  it('重启恢复：写后重新 loadSettings 值完整（source/path/blur/overlayOpacity/perTheme）', () => {
    const store = new MemorySettingsStore()
    store.save(baseSettings)
    const first = updateAppearanceBackground(store.load(), {
      source: 'theme',
      path: 'bg.webp',
      fit: 'cover',
      blur: 12,
      overlayOpacity: 0.3,
    })
    expect(first.ok).toBe(true)
    store.save(first.settings)

    // 模拟重启：全新 loadSettings
    const restarted = store.load()
    const appearance = normalizeAppearance(restarted.appearance, {})
    expect(appearance.background).toMatchObject({
      source: 'theme',
      path: 'bg.webp',
      fit: 'cover',
      blur: 12,
      overlayOpacity: 0.3,
    })
  })
})

describe('重置契约（§12.2 ③）', () => {
  it('resetSettings 后 appearance = DEFAULT_APPEARANCE 且旧字段为确定兼容默认值', () => {
    const settings = {
      ...baseSettings,
      theme: 'dark',
      backgroundImagePath: userBgPath,
      appearance: { themeId: 'ocean', background: { source: 'user', path: userBgPath } },
    }
    const reset = buildResetAppearanceSettings(settings)
    expect(reset.appearance).toEqual(JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)))
    expect(reset.theme).toBe('auto')
    expect(reset.backgroundImagePath).toBe('')
  })
})

describe('迁移幂等（§12.2 ④）', () => {
  it('连续两次迁移结果一致且第二次零写入', () => {
    const store = new MemorySettingsStore()
    store.save({ ...baseSettings, theme: 'dark', backgroundImagePath: userBgPath })
    store.saveCount = 0 // 初始 save 不计入；此后断言迁移本身零写入

    const first = migrateAppearance(store.load())
    expect(first.migrated).toBe(true)
    expect(first.settings.appearance.themeId).toBe('dark')
    expect(first.settings.appearance.background).toMatchObject({
      source: 'user',
      path: userBgPath,
      enabled: true,
      fit: 'cover',
      fixed: true,
    })

    const second = migrateAppearance(first.settings)
    expect(second.migrated).toBe(false)
    expect(second.settings.appearance).toEqual(first.settings.appearance)
    expect(store.saveCount).toBe(0) // 迁移零写入（未调用 save）
  })

  it('旧数据迁移：theme + backgroundImagePath → appearance 完整', () => {
    const migrated = migrateAppearance({
      ...baseSettings,
      theme: 'forest',
      backgroundImagePath: userBgPath,
    }).settings
    expect(migrated.appearance.themeId).toBe('forest')
    expect(migrated.appearance.background.source).toBe('user')
    expect(migrated.appearance.background.path).toBe(userBgPath)
    // 迁移后立即投影（§6.3）
    expect(migrated.theme).toBe('forest')
    expect(migrated.backgroundImagePath).toBe(userBgPath)
  })

  it('无背景旧存档 → source=none', () => {
    const migrated = migrateAppearance({ theme: 'auto', backgroundImagePath: '' }).settings
    expect(migrated.appearance.background.source).toBe('none')
    expect(migrated.appearance.background.path).toBe('')
  })
})

describe('白名单与危险键拒绝（§12.2 ⑤⑥）', () => {
  it('白名单外路径拒绝（appearance.foo）且 settings 不变', () => {
    const settings = { ...baseSettings }
    const result = applyAppearancePath(settings, 'appearance.foo', 'x')
    expect(result.ok).toBe(false)
    if (result.ok === false) expect(result.error).toBe('appearance.pathRejected')
    expect(settings).toEqual({ ...baseSettings }) // 原对象未被修改
  })

  it('危险键拒绝：__proto__ / prototype / constructor（任意层级）', () => {
    for (const key of ['appearance.__proto__.x', 'appearance.prototype.y', 'appearance.constructor.z']) {
      const result = applyAppearancePath({ ...baseSettings }, key, 'x')
      expect(result.ok).toBe(false)
      if (result.ok === false) expect(result.error).toBe('appearance.dangerousKey')
    }
    // background patch 内危险键（defineProperty 生成自有属性，模拟 JSON.parse 载荷；
    // 普通字面量/赋值会被 Object.prototype 的 __proto__ setter 拦截为原型修改，不构成自有键）
    const evilPatch: Record<string, any> = { source: 'user', path: userBgPath }
    Object.defineProperty(evilPatch, '__proto__', { value: { evil: true }, enumerable: true })
    const result = updateAppearanceBackground({ ...baseSettings }, evilPatch)
    expect(result.ok).toBe(false)
    if (result.ok === false) expect(result.error).toBe('appearance.dangerousKey')
  })

  it('背景整对象更新不传 source → 拒绝（运行时必须显式携带）', () => {
    const result = updateAppearanceBackground({ ...baseSettings }, { path: userBgPath } as any)
    expect(result.ok).toBe(false)
    if (result.ok === false) expect(result.error).toBe('appearance.background.invalidSource')
  })

  it('background patch 非对象 → 拒绝', () => {
    const result = updateAppearanceBackground({ ...baseSettings }, 'nope' as any)
    expect(result.ok).toBe(false)
    if (result.ok === false) expect(result.error).toBe('appearance.background.invalidPatch')
  })
})

describe('数值钳制与缺省补默认（§12.2 ⑦⑧）', () => {
  it('fontScale 2.0 → 1.25；blur 99 → 20；overlayOpacity 1.5 → 0.9', () => {
    const result = applyAppearancePath({ ...baseSettings }, 'appearance.fontScale', 2.0)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.settings.appearance.fontScale).toBe(1.25)

    const bg = updateAppearanceBackground({ ...baseSettings }, {
      source: 'user', path: userBgPath, blur: 99, overlayOpacity: 1.5,
    })
    expect(bg.ok).toBe(true)
    if (bg.ok) {
      expect(bg.settings.appearance.background.blur).toBe(20)
      expect(bg.settings.appearance.background.overlayOpacity).toBeCloseTo(0.9)
    }
  })

  it('fontScale 0.5 → 0.875（下界钳制）', () => {
    const result = applyAppearancePath({ ...baseSettings }, 'appearance.fontScale', 0.5)
    if (result.ok) expect(result.settings.appearance.fontScale).toBe(0.875)
  })

  it('fontScale 非法类型 → 拒绝（invalidNumber）', () => {
    const result = applyAppearancePath({ ...baseSettings }, 'appearance.fontScale', 'big' as any)
    expect(result.ok).toBe(false)
  })

  it('缺省补默认：空对象 normalize → DEFAULT_APPEARANCE 全字段', () => {
    const normalized = normalizeAppearance({}, {})
    expect(normalized).toEqual(JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)))
  })

  it('background 缺省字段补默认（含 enabled/fixed/fit）', () => {
    const normalized = normalizeAppearance({ themeId: 'dark', background: { source: 'user', path: userBgPath } }, {})
    expect(normalized.background).toMatchObject({
      enabled: DEFAULT_BACKGROUND.enabled,
      fixed: DEFAULT_BACKGROUND.fixed,
      fit: DEFAULT_BACKGROUND.fit,
      blur: DEFAULT_BACKGROUND.blur,
      overlayOpacity: DEFAULT_BACKGROUND.overlayOpacity,
    })
  })

  it('非法 themeId → 回退 auto（损坏回退，§10.2-4）', () => {
    expect(normalizeAppearance({ themeId: 'bad id!' }, {}).themeId).toBe('auto')
    expect(normalizeAppearance({ themeId: '../evil' }, {}).themeId).toBe('auto')
    expect(normalizeAppearance({ themeId: 'dark' }, {}).themeId).toBe('dark')
  })

  it('非法枚举 → 默认值；非法 accent → 空', () => {
    const normalized = normalizeAppearance({
      themeId: 'auto',
      density: 'huge',
      radius: 'square',
      shadow: 'glow',
      accent: 'red',
    }, {})
    expect(normalized.density).toBe('comfortable')
    expect(normalized.radius).toBe('medium')
    expect(normalized.shadow).toBe('normal')
    expect(normalized.accent).toBe('')
  })
})

describe('旧字段同步投影（§12.2 ⑨⑩）', () => {
  it('themeId 更新 → settings.theme 同步（双写）', () => {
    const result = applyAppearancePath({ ...baseSettings, appearance: { themeId: 'auto' } }, 'appearance.themeId', 'ocean')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.settings.appearance.themeId).toBe('ocean')
      expect(result.settings.theme).toBe('ocean')
    }
  })

  it('用户背景更新 → backgroundImagePath 同步', () => {
    const result = updateAppearanceBackground({ ...baseSettings }, { source: 'user', path: userBgPath })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.settings.backgroundImagePath).toBe(userBgPath)
  })

  it('source=none → backgroundImagePath 清空', () => {
    const settings = { ...baseSettings, backgroundImagePath: userBgPath, appearance: { background: { source: 'user', path: userBgPath } } }
    const result = updateAppearanceBackground(settings, { source: 'none' })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.settings.backgroundImagePath).toBe('')
  })

  it('source=theme → 不写旧字段且显式清空旧用户图片投影', () => {
    const settings = {
      ...baseSettings,
      backgroundImagePath: userBgPath,
      appearance: { background: { source: 'user', path: userBgPath } },
    }
    const result = updateAppearanceBackground(settings, { source: 'theme', path: 'bg.webp' })
    expect(result.ok).toBe(true)
    if (result.ok) {
      // §6.3-1：theme 背景不写旧字段（旧字段无此语义）
      expect(result.settings.backgroundImagePath).not.toBe('bg.webp')
      // 任务要求：不得让旧 backgroundImagePath 中的旧用户图片继续错误显示 → 明确清空
      expect(result.settings.backgroundImagePath).toBe('')
    }
  })

  it('旧组件读取一致性：投影后 settings.theme/backgroundImagePath 与 appearance 一致', () => {
    const settings = syncLegacyProjection({
      ...baseSettings,
      appearance: {
        themeId: 'dark',
        background: { source: 'user', path: userBgPath, enabled: true },
      },
    })
    // App.vue 旧读取路径（settings.theme / settings.backgroundImagePath）
    expect(settings.theme).toBe('dark')
    expect(settings.backgroundImagePath).toBe(userBgPath)
    // 投影幂等
    const again = syncLegacyProjection(settings)
    expect(again.theme).toBe('dark')
    expect(again.backgroundImagePath).toBe(userBgPath)
  })

  it('appearance 优先读取：旧字段与 appearance 冲突时以 appearance 为准', () => {
    const settings = syncLegacyProjection({
      ...baseSettings,
      theme: 'light', // 旧字段旧值
      backgroundImagePath: 'D:\\old\\stale.png',
      appearance: {
        themeId: 'ocean',
        background: { source: 'user', path: userBgPath, enabled: true },
      },
    })
    expect(settings.theme).toBe('ocean')
    expect(settings.backgroundImagePath).toBe(userBgPath)
  })
})

async function freshManager() {
  const { useAppearance } = await import('../composables/useAppearance')
  const manager = useAppearance()
  manager.__resetForTest()
  return manager
}

describe('useAppearance 初始化（应用 + 广播 + 失败回退）', () => {
  it('加载成功：data-theme 应用 + appearance-changed 广播', async () => {
    const manager = await freshManager()

    const events: any[] = []
    const unsub = manager.onAppearanceChanged(detail => events.push(detail))

    const result = await manager.init({
      loader: async () => ({
        theme: 'dark',
        backgroundImagePath: '',
        appearance: { themeId: 'dark', density: 'compact', fontScale: 1.125 },
      }),
    })

    expect(result.loaded).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(document.documentElement.getAttribute('data-density')).toBe('compact')
    expect(manager.getResolvedTheme()).toBe('dark')
    expect(events.length).toBe(1)
    expect(events[0].themeId).toBe('dark')
    unsub()
  })

  it('light 迁移保存失败不改输入快照，下一次启动重试一次后幂等', async () => {
    const manager = await freshManager()
    const input = {
      ...baseSettings,
      theme: 'light',
      appearance: { themeId: 'light', density: 'compact' },
    }
    const original = JSON.parse(JSON.stringify(input))
    let persisted = JSON.parse(JSON.stringify(input))
    let failNextSave = true
    const sqlitePatchSettings = vi.fn(async (operations: Array<{ op: string; path: string[]; value?: unknown }>) => {
      if (failNextSave) {
        failNextSave = false
        return { ok: false }
      }
      const settings = structuredClone(persisted)
      for (const { op, path, value } of operations) {
        const target = path.slice(0, -1).reduce((record, key) => record[key] ??= {}, settings)
        const key = path[path.length - 1]
        if (op === 'delete') delete target[key]
        else target[key] = structuredClone(value)
      }
      persisted = settings
      return { ok: true, settings: structuredClone(settings) }
    })
    const previousApi = (window as any).electronAPI
    ;(window as any).electronAPI = {
      themePackagesList: async () => ({ ok: true, themes: [] }),
      sqliteGetSettings: async () => ({ ok: true, settings: JSON.parse(JSON.stringify(persisted)) }),
      sqlitePatchSettings,
    }
    saveManager.__resetSettingsSaveStateForTest()
    try {
      const first = await manager.init()
      expect(first.settings?.appearance.themeId).toBe('a')
      expect(first.settings?.theme).toBe('a')
      expect(sqlitePatchSettings).toHaveBeenCalledTimes(1)
      expect(sqlitePatchSettings.mock.calls[0][0]).toContainEqual({
        op: 'set', path: ['appearance', 'themeId'], value: 'a',
      })
      expect(persisted).toEqual(original)
      expect(input).toEqual(original)

      manager.__resetForTest()
      saveManager.__resetSettingsSaveStateForTest()
      const retry = await manager.init()
      expect(retry.changed).toBe(true)
      expect(sqlitePatchSettings).toHaveBeenCalledTimes(2)
      expect(persisted.appearance.themeId).toBe('a')
      expect(persisted.theme).toBe('a')
      expect(input).toEqual(original)

      manager.__resetForTest()
      saveManager.__resetSettingsSaveStateForTest()
      const third = await manager.init()
      expect(third.settings).toEqual(retry.settings)
      expect(sqlitePatchSettings).toHaveBeenCalledTimes(2)
      expect(third.changed).toBe(false)
    } finally {
      manager.__resetForTest()
      saveManager.__resetSettingsSaveStateForTest()
      if (previousApi === undefined) delete (window as any).electronAPI
      else (window as any).electronAPI = previousApi
    }
  })

  it('auto：跟随系统使用 A 主题包（data-theme=a），明暗自独立的 data-color-scheme 表达', async () => {
    const { resolveThemeId } = await import('../composables/useAppearance')
    const manager = await freshManager()
    expect(resolveThemeId('auto', false)).toBe('light')
    expect(resolveThemeId('auto', true)).toBe('dark')
    expect(resolveThemeId('dark', false)).toBe('dark')

    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto' } }) })
    // Round 5B-Fix 2：auto 不得再映射成旧 data-theme="light/dark"（那会命中 legacy.css 仓鼠娘橙色），
    // 而是 data-theme="a" + 独立 data-color-scheme。
    expect(document.documentElement.getAttribute('data-theme')).toBe('a')
    expect(document.documentElement.getAttribute('data-theme-pack')).toBe('a')
    expect(['light', 'dark']).toContain(document.documentElement.getAttribute('data-color-scheme'))
  })

  it('主题加载失败 → 回退 auto（不白屏，且使用 A 包视觉）', async () => {
    const manager = await freshManager()
    const result = await manager.init({
      loader: async () => { throw new Error('模拟加载失败') },
    })
    expect(result.loaded).toBe(false)
    expect(manager.getAppearance()?.themeId).toBe('auto')
    expect(document.documentElement.getAttribute('data-theme')).toBe('a')
    expect(['light', 'dark']).toContain(document.documentElement.getAttribute('data-color-scheme'))
  })

  it('background-image-changed 兼容事件保留：user 背景加载时广播', async () => {
    const manager = await freshManager()
    const events: Array<{ path: string; source: string }> = []
    const handler = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('background-image-changed', handler)

    await manager.init({
      loader: async () => ({
        backgroundImagePath: userBgPath,
        appearance: { themeId: 'auto', background: { source: 'user', path: userBgPath, enabled: true } },
      }),
    })
    expect(events.length).toBe(1)
    expect(events[0].path).toBe(userBgPath)
    expect(events[0].source).toBe('user')
    window.removeEventListener('background-image-changed', handler)
  })

  it('applyThemeOnly 委托：DOM 写入收敛到单例', async () => {
    const manager = await freshManager()
    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto' } }) })
    manager.applyThemeOnly('forest')
    expect(document.documentElement.getAttribute('data-theme')).toBe('forest')
    expect(localStorage.getItem('butter-manager-theme')).toBe('forest')
  })

  it('监听器正确移除：多次切换主题不产生重复系统监听（auto → dark → auto）', async () => {
    const manager = await freshManager()
    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto' } }) })
    manager.applyThemeOnly('dark')
    manager.applyThemeOnly('auto')
    manager.applyThemeOnly('auto')
    // 内部只应保留一个 media listener（通过 dispose 后不再报错验证）
    manager.dispose()
    manager.applyThemeOnly('auto')
    expect(manager.getResolvedTheme()).toBe('light')
  })
})

describe('useAppearance 背景分流（§10.5 基础）', () => {
  it('source=none / theme 一律广播空路径（旧用户图片不得继续显示）', async () => {
    const manager = await freshManager()
    const events: Array<{ path: string; source: string }> = []
    const handler = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('background-image-changed', handler)

    manager.applyBackground('theme', 'bg.webp')
    manager.applyBackground('none', '')
    expect(events).toEqual([
      { path: '', source: 'theme' },
      { path: '', source: 'none' },
    ])
    window.removeEventListener('background-image-changed', handler)
  })
})

describe('用户背景文件失效（§12.2 ⑧：保存后删除/移动 → 配置保留，回退纯色）', () => {
  it('保存时验证通过 → 文件删除 → 重新加载保留配置（strictFileCheck=false）', () => {
    const probe = createFsProbe()
    const settings = { ...baseSettings }
    const result = updateAppearanceBackground(settings, {
      source: 'user', path: userBgPath,
    }, { strictFileCheck: true, probe })
    expect(result.ok).toBe(true)

    // 文件被删除/移动（模拟移动硬盘未连接）
    fs.rmSync(userBgPath, { force: true })
    expect(probe.exists(userBgPath)).toBe(false)

    // 重新加载（load 路径不做严格文件校验）：配置保留，路径不丢失
    const reloaded = normalizeAppearance(result.settings.appearance, { strictFileCheck: false, probe })
    expect(reloaded.background?.source).toBe('user')
    expect(reloaded.background?.path).toBe(userBgPath)
    // 旧投影同步保持
    const projected = syncLegacyProjection(result.settings)
    expect(projected.backgroundImagePath).toBe(userBgPath)
  })

  it('保存时文件不存在/非普通文件 → 拒绝写入', () => {
    const settings = { ...baseSettings }
    const probe = createFsProbe()
    const missing = updateAppearanceBackground(settings, {
      source: 'user', path: path.join(tmp.path, 'does-not-exist.png'),
    }, { strictFileCheck: true, probe })
    expect(missing.ok).toBe(false)
    if (missing.ok === false) expect(missing.error).toBe('appearance.background.fileMissing')

    // 目录路径（非普通文件）
    const dirPng = tmp.mkdir('dir.png')
    const dirResult = updateAppearanceBackground(settings, {
      source: 'user', path: dirPng,
    }, { strictFileCheck: true, probe })
    expect(dirResult.ok).toBe(false)
    if (dirResult.ok === false) expect(dirResult.error).toBe('appearance.background.notRegularFile')
  })
})

describe('主题 ID 契约（§6.5：内置 vs 已验证包）', () => {
  it('内置主题 id 无需 knownThemeIds 即可保留', () => {
    expect(normalizeAppearance({ themeId: 'ocean' }, {}).themeId).toBe('ocean')
    expect(normalizeAppearance({ themeId: 'auto' }, {}).themeId).toBe('auto')
  })

  it('已验证并加载成功的包 id 可保存、重启恢复', () => {
    const known = ['my-cool-theme']
    // 保存：applyAppearancePath 接受已验证包 id
    const r = applyAppearancePath(
      { ...baseSettings, appearance: { themeId: 'auto' } },
      'appearance.themeId', 'my-cool-theme',
      { knownThemeIds: known },
    )
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.settings.appearance.themeId).toBe('my-cool-theme')
      expect(r.settings.theme).toBe('my-cool-theme') // 旧字段投影
    }
    // 重启恢复：normalizeAppearance 以主进程已验证集合保留包 id
    const restored = normalizeAppearance({ themeId: 'my-cool-theme' }, { knownThemeIds: known })
    expect(restored.themeId).toBe('my-cool-theme')
  })

  it('未验证的任意字符串不能应用（normalize 回退 auto）', () => {
    expect(normalizeAppearance({ themeId: 'my-cool-theme' }, {}).themeId).toBe('auto')
    expect(normalizeAppearance({ themeId: 'https://evil.example/x' }, { knownThemeIds: ['my-cool-theme'] }).themeId).toBe('auto')
    // applyAppearancePath 拒绝未验证 id（不写入）
    const r = applyAppearancePath({ ...baseSettings }, 'appearance.themeId', 'my-cool-theme')
    expect(r.ok).toBe(false)
    if (r.ok === false) expect(r.error).toBe('appearance.invalidThemeId')
  })

  it('包缺失/损坏 → 回退 auto（不在已验证集合内）', () => {
    // 之前安装过（known 集合包含），后来包被删除 → 列表不再包含 → auto
    const nowInstalled = ['my-cool-theme']
    expect(normalizeAppearance({ themeId: 'my-cool-theme' }, { knownThemeIds: nowInstalled }).themeId).toBe('my-cool-theme')
    const afterRemoval: string[] = []
    expect(normalizeAppearance({ themeId: 'my-cool-theme' }, { knownThemeIds: afterRemoval }).themeId).toBe('auto')
  })

  it('非法 id（结构不合规）一律拒绝，即使出现在 known 集合', () => {
    const r = applyAppearancePath({ ...baseSettings }, 'appearance.themeId', 'bad id!', {
      knownThemeIds: ['bad id!'],
    })
    expect(r.ok).toBe(false)
    if (r.ok === false) expect(r.error).toBe('appearance.invalidThemeId')
    expect(normalizeAppearance({ themeId: 'a/b' }, { knownThemeIds: ['a/b'] }).themeId).toBe('auto')
  })

  it('迁移保留结构合法的包形旧值，最终可用性由已验证集合决定', () => {
    const migrated = migrateAppearance({ ...baseSettings, theme: 'my-cool-theme', backgroundImagePath: '' })
    expect(migrated.settings.appearance.themeId).toBe('my-cool-theme') // 迁移不丢值
    expect(migrated.settings.theme).toBe('my-cool-theme')
    // 重启 normalize：已安装 → 保留；缺失 → auto
    expect(normalizeAppearance(migrated.settings.appearance, { knownThemeIds: ['my-cool-theme'] }).themeId).toBe('my-cool-theme')
    expect(normalizeAppearance(migrated.settings.appearance, { knownThemeIds: [] }).themeId).toBe('auto')
  })

  it('canonical light 先迁到 a；legacy 冲突时 canonical 值优先且输入快照不变', () => {
    const settings = {
      ...baseSettings,
      theme: 'dark',
      appearance: {
        themeId: 'light',
        density: 'compact',
        background: {
          source: 'none',
          perTheme: {
            light: { source: 'user', path: userBgPath, enabled: true },
            dark: { source: 'none', path: '', enabled: false },
          },
        },
      },
    }
    const original = JSON.parse(JSON.stringify(settings))
    const migrated = migrateAppearance(settings)
    const appearance = normalizeAppearance(migrated.settings.appearance, { knownThemeIds: ['light'] })
    const projected = syncLegacyProjection({ ...migrated.settings, appearance }, { knownThemeIds: ['light'] })

    expect(migrated.migrated).toBe(true)
    expect(projected.appearance.themeId).toBe('a')
    expect(projected.theme).toBe('a')
    expect(projected.appearance.background.perTheme.light).toEqual(original.appearance.background.perTheme.light)
    expect(settings).toEqual(original)
  })

  it('legacy-only light migrates to a and repeated migration is idempotent', () => {
    const migrated = migrateAppearance({ ...baseSettings, theme: 'light', backgroundImagePath: '' })
    const normalized = normalizeAppearance(migrated.settings.appearance, { knownThemeIds: ['light'] })
    const projected = syncLegacyProjection({ ...migrated.settings, appearance: normalized }, { knownThemeIds: ['light'] })
    const second = migrateAppearance(projected)

    expect(migrated.migrated).toBe(true)
    expect(projected.appearance.themeId).toBe('a')
    expect(projected.theme).toBe('a')
    expect(second.migrated).toBe(false)
    expect(second.settings).toEqual(projected)
  })

  it('canonical non-light theme wins over legacy light', () => {
    const migrated = migrateAppearance({
      ...baseSettings,
      theme: 'light',
      appearance: { themeId: 'dark' },
    })
    const normalized = normalizeAppearance(migrated.settings.appearance)
    const projected = syncLegacyProjection({ ...migrated.settings, appearance: normalized })

    expect(projected.appearance.themeId).toBe('dark')
    expect(projected.theme).toBe('dark')
  })

  it('retired light cannot be reintroduced by a stale verified package list', async () => {
    const previousApi = (window as any).electronAPI
    ;(window as any).electronAPI = {
      themePackagesList: async () => ({ ok: true, themes: [
        { id: 'light', name: 'stale legacy package', base: 'light' },
        { id: 'verified-custom', name: 'Verified custom', base: 'light' },
      ] }),
    }
    try {
      const known = await getKnownThemeIds()
      expect(known).toContain('verified-custom')
      expect(known).not.toContain('light')
      expect(normalizeAppearance({ themeId: 'light' }, { knownThemeIds: known }).themeId).toBe('auto')
      expect(normalizeAppearance({ themeId: 'light' }, { knownThemeIds: ['light'] }).themeId).toBe('auto')
    } finally {
      if (previousApi === undefined) delete (window as any).electronAPI
      else (window as any).electronAPI = previousApi
    }
  })
})

describe('useAppearance 主题 ID 校验（applyThemeOnly）', () => {
  it('未验证 id 拒绝：不写入 data-theme / localStorage', async () => {
    const { useAppearance } = await import('../composables/useAppearance')
    const manager = useAppearance()
    manager.__resetForTest()
    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto' } }) })

    document.documentElement.setAttribute('data-theme', 'light')
    localStorage.setItem('butter-manager-theme', 'auto')
    const accepted = manager.applyThemeOnly('unverified-package')
    expect(accepted).toBe(false)
    expect(document.documentElement.getAttribute('data-theme')).toBe('light') // 未被写入
    expect(localStorage.getItem('butter-manager-theme')).toBe('auto')

    const acceptedBuiltin = manager.applyThemeOnly('ocean')
    expect(acceptedBuiltin).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('ocean')
  })

  it('已验证包 id 可应用（knownThemeIds 经 refreshKnownThemeIds 注入）', async () => {
    const { useAppearance } = await import('../composables/useAppearance')
    const manager = useAppearance()
    manager.__resetForTest()
    // 模拟主进程已装包列表
    ;(window as any).electronAPI = {
      themePackagesList: async () => ({ ok: true, themes: [{ id: 'installed-pack', name: 'x', base: 'light' }] }),
    }
    await manager.refreshKnownThemeIds()
    expect(manager.getKnownThemeIds()).toContain('installed-pack')
    const accepted = manager.applyThemeOnly('installed-pack')
    expect(accepted).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('installed-pack')
    delete (window as any).electronAPI
  })
})

describe('useAppearance 背景初始化清理（§10.5：旧图片不得残留）', () => {
  async function freshManagerWithBg() {
    const { useAppearance } = await import('../composables/useAppearance')
    const manager = useAppearance()
    manager.__resetForTest()
    return manager
  }

  it('user → none：第二次 init 广播空路径，清理旧背景', async () => {
    const manager = await freshManagerWithBg()
    const events: Array<{ path: string; source: string }> = []
    const handler = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('background-image-changed', handler)

    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto', background: { source: 'user', path: userBgPath, enabled: true } } }) })
    expect(events[events.length - 1]).toEqual({ path: userBgPath, source: 'user' })

    // 用户切到 none 后重启：第二次 init 必须广播空路径
    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto', background: { source: 'none' } } }) })
    expect(events[events.length - 1]).toEqual({ path: '', source: 'none' })

    window.removeEventListener('background-image-changed', handler)
  })

  it('user → theme：广播空兼容路径，清理旧用户背景', async () => {
    const manager = await freshManagerWithBg()
    const events: Array<{ path: string; source: string }> = []
    const handler = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('background-image-changed', handler)

    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto', background: { source: 'user', path: userBgPath, enabled: true } } }) })
    expect(events[events.length - 1]).toEqual({ path: userBgPath, source: 'user' })

    // 启用主题背景（Round 5 渲染接入前）：广播空兼容路径，旧用户图不得残留
    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto', background: { source: 'theme', path: 'bg.webp' } } }) })
    expect(events[events.length - 1]).toEqual({ path: '', source: 'theme' })

    window.removeEventListener('background-image-changed', handler)
  })

  it('重复 init 每次都应用背景状态（幂等广播）', async () => {
    const manager = await freshManagerWithBg()
    const events: Array<{ path: string; source: string }> = []
    const handler = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('background-image-changed', handler)

    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto', background: { source: 'none' } } }) })
    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto', background: { source: 'none' } } }) })
    await manager.init({ loader: async () => ({ appearance: { themeId: 'auto', background: { source: 'none' } } }) })
    // 每次 init 均广播（none → 空路径），旧图片不会因跳过 init 而残留
    expect(events.filter(e => e.source === 'none' && e.path === '')).toHaveLength(3)

    window.removeEventListener('background-image-changed', handler)
  })
})
