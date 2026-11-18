import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import type { SidebarCategoryTagContext } from '../components/app-shell/types'
import AppIcon from '../components/common/AppIcon.vue'
import AdaptiveThemeIcon from '../components/theme-icons/AdaptiveThemeIcon.vue'
import WorkspaceStartPage from '../components/workspace-tabs/WorkspaceStartPage.vue'
import enApp from '../locales/en/app.json'
import jaApp from '../locales/ja/app.json'
import zhCNApp from '../locales/zh-CN/app.json'
import zhTWApp from '../locales/zh-TW/app.json'

const expectedWorkspaceStartKeys = [
  'title',
  'subtitle',
  'shortcutsGroup',
  'openFavorites',
  'openLibrary',
  'searchInput',
  'searchPlaceholder',
  'searchButton',
  'categoriesGroup',
  'categoriesHeading',
  'tagsGroup',
  'tagsHeading',
  'chooseCategory',
  'tagsNotReady',
  'tagsLoading',
  'tagsError',
  'tagsEmpty',
  'selectedTagUnavailable',
  'tagsScopeNote',
  'retryTags',
  'allTags',
  'enterCategory',
  'chooseCategoryAction',
  'addResources',
] as const

const localeMessages = {
  'zh-CN': { app: zhCNApp },
  'zh-TW': { app: zhTWApp },
  en: { app: enApp },
  ja: { app: jaApp },
}

type LocaleCode = keyof typeof localeMessages
type WorkspaceStartLabelKey = Exclude<
  keyof typeof zhCNApp.workspaceStart,
  'enterCategory' | 'chooseCategoryAction'
>

interface WorkspaceStartPageLabels extends Record<WorkspaceStartLabelKey, string> {
  readonly enterCategory: (categoryLabel: string | null) => string
}

interface CategoryOption {
  readonly id: string
  readonly label: string
  readonly icon: string
}

interface StartPageProps {
  readonly categories: readonly CategoryOption[]
  readonly selectedCategoryId: string | null
  readonly tagContext: SidebarCategoryTagContext | null
  readonly selectedTagCanonical: string | null
  readonly searchQuery: string
  readonly themeId: string
  readonly labels: WorkspaceStartPageLabels
}

const localeApps = [
  { locale: 'zh-CN', app: zhCNApp },
  { locale: 'zh-TW', app: zhTWApp },
  { locale: 'en', app: enApp },
  { locale: 'ja', app: jaApp },
] as const

function createOwnedI18n(locale: LocaleCode) {
  return createI18n({
    legacy: false,
    locale,
    messages: localeMessages,
  })
}

type OwnedI18n = ReturnType<typeof createOwnedI18n>

const ownedCleanup: Array<() => void> = []

function ownI18n(locale: LocaleCode): OwnedI18n {
  const instance = createOwnedI18n(locale)
  ownedCleanup.push(() => instance.dispose())
  return instance
}

function labelsFor(instance: OwnedI18n): WorkspaceStartPageLabels {
  const translate = instance.global.t
  return {
    title: translate('app.workspaceStart.title') as string,
    subtitle: translate('app.workspaceStart.subtitle') as string,
    shortcutsGroup: translate('app.workspaceStart.shortcutsGroup') as string,
    openFavorites: translate('app.workspaceStart.openFavorites') as string,
    openLibrary: translate('app.workspaceStart.openLibrary') as string,
    searchInput: translate('app.workspaceStart.searchInput') as string,
    searchPlaceholder: translate('app.workspaceStart.searchPlaceholder') as string,
    searchButton: translate('app.workspaceStart.searchButton') as string,
    categoriesGroup: translate('app.workspaceStart.categoriesGroup') as string,
    categoriesHeading: translate('app.workspaceStart.categoriesHeading') as string,
    tagsGroup: translate('app.workspaceStart.tagsGroup') as string,
    tagsHeading: translate('app.workspaceStart.tagsHeading') as string,
    chooseCategory: translate('app.workspaceStart.chooseCategory') as string,
    tagsNotReady: translate('app.workspaceStart.tagsNotReady') as string,
    tagsLoading: translate('app.workspaceStart.tagsLoading') as string,
    tagsError: translate('app.workspaceStart.tagsError') as string,
    tagsEmpty: translate('app.workspaceStart.tagsEmpty') as string,
    selectedTagUnavailable: translate('app.workspaceStart.selectedTagUnavailable') as string,
    tagsScopeNote: translate('app.workspaceStart.tagsScopeNote') as string,
    retryTags: translate('app.workspaceStart.retryTags') as string,
    allTags: translate('app.workspaceStart.allTags') as string,
    enterCategory: (categoryLabel) => categoryLabel === null
      ? translate('app.workspaceStart.chooseCategoryAction') as string
      : translate('app.workspaceStart.enterCategory', { category: categoryLabel }) as string,
    addResources: translate('app.workspaceStart.addResources') as string,
  }
}

function mountPage(instance: OwnedI18n, props: StartPageProps) {
  const root = document.createElement('div')
  document.body.append(root)

  try {
    const wrapper = mount(WorkspaceStartPage, {
      attachTo: root,
      global: { plugins: [instance] },
      props,
    })
    ownedCleanup.push(() => {
      try {
        wrapper.unmount()
      } finally {
        root.remove()
      }
    })
    return wrapper
  } catch (error) {
    root.remove()
    throw error
  }
}

function makeTagContext(
  categoryId: string,
  overrides: Partial<Pick<SidebarCategoryTagContext, 'facets' | 'loading' | 'error'>> = {},
): SidebarCategoryTagContext {
  return {
    navItemId: `fixture-${categoryId}`,
    categoryId,
    facets: [],
    loading: false,
    error: '',
    ...overrides,
  }
}

function makeEmptyProps(labels: WorkspaceStartPageLabels): StartPageProps {
  return {
    categories: [],
    selectedCategoryId: null,
    tagContext: null,
    selectedTagCanonical: null,
    searchQuery: '',
    themeId: 'd',
    labels,
  }
}

function expectNoRawKeyOrPrivateFixture(wrapper: ReturnType<typeof mountPage>): void {
  const renderedAndAccessibleText = [
    wrapper.text(),
    wrapper.get('.workspace-start-page__shortcuts').attributes('aria-label'),
    wrapper.get('.workspace-start-page__search-input').attributes('aria-label'),
    wrapper.get('.workspace-start-page__category-section').attributes('aria-label'),
    wrapper.get('.workspace-start-page__tag-panel').attributes('aria-label'),
  ].join(' ')

  expect(renderedAndAccessibleText).not.toMatch(/app\.workspaceStart\.[A-Za-z]+/)
  expect(renderedAndAccessibleText).not.toContain('private-fixture-error-marker')
  expect(renderedAndAccessibleText).not.toContain('private-fixture-canonical-marker')
  expect(renderedAndAccessibleText).not.toContain('private-fixture-display-marker')
}

afterEach(() => {
  let cleanupFailed = false
  let firstCleanupError: unknown
  for (const cleanup of ownedCleanup.splice(0).reverse()) {
    try {
      cleanup()
    } catch (error) {
      if (!cleanupFailed) {
        cleanupFailed = true
        firstCleanupError = error
      }
    }
  }
  if (cleanupFailed) throw firstCleanupError
})

describe('workspaceStart four-locale message contract', () => {
  it('contains exactly the approved 24 nonempty string keys in every real locale', () => {
    const expectedKeys = [...expectedWorkspaceStartKeys].sort()

    for (const { locale, app } of localeApps) {
      const namespace = app.workspaceStart
      expect(Object.keys(namespace).sort(), `${locale} workspaceStart keys`).toEqual(expectedKeys)
      expect(Object.keys(namespace), `${locale} workspaceStart key count`).toHaveLength(24)

      for (const [key, value] of Object.entries(namespace)) {
        expect(value, `${locale} workspaceStart.${key}`).toBeTypeOf('string')
        expect(value.trim(), `${locale} workspaceStart.${key} must be nonempty`).not.toBe('')
      }
    }
  })
})

describe('workspaceStart named category interpolation', () => {
  it('translates the same {category} parameter while preserving user display names in all locales', () => {
    const displayNames = [
      '科幻收藏',
      '小説資料',
      'Daily reading',
      'app.workspaceStart.openFavorites',
    ]

    for (const { locale, app } of localeApps) {
      const instance = ownI18n(locale)
      const template = app.workspaceStart.enterCategory
      expect(template.match(/\{[^}]+\}/g), `${locale} interpolation names`).toEqual(['{category}'])

      for (const categoryLabel of displayNames) {
        const translated = instance.global.t('app.workspaceStart.enterCategory', { category: categoryLabel })
        // Use a literal replacement over the imported message as the independent interpolation oracle.
        const expected = template.replace('{category}', categoryLabel)
        expect(translated).toBe(expected)
        expect(translated).toContain(categoryLabel)
        expect(translated).not.toContain('{category}')
        expect(translated).not.toMatch(/^app\.workspaceStart\./)
      }
    }
  })
})

describe('WorkspaceStartPage renders real localized labels through public props', () => {
  for (const { locale } of localeApps) {
    it(`${locale} shows localized empty, loading, error, empty-tag and unavailable states`, async () => {
      const instance = ownI18n(locale)
      const labels = labelsFor(instance)
      const wrapper = mountPage(instance, makeEmptyProps(labels))

      expect(wrapper.get('.workspace-start-page__title').text()).toBe(labels.title)
      expect(wrapper.get('.workspace-start-page__subtitle').text()).toBe(labels.subtitle)
      expect(wrapper.get('.workspace-start-page__shortcuts').attributes('aria-label')).toBe(labels.shortcutsGroup)
      expect(wrapper.findAll('.workspace-start-page__shortcut').map((button) => button.text())).toEqual([
        labels.openFavorites,
        labels.openLibrary,
      ])
      expect(wrapper.get('.workspace-start-page__search-input').attributes('aria-label')).toBe(labels.searchInput)
      expect(wrapper.get('.workspace-start-page__search-input').attributes('placeholder')).toBe(labels.searchPlaceholder)
      expect(wrapper.get('.workspace-start-page__search-submit').text()).toBe(labels.searchButton)
      expect(wrapper.get('.workspace-start-page__category-section').attributes('aria-label')).toBe(labels.categoriesGroup)
      expect(wrapper.get('.workspace-start-page__category-section h2').text()).toBe(labels.categoriesHeading)
      expect(wrapper.get('.workspace-start-page__tag-panel').attributes('aria-label')).toBe(labels.tagsGroup)
      expect(wrapper.get('.workspace-start-page__tag-panel h2').text()).toBe(labels.tagsHeading)
      expect(wrapper.get('.workspace-start-page__tag-state').text()).toBe(labels.chooseCategory)
      expect(wrapper.get('.workspace-start-page__tag-note').text()).toBe(labels.tagsScopeNote)
      expect(wrapper.get('.workspace-start-page__enter').text()).toBe(labels.enterCategory(null))
      expect(wrapper.get('.workspace-start-page__add').text()).toBe(labels.addResources)
      expectNoRawKeyOrPrivateFixture(wrapper)

      const category: CategoryOption = {
        id: 'fiction-fixture',
        label: 'Reading shelf',
        icon: 'novel',
      }
      await wrapper.setProps({
        categories: [category],
        selectedCategoryId: category.id,
        tagContext: null,
      })
      expect(wrapper.get('.workspace-start-page__tag-state').text()).toBe(labels.tagsNotReady)
      expect(wrapper.get('.workspace-start-page__tag-options button').text()).toBe(labels.allTags)
      expect(wrapper.findAllComponents(AdaptiveThemeIcon)).toHaveLength(1)
      expect(wrapper.findAllComponents(AppIcon).length).toBeGreaterThan(0)
      expectNoRawKeyOrPrivateFixture(wrapper)

      const privateFacet = {
        tagCanonical: 'private-fixture-canonical-marker',
        tagDisplay: 'private-fixture-display-marker',
        count: 2,
      }
      await wrapper.setProps({
        selectedTagCanonical: null,
        tagContext: makeTagContext(category.id, { facets: [privateFacet], loading: true }),
      })
      expect(wrapper.get('.workspace-start-page__tag-state').text()).toBe(labels.tagsLoading)
      expect(wrapper.text()).not.toContain(privateFacet.tagDisplay)
      expect(wrapper.get('.workspace-start-page__enter').text()).toBe(labels.enterCategory(category.label))
      expectNoRawKeyOrPrivateFixture(wrapper)

      await wrapper.setProps({
        selectedTagCanonical: privateFacet.tagCanonical,
        tagContext: makeTagContext(category.id, {
          facets: [privateFacet],
          error: 'private-fixture-error-marker',
        }),
      })
      expect(wrapper.get('[role="alert"]').text()).toBe(labels.tagsError)
      expect(wrapper.get('.workspace-start-page__retry').text()).toBe(labels.retryTags)
      expect(wrapper.text()).toContain(labels.selectedTagUnavailable)
      expectNoRawKeyOrPrivateFixture(wrapper)

      await wrapper.setProps({
        selectedTagCanonical: null,
        tagContext: makeTagContext(category.id),
      })
      expect(wrapper.get('.workspace-start-page__tag-state').text()).toBe(labels.tagsEmpty)
      await wrapper.setProps({ selectedTagCanonical: 'removed-fixture-tag' })
      expect(wrapper.text()).toContain(labels.selectedTagUnavailable)
      expectNoRawKeyOrPrivateFixture(wrapper)
    })
  }
})

describe('WorkspaceStartPage enter label follows supplied locale labels', () => {
  it('uses the selected display name, the no-category fallback and replacement labels after a locale change', async () => {
    const english = ownI18n('en')
    const japanese = ownI18n('ja')
    const englishLabels = labelsFor(english)
    const japaneseLabels = labelsFor(japanese)
    const category: CategoryOption = { id: 'books-fixture', label: 'Reading shelf', icon: 'novel' }
    const wrapper = mountPage(english, {
      ...makeEmptyProps(englishLabels),
      categories: [category],
      selectedCategoryId: category.id,
      tagContext: makeTagContext(category.id),
    })

    expect(wrapper.get('.workspace-start-page__enter').text()).toBe(
      english.global.t('app.workspaceStart.enterCategory', { category: category.label }),
    )

    await wrapper.setProps({ labels: japaneseLabels })
    expect(wrapper.get('.workspace-start-page__enter').text()).toBe(
      japanese.global.t('app.workspaceStart.enterCategory', { category: category.label }),
    )

    await wrapper.setProps({
      categories: [],
      selectedCategoryId: null,
      tagContext: null,
    })
    expect(wrapper.get('.workspace-start-page__enter').text()).toBe(
      japanese.global.t('app.workspaceStart.chooseCategoryAction'),
    )

    const japaneseCategory: CategoryOption = {
      id: 'books-fixture',
      label: '小説の棚',
      icon: 'novel',
    }
    await wrapper.setProps({
      categories: [japaneseCategory],
      selectedCategoryId: japaneseCategory.id,
      tagContext: makeTagContext(japaneseCategory.id),
    })
    expect(wrapper.get('.workspace-start-page__enter').text()).toBe(
      japanese.global.t('app.workspaceStart.enterCategory', { category: japaneseCategory.label }),
    )
    expectNoRawKeyOrPrivateFixture(wrapper)
  })
})
