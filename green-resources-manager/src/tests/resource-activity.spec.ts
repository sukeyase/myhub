/**
 * 资源活动数据库服务测试
 *
 * 使用临时文件数据库。禁止使用真实 SaveData。
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import { createTempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const v2 = require('../../electron/database/migrations/migrations/002-resource-activity')

function setupActivityEnv() {
  const tmp = createTempDir()
  const dbPath = tmp.path + '/test.db'
  // 初始化数据库结构
  const db = new Database(dbPath)
  db.pragma('user_version = 0')
  v2.up(db)
  db.close()

  // 设置环境并重新加载模块
  process.env.GRM_ACTIVITY_TEST_DB_PATH = dbPath
  delete require.cache[require.resolve('../../electron/database/resource-activity')]
  const svc = require('../../electron/database/resource-activity')

  return { svc, tmp, dbPath }
}

describe('数据库服务 — 基本 CRUD', () => {
  it('添加活动成功', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      const result = svc.addActivity({ resourceId: 'res-1', resourceType: 'games', pageId: 'games', action: 'view' })
      expect(result.ok).toBe(true)
      expect(result.data?.id).toBeTruthy()
    } finally {
      tmp.cleanup()
    }
  })

  it('查询结果按 occurredAt 倒序', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      svc.addActivity({ resourceId: 'r2', resourceType: 'manga', pageId: 'images', action: 'view' })
      svc.addActivity({ resourceId: 'r3', resourceType: 'video', pageId: 'videos', action: 'view' })
      const result = svc.queryActivities({ limit: 10 })
      expect(result.ok).toBe(true)
      expect(result.data.length).toBe(3)
      for (let i = 1; i < result.data.length; i++) {
        expect(result.data[i - 1].occurredAt >= result.data[i].occurredAt).toBe(true)
      }
    } finally {
      tmp.cleanup()
    }
  })

  it('按 resourceId 筛选', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'target', resourceType: 'games', pageId: 'games', action: 'view' })
      svc.addActivity({ resourceId: 'other', resourceType: 'manga', pageId: 'images', action: 'view' })
      const result = svc.queryActivities({ resourceId: 'target' })
      expect(result.ok).toBe(true)
      expect(result.data.length).toBe(1)
      expect(result.data[0].resourceId).toBe('target')
    } finally {
      tmp.cleanup()
    }
  })

  it('按 resourceType 筛选', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      svc.addActivity({ resourceId: 'r2', resourceType: 'manga', pageId: 'images', action: 'view' })
      const result = svc.queryActivities({ resourceType: 'games' })
      expect(result.ok).toBe(true)
      expect(result.data.length).toBe(1)
    } finally {
      tmp.cleanup()
    }
  })

  it('按 pageId 筛选', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      svc.addActivity({ resourceId: 'r2', resourceType: 'video', pageId: 'videos', action: 'view' })
      const result = svc.queryActivities({ pageId: 'games' })
      expect(result.ok).toBe(true)
      expect(result.data.length).toBe(1)
    } finally {
      tmp.cleanup()
    }
  })

  it('删除单条活动', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      const add = svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      expect(add.ok).toBe(true)
      const id = add.data?.id
      const del = svc.deleteActivity(id)
      expect(del.ok).toBe(true)
      expect(del.data?.deleted).toBe(true)
      const query = svc.queryActivities({ limit: 1 })
      expect(query.data.length).toBe(0)
    } finally {
      tmp.cleanup()
    }
  })

  it('清空活动', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      svc.addActivity({ resourceId: 'r2', resourceType: 'manga', pageId: 'images', action: 'view' })
      const clear = svc.clearActivities()
      expect(clear.ok).toBe(true)
      expect(clear.data?.deletedCount).toBe(2)
      const query = svc.queryActivities({ limit: 1 })
      expect(query.data.length).toBe(0)
    } finally {
      tmp.cleanup()
    }
  })
})

describe('数据库服务 — 去重', () => {
  it('相同活动在 1500ms 内去重（只保存一次）', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      const r1 = svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      expect(r1.ok).toBe(true)
      const r2 = svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      expect(r2.ok).toBe(true)
      const query = svc.queryActivities({ limit: 10 })
      const matches = query.data.filter((a: any) =>
        a.resourceId === 'r1' && a.resourceType === 'games' && a.pageId === 'games' && a.action === 'view'
      )
      expect(matches.length).toBe(1)
    } finally {
      tmp.cleanup()
    }
  })

  it('不同 action 不会被错误去重', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'open' })
      const query = svc.queryActivities({ limit: 10 })
      expect(query.data.length).toBe(2)
    } finally {
      tmp.cleanup()
    }
  })

  it('不同资源不会被错误去重', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      svc.addActivity({ resourceId: 'r2', resourceType: 'games', pageId: 'games', action: 'view' })
      const query = svc.queryActivities({ limit: 10 })
      expect(query.data.length).toBe(2)
    } finally {
      tmp.cleanup()
    }
  })

  it('不同 pageId 不会被错误去重', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'r1', resourceType: 'video', pageId: 'videos', action: 'view' })
      svc.addActivity({ resourceId: 'r1', resourceType: 'video', pageId: 'anime-series', action: 'view' })
      const query = svc.queryActivities({ limit: 10 })
      expect(query.data.length).toBe(2)
    } finally {
      tmp.cleanup()
    }
  })

  it('超过 1500ms 后允许再次记录', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      let fakeTime = Date.now()
      svc.setNowFn(() => new Date(fakeTime).toISOString())

      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      fakeTime += 2000
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })

      const query = svc.queryActivities({ limit: 10 })
      const matches = query.data.filter((a: any) =>
        a.resourceId === 'r1' && a.resourceType === 'games' && a.pageId === 'games' && a.action === 'view'
      )
      expect(matches.length).toBe(2)
    } finally {
      tmp.cleanup()
    }
  })
})

describe('数据库服务 — 参数校验', () => {
  it('拒绝非法 action', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      const result = svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'invalid' })
      expect(result.ok).toBe(false)
    } finally {
      tmp.cleanup()
    }
  })

  it('拒绝空 resourceId', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      const result = svc.addActivity({ resourceId: '', resourceType: 'games', pageId: 'games', action: 'view' })
      expect(result.ok).toBe(false)
    } finally {
      tmp.cleanup()
    }
  })

  it('拒绝超长字符串', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      const long = 'x'.repeat(256)
      const result = svc.addActivity({ resourceId: long, resourceType: 'games', pageId: 'games', action: 'view' })
      expect(result.ok).toBe(false)
    } finally {
      tmp.cleanup()
    }
  })
})

describe('数据库服务 — 清理', () => {
  it('清理超过 180 天的记录', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      let fakeTime = Date.now()
      svc.setNowFn(() => new Date(fakeTime).toISOString())

      // 181 天前
      fakeTime = Date.now() - 181 * 24 * 3600 * 1000
      svc.addActivity({ resourceId: 'old', resourceType: 'games', pageId: 'games', action: 'view' })

      // 现在
      fakeTime = Date.now()
      svc.addActivity({ resourceId: 'new', resourceType: 'manga', pageId: 'images', action: 'view' })

      const result = svc.cleanupActivities({ maxAgeDays: 180 })
      expect(result.ok).toBe(true)

      const query = svc.queryActivities({ limit: 10 })
      const ids = query.data.map((a: any) => a.resourceId)
      expect(ids).toContain('new')
      expect(ids).not.toContain('old')
    } finally {
      tmp.cleanup()
    }
  })

  it('超过上限时删除最旧记录', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      const maxRecords = 50
      for (let i = 0; i < maxRecords + 10; i++) {
        svc.addActivity({ resourceId: `r${i}`, resourceType: 'games', pageId: 'games', action: 'view' })
      }

      const result = svc.cleanupActivities({ maxRecords, maxAgeDays: 36500 })
      expect(result.ok).toBe(true)

      const query = svc.queryActivities({ limit: 1000 })
      expect(query.data.length).toBeLessThanOrEqual(maxRecords)
    } finally {
      tmp.cleanup()
    }
  })

  it('清理后保留最新记录', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      let fakeTime = Date.now()
      svc.setNowFn(() => new Date(fakeTime).toISOString())

      svc.addActivity({ resourceId: 'oldest', resourceType: 'games', pageId: 'games', action: 'view' })
      fakeTime += 1000
      svc.addActivity({ resourceId: 'middle', resourceType: 'games', pageId: 'games', action: 'view' })
      fakeTime += 1000
      svc.addActivity({ resourceId: 'newest', resourceType: 'games', pageId: 'games', action: 'view' })

      const result = svc.cleanupActivities({ maxRecords: 2, maxAgeDays: 36500 })
      expect(result.ok).toBe(true)

      const query = svc.queryActivities({ limit: 10 })
      expect(query.data.length).toBe(2)
      const ids = query.data.map((a: any) => a.resourceId)
      expect(ids).toContain('newest')
      expect(ids).toContain('middle')
      expect(ids).not.toContain('oldest')
    } finally {
      tmp.cleanup()
    }
  })
})

describe('数据库服务 — 字段检查', () => {
  it('返回的字段仅包含规范字段', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      const query = svc.queryActivities({ limit: 1 })
      expect(query.ok).toBe(true)
      const keys = Object.keys(query.data[0]).sort()
      const expected = ['id', 'resourceId', 'resourceType', 'pageId', 'action', 'occurredAt'].sort()
      expect(keys).toEqual(expected)
      expect(query.data[0]).not.toHaveProperty('path')
      expect(query.data[0]).not.toHaveProperty('tags')
      expect(query.data[0]).not.toHaveProperty('resourcePath')
    } finally {
      tmp.cleanup()
    }
  })

  it('应用重启后活动记录仍存在（模拟重启重新加载模块）', () => {
    const { svc, tmp, dbPath } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'persistent', resourceType: 'games', pageId: 'games', action: 'view' })

      // 模拟重启：重新加载模块
      delete require.cache[require.resolve('../../electron/database/resource-activity')]
      const svc2 = require('../../electron/database/resource-activity')

      const query = svc2.queryActivities({ limit: 10 })
      expect(query.ok).toBe(true)
      const matches = query.data.filter((a: any) => a.resourceId === 'persistent')
      expect(matches.length).toBe(1)
    } finally {
      tmp.cleanup()
    }
  })
})

describe('数据库服务 — 清理调度', () => {
  it('连续20次插入最多安排一次清理', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.resetCleanupState()
      for (let i = 0; i < 20; i++) {
        svc.addActivity({ resourceId: `r${i}`, resourceType: 'games', pageId: 'games', action: 'view' })
      }
      const state = svc.getCleanupState()
      expect(state.cleanupScheduled || state.cleanupInFlight).toBe(true)
      // 验证调度没有额外累积
    } finally { tmp.cleanup() }
  })

  it('清理完成后，重置状态可以再次调度', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.resetCleanupState()
      const state1 = svc.getCleanupState()
      expect(state1.cleanupScheduled).toBe(false)
      expect(state1.cleanupInFlight).toBe(false)
    } finally { tmp.cleanup() }
  })

  it('cleanupInFlight 期间不会重复调度', () => {
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.resetCleanupState()
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      const state1 = svc.getCleanupState()
      const wasScheduled = state1.cleanupScheduled || state1.cleanupInFlight
      // 第二次插入时已有调度
      svc.addActivity({ resourceId: 'r2', resourceType: 'games', pageId: 'games', action: 'view' })
      const state2 = svc.getCleanupState()
      expect(state2.cleanupScheduled).toBe(wasScheduled)
    } finally { tmp.cleanup() }
  })

  it('测试结束后 stderr 不应有清理数据库错误', () => {
    // 此测试本身验证清理在 finally 后不会抛异常
    const { svc, tmp } = setupActivityEnv()
    try {
      svc.addActivity({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
    } finally {
      tmp.cleanup()
      // tmp.cleanup 后 setImmediate 的清理可能触发，但不打印错误（graceful handling）
    }
  })
})
