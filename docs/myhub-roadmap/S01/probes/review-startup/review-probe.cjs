'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const {
  target, witness, check, same, checkOwned, denyHostIo, configureElectron, waitUntil, withinDeadline, save,
} = require('./review-guards.cjs')

const phase = process.env.MYHUB_REVIEW_PROBE_PHASE
const recordId = 's01-legacy-website'
const recordType = 'website'
const recordDate = '2026-01-01T00:00:00.000Z'
const recordVersion = '0.3'
const canary = ['PRIVATE', 'CANARY', '7429'].join('_')

function mark(stage) {
  witness.stage = stage
  save()
}

function ownedFile(absolutePath) {
  const info = fs.lstatSync(absolutePath)
  return info.isFile() && !info.isSymbolicLink() && info.nlink === 1 &&
    same(fs.realpathSync(absolutePath), absolutePath)
}

function assertDatabase(expectedState) {
  const { getDatabasePath } = require('./electron/database/sqlite.js')
  check(same(getDatabasePath(), target) && ownedFile(target), 'UNOWNED_DATABASE')
  const Database = require('better-sqlite3')
  const db = new Database(target, { readonly: true, fileMustExist: true })
  try {
    const version = db.pragma('user_version', { simple: true })
    const row = db.prepare('SELECT jsonData, timestamp, version FROM website WHERE id = ?').get(recordId)
    const record = JSON.parse(row?.jsonData || 'null')
    check(version === 8, 'SCHEMA_VERSION_CHANGED')
    check(record?.resourceType === recordType && record.resourcePath === 'https://example.test/' && record.description === canary &&
      row.timestamp === recordDate && row.version === recordVersion &&
      db.prepare('SELECT count(*) AS count FROM website').get().count === 1, 'LEGACY_RECORD_CHANGED')
    const review = db.prepare('SELECT reviewState FROM library_policy WHERE singleton = 1').get()
    check(review?.reviewState === expectedState, 'DATABASE_REVIEW_STATE_MISMATCH')
    witness.version = version
  } finally { db.close() }
}

async function seed() {
  check(process.env.ELECTRON_RUN_AS_NODE === '1', 'SEED_EXECUTION_MODE')
  mark('SEED_DATABASE')
  fs.mkdirSync(path.dirname(target))
  const sqlite = require('./electron/database/sqlite.js')
  const Database = require('better-sqlite3')
  const facets = require('./electron/database/facet-index-repository.js')
  sqlite.__setTestDbPath(target)
  try {
    const initialized = await sqlite.initializeDatabase({
      backupDir: path.join(process.env.GRM_TEMP_DATA_ROOT, 'migration-backups'),
    })
    check(initialized.ok && ownedFile(target), 'SEED_MIGRATION_FAILED')
    const db = new Database(target, { fileMustExist: true })
    try {
      db.transaction(() => {
        db.prepare('INSERT INTO website (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)').run(recordId, JSON.stringify({
          id: recordId, name: 'Synthetic legacy website', description: canary, resourceType: recordType,
          resourcePath: 'https://example.test/', addedDate: recordDate, lastModified: recordDate, tags: [],
        }), recordDate, recordVersion)
        // These optional S01 tables did not exist in an ordinary legacy v8 library.
        db.exec('DROP TABLE IF EXISTS library_source_rules; DROP TABLE IF EXISTS library_policy;')
      })()
      const indexed = facets.ensure(db)
      check(indexed.ok && indexed.refreshed === 1, 'SEED_INDEX_FAILED')
      const descriptors = db.prepare("SELECT count(*) AS count FROM resource_facets WHERE source = ? AND id = ? AND kind = '' AND json_extract(details,'$.resourceType') = ?")
        .get(recordType, recordId, recordType).count
      check(descriptors === 1, 'SEED_FIXED_TYPE_NOT_INDEXED')
      witness.version = db.pragma('user_version', { simple: true })
      const newTables = db.prepare("SELECT count(*) AS count FROM sqlite_schema WHERE name IN ('library_source_rules', 'library_policy')").get()
      check(witness.version === 8 && newTables.count === 0, 'SEED_LEGACY_SHAPE_INVALID')
    } finally { db.close() }
  } finally { sqlite.__resetTestDbPath() }
  witness.ok = true
  witness.checks = { legacyRows: 1, indexedDescriptors: 1, optionalPolicyTables: 0 }
  mark('LEGACY_FIXTURE_READY')
}

async function launch() {
  check(!process.env.ELECTRON_RUN_AS_NODE && ownedFile(target), 'LAUNCH_FIXTURE_REQUIRED')
  const electron = require('electron')
  const { app, BrowserWindow } = electron
  const guard = configureElectron(electron)
  const expectedPage = pathToFileURL(path.join(__dirname, 'dist', 'index.html')).href
  witness.pid = process.pid
  const owned = new Set([process.pid])
  const observeProcesses = () => {
    for (const processInfo of app.getAppMetrics()) owned.add(processInfo.pid)
    witness.processes = [...owned]
  }
  app.on('will-quit', () => { witness.willQuit = true; observeProcesses(); save() })
  app.on('quit', (_event, code) => { witness.quitCode = code; save() })
  const watchdog = setTimeout(() => {
    witness.ok = false
    mark('REVIEW_WATCHDOG')
    app.quit()
  }, 120_000)
  watchdog.unref()
  try {
    mark('BOOTSTRAP')
    require('./electron/bootstrap.js')
    const { getMainWindow } = require('./electron/window/main-window.js')
    const win = await waitUntil(() => {
      const window = getMainWindow()
      return window && !window.isDestroyed() && guard.showRequested.has(window) &&
        window.webContents.getURL().split('#')[0] === expectedPage && window
    }, 30_000, 'MAIN_WINDOW_TIMEOUT')
    win.once('closed', () => { witness.closed = true; save() })
    observeProcesses()
    check(BrowserWindow.getAllWindows().every(window => !window.isVisible()), 'VISIBLE_HOST_WINDOW')
    const contents = win.webContents
    const execute = (operation, ...args) => contents.executeJavaScript('(' + operation.toString() + ')(...' + JSON.stringify(args) + ')')
    const waitForScreen = (state, selector) => waitUntil(async () => {
      if (contents.isLoadingMainFrame() || contents.getURL().split('#')[0] !== expectedPage) return false
      try {
        return await execute(async (state, selector) => {
          if (!document.querySelector(selector)?.getClientRects().length) return false
          const status = await window.electronAPI?.libraryReviewStatus?.()
          return status?.ok === true && status.state === state
        }, state, selector)
      } catch { return false }
    }, 25_000, 'EXPECTED_SCREEN_TIMEOUT')
    const verifyRestricted = async () => {
      const result = await withinDeadline(execute(async () => {
        const ordinary = await window.electronAPI.facetsQueryResources({ limit: 1 })
        const lan = await window.electronAPI.getLanMobileStatus()
        return {
          ordinary: ordinary?.success === false && ordinary.error === 'UNAUTHORIZED',
          lan: lan?.ok === false && lan.error === 'UNAUTHORIZED',
          excludedShell: !document.querySelector('.grm-desktop-frame__main-surface'),
        }
      }), 8_000, 'RESTRICTED_IPC_TIMEOUT')
      check(result.ordinary && result.lan && result.excludedShell, 'ORDINARY_INTERFACE_NOT_GATED')
    }
    const click = label => withinDeadline(execute(label => {
      const button = [...document.querySelectorAll('button')].find(item => item.textContent.trim() === label)
      if (!button || button.disabled) return false
      setTimeout(() => button.click(), 50)
      return true
    }, label), 8_000, 'REVIEW_ACTION_TIMEOUT')

    if (phase === 'review') {
      mark('WAIT_PENDING')
      await waitForScreen('pending', '.library-review h1')
      const pendingText = await execute(() => document.querySelector('.library-review')?.textContent.includes('尚未隔离') ||
        document.querySelector('.library-review')?.textContent.includes('未隔离状态'))
      check(pendingText, 'PENDING_DISCLOSURE_MISSING')
      await verifyRestricted()
      assertDatabase('pending')
      check(await click('开始预检'), 'BEGIN_REVIEW_UNAVAILABLE')

      mark('WAIT_ACTIVE')
      await waitForScreen('active', '.library-review__list')
      await verifyRestricted()
      const reviewed = await withinDeadline(execute(async id => {
        const api = window.electronAPI
        const groups = await api.libraryReviewList({ group: 'type', page: 1 })
        if (!groups.ok || !groups.groups.some(group => group.label === 'website' && group.count === 1)) return false
        const page = await api.libraryReviewList({ group: 'type', label: 'website', page: 1 })
        if (!page.ok || page.total !== 1 || page.items[0]?.id !== id ||
            page.items[0].classification !== 'general' || page.items[0].confirmed) return false
        const confirmed = await api.libraryReviewConfirm({ items: [{ type: 'website', id }], acknowledged: true })
        return confirmed.ok === true
      }, recordId), 8_000, 'REVIEW_CONFIRMATION_TIMEOUT')
      check(reviewed, 'LEGACY_REVIEW_CONFIRMATION_FAILED')
      assertDatabase('active')
      check(await click('完成预检'), 'FINISH_REVIEW_UNAVAILABLE')
    }

    mark('WAIT_ORDINARY_SHELL')
    await waitForScreen('completed', '.grm-desktop-frame__main-surface')
    mark('WAIT_ORDINARY_READBACK')
    await waitUntil(async () => {
      witness.ordinary = await execute(async (id, type, sentinel) => {
        const result = await window.electronAPI.facetsQueryResources({ limit: 4, resourceTypes: [type] })
        const items = Array.isArray(result?.items) ? result.items : []
        return {
          success: result?.success === true,
          total: Number.isSafeInteger(result?.total) ? result.total : null,
          rows: items.length,
          identityMatched: items[0]?.resourceId === id && items[0]?.resourceType === type,
          contentMatched: items[0]?.description === sentinel,
          masked: items[0]?.masked === true,
          error: ['UNAUTHORIZED', 'INVALID_INPUT', 'SOURCE_UNAVAILABLE', 'FACETS_UNAVAILABLE', 'DISGUISE_ACTIVE'].includes(result?.error)
            ? result.error : null,
        }
      }, recordId, recordType, canary)
      const { success, total, rows, identityMatched, contentMatched } = witness.ordinary
      return success && total === 1 && rows === 1 && identityMatched && contentMatched
    }, 15_000, 'ORDINARY_READBACK_MISMATCH')
    assertDatabase('completed')
    check(BrowserWindow.getAllWindows().every(window => !window.isVisible()), 'VISIBLE_HOST_WINDOW')
    observeProcesses()
    witness.ok = true
    witness.checks = phase === 'review'
      ? { pendingGated: true, activeGated: true, confirmed: 1, ordinaryRows: 1, externalRequestsBlocked: guard.blockedRequests() }
      : { persistedCompletion: true, ordinaryRows: 1, externalRequestsBlocked: guard.blockedRequests() }
    mark('ORDINARY_LIBRARY_VERIFIED')
  } finally {
    clearTimeout(watchdog)
    app.quit()
  }
}

async function main() {
  checkOwned()
  check(same(process.cwd(), __dirname), 'OWNED_WORKING_DIRECTORY')
  const manifest = JSON.parse(fs.readFileSync(path.join(process.env.MYHUB_STARTUP_ROOT, 'manifest.json'), 'utf8'))
  check(manifest.purpose === 's01-legacy-review' && ['seed', 'review', 'restart'].includes(phase), 'S01_PROBE_OWNERSHIP')
  witness.phase = phase
  denyHostIo()
  try {
    if (phase === 'seed') await seed()
    else await launch()
  } catch {
    witness.ok = false
    save()
    process.exitCode = 1
    if (phase !== 'seed') require('electron').app.quit()
  }
}

main().catch(() => { process.exitCode = 1 })
