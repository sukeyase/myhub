import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { defineComponent, nextTick } from 'vue'

import HomeResourceContextContent from '../components/home/HomeResourceContextContent.vue'
import ResourceLibraryContextContent from '../components/resource-library/ResourceLibraryContextContent.vue'
import { Game } from '../configs/resources/game'
import type {
  MediaGroupData,
  MediaGroupMemberData,
  MediaGroupReadMember,
  MediaGroupReadMembersResult,
} from '../types/MediaGroup'
import type { ResourceReference } from '../types/resourceReference'
import { HOME_TYPE_CHIPS } from '../config/homeTypeChips'
import { createResourceReference } from '../utils/resourceReference'
import zhCN from '../locales/zh-CN'

type ElectronApi = NonNullable<Window['electronAPI']>
type ConsumerApi = Pick<
  ElectronApi,
  | 'mediaGroupGetByResource'
  | 'mediaGroupReadMembers'
  | 'sqliteGetPageData'
  | 'sqliteGetSettings'
  | 'recommendQuery'
>
type HomeDetail = NonNullable<InstanceType<typeof HomeResourceContextContent>['$props']['detail']>

// A real category shape is required before page data may authorize a selection.
const PAGE_ID = 'custom-1000000000000-cafe1234'
const GROUP_ID = 'owned-member-consumer-group'
const GROUP_VERSION = 7
const SHARED_RESOURCE_ID = 'owned-shared-bare-id'
const AUDIO_RESOURCE_ID = 'owned-stale-audio-id'
const GAME_MEMBER_ID = 'owned-current-game-member'
const NOVEL_MEMBER_ID = 'owned-cross-page-novel-member'
const AUDIO_MEMBER_ID = 'owned-invalid-audio-member'

const PUBLIC_GAME_NAME = 'Zeta Public Game Name'
const PUBLIC_NOVEL_NAME = 'Alpha Public Novel Name'
const PUBLIC_GAME_FORMAT = 'public-game-format'
const GAME_PAGE_ROW_NAME = 'Owned page row game name'
const STALE_AUDIO_ROW_NAME = 'Stale audio row must not leak'
const GAME_COVER_PATH = 'C:\\owned-fixture\\game-cover.png'
const FIXTURE_TIMESTAMP = '2026-10-07T00:00:00.000Z'

let activeWrapper: VueWrapper | null = null
let restoreElectronApi: (() => void) | null = null

function makeReference(resourceId: string, resourceType: string, pageId: string): ResourceReference {
  const reference = createResourceReference(resourceId, resourceType, pageId)
  if (reference === null) throw new Error('Invalid owned fixture reference')
  return reference
}

function makeGroupMember(
  id: string,
  resourceType: string,
  resourceId: string,
  role: MediaGroupMemberData['role'],
  sortOrder: number,
): MediaGroupMemberData {
  return {
    id,
    groupId: GROUP_ID,
    resourceType,
    resourceId,
    role,
    sortOrder,
    addedAt: FIXTURE_TIMESTAMP,
    updatedAt: FIXTURE_TIMESTAMP,
  }
}

function makeReadyPublicMember(
  member: MediaGroupMemberData,
  name: string,
  format: string,
): MediaGroupReadMember {
  return {
    memberId: member.id,
    resourceType: member.resourceType,
    resourceId: member.resourceId,
    role: member.role,
    sortOrder: member.sortOrder,
    status: 'ready',
    name,
    format,
  }
}

function makeInvalidPublicMember(member: MediaGroupMemberData): MediaGroupReadMember {
  return {
    memberId: member.id,
    resourceType: member.resourceType,
    resourceId: member.resourceId,
    role: member.role,
    sortOrder: member.sortOrder,
    status: 'invalid',
    code: 'RESOURCE_NOT_FOUND',
  }
}

function makeGamePageRow(): Record<string, unknown> {
  return {
    id: SHARED_RESOURCE_ID,
    resourceType: 'game',
    name: GAME_PAGE_ROW_NAME,
    nickname: '',
    nameZh: '',
    nameEn: '',
    nameJa: '',
    description: '',
    developers: [],
    publisher: '',
    tags: [],
    engine: '',
    coverPath: GAME_COVER_PATH,
    resourcePath: 'C:\\owned-fixture\\game.exe',
    launchConfig: null,
    folderSize: 0,
    playTime: 0,
    playCount: 0,
    visitedSessions: [],
  }
}

function makeStaleAudioPageRow(): Record<string, unknown> {
  return {
    id: AUDIO_RESOURCE_ID,
    resourceType: 'audio',
    name: STALE_AUDIO_ROW_NAME,
    resourcePath: 'C:\\owned-fixture\\stale-audio.mp3',
  }
}

function createScenario() {
  const gameMember = makeGroupMember(GAME_MEMBER_ID, 'games', SHARED_RESOURCE_ID, 'main', 0)
  const novelMember = makeGroupMember(NOVEL_MEMBER_ID, 'novel', SHARED_RESOURCE_ID, 'attachment', 1)
  const audioMember = makeGroupMember(AUDIO_MEMBER_ID, 'audio', AUDIO_RESOURCE_ID, 'attachment', 2)
  const groupMembers = [gameMember, novelMember, audioMember]
  const group: MediaGroupData = {
    id: GROUP_ID,
    pageId: PAGE_ID,
    canonicalGroupKey: PAGE_ID + '::owned-member-consumer::' + GROUP_ID,
    displayName: 'Owned consumer fixture group',
    version: GROUP_VERSION,
    hasMain: true,
    members: groupMembers,
    createdAt: FIXTURE_TIMESTAMP,
    updatedAt: FIXTURE_TIMESTAMP,
  }
  const publicMembers: MediaGroupReadMember[] = [
    makeReadyPublicMember(gameMember, PUBLIC_GAME_NAME, PUBLIC_GAME_FORMAT),
    makeReadyPublicMember(novelMember, PUBLIC_NOVEL_NAME, 'public-novel-format'),
    makeInvalidPublicMember(audioMember),
  ]
  const publicReadResult: MediaGroupReadMembersResult = {
    ok: true,
    data: { groupId: GROUP_ID, version: GROUP_VERSION, members: publicMembers },
  }
  const pageRows = [makeGamePageRow(), makeStaleAudioPageRow()]
  const groupResult: Awaited<ReturnType<ElectronApi['mediaGroupGetByResource']>> = {
    ok: true,
    data: group,
  }
  const settingsResult: Awaited<ReturnType<ElectronApi['sqliteGetSettings']>> = {
    ok: true,
    settings: { recommendations: { enabled: false } },
  }
  const recommendationsResult: Awaited<ReturnType<ElectronApi['recommendQuery']>> = {
    ok: true,
    data: { hits: [], total: 0, disabled: true, warnings: [] },
  }

  const mediaGroupGetByResource = vi.fn<ElectronApi['mediaGroupGetByResource']>(async () => groupResult)
  const mediaGroupReadMembers = vi.fn<ElectronApi['mediaGroupReadMembers']>(async () => publicReadResult)
  const sqliteGetPageData = vi.fn<ElectronApi['sqliteGetPageData']>(async pageId => ({
    ok: true,
    data: pageId === PAGE_ID ? pageRows : [],
  }))
  const sqliteGetSettings = vi.fn<ElectronApi['sqliteGetSettings']>(async () => settingsResult)
  const recommendQuery = vi.fn<ElectronApi['recommendQuery']>(async () => recommendationsResult)

  const api = {
    mediaGroupGetByResource,
    mediaGroupReadMembers,
    sqliteGetPageData,
    sqliteGetSettings,
    recommendQuery,
  } satisfies ConsumerApi

  return {
    api,
    reference: makeReference(SHARED_RESOURCE_ID, 'games', PAGE_ID),
  }
}

function installElectronApi(api: ConsumerApi): () => void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (previousDescriptor && !previousDescriptor.configurable) {
    throw new Error('The existing electronAPI property cannot be safely stubbed')
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: previousDescriptor?.enumerable ?? true,
    writable: true,
    value: api,
  })

  return () => {
    if (previousDescriptor) Object.defineProperty(window, 'electronAPI', previousDescriptor)
    else Reflect.deleteProperty(window, 'electronAPI')
  }
}

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    fallbackLocale: 'zh-CN',
    globalInjection: true,
    messages: { 'zh-CN': zhCN },
  })
}

function makeHomeDetail(): HomeDetail {
  const gameChip = HOME_TYPE_CHIPS.find(chip => chip.resourceTypes.includes('games'))
  if (!gameChip) throw new Error('The games type chip is missing')
  return {
    reference: makeReference(SHARED_RESOURCE_ID, 'games', PAGE_ID),
    name: 'Selected game detail fixture',
    cover: '',
    typeLabelKey: gameChip.labelKey,
    iconKey: gameChip.iconKey,
    format: 'EXE',
    rating: null,
    tags: [],
    favoritable: false,
    resource: null,
    parentFolderId: null,
  }
}

const DetailPanelPassThroughStub = defineComponent({
  template: '<div><slot name="extra" /></div>',
})

function homeMemberButtons(wrapper: VueWrapper) {
  const group = wrapper.get('[data-testid="home-context-group"]')
  return {
    group,
    buttons: group.findAll('[data-testid="home-context-group-member"]'),
  }
}

function libraryMemberButtons(wrapper: VueWrapper) {
  const group = wrapper.get('[data-testid="resource-library-context-group"]')
  return {
    group,
    buttons: group.findAll('[data-testid="resource-library-group-member"]'),
  }
}

async function withHomeConsumer(
  scenario: ReturnType<typeof createScenario>,
  verify: (wrapper: VueWrapper) => Promise<void>,
): Promise<void> {
  restoreElectronApi = installElectronApi(scenario.api)
  try {
    const wrapper = mount(HomeResourceContextContent, {
      props: { detail: makeHomeDetail() },
      global: {
        plugins: [createTestI18n()],
        stubs: { AppIcon: true, AppChip: true, HomeAvailabilityBadge: true },
      },
    })
    activeWrapper = wrapper
    await flushPromises()
    await nextTick()
    await verify(wrapper)
  } finally {
    await cleanupActiveConsumer()
  }
}

async function withLibraryConsumer(
  scenario: ReturnType<typeof createScenario>,
  verify: (wrapper: VueWrapper) => Promise<void>,
): Promise<void> {
  restoreElectronApi = installElectronApi(scenario.api)
  try {
    const wrapper = mount(ResourceLibraryContextContent, {
      props: {
        selectedItem: null,
        detailPanelType: 'game',
        isRunning: false,
        visible: true,
        reference: scenario.reference,
        parentFolderId: null,
        onUpdateResource: () => undefined,
        onToggleFavorite: () => undefined,
      },
      global: {
        plugins: [createTestI18n()],
        stubs: {
          AppIcon: true,
          AvailabilityHint: true,
          DetailPanel: DetailPanelPassThroughStub,
          RecommendationSection: true,
          GameLaunchConfigEditor: true,
        },
      },
    })
    activeWrapper = wrapper
    await flushPromises()
    await nextTick()
    await verify(wrapper)
  } finally {
    await cleanupActiveConsumer()
  }
}

async function cleanupActiveConsumer(): Promise<void> {
  const wrapper = activeWrapper
  const restore = restoreElectronApi
  activeWrapper = null
  restoreElectronApi = null
  try {
    wrapper?.unmount()
    await flushPromises()
  } finally {
    restore?.()
  }
}

afterEach(async () => {
  await cleanupActiveConsumer()
  vi.restoreAllMocks()
})

describe('public media-group member metadata in the two right-column consumers', () => {
  it('Home displays public names in group order and keeps cross-page and invalid members disabled', async () => {
    const scenario = createScenario()

    await withHomeConsumer(scenario, async wrapper => {
      const { group, buttons } = homeMemberButtons(wrapper)
      expect(buttons).toHaveLength(3)
      expect(wrapper.get('[data-testid="home-context-group-count"]').text()).toBe('1 / 3')
      expect(buttons.map(button => button.attributes('title'))).toEqual([
        PUBLIC_GAME_NAME,
        PUBLIC_NOVEL_NAME,
        'audio',
      ])
      expect(buttons[0]?.text()).toContain(PUBLIC_GAME_NAME)
      expect(buttons[0]?.attributes('aria-label')).toContain(PUBLIC_GAME_NAME)
      expect(buttons[1]?.text()).toContain(PUBLIC_NOVEL_NAME)
      expect(buttons[1]?.attributes('aria-label')).toContain(PUBLIC_NOVEL_NAME)
      expect(group.text()).not.toContain(GAME_PAGE_ROW_NAME)
      expect(group.text()).not.toContain(STALE_AUDIO_ROW_NAME)
      expect(buttons[1]?.attributes()).toHaveProperty('disabled')
      expect(buttons[2]?.attributes()).toHaveProperty('disabled')

      await buttons[1]?.trigger('click')
      await buttons[2]?.trigger('click')
      expect(wrapper.emitted('group-member-select') ?? []).toHaveLength(0)

      expect(scenario.api.mediaGroupGetByResource).toHaveBeenCalledTimes(1)
      expect(scenario.api.mediaGroupGetByResource).toHaveBeenCalledWith({
        resourceType: 'games',
        resourceId: SHARED_RESOURCE_ID,
      })
      expect(scenario.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)
      expect(scenario.api.mediaGroupReadMembers).toHaveBeenCalledWith({
        groupId: GROUP_ID,
        expectedVersion: GROUP_VERSION,
      })
      expect(scenario.api.sqliteGetPageData.mock.calls).toEqual([[PAGE_ID], ['novels']])
      expect(scenario.api.sqliteGetPageData).not.toHaveBeenCalledWith('audio')
    })
  })

  it('Resource Library displays public names through its own adapter and keeps unavailable members disabled', async () => {
    const scenario = createScenario()

    await withLibraryConsumer(scenario, async wrapper => {
      const { group, buttons } = libraryMemberButtons(wrapper)
      expect(buttons).toHaveLength(3)
      expect(wrapper.get('[data-testid="resource-library-group-count"]').text()).toBe('1 / 3')
      expect(buttons.map(button => button.attributes('title'))).toEqual([
        PUBLIC_GAME_NAME,
        PUBLIC_NOVEL_NAME,
        'audio',
      ])
      expect(buttons[0]?.text()).toContain(PUBLIC_GAME_NAME)
      expect(buttons[0]?.attributes('aria-label')).toContain(PUBLIC_GAME_NAME)
      expect(buttons[1]?.text()).toContain(PUBLIC_NOVEL_NAME)
      expect(buttons[1]?.attributes('aria-label')).toContain(PUBLIC_NOVEL_NAME)
      expect(group.text()).not.toContain(GAME_PAGE_ROW_NAME)
      expect(group.text()).not.toContain(STALE_AUDIO_ROW_NAME)
      expect(buttons[1]?.attributes()).toHaveProperty('disabled')
      expect(buttons[2]?.attributes()).toHaveProperty('disabled')

      await buttons[1]?.trigger('click')
      await buttons[2]?.trigger('click')
      expect(wrapper.emitted('group-member-select') ?? []).toHaveLength(0)

      expect(scenario.api.mediaGroupGetByResource).toHaveBeenCalledTimes(1)
      expect(scenario.api.mediaGroupGetByResource).toHaveBeenCalledWith({
        resourceType: 'games',
        resourceId: SHARED_RESOURCE_ID,
      })
      expect(scenario.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)
      expect(scenario.api.mediaGroupReadMembers).toHaveBeenCalledWith({
        groupId: GROUP_ID,
        expectedVersion: GROUP_VERSION,
      })
      expect(scenario.api.sqliteGetPageData.mock.calls).toEqual([[PAGE_ID], ['novels']])
      expect(scenario.api.sqliteGetPageData).not.toHaveBeenCalledWith('audio')
    })
  })

  it('Home emits one selection with a real Game instance and public metadata only after an enabled member click', async () => {
    const scenario = createScenario()

    await withHomeConsumer(scenario, async wrapper => {
      const { buttons } = homeMemberButtons(wrapper)
      expect(buttons).toHaveLength(3)
      const [gameButton, novelButton, invalidButton] = buttons
      if (!gameButton || !novelButton || !invalidButton) throw new Error('Expected three group member buttons')

      expect(novelButton.attributes()).toHaveProperty('disabled')
      expect(invalidButton.attributes()).toHaveProperty('disabled')
      await novelButton.trigger('click')
      await invalidButton.trigger('click')
      expect(wrapper.emitted('group-member-select') ?? []).toHaveLength(0)

      expect(gameButton.attributes()).not.toHaveProperty('disabled')
      await gameButton.trigger('click')
      const events = wrapper.emitted('group-member-select')
      expect(events).toHaveLength(1)
      const eventArguments = events?.[0]
      if (!eventArguments) throw new Error('Expected one group-member-select event')
      const selection = eventArguments[0]
      if (selection === undefined) throw new Error('Expected the event to carry a selection payload')

      expect(selection).toMatchObject({
        reference: { resourceType: 'games', resourceId: SHARED_RESOURCE_ID, pageId: PAGE_ID },
        resource: expect.any(Game),
        resourceId: SHARED_RESOURCE_ID,
        canonicalType: 'games',
        pageId: PAGE_ID,
        key: GAME_MEMBER_ID,
        name: PUBLIC_GAME_NAME,
        cover: GAME_COVER_PATH,
        format: PUBLIC_GAME_FORMAT,
      })
      expect(selection).toMatchObject({
        resource: {
          id: { value: SHARED_RESOURCE_ID },
          resourceType: { value: 'game' },
          name: { value: GAME_PAGE_ROW_NAME },
        },
      })
      expect(scenario.api.sqliteGetPageData.mock.calls).toEqual([[PAGE_ID], ['novels']])
      expect(scenario.api.sqliteGetPageData).not.toHaveBeenCalledWith('audio')
    })
  })

  it('Resource Library emits one selection with the real Game and public metadata through its adapter event', async () => {
    const scenario = createScenario()

    await withLibraryConsumer(scenario, async wrapper => {
      const { buttons } = libraryMemberButtons(wrapper)
      expect(buttons).toHaveLength(3)
      const [gameButton, novelButton, invalidButton] = buttons
      if (!gameButton || !novelButton || !invalidButton) throw new Error('Expected three group member buttons')

      expect(novelButton.attributes()).toHaveProperty('disabled')
      expect(invalidButton.attributes()).toHaveProperty('disabled')
      await novelButton.trigger('click')
      await invalidButton.trigger('click')
      expect(wrapper.emitted('group-member-select') ?? []).toHaveLength(0)

      expect(gameButton.attributes()).not.toHaveProperty('disabled')
      await gameButton.trigger('click')
      const events = wrapper.emitted('group-member-select')
      expect(events).toHaveLength(1)
      const eventArguments = events?.[0]
      if (!eventArguments) throw new Error('Expected one group-member-select event')
      const selection = eventArguments[0]
      if (selection === undefined) throw new Error('Expected the event to carry a selection payload')

      expect(selection).toMatchObject({
        reference: { resourceType: 'games', resourceId: SHARED_RESOURCE_ID, pageId: PAGE_ID },
        resource: expect.any(Game),
        resourceId: SHARED_RESOURCE_ID,
        canonicalType: 'games',
        pageId: PAGE_ID,
        key: GAME_MEMBER_ID,
        name: PUBLIC_GAME_NAME,
        cover: GAME_COVER_PATH,
        format: PUBLIC_GAME_FORMAT,
      })
      expect(selection).toMatchObject({
        resource: {
          id: { value: SHARED_RESOURCE_ID },
          resourceType: { value: 'game' },
          name: { value: GAME_PAGE_ROW_NAME },
        },
      })
      expect(scenario.api.sqliteGetPageData.mock.calls).toEqual([[PAGE_ID], ['novels']])
      expect(scenario.api.sqliteGetPageData).not.toHaveBeenCalledWith('audio')
    })
  })
})
