const fs = require('fs');
const path = require('path');

const out = __dirname;
const repo = path.resolve(out, '../../../../');
const iconDataPath = path.join(repo, 'green-resources-manager/src/assets/icons/icon-data.json');
const conceptDir = path.join(repo, 'deepseek-tasks/assets/phase21-icon-concepts');
const mkdir = p => fs.mkdirSync(p, { recursive: true });
const write = (p, s) => { mkdir(path.dirname(p)); fs.writeFileSync(p, s.trim() + '\n'); };
const esc = s => String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
const attrs = a => Object.entries(a || {}).filter(([,v]) => v !== undefined && v !== null).map(([k,v]) => ` ${k}="${esc(v)}"`).join('');
const nodes = ns => ns.map(n => `<${n.tag}${attrs(n.attrs)}${['path','circle','rect','ellipse','line','polyline','polygon'].includes(n.tag) ? '/>' : `></${n.tag}>`}`).join('');
const shell = (body, viewBox='0 0 24 24', extra='') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="none" role="img" ${extra}>${body}</svg>`;
const compactSvg = body => shell(`<g fill="none" stroke="#4b86df" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${body}</g>`);
const decoratedSvg = body => shell(`<defs><linearGradient id="d" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse"><stop stop-color="#5ea6f2"/><stop offset="1" stop-color="#8175df"/></linearGradient></defs><g fill="none" stroke="url(#d)" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${body}</g><path d="M18.1 3.2c1.2-.95 2.35-.62 2.43.57.08 1.18-1.16 1.83-2.43.92-.7-.5-.7-.98 0-1.49Z" fill="#88bdf4"/><path d="M20.5 3.78c1.14-.9 2.25-.58 2.3.6.06 1.13-1.14 1.75-2.3.86-.64-.47-.64-.95 0-1.46Z" fill="#efa9c6"/><circle cx="3.3" cy="19.7" r=".85" fill="#8e79d8"/><path d="M3.3 17.45v4.5M1.05 19.7h4.5" stroke="#8e79d8" stroke-width=".85" opacity=".85"/>`);

const data = JSON.parse(fs.readFileSync(iconDataPath, 'utf8'));
const base = new Map(Object.entries(data.icons).map(([k,v]) => [k, nodes(v.nodes)]));

const future = {
  sidebar:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v16"/>',
  panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M16 4v16"/>',
  menu:'<path d="M4 7h16M4 12h16M4 17h16"/>',
  download:'<path d="M12 3v12m-4-4 4 4 4-4M4 20h16"/>',
  upload:'<path d="M12 16V4m-4 4 4-4 4 4M4 20h16"/>',
  'external-link':'<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/>',
  maximize:'<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  minimize:'<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>',
  'zoom-in':'<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.3 15.3 21 21M10.5 7.5v6M7.5 10.5h6"/>',
  'zoom-out':'<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.3 15.3 21 21M7.5 10.5h6"/>',
  'reset-zoom':'<circle cx="11" cy="11" r="7"/><path d="m16 16 5 5M8 11h6M11 8v6"/><path d="M4 5V2m0 0h3"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
  lock:'<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  'cloud-off':'<path d="M5 5l14 14M7 18H6a4 4 0 0 1-1-7.87A7 7 0 0 1 16.8 8.2 4.5 4.5 0 0 1 20 15.9"/>',
  wifi:'<path d="M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0M9.5 16.5a4 4 0 0 1 5 0M12 20h.01"/>',
  'wifi-off':'<path d="M2 2l20 20M4.5 9.5A14 14 0 0 1 18 7.5M7 14a9 9 0 0 1 6.5-2M10 17a4 4 0 0 1 4.5.5M12 20h.01"/>',
  'device-mobile':'<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  monitor:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  'package-add':'<path d="m4 7 8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10M16 14v5M13.5 16.5h5"/>',
  'package-remove':'<path d="m4 7 8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10M14 16.5h5"/>',
  layers:'<path d="m12 2 9 5-9 5-9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/>'
};
for (const [k,v] of Object.entries(future)) if (!base.has(k)) base.set(k,v);

const conceptNames = ['details','drive-offline','drive-online','filter','fullscreen','grid-view','list-view','more-horizontal','open-system','panel-left-close','panel-left-open','panel-right-close','panel-right-open','resource-package','sort','viewer-internal'];
for (const name of conceptNames) {
  const p = path.join(conceptDir, `${name}.svg`);
  const s = fs.readFileSync(p,'utf8');
  const inner = s.match(/<svg[^>]*>([\s\S]*)<\/svg>/i)?.[1] || '';
  base.set(name, inner.replace(/stroke="currentColor"/g,'stroke="#4b86df"').replace(/stroke-width="1\.8"/g,'stroke-width="1.75"'));
}

for (const [name,body] of base) {
  write(path.join(out,'icons/compact',`${name}.svg`), compactSvg(body));
  write(path.join(out,'icons/decorated',`${name}.svg`), decoratedSvg(body));
}

write(path.join(out,'logo/app-mark.svg'), shell(`<defs><linearGradient id="g" x1="4" y1="3" x2="20" y2="21"><stop stop-color="#68b6f6"/><stop offset="1" stop-color="#8373df"/></linearGradient></defs><path d="M12 6c-2.4-3.2-6.8-3.3-7.5-.3-.6 2.7 2.2 4.4 5.2 3.5C7 11 6 14.1 7.8 15.7c1.9 1.7 4.2-.5 4.2-3.7 0 3.2 2.3 5.4 4.2 3.7C18 14.1 17 11 14.3 9.2c3 .9 5.8-.8 5.2-3.5-.7-3-5.1-2.9-7.5.3Z" fill="url(#g)"/><circle cx="12" cy="9" r="1.5" fill="#f9d6e3"/><path d="M12 13.5 9.4 21M12 13.5l2.6 7.5" stroke="#5b87df" stroke-width="1.4" stroke-linecap="round"/><path d="m19 15 .7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z" fill="#f4b7cf"/>`));

const emptyStates = {
  'no-results':['M76 111c19-43 72-55 105-24 29 27 22 76-12 94-36 19-87-2-93-70Z','M179 158l42 35','M106 114c19-20 50-20 68 0'],
  'empty-library':['M75 73h170v110H75z','M75 73l85 54 85-54','M160 127v56'],
  offline:['M76 167c-39-20-23-77 18-75 12-48 80-52 99-9 43-5 60 57 20 84Z','M74 62l172 135'],
  'import-ready':['M82 77h156v109H82z','M160 45v91m-28-28 28 28 28-28','M111 186v20h98v-20'],
  'no-favorites':['M160 196 96 229l12-71-52-51 72-10 32-65 32 65 72 10-52 51 12 71Z','M130 127h60'],
  error:['M160 37 273 224H47Z','M160 95v62','M160 185h.01']
};
for (const [name,ps] of Object.entries(emptyStates)) write(path.join(out,'empty-states',`${name}.svg`), shell(`<defs><linearGradient id="bg" x1="50" y1="35" x2="270" y2="225"><stop stop-color="#eef8ff"/><stop offset="1" stop-color="#eeeaff"/></linearGradient></defs><rect x="8" y="8" width="304" height="204" rx="40" fill="url(#bg)"/><g fill="none" stroke="#5796e8" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">${ps.map(d=>`<path d="${d}"/>`).join('')}</g><path d="m58 55 6 14 14 6-14 6-6 14-6-14-14-6 14-6z" fill="#e9aeca"/><path d="M267 153c17-15 32-8 29 7-3 14-20 18-29 5-3-4-3-8 0-12Z" fill="#92c5f3" opacity=".8"/>`, '0 0 320 240'));

const coverDefs = {
  game:'<path d="M54 151h132c20 0 31 22 22 39l-15 29c-8 16-31 16-39 0l-8-16H94l-8 16c-8 16-31 16-39 0l-15-29c-9-17 2-39 22-39Z"/><path d="M70 177h30M85 162v30M166 174h.01M184 187h.01"/>',
  software:'<rect x="38" y="80" width="164" height="145" rx="18"/><path d="M38 118h164M83 153l-25 20 25 20M157 153l25 20-25 20"/>',
  manga:'<path d="M52 57h136v210H70c-18 0-28-10-28-28V67c0-6 4-10 10-10Z"/><path d="M70 57v210M95 103h67M95 137h67M95 171h45"/>',
  image:'<rect x="36" y="61" width="168" height="198" rx="20"/><circle cx="84" cy="112" r="16"/><path d="m36 217 54-57 31 33 26-27 57 59"/>',
  video:'<rect x="30" y="88" width="180" height="138" rx="20"/><path d="m102 132 60 32-60 32Z"/><path d="M30 120h180"/>',
  anime:'<rect x="34" y="75" width="172" height="142" rx="20"/><path d="M85 244h70M120 217v27M81 107c11-15 28-22 39-22s28 7 39 22M92 139h.01M148 139h.01M104 168c10 8 22 8 32 0"/>',
  novel:'<path d="M30 72h68c14 0 22 11 22 25v157c0-17-10-27-27-27H30ZM210 72h-68c-14 0-22 11-22 25v157c0-17 10-27 27-27h63Z"/><path d="M54 113h40M54 145h40M146 113h40M146 145h40"/>',
  website:'<circle cx="120" cy="159" r="82"/><path d="M38 159h164M120 77c30 27 42 55 42 82s-12 55-42 82c-30-27-42-55-42-82s12-55 42-82Z"/>',
  audio:'<path d="M95 215V91l96-17v113M95 133l96-17"/><circle cx="67" cy="215" r="28"/><circle cx="163" cy="187" r="28"/>',
  other:'<path d="m120 60 83 48v96l-83 48-83-48v-96Z"/><path d="m37 108 83 48 83-48M120 156v96"/>'
};
for (const [name,body] of Object.entries(coverDefs)) write(path.join(out,'covers',`${name}.svg`), shell(`<defs><linearGradient id="c" x1="20" y1="35" x2="220" y2="300"><stop stop-color="#dff3ff"/><stop offset=".55" stop-color="#cbdffd"/><stop offset="1" stop-color="#e8dcfa"/></linearGradient></defs><rect x="4" y="4" width="232" height="312" rx="34" fill="url(#c)"/><circle cx="196" cy="55" r="25" fill="#fff" opacity=".42"/><g fill="none" stroke="#4d86dc" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">${body}</g><path d="M28 44c10-9 20-5 20 5s-11 14-20 6c-4-4-4-8 0-11Zm21 5c10-9 20-5 20 5S58 68 49 60c-4-4-4-8 0-11Z" fill="#89bff2"/>`, '0 0 240 320'));

const decorations = {
  'bow-small':'<path d="M31 28C18 10 3 14 5 29c2 14 17 15 26 5M33 28c13-18 28-14 26 1-2 14-17 15-26 5"/><circle cx="32" cy="31" r="8"/><path d="m28 38-7 18M36 38l7 18"/>',
  'petal-single':'<path d="M12 51C6 30 18 9 52 6c2 31-15 49-40 45Z"/>',
  'sparkle':'<path d="m32 5 7 20 20 7-20 7-7 20-7-20-20-7 20-7Z"/>',
  'sparkle-cluster':'<path d="m20 8 4 12 12 4-12 4-4 12-4-12-12-4 12-4Zm30 22 3 8 8 3-8 3-3 8-3-8-8-3 8-3Z"/>',
  'divider-stars':'<path d="M5 32h20m14 0h20M32 20l3 9 9 3-9 3-3 9-3-9-9-3 9-3Z"/>',
  'corner-flourish':'<path d="M5 58V22C5 12 12 5 22 5h36M12 43c17-3 26-12 29-29M16 34c10 1 16 7 17 17"/>',
  'sidebar-corner':'<path d="M5 59c8-30 24-46 54-54M8 48c15 0 24 7 27 17M19 35c0-15 7-24 17-29"/>',
  'panel-texture':'<path d="M5 14c18-12 36 12 54 0M5 32c18-12 36 12 54 0M5 50c18-12 36 12 54 0"/>',
  'leaf-spray':'<path d="M7 56c12-23 27-38 50-49M19 43C6 39 5 29 9 20c12 4 17 12 10 23Zm14-14c-2-13 7-19 17-21 2 13-4 20-17 21Z"/>',
  'ribbon-tail':'<path d="M15 7c17 11 17 39 0 50l17-7 17 7c-17-11-17-39 0-50l-17 7Z"/>',
  'dot-field':'<circle cx="10" cy="10" r="2"/><circle cx="30" cy="20" r="1.5"/><circle cx="51" cy="9" r="1"/><circle cx="15" cy="48" r="1"/><circle cx="43" cy="45" r="2"/>',
  'cloud-wisp':'<path d="M5 42c12 0 12-15 24-15 14 0 12 15 28 15M12 22c9 0 9-11 18-11 11 0 10 11 22 11"/>',
  'title-underline':'<path d="M5 32h18m18 0h18M32 25c8 0 8 14 0 14s-8-14 0-14Z"/>',
  'button-glint':'<path d="M8 42c18-3 30-15 36-34M42 43l4 9 9 4-9 4-4 9-4-9-9-4 9-4Z"/>'
};
for (const [name,body] of Object.entries(decorations)) write(path.join(out,'decorations',`${name}.svg`), shell(`<g fill="none" stroke="#6a98e7" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${body}</g>`, '0 0 64 64'));

const names = [...base.keys()].sort();
const cards = names.slice(0,48).map((n,i)=>{const x=30+(i%12)*75,y=90+Math.floor(i/12)*78;return `<g transform="translate(${x} ${y})"><rect width="60" height="60" rx="16" fill="#fff" opacity=".78"/><svg x="14" y="10" width="32" height="32" viewBox="0 0 24 24">${fs.readFileSync(path.join(out,'icons/decorated',`${n}.svg`),'utf8').match(/<svg[^>]*>([\s\S]*)<\/svg>/)[1]}</svg><text x="30" y="54" text-anchor="middle" font-size="7" fill="#3f5f8b">${esc(n)}</text></g>`}).join('');
write(path.join(out,'preview.svg'), shell(`<defs><linearGradient id="p" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#dff4ff"/><stop offset="1" stop-color="#e7dcf8"/></linearGradient></defs><rect width="960" height="430" rx="28" fill="url(#p)"/><text x="32" y="48" font-size="24" font-family="Segoe UI, sans-serif" fill="#31547d">Theme D · Starwish Asset Pack</text><text x="32" y="70" font-size="12" font-family="Segoe UI, sans-serif" fill="#6680a4">decorated icons · first 48 of ${names.length}</text>${cards}`, '0 0 960 430'));

const sizes=[14,16,20,24,32,48];
const scaleCards=sizes.map((s,i)=>`<g transform="translate(${45+i*145} 95)"><rect width="120" height="150" rx="22" fill="#fff" opacity=".8"/><svg x="${60-s/2}" y="${48-s/2}" width="${s}" height="${s}" viewBox="0 0 24 24">${fs.readFileSync(path.join(out,'icons/compact','home.svg'),'utf8').match(/<svg[^>]*>([\s\S]*)<\/svg>/)[1]}</svg><text x="60" y="110" text-anchor="middle" font-size="18" fill="#365d8f">${s}px</text><text x="60" y="132" text-anchor="middle" font-size="10" fill="#7890ad">compact</text></g>`).join('');
write(path.join(out,'scale-preview.svg'), shell(`<rect width="960" height="260" rx="28" fill="#eaf5ff"/><text x="40" y="50" font-size="24" font-family="Segoe UI, sans-serif" fill="#31547d">D icon scale QA</text>${scaleCards}`, '0 0 960 260'));

const manifest = {theme:'d',name:'二次元星愿',version:1,palette:{primary:'#4b86df',secondary:'#8175df',accent:'#efa9c6'},supportedSizes:[14,16,20,24,32,48],icons:{count:names.length,variants:['compact','decorated'],keys:names},logo:['logo/app-mark.svg'],emptyStates:Object.keys(emptyStates).map(n=>`empty-states/${n}.svg`),covers:Object.keys(coverDefs).map(n=>`covers/${n}.svg`),decorations:Object.keys(decorations).map(n=>`decorations/${n}.svg`),raster:['raster/widescreen-background.png','raster/right-character-panel.png'],previews:['preview.svg','scale-preview.svg']};
write(path.join(out,'manifest.json'), JSON.stringify(manifest,null,2));
write(path.join(out,'README.md'), `# D 主题（二次元星愿）资产包\n\n本目录是 Phase 21 的独立设计资产，不会自动修改产品代码。\n\n- 功能图标：${names.length} 个键，每键 compact / decorated 两版，共 ${names.length*2} 个 SVG。\n- compact：14–20px 使用，无装饰噪点；decorated：24–48px 使用，含克制的蝴蝶结与星光。\n- 空状态：${Object.keys(emptyStates).length}；默认封面：${Object.keys(coverDefs).length}；装饰件：${Object.keys(decorations).length}。\n- 所有 SVG 使用 viewBox 与透明背景，测试尺寸为 14 / 16 / 20 / 24 / 32 / 48px。\n- raster 目录中的背景和角色面板不含烘焙文字，仅供个人主题预览与后续接入评估。\n\n## 使用建议\n\n在 100%–200% 页面缩放时优先以 CSS 尺寸渲染 SVG，不要先栅格化。14–20px 使用 compact，24px 以上使用 decorated。背景采用 cover；角色面板采用 contain 并保留安全区。\n\n## 生成与校验\n\n运行 \`node generate-assets.js\` 可重建全部代码原生资产；运行 \`node validate-assets.js\` 可进行 XML、清单和数量校验。\n`);
console.log(JSON.stringify({iconKeys:names.length,iconFiles:names.length*2,emptyStates:Object.keys(emptyStates).length,covers:Object.keys(coverDefs).length,decorations:Object.keys(decorations).length},null,2));
