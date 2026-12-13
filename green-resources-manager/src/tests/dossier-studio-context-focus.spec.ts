import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, expect, it, vi } from 'vitest'
import DossierStudioHost from '../components/dossier/DossierStudioHost.vue'
import * as studio from '../components/dossier/dossierStudio'
import i18n from '../locales'

afterEach(() => vi.unstubAllGlobals())

async function openFromContextMenu(useMoreButton = false) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<main />' } },
      { path: '/elsewhere', component: { template: '<main />' } },
      { path: '/dossiers/:dossierId', name: 'dossier-detail', component: { template: '<main />' } },
    ],
  })
  await router.push('/')
  const draftFromResources = vi.fn().mockResolvedValue({
    success: true,
    draft: { input: { kind: 'character', title: 'Fixture' }, candidates: [] },
  })
  vi.stubGlobal('electronAPI', {
    dossiers: {
      draftFromResources,
      list: vi.fn().mockResolvedValue({ success: true, items: [], total: 0 }),
      create: vi.fn().mockResolvedValue({ success: true, item: { id: 'saved' } }),
    },
  })
  const container = document.body.appendChild(document.createElement('div'))
  container.innerHTML = `
    <section class="generic-resource-workspace">
      <h1>Library</h1>
      <article tabindex="0" data-quicklook-selectable="true" data-quicklook-key="novel:fixture"><span>Fixture</span><button aria-haspopup="menu">More</button></article>
      <article tabindex="0" data-quicklook-selectable="true" data-quicklook-key="novel:other">Other</article>
    </section>
    <section class="generic-resource-workspace">
      <article tabindex="0" data-quicklook-selectable="true" data-quicklook-key="novel:fixture">Other workspace</article>
    </section>
    <button class="fun-context-item">Dossier</button>
  `
  const workspace = container.querySelector<HTMLElement>('section')!
  const card = workspace.querySelector<HTMLElement>('article')!
  const transient = container.querySelector<HTMLButtonElement>('.fun-context-item')!
  const host = mount(DossierStudioHost, { attachTo: container, global: { plugins: [router, i18n], stubs: { teleport: true } } })

  const more = card.querySelector<HTMLButtonElement>('button')!
  const openEvent = useMoreButton ? 'click' : 'contextmenu'
  const origin = useMoreButton ? more : card
  origin.addEventListener(openEvent, event => {
    const menuItem = studio.studioMenuAction(event)
    transient.onclick = () => {
      const entities = [studio.dossierEntity('novel', 'fixture')!]
      const returnFocus = studio.getDossierMenuFocus(menuItem)
      studio.openDossierStudio({ entities, returnFocus })
    }
  })
  if (useMoreButton) more.click()
  else card.firstElementChild!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 }))
  transient.focus()
  transient.click()
  transient.remove()
  await flushPromises()
  return {
    host, router, workspace, card, more, draftFromResources,
    dispose() { host.unmount(); container.remove() },
  }
}

it.each(['Escape', 'Cancel'])('returns focus to the exact right-click origin after %s', async closeMethod => {
  const f = await openFromContextMenu()
  try {
    if (closeMethod === 'Escape') await f.host.get('.dossier-studio-layer').trigger('keydown', { key: 'Escape' })
    else await f.host.get('.fun-modal__footer button:first-child').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(f.card)
    expect(f.draftFromResources).toHaveBeenCalledWith([{ entityKind: 'resource', resourceType: 'novel', resourceId: 'fixture' }])
  } finally {
    f.dispose()
  }
})

it('uses a replacement with the same key inside the original workspace', async () => {
  const f = await openFromContextMenu()
  try {
    const replacement = f.card.cloneNode(true) as HTMLElement
    f.card.replaceWith(replacement)
    await f.host.get('.dossier-studio-layer').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(document.activeElement).toBe(replacement)
  } finally {
    f.dispose()
  }
})

it('uses the original workspace heading when the resource disappears', async () => {
  const f = await openFromContextMenu()
  try {
    f.card.remove()
    await f.host.get('.dossier-studio-layer').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(document.activeElement).toBe(f.workspace.querySelector('h1'))
  } finally {
    f.dispose()
  }
})

it('does not return focus to a workspace after route navigation', async () => {
  const f = await openFromContextMenu()
  try {
    await f.router.push('/elsewhere')
    await f.host.get('.dossier-studio-layer').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(document.activeElement).not.toBe(f.card)
    expect(document.activeElement).not.toBe(f.workspace.querySelector('h1'))
  } finally {
    f.dispose()
  }
})


it('returns to the exact More button when the context menu was anchored there', async () => {
  const f = await openFromContextMenu(true)
  try {
    await f.host.get('.dossier-studio-layer').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(document.activeElement).toBe(f.more)
  } finally {
    f.dispose()
  }
})

it('leaves focus available to a new modal and to successful dossier navigation', async () => {
  const f = await openFromContextMenu()
  const newDialog = document.body.appendChild(document.createElement('dialog'))
  newDialog.open = true
  try {
    await f.host.get('.dossier-studio-layer').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(document.activeElement).toBe(document.body)
  } finally {
    newDialog.remove()
    f.dispose()
  }

  const saved = await openFromContextMenu()
  try {
    await saved.host.get('.dossier-studio__submit').trigger('click')
    await flushPromises()
    expect(saved.router.currentRoute.value.fullPath).toBe('/dossiers/saved')
    expect(document.activeElement).not.toBe(saved.card)
  } finally {
    saved.dispose()
  }
})
