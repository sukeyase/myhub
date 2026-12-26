'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { performance } = require('node:perf_hooks')

const PRIVATE_RESOURCES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS private_resources (
    id TEXT PRIMARY KEY NOT NULL,
    library_id TEXT NOT NULL,
    source_path TEXT NOT NULL,
    source_key TEXT NOT NULL,
    display_name TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    classification TEXT NOT NULL CHECK (classification IN ('general', 'adult', 'unknown')),
    storage_mode TEXT NOT NULL CHECK (storage_mode IN ('reference', 'managed')),
    object_id TEXT,
    size INTEGER NOT NULL CHECK (size >= 0),
    metadata_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE (library_id, source_path),
    UNIQUE (library_id, source_key)
  )
`
const SELECTIONS = { file: ['openFile'], files: ['openFile', 'multiSelections'], directory: ['openDirectory'] }
const MODES = new Set(['reference', 'managed'])
const CLASSIFICATIONS = new Set(['general', 'adult', 'unknown'])
const PLAN_TTL_MS = 5 * 60 * 1000
const MAX_ENTRIES = 10000
const PAGE_SIZE = 100
const TYPES = new Map([
  ['singleImage', new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif'])],
  ['video', new Set(['.mp4', '.mkv', '.webm', '.mov', '.avi'])],
  ['audio', new Set(['.mp3', '.m4a', '.flac', '.wav', '.ogg', '.opus'])],
  ['novel', new Set(['.txt', '.epub'])],
  ['manga', new Set(['.cbz', '.cbr'])],
  ['software', new Set(['.exe', '.msi'])]
])

function fault(code) {
  return Object.assign(new Error(code), { code })
}

function privateSourceKey(value) {
  const normalized = path.normalize(value)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function within(root, source) {
  const relative = path.relative(privateSourceKey(root), privateSourceKey(source))
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
}

function tableExists(db) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'private_resources'").get())
}

function counts() {
  return { total: 0, added: 0, conflict: 0, skipped: 0, failed: 0, pending: 0 }
}

function tally(summary, outcome, classification) {
  summary.total += 1
  summary[outcome === 'added' && classification === 'unknown' ? 'pending' : outcome] += 1
}

function fingerprint(stat) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
}

function resourceType(filename) {
  const extension = path.extname(filename).toLowerCase()
  for (const [type, extensions] of TYPES) if (extensions.has(extension)) return type
  return 'other'
}

function sameContext(a, b) {
  return a && a.libraryId === b.libraryId && a.generation === b.generation
}

function createPrivateImportService({ root, store, managed, dialog }) {
  const protectedRoot = path.resolve(root)
  let active
  let plan
  let reviewPage

  function check(context) {
    context.assertCurrent()
    if (context.signal?.aborted || typeof context.libraryId !== 'string' || !context.libraryId) {
      throw fault('PRIVATE_LOCKED')
    }
  }

  function database(context, fn) {
    check(context)
    return store.withDatabase(db => {
      if (db.prepare('SELECT library_id FROM private_library WHERE singleton = 1').get()?.library_id !== context.libraryId) {
        throw fault('PRIVATE_LOCKED')
      }
      return fn(db)
    })
  }

  function clearPlan(context) {
    if (!sameContext(plan, context)) return
    clearTimeout(plan.timer)
    plan = undefined
  }

  function revoke(context) {
    clearPlan(context)
    if (sameContext(reviewPage, context)) reviewPage = undefined
    if (sameContext(active, context)) active.abort.abort()
    managed?.revokeAll?.()
  }

  function runContext(context, phase) {
    check(context)
    if (active) throw fault('PRIVATE_BUSY')
    const run = { ...context, phase, abort: new AbortController() }
    active = run
    run.assertCurrent = () => {
      check(context)
      if (run.abort.signal.aborted) throw fault('PRIVATE_IMPORT_CANCELLED')
    }
    run.assertWritable = () => {
      run.assertCurrent()
      context.assertWritable?.()
    }
    run.signal = run.abort.signal
    return run
  }

  async function inspect(source, canonicalRoot, checkCurrent) {
    checkCurrent()
    if (!within(protectedRoot, source) && !within(canonicalRoot, source)) {
      const real = await fs.realpath(source)
      checkCurrent()
      if (privateSourceKey(real) !== privateSourceKey(source) || within(canonicalRoot, real)) return undefined
      let ancestor = source
      let info
      while (true) {
        const stat = await fs.lstat(ancestor, { bigint: true })
        checkCurrent()
        if (stat.isSymbolicLink()) return undefined
        info ??= stat
        const parent = path.dirname(ancestor)
        if (parent === ancestor) break
        ancestor = parent
      }
      return info
    }
    return undefined
  }

  async function preview(context, payload) {
    if (!Object.hasOwn(SELECTIONS, payload?.selection)
      || !MODES.has(payload.mode) || !CLASSIFICATIONS.has(payload.classification)) {
      throw fault('PRIVATE_INVALID_INPUT')
    }
    if (payload.mode === 'managed' && !managed) throw fault('PRIVATE_UNAVAILABLE')
    const run = runContext(context, 'preview')
    clearPlan(context)
    try {
      const options = { title: '选择私密库来源', properties: SELECTIONS[payload.selection] }
      const result = await (context.window ? dialog.showOpenDialog(context.window, options) : dialog.showOpenDialog(options))
      run.assertCurrent()
      if (result.canceled) return { canceled: true }
      const selected = result.filePaths
      if (!Array.isArray(selected) || !selected.length || selected.length > MAX_ENTRIES
        || (payload.selection !== 'files' && selected.length !== 1)) throw fault('PRIVATE_INVALID_INPUT')
      const canonicalRoot = await fs.realpath(protectedRoot)
      const known = database(run, db => new Set(tableExists(db)
        ? db.prepare('SELECT source_key FROM private_resources WHERE library_id = ?').pluck().all(run.libraryId)
        : []))
      const entries = []
      const summary = counts()
      let visited = 0
      async function walk(source, directoryAllowed) {
        run.assertCurrent()
        visited += 1
        if (visited > MAX_ENTRIES) throw fault('PRIVATE_INVALID_INPUT')
        let stat
        try {
          stat = await inspect(source, canonicalRoot, run.assertCurrent)
        } catch {
          run.assertCurrent()
          tally(summary, 'failed')
          return
        }
        if (stat?.isDirectory() && directoryAllowed) {
          let dir
          try {
            dir = await fs.opendir(source)
          } catch {
            run.assertCurrent()
            tally(summary, 'failed')
            return
          }
          for await (const child of dir) await walk(path.join(source, child.name), true)
          return
        }
        if (!stat?.isFile() || stat.nlink !== 1n) {
          tally(summary, 'skipped')
          return
        }
        if (stat.size === 0n || stat.size > BigInt(Number.MAX_SAFE_INTEGER)) {
          tally(summary, 'failed')
          return
        }
        const key = privateSourceKey(source)
        if (known.has(key)) {
          tally(summary, 'conflict')
          return
        }
        known.add(key)
        entries.push({ source, fingerprint: fingerprint(stat), size: Number(stat.size) })
        tally(summary, 'added', payload.classification)
      }

      for (const selectedPath of selected) {
        if (typeof selectedPath !== 'string' || !path.isAbsolute(selectedPath)) {
          tally(summary, 'skipped')
          continue
        }
        await walk(path.normalize(selectedPath), payload.selection === 'directory')
      }
      run.assertCurrent()
      const token = randomUUID()
      const timer = setTimeout(() => {
        if (plan?.token === token) plan = undefined
      }, PLAN_TTL_MS)
      timer.unref?.()
      plan = { libraryId: context.libraryId, generation: context.generation, token, timer,
        expires: performance.now() + PLAN_TTL_MS, canonicalRoot, entries, summary,
        classification: payload.classification, mode: payload.mode }
      return { token, counts: { ...summary } }
    } finally {
      active = undefined
    }
  }

  async function commit(context, payload) {
    check(context)
    if (!sameContext(plan, context) || typeof payload?.token !== 'string'
      || plan.token !== payload.token || performance.now() >= plan.expires) throw fault('PRIVATE_INVALID_INPUT')
    const run = runContext(context, 'commit')
    const pending = plan
    clearTimeout(plan.timer)
    plan = undefined
    try {
      const summary = { ...pending.summary }
      const initialBucket = pending.classification === 'unknown' ? 'pending' : 'added'
      if (pending.entries.length) {
        run.assertWritable()
        database(run, db => db.exec(PRIVATE_RESOURCES_SCHEMA))
      }
      for (const entry of pending.entries) {
        run.assertCurrent()
        let objectId
        try {
          const key = privateSourceKey(entry.source)
          const existingSource = db => db.prepare('SELECT 1 FROM private_resources WHERE library_id = ? AND source_key = ?')
            .get(run.libraryId, key)
          if (database(run, existingSource)) throw fault('PRIVATE_IMPORT_CONFLICT')
          const validate = async () => {
            const stat = await inspect(entry.source, pending.canonicalRoot, run.assertCurrent)
            if (!stat?.isFile() || stat.nlink !== 1n || fingerprint(stat) !== entry.fingerprint) {
              throw fault('PRIVATE_STORAGE_ERROR')
            }
          }
          await validate()
          if (pending.mode === 'managed') {
            run.assertWritable()
            const object = await managed.ingest({
              sourcePath: entry.source, libraryId: run.libraryId, purpose: 'import',
              assertCurrent: run.assertCurrent, signal: run.signal
            })
            objectId = object.objectId
            if (typeof objectId !== 'string' || !objectId || object.size !== entry.size) throw fault('PRIVATE_STORAGE_ERROR')
            await validate()
          }
          run.assertWritable()
          database(run, db => db.transaction(() => {
            run.assertCurrent()
            if (existingSource(db)) throw fault('PRIVATE_IMPORT_CONFLICT')
            db.prepare(`
              INSERT INTO private_resources
                (id, library_id, source_path, source_key, display_name, resource_type, classification, storage_mode, object_id, size)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(randomUUID(), run.libraryId, entry.source, key, path.basename(entry.source), resourceType(entry.source),
              pending.classification, pending.mode, objectId ?? null, entry.size)
            if (objectId) managed.markAttached({ objectId, libraryId: run.libraryId, assertCurrent: run.assertCurrent })
          }).immediate())
        } catch (error) {
          run.assertCurrent()
          if (typeof objectId === 'string' && objectId) {
            try {
              await managed.discard({ objectId, libraryId: run.libraryId, assertCurrent: run.assertCurrent })
            } catch {
              // Recovery can discard a durable, unattached import object on the next unlock.
            }
          }
          run.assertCurrent()
          summary[error?.code === 'PRIVATE_IMPORT_CONFLICT' ? 'conflict' : 'failed'] += 1
          summary[initialBucket] -= 1
        }
      }
      run.assertCurrent()
      return { counts: summary }
    } finally {
      active = undefined
    }
  }

  function list(context, payload) {
    const scope = payload?.scope ?? 'catalog'
    const page = payload?.page ?? 0
    if (!['catalog', 'review'].includes(scope) || !Number.isSafeInteger(page) || page < 0 || page > 100000) {
      throw fault('PRIVATE_INVALID_INPUT')
    }
    return database(context, db => {
      reviewPage = undefined
      const managedAvailable = Boolean(managed)
      if (!tableExists(db)) return { rows: [], total: 0, pending: 0, page: 0, hasNext: false, managedAvailable }
      const totals = db.prepare(`
        SELECT count(*) AS total, count(CASE WHEN classification = 'unknown' THEN 1 END) AS pending
        FROM private_resources WHERE library_id = ?
      `).get(context.libraryId)
      const review = scope === 'review'
      const visibleCount = review ? totals.pending : totals.total - totals.pending
      const effectivePage = Math.min(page, Math.max(0, Math.ceil(visibleCount / PAGE_SIZE) - 1))
      const rows = db.prepare(`
        SELECT id, display_name AS name, resource_type AS resourceType,
          classification, storage_mode AS mode, size
        FROM private_resources WHERE library_id = ? AND (classification = 'unknown') = ?
        ORDER BY display_name, id LIMIT ? OFFSET ?
      `).all(context.libraryId, review ? 1 : 0, PAGE_SIZE, effectivePage * PAGE_SIZE)
      const tokens = new Map()
      const safeRows = rows.map(({ id, ...row }) => {
        if (!review) return row
        const token = randomUUID()
        tokens.set(token, id)
        return { ...row, token }
      })
      if (review) reviewPage = { libraryId: context.libraryId, generation: context.generation,
        tokens, expires: performance.now() + PLAN_TTL_MS }
      return { ...totals, rows: safeRows, page: effectivePage,
        hasNext: (effectivePage + 1) * PAGE_SIZE < visibleCount, managedAvailable }
    })
  }

  function review(context, payload) {
    check(context)
    context.assertWritable?.()
    if (!sameContext(reviewPage, context) || performance.now() >= reviewPage.expires
      || !['general', 'adult'].includes(payload?.classification)) throw fault('PRIVATE_INVALID_INPUT')
    const id = reviewPage.tokens.get(payload.token)
    if (!id) throw fault('PRIVATE_INVALID_INPUT')
    reviewPage.tokens.delete(payload.token)
    return database(context, db => {
      const result = db.prepare(`
        UPDATE private_resources SET classification = ?
        WHERE library_id = ? AND id = ? AND classification = 'unknown'
      `).run(payload.classification, context.libraryId, id)
      if (result.changes !== 1) throw fault('PRIVATE_INVALID_INPUT')
      return { reviewed: true }
    })
  }

  function cancel(context) {
    check(context)
    if (active?.phase === 'commit') throw fault('PRIVATE_BUSY')
    clearPlan(context)
    if (sameContext(active, context)) active.abort.abort()
    return { canceled: true }
  }

  function prepare(context) {
    check(context)
    context.assertWritable?.()
    managed?.recoverInterrupted?.(context)
  }

  return { preview, commit, list, review, cancel, revoke, prepare }
}

module.exports = { createPrivateImportService, PRIVATE_RESOURCES_SCHEMA, privateSourceKey }
