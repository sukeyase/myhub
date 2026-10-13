import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, type App, type Plugin } from 'vue'
import {
  createMemoryHistory,
  type RouteLocationRaw,
  type Router,
  type RouterHistory,
} from 'vue-router'

import { createAppRouter } from '../../router'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import pageConfigManager from '../../utils/PageConfigManager'

const USER_CHILD_ROUTES = [
  { id: 'profile', name: 'users-profile', href: '/users/profile', icon: 'user' },
  { id: 'achievements', name: 'users-achievements', href: '/users/achievements', icon: 'trophy' },
  { id: 'statistics', name: 'users-statistics', href: '/users/statistics', icon: 'chart' },
] as const

const LOCALE_GOLDENS = [
  {
    locale: 'zh-CN',
    navLabel: '用户页面',
    labels: ['用户资料', '成就', '统计'],
  },
  {
    locale: 'zh-TW',
    navLabel: '用戶頁面',
    labels: ['用戶資料', '成就', '統計'],
  },
  {
    locale: 'en',
    navLabel: 'User pages',
    labels: ['Profile', 'Achievements', 'Statistics'],
  },
  {
    locale: 'ja',
    navLabel: 'ユーザーページ',
    labels: ['プロフィール', '実績', '統計'],
  },
] as const

interface UserChildRouteFact {
  name: string
  path: string
}

interface OwnedNavigationFixture {
  history: RouterHistory
  router?: Router
  host: HTMLDivElement
  wrapper?: ReturnType<typeof mount>
  app?: App
  productionUserRoutes: UserChildRouteFact[]
  removeNavigationObserver?: () => void
}

const ownedFixtures = new Set<OwnedNavigationFixture>()
let previousLocale = 'zh-CN'
let previousStoredLanguage: string | null = null
let previousHtmlLang: { existed: boolean; value: string | null } = { existed: false, value: null }

const RouterHost = defineComponent({
  name: 'UserNavigationRouterHost',
  template: '<router-view />',
})

function staticUserChild(routeId: string) {
  return defineComponent({
    name: `StaticUserChild-${routeId}`,
    setup: () => () => h('div', { 'data-user-route': routeId }, `static:${routeId}`),
  })
}

function cleanupOwnedFixture(fixture: OwnedNavigationFixture): unknown[] {
  const failures: unknown[] = []
  const attempt = (cleanup: () => unknown) => {
    try {
      cleanup()
    } catch (error) {
      failures.push(error)
    }
  }

  if (fixture.removeNavigationObserver) {
    attempt(fixture.removeNavigationObserver)
    fixture.removeNavigationObserver = undefined
  }

  if (fixture.wrapper) {
    let wrapperUnmountFailed = false
    try {
      fixture.wrapper.unmount()
    } catch (error) {
      wrapperUnmountFailed = true
      failures.push(error)
    }
    fixture.wrapper = undefined
    if (wrapperUnmountFailed && fixture.app) {
      attempt(() => fixture.app!.unmount())
    }
  } else if (fixture.app) {
    attempt(() => fixture.app!.unmount())
  }

  if (fixture.router) {
    attempt(() => { fixture.router!.listening = false })
  }
  attempt(() => fixture.history.destroy())
  attempt(() => fixture.host.remove())
  ownedFixtures.delete(fixture)
  return failures
}

function cleanupAllOwnedFixtures(): void {
  const failures = Array.from(ownedFixtures).flatMap(cleanupOwnedFixture)
  if (failures.length > 0) throw failures[0]
}

async function mountUserNavigation(
  initialLocation: RouteLocationRaw = { name: 'users-profile' },
): Promise<OwnedNavigationFixture> {
  const history = createMemoryHistory()
  const fixture: OwnedNavigationFixture = {
    history,
    host: document.createElement('div'),
    productionUserRoutes: [],
  }
  fixture.host.dataset.userNavigationHost = 'true'
  ownedFixtures.add(fixture)

  try {
    // The production router also loads dynamic page config. Keep this public dependency
    // in memory so the real fixed route table can be exercised without IPC or persistence.
    fixture.router = await createAppRouter(history)
    const router = fixture.router
    if (!router.hasRoute('users')) throw new Error('Production users parent route is missing')

    fixture.productionUserRoutes = USER_CHILD_ROUTES.map(({ name }) => {
      const route = router.getRoutes().find(candidate => candidate.name === name)
      if (!route) throw new Error(`Production child route is missing: ${name}`)
      return { name, path: route.path }
    })

    for (const route of fixture.productionUserRoutes) {
      const relativePath = route.path.replace(/^\/users\//, '')
      if (relativePath === route.path) {
        throw new Error(`Production child route is outside /users: ${route.name} (${route.path})`)
      }
      router.removeRoute(route.name)
      const routeId = USER_CHILD_ROUTES.find(candidate => candidate.name === route.name)!.id
      router.addRoute('users', {
        path: relativePath,
        name: route.name,
        component: staticUserChild(routeId),
      })
    }

    document.body.append(fixture.host)
    await router.push(initialLocation)
    await router.isReady()

    const captureAppPlugin: Plugin = {
      install(app: App) {
        fixture.app = app
      },
    }
    fixture.wrapper = mount(RouterHost, {
      attachTo: fixture.host,
      global: { plugins: [router, i18n, captureAppPlugin] },
    })
    await flushPromises()
    return fixture
  } catch (error) {
    const cleanupFailures = cleanupOwnedFixture(fixture)
    if (cleanupFailures.length > 0) {
      const cleanupError = new Error(`Navigation fixture cleanup failed ${cleanupFailures.length} time(s)`)
      Object.assign(cleanupError, { mountError: error, cleanupErrors: cleanupFailures })
      throw cleanupError
    }
    throw error
  }
}

function navLabels(fixture: OwnedNavigationFixture): string[] {
  if (!fixture.wrapper) throw new Error('Navigation wrapper is not mounted')
  return fixture.wrapper.findAll('nav.user-nav a.user-nav-item').map(link => link.text())
}

function expectProfileActive(fixture: OwnedNavigationFixture): void {
  if (!fixture.wrapper) throw new Error('Navigation wrapper is not mounted')
  const activeLinks = fixture.wrapper.findAll('nav.user-nav a.user-nav-item.active')
  expect(activeLinks).toHaveLength(1)
  expect(activeLinks[0].attributes('href')).toBe('/users/profile')
  expect(activeLinks[0].attributes('aria-current')).toBe('page')
}

beforeEach(() => {
  previousLocale = getCurrentLanguage()
  previousStoredLanguage = localStorage.getItem('app-language')
  previousHtmlLang = {
    existed: document.documentElement.hasAttribute('lang'),
    value: document.documentElement.getAttribute('lang'),
  }
  setLanguage('zh-CN')
  vi.spyOn(pageConfigManager, 'getPages').mockResolvedValue([])
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

afterEach(() => {
  let cleanupError: unknown
  try {
    cleanupAllOwnedFixtures()
  } catch (error) {
    cleanupError = error
  }

  try {
    vi.restoreAllMocks()
    setLanguage(previousLocale)
    if (previousStoredLanguage === null) localStorage.removeItem('app-language')
    else localStorage.setItem('app-language', previousStoredLanguage)
    if (previousHtmlLang.existed) {
      document.documentElement.setAttribute('lang', previousHtmlLang.value ?? '')
    } else {
      document.documentElement.removeAttribute('lang')
    }
  } catch (error) {
    if (cleanupError === undefined) cleanupError = error
  }

  if (cleanupError !== undefined) throw cleanupError
})

describe('UserView public four-locale navigation contract', () => {
  it.each(LOCALE_GOLDENS)(
    'renders the $locale navigation golden while preserving production routes and icons',
    async ({ locale, navLabel, labels }) => {
      setLanguage(locale)
      await nextTick()
      const fixture = await mountUserNavigation()

      expect(fixture.productionUserRoutes).toEqual(
        USER_CHILD_ROUTES.map(({ name, href }) => ({ name, path: href })),
      )
      expect(fixture.wrapper!.get('nav.user-nav').attributes('aria-label')).toBe(navLabel)
      expect(navLabels(fixture)).toEqual(labels)
      expect(fixture.wrapper!.findAll('nav.user-nav a.user-nav-item').map(link => link.attributes('href')))
        .toEqual(USER_CHILD_ROUTES.map(route => route.href))
      expect(fixture.wrapper!.findAll('nav.user-nav svg.app-icon').map(icon => icon.attributes('data-icon-key')))
        .toEqual(USER_CHILD_ROUTES.map(route => route.icon))
      expectProfileActive(fixture)
      expect(fixture.wrapper!.find('[data-user-route="profile"]').exists()).toBe(true)
    },
  )

  it('updates text on one mounted Vue view as production language changes from zh-CN to en to ja', async () => {
    const fixture = await mountUserNavigation()
    const userViewRoot = fixture.wrapper!.get('.user-view').element

    expect(navLabels(fixture)).toEqual(['用户资料', '成就', '统计'])
    setLanguage('en')
    await nextTick()
    expect(fixture.wrapper!.get('nav.user-nav').attributes('aria-label')).toBe('User pages')
    expect(navLabels(fixture)).toEqual(['Profile', 'Achievements', 'Statistics'])
    expect(fixture.wrapper!.get('.user-view').element).toBe(userViewRoot)
    expect(fixture.router!.currentRoute.value.name).toBe('users-profile')
    expectProfileActive(fixture)

    setLanguage('ja')
    await nextTick()
    expect(fixture.wrapper!.get('nav.user-nav').attributes('aria-label')).toBe('ユーザーページ')
    expect(navLabels(fixture)).toEqual(['プロフィール', '実績', '統計'])
    expect(fixture.wrapper!.get('.user-view').element).toBe(userViewRoot)
    expect(fixture.router!.currentRoute.value.name).toBe('users-profile')
    expectProfileActive(fixture)
  })

  it('navigates once through each existing achievement and statistics link to static child views', async () => {
    const fixture = await mountUserNavigation()
    const router = fixture.router!
    const navigatedNames: string[] = []
    fixture.removeNavigationObserver = router.afterEach(to => {
      navigatedNames.push(String(to.name))
    })

    await fixture.wrapper!.get('a[href="/users/achievements"]').trigger('click')
    await flushPromises()
    expect(navigatedNames).toEqual(['users-achievements'])
    expect(router.currentRoute.value.name).toBe('users-achievements')
    expect(fixture.wrapper!.find('[data-user-route="achievements"]').exists()).toBe(true)
    expect(fixture.wrapper!.get('.user-nav-item.active').attributes('href')).toBe('/users/achievements')
    expect(fixture.wrapper!.get('.user-nav-item.active').attributes('aria-current')).toBe('page')

    await fixture.wrapper!.get('a[href="/users/statistics"]').trigger('click')
    await flushPromises()
    expect(navigatedNames).toEqual(['users-achievements', 'users-statistics'])
    expect(router.currentRoute.value.name).toBe('users-statistics')
    expect(fixture.wrapper!.find('[data-user-route="statistics"]').exists()).toBe(true)
    expect(fixture.wrapper!.get('.user-nav-item.active').attributes('href')).toBe('/users/statistics')
    expect(fixture.wrapper!.get('.user-nav-item.active').attributes('aria-current')).toBe('page')
  })

  it('resolves the /users entry to the profile route and keeps that identity after a locale change', async () => {
    const fixture = await mountUserNavigation('/users')
    expect(fixture.router!.currentRoute.value.name).toBe('users-profile')
    expect(fixture.router!.currentRoute.value.fullPath).toBe('/users/profile')
    expect(fixture.wrapper!.find('[data-user-route="profile"]').exists()).toBe(true)

    const navigatedNames: string[] = []
    fixture.removeNavigationObserver = fixture.router!.afterEach(to => {
      navigatedNames.push(String(to.name))
    })
    setLanguage('en')
    await nextTick()

    expect(navigatedNames).toEqual([])
    expect(fixture.router!.currentRoute.value.name).toBe('users-profile')
    expect(fixture.router!.currentRoute.value.fullPath).toBe('/users/profile')
    expectProfileActive(fixture)
  })
})
