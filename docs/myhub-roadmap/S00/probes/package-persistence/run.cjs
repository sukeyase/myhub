'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { fileURLToPath } = require('node:url')
const { randomUUID } = require('node:crypto')
const { spawn, execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { exercise } = require('./contract.cjs')

class Failed extends Error {}
function check(ok, code) {
  if (!ok) throw new Failed(code)
}

const normalize = value => path.normalize(value).toLowerCase()
const same = (left, right) => normalize(left) === normalize(right)
function inside(parent, target) {
  const relative = path.relative(parent, target)
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

function ordinary(target, directory = false) {
  const info = fs.lstatSync(target)
  return same(fs.realpathSync(target), target) && !info.isSymbolicLink() &&
    (directory ? info.isDirectory() : info.isFile() && info.nlink === 1)
}

function prepare(mode, proposed) {
  check(typeof proposed === 'string' && path.isAbsolute(proposed), 'INVALID_ROOT')
  const root = path.normalize(proposed)
  const temp = fs.realpathSync(os.tmpdir())
  check(same(path.dirname(root), temp) && /^myhub-s00-packaged-[a-f0-9]{32}$/.test(path.basename(root)) &&
    ordinary(root, true), 'INVALID_ROOT')
  const folder = path.join(root, mode)
  check(ordinary(folder, true), 'INVALID_PAYLOAD')
  const binaries = mode === 'installed' ? ['myhub.exe'] :
    fs.readdirSync(folder).filter(name => /^myhub_Portable_[0-9.]+\.exe$/i.test(name))
  check(binaries.length === 1, 'INVALID_PAYLOAD')
  const exe = path.join(folder, binaries[0])
  check(ordinary(exe), 'INVALID_PAYLOAD')
  if (mode === 'installed') {
    check(ordinary(path.join(folder, 'resources'), true) &&
      ordinary(path.join(folder, 'resources/app.asar')), 'INVALID_INSTALLED_ASAR')
  }
  const qa = path.join(root, 'qa-' + mode)
  // Require a fresh directory; a failed run is retained, not reused.
  fs.mkdirSync(qa)
  const data = path.join(qa, 'library')
  fs.mkdirSync(data)
  const saveData = path.join(data, 'SaveData')
  const file = path.join(qa, 'synthetic-reading.txt')
  fs.writeFileSync(file, Array.from({ length: 200 }, (_, i) =>
    'Synthetic reading line ' + (i + 1) + '\n').join(''), { flag: 'wx' })
  return { root, folder, exe, qa, data, saveData, file, id: 's00-' + randomUUID() }
}

function childEnvironment(owned, attempt) {
  const env = {}
  for (const name of ['PATH', 'PATHEXT', 'SystemRoot', 'WINDIR', 'ComSpec']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR']) {
    env[name] = path.join(attempt, name.toLowerCase())
    fs.mkdirSync(env[name], { recursive: true })
  }
  env.TMP = env.TMPDIR = env.TEMP
  env.GRM_TEMP_DATA_ROOT = owned.data
  return env
}

function powershell(command) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$ErrorActionPreference="Stop"; ' + command],
  { encoding: 'utf8', windowsHide: true, timeout: 8_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
}

function portRows(port) {
  check(Number.isInteger(port) && port > 0 && port <= 65535, 'INVALID_CDP_PORT')
  const source = powershell('@(Get-NetTCPConnection -State Listen -LocalPort ' + port +
    ' -ErrorAction SilentlyContinue | Select-Object LocalAddress,OwningProcess) | ConvertTo-Json -Compress')
  if (!source) return []
  const parsed = JSON.parse(source)
  return Array.isArray(parsed) ? parsed : [parsed]
}

function lineage(pid, wrapper) {
  check(Number.isInteger(pid) && pid > 0 && Number.isInteger(wrapper) && wrapper > 0, 'INVALID_PROCESS_ID')
  const source = powershell([
    '$chain = @()', '$procId = ' + pid, '$until = ' + wrapper,
    'for ($i = 0; $i -lt 8 -and $procId -gt 0; $i++) {',
    '  $item = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $procId)',
    '  if (!$item) { break }',
    '  $chain += $item | Select-Object ProcessId, ParentProcessId, ExecutablePath, CommandLine, @{Name="Epoch";Expression={([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}}',
    '  if ($procId -eq $until) { break }',
    '  $procId = $item.ParentProcessId',
    '}',
    'ConvertTo-Json -InputObject $chain -Compress',
  ].join('\n'))
  return JSON.parse(source)
}

function verifyListener(rows, child, owned, profile, attempt, started, mode) {
  check(rows.length > 0 && rows.every(row => row.LocalAddress === '127.0.0.1' &&
    row.OwningProcess === rows[0].OwningProcess), 'CDP_NOT_EXCLUSIVELY_LOOPBACK')
  const chain = lineage(rows[0].OwningProcess, child.pid)
  const app = chain[0]
  const wrapper = chain.at(-1)
  const flag = '--user-data-dir=' + profile
  check(app && wrapper?.ProcessId === child.pid && typeof wrapper.ExecutablePath === 'string' &&
    same(wrapper.ExecutablePath, owned.exe) && wrapper.Epoch >= started - 2_000 &&
    app.Epoch >= started - 2_000 && app.CommandLine?.replaceAll(String.fromCharCode(34), '').toLowerCase().includes(flag.toLowerCase()),
  'CDP_PROCESS_NOT_OWNED')
  if (mode === 'installed') {
    check(app.ProcessId === child.pid && same(app.ExecutablePath, owned.exe), 'WRONG_INSTALLED_IMAGE')
  } else {
    check(app.ProcessId !== child.pid && typeof app.ExecutablePath === 'string' &&
      inside(attempt, app.ExecutablePath) && path.basename(app.ExecutablePath).toLowerCase() === 'myhub.exe',
    'WRONG_PORTABLE_PAYLOAD')
  }
  const appFolder = path.dirname(app.ExecutablePath)
  check(ordinary(path.join(appFolder, 'resources'), true) &&
    ordinary(path.join(appFolder, 'resources/app.asar')), 'WRONG_APP_ASAR')
  return { pid: app.ProcessId, epoch: app.Epoch, entry: path.join(appFolder, 'resources/app.asar/dist/index.html') }
}

async function waitFor(checkReady, timeout, stage) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const result = await checkReady()
    if (result) return result
    await delay(200)
  }
  throw new Failed(stage)
}

function openDenyProxy() {
  let rejected = 0
  const server = net.createServer(socket => {
    rejected++
    socket.destroy()
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve({
      port: server.address().port,
      rejected: () => rejected,
      close: () => server.close(),
    }))
  })
}

async function cdpConnect(url) {
  const socket = new WebSocket(url)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close()
      reject(new Failed('CDP_CONNECT_TIMEOUT'))
    }, 5_000)
    socket.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Failed('CDP_CONNECT_FAILED')) }, { once: true })
  })
  let sequence = 0
  const pending = new Map()
  socket.addEventListener('message', event => {
    const reply = JSON.parse(event.data)
    const request = pending.get(reply.id)
    if (!request) return
    pending.delete(reply.id)
    clearTimeout(request.timer)
    if (reply.error) request.reject(new Failed('CDP_COMMAND_FAILED'))
    else request.resolve(reply.result)
  })
  socket.addEventListener('close', () => {
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(new Failed('CDP_DISCONNECTED'))
    }
    pending.clear()
  })
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Failed('CDP_TIMEOUT'))
      }, 15_000)
      pending.set(id, { timer, resolve, reject })
      socket.send(JSON.stringify({ id, method, params }))
    })
  }
  await send('Network.enable')
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*', 'ftp://*'] })
  return { send, close: () => socket.close() }
}

async function renderer(port, app) {
  const response = await fetch('http://127.0.0.1:' + port + '/json/list', {
    redirect: 'error', signal: AbortSignal.timeout(5_000),
  })
  check(response.ok, 'CDP_DISCOVERY_FAILED')
  const targets = await response.json()
  const candidates = targets.filter(target => {
    if (target.type !== 'page' || !target.url?.startsWith('file:')) return false
    try {
      return same(fileURLToPath(target.url), app.entry)
    } catch {
      return false
    }
  })
  if (candidates.length === 0) return null
  check(candidates.length === 1, 'CDP_AMBIGUOUS_APP_PAGE')
  const url = new URL(candidates[0].webSocketDebuggerUrl)
  check(url.protocol === 'ws:' && url.hostname === '127.0.0.1' && Number(url.port) === port &&
    !url.username && !url.password && /^\/devtools\/page\/[a-z0-9]+$/i.test(url.pathname), 'CDP_TARGET_NOT_OWNED')
  return cdpConnect(url)
}

const invariantCodes = new Set([
  'WRONG_LIBRARY', 'QUIT_PREFERENCE_FAILED', 'PAGE_READ_FAILED', 'WRONG_INITIAL_STATE',
  'ENTRY_WRITE_FAILED', 'PAGE_MEMBERSHIP_FAILED', 'FAVORITE_WRITE_FAILED', 'COVER_WRITE_FAILED',
  'READ_SOURCE_MISMATCH', 'READ_SESSION_FAILED', 'OLD_PROGRESS_MISMATCH', 'PROGRESS_WRITE_FAILED',
  'ENTRY_MISMATCH', 'FAVORITE_MISMATCH', 'COVER_REFERENCE_MISMATCH', 'COVER_DECODE_FAILED', 'PROGRESS_MISMATCH',
])

async function invoke(cdp, params) {
  const result = await cdp.send('Runtime.evaluate', {
    expression: '(' + exercise.toString() + ')(' + JSON.stringify(params) + ')',
    awaitPromise: true, returnByValue: true,
  })
  if (result.exceptionDetails) throw new Failed('RENDERER_EXCEPTION')
  const value = result.result?.value
  check(value?.ok === true, invariantCodes.has(value?.code) ? value.code : 'IPC_ASSERTION_FAILED')
  return value
}

function exited(pid) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error.code === 'ESRCH'
  }
}

function observeAppExit(app) {
  const notice = { code: null, finished: false }
  const command = [
    '$ErrorActionPreference = "Stop"',
    '$product = Get-Process -Id ' + app.pid,
    '$epoch = ([DateTimeOffset]$product.StartTime).ToUnixTimeMilliseconds()',
    'if ([Math]::Abs($epoch - ' + app.epoch + ') -gt 1000) { exit 2 }',
    '$null = $product.Handle',
    '[Console]::WriteLine("OWNED")',
    'if (!$product.WaitForExit(180000)) { exit 3 }',
    '[Console]::WriteLine($product.ExitCode)',
  ].join('; ')
  const observer = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
  })
  let result = ''
  observer.stdout.on('data', chunk => {
    result = (result + chunk).slice(0, 100)
    if (result.startsWith('OWNED\r\n') || result.startsWith('OWNED\n')) notice.attached = true
  })
  observer.once('close', code => {
    const [, appExit] = result.trim().split(/\r?\n/)
    if (code === 0 && /^-?\d+$/.test(appExit ?? '')) notice.code = Number(appExit)
    notice.finished = true
  })
  observer.once('error', () => { notice.finished = true })
  notice.release = () => {
    if (notice.finished) return
    observer.stdout.destroy()
    observer.unref()
  }
  return notice
}

async function oneLaunch(owned, mode, index, previousCover, proxy) {
  const attempt = path.join(owned.qa, 'launch-' + index)
  const profile = path.join(attempt, 'chromium')
  fs.mkdirSync(profile, { recursive: true })
  const env = childEnvironment(owned, attempt)
  const started = Date.now()
  const child = spawn(owned.exe, [
    '--user-data-dir=' + profile,
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    '--disable-background-networking', '--disable-component-update', '--disable-domain-reliability',
    '--disable-sync', '--disable-quic', '--dns-prefetch-disable', '--no-pings',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--proxy-server=http://127.0.0.1:' + proxy.port, '--proxy-bypass-list=<-loopback>',
  ], { cwd: owned.folder, env, stdio: 'ignore', windowsHide: true })

  let exit
  child.once('error', () => { exit = { error: true } })
  child.once('exit', (code, signal) => { exit = { code, signal } })
  let cdp
  let port
  let app
  let observer
  let confirmedRoot = false
  const fixed = { id: owned.id, saveData: owned.saveData, file: owned.file }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort')
    port = await waitFor(() => {
      check(!exit, 'PRODUCT_EXITED_BEFORE_ATTACH')
      if (!fs.existsSync(portFile)) return null
      check(ordinary(portFile), 'INVALID_CDP_FILE')
      const [value] = fs.readFileSync(portFile, 'utf8').split(/\r?\n/)
      return /^\d+$/.test(value) ? Number(value) : null
    }, 35_000, 'CDP_PORT_FILE_TIMEOUT')
    const rows = await waitFor(() => {
      check(!exit, 'PRODUCT_EXITED_BEFORE_ATTACH')
      const found = portRows(port)
      return found.length > 0 ? found : null
    }, 10_000, 'CDP_LISTENER_TIMEOUT')
    app = verifyListener(rows, child, owned, profile, attempt, started, mode)
    observer = observeAppExit(app)
    await waitFor(() => observer.attached, 7_000, 'PROCESS_OBSERVER_NOT_ATTACHED')
    cdp = await waitFor(() => renderer(port, app), 25_000, 'PRODUCT_ENTRY_TIMEOUT')
    await waitFor(async () => {
      const result = await cdp.send('Runtime.evaluate', {
        expression: "Boolean(document.querySelector('.grm-desktop-frame__main-surface')?.getClientRects().length && window.electronAPI?.getSaveDataDirectory)",
        returnByValue: true,
      })
      return result.result?.value === true
    }, 25_000, 'PRODUCT_SHELL_NOT_READY')
    await invoke(cdp, { ...fixed, operation: 'root' })
    check(ordinary(owned.saveData, true) && ordinary(path.join(owned.saveData, 'database.db')) &&
      ordinary(owned.file), 'ISOLATED_FILES_NOT_VERIFIED')
    confirmedRoot = true

    const evidence = []
    let coverFile = previousCover
    if (index > 1) {
      evidence.push((await invoke(cdp, { ...fixed, operation: 'verify', generation: index - 1, coverFile })).counts)
    }
    if (index < 3) {
      const newRecord = await invoke(cdp, { ...fixed, operation: 'write', generation: index, coverFile })
      coverFile = newRecord.coverFile
      evidence.push((await invoke(cdp, { ...fixed, operation: 'verify', generation: index, coverFile })).counts)
    }
    await invoke(cdp, { ...fixed, operation: 'quit' })
    cdp.close()
    await waitFor(() => exit && observer.finished && exited(app.pid), 25_000, 'PRODUCT_DID_NOT_EXIT')
    check(exit.code === 0 && observer.code === 0 && !exit.signal && portRows(port).length === 0, 'PRODUCT_EXIT_WITNESS_FAILED')
    fs.writeFileSync(path.join(attempt, 'result.json'), JSON.stringify({
      round: index, evidence, orderlyExit: true, isolatedRoot: true,
    }) + '\n', { flag: 'wx' })
    return { coverFile, evidence }
  } catch (error) {
    if (cdp && confirmedRoot && !exit) {
      try {
        await invoke(cdp, { ...fixed, operation: 'quit' })
      } catch {
        // The original failure is kept; process ownership remains available.
      }
    }
    cdp?.close()
    const code = error instanceof Failed ? error.message : 'PERSISTENCE_PROBE_ERROR'
    fs.writeFileSync(path.join(attempt, 'failure.json'), JSON.stringify({
      stage: code, round: index, isolatedRoot: confirmedRoot, launchedPid: child.pid ?? null,
      provedAppPid: app?.pid ?? null,
    }) + '\n', { flag: 'wx' })
    observer?.release()
    child.unref()
    throw new Failed(code)
  }
}

async function main(args) {
  check(process.platform === 'win32' && process.versions.node.split('.')[0] === '24', 'WINDOWS_NODE_24_REQUIRED')
  check(args.length === 2 && ['installed', 'portable'].includes(args[0]), 'USAGE')
  const [mode, root] = args
  const owned = prepare(mode, root)
  const proxy = await openDenyProxy()
  try {
    const rounds = []
    let cover
    for (let index = 1; index <= 3; index++) {
      const outcome = await oneLaunch(owned, mode, index, cover, proxy)
      cover = outcome.coverFile
      rounds.push({ index, checks: outcome.evidence })
    }
    const report = { mode, launches: 3, restartVerifications: 2, orderlyExits: 3, rejectedProxyConnections: proxy.rejected(), rounds }
    fs.writeFileSync(path.join(owned.qa, 'result.json'), JSON.stringify(report) + '\n', { flag: 'wx' })
    process.stdout.write(JSON.stringify(report) + '\n')
  } finally {
    proxy.close()
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(JSON.stringify({ ok: false, stage: error instanceof Failed ? error.message : 'PERSISTENCE_PROBE_ERROR' }) + '\n')
    process.exitCode = 1
  })
}
