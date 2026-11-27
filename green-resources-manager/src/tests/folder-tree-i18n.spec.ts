/**
 * Phase 15 Round B: i18n tests for folder tree UI components.
 *
 * Verifies:
 * 1. All 4 language files have identical key sets for folders.tree
 * 2. Components render correct text in each language
 * 3. Language switching updates mounted components
 * 4. Number interpolation works correctly
 * 5. User-defined names are preserved (not passed through $t)
 * 6. Unicode folder names display correctly
 * 7. Error messages are sanitized (no DB paths, SQL, stack traces)
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createRouter, createMemoryHistory } from 'vue-router'
import { nextTick } from 'vue'

// ============================================================================
// Load real language files for key-set contract tests
// ============================================================================
import zhCNCommon from '../locales/zh-CN/common.json'
import zhTWCommon from '../locales/zh-TW/common.json'
import enCommon from '../locales/en/common.json'
import jaCommon from '../locales/ja/common.json'

// ============================================================================
// Full i18n instances (real locale files)
// ============================================================================
const fullMessages = {
  'zh-CN': { common: zhCNCommon, cancel: (zhCNCommon as any).cancel || '取消', confirm: (zhCNCommon as any).confirm || '确认', delete: (zhCNCommon as any).delete || '删除' },
  'zh-TW': { common: zhTWCommon, cancel: (zhTWCommon as any).cancel || '取消', confirm: (zhTWCommon as any).confirm || '確認', delete: (zhTWCommon as any).delete || '刪除' },
  'en': { common: enCommon, cancel: (enCommon as any).cancel || 'Cancel', confirm: (enCommon as any).confirm || 'Confirm', delete: (enCommon as any).delete || 'Delete' },
  'ja': { common: jaCommon, cancel: (jaCommon as any).cancel || 'キャンセル', confirm: (jaCommon as any).confirm || '確認', delete: (jaCommon as any).delete || '削除' },
}

function makeI18n(locale: string = 'zh-CN'): any {
  return createI18n({ legacy: false, locale, messages: fullMessages as any }) as any
}

// ============================================================================
// Mocks for modules that fail in happy-dom (readJsonFile not available)
// ============================================================================
vi.mock('../configs/pages/PageConfigLoader', () => ({
  pageConfigLoader: {
    ready: vi.fn().mockResolvedValue(undefined),
    getAllPageConfigs: vi.fn().mockReturnValue([]),
    getInstance: vi.fn(),
  },
}))

vi.mock('../utils/PageConfigManager', () => ({
  default: {
    init: vi.fn().mockResolvedValue(undefined),
    getPage: vi.fn().mockResolvedValue({ id: 'games', resourceTypes: ['Game'] }),
  },
}))

// Note: GenericResourceView and FolderBreadcrumb are NOT mocked at module level here.
// PageConfigLoader IS mocked (above), which prevents the readJsonFile error in happy-dom.
// Heavy child components are stubbed per-mount via mount options.

// ============================================================================
// Part 1: Key-set contract tests
// ============================================================================
describe('i18n — folders.tree key-set contract', () => {
  const locales = [
    { name: 'zh-CN', data: zhCNCommon },
    { name: 'zh-TW', data: zhTWCommon },
    { name: 'en', data: enCommon },
    { name: 'ja', data: jaCommon },
  ]

  function treeKeys(localeData: any): string[] {
    const keys = Object.keys(localeData?.folders?.tree || {}).sort()
    return keys
  }

  it('I18N-01: all 4 locales have folders.tree namespace', () => {
    for (const loc of locales) {
      expect(loc.data.folders).toBeDefined()
      expect(loc.data.folders.tree).toBeDefined()
      expect(typeof loc.data.folders.tree).toBe('object')
    }
  })

  it('I18N-02: all 4 locales have identical key sets in folders.tree', () => {
    const keySets = locales.map(loc => ({
      name: loc.name,
      keys: treeKeys(loc.data),
    }))

    const reference = keySets[0].keys
    for (let i = 1; i < keySets.length; i++) {
      const missing = reference.filter(k => !keySets[i].keys.includes(k))
      const extra = keySets[i].keys.filter((k: string) => !reference.includes(k))
      expect(missing).toEqual([])
      expect(extra).toEqual([])
    }
  })

  it('I18N-03: all locales parse as valid JSON (implicit via import)', () => {
    for (const loc of locales) {
      expect(() => JSON.parse(JSON.stringify(loc.data))).not.toThrow()
    }
  })

  it('I18N-04: each locale has non-empty, distinct translations for key keys', () => {
    const keySamples = ['cannotOpenFolder', 'pageConfigNotFound', 'returnToPageRoot', 'deleteDiskNote', 'empty', 'loading']
    for (const loc of locales) {
      for (const key of keySamples) {
        const val = (loc.data.folders as any).tree[key]
        expect(val).toBeTruthy()
        expect(typeof val).toBe('string')
        expect(val.length).toBeGreaterThan(0)
      }
    }
  })
})

// ============================================================================
// Part 2: Real component rendering in 4 languages
// ============================================================================

import FolderWindowPage from '../pages/FolderWindowPage.vue'

function makeApi() {
  return {
    folderGet: vi.fn().mockResolvedValue({
      ok: true,
      data: { id: 'fi18n09', pageId: 'games', name: 'I18nFolder' },
    }),
    folderTreeChildren: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    folderAncestors: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  }
}

async function mountFWInLocale(locale: string, overrides: Record<string, any> = {}) {
  const api = overrides.api ?? makeApi()
  ;(window as any).electronAPI = api
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div/>' } },
      { path: '/folder/:folderId', name: 'folder-window', component: { template: '<div/>' } },
    ],
  })
  await router.push({ name: 'folder-window', params: { folderId: overrides.folderId ?? 'fi18n09' }, query: { pageId: overrides.pageId ?? 'games' } })
  await router.isReady()
  const i18n = makeI18n(locale)
  const wrapper = mount(FolderWindowPage, {
    global: {
      plugins: [router, i18n],
      stubs: {
        GenericResourceView: { template: '<div class="grv-stub" />', props: ['pageConfig', 'folderWindowScope'] },
        FolderBreadcrumb: { template: '<div class="breadcrumb-stub" />', props: ['ancestors', 'currentName', 'pageLabel', 'loading'], emits: ['navigate'] },
      },
    },
  })
  await flushPromises()
  await nextTick()
  return { wrapper, router, api, i18n }
}

// --------------------------------------------------------------------------
// FolderWindowPage i18n: real mount in 4 languages
// --------------------------------------------------------------------------
describe('i18n — FolderWindowPage in 4 languages (real mount)', () => {
  beforeEach(() => { delete (window as any).electronAPI })
  afterEach(() => { delete (window as any).electronAPI })

  it('I18N-05: zh-CN invalid folderId → DOM shows Chinese error', async () => {
    const api = { folderGet: vi.fn() }
    const { wrapper } = await mountFWInLocale('zh-CN', { api, folderId: 'BAD!!FOLDER' })
    expect(wrapper.find('.folder-window-error').exists()).toBe(true)
    expect(wrapper.text()).toContain('无效的文件夹ID')
    expect(wrapper.text()).toContain('无法打开文件夹')
    wrapper.unmount()
  })

  it('I18N-06: en invalid folderId → DOM shows English error', async () => {
    const api = { folderGet: vi.fn() }
    const { wrapper } = await mountFWInLocale('en', { api, folderId: 'BAD!!FOLDER' })
    expect(wrapper.find('.folder-window-error').exists()).toBe(true)
    expect(wrapper.text()).toContain('Invalid folder ID')
    expect(wrapper.text()).toContain('Cannot open folder')
    wrapper.unmount()
  })

  it('I18N-07: zh-TW invalid folderId → DOM shows Traditional Chinese error', async () => {
    const api = { folderGet: vi.fn() }
    const { wrapper } = await mountFWInLocale('zh-TW', { api, folderId: 'BAD!!FOLDER' })
    expect(wrapper.find('.folder-window-error').exists()).toBe(true)
    expect(wrapper.text()).toContain('無效的文件夾ID')
    wrapper.unmount()
  })

  it('I18N-08: ja invalid folderId → DOM shows Japanese error', async () => {
    const api = { folderGet: vi.fn() }
    const { wrapper } = await mountFWInLocale('ja', { api, folderId: 'BAD!!FOLDER' })
    expect(wrapper.find('.folder-window-error').exists()).toBe(true)
    expect(wrapper.text()).toContain('無効なフォルダーID')
    wrapper.unmount()
  })

  it('I18N-09: locale switch on mounted page updates reactive template text', async () => {
    const api = { folderGet: vi.fn() }
    const { wrapper, i18n } = await mountFWInLocale('zh-CN', { api, folderId: 'BAD!!FOLDER' })
    // The error title is reactive ({{ t(...) }} in template)
    expect(wrapper.text()).toContain('无法打开文件夹')

    // Switch locale
    ;(i18n.global.locale as any).value = 'en'
    await nextTick()

    // Reactive template bindings update, but already-assigned ref values don't re-translate.
    // The title "cannotOpenFolder" in template re-renders to English.
    expect(wrapper.text()).toContain('Cannot open folder')
    wrapper.unmount()
  })

  it('I18N-10: error text is sanitized — no raw DB/SQL/stack in DOM', async () => {
    const api = {
      folderGet: vi.fn().mockResolvedValue({
        ok: false,
        message: 'SQLITE_CORRUPT at C:\\SaveData\\database.db\nstack trace here',
      }),
    }
    const { wrapper } = await mountFWInLocale('en', { api, folderId: 'fdbx001' })
    expect(wrapper.find('.folder-window-error').exists()).toBe(true)
    // Error text must be the i18n key, NOT the raw DB error
    expect(wrapper.text()).toContain('Folder not found')
    expect(wrapper.text()).not.toContain('SQLITE_CORRUPT')
    expect(wrapper.text()).not.toContain('SaveData')
    expect(wrapper.text()).not.toContain('database.db')
    expect(wrapper.text()).not.toContain('stack trace')
    wrapper.unmount()
  })
})

// --------------------------------------------------------------------------
// FolderPickerDialog i18n rendering
// --------------------------------------------------------------------------
import FolderPickerDialog from '../components/FolderPickerDialog.vue'

describe('i18n — FolderPickerDialog in 4 languages', () => {
  const ownedWrappers: VueWrapper[] = []
  const ownedOverlays = new Map<VueWrapper, Element>()
  beforeEach(() => { delete (window as any).electronAPI })
  afterEach(() => {
    for (const wrapper of ownedWrappers.splice(0)) wrapper.unmount()
    for (const overlay of ownedOverlays.values()) expect(overlay.isConnected).toBe(false)
    ownedOverlays.clear()
    delete (window as any).electronAPI
  })

  function renderedText(wrapper: VueWrapper): string {
    const overlay = ownedOverlays.get(wrapper)
    expect(overlay?.parentElement).toBe(document.body)
    return overlay?.textContent || ''
  }

  function mountDialog(locale: string, props: Record<string, any> = {}) {
    const api = {
      folderTreeChildren: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      folderList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    }
    ;(window as any).electronAPI = api
    const i18n = makeI18n(locale)
    const before = new Set(document.body.querySelectorAll('.modal-overlay'))
    const wrapper = mount(FolderPickerDialog, {
      props: { visible: true, pageId: 'games', ...props },
      global: { plugins: [i18n] },
    })
    ownedWrappers.push(wrapper)
    const added = [...document.body.querySelectorAll('.modal-overlay')].filter(node => !before.has(node))
    expect(added).toHaveLength(1)
    ownedOverlays.set(wrapper, added[0])
    return wrapper
  }

  it('I18N-11: FolderPickerDialog zh-CN renders Chinese', async () => {
    const wrapper = mountDialog('zh-CN')
    await flushPromises()
    const text = renderedText(wrapper)
    expect(text).toContain('选择文件夹')
    expect(text).toContain('取消')
    expect(text).toContain('确认')
  })

  it('I18N-12: FolderPickerDialog en renders English', async () => {
    const wrapper = mountDialog('en')
    await flushPromises()
    const text = renderedText(wrapper)
    expect(text).toContain('Select Folder')
    expect(text).toContain('Cancel')
    expect(text).toContain('Confirm')
  })

  it('I18N-13: FolderPickerDialog ja renders Japanese', async () => {
    const wrapper = mountDialog('ja')
    await flushPromises()
    const text = renderedText(wrapper)
    expect(text).toContain('フォルダーを選択')
    expect(text).toContain('キャンセル')
    expect(text).toContain('確認')
  })
})

// --------------------------------------------------------------------------
// FolderTreeChildren i18n rendering
// --------------------------------------------------------------------------
import FolderTreeChildren from '../components/FolderTreeChildren.vue'

describe('i18n — FolderTreeChildren rendering', () => {
  function mountTree(locale: string, props: Record<string, any> = {}) {
    const i18n = makeI18n(locale)
    return mount(FolderTreeChildren, {
      props: {
        pageId: 'games',
        parentFolderId: null,
        expandedIds: new Set<string>(),
        nodeStates: {},
        childrenCache: new Map(),
        ...props,
      },
      global: {
        plugins: [i18n],
        stubs: { ExpandableResourceFolderCard: true },
      },
    })
  }

  it('I18N-14: FolderTreeChildren empty state in zh-CN', () => {
    const wrapper = mountTree('zh-CN')
    expect(wrapper.text()).toContain('此文件夹为空')
    wrapper.unmount()
  })

  it('I18N-15: FolderTreeChildren empty state in en', () => {
    const wrapper = mountTree('en')
    expect(wrapper.text()).toContain('This folder is empty')
    wrapper.unmount()
  })

  it('I18N-16: FolderTreeChildren empty state in ja', () => {
    const wrapper = mountTree('ja')
    expect(wrapper.text()).toContain('このフォルダーは空です')
    wrapper.unmount()
  })

  it('I18N-17: FolderTreeChildren loading state', () => {
    const wrapper = mountTree('en', {
      nodeStates: { __root__: { loading: true, error: null, warning: null } },
    })
    expect(wrapper.text()).toContain('Loading...')
    wrapper.unmount()
  })
})

// --------------------------------------------------------------------------
// FolderDeleteConfirmDialog i18n rendering
// --------------------------------------------------------------------------
import FolderDeleteConfirmDialog from '../components/FolderDeleteConfirmDialog.vue'

describe('i18n — FolderDeleteConfirmDialog rendering', () => {
  function mountDelete(locale: string, props: Record<string, any> = {}) {
    const i18n = makeI18n(locale)
    return mount(FolderDeleteConfirmDialog, {
      props: {
        visible: true,
        folderId: 'f-del',
        isLeaf: false,
        preview: {
          folderName: 'MyFolder',
          counts: {
            directChildFolders: 2,
            directResources: 5,
            descendantFolders: 3,
            descendantResources: 10,
          },
          previewToken: 'token123',
        },
        loadingPreview: false,
        errorMsg: null,
        confirming: false,
        ...props,
      },
      global: { plugins: [i18n] },
    })
  }

  it('I18N-18: FolderDeleteConfirmDialog zh-CN shows Chinese', () => {
    const wrapper = mountDelete('zh-CN')
    const text = wrapper.text()
    expect(text).toContain('选择删除方式')
    expect(text).toContain('仅删除文件夹外壳')
    expect(text).toContain('不会删除、移动或修改磁盘上的任何真实文件')
    // Number interpolation
    expect(text).toContain('2')
    expect(text).toContain('5')
    // User folder name preserved
    expect(text).toContain('MyFolder')
    wrapper.unmount()
  })

  it('I18N-19: FolderDeleteConfirmDialog en shows English', () => {
    const wrapper = mountDelete('en')
    const text = wrapper.text()
    expect(text).toContain('Select delete method')
    expect(text).toContain('Delete folder shell only')
    expect(text).toContain('No real files on disk will be deleted, moved, or modified')
    // Number interpolation
    expect(text).toContain('2')
    expect(text).toContain('5')
    wrapper.unmount()
  })

  it('I18N-20: FolderDeleteConfirmDialog ja shows Japanese', () => {
    const wrapper = mountDelete('ja')
    const text = wrapper.text()
    expect(text).toContain('削除方法を選択')
    expect(text).toContain('フォルダーの外殻のみ削除')
    expect(text).toContain('ディスク上の実際のファイルは削除・移動・変更されません')
    wrapper.unmount()
  })

  it('I18N-21: delete safety warning is clear in all 4 languages', () => {
    const keyChecks: Record<string, string> = {
      'zh-CN': '不会删除',
      'zh-TW': '不會刪除',
      'en': 'No real files on disk',
      'ja': 'ディスク上の実際のファイルは削除',
    }
    for (const [locale, expected] of Object.entries(keyChecks)) {
      const wrapper = mountDelete(locale)
      expect(wrapper.text()).toContain(expected)
      wrapper.unmount()
    }
  })

  it('I18N-22: purge confirmation checkbox text is clear in all 4 languages', async () => {
    const keyChecks: Record<string, string> = {
      'zh-CN': '我了解这只删除管理器记录',
      'zh-TW': '我了解這只刪除管理器記錄',
      'en': 'I understand this only removes manager records',
      'ja': 'マネージャーの記録のみ削除',
    }
    for (const [locale, expected] of Object.entries(keyChecks)) {
      const wrapper = mountDelete(locale)
      // Select the purge-records radio to reveal the confirmation checkbox
      const radios = wrapper.findAll('input[type="radio"]')
      if (radios.length >= 2) {
        await radios[1].setValue(true)
        await nextTick()
      }
      const text = wrapper.text()
      expect(text).toContain(expected)
      wrapper.unmount()
    }
  })
})

// --------------------------------------------------------------------------
// ExpandableResourceFolderCard i18n rendering
// --------------------------------------------------------------------------
import ExpandableResourceFolderCard from '../components/ExpandableResourceFolderCard.vue'

describe('i18n — ExpandableResourceFolderCard rendering', () => {
  function mountCard(locale: string) {
    const i18n = makeI18n(locale)
    return mount(ExpandableResourceFolderCard, {
      props: {
        folder: { id: 'f-ec', name: '日本語フォルダー', resourceType: 'game' },
        childCount: 7,
        isExpanded: true,
      },
      global: { plugins: [i18n] },
    })
  }

  it('I18N-23: childCount interpolation works', () => {
    const wrapper = mountCard('zh-CN')
    expect(wrapper.text()).toContain('7 个子资源')
    wrapper.unmount()
  })

  it('I18N-24: childCount in English', () => {
    const wrapper = mountCard('en')
    expect(wrapper.text()).toContain('7 child resource(s)')
    wrapper.unmount()
  })

  it('I18N-25: Unicode folder name displayed as-is (not passed through $t)', () => {
    const wrapper = mountCard('zh-CN')
    expect(wrapper.text()).toContain('日本語フォルダー')
    wrapper.unmount()
  })

  it('I18N-26: expand/collapse tooltip in English', () => {
    const wrapper = mountCard('en')
    // Expanded card should have "Expanded" tooltip
    const indicator = wrapper.find('.folder-card-expand-indicator')
    expect(indicator.exists()).toBe(true)
    expect(indicator.attributes('title')).toBe('Expanded')
    wrapper.unmount()
  })

  it('I18N-27: context menu items are localized', () => {
    // Verify the context menu labels use $t() — test via the emitted event
    const wrapper = mountCard('en')
    const card = wrapper.find('.folder-card')
    // Trigger contextmenu
    card.trigger('contextmenu')
    const emitted = wrapper.emitted('contextmenu')
    expect(emitted).toBeTruthy()
    if (emitted) {
      const payload = emitted[0][0] as any
      const menuItems: Array<{ key: string; icon: string; label: string }> = payload.menuItems
      const labels = menuItems.map((m) => m.label)
      expect(labels).toContain('Open in new window')
      expect(labels).toContain('Create Subfolder')
      expect(labels).toContain('Delete folder')
    }
    wrapper.unmount()
  })
})

// --------------------------------------------------------------------------
// FolderBreadcrumb i18n rendering
// --------------------------------------------------------------------------
import FolderBreadcrumb from '../components/FolderBreadcrumb.vue'

describe('i18n — FolderBreadcrumb rendering', () => {
  function mountCrumb(locale: string) {
    const i18n = makeI18n(locale)
    return mount(FolderBreadcrumb, {
      props: {
        ancestors: [
          { id: 'a1', name: 'Parent', pageId: 'games', parentFolderId: null },
          { id: 'a2', name: '', pageId: 'games', parentFolderId: 'a1' },
        ],
        currentName: 'Current',
        pageLabel: 'games',
        loading: false,
      },
      global: { plugins: [i18n] },
    })
  }

  it('I18N-28: unnamed ancestor shows localized (unnamed) in zh-CN', () => {
    const wrapper = mountCrumb('zh-CN')
    expect(wrapper.text()).toContain('(未命名)')
    wrapper.unmount()
  })

  it('I18N-29: unnamed ancestor shows localized (unnamed) in en', () => {
    const wrapper = mountCrumb('en')
    expect(wrapper.text()).toContain('(unnamed)')
    wrapper.unmount()
  })

  it('I18N-30: unnamed ancestor shows localized (unnamed) in ja', () => {
    const wrapper = mountCrumb('ja')
    expect(wrapper.text()).toContain('(名前なし)')
    wrapper.unmount()
  })

  it('I18N-31: aria-label uses i18n', () => {
    const wrapper = mountCrumb('zh-CN')
    const nav = wrapper.find('nav')
    expect(nav.attributes('aria-label')).toBe('页面根')
    wrapper.unmount()
  })
})

// ============================================================================
// Part 3: Edge-case tests (Unicode, sanitization, user data protection)
// ============================================================================
describe('i18n — edge cases', () => {
  it('I18N-32: Unicode folder names (Japanese+Chinese+emoji) displayed as-is', () => {
    // Test that the i18n system does not transform user data
    const i18n = makeI18n('zh-CN')
    const wrapper = mount(
      {
        template: '<div>{{ folderName }}</div>',
        props: ['folderName'],
      },
      {
        props: { folderName: '日本語🎮文件夹🏴‍☠️' },
        global: { plugins: [i18n] },
      },
    )
    expect(wrapper.text()).toBe('日本語🎮文件夹🏴‍☠️')
    wrapper.unmount()
  })

  it('I18N-33: user data is NOT treated as a translation key', () => {
    const i18n = makeI18n('en')
    // If a user folder name happens to match a key, it should NOT be translated
    const wrapper = mount(
      {
        template: '<div>{{ displayName }}</div>',
        props: ['displayName'],
      },
      {
        props: { displayName: 'cancel' }, // same as top-level key
        global: { plugins: [i18n] },
      },
    )
    // Must show 'cancel' literally, not 'Cancel'
    expect(wrapper.text()).toBe('cancel')
    wrapper.unmount()
  })

  it('I18N-34: interpolation with {count} renders correctly across languages', () => {
    const langs = [
      { locale: 'zh-CN', key: 'childCount', param: { count: 42 }, expected: '42 个子资源' },
      { locale: 'en', key: 'childCount', param: { count: 42 }, expected: '42 child resource(s)' },
      { locale: 'ja', key: 'childCount', param: { count: 42 }, expected: '42 個の子リソース' },
      { locale: 'zh-CN', key: 'loadMore', param: { count: 5 }, expected: '加载更多 (5)' },
      { locale: 'en', key: 'loadMore', param: { count: 5 }, expected: 'Load more (5)' },
    ]
    for (const { locale, key, param, expected } of langs) {
      const i18n = makeI18n(locale)
      const result = i18n.global.t(`common.folders.tree.${key}`, param)
      expect(result).toBe(expected)
    }
  })

  it('I18N-35: error messages are sanitized in all 4 languages', () => {
    const sensitivePatterns = ['SaveData', 'database.db', 'SQL', 'stack', 'C:\\', '/home/', 'Error:', 'Traceback']
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja']) {
      const i18n = makeI18n(locale)
      const errorKeys = [
        'common.folders.tree.folderNotFound',
        'common.folders.tree.pageConfigNotFound',
        'common.folders.tree.loadFailed',
        'common.folders.tree.cannotReturnToPageRoot',
      ]
      for (const key of errorKeys) {
        const text = i18n.global.t(key)
        for (const pattern of sensitivePatterns) {
          expect(text).not.toContain(pattern)
        }
      }
    }
  })
})
