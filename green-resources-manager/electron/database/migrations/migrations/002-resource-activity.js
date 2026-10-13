/**
 * 迁移 002 — 资源活动记录
 *
 * 职责：
 * 1. 创建 resource_activity 表，存储统一资源活动记录
 * 2. 建立按时间、资源、页面维度的查询索引
 * 3. 校验 action CHECK 约束、NOT NULL、PK 和索引
 *
 * 安全保证：
 * - 任何步骤失败都会回滚整个事务
 * - validate 严格检查结构，同名但结构错误 → 回滚
 */

const TABLE_NAME = 'resource_activity'

const ACTION_VALUES = ['view', 'open', 'play', 'read']

const DDL = `CREATE TABLE IF NOT EXISTS ${TABLE_NAME} (
  id TEXT PRIMARY KEY,
  resourceId TEXT NOT NULL,
  resourceType TEXT NOT NULL,
  pageId TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('view','open','play','read')),
  occurredAt TEXT NOT NULL
)`

const INDEX_OCCURRED = `CREATE INDEX IF NOT EXISTS idx_activity_occurred ON ${TABLE_NAME}(occurredAt)`

const INDEX_RESOURCE = `CREATE INDEX IF NOT EXISTS idx_activity_resource ON ${TABLE_NAME}(resourceId, resourceType, occurredAt)`

const INDEX_PAGE = `CREATE INDEX IF NOT EXISTS idx_activity_page ON ${TABLE_NAME}(pageId, occurredAt)`

// ============================================================
// 辅助函数
// ============================================================

function tableExists(db, tableName) {
  return !!db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
  ).get(tableName)
}

function getTableColumns(db, tableName) {
  return db.prepare(`PRAGMA table_info("${tableName}")`).all().map(c => c.name)
}

function getTableInfo(db, tableName) {
  return db.prepare(`PRAGMA table_info("${tableName}")`).all()
}

function getIndexList(db, tableName) {
  return db.prepare(`PRAGMA index_list("${tableName}")`).all()
}

function getIndexInfo(db, indexName) {
  return db.prepare(`PRAGMA index_info("${indexName}")`).all()
}

// ============================================================
// 约束校验
// ============================================================

function validateSchema(db) {
  // 表存在
  if (!tableExists(db, TABLE_NAME)) {
    throw new Error(`约束校验失败: 表 "${TABLE_NAME}" 不存在`)
  }

  const info = getTableInfo(db, TABLE_NAME)
  const cols = info.map(c => c.name)

  // 所有列存在
  const required = ['id', 'resourceId', 'resourceType', 'pageId', 'action', 'occurredAt']
  for (const col of required) {
    if (!cols.includes(col)) {
      throw new Error(`约束校验失败: 表 "${TABLE_NAME}" 缺少必需列 "${col}"`)
    }
  }

  // id 为主键
  const idCol = info.find(c => c.name === 'id')
  if (!idCol || idCol.pk === 0) {
    throw new Error(`约束校验失败: 表 "${TABLE_NAME}" 的列 "id" 必须是主键`)
  }

  // NOT NULL 检查
  for (const colName of ['resourceId', 'resourceType', 'pageId', 'action', 'occurredAt']) {
    const col = info.find(c => c.name === colName)
    if (!col || col.notnull === 0) {
      throw new Error(`约束校验失败: 表 "${TABLE_NAME}" 的列 "${colName}" 必须为 NOT NULL`)
    }
  }

  // 检查是否有额外未知列
  if (cols.length !== required.length) {
    throw new Error(
      `约束校验失败: 表 "${TABLE_NAME}" 列数不匹配 ` +
      `(期望 ${required.length}, 实际 ${cols.length}: ${cols.join(', ')})`
    )
  }

  // ---- action CHECK 约束严格验证 (从 sqlite_master 解析) ----
  const createSQL = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type='table' AND name=?"
  ).get(TABLE_NAME)

  if (!createSQL || !createSQL.sql) {
    throw new Error(`约束校验失败: 表 "${TABLE_NAME}" 在 sqlite_master 中无建表 SQL`)
  }

  // 从 CREATE TABLE SQL 中提取 action 字段的 CHECK 约束
  // 匹配 CHECK(action IN (...)) 或 CHECK("action" IN (...)) 或 CHECK(`action` IN (...))
  const sqlText = createSQL.sql.replace(/\s+/g, ' ').replace(/["`]/g, '').toLowerCase()
  const checkMatch = sqlText.match(/check\s*\(\s*action\s+in\s*\(([^)]+)\)\s*\)/i)

  if (!checkMatch) {
    throw new Error(
      '约束校验失败: 表 "resource_activity" 缺少 action 字段的 CHECK 约束。' +
      '需要 CHECK(action IN (\'view\',\'open\',\'play\',\'read\'))'
    )
  }

  // 提取值列表并规范化
  const valuesStr = checkMatch[1]
  const values = valuesStr
    .split(',')
    .map(v => v.trim().replace(/^'|'$/g, '').replace(/^"|"$/g, ''))
    .filter(v => v.length > 0)

  // 数量必须恰好为 4
  if (values.length !== 4) {
    throw new Error(
      `约束校验失败: action CHECK 值数量不正确 ` +
      `(期望 4, 实际 ${values.length}: ${values.join(', ')})`
    )
  }

  // 检查重复
  const uniqueValues = new Set(values)
  if (uniqueValues.size !== values.length) {
    throw new Error(
      `约束校验失败: action CHECK 包含重复值: ${values.join(', ')}`
    )
  }

  // 必须恰好与合法值集合一致
  const expectedSet = new Set(ACTION_VALUES)
  const actualSet = new Set(values)
  const extra = values.filter(v => !expectedSet.has(v))
  const missing = ACTION_VALUES.filter(v => !actualSet.has(v))

  if (extra.length > 0) {
    throw new Error(
      `约束校验失败: action CHECK 包含非法值: ${extra.join(', ')}。` +
      `只允许: ${ACTION_VALUES.join(', ')}`
    )
  }
  if (missing.length > 0) {
    throw new Error(
      `约束校验失败: action CHECK 缺少必需值: ${missing.join(', ')}`
    )
  }

  // ---- 实践验证：尝试插入非法值 ----
  const checkActions = ['invalid_action_test', 'VIEW', '', 'Open']
  const testId = '_validate_check_test_'
  for (const badAction of checkActions) {
    try {
      db.exec('SAVEPOINT _migration_002_validate')
      db.prepare(
        `INSERT INTO ${TABLE_NAME} (id, resourceId, resourceType, pageId, action, occurredAt)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(testId + badAction, '_test', '_test', '_test', badAction, new Date().toISOString())
      // 如果插入成功 → CHECK 约束缺失或过宽松
      db.exec('ROLLBACK TO _migration_002_validate')
      throw new Error(
        `约束校验失败: 表 "${TABLE_NAME}" 的 action CHECK 约束缺失或过宽松。` +
        `非法值 "${badAction}" 未被拒绝。`
      )
    } catch (e) {
      // 预期行为：SQLITE_CONSTRAINT 或 CHECK constraint failed
      if (e.message && e.message.includes('约束校验失败')) {
        throw e // 是我们自己抛出的，重新抛出
      }
      // SQLite 拒绝了插入 → CHECK 生效
      try { db.exec('ROLLBACK TO _migration_002_validate') } catch (_) { /* ignore */ }
    }
  }

  // 验证所有合法值都能插入
  for (const goodAction of ACTION_VALUES) {
    try {
      db.exec('SAVEPOINT _migration_002_validate_good')
      db.prepare(
        `INSERT INTO ${TABLE_NAME} (id, resourceId, resourceType, pageId, action, occurredAt)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(testId + goodAction, '_test', '_test', '_test', goodAction, new Date().toISOString())
      db.exec('ROLLBACK TO _migration_002_validate_good')
    } catch (e) {
      try { db.exec('ROLLBACK TO _migration_002_validate_good') } catch (_) { /* ignore */ }
      throw new Error(
        `约束校验失败: 表 "${TABLE_NAME}" 的 action CHECK 拒绝合法值 "${goodAction}". ` +
        `错误: ${e.message}`
      )
    }
  }

  // 三个必需索引
  const indexes = getIndexList(db, TABLE_NAME)
  const expectedIndexes = [
    { name: 'idx_activity_occurred', cols: ['occurredAt'] },
    { name: 'idx_activity_resource', cols: ['resourceId', 'resourceType', 'occurredAt'] },
    { name: 'idx_activity_page', cols: ['pageId', 'occurredAt'] },
  ]

  for (const expected of expectedIndexes) {
    const found = indexes.find(ix => ix.name === expected.name)
    if (!found) {
      throw new Error(
        `约束校验失败: 表 "${TABLE_NAME}" 缺少必需索引 "${expected.name}"`
      )
    }
    const ixInfo = getIndexInfo(db, expected.name)
    ixInfo.sort((a, b) => a.seqno - b.seqno)
    const actualCols = ixInfo.map(c => c.name)
    if (actualCols.length !== expected.cols.length) {
      throw new Error(
        `约束校验失败: 索引 "${expected.name}" 列数不匹配 ` +
        `(期望 ${expected.cols.length}, 实际 ${actualCols.length})`
      )
    }
    for (let i = 0; i < expected.cols.length; i++) {
      if (actualCols[i] !== expected.cols[i]) {
        throw new Error(
          `约束校验失败: 索引 "${expected.name}" 列顺序错误 ` +
          `(位置 ${i}: 期望 ${expected.cols[i]}, 实际 ${actualCols[i]})`
        )
      }
    }
  }
}

/**
 * 清理 validate 期间可能残留的测试行
 */
function cleanupTestRows(db) {
  try {
    db.prepare(`DELETE FROM ${TABLE_NAME} WHERE id LIKE '_validate_check_test_%'`).run()
  } catch (_) { /* ignore */ }
}

// ============================================================
// 主入口
// ============================================================

module.exports = {
  version: 2,
  name: 'resource-activity',

  up(db) {
    // 检查同名但结构错误的表
    if (tableExists(db, TABLE_NAME)) {
      const cols = getTableColumns(db, TABLE_NAME)
      const required = ['id', 'resourceId', 'resourceType', 'pageId', 'action', 'occurredAt']
      const hasAll = required.every(c => cols.includes(c))
      if (!hasAll) {
        throw new Error(
          `表 "${TABLE_NAME}" 已存在但结构不正确 (现有列: ${cols.join(', ')})。` +
          `需要列: ${required.join(', ')}。无法安全迁移。`
        )
      }
      // 结构正确，跳过后面的 CREATE
    }

    db.exec(DDL)
    db.exec(INDEX_OCCURRED)
    db.exec(INDEX_RESOURCE)
    db.exec(INDEX_PAGE)
  },

  validate(db) {
    validateSchema(db)
  },
}
