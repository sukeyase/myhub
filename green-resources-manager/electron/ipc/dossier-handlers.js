'use strict'

const { secureHandle } = require('../utils/ipc-gate')
const { readDisguiseMode } = require('../lan/lan-cover')

const failure = error => ({ success: false, error })

function registerDossierIpcHandlers(ipcMain, {
  resolveDatabasePath,
  onRemoved,
  openDatabase = file => new (require('better-sqlite3'))(file, { fileMustExist: true }),
  repository = require('../database/dossier-repository'),
}) {
  const operations = {
    list: [0, 1], get: [1, 1], create: [1, 1], update: [2, 2], remove: [1, 1], attach: [2, 2],
    resources: [1, 2], findByFacet: [2, 2], suggestFromLibrary: [0, 0], draftFromResources: [1, 1],
  }
  for (const [operation, [minimum, maximum]] of Object.entries(operations)) {
    secureHandle(ipcMain, 'dossiers:' + operation, (_event, ...args) => {
      if (args.length < minimum || args.length > maximum) return failure('INVALID_INPUT')
      let db
      let file
      try {
        file = resolveDatabasePath()
        if (!file) return failure('SOURCE_UNAVAILABLE')
        db = openDatabase(file)
      } catch {
        return failure('SOURCE_UNAVAILABLE')
      }
      try {
        if (readDisguiseMode(db) !== false) return failure('DISGUISE_ACTIVE')
        const result = repository[operation](db, ...args)
        if (operation === 'remove' && result.success) {
          try { onRemoved?.(file, args[0]) } catch { /* The deletion is committed. */ }
        }
        return result
      } catch {
        return failure('DOSSIERS_UNAVAILABLE')
      } finally {
        try { db.close() } catch {}
      }
    }, { allowedRoles: ['main'], deny: () => failure('UNAUTHORIZED') })
  }
}

module.exports = { registerDossierIpcHandlers }
