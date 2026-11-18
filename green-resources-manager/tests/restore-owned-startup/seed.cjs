'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { seed: seedEngine } = require('../restore-owned-profile/seed.cjs')
const { profiles } = require('../../electron/services/database-restore-startup')
async function seed(name) {
  const source = await seedEngine(`app-source-${name}`)
  const root = path.join(profiles, name)
  fs.mkdirSync(profiles, { recursive: true, mode: 0o700 })
  fs.mkdirSync(root, { mode: 0o700 })
  fs.mkdirSync(path.join(root, 'SaveData'), { mode: 0o700 })
  fs.writeFileSync(path.join(root, 'synthetic-profile.json'), JSON.stringify({ kind: 'grm-owned-app-restore-fixture', version: 1 }), { flag: 'wx', mode: 0o600 })
  fs.copyFileSync(path.join(source, 'database.db'), path.join(root, 'SaveData', 'database.db'), fs.constants.COPYFILE_EXCL)
  fs.cpSync(path.join(source, 'snapshot'), path.join(root, 'snapshot'), { recursive: true, errorOnExist: true, force: false })
  return root
}
module.exports = { seed }
if (require.main === module) seed(process.argv[2]).then(root => console.log(JSON.stringify({ ok: true, profile: root }))).catch(error => { console.error(error); process.exitCode = 1 })
