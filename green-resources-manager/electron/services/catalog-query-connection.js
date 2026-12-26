'use strict'

const fs = require('node:fs')
const path = require('node:path')

function readFileIdentity(databasePath) {
  const file = fs.lstatSync(databasePath, { bigint: true, throwIfNoEntry: false })
  if (!file?.isFile() || !file.ino) throw new Error('CATALOG_UNAVAILABLE')
  const { dev, ino, birthtimeNs } = file
  return { dev, ino, birthtimeNs }
}

function createCatalogQueryConnection({ Database, databasePath, assertCurrent, assertPathCurrent = () => {}, validateDatabase, idleMs = 60_000 }) {
  const identity = readFileIdentity(databasePath)
  let db
  let idleTimer
  let disposed = false
  let reading = false

  function closeConnection() {
    clearTimeout(idleTimer)
    idleTimer = undefined
    if (!reading && db) {
      db.close()
      db = undefined
    }
  }

  function disposeQueryDatabase() {
    disposed = true
    closeConnection()
  }

  function assertQueryDatabaseCurrent() {
    if (disposed) throw new Error('CATALOG_UNAVAILABLE')
    assertCurrent()
    const current = readFileIdentity(databasePath)
    if (identity.dev !== current.dev || identity.ino !== current.ino || identity.birthtimeNs !== current.birthtimeNs) {
      throw new Error('CATALOG_UNAVAILABLE')
    }
  }

  function withQueryDatabase(read) {
    if (reading) throw new Error('CATALOG_UNAVAILABLE')
    try {
      assertQueryDatabaseCurrent()
      if (!db) {
        assertPathCurrent()
        db = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
      }
      reading = true
      const connection = db
      let validated = false
      let acceptingValidation = true
      const validateSlice = () => {
        if (!acceptingValidation || !connection.inTransaction) throw new TypeError('CATALOG_QUERY_REQUIRES_TRANSACTION')
        assertQueryDatabaseCurrent()
        // Resolve the pinned file once, including any redirected ancestor.
        if (path.relative(databasePath, fs.realpathSync.native(databasePath))) {
          throw new Error('CATALOG_UNAVAILABLE')
        }
        validateDatabase(connection)
        validated = true
      }
      let result
      try {
        result = read(connection, validateSlice)
      } finally {
        acceptingValidation = false
      }
      if (!validated || connection.inTransaction || typeof result?.then === 'function') {
        throw new TypeError('CATALOG_QUERY_MUST_BE_SYNCHRONOUS')
      }
      assertQueryDatabaseCurrent()
      reading = false
      clearTimeout(idleTimer)
      idleTimer = setTimeout(closeConnection, idleMs)
      idleTimer.unref()
      return result
    } catch (error) {
      reading = false
      closeConnection()
      throw error
    }
  }

  return { withQueryDatabase, disposeQueryDatabase, assertQueryDatabaseCurrent }
}

module.exports = { createCatalogQueryConnection }
