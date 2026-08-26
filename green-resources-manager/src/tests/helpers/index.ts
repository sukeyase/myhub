/**
 * 测试辅助工具统一导出
 *
 * 使用方式:
 * ```ts
 * import { createTempDir, createTempDirWithFiles } from './helpers'
 * import { createTempDatabase, createTestDatabaseWithSchema } from './helpers'
 * ```
 */

export {
  createTempDir,
  createTempDirWithFiles,
  type TempDir,
} from './temp-dir'

export {
  createTempDatabase,
  createTempFileDatabase,
  createTestDatabaseWithSchema,
  type TempDatabase,
} from './temp-db'

export {
  countActiveMenus,
  findTeleportedMenu,
  requireTeleportedMenu,
  type TeleportedMenu,
} from './category-more-menu-teleport'
