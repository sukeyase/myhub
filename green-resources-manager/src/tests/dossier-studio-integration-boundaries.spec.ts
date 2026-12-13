import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import DossierStudioHost from '../components/dossier/DossierStudioHost.vue'
import { dossierEntity, dossierStudioRequest, openDossierStudio } from '../components/dossier/dossierStudio'
import type { WorkspaceStartRouteNavigationClient } from '../composables/useWorkspaceStartNavigation'
import type { Dossier } from '../types/dossiers'
import i18n from '../locales'
import { navigateToEditorialFacet } from '../utils/facetRoute'

const emptyPage = { template: '<main />' }
const settingsKey = 'butter-manager-settings'

async function fixture() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: emptyPage },
      { path: '/category', name: 'category-center', component: emptyPage },
      { path: '/dossiers/:dossierId', name: 'dossier-detail', component: emptyPage },
    ],
  })
  await router.push('/')
  return router
}

afterEach(() => {
  localStorage.removeItem(settingsKey)
  vi.unstubAllGlobals()
})

describe('Studio navigation and disguise boundaries', () => {
  it('keeps one studio open and returns focus on Escape', async () => {
    const router = await fixture()
    vi.stubGlobal('electronAPI', {
      dossiers: { list: vi.fn().mockResolvedValue({ success: true, items: [], total: 0 }) },
    })
    const trigger = document.body.appendChild(document.createElement('button'))
    trigger.focus()
    const host = mount(DossierStudioHost, {
      attachTo: document.body,
      global: { plugins: [router, i18n], stubs: { teleport: true } },
    })
    try {
      const request = { entities: [dossierEntity('game', 'first')!] }
      expect(openDossierStudio(request)).toBe(true)
      expect(openDossierStudio({ entities: [dossierEntity('game', 'second')!] })).toBe(false)
      await flushPromises()
      expect(dossierStudioRequest.value).toBe(request)
      expect(host.findAll('[role="dialog"]')).toHaveLength(1)
      await host.get('.dossier-studio-layer').trigger('keydown', { key: 'Escape' })
      await flushPromises()
      expect(host.find('[role="dialog"]').exists()).toBe(false)
      expect(document.activeElement).toBe(trigger)
    } finally {
      host.unmount()
      trigger.remove()
    }
  })


  it('uses the opening navigation closure and discards a save completing after cross-window disguise', async () => {
    const router = await fixture()
    const navigate = vi.fn().mockResolvedValue(undefined)
    const captureNavigation = vi.fn(() => navigate)
    let finishSave!: (value: object) => void
    const create = vi.fn()
      .mockResolvedValueOnce({ success: true, item: { id: 'saved' } })
      .mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve }))
    vi.stubGlobal('electronAPI', { dossiers: {
      create,
      list: vi.fn().mockResolvedValue({ success: true, items: [], total: 0 }),
    } })
    const host = mount(DossierStudioHost, {
      props: { captureNavigation },
      global: { plugins: [router, i18n], stubs: { teleport: true } },
    })
    try {
      expect(openDossierStudio()).toBe(true)
      expect(captureNavigation).toHaveBeenCalledTimes(1)
      await flushPromises()
      await host.get('form input[required]').setValue('First')
      await host.get('form').trigger('submit')
      await flushPromises()
      expect(navigate).toHaveBeenCalledWith('saved')
      expect(router.currentRoute.value.fullPath).toBe('/')

      expect(openDossierStudio()).toBe(true)
      await flushPromises()
      await host.get('form input[required]').setValue('Private')
      await host.get('form').trigger('submit')
      localStorage.setItem(settingsKey, JSON.stringify({ disguiseMode: true }))
      window.dispatchEvent(new StorageEvent('storage', { key: settingsKey }))
      await flushPromises()
      expect(host.find('form').exists()).toBe(false)
      localStorage.removeItem(settingsKey)
      window.dispatchEvent(new StorageEvent('storage', { key: settingsKey }))
      finishSave({ success: true, item: { id: 'private' } })
      await flushPromises()
      expect(navigate).toHaveBeenCalledTimes(1)
      expect(host.find('form').exists()).toBe(false)
    } finally { host.unmount() }
  })

  it('offers distinct templates and makes existing gallery covers selectable on edit', async () => {
    const router = await fixture()
    const attached = {
      entityKind: 'resource', resourceType: 'manga', resourceId: 'attached',
      name: 'Attached cover', coverPath: 'file:///C:/isolated-studio-fixture/attached.jpg',
    }
    const resources = vi.fn().mockResolvedValue({ success: true, items: [attached], total: 1 })
    const update = vi.fn().mockResolvedValue({ success: true, item: { id: 'existing' } })
    vi.stubGlobal('electronAPI', { dossiers: {
      resources, update, list: vi.fn().mockResolvedValue({ success: true, items: [], total: 0 }),
    } })
    const host = mount(DossierStudioHost, {
      props: { captureNavigation: () => async () => {} },
      global: { plugins: [router, i18n], stubs: { teleport: true } },
    })
    const draftLabels = () => host.findAll<HTMLInputElement>('.dossier-studio__attribute input:first-child')
      .map(input => input.element.value)
    try {
      expect(openDossierStudio()).toBe(true)
      await flushPromises()
      const character = draftLabels()
      await host.get('form select').setValue('creator')
      const creator = draftLabels()
      await host.get('form select').setValue('work')
      const work = draftLabels()
      expect([character.length, creator.length, work.length]).toEqual([2, 2, 3])
      expect(character).not.toEqual(creator)
      await host.get('.dossier-studio-layer').trigger('keydown', { key: 'Escape' })

      const dossier = {
        id: 'existing', title: 'Existing', kind: 'character', subtitle: '',
        aliases: [], tags: [], rules: [], attributes: [],
      } as unknown as Dossier
      expect(openDossierStudio({ dossier })).toBe(true)
      await flushPromises()
      expect(resources).toHaveBeenCalledWith('existing', { limit: 40 })
      const choices = host.findAll('.dossier-studio__options button')
      expect(choices.map(choice => choice.text())).toEqual(['Attached cover', 'Attached cover'])
      for (const choice of choices) {
        const thumbnail = choice.get('img.dossier-studio__thumbnail')
        expect(thumbnail.attributes('src')).toBe(attached.coverPath)
        expect(thumbnail.attributes('loading')).toBe('lazy')
      }
      await choices[1].get('img').trigger('error')
      expect(choices[1].find('img').exists()).toBe(false)
      expect(choices[1].text()).toBe('Attached cover')
      await choices[0].trigger('click')
      await host.get('form').trigger('submit')
      await flushPromises()
      expect(update).toHaveBeenCalledWith('existing', expect.objectContaining({
        avatarSource: { resourceType: 'manga', resourceId: 'attached', cropPosition: '50% 50%' },
      }))
    } finally { host.unmount() }
  })

  it('uses the captured workspace owner for J2 fallback and drops results after a same-route tab switch', async () => {
    const router = await fixture()
    vi.stubGlobal('electronAPI', {
      facetsListSummary: vi.fn(),
      facetsQueryResources: vi.fn(),
      dossiers: { findByFacet: vi.fn().mockResolvedValue({ success: true, item: null }) },
    })
    const capture = { tabId: 'first', epoch: 0, fullPath: '/', stateIdentity: {} }
    const navigation: WorkspaceStartRouteNavigationClient = {
      capture: vi.fn(() => capture),
      isCurrent: vi.fn().mockReturnValueOnce(false).mockReturnValue(true),
      navigate: vi.fn(),
      push: vi.fn(),
      replace: vi.fn(),
    }
    const selection = { field: 'author', name: 'Alice' } as const
    expect(navigateToEditorialFacet(router, selection, navigation)).toBe(true)
    await flushPromises()
    expect(navigation.push).not.toHaveBeenCalled()
    expect(navigateToEditorialFacet(router, selection, navigation)).toBe(true)
    await flushPromises()
    expect(navigation.push).toHaveBeenCalledWith(
      { name: 'category-center', query: { dimension: 'creator', canonical: 'alice' } }, capture,
    )
    expect(dossierEntity('websites', 'legacy')).toEqual({ entityKind: 'resource', resourceType: 'website', resourceId: 'legacy' })
  })
})
