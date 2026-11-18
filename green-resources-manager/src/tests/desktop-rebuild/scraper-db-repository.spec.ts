// @vitest-environment node
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const sqlite = require('../../../electron/database/sqlite.js')
const scraper = require('../../../electron/database/scraper-db.js')

let root: string
let archivePath: string
let libraryPath: string

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'myhub-scraper-test-'))
  archivePath = path.join(root, 'database.db')
  libraryPath = path.join(root, 'scraper-library.db')
  sqlite.__setTestDbPath(archivePath)
})

afterEach(() => {
  sqlite.__resetTestDbPath()
  rmSync(root, { recursive: true, force: true })
})

function useDatabase(file: string, use: (db: any) => void) {
  const db = new Database(file)
  try {
    use(db)
  } finally {
    db.close()
  }
}

function fixtureArchive() {
  useDatabase(archivePath, db => {
    db.exec([
      'CREATE TABLE games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)',
      'CREATE TABLE website (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)',
      'CREATE TABLE user (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)',
      'CREATE TABLE resource_tags (entityKind TEXT, resourceType TEXT, resourceId TEXT, tagDisplay TEXT, tagCanonical TEXT)',
    ].join(';'))
    db.prepare('INSERT INTO user VALUES (?, ?)').run('main', '{"name":" Fixture Author "}')
    db.prepare('INSERT INTO games VALUES (?, ?, ?, ?)').run('game-a', JSON.stringify({
      id: 'game-a',
      resourceType: 'game',
      name: 'Same Title',
      description: '',
      isFavorite: true,
      resourcePath: 'C:\\QA Archive\\Game Pack\\entry.exe',
    }), 'existing timestamp', 'legacy version')
    db.prepare('INSERT INTO website VALUES (?, ?)').run('web-a', JSON.stringify({
      id: 'web-a',
      resourceType: 'website',
      name: 'Web',
      resourcePath: 'https://example.test/articles/one',
    }))
  })
}

describe('scraper database compatibility', () => {
  it('imports a portable archive, preserves website URLs and matches Windows folders across volumes', async () => {
    fixtureArchive()
    expect(await scraper.scraperDbImportFromArchive()).toEqual({ ok: true, count: 2 })
    const result = await scraper.scraperDbGetAll()
    expect(result.ok).toBe(true)
    const game = result.data.find((item: any) => item.sourceTable === 'games')
    const website = result.data.find((item: any) => item.sourceTable === 'website')
    expect(game.author).toBe('Fixture Author')
    expect(JSON.parse(game.jsonData)).toMatchObject({
      resourceFileName: 'entry.exe',
      resourceFolderName: 'Game Pack',
    })
    expect(JSON.parse(game.jsonData)).not.toHaveProperty('resourcePath')
    expect(JSON.parse(website.jsonData)).toHaveProperty('resourcePath', 'https://example.test/articles/one')
    expect((await scraper.scraperDbSearch('games', ' same TITLE ', 'E:\\Collection\\GAME PACK\\run.exe')).matches)
      .toEqual([expect.objectContaining({ matchType: 'name+folder', sourceTable: 'games' })])
    expect((await scraper.scraperDbSearch('website', 'Different', 'https://example.test/articles/two')).matches)
      .toEqual([expect.objectContaining({ matchType: 'folder', sourceTable: 'website' })])
  })

  it('fills only missing fields in an existing row and commits its tag index alongside the payload', async () => {
    fixtureArchive()
    const jsonData = JSON.stringify({
      id: 'other-id',
      resourceType: 'novel',
      name: 'Other Title',
      isFavorite: false,
      resourceFileName: 'ignored.exe',
      description: 'Imported summary',
      tags: ['测试'],
    })
    expect(await scraper.scraperDbApplyToResource('games', 'game-a', jsonData)).toMatchObject({
      ok: true,
      filledFields: ['description', 'tags'],
      committedData: {
        id: 'game-a',
        resourceType: 'game',
        name: 'Same Title',
        description: 'Imported summary',
        isFavorite: true,
        tags: ['测试'],
      },
    })
    useDatabase(archivePath, db => {
      const row = db.prepare('SELECT * FROM games WHERE id = ?').get('game-a')
      expect(row).toMatchObject({ timestamp: 'existing timestamp', version: 'legacy version' })
      const stored = JSON.parse(row.jsonData)
      expect(stored).toMatchObject({
        id: 'game-a', resourceType: 'game', name: 'Same Title', isFavorite: true,
        description: 'Imported summary', tags: ['测试'],
      })
      expect(stored).not.toHaveProperty('resourceFileName')
      expect(db.prepare('SELECT resourceType, resourceId, tagDisplay FROM resource_tags').all()).toEqual([
        { resourceType: 'games', resourceId: 'game-a', tagDisplay: '测试' },
      ])
    })
    const noOp = await scraper.scraperDbApplyToResource('games', 'game-a', {
      name: 'Replacement title',
      description: 'Replacement summary',
      isFavorite: false,
      tags: ['replacement'],
    })
    expect(noOp).toMatchObject({
      ok: true,
      filledFields: [],
      committedData: {
        id: 'game-a',
        resourceType: 'game',
        name: 'Same Title',
        description: 'Imported summary',
        isFavorite: true,
        tags: ['测试'],
      },
    })
    expect(await scraper.scraperDbApplyToResource('games', 'missing', jsonData)).toMatchObject({ ok: false })
    expect(await scraper.scraperDbApplyToResource('games', 'game-a', 'null')).toMatchObject({ ok: false })
    expect(await scraper.scraperDbApplyToResource('user', 'main', jsonData)).toMatchObject({ ok: false })
  })

  it('retains earlier data when an explicit archive cannot be imported or a merge rolls back', async () => {
    fixtureArchive()
    await scraper.scraperDbImportFromArchive()
    const previous = await scraper.scraperDbGetAll()
    expect(await scraper.scraperDbImportFromArchive(undefined, path.join(root, 'missing.db'))).toMatchObject({ ok: false })
    expect(await scraper.scraperDbGetAll()).toEqual(previous)
    const brokenArchive = path.join(root, 'broken-archive.db')
    useDatabase(brokenArchive, db => db.exec('CREATE TABLE games (obsolete TEXT)'))
    expect(await scraper.scraperDbImportFromArchive(undefined, brokenArchive)).toMatchObject({ ok: false })
    expect(await scraper.scraperDbGetAll()).toEqual(previous)

    const valid = { sourceTable: 'games', jsonData: '{"name":"Temporary"}', updateTime: '2026-07-01', author: null }
    useDatabase(libraryPath, db => db.exec([
      'CREATE TRIGGER reject_synthetic_record BEFORE INSERT ON games',
      "WHEN NEW.updateTime = 'invalid fixture'",
      "BEGIN SELECT RAISE(ABORT, 'synthetic merge error'); END",
    ].join(' ')))
    expect(await scraper.scraperDbMerge([], [valid, { ...valid, updateTime: 'invalid fixture' }]))
      .toMatchObject({ ok: false })
    expect(await scraper.scraperDbGetAll()).toEqual(previous)

    const existing = previous.data.find((row: any) => row.sourceTable === 'games')
    const merges = [{ ...valid, localId: existing._id }, { ...valid, localId: -1 }]
    expect(await scraper.scraperDbMerge(merges, [valid, { ...valid, sourceTable: 'user' }]))
      .toEqual({ ok: true, overwritten: 1, added: 1 })
    const merged = await scraper.scraperDbGetAll()
    expect(await scraper.scraperDbReadExternal(libraryPath)).toEqual(merged)
    expect(await scraper.scraperDbClear()).toEqual({ ok: true })
    expect(await scraper.scraperDbGetAll()).toEqual({ ok: true, data: [] })
  })
})
