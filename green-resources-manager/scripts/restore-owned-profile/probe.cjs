'use strict'
const { openProfile, inspect, digest } = require('./profile.cjs')
try {
  const [root, expectedHash, requestId] = process.argv.slice(2)
  const context = openProfile(root)
  const inspection = inspect(context, context.target)
  const sha256 = digest(context, context.target)
  if (sha256 !== expectedHash) throw new Error('REOPEN_HASH_MISMATCH')
  console.log(JSON.stringify({ ok: true, requestId, sha256, schemaVersion: inspection.schemaVersion }))
} catch (error) { console.log(JSON.stringify({ ok: false, code: error.message })); process.exitCode = 1 }
