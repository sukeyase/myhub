'use strict'
const { openProfile, digest, inspect } = require('./profile.cjs')
const { restore, recover } = require('../../electron/services/database-restore-session')
async function main() {
  if (process.env.GRM_RESTORE_FLOCK_WORKER !== '1') throw new Error('USE_LOCKED_CLI')
  const [action, root] = process.argv.slice(2)
  const c = openProfile(root)
  if (action === 'restore') return restore(c)
  if (action === 'recover') return recover(c)
  if (action === 'verify') return { ok: true, inspection: inspect(c, c.target), sha256: digest(c, c.target) }
  throw new Error('ACTION_INVALID')
}
main().then(result => { console.log(JSON.stringify(result)); if (!result.ok) process.exitCode = 1 }).catch(error => { console.log(JSON.stringify({ ok: false, code: error.message })); process.exitCode = 1 })
