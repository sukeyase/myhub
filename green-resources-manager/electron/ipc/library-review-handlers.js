'use strict'

const { assertOrdinaryTransferClear } = require('../private/library-transfer')

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { assertOrdinaryLibraryWrite } = require('../database/library-policy-repository')
const { secureHandle, isAuthorizedSender } = require('../utils/ipc-gate')
const { createLibraryAccessAuthority } = require('../services/library-access-context')

const PAGE_SIZE = 25
const groupFields = new Set(['directory', 'type', 'batch'])
const fail = code => ({ ok: false, code })
const field = value => value && typeof value === 'object' ? value.value : value

function normalizePath(value) {
  if (typeof value !== 'string') return null
  if (/^[a-z]:[\\/]|^\\\\/i.test(value)) return path.win32.resolve(value).toLowerCase()
  if (path.posix.isAbsolute(value)) return path.posix.resolve(value)
  return null
}

function under(value, root) {
  const separator = /^[a-z]:|^\\\\/i.test(root) ? '\\' : '/'
  return value === root || value.startsWith(root.endsWith(separator) ? root : root + separator)
}

function resolveDirectory(file) {
  const parsed = normalizePath(file)
  if (!parsed) return null
  const parser = /^[a-z]:|^\\\\/i.test(parsed) ? path.win32 : path.posix
  return parser.dirname(parsed)
}

function projectRecord(type, row, db) {
  const blocked = classification => ({ type, id: row.id, classification })
  let data
  try { data = JSON.parse(row.jsonData) } catch (_) { return blocked('unknown') }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return blocked('unknown')
  const declared = ['classification', 'contentClassification', 'contentRating', 'privacy', 'sensitivity', 'scope', 'rating']
    .map(key => field(data[key]))
    .filter(value => typeof value === 'string')
    .map(value => value.trim().toLowerCase())
  if (declared.some(value => ['adult', 'private', 'protected'].includes(value)) ||
      field(data.adult) === true || field(data.isAdult) === true) return blocked('protected')
  if (declared.includes('unknown')) return blocked('unknown')
  try { assertOrdinaryLibraryWrite(db, data) } catch (_) { return blocked('protected') }

  const rawPath = field(data.resourcePath) ?? (type === 'website' ? field(data.url) : undefined)
  const title = field(data.resourceName) || field(data.name) || field(data.title)
  const batch = field(data.importBatchId) || field(data.batchId)
  return {
    type, id: row.id, classification: 'unknown', rawPath,
    title: typeof title === 'string' ? title.slice(0, 250) : undefined,
    directory: resolveDirectory(rawPath) || undefined,
    batch: typeof batch === 'string' ? batch.slice(0, 250) : undefined,
  }
}

function classifyRecord(record, rules, resolve = fs.realpathSync.native) {
  const { rawPath, ...projection } = record
  if (projection.classification === 'protected') return projection
  const lexical = normalizePath(rawPath)
  let canonical = null
  try {
    if (lexical && !lexical.startsWith('\\\\') && !rawPath.startsWith('//')) {
      canonical = normalizePath(resolve(rawPath))
    }
  } catch (_) { /* Offline or unresolved */ }
  const protectedSource = rules.some(rule => {
    const root = normalizePath(rule.path)
    return rule.mode === 'protected' && root &&
      [lexical, canonical].some(candidate => candidate && (under(candidate, root) || under(root, candidate)))
  })
  if (protectedSource) return { type: projection.type, id: projection.id, classification: 'protected' }
  if (projection.type === 'website' && typeof rawPath === 'string') {
    try {
      const url = new URL(rawPath)
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
        return { ...projection, classification: 'general' }
      }
    } catch (_) { /* Unparseable or unsupported destination */ }
  }
  if (lexical && canonical === lexical) return { ...projection, classification: 'general' }
  if (rules.some(rule => rule.mode === 'protected')) {
    return { type: projection.type, id: projection.id, classification: 'unknown' }
  }
  return { ...projection, classification: 'unknown' }
}

function reviewRecord(type, row, rules, resolve, db) {
  return classifyRecord(projectRecord(type, row, db), rules, resolve)
}

function createLibraryReview({ openDatabase, stopOrdinary, onChanged, onRulesChanged = () => {}, pickDirectory, windowForSender, policy, resolvePath }) {
  const access = createLibraryAccessAuthority()
  const confirmations = new Map()
  const visibleVersions = new Map()
  let state = 'pending'
  let libraryId
  let generation = 0
  let groupIndex
  let observer
  let revision
  let reviewSubject
  let restoredReviewPending = false

  function clearReviewWork() {
    visibleVersions.clear()
    confirmations.clear()
    groupIndex = undefined
    revision = undefined
    reviewSubject = undefined
    process.removeListener('exit', clearReviewWork)
    observer?.close()
    observer = undefined
  }

  // SQLite's data_version is connection-local. Keep a transaction-free observer
  // only while reviewing a disk database. Each request still verifies the live
  // library through a fresh connection, including after a profile switch.
  const mainFile = db => db.pragma('database_list').find(entry => entry.name === 'main').file
  function reviewRules(db, subject) {
    const file = mainFile(db)
    if (observer && mainFile(observer) !== file) clearReviewWork()
    if (file && !observer) {
      observer = openDatabase()
      if (mainFile(observer) !== file) throw new Error('LIBRARY_PROFILE_CHANGED')
      process.once('exit', clearReviewWork)
    }
    const source = observer || db
    const data = source.pragma('main.data_version', { simple: true })
    assertOrdinaryTransferClear(db)
    const current = policy.getLibraryPolicy(db)
    if (current.libraryId !== libraryId || (!restoredReviewPending && current.reviewState !== 'active')) {
      throw new Error('LIBRARY_PROFILE_CHANGED')
    }
    const changes = db.prepare('SELECT total_changes() AS value').get().value
    const rules = policy.listSourceRules(db)
    const next = JSON.stringify([file, data, changes, rules])
    if (next !== revision || reviewSubject !== subject) {
      groupIndex = undefined
      visibleVersions.clear()
      confirmations.clear()
      revision = next
      reviewSubject = subject
    }
    return rules
  }

  function read(operation, initialize = false) {
    let db
    try {
      db = openDatabase()
      if (!initialize && policy.getLibraryPolicy(db).libraryId !== libraryId) {
        access.invalidateLibrary(libraryId)
        generation += 1
        clearReviewWork()
        throw new Error('LIBRARY_PROFILE_CHANGED')
      }
      return operation(db)
    } catch (error) {
      clearReviewWork()
      throw error
    } finally { db?.close() }
  }

  function initialize({ restored = false } = {}) {
    const current = read(db => {
      assertOrdinaryTransferClear(db)
      policy.ensureLibraryPolicySchema(db)
      return policy.getLibraryPolicy(db)
    }, true)
    if (libraryId && libraryId !== current.libraryId) access.invalidateLibrary(libraryId)
    libraryId = current.libraryId
    restoredReviewPending = restored
    state = restored ? 'active' : current.reviewState
    clearReviewWork()
    scheduled = false
    generation += 1
  }

  function persistRestoredReview() {
    if (!restoredReviewPending) return
    read(db => {
      assertOrdinaryTransferClear(db)
      policy.setReviewState(db, 'active')
    })
    restoredReviewPending = false
  }

  const locked = () => state === 'pending' || state === 'active'
  const snapshot = () => ({ ok: true, state, scheduled, ...(!locked() && { libraryId, generation }) })
  const recordKey = (type, row) => JSON.stringify([libraryId, type, row.id])
  const fingerprint = row => createHash('sha256').update(JSON.stringify([row.jsonData, row.timestamp, row.version])).digest('base64')
  let scheduled = false

  function * records(db, idsOnly = false) {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    const present = new Set(tables.map(table => table.name))
    for (const name of RESOURCE_TABLES) {
      if (present.has(name)) {
        const fields = idsOnly ? 'id' : 'id, jsonData, timestamp, version'
        for (const row of db.prepare('SELECT ' + fields + ' FROM "' + name + '" ORDER BY id').iterate()) {
          yield [name, row]
        }
      }
    }
  }

  function groupRecords(db, rules, typeOnly = false) {
    const index = { directory: new Map(), type: new Map(), batch: new Map() }
    const protectedRules = rules.some(rule => rule.mode === 'protected')
    const fields = typeOnly ? ['type'] : groupFields
    for (const [type, row] of records(db, typeOnly)) {
      const projected = typeOnly ? { type } : projectRecord(type, row, db)
      const item = !typeOnly && protectedRules ? classifyRecord(projected, rules, resolvePath) : projected
      if (!typeOnly && protectedRules && item.classification !== 'general' && confirmations.size) {
        confirmations.delete(recordKey(type, row))
      }
      const identity = { type, id: row.id }
      for (const fieldName of fields) {
        const label = item[fieldName] || '未记录'
        const identities = index[fieldName].get(label) || []
        identities.push(identity)
        index[fieldName].set(label, identities)
      }
    }
    const labels = {}
    for (const name of fields) labels[name] = [...index[name].keys()].sort((a, b) => a.localeCompare(b))
    return { index, labels, protectedRules, typeOnly }
  }

  function getRow(db, type, id) {
    return db.prepare('SELECT id, jsonData, timestamp, version FROM "' + type + '" WHERE id = ?').get(id)
  }

  function transition(db, next) {
    policy.setReviewState(db, next)
  }

  function publish(next) {
    access.invalidateLibrary(libraryId)
    state = next
    generation += 1
    clearReviewWork()
    onChanged()
  }

  async function action(event, next) {
    if (restoredReviewPending) return fail('RESTORE_REVIEW_PENDING')
    if (next === 'schedule' && !locked()) {
      read(db => transition(db, 'active'))
      scheduled = true
      return { ...snapshot(), scheduled }
    }
    if (next === 'active' && !locked()) return fail('REVIEW_RESTART_REQUIRED')
    if (next === 'active' && state !== 'active') {
      read(db => transition(db, next))
      publish(next)
      await stopOrdinary()
      return snapshot()
    }
    if (next === 'skipped' && locked()) {
      read(db => transition(db, next))
      publish(next)
      return snapshot()
    }
    if (next !== 'completed' || state !== 'active') return fail('INVALID_REVIEW_ACTION')
    const result = read(db => db.transaction(() => {
      const rules = reviewRules(db, event.sender)
      for (const [type, row] of records(db)) {
        if (confirmations.get(recordKey(type, row)) !== fingerprint(row) ||
            reviewRecord(type, row, rules, resolvePath, db).classification !== 'general') {
          confirmations.delete(recordKey(type, row))
          visibleVersions.delete(recordKey(type, row))
          groupIndex = undefined
          return fail('UNCONFIRMED_RECORDS')
        }
      }
      transition(db, next)
      return snapshot()
    })())
    if (result.ok) publish(next)
    return result.ok ? snapshot() : result
  }

  function list(event, input) {
    if (state !== 'active') return fail('REVIEW_NOT_ACTIVE')
    if (!input || !groupFields.has(input.group) || !Number.isInteger(input.page) || input.page < 1 || input.page > 100000) {
      return fail('INVALID_REVIEW_PAGE')
    }
    visibleVersions.clear()
    return read(db => db.transaction(() => {
      const rules = reviewRules(db, event.sender)
      const offset = (input.page - 1) * PAGE_SIZE
      const cached = groupIndex && (!groupIndex.typeOnly || input.group === 'type')
      if (!cached) groupIndex = groupRecords(db, rules, input.group === 'type')
      // Check a fresh witness for each displayed label in case a junction
      // changed without a database write. Never reuse a failed projection.
      if (cached && groupIndex.protectedRules && input.group !== 'type') {
        const labels = typeof input.label === 'string' ? [input.label] :
          groupIndex.labels[input.group].slice(offset, offset + PAGE_SIZE)
        for (const label of labels) {
          const first = groupIndex.index[input.group].get(label)?.[0]
          if (!first) continue
          const row = getRow(db, first.type, first.id)
          if (!row || (reviewRecord(first.type, row, rules, resolvePath, db)[input.group] || '未记录') !== label) {
            confirmations.clear()
            groupIndex = groupRecords(db, rules)
            break
          }
        }
      }
      const groups = groupIndex.index[input.group]
      if (typeof input.label === 'string') {
        const identities = groups.get(input.label) || []
        const items = []
        const subject = event.sender
        const context = access.createContext({ libraryId, capabilities: ['review'], expiresAt: Date.now() + 10000, subject })
        try {
          for (const { type, id } of identities.slice(offset, offset + PAGE_SIZE)) {
            const row = getRow(db, type, id)
            if (!row) continue
            const ref = access.createResourceRef(context, { resourceType: type, resourceId: id })
            access.assertAccess(context, ref, 'review', subject)
            const item = reviewRecord(type, row, rules, resolvePath, db)
            const version = fingerprint(row)
            const key = recordKey(type, row)
            if (item.classification === 'general') visibleVersions.set(key, version)
            else confirmations.delete(key)
            if ((item[input.group] || '未记录') !== input.label) {
              groupIndex = undefined
              visibleVersions.clear()
              return fail('EXPIRED_REVIEW_REQUEST')
            }
            items.push({ ...item, confirmed: visibleVersions.has(key) && confirmations.get(key) === version })
          }
        } finally { access.revokeContext(context) }
        return { ok: true, total: identities.length, items, groups: [] }
      }
      const labels = groupIndex.labels[input.group]
      return { ok: true, total: labels.length, items: [], groups: labels.slice(offset, offset + PAGE_SIZE)
        .map(label => ({ label, count: groups.get(label).length })) }
    })())
  }

  function confirm(event, input) {
    const selected = input?.items ?? [input]
    if (state !== 'active' || input?.acknowledged !== true || !Array.isArray(selected) ||
        !selected.length || selected.length > PAGE_SIZE ||
        selected.some(item => !item || !RESOURCE_TABLES.has(item.type) || typeof item.id !== 'string')) {
      return fail('INVALID_CONFIRMATION')
    }
    return read(db => db.transaction(() => {
      const rules = reviewRules(db, event.sender)
      const confirmed = new Map()
      const subject = event.sender
      const context = access.createContext({ libraryId, capabilities: ['review'], expiresAt: Date.now() + 10000, subject })
      try {
        for (const { type, id } of selected) {
          const row = getRow(db, type, id)
          if (!row) return fail('UNTRUSTED_RECORD')
          const key = recordKey(type, row)
          const version = fingerprint(row)
          if (visibleVersions.get(key) !== version ||
              reviewRecord(type, row, rules, resolvePath, db).classification !== 'general') {
            confirmations.delete(key)
            visibleVersions.delete(key)
            groupIndex = undefined
            return fail('UNTRUSTED_RECORD')
          }
          const ref = access.createResourceRef(context, { resourceType: type, resourceId: id })
          access.assertAccess(context, ref, 'review', subject)
          confirmed.set(key, version)
        }
        for (const [key, version] of confirmed) confirmations.set(key, version)
        return { ok: true }
      } finally { access.revokeContext(context) }
    })())
  }

  async function chooseRule(event, mode) {
    if (restoredReviewPending) return fail('RESTORE_REVIEW_PENDING')
    if (state === 'pending' || !['general', 'protected'].includes(mode)) return fail('INVALID_SOURCE_RULE')
    const owner = windowForSender(event.sender)
    if (!owner || owner.isDestroyed()) return fail('INVALID_REVIEW_OWNER')
    const started = generation
    const frame = event.senderFrame
    const chosen = await pickDirectory(owner)
    if (started !== generation || owner.isDestroyed() || frame !== event.senderFrame ||
        !isAuthorizedSender(event)) return fail('EXPIRED_REVIEW_REQUEST')
    if (chosen.canceled || chosen.filePaths.length !== 1) return fail('CANCELLED')
    const chosenPath = chosen.filePaths[0]
    const resolved = (resolvePath || fs.realpathSync.native)(chosenPath)
    if (!normalizePath(resolved)) return fail('INVALID_SOURCE_RULE')
    read(db => db.transaction(() => {
      if (mode === 'general' && policy.listSourceRules(db).some(rule => rule.mode === 'protected' &&
          normalizePath(rule.path) === normalizePath(resolved))) throw new Error('PROTECTED_SOURCE')
      policy.setSourceRule(db, resolved, mode)
    })())
    clearReviewWork()
    generation += 1
    onRulesChanged()
    return { ok: true }
  }

  function removeRule(_event, id) {
    if (restoredReviewPending) return fail('RESTORE_REVIEW_PENDING')
    if (state === 'pending' || typeof id !== 'string') return fail('INVALID_SOURCE_RULE')
    return read(db => db.transaction(() => {
      if (!policy.listSourceRules(db).some(rule => rule.path === id)) return fail('INVALID_SOURCE_RULE')
      policy.setSourceRule(db, id, 'remove')
      clearReviewWork()
      generation += 1
      onRulesChanged()
      return { ok: true }
    })())
  }

  function loadSourceRules() {
    return read(db => policy.listSourceRules(db))
  }

  return { initialize, persistRestoredReview, locked, snapshot, loadSourceRules, action, list, confirm, chooseRule, removeRule, windowForSender }
}

function registerLibraryReviewHandlers(ipcMain, reviewer) {
  const { action, list, confirm, chooseRule, removeRule, windowForSender, snapshot, locked, loadSourceRules } = reviewer
  const options = { allowedRoles: ['main'] }
  const protect = callback => async (event, ...args) => {
    const owner = windowForSender(event.sender)
    if (!owner) return fail('INVALID_REVIEW_OWNER')
    try {
      const result = await callback(event, ...args)
      return windowForSender(event.sender) === owner && isAuthorizedSender(event)
        ? result : fail('EXPIRED_REVIEW_REQUEST')
    } catch (_) { return fail('LIBRARY_REVIEW_FAILED') }
  }
  secureHandle(ipcMain, 'library-review:status', event => windowForSender(event.sender)
    ? snapshot() : { ...snapshot(), state: locked() ? 'pending' : snapshot().state }, { allowedRoles: ['main', 'folder'] })
  secureHandle(ipcMain, 'library-review:action', protect(action), options)
  secureHandle(ipcMain, 'library-review:list', protect(list), options)
  secureHandle(ipcMain, 'library-review:confirm', protect(confirm), options)
  secureHandle(ipcMain, 'library-review:rules', protect(() =>
    snapshot().state === 'pending' ? fail('REVIEW_NOT_ACTIVE') : { ok: true, rules: loadSourceRules() }), options)
  secureHandle(ipcMain, 'library-review:choose-rule', protect(chooseRule), options)
  secureHandle(ipcMain, 'library-review:remove-rule', protect(removeRule), options)
}

module.exports = { createLibraryReview, registerLibraryReviewHandlers, reviewRecord }
