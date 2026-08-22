import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

const sqlite = require('../../electron/database/sqlite')

let tmpDir: string

beforeAll(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'sqlite-prod-'))
  sqlite.__setTestDbPath(join(tmpDir, 'test.db'))
})

afterAll(() => {
  sqlite.__resetTestDbPath()
  try { rmSync(tmpDir, { recursive: true }) } catch {}
})

describe('sqlite.js production functions', () => {
  it('saveResourceToTable audioFolder -> audio table', async () => {
    const r = await sqlite.saveResourceToTable('audioFolder', {
      id: 'af1', name: 'AF1', resourceType: 'audioFolder', resourcePath: 'D:\\Music'
    })
    expect(r.ok).toBe(true)
    const row = await sqlite.getResourceById('audio', 'af1')
    expect(row).not.toBeNull()
    expect(row.resourceType).toBe('audioFolder')
  })

  it('regular audio works', async () => {
    await sqlite.saveResourceToTable('audio', { id: 'au1', name: 'Song', resourceType: 'audio', resourcePath: 'E:\\s.mp3' })
    expect((await sqlite.getResourceById('audio', 'au1')).resourceType).toBe('audio')
  })

  it('getTableResources audioFolder', async () => {
    await sqlite.saveResourceToTable('audioFolder', { id: 'af2', name: 'AF2', resourceType: 'audioFolder', resourcePath: 'D:\\M2' })
    const rows = await sqlite.getTableResources('audioFolder', null)
    expect(Array.isArray(rows)).toBe(true)
  })

  it('getResourceById audioFolder works', async () => {
    await sqlite.saveResourceToTable('audioFolder', { id: 'af3', name: 'AF3', resourceType: 'audioFolder' })
    const r = await sqlite.getResourceById('audioFolder', 'af3')
    expect(r).not.toBeNull()
  })

  it('deleteResourceFromTable audioFolder works', async () => {
    await sqlite.saveResourceToTable('audioFolder', { id: 'del1', name: 'D' })
    expect((await sqlite.deleteResourceFromTable('audioFolder', 'del1')).ok).toBe(true)
  })

  it('unknown type rejected', async () => {
    expect((await sqlite.saveResourceToTable('anime-series', { id: 'x', name: 'X' })).ok).toBe(false)
  })

  it('SQL injection rejected', async () => {
    expect((await sqlite.saveResourceToTable("x';DROP TABLE x;--", { id: 'y', name: 'Y' })).ok).toBe(false)
  })

  it('settings still works', async () => {
    expect((await sqlite.saveResourceToTable('settings', { id: 'main', jsonData: '{}', timestamp: '', version: '' })).ok).toBe(true)
  })

  it('user still works', async () => {
    expect((await sqlite.saveResourceToTable('user', { id: 'main', jsonData: '{}', timestamp: '', version: '' })).ok).toBe(true)
  })

  it('savePageResources handles audioFolder', async () => {
    const r = await sqlite.savePageResources('test-page', [
      { id: 'sp1', name: 'SP1', resourceType: 'audioFolder', resourcePath: 'D:\\SP' }
    ])
    expect(r.ok).toBe(true)
  })
})
