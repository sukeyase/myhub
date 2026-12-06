import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import GlobalBatchImportHost from '../components/app-shell/GlobalBatchImportHost.vue'
import BatchImportMetadataStep from '../components/batch-import/BatchImportMetadataStep.vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import {
  __resetCoordinatorForTest,
  useBatchImportCoordinator,
  type ResourcePageImportContext,
} from '../composables/useBatchImportCoordinator'
import type { CategoryRecord } from '../types/category'
import type { ImportCandidate } from '../types/batch-import'
import type { PageConfig } from '../types/page'
import zhCN from '../locales/zh-CN'
import zhTW from '../locales/zh-TW'
import en from '../locales/en'
import ja from '../locales/ja'

type Locale = 'zh-CN' | 'zh-TW' | 'en' | 'ja'

const ACTUAL_LOCALE_MESSAGES = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  en,
  ja,
}

const NOVEL_PATH = 'C:\\owned-import-fixture\\novel.txt'

const NOVEL_PAGE: PageConfig = {
  id: 'novels',
  name: '小说',
  icon: 'novel',
  type: 'Novel',
  order: 1,
}

const CURRENT_NOVEL_CATEGORY: CategoryRecord = {
  id: 'novels',
  kind: 'system',
  displayName: '我的小说',
  icon: 'novel',
  color: '',
  description: '',
  allowedResourceTypes: ['novel'],
  parentId: null,
  sortOrder: 1,
  isHidden: false,
  version: 1,
  createdAt: '2026-10-24T00:00:00.000Z',
  updatedAt: '2026-10-24T00:00:00.000Z',
}

const LOCALE_CASES = [
  {
    locale: 'zh-CN',
    novelType: '小说',
    fileType: '文件',
    folderType: '文件夹',
    singleImage: '单图',
    videoFolder: '番剧',
    audioFolder: '音频文件夹',
    confirmImport: '确认处理 1 个候选项',
    confirmIntro: '已选择 1 个候选项。确认后将按导入规则处理，重复项不会重复添加，实际导入数量以结果摘要为准。',
  },
  {
    locale: 'zh-TW',
    novelType: '小說',
    fileType: '檔案',
    folderType: '資料夾',
    singleImage: '單圖',
    videoFolder: '番劇',
    audioFolder: '音訊資料夾',
    confirmImport: '確認處理 1 個候選項目',
    confirmIntro: '已選擇 1 個候選項目。確認後將依匯入規則處理，重複項目不會重複新增，實際匯入數量以結果摘要為準。',
  },
  {
    locale: 'en',
    novelType: 'Novels',
    fileType: 'File',
    folderType: 'Folder',
    singleImage: 'Single Image',
    videoFolder: 'Anime',
    audioFolder: 'Audio Folder',
    confirmImport: 'Process 1 selected candidates',
    confirmIntro: 'You selected 1 candidates. Import rules will be applied without adding duplicates. The result summary will show the actual number imported.',
  },
  {
    locale: 'ja',
    novelType: '小説',
    fileType: 'ファイル',
    folderType: 'フォルダー',
    singleImage: '画像',
    videoFolder: 'アニメ',
    audioFolder: 'オーディオフォルダ',
    confirmImport: '選択した 1 件の候補を処理',
    confirmIntro: '1 件の候補を選択しています。インポート規則に従って処理し、重複項目は追加しません。実際のインポート件数は結果の概要で確認できます。',
  },
] as const satisfies ReadonlyArray<{
  locale: Locale
  novelType: string
  fileType: string
  folderType: string
  singleImage: string
  videoFolder: string
  audioFolder: string
  confirmImport: string
  confirmIntro: string
}>

function makeCandidate(overrides: Partial<ImportCandidate> = {}): ImportCandidate {
  return {
    absolutePath: NOVEL_PATH,
    relativePath: 'novel.txt',
    kind: 'file',
    name: 'novel.txt',
    extension: '.txt',
    suggestedResourceType: 'novel',
    warning: null,
    ...overrides,
  }
}

function makeContext(): ResourcePageImportContext {
  return {
    pageId: 'novels',
    resourceType: 'Novel',
    existingItems: { value: [{ resourcePath: NOVEL_PATH }] },
    saveData: vi.fn().mockResolvedValue(undefined),
    notify: { toast: vi.fn() },
    mgPageId: 'novels',
    onCleanup: vi.fn(),
  }
}

function installSyntheticElectronApi(candidates: ImportCandidate[]) {
  const api = {
    importSelectFolderSource: vi.fn(async () => ({
      success: true as const,
      sourceToken: 'owned-source-token',
      displayPath: 'C:\\owned-import-fixture',
      kind: 'folder' as const,
    })),
    importScanFolderSource: vi.fn(async () => ({
      success: true as const,
      candidates,
      warnings: [],
    })),
    importSourceRelease: vi.fn(async () => ({ ok: true })),
    mediaGroupStartDraftScanFromImportSource: vi.fn(async () => ({
      ok: false,
      code: 'SYNTHETIC_NOT_USED',
      message: 'synthetic fixture',
    })),
    mediaGroupRevokeDraft: vi.fn(async () => ({ ok: true, state: 'revoked' })),
    createStorageBinding: vi.fn(async () => ({
      success: false,
      error: { code: 'SYNTHETIC_NOT_USED', message: '' },
    })),
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: api,
  })
  return api
}

function createLocale(locale: Locale) {
  return createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'zh-CN',
    messages: ACTUAL_LOCALE_MESSAGES,
  })
}

type HostInstance = InstanceType<typeof GlobalBatchImportHost>

let priorElectronDescriptor: PropertyDescriptor | undefined
let ownedAppRoot: HTMLDivElement | null = null
let globalEntry: HTMLButtonElement | null = null
let wrapper: VueWrapper<HostInstance> | null = null
let coordinator: ReturnType<typeof useBatchImportCoordinator> | null = null
let context: ResourcePageImportContext | null = null
let api: ReturnType<typeof installSyntheticElectronApi> | null = null
let activeI18n: ReturnType<typeof createLocale> | null = null
const contextDisposers: Array<() => void> = []

function getHost(): VueWrapper<HostInstance> {
  if (!wrapper) throw new Error('Host fixture is not mounted')
  return wrapper
}

function getCoordinator() {
  if (!coordinator) throw new Error('Coordinator fixture is not initialized')
  return coordinator
}

function getContext(): ResourcePageImportContext {
  if (!context) throw new Error('Page context fixture is not initialized')
  return context
}

function getApi() {
  if (!api) throw new Error('Synthetic IPC fixture is not initialized')
  return api
}

async function openGlobalEntry(expectedTargetName?: string): Promise<void> {
  if (!globalEntry) throw new Error('Global entry fixture is not mounted')
  globalEntry.focus()
  globalEntry.click()
  await flushPromises()
  const target = getHost().find('.target-page-item')
  expect(target.exists(), 'global entry should open the current target list').toBe(true)
  if (expectedTargetName) expect(target.find('.target-page-name').text()).toBe(expectedTargetName)
  await target.trigger('click')
  await flushPromises()
  await getHost().vm.$nextTick()
  expect(getCoordinator().state.phase).toBe('selecting-candidates')
}

async function openResourcePageEntry(): Promise<void> {
  const currentCoordinator = getCoordinator()
  const currentContext = getContext()
  contextDisposers.push(currentCoordinator.registerPageContext('novels', currentContext))
  await currentCoordinator.openForResourcePage(currentContext)
  await flushPromises()
  await getHost().vm.$nextTick()
  expect(currentCoordinator.state.phase).toBe('selecting-candidates')
}

async function selectCandidateAndOpenMetadata(): Promise<void> {
  const selectAll = getHost().find('.batch-import__select-all input[type="checkbox"]')
  expect(selectAll.exists(), 'candidate selection should be visible').toBe(true)
  const candidateBoxes = getHost().findAll('.batch-import__file-item .batch-import__checkbox')
  if (candidateBoxes.some((box) => !(box.element as HTMLInputElement).checked)) {
    await selectAll.trigger('change')
  }
  await getHost().find('.batch-import__button--confirm').trigger('click')
  await getHost().vm.$nextTick()
}

async function openConfirmStep(): Promise<void> {
  await getHost().find('.batch-import__button--confirm').trigger('click')
  await getHost().vm.$nextTick()
}

async function submitConfirmedCandidates(): Promise<void> {
  await getHost().find('.batch-import__button--confirm').trigger('click')
  await flushPromises()
  await getHost().vm.$nextTick()
  expect(getCoordinator().state.phase).toBe('summary')
}

function expectCandidateSafeConfirmation(expected: (typeof LOCALE_CASES)[number]): void {
  const currentHost = getHost()
  const currentContext = getContext()
  const targetAndSourceRows = currentHost.findAll('.batch-import-confirm__row')

  expect(targetAndSourceRows).toHaveLength(4)
  expect.soft(targetAndSourceRows[0].find('.batch-import-confirm__value').text()).toBe('我的小说')
  expect.soft(targetAndSourceRows[1].find('.batch-import-confirm__value').text()).toBe(expected.novelType)
  expect.soft(currentHost.find('.batch-import-confirm__count--ok .batch-import-confirm__count-num').text()).toBe('0')
  expect.soft(currentHost.find('.batch-import-confirm__count--dup .batch-import-confirm__count-num').text()).toBe('1')
  expect.soft(currentHost.find('.batch-import-confirm__intro').text()).toBe(expected.confirmIntro)
  expect.soft(currentHost.find('.batch-import__button--confirm').text()).toBe(expected.confirmImport)
  expect(currentContext.saveData).not.toHaveBeenCalled()
  expect(api?.createStorageBinding).not.toHaveBeenCalled()
}

beforeEach(() => {
  __resetCoordinatorForTest()
  priorElectronDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  coordinator = useBatchImportCoordinator()
  context = makeContext()
  api = installSyntheticElectronApi([makeCandidate()])

  if (document.getElementById('app')) {
    throw new Error('Presentation spec requires an isolated #app root owned by this test')
  }
  ownedAppRoot = document.createElement('div')
  ownedAppRoot.id = 'app'
  globalEntry = document.createElement('button')
  globalEntry.type = 'button'
  globalEntry.textContent = 'Open batch import'
  const hostMount = document.createElement('div')
  ownedAppRoot.append(globalEntry, hostMount)
  document.body.appendChild(ownedAppRoot)

  const navigateTo = vi.fn((pageId: string) => {
    contextDisposers.push(getCoordinator().registerPageContext(pageId, getContext()))
  })
  activeI18n = createLocale('zh-CN')
  wrapper = mount(GlobalBatchImportHost, {
    attachTo: hostMount,
    global: { plugins: [activeI18n] },
    props: {
      pages: [NOVEL_PAGE],
      registryCategories: [CURRENT_NOVEL_CATEGORY],
      navigateTo,
    },
  })
  globalEntry.addEventListener('click', () => getHost().vm.openBatchImport())
})

afterEach(async () => {
  getCoordinator().close()
  wrapper?.unmount()
  await flushPromises()
  for (let index = contextDisposers.length - 1; index >= 0; index -= 1) {
    contextDisposers[index]()
  }
  contextDisposers.length = 0
  __resetCoordinatorForTest()
  if (priorElectronDescriptor) {
    Object.defineProperty(window, 'electronAPI', priorElectronDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  priorElectronDescriptor = undefined
  ownedAppRoot?.remove()
  ownedAppRoot = null
  globalEntry = null
  wrapper = null
  coordinator = null
  context = null
  api = null
  activeI18n = null
})

describe('batch import presentation through the real host, dialog, coordinator, and locale bundles', () => {
  it.each(LOCALE_CASES)(
    '$locale localizes the novel type and duplicate-safe confirmation through both entry paths',
    async (expected) => {
      if (!activeI18n) throw new Error('Locale fixture is not initialized')
      activeI18n.global.locale.value = expected.locale
      await openGlobalEntry('我的小说')
      await selectCandidateAndOpenMetadata()
      expect.soft(getHost().find('.batch-import-metadata__target').text()).toBe('我的小说')
      expect.soft(getHost().find('.batch-import-metadata__type').text()).toBe(expected.novelType)
      await openConfirmStep()
      expectCandidateSafeConfirmation(expected)

      getCoordinator().close()
      await flushPromises()
      await getHost().vm.$nextTick()

      await openResourcePageEntry()
      await selectCandidateAndOpenMetadata()
      expect.soft(getHost().find('.batch-import-metadata__target').text()).toBe('我的小说')
      expect.soft(getHost().find('.batch-import-metadata__type').text()).toBe(expected.novelType)
      await openConfirmStep()
      expectCandidateSafeConfirmation(expected)
    },
  )

  it.each(LOCALE_CASES)(
    '$locale localizes unknown file/folder fallbacks and keeps distinct resource identities',
    (expected) => {
      if (!activeI18n || !ownedAppRoot) throw new Error('Locale and DOM fixtures are not initialized')
      activeI18n.global.locale.value = expected.locale

      const candidates = [
        makeCandidate({ absolutePath: 'C:\\owned-display\\manual.PDF', relativePath: 'manual.PDF', name: 'manual.PDF', extension: '.PDF', suggestedResourceType: null }),
        makeCandidate({ absolutePath: 'C:\\owned-display\\README', relativePath: 'README', name: 'README', extension: '', suggestedResourceType: null }),
        makeCandidate({ absolutePath: 'C:\\owned-display\\Collection', relativePath: 'Collection', name: 'Collection', kind: 'folder', extension: '', suggestedResourceType: null }),
        makeCandidate({ absolutePath: 'C:\\owned-display\\cover.webp', relativePath: 'cover.webp', name: 'cover.webp', extension: '.webp', suggestedResourceType: 'single-image' }),
        makeCandidate({ absolutePath: 'C:\\owned-display\\season', relativePath: 'season', name: 'season', kind: 'folder', extension: '', suggestedResourceType: 'animation' }),
        makeCandidate({ absolutePath: 'C:\\owned-display\\album', relativePath: 'album', name: 'album', kind: 'folder', extension: '', suggestedResourceType: 'audioFolder' }),
      ]
      const mountPoint = document.createElement('div')
      ownedAppRoot.appendChild(mountPoint)
      let metadataWrapper: VueWrapper | null = null
      try {
        metadataWrapper = mount(BatchImportMetadataStep, {
          attachTo: mountPoint,
          global: { plugins: [activeI18n] },
          props: {
            descriptor: PRODUCTION_RESOURCE_CLASS_MAP.Novel,
            candidates,
            tags: [],
            targetName: '我的小说',
            rootPath: 'C:\\owned-display',
          },
        })
        const labels = metadataWrapper.findAll('.batch-import-metadata__type').map((label) => label.text())
        expect(labels).toEqual([
          'PDF',
          expected.fileType,
          expected.folderType,
          expected.singleImage,
          expected.videoFolder,
          expected.audioFolder,
        ])
      } finally {
        metadataWrapper?.unmount()
        mountPoint.remove()
      }
    },
  )

  it('keeps an all-duplicate selection confirmable and reports zero saves from the real service', async () => {
    await openGlobalEntry()
    await selectCandidateAndOpenMetadata()
    await openConfirmStep()
    expect(getHost().find('.batch-import-confirm__count--ok .batch-import-confirm__count-num').text()).toBe('0')
    expect(getHost().find('.batch-import-confirm__count--dup .batch-import-confirm__count-num').text()).toBe('1')
    expect(getContext().saveData).not.toHaveBeenCalled()

    await submitConfirmedCandidates()
    const summary = getCoordinator().state.summary
    expect(summary?.succeeded).toBe(0)
    expect(summary?.duplicate).toBe(1)
    expect(summary?.failed).toBe(0)
    expect(getContext().saveData).not.toHaveBeenCalled()
    expect(getApi().createStorageBinding).not.toHaveBeenCalled()
    expect(getContext().existingItems.value).toHaveLength(1)
  })

  it('shows mixed new, duplicate, and incompatible items from the actual service summary', async () => {
    const candidates = [
      makeCandidate({ name: 'existing.txt', relativePath: 'existing.txt' }),
      makeCandidate({
        absolutePath: 'C:\\owned-import-fixture\\new.txt',
        name: 'new.txt',
        relativePath: 'new.txt',
      }),
      makeCandidate({
        absolutePath: 'C:\\owned-import-fixture\\tool.exe',
        name: 'tool.exe',
        relativePath: 'tool.exe',
        extension: '.exe',
        suggestedResourceType: 'game',
      }),
    ]
    getApi().importScanFolderSource.mockResolvedValue({ success: true, candidates, warnings: [] })

    await openGlobalEntry()
    await selectCandidateAndOpenMetadata()
    await openConfirmStep()
    expect(getHost().find('.batch-import-confirm__count--ok .batch-import-confirm__count-num').text()).toBe('1')
    expect(getHost().find('.batch-import-confirm__count--dup .batch-import-confirm__count-num').text()).toBe('1')
    expect(getHost().find('.batch-import-confirm__count--skip .batch-import-confirm__count-num').text()).toBe('1')

    await submitConfirmedCandidates()
    const summary = getCoordinator().state.summary
    expect(summary?.succeeded).toBe(1)
    expect(summary?.duplicate).toBe(1)
    expect(summary?.skipped).toBe(1)
    expect(summary?.failed).toBe(0)
    expect(getContext().saveData).toHaveBeenCalledTimes(1)
    expect(getContext().existingItems.value).toHaveLength(2)
  })

  it('keeps a save failure in the result summary and rolls back only the owned in-memory addition', async () => {
    getContext().existingItems.value = []
    getContext().saveData = vi.fn(async () => { throw new Error('synthetic owned save failure') })
    await openGlobalEntry()
    await selectCandidateAndOpenMetadata()
    await openConfirmStep()

    await submitConfirmedCandidates()
    const summary = getCoordinator().state.summary
    expect(summary?.succeeded).toBe(0)
    expect(summary?.failed).toBe(1)
    expect(summary?.items[0]?.status).toBe('failed')
    expect(getContext().saveData).toHaveBeenCalledTimes(1)
    expect(getContext().existingItems.value).toHaveLength(0)
  })

  it('uses the current page name for a hidden but valid direct page entry when registry data is absent', async () => {
    await getHost().setProps({ pages: [{ ...NOVEL_PAGE, isHidden: true }], registryCategories: [] })
    await openResourcePageEntry()
    await selectCandidateAndOpenMetadata()
    expect(getHost().find('.batch-import-metadata__target').text()).toBe('小说')
  })
})
