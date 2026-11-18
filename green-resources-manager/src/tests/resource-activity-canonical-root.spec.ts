import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import path from 'node:path'
import { createTempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')
const dataRoot = require('../../electron/utils/data-root')
const activity = require('../../electron/database/resource-activity')
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('activity database uses the canonical selected library', () => {
  it('uses the exact canonical custom/default root without another settings read', () => {
    const temp = createTempDir()
    try {
      vi.stubEnv('GRM_ACTIVITY_TEST_DB_PATH', '')
      vi.stubEnv('GRM_TEMP_DATA_ROOT', '')
      vi.stubEnv('GRM_SMOKE_TEST', '')
      vi.spyOn(dataRoot, 'getSaveDataDir').mockReturnValue(path.join(temp.path, 'fallback'))
      const resolve = vi.spyOn(sqlite, 'getSaveDataDirectory').mockReturnValue(path.join(temp.path, 'canonical'))
      expect(activity.getDatabasePath()).toBe(path.join(temp.path, 'canonical', 'database.db'))
      expect(resolve).toHaveBeenCalledTimes(1)
    } finally { temp.cleanup() }
  })

  it('retains explicit test and temporary-root precedence over canonical selection', () => {
    const temp = createTempDir()
    try {
      const resolve = vi.spyOn(sqlite, 'getSaveDataDirectory')
      vi.stubEnv('GRM_ACTIVITY_TEST_DB_PATH', path.join(temp.path, 'activity-test.db'))
      vi.stubEnv('GRM_TEMP_DATA_ROOT', temp.path)
      expect(activity.getDatabasePath()).toBe(path.join(temp.path, 'activity-test.db'))
      vi.stubEnv('GRM_ACTIVITY_TEST_DB_PATH', '')
      expect(activity.getDatabasePath()).toBe(path.join(temp.path, 'SaveData', 'database.db'))
      expect(resolve).not.toHaveBeenCalled()
    } finally { temp.cleanup() }
  })

  it('fails closed in smoke mode before consulting any real library', () => {
    vi.stubEnv('GRM_ACTIVITY_TEST_DB_PATH', '')
    vi.stubEnv('GRM_TEMP_DATA_ROOT', '')
    vi.stubEnv('GRM_SMOKE_TEST', '1')
    const resolve = vi.spyOn(sqlite, 'getSaveDataDirectory')
    expect(() => activity.getDatabasePath()).toThrow('GRM_TEMP_DATA_ROOT')
    expect(resolve).not.toHaveBeenCalled()
  })
})
