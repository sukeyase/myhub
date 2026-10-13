/**
 * 资源详情入口测试 — 调用生产函数 getResourceReferenceFromItem
 */
import { describe, it, expect } from 'vitest'
import { getResourceReferenceFromItem, createResourceReference } from '../utils/resourceReference'

describe('getResourceReferenceFromItem — 生产函数（GenericResourceView 实际调用）', () => {
  it('合法 item 返回 ResourceReference', () => {
    const item = { id: 'res-1', resourceType: 'game', name: 'Test' }
    const ref = getResourceReferenceFromItem(item, 'games')
    expect(ref).toBeTruthy()
    expect(ref!.resourceId).toBe('res-1')
    expect(ref!.resourceType).toBe('games')
    expect(ref!.pageId).toBe('games')
  })

  it('item 的 id 通过 .value 取值（ResourceField 兼容）', () => {
    const item = { id: { value: 'res-rf' }, resourceType: 'Game', name: 'RF' }
    const ref = getResourceReferenceFromItem(item, 'games')
    expect(ref!.resourceId).toBe('res-rf')
    expect(ref!.resourceType).toBe('games')
  })

  it('item 缺少 id → 返回 null（拒绝打开）', () => {
    const ref = getResourceReferenceFromItem({ name: 'NoId' }, 'games')
    expect(ref).toBeNull()
  })

  it('非法 resourceType → 返回 null（拒绝打开）', () => {
    const item = { id: 'r1', resourceType: 'nonexistent' }
    const ref = getResourceReferenceFromItem(item, 'games')
    expect(ref).toBeNull()
  })

  it('空 pageId → 返回 null', () => {
    const item = { id: 'r1', resourceType: 'game' }
    const ref = getResourceReferenceFromItem(item, '')
    expect(ref).toBeNull()
  })

  it('相同 ID 不同 pageId 产生不同引用', () => {
    const item = { id: 'same-id', resourceType: 'game' }
    const ref1 = getResourceReferenceFromItem(item, 'games')
    const ref2 = getResourceReferenceFromItem(item, 'custom-page')
    expect(ref1!.pageId).toBe('games')
    expect(ref2!.pageId).toBe('custom-page')
    expect(ref1!.pageId).not.toBe(ref2!.pageId)
  })

  it('相同 ID 不同 resourceType 产生不同引用', () => {
    const ref1 = getResourceReferenceFromItem({ id: 's1', resourceType: 'game' }, 'games')
    const ref2 = getResourceReferenceFromItem({ id: 's1', resourceType: 'video' }, 'videos')
    expect(ref1!.resourceType).toBe('games')
    expect(ref2!.resourceType).toBe('video')
    expect(ref1!.resourceType).not.toBe(ref2!.resourceType)
  })
})
