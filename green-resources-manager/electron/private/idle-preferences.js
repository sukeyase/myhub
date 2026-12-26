'use strict'

const DEFAULT_MINUTES = 5
const choices = [1, 3, 5, 10, 15]

function validMinutes(value) {
  return choices.includes(value)
}

function readIdleMinutes(store) {
  return store.withDatabase(db => {
    // Opening a version-one library does not require a migration or a write.
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='private_idle'").get()) {
      return DEFAULT_MINUTES
    }
    const value = db.prepare('SELECT minutes FROM private_idle WHERE singleton = 1').get()?.minutes
    if (!validMinutes(value)) throw new Error('PRIVATE_STORAGE_ERROR')
    return value
  })
}

function saveIdleMinutes(store, minutes) {
  if (!validMinutes(minutes)) throw new TypeError('PRIVATE_INVALID_INPUT')
  store.withDatabase(db => {
    db.exec('SAVEPOINT idle_preference')
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS private_idle (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        minutes INTEGER NOT NULL CHECK(minutes IN (1,3,5,10,15))
      )`)
      db.prepare(`INSERT INTO private_idle (singleton, minutes) VALUES (1, ?)
        ON CONFLICT(singleton) DO UPDATE SET minutes = excluded.minutes`).run(minutes)
      db.exec('RELEASE idle_preference')
    } catch (error) {
      db.exec('ROLLBACK TO idle_preference; RELEASE idle_preference')
      throw error
    }
  })
}

module.exports = { DEFAULT_MINUTES, validMinutes, readIdleMinutes, saveIdleMinutes }
