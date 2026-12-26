// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, test, vi } from 'vitest'
import i18n from '../locales'
import LibraryReviewStartup from '../components/library-review/LibraryReviewStartup.vue'

afterEach(() => vi.unstubAllGlobals())

test('pending startup renders its prompt and closes through the ordinary exit handshake', async () => {
  const closeWindow = vi.fn()
  const respondAppExit = vi.fn(async () => ({ ok: true }))
  let requestExit: ((request: { attemptId: string; phase: 'prepare' }) => void) | undefined
  const onAppExitRequest = vi.fn(handler => { requestExit = handler; return () => {} })
  vi.stubGlobal('electronAPI', { closeWindow, respondAppExit, onAppExitRequest })
  const view = mount(LibraryReviewStartup, { props: { state: 'pending' }, global: { plugins: [i18n] } })
  try {
    expect(view.text()).toContain('未隔离')
    await view.findAll('button').find(button => button.text() === '关闭窗口')?.trigger('click')
    expect(closeWindow).toHaveBeenCalledOnce()
    requestExit?.({ attemptId: 'fixture-review', phase: 'prepare' })
    await flushPromises()
    expect(respondAppExit).toHaveBeenCalledWith(expect.objectContaining({ attemptId: 'fixture-review', ok: true }))
  } finally {
    view.unmount()
  }
})

test('the review screen requires selection and a second confirmation', async () => {
  const libraryReviewConfirm = vi.fn(async () => ({ ok: true }))
  const libraryReviewList = vi.fn(async (input) => input.label
    ? { ok: true, groups: [], items: [
      { id: 'one', type: 'website', title: 'Example', classification: 'general', confirmed: false },
      { id: 'blocked', type: 'website', classification: 'protected', confirmed: false },
    ], total: 2 }
    : { ok: true, groups: [{ label: 'Website examples', count: 2 }], items: [], total: 1 })
  vi.stubGlobal('electronAPI', {
    libraryReviewList,
    libraryReviewConfirm,
    libraryReviewRules: async () => ({ ok: true, rules: [] }),
  })
  const view = mount(LibraryReviewStartup, { props: { state: 'active' }, global: { plugins: [i18n] } })
  try {
    await flushPromises()
    await view.findAll('button').find(button => button.text().includes('Website examples'))?.trigger('click')
    await flushPromises()
    const checkboxes = view.findAll<HTMLInputElement>('input[type="checkbox"]')
    expect(checkboxes).toHaveLength(1)
    await checkboxes[0].setValue(true)
    await view.findAll('button').find(button => button.text().includes('审阅所选'))?.trigger('click')
    expect(libraryReviewConfirm).not.toHaveBeenCalled()
    await view.findAll('button').find(button => button.text() === '确认为普通内容')?.trigger('click')
    expect(libraryReviewConfirm).toHaveBeenCalledWith({ acknowledged: true, items: [{ id: 'one', type: 'website' }] })
  } finally {
    view.unmount()
  }
})
