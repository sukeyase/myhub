import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { compile as compileSass } from 'sass'
import postcss from 'postcss'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import FunUI, { FunStatistic } from '../fun-ui'
import UserView from '../pages/UserView.vue'
import StatisticsView from '../pages/user/StatisticsView.vue'
import i18n from '../locales'

const mockSaveManager = vi.hoisted(() => ({
  loadUserProfile: vi.fn(),
  saveUserProfile: vi.fn(),
  getUsageTimeSnapshot: vi.fn(),
  loadGames: vi.fn(),
  loadImages: vi.fn(),
  loadVideos: vi.fn(),
  loadNovels: vi.fn(),
  loadWebsites: vi.fn(),
  loadAudios: vi.fn(),
}))

vi.mock('../utils/SaveManager.ts', () => ({ default: mockSaveManager }))

const statisticsPath = resolve(process.cwd(), 'src/pages/user/StatisticsView.vue')
const userViewPath = resolve(process.cwd(), 'src/pages/UserView.vue')
const statisticsSource = readFileSync(statisticsPath, 'utf8')
const userViewSource = readFileSync(userViewPath, 'utf8')
const parsedStatistics = parse(statisticsSource, { filename: statisticsPath })
const parsedUserView = parse(userViewSource, { filename: userViewPath })

if (parsedStatistics.errors.length > 0) throw parsedStatistics.errors[0]
if (parsedUserView.errors.length > 0) throw parsedUserView.errors[0]

const statisticsStyleBlock = parsedStatistics.descriptor.styles.find((style) => style.scoped)
const userViewStyleBlock = parsedUserView.descriptor.styles.find((style) => style.scoped)
if (!statisticsStyleBlock) throw new Error('StatisticsView.vue scoped style block is missing')
if (!userViewStyleBlock) throw new Error('UserView.vue scoped style block is missing')

const statisticsScopeId = (StatisticsView as unknown as { __scopeId?: string }).__scopeId
const userViewScopeId = (UserView as unknown as { __scopeId?: string }).__scopeId
if (!statisticsScopeId) throw new Error('Vite did not attach the StatisticsView scope id')
if (!userViewScopeId) throw new Error('Vite did not attach the UserView scope id')

const compiledStatisticsStyle = compileStyle({
  filename: statisticsPath,
  id: statisticsScopeId,
  source: statisticsStyleBlock.content,
  scoped: true,
})
const compiledUserViewStyle = compileStyle({
  filename: userViewPath,
  id: userViewScopeId,
  source: userViewStyleBlock.content,
  scoped: true,
})
if (compiledStatisticsStyle.errors.length > 0) throw compiledStatisticsStyle.errors[0]
if (compiledUserViewStyle.errors.length > 0) throw compiledUserViewStyle.errors[0]

const globalThemeSourcePaths = [
  'src/styles/base/variables.css',
  'src/styles/base/tokens.css',
  'src/styles/themes/dark.css',
  'src/styles/themes/legacy.css',
  'src/styles/themes/custom.css',
  'src/styles/themes/abd.css',
]
const resetStylesPath = resolve(process.cwd(), 'src/styles/base/reset.scss')
const compiledResetStyle = compileSass(resetStylesPath).css
const globalThemeStyles = [
  ...globalThemeSourcePaths.map((path) => readFileSync(resolve(process.cwd(), path), 'utf8')),
  compiledResetStyle,
  readFileSync(resolve(process.cwd(), 'src/styles/base/art-typography.css'), 'utf8'),
]

const RouterHost = defineComponent({
  name: 'StatisticsRouteHost',
  setup: () => () => h(RouterView),
})
const RouteStub = defineComponent({
  name: 'StatisticsSiblingRoute',
  setup: () => () => h('div', { 'data-statistics-sibling-route': '' }),
})

type FixtureGlobalRestore = { theme: boolean; api: boolean }
type ActiveFixture = {
  dispose: () => Promise<void>
  relinquishGlobalRestore: (restored: FixtureGlobalRestore) => void
}

const activeFixtures: ActiveFixture[] = []
const installedStyles: HTMLStyleElement[] = []
const pendingFixtureCleanupErrors: unknown[] = []
let previousLocale: typeof i18n.global.locale.value = i18n.global.locale.value

function appendFixtureStyle(name: string, css: string): HTMLStyleElement {
  const node = document.createElement('style')
  node.dataset.statisticsFixture = name
  node.textContent = css
  document.head.append(node)
  installedStyles.push(node)
  return node
}

function samePropertyDescriptor(
  actual: PropertyDescriptor | undefined,
  expected: PropertyDescriptor | undefined,
): boolean {
  if (!actual || !expected) return actual === expected
  return actual.configurable === expected.configurable
    && actual.enumerable === expected.enumerable
    && actual.value === expected.value
    && actual.writable === expected.writable
    && actual.get === expected.get
    && actual.set === expected.set
}

function restoreOwnPropertyDescriptor(target: object, key: PropertyKey, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor)
    return
  }

  const deleted = Reflect.deleteProperty(target, key)
  if (!deleted && Object.prototype.hasOwnProperty.call(target, key)) {
    throw new Error(`Could not remove owned property ${String(key)}`)
  }
}

function localIso(year: number, month: number, day: number, hour: number, minute: number, second: number): string {
  return new Date(year, month - 1, day, hour, minute, second).toISOString()
}

function makeUserProfile() {
  return {
    name: 'synthetic-user',
    joinDate: localIso(2026, 9, 1, 8, 30, 0),
    loginHistory: [
      localIso(2026, 10, 1, 9, 0, 0),
      localIso(2026, 9, 30, 20, 10, 0),
    ],
    checkInDays: ['2026-10-01', '2026-09-30', '2026-09-29'],
    totalUsageTime: 43200,
  }
}

function makePageData() {
  return {
    games: [
      { folderSize: 1024, playCount: 1, playTime: 3600 },
      { folderSize: 2048, playCount: 0, playTime: 300 },
    ],
    images: [{ clickCount: 1 }, { clickCount: 3 }],
    videos: [{ clickCount: 2 }, { clickCount: 4 }],
    'anime-series': [{ clickCount: 1 }],
    novels: [{ clickCount: 0 }],
    websites: [{ clickCount: 1 }, { clickCount: 2 }],
    audio: [{ clickCount: 2 }],
  }
}

function makeMonthlyData() {
  return {
    games: [{ addedDate: localIso(2026, 10, 1, 10, 0, 0) }],
    images: [{ addedDate: localIso(2026, 9, 30, 10, 0, 0) }],
    videos: [{ addedDate: localIso(2026, 10, 2, 10, 0, 0) }],
    novels: [{ addedDate: localIso(2026, 10, 3, 10, 0, 0) }],
    websites: [],
    audios: [],
  }
}

function setupMocks() {
  const monthly = makeMonthlyData()
  mockSaveManager.loadUserProfile.mockImplementation(async () => makeUserProfile())
  mockSaveManager.saveUserProfile.mockResolvedValue(undefined)
  mockSaveManager.getUsageTimeSnapshot.mockResolvedValue({ sessionSeconds: 1800, totalSeconds: 45000 })
  mockSaveManager.loadGames.mockResolvedValue(monthly.games)
  mockSaveManager.loadImages.mockResolvedValue(monthly.images)
  mockSaveManager.loadVideos.mockResolvedValue(monthly.videos)
  mockSaveManager.loadNovels.mockResolvedValue(monthly.novels)
  mockSaveManager.loadWebsites.mockResolvedValue(monthly.websites)
  mockSaveManager.loadAudios.mockResolvedValue(monthly.audios)
}

function deferred<T>() {
  let resolvePromise!: (value: T) => void
  let settled = false
  const promise = new Promise<T>((resolveDeferred) => {
    resolvePromise = resolveDeferred
  })
  return {
    promise,
    resolve(value: T) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
    get settled() {
      return settled
    },
  }
}

async function mountStatistics(theme = 'a') {
  const previousTheme = document.documentElement.getAttribute('data-theme')
  const previousColorScheme = document.documentElement.getAttribute('data-color-scheme')
  const previousApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const existingAppRoot = document.querySelector('#app')
  const mountHost = document.createElement('div')
  const fixtureStyles: HTMLStyleElement[] = []
  let wrapper: ReturnType<typeof mount> | undefined
  let cleanupComplete = false
  let themeRestoreComplete = false
  let apiRestoreComplete = false

  if (previousApiDescriptor && previousApiDescriptor.configurable === false) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }

  const pageData = makePageData()
  const electronApi = {
    sqliteGetPageData: vi.fn(async (pageId: string) => ({
      ok: true,
      data: pageData[pageId as keyof ReturnType<typeof makePageData>] ?? [],
    })),
  }

  const relinquishGlobalRestore = (restored: FixtureGlobalRestore) => {
    if (restored.theme) themeRestoreComplete = true
    if (restored.api) apiRestoreComplete = true
  }

  const dispose = async () => {
    if (cleanupComplete) return

    const cleanupErrors: unknown[] = []
    const attemptCleanup = async (action: () => unknown) => {
      try {
        await action()
      } catch (error) {
        cleanupErrors.push(error)
      }
    }

    if (wrapper) {
      await attemptCleanup(() => {
        wrapper?.unmount()
        wrapper = undefined
      })
    }

    for (const style of [...fixtureStyles].reverse()) {
      await attemptCleanup(() => style.remove())
    }
    for (let i = installedStyles.length - 1; i >= 0; i -= 1) {
      if (fixtureStyles.includes(installedStyles[i]) && !installedStyles[i].isConnected) {
        installedStyles.splice(i, 1)
      }
    }

    await attemptCleanup(() => mountHost.remove())
    if (!themeRestoreComplete) {
      await attemptCleanup(() => {
        if (previousTheme === null) document.documentElement.removeAttribute('data-theme')
        else document.documentElement.setAttribute('data-theme', previousTheme)

        const themeRestored = previousTheme === null
          ? !document.documentElement.hasAttribute('data-theme')
          : document.documentElement.getAttribute('data-theme') === previousTheme
        if (previousColorScheme === null) document.documentElement.removeAttribute('data-color-scheme')
        else document.documentElement.setAttribute('data-color-scheme', previousColorScheme)
        const colorSchemeRestored = previousColorScheme === null
          ? !document.documentElement.hasAttribute('data-color-scheme')
          : document.documentElement.getAttribute('data-color-scheme') === previousColorScheme
        if (!themeRestored) throw new Error('Could not restore the fixture theme attribute')
        if (!colorSchemeRestored) throw new Error('Could not restore the fixture color-scheme attribute')
        themeRestoreComplete = true
      })
    }
    if (!apiRestoreComplete) {
      await attemptCleanup(() => {
        restoreOwnPropertyDescriptor(window, 'electronAPI', previousApiDescriptor)
        if (!samePropertyDescriptor(
          Object.getOwnPropertyDescriptor(window, 'electronAPI'),
          previousApiDescriptor,
        )) {
          throw new Error('Could not restore the fixture electronAPI descriptor')
        }
        apiRestoreComplete = true
      })
    }
    await attemptCleanup(() => flushPromises())

    cleanupComplete = !wrapper
      && fixtureStyles.every((style) => !style.isConnected)
      && mountHost.parentNode === null
      && themeRestoreComplete
      && apiRestoreComplete

    if (cleanupComplete) {
      const fixtureIndex = activeFixtures.findIndex((fixture) => fixture.dispose === dispose)
      if (fixtureIndex >= 0) activeFixtures.splice(fixtureIndex, 1)
    } else if (cleanupErrors.length === 0) {
      cleanupErrors.push(new Error('Statistics fixture still owns mounted resources after cleanup'))
    }

    if (cleanupErrors.length > 0) throw cleanupErrors[0]
  }

  activeFixtures.push({ dispose, relinquishGlobalRestore })

  try {
    document.documentElement.setAttribute('data-theme', theme)
    if (theme === 'b') document.documentElement.setAttribute('data-color-scheme', 'light')
    for (const [index, css] of globalThemeStyles.entries()) {
      fixtureStyles.push(appendFixtureStyle('global-' + index, css))
    }
    fixtureStyles.push(appendFixtureStyle('user-view', compiledUserViewStyle.code))
    fixtureStyles.push(appendFixtureStyle('statistics-view', compiledStatisticsStyle.code))

    if (existingAppRoot) existingAppRoot.append(mountHost)
    else {
      mountHost.id = 'app'
      document.body.append(mountHost)
    }

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: electronApi,
    })

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{
        path: '/users',
        component: UserView,
        children: [
          { path: 'profile', name: 'users-profile', component: RouteStub },
          { path: 'achievements', name: 'users-achievements', component: RouteStub },
          { path: 'statistics', name: 'users-statistics', component: StatisticsView },
        ],
      }],
    })

    await router.push({ name: 'users-statistics' })
    await router.isReady()

    wrapper = mount(RouterHost, {
      attachTo: mountHost,
      global: { plugins: [router, FunUI] },
    })
    await flushPromises()

    return { wrapper, router, dispose, mountHost, electronApi }
  } catch (error) {
    try {
      await dispose()
    } catch (cleanupError) {
      pendingFixtureCleanupErrors.push(cleanupError)
    }
    throw error
  }
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 9, 1, 12, 0, 0))
  vi.resetAllMocks()
  setupMocks()
})

afterEach(async () => {
  const cleanupErrors: unknown[] = pendingFixtureCleanupErrors.splice(0)
  const attemptCleanup = async (action: () => unknown) => {
    try {
      await action()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  for (const fixture of [...activeFixtures].reverse()) {
    await attemptCleanup(() => fixture.dispose())
  }
  for (const style of [...installedStyles].reverse()) {
    await attemptCleanup(() => style.remove())
    if (!style.isConnected) {
      const styleIndex = installedStyles.indexOf(style)
      if (styleIndex >= 0) installedStyles.splice(styleIndex, 1)
    }
  }
  await attemptCleanup(() => vi.useRealTimers())
  await attemptCleanup(() => vi.resetAllMocks())
  await attemptCleanup(() => { i18n.global.locale.value = previousLocale })

  if (cleanupErrors.length > 0) throw cleanupErrors[0]
})

describe('StatisticsView presentation contract', () => {
  it('renders the five existing time fields from the real component computations', async () => {
    const { wrapper, router } = await mountStatistics()

    expect(router.currentRoute.value.name).toBe('users-statistics')
    expect(wrapper.find('.user-nav-item.active').text()).toBe('统计')
    expect(wrapper.findAll('.grm-desktop-statistics__time-row')).toHaveLength(5)
    expect(wrapper.findAll('.grm-desktop-statistics__time-label').map((node) => node.text())).toEqual([
      '第一次使用时间',
      '本次登录时间',
      '上一次登录时间',
      '总使用时长',
      '本次会话时长',
    ])
    expect(wrapper.findAll('.grm-desktop-statistics__time-value').map((node) => node.text())).toEqual([
      '2026年09月01日 08:30:00',
      '2026年10月01日 09:00:00',
      '2026年09月30日 20:10:00',
      '12小时30分0秒',
      '30分0秒',
    ])
    expect(mockSaveManager.loadUserProfile).toHaveBeenCalledTimes(2)
    expect(mockSaveManager.saveUserProfile).toHaveBeenCalledTimes(1)
  })

  it('keeps all 42 calendar days read-only and leaves the monthly report on its own month', async () => {
    const { wrapper } = await mountStatistics()

    expect(wrapper.findAll('.grm-desktop-statistics__day')).toHaveLength(42)
    expect(wrapper.find('.grm-desktop-statistics__calendar-title').text()).toBe('2026年10月')
    expect(wrapper.findAll('.grm-desktop-statistics__calendar-stat').map((stat) =>
      stat.find('.grm-desktop-statistics__calendar-label').text(),
    )).toEqual(['总登录天数', '本月登录', '连续登录'])
    expect(wrapper.findAll('.grm-desktop-statistics__calendar-stat').map((stat) =>
      stat.find('.grm-desktop-statistics__calendar-number').text(),
    )).toEqual(['3', '1', '3'])
    expect(wrapper.find('.grm-desktop-statistics__calendar-grid').findAll('button')).toHaveLength(0)
    expect(wrapper.findAll('.grm-desktop-statistics__day').every((day) =>
      getComputedStyle(day.element).cursor !== 'pointer',
    )).toBe(true)

    await wrapper.get('button[aria-label="下一个月"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('.grm-desktop-statistics__calendar-title').text()).toBe('2026年11月')
    expect(wrapper.find('.grm-desktop-statistics__report-title h6').text()).toBe('2026年十月月度报告')
  })

  it('uses all seven page ids, merges anime-series into videos, and renders every real statistic component', async () => {
    const { wrapper, electronApi } = await mountStatistics()
    const pageIds = ['games', 'images', 'videos', 'anime-series', 'novels', 'websites', 'audio']
    const components = wrapper.findAllComponents(FunStatistic)

    expect(electronApi.sqliteGetPageData.mock.calls.map(([pageId]) => pageId)).toEqual(pageIds)
    expect(components).toHaveLength(20)
    expect(components.slice(0, 6).map((component) => component.props('label'))).toEqual([
      '游戏', '图片', '视频', '小说', '网站', '音频',
    ])
    expect(components.slice(0, 6).map((component) => component.props('value'))).toEqual([2, 2, 3, 1, 2, 1])
    expect(components.slice(0, 6).map((component) => component.props('icon'))).toEqual([
      'game', 'manga', 'video', 'novel', 'website', 'audio',
    ])

    const byLabel = (label: string) => components.find((component) => component.props('label') === label)
    expect(byLabel('游戏总数')?.props('value')).toBe(2)
    expect(byLabel('空间占用')?.props('value')).toBe('3KB')
    expect(byLabel('总游戏时长')?.props('value')).toBe('1小时5分钟')
    expect(byLabel('已启动游戏')?.props('value')).toBe(1)
    expect(byLabel('图片总数')?.props('value')).toBe(2)
    expect(byLabel('视频总数')?.props('value')).toBe(3)
    expect(byLabel('小说总数')?.props('value')).toBe(1)
    expect(byLabel('网站总数')?.props('value')).toBe(2)
    expect(byLabel('音频总数')?.props('value')).toBe(1)
    expect(components.every((component) => component.props('loading') === false)).toBe(true)
  })

  it('keeps original monthly report copy and controls its six-load refresh state', async () => {
    const pendingGames = deferred<unknown[]>()
    mockSaveManager.loadGames
      .mockImplementationOnce(async () => makeMonthlyData().games)
      .mockImplementationOnce(() => pendingGames.promise)

    const { wrapper } = await mountStatistics()

    expect(wrapper.find('.grm-desktop-statistics__report-title h6').text()).toBe('2026年十月月度报告')
    expect(wrapper.find('.grm-desktop-statistics__report-title p').text()).toBe('数据统计时间：2026年10月1日 - 1日')
    expect(wrapper.find('.grm-desktop-statistics__overview-number').text()).toBe('3')
    const monthlyLoaders = [
      mockSaveManager.loadGames,
      mockSaveManager.loadImages,
      mockSaveManager.loadVideos,
      mockSaveManager.loadNovels,
      mockSaveManager.loadWebsites,
      mockSaveManager.loadAudios,
    ]
    expect(monthlyLoaders.map((load) => load.mock.calls.length)).toEqual([1, 1, 1, 1, 1, 1])

    const refresh = wrapper.get('.grm-desktop-statistics__refresh')
    try {
      await refresh.trigger('click')
      await nextTick()
      expect((refresh.element as HTMLButtonElement).disabled).toBe(true)
    } finally {
      pendingGames.resolve([])
      await flushPromises()
    }

    expect((refresh.element as HTMLButtonElement).disabled).toBe(false)
    expect(monthlyLoaders.map((load) => load.mock.calls.length)).toEqual([2, 2, 2, 2, 2, 2])
  })

  it('updates the active session and clears only its own interval on unmount', async () => {
    mockSaveManager.getUsageTimeSnapshot
      .mockReset()
      .mockResolvedValueOnce({ sessionSeconds: 1800, totalSeconds: 45000 })
      .mockResolvedValueOnce({ sessionSeconds: 1801, totalSeconds: 45001 })

    const { wrapper, dispose } = await mountStatistics()
    const component = wrapper.findComponent(StatisticsView)
    const instance = component.vm as unknown as { usageTimer: ReturnType<typeof setInterval> | null }
    expect(instance.usageTimer).not.toBeNull()
    expect(wrapper.findAll('.grm-desktop-statistics__time-value')[4].text()).toBe('30分0秒')

    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(wrapper.findAll('.grm-desktop-statistics__time-value')[4].text()).toBe('30分1秒')
    expect(wrapper.findAll('.grm-desktop-statistics__time-value')[3].text()).toBe('12小时30分1秒')

    expect(vi.getTimerCount()).toBe(1)
    await dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('compiles the full A/B/D theme chain and checks host scroll, font, target, and icon metrics', async () => {
    const compiledStatisticsRootFontFamily = (() => {
      let value: string | undefined
      const rootSelector = '.grm-desktop-statistics[' + statisticsScopeId + ']'
      postcss.parse(compiledStatisticsStyle.code).walkRules((rule) => {
        if (rule.selector.trim() !== rootSelector) return
        rule.walkDecls((declaration) => {
          if (declaration.prop === 'font' || declaration.prop === 'font-family') {
            value = declaration.value.trim().toLowerCase()
          }
        })
      })
      return value
    })()
    const themeSignatures: Record<string, string> = {}
    const themes = ['a', 'b', 'd'] as const
    const themeSelectorTargets: Record<(typeof themes)[number], string[]> = {
      a: [
        'html[data-theme="a"] #app .grm-desktop-statistics .grm-desktop-statistics__calendar',
        'html[data-theme="a"] #app .grm-desktop-statistics .grm-desktop-statistics__report',
      ],
      b: [
        'html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__section-title',
        'html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__section-title',
        'html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__time-row',
        'html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__time-row',
        'html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__calendar',
        'html[data-theme="b"][data-color-scheme="light"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__report',
        'html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__calendar',
        'html[data-theme="b"][data-color-scheme="dark"] .user-content[data-reading-surface="module"] .grm-desktop-statistics .grm-desktop-statistics__report',
      ],
      d: [
        'html[data-theme="d"] #app .grm-desktop-statistics .grm-desktop-statistics__section-title',
        'html[data-theme="d"] #app .grm-desktop-statistics .grm-desktop-statistics__calendar',
        'html[data-theme="d"] #app .grm-desktop-statistics .grm-desktop-statistics__report',
        'html[data-theme="d"] #app .grm-desktop-statistics::before',
      ],
    }

    for (const theme of themes) {
      const { wrapper, dispose } = await mountStatistics(theme)
      const title = wrapper.find('.grm-desktop-statistics__section-title')
      const userBody = wrapper.find('.user-body')
      const statisticsBody = wrapper.find('.grm-desktop-statistics__body')
      const hostStyle = getComputedStyle(userBody.element)
      const statisticsBodyStyle = getComputedStyle(statisticsBody.element)
      const statisticsElement = wrapper.find('.grm-desktop-statistics').element
      const statisticsStyle = getComputedStyle(statisticsElement)
      const icon = wrapper.find('.grm-desktop-statistics__media-count .fun-statistic__icon .app-icon')
      const value = wrapper.find('.grm-desktop-statistics__media-count .fun-statistic__value')
      const label = wrapper.find('.grm-desktop-statistics__media-count .fun-statistic__label')

      expect(title.exists()).toBe(true)
      for (const selector of themeSelectorTargets[theme]) {
        expect(compiledStatisticsStyle.code).toContain(selector)
      }
      expect(compiledStatisticsStyle.code).not.toMatch(
        /html\[data-theme=["']?(?:a|b|d)["']?\]\s+#app(?:\[[^\]]+\])?\s*(?:::before)?\s*\{/,
      )
      expect(compiledStatisticsStyle.code).toMatch(/pointer-events:\s*none/)
      expect(compiledStatisticsStyle.code).not.toMatch(/(?:^|})\s*\.fun-statistic(?:__|\s|\.)/m)

      expect(hostStyle.overflow).toBe('auto')
      expect((statisticsBodyStyle.overflow + ' ' + statisticsBodyStyle.overflowX + ' ' + statisticsBodyStyle.overflowY))
        .not.toMatch(/\b(auto|scroll)\b/)
      expect(statisticsStyle.minWidth).toMatch(/^0(?:px)?$/)
      expect(userBody.element.contains(statisticsElement)).toBe(true)
      expect(hostStyle.fontFamily.trim()).not.toBe('')
      expect(hostStyle.fontFamily).not.toMatch(/Courier New/i)
      if (statisticsStyle.fontFamily.trim().toLowerCase() === 'inherit') {
        expect(compiledStatisticsRootFontFamily).toBe('inherit')
        const statisticsParent = statisticsElement.parentElement
        if (!statisticsParent) throw new Error('Statistics root has no direct UserView workspace parent')
        expect(statisticsParent.classList.contains('user-page-workspace')).toBe(true)
        expect(statisticsParent.parentElement).toBe(userBody.element)
        const statisticsParentStyle = getComputedStyle(statisticsParent)
        expect(statisticsParentStyle.fontFamily.trim()).not.toBe('')
        expect(statisticsParentStyle.fontFamily.trim().toLowerCase()).not.toBe('inherit')
        expect(statisticsParentStyle.fontFamily).toBe(hostStyle.fontFamily)
      } else {
        expect(statisticsStyle.fontFamily).toBe(hostStyle.fontFamily)
      }
      expect(statisticsStyle.fontFamily).not.toMatch(/Courier New/i)
      expect(getComputedStyle(wrapper.get('.grm-desktop-statistics__calendar-nav').element).minHeight).toBe('44px')
      expect(getComputedStyle(wrapper.get('.grm-desktop-statistics__refresh').element).minHeight).toBe('44px')
      expect(getComputedStyle(icon.element).width).toBe('18px')
      expect(getComputedStyle(icon.element).height).toBe('18px')
      expect(getComputedStyle(value.element).fontSize).toBe('18px')
      expect(getComputedStyle(label.element).fontSize).toBe('14px')
      themeSignatures[theme] = [
        getComputedStyle(title.element).backgroundColor,
        getComputedStyle(title.element).backgroundImage,
        getComputedStyle(title.element).borderBottomColor,
      ].join('|')

      await dispose()
    }

    expect(themeSignatures.b).not.toBe(themeSignatures.a)
    expect(themeSignatures.d).not.toBe(themeSignatures.a)
  })

  it('restores its wrapper, styles, theme, and electronAPI while preserving outside nodes', async () => {
    const previousTheme = document.documentElement.getAttribute('data-theme')
    const previousApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    if (previousApiDescriptor?.configurable === false) {
      throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
    }
    const activeFixturesAtStart = new Set(activeFixtures)

    const outsideNode = document.createElement('div')
    outsideNode.dataset.outsideStatisticsFixture = 'preserve'
    const outsideStyle = document.createElement('style')
    outsideStyle.dataset.outsideStatisticsFixture = 'preserve'
    outsideStyle.textContent = '.outside-statistics-fixture { color: inherit; }'

    const sentinelApi = { marker: 'outside-electron-api' }
    const sentinelApiDescriptor: PropertyDescriptor = {
      configurable: true,
      enumerable: true,
      writable: true,
      value: sentinelApi,
    }

    let fixture: Awaited<ReturnType<typeof mountStatistics>> | undefined
    let deferInnerRetryUntilOuterRestore = false
    let restoreUnmountSpy: (() => void) | undefined
    let testFailed = false
    let testError: unknown
    const cleanupErrors: unknown[] = []
    const attemptCleanup = async (action: () => unknown) => {
      try {
        await action()
      } catch (error) {
        cleanupErrors.push(error)
      }
    }

    try {
      document.body.append(outsideNode)
      document.head.append(outsideStyle)
      Object.defineProperty(window, 'electronAPI', sentinelApiDescriptor)
      document.documentElement.setAttribute('data-theme', 'b')

      fixture = await mountStatistics('d')
      expect(fixture.wrapper.exists()).toBe(true)
      expect(document.body.contains(outsideNode)).toBe(true)
      const unmountError = new Error('Controlled inner wrapper unmount failure')
      const unmountSpy = vi.spyOn(fixture.wrapper, 'unmount').mockImplementation(() => {
        throw unmountError
      })
      restoreUnmountSpy = () => unmountSpy.mockRestore()
      await expect(fixture.dispose()).rejects.toBe(unmountError)
      expect(unmountSpy).toHaveBeenCalledTimes(1)
      expect(document.body.contains(outsideNode)).toBe(true)
      expect(document.head.contains(outsideStyle)).toBe(true)
      expect(document.documentElement.getAttribute('data-theme')).toBe('b')
      expect(samePropertyDescriptor(
        Object.getOwnPropertyDescriptor(window, 'electronAPI'),
        sentinelApiDescriptor,
      )).toBe(true)
      expect(document.head.querySelectorAll('style[data-statistics-fixture]')).toHaveLength(0)
      deferInnerRetryUntilOuterRestore = true
    } catch (error) {
      testFailed = true
      testError = error
    } finally {
      await attemptCleanup(() => {
        restoreUnmountSpy?.()
        restoreUnmountSpy = undefined
      })
      await attemptCleanup(async () => {
        if (fixture && !deferInnerRetryUntilOuterRestore) {
          await fixture.dispose()
          fixture = undefined
        }
      })
      await attemptCleanup(() => outsideNode.remove())
      await attemptCleanup(() => outsideStyle.remove())
      await attemptCleanup(() => {
        if (previousTheme === null) document.documentElement.removeAttribute('data-theme')
        else document.documentElement.setAttribute('data-theme', previousTheme)
      })
      await attemptCleanup(() => restoreOwnPropertyDescriptor(window, 'electronAPI', previousApiDescriptor))

      const themeRestored = previousTheme === null
        ? !document.documentElement.hasAttribute('data-theme')
        : document.documentElement.getAttribute('data-theme') === previousTheme
      const apiRestored = samePropertyDescriptor(
        Object.getOwnPropertyDescriptor(window, 'electronAPI'),
        previousApiDescriptor,
      )
      if (!themeRestored) cleanupErrors.push(new Error('Outer fixture did not restore the original theme attribute'))
      if (!apiRestored) {
        cleanupErrors.push(new Error('Outer fixture did not restore the original electronAPI descriptor'))
      }
      for (const activeFixture of [...activeFixtures]) {
        if (!activeFixturesAtStart.has(activeFixture)) {
          activeFixture.relinquishGlobalRestore({ theme: themeRestored, api: apiRestored })
        }
      }
    }

    if (deferInnerRetryUntilOuterRestore && fixture) {
      await fixture.dispose()
      fixture = undefined
      expect(previousTheme === null
        ? !document.documentElement.hasAttribute('data-theme')
        : document.documentElement.getAttribute('data-theme') === previousTheme).toBe(true)
      expect(samePropertyDescriptor(
        Object.getOwnPropertyDescriptor(window, 'electronAPI'),
        previousApiDescriptor,
      )).toBe(true)
    }

    if (testFailed) {
      pendingFixtureCleanupErrors.push(...cleanupErrors)
      throw testError
    }
    if (cleanupErrors.length > 0) throw cleanupErrors[0]
  })
})

