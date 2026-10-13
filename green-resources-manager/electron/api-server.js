/**
 * ============================================================================
 * HTTP API 服务器模块 (HTTP API Server)
 * ============================================================================
 * 
 * 功能说明：
 * 本模块负责启动和管理 HTTP API 服务器，提供 RESTful API 服务。
 * 
 * 架构说明：
 * - 服务器启动和管理逻辑在此模块
 * - 具体的 API 路由定义在各个资源类型的 API 模块中（apis/ 目录）
 * - 通过 apis/index.js 统一注册所有路由
 * 
 * 导出的函数：
 * - startHttpServer()  - 启动 HTTP API 服务器
 * - stopHttpServer()   - 停止 HTTP API 服务器
 * 
 * ============================================================================
 */

const express = require('express')
const { registerAllRoutes } = require('./apis')

// HTTP 服务器实例
let httpServer = null
let closeOperation = null

/**
 * 启动 HTTP API 服务器
 */
function startHttpServer() {
  if (httpServer || closeOperation) return

  const port = 8765
  const apiApp = express()
  
  // 先检查请求边界，再解析请求体或进入数据库路由。
  // 本机原生客户端可不带 Origin；浏览器只允许与 Host 完全同源。
  // 不提供跨域 CORS，也不把任意解析到 loopback 的域名视为可信。
  apiApp.use((req, res, next) => {
    // Node 可能只保留第一个 Host；必须检查原始头，拒绝歧义请求。
    const rawHeaders = Array.isArray(req.rawHeaders) ? req.rawHeaders : []
    let hostCount = 0
    let originCount = 0
    for (let index = 0; index < rawHeaders.length; index += 2) {
      const name = typeof rawHeaders[index] === 'string' ? rawHeaders[index].toLowerCase() : ''
      if (name === 'host') hostCount += 1
      if (name === 'origin') originCount += 1
    }
    const host = typeof req.headers.host === 'string' ? req.headers.host.toLowerCase() : ''
    const origin = req.headers.origin
    if (hostCount !== 1 || originCount > 1 ||
        (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) ||
        (origin !== undefined && origin !== `http://${host}`)) {
      return res.status(403).json({ error: 'HTTP API request origin is not allowed' })
    }
    next()
  })

  apiApp.use(express.json())
  
  // 处理 GET 请求 - 根路径
  apiApp.get('/', (req, res) => {
    res.send('hello')
  })
  
  // 注册所有 API 路由
  registerAllRoutes(apiApp)
  
  // 启动服务器
  httpServer = apiApp.listen(port, '127.0.0.1', () => {
    console.log(`✅ HTTP API 服务器已启动: http://127.0.0.1:${port}`)
  })
  
  httpServer.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`❌ HTTP API 服务器启动失败: 端口 ${port} 已被占用`)
    } else {
      console.error('❌ HTTP API 服务器错误:', err)
    }
  })
}

/**
 * 停止 HTTP API 服务器
 */
function stopHttpServer() {
  if (closeOperation) return closeOperation
  if (!httpServer) return Promise.resolve({ ok: true, status: 'idle' })

  const server = httpServer
  let resolveClose
  const closePromise = new Promise((resolve) => {
    resolveClose = resolve
  })
  closeOperation = closePromise
  let settled = false

  const finish = (result, serverClosed) => {
    if (settled) return false
    settled = true
    if (serverClosed && httpServer === server) httpServer = null
    if (closeOperation === closePromise) closeOperation = null
    resolveClose(result)
    return true
  }

  try {
    server.close((error) => {
      if (error) {
        finish({ ok: false, code: 'API_SERVER_CLOSE_FAILED' }, false)
        return
      }

      if (finish({ ok: true, status: 'stopped' }, true)) {
        console.log('✅ HTTP API 服务器已关闭')
      }
    })
  } catch {
    finish({ ok: false, code: 'API_SERVER_CLOSE_FAILED' }, false)
  }

  return closePromise
}

module.exports = {
  startHttpServer,
  stopHttpServer
}
