'use strict'
try {
  const [root, hash, requestId, ...extra] = process.argv.slice(2)
  if (extra.length || !/^[a-f0-9]{64}$/.test(hash || '')) throw new Error('PROBE_ARGUMENTS_INVALID')
  const c = require('./database-restore-startup').openOwnedContext(root)
  const engine = require('./database-restore-session')
  const inspection = engine.inspect(c, c.target)
  const sha256 = engine.digest(c, c.target)
  if (sha256 !== hash) throw new Error('DATABASE_IDENTITY_MISMATCH')
  console.log(JSON.stringify({ ok: true, requestId, sha256, schemaVersion: inspection.schemaVersion }))
} catch (error) { console.log(JSON.stringify({ ok: false, code: error.message })); process.exitCode = 1 }
