'use strict'

const {
  canonicalResourceIdentity,
  identityToTableName,
  TABLE_LEGACY_DEFAULT_TYPE,
} = require('../database/resource-identity')
const { hasExplicitCoverValue, hasOriginalImageHint, readDisguiseMode } = require('../lan/lan-cover')

const table = identityToTableName('singleImage')
const readResource = 'SELECT jsonData FROM "' + table + '" WHERE id = ?'
const unwrap = value => value && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value

function createResourceGifAuthorizer({ Database, resolveDatabasePath }) {
  function readEligibleResource(databasePath, id, expectedPath) {
    let database
    try {
      if (!databasePath || resolveDatabasePath() !== databasePath) return null
      database = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
      if (readDisguiseMode(database) !== false) return null
      const row = database.prepare(readResource).get(id)
      if (typeof row?.jsonData !== 'string') return null
      const record = JSON.parse(row.jsonData)
      if (!record || typeof record !== 'object' || Array.isArray(record)) return null
      const identity = canonicalResourceIdentity(unwrap(record.resourceType) ?? TABLE_LEGACY_DEFAULT_TYPE[table])
      if (identity !== 'singleImage' || hasExplicitCoverValue(record, identity)) return null
      const resourcePath = unwrap(record.resourcePath)
      const storageBinding = unwrap(record.storageBinding) ?? null
      if (resourcePath !== expectedPath || !hasOriginalImageHint(resourcePath) || !/\.gif$/i.test(resourcePath)) return null
      if (storageBinding !== null && (typeof storageBinding !== 'object' || Array.isArray(storageBinding))) return null
      if (resolveDatabasePath() !== databasePath) return null
      return { resourcePath, storageBinding }
    } catch {
      return null
    } finally {
      if (database) {
        try { database.close() } catch {}
      }
    }
  }

  return function authorizeAnimatedGif(id, expectedPath) {
    if (typeof id !== 'string' || !id.trim() || id.length > 255 || /[\u0000-\u001f\u007f]/.test(id)) return null
    try {
      const databasePath = resolveDatabasePath()
      const resource = readEligibleResource(databasePath, id, expectedPath)
      if (!resource) return null
      const fingerprint = JSON.stringify(resource)
      return {
        ...resource,
        isCurrent: () => JSON.stringify(readEligibleResource(databasePath, id, expectedPath)) === fingerprint,
      }
    } catch {
      return null
    }
  }
}

module.exports = { createResourceGifAuthorizer }
