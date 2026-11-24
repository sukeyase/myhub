import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GroupCreateDialog from '../../components/GroupCreateDialog.vue'
import { useMediaGroups } from '../../composables/useMediaGroups'

vi.mock('../../locales', () => ({ default: { global: { t: (key: string) => key } } }))
vi.mock('../../components/common/AppIcon.vue', () => ({ default: { render: () => null } }))

type CreateResult = Awaited<ReturnType<NonNullable<Window['electronAPI']>['mediaGroupCreate']>>

function setupDialog() {
  let resolve!: (result: CreateResult) => void
  let reject!: (error: Error) => void
  const pending = new Promise<CreateResult>((yes, no) => { resolve = yes; reject = no })
  const create = vi.fn(() => pending)
  vi.stubGlobal('electronAPI', { mediaGroupCreate: create })
  let groups!: ReturnType<typeof useMediaGroups>
  const visible = ref(true)
  const created = vi.fn()
  const host = mount(defineComponent({
    setup() {
      groups = useMediaGroups()
      return () => h(GroupCreateDialog, {
        visible: visible.value,
        pageId: 'videos',
        ungrouped: [
          { resourceType: 'video', resourceId: 'clip-1' },
          { resourceType: 'singleImage', resourceId: 'clip-cover' },
        ],
        createGroup: groups.createGroup,
        onClose: () => { visible.value = false },
        onCreated: created,
      })
    },
  }), { global: { mocks: { $t: (key: string) => key } } })
  const dialog = host.getComponent(GroupCreateDialog)
  async function submit() {
    await new DOMWrapper(document.body).get('select').setValue('video::clip-1')
    await new DOMWrapper(document.body).findAll('select')[1].setValue('singleImage::clip-cover')
    await new DOMWrapper(document.body).get('.grm-btn-primary').trigger('click')
  }
  return { host, dialog, groups, visible, created, create, resolve, reject, submit }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('GroupCreateDialog with its parent write-exit owner', () => {
  it.each(['success', 'failure', 'rejection'] as const)(
    'waits for dialog creation and reports %s through the shared owner',
    async outcome => {
      const test = setupDialog()
      try {
        await test.submit()
        expect(test.create).toHaveBeenCalledTimes(1)
        expect(test.create).toHaveBeenCalledWith(expect.objectContaining({
          pageId: 'videos',
          members: [
            { resourceType: 'video', resourceId: 'clip-1', role: 'main' },
            { resourceType: 'singleImage', resourceId: 'clip-cover', role: 'cover' },
          ],
          sourceOpId: expect.any(String),
        }))
        expect(new DOMWrapper(document.body).get<HTMLButtonElement>('.grm-btn-primary').element.disabled).toBe(true)
        const prepare = test.groups.mediaGroupWriteExitOwner.prepareExit('dialog-exit')
        const settled = vi.fn()
        void prepare.then(settled)
        await flushPromises()
        expect(settled).not.toHaveBeenCalled()

        if (outcome === 'success') test.resolve({ ok: true, data: { groupId: 'group-1' } })
        else if (outcome === 'failure') test.resolve({ ok: false, code: 'DATABASE_ERROR', message: 'Create failed' })
        else test.reject(new Error('Native create rejected'))
        await expect(prepare).resolves.toEqual(outcome === 'success'
          ? { ok: true }
          : { ok: false, code: 'GROUP_WRITE_FAILED' })
        await flushPromises()
        if (outcome === 'success') {
          expect(test.created).toHaveBeenCalledWith({ groupId: 'group-1' })
          expect(test.visible.value).toBe(false)
        } else {
          expect(test.created).not.toHaveBeenCalled()
          expect(test.visible.value).toBe(true)
          expect(new DOMWrapper(document.body).get('.grm-error').text()).toBe(outcome === 'failure'
            ? 'Create failed' : 'common.mediaGroups.genericError')
          expect(new DOMWrapper(document.body).get<HTMLButtonElement>('.grm-btn-primary').element.disabled).toBe(false)
        }
      } finally { test.host.unmount() }
    },
  )

  it('cancels an unsubmitted dialog without creating native work', async () => {
    const test = setupDialog()
    try {
      await new DOMWrapper(document.body).get('.grm-dialog-footer .grm-btn').trigger('click')
      expect(test.visible.value).toBe(false)
      expect(test.create).not.toHaveBeenCalled()
      await expect(test.groups.mediaGroupWriteExitOwner.prepareExit('cancel-exit')).resolves.toEqual({ ok: true })
    } finally { test.host.unmount() }
  })

  it('keeps an admitted creation tracked after the dialog is dismissed', async () => {
    const test = setupDialog()
    try {
      await test.submit()
      await new DOMWrapper(document.body).get('.grm-dialog-footer .grm-btn').trigger('click')
      expect(test.visible.value).toBe(false)
      const prepare = test.groups.mediaGroupWriteExitOwner.prepareExit('dismissed-exit')
      const settled = vi.fn()
      void prepare.then(settled)
      await flushPromises()
      expect(settled).not.toHaveBeenCalled()
      test.resolve({ ok: true, data: { groupId: 'group-1' } })
      await expect(prepare).resolves.toEqual({ ok: true })
      await flushPromises()
      expect(test.created).toHaveBeenCalledTimes(1)
      expect(test.create).toHaveBeenCalledTimes(1)
    } finally { test.host.unmount() }
  })

  it('rejects dialog submission locally while its parent exit lease is active', async () => {
    const test = setupDialog()
    try {
      await test.groups.mediaGroupWriteExitOwner.prepareExit('already-exiting')
      await test.submit()
      await flushPromises()
      expect(test.create).not.toHaveBeenCalled()
      expect(new DOMWrapper(document.body).get('.grm-error').text()).toBe('EXIT_ATTEMPT_BUSY')
      expect(test.created).not.toHaveBeenCalled()
    } finally { test.host.unmount() }
  })
})
