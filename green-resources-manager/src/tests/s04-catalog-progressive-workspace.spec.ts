import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import CatalogWorkspace from '../components/catalog/CatalogWorkspace.vue'
import { applyLibrarySession } from '../services/librarySession'

const libraryId = 'progressive-fixture'
const session = { sessionId: 'progressive-session', libraryId }
const item = {
  ref: { libraryId, resourceType: 'novel', resourceId: 'fixture' },
  name: 'PRIVATE_CANARY_7429', tags: ['fixture'], authors: [], favorite: false,
  lockedFields: [], availability: 'unchecked',
}
const partial = { ok: true, partial: true, items: [item], page: 1, pageSize: 24, continuationId: 'continuation' }
const exact = { ok: true, items: [item], page: 1, pageSize: 24, total: 100_000 }
const firstPage = { ...session, action: 'query', filters: {}, page: 1, pageSize: 24, progressive: true }
const continuation = { ...session, action: 'query', continuationId: partial.continuationId }
let generation = 0

function arrange(firstQuery: object = partial) {
  applyLibrarySession({ libraryId, generation: ++generation })
  let finish!: (value: object) => void
  const pending = new Promise<object>(resolve => { finish = resolve })
  const call = vi.fn(async (input: Record<string, unknown>) => {
    if (input.action === 'session') return { ok: true, scope: 'public', ...session }
    if (input.action !== 'query') return { ok: true, items: [] }
    return input.continuationId ? pending : firstQuery
  })
  vi.stubGlobal('electronAPI', { catalogTools: call })
  const view = mount(CatalogWorkspace, { props: { open: false }, attachTo: document.body })
  const open = async () => { await view.setProps({ open: true }); await flushPromises() }
  return { view, surface: new DOMWrapper(document.body), open, call, finish }
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.removeItem('butter-manager-settings')
  document.body.replaceChildren()
})

it('renders a real first batch, keeps it mounted, and only enables controls after the exact reply', async () => {
  const { view, surface, open, call, finish } = arrange()
  try {
    await open()
    expect(call.mock.calls.filter(([input]) => input.action === 'query').map(([input]) => input)).toEqual([firstPage, continuation])
    const row = surface.get('[data-testid=catalog-results] li').element
    const list = row.parentElement
    const dialog = surface.get('[data-testid=catalog-workspace]').element
    expect(row.textContent).toContain(item.name)
    expect(surface.get('[role=status]').text()).toBe('正在统计…')
    expect(surface.find('.catalog-pagination').exists()).toBe(false)
    expect(surface.get('[data-testid=catalog-select-item]').attributes('disabled')).toBeDefined()
    expect(surface.get('[data-testid=catalog-monitor-start]').attributes('disabled')).toBeDefined()
    await surface.get('[data-testid=catalog-filters]').trigger('submit')
    expect(call.mock.calls.filter(([input]) => input.action === 'query')).toHaveLength(2)
    finish(exact)
    await flushPromises()
    expect(surface.get('[data-testid=catalog-workspace]').element).toBe(dialog)
    expect(surface.get('[data-testid=catalog-results]').element).toBe(list)
    expect(surface.get('[data-testid=catalog-results] li').element).toBe(row)
    expect(surface.find('.catalog-pagination').exists()).toBe(true)
    expect(surface.text()).not.toContain('正在统计…')
    expect(surface.get('[data-testid=catalog-select-item]').attributes('disabled')).toBeUndefined()
  } finally { view.unmount() }
})

it('accepts an old exact response and uses a continuation only for the later progressive filter query', async () => {
  const { view, surface, open, call, finish } = arrange(exact)
  try {
    await open()
    expect(call.mock.calls.filter(([input]) => input.action === 'query')).toEqual([[firstPage]])
    expect(surface.text()).toContain(item.name)
    call.mockImplementationOnce(async () => partial)
    await surface.get('[data-testid=catalog-keyword]').setValue('fixture')
    await surface.get('[data-testid=catalog-filters]').trigger('submit')
    await flushPromises()
    expect(call).toHaveBeenCalledWith({ ...firstPage, filters: { keyword: 'fixture' } })
    expect(call).toHaveBeenCalledWith(continuation)
    expect(surface.text()).toContain('正在统计…')
    finish(exact)
    await flushPromises()
    expect(surface.text()).toContain(item.name)
  } finally { view.unmount() }
})

it('does not apply an old continuation after a rapid close and reopen', async () => {
  const { view, surface, open, call, finish } = arrange()
  try {
    await open()
    expect(surface.text()).toContain(item.name)
    const replacement = { ...exact, items: [{ ...item, name: 'new generation' }] }
    await view.setProps({ open: false })
    call.mockImplementationOnce(async () => ({ ok: true })).mockImplementationOnce(async () => replacement)
    await open()
    finish(exact)
    await flushPromises()
    expect(surface.text()).toContain('new generation')
    expect(surface.text()).not.toContain(item.name)
  } finally { view.unmount() }
})

it.each([
  ['revocation', { ok: false, code: 'CATALOG_SESSION_ENDED' }, '资料库会话已结束'],
  ['expired continuation', { ok: false, code: 'CATALOG_INVALID_INPUT' }, '重试查询'],
  ['unexpected second partial', partial, '重试查询'],
])('clears provisional items on %s', async (_case, result, message) => {
  const { view, surface, open, call, finish } = arrange()
  try {
    await open()
    expect(surface.text()).toContain(item.name)
    finish(result)
    await flushPromises()
    expect(surface.text()).not.toContain(item.name)
    expect(surface.text()).not.toContain('正在统计…')
    expect(surface.text()).toContain(message)
    expect(call.mock.calls.filter(([input]) => input.action === 'query')).toHaveLength(2)
  } finally { view.unmount() }
})

it('clears the provisional first batch on disguise and drops the late exact response', async () => {
  const { view, surface, open, finish } = arrange()
  try {
    await open()
    expect(surface.text()).toContain(item.name)
    localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
    window.dispatchEvent(new Event('disguise-mode-changed'))
    finish(exact)
    await flushPromises()
    expect(surface.text()).not.toContain(item.name)
    expect(view.emitted('update:open')).toContainEqual([false])
  } finally { view.unmount() }
})

it('retries an expired continuation from page one with the original query', async () => {
  const { view, surface, open, call, finish } = arrange()
  try {
    await open()
    finish({ ok: false, code: 'CATALOG_INVALID_INPUT' })
    await flushPromises()
    call.mockImplementationOnce(async () => exact)
    const retry = surface.findAll('button').find(button => button.text() === '重试查询')
    expect(retry).toBeDefined()
    await retry?.trigger('click')
    await flushPromises()
    expect(call.mock.calls.filter(([input]) => input.action === 'query')).toEqual([
      [firstPage], [continuation], [firstPage],
    ])
    expect(surface.text()).toContain(item.name)
    expect(surface.text()).not.toContain('暂时无法读取结果。')
  } finally { view.unmount() }
})