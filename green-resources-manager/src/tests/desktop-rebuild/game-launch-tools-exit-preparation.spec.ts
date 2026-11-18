import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import GameLaunchToolsSettings from '../../components/settings/GameLaunchToolsSettings.vue'
import FunConfirmDialog from '../../fun-ui/feedback/ConfirmDialog/FunConfirmDialog.vue'
import confirmService from '../../utils/ConfirmService'
import type { GameLaunchTools, GameLaunchToolsV1, GameLaunchToolsV2 } from '../../types/gameLaunchTools'

type SaveResult = boolean | { ok: boolean; reason?: string; code?: string }
type ExitResult = { ok: true } | { ok: false; code: string }
type SaveOptions = { replaceInvalidRegistry?: boolean }
type SaveCallback = (registry: GameLaunchTools | null, options?: SaveOptions) => Promise<SaveResult>
type ExitApi = {
  prepareExit(attemptId: string): Promise<ExitResult>
  commitExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
  release(): void
  drained: Promise<void>
  isSettled(): boolean
}

interface OwnedDeferred {
  label: string
  release(): void
  drained: Promise<void>
  isSettled(): boolean
}

interface CallerHarness {
  owner: string
  host: HTMLDivElement
  wrapper: VueWrapper<any>
  committed: unknown
  saveCalls: Array<GameLaunchTools | null>
  saveOptions: Array<SaveOptions | undefined>
  responses: Array<() => Promise<unknown>>
  isMounted: boolean
  dialogLabel: string
}

interface ObservedPromise<T> {
  promise: Promise<T>
  state: {
    status: 'pending' | 'fulfilled' | 'rejected'
    value?: T
    reason?: unknown
  }
}

const PROFILE_ID = 'tool-existing-1'
const INITIAL_PROFILE = {
  id: PROFILE_ID,
  label: 'Existing KRKR tool',
  kind: 'krkr' as const,
  executablePath: 'S:/synthetic/original tools/krkr.exe',
}

const INITIAL_REGISTRY: GameLaunchToolsV1 = {
  version: 1,
  profiles: [{ ...INITIAL_PROFILE }],
}

const EXPECTED_BOOLEAN_SAVE: GameLaunchToolsV1 = {
  version: 1,
  profiles: [{
    id: 'tool-existing-1',
    label: 'Boolean accepted title',
    kind: 'krkr',
    executablePath: 'S:/synthetic/accepted program/boolean-player.exe',
  }],
}

const EXPECTED_FALSE_DRAFT: GameLaunchToolsV1 = {
  version: 1,
  profiles: [{
    id: 'tool-existing-1',
    label: 'False result draft',
    kind: 'krkr',
    executablePath: 'S:/synthetic/false result/retained.exe',
  }],
}

const EXPECTED_REJECTED_DRAFT: GameLaunchToolsV1 = {
  version: 1,
  profiles: [{
    id: 'tool-existing-1',
    label: 'Rejected result draft',
    kind: 'krkr',
    executablePath: 'S:/synthetic/rejected result/retained.exe',
  }],
}

const EXPECTED_REJECT_RETRY: GameLaunchToolsV1 = {
  version: 1,
  profiles: [{
    id: 'tool-existing-1',
    label: 'Rejected result draft',
    kind: 'krkr',
    executablePath: 'S:/synthetic/rejected result/retained.exe',
  }],
}

const EXPECTED_EXIT_RETRY: GameLaunchToolsV1 = {
  version: 1,
  profiles: [{
    id: 'tool-existing-1',
    label: 'Explicit retry candidate',
    kind: 'krkr',
    executablePath: 'S:/synthetic/exit retry/final.exe',
  }],
}

const ownedCallers: CallerHarness[] = []
const ownedDeferreds: OwnedDeferred[] = []
const ownedPublicOperations: Array<{ label: string; drained: Promise<void> }> = []

let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalConfirmComponent: unknown = null
let originalConfirmInitialized = false
let ownedConfirmHost: HTMLDivElement | null = null
let ownedConfirmWrapper: VueWrapper<any> | null = null
let ownedConfirmComponent: unknown = null
let previousFocusTarget: HTMLElement | null = null

function cloneValue<T>(value: T): T {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) throw new Error('The owned fixture must be JSON-compatible.')
  return JSON.parse(serialized) as T
}

function cloneRegistry(value: GameLaunchTools | null): GameLaunchTools | null {
  return value === null ? null : cloneValue(value)
}

function isAcceptedByCaller(value: unknown): boolean {
  return value === true
    || (typeof value === 'object' && value !== null && Reflect.get(value, 'ok') === true)
}

function createDeferred<T>(label: string, fallback: () => T): Deferred<T> {
  let settled = false
  let releaseCalled = false
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const drained = promise.then(() => undefined, () => undefined)
  const resolve = (value: T) => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason: unknown) => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }
  const release = () => {
    if (settled || releaseCalled) return
    releaseCalled = true
    try {
      resolve(fallback())
    } catch (error) {
      reject(error)
    }
  }
  const isSettled = () => settled
  ownedDeferreds.push({ label, release, drained, isSettled })
  return { promise, resolve, reject, release, drained, isSettled }
}

function observePromise<T>(label: string, promise: Promise<T>): ObservedPromise<T> {
  const state: ObservedPromise<T>['state'] = { status: 'pending' }
  const drained = promise.then(
    value => {
      state.status = 'fulfilled'
      state.value = value
    },
    reason => {
      state.status = 'rejected'
      state.reason = reason
    },
  )
  ownedPublicOperations.push({ label, drained })
  return { promise, state }
}

function expectExitApi(caller: CallerHarness): ExitApi {
  // This is only the approved public contract's type view. Calls below use the
  // real Vue public instance; no lifecycle API or owner is mocked here.
  const publicInstance = caller.wrapper.vm as unknown as Record<string, unknown>
  for (const method of ['prepareExit', 'commitExit', 'abortExit']) {
    expect(typeof Reflect.get(publicInstance, method), 'real component public method: ' + method)
      .toBe('function')
  }
  return publicInstance as unknown as ExitApi
}

function createCaller(owner: string, initialRegistry: unknown = INITIAL_REGISTRY): CallerHarness {
  const host = document.createElement('div')
  host.dataset.testOwner = 'game-launch-tools-' + owner
  document.body.appendChild(host)

  let caller!: CallerHarness
  const onSave: SaveCallback = async (registry, options) => {
    caller.saveCalls.push(cloneRegistry(registry))
    caller.saveOptions.push(options === undefined ? undefined : { ...options })
    const response = caller.responses.shift()
    const result = await (response ? response() : Promise.resolve(true))
    if (isAcceptedByCaller(result)) {
      caller.committed = cloneRegistry(registry)
      if (caller.isMounted) {
        await caller.wrapper.setProps({ registry: cloneRegistry(registry) })
      }
    }
    return result as SaveResult
  }

  const wrapper = mount(GameLaunchToolsSettings, {
    attachTo: host,
    props: {
      registry: cloneValue(initialRegistry),
      onSave,
    },
  })

  caller = {
    owner,
    host,
    wrapper,
    committed: cloneValue(initialRegistry),
    saveCalls: [],
    saveOptions: [],
    responses: [],
    isMounted: true,
    dialogLabel: INITIAL_PROFILE.label,
  }
  ownedCallers.push(caller)
  return caller
}

function requireElement<T extends Element>(root: ParentNode, selector: string, description: string): T {
  const element = root.querySelector<T>(selector)
  if (!element) throw new Error('Expected owned DOM element was not rendered: ' + description)
  return element
}

function createCallerFocusAnchor(caller: CallerHarness, description: string): HTMLButtonElement {
  const anchor = document.createElement('button')
  anchor.type = 'button'
  anchor.tabIndex = 0
  anchor.setAttribute('data-testid', 'launch-tools-parent-focus-anchor')
  anchor.textContent = description
  caller.host.appendChild(anchor)
  return anchor
}

function dialogFor(caller: CallerHarness): HTMLElement {
  const roots = Array.from(document.body.querySelectorAll<HTMLElement>('.game-launch-tools-dialog-host'))
  const root = roots.find((candidate) => {
    const name = candidate.querySelector<HTMLInputElement>('[data-testid="launch-tool-name"]')
    return name?.value === caller.dialogLabel
  })
  if (!root) throw new Error('The real editor dialog was not rendered for ' + caller.owner)
  return root
}

function setTextInput(input: HTMLInputElement, value: string): void {
  input.focus()
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

async function setAdapterSelect(root: ParentNode, value: string): Promise<void> {
  const select = requireElement<HTMLSelectElement>(root, '[data-testid="launch-tool-adapter"]', 'adapter select')
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await flushUi()
}

async function flushUi(): Promise<void> {
  await flushPromises()
  await nextTick()
  await Promise.resolve()
  await flushPromises()
  await nextTick()
}

async function editExistingTool(
  caller: CallerHarness,
  label: string,
  executablePath: string,
): Promise<HTMLElement> {
  const existingRow = requireElement<HTMLElement>(
    caller.host,
    '[data-profile-id="' + PROFILE_ID + '"]',
    'existing tool row',
  )
  const existingLabel = requireElement<HTMLElement>(existingRow, 'strong', 'existing tool label').textContent
  if (existingLabel === null) throw new Error('The existing tool row did not expose its saved label')
  caller.dialogLabel = existingLabel

  const editButton = requireElement<HTMLButtonElement>(
    caller.host,
    '[data-testid="launch-tools-edit-' + PROFILE_ID + '"]',
    'existing tool edit button',
  )
  expect(editButton.disabled).toBe(false)
  editButton.click()
  await flushUi()

  const dialog = dialogFor(caller)
  const nameInput = requireElement<HTMLInputElement>(dialog, '[data-testid="launch-tool-name"]', 'name input')
  const pathInput = requireElement<HTMLInputElement>(dialog, '[data-testid="launch-tool-path"]', 'path input')
  setTextInput(nameInput, label)
  caller.dialogLabel = label
  setTextInput(pathInput, executablePath)
  await flushUi()
  return dialogFor(caller)
}

async function clickEditorSave(caller: CallerHarness): Promise<void> {
  const button = requireElement<HTMLButtonElement>(
    dialogFor(caller),
    '[data-testid="launch-tool-save"]',
    'explicit editor save button',
  )
  button.click()
  await flushUi()
}

function clickEditorCancel(caller: CallerHarness): void {
  const button = requireElement<HTMLButtonElement>(
    dialogFor(caller),
    '[data-testid="launch-tool-cancel"]',
    'editor cancel button',
  )
  button.click()
}

async function resolveAndDrain<T>(deferred: Deferred<T>, value: T): Promise<void> {
  deferred.resolve(value)
  await deferred.drained
  await flushUi()
}

async function rejectAndDrain<T>(deferred: Deferred<T>, reason: unknown): Promise<void> {
  deferred.reject(reason)
  await deferred.drained
  await flushUi()
}

function unmountCaller(caller: CallerHarness): void {
  if (!caller.isMounted) return
  caller.isMounted = false
  caller.wrapper.unmount()
  caller.host.remove()
}

function installExecutablePicker(responses: Array<() => Promise<unknown>>) {
  const api = {
    selectExecutableFile: vi.fn(() => {
      const response = responses.shift()
      return (response ? response() : Promise.resolve(null)) as Promise<string | null>
    }),
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
  return api
}

function mountOwnedConfirmDialog(): void {
  ownedConfirmHost = document.createElement('div')
  ownedConfirmHost.dataset.testOwner = 'game-launch-tools-confirm-dialog'
  document.body.appendChild(ownedConfirmHost)
  ownedConfirmWrapper = mount(FunConfirmDialog, { attachTo: ownedConfirmHost })
  ownedConfirmComponent = ownedConfirmWrapper.vm
  confirmService.init(ownedConfirmComponent)
}

function callPrepare(api: ExitApi, label: string, attemptId: string): ObservedPromise<ExitResult> {
  return observePromise(label, api.prepareExit(attemptId))
}

function callCommit(api: ExitApi, label: string, attemptId: string): ObservedPromise<ExitResult> {
  return observePromise(label, api.commitExit(attemptId))
}

async function expectEndedOwner(api: ExitApi, label: string, attemptId: string): Promise<void> {
  await expect(callPrepare(api, label + ' prepare', attemptId).promise)
    .resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
  await expect(callCommit(api, label + ' commit', attemptId).promise)
    .resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
  expect(api.abortExit(attemptId)).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
}

function restoreOwnDescriptor(target: object, key: PropertyKey, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(target, key, descriptor)
  else Reflect.deleteProperty(target, key)
}

interface CleanupFailure {
  label: string
  error: unknown
}

interface OwnedCleanupOperation {
  label: string
  drained: Promise<void>
}

const CLEANUP_DRAIN_DEADLINE_MS = 1000

async function attemptCleanupStep(
  failures: CleanupFailure[],
  label: string,
  action: () => unknown,
): Promise<void> {
  try {
    await action()
  } catch (error) {
    failures.push({ label, error })
  }
}

function describeCleanupError(error: unknown): string {
  if (error instanceof Error) return error.message
  try {
    return String(error)
  } catch {
    return 'Unknown cleanup error'
  }
}

async function waitForCleanupDeadline<T>(
  operation: Promise<T>,
  deadlineAt: number,
  pendingLabel: () => string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const settled = operation.then(
    value => ({ kind: 'completed' as const, value }),
    error => ({ kind: 'failed' as const, error }),
  )
  const timeoutMs = deadlineAt - Date.now()
  const timeoutMessage = () => (
    'GameLaunchTools cleanup deadline reached ('
    + CLEANUP_DRAIN_DEADLINE_MS
    + 'ms total) while waiting for: '
    + pendingLabel()
  )

  try {
    if (timeoutMs <= 0) throw new Error(timeoutMessage())
    const timeout = new Promise<{ kind: 'timeout' }>(resolve => {
      timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs)
    })
    const outcome = await Promise.race([settled, timeout])
    if (outcome.kind === 'timeout') throw new Error(timeoutMessage())
    if (outcome.kind === 'failed') throw outcome.error
    return outcome.value
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function drainOwnedCleanupOperations(
  operations: OwnedCleanupOperation[],
  deadlineAt: number,
): Promise<void> {
  const pending = new Set(operations)
  const drainResults = Promise.all(operations.map(operation => operation.drained.then(
    () => {
      pending.delete(operation)
      return undefined
    },
    error => {
      pending.delete(operation)
      return { label: operation.label, error }
    },
  )))

  const drainAndFlush = async () => {
    const results = await drainResults
    const failures = results.filter(
      (result): result is { label: string; error: unknown } => result !== undefined,
    )
    if (failures.length > 0) {
      const details = failures
        .map(failure => failure.label + ': ' + describeCleanupError(failure.error))
        .join('; ')
      throw new Error('Owned cleanup operation drain failed: ' + details)
    }
    await flushUi()
  }

  await waitForCleanupDeadline(drainAndFlush(), deadlineAt, () => {
    const labels = Array.from(pending, operation => operation.label)
    return labels.length > 0 ? labels.join(', ') : 'the UI flush'
  })
}

beforeEach(() => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalConfirmComponent = confirmService.confirmComponent
  originalConfirmInitialized = confirmService.isInitialized
  previousFocusTarget = document.activeElement instanceof HTMLElement ? document.activeElement : null
})

afterEach(async () => {
  const cleanupDeadlineAt = Date.now() + CLEANUP_DRAIN_DEADLINE_MS
  const cleanupFailures: CleanupFailure[] = []

  const cancelButton = ownedConfirmHost?.querySelector<HTMLButtonElement>('.fun-confirm__button--cancel')
  await attemptCleanupStep(cleanupFailures, 'confirm dialog cancel click', () => cancelButton?.click())
  await attemptCleanupStep(
    cleanupFailures,
    'UI flush after confirm cancellation',
    () => waitForCleanupDeadline(flushUi(), cleanupDeadlineAt, () => 'confirm cancellation UI flush'),
  )

  for (const caller of [...ownedCallers].reverse()) {
    await attemptCleanupStep(cleanupFailures, 'caller ' + caller.owner + ' unmount', () => unmountCaller(caller))
    await attemptCleanupStep(cleanupFailures, 'caller ' + caller.owner + ' host removal', () => caller.host.remove())
    const callerIndex = ownedCallers.indexOf(caller)
    if (callerIndex !== -1) ownedCallers.splice(callerIndex, 1)
  }

  await attemptCleanupStep(cleanupFailures, 'Escape cancellation dispatch', () => {
    const cleanupEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.dispatchEvent(cleanupEscape)
  })

  const deferreds = [...ownedDeferreds]
  for (const deferred of deferreds) {
    await attemptCleanupStep(cleanupFailures, 'deferred ' + deferred.label + ' release', () => deferred.release())
    await attemptCleanupStep(cleanupFailures, 'deferred ' + deferred.label + ' settlement check', () => {
      if (!deferred.isSettled()) {
        throw new Error('Owned deferred did not settle during cleanup: ' + deferred.label)
      }
    })
  }

  const publicOperations = [...ownedPublicOperations]
  const operations: OwnedCleanupOperation[] = [
    ...deferreds.map(deferred => ({ label: 'deferred ' + deferred.label, drained: deferred.drained })),
    ...publicOperations.map(operation => ({ label: 'public operation ' + operation.label, drained: operation.drained })),
  ]
  await attemptCleanupStep(
    cleanupFailures,
    'owned operation drain and UI flush',
    () => drainOwnedCleanupOperations(operations, cleanupDeadlineAt),
  )

  for (const deferred of deferreds) {
    const deferredIndex = ownedDeferreds.indexOf(deferred)
    if (deferredIndex !== -1) ownedDeferreds.splice(deferredIndex, 1)
  }
  for (const operation of publicOperations) {
    const operationIndex = ownedPublicOperations.indexOf(operation)
    if (operationIndex !== -1) ownedPublicOperations.splice(operationIndex, 1)
  }

  await attemptCleanupStep(cleanupFailures, 'owned ConfirmService release', () => {
    if (ownedConfirmComponent && confirmService.confirmComponent === ownedConfirmComponent) {
      confirmService.release(ownedConfirmComponent)
    }
  })
  await attemptCleanupStep(cleanupFailures, 'original ConfirmService restoration', () => {
    if (originalConfirmInitialized && originalConfirmComponent) {
      confirmService.init(originalConfirmComponent)
    }
  })

  const confirmWrapper = ownedConfirmWrapper
  const confirmHost = ownedConfirmHost
  await attemptCleanupStep(cleanupFailures, 'confirm dialog unmount', () => confirmWrapper?.unmount())
  await attemptCleanupStep(cleanupFailures, 'confirm host removal', () => confirmHost?.remove())
  ownedConfirmWrapper = null
  ownedConfirmHost = null
  ownedConfirmComponent = null

  await attemptCleanupStep(cleanupFailures, 'window.electronAPI descriptor restoration', () => {
    restoreOwnDescriptor(window, 'electronAPI', originalElectronApiDescriptor)
    originalElectronApiDescriptor = undefined
  })
  await attemptCleanupStep(cleanupFailures, 'previous focus restoration', () => {
    const focusTarget = previousFocusTarget
    previousFocusTarget = null
    if (focusTarget?.isConnected) focusTarget.focus()
  })
  await attemptCleanupStep(cleanupFailures, 'Vitest mock restoration', () => vi.restoreAllMocks())

  if (cleanupFailures.length > 0) {
    const details = cleanupFailures
      .map(failure => failure.label + ': ' + describeCleanupError(failure.error))
      .join('; ')
    throw new Error('GameLaunchTools fixture cleanup failed: ' + details)
  }
})

describe('GameLaunchToolsSettings public exit preparation', () => {
  it('keeps real live save, rejection, retry, and cancel behavior independent of the exit API', async () => {
    const heldBoolean = createDeferred<unknown>('live boolean save', () => false)
    const heldRejection = createDeferred<unknown>('live rejected save', () => false)
    const caller = createCaller('live-control')
    caller.responses.push(
      () => heldBoolean.promise,
      () => Promise.resolve(false),
      () => Promise.resolve({ ok: true }),
      () => heldRejection.promise,
      () => Promise.resolve(true),
    )

    const canceledDraft = await editExistingTool(
      caller,
      'Unconfirmed canceled title',
      'S:/synthetic/canceled edit/never-saved.exe',
    )
    clickEditorCancel(caller)
    await flushUi()
    expect(caller.saveCalls).toEqual([])
    expect(caller.committed).toEqual(INITIAL_REGISTRY)
    expect(canceledDraft.isConnected).toBe(false)

    const firstDialog = await editExistingTool(
      caller,
      'Boolean accepted title',
      'S:/synthetic/accepted program/boolean-player.exe',
    )
    await clickEditorSave(caller)
    expect(caller.saveCalls).toHaveLength(1)
    expect(caller.saveCalls).toEqual([EXPECTED_BOOLEAN_SAVE])
    expect(caller.committed).toEqual(INITIAL_REGISTRY)
    expect(firstDialog.querySelector('[data-testid="launch-tool-save"]')?.textContent)
      .toContain('正在保存')

    await resolveAndDrain(heldBoolean, true)
    expect(caller.committed).toEqual(EXPECTED_BOOLEAN_SAVE)
    expect(caller.saveCalls).toEqual([EXPECTED_BOOLEAN_SAVE])
    expect(caller.host.querySelector('[data-testid="launch-tools-list"]')?.textContent)
      .toContain('S:/synthetic/accepted program/boolean-player.exe')

    const falseDialog = await editExistingTool(
      caller,
      'False result draft',
      'S:/synthetic/false result/retained.exe',
    )
    await clickEditorSave(caller)
    expect(caller.committed).toEqual(EXPECTED_BOOLEAN_SAVE)
    expect(caller.saveCalls).toEqual([EXPECTED_BOOLEAN_SAVE, EXPECTED_FALSE_DRAFT])
    expect(falseDialog.querySelector('[role="alert"]')?.textContent).toContain('保存失败')
    expect(requireElement<HTMLInputElement>(falseDialog, '[data-testid="launch-tool-name"]', 'retained name')
      .value).toBe('False result draft')
    expect(requireElement<HTMLInputElement>(falseDialog, '[data-testid="launch-tool-path"]', 'retained path')
      .value).toBe('S:/synthetic/false result/retained.exe')

    await clickEditorSave(caller)
    expect(caller.committed).toEqual(EXPECTED_FALSE_DRAFT)
    expect(caller.saveCalls).toEqual([
      EXPECTED_BOOLEAN_SAVE,
      EXPECTED_FALSE_DRAFT,
      EXPECTED_FALSE_DRAFT,
    ])

    const rejectedDialog = await editExistingTool(
      caller,
      'Rejected result draft',
      'S:/synthetic/rejected result/retained.exe',
    )
    await clickEditorSave(caller)
    expect(caller.committed).toEqual(EXPECTED_FALSE_DRAFT)
    expect(caller.saveCalls).toEqual([
      EXPECTED_BOOLEAN_SAVE,
      EXPECTED_FALSE_DRAFT,
      EXPECTED_FALSE_DRAFT,
      EXPECTED_REJECTED_DRAFT,
    ])
    await rejectAndDrain(heldRejection, new Error('owned live save rejection'))
    expect(caller.committed).toEqual(EXPECTED_FALSE_DRAFT)
    expect(rejectedDialog.querySelector('[role="alert"]')?.textContent).toContain('保存失败')
    expect(requireElement<HTMLInputElement>(rejectedDialog, '[data-testid="launch-tool-name"]', 'rejected name')
      .value).toBe('Rejected result draft')
    expect(requireElement<HTMLInputElement>(rejectedDialog, '[data-testid="launch-tool-path"]', 'rejected path')
      .value).toBe('S:/synthetic/rejected result/retained.exe')

    await clickEditorSave(caller)
    expect(caller.committed).toEqual(EXPECTED_REJECT_RETRY)
    expect(caller.saveCalls).toEqual([
      EXPECTED_BOOLEAN_SAVE,
      EXPECTED_FALSE_DRAFT,
      EXPECTED_FALSE_DRAFT,
      EXPECTED_REJECTED_DRAFT,
      EXPECTED_REJECT_RETRY,
    ])
    const savedIds = caller.saveCalls.map(candidate => candidate?.profiles.map(profile => profile.id) ?? [])
    expect(savedIds).toEqual([
      [PROFILE_ID],
      [PROFILE_ID],
      [PROFILE_ID],
      [PROFILE_ID],
      [PROFILE_ID],
    ])
    expect(new Set(savedIds.flat()).size).toBe(1)
  })

  it('keeps a declined V2 adapter candidate uncommitted, then waits for the accepted V2 save before exit commit', async () => {
    const heldAcceptedV2 = createDeferred<unknown>('accepted V2 adapter save', () => true)
    const caller = createCaller('v2-adapter-exit')
    caller.responses.push(
      () => Promise.resolve(false),
      () => heldAcceptedV2.promise,
    )
    const expectedV2: GameLaunchToolsV2 = {
      version: 2,
      profiles: [{
        id: PROFILE_ID,
        label: 'Explicit KRKR adapter',
        kind: 'krkr',
        executablePath: 'S:/synthetic/explicit adapter/krkr.exe',
        adapterId: 'krkrz-1.4.0r2',
      }],
    }

    const dialog = await editExistingTool(
      caller,
      'Explicit KRKR adapter',
      'S:/synthetic/explicit adapter/krkr.exe',
    )
    await setAdapterSelect(dialog, 'krkrz-1.4.0r2')
    await clickEditorSave(caller)
    expect(caller.saveCalls).toEqual([expectedV2])
    expect(caller.committed).toEqual(INITIAL_REGISTRY)
    expect(dialogFor(caller).querySelector('[role="alert"]')?.textContent).toContain('保存失败')

    const api = expectExitApi(caller)
    await clickEditorSave(caller)
    expect(caller.saveCalls).toEqual([expectedV2, expectedV2])
    expect(caller.committed).toEqual(INITIAL_REGISTRY)

    const preparation = callPrepare(api, 'V2 adapter save preparation', 'v2-adapter-save')
    expect(preparation.state.status).toBe('pending')
    await resolveAndDrain(heldAcceptedV2, true)
    await expect(preparation.promise).resolves.toEqual({ ok: true })
    expect(caller.committed).toEqual(expectedV2)

    await expect(callCommit(api, 'V2 adapter commit', 'v2-adapter-save').promise)
      .resolves.toEqual({ ok: true })
  })

  it('waits for an explicit save, coalesces preparation, fails closed, and retries only after abort', async () => {
    const falseResult = createDeferred<unknown>('exit save false', () => false)
    const rejectedResult = createDeferred<unknown>('exit save rejected', () => false)
    const malformedResult = createDeferred<unknown>('exit save malformed', () => false)
    const retryResult = createDeferred<unknown>('exit save retry', () => false)
    const caller = createCaller('exit-save')
    caller.responses.push(
      () => falseResult.promise,
      () => rejectedResult.promise,
      () => malformedResult.promise,
      () => retryResult.promise,
    )

    await editExistingTool(
      caller,
      'Explicit retry candidate',
      'S:/synthetic/exit retry/final.exe',
    )
    let api: ExitApi | null = null

    const failedAttempts = [
      {
        id: 'launch-save-false',
        deferred: falseResult,
        finish: () => falseResult.resolve(false),
      },
      {
        id: 'launch-save-rejected',
        deferred: rejectedResult,
        finish: () => rejectedResult.reject(new Error('owned save rejection')),
      },
      {
        id: 'launch-save-malformed',
        deferred: malformedResult,
        finish: () => malformedResult.resolve({ ok: 'yes' } as unknown as SaveResult),
      },
    ]

    for (let index = 0; index < failedAttempts.length; index += 1) {
      const attempt = failedAttempts[index]
      await clickEditorSave(caller)
      expect(caller.saveCalls).toHaveLength(index + 1)
      expect(caller.saveCalls[index]).toEqual(EXPECTED_EXIT_RETRY)
      expect(caller.committed).toEqual(INITIAL_REGISTRY)
      if (!api) api = expectExitApi(caller)
      if (index === 0) {
        expect((await callPrepare(api, 'empty attempt ID', '').promise).ok).toBe(false)
        expect((await callPrepare(api, 'overlong attempt ID', 'x'.repeat(129)).promise).ok).toBe(false)
      }

      const preparation = callPrepare(api, attempt.id + ' prepare', attempt.id)
      const samePreparation = api.prepareExit(attempt.id)
      expect(samePreparation).toBe(preparation.promise)
      expect(preparation.state.status).toBe('pending')
      await expect(callPrepare(api, attempt.id + ' competing ID', attempt.id + '-other').promise)
        .resolves.toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      const earlyCommit = await callCommit(api, attempt.id + ' early commit', attempt.id).promise
      expect(earlyCommit.ok).toBe(false)
      expect(preparation.state.status).toBe('pending')

      if (index === 0) {
        expect(requireElement<HTMLButtonElement>(caller.host, '[data-testid="launch-tools-add"]', 'add control')
          .disabled).toBe(true)
        expect(requireElement<HTMLButtonElement>(caller.host, '[data-testid="launch-tools-edit-' + PROFILE_ID + '"]', 'edit control')
          .disabled).toBe(true)
        expect(requireElement<HTMLInputElement>(dialogFor(caller), '[data-testid="launch-tool-name"]', 'pending name')
          .disabled).toBe(true)
        expect(requireElement<HTMLButtonElement>(dialogFor(caller), '[data-testid="launch-tool-save"]', 'pending submit')
          .disabled).toBe(true)
      }

      attempt.finish()
      await attempt.deferred.drained
      await flushUi()
      await expect(preparation.promise)
        .resolves.toEqual({ ok: false, code: 'SAVE_FAILED' })
      expect(caller.committed).toEqual(INITIAL_REGISTRY)
      expect(dialogFor(caller).querySelector('[role="alert"]')?.textContent).toContain('保存失败')
      expect(requireElement<HTMLInputElement>(dialogFor(caller), '[data-testid="launch-tool-name"]', 'failed draft name')
        .value).toBe('Explicit retry candidate')
      expect(requireElement<HTMLInputElement>(dialogFor(caller), '[data-testid="launch-tool-path"]', 'failed draft path')
        .value).toBe('S:/synthetic/exit retry/final.exe')

      const failedCommit = await callCommit(api, attempt.id + ' failed commit', attempt.id).promise
      expect(failedCommit.ok).toBe(false)
      await expect(callPrepare(api, attempt.id + ' failed lease remains held', attempt.id + '-blocked').promise)
        .resolves.toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(api.abortExit(attempt.id)).toEqual({ ok: true })
      await expect(callPrepare(api, attempt.id + ' retired ID', attempt.id).promise)
        .resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(requireElement<HTMLInputElement>(dialogFor(caller), '[data-testid="launch-tool-name"]', 'draft after abort')
        .value).toBe('Explicit retry candidate')
      expect(caller.committed).toEqual(INITIAL_REGISTRY)
    }

    const savedApi = api
    if (!savedApi) throw new Error('The real exit API was not inspected after the held save began.')
    await clickEditorSave(caller)
    expect(caller.saveCalls).toHaveLength(4)
    const retryPrepare = callPrepare(savedApi, 'launch save retry prepare', 'launch-save-retry')
    expect(retryPrepare.state.status).toBe('pending')
    await resolveAndDrain(retryResult, true)
    await expect(retryPrepare.promise).resolves.toEqual({ ok: true })
    expect(caller.committed).toEqual(EXPECTED_EXIT_RETRY)
    expect(caller.saveCalls).toEqual([
      EXPECTED_EXIT_RETRY,
      EXPECTED_EXIT_RETRY,
      EXPECTED_EXIT_RETRY,
      EXPECTED_EXIT_RETRY,
    ])

    await expect(callCommit(savedApi, 'launch save retry commit', 'launch-save-retry').promise)
      .resolves.toEqual({ ok: true })
    await expectEndedOwner(savedApi, 'committed owner original ID', 'launch-save-retry')
    await expectEndedOwner(savedApi, 'committed owner new ID', 'launch-save-after-commit')

    const invalidRegistry = { version: 999, profiles: [] }
    const repairResponse = createDeferred<unknown>('confirmed repair save', () => false)
    const repairCaller = createCaller('confirmed-repair', invalidRegistry)
    repairCaller.responses.push(() => repairResponse.promise)
    mountOwnedConfirmDialog()

    const repairButton = requireElement<HTMLButtonElement>(
      repairCaller.host,
      '[data-testid="launch-tools-repair"]',
      'repair button',
    )
    repairButton.click()
    await flushUi()
    expect(ownedConfirmHost?.querySelector('.fun-confirm-overlay')?.textContent).toContain('重置启动工具配置')
    expect(repairCaller.saveCalls).toEqual([])
    requireElement<HTMLButtonElement>(ownedConfirmHost as HTMLDivElement, '.fun-confirm__button--cancel', 'real repair cancel')
      .click()
    await flushUi()
    expect(repairCaller.saveCalls).toEqual([])
    expect(repairCaller.committed).toEqual(invalidRegistry)

    const repairApi = expectExitApi(repairCaller)

    requireElement<HTMLButtonElement>(repairCaller.host, '[data-testid="launch-tools-repair"]', 'repair retry')
      .click()
    await flushUi()
    expect(repairCaller.saveCalls).toEqual([])
    requireElement<HTMLButtonElement>(ownedConfirmHost as HTMLDivElement, '.fun-confirm__button--confirm', 'real repair confirm')
      .click()
    await flushUi()
    expect(repairCaller.saveCalls).toEqual([null])
    expect(repairCaller.saveOptions).toEqual([{ replaceInvalidRegistry: true }])
    expect(repairCaller.committed).toEqual(invalidRegistry)

    const repairPrepare = callPrepare(repairApi, 'confirmed repair waits for save', 'repair-confirmed-save')
    expect(repairPrepare.state.status).toBe('pending')
    expect(requireElement<HTMLButtonElement>(repairCaller.host, '[data-testid="launch-tools-repair"]', 'pending repair')
      .disabled).toBe(true)

    await resolveAndDrain(repairResponse, { ok: true })
    await expect(repairPrepare.promise).resolves.toEqual({ ok: true })
    expect(repairCaller.committed).toBeNull()
    await expect(callCommit(repairApi, 'confirmed repair commit', 'repair-confirmed-save').promise)
      .resolves.toEqual({ ok: true })
    expect(repairCaller.saveCalls).toEqual([null])
  })

  it('does not save an unconfirmed draft, waits for the real picker, and preserves it across abort', async () => {
    const selectedPath = createDeferred<unknown>('held executable selection', () => null)
    const canceledSelection = createDeferred<unknown>('canceled executable selection', () => null)
    const emptySelection = createDeferred<unknown>('empty executable selection', () => null)
    const rejectedSelection = createDeferred<unknown>('rejected executable selection', () => null)
    const pickerResponses = [
      () => selectedPath.promise,
      () => canceledSelection.promise,
      () => emptySelection.promise,
      () => rejectedSelection.promise,
    ]
    const picker = installExecutablePicker(pickerResponses)
    const caller = createCaller('draft-and-picker')
    const dialog = await editExistingTool(
      caller,
      'Unsaved browse draft',
      'S:/synthetic/typed path/original.exe',
    )
    const browse = requireElement<HTMLButtonElement>(dialog, '[data-testid="launch-tool-browse"]', 'browse button')
    browse.click()
    await flushUi()
    expect(picker.selectExecutableFile).toHaveBeenCalledTimes(1)
    expect(picker.selectExecutableFile.mock.calls).toEqual([[]])
    expect(caller.saveCalls).toEqual([])
    expect(caller.committed).toEqual(INITIAL_REGISTRY)

    const api = expectExitApi(caller)
    const preparation = callPrepare(api, 'held browse prepare', 'launch-browse-held')
    expect(preparation.state.status).toBe('pending')
    expect(caller.saveCalls).toEqual([])
    await resolveAndDrain(selectedPath, 'S:/synthetic/selected folder/owned-player.exe')
    await expect(preparation.promise).resolves.toEqual({ ok: true })
    expect(caller.saveCalls).toEqual([])
    expect(caller.committed).toEqual(INITIAL_REGISTRY)
    expect(requireElement<HTMLInputElement>(dialogFor(caller), '[data-testid="launch-tool-name"]', 'unsaved name')
      .value).toBe('Unsaved browse draft')
    expect(requireElement<HTMLInputElement>(dialogFor(caller), '[data-testid="launch-tool-path"]', 'selected path')
      .value).toBe('S:/synthetic/selected folder/owned-player.exe')

    expect(api.abortExit('launch-browse-held')).toEqual({ ok: true })
    await flushUi()
    expect(caller.saveCalls).toEqual([])
    expect(caller.committed).toEqual(INITIAL_REGISTRY)
    expect(dialogFor(caller).querySelector('[data-testid="launch-tools-form"]')).not.toBeNull()
    expect(requireElement<HTMLInputElement>(dialogFor(caller), '[data-testid="launch-tool-name"]', 'draft after abort')
      .value).toBe('Unsaved browse draft')
    expect(requireElement<HTMLInputElement>(dialogFor(caller), '[data-testid="launch-tool-path"]', 'path after abort')
      .value).toBe('S:/synthetic/selected folder/owned-player.exe')
    expect(dialogFor(caller).contains(document.activeElement)).toBe(true)

    const unchangedPath = 'S:/synthetic/selected folder/owned-player.exe'
    const ordinarySelections: Array<{
      deferred: Deferred<unknown>
      attemptId: string
      expectedCalls: number
      reject?: Error
      value?: unknown
    }> = [
      { deferred: canceledSelection, attemptId: 'launch-browse-canceled', expectedCalls: 2, value: null },
      { deferred: emptySelection, attemptId: 'launch-browse-empty', expectedCalls: 3, value: '' },
      {
        deferred: rejectedSelection,
        attemptId: 'launch-browse-rejected',
        expectedCalls: 4,
        reject: new Error('owned picker rejection'),
      },
    ]

    for (const selection of ordinarySelections) {
      await flushUi()
      requireElement<HTMLButtonElement>(dialogFor(caller), '[data-testid="launch-tool-browse"]', 'browse retry')
        .click()
      await flushUi()
      expect(picker.selectExecutableFile).toHaveBeenCalledTimes(selection.expectedCalls)
      const selectionPreparation = callPrepare(api, selection.attemptId + ' prepare', selection.attemptId)
      expect(selectionPreparation.state.status).toBe('pending')
      if (selection.reject) await rejectAndDrain(selection.deferred, selection.reject)
      else await resolveAndDrain(selection.deferred, selection.value)
      await expect(selectionPreparation.promise).resolves.toEqual({ ok: true })
      expect(api.abortExit(selection.attemptId)).toEqual({ ok: true })
      expect(requireElement<HTMLInputElement>(dialogFor(caller), '[data-testid="launch-tool-path"]', 'unchanged path')
        .value).toBe(unchangedPath)
      expect(caller.saveCalls).toEqual([])
      expect(caller.committed).toEqual(INITIAL_REGISTRY)
    }
    expect(dialogFor(caller).querySelector('[role="alert"]')?.textContent).toContain('未能选择程序文件')
    expect(caller.saveCalls).toEqual([])
    expect(caller.committed).toEqual(INITIAL_REGISTRY)

    const editButton = requireElement<HTMLButtonElement>(
      caller.host,
      '[data-testid="launch-tools-edit-' + PROFILE_ID + '"]',
      'original Edit focus return target',
    )
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.dispatchEvent(escape)
    await flushUi()
    expect(escape.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(editButton)
  })

  it('ends unmounted callers while late saves and picker results cannot affect an independent live caller', async () => {
    const lateSaveScenarios = [
      { key: 'late-true', settle: (deferred: Deferred<unknown>) => deferred.resolve(true) },
      { key: 'late-false', settle: (deferred: Deferred<unknown>) => deferred.resolve(false) },
      {
        key: 'late-rejected',
        settle: (deferred: Deferred<unknown>) => deferred.reject(new Error('owned late rejection')),
      },
    ]

    for (const scenario of lateSaveScenarios) {
      const lateSave = createDeferred<unknown>(scenario.key + ' save', () => false)
      const liveSave = createDeferred<unknown>(scenario.key + ' live B save', () => false)
      const callerA = createCaller(scenario.key + '-A')
      const callerB = createCaller(scenario.key + '-B')
      callerA.responses.push(() => lateSave.promise)
      callerB.responses.push(() => liveSave.promise)

      await editExistingTool(callerA, 'Draft ' + scenario.key + ' A', 'S:/synthetic/' + scenario.key + '/A.exe')
      await clickEditorSave(callerA)
      const apiA = expectExitApi(callerA)
      const prepareA = callPrepare(apiA, scenario.key + ' A prepare', scenario.key + '-A-attempt')
      expect(prepareA.state.status).toBe('pending')
      expect(callerA.saveCalls).toHaveLength(1)

      unmountCaller(callerA)
      await expectEndedOwner(apiA, scenario.key + ' unmounted A old ID', scenario.key + '-A-attempt')
      await expectEndedOwner(apiA, scenario.key + ' unmounted A new ID', scenario.key + '-A-after-unmount')

      await editExistingTool(callerB, 'Live B ' + scenario.key, 'S:/synthetic/live B/' + scenario.key + '.exe')
      await clickEditorSave(callerB)
      const apiB = expectExitApi(callerB)
      const prepareB = callPrepare(apiB, scenario.key + ' B prepare', scenario.key + '-B-attempt')
      expect(prepareB.state.status).toBe('pending')
      await resolveAndDrain(liveSave, true)
      await expect(prepareB.promise).resolves.toEqual({ ok: true })
      await expect(callCommit(apiB, scenario.key + ' B commit', scenario.key + '-B-attempt').promise)
        .resolves.toEqual({ ok: true })

      const expectedB = {
        version: 1 as const,
        profiles: [{
          id: 'tool-existing-1',
          label: 'Live B ' + scenario.key,
          kind: 'krkr' as const,
          executablePath: 'S:/synthetic/live B/' + scenario.key + '.exe',
        }],
      }
      expect(callerB.committed).toEqual(expectedB)
      expect(callerB.saveCalls).toEqual([expectedB])
      expect(callerA.saveCalls).toHaveLength(1)
      const editButtonB = requireElement<HTMLButtonElement>(
        callerB.host,
        '[data-testid="launch-tools-edit-' + PROFILE_ID + '"]',
        'ended B Edit button',
      )
      expect(editButtonB.disabled).toBe(true)
      const focusAnchorB = createCallerFocusAnchor(callerB, 'live B parent focus anchor ' + scenario.key)
      expect(focusAnchorB.parentElement).toBe(callerB.host)
      expect(callerB.wrapper.element.contains(focusAnchorB)).toBe(false)
      focusAnchorB.focus()
      expect(document.activeElement).toBe(focusAnchorB)

      const keydown = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      document.dispatchEvent(keydown)
      expect(keydown.defaultPrevented).toBe(false)

      scenario.settle(lateSave)
      await lateSave.drained
      await flushUi()
      await expect(prepareA.promise).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
      expect(callerB.committed).toEqual(expectedB)
      expect(callerB.saveCalls).toEqual([expectedB])
      expect(callerA.saveCalls).toHaveLength(1)
      expect(document.activeElement).toBe(focusAnchorB)
      expect(focusAnchorB.isConnected).toBe(true)
      expect(editButtonB.disabled).toBe(true)
      await expectEndedOwner(apiB, scenario.key + ' B remains ended after late A', scenario.key + '-B-attempt')
      expect(callerA.host.isConnected).toBe(false)
      unmountCaller(callerB)
      expect(focusAnchorB.isConnected).toBe(false)
    }

    const invalidSelection = createDeferred<unknown>('late invalid executable selection', () => null)
    const picker = installExecutablePicker([() => invalidSelection.promise])
    const pickerA = createCaller('late-picker-A')
    await editExistingTool(pickerA, 'Late picker draft A', 'S:/synthetic/picker/A.exe')
    requireElement<HTMLButtonElement>(dialogFor(pickerA), '[data-testid="launch-tool-browse"]', 'late picker browse')
      .click()
    await flushUi()
    expect(picker.selectExecutableFile).toHaveBeenCalledTimes(1)
    const pickerApiA = expectExitApi(pickerA)
    const pickerPrepareA = callPrepare(pickerApiA, 'late picker A prepare', 'late-picker-A-attempt')
    expect(pickerPrepareA.state.status).toBe('pending')
    expect(pickerA.saveCalls).toEqual([])
    unmountCaller(pickerA)
    await expectEndedOwner(pickerApiA, 'late picker A ended', 'late-picker-A-attempt')

    const livePickerSave = createDeferred<unknown>('late picker live B save', () => false)
    const pickerB = createCaller('late-picker-B')
    pickerB.responses.push(() => livePickerSave.promise)
    await editExistingTool(pickerB, 'Live after invalid picker', 'S:/synthetic/live B/kept.exe')
    await clickEditorSave(pickerB)
    const pickerApiB = expectExitApi(pickerB)
    const pickerPrepareB = callPrepare(pickerApiB, 'late picker B prepare', 'late-picker-B-attempt')
    await resolveAndDrain(livePickerSave, { ok: true })
    await expect(pickerPrepareB.promise).resolves.toEqual({ ok: true })
    await expect(callCommit(pickerApiB, 'late picker B commit', 'late-picker-B-attempt').promise)
      .resolves.toEqual({ ok: true })
    const expectedPickerB: GameLaunchToolsV1 = {
      version: 1,
      profiles: [{
        id: 'tool-existing-1',
        label: 'Live after invalid picker',
        kind: 'krkr',
        executablePath: 'S:/synthetic/live B/kept.exe',
      }],
    }
    expect(pickerB.committed).toEqual(expectedPickerB)
    const pickerEditB = requireElement<HTMLButtonElement>(
      pickerB.host,
      '[data-testid="launch-tools-edit-' + PROFILE_ID + '"]',
      'ended picker B Edit button',
    )
    expect(pickerEditB.disabled).toBe(true)
    const pickerFocusAnchorB = createCallerFocusAnchor(pickerB, 'live picker B parent focus anchor')
    expect(pickerFocusAnchorB.parentElement).toBe(pickerB.host)
    expect(pickerB.wrapper.element.contains(pickerFocusAnchorB)).toBe(false)
    pickerFocusAnchorB.focus()
    expect(document.activeElement).toBe(pickerFocusAnchorB)

    await resolveAndDrain(invalidSelection, { path: 'S:/synthetic/should-not-be-selected.exe' } as unknown as string)
    await expect(pickerPrepareA.promise).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    expect(pickerA.saveCalls).toEqual([])
    expect(pickerB.committed).toEqual(expectedPickerB)
    expect(pickerB.saveCalls).toEqual([expectedPickerB])
    expect(document.activeElement).toBe(pickerFocusAnchorB)
    expect(pickerFocusAnchorB.isConnected).toBe(true)
    expect(pickerEditB.disabled).toBe(true)
    await expectEndedOwner(pickerApiB, 'picker B remains ended after late A', 'late-picker-B-attempt')
    const keydown = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.dispatchEvent(keydown)
    expect(keydown.defaultPrevented).toBe(false)
    unmountCaller(pickerB)
    expect(pickerFocusAnchorB.isConnected).toBe(false)
  })
})
