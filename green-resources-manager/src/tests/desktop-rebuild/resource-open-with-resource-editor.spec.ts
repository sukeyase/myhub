import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { defineComponent, shallowRef } from 'vue'
import { ResourceField } from '../../configs/resources/base/ResourceField'
import { BaseResources } from '../../configs/resources/base/ResourcesDataBase'
import { Game } from '../../configs/resources/game'
import { Manga } from '../../configs/resources/manga'
import { Novel } from '../../configs/resources/novel'
import { SingleImage } from '../../configs/resources/singleImage'
import { Video } from '../../configs/resources/video'
import { VideoFolder } from '../../configs/resources/videoFolder'
import { Website } from '../../configs/resources/website'
import { useResourceCRUD } from '../../composables/useResourceCRUD'
import { __resetThemeAssetsForTest } from '../../composables/themeAssets/useThemeAssets'
import { createScopedResourceSaver } from '../../utils/scopedResourceSaver'
import ResourcesEditDialog from '../../components/ResourcesEditDialog.vue'
import ResourceOpenWithField from '../../components/ResourceOpenWithField.vue'
import type { ResourceOpenWithKind } from '../../types/resourceOpenWith'

const appearanceBoundary = vi.hoisted(() => {
  const handlers = new Set<(detail: Record<string, unknown>) => void>()
  const manager = {
    getAppearance: vi.fn(() => ({ themeId: 'a' })),
    onAppearanceChanged: vi.fn((callback: (detail: Record<string, unknown>) => void) => {
      handlers.add(callback)
      return () => handlers.delete(callback)
    }),
  }
  return { handlers, manager }
})

const dialogPersistence = vi.hoisted(() => ({
  loadSettings: vi.fn(async () => ({ screenshotsPath: '' })),
  saveSettings: vi.fn(async () => true),
  saveThumbnail: vi.fn(async () => '/owned/thumbnail.jpg'),
  deleteThumbnail: vi.fn(async () => true),
}))

vi.mock('../../composables/useAppearance', () => ({
  __esModule: true,
  default: appearanceBoundary.manager,
  useAppearance: () => appearanceBoundary.manager,
}))

vi.mock('../../utils/SaveManager.ts', () => ({
  default: {
    ...dialogPersistence,
    dataDirectory: '/owned/test-data',
    thumbnailDirectories: { videos: '/owned/videos' },
  },
}))

vi.mock('../../utils/NotificationService.ts', () => ({
  default: { native: vi.fn(), toast: vi.fn() },
}))

vi.mock('../../utils/AlertService.ts', () => ({
  default: { warning: vi.fn(), error: vi.fn() },
}))

vi.mock('../../utils/GameEngineDetector.ts', () => ({
  detectGameEngine: vi.fn(async () => null),
}))

type RawResource = Record<string, any>
type OptionsRequest = { kind: ResourceOpenWithKind; resourceChoice?: unknown }

function cloneRow(row: RawResource): RawResource {
  return JSON.parse(JSON.stringify(row)) as RawResource
}

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        settings: {
          openWith: {
            resource: {
              fieldLabel: 'Open with',
              videoFolderLabel: 'Episode video open with',
              followGlobal: 'Follow global',
              inheritedCurrent: 'Current: {choice}',
              mangaFormatNote: 'The selected program must support this format.',
            },
            mode: {
              internalViewer: 'App viewer',
              internalPlayer: 'App player',
              system: 'System default',
              systemBrowser: 'System browser',
              program: 'Program',
            },
            programs: { empty: 'No configured programs.' },
            status: {
              loading: 'Loading options',
              saved: 'Saved',
              invalidChoice: 'Saved choice needs repair.',
              programRemoved: 'Program removed; choose again.',
              programUnavailable: 'Program unavailable.',
              optionsFailed: 'Options unavailable.',
            },
            errors: {
              invalidRequest: 'Invalid request',
              invalidSettings: 'Invalid settings',
              invalidChoice: 'Invalid choice',
              settingsReadFailed: 'Settings unavailable',
              programNotFound: 'Program not found',
              programKindMismatch: 'Program type mismatch',
              programUnavailable: 'Program unavailable',
              targetInvalid: 'Invalid target',
              targetUnavailable: 'Target unavailable',
              dispatchFailed: 'Open failed',
              unsupportedPlatform: 'Unsupported platform',
              apiUnavailable: 'Open-with API unavailable',
              unauthorized: 'Not authorized',
            },
          },
        },
      },
    },
  })
}

function defaultChoice(kind: ResourceOpenWithKind) {
  if (kind === 'website') return { mode: 'system' as const }
  if (kind === 'video') return { mode: 'internal' as const }
  return { mode: 'internal' as const }
}

function successOptions(request: OptionsRequest) {
  const fallback = defaultChoice(request.kind)
  return {
    success: true as const,
    defaultChoice: fallback,
    effectiveChoice: request.resourceChoice ?? fallback,
    programs: [{ id: 'test-program', label: 'Owned test program' }],
    legacy: false,
  }
}

function installElectronApi(overrides: Record<string, unknown> = {}): Record<string, any> {
  const api: Record<string, any> = {
    getResourceOpenWithOptions: vi.fn(async (request: OptionsRequest): Promise<unknown> => successOptions(request)),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    ...overrides,
  }
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
  return api
}

const wrappers = new Set<VueWrapper>()
let previousElectronApi: PropertyDescriptor | undefined

function mountDialog(resourceClass: Function, resourceData: object) {
  const wrapper = mount(ResourcesEditDialog, {
    attachTo: document.body,
    props: {
      visible: true,
      mode: 'edit',
      resourceClass,
      resourceData,
      isElectronEnvironment: false,
    },
    global: {
      plugins: [makeI18n()],
      mocks: { $t: (key: string) => key },
      stubs: {
        AppIcon: true,
        TagSelectionPanel: { template: '<aside />' },
      },
    },
  })
  wrappers.add(wrapper)
  return wrapper
}

function makeWebsiteCrudHost(rows: RawResource[]) {
  let persistedRows = rows.map(cloneRow)
  const api = installElectronApi({
    sqliteSaveResource: vi.fn(async (resourceType: string, data: RawResource) => {
      const index = persistedRows.findIndex(row => String(row.id) === String(data.id) && row.resourceType === resourceType)
      if (index < 0) persistedRows.push(cloneRow(data))
      else persistedRows[index] = cloneRow(data)
      return { ok: true }
    }),
    sqliteGetPageData: vi.fn(async (pageId: string) => ({
      ok: true,
      data: pageId === 'websites' ? persistedRows.map(cloneRow) : [],
    })),
  })

  const Host = defineComponent({
    name: 'ResourceOpenWithCrudHost',
    components: { ResourcesEditDialog },
    setup() {
      const items = shallowRef<Website[]>(persistedRows.map(row => Website.fromJSON(cloneRow(row))))
      const saver = createScopedResourceSaver({
        getSaveData: (item: Website) => item.getSaveData(),
        saveResource: async (resourceType, data) => window.electronAPI!.sqliteSaveResource!(resourceType, data),
        extractId: (item: Website) => String(BaseResources.extractPrimitiveValue(item.id) ?? ''),
        extractResourceType: (item: Website) => String(BaseResources.extractPrimitiveValue(item.resourceType) ?? ''),
      })
      saver.initSnapshots(items.value)

      const onLoad = async () => {
        const result = await window.electronAPI!.sqliteGetPageData!('websites')
        items.value = (result.data ?? []).map((row: RawResource) => Website.fromJSON(cloneRow(row)))
        saver.initSnapshots(items.value)
      }

      const onUpdate = async (id: string, updates: Partial<Website>): Promise<false | void> => {
        const item = items.value.find(candidate => String(BaseResources.extractPrimitiveValue(candidate.id)) === id)
        if (!item) return false
        for (const [key, update] of Object.entries(updates)) {
          const field = (item as any)[key]
          const value = BaseResources.extractPrimitiveValue(update)
          if (field && typeof field === 'object' && 'value' in field) field.value = value
          else (item as any)[key] = value
        }
        await saver.saveDirtyResources(items.value)
      }

      const crud = useResourceCRUD<Website>({
        items,
        onAdd: async () => null,
        onUpdate,
        onDelete: async () => undefined,
        onLoad,
        getItemName: item => String(BaseResources.extractPrimitiveValue(item.name) ?? ''),
        itemType: 'website',
      })

      return { ...crud, items, resourceClass: Website }
    },
    template: `
      <div>
        <button data-testid="open-edit" @click="showEdit(items[0])">Edit website</button>
        <ResourcesEditDialog
          :visible="showEditDialog"
          mode="edit"
          :resource-class="resourceClass"
          :resource-data="editForm"
          @close="closeEdit"
          @confirm="handleEditConfirm"
        />
      </div>
    `,
  })

  const wrapper = mount(Host, {
    attachTo: document.body,
    global: {
      plugins: [makeI18n()],
      mocks: { $t: (key: string) => key },
      stubs: {
        AppIcon: true,
        TagSelectionPanel: { template: '<aside />' },
      },
    },
  })
  wrappers.add(wrapper)
  return { wrapper, api, get persistedRows() { return persistedRows } }
}

beforeEach(() => {
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  dialogPersistence.loadSettings.mockClear()
  dialogPersistence.saveSettings.mockClear()
  dialogPersistence.saveThumbnail.mockClear()
  dialogPersistence.deleteThumbnail.mockClear()
  appearanceBoundary.handlers.clear()
  __resetThemeAssetsForTest()
})

afterEach(async () => {
  for (const wrapper of [...wrappers].reverse()) wrapper.unmount()
  wrappers.clear()
  await flushPromises()
  __resetThemeAssetsForTest()
  if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
  else Reflect.deleteProperty(window, 'electronAPI')
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('resource open-with editor and existing CRUD', () => {
  it.each([
    { name: 'Website', resourceClass: Website, rawType: 'website', kind: 'website' as const, videoFolder: false, create: (data: RawResource) => Website.fromJSON(data) },
    { name: 'SingleImage', resourceClass: SingleImage, rawType: 'single-image', kind: 'singleImage' as const, videoFolder: false, create: (data: RawResource) => SingleImage.fromJSON(data) },
    { name: 'Manga', resourceClass: Manga, rawType: 'manga', kind: 'manga' as const, videoFolder: false, create: (data: RawResource) => Manga.fromJSON(data) },
    { name: 'Video', resourceClass: Video, rawType: 'movie', kind: 'video' as const, videoFolder: false, create: (data: RawResource) => Video.fromJSON(data) },
    { name: 'VideoFolder', resourceClass: VideoFolder, rawType: 'animation', kind: 'video' as const, videoFolder: true, create: (data: RawResource) => VideoFolder.fromJSON(data) },
  ])('$name editor resolves its actual constructor and raw type to $kind', async ({ resourceClass, rawType, kind, videoFolder, create }) => {
    installElectronApi()
    const resource = create({
      id: `editor-${rawType}`,
      name: 'Owned resource',
      resourceType: rawType,
      resourcePath: 'C:\\QA\\resource',
      openWith: { mode: 'program', programId: 'test-program' },
    })
    const wrapper = mountDialog(resourceClass, resource)
    await flushPromises()

    const field = wrapper.findComponent(ResourceOpenWithField)
    expect(field.exists()).toBe(true)
    expect(field.props('kind')).toBe(kind)
    expect(field.props('videoFolder')).toBe(videoFolder)
    expect((window as any).electronAPI.getResourceOpenWithOptions).toHaveBeenCalledWith({
      kind,
      resourceChoice: { mode: 'program', programId: 'test-program' },
    })
  })

  it('does not add the field to Game or Novel editors', async () => {
    installElectronApi()
    const unsupported = [
      { resourceClass: Game, resource: Game.fromJSON({ id: 'unsupported-game', resourceType: 'game' }) },
      { resourceClass: Novel, resource: Novel.fromJSON({ id: 'unsupported-novel', resourceType: 'novel' }) },
    ]
    for (const { resourceClass, resource } of unsupported) {
      const wrapper = mountDialog(resourceClass, resource)
      await flushPromises()
      expect(wrapper.findComponent(ResourceOpenWithField).exists()).toBe(false)
      wrapper.unmount()
      wrappers.delete(wrapper)
    }
  })

  it('keeps a cloned choice draft isolated when the real editor is canceled', async () => {
    installElectronApi()
    const resource = Website.fromJSON({
      id: 'cancel-open-with',
      name: 'Cancel test',
      resourceType: 'website',
      resourcePath: 'https://example.invalid',
      openWith: { mode: 'program', programId: 'test-program' },
    })
    const originalChoice = resource.openWith.value as { mode: string; programId: string }
    const wrapper = mountDialog(Website, resource)
    await flushPromises()
    const draftChoice = (wrapper.vm as any).formData.openWith as { mode: string; programId: string }
    expect(draftChoice).not.toBe(originalChoice)

    draftChoice.programId = 'draft-only-change'
    document.body.querySelector<HTMLButtonElement>('.modal-overlay .btn-cancel')!.click()
    await flushPromises()

    expect(originalChoice.programId).toBe('test-program')
    expect(resource.openWith.value).toEqual({ mode: 'program', programId: 'test-program' })
    expect((window as any).electronAPI.sqliteSaveResource).not.toHaveBeenCalled()
  })

  it('fetches options with null for a removed program while preserving the damaged original choice', async () => {
    const api = installElectronApi()
    api.getResourceOpenWithOptions.mockImplementation(async (request: OptionsRequest) => {
      if (request.resourceChoice !== null) {
        return { success: false, code: 'OPEN_WITH_PROGRAM_NOT_FOUND', error: 'redacted' }
      }
      return successOptions(request)
    })
    const removedChoice = { mode: 'program', programId: 'removed-program' }
    const resource = Website.fromJSON({
      id: 'removed-program-resource',
      name: 'Removed program test',
      resourceType: 'website',
      resourcePath: 'https://example.invalid',
      openWith: removedChoice,
    })
    const wrapper = mountDialog(Website, resource)
    await flushPromises()

    expect(api.getResourceOpenWithOptions.mock.calls.map(([request]) => request.resourceChoice)).toEqual([
      removedChoice,
      null,
    ])
    expect((wrapper.vm as any).formData.openWith).toEqual(removedChoice)
    expect(document.body.querySelector('[data-testid="resource-open-with-status"]')?.textContent).toContain('Program removed')
    document.body.querySelector<HTMLButtonElement>('.modal-overlay .btn-cancel')!.click()
    await flushPromises()
    expect(resource.openWith.value).toEqual(removedChoice)
  })

  it('saves program to inherit through the real editor and CRUD reload path', async () => {
    const initial = {
      id: 'crud-open-with',
      name: 'CRUD website',
      resourceType: 'website',
      resourcePath: 'https://example.invalid',
      tags: [],
      openWith: { mode: 'program', programId: 'test-program' },
    }
    const mounted = makeWebsiteCrudHost([initial])
    await mounted.wrapper.get('[data-testid="open-edit"]').trigger('click')
    await flushPromises()

    const select = document.body.querySelector<HTMLSelectElement>('[data-testid="resource-open-with-select"]')
    expect(select).toBeTruthy()
    const trigger = select!.previousElementSibling as HTMLButtonElement
    expect(trigger.getAttribute('role')).toBe('combobox')
    trigger.click()
    await flushPromises()
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    document.body.querySelector<HTMLButtonElement>('.modal-overlay .btn-confirm')!.click()
    await flushPromises()

    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledWith('website', expect.objectContaining({ openWith: null }))
    expect(mounted.api.sqliteGetPageData).toHaveBeenCalledWith('websites')
    expect(mounted.persistedRows[0].openWith).toBeNull()
    expect((mounted.wrapper.vm as any).items[0]).toBeInstanceOf(Website)
    expect((mounted.wrapper.vm as any).items[0].openWith.value).toBeNull()

    await mounted.wrapper.get('[data-testid="open-edit"]').trigger('click')
    await flushPromises()
    const reopenedSelect = document.body.querySelector<HTMLSelectElement>('[data-testid="resource-open-with-select"]')
    expect(reopenedSelect?.value).toBe('inherit')
    document.body.querySelector<HTMLButtonElement>('.modal-overlay .btn-cancel')!.click()
    await flushPromises()
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
  })
})
