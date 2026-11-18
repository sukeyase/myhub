import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { defineComponent, h, type VNodeChild } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import postcss from 'postcss'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import UserView from '../pages/UserView.vue'
import StatisticsView from '../pages/user/StatisticsView.vue'
import FunUI from '../fun-ui'
import i18n from '../locales'

type PageKey = 'profile' | 'achievements' | 'statistics'
type ThemeKey = 'a' | 'b' | 'd'
type SchemeKey = 'light' | 'dark'

const sourcePaths = {
  user: resolve(process.cwd(), 'src/pages/UserView.vue'),
  profile: resolve(process.cwd(), 'src/pages/user/ProfileView.vue'),
  statistics: resolve(process.cwd(), 'src/pages/user/StatisticsView.vue'),
  achievement: resolve(process.cwd(), 'src/pages/user/AchievementView.vue'),
  funAchievement: resolve(process.cwd(), 'src/components/common/AppAchievementItem.vue'),
}

function readSfc(path: string, name: string, scopeId: string) {
  const source = readFileSync(path, 'utf8')
  const parsed = parse(source, { filename: path })
  if (parsed.errors.length > 0) throw parsed.errors[0]

  const style = parsed.descriptor.styles.find((entry) => entry.scoped)
  if (!style) throw new Error(name + ' scoped style block is missing')

  const compiled = compileStyle({
    filename: path,
    id: scopeId,
    source: style.content,
    scoped: true,
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]
  postcss.parse(compiled.code, { from: path })

  return {
    source,
    template: parsed.descriptor.template?.content ?? '',
    style: style.content,
    css: compiled.code,
    scopeId,
  }
}

const actualUserScopeId = (UserView as unknown as { __scopeId?: string }).__scopeId
if (!actualUserScopeId) throw new Error('Vite did not attach the UserView scope id')

const sfc = {
  user: readSfc(sourcePaths.user, 'UserView', actualUserScopeId),
  profile: readSfc(sourcePaths.profile, 'ProfileView', 'data-v-b-user-module-profile'),
  statistics: readSfc(sourcePaths.statistics, 'StatisticsView', 'data-v-b-user-module-statistics'),
  achievement: readSfc(sourcePaths.achievement, 'AchievementView', 'data-v-b-user-module-achievement'),
  funAchievement: readSfc(sourcePaths.funAchievement, 'FunAchievementItem', 'data-v-b-user-module-fun-achievement'),
}

function appendStyle(name: string, css: string): HTMLStyleElement {
  const style = document.createElement('style')
  style.dataset.bUserModuleFixture = name
  style.textContent = css
  document.head.append(style)
  fixtureStyles.push(style)
  return style
}

const fixtureStyles: HTMLStyleElement[] = []
let fixtureHost: HTMLDivElement | null = null
let mountedWrapper: ReturnType<typeof mount> | null = null
let previousLocale: typeof i18n.global.locale.value = i18n.global.locale.value
let previousTheme: { existed: boolean; value: string | null } = { existed: false, value: null }
let previousScheme: { existed: boolean; value: string | null } = { existed: false, value: null }

function restoreAttribute(name: string, saved: { existed: boolean; value: string | null }): void {
  if (saved.existed) document.documentElement.setAttribute(name, saved.value ?? '')
  else document.documentElement.removeAttribute(name)
}

function styledNode(
  tag: string,
  scopeId: string,
  className: string,
  children: VNodeChild[] = [],
  attrs: Record<string, string> = {},
) {
  return h(tag, { ...attrs, class: className, [scopeId]: '' }, children)
}

function profileRouteFixture() {
  const scope = sfc.profile.scopeId
  return styledNode('div', scope, 'grm-desktop-profile', [
    styledNode('div', scope, 'grm-desktop-profile__content', [
      styledNode('div', scope, 'grm-desktop-profile__body', [
        styledNode('section', scope, 'grm-desktop-profile__section', [
          styledNode('h2', scope, 'grm-desktop-profile__heading', ['基本信息']),
          styledNode('div', scope, 'grm-desktop-profile__avatar-field', [
            styledNode('input', scope, 'grm-desktop-profile__avatar-input', [], { type: 'file' }),
          ]),
          styledNode('input', scope, 'grm-desktop-profile__input', [], { type: 'text' }),
          styledNode('p', scope, 'grm-desktop-profile__save-feedback grm-desktop-profile__save-error', ['合成错误提示'], {
            role: 'alert',
            'aria-live': 'assertive',
          }),
        ]),
      ]),
    ]),
  ])
}

function statisticsRouteFixture() {
  const scope = sfc.statistics.scopeId
  return styledNode('div', scope, 'grm-desktop-statistics', [
    styledNode('div', scope, 'grm-desktop-statistics__content', [
      styledNode('div', scope, 'grm-desktop-statistics__body', [
        styledNode('section', scope, 'grm-desktop-statistics__section', [
          styledNode('h5', scope, 'grm-desktop-statistics__section-title', ['时间统计']),
          styledNode('div', scope, 'grm-desktop-statistics__time-row', ['合成时间记录']),
        ]),
        styledNode('section', scope, 'grm-desktop-statistics__section', [
          styledNode('h5', scope, 'grm-desktop-statistics__section-title', ['登录日历']),
          styledNode('div', scope, 'grm-desktop-statistics__calendar', [
            styledNode('div', scope, 'grm-desktop-statistics__calendar-grid', [
              styledNode('div', scope, 'grm-desktop-statistics__day is-current-month is-checked', ['1']),
              styledNode('div', scope, 'grm-desktop-statistics__day is-current-month is-today', ['2']),
            ]),
          ]),
        ]),
        styledNode('section', scope, 'grm-desktop-statistics__section', [
          styledNode('h5', scope, 'grm-desktop-statistics__section-title', ['月度报告']),
          styledNode('div', scope, 'grm-desktop-statistics__report', [
            styledNode('div', scope, 'grm-desktop-statistics__report-content', ['合成报告内容']),
          ]),
        ]),
      ]),
    ]),
  ])
}

function achievementRouteFixture() {
  const scope = sfc.achievement.scopeId
  const funScope = sfc.funAchievement.scopeId
  return styledNode('div', scope, 'achievement-view', [
    styledNode('div', scope, 'achievement-content', [
      styledNode('div', scope, 'achievement-body', [
        styledNode('div', scope, 'achievement-stats', [
          styledNode('div', scope, 'stat-item', [
            styledNode('div', scope, 'stat-number', ['3']),
            styledNode('div', scope, 'stat-label', ['已解锁']),
          ]),
          styledNode('div', scope, 'stat-item', [
            styledNode('div', scope, 'stat-number', ['75%']),
            styledNode('div', scope, 'stat-label', ['完成度']),
          ]),
        ]),
        styledNode('div', scope, 'achievement-list', [
          styledNode('div', funScope, 'fun-achievement-item fun-achievement-item--completed', [
            styledNode('div', funScope, 'fun-achievement-item__info', [
              styledNode('span', funScope, 'fun-achievement-item__badge fun-achievement-item__badge--completed', ['已完成']),
              styledNode('progress', funScope, 'fun-achievement-item__progress-bar', [], { max: '100', value: '75' }),
            ]),
          ]),
        ]),
      ]),
    ]),
  ])
}

function makePageRoute(key: PageKey) {
  return defineComponent({
    name: `BUserModule${key}RouteFixture`,
    setup: () => () => {
      if (key === 'profile') return profileRouteFixture()
      if (key === 'statistics') return statisticsRouteFixture()
      return achievementRouteFixture()
    },
  })
}

const RouterHost = defineComponent({
  name: 'BUserModuleRouterHost',
  setup: () => () => h(RouterView),
})

async function mountUserModule() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{
      path: '/users',
      name: 'users',
      component: UserView,
      children: [
        { path: 'profile', name: 'users-profile', component: makePageRoute('profile') },
        { path: 'achievements', name: 'users-achievements', component: makePageRoute('achievements') },
        { path: 'statistics', name: 'users-statistics', component: makePageRoute('statistics') },
      ],
    }],
  })
  await router.push({ name: 'users-profile' })
  await router.isReady()

  fixtureHost = document.createElement('div')
  fixtureHost.id = 'app'
  document.body.append(fixtureHost)
  const wrapper = mount(RouterHost, {
    attachTo: fixtureHost,
    global: { plugins: [router] },
  })
  mountedWrapper = wrapper
  await flushPromises()
  return { wrapper, router }
}

function matchingSelectors(css: string, element: Element, needle: string): string[] {
  const matches: string[] = []
  postcss.parse(css).walkRules((rule) => {
    for (const selector of rule.selectors) {
      if (!selector.includes(needle)) continue
      const themeRequirement = selector.match(/\[data-theme=["']([^"']+)["']\]/)?.[1]
      const schemeRequirement = selector.match(/\[data-color-scheme=["']([^"']+)["']\]/)?.[1]
      if (themeRequirement && document.documentElement.getAttribute('data-theme') !== themeRequirement) continue
      if (schemeRequirement && document.documentElement.getAttribute('data-color-scheme') !== schemeRequirement) continue
      try {
        if (element.matches(selector)) matches.push(selector)
      } catch {
        // A selector that the current DOM engine cannot parse is not proof of a match.
      }
    }
  })
  return matches
}

function matchingDeclarations(css: string, element: Element, property: string): string[] {
  const values: string[] = []
  postcss.parse(css).walkRules((rule) => {
    const selectorMatches = rule.selectors.some((selector) => {
      try {
        return element.matches(selector)
      } catch {
        return false
      }
    })
    if (selectorMatches) {
      rule.walkDecls(property, (declaration) => {
        values.push(declaration.value)
      })
    }
  })
  return values
}

function selectorsContaining(css: string, needle: string): string[] {
  const selectors: string[] = []
  postcss.parse(css).walkRules((rule) => {
    selectors.push(...rule.selectors.filter((selector) => selector.includes(needle)))
  })
  return selectors
}

function setTheme(theme: ThemeKey, scheme: SchemeKey): void {
  document.documentElement.setAttribute('data-theme', theme)
  document.documentElement.setAttribute('data-color-scheme', scheme)
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  previousTheme = {
    existed: document.documentElement.hasAttribute('data-theme'),
    value: document.documentElement.getAttribute('data-theme'),
  }
  previousScheme = {
    existed: document.documentElement.hasAttribute('data-color-scheme'),
    value: document.documentElement.getAttribute('data-color-scheme'),
  }
  setTheme('b', 'light')

  appendStyle('tokens', [
    ':root {',
    '  --spacing-md: 12px;',
    '  --spacing-lg: 16px;',
    '  --spacing-xl: 24px;',
    '  --radius-xl: 20px;',
    '  --bg-primary: rgb(248, 247, 243);',
    '  --bg-card: rgb(252, 251, 247);',
    '  --bg-secondary: rgb(242, 241, 236);',
    '  --bg-input: rgb(230, 228, 220);',
    '  --bg-input-hover: rgb(220, 218, 208);',
    '  --bg-hover: rgb(220, 218, 208);',
    '  --border-color: rgb(190, 188, 178);',
    '  --text-primary: rgb(42, 43, 39);',
    '  --text-secondary: rgb(91, 93, 84);',
    '  --text-inverse: rgb(255, 255, 255);',
    '  --action-primary-fg: rgb(255, 255, 255);',
    '  --color-primary: rgb(96, 118, 83);',
    '  --color-primary-soft: rgb(225, 232, 216);',
    '  --status-success-soft: rgba(46, 117, 72, 0.12);',
    '  --color-primary-hover: rgb(78, 100, 67);',
    '  --color-primary-active: rgb(63, 83, 55);',
  ].join('\n') + '\n')
  appendStyle('fun-achievement-item', sfc.funAchievement.css)
  appendStyle('user-view', sfc.user.css)
  appendStyle('profile-view', sfc.profile.css)
  appendStyle('statistics-view', sfc.statistics.css)
  appendStyle('achievement-view', sfc.achievement.css)
})

afterEach(async () => {
  mountedWrapper?.unmount()
  mountedWrapper = null
  fixtureHost?.remove()
  fixtureHost = null
  for (const style of [...fixtureStyles].reverse()) {
    style.remove()
    const index = fixtureStyles.indexOf(style)
    if (index >= 0) fixtureStyles.splice(index, 1)
  }
  restoreAttribute('data-theme', previousTheme)
  restoreAttribute('data-color-scheme', previousScheme)
  i18n.global.locale.value = previousLocale
})

describe('B user module cohesion', () => {
  it('keeps all three child routes under the same module and scopes B paint to light and dark', async () => {
    const { wrapper, router } = await mountUserModule()
    const module = wrapper.get('.user-content').element
    expect(module.getAttribute('data-reading-surface')).toBe('module')
    expect(wrapper.findAll('[data-reading-surface="module"]')).toHaveLength(1)

    const routes: Array<{ name: string; href: string; root: string; css: string; target: string }> = [
      { name: 'users-profile', href: '/users/profile', root: '.grm-desktop-profile', css: sfc.profile.css, target: '.grm-desktop-profile__section' },
      { name: 'users-achievements', href: '/users/achievements', root: '.achievement-view', css: sfc.achievement.css, target: '.stat-item' },
      { name: 'users-statistics', href: '/users/statistics', root: '.grm-desktop-statistics', css: sfc.statistics.css, target: '.grm-desktop-statistics__calendar' },
    ]

    for (const route of routes) {
      if (router.currentRoute.value.name !== route.name) {
        await wrapper.get(`a[href="${route.href}"]`).trigger('click')
        await flushPromises()
      }
      expect(router.currentRoute.value.name).toBe(route.name)
      expect(wrapper.get('.user-content').element).toBe(module)
      expect(wrapper.findAll('[data-reading-surface="module"]')).toHaveLength(1)

      const target = wrapper.get(`${route.root} ${route.target}`).element
      const outsideModule = module.cloneNode(true) as HTMLElement
      outsideModule.removeAttribute('data-reading-surface')
      fixtureHost?.append(outsideModule)
      const outsideTarget = outsideModule.querySelector(`${route.root} ${route.target}`)
      expect(outsideTarget).not.toBeNull()
      for (const scheme of ['light', 'dark'] as const) {
        setTheme('b', scheme)
        const liveMatches = matchingSelectors(route.css, target, 'data-theme="b"')
        const outsideMatches = matchingSelectors(route.css, outsideTarget as Element, 'data-theme="b"')
        const compiledBSelectors = selectorsContaining(route.css, 'data-theme').join('\n')
        const compiledPageSelectors = selectorsContaining(route.css, 'grm-desktop-profile').join('\n')
        expect(liveMatches, `${route.href} compiled selectors:\n${compiledBSelectors}\nPage selectors:\n${compiledPageSelectors}`).not.toHaveLength(0)
        expect(outsideMatches, `${route.href} outside module selectors:\n${compiledBSelectors}\nPage selectors:\n${compiledPageSelectors}`).toHaveLength(0)
      }
      outsideModule.remove()

      for (const theme of ['a', 'd'] as const) {
        setTheme(theme, 'light')
        const leakedMatches = matchingSelectors(route.css, target, 'data-theme="b"')
        expect(leakedMatches, `${route.href} theme=${document.documentElement.getAttribute('data-theme')} matched=${leakedMatches.join(' | ')}`).toHaveLength(0)
      }
    }

    setTheme('b', 'light')
    const userRoot = wrapper.get('.user-view').element
    const nav = wrapper.get('.user-nav').element
    for (const scheme of ['light', 'dark'] as const) {
      setTheme('b', scheme)
      expect(matchingSelectors(sfc.user.css, userRoot, 'data-theme="b"')).not.toHaveLength(0)
      expect(matchingSelectors(sfc.user.css, nav, 'data-theme="b"')).not.toHaveLength(0)
      expect(matchingDeclarations(sfc.user.css, userRoot, 'margin')).toContain('var(--spacing-xl)')
      expect(matchingDeclarations(sfc.user.css, module, 'border-radius')).toContain('var(--radius-xl)')
      expect(getComputedStyle(nav).boxShadow).toBe('none')
      expect(matchingDeclarations(sfc.user.css, nav, 'border-bottom-width')).toContain('1px')
    }
    for (const theme of ['a', 'd'] as const) {
      setTheme(theme, 'light')
      expect(matchingSelectors(sfc.user.css, userRoot, 'data-theme="b"')).toHaveLength(0)
      expect(matchingSelectors(sfc.user.css, nav, 'data-theme="b"')).toHaveLength(0)
    }
    setTheme('b', 'light')
    expect(getComputedStyle(wrapper.get('.user-body').element).overflow).toBe('auto')
    expect(getComputedStyle(wrapper.get('.user-page-workspace').element).maxWidth).toBe('768px')
  })

  it('keeps the profile, statistics, and achievement states visible on the shared sheet', async () => {
    const { wrapper } = await mountUserModule()
    const module = wrapper.get('.user-content').element

    const profileSection = wrapper.get('.grm-desktop-profile__section').element
    const avatar = wrapper.get('.grm-desktop-profile__avatar-input').element
    const nameInput = wrapper.get('.grm-desktop-profile__input').element
    expect(getComputedStyle(profileSection).backgroundColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/)
    expect(getComputedStyle(profileSection).maxWidth).toBe('512px')
    expect(matchingDeclarations(sfc.profile.css, avatar, 'background')).toContain('var(--bg-input, var(--bg-primary))')
    expect(matchingDeclarations(sfc.profile.css, nameInput, 'background')).toContain('var(--bg-input, var(--bg-primary))')

    await wrapper.get('a[href="/users/statistics"]').trigger('click')
    await flushPromises()
    const calendar = wrapper.get('.grm-desktop-statistics__calendar').element
    const checkedDay = wrapper.get('.grm-desktop-statistics__day.is-checked').element
    const sectionTitle = wrapper.get('.grm-desktop-statistics__section-title').element
    expect(getComputedStyle(calendar).backgroundColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/)
    expect(getComputedStyle(calendar).borderTopWidth).toBe('0px')
    expect(matchingDeclarations(sfc.statistics.css, checkedDay, 'background')).toContain('var(--color-primary-soft, var(--bg-hover))')
    expect(matchingSelectors(sfc.statistics.css, sectionTitle, 'data-theme="b"')).not.toHaveLength(0)
    expect(matchingDeclarations(sfc.statistics.css, sectionTitle, 'border-bottom-width')).toContain('1px')
    expect(getComputedStyle(sectionTitle).backgroundColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/)

    await wrapper.get('a[href="/users/achievements"]').trigger('click')
    await flushPromises()
    const statItem = wrapper.get('.achievement-stats .stat-item').element
    const achievementItem = wrapper.get('.fun-achievement-item').element
    const badge = wrapper.get('.fun-achievement-item__badge--completed').element
    const progress = wrapper.get('.fun-achievement-item__progress-bar').element
    const externalItem = document.createElement('div')
    externalItem.className = 'fun-achievement-item'
    module.append(externalItem)

    for (const scheme of ['light', 'dark'] as const) {
      setTheme('b', scheme)
      expect(getComputedStyle(statItem).backgroundColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/)
      expect(matchingSelectors(sfc.achievement.css, achievementItem, '.fun-achievement-item')).not.toHaveLength(0)
      expect(matchingDeclarations(sfc.achievement.css, achievementItem, 'background')).toContain('transparent')
      expect(matchingDeclarations(sfc.achievement.css, achievementItem, 'box-shadow')).toContain('none')
      expect(matchingDeclarations(sfc.funAchievement.css, badge, 'background-color')).toContain('var(--status-success-soft)')
      const tokens = readFileSync(resolve(process.cwd(), 'src/styles/base/tokens.css'), 'utf8')
      const successPaint = matchingDeclarations(tokens, document.documentElement, '--status-success-soft')
      expect(successPaint.length, scheme + ' success role resolves on the active root').toBeGreaterThan(0)
      const opacity = /rgba\([^)]+,\s*(\d*\.?\d+)\)$/.exec(successPaint[successPaint.length - 1])?.[1]
      expect(Number(opacity), scheme + ' completion badge stays visible').toBeGreaterThan(0)
      expect(matchingSelectors(sfc.achievement.css, externalItem, '.fun-achievement-item')).toHaveLength(0)
      expect(matchingSelectors(sfc.achievement.css, badge, '.fun-achievement-item')).toHaveLength(0)
      expect(matchingSelectors(sfc.achievement.css, progress, '.fun-achievement-item')).toHaveLength(0)
      expect(matchingSelectors(sfc.funAchievement.css, badge, '.fun-achievement-item__badge--completed')).not.toHaveLength(0)
      expect(matchingSelectors(sfc.funAchievement.css, progress, '.fun-achievement-item__progress-bar')).not.toHaveLength(0)
    }

    expect(wrapper.findAll('[data-reading-surface="module"]')).toHaveLength(1)
    expect(getComputedStyle(wrapper.get('.user-body').element).overflow).toBe('auto')
  })

  it('preserves feedback and achievement hooks and renders real checked-day and today states', async () => {
    expect(sfc.user.template.match(/data-reading-surface="module"/g)).toHaveLength(1)
    expect(sfc.profile.template).toContain('data-avatar-editor')
    expect(sfc.profile.template).toContain('role="alert"')
    expect(sfc.profile.template).toContain('aria-live="assertive"')
    expect(sfc.profile.template).toContain('aria-busy="true"')
    expect(sfc.profile.template).toContain(':disabled')
    expect(sfc.achievement.template).toContain('{{ achievementProgress }}%')
    expect(sfc.achievement.template).toContain('<fun-achievement-item')
    expect(sfc.achievement.style).not.toMatch(/:deep\(\s*\*\s*\)/)

    const previousApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    if (previousApi?.configurable === false) throw new Error('Cannot replace the fixture electronAPI')
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date(2026, 9, 1, 12))
    let storedProfile = {
      name: 'calendar-state-fixture', joinDate: new Date().toISOString(),
      loginHistory: [] as string[], checkInDays: [] as string[], totalUsageTime: 0,
    }
    Object.defineProperty(window, 'electronAPI', {
      configurable: true, writable: true,
      value: {
        sqliteGetUser: async () => ({ ok: true, user: storedProfile }),
        sqliteSaveUser: async (profile: typeof storedProfile) => {
          storedProfile = profile
          return { ok: true }
        },
        sqliteGetPageData: async () => ({ ok: true, data: [] }),
      },
    })
    try {
      mountedWrapper = mount(StatisticsView, { global: { plugins: [FunUI, i18n] } })
      await flushPromises()
      expect(mountedWrapper.findAll('.grm-desktop-statistics__day')).toHaveLength(42)
      const currentDay = mountedWrapper.get('.grm-desktop-statistics__day.is-current-month.is-today')
      expect(currentDay.classes()).toContain('is-checked')
      expect(currentDay.attributes('aria-current')).toBe('date')
      expect(currentDay.attributes('aria-label')).toContain('2026-10-01 已登录 今天')
      expect(currentDay.get('.grm-desktop-statistics__day-number').text()).toBe('1')
      expect(mountedWrapper.find('.grm-desktop-statistics__day.is-other-month').exists()).toBe(true)
      expect(storedProfile.checkInDays).toEqual(['2026-10-01'])
    } finally {
      mountedWrapper?.unmount()
      mountedWrapper = null
      if (previousApi) Object.defineProperty(window, 'electronAPI', previousApi)
      else Reflect.deleteProperty(window, 'electronAPI')
      vi.useRealTimers()
    }
  })
})
