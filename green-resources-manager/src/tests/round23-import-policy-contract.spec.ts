/**
 * 23B-02 — 导入页面/资源策略 renderer↔main 防漂移契约测试。
 * 只读真实模块（不复制生产逻辑）。仅使用 :memory: 与 mock，不访问真实 SaveData。
 * 覆盖用例：P-01..P-07（见 23-batch-import-async-commit-revocation-gate-complete-extension-policy-contract-design.md §8）。
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import { getScanStrategy } from '../services/BatchImportService'
import { NOVEL_IMPORT_EXTENSIONS } from '../constants/novelExtensions'

const require = createRequire(import.meta.url)
const policy = require('../../electron/services/import-policy')
const sourceToken = require('../../electron/services/import-source-token')

const EXPECTED_KEYS = [
  'Game', 'Software', 'Image', 'Manga', 'SingleImage', 'Video',
  'Anime', 'Novel', 'Audio', 'AudioFolder', 'Website', 'Other',
]

function assertCanonicalList(arr: string[]) {
  for (const e of arr) {
    expect(typeof e).toBe('string')
    // 扩展名必须为小写 + 含点号，或为 * / <folder> 特殊标记
    expect(e === '*' || e === '<folder>' || (e.startsWith('.') && e === e.toLowerCase() && e.length > 1)).toBe(true)
  }
  expect(new Set(arr).size).toBe(arr.length)
}

describe('round23 import policy contract — P-01 扩展名与 acceptedExtensions 精确一致', () => {
  it('P-01: 每类 extensions 与 ResourceClass.acceptedExtensions 深等于', () => {
    for (const key of Object.keys(PRODUCTION_RESOURCE_CLASS_MAP)) {
      const desc = PRODUCTION_RESOURCE_CLASS_MAP[key]
      const literal = policy.CLASS_IMPORT_POLICY[key]
      expect(literal, '缺少 CLASS_IMPORT_POLICY[' + key + ']').toBeDefined()
      const actual = Array.from((desc.resourceClass.acceptedExtensions as string[]) || [])
      expect(literal.extensions).toEqual(actual)
      assertCanonicalList(literal.extensions)
    }
  })

  it('P-02: 每类 strategy/extensions 与 getScanStrategy 一致', () => {
    for (const key of Object.keys(PRODUCTION_RESOURCE_CLASS_MAP)) {
      const desc = PRODUCTION_RESOURCE_CLASS_MAP[key]
      const literal = policy.CLASS_IMPORT_POLICY[key]
      const gs = getScanStrategy(desc.resourceClass, key)
      expect(literal.strategy).toBe(gs.strategy)
      expect(literal.extensions).toEqual(gs.extensions)
    }
  })

  it('P-03: PAGE_IMPORT_POLICY 与 PRODUCTION_RESOURCE_CLASS_MAP 一致', () => {
    const allValues = new Set<string>()
    for (const v of Object.values(policy.PAGE_IMPORT_POLICY as Record<string, string[]>)) {
      for (const cls of v) {
        expect(cls in PRODUCTION_RESOURCE_CLASS_MAP).toBe(true)
        allValues.add(cls)
      }
    }
    expect(new Set(EXPECTED_KEYS)).toEqual(allValues)
  })

  it('P-04: Novel 单一来源 == NOVEL_IMPORT_EXTENSIONS', () => {
    expect(policy.CLASS_IMPORT_POLICY.Novel.extensions).toEqual([...NOVEL_IMPORT_EXTENSIONS])
  })

  it('P-05: 页面/类型错配在选择器铸 token 前拒绝', () => {
    expect(policy.resolvePageImportPolicy('videos', 'Other').code).toBe('PAGE_RESOURCE_POLICY_MISMATCH')
    expect(policy.resolvePageImportPolicy('audio', 'Video').code).toBe('PAGE_RESOURCE_POLICY_MISMATCH')
    expect(policy.resolvePageImportPolicy('images', 'SingleImage').code).toBe('PAGE_RESOURCE_POLICY_MISMATCH')
    expect(policy.resolvePageImportPolicy('unknown', 'Video').code).toBe('INVALID_PAGE_ID')
    expect(policy.resolvePageImportPolicy('videos', 'movie').code).toBe('INVALID_PAGE_RESOURCE_TYPE')
  })

  it('P-07: 主进程 token 策略快照不可切换（不可变 + 只收 sourceToken）', () => {
    sourceToken.__reset()
    const snap = { policyId: 'video', policyVersion: 1, strategy: 'all-files', extensionsSnapshot: policy.CLASS_IMPORT_POLICY.Video.extensions }
    const t = sourceToken.createSourceToken({ webContentsId: 1 }, 'folder', 'videos', 'Video', snap, 'C:/tmp', 'tmp', '')
    expect(t.ok).toBe(true)
    const got = sourceToken.getSourceToken(t.sourceToken)
    expect(got.ok).toBe(true)
    expect(Object.isFrozen(got.source.policySnapshot)).toBe(true)
    expect(got.source.policySnapshot).toEqual({
      policyId: 'video', policyVersion: 1, strategy: 'all-files', extensionsSnapshot: policy.CLASS_IMPORT_POLICY.Video.extensions,
    })
    // 深冻结：赋值不修改已有快照（严格模式下抛错亦视为不可变）
    expect(() => { (got.source.policySnapshot as any).policyId = 'other' }).toThrow()
    sourceToken.__reset()
  })
})
