'use strict'

const { randomUUID } = require('node:crypto')
const { createCatalogTools } = require('../database/catalog-tools')
const { createCatalogMonitor } = require('./catalog-monitor')
const { createCatalogInterests } = require('./catalog-interests')

const unavailable = Object.freeze({ ok: false, code: 'CATALOG_UNAVAILABLE' })
const ended = Object.freeze({ ok: false, code: 'CATALOG_SESSION_ENDED' })
const invalid = Object.freeze({ ok: false, code: 'CATALOG_INVALID_INPUT' })

const queryActions = new Set(['query', 'statistics'])
const toolsActions = new Set(['saveFilter', 'savedFilters', 'deleteFilter', 'batchTags', 'setLock'])
const monitorActions = new Set(['monitorStart', 'monitorStop', 'monitorStatus', 'rescan', 'health', 'duplicates', 'cancelScan'])
const interestActions = new Set(['link', 'unlink', 'relations', 'feedback', 'continue', 'suggestions'])
const safeCodes = new Set([
  'INVALID_INPUT', 'PROFILE_CHANGED', 'RESOURCE_NOT_FOUND', 'FIELD_LOCKED', 'TRANSFER_PAUSED',
  'CATALOG_INVALID_INPUT', 'CATALOG_MONITOR_INPUT', 'CATALOG_MONITOR_DATABASE', 'CATALOG_MONITOR_FAILED',
  'CATALOG_SESSION_ENDED',
])

function createCatalogSessionController({ resolve, onTagsCommitted }) {
  let active

  function dispose() {
    const previous = active
    active = undefined
    previous?.tools?.dispose()
    previous?.context.disposeQueryDatabase?.()
    previous?.monitor?.dispose()
    previous?.interests?.dispose()
  }

  async function request(owner, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid
    if (input.action === 'session') {
      if (Object.keys(input).length !== 1) return invalid
      let context
      try {
        context = resolve(owner)
        if (!context) return unavailable
        const { libraryId, scope, withDatabase } = context
        const previous = active?.context
        const sameUnlock = scope === 'private' && active?.owner === owner && previous?.scope === scope &&
          previous.libraryId === libraryId && previous.assertCurrent === context.assertCurrent &&
          previous.withDatabase === withDatabase
        const incognito = sameUnlock && active.interests.execute({ action: 'incognito' }).enabled
        dispose()
        const session = { owner, context, id: randomUUID(), runningQueries: new Map() }
        active = session
        const assertCurrent = (check = context.assertCurrent) => {
          if (active !== session) throw Object.assign(new Error(ended.code), { code: ended.code })
          try {
            check()
          } catch {
            dispose()
            throw Object.assign(new Error(ended.code), { code: ended.code })
          }
        }
        const dependencies = { libraryId, scope, withDatabase, assertCurrent }
        session.assertCurrent = assertCurrent
        assertCurrent()
        const withQueryDatabase = scope === 'public' ? context.withQueryDatabase : undefined
        const queryCheck = withQueryDatabase ? context.assertQueryCurrent : undefined
        session.tools = createCatalogTools({
          ...dependencies,
          assertCurrent: () => assertCurrent(queryCheck),
          withQueryDatabase: withQueryDatabase ?? withDatabase,
        })
        session.interests = createCatalogInterests(dependencies)
        if (incognito) session.interests.execute({ action: 'incognito', enabled: true })
        session.monitor = createCatalogMonitor({ ...context.monitor, ...dependencies })
        return { ok: true, sessionId: session.id, scope, libraryId }
      } catch {
        if (context && active?.context === context) dispose()
        return unavailable
      }
    }

    const session = active
    if (!session || session.owner !== owner || session.id !== input.sessionId ||
        session.context.libraryId !== input.libraryId) return ended

    const { action, sessionId, libraryId, ...parameters } = input
    const { scope } = session.context
    try {
      session.assertCurrent()
      let result
      const serviceInput = { action, ...parameters, libraryId: session.context.libraryId }
      if (Object.hasOwn(parameters, 'continuationId') &&
          (scope !== 'public' || action !== 'query' || Object.keys(parameters).length !== 1 ||
           typeof parameters.continuationId !== 'string')) return invalid
      if (action === 'status' && Object.keys(parameters).length === 0) return { ok: true }
      if (queryActions.has(action)) {
        const { page = 1, progressive, continuationId } = parameters
        const progressiveOpening = scope === 'public' && action === 'query' && progressive === true && page === 1
        const previous = session.runningQueries.get(action)
        if (previous && !(progressiveOpening && previous.replaceable)) return unavailable
        const lease = { replaceable: progressiveOpening || typeof continuationId === 'string' }
        session.runningQueries.set(action, lease)
        const ownsQuery = () => session.runningQueries.get(action) === lease
        try {
          result = await session.tools.executeAsync(serviceInput, ownsQuery)
          if (!ownsQuery()) return invalid
        } finally {
          if (ownsQuery()) session.runningQueries.delete(action)
        }
      } else if (toolsActions.has(action) || (scope === 'private' && action === 'favorite')) {
        result = session.tools.execute(serviceInput)
      } else if (monitorActions.has(action)) {
        if (['health', 'duplicates'].includes(action) && (!Array.isArray(parameters.refs) || !parameters.refs.length)) return invalid
        if (action === 'monitorStart' && Object.keys(parameters).length) return invalid
        result = await session.monitor.execute(serviceInput)
      } else if (scope === 'private' && action === 'recordProgress') {
        const { ref, position, duration } = parameters
        if (Object.keys(parameters).length !== 3 || ref?.libraryId !== libraryId ||
            !Number.isFinite(position) || !Number.isFinite(duration)) return invalid
        result = session.interests.execute({ action, ref, position, duration })
      } else if (interestActions.has(action) || (scope === 'private' && action === 'incognito')) {
        result = session.interests.execute(serviceInput)
      } else if (scope === 'private' && action === 'cover' && session.context.readCover &&
                 parameters.ref?.libraryId === libraryId && Object.keys(parameters).length === 1) {
        result = await session.context.readCover(parameters.ref, session.assertCurrent)
      } else {
        return invalid
      }
      session.assertCurrent()
      if (result?.ok === false) return { ok: false, code: safeCodes.has(result.code) ? result.code : unavailable.code }
      if (scope === 'public' && action === 'batchTags' && result?.changed > 0) onTagsCommitted?.()
      return { ...result, ok: true }
    } catch (error) {
      return { ok: false, code: safeCodes.has(error?.code) ? error.code : unavailable.code }
    }
  }

  return { request, dispose }
}

function createCatalogDialogs(dialog, window) {
  return {
    async chooseDirectory() {
      const result = await dialog.showOpenDialog(window, {
        title: '选择要监控的目录',
        properties: ['openDirectory'],
      })
      return result.canceled || result.filePaths.length !== 1 ? null : result.filePaths[0]
    },
    async confirmContent({ count }) {
      const result = await dialog.showMessageBox(window, {
        type: 'question',
        message: '读取候选文件的内容以核对重复项？',
        detail: `本次最多读取 ${count} 个候选。不会改动文件。`,
        buttons: ['取消', '核对内容'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      return result.response === 1
    },
  }
}

module.exports = { createCatalogSessionController, createCatalogDialogs, unavailable }
