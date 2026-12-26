'use strict'

const { RESOURCE_TABLES } = require('./resource-table-map')

const BATCH_SIZE = 64
const TABLES = [...RESOURCE_TABLES].sort()

// A well-formed SQLite text key can be rebound directly. If decoding was
// lossy, fetch the batch again with exact keys in the same read transaction.
function needsExactKey(id) {
  return typeof id !== 'string' || id.includes('\uFFFD')
}

function* scanById(db, columns, visit, {
  exactColumns = columns, where = '', bindings = [], ordinary = false, lookAhead,
} = {}) {
  const statements = new Map()
  const exactStatements = new Map()
  let predicate = 'id IS NOT NULL'
  let cursor

  function read(selection, cache, limit) {
    let statement = cache.get(predicate)
    if (!statement) {
      statement = db.prepare(`${selection} WHERE ${predicate} ${where} ORDER BY id LIMIT ?`)
      if (ordinary) statement.raw(true)
      cache.set(predicate, statement)
    }
    return cursor === undefined ? statement.all(...bindings, limit) : statement.all(cursor, ...bindings, limit)
  }

  while (true) {
    const ahead = lookAhead?.() === true
    const limit = BATCH_SIZE + Number(ahead)
    let rows = read(columns, statements, limit)
    const exact = ordinary && rows.some(row => needsExactKey(row[0]))
    if (exact) rows = read(exactColumns, exactStatements, limit)
    const count = Math.min(rows.length, BATCH_SIZE)
    let id
    let key
    for (let index = 0; index < count; index++) {
      const row = rows[index]
      if (ordinary) {
        id = row[0]
        key = row[3]
        if (typeof id === 'string') visit(id, row[1], row[2], key)
      } else {
        id = row.id
        key = row.scan_key
        if (typeof id === 'string') visit(row)
      }
    }
    if (rows.length < limit) return

    predicate = typeof id === 'string' && key !== undefined ? 'id > CAST(? AS TEXT)' : 'id > ?'
    cursor = key ?? id
    rows = undefined
    yield ahead
  }
}

function* scanOrdinary(db, tables, visit, lookAhead, compatible) {
  for (const table of TABLES) {
    if (!tables.has(table) || (compatible && !compatible.has(table))) continue
    yield* scanById(db, `SELECT id, jsonData, timestamp FROM main."${table}"`, (id, jsonData, timestamp, key) => {
      visit(table, id, jsonData, timestamp, key)
    }, {
      exactColumns: `SELECT id, jsonData, timestamp, CAST(id AS BLOB) FROM main."${table}"`,
      ordinary: true,
      lookAhead,
    })
    yield
  }
}

function* scanOrdinaryCandidates(db, windows, visit) {
  // The windows follow the physical table/ID order from scanOrdinary.
  // Prepare statements by shape, with a bounded size for each batch.
  const statements = new Map()
  function read(table, keys) {
    const predicate = keys.map(key => key.storedKey ? 'CAST(? AS TEXT)' : '?').join(',')
    const exact = keys.some(key => key.storedKey)
    const sql = `SELECT id, jsonData, timestamp${exact ? ', CAST(id AS BLOB)' : ''}
      FROM main."${table}" WHERE id IN (${predicate}) ORDER BY id`
    let statement = statements.get(sql)
    if (!statement) {
      statement = db.prepare(sql).raw(true)
      if (statements.size < 32) statements.set(sql, statement)
    }
    const rows = statement.all(...keys.map(key => key.storedKey ?? key.id))
    for (const [id, jsonData, timestamp, key] of rows) visit(table, id, jsonData, timestamp, key)
  }

  for (const { keys, more } of windows) {
    let first = 0
    while (first < keys.length) {
      const { table } = keys[first]
      let end = first + 1
      while (end < keys.length && keys[end].table === table) end++
      read(table, keys.slice(first, end))
      first = end
    }
    yield more
  }
}

function* scanPrivate(db, tables, libraryId, visit) {
  if (!tables.has('private_resources')) return
  yield* scanById(db, `
    SELECT id, CAST(id AS BLOB) AS scan_key, library_id, resource_type, classification,
      display_name, storage_mode, metadata_json, source_path
    FROM main.private_resources`, row => {
    if (row.library_id === libraryId && (row.classification === 'general' || row.classification === 'adult')) visit(row)
  }, {
    where: "AND +library_id = ? AND classification IN ('general', 'adult')",
    bindings: [libraryId],
  })
}

module.exports = { scanOrdinary, scanOrdinaryCandidates, scanPrivate }
