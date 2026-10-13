/**
 * T2: 收藏 IPC handlers 契约测试（Phase 12）
 *
 * - 真实 registerFavoritesIpcHandlers + 真实 validateSenderFrame（Electron 29 senderFrame 形状）
 * - 真实 repository + 临时库
 * - 双 preload 契约（Module._load 拦截 electron，preload-contract.spec 模式）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import { createSchemaDbFile, insertResourceRow, insertPageIndex, makeResourceJson } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const repo = require('../../electron/database/favorites-repository')
const { registerFavoritesIpcHandlers } = require('../../electron/ipc/favorites-handlers')
const { validateSenderFrame, configureSenderValidation } = require('../../electron/utils/validate-sender-frame')

function createFakeIpcMain() {
  const handlers = new Map<string, (...args: any[]) => any>()
  return {
    handle: (channel: string, fn: (...args: any[]) => any) => handlers.set(channel, fn),
    invoke: (channel: string, event: any, ...args: any[]) => handlers.get(channel)!(event, ...args),
    handlers,
  }
}

import { trustedEvent } from './helpers/trusted-sender'

/** 授权事件：登记的可信 sender + 顶层帧（统一 IPC 门禁 Round 5B-Fix 3） */
const devFrame = () => trustedEvent({ url: 'http://localhost:5173/' })
const childFrame = () => trustedEvent({ parent: {}, url: 'http://localhost:5173/' })

let fixture: ReturnType<typeof createSchemaDbFile>
let ipc: ReturnType<typeof createFakeIpcMain>
let sentMessages: Array<{ channel: string; payload: any; destroyed: boolean }>
let fakeWindows: any[]

beforeEach(() => {
  fixture = createSchemaDbFile()
  repo.__setDbFactory(() => new Database(fixture.dbPath))
  configureSenderValidation({ isDev: true, indexPath: null })
  ipc = createFakeIpcMain()
  sentMessages = []
  fakeWindows = [
    {
      isDestroyed: () => false,
      webContents: { send: (channel: string, payload: any) => sentMessages.push({ channel, payload, destroyed: false }) },
    },
    {
      isDestroyed: () => true,
      webContents: { send: (channel: string, payload: any) => sentMessages.push({ channel, payload, destroyed: true }) },
    },
  ]
  registerFavoritesIpcHandlers(ipc as any, {
    validateSender: validateSenderFrame,
    getAllWindows: () => fakeWindows,
  })
})

afterEach(() => {
  repo.__resetDbFactory()
  fixture.cleanup()
})

describe('T2: favorites IPC', () => {
  it('两通道均已注册', () => {
    expect(ipc.handlers.has('favorites-list-resources')).toBe(true)
    expect(ipc.handlers.has('favorite-set')).toBe(true)
  })

  it('非顶层帧 → 两通道均 UNAUTHORIZED', () => {
    const r1 = ipc.invoke('favorites-list-resources', childFrame(), { pageIds: ['games'] })
    expect(r1).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    const r2 = ipc.invoke('favorite-set', childFrame(), { resourceType: 'game', resourceId: 'x', isFavorite: true })
    expect(r2).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
  })

  it('坏 URL / 非白名单端口 / 缺 senderFrame → UNAUTHORIZED；合法 dev 帧放行', () => {
    expect(ipc.invoke('favorite-set', { senderFrame: { parent: null, url: 'not a url' } },
      { resourceType: 'game', resourceId: 'x', isFavorite: true }).code).toBe('UNAUTHORIZED')
    expect(ipc.invoke('favorite-set', { senderFrame: { parent: null, url: 'http://localhost:9999/' } },
      { resourceType: 'game', resourceId: 'x', isFavorite: true }).code).toBe('UNAUTHORIZED')
    expect(ipc.invoke('favorite-set', {},
      { resourceType: 'game', resourceId: 'x', isFavorite: true }).code).toBe('UNAUTHORIZED')
    const ok = ipc.invoke('favorites-list-resources', devFrame(), { pageIds: ['games'] })
    expect(ok.ok).toBe(true)
  })

  it('favorite-set 入参矩阵 → INVALID_INPUT', () => {
    for (const input of [
      null,
      'str',
      {},
      { resourceType: 'game', resourceId: 'x', isFavorite: 'true' },
      { resourceType: 'game', resourceId: '', isFavorite: true },
      { resourceType: 'game', resourceId: 123, isFavorite: true },
      { resourceType: '', resourceId: 'x', isFavorite: true },
    ]) {
      expect(ipc.invoke('favorite-set', devFrame(), input).code, JSON.stringify(input)).toBe('INVALID_INPUT')
    }
  })

  it('resourceType 注入/系统表样本 → INVALID_RESOURCE_TYPE，SQL 未执行', () => {
    for (const t of ['games; DROP TABLE games', 'settings', 'user', 'resource_folders', 'anime-series']) {
      const r = ipc.invoke('favorite-set', devFrame(), { resourceType: t, resourceId: 'x', isFavorite: true })
      expect(r.code, t).toBe('INVALID_RESOURCE_TYPE')
    }
    const db = new Database(fixture.dbPath)
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='games'").get()).toBeTruthy()
    db.close()
  })

  it('恶意 pageId 经 favorites-list → 计入 skippedPageIds，不进入 SQL', () => {
    const r = ipc.invoke('favorites-list-resources', devFrame(), { pageIds: ['games', "x'; DROP TABLE games--"] })
    expect(r.ok).toBe(true)
    expect(r.data.skippedPageIds).toEqual(["x'; DROP TABLE games--"])
  })

  it('故障注入 db → DATABASE_ERROR 且 message 无泄漏', () => {
    repo.__setDbFactory(() => ({
      prepare: () => { throw new Error('Simulated C++ crash: disk I/O at 0xDEAD, ENOENT C:\\Users\\real\\SaveData') },
      exec: () => { throw new Error('Simulated') },
      transaction: () => { throw new Error('Simulated') },
      close: () => {},
      open: true,
    }))
    const r = ipc.invoke('favorites-list-resources', devFrame(), { pageIds: ['games'] })
    expect(r).toMatchObject({ ok: false, code: 'DATABASE_ERROR' })
    expect(r.message).not.toMatch(/Simulated|C\+\+|0xDEAD|ENOENT|C:\\|SaveData/)
  })

  it('favorite-set 资源不存在 → RESOURCE_NOT_FOUND，无广播', () => {
    const r = ipc.invoke('favorite-set', devFrame(), { resourceType: 'game', resourceId: 'ghost', isFavorite: true })
    expect(r.code).toBe('RESOURCE_NOT_FOUND')
    expect(sentMessages.length).toBe(0)
  })

  it('favorite-set 成功 → 封套 + 只向未销毁窗口广播完整身份', () => {
    const db = new Database(fixture.dbPath)
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1'))
    db.close()
    const r = ipc.invoke('favorite-set', devFrame(), { resourceType: 'game', resourceId: 'g1', isFavorite: true })
    expect(r).toMatchObject({ ok: true, data: { resourceType: 'games', resourceId: 'g1', isFavorite: true } })
    expect(sentMessages.length).toBe(1) // isDestroyed 的窗口被跳过
    expect(sentMessages[0].channel).toBe('resource-favorite-changed')
    expect(sentMessages[0].payload).toEqual({ resourceType: 'games', resourceId: 'g1', isFavorite: true })
  })

  it('广播/响应身份来自库内真实值（请求别名 movie/video 归一）', () => {
    const db = new Database(fixture.dbPath)
    insertResourceRow(db, 'video', 'v1', makeResourceJson('movie', 'v1'))
    db.close()
    const r = ipc.invoke('favorite-set', devFrame(), { resourceType: 'video', resourceId: 'v1', isFavorite: true })
    expect(r.ok).toBe(true)
    expect(r.data.resourceType).toBe('video') // 库内 'movie' 的规范身份
    expect(sentMessages[0].payload.resourceType).toBe('video')
  })

  it('容器请求 audioFolder/videoFolder/animation → UNSUPPORTED_RESOURCE_TYPE，无广播', () => {
    for (const t of ['audioFolder', 'videoFolder', 'animation']) {
      const r = ipc.invoke('favorite-set', devFrame(), { resourceType: t, resourceId: 'x', isFavorite: true })
      expect(r.code, t).toBe('UNSUPPORTED_RESOURCE_TYPE')
    }
    expect(sentMessages.length).toBe(0)
  })

  it('封套形状：错误结果统一 {ok:false, code, message}', () => {
    const r = ipc.invoke('favorite-set', devFrame(), { resourceType: 'audioFolder', resourceId: 'x', isFavorite: true })
    expect(Object.keys(r).sort()).toEqual(['code', 'message', 'ok'])
  })

  it('双 preload 契约：三 API 存在、通道与参数正确、disposer 可用', () => {
    const Module = require('module')
    const origLoad = Module._load
    const invoke = vi.fn()
    const listeners = new Map<string, any>()
    let api: Record<string, any> | null = null
    Module._load = function (request: string, parent: any, isMain: boolean) {
      if (request === 'electron') {
        return {
          contextBridge: { exposeInMainWorld: (_k: string, a: any) => { api = a } },
          ipcRenderer: {
            invoke,
            on: (ch: string, fn: any) => listeners.set(ch, fn),
            removeListener: (ch: string, fn: any) => { if (listeners.get(ch) === fn) listeners.delete(ch) },
            removeAllListeners: vi.fn(),
          },
        }
      }
      return origLoad(request, parent, isMain)
    }
    try {
      for (const p of ['../../electron/preload', '../../public/preload']) {
        api = null
        delete require.cache[require.resolve(p)]
        require(p)
        expect(api, p).not.toBeNull()
        const a = api! as any
        expect(typeof a.favoritesList).toBe('function')
        expect(typeof a.favoriteSet).toBe('function')
        expect(typeof a.onResourceFavoriteChanged).toBe('function')

        a.favoritesList({ pageIds: ['games'], types: ['games'] })
        expect(invoke).toHaveBeenCalledWith('favorites-list-resources', { pageIds: ['games'], types: ['games'] })
        a.favoriteSet({ resourceType: 'game', resourceId: 'r1', isFavorite: false })
        expect(invoke).toHaveBeenCalledWith('favorite-set', { resourceType: 'game', resourceId: 'r1', isFavorite: false })

        const cb = vi.fn()
        const dispose = a.onResourceFavoriteChanged(cb)
        expect(listeners.has('resource-favorite-changed')).toBe(true)
        listeners.get('resource-favorite-changed')!({}, { resourceType: 'games', resourceId: 'r1', isFavorite: true })
        expect(cb).toHaveBeenCalledWith({ resourceType: 'games', resourceId: 'r1', isFavorite: true })
        expect(typeof dispose).toBe('function')
        dispose()
        expect(listeners.has('resource-favorite-changed')).toBe(false)
      }
    } finally {
      Module._load = origLoad
    }
  })
})
