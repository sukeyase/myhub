/**
 * Round 5A · B3 — 主题资产响应式消费层（useThemeAssets）测试
 *
 * - mock appearanceManager（getAppearance / onAppearanceChanged），不调用真实设置保存、
 *   Electron IPC 或数据库；不访问 SaveData / database.db。
 * - 验证引用计数租约、监听器生命周期、响应式接口、SSR / 初始化前 / 注册失败、
 *   reset 与 vi.resetModules 隔离。
 * - 无网络、无时间、无随机顺序依赖；所有断言确定性。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { computed, effectScope, ref } from 'vue'
import { hasThemeAsset } from '../../utils/themeAssetIndex'
import {
  acquireThemeAssets,
  getThemePack,
  getThemePackRef,
  useThemeAppMark,
  useThemeCover,
  useThemeEmptyState,
  useThemePack,
  __resetThemeAssetsForTest,
} from '../../composables/themeAssets/useThemeAssets'

type AppearanceDetail = Record<string, unknown>

const fake = vi.hoisted(() => {
  const handlers = new Set<(detail: AppearanceDetail) => void>()
  const unsubscribes: Array<ReturnType<typeof vi.fn>> = []
  const manager = {
    getAppearance: vi.fn((): { themeId?: unknown } | null => null),
    onAppearanceChanged: vi.fn(
      (cb: (detail: AppearanceDetail) => void): (() => void) | undefined => {
        handlers.add(cb)
        const un = vi.fn(() => {
          handlers.delete(cb)
        })
        unsubscribes.push(un)
        return un
      },
    ),
    __resetForTest: vi.fn(),
  }
  const emit = (detail: AppearanceDetail): void => {
    for (const cb of [...handlers]) cb(detail)
  }
  return { manager, handlers, unsubscribes, emit }
})

vi.mock('../../composables/useAppearance', () => ({
  __esModule: true,
  default: fake.manager,
  useAppearance: () => fake.manager,
}))

beforeEach(() => {
  __resetThemeAssetsForTest()
  fake.handlers.clear()
  fake.unsubscribes.length = 0
  fake.manager.getAppearance.mockReset()
  fake.manager.getAppearance.mockImplementation(() => null)
  fake.manager.onAppearanceChanged.mockReset()
  fake.manager.onAppearanceChanged.mockImplementation(
    (cb: (detail: AppearanceDetail) => void): (() => void) | undefined => {
      fake.handlers.add(cb)
      const un = vi.fn(() => {
        fake.handlers.delete(cb)
      })
      fake.unsubscribes.push(un)
      return un
    },
  )
})

describe('theme asset reactivity — 主题状态与租约', () => {
  it('默认主题为 a（未 acquire 前）', () => {
    expect(getThemePack()).toBe('a')
    expect(fake.handlers.size).toBe(0)
  })

  it('首次 acquire 从当前 appearance 播种', () => {
    fake.manager.getAppearance.mockReturnValue({ themeId: 'd' })
    const release = acquireThemeAssets()
    expect(getThemePack()).toBe('d')
    release()
  })

  it('A/B/D 大小写输入规范化', () => {
    for (const [input, expected] of [['B', 'b'], ['D', 'd'], ['b', 'b'], ['A', 'a']] as const) {
      fake.manager.getAppearance.mockReturnValue({ themeId: input })
      const release = acquireThemeAssets()
      expect(getThemePack(), `输入 ${input}`).toBe(expected)
      release()
    }
  })

  it('非法 / legacy / auto / 自定义主题回退 a', () => {
    for (const bad of ['evil', 'custom-ocean', 'auto', 'light', 'dark', 'ukiyoe', 'chinese', 'forest', 'ocean', 'cream', '']) {
      fake.manager.getAppearance.mockReturnValue({ themeId: bad })
      const release = acquireThemeAssets()
      expect(getThemePack(), `输入 ${bad}`).toBe('a')
      release()
    }
    fake.manager.getAppearance.mockReturnValue({ themeId: 42 })
    const release = acquireThemeAssets()
    expect(getThemePack()).toBe('a')
    release()
  })

  it('多个消费者只注册一个监听器', () => {
    const r1 = acquireThemeAssets()
    const r2 = acquireThemeAssets()
    const r3 = acquireThemeAssets()
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1)
    expect(fake.handlers.size).toBe(1)
    r1()
    r2()
    r3()
  })

  it('第一个消费者释放后监听仍存在，其他消费者继续接收主题变化', () => {
    const r1 = acquireThemeAssets()
    const r2 = acquireThemeAssets()
    r1()
    expect(fake.handlers.size).toBe(1)
    fake.emit({ themeId: 'b' })
    expect(getThemePack()).toBe('b')
    r2()
    expect(fake.handlers.size).toBe(0)
  })

  it('最后一个消费者释放后 unsubscribe 恰好一次', () => {
    const r1 = acquireThemeAssets()
    const r2 = acquireThemeAssets()
    r1()
    r2()
    expect(fake.unsubscribes).toHaveLength(1)
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)
    expect(fake.handlers.size).toBe(0)
  })

  it('disposer 幂等：重复调用只释放一次', () => {
    const r1 = acquireThemeAssets()
    const r2 = acquireThemeAssets()
    r1()
    r1() // 幂等：不提前触发清理
    expect(fake.handlers.size).toBe(1)
    r2()
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)
  })

  it('consumerCount 不会变成负数', () => {
    const r = acquireThemeAssets()
    r()
    r()
    r()
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)
    // 计数未卡在负数：重新 acquire 能正常注册监听
    fake.manager.onAppearanceChanged.mockClear()
    const r2 = acquireThemeAssets()
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1)
    expect(getThemePack()).toBe('a')
    r2()
  })

  it('重新 acquire 读取最新 appearance，不沿用过期状态', () => {
    fake.manager.getAppearance.mockReturnValue({ themeId: 'a' })
    const r1 = acquireThemeAssets()
    expect(getThemePack()).toBe('a')
    r1()
    fake.manager.getAppearance.mockReturnValue({ themeId: 'd' })
    const r2 = acquireThemeAssets()
    expect(getThemePack()).toBe('d')
    r2()
  })

  it('getAppearance 返回 null 时回退 a', () => {
    fake.manager.getAppearance.mockReturnValue(null)
    const release = acquireThemeAssets()
    expect(getThemePack()).toBe('a')
    release()
  })

  it('appearance-changed 事件更新主题 ref', () => {
    const release = acquireThemeAssets()
    expect(getThemePack()).toBe('a')
    fake.emit({ themeId: 'b' })
    expect(getThemePack()).toBe('b')
    fake.emit({ themeId: 'd' })
    expect(getThemePack()).toBe('d')
    fake.emit({ themeId: 'light' })
    expect(getThemePack()).toBe('a')
    release()
  })

  it('初始化完成后事件可从 a 自愈为 b / d', () => {
    fake.manager.getAppearance.mockReturnValue(null) // 初始化前
    const release = acquireThemeAssets()
    expect(getThemePack()).toBe('a')
    fake.emit({ themeId: 'b' })
    expect(getThemePack()).toBe('b')
    fake.emit({ themeId: 'd' })
    expect(getThemePack()).toBe('d')
    release()
  })
})

describe('theme asset reactivity — 响应式接口', () => {
  it('getThemePackRef 为只读，无法修改内部主题', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const release = acquireThemeAssets()
    const refPack = getThemePackRef()
    ;(refPack as unknown as { value: string }).value = 'd'
    expect(getThemePack()).toBe('a')
    expect(getThemePackRef().value).toBe('a')
    release()
    warn.mockRestore()
  })

  it('useThemePack 在 effectScope 销毁时自动释放租约', () => {
    const scope = effectScope()
    scope.run(() => {
      useThemePack()
    })
    expect(fake.handlers.size).toBe(1)
    scope.stop()
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)
  })

  it('多个 effectScope 共享同一个监听器', () => {
    const s1 = effectScope()
    const s2 = effectScope()
    s1.run(() => useThemePack())
    s2.run(() => useThemePack())
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1)
    expect(fake.handlers.size).toBe(1)
    s1.stop()
    expect(fake.handlers.size).toBe(1) // s2 仍持有
    fake.emit({ themeId: 'b' })
    expect(getThemePack()).toBe('b')
    s2.stop()
    expect(fake.handlers.size).toBe(0)
  })

  it('useThemeCover 随主题切换即时更新', () => {
    fake.manager.getAppearance.mockReturnValue({ themeId: 'a' })
    const scope = effectScope()
    scope.run(() => {
      const cover = useThemeCover('game')
      expect(cover.value).toBe('themes/a/covers/game.svg')
      fake.emit({ themeId: 'b' })
      expect(cover.value).toBe('themes/b/covers/game.svg')
      fake.emit({ themeId: 'd' })
      expect(cover.value).toBe('themes/d/covers/game.svg')
    })
    scope.stop()
  })

  it('useThemeCover 支持响应式资源类型（ref / computed / getter）', () => {
    const scope = effectScope()
    scope.run(() => {
      const type = ref('game')
      const cover = useThemeCover(type)
      expect(cover.value).toBe('themes/a/covers/game.svg')
      type.value = 'anime'
      expect(cover.value).toBe('themes/a/covers/anime.svg')
      type.value = 'movie'
      expect(cover.value).toBe('themes/a/covers/video.svg')

      const computedType = computed(() => (type.value === 'movie' ? 'audioFolder' : 'novel'))
      const cover2 = useThemeCover(computedType)
      expect(cover2.value).toBe('themes/a/covers/audio.svg')

      const getterCover = useThemeCover(() => 'website')
      expect(getterCover.value).toBe('themes/a/covers/website.svg')
    })
    scope.stop()
  })

  it('useThemeEmptyState 随主题切换更新', () => {
    const scope = effectScope()
    scope.run(() => {
      const es = useThemeEmptyState('search')
      expect(es.value).toBe('themes/a/empty-states/empty-search.svg')
      fake.emit({ themeId: 'd' })
      expect(es.value).toBe('themes/d/empty-states/no-results.svg')
    })
    scope.stop()
  })

  it('useThemeEmptyState 非法语义返回 null', () => {
    const scope = effectScope()
    scope.run(() => {
      const es1 = useThemeEmptyState('not-a-semantic')
      expect(es1.value).toBeNull()
      const es2 = useThemeEmptyState('../../evil')
      expect(es2.value).toBeNull()
      const es3 = useThemeEmptyState(null)
      expect(es3.value).toBeNull()
    })
    scope.stop()
  })

  it('useThemeAppMark 随主题切换更新', () => {
    const scope = effectScope()
    scope.run(() => {
      const mark = useThemeAppMark()
      expect(mark.value).toBe('themes/a/brand/app-mark.svg')
      fake.emit({ themeId: 'b' })
      expect(mark.value).toBe('themes/b/app-mark.svg')
      fake.emit({ themeId: 'd' })
      expect(mark.value).toBe('themes/d/logo/app-mark.svg')
    })
    scope.stop()
  })

  it('返回的封面 / 空状态 / App mark 路径全部命中冻结索引', () => {
    const scope = effectScope()
    scope.run(() => {
      const cover = useThemeCover('game')
      const es = useThemeEmptyState('library')
      const mark = useThemeAppMark()
      for (const pack of ['a', 'b', 'd']) {
        fake.emit({ themeId: pack })
        expect(hasThemeAsset(cover.value)).toBe(true)
        expect(hasThemeAsset(es.value as string)).toBe(true)
        expect(hasThemeAsset(mark.value as string)).toBe(true)
      }
    })
    scope.stop()
  })

  it('返回路径不包含协议、反斜杠、盘符或路径穿越', () => {
    const scope = effectScope()
    scope.run(() => {
      const cover = useThemeCover('game')
      const es = useThemeEmptyState('library')
      const mark = useThemeAppMark()
      for (const pack of ['a', 'b', 'd']) {
        fake.emit({ themeId: pack })
        for (const p of [cover.value, es.value as string, mark.value as string]) {
          expect(p.includes(':')).toBe(false)
          expect(p.includes('\\')).toBe(false)
          expect(p.startsWith('/')).toBe(false)
          expect(p.includes('..')).toBe(false)
        }
      }
    })
    scope.stop()
  })

  it('useThemePack 在无 effectScope 时不先注册监听器并抛固定错误', () => {
    expect(() => useThemePack()).toThrow('useThemePack must be called within an active Vue effect scope')
    expect(fake.manager.onAppearanceChanged).not.toHaveBeenCalled()
    expect(getThemePack()).toBe('a')
    expect(fake.handlers.size).toBe(0)
  })

  it('useThemeCover / useThemeEmptyState / useThemeAppMark 在 effectScope 中行为不变，scope 外抛固定错误', () => {
    const scope = effectScope()
    scope.run(() => {
      const cover = useThemeCover('game')
      const es = useThemeEmptyState('library')
      const mark = useThemeAppMark()
      expect(cover.value).toBe('themes/a/covers/game.svg')
      expect(es.value).toBe('themes/a/empty-states/empty-library.svg')
      expect(mark.value).toBe('themes/a/brand/app-mark.svg')
    })
    expect(fake.handlers.size).toBe(1)
    scope.stop()
    expect(fake.handlers.size).toBe(0)
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1)
    // scope 外调用资源接口 → useThemePack 先抛固定错误，不注册新监听
    expect(() => useThemeCover('game')).toThrow(/active Vue effect scope/)
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1)
  })
})

describe('theme asset reactivity — 特殊环境', () => {
  it('SSR / window 不存在时不抛错，只播种不注册', () => {
    const savedWindow = (globalThis as any).window
    try {
      Object.defineProperty(globalThis, 'window', { value: undefined, configurable: true })
      fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
      const release = acquireThemeAssets()
      expect(getThemePack()).toBe('b')
      expect(fake.manager.onAppearanceChanged).not.toHaveBeenCalled()
      release()
      release() // 重复释放安全
    } finally {
      Object.defineProperty(globalThis, 'window', { value: savedWindow, configurable: true })
    }
  })

  it('onAppearanceChanged 注册失败时 fail-soft（不抛错，播种仍生效）', () => {
    fake.manager.getAppearance.mockReturnValue({ themeId: 'd' })
    fake.manager.onAppearanceChanged.mockReturnValue(undefined as unknown as () => void)
    const release = acquireThemeAssets()
    expect(getThemePack()).toBe('d')
    expect(() => acquireThemeAssets()).not.toThrow()
    release()
  })
})

describe('theme asset reactivity — 注册与清理异常', () => {
  it('onAppearanceChanged 返回 undefined 时，多个消费者只调用一次注册', () => {
    fake.manager.onAppearanceChanged.mockReturnValue(undefined as unknown as () => void)
    const r1 = acquireThemeAssets()
    const r2 = acquireThemeAssets()
    const r3 = acquireThemeAssets()
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1)
    r1()
    r2()
    r3()
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1)
  })

  it('onAppearanceChanged 抛错时 acquire 不抛错，主题播种仍生效', () => {
    fake.manager.getAppearance.mockReturnValue({ themeId: 'd' })
    fake.manager.onAppearanceChanged.mockImplementation(() => {
      throw new Error('register boom')
    })
    const release = acquireThemeAssets()
    expect(getThemePack()).toBe('d')
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1)
    release()
  })

  it('注册抛错后两个消费者正常释放，随后新 acquire 重新播种并重新尝试注册一次', () => {
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    fake.manager.onAppearanceChanged.mockImplementation(() => {
      throw new Error('register boom')
    })
    const r1 = acquireThemeAssets()
    const r2 = acquireThemeAssets()
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1) // 只尝试一次
    r1()
    r2()
    // 释放后状态归零，新生命周期重新播种 + 重新尝试注册
    fake.manager.onAppearanceChanged.mockClear()
    fake.manager.getAppearance.mockReturnValue({ themeId: 'd' })
    const r3 = acquireThemeAssets()
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1)
    expect(getThemePack()).toBe('d')
    r3()
  })

  it('unsubscribe 抛错时 disposer 不向外抛错', () => {
    fake.manager.onAppearanceChanged.mockImplementation(
      (cb: (detail: AppearanceDetail) => void): (() => void) | undefined => {
        fake.handlers.add(cb)
        return () => {
          fake.handlers.delete(cb)
          throw new Error('unsub boom')
        }
      },
    )
    const r1 = acquireThemeAssets()
    const r2 = acquireThemeAssets()
    expect(() => {
      r1()
      r2()
    }).not.toThrow()
    expect(fake.handlers.size).toBe(0)
  })

  it('unsubscribe 抛错后状态完全归零，下一次 acquire 正常', () => {
    // 第一次：unsubscribe 抛错
    fake.manager.onAppearanceChanged.mockImplementation(
      (cb: (detail: AppearanceDetail) => void): (() => void) | undefined => {
        fake.handlers.add(cb)
        return () => {
          fake.handlers.delete(cb)
          throw new Error('unsub boom')
        }
      },
    )
    const r1 = acquireThemeAssets()
    r1() // 内部清理抛错但被吞，状态在 finally 中归零
    expect(fake.handlers.size).toBe(0)
    // 恢复默认注册，第二次 acquire 正常
    fake.manager.onAppearanceChanged.mockImplementation(
      (cb: (detail: AppearanceDetail) => void): (() => void) | undefined => {
        fake.handlers.add(cb)
        const un = vi.fn(() => {
          fake.handlers.delete(cb)
        })
        fake.unsubscribes.push(un)
        return un
      },
    )
    fake.manager.getAppearance.mockReturnValue({ themeId: 'd' })
    const r2 = acquireThemeAssets()
    expect(getThemePack()).toBe('d')
    expect(fake.handlers.size).toBe(1)
    r2()
    expect(fake.handlers.size).toBe(0)
  })
})

describe('theme asset reactivity — reset 与模块隔离', () => {
  it('__resetThemeAssetsForTest 清理监听器与全部状态', () => {
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    const release = acquireThemeAssets()
    expect(getThemePack()).toBe('b')
    fake.emit({ themeId: 'd' })
    expect(getThemePack()).toBe('d')
    expect(fake.handlers.size).toBe(1)
    __resetThemeAssetsForTest()
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)
    expect(getThemePack()).toBe('a')
    // 重置后再 acquire 重新播种
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    const release2 = acquireThemeAssets()
    expect(getThemePack()).toBe('b')
    release2()
  })

  it('__resetThemeAssetsForTest 重复调用安全', () => {
    const release = acquireThemeAssets()
    __resetThemeAssetsForTest()
    __resetThemeAssetsForTest()
    expect(getThemePack()).toBe('a')
    expect(fake.handlers.size).toBe(0)
    release()
  })

  it('reset 前的旧 disposer 不影响 reset 后的新消费者与新监听器', () => {
    fake.manager.getAppearance.mockReturnValue({ themeId: 'b' })
    const oldRelease = acquireThemeAssets()
    expect(fake.handlers.size).toBe(1)
    __resetThemeAssetsForTest()
    expect(fake.handlers.size).toBe(0)
    fake.manager.getAppearance.mockReturnValue({ themeId: 'd' })
    const newRelease = acquireThemeAssets()
    expect(getThemePack()).toBe('d')
    expect(fake.handlers.size).toBe(1) // 新监听器
    oldRelease() // 旧 generation disposer：不影响新消费者
    expect(getThemePack()).toBe('d')
    expect(fake.handlers.size).toBe(1) // 新监听器仍存在
    newRelease()
    expect(fake.handlers.size).toBe(0)
  })

  it('多个 reset 前的旧 disposer 均不能影响新 generation', () => {
    const oldA = acquireThemeAssets()
    const oldB = acquireThemeAssets()
    __resetThemeAssetsForTest()
    const newC = acquireThemeAssets()
    const newD = acquireThemeAssets()
    expect(fake.handlers.size).toBe(1)
    oldA()
    oldB()
    expect(fake.handlers.size).toBe(1) // 旧 disposer 无副作用
    newC()
    expect(fake.handlers.size).toBe(1) // newD 仍在
    newD()
    expect(fake.handlers.size).toBe(0)
  })

  it('vi.resetModules 后不得遗留旧监听器（新模块实例全新计数）', async () => {
    const release = acquireThemeAssets()
    expect(fake.handlers.size).toBe(1)
    release()
    __resetThemeAssetsForTest()
    expect(fake.handlers.size).toBe(0)

    fake.manager.getAppearance.mockClear()
    fake.manager.onAppearanceChanged.mockClear()
    fake.unsubscribes.length = 0
    vi.resetModules()
    const fresh = await import('../../composables/themeAssets/useThemeAssets')
    fresh.__resetThemeAssetsForTest()
    fake.manager.getAppearance.mockReturnValue({ themeId: 'd' })
    const release2 = fresh.acquireThemeAssets()
    expect(fake.handlers.size).toBe(1) // 只有新模块实例的监听器
    expect(fresh.getThemePack()).toBe('d')
    release2()
    fresh.__resetThemeAssetsForTest()
    expect(fake.handlers.size).toBe(0)
  })

  it('appearanceManager 已被 mock（不触碰真实设置 / IPC / 数据库）', () => {
    expect(vi.isMockFunction(fake.manager.getAppearance)).toBe(true)
    expect(vi.isMockFunction(fake.manager.onAppearanceChanged)).toBe(true)
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(0)
    // 本测试文件不访问 SaveData / database.db（见文件头约束声明），无网络 / 时间 / 随机依赖
  })
})
