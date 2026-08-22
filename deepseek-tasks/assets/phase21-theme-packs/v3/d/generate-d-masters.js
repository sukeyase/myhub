const fs = require('node:fs')
const path = require('node:path')

const repo = path.resolve(__dirname, '..', '..', '..', '..', '..')
const iconData = JSON.parse(fs.readFileSync(path.join(repo, 'green-resources-manager', 'src', 'assets', 'icons', 'icon-data.json'), 'utf8')).icons
const out = __dirname

const groups = {
  L0: ['play', 'close', 'trash'],
  L1: ['folder', 'filter', 'drive-offline'],
  L2: ['home', 'search', 'favorites', 'import'],
  L3: ['game', 'video', 'novel', 'single-image']
}

const runtimeA = path.join(repo, 'green-resources-manager', 'public', 'themes', 'a')
const runtimeManifest = JSON.parse(fs.readFileSync(path.join(runtimeA, 'manifest.json'), 'utf8'))

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${value.trim()}\n`, 'utf8')
}

/**
 * 清理从旧 A/B 主题 SVG 提取出的语义图形中的表现性属性，
 * 让新生成的 D 主题图形完全由外层 D 主题配色控制。
 *
 * 清理项：
 *   - 固定 stroke 颜色（hex/rgb/hsl）与旧主题渐变引用 `url(#…)`
 *   - stroke-width（表现性，统一由外层 D 主题控制）
 *   - color / class（旧主题样式类）/ 内嵌 style / role / aria-label
 *
 * 保留项：
 *   - 语义几何（d / transform 等）
 *   - 语义性 fill="none"（空心结构）
 *   - 真正表达图形结构的实心填充 → 转换为 fill="currentColor"（保持实心，
 *     由外层主题变量控制，而不是错误改成空心）
 */
function cleanExtractedMarkup(markup) {
  return markup
    .replace(/\s+(?:color|class|style|role|aria-label)="[^"]*"/g, '')
    .replace(/\s+stroke="(?:#[0-9a-fA-F]{3,8}|rgb\([^)]*\)|hsl\([^)]*\)|url\([^)]*\))"/g, '')
    .replaceAll('stroke="currentColor"', 'stroke="inherit"')
    .replace(/\s+stroke-width="[^"]*"/g, '')
    .replace(/\s+fill="(?:#[0-9a-fA-F]{3,8}|rgb\([^)]*\)|hsl\([^)]*\)|url\([^)]*\))"/g, ' fill="currentColor"')
    .trim()
}

function rawNodes(key) {
  const icon = iconData[key]
  if (icon) {
    const markup = icon.nodes.map(node => {
      const attrs = Object.entries(node.attrs || {}).map(([name, value]) => `${name}="${value}"`).join(' ')
      return `<${node.tag}${attrs ? ` ${attrs}` : ''}/>`
    }).join('')
    return { aria: icon.aria, markup: cleanExtractedMarkup(markup) }
  }
  const file = runtimeManifest.files.functional.find(item => path.basename(item, '.svg') === key)
  let raw = fs.readFileSync(path.join(runtimeA, file), 'utf8')
  raw = raw.replace(/^\s*<svg\b[^>]*>/i, '').replace(/<\/svg>\s*$/i, '')
  return { aria: key, markup: cleanExtractedMarkup(raw) }
}

function defs(id) {
  return `<defs><linearGradient id="${id}" x1="4" y1="3" x2="21" y2="22" gradientUnits="userSpaceOnUse"><stop stop-color="#4B8EF1"/><stop offset=".55" stop-color="#75B4F7"/><stop offset="1" stop-color="#58C6E8"/></linearGradient><linearGradient id="${id}-bow" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#A9D4FF"/><stop offset="1" stop-color="#5D93E8"/></linearGradient></defs>`
}

function bow(x, y, scale = 1) {
  return `<g transform="translate(${x} ${y}) scale(${scale})"><path d="M0 0c-2.15-1.8-3.8-1.2-3.8.5 0 1.6 1.75 2.25 3.8.72 2.05 1.53 3.8.88 3.8-.72C3.8-1.2 2.15-1.8 0 0Z" fill="url(#bow-gradient)"/><circle cx="0" cy=".5" r=".78" fill="#FF8A45"/></g>`
}

function sparkle(x, y, color = '#FF8A45') {
  return `<path d="M${x} ${y - 1.35}v2.7M${x - 1.35} ${y}h2.7" stroke="${color}" stroke-width=".75" stroke-linecap="round"/>`
}

function compact(key) {
  const icon = rawNodes(key)
  const id = `dc-${key.replaceAll('-', '')}`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" role="img" aria-label="D天爱星紧凑版 ${icon.aria}">${defs(id)}<g fill="none" stroke="url(#${id})" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${icon.markup}</g><circle cx="19.35" cy="4.65" r="1" fill="#FF8A45"/></svg>`
}

function decorated24(key) {
  const icon = rawNodes(key)
  const id = `dd-${key.replaceAll('-', '')}`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" role="img" aria-label="D天爱星装饰版 ${icon.aria}">${defs(id).replaceAll('bow-gradient', `${id}-bow`)}<rect x="1" y="1" width="22" height="22" rx="6.4" fill="#F5FAFF" stroke="#C7DDFA" stroke-width=".7"/><path d="M1.8 17.3c4.2-2.2 8.4-1.6 11.55.58 2.8 1.95 5.65 1.75 8.85.15v3.55H1.8Z" fill="#E4F2FF"/><g transform="translate(3.2 3.2) scale(.73)" fill="none" stroke="url(#${id})" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round">${icon.markup}</g>${bow(18.3, 4.1, .68).replaceAll('bow-gradient', `${id}-bow`)}${sparkle(4.2, 5.1)}</svg>`
}

function decorated48(key, characterBadge = false) {
  const icon = rawNodes(key)
  const id = `dl-${key.replaceAll('-', '')}`
  const cameo = characterBadge ? `<g transform="translate(35.7 13.4)"><circle r="7.2" fill="#F7D9D2" stroke="#27344E" stroke-width="1.15"/><path d="M-7-.5C-6.5-7.6 6.2-9 7.1-1.1 4.3-3.7 1.9-4.1-.15-3.7-2.9-3.2-4.5-1.6-7-.5Z" fill="#27344E"/><path d="M4.9-4.6c2.5 1.3 3.5 3.5 2.4 6.4" stroke="#27344E" stroke-width="1.3"/><ellipse cx="-2.5" cy="1" rx=".65" ry="1" fill="#3867AD"/><ellipse cx="2.5" cy="1" rx=".65" ry="1" fill="#3867AD"/><path d="M-1.3 4.2c.85.55 1.75.55 2.6 0" stroke="#D58991" stroke-width=".75" stroke-linecap="round"/><path d="M-5.2 7.5h10.4l-1.2 4.6h-8Z" fill="#F7FBFF" stroke="#78A9EB" stroke-width=".7"/><g transform="translate(0 9.2)"><path d="M0 0c-2.8-2.1-5-1.35-5 .7 0 1.95 2.3 2.8 5 .9 2.7 1.9 5 1.05 5-.9C5-1.35 2.8-2.1 0 0Z" fill="url(#${id}-bow)"/><circle cy=".7" r="1" fill="#FF8A45"/></g></g>` : bow(38, 8, 1.45).replaceAll('bow-gradient', `${id}-bow`)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none" role="img" aria-label="D天爱星大型导航版 ${icon.aria}">${defs(id)}<rect x="1.4" y="1.4" width="45.2" height="45.2" rx="13" fill="#F5FAFF" stroke="#C7DDFA" stroke-width="1.2"/><path d="M2.5 35c8.5-4.7 16.3-3 22.2 1.2 6.2 4.3 13 3.7 20.8-.6v8.8h-43Z" fill="#E4F2FF"/><g transform="translate(7.4 7.4) scale(1.38)" fill="none" stroke="url(#${id})" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icon.markup}</g>${cameo}${sparkle(8, 10)}<circle cx="9.2" cy="39" r="1.7" fill="#FF8A45"/></svg>`
}

// 生成顺序固定，输出文件清单完全确定（不含时间、随机 ID 或本机绝对路径）
const svgFiles = []
for (const key of groups.L0) svgFiles.push(`L0/compact/${key}.svg`)
for (const key of groups.L1) {
  svgFiles.push(`L1/compact/${key}.svg`)
  svgFiles.push(`L1/decorated/${key}.svg`)
}
for (const key of groups.L2) {
  svgFiles.push(`L2/compact/${key}.svg`)
  svgFiles.push(`L2/decorated/${key}.svg`)
  svgFiles.push(`L2/character-badge/${key}.svg`)
}
for (const key of groups.L3) svgFiles.push(`L3/fallback/${key}.svg`)

for (const key of groups.L0) write(path.join(out, 'L0', 'compact', `${key}.svg`), compact(key))
for (const key of groups.L1) {
  write(path.join(out, 'L1', 'compact', `${key}.svg`), compact(key))
  write(path.join(out, 'L1', 'decorated', `${key}.svg`), decorated24(key))
}
for (const key of groups.L2) {
  write(path.join(out, 'L2', 'compact', `${key}.svg`), compact(key))
  write(path.join(out, 'L2', 'decorated', `${key}.svg`), decorated48(key, false))
  write(path.join(out, 'L2', 'character-badge', `${key}.svg`), decorated48(key, true))
}
for (const key of groups.L3) write(path.join(out, 'L3', 'fallback', `${key}.svg`), decorated48(key, false))

// 列出设计资产目录中已存在的最终 PNG 与工作源 PNG（只读，不处理/覆盖/删除 PNG）
function listPngs() {
  const character = []
  const narrative = []
  const chroma = []
  for (const [relDir, bucket] of [['L3/character', character], ['L4', narrative]]) {
    const dir = path.join(out, relDir)
    if (!fs.existsSync(dir)) continue
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.endsWith('.png')) continue
      const rel = `${relDir}/${name}`
      if (name.endsWith('-chroma.png')) chroma.push(rel)
      else bucket.push(rel)
    }
  }
  return { character, narrative, chroma }
}

const pngs = listPngs()

const manifest = {
  schemaVersion: 3,
  theme: 'd',
  name: '二次元天爱星',
  status: 'master-candidate-complete',
  character: '马剃天爱星',
  groups,
  outputs: {
    svg: svgFiles.length,
    svgFiles,
    pngCharacter: pngs.character,
    narrative: pngs.narrative,
    pngFinal: 6,
    notRuntimeIntegrated: true
  },
  workingSources: {
    label: '工作源/审计源：不是运行时资产，不得进入运行时目录',
    chroma: pngs.chroma
  }
}
write(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2))
console.log(JSON.stringify(manifest, null, 2))
