import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { defineComponent } from 'vue'

import CandidateGroupPanel from '../components/CandidateGroupPanel.vue'
import GroupCreateDialog from '../components/GroupCreateDialog.vue'
import GroupMergeConfirmDialog from '../components/GroupMergeConfirmDialog.vue'
import GroupSplitDialog from '../components/GroupSplitDialog.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import type {
  CandidateMemberData,
  GroupCandidateData,
  MediaGroupData,
  MediaGroupMemberData,
} from '../types/MediaGroup'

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

function track<T extends VueWrapper>(wrapper: T): T {
  mountedWrappers.add(wrapper)
  return wrapper
}

function unmountTracked(wrapper: VueWrapper): void {
  if (!mountedWrappers.delete(wrapper)) return
  wrapper.unmount()
}

async function cleanupWrapper(wrapper: VueWrapper): Promise<void> {
  try {
    unmountTracked(wrapper)
  } finally {
    await flushPromises()
  }
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function expectNoRawMediaGroupKeys(wrapper: VueWrapper): void {
  const rawKey = /mediaGroups\.[\w.]+/
  expect(wrapper.element.textContent ?? '').not.toMatch(rawKey)

  for (const element of wrapper.findAll('[title], [aria-label]')) {
    expect(element.attributes('title') ?? '').not.toMatch(rawKey)
    expect(element.attributes('aria-label') ?? '').not.toMatch(rawKey)
  }
}

function sameDescriptor(
  left: PropertyDescriptor | undefined,
  right: PropertyDescriptor | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right
  return left.configurable === right.configurable
    && left.enumerable === right.enumerable
    && left.writable === right.writable
    && left.value === right.value
    && left.get === right.get
    && left.set === right.set
}

function restoreElectronApiDescriptor(): void {
  const current = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (sameDescriptor(current, previousElectronApiDescriptor)) return
  if (current?.configurable === false) {
    throw new Error('electronAPI descriptor changed to a non-configurable property during the test')
  }
  if (previousElectronApiDescriptor === undefined) {
    if (!Reflect.deleteProperty(window, 'electronAPI')) {
      throw new Error('Could not restore the original absent electronAPI property')
    }
    return
  }
  Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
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
  version: number,
): MediaGroupData {
  return {
    id,
    pageId,
    canonicalGroupKey: `${pageId}:${id}`,
    displayName,
    version,
    hasMain: true,
    members,
    createdAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z',
  }
}

function createCandidateMember(
  candidateId: string,
  relativeDisplayPath: string,
  extension: string,
  suggestedRole: string,
  overrides: Partial<Pick<CandidateMemberData, 'alreadyImported' | 'alreadyGrouped' | 'ambiguous'>> = {},
): CandidateMemberData {
  return {
    candidateId,
    relativeDisplayPath,
    extension,
    suggestedRole,
    roleConfidence: 0.94,
    alreadyImported: overrides.alreadyImported ?? false,
    alreadyGrouped: overrides.alreadyGrouped ?? false,
    ambiguous: overrides.ambiguous ?? false,
    selected: true,
  }
}

function createCandidateGroup(
  groupCandidateId: string,
  displayName: string,
  confidenceLevel: GroupCandidateData['confidenceLevel'],
  members: CandidateMemberData[],
  confidence: number,
): GroupCandidateData {
  return { groupCandidateId, displayName, confidenceLevel, members, confidence }
}

function findCandidateRow(wrapper: VueWrapper, relativeDisplayPath: string): DOMWrapper<Element> {
  const row = wrapper.findAll('.cgp-member').find((candidateRow) =>
    candidateRow.find('.cgp-member-path').text() === relativeDisplayPath)
  if (!row) throw new Error(`Candidate row not found: ${relativeDisplayPath}`)
  return row
}

function roleOptionTexts(row: DOMWrapper<Element>): string[] {
  return row.findAll('select option').map((option) => normalizeText(option.text()))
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
    try {
      restoreElectronApiDescriptor()
    } finally {
      try {
        setLanguage(previousLanguage)
      } finally {
        try {
          if (previousSavedLanguage === null) window.localStorage.removeItem(languageStorageKey)
          else window.localStorage.setItem(languageStorageKey, previousSavedLanguage)
        } finally {
          try {
            document.documentElement.lang = previousHtmlLanguage
          } finally {
            vi.restoreAllMocks()
          }
        }
      }
    }
  }
})

describe('media-group dialogs and candidate panel actual locale contracts', () => {
  it('zh-CN GroupCreateDialog renders dictionary text and exposes only its public load-more and close events', async () => {
    setLanguage('zh-CN')
    const createGroupCommand = vi.fn().mockResolvedValue({ ok: true })
    const wrapper = track(mount(GroupCreateDialog, {
      props: {
        visible: true,
        pageId: 'games',
        createGroup: createGroupCommand,
        ungrouped: [
          { resourceType: 'games', resourceId: 'game-main-1' },
          { resourceType: 'singleImage', resourceId: 'cover-1' },
          { resourceType: 'singleImage', resourceId: 'gallery-1' },
          { resourceType: 'video', resourceId: 'unrelated-video-1' },
        ],
        hasMore: true,
      },
      global: { plugins: [i18n], stubs: { AppIcon: AppIconStub, teleport: true } },
    }))

    try {
      const dialog = wrapper.find('[role="dialog"]')
      expect(dialog.exists()).toBe(true)
      expect(dialog.find('h3').text()).toBe('创建媒体组')
      expect(dialog.findAll('label.grm-label').map((label) => normalizeText(label.text())))
        .toEqual(['主资源 *', '封面', '图库', '其他成员'])
      expect(dialog.find('.grm-pagination button').text()).toBe('加载更多')

      const footerButtons = dialog.findAll('.grm-dialog-footer button')
      expect(footerButtons.map((button) => normalizeText(button.text())))
        .toEqual(['取消', '确认'])
      expect(footerButtons[1].attributes('disabled')).toBeDefined()

      await dialog.find('.grm-pagination button').trigger('click')
      expect(wrapper.emitted('load-more')).toEqual([[]])
      expect(createGroupCommand).not.toHaveBeenCalled()
      expect(wrapper.emitted('created')).toBeUndefined()

      const closeButton = dialog.find('button[aria-label]')
      expect(closeButton.attributes('aria-label')).toBe('关闭')
      await closeButton.trigger('click')
      expect(wrapper.emitted('close')).toEqual([[]])
      expectNoRawMediaGroupKeys(wrapper)
    } finally {
      await cleanupWrapper(wrapper)
    }
  })

  it('en GroupMergeConfirmDialog renders dictionary text and emits load-more and close without merging', async () => {
    setLanguage('en')
    const targetGroup = createGroup(
      'target-group-1',
      'videos',
      'Target group',
      [createMember('target-group-1', 'target-main-1', 'video', 'target-video-1', 'main', 0)],
      7,
    )
    const sourceGroup = createGroup(
      'source-group-1',
      'videos',
      'Source group',
      [
        createMember('source-group-1', 'source-main-1', 'video', 'source-video-1', 'main', 0),
        createMember('source-group-1', 'source-alt-1', 'video', 'source-alt-video-1', 'alternateVideo', 1),
      ],
      3,
    )
    const wrapper = track(mount(GroupMergeConfirmDialog, {
      props: { visible: true, sourceGroups: [sourceGroup], targetGroup, hasMore: true },
      global: { plugins: [i18n], stubs: { AppIcon: AppIconStub } },
    }))

    try {
      const dialog = wrapper.find('[role="dialog"]')
      expect(dialog.find('h3').text()).toBe('Merge Groups')
      expect(dialog.find('.grm-hint').text())
        .toBe('Source group mains will become alternateVideo. Confirm merge?')
      expect(dialog.find('.grm-source-count').text()).toBe('2 members')
      expect(dialog.find('.grm-pagination button').text()).toBe('Load more')

      const footerButtons = dialog.findAll('.grm-dialog-footer button')
      expect(footerButtons.map((button) => normalizeText(button.text())))
        .toEqual(['Cancel', 'Confirm'])
      expect(footerButtons[1].attributes('disabled')).toBeDefined()

      await dialog.find('.grm-pagination button').trigger('click')
      expect(wrapper.emitted('load-more')).toEqual([[]])
      expect(wrapper.emitted('merge')).toBeUndefined()

      const closeButton = dialog.find('button[aria-label]')
      expect(closeButton.attributes('aria-label')).toBe('Close')
      await closeButton.trigger('click')
      expect(wrapper.emitted('close')).toEqual([[]])
      expectNoRawMediaGroupKeys(wrapper)
    } finally {
      await cleanupWrapper(wrapper)
    }
  })

  it('zh-CN GroupSplitDialog renders dictionary text and keeps confirmation disabled without a selected new main', async () => {
    setLanguage('zh-CN')
    const group = createGroup(
      'split-group-1',
      'games',
      'Game group',
      [
        createMember('split-group-1', 'split-main-1', 'games', 'game-1', 'main', 0),
        createMember('split-group-1', 'split-attachment-1', 'novel', 'attachment-1', 'attachment', 1),
      ],
      11,
    )
    const wrapper = track(mount(GroupSplitDialog, {
      props: { visible: true, group },
      global: { plugins: [i18n], stubs: { AppIcon: AppIconStub } },
    }))

    try {
      const dialog = wrapper.find('[role="dialog"]')
      expect(dialog.find('h3').text()).toBe('拆分媒体组')
      expect(dialog.find('.grm-hint').text()).toBe('2 个成员')
      expect(dialog.find('label.grm-label').text()).toBe('选择新主资源 *')

      const footerButtons = dialog.findAll('.grm-dialog-footer button')
      expect(footerButtons.map((button) => normalizeText(button.text())))
        .toEqual(['取消', '确认'])
      expect(footerButtons[1].attributes('disabled')).toBeDefined()

      const closeButton = dialog.find('button[aria-label]')
      expect(closeButton.attributes('aria-label')).toBe('关闭')
      await closeButton.trigger('click')
      expect(wrapper.emitted('close')).toEqual([[]])
      expect(wrapper.emitted('split')).toBeUndefined()
      expectNoRawMediaGroupKeys(wrapper)
    } finally {
      await cleanupWrapper(wrapper)
    }
  })

  it('en CandidateGroupPanel renders confidence, status, and legal role text and emits exact public changes', async () => {
    setLanguage('en')
    const highGroupId = 'candidate-high-1'
    const mediumGroupId = 'candidate-medium-1'
    const lowGroupId = 'candidate-low-1'
    const groups: GroupCandidateData[] = [
      createCandidateGroup(highGroupId, 'High confidence group', 'high', [
        createCandidateMember('candidate-video-main-1', 'Series/episode.mp4', '.mp4', 'main'),
        createCandidateMember('candidate-video-alt-1', 'Series/episode-alt.mkv', '.mkv', 'alternateVideo'),
        createCandidateMember('candidate-image-cover-1', 'Series/cover.jpg', '.jpg', 'cover'),
        createCandidateMember('candidate-image-gallery-1', 'Series/gallery.png', '.png', 'gallery'),
        createCandidateMember('candidate-subtitle-1', 'Series/episode.srt', '.srt', 'subtitle'),
        createCandidateMember('candidate-audio-1', 'Series/episode.mp3', '.mp3', 'audioTrack'),
        createCandidateMember('candidate-attachment-1', 'Series/notes.pdf', '.pdf', 'attachment'),
        createCandidateMember(
          'candidate-imported-shared-1',
          'Series/shared-notes.txt',
          '.txt',
          'attachment',
          { alreadyImported: true, ambiguous: true },
        ),
        createCandidateMember(
          'candidate-already-grouped-1',
          'Series/grouped-image.png',
          '.png',
          'gallery',
          { alreadyGrouped: true },
        ),
      ], 0.97),
      createCandidateGroup(mediumGroupId, 'Medium confidence group', 'medium', [
        createCandidateMember('candidate-medium-subtitle-1', 'Other/episode.vtt', '.vtt', 'subtitle'),
      ], 0.71),
      createCandidateGroup(lowGroupId, 'Low confidence group', 'low', [
        createCandidateMember('candidate-low-attachment-1', 'Other/readme.md', '.md', 'attachment'),
      ], 0.32),
    ]
    const selectedMap: Record<string, boolean> = {
      'candidate-high-1::candidate-video-main-1': true,
      'candidate-high-1::candidate-video-alt-1': true,
      'candidate-high-1::candidate-image-cover-1': true,
      'candidate-high-1::candidate-image-gallery-1': true,
      'candidate-high-1::candidate-subtitle-1': true,
      'candidate-high-1::candidate-audio-1': true,
      'candidate-high-1::candidate-attachment-1': true,
      'candidate-high-1::candidate-imported-shared-1': true,
      'candidate-medium-1::candidate-medium-subtitle-1': true,
      'candidate-low-1::candidate-low-attachment-1': true,
    }
    const wrapper = track(mount(CandidateGroupPanel, {
      props: { groups, selectedMap },
      global: { plugins: [i18n], stubs: { AppIcon: AppIconStub } },
    }))

    try {
      expect(wrapper.findAll('.cgp-confidence').map((badge) => badge.text()))
        .toEqual(['High Confidence', 'Medium Confidence', 'Low Confidence'])
      expect(wrapper.findAll('.cgp-tag').map((badge) => badge.text()))
        .toEqual(['Already Imported', 'Shared Companion', 'Already Grouped'])

      expect(roleOptionTexts(findCandidateRow(wrapper, 'Series/episode.mp4')))
        .toEqual(['Main Resource', 'Alternate Video'])
      expect(roleOptionTexts(findCandidateRow(wrapper, 'Series/episode-alt.mkv')))
        .toEqual(['Main Resource', 'Alternate Video'])
      expect(roleOptionTexts(findCandidateRow(wrapper, 'Series/cover.jpg')))
        .toEqual(['Cover', 'Gallery'])
      expect(roleOptionTexts(findCandidateRow(wrapper, 'Series/gallery.png')))
        .toEqual(['Cover', 'Gallery'])
      expect(roleOptionTexts(findCandidateRow(wrapper, 'Series/episode.srt'))).toEqual(['Subtitle'])
      expect(roleOptionTexts(findCandidateRow(wrapper, 'Series/episode.mp3'))).toEqual(['Audio Track'])
      expect(roleOptionTexts(findCandidateRow(wrapper, 'Series/notes.pdf'))).toEqual(['Attachment'])
      expect(roleOptionTexts(findCandidateRow(wrapper, 'Series/shared-notes.txt'))).toEqual(['Attachment'])

      const groupedCheckbox = findCandidateRow(wrapper, 'Series/grouped-image.png').find('input[type="checkbox"]')
      expect(groupedCheckbox.attributes('disabled')).toBeDefined()

      await findCandidateRow(wrapper, 'Series/episode.mp4').find('input[type="checkbox"]').setValue(false)
      expect(wrapper.emitted('toggle-member'))
        .toEqual([[highGroupId, 'candidate-video-main-1', false]])

      await findCandidateRow(wrapper, 'Series/episode.mp4').find('select').setValue('alternateVideo')
      expect(wrapper.emitted('change-role'))
        .toEqual([[highGroupId, 'candidate-video-main-1', 'alternateVideo']])
      expectNoRawMediaGroupKeys(wrapper)

      await wrapper.setProps({ groups: [] })
      expect(wrapper.find('.cgp-empty').text()).toBe('No candidate groups found')
      expectNoRawMediaGroupKeys(wrapper)
    } finally {
      await cleanupWrapper(wrapper)
    }
  })
})
