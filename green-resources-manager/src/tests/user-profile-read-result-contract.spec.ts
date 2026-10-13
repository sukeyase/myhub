import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { createProductionSchema } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')

interface OwnedDatabaseFixture {
  directory: string
  dbPath: string
}

async function withOwnedDatabase(
  run: (fixture: OwnedDatabaseFixture) => Promise<void>
): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'grm-user-profile-read-'))
  const dbPath = join(directory, 'test.db')

  try {
    const db = new Database(dbPath)
    try {
      createProductionSchema(db)
    } finally {
      db.close()
    }

    sqlite.__setTestDbPath(dbPath)
    await run({ directory, dbPath })
  } finally {
    sqlite.__resetTestDbPath()
    rmSync(directory, { recursive: true, force: true })
    expect(existsSync(directory)).toBe(false)
  }
}

function insertUserRow(dbPath: string, jsonData: string): void {
  const db = new Database(dbPath)
  try {
    db.prepare(
      'INSERT INTO user (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)'
    ).run('main', jsonData, '2026-10-05T12:00:00.000Z', 'fixture-1')
  } finally {
    db.close()
  }
}

function userRowCount(dbPath: string): number {
  const db = new Database(dbPath)
  try {
    const row = db.prepare('SELECT COUNT(*) AS count FROM user WHERE id = ?').get('main') as {
      count: number
    }
    return row.count
  } finally {
    db.close()
  }
}

describe('sqlite.getUserFromSqlite read-result contract', () => {
  it('returns a valid profile and its SQLite metadata without projecting JSON fields', async () => {
    await withOwnedDatabase(async ({ dbPath }) => {
      const profile = {
        name: '测试用户',
        joinDate: '2026-10-01T00:00:00.000Z',
        loginHistory: ['2026-10-05T09:00:00.000Z'],
        checkInDays: ['2026-10-05'],
        totalUsageTime: 73,
        avatarDataUrl: 'data:image/png;base64,AA==',
        extraMetadata: {
          source: 'owned-test-fixture',
          options: { compact: true },
          labels: ['one', 'two'],
        },
      }
      insertUserRow(dbPath, JSON.stringify(profile))

      const result = await sqlite.getUserFromSqlite()

      expect(result).toEqual({
        ok: true,
        user: profile,
        timestamp: '2026-10-05T12:00:00.000Z',
        version: 'fixture-1',
      })
      expect(userRowCount(dbPath)).toBe(1)
    })
  })

  it('classifies a missing user row as USER_NOT_FOUND without inserting a row', async () => {
    await withOwnedDatabase(async ({ dbPath }) => {
      expect(userRowCount(dbPath)).toBe(0)

      const result = await sqlite.getUserFromSqlite()

      expect(result).toMatchObject({ ok: false, code: 'USER_NOT_FOUND' })
      expect(result).not.toHaveProperty('user')
      expect(userRowCount(dbPath)).toBe(0)
    })
  })

  it('classifies malformed JSON as USER_DATA_INVALID', async () => {
    await withOwnedDatabase(async ({ dbPath }) => {
      insertUserRow(dbPath, '{broken json')

      const result = await sqlite.getUserFromSqlite()

      expect(result).toMatchObject({ ok: false, code: 'USER_DATA_INVALID' })
      expect(result).not.toHaveProperty('user')
      expect(userRowCount(dbPath)).toBe(1)
    })
  })

  it('classifies JSON null as USER_DATA_INVALID', async () => {
    await withOwnedDatabase(async ({ dbPath }) => {
      insertUserRow(dbPath, 'null')

      const result = await sqlite.getUserFromSqlite()

      expect(result).toMatchObject({ ok: false, code: 'USER_DATA_INVALID' })
      expect(result).not.toHaveProperty('user')
      expect(userRowCount(dbPath)).toBe(1)
    })
  })

  it('classifies JSON arrays as USER_DATA_INVALID', async () => {
    await withOwnedDatabase(async ({ dbPath }) => {
      insertUserRow(dbPath, '[]')

      const result = await sqlite.getUserFromSqlite()

      expect(result).toMatchObject({ ok: false, code: 'USER_DATA_INVALID' })
      expect(result).not.toHaveProperty('user')
      expect(userRowCount(dbPath)).toBe(1)
    })
  })

  it.each([
    { label: 'a string', jsonData: '"not-a-profile"' },
    { label: 'a number', jsonData: '0' },
    { label: 'a boolean', jsonData: 'false' },
  ])('classifies $label JSON values as USER_DATA_INVALID', async ({ jsonData }) => {
    await withOwnedDatabase(async ({ dbPath }) => {
      insertUserRow(dbPath, jsonData)

      const result = await sqlite.getUserFromSqlite()

      expect(result).toMatchObject({ ok: false, code: 'USER_DATA_INVALID' })
      expect(result).not.toHaveProperty('user')
      expect(userRowCount(dbPath)).toBe(1)
    })
  })

  it('returns a fixed safe DATABASE_ERROR when the owned database path cannot be opened', async () => {
    await withOwnedDatabase(async ({ directory }) => {
      const missingParent = join(directory, 'missing-parent')
      sqlite.__setTestDbPath(join(missingParent, 'user.db'))

      const result = await sqlite.getUserFromSqlite()

      expect(result).toMatchObject({
        ok: false,
        code: 'DATABASE_ERROR',
        message: '读取用户资料失败',
      })
      expect(result).not.toHaveProperty('user')
      expect(result).not.toHaveProperty('stack')
      expect(result.message).not.toContain(directory)
      expect(existsSync(missingParent)).toBe(false)
    })
  })
})
