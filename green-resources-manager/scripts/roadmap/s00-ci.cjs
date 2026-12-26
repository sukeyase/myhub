'use strict'

const { spawn } = require('node:child_process')
const { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { isIPv4 } = require('node:net')
const layers = require('../test-layer-contract.cjs')
const { checkWindowsInventory } = require('./windows-artifact-inventory.cjs')

const app = path.resolve(__dirname, '../..')
const repo = path.dirname(app)
const androidProject = path.join(repo, 'mobile-android')
class StageError extends Error {}

const canary = Buffer.from('PRIVATE_CANARY_7429')
const lan = [
  'src/tests/lan-mobile-host.spec.ts',
  'src/tests/lan-visual-and-text-reader.spec.ts',
  'src/tests/s00-lan-lifecycle.spec.ts',
]
const historicalPrerequisites = [
  'tools/current-ui-geometry-inspect-20261004.cjs',
  'results/23-owned-motion-lanes.cjs',
  'results/23-visual-runtime-evidence.cjs',
]

function scanOutput() {
  let tail = Buffer.alloc(0)
  let found = false
  return {
    read(chunk) {
      const data = Buffer.concat([tail, chunk])
      found ||= data.includes(canary)
      tail = Buffer.from(data.subarray(Math.max(0, data.length - canary.length + 1)))
    },
    found: () => found,
  }
}

// The workflow publishes fixed stage labels only. Never print raw child output.
function run(label, command, args, env, { cwd = app, shell = false, onStdout, announce = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd, env, shell, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
    const stdout = scanOutput()
    const stderr = scanOutput()
    child.stdout.on('data', chunk => {
      stdout.read(chunk)
      onStdout?.(chunk)
    })
    child.stderr.on('data', stderr.read)
    child.once('error', () => reject(new StageError(label + ' could not start')))
    child.once('close', (status) => {
      if (stdout.found() || stderr.found()) {
        reject(new StageError(label + ' emitted the privacy sentinel'))
      } else if (status !== 0) {
        reject(new StageError(label + ' failed (exit ' + (status ?? 'signal') + ')'))
      } else {
        if (announce) console.log(label + ' passed')
        resolve()
      }
    })
  })
}

function isolatedEnvironment(root) {
  const env = {}
  for (const key of [
    'PATH', 'PATHEXT', 'SystemRoot', 'WINDIR', 'ComSpec',
    'JAVA_HOME', 'JAVA_HOME_17_X64', 'ANDROID_HOME', 'ANDROID_SDK_ROOT',
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  for (const [key, directory] of Object.entries({
    HOME: 'home',
    USERPROFILE: 'home',
    APPDATA: 'roaming',
    LOCALAPPDATA: 'local',
    XDG_CONFIG_HOME: 'config',
    XDG_DATA_HOME: 'data',
    XDG_CACHE_HOME: 'cache',
    npm_config_cache: 'npm',
    TMP: 'tmp',
    TEMP: 'tmp',
    TMPDIR: 'tmp',
  })) {
    env[key] = path.join(root, directory)
    mkdirSync(env[key], { recursive: true })
  }
  env.CI = 'true'
  env.NO_COLOR = '1'
  return env
}

async function source() {
  const expected = [
    'package-lock.json', '../LICENSE', '../README.md', 'scripts/roadmap/s00-benchmark.cjs',
    ...layers.historical, ...layers.windowsNative, ...layers.artifacts, ...lan,
    ...['portable', 'windows-native', 'historical', 'artifacts'].map(name => 'vitest.' + name + '.config.js'),
  ]
  if (expected.some(relative => !existsSync(path.resolve(app, relative)))) {
    throw new StageError('Repository layout or test layer contract is incomplete')
  }
  if (lan.some(file => layers.historical.includes(file) || layers.windowsNative.includes(file))) {
    throw new StageError('LAN selection overlaps an existing exclusion')
  }
  console.log('Repository layout and test layer paths passed')
  for (const file of ['electron/bootstrap.js', 'electron/preload.js', 'electron/lan/lan-server.js', 'vite.config.js']) {
    await run('Source syntax ' + file, process.execPath, ['--check', file], {})
  }
}

async function sqlite(env, options) {
  await run('Node SQLite ABI and in-memory query', process.execPath, [
    '-e',
    "const db = new (require('better-sqlite3'))(':memory:'); if (db.prepare('SELECT 1 AS ok').get().ok !== 1) process.exitCode = 1; db.close()",
  ], env, options)
}

async function vitest(layer, args, env) {
  await run(layer, process.execPath, [
    path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs'), 'run', ...args,
  ], env)
}

async function androidTools(env, buildApk = false) {
  const name = buildApk ? 'Android APK BLOCKED' : 'Android native NOT RUN'
  if (process.platform !== 'win32') throw new StageError(name + ': requires Windows')
  const powershell = 'pwsh.exe'
  try {
    await run('Android PowerShell version check', powershell, [
      '-NoProfile', '-NonInteractive', '-Command', 'if ($PSVersionTable.PSVersion.Major -lt 7) { exit 1 }',
    ], env, { cwd: androidProject, announce: false })
  } catch {
    throw new StageError(name + ': requires PowerShell 7 or later (pwsh.exe on PATH)')
  }
  const java = (buildApk && env.JAVA_HOME_17_X64) || env.JAVA_HOME
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT
  if (!java || !sdk || ![
    ...['java', 'javac', ...(buildApk ? ['jar', 'keytool'] : [])].map(tool => path.join(java, 'bin', tool + '.exe')),
    path.join(sdk, 'platforms/android-34/android.jar'),
    ...['aapt2.exe', ...(buildApk ? ['d8.bat', 'zipalign.exe', 'apksigner.bat'] : [])]
      .map(tool => path.join(sdk, 'build-tools/34.0.0', tool)),
  ].every(existsSync)) {
    throw new StageError(name + ': requires JDK, Android API 34 and Build Tools 34.0.0')
  }
  return { powershell, java, sdk }
}

async function android(env, root) {
  const { powershell, java, sdk } = await androidTools(env)
  const suites = {
    'collection-reader': [],
    'lan-endpoint': [],
    'landscape-seam': ['-DesktopProjectRoot', app],
    'listing-refresh': [],
    'media-source': ['-AndroidSdk', sdk],
    'playback-history': ['-AndroidSdk', sdk],
    'playback-lifecycle': [],
    'video-gesture-queue': [],
    'visual-reader': ['-AndroidSdk', sdk],
    'whole-frame-theme-art': ['-DesktopProjectRoot', app, '-PreviewOutputDirectory', path.join(root, 'previews')],
  }
  const failures = []
  for (const [suite, extra] of Object.entries(suites)) {
    try {
      await run('Android ' + suite, powershell, [
        '-NoProfile', '-NonInteractive', '-File', path.join(androidProject, 'tests', 'run-' + suite + '-regressions.ps1'),
        '-JavaHome', java, '-WorkDirectory', root, ...extra,
      ], env, { cwd: androidProject })
    } catch (error) {
      failures.push(error.message)
    }
  }
  if (failures.length) throw new StageError(failures.join('\n'))
}

function nonemptyFile(file) {
  if (!existsSync(file)) return false
  const info = lstatSync(file)
  return info.isFile() && info.size > 0
}

async function androidApk(env, root) {
  const script = path.join(androidProject, 'build-apk.ps1')
  if (![script, path.join(app, 'public/app-icon.png'), path.join(app, 'src/assets/icons/icon-data.json')]
    .every(nonemptyFile)) {
    throw new StageError('Android APK BLOCKED: build script or desktop artwork inputs are missing')
  }
  const { powershell, java, sdk } = await androidTools(env, true)
  const output = path.join(root, 'android-apk')
  // The existing builder creates its debug signing key in this fresh output root.
  mkdirSync(output)
  await run('Android APK build and signature verification', powershell, [
    '-NoProfile', '-NonInteractive', '-File', script, '-JavaHome', java, '-AndroidSdk', sdk,
    '-OutputDirectory', output,
  ], env, { cwd: androidProject, announce: false })
  const builds = readdirSync(output, { withFileTypes: true }).filter(entry => entry.isDirectory())
  if (builds.length !== 1 ||
      !nonemptyFile(path.join(output, builds[0].name, 'myhub-mobile-0.1.0.apk')) ||
      !nonemptyFile(path.join(output, 'myhub-mobile-debug.jks'))) {
    throw new StageError('Android APK build output contract failed')
  }
  console.log('Android APK build and signature verification passed')
}

function windowsArtifacts() {
  if (process.platform !== 'win32') throw new StageError('Windows artifacts BLOCKED: requires Windows')
  const { version, build: { productName } } = require(path.join(app, 'package.json'))
  const directory = path.join(app, 'dist-electron', 'v' + version, 'win-unpacked')
  const archive = path.join(directory, 'resources', 'app.asar')
  const required = [productName + '.exe', 'LICENSE.application.txt', 'NOTICE.md', 'resources/app.asar',
    'resources/game-process-tracker/GrmGameProcessTracker.exe', 'configs/pages/pageOrder.json']
  if (!required.every(file => nonemptyFile(path.join(directory, file)))) {
    throw new StageError('Windows artifacts BLOCKED: a complete prepared win-unpacked package is required')
  }
  const expectedRoot = path.join(realpathSync(app), path.relative(app, directory))
  if (!required.every(file => realpathSync(path.join(directory, file)) === path.join(expectedRoot, file))) {
    throw new StageError('Windows artifacts BLOCKED: package inputs must be local regular files')
  }
  let asar
  try {
    asar = require('@electron/asar')
  } catch {
    throw new StageError('Windows artifacts BLOCKED: locked ASAR tooling is missing')
  }
  let entries
  try {
    entries = new Set(asar.listPackage(archive).map(file => file.replaceAll('\\', '/').replace(/^\/+/, '')))
  } catch {
    throw new StageError('Windows artifact ASAR inspection failed')
  }
  if (['electron/bootstrap.js', 'dist/index.html', 'dist/pet.html', 'dist/html/video-player.html']
    .some(file => !entries.has(file)) || [...entries].some(file => /^(configs|savedata|backups)(\/|$)/i.test(file))) {
    throw new StageError('Windows artifact ASAR contents failed')
  }
  const configs = path.join(directory, 'configs')
  const configEntries = readdirSync(configs, { recursive: true, withFileTypes: true })
  if (configEntries.some(entry => entry.isSymbolicLink() || /\.backup(?:\.|$)/i.test(entry.name))) {
    throw new StageError('Windows artifact external configuration filter failed')
  }
  const inventoryError = checkWindowsInventory({ directory, expectedRoot, asar, archive })
  if (inventoryError) throw new StageError(inventoryError)
  console.log('Windows unpacked artifact contents passed')
}

function isPrivateAddress(value) {
  if (typeof value !== 'string' || !isIPv4(value)) return false
  const [first, second] = value.split('.').map(Number)
  return first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
}

async function verifyLanInterface(env) {
  const verifyAdapter = [
    '$ErrorActionPreference = "Stop"',
    '$entry = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -eq $env:MYHUB_S00_LAN_ADDRESS -and $_.AddressState -eq "Preferred" })',
    'if ($entry.Count -ne 1) { exit 1 }',
    '$adapter = Get-NetAdapter -InterfaceIndex $entry[0].InterfaceIndex',
    'if ($adapter.Status -ne "Up" -or $adapter.InterfaceDescription -notmatch "^VirtualBox Host-Only (Ethernet )?Adapter( #[0-9]+)?$") { exit 1 }',
    '$routes = @(Get-NetRoute -PolicyStore ActiveStore -InterfaceIndex $adapter.ifIndex)',
    'if (!$routes.Count -or @($routes | Where-Object { $_.DestinationPrefix -in @("0.0.0.0/0", "::/0") -or $_.NextHop -notin @("0.0.0.0", "::") }).Count) { exit 1 }',
    '$ipInterfaces = @(Get-NetIPInterface -InterfaceIndex $adapter.ifIndex)',
    'if (!$ipInterfaces.Count -or @($ipInterfaces | Where-Object { $_.Forwarding -ne "Disabled" }).Count) { exit 1 }',
  ].join('; ')
  await run('Offline VirtualBox host-only adapter gate', 'powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command', verifyAdapter,
  ], env)
  await run('Product first LAN interface gate', process.execPath, ['-e', [
    "const { networkInterfaces } = require('node:os')",
    "const { createLanMobileHost } = require('./electron/lan/lan-server.js')",
    'const address = process.env.MYHUB_S00_LAN_ADDRESS',
    "const matches = Object.entries(networkInterfaces()).filter(([, entries]) => entries.some(entry => !entry.internal && entry.family === 'IPv4' && entry.address === address))",
    'const first = createLanMobileHost({ readLibrary: () => null }).status().interfaces[0]',
    'if (matches.length !== 1 || first?.address !== address || first.name !== matches[0][0]) process.exitCode = 1',
  ].join('\n')], env)
}

function benchmarkSummary(report) {
  if (report?.schemaVersion !== 1 || report.quick !== false || report.rounds !== 30 ||
      report.warmupRounds !== 3 || report.percentileMethod !== 'nearest-rank' ||
      report.datasets?.length !== 2) throw new StageError('Full benchmark result contract failed')
  return [10_000, 100_000].map((resources, index) => {
    const dataset = report.datasets[index]
    if (dataset?.resources !== resources) throw new StageError('Full benchmark scale contract failed')
    const summary = { resources }
    for (const operation of ['coldStartup', 'globalSearch', 'tagFilter']) {
      summary[operation] = {}
      for (const metric of ['durationMs', 'rssBytes', 'heapUsedBytes']) {
        const measurement = dataset[operation]?.[metric]
        const samples = measurement?.samples
        if (!Array.isArray(samples) || samples.length !== 30 ||
            samples.some(value => !Number.isFinite(value) || value < 0)) {
          throw new StageError('Full benchmark sample contract failed')
        }
        const sorted = [...samples].sort((a, b) => a - b)
        if (measurement.p50 !== sorted[14] || measurement.p95 !== sorted[28]) {
          throw new StageError('Full benchmark percentile contract failed')
        }
        summary[operation][metric] = { p50: sorted[14], p95: sorted[28] }
      }
    }
    return summary
  })
}

async function benchmark(env) {
  const chunks = []
  let size = 0
  const maximum = 128 * 1024
  await run('Full benchmark process', process.execPath, [
    path.join(app, 'scripts/roadmap/s00-benchmark.cjs'),
  ], env, {
    announce: false,
    onStdout(chunk) {
      size += chunk.length
      if (size <= maximum) chunks.push(chunk)
    },
  })
  if (size > maximum) throw new StageError('Full benchmark output exceeded its size limit')
  let report
  try {
    report = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new StageError('Full benchmark output was not valid JSON')
  }
  console.log(JSON.stringify({ warmupRounds: 3, rounds: 30, datasets: benchmarkSummary(report) }))
}

async function build(env, root) {
  const output = path.join(root, 'build')
  await run('Vite production build', process.execPath, [
    path.join(app, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', output,
  ], env)
  if (['index.html', 'pet.html', 'html/video-player.html'].some(file => !existsSync(path.join(output, file)))) {
    throw new StageError('Vite build entry points are incomplete')
  }
  console.log('Vite build entry points passed')
  return output
}

async function main(layer) {
  if (layer === 'lan-isolated') console.log('LAN Node ' + process.version)
  if (Number(process.versions.node.split('.')[0]) !== 24) {
    throw new StageError('S00 CI requires Node 24')
  }
  if (layer === 'source') return source()
  if (layer === 'self-test') {
    if (!isPrivateAddress('192.168.56.1') || isPrivateAddress('127.0.0.1') ||
        isPrivateAddress('192.0.2.1') || isPrivateAddress('0.0.0.0')) {
      throw new StageError('LAN address preflight self-test failed')
    }
    const measurement = { samples: Array.from({ length: 30 }, (_, i) => i + 1), p50: 15, p95: 29 }
    const metrics = { durationMs: measurement, rssBytes: measurement, heapUsedBytes: measurement }
    const example = {
      schemaVersion: 1, quick: false, rounds: 30, warmupRounds: 3, percentileMethod: 'nearest-rank',
      datasets: [10_000, 100_000].map(resources => ({
        resources, coldStartup: metrics, globalSearch: metrics, tagFilter: metrics,
      })),
    }
    if (benchmarkSummary(example)[1].tagFilter.durationMs.p95 !== 29) {
      throw new StageError('Full benchmark result self-test failed')
    }
    try {
      benchmarkSummary({ ...example, quick: true })
      throw new StageError('Full benchmark self-test accepted a quick report')
    } catch (error) {
      if (error.message !== 'Full benchmark result contract failed') throw error
    }
    console.log('LAN and benchmark contracts self-test passed')
    const output = scanOutput()
    output.read(canary.subarray(0, 8))
    output.read(canary.subarray(8))
    if (!output.found()) throw new StageError('Split sentinel detection failed')
    try {
      await run('Privacy self-test child', process.execPath, [
        '-e', 'process.stderr.write(Buffer.from(process.argv[1], "hex"))', canary.toString('hex'),
      ], {})
    } catch (error) {
      if (error.message === 'Privacy self-test child emitted the privacy sentinel') {
        console.log('Privacy self-test passed')
        return
      }
      throw error
    }
    throw new StageError('Privacy self-test did not reject child output')
  }
  const supported = [
    'install', 'types', 'build', 'benchmark', 'portable', 'windows-native', 'windows-artifacts',
    'historical', 'artifacts', 'lan-isolated', 'android-native', 'android-apk',
  ]
  if (!supported.includes(layer)) throw new StageError('Select a documented S00 CI layer')
  if (process.env.MYHUB_CI_ISOLATED_CHECKOUT !== '1') {
    throw new StageError('NOT RUN: a disposable clean checkout without personal data is required')
  }
  if (layer === 'lan-isolated' && process.env.MYHUB_CI_NETWORK_ISOLATED !== '1') {
    throw new StageError('LAN NOT RUN: an externally isolated network is required')
  }
  const lanAddress = process.env.MYHUB_S00_LAN_ADDRESS
  if (layer === 'lan-isolated' && (process.platform !== 'win32' || !isPrivateAddress(lanAddress))) {
    throw new StageError('LAN NOT RUN: Windows and a private VirtualBox host-only IPv4 address are required')
  }
  if (layer === 'windows-native' && process.platform !== 'win32') {
    throw new StageError('Windows native NOT RUN: requires Windows')
  }
  if (layer === 'historical' && historicalPrerequisites.some(
    file => !existsSync(path.join(repo, 'deepseek-tasks', file)),
  )) {
    throw new StageError('Historical NOT RUN: original sibling tools/results are missing')
  }
  if (layer === 'artifacts' && !nonemptyFile(path.join(
    repo, 'deepseek-tasks/archive/project-file-optimization-20261002/README.md',
  ))) {
    throw new StageError('Artifacts BLOCKED: the original project-file recovery archive README is missing')
  }

  const root = mkdtempSync(path.join(tmpdir(), 'myhub-s00-ci-'))
  try {
    const env = isolatedEnvironment(root)
    if (layer === 'install') {
      const dependencies = path.join(app, 'node_modules')
      if (existsSync(dependencies) && lstatSync(dependencies).isSymbolicLink()) {
        throw new StageError('Install NOT RUN: node_modules is a link')
      }
      await run('Locked dependency install', 'npm', [
        'ci', '--no-audit', '--no-fund',
      ], env, { shell: process.platform === 'win32' })
    } else if (layer === 'types') {
      await run('TypeScript', process.execPath, [path.join(app, 'node_modules/typescript/bin/tsc'), '--noEmit'], env)
      await run('Renderer TypeScript', process.execPath, [path.join(app, 'node_modules/vue-tsc/bin/vue-tsc.js'), '--noEmit'], env)
    } else if (layer === 'build') {
      await build(env, root)
    } else if (layer === 'benchmark') {
      await sqlite(env, { announce: false })
      await benchmark(env)
    } else if (layer === 'android-native') {
      await android(env, root)
    } else if (layer === 'android-apk') {
      await androidApk(env, root)
    } else if (layer === 'windows-artifacts') {
      windowsArtifacts()
    } else {
      await sqlite(env)
      if (layer === 'portable' || layer === 'artifacts') {
        env.GRM_QA_DIST_ROOT = await build(env, root)
      }
      if (layer === 'portable') {
        console.log('NOT RUN in portable: 6 historical, 5 Windows native, 3 LAN interface specs')
        await vitest(layer, ['--config', 'vitest.portable.config.js', ...lan.flatMap(file => ['--exclude', file])], env)
      } else if (layer === 'lan-isolated') {
        env.MYHUB_S00_LAN_ADDRESS = lanAddress
        for (const spec of lan) {
          await verifyLanInterface(env)
          await vitest(spec, ['--config', 'vitest.portable.config.js', spec], { ...env, MYHUB_S00_LAN: '1' })
        }
      } else {
        await vitest(layer, ['--config', 'vitest.' + layer + '.config.js'], env)
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

main(process.argv[2]).catch(error => {
  // Only deliberately constructed messages can cross the log boundary.
  const message = error instanceof StageError ? error.message : 'S00 CI infrastructure error'
  console.error(message)
  process.exitCode = 1
})
