import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { useResourceAvailabilityProbe } from '../composables/useResourceAvailabilityProbe'
import type { ResourceAvailabilityProbeInput, ResourceAvailabilityStatus } from '../types/resourceAvailability'
import type { ResourceReference } from '../types/resourceReference'
import type { ResolveResult, StorageBinding } from '../types/storageBinding'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

function makeDeferred<T>(): Deferred<T> {
  let resolve = (_value: T): void => undefined
  let reject = (_reason: unknown): void => undefined
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function makeIdentity(resourceId = 'a', pageId = 'videos'): ResourceReference {
  return { resourceType: 'video', resourceId, pageId }
}

function makeBinding(): StorageBinding {
  return {
    version: 1,
    stableId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    identitySource: 'volume-guid',
    identityReliable: true,
    relativePath: 'media/a.mp4',
    entryKind: 'file',
    originalDriveLetter: 'D:',
    volumeLabelHint: '移动硬盘',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  }
}

function makeInput(overrides: Partial<ResourceAvailabilityProbeInput> = {}): ResourceAvailabilityProbeInput {
  return {
    known: null,
    resourcePath: 'C:\\media\\a.mp4',
    storageBinding: null,
    isWebsite: false,
    identity: makeIdentity(),
    ...overrides,
  }
}

function availableResult(): ResolveResult {
  return { success: true, status: 'AVAILABLE', resolvedPath: 'C:\\resolved\\a.mp4' }
}

function missingResult(): ResolveResult {
  return { success: true, status: 'RESOURCE_NOT_FOUND', binding: null }
}

let controller: ReturnType<typeof useResourceAvailabilityProbe> | null = null

const Host = defineComponent({
  setup() {
    controller = useResourceAvailabilityProbe()
    return {}
  },
  template: '<div />',
})

function currentController(): ReturnType<typeof useResourceAvailabilityProbe> {
  if (controller === null) throw new Error('probe controller was not mounted')
  return controller
}

function mountProbe(resolveResourcePath: (...args: [StorageBinding | null, string | undefined, boolean]) => Promise<unknown>) {
  vi.stubGlobal('electronAPI', { resolveResourcePath })
  return mount(Host)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  controller = null
})

describe('Round 23D shared resource availability probe', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('known status is direct and does not call resolveResourcePath', async () => {
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => availableResult())
    const wrapper = mountProbe(resolveResourcePath)
    const input = makeInput({ known: 'missing' })

    currentController().update(input)
    await flushPromises()

    expect(currentController().status.value).toBe('missing')
    expect(resolveResourcePath).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('publishes a known unknown message even when the initial state is also unknown', async () => {
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => availableResult())
    const wrapper = mountProbe(resolveResourcePath)

    currentController().update(makeInput({ known: 'unknown' }))
    await flushPromises()

    expect(currentController().status.value).toBe('unknown')
    expect(currentController().displayMessage.value).toBe('Status unknown')
    expect(resolveResourcePath).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('initial redetect and input without real evidence do nothing', async () => {
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => availableResult())
    const wrapper = mountProbe(resolveResourcePath)

    currentController().redetect()
    currentController().update(makeInput({ resourcePath: null, storageBinding: null, isWebsite: false }))
    await flushPromises()

    expect(currentController().status.value).toBe('unknown')
    expect(currentController().canRedetect.value).toBe(false)
    expect(resolveResourcePath).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('passes the real binding or bare path, and websites keep the service website flag', async () => {
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => availableResult())
    const wrapper = mountProbe(resolveResourcePath)

    currentController().update(makeInput({ resourcePath: null, storageBinding: makeBinding() }))
    await flushPromises()
    currentController().update(makeInput({ resourcePath: 'C:\\media\\bare.mp4', storageBinding: null }))
    await flushPromises()
    currentController().update(makeInput({
      resourcePath: 'https://example.test/item',
      storageBinding: null,
      isWebsite: true,
      identity: makeIdentity('website', 'websites'),
    }))
    await flushPromises()

    expect(resolveResourcePath).toHaveBeenNthCalledWith(1, makeBinding(), undefined, false)
    expect(resolveResourcePath).toHaveBeenNthCalledWith(2, null, 'C:\\media\\bare.mp4', false)
    expect(resolveResourcePath).toHaveBeenNthCalledWith(3, null, 'https://example.test/item', true)
    wrapper.unmount()
  })

  it('isolates late A results after an A to B identity change', async () => {
    const first = makeDeferred<ResolveResult>()
    const second = makeDeferred<ResolveResult>()
    const resolveResourcePath = vi.fn((...args: [StorageBinding | null, string | undefined, boolean]) =>
      args[1] === 'C:\\media\\a.mp4' ? first.promise : second.promise)
    const wrapper = mountProbe(resolveResourcePath)

    currentController().update(makeInput({ identity: makeIdentity('a'), resourcePath: 'C:\\media\\a.mp4' }))
    currentController().update(makeInput({ identity: makeIdentity('b'), resourcePath: 'C:\\media\\b.mp4' }))
    second.resolve(missingResult())
    await flushPromises()
    first.resolve(availableResult())
    await flushPromises()

    expect(currentController().status.value).toBe('missing')
    expect(currentController().displayMessage.value).not.toBeNull()
    wrapper.unmount()
  })

  it('isolates an older request when the same identity input changes', async () => {
    const first = makeDeferred<ResolveResult>()
    const resolveResourcePath = vi.fn((...args: [StorageBinding | null, string | undefined, boolean]) =>
      args[1] === 'C:\\media\\a.mp4' ? first.promise : Promise.resolve(missingResult()))
    const wrapper = mountProbe(resolveResourcePath)

    currentController().update(makeInput({ resourcePath: 'C:\\media\\a.mp4' }))
    currentController().update(makeInput({ resourcePath: 'C:\\media\\new.mp4' }))
    await flushPromises()
    first.resolve(availableResult())
    await flushPromises()

    expect(currentController().status.value).toBe('missing')
    wrapper.unmount()
  })

  it('redetects only the current input snapshot', async () => {
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => missingResult())
    const wrapper = mountProbe(resolveResourcePath)
    const input = makeInput({ resourcePath: 'C:\\media\\current.mp4' })

    currentController().update(input)
    await flushPromises()
    currentController().redetect()
    await flushPromises()

    expect(resolveResourcePath).toHaveBeenLastCalledWith(null, 'C:\\media\\current.mp4', false)
    expect(resolveResourcePath).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('dispose blocks late writes and post-dispose update/redetect calls', async () => {
    const deferred = makeDeferred<ResolveResult>()
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => deferred.promise)
    const wrapper = mountProbe(resolveResourcePath)

    currentController().update(makeInput())
    currentController().dispose()
    currentController().update(makeInput({ identity: makeIdentity('after-dispose') }))
    currentController().redetect()
    deferred.resolve(availableResult())
    await flushPromises()

    expect(currentController().status.value).toBe('unknown')
    expect(currentController().probing.value).toBe(false)
    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('uses only a real binding for drive hints and never writes resolvedPath', async () => {
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => ({
      success: true,
      status: 'DRIVE_NOT_CONNECTED',
      binding: makeBinding(),
    }))
    const wrapper = mountProbe(resolveResourcePath)
    const input = makeInput({ resourcePath: 'E:\\guessed.mp4', storageBinding: makeBinding() })

    currentController().update(input)
    await flushPromises()

    expect(currentController().status.value).toBe('drive-offline')
    expect(currentController().driveHint.value).toBe('移动硬盘')
    expect(currentController().displayMessage.value).toContain('移动硬盘')
    expect('resolvedPath' in input).toBe(false)
    wrapper.unmount()
  })

  it('maps service failures and malformed success status to unknown', async () => {
    const resolveResourcePath = vi.fn(async (): Promise<unknown> => {
      throw new Error('service failure')
    })
    const wrapper = mountProbe(resolveResourcePath)

    currentController().update(makeInput())
    await flushPromises()
    expect(currentController().status.value).toBe('unknown')

    resolveResourcePath.mockResolvedValue({ success: true, status: 'NOT_A_REAL_STATUS', resolvedPath: 'C:\\ignored' })
    currentController().redetect()
    await flushPromises()
    expect(currentController().status.value).toBe('unknown')
    wrapper.unmount()
  })
})
