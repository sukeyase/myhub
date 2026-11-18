// @vitest-environment node

import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3') as new (path: string) => any
const sqlite = require('../../electron/database/sqlite') as {
  recordExecutableSessionStatsTx: (db: any, input: unknown) => any
  normalizeResourcePayloadForSave: (db: any, table: string, resource: any, identity: string) => any
}

type Ref = { resourceType: 'games' | 'software'; resourceId: string }

function createMemoryDatabase() {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
    CREATE TABLE software (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
  `)
  return db
}

function insertRow(db: any, table: 'games' | 'software', id: string, value: Record<string, unknown>) {
  db.prepare(`INSERT INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
    .run(id, JSON.stringify(value), 'fixture-time', 'fixture-version')
}

function readRow(db: any, table: 'games' | 'software', id: string): Record<string, unknown> {
  return JSON.parse(db.prepare(`SELECT jsonData FROM "${table}" WHERE id = ?`).get(id).jsonData)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function persistedSessionId(row: Record<string, unknown>): string {
  const marker = row.executableSessionV1
  if (!isRecord(marker) || typeof marker.sessionId !== 'string' || marker.sessionId.length === 0) {
    throw new Error('Expected a persisted executable-session marker with a sessionId')
  }
  return marker.sessionId
}

function operation(resourceRef: Ref, sessionId: string, phase: string, extras: Record<string, unknown> = {}) {
  return {
    resourceRef,
    sessionId,
    phase,
    confirmedAt: Date.UTC(2026, 9, 31, 12, 0, 0),
    expectedMarker: null,
    ...extras,
  }
}

describe('game session statistics use an atomic marker and checkpoint watermark', () => {
  it('defaults only missing or null fields on a markerless legacy row and saves one start and end', () => {
    const db = createMemoryDatabase()
    try {
      insertRow(db, 'games', 'legacy-null', {
        id: 'legacy-null', resourceType: 'game', name: 'Legacy',
        playTime: null, playCount: null, visitedSessions: null,
        tags: ['kept'], storageBinding: { volumeId: 'owned-volume' },
      })
      const ref: Ref = { resourceType: 'games', resourceId: 'legacy-null' }
      const started = sqlite.recordExecutableSessionStatsTx(db, operation(ref, 'session-a', 'start'))
      expect(started.ok).toBe(true)
      expect(started.result.status).toBe('saved')
      expect(started.result.stats).toEqual({
        playTime: 0,
        playCount: 1,
        visitedSessions: ['2026-10-31T12:00:00.000Z'],
      })
      expect(started.result.marker).toMatchObject({
        version: 1, sessionId: 'session-a', revision: 1, phase: 'started', accountedSeconds: 0,
      })
      const duplicateStart = sqlite.recordExecutableSessionStatsTx(db, operation(ref, 'session-a', 'start'))
      expect(duplicateStart.result.stats.playCount).toBe(1)
      expect(duplicateStart.result.stats.visitedSessions).toEqual(['2026-10-31T12:00:00.000Z'])

      const ended = sqlite.recordExecutableSessionStatsTx(db, operation(ref, 'session-a', 'end', {
        durationSeconds: 7,
        expectedMarker: started.result.marker,
      }))
      expect(ended.result.stats).toEqual({
        playTime: 7,
        playCount: 1,
        visitedSessions: ['2026-10-31T12:00:00.000Z'],
      })
      expect(ended.result.marker).toMatchObject({ revision: 2, phase: 'ended', durationSeconds: 7, accountedSeconds: 7 })
      expect(readRow(db, 'games', 'legacy-null')).toMatchObject({
        name: 'Legacy', tags: ['kept'], storageBinding: { volumeId: 'owned-volume' },
      })
      const duplicateEnd = sqlite.recordExecutableSessionStatsTx(db, operation(ref, 'session-a', 'end', {
        durationSeconds: 99,
        expectedMarker: started.result.marker,
      }))
      expect(duplicateEnd.result.stats.playTime).toBe(7)
      expect(duplicateEnd.result.stats.playCount).toBe(1)
    } finally {
      db.close()
    }
  })

  it.each([
    ['all fields absent', {}, 0, 1, ['2026-10-31T12:00:00.000Z']],
    ['playTime absent', { playCount: 2, visitedSessions: ['old'] }, 0, 3, ['old', '2026-10-31T12:00:00.000Z']],
    ['playCount absent', { playTime: 5, visitedSessions: ['old'] }, 5, 1, ['old', '2026-10-31T12:00:00.000Z']],
    ['visitedSessions absent', { playTime: 5, playCount: 2 }, 5, 3, ['2026-10-31T12:00:00.000Z']],
  ])('fills only missing legacy fields at write time (%s)', (_label, stats, playTime, playCount, visits) => {
    const db = createMemoryDatabase()
    try {
      insertRow(db, 'games', 'legacy-variant', { id: 'legacy-variant', resourceType: 'game', ...stats })
      const result = sqlite.recordExecutableSessionStatsTx(
        db,
        operation({ resourceType: 'games', resourceId: 'legacy-variant' }, 'session-variant', 'start'),
      )
      expect(result.result.stats).toEqual({ playTime, playCount, visitedSessions: visits })
    } finally {
      db.close()
    }
  })

  it('uses a distinct default visits array per resource and keeps same IDs isolated by canonical type', () => {
    const db = createMemoryDatabase()
    try {
      insertRow(db, 'games', 'same-id', { id: 'same-id', resourceType: 'game' })
      insertRow(db, 'software', 'same-id', { id: 'same-id', resourceType: 'soft' })
      const results = sqlite.recordExecutableSessionStatsTx(db, {
        operations: [
          operation({ resourceType: 'games', resourceId: 'same-id' }, 'game-session', 'start'),
          operation({ resourceType: 'software', resourceId: 'same-id' }, 'software-session', 'start'),
        ],
      })
      expect(results.ok).toBe(true)
      expect(results.results[0].stats.visitedSessions).toEqual(['2026-10-31T12:00:00.000Z'])
      expect(results.results[1].stats.visitedSessions).toEqual(['2026-10-31T12:00:00.000Z'])
      expect(results.results[0].stats.visitedSessions).not.toBe(results.results[1].stats.visitedSessions)
      expect(persistedSessionId(readRow(db, 'games', 'same-id'))).toBe('game-session')
      expect(persistedSessionId(readRow(db, 'software', 'same-id'))).toBe('software-session')
    } finally {
      db.close()
    }
  })

  it('preserves fractional legacy time and valid fields when other legacy fields are absent', () => {
    const db = createMemoryDatabase()
    try {
      insertRow(db, 'software', 'legacy-partial', {
        id: 'legacy-partial', resourceType: 'software', name: 'Existing',
        playTime: 100.5, playCount: 2,
      })
      const ref: Ref = { resourceType: 'software', resourceId: 'legacy-partial' }
      const started = sqlite.recordExecutableSessionStatsTx(db, operation(ref, 'session-soft', 'start'))
      expect(started.result.stats).toEqual({
        playTime: 100.5, playCount: 3, visitedSessions: ['2026-10-31T12:00:00.000Z'],
      })
      const ended = sqlite.recordExecutableSessionStatsTx(db, operation(ref, 'session-soft', 'end', {
        durationSeconds: 7,
        expectedMarker: started.result.marker,
      }))
      expect(ended.result.stats.playTime).toBe(107.5)
      expect(ended.result.stats.playCount).toBe(3)
    } finally {
      db.close()
    }
  })

  it.each([
    ['playTime string', { playTime: '0', playCount: 0, visitedSessions: [] }],
    ['playTime negative', { playTime: -1, playCount: 0, visitedSessions: [] }],
    ['playCount fraction', { playTime: 0, playCount: 1.5, visitedSessions: [] }],
    ['playCount boolean', { playTime: 0, playCount: false, visitedSessions: [] }],
    ['visits non-array', { playTime: 0, playCount: 0, visitedSessions: '[]' }],
    ['visits non-string member', { playTime: 0, playCount: 0, visitedSessions: [1] }],
  ])('rejects explicit invalid legacy statistics without changing the row (%s)', (_label, invalidStats) => {
    const db = createMemoryDatabase()
    try {
      const before = { id: 'invalid', resourceType: 'game', name: 'Invalid row', ...invalidStats }
      insertRow(db, 'games', 'invalid', before)
      const result = sqlite.recordExecutableSessionStatsTx(
        db,
        operation({ resourceType: 'games', resourceId: 'invalid' }, 'session-invalid', 'start'),
      )
      expect(result).toMatchObject({ ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' })
      expect(readRow(db, 'games', 'invalid')).toEqual(before)
    } finally {
      db.close()
    }
  })

  it('rejects a managed marker whose required statistics are missing', () => {
    const db = createMemoryDatabase()
    try {
      insertRow(db, 'games', 'managed-damaged', {
        id: 'managed-damaged', resourceType: 'game', playCount: 1, visitedSessions: [],
        executableSessionV1: {
          version: 1, sessionId: 'old-session', revision: 1, phase: 'started',
          confirmedAt: 1000, durationSeconds: 0, accountedSeconds: 0,
        },
      })
      const before = readRow(db, 'games', 'managed-damaged')
      const result = sqlite.recordExecutableSessionStatsTx(
        db,
        operation({ resourceType: 'games', resourceId: 'managed-damaged' }, 'session-next', 'start'),
      )
      expect(result).toMatchObject({ ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' })
      expect(readRow(db, 'games', 'managed-damaged')).toEqual(before)
    } finally {
      db.close()
    }
  })

  it('uses accountedSeconds to make repeated checkpoints and the final end add only new time', () => {
    const db = createMemoryDatabase()
    try {
      insertRow(db, 'games', 'checkpoint', {
        id: 'checkpoint', resourceType: 'games', playTime: 100, playCount: 4, visitedSessions: ['old'],
      })
      const ref: Ref = { resourceType: 'games', resourceId: 'checkpoint' }
      const started = sqlite.recordExecutableSessionStatsTx(db, operation(ref, 'session-watermark', 'start'))
      const firstCheckpoint = sqlite.recordExecutableSessionStatsTx(db, operation(ref, 'session-watermark', 'checkpoint', {
        elapsedSeconds: 23,
        checkpointAt: Date.UTC(2026, 9, 31, 12, 0, 23),
        expectedMarker: started.result.marker,
      }))
      expect(firstCheckpoint.result.stats.playTime).toBe(123)
      expect(firstCheckpoint.result.marker.accountedSeconds).toBe(23)

      const duplicateCheckpoint = sqlite.recordExecutableSessionStatsTx(db, operation(ref, 'session-watermark', 'checkpoint', {
        elapsedSeconds: 23,
        expectedMarker: firstCheckpoint.result.marker,
      }))
      expect(duplicateCheckpoint.result.stats.playTime).toBe(123)

      const ended = sqlite.recordExecutableSessionStatsTx(db, operation(ref, 'session-watermark', 'end', {
        durationSeconds: 31,
        expectedMarker: firstCheckpoint.result.marker,
      }))
      expect(ended.result.stats.playTime).toBe(131)
      expect(ended.result.stats.playCount).toBe(5)
      expect(ended.result.stats.visitedSessions).toEqual(['old', '2026-10-31T12:00:00.000Z'])
      expect(ended.result.marker).toMatchObject({ phase: 'ended', durationSeconds: 31, accountedSeconds: 31 })
    } finally {
      db.close()
    }
  })

  it('rolls back every session row in a multi-session transaction when one row is invalid', () => {
    const db = createMemoryDatabase()
    try {
      insertRow(db, 'games', 'batch-first', { id: 'batch-first', resourceType: 'game', name: 'First' })
      insertRow(db, 'games', 'batch-invalid', {
        id: 'batch-invalid', resourceType: 'game', playTime: 0, playCount: '0', visitedSessions: [],
      })
      const before = readRow(db, 'games', 'batch-first')
      const result = sqlite.recordExecutableSessionStatsTx(db, {
        operations: [
          operation({ resourceType: 'games', resourceId: 'batch-first' }, 'batch-a', 'start'),
          operation({ resourceType: 'games', resourceId: 'batch-invalid' }, 'batch-b', 'start'),
        ],
      })
      expect(result).toMatchObject({ ok: false, code: 'EXECUTABLE_SESSION_DATA_INVALID' })
      expect(readRow(db, 'games', 'batch-first')).toEqual(before)
    } finally {
      db.close()
    }
  })

  it('does not expose a committed marker or statistics when SQLite rejects the commit', () => {
    const db = createMemoryDatabase()
    try {
      db.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE session_commit_parent (id TEXT PRIMARY KEY);
        CREATE TABLE session_commit_probe (parentId TEXT REFERENCES session_commit_parent(id) DEFERRABLE INITIALLY DEFERRED);
        CREATE TRIGGER fail_session_commit AFTER UPDATE ON games
        BEGIN
          INSERT INTO session_commit_probe (parentId) VALUES ('missing-parent');
        END;
      `)
      const before = { id: 'commit-failure', resourceType: 'game', playTime: 10, playCount: 1, visitedSessions: ['old'] }
      insertRow(db, 'games', 'commit-failure', before)
      const result = sqlite.recordExecutableSessionStatsTx(
        db,
        operation({ resourceType: 'games', resourceId: 'commit-failure' }, 'session-no-commit', 'start'),
      )
      expect(result).toMatchObject({ ok: false, code: 'DATABASE_ERROR' })
      expect(readRow(db, 'games', 'commit-failure')).toEqual(before)

      db.exec('DROP TRIGGER fail_session_commit')
      const endedWithoutSavedStart = sqlite.recordExecutableSessionStatsTx(db, operation(
        { resourceType: 'games', resourceId: 'commit-failure' },
        'session-no-commit',
        'end',
        { durationSeconds: 7 },
      ))
      expect(endedWithoutSavedStart.result.stats).toEqual({
        playTime: 17,
        playCount: 2,
        visitedSessions: ['old', '2026-10-31T12:00:00.000Z'],
      })
      expect(endedWithoutSavedStart.result.marker).toMatchObject({ phase: 'ended', revision: 1, durationSeconds: 7 })
    } finally {
      db.close()
    }
  })

  it('does not recreate a deleted game row and preserves private marker statistics through normal saves', () => {
    const db = createMemoryDatabase()
    try {
      const missing = sqlite.recordExecutableSessionStatsTx(
        db,
        operation({ resourceType: 'games', resourceId: 'deleted' }, 'session-deleted', 'start'),
      )
      expect(missing.result).toMatchObject({ status: 'resource-missing', stats: null })
      expect(db.prepare('SELECT COUNT(*) AS count FROM games').get().count).toBe(0)

      insertRow(db, 'games', 'managed-save', {
        id: 'managed-save', resourceType: 'game', name: 'Before',
        playTime: 10, playCount: 2, visitedSessions: ['saved'],
        executableSessionV1: {
          version: 1, sessionId: 'saved-session', revision: 2, phase: 'ended',
          confirmedAt: 1000, durationSeconds: 10, accountedSeconds: 10,
        },
      })
      const before = readRow(db, 'games', 'managed-save')
      const normalized = sqlite.normalizeResourcePayloadForSave(db, 'games', {
        id: 'managed-save', resourceType: 'game', name: 'Edited title',
        playTime: 999, playCount: 999, visitedSessions: [],
        executableSessionV1: { version: 1, sessionId: 'forged', revision: 90, phase: 'ended' },
      }, 'games')
      expect(normalized.ok).toBe(true)
      expect(JSON.parse(normalized.jsonToStore)).toMatchObject({
        name: 'Edited title',
        playTime: before.playTime,
        playCount: before.playCount,
        visitedSessions: before.visitedSessions,
        executableSessionV1: before.executableSessionV1,
      })

      insertRow(db, 'games', 'markerless-save', {
        id: 'markerless-save', resourceType: 'game', name: 'Legacy without stats',
      })
      const markerless = sqlite.normalizeResourcePayloadForSave(db, 'games', {
        id: 'markerless-save', resourceType: 'game', name: 'Legacy edited',
        executableSessionV1: before.executableSessionV1,
      }, 'games')
      const markerlessPayload = JSON.parse(markerless.jsonToStore)
      expect(markerlessPayload).not.toHaveProperty('playTime')
      expect(markerlessPayload).not.toHaveProperty('playCount')
      expect(markerlessPayload).not.toHaveProperty('visitedSessions')
      expect(markerlessPayload).not.toHaveProperty('executableSessionV1')
    } finally {
      db.close()
    }
  })
})
