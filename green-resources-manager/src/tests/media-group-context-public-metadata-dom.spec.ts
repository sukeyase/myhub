import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, type PropType } from 'vue'
import { Game } from '../configs/resources/game'
import MediaGroupDetailPanel from '../components/MediaGroupDetailPanel.vue'
import ResourceContextPanel from '../components/library-shell/ResourceContextPanel.vue'
import type { HomeGroupMemberSelection } from '../composables/useHomeContextGroup'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import type {
  MediaGroupData,
  MediaGroupMemberData,
  MediaGroupReadMember,
  MediaGroupReadMembersInput,
  MediaGroupReadMembersResult,
} from '../types/MediaGroup'
import type { ResourceReference } from '../types/resourceReference'
import { createResourceReference } from '../utils/resourceReference'

type ElectronApi = NonNullable<Window['electronAPI']>
type ContextApi = Pick<
  ElectronApi,
  | 'mediaGroupGetByResource'
  | 'mediaGroupReadMembers'
  | 'sqliteGetPageData'
  | 'launchGame'
  | 'launchGameWithLocale'
>
type FixtureMember = Pick<MediaGroupMemberData, 'id' | 'resourceType' | 'resourceId' | 'role'>

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
  reject(reason: unknown): void
}

interface MountedContext {
  readonly wrapper: VueWrapper
  readonly selections: HomeGroupMemberSelection[]
  unmount(): void
}

interface ContextFixture {
  readonly api: ContextApi
  mount(group: MediaGroupData, visible?: boolean): MountedContext
}

interface ContextFixtureInput {
  readMembers(input: MediaGroupReadMembersInput): Promise<MediaGroupReadMembersResult>
  readonly rowsByPage?: ReadonlyMap<string, readonly unknown[]>
  readonly deferredReads?: readonly Deferred<MediaGroupReadMembersResult>[]
}

const FIXTURE_READ_FAILURE: MediaGroupReadMembersResult = {
  ok: false,
  code: 'DATABASE_ERROR',
  message: 'Owned component fixture read failure.',
}

const mountedFixtureCleanups = new Set<() => Promise<void>>()
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousLanguage = 'zh-CN'
let previousSavedLanguage: string | null = null

const ContextHost = defineComponent({
  name: 'MediaGroupContextTestHost',
  props: {
    group: { type: Object as PropType<MediaGroupData>, required: true },
    visible: { type: Boolean, default: true },
    onSelectMember: {
      type: Function as PropType<(selection: HomeGroupMemberSelection) => void>,
      required: true,
    },
  },
  setup(props) {
    return () => h(ResourceContextPanel, { title: props.group.displayName }, {
      default: () => h(MediaGroupDetailPanel, {
        visible: props.visible,
        presentation: 'context',
        group: props.group,
        onSelectMember: props.onSelectMember,
      }),
    })
  },
})

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousLanguage = getCurrentLanguage()
  previousSavedLanguage = window.localStorage.getItem('app-language')
  setLanguage('en')
})

afterEach(async () => {
  try {
    for (const cleanup of Array.from(mountedFixtureCleanups).reverse()) await cleanup()
    await flushPromises()
  } finally {
    if (previousElectronApiDescriptor === undefined) Reflect.deleteProperty(window, 'electronAPI')
    else Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)

    setLanguage(previousLanguage)
    if (previousSavedLanguage === null) window.localStorage.removeItem('app-language')
    else window.localStorage.setItem('app-language', previousSavedLanguage)
    vi.restoreAllMocks()
  }
})

function makeDeferred<T>(): Deferred<T> {
  let settled = false
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  return {
    promise,
    get settled() {
      return settled
    },
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
    reject(reason) {
      if (settled) return
      settled = true
      rejectPromise(reason)
    },
  }
}

function makeGroup(
  id: string,
  version: number,
  displayName: string,
  members: readonly FixtureMember[],
  pageId = 'games',
): MediaGroupData {
  const timestamp = '2026-10-07T01:00:00.000Z'
  return {
    id,
    pageId,
    canonicalGroupKey: pageId + '::context-public-metadata-fixture::' + id,
    displayName,
    version,
    hasMain: true,
    members: members.map((member, sortOrder) => ({
      ...member,
      groupId: id,
      sortOrder,
      addedAt: timestamp,
      updatedAt: timestamp,
    })),
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

function makeGameRow(id: string, name: string): unknown {
  const game = new Game()
  game.id.value = id
  game.name.value = name
  game.resourceType.value = 'game'
  game.resourcePath.value = 'owned-fixture://games/' + id + '.exe'
  game.coverPath.value = 'owned-fixture://covers/' + id + '.jpg'
  const row: unknown = game.getSaveData()
  return row
}

function readyMember(
  memberId: string,
  resourceType: string,
  resourceId: string,
  role: MediaGroupMemberData['role'],
  sortOrder: number,
  name: string,
  format: string,
): MediaGroupReadMember {
  return { memberId, resourceType, resourceId, role, sortOrder, status: 'ready', name, format }
}

function successfulRead(
  group: MediaGroupData,
  members: MediaGroupReadMember[],
): MediaGroupReadMembersResult {
  return {
    ok: true,
    data: { groupId: group.id, version: group.version, members },
  }
}

function expectedReference(resourceId: string, resourceType: string, pageId: string): ResourceReference {
  const reference = createResourceReference(resourceId, resourceType, pageId)
  if (reference === null) throw new Error('Invalid owned component fixture reference')
  return reference
}

function installElectronApi(api: ContextApi): void {
  const previous = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (previous?.configurable === false && (!('value' in previous) || previous.writable !== true)) {
    throw new Error('Cannot safely install the owned electronAPI fixture')
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: previous?.configurable ?? true,
    enumerable: previous?.enumerable ?? true,
    writable: previous && 'writable' in previous ? previous.writable : true,
    value: api,
  })
}

function createContextFixture(input: ContextFixtureInput): ContextFixture {
  const api: ContextApi = {
    mediaGroupGetByResource: vi.fn<ContextApi['mediaGroupGetByResource']>(async () => ({
      ok: true,
      data: null,
    })),
    mediaGroupReadMembers: vi.fn<ContextApi['mediaGroupReadMembers']>((query) => input.readMembers(query)),
    sqliteGetPageData: vi.fn<ContextApi['sqliteGetPageData']>(async (pageId) => ({
      ok: true,
      data: [...(input.rowsByPage?.get(pageId) ?? [])],
    })),
    launchGame: vi.fn<ContextApi['launchGame']>(async () => ({ success: false })),
    launchGameWithLocale: vi.fn<ContextApi['launchGameWithLocale']>(async () => ({ success: false })),
  }
  installElectronApi(api)

  const mounted: MountedContext[] = []
  let active = true
  const cleanup = async () => {
    if (!active) return
    active = false
    let failed = false
    let failure: unknown
    try {
      for (const context of [...mounted].reverse()) {
        try {
          context.unmount()
        } catch (error) {
          if (!failed) failure = error
          failed = true
        }
      }
      for (const response of input.deferredReads ?? []) {
        if (!response.settled) response.resolve(FIXTURE_READ_FAILURE)
      }
      await flushPromises()
    } finally {
      mountedFixtureCleanups.delete(cleanup)
    }
    if (failed) throw failure
  }

  mountedFixtureCleanups.add(cleanup)
  return {
    api,
    mount(group, visible = true) {
      if (!active) throw new Error('Cannot mount after fixture cleanup')
      const selections: HomeGroupMemberSelection[] = []
      const wrapper = mount(ContextHost, {
        props: {
          group,
          visible,
          onSelectMember: (selection: HomeGroupMemberSelection) => selections.push(selection),
        },
        global: { plugins: [i18n] },
      })
      let mountedActive = true
      const context: MountedContext = {
        wrapper,
        selections,
        unmount() {
          if (!mountedActive) return
          mountedActive = false
          wrapper.unmount()
        },
      }
      mounted.push(context)
      return context
    },
  }
}

function contextMemberButton(wrapper: VueWrapper, memberId: string) {
  const memberRow = wrapper.find(
    '[data-testid=\"mgdp-context-member\"][data-member-id=\"' + memberId + '\"]',
  )
  if (!memberRow.exists() || memberRow.element.tagName === 'BUTTON') return memberRow
  return memberRow.find('button')
}

function expectSingleRightContext(wrapper: VueWrapper): void {
  const contextPanels = wrapper.findAllComponents(ResourceContextPanel)
  expect(contextPanels).toHaveLength(1)
  const contextPanel = contextPanels[0]
  if (!contextPanel) throw new Error('Missing real ResourceContextPanel')
  expect(contextPanel.findAll('.resource-context-panel__content')).toHaveLength(1)

  const groupPanels = wrapper.findAllComponents(MediaGroupDetailPanel)
  expect(groupPanels).toHaveLength(1)
  if (!groupPanels[0]) throw new Error('Missing real MediaGroupDetailPanel')
  expect(contextPanel.element.contains(groupPanels[0].element)).toBe(true)
  expect(wrapper.findAll('.mgdp-overlay')).toHaveLength(0)
  expect(wrapper.findAll('.mgdp-close')).toHaveLength(0)
}

describe('MediaGroupDetailPanel context public metadata DOM contract', () => {
  it('renders validated public names and formats in role order inside one ResourceContextPanel', async () => {
    const group = makeGroup(
      'context-public-v1',
      1,
      'Complete Context Group Name',
      [
        { id: 'novel-member', resourceType: 'novel', resourceId: 'shared-id', role: 'attachment' },
        { id: 'game-member', resourceType: 'games', resourceId: 'shared-id', role: 'main' },
      ],
    )
    const fixture = createContextFixture({
      readMembers: async () => successfulRead(group, [
        readyMember('novel-member', 'novel', 'shared-id', 'attachment', 0, 'Public Novel Name', 'EPUB'),
        readyMember('game-member', 'games', 'shared-id', 'main', 1, 'Public Game Name', 'EXE'),
      ]),
      rowsByPage: new Map([[
        'games',
        [makeGameRow('shared-id', 'Current Page Game Row')],
      ]]),
    })
    const context = fixture.mount(group)

    await flushPromises()

    expectSingleRightContext(context.wrapper)
    expect(context.wrapper.text()).toContain('Complete Context Group Name')
    expect(context.wrapper.text()).toContain('Public Game Name')
    expect(context.wrapper.text()).toContain('EXE')
    expect(context.wrapper.text()).toContain('Public Novel Name')
    expect(context.wrapper.text()).toContain('EPUB')
    expect(context.wrapper.text()).not.toContain('shared-id')

    const renderedText = context.wrapper.text()
    const mainRoleIndex = renderedText.indexOf(i18n.global.t('common.mediaGroups.mainResource'))
    const attachmentRoleIndex = renderedText.indexOf(i18n.global.t('common.mediaGroups.attachment'))
    expect(mainRoleIndex).toBeGreaterThanOrEqual(0)
    expect(attachmentRoleIndex).toBeGreaterThan(mainRoleIndex)

    expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)
    expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledWith({
      groupId: group.id,
      expectedVersion: group.version,
    })
    expect(fixture.api.mediaGroupGetByResource).not.toHaveBeenCalled()
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(1)
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledWith(group.pageId)
    expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalledWith('novels')
  })

  it('emits one real current-page Game selection and keeps same-id foreign metadata disabled', async () => {
    const group = makeGroup(
      'context-selection-v1',
      1,
      'Selectable Context Group',
      [
        { id: 'novel-member', resourceType: 'novel', resourceId: 'shared-id', role: 'attachment' },
        { id: 'game-member', resourceType: 'games', resourceId: 'shared-id', role: 'main' },
      ],
    )
    const fixture = createContextFixture({
      readMembers: async () => successfulRead(group, [
        readyMember('novel-member', 'novel', 'shared-id', 'attachment', 0, 'Foreign Novel Metadata', 'EPUB'),
        readyMember('game-member', 'games', 'shared-id', 'main', 1, 'Public Game Name', 'EXE'),
      ]),
      rowsByPage: new Map([[
        'games',
        [makeGameRow('shared-id', 'Current Page Game Row')],
      ]]),
    })
    const context = fixture.mount(group)
    const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null)

    await flushPromises()

    const foreignButton = contextMemberButton(context.wrapper, 'novel-member')
    const gameButton = contextMemberButton(context.wrapper, 'game-member')
    expect(foreignButton.exists()).toBe(true)
    expect(foreignButton.element.hasAttribute('disabled')).toBe(true)
    expect(gameButton.exists()).toBe(true)
    expect(gameButton.element.hasAttribute('disabled')).toBe(false)

    await foreignButton.trigger('click')
    expect(context.selections).toHaveLength(0)

    await gameButton.trigger('click')
    await flushPromises()
    expect(context.selections).toHaveLength(1)

    const selection = context.selections[0]
    if (!selection) throw new Error('The current Game member did not emit a selection')
    expect(selection.reference).toEqual(expectedReference('shared-id', 'games', 'games'))
    expect(selection.resourceId).toBe('shared-id')
    expect(selection.canonicalType).toBe('games')
    expect(selection.pageId).toBe('games')
    expect(selection.key).toBe('game-member')
    expect(selection.name).toBe('Public Game Name')
    expect(selection.format).toBe('EXE')
    expect(selection.resource).toBeInstanceOf(Game)
    if (!(selection.resource instanceof Game)) throw new Error('Selection did not contain a real Game')
    expect(selection.resource.id.value).toBe('shared-id')
    expect(selection.resource.resourceType.value).toBe('game')
    expect(fixture.api.launchGame).not.toHaveBeenCalled()
    expect(fixture.api.launchGameWithLocale).not.toHaveBeenCalled()
    expect(windowOpen).not.toHaveBeenCalled()
    expect(fixture.api.mediaGroupGetByResource).not.toHaveBeenCalled()
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(1)
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledWith(group.pageId)

    const groupPanel = context.wrapper.findComponent(MediaGroupDetailPanel)
    if (!groupPanel.exists()) throw new Error('Missing real MediaGroupDetailPanel')
    expect(groupPanel.emitted('change-main')).toBeUndefined()
    expect(groupPanel.emitted('add-member')).toBeUndefined()
    expect(groupPanel.emitted('remove-member')).toBeUndefined()
    expect(groupPanel.emitted('dissolve')).toBeUndefined()
  })

  it('drops hidden and unmounted deferred reads, then shows the real loading, error, and retry messages', async () => {
    const group = makeGroup(
      'context-lifecycle-v1',
      1,
      'Lifecycle Context Group',
      [{ id: 'lifecycle-game', resourceType: 'games', resourceId: 'lifecycle-game-id', role: 'main' }],
    )
    const unmountGroup = makeGroup(
      'context-unmount-v1',
      1,
      'Unmount Context Group',
      [{ id: 'unmount-game', resourceType: 'games', resourceId: 'unmount-game-id', role: 'main' }],
    )
    const hiddenRead = makeDeferred<MediaGroupReadMembersResult>()
    const unmountRead = makeDeferred<MediaGroupReadMembersResult>()
    let lifecycleReadCount = 0
    const fixture = createContextFixture({
      deferredReads: [hiddenRead, unmountRead],
      readMembers: (query) => {
        if (query.groupId === group.id) {
          lifecycleReadCount += 1
          if (lifecycleReadCount === 1) return hiddenRead.promise
          if (lifecycleReadCount === 2) return Promise.resolve(FIXTURE_READ_FAILURE)
          return Promise.resolve(successfulRead(group, [
            readyMember(
              'lifecycle-game',
              'games',
              'lifecycle-game-id',
              'main',
              0,
              'Retry Current Game Name',
              'EXE',
            ),
          ]))
        }
        if (query.groupId === unmountGroup.id) return unmountRead.promise
        return Promise.resolve(FIXTURE_READ_FAILURE)
      },
      rowsByPage: new Map([[
        'games',
        [makeGameRow('lifecycle-game-id', 'Lifecycle Page Game')],
      ]]),
    })
    const context = fixture.mount(group)

    await flushPromises()
    expect(context.wrapper.text()).toContain(i18n.global.t('home.contextGroupLoading'))
    await context.wrapper.setProps({ visible: false })
    await flushPromises()

    hiddenRead.resolve(successfulRead(group, [
      readyMember(
        'lifecycle-game',
        'games',
        'lifecycle-game-id',
        'main',
        0,
        'Stale Hidden Public Name',
        'STALE',
      ),
    ]))
    await flushPromises()
    expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalled()
    expect(context.selections).toHaveLength(0)

    await context.wrapper.setProps({ visible: true })
    await flushPromises()
    expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(2)
    expect(context.wrapper.text()).toContain(i18n.global.t('home.contextGroupLoadFailed'))
    expect(context.wrapper.text()).toContain(i18n.global.t('home.retry'))
    expect(context.wrapper.text()).not.toContain('Stale Hidden Public Name')

    const retryLabel = i18n.global.t('home.retry')
    const retryButton = context.wrapper.findAll('button').find((button) => button.text().trim() === retryLabel)
    if (!retryButton) throw new Error('The real home.retry action is missing')
    await retryButton.trigger('click')
    await flushPromises()
    expect(context.wrapper.text()).toContain('Retry Current Game Name')
    expect(context.wrapper.text()).not.toContain('Stale Hidden Public Name')
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(1)
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledWith(group.pageId)

    const pendingUnmount = fixture.mount(unmountGroup)
    await flushPromises()
    expect(pendingUnmount.wrapper.text()).toContain(i18n.global.t('home.contextGroupLoading'))
    pendingUnmount.unmount()
    unmountRead.resolve(successfulRead(unmountGroup, [
      readyMember('unmount-game', 'games', 'unmount-game-id', 'main', 0, 'Unmounted Public Name', 'EXE'),
    ]))
    await flushPromises()

    expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(4)
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(1)
    expect(pendingUnmount.selections).toHaveLength(0)
  })

  it('keeps the newer same-group version after the older public response resolves late', async () => {
    const oldGroup = makeGroup(
      'context-versioned-group',
      1,
      'Version One Group Name',
      [{ id: 'old-game-member', resourceType: 'games', resourceId: 'old-game-id', role: 'main' }],
    )
    const currentGroup = makeGroup(
      'context-versioned-group',
      2,
      'Version Two Group Name',
      [{ id: 'current-game-member', resourceType: 'games', resourceId: 'current-game-id', role: 'main' }],
    )
    const oldRead = makeDeferred<MediaGroupReadMembersResult>()
    const currentRead = makeDeferred<MediaGroupReadMembersResult>()
    const fixture = createContextFixture({
      deferredReads: [oldRead, currentRead],
      readMembers: (query) => {
        if (query.expectedVersion === oldGroup.version) return oldRead.promise
        if (query.expectedVersion === currentGroup.version) return currentRead.promise
        return Promise.resolve(FIXTURE_READ_FAILURE)
      },
      rowsByPage: new Map([[
        'games',
        [makeGameRow('current-game-id', 'Current Version Page Game')],
      ]]),
    })
    const context = fixture.mount(oldGroup)

    await flushPromises()
    await context.wrapper.setProps({ group: currentGroup })
    await flushPromises()
    expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(2)
    expect(fixture.api.mediaGroupReadMembers).toHaveBeenNthCalledWith(1, {
      groupId: oldGroup.id,
      expectedVersion: oldGroup.version,
    })
    expect(fixture.api.mediaGroupReadMembers).toHaveBeenNthCalledWith(2, {
      groupId: currentGroup.id,
      expectedVersion: currentGroup.version,
    })

    currentRead.resolve(successfulRead(currentGroup, [
      readyMember(
        'current-game-member',
        'games',
        'current-game-id',
        'main',
        0,
        'Version Two Public Game',
        'EXE',
      ),
    ]))
    await flushPromises()
    expect(context.wrapper.text()).toContain('Version Two Group Name')
    expect(context.wrapper.text()).toContain('Version Two Public Game')
    expect(context.wrapper.text()).not.toContain('Version One Public Game')
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(1)
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledWith(currentGroup.pageId)

    oldRead.resolve(successfulRead(oldGroup, [
      readyMember('old-game-member', 'games', 'old-game-id', 'main', 0, 'Version One Public Game', 'OLD'),
    ]))
    await flushPromises()

    expect(context.wrapper.text()).toContain('Version Two Group Name')
    expect(context.wrapper.text()).toContain('Version Two Public Game')
    expect(context.wrapper.text()).not.toContain('Version One Public Game')
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(1)
    expect(context.selections).toHaveLength(0)

    const currentButton = contextMemberButton(context.wrapper, 'current-game-member')
    expect(currentButton.exists()).toBe(true)
    await currentButton.trigger('click')
    await flushPromises()
    expect(context.selections).toHaveLength(1)

    const selection = context.selections[0]
    if (!selection) throw new Error('The current-version Game member did not emit a selection')
    expect(selection.reference).toEqual(expectedReference('current-game-id', 'games', 'games'))
    expect(selection.resourceId).toBe('current-game-id')
    expect(selection.key).toBe('current-game-member')
    expect(selection.name).toBe('Version Two Public Game')
    expect(selection.format).toBe('EXE')
    expect(selection.resource).toBeInstanceOf(Game)
    if (!(selection.resource instanceof Game)) throw new Error('Current selection did not contain a real Game')
    expect(selection.resource.id.value).toBe('current-game-id')

    expect(fixture.api.mediaGroupGetByResource).not.toHaveBeenCalled()
    expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalledWith('novels')
  })
})
