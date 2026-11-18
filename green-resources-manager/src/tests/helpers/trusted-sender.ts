/**
 * Round 5B-Fix 3 — 测试可信 IPC sender 助手。
 *
 * 统一 IPC 门（electron/utils/ipc-gate.js）要求 event.sender 是
 * trusted-webcontents 登记的真实 webContents 对象（严格 === 身份）。
 * 本助手登记一个测试用 webContents，并生成满足门禁的事件对象：
 *   - sender.id 已登记为可信；
 *   - senderFrame 为顶层帧（parent === null）且 URL 为允许的应用入口。
 *
 * 注意：必须通过 Node CJS loader（createRequire）加载 trusted-webcontents，
 * 与各 spec 用 `require('../../electron/utils/trusted-webcontents')` 及
 * ipc-gate（CJS）共享同一模块实例；若用 ESM import 会得到第二个实例，
 * 登记表彼此隔离导致门禁永远拒绝。
 *
 * 仅用于测试；使用后应调用 clearTrustedWebContents() 清理（各 spec 的
 * afterEach 通常已清理）。
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { registerTrustedWebContents } = require('../../../electron/utils/trusted-webcontents')

let nextId = 90000

export interface TrustedSenderOptions {
  id?: number
  url?: string
  /** 非 null 表示子帧（用于 unauthorized 用例） */
  parent?: unknown
  /** 登记角色（Round 5B-Fix 5：register 强制明确角色，默认 'main'） */
  role?: 'main' | 'folder' | 'video' | 'pet'
}

/** 登记并返回一个测试用可信 webContents（带 id/isDestroyed） */
export function makeTrustedSender(options: TrustedSenderOptions = {}): { id: number; isDestroyed: () => boolean } {
  const wc = { id: options.id ?? nextId++, isDestroyed: () => false }
  registerTrustedWebContents(wc as never, (options.role ?? 'main') as never)
  return wc
}

/** 生成通过统一门禁的合法 IPC 事件（顶层帧 + 应用入口 URL） */
export function trustedEvent(options: TrustedSenderOptions = {}): Record<string, unknown> {
  const wc = makeTrustedSender(options)
  return {
    sender: wc,
    senderFrame: {
      parent: options.parent === undefined ? null : options.parent,
      url: options.url || 'http://localhost:5173/',
    },
  }
}
