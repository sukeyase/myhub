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
import saveManager from '../../utils/SaveManager.ts'
import ProfileView from '../../pages/user/ProfileView.vue'

const MAX_AVATAR_FILE_BYTES = 2 * 1024 * 1024
const MAX_AVATAR_DATA_URL_CHARS = 4 * Math.ceil(MAX_AVATAR_FILE_BYTES / 3) + 64
const PNG_DATA_URL = 'data:image/png;base64,AQIDBA=='
const JPEG_DATA_URL = 'data:image/jpeg;base64,AQID'

interface UserProfile {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
  avatarDataUrl?: string
}

interface BridgeSaveResult {
  ok: boolean
  message?: string
}

type SaveHandler = (snapshot: UserProfile) => Promise<BridgeSaveResult>

interface InMemoryApi {
  getPersistedProfile(): UserProfile | null
  getSubmittedProfiles(): UserProfile[]
  getLoadCount(): number
  getSaveCount(): number
}

interface PromiseGate<T> {
  promise: Promise<T>
  resolve(value: T): void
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

interface ControlledReadJob {
  file: File
  complete(dataUrl: string): void
  fail(message?: string): void
  readonly settled: boolean
}

interface ControlledDecodeJob {
  file: File | null
  promise?: Promise<void>
  complete(): void
  fail(message?: string): void
  readonly settled: boolean
}

type CleanupFailure = Error & { cleanupErrors: unknown[] }

const ownedMounts = new Set<OwnedMount>()
const heldSaveGates = new Set<PromiseGate<BridgeSaveResult>>()
const controlledReadJobs = new Set<ControlledReadJob>()
const controlledDecodeJobs = new Set<ControlledDecodeJob>()
const dataUrlFiles = new Map<string, File>()
const externalSentinels = new Set<HTMLElement>()

let priorElectronApiDescriptor: PropertyDescriptor | undefined
let priorFileReaderDescriptor: PropertyDescriptor | undefined
let priorImageDescriptor: PropertyDescriptor | undefined
let priorCreateImageBitmapDescriptor: PropertyDescriptor | undefined

function jsonCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function makeProfile(name = '已有用户'): UserProfile {
  return {
    name,
    joinDate: '2026-07-01T09:00:00.000Z',
    loginHistory: ['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'],
    checkInDays: ['2026-10-01', '2026-09-30'],
    totalUsageTime: 43200,
  }
}

function fiveFieldProfile(value: UserProfile): Omit<UserProfile, 'avatarDataUrl'> {
  const { avatarDataUrl: _avatarDataUrl, ...profile } = value
  return profile
}

function deferred(cleanupValue: BridgeSaveResult): PromiseGate<BridgeSaveResult> {
  let resolvePromise: (value: BridgeSaveResult) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<BridgeSaveResult>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  const settle = (action: () => void) => {
    if (settled) return
    settled = true
    action()
  }

  const gate: PromiseGate<BridgeSaveResult> = {
    promise,
    resolve(value) { settle(() => resolvePromise(value)) },
    reject(reason) { settle(() => rejectPromise(reason)) },
    release() { settle(() => resolvePromise(cleanupValue)) },
    get settled() { return settled },
  }
  heldSaveGates.add(gate)
  return gate
}

function installInMemoryApi(
  initialProfile: UserProfile | null,
  saveHandler: SaveHandler = async () => ({ ok: true }),
): InMemoryApi {
  let persistedProfile = initialProfile === null ? null : jsonCopy(initialProfile)
  let loadCount = 0
  const submittedProfiles: UserProfile[] = []

  const sqliteSaveUser = vi.fn(async (profile: UserProfile) => {
    const snapshot = jsonCopy(profile)
    submittedProfiles.push(snapshot)
    const result = await saveHandler(snapshot)
    if (result.ok) persistedProfile = jsonCopy(snapshot)
    return result
  })

  const sqliteGetUser = vi.fn(async () => {
    loadCount += 1
    return persistedProfile === null
      ? { ok: false }
      : { ok: true, user: jsonCopy(persistedProfile) }
  })

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: { sqliteSaveUser, sqliteGetUser },
  })

  return {
    getPersistedProfile: () => persistedProfile === null ? null : jsonCopy(persistedProfile),
    getSubmittedProfiles: () => jsonCopy(submittedProfiles),
    getLoadCount: () => loadCount,
    getSaveCount: () => submittedProfiles.length,
  }
}

function makeCleanupFailure(errors: unknown[]): CleanupFailure {
  const error = new Error('Profile avatar fixture cleanup recorded ' + errors.length + ' error(s)') as CleanupFailure
  error.cleanupErrors = errors
  return error
}

function createOwnedMount(): OwnedMount {
  const host = document.createElement('div')
  host.dataset.profileAvatarTestHost = 'true'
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
    if (cleanupErrors.length > 0) throw makeCleanupFailure([error, ...cleanupErrors])
    throw error
  }
}

async function mountProfileView(profile: UserProfile | null = makeProfile()): Promise<OwnedMount> {
  installInMemoryApi(profile)
  const owner = createOwnedMount()
  mountIntoOwnedMount(owner, ProfileView)
  await flushPublicUpdates()
  return owner
}

function unmountOwnedMount(owner: OwnedMount): void {
  const errors: unknown[] = []
  cleanupOwnedMount(owner, errors)
  if (errors.length > 0) throw makeCleanupFailure(errors)
}

function requireAvatarInput(owner: OwnedMount): HTMLInputElement {
  const input = owner.host.querySelector<HTMLInputElement>('input[type="file"]')
  expect(input, 'Expected a public local avatar file input').not.toBeNull()
  if (!input) throw new Error('Expected a public local avatar file input')

  const labelText = Array.from(input.labels ?? [])
    .map((label) => label.textContent ?? '')
    .join(' ')
  expect(labelText, 'The local picker needs a public avatar label').toMatch(/头像/)
  const accept = input.accept.toLowerCase()
  for (const mimeType of ['image/png', 'image/jpeg', 'image/webp']) {
    expect(accept, 'The picker should advertise ' + mimeType).toContain(mimeType)
  }
  return input
}

function requireAvatarButton(owner: OwnedMount, name: '保存头像' | '重置头像'): HTMLButtonElement {
  const button = Array.from(owner.host.querySelectorAll<HTMLButtonElement>('button')).find((candidate) => {
    const accessibleName = candidate.getAttribute('aria-label') ?? candidate.textContent ?? ''
    return accessibleName.replace(/\s+/g, ' ').trim() === name
  })
  expect(button, 'Expected the public ' + name + ' button').not.toBeUndefined()
  if (!button) throw new Error('Expected the public ' + name + ' button')
  return button
}

function avatarImage(owner: OwnedMount): HTMLImageElement | null {
  return owner.host.querySelector<HTMLImageElement>('img[alt="用户头像"]')
}

function expectAvatarPreview(owner: OwnedMount, dataUrl: string): void {
  const image = avatarImage(owner)
  expect(image, 'Expected a visible public avatar preview').not.toBeNull()
  if (!image) throw new Error('Expected a visible public avatar preview')
  expect(image?.hidden).toBe(false)
  expect(image?.getAttribute('aria-hidden')).not.toBe('true')
  expect(getComputedStyle(image).display).not.toBe('none')
  expect(image?.getAttribute('src')).toBe(dataUrl)
}

function expectDefaultAvatar(owner: OwnedMount): void {
  expect(avatarImage(owner)).toBeNull()
  const fallback = owner.host.querySelector('[role="img"][aria-label="默认头像"]')
  expect(fallback, 'Expected the public default user avatar icon').not.toBeNull()
}

function visibleMessage(owner: OwnedMount, role: 'status' | 'alert'): HTMLElement {
  const message = owner.host.querySelector<HTMLElement>('[role="' + role + '"]')
  expect(message, 'Expected a visible public ' + role + ' message').not.toBeNull()
  if (!message) throw new Error('Expected a visible public ' + role + ' message')
  expect(message.hidden).toBe(false)
  expect(message.getAttribute('aria-hidden')).not.toBe('true')
  expect(getComputedStyle(message).display).not.toBe('none')
  expect(message.textContent?.trim().length).toBeGreaterThan(0)
  return message
}

function makeFile(name: string, type: string, size = 4): File {
  return new File([new Uint8Array(size)], name, { type })
}

function dispatchFileSelection(owner: OwnedMount, files: File[]): void {
  const input = requireAvatarInput(owner)
  Object.defineProperty(input, 'files', {
    configurable: true,
    enumerable: true,
    value: files as unknown as FileList,
  })
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

function createEventFor<T extends EventTarget>(target: T): Event {
  return { target, currentTarget: target } as unknown as Event
}

function makeReadJob(reader: ControlledFileReader, file: File): ControlledReadJob {
  let settled = false
  const job: ControlledReadJob = {
    file,
    complete(dataUrl) {
      if (settled) return
      settled = true
      dataUrlFiles.set(dataUrl, file)
      reader.result = dataUrl
      reader.readyState = ControlledFileReader.DONE
      reader.onload?.call(reader as unknown as FileReader, createEventFor(reader) as ProgressEvent<FileReader>)
      reader.dispatchEvent(new Event('load'))
      reader.onloadend?.call(reader as unknown as FileReader, createEventFor(reader) as ProgressEvent<FileReader>)
      reader.dispatchEvent(new Event('loadend'))
    },
    fail(message = 'controlled FileReader failure') {
      if (settled) return
      settled = true
      reader.error = new DOMException(message, 'NotReadableError')
      reader.readyState = ControlledFileReader.DONE
      reader.onerror?.call(reader as unknown as FileReader, createEventFor(reader) as ProgressEvent<FileReader>)
      reader.dispatchEvent(new Event('error'))
      reader.onloadend?.call(reader as unknown as FileReader, createEventFor(reader) as ProgressEvent<FileReader>)
      reader.dispatchEvent(new Event('loadend'))
    },
    get settled() { return settled },
  }
  controlledReadJobs.add(job)
  return job
}

class ControlledFileReader extends EventTarget {
  static readonly EMPTY = 0
  static readonly LOADING = 1
  static readonly DONE = 2

  result: string | ArrayBuffer | null = null
  error: DOMException | null = null
  readyState = ControlledFileReader.EMPTY
  onload: FileReader['onload'] = null
  onerror: FileReader['onerror'] = null
  onabort: FileReader['onabort'] = null
  onloadend: FileReader['onloadend'] = null

  constructor() {
    super()
  }

  readAsDataURL(blob: Blob): void {
    this.readyState = ControlledFileReader.LOADING
    makeReadJob(this, blob as File)
  }

  abort(): void {
    // A held load can still complete after cancellation, modelling an already-queued late callback.
    this.readyState = ControlledFileReader.DONE
  }
}

function makeImageDecodeJob(image: ControlledImage, source: string): ControlledDecodeJob {
  let resolvePromise: () => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<void>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)

  const job: ControlledDecodeJob = {
    file: dataUrlFiles.get(source) ?? null,
    promise,
    complete() {
      if (settled) return
      settled = true
      image.naturalWidth = 64
      image.naturalHeight = 64
      resolvePromise()
      image.onload?.call(image as unknown as GlobalEventHandlers, new Event('load'))
      image.dispatchEvent(new Event('load'))
    },
    fail(message = 'controlled image decode failure') {
      if (settled) return
      settled = true
      rejectPromise(new Error(message))
      image.onerror?.call(image as unknown as GlobalEventHandlers, new Event('error'))
      image.dispatchEvent(new Event('error'))
    },
    get settled() { return settled },
  }
  controlledDecodeJobs.add(job)
  return job
}

class ControlledImage extends EventTarget {
  naturalWidth = 0
  naturalHeight = 0
  onload: GlobalEventHandlers['onload'] = null
  onerror: GlobalEventHandlers['onerror'] = null
  private currentSource = ''
  private currentDecodeJob?: ControlledDecodeJob
  private currentDecodePromise?: Promise<void>

  constructor() {
    super()
  }

  get src(): string {
    return this.currentSource
  }

  set src(value: string) {
    this.currentSource = value
    this.currentDecodeJob = makeImageDecodeJob(this, value)
    this.currentDecodePromise = this.currentDecodeJob.promise
  }

  decode(): Promise<void> {
    return this.currentDecodePromise ?? Promise.resolve()
  }
}

function makeBitmapDecodeJob(file: File | null): {
  job: ControlledDecodeJob
  promise: Promise<ImageBitmap>
} {
  let resolvePromise: (bitmap: ImageBitmap) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<ImageBitmap>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)

  const job: ControlledDecodeJob = {
    file,
    complete() {
      if (settled) return
      settled = true
      const bitmap = { width: 64, height: 64, close() {} } as unknown as ImageBitmap
      resolvePromise(bitmap)
    },
    fail(message = 'controlled bitmap decode failure') {
      if (settled) return
      settled = true
      rejectPromise(new Error(message))
    },
    get settled() { return settled },
  }
  controlledDecodeJobs.add(job)
  return { job, promise }
}

function controlledCreateImageBitmap(source: unknown): Promise<ImageBitmap> {
  const file = source instanceof File
    ? source
    : typeof source === 'string'
      ? dataUrlFiles.get(source) ?? null
      : null
  return makeBitmapDecodeJob(file).promise
}

function installControlledFileApis(): void {
  const descriptors = [
    ['FileReader', priorFileReaderDescriptor],
    ['Image', priorImageDescriptor],
    ['createImageBitmap', priorCreateImageBitmapDescriptor],
  ] as const
  for (const [key, descriptor] of descriptors) {
    if (descriptor?.configurable === false) {
      throw new Error('Cannot safely replace a non-configurable window.' + key + ' fixture')
    }
  }

  Object.defineProperty(window, 'FileReader', {
    configurable: true,
    writable: true,
    value: ControlledFileReader as unknown as typeof FileReader,
  })
  Object.defineProperty(window, 'Image', {
    configurable: true,
    writable: true,
    value: ControlledImage as unknown as typeof Image,
  })
  Object.defineProperty(window, 'createImageBitmap', {
    configurable: true,
    writable: true,
    value: controlledCreateImageBitmap as unknown as typeof createImageBitmap,
  })
}

function findReadJob(file: File): ControlledReadJob | undefined {
  return Array.from(controlledReadJobs).find((job) => job.file === file && !job.settled)
}

function requireReadJob(file: File): ControlledReadJob {
  const job = findReadJob(file)
  expect(job, 'Expected a controlled FileReader job for the selected file').toBeDefined()
  if (!job) throw new Error('Expected a controlled FileReader job for the selected file')
  return job
}

function findDecodeJob(file: File): ControlledDecodeJob | undefined {
  return Array.from(controlledDecodeJobs).find((job) => job.file === file && !job.settled)
}

function requireDecodeJob(file: File): ControlledDecodeJob {
  const job = findDecodeJob(file)
  expect(job, 'Expected a controlled image decode job for the selected file').toBeDefined()
  if (!job) throw new Error('Expected a controlled image decode job for the selected file')
  return job
}

async function flushPublicUpdates(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function selectAndDecode(owner: OwnedMount, file: File, dataUrl: string): Promise<void> {
  dispatchFileSelection(owner, [file])
  await flushPublicUpdates()
  requireReadJob(file).complete(dataUrl)
  await flushPublicUpdates()
  requireDecodeJob(file).complete()
  await flushPublicUpdates()
}

function createExternalSentinel(): HTMLButtonElement {
  const sentinel = document.createElement('button')
  sentinel.type = 'button'
  sentinel.textContent = 'external sentinel'
  sentinel.dataset.profileAvatarExternalSentinel = 'true'
  document.body.append(sentinel)
  externalSentinels.add(sentinel)
  return sentinel
}

function restoreDescriptor(target: object, key: PropertyKey, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(target, key, descriptor)
  else Reflect.deleteProperty(target, key)
}

async function cleanupOwnedFixtures(): Promise<void> {
  const errors: unknown[] = []
  for (const owner of Array.from(ownedMounts)) cleanupOwnedMount(owner, errors)

  for (const gate of heldSaveGates) {
    try {
      gate.release()
    } catch (error) {
      errors.push(error)
    }
  }
  for (const job of controlledReadJobs) {
    if (!job.settled) {
      try {
        job.complete(PNG_DATA_URL)
      } catch (error) {
        errors.push(error)
      }
    }
  }
  for (let drain = 0; drain < 4; drain += 1) {
    for (const job of controlledDecodeJobs) {
      if (!job.settled) {
        try {
          job.complete()
        } catch (error) {
          errors.push(error)
        }
      }
    }
    try {
      await flushPublicUpdates()
    } catch (error) {
      errors.push(error)
    }
    for (const job of controlledReadJobs) {
      if (!job.settled) {
        try {
          job.complete(PNG_DATA_URL)
        } catch (error) {
          errors.push(error)
        }
      }
    }
  }

  try {
    await Promise.allSettled(Array.from(heldSaveGates, (gate) => gate.promise))
  } catch (error) {
    errors.push(error)
  }
  for (const sentinel of externalSentinels) {
    try {
      sentinel.remove()
    } catch (error) {
      errors.push(error)
    }
  }

  const restores: Array<() => void> = [
    () => restoreDescriptor(window, 'electronAPI', priorElectronApiDescriptor),
    () => restoreDescriptor(window, 'FileReader', priorFileReaderDescriptor),
    () => restoreDescriptor(window, 'Image', priorImageDescriptor),
    () => restoreDescriptor(window, 'createImageBitmap', priorCreateImageBitmapDescriptor),
  ]
  for (const restore of restores) {
    try {
      restore()
    } catch (error) {
      errors.push(error)
    }
  }
  try {
    vi.restoreAllMocks()
  } catch (error) {
    errors.push(error)
  }

  heldSaveGates.clear()
  controlledReadJobs.clear()
  controlledDecodeJobs.clear()
  dataUrlFiles.clear()
  externalSentinels.clear()
  if (errors.length > 0) throw makeCleanupFailure(errors)
}

beforeEach(() => {
  priorElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  priorFileReaderDescriptor = Object.getOwnPropertyDescriptor(window, 'FileReader')
  priorImageDescriptor = Object.getOwnPropertyDescriptor(window, 'Image')
  priorCreateImageBitmapDescriptor = Object.getOwnPropertyDescriptor(window, 'createImageBitmap')

  if (priorElectronApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }
  installControlledFileApis()
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  await cleanupOwnedFixtures()
})

describe('real SaveManager avatar data contract through an in-memory Electron API', () => {
  it('saves and reloads the optional raster data URL while preserving all five profile metadata fields', async () => {
    const initial = makeProfile()
    const api = installInMemoryApi(initial)
    const saved = { ...initial, avatarDataUrl: PNG_DATA_URL }

    expect(await saveManager.saveUserProfile(saved)).toBe(true)
    expect(api.getSubmittedProfiles()).toEqual([saved])
    expect(api.getPersistedProfile()).toEqual(saved)
    expect(await saveManager.loadUserProfile()).toEqual(saved)
    expect(api.getLoadCount()).toBe(1)
  })

  it('keeps the exact legacy five-field shape without adding an empty avatar field', async () => {
    const legacy = makeProfile()
    const api = installInMemoryApi(legacy)

    const loaded = await saveManager.loadUserProfile()

    expect(loaded).toEqual(fiveFieldProfile(legacy))
    expect(Object.prototype.hasOwnProperty.call(loaded, 'avatarDataUrl')).toBe(false)
    expect(api.getPersistedProfile()).toEqual(legacy)
  })

  it.each([
    ['http URL', 'https://example.invalid/avatar.png'],
    ['file URL', 'file:///synthetic/avatar.png'],
    ['blob URL', 'blob:https://example.invalid/synthetic-id'],
    ['script URL', 'javascript:synthetic()'],
    ['SVG data URL', 'data:image/svg+xml;base64,PHN2Zz4='],
    ['non-base64 raster data URL', 'data:image/png,synthetic'],
    ['synthetic disk path', 'C:\\fixtures\\avatar.png'],
  ] as const)('does not hydrate an untrusted %s as a saved avatar', async (_label, value) => {
    const persisted = { ...makeProfile(), avatarDataUrl: value }
    const api = installInMemoryApi(persisted)

    const loaded = await saveManager.loadUserProfile()

    expect(loaded).toEqual(fiveFieldProfile(persisted))
    expect(Object.prototype.hasOwnProperty.call(loaded, 'avatarDataUrl')).toBe(false)
    expect(api.getPersistedProfile()).toEqual(persisted)
  })
})

describe('ProfileView public avatar contract', () => {
  it('shows a labelled raster picker and a default user icon for a legacy profile', async () => {
    const owner = await mountProfileView(makeProfile())

    const input = requireAvatarInput(owner)
    expect(input.disabled).toBe(false)
    expectDefaultAvatar(owner)
  })

  it('renders an existing saved raster avatar from the real SaveManager loader', async () => {
    const saved = { ...makeProfile(), avatarDataUrl: JPEG_DATA_URL }
    const owner = await mountProfileView(saved)

    expectAvatarPreview(owner, JPEG_DATA_URL)
    expect(owner.host.querySelector('[role="img"][aria-label="默认头像"]')).toBeNull()
  })

  it('keeps a file at the 2 MiB boundary as an unsaved draft until explicitly saved', async () => {
    const initial = makeProfile()
    const api = installInMemoryApi(initial)
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const file = makeFile('maximum-avatar.png', 'image/png', MAX_AVATAR_FILE_BYTES)

    await selectAndDecode(owner, file, PNG_DATA_URL)

    expectAvatarPreview(owner, PNG_DATA_URL)
    expect(api.getSaveCount()).toBe(0)
    expect(api.getPersistedProfile()).toEqual(initial)
  })

  it('saves an avatar only after an explicit action and reloads it through the real service', async () => {
    const initial = makeProfile()
    const api = installInMemoryApi(initial)
    const firstOwner = createOwnedMount()
    mountIntoOwnedMount(firstOwner, ProfileView)
    await flushPublicUpdates()
    const file = makeFile('avatar.png', 'image/png')

    await selectAndDecode(firstOwner, file, PNG_DATA_URL)
    expect(api.getSaveCount()).toBe(0)
    expect(api.getPersistedProfile()).toEqual(initial)

    requireAvatarButton(firstOwner, '保存头像').click()
    await flushPublicUpdates()

    const expected = { ...initial, avatarDataUrl: PNG_DATA_URL }
    expect(api.getSaveCount()).toBe(1)
    expect(api.getSubmittedProfiles()).toEqual([expected])
    expect(api.getPersistedProfile()).toEqual(expected)

    unmountOwnedMount(firstOwner)
    const secondOwner = createOwnedMount()
    mountIntoOwnedMount(secondOwner, ProfileView)
    await flushPublicUpdates()
    expectAvatarPreview(secondOwner, PNG_DATA_URL)
    expect(api.getLoadCount()).toBe(2)
  })

  it('treats reset as a draft and removes the optional field only after explicit save', async () => {
    const initial = { ...makeProfile(), avatarDataUrl: PNG_DATA_URL }
    const api = installInMemoryApi(initial)
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()

    expectAvatarPreview(owner, PNG_DATA_URL)
    requireAvatarButton(owner, '重置头像').click()
    await nextTick()
    expectDefaultAvatar(owner)
    expect(api.getSaveCount()).toBe(0)
    expect(api.getPersistedProfile()).toEqual(initial)

    requireAvatarButton(owner, '保存头像').click()
    await flushPublicUpdates()

    const expected = makeProfile()
    expect(api.getSaveCount()).toBe(1)
    expect(api.getSubmittedProfiles()).toEqual([expected])
    expect(api.getPersistedProfile()).toEqual(expected)
    expect(Object.prototype.hasOwnProperty.call(api.getPersistedProfile(), 'avatarDataUrl')).toBe(false)
  })

  it('leaves the current draft unchanged when the file picker returns no file', async () => {
    const api = installInMemoryApi(makeProfile())
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const selected = makeFile('selected.png', 'image/png')
    await selectAndDecode(owner, selected, PNG_DATA_URL)
    const readCount = controlledReadJobs.size

    dispatchFileSelection(owner, [])
    await flushPublicUpdates()

    expectAvatarPreview(owner, PNG_DATA_URL)
    expect(controlledReadJobs.size).toBe(readCount)
    expect(api.getSaveCount()).toBe(0)
  })

  it.each([
    ['unsupported SVG', () => makeFile('vector.svg', 'image/svg+xml')],
    ['unknown binary type', () => makeFile('unknown.bin', 'application/octet-stream')],
    ['empty file', () => makeFile('empty.png', 'image/png', 0)],
    ['file one byte over the limit', () => makeFile('too-large.png', 'image/png', MAX_AVATAR_FILE_BYTES + 1)],
  ] as const)('rejects %s without replacing the current preview or saving', async (_label, makeCandidate) => {
    const api = installInMemoryApi(makeProfile())
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const selected = makeFile('selected.png', 'image/png')
    await selectAndDecode(owner, selected, PNG_DATA_URL)
    const candidate = makeCandidate()
    const readCount = controlledReadJobs.size

    dispatchFileSelection(owner, [candidate])
    await flushPublicUpdates()

    visibleMessage(owner, 'alert')
    expectAvatarPreview(owner, PNG_DATA_URL)
    expect(controlledReadJobs.size).toBe(readCount)
    expect(api.getSaveCount()).toBe(0)
  })

  it('rejects an encoded result above the bounded data URL size before it can become a preview', async () => {
    const api = installInMemoryApi(makeProfile())
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const file = makeFile('small.png', 'image/png')
    dispatchFileSelection(owner, [file])
    await flushPublicUpdates()
    const oversizedDataUrl = 'data:image/png;base64,' + 'A'.repeat(MAX_AVATAR_DATA_URL_CHARS)

    requireReadJob(file).complete(oversizedDataUrl)
    await flushPublicUpdates()

    visibleMessage(owner, 'alert')
    expect(avatarImage(owner)).toBeNull()
    expect(api.getSaveCount()).toBe(0)
  })

  it.each(['read failure', 'decode failure'] as const)(
    'preserves the previous preview and reports a public error after %s',
    async (failureMode) => {
      const api = installInMemoryApi(makeProfile())
      const owner = createOwnedMount()
      mountIntoOwnedMount(owner, ProfileView)
      await flushPublicUpdates()
      const selected = makeFile('selected.png', 'image/png')
      await selectAndDecode(owner, selected, PNG_DATA_URL)
      const candidate = makeFile('broken.png', 'image/png')
      dispatchFileSelection(owner, [candidate])
      await flushPublicUpdates()

      if (failureMode === 'read failure') {
        requireReadJob(candidate).fail()
      } else {
        requireReadJob(candidate).complete(PNG_DATA_URL)
        await flushPublicUpdates()
        requireDecodeJob(candidate).fail()
      }
      await flushPublicUpdates()

      expectAvatarPreview(owner, PNG_DATA_URL)
      visibleMessage(owner, 'alert')
      expect(api.getSaveCount()).toBe(0)
    },
  )

  it.each(['false result', 'rejected bridge'] as const)(
    'keeps the draft retryable and persisted avatar unchanged after a %s',
    async (failureMode) => {
      const initial = { ...makeProfile(), avatarDataUrl: JPEG_DATA_URL }
      let saveAttempts = 0
      const api = installInMemoryApi(initial, async () => {
        saveAttempts += 1
        if (saveAttempts === 1 && failureMode === 'rejected bridge') {
          throw new Error('controlled in-memory bridge rejection')
        }
        if (saveAttempts === 1) return { ok: false, message: 'controlled in-memory failure' }
        return { ok: true }
      })
      const owner = createOwnedMount()
      mountIntoOwnedMount(owner, ProfileView)
      await flushPublicUpdates()
      const candidate = makeFile('new-avatar.png', 'image/png')
      await selectAndDecode(owner, candidate, PNG_DATA_URL)
      expectAvatarPreview(owner, PNG_DATA_URL)

      requireAvatarButton(owner, '保存头像').click()
      await flushPublicUpdates()

      visibleMessage(owner, 'alert')
      expectAvatarPreview(owner, PNG_DATA_URL)
      expect(requireAvatarButton(owner, '保存头像').disabled).toBe(false)
      expect(api.getSaveCount()).toBe(1)
      expect(api.getPersistedProfile()).toEqual(initial)

      requireAvatarButton(owner, '保存头像').click()
      await flushPublicUpdates()

      expect(api.getSaveCount()).toBe(2)
      expect(api.getPersistedProfile()).toEqual({ ...initial, avatarDataUrl: PNG_DATA_URL })
      expect(owner.host.querySelector('[role="alert"]')).toBeNull()
    },
  )

  it('locks profile editing and avatar actions during a pending save and accepts only one submission', async () => {
    const gate = deferred({ ok: false, message: 'released by fixture cleanup' })
    const initial = makeProfile()
    const api = installInMemoryApi(initial, () => gate.promise)
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const selected = makeFile('selected.png', 'image/png')
    await selectAndDecode(owner, selected, PNG_DATA_URL)

    const saveButton = requireAvatarButton(owner, '保存头像')
    saveButton.click()
    saveButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()

    visibleMessage(owner, 'status')
    const avatarInput = requireAvatarInput(owner)
    const resetButton = requireAvatarButton(owner, '重置头像')
    const nameInput = owner.host.querySelector<HTMLInputElement>('#userName')
    expect(nameInput).not.toBeNull()
    expect(avatarInput.disabled).toBe(true)
    expect(resetButton.disabled).toBe(true)
    expect(requireAvatarButton(owner, '保存头像').disabled).toBe(true)
    expect(nameInput?.disabled || nameInput?.readOnly).toBe(true)
    expect(api.getSaveCount()).toBe(1)
    expect(api.getPersistedProfile()).toEqual(initial)

    gate.resolve({ ok: true })
    await Promise.allSettled([gate.promise])
    await flushPublicUpdates()

    expect(api.getPersistedProfile()).toEqual({ ...initial, avatarDataUrl: PNG_DATA_URL })
  })

  it('keeps the later B selection when the earlier A read and decode finish late', async () => {
    const api = installInMemoryApi(makeProfile())
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const fileA = makeFile('first.png', 'image/png')
    const fileB = makeFile('second.jpg', 'image/jpeg')

    dispatchFileSelection(owner, [fileA])
    await flushPublicUpdates()
    dispatchFileSelection(owner, [fileB])
    await flushPublicUpdates()
    requireReadJob(fileB).complete(JPEG_DATA_URL)
    await flushPublicUpdates()
    requireDecodeJob(fileB).complete()
    await flushPublicUpdates()
    expectAvatarPreview(owner, JPEG_DATA_URL)

    requireReadJob(fileA).complete(PNG_DATA_URL)
    await flushPublicUpdates()
    const lateDecode = findDecodeJob(fileA)
    lateDecode?.complete()
    await flushPublicUpdates()

    expectAvatarPreview(owner, JPEG_DATA_URL)
    expect(api.getSaveCount()).toBe(0)
  })

  it('ignores late file read and decode callbacks after unmount without touching another DOM or focus', async () => {
    const api = installInMemoryApi(makeProfile())
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const file = makeFile('late.png', 'image/png')
    dispatchFileSelection(owner, [file])
    await flushPublicUpdates()

    const sentinel = createExternalSentinel()
    sentinel.focus()
    expect(document.activeElement).toBe(sentinel)
    unmountOwnedMount(owner)
    expect(owner.host.isConnected).toBe(false)

    requireReadJob(file).complete(PNG_DATA_URL)
    await flushPublicUpdates()
    findDecodeJob(file)?.complete()
    await flushPublicUpdates()

    expect(sentinel.isConnected).toBe(true)
    expect(document.activeElement).toBe(sentinel)
    expect(api.getSaveCount()).toBe(0)
  })

  it('unmounts a captured Vue app when a public mount fails partway through', () => {
    const mountFailure = new Error('controlled partial ProfileView fixture mount')
    let componentUnmounted = false
    const PartialMountProbe = defineComponent({
      setup() {
        onMounted(() => { throw mountFailure })
        onUnmounted(() => { componentUnmounted = true })
        return () => h('div', 'partial avatar fixture')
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

describe('Stage2 additive avatar boundaries', () => {
  it.each(['selection', 'reset'] as const)('keeps an avatar %s draft separate from nickname blur, then saves explicitly with profile metadata', async (draftKind) => {
    const initial = { ...makeProfile(), avatarDataUrl: JPEG_DATA_URL }
    const api = installInMemoryApi(initial)
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()

    if (draftKind === 'selection') {
      await selectAndDecode(owner, makeFile('draft.png', 'image/png'), PNG_DATA_URL)
      expectAvatarPreview(owner, PNG_DATA_URL)
    } else {
      requireAvatarButton(owner, '重置头像').click()
      await flushPublicUpdates()
      expectDefaultAvatar(owner)
      expect(api.getSaveCount()).toBe(0)
    }
    const nameInput = owner.host.querySelector<HTMLInputElement>('#userName')
    expect(nameInput).not.toBeNull()
    if (!nameInput) throw new Error('Expected the public profile name input')
    nameInput.value = '更新后的名称'
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPublicUpdates()
    nameInput.dispatchEvent(new Event('blur'))
    await flushPublicUpdates()

    const nameOnlyProfile = { ...initial, name: '更新后的名称' }
    expect(api.getSubmittedProfiles()).toEqual([nameOnlyProfile])
    expect(api.getPersistedProfile()).toEqual(nameOnlyProfile)
    if (draftKind === 'selection') expectAvatarPreview(owner, PNG_DATA_URL)
    else expectDefaultAvatar(owner)

    requireAvatarButton(owner, '保存头像').click()
    await flushPublicUpdates()

    const savedAvatarProfile = draftKind === 'selection'
      ? { ...nameOnlyProfile, avatarDataUrl: PNG_DATA_URL }
      : fiveFieldProfile(nameOnlyProfile)
    expect(api.getSubmittedProfiles()).toEqual([nameOnlyProfile, savedAvatarProfile])
    expect(api.getPersistedProfile()).toEqual(savedAvatarProfile)
    expect(owner.host.querySelector('[role="alert"]')).toBeNull()
  })

  it('does not submit a duplicate avatar after the same confirmed name and image are saved', async () => {
    const initial = makeProfile()
    const api = installInMemoryApi(initial)
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()

    await selectAndDecode(owner, makeFile('first.png', 'image/png'), PNG_DATA_URL)
    requireAvatarButton(owner, '保存头像').click()
    await flushPublicUpdates()
    expect(api.getSaveCount()).toBe(1)

    await selectAndDecode(owner, makeFile('same-again.png', 'image/png'), PNG_DATA_URL)
    requireAvatarButton(owner, '保存头像').click()
    await flushPublicUpdates()

    expect(api.getSaveCount()).toBe(1)
    expect(api.getPersistedProfile()).toEqual({ ...initial, avatarDataUrl: PNG_DATA_URL })
    expect(owner.host.querySelector('button[aria-label="保存头像"]')).toBeNull()
  })

  it('loads a valid WebP data URL through the real loader and preserves the five existing metadata fields', async () => {
    const webpDataUrl = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA=='
    const persisted = { ...makeProfile(), avatarDataUrl: webpDataUrl }
    const api = installInMemoryApi(persisted)

    expect(await saveManager.loadUserProfile()).toEqual(persisted)
    expect(api.getLoadCount()).toBe(1)
  })

  it.each([
    ['malformed base64', 'data:image/png;base64,A==='],
    ['over-limit data URL', 'data:image/png;base64,' + 'AAAA'.repeat(Math.ceil(MAX_AVATAR_DATA_URL_CHARS / 4))],
  ] as const)('rejects %s from the real loader without changing the stored profile', async (_label, avatarDataUrl) => {
    const persisted = { ...makeProfile(), avatarDataUrl }
    const api = installInMemoryApi(persisted)

    expect(await saveManager.loadUserProfile()).toEqual(fiveFieldProfile(persisted))
    expect(api.getPersistedProfile()).toEqual(persisted)
    expect(api.getLoadCount()).toBe(1)
  })
})

describe('Stage2B maximum-size and late-decode boundaries', () => {
  function makeMaximumPngDataUrl(): string {
    const encodedLength = 4 * Math.ceil(MAX_AVATAR_FILE_BYTES / 3)
    const base64 = 'A'.repeat(encodedLength - 1) + '='
    return 'data:image/png;base64,' + base64
  }

  it('loads the syntactically valid full 2 MiB PNG base64 URL through the real loader with all metadata', async () => {
    const avatarDataUrl = makeMaximumPngDataUrl()
    const persisted = { ...makeProfile(), avatarDataUrl }
    const api = installInMemoryApi(persisted)

    expect(await saveManager.loadUserProfile()).toEqual(persisted)
    expect(api.getLoadCount()).toBe(1)
    expect(api.getPersistedProfile()).toEqual(persisted)
  })

  it('shows the full-size PNG base64 URL after controlled read and decode as an unsaved draft', async () => {
    const initial = makeProfile()
    const api = installInMemoryApi(initial)
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const file = makeFile('maximum-encoded.png', 'image/png', MAX_AVATAR_FILE_BYTES)
    const avatarDataUrl = makeMaximumPngDataUrl()

    dispatchFileSelection(owner, [file])
    await flushPublicUpdates()
    requireReadJob(file).complete(avatarDataUrl)
    await flushPublicUpdates()
    requireDecodeJob(file).complete()
    await flushPublicUpdates()

    expectAvatarPreview(owner, avatarDataUrl)
    expect(api.getSaveCount()).toBe(0)
    expect(api.getPersistedProfile()).toEqual(initial)
  })

  it('rejects a valid data URL whose MIME differs from the file before decode or save', async () => {
    const initial = { ...makeProfile(), avatarDataUrl: JPEG_DATA_URL }
    const api = installInMemoryApi(initial)
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const mismatchedFile = makeFile('wrong-type.webp', 'image/webp')

    dispatchFileSelection(owner, [mismatchedFile])
    await flushPublicUpdates()
    requireReadJob(mismatchedFile).complete(PNG_DATA_URL)
    await flushPublicUpdates()

    visibleMessage(owner, 'alert')
    expectAvatarPreview(owner, JPEG_DATA_URL)
    expect(findDecodeJob(mismatchedFile)).toBeUndefined()
    expect(api.getSaveCount()).toBe(0)
    expect(api.getPersistedProfile()).toEqual(initial)
  })

  it('keeps B visible when A completes after B has already entered and finished image decode', async () => {
    const api = installInMemoryApi(makeProfile())
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const fileA = makeFile('decode-pending-a.png', 'image/png')
    const fileB = makeFile('decode-pending-b.jpg', 'image/jpeg')

    dispatchFileSelection(owner, [fileA])
    await flushPublicUpdates()
    requireReadJob(fileA).complete(PNG_DATA_URL)
    await flushPublicUpdates()
    const lateDecodeA = requireDecodeJob(fileA)

    dispatchFileSelection(owner, [fileB])
    await flushPublicUpdates()
    requireReadJob(fileB).complete(JPEG_DATA_URL)
    await flushPublicUpdates()
    requireDecodeJob(fileB).complete()
    await flushPublicUpdates()
    expectAvatarPreview(owner, JPEG_DATA_URL)

    lateDecodeA.complete()
    await flushPublicUpdates()

    expectAvatarPreview(owner, JPEG_DATA_URL)
    expect(api.getSaveCount()).toBe(0)
  })

  it('keeps reset as an unsaved default-avatar draft when a pending decode completes late', async () => {
    const initial = { ...makeProfile(), avatarDataUrl: JPEG_DATA_URL }
    const api = installInMemoryApi(initial)
    const owner = createOwnedMount()
    mountIntoOwnedMount(owner, ProfileView)
    await flushPublicUpdates()
    const file = makeFile('reset-during-decode.png', 'image/png')

    dispatchFileSelection(owner, [file])
    await flushPublicUpdates()
    requireReadJob(file).complete(PNG_DATA_URL)
    await flushPublicUpdates()
    const lateDecode = requireDecodeJob(file)

    requireAvatarButton(owner, '重置头像').click()
    await flushPublicUpdates()
    expectDefaultAvatar(owner)
    expect(requireAvatarButton(owner, '保存头像').disabled).toBe(false)
    expect(api.getSaveCount()).toBe(0)
    expect(api.getPersistedProfile()).toEqual(initial)

    lateDecode.complete()
    await flushPublicUpdates()

    expectDefaultAvatar(owner)
    expect(api.getSaveCount()).toBe(0)
    expect(api.getPersistedProfile()).toEqual(initial)
  })
})
