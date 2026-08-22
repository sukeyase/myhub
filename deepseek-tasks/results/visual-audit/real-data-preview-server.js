const http = require('http')
const { URL } = require('url')

const projectRoot = 'C:/Users/34036/Desktop/codex/GreenResourcesManager/green-resources-manager'
const previewDb = 'C:/Users/34036/AppData/Local/Temp/GreenResourcesManager-Preview-20260812-220332/SaveData/database.db'
const sqlite = require(projectRoot + '/electron/database/sqlite.js')
sqlite.__setTestDbPath(previewDb)

const previewHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Green Resource Manager · 真实数据只读预览</title>
</head>
<body>
  <div id="app"></div>
  <script>
    const readOnly = async () => ({ ok: false, success: false, code: 'READ_ONLY_PREVIEW' })
    const empty = async () => ({ ok: true, success: true, data: [], items: [], folders: [], categories: [] })
    const api = {
      sqliteGetPageData: async (pageId) => fetch('/__preview/page?pageId=' + encodeURIComponent(pageId)).then(r => r.json()),
      sqliteGetSettings: async () => ({ ok: true, data: { language: 'zh-CN', theme: 'd', appearance: { themeId: 'd', colorScheme: 'light' } } }),
      sqliteGetUser: async () => ({ ok: true, data: {} }),
      getAppVersion: async () => '0.7.5-preview',
      getAutoStart: async () => false,
      getMinimizeToTray: async () => true,
      getSaveDataDirectory: async () => '只读临时副本',
      activityQuery: async () => ({ ok: true, items: [] }),
      recommendQuery: empty,
      recommendationQuery: empty,
      folderList: empty,
      folderChildCounts: empty,
      mediaGroupList: empty,
      categoryList: empty,
      favoritesList: empty,
      searchQuery: empty,
      sqliteSaveResource: readOnly,
      sqliteSavePageResources: readOnly,
      sqliteDeleteResource: readOnly,
      sqliteSaveSettings: readOnly,
      sqliteSaveUser: readOnly,
      openFolder: readOnly,
      openFileFolder: readOnly,
      openVideoWindow: readOnly,
      launchGame: readOnly,
      deleteFile: readOnly,
      deleteFolder: readOnly,
    }
    window.electronAPI = new Proxy(api, {
      get(target, key) {
        if (key in target) return target[key]
        if (String(key).startsWith('on')) return () => () => {}
        return empty
      }
    })
  </script>
  <script type="module" src="/src/main.ts"></script>
</body>
</html>`

function proxyToVite(req, res) {
  const upstream = http.request({
    hostname: '127.0.0.1',
    port: 5173,
    method: req.method,
    path: req.url,
    headers: { ...req.headers, host: '127.0.0.1:5173' },
  }, upstreamRes => {
    res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers)
    upstreamRes.pipe(res)
  })
  upstream.on('error', () => {
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Vite preview service is unavailable')
  })
  req.pipe(upstream)
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, 'http://127.0.0.1:5176')
  if (requestUrl.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(previewHtml)
    return
  }
  if (requestUrl.pathname === '/__preview/page') {
    try {
      const result = await sqlite.getPageData(requestUrl.searchParams.get('pageId') || '')
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(result))
    } catch (_) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, data: [], code: 'PREVIEW_READ_ERROR' }))
    }
    return
  }
  proxyToVite(req, res)
})

server.listen(5176, '127.0.0.1', () => {
  console.log('REAL_DATA_PREVIEW=http://127.0.0.1:5176/')
})

function shutdown() {
  sqlite.__resetTestDbPath()
  server.close(() => process.exit(0))
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
