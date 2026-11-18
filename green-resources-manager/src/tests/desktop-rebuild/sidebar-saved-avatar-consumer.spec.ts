import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, type App, type Plugin } from 'vue'
import AppSidebar from '../../components/app-shell/AppSidebar.vue'
import type {
  SidebarFooterItem,
  SidebarNavGroup,
  SidebarPluginNavigationItem,
} from '../../components/app-shell/types'
import saveManager from '../../utils/SaveManager.ts'

const USER_PROFILE_SAVED_EVENT = 'grm:user-profile-saved'
const PNG_DATA_URL = 'data:image/png;base64,AQIDBA=='
const SECOND_PNG_DATA_URL = 'data:image/png;base64,BQYHCA=='
const MAX_AVATAR_DATA_URL_CHARS = 4 * Math.ceil((2 * 1024 * 1024) / 3) + 64

interface UserProfile {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
  avatarDataUrl?: string
}

interface SqliteSaveResult {
  ok: boolean
  message?: string
}

interface SqliteGetUserResult {
  ok: boolean
  user?: UserProfile
}

type SaveHandler = (profile: UserProfile) => Promise<SqliteSaveResult>
type LoadHandler = (
  callNumber: number,
  persistedProfile: UserProfile | null,
) => Promise<SqliteGetUserResult> | SqliteGetUserResult

interface InMemoryApi {
  readonly electronApi: {
    sqliteGetUser: unknown
    sqliteSaveUser: unknown
  }
  getLoadCount(): number
  getSaveCount(): number
  getPersistedProfile(): UserProfile | null
  getSubmittedProfiles(): UserProfile[]
  setLoadHandler(handler: LoadHandler): void
}

interface SidebarProps {
  navGroups: readonly SidebarNavGroup[]
  pluginNavigationItems: readonly SidebarPluginNavigationItem[]
  footerNavItems: readonly SidebarFooterItem[]
  homeMenuExpanded: boolean
  themeId: string
  logoIcon: string
  appTitle: string
  appSubtitle: string
  version: string
  sidebarStyle: Readonly<Record<string, string>>
  narrow: boolean
  visible: boolean
}

interface OwnedSidebarMount {
  host: HTMLDivElement
  appCapturePlugin: Plugin
  app?: App
  wrapper?: VueWrapper
  wrapperUnmounted: boolean
  appUnmounted: boolean
}

interface DeferredValue<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
  readonly settled: boolean
}

const DEFAULT_FOOTER_ITEMS: readonly SidebarFooterItem[] = [
  { id: 'users', label: '用户', icon: 'user', isActive: false },
  { id: 'settings', label: '设置', icon: 'settings', isActive: false },
  { id: 'help', label: '帮助', icon: 'help', isActive: false },
]

const DEFAULT_SIDEBAR_PROPS: SidebarProps = {
  navGroups: [],
  pluginNavigationItems: [],
  footerNavItems: DEFAULT_FOOTER_ITEMS,
  homeMenuExpanded: true,
  themeId: 'a',
  logoIcon: '/themes/a/brand/app-mark.svg',
  appTitle: '资源馆',
  appSubtitle: '个人收藏',
  version: '1.0.0',
  sidebarStyle: { width: '240px', minWidth: '240px' },
  narrow: false,
  visible: true,
}

const ownedMounts = new Set<OwnedSidebarMount>()
const ownedEventCleanups = new Set<() => void>()
const ownedExternalNodes = new Set<HTMLElement>()
const ownedLoadGates = new Set<DeferredValue<SqliteGetUserResult>>()

let previousElectronApiDescriptor: PropertyDescriptor | undefined
let installedElectronApiDescriptor: PropertyDescriptor | undefined

function samePropertyDescriptor(
  actual: PropertyDescriptor | undefined,
  expected: PropertyDescriptor | undefined,
): boolean {
  if (!actual || !expected) return actual === expected
  return actual.configurable === expected.configurable
    && actual.enumerable === expected.enumerable
    && actual.writable === expected.writable
    && actual.value === expected.value
    && actual.get === expected.get
    && actual.set === expected.set
}

function cloneProfile(profile: UserProfile): UserProfile {
  return JSON.parse(JSON.stringify(profile)) as UserProfile
}

function makeProfile(avatarDataUrl?: string): UserProfile {
  const profile: UserProfile = {
    name: '林间收藏者',
    joinDate: '2026-07-01T09:00:00.000Z',
    loginHistory: ['2026-10-01T09:00:00.000Z', '2026-09-30T20:10:00.000Z'],
    checkInDays: ['2026-10-01', '2026-09-30'],
    totalUsageTime: 43200,
  }
  if (avatarDataUrl !== undefined) profile.avatarDataUrl = avatarDataUrl
  return profile
}

function cloneOptionalProfile(profile: UserProfile | null): UserProfile | null {
  return profile === null ? null : cloneProfile(profile)
}

function installOwnedElectronApi(electronApi: object): void {
  if (installedElectronApiDescriptor) {
    throw new Error('This test already installed its owned electronAPI property')
  }
  const currentDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (!samePropertyDescriptor(currentDescriptor, previousElectronApiDescriptor)) {
    throw new Error('electronAPI changed after this test captured its descriptor')
  }
  if (currentDescriptor && currentDescriptor.configurable === false) {
    throw new Error('Cannot install the synthetic electronAPI over a non-configurable property')
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: electronApi,
  })
  installedElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
}

function makeDeferred<T>(): DeferredValue<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let isSettled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  const settle = (action: () => void) => {
    if (isSettled) return
    isSettled = true
    action()
  }

  return {
    promise,
    resolve(value) { settle(() => resolvePromise(value)) },
    reject(reason) { settle(() => rejectPromise(reason)) },
    get settled() { return isSettled },
  }
}

function makeDeferredLoad(): DeferredValue<SqliteGetUserResult> {
  const gate = makeDeferred<SqliteGetUserResult>()
  ownedLoadGates.add(gate)
  return gate
}

function installInMemoryApi(
  initialProfile: UserProfile | null,
  options: {
    saveHandler?: SaveHandler
    loadHandler?: LoadHandler
  } = {},
): InMemoryApi {
  let persistedProfile = cloneOptionalProfile(initialProfile)
  let loadHandler = options.loadHandler
  let loadCount = 0
  const submittedProfiles: UserProfile[] = []

  const sqliteSaveUser = vi.fn(async (profile: UserProfile) => {
    const snapshot = cloneProfile(profile)
    submittedProfiles.push(snapshot)
    const result = options.saveHandler
      ? await options.saveHandler(snapshot)
      : { ok: true }
    if (result.ok) persistedProfile = cloneProfile(snapshot)
    return result
  })

  const sqliteGetUser = vi.fn(async () => {
    loadCount += 1
    const snapshot = cloneOptionalProfile(persistedProfile)
    if (loadHandler) return loadHandler(loadCount, snapshot)
    return snapshot === null
      ? { ok: false }
      : { ok: true, user: snapshot }
  })

  const electronApi = { sqliteGetUser, sqliteSaveUser }
  installOwnedElectronApi(electronApi)

  return {
    electronApi,
    getLoadCount: () => loadCount,
    getSaveCount: () => submittedProfiles.length,
    getPersistedProfile: () => cloneOptionalProfile(persistedProfile),
    getSubmittedProfiles: () => submittedProfiles.map(cloneProfile),
    setLoadHandler(handler) { loadHandler = handler },
  }
}

function createOwnedMount(): OwnedSidebarMount {
  const host = document.createElement('div')
  host.dataset.sidebarSavedAvatarTestHost = 'true'
  let ownedMount: OwnedSidebarMount
  const appCapturePlugin: Plugin = {
    install(app: App) {
      ownedMount.app = app
    },
  }
  ownedMount = {
    host,
    appCapturePlugin,
    wrapperUnmounted: false,
    appUnmounted: false,
  }
  ownedMounts.add(ownedMount)
  try {
    document.body.append(host)
  } catch (error) {
    ownedMounts.delete(ownedMount)
    throw error
  }
  return ownedMount
}

function cleanupOwnedMount(ownedMount: OwnedSidebarMount, errors: unknown[] = []): void {
  if (ownedMount.wrapper && !ownedMount.wrapperUnmounted) {
    ownedMount.wrapperUnmounted = true
    try {
      ownedMount.wrapper.unmount()
      ownedMount.appUnmounted = true
    } catch (error) {
      errors.push(error)
    }
  }

  if (ownedMount.app && !ownedMount.appUnmounted) {
    ownedMount.appUnmounted = true
    try {
      ownedMount.app.unmount()
    } catch (error) {
      errors.push(error)
    }
  }

  try {
    if (ownedMount.host.parentElement === document.body) ownedMount.host.remove()
    else if (ownedMount.host.isConnected) throw new Error('Owned sidebar host moved outside document.body')
  } catch (error) {
    errors.push(error)
  }
  ownedMounts.delete(ownedMount)
}

function mountSidebar(overrides: Partial<SidebarProps> = {}): OwnedSidebarMount {
  const ownedMount = createOwnedMount()

  try {
    ownedMount.wrapper = mount(AppSidebar, {
      attachTo: ownedMount.host,
      props: { ...DEFAULT_SIDEBAR_PROPS, ...overrides },
      global: { plugins: [ownedMount.appCapturePlugin] },
    })
    return ownedMount
  } catch (mountError) {
    const cleanupErrors: unknown[] = []
    cleanupOwnedMount(ownedMount, cleanupErrors)
    if (cleanupErrors.length > 0) {
      throw new Error([
        `Sidebar partial mount failed: ${String(mountError)}`,
        ...cleanupErrors.map((error) => `Cleanup failed: ${String(error)}`),
      ].join('\n'))
    }
    throw mountError
  }
}

function usersButton(ownedMount: OwnedSidebarMount): HTMLButtonElement {
  const button = ownedMount.host.querySelector<HTMLButtonElement>(
    'button[data-view-id="users"]',
  )
  if (!button) throw new Error('Expected the public users footer button')
  return button
}

function dataUrlImages(root: ParentNode): HTMLImageElement[] {
  return Array.from(root.querySelectorAll('img')).filter((image) =>
    image.getAttribute('src')?.startsWith('data:image/') ?? false,
  )
}

function expectAvatar(ownedMount: OwnedSidebarMount, expectedDataUrl: string): void {
  const button = usersButton(ownedMount)
  const images = dataUrlImages(button)
  expect(images).toHaveLength(1)
  expect(images[0]?.getAttribute('src')).toBe(expectedDataUrl)
  expect(images[0]?.closest('.grm-desktop-user-summary__icon')).not.toBeNull()
  expect(images[0]?.getAttribute('alt')).toBe('')
  expect(images[0]?.getAttribute('aria-hidden')).toBe('true')
  expect(images[0]?.getAttribute('width')).toBe('24')
  expect(images[0]?.getAttribute('height')).toBe('24')
  expect(button.getAttribute('aria-label')).toBe('用户')
  expect(button.querySelector('.sidebar-theme-icon')).toBeNull()
}

function expectThemeFallback(ownedMount: OwnedSidebarMount): void {
  const button = usersButton(ownedMount)
  expect(dataUrlImages(button)).toHaveLength(0)
  const icon = button.querySelector('svg.sidebar-theme-icon')
  expect(icon).not.toBeNull()
  expect(icon?.getAttribute('data-icon-key')).toBe('user')
  expect(icon?.getAttribute('data-theme-pack')).toBe((ownedMount.wrapper!.props() as SidebarProps).themeId)
  expect(icon?.getAttribute('width')).toBe('20')
  expect(icon?.getAttribute('height')).toBe('20')
  expect(icon?.getAttribute('aria-hidden')).toBe('true')
  expect(button.getAttribute('aria-label')).toBe('用户')
}

function registerEventCleanup(cleanup: () => void): void {
  ownedEventCleanups.add(cleanup)
}

function unmountOwnedMount(ownedMount: OwnedSidebarMount): void {
  const errors: unknown[] = []
  cleanupOwnedMount(ownedMount, errors)
  ownedMount.wrapper = undefined
  if (errors.length > 0) {
    throw new Error(`Sidebar owned unmount failed: ${errors.map(String).join('; ')}`)
  }
}

async function flushPublicUpdates(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  installedElectronApiDescriptor = undefined
})

function attemptCleanup(label: string, action: () => void, errors: unknown[]): void {
  try {
    action()
  } catch (error) {
    errors.push(new Error(`${label}: ${String(error)}`))
  }
}

function restoreElectronApiDescriptor(): void {
  const currentDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (!installedElectronApiDescriptor) {
    if (!samePropertyDescriptor(currentDescriptor, previousElectronApiDescriptor)) {
      throw new Error('electronAPI changed while this test did not own an installed property')
    }
    return
  }
  if (!samePropertyDescriptor(currentDescriptor, installedElectronApiDescriptor)) {
    throw new Error('electronAPI no longer matches this test fixture during cleanup')
  }
  if (previousElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
  } else if (!Reflect.deleteProperty(window, 'electronAPI')) {
    throw new Error('Could not remove the test-owned electronAPI property')
  }
}

afterEach(async () => {
  const cleanupErrors: unknown[] = []

  // Close the real Vue lifecycle first so late promises cannot update a mounted consumer.
  for (const ownedMount of [...ownedMounts].reverse()) {
    cleanupOwnedMount(ownedMount, cleanupErrors)
    ownedMount.wrapper = undefined
  }

  // Only after unmount, settle every test-owned load gate and drain its work.
  const loadGates = [...ownedLoadGates]
  for (const gate of loadGates) {
    if (!gate.settled) gate.resolve({ ok: false })
  }
  await Promise.allSettled(loadGates.map((gate) => gate.promise))
  for (let flush = 0; flush < 2; flush += 1) {
    try {
      await flushPublicUpdates()
    } catch (error) {
      cleanupErrors.push(new Error(`Drain owned Vue work: ${String(error)}`))
    }
  }

  for (const cleanup of [...ownedEventCleanups].reverse()) {
    attemptCleanup('Remove owned test event listener', cleanup, cleanupErrors)
    ownedEventCleanups.delete(cleanup)
  }

  for (const node of ownedExternalNodes) {
    attemptCleanup('Remove owned external DOM node', () => node.remove(), cleanupErrors)
  }
  ownedExternalNodes.clear()
  ownedLoadGates.clear()

  attemptCleanup('Restore owned electronAPI descriptor', restoreElectronApiDescriptor, cleanupErrors)
  attemptCleanup('Restore test spies and mocks', () => vi.restoreAllMocks(), cleanupErrors)
  previousElectronApiDescriptor = undefined
  installedElectronApiDescriptor = undefined

  if (cleanupErrors.length > 0) {
    throw new Error(`Sidebar saved-avatar cleanup failed:\n${cleanupErrors.map(String).join('\n')}`)
  }
})

describe('主栏用户入口已保存头像公开合同', () => {
  it('通过真实资料加载器在用户按钮内显示已保存头像，其他 footer 项仍只显示主题图标', async () => {
    const savedProfile = makeProfile(PNG_DATA_URL)
    const api = installInMemoryApi(savedProfile)
    const ownedMount = mountSidebar()

    await flushPublicUpdates()

    expectAvatar(ownedMount, PNG_DATA_URL)
    expect(dataUrlImages(ownedMount.host.querySelector('button[data-view-id="settings"]')!)).toHaveLength(0)
    expect(dataUrlImages(ownedMount.host.querySelector('button[data-view-id="help"]')!)).toHaveLength(0)
    expect(api.getLoadCount()).toBe(1)
    expect(api.getPersistedProfile()).toEqual(savedProfile)
  })

  it('保留旧五字段资料并在没有头像时使用当前主题图标', async () => {
    const legacyProfile = makeProfile()
    const api = installInMemoryApi(legacyProfile)
    const ownedMount = mountSidebar()

    await flushPublicUpdates()

    expectThemeFallback(ownedMount)
    expect(Object.prototype.hasOwnProperty.call(api.getPersistedProfile(), 'avatarDataUrl')).toBe(false)
    expect(api.getLoadCount()).toBe(1)
    expect(api.getSaveCount()).toBe(0)
  })

  it('真实保存成功后只广播一次无资料 payload 事件并通过同一 loader 更新头像', async () => {
    const initialProfile = makeProfile(PNG_DATA_URL)
    const savedProfile = makeProfile(SECOND_PNG_DATA_URL)
    const api = installInMemoryApi(initialProfile)
    const ownedMount = mountSidebar()
    const receivedEvents: CustomEvent[] = []
    const listener = (event: Event) => receivedEvents.push(event as CustomEvent)
    window.addEventListener(USER_PROFILE_SAVED_EVENT, listener)
    registerEventCleanup(() => window.removeEventListener(USER_PROFILE_SAVED_EVENT, listener))

    await flushPublicUpdates()
    expectAvatar(ownedMount, PNG_DATA_URL)

    expect(await saveManager.saveUserProfile(savedProfile)).toBe(true)
    await flushPublicUpdates()

    expect(api.getSubmittedProfiles()).toEqual([savedProfile])
    expect(api.getPersistedProfile()).toEqual(savedProfile)
    expect(api.getLoadCount()).toBe(2)
    expect(receivedEvents).toHaveLength(1)
    expect(receivedEvents[0]?.type).toBe(USER_PROFILE_SAVED_EVENT)
    expect(receivedEvents[0]?.detail ?? null).toBeNull()
    expectAvatar(ownedMount, SECOND_PNG_DATA_URL)
  })

  it.each(['false', 'reject'] as const)(
    'sqlite 保存返回 %s 时不广播、不替换当前已保存头像', async (failureKind) => {
      const initialProfile = makeProfile(PNG_DATA_URL)
      const attemptedProfile = makeProfile(SECOND_PNG_DATA_URL)
      const api = installInMemoryApi(initialProfile, {
        saveHandler: async () => {
          if (failureKind === 'reject') throw new Error('synthetic sqlite save rejection')
          return { ok: false, message: 'synthetic sqlite save failure' }
        },
      })
      const ownedMount = mountSidebar()
      const listener = vi.fn()
      window.addEventListener(USER_PROFILE_SAVED_EVENT, listener)
      registerEventCleanup(() => window.removeEventListener(USER_PROFILE_SAVED_EVENT, listener))

      await flushPublicUpdates()
      expectAvatar(ownedMount, PNG_DATA_URL)

      expect(await saveManager.saveUserProfile(attemptedProfile)).toBe(false)
      await flushPublicUpdates()

      expect(listener).not.toHaveBeenCalled()
      expect(api.getPersistedProfile()).toEqual(initialProfile)
      expect(api.getLoadCount()).toBe(1)
      expectAvatar(ownedMount, PNG_DATA_URL)
    },
  )

  it('保存重置后移除头像字段，重挂载时仍由同一真实 loader 读取五字段资料', async () => {
    const initialProfile = makeProfile(PNG_DATA_URL)
    const resetProfile = makeProfile()
    const api = installInMemoryApi(initialProfile)
    const firstMount = mountSidebar()

    await flushPublicUpdates()
    expectAvatar(firstMount, PNG_DATA_URL)

    expect(await saveManager.saveUserProfile(resetProfile)).toBe(true)
    await flushPublicUpdates()

    expect(api.getPersistedProfile()).toEqual(resetProfile)
    expect(Object.prototype.hasOwnProperty.call(api.getPersistedProfile(), 'avatarDataUrl')).toBe(false)
    expectThemeFallback(firstMount)

    unmountOwnedMount(firstMount)
    const remounted = mountSidebar()
    await flushPublicUpdates()

    expectThemeFallback(remounted)
    expect(api.getLoadCount()).toBe(3)
  })

  it.each([
    ['HTTP URL', 'https://example.invalid/avatar.png'],
    ['SVG data URL', 'data:image/svg+xml;base64,PHN2Zz4='],
    ['oversized PNG data URL', `data:image/png;base64,${'A'.repeat(MAX_AVATAR_DATA_URL_CHARS)}`],
  ] as const)('真实 loader 拒绝 %s 后不把它渲染为头像', async (_label, invalidAvatar) => {
    const persistedProfile = { ...makeProfile(), avatarDataUrl: invalidAvatar }
    const api = installInMemoryApi(persistedProfile)
    const ownedMount = mountSidebar()

    await flushPublicUpdates()

    expectThemeFallback(ownedMount)
    expect(dataUrlImages(ownedMount.host)).toHaveLength(0)
    const userImageSources = Array.from(usersButton(ownedMount).querySelectorAll('img'))
      .map((image) => image.getAttribute('src'))
    expect(userImageSources).not.toContain(invalidAvatar)
    expect(api.getPersistedProfile()).toEqual(persistedProfile)
    expect(api.getLoadCount()).toBe(1)
  })

  it('没有 users footer 入口时不把已保存头像挂到其他 footer 项', async () => {
    const persistedProfile = makeProfile(PNG_DATA_URL)
    installInMemoryApi(persistedProfile)
    const footerWithoutUsers: readonly SidebarFooterItem[] = [
      { id: 'help', label: '帮助', icon: 'help', isActive: false },
      { id: 'settings', label: '设置', icon: 'settings', isActive: true },
    ]
    const ownedMount = mountSidebar({ footerNavItems: footerWithoutUsers })

    await flushPublicUpdates()

    expect(ownedMount.host.querySelector('button[data-view-id="users"]')).toBeNull()
    expect(dataUrlImages(ownedMount.host)).toHaveLength(0)
    expect(ownedMount.host.querySelector('button[data-view-id="settings"]')).not.toBeNull()
    expect(ownedMount.host.querySelector('button[data-view-id="help"]')).not.toBeNull()
  })

  it('新保存触发的加载完成后，较早的初始化结果不能倒灌覆盖新头像', async () => {
    const initialProfile = makeProfile(PNG_DATA_URL)
    const newestProfile = makeProfile(SECOND_PNG_DATA_URL)
    const initialLoad = makeDeferredLoad()
    const api = installInMemoryApi(initialProfile, {
      loadHandler: (callNumber, persistedProfile) => callNumber === 1
        ? initialLoad.promise
        : persistedProfile === null
          ? { ok: false }
          : { ok: true, user: persistedProfile },
    })
    const ownedMount = mountSidebar()

    await flushPublicUpdates()
    expect(api.getLoadCount()).toBe(1)

    expect(await saveManager.saveUserProfile(newestProfile)).toBe(true)
    await flushPublicUpdates()
    expect(api.getLoadCount()).toBe(2)
    expectAvatar(ownedMount, SECOND_PNG_DATA_URL)

    initialLoad.resolve({ ok: true, user: initialProfile })
    await flushPublicUpdates()

    expectAvatar(ownedMount, SECOND_PNG_DATA_URL)
  })

  it('连续保存时较早一次刷新不能覆盖较新保存代次', async () => {
    const initialProfile = makeProfile()
    const firstSavedProfile = makeProfile(PNG_DATA_URL)
    const newestProfile = makeProfile(SECOND_PNG_DATA_URL)
    const firstRefresh = makeDeferredLoad()
    const api = installInMemoryApi(initialProfile, {
      loadHandler: (callNumber, persistedProfile) => {
        if (callNumber === 2) return firstRefresh.promise
        return persistedProfile === null
          ? { ok: false }
          : { ok: true, user: persistedProfile }
      },
    })
    const ownedMount = mountSidebar()

    await flushPublicUpdates()
    expectThemeFallback(ownedMount)

    expect(await saveManager.saveUserProfile(firstSavedProfile)).toBe(true)
    await flushPublicUpdates()
    expect(api.getLoadCount()).toBe(2)

    expect(await saveManager.saveUserProfile(newestProfile)).toBe(true)
    await flushPublicUpdates()
    expect(api.getLoadCount()).toBe(3)
    expectAvatar(ownedMount, SECOND_PNG_DATA_URL)

    firstRefresh.resolve({ ok: true, user: firstSavedProfile })
    await flushPublicUpdates()

    expectAvatar(ownedMount, SECOND_PNG_DATA_URL)
  })

  it('图片解码 error 回退到主题图标，之后的新有效保存可以恢复头像', async () => {
    const initialProfile = makeProfile(PNG_DATA_URL)
    const recoveredProfile = makeProfile(SECOND_PNG_DATA_URL)
    const api = installInMemoryApi(initialProfile)
    const ownedMount = mountSidebar()

    await flushPublicUpdates()
    expectAvatar(ownedMount, PNG_DATA_URL)

    const brokenImage = dataUrlImages(usersButton(ownedMount))[0]
    if (!brokenImage) throw new Error('Expected a saved avatar image before dispatching error')
    brokenImage.dispatchEvent(new Event('error'))
    await nextTick()

    expectThemeFallback(ownedMount)

    expect(await saveManager.saveUserProfile(recoveredProfile)).toBe(true)
    await flushPublicUpdates()

    expect(api.getPersistedProfile()).toEqual(recoveredProfile)
    expectAvatar(ownedMount, SECOND_PNG_DATA_URL)
  })

  it('初始化读取失败可回退；后续读取 reject 不产生未处理拒绝，也不能覆盖最近成功头像', async () => {
    const firstSuccessfulProfile = makeProfile(PNG_DATA_URL)
    const latestSuccessfulProfile = makeProfile(SECOND_PNG_DATA_URL)
    const api = installInMemoryApi(makeProfile(), {
      loadHandler: (callNumber, persistedProfile) => {
        if (callNumber === 1) return Promise.reject(new Error('synthetic initial read rejection'))
        if (callNumber === 3) return Promise.reject(new Error('synthetic later read rejection'))
        return persistedProfile === null
          ? { ok: false }
          : { ok: true, user: persistedProfile }
      },
    })
    const ownedMount = mountSidebar()

    await flushPublicUpdates()
    expectThemeFallback(ownedMount)

    expect(await saveManager.saveUserProfile(firstSuccessfulProfile)).toBe(true)
    await flushPublicUpdates()
    expectAvatar(ownedMount, PNG_DATA_URL)

    expect(await saveManager.saveUserProfile(latestSuccessfulProfile)).toBe(true)
    await flushPublicUpdates()

    expect(api.getPersistedProfile()).toEqual(latestSuccessfulProfile)
    expect(api.getLoadCount()).toBe(3)
    expectAvatar(ownedMount, PNG_DATA_URL)
  })

  it('保留 users/settings 导航顺序、可访问名称、当前态，并只转发一次 users 点击', async () => {
    const footerItems: readonly SidebarFooterItem[] = [
      { id: 'users', label: '个人资料', icon: 'user', isActive: true },
      { id: 'help', label: '帮助', icon: 'help', isActive: false },
      { id: 'settings', label: '设置', icon: 'settings', isActive: false },
    ]
    installInMemoryApi(makeProfile())
    const ownedMount = mountSidebar({ footerNavItems: footerItems })
    await flushPublicUpdates()

    const buttons = Array.from(ownedMount.host.querySelectorAll<HTMLButtonElement>(
      '.grm-desktop-user-summary__item',
    ))
    expect(buttons.map((button) => button.dataset.viewId)).toEqual(['settings', 'help', 'users'])

    const settingsButton = ownedMount.host.querySelector<HTMLButtonElement>('button[data-view-id="settings"]')
    const usersEntry = ownedMount.host.querySelector<HTMLButtonElement>('button[data-view-id="users"]')
    expect(settingsButton?.getAttribute('aria-label')).toBe('设置')
    expect(settingsButton?.getAttribute('title')).toBe('设置')
    expect(settingsButton?.getAttribute('aria-current')).toBeNull()
    expect(usersEntry?.getAttribute('aria-label')).toBe('个人资料')
    expect(usersEntry?.getAttribute('title')).toBe('个人资料')
    expect(usersEntry?.getAttribute('aria-current')).toBe('page')
    expect(usersEntry?.classList.contains('grm-desktop-user-summary__item--active')).toBe(true)

    usersEntry?.click()
    await nextTick()

    expect(ownedMount.wrapper?.emitted('navigate')).toEqual([['users']])
  })

  it('卸载时用同一 handler 精确解绑，忽略迟到加载且保留外部 API 与 DOM', async () => {
    const lateProfile = makeProfile(PNG_DATA_URL)
    const lateLoad = makeDeferredLoad()
    const api = installInMemoryApi(makeProfile(), {
      loadHandler: () => lateLoad.promise,
    })
    const outsideNode = document.createElement('div')
    outsideNode.textContent = 'externally owned'
    document.body.append(outsideNode)
    ownedExternalNodes.add(outsideNode)
    const addListenerSpy = vi.spyOn(window, 'addEventListener')
    const removeListenerSpy = vi.spyOn(window, 'removeEventListener')
    const ownedMount = mountSidebar()

    await flushPublicUpdates()
    expect(api.getLoadCount()).toBe(1)

    const addCall = addListenerSpy.mock.calls.find(([type]) => type === USER_PROFILE_SAVED_EVENT)
    expect(addCall).toBeDefined()
    const registeredListener = addCall?.[1]
    expect(typeof registeredListener).toBe('function')

    unmountOwnedMount(ownedMount)

    const removeCall = removeListenerSpy.mock.calls.find(([type]) => type === USER_PROFILE_SAVED_EVENT)
    expect(removeCall).toBeDefined()
    expect(removeCall?.[1]).toBe(registeredListener)

    window.dispatchEvent(new CustomEvent(USER_PROFILE_SAVED_EVENT))
    expect(api.getLoadCount()).toBe(1)
    lateLoad.resolve({ ok: true, user: lateProfile })
    await flushPublicUpdates()

    expect(dataUrlImages(ownedMount.host)).toHaveLength(0)
    expect(outsideNode.isConnected).toBe(true)
    expect(outsideNode.textContent).toBe('externally owned')
    expect(window.electronAPI).toBe(api.electronApi)
  })
})

describe('SaveManager 用户资料读取策略与保存通知公开合同', () => {
  it.each([
    ['missing sqlite read API', {}],
    ['SQLite reported no record', {
      sqliteGetUser: vi.fn(async () => ({ ok: false })),
    }],
    ['SQLite read rejection', {
      sqliteGetUser: vi.fn(async () => { throw new Error('synthetic SQLite read rejection') }),
    }],
  ] as const)('no-argument and false strategies preserve default data for %s', async (_label, electronApi) => {
    installOwnedElectronApi(electronApi)

    const withoutOptions = await saveManager.loadUserProfile()
    const explicitlyPermissive = await saveManager.loadUserProfile({ rejectOnReadFailure: false })

    for (const profile of [withoutOptions, explicitlyPermissive]) {
      expect(profile.name).toBe('')
      expect(Number.isNaN(Date.parse(profile.joinDate))).toBe(false)
      expect(profile.loginHistory).toEqual([])
      expect(profile.checkInDays).toEqual([])
      expect(profile.totalUsageTime).toBe(0)
      expect(Object.prototype.hasOwnProperty.call(profile, 'avatarDataUrl')).toBe(false)
    }
  })

  it.each([
    ['missing sqlite read API', {}],
    ['SQLite reported no valid record', {
      sqliteGetUser: vi.fn(async () => ({ ok: false })),
    }],
    ['SQLite returned no user', {
      sqliteGetUser: vi.fn(async () => ({ ok: true, user: undefined })),
    }],
    ['invalid user record', {
      sqliteGetUser: vi.fn(async () => ({ ok: true, user: [] })),
    }],
    ['SQLite read rejection', {
      sqliteGetUser: vi.fn(async () => { throw new Error('synthetic SQLite read rejection') }),
    }],
  ] as const)('opt-in read failure rejects for %s', async (_label, electronApi) => {
    installOwnedElectronApi(electronApi)

    await expect(saveManager.loadUserProfile({ rejectOnReadFailure: true })).rejects.toThrow()
  })

  it('opt-in success retains the shared projection and avatar validation', async () => {
    const persistedProfile = {
      ...makeProfile('https://example.invalid/avatar.png'),
    }
    installOwnedElectronApi({
      sqliteGetUser: vi.fn(async () => ({ ok: true, user: persistedProfile })),
    })

    const profile = await saveManager.loadUserProfile({ rejectOnReadFailure: true })

    expect(profile.name).toBe(persistedProfile.name)
    expect(profile.loginHistory).toEqual(persistedProfile.loginHistory)
    expect(profile.checkInDays).toEqual(persistedProfile.checkInDays)
    expect(Object.prototype.hasOwnProperty.call(profile, 'avatarDataUrl')).toBe(false)
  })

  it('SQLite 已保存后通知派发异常不会把成功保存改成失败', async () => {
    const profile = makeProfile(PNG_DATA_URL)
    const api = installInMemoryApi(null)
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent').mockImplementation(() => {
      throw new Error('synthetic event dispatch failure')
    })

    await expect(saveManager.saveUserProfile(profile)).resolves.toBe(true)

    expect(api.getPersistedProfile()).toEqual(profile)
    expect(api.getSaveCount()).toBe(1)
    expect(dispatchSpy).toHaveBeenCalledTimes(1)
    const event = dispatchSpy.mock.calls[0]?.[0] as CustomEvent | undefined
    expect(event?.type).toBe(USER_PROFILE_SAVED_EVENT)
    expect(event?.detail ?? null).toBeNull()
  })
})
