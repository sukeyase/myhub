import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import DatabaseSnapshotSettings from '../../components/settings/DatabaseSnapshotSettings.vue'
import i18n from '../../locales'
import type {
  DatabaseSnapshotCreateResult,
  DatabaseSnapshotInspectResult,
  DatabaseSnapshotManifest,
  DatabaseSnapshotOpenLastResult,
} from '../../types/databaseSnapshot'

const { setDataDirectory } = vi.hoisted(() => ({ setDataDirectory: vi.fn() }))
vi.mock('../../utils/SaveManager', () => ({ default: { setDataDirectory } }))

const manifest: DatabaseSnapshotManifest = {
  format: 'grm-database-snapshot',
  formatVersion: 1,
  scope: 'database-only',
  schemaVersion: 12,
  databaseFile: 'database.db',
  createdAt: '2026-10-09T07:20:00.000Z',
}

const createSuccess: DatabaseSnapshotCreateResult = { ok: true, manifest }
const inspectSuccess: DatabaseSnapshotInspectResult = {
  ok: true,
  manifest,
  verification: 'database-only',
  restoreReady: false,
}
const openLastSuccess: DatabaseSnapshotOpenLastResult = { ok: true }

const baseSettings = {
  theme: 'a',
  autoStart: false,
  minimizeToTray: false,
  disguiseMode: false,
  safetyKeyEnabled: false,
  safetyKeyShortcut: 'Esc',
  safetyKeyUrl: '',
  recommendations: { enabled: true },
  showWindowShortcutEnabled: false,
  showWindowShortcut: 'F2',
  saveDataLocation: 'default',
  saveDataPath: '',
  autoBackupEnabled: false,
  autoBackupInterval: 0,
  maxBackupCount: 5,
}

const SettingToggleStub = defineComponent({
  name: 'SettingToggle',
  props: {
    title: { type: String, default: '' },
    description: { type: String, default: '' },
  },
  template: '<div class="setting-item"><span class="setting-title">{{ title }}</span></div>',
})

const generalSettingsStubs = {
  SettingToggle: SettingToggleStub,
  SettingSelect: true,
  SettingInput: true,
  SettingSlider: true,
  SettingFilePicker: true,
  FunShortcutInput: true,
  AppIcon: true,
}

const ownedCleanups: Array<() => void> = []
let originalLocale = 'zh-CN'
let originalElectronApiDescriptor: PropertyDescriptor | undefined

function mountGeneralSettings() {
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'false')
  const mountPoint = document.createElement('div')
  host.appendChild(mountPoint)
  document.body.appendChild(host)

  const wrapper = mount(GeneralSettings, {
    attachTo: mountPoint,
    props: { settings: { ...baseSettings, recommendations: { ...baseSettings.recommendations } } },
    global: {
      plugins: [i18n],
      stubs: generalSettingsStubs,
    },
  })

  let mounted = true
  const cleanup = () => {
    if (!mounted) return
    mounted = false
    wrapper.unmount()
    host.remove()
  }
  ownedCleanups.push(cleanup)
  return { wrapper, host, cleanup }
}

function installElectronApi(api: unknown): void {
  window.electronAPI = api as NonNullable<Window['electronAPI']>
}

function deferred<T>() {
  let resolvePromise!: (value: T) => void
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  return { promise, resolve: resolvePromise }
}

type PreloadSnapshotApi = {
  databaseSnapshotCreate: (...args: unknown[]) => unknown
  databaseSnapshotInspect: (...args: unknown[]) => unknown
  databaseSnapshotOpenLast: (...args: unknown[]) => unknown
}

function executePreload(relativePath: string, responses: Record<string, unknown>) {
  const invoke = vi.fn((channel: string, ...args: unknown[]) => Promise.resolve(responses[channel]))
  const exposed: { name?: string; api?: Record<string, (...args: unknown[]) => unknown> } = {}
  const ipcRenderer = {
    invoke,
    on: vi.fn(),
    removeListener: vi.fn(),
  }

  runInNewContext(readFileSync(resolve(process.cwd(), relativePath), 'utf8'), {
    require: (specifier: string) => {
      if (specifier !== 'electron') throw new Error(`Unexpected preload dependency: ${specifier}`)
      return {
        contextBridge: {
          exposeInMainWorld: (name: string, api: Record<string, (...args: unknown[]) => unknown>) => {
            exposed.name = name
            exposed.api = api
          },
        },
        ipcRenderer,
      }
    },
    process: { env: {} },
    window: { addEventListener: vi.fn() },
    console: { log: vi.fn() },
  })

  if (!exposed.api) throw new Error(`Preload did not expose electronAPI: ${relativePath}`)
  return { api: exposed.api, exposedName: exposed.name, invoke }
}

function localized(key: string): string {
  return String(i18n.global.t(key))
}

function follows(first: Element, second: Element): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)
}

beforeEach(() => {
  originalLocale = String(i18n.global.locale.value)
  i18n.global.locale.value = 'zh-CN'
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  setDataDirectory.mockClear()
})

afterEach(() => {
  for (let index = ownedCleanups.length - 1; index >= 0; index -= 1) {
    ownedCleanups[index]()
  }
  ownedCleanups.length = 0
  i18n.global.locale.value = originalLocale as typeof i18n.global.locale.value
  if (originalElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  vi.restoreAllMocks()
})

describe('database snapshot GeneralSettings entry', () => {
  it('mounts one real snapshot section after open-folder and before reset without startup side effects', async () => {
    const apiCalls = {
      databaseSnapshotCreate: vi.fn(async () => createSuccess),
      databaseSnapshotInspect: vi.fn(async () => inspectSuccess),
      databaseSnapshotOpenLast: vi.fn(async () => openLastSuccess),
    }
    installElectronApi(apiCalls)
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
    const { wrapper } = mountGeneralSettings()
    await nextTick()

    const autoBackupTitle = localized('settings.autoBackup.title')
    const autoBackupRow = wrapper.findAll('.setting-item')
      .find((row) => row.find('.setting-title').text() === autoBackupTitle)
    const rows = wrapper.findAll('.grm-desktop-general-settings__row')
    const buttonRows = rows.filter((row) => row.findAll('button').length > 0)
    const openFolderRow = buttonRows.find((row) => row.find('button').text().trim() === localized('settings.saveData.openFolderButton'))
    const resetRow = buttonRows.find((row) => row.find('button').text().trim() === localized('settings.general.resetButton'))
    const snapshot = wrapper.findComponent(DatabaseSnapshotSettings)

    expect(autoBackupRow, 'the original automatic-backup setting remains present').toBeDefined()
    expect(openFolderRow, 'the original open-folder row remains present').toBeDefined()
    expect(resetRow, 'the original reset row remains present').toBeDefined()
    expect(wrapper.findAllComponents(DatabaseSnapshotSettings)).toHaveLength(1)
    expect(follows(autoBackupRow!.element, openFolderRow!.element)).toBe(true)
    expect(follows(openFolderRow!.element, snapshot.element)).toBe(true)
    expect(follows(snapshot.element, resetRow!.element)).toBe(true)
    expect(apiCalls.databaseSnapshotCreate).not.toHaveBeenCalled()
    expect(apiCalls.databaseSnapshotInspect).not.toHaveBeenCalled()
    expect(apiCalls.databaseSnapshotOpenLast).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:settings')).toBeUndefined()
    expect(setDataDirectory).not.toHaveBeenCalled()
    expect(dispatchEvent.mock.calls.some(([event]) => event.type === 'auto-backup-interval-changed')).toBe(false)
  })

  it('consumes all three no-argument APIs from both actual preload variants through real GeneralSettings clicks', async () => {
    const responses = {
      'backgroundProvider:getStatus': {
        ok: true,
        provider: 'wallpaper-engine',
        phase: 'reserved',
        enabled: false,
        fallback: 'static',
        capabilities: { launch: false, embed: false },
      },
      'database-snapshot-create': createSuccess,
      'database-snapshot-inspect': inspectSuccess,
      'database-snapshot-open-last': openLastSuccess,
    }

    for (const preloadPath of ['electron/preload.js', 'public/preload.js']) {
      const runtime = executePreload(preloadPath, responses)
      const api = runtime.api as unknown as PreloadSnapshotApi
      expect(runtime.exposedName).toBe('electronAPI')
      expect(api.databaseSnapshotCreate).toBeTypeOf('function')
      expect(api.databaseSnapshotInspect).toBeTypeOf('function')
      expect(api.databaseSnapshotOpenLast).toBeTypeOf('function')
      expect(api.databaseSnapshotCreate.length).toBe(0)
      expect(api.databaseSnapshotInspect.length).toBe(0)
      expect(api.databaseSnapshotOpenLast.length).toBe(0)
      expect(runtime.invoke).not.toHaveBeenCalled()

      installElectronApi(runtime.api)
      const { wrapper, cleanup } = mountGeneralSettings()
      await nextTick()
      expect(runtime.invoke).toHaveBeenCalledTimes(1)
      expect(runtime.invoke).toHaveBeenNthCalledWith(1, 'backgroundProvider:getStatus')
      expect(runtime.invoke.mock.calls.some(([channel]) => channel.startsWith('database-snapshot-'))).toBe(false)

      await wrapper.get('[data-testid="database-snapshot-create"]').trigger('click')
      await flushPromises()
      expect((wrapper.get('[data-testid="database-snapshot-open-last"]').element as HTMLButtonElement).disabled).toBe(false)

      await wrapper.get('[data-testid="database-snapshot-open-last"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="database-snapshot-inspect"]').trigger('click')
      await flushPromises()
      expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()

      await wrapper.get('[data-testid="database-snapshot-view-details"]').trigger('click')
      await flushPromises()
      const close = document.body.querySelector<HTMLButtonElement>('[data-testid="database-snapshot-dialog-close"]')
      expect(close).not.toBeNull()
      close!.click()
      await flushPromises()
      cleanup()

      expect(runtime.invoke.mock.calls.map((call) => Array.from(call))).toEqual([
        ['backgroundProvider:getStatus'],
        ['database-snapshot-create'],
        ['database-snapshot-open-last'],
        ['database-snapshot-inspect'],
      ])
    }
  })

  it('keeps every snapshot action mutually exclusive until each held command resolves', async () => {
    const createGate = deferred<DatabaseSnapshotCreateResult>()
    const openLastGate = deferred<DatabaseSnapshotOpenLastResult>()
    const api = {
      databaseSnapshotCreate: vi.fn(() => createGate.promise),
      databaseSnapshotInspect: vi.fn(async () => inspectSuccess),
      databaseSnapshotOpenLast: vi.fn(() => openLastGate.promise),
    }
    installElectronApi(api)
    const { wrapper } = mountGeneralSettings()
    const createButton = wrapper.get('[data-testid="database-snapshot-create"]')
    const inspectButton = wrapper.get('[data-testid="database-snapshot-inspect"]')
    const openLastButton = wrapper.get('[data-testid="database-snapshot-open-last"]')

    try {
      ;(createButton.element as HTMLButtonElement).click()
      await nextTick()
      expect(api.databaseSnapshotCreate).toHaveBeenCalledTimes(1)
      expect((createButton.element as HTMLButtonElement).disabled).toBe(true)
      expect((inspectButton.element as HTMLButtonElement).disabled).toBe(true)
      expect((openLastButton.element as HTMLButtonElement).disabled).toBe(true)

      ;(createButton.element as HTMLButtonElement).click()
      ;(inspectButton.element as HTMLButtonElement).click()
      expect(api.databaseSnapshotCreate).toHaveBeenCalledTimes(1)
      expect(api.databaseSnapshotInspect).not.toHaveBeenCalled()

      createGate.resolve(createSuccess)
      await flushPromises()
      expect((createButton.element as HTMLButtonElement).disabled).toBe(false)
      expect((openLastButton.element as HTMLButtonElement).disabled).toBe(false)

      ;(openLastButton.element as HTMLButtonElement).click()
      await nextTick()
      expect(api.databaseSnapshotOpenLast).toHaveBeenCalledTimes(1)
      expect((createButton.element as HTMLButtonElement).disabled).toBe(true)
      expect((inspectButton.element as HTMLButtonElement).disabled).toBe(true)
      expect((openLastButton.element as HTMLButtonElement).disabled).toBe(true)

      ;(openLastButton.element as HTMLButtonElement).click()
      ;(createButton.element as HTMLButtonElement).click()
      ;(inspectButton.element as HTMLButtonElement).click()
      expect(api.databaseSnapshotOpenLast).toHaveBeenCalledTimes(1)
      expect(api.databaseSnapshotCreate).toHaveBeenCalledTimes(1)
      expect(api.databaseSnapshotInspect).not.toHaveBeenCalled()

      openLastGate.resolve(openLastSuccess)
      await flushPromises()
      expect((inspectButton.element as HTMLButtonElement).disabled).toBe(false)
    } finally {
      createGate.resolve(createSuccess)
      openLastGate.resolve(openLastSuccess)
      await flushPromises()
    }
  })

  it('keeps a confirmed summary after cancellation and closes the real Teleport modal with focus restored', async () => {
    const inspect = vi.fn<() => Promise<DatabaseSnapshotInspectResult>>()
      .mockResolvedValueOnce(inspectSuccess)
      .mockResolvedValueOnce({ ok: false, code: 'CANCELED' })
    installElectronApi({ databaseSnapshotInspect: inspect })
    const { wrapper, host } = mountGeneralSettings()
    const snapshotPanel = wrapper.findComponent(DatabaseSnapshotSettings)
    const inspectButton = wrapper.get('[data-testid="database-snapshot-inspect"]')
    ;(inspectButton.element as HTMLButtonElement).focus()

    await inspectButton.trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()
    await wrapper.get('[data-testid="database-snapshot-view-details"]').trigger('click')
    await flushPromises()
    const layer = document.body.querySelector<HTMLElement>('[data-testid="database-snapshot-modal-layer"]')
    expect(layer?.parentElement).toBe(document.body)
    expect(wrapper.element.contains(layer)).toBe(false)
    expect(host.hasAttribute('inert')).toBe(true)
    expect(host.getAttribute('aria-hidden')).toBe('true')

    const footerClose = layer?.querySelector<HTMLButtonElement>('[data-testid="database-snapshot-dialog-close"]')
    expect(footerClose).toBeInstanceOf(HTMLButtonElement)
    footerClose!.click()
    await flushPromises()
    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()
    expect(host.hasAttribute('inert')).toBe(false)
    expect(host.getAttribute('aria-hidden')).toBe('false')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="database-snapshot-view-details"]').element)
    expect(wrapper.get('[data-testid="database-snapshot-summary"]').attributes('data-created-at')).toBe(manifest.createdAt)

    await inspectButton.trigger('click')
    await flushPromises()
    expect(inspect).toHaveBeenCalledTimes(2)
    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()
    expect(wrapper.get('[data-testid="database-snapshot-summary"]').attributes('data-created-at')).toBe(manifest.createdAt)
    expect(snapshotPanel.find('[role="status"]').exists()).toBe(false)
  })

  it('maps unavailable and failed commands to fixed messages without legacy folder or settings-write fallbacks', async () => {
    const privateFixturePath = 'C:\\fixture-only\\snapshot\\private'
    const openFolder = vi.fn(async () => ({ success: true }))
    const ensureDirectory = vi.fn(async () => ({ success: true }))
    const sqliteSaveSettings = vi.fn(async () => ({ ok: true }))
    const api: Record<string, unknown> = { openFolder, ensureDirectory, sqliteSaveSettings }
    installElectronApi(api)
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
    const { wrapper } = mountGeneralSettings()
    const snapshotPanel = wrapper.findComponent(DatabaseSnapshotSettings)
    const createButton = wrapper.get('[data-testid="database-snapshot-create"]')
    const inspectButton = wrapper.get('[data-testid="database-snapshot-inspect"]')
    const openLastButton = wrapper.get('[data-testid="database-snapshot-open-last"]')

    await createButton.trigger('click')
    await flushPromises()
    expect(snapshotPanel.get('[role="status"]').text()).toBe(localized('settings.databaseSnapshot.apiUnavailable'))
    expect((openLastButton.element as HTMLButtonElement).disabled).toBe(true)

    await inspectButton.trigger('click')
    await flushPromises()
    expect(snapshotPanel.get('[role="status"]').text()).toBe(localized('settings.databaseSnapshot.apiUnavailable'))

    api.databaseSnapshotInspect = vi.fn(async () => {
      throw Object.assign(new Error(privateFixturePath), { code: 'INSPECTION_FAILED', path: privateFixturePath })
    })
    await inspectButton.trigger('click')
    await flushPromises()
    expect(snapshotPanel.get('[role="status"]').text()).toBe(localized('settings.databaseSnapshot.inspectFailed'))
    expect(wrapper.text()).not.toContain(privateFixturePath)
    expect(wrapper.text()).not.toContain('INSPECTION_FAILED')

    let createReceiver: unknown
    let createArgumentCount = -1
    api.databaseSnapshotCreate = function (this: Record<string, unknown>) {
      createReceiver = this
      createArgumentCount = arguments.length
      return Promise.resolve(createSuccess)
    }
    await createButton.trigger('click')
    await flushPromises()
    expect(createReceiver).toBe(api)
    expect(createArgumentCount).toBe(0)
    expect((openLastButton.element as HTMLButtonElement).disabled).toBe(false)

    await openLastButton.trigger('click')
    await flushPromises()
    expect(snapshotPanel.get('[role="status"]').text()).toBe(localized('settings.databaseSnapshot.apiUnavailable'))

    const openLast = vi.fn(async () => ({
      ok: false as const,
      code: 'OPEN_FAILED',
      path: privateFixturePath,
    }))
    api.databaseSnapshotOpenLast = openLast
    await openLastButton.trigger('click')
    await flushPromises()
    expect(snapshotPanel.get('[role="status"]').text()).toBe(localized('settings.databaseSnapshot.openFailed'))
    expect(wrapper.text()).not.toContain(privateFixturePath)
    expect(openFolder).not.toHaveBeenCalled()
    expect(ensureDirectory).not.toHaveBeenCalled()
    expect(sqliteSaveSettings).not.toHaveBeenCalled()
    expect(setDataDirectory).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:settings')).toBeUndefined()
    expect(dispatchEvent.mock.calls.some(([event]) => event.type === 'auto-backup-interval-changed')).toBe(false)
  })

  it('drops a late result after unmount and releases focus, background attributes, and modal listeners', async () => {
    const lateInspect = deferred<DatabaseSnapshotInspectResult>()
    installElectronApi({ databaseSnapshotInspect: vi.fn(() => lateInspect.promise) })
    const pending = mountGeneralSettings()
    ;(pending.wrapper.get('[data-testid="database-snapshot-inspect"]').element as HTMLButtonElement).click()
    await nextTick()
    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()
    pending.cleanup()
    lateInspect.resolve(inspectSuccess)
    await flushPromises()
    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()

    const externalFocus = document.createElement('button')
    externalFocus.textContent = 'external focus target'
    const preexistingIsolation = document.createElement('div')
    preexistingIsolation.setAttribute('inert', '')
    preexistingIsolation.setAttribute('aria-hidden', 'false')
    document.body.append(externalFocus, preexistingIsolation)
    ownedCleanups.push(() => {
      externalFocus.remove()
      preexistingIsolation.remove()
    })

    installElectronApi({ databaseSnapshotInspect: vi.fn(async () => inspectSuccess) })
    const open = mountGeneralSettings()
    const addListener = vi.spyOn(document, 'addEventListener')
    const removeListener = vi.spyOn(document, 'removeEventListener')
    const listenerStart = addListener.mock.calls.length
    await open.wrapper.get('[data-testid="database-snapshot-inspect"]').trigger('click')
    await flushPromises()
    await open.wrapper.get('[data-testid="database-snapshot-view-details"]').trigger('click')
    await flushPromises()

    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).not.toBeNull()
    expect(externalFocus.hasAttribute('inert')).toBe(true)
    expect(externalFocus.getAttribute('aria-hidden')).toBe('true')
    expect(preexistingIsolation.hasAttribute('inert')).toBe(true)
    expect(preexistingIsolation.getAttribute('aria-hidden')).toBe('true')

    const modalListeners = addListener.mock.calls.slice(listenerStart)
      .filter(([type, , options]) => (type === 'keydown' || type === 'focusin') && options === true)
    expect(modalListeners.map(([type]) => type).sort()).toEqual(['focusin', 'keydown', 'keydown'])
    open.cleanup()

    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()
    expect(open.host.hasAttribute('inert')).toBe(false)
    expect(open.host.getAttribute('aria-hidden')).toBe('false')
    expect(externalFocus.hasAttribute('inert')).toBe(false)
    expect(externalFocus.getAttribute('aria-hidden')).toBeNull()
    expect(preexistingIsolation.hasAttribute('inert')).toBe(true)
    expect(preexistingIsolation.getAttribute('aria-hidden')).toBe('false')
    for (const [type, listener, options] of modalListeners) {
      expect(removeListener.mock.calls.some(([removedType, removedListener, removedOptions]) =>
        removedType === type && removedListener === listener && removedOptions === options
      )).toBe(true)
    }
    externalFocus.focus()
    expect(document.activeElement).toBe(externalFocus)
  })
})
