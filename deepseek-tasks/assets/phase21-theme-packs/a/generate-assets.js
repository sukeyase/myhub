const fs = require('fs');
const path = require('path');

const out = __dirname;
const repo = path.resolve(out, '../../../../');
const iconDataPath = path.join(repo, 'green-resources-manager/src/assets/icons/icon-data.json');
const conceptDir = path.join(repo, 'deepseek-tasks/assets/phase21-icon-concepts/a');
const palette = { primary: '#3976cf', secondary: '#78a9eb', ink: '#18345d', muted: '#7790b3', glass: '#eaf3ff', white: '#ffffff', danger: '#dc6072' };

function ensure(dir) { fs.mkdirSync(path.join(out, dir), { recursive: true }); }
function write(rel, value) {
  const file = path.join(out, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value.trim() + '\n', 'utf8');
}
function esc(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function attrs(obj = {}) { return Object.entries(obj).map(([k, v]) => ` ${k}="${esc(v)}"`).join(''); }
function iconSvg(inner, label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" color="${palette.primary}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${esc(label)}">${inner}</svg>`;
}

['icons/core', 'icons/future', 'brand', 'empty-states', 'covers', 'decorations'].forEach(ensure);

// 1. Convert every icon-data.json node into a standalone A-theme SVG.
const data = JSON.parse(fs.readFileSync(iconDataPath, 'utf8'));
const coreKeys = Object.keys(data.icons);
for (const key of coreKeys) {
  const def = data.icons[key];
  const content = def.nodes.map(node => `<${node.tag}${attrs(node.attrs)}/>`).join('');
  let style = content;
  if (def.mode === 'fill') style = `<g fill="currentColor" stroke="none">${content}</g>`;
  else if (def.mode === 'mixed') style = `<g>${content}</g>`;
  write(`icons/core/${key}.svg`, iconSvg(style, key));
}

// 2. Merge the 16 already approved A-theme concept icons without touching the source.
const conceptKeys = fs.readdirSync(conceptDir).filter(f => f.endsWith('.svg')).map(f => path.basename(f, '.svg')).sort();
for (const key of conceptKeys) {
  const source = fs.readFileSync(path.join(conceptDir, `${key}.svg`), 'utf8');
  const body = source.match(/<svg[^>]*>([\s\S]*?)<\/svg>/i)?.[1] || '';
  write(`icons/future/${key}.svg`, iconSvg(body, key));
}

// 3. Common future actions. Geometry is deliberately sparse for 14px rendering.
const future = {
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 4v16"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M16 4v16"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 20h16"/>',
  upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 20h16"/>',
  'external-link': '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/>',
  maximize: '<path d="M8 3H3v5M3 3l6 6M16 3h5v5m0-5-6 6M8 21H3v-5m0 5 6-6M16 21h5v-5m0 5-6-6"/>',
  minimize: '<path d="M9 9H4V4m0 5 6-6M15 9h5V4m0 5-6-6M9 15H4v5m0-5 6 6M15 15h5v5m0-5-6 6"/>',
  'zoom-in': '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M10.5 7.5v6m-3-3h6"/>',
  'zoom-out': '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M7.5 10.5h6"/>',
  'reset-zoom': '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M7.5 10.5h6M10.5 7.5v6"/><path d="M4 5V2h3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  'cloud-off': '<path d="m3 3 18 18M8.4 8.4A5.5 5.5 0 0 1 18 12a4 4 0 0 1 .7 7.9M6 19.9A4 4 0 0 1 5.5 12 6.5 6.5 0 0 1 6 8"/>',
  wifi: '<path d="M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0M9.5 17a4 4 0 0 1 5 0M12 21h.01"/>',
  'wifi-off': '<path d="m3 3 18 18M5.5 8a14 14 0 0 1 15.5 1M8 12a9 9 0 0 1 9.5 1.5M10.5 16.5a4 4 0 0 1 4 .5M12 21h.01"/>',
  'device-mobile': '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  'package-add': '<path d="m4 7 8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10"/><path d="M16 14h5m-2.5-2.5v5"/>',
  'package-remove': '<path d="m4 7 8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10"/><path d="M16 14h5"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>'
};
for (const [key, body] of Object.entries(future)) write(`icons/future/${key}.svg`, iconSvg(body, key));

// Brand mark: stacked translucent resource panes and a calm blue focus point.
write('brand/app-mark.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Green Resources Manager A theme mark"><defs><linearGradient id="g" x1="8" y1="8" x2="56" y2="56" gradientUnits="userSpaceOnUse"><stop stop-color="#8dbcf4"/><stop offset="1" stop-color="#3976cf"/></linearGradient></defs><rect x="5" y="5" width="54" height="54" rx="16" fill="#eaf3ff"/><path d="m32 13 18 10-18 10-18-10z" fill="url(#g)" opacity=".72"/><path d="m14 32 18 10 18-10" fill="none" stroke="#3976cf" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="m14 41 18 10 18-10" fill="none" stroke="#78a9eb" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`);

const emptySpecs = {
  'empty-library': ['资源库为空', '<path d="m52 45 28-14 28 14-28 14zM52 45v30l28 14 28-14V45M80 59v30"/><path d="M68 70h24"/>'],
  'empty-search': ['没有搜索结果', '<circle cx="73" cy="59" r="24"/><path d="m91 77 20 20M63 59h20"/>'],
  'empty-favorites': ['暂无收藏', '<path d="m80 31 10 20 22 3-16 16 4 22-20-10-20 10 4-22-16-16 22-3z"/>'],
  'empty-offline': ['设备离线', '<path d="m48 44 64 64M62 60a27 27 0 0 1 47 18 20 20 0 0 1 3 40M61 118a20 20 0 0 1-2-40 32 32 0 0 1 3-18"/>'],
  'empty-import': ['等待导入', '<path d="M80 35v50m-14-14 14 14 14-14"/><rect x="47" y="91" width="66" height="25" rx="8"/>'],
  'empty-error': ['发生错误', '<path d="m80 31 41 72H39z"/><path d="M80 57v23M80 94h.01"/>']
};
for (const [key, [label, art]] of Object.entries(emptySpecs)) {
  write(`empty-states/${key}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 140" role="img" aria-label="${label}"><rect x="18" y="18" width="124" height="104" rx="28" fill="#eaf3ff" opacity=".72"/><g fill="none" stroke="#3976cf" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${art}</g><circle cx="128" cy="29" r="7" fill="#78a9eb" opacity=".55"/></svg>`);
}

const coverSpecs = {
  game: ['#3976cf', '<path d="M52 96h24m-12-12v24M126 91h.01M142 105h.01"/><rect x="35" y="65" width="130" height="70" rx="30"/>'],
  software: ['#497fc8', '<rect x="39" y="48" width="122" height="105" rx="14"/><path d="M39 73h122M76 101l-13 13 13 13m48-26 13 13-13 13"/>'],
  manga: ['#5f84bd', '<path d="M52 150a18 18 0 0 1 18-18h82V44H70a18 18 0 0 0-18 18z"/><path d="M91 65h39M91 85h39M91 105h27"/>'],
  image: ['#3976cf', '<rect x="39" y="43" width="122" height="112" rx="14"/><circle cx="73" cy="77" r="10"/><path d="m39 132 39-38 27 25 18-17 38 36"/>'],
  video: ['#477fca', '<rect x="35" y="50" width="130" height="100" rx="16"/><path d="m88 82 38 18-38 20z"/>'],
  anime: ['#668bc3', '<rect x="34" y="45" width="132" height="97" rx="15"/><path d="M72 164h56M100 142v22M75 45 60 29m65 16 15-16"/>'],
  novel: ['#527fbf', '<path d="M31 44h47a22 22 0 0 1 22 22v94a20 20 0 0 0-20-20H31zm138 0h-47a22 22 0 0 0-22 22v94a20 20 0 0 1 20-20h49z"/>'],
  website: ['#3976cf', '<circle cx="100" cy="100" r="62"/><path d="M38 100h124M100 38c27 29 27 95 0 124m0-124c-27 29-27 95 0 124"/>'],
  audio: ['#557fbb', '<path d="M88 131V61l57-12v66"/><circle cx="69" cy="132" r="19"/><circle cx="126" cy="116" r="19"/>'],
  archive: ['#688bbd', '<rect x="39" y="62" width="122" height="95" rx="12"/><path d="M31 43h138v28H31zM82 94h36"/>']
};
for (const [key, [accent, art]] of Object.entries(coverSpecs)) {
  write(`covers/${key}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 240" role="img" aria-label="${key} default cover"><defs><linearGradient id="bg" x1="0" y1="0" x2="200" y2="240"><stop stop-color="#f8fbff"/><stop offset="1" stop-color="#dcecff"/></linearGradient></defs><rect width="200" height="240" rx="24" fill="url(#bg)"/><circle cx="176" cy="25" r="42" fill="${accent}" opacity=".10"/><circle cx="21" cy="212" r="54" fill="${accent}" opacity=".08"/><g fill="none" stroke="${accent}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">${art}</g><path d="M32 203h136" stroke="${accent}" stroke-width="3" opacity=".35"/></svg>`);
}

const decorations = {
  'glass-orbs': '<circle cx="72" cy="54" r="42" fill="#78a9eb" opacity=".12"/><circle cx="215" cy="95" r="62" fill="#3976cf" opacity=".08"/><circle cx="335" cy="42" r="27" fill="#a8caf2" opacity=".18"/>',
  'soft-grid': '<defs><pattern id="p" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0v24" fill="none" stroke="#3976cf" stroke-width="1" opacity=".10"/></pattern></defs><rect width="400" height="180" fill="url(#p)"/>',
  'dot-field': '<defs><pattern id="p" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.4" fill="#3976cf" opacity=".16"/></pattern></defs><rect width="400" height="180" fill="url(#p)"/>',
  'wave-divider': '<path d="M0 72c70-42 132 42 202 0s128 42 198 0" fill="none" stroke="#3976cf" stroke-width="3" opacity=".34"/><path d="M0 88c70-42 132 42 202 0s128 42 198 0" fill="none" stroke="#78a9eb" stroke-width="2" opacity=".22"/>',
  'line-divider': '<path d="M20 90h145m70 0h145" stroke="#3976cf" stroke-width="2" opacity=".25"/><circle cx="200" cy="90" r="7" fill="#78a9eb" opacity=".55"/>',
  'corner-glow': '<defs><radialGradient id="g" cx="0" cy="0" r="1" gradientTransform="translate(38 38) rotate(45) scale(170)"><stop stop-color="#78a9eb" stop-opacity=".24"/><stop offset="1" stop-color="#78a9eb" stop-opacity="0"/></radialGradient></defs><rect width="400" height="180" fill="url(#g)"/>',
  'glass-streaks': '<path d="M-20 145 95 30m18 122L244 21m40 147L405 47" stroke="#fff" stroke-width="26" opacity=".32"/><path d="M-20 145 95 30m18 122L244 21m40 147L405 47" stroke="#78a9eb" stroke-width="2" opacity=".15"/>',
  'focus-rings': '<circle cx="200" cy="90" r="28" fill="none" stroke="#3976cf" stroke-width="2" opacity=".20"/><circle cx="200" cy="90" r="54" fill="none" stroke="#78a9eb" stroke-width="2" opacity=".14"/><circle cx="200" cy="90" r="80" fill="none" stroke="#3976cf" stroke-width="1" opacity=".08"/>'
};
for (const [key, body] of Object.entries(decorations)) write(`decorations/${key}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 180" role="img" aria-label="${key} decoration">${body}</svg>`);

const allFunctionKeys = [...coreKeys.map(k => `icons/core/${k}.svg`), ...conceptKeys.map(k => `icons/future/${k}.svg`), ...Object.keys(future).map(k => `icons/future/${k}.svg`)];
const artifactFiles = ['brand/app-mark.svg', ...Object.keys(emptySpecs).map(k => `empty-states/${k}.svg`), ...Object.keys(coverSpecs).map(k => `covers/${k}.svg`), ...Object.keys(decorations).map(k => `decorations/${k}.svg`)];

const sample = ['home', 'search', 'favorites', 'settings', 'folder', 'play', 'resource-package', 'grid-view', 'sidebar', 'download', 'zoom-in', 'wifi-off', 'package-add', 'layers'];
const previewItems = sample.map((key, i) => {
  const rel = coreKeys.includes(key) ? `icons/core/${key}.svg` : `icons/future/${key}.svg`;
  const x = 34 + (i % 7) * 132, y = 94 + Math.floor(i / 7) * 88;
  return `<rect x="${x}" y="${y}" width="112" height="68" rx="14" fill="#fff" opacity=".82"/><image href="${rel}" x="${x + 42}" y="${y + 10}" width="28" height="28"/><text x="${x + 56}" y="${y + 54}" text-anchor="middle">${key}</text>`;
}).join('');
write('preview.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 720" role="img" aria-label="A theme asset pack preview"><defs><linearGradient id="bg" x1="0" y1="0" x2="960" y2="720"><stop stop-color="#f7fbff"/><stop offset="1" stop-color="#dcecff"/></linearGradient></defs><rect width="960" height="720" rx="28" fill="url(#bg)"/><g font-family="Segoe UI,Arial,sans-serif" fill="#18345d"><text x="34" y="45" font-size="23" font-weight="700">A · Minimal Glass</text><text x="34" y="70" font-size="13" fill="#7790b3">Function icons · empty states · default covers · decorative vectors</text><g font-size="10">${previewItems}</g></g><image href="brand/app-mark.svg" x="792" y="18" width="64" height="64"/><g transform="translate(34 300)"><text x="0" y="0" font-family="Segoe UI,Arial" font-size="16" font-weight="600" fill="#18345d">Empty states</text>${Object.keys(emptySpecs).map((k,i)=>`<image href="empty-states/${k}.svg" x="${i*148}" y="18" width="132" height="116"/>`).join('')}</g><g transform="translate(34 475)"><text x="0" y="0" font-family="Segoe UI,Arial" font-size="16" font-weight="600" fill="#18345d">Default covers</text>${Object.keys(coverSpecs).slice(0,10).map((k,i)=>`<image href="covers/${k}.svg" x="${i*86}" y="20" width="72" height="144" preserveAspectRatio="xMidYMid meet"/>`).join('')}</g></svg>`);

const sizes = [14, 16, 20, 24, 32, 48];
write('scale-preview.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 430" role="img" aria-label="A theme icon scale preview"><rect width="760" height="430" rx="24" fill="#f1f7ff"/><g font-family="Segoe UI,Arial" fill="#18345d"><text x="28" y="42" font-size="22" font-weight="700">Scale QA · 14–48 px</text><text x="28" y="66" font-size="12" fill="#7790b3">Optical check at every supported UI scale</text>${sizes.map((s, row) => `<text x="28" y="${112 + row * 50}" font-size="12">${s}px</text>${['home','search','folder','resource-package','sidebar','zoom-in','wifi-off','layers'].map((k,col)=>`<image href="${coreKeys.includes(k)?'icons/core':'icons/future'}/${k}.svg" x="${92+col*80+(48-s)/2}" y="${92+row*50+(48-s)/2}" width="${s}" height="${s}"/>`).join('')}`).join('')}</g></svg>`);

const manifest = {
  schemaVersion: 1,
  id: 'phase21-theme-a-minimal-glass',
  label: 'A · 简约毛玻璃',
  generatedAt: new Date().toISOString(),
  palette,
  iconContract: { viewBox: '0 0 24 24', background: 'transparent', strokeWidth: 1.8, supportedPixels: sizes, minimumPixelSize: 14 },
  counts: { coreIcons: coreKeys.length, conceptIcons: conceptKeys.length, futureIcons: Object.keys(future).length, functionalIcons: allFunctionKeys.length, brand: 1, emptyStates: 6, covers: 10, decorations: 8, previews: 2, svgTotal: allFunctionKeys.length + artifactFiles.length + 2 },
  source: { core: 'green-resources-manager/src/assets/icons/icon-data.json', concepts: 'deepseek-tasks/assets/phase21-icon-concepts/a' },
  files: { functional: allFunctionKeys, artifacts: artifactFiles, previews: ['preview.svg', 'scale-preview.svg'] }
};
write('manifest.json', JSON.stringify(manifest, null, 2));

write('README.md', `# Phase 21 · Theme A · Minimal Glass\n\nA complete code-native SVG asset pack for the minimal blue glass theme. No raster generation is used.\n\n## Contents\n\n- **${coreKeys.length} core icons** converted from \`icon-data.json\`\n- **${conceptKeys.length} concept icons** merged from the approved A concept set\n- **${Object.keys(future).length} future icons** for panels, transfer, zoom, connectivity and packages\n- **1 app mark**, **6 empty states**, **10 default covers**, **8 decorations**\n- \`preview.svg\` and \`scale-preview.svg\` for visual QA\n\n## Scale contract\n\nFunctional icons use \`viewBox="0 0 24 24"\`, a transparent canvas, round line caps/joins and a nominal 1.8-unit stroke. The path vocabulary avoids micro-details so silhouettes remain readable at **14, 16, 20, 24, 32 and 48 px**. Use whole-pixel CSS sizes, preserve aspect ratio, and avoid adding CSS filters that blur 14–16 px strokes.\n\nThe SVG root sets \`color: ${palette.primary}\`; inline consumers may override \`color\`. Non-functional assets keep purpose-specific view boxes: empty states 160×140, covers 200×240, decorations 400×180 and the app mark 64×64.\n\n## Regeneration\n\nRun \`node generate-assets.js\` from this directory. It reads source assets but writes only inside this theme pack.\n`);

console.log(JSON.stringify(manifest.counts, null, 2));
