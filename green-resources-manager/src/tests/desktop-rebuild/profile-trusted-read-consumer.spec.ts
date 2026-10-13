import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick, type App, type Component, type Plugin } from 'vue'
import saveManager from '../../utils/SaveManager.ts'
import ProfileView from '../../pages/user/ProfileView.vue'

interface UserProfileSnapshot {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
  avatarDataUrl?: string
}

type ReadResult =
  | { ok: true; user: UserProfileSnapshot }
  | { ok: false; code?: string; message?: string }

type ReadHandler = () => Promise<ReadResult>

interface InMemoryBridge {
  sqliteGetUser: ReturnType<typeof vi.fn>
  sqliteSaveUser: ReturnType<typeof vi.fn>
  enqueueRead(result: ReadResult | ReadHandler): void
  getPersistedProfile(): UserProfileSnapshot | null
  getSubmittedProfiles(): UserProfileSnapshot[]
}

interface DeferredRead {
  promise: Promise<ReadResult>
  resolve(result: ReadResult): void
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

const PNG_DATA_URL = 'data:image/png;base64,AQIDBA=='
const ownedMounts = new Set<OwnedMount>()
const deferredReads = new Set<DeferredRead>()

let priorElectronApiDescriptor: PropertyDescriptor | undefined
let electronApiInstalled = false

function jsonCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function makeProfile(name = '已有用户'): UserProfileSnapshot {
  return {
    name,
    joinDate: '2026-07-01T09:00:00.000Z',
    loginHistory: ['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'],
    checkInDays: ['2026-10-01', '2026-09-30'],
    totalUsageTime: 43200,
  }
}

function deferredRead(cleanupValue: ReadResult = { ok: false, code: 'DATABASE_ERROR' }): DeferredRead {
  let resolvePromise: (result: ReadResult) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<ReadResult>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  const settle = (action: () => void) => {
    if (settled) return
    settled = true
    action()
  }

  const gate: DeferredRead = {
    promise,
    resolve(result) { settle(() => resolvePromise(result)) },
    reject(reason) { settle(() => rejectPromise(reason)) },
    release() { settle(() => resolvePromise(cleanupValue)) },
    get settled() { return settled },
  }
  deferredReads.add(gate)
  return gate
}

function installInMemoryBridge(initialProfile: UserProfileSnapshot | null = null): InMemoryBridge {
  if (priorElectronApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }

  let persistedProfile = initialProfile === null ? null : jsonCopy(initialProfile)
  const submittedProfiles: UserProfileSnapshot[] = []
  const queuedReads: ReadHandler[] = []

  const sqliteGetUser = vi.fn(async (): Promise<ReadResult> => {
    const nextRead = queuedReads.shift()
    if (nextRead) return nextRead()
    return persistedProfile === null
      ? { ok: false, code: 'USER_NOT_FOUND' }
      : { ok: true, user: jsonCopy(persistedProfile) }
  })

  const sqliteSaveUser = vi.fn(async (profile: UserProfileSnapshot) => {
    const snapshot = jsonCopy(profile)
    submittedProfiles.push(snapshot)
    persistedProfile = jsonCopy(snapshot)
    return { ok: true }
  })

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: { sqliteGetUser, sqliteSaveUser },
  })
  electronApiInstalled = true

  return {
    sqliteGetUser,
    sqliteSaveUser,
    enqueueRead(result) {
      queuedReads.push(typeof result === 'function'
        ? result
        : async () => jsonCopy(result))
    },
    getPersistedProfile() {
      return persistedProfile === null ? null : jsonCopy(persistedProfile)
    },
    getSubmittedProfiles() {
      return jsonCopy(submittedProfiles)
    },
  }
}

function createOwnedMount(): OwnedMount {
  const host = document.createElement('div')
  host.dataset.profileTrustedReadHost = 'true'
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
  const error = new Error('Profile trusted-read fixture cleanup recorded ' + errors.length + ' error(s)') as CleanupFailure
  error.cleanupErrors = errors
  return error
}

function cleanupOwnedMount(owner: OwnedMount, errors?: unknown[]): void {
  const cleanupErrors = errors ?? []

  if (owner.wrapper && !owner.wrapperUnmounted) {
    owner.wrapperUnmounted = true
    try {
      owner.wrapper.unmount()
      owner.appUnmounted = true
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  if (owner.app && !owner.appUnmounted) {
    owner.appUnmounted = true
    try {
      owner.app.unmount()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  try {
    owner.host.remove()
  } catch (error) {
    cleanupErrors.push(error)
  }
  ownedMounts.delete(owner)

  if (!errors && cleanupErrors.length > 0) throw cleanupFailure(cleanupErrors)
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

function mountProfileView(): OwnedMount {
  const owner = createOwnedMount()
  mountIntoOwnedMount(owner, ProfileView)
  return owner
}

function requireNameInput(owner: OwnedMount): HTMLInputElement {
  const input = owner.host.querySelector<HTMLInputElement>('#userName')
  if (!input) throw new Error('Expected the public user-name input')
  return input
}

function requireAvatarInput(owner: OwnedMount): HTMLInputElement {
  const input = owner.host.querySelector<HTMLInputElement>('#avatarFile')
  if (!input) throw new Error('Expected the public avatar file input')
  return input
}

function requireRetryButton(owner: OwnedMount): HTMLButtonElement {
  const button = owner.host.querySelector<HTMLButtonElement>('button[aria-label="重试加载用户资料"]')
  if (!button) throw new Error('Expected the public profile-load retry button')
  return button
}

function saveButton(owner: OwnedMount): HTMLButtonElement | null {
  return owner.host.querySelector<HTMLButtonElement>('button[aria-label="保存"]')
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

function setName(owner: OwnedMount, name: string): HTMLInputElement {
  const input = requireNameInput(owner)
  input.value = name
  input.dispatchEvent(new Event('input', { bubbles: true }))
  return input
}

function dispatchEnter(input: HTMLInputElement): void {
  input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }))
}

function dispatchBlur(input: HTMLInputElement): void {
  input.dispatchEvent(new Event('blur'))
}

async function probeBlockedSaveBoundary(owner: OwnedMount, attemptedName: string): Promise<void> {
  const input = setName(owner, attemptedName)
  await nextTick()
  dispatchEnter(input)
  dispatchBlur(input)
  const button = saveButton(owner)
  if (button) button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPublicUpdates()
}

async function flushPublicUpdates(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function cleanupOwnedFixtures(): Promise<void> {
  const errors: unknown[] = []
  const gates = Array.from(deferredReads)

  for (const owner of Array.from(ownedMounts)) {
    try {
      cleanupOwnedMount(owner, errors)
    } catch (error) {
      errors.push(error)
    }
  }
  for (const gate of gates) {
    try {
      gate.release()
    } catch (error) {
      errors.push(error)
    }
  }
  try {
    await Promise.allSettled(gates.map((gate) => gate.promise))
  } catch (error) {
    errors.push(error)
  }
  for (let drain = 0; drain < 2; drain += 1) {
    try {
      await flushPublicUpdates()
    } catch (error) {
      errors.push(error)
    }
  }

  if (electronApiInstalled) {
    try {
      if (priorElectronApiDescriptor) {
        Object.defineProperty(window, 'electronAPI', priorElectronApiDescriptor)
      } else if (!Reflect.deleteProperty(window, 'electronAPI')) {
        throw new Error('Could not restore the owned electronAPI fixture')
      }
    } catch (error) {
      errors.push(error)
    }
  }
  try {
    vi.useRealTimers()
  } catch (error) {
    errors.push(error)
  }
  try {
    vi.restoreAllMocks()
  } catch (error) {
    errors.push(error)
  }

  electronApiInstalled = false
  deferredReads.clear()
  ownedMounts.clear()
  if (errors.length > 0) throw cleanupFailure(errors)
}

beforeEach(() => {
  priorElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  electronApiInstalled = false
  if (priorElectronApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  await cleanupOwnedFixtures()
})

describe('ProfileView trusted-read consumer contract through real SaveManager', () => {
  it('loads a complete persisted profile with an avatar without auto-saving and preserves all fields on edit', async () => {
    const initialProfile = { ...makeProfile(), avatarDataUrl: PNG_DATA_URL }
    const bridge = installInMemoryBridge(initialProfile)
    const firstOwner = mountProfileView()
    await flushPublicUpdates()

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expect(requireNameInput(firstOwner).value).toBe(initialProfile.name)
    expect(requireAvatarInput(firstOwner).disabled).toBe(false)
    expect(firstOwner.host.querySelector<HTMLImageElement>('img[alt="用户头像"]')?.getAttribute('src'))
      .toBe(PNG_DATA_URL)
    expect(bridge.sqliteSaveUser).not.toHaveBeenCalled()
    expect(bridge.getSubmittedProfiles()).toEqual([])

    const updatedName = '修改后的完整资料用户'
    setName(firstOwner, updatedName)
    await nextTick()
    const save = saveButton(firstOwner)
    if (!save) throw new Error('Expected the public save button after editing the loaded name')
    save.click()
    await flushPublicUpdates()

    const expectedSavedProfile = { ...initialProfile, name: updatedName }
    expect(bridge.getSubmittedProfiles()).toEqual([expectedSavedProfile])
    expect(bridge.getPersistedProfile()).toEqual(expectedSavedProfile)

    const secondOwner = mountProfileView()
    await flushPublicUpdates()
    expect(requireNameInput(secondOwner).value).toBe(updatedName)
    expect(secondOwner.host.querySelector<HTMLImageElement>('img[alt="用户头像"]')?.getAttribute('src'))
      .toBe(PNG_DATA_URL)
    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(2)
    expect(bridge.getSubmittedProfiles()).toEqual([expectedSavedProfile])
  })

  it('keeps controls unavailable through a genuinely pending read, then permits a complete save after success', async () => {
    const loadedProfile = { ...makeProfile('pending 后加载的用户'), avatarDataUrl: PNG_DATA_URL }
    const bridge = installInMemoryBridge(makeProfile('bridge 原始资料'))
    const gate = deferredRead({ ok: true, user: loadedProfile })
    bridge.enqueueRead(() => gate.promise)
    const owner = mountProfileView()
    await flushPublicUpdates()

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expect(gate.settled).toBe(false)
    expect(visibleMessage(owner, 'status').getAttribute('aria-busy')).toBe('true')
    expect(requireNameInput(owner).disabled).toBe(true)
    expect(requireAvatarInput(owner).disabled).toBe(true)
    await probeBlockedSaveBoundary(owner, '资料读取仍在 pending 时不可保存')
    expect(bridge.sqliteSaveUser).not.toHaveBeenCalled()
    expect(bridge.getPersistedProfile()).toEqual(makeProfile('bridge 原始资料'))

    gate.resolve({ ok: true, user: loadedProfile })
    await flushPublicUpdates()
    expect(requireNameInput(owner).value).toBe(loadedProfile.name)
    expect(requireNameInput(owner).disabled).toBe(false)
    expect(requireAvatarInput(owner).disabled).toBe(false)
    expect(bridge.getSubmittedProfiles()).toEqual([])

    const updatedName = 'pending 结束后的完整保存'
    setName(owner, updatedName)
    await nextTick()
    const save = saveButton(owner)
    if (!save) throw new Error('Expected the public save button after the trusted read completed')
    save.click()
    await flushPublicUpdates()
    expect(bridge.getSubmittedProfiles()).toEqual([{ ...loadedProfile, name: updatedName }])
  })

  it('allows first use only for the explicit USER_NOT_FOUND result and saves after a user edit', async () => {
    const bridge = installInMemoryBridge(null)
    bridge.enqueueRead({ ok: false, code: 'USER_NOT_FOUND', message: 'synthetic empty profile' })
    const owner = mountProfileView()
    await flushPublicUpdates()

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    expect(requireNameInput(owner).value).toBe('')
    expect(requireNameInput(owner).disabled).toBe(false)
    expect(owner.host.querySelector('[role="alert"]')).toBeNull()
    expect(bridge.sqliteSaveUser).not.toHaveBeenCalled()

    setName(owner, '首次使用的本机用户')
    await nextTick()
    const save = saveButton(owner)
    if (!save) throw new Error('Expected the first-use save button after entering a name')
    save.click()
    await flushPublicUpdates()

    const [savedProfile] = bridge.getSubmittedProfiles()
    expect(savedProfile).toMatchObject({
      name: '首次使用的本机用户',
      loginHistory: [],
      checkInDays: [],
      totalUsageTime: 0,
    })
    expect(Object.keys(savedProfile).sort()).toEqual([
      'checkInDays',
      'joinDate',
      'loginHistory',
      'name',
      'totalUsageTime',
    ])
    expect(Number.isNaN(Date.parse(savedProfile.joinDate))).toBe(false)
    expect(bridge.getPersistedProfile()).toEqual(savedProfile)
  })

  const failedReadCases: Array<{ label: string; read: ReadHandler }> = [
    {
      label: 'transport rejection',
      read: () => Promise.reject(new Error('synthetic read transport rejection')),
    },
    {
      label: 'DATABASE_ERROR',
      read: async () => ({ ok: false, code: 'DATABASE_ERROR', message: 'synthetic database failure' }),
    },
    {
      label: 'USER_DATA_INVALID',
      read: async () => ({ ok: false, code: 'USER_DATA_INVALID', message: 'synthetic invalid profile' }),
    },
    {
      label: 'unknown ok:false',
      read: async () => ({ ok: false, message: 'synthetic unclassified failure' }),
    },
  ]

  it.each(failedReadCases)('alerts and blocks persistence after a $label result', async ({ read }) => {
    const persistedProfile = makeProfile('existing persisted profile')
    const bridge = installInMemoryBridge(persistedProfile)
    bridge.enqueueRead(read)
    const owner = mountProfileView()
    await flushPublicUpdates()

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(1)
    const alert = visibleMessage(owner, 'alert')
    expect(alert.getAttribute('aria-live')).toBe('assertive')
    expect(requireNameInput(owner).disabled).toBe(true)
    expect(requireAvatarInput(owner).disabled).toBe(true)

    await probeBlockedSaveBoundary(owner, '没有可信读取结果时不可覆盖资料')
    expect(bridge.sqliteSaveUser).not.toHaveBeenCalled()
    expect(bridge.getSubmittedProfiles()).toEqual([])
    expect(bridge.getPersistedProfile()).toEqual(persistedProfile)
  })

  it('retries through the public button once, remains blocked while pending, then saves the complete profile', async () => {
    const loadedProfile = { ...makeProfile('重试后读取成功的用户'), avatarDataUrl: PNG_DATA_URL }
    const persistedProfile = makeProfile('bridge 原始资料')
    const bridge = installInMemoryBridge(persistedProfile)
    const retryGate = deferredRead({ ok: true, user: loadedProfile })
    bridge.enqueueRead(() => Promise.reject(new Error('synthetic first read rejection')))
    bridge.enqueueRead(() => retryGate.promise)
    const owner = mountProfileView()
    await flushPublicUpdates()

    visibleMessage(owner, 'alert')
    const retry = requireRetryButton(owner)
    retry.click()
    retry.click()
    await flushPublicUpdates()

    expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(2)
    expect(retryGate.settled).toBe(false)
    expect(visibleMessage(owner, 'status').getAttribute('aria-busy')).toBe('true')
    expect(requireNameInput(owner).disabled).toBe(true)
    expect(requireAvatarInput(owner).disabled).toBe(true)
    await probeBlockedSaveBoundary(owner, '重试读取仍 pending 时不可保存')
    expect(bridge.sqliteSaveUser).not.toHaveBeenCalled()
    expect(bridge.getPersistedProfile()).toEqual(persistedProfile)

    retryGate.resolve({ ok: true, user: loadedProfile })
    await flushPublicUpdates()
    expect(owner.host.querySelector('[role="alert"]')).toBeNull()
    expect(requireNameInput(owner).value).toBe(loadedProfile.name)
    expect(requireNameInput(owner).disabled).toBe(false)
    expect(bridge.getSubmittedProfiles()).toEqual([])

    const updatedName = '公开重试成功后的保存用户'
    setName(owner, updatedName)
    await nextTick()
    const save = saveButton(owner)
    if (!save) throw new Error('Expected the public save button after retry succeeded')
    save.click()
    await flushPublicUpdates()
    expect(bridge.getSubmittedProfiles()).toEqual([{ ...loadedProfile, name: updatedName }])
  })

  it.each(['late success', 'late rejection'] as const)(
    'ignores a retry %s after unmount without saving or changing another owned page',
    async (outcome) => {
      const currentProfile = makeProfile('仍然有效的另一页面')
      const bridge = installInMemoryBridge(currentProfile)
      const lateGate = deferredRead({ ok: true, user: makeProfile('离页后的清理释放') })
      bridge.enqueueRead(() => Promise.reject(new Error('synthetic initial read rejection')))
      bridge.enqueueRead(() => lateGate.promise)
      bridge.enqueueRead(async () => ({ ok: true, user: currentProfile }))

      const departingOwner = mountProfileView()
      await flushPublicUpdates()
      requireRetryButton(departingOwner).click()
      await flushPublicUpdates()
      expect(bridge.sqliteGetUser).toHaveBeenCalledTimes(2)
      expect(lateGate.settled).toBe(false)

      const currentOwner = mountProfileView()
      await flushPublicUpdates()
      const currentInput = requireNameInput(currentOwner)
      currentInput.focus()
      expect(document.activeElement).toBe(currentInput)

      const departingHost = departingOwner.host
      cleanupOwnedMount(departingOwner)
      if (outcome === 'late success') {
        lateGate.resolve({ ok: true, user: makeProfile('卸载后迟到的用户资料') })
      } else {
        lateGate.reject(new Error('synthetic retry rejection after unmount'))
      }
      await Promise.allSettled([lateGate.promise])
      await flushPublicUpdates()

      expect(departingHost.isConnected).toBe(false)
      expect(currentInput.isConnected).toBe(true)
      expect(currentInput.value).toBe(currentProfile.name)
      expect(document.activeElement).toBe(currentInput)
      expect(currentOwner.host.querySelector('[role="alert"]')).toBeNull()
      expect(bridge.getSubmittedProfiles()).toEqual([])
    },
  )
})
