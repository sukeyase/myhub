/**
 * Phase 14 — T-U1: 前端分类工具与主进程口径一致性
 *
 * - categoryRoute 前端镜像与主进程 validateCategoryId 用同一组夹具锁定一致
 * - categoryMemberRefFromItem：resourceId 严格 string 校验（v3 §4.3）
 * - RAW_TYPE_TO_CATEGORY_IDENTITY 与主进程 IDENTITY_ALIAS_MAP 真实交叉校验（防漂移）
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import {
  SYSTEM_CATEGORY_IDS_FE,
  isSystemCategoryId,
  isCustomCategoryIdShape,
  isKnownCategoryIdShape,
  buildCategoryLocation,
} from '../utils/categoryRoute'
import {
  categoryMemberRefFromItem,
  categoryMemberRefsFromItems,
  RAW_TYPE_TO_CATEGORY_IDENTITY,
  CATEGORY_IDENTITY_TO_RAW_TYPE,
  PAGE_TYPE_TO_RAW_TYPE,
} from '../utils/categoryMemberRef'

const require = createRequire(import.meta.url)
const { validateCategoryId, SYSTEM_CATEGORY_IDS } = require('../../electron/database/category-ids')
const { IDENTITY_ALIAS_MAP, canonicalResourceIdentity, identityToTableName } = require('../../electron/database/resource-identity')

describe('categoryRoute 前后端镜像一致 (T-U1)', () => {
  it('SYSTEM_CATEGORY_IDS_FE 与主进程 SYSTEM_CATEGORY_IDS 逐字一致', () => {
    expect([...SYSTEM_CATEGORY_IDS_FE]).toEqual([...SYSTEM_CATEGORY_IDS])
  })

  it('同一组夹具串：前端 isKnownCategoryIdShape === 主进程 validateCategoryId', () => {
    const fixtures = [
      'games', 'audio', 'anime-series', 'single-image', 'other',
      'custom-1234567890-deadbeef', 'custom-1234567890123456-00ff00ff',
      'test-game', 'games_page', 'x"y', 'custom-abc-deadbeef',
      'custom-1234567890-DEADBEEF', 'custom-1234567890-deadbee', '',
      'a'.repeat(65), 'custom-1234567890-deadbeef-extra', 'Games', 'GAMES',
      "x'; DROP TABLE games;--",
    ]
    for (const id of fixtures) {
      expect(isKnownCategoryIdShape(id), `fixture: ${JSON.stringify(id)}`).toBe(validateCategoryId(id))
    }
    // 非字符串输入两侧都拒绝
    for (const bad of [null, undefined, 42, {}, ['games']]) {
      expect(isKnownCategoryIdShape(bad)).toBe(false)
      expect(validateCategoryId(bad)).toBe(false)
    }
  })

  it('buildCategoryLocation：系统 → 稳定 pageId 路由；custom-* → category-detail；非法 → 分类中心', () => {
    expect(buildCategoryLocation('games')).toEqual({ name: 'games' })
    expect(buildCategoryLocation('custom-1234567890-deadbeef')).toEqual({
      name: 'category-detail', params: { categoryId: 'custom-1234567890-deadbeef' },
    })
    expect(buildCategoryLocation('test-game')).toEqual({ name: 'category-center' })
  })

  it('isSystemCategoryId / isCustomCategoryIdShape 分类正确', () => {
    expect(isSystemCategoryId('games')).toBe(true)
    expect(isSystemCategoryId('custom-1234567890-deadbeef')).toBe(false)
    expect(isCustomCategoryIdShape('custom-1234567890-deadbeef')).toBe(true)
    expect(isCustomCategoryIdShape('games')).toBe(false)
  })
})

describe('categoryMemberRefFromItem：resourceId 严格校验 (T-U1)', () => {
  it('数字 / 对象 / null / undefined id → null（绝不产出 "123" / "[object Object]" / "null" / "undefined"）', () => {
    expect(categoryMemberRefFromItem({ id: 123, resourceType: 'game' })).toBeNull()
    expect(categoryMemberRefFromItem({ id: { nested: true }, resourceType: 'game' })).toBeNull()
    expect(categoryMemberRefFromItem({ id: null, resourceType: 'game' })).toBeNull()
    expect(categoryMemberRefFromItem({ resourceType: 'game' })).toBeNull()
    expect(categoryMemberRefFromItem({ id: { value: 42 }, resourceType: 'game' })).toBeNull()
    expect(categoryMemberRefFromItem({ id: { value: null }, resourceType: 'game' })).toBeNull()
    expect(categoryMemberRefFromItem(null)).toBeNull()
    expect(categoryMemberRefFromItem('not-an-object')).toBeNull()
  })

  it('空串 / 纯空白 / 257 字符 → null；"  abc  " → trim 后 "abc"', () => {
    expect(categoryMemberRefFromItem({ id: '', resourceType: 'game' })).toBeNull()
    expect(categoryMemberRefFromItem({ id: '   ', resourceType: 'game' })).toBeNull()
    expect(categoryMemberRefFromItem({ id: 'x'.repeat(257), resourceType: 'game' })).toBeNull()
    expect(categoryMemberRefFromItem({ id: 'x'.repeat(256), resourceType: 'game' })).toEqual({
      resourceType: 'game', resourceId: 'x'.repeat(256),
    })
    expect(categoryMemberRefFromItem({ id: '  abc  ', resourceType: 'game' })).toEqual({
      resourceType: 'game', resourceId: 'abc',
    })
  })

  it('ResourceField（{value}）形式的 id/resourceType 正确解包', () => {
    expect(categoryMemberRefFromItem({ id: { value: 'g-1' }, resourceType: { value: 'audioFolder' } })).toEqual({
      resourceType: 'audioFolder', resourceId: 'g-1',
    })
  })

  it('模型原始类型直传（audioFolder / animation / single-image 不折叠）', () => {
    for (const raw of ['audioFolder', 'animation', 'single-image', 'movie', 'game']) {
      const ref = categoryMemberRefFromItem({ id: 'r-1', resourceType: raw })
      expect(ref).toEqual({ resourceType: raw, resourceId: 'r-1' })
      // 主进程可归一（白名单）
      expect(canonicalResourceIdentity(ref!.resourceType)).toBeTruthy()
    }
  })

  it('模型类型缺失 → 页面级兜底；双缺失 → null', () => {
    expect(categoryMemberRefFromItem({ id: 'r-1' }, 'Anime')).toEqual({
      resourceType: 'animation', resourceId: 'r-1',
    })
    expect(categoryMemberRefFromItem({ id: 'r-1', resourceType: '' }, 'Audio')).toEqual({
      resourceType: 'audio', resourceId: 'r-1',
    })
    expect(categoryMemberRefFromItem({ id: 'r-1' })).toBeNull()
    expect(categoryMemberRefFromItem({ id: 'r-1' }, 'UnknownPageType')).toBeNull()
  })

  it('批量构造：无效项剔除并计数', () => {
    const { refs, skippedCount } = categoryMemberRefsFromItems([
      { id: 'a', resourceType: 'game' },
      { id: 42, resourceType: 'game' },
      { id: 'b', resourceType: 'audioFolder' },
      { id: '', resourceType: 'game' },
    ])
    expect(refs).toEqual([
      { resourceType: 'game', resourceId: 'a' },
      { resourceType: 'audioFolder', resourceId: 'b' },
    ])
    expect(skippedCount).toBe(2)
  })
})

describe('身份映射与主进程真实交叉校验（防漂移） (T-U1)', () => {
  it('RAW_TYPE_TO_CATEGORY_IDENTITY 每一项与主进程 canonicalResourceIdentity 一致', () => {
    for (const [raw, identity] of Object.entries(RAW_TYPE_TO_CATEGORY_IDENTITY)) {
      expect(canonicalResourceIdentity(raw), `raw: ${raw}`).toBe(identity)
    }
  })

  it('主进程 IDENTITY_ALIAS_MAP 的每个别名都被前端镜像覆盖且值一致', () => {
    for (const [alias, identity] of Object.entries(IDENTITY_ALIAS_MAP)) {
      expect(RAW_TYPE_TO_CATEGORY_IDENTITY[alias], `alias: ${alias}`).toBe(identity)
    }
    expect(Object.keys(RAW_TYPE_TO_CATEGORY_IDENTITY).sort()).toEqual(Object.keys(IDENTITY_ALIAS_MAP).sort())
  })

  it('CATEGORY_IDENTITY_TO_RAW_TYPE：11 个身份全覆盖且往返一致、可映射到白名单表', () => {
    const identities = Object.keys(CATEGORY_IDENTITY_TO_RAW_TYPE)
    expect(identities.length).toBe(11)
    for (const [identity, raw] of Object.entries(CATEGORY_IDENTITY_TO_RAW_TYPE)) {
      expect(canonicalResourceIdentity(raw), `identity: ${identity}`).toBe(identity)
      expect(identityToTableName(identity)).toBeTruthy()
    }
  })

  it('PAGE_TYPE_TO_RAW_TYPE 兜底映射全部可归一', () => {
    for (const [pageType, raw] of Object.entries(PAGE_TYPE_TO_RAW_TYPE)) {
      expect(canonicalResourceIdentity(raw), `pageType: ${pageType}`).toBeTruthy()
    }
  })
})
