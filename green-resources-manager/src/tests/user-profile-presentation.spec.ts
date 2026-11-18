import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getIconDefinition, type IconSvgNode } from '../utils/iconRegistry'
import i18n from '../locales'

const saveManager = vi.hoisted(() => ({
  loadUserProfile: vi.fn(),
  saveUserProfile: vi.fn(),
}))

vi.mock('../utils/SaveManager.ts', () => ({ default: saveManager }))

import UserView from '../pages/UserView.vue'
import ProfileView from '../pages/user/ProfileView.vue'

const userViewPath = resolve(process.cwd(), 'src/pages/UserView.vue')
const profileViewPath = resolve(process.cwd(), 'src/pages/user/ProfileView.vue')
const mountedWrappers: Array<{ unmount: () => void }> = []
const mountedHosts: HTMLDivElement[] = []
const injectedStyles: HTMLStyleElement[] = []
const externalSentinels: HTMLElement[] = []
let priorThemeAttribute: { existed: boolean; value: string | null } = { existed: false, value: null }
let previousLocale: typeof i18n.global.locale.value = i18n.global.locale.value

function compileComponentStyle(component: unknown, path: string, fixtureName: string): string {
  const source = readFileSync(path, 'utf8')
  const parsed = parse(source, { filename: path })
  if (parsed.errors.length > 0) throw parsed.errors[0]

  const styleBlock = parsed.descriptor.styles.find((style) => style.scoped)
  if (!styleBlock) throw new Error(fixtureName + ' scoped style block is missing')

  const scopeId = (component as { __scopeId?: string }).__scopeId
  if (!scopeId) throw new Error('Vite did not attach the ' + fixtureName + ' scope id')

  const compiled = compileStyle({
    filename: path,
    id: scopeId,
    source: styleBlock.content,
    scoped: true,
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]
  return compiled.code
}

const compiledUserViewStyle = compileComponentStyle(UserView, userViewPath, 'UserView')
const compiledProfileViewStyle = compileComponentStyle(ProfileView, profileViewPath, 'ProfileView')

const UserRouteFixture = (routeId: string, label: string) => defineComponent({
  name: 'UserProfileRouteFixture' + routeId,
  setup: () => () => h('div', { 'data-user-route': routeId }, label),
})

const RouterHost = defineComponent({
  name: 'UserProfileRouterHost',
  template: '<router-view />',
})

function installCompiledStyles(): void {
  const styles = [
    ['user-profile-fixture-tokens', [
      ':root {',
      '  --bg-primary: #fff;',
      '  --bg-secondary: #f8f9fb;',
      '  --bg-hover: #eef2f8;',
      '  --bg-card: #fff;',
      '  --bg-popover: #f3f5f8;',
      '  --border-color: #ccd4e0;',
      '  --text-primary: #203040;',
      '  --text-secondary: #526274;',
      '  --accent-color: #3976cf;',
      '  --accent-color-dark: #285ca8;',
      '  --accent-color-rgb: 57, 118, 207;',
      '  --color-primary: #3976cf;',
      '  --color-primary-soft: rgba(57, 118, 207, 0.14);',
      '  --color-accent: #efa9c6;',
      '}',
    ].join('\n')],
    ['user-profile-user-view', compiledUserViewStyle],
    ['user-profile-view', compiledProfileViewStyle],
  ] as const

  for (const [name, css] of styles) {
    const style = document.createElement('style')
    style.dataset.userProfileFixture = name
    style.textContent = css
    document.head.append(style)
    injectedStyles.push(style)
  }
}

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

function makeLoadedProfile(name = '本机用户') {
  return {
    name,
    joinDate: '2026-07-01T09:00:00.000Z',
    loginHistory: ['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'],
    checkInDays: ['2026-10-01', '2026-09-30'],
    totalUsageTime: 43200,
  }
}

function cleanupOwnedUserProfileFixtures(from: FixtureCounts = { wrappers: 0, hosts: 0, styles: 0 }): void {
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

async function mountUserArea() {
  const start = fixtureCounts()
  try {
    installCompiledStyles()

    const host = document.createElement('div')
    host.dataset.userProfileHost = 'true'
    document.body.append(host)
    mountedHosts.push(host)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{
        path: '/users',
        component: UserView,
        children: [
          { path: 'profile', name: 'users-profile', component: ProfileView },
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
      cleanupOwnedUserProfileFixtures(start)
    } catch {
      // Keep the mount failure as the primary error after releasing all owned resources.
    }
    throw error
  }
}

function renderedIconNodeShape(element: Element) {
  return {
    tag: element.localName,
    attrs: Object.fromEntries(
      Array.from(element.attributes)
        .map((attribute) => [attribute.name, attribute.value] as const)
        .sort(([left], [right]) => left.localeCompare(right)),
    ),
    children: Array.from(element.children).map(renderedIconNodeShape),
  }
}

function registeredIconNodeShape(node: IconSvgNode) {
  return {
    tag: node.tag,
    attrs: Object.fromEntries(
      Object.entries(node.attrs)
        .map(([name, value]) => [name, String(value)] as const)
        .sort(([left], [right]) => left.localeCompare(right)),
    ),
    children: (node.children ?? []).map(registeredIconNodeShape),
  }
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  const root = document.documentElement
  priorThemeAttribute = {
    existed: root.hasAttribute('data-theme'),
    value: root.getAttribute('data-theme'),
  }
  vi.clearAllMocks()
  saveManager.loadUserProfile.mockResolvedValue(makeLoadedProfile())
  saveManager.saveUserProfile.mockResolvedValue(true)
})

afterEach(() => {
  let firstError: unknown
  let failed = false

  try {
    cleanupOwnedUserProfileFixtures()
  } catch (error) {
    firstError = error
    failed = true
  }

  try {
    while (externalSentinels.length > 0) externalSentinels.pop()?.remove()

    const root = document.documentElement
    if (priorThemeAttribute.existed) {
      root.setAttribute('data-theme', priorThemeAttribute.value ?? '')
    } else {
      root.removeAttribute('data-theme')
    }
  } catch (error) {
    if (!failed) firstError = error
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

describe('UserView profile presentation', () => {
  it('keeps the three existing child routes and follows their links', async () => {
    const { wrapper, router } = await mountUserArea()
    const links = wrapper.findAll('.user-nav-item')

    expect(links.map((link) => link.text())).toEqual(['用户资料', '成就', '统计'])
    expect(links.map((link) => link.attributes('href'))).toEqual([
      '/users/profile',
      '/users/achievements',
      '/users/statistics',
    ])
    expect(wrapper.find('nav.user-nav').attributes('aria-label')).toBe('用户页面')
    expect(wrapper.find('.user-nav-item.active').text()).toBe('用户资料')
    expect(wrapper.find('.user-nav-item.active').attributes('aria-current')).toBe('page')

    await links[1].trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('users-achievements')
    expect(wrapper.find('[data-user-route="achievements"]').exists()).toBe(true)
  })

  it('starts the child workspace at the top and constrains every routed page', async () => {
    const { wrapper } = await mountUserArea()
    const userBody = wrapper.find('.user-body')
    const workspace = wrapper.find('.user-page-workspace')

    expect(userBody.exists()).toBe(true)
    expect(getComputedStyle(userBody.element).alignItems).toBe('flex-start')
    expect(workspace.exists()).toBe(true)
    expect(getComputedStyle(workspace.element).maxWidth).toBe('768px')
    expect(getComputedStyle(userBody.element).overflow).toBe('auto')
    expect(getComputedStyle(wrapper.get('.grm-desktop-profile__body').element).overflowY).not.toMatch(/auto|scroll/)
    expect(getComputedStyle(wrapper.get('.user-nav-item').element).minHeight).toBe('44px')
  })

  it('names the profile section and explains its current local save behavior', async () => {
    const { wrapper } = await mountUserArea()
    const section = wrapper.find('section[aria-labelledby="profile-heading"]')
    const hint = wrapper.find('#userName-hint')

    expect(section.exists()).toBe(true)
    expect(section.find('#profile-heading').text()).toBe('基本信息')
    expect(hint.text()).toBe('用户名保存在本机的用户资料中。')
    expect(wrapper.text()).not.toContain('神秘功能')
  })

  it('keeps the profile input labelled, described, and visibly focused', async () => {
    const { wrapper } = await mountUserArea()
    const input = wrapper.get('#userName')

    expect(wrapper.get('label[for="userName"]').text()).toBe('用户名')
    expect(input.attributes('aria-describedby')).toBe('userName-hint')

    const inputElement = input.element as HTMLInputElement
    inputElement.focus()

    expect(document.activeElement).toBe(inputElement)
    expect(getComputedStyle(inputElement).outlineStyle).toBe('solid')
    expect(getComputedStyle(inputElement).outlineWidth).toBe('2px')
  })

  it('saves the edited name when the real profile input loses focus', async () => {
    const { wrapper } = await mountUserArea()
    const input = wrapper.get('#userName')

    await input.setValue('blur 保存名')
    await input.trigger('blur')
    await flushPromises()

    expect(saveManager.saveUserProfile).toHaveBeenCalledTimes(1)
    expect(saveManager.saveUserProfile).toHaveBeenCalledWith({ ...makeLoadedProfile(), name: 'blur 保存名' })
  })

  it('saves on Enter and hides the save control after the value is unchanged', async () => {
    const { wrapper } = await mountUserArea()
    const input = wrapper.get('#userName')

    await input.setValue('Enter 保存名')
    expect(wrapper.find('.grm-desktop-profile__save').exists()).toBe(true)

    await input.trigger('keyup.enter')
    await flushPromises()

    expect(saveManager.saveUserProfile).toHaveBeenCalledTimes(1)
    expect(saveManager.saveUserProfile).toHaveBeenCalledWith({ ...makeLoadedProfile(), name: 'Enter 保存名' })
    expect(wrapper.find('.grm-desktop-profile__save').exists()).toBe(false)
  })

  it('does not show the save control when the loaded value has not changed', async () => {
    const { wrapper } = await mountUserArea()

    expect((wrapper.get('#userName').element as HTMLInputElement).value).toBe('本机用户')
    expect(wrapper.find('.grm-desktop-profile__save').exists()).toBe(false)
  })

  it('keeps A/B/D theme rules rooted through the namespaced profile section', () => {
    const normalizedCss = compiledProfileViewStyle.replace(/\s+/g, ' ')
    const themeSectionSelectors = [
      '[data-theme="a"] .grm-desktop-profile .grm-desktop-profile__section',
      ':root[data-theme="b"][data-color-scheme="light"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__section',
      ':root[data-theme="b"][data-color-scheme="dark"] [data-reading-surface="module"] .grm-desktop-profile .grm-desktop-profile__section',
      '[data-theme="d"] .grm-desktop-profile .grm-desktop-profile__section',
    ]

    for (const selector of themeSectionSelectors) {
      expect(normalizedCss).toContain(selector)
    }
    expect(normalizedCss).not.toMatch(/\[data-theme=["'](?:a|b|d)["']\]\s*\{/)
    expect(normalizedCss).not.toMatch(/\.profile-view|\.profile-content|\.profile-body|\.profile-section|\.profile-header|\.form-group|\.input-group|\.form-input|\.form-select|\.save-btn|\.input-hint/)

    const dPetalRule = normalizedCss.match(/\[data-theme="d"\] \.grm-desktop-profile \.grm-desktop-profile__section::after\s*\{([^}]*)\}/)?.[1]
    expect(dPetalRule).toBeTruthy()
    expect(dPetalRule).toMatch(/pointer-events:\s*none/)
  })

  it('keeps the real profile consumer shrinkable with 44px controls and no nested scrolling', async () => {
    document.documentElement.setAttribute('data-theme', 'd')
    const { wrapper } = await mountUserArea()
    const profile = wrapper.get('.grm-desktop-profile')
    const section = wrapper.get('.grm-desktop-profile__section')
    const row = wrapper.get('.grm-desktop-profile__control-row')
    const input = wrapper.get('#userName')

    expect(getComputedStyle(profile.element).minWidth).toBe('0')
    expect(getComputedStyle(section.element).maxWidth).toBe('512px')
    expect(getComputedStyle(row.element).display).toBe('flex')
    expect(getComputedStyle(input.element).minWidth).toBe('0')
    expect(getComputedStyle(input.element).minHeight).toBe('44px')
    expect(getComputedStyle(wrapper.get('.grm-desktop-profile__hint').element).overflowWrap).toBe('anywhere')
    expect(getComputedStyle(wrapper.get('.grm-desktop-profile__body').element).overflowY).not.toMatch(/auto|scroll/)

    await input.setValue('已修改用户名')
    const save = wrapper.get('.grm-desktop-profile__save')
    expect(getComputedStyle(save.element).minWidth).toBe('44px')
    expect(getComputedStyle(save.element).minHeight).toBe('44px')
  })

  it('releases only its owned host and styles while preserving surrounding DOM', async () => {
    const sentinel = document.createElement('div')
    sentinel.dataset.userProfileExternalSentinel = 'true'
    document.body.append(sentinel)
    externalSentinels.push(sentinel)

    await mountUserArea()
    cleanupOwnedUserProfileFixtures()

    expect(sentinel.parentElement).toBe(document.body)
    expect(document.body.querySelector('[data-user-profile-host]')).toBeNull()
    expect(document.head.querySelector('style[data-user-profile-fixture]')).toBeNull()
  })

  it('renders the registered save icon and saves the edited name once from the real button', async () => {
    const { wrapper } = await mountUserArea()
    const input = wrapper.get('#userName')

    await input.setValue('按钮保存名')

    const button = wrapper.get('.grm-desktop-profile__save')
    const icon = button.get('svg')
    const definition = getIconDefinition('save')

    expect(icon.attributes('data-icon-key')).toBe('save')
    expect(icon.attributes('aria-hidden')).toBe('true')
    expect(Array.from(icon.element.children).map(renderedIconNodeShape)).toEqual(
      definition.nodes.map(registeredIconNodeShape),
    )

    await button.trigger('click')
    await flushPromises()

    expect(saveManager.saveUserProfile).toHaveBeenCalledTimes(1)
    expect(saveManager.saveUserProfile).toHaveBeenCalledWith({ ...makeLoadedProfile(), name: '按钮保存名' })
    expect(wrapper.find('.grm-desktop-profile__save').exists()).toBe(false)
  })

})
