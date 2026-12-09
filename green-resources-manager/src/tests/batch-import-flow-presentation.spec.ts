import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import GlobalBatchImportHost from '../components/app-shell/GlobalBatchImportHost.vue'
import BatchImportConfirmStep from '../components/batch-import/BatchImportConfirmStep.vue'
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
    importScanSelectedSources: vi.fn(async () => ({
      success: true as const,
      rootPath: 'C:\\owned-import-fixture',
      sourceToken: 'owned-selected-source-token',
      candidates,
      warnings: [],
    })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true as const, data: [] as unknown[] })),
    categoryList: vi.fn(async () => ({
      ok: true as const,
      data: { categories: [] as Array<{ id: string; allowedResourceTypes?: string[] }> },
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

async function openGlobalEntry(expectedTargetName?: string, source: 'folder' | 'files' = 'folder'): Promise<void> {
  if (!globalEntry) throw new Error('Global entry fixture is not mounted')
  globalEntry.focus()
  globalEntry.click()
  await flushPromises()
  const target = getHost().find('.target-page-item')
  expect(target.exists(), 'global entry should open the current target list').toBe(true)
  if (expectedTargetName) expect(target.find('.target-page-name').text()).toBe(expectedTargetName)
  if (source === 'files') {
    const sourceButtons = getHost().findAll('.global-batch-import__source-switch button')
    expect(sourceButtons).toHaveLength(2)
    await sourceButtons[1].trigger('click')
  }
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
  it('falls back to raw title only for legacy previews and labels an explicit empty display name as required', async () => {
    if (!activeI18n) throw new Error('Locale fixture is not initialized')
    const legacyPackage = {
      packageId: 'legacy-package', title: 'Raw resource title', creatorName: 'Creator',
      still: 1, gif: 0, video: 1, memberCount: 2, resourceCount: 2, staticPlan: null,
      createOrLinkCategory: false,
    }
    const confirmation = mount(BatchImportConfirmStep, {
      global: { plugins: [activeI18n] },
      props: {
        targetName: 'Target', sourceType: 'Folder', selectedCount: 2, importable: 2,
        duplicate: 0, skipped: 0, conflict: 0, finalTags: [], groupCount: 0, memberCount: 0,
        packagePreview: [legacyPackage], packagePreviewSummary: 'one package', rootPath: 'C:\\owned-fixture',
      },
    })

    expect(confirmation.get('.batch-import-confirm__packages li strong').text()).toBe('Raw resource title')
    await confirmation.setProps({ packagePreview: [{ ...legacyPackage, displayName: '' }] })
    expect(confirmation.get('.batch-import-confirm__packages li strong').text())
      .toBe(String(activeI18n.global.t('common.batchImport.smartPackagesDisplayNameRequired')))
    confirmation.unmount()
  })

  it('routes only a real external file drop from the global chooser into the shared auto-classify workbench', async () => {
    const file = new File(['synthetic'], 'novel.txt', { type: 'text/plain' })
    const getPathForFile = vi.fn((value: File) => value === file ? NOVEL_PATH : '')
    Object.assign(api, { getPathForFile })
    const onBubble = vi.fn()
    document.addEventListener('drop', onBubble)

    getHost().vm.openBatchImport()
    await flushPromises()
    const dropZone = getHost().find('.global-batch-import__drop-zone')
    expect(dropZone.exists()).toBe(true)

    const urlDrop = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent
    Object.defineProperty(urlDrop, 'dataTransfer', { value: { files: [], types: ['text/uri-list'], dropEffect: 'none' } })
    dropZone.element.dispatchEvent(urlDrop)
    expect(urlDrop.defaultPrevented).toBe(false)
    expect(onBubble).toHaveBeenCalledOnce()

    const drop = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [file], types: ['Files'], dropEffect: 'none' } })
    dropZone.element.dispatchEvent(drop)
    await flushPromises()

    expect(drop.defaultPrevented).toBe(true)
    expect(onBubble).toHaveBeenCalledOnce()
    expect(getPathForFile).toHaveBeenCalledWith(file)
    expect(api?.importScanSelectedSources).toHaveBeenCalledWith({
      source: 'drop', mode: 'auto', operationId: 2, paths: [NOVEL_PATH],
    })
    expect(getCoordinator().state.phase).toBe('selecting-candidates')
    expect(getHost().find('.batch-import__workbench-grid').exists()).toBe(true)
    expect(onBubble).toHaveBeenCalledOnce()
    document.removeEventListener('drop', onBubble)
  })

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

  it('uses the fixed page descriptor for file-source candidates without scanner classification', async () => {
    const legalPageFile = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\page-file.txt',
      relativePath: 'page-file.txt',
      name: 'page-file.txt',
      extension: '.txt',
      suggestedResourceType: 'novel',
      classifiedResourceType: undefined,
    })
    getApi().importScanSelectedSources.mockResolvedValue({
      success: true,
      rootPath: 'C:\\owned-import-fixture',
      sourceToken: 'owned-selected-source-token',
      candidates: [legalPageFile],
      warnings: [],
    })

    await openGlobalEntry('我的小说', 'files')

    expect(getCoordinator().state.smartMode).toBe(true)
    expect(getCoordinator().state.candidates[0].classifiedResourceType).toBeUndefined()
    expect(getHost().find('.batch-import__resource-type').text()).toBe('小说')
    expect(getHost().find('.batch-import__conflict-badge').exists()).toBe(false)
    expect(getHost().get('.batch-import__ready-label').text()).toBe('可导入')
    expect(getHost().findAll('.batch-import__workbench-conflict-counts dd').map((count) => count.text()))
      .toEqual(['0', '0', '0'])
    expect(getHost().findAll('.batch-import__workbench-summary-counts dd').map((count) => count.text()))
      .toEqual(['1', '1', '0', '0'])
    expect(getContext().saveData).not.toHaveBeenCalled()
    expect(getApi().createStorageBinding).not.toHaveBeenCalled()
  })

  it('shows selected smart-package counts and the folded album plan in the live and final confirmation summaries', async () => {
    const stillOne = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Work\\图\\001.jpg',
      relativePath: 'Work/图/001.jpg', name: '001.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage', candidateId: 'still-one',
    })
    const stillTwo = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Work\\图\\002.jpg',
      relativePath: 'Work/图/002.jpg', name: '002.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage', candidateId: 'still-two',
    })
    const gif = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Work\\GIF\\loop.gif',
      relativePath: 'Work/GIF/loop.gif', name: 'loop.gif', extension: '.gif', classifiedResourceType: 'SingleImage', candidateId: 'gif-one',
    })
    const video = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Work\\视频\\clip.mp4',
      relativePath: 'Work/视频/clip.mp4', name: 'clip.mp4', extension: '.mp4', suggestedResourceType: 'video', classifiedResourceType: 'Video', candidateId: 'video-one',
    })
    const mediaCandidates = [stillOne, stillTwo, gif, video]
    const packageCommit = vi.fn()
    Object.assign(getApi(), { mediaGroupCommitSmartPackages: packageCommit })
    ;(getApi().sqliteGetPageData as any).mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'videos' ? [{ resourcePath: video.absolutePath }] : [],
    }))
    ;(getApi().importScanSelectedSources as any).mockImplementation(async (input: any) => ({
      success: true,
      rootPath: 'C:\\owned-import-fixture',
      sourceToken: 'owned-package-source-token',
      candidates: mediaCandidates,
      warnings: [],
      mixedPackageManifest: {
        manifestToken: 'owned-package-manifest',
        sourceToken: 'owned-package-source-token',
        operationId: input.operationId,
        packages: [{
          packageId: 'owned-work', relativePath: 'Work', suggestedTitle: 'Work', suggestedCreator: 'Creator',
          suggestedDisplayName: 'Creator · Work',
          mediaKinds: ['still', 'gif', 'video'], counts: { still: 2, gif: 1, video: 1 },
          members: { still: ['still-one', 'still-two'], gif: ['gif-one'], video: ['video-one'] },
          memberDetails: [], albumCandidateId: 'album', albumEligible: true, autoEligible: true,
          sameKindEligible: false, defaultStaticMode: 'album',
        }],
        candidates: mediaCandidates.map(candidate => ({ candidateId: candidate.candidateId as string, candidate })),
      },
    } as any))

    expect(await getCoordinator().openSmartImport({ source: 'drop', paths: mediaCandidates.map(item => item.absolutePath) })).toBe(true)
    await flushPromises()
    const liveSummary = getHost().find('.batch-import__workbench-packages')
    expect(liveSummary.exists()).toBe(true)
    expect(liveSummary.text()).toContain('所选作品包：1 个，共 3 个媒体项，计划导入 2 个资源')
    expect(liveSummary.text()).toContain('Work')
    expect(liveSummary.text()).toContain('保留为文件夹相册')
    const duplicateVideoRow = getHost().findAll('.batch-import__file-item').find(row => row.text().includes('clip.mp4'))
    expect(duplicateVideoRow).toBeTruthy()
    await duplicateVideoRow!.find('input[type="checkbox"]').setValue(true)
    await flushPromises()
    expect(getHost().find('.batch-import__workbench-packages').text())
      .toContain('所选作品包：1 个，共 4 个媒体项，计划导入 3 个资源')
    expect(getHost().find('.batch-import__workbench-packages').text()).toContain('视频：1')

    const displayNameField = getHost().get('.batch-import-grouping__package-display-name')
    const rawTitleField = getHost().get('.batch-import-grouping__package-title')
    expect((displayNameField.element as HTMLInputElement).value).toBe('Creator · Work')
    await displayNameField.setValue('')
    await flushPromises()
    const workbenchPackage = getHost().get('.batch-import__workbench-package')
    expect(workbenchPackage.find('span').text())
      .toBe(String(activeI18n!.global.t('common.batchImport.smartPackagesDisplayNameRequired')))
    await displayNameField.setValue('Edited package label')
    await rawTitleField.setValue('Raw resource title')
    await selectCandidateAndOpenMetadata()
    await openConfirmStep()
    const packageReview = getHost().find('.batch-import-confirm__packages')
    expect(packageReview.exists()).toBe(true)
    expect(packageReview.text()).toContain('所选作品包：1 个，共 4 个媒体项，计划导入 3 个资源')
    expect(packageReview.text()).toContain('Edited package label')
    expect(packageReview.text()).toContain('Raw resource title')
    expect(packageReview.text()).toContain('Creator')
    expect(packageReview.text()).toContain('保留为文件夹相册')
    expect(packageCommit).not.toHaveBeenCalled()
    expect(getApi().createStorageBinding).not.toHaveBeenCalled()

    getCoordinator().updateMixedPackagePlan('owned-work', { displayName: '' })
    await flushPromises()
    expect(packageReview.text()).toContain(String(activeI18n!.global.t('common.batchImport.smartPackagesDisplayNameRequired')))
  })

  it('previews a complete folder album as Manga for a manga-only category and rejects it when selection becomes incomplete', async () => {
    const stillOne = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Album\\图\\001.jpg',
      relativePath: 'Album/图/001.jpg', name: '001.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage', candidateId: 'album-still-one',
    })
    const stillTwo = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Album\\图\\002.jpg',
      relativePath: 'Album/图/002.jpg', name: '002.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage', candidateId: 'album-still-two',
    })
    const video = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Album\\视频\\clip.mp4',
      relativePath: 'Album/视频/clip.mp4', name: 'clip.mp4', extension: '.mp4', classifiedResourceType: 'Video', candidateId: 'album-video',
    })
    const candidates = [stillOne, stillTwo, video]
    Object.assign(getApi(), { mediaGroupCommitSmartPackages: vi.fn() })
    getApi().categoryList.mockResolvedValue({
      ok: true,
      data: { categories: [{ id: 'custom-manga-only', allowedResourceTypes: ['manga'] }] },
    })
    ;(getApi().importScanSelectedSources as any).mockImplementation(async (input: any) => ({
      success: true,
      rootPath: 'C:\\owned-import-fixture',
      sourceToken: 'owned-manga-album-source',
      candidates,
      warnings: [],
      mixedPackageManifest: {
        manifestToken: 'owned-manga-album-manifest', sourceToken: 'owned-manga-album-source', operationId: input.operationId,
        packages: [{
          packageId: 'album-work', relativePath: 'Album', suggestedTitle: 'Album', suggestedCreator: 'Creator',
          mediaKinds: ['still', 'video'], counts: { still: 2, gif: 0, video: 1 },
          members: { still: ['album-still-one', 'album-still-two'], gif: [], video: ['album-video'] },
          memberDetails: [], albumCandidateId: 'album-folder', albumEligible: true, autoEligible: true,
          sameKindEligible: false, defaultStaticMode: 'album',
        }],
        candidates: candidates.map(candidate => ({ candidateId: candidate.candidateId as string, candidate })),
      },
    } as any))

    expect(await getCoordinator().openSmartImport({
      source: 'drop', paths: candidates.map(candidate => candidate.absolutePath), categoryId: 'custom-manga-only',
    })).toBe(true)
    await flushPromises()
    expect(getCoordinator().getPresentationAllowedResourceTypes()).toEqual(['manga'])
    expect(getCoordinator().state.mixedPackagingAvailable).toBe(true)
    expect(getCoordinator().state.mixedPackagingEnabled).toBe(true)
    expect(getCoordinator().state.mixedPackagePlans).toMatchObject([{ packageId: 'album-work', enabled: true, staticMode: 'album' }])
    expect(getCoordinator().state.mixedPackageManifest?.packages[0].members.still).toEqual(['album-still-one', 'album-still-two'])
    expect(getHost().findAll('.batch-import__file-item input[type="checkbox"]').map(input => (input.element as HTMLInputElement).checked))
      .toEqual([true, true, true])
    expect(getHost().findAll('.batch-import__workbench-conflict-counts dd').map(item => item.text()))
      .toEqual(['0', '1', '0'])
    for (const name of ['001.jpg', '002.jpg']) {
      const stillRow = getHost().findAll('.batch-import__file-item').find(row => row.text().includes(name))
      expect(stillRow).toBeTruthy()
      expect(stillRow!.find('input[type="checkbox"]').element).not.toHaveProperty('disabled', true)
      expect(stillRow!.find('.batch-import__conflict-badge--unsupported').exists()).toBe(false)
      expect(stillRow!.get('.batch-import__resource-type').text()).toBe('漫画')
      expect(stillRow!.get('.batch-import__ready-label').text()).toBe('可导入')
    }
    expect(getHost().find('.batch-import__workbench-packages').text())
      .toContain('所选作品包：1 个，共 2 个媒体项，计划导入 1 个资源')
    expect(getHost().findAll('.batch-import__file-item').find(row => row.text().includes('clip.mp4'))
      ?.find('.batch-import__conflict-badge--unsupported').exists()).toBe(true)

    await selectCandidateAndOpenMetadata()
    for (const name of ['001.jpg', '002.jpg']) {
      const stillRow = getHost().findAll('.batch-import-metadata__item').find(row => row.text().includes(name))
      expect(stillRow?.get('.batch-import-metadata__type').text()).toBe('漫画')
    }
    await getHost().get('.batch-import__button--back').trigger('click')
    const secondStill = getHost().findAll('.batch-import__file-item').find(row => row.text().includes('002.jpg'))
    await secondStill!.find('input[type="checkbox"]').setValue(false)
    await flushPromises()
    const remainingStill = getHost().findAll('.batch-import__file-item').find(row => row.text().includes('001.jpg'))
    expect(remainingStill!.find('.batch-import__conflict-badge--unsupported').exists()).toBe(true)
    expect(remainingStill!.find('.batch-import__ready-label').exists()).toBe(false)
    expect(getHost().findAll('.batch-import__workbench-conflict-counts dd').map(item => item.text()))
      .toEqual(['0', '3', '0'])
    expect(getHost().find('.batch-import__workbench-packages').exists()).toBe(false)
  })

  it('keeps a complete album as separate still images when the category allows images but not Manga', async () => {
    const stillOne = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Album\\图\\001.jpg',
      relativePath: 'Album/图/001.jpg', name: '001.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage', candidateId: 'single-only-still-1',
    })
    const stillTwo = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Album\\图\\002.jpg',
      relativePath: 'Album/图/002.jpg', name: '002.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage', candidateId: 'single-only-still-2',
    })
    const video = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Album\\视频\\clip.mp4',
      relativePath: 'Album/视频/clip.mp4', name: 'clip.mp4', extension: '.mp4', classifiedResourceType: 'Video', candidateId: 'single-only-video',
    })
    const candidates = [stillOne, stillTwo, video]
    Object.assign(getApi(), { mediaGroupCommitSmartPackages: vi.fn() })
    getApi().categoryList.mockResolvedValue({
      ok: true,
      data: { categories: [{ id: 'custom-single-image-only', allowedResourceTypes: ['singleImage'] }] },
    })
    ;(getApi().importScanSelectedSources as any).mockImplementation(async (input: any) => ({
      success: true,
      rootPath: 'C:\\owned-import-fixture',
      sourceToken: 'owned-single-image-album-source',
      candidates,
      warnings: [],
      mixedPackageManifest: {
        manifestToken: 'owned-single-image-album-manifest', sourceToken: 'owned-single-image-album-source', operationId: input.operationId,
        packages: [{
          packageId: 'single-image-album', relativePath: 'Album', suggestedTitle: 'Album', suggestedCreator: 'Creator',
          mediaKinds: ['still', 'video'], counts: { still: 2, gif: 0, video: 1 },
          members: { still: ['single-only-still-1', 'single-only-still-2'], gif: [], video: ['single-only-video'] },
          memberDetails: [], albumCandidateId: 'single-image-album-folder', albumEligible: true, autoEligible: true,
          sameKindEligible: false, defaultStaticMode: 'album',
        }],
        candidates: candidates.map(candidate => ({ candidateId: candidate.candidateId as string, candidate })),
      },
    } as any))

    expect(await getCoordinator().openSmartImport({
      source: 'drop', paths: candidates.map(candidate => candidate.absolutePath), categoryId: 'custom-single-image-only',
    })).toBe(true)
    await flushPromises()
    expect(getCoordinator().getPresentationAllowedResourceTypes()).toEqual(['singleImage'])
    expect(getHost().findAll('.batch-import__file-item input[type="checkbox"]').map(input => (input.element as HTMLInputElement).checked))
      .toEqual([true, true, true])
    expect(getHost().findAll('.batch-import__workbench-conflict-counts dd').map(item => item.text()))
      .toEqual(['0', '1', '0'])
    expect(getHost().find('.batch-import__workbench-packages').text())
      .toContain('所选作品包：1 个，共 2 个媒体项，计划导入 2 个资源')
    expect(getHost().findAll('.batch-import__file-item').find(row => row.text().includes('001.jpg'))
      ?.find('.batch-import__conflict-badge--unsupported').exists()).toBe(false)
    expect(getHost().findAll('.batch-import__file-item').find(row => row.text().includes('002.jpg'))
      ?.find('.batch-import__conflict-badge--unsupported').exists()).toBe(false)
    expect(getHost().findAll('.batch-import__file-item').find(row => row.text().includes('clip.mp4'))
      ?.find('.batch-import__conflict-badge--unsupported').exists()).toBe(true)
  })

  it('keeps Select All and Ctrl+A independent from a disabled work package and its legacy folder candidate', async () => {
    const still = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Work\\图\\001.jpg',
      relativePath: 'Work/图/001.jpg', name: '001.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage', candidateId: 'select-still',
    })
    const video = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Work\\视频\\clip.mp4',
      relativePath: 'Work/视频/clip.mp4', name: 'clip.mp4', extension: '.mp4', classifiedResourceType: 'Video', candidateId: 'select-video',
    })
    const legacyManga = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\Work\\图', relativePath: 'Work/图', name: '图', kind: 'folder',
      extension: '', suggestedResourceType: 'manga', classifiedResourceType: 'Manga', candidateId: 'legacy-manga',
    })
    const candidates = [still, video, legacyManga]
    Object.assign(getApi(), { mediaGroupCommitSmartPackages: vi.fn() })
    ;(getApi().importScanSelectedSources as any).mockImplementation(async (input: any) => ({
      success: true,
      rootPath: 'C:\\owned-import-fixture',
      sourceToken: 'owned-select-all-source',
      candidates: [legacyManga],
      warnings: [],
      mixedPackageManifest: {
        manifestToken: 'owned-select-all-manifest', sourceToken: 'owned-select-all-source', operationId: input.operationId,
        packages: [{
          packageId: 'select-work', relativePath: 'Work', suggestedTitle: 'Work', suggestedCreator: 'Creator',
          mediaKinds: ['still', 'video'], counts: { still: 1, gif: 0, video: 1 },
          members: { still: ['select-still'], gif: [], video: ['select-video'] }, memberDetails: [],
          albumEligible: false, autoEligible: true, sameKindEligible: false, defaultStaticMode: 'singles',
        }],
        candidates: candidates.map(candidate => ({ candidateId: candidate.candidateId as string, candidate })),
      },
    } as any))

    expect(await getCoordinator().openSmartImport({ source: 'drop', paths: [still.absolutePath, video.absolutePath] })).toBe(true)
    await flushPromises()
    expect(getCoordinator().state.mixedPackagePlans[0]).toMatchObject({ packageId: 'select-work', enabled: true })
    expect(getCoordinator().state.candidates.map(candidate => candidate.absolutePath)).toEqual(expect.arrayContaining([still.absolutePath, video.absolutePath]))

    const packageToggle = getHost().find('.batch-import-grouping__package-card-header input[type="checkbox"]')
    await packageToggle.setValue(false)
    await flushPromises()
    expect(getCoordinator().state.mixedPackagePlans[0].enabled).toBe(false)
    expect(getCoordinator().state.candidates.map(candidate => candidate.absolutePath)).toEqual([legacyManga.absolutePath])

    const folderCheckbox = getHost().find('.batch-import__file-item input[type="checkbox"]')
    await folderCheckbox.setValue(false)
    const selectAll = getHost().find('.batch-import__select-all input[type="checkbox"]')
    await selectAll.setValue(true)
    expect(getCoordinator().state.mixedPackagePlans[0].enabled).toBe(false)
    expect(getCoordinator().state.candidates.map(candidate => candidate.absolutePath)).toEqual([legacyManga.absolutePath])

    await getHost().find('.batch-import__candidate-list').trigger('keydown', { key: 'a', ctrlKey: true })
    expect(getCoordinator().state.mixedPackagePlans[0].enabled).toBe(false)
    expect(getCoordinator().state.candidates.map(candidate => candidate.absolutePath)).toEqual([legacyManga.absolutePath])
    expect(getCoordinator().state.candidates.some(candidate => [still.absolutePath, video.absolutePath].includes(candidate.absolutePath))).toBe(false)
  })

  it('projects the active custom-category allowlist into smart candidate and selected preflight', async () => {
    const incompatibleAutoCandidate = makeCandidate({
      absolutePath: 'C:\\owned-import-fixture\\tool.exe',
      relativePath: 'tool.exe',
      name: 'tool.exe',
      extension: '.exe',
      suggestedResourceType: 'game',
      classifiedResourceType: 'Game',
    })
    getApi().importScanSelectedSources.mockResolvedValue({
      success: true,
      rootPath: 'C:\\owned-import-fixture',
      sourceToken: 'owned-selected-source-token',
      candidates: [incompatibleAutoCandidate],
      warnings: [],
    })
    getApi().categoryList.mockResolvedValue({
      ok: true,
      data: { categories: [{ id: 'custom-import-restricted', allowedResourceTypes: ['Novel'] }] },
    })

    await getCoordinator().openSmartImport({
      source: 'drop',
      paths: [incompatibleAutoCandidate.absolutePath],
      categoryId: 'custom-import-restricted',
    })
    await flushPromises()

    expect(getCoordinator().getPresentationAllowedResourceTypes()).toEqual(['novel'])
    expect(getHost().find('.batch-import__conflict-badge--unsupported').exists()).toBe(true)
    expect(getHost().findAll('.batch-import__workbench-conflict-counts dd').map((count) => count.text()))
      .toEqual(['0', '1', '0'])
    expect(getHost().findAll('.batch-import__workbench-summary-counts dd').map((count) => count.text()))
      .toEqual(['1', '0', '0', '1'])
    expect(getContext().saveData).not.toHaveBeenCalled()
    expect(getApi().createStorageBinding).not.toHaveBeenCalled()
  })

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
