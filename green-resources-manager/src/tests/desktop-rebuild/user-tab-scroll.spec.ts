import { afterEach, describe, expect, it } from 'vitest'
import { createApp, defineComponent, h, nextTick, type App } from 'vue'
import {
  createMemoryHistory,
  createRouter,
  isNavigationFailure,
  NavigationFailureType,
  RouterView,
  type Router,
  type RouterHistory,
} from 'vue-router'

import i18n from '../../locales'
import UserView from '../../pages/UserView.vue'

interface UserTabScrollFixture {
  app?: App
  history: RouterHistory
  host: HTMLDivElement
  router: Router
  removeNavigationGuard?: () => void
}

const fixtures = new Set<UserTabScrollFixture>()

function makeStaticUserChild(id: string) {
  return defineComponent({
    name: `UserTabScrollChild${id}`,
    setup(_props, { expose }) {
      expose({
        prepareExit: async () => ({ ok: true }),
        abortExit: () => ({ ok: true }),
        commitExit: async () => ({ ok: true }),
      })

      return () => h('div', {
        'data-user-scroll-child': id,
        style: { minHeight: '1800px' },
      }, id)
    },
  })
}

const RouterRoot = defineComponent({
  name: 'UserTabScrollRouterRoot',
  setup: () => () => h(RouterView),
})

function cleanupFixture(fixture: UserTabScrollFixture): void {
  fixture.removeNavigationGuard?.()
  fixture.removeNavigationGuard = undefined
  fixture.app?.unmount()
  fixture.app = undefined
  fixture.router.listening = false
  fixture.history.destroy()
  fixture.host.remove()
  fixtures.delete(fixture)
}

function cleanupAllFixtures(): void {
  const failures: unknown[] = []
  for (const fixture of Array.from(fixtures)) {
    try {
      cleanupFixture(fixture)
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length > 0) throw failures[0]
}

async function mountUserTabs(
  initialName: 'users-profile' | 'users-achievements' | 'users-statistics',
  query: Record<string, string> = {},
): Promise<UserTabScrollFixture> {
  const history = createMemoryHistory()
  const router = createRouter({
    history,
    routes: [
      {
        path: '/users',
        name: 'users',
        component: UserView,
        children: [
          { path: 'profile', name: 'users-profile', component: makeStaticUserChild('profile') },
          { path: 'achievements', name: 'users-achievements', component: makeStaticUserChild('achievements') },
          { path: 'statistics', name: 'users-statistics', component: makeStaticUserChild('statistics') },
        ],
      },
    ],
  })
  const fixture: UserTabScrollFixture = {
    history,
    host: document.createElement('div'),
    router,
  }
  fixture.host.dataset.userTabScrollHost = 'true'
  fixtures.add(fixture)
  document.body.append(fixture.host)

  try {
    await router.push({ name: initialName, query })
    await router.isReady()
    fixture.app = createApp(RouterRoot)
    fixture.app.use(router)
    fixture.app.use(i18n)
    fixture.app.mount(fixture.host)
    await nextTick()
    return fixture
  } catch (error) {
    cleanupFixture(fixture)
    throw error
  }
}

function getUserBody(fixture: UserTabScrollFixture): HTMLDivElement {
  const body = fixture.host.querySelector('.user-content > .user-body')
  if (!(body instanceof HTMLDivElement)) throw new Error('Expected the real UserView scroll container')
  return body
}

afterEach(() => {
  cleanupAllFixtures()
})

describe('UserView child-tab scroll reset', () => {
  it('returns the shared user body to the top after a confirmed child-route change', async () => {
    const fixture = await mountUserTabs('users-achievements')
    const body = getUserBody(fixture)
    body.scrollTop = 860
    expect(body.scrollTop).toBe(860)

    const navigationFailure = await fixture.router.push({ name: 'users-statistics' })
    await nextTick()

    expect(navigationFailure).toBeUndefined()
    expect(fixture.router.currentRoute.value.name).toBe('users-statistics')
    expect(fixture.host.querySelector('.user-content > .user-body')).toBe(body)
    expect(body.scrollTop).toBe(0)
  })

  it('preserves the scroll position when only the current child route query changes', async () => {
    const fixture = await mountUserTabs('users-achievements', { section: 'recent' })
    const body = getUserBody(fixture)
    body.scrollTop = 420

    const navigationFailure = await fixture.router.push({
      name: 'users-achievements',
      query: { section: 'archived' },
    })
    await nextTick()

    expect(navigationFailure).toBeUndefined()
    expect(fixture.router.currentRoute.value.fullPath).toBe('/users/achievements?section=archived')
    expect(fixture.host.querySelector('.user-content > .user-body')).toBe(body)
    expect(body.scrollTop).toBe(420)
  })

  it('preserves the current route and scroll position when child navigation is cancelled', async () => {
    const fixture = await mountUserTabs('users-achievements')
    const body = getUserBody(fixture)
    body.scrollTop = 735
    fixture.removeNavigationGuard = fixture.router.beforeEach(to => {
      if (to.name === 'users-statistics') return false
    })

    const navigationFailure = await fixture.router.push({ name: 'users-statistics' })
    await nextTick()

    expect(isNavigationFailure(navigationFailure, NavigationFailureType.aborted)).toBe(true)
    expect(fixture.router.currentRoute.value.name).toBe('users-achievements')
    expect(fixture.host.querySelector('.user-content > .user-body')).toBe(body)
    expect(body.scrollTop).toBe(735)
  })
})
