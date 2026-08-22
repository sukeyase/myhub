/**
 * 第 20 阶段 Round 4 — 书系文件夹 metadata 白名单测试（§15 #20）
 *
 * 覆盖：前后端白名单深度一致；新增 5 键（translator/publishDate/isbn/language/volume）；
 * 不含 seriesInfo；folderToFormData 与 formDataToMetadata 往返（真实共享工具）；
 * Repository 临时数据库往返（真实 createFolder/getFolderById/updateFolder）；
 * getter 调用 0 次；危险键/原型污染拒绝；不访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'
import { FOLDER_METADATA_WHITELIST, filterMetadata, deserializeFolder } from '../types/ResourceFolder'
import { folderFormToMetadata, folderDataToFormData } from '../utils/folderMetadataForm'

const require = createRequire(import.meta.url)
const repo = require('../../electron/database/resource-folder-repository')

const REAL_SAVE_DATA_ROOT = path.resolve(process.cwd(), 'SaveData')

function assertNotRealSaveData(p: string): void {
  const resolved = path.resolve(p)
  if (resolved === REAL_SAVE_DATA_ROOT || resolved.startsWith(REAL_SAVE_DATA_ROOT + path.sep)) {
    throw new Error(`PATH LEAK: ${p} is inside real SaveData`)
  }
}

const NEW_KEYS = ['translator', 'publishDate', 'isbn', 'language', 'volume']

/** 模拟 ResourceFolderEditDialog.initFolderFormData 的扁平初始数据 */
const INIT_DATA = {
  name: '',
  description: '',
  tags: [] as unknown[],
  volume: '',
  isbn: '',
  language: '',
  translator: '',
  publishDate: '',
  author: '',
  genre: '',
  series: '',
}

let tmp: TempDir
let dbPath: string

beforeEach(() => {
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'test.db')
  assertNotRealSaveData(tmp.path)
  assertNotRealSaveData(dbPath)
  const db = new Database(dbPath)
  db.close()
  repo.__setDbFactory(() => new Database(dbPath))
  repo.__resetStageHooks()
})

afterEach(() => {
  repo.__resetDbFactory()
  repo.__resetStageHooks()
  if (tmp) tmp.cleanup()
})

/** 前端 whitelist 快照 */
function frontKeys(): string[] {
  return [...FOLDER_METADATA_WHITELIST].sort()
}

/** 后端 whitelist 快照 */
function backKeys(): string[] {
  return [...repo.FOLDER_METADATA_WHITELIST].sort()
}

describe('前后端白名单深度一致', () => {
  it('frontend === backend（逐项相等）', () => {
    expect(frontKeys()).toEqual(backKeys())
  })

  it('包含新增 5 键（translator/publishDate/isbn/language/volume）', () => {
    for (const key of NEW_KEYS) {
      expect(FOLDER_METADATA_WHITELIST.has(key)).toBe(true)
      expect(repo.FOLDER_METADATA_WHITELIST.has(key)).toBe(true)
    }
  })

  it('不包含 seriesInfo', () => {
    expect(FOLDER_METADATA_WHITELIST.has('seriesInfo')).toBe(false)
    expect(repo.FOLDER_METADATA_WHITELIST.has('seriesInfo')).toBe(false)
  })
})

describe('folderToFormData 与 formDataToMetadata 往返（真实共享工具）', () => {
  const initData = INIT_DATA

  it('metadata 全字段往返一致', () => {
    const folderData = {
      name: '书系',
      description: '简介',
      tags: ['tag1'],
      metadata: {
        author: '作者A',
        translator: '译者B',
        publishDate: '2026-01-01',
        isbn: '978-7-0000-0000-0',
        language: '中文',
        volume: '第2卷',
        series: '丛书名',
      },
    }
    const form = folderDataToFormData(folderData, initData, FOLDER_METADATA_WHITELIST)
    expect(form.name).toBe('书系')
    expect(form.description).toBe('简介')
    expect(form.volume).toBe('第2卷')
    expect(form.isbn).toBe('978-7-0000-0000-0')
    const meta = folderFormToMetadata(form, FOLDER_METADATA_WHITELIST)
    // 往返：metadata 字段完整保留，且不含顶层字段
    expect(meta).toEqual(folderData.metadata)
    expect('name' in meta).toBe(false)
    expect('description' in meta).toBe(false)
    expect('tags' in meta).toBe(false)
  })

  it('文件夹顶层字段不被 metadata 覆盖', () => {
    const folderData = {
      name: '顶层名',
      description: '顶层描述',
      tags: ['顶层标签'],
      metadata: { name: '恶意名', description: '恶意描述', tags: ['恶意标签'], author: '作者' },
    }
    const form = folderDataToFormData(folderData, initData, FOLDER_METADATA_WHITELIST)
    expect(form.name).toBe('顶层名')
    expect(form.description).toBe('顶层描述')
    expect(form.tags).toEqual(['顶层标签'])
    expect(form.author).toBe('作者')
    const meta = folderFormToMetadata(form, FOLDER_METADATA_WHITELIST)
    expect('name' in meta).toBe(false)
    expect(meta.author).toBe('作者')
  })

  it('空字符串/null/undefined 不写入 metadata', () => {
    const form = {
      name: '书',
      volume: '',
      isbn: null,
      translator: undefined,
      author: '有效作者',
    }
    const meta = folderFormToMetadata(form, FOLDER_METADATA_WHITELIST)
    expect(meta).toEqual({ author: '有效作者' })
  })

  it('白名单外的表单键被丢弃', () => {
    const form = { name: '书', volume: '1', evilKey: 'x', seriesInfo: { a: 1 } }
    const meta = folderFormToMetadata(form, FOLDER_METADATA_WHITELIST)
    expect(meta).toEqual({ volume: '1' })
  })
})

describe('getter 调用 0 次与危险输入拒绝', () => {
  it('getter 属性不被调用且不写入', () => {
    let getterCalls = 0
    const hostile: Record<string, unknown> = { volume: '1' }
    Object.defineProperty(hostile, 'secret', {
      enumerable: true,
      get() { getterCalls += 1; return '泄漏' },
    })
    const meta = folderFormToMetadata(hostile, FOLDER_METADATA_WHITELIST)
    expect(getterCalls).toBe(0)
    expect('secret' in meta).toBe(false)
    expect(meta.volume).toBe('1')
  })

  it('Object.create 定义 getter 亦不调用（数据属性访问器）', () => {
    let getterCalls = 0
    const hostile: Record<string, unknown> = { volume: '2' }
    Object.defineProperty(hostile, 'isbn', {
      enumerable: true,
      get() { getterCalls += 1; return 'x' },
    })
    const meta = folderFormToMetadata(hostile, FOLDER_METADATA_WHITELIST)
    expect(getterCalls).toBe(0)
    expect(meta).toEqual({ volume: '2' })
  })

  it('危险键 / symbol / 原型污染被拒绝', () => {
    const symbolKey = Symbol('s')
    const polluted: Record<string | symbol, unknown> = {
      volume: '3',
      ['__proto__']: { polluted: true },
      ['constructor']: { prototype: { polluted: true } },
      [symbolKey]: 'symbol-value',
    }
    const meta = folderFormToMetadata(polluted as Record<string, unknown>, FOLDER_METADATA_WHITELIST)
    expect(meta).toEqual({ volume: '3' })
    expect(meta.volume).toBe('3')
  })

  it('非普通原型对象被拒绝（原型污染输入）', () => {
    const evilProto = { polluted: true }
    const obj = Object.create(evilProto)
    obj.volume = '4'
    const meta = folderFormToMetadata(obj, FOLDER_METADATA_WHITELIST)
    expect(meta).toEqual({})
  })

  it('folderDataToFormData 对危险 metadata 同样拒绝', () => {
    let getterCalls = 0
    const folderData: Record<string, unknown> = { name: '书', metadata: { volume: '5' } }
    Object.defineProperty(folderData.metadata as Record<string, unknown>, 'isbn', {
      enumerable: true,
      get() { getterCalls += 1; return 'x' },
    })
    const form = folderDataToFormData(folderData, INIT_DATA, FOLDER_METADATA_WHITELIST)
    expect(getterCalls).toBe(0)
    expect(form.volume).toBe('5')
    // getter 值未被复制（isbn 保持 initData 空默认，而非 getter 的 'x'）
    expect(form.isbn).toBe('')
    expect(form.isbn).not.toBe('x')
  })
})

describe('Repository 临时数据库往返（真实 SQLite）', () => {
  it('createFolder → getFolderById：新增 5 键完整保留', async () => {
    const r = await repo.createFolder({
      pageId: 'novels',
      resourceType: 'novel',
      name: '测试书系',
      metadata: {
        translator: '译者甲',
        publishDate: '2026-02-02',
        isbn: '978-0-00-000000-0',
        language: 'zh-CN',
        volume: '第3卷',
        series: '丛书乙',
      },
    })
    expect(r.ok).toBe(true)
    const got = await repo.getFolderById(r.data.id)
    expect(got.ok).toBe(true)
    const meta = got.data.metadata || {}
    expect(meta.translator).toBe('译者甲')
    expect(meta.publishDate).toBe('2026-02-02')
    expect(meta.isbn).toBe('978-0-00-000000-0')
    expect(meta.language).toBe('zh-CN')
    expect(meta.volume).toBe('第3卷')
    expect(meta.series).toBe('丛书乙')
    // 顶层字段未被 metadata 覆盖
    expect(got.data.name).toBe('测试书系')
  })

  it('非白名单 metadata 键不落库', async () => {
    const r = await repo.createFolder({
      pageId: 'novels',
      resourceType: 'novel',
      name: '书系',
      metadata: { volume: '1', seriesInfo: { a: 1 }, evil: 'x' },
    })
    expect(r.ok).toBe(true)
    const got = await repo.getFolderById(r.data.id)
    const meta = got.data.metadata || {}
    expect(meta.volume).toBe('1')
    expect('seriesInfo' in meta).toBe(false)
    expect('evil' in meta).toBe(false)
  })

  it('updateFolder 后往返一致（deserializeFolder 兼容新增键）', async () => {
    const r = await repo.createFolder({
      pageId: 'novels',
      resourceType: 'novel',
      name: '书系A',
    })
    expect(r.ok).toBe(true)
    const up = await repo.updateFolder(r.data.id, {
      metadata: { translator: '新译者', publishDate: '2026-03-03', isbn: '978-1-11', language: 'en', volume: '十' },
    })
    expect(up.ok).toBe(true)
    const got = await repo.getFolderById(r.data.id)
    expect(got.data.metadata.translator).toBe('新译者')
    expect(got.data.metadata.volume).toBe('十')
    // 前端 deserializeFolder 不丢新增键
    const deserialized = deserializeFolder(got.data)
    expect(deserialized.metadata.translator).toBe('新译者')
    expect(deserialized.metadata.volume).toBe('十')
  })

  it('前端 filterMetadata 与后端 filterMetadata 行为一致（新增键通过）', () => {
    const raw = { translator: 't', publishDate: 'd', isbn: 'i', language: 'l', volume: 'v', seriesInfo: { x: 1 } }
    expect(filterMetadata(raw)).toEqual({ translator: 't', publishDate: 'd', isbn: 'i', language: 'l', volume: 'v' })
    expect(repo.filterMetadata(raw)).toEqual({ translator: 't', publishDate: 'd', isbn: 'i', language: 'l', volume: 'v' })
  })
})
