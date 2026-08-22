/**
 * Migration 006: media_groups + media_group_members
 *
 * Creates the cross-media resource group tables that allow associating
 * a primary video resource with companion files (covers, subtitles,
 * audio tracks, attachments, etc.) as one logical entity.
 *
 * Constraints:
 * - CHECK(role IN (...))  — database-enforced role whitelist
 * - uq_mgm_group_main     — partial UNIQUE: at most one main per group
 * - uq_mgm_resource_identity — global UNIQUE: each resource in at most one group
 * - ON DELETE CASCADE     — dissolving a group auto-removes members
 *
 * PRAGMA user_version is set by the migration-runner after successful
 * transaction commit. This migration must NOT set it directly.
 */

const REQUIRED_RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]

module.exports = {
  version: 6,
  name: 'media-groups',

  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS media_groups (
        id                TEXT PRIMARY KEY,
        pageId            TEXT NOT NULL,
        canonicalGroupKey TEXT NOT NULL,
        displayName       TEXT NOT NULL DEFAULT '',
        version           INTEGER NOT NULL DEFAULT 0,
        createdAt         TEXT NOT NULL,
        updatedAt         TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_media_groups_page_key
        ON media_groups(pageId, canonicalGroupKey);

      CREATE TABLE IF NOT EXISTS media_group_members (
        id              TEXT PRIMARY KEY,
        groupId         TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE,
        resourceType    TEXT NOT NULL,
        resourceId      TEXT NOT NULL,
        role            TEXT NOT NULL DEFAULT 'gallery'
                          CHECK(role IN ('main','cover','alternateVideo','gallery','subtitle','audioTrack','attachment')),
        sortOrder       INTEGER NOT NULL DEFAULT 0,
        addedAt         TEXT NOT NULL,
        updatedAt       TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_mgm_group_main
        ON media_group_members(groupId) WHERE role = 'main';

      CREATE UNIQUE INDEX IF NOT EXISTS uq_mgm_resource_identity
        ON media_group_members(resourceType, resourceId);

      CREATE INDEX IF NOT EXISTS idx_mgm_group
        ON media_group_members(groupId);
    `)
  },

  validate(db) {
    // 1. Tables exist
    for (const t of ['media_groups', 'media_group_members']) {
      const r = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name = ?"
      ).get(t)
      if (!r) throw new Error(`${t} table missing after migration`)
    }

    // 2. PRAGMA table_info — column verification
    const mgCols = db.prepare("PRAGMA table_info('media_groups')").all().map(c => c.name)
    for (const col of ['id','pageId','canonicalGroupKey','displayName','version','createdAt','updatedAt']) {
      if (!mgCols.includes(col)) throw new Error(`media_groups missing column: ${col}`)
    }
    const mgmCols = db.prepare("PRAGMA table_info('media_group_members')").all().map(c => c.name)
    for (const col of ['id','groupId','resourceType','resourceId','role','sortOrder','addedAt','updatedAt']) {
      if (!mgmCols.includes(col)) throw new Error(`media_group_members missing column: ${col}`)
    }

    // 3. PRAGMA index_list — unique index verification
    const idxList = db.prepare("PRAGMA index_list('media_group_members')").all()
    const idxByName = {}
    for (const i of idxList) idxByName[i.name] = i

    const uqRes = idxByName['uq_mgm_resource_identity']
    if (!uqRes) throw new Error('uq_mgm_resource_identity missing')
    if (!uqRes.unique) throw new Error('uq_mgm_resource_identity is not UNIQUE')

    // 4. PRAGMA index_info — column order verification
    const uqCols = db.prepare("PRAGMA index_info('uq_mgm_resource_identity')").all().map(c => c.name)
    if (uqCols.length < 2) throw new Error('uq_mgm_resource_identity has fewer than 2 columns')
    if (uqCols[0] !== 'resourceType' || uqCols[1] !== 'resourceId') {
      throw new Error('uq_mgm_resource_identity column order mismatch: expected resourceType,resourceId')
    }

    // 5. Partial main index — unique + WHERE clause
    const uqMain = idxByName['uq_mgm_group_main']
    if (!uqMain) throw new Error('uq_mgm_group_main missing')
    if (!uqMain.unique) throw new Error('uq_mgm_group_main is not UNIQUE')

    const mainIdxSql = db.prepare(
      "SELECT sql FROM sqlite_master WHERE type='index' AND name='uq_mgm_group_main'"
    ).get()
    const normMainSql = (mainIdxSql.sql || '').replace(/\s+/g, ' ').toLowerCase()
    if (!normMainSql.includes("where role = 'main'") && !normMainSql.includes("where role='main'")) {
      throw new Error('uq_mgm_group_main missing WHERE role=main clause')
    }

    // 6. CHECK constraint verification from sqlite_master.sql
    const mgmTableSql = db.prepare(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='media_group_members'"
    ).get()
    const normTableSql = (mgmTableSql.sql || '').replace(/\s+/g, ' ').toLowerCase()
    if (!normTableSql.includes("check(role in ('main'")) {
      throw new Error('media_group_members missing CHECK(role IN (...)) constraint')
    }

    // 7. idx_mgm_group exists (ordinary index)
    if (!idxByName['idx_mgm_group']) throw new Error('idx_mgm_group missing')

    // 8. idx_media_groups_page_key exists (ordinary index)
    const mgIdxList = db.prepare("PRAGMA index_list('media_groups')").all()
    if (!mgIdxList.some(i => i.name === 'idx_media_groups_page_key')) {
      throw new Error('idx_media_groups_page_key missing')
    }

    // 9. Existing 10 resource tables intact
    for (const t of REQUIRED_RESOURCE_TABLES) {
      const exists = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
      ).get(t)
      if (!exists) throw new Error(`Resource table ${t} is missing after migration`)
    }

    // 10. Automated insert rejection tests — database-level enforcement
    const now = new Date().toISOString()

    // First, create a parent media_groups row so FK is satisfied
    db.prepare(`INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt)
      VALUES (?,?,?,?,0,?,?)`).run('mg_val_g', 'videos', 'videos::val', 'Validate Test Group', now, now)

    // 10a. CHECK rejects illegal role
    let rejectedRole = false
    try {
      db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?)`)
        .run('mgm_val_r1', 'mg_val_g', 'video', 'r_ill_1', 'invalidRole', now, now)
    } catch (_) { rejectedRole = true }
    if (!rejectedRole) {
      try { db.prepare("DELETE FROM media_group_members WHERE id = 'mgm_val_r1'").run() } catch (_) {}
    }

    // 10b. UNIQUE rejects same resource in two groups
    db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?)`)
      .run('mgm_val_1', 'mg_val_g', 'video', 'r_val_1', 'main', now, now)

    let rejectedUnique = false
    try {
      // Create a second group
      db.prepare(`INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt)
        VALUES (?,?,?,?,0,?,?)`).run('mg_val_g2', 'videos', 'videos::val2', 'Validate Test Group 2', now, now)
      db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?)`)
        .run('mgm_val_2', 'mg_val_g2', 'video', 'r_val_1', 'cover', now, now)
    } catch (_) { rejectedUnique = true }
    // Clean up if second insert succeeded
    try { db.prepare("DELETE FROM media_group_members WHERE id = 'mgm_val_2'").run() } catch (_) {}
    try { db.prepare("DELETE FROM media_groups WHERE id = 'mg_val_g2'").run() } catch (_) {}

    // 10c. Partial UNIQUE rejects two mains in same group
    let rejectedPartial = false
    try {
      db.prepare(`INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?)`)
        .run('mgm_val_3', 'mg_val_g', 'video', 'r_val_2', 'main', now, now)
    } catch (_) { rejectedPartial = true }
    // Clean up if succeeded
    try { db.prepare("DELETE FROM media_group_members WHERE id = 'mgm_val_3'").run() } catch (_) {}

    // Cleanup validate test rows
    try { db.prepare("DELETE FROM media_group_members WHERE id IN ('mgm_val_1','mgm_val_2','mgm_val_3')").run() } catch (_) {}
    try { db.prepare("DELETE FROM media_groups WHERE id IN ('mg_val_g','mg_val_g2')").run() } catch (_) {}

    // Assert all rejections worked
    if (!rejectedRole) throw new Error('CHECK(role) constraint did not reject illegal role')
    if (!rejectedUnique) throw new Error('uq_mgm_resource_identity did not reject same resource in two groups')
    if (!rejectedPartial) throw new Error('uq_mgm_group_main did not reject second main in same group')
  },
}
