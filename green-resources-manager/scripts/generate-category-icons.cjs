/** Compatibility exports from the same trusted category nodes used by AppIcon.
 * No external dependencies. --check detects drift without writing files.
 */
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const definitions = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/icons/icon-data.json'), 'utf8')).icons
const css = fs.readFileSync(path.join(root, 'src/styles/themes/abd.css'), 'utf8')
const escape = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
function palette(theme) {
  const block = [...css.matchAll(new RegExp('\\[data-theme="' + theme + '"\\] \\{([^}]+)\\}', 'g'))].map(match => match[1]).find(body => body.includes('--text-primary:'))
  if (!block) throw new Error(`Missing existing theme tokens: ${theme}`)
  const token = name => {
    const value = block.match(new RegExp('--' + name + ':\\s*([^;]+);'))?.[1].trim()
    if (!/^#[0-9a-f]{6}$/i.test(value || '')) throw new Error(`Unresolved ${theme}/${name}`)
    return value
  }
  return { ink: token('text-primary'), accent: token('color-accent') }
}
function serialize(nodes, compact, colors) {
  return nodes.filter(node => !compact || !node.standardOnly).map(node => {
    const attrs = { ...node.attrs }
    if (node.paintRole) attrs.fill = !compact && node.paintRole === 'accent' ? colors.accent : colors.ink
    for (const key of Object.keys(attrs)) if (attrs[key] === 'currentColor') attrs[key] = colors.ink
    return `<${node.tag}${Object.entries(attrs).map(([k,v]) => ` ${k}="${escape(v)}"`).join('')}>${serialize(node.children || [], compact, colors)}</${node.tag}>`
  }).join('')
}
function svg(definition, compact, colors) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${colors.ink}" stroke-width="${compact ? 2 : 1.8}" stroke-linecap="round" stroke-linejoin="round">${serialize(definition.nodes, compact, colors)}</svg>\n`
}
const outputs = []
for (const [key, definition] of Object.entries(definitions)) {
  if (!definition.categoryOptical) continue
  outputs.push([`src/assets/icons/${key}.svg`, svg(definition, false, { ink: 'currentColor', accent: 'currentColor' })])
  for (const theme of ['a','b','d']) {
    const colors = palette(theme)
    const variants = theme === 'd' ? ['compact','decorated'] : ['standard']
    for (const variant of variants) {
      const directory = theme === 'a' ? 'core/' : theme === 'd' ? `${variant}/` : ''
      outputs.push([`public/themes/${theme}/icons/${directory}${key}.svg`, svg(definition, variant === 'compact', colors)])
    }
  }
}
if (outputs.length !== 50) throw new Error(`Expected 50 category compatibility files; got ${outputs.length}`)
const mismatches = []
for (const [relative, contents] of outputs) {
  const destination = path.join(root, relative)
  if (!fs.existsSync(destination)) throw new Error(`Refuse to create an unexpected URL: ${relative}`)
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(destination, 'utf8') !== contents) mismatches.push(relative)
  } else fs.writeFileSync(destination, contents)
}
if (mismatches.length) { console.error(mismatches.join('\n')); process.exitCode = 1 }
else console.log(`${process.argv.includes('--check') ? 'Verified' : 'Generated'} ${outputs.length} existing category SVGs from icon-data.json`)
