// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { applyLibrarySession, authorizeNewResourceSource, captureLibrarySession } from '../services/librarySession'
import { toggleFavorite } from '../services/favoriteService'
import { useCoverOverride } from '../composables/useCoverOverride'

test('equal resource IDs in separate libraries have independent favorite intents and replies', async () => {
  applyLibrarySession({ libraryId: 'A', generation: 1 })
  let finishA!: (result: { ok: true }) => void
  const favoriteSet = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finishA = resolve }))
    .mockResolvedValueOnce({ ok: true })
  vi.stubGlobal('electronAPI', { favoriteSet })
  try {
    const a = { id: 'same', resourceType: 'Video', isFavorite: false }
    const c = { id: 'same', resourceType: 'Video', isFavorite: false }
    const old = toggleFavorite(a)
    const discarded = expect(old).rejects.toMatchObject({ code: 'LIBRARY_SESSION_EXPIRED' })
    await vi.waitFor(() => expect(favoriteSet).toHaveBeenCalledTimes(1))
    applyLibrarySession({ libraryId: 'C', generation: 1 })
    expect(await toggleFavorite(c)).toEqual({ isFavorite: true })
    finishA({ ok: true })
    await discarded
    expect(a.isFavorite).toBe(false)
    expect(c.isFavorite).toBe(true)
  } finally {
    vi.unstubAllGlobals()
  }
})

test('a source admission from the preceding generation cannot start add-side cover generation', async () => {
  applyLibrarySession({ libraryId: 'A', generation: 10 })
  const previous = captureLibrarySession()
  let complete!: (result: { ok: true }) => void
  const authorize = vi.fn(() => new Promise(resolve => { complete = resolve }))
  vi.stubGlobal('electronAPI', { authorizeNewResourceSource: authorize })
  try {
    const admission = authorizeNewResourceSource({ resourceType: 'Website', resourcePath: 'https://example.test' })
    applyLibrarySession({ libraryId: 'A', generation: 11 })
    complete({ ok: true })
    expect(previous()).toBe(false)
    expect(await admission).toBe(false)

    const source = readFileSync(resolve('src/components/MyhubResourceViewSetup.ts'), 'utf8')
    const add = source.slice(source.indexOf('onAdd: async (data: any)'), source.indexOf('onEdit:', source.indexOf('onAdd: async (data: any)')))
    expect(add).toMatch(/await authorizeNewResourceSource[\s\S]+if \(!sourceAllowed\) throw[\s\S]+await coverManager\.processCoverForResource/)
  } finally {
    vi.unstubAllGlobals()
  }
})

test('a pending manual cover for an equal resource ID cannot replace the current library cover', async () => {
  const target = { targetKind: 'resource' as const, targetType: 'video', targetId: 'same' }
  let completeOld!: (result: { ok: true; entries: { coverUrl: string }[] }) => void
  const read = vi.fn()
    .mockImplementationOnce(() => new Promise(resolve => { completeOld = resolve }))
    .mockResolvedValueOnce({ ok: true, entries: [{ coverUrl: 'about:current' }] })
  vi.stubGlobal('electronAPI', { coverStudioGetOverridesBatch: read })
  applyLibrarySession({ libraryId: 'cover-A', generation: 1 })
  const view = mount(defineComponent({
    setup() {
      const cover = useCoverOverride(target)
      return () => h('div', cover.value?.coverUrl ?? 'empty')
    },
  }))
  try {
    await flushPromises()
    applyLibrarySession({ libraryId: 'cover-C', generation: 1 })
    await flushPromises()
    expect(view.text()).toBe('about:current')
    completeOld({ ok: true, entries: [{ coverUrl: 'about:previous' }] })
    await flushPromises()
    expect(view.text()).toBe('about:current')
    expect(read).toHaveBeenCalledTimes(2)
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
