import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { h, toRaw } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import BaseView from '../components/BaseView.vue'
import DossierStudioHost from '../components/dossier/DossierStudioHost.vue'
import { dossierEntity, dossierStudioRequest, getDossierMenuFocus, openDossierEntity, openDossierStudio, studioMenuAction } from '../components/dossier/dossierStudio'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import { useResourceLibraryActions, type ResourceContextMenuPayload } from '../composables/useResourceLibraryActions'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import i18n from '../locales'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'

afterEach(() => {
  dossierStudioRequest.value = null
  vi.unstubAllGlobals()
})

function makeResource(type: keyof typeof PRODUCTION_RESOURCE_CLASS_MAP, id: string) {
  const { resourceClass, resourceTypeValue } = PRODUCTION_RESOURCE_CLASS_MAP[type]!
  return resourceClass.fromJSON({ id, name: id, resourceType: resourceTypeValue }) as BaseResources
}

it.each([
  ['SingleImage', 'singleImage'], ['Website', 'website'], ['Image', 'manga'],
  ['Software', 'software'], ['Game', 'games'], ['Video', 'video'],
  ['Anime', 'videoFolder'], ['Novel', 'novel'], ['Audio', 'audio'], ['Other', 'other'],
] as const)('dispatches the %s card dossier action to the same studio as detail', async (type, resourceType) => {
  vi.stubGlobal('electronAPI', { dossiers: {
    draftFromResources: vi.fn().mockResolvedValue({ success: true, draft: { input: { kind: 'character', title: 'Card' }, candidates: [] } }),
    list: vi.fn().mockResolvedValue({ success: true, items: [], total: 0 }),
  } })
  const resource = makeResource(type, 'card')
  const open = () => openDossierEntity(resource.resourceType.value, resource.id.value)
  open()
  const expected = { entities: [{ entityKind: 'resource', resourceType, resourceId: 'card' }] }
  expect(dossierStudioRequest.value).toEqual(expected)
  dossierStudioRequest.value = null

  const handleContextMenuClick = vi.fn(({ item, selectedItem }: ResourceContextMenuPayload) => {
    if (!(selectedItem instanceof BaseResources)) return
    const entity = dossierEntity(selectedItem.resourceType.value, selectedItem.id.value)
    if (entity && item) openDossierStudio({ entities: [entity], returnFocus: getDossierMenuFocus(item) })
  })
  const actions = useResourceLibraryActions({
    handleContextMenuClick,
    isResourceCurrent: item => toRaw(item) === resource,
    handleResourceAction: vi.fn(), handleContextMenu: vi.fn(),
    handleFolderCardContextMenu: vi.fn(), handleFolderClick: vi.fn(),
    handleFolderTreeOpenWindow: vi.fn(), showAddDialogHandler: vi.fn(), openAddFolderDialog: vi.fn(),
  })
  const view = mount(BaseView, {
    attachTo: document.body,
    props: { hasVisibleContent: true, onContextMenuClick: actions.onContextMenuClick },
    slots: {
      default: () => h('section', { class: 'generic-resource-workspace' }, [
        h('article', { tabindex: 0, 'data-quicklook-selectable': 'true', 'data-quicklook-key': resourceType, onContextmenu: showMenu }, [
          h('button', { 'aria-haspopup': 'menu', onClick: showMenu }, 'More'),
        ]),
      ]),
    },
    global: {
      plugins: [i18n],
      components: { 'fun-context-menu': FunContextMenu },
      stubs: { GameToolbar: true, 'fun-empty-state': true, 'fun-pagination': true },
    },
  })
  let captured = resource
  function showMenu(event: MouseEvent) {
    event.stopPropagation()
    view.vm.showContextMenuHandler(event, captured, [studioMenuAction(event)])
  }
  const expectedMenuRequest = { ...expected, returnFocus: expect.any(Function) }
  let unmountHost: (() => void) | undefined
  try {
    const trigger = view.get('button[aria-haspopup="menu"]')
    await trigger.trigger('click', { detail: 0 })
    const entry = document.querySelector<HTMLButtonElement>('.fun-context-menu [role="menuitem"]')!
    expect(document.activeElement).toBe(entry)
    entry.click()
    await flushPromises()
    expect(dossierStudioRequest.value).toEqual(expectedMenuRequest)
    expect(document.activeElement).toBe(trigger.element)
    expect(handleContextMenuClick).toHaveBeenCalledTimes(1)
    expect(toRaw(handleContextMenuClick.mock.calls[0][0].selectedItem)).toBe(resource)

    dossierStudioRequest.value = null
    captured = makeResource(type, 'card')
    await trigger.trigger('click')
    document.querySelector<HTMLButtonElement>('.fun-context-menu [role="menuitem"]')!.click()
    await flushPromises()
    expect(dossierStudioRequest.value).toBeNull()
    expect(handleContextMenuClick).toHaveBeenCalledTimes(1)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<main />' } }],
    })
    await router.push('/')
    const host = mount(DossierStudioHost, {
      attachTo: document.body,
      global: { plugins: [router, i18n], stubs: { teleport: true } },
    })
    unmountHost = () => host.unmount()
    captured = resource
    const card = view.get('article')
    for (const method of ['button', 'Escape']) {
      await card.trigger('contextmenu', { button: 2 })
      const pointerEntry = document.querySelector<HTMLButtonElement>('.fun-context-menu .fun-context-item')!
      pointerEntry.focus()
      pointerEntry.click()
      await flushPromises()
      expect(dossierStudioRequest.value).toEqual(expectedMenuRequest)
      if (method === 'Escape') await host.get('.dossier-studio-layer').trigger('keydown', { key: 'Escape' })
      else await host.get('.fun-modal__footer button:first-child').trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(card.element)
    }
  } finally {
    unmountHost?.()
    view.unmount()
  }
})

it('dispatches a batch dossier action through the same resource guard', async () => {
  const card = makeResource('Game', 'batch-anchor')
  const handleContextMenuClick = vi.fn()
  let current = true
  const actions = useResourceLibraryActions({
    handleContextMenuClick,
    isResourceCurrent: () => current,
    handleResourceAction: vi.fn(), handleContextMenu: vi.fn(),
    handleFolderCardContextMenu: vi.fn(), handleFolderClick: vi.fn(),
    handleFolderTreeOpenWindow: vi.fn(), showAddDialogHandler: vi.fn(), openAddFolderDialog: vi.fn(),
  })
  const payload = { item: { ...studioMenuAction(), key: 'batchDossier' }, selectedItem: card }

  await actions.onContextMenuClick(payload)
  current = false
  await actions.onContextMenuClick(payload)
  expect(handleContextMenuClick).toHaveBeenCalledExactlyOnceWith(payload)
})