'use strict'

const { createHash } = require('node:crypto')
const { assertOrdinaryLibraryIdentity } = require('./library-policy-repository')
const { RESOURCE_TYPE_TO_TABLE } = require('./resource-table-map')
const { canonicalResourceIdentity } = require('./resource-identity')

const { canonicalizeTag } = require('../utils/tag-normalization')

const MAX_COVER_BYTES = 12 * 1024 * 1024
const COVER_NAME = /^[a-f0-9]{64}\.jpg$/
const CREATOR_KINDS = new Set(['creator_avatar', 'creator_cover'])
const KINDS = new Set(['resource', 'media_group', 'dossier_avatar', 'dossier_banner', 'folder', ...CREATOR_KINDS])
const isCreatorCover = target => CREATOR_KINDS.has(target.targetKind)
const KEY = ' WHERE targetKind=@targetKind AND targetType=@targetType AND targetId=@targetId'
const hasTable = (db, name) => db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)
const hashName = bytes => createHash('sha256').update(bytes).digest('hex') + '.jpg'
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 256 && !/[\u0000-\u001f]/.test(id)

function normalizeTarget(input) {
  if (!input || Object.keys(input).length !== 3 || !KINDS.has(input.targetKind) ||
      !validId(input.targetId) || typeof input.targetType !== 'string' || input.targetType.length > 64) return null
  const targetType = input.targetKind === 'resource' ? canonicalResourceIdentity(input.targetType) : ''
  if (targetType === null || (input.targetKind !== 'resource' && input.targetType !== '')) return null
  if (isCreatorCover(input) && canonicalizeTag(input.targetId)?.tagCanonical !== input.targetId) return null
  return { targetKind: input.targetKind, targetType, targetId: input.targetId }
}

const ownerRules = {
  media_groups: "targetKind='media_group'",
  resource_dossiers: "targetKind IN ('dossier_avatar','dossier_banner')",
  resource_folders: "targetKind='folder'",
}
for (const table of new Set(Object.values(RESOURCE_TYPE_TO_TABLE))) {
  const types = Object.keys(RESOURCE_TYPE_TO_TABLE).filter(type => RESOURCE_TYPE_TO_TABLE[type] === table)
  ownerRules[table] = "targetKind='resource' AND targetType IN (" + types.map(type => "'" + type + "'").join(',') + ')'
}

const coverTableSql = (table, kinds) => `
    CREATE TABLE IF NOT EXISTS ${table} (
      targetKind TEXT NOT NULL CHECK (targetKind IN (${kinds})),
      targetType TEXT NOT NULL,
      targetId TEXT NOT NULL,
      coverFileName TEXT CHECK (coverFileName IS NULL OR (
        length(coverFileName)=68 AND substr(coverFileName,65)='.jpg' AND substr(coverFileName,1,64) NOT GLOB '*[^a-f0-9]*'
      )),
      sourceResourceType TEXT,
      sourceResourceId TEXT,
      focalX REAL NOT NULL DEFAULT 50 CHECK (focalX BETWEEN 0 AND 100),
      focalY REAL NOT NULL DEFAULT 18 CHECK (focalY BETWEEN 0 AND 100),
      width INTEGER,
      height INTEGER,
      aspectRatio REAL,
      updatedAtMs INTEGER NOT NULL,
      PRIMARY KEY (targetKind,targetType,targetId)
    );`

const RESOURCE_OVERRIDES = 'resource_cover_overrides'
const CREATOR_OVERRIDES = 'resource_creator_cover_overrides'
const tableFor = target => isCreatorCover(target) ? CREATOR_OVERRIDES : RESOURCE_OVERRIDES
const references = db => hasTable(db, CREATOR_OVERRIDES)
  ? '(SELECT * FROM resource_cover_overrides UNION ALL SELECT * FROM resource_creator_cover_overrides)'
  : RESOURCE_OVERRIDES

function ensureCoverOverrideSchema(db, target) {
  if (db.pragma('user_version', { simple: true }) !== 8) return false
  const installCreators = target && isCreatorCover(target) && !hasTable(db, CREATOR_OVERRIDES)
  if (installCreators) {
    db.exec(coverTableSql(CREATOR_OVERRIDES, "'creator_avatar','creator_cover'") + `
      CREATE INDEX IF NOT EXISTS resource_creator_cover_overrides_by_file ON resource_creator_cover_overrides(coverFileName);
      DROP TRIGGER IF EXISTS cover_override_release_asset;
    `)
  }
  db.exec(coverTableSql(RESOURCE_OVERRIDES, "'resource','media_group','dossier_avatar','dossier_banner','folder'") + `
    CREATE INDEX IF NOT EXISTS resource_cover_overrides_by_file ON resource_cover_overrides(coverFileName);
    CREATE TABLE IF NOT EXISTS resource_cover_assets (
      coverFileName TEXT PRIMARY KEY NOT NULL,
      jpeg BLOB NOT NULL CHECK (length(jpeg) BETWEEN 4 AND 12582912)
    );
    CREATE TABLE IF NOT EXISTS resource_cover_cleanup (
      coverFileName TEXT PRIMARY KEY NOT NULL
    ) WITHOUT ROWID;
  `)
  const owners = references(db)
  function releaseAfterDelete(trigger, table) {
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS ${trigger} AFTER DELETE ON ${table}
      WHEN OLD.coverFileName IS NOT NULL AND NOT EXISTS(
        SELECT 1 FROM ${owners} WHERE coverFileName=OLD.coverFileName
      )
      BEGIN
        INSERT OR IGNORE INTO resource_cover_cleanup VALUES (OLD.coverFileName);
        DELETE FROM resource_cover_assets WHERE coverFileName=OLD.coverFileName;
      END;
    `)
  }
  releaseAfterDelete('cover_override_release_asset', RESOURCE_OVERRIDES)
  if (hasTable(db, CREATOR_OVERRIDES)) releaseAfterDelete('creator_cover_override_release_asset', CREATOR_OVERRIDES)
  for (const [table, filter] of Object.entries(ownerRules)) {
    if (!hasTable(db, table)) continue
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS grm_cover_owner_delete_${table} AFTER DELETE ON "${table}"
      BEGIN
        DELETE FROM resource_cover_overrides WHERE targetId=OLD.id AND ${filter};
      END;
    `)
  }
  return true
}

function readCoverOverride(db, input) {
  const target = normalizeTarget(input)
  if (!target || !hasTable(db, tableFor(target))) return null
  return db.prepare('SELECT * FROM ' + tableFor(target) + KEY).get(target) || null
}

function readCreatorCoverOverrides(db, targets) {
  if (!targets.length || !hasTable(db, CREATOR_OVERRIDES)) return []
  return db.prepare(`
    SELECT o.* FROM resource_creator_cover_overrides o
    JOIN json_each(?) ids ON ids.value=o.targetId
    WHERE o.targetType='' AND o.targetKind IN ('creator_avatar', 'creator_cover')
  `).all(JSON.stringify([...new Set(targets.map(target => target.targetId))]))
}

function readCoverAsset(db, name) {
  if (typeof name !== 'string' || !COVER_NAME.test(name) || !hasTable(db, 'resource_cover_assets') || !hasTable(db, 'resource_cover_overrides')) return null
  const asset = db.prepare(`
    SELECT jpeg FROM resource_cover_assets
    WHERE coverFileName=? AND length(jpeg) BETWEEN 4 AND 12582912
      AND EXISTS(SELECT 1 FROM ${references(db)} WHERE coverFileName=resource_cover_assets.coverFileName)
  `).pluck().get(name)
  return Buffer.isBuffer(asset) && asset[0] === 255 && asset[1] === 216 && hashName(asset) === name ? asset : null
}


function writeCoverOverride(db, row, bytes) {
  assertOrdinaryLibraryIdentity(db, row, { libraryId: row.targetLibraryId }, { libraryId: row.sourceLibraryId })
  if (bytes) {
    db.prepare(`
      INSERT INTO resource_cover_assets (coverFileName,jpeg) VALUES (?,?)
      ON CONFLICT(coverFileName) DO UPDATE SET jpeg=excluded.jpeg WHERE jpeg!=excluded.jpeg
    `).run(row.coverFileName, bytes)
  }
  db.prepare(`
    INSERT INTO ${tableFor(row)} (targetKind,targetType,targetId,coverFileName,sourceResourceType,sourceResourceId,
      focalX,focalY,width,height,aspectRatio,updatedAtMs)
    VALUES (@targetKind,@targetType,@targetId,@coverFileName,@sourceResourceType,@sourceResourceId,@focalX,@focalY,@width,@height,@aspectRatio,@updatedAtMs)
    ON CONFLICT(targetKind,targetType,targetId) DO UPDATE SET
      coverFileName=excluded.coverFileName,sourceResourceType=excluded.sourceResourceType,sourceResourceId=excluded.sourceResourceId,
      focalX=excluded.focalX,focalY=excluded.focalY,width=excluded.width,height=excluded.height,
      aspectRatio=excluded.aspectRatio,updatedAtMs=excluded.updatedAtMs
  `).run(row)
}

function deleteCoverOverride(db, target) {
  assertOrdinaryLibraryIdentity(db, target)
  if (hasTable(db, tableFor(target))) db.prepare('DELETE FROM ' + tableFor(target) + KEY).run(target)
}

function deleteUnreferencedAsset(db, name) {
  if (!name || !COVER_NAME.test(name)) return
  db.prepare(`
    DELETE FROM resource_cover_assets WHERE coverFileName=?
      AND NOT EXISTS(SELECT 1 FROM ${references(db)} WHERE coverFileName=?)
  `).run(name, name)
  db.prepare(`
    INSERT OR IGNORE INTO resource_cover_cleanup SELECT ?
    WHERE NOT EXISTS(SELECT 1 FROM ${references(db)} WHERE coverFileName=?)
  `).run(name, name)
}

function coverOwners(db, name) {
  if (!COVER_NAME.test(name || '') || !hasTable(db, 'resource_cover_overrides')) return []
  return db.prepare(`SELECT targetKind,targetType,targetId FROM ${references(db)} WHERE coverFileName=?`).all(name)
}

function deleteDossierCovers(db, id) {
  if (!hasTable(db, 'resource_cover_overrides') || !ensureCoverOverrideSchema(db)) return
  db.prepare("DELETE FROM resource_cover_overrides WHERE targetKind IN ('dossier_avatar','dossier_banner') AND targetId=?").run(id)
}

module.exports = {
  ensureCoverOverrideSchema, normalizeTarget, isCreatorCover, readCreatorCoverOverrides, validId, hasTable, readCoverOverride, readCoverAsset,
  writeCoverOverride, deleteCoverOverride, deleteUnreferencedAsset, coverOwners, deleteDossierCovers, MAX_COVER_BYTES, COVER_NAME, hashName,
}
