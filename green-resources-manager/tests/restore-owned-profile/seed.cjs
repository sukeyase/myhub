'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { Database, profiles, syncDirectory } = require('../../scripts/restore-owned-profile/profile.cjs')
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const { createDatabaseSnapshotBackup } = require('../../electron/services/database-snapshot-backup')
async function seed(name, identical = false) {
  if (!/^[a-z0-9-]+$/.test(name || '')) throw new Error('PROFILE_NAME_INVALID')
  const root = path.join(profiles, name)
  fs.mkdirSync(profiles, { recursive: true, mode: 0o700 })
  fs.mkdirSync(root, { mode: 0o700 })
  fs.writeFileSync(path.join(root, 'synthetic-profile.json'), JSON.stringify({ kind: 'grm-owned-restore-fixture', version: 1 }), { flag: 'wx', mode: 0o600 })
  for (const [file, title] of [['database.db', 'original'], ['seed-snapshot.db', identical ? 'original' : 'snapshot']]) {
    const db = new Database(path.join(root, file))
    try {
      const result = await runMigrations(db, { backupDir: root })
      if (!result.ok) throw new Error('MIGRATION_FAILED')
      db.prepare('INSERT INTO games (id,jsonData) VALUES (?,?)').run('sentinel', JSON.stringify({ id: 'sentinel', title }))
      if (file === 'seed-snapshot.db') {
        const backup = await createDatabaseSnapshotBackup({ database: db, targetDirectory: path.join(root, 'snapshot') })
        if (!backup.ok) throw new Error('SNAPSHOT_FAILED')
      }
    } finally { db.close() }
  }
  syncDirectory(root); syncDirectory(profiles)
  return root
}
module.exports = { seed }
if (require.main === module) seed(process.argv[2], process.argv[3] === '--identical').then(root => console.log(JSON.stringify({ ok: true, profile: root }))).catch(error => { console.log(JSON.stringify({ ok: false, code: error.message })); process.exitCode = 1 })
