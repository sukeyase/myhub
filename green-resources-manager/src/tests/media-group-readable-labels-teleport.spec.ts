import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import GroupCreateDialog from '../components/GroupCreateDialog.vue'
import ResourceLibraryGroupSection from '../components/resource-library/ResourceLibraryGroupSection.vue'
import i18n from '../locales'
import type { MediaGroupData } from '../types/MediaGroup'

const wrappers: VueWrapper[] = []
afterEach(() => { wrappers.splice(0).forEach(wrapper => wrapper.unmount()) })
const resource = (id: string, type: string, name: string) => ({ id: { value: id }, resourceType: { value: type }, name: { value: name } })
const candidates = [
  { resourceType: 'video', resourceId: 'same-id' },
  { resourceType: 'singleImage', resourceId: 'same-id' },
  { resourceType: 'singleImage', resourceId: 'missing-id' },
]
function dialog() {
  const createGroup = vi.fn().mockResolvedValue({ ok: true, data: { groupId: 'created' } })
  const wrapper = mount(GroupCreateDialog, {
    props: { visible: true, pageId: 'videos', ungrouped: candidates, createGroup,
      resources: [resource('same-id', 'movie', '  Film title  '), resource('same-id', 'single-image', 'Cover title'), resource('missing-id', 'audio', 'Wrong type')] },
    global: { plugins: [i18n] },
  })
  wrappers.push(wrapper)
  return { wrapper, createGroup, body: new DOMWrapper(document.body) }
}

describe('media group readable labels and real teleport', () => {
  it('hydrates labels by canonical type and ID while submitting original reference values', async () => {
    const { wrapper, body, createGroup } = dialog()
    const selects = body.findAll('select')
    expect(selects[0].findAll('option').map(option => option.text())).toEqual(['--', 'Film title'])
    expect(selects[1].findAll('option').map(option => option.text())).toEqual(['--', 'Cover title', i18n.global.t('home.contextGroupMemberUnavailable')])
    expect(body.findAll('.grm-gallery-list .grm-checkbox span').map(label => label.text())).toEqual(['Cover title', i18n.global.t('home.contextGroupMemberUnavailable')])
    expect(body.findAll('.grm-additional-list .grm-checkbox span').map(label => label.text())).toEqual(['Film title'])
    expect(body.text()).not.toContain('Wrong type')
    await selects[0].setValue('video::same-id')
    await selects[1].setValue('singleImage::same-id')
    expect(body.findAll('.grm-gallery-list .grm-checkbox')).toHaveLength(1)
    await body.find('.grm-gallery-list input[type="checkbox"]').setValue(true)
    await body.find('.grm-btn-primary').trigger('click')
    await flushPromises()
    expect(createGroup).toHaveBeenCalledWith('videos', [
      { resourceType: 'video', resourceId: 'same-id', role: 'main' },
      { resourceType: 'singleImage', resourceId: 'same-id', role: 'cover' },
      { resourceType: 'singleImage', resourceId: 'missing-id', role: 'gallery' },
    ])
    expect(wrapper.emitted('created')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('mounts in body and cleans up on hide and unmount, retaining close ownership', async () => {
    const { wrapper, body, createGroup } = dialog()
    expect(wrapper.find('.grm-dialog-overlay').exists()).toBe(false)
    expect(document.body.querySelector('.grm-dialog-overlay')?.parentElement).toBe(document.body)
    await body.find('.grm-dialog-close').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(createGroup).not.toHaveBeenCalled()
    await wrapper.setProps({ visible: false })
    expect(body.find('.grm-dialog-overlay').exists()).toBe(false)
    await wrapper.setProps({ visible: true })
    expect(body.find('.grm-dialog-overlay').exists()).toBe(true)
    wrapper.unmount()
    wrappers.splice(wrappers.indexOf(wrapper), 1)
    expect(body.find('.grm-dialog-overlay').exists()).toBe(false)
  })

  it('prefers trimmed display name, then the typed main resource name, then a neutral localized title', async () => {
    const group: MediaGroupData = {
      id: 'group', pageId: 'videos', canonicalGroupKey: 'internal-canonical-key', displayName: '  Display title  ',
      version: 1, hasMain: true, createdAt: '', updatedAt: '', members: [
        { id: 'member', groupId: 'group', resourceType: 'video', resourceId: 'same-id', role: 'main', sortOrder: 0, addedAt: '', updatedAt: '' },
      ],
    }
    const wrapper = mount(ResourceLibraryGroupSection, { props: { groups: [group], ungrouped: [], resources: [resource('same-id', 'audio', 'Wrong type'), resource('same-id', 'movie', '  Main title  ')] }, global: { plugins: [i18n] } })
    wrappers.push(wrapper)
    const title = () => wrapper.get('[data-testid="rlg-group-title"]').text()
    expect(title()).toBe('Display title')
    await wrapper.setProps({ groups: [{ ...group, displayName: '  ' }] })
    expect(title()).toBe('Main title')
    await wrapper.setProps({ resources: [resource('same-id', 'audio', 'Wrong type')] })
    expect(title()).toBe(i18n.global.t('common.mediaGroups.modeGroups'))
    expect(wrapper.html()).not.toContain('internal-canonical-key')
  })
})
