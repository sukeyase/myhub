import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { PageConfig } from '../../types/page'
import ResourceView from '../../components/ResourceView.vue'
import ResourceLibraryRoute from '../../components/resource-library/ResourceLibraryRoute.vue'
vi.mock('../../components/GenericResourceView.vue', () => ({ default: {
  props: ['pageConfig'], setup(_props: unknown, { expose }: { expose: (value: unknown) => void }) {
    const owner = { prepareExit: () => Promise.resolve({ ok: true }), abortExit: () => ({ ok: true }) }
    expose({ getPageExitOwners: () => [owner] }); return () => null
  },
} }))
vi.mock('../../components/resource-library/ResourceLibraryAggregateScope.vue', () => ({ default: {
  setup(_props: unknown, { expose }: { expose: (value: unknown) => void }) {
    const owner = { prepareExit: () => Promise.resolve({ ok: true }), abortExit: () => ({ ok: true }) }
    expose({ getPageExitOwners: () => [owner] }); return () => null
  },
} }))
describe('production route wrapper exit forwarding', () => {
  it('forwards the mounted generic resource owner, not a detached replica', async () => {
    const pageConfig: PageConfig = { id: 'videos', name: 'Videos', icon: 'video', description: '', type: 'Video', order: 1 }
    const wrapper = mount(ResourceView, { props: { pageConfig } })
    const owners = wrapper.vm.getPageExitOwners()
    expect(owners).toHaveLength(1)
    expect(wrapper.vm.getPageExitOwners()[0]).toBe(owners[0])
    expect(await owners[0].prepareExit('close')).toEqual({ ok: true })
    wrapper.unmount()
  })
  it('forwards aggregate library panel persistence through the route boundary', () => {
    const wrapper = mount(ResourceLibraryRoute)
    expect(wrapper.vm.getPageExitOwners()).toHaveLength(1)
    wrapper.unmount()
  })
})

it('App refuses to capture close owners while a batch import is still active', async () => {
  const App = (await import('../../App.vue')).default
  const capture = App.methods.getApplicationExitOwners
  expect(() => capture.call({ isLoading: false, batchImportCoordinator: { state: { phase: 'importing' } } })).toThrow('IMPORT_IN_PROGRESS')
  expect(() => capture.call({ isLoading: false, batchImportCoordinator: { state: { phase: 'scanning' } } })).toThrow('IMPORT_IN_PROGRESS')
})
