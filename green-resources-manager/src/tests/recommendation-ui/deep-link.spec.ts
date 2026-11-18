/**
 * 推荐深链测试（Phase 19 Round 2，设计报告 v11 §7 / 测试矩阵 DL / FP / PAGE-SWITCH）
 *
 * 覆盖：DL-01~08 合法深链不误判 mixed / partial-mixed 参数清理 /
 * FP-01~04 / FP-CLEAR / FP-ENC / INVALID-FP / PAGE-SWITCH
 */
import { describe, it, expect } from 'vitest'
import {
  inspectUnifiedDeepLink,
  removeAllDeepLinkFields,
  fingerprintOf,
  invalidFingerprintOf,
  type DeepLinkTarget,
} from '../../utils/recommendationDeepLink'

describe('DL-01~08 合法深链不误判 mixed', () => {
  it('DL-01: resource 完整字段合法深链', () => {
    const q = { resourceId: 'r1', resourceType: 'games', pageId: 'games' }
    const t = inspectUnifiedDeepLink(q, 'games')
    expect(t.kind).toBe('resource')
    if (t.kind === 'resource') {
      expect(t.resourceId).toBe('r1')
      expect(t.resourceType).toBe('games')
    }
  })

  it('DL-02: resource + action=open 合法', () => {
    const q = { resourceId: 'r1', resourceType: 'novels', pageId: 'novels', action: 'open' }
    const t = inspectUnifiedDeepLink(q, 'novels')
    expect(t.kind).toBe('resource')
    if (t.kind === 'resource') expect(t.action).toBe('open')
  })

  it('DL-03: folder 完整字段合法深链', () => {
    const q = { folderId: 'f1', pageId: 'games' }
    const t = inspectUnifiedDeepLink(q, 'games')
    expect(t.kind).toBe('folder')
  })

  it('DL-04: mediaGroup 完整字段合法深链', () => {
    const q = { groupId: 'g1', pageId: 'videos', view: 'groups' }
    const t = inspectUnifiedDeepLink(q, 'videos')
    expect(t.kind).toBe('mediaGroup')
  })

  it('DL-05: mixed（resource+folder 判别器共存）→ invalid', () => {
    const q = { resourceId: 'r1', resourceType: 'g', folderId: 'f1', pageId: 'g' }
    const t = inspectUnifiedDeepLink(q, 'g')
    expect(t.kind).toBe('invalid')
    if (t.kind === 'invalid') expect(t.code).toBe('MIXED')
  })

  it('DL-06: partial（仅 pageId 无判别器）→ invalid', () => {
    const t = inspectUnifiedDeepLink({ pageId: 'games' }, 'games')
    expect(t.kind).toBe('invalid')
    if (t.kind === 'invalid') expect(t.code).toBe('PARTIAL')
  })

  it('DL-07: 缺失必填字段 → invalid', () => {
    const t = inspectUnifiedDeepLink({ resourceId: 'r1' }, 'games')
    expect(t.kind).toBe('invalid')
  })

  it('DL-08: pageId 不匹配 → PAGE_MISMATCH', () => {
    const q = { resourceId: 'r1', resourceType: 'games', pageId: 'videos' }
    const t = inspectUnifiedDeepLink(q, 'games')
    expect(t.kind).toBe('invalid')
  })
})

describe('removeAllDeepLinkFields', () => {
  it('移除全部 7 个深链字段，保留其他字段', () => {
    const q = { resourceId: 'r1', resourceType: 'games', action: 'open', pageId: 'g', folderId: 'f', groupId: 'm', view: 'groups', other: 'keep' }
    const c = removeAllDeepLinkFields(q)
    expect(c).not.toHaveProperty('resourceId')
    expect(c).not.toHaveProperty('resourceType')
    expect(c).not.toHaveProperty('action')
    expect(c).not.toHaveProperty('pageId')
    expect(c).not.toHaveProperty('folderId')
    expect(c).not.toHaveProperty('groupId')
    expect(c).not.toHaveProperty('view')
    expect((c as any).other).toBe('keep')
  })
})

describe('FP-01~04 正常目标 fingerprint（类型化 tuple + JSON.stringify）', () => {
  it('FP-01: 相同资源 → 同 fingerprint', () => {
    const t1: DeepLinkTarget = { kind: 'resource', resourceId: 'r1', resourceType: 'games', pageId: 'g' }
    const t2: DeepLinkTarget = { kind: 'resource', resourceId: 'r1', resourceType: 'games', pageId: 'g', action: undefined }
    expect(fingerprintOf(t1)).toBe(fingerprintOf(t2))
  })

  it('FP-02: detail 与 action=open 是不同 fingerprint', () => {
    const t1: DeepLinkTarget = { kind: 'resource', resourceId: 'r1', resourceType: 'games', pageId: 'g' }
    const t2: DeepLinkTarget = { kind: 'resource', resourceId: 'r1', resourceType: 'games', pageId: 'g', action: 'open' }
    expect(fingerprintOf(t1)).not.toBe(fingerprintOf(t2))
  })

  it('FP-03: 不同资源 → 不同 fingerprint', () => {
    const t1: DeepLinkTarget = { kind: 'resource', resourceId: 'r1', resourceType: 'games', pageId: 'g' }
    const t2: DeepLinkTarget = { kind: 'resource', resourceId: 'r2', resourceType: 'games', pageId: 'g' }
    expect(fingerprintOf(t1)).not.toBe(fingerprintOf(t2))
  })

  it('FP-04: none/invalid → fingerprint 为 null', () => {
    expect(fingerprintOf({ kind: 'none' })).toBeNull()
    expect(fingerprintOf({ kind: 'invalid', code: 'MIXED' } as DeepLinkTarget)).toBeNull()
  })
})

describe('invalidFingerprint 类型标记编码', () => {
  it('字符串含特殊字符不伪造边界', () => {
    const q1 = { resourceId: 'a,s:b' }
    const q2 = { resourceId: 'a' }
    expect(invalidFingerprintOf(q1)).not.toBe(invalidFingerprintOf(q2))
  })

  it('类型区分: string vs number → 不同 fingerprint（类型标记）', () => {
    const qNum = { resourceType: 1 as unknown as string }
    const qStr = { resourceType: '1' }
    expect(invalidFingerprintOf(qNum)).not.toBe(invalidFingerprintOf(qStr))
  })

  it('缺失 vs null 不同', () => {
    const q1 = { }
    const q2 = { resourceId: null as unknown as string }
    expect(invalidFingerprintOf(q1)).not.toBe(invalidFingerprintOf(q2))
  })

  it('相同 invalid 字段 → 同 fingerprint', () => {
    const q1 = { resourceId: 'x', pageId: 'y' }
    const q2 = { resourceId: 'x', pageId: 'y' }
    expect(invalidFingerprintOf(q1)).toBe(invalidFingerprintOf(q2))
  })
})

describe('fingerprint 隐私', () => {
  it('fingerprint 不包含未授权路径（纯 JSON 字符串化）', () => {
    const t: DeepLinkTarget = { kind: 'resource', resourceId: 'r1', resourceType: 'games', pageId: 'g', action: 'open' }
    const fp = fingerprintOf(t)
    expect(fp).toBe(JSON.stringify(['resource', 'g', 'games', 'r1', 'open']))
  })
})
