'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { performance } = require('node:perf_hooks')
const { extend } = require('../../../S03/probes/import/run.cjs')

const ROWS = 100_000
const PAGE_SIZE = 24
const TYPES = [
  ['audio', 'audio'], ['audio', 'audioFolder'], ['games', 'games'], ['manga', 'manga'], ['novel', 'novel'],
  ['other', 'other'], ['singleImage', 'singleImage'], ['software', 'software'],
  ['video', 'video'], ['videoFolder', 'videoFolder'], ['website', 'website'],
]
const TABLES = [...new Set(TYPES.map(([table]) => table))].sort()
const LABELS = ['Historical', 'Science Fiction', '旅行', 'Reference', 'Illustrated', 'Collection', '現代', 'Archive']
const COMPOUND = { keyword: '042 contributor', includeTag: 'Historical', excludeTag: 'Archive' }
const TYPE_KEYWORD = { type: 'novel', keyword: '99' }
const TYPE_TAGS = { ...TYPE_KEYWORD, includeTag: 'Historical', excludeTag: 'Archive' }
const COLD_FILTER = { type: 'video', keyword: '771' }
const nameFor = index => 'PRIVATE_CANARY_7429 UI catalog ' + String(index).padStart(6, '0')
const idFor = index => 'ui-synthetic-' + String(index).padStart(6, '0')
const same = (left, right) => typeof left === 'string' && left.toLowerCase() === right.toLowerCase()

function ordinaryDatabasePath(ordinary) {
  return path.join(ordinary, 'SaveData', 'database.db')
}

function assertOwnedPath(filename, kind, allowMissing = false) {
  const info = fs.lstatSync(filename, { throwIfNoEntry: false })
  if (!info && allowMissing) return
  if (!info || info.isSymbolicLink() || !same(fs.realpathSync.native(filename), filename) ||
      (kind === 'file' ? !info.isFile() || info.nlink !== 1 : !info.isDirectory())) throw new Error()
}

function checkDatabasePath(ordinary, resolved, allowMissing = false) {
  const database = ordinaryDatabasePath(ordinary)
  if (!path.isAbsolute(ordinary) || !same(resolved, database)) throw new Error()
  const root = path.parse(ordinary).root
  let directory = root
  assertOwnedPath(root, 'directory')
  for (const component of ordinary.slice(root.length).split(path.sep).filter(Boolean)) {
    directory = path.join(directory, component)
    assertOwnedPath(directory, 'directory')
  }
  assertOwnedPath(path.dirname(database), 'directory', allowMissing)
  assertOwnedPath(database, 'file', allowMissing)
  for (const suffix of ['-wal', '-shm', '-journal']) assertOwnedPath(database + suffix, 'file', true)
  return database
}

function classifyDatabase(ordinary, filename, options, startup) {
  if (filename === ':memory:') return 'MEMORY'
  if (same(filename, ordinaryDatabasePath(ordinary))) return 'ORDINARY'
  if (typeof filename !== 'string' || !path.isAbsolute(filename)) return 'INPUT_DENIED'
  const backupDir = path.join(ordinary, 'SaveData', 'Backups')
  if (startup && options?.readonly === true && same(path.dirname(filename), backupDir) &&
      /^backup-v0-to-v8-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.db$/.test(path.basename(filename))) {
    return 'BOOT_BACKUP'
  }
  const relative = path.relative(ordinary, filename)
  if (relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
    return 'OWNED_OTHER_DENIED'
  }
  return 'OUTSIDE_DENIED'
}

function restrictSqlite(ordinary, Module, diagnostic) {
  const load = Module._load
  const guards = new WeakMap()
  const observed = new Set()
  let startup = true
  let bootBackup
  Module._load = function (name, parent, isMain) {
    const loaded = load.call(this, name, parent, isMain)
    if (name !== 'better-sqlite3') return loaded
    if (guards.has(loaded)) return guards.get(loaded)
    function check(filename, options) {
      const kind = classifyDatabase(ordinary, filename, options, startup)
      const stage = 'HOST_DATABASE_' + kind
      try {
        if (kind === 'ORDINARY') {
          checkDatabasePath(ordinary, filename, true)
        } else if (kind === 'BOOT_BACKUP') {
          checkDatabasePath(ordinary, ordinaryDatabasePath(ordinary))
          assertOwnedPath(path.dirname(filename), 'directory')
          assertOwnedPath(filename, 'file')
          for (const suffix of ['-wal', '-shm', '-journal']) assertOwnedPath(filename + suffix, 'file', true)
          if (bootBackup && !same(filename, bootBackup)) throw new Error()
          bootBackup = filename
        } else if (kind !== 'MEMORY') {
          throw new Error()
        }
        if (!observed.has(kind)) {
          observed.add(kind)
          diagnostic(stage, true)
        }
      } catch (error) {
        diagnostic(stage, false)
        throw error
      }
    }
    const guarded = new Proxy(loaded, {
      construct(target, args, constructor) {
        check(...args)
        return Reflect.construct(target, args, constructor)
      },
      apply(target, receiver, args) {
        check(...args)
        return Reflect.apply(target, receiver, args)
      },
    })
    guards.set(loaded, guarded)
    return guarded
  }
  return () => { startup = false }
}
function fixture(index) {
  const [table, type] = TYPES[index % TYPES.length]
  const bad = index % 157 === 0
  const restricted = index % 109 === 0
  const payload = {
    name: nameFor(index),
    resourceType: index % 3 === 0 ? { value: type } : type,
    tags: Array.from({ length: 5 + index % 3 }, (_, offset) => LABELS[(offset + index) % LABELS.length]),
    authors: index % 3 === 0 ? { value: ['Author ' + index % 97, 'Contributor'] } : ['Author ' + index % 97],
    series: 'Series ' + index % 47,
    sourceName: 'Synthetic UI collection',
    summary: 'Synthetic ordinary catalog metadata. '.repeat(4),
    isFavorite: { value: Number(index % 7 === 0) },
    readProgress: index % 101,
  }
  if (restricted) payload.policy = { value: { contentRating: { value: 'unknown' } } }
  return { table, type, id: idFor(index), payload: bad ? '{' : JSON.stringify(payload) }
}

function expectedPage(rows, page, filter) {
  const indicesByTable = new Map(TABLES.map(table => [table, []]))
  for (let index = 0; index < rows; index++) {
    const [table, type] = TYPES[index % TYPES.length]
    if (index % 157 === 0 || index % 109 === 0) continue
    if (filter === 'compound') {
      const hasLabel = position => (position - index % 8 + 8) % 8 < 5 + index % 3
      if (!String(index).padStart(6, '0').includes('042') || index % 3 !== 0 ||
          !hasLabel(0) || hasLabel(7)) continue
    } else if (filter && typeof filter === 'object') {
      const hasLabel = label => (LABELS.indexOf(label) - index % LABELS.length + LABELS.length) % LABELS.length < 5 + index % 3
      if (type !== filter.type || !String(index).padStart(6, '0').includes(filter.keyword) ||
          (filter.includeTag && !hasLabel(filter.includeTag)) || (filter.excludeTag && hasLabel(filter.excludeTag))) continue
    } else if (filter && type !== filter) {
      continue
    }
    indicesByTable.get(table).push(index)
  }
  const indices = [...indicesByTable.values()].flat()
  const found = indices.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  return {
    page, pageCount: Math.ceil(indices.length / PAGE_SIZE), total: indices.length, pageSize: PAGE_SIZE,
    names: found.map(nameFor), ids: found.map(idFor),
  }
}

function seed(source, ordinary, verify) {
  const sqlite = require(path.join(source, 'electron', 'database', 'sqlite.js'))
  const file = checkDatabasePath(ordinary, sqlite.getExistingDatabasePathForSnapshot())
  const Database = require('node:module').createRequire(path.join(source, 'package.json'))('better-sqlite3')
  const db = new Database(file, { fileMustExist: true, timeout: 200 })
  try {
    verify(db.pragma('user_version', { simple: true }) === 8)
    db.transaction(() => {
      const statements = new Map()
      for (const table of TABLES) {
        verify(!db.prepare('SELECT 1 FROM main."' + table + '" LIMIT 1').get())
        statements.set(table, db.prepare('INSERT INTO main."' + table + '" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)'))
      }
      for (let index = 0; index < ROWS; index++) {
        const row = fixture(index)
        statements.get(row.table).run(row.id, row.payload, '2026-04-17T08:00:00Z', 'legacy')
      }
      const inserted = TABLES.reduce((count, table) =>
        count + db.prepare('SELECT count(*) AS size FROM main."' + table + '"').get().size, 0)
      verify(inserted === ROWS)
    }).immediate()
  } finally {
    db.close()
  }
}

function categoryState(action) {
  const visible = element => Boolean(element?.getClientRects().length)
  const shell = document.querySelector('.grm-desktop-frame__main-surface')
  const novel = [...(shell?.querySelectorAll('.generic-resource-view') ?? [])].find(view =>
    visible(view) && view.querySelector('.app-page-header__title-text')?.textContent.trim() === '小说')
  const empty = Boolean(novel && visible(novel.querySelector('.content-wrapper .fun-empty-state')))
  const open = novel?.querySelector('button[data-testid="catalog-open"]')
  const button = visible(open) && !open.disabled && open.textContent.trim() === '整理'
  const workspace = visible(document.querySelector('[data-testid="catalog-workspace"]'))
  const versionBody = [...document.querySelectorAll('.version-modal-body')].find(visible)
  const state = { shell: visible(shell), novel: Boolean(novel), empty, button, workspace, version: Boolean(versionBody), activation: '' }
  if (!state.shell || !action) return state

  const confirmVersion = versionBody?.closest('.fun-modal__content')?.querySelector('button.btn-confirm')
  if (visible(confirmVersion)) confirmVersion.click()
  if (state.novel || state.workspace) return state

  const control = document.querySelector('#app-resource-category-panel button[data-view-id="novels"]')
  const toggle = document.querySelector('button.grm-desktop-navigation__resource-toggle[aria-expanded="false"]')
  if (action === 'navigation' && visible(control) && !control.disabled) {
    control.click()
    state.activation = 'HOST_CATEGORY_NAVIGATION'
  } else if (action === 'navigation' && visible(toggle) && !toggle.disabled) {
    toggle.click()
    state.activation = 'HOST_CATEGORY_EXPANDED'
  } else {
    const route = location.hash.slice(1).split('?')[0]
    if (route !== '/novels') {
      location.hash = '/novels'
      state.activation = 'HOST_CATEGORY_ROUTE_REQUESTED'
    }
  }
  return state
}

function categoryReady(state) {
  return state?.shell && state.novel && state.empty && state.button && !state.workspace && !state.version
}

function waitForCatalog(action, expected, filters, opening) {
  return new Promise(resolve => {
    let timer
    let settle
    let openingStart
    let openingItemsAt
    let openingPartial = 0
    let submission
    let start
    let firstItemsMs
    let partial = 0
    let fresh = false
    const observer = new MutationObserver(check)
    function finish(result) {
      observer.disconnect()
      clearTimeout(timer)
      clearTimeout(settle)
      resolve(result)
    }
    function readNames(list) {
      return [...(list?.querySelectorAll('li') ?? [])].map(item => {
        const name = item.querySelector('.catalog-item-name > strong')
        return name?.getClientRects().length ? name.textContent.trim() : null
      })
    }
    const panelSelector = '[data-testid="catalog-workspace"]'
    const listSelector = '[data-testid="catalog-results"]'
    const pageSelector = '.catalog-pagination [aria-current="page"]'
    const rangeSelector = '.catalog-pagination .fun-pagination__info-range'
    const precedingPanel = document.querySelector(panelSelector)
    const previous = readNames(precedingPanel?.querySelector(listSelector))
    const previousPage = precedingPanel?.querySelector(pageSelector)?.textContent.trim()
    const previousRange = precedingPanel?.querySelector(rangeSelector)?.textContent.trim()
    const first = (expected.page - 1) * expected.pageSize + 1
    const last = Math.min(expected.page * expected.pageSize, expected.total)
    const expectedPage = '第 ' + expected.page + ' 页，共 ' + expected.pageCount + ' 页'
    const expectedRange = '显示第 ' + first + ' - ' + last + ' 个，共 ' + expected.total + ' 个资源'
    const sameNames = (names, target) => names.length === target.length &&
      names.every((name, index) => name === target[index])
    function check(finalSample = false) {
      if (start === undefined && openingStart === undefined) return
      const panel = document.querySelector(panelSelector)
      const list = panel?.querySelector(listSelector)
      const page = panel?.querySelector(pageSelector)?.textContent.trim()
      const range = panel?.querySelector(rangeSelector)?.textContent.trim()
      const statuses = [...(panel?.querySelectorAll('[role="status"]') ?? [])].map(node => node.textContent.trim())
      if (panel?.querySelector('.catalog-message[role="alert"]') || statuses.includes('暂时无法读取结果。')) {
        return finish({ failure: 'QUERY_FAILED' })
      }
      const counting = statuses.includes('正在统计…')
      const busy = list?.getAttribute('aria-busy')
      const names = readNames(list)
      if (counting && (panel.querySelector('.catalog-pagination') || panel.querySelector('section[aria-label="统计"]'))) {
        return finish({ failure: 'EARLY_TOTAL' })
      }
      if (opening && start === undefined) {
        if (!names.length) return
        if (!sameNames(names, opening.names)) return finish({ failure: 'OPEN_ORDER' })
        openingItemsAt ??= performance.now()
        if (counting) openingPartial = 1
        const form = panel.querySelector('[data-testid="catalog-filters"]')
        const button = form?.querySelector('button[type="submit"]')
        if (!button || button.matches(':disabled') || !button.getClientRects().length) return
        try {
          configureForm(form, filters)
          start = performance.now()
          submission = { earlySubmit: Number(counting), openPartial: openingPartial,
            openFirstItemsMs: openingItemsAt - openingStart, openToSubmitMs: start - openingStart,
            submitWaitMs: start - openingItemsAt }
          button.click()
        } catch {
          finish({ failure: 'FILTER_CONTROLS' })
        }
        return
      }
      if (opening && (settle !== undefined || names.length) && !sameNames(names, expected.names)) {
        return finish({ failure: 'STALE_OPEN_ITEMS' })
      }
      if (settle !== undefined && (counting || busy !== 'false' || page !== expectedPage || range !== expectedRange)) {
        return finish({ failure: 'STALE_OPEN_STATE' })
      }
      if (!fresh && !counting) {
        // Vue can clear pagination and the old list on successive updates.
        if (!names.length) return
        const retained = action !== 'open' && names.length === previous.length &&
          names.every((name, index) => name === previous[index])
        if (retained && (busy === 'true' || (page === previousPage && range === previousRange))) return
      }
      fresh = true
      if (names.length !== expected.names.length || !names.every((name, index) => name === expected.names[index])) {
        return finish({ failure: 'ITEM_ORDER' })
      }
      const observedAt = performance.now() - start
      firstItemsMs ??= observedAt
      const boxes = [...list.querySelectorAll('li input[type="checkbox"][data-testid="catalog-select-item"]')]
      const checks = disabled => boxes.length === names.length &&
        boxes.every(box => box.matches(':disabled') === disabled)
      if (counting) {
        if (busy !== 'false') return finish({ failure: 'PARTIAL_BUSY' })
        if (!checks(true)) return finish({ failure: 'PARTIAL_SELECTION' })
        partial = 1
        return
      }
      if (page !== expectedPage || range !== expectedRange) return finish({ failure: 'FINAL_PAGE' })
      if (busy === 'true') return
      if (busy !== 'false') return finish({ failure: 'FINAL_BUSY' })
      if (!checks(false)) return finish({ failure: 'FINAL_SELECTION' })
      if (opening) {
        const submit = panel.querySelector('[data-testid="catalog-filters"]')?.querySelector('button[type="submit"]')
        if (!submit || submit.matches(':disabled')) {
          if (settle !== undefined) finish({ failure: 'STALE_OPEN_BUSY' })
          return
        }
        if (finalSample === true) {
          finish({ ...submission, firstItemsMs, partial, items: names.length })
        } else if (settle === undefined) {
          submission.ms = observedAt
          settle = setTimeout(() => check(true), 400)
        }
        return
      }
      finish({ ms: observedAt, firstItemsMs, partial, items: names.length })
    }
    function setField(input, value) {
      input.closest('details')?.setAttribute('open', '')
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    function configureForm(form, values) {
      const select = form?.querySelector('select[multiple]')
      if (!select || (values.type && ![...select.options].some(option => option.value === values.type))) throw new Error()
      select.closest('details').open = true
      for (const entry of select.options) entry.selected = entry.value === values.type
      select.dispatchEvent(new Event('change', { bubbles: true }))
      if (values.keyword === undefined) return
      const keyword = form.querySelector('[data-testid="catalog-keyword"]')
      const tagFields = [...form.querySelectorAll('label')].filter(label => label.querySelector('input[type="text"]'))
      const include = tagFields.find(label => label.textContent.trim() === '包含标签')?.querySelector('input')
      const exclude = tagFields.find(label => label.textContent.trim() === '排除标签')?.querySelector('input')
      if (!keyword || !include || !exclude) throw new Error()
      setField(keyword, values.keyword)
      setField(include, values.includeTag ?? '')
      setField(exclude, values.excludeTag ?? '')
    }
    timer = setTimeout(() => finish({ failure: 'DOM_DEADLINE' }), 30_000)
    try {
      let button
      if (action === 'open') button = document.querySelector('[data-testid="catalog-open"]')
      if (action === 'next') button = document.querySelector(panelSelector + ' .fun-pagination__button--next')
      if (action === 'type' || action === 'compound' || action === 'filter') {
        const form = document.querySelector(panelSelector + ' [data-testid="catalog-filters"]')
        try {
          configureForm(form, action === 'type' ? { type: 'novel' } : filters)
        } catch {
          return finish({ failure: 'FILTER_CONTROLS' })
        }
        button = form.querySelector('button[type="submit"]')
      }
      if (!button || button.disabled) return finish({ failure: 'ACTION_CONTROL' })
      observer.observe(document.body, {
        subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ['aria-busy', 'aria-current', 'disabled'],
      })
      if (opening) openingStart = performance.now()
      else start = performance.now()
      button.click()
    } catch {
      finish({ failure: 'DOM_ACTION' })
    }
  })
}

async function resetCatalogWindow() {
  const panel = document.querySelector('[data-testid="catalog-workspace"]')
  if (!panel) return false
  panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await Promise.resolve()
  if (document.querySelector('[data-testid="catalog-workspace"]')) return false
  const lease = await window.electronAPI.catalogTools({ action: 'session' })
  return lease?.ok === true && lease.scope === 'public'
}

async function bridgeQuery(expected) {
  const tools = window.electronAPI.catalogTools
  const lease = await tools({ action: 'session' })
  if (!lease?.ok || lease.scope !== 'public') return null
  const start = performance.now()
  const result = await tools({ action: 'query', sessionId: lease.sessionId, libraryId: lease.libraryId,
    pageSize: expected.pageSize, page: expected.page })
  const ms = performance.now() - start
  if (!result?.ok || result.total !== expected.total || result.page !== expected.page ||
      result.pageSize !== expected.pageSize || result.items?.length !== expected.ids.length ||
      !result.items.every((item, index) => item.ref?.resourceId === expected.ids[index] &&
        item.ref?.libraryId === lease.libraryId && item.name === expected.names[index])) return null
  return { ms, items: result.items.length }
}

function createOperationTiming(sqlite) {
  const resolveDatabasePath = sqlite.getExistingDatabasePathForSnapshot
  if (typeof resolveDatabasePath !== 'function') throw new Error()
  let active
  sqlite.getExistingDatabasePathForSnapshot = function (...args) {
    const sample = active
    if (!sample) return Reflect.apply(resolveDatabasePath, this, args)
    const start = performance.now()
    try {
      return Reflect.apply(resolveDatabasePath, this, args)
    } finally {
      sample.resolverCalls++
      sample.resolverMs += performance.now() - start
    }
  }

  return async function measure(operation, collect) {
    if (active) throw new Error()
    const sample = { resolverCalls: 0, resolverMs: 0, maxLoopGapMs: 0 }
    active = sample
    let last = performance.now()
    function observeGap() {
      const now = performance.now()
      sample.maxLoopGapMs = Math.max(sample.maxLoopGapMs, now - last)
      last = now
    }
    const timer = setInterval(observeGap, 8)
    try {
      return await operation()
    } finally {
      clearInterval(timer)
      observeGap()
      active = undefined
      collect({ resolverCalls: sample.resolverCalls, resolverMs: Number(sample.resolverMs.toFixed(3)),
        maxLoopGapMs: Number(sample.maxLoopGapMs.toFixed(3)) })
    }
  }
}

async function exercise({ source, ordinary, root, browser, electron, Module, evaluate, protectIO,
  verify, until, step, observations, diagnostic, timingEnabled, interactiveEnabled }) {
  const { app, BrowserWindow } = electron
  const { fileURLToPath } = require('node:url')
  const roundMs = value => Number(value.toFixed(2))
  function metrics(stage, expected, measured) {
    if (measured?.failure) diagnostic(stage + '_' + measured.failure, false)
    verify(measured && Number.isFinite(measured.ms) && measured.items === expected.names.length)
    const result = { total: expected.total, page: expected.page, pageCount: expected.pageCount,
      items: measured.items, ms: roundMs(measured.ms) }
    if (stage.startsWith('HOST_UI_')) {
      verify(Number.isFinite(measured.firstItemsMs) && measured.firstItemsMs >= 0 &&
        measured.firstItemsMs <= measured.ms && (measured.partial === 0 || measured.partial === 1))
      result.firstItemsMs = roundMs(measured.firstItemsMs)
      result.partial = measured.partial
    }
    if (stage === 'HOST_UI_COLD_REPLACE') {
      verify([measured.earlySubmit, measured.openPartial].every(value => value === 0 || value === 1) &&
        measured.earlySubmit <= measured.openPartial)
      result.earlySubmit = measured.earlySubmit
      result.openPartial = measured.openPartial
      for (const name of ['openFirstItemsMs', 'openToSubmitMs', 'submitWaitMs']) {
        verify(Number.isFinite(measured[name]) && measured[name] >= 0)
        result[name] = roundMs(measured[name])
      }
    }
    return result
  }
  let measureOperation
  async function measured(stage, expected, operation) {
    return step(stage, async () => {
      if (!measureOperation) return metrics(stage, expected, await operation())
      let readings
      try {
        const value = await measureOperation(operation, sample => { readings = sample })
        return { ...metrics(stage, expected, value), ...readings }
      } catch (error) {
        if (readings) diagnostic(stage + '_TIMING', false, readings)
        throw error
      }
    })
  }
  let finishDatabaseBoot
  await step('ISOLATION', () => {
    verify(fs.readdirSync(ordinary).length === 0 && fs.readdirSync(browser).length === 0)
    checkDatabasePath(ordinary, ordinaryDatabasePath(ordinary), true)
    protectIO(source, browser)
    finishDatabaseBoot = restrictSqlite(ordinary, Module, diagnostic)
  })
  app.once('ready', () => diagnostic('HOST_APP_READY', true))
  app.once('browser-window-created', (_event, candidate) => {
    diagnostic('HOST_WINDOW_CREATED', true)
    candidate.webContents.once('did-finish-load', () => diagnostic('HOST_WINDOW_LOADED', true))
    candidate.webContents.once('preload-error', () => diagnostic('HOST_PRELOAD_FAILED', false))
    candidate.webContents.once('render-process-gone', () => diagnostic('HOST_RENDERER_GONE', false))
  })
  app.once('before-quit', () => diagnostic('HOST_EARLY_QUIT', false))
  await step('HOST_BOOTSTRAP', () => {
    verify(same(process.cwd(), root))
    if (timingEnabled) {
      const databaseDir = path.join(source, 'electron', 'database')
      const sqlitePath = path.join(databaseDir, 'sqlite.js')
      assertOwnedPath(path.dirname(databaseDir), 'directory')
      assertOwnedPath(databaseDir, 'directory')
      assertOwnedPath(sqlitePath, 'file')
      measureOperation = createOperationTiming(require(sqlitePath))
    }
    require(path.join(source, 'electron', 'bootstrap.js'))
  })
  const { getMainWindow } = require(path.join(source, 'electron', 'window', 'main-window.js'))
  const mainFile = path.join(source, 'dist', 'index.html')
  function hasMainDocument(win) {
    try {
      const url = new URL(win.webContents.getURL())
      return !url.search && same(fileURLToPath(url), mainFile)
    } catch {
      return false
    }
  }
  let win
  function hiddenWindow() {
    verify(!win.isDestroyed() && !win.isVisible() && !win.isFocused() && win.webContents.isAudioMuted())
    verify(BrowserWindow.getAllWindows().length === 1)
    const observation = observations.get(win)
    verify(observation?.loaded && !observation.mainLoadFailed && !observation.preloadFailed && !observation.rendererGone)
    verify(hasMainDocument(win))
  }
  await step('HOST_ORDINARY_READY', async () => {
    win = await until(async () => {
      const candidate = getMainWindow()
      if (!candidate || candidate.isDestroyed() || !hasMainDocument(candidate)) return
      const ready = await evaluate(candidate, async () => {
        const api = window.electronAPI
        const status = await api?.libraryReviewStatus?.()
        return status?.ok === true && typeof status.libraryId === 'string' &&
          typeof api.catalogTools === 'function' && typeof window.privateLibrary === 'undefined' &&
          Boolean(document.querySelector('.grm-desktop-frame__main-surface')?.getClientRects().length)
      })
      return ready && candidate
    }, 25_000)
    hiddenWindow()
    finishDatabaseBoot()
  })
  await step('HOST_EMPTY_CATEGORY', async () => {
    let state
    for (const activation of ['navigation', 'navigation', 'route', 'navigation']) {
      state = await evaluate(win, categoryState, activation)
      if (categoryReady(state)) return
      if (state.activation) diagnostic(state.activation, true)
      let ready = false
      try {
        ready = await until(async () => {
          state = await evaluate(win, categoryState)
          return categoryReady(state)
        }, 3_000)
      } catch {
        // Startup routing or resource-column expansion may supersede an earlier activation.
      }
      if (ready) return
    }
    diagnostic(!state?.shell ? 'HOST_CATEGORY_SHELL_MISSING' :
      !state.novel ? 'HOST_CATEGORY_NOVEL_MISSING' :
      !state.empty ? 'HOST_CATEGORY_EMPTY_MARKER_MISSING' :
      !state.button ? 'HOST_CATEGORY_BUTTON_MISSING' :
      state.version ? 'HOST_CATEGORY_VERSION_MODAL_OPEN' : 'HOST_CATEGORY_WORKSPACE_ALREADY_OPEN', false)
    verify(false)
  })
  await step('HOST_SYNTHETIC_SEED', () => {
    seed(source, ordinary, verify)
    return { rows: ROWS }
  })
  const compoundFirst = expectedPage(ROWS, 1, 'compound')
  const compoundNext = expectedPage(ROWS, 2, 'compound')
  verify(compoundFirst.total > PAGE_SIZE * 2 &&
    [compoundFirst, compoundNext].every(page => page.names.length === PAGE_SIZE))
  for (const [stage, action, expected] of [
    ['HOST_UI_OPEN', 'open', expectedPage(ROWS, 1)],
    ['HOST_UI_NEXT', 'next', expectedPage(ROWS, 2)],
    ['HOST_UI_FILTER', 'type', expectedPage(ROWS, 1, 'novel')],
    ['HOST_UI_COMPOUND', 'compound', compoundFirst],
    ['HOST_UI_COMPOUND_NEXT', 'next', compoundNext],
  ]) {
    await measured(stage, expected, () => evaluate(win, waitForCatalog, action, expected, COMPOUND))
  }
  if (interactiveEnabled) {
    const typedTagged = expectedPage(ROWS, 1, TYPE_TAGS)
    const typedTaggedNext = expectedPage(ROWS, 2, TYPE_TAGS)
    verify(typedTagged.pageCount === 2 && typedTaggedNext.names.length > 0)
    for (const [stage, action, expected, filters] of [
      ['HOST_UI_TYPE_KEYWORD', 'filter', expectedPage(ROWS, 1, TYPE_KEYWORD), TYPE_KEYWORD],
      ['HOST_UI_TYPE_TAGS_KEYWORD', 'filter', typedTagged, TYPE_TAGS],
      ['HOST_UI_TYPE_TAGS_KEYWORD_NEXT', 'next', typedTaggedNext, TYPE_TAGS],
    ]) {
      await measured(stage, expected, () => evaluate(win, waitForCatalog, action, expected, filters))
    }
    await step('HOST_UI_COLD_SESSION', async () => {
      verify(await evaluate(win, resetCatalogWindow))
      hiddenWindow()
    })
    const opening = expectedPage(ROWS, 1)
    const replacement = expectedPage(ROWS, 1, COLD_FILTER)
    verify(replacement.names.length === PAGE_SIZE && replacement.names.every(name => !opening.names.includes(name)))
    await measured('HOST_UI_COLD_REPLACE', replacement,
      () => evaluate(win, waitForCatalog, 'open', replacement, COLD_FILTER, opening))
  }
  const bridgeExpected = expectedPage(ROWS, 1)
  await measured('HOST_REAL_BRIDGE', bridgeExpected, () => evaluate(win, bridgeQuery, bridgeExpected))
  await step('HOST_HIDDEN_WINDOW', () => hiddenWindow())
}

function probeSource() {
  const base = path.resolve(__dirname, '../../../S02/probes/window/probe.cjs')
  let source = fs.readFileSync(base, 'utf8').replace(/\r\n/g, '\n')
  const end = source.indexOf('\nfunction visible(')
  if (end < 0) throw new Error()
  source = source.slice(0, end)
  source = extend(source, 'function record(ok) {\n  fs.appendFileSync(report, JSON.stringify({ stage, ok })',
    'function record(ok, metrics) {\n  fs.appendFileSync(report, JSON.stringify({ stage, ok, ...metrics })')
  source = extend(source, '  await mark(next, operation)\n  record(true)', '  record(true, await mark(next, operation))')
  return source + String.raw`
async function main() {
  verify(process.platform === 'win32' && process.arch === 'x64' && process.versions.electron === '45.3.3' &&
    !app.isPackaged && phase === 'HOST')
  verify(root && same(path.dirname(root), temp) && /^myhub-s02-[a-f0-9]{32}$/.test(path.basename(root)) && canonical(root))
  const source = stagingRoot(process.env.S02_PROBE_SOURCE, temp)
  verify(!same(path.dirname(path.dirname(source)), root))
  const ordinary = path.join(root, 'ordinary')
  const browser = path.join(root, 'browser')
  verify([ordinary, browser, path.join(root, 'profile')].every(canonical))
  verify(same(process.env.GRM_TEMP_DATA_ROOT, ordinary) && process.env.GRM_SMOKE_TEST === undefined)
  const witnessFile = path.join(root, '.myhub-s02-witness')
  const witnessInfo = fs.lstatSync(witnessFile)
  verify(witnessInfo.isFile() && witnessInfo.nlink === 1 && witnessInfo.size === 64 &&
    same(fs.realpathSync.native(witnessFile), witnessFile) && /^[0-9a-f]{64}$/.test(fs.readFileSync(witnessFile, 'utf8')))
  const reportPath = path.join(root, 'HOST.jsonl')
  fs.writeFileSync(reportPath, '', { flag: 'wx' })
  report = reportPath
  process.once('uncaughtExceptionMonitor', () => {
    record(false, { stage: 'HOST_UNCAUGHT' })
  })
  app.on('window-all-closed', () => {})
  await require('./probe.cjs').exercise({
    source, ordinary, root, browser, electron, Module, evaluate, protectIO, verify, until, step,
    observations: windowObservations,
    timingEnabled: process.env.S04_CATALOG_UI_TIMING === '1',
    interactiveEnabled: process.env.S04_CATALOG_UI_INTERACTIVE === '1',
    diagnostic: (name, ok, values) => record(ok, { stage: name, ...values }),
  })
  stage = 'HOST_DONE'
  record(true)
}

const watchdog = setTimeout(() => {
  stage = 'PROBE_DEADLINE'
  if (report) record(false)
  app.exit(1)
}, 105_000)
watchdog.unref()

main().then(() => app.exit(0), () => {
  if (report) record(false)
  app.exit(1)
})
`
}

module.exports = { COMPOUND, TYPE_KEYWORD, TYPE_TAGS, COLD_FILTER, waitForCatalog, probeSource, exercise, fixture, expectedPage, checkDatabasePath, ordinaryDatabasePath, classifyDatabase, categoryState, categoryReady, createOperationTiming }
if (process.versions.electron && process.env.S04_CATALOG_UI_COST === '1') {
  try {
    module._compile(probeSource(), __filename)
  } catch {
    require('electron').app.exit(1)
  }
}
