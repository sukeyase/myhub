/**
 * 桌宠资源计数（Round 5B-Fix 7 / Fix 8）
 *
 * 桌宠收益页面需要的真实资源数量，来自当前 SQLite 资源表（唯一事实来源），
 * 不再读取废弃 games.json，也不再让桌宠 preload 暴露任意 SQLite / 通用 invoke。
 *
 * 页面别名不能直接成为 SQL 表名（movie→video、animation/videoFolder、
 * audio/audioFolder 共表、single-image 等），统一在 COUNT_BUCKET_TABLES 中
 * 映射为白名单表名：
 *   - games   → games
 *   - novels  → novel
 *   - videos  → video + videoFolder（视频与番剧/视频文件夹）
 *   - images  → manga + singleImage（漫画/图片与单图）
 *   - audios  → audio（audioFolder 与 audio 共表）
 *
 * Round 5B-Fix 8 错误语义（禁止把数据库错误伪装成“成功且全部为 0”）：
 *   - 合法空表 → 0；未初始化表（no such table，预期情况）→ 0；
 *   - malformed / closed / busy / locked / prepare·get 异常 / 非预期 SQLite 错误
 *     → 整个快照返回 ok:false + 稳定错误码（PET_COUNT_DATABASE_BUSY /
 *       PET_COUNT_DATABASE_ERROR），绝不允许部分成功数据与 0 混合；
 *   - 错误信息脱敏：不泄露数据库路径、SQL、堆栈或内部异常文本；
 *   - 所有结束路径 finally close。
 *
 * 只返回计数数字，绝不返回资源记录 / 资源路径 / 封面路径 / 完整 games 数组。
 * 测试必须注入 dbFactory（:memory: / 临时目录），测试环境缺工厂时 fail-closed，
 * 绝不打开真实 SaveData。
 */

const { isAllowedTableName } = require('./resource-table-map')

/** 计数桶 → SQL 表（全部在 RESOURCE_TABLES 白名单内） */
const COUNT_BUCKET_TABLES = Object.freeze({
  games: ['games'],
  novels: ['novel'],
  videos: ['video', 'videoFolder'],
  images: ['manga', 'singleImage'],
  audios: ['audio'],
})

/** 计数桶白名单（校验用） */
const COUNT_BUCKETS = Object.freeze(['games', 'novels', 'videos', 'images', 'audios'])

/** 稳定错误码 */
const PET_COUNT_DATABASE_ERROR = 'PET_COUNT_DATABASE_ERROR'
const PET_COUNT_DATABASE_BUSY = 'PET_COUNT_DATABASE_BUSY'

/** 是否为“表不存在”这一预期情况（数据库未初始化） */
function isNoSuchTable(err) {
  return /no such table/i.test(String((err && err.message) || err))
}

/** 是否为 busy / locked（可稳定识别） */
function isBusyOrLocked(err) {
  return /database is (busy|locked)|SQLITE_BUSY|SQLITE_LOCKED/i.test(String((err && err.message) || err))
}

/** 分类 SQLite 异常 → 稳定错误码 */
function classifySqliteError(err) {
  return isBusyOrLocked(err) ? PET_COUNT_DATABASE_BUSY : PET_COUNT_DATABASE_ERROR
}

/**
 * 单表计数（只抛不吞）。
 * @returns {number}
 */
function countRows(db, tableName) {
  const row = db.prepare(`SELECT COUNT(*) AS c FROM "${tableName}"`).get()
  return row && typeof row.c === 'number' ? row.c : 0
}

/**
 * 安全计数：仅“no such table”（未初始化）按设计返回 0；其余异常向上抛，
 * 由 getPetResourceCounts 统一返回脱敏失败（禁止伪装成 0）。
 */
function countRowsSafe(db, tableName) {
  try {
    return countRows(db, tableName)
  } catch (err) {
    if (isNoSuchTable(err)) return 0
    throw err
  }
}

/**
 * 计算桌宠资源数量。
 * @param {() => import('better-sqlite3').Database} [dbFactory] - 测试注入工厂；缺省使用 sqlite.getDatabasePath()
 * @returns {{ ok: true, data: { games: number, novels: number, videos: number, images: number, audios: number, total: number } }
 *          | { ok: false, code: string, message: string }}
 */
function getPetResourceCounts(dbFactory) {
  if (typeof dbFactory !== 'function') {
    // 测试环境未注入工厂 → fail-closed，绝不打开真实 SaveData
    if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') {
      return { ok: false, code: 'PET_COUNT_DB_NOT_CONFIGURED', message: '资源统计暂不可用' }
    }
    const Database = require('better-sqlite3')
    const { getDatabasePath } = require('./sqlite')
    dbFactory = () => new Database(getDatabasePath())
  }

  let db = null
  try {
    db = dbFactory()
    const counts = {}
    for (const bucket of COUNT_BUCKETS) {
      let n = 0
      for (const t of COUNT_BUCKET_TABLES[bucket]) {
        if (isAllowedTableName(t)) n += countRowsSafe(db, t)
      }
      counts[bucket] = n
    }
    const total = counts.games + counts.novels + counts.videos + counts.images + counts.audios
    return { ok: true, data: { ...counts, total } }
  } catch (err) {
    // 任一计数桶失败 → 整个快照失败（无伪造全 0 / 部分成功数据）
    const code = classifySqliteError(err)
    return { ok: false, code, message: '资源统计暂不可用' }
  } finally {
    if (db && typeof db.close === 'function') {
      try { db.close() } catch (_) { /* 忽略 */ }
    }
  }
}

module.exports = {
  COUNT_BUCKET_TABLES,
  COUNT_BUCKETS,
  PET_COUNT_DATABASE_ERROR,
  PET_COUNT_DATABASE_BUSY,
  isNoSuchTable,
  isBusyOrLocked,
  classifySqliteError,
  countRows,
  getPetResourceCounts,
}
