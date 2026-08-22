/**
 * Migration 003: create resource_folders table
 *
 * Creates the independent resource_folders table for Phase 8 classification
 * folder support. This table stores folder records separately from regular
 * resource tables, avoiding type confusion and query pollution.
 *
 * PRAGMA user_version is set by the migration-runner after successful
 * transaction commit. This migration must NOT set it directly.
 */

const REQUIRED_RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]

module.exports = {
  version: 3,
  name: 'create-resource-folders-table',

  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS resource_folders (
        id TEXT PRIMARY KEY,
        pageId TEXT NOT NULL,
        resourceType TEXT NOT NULL,
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `)

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_resource_folders_page
        ON resource_folders(pageId, resourceType)
    `)
  },

  validate(db) {
    // 1. Verify new table structure
    const cols = db.prepare("PRAGMA table_info('resource_folders')").all()
    const colNames = cols.map(c => c.name)
    for (const required of ['id', 'pageId', 'resourceType', 'jsonData']) {
      if (!colNames.includes(required)) {
        throw new Error(`resource_folders missing column: ${required}`)
      }
    }

    // 2. Verify index exists
    const idx = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_resource_folders_page'"
    ).get()
    if (!idx) {
      throw new Error('resource_folders index missing')
    }

    // 3. Verify existing resource tables are intact
    for (const table of REQUIRED_RESOURCE_TABLES) {
      const exists = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
      ).get(table)
      if (!exists) {
        throw new Error(`Resource table ${table} is missing after migration`)
      }
    }
  },
}
