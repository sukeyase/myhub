'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { canonicalResourceIdentity } = require('../database/resource-identity')
const { evaluateSourcePath } = require('../services/library-source-policy')
const { PRIVATE_RESOURCES_SCHEMA, privateSourceKey } = require('./private-import')
const {
  fault, exists, valueOf, snapshot, assertNoIdCollision, findUnsupportedRelations, describeProjection, countCatalogDependencies,
  assertMatchingSnapshot, validateStoredProjection, removeProjection, restoreProjection
} = require('./transfer-projection')

const LOCK = 'ordinary_transfer_lock'
const JOURNAL = 'private_transfer_journal'
const READ_LOCK = 'SELECT operation, active FROM ' + LOCK + ' WHERE singleton=1'
const CLASSIFICATIONS = new Set(['general', 'adult', 'unknown'])
const TYPES = new Set(['video', 'audio', 'singleImage', 'novel', 'other'])
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i

const lockOf = db => exists(db, LOCK) ? db.prepare(READ_LOCK).get() : undefined

function assertOrdinaryTransferClear(db) {
  if (lockOf(db)) throw fault('TRANSFER_PAUSED')
}

function fileState(filename, privateRoot) {
  try {
    if (typeof filename !== 'string' || !path.isAbsolute(filename) || filename.includes('\0')) throw new Error()
    const real = fs.realpathSync(filename)
    const relative = path.relative(privateSourceKey(privateRoot), privateSourceKey(real))
    if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
      throw new Error()
    }
    if (privateSourceKey(real) !== privateSourceKey(filename)) throw new Error()
    let current = filename
    let info
    while (true) {
      const stat = fs.lstatSync(current, { bigint: true })
      if (stat.isSymbolicLink()) throw new Error()
      info ??= stat
      const parent = path.dirname(current)
      if (parent === current) break
      current = parent
    }
    if (!info.isFile() || info.nlink !== 1n || info.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error()
    return { size: Number(info.size), stamp: [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':') }
  } catch {
    throw fault('TRANSFER_UNSUPPORTED_SOURCE')
  }
}

function readData(row, type, id) {
  const data = JSON.parse(row.jsonData)
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      (data.id !== undefined && valueOf(data.id) !== id) ||
      (data.resourceType !== undefined && canonicalResourceIdentity(valueOf(data.resourceType)) !== type)) {
    throw fault('TRANSFER_UNSUPPORTED_SOURCE')
  }
  return data
}

function resourcePath(data) {
  const locations = [valueOf(data.resourcePath), valueOf(data.filePath)].filter(value => value !== undefined && value !== null && value !== '')
  if (!locations.length || locations.some(value => typeof value !== 'string' || !path.isAbsolute(value)) ||
      locations.some(value => privateSourceKey(value) !== privateSourceKey(locations[0])) || valueOf(data.executablePath)) {
    throw fault('TRANSFER_UNSUPPORTED_SOURCE')
  }
  return locations[0]
}

function assertOrdinaryDestination(db, filename, id, data) {
  const rules = db.prepare('SELECT path,mode FROM library_source_rules').all()
  const canonicalProtected = rules.filter(rule => rule.mode === 'protected').map(rule => {
    try {
      return { ...rule, path: fs.realpathSync(rule.path) }
    } catch {
      throw fault('TRANSFER_DESTINATION_DENIED')
    }
  })
  if (evaluateSourcePath(filename, [...rules, ...canonicalProtected]).disposition !== 'general' ||
      valueOf(data.classification) && valueOf(data.classification) !== 'general' ||
      valueOf(data.isAdult) === true || valueOf(data.adult) === true ||
      ['adult', 'unknown'].includes(valueOf(data.rating)) || (data.id !== undefined && valueOf(data.id) !== id)) {
    throw fault('TRANSFER_DESTINATION_DENIED')
  }
}

function hasPrivateEdits(metadata) {
  return Object.keys(metadata).some(key => !['transferVersion', 'ordinaryLibraryId', 'projection'].includes(key))
}

function writableProjection(affected) {
  return affected.embeddedDependencies.length === 0 &&
    ['cover', 'dossiers', 'groups', 'categories', 'folders', 'other'].every(name => affected[name] === 0)
}

function databaseIdentity(db) {
  const canonical = fs.realpathSync(db.name)
  const info = fs.lstatSync(canonical, { bigint: true })
  if (!info.isFile() || info.nlink !== 1n || privateSourceKey(canonical) !== privateSourceKey(db.name)) {
    throw fault('TRANSFER_LIBRARY_MISMATCH')
  }
  return [privateSourceKey(canonical), String(info.dev), String(info.ino)]
}

function createLibraryTransfer({ ordinary, store, afterStep = () => {} }) {
  let previewed
  let busy = false

  function authorize(context) {
    if (context?.maintenance !== 'exclusive-offline' || context.ordinaryReadersPaused !== true ||
        context.ordinaryIndexesPaused !== true || context.ordinaryBackupsPaused !== true ||
        context.privateReadersPaused !== true || context.ordinaryArtifactsAccountedFor !== true ||
        !Number.isSafeInteger(context.generation) || context.generation < 1 ||
        typeof context.assertCurrent !== 'function' || !UUID.test(context.ordinaryLibraryId) ||
        !UUID.test(context.privateLibraryId) || context.ordinaryLibraryId === context.privateLibraryId) {
      throw fault('TRANSFER_MAINTENANCE_REQUIRED')
    }
    context.assertCurrent()
    if (ordinary.inTransaction || ordinary.pragma('user_version', { simple: true }) !== 8 ||
        ordinary.prepare('SELECT libraryId FROM media_playback_library WHERE singleton=1').get()?.libraryId !== context.ordinaryLibraryId) {
      throw fault('TRANSFER_LIBRARY_MISMATCH')
    }
  }

  function inPrivate(context, action) {
    context.assertCurrent()
    const outcome = store.withDatabase(db => {
      if (db.prepare('SELECT library_id FROM private_library WHERE singleton=1').get()?.library_id !== context.privateLibraryId) {
        return { error: fault('TRANSFER_LIBRARY_MISMATCH') }
      }
      try {
        return { value: action(db) }
      } catch (error) {
        return { error: error?.code?.startsWith('TRANSFER_') ? error : fault('TRANSFER_STORAGE_ERROR') }
      }
    })
    if (outcome.error) throw outcome.error
    return outcome.value
  }

  function withOwner(context, action) {
    if (busy) throw fault('TRANSFER_BUSY')
    busy = true
    try {
      authorize(context)
      ordinary.pragma('synchronous = FULL')
      ordinary.pragma('secure_delete = ON')
      ordinary.pragma('temp_store = MEMORY')
      // The trusted owner has already stopped every projection and closed other handles.
      // FAIL BUSY if an incompatible SQLite handle remains.
      if (ordinary.pragma('locking_mode = EXCLUSIVE', { simple: true }) !== 'exclusive') {
        throw fault('TRANSFER_MAINTENANCE_REQUIRED')
      }
      ordinary.transaction(() => {}).exclusive()
      return action()
    } finally {
      busy = false
    }
  }

  function requestIdentity(context, request) {
    const { direction, source, classification, targetLibraryId } = request ?? {}
    const requestKeys = direction === 'to-ordinary'
      ? ['direction', 'source', 'classification', 'targetLibraryId', 'targetPath', 'visibility']
      : ['direction', 'source', 'classification', 'targetLibraryId']
    if (!request || Object.keys(request).some(key => !requestKeys.includes(key)) ||
        (source && Object.keys(source).some(key => !['libraryId', 'type', 'id', 'generation'].includes(key)))) {
      throw fault('TRANSFER_INVALID_REQUEST')
    }
    if (!['to-private', 'to-ordinary'].includes(direction) || !TYPES.has(source?.type) ||
        typeof source.id !== 'string' || !source.id || source.id.length > 255 || /[\x00-\x1f\x7f]/.test(source.id) ||
        source.generation !== context.generation || !CLASSIFICATIONS.has(classification)) throw fault('TRANSFER_INVALID_REQUEST')
    const fromOrdinary = direction === 'to-private'
    if (source.libraryId !== (fromOrdinary ? context.ordinaryLibraryId : context.privateLibraryId) ||
        targetLibraryId !== (fromOrdinary ? context.privateLibraryId : context.ordinaryLibraryId)) {
      throw fault('TRANSFER_LIBRARY_MISMATCH')
    }
    if (!fromOrdinary && (classification !== 'general' || request.visibility !== 'ordinary' ||
        typeof request.targetPath !== 'string')) throw fault('TRANSFER_CONFIRMATION_REQUIRED')
    return { direction, type: source.type, id: source.id, classification, targetLibraryId,
      targetPath: fromOrdinary ? null : request.targetPath, generation: source.generation,
      ordinaryLibraryId: context.ordinaryLibraryId, privateLibraryId: context.privateLibraryId,
      databaseIdentity: databaseIdentity(ordinary) }
  }

  function privateRecord(db, id) {
    return exists(db, 'private_resources') ? db.prepare('SELECT * FROM private_resources WHERE id=?').get(id) : undefined
  }

  function buildPlan(context, identity) {
    const { direction, type, id, classification, privateLibraryId, targetPath } = identity
    const forward = direction === 'to-private'
    assertNoIdCollision(ordinary, type, id, forward)
    return inPrivate(context, db => {
      const record = privateRecord(db, id)
      if (forward && record) throw fault('TRANSFER_CONFLICT')
      const privateRoot = path.dirname(path.dirname(db.name))
      let projection
      let candidate
      let sourcePath
      let originalData
      let file
      let privateEdits = false
      if (forward) {
        projection = snapshot(ordinary, type, id)
        if (!projection[type]) throw fault('TRANSFER_NOT_FOUND')
        validateStoredProjection(ordinary, type, id, projection)
        originalData = readData(projection[type].rows[0], type, id)
        sourcePath = resourcePath(originalData)
        if (typeof valueOf(originalData.name) !== 'string' || !valueOf(originalData.name).trim()) {
          throw fault('TRANSFER_UNSUPPORTED_SOURCE')
        }
        file = fileState(sourcePath, privateRoot)
        const key = privateSourceKey(sourcePath)
        if (exists(db, 'private_resources') && db.prepare(
          'SELECT 1 FROM private_resources WHERE library_id=? AND (source_path=? OR source_key=?)'
        ).get(privateLibraryId, sourcePath, key)) throw fault('TRANSFER_CONFLICT')
        candidate = {
          id, library_id: privateLibraryId, source_path: sourcePath, source_key: key,
          display_name: valueOf(originalData.name), resource_type: type, classification,
          storage_mode: 'reference', object_id: null, size: file.size,
          metadata_json: JSON.stringify({ transferVersion: 1, ordinaryLibraryId: identity.ordinaryLibraryId, projection })
        }
      } else {
        if (!record || record.library_id !== privateLibraryId || record.resource_type !== type) throw fault('TRANSFER_NOT_FOUND')
        if (record.storage_mode !== 'reference' || record.object_id !== null || record.classification !== 'general' ||
            targetPath !== record.source_path || privateSourceKey(targetPath) !== record.source_key) {
          throw fault('TRANSFER_UNSUPPORTED_SOURCE')
        }
        assertMatchingSnapshot(ordinary, type, id, {})
        const metadata = JSON.parse(record.metadata_json)
        privateEdits = hasPrivateEdits(metadata)
        projection = metadata.projection
        if (metadata.transferVersion !== 1 || metadata.ordinaryLibraryId !== identity.ordinaryLibraryId) throw fault('TRANSFER_UNSUPPORTED_SOURCE')
        validateStoredProjection(ordinary, type, id, projection)
        originalData = readData(projection[type].rows[0], type, id)
        sourcePath = resourcePath(originalData)
        privateEdits ||= record.display_name !== valueOf(originalData.name)
        if (sourcePath !== record.source_path) throw fault('TRANSFER_CHANGED')
        assertOrdinaryDestination(ordinary, sourcePath, id, originalData)
        file = fileState(sourcePath, privateRoot)
        candidate = record
        projection[type].rows[0].jsonData = JSON.stringify({ ...originalData,
          contentRating: originalData.contentRating && typeof originalData.contentRating === 'object'
            ? { ...originalData.contentRating, value: 'general' } : 'general' })
      }
      const key = privateSourceKey(sourcePath)
      const ordinaryDb = privateSourceKey(ordinary.name)
      if (['', '-wal', '-shm', '-journal'].some(suffix => key === ordinaryDb + suffix)) {
        throw fault('TRANSFER_UNSUPPORTED_SOURCE')
      }
      const affected = describeProjection(projection, originalData, findUnsupportedRelations(ordinary, type, id, sourcePath))
      affected.other += countCatalogDependencies(db, type, id, sourcePath) + Number(privateEdits)
      return { identity, file, projection, candidate, affected }
    })
  }

  function preview(context, request) {
    return withOwner(context, () => {
      previewed = undefined
      assertOrdinaryTransferClear(ordinary)
      const plan = buildPlan(context, requestIdentity(context, request))
      const operation = randomUUID()
      previewed = { operation, plan }
      return {
        operation, affected: structuredClone(plan.affected), supported: writableProjection(plan.affected),
        historicalBackups: 'existing-snapshots-retain-previous-contents',
        originalFile: 'reference-preserved'
      }
    })
  }

  function privateWrite(context, action) {
    return inPrivate(context, db => {
      db.pragma('synchronous = FULL')
      return db.transaction(() => {
        context.assertCurrent()
        return action(db)
      }).immediate()
    })
  }

  function retireMatchingIntents(db, plan) {
    const candidates = db.prepare('SELECT operation,payload FROM ' + JOURNAL + " WHERE phase='intent' AND staged IS NULL").all()
    const retire = db.prepare('DELETE FROM ' + JOURNAL + " WHERE operation=? AND phase='intent' AND staged IS NULL")
    for (const row of candidates) {
      if (!UUID.test(row.operation)) continue
      let previous
      try {
        previous = JSON.parse(row.payload)
      } catch {
        continue
      }
      const generation = previous?.identity?.generation
      if (Number.isSafeInteger(generation) && generation > 0 &&
          isDeepStrictEqual({ ...previous, identity: { ...previous.identity, generation: plan.identity.generation } }, plan)) {
        retire.run(row.operation)
      }
    }
  }

  function start(context, operation, confirmation) {
    return withOwner(context, () => {
      assertOrdinaryTransferClear(ordinary)
      if (operation !== previewed?.operation || context.generation !== previewed.plan.identity.generation) {
        throw fault('TRANSFER_STALE')
      }
      const { plan } = previewed
      const { identity } = plan
      if (confirmation?.classification !== identity.classification || confirmation.targetLibraryId !== identity.targetLibraryId ||
          confirmation.historicalBackupsAcknowledged !== true ||
          (identity.direction === 'to-ordinary' &&
            (confirmation.visibility !== 'ordinary' || confirmation.targetPath !== identity.targetPath))) {
        throw fault('TRANSFER_CONFIRMATION_REQUIRED')
      }
      if (!writableProjection(plan.affected)) throw fault('TRANSFER_UNSUPPORTED_RELATION')
      if (identity.ordinaryLibraryId !== context.ordinaryLibraryId || identity.privateLibraryId !== context.privateLibraryId ||
        !isDeepStrictEqual(identity.databaseIdentity, databaseIdentity(ordinary))) {
        throw fault('TRANSFER_LIBRARY_MISMATCH')
      }
      const currentPlan = buildPlan(context, identity)
      if (!writableProjection(currentPlan.affected)) throw fault('TRANSFER_UNSUPPORTED_RELATION')
      if (!isDeepStrictEqual(plan, currentPlan)) throw fault('TRANSFER_CHANGED')
      previewed = undefined
      privateWrite(context, db => {
        db.exec(PRIVATE_RESOURCES_SCHEMA)
        db.exec('CREATE TABLE IF NOT EXISTS ' + JOURNAL + ' (operation TEXT PRIMARY KEY, phase TEXT NOT NULL, ' +
          'payload TEXT NOT NULL, staged TEXT)')
        // The ordinary lock is clear under the exclusive owner. Supersede only matching unpublished plans.
        retireMatchingIntents(db, plan)
        db.prepare('INSERT INTO ' + JOURNAL + ' VALUES (?,?,?,NULL)').run(operation, 'intent', JSON.stringify(plan))
      })
      afterStep('intent')
      ordinary.transaction(() => {
        ordinary.exec('CREATE TABLE IF NOT EXISTS ' + LOCK + ' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), ' +
          'operation TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)))')
        ordinary.prepare('INSERT INTO ' + LOCK + ' VALUES (1,?,0)').run(operation)
      }).immediate()
      afterStep('preflight')
      activate(context, operation, JSON.stringify(plan))
      afterStep('prepared')
      return resume(context, operation)
    })
  }

  function journal(context, operation) {
    return inPrivate(context, db => exists(db, JOURNAL)
      ? db.prepare('SELECT phase,payload,staged FROM ' + JOURNAL + ' WHERE operation=?').get(operation)
      : undefined)
  }

  function transition(db, operation, from, to, payload, staged = null) {
    if (db.prepare('UPDATE ' + JOURNAL + ' SET phase=?,payload=?,staged=? WHERE operation=? AND phase=?')
      .run(to, payload, staged, operation, from).changes !== 1) throw fault('TRANSFER_CHANGED')
  }

  function activate(context, operation, payload) {
    privateWrite(context, db => transition(db, operation, 'intent', 'prepared', payload))
    ordinary.prepare('UPDATE ' + LOCK + ' SET active=1 WHERE operation=?').run(operation)
  }

  function scrubOrdinary() {
    if (ordinary.pragma('journal_mode', { simple: true }) === 'wal') {
      if (ordinary.pragma('wal_checkpoint(TRUNCATE)')[0]?.busy !== 0) throw fault('TRANSFER_PAUSED')
    }
    ordinary.exec('VACUUM')
    if (ordinary.pragma('journal_mode', { simple: true }) === 'wal') {
      if (ordinary.pragma('wal_checkpoint(TRUNCATE)')[0]?.busy !== 0) throw fault('TRANSFER_PAUSED')
    }
  }

  function resume(context, operation) {
    const lock = lockOf(ordinary)
    if (lock && lock.operation !== operation) throw fault('TRANSFER_PAUSED')
    let entry = journal(context, operation)

    if (!entry) throw fault('TRANSFER_RECOVERY_REQUIRED')
    let plan
    try {
      plan = JSON.parse(entry.payload)
      if (!plan?.identity) throw fault('TRANSFER_RECOVERY_REQUIRED')
    } catch {
      throw fault('TRANSFER_RECOVERY_REQUIRED')
    }
    const { identity } = plan
    const { direction, type, id } = identity
    if (identity.ordinaryLibraryId !== context.ordinaryLibraryId || identity.privateLibraryId !== context.privateLibraryId ||
        !isDeepStrictEqual(identity.databaseIdentity, databaseIdentity(ordinary))) {
      throw fault('TRANSFER_LIBRARY_MISMATCH')
    }
    if (!lock && entry.phase !== 'done') throw fault('TRANSFER_RECOVERY_REQUIRED')
    if (entry.phase === 'intent') {
      if (lock.active !== 0) throw fault('TRANSFER_RECOVERY_REQUIRED')
      activate(context, operation, entry.payload)
      entry = journal(context, operation)
    } else if (lock?.active === 0) {
      if (entry.phase !== 'prepared') throw fault('TRANSFER_RECOVERY_REQUIRED')
      ordinary.prepare('UPDATE ' + LOCK + ' SET active=1 WHERE operation=?').run(operation)
    }
    const forward = direction === 'to-private'
    if (entry.phase !== 'done') {
      validateStoredProjection(ordinary, type, id, plan.projection)
      if (!forward) assertOrdinaryDestination(ordinary, plan.candidate.source_path, id,
        readData(plan.projection[type].rows[0], type, id))
    }
    const expectPrivate = (db, expected) => {
      const current = privateRecord(db, id)
      if (countCatalogDependencies(db, type, id, plan.candidate.source_path) ||
          (!forward && current && hasPrivateEdits(JSON.parse(current.metadata_json)))) {
        throw fault('TRANSFER_UNSUPPORTED_RELATION')
      }
      if (!isDeepStrictEqual(current, expected)) throw fault('TRANSFER_CHANGED')
    }
    const validateFile = db => {
      if (!isDeepStrictEqual(fileState(plan.candidate.source_path, path.dirname(path.dirname(db.name))), plan.file)) {
        throw fault('TRANSFER_CHANGED')
      }
    }
    while (entry.phase !== 'done') {
      context.assertCurrent()
      assertNoIdCollision(ordinary, type, id, true)
      if (countCatalogDependencies(ordinary, type, id, plan.candidate.source_path)) {
        throw fault('TRANSFER_UNSUPPORTED_RELATION')
      }
      const phase = entry.phase
      const results = {
        prepared() {
          privateWrite(context, db => {
            assertMatchingSnapshot(ordinary, type, id, forward ? plan.projection : {})
            expectPrivate(db, forward ? undefined : plan.candidate)
            validateFile(db)
            transition(db, operation, phase, 'copied', entry.payload,
              JSON.stringify(forward ? plan.candidate : plan.projection))
          })
          return 'copied'
        },
        copied() {
          if (!isDeepStrictEqual(JSON.parse(entry.staged), forward ? plan.candidate : plan.projection)) throw fault('TRANSFER_CHANGED')
          privateWrite(context, db => {
            assertMatchingSnapshot(ordinary, type, id, forward ? plan.projection : {})
            expectPrivate(db, forward ? undefined : plan.candidate)
            validateFile(db)
            transition(db, operation, phase, 'verified', entry.payload, entry.staged)
          })
          return 'verified'
        },
        verified() {
          const staged = JSON.parse(entry.staged)
          if (!isDeepStrictEqual(staged, forward ? plan.candidate : plan.projection)) throw fault('TRANSFER_CHANGED')
          if (!forward) {
            inPrivate(context, db => {
              expectPrivate(db, plan.candidate)
              validateFile(db)
            })
            ordinary.transaction(() => {
              const current = snapshot(ordinary, type, id)
              if (isDeepStrictEqual(current, staged)) return
              assertMatchingSnapshot(ordinary, type, id, {})
              if (!writableProjection(describeProjection({}, {}, findUnsupportedRelations(ordinary, type, id,
                plan.candidate.source_path)))) throw fault('TRANSFER_UNSUPPORTED_RELATION')
              restoreProjection(ordinary, type, id, staged)
            }).immediate()
            afterStep('ordinary-committed')
          }
          privateWrite(context, db => {
            if (forward) {
              expectPrivate(db, undefined)
              validateFile(db)
              assertMatchingSnapshot(ordinary, type, id, plan.projection)
              db.prepare('INSERT INTO private_resources (id,library_id,source_path,source_key,display_name,resource_type,' +
                'classification,storage_mode,object_id,size,metadata_json) VALUES ' +
                '(@id,@library_id,@source_path,@source_key,@display_name,@resource_type,@classification,@storage_mode,' +
                '@object_id,@size,@metadata_json)').run(staged)
            }
            transition(db, operation, phase, 'committed', entry.payload)
          })
          return 'committed'
        },
        committed() {
          inPrivate(context, db => {
            expectPrivate(db, plan.candidate)
            validateFile(db)
          })
          if (forward) {
            ordinary.transaction(() => {
              if (!writableProjection(describeProjection({}, {}, findUnsupportedRelations(ordinary, type, id,
                plan.candidate.source_path)))) throw fault('TRANSFER_UNSUPPORTED_RELATION')
              if (Object.keys(snapshot(ordinary, type, id)).length) removeProjection(ordinary, type, id, plan.projection)
            }).immediate()
            scrubOrdinary()
          } else {
            assertMatchingSnapshot(ordinary, type, id, plan.projection)
          }
          privateWrite(context, db => {
            if (!forward) {
              expectPrivate(db, plan.candidate)
              db.prepare('DELETE FROM private_resources WHERE id=?').run(id)
            }
            transition(db, operation, phase, 'cleaned', entry.payload)
          })
          return 'cleaned'
        },
        cleaned() {
          privateWrite(context, db => {
            expectPrivate(db, forward ? plan.candidate : undefined)
            assertMatchingSnapshot(ordinary, type, id, forward ? {} : plan.projection)
            transition(db, operation, phase, 'done', JSON.stringify({ identity }))
          })
          return 'done'
        }
      }
      if (!Object.hasOwn(results, phase)) throw fault('TRANSFER_RECOVERY_REQUIRED')
      const next = results[phase]()
      if (next !== 'done') afterStep(next)
      entry = journal(context, operation)
    }
    context.assertCurrent()
    if (lock) ordinary.prepare('DELETE FROM ' + LOCK + ' WHERE operation=?').run(operation)
    return { phase: 'done' }
  }

  function recover(context, operation) {
    return withOwner(context, () => {
      if (!UUID.test(operation)) throw fault('TRANSFER_INVALID_REQUEST')
      return resume(context, operation)
    })
  }

  const pending = context => withOwner(context, () => lockOf(ordinary)?.operation ?? null)

  return { preview, start, recover, pending }
}

module.exports = { assertOrdinaryTransferClear, createLibraryTransfer }
