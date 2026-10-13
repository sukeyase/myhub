import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick, type App, type Component, type Plugin } from 'vue'

interface UserProfileSnapshot {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
  avatarDataUrl?: string
}

type ProfileLoadResult = UserProfileSnapshot | null

interface HeldLoadGate {
  promise: Promise<ProfileLoadResult>
  resolve(value: ProfileLoadResult): void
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

const profileBoundary = vi.hoisted(() => ({
  loadUserProfile: vi.fn(),
  saveUserProfile: vi.fn(),
  snapshots: [] as unknown[],
}))

vi.mock('../../utils/SaveManager.ts', () => ({ default: profileBoundary }))

import ProfileView from '../../pages/user/ProfileView.vue'

const savedProfiles = profileBoundary.snapshots as UserProfileSnapshot[]
const ownedMounts = new Set<OwnedMount>()
const heldLoadGates = new Set<HeldLoadGate>()

function makeProfile(name = '已有用户'): UserProfileSnapshot {
  return {
    name,
    joinDate: '2026-07-01T09:00:00.000Z',
    loginHistory: ['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'],
    checkInDays: ['2026-10-01', '2026-09-30'],
    totalUsageTime: 43200,
  }
}

function jsonProfile(value: unknown): UserProfileSnapshot {
  return JSON.parse(JSON.stringify(value)) as UserProfileSnapshot
}

function deferredLoad(cleanupValue: ProfileLoadResult = makeProfile()): HeldLoadGate {
  let resolvePromise: (value: ProfileLoadResult) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<ProfileLoadResult>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  const settle = (action: () => void) => {
    if (settled) return
    settled = true
    action()
  }

  const gate: HeldLoadGate = {
    promise,
    resolve(value) { settle(() => resolvePromise(value)) },
    reject(reason) { settle(() => rejectPromise(reason)) },
    release() { settle(() => resolvePromise(cleanupValue)) },
    get settled() { return settled },
  }
  heldLoadGates.add(gate)
  return gate
}

function createOwnedMount(): OwnedMount {
  const host = document.createElement('div')
  host.dataset.profileLoadLifecycleHost = 'true'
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
  const error = new Error('Profile load fixture cleanup recorded ' + errors.length + ' error(s)') as CleanupFailure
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

function mountProfileView(): OwnedMount {
  const owner = createOwnedMount()
  mountIntoOwnedMount(owner, ProfileView)
  return owner
}

async function mountResolvedProfile(profile: UserProfileSnapshot): Promise<OwnedMount> {
  profileBoundary.loadUserProfile.mockResolvedValue(jsonProfile(profile))
  const owner = mountProfileView()
  await flushViewUpdates()
  return owner
}

function requireNameInput(owner: OwnedMount): HTMLInputElement {
  const input = owner.host.querySelector<HTMLInputElement>('#userName')
  if (!input) throw new Error('Expected the public user-name input')
  return input
}

function requireAvatarInput(owner: OwnedMount): HTMLInputElement {
  const input = owner.host.querySelector<HTMLInputElement>('input[type="file"]')
  if (!input) throw new Error('Expected the public avatar file input')
  return input
}

function saveButton(owner: OwnedMount): HTMLButtonElement | null {
  return owner.host.querySelector<HTMLButtonElement>('button[aria-label="保存"]')
}

function requireRetryButton(owner: OwnedMount): HTMLButtonElement {
  const button = owner.host.querySelector<HTMLButtonElement>('button[aria-label="重试加载用户资料"]')
  if (!button) throw new Error('Expected the public profile-load retry button')
  return button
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

function selectAvatarFile(owner: OwnedMount, file: File): void {
  const input = requireAvatarInput(owner)
  Object.defineProperty(input, 'files', {
    configurable: true,
    enumerable: true,
    value: [file] as unknown as FileList,
  })
  input.dispatchEvent(new Event('change', { bubbles: true }))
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

async function flushViewUpdates(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function cleanupOwned(): Promise<void> {
  const errors: unknown[] = []
  const gates = Array.from(heldLoadGates)
  const mounts = Array.from(ownedMounts)

  for (const owner of mounts) {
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
      await flushViewUpdates()
    } catch (error) {
      errors.push(error)
    }
  }

  try {
    vi.restoreAllMocks()
  } catch (error) {
    errors.push(error)
  }
  heldLoadGates.clear()
  ownedMounts.clear()
  savedProfiles.length = 0

  if (errors.length > 0) throw cleanupFailure(errors)
}

beforeEach(() => {
  savedProfiles.length = 0
  profileBoundary.loadUserProfile
    .mockReset()
    .mockResolvedValue(makeProfile())
  profileBoundary.saveUserProfile
    .mockReset()
    .mockImplementation(async (profile: unknown) => {
      savedProfiles.push(jsonProfile(profile))
      return true
    })

  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  await cleanupOwned()
})

describe('ProfileView first-load save admission public contract', () => {
  it('shows an accessible loading state and keeps name and avatar controls unavailable until the first read settles', async () => {
    const gate = deferredLoad()
    profileBoundary.loadUserProfile.mockReturnValue(gate.promise)
    const owner = mountProfileView()
    await nextTick()

    const nameInput = requireNameInput(owner)
    const avatarInput = requireAvatarInput(owner)
    expect(nameInput.disabled || nameInput.readOnly).toBe(true)
    expect(avatarInput.disabled).toBe(true)
    const button = saveButton(owner)
    if (button) expect(button.disabled).toBe(true)

    const status = visibleMessage(owner, 'status')
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(status.textContent).toMatch(/加载|读取/)
  })

  it('does not submit DOM edits from Enter, blur, or the save button while the first read is pending', async () => {
    const gate = deferredLoad()
    profileBoundary.loadUserProfile.mockReturnValue(gate.promise)
    const owner = mountProfileView()
    await nextTick()

    // These synthetic events exercise the real public DOM handlers; they do not claim a user can type into a disabled control.
    const input = requireNameInput(owner)
    setName(owner, '不能早于完整读取提交')
    await nextTick()
    dispatchEnter(input)
    dispatchBlur(input)
    saveButton(owner)?.click()
    await flushViewUpdates()

    expect(savedProfiles).toHaveLength(0)
  })

  it('does not start avatar file reading during the first read and restores the picker after success', async () => {
    const readAsDataURL = vi.spyOn(window.FileReader.prototype, 'readAsDataURL').mockImplementation(() => undefined)
    const loadedProfile = { ...makeProfile('读取完成后显示'), avatarDataUrl: 'data:image/png;base64,AQIDBA==' }
    const gate = deferredLoad(loadedProfile)
    profileBoundary.loadUserProfile.mockReturnValue(gate.promise)
    const owner = mountProfileView()
    await nextTick()
    const file = new File([new Uint8Array([1, 2, 3])], 'synthetic-avatar.png', { type: 'image/png' })

    selectAvatarFile(owner, file)
    expect(readAsDataURL).not.toHaveBeenCalled()
    expect(savedProfiles).toHaveLength(0)

    gate.resolve(loadedProfile)
    await flushViewUpdates()
    expect(requireAvatarInput(owner).disabled).toBe(false)
    expect(requireNameInput(owner).value).toBe(loadedProfile.name)

    selectAvatarFile(owner, file)
    expect(readAsDataURL).toHaveBeenCalledTimes(1)
    expect(savedProfiles).toHaveLength(0)
  })

  it('does not auto-save on a successful read and preserves all loaded metadata in a later name save', async () => {
    const loadedProfile = { ...makeProfile('原用户名'), avatarDataUrl: 'data:image/jpeg;base64,AQID' }
    const owner = await mountResolvedProfile(loadedProfile)

    expect(requireNameInput(owner).value).toBe('原用户名')
    expect(owner.host.querySelector<HTMLImageElement>('img[alt="用户头像"]')?.getAttribute('src'))
      .toBe(loadedProfile.avatarDataUrl)
    expect(savedProfiles).toHaveLength(0)

    const updatedName = '加载后编辑的用户名'
    setName(owner, updatedName)
    await nextTick()
    const button = saveButton(owner)
    if (!button) throw new Error('Expected the public save button after editing the loaded name')
    button.click()
    await flushViewUpdates()

    expect(savedProfiles).toEqual([{ ...loadedProfile, name: updatedName }])
  })

  it('accepts a valid default empty profile and keeps the first-use save flow available', async () => {
    const emptyProfile: UserProfileSnapshot = {
      name: '',
      joinDate: '2026-07-01T09:00:00.000Z',
      loginHistory: [],
      checkInDays: [],
      totalUsageTime: 0,
    }
    const owner = await mountResolvedProfile(emptyProfile)

    expect(requireNameInput(owner).value).toBe('')
    expect(requireNameInput(owner).disabled || requireNameInput(owner).readOnly).toBe(false)
    expect(owner.host.querySelector('[role="alert"]')).toBeNull()
    expect(savedProfiles).toHaveLength(0)

    setName(owner, '首次使用的用户名')
    await nextTick()
    const button = saveButton(owner)
    if (!button) throw new Error('Expected the first-use save button after entering a name')
    button.click()
    await flushViewUpdates()

    expect(savedProfiles).toEqual([{ ...emptyProfile, name: '首次使用的用户名' }])
  })

  it('announces a rejected first read with a visible accessible error', async () => {
    profileBoundary.loadUserProfile.mockRejectedValue(new Error('controlled profile read rejection'))
    const owner = mountProfileView()
    await flushViewUpdates()

    const alert = visibleMessage(owner, 'alert')
    expect(alert.getAttribute('aria-live')).toBe('assertive')
    expect(alert.textContent).toMatch(/资料|加载|读取/)
  })

  it('does not submit an edited partial profile after the first read rejects', async () => {
    profileBoundary.loadUserProfile.mockRejectedValue(new Error('controlled profile read rejection'))
    const owner = mountProfileView()
    await flushViewUpdates()

    // Keep the probe on rendered controls so a rejected load cannot reach the external save boundary.
    const input = requireNameInput(owner)
    setName(owner, '没有可信资料底稿时不能提交')
    await nextTick()
    dispatchEnter(input)
    dispatchBlur(input)
    saveButton(owner)?.click()
    await flushViewUpdates()

    expect(savedProfiles).toHaveLength(0)
  })

  it.each(['late success', 'late rejection'] as const)(
    'ignores a %s after unmount without changing another owned page DOM or focus',
    async (outcome) => {
      const gate = deferredLoad()
      profileBoundary.loadUserProfile
        .mockImplementationOnce(() => gate.promise)
        .mockResolvedValueOnce(makeProfile('仍然有效的页面'))
      const departingOwner = mountProfileView()
      await nextTick()
      const currentOwner = mountProfileView()
      await flushViewUpdates()
      const currentInput = requireNameInput(currentOwner)
      currentInput.focus()
      expect(document.activeElement).toBe(currentInput)

      cleanupOwnedMount(departingOwner)
      if (outcome === 'late success') gate.resolve(makeProfile('卸载后迟到的资料'))
      else gate.reject(new Error('controlled late profile read rejection'))
      await Promise.allSettled([gate.promise])
      await flushViewUpdates()

      expect(departingOwner.host.isConnected).toBe(false)
      expect(currentInput.isConnected).toBe(true)
      expect(currentInput.value).toBe('仍然有效的页面')
      expect(document.activeElement).toBe(currentInput)
      expect(savedProfiles).toHaveLength(0)
    },
  )

  it('retries a rejected read once, blocks edits while pending, then saves the complete loaded profile', async () => {
    const loadedProfile = { ...makeProfile('重试后读取完成'), avatarDataUrl: 'data:image/jpeg;base64,AQID' }
    const gate = deferredLoad(loadedProfile)
    const readAsDataURL = vi.spyOn(window.FileReader.prototype, 'readAsDataURL').mockImplementation(() => undefined)
    profileBoundary.loadUserProfile
      .mockRejectedValueOnce(new Error('controlled first profile read rejection'))
      .mockReturnValueOnce(gate.promise)
    const owner = mountProfileView()
    await flushViewUpdates()

    const firstError = visibleMessage(owner, 'alert')
    expect(firstError.textContent).toMatch(/资料|加载|读取/)
    const retry = requireRetryButton(owner)
    expect(retry.textContent).toContain('重试')
    retry.click()
    retry.click()
    await nextTick()

    expect(profileBoundary.loadUserProfile).toHaveBeenCalledTimes(2)
    const loading = visibleMessage(owner, 'status')
    expect(loading.getAttribute('aria-busy')).toBe('true')
    const nameInput = requireNameInput(owner)
    const avatarInput = requireAvatarInput(owner)
    expect(nameInput.disabled || nameInput.readOnly).toBe(true)
    expect(avatarInput.disabled).toBe(true)

    // These dispatched events probe the retry-pending DOM handlers and persistence boundary.
    setName(owner, '重试仍未完成时不可提交')
    await nextTick()
    dispatchEnter(nameInput)
    dispatchBlur(nameInput)
    saveButton(owner)?.click()
    selectAvatarFile(owner, new File([new Uint8Array([1])], 'retry-pending.png', { type: 'image/png' }))
    expect(readAsDataURL).not.toHaveBeenCalled()
    expect(savedProfiles).toHaveLength(0)

    gate.resolve(loadedProfile)
    await flushViewUpdates()
    expect(owner.host.querySelector('[role="alert"]')).toBeNull()
    expect(requireNameInput(owner).value).toBe(loadedProfile.name)
    expect(avatarInput.disabled).toBe(false)
    expect(savedProfiles).toHaveLength(0)

    const updatedName = '重试成功后保存的用户名'
    setName(owner, updatedName)
    await nextTick()
    const save = saveButton(owner)
    if (!save) throw new Error('Expected the public save button after the retry succeeded')
    save.click()
    await flushViewUpdates()

    expect(savedProfiles).toEqual([{ ...loadedProfile, name: updatedName }])
  })

  it.each(['late success', 'late rejection'] as const)(
    'ignores a retry %s after unmount without changing another owned page DOM or focus',
    async (outcome) => {
      const gate = deferredLoad()
      profileBoundary.loadUserProfile
        .mockRejectedValueOnce(new Error('controlled initial profile read rejection'))
        .mockReturnValueOnce(gate.promise)
        .mockResolvedValueOnce(makeProfile('重试页面已离开'))
      const departingOwner = mountProfileView()
      await flushViewUpdates()
      requireRetryButton(departingOwner).click()
      await nextTick()

      const currentOwner = mountProfileView()
      await flushViewUpdates()
      const currentInput = requireNameInput(currentOwner)
      currentInput.focus()
      expect(document.activeElement).toBe(currentInput)

      cleanupOwnedMount(departingOwner)
      if (outcome === 'late success') gate.resolve(makeProfile('离页后的迟到重试'))
      else gate.reject(new Error('controlled late retry rejection'))
      await Promise.allSettled([gate.promise])
      await flushViewUpdates()

      expect(departingOwner.host.isConnected).toBe(false)
      expect(currentInput.isConnected).toBe(true)
      expect(currentInput.value).toBe('重试页面已离开')
      expect(document.activeElement).toBe(currentInput)
      expect(savedProfiles).toHaveLength(0)
    },
  )
})
