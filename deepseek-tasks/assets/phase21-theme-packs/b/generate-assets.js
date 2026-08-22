const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SOURCE = path.resolve(ROOT, '../../../../green-resources-manager/src/assets/icons/icon-data.json');
const CONCEPT = path.resolve(ROOT, '../../../phase21-icon-concepts/b');
const dirs = ['icons', 'empty-states', 'covers', 'decor'];
for (const dir of dirs) fs.mkdirSync(path.join(ROOT, dir), { recursive: true });

const palette = {
  ink: '#746858', sage: '#8fa181', sageDark: '#718267', ivory: '#fbf6e9',
  paper: '#f3ead7', clay: '#cfae91', muted: '#b8aa96', line: '#d8cbb7'
};

function repairJson(raw) {
  raw = raw.replace(/^\s*"aria"\s*:\s*.*$/gm, '   "aria": "icon",');
  let out = '', quoted = false, escaped = false;
  for (const ch of raw) {
    if (quoted) {
      if (escaped) { out += ch; escaped = false; continue; }
      if (ch === '\\') { out += ch; escaped = true; continue; }
      if (ch === '"') { quoted = false; out += ch; continue; }
      if (ch === '\r' || ch === '\n') { out += ' '; continue; }
      out += ch;
    } else {
      if (ch === '"') quoted = true;
      out += ch;
    }
  }
  return JSON.parse(out);
}

function esc(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function nodesToSvg(name, def) {
  const body = def.nodes.map(({ tag, attrs = {} }) => {
    const fixed = { ...attrs };
    // The source has two incomplete line nodes; omit zero-geometry primitives.
    if (tag === 'line' && Object.keys(fixed).length === 0) return '';
    const attrsText = Object.entries(fixed).map(([k, v]) => `${k}="${esc(v === 'currentColor' ? palette.sageDark : v)}"`).join(' ');
    return `  <${tag}${attrsText ? ' ' + attrsText : ''}/>`;
  }).filter(Boolean).join('\n');
  const fill = def.mode === 'fill' ? palette.sageDark : 'none';
  const stroke = def.mode === 'fill' ? 'none' : palette.ink;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${fill}" stroke="${stroke}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${esc(name)}">\n${body}\n</svg>\n`;
}

const P = d => `<path d="${d}"/>`;
const C = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;
const R = (x,y,w,h,rx=2) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
const L = (x1,y1,x2,y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
const future = {
  'sidebar': R(3,4,18,16,2)+L(8,4,8,20),
  'panel': R(3,4,18,16,2)+L(16,4,16,20),
  'menu': P('M4 7h16M4 12h16M4 17h16'),
  'download': P('M12 3v12m-5-5 5 5 5-5M4 19h16'),
  'upload': P('M12 16V4m-5 5 5-5 5 5M4 20h16'),
  'external-link': P('M14 4h6v6M20 4l-9 9')+P('M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6'),
  'maximize': P('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'),
  'minimize': P('M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5'),
  'zoom-in': C(10.5,10.5,6.5)+P('M15.2 15.2 21 21M10.5 7.5v6M7.5 10.5h6'),
  'zoom-out': C(10.5,10.5,6.5)+P('M15.2 15.2 21 21M7.5 10.5h6'),
  'reset-zoom': C(11,11,7)+P('M8 11h6M18 6v5h-5M16.4 5.6A7 7 0 1 0 18 14'),
  'info': C(12,12,9)+P('M12 11v6M12 7.5h.01'),
  'lock': R(4,10,16,11,2)+P('M8 10V7a4 4 0 0 1 8 0v3'),
  'cloud-off': P('M5.1 5.1 19 19M8.5 6.2A6 6 0 0 1 18 11a4 4 0 0 1 1.8 7.6M7 18H6a4 4 0 0 1-.8-7.9'),
  'wifi': P('M3 9a14 14 0 0 1 18 0M6.5 13a8.7 8.7 0 0 1 11 0M10 17a3.3 3.3 0 0 1 4 0')+C(12,20,0.7),
  'wifi-off': P('M3 3l18 18M5.2 8.2A14 14 0 0 1 21 9M6.5 13a8.7 8.7 0 0 1 7-1.8M10 17a3.3 3.3 0 0 1 4 0')+C(12,20,0.7),
  'device-mobile': R(6,2,12,20,2)+L(10,18.5,14,18.5),
  'monitor': R(3,3,18,14,2)+P('M8 21h8M12 17v4'),
  'package-add': P('M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10M8 15h8M12 11v8'),
  'package-remove': P('M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10M8 15h8'),
  'layers': P('M12 3 3 8l9 5 9-5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5'),
  'panel-left-close': R(3,4,18,16,2)+L(9,4,9,20)+P('M15 9l-3 3 3 3'),
  'panel-left-open': R(3,4,18,16,2)+L(9,4,9,20)+P('M12 9l3 3-3 3'),
  'panel-right-close': R(3,4,18,16,2)+L(15,4,15,20)+P('M9 9l3 3-3 3'),
  'panel-right-open': R(3,4,18,16,2)+L(15,4,15,20)+P('M12 9l-3 3 3 3'),
  'resource-package': P('M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10'),
  'viewer-internal': R(3,4,18,16,2)+C(12,12,3)+P('M5.5 12s2.5-4 6.5-4 6.5 4 6.5 4-2.5 4-6.5 4-6.5-4-6.5-4'),
  'open-system': R(3,5,14,14,2)+P('M13 3h8v8M21 3l-10 10'),
  'grid-view': R(3,3,7,7,1)+R(14,3,7,7,1)+R(3,14,7,7,1)+R(14,14,7,7,1),
  'list-view': R(3,4,4,4,1)+R(3,10,4,4,1)+R(3,16,4,4,1)+P('M10 6h11M10 12h11M10 18h11'),
  'filter': P('M3 5h18l-7 8v6l-4 2v-8z'),
  'sort': P('M8 5v14M5 8l3-3 3 3M16 19V5m-3 11 3 3 3-3'),
  'drive-online': R(3,5,18,14,3)+C(17,12,1)+C(12.5,12,1)+P('M6 16h12'),
  'drive-offline': R(3,5,18,14,3)+P('M4 4l16 16M6 16h3'),
  'details': C(12,12,9)+P('M12 11v6M12 7.5h.01'),
  'fullscreen': P('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'),
  'more-horizontal': C(5,12,1)+C(12,12,1)+C(19,12,1)
};

function futureSvg(name, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${palette.ink}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${name}">\n  <g>${body}</g>\n</svg>\n`;
}

const parsed = repairJson(fs.readFileSync(SOURCE, 'utf8'));
const iconNames = [];
for (const [name, def] of Object.entries(parsed.icons)) {
  fs.writeFileSync(path.join(ROOT, 'icons', `${name}.svg`), nodesToSvg(name, def));
  iconNames.push(name);
}
for (const [name, body] of Object.entries(future)) {
  fs.writeFileSync(path.join(ROOT, 'icons', `${name}.svg`), futureSvg(name, body));
  if (!iconNames.includes(name)) iconNames.push(name);
}

const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="B theme app mark"><path fill="${palette.ivory}" stroke="${palette.ink}" stroke-width="3" d="M12 12h40v40H12z" rx="12"/><path fill="${palette.paper}" stroke="${palette.ink}" stroke-width="3" stroke-linejoin="round" d="M20 18h18a8 8 0 0 1 8 8v22H28a8 8 0 0 1-8-8V18z"/><path fill="none" stroke="${palette.sageDark}" stroke-width="3" stroke-linecap="round" d="M27 25h12M27 32h9M27 39h12"/><path fill="${palette.sage}" d="M44 12c7 0 10 5 8 11-6 1-10-2-10-7 0-2 1-3 2-4z"/></svg>\n`;
fs.writeFileSync(path.join(ROOT, 'app-mark.svg'), logo);
fs.writeFileSync(path.join(ROOT, 'logo.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 64" role="img" aria-label="Personal collection logo"><g transform="translate(0)">${logo.replace(/^<svg[^>]*>|<\/svg>\s*$/g,'')}</g><text x="78" y="29" fill="${palette.ink}" font-family="Georgia,serif" font-size="17">PERSONAL</text><text x="78" y="49" fill="${palette.sageDark}" font-family="system-ui,sans-serif" font-size="15" letter-spacing="2">COLLECTION</text></svg>\n`);

const emptySpecs = [
  ['empty-library','M55 72h130v105H55z','M72 90h96M72 110h70M72 130h82'],
  ['empty-search','M70 75a45 45 0 1 0 0 90 45 45 0 0 0 0-90z','M103 153l55 55M48 120h44'],
  ['empty-favorites','M120 190 55 128c-42-40 18-92 65-43 47-49 107 3 65 43z','M84 111c11-16 26-18 36-7'],
  ['empty-folder','M40 82h60l18 20h82v87H40z','M60 127h120M60 151h78'],
  ['empty-offline','M45 153c-17-42 32-67 61-44 16-41 81-31 83 15 31 4 32 55-2 57H67','M45 47l150 150'],
  ['empty-filter','M42 59h156l-60 68v49l-36 18v-67z','M79 91h82']
];
for (const [name, main, detail] of emptySpecs) {
  const s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" role="img" aria-label="${name}"><rect x="16" y="16" width="208" height="208" rx="38" fill="${palette.ivory}"/><path d="${main}" fill="${palette.paper}" stroke="${palette.ink}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="${detail}" fill="none" stroke="${palette.sageDark}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M188 45c17 1 24 12 19 27-15 3-27-5-26-18 0-4 3-7 7-9z" fill="${palette.sage}" opacity=".75"/></svg>\n`;
  fs.writeFileSync(path.join(ROOT, 'empty-states', `${name}.svg`), s);
}

const coverSpecs = [
  ['game','#879978','#e5d9c4','M80 360c100-80 380-80 480 0v180H80z'],
  ['software','#9aa78f','#d8c8b3','M90 160h460v360H90z'],
  ['manga','#7e8e74','#eadfce','M110 90h420v620H110z'],
  ['single-image','#a89b87','#d9c9b1','M70 580 250 330l110 130 90-100 120 220z'],
  ['video','#8a9981','#e9ddc8','M120 190h400v300H120z'],
  ['anime','#9aa58d','#ddccb7','M320 100c130 0 220 110 220 245S450 590 320 590 100 480 100 345 190 100 320 100z'],
  ['novel','#7e8b70','#eee4d4','M90 120h210c30 0 45 25 45 50v520H90z'],
  ['website','#899b80','#dac8ae','M320 130a210 210 0 1 0 0 420 210 210 0 0 0 0-420z'],
  ['audio','#8e9d82','#e7dac5','M180 500V230l280-55v270'],
  ['other','#948571','#e8dcc9','M320 120 520 235v230L320 580 120 465V235z']
];
for (const [name, sage, paper, motif] of coverSpecs) {
  const s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 880" role="img" aria-label="default ${name} cover"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${palette.ivory}"/><stop offset="1" stop-color="${paper}"/></linearGradient><pattern id="p" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M0 28 28 0" stroke="${palette.ink}" stroke-opacity=".035"/></pattern></defs><rect width="640" height="880" rx="36" fill="url(#g)"/><rect width="640" height="880" rx="36" fill="url(#p)"/><path d="${motif}" fill="${sage}" fill-opacity=".16" stroke="${palette.ink}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/><path d="M90 720h460M90 758h330" stroke="${sage}" stroke-width="12" stroke-linecap="round"/><path d="M520 70c45 3 63 34 50 74-40 8-72-14-69-48 1-11 8-20 19-26z" fill="${sage}" opacity=".7"/></svg>\n`;
  fs.writeFileSync(path.join(ROOT, 'covers', `${name}.svg`), s);
}

const decor = {
  'divider-leaf': `<path d="M0 16h210M302 16h210" stroke="${palette.line}"/><path d="M255 16c-18-29-43-20-42 3 18 5 34 2 42-3zm2 0c18-29 43-20 42 3-18 5-34 2-42-3z" fill="${palette.sage}"/>`,
  'divider-thread': `<path d="M0 12c70-12 130 12 200 0s130 12 200 0 130 12 200 0" fill="none" stroke="${palette.muted}" stroke-width="2" stroke-dasharray="2 8" stroke-linecap="round"/>`,
  'corner-leaves': `<path d="M10 150C15 75 65 20 150 10M34 108c32 0 50 15 55 40-32 8-54-8-55-40zm48-48c25-4 43 7 50 27-24 10-45-1-50-27z" fill="none" stroke="${palette.sageDark}" stroke-width="4"/><path d="M34 108c32 0 50 15 55 40-32 8-54-8-55-40zM82 60c25-4 43 7 50 27-24 10-45-1-50-27z" fill="${palette.sage}" opacity=".35"/>`,
  'paper-grain': `<defs><pattern id="grain" width="32" height="32" patternUnits="userSpaceOnUse"><circle cx="4" cy="6" r=".8" fill="${palette.ink}" opacity=".06"/><circle cx="21" cy="18" r=".7" fill="${palette.ink}" opacity=".045"/><path d="M2 27h9M24 4h5" stroke="${palette.ink}" stroke-opacity=".035"/></pattern></defs><rect width="256" height="256" fill="${palette.ivory}"/><rect width="256" height="256" fill="url(#grain)"/>`,
  'sage-wash': `<defs><radialGradient id="wash"><stop stop-color="${palette.sage}" stop-opacity=".28"/><stop offset="1" stop-color="${palette.sage}" stop-opacity="0"/></radialGradient></defs><rect width="512" height="320" fill="url(#wash)"/>`,
  'book-spines': `<g stroke="${palette.ink}" stroke-width="3"><path fill="${palette.paper}" d="M20 30h42v180H20z"/><path fill="${palette.sage}" opacity=".45" d="M68 50h48v160H68z"/><path fill="${palette.clay}" opacity=".38" d="M122 20h38v190h-38z"/><path fill="${palette.ivory}" d="M166 60h52v150h-52z"/></g>`,
  'label-ribbon': `<path d="M14 20h210l-18 38 18 38H14l18-38z" fill="${palette.paper}" stroke="${palette.ink}" stroke-width="2"/><path d="M40 58h150" stroke="${palette.sageDark}" stroke-width="3" stroke-linecap="round"/>`,
  'shelf-edge': `<path d="M0 18h640v34H0z" fill="${palette.paper}"/><path d="M0 18h640M0 52h640" stroke="${palette.ink}" stroke-opacity=".35" stroke-width="2"/><path d="M24 31h592" stroke="${palette.sage}" stroke-opacity=".35" stroke-width="4"/>`
};
const decorBoxes = {'divider-leaf':'0 0 512 32','divider-thread':'0 0 600 24','corner-leaves':'0 0 160 160','paper-grain':'0 0 256 256','sage-wash':'0 0 512 320','book-spines':'0 0 240 230','label-ribbon':'0 0 240 116','shelf-edge':'0 0 640 70'};
for (const [name, body] of Object.entries(decor)) fs.writeFileSync(path.join(ROOT,'decor',`${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${decorBoxes[name]}" aria-hidden="true">${body}</svg>\n`);

function preview() {
  const sample = iconNames;
  const cards = sample.map((name, i) => { const x=24+(i%10)*112,y=150+Math.floor(i/10)*88; return `<g transform="translate(${x} ${y})"><rect width="96" height="72" rx="12" fill="#fffaf0" stroke="${palette.line}"/><image href="icons/${name}.svg" x="36" y="12" width="24" height="24"/><text x="48" y="55" text-anchor="middle" font-size="9" fill="${palette.ink}" font-family="system-ui">${name}</text></g>`; }).join('');
  const height = 170 + Math.ceil(sample.length / 10) * 88;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1168 ${height}"><rect width="1168" height="${height}" fill="${palette.ivory}"/><image href="app-mark.svg" x="24" y="24" width="76" height="76"/><text x="120" y="58" font-size="28" fill="${palette.ink}" font-family="Georgia,serif">Theme B · Personal Collection</text><text x="120" y="85" font-size="14" fill="${palette.sageDark}" font-family="system-ui">Warm ivory · sage · paper · ${iconNames.length} functional icons</text>${cards}</svg>\n`;
}
fs.writeFileSync(path.join(ROOT,'preview.svg'), preview());

const scaleNames = ['home','search','favorites','settings','download','zoom-in','panel-left-close','wifi-off'];
const sizes = [14,16,20,24,32,48];
const scaleRows = scaleNames.map((name,r)=>`<text x="20" y="${90+r*72}" fill="${palette.ink}" font-family="system-ui" font-size="13">${name}</text>`+sizes.map((s,c)=>`<g transform="translate(${180+c*110} ${66+r*72})"><rect width="64" height="56" rx="10" fill="#fffaf0" stroke="${palette.line}"/><image href="icons/${name}.svg" x="${(64-s)/2}" y="${(56-s)/2}" width="${s}" height="${s}"/></g>`).join('')).join('');
fs.writeFileSync(path.join(ROOT,'scale-preview.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 680"><rect width="880" height="680" fill="${palette.ivory}"/><text x="20" y="36" font-size="23" fill="${palette.ink}" font-family="Georgia,serif">Theme B scale legibility</text>${sizes.map((s,c)=>`<text x="${212+c*110}" y="58" text-anchor="middle" fill="${palette.sageDark}" font-family="system-ui" font-size="12">${s}px</text>`).join('')}${scaleRows}</svg>\n`);

const manifest = {
  id: 'phase21-theme-b', name: '柔和个人收藏馆', version: 1,
  generatedAt: new Date().toISOString(), sourceIconCount: Object.keys(parsed.icons).length,
  functionalIconCount: iconNames.length, conceptKeysMerged: 16,
  extraFutureKeys: Object.keys(future).filter(k => !['panel-left-close','panel-left-open','panel-right-close','panel-right-open','resource-package','viewer-internal','open-system','grid-view','list-view','filter','sort','drive-online','drive-offline','details','fullscreen','more-horizontal'].includes(k)),
  assets: { logos: ['logo.svg','app-mark.svg'], emptyStates: emptySpecs.map(x=>`empty-states/${x[0]}.svg`), covers: coverSpecs.map(x=>`covers/${x[0]}.svg`), decor: Object.keys(decor).map(x=>`decor/${x}.svg`), previews:['preview.svg','scale-preview.svg'] },
  constraints: { functionalViewBox:'0 0 24 24', testedSizes:[14,16,20,24,32,48], transparentFunctionalBackground:true, minimumStrokeWidth:1.75 }
};
fs.writeFileSync(path.join(ROOT,'manifest.json'), JSON.stringify(manifest,null,2)+'\n');
fs.writeFileSync(path.join(ROOT,'README.md'), `# Phase 21 · Theme B\n\n柔和个人收藏馆的代码原生 SVG 资产包。功能图标使用 24×24 viewBox、1.75px 圆角描边和透明背景；在 14px 下不加入叶片、纸纹等装饰细节。\n\n- 功能图标：${iconNames.length} 枚（源系统 ${Object.keys(parsed.icons).length} 枚，另含未来键；重名键以 B 主题版本覆盖）\n- 品牌资产：2 枚\n- 空状态：6 枚\n- 默认封面：10 枚（640×880）\n- 装饰与纹理：8 枚\n- 预览：preview.svg、scale-preview.svg\n\n## 缩放\n\nSVG 可直接用于 14/16/20/24/32/48px。14–20px 建议整像素尺寸并避免额外 CSS 滤镜；32px 以上可搭配 decor 目录的纸张/叶片资产，但不要把装饰注入功能图标。\n\n## 生成\n\n运行 \`node generate-assets.js\`。脚本只写当前 B 主题目录；读取源 icon-data.json 时会在内存中容错修复损坏的 aria 文案及跨行路径，不修改源文件。\n`);

console.log(JSON.stringify({source:Object.keys(parsed.icons).length,functional:iconNames.length,empty:emptySpecs.length,covers:coverSpecs.length,decor:Object.keys(decor).length},null,2));
