import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import GeneralSettings from '../../components/settings/GeneralSettings.vue'
import DatabaseSnapshotSettings from '../../components/settings/DatabaseSnapshotSettings.vue'
import i18n from '../../locales'
import type { DatabaseSnapshotCommands, DatabaseSnapshotManifest } from '../../types/databaseSnapshot'

vi.mock('../../utils/SaveManager', () => ({ default: { setDataDirectory: vi.fn() } }))

const manifest: DatabaseSnapshotManifest = {
  format: 'grm-database-snapshot', formatVersion: 1, scope: 'database-only',
  schemaVersion: 12, databaseFile: 'database.db', createdAt: '2026-10-16T03:21:43.527Z',
}
const inspectResult = {
  ok: true, manifest, verification: 'database-only', restoreReady: false,
  restoreOffer: { state: 'ready', candidateId: 'one-profile-candidate', displayName: 'Synthetic backup' },
}
const settings = {
  theme: 'a', autoStart: false, minimizeToTray: false, disguiseMode: false,
  safetyKeyEnabled: false, safetyKeyShortcut: 'Esc', safetyKeyUrl: '',
  recommendations: { enabled: true }, showWindowShortcutEnabled: false, showWindowShortcut: 'F2',
  saveDataLocation: 'default', saveDataPath: '', autoBackupEnabled: false, autoBackupInterval: 0, maxBackupCount: 5,
}
const cleanups: Array<() => void> = []
let originalApi: PropertyDescriptor | undefined
let originalLocale = 'zh-CN'

function mountGeneral() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const wrapper = mount(GeneralSettings, {
    attachTo: host,
    props: { settings: { ...settings, recommendations: { ...settings.recommendations } } },
    global: {
      plugins: [i18n],
      stubs: {
        SettingToggle: true, SettingSelect: true, SettingInput: true, SettingSlider: true,
        SettingFilePicker: true, FunShortcutInput: true, AppIcon: true,
      },
    },
  })
  cleanups.push(() => { wrapper.unmount(); host.remove() })
  return wrapper
}

function button(id: string) {
  const element = document.body.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
  expect(element).toBeInstanceOf(HTMLButtonElement)
  return element!
}

beforeEach(() => {
  originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalLocale = String(i18n.global.locale.value)
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  cleanups.splice(0).reverse().forEach(cleanup => cleanup())
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
  i18n.global.locale.value = originalLocale as typeof i18n.global.locale.value
})

describe('GeneralSettings restore bridge', () => {
  it('passes only the opaque candidate ID through the existing GeneralSettings adapter', async () => {
    const databaseSnapshotRestore = vi.fn(async () => ({ ok: true as const, status: 'exit-pending' as const }))
    window.electronAPI = {
      databaseSnapshotInspect: async () => inspectResult,
      databaseSnapshotRestore,
    } as unknown as Window['electronAPI']
    mountGeneral()
    button('database-snapshot-inspect').click()
    await flushPromises()
    button('database-snapshot-view-details').click()
    await flushPromises()
    button('database-snapshot-restore-offer').click()
    await flushPromises()
    expect(databaseSnapshotRestore).not.toHaveBeenCalled()
    button('database-snapshot-restore-confirm').click()
    await flushPromises()
    expect(databaseSnapshotRestore).toHaveBeenCalledTimes(1)
    expect(databaseSnapshotRestore).toHaveBeenCalledWith('one-profile-candidate')
  })

  it('keeps the optional command absent when the preload has no restore bridge', async () => {
    window.electronAPI = { databaseSnapshotInspect: async () => inspectResult } as unknown as Window['electronAPI']
    const wrapper = mountGeneral()
    const commands = wrapper.findComponent(DatabaseSnapshotSettings).props('commands') as DatabaseSnapshotCommands
    expect(commands.restore).toBeUndefined()
    button('database-snapshot-inspect').click()
    await flushPromises()
    button('database-snapshot-view-details').click()
    await flushPromises()
    expect(button('database-snapshot-restore-offer').disabled).toBe(true)
    expect(document.body.textContent).toContain('restore command is not connected')
  })

  it('returns a guarded failure if the bridge disappears after a command was obtained', async () => {
    window.electronAPI = { databaseSnapshotRestore: async () => ({ ok: true, status: 'exit-pending' }) } as unknown as Window['electronAPI']
    const wrapper = mountGeneral()
    const commands = wrapper.findComponent(DatabaseSnapshotSettings).props('commands') as DatabaseSnapshotCommands
    Reflect.deleteProperty(window, 'electronAPI')
    expect(await commands.restore!('one-profile-candidate')).toEqual({ ok: false, code: 'API_UNAVAILABLE' })
  })
})
