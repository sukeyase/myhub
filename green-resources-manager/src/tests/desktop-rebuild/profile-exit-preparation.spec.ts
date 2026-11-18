import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, type App, type ComponentPublicInstance, type Plugin } from 'vue'

interface UserProfile {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
  avatarDataUrl?: string
}

interface ProfileReadOptions {
  rejectOnReadFailure?: boolean
  requireTrustedRead?: boolean
}

interface ExitResult {
  ok: boolean
  code?: string
}

interface ProfileExitApi {
  prepareExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
  commitExit(attemptId: string): Promise<ExitResult>
}

type LoadUserProfile = (options?: ProfileReadOptions) => Promise<UserProfile>
type SaveUserProfile = (profile: UserProfile) => Promise<boolean>

const profileBoundary = vi.hoisted(() => ({
  loadUserProfile: vi.fn<LoadUserProfile>(),
  saveUserProfile: vi.fn<SaveUserProfile>(),
}))

vi.mock('../../utils/SaveManager.ts', () => ({ default: profileBoundary }))

import ProfileView from '../../pages/user/ProfileView.vue'

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
  release(): void
  readonly settled: boolean
}

interface Observed<T> {
  promise: Promise<T>
  settled: boolean
  fulfilled?: boolean
  value?: T
  reason?: unknown
}

interface OwnedMount {
  host: HTMLDivElement
  appCapturePlugin: Plugin
  app?: App
  wrapper?: ReturnType<typeof mount>
  wrapperUnmounted: boolean
  appUnmounted: boolean
  exitApi?: ProfileExitApi
}

interface ControlledReadJob {
  file: File
  reader: ControlledFileReader
  complete(dataUrl: string): void
  fail(message?: string): void
  readonly settled: boolean
}

interface ControlledImageJob {
  file: File | null
  image: ControlledImage
  promise: Promise<void>
  complete(): void
  fail(message?: string): void
  readonly settled: boolean
}

interface ControlledBitmapJob {
  file: File | null
  promise: Promise<ImageBitmap>
  complete(): void
  fail(message?: string): void
  readonly settled: boolean
}

type ControlledEventHandler<T> = (this: T, event: Event) => unknown

const PNG_DATA_URL = 'data:image/png;base64,AQIDBA=='
const JPEG_DATA_URL = 'data:image/jpeg;base64,AQID'
const ownedMounts = new Set<OwnedMount>()
const heldSaveGates = new Set<Deferred<boolean>>()
const heldLoadGates = new Set<Deferred<UserProfile>>()
const controlledReadJobs = new Set<ControlledReadJob>()
const controlledImageJobs = new Set<ControlledImageJob>()
const controlledBitmapJobs = new Set<ControlledBitmapJob>()
const publicExitPromises = new Set<Promise<ExitResult>>()
const dataUrlFiles = new Map<string, File>()
const savedProfiles: UserProfile[] = []
const queuedSaveOutcomes: Array<() => Promise<boolean>> = []

let loadedProfile = makeProfile()
let priorFileReaderDescriptor: PropertyDescriptor | undefined
let priorImageDescriptor: PropertyDescriptor | undefined
let priorCreateImageBitmapDescriptor: PropertyDescriptor | undefined

function makeProfile(name = '本机用户'): UserProfile {
  return {
    name,
    joinDate: '2026-07-01T09:00:00.000Z',
    loginHistory: ['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'],
    checkInDays: ['2026-10-01', '2026-09-30'],
    totalUsageTime: 43200,
  }
}

function copyProfile(profile: UserProfile): UserProfile {
  const copy: UserProfile = {
    name: profile.name,
    joinDate: profile.joinDate,
    loginHistory: [...profile.loginHistory],
    checkInDays: [...profile.checkInDays],
    totalUsageTime: profile.totalUsageTime,
  }
  if (profile.avatarDataUrl !== undefined) copy.avatarDataUrl = profile.avatarDataUrl
  return copy
}

function expectFiveFieldProfile(
  profile: UserProfile,
  expectedName: string,
  expectedAvatarDataUrl?: string,
): void {
  const expectedKeys = ['checkInDays', 'joinDate', 'loginHistory', 'name', 'totalUsageTime']
  if (expectedAvatarDataUrl !== undefined) expectedKeys.push('avatarDataUrl')
  expect(Object.keys(profile).sort()).toEqual(expectedKeys.sort())
  expect(profile.name).toBe(expectedName)
  expect(profile.joinDate).toBe('2026-07-01T09:00:00.000Z')
  expect(profile.loginHistory).toEqual(['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'])
  expect(profile.checkInDays).toEqual(['2026-10-01', '2026-09-30'])
  expect(profile.totalUsageTime).toBe(43200)
  if (expectedAvatarDataUrl !== undefined) expect(profile.avatarDataUrl).toBe(expectedAvatarDataUrl)
}

function makeDeferred<T>(cleanupValue: T, registry: Set<Deferred<T>>): Deferred<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)

  const settle = (action: () => void) => {
    if (settled) return
    settled = true
    action()
  }
  const gate: Deferred<T> = {
    promise,
    resolve(value) { settle(() => resolvePromise(value)) },
    reject(reason) { settle(() => rejectPromise(reason)) },
    release() { settle(() => resolvePromise(cleanupValue)) },
    get settled() { return settled },
  }
  registry.add(gate)
  return gate
}

function deferredSave(): Deferred<boolean> {
  return makeDeferred(false, heldSaveGates)
}

function deferredLoad(cleanupValue = makeProfile()): Deferred<UserProfile> {
  return makeDeferred(cleanupValue, heldLoadGates)
}

function observe<T>(promise: Promise<T>): Observed<T> {
  const state: Observed<T> = { promise, settled: false }
  void promise.then(
    (value) => {
      state.settled = true
      state.fulfilled = true
      state.value = value
    },
    (reason: unknown) => {
      state.settled = true
      state.fulfilled = false
      state.reason = reason
    },
  )
  return state
}

function trackExit(promise: Promise<ExitResult>): Promise<ExitResult> {
  publicExitPromises.add(promise)
  void promise.then(() => undefined, () => undefined)
  return promise
}

function isProfileExitApi(value: unknown): value is ProfileExitApi {
  if (typeof value !== 'object' || value === null) return false
  return 'prepareExit' in value
    && typeof value.prepareExit === 'function'
    && 'abortExit' in value
    && typeof value.abortExit === 'function'
    && 'commitExit' in value
    && typeof value.commitExit === 'function'
}

function createOwnedMount(): OwnedMount {
  const host = document.createElement('div')
  host.dataset.profileExitPreparationHost = 'true'
  document.body.append(host)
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

  owner.exitApi = undefined
  try {
    owner.host.remove()
  } catch (error) {
    errors.push(error)
  }
  ownedMounts.delete(owner)
}

function mountProfileView(): OwnedMount {
  const owner = createOwnedMount()
  const ProfileExitTestParent = defineComponent({
    name: 'ProfileExitTestParent',
    setup() {
      return () => h(ProfileView, {
        ref: (instance: Element | ComponentPublicInstance | null) => {
          if (instance === null) {
            owner.exitApi = undefined
            return
          }
          if (!isProfileExitApi(instance)) {
            throw new Error('Expected the real ProfileView public exit API through its parent ref')
          }
          owner.exitApi = instance
        },
      })
    },
  })

  try {
    owner.wrapper = mount(ProfileExitTestParent, {
      attachTo: owner.host,
      global: { plugins: [owner.appCapturePlugin] },
    })
    return owner
  } catch (error) {
    const cleanupErrors: unknown[] = []
    cleanupOwnedMount(owner, cleanupErrors)
    if (cleanupErrors.length > 0) {
      throw new Error('ProfileView fixture mount failed and cleanup recorded ' + cleanupErrors.length + ' error(s)')
    }
    throw error
  }
}

function requireExitApi(owner: OwnedMount): ProfileExitApi {
  if (!owner.exitApi) throw new Error('Expected the real ProfileView public parent-ref API')
  return owner.exitApi
}

function prepareExit(owner: OwnedMount, attemptId: string): Promise<ExitResult> {
  return trackExit(requireExitApi(owner).prepareExit(attemptId))
}

function abortExit(owner: OwnedMount, attemptId: string): ExitResult {
  return requireExitApi(owner).abortExit(attemptId)
}

function commitExit(owner: OwnedMount, attemptId: string): Promise<ExitResult> {
  return trackExit(requireExitApi(owner).commitExit(attemptId))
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

function saveNameButton(owner: OwnedMount): HTMLButtonElement | null {
  return owner.host.querySelector<HTMLButtonElement>('button[aria-label="保存"]')
}

function requireAvatarButton(owner: OwnedMount, name: '保存头像' | '重置头像'): HTMLButtonElement {
  const button = Array.from(owner.host.querySelectorAll<HTMLButtonElement>('button')).find((candidate) => {
    const accessibleName = candidate.getAttribute('aria-label') ?? candidate.textContent ?? ''
    return accessibleName.replace(/\s+/g, ' ').trim() === name
  })
  if (!button) throw new Error('Expected the public ' + name + ' button')
  return button
}

function avatarImage(owner: OwnedMount): HTMLImageElement | null {
  return owner.host.querySelector<HTMLImageElement>('img[alt="用户头像"]')
}

function expectAvatarPreview(owner: OwnedMount, dataUrl: string): void {
  const image = avatarImage(owner)
  expect(image, 'Expected the public avatar preview').not.toBeNull()
  if (!image) throw new Error('Expected the public avatar preview')
  expect(image.hidden).toBe(false)
  expect(image.getAttribute('aria-hidden')).not.toBe('true')
  expect(getComputedStyle(image).display).not.toBe('none')
  expect(image.getAttribute('src')).toBe(dataUrl)
}

function expectDefaultAvatar(owner: OwnedMount): void {
  expect(avatarImage(owner)).toBeNull()
  expect(owner.host.querySelector('[role="img"][aria-label="默认头像"]')).not.toBeNull()
}

function visibleMessage(owner: OwnedMount, role: 'status' | 'alert'): HTMLElement {
  const message = owner.host.querySelector<HTMLElement>('[role="' + role + '"]')
  expect(message, 'Expected a visible public ' + role + ' message').not.toBeNull()
  if (!message) throw new Error('Expected a visible public ' + role + ' message')
  expect(message.hidden).toBe(false)
  expect(message.getAttribute('aria-hidden')).not.toBe('true')
  expect(getComputedStyle(message).display).not.toBe('none')
  expect(getComputedStyle(message).visibility).not.toBe('hidden')
  expect(message.textContent?.trim().length).toBeGreaterThan(0)
  return message
}

function setName(owner: OwnedMount, name: string): HTMLInputElement {
  const input = requireNameInput(owner)
  input.value = name
  input.dispatchEvent(new Event('input', { bubbles: true }))
  return input
}

function dispatchBlur(input: HTMLInputElement): void {
  input.dispatchEvent(new Event('blur'))
}

function dispatchEnter(input: HTMLInputElement): void {
  input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }))
}

function makeFile(name: string, type = 'image/png'): File {
  return new File([new Uint8Array([1, 2, 3, 4])], name, { type })
}

function selectAvatarFile(owner: OwnedMount, file: File): void {
  const input = requireAvatarInput(owner)
  const files = {
    0: file,
    length: 1,
    item(index: number): File | null { return index === 0 ? file : null },
    *[Symbol.iterator](): Generator<File, void, undefined> { yield file },
  }
  Object.defineProperty(input, 'files', {
    configurable: true,
    enumerable: true,
    value: files,
  })
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

function readEvent(target: EventTarget, type: string): Event {
  const event = new Event(type)
  Object.defineProperties(event, {
    target: { configurable: true, value: target },
    currentTarget: { configurable: true, value: target },
  })
  return event
}

class ControlledFileReader extends EventTarget {
  static readonly EMPTY = 0
  static readonly LOADING = 1
  static readonly DONE = 2

  result: string | ArrayBuffer | null = null
  error: DOMException | null = null
  readyState = ControlledFileReader.EMPTY
  onload: ControlledEventHandler<ControlledFileReader> | null = null
  onerror: ControlledEventHandler<ControlledFileReader> | null = null
  onabort: ControlledEventHandler<ControlledFileReader> | null = null
  onloadend: ControlledEventHandler<ControlledFileReader> | null = null

  readAsDataURL(blob: Blob): void {
    this.readyState = ControlledFileReader.LOADING
    const file = blob instanceof File
      ? blob
      : new File([blob], 'controlled-avatar.png', { type: blob.type || 'image/png' })
    makeReadJob(this, file)
  }

  abort(): void {
    if (this.readyState !== ControlledFileReader.LOADING) return
    this.readyState = ControlledFileReader.DONE
    this.emit('abort')
    this.emit('loadend')
  }

  emit(type: 'load' | 'error' | 'abort' | 'loadend'): void {
    const event = readEvent(this, type)
    this.dispatchEvent(event)
    const handler = type === 'load'
      ? this.onload
      : type === 'error'
        ? this.onerror
        : type === 'abort'
          ? this.onabort
          : this.onloadend
    handler?.call(this, event)
  }
}

function makeReadJob(reader: ControlledFileReader, file: File): ControlledReadJob {
  let settled = false
  const job: ControlledReadJob = {
    file,
    reader,
    complete(dataUrl) {
      if (settled) return
      settled = true
      dataUrlFiles.set(dataUrl, file)
      reader.result = dataUrl
      reader.error = null
      reader.readyState = ControlledFileReader.DONE
      reader.emit('load')
      reader.emit('loadend')
    },
    fail(message = 'controlled avatar read failure') {
      if (settled) return
      settled = true
      reader.error = new DOMException(message, 'NotReadableError')
      reader.readyState = ControlledFileReader.DONE
      reader.emit('error')
      reader.emit('loadend')
    },
    get settled() { return settled },
  }
  controlledReadJobs.add(job)
  return job
}

class ControlledImage extends EventTarget {
  naturalWidth = 0
  naturalHeight = 0
  width = 0
  height = 0
  onload: ControlledEventHandler<ControlledImage> | null = null
  onerror: ControlledEventHandler<ControlledImage> | null = null
  private currentSource = ''
  private currentJob?: ControlledImageJob

  get src(): string {
    return this.currentSource
  }

  set src(value: string) {
    this.currentSource = value
    this.currentJob = makeImageJob(this, dataUrlFiles.get(value) ?? null)
  }

  decode(): Promise<void> {
    return this.currentJob?.promise ?? Promise.resolve()
  }

  emit(type: 'load' | 'error'): void {
    const event = readEvent(this, type)
    this.dispatchEvent(event)
    const handler = type === 'load' ? this.onload : this.onerror
    handler?.call(this, event)
  }
}

class SyntheticImageBitmap implements ImageBitmap {
  readonly width = 64
  readonly height = 64
  readonly [Symbol.toStringTag] = 'ImageBitmap'

  close(): void {}
}

function makeImageJob(image: ControlledImage, file: File | null): ControlledImageJob {
  let resolvePromise: () => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<void>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)

  const job: ControlledImageJob = {
    file,
    image,
    promise,
    complete() {
      if (settled) return
      settled = true
      image.naturalWidth = 64
      image.naturalHeight = 64
      image.width = 64
      image.height = 64
      resolvePromise()
      image.emit('load')
    },
    fail(message = 'controlled image decode failure') {
      if (settled) return
      settled = true
      rejectPromise(new Error(message))
      image.emit('error')
    },
    get settled() { return settled },
  }
  controlledImageJobs.add(job)
  return job
}

function fileForBitmapSource(source: ImageBitmapSource | string): File | null {
  if (typeof source === 'string') return dataUrlFiles.get(source) ?? null
  if (source instanceof File) return source
  if (source instanceof ControlledImage) return dataUrlFiles.get(source.src) ?? null
  if ('src' in source && typeof source.src === 'string') return dataUrlFiles.get(source.src) ?? null
  return null
}

function makeBitmapJob(file: File | null): ControlledBitmapJob {
  let resolvePromise: (bitmap: ImageBitmap) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<ImageBitmap>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)

  const job: ControlledBitmapJob = {
    file,
    promise,
    complete() {
      if (settled) return
      settled = true
      resolvePromise(new SyntheticImageBitmap())
    },
    fail(message = 'controlled bitmap decode failure') {
      if (settled) return
      settled = true
      rejectPromise(new Error(message))
    },
    get settled() { return settled },
  }
  controlledBitmapJobs.add(job)
  return job
}

function controlledCreateImageBitmap(source: ImageBitmapSource | string): Promise<ImageBitmap> {
  return makeBitmapJob(fileForBitmapSource(source)).promise
}

function installControlledBrowserApis(): void {
  const descriptors = [
    ['FileReader', priorFileReaderDescriptor],
    ['Image', priorImageDescriptor],
    ['createImageBitmap', priorCreateImageBitmapDescriptor],
  ] as const
  for (const [name, descriptor] of descriptors) {
    if (descriptor?.configurable === false) {
      throw new Error('Cannot safely replace the controlled ' + name + ' browser boundary')
    }
  }
  Object.defineProperty(window, 'FileReader', {
    configurable: true,
    writable: true,
    value: ControlledFileReader,
  })
  Object.defineProperty(window, 'Image', {
    configurable: true,
    writable: true,
    value: ControlledImage,
  })
  Object.defineProperty(window, 'createImageBitmap', {
    configurable: true,
    writable: true,
    value: controlledCreateImageBitmap,
  })
}

function requireReadJob(file: File): ControlledReadJob {
  const job = Array.from(controlledReadJobs).find((candidate) => candidate.file === file && !candidate.settled)
  if (!job) throw new Error('Expected a pending controlled FileReader job for the selected avatar')
  return job
}

function pendingDecodeJobs(file: File): Array<ControlledImageJob | ControlledBitmapJob> {
  return [
    ...Array.from(controlledImageJobs).filter((job) => job.file === file && !job.settled),
    ...Array.from(controlledBitmapJobs).filter((job) => job.file === file && !job.settled),
  ]
}

async function finishAvatarDecodeJobs(file: File): Promise<void> {
  const firstPending = pendingDecodeJobs(file)
  expect(firstPending.length, 'Expected a controlled Image decode job for the selected avatar').toBeGreaterThan(0)
  for (let round = 0; round < 4; round += 1) {
    const pending = pendingDecodeJobs(file)
    if (pending.length === 0) break
    for (const job of pending) job.complete()
    await flushViewUpdates()
  }
}

async function failAvatarDecodeJobs(file: File): Promise<void> {
  const pending = pendingDecodeJobs(file)
  expect(pending.length, 'Expected a controlled Image decode job for the selected avatar').toBeGreaterThan(0)
  for (const job of pending) job.fail()
  await flushViewUpdates()
}

function dispatchAvatarSelection(owner: OwnedMount, file: File): void {
  selectAvatarFile(owner, file)
}

async function selectAndDecodeAvatar(owner: OwnedMount, file: File, dataUrl: string): Promise<void> {
  dispatchAvatarSelection(owner, file)
  await flushViewUpdates()
  requireReadJob(file).complete(dataUrl)
  await flushViewUpdates()
  await finishAvatarDecodeJobs(file)
  await flushViewUpdates()
}

async function flushViewUpdates(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
  await flushPromises()
}

function restoreDescriptor(target: object, key: PropertyKey, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(target, key, descriptor)
  else Reflect.deleteProperty(target, key)
}

async function drainOwnedAsyncWork(errors: unknown[]): Promise<void> {
  for (const gate of heldSaveGates) {
    try { gate.release() } catch (error) { errors.push(error) }
  }
  for (const gate of heldLoadGates) {
    try { gate.release() } catch (error) { errors.push(error) }
  }
  for (const job of controlledReadJobs) {
    if (!job.settled) {
      try { job.complete(PNG_DATA_URL) } catch (error) { errors.push(error) }
    }
  }

  for (let round = 0; round < 5; round += 1) {
    for (const job of controlledImageJobs) {
      if (!job.settled) {
        try { job.complete() } catch (error) { errors.push(error) }
      }
    }
    for (const job of controlledBitmapJobs) {
      if (!job.settled) {
        try { job.complete() } catch (error) { errors.push(error) }
      }
    }
    try { await flushViewUpdates() } catch (error) { errors.push(error) }
    for (const job of controlledReadJobs) {
      if (!job.settled) {
        try { job.complete(PNG_DATA_URL) } catch (error) { errors.push(error) }
      }
    }
  }

  const promises: Promise<unknown>[] = [
    ...Array.from(publicExitPromises),
    ...Array.from(heldSaveGates, (gate) => gate.promise),
    ...Array.from(heldLoadGates, (gate) => gate.promise),
    ...Array.from(controlledImageJobs, (job) => job.promise),
    ...Array.from(controlledBitmapJobs, (job) => job.promise),
  ]
  try { await Promise.allSettled(promises) } catch (error) { errors.push(error) }
  try { await flushViewUpdates() } catch (error) { errors.push(error) }

  if (Array.from(controlledReadJobs).some((job) => !job.settled)) {
    errors.push(new Error('A controlled FileReader job remained unsettled after owned cleanup'))
  }
  if (Array.from(controlledImageJobs).some((job) => !job.settled)) {
    errors.push(new Error('A controlled Image decode job remained unsettled after owned cleanup'))
  }
  if (Array.from(controlledBitmapJobs).some((job) => !job.settled)) {
    errors.push(new Error('A controlled bitmap decode job remained unsettled after owned cleanup'))
  }
}

async function closeOwnedScope(owner: OwnedMount): Promise<void> {
  const errors: unknown[] = []
  cleanupOwnedMount(owner, errors)
  await drainOwnedAsyncWork(errors)
  if (errors.length > 0) {
    throw new Error('Profile exit test scope cleanup recorded ' + errors.length + ' error(s)')
  }
}

async function cleanupOwnedFixtures(): Promise<void> {
  const errors: unknown[] = []
  for (const owner of Array.from(ownedMounts)) cleanupOwnedMount(owner, errors)
  await drainOwnedAsyncWork(errors)

  try { vi.restoreAllMocks() } catch (error) { errors.push(error) }
  try { restoreDescriptor(window, 'FileReader', priorFileReaderDescriptor) } catch (error) { errors.push(error) }
  try { restoreDescriptor(window, 'Image', priorImageDescriptor) } catch (error) { errors.push(error) }
  try {
    restoreDescriptor(window, 'createImageBitmap', priorCreateImageBitmapDescriptor)
  } catch (error) {
    errors.push(error)
  }

  ownedMounts.clear()
  heldSaveGates.clear()
  heldLoadGates.clear()
  controlledReadJobs.clear()
  controlledImageJobs.clear()
  controlledBitmapJobs.clear()
  publicExitPromises.clear()
  dataUrlFiles.clear()
  savedProfiles.length = 0
  queuedSaveOutcomes.length = 0
  if (errors.length > 0) {
    throw new Error('Profile exit fixture cleanup recorded ' + errors.length + ' error(s)')
  }
}

beforeEach(() => {
  priorFileReaderDescriptor = Object.getOwnPropertyDescriptor(window, 'FileReader')
  priorImageDescriptor = Object.getOwnPropertyDescriptor(window, 'Image')
  priorCreateImageBitmapDescriptor = Object.getOwnPropertyDescriptor(window, 'createImageBitmap')
  installControlledBrowserApis()

  loadedProfile = makeProfile()
  savedProfiles.length = 0
  queuedSaveOutcomes.length = 0
  profileBoundary.loadUserProfile
    .mockReset()
    .mockImplementation(async (_options?: ProfileReadOptions) => copyProfile(loadedProfile))
  profileBoundary.saveUserProfile
    .mockReset()
    .mockImplementation((profile) => {
      savedProfiles.push(copyProfile(profile))
      return queuedSaveOutcomes.shift()?.() ?? Promise.resolve(true)
    })

})

afterEach(async () => {
  await cleanupOwnedFixtures()
})

describe('ProfileView public exit preparation for committed profile saves', () => {
  it('shares one ready attempt, rejects competing and stale IDs, and restores the real name-save entry after abort', async () => {
    const owner = mountProfileView()
    try {
      await flushViewUpdates()
      const input = setName(owner, '尚未确认的昵称')
      await nextTick()
      const save = saveNameButton(owner)
      if (!save) throw new Error('Expected the public name-save button for the unconfirmed draft')

      expect(await prepareExit(owner, '')).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(await prepareExit(owner, ' padded-id')).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(abortExit(owner, 'no-owner')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

      const firstPrepare = prepareExit(owner, 'attempt-a')
      const sharedPrepare = prepareExit(owner, 'attempt-a')
      expect(sharedPrepare).toBe(firstPrepare)
      const wrongAbort = abortExit(owner, 'wrong-owner')

      input.value = '同tick尝试改写'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      save.click()
      expect(profileBoundary.saveUserProfile).not.toHaveBeenCalled()

      expect(await prepareExit(owner, 'attempt-b')).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(wrongAbort).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(await firstPrepare).toEqual({ ok: true })
      await nextTick()

      expect(input.disabled || input.readOnly).toBe(true)
      expect(saveNameButton(owner)?.disabled).toBe(true)
      expect(profileBoundary.saveUserProfile).not.toHaveBeenCalled()
      expect(savedProfiles).toHaveLength(0)

      expect(abortExit(owner, 'attempt-a')).toEqual({ ok: true })
      await nextTick()
      expect(input.disabled || input.readOnly).toBe(false)

      dispatchBlur(input)
      await flushViewUpdates()

      expect(savedProfiles).toHaveLength(1)
      expectFiveFieldProfile(savedProfiles[0], '尚未确认的昵称')
      expect(await commitExit(owner, 'attempt-a')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    } finally {
      await closeOwnedScope(owner)
    }
  })

  it('waits for accepted nickname saves and maps true, false, and rejection without adding a second save', async () => {
    for (const outcome of ['true', 'false', 'rejection'] as const) {
      const gate = deferredSave()
      queuedSaveOutcomes.push(() => gate.promise)
      const owner = mountProfileView()
      const firstCall = profileBoundary.saveUserProfile.mock.calls.length
      try {
        await flushViewUpdates()
        const expectedName = '待确认昵称-' + outcome
        const input = setName(owner, expectedName)
        await nextTick()
        dispatchEnter(input)
        await nextTick()
        expect(profileBoundary.saveUserProfile.mock.calls.length).toBe(firstCall + 1)
        expectFiveFieldProfile(savedProfiles[firstCall], expectedName)

        const pendingPrepare = observe(prepareExit(owner, 'nickname-' + outcome))
        const sharedPrepare = prepareExit(owner, 'nickname-' + outcome)
        expect(sharedPrepare).toBe(pendingPrepare.promise)
        expect(await commitExit(owner, 'nickname-' + outcome))
          .toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
        expect(pendingPrepare.settled).toBe(false)
        expect(gate.settled).toBe(false)
        expect(profileBoundary.saveUserProfile.mock.calls.length).toBe(firstCall + 1)

        if (outcome === 'true') gate.resolve(true)
        else if (outcome === 'false') gate.resolve(false)
        else gate.reject(new Error('controlled nickname save rejection'))

        await Promise.allSettled([gate.promise])
        const result = await pendingPrepare.promise
        if (outcome === 'true') {
          expect(result).toEqual({ ok: true })
          expect(saveNameButton(owner)).toBeNull()
        } else {
          expect(result).toEqual({ ok: false, code: 'SAVE_FAILED' })
          expect(requireNameInput(owner).value).toBe(expectedName)
          expect(visibleMessage(owner, 'alert').textContent?.trim().length).toBeGreaterThan(0)
          expect(saveNameButton(owner)?.disabled).toBe(false)
        }
        expect(profileBoundary.saveUserProfile.mock.calls.length).toBe(firstCall + 1)
      } finally {
        await closeOwnedScope(owner)
      }
    }
  })

  it('waits for explicit avatar saves and preserves the avatar draft and full profile metadata on false or rejection', async () => {
    for (const outcome of ['true', 'false', 'rejection'] as const) {
      const gate = deferredSave()
      queuedSaveOutcomes.push(() => gate.promise)
      const initial = { ...makeProfile('头像保存用户'), avatarDataUrl: JPEG_DATA_URL }
      loadedProfile = copyProfile(initial)
      const owner = mountProfileView()
      const firstCall = profileBoundary.saveUserProfile.mock.calls.length
      try {
        await flushViewUpdates()
        const candidate = makeFile('pending-avatar-' + outcome + '.png')
        await selectAndDecodeAvatar(owner, candidate, PNG_DATA_URL)
        expectAvatarPreview(owner, PNG_DATA_URL)
        expect(profileBoundary.saveUserProfile.mock.calls.length).toBe(firstCall)

        requireAvatarButton(owner, '保存头像').click()
        await nextTick()
        expect(profileBoundary.saveUserProfile.mock.calls.length).toBe(firstCall + 1)
        expect(savedProfiles[firstCall]).toEqual({ ...initial, avatarDataUrl: PNG_DATA_URL })

        const pendingPrepare = observe(prepareExit(owner, 'avatar-' + outcome))
        expect(prepareExit(owner, 'avatar-' + outcome)).toBe(pendingPrepare.promise)
        expect(await commitExit(owner, 'avatar-' + outcome))
          .toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
        expect(pendingPrepare.settled).toBe(false)
        expect(profileBoundary.saveUserProfile.mock.calls.length).toBe(firstCall + 1)

        if (outcome === 'true') gate.resolve(true)
        else if (outcome === 'false') gate.resolve(false)
        else gate.reject(new Error('controlled avatar save rejection'))

        await Promise.allSettled([gate.promise])
        const result = await pendingPrepare.promise
        if (outcome === 'true') {
          expect(result).toEqual({ ok: true })
          expectAvatarPreview(owner, PNG_DATA_URL)
        } else {
          expect(result).toEqual({ ok: false, code: 'SAVE_FAILED' })
          expectAvatarPreview(owner, PNG_DATA_URL)
          expect(visibleMessage(owner, 'alert').textContent?.trim().length).toBeGreaterThan(0)
          expect(requireAvatarButton(owner, '保存头像').disabled).toBe(false)
        }
        expectFiveFieldProfile(savedProfiles[firstCall], '头像保存用户', PNG_DATA_URL)
        expect(savedProfiles[firstCall].avatarDataUrl).toBe(PNG_DATA_URL)
        expect(profileBoundary.saveUserProfile.mock.calls.length).toBe(firstCall + 1)
      } finally {
        await closeOwnedScope(owner)
      }
    }
  })

  it('cancels only the aborted nickname preparation while the same accepted save settles for its replacement', async () => {
    const gate = deferredSave()
    queuedSaveOutcomes.push(() => gate.promise)
    const owner = mountProfileView()
    try {
      await flushViewUpdates()
      const input = setName(owner, '替换租约期间的昵称')
      await nextTick()
      const save = saveNameButton(owner)
      if (!save) throw new Error('Expected the public name-save button')
      save.click()
      await nextTick()
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(1)

      const prepareA = observe(prepareExit(owner, 'attempt-a'))
      expect(abortExit(owner, 'attempt-a')).toEqual({ ok: true })
      const prepareB = observe(prepareExit(owner, 'attempt-b'))
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(1)
      expect(prepareA.settled).toBe(false)
      expect(prepareB.settled).toBe(false)

      gate.resolve(true)
      await Promise.allSettled([gate.promise])
      expect(await prepareA.promise).toEqual({ ok: false, code: 'EXIT_PREPARE_CANCELLED' })
      expect(await prepareB.promise).toEqual({ ok: true })
      expect(abortExit(owner, 'attempt-a')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(await commitExit(owner, 'attempt-a')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
      expect(await prepareExit(owner, 'attempt-c')).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(1)

      expect(abortExit(owner, 'attempt-b')).toEqual({ ok: true })
      await nextTick()
      expect(input.disabled || input.readOnly).toBe(false)
      expect(input.value).toBe('替换租约期间的昵称')
    } finally {
      await closeOwnedScope(owner)
    }
  })

  it('keeps avatar selection and reset as drafts while already accepted reader and image jobs finish across abort', async () => {
    const selectionOwner = mountProfileView()
    try {
      await flushViewUpdates()
      const file = makeFile('still-reading.png')
      selectAvatarFile(selectionOwner, file)
      await flushViewUpdates()
      const readJob = requireReadJob(file)
      expect(readJob.settled).toBe(false)

      expect(await prepareExit(selectionOwner, 'read-draft')).toEqual({ ok: true })
      expect(profileBoundary.saveUserProfile).not.toHaveBeenCalled()
      expect(readJob.settled).toBe(false)
      expect(abortExit(selectionOwner, 'read-draft')).toEqual({ ok: true })

      readJob.complete(PNG_DATA_URL)
      await flushViewUpdates()
      const decodeJobs = pendingDecodeJobs(file)
      expect(decodeJobs.length).toBeGreaterThan(0)
      expect(decodeJobs.every((job) => !job.settled)).toBe(true)

      expect(await prepareExit(selectionOwner, 'decode-draft')).toEqual({ ok: true })
      expect(profileBoundary.saveUserProfile).not.toHaveBeenCalled()
      expect(decodeJobs.every((job) => !job.settled)).toBe(true)
      expect(abortExit(selectionOwner, 'decode-draft')).toEqual({ ok: true })
      await finishAvatarDecodeJobs(file)
      expectAvatarPreview(selectionOwner, PNG_DATA_URL)
      expect(profileBoundary.saveUserProfile).not.toHaveBeenCalled()

      requireAvatarButton(selectionOwner, '保存头像').click()
      await flushViewUpdates()
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(1)
      expect(savedProfiles[0]).toEqual({ ...makeProfile(), avatarDataUrl: PNG_DATA_URL })
    } finally {
      await closeOwnedScope(selectionOwner)
    }

    loadedProfile = { ...makeProfile('重置草稿用户'), avatarDataUrl: JPEG_DATA_URL }
    const resetOwner = mountProfileView()
    try {
      await flushViewUpdates()
      requireAvatarButton(resetOwner, '重置头像').click()
      await nextTick()
      expectDefaultAvatar(resetOwner)
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(1)

      expect(await prepareExit(resetOwner, 'reset-draft')).toEqual({ ok: true })
      expectDefaultAvatar(resetOwner)
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(1)
      expect(abortExit(resetOwner, 'reset-draft')).toEqual({ ok: true })
      await nextTick()
      expect(requireAvatarButton(resetOwner, '保存头像').disabled).toBe(false)

      requireAvatarButton(resetOwner, '保存头像').click()
      await flushViewUpdates()
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(2)
      expect(savedProfiles[1]).toEqual(makeProfile('重置草稿用户'))
      expect(Object.prototype.hasOwnProperty.call(savedProfiles[1], 'avatarDataUrl')).toBe(false)
    } finally {
      await closeOwnedScope(resetOwner)
    }
  })

  it('shares only a ready commit, keeps drafts and contents mounted, and refuses later public edits or saves', async () => {
    const owner = mountProfileView()
    try {
      await flushViewUpdates()
      const file = makeFile('unconfirmed-commit-draft.png')
      await selectAndDecodeAvatar(owner, file, PNG_DATA_URL)
      setName(owner, '退出确认前未保存昵称')
      await nextTick()
      expect(profileBoundary.saveUserProfile).not.toHaveBeenCalled()

      expect(await prepareExit(owner, 'commit-owner')).toEqual({ ok: true })
      expect(await commitExit(owner, 'wrong-owner')).toEqual({
        ok: false,
        code: 'STALE_EXIT_ATTEMPT',
      })

      const commitA = commitExit(owner, 'commit-owner')
      const commitB = commitExit(owner, 'commit-owner')
      expect(commitB).toBe(commitA)
      const abortDuringCommit = abortExit(owner, 'commit-owner')
      expect(abortDuringCommit).toEqual({
        ok: false,
        code: 'EXIT_COMMIT_IN_PROGRESS',
      })
      expect(await commitA).toEqual({ ok: true })
      expect(await commitB).toEqual({ ok: true })

      expect(owner.host.isConnected).toBe(true)
      expect(requireNameInput(owner).value).toBe('退出确认前未保存昵称')
      expectAvatarPreview(owner, PNG_DATA_URL)
      expect(profileBoundary.saveUserProfile).not.toHaveBeenCalled()
      expect(await commitExit(owner, 'commit-owner')).toEqual({
        ok: false,
        code: 'STALE_EXIT_ATTEMPT',
      })
      expect(await prepareExit(owner, 'new-owner')).toEqual({
        ok: false,
        code: 'EXIT_PROFILE_ENDED',
      })

      await nextTick()
      expect(requireNameInput(owner).disabled || requireNameInput(owner).readOnly).toBe(true)
      expect(requireAvatarInput(owner).disabled).toBe(true)
      requireAvatarButton(owner, '保存头像').click()
      const nameSave = saveNameButton(owner)
      nameSave?.click()
      await flushViewUpdates()
      expect(profileBoundary.saveUserProfile).not.toHaveBeenCalled()
      expect(owner.host.isConnected).toBe(true)
      expectAvatarPreview(owner, PNG_DATA_URL)
    } finally {
      await closeOwnedScope(owner)
    }
  })

  it('returns cancelled after unmount for late true and rejected saves without changing another instance focus or lease', async () => {
    for (const outcome of ['late true', 'late rejection'] as const) {
      const gate = deferredSave()
      queuedSaveOutcomes.push(() => gate.promise)
      const departingOwner = mountProfileView()
      const firstCall = profileBoundary.saveUserProfile.mock.calls.length
      let otherOwner: OwnedMount | undefined
      try {
        await flushViewUpdates()
        const input = setName(departingOwner, '即将卸载的昵称-' + outcome)
        await nextTick()
        const save = saveNameButton(departingOwner)
        if (!save) throw new Error('Expected the public name-save button before unmount')
        save.click()
        await nextTick()
        expect(profileBoundary.saveUserProfile.mock.calls.length).toBe(firstCall + 1)

        const departingPrepare = observe(prepareExit(departingOwner, 'departing'))
        await flushViewUpdates()
        expect(departingPrepare.settled).toBe(false)

        otherOwner = mountProfileView()
        await flushViewUpdates()
        const otherInput = requireNameInput(otherOwner)
        const otherApi = requireExitApi(otherOwner)
        expect(await prepareExit(otherOwner, 'preserved-b')).toEqual({ ok: true })
        const focusSentinel = document.createElement('button')
        focusSentinel.type = 'button'
        focusSentinel.textContent = 'owned focus sentinel'
        otherOwner.host.append(focusSentinel)
        focusSentinel.focus()
        expect(document.activeElement).toBe(focusSentinel)

        cleanupOwnedMount(departingOwner)
        expect(departingOwner.host.isConnected).toBe(false)
        expect(departingPrepare.settled).toBe(false)
        if (outcome === 'late true') gate.resolve(true)
        else gate.reject(new Error('controlled late nickname rejection'))
        await Promise.allSettled([gate.promise])
        await flushViewUpdates()

        expect(await departingPrepare.promise).toEqual({
          ok: false,
          code: 'EXIT_PREPARE_CANCELLED',
        })
        expect(otherOwner.host.isConnected).toBe(true)
        expect(otherInput.isConnected).toBe(true)
        expect(otherInput.value).toBe('本机用户')
        expect(focusSentinel.isConnected).toBe(true)
        expect(document.activeElement).toBe(focusSentinel)
        expect(await otherApi.prepareExit('competing-b')).toEqual({
          ok: false,
          code: 'EXIT_ATTEMPT_BUSY',
        })
        expect(profileBoundary.saveUserProfile.mock.calls.length).toBe(firstCall + 1)
        expect(abortExit(otherOwner, 'preserved-b')).toEqual({ ok: true })
      } finally {
        await closeOwnedScope(departingOwner)
        if (otherOwner) await closeOwnedScope(otherOwner)
      }
    }
  })

  it('keeps a settled save failure until an explicit successful retry and treats reads or avatar validation as non-write work', async () => {
    queuedSaveOutcomes.push(() => Promise.resolve(false))
    queuedSaveOutcomes.push(() => Promise.resolve(true))
    const retryOwner = mountProfileView()
    try {
      await flushViewUpdates()
      setName(retryOwner, '失败后保留的昵称草稿')
      await nextTick()
      const firstSave = saveNameButton(retryOwner)
      if (!firstSave) throw new Error('Expected the public name-save button')
      firstSave.click()
      await flushViewUpdates()

      expect(visibleMessage(retryOwner, 'alert').textContent?.trim().length).toBeGreaterThan(0)
      expect(requireNameInput(retryOwner).value).toBe('失败后保留的昵称草稿')
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(1)
      expect(await prepareExit(retryOwner, 'after-failure')).toEqual({
        ok: false,
        code: 'SAVE_FAILED',
      })

      const retry = saveNameButton(retryOwner)
      if (!retry) throw new Error('Expected the public save retry after a false result')
      retry.click()
      await flushViewUpdates()
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(2)
      expect(savedProfiles).toHaveLength(2)
      expectFiveFieldProfile(savedProfiles[0], '失败后保留的昵称草稿')
      expectFiveFieldProfile(savedProfiles[1], '失败后保留的昵称草稿')
      expect(await prepareExit(retryOwner, 'after-retry')).toEqual({ ok: true })
      expect(abortExit(retryOwner, 'after-retry')).toEqual({ ok: true })
    } finally {
      await closeOwnedScope(retryOwner)
    }

    const firstRead = deferredLoad()
    profileBoundary.loadUserProfile.mockReturnValueOnce(firstRead.promise)
    const readOwner = mountProfileView()
    try {
      await nextTick()
      expect(visibleMessage(readOwner, 'status').getAttribute('aria-busy')).toBe('true')
      expect(requireNameInput(readOwner).disabled || requireNameInput(readOwner).readOnly).toBe(true)
      expect(requireAvatarInput(readOwner).disabled).toBe(true)
      expect(await prepareExit(readOwner, 'read-pending')).toEqual({ ok: true })
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(2)
      expect(abortExit(readOwner, 'read-pending')).toEqual({ ok: true })

      firstRead.reject(new Error('controlled first profile read failure'))
      await Promise.allSettled([firstRead.promise])
      await flushViewUpdates()
      expect(visibleMessage(readOwner, 'alert').textContent?.trim().length).toBeGreaterThan(0)
      expect(requireNameInput(readOwner).disabled || requireNameInput(readOwner).readOnly).toBe(true)
      expect(requireAvatarInput(readOwner).disabled).toBe(true)
      expect(await prepareExit(readOwner, 'read-failed')).toEqual({ ok: true })
      expect(profileBoundary.saveUserProfile).toHaveBeenCalledTimes(2)
      expect(abortExit(readOwner, 'read-failed')).toEqual({ ok: true })
    } finally {
      await closeOwnedScope(readOwner)
    }

    const validationOwner = mountProfileView()
    try {
      await flushViewUpdates()
      const file = makeFile('decode-rejected-avatar.png')
      dispatchAvatarSelection(validationOwner, file)
      await flushViewUpdates()
      requireReadJob(file).complete(PNG_DATA_URL)
      await flushViewUpdates()
      await failAvatarDecodeJobs(file)
      expect(visibleMessage(validationOwner, 'alert').textContent?.trim().length).toBeGreaterThan(0)
      const writesBeforePrepare = profileBoundary.saveUserProfile.mock.calls.length
      expect(await prepareExit(validationOwner, 'avatar-validation-error')).toEqual({ ok: true })
      expect(profileBoundary.saveUserProfile.mock.calls.length).toBe(writesBeforePrepare)
      expect(abortExit(validationOwner, 'avatar-validation-error')).toEqual({ ok: true })
    } finally {
      await closeOwnedScope(validationOwner)
    }
  })
})
