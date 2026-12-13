// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { describe, expect, it, vi } from 'vitest'
import ResourcesEditDialog from '../components/ResourcesEditDialog.vue'
import { SingleImage } from '../configs/resources/singleImage'
import { Video } from '../configs/resources/video'
import { VideoFolder } from '../configs/resources/videoFolder'
import type { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { buildResourceModelCandidate, type ResourceModelConstructor } from '../utils/resourceModelCandidate'

vi.mock('../composables/useAppearance', () => ({
  default: {
    getAppearance: () => ({ themeId: 'a' }),
    onAppearanceChanged: () => () => {},
  },
}))
vi.mock('../utils/SaveManager.ts', () => ({ default: {} }))

const originalPath = '/owned/fixture/media'
const originalChoice = { mode: 'internal' }

const models: Array<{ resourceClass: ResourceModelConstructor<BaseResources>; currentType: string; legacyType: string }> = [
  { resourceClass: SingleImage, currentType: 'single-image', legacyType: 'singleImage' },
  { resourceClass: Video, currentType: 'movie', legacyType: 'video' },
  { resourceClass: VideoFolder, currentType: 'animation', legacyType: 'videoFolder' },
]

describe.each(models)('$currentType edit identity', ({ resourceClass, currentType, legacyType }) => {
  const baseline = { id: 'owned-alpha', name: 'Original', resourceType: currentType, resourcePath: originalPath, openWith: originalChoice }

  it.each([
    { label: 'current type', changes: {} },
    { label: 'historical alias', changes: { resourceType: legacyType } },
    { label: 'duplicate path', changes: {}, duplicate: true },
    { label: 'missing path', changes: { resourcePath: undefined } },
    { label: 'changed path', changes: {}, replacement: '/owned/fixture/replacement' },
    { label: 'missing launch choice', changes: { openWith: undefined } },
    { label: 'null launch choice', changes: { openWith: null } },
    { label: 'empty launch choice', changes: { openWith: {} } },
    { label: 'empty optional launch fields', changes: { openWith: { mode: 'internal', programId: '' } } },
  ])('submits a rename with $label', async ({ changes, duplicate, replacement }) => {
    const model = resourceClass.fromJSON({ ...baseline, ...changes })
    const neighbor = duplicate ? resourceClass.fromJSON({ ...baseline, id: 'owned-beta' }) : null
    const before = model.getSaveData()
    const neighborBefore = neighbor?.getSaveData()
    const wrapper = mount(ResourcesEditDialog, {
      props: {
        visible: true,
        mode: 'edit',
        resourceClass,
        resourceData: model,
        isElectronEnvironment: false,
        customConfirmHandler: candidate => {
          candidate.name = 'Renamed'
          if (replacement) candidate.resourcePath = replacement
          // Confirmation must use the resource captured when opening the form.
          candidate.id = 'owned-beta'
          candidate.resourceType = 'other'
        },
      },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'en', messages: { en: {} }, missingWarn: false, fallbackWarn: false })],
        stubs: { AppIcon: true, TagSelectionPanel: true },
      },
    })
    try {
      await wrapper.vm.handleConfirm()
      const payload = wrapper.emitted('confirm')?.[0]?.[0]
      expect(payload).toMatchObject({ id: before.id, resourceType: before.resourceType, name: 'Renamed' })
      const saved = buildResourceModelCandidate(model, payload).getSaveData()
      expect(saved).toMatchObject({ id: before.id, resourceType: before.resourceType, name: 'Renamed' })
      if (replacement) expect(saved.resourcePath).toBe(replacement)
      if (before.openWith != null) expect(saved.openWith).toEqual(before.openWith)
      expect(model.getSaveData()).toEqual(before)
      expect(neighbor?.getSaveData()).toEqual(neighborBefore)
    } finally {
      wrapper.unmount()
    }
  })

  it('rejects caller attempts to replace the ID or raw type', () => {
    const model = resourceClass.fromJSON(baseline)
    for (const updates of [{ id: 'owned-beta' }, { resourceType: 'other' }, { resourceType: legacyType }]) {
      expect(() => buildResourceModelCandidate(model, updates)).toThrow('RESOURCE_IDENTITY_CHANGE_NOT_ALLOWED')
    }
  })
})
