import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import {
  __resetWorkspacePanelSessionForTest,
  useWorkspacePanels,
  type WorkspacePanelOptions,
} from '../../composables/useWorkspacePanels'
import type { WorkspaceLayoutPatch, WorkspaceLayoutPreference } from '../../utils/SaveManager'

type PanelApi = ReturnType<typeof useWorkspacePanels>

const mountedWrappers: VueWrapper[] = []
const deferredCleanups: Array<() => void> = []

function deferred<T>(cleanupValue: T) {
  let resolvePromise!: (value: T) => void
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  deferredCleanups.push(() => resolve(cleanupValue))
  return { promise, resolve }
}

function mountPanels(options: WorkspacePanelOptions = {}) {
  let panels!: PanelApi
  const wrapper = mount(defineComponent({
    name: 'WorkspacePanelsAggregateMemoryHost',
    setup() {
      panels = useWorkspacePanels(options)
      return () => h('div')
    },
  }))
  mountedWrappers.push(wrapper)
  return { wrapper, panels }
}

function unmountPanel(wrapper: VueWrapper): void {
  const index = mountedWrappers.indexOf(wrapper)
  if (index >= 0) mountedWrappers.splice(index, 1)
  wrapper.unmount()
}

async function drainAsyncWork(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

afterEach(async () => {
  try {
    for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  } finally {
    for (const cleanup of deferredCleanups.splice(0)) cleanup()
    try {
      await drainAsyncWork()
    } finally {
      __resetWorkspacePanelSessionForTest()
      vi.restoreAllMocks()
    }
  }
})

describe('useWorkspacePanels aggregate choice memory', () => {
  it('keeps legacy detail requests able to open a panel whose saved preference is false', async () => {
    const save = vi.fn(async (_surfaceKey: string, _patch: WorkspaceLayoutPatch) => true)
    const { panels } = mountPanels({
      leftOpen: false,
      rightOpen: false,
      surfaceKey: 'legacy-panel-state',
      persistence: {
        load: async () => ({ rightOpen: false }),
        save,
      },
    })

    await drainAsyncWork()
    expect(panels.rightOpen.value).toBe(false)

    panels.requestPanelOpen('right')

    expect(panels.rightOpen.value).toBe(true)
    expect(save).not.toHaveBeenCalled()
  })

  it('allows one unsaved detail request when no saved right choice exists and restores the default on release', async () => {
    const save = vi.fn(async (_surfaceKey: string, _patch: WorkspaceLayoutPatch) => true)
    const { panels } = mountPanels({
      leftOpen: false,
      rightOpen: false,
      surfaceKey: 'aggregate-choice-absent',
      rememberExplicitChoice: true,
      persistence: {
        load: async () => null,
        save,
      },
    })

    await drainAsyncWork()
    panels.requestPanelOpen('right')

    expect(panels.rightOpen.value).toBe(true)
    expect(save).not.toHaveBeenCalled()

    panels.releasePanelRequest('right')

    expect(panels.rightOpen.value).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('revokes a transient request when late hydration supplies an explicit saved false', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    const save = vi.fn(async (_surfaceKey: string, _patch: WorkspaceLayoutPatch) => true)
    const { panels } = mountPanels({
      leftOpen: false,
      rightOpen: false,
      surfaceKey: 'aggregate-late-saved-close',
      rememberExplicitChoice: true,
      persistence: { load: () => load.promise, save },
    })

    panels.requestPanelOpen('right')
    expect(panels.rightOpen.value).toBe(true)

    load.resolve({ rightOpen: false })
    await drainAsyncWork()
    expect(panels.rightOpen.value).toBe(false)

    panels.requestPanelOpen('right')
    panels.requestPanelOpen('right')

    expect(panels.rightOpen.value).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps an explicit close after save success, late hydration, repeated requests, and remount', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    const save = vi.fn(async (_surfaceKey: string, _patch: WorkspaceLayoutPatch) => true)
    const firstMount = mountPanels({
      leftOpen: false,
      rightOpen: true,
      surfaceKey: 'aggregate-close-remount',
      rememberExplicitChoice: true,
      persistence: { load: () => load.promise, save },
    })

    firstMount.panels.setRightOpen(false)
    await drainAsyncWork()
    expect(save).toHaveBeenCalledWith('aggregate-close-remount', { rightOpen: false })

    load.resolve({ rightOpen: true })
    await drainAsyncWork()
    expect(firstMount.panels.rightOpen.value).toBe(false)
    firstMount.panels.requestPanelOpen('right')
    firstMount.panels.requestPanelOpen('right')
    expect(firstMount.panels.rightOpen.value).toBe(false)

    unmountPanel(firstMount.wrapper)
    const remountSave = vi.fn(async (_surfaceKey: string, _patch: WorkspaceLayoutPatch) => true)
    const remount = mountPanels({
      leftOpen: false,
      rightOpen: true,
      surfaceKey: 'aggregate-close-remount',
      rememberExplicitChoice: true,
      persistence: {
        load: async () => ({ rightOpen: false }),
        save: remountSave,
      },
    })
    await drainAsyncWork()
    remount.panels.requestPanelOpen('right')

    expect(remount.panels.rightOpen.value).toBe(false)
    expect(remountSave).not.toHaveBeenCalled()
  })

  it('persists explicit overlay closes while viewport changes remain session-only', async () => {
    const save = vi.fn(async (_surfaceKey: string, _patch: WorkspaceLayoutPatch) => true)
    const { panels } = mountPanels({
      leftOpen: true,
      rightOpen: true,
      surfaceKey: 'aggregate-overlay-user-choice',
      rememberExplicitChoice: true,
      persistence: {
        load: async () => null,
        save,
      },
    })

    await drainAsyncWork()
    panels.setViewportMode('compact')
    panels.setViewportMode('desktop')
    expect(save).not.toHaveBeenCalled()

    panels.setViewportMode('compact')
    panels.setLeftOpen(false)
    panels.setRightOpen(false)
    await drainAsyncWork()

    expect(save.mock.calls.map((call) => call[1])).toEqual([
      { leftOpen: false },
      { rightOpen: false },
    ])
  })

  it('defers a late width hydration through repeated draft starts and applies it after cancel', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    const save = vi.fn(async (_surfaceKey: string, _patch: WorkspaceLayoutPatch) => true)
    const { panels } = mountPanels({
      leftOpen: false,
      rightOpen: false,
      surfaceKey: 'aggregate-width-cancel',
      rememberExplicitChoice: true,
      persistence: { load: () => load.promise, save },
    })

    panels.beginResize('left')
    panels.updateWidth('left', 18.5)
    panels.beginResize('left')
    panels.updateWidth('left', 20)
    load.resolve({ leftWidthRem: 14 })
    await drainAsyncWork()

    expect(panels.leftWidthRem.value).toBe(20)
    panels.cancelResize('left')

    expect(panels.leftWidthRem.value).toBe(14)
    expect(save).not.toHaveBeenCalled()
  })

  it('lets a committed width win over deferred hydration and keeps finite clamping', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    const save = vi.fn(async (_surfaceKey: string, _patch: WorkspaceLayoutPatch) => true)
    const { panels } = mountPanels({
      leftOpen: false,
      rightOpen: false,
      surfaceKey: 'aggregate-width-commit',
      rememberExplicitChoice: true,
      persistence: { load: () => load.promise, save },
    })

    panels.beginResize('right')
    panels.updateWidth('right', Number.NaN)
    panels.updateWidth('right', Number.POSITIVE_INFINITY)
    expect(panels.rightWidthRem.value).toBe(20)
    panels.updateWidth('right', 1000)
    expect(panels.rightWidthRem.value).toBe(27.5)

    load.resolve({ rightWidthRem: 16 })
    await drainAsyncWork()
    expect(panels.rightWidthRem.value).toBe(27.5)

    panels.updateWidth('right', 19)
    panels.commitWidth('right')
    await drainAsyncWork()

    expect(panels.rightWidthRem.value).toBe(19)
    expect(save).toHaveBeenCalledWith('aggregate-width-commit', { rightWidthRem: 19 })
  })

  it('retries the latest merged user fields after a save failure', async () => {
    const firstSave = deferred<boolean>(false)
    const retrySave = deferred<boolean>(false)
    let saveCount = 0
    const save = vi.fn((_surfaceKey: string, _patch: WorkspaceLayoutPatch) => {
      saveCount += 1
      return saveCount === 1 ? firstSave.promise : retrySave.promise
    })
    const { panels } = mountPanels({
      leftOpen: true,
      rightOpen: true,
      surfaceKey: 'aggregate-latest-retry',
      rememberExplicitChoice: true,
      persistence: {
        load: async () => null,
        save,
      },
    })
    await drainAsyncWork()

    panels.setRightOpen(false)
    panels.setRightOpen(true)
    panels.setLeftOpen(false)
    expect(save).toHaveBeenCalledTimes(1)

    firstSave.resolve(false)
    await drainAsyncWork()
    expect(panels.persistenceStatus.value).toBe('error')

    panels.retryPersistence()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1][1]).toEqual({ rightOpen: true, leftOpen: false })

    retrySave.resolve(true)
    await drainAsyncWork()
    expect(panels.persistenceStatus.value).toBe('idle')
  })

  it('cancels a width draft on unmount and ignores late load and save callbacks', async () => {
    const load = deferred<WorkspaceLayoutPreference | null>(null)
    const saveResult = deferred<boolean>(false)
    const save = vi.fn((_surfaceKey: string, _patch: WorkspaceLayoutPatch) => saveResult.promise)
    const { wrapper, panels } = mountPanels({
      leftOpen: false,
      rightOpen: false,
      surfaceKey: 'aggregate-disposed-owner',
      rememberExplicitChoice: true,
      persistence: { load: () => load.promise, save },
    })

    panels.setRightOpen(true)
    panels.beginResize('left')
    panels.updateWidth('left', 21)
    unmountPanel(wrapper)
    const statusAtUnmount = panels.persistenceStatus.value

    expect(panels.leftWidthRem.value).toBe(17.5)
    load.resolve({ rightOpen: false, leftWidthRem: 14 })
    saveResult.resolve(true)
    await drainAsyncWork()

    expect(panels.rightOpen.value).toBe(true)
    expect(panels.leftWidthRem.value).toBe(17.5)
    expect(panels.persistenceStatus.value).toBe(statusAtUnmount)
  })
})
