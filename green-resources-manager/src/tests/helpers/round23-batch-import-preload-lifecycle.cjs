'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const PROJECT_ROOT = path.resolve(__dirname, '../../..')
const PRELOAD_PATH = path.join(PROJECT_ROOT, 'scripts', 'round23-batch-import-dialog-fixture-preload.cjs')
const DRIVER_PATH = path.join(PROJECT_ROOT, 'scripts', 'round23-batch-import-cdp-runtime-driver.cjs')
const ELECTRON_PATH = path.join(PROJECT_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const ELECTRON_PACKAGE_PATH = path.join(PROJECT_ROOT, 'node_modules', 'electron', 'package.json')
const OWNER_MARKER = '.grm-r25-preload-lifecycle-owner.json'
const R8_OWNER_MARKER = '.grm-batch-import-cdp-r8-owner.json'
const R8_OWNER_SCOPE = 'green-resources-manager/round23/batch-import-cdp-r8'
const PROBE_OWNER_SCOPE = 'green-resources-manager/round23/batch-import-preload-lifecycle-r25'
const FLAG_ENV = 'GRM_BATCH_IMPORT_CDP_HARNESS_R8'
const FIXTURE_ENV = 'GRM_BATCH_IMPORT_FIXTURE_DIR'
const TEMP_DATA_ENV = 'GRM_TEMP_DATA_ROOT'
const DIALOG_TITLE = '选择导入文件夹'

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase()
}

function removeInheritedTaskEnvironment(env) {
  for (const key of Object.keys(env)) {
    if (key === 'NODE_OPTIONS' || key.startsWith('GRM_') || key.startsWith('ELECTRON_')) delete env[key]
  }
  return env
}

function createOwnedRoots() {
  const tempDirectory = fs.realpathSync(os.tmpdir())
  const root = fs.mkdtempSync(path.join(tempDirectory, 'grm-r25-preload-lifecycle-'))
  const runId = crypto.randomUUID()
  const roots = {
    root,
    runId,
    dataRoot: path.join(root, 'data'),
    fixtureDir: path.join(root, 'data', 'fixture'),
    profileRoot: path.join(root, 'profile'),
    appRoot: path.join(root, 'app'),
    resultFile: path.join(root, 'result.json'),
  }
  fs.mkdirSync(roots.dataRoot)
  fs.mkdirSync(roots.fixtureDir)
  fs.mkdirSync(roots.profileRoot)
  fs.mkdirSync(roots.appRoot)
  fs.writeFileSync(path.join(roots.fixtureDir, 'owned-fixture.txt'), 'R25 isolated Electron fixture\n', { flag: 'wx' })
  fs.writeFileSync(path.join(roots.dataRoot, R8_OWNER_MARKER), JSON.stringify({
    scope: R8_OWNER_SCOPE,
    version: 1,
    runId,
    tempRoot: roots.root,
    dataRoot: roots.dataRoot,
    fixtureDir: roots.fixtureDir,
  }), { flag: 'wx' })
  fs.writeFileSync(path.join(roots.root, OWNER_MARKER), JSON.stringify({
    scope: PROBE_OWNER_SCOPE,
    version: 1,
    runId,
    root: roots.root,
    projectRoot: PROJECT_ROOT,
  }), { flag: 'wx' })
  fs.writeFileSync(path.join(roots.appRoot, 'package.json'), JSON.stringify({
    name: 'grm-r25-preload-lifecycle-probe',
    version: '1.0.0',
    private: true,
    main: 'main.cjs',
  }), { flag: 'wx' })
  fs.writeFileSync(path.join(roots.appRoot, 'main.cjs'), '', { flag: 'wx' })
  return roots
}

function assertOwnedRoot(roots) {
  const tempDirectory = fs.realpathSync(os.tmpdir())
  const rootStat = fs.lstatSync(roots.root)
  assert.equal(rootStat.isSymbolicLink(), false, 'probe root must not be a symbolic link')
  assert.equal(rootStat.isDirectory(), true, 'probe root must be a directory')
  const rootReal = fs.realpathSync(roots.root)
  const relative = path.relative(tempDirectory, rootReal)
  assert.notEqual(relative, '', 'probe root must not be the OS temp directory')
  assert.notEqual(relative, '..', 'probe root must be below the OS temp directory')
  assert.equal(relative.startsWith('..' + path.sep), false, 'probe root must remain below the OS temp directory')
  assert.equal(path.isAbsolute(relative), false, 'probe root must remain below the OS temp directory')
  const markerPath = path.join(rootReal, OWNER_MARKER)
  const markerStat = fs.lstatSync(markerPath)
  assert.equal(markerStat.isSymbolicLink(), false, 'probe owner marker must not be a symbolic link')
  assert.equal(markerStat.isFile(), true, 'probe owner marker must be a regular file')
  const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'))
  assert.equal(marker.scope, PROBE_OWNER_SCOPE)
  assert.equal(marker.version, 1)
  assert.equal(marker.runId, roots.runId)
  assert.equal(path.resolve(marker.root), path.resolve(roots.root))
}

function assertApprovedFixture(roots) {
  const preload = require(PRELOAD_PATH)
  const activation = preload.resolveFixtureDirectory({
    processType: 'browser',
    env: { [FLAG_ENV]: '1', [FIXTURE_ENV]: roots.fixtureDir, [TEMP_DATA_ENV]: roots.dataRoot },
  })
  assert.equal(activation.mode, 'ready', 'isolated fixture paths must satisfy the existing R8 owner contract')
  assert.equal(path.resolve(activation.fixturePath), path.resolve(roots.fixtureDir))
}

function renderMainEntry() {
  return [
    "'use strict'",
    "const assert = require('node:assert/strict')",
    "const fs = require('node:fs')",
    "const electron = require('electron')",
    "const preload = require(process.env.GRM_R25_PRELOAD_PATH)",
    'const stateAtEntry = preload.getLifecycleState()',
    'const GRM_R25_FIXTURE_ENV_NAME = process.env.GRM_R25_FIXTURE_ENV_NAME',
    'function finish(result, exitCode) {',
    '  fs.writeFileSync(process.env.GRM_R25_RESULT_FILE, JSON.stringify(result), { flag: \'wx\' })',
    '  if (exitCode === 0) electron.app.quit()\n  else electron.app.exit(exitCode)',
    '}',
    'electron.app.whenReady().then(async () => {',
    '  try {',
    '    const state = preload.getLifecycleState()',
    '    const scenario = process.env.GRM_R25_SCENARIO',
    '    const methodType = typeof (electron.dialog && electron.dialog.showOpenDialog)',
    '    assert.equal(process.type, \'browser\')',
    '    assert.equal(methodType, \'function\', \'Electron dialog method must be available at app readiness\')',
    '    if (scenario === \'flag-off\') {',
    '      assert.equal(stateAtEntry.status, \'disabled\', \'flag-off preload must remain inert at app entry\')',
    '      assert.equal(state.status, \'disabled\', \'flag-off preload must remain inert at app readiness\')',
    '      finish({ scenario, processType: process.type, state: state.status, showOpenDialogType: methodType }, 0)',
    '      return',
    '    }',
    '    assert.equal(stateAtEntry.status, \'installed\', \'fixture hook must install before Electron returns to the first app module\')',
    '    assert.equal(state.status, \'installed\')',
    '    assert.equal(state.processType, \'browser\')',
    '    assert.equal(state.installationPoint, \'electron-module-load\')',
    '    if (scenario === \'success-one-shot\') {',
    '      const args = [{ probeWindow: true }, { title: \'选择导入文件夹\', properties: [\'openDirectory\'] }]',
    '      const first = await electron.dialog.showOpenDialog(args[0], args[1])',
    '      assert.deepEqual(first, { canceled: false, filePaths: [fs.realpathSync(process.env[GRM_R25_FIXTURE_ENV_NAME])] })',
    '      let secondError = \'\'',
    '      try { await electron.dialog.showOpenDialog(args[0], args[1]) } catch (error) { secondError = String(error && error.message || error) }',
    '      assert.match(secondError, /one-shot request already consumed/)',
      '      finish({ scenario, processType: process.type, state: state.status, installationPoint: state.installationPoint, fixturePath: first.filePaths[0], secondError }, 0)',
    '      return',
    '    }',
    '    if (scenario === \'invalid-request\') {',
    '      let requestError = \'\'',
    '      try { await electron.dialog.showOpenDialog({}, { title: \'wrong title\', properties: [\'openDirectory\'] }) } catch (error) { requestError = String(error && error.message || error) }',
    '      assert.match(requestError, /request did not exactly match the owned folder chooser/)',
      '      finish({ scenario, processType: process.type, state: state.status, installationPoint: state.installationPoint, requestError }, 0)',
    '      return',
    '    }',
    '    throw new Error(\'unknown R25 lifecycle scenario\')',
    '  } catch (error) {',
    '    try { finish({ scenario: process.env.GRM_R25_SCENARIO, error: String(error && error.stack || error) }, 1) }',
    '    catch (writeError) { console.error(\'[r25-main-entry] outcome write failed\', writeError) }',
    '  }',
    '})',
    '',
  ].join('\n')
}

function runElectron(roots, scenario, options = {}) {
  const driver = require(DRIVER_PATH)
  const electronPackage = JSON.parse(fs.readFileSync(ELECTRON_PACKAGE_PATH, 'utf8'))
  assert.equal(electronPackage.name, 'electron')
  assert.match(electronPackage.version, /^29\./, 'probe must use the existing project Electron 29')
  assert.equal(fs.statSync(ELECTRON_PATH).isFile(), true)

  fs.writeFileSync(path.join(roots.appRoot, 'main.cjs'), renderMainEntry(), { flag: 'w' })
  const env = removeInheritedTaskEnvironment({ ...process.env })
  env.NODE_OPTIONS = driver.createNodeRequireOption(PRELOAD_PATH)
  env[FLAG_ENV] = scenario === 'flag-off' ? '0' : '1'
  env[FIXTURE_ENV] = roots.fixtureDir
  env[TEMP_DATA_ENV] = roots.dataRoot
  env.GRM_R25_PRELOAD_PATH = PRELOAD_PATH
  env.GRM_R25_RESULT_FILE = roots.resultFile
  env.GRM_R25_SCENARIO = scenario
  env.GRM_R25_FIXTURE_ENV_NAME = FIXTURE_ENV

  const child = spawn(ELECTRON_PATH, ['--user-data-dir=' + roots.profileRoot, roots.appRoot], {
    cwd: roots.appRoot,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => { stdout = (stdout + chunk.toString('utf8')).slice(-16000) })
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString('utf8')).slice(-16000) })

  return new Promise((resolve) => {
    let timedOut = false
    let spawnError = ''
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, options.timeoutMs || 25000)
    child.once('error', (error) => { spawnError = String(error && error.message || error) })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      let pidExited = false
      try { process.kill(child.pid, 0) }
      catch (error) { pidExited = Boolean(error && error.code === 'ESRCH') }
      resolve({
        code,
        signal,
        pid: child.pid,
        pidExited,
        timedOut,
        spawnError,
        stdout,
        stderr,
        electronVersion: electronPackage.version,
        electronSha256: sha256File(ELECTRON_PATH),
      })
    })
  })
}

function removeOwnedRoots(roots) {
  assertOwnedRoot(roots)
  const rootReal = fs.realpathSync(roots.root)
  fs.rmSync(rootReal, { recursive: true, force: false })
  assert.equal(fs.existsSync(roots.root), false, 'owned temporary root must be removed')
}

async function runScenario(scenario) {
  const roots = createOwnedRoots()
  let childExited = false
  try {
    assertApprovedFixture(roots)
    const result = await runElectron(roots, scenario)
    childExited = true
    assert.equal(result.timedOut, false, 'minimal Electron process must exit without timeout')
    assert.equal(result.spawnError, '')
    assert.equal(result.signal, null)
    assert.equal(result.code, 0, 'minimal Electron lifecycle scenario must pass')
    assert.equal(result.pidExited, true, 'Electron process must exit before temporary cleanup')
    const main = JSON.parse(fs.readFileSync(roots.resultFile, 'utf8'))
    assert.equal(main.scenario, scenario)
    assert.equal(main.processType, 'browser')
    removeOwnedRoots(roots)
    return {
      scenario,
      processType: main.processType,
      state: main.state,
      installationPoint: main.installationPoint || 'not-applicable-flag-off',
      exactFixture: scenario === 'success-one-shot' ? path.resolve(main.fixturePath) === path.resolve(roots.fixtureDir) : null,
      secondCallRejected: scenario === 'success-one-shot' ? /one-shot request already consumed/.test(main.secondError) : null,
      invalidRequestRejected: scenario === 'invalid-request' ? /request did not exactly match/.test(main.requestError) : null,
      electronVersion: result.electronVersion,
      electronSha256: result.electronSha256,
      processExited: result.pidExited,
      temporaryRootRemoved: !fs.existsSync(roots.root),
    }
  } finally {
    if (childExited && fs.existsSync(roots.root)) removeOwnedRoots(roots)
    if (!childExited) assertOwnedRoot(roots)
  }
}

async function runGreenProbe() {
  const scenarios = []
  for (const scenario of ['flag-off', 'success-one-shot', 'invalid-request']) scenarios.push(await runScenario(scenario))
  return { status: 'GREEN', scenarios }
}

async function main(argv) {
  assert.deepEqual(argv, ['--green-probe'], 'R25 lifecycle helper accepts only its exact green-probe mode')
  const result = await runGreenProbe()
  process.stdout.write('[r25-preload-lifecycle] ' + JSON.stringify(result) + '\n')
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write('[r25-preload-lifecycle] FAILED ' + String(error && error.stack || error) + '\n')
    process.exitCode = 1
  })
}

module.exports = { runGreenProbe, runScenario }
