const fs = require('fs')
const path = require('path')

const root = __dirname
const projectRoot = path.resolve(root, '../../../green-resources-manager')
const iconData = JSON.parse(fs.readFileSync(path.join(projectRoot, 'src/assets/icons/icon-data.json'), 'utf8'))
const registered = Object.keys(iconData.icons)
const conceptRoot = path.resolve(root, '../phase21-icon-concepts')
const concept = fs.readdirSync(conceptRoot)
  .filter((name) => name.endsWith('.svg') && !name.startsWith('preview'))
  .map((name) => path.basename(name, '.svg'))
const future = [
  'sidebar', 'panel', 'menu', 'download', 'upload', 'external-link', 'maximize',
  'minimize', 'zoom-in', 'zoom-out', 'reset-zoom', 'info', 'lock', 'cloud-off',
  'wifi', 'wifi-off', 'device-mobile', 'monitor', 'package-add', 'package-remove', 'layers',
]
const expected = [...new Set([...registered, ...concept, ...future])].sort()

function svgFiles(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? svgFiles(full) : entry.name.endsWith('.svg') ? [full] : []
  })
}

function keySet(files) {
  return [...new Set(files.map((file) => path.basename(file, '.svg')))].sort()
}

function difference(a, b) {
  const set = new Set(b)
  return a.filter((value) => !set.has(value))
}

function inspectFunctional(files) {
  const invalidViewBox = []
  const dangerous = []
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8')
    if (!/viewBox=["']0 0 24 24["']/.test(raw)) invalidViewBox.push(path.relative(root, file))
    if (/<script\b|<foreignObject\b|\son[a-z]+\s*=|\b(?:href|xlink:href)\s*=\s*["']\s*(?:https?:|javascript:|data:)|url\s*\(\s*["']?\s*(?:https?:|javascript:|data:)/i.test(raw)) {
      dangerous.push(path.relative(root, file))
    }
  }
  return { invalidViewBox, dangerous }
}

const aFiles = svgFiles(path.join(root, 'a/icons'))
const bFiles = svgFiles(path.join(root, 'b/icons'))
const dCompact = svgFiles(path.join(root, 'd/icons/compact'))
const dDecorated = svgFiles(path.join(root, 'd/icons/decorated'))

const packs = {
  a: { files: aFiles, keys: keySet(aFiles) },
  b: { files: bFiles, keys: keySet(bFiles) },
  dCompact: { files: dCompact, keys: keySet(dCompact) },
  dDecorated: { files: dDecorated, keys: keySet(dDecorated) },
}

const report = {
  generatedAt: new Date().toISOString(),
  sourceRegisteredIcons: registered.length,
  conceptIcons: concept.length,
  futureIcons: future.length,
  expectedUniqueFunctionalIcons: expected.length,
  supportedCssSizes: [14, 16, 20, 24, 32, 48],
  packs: {},
  valid: true,
}

for (const [name, pack] of Object.entries(packs)) {
  const inspection = inspectFunctional(pack.files)
  const item = {
    files: pack.files.length,
    uniqueKeys: pack.keys.length,
    missing: difference(expected, pack.keys),
    unexpected: difference(pack.keys, expected),
    ...inspection,
  }
  report.packs[name] = item
  if (item.files !== expected.length || item.missing.length || item.unexpected.length || item.invalidViewBox.length || item.dangerous.length) {
    report.valid = false
  }
}

report.scalingPolicy = {
  compact: '14–20 CSS px; no decorative micro-details',
  standard: '24–48 CSS px; A/B standard; D decorated optional',
  pageZoom: 'select variants from logical icon size, not devicePixelRatio; SVG remains vector at 80%–200% page zoom',
}

fs.writeFileSync(path.join(root, 'pack-index.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(JSON.stringify(report, null, 2))
process.exitCode = report.valid ? 0 : 1
