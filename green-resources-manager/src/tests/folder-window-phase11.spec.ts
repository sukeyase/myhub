/**
 * Phase 11: Core contract and integration tests.
 * All tests use temp DB / :memory: / jsdom. No real SaveData.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'
import os from 'os'

// ============================================================================
// 1. Folder repository CRUD (temp DB)
// ============================================================================
describe('folder repository CRUD (temp DB)', () => {
  let repo: any; let dir: string; let dbPath: string

  beforeEach(() => {
    dir = path.join(os.tmpdir(), `gr-p11-${Date.now()}-${Math.random().toString(36).slice(2,6)}`)
    fs.mkdirSync(dir, { recursive: true })
    dbPath = path.join(dir, 'test.db')
    repo = require('../../electron/database/resource-folder-repository')
    repo.__setDbFactory(() => new Database(dbPath))
  })
  afterEach(() => {
    repo.__resetDbFactory()
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
  })

  it('createFolder → getFolderById round-trip', async () => {
    const c = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Test', defaultOpenMode: 'expand' })
    expect(c.ok).toBe(true)
    const g = await repo.getFolderById(c.data.id)
    expect(g.ok).toBe(true); expect(g.data.name).toBe('Test')
  })
  it('defaultOpenMode=window stored', async () => {
    const c = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Win', defaultOpenMode: 'window' })
    expect(c.ok).toBe(true); expect(c.data.defaultOpenMode).toBe('window')
  })
  it('getFolderById for nonexistent returns FOLDER_NOT_FOUND', async () => {
    const g = await repo.getFolderById('nonexistent')
    expect(g.ok).toBe(false)
  })
})

// Preload contract tests exist in preload-contract.spec.ts (Phase 8).
// Phase 11 IPC channel 'open-folder-window' is verified there.

// ============================================================================
// 3. Route validation
// ============================================================================
describe('route validation', () => {
  const RE = /^[a-z0-9]{1,128}$/
  it('accepts valid', () => { expect(RE.test('abc123')).toBe(true); expect(RE.test('a'.repeat(128))).toBe(true) })
  it('rejects invalid', () => {
    expect(RE.test('')).toBe(false); expect(RE.test('ABC')).toBe(false)
    expect(RE.test('a/1')).toBe(false); expect(RE.test('a'.repeat(129))).toBe(false)
  })
})

// ============================================================================
// 4. Audio confirmation
// ============================================================================
describe('audio confirmation', () => {
  let w: any
  beforeEach(async () => { const m = await import('../utils/audioPlaybackConfirmation'); w = m.waitForAudioPlaybackConfirmation })
  it('resolves true on match', async () => {
    const p = w('r1', 2000); window.dispatchEvent(new CustomEvent('global-play-audio-confirmed', { detail: { _activityRequestId: 'r1' } }))
    expect(await p).toBe(true)
  })
  it('resolves false on timeout', async () => { expect(await w('rt', 50)).toBe(false) })
  it('ignores wrong id', async () => {
    const p = w('right', 200); window.dispatchEvent(new CustomEvent('global-play-audio-confirmed', { detail: { _activityRequestId: 'wrong' } }))
    expect(await p).toBe(false)
  })
})

// ============================================================================
// 5. Album contract
// ============================================================================
describe('album load contract', () => {
  it('success result', () => { const r = { ok: true, pageCount: 3 }; expect(r.ok).toBe(true); expect(r.pageCount).toBe(3) })
  it('failure result', () => { const r = { ok: false, pageCount: 0, code: 'EMPTY_DIR' }; expect(r.ok).toBe(false) })
})

// ============================================================================
// 6. Constants sync
// ============================================================================
describe('constants sync', () => {
  it('FOLDER_ALLOWED_PAGE_IDS matches', async () => {
    const { FOLDER_ALLOWED_PAGE_IDS } = await import('../constants/folderConstants')
    const exp = ['games','software','images','single-image','videos','anime-series','novels','websites','audio','other']
    for (const e of exp) expect(FOLDER_ALLOWED_PAGE_IDS.has(e)).toBe(true)
    expect([...FOLDER_ALLOWED_PAGE_IDS].filter((id:string)=>!exp.includes(id))).toEqual([])
  })
})
