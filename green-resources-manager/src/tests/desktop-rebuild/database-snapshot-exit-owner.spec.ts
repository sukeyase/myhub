import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import DatabaseSnapshotSettings from '../../components/settings/DatabaseSnapshotSettings.vue'
import i18n from '../../locales'
import type {
  DatabaseSnapshotCommands,
  DatabaseSnapshotCreateResult,
  DatabaseSnapshotInspectResult,
  DatabaseSnapshotManifest,
  DatabaseSnapshotOpenLastResult,
} from '../../types/databaseSnapshot'

type ExitResult = { ok: true } | { ok: false; code: string }

interface SnapshotExitOwner {
  prepareExit(attemptId: string): Promise<ExitResult>
  commitExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
}

const manifest: DatabaseSnapshotManifest = {
  format: 'grm-database-snapshot',
  formatVersion: 1,
  scope: 'database-only',
  schemaVersion: 12,
  databaseFile: 'database.db',
  createdAt: '2026-10-09T07:20:00.000Z',
}

function snapshotManifest(
  schemaVersion = manifest.schemaVersion,
  createdAt = manifest.createdAt,
): DatabaseSnapshotManifest {
  return { ...manifest, schemaVersion, createdAt }
}

function createSuccess(value: DatabaseSnapshotManifest = manifest): DatabaseSnapshotCreateResult {
  return { ok: true, manifest: value }
}

function inspectionSuccess(value: DatabaseSnapshotManifest = manifest): DatabaseSnapshotInspectResult {
  return {
    ok: true,
    manifest: value,
    verification: 'database-only',
    restoreReady: false,
  }
}

function isSnapshotExitOwner(value: unknown): value is SnapshotExitOwner {
  return typeof value === 'object'
    && value !== null
    && 'prepareExit' in value
    && typeof value.prepareExit === 'function'
    && 'commitExit' in value
    && typeof value.commitExit === 'function'
    && 'abortExit' in value
    && typeof value.abortExit === 'function'
}

function requireSnapshotExitOwner(value: unknown): SnapshotExitOwner {
  if (!isSnapshotExitOwner(value)) {
    throw new Error(
      'DatabaseSnapshotSettings must expose the public prepareExit, commitExit, and abortExit contract',
    )
  }
  return {
    prepareExit: (attemptId) => ownExitProbe(value.prepareExit(attemptId)),
    commitExit: (attemptId) => ownExitProbe(value.commitExit(attemptId)),
    abortExit: (attemptId) => value.abortExit(attemptId),
  }
}

const settlementStates = new WeakMap<Promise<unknown>, Settlement>()
const ownedAsyncPromises = new Set<Promise<unknown>>()
const ownedExitProbes = new Set<Promise<unknown>>()
const ownedDeferredReleases: Array<() => void> = []

function attachSettlementObserver(promise: Promise<unknown>): void {
  if (settlementStates.has(promise)) return
  settlementStates.set(promise, { state: 'pending' })
  void promise.then(
    () => settlementStates.set(promise, { state: 'fulfilled' }),
    () => settlementStates.set(promise, { state: 'rejected' }),
  )
}

function ownAsyncPromise<T>(promise: Promise<T>): Promise<T> {
  attachSettlementObserver(promise)
  ownedAsyncPromises.add(promise)
  return promise
}

function ownExitProbe<T>(promise: Promise<T>): Promise<T> {
  ownedExitProbes.add(promise)
  return ownAsyncPromise(promise)
}

function deferred<T>(fallback: T) {
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  ownAsyncPromise(promise)

  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason?: unknown) => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }
  const release = () => resolve(fallback)
  ownedDeferredReleases.push(release)
  return { promise, resolve, reject, release }
}

type Settlement =
  | { state: 'pending' }
  | { state: 'fulfilled' }
  | { state: 'rejected' }

async function observeSettlement(promise: Promise<unknown>): Promise<Settlement> {
  attachSettlementObserver(promise)
  await flushPromises()
  return settlementStates.get(promise) ?? { state: 'pending' }
}

async function verifySettlementObserver(): Promise<void> {
  expect(await observeSettlement(Promise.resolve())).toEqual({ state: 'fulfilled' })

  const rejected = Promise.reject(new Error('owned settlement observer sanity rejection'))
  expect(await observeSettlement(rejected)).toEqual({ state: 'rejected' })

  const pending = deferred('released')
  expect(await observeSettlement(pending.promise)).toEqual({ state: 'pending' })
  pending.release()
  expect(await observeSettlement(pending.promise)).toEqual({ state: 'fulfilled' })
}

const mountedCleanups: Array<() => void> = []
let originalLocale: typeof i18n.global.locale.value = 'zh-CN'

function mountSettings(commands: Partial<DatabaseSnapshotCommands> = {}) {
  const appRoot = document.createElement('div')
  appRoot.setAttribute('aria-hidden', 'false')
  const mountPoint = document.createElement('div')
  appRoot.appendChild(mountPoint)
  mountedCleanups.push(() => appRoot.remove())
  document.body.appendChild(appRoot)

  const wrapper = mount(DatabaseSnapshotSettings, {
    attachTo: mountPoint,
    props: { commands },
    global: { plugins: [i18n] },
  })
  let unmounted = false
  const cleanup = () => {
    if (unmounted) return
    unmounted = true
    let cleanupFailed = false
    let cleanupError: unknown
    try {
      wrapper.unmount()
    } catch (error) {
      cleanupFailed = true
      cleanupError = error
    }
    try {
      appRoot.remove()
    } catch (error) {
      if (!cleanupFailed) {
        cleanupFailed = true
        cleanupError = error
      }
    }
    if (cleanupFailed) throw cleanupError
  }
  mountedCleanups.push(cleanup)
  return { wrapper, appRoot, cleanup }
}

type SettingsWrapper = ReturnType<typeof mountSettings>['wrapper']

function requiredButton(element: Element | null, label: string): HTMLButtonElement {
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error('Expected a real button for ' + label)
  }
  return element
}

function button(wrapper: SettingsWrapper, testId: string): HTMLButtonElement {
  const selector = '[data-testid="' + testId + '"]'
  return requiredButton(wrapper.get(selector).element, testId)
}

async function clickButton(wrapper: SettingsWrapper, testId: string): Promise<void> {
  const selector = '[data-testid="' + testId + '"]'
  await nextTick()
  await wrapper.get(selector).trigger('click')
}

function modalDialog(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>('[data-testid="database-snapshot-dialog"]')
}

function statusText(wrapper: SettingsWrapper): string | null {
  const status = wrapper.find('[role="status"]')
  return status.exists() ? status.text() : null
}

beforeEach(async () => {
  originalLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  await verifySettlementObserver()
})

afterEach(async () => {
  const cleanupErrors: unknown[] = []
  for (let index = mountedCleanups.length - 1; index >= 0; index -= 1) {
    try {
      mountedCleanups[index]()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  mountedCleanups.length = 0

  for (let index = ownedDeferredReleases.length - 1; index >= 0; index -= 1) {
    try {
      ownedDeferredReleases[index]()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }
  ownedDeferredReleases.length = 0

  try {
    await flushPromises()
  } catch (error) {
    cleanupErrors.push(error)
  }
  const pendingCount = [...ownedAsyncPromises].filter(
    (promise) => settlementStates.get(promise)?.state === 'pending',
  ).length
  if (pendingCount > 0) {
    cleanupErrors.push(new Error(
      'Owned snapshot fixture async work remained pending after bounded drain: ' + pendingCount,
    ))
  }
  const rejectedProbeCount = [...ownedExitProbes].filter(
    (promise) => settlementStates.get(promise)?.state === 'rejected',
  ).length
  if (rejectedProbeCount > 0) {
    cleanupErrors.push(new Error(
      'Owned snapshot exit probes rejected instead of returning ExitResult: ' + rejectedProbeCount,
    ))
  }
  ownedAsyncPromises.clear()
  ownedExitProbes.clear()

  try {
    i18n.global.locale.value = originalLocale
  } catch (error) {
    cleanupErrors.push(error)
  }
  try {
    vi.restoreAllMocks()
  } catch (error) {
    cleanupErrors.push(error)
  }

  if (cleanupErrors.length > 0) {
    const firstError = cleanupErrors[0]
    if (firstError instanceof Error) throw firstError
    throw new Error('Owned snapshot fixture cleanup failed: ' + String(firstError))
  }
})

describe('DatabaseSnapshotSettings public exit owner contract', () => {
  it('runs create, inspect, and open-last through real buttons and preserves the teleported inspection dialog', async () => {
    const create = vi.fn(async (): Promise<DatabaseSnapshotCreateResult> => createSuccess())
    const createFixture = mountSettings({ create })
    const createOwner = requireSnapshotExitOwner(createFixture.wrapper.vm)

    await clickButton(createFixture.wrapper, 'database-snapshot-create')
    await flushPromises()
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith()
    expect(statusText(createFixture.wrapper)).toBe('数据库快照已创建。')
    expect(button(createFixture.wrapper, 'database-snapshot-open-last').disabled).toBe(false)
    await expect(createOwner.prepareExit('create-success')).resolves.toEqual({ ok: true })
    await expect(createOwner.commitExit('create-success')).resolves.toEqual({ ok: true })
    expect(create).toHaveBeenCalledTimes(1)

    const inspect = vi.fn(async (): Promise<DatabaseSnapshotInspectResult> => inspectionSuccess())
    const inspectFixture = mountSettings({ inspect })
    const inspectOwner = requireSnapshotExitOwner(inspectFixture.wrapper.vm)
    const inspectTrigger = button(inspectFixture.wrapper, 'database-snapshot-inspect')
    inspectTrigger.focus()

    await clickButton(inspectFixture.wrapper, 'database-snapshot-inspect')
    await flushPromises()
    expect(modalDialog()).toBeNull()
    await clickButton(inspectFixture.wrapper, 'database-snapshot-view-details')
    await flushPromises()
    const dialog = modalDialog()
    if (!dialog) throw new Error('Expected the real teleported snapshot inspection dialog')
    const headerClose = requiredButton(
      dialog.querySelector('[data-testid="database-snapshot-dialog-header-close"]'),
      'inspection dialog header close',
    )
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.textContent).toContain('架构版本 12')
    expect(document.activeElement).toBe(headerClose)
    expect(inspectFixture.appRoot.hasAttribute('inert')).toBe(true)
    await expect(inspectOwner.prepareExit('inspect-dialog-open')).resolves.toEqual({
      ok: false,
      code: 'EXIT_DIALOG_OPEN',
    })

    const footerClose = requiredButton(
      dialog.querySelector('[data-testid="database-snapshot-dialog-close"]'),
      'inspection dialog footer close',
    )
    footerClose.click()
    await flushPromises()
    expect(modalDialog()).toBeNull()
    expect(inspectFixture.appRoot.hasAttribute('inert')).toBe(false)
    expect(inspectFixture.appRoot.getAttribute('aria-hidden')).toBe('false')
    expect(document.activeElement).toBe(button(inspectFixture.wrapper, 'database-snapshot-view-details'))
    expect(inspectOwner.abortExit('inspect-dialog-open')).toEqual({ ok: true })
    await expect(inspectOwner.prepareExit('inspect-after-close')).resolves.toEqual({ ok: true })
    await expect(inspectOwner.commitExit('inspect-after-close')).resolves.toEqual({ ok: true })
    expect(inspect).toHaveBeenCalledTimes(1)

    const openLast = vi.fn(async (): Promise<DatabaseSnapshotOpenLastResult> => ({ ok: true }))
    const openLastFixture = mountSettings({
      create: vi.fn(async (): Promise<DatabaseSnapshotCreateResult> => createSuccess()),
      openLast,
    })
    const openLastOwner = requireSnapshotExitOwner(openLastFixture.wrapper.vm)
    await clickButton(openLastFixture.wrapper, 'database-snapshot-create')
    await flushPromises()
    await clickButton(openLastFixture.wrapper, 'database-snapshot-open-last')
    await flushPromises()
    expect(openLast).toHaveBeenCalledTimes(1)
    expect(openLast).toHaveBeenCalledWith()
    expect(statusText(openLastFixture.wrapper)).toBe('已打开数据库快照目录。')
    await expect(openLastOwner.prepareExit('open-last-success')).resolves.toEqual({ ok: true })
    await expect(openLastOwner.commitExit('open-last-success')).resolves.toEqual({ ok: true })
    expect(openLast).toHaveBeenCalledTimes(1)
  })

  it('keeps cancellation neutral and preserves the last verified state for failures and invalid manifests', async () => {
    const canceledCreate: DatabaseSnapshotCreateResult = { ok: false, code: 'CANCELED' }
    const create = vi.fn(async (): Promise<DatabaseSnapshotCreateResult> => canceledCreate)
    const createFixture = mountSettings({ create })
    const createOwner = requireSnapshotExitOwner(createFixture.wrapper.vm)
    await clickButton(createFixture.wrapper, 'database-snapshot-create')
    await flushPromises()
    expect(statusText(createFixture.wrapper)).toBeNull()
    expect(button(createFixture.wrapper, 'database-snapshot-open-last').disabled).toBe(true)
    await expect(createOwner.prepareExit('create-canceled')).resolves.toEqual({ ok: true })
    await expect(createOwner.commitExit('create-canceled')).resolves.toEqual({ ok: true })

    const inspectResults: DatabaseSnapshotInspectResult[] = [
      inspectionSuccess(snapshotManifest(19, '2026-10-10T07:20:00.000Z')),
      { ok: false, code: 'CANCELED' },
    ]
    const inspect = vi.fn(async (): Promise<DatabaseSnapshotInspectResult> => (
      inspectResults.shift() ?? { ok: false, code: 'CANCELED' }
    ))
    const inspectFixture = mountSettings({ inspect })
    const inspectOwner = requireSnapshotExitOwner(inspectFixture.wrapper.vm)
    const inspectTrigger = button(inspectFixture.wrapper, 'database-snapshot-inspect')
    await clickButton(inspectFixture.wrapper, 'database-snapshot-inspect')
    await flushPromises()
    await clickButton(inspectFixture.wrapper, 'database-snapshot-view-details')
    await flushPromises()
    expect(modalDialog()).not.toBeNull()
    const firstDialog = modalDialog()
    if (!firstDialog) throw new Error('Expected the first verified inspection dialog')
    requiredButton(
      firstDialog.querySelector('[data-testid="database-snapshot-dialog-close"]'),
      'first inspection dialog close',
    ).click()
    await flushPromises()
    const previousCreatedAt = inspectFixture.wrapper
      .get('[data-testid="database-snapshot-summary"]')
      .attributes('data-created-at')

    await clickButton(inspectFixture.wrapper, 'database-snapshot-inspect')
    await flushPromises()
    expect(inspect).toHaveBeenCalledTimes(2)
    expect(statusText(inspectFixture.wrapper)).toBeNull()
    expect(modalDialog()).toBeNull()
    expect(inspectFixture.wrapper.get('[data-testid="database-snapshot-summary"]').attributes('data-created-at'))
      .toBe(previousCreatedAt)
    await expect(inspectOwner.prepareExit('inspect-canceled')).resolves.toEqual({ ok: true })
    await expect(inspectOwner.commitExit('inspect-canceled')).resolves.toEqual({ ok: true })
    expect(inspectTrigger.isConnected).toBe(true)

    const openLastResults: DatabaseSnapshotOpenLastResult[] = [
      { ok: false, code: 'CANCELED' },
      { ok: false, code: 'OPEN_FAILED' },
    ]
    const openLast = vi.fn(async (): Promise<DatabaseSnapshotOpenLastResult> => (
      openLastResults.shift() ?? { ok: false, code: 'CANCELED' }
    ))
    const openLastFixture = mountSettings({
      create: vi.fn(async (): Promise<DatabaseSnapshotCreateResult> => createSuccess()),
      openLast,
    })
    const openLastOwner = requireSnapshotExitOwner(openLastFixture.wrapper.vm)
    await clickButton(openLastFixture.wrapper, 'database-snapshot-create')
    await flushPromises()
    await clickButton(openLastFixture.wrapper, 'database-snapshot-open-last')
    await flushPromises()
    expect(statusText(openLastFixture.wrapper)).toBeNull()
    expect(openLast).toHaveBeenCalledTimes(1)
    await clickButton(openLastFixture.wrapper, 'database-snapshot-open-last')
    await flushPromises()
    expect(statusText(openLastFixture.wrapper)).toBe('无法打开数据库快照目录。')
    expect(openLast).toHaveBeenCalledTimes(2)
    await expect(openLastOwner.prepareExit('open-last-failed')).resolves.toEqual({ ok: true })
    await expect(openLastOwner.commitExit('open-last-failed')).resolves.toEqual({ ok: true })

    const invalidManifest = snapshotManifest(12, '2026-02-30T07:20:00.000Z')
    const invalidCreate = vi.fn(async (): Promise<DatabaseSnapshotCreateResult> => createSuccess(invalidManifest))
    const invalidFixture = mountSettings({ create: invalidCreate })
    requireSnapshotExitOwner(invalidFixture.wrapper.vm)
    await clickButton(invalidFixture.wrapper, 'database-snapshot-create')
    await flushPromises()
    expect(statusText(invalidFixture.wrapper)).toBe('数据库快照返回的数据无效，未显示校验结果。')
    expect(invalidFixture.wrapper.find('[data-testid="database-snapshot-summary"]').exists()).toBe(false)
    expect(button(invalidFixture.wrapper, 'database-snapshot-open-last').disabled).toBe(true)
    expect(invalidCreate).toHaveBeenCalledTimes(1)
  })

  it('coalesces a held create, waits for its UI result, freezes new buttons, and commits without a second command', async () => {
    const heldCreate = deferred<DatabaseSnapshotCreateResult>(createSuccess())
    const create = vi.fn(() => heldCreate.promise)
    const inspect = vi.fn(async (): Promise<DatabaseSnapshotInspectResult> => inspectionSuccess())
    const openLast = vi.fn(async (): Promise<DatabaseSnapshotOpenLastResult> => ({ ok: true }))
    const fixture = mountSettings({ create, inspect, openLast })
    let preparation: Promise<ExitResult> | undefined

    try {
      const owner = requireSnapshotExitOwner(fixture.wrapper.vm)
      await clickButton(fixture.wrapper, 'database-snapshot-create')
      preparation = owner.prepareExit('create-attempt-A')
      const coalesced = owner.prepareExit('create-attempt-A')
      expect(coalesced).toBe(preparation)
      expect(await observeSettlement(preparation)).toEqual({ state: 'pending' })
      expect(button(fixture.wrapper, 'database-snapshot-create').disabled).toBe(true)
      expect(button(fixture.wrapper, 'database-snapshot-inspect').disabled).toBe(true)
      expect(button(fixture.wrapper, 'database-snapshot-open-last').disabled).toBe(true)

      heldCreate.resolve(createSuccess())
      await flushPromises()
      await expect(preparation).resolves.toEqual({ ok: true })
      expect(statusText(fixture.wrapper)).toBe('数据库快照已创建。')

      button(fixture.wrapper, 'database-snapshot-create').click()
      button(fixture.wrapper, 'database-snapshot-inspect').click()
      button(fixture.wrapper, 'database-snapshot-open-last').click()
      await flushPromises()
      expect(create).toHaveBeenCalledTimes(1)
      expect(inspect).not.toHaveBeenCalled()
      expect(openLast).not.toHaveBeenCalled()
      await expect(owner.commitExit('create-attempt-A')).resolves.toEqual({ ok: true })
      expect(create).toHaveBeenCalledTimes(1)
      expect(inspect).not.toHaveBeenCalled()
      expect(openLast).not.toHaveBeenCalled()
    } finally {
      fixture.cleanup()
    }
  })

  it('reports held failure, rejection, and invalid output as operation failure, then permits a real successful retry after abort', async () => {
    const falseResult = deferred<DatabaseSnapshotCreateResult>(createSuccess())
    const rejectedResult = deferred<DatabaseSnapshotCreateResult>(createSuccess())
    const invalidResult = deferred<DatabaseSnapshotCreateResult>(createSuccess())
    const invalidManifest = snapshotManifest(12, '2026-02-30T07:20:00.000Z')
    const requests: Array<() => Promise<DatabaseSnapshotCreateResult>> = [
      () => falseResult.promise,
      () => rejectedResult.promise,
      () => invalidResult.promise,
      () => Promise.resolve(createSuccess()),
    ]
    let requestIndex = 0
    const create = vi.fn(() => {
      const request = requests[requestIndex] ?? (() => Promise.resolve(createSuccess()))
      requestIndex += 1
      return request()
    })
    const fixture = mountSettings({ create })
    const scenarios = [
      {
        id: 'create-false',
        release: () => falseResult.resolve({ ok: false, code: 'SNAPSHOT_BUSY' }),
        status: '请等待当前快照操作完成。',
      },
      {
        id: 'create-rejected',
        release: () => rejectedResult.reject(new Error('synthetic command rejection')),
        status: '创建数据库快照失败，请稍后重试。',
      },
      {
        id: 'create-invalid',
        release: () => invalidResult.resolve(createSuccess(invalidManifest)),
        status: '数据库快照返回的数据无效，未显示校验结果。',
      },
    ]

    try {
      const owner = requireSnapshotExitOwner(fixture.wrapper.vm)
      for (const scenario of scenarios) {
        await clickButton(fixture.wrapper, 'database-snapshot-create')
        const preparation = owner.prepareExit(scenario.id)
        expect(await observeSettlement(preparation)).toEqual({ state: 'pending' })
        scenario.release()
        await flushPromises()
        await expect(preparation).resolves.toEqual({
          ok: false,
          code: 'EXIT_OPERATION_FAILED',
        })
        expect(statusText(fixture.wrapper)).toBe(scenario.status)
        expect(fixture.wrapper.find('[data-testid="database-snapshot-summary"]').exists()).toBe(false)
        expect(button(fixture.wrapper, 'database-snapshot-open-last').disabled).toBe(true)
        expect(owner.abortExit(scenario.id)).toEqual({ ok: true })
      }

      await clickButton(fixture.wrapper, 'database-snapshot-create')
      await flushPromises()
      expect(statusText(fixture.wrapper)).toBe('数据库快照已创建。')
      expect(button(fixture.wrapper, 'database-snapshot-open-last').disabled).toBe(false)
      const retryPreparation = owner.prepareExit('create-retry-success')
      await expect(retryPreparation).resolves.toEqual({ ok: true })
      await expect(owner.commitExit('create-retry-success')).resolves.toEqual({ ok: true })
      expect(create).toHaveBeenCalledTimes(4)
    } finally {
      fixture.cleanup()
    }
  })

  it('validates attempt identity, keeps an aborted old probe from unlocking a new one, and waits for dialog close before retry', async () => {
    const heldCreate = deferred<DatabaseSnapshotCreateResult>(createSuccess())
    const create = vi.fn(() => heldCreate.promise)
    const inspect = vi.fn(async (): Promise<DatabaseSnapshotInspectResult> => inspectionSuccess())
    const admissionFixture = mountSettings({ create, inspect })
    let firstPreparation: Promise<ExitResult> | undefined
    let secondPreparation: Promise<ExitResult> | undefined

    try {
      const owner = requireSnapshotExitOwner(admissionFixture.wrapper.vm)
      await expect(owner.commitExit('not-prepared')).resolves.toEqual({
        ok: false,
        code: 'EXIT_NOT_PREPARED',
      })
      await expect(owner.prepareExit('')).resolves.toEqual({
        ok: false,
        code: 'INVALID_EXIT_ATTEMPT',
      })

      await clickButton(admissionFixture.wrapper, 'database-snapshot-create')
      firstPreparation = owner.prepareExit('attempt-A')
      expect(await observeSettlement(firstPreparation)).toEqual({ state: 'pending' })
      await expect(owner.prepareExit('attempt-B')).resolves.toEqual({
        ok: false,
        code: 'EXIT_ATTEMPT_BUSY',
      })
      await expect(owner.commitExit('attempt-A')).resolves.toEqual({
        ok: false,
        code: 'EXIT_NOT_PREPARED',
      })
      expect(owner.abortExit('attempt-A')).toEqual({ ok: true })
      await expect(owner.commitExit('attempt-A')).resolves.toEqual({
        ok: false,
        code: 'STALE_EXIT_ATTEMPT',
      })

      secondPreparation = owner.prepareExit('attempt-B')
      expect(await observeSettlement(secondPreparation)).toEqual({ state: 'pending' })
      expect(create).toHaveBeenCalledTimes(1)
      expect(inspect).not.toHaveBeenCalled()
      heldCreate.resolve(createSuccess())
      await flushPromises()
      await expect(secondPreparation).resolves.toEqual({ ok: true })
      const oldResult = await firstPreparation
      expect(oldResult.ok).toBe(false)
      await expect(owner.commitExit('attempt-A')).resolves.toEqual({
        ok: false,
        code: 'STALE_EXIT_ATTEMPT',
      })
      await expect(owner.commitExit('attempt-B')).resolves.toEqual({ ok: true })
      expect(create).toHaveBeenCalledTimes(1)
    } finally {
      admissionFixture.cleanup()
    }

    const heldInspect = deferred<DatabaseSnapshotInspectResult>(inspectionSuccess())
    const inspectCommand = vi.fn(() => heldInspect.promise)
    const dialogFixture = mountSettings({ inspect: inspectCommand })
    let dialogPreparation: Promise<ExitResult> | undefined

    try {
      const owner = requireSnapshotExitOwner(dialogFixture.wrapper.vm)
      const trigger = button(dialogFixture.wrapper, 'database-snapshot-inspect')
      trigger.focus()
      await clickButton(dialogFixture.wrapper, 'database-snapshot-inspect')
      dialogPreparation = owner.prepareExit('inspect-attempt-A')
      expect(await observeSettlement(dialogPreparation)).toEqual({ state: 'pending' })

      heldInspect.resolve(inspectionSuccess(snapshotManifest(27)))
      await flushPromises()
      await expect(dialogPreparation).resolves.toEqual({ ok: true })
      expect(modalDialog()).toBeNull()
      expect(dialogFixture.appRoot.hasAttribute('inert')).toBe(false)
      expect(button(dialogFixture.wrapper, 'database-snapshot-view-details').disabled).toBe(true)
      button(dialogFixture.wrapper, 'database-snapshot-view-details').click()
      await flushPromises()
      expect(modalDialog()).toBeNull()
      await expect(owner.prepareExit('inspect-attempt-too-soon')).resolves.toEqual({
        ok: false,
        code: 'EXIT_ATTEMPT_BUSY',
      })
      expect(owner.abortExit('inspect-attempt-A')).toEqual({ ok: true })
      await flushPromises()
      await clickButton(dialogFixture.wrapper, 'database-snapshot-view-details')
      await flushPromises()
      const dialog = modalDialog()
      if (!dialog) throw new Error('Expected explicit details action to open the inspection dialog')
      expect(dialogFixture.appRoot.hasAttribute('inert')).toBe(true)
      requiredButton(
        dialog.querySelector('[data-testid="database-snapshot-dialog-close"]'),
        'inspection dialog footer close',
      ).click()
      await flushPromises()
      expect(modalDialog()).toBeNull()
      expect(dialogFixture.appRoot.hasAttribute('inert')).toBe(false)
      expect(document.activeElement).toBe(button(dialogFixture.wrapper, 'database-snapshot-view-details'))
      await expect(owner.prepareExit('inspect-attempt-B')).resolves.toEqual({ ok: true })
      await expect(owner.commitExit('inspect-attempt-B')).resolves.toEqual({ ok: true })
      expect(inspectCommand).toHaveBeenCalledTimes(1)
    } finally {
      dialogFixture.cleanup()
    }
  })

  it('ends an unmounted owner and ignores its late inspect after a separate owner completes real dialog work', async () => {
    const heldInspect = deferred<DatabaseSnapshotInspectResult>(inspectionSuccess())
    const inspectA = vi.fn(() => heldInspect.promise)
    const fixtureA = mountSettings({ inspect: inspectA })
    let preparationA: Promise<ExitResult> | undefined
    let fixtureB: ReturnType<typeof mountSettings> | undefined

    try {
      const ownerA = requireSnapshotExitOwner(fixtureA.wrapper.vm)
      await clickButton(fixtureA.wrapper, 'database-snapshot-inspect')
      preparationA = ownerA.prepareExit('unmount-A')
      expect(await observeSettlement(preparationA)).toEqual({ state: 'pending' })
      fixtureA.cleanup()
      await expect(ownerA.prepareExit('unmount-after-end')).resolves.toEqual({
        ok: false,
        code: 'EXIT_OWNER_ENDED',
      })

      const manifestB = snapshotManifest(91, '2026-10-11T07:20:00.000Z')
      const inspectB = vi.fn(async (): Promise<DatabaseSnapshotInspectResult> => inspectionSuccess(manifestB))
      fixtureB = mountSettings({ inspect: inspectB })
      const ownerB = requireSnapshotExitOwner(fixtureB.wrapper.vm)
      const triggerB = button(fixtureB.wrapper, 'database-snapshot-inspect')
      triggerB.focus()
      await clickButton(fixtureB.wrapper, 'database-snapshot-inspect')
      await flushPromises()
      await clickButton(fixtureB.wrapper, 'database-snapshot-view-details')
      await flushPromises()
      const dialogB = modalDialog()
      if (!dialogB) throw new Error('Expected independent owner B inspection dialog')
      expect(dialogB.textContent).toContain('架构版本 91')
      expect(fixtureB.appRoot.hasAttribute('inert')).toBe(true)
      requiredButton(
        dialogB.querySelector('[data-testid="database-snapshot-dialog-close"]'),
        'owner B inspection close',
      ).click()
      await flushPromises()
      expect(modalDialog()).toBeNull()
      expect(fixtureB.appRoot.hasAttribute('inert')).toBe(false)
      expect(document.activeElement).toBe(button(fixtureB.wrapper, 'database-snapshot-view-details'))
      expect(fixtureB.wrapper.get('[data-testid="database-snapshot-summary"]').attributes('data-created-at'))
        .toBe(manifestB.createdAt)
      await expect(ownerB.prepareExit('owner-B-complete')).resolves.toEqual({ ok: true })
      await expect(ownerB.commitExit('owner-B-complete')).resolves.toEqual({ ok: true })
      expect(inspectB).toHaveBeenCalledTimes(1)

      const outsideButton = document.createElement('button')
      outsideButton.type = 'button'
      document.body.appendChild(outsideButton)
      mountedCleanups.push(() => outsideButton.remove())
      outsideButton.focus()
      expect(document.activeElement).toBe(outsideButton)

      heldInspect.resolve(inspectionSuccess(snapshotManifest(37, '2026-10-12T07:20:00.000Z')))
      await flushPromises()
      if (!preparationA) throw new Error('Expected owner A to have a pending exit preparation')
      const lateResult = await preparationA
      expect(lateResult.ok).toBe(false)
      expect(inspectA).toHaveBeenCalledTimes(1)
      expect(modalDialog()).toBeNull()
      expect(fixtureB.appRoot.hasAttribute('inert')).toBe(false)
      expect(fixtureB.wrapper.get('[data-testid="database-snapshot-summary"]').attributes('data-created-at'))
        .toBe(manifestB.createdAt)
      expect(document.activeElement).toBe(outsideButton)
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      outsideButton.dispatchEvent(escape)
      expect(escape.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(outsideButton)
    } finally {
      fixtureA.cleanup()
      fixtureB?.cleanup()
    }
  })
})
