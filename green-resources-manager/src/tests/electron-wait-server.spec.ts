// @vitest-environment node
/**
 * Round 21A：开发服务器就绪探测定向测试。
 *
 * 覆盖：开发服务成功就绪 / 开发服务超时。
 * 直接调用真实等待函数 scripts/lib/wait-for-server.cjs，并用真实 http 服务器验证。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createServer } from 'http'
import { waitForServer, probe } from '../../scripts/lib/wait-for-server.cjs'
import type { Server } from 'http'

let servers: Server[] = []
afterEach(() => {
  for (const s of servers) {
    try { s.close() } catch (_) { /* 已关闭 */ }
  }
  servers = []
})

function listen(handler?: (req: import('http').IncomingMessage, res: import('http').ServerResponse) => void): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer(handler || ((_req, res) => { res.writeHead(200); res.end('ok') }))
    servers.push(s)
    s.listen(0, '127.0.0.1', () => resolve((s.address() as { port: number }).port))
  })
}

describe('wait-for-server', () => {
  it('开发服务成功就绪：轮询到可访问后立即返回', async () => {
    const port = await listen()
    const url = `http://localhost:${port}`
    const result = await waitForServer(url, { timeoutMs: 3000, intervalMs: 50 })
    expect(result.ok).toBe(true)
    expect(result.url).toBe(url)
  })

  it('开发服务超时：超过时限抛出 SERVER_TIMEOUT', async () => {
    // 使用一个未监听的随机高位端口
    const port = 20000 + Math.floor(Math.random() * 20000)
    const url = `http://127.0.0.1:${port}`
    await expect(waitForServer(url, { timeoutMs: 400, intervalMs: 50 })).rejects.toThrow(/超时|timeout/i)
    await expect(
      waitForServer(url, { timeoutMs: 400, intervalMs: 50 }).catch((e: Error) => { throw e })
    ).rejects.toMatchObject({ code: 'SERVER_TIMEOUT' })
  })

  it('probe 对不可访问地址返回 false（不抛错）', async () => {
    const port = 30000 + Math.floor(Math.random() * 10000)
    const ok = await probe(`http://127.0.0.1:${port}`, 200)
    expect(ok).toBe(false)
  })
})
