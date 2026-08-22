/**
 * Migration 005: resource_folders parentFolderId expression index
 *
 * Creates a json_valid-protected expression index on
 * resource_folders(pageId, json_extract(jsonData, '$.parentFolderId'))
 * to support efficient tree queries (listFolderChildren, BFS, etc.).
 *
 * The CASE WHEN json_valid guard prevents malformed JSON rows from
 * blocking index creation — they return NULL and the index builds
 * successfully regardless of data quality.
 *
 * This migration does NOT modify any rows. Data integrity is verified
 * by the migration test comparing pre- and post-migration row content.
 *
 * PRAGMA user_version is set by the migration-runner after successful
 * transaction commit. This migration must NOT set it directly.
 */

const REQUIRED_RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]

module.exports = {
  version: 5,
  name: 'folder-parent-index',

  up(db) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_resource_folders_parent
        ON resource_folders(
          pageId,
          CASE
            WHEN json_valid(jsonData) = 1
            THEN json_extract(jsonData, '$.parentFolderId')
            ELSE NULL
          END
        )
    `)
  },

  validate(db) {
    // 1. Index exists in sqlite_master and SQL contains json_valid guard
    const idx = db.prepare(
      "SELECT name, sql FROM sqlite_master WHERE type='index' AND name='idx_resource_folders_parent'"
    ).get()
    if (!idx) {
      throw new Error('idx_resource_folders_parent missing after migration')
    }
    if (!idx.sql.includes('json_valid')) {
      throw new Error('idx_resource_folders_parent missing json_valid guard')
    }

    // 2. PRAGMA index_list confirms the index is registered
    const list = db.prepare("PRAGMA index_list('resource_folders')").all()
    if (!list.some(r => r.name === 'idx_resource_folders_parent')) {
      throw new Error('idx_resource_folders_parent not found in index_list')
    }

    // 3. PRAGMA index_xinfo confirms column layout: [pageId, <expr>]
    const xinfo = db.prepare("PRAGMA index_xinfo('idx_resource_folders_parent')").all()
    if (xinfo.length < 2) {
      throw new Error('idx_resource_folders_parent has fewer than 2 columns')
    }
    // First column should be pageId (a named column)
    if (xinfo[0].name !== 'pageId') {
      throw new Error('idx_resource_folders_parent first column is not pageId')
    }
    // Second column is the CASE expression (unnamed — name is null)
    // xinfo[1].name === null is expected for an expression column

    // 4. Existing idx_resource_folders_page is intact
    const oldIdx = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_resource_folders_page'"
    ).get()
    if (!oldIdx) {
      throw new Error('idx_resource_folders_page missing after migration')
    }

    // 5. resource_folders table exists
    const table = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='resource_folders'"
    ).get()
    if (!table) {
      throw new Error('resource_folders table missing after migration')
    }

    // 6. Required resource tables are intact
    for (const t of REQUIRED_RESOURCE_TABLES) {
      const exists = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
      ).get(t)
      if (!exists) {
        throw new Error(`Resource table ${t} is missing after migration`)
      }
    }
  },
}
