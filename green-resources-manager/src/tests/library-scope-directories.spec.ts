// @vitest-environment node
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, it } from 'vitest'
import { createSchemaDbFile } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const policy = require('../../electron/database/library-policy-repository')
const sqlite = require('../../electron/database/sqlite')

it('applies the directory evidence budget per candidate and treats a selected EXE as a file', async () => {
  const fixture = createSchemaDbFile()
  const db = new Database(fixture.dbPath)
  sqlite.__setTestDbPath(fixture.dbPath)
  try {
    db.pragma('user_version = 8')
    policy.ensureLibraryPolicySchema(db)
    const first = join(fixture.dir, 'album-a')
    const second = join(fixture.dir, 'album-b')
    for (const root of [first, second]) {
      mkdirSync(root)
      for (let index = 0; index < 256; index++) mkdirSync(join(root, String(index)))
    }
    expect(await sqlite.batchAddResourcesToPages([first, second].map((resourcePath, index) => ({
      pageId: 'images', resourceType: 'manga', contentRating: 'general',
      resource: { id: 'album-' + index, resourceType: 'manga', resourcePath },
    })))).toMatchObject({ ok: true, count: 2 })

    for (let index = 256; index < 512; index++) mkdirSync(join(second, String(index)))
    const executablePath = join(second, 'fixture.exe')
    writeFileSync(executablePath, 'synthetic text, never executed')
    policy.setSourceRule(db, second, 'general')
    expect(await sqlite.addResourceToPage('games', 'games', { id: 'game', resourceType: 'games', executablePath }))
      .toMatchObject({ ok: true })
    expect(await sqlite.addResourceToPage('images', 'manga', {
      id: 'over-budget', resourceType: 'manga', resourcePath: second,
    })).toMatchObject({ ok: false, code: 'SOURCE_DIRECTORY_LIMIT', message: expect.stringContaining('选择子目录') })
  } finally {
    sqlite.__resetTestDbPath()
    db.close()
    fixture.cleanup()
  }
})
