const fs = require('node:fs')
const path = require('node:path')

const workspace = path.resolve(__dirname, '..', '..', '..', '..')
const sourcePath = path.join(workspace, 'green-resources-manager', 'src', 'assets', 'icons', 'icon-data.json')
const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8')).icons
const masterKeys = [
  'home', 'search', 'favorites', 'category-center', 'resource-view', 'import',
  'game', 'video', 'novel', 'single-image', 'folder', 'settings'
]
const runtimeManifest = JSON.parse(fs.readFileSync(path.join(workspace, 'green-resources-manager', 'public', 'themes', 'a', 'manifest.json'), 'utf8'))
const keys = runtimeManifest.files.functional.map(file => path.basename(file, '.svg'))

const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
const attrs = value => Object.entries(value || {})
  .filter(([, item]) => item !== undefined && item !== null && item !== '')
  .map(([key, item]) => `${key}="${escape(item)}"`)
  .join(' ')
const nodes = icon => icon.nodes.map(node => `<${node.tag}${attrs(node.attrs) ? ` ${attrs(node.attrs)}` : ''}/>`).join('')
const write = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${content.trim()}\n`, 'utf8')
}

function svgShell(label, body, defs = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" role="img" aria-label="${escape(label)}">${defs}${body}</svg>`
}

function semantic(key) {
  if (source[key]) return { aria: source[key].aria, markup: nodes(source[key]) }
  const currentFile = runtimeManifest.files.functional.find(file => path.basename(file, '.svg') === key)
  const raw = fs.readFileSync(path.join(workspace, 'green-resources-manager', 'public', 'themes', 'a', currentFile), 'utf8')
  const markup = raw
    .replace(/^\s*<svg\b[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '')
    .replaceAll('stroke="currentColor"', 'stroke="inherit"')
    .replaceAll(/\scolor="[^"]*"/g, '')
    .replaceAll(/\srole="img"/g, '')
    .replaceAll(/\saria-label="[^"]*"/g, '')
  return { aria: key, markup }
}

function aIcon(key) {
  const icon = semantic(key)
  const id = `a-${key.replaceAll('-', '')}`
  const defs = `<defs><linearGradient id="${id}" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse"><stop stop-color="#2468F2"/><stop offset="1" stop-color="#19C3D3"/></linearGradient></defs>`
  const backplate = ['game', 'video', 'novel', 'single-image', 'category-center'].includes(key)
    ? '<rect x="1.25" y="1.25" width="21.5" height="21.5" rx="6" fill="#EFF6FF" stroke="#CFE2FF" stroke-width=".65"/>'
    : ''
  const transform = backplate ? ' transform="translate(2.4 2.4) scale(.8)"' : ''
  const accent = key === 'search'
    ? '<circle cx="16.8" cy="16.8" r="1.25" fill="#19C3D3"/>'
    : '<circle cx="19.3" cy="4.7" r="1.05" fill="#19C3D3"/>'
  return svgShell(`A 二次元简约 ${icon.aria}`, `${backplate}<g${transform} fill="none" stroke="url(#${id})" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${icon.markup}</g>${accent}`, defs)
}

function bIcon(key) {
  const icon = semantic(key)
  const fill = ['favorites', 'category-center'].includes(key) ? '#F5EAF8' : '#FFF5E9'
  const accent = ['game', 'video', 'single-image', 'import'].includes(key) ? '#F2B281' : '#C8B4D9'
  const motif = key === 'settings'
    ? '<circle cx="18.8" cy="5.1" r="1.35" fill="#F2B281" opacity=".95"/>'
    : '<path d="M18.2 3.9c2.25-.7 3.15.15 2.25 2.1-1.05 1.65-2.35 1.55-3.2.7.25-1.15.35-2.2.95-2.8Z" fill="#8D9A7A"/>'
  return svgShell(
    `B 二次元温馨 ${icon.aria}`,
    `<rect x="1.1" y="1.25" width="21.8" height="21.35" rx="7" fill="${fill}" stroke="#E8DACB" stroke-width=".7"/><ellipse cx="12" cy="19.8" rx="7.8" ry="1.15" fill="#E8DDD1" opacity=".6"/><g transform="translate(3.1 3.1) scale(.74)" fill="none" stroke="#665F56" stroke-width="2.05" stroke-linecap="round" stroke-linejoin="round">${icon.markup}</g><circle cx="5.1" cy="18.6" r="1.25" fill="${accent}" opacity=".9"/>${motif}`
  )
}

function bow(x = 18.2, y = 4.3, scale = 1) {
  return `<g transform="translate(${x} ${y}) scale(${scale})"><path d="M0 0c-2-1.65-3.45-1.1-3.45.45 0 1.45 1.6 2.05 3.45.65 1.85 1.4 3.45.8 3.45-.65C3.45-1.1 2-1.65 0 0Z" fill="#78A9EB"/><circle cx="0" cy=".45" r=".72" fill="#FF8A45"/></g>`
}

function dIcon(key, decorated) {
  const icon = semantic(key)
  const id = `d-${key.replaceAll('-', '')}-${decorated ? 'd' : 'c'}`
  const defs = `<defs><linearGradient id="${id}" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse"><stop stop-color="#4B8EF1"/><stop offset="1" stop-color="#87BDF5"/></linearGradient></defs>`
  if (!decorated) {
    return svgShell(`D 二次元天爱星紧凑版 ${icon.aria}`, `<g fill="none" stroke="url(#${id})" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${icon.markup}</g><circle cx="19.2" cy="4.7" r="1.05" fill="#FF8A45"/>`, defs)
  }
  const characterKeys = new Set(['home', 'favorites', 'game', 'novel', 'single-image', 'import'])
  const cameo = characterKeys.has(key)
    ? `<g transform="translate(17.7 5.1)"><circle r="2.8" fill="#F7D9D2" stroke="#27344E" stroke-width=".55"/><path d="M-2.7-.2C-2.5-3 2.3-3.7 2.75-.35 1.7-1.4.85-1.55.1-1.45c-.95.15-1.45.7-2.8 1.25Z" fill="#27344E"/><circle cx="-1" cy=".35" r=".28" fill="#365C9B"/><circle cx="1" cy=".35" r=".28" fill="#365C9B"/>${bow(0, 3.05, .56)}</g>`
    : bow(18.1, 4.2, .72)
  return svgShell(
    `D 二次元天爱星装饰版 ${icon.aria}`,
    `<rect x="1.15" y="1.15" width="21.7" height="21.7" rx="6.4" fill="#F4F9FF" stroke="#C8DFFF" stroke-width=".7"/><path d="M2.4 17.7c4.4-2.25 8.2-1.5 11.2.65 2.4 1.75 5 1.85 8 .25v2.4H2.4Z" fill="#E3F1FF"/><g transform="translate(3.15 3.15) scale(.73)" fill="none" stroke="url(#${id})" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round">${icon.markup}</g>${cameo}<path d="M4 5.1h2.2M5.1 4v2.2" stroke="#FF8A45" stroke-width=".8" stroke-linecap="round"/>`,
    defs
  )
}

for (const key of keys) {
  write(path.join(__dirname, 'a', 'standard', `${key}.svg`), aIcon(key))
  write(path.join(__dirname, 'b', 'standard', `${key}.svg`), bIcon(key))
  write(path.join(__dirname, 'd', 'compact', `${key}.svg`), dIcon(key, false))
  write(path.join(__dirname, 'd', 'decorated', `${key}.svg`), dIcon(key, true))
}

const samples = [
  ['A 二次元简约', 'a/standard'],
  ['B 二次元温馨', 'b/standard'],
  ['D 天爱星 compact', 'd/compact'],
  ['D 天爱星 decorated', 'd/decorated']
]
const sizes = [14, 16, 20, 24, 32, 48]
const cellWidth = 78
const previewWidth = 110 + masterKeys.length * cellWidth
const previewHeight = 70 + samples.length * 106
let preview = `<svg xmlns="http://www.w3.org/2000/svg" width="${previewWidth}" height="${previewHeight}" viewBox="0 0 ${previewWidth} ${previewHeight}"><rect width="100%" height="100%" fill="#F8FAFE"/><style>text{font-family:'Segoe UI','Microsoft YaHei',sans-serif;fill:#24354F}.label{font-size:14px;font-weight:600}.key{font-size:10px;fill:#66758A}.size{font-size:8px;fill:#8491A3}</style>`
masterKeys.forEach((key, index) => {
  preview += `<text class="key" x="${110 + index * cellWidth + cellWidth / 2}" y="20" text-anchor="middle">${key}</text>`
})
samples.forEach(([label, dir], row) => {
  const y = 40 + row * 106
  preview += `<text class="label" x="12" y="${y + 34}">${label}</text>`
  masterKeys.forEach((key, column) => {
    const x = 110 + column * cellWidth
    preview += `<rect x="${x + 5}" y="${y}" width="68" height="68" rx="12" fill="white" stroke="#DCE4EF"/><image href="${dir}/${key}.svg" x="${x + 23}" y="${y + 18}" width="32" height="32"/><text class="size" x="${x + 39}" y="${y + 82}" text-anchor="middle">32px</text>`
  })
})
preview += '</svg>'
write(path.join(__dirname, 'master-preview.svg'), preview)

let scalePreview = '<svg xmlns="http://www.w3.org/2000/svg" width="1040" height="520" viewBox="0 0 1040 520"><rect width="100%" height="100%" fill="#F6F9FD"/><style>text{font-family:\'Segoe UI\',\'Microsoft YaHei\',sans-serif;fill:#24354F}.h{font-size:18px;font-weight:650}.s{font-size:12px;fill:#6C7A90}</style>'
samples.forEach(([label, dir], row) => {
  const y = 46 + row * 118
  scalePreview += `<text class="h" x="20" y="${y + 22}">${label}</text>`
  sizes.forEach((size, column) => {
    const x = 235 + column * 128
    const offset = (56 - size) / 2
    scalePreview += `<rect x="${x}" y="${y - 8}" width="96" height="86" rx="14" fill="white" stroke="#D7E1EF"/><image href="${dir}/game.svg" x="${x + 20 + offset}" y="${y + 4 + offset}" width="${size}" height="${size}"/><text class="s" x="${x + 48}" y="${y + 68}" text-anchor="middle">${size}px</text>`
  })
})
scalePreview += '</svg>'
write(path.join(__dirname, 'scale-preview.svg'), scalePreview)

const manifest = {
  schemaVersion: 2,
  status: 'full-v2-candidate',
  referenceOrder: ['d', 'a', 'b'],
  themes: {
    a: { name: '二次元简约', variants: ['standard'] },
    b: { name: '二次元温馨', variants: ['standard'] },
    d: { name: '二次元天爱星', variants: ['compact', 'decorated'], characterCameos: ['home', 'favorites', 'game', 'novel', 'single-image', 'import'] }
  },
  keys,
  testedLogicalSizes: sizes,
  masterKeys,
  files: { svgIcons: keys.length * 4, previews: ['master-preview.svg', 'scale-preview.svg'], largeCharacterIcons: ['d/large/game-character.png'] }
}
write(path.join(__dirname, 'manifest.json'), JSON.stringify(manifest, null, 2))

console.log(JSON.stringify({ keys: keys.length, svgIcons: keys.length * 4, previews: 2 }, null, 2))
