// @vitest-environment node
/**
 * Round 21A：临时数据隔离测试。
 *
 * 直接调用真实 data-root 模块（electron/utils/data-root.js）：
 *   - 临时数据根正确传入
 *   - 冒烟测试模式缺少临时数据根时拒绝（fail-closed）
 *   - 默认生产启动仍使用正常路径（<cwd>/SaveData）
 *   - sqlite.getSaveDataDirectory / resource-activity.getDatabasePath 与隔离一致
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'path'
import { createTempDir } from './helpers/temp-dir'

const ENV_ROOT = 'GRM_TEMP_DATA_ROOT'
const ENV_SMOKE = 'GRM_SMOKE_TEST'

const saved: Record<string, string | undefined> = {}
function snapshotEnv() {
  saved[ENV_ROOT] = process.env[ENV_ROOT]
  saved[ENV_SMOKE] = process.env[ENV_SMOKE]
}
function restoreEnv() {
  if (saved[ENV_ROOT] === undefined) delete process.env[ENV_ROOT]
  else process.env[ENV_ROOT] = saved[ENV_ROOT]
  if (saved[ENV_SMOKE] === undefined) delete process.env[ENV_SMOKE]
  else process.env[ENV_SMOKE] = saved[ENV_SMOKE]
}

afterEach(() => {
  restoreEnv()
})

describe('data-root 临时数据隔离', () => {
  it('设置 GRM_TEMP_DATA_ROOT 时 getSaveDataDir 指向 <root>/SaveData', async () => {
    snapshotEnv()
    process.env[ENV_ROOT] = 'C:/Temp My/GRM Data'
    const { getSaveDataDir, getTempDataRoot } = await import('../../electron/utils/data-root.js')
    expect(getTempDataRoot()).toMatch(/GRM Data/)
    expect(getSaveDataDir().endsWith(join('GRM Data', 'SaveData'))).toBe(true)
  })

  it('冒烟测试模式缺少临时数据根时 fail-closed 抛错', async () => {
    snapshotEnv()
    delete process.env[ENV_ROOT]
    process.env[ENV_SMOKE] = '1'
    const { getSaveDataDir, resolveDataRoot } = await import('../../electron/utils/data-root.js')
    expect(resolveDataRoot).toThrow(/GRM_TEMP_DATA_ROOT/)
    expect(getSaveDataDir).toThrow(/拒绝访问真实 SaveData/)
  })

  it('默认生产启动（无环境变量）返回 <cwd>/SaveData', async () => {
    snapshotEnv()
    delete process.env[ENV_ROOT]
    delete process.env[ENV_SMOKE]
    const { getSaveDataDir, isSmokeTest } = await import('../../electron/utils/data-root.js')
    expect(isSmokeTest()).toBe(false)
    expect(getSaveDataDir()).toBe(join(process.cwd(), 'SaveData'))
  })

  it('sqlite.getSaveDataDirectory 在覆盖模式下不再读取真实设置文件', async () => {
    snapshotEnv()
    const tempRoot = join(process.cwd(), '..', 'grm-isolation-tmp')
    process.env[ENV_ROOT] = tempRoot
    delete process.env[ENV_SMOKE]
    const { getSaveDataDirectory } = await import('../../electron/database/sqlite.js')
    const dir = getSaveDataDirectory()
    expect(dir).toBe(join(tempRoot, 'SaveData'))
  })

  it('resource-activity.getDatabasePath 在覆盖模式下指向临时数据库', async () => {
    snapshotEnv()
    const tempRoot = join(process.cwd(), '..', 'grm-activity-tmp')
    process.env[ENV_ROOT] = tempRoot
    delete process.env[ENV_SMOKE]
    delete process.env.GRM_ACTIVITY_TEST_DB_PATH
    const { getDatabasePath } = await import('../../electron/database/resource-activity.js')
    expect(getDatabasePath()).toBe(join(tempRoot, 'SaveData', 'database.db'))
  })

  it('冒烟测试模式下 sqlite.getSaveDataDirectory 缺少临时根时抛错（fail-closed）', async () => {
    snapshotEnv()
    delete process.env[ENV_ROOT]
    process.env[ENV_SMOKE] = '1'
    const { getSaveDataDirectory } = await import('../../electron/database/sqlite.js')
    expect(getSaveDataDirectory).toThrow(/拒绝访问真实 SaveData|GRM_TEMP_DATA_ROOT/)
  })

  it('selects a configured storage directory and ignores a path pointing to a file', async () => {
    snapshotEnv()
    delete process.env[ENV_ROOT]
    delete process.env[ENV_SMOKE]
    const temp = createTempDir()
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(temp.path)
    try {
      const { getSaveDataDirectory } = await import('../../electron/database/sqlite.js')
      const selected = temp.mkdir('用户库 #100%')
      const file = temp.writeFile('文件误选.txt', 'data')
      function configure(saveDataPath: string) {
        temp.writeFile('SaveData/Settings/settings.json', JSON.stringify({
          settings: { saveDataLocation: 'custom', saveDataPath },
        }))
      }
      configure(selected)
      expect(getSaveDataDirectory()).toBe(join(selected, 'SaveData'))
      expect(existsSync(join(selected, 'SaveData'))).toBe(false)
      configure(file)
      expect(getSaveDataDirectory()).toBe(join(temp.path, 'SaveData'))
      expect(existsSync(join(file, 'SaveData'))).toBe(false)
    } finally {
      cwd.mockRestore()
      temp.cleanup()
    }
  })
})
