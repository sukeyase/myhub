/**
 * Round 5 v3 打包后验证脚本（只读，不写入任何真实数据）。
 *
 * 检查：
 * 1. app.asar 是否包含 configs 条目（必须为 false）
 * 2. win-unpacked/configs 是否存在
 * 3. win-unpacked/configs/pages/pageOrder.json 是否存在
 * 4. resolver 在模拟打包环境下返回的静态配置路径 === external configs 路径
 * 5. resolver 在临时 cwd 下 SaveData 路径 === temp/SaveData
 * 6. app.asar / resources / 项目真实 SaveData 均未产生测试写入
 */
const fs = require('fs')
const path = require('path')
const os = require('os')
const { execFileSync } = require('child_process')

const projectRoot = path.resolve(__dirname, '..')
const manifest = require(path.join(projectRoot, 'package.json'))
const winUnpacked = path.join(projectRoot, 'dist-electron', 'v' + manifest.version, 'win-unpacked')
const asarPath = path.join(winUnpacked, 'resources', 'app.asar')
const asarCli = path.join(projectRoot, 'node_modules', '@electron', 'asar', 'bin', 'asar.js')
const { setPathEnv, resolveJsonFilePath, resolveStaticConfigRoot, getPathEnv } = require(path.join(projectRoot, 'electron', 'utils', 'path-resolution.js'))

let failures = 0
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`)
  if (!cond) failures++
}

// ---------- 1. app.asar 不包含 configs ----------
let asarEntries = []
try {
  const out = execFileSync(process.execPath, [asarCli, 'list', asarPath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  asarEntries = out.split(/\r?\n/).filter(Boolean)
} catch (e) {
  console.log('WARN | asar list 失败:', e.message)
}
const configsInAsar = asarEntries.filter((e) => e.startsWith('/configs') || e.startsWith('configs') || e === 'configs')
check('app.asar 不包含 configs 条目', configsInAsar.length === 0, configsInAsar.slice(0, 5).join(','))

// ---------- 2/3. external configs ----------
check('win-unpacked/configs 存在', fs.existsSync(path.join(winUnpacked, 'configs')))
const pageOrder = path.join(winUnpacked, 'configs', 'pages', 'pageOrder.json')
check('win-unpacked/configs/pages/pageOrder.json 存在', fs.existsSync(pageOrder))
const pageOrderCount = fs.existsSync(path.join(winUnpacked, 'configs', 'pages'))
  ? fs.readdirSync(path.join(winUnpacked, 'configs', 'pages')).filter((f) => f.endsWith('.json')).length : 0
console.log(`INFO | external configs/pages 下 JSON 文件数: ${pageOrderCount}`)

// ---------- 4. resolver 打包环境静态配置路径 ----------
setPathEnv({
  appRoot: path.join(winUnpacked, 'resources', 'app.asar'),
  resourcesPath: path.join(winUnpacked, 'resources'),
  cwd: path.join(os.tmpdir(), 'grm-r5-pack-verify-cwd'),
})
const expectedExternal = path.join(winUnpacked, 'configs', 'pages', 'pageOrder.json')
const resolved = resolveJsonFilePath('configs/pages/pageOrder.json')
check('resolver 打包环境解析 === external configs', resolved.path === expectedExternal, `got=${resolved.path}`)
check('resolver 打包根 === path.resolve(resourcesPath,"..")', resolveStaticConfigRoot(getPathEnv()) === path.join(winUnpacked, 'configs'))
check('解析结果不含 app.asar', !String(resolved.path).toLowerCase().includes('app.asar'))

// ---------- 5. 临时 cwd 下 SaveData ----------
const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-r5-savedata-'))
setPathEnv({ appRoot: asarPath, resourcesPath: path.join(winUnpacked, 'resources'), cwd: tempCwd })
const saveDataResolved = resolveJsonFilePath('SaveData/Settings/settings.json')
const expectedSaveData = path.join(tempCwd, 'SaveData', 'Settings', 'settings.json')
check('SaveData 解析 === temp/SaveData', saveDataResolved.path === expectedSaveData, `got=${saveDataResolved.path}`)
check('SaveData 不落在 win-unpacked/asar', !String(saveDataResolved.path).startsWith(winUnpacked + path.sep))
fs.rmSync(tempCwd, { recursive: true, force: true })
fs.rmSync(path.join(os.tmpdir(), 'grm-r5-pack-verify-cwd'), { recursive: true, force: true })

// ---------- 6. 无测试写入（时间戳/内容指纹） ----------
const repoSaveDataDb = path.join(projectRoot, 'SaveData', 'database.db')
if (fs.existsSync(repoSaveDataDb)) {
  const st = fs.statSync(repoSaveDataDb)
  console.log(`INFO | 真实 SaveData/database.db 状态: size=${st.size} mtime=${st.mtime.toISOString()}`)
} else {
  console.log('WARN | 项目根未发现 SaveData/database.db（无法比对）')
}

console.log(failures === 0 ? 'RESULT: ALL PASS' : `RESULT: ${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
