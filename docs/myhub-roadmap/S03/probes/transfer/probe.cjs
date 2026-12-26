'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { base } = require('./run.cjs')

function probeSource() {
  const baseline = fs.readFileSync(path.join(base, 'probe.cjs'), 'utf8').replace(/\r\n/g, '\n')
  const boundary = baseline.indexOf('function assets(source) {')
  if (boundary < 0 || baseline.indexOf('function protectIO(source, browser)') < 0 ||
      !baseline.includes('show: false, skipTaskbar: true, paintWhenInitiallyHidden: true')) throw new Error()
  const isolation = baseline.slice(0, boundary)
    .replace("const { stagingRoot } = require('./run.cjs')", "const { physicalStage } = require('./run.cjs')")
    .replace('show: false, skipTaskbar: true', 'show: false, focusable: false, skipTaskbar: true')
  return isolation + '\n(' + exercise.toString() + ')()\n'
}

function exercise() {
  const marker = 'PRIVATE_CANARY_7429'
  const header = Buffer.from('SQLite format 3\0')

  function ownedFile(filename) {
    const stat = fs.lstatSync(filename)
    verify(stat.isFile() && stat.nlink === 1 && same(fs.realpathSync.native(filename), filename))
    return stat
  }

  function assertNoMarker(filename) {
    if (!fs.existsSync(filename)) return
    verify(ownedFile(filename).size <= 8 * 1024 * 1024)
    const bytes = fs.readFileSync(filename)
    verify(!bytes.includes(Buffer.from(marker)) && !bytes.includes(Buffer.from(marker, 'utf16le')))
  }

  function assertLocked(store) {
    try {
      store.withDatabase(() => false)
    } catch (error) {
      verify(error.code === 'PRIVATE_LOCKED')
      return
    }
    verify(false)
  }

  async function inspectWizard(win) {
    verify(!win.isVisible() && !win.isFocused() && win.webContents.isAudioMuted())
    const observations = windowObservations.get(win)
    verify(observations.loaded && !observations.mainLoadFailed && !observations.preloadFailed && !observations.rendererGone)
    const preferences = win.webContents.getLastWebPreferences()
    verify(preferences.sandbox === true && preferences.contextIsolation === true && preferences.nodeIntegration === false)
    verify(win.webContents.session !== session.defaultSession && !win.webContents.session.isPersistent())
    verify(await evaluate(win, async () => {
      const bridge = window.privateTransfer
      const info = await bridge?.status()
      return info?.ok === true && !info.recoveryAvailable &&
        info.directions.join(',') === 'to-private,to-ordinary' &&
        Object.keys(bridge).sort().join(',') === 'cancel,close,commit,preview,recover,status' &&
        typeof window.electronAPI === 'undefined' && typeof window.privateLibrary === 'undefined' &&
        typeof window.require === 'undefined' && typeof window.process === 'undefined'
    }))
  }

  async function select(win, field, value) {
    verify(await evaluate(win, (field, value) => {
      const control = document.querySelector('#selection').elements[field]
      const option = [...control.options].find(item => item.value === value)
      if (control.disabled || !option || option.disabled || option.hidden) return false
      control.value = value
      control.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    }, field, value))
    await until(() => evaluate(win, () => !document.querySelector('#settings').disabled))
  }

  async function preview(win, direction, target, accepted) {
    for (const [field, value] of Object.entries({
      direction, classification: 'general', target, visibility: target
    })) {
      await select(win, field, value)
    }
    verify(await click(win, '#selection button[type="submit"]'))
    await until(() => evaluate(win, accepted => {
      const preflight = document.querySelector('#preflight')
      const confirmation = document.querySelector('#confirmation')
      const alert = document.querySelector('#error').textContent
      if (!accepted) return preflight.hidden && confirmation.hidden && alert.length > 0
      const counts = [...preflight.querySelectorAll('#affected dd')]
      return !preflight.hidden && !confirmation.hidden && !alert && counts.length >= 13 &&
        counts.every(item => /^\d+$/.test(item.textContent)) &&
        preflight.querySelector('.risks').textContent.includes('历史快照') &&
        preflight.querySelector('.risks').textContent.includes('原文件')
    }, accepted))
  }

  function watchCommit() {
    let outcome
    const ipc = electron.ipcMain
    const originalHandle = ipc.handle
    ipc.handle = function (channel, handler) {
      if (channel !== 'private-transfer:request') return originalHandle.call(this, channel, handler)
      return originalHandle.call(this, channel, function (event, action, ...args) {
        const result = handler.call(this, event, action, ...args)
        if (action === 'commit') outcome = result?.ok === true && result.completed === true ? 'OK' : result?.code
        return result
      })
    }
    return {
      current: () => outcome,
      reset() { outcome = undefined },
      restore() { ipc.handle = originalHandle }
    }
  }

  function commitProblem(code, ordinary) {
    switch (code) {
      case 'TRANSFER_STALE': return 'IPC_STALE'
      case 'TRANSFER_CHANGED': return 'IPC_CHANGED'
      case 'TRANSFER_CONFLICT': return 'IPC_CONFLICT'
      case 'TRANSFER_CONFIRMATION_REQUIRED': return 'IPC_CONFIRMATION_REQUIRED'
      case 'TRANSFER_MAINTENANCE_REQUIRED': return 'IPC_MAINTENANCE_REQUIRED'
      case 'TRANSFER_RECOVERY_REQUIRED': return 'IPC_RECOVERY_REQUIRED'
      case 'TRANSFER_STORAGE_ERROR':
        try {
          const table = ordinary.prepare(
            "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ordinary_transfer_lock'"
          ).get()
          return table && ordinary.prepare('SELECT 1 FROM ordinary_transfer_lock').get()
            ? 'IPC_STORAGE_AFTER_LOCK' : 'IPC_STORAGE_BEFORE_LOCK'
        } catch {
          return 'IPC_STORAGE_UNKNOWN'
        }
      default: return 'IPC_REJECTED'
    }
  }

  async function commit(win, observation, ordinary) {
    const name = stage
    observation.reset()
    stage = name + '_DOM_CHECKBOX'
    for (const field of ['historicalBackupsAcknowledged', 'originalFileAcknowledged']) {
      verify(await click(win, '#confirmation input[name="' + field + '"]'))
    }
    verify(await evaluate(win, () => {
      const form = document.querySelector('#confirmation')
      return !form.hidden && form.elements.historicalBackupsAcknowledged.checked &&
        form.elements.originalFileAcknowledged.checked && form.checkValidity()
    }))
    stage = name + '_DOM_SUBMIT'
    verify(await click(win, '#confirmation button[type="submit"]'))
    stage = name + '_NO_IPC'
    await until(() => observation.current() !== undefined)
    const outcome = observation.current()
    if (outcome !== 'OK') {
      stage = name + '_' + commitProblem(outcome, ordinary)
      verify(false)
    }
    stage = name + '_UI_RESULT'
    await until(() => evaluate(win, () =>
      document.querySelector('#status').textContent === '迁移已完成。' &&
      !document.querySelector('#settings').disabled && document.querySelector('#confirmation').hidden &&
      !document.querySelector('#error').textContent
    ))
    stage = name
  }

  async function run(source, ordinaryRoot, privateRoot, originals) {
    let ordinary
    let store
    let wizard
    let active = false
    let commitObservation
    let issued = false
    const file = path.join(ordinaryRoot, 'database.db')
    const media = path.join(originals, marker + '.mp4')
    const id = require('node:crypto').randomUUID()
    const requireStage = Module.createRequire(path.join(source, 'package.json'))
    const entry = pathToFileURL(path.join(source, 'public/html/private-transfer.html')).href
    const assertArtifactRoots = () => {
      verify([ordinaryRoot, privateRoot, originals].every(canonical))
      ownedFile(file)
      ownedFile(media)
    }
    let Plain
    let assertOrdinaryTransferClear
    let queryResources
    let ordinaryLibraryId
    let privateLibraryId

    try {
      await step('EMPTY_FIXTURE', () => {
        verify([ordinaryRoot, privateRoot, originals].every(dir => fs.readdirSync(dir).length === 0))
        verify(BrowserWindow.getAllWindows().length === 0)
      })
      await step('ORDINARY_V8', () => {
        Plain = requireStage('better-sqlite3/win32-x64')
        const { MIGRATIONS } = requireStage('./electron/database/migrations/index.js')
        const { ensureLibraryPolicySchema, setSourceRule } =
          requireStage('./electron/database/library-policy-repository.js')
        assertOrdinaryTransferClear = requireStage('./electron/private/library-transfer.js').assertOrdinaryTransferClear
        const index = requireStage('./electron/database/facet-index-repository.js')
        queryResources = index.queryResources

        fs.writeFileSync(media, marker, { flag: 'wx' })
        ordinary = new Plain(file)
        ordinary.pragma('foreign_keys = ON')
        verify(ordinary.pragma('journal_mode = WAL', { simple: true }) === 'wal')
        for (const migration of MIGRATIONS) {
          ordinary.transaction(() => {
            migration.up(ordinary)
            migration.validate?.(ordinary)
            ordinary.pragma('user_version = ' + migration.version)
          }).immediate()
        }
        verify(ordinary.pragma('user_version', { simple: true }) === 8)
        ordinaryLibraryId = ensureLibraryPolicySchema(ordinary).libraryId
        setSourceRule(ordinary, originals, 'general')
        ordinary.prepare('INSERT INTO video VALUES (?, ?, ?, ?)').run(id,
          JSON.stringify({ id, resourceType: 'movie', filePath: media, name: marker }),
          '2026-12-25', '1')
        index.rebuild(ordinary)
        assertOrdinaryTransferClear(ordinary)
        assertArtifactRoots()
        verify(fs.readFileSync(file).subarray(0, header.length).equals(header))

      })
      await step('SYSTEM_STORAGE', () => verify(safeStorage.isEncryptionAvailable()))
      await step('PRIVATE_DRIVER', () => {
        const { createPrivateStore } = requireStage('./electron/private/library-store.js')
        store = createPrivateStore({ root: privateRoot, safeStorage })
        verify(store.status().available && !store.status().configured)
      })
      await step('PRIVATE_UNLOCK', async () => {
        const password = randomBytes(24).toString('hex')
        await store.enable({ adultConfirmed: true, password })
        const credentials = await store.unlock({ password })
        privateLibraryId = credentials.libraryId
        const actual = store.withDatabase(db =>
          db.prepare('SELECT library_id FROM private_library WHERE singleton=1').get()?.library_id)
        verify(actual === privateLibraryId && ordinaryLibraryId !== privateLibraryId)
      })
      await step('MAINTENANCE_LEASE', () => {
        const { createTransferWizard } = requireStage('./electron/private/transfer-wizard.js')
        const lease = {
          ordinary, store,
          context: {
            maintenance: 'exclusive-offline', ordinaryReadersPaused: true,
            ordinaryIndexesPaused: true, ordinaryBackupsPaused: true,
            privateReadersPaused: true, ordinaryArtifactsAccountedFor: true,
            ordinaryLibraryId, privateLibraryId, generation: 1,
            assertCurrent() { verify(active && ordinary.open && app.hasSingleInstanceLock()) }
          },
          sources: {
            'to-private': { type: 'video', id },
            'to-ordinary': { type: 'video', id, targetPath: media }
          },
          revoke() {
            active = false
            if (ordinary.open) ordinary.close()
          }
        }
        wizard = createTransferWizard({
          electron: require('electron'),
          authorizedMaintenance() {
            if (issued || !app.hasSingleInstanceLock() || BrowserWindow.getAllWindows().length !== 0) return null
            assertArtifactRoots()
            issued = true
            active = true
            return lease
          }
        })
      })

      const state = (ordinaryCount, privateCount) => {
        assertOrdinaryTransferClear(ordinary)
        const row = ordinary.prepare('SELECT * FROM video').all()
        verify(row.length === ordinaryCount)
        if (ordinaryCount) {
          const data = JSON.parse(row[0].jsonData)
          verify(row[0].id === id && data.name === marker && data.filePath === media)
        }
        const result = queryResources(ordinary, { keyword: marker }, { disguise: false })
        verify(result.ok === true && result.items.length === ordinaryCount && result.total === ordinaryCount)
        store.withDatabase(db => {
          const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='private_resources'").get()
          const privateRows = exists ? db.prepare('SELECT * FROM private_resources').all() : []
          verify(privateRows.length === privateCount)
          if (privateCount) {
            const row = privateRows[0]
            verify(row.id === id && row.source_path === media && row.display_name === marker &&
              row.resource_type === 'video' && row.storage_mode === 'reference' && row.object_id === null)
          }
        })
        verify(fs.readdirSync(originals).length === 1 && fs.readFileSync(media, 'utf8') === marker)
      }

      await step('ENTRY_CLOSED_WITHOUT_LEASE', () => {
        const { createTransferWizard } = requireStage('./electron/private/transfer-wizard.js')
        const denied = createTransferWizard({ electron: require('electron') })
        try {
          verify(!denied.open() && BrowserWindow.getAllWindows().length === 0)
        } finally {
          denied.dispose()
        }
        state(1, 0)
      })

      let win
      await step('WIZARD_OPEN', async () => {
        commitObservation = watchCommit()
        try {
          verify(wizard.open() && !wizard.open())
        } finally {
          commitObservation.restore()
        }
        win = await until(async () => {
          const [candidate, ...others] = BrowserWindow.getAllWindows()
          if (!candidate || others.length || candidate.webContents.getURL() !== entry) return
          return await visible(candidate, 'setup') && candidate
        })
        await inspectWizard(win)
      })
      await step('TO_PRIVATE_PREFLIGHT', async () => {
        await preview(win, 'to-private', 'private', true)
        state(1, 0)
      })
      await step('TO_PRIVATE_COMMIT', () => commit(win, commitObservation, ordinary))
      await step('TO_PRIVATE_PROJECTION', () => state(0, 1))
      await step('ORDINARY_PROJECTION_CLEAR', () => {
        for (const suffix of ['', '-wal', '-shm', '-journal']) assertNoMarker(file + suffix)
      })
      await step('TO_PRIVATE_REPEAT', async () => {
        await preview(win, 'to-private', 'private', false)
        state(0, 1)
      })
      await step('TO_ORDINARY_PREFLIGHT', async () => {
        await preview(win, 'to-ordinary', 'ordinary', true)
        state(0, 1)
      })
      await step('TO_ORDINARY_COMMIT', () => commit(win, commitObservation, ordinary))
      await step('TO_ORDINARY_PROJECTION', () => state(1, 0))
      await step('TO_ORDINARY_REPEAT', async () => {
        await preview(win, 'to-ordinary', 'ordinary', false)
        state(1, 0)
      })
      await step('SCREEN_LOCK', async () => {
        const contents = win.webContents
        electron.powerMonitor.emit('lock-screen')
        await until(() => win.isDestroyed() && contents.isDestroyed())
        verify(!active && !ordinary.open && !wizard.open() && BrowserWindow.getAllWindows().length === 0)
        assertLocked(store)
      })
      await step('DURABLE_ROUND_TRIP', () => {
        const vault = path.join(privateRoot, 'vault')
        const cipher = path.join(vault, 'private.db')
        verify(canonical(vault) && ownedFile(cipher).size > header.length)
        verify(!fs.readFileSync(cipher).subarray(0, header.length).equals(header))
        for (const suffix of ['', '-wal', '-shm', '-journal']) assertNoMarker(cipher + suffix)
        const mediaRoot = path.join(vault, 'media')
        verify(!fs.existsSync(mediaRoot) || (canonical(mediaRoot) && fs.readdirSync(mediaRoot).length === 0))
        ordinary = new Plain(file, { fileMustExist: true, readonly: true })
        assertOrdinaryTransferClear(ordinary)
        const rows = ordinary.prepare('SELECT id, jsonData FROM video').all()
        verify(ordinary.pragma('user_version', { simple: true }) === 8 &&
          rows.length === 1 && rows[0].id === id && JSON.parse(rows[0].jsonData).filePath === media &&
          ownedFile(media).size === Buffer.byteLength(marker) && fs.readFileSync(media, 'utf8') === marker)
      })
    } finally {
      wizard?.dispose()
      store?.close()
      if (ordinary?.open) ordinary.close()
      active = false
    }
  }

  async function main() {
    verify(process.platform === 'win32' && process.arch === 'x64' &&
      process.versions.electron === '45.3.3' && !app.isPackaged && phase === 'TRANSFER')
    verify(root && same(path.dirname(root), temp) && /^myhub-s03-transfer-[a-f0-9]{32}$/.test(path.basename(root)) &&
      canonical(root) && same(fs.realpathSync.native(process.cwd()), root))
    const source = physicalStage(process.env.S02_PROBE_SOURCE, temp)
    const [ordinary, browser, privateRoot, profile, originals] =
      ['ordinary', 'browser', 'private', 'profile', 'originals'].map(name => path.join(root, name))
    verify([ordinary, browser, privateRoot, profile, originals].every(canonical) &&
      same(process.env.GRM_TEMP_DATA_ROOT, ordinary) && process.env.GRM_SMOKE_TEST === '1' &&
      ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME'].every(name => same(process.env[name], profile)))
    const witnessFile = path.join(root, '.myhub-s02-witness')
    const witness = process.env.S03_TRANSFER_WITNESS
    verify(/^[a-f0-9]{64}$/.test(witness) && ownedFile(witnessFile).size === 64 &&
      fs.readFileSync(witnessFile, 'utf8') === witness)
    verify(fs.readdirSync(root).sort().join(',') === '.myhub-s02-witness,browser,ordinary,originals,private,profile')
    const reportPath = path.join(root, 'TRANSFER.jsonl')
    fs.writeFileSync(reportPath, '', { flag: 'wx' })
    report = reportPath
    app.on('window-all-closed', () => {})
    await step('ISOLATION', () => {
      try {
        protectIO(source, browser)
      } finally {
        stage = 'ISOLATION'
      }
    })
    await step('EXCLUSIVE_PROCESS', async () => {
      verify(app.requestSingleInstanceLock())
      await app.whenReady()
      verify(app.hasSingleInstanceLock() && same(app.getPath('userData'), browser) &&
        same(app.getPath('sessionData'), browser) && BrowserWindow.getAllWindows().length === 0)
    })
    await run(source, ordinary, privateRoot, originals)
    await step('TRANSFER_DONE', () => verify(BrowserWindow.getAllWindows().length === 0))
  }

  const watchdog = setTimeout(() => {
    stage = 'PROBE_DEADLINE'
    if (report) record(false)
    app.exit(1)
  }, 55_000)
  watchdog.unref()

  main().then(() => {
    clearTimeout(watchdog)
    app.exit(0)
  }, () => {
    clearTimeout(watchdog)
    if (report) record(false)
    app.exit(1)
  })
}

module.exports = { probeSource }
if (process.versions.electron && process.env.S02_PROBE_PHASE === 'TRANSFER') {
  try {
    module._compile(probeSource(), __filename)
  } catch {
    require('electron').app.exit(1)
  }
}
