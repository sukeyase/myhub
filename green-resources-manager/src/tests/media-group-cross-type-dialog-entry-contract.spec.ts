import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { useMediaGroups } from '../composables/useMediaGroups'
import GroupCreateDialog from '../components/GroupCreateDialog.vue'
import GroupSplitDialog from '../components/GroupSplitDialog.vue'
import type {
  MediaGroupCreateInput,
  MediaGroupData,
  MediaGroupMemberData,
} from '../types/MediaGroup'

const fixtureTime = '2026-10-07T00:00:00.000Z'

function installElectronApi(api: object): () => void {
  const original = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (original && !original.configurable && (!('value' in original) || !original.writable)) {
    throw new Error('Cannot safely install the owned electronAPI test double')
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: original?.configurable ?? true,
    enumerable: original?.enumerable ?? true,
    writable: original && 'writable' in original ? original.writable : true,
    value: api,
  })

  let active = true
  return () => {
    if (!active) return
    active = false
    if (original) Object.defineProperty(window, 'electronAPI', original)
    else Reflect.deleteProperty(window, 'electronAPI')
  }
}

function mountCreateDialog(
  pageId: string,
  ungrouped: Array<{ resourceType: string; resourceId: string }>,
  api: object,
) {
  const restoreApi = installElectronApi(api)
  let ownerWrapper: ReturnType<typeof mount> | undefined
  let owner!: ReturnType<typeof useMediaGroups>
  try {
    ownerWrapper = mount(defineComponent({
      setup() {
        owner = useMediaGroups()
        return () => null
      },
    }))
    const wrapper = mount(GroupCreateDialog, {
      props: { visible: true, pageId, ungrouped, createGroup: owner.createGroup, hasMore: false, loading: false, loadError: '' },
      global: { mocks: { $t: (key: string) => key } },
    })
    let cleaned = false
    return {
      wrapper,
      cleanup() {
        if (cleaned) return
        cleaned = true
        try {
          wrapper.unmount()
        } finally {
          ownerWrapper?.unmount()
          restoreApi()
        }
      },
    }
  } catch (error) {
    ownerWrapper?.unmount()
    restoreApi()
    throw error
  }
}

function mountSplitDialog(group: MediaGroupData) {
  const wrapper = mount(GroupSplitDialog, {
    props: { visible: true, group, submitting: false },
    global: { mocks: { $t: (key: string) => key } },
  })
  let cleaned = false
  return {
    wrapper,
    cleanup() {
      if (cleaned) return
      cleaned = true
      wrapper.unmount()
    },
  }
}

function ungroupedCandidates(prefix: string) {
  return [
    { resourceType: 'games', resourceId: `${prefix}-game-main` },
    { resourceType: 'video', resourceId: `${prefix}-video-main` },
    { resourceType: 'novel', resourceId: `${prefix}-novel-main` },
    { resourceType: 'singleImage', resourceId: `${prefix}-cover` },
    { resourceType: 'unknown', resourceId: `${prefix}-unknown` },
    { resourceType: 'videoFolder', resourceId: `${prefix}-container` },
  ]
}

function selectOptionValues(select: { element: Element }): string[] {
  return Array.from((select.element as HTMLSelectElement).options, (option) => option.value)
}

type FixtureMember = Pick<MediaGroupMemberData, 'id' | 'resourceType' | 'resourceId' | 'role'>

function mediaGroupFixture(
  id: string,
  pageId: string,
  version: number,
  members: FixtureMember[],
): MediaGroupData {
  return {
    id,
    pageId,
    canonicalGroupKey: `${pageId}:${id}`,
    displayName: `${pageId} dialog fixture`,
    version,
    hasMain: true,
    members: members.map((member, sortOrder) => ({
      ...member,
      groupId: id,
      sortOrder,
      addedAt: fixtureTime,
      updatedAt: fixtureTime,
    })),
    createdAt: fixtureTime,
    updatedAt: fixtureTime,
  }
}

function splitMembers(groupId: string, mainType: 'games' | 'novel' | 'video'): FixtureMember[] {
  const mainResourceId = `${groupId}-original-main`
  const nextMainResourceId = `${groupId}-next-main`
  const otherPageTypes = mainType === 'games' ? ['novel'] : mainType === 'novel' ? ['games'] : ['games', 'novel']
  const members: FixtureMember[] = [
    { id: `${groupId}-main`, resourceType: mainType, resourceId: mainResourceId, role: 'main' },
    {
      id: `${groupId}-next-main`,
      resourceType: mainType,
      resourceId: nextMainResourceId,
      role: mainType === 'video' ? 'alternateVideo' : 'attachment',
    },
    { id: `${groupId}-cover`, resourceType: 'singleImage', resourceId: `${groupId}-cover-image`, role: 'cover' },
  ]
  for (const otherPageType of otherPageTypes) {
    members.push({
      id: `${groupId}-${otherPageType}-attachment`,
      resourceType: otherPageType,
      resourceId: `${groupId}-${otherPageType}-resource`,
      role: 'attachment',
    })
  }
  if (mainType !== 'video') {
    members.push({ id: `${groupId}-video`, resourceType: 'video', resourceId: `${groupId}-video-attachment`, role: 'alternateVideo' })
  }
  members.push(
    { id: `${groupId}-unknown`, resourceType: 'unknown', resourceId: `${groupId}-unknown-resource`, role: 'attachment' },
    { id: `${groupId}-container`, resourceType: 'videoFolder', resourceId: `${groupId}-container-resource`, role: 'attachment' },
  )
  return members
}

async function checkMembers(wrapper: ReturnType<typeof mount>, memberIds: string[]) {
  const checkboxes = wrapper.findAll('.grm-member-list input[type="checkbox"]')
  for (const memberId of memberIds) {
    const checkbox = checkboxes.find((candidate) =>
      (candidate.element as HTMLInputElement).value === memberId,
    )
    if (!checkbox) throw new Error(`Missing public member checkbox: ${memberId}`)
    await checkbox.setValue(true)
  }
}

describe('MediaGroup cross-type create and split dialog entry contract', () => {
  it('creates a games-page group through the visible game and cover options', async () => {
    const createdData = { groupId: 'dialog-games-created' }
    const mediaGroupCreate = vi.fn(async (_input: MediaGroupCreateInput) => ({ ok: true, data: createdData }))
    const fixture = mountCreateDialog('games', ungroupedCandidates('games-create'), { mediaGroupCreate })

    try {
      const selects = new DOMWrapper(document.body).findAll('select')
      expect(selects).toHaveLength(2)
      const mainSelect = selects[0]
      const coverSelect = selects[1]
      if (!mainSelect || !coverSelect) throw new Error('Group create selectors are missing')

      expect(selectOptionValues(mainSelect)).toEqual(['', 'games::games-create-game-main'])
      expect(selectOptionValues(coverSelect)).toEqual(['', 'singleImage::games-create-cover'])

      await mainSelect.setValue('games::games-create-game-main')
      await coverSelect.setValue('singleImage::games-create-cover')
      const confirm = new DOMWrapper(document.body).find('.grm-dialog-footer .grm-btn-primary')
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)
      await confirm.trigger('click')
      await flushPromises()

      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      const submitted = mediaGroupCreate.mock.calls[0]?.[0]
      expect(submitted).toMatchObject({
        pageId: 'games',
        members: [
          { resourceType: 'games', resourceId: 'games-create-game-main', role: 'main' },
          { resourceType: 'singleImage', resourceId: 'games-create-cover', role: 'cover' },
        ],
      })
      expect(submitted?.sourceOpId.trim().length).toBeGreaterThan(0)
      expect(fixture.wrapper.emitted('created')).toEqual([[createdData]])
      expect(fixture.wrapper.emitted('close')).toHaveLength(1)
    } finally {
      fixture.cleanup()
    }
  })

  it('creates a novels-page group with a canonical novel main and a second member', async () => {
    const createdData = { groupId: 'dialog-novels-created' }
    const mediaGroupCreate = vi.fn(async (_input: MediaGroupCreateInput) => ({ ok: true, data: createdData }))
    const fixture = mountCreateDialog('novels', ungroupedCandidates('novels-create'), { mediaGroupCreate })

    try {
      const mainSelect = new DOMWrapper(document.body).find('select')
      const coverSelect = new DOMWrapper(document.body).findAll('select')[1]
      expect(selectOptionValues(mainSelect)).toEqual(['', 'novel::novels-create-novel-main'])

      await mainSelect.setValue('novel::novels-create-novel-main')
      await coverSelect.setValue('singleImage::novels-create-cover')
      await new DOMWrapper(document.body).find('.grm-dialog-footer .grm-btn-primary').trigger('click')
      await flushPromises()

      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      const submitted = mediaGroupCreate.mock.calls[0]?.[0]
      expect(submitted).toMatchObject({
        pageId: 'novels',
        members: [
          { resourceType: 'novel', resourceId: 'novels-create-novel-main', role: 'main' },
          { resourceType: 'singleImage', resourceId: 'novels-create-cover', role: 'cover' },
        ],
      })
      expect(submitted?.sourceOpId.trim().length).toBeGreaterThan(0)
      expect(fixture.wrapper.emitted('created')).toEqual([[createdData]])
      expect(fixture.wrapper.emitted('close')).toHaveLength(1)
    } finally {
      fixture.cleanup()
    }
  })

  it('creates a game group with a regular other resource as an attachment', async () => {
    const mediaGroupCreate = vi.fn(async (_input: MediaGroupCreateInput) => ({
      ok: true,
      data: { groupId: 'dialog-games-with-guide' },
    }))
    const game = { resourceType: 'games', resourceId: 'games-guide-main' }
    const guide = { resourceType: 'other', resourceId: 'games-guide-file' }
    const fixture = mountCreateDialog('games', [game, guide], { mediaGroupCreate })

    try {
      const mainSelect = new DOMWrapper(document.body).find('select')
      await mainSelect.setValue('games::games-guide-main')
      const guideCheckbox = new DOMWrapper(document.body).find('.grm-additional-list input[type="checkbox"]')
      expect((guideCheckbox.element as HTMLInputElement).value).toBe('other::games-guide-file')
      await guideCheckbox.setValue(true)

      const roleSelect = new DOMWrapper(document.body).find('.grm-additional-list select')
      expect(selectOptionValues(roleSelect)).toEqual(['subtitle', 'attachment'])
      expect((roleSelect.element as HTMLSelectElement).value).toBe('attachment')
      const confirm = new DOMWrapper(document.body).find('.grm-dialog-footer .grm-btn-primary')
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)
      await confirm.trigger('click')
      await flushPromises()

      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      expect(mediaGroupCreate.mock.calls[0]?.[0]).toMatchObject({
        pageId: 'games',
        members: [
          { resourceType: 'games', resourceId: 'games-guide-main', role: 'main' },
          { resourceType: 'other', resourceId: 'games-guide-file', role: 'attachment' },
        ],
      })
    } finally {
      fixture.cleanup()
    }
  })

  it('allows distinct same-identity attachments while deduplicating aliased candidate rows', async () => {
    const mediaGroupCreate = vi.fn(async (_input: MediaGroupCreateInput) => ({
      ok: true,
      data: { groupId: 'dialog-games-same-type' },
    }))
    const main = { resourceType: 'games', resourceId: 'same-type-main' }
    const companion = { resourceType: 'games', resourceId: 'same-type-attachment' }
    const companionAlias = { resourceType: 'game', resourceId: 'same-type-attachment' }
    const fixture = mountCreateDialog('games', [main, companion, companionAlias], { mediaGroupCreate })

    try {
      await new DOMWrapper(document.body).find('select').setValue('games::same-type-main')
      const candidates = new DOMWrapper(document.body).findAll('.grm-additional-list input[type="checkbox"]')
      expect(candidates.map((candidate) => (candidate.element as HTMLInputElement).value))
        .toEqual(['games::same-type-attachment'])
      await candidates[0]?.setValue(true)
      const roleSelect = new DOMWrapper(document.body).find('.grm-additional-list select')
      expect((roleSelect.element as HTMLSelectElement).value).toBe('attachment')
      await new DOMWrapper(document.body).find('.grm-dialog-footer .grm-btn-primary').trigger('click')
      await flushPromises()

      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      expect(mediaGroupCreate.mock.calls[0]?.[0].members).toEqual([
        { resourceType: 'games', resourceId: 'same-type-main', role: 'main' },
        { resourceType: 'games', resourceId: 'same-type-attachment', role: 'attachment' },
      ])
    } finally {
      fixture.cleanup()
    }
  })

  it('splits selected games members while keeping the original main and filtering new-main options to games', async () => {
    const groupId = 'dialog-games-split'
    const group = mediaGroupFixture(groupId, 'games', 7, splitMembers(groupId, 'games'))
    const originalMainId = `${groupId}-main`
    const selectedMemberIds = group.members.filter((member) => member.id !== originalMainId).map((member) => member.id)
    const fixture = mountSplitDialog(group)

    try {
      const originalMain = fixture.wrapper.find(`.grm-member-list input[value="${originalMainId}"]`)
      expect((originalMain.element as HTMLInputElement).checked).toBe(false)
      await checkMembers(fixture.wrapper, selectedMemberIds)

      const mainSelect = fixture.wrapper.find('select')
      expect(selectOptionValues(mainSelect)).toEqual(['', `${groupId}-next-main`])

      await mainSelect.setValue(`${groupId}-next-main`)
      const confirm = fixture.wrapper.find('.grm-dialog-footer .grm-btn-primary')
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)
      await confirm.trigger('click')

      expect(fixture.wrapper.emitted('split')).toEqual([[
        { memberIds: selectedMemberIds, newMainMemberId: `${groupId}-next-main`, expectedVersion: 7 },
      ]])
      expect(selectedMemberIds).not.toContain(originalMainId)
    } finally {
      fixture.cleanup()
    }
  })

  it('splits selected novels members with the novel attachment as main and the group version', async () => {
    const groupId = 'dialog-novels-split'
    const group = mediaGroupFixture(groupId, 'novels', 11, splitMembers(groupId, 'novel'))
    const originalMainId = `${groupId}-main`
    const selectedMemberIds = group.members.filter((member) => member.id !== originalMainId).map((member) => member.id)
    const fixture = mountSplitDialog(group)

    try {
      const originalMain = fixture.wrapper.find(`.grm-member-list input[value="${originalMainId}"]`)
      expect((originalMain.element as HTMLInputElement).checked).toBe(false)
      await checkMembers(fixture.wrapper, selectedMemberIds)

      const mainSelect = fixture.wrapper.find('select')
      expect(selectOptionValues(mainSelect)).toEqual(['', `${groupId}-next-main`])

      await mainSelect.setValue(`${groupId}-next-main`)
      await fixture.wrapper.find('.grm-dialog-footer .grm-btn-primary').trigger('click')

      expect(fixture.wrapper.emitted('split')).toEqual([[
        { memberIds: selectedMemberIds, newMainMemberId: `${groupId}-next-main`, expectedVersion: 11 },
      ]])
      expect(selectedMemberIds).not.toContain(originalMainId)
    } finally {
      fixture.cleanup()
    }
  })

  it('preserves video creation and alternate-video split through separate dialog mounts', async () => {
    const createdData = { groupId: 'dialog-videos-created' }
    const mediaGroupCreate = vi.fn(async (_input: MediaGroupCreateInput) => ({ ok: true, data: createdData }))
    const createFixture = mountCreateDialog('videos', [
      { resourceType: 'video', resourceId: 'videos-create-main' },
      { resourceType: 'video', resourceId: 'videos-create-alternate' },
      { resourceType: 'singleImage', resourceId: 'videos-create-cover' },
      { resourceType: 'unknown', resourceId: 'videos-create-unknown' },
      { resourceType: 'videoFolder', resourceId: 'videos-create-container' },
    ], { mediaGroupCreate })

    try {
      const selects = new DOMWrapper(document.body).findAll('select')
      expect(selects).toHaveLength(2)
      const mainSelect = selects[0]
      const coverSelect = selects[1]
      if (!mainSelect || !coverSelect) throw new Error('Video create selectors are missing')

      expect(selectOptionValues(mainSelect)).toEqual([
        '',
        'video::videos-create-main',
        'video::videos-create-alternate',
      ])
      expect(selectOptionValues(coverSelect)).toEqual(['', 'singleImage::videos-create-cover'])

      await mainSelect.setValue('video::videos-create-main')
      await coverSelect.setValue('singleImage::videos-create-cover')
      await new DOMWrapper(document.body).find('.grm-dialog-footer .grm-btn-primary').trigger('click')
      await flushPromises()

      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      expect(mediaGroupCreate.mock.calls[0]?.[0]).toMatchObject({
        pageId: 'videos',
        members: [
          { resourceType: 'video', resourceId: 'videos-create-main', role: 'main' },
          { resourceType: 'singleImage', resourceId: 'videos-create-cover', role: 'cover' },
        ],
      })
      expect(mediaGroupCreate.mock.calls[0]?.[0].sourceOpId.trim().length).toBeGreaterThan(0)
      expect(createFixture.wrapper.emitted('created')).toEqual([[createdData]])
      expect(createFixture.wrapper.emitted('close')).toHaveLength(1)
    } finally {
      createFixture.cleanup()
    }

    const groupId = 'dialog-videos-split'
    const group = mediaGroupFixture(groupId, 'videos', 5, splitMembers(groupId, 'video'))
    const originalMainId = `${groupId}-main`
    const selectedMemberIds = group.members.filter((member) => member.id !== originalMainId).map((member) => member.id)
    const splitFixture = mountSplitDialog(group)

    try {
      const originalMain = splitFixture.wrapper.find(`.grm-member-list input[value="${originalMainId}"]`)
      expect((originalMain.element as HTMLInputElement).checked).toBe(false)
      await checkMembers(splitFixture.wrapper, selectedMemberIds)

      const mainSelect = splitFixture.wrapper.find('select')
      expect(selectOptionValues(mainSelect)).toEqual(['', `${groupId}-next-main`])

      await mainSelect.setValue(`${groupId}-next-main`)
      await splitFixture.wrapper.find('.grm-dialog-footer .grm-btn-primary').trigger('click')

      expect(splitFixture.wrapper.emitted('split')).toEqual([[
        { memberIds: selectedMemberIds, newMainMemberId: `${groupId}-next-main`, expectedVersion: 5 },
      ]])
      expect(selectedMemberIds).not.toContain(originalMainId)
    } finally {
      splitFixture.cleanup()
    }
  })
})
