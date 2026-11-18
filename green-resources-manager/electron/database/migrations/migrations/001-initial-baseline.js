/**
 * 迁移 001 — 初始基线
 *
 * 职责：
 * 1. 检测旧式扁平资源表，用完整字段语义映射转换为新格式
 * 2. 检测并迁移/拒绝不兼容的系统表结构
 * 3. 创建并校验所有页面索引表（含默认页面和 pages 表中的自定义页面）
 * 4. 迁移后校验所有约束（主键、NOT NULL、索引），不只是列名
 *
 * 安全保证：
 * - 任何步骤失败都会回滚整个事务，保持 user_version=0
 * - JSON 数组字段如果无法安全解析，中止迁移而非静默丢数据
 * - 约束缺失可安全修复时原子重建，否则回滚
 */

const RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]

// ============================================================
// 字段映射规则（保持不变）
// ============================================================

const FIELD_MAPPINGS = {
  _game_like: {
    executablePath: 'resourcePath',
    lastPlayed: 'visitedSessions',
    totalPlayTime: 'playTime',
  },
  video: {
    filePath: 'resourcePath',
    lastWatched: 'visitedSessions',
  },
  audio: {
    filePath: 'resourcePath',
    thumbnail: 'coverPath',
  },
  novel: {
    filePath: 'resourcePath',
  },
  website: {
    url: 'resourcePath',
    lastVisited: 'visitedSessions',
  },
  _image_like: {
    folderPath: 'resourcePath',
    cover: 'coverPath',
  },
  _videofolder: {
    folderPath: 'resourcePath',
    lastViewed: 'visitedSessions',
  },
}

const SINGLE_TO_ARRAY_FIELDS = [
  'lastPlayed', 'lastWatched', 'lastRead', 'lastViewed', 'lastVisited',
]

const JSON_ARRAY_COLUMNS = [
  'developers', 'tags', 'actors', 'voiceActors', 'productionTeam',
  'visitedSessions', 'publisher',
]

// ============================================================
// 默认页面 ID 列表（来自现有代码 DEFAULT_PAGE_IDS 模式）
// ============================================================

const DEFAULT_PAGE_IDS = [
  'games',
  'software',
  'images',
  'single-image',
  'videos',
  'anime-series',
  'novels',
  'websites',
  'audio',
  'other',
  'test-game',
]

/**
 * 将页面 ID 转换为安全的 SQL 表名。
 * 仅允许字母、数字、下划线和连字符；连字符替换为下划线。
 */
function pageIdToTableName(pageId) {
  if (typeof pageId !== 'string' || pageId.length === 0) {
    throw new Error(`无效的页面ID: "${pageId}"，无法生成表名`)
  }
  // 安全检查：拒绝包含危险字符的 ID
  if (!/^[a-zA-Z0-9_-]+$/.test(pageId)) {
    throw new Error(
      `页面ID "${pageId}" 包含不允许的字符。` +
      '仅允许字母、数字、下划线和连字符。无法安全生成表名。'
    )
  }
  return pageId.replace(/-/g, '_') + '_page'
}

/**
 * 页面索引表的正确 DDL
 */
function pageIndexTableDDL(tableName) {
  return `CREATE TABLE "${tableName}" (
    id TEXT PRIMARY KEY,
    resourceType TEXT NOT NULL,
    resourceId TEXT NOT NULL
  )`
}

function pageIndexIdxDDL(tableName) {
  return `CREATE INDEX IF NOT EXISTS "idx_${tableName}_resource"
    ON "${tableName}"(resourceType, resourceId)`
}

// ============================================================
// 辅助函数
// ============================================================

function tableExists(db, tableName) {
  return !!db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
  ).get(tableName)
}

/**
 * 获取表的所有列信息（含 pk、notnull、dflt_value）
 */
function getTableInfo(db, tableName) {
  return db.prepare(`PRAGMA table_info("${tableName}")`).all()
}

function getTableColumns(db, tableName) {
  return getTableInfo(db, tableName).map(c => c.name)
}

/**
 * 获取表的索引列表
 */
function getIndexList(db, tableName) {
  return db.prepare(`PRAGMA index_list("${tableName}")`).all()
}

/**
 * 获取指定索引的列
 */
function getIndexInfo(db, indexName) {
  return db.prepare(`PRAGMA index_info("${indexName}")`).all()
}

function isNewFormatTable(db, tableName) {
  return getTableColumns(db, tableName).includes('jsonData')
}

// ============================================================
// JSON 安全解析（保持不变）
// ============================================================

function safeParseJsonArray(value, columnName, rowId) {
  if (value === null || value === undefined) return []
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '' || trimmed === 'null') return []
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) return parsed
      if (typeof parsed === 'object' && parsed !== null) return [parsed]
      return [parsed]
    } catch (e) {
      throw new Error(
        `字段 ${columnName} 包含无法解析的 JSON 数据（行 ${rowId}）。` +
        `原始值: "${trimmed.substring(0, 80)}"。无法安全迁移。`
      )
    }
  }
  return [value]
}

function parseIsFavorite(value) {
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1' || value === true) return true
  return false
}

function getFieldMapping(tableName) {
  switch (tableName) {
    case 'games': case 'software': return FIELD_MAPPINGS._game_like
    case 'video': return FIELD_MAPPINGS.video
    case 'audio': return FIELD_MAPPINGS.audio
    case 'novel': return FIELD_MAPPINGS.novel
    case 'website': return FIELD_MAPPINGS.website
    case 'manga': case 'singleImage': return FIELD_MAPPINGS._image_like
    case 'videoFolder': return FIELD_MAPPINGS._videofolder
    default: return {}
  }
}

function mapTableToResourceType(tableName) {
  const map = {
    'games': 'game', 'software': 'software', 'manga': 'manga',
    'singleImage': 'singleImage', 'video': 'movie', 'videoFolder': 'animation',
    'audio': 'audio', 'novel': 'novel', 'website': 'website', 'other': 'other',
  }
  return map[tableName] || tableName
}

// ============================================================
// 旧格式资源表迁移（保持不变）
// ============================================================

function convertOldRow(row, tableName) {
  const mapping = getFieldMapping(tableName)
  const result = {}

  for (const [oldCol, value] of Object.entries(row)) {
    const newKey = (oldCol in mapping) ? mapping[oldCol] : oldCol
    if (newKey === null) continue

    if (SINGLE_TO_ARRAY_FIELDS.includes(oldCol) && newKey === 'visitedSessions') {
      if (value && typeof value === 'string' && value.trim()) {
        result[newKey] = [value]
      } else {
        result[newKey] = []
      }
      continue
    }

    if (JSON_ARRAY_COLUMNS.includes(oldCol) || JSON_ARRAY_COLUMNS.includes(newKey)) {
      result[newKey] = safeParseJsonArray(value, oldCol, row.id)
      continue
    }

    if (oldCol === 'isFavorite' || newKey === 'isFavorite') {
      result[newKey] = parseIsFavorite(value)
      continue
    }

    if (['playCount', 'playTime', 'totalPlayTime', 'folderSize', 'duration', 'pagesCount'].includes(newKey)) {
      const num = Number(value)
      result[newKey] = isNaN(num) ? 0 : num
      continue
    }

    result[newKey] = value
  }

  if (!result.resourceType) {
    result.resourceType = mapTableToResourceType(tableName)
  }

  return result
}

function convertOldResourceTable(db, tableName) {
  const rows = db.prepare(`SELECT * FROM "${tableName}"`).all()

  if (rows.length === 0) {
    db.exec(`DROP TABLE "${tableName}"`)
    db.exec(`CREATE TABLE "${tableName}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
    return { converted: 0 }
  }

  for (const row of rows) {
    if (!row.id) {
      throw new Error(`表 ${tableName} 中存在缺少 id 的行，无法安全转换。`)
    }
  }

  const tempTable = `"${tableName}_migrate_001"`
  db.exec(`DROP TABLE IF EXISTS ${tempTable}`)
  db.exec(`CREATE TABLE ${tempTable} (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)

  const insert = db.prepare(
    `INSERT INTO ${tempTable} (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`
  )

  const now = new Date().toISOString()
  for (const row of rows) {
    const obj = convertOldRow(row, tableName)
    insert.run(row.id, JSON.stringify(obj), now, null)
  }

  db.exec(`DROP TABLE "${tableName}"`)
  db.exec(`ALTER TABLE ${tempTable} RENAME TO "${tableName}"`)

  return { converted: rows.length }
}

// ============================================================
// 系统表迁移（保持不变）
// ============================================================

function migrateSettingsTable(db) {
  if (!tableExists(db, 'settings')) {
    db.exec(`CREATE TABLE IF NOT EXISTS settings (
      id TEXT PRIMARY KEY DEFAULT 'main',
      jsonData TEXT NOT NULL,
      timestamp TEXT,
      version TEXT
    )`)
    return
  }

  const cols = getTableColumns(db, 'settings')
  if (cols.includes('jsonData')) return

  if (cols.includes('key') && cols.includes('value')) {
    const rows = db.prepare('SELECT key, value FROM settings').all()
    const settingsObj = {}
    for (const { key, value } of rows) {
      if (key === 'timestamp' || key === 'version' || key === 'id') continue
      try { settingsObj[key] = JSON.parse(value) } catch { settingsObj[key] = value }
    }
    db.exec('DROP TABLE settings')
    db.exec(`CREATE TABLE settings (
      id TEXT PRIMARY KEY DEFAULT 'main',
      jsonData TEXT NOT NULL,
      timestamp TEXT,
      version TEXT
    )`)
    db.prepare('INSERT INTO settings (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)').run(
      'main', JSON.stringify(settingsObj), new Date().toISOString(), null
    )
    return
  }

  throw new Error(
    `settings 表结构无法识别 (列: ${cols.join(', ')})。无法安全迁移。`
  )
}

function migrateUserTable(db) {
  if (!tableExists(db, 'user')) {
    db.exec(`CREATE TABLE IF NOT EXISTS user (
      id TEXT PRIMARY KEY DEFAULT 'main',
      jsonData TEXT NOT NULL,
      timestamp TEXT,
      version TEXT
    )`)
    return
  }

  const cols = getTableColumns(db, 'user')
  if (cols.includes('jsonData')) return

  if (cols.includes('key') && cols.includes('value')) {
    const rows = db.prepare('SELECT key, value FROM user').all()
    const userObj = {}
    for (const { key, value } of rows) {
      if (key === 'timestamp' || key === 'version' || key === 'id') continue
      try { userObj[key] = JSON.parse(value) } catch { userObj[key] = value }
    }
    db.exec('DROP TABLE user')
    db.exec(`CREATE TABLE user (
      id TEXT PRIMARY KEY DEFAULT 'main',
      jsonData TEXT NOT NULL,
      timestamp TEXT,
      version TEXT
    )`)
    db.prepare('INSERT INTO user (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)').run(
      'main', JSON.stringify(userObj), new Date().toISOString(), null
    )
    return
  }

  throw new Error(
    `user 表结构无法识别 (列: ${cols.join(', ')})。无法安全迁移。`
  )
}

function migrateAchievementsTable(db) {
  if (!tableExists(db, 'achievements')) {
    db.exec(`CREATE TABLE IF NOT EXISTS achievements (
      achievementId TEXT PRIMARY KEY,
      unlocked INTEGER DEFAULT 0,
      unlockTime TEXT
    )`)
    return
  }

  const cols = getTableColumns(db, 'achievements')
  for (const c of ['achievementId', 'unlocked']) {
    if (!cols.includes(c)) {
      throw new Error(
        `achievements 表缺少必需列 '${c}' (现有: ${cols.join(', ')})。无法安全迁移。`
      )
    }
  }
  if (!cols.includes('unlockTime')) {
    db.exec('ALTER TABLE achievements ADD COLUMN unlockTime TEXT')
  }
}

function migratePagesTable(db) {
  if (!tableExists(db, 'pages')) {
    db.exec(`CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      icon TEXT,
      addedDate TEXT,
      updatedDate TEXT
    )`)
    return
  }

  const cols = getTableColumns(db, 'pages')
  for (const c of ['id', 'name']) {
    if (!cols.includes(c)) {
      throw new Error(
        `pages 表缺少必需列 '${c}' (现有: ${cols.join(', ')})。无法安全迁移。`
      )
    }
  }
  // 添加可能缺失的可选列
  for (const c of ['description', 'icon', 'addedDate', 'updatedDate']) {
    if (!cols.includes(c)) {
      db.exec(`ALTER TABLE pages ADD COLUMN "${c}" TEXT`)
    }
  }
}

// ============================================================
// 页面索引表统一处理
// ============================================================

/**
 * 获取所有需要确保存在的页面索引表名。
 * 合并默认页面和 pages 表中的自定义页面。
 */
function getAllPageIndexTableNames(db) {
  const names = new Set()

  // 默认页面
  for (const pageId of DEFAULT_PAGE_IDS) {
    names.add(pageIdToTableName(pageId))
  }

  // pages 表中的自定义页面
  if (tableExists(db, 'pages')) {
    try {
      const rows = db.prepare('SELECT id FROM pages').all()
      for (const { id } of rows) {
        if (id && typeof id === 'string') {
          names.add(pageIdToTableName(id))
        }
      }
    } catch (_) {
      // pages 表存在但无法读取 → 不在 up() 阶段处理，由 validate 报告
    }
  }

  return [...names].sort()
}

/**
 * 确保页面索引表存在且结构正确。
 * 已存在但结构无法识别 → 抛异常回滚。
 */
function migratePageIndexTable(db, tableName) {
  if (!tableExists(db, tableName)) {
    db.exec(pageIndexTableDDL(tableName))
    db.exec(pageIndexIdxDDL(tableName))
    return
  }

  const cols = getTableColumns(db, tableName)

  // 必需列
  const required = ['id', 'resourceType', 'resourceId']
  const hasAll = required.every(c => cols.includes(c))

  if (!hasAll) {
    throw new Error(
      `页面索引表 "${tableName}" 结构不正确 (现有列: ${cols.join(', ')})。` +
      `需要列: ${required.join(', ')}。无法安全迁移。`
    )
  }

  // 确保索引存在
  db.exec(pageIndexIdxDDL(tableName))
}

// ============================================================
// 原子表重建：保留全部数据的同时修复约束
// ============================================================

/**
 * 使用临时表原子重建。保留全部数据。
 * @param {object} db
 * @param {string} tableName
 * @param {string} newDDL - 新表的 CREATE TABLE 语句
 * @param {string[]} columnOrder - 列顺序（用于 INSERT SELECT）
 * @param {string[]} [postIndexes] - 重建后需要创建的索引 DDL 列表
 */
function rebuildTableAtomically(db, tableName, newDDL, columnOrder, postIndexes) {
  const cols = columnOrder.join(', ')
  const temp = `${tableName}_rebuild_001`
  const tempQuoted = `"${temp}"`
  db.exec(`DROP TABLE IF EXISTS ${tempQuoted}`)
  // 替换 DDL 中的原始表名为临时表名
  // 先尝试匹配带引号的表名，再尝试不带引号的（只匹配单词边界）
  let fixedDDL = newDDL.replace(`"${tableName}"`, tempQuoted)
  if (fixedDDL === newDDL) {
    // 没有引号版本，尝试匹配不带引号的表名（只在 CREATE TABLE 上下文中）
    fixedDDL = newDDL.replace(new RegExp(`\\b${tableName}\\b`), tempQuoted)
  }
  db.exec(fixedDDL)
  // 将原数据复制到新表
  if (tableExists(db, tableName)) {
    db.exec(`INSERT INTO ${tempQuoted} (${cols}) SELECT ${cols} FROM "${tableName}"`)
    db.exec(`DROP TABLE "${tableName}"`)
  }
  db.exec(`ALTER TABLE ${tempQuoted} RENAME TO "${tableName}"`)
  if (postIndexes) {
    for (const idxDDL of postIndexes) {
      db.exec(idxDDL)
    }
  }
}

// ============================================================
// 约束级 schema 校验
// ============================================================

/**
 * 检查列约束：pk — 该列必须是主键
 */
function assertPrimaryKey(info, tableName, colName) {
  const col = info.find(c => c.name === colName)
  if (!col || col.pk === 0) {
    throw new Error(
      `约束校验失败: 表 "${tableName}" 的列 "${colName}" 必须是主键`
    )
  }
}

/**
 * 检查列约束：notnull
 */
function assertNotNull(info, tableName, colName) {
  const col = info.find(c => c.name === colName)
  if (!col || col.notnull === 0) {
    throw new Error(
      `约束校验失败: 表 "${tableName}" 的列 "${colName}" 必须为 NOT NULL`
    )
  }
}

/**
 * 检查列存在
 */
function assertColumnExists(info, tableName, colName) {
  if (!info.find(c => c.name === colName)) {
    throw new Error(
      `约束校验失败: 表 "${tableName}" 缺少必需列 "${colName}"`
    )
  }
}

/**
 * SQLite 类型亲和性规范化：统一为大写并去除空格。
 */
function normalizeSqliteType(type) {
  if (typeof type !== 'string') return ''
  return type.trim().toUpperCase()
}

/**
 * 检查列类型。忽略大小写和空格。
 */
function assertColumnType(info, tableName, colName, expectedType) {
  const col = info.find(c => c.name === colName)
  if (!col) return // 由 assertColumnExists 处理
  const actual = normalizeSqliteType(col.type)
  const expected = normalizeSqliteType(expectedType)
  if (actual !== expected) {
    throw new Error(
      `约束校验失败: 表 "${tableName}" 列 "${colName}" 类型应为 ${expected}，实际为 ${actual || '(空)'}`
    )
  }
}

/**
 * 检查复合索引存在且列顺序严格一致。
 * 使用 PRAGMA index_info 按 seqno 排序后逐列比较。
 * 不允许额外列、缺少列或顺序错误。
 */
function assertIndexExact(db, tableName, indexName, expectedCols) {
  const indexes = getIndexList(db, tableName)
  const found = indexes.find(ix => ix.name === indexName)
  if (!found) {
    throw new Error(
      `约束校验失败: 表 "${tableName}" 缺少必需索引 "${indexName}"`
    )
  }
  const ixInfo = getIndexInfo(db, indexName)
  // 按 seqno 排序得到真实列顺序
  ixInfo.sort((a, b) => a.seqno - b.seqno)
  const actualCols = ixInfo.map(c => c.name)

  if (actualCols.length !== expectedCols.length) {
    throw new Error(
      `约束校验失败: 表 "${tableName}" 的索引 "${indexName}" 列数不匹配 (期望 ${expectedCols.length}, 实际 ${actualCols.length})`
    )
  }
  for (let i = 0; i < expectedCols.length; i++) {
    if (actualCols[i] !== expectedCols[i]) {
      throw new Error(
        `约束校验失败: 表 "${tableName}" 的索引 "${indexName}" 列顺序错误 (位置 ${i}: 期望 ${expectedCols[i]}, 实际 ${actualCols[i]})`
      )
    }
  }
}

/**
 * 修复索引：如果存在但结构不对则删除重建，否则直接创建。
 */
function repairIndex(db, tableName, indexName, expectedCols) {
  const indexes = getIndexList(db, tableName)
  const found = indexes.find(ix => ix.name === indexName)
  if (found) {
    db.exec(`DROP INDEX IF EXISTS "${indexName}"`)
  }
  db.exec(`CREATE INDEX IF NOT EXISTS "${indexName}" ON "${tableName}"(${expectedCols.join(', ')})`)
}

/**
 * 完整的约束级 schema 验证。
 * 在事务内、user_version 更新前调用。
 */
function validateSchema(db) {
  // ---- 资源表 ----
  for (const tableName of RESOURCE_TABLES) {
    if (!tableExists(db, tableName)) {
      throw new Error(`约束校验失败: 资源表 "${tableName}" 不存在`)
    }
    const info = getTableInfo(db, tableName)
    assertPrimaryKey(info, tableName, 'id')
    assertColumnType(info, tableName, 'id', 'TEXT')
    assertNotNull(info, tableName, 'jsonData')
    assertColumnType(info, tableName, 'jsonData', 'TEXT')
    assertColumnExists(info, tableName, 'timestamp')
    assertColumnType(info, tableName, 'timestamp', 'TEXT')
    assertColumnExists(info, tableName, 'version')
    assertColumnType(info, tableName, 'version', 'TEXT')
  }

  // ---- settings ----
  if (!tableExists(db, 'settings')) {
    throw new Error('约束校验失败: settings 表不存在')
  }
  {
    const info = getTableInfo(db, 'settings')
    assertPrimaryKey(info, 'settings', 'id')
    assertColumnType(info, 'settings', 'id', 'TEXT')
    assertNotNull(info, 'settings', 'jsonData')
    assertColumnType(info, 'settings', 'jsonData', 'TEXT')
    assertColumnExists(info, 'settings', 'timestamp')
    assertColumnType(info, 'settings', 'timestamp', 'TEXT')
    assertColumnExists(info, 'settings', 'version')
    assertColumnType(info, 'settings', 'version', 'TEXT')
  }

  // ---- user ----
  if (!tableExists(db, 'user')) {
    throw new Error('约束校验失败: user 表不存在')
  }
  {
    const info = getTableInfo(db, 'user')
    assertPrimaryKey(info, 'user', 'id')
    assertColumnType(info, 'user', 'id', 'TEXT')
    assertNotNull(info, 'user', 'jsonData')
    assertColumnType(info, 'user', 'jsonData', 'TEXT')
    assertColumnExists(info, 'user', 'timestamp')
    assertColumnType(info, 'user', 'timestamp', 'TEXT')
    assertColumnExists(info, 'user', 'version')
    assertColumnType(info, 'user', 'version', 'TEXT')
  }

  // ---- achievements ----
  if (!tableExists(db, 'achievements')) {
    throw new Error('约束校验失败: achievements 表不存在')
  }
  {
    const info = getTableInfo(db, 'achievements')
    assertPrimaryKey(info, 'achievements', 'achievementId')
    assertColumnType(info, 'achievements', 'achievementId', 'TEXT')
    assertColumnExists(info, 'achievements', 'unlocked')
    assertColumnExists(info, 'achievements', 'unlockTime')
    assertColumnType(info, 'achievements', 'unlockTime', 'TEXT')
    const ucol = info.find(c => c.name === 'unlocked')
    if (ucol) {
      const utype = normalizeSqliteType(ucol.type)
      if (utype !== 'INTEGER' && utype !== 'INT') {
        throw new Error(
          `约束校验失败: achievements.unlocked 类型应为 INTEGER，实际为 ${utype || '(空)'}`
        )
      }
      if (ucol.notnull === 0 && ucol.dflt_value === null) {
        throw new Error(
          '约束校验失败: achievements.unlocked 必须为 NOT NULL 或具有 DEFAULT 值'
        )
      }
    }
  }

  // ---- pages ----
  if (!tableExists(db, 'pages')) {
    throw new Error('约束校验失败: pages 表不存在')
  }
  {
    const info = getTableInfo(db, 'pages')
    assertPrimaryKey(info, 'pages', 'id')
    assertColumnType(info, 'pages', 'id', 'TEXT')
    assertNotNull(info, 'pages', 'name')
    assertColumnType(info, 'pages', 'name', 'TEXT')
    assertColumnExists(info, 'pages', 'description')
    assertColumnType(info, 'pages', 'description', 'TEXT')
    assertColumnExists(info, 'pages', 'icon')
    assertColumnType(info, 'pages', 'icon', 'TEXT')
    assertColumnExists(info, 'pages', 'addedDate')
    assertColumnType(info, 'pages', 'addedDate', 'TEXT')
    assertColumnExists(info, 'pages', 'updatedDate')
    assertColumnType(info, 'pages', 'updatedDate', 'TEXT')
  }

  // ---- 所有页面索引表 ----
  const pageTableNames = getAllPageIndexTableNames(db)
  for (const pt of pageTableNames) {
    if (!tableExists(db, pt)) {
      throw new Error(`约束校验失败: 页面索引表 "${pt}" 不存在`)
    }
    const info = getTableInfo(db, pt)
    assertPrimaryKey(info, pt, 'id')
    assertColumnType(info, pt, 'id', 'TEXT')
    assertNotNull(info, pt, 'resourceType')
    assertColumnType(info, pt, 'resourceType', 'TEXT')
    assertNotNull(info, pt, 'resourceId')
    assertColumnType(info, pt, 'resourceId', 'TEXT')
    assertIndexExact(db, pt, `idx_${pt}_resource`, ['resourceType', 'resourceId'])
  }
}

// ============================================================
// up() — 约束修复阶段
// ============================================================

/**
 * 检查指定列的类型是否匹配。返回 true 表示需要修复。
 */
function hasTypeMismatch(info, colName, expectedType) {
  const col = info.find(c => c.name === colName)
  if (!col) return false
  return normalizeSqliteType(col.type) !== normalizeSqliteType(expectedType)
}

/**
 * 修复已知可修复的约束缺失与类型不匹配（原子重建保留数据）。
 * 在 up() 末尾、validate() 之前调用。
 */
function repairConstraints(db) {
  // ---- settings: 覆盖 id, jsonData, timestamp, version 全部 TEXT ----
  if (tableExists(db, 'settings')) {
    const info = getTableInfo(db, 'settings')
    const cols = info.map(c => c.name)
    const neededCols = ['id', 'jsonData', 'timestamp', 'version']
    const hasAllCols = neededCols.every(c => cols.includes(c))
    const idIsPk = info.find(c => c.name === 'id')?.pk === 1
    const jsonNotNull = info.find(c => c.name === 'jsonData')?.notnull === 1
    const typeBad = hasTypeMismatch(info, 'id', 'TEXT')
      || hasTypeMismatch(info, 'jsonData', 'TEXT')
      || hasTypeMismatch(info, 'timestamp', 'TEXT')
      || hasTypeMismatch(info, 'version', 'TEXT')

    if (hasAllCols && (!idIsPk || !jsonNotNull || typeBad)) {
      rebuildTableAtomically(
        db, 'settings',
        `CREATE TABLE settings (id TEXT PRIMARY KEY DEFAULT 'main', jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`,
        cols,
        null
      )
    }
  }

  // ---- user: 覆盖 id, jsonData, timestamp, version 全部 TEXT ----
  if (tableExists(db, 'user')) {
    const info = getTableInfo(db, 'user')
    const cols = info.map(c => c.name)
    const neededCols = ['id', 'jsonData', 'timestamp', 'version']
    const hasAllCols = neededCols.every(c => cols.includes(c))
    const idIsPk = info.find(c => c.name === 'id')?.pk === 1
    const jsonNotNull = info.find(c => c.name === 'jsonData')?.notnull === 1
    const typeBad = hasTypeMismatch(info, 'id', 'TEXT')
      || hasTypeMismatch(info, 'jsonData', 'TEXT')
      || hasTypeMismatch(info, 'timestamp', 'TEXT')
      || hasTypeMismatch(info, 'version', 'TEXT')

    if (hasAllCols && (!idIsPk || !jsonNotNull || typeBad)) {
      rebuildTableAtomically(
        db, 'user',
        `CREATE TABLE user (id TEXT PRIMARY KEY DEFAULT 'main', jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`,
        cols,
        null
      )
    }
  }

  // ---- pages: 覆盖 id, name, description, icon, addedDate, updatedDate 全部 TEXT ----
  if (tableExists(db, 'pages')) {
    const info = getTableInfo(db, 'pages')
    const cols = info.map(c => c.name)
    const neededCols = ['id', 'name', 'description', 'icon', 'addedDate', 'updatedDate']
    const hasAllCols = neededCols.every(c => cols.includes(c))
    const idIsPk = info.find(c => c.name === 'id')?.pk === 1
    const nameNotNull = info.find(c => c.name === 'name')?.notnull === 1
    const typeBad = hasTypeMismatch(info, 'id', 'TEXT')
      || hasTypeMismatch(info, 'name', 'TEXT')
      || hasTypeMismatch(info, 'description', 'TEXT')
      || hasTypeMismatch(info, 'icon', 'TEXT')
      || hasTypeMismatch(info, 'addedDate', 'TEXT')
      || hasTypeMismatch(info, 'updatedDate', 'TEXT')

    if (hasAllCols && (!idIsPk || !nameNotNull || typeBad)) {
      rebuildTableAtomically(
        db, 'pages',
        `CREATE TABLE pages (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, icon TEXT, addedDate TEXT, updatedDate TEXT)`,
        cols,
        null
      )
    }
  }

  // ---- 资源表: 修复 timestamp/version 错误类型（方案A：原子重建） ----
  const RESOURCE_DDL = (tableName) =>
    `CREATE TABLE "${tableName}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`

  for (const tableName of RESOURCE_TABLES) {
    if (!tableExists(db, tableName)) continue
    const info = getTableInfo(db, tableName)
    const cols = info.map(c => c.name)
    const neededCols = ['id', 'jsonData', 'timestamp', 'version']
    const hasAllCols = neededCols.every(c => cols.includes(c))
    if (!hasAllCols) continue
    const idIsPk = info.find(c => c.name === 'id')?.pk === 1
    const jsonNotNull = info.find(c => c.name === 'jsonData')?.notnull === 1
    const typeBad = hasTypeMismatch(info, 'id', 'TEXT')
      || hasTypeMismatch(info, 'jsonData', 'TEXT')
      || hasTypeMismatch(info, 'timestamp', 'TEXT')
      || hasTypeMismatch(info, 'version', 'TEXT')
    if (!idIsPk || !jsonNotNull || typeBad) {
      rebuildTableAtomically(db, tableName, RESOURCE_DDL(tableName), cols, null)
    }
  }

  // ---- achievements: 修复 unlockTime 错误类型（方案A：原子重建） ----
  if (tableExists(db, 'achievements')) {
    const info = getTableInfo(db, 'achievements')
    const cols = info.map(c => c.name)
    const neededCols = ['achievementId', 'unlocked']
    const hasAllCols = neededCols.every(c => cols.includes(c))
    if (hasAllCols) {
      const idIsPk = info.find(c => c.name === 'achievementId')?.pk === 1
      const typeBad = hasTypeMismatch(info, 'achievementId', 'TEXT')
        || hasTypeMismatch(info, 'unlockTime', 'TEXT')
        || hasTypeMismatch(info, 'unlocked', 'INTEGER')
      if (!idIsPk || typeBad) {
        rebuildTableAtomically(
          db, 'achievements',
          `CREATE TABLE achievements (achievementId TEXT PRIMARY KEY, unlocked INTEGER DEFAULT 0, unlockTime TEXT)`,
          cols,
          null
        )
      }
    }
  }

  // ---- 页面索引表: 修复约束、类型和索引顺序 ----
  const pageTableNames = getAllPageIndexTableNames(db)
  for (const pt of pageTableNames) {
    if (!tableExists(db, pt)) continue
    const info = getTableInfo(db, pt)
    const cols = info.map(c => c.name)
    const hasAllCols = ['id', 'resourceType', 'resourceId'].every(c => cols.includes(c))
    if (!hasAllCols) continue

    const idIsPk = info.find(c => c.name === 'id')?.pk === 1
    const rtNotNull = info.find(c => c.name === 'resourceType')?.notnull === 1
    const riNotNull = info.find(c => c.name === 'resourceId')?.notnull === 1
    const typeBad = hasTypeMismatch(info, 'id', 'TEXT')
      || hasTypeMismatch(info, 'resourceType', 'TEXT')
      || hasTypeMismatch(info, 'resourceId', 'TEXT')

    if (!idIsPk || !rtNotNull || !riNotNull || typeBad) {
      rebuildTableAtomically(
        db, pt,
        pageIndexTableDDL(pt),
        cols,
        [pageIndexIdxDDL(pt)]
      )
    } else {
      repairIndex(db, pt, `idx_${pt}_resource`, ['resourceType', 'resourceId'])
    }
  }
}

// ============================================================
// 主入口
// ============================================================

module.exports = {
  version: 1,
  name: 'initial-baseline',

  up(db) {
    // ===== 阶段 1：旧格式资源表检测与转换 =====
    const converted = []
    for (const tableName of RESOURCE_TABLES) {
      if (!tableExists(db, tableName)) {
        db.exec(`CREATE TABLE IF NOT EXISTS "${tableName}" (
          id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT
        )`)
        continue
      }

      if (isNewFormatTable(db, tableName)) continue

      if (!getTableColumns(db, tableName).includes('jsonData')) {
        const res = convertOldResourceTable(db, tableName)
        converted.push(`${tableName}(${res.converted})`)
        continue
      }

      throw new Error(`表 ${tableName} 格式无法识别。无法安全迁移。`)
    }

    // ===== 阶段 2：系统表迁移 =====
    migrateSettingsTable(db)
    migrateUserTable(db)
    migrateAchievementsTable(db)
    migratePagesTable(db)

    // ===== 阶段 3：所有页面索引表 =====
    const pageTableNames = getAllPageIndexTableNames(db)
    for (const pt of pageTableNames) {
      migratePageIndexTable(db, pt)
    }

    // ===== 阶段 4：约束修复（原子重建保留数据） =====
    repairConstraints(db)

    // 日志
    if (converted.length > 0) {
      console.log(`[Migration 001] 已转换旧格式表: ${converted.join(', ')}`)
    }
  },

  /**
   * 迁移后校验：在事务内、user_version 更新前调用。
   * 校验所有表结构、主键、NOT NULL 和必需索引。
   */
  validate(db) {
    validateSchema(db)
  },
}
