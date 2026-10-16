import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, toRaw } from 'vue'

import { Game } from '@resources/game.ts'
import ResourcePackageCardShell from '../components/library-shell/ResourcePackageCardShell.vue'
import ResourceLibraryGroupSection from '../components/resource-library/ResourceLibraryGroupSection.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import type { MediaGroupData, MediaGroupMemberData } from '../types/MediaGroup'

const languageStorageKey = 'app-language'
const mountedWrappers = new Set<VueWrapper>()
let previousLanguage = ''
let previousSavedLanguage: string | null = null
let previousHtmlLanguage = ''
let previousElectronApiDescriptor: PropertyDescriptor | undefined

const AppIconStub = defineComponent({
  name: 'AppIcon',
  props: ['name', 'decorative', 'size'],
  template: '<span class="test-app-icon" aria-hidden="true" />',
})

interface GroupSectionProps {
  groups: MediaGroupData[]
  ungrouped: Array<{ resourceType: string; resourceId: string }>
  resources: readonly unknown[]
  loading?: boolean
  loadError?: string
  ungroupedHasMore?: boolean
  ungroupedLoading?: boolean
}

function mountGroupSection(props: GroupSectionProps): VueWrapper {
  const wrapper = mount(ResourceLibraryGroupSection, {
    props,
    global: {
      plugins: [i18n],
      stubs: { AppIcon: AppIconStub },
    },
  })
  mountedWrappers.add(wrapper)
  return wrapper
}

function unmountTracked(wrapper: VueWrapper): void {
  if (!mountedWrappers.delete(wrapper)) return
  wrapper.unmount()
}

function createMember(
  groupId: string,
  id: string,
  resourceType: string,
  resourceId: string,
  role: MediaGroupMemberData['role'],
  sortOrder: number,
): MediaGroupMemberData {
  return {
    id,
    groupId,
    resourceType,
    resourceId,
    role,
    sortOrder,
    addedAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z',
  }
}

function createGroup(
  id: string,
  pageId: string,
  displayName: string,
  members: MediaGroupMemberData[],
  hasMain = true,
): MediaGroupData {
  return {
    id,
    pageId,
    canonicalGroupKey: pageId + ':' + id,
    displayName,
    version: 1,
    hasMain,
    members,
    createdAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z',
  }
}

function createResource(id: string, resourceType: string, name: string): Record<string, unknown> {
  return {
    id: { value: id },
    resourceType: { value: resourceType },
    name: { value: name },
  }
}

function createGame(id: string, name: string): Game {
  const game = new Game()
  game.id.value = id
  game.name.value = name
  game.resourceType.value = 'Game'
  return game
}

function expectNoRawMediaGroupKeys(wrapper: VueWrapper): void {
  const rawKey = /mediaGroups\.[\w.]+/
  expect(wrapper.element.textContent ?? '').not.toMatch(rawKey)

  for (const element of wrapper.findAll('[title], [aria-label]')) {
    expect(element.attributes('title') ?? '').not.toMatch(rawKey)
    expect(element.attributes('aria-label') ?? '').not.toMatch(rawKey)
  }
}

beforeEach(() => {
  previousLanguage = getCurrentLanguage()
  previousSavedLanguage = window.localStorage.getItem(languageStorageKey)
  previousHtmlLanguage = document.documentElement.lang
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
})

afterEach(async () => {
  try {
    for (const wrapper of [...mountedWrappers]) unmountTracked(wrapper)
    await flushPromises()
  } finally {
    if (previousElectronApiDescriptor === undefined) {
      Reflect.deleteProperty(window, 'electronAPI')
    } else {
      Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
    }
    setLanguage(previousLanguage)
    if (previousSavedLanguage === null) window.localStorage.removeItem(languageStorageKey)
    else window.localStorage.setItem(languageStorageKey, previousSavedLanguage)
    document.documentElement.lang = previousHtmlLanguage
    vi.restoreAllMocks()
  }
})

describe('ResourceLibraryGroupSection actual locale contract', () => {
  it.each([
    ['zh-CN', '该成员暂时无法查看'],
    ['en', 'This member is temporarily unavailable'],
  ])('%s describes unresolved members and ungrouped references as temporarily unavailable', async (language, unavailable) => {
    setLanguage(language)
    const group = createGroup('unresolved', 'games', 'Group', [
      createMember('unresolved', 'member', 'games', 'missing', 'main', 0),
    ])
    const wrapper = mountGroupSection({
      groups: [group],
      ungrouped: [{ resourceType: 'games', resourceId: 'missing-ungrouped' }],
      resources: [],
    })
    await wrapper.get('.resource-package-card__toggle').trigger('click')
    for (const selector of ['[data-testid="rlg-group-member"]', '[data-testid="rlg-ungrouped-item"]']) {
      const row = wrapper.get(selector)
      expect(row.attributes('disabled')).toBeDefined()
      expect(row.attributes('title')).toContain(unavailable)
      expect(row.attributes('aria-label')).toContain(unavailable)
      expect(row.attributes('title')).not.toContain(i18n.global.t('common.resourceReferenceInvalid'))
      expect(row.attributes('aria-label')).not.toContain('home.contextGroupMemberUnavailable')
      await row.trigger('click')
    }
    expect(wrapper.emitted('member-select')).toBeUndefined()
    expect(wrapper.emitted('ungrouped-select')).toBeUndefined()
  })

  it('zh-CN renders all seven legal roles and emits the selected Game and opened group', async () => {
    setLanguage('zh-CN')

    const groupId = 'zh-locale-group'
    const game = createGame('zh-current-game', '当前页游戏实例')
    const members: MediaGroupMemberData[] = [
      createMember(groupId, 'zh-main', 'games', 'zh-current-game', 'main', 0),
      createMember(groupId, 'zh-cover', 'singleImage', 'zh-cover-image', 'cover', 1),
      createMember(groupId, 'zh-alternate', 'video', 'zh-alternate-video', 'alternateVideo', 2),
      createMember(groupId, 'zh-gallery', 'manga', 'zh-gallery-image', 'gallery', 3),
      createMember(groupId, 'zh-subtitle', 'other', 'zh-subtitle-file', 'subtitle', 4),
      createMember(groupId, 'zh-audio', 'audio', 'zh-audio-track', 'audioTrack', 5),
      createMember(groupId, 'zh-attachment', 'novel', 'zh-attachment-novel', 'attachment', 6),
    ]
    const group = createGroup(groupId, 'games', '七角色资源包', members)
    const wrapper = mountGroupSection({
      groups: [group],
      ungrouped: [],
      resources: [
        game,
        createResource('zh-cover-image', 'SingleImage', '封面资源'),
        createResource('zh-alternate-video', 'Video', '替代视频资源'),
        createResource('zh-gallery-image', 'Manga', '图库资源'),
        createResource('zh-subtitle-file', 'Other', '字幕资源'),
        createResource('zh-audio-track', 'Audio', '音轨资源'),
        createResource('zh-attachment-novel', 'Novel', '附件资源'),
      ],
    })

    try {
      expect(wrapper.findComponent(ResourcePackageCardShell).exists()).toBe(true)
      expect(wrapper.find('[data-testid="rlg-group-member-count"]').text()).toBe('7 个成员')
      expect(
        wrapper.findAll('[data-testid="rlg-group-roles"] .rlg-group__role-tag').map((item) => item.text()),
      ).toEqual(['主资源', '封面', '替代视频', '+4'])

      const openDetail = wrapper.find('[data-testid="rlg-group-open-detail"]')
      expect(openDetail.text()).toBe('打开详情')
      expect(openDetail.attributes('title')).toBe('打开详情')
      expect(openDetail.attributes('aria-label')).toBe('打开详情')
      await openDetail.trigger('click')
      expect(wrapper.emitted('select-group')).toHaveLength(1)
      expect(toRaw(wrapper.emitted('select-group')?.[0]?.[0])).toBe(group)

      const toggle = wrapper.find('.resource-package-card__toggle')
      expect(toggle.exists()).toBe(true)
      await toggle.trigger('click')
      expect(
        wrapper.findAll('[data-testid="rlg-group-member"] .rlg-group__member-role').map((item) => item.text()),
      ).toEqual(['主资源', '封面', '替代视频', '图库', '字幕', '音轨', '附件'])

      const membersInDom = wrapper.findAll('[data-testid="rlg-group-member"]')
      expect(membersInDom).toHaveLength(7)
      await membersInDom[0].trigger('click')
      expect(wrapper.emitted('member-select')).toHaveLength(1)
      expect(toRaw(wrapper.emitted('member-select')?.[0]?.[0])).toBe(game)
      expect(game.resourceType.value).toBe('Game')
      expect(members[0].resourceType).toBe('games')
      expect(wrapper.emitted('ungrouped-select')).toBeUndefined()
      expect(wrapper.emitted('load-more')).toBeUndefined()
      expectNoRawMediaGroupKeys(wrapper)
    } finally {
      try {
        await flushPromises()
      } finally {
        unmountTracked(wrapper)
      }
    }
  })

  it('en moves from loading to empty to missing-main content and emits only one public load-more event', async () => {
    setLanguage('en')

    const wrapper = mountGroupSection({
      groups: [],
      ungrouped: [],
      resources: [],
      loading: true,
    })

    try {
      expect(wrapper.find('[data-testid="rlg-loading"]').text()).toContain('Scanning...')
      expectNoRawMediaGroupKeys(wrapper)

      await wrapper.setProps({ loading: false })
      expect(wrapper.find('[data-testid="rlg-empty"]').text()).toContain('No candidate groups found')
      expectNoRawMediaGroupKeys(wrapper)

      const groupId = 'en-missing-main-group'
      const game = createGame('en-current-game', 'Current page game')
      const novel = createResource('en-attachment-novel', 'Novel', 'Attachment novel')
      const group = createGroup(
        groupId,
        'games',
        'Incomplete game group',
        [createMember(groupId, 'en-attachment', 'novel', 'en-attachment-novel', 'attachment', 0)],
        false,
      )
      await wrapper.setProps({
        groups: [group],
        ungrouped: [{ resourceType: 'games', resourceId: 'en-current-game' }],
        resources: [novel, game],
        ungroupedHasMore: true,
        ungroupedLoading: false,
      })

      expect(wrapper.find('[data-testid="rlg-group-main-missing"]').text()).toBe('Main Resource Missing')
      expect(wrapper.find('[data-testid="rlg-ungrouped-item"]').exists()).toBe(true)
      const ungroupedRegion = wrapper.find('[data-testid="rlg-ungrouped"]')
      expect(ungroupedRegion.attributes('aria-label')).toBe('Groups')
      const loadMore = wrapper.find('[data-testid="rlg-load-more"]')
      expect(loadMore.text()).toBe('Load more')

      await loadMore.trigger('click')
      expect(wrapper.emitted('load-more')).toHaveLength(1)
      expect(wrapper.emitted('select-group')).toBeUndefined()
      expect(wrapper.emitted('member-select')).toBeUndefined()
      expect(wrapper.emitted('ungrouped-select')).toBeUndefined()
      expectNoRawMediaGroupKeys(wrapper)
    } finally {
      try {
        await flushPromises()
      } finally {
        unmountTracked(wrapper)
      }
    }
  })
})
