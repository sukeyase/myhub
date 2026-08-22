const fs=require('fs'),path=require('path');
const root=__dirname, manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
const files=[];(function walk(p){for(const e of fs.readdirSync(p,{withFileTypes:true})){const q=path.join(p,e.name);e.isDirectory()?walk(q):files.push(q)}})(root);
const svgs=files.filter(f=>f.endsWith('.svg'));let invalid=[];
for(const f of svgs){const s=fs.readFileSync(f,'utf8');if(!/^<svg[\s>]/.test(s.trim())||!/<\/svg>\s*$/.test(s)||!/viewBox="[^"]+"/.test(s))invalid.push(path.relative(root,f));}
const expected=manifest.icons.count*2+manifest.emptyStates.length+manifest.covers.length+manifest.decorations.length+manifest.logo.length+manifest.previews.length;
const missing=manifest.raster.filter(f=>!fs.existsSync(path.join(root,f)));
function pngInfo(relativePath){
  const absolutePath=path.join(root,relativePath);
  if(!fs.existsSync(absolutePath))return {path:relativePath,exists:false};
  const bytes=fs.readFileSync(absolutePath);
  const signature='89504e470d0a1a0a';
  if(bytes.length<24||bytes.subarray(0,8).toString('hex')!==signature)return {path:relativePath,exists:true,validPng:false,bytes:bytes.length};
  return {path:relativePath,exists:true,validPng:true,width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),bytes:bytes.length};
}
const raster=manifest.raster.map(pngInfo);
const invalidRaster=raster.filter(item=>!item.exists||!item.validPng||item.width<1||item.height<1).map(item=>item.path);
const report={svgFiles:svgs.length,expectedSvgFiles:expected,iconKeys:manifest.icons.count,iconFiles:manifest.icons.count*2,emptyStates:manifest.emptyStates.length,covers:manifest.covers.length,decorations:manifest.decorations.length,invalidSvg:invalid,rasterFiles:raster.length,raster,missingRaster:missing,invalidRaster,valid:invalid.length===0&&svgs.length===expected&&missing.length===0&&invalidRaster.length===0};
fs.writeFileSync(path.join(root,'validation-report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));if(!report.valid)process.exitCode=1;
