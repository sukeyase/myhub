import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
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

type Candidate = { resourceType: string; resourceId: string }
type MemberInput = Pick<MediaGroupMemberData, 'id' | 'resourceType' | 'resourceId' | 'role'>

const activeFixtureCleanups = new Set<() => void>()

function trackCleanup(cleanup: () => void): () => void {
  let active = true
  const run = () => {
    if (!active) return
    active = false
    try {
      cleanup()
    } finally {
      activeFixtureCleanups.delete(run)
    }
  }
  activeFixtureCleanups.add(run)
  return run
}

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

function mountCreateDialog(pageId: string, ungrouped: Candidate[], api: object) {
  const restoreApi = installElectronApi(api)
  let ownerWrapper: VueWrapper | undefined
  let owner!: ReturnType<typeof useMediaGroups>
  let wrapper: VueWrapper | undefined
  try {
    ownerWrapper = mount(defineComponent({
      setup() {
        owner = useMediaGroups()
        return () => null
      },
    }))
    wrapper = mount(GroupCreateDialog, {
      props: { visible: true, pageId, ungrouped, createGroup: owner.createGroup, hasMore: false, loading: false, loadError: '' },
      global: { mocks: { $t: (key: string) => key } },
    })
  } catch (error) {
    ownerWrapper?.unmount()
    restoreApi()
    throw error
  }
  if (!wrapper) {
    ownerWrapper?.unmount()
    restoreApi()
    throw new Error('GroupCreateDialog did not mount')
  }

  const cleanup = trackCleanup(() => {
    try {
      wrapper?.unmount()
    } finally {
      ownerWrapper?.unmount()
      restoreApi()
    }
  })
  return { wrapper, cleanup }
}

function mountSplitDialog(group: MediaGroupData, submitting = false) {
  const wrapper = mount(GroupSplitDialog, {
    props: { visible: true, group, submitting },
    global: { mocks: { $t: (key: string) => key } },
  })
  const cleanup = trackCleanup(() => wrapper.unmount())
  return { wrapper, cleanup }
}

function optionValues(select: { element: Element }): string[] {
  return Array.from((select.element as HTMLSelectElement).options, (option) => option.value)
}

function memberCheckbox(wrapper: VueWrapper, memberId: string) {
  const checkbox = wrapper.findAll('.grm-member-list input[type="checkbox"]').find((candidate) =>
    (candidate.element as HTMLInputElement).value === memberId,
  )
  if (!checkbox) throw new Error(`Missing public member checkbox: ${memberId}`)
  return checkbox
}

function mediaGroupFixture(
  id: string,
  pageId: string,
  version: number,
  members: MemberInput[],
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

function deferred<T>() {
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  return {
    promise,
    resolve(value: T) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
  }
}

afterEach(() => {
  for (const cleanup of [...activeFixtureCleanups].reverse()) cleanup()
  vi.restoreAllMocks()
})

describe('media group dialog dynamic main-selection guards', () => {
  it('disables games creation when the selected candidate disappears and allows a fresh selection after it returns', async () => {
    const game = { resourceType: 'games', resourceId: 'games-create-main' }
    const cover = { resourceType: 'singleImage', resourceId: 'games-create-cover' }
    const mediaGroupCreate = vi.fn(async (_input: MediaGroupCreateInput) => ({
      ok: true,
      data: { groupId: 'games-created' },
    }))
    const fixture = mountCreateDialog('games', [game, cover], { mediaGroupCreate })

    try {
      const mainSelect = new DOMWrapper(document.body).find('select')
      const coverSelect = new DOMWrapper(document.body).findAll('select')[1]
      const confirm = new DOMWrapper(document.body).find('.grm-dialog-footer .grm-btn-primary')
      await mainSelect.setValue('games::games-create-main')
      expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
      const minimumHint = new DOMWrapper(document.body).find('[data-testid="media-group-minimum-members-hint"]')
      expect(minimumHint.exists()).toBe(true)
      expect(minimumHint.text()).toContain('2')
      await confirm.trigger('click')
      expect(mediaGroupCreate).not.toHaveBeenCalled()
      await coverSelect.setValue('singleImage::games-create-cover')
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)

      await fixture.wrapper.setProps({ ungrouped: [cover] })
      expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
      expect(mediaGroupCreate).not.toHaveBeenCalled()
      expect(fixture.wrapper.emitted('created')).toBeUndefined()

      await fixture.wrapper.setProps({ ungrouped: [game, cover] })
      await mainSelect.setValue('games::games-create-main')
      await coverSelect.setValue('singleImage::games-create-cover')
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)
      await confirm.trigger('click')
      await flushPromises()

      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      const submitted = mediaGroupCreate.mock.calls[0]?.[0]
      expect(submitted).toMatchObject({
        pageId: 'games',
        members: [
          { resourceType: 'games', resourceId: 'games-create-main', role: 'main' },
          { resourceType: 'singleImage', resourceId: 'games-create-cover', role: 'cover' },
        ],
      })
      expect(submitted?.sourceOpId.trim().length).toBeGreaterThan(0)
      expect(fixture.wrapper.emitted('created')).toHaveLength(1)
      expect(fixture.wrapper.emitted('close')).toHaveLength(1)
    } finally {
      fixture.cleanup()
    }
  })

  it('invalidates a selected cover that disappears before submission', async () => {
    const game = { resourceType: 'games', resourceId: 'cover-removal-main' }
    const cover = { resourceType: 'singleImage', resourceId: 'cover-removal-cover' }
    const mediaGroupCreate = vi.fn(async (_input: MediaGroupCreateInput) => ({
      ok: true,
      data: { groupId: 'cover-removal-created' },
    }))
    const fixture = mountCreateDialog('games', [game, cover], { mediaGroupCreate })

    try {
      const mainSelect = new DOMWrapper(document.body).find('select')
      const coverSelect = new DOMWrapper(document.body).findAll('select')[1]
      const confirm = new DOMWrapper(document.body).find('.grm-dialog-footer .grm-btn-primary')
      await mainSelect.setValue('games::cover-removal-main')
      await coverSelect.setValue('singleImage::cover-removal-cover')
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)

      await fixture.wrapper.setProps({ ungrouped: [game] })
      expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
      await confirm.trigger('click')
      expect(mediaGroupCreate).not.toHaveBeenCalled()
      expect(fixture.wrapper.emitted('created')).toBeUndefined()
    } finally {
      fixture.cleanup()
    }
  })

  it('submits only current valid members when a vanished cover is replaced by a still-listed gallery item', async () => {
    const game = { resourceType: 'games', resourceId: 'cover-replacement-main' }
    const cover = { resourceType: 'singleImage', resourceId: 'cover-replacement-cover' }
    const gallery = { resourceType: 'singleImage', resourceId: 'cover-replacement-gallery' }
    const mediaGroupCreate = vi.fn(async (_input: MediaGroupCreateInput) => ({
      ok: true,
      data: { groupId: 'cover-replacement-created' },
    }))
    const fixture = mountCreateDialog('games', [game, cover, gallery], { mediaGroupCreate })

    try {
      const selects = new DOMWrapper(document.body).findAll('select')
      const mainSelect = selects[0]
      const coverSelect = selects[1]
      const confirm = new DOMWrapper(document.body).find('.grm-dialog-footer .grm-btn-primary')
      await mainSelect.setValue('games::cover-replacement-main')
      await coverSelect.setValue('singleImage::cover-replacement-cover')
      const galleryCheckbox = new DOMWrapper(document.body).findAll('.grm-gallery-list input[type="checkbox"]')
        .find((candidate) => (candidate.element as HTMLInputElement).value === 'singleImage::cover-replacement-gallery')
      if (!galleryCheckbox) throw new Error('The current gallery candidate is missing')
      await galleryCheckbox.setValue(true)
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)

      await fixture.wrapper.setProps({ ungrouped: [game, gallery] })
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)
      await confirm.trigger('click')
      await flushPromises()

      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      expect(mediaGroupCreate.mock.calls[0]?.[0]).toMatchObject({
        pageId: 'games',
        members: [
          { resourceType: 'games', resourceId: 'cover-replacement-main', role: 'main' },
          { resourceType: 'singleImage', resourceId: 'cover-replacement-gallery', role: 'gallery' },
        ],
      })
      expect(mediaGroupCreate.mock.calls[0]?.[0].members).toHaveLength(2)
    } finally {
      fixture.cleanup()
    }
  })

  it('invalidates a novel main after the public pageId changes to games and submits only after selecting a game', async () => {
    const mediaGroupCreate = vi.fn(async (_input: MediaGroupCreateInput) => ({
      ok: true,
      data: { groupId: 'games-after-page-change' },
    }))
    const fixture = mountCreateDialog('novels', [
      { resourceType: 'novel', resourceId: 'novels-create-main' },
      { resourceType: 'games', resourceId: 'games-create-main' },
      { resourceType: 'singleImage', resourceId: 'games-create-cover' },
    ], { mediaGroupCreate })

    try {
      const mainSelect = new DOMWrapper(document.body).find('select')
      const coverSelect = new DOMWrapper(document.body).findAll('select')[1]
      const confirm = new DOMWrapper(document.body).find('.grm-dialog-footer .grm-btn-primary')
      expect(optionValues(mainSelect)).toEqual(['', 'novel::novels-create-main'])
      await mainSelect.setValue('novel::novels-create-main')

      await fixture.wrapper.setProps({ pageId: 'games' })
      expect(optionValues(mainSelect)).toEqual(['', 'games::games-create-main'])
      await coverSelect.setValue('singleImage::games-create-cover')
      expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
      expect(mediaGroupCreate).not.toHaveBeenCalled()
      expect(fixture.wrapper.emitted('created')).toBeUndefined()

      await mainSelect.setValue('games::games-create-main')
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)
      await confirm.trigger('click')
      await flushPromises()

      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      expect(mediaGroupCreate.mock.calls[0]?.[0]).toMatchObject({
        pageId: 'games',
        members: [
          { resourceType: 'games', resourceId: 'games-create-main', role: 'main' },
          { resourceType: 'singleImage', resourceId: 'games-create-cover', role: 'cover' },
        ],
      })
      expect(fixture.wrapper.emitted('created')).toHaveLength(1)
      expect(fixture.wrapper.emitted('close')).toHaveLength(1)
    } finally {
      fixture.cleanup()
    }
  })

  it('keeps video creation disabled while its API request is pending and emits created and close once after resolution', async () => {
    const pending = deferred<{ ok: true; data: { groupId: string } }>()
    const createdData = { groupId: 'videos-created' }
    const mediaGroupCreate = vi.fn((_input: MediaGroupCreateInput) => pending.promise)
    let fixture: ReturnType<typeof mountCreateDialog> | undefined

    try {
      fixture = mountCreateDialog('videos', [
        { resourceType: 'video', resourceId: 'videos-create-main' },
        { resourceType: 'video', resourceId: 'videos-create-alternate' },
        { resourceType: 'singleImage', resourceId: 'videos-create-cover' },
      ], { mediaGroupCreate })

      const mainSelect = new DOMWrapper(document.body).find('select')
      const coverSelect = new DOMWrapper(document.body).findAll('select')[1]
      const confirm = new DOMWrapper(document.body).find('.grm-dialog-footer .grm-btn-primary')
      await mainSelect.setValue('video::videos-create-main')
      await coverSelect.setValue('singleImage::videos-create-cover')
      await confirm.trigger('click')

      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
      const pendingConfirm = confirm.element as HTMLButtonElement
      // Native click() honors disabled; dispatchEvent would bypass the user's actual DOM affordance.
      pendingConfirm.click()
      pendingConfirm.click()
      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      expect(fixture.wrapper.emitted('created')).toBeUndefined()
      expect(fixture.wrapper.emitted('close')).toBeUndefined()

      pending.resolve({ ok: true, data: createdData })
      await flushPromises()

      expect(fixture.wrapper.emitted('created')).toEqual([[createdData]])
      expect(fixture.wrapper.emitted('close')).toHaveLength(1)
    } finally {
      pending.resolve({ ok: true, data: createdData })
      try {
        await flushPromises()
      } finally {
        fixture?.cleanup()
      }
    }
  })

  it('blocks a games split when its selected new main is unchecked and emits only after the member is reselected', async () => {
    const groupId = 'games-split-guard'
    const gameAttachmentId = `${groupId}-game-attachment`
    const originalMainId = `${groupId}-original-main`
    const group = mediaGroupFixture(groupId, 'games', 7, [
      { id: originalMainId, resourceType: 'games', resourceId: `${groupId}-main`, role: 'main' },
      { id: gameAttachmentId, resourceType: 'games', resourceId: `${groupId}-attachment`, role: 'attachment' },
      { id: `${groupId}-novel`, resourceType: 'novel', resourceId: `${groupId}-novel-resource`, role: 'attachment' },
    ])
    const fixture = mountSplitDialog(group)

    try {
      expect((memberCheckbox(fixture.wrapper, originalMainId).element as HTMLInputElement).checked).toBe(false)
      const gameAttachment = memberCheckbox(fixture.wrapper, gameAttachmentId)
      await gameAttachment.setValue(true)
      const mainSelect = fixture.wrapper.find('select')
      const confirm = fixture.wrapper.find('.grm-dialog-footer .grm-btn-primary')
      await mainSelect.setValue(gameAttachmentId)
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)

      await gameAttachment.setValue(false)
      expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
      expect(fixture.wrapper.emitted('split')).toBeUndefined()

      await gameAttachment.setValue(true)
      await mainSelect.setValue(gameAttachmentId)
      await confirm.trigger('click')

      expect(fixture.wrapper.emitted('split')).toEqual([[
        { memberIds: [gameAttachmentId], newMainMemberId: gameAttachmentId, expectedVersion: 7 },
      ]])
    } finally {
      fixture.cleanup()
    }
  })

  it('requires a still-present novel main after a public group update removes the selected candidate', async () => {
    const groupId = 'novels-split-guard'
    const originalMainId = `${groupId}-original-main`
    const removedTargetId = `${groupId}-removed-target`
    const replacementId = `${groupId}-replacement`
    const originalGroup = mediaGroupFixture(groupId, 'novels', 11, [
      { id: originalMainId, resourceType: 'novel', resourceId: `${groupId}-main`, role: 'main' },
      { id: removedTargetId, resourceType: 'novel', resourceId: `${groupId}-target`, role: 'attachment' },
      { id: replacementId, resourceType: 'novel', resourceId: `${groupId}-replacement-resource`, role: 'attachment' },
      { id: `${groupId}-game`, resourceType: 'games', resourceId: `${groupId}-game-resource`, role: 'attachment' },
    ])
    const fixture = mountSplitDialog(originalGroup)

    try {
      const removedTarget = memberCheckbox(fixture.wrapper, removedTargetId)
      await removedTarget.setValue(true)
      const mainSelect = fixture.wrapper.find('select')
      const confirm = fixture.wrapper.find('.grm-dialog-footer .grm-btn-primary')
      await mainSelect.setValue(removedTargetId)
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)

      const updatedGroup = mediaGroupFixture(groupId, 'novels', 12, originalGroup.members
        .filter((member) => member.id !== removedTargetId)
        .map(({ id, resourceType, resourceId, role }) => ({ id, resourceType, resourceId, role })))
      await fixture.wrapper.setProps({ group: updatedGroup })

      expect(memberCheckbox(fixture.wrapper, originalMainId).exists()).toBe(true)
      expect(fixture.wrapper.findAll('.grm-member-list input[type="checkbox"]')
        .some((checkbox) => (checkbox.element as HTMLInputElement).value === removedTargetId)).toBe(false)
      expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
      expect(fixture.wrapper.emitted('split')).toBeUndefined()

      await memberCheckbox(fixture.wrapper, replacementId).setValue(true)
      await mainSelect.setValue(replacementId)
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)
      await confirm.trigger('click')

      expect(fixture.wrapper.emitted('split')).toEqual([[
        { memberIds: [replacementId], newMainMemberId: replacementId, expectedVersion: 12 },
      ]])
    } finally {
      fixture.cleanup()
    }
  })

  it('keeps the video alternate-main control, blocks while submitting, and emits one split with the current version', async () => {
    const groupId = 'videos-split-guard'
    const originalMainId = `${groupId}-original-main`
    const alternateId = `${groupId}-alternate`
    const group = mediaGroupFixture(groupId, 'videos', 5, [
      { id: originalMainId, resourceType: 'video', resourceId: `${groupId}-main`, role: 'main' },
      { id: alternateId, resourceType: 'video', resourceId: `${groupId}-alternate-resource`, role: 'alternateVideo' },
    ])
    const fixture = mountSplitDialog(group)

    try {
      expect((memberCheckbox(fixture.wrapper, originalMainId).element as HTMLInputElement).checked).toBe(false)
      await memberCheckbox(fixture.wrapper, alternateId).setValue(true)
      const mainSelect = fixture.wrapper.find('select')
      const confirm = fixture.wrapper.find('.grm-dialog-footer .grm-btn-primary')
      await mainSelect.setValue(alternateId)

      await fixture.wrapper.setProps({ submitting: true })
      expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
      expect(fixture.wrapper.emitted('split')).toBeUndefined()

      await fixture.wrapper.setProps({ submitting: false })
      expect((confirm.element as HTMLButtonElement).disabled).toBe(false)
      await confirm.trigger('click')

      expect(fixture.wrapper.emitted('split')).toEqual([[
        { memberIds: [alternateId], newMainMemberId: alternateId, expectedVersion: 5 },
      ]])
    } finally {
      fixture.cleanup()
    }
  })
})
