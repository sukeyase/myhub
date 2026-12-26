import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import CatalogWorkspace from '../components/catalog/CatalogWorkspace.vue'
import { applyLibrarySession } from '../services/librarySession'

const libraryId = 'catalog-fixture'
const ref = { libraryId, resourceType: 'novel', resourceId: 'fixture' }
const fixture = { ref, name: 'PRIVATE_CANARY_7429', tags: ['fixture'], authors: [], favorite: false, lockedFields: [], availability: 'unchecked' }
const session = { action: 'session' }
const wrap = (action: string, fields = {}) => ({ action, libraryId, sessionId: 'session-fixture', ...fields })

function bridge() {
  return vi.fn(async (request: { action: string }): Promise<object> => {
    if (request.action === 'session') return { ok: true, scope: 'public', libraryId, sessionId: 'session-fixture' }
    if (request.action === 'query') return { ok: true, items: [fixture], page: 1, pageSize: 24, total: 1 }
    return { ok: true, items: [], monitors: [] }
  })
}
function workspace() {
  return mount(CatalogWorkspace, { props: { open: false }, attachTo: document.body, global: { stubs: { teleport: true } } })
}
let generation = 0
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.removeItem('butter-manager-settings')
  document.body.replaceChildren()
})

it('waits for entry, submits draft filters explicitly and reuses the monitor session on reopen', async () => {
  applyLibrarySession({ libraryId, generation: ++generation })
  const call = bridge()
  vi.stubGlobal('electronAPI', { catalogTools: call })
  const view = workspace()
  try {
    expect(call).not.toHaveBeenCalled()
    await view.setProps({ open: true })
    await flushPromises()
    expect(call.mock.calls[0][0]).toEqual(session)
    const initial = call.mock.calls.length
    await view.get('[data-testid=catalog-keyword]').setValue('fixture')
    expect(call).toHaveBeenCalledTimes(initial)
    await view.get('[data-testid=catalog-filters]').trigger('submit')
    await flushPromises()
    expect(call).toHaveBeenCalledWith(wrap('query', { filters: { keyword: 'fixture' }, page: 1, pageSize: 24, progressive: true }))
    await view.setProps({ open: false })
    const closed = call.mock.calls.length
    await view.setProps({ open: true })
    await flushPromises()
    expect(call.mock.calls[closed][0]).toEqual(wrap('status'))
    expect(call.mock.calls.filter(([req]) => req.action === 'session')).toHaveLength(1)
  } finally { view.unmount() }
})

it('clears old data at disguise and ignores late results', async () => {
  applyLibrarySession({ libraryId, generation: ++generation })
  const call = bridge()
  let deliver!: (value: object) => void
  call.mockImplementationOnce(async () => ({ ok: true, scope: 'public', libraryId, sessionId: 'session-fixture' }))
  call.mockImplementationOnce(() => new Promise(resolve => { deliver = resolve }))
  vi.stubGlobal('electronAPI', { catalogTools: call })
  const view = workspace()
  try {
    await view.setProps({ open: true })
    await flushPromises()
    localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
    window.dispatchEvent(new Event('disguise-mode-changed'))
    deliver({ ok: true, items: [fixture], total: 1, page: 1, pageSize: 24 })
    await flushPromises()
    expect(view.text()).not.toContain(fixture.name)
    expect(view.emitted('update:open')).toContainEqual([false])
  } finally { view.unmount() }
})

it('treats a replacement library as a distinct scope and reopens an explicitly ended session', async () => {
  applyLibrarySession({ libraryId, generation: ++generation })
  const base = bridge()
  let ended = false
  const call = vi.fn(async (input: { action: string }) => {
    if (input.action === 'status' && ended) return { ok: false, code: 'CATALOG_SESSION_ENDED' }
    return base(input)
  })
  vi.stubGlobal('electronAPI', { catalogTools: call })
  const view = workspace()
  try {
    await view.setProps({ open: true })
    await flushPromises()
    expect(view.text()).toContain(fixture.name)
    await view.setProps({ open: false })
    ended = true
    const before = call.mock.calls.length
    await view.setProps({ open: true })
    await flushPromises()
    expect(call.mock.calls.slice(before, before + 2).map(([input]) => input)).toEqual([wrap('status'), session])
    applyLibrarySession({ libraryId: 'catalog-replacement', generation: ++generation })
    await flushPromises()
    expect(view.text()).not.toContain(fixture.name)
    expect(view.emitted('update:open')).toContainEqual([false])
  } finally { view.unmount() }
})

it('requires same-size candidates before content confirmation and uses the regular favorite bridge', async () => {
  applyLibrarySession({ libraryId, generation: ++generation })
  const base = bridge()
  const target = { ...ref, resourceId: 'other-fixture' }
  const call = vi.fn(async (input: { action: string; confirmContent?: boolean }) => {
    if (input.action === 'query') return { ok: true, items: [fixture, { ...fixture, ref: target, name: 'Second fixture' }], page: 1, pageSize: 24, total: 2 }
    if (input.action === 'duplicates') {
      return { ok: true, status: 'complete', groups: [{ status: input.confirmContent ? 'matching-content' : 'candidate', items: [ref, target] }], skipped: 0 }
    }
    return base(input)
  })
  const favoriteSet = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('electronAPI', { catalogTools: call, favoriteSet })
  const view = workspace()
  try {
    await view.setProps({ open: true })
    await flushPromises()
    for (const checkbox of view.findAll('[data-testid=catalog-select-item]')) await checkbox.setValue(true)
    expect(view.find('[data-testid=catalog-confirm-duplicates]').exists()).toBe(false)
    await view.get('[data-testid=catalog-duplicates]').trigger('click')
    await flushPromises()
    expect(call).toHaveBeenCalledWith(wrap('duplicates', { refs: [ref, target] }))
    expect(view.text()).toContain('同尺寸候选')
    await view.get('[data-testid=catalog-confirm-duplicates]').trigger('click')
    await flushPromises()
    expect(call).toHaveBeenCalledWith(wrap('duplicates', { refs: [ref, target], confirmContent: true }))
    await view.get('[data-testid=catalog-favorite]').trigger('click')
    await flushPromises()
    expect(favoriteSet).toHaveBeenCalledWith({ resourceType: 'novel', resourceId: 'fixture', isFavorite: true })
    expect(call.mock.calls.some(([input]) => input.action === 'favorite')).toBe(false)
  } finally { view.unmount() }
})

it('passes only selected references and tags, refreshes the current page owner after commit and hides raw failures', async () => {
  applyLibrarySession({ libraryId, generation: ++generation })
  const base = bridge()
  let first = true
  const call = vi.fn(async (input: { action: string }) => {
    if (input.action === 'batchTags') {
      if (first) {
        first = false
        throw new Error('secret raw error PRIVATE_CANARY_7429_FAILURE')
      }
      return { ok: true, changed: 1 }
    }
    return base(input)
  })
  const afterTagsCommit = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('electronAPI', { catalogTools: call })
  const view = workspace()
  try {
    await view.setProps({ open: true, afterTagsCommit })
    await flushPromises()
    await view.get('[data-testid=catalog-select-item]').setValue(true)
    await view.get('input[placeholder="以逗号分隔"]').setValue('新标签')
    await view.get('[data-testid=catalog-batch-tags]').trigger('click')
    await flushPromises()
    expect(view.get('[role=alert]').text()).toContain('重试')
    expect(view.text()).not.toContain('PRIVATE_CANARY_7429_FAILURE')
    expect(afterTagsCommit).not.toHaveBeenCalled()
    await view.get('[data-testid=catalog-batch-tags]').trigger('click')
    await flushPromises()
    expect(call).toHaveBeenCalledWith(wrap('batchTags', { refs: [ref], addTags: ['新标签'], removeTags: [] }))
    expect(afterTagsCommit).toHaveBeenCalledExactlyOnceWith([ref])
  } finally { view.unmount() }
})

it('unlinks an incoming relation with the original backend endpoint order', async () => {
  applyLibrarySession({ libraryId, generation: ++generation })
  const base = bridge()
  const incoming = { ...ref, resourceId: 'incoming' }
  const call = vi.fn(async (input: { action: string }) => input.action === 'relations'
    ? { ok: true, items: [{ ref: incoming, name: 'Fixture chapter', direction: 'incoming', kind: 'episode' }] }
    : base(input))
  vi.stubGlobal('electronAPI', { catalogTools: call })
  const view = workspace()
  try {
    await view.setProps({ open: true })
    await flushPromises()
    await view.get('[data-testid=catalog-select-item]').setValue(true)
    await view.findAll('button').find(button => button.text() === '读取关系')?.trigger('click')
    await flushPromises()
    expect(view.text()).toContain('指向首项')
    await view.findAll('button').find(button => button.text() === '移除关系')?.trigger('click')
    await flushPromises()
    expect(call).toHaveBeenCalledWith(wrap('unlink', { ref: incoming, target: ref, kind: 'episode' }))
  } finally { view.unmount() }
})
