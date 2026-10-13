import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import {
  defineComponent,
  h,
  nextTick,
  onMounted,
  onUnmounted,
  type App,
  type Component,
  type Plugin,
} from 'vue'

interface ProfileSnapshot {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
}

interface HeldSaveGate {
  promise: Promise<boolean>
  resolve(value: boolean): void
  reject(reason?: unknown): void
  release(): void
  readonly settled: boolean
}

interface OwnedMount {
  host: HTMLDivElement
  appCapturePlugin: Plugin
  app?: App
  wrapper?: ReturnType<typeof mount>
  wrapperUnmounted: boolean
  appUnmounted: boolean
}

type CleanupFailure = Error & { cleanupErrors: unknown[] }
type SaveOutcome = () => Promise<boolean>

const profileBoundary = vi.hoisted(() => ({
  loadUserProfile: vi.fn(),
  saveUserProfile: vi.fn(),
  snapshots: [] as unknown[],
}))

vi.mock('../../utils/SaveManager.ts', () => ({ default: profileBoundary }))

import ProfileView from '../../pages/user/ProfileView.vue'

const savedSnapshots = profileBoundary.snapshots as ProfileSnapshot[]
const ownedMounts = new Set<OwnedMount>()
const heldSaveGates = new Set<HeldSaveGate>()
let loadedProfile: ProfileSnapshot
let queuedSaveOutcomes: SaveOutcome[] = []

function makeProfile(name = '本机用户'): ProfileSnapshot {
  return {
    name,
    joinDate: '2026-07-01T09:00:00.000Z',
    loginHistory: ['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'],
    checkInDays: ['2026-10-01', '2026-09-30'],
    totalUsageTime: 43200,
  }
}

function jsonProfile(value: unknown): ProfileSnapshot {
  return JSON.parse(JSON.stringify(value)) as ProfileSnapshot
}

function expectFiveFieldSnapshot(snapshot: ProfileSnapshot, expectedName: string): void {
  expect(Object.keys(snapshot).sort()).toEqual([
    'checkInDays',
    'joinDate',
    'loginHistory',
    'name',
    'totalUsageTime',
  ])
  expect(snapshot).toEqual(makeProfile(expectedName))
}

function deferredSave(): HeldSaveGate {
  let resolvePromise: (value: boolean) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<boolean>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  const settle = (action: () => void) => {
    if (settled) return
    settled = true
    action()
  }

  const gate: HeldSaveGate = {
    promise,
    resolve(value) { settle(() => resolvePromise(value)) },
    reject(reason) { settle(() => rejectPromise(reason)) },
    release() { settle(() => resolvePromise(false)) },
    get settled() { return settled },
  }
  heldSaveGates.add(gate)
  return gate
}

function createOwnedMount(): OwnedMount {
  const host = document.createElement('div')
  host.dataset.profileSaveLifecycleHost = 'true'
  let owner: OwnedMount
  const appCapturePlugin: Plugin = {
    install(app: App) {
      owner.app = app
    },
  }
  owner = {
    host,
    appCapturePlugin,
    wrapperUnmounted: false,
    appUnmounted: false,
  }
  ownedMounts.add(owner)
  document.body.append(host)
  return owner
}

function cleanupFailure(errors: unknown[]): CleanupFailure {
  const error = new Error('Profile fixture cleanup recorded ' + errors.length + ' error(s)') as CleanupFailure
  error.cleanupErrors = errors
  return error
}

function cleanupOwnedMount(owner: OwnedMount, errors: unknown[] = []): void {
  if (owner.wrapper && !owner.wrapperUnmounted) {
    owner.wrapperUnmounted = true
    try {
      owner.wrapper.unmount()
      owner.appUnmounted = true
    } catch (error) {
      errors.push(error)
    }
  }

  if (owner.app && !owner.appUnmounted) {
    owner.appUnmounted = true
    try {
      owner.app.unmount()
    } catch (error) {
      errors.push(error)
    }
  }

  try {
    owner.host.remove()
  } catch (error) {
    errors.push(error)
  }
  ownedMounts.delete(owner)
}

function mountIntoOwnedMount(owner: OwnedMount, component: Component): ReturnType<typeof mount> {
  try {
    const wrapper = mount(component, {
      attachTo: owner.host,
      global: { plugins: [owner.appCapturePlugin] },
    })
    owner.wrapper = wrapper
    return wrapper
  } catch (error) {
    const cleanupErrors: unknown[] = []
    cleanupOwnedMount(owner, cleanupErrors)
    if (cleanupErrors.length > 0) throw cleanupFailure([error, ...cleanupErrors])
    throw error
  }
}

async function mountProfileView(): Promise<OwnedMount> {
  const owner = createOwnedMount()
  mountIntoOwnedMount(owner, ProfileView)
  await flushPromises()
  return owner
}

function requireNameInput(owner: OwnedMount): HTMLInputElement {
  const input = owner.host.querySelector<HTMLInputElement>('#userName')
  if (!input) throw new Error('Expected the public user-name input')
  return input
}

function saveButton(owner: OwnedMount): HTMLButtonElement | null {
  return owner.host.querySelector<HTMLButtonElement>('button[aria-label="保存"]')
}

function setName(owner: OwnedMount, name: string): void {
  const input = requireNameInput(owner)
  input.value = name
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function dispatchBlur(input: HTMLInputElement): void {
  input.dispatchEvent(new Event('blur'))
}

function dispatchEnter(input: HTMLInputElement): void {
  input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }))
}

function visibleMessage(owner: OwnedMount, role: 'status' | 'alert'): HTMLElement {
  const message = owner.host.querySelector<HTMLElement>('[role="' + role + '"]')
  expect(message, 'Expected a visible public ' + role + ' message').not.toBeNull()
  if (!message) throw new Error('Expected a visible public ' + role + ' message')

  const style = getComputedStyle(message)
  expect(message.hidden).toBe(false)
  expect(message.getAttribute('aria-hidden')).not.toBe('true')
  expect(style.display).not.toBe('none')
  expect(style.visibility).not.toBe('hidden')
  expect(message.textContent?.trim().length).toBeGreaterThan(0)
  return message
}

async function attemptCleanup(errors: unknown[], action: () => unknown | Promise<unknown>): Promise<void> {
  try {
    await action()
  } catch (error) {
    errors.push(error)
  }
}

async function cleanupOwned(): Promise<void> {
  const errors: unknown[] = []
  const gates = Array.from(heldSaveGates)
  const mounts = Array.from(ownedMounts)

  for (const owner of mounts) {
    await attemptCleanup(errors, () => cleanupOwnedMount(owner, errors))
  }
  for (const gate of gates) await attemptCleanup(errors, () => gate.release())
  await attemptCleanup(errors, () => Promise.allSettled(gates.map((gate) => gate.promise)))
  for (let drain = 0; drain < 2; drain += 1) {
    await attemptCleanup(errors, () => flushPromises())
  }

  await attemptCleanup(errors, () => vi.restoreAllMocks())
  heldSaveGates.clear()
  ownedMounts.clear()
  queuedSaveOutcomes = []
  savedSnapshots.length = 0

  if (errors.length > 0) throw cleanupFailure(errors)
}

beforeEach(() => {
  loadedProfile = makeProfile()
  queuedSaveOutcomes = []
  savedSnapshots.length = 0

  profileBoundary.loadUserProfile
    .mockReset()
    .mockImplementation(async () => jsonProfile(loadedProfile))
  profileBoundary.saveUserProfile
    .mockReset()
    .mockImplementation((profile: unknown) => {
      savedSnapshots.push(jsonProfile(profile))
      return queuedSaveOutcomes.shift()?.() ?? Promise.resolve(true)
    })

  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  await cleanupOwned()
})

describe('ProfileView nickname save lifecycle public contract', () => {
  it('does not save an unchanged loaded name on blur or Enter', async () => {
    const owner = await mountProfileView()
    const input = requireNameInput(owner)

    dispatchBlur(input)
    dispatchEnter(input)
    await flushPromises()

    expect(savedSnapshots).toHaveLength(0)
  })

  it.each(['blur', 'Enter', 'save button'] as const)(
    'keeps the existing %s entry able to save an edited name successfully',
    async (entry) => {
      const owner = await mountProfileView()
      const expectedName = '成功昵称-' + entry
      setName(owner, expectedName)
      await nextTick()

      const input = requireNameInput(owner)
      if (entry === 'blur') {
        dispatchBlur(input)
      } else if (entry === 'Enter') {
        dispatchEnter(input)
      } else {
        const button = saveButton(owner)
        if (!button) throw new Error('Expected the public save button after editing the name')
        button.click()
      }
      await flushPromises()

      expect(savedSnapshots).toHaveLength(1)
      expectFiveFieldSnapshot(savedSnapshots[0], expectedName)
      expect(saveButton(owner)).toBeNull()
    },
  )

  it('single-flights same-tick blur, Enter, button, and repeated blur while a save is pending', async () => {
    const gate = deferredSave()
    queuedSaveOutcomes.push(() => gate.promise)
    const owner = await mountProfileView()
    setName(owner, '同一时刻只提交一次')
    await nextTick()

    const input = requireNameInput(owner)
    const button = saveButton(owner)
    if (!button) throw new Error('Expected the public save button after editing the name')

    try {
      dispatchBlur(input)
      dispatchEnter(input)
      button.click()
      dispatchBlur(input)
      await nextTick()

      expect(savedSnapshots).toHaveLength(1)
      expectFiveFieldSnapshot(savedSnapshots[0], '同一时刻只提交一次')
    } finally {
      gate.release()
      await Promise.allSettled([gate.promise])
      await flushPromises()
    }
  })

  it('shows a busy status and prevents editing through the pending DOM controls', async () => {
    const gate = deferredSave()
    queuedSaveOutcomes.push(() => gate.promise)
    const owner = await mountProfileView()
    setName(owner, '保存中昵称')
    await nextTick()

    const button = saveButton(owner)
    if (!button) throw new Error('Expected the public save button after editing the name')

    try {
      button.click()
      await nextTick()

      const status = visibleMessage(owner, 'status')
      expect(status.closest('[aria-busy="true"]')).not.toBeNull()
      expect(saveButton(owner)?.disabled).toBe(true)

      const input = requireNameInput(owner)
      expect(input.disabled || input.readOnly).toBe(true)
    } finally {
      gate.release()
      await Promise.allSettled([gate.promise])
      await flushPromises()
    }
  })

  it.each(['false', 'rejection'] as const)(
    'keeps the draft and exposes an alert with retry available after a %s',
    async (failure) => {
      queuedSaveOutcomes.push(() => failure === 'false'
        ? Promise.resolve(false)
        : Promise.reject(new Error('controlled profile save rejection')))
      const owner = await mountProfileView()
      const expectedName = '可重试昵称-' + failure
      setName(owner, expectedName)
      await nextTick()

      const button = saveButton(owner)
      if (!button) throw new Error('Expected the public save button after editing the name')
      button.click()
      await flushPromises()

      expect(requireNameInput(owner).value).toBe(expectedName)
      const retryButton = saveButton(owner)
      expect(retryButton).not.toBeNull()
      expect(retryButton?.disabled).toBe(false)
      visibleMessage(owner, 'alert')
      expect(savedSnapshots).toHaveLength(1)
      expectFiveFieldSnapshot(savedSnapshots[0], expectedName)
    },
  )

  it('records an independent five-field snapshot for each failed then successful edited submission', async () => {
    queuedSaveOutcomes.push(() => Promise.resolve(false))
    const gate = deferredSave()
    queuedSaveOutcomes.push(() => gate.promise)
    const owner = await mountProfileView()
    const firstName = '首次失败昵称'
    const retryName = '修正后昵称'

    try {
      setName(owner, firstName)
      await nextTick()
      saveButton(owner)?.click()
      await flushPromises()
      expect(savedSnapshots).toHaveLength(1)
      expectFiveFieldSnapshot(savedSnapshots[0], firstName)
      const firstSnapshotText = JSON.stringify(savedSnapshots[0])

      setName(owner, retryName)
      await nextTick()
      const retryButton = saveButton(owner)
      if (!retryButton) throw new Error('Expected retry to remain available after the false result')
      retryButton.click()
      await nextTick()

      expect(savedSnapshots).toHaveLength(2)
      expect(JSON.stringify(savedSnapshots[0])).toBe(firstSnapshotText)
      expectFiveFieldSnapshot(savedSnapshots[1], retryName)

      gate.resolve(true)
      await Promise.allSettled([gate.promise])
      await flushPromises()
      expect(saveButton(owner)).toBeNull()
    } finally {
      gate.release()
      await Promise.allSettled([gate.promise])
      await flushPromises()
    }
  })

  it('does not resubmit on the next blur after a successful unchanged save', async () => {
    const owner = await mountProfileView()
    setName(owner, '保存成功后保持不变')
    await nextTick()

    const input = requireNameInput(owner)
    saveButton(owner)?.click()
    await flushPromises()
    expect(savedSnapshots).toHaveLength(1)
    expect(saveButton(owner)).toBeNull()

    dispatchBlur(input)
    await flushPromises()

    expect(savedSnapshots).toHaveLength(1)
  })

  it.each(['late true', 'late rejection'] as const)(
    'does not affect another mounted page DOM or focus after unmount with %s',
    async (outcome) => {
      const gate = deferredSave()
      queuedSaveOutcomes.push(() => gate.promise)
      const savingOwner = await mountProfileView()
      setName(savingOwner, '卸载中的昵称-' + outcome)
      await nextTick()

      const save = saveButton(savingOwner)
      if (!save) throw new Error('Expected the public save button before unmount')
      save.click()
      await nextTick()

      const otherOwner = await mountProfileView()
      const otherInput = requireNameInput(otherOwner)
      otherInput.focus()
      expect(document.activeElement).toBe(otherInput)

      try {
        cleanupOwnedMount(savingOwner)
        expect(savingOwner.host.isConnected).toBe(false)

        if (outcome === 'late true') gate.resolve(true)
        else gate.reject(new Error('controlled late profile save rejection'))
        await Promise.allSettled([gate.promise])
        await flushPromises()

        expect(otherInput.isConnected).toBe(true)
        expect(otherInput.value).toBe('本机用户')
        expect(document.activeElement).toBe(otherInput)
        expect(savedSnapshots).toHaveLength(1)
      } finally {
        gate.release()
        await Promise.allSettled([gate.promise])
        await flushPromises()
      }
    },
  )

  it('unmounts the captured Vue app when a public mount fails partway through', () => {
    const mountFailure = new Error('controlled partial ProfileView fixture mount')
    let componentUnmounted = false
    const PartialMountProbe = defineComponent({
      setup() {
        onMounted(() => { throw mountFailure })
        onUnmounted(() => { componentUnmounted = true })
        return () => h('div', 'partial profile fixture')
      },
    })
    const owner = createOwnedMount()
    let observedMountError: unknown

    try {
      mountIntoOwnedMount(owner, PartialMountProbe)
    } catch (error) {
      observedMountError = error
    }

    expect(observedMountError).toBe(mountFailure)
    expect(owner.app).toBeDefined()
    expect(componentUnmounted).toBe(true)
    expect(owner.host.isConnected).toBe(false)
  })
})
