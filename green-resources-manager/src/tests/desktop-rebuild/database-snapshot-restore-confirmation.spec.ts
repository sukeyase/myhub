import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import DatabaseSnapshotSettings from '../../components/settings/DatabaseSnapshotSettings.vue'
import i18n from '../../locales'
import enSettings from '../../locales/en/settings.json'
import jaSettings from '../../locales/ja/settings.json'
import zhCNSettings from '../../locales/zh-CN/settings.json'
import zhTWSettings from '../../locales/zh-TW/settings.json'
import type {
  DatabaseSnapshotCommands,
  DatabaseSnapshotInspectResult,
  DatabaseSnapshotManifest,
  DatabaseSnapshotRestoreResult,
} from '../../types/databaseSnapshot'

const manifest: DatabaseSnapshotManifest = {
  format: 'grm-database-snapshot', formatVersion: 1, scope: 'database-only',
  schemaVersion: 12, databaseFile: 'database.db', createdAt: '2026-10-16T03:21:43.527Z',
}
const readyOffer = { state: 'ready' as const, candidateId: 'synthetic-candidate-1', displayName: 'Synthetic backup 2026-10-16' }
const success = { ok: true as const, status: 'exit-pending' as const }

function inspectResult(restoreOffer: unknown = readyOffer): DatabaseSnapshotInspectResult {
  return { ok: true, manifest, verification: 'database-only', restoreReady: false, restoreOffer } as DatabaseSnapshotInspectResult
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(res => { resolve = res })
  return { promise, resolve }
}

interface ExitApi {
  prepareExit(id: string): Promise<{ ok: boolean; code?: string }>
  abortExit(id: string): { ok: boolean; code?: string }
}

const cleanups: Array<() => void> = []
let originalLocale = 'zh-CN'

function mountSettings(commands: DatabaseSnapshotCommands = {}) {
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'false')
  document.body.appendChild(host)
  const wrapper = mount(DatabaseSnapshotSettings, {
    attachTo: host, props: { commands }, global: { plugins: [i18n] },
  })
  let alive = true
  const cleanup = () => {
    if (!alive) return
    alive = false
    wrapper.unmount()
    host.remove()
  }
  cleanups.push(cleanup)
  return { wrapper, host, cleanup, exit: wrapper.vm as unknown as ExitApi }
}

function button(id: string): HTMLButtonElement {
  const element = document.body.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
  expect(element).toBeInstanceOf(HTMLButtonElement)
  return element!
}

function dialog() {
  return document.body.querySelector<HTMLElement>('[data-testid="database-snapshot-dialog"]')
}

async function inspect() {
  button('database-snapshot-inspect').click()
  await flushPromises()
  expect(dialog()).toBeNull()
  button('database-snapshot-view-details').click()
  await flushPromises()
}

async function confirm() {
  await inspect()
  button('database-snapshot-restore-offer').click()
  await flushPromises()
}

beforeEach(() => {
  originalLocale = String(i18n.global.locale.value)
  i18n.global.locale.value = 'en'
})

afterEach(() => {
  cleanups.splice(0).reverse().forEach(cleanup => cleanup())
  i18n.global.locale.value = originalLocale as typeof i18n.global.locale.value
  vi.restoreAllMocks()
})

describe('synthetic database restore confirmation', () => {
  it('keeps inspection nonmodal until the explicit summary action and does not block exit', async () => {
    const restore = vi.fn(async () => success)
    const { host, exit } = mountSettings({ inspect: async () => inspectResult(), restore })
    button('database-snapshot-inspect').click()
    await flushPromises()
    expect(dialog()).toBeNull()
    expect(host.hasAttribute('inert')).toBe(false)
    expect(button('database-snapshot-view-details').textContent).toContain('View details and restore')
    expect(await exit.prepareExit('inspection-only')).toEqual({ ok: true })
    expect(exit.abortExit('inspection-only')).toEqual({ ok: true })
    await nextTick()
    button('database-snapshot-view-details').click()
    await flushPromises()
    expect(dialog()?.dataset.state).toBe('validation')
    expect(restore).not.toHaveBeenCalled()
  })

  it.each(['CANCELED', 'INSPECTION_FAILED'])('retires the previous restore offer on a later %s picker while keeping the verified summary', async (code) => {
    const gate = deferred<DatabaseSnapshotInspectResult>()
    const command = vi.fn<() => Promise<DatabaseSnapshotInspectResult>>()
      .mockResolvedValueOnce(inspectResult())
      .mockImplementationOnce(() => gate.promise)
    const restore = vi.fn(async () => success)
    mountSettings({ inspect: command, restore })
    button('database-snapshot-inspect').click()
    await flushPromises()
    button('database-snapshot-inspect').click()
    await nextTick()
    expect(button('database-snapshot-view-details').disabled).toBe(true)
    gate.resolve({ ok: false, code })
    await flushPromises()
    expect(document.body.querySelector('[data-testid="database-snapshot-summary"]')?.getAttribute('data-created-at')).toBe(manifest.createdAt)
    expect(dialog()).toBeNull()
    button('database-snapshot-view-details').click()
    await flushPromises()
    expect(dialog()).not.toBeNull()
    expect(button('database-snapshot-restore-offer').disabled).toBe(true)
    expect(dialog()?.textContent).toContain('not enabled for this session or profile')
    expect(restore).not.toHaveBeenCalled()
  })

  it('keeps verification separate from explicit confirmation and shows exact backup details', async () => {
    const restore = vi.fn(async () => success)
    mountSettings({ inspect: async () => inspectResult(), restore })
    await inspect()
    const originalDialog = dialog()
    expect(originalDialog?.dataset.state).toBe('validation')
    expect(restore).not.toHaveBeenCalled()
    button('database-snapshot-restore-offer').click()
    await flushPromises()

    expect(dialog()).toBe(originalDialog)
    expect(dialog()?.dataset.state).toBe('confirmation')
    expect(dialog()?.textContent).toContain(readyOffer.displayName)
    expect(dialog()?.textContent).toContain(manifest.createdAt)
    expect(dialog()?.querySelector('time')?.dateTime).toBe(manifest.createdAt)
    expect(dialog()?.textContent).toContain('Database')
    expect(dialog()?.textContent).toContain('will be lost')
    const restoreWarning = dialog()?.querySelector('[data-testid="database-snapshot-restore-warning"]')?.textContent ?? ''
    expect(restoreWarning).toContain('replaces the current database with the selected backup')
    expect(restoreWarning).toContain('Database changes made after this backup will be lost')
    expect(restoreWarning).toContain('save pending work, close, restore the database, and restart')
    expect(restoreWarning).not.toMatch(/Linux|synthetic/i)
    expect(dialog()?.textContent).toContain('Original media, covers, screenshots, and sidecar files are not included')
    expect(button('database-snapshot-restore-confirm').textContent).toContain('Restore and restart')
    expect(document.activeElement).toBe(button('database-snapshot-dialog-close'))
    expect(button('database-snapshot-dialog-close').textContent).toContain('Cancel')
    expect(restore).not.toHaveBeenCalled()
  })

  it.each([
    ['missing', undefined],
    ['disabled', { state: 'unavailable', code: 'RESTORE_DISABLED' }],
    ['empty candidate', { ...readyOffer, candidateId: '' }],
    ['unknown state', { ...readyOffer, state: 'unsafe' }],
    ['private path name', { ...readyOffer, displayName: '/private/profile/backup' }],
    ['extra field', { ...readyOffer, path: '/private/profile/backup' }],
  ])('keeps the restore action visible and disabled for a %s offer', async (_label, offer) => {
    const restore = vi.fn(async () => success)
    const result = inspectResult(offer)
    if (offer === undefined && result.ok) delete result.restoreOffer
    mountSettings({ inspect: async () => result, restore })
    await inspect()
    expect(dialog()).not.toBeNull()
    expect(button('database-snapshot-restore-offer').disabled).toBe(true)
    expect(dialog()?.querySelector('[data-testid="database-snapshot-restore-unavailable"]')?.textContent)
      .toContain('not enabled for this session or profile')
    expect(dialog()?.textContent).not.toContain('/private')
    button('database-snapshot-restore-offer').click()
    expect(restore).not.toHaveBeenCalled()
  })

  it('disables restore with a visible reason when the command is absent', async () => {
    mountSettings({ inspect: async () => inspectResult() })
    await inspect()
    expect(button('database-snapshot-restore-offer').disabled).toBe(true)
    expect(dialog()?.textContent).toContain('restore command is not connected')
  })

  it.each(['cancel', 'escape', 'backdrop'])('%s dismisses confirmation without a restore request and returns focus', async (method) => {
    const restore = vi.fn(async () => success)
    const { host } = mountSettings({ inspect: async () => inspectResult(), restore })
    await confirm()
    if (method === 'cancel') button('database-snapshot-dialog-close').click()
    if (method === 'escape') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    if (method === 'backdrop') document.body.querySelector<HTMLElement>('[data-testid="database-snapshot-modal-layer"]')!.click()
    await flushPromises()
    expect(dialog()).toBeNull()
    expect(restore).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button('database-snapshot-view-details'))
    expect(host.hasAttribute('inert')).toBe(false)
    expect(host.getAttribute('aria-hidden')).toBe('false')
  })

  it('contains keyboard focus while confirmation is open', async () => {
    mountSettings({ inspect: async () => inspectResult(), restore: async () => success })
    await confirm()
    const submit = button('database-snapshot-restore-confirm')
    const headerClose = button('database-snapshot-dialog-header-close')
    submit.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(headerClose)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(submit)
    button('database-snapshot-inspect').focus()
    expect(dialog()?.contains(document.activeElement)).toBe(true)
  })

  it('requires the existing failed exit lease to be aborted before restore can be submitted', async () => {
    const restore = vi.fn(async () => success)
    const { exit } = mountSettings({ inspect: async () => inspectResult(), restore })
    await confirm()
    expect(await exit.prepareExit('unrelated-exit')).toEqual({ ok: false, code: 'EXIT_DIALOG_OPEN' })
    await nextTick()
    expect(button('database-snapshot-restore-confirm').disabled).toBe(true)
    button('database-snapshot-restore-confirm').click()
    expect(restore).not.toHaveBeenCalled()
    expect(exit.abortExit('unrelated-exit')).toEqual({ ok: true })
    await nextTick()
    expect(button('database-snapshot-restore-confirm').disabled).toBe(false)
    button('database-snapshot-dialog-close').click()
    await flushPromises()
    expect(restore).not.toHaveBeenCalled()
  })

  it('removes the modal before invoking restore, rejects duplicates, and does not deadlock prepareExit', async () => {
    let exit!: ExitApi
    const guard = document.createElement('section')
    guard.setAttribute('role', 'alertdialog')
    guard.setAttribute('aria-modal', 'true')
    guard.tabIndex = -1
    cleanups.push(() => guard.remove())
    const restore = vi.fn(async (candidateId: string) => {
      expect(candidateId).toBe(readyOffer.candidateId)
      expect(dialog()).toBeNull()
      expect(host.hasAttribute('inert')).toBe(false)
      document.body.appendChild(guard)
      guard.focus()
      expect(await exit.prepareExit('restore-exit-1')).toEqual({ ok: true })
      return success
    })
    const mounted = mountSettings({ inspect: async () => inspectResult(), restore })
    const { host } = mounted
    exit = mounted.exit
    await confirm()
    const submit = button('database-snapshot-restore-confirm')
    submit.click()
    submit.click()
    await flushPromises()
    expect(restore).toHaveBeenCalledTimes(1)
    expect(restore).toHaveBeenCalledWith(readyOffer.candidateId)
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(guard)
    expect(button('database-snapshot-inspect').disabled).toBe(true)
  })

  it.each(['failed', 'rejected', 'malformed'])('reopens immediate %s requests with Retry and Cancel, never raw errors', async (mode) => {
    const restore = vi.fn(async () => {
      if (mode === 'rejected') throw new Error('/private/database.db')
      if (mode === 'malformed') return { ok: true } as DatabaseSnapshotRestoreResult
      return { ok: false as const, code: '/private/database.db' }
    })
    mountSettings({ inspect: async () => inspectResult(), restore })
    await confirm()
    button('database-snapshot-restore-confirm').click()
    await flushPromises()
    expect(dialog()?.dataset.state).toBe('confirmation')
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain('could not start')
    expect(dialog()?.textContent).not.toContain('/private/database.db')
    expect(button('database-snapshot-restore-confirm').textContent).toContain('Retry restore and restart')
    expect(document.activeElement).toBe(button('database-snapshot-dialog-close'))
    restore.mockResolvedValueOnce(success)
    button('database-snapshot-restore-confirm').click()
    await flushPromises()
    expect(restore).toHaveBeenCalledTimes(2)
    expect(dialog()).toBeNull()
  })

  it('does not reopen or steal focus when the global exit owner releases a failed attempt before the late reply', async () => {
    const gate = deferred<DatabaseSnapshotRestoreResult>()
    const { exit } = mountSettings({ inspect: async () => inspectResult(), restore: () => gate.promise })
    await confirm()
    button('database-snapshot-restore-confirm').click()
    await flushPromises()
    expect(await exit.prepareExit('restore-exit-2')).toEqual({ ok: true })
    expect(exit.abortExit('restore-exit-2')).toEqual({ ok: true })
    const guard = document.createElement('section')
    guard.setAttribute('role', 'alertdialog')
    guard.setAttribute('aria-modal', 'true')
    guard.tabIndex = -1
    document.body.appendChild(guard)
    cleanups.push(() => guard.remove())
    guard.focus()
    gate.resolve({ ok: false, code: 'EXIT_SAVE_FAILED' })
    await flushPromises()
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(guard)
    expect(button('database-snapshot-inspect').disabled).toBe(false)
  })

  it('does not reopen behind a global exit dialog even without a local exit lease', async () => {
    const gate = deferred<DatabaseSnapshotRestoreResult>()
    mountSettings({ inspect: async () => inspectResult(), restore: () => gate.promise })
    await confirm()
    button('database-snapshot-restore-confirm').click()
    await flushPromises()
    const guard = document.createElement('section')
    guard.setAttribute('role', 'alertdialog')
    guard.setAttribute('aria-modal', 'true')
    guard.tabIndex = -1
    document.body.appendChild(guard)
    cleanups.push(() => guard.remove())
    guard.focus()
    gate.resolve({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    await flushPromises()
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(guard)
  })

  it('ignores a restore reply after unmount and releases its modal background isolation', async () => {
    const gate = deferred<DatabaseSnapshotRestoreResult>()
    const mounted = mountSettings({ inspect: async () => inspectResult(), restore: () => gate.promise })
    await confirm()
    button('database-snapshot-restore-confirm').click()
    await flushPromises()
    mounted.cleanup()
    gate.resolve({ ok: false, code: 'RESTORE_FAILED' })
    await flushPromises()
    expect(dialog()).toBeNull()
    expect(mounted.host.hasAttribute('inert')).toBe(false)
  })

  it('does not invoke restore if the component unmounts before the modal-close flush', async () => {
    const restore = vi.fn(async () => success)
    const mounted = mountSettings({ inspect: async () => inspectResult(), restore })
    await confirm()
    button('database-snapshot-restore-confirm').click()
    mounted.cleanup()
    await nextTick()
    expect(restore).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
  })

  it('does not start a second exit when another exit starts during the modal-close flush', async () => {
    const restore = vi.fn(async () => success)
    const { exit } = mountSettings({ inspect: async () => inspectResult(), restore })
    await confirm()
    button('database-snapshot-restore-confirm').click()
    expect(await exit.prepareExit('newer-exit')).toEqual({ ok: true })
    await flushPromises()
    expect(restore).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
    expect(exit.abortExit('newer-exit')).toEqual({ ok: true })
    await nextTick()
    expect(button('database-snapshot-inspect').disabled).toBe(false)
  })

  it('supplies matching restore translations in all four supported languages', () => {
    const keys = ['detailsRestoreButton', 'backupNameLabel', 'restoreButton', 'restoreTitle', 'restoreUnavailable', 'restoreApiUnavailable',
      'restoreWarning', 'cancelRestoreButton', 'confirmRestoreButton', 'retryRestoreButton', 'restoreFailed', 'restorePending',
      'restorePreparing', 'restoreExitFailed', 'restoreRetry', 'restoreCancel', 'restoreRequestFailed', 'restoreRecoveryRequired']
    for (const settings of [enSettings, jaSettings, zhCNSettings, zhTWSettings]) {
      for (const key of keys) expect(settings.databaseSnapshot[key]).toEqual(expect.any(String))
    }
    expect(enSettings.databaseSnapshot.restoreWarning).toBe('This replaces the current database with the selected backup. Database changes made after this backup will be lost. The app will save pending work, close, restore the database, and restart.')
    expect(jaSettings.databaseSnapshot.restoreWarning).toBe('現在のデータベースを、選択したバックアップで置き換えます。バックアップ後のデータベースの変更は失われます。アプリは保留中の変更を保存して終了し、データベースを復元して再起動します。')
    expect(zhCNSettings.databaseSnapshot.restoreWarning).toBe('此操作会用所选备份替换当前数据库，备份之后的数据库更改将丢失。应用将保存待处理更改、关闭、恢复数据库并重新启动。')
    expect(zhTWSettings.databaseSnapshot.restoreWarning).toBe('此操作會以所選備份取代目前的資料庫，備份之後的資料庫變更將遺失。應用程式將儲存待處理變更、關閉、還原資料庫並重新啟動。')
    for (const warning of [
      enSettings.databaseSnapshot.restoreWarning,
      jaSettings.databaseSnapshot.restoreWarning,
      zhCNSettings.databaseSnapshot.restoreWarning,
      zhTWSettings.databaseSnapshot.restoreWarning,
    ]) {
      expect(warning).not.toMatch(/Linux|synthetic|合成测试|合成テスト/i)
    }
  })
})
