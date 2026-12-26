import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'

const html = (name: string) => resolve('public/html', name)
const fixture = 'PRIVATE_CANARY_7429'
const ref = { libraryId: 'private-fixture', resourceType: 'singleImage', resourceId: fixture }
const require = createRequire(import.meta.url)
const { readPrivateCatalogCover } = require('../../electron/private/catalog-cover.js')

function setup(catalogAvailable: boolean, reply: (action: string) => object | Promise<object>) {
  const markup = readFileSync(html('private-library.html'), 'utf8')
  const body = markup.slice(markup.indexOf('<body>'), markup.indexOf('</body>') + 7)
  const page = new DOMParser().parseFromString(body, 'text/html')
  document.body.replaceChildren(...Array.from(page.body.children, el => document.importNode(el, true)))
  const catalogTools = vi.fn(({ action }) => reply(action))
  const bridge = { status: async () => ({ ok: true, catalogAvailable }), catalogTools }
  const renderer = Object.assign(new EventTarget(), { privateLibrary: bridge })
  const source = readFileSync(html('private-catalog.js'), 'utf8')
  runInNewContext(source, { window: renderer, document, HTMLInputElement, HTMLSelectElement })
  const view = (renderer as unknown as { privateCatalogView: { setUnlocked(value: boolean): void } }).privateCatalogView
  view.setUnlocked(true)
  return { view, catalogTools }
}

function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById('private-catalog-' + id) as T
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('S04 private catalog page', () => {
  it('loads fixed local scripts and permits only embedded images', () => {
    const page = readFileSync(html('private-library.html'), 'utf8')
    expect(page).toContain("img-src data:")
    expect(page).toContain('id="private-catalog-open"')
    expect(page).toContain('src="./private-catalog.js"')
    expect(page).toContain('id="lock"')
    expect(existsSync(html('private-catalog.css'))).toBe(true)
  })

  it('renders untrusted display data as text and disables browser-side persistence', () => {
    const script = readFileSync(html('private-catalog.js'), 'utf8')
    expect(script).toContain('window.privateLibrary.catalogTools')
    expect(script).not.toMatch(/innerHTML|insertAdjacentHTML|localStorage|sessionStorage|indexedDB/)
    expect(script).not.toMatch(/addEventListener\(['"]input/)
  })

  it('keeps the entry hidden when the current private session has no catalog permission', async () => {
    const { catalogTools } = setup(false, () => { throw new Error('unexpected catalog request') })
    await Promise.resolve()
    expect(element('open').hidden).toBe(true)
    expect(catalogTools).not.toHaveBeenCalled()
  })

  it('keeps result labels inert and only searches after a deliberate submit', async () => {
    const label = '<img src=https://invalid.example/' + fixture + '>'
    const { catalogTools } = setup(true, action => {
      if (action === 'session') return Promise.resolve({ ok: true, scope: 'private', sessionId: 'one', libraryId: ref.libraryId })
      if (action === 'query') return { ok: true, items: [{ ref, name: label, tags: [], authors: [] }], page: 1, pageSize: 12, total: 1 }
      return { ok: true, cover: 'https://invalid.example/' + fixture }
    })
    await Promise.resolve()
    expect(element('open').hidden).toBe(false)
    element('open').click()
    await vi.waitFor(() => expect(element('results').textContent).toContain(label))
    expect(element('results').querySelectorAll('img')).toHaveLength(1)
    expect(element('results').querySelector('img')?.getAttribute('src')).toBeNull()
    expect(catalogTools).toHaveBeenCalledWith({ action: 'session' })
    const form = element<HTMLFormElement>('search')
    const keyword = form.elements.namedItem('keyword') as HTMLInputElement
    const count = catalogTools.mock.calls.filter(([input]) => input.action === 'query').length
    keyword.value = fixture
    keyword.dispatchEvent(new Event('input', { bubbles: true }))
    expect(catalogTools.mock.calls.filter(([input]) => input.action === 'query')).toHaveLength(count)
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(catalogTools).toHaveBeenCalledWith(expect.objectContaining({
      action: 'query', libraryId: ref.libraryId, sessionId: 'one', filters: { keyword: fixture },
    }))
  })

  it('locates the exact continuation record and disables manual writing in incognito', async () => {
    const { catalogTools } = setup(true, action => {
      if (action === 'session') return Promise.resolve({ ok: true, scope: 'private', sessionId: 'three', libraryId: ref.libraryId })
      if (action === 'incognito') return { ok: true, enabled: true }
      if (action === 'query') return { ok: true, items: [], page: 1, pageSize: 12, total: 0 }
      if (action === 'continue') return { ok: true, items: [{ ref, name: fixture, position: 23, duration: 100 }] }
      return { ok: true, items: [] }
    })
    await Promise.resolve()
    element('open').click()
    await vi.waitFor(() => expect(element('incognito').getAttribute('aria-pressed')).toBe('true'))
    element('continue').click()
    await vi.waitFor(() => expect(element('discovery').textContent).toContain(fixture))
    const details = element('discovery').querySelector('details')
    expect(details?.querySelector('input')?.value).toBe('23')
    expect(details?.querySelector('button')?.disabled).toBe(true)
    expect(details?.textContent).toContain('无痕模式已开启')
    expect(catalogTools).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'recordProgress' }))
  })

  it('discards delayed results on lock and clears fields and thumbnails', async () => {
    let release = (_result: object) => {}
    const pendingCover = new Promise<object>(resolve => { release = resolve })
    const { view, catalogTools } = setup(true, action => {
      if (action === 'session') return Promise.resolve({ ok: true, scope: 'private', sessionId: 'two', libraryId: ref.libraryId })
      if (action === 'query') return { ok: true, items: [{ ref, name: fixture, tags: [], authors: [] }], page: 1, pageSize: 12, total: 1 }
      if (action === 'cover') return pendingCover
      return { ok: true, items: [] }
    })
    await Promise.resolve()
    element('open').click()
    await vi.waitFor(() => expect(catalogTools).toHaveBeenCalledWith(expect.objectContaining({ action: 'cover' })))
    const form = element<HTMLFormElement>('search')
    const keyword = form.elements.namedItem('keyword') as HTMLInputElement
    keyword.value = fixture
    view.setUnlocked(false)
    release({ ok: true, cover: 'data:image/jpeg;base64,QUJD' })
    await pendingCover
    expect(keyword.value).toBe('')
    expect(element('results').textContent).toBe('')
    expect(element('open').hidden).toBe(true)
    expect(document.getElementById('private-catalog')?.hidden).toBe(true)
  })
})

describe('S04 controlled cover admission', () => {
  function managedFixture(storageMode: 'reference' | 'managed', size: number) {
    const readBlock = vi.fn()
    let pendingTransfer = false
    const managed = {
      issueHandle: vi.fn(() => ({})),
      openHandle: vi.fn(() => ({ size, readBlock })),
    }
    const db = {
      prepare: vi.fn((sql: string) => ({
        get: (...args: unknown[]) => {
          if (sql.includes('private_library')) return { library_id: ref.libraryId }
          if (sql.includes('sqlite_schema')) {
            return args[0] === 'private_resources' || args[0] === 'private_transfer_journal' ? { present: 1 } : undefined
          }
          if (sql.includes('private_transfer_journal')) return pendingTransfer ? { present: 1 } : undefined
          expect(args).toEqual([ref.libraryId, ref.resourceId, ref.resourceType])
          expect(sql).toContain("classification IN ('general', 'adult')")
          return { storage_mode: storageMode, object_id: 'owned-object' }
        },
      })),
    }
    const store = { withDatabase: (callback: (connection: typeof db) => unknown) => callback(db) }
    return { store, managed, assertCurrent: vi.fn(), readBlock, startTransfer: () => { pendingTransfer = true } }
  }

  it('never opens an original reference or consults storage on a mismatched library', async () => {
    const fixture = managedFixture('reference', 1)
    const storeSpy = vi.spyOn(fixture.store, 'withDatabase')
    expect(await readPrivateCatalogCover({ ...fixture, ref, libraryId: 'other' })).toEqual({ ok: true, cover: null })
    expect(storeSpy).not.toHaveBeenCalled()
    expect(await readPrivateCatalogCover({ ...fixture, ref, libraryId: ref.libraryId })).toEqual({ ok: true, cover: null })
    expect(fixture.managed.issueHandle).not.toHaveBeenCalled()
  })

  it('will not read oversized stored images and clears a block returned after revocation', async () => {
    const oversized = managedFixture('managed', 1024 * 1024 + 1)
    expect(await readPrivateCatalogCover({ ...oversized, ref, libraryId: ref.libraryId })).toEqual({ ok: true, cover: null })
    expect(oversized.readBlock).not.toHaveBeenCalled()
    const fixture = managedFixture('managed', 4)
    const block = Buffer.from([1, 2, 3, 4])
    let active = true
    fixture.assertCurrent.mockImplementation(() => { if (!active) throw new Error('PRIVATE_LOCKED') })
    fixture.readBlock.mockImplementation(async () => {
      active = false
      return block
    })
    await expect(readPrivateCatalogCover({ ...fixture, ref, libraryId: ref.libraryId })).rejects.toThrow('PRIVATE_LOCKED')
    expect([...block]).toEqual([0, 0, 0, 0])
  })

  it('pauses cover access before storage and clears bytes when a transfer starts during reading', async () => {
    const before = managedFixture('managed', 4)
    before.startTransfer()
    expect(await readPrivateCatalogCover({ ...before, ref, libraryId: ref.libraryId }))
      .toEqual({ ok: false, code: 'TRANSFER_PAUSED' })
    expect(before.managed.issueHandle).not.toHaveBeenCalled()

    const during = managedFixture('managed', 4)
    const block = Buffer.from([1, 2, 3, 4])
    during.readBlock.mockImplementation(async () => {
      during.startTransfer()
      return block
    })
    expect(await readPrivateCatalogCover({ ...during, ref, libraryId: ref.libraryId }))
      .toEqual({ ok: false, code: 'TRANSFER_PAUSED' })
    expect([...block]).toEqual([0, 0, 0, 0])
  })
})
