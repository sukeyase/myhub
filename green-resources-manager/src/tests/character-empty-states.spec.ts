import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { expect, it, vi } from 'vitest'
import CharacterEmptyScene from '../components/home/CharacterEmptyScene.vue'

const disguise = vi.hoisted(() => ({ active: false }))

vi.mock('../composables/useAppearance', async () => {
  const { ref } = await import('vue')
  const scene = ref({ pack: 'b', mode: 'light' })
  const appearance = await vi.importActual<typeof import('../composables/useAppearance')>('../composables/useAppearance')
  return { ...appearance, useCharacterSceneContext: () => scene }
})

vi.mock('../utils/disguiseMode', async (importOriginal) => ({
  ...await importOriginal<typeof import('../utils/disguiseMode')>(),
  isDisguiseModeEnabled: () => disguise.active,
}))

it.each(['favorites', 'search'] as const)('keeps one decorative portrait on %s and removes it in disguise mode', async (variant) => {
  disguise.active = false
  const wrapper = mount(CharacterEmptyScene, {
    props: { variant },
    slots: { default: '<p>No results</p>' },
  })
  const portrait = '.character-empty-scene__portrait'
  try {
    expect(wrapper.findAll(portrait)).toHaveLength(1)
    expect(wrapper.get(portrait).attributes('aria-hidden')).toBe('true')
    expect(wrapper.get(portrait).attributes('data-character-theme')).toBe('b')

    disguise.active = true
    window.dispatchEvent(new Event('disguise-mode-changed'))
    await nextTick()

    expect(wrapper.find(portrait).exists()).toBe(false)
    expect(wrapper.text()).toBe('No results')
  } finally {
    wrapper.unmount()
  }
})


it('refocuses and selects the existing query from the completed empty state', async () => {
  disguise.active = false
  const { default: SearchView } = await import('../pages/SearchView.vue')
  const { default: i18n } = await import('../locales')
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchView }],
  })
  const keyword = 'fixture query'
  await router.push({ name: 'search', query: { keyword } })
  const searchQuery = vi.fn().mockResolvedValue({
    ok: true,
    data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] },
  })
  const api = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: {
      searchQuery,
      categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
      onCategoriesChanged: vi.fn(() => vi.fn()),
    },
  })
  const host = document.createElement('div')
  document.body.append(host)
  let wrapper: ReturnType<typeof mount> | undefined
  try {
    wrapper = mount(SearchView, { attachTo: host, global: { plugins: [router, i18n] } })
    await flushPromises()
    const input = wrapper.get<HTMLInputElement>('input.search-input').element
    const action = wrapper.get<HTMLButtonElement>('.app-state-block--empty .app-state-block__action')
    expect(action.text()).toBe(i18n.global.t('search.noResultsAction'))
    expect(searchQuery).toHaveBeenCalledTimes(1)
    action.element.focus()
    await action.trigger('click')
    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(keyword.length)
    input.setSelectionRange(keyword.length, keyword.length)
    await action.trigger('click')
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(keyword.length)
    expect(input.value).toBe(keyword)
    expect(router.currentRoute.value.query).toEqual({ keyword })
    expect(searchQuery).toHaveBeenCalledTimes(1)
  } finally {
    wrapper?.unmount()
    host.remove()
    if (api) Object.defineProperty(window, 'electronAPI', api)
    else Reflect.deleteProperty(window, 'electronAPI')
  }
})
