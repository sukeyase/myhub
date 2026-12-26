import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import CatalogWorkspace from '../components/catalog/CatalogWorkspace.vue'
import { applyLibrarySession } from '../services/librarySession'

const libraryId = 'interactive-fixture'
const session = { libraryId, sessionId: 'interactive-session' }
let generation = 0

function exact(name: string) {
  return {
    ok: true, page: 1, pageSize: 24, total: 1,
    items: [{
      ref: { libraryId, resourceType: 'novel', resourceId: name },
      name, tags: [], authors: [], favorite: false, lockedFields: [], availability: 'unchecked',
    }],
  }
}

function partial(name: string, continuationId: string) {
  const { items, page, pageSize } = exact(name)
  return { ok: true, partial: true, items, page, pageSize, continuationId }
}

function deferred() {
  let resolve!: (result: object) => void
  let reject!: (error: Error) => void
  const pending = new Promise<object>((done, fail) => { resolve = done; reject = fail })
  return { pending, resolve, reject }
}

function arrange(...replies: object[]) {
  applyLibrarySession({ libraryId, generation: ++generation })
  const saved = deferred()
  const statistics = deferred()
  const call = vi.fn(async (input: Record<string, unknown>) => {
    if (input.action === 'session') return { ok: true, scope: 'public', ...session }
    if (input.action === 'savedFilters') return saved.pending
    if (input.action === 'statistics') return statistics.pending
    if (input.action !== 'query') return { ok: true }
    const reply = replies.shift()
    if (!reply) throw new Error('Unexpected query')
    return reply
  })
  vi.stubGlobal('electronAPI', { catalogTools: call })
  const view = mount(CatalogWorkspace, { props: { open: true }, attachTo: document.body })
  const surface = new DOMWrapper(document.body)
  const button = (name: string) => {
    const match = surface.findAll('button').find(button => button.text() === name)
    if (!match) throw new Error(`Missing button: ${name}`)
    return match
  }
  const search = async (keyword: string) => {
    await surface.get('[data-testid=catalog-keyword]').setValue(keyword)
    await surface.get('[data-testid=catalog-filters]').trigger('submit')
    await flushPromises()
  }
  const requests = (action: string) => call.mock.calls.filter(([input]) => input.action === action).map(([input]) => input)
  return { view, surface, button, search, requests, saved, statistics }
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.removeItem('butter-manager-settings')
  document.body.replaceChildren()
})

it('replaces the opening query before its first batch and deduplicates the active conditions', async () => {
  const old = deferred()
  const current = deferred()
  const { view, surface, button, search, requests, saved } = arrange(old.pending, current.pending)
  try {
    await flushPromises()
    expect(button('查询').attributes('disabled')).toBeUndefined()
    const keyword = surface.get<HTMLInputElement>('[data-testid=catalog-keyword]')
    await keyword.setValue('unsubmitted draft')
    await button('清空').trigger('click')
    expect(keyword.element.value).toBe('')
    await search('new')
    await search('new')
    expect(requests('query')).toEqual([
      { ...session, action: 'query', filters: {}, page: 1, pageSize: 24, progressive: true },
      { ...session, action: 'query', filters: { keyword: 'new' }, page: 1, pageSize: 24, progressive: true },
    ])
    old.resolve(partial('retired first batch', 'old'))
    await flushPromises()
    expect(surface.text()).not.toContain('retired first batch')
    expect(requests('query')).toHaveLength(2)
    expect(button('查看统计').attributes('disabled')).toBeDefined()
    current.resolve(exact('new result'))
    await flushPromises()
    expect(surface.text()).toContain('new result')
    expect(requests('savedFilters')).toHaveLength(1)
    saved.resolve({ ok: true, items: [] })
    await flushPromises()
    expect(button('查看统计').attributes('disabled')).toBeUndefined()
  } finally { view.unmount() }
})

it.each(['late exact', 'late rejection', 'late ended'])('clears a provisional batch and ignores a %s reply', async late => {
  const old = deferred()
  const next = deferred()
  const { view, surface, button, search, requests, saved } = arrange(exact('initial result'), partial('provisional', 'old'), old.pending, next.pending, exact('after clearing'))
  try {
    saved.resolve({ ok: true, items: [] })
    await flushPromises()
    await search('first')
    expect(surface.text()).toContain('provisional')
    expect(surface.text()).toContain('正在统计…')
    expect(surface.get('[data-testid=catalog-select-item]').attributes('disabled')).toBeDefined()
    expect(surface.get('[data-testid=catalog-monitor-start]').attributes('disabled')).toBeDefined()
    expect(surface.find('.catalog-pagination').exists()).toBe(false)
    const filterName = surface.get('input[maxlength="80"]')
    await filterName.setValue('fixture filter')
    expect(button('另存').attributes('disabled')).toBeDefined()
    expect(button('清空').attributes('disabled')).toBeUndefined()
    await button('清空').trigger('click')
    expect(surface.text()).not.toContain('provisional')
    if (late === 'late rejection') old.reject(new Error('late IPC rejection'))
    else old.resolve(late === 'late ended' ? { ok: false, code: 'CATALOG_SESSION_ENDED' } : exact('retired exact'))
    await flushPromises()
    expect(surface.text()).not.toContain('retired exact')
    expect(surface.find('[role=alert]').exists()).toBe(false)
    expect(button('查看统计').attributes('disabled')).toBeDefined()
    next.resolve(partial('replacement batch', 'new'))
    await flushPromises()
    expect(surface.text()).toContain('after clearing')
    const queries = requests('query')
    expect(queries[queries.length - 1]).toEqual({ ...session, action: 'query', continuationId: 'new' })
    expect(requests('savedFilters')).toHaveLength(1)
  } finally { view.unmount() }
})

it('keeps manual submissions blocked during an explicit statistics request', async () => {
  const { view, button, search, requests, saved, statistics } = arrange(exact('initial result'), exact('new result'))
  try {
    saved.resolve({ ok: true, items: [] })
    await flushPromises()
    await button('查看统计').trigger('click')
    expect(button('查询').attributes('disabled')).toBeDefined()
    expect(button('清空').attributes('disabled')).toBeDefined()
    await search('new')
    expect(requests('query')).toHaveLength(1)
    statistics.resolve({ ok: true, total: 1, favorites: 0, byType: {}, byAvailability: {} })
    await flushPromises()
    await search('new')
    expect(requests('query')).toHaveLength(2)
  } finally { view.unmount() }
})

it('discards both outstanding replies on library change', async () => {
  const old = deferred()
  const next = deferred()
  const { view, surface, search, requests } = arrange(partial('provisional', 'old'), old.pending, next.pending)
  try {
    await flushPromises()
    await search('new')
    expect(requests('query')).toHaveLength(3)
    applyLibrarySession({ libraryId: 'another-interactive-fixture', generation: ++generation })
    old.resolve(exact('retired exact'))
    next.resolve(exact('retired replacement'))
    await flushPromises()
    expect(surface.find('[data-testid=catalog-workspace]').exists()).toBe(false)
    expect(view.emitted('update:open')).toContainEqual([false])
    expect(requests('savedFilters')).toHaveLength(0)
  } finally { view.unmount() }
})

it('allows a new progressive query during the one-time saved read and preserves its error', async () => {
  const { view, surface, button, search, requests, saved } = arrange(exact('initial result'), { ok: false, code: 'CATALOG_INVALID_INPUT' })
  try {
    await flushPromises()
    expect(requests('savedFilters')).toHaveLength(1)
    expect(button('查询').attributes('disabled')).toBeUndefined()
    await search('invalid')
    expect(surface.get('[role=alert]').text()).toBe('请检查输入后重试。')
    saved.resolve({ ok: false, code: 'CATALOG_UNAVAILABLE' })
    await flushPromises()
    expect(surface.get('[role=alert]').text()).toBe('请检查输入后重试。')
    expect(button('重试读取已保存筛选').attributes('disabled')).toBeUndefined()
    expect(requests('savedFilters')).toHaveLength(1)
  } finally { view.unmount() }
})
