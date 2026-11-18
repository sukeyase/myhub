const { canonicalResourceIdentity, identityToTableName } = require('./resource-identity')

const SQL_BATCH_SIZE = 900

function readPageResources(db, pageTable, decodeResourceRow) {
  const knownTables = new Set(db.prepare(
    'SELECT name FROM sqlite_schema WHERE type = ?'
  ).pluck().all('table'))
  if (!knownTables.has(pageTable)) return []

  const entries = db.prepare(
    `SELECT resourceType AS type, resourceId AS id FROM "${pageTable}"`
  ).all()
  const ordered = []
  const buckets = new Map()

  for (const entry of entries) {
    const table = identityToTableName(canonicalResourceIdentity(entry.type))
    if (!entry.id || !knownTables.has(table)) continue

    let rows = buckets.get(table)
    if (!rows) {
      rows = new Map()
      buckets.set(table, rows)
    }
    rows.set(entry.id, null)
    ordered.push({ rows, id: entry.id })
  }

  for (const [table, rows] of buckets) {
    const ids = [...rows.keys()]
    for (let start = 0; start < ids.length; start += SQL_BATCH_SIZE) {
      const batch = ids.slice(start, start + SQL_BATCH_SIZE)
      const placeholders = batch.map(() => '?').join(', ')
      const matching = db.prepare(
        `SELECT id, jsonData, timestamp, version FROM "${table}" WHERE id IN (${placeholders})`
      ).all(...batch)
      for (const row of matching) rows.set(row.id, decodeResourceRow(row))
    }
  }

  return ordered.map(({ rows, id }) => rows.get(id)).filter(Boolean)
}

module.exports = { readPageResources }
