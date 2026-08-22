const fs = require('fs')
const path = require('path')

const root = __dirname

const icons = {
  'panel-left-close': '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16M14 9l-3 3 3 3"/>',
  'panel-left-open': '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16M12 9l3 3-3 3"/>',
  'panel-right-close': '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16M10 9l3 3-3 3"/>',
  'panel-right-open': '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16M13 9l-3 3 3 3"/>',
  'resource-package': '<path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/><path d="m8 5.3 8 4.5"/>',
  'viewer-internal': '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/><path d="M7 3v2M17 3v2"/>',
  'open-system': '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/>',
  'grid-view': '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>',
  'list-view': '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="5" cy="6" r="1"/><circle cx="5" cy="12" r="1"/><circle cx="5" cy="18" r="1"/>',
  filter: '<path d="M4 5h16l-6.5 7.2V19l-3 1.5v-8.3z"/>',
  sort: '<path d="M8 4v16M5 7l3-3 3 3M16 20V4M13 17l3 3 3-3"/>',
  'more-horizontal': '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  'drive-online': '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 14h18"/><circle cx="7" cy="16.5" r="1"/><path d="m14.5 9 2 2 3.5-4"/>',
  'drive-offline': '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 14h18"/><circle cx="7" cy="16.5" r="1"/><path d="m15 8 4 4M19 8l-4 4"/>',
  details: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  fullscreen: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>',
}

const themes = {
  a: {
    title: 'A · 简约毛玻璃',
    stroke: '#3976cf',
    fill: '#3976cf',
    tile: '#ffffff',
    tileStroke: '#d9e6f7',
    panel: '#edf5ff',
    decoration: '',
    width: 1.8,
  },
  b: {
    title: 'B · 柔和收藏馆',
    stroke: '#806b4a',
    fill: '#806b4a',
    tile: '#fffdf8',
    tileStroke: '#e7dcc7',
    panel: '#f7f0e4',
    decoration: '<circle cx="12" cy="12" r="9.3" fill="#dce7d1" opacity=".28"/><path d="M3.2 19.5c2.2-2.8 4.6-2.6 5.8-.9-2.4.2-4 .7-5.8.9Z" fill="#91a37c" stroke="none" opacity=".75"/>',
    width: 1.7,
  },
  d: {
    title: 'D · 二次元星愿',
    stroke: '#4b86df',
    fill: '#4b86df',
    tile: '#fbfdff',
    tileStroke: '#cfe4fb',
    panel: '#e8f5ff',
    decoration: '<path d="M17.2 3.2c1.4-1.1 2.7-.7 2.8.7.1 1.4-1.4 2.2-2.8 1.1-.8-.6-.8-1.2 0-1.8Z" fill="#90baf2" stroke="none" opacity=".85"/><path d="M20 3.9c1.3-1.1 2.6-.7 2.7.7.1 1.4-1.4 2.1-2.7 1" fill="#efabc0" stroke="none" opacity=".85"/><path d="M3.2 17.8v3.4M1.5 19.5h3.4" stroke="#8e79d8" stroke-width="1.1" opacity=".8"/>',
    width: 1.65,
  },
}

function makeSvg(theme, body) {
  const isMore = body.startsWith('<circle') && body.includes('cx="19"')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">
  ${theme.decoration}
  <g fill="${isMore ? theme.fill : 'none'}" stroke="${isMore ? 'none' : theme.stroke}" stroke-width="${theme.width}">${body}</g>
</svg>\n`
}

for (const [themeId, theme] of Object.entries(themes)) {
  const dir = path.join(root, themeId)
  fs.mkdirSync(dir, { recursive: true })
  for (const [name, body] of Object.entries(icons)) {
    fs.writeFileSync(path.join(dir, `${name}.svg`), makeSvg(theme, body), 'utf8')
  }
}

const names = Object.keys(icons)
const labels = {
  'panel-left-close': '收起左栏', 'panel-left-open': '展开左栏',
  'panel-right-close': '收起右栏', 'panel-right-open': '展开右栏',
  'resource-package': '资源包', 'viewer-internal': '内置查看',
  'open-system': '系统打开', 'grid-view': '网格视图', 'list-view': '列表视图',
  filter: '筛选', sort: '排序', 'more-horizontal': '更多操作',
  'drive-online': '硬盘在线', 'drive-offline': '硬盘离线', details: '资源详情', fullscreen: '全屏查看',
}

function previewCard(themeId, index, x, y) {
  const theme = themes[themeId]
  const name = names[index]
  const href = `${themeId}/${name}.svg`
  return `<g transform="translate(${x} ${y})"><rect width="96" height="98" rx="18" fill="${theme.tile}" stroke="${theme.tileStroke}"/><image href="${href}" x="28" y="14" width="40" height="40"/><text x="48" y="70" text-anchor="middle" class="label">${labels[name]}</text><text x="48" y="87" text-anchor="middle" class="key">${name}</text></g>`
}

let preview = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1600" height="900" viewBox="0 0 1600 900">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f6f9ff"/><stop offset=".52" stop-color="#fffaf0"/><stop offset="1" stop-color="#e9f6ff"/></linearGradient><filter id="s"><feDropShadow dx="0" dy="5" stdDeviation="8" flood-color="#56729b" flood-opacity=".12"/></filter><style>.title{font:700 27px 'Microsoft YaHei',sans-serif;fill:#203653}.label{font:14px 'Microsoft YaHei',sans-serif;fill:#314760}.key{font:9px 'Segoe UI',sans-serif;fill:#8090a5}</style></defs>
<rect width="1600" height="900" rx="34" fill="url(#bg)"/><text x="52" y="56" class="title" style="font-size:32px">A / B / D 独立功能图标包</text><text x="52" y="86" class="key" style="font-size:15px">三套各 16 枚 SVG · 透明背景 · 适配高 DPI · D 主题含克制的蝴蝶结与星光细节</text>`

const sectionX = { a: 48, b: 574, d: 1100 }
for (const [themeId, theme] of Object.entries(themes)) {
  const sx = sectionX[themeId]
  preview += `<g><rect x="${sx}" y="118" width="474" height="730" rx="28" fill="${theme.panel}" fill-opacity=".72" stroke="${theme.tileStroke}" filter="url(#s)"/><text x="${sx + 28}" y="163" class="title" fill="${theme.stroke}">${theme.title}</text>`
  names.forEach((_, i) => {
    const col = i % 4
    const row = Math.floor(i / 4)
    preview += previewCard(themeId, i, sx + 25 + col * 108, 188 + row * 150)
  })
  preview += '</g>'
}
preview += '</svg>\n'
fs.writeFileSync(path.join(root, 'preview-abd.svg'), preview, 'utf8')

console.log(JSON.stringify({ themes: Object.keys(themes), iconsPerTheme: names.length, totalIcons: names.length * Object.keys(themes).length, preview: path.join(root, 'preview-abd.svg') }, null, 2))
