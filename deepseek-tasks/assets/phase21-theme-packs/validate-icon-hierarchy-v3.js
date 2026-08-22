const fs = require('node:fs')
const path = require('node:path')

const root = __dirname
const hierarchy = JSON.parse(fs.readFileSync(path.join(root, 'ICON-HIERARCHY-V3.json'), 'utf8'))
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'v2', 'manifest.json'), 'utf8'))
const levels = hierarchy.levels
const expected = new Set(manifest.keys)
const seen = new Map()

for (const [level, definition] of Object.entries(levels)) {
  for (const key of definition.keys) {
    if (!seen.has(key)) seen.set(key, [])
    seen.get(key).push(level)
  }
}

const actual = new Set(seen.keys())
const missing = [...expected].filter(key => !actual.has(key))
const unknown = [...actual].filter(key => !expected.has(key))
const duplicates = [...seen.entries()].filter(([, owners]) => owners.length > 1)
const counts = Object.fromEntries(Object.entries(levels).map(([key, value]) => [key, value.keys.length]))
const valid = missing.length === 0 && unknown.length === 0 && duplicates.length === 0 && actual.size === 110

console.log(JSON.stringify({ valid, counts, total: actual.size, missing, unknown, duplicates }, null, 2))
if (!valid) process.exitCode = 1
