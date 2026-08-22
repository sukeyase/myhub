// @vitest-environment node
/**
 * Round 5B-Fix 3 — 统一 IPC 授权入口定向测试。
 *
 * 覆盖：
 *  1. 扫描：electron/ 下除 ipc-gate.js 内部实现外，不存在绕过统一入口的
 *     原始 ipcMain.handle / ipcMain.on 公开注册。
 *  2. secureHandle 同步保持：同步 handler 直接返回原对象（不包装成 Promise）。
 *  3. 业务错误码 rejection 保留：handler 抛出的安全业务码（如 TEST_DB_NOT_CONFIGURED）
 *     按原契约 reject，不吞掉。
 *  4. 未知异常脱敏：含路径/堆栈的异常 → 稳定公开错误码，不泄露。
 *  5. 未授权响应不泄露路径 / 堆栈 / 数据库信息。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { registerTrustedWebContents, clearTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const { secureHandle, isAuthorizedSender } = require('../../electron/utils/ipc-gate')

const ELECTRON_ROOT = join(process.cwd(), 'electron')

function walkJs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const full = join(dir, e.name)
    if (e.isDirectory()) return walkJs(full)
    return full.endsWith('.js') ? [full] : []
  })
}

describe('Round 5B-Fix 3 — IPC 统一入口扫描', () => {
  it('electron/ 除 ipc-gate.js 内部实现外无原始 ipcMain.handle/on 注册', () => {
    const offenders: string[] = []
    for (const f of walkJs(ELECTRON_ROOT)) {
      if (f.replace(/\\/g, '/').endsWith('utils/ipc-gate.js')) continue
      const src = readFileSync(f, 'utf8')
      // 匹配原始注册（非 secureHandle 包装内部）
      const lines = src.split('\n')
      for (let i = 0; i < lines.length; i++) {
        if (/\bipcMain\.(handle|on)\(/.test(lines[i])) {
          offenders.push(`${relative(process.cwd(), f)}:${i + 1} ${lines[i].trim().slice(0, 60)}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('public 静态目录不含主进程源码副本（ipcMain/BrowserWindow/shell.openExternal）', () => {
    const publicDir = join(process.cwd(), 'public')
    if (!require('node:fs').existsSync(publicDir)) return
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name)
        if (e.isDirectory()) {
          if (e.name === 'themes') continue
          walk(full)
        } else if (full.endsWith('.js') || full.endsWith('.cjs')) {
          const src = readFileSync(full, 'utf8')
          if (/\bipcMain\.(handle|on)\(|new BrowserWindow\(|\bBrowserWindow\s*\{|shell\.openExternal/.test(src)) {
            offenders.push(relative(process.cwd(), full))
          }
        }
      }
    }
    walk(publicDir)
    expect(offenders).toEqual([])
  })

  it('已知 10 个此前含原始注册的文件全部经 secureHandle，且无 ipcMain.handle 残留', () => {
    const files = [
      'electron/ipc/resource-folder-handlers.js',
      'electron/ipc/category-handlers.js',
      'electron/ipc/text-handlers.js',
      'electron/ipc/media-group-handlers.js',
      'electron/ipc/tab-handlers.js',
      'electron/ipc/theme-package-handlers.js',
      'electron/ipc/search-handlers.js',
      'electron/ipc/favorites-handlers.js',
      'electron/window/folder-window.js',
      'electron/ipc/recommendation-handlers.js',
    ]
    for (const rel of files) {
      const src = readFileSync(join(process.cwd(), rel), 'utf8')
      expect(src, rel).toContain('secureHandle(ipcMain,')
      expect(src, rel).not.toMatch(/\bipcMain\.(handle|on)\(/)
    }
  })
})

describe('Round 5B-Fix 3 — secureHandle 契约', () => {
  const wc = { id: 88001, isDestroyed: () => false }
  beforeEach(() => {
    clearTrustedWebContents()
    registerTrustedWebContents(wc, 'main')
    configureSenderValidation({ isDev: true, indexPath: null })
  })
  afterEach(() => clearTrustedWebContents())
  const okEvent = { sender: wc, senderFrame: { parent: null, url: 'http://localhost:5173/' } }

  function capture(handler: (...args: any[]) => any) {
    const h = new Map<string, (...a: any[]) => any>()
    secureHandle({ handle: (c: string, fn: any) => h.set(c, fn) } as never, 'x', handler)
    return h.get('x')!
  }

  it('同步 handler 直接返回原对象（不包装成 Promise）', async () => {
    const h = capture(() => ({ ok: true, data: 'sync' }))
    const r = h(okEvent)
    expect(r).toEqual({ ok: true, data: 'sync' })
    expect(typeof (r as Promise<unknown>).then).toBe('undefined')
  })

  it('异步 handler 保留返回 Promise', async () => {
    const h = capture(async () => ({ ok: true }))
    const r = h(okEvent)
    expect(typeof (r as Promise<unknown>).then).toBe('function')
    expect(await r).toEqual({ ok: true })
  })

  it('业务错误码 rejection 保留（如 TEST_DB_NOT_CONFIGURED 按原契约 reject）', async () => {
    const h = capture(async () => { throw new Error('TEST_DB_NOT_CONFIGURED') })
    await expect(h(okEvent)).rejects.toThrow('TEST_DB_NOT_CONFIGURED')
  })

  it('未知异常（含路径/堆栈）→ 稳定公开错误码，不泄露', async () => {
    const h = capture(async () => { throw new Error('C:\\secret\\stack-trace') })
    const r = await h(okEvent)
    expect(r).toEqual({ ok: false, code: 'IPC_ERROR', message: '操作失败，请稍后重试' })
    expect(JSON.stringify(r)).not.toContain('C:')
    expect(JSON.stringify(r)).not.toContain('secret')
  })

  it('未授权 sender → UNAUTHORIZED，不泄露路径/堆栈', async () => {
    const h = capture(async () => ({ ok: true }))
    const r = await h({ sender: { id: 999 }, senderFrame: { parent: null, url: 'http://localhost:5173/' } })
    expect(r.code).toBe('UNAUTHORIZED')
    expect(JSON.stringify(r)).not.toContain('C:')
    expect(JSON.stringify(r)).not.toContain('stack')
  })

  it('子帧 / 恶意 URL / 未登记 sender 一律拒绝', () => {
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: {}, url: 'http://localhost:5173/' } })).toBe(false)
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url: 'https://evil.example.com/' } })).toBe(false)
    expect(isAuthorizedSender({ sender: { id: 12345 }, senderFrame: { parent: null, url: 'http://localhost:5173/' } })).toBe(false)
  })
})
