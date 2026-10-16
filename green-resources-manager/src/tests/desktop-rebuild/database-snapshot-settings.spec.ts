import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import DatabaseSnapshotSettings from '../../components/settings/DatabaseSnapshotSettings.vue'
import i18n from '../../locales'
import zhCNSettings from '../../locales/zh-CN/settings.json'
import enSettings from '../../locales/en/settings.json'
import jaSettings from '../../locales/ja/settings.json'
import zhTWSettings from '../../locales/zh-TW/settings.json'
import type {
  DatabaseSnapshotCommands,
  DatabaseSnapshotInspectResult,
  DatabaseSnapshotManifest,
} from '../../types/databaseSnapshot'

const manifest: DatabaseSnapshotManifest = {
  format: 'grm-database-snapshot',
  formatVersion: 1,
  scope: 'database-only',
  schemaVersion: 12,
  databaseFile: 'database.db',
  createdAt: '2026-10-09T07:20:00.000Z',
}

function inspectionSuccess(value: DatabaseSnapshotManifest = manifest): DatabaseSnapshotInspectResult {
  return {
    ok: true,
    manifest: value,
    verification: 'database-only',
    restoreReady: false,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

const mountedCleanups: Array<() => void> = []
let originalLocale = 'zh-CN'

function mountSettings(commands: Partial<DatabaseSnapshotCommands> = {}) {
  const appRoot = document.createElement('div')
  appRoot.setAttribute('aria-hidden', 'false')
  const mountPoint = document.createElement('div')
  appRoot.appendChild(mountPoint)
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
    wrapper.unmount()
    appRoot.remove()
  }
  mountedCleanups.push(cleanup)
  return { wrapper, appRoot, cleanup }
}

beforeEach(() => {
  originalLocale = String(i18n.global.locale.value)
  i18n.global.locale.value = 'zh-CN'
})

afterEach(() => {
  for (let index = mountedCleanups.length - 1; index >= 0; index -= 1) {
    mountedCleanups[index]()
  }
  mountedCleanups.length = 0
  i18n.global.locale.value = originalLocale as typeof i18n.global.locale.value
  vi.restoreAllMocks()
})

describe('DatabaseSnapshotSettings', () => {
  it('renders two scoped rows and opens only a snapshot created in this component instance', async () => {
    const create = vi.fn(async () => ({ ok: true as const, manifest }))
    const openLast = vi.fn(async () => ({ ok: true as const }))
    const { wrapper } = mountSettings({ create, openLast })

    expect(wrapper.findAll('.database-snapshot-settings__row')).toHaveLength(2)
    const openButton = wrapper.get('[data-testid="database-snapshot-open-last"]')
    expect((openButton.element as HTMLButtonElement).disabled).toBe(true)

    await wrapper.get('[data-testid="database-snapshot-create"]').trigger('click')
    await flushPromises()
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith()
    expect((openButton.element as HTMLButtonElement).disabled).toBe(false)

    await openButton.trigger('click')
    await flushPromises()
    expect(openLast).toHaveBeenCalledTimes(1)
    expect(openLast).toHaveBeenCalledWith()
  })

  it('reports a translated error when opening the last snapshot folder fails', async () => {
    const create = vi.fn(async () => ({ ok: true as const, manifest }))
    const openLast = vi.fn(async () => ({ ok: false as const, code: 'OPEN_FAILED' }))
    const { wrapper } = mountSettings({ create, openLast })

    await wrapper.get('[data-testid="database-snapshot-create"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="database-snapshot-open-last"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="status"]').text()).toBe('无法打开数据库快照目录。')
    expect(wrapper.text()).not.toContain('OPEN_FAILED')
  })

  it('locks all actions while a command is pending and ignores duplicate clicks', async () => {
    const gate = deferred<{ ok: true; manifest: DatabaseSnapshotManifest }>()
    const create = vi.fn(() => gate.promise)
    const inspect = vi.fn(async () => inspectionSuccess())
    const openLast = vi.fn(async () => ({ ok: true as const }))
    const { wrapper } = mountSettings({ create, inspect, openLast })
    const createButton = wrapper.get('[data-testid="database-snapshot-create"]')

    await createButton.trigger('click')
    await createButton.trigger('click')
    expect(create).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('button').every((button) => (button.element as HTMLButtonElement).disabled)).toBe(true)

    gate.resolve({ ok: true, manifest })
    await flushPromises()
    expect((createButton.element as HTMLButtonElement).disabled).toBe(false)
    expect((wrapper.get('[data-testid="database-snapshot-inspect"]').element as HTMLButtonElement).disabled).toBe(false)
  })

  it('keeps cancellation quiet and maps failures without exposing raw exception text', async () => {
    const cancel = vi.fn(async () => ({ ok: false as const, code: 'CANCELED' }))
    const cancelled = mountSettings({ create: cancel })
    await cancelled.wrapper.get('[data-testid="database-snapshot-create"]').trigger('click')
    await flushPromises()
    expect(cancelled.wrapper.find('[role="status"]').exists()).toBe(false)

    cancelled.cleanup()
    const privateFixturePath = 'D:\\fixture-only\\snapshot\\secret'
    const failure = Object.assign(new Error(privateFixturePath), { code: 'BACKUP_FAILED' })
    const rejectCreate = vi.fn(async () => Promise.reject(failure))
    const failed = mountSettings({ create: rejectCreate })
    await failed.wrapper.get('[data-testid="database-snapshot-create"]').trigger('click')
    await flushPromises()

    const status = failed.wrapper.get('[role="status"]')
    expect(status.text()).toBe('创建数据库快照失败，请稍后重试。')
    expect(status.text()).not.toContain(privateFixturePath)
  })

  it('requires the complete inspection contract and opens a real teleported modal with focus containment', async () => {
    const inspect = vi.fn(async () => inspectionSuccess())
    const { wrapper, appRoot } = mountSettings({ inspect })
    const trigger = wrapper.get('[data-testid="database-snapshot-inspect"]').element as HTMLButtonElement

    await wrapper.get('[data-testid="database-snapshot-inspect"]').trigger('click')
    await flushPromises()

    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()
    await wrapper.get('[data-testid="database-snapshot-view-details"]').trigger('click')
    await flushPromises()
    const layer = document.body.querySelector<HTMLElement>('[data-testid="database-snapshot-modal-layer"]')
    const dialog = layer?.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(layer?.parentElement).toBe(document.body)
    expect(wrapper.element.contains(layer)).toBe(false)
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('2026')
    expect(dialog?.textContent).toContain('架构版本 12')
    expect(dialog?.textContent).toContain('尚未执行恢复')
    expect(dialog?.textContent).not.toContain('继续恢复')
    expect(appRoot.hasAttribute('inert')).toBe(true)
    expect(appRoot.getAttribute('aria-hidden')).toBe('true')

    const headerClose = dialog?.querySelector<HTMLButtonElement>('[data-testid="database-snapshot-dialog-header-close"]')
    const footerClose = dialog?.querySelector<HTMLButtonElement>('[data-testid="database-snapshot-dialog-close"]')
    expect(document.activeElement).toBe(headerClose)
    footerClose?.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(headerClose)
    headerClose?.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(footerClose)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()
    expect(appRoot.hasAttribute('inert')).toBe(false)
    expect(appRoot.getAttribute('aria-hidden')).toBe('false')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="database-snapshot-view-details"]').element)
  })

  it('preserves the last confirmed summary when a later inspection is cancelled', async () => {
    const firstManifest = manifest
    const inspect = vi.fn()
      .mockResolvedValueOnce(inspectionSuccess(firstManifest))
      .mockResolvedValueOnce({ ok: false, code: 'CANCELED' })
    const { wrapper } = mountSettings({ inspect })
    const inspectButton = wrapper.get('[data-testid="database-snapshot-inspect"]')

    await inspectButton.trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="database-snapshot-view-details"]').trigger('click')
    await flushPromises()
    const modalLayer = document.body.querySelector<HTMLElement>('[data-testid="database-snapshot-modal-layer"]')
    expect(modalLayer).not.toBeNull()
    if (!modalLayer) throw new Error('Expected the teleported snapshot modal in document.body')
    const footerClose = modalLayer.querySelector<HTMLButtonElement>('[data-testid="database-snapshot-dialog-close"]')
    expect(footerClose).toBeInstanceOf(HTMLButtonElement)
    if (!footerClose) throw new Error('Expected the snapshot modal footer close button')
    footerClose.click()
    await flushPromises()
    expect(wrapper.get('[data-testid="database-snapshot-summary"]').attributes('data-created-at'))
      .toBe(firstManifest.createdAt)

    await inspectButton.trigger('click')
    await flushPromises()
    expect(inspect).toHaveBeenCalledTimes(2)
    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()
    expect(wrapper.get('[data-testid="database-snapshot-summary"]').attributes('data-created-at'))
      .toBe(firstManifest.createdAt)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
  })

  it('shows a fixed inspection error without retaining an unverified selection', async () => {
    const inspect = vi.fn(async () => ({ ok: false as const, code: 'INSPECTION_FAILED' }))
    const { wrapper } = mountSettings({ inspect })

    await wrapper.get('[data-testid="database-snapshot-inspect"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="status"]').text()).toBe('无法校验所选数据库快照。')
    expect(wrapper.find('[data-testid="database-snapshot-summary"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="database-snapshot-modal-layer"]').exists()).toBe(false)
  })

  it('does not display a success when the inspect response claims restore readiness', async () => {
    const inspect = vi.fn(async () => ({
      ok: true as const,
      manifest,
      verification: 'database-only' as const,
      restoreReady: true,
    } as unknown as DatabaseSnapshotInspectResult))
    const { wrapper } = mountSettings({ inspect })

    await wrapper.get('[data-testid="database-snapshot-inspect"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="database-snapshot-modal-layer"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="database-snapshot-summary"]').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toBe('数据库快照返回的数据无效，未显示校验结果。')
  })

  it('rejects extra manifest fields instead of accepting a private backup path', async () => {
    const privateFixturePath = 'D:\\fixture-only\\snapshot\\secret'
    const inspect = vi.fn(async () => ({
      ok: true as const,
      manifest: { ...manifest, backupDirectory: privateFixturePath },
      verification: 'database-only' as const,
      restoreReady: false as const,
    } as unknown as DatabaseSnapshotInspectResult))
    const { wrapper } = mountSettings({ inspect })

    await wrapper.get('[data-testid="database-snapshot-inspect"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="database-snapshot-modal-layer"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="database-snapshot-summary"]').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toBe('数据库快照返回的数据无效，未显示校验结果。')
    expect(wrapper.text()).not.toContain(privateFixturePath)
  })

  it('ignores a late inspect result after unmount and shows API_UNAVAILABLE for a missing command', async () => {
    const gate = deferred<DatabaseSnapshotInspectResult>()
    const inspect = vi.fn(() => gate.promise)
    const late = mountSettings({ inspect })
    await late.wrapper.get('[data-testid="database-snapshot-inspect"]').trigger('click')
    late.cleanup()
    gate.resolve(inspectionSuccess())
    await flushPromises()
    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()

    const missing = mountSettings()
    await missing.wrapper.get('[data-testid="database-snapshot-inspect"]').trigger('click')
    expect(missing.wrapper.get('[role="status"]').text()).toBe('数据库快照功能尚未连接。')
  })

  it('rejects a create response with a noncanonical calendar date without enabling open-last', async () => {
    const invalidCalendarManifest = { ...manifest, createdAt: '2026-02-30T07:20:00.000Z' }
    const create = vi.fn(async () => ({ ok: true as const, manifest: invalidCalendarManifest }))
    const openLast = vi.fn(async () => ({ ok: true as const }))
    const { wrapper } = mountSettings({ create, openLast })

    await wrapper.get('[data-testid="database-snapshot-create"]').trigger('click')
    await flushPromises()

    expect(create).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[role="status"]').text()).toBe('数据库快照返回的数据无效，未显示校验结果。')
    expect((wrapper.get('[data-testid="database-snapshot-open-last"]').element as HTMLButtonElement).disabled)
      .toBe(true)
    expect(openLast).not.toHaveBeenCalled()
  })

  it('rejects an inspect response with a noncanonical calendar date without summary or modal', async () => {
    const invalidCalendarManifest = { ...manifest, createdAt: '2026-02-30T07:20:00.000Z' }
    const inspect = vi.fn(async () => inspectionSuccess(invalidCalendarManifest))
    const { wrapper } = mountSettings({ inspect })

    await wrapper.get('[data-testid="database-snapshot-inspect"]').trigger('click')
    await flushPromises()

    expect(inspect).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[role="status"]').text()).toBe('数据库快照返回的数据无效，未显示校验结果。')
    expect(wrapper.find('[data-testid="database-snapshot-summary"]').exists()).toBe(false)
    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()
  })

  it('restores exact background attributes and releases focus handling after modal unmount', async () => {
    const externalBackground = document.createElement('div')
    const externalButton = document.createElement('button')
    externalButton.type = 'button'
    externalButton.textContent = 'External focus target'
    externalBackground.appendChild(externalButton)
    document.body.appendChild(externalBackground)
    mountedCleanups.push(() => externalBackground.remove())

    const preexistingInertBackground = document.createElement('div')
    preexistingInertBackground.setAttribute('inert', '')
    preexistingInertBackground.setAttribute('aria-hidden', 'false')
    document.body.appendChild(preexistingInertBackground)
    mountedCleanups.push(() => preexistingInertBackground.remove())

    const inspect = vi.fn(async () => inspectionSuccess())
    const { wrapper, appRoot, cleanup } = mountSettings({ inspect })
    const trigger = wrapper.get('[data-testid="database-snapshot-inspect"]')

    await trigger.trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="database-snapshot-view-details"]').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).not.toBeNull()
    expect(appRoot.hasAttribute('inert')).toBe(true)
    expect(appRoot.getAttribute('aria-hidden')).toBe('true')
    expect(externalBackground.hasAttribute('inert')).toBe(true)
    expect(externalBackground.getAttribute('aria-hidden')).toBe('true')
    expect(preexistingInertBackground.hasAttribute('inert')).toBe(true)
    expect(preexistingInertBackground.getAttribute('aria-hidden')).toBe('true')

    cleanup()

    expect(document.body.querySelector('[data-testid="database-snapshot-modal-layer"]')).toBeNull()
    expect(appRoot.hasAttribute('inert')).toBe(false)
    expect(appRoot.getAttribute('aria-hidden')).toBe('false')
    expect(externalBackground.hasAttribute('inert')).toBe(false)
    expect(externalBackground.getAttribute('aria-hidden')).toBeNull()
    expect(preexistingInertBackground.hasAttribute('inert')).toBe(true)
    expect(preexistingInertBackground.getAttribute('aria-hidden')).toBe('false')

    const observedKeys: string[] = []
    const observeKeydown = (event: KeyboardEvent) => observedKeys.push(event.key)
    document.body.addEventListener('keydown', observeKeydown)
    mountedCleanups.push(() => document.body.removeEventListener('keydown', observeKeydown))

    externalButton.focus()
    expect(document.activeElement).toBe(externalButton)

    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    externalButton.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(externalButton)

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    externalButton.dispatchEvent(escape)
    expect(escape.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(externalButton)
    expect(observedKeys).toEqual(['Tab', 'Escape'])
  })

  it('provides the same complete databaseSnapshot namespace in all four settings locales', () => {
    const namespaces = [
      zhCNSettings.databaseSnapshot,
      enSettings.databaseSnapshot,
      jaSettings.databaseSnapshot,
      zhTWSettings.databaseSnapshot,
    ]
    const expectedKeys = Object.keys(namespaces[0]).sort()

    for (const namespace of namespaces) {
      expect(Object.keys(namespace).sort()).toEqual(expectedKeys)
      expect(Object.values(namespace).every((value) => typeof value === 'string' && value.length > 0)).toBe(true)
    }
  })
})
