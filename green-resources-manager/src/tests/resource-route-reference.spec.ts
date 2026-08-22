/**
 * 路由资源引用测试 — 调用生产模块 inspectResourceReferenceQuery / removeReferenceFields
 */
import { describe, it, expect } from 'vitest'
import { inspectResourceReferenceQuery, removeReferenceFields } from '../utils/resourceRouteReference'
import { createResourceReference } from '../utils/resourceReference'

describe('inspectResourceReferenceQuery — 参数不存在', () => {
  it('完全没有三个定位参数 → hasAny=false', () => {
    const result = inspectResourceReferenceQuery({ keyword: 'test', sort: 'name' }, 'games')
    expect(result.hasAny).toBe(false)
    expect(result.isValid).toBe(false)
    expect(result.code).toBe('none')
  })

  it('空对象 → hasAny=false', () => {
    const result = inspectResourceReferenceQuery({}, 'games')
    expect(result.hasAny).toBe(false)
  })
})

describe('inspectResourceReferenceQuery — 参数存在但非法', () => {
  it('只出现 resourceId → partial', () => {
    const result = inspectResourceReferenceQuery({ resourceId: 'r1' }, 'games')
    expect(result.hasAny).toBe(true)
    expect(result.isValid).toBe(false)
    expect(result.code).toBe('partial')
  })

  it('只出现 resourceType → partial', () => {
    const result = inspectResourceReferenceQuery({ resourceType: 'games' }, 'games')
    expect(result.hasAny).toBe(true)
    expect(result.isValid).toBe(false)
    expect(result.code).toBe('partial')
  })

  it('空字符串 → empty', () => {
    const result = inspectResourceReferenceQuery(
      { resourceId: '', resourceType: 'games', pageId: 'games' }, 'games')
    expect(result.hasAny).toBe(true)
    expect(result.isValid).toBe(false)
    expect(result.code).toBe('empty')
  })

  it('空白字符串 → empty', () => {
    const result = inspectResourceReferenceQuery(
      { resourceId: 'r1', resourceType: '   ', pageId: 'games' }, 'games')
    expect(result.hasAny).toBe(true)
    expect(result.isValid).toBe(false)
    expect(result.code).toBe('empty')
  })

  it('数组参数 → invalid_type', () => {
    const result = inspectResourceReferenceQuery(
      { resourceId: ['r1'], resourceType: 'games', pageId: 'games' }, 'games')
    expect(result.hasAny).toBe(true)
    expect(result.isValid).toBe(false)
    expect(result.code).toBe('invalid_type')
  })

  it('非法 resourceType → invalid_type', () => {
    const result = inspectResourceReferenceQuery(
      { resourceId: 'r1', resourceType: 'nonexistent', pageId: 'games' }, 'games')
    expect(result.hasAny).toBe(true)
    expect(result.isValid).toBe(false)
    expect(result.code).toBe('invalid_type')
  })

  it('pageId 不一致 → page_mismatch', () => {
    const result = inspectResourceReferenceQuery(
      { resourceId: 'r1', resourceType: 'game', pageId: 'other-page' }, 'games')
    expect(result.hasAny).toBe(true)
    expect(result.isValid).toBe(false)
    expect(result.code).toBe('page_mismatch')
  })
})

describe('inspectResourceReferenceQuery — 合法参数', () => {
  it('完全合法三参数 → isValid=true', () => {
    const result = inspectResourceReferenceQuery(
      { resourceId: 'res-1', resourceType: 'Game', pageId: 'games' }, 'games')
    expect(result.hasAny).toBe(true)
    expect(result.isValid).toBe(true)
    expect(result.reference).toBeTruthy()
    expect(result.reference!.resourceId).toBe('res-1')
    expect(result.reference!.resourceType).toBe('games')
    expect(result.reference!.pageId).toBe('games')
  })
})

describe('removeReferenceFields — 保留无关参数', () => {
  it('删除三个定位参数', () => {
    const result = removeReferenceFields({ resourceId: 'r1', resourceType: 'games', pageId: 'games', keyword: 'test' })
    expect(result).toEqual({ keyword: 'test' })
    expect(result).not.toHaveProperty('resourceId')
    expect(result).not.toHaveProperty('resourceType')
    expect(result).not.toHaveProperty('pageId')
  })

  it('没有定位参数时原样返回', () => {
    const result = removeReferenceFields({ keyword: 'test', sort: 'name' })
    expect(result).toEqual({ keyword: 'test', sort: 'name' })
  })

  it('不修改原对象', () => {
    const original = { resourceId: 'r1', filter: 'recent' }
    const result = removeReferenceFields(original)
    expect(original).toHaveProperty('resourceId')
    expect(result).not.toHaveProperty('resourceId')
  })
})
