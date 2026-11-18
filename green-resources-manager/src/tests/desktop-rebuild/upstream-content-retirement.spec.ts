import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import HelpView from '../../pages/HelpView.vue'
import ChangelogView from '../../pages/ChangelogView.vue'
import GlobalDialogHost from '../../components/app-shell/GlobalDialogHost.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import { changelogEntries, getLatestChangelogEntry } from '../../data/changelog'
import { getInsertDriveDialog } from '../../services/dialogRegistry'

const ROOT = process.cwd()
const read = (relativePath: string): string => readFileSync(resolve(ROOT, relativePath), 'utf8')

const oldHelpFiles = [
  'src/components/help/HelpSidebar.vue',
  'src/components/help/HelpSection.vue',
  'src/components/help/sections/index.ts',
  'src/components/help/sections/IntroSection.vue',
  'src/components/help/sections/GeneralSection.vue',
  'src/components/help/sections/GameSection.vue',
  'src/components/help/sections/ImageSection.vue',
  'src/components/help/sections/VideoSection.vue',
  'src/components/help/sections/NovelSection.vue',
  'src/components/help/sections/WebsiteSection.vue',
  'src/components/help/sections/AudioSection.vue',
  'src/components/help/sections/ApiSection.vue',
  'src/components/help/sections/FaqSection.vue',
  'src/components/help/sections/SupportSection.vue',
  'src/components/help/sections/AboutSection.vue',
  'src/components/help/sections/api-pages/ApiGamesSection.vue',
  'src/components/help/sections/api-pages/ApiMangaSection.vue',
  'src/components/help/sections/api-pages/ApiVideosSection.vue',
  'src/components/help/sections/api-pages/ApiNovelsSection.vue',
  'src/components/help/sections/api-pages/ApiWebsitesSection.vue',
  'src/components/help/sections/api-pages/ApiAudioSection.vue',
]

const localeFiles = [
  'src/locales/zh-CN/help.json',
  'src/locales/en/help.json',
  'src/locales/ja/help.json',
  'src/locales/zh-TW/help.json',
]

const currentProjectNotices: Record<string, string> = {
  "src/locales/zh-CN/help.json": "myhub 自有代码采用 MIT。第三方组件、角色与素材分别保留其许可证和权利说明。",
  "src/locales/zh-TW/help.json": "myhub 自有程式碼採用 MIT。第三方元件、角色與素材分別保留其授權條款和權利說明。",
  "src/locales/en/help.json": "Original myhub code is licensed under MIT. Third-party components, characters, and artwork retain their respective licenses and rights.",
  "src/locales/ja/help.json": "myhub 独自のコードには MIT ライセンスが適用されます。サードパーティ製コンポーネント、キャラクター、素材には、それぞれのライセンスおよび権利に関する表記が適用されます。"
}

const originalEntries = changelogEntries.slice()
const originalLanguage = getCurrentLanguage()
const mountedWrappers: VueWrapper[] = []

const modalStub = {
  props: { modelValue: { type: Boolean, default: false } },
  emits: ['update:modelValue'],
  template: `
    <div class="modal-stub">
      <button type="button" class="modal-stub__close" @click="$emit('update:modelValue', false)">关闭</button>
      <slot />
      <slot name="footer" />
    </div>
  `,
}

const dialogStubs = {
  FunModal: modalStub,
  InsertDriveDialog: { template: '<div class="insert-drive-stub" />' },
  'fun-notification': { template: '<div class="notification-stub" />' },
  'fun-alert': { template: '<div class="alert-stub" />' },
  'fun-confirm-dialog': { template: '<div class="confirm-stub" />' },
}

function mountDialogHost(options: { isFolderWindow?: boolean } = {}): VueWrapper {
  const wrapper = mount(GlobalDialogHost, {
    props: { showVersionModal: true, isFolderWindow: options.isFolderWindow ?? false },
    global: { plugins: [i18n], stubs: dialogStubs },
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

function unmount(wrapper: VueWrapper): void {
  wrapper.unmount()
  const index = mountedWrappers.indexOf(wrapper)
  if (index >= 0) mountedWrappers.splice(index, 1)
}

beforeEach(() => {
  setLanguage('zh-CN')
  changelogEntries.splice(0, changelogEntries.length)
})

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  changelogEntries.splice(0, changelogEntries.length, ...originalEntries)
  setLanguage(originalLanguage)
})

describe('upstream content retirement', () => {
  it('keeps HelpView standalone and exposes only the three verified safety principles', () => {
    const wrapper = mount(HelpView)
    mountedWrappers.push(wrapper)

    expect(wrapper.find('.grm-help-view').exists()).toBe(true)
    expect(wrapper.findAll('.grm-help-view__principle')).toHaveLength(3)
    expect(wrapper.text()).toContain('管理记录与本地文件分开')
    expect(wrapper.text()).toContain('先确认外置存储硬盘')
    expect(wrapper.text()).toContain('批量添加请使用统一入口')
    expect(wrapper.find('.help-view').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'HelpSidebar' }).exists()).toBe(false)

    unmount(wrapper)
  })

  it('removes the retired help component files only after their imports are closed', () => {
    const helpSource = read('src/pages/HelpView.vue')
    const retiredNames = [
      'HelpSidebar', 'HelpSection', 'IntroSection', 'GeneralSection', 'GameSection',
      'ImageSection', 'VideoSection', 'NovelSection', 'WebsiteSection', 'AudioSection',
      'ApiSection', 'FaqSection', 'SupportSection', 'AboutSection', 'ApiGamesSection',
      'ApiMangaSection', 'ApiVideosSection', 'ApiNovelsSection', 'ApiWebsitesSection',
      'ApiAudioSection',
    ]

    for (const name of retiredNames) expect(helpSource).not.toContain(name)
    for (const path of oldHelpFiles) expect(existsSync(resolve(ROOT, path))).toBe(false)
  })

  it('keeps all four help locales on the same minimal schema without retired copy', () => {
    const expectedKeys = [
      'title', 'heading', 'description', 'principles',
      'guidesHeading', 'guides', 'sourceVersion', 'licenses',
    ]
    const expectedPrincipleKeys = ['recordSeparation', 'storageBinding', 'batchImport']
    const expectedGuideIds = [
      'addResource',
      'browseResources',
      'categoriesAndTags',
      'searchAndFavorites',
      'sidebarAndDisplay',
      'profileAndSettings',
    ]
    const expectedGuideKeys = ['title', 'steps', 'actions']
    const expectedActionKeys = ['label', 'target']

    for (const path of localeFiles) {
      const locale = JSON.parse(read(path)) as {
        title: string
        heading: string
        description: string
        principles: Record<string, { title: string; body: string }>
        guidesHeading: string
        guides: Record<string, {
          title: string
          steps: string[]
          actions: Array<{ label: string; target: string }>
        }>
        sourceVersion: string
        licenses: { project: string; thirdParty: string }
      }
      expect(Object.keys(locale)).toEqual(expectedKeys)
      expect(Object.keys(locale.principles)).toEqual(expectedPrincipleKeys)
      expect(locale.guidesHeading.trim().length).toBeGreaterThan(0)
      expect(Object.keys(locale.guides)).toEqual(expectedGuideIds)
      expect(typeof locale.sourceVersion).toBe('string')
      expect(locale.sourceVersion.trim().length).toBeGreaterThan(0)
      expect(Object.keys(locale.licenses)).toEqual(['project', 'thirdParty'])
      expect(locale.licenses.project.trim().length).toBeGreaterThan(0)
      expect(locale.licenses.thirdParty.trim().length).toBeGreaterThan(0)

      for (const guideId of expectedGuideIds) {
        const guide = locale.guides[guideId]
        expect(Object.keys(guide)).toEqual(expectedGuideKeys)
        expect(guide.title.trim().length).toBeGreaterThan(0)
        expect(guide.steps.length).toBeGreaterThanOrEqual(2)
        if (guideId === 'profileAndSettings') {
          expect(guide.steps).toHaveLength(5)
        } else {
          expect(guide.steps.length).toBeLessThanOrEqual(3)
        }
        expect(guide.steps.every((step) => typeof step === 'string' && step.trim().length > 0)).toBe(true)
        expect(guide.actions.length).toBeGreaterThan(0)

        for (const action of guide.actions) {
          expect(Object.keys(action)).toEqual(expectedActionKeys)
          expect(action.label.trim().length).toBeGreaterThan(0)
          expect(action.target.trim().length).toBeGreaterThan(0)
        }
      }
      const { licenses, ...productCopy } = locale
      expect(licenses.project).toBe(currentProjectNotices[path])
      expect(JSON.stringify(productCopy)).not.toMatch(/PolyForm|developer|author|GitHub/i)
    }
  })

  it('keeps empty, matching, and non-matching non-empty lookup behavior explicit', () => {
    expect(changelogEntries).toHaveLength(0)
    expect(getLatestChangelogEntry('v0.7.4')).toBeUndefined()

    const entry = { version: 'v-test', date: '2099-01-01' }
    changelogEntries.push(entry)
    expect(getLatestChangelogEntry('0.7.4')).toEqual(entry)
    expect(getLatestChangelogEntry('v-test')).toEqual(entry)

    const wrapper = mount(ChangelogView)
    mountedWrappers.push(wrapper)
    expect(wrapper.find('.grm-changelog-view__empty').exists()).toBe(false)
    expect(wrapper.find('.grm-changelog-view__list').exists()).toBe(true)

    unmount(wrapper)
  })

  it('shows an honest empty changelog state when no published entry exists', () => {
    expect(changelogEntries).toHaveLength(0)
    const wrapper = mount(ChangelogView)
    mountedWrappers.push(wrapper)

    expect(wrapper.get('.grm-changelog-view__empty').text()).toBe('暂无已发布的更新记录')
    expect(wrapper.find('.grm-changelog-view__list').exists()).toBe(false)

    unmount(wrapper)
  })

  it('mounts the startup version modal only for non-empty data and keeps one close event', async () => {
    changelogEntries.push({ version: 'v-test', date: '2099-01-01' })
    const wrapper = mountDialogHost()

    expect(wrapper.find('.modal-stub').exists()).toBe(true)
    await wrapper.get('.modal-stub__close').trigger('click')
    expect(wrapper.emitted('close-version-modal')).toHaveLength(1)
    expect(getInsertDriveDialog()).not.toBeNull()

    unmount(wrapper)
    expect(getInsertDriveDialog()).toBeNull()
  })

  it('does not mount the startup version modal when the published data is empty', () => {
    const wrapper = mountDialogHost()

    expect(wrapper.find('.modal-stub').exists()).toBe(false)
    expect(getInsertDriveDialog()).not.toBeNull()

    unmount(wrapper)
    expect(getInsertDriveDialog()).toBeNull()
  })

  it('does not mount the startup version modal for a folder window even with published data', () => {
    changelogEntries.push({ version: 'v-test', date: '2099-01-01' })
    const wrapper = mountDialogHost({ isFolderWindow: true })

    expect(wrapper.find('.modal-stub').exists()).toBe(false)

    unmount(wrapper)
    expect(getInsertDriveDialog()).toBeNull()
  })

  it('keeps the host guard and registration lifecycle in the production source', () => {
    const source = read('src/components/app-shell/GlobalDialogHost.vue')

    expect(source).toContain('v-if="!isFolderWindow && changelogEntries.length > 0"')
    expect(source).toContain("emit('close-version-modal')")
    expect(source).toContain('registerInsertDriveDialog')
    expect(source).toContain('unregisterInsertDriveDialog')
    // 空数据时宿主不应模拟关闭；只有真实用户关闭非空弹窗才会上抛持久化入口。
    const wrapper = mountDialogHost()
    expect(wrapper.emitted('close-version-modal')).toBeUndefined()
    unmount(wrapper)
  })

  it('keeps page roots compatible with the shared main owner and bounded scrolling', () => {
    const helpSource = read('src/pages/HelpView.vue')
    const changelogSource = read('src/pages/ChangelogView.vue')

    expect(helpSource).not.toContain('<main')
    expect(changelogSource).not.toContain('<main')
    expect(helpSource).toContain('height: 100%')
    expect(helpSource).toContain('min-height: 0')
    expect(changelogSource).toContain('height: 100%')
    expect(changelogSource).toContain('min-height: 0')
    expect(helpSource).not.toContain('text-transform: uppercase')
    expect(helpSource).not.toContain('letter-spacing: 0.12em')
    expect(helpSource).not.toContain('box-shadow:')
  })
})
