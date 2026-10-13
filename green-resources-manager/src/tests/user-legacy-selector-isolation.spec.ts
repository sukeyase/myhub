import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { compile as compileSass } from 'sass'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import UserView from '../pages/UserView.vue'
import i18n from '../locales'

let previousLocale: typeof i18n.global.locale.value = i18n.global.locale.value

const userViewPath = resolve(process.cwd(), 'src/pages/UserView.vue')
const sidebarStylesPath = resolve(process.cwd(), 'src/styles/layout/sidebar.scss')
const userViewSource = readFileSync(userViewPath, 'utf8')
const parsedUserView = parse(userViewSource, { filename: userViewPath })
if (parsedUserView.errors.length > 0) throw parsedUserView.errors[0]

const scopedStyleBlock = parsedUserView.descriptor.styles.find((style) => style.scoped)
if (!scopedStyleBlock) throw new Error('UserView.vue scoped style block is missing')

const userViewScopeId = (UserView as unknown as { __scopeId?: string }).__scopeId
if (!userViewScopeId) throw new Error('Vite did not attach the UserView scope id')

const compiledUserViewStyle = compileStyle({
  filename: userViewPath,
  id: userViewScopeId,
  source: scopedStyleBlock.content,
  scoped: true,
})
if (compiledUserViewStyle.errors.length > 0) throw compiledUserViewStyle.errors[0]

// Compile the production legacy stylesheet source through the installed Sass compiler.
const compiledSidebarStyle = compileSass(sidebarStylesPath).css
const mountedWrappers: Array<{ unmount: () => void }> = []
const mountedHosts: HTMLDivElement[] = []
const injectedStyles: HTMLStyleElement[] = []

function installCompiledStyles(): void {
  for (const [name, css] of [
    ['legacy-sidebar', compiledSidebarStyle],
    ['user-view-scoped', compiledUserViewStyle.code],
  ] as const) {
    const style = document.createElement('style')
    style.dataset.userNavFixture = name
    style.textContent = css
    document.head.append(style)
    injectedStyles.push(style)
  }
}

const UserRouteFixture = (routeId: string, label: string) => defineComponent({
  name: `UserRouteFixture${routeId}`,
  setup: () => () => h('div', { 'data-user-route': routeId }, label),
})

const RouterHost = defineComponent({
  name: 'UserNavRouterHost',
  template: '<router-view />',
})

interface FixtureCounts {
  wrappers: number
  hosts: number
  styles: number
}

function fixtureCounts(): FixtureCounts {
  return {
    wrappers: mountedWrappers.length,
    hosts: mountedHosts.length,
    styles: injectedStyles.length,
  }
}

function cleanupOwnedUserViewFixtures(from: FixtureCounts = { wrappers: 0, hosts: 0, styles: 0 }): void {
  let firstError: unknown
  let failed = false
  const keepFirstError = (error: unknown) => {
    if (!failed) firstError = error
    failed = true
  }

  while (mountedWrappers.length > from.wrappers) {
    const wrapper = mountedWrappers.pop()
    if (!wrapper) continue
    try {
      wrapper.unmount()
    } catch (error) {
      keepFirstError(error)
    }
  }

  while (mountedHosts.length > from.hosts) {
    const host = mountedHosts.pop()
    if (!host) continue
    try {
      host.remove()
    } catch (error) {
      keepFirstError(error)
    }
  }

  while (injectedStyles.length > from.styles) {
    const style = injectedStyles.pop()
    if (!style) continue
    try {
      style.remove()
    } catch (error) {
      keepFirstError(error)
    }
  }

  if (failed) throw firstError
}

async function mountUserView() {
  const start = fixtureCounts()
  try {
    installCompiledStyles()

    const host = document.createElement('div')
    host.dataset.userLegacyFixtureHost = 'true'
    document.body.append(host)
    mountedHosts.push(host)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{
        path: '/users',
        component: UserView,
        children: [
          { path: 'profile', name: 'users-profile', component: UserRouteFixture('profile', '用户资料页面') },
          { path: 'achievements', name: 'users-achievements', component: UserRouteFixture('achievements', '成就页面') },
          { path: 'statistics', name: 'users-statistics', component: UserRouteFixture('statistics', '统计页面') },
        ],
      }],
    })

    await router.push({ name: 'users-profile' })
    await router.isReady()

    const wrapper = mount(RouterHost, {
      attachTo: host,
      global: { plugins: [router] },
    })
    mountedWrappers.push(wrapper)
    await flushPromises()

    return { wrapper, router }
  } catch (error) {
    try {
      cleanupOwnedUserViewFixtures(start)
    } catch {
      // Preserve the mount failure after releasing resources owned by this fixture.
    }
    throw error
  }
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
})

afterEach(() => {
  let firstError: unknown
  let failed = false

  try {
    cleanupOwnedUserViewFixtures()
  } catch (error) {
    firstError = error
    failed = true
  }

  try {
    i18n.global.locale.value = previousLocale
  } catch (error) {
    if (!failed) firstError = error
    failed = true
  }

  if (failed) throw firstError
})

describe('UserView legacy navigation selector isolation', () => {
  it('keeps the old global selectors off the mounted navigation leaves', async () => {
    const { wrapper } = await mountUserView()

    expect(wrapper.findAll('.user-view__nav-icon')).toHaveLength(3)
    expect(wrapper.findAll('.user-view__nav-text')).toHaveLength(3)
    expect(wrapper.findAll('.nav-icon')).toHaveLength(0)
    expect(wrapper.findAll('.nav-text')).toHaveLength(0)
  })

  it('does not inherit the legacy icon box while preserving local navigation metrics', async () => {
    const { wrapper } = await mountUserView()
    const link = wrapper.get('.user-nav-item')
    const icon = wrapper.find('.user-nav-item > span:first-child')
    const label = wrapper.find('.user-nav-item > span:last-child')
    expect(icon.exists()).toBe(true)
    expect(label.exists()).toBe(true)

    const linkStyle = getComputedStyle(link.element)
    const iconStyle = getComputedStyle(icon.element)
    const labelStyle = getComputedStyle(label.element)
    expect.soft(iconStyle.width, 'legacy .nav-icon must not impose its 30px width').not.toBe('30px')
    expect.soft(iconStyle.textAlign, 'legacy .nav-icon must not center the leaf').not.toBe('center')
    expect(linkStyle.gap).toBe('8px')
    expect(iconStyle.width).toBe('18px')
    expect(iconStyle.height).toBe('18px')
    expect(['', '0px']).toContain(iconStyle.marginRight)
    expect.soft(iconStyle.fontSize).toBe('16px')
    expect(labelStyle.fontSize).toBe(linkStyle.fontSize)
  })

  it('renders the existing icons and navigates through the existing child route names', async () => {
    const { wrapper, router } = await mountUserView()
    const links = wrapper.findAll('.user-nav-item')

    expect(links.map((link) => link.text())).toEqual(['用户资料', '成就', '统计'])
    expect(links.map((link) => link.attributes('href'))).toEqual([
      '/users/profile',
      '/users/achievements',
      '/users/statistics',
    ])
    expect(
      wrapper.findAll('.user-nav-item > span:first-child svg.app-icon')
        .map((icon) => icon.attributes('data-icon-key')),
    ).toEqual(['user', 'trophy', 'chart'])
    expect(wrapper.find('.user-nav-item.active').text()).toBe('用户资料')

    await links[1].trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('users-achievements')
    expect(wrapper.find('.user-nav-item.active').text()).toBe('成就')
    expect(wrapper.find('[data-user-route="achievements"]').exists()).toBe(true)
  })
})
