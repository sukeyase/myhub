'use strict'
/**
 * Round 21A：开发服务器就绪探测（HTTP GET 轮询）。
 *
 * 用于一键启动器：先启动 Vite，再等待其可访问后才启动 Electron。
 * 等待超时抛出明确错误（SERVER_TIMEOUT），由调用方负责清理子进程。
 */

const http = require('http')

/**
 * 单次探测 URL 是否可访问。
 * @param {string} url
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
function probe(url, timeoutMs = 2000) {
  return new Promise((resolve) => {
    let done = false
    const finish = (ok) => {
      if (done) return
      done = true
      resolve(ok)
    }
    let req
    try {
      req = http.get(url, { timeout: timeoutMs }, (res) => {
        res.resume()
        finish(true)
      })
    } catch (_) {
      finish(false)
      return
    }
    req.on('timeout', () => { finish(false); req.destroy() })
    req.on('error', () => finish(false))
  })
}

/**
 * 轮询等待服务器就绪。
 * @param {string} url 如 http://localhost:5173
 * @param {{ timeoutMs?: number, intervalMs?: number }} [options]
 * @returns {Promise<{ ok: true, url: string }>}
 * @throws {Error} 超时抛出 code=SERVER_TIMEOUT
 */
async function waitForServer(url, options = {}) {
  const timeoutMs = options.timeoutMs || 30000
  const intervalMs = options.intervalMs || 250
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await probe(url)) return { ok: true, url }
    if (Date.now() >= deadline) break
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  const err = new Error(`[wait-for-server] 开发服务器就绪等待超时（${timeoutMs}ms）: ${url}`)
  err.code = 'SERVER_TIMEOUT'
  throw err
}

module.exports = { waitForServer, probe }
