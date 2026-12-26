#!/usr/bin/env node
'use strict'
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const net = require('net')
const crypto = require('crypto')
const ts = require('typescript')
const { parse: parseVueSfc } = require('@vue/compiler-sfc')
const { parse: parseVueDom } = require('@vue/compiler-dom')
const ROOT = path.resolve(__dirname, '..')
const LAUNCHER = path.join(ROOT, 'scripts', 'electron-dev.cjs')
const WebSocket = require('ws')

const EXPECTED_PHASES = [
  'migration-001-008',
  'three-level-hierarchy',
  'invalid-parent-gates',
  'delete-promotion',
  'move-wide-tree',
  'multi-window-broadcast',
  'responsive-breakpoints',
  'keyboard-accessibility',
]
const REQUIRED_SCREENSHOTS = [
  'screenshot-1440.png',
  'screenshot-800-open.png',
  'screenshot-800-closed.png',
  'screenshot-1100-open.png',
  'screenshot-1100-closed.png',
  'screenshot-tree-expanded.png',
]
const MANAGED_ARTIFACTS = ['results.json'].concat(REQUIRED_SCREENSHOTS)
const FORMAL_ACCEPT_DIR = path.join(ROOT, '..', 'deepseek-tasks', 'results', '23-category-accept-run')

const BATCH_IMPORT_R8_FLAG_ENV = 'GRM_BATCH_IMPORT_CDP_HARNESS_R8'
const BATCH_IMPORT_R8_FIXTURE_ENV = 'GRM_BATCH_IMPORT_FIXTURE_DIR'
const BATCH_IMPORT_R8_OWNER_MARKER = '.grm-batch-import-cdp-r8-owner.json'
const BATCH_IMPORT_R8_OWNER_SCOPE = 'green-resources-manager/round23/batch-import-cdp-r8'
const BATCH_IMPORT_R8_PRELOAD = path.join(ROOT, 'scripts', 'round23-batch-import-dialog-fixture-preload.cjs')
const BATCH_IMPORT_R8_DEV_SERVER_ORIGIN = 'http://localhost:5173'
const BATCH_IMPORT_R8_UI_SOURCE_FILES = Object.freeze([
  'src/App.vue',
  'src/components/app-shell/AppNavMenu.vue',
  'src/components/app-shell/AppSidebar.vue',
  'src/components/app-shell/GlobalBatchImportHost.vue',
])
const BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE = 'src/composables/useBatchImportCoordinator.ts'
const BATCH_IMPORT_R8_ENTRY_SOURCE_FILES = Object.freeze([
  'index.html',
  'src/main.ts',
  'vite.config.js',
])
const BATCH_IMPORT_R8_SOURCE_CONTRACTS = Object.freeze([
  Object.freeze({
    file: 'electron/ipc/dialog-handlers.js',
    contractId: 'main-import-source-selection-token-lifecycle',
    version: 1,
    checks: Object.freeze([
      'input-policy-before-dialog', 'folder-file-dialog-mode', 'cancel-before-token',
      'file-realpath-type-extension', 'sender-bound-token-release',
    ]),
  }),
  Object.freeze({
    file: 'src/components/BatchImportDialog.vue',
    contractId: 'batch-import-dialog-confirm-cancel-state',
    version: 1,
    checks: Object.freeze([
      'modal-root', 'candidate-metadata-confirm-order', 'final-confirm-guards',
      'target-policy-preflight', 'cancel-close-only',
    ]),
  }),
  Object.freeze({
    file: 'scripts/electron-dev.cjs',
    contractId: 'electron-dev-isolated-launcher',
    version: 1,
    checks: Object.freeze([
      'temp-data-before-separator', 'invalid-isolation-before-spawn',
      'electron-run-as-node-cleared', 'owned-session-cleanup',
    ]),
  }),
  Object.freeze({
    file: 'scripts/round23-batch-import-dialog-fixture-preload.cjs',
    contractId: 'r8-fixture-preload-default-off-owned-dialog',
    version: 1,
    checks: Object.freeze([
      'browser-opt-in-default-off', 'owned-data-marker-realpath',
      'exact-folder-dialog-one-shot', 'fail-closed-hook-installation',
    ]),
  }),
  Object.freeze({
    file: 'src/tests/helpers/round23-batch-import-preload-lifecycle.cjs',
    contractId: 'r15-preload-lifecycle-owned-child',
    version: 1,
    checks: Object.freeze([
      'inherited-env-cleared', 'owned-temp-marker', 'fixed-electron-child-profile',
      'child-exit-before-owned-root-cleanup',
    ]),
  }),
])
const BATCH_IMPORT_R8_RUNNER_ANCHOR_LINES = [
  'const BATCH_IMPORT_R8_UI_SOURCE_FILES = Object.freeze([',
  'const BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE =',
  'const BATCH_IMPORT_R8_ENTRY_SOURCE_FILES = Object.freeze([',
  'const BATCH_IMPORT_R8_SOURCE_CONTRACTS = Object.freeze([',
  'const BATCH_IMPORT_R8_CONTROL_CONTRACT =',
  'function readBatchImportR8SourceFile(',
  'function batchImportR8AssertDialogHandlerSource(',
  'function batchImportR8AssertBatchImportDialogSource(',
  'function batchImportR8AssertElectronDevSource(',
  'function batchImportR8AssertFixturePreloadSource(',
  'function batchImportR8AssertPreloadLifecycleSource(',
  'function batchImportR8VerifySourceContracts(',
  'function buildBatchImportR8SourceEvidence(',
  'function verifyBatchImportR8Anchors(',
  'function parseBatchImportR8VueSource(',
  'function parseBatchImportR8HtmlSource(',
  'function parseBatchImportR8TsSource(',
  'function parseBatchImportR8JsSource(',
  'function collectBatchImportR8TemplateElements(',
  'function assertBatchImportR8EntrySourceContract(',
  'function assertBatchImportR8AppHostSourceContract(',
  'function assertBatchImportR8GlobalHostSourceContract(',
  'function assertBatchImportR8CoordinatorSourceContract(',
  'function assertBatchImportR8HtmlEntrySourceContract(',
  'function assertBatchImportR8MainSourceContract(',
  'function assertBatchImportR8ViteSourceContract(',
  'function createBatchImportR8Roots(',
  'function buildBatchImportR8LaunchContract(',
  'function selectUniqueBatchImportR8PageTarget(',
  'async function assertBatchImportR8SelectorState(',
  'async function assertBatchImportR8UniqueEntry(',
  'async function assertBatchImportR8TargetOption(',
  'async function setAndReadBatchImportR8Viewport(',
  'async function runBatchImportR8Sequence(',
  'function registerBatchImportR8OwnedChild(',
  'function cleanupBatchImportR8OwnedChild(',
]
const BATCH_IMPORT_R8_VIEWPORT = Object.freeze({ width: 1100, height: 900, deviceScaleFactor: 1, mobile: false })

// ====================================================================
// 必需 check 清单：每个 phase 的强制检查 ID。finalize 据此计算
// missingChecks / duplicateChecks / unexpectedCheckIds / failedChecksList。
// 不允许"phase 已创建但内部零检查"通过；任一必需检查缺失或重复即失败。
// ====================================================================
const REQUIRED_CHECKS_BY_PHASE = {
  'migration-001-008': [
    'migration008-marker', 'version-advance', 'migrated-categories-count',
  ],
  'three-level-hierarchy': [
    'create-A', 'create-B-parent', 'create-C-parent',
    'ancestors-B', 'ancestors-C',
    'tree-row-A-present', 'tree-row-A-has-toggle', 'tree-expand-A-clicked',
    'tree-row-B-present-after-A', 'tree-expand-B-clicked',
    'tree-A-B-C-all-visible', 'tree-hierarchy-indent',
    'capture-screenshot-tree-expanded',
    'tree-collapse-B-hides-C', 'tree-reexpand-B-shows-C',
    'detail-route-C',
  ],
  'invalid-parent-gates': [
    'system-cannot-be-child', 'custom-cannot-be-child-of-system',
    'self-parent-rejected', 'descendant-as-parent-rejected',
    'depth-exceeded-rejected', 'state-unchanged-after-fail',
    'forged-parent-shape-rejected',
  ],
  'delete-promotion': [
    'delete-succeeds', 'promoted-children-real', 'parent-gone',
    'c1-promoted-root', 'c2-promoted-root', 'grandchild-preserved',
    'c1-version-once', 'c2-version-once', 'grandchild-version-unchanged',
    'stale-version-update-conflict', 'stale-version-move-conflict',
  ],
  'move-wide-tree': [
    'wide-tree-move-succeeds', 'wide-tree-100-move-succeeds',
    'subtree-depth-exceeded-rejected', 'no-db-error-on-wide-tree',
  ],
  // 多窗口阶段：五个检查始终记录。若第二窗口建立失败，相关检查以 false 记录，
  // 绝不停留在 info；检查 = false 即导致 success=false 与非零退出。
  'multi-window-broadcast': [
    'multi-window-both-receive', 'multi-window-broadcast-delivery',
    'main-window-projection-authoritative', 'remaining-window-still-receives',
    'single-window-receives',
  ],
  'responsive-breakpoints': [
    'no-horizontal-scroll-1440', 'three-column-1440', 'left-nav-visible-1440', 'right-rail-visible-1440',
    'capture-screenshot-1440',
    'no-horizontal-scroll-800', 'drawer-open-800', 'capture-screenshot-800-open',
    'drawer-close-800', 'drawer-close-search-focusable-800', 'drawer-close-new-focusable-800',
    'capture-screenshot-800-closed', 'drawer-reopen-800',
    'no-horizontal-scroll-1100', 'drawer-open-1100', 'capture-screenshot-1100-open',
    'drawer-close-1100', 'drawer-close-search-focusable-1100', 'drawer-close-new-focusable-1100',
    'capture-screenshot-1100-closed', 'drawer-reopen-1100',
  ],
  'keyboard-accessibility': [
    'tree-list-role', 'rows-present',
    'tab-focus-identity-changes', 'tab-focus-hits-search', 'tab-focus-hits-new',
    'new-category-programmatic-focusable', 'tab-focus-hits-scope', 'tab-focus-not-in-hidden-drawer',
    'enter-activates-dialog', 'escape-closes-after-enter', 'space-activates-dialog',
    'focus-visible-styled',
  ],
}

function parseArgs(argv) {
  const args = { acceptDir: FORMAL_ACCEPT_DIR, keep: false, selfTest: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--accept-dir' && argv[i + 1]) args.acceptDir = argv[++i]
    else if (a.startsWith('--accept-dir=')) args.acceptDir = a.slice('--accept-dir='.length)
    else if (a === '--keep') args.keep = true
    else if (a === '--self-test-failure-propagation') args.selfTest = 'failure-propagation'
    else if (a === '--self-test-missing-required-check') args.selfTest = 'missing-required-check'
    else if (a === '--self-test-duplicate-check') args.selfTest = 'duplicate-check'
    else if (a === '--self-test-missing-artifact') args.selfTest = 'missing-artifact'
    else if (a === '--self-test-fatal-error') args.selfTest = 'fatal-error'
    else if (a === '--help' || a === '-h') { console.log('usage: node scripts/round23-electron-accept.cjs [--accept-dir <dir>] [--self-test-failure-propagation|--self-test-missing-required-check|--self-test-duplicate-check|--self-test-missing-artifact|--self-test-fatal-error]'); process.exit(0) }
  }
  if (!path.isAbsolute(args.acceptDir)) args.acceptDir = path.resolve(ROOT, args.acceptDir)
  return args
}

function freePort() { return new Promise((resolve, reject) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) }); s.on('error', reject) }) }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }
function fileExistsNonEmpty(f) { try { const st = fs.statSync(f); return st.isFile() && st.size > 0 } catch (_) { return false } }
function getJson(port) { const http = require('http'); return new Promise((resolve, reject) => { const req = http.get('http://127.0.0.1:' + port + '/json', (res) => { let d = ''; res.on('data', (x) => { d += x }); res.on('end', () => { try { resolve(JSON.parse(d)) } catch (e) { reject(new Error('bad json: ' + d.slice(0, 200))) } }) }); req.on('error', reject); req.setTimeout(3000, () => { try { req.destroy(new Error('json timeout')) } catch (_) { reject(new Error('json timeout')) } }) }) }

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map() }
  static async connect(url) {
    const ws = new WebSocket(url)
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
    const cdp = new Cdp(ws)
    ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); if (m.id && cdp.pending.has(m.id)) { const { resolve, reject } = cdp.pending.get(m.id); cdp.pending.delete(m.id); if (m.error) reject(new Error(m.error.message)); else resolve(m.result) } })
    return cdp
  }
  send(method, params = {}, opts = {}) { const id = ++this.id; const timeoutMs = opts && opts.timeout ? opts.timeout : 25000; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); const to = setTimeout(() => { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)) }, timeoutMs); const orig = this.pending.get(id); this.pending.set(id, { resolve: (v) => { clearTimeout(to); orig.resolve(v) }, reject: (v) => { clearTimeout(to); orig.reject(v) } }); this.ws.send(JSON.stringify({ id, method, params })) }) }
  async evaluate(expr) {
    const res = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) throw new Error('eval exception: ' + JSON.stringify(res.exceptionDetails).slice(0, 700))
    return res.result ? res.result.value : undefined
  }
}

function createRecorder(acceptDir, expectedPhases, requiredScreenshots, requiredChecksByPhase) {
  const runId = crypto.randomUUID()
  const generatedAt = new Date().toISOString()
  const results = { info: { runId, generatedAt }, phases: [], summary: null }
  const generatedArtifacts = new Map()
  function phase(name) { const p = { name, checks: [] }; results.phases.push(p); console.log('[accept] START phase: ' + name); return { check(id, detail, pass, evidence) { p.checks.push({ id, detail, pass: !!pass, evidence }) }, info(k, v) { p[k] = v } } }
  function recordArtifact(name, filePath) { const st = fs.statSync(filePath); generatedArtifacts.set(name, { path: filePath, size: st.size, generatedAt: new Date().toISOString(), runId }) }
  function listChecks(phases) { const out = {}; for (const p of phases) out[p.name] = p.checks.map((c) => c.id); return out }
  function finalize() {
    if (results.phases.length) console.log('[accept] finalize phases=', results.phases.length)
    const actualPhases = results.phases.map((p) => p.name)
    let totalChecks = 0, passedChecks = 0, failedChecks = 0; const failedChecksList = []
    for (const p of results.phases) for (const c of p.checks) { totalChecks++; if (c.pass) passedChecks++; else { failedChecks++; failedChecksList.push({ phase: p.name, id: c.id, detail: c.detail, evidence: c.evidence }) } }
    const missingPhases = expectedPhases.filter((name) => !actualPhases.includes(name))
    const missingChecks = {}
    for (const phaseName of Object.keys(requiredChecksByPhase)) {
      const p = results.phases.find((x) => x.name === phaseName)
      const present = new Set((p ? p.checks : []).map((c) => c.id))
      const m = requiredChecksByPhase[phaseName].filter((id) => !present.has(id))
      if (m.length) missingChecks[phaseName] = m
    }
    const duplicateChecks = {}
    for (const p of results.phases) { const seen = new Set(); const dups = new Set(); for (const c of p.checks) { if (seen.has(c.id)) dups.add(c.id); seen.add(c.id) } if (dups.size) duplicateChecks[p.name] = Array.from(dups) }
    const unexpectedCheckIds = {}
    for (const p of results.phases) { const allowed = new Set(requiredChecksByPhase[p.name] || []); const u = p.checks.filter((c) => !allowed.has(c.id)).map((c) => c.id); if (u.length) unexpectedCheckIds[p.name] = u }
    const requiredArtifacts = ['results.json'].concat(requiredScreenshots)
    const missingArtifacts = requiredArtifacts.filter((name) => !generatedArtifacts.has(name) || !fileExistsNonEmpty(generatedArtifacts.get(name).path))
    const generatedThisRun = requiredArtifacts.filter((name) => generatedArtifacts.has(name)).map((name) => ({ name, path: generatedArtifacts.get(name).path, size: generatedArtifacts.get(name).size, generatedAt: generatedArtifacts.get(name).generatedAt, runId: generatedArtifacts.get(name).runId }))
    const fatalError = results.info.fatalError || null
    const tempDataRootCleaned = results.info.tempDataRootCleaned === true
    const zeroCheckPhase = results.phases.filter((p) => p.checks.length === 0 && expectedPhases.includes(p.name)).map((p) => p.name)
    const success = !fatalError && missingPhases.length === 0 && Object.keys(missingChecks).length === 0 && Object.keys(duplicateChecks).length === 0 && Object.keys(unexpectedCheckIds).length === 0 && totalChecks > 0 && failedChecks === 0 && missingArtifacts.length === 0 && tempDataRootCleaned && zeroCheckPhase.length === 0
    results.summary = { expectedPhases, actualPhases, totalChecks, passedChecks, failedChecks, failedChecksList, missingPhases, missingChecks, duplicateChecks, unexpectedCheckIds, zeroCheckPhase, requiredArtifacts, fullyGenerated: generatedThisRun, missingArtifacts, fatalError: fatalError || '', tempDataRootCleaned, success, checksByPhase: listChecks(results.phases) }
    return results.summary
  }
  function save() { fs.mkdirSync(acceptDir, { recursive: true }); const f = path.join(acceptDir, 'results.json'); fs.writeFileSync(f, JSON.stringify(results, null, 2)); if (fileExistsNonEmpty(f)) generatedArtifacts.set('results.json', { path: f, size: fs.statSync(f).size, generatedAt: new Date().toISOString(), runId }) }
  return { results, phase, finalize, save, recordArtifact, setInfo(k, v) { results.info[k] = v }, runId, generatedAt }
}

// 正式运行开始：脚本自行创建 acceptDir，只清除脚本自己管理的已知产物，
// 绝不递归删除 acceptDir、绝不删除未知文件；随后所有截图/结果都走本轮 registry。
function initAcceptDir(acceptDir) {
  fs.mkdirSync(acceptDir, { recursive: true })
  const removed = []
  for (const name of MANAGED_ARTIFACTS) { const f = path.join(acceptDir, name); try { if (fs.existsSync(f)) { fs.unlinkSync(f); removed.push(name) } } catch (_) {} }
  return removed
}

function killTree(pid) { try { spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }) } catch (_) {} }

async function launchElectron(port, tempRoot) {
  const launcherArgs = [LAUNCHER, '--prod', '--temp-data', tempRoot, '--', '--user-data-dir=' + path.join(tempRoot, 'chromium'), '--remote-debugging-port=' + String(port)]
  const child = spawn(process.execPath, launcherArgs, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } })
  const state = { exited: false, exitCode: null, signalCode: null, output: '', error: null }
  child.stdout.on('data', (d) => { state.output += d.toString() })
  child.stderr.on('data', (d) => { state.output += d.toString() })
  child.on('exit', (code, sig) => { state.exited = true; state.exitCode = code; state.signalCode = sig })
  child.on('error', (err) => { state.exited = true; state.error = String(err && err.message || err) })
  return { child, state }
}
async function listTargets(port) { try { const t = await getJson(port); return Array.isArray(t) ? t : [] } catch (_) { return [] } }

async function connectCdp(port, launcher) {
  let page
  for (let i = 0; i < 120; i++) {
    if (launcher.state.exited) { throw new Error('Electron subprocess exited early (code=' + launcher.state.exitCode + ' signal=' + launcher.state.signalCode + ') ' + (launcher.state.error ? launcher.state.error : 'rejecting blind wait')) }
    await sleep(500)
    try {
      const t = await listTargets(port)
      if (Array.isArray(t) && t.length) {
        const pages = t.filter((x) => x.type === 'page')
        page = pages.find((x) => x.url && x.url.indexOf('index.html') !== -1)
        if (page && page.webSocketDebuggerUrl) break
      }
    } catch (_) {}
  }
  if (!page) throw new Error('CDP page target not found for this Electron instance')
  const cdp = await Cdp.connect(page.webSocketDebuggerUrl)
  await cdp.send('Runtime.enable'); await cdp.send('Page.enable')
  return { cdp, pageUrl: page.url, mainWsUrl: page.webSocketDebuggerUrl }
}
function controlledOutput(state) { const lines = String(state.output || '').split(/\r?\n/).filter(Boolean); return lines.slice(-40).join('\n') }

async function navHash(cdp, hash) { await cdp.evaluate(`(() => { window.location.hash = '${hash}'; return true })()`); await sleep(1800) }
async function dismissOverlays(cdp) {
  for (let i = 0; i < 4; i++) {
    const hit = await cdp.evaluate(`(() => { const bs = Array.from(document.querySelectorAll('button,[role=button]')); const km = bs.find(e => /知道了|我知道了|明白|关闭/.test((e.textContent||'').trim())); if (km) { km.click(); return 'km' } const cl = bs.find(e => /^(close|关闭)$/i.test((e.getAttribute('aria-label')||'').trim()) || /^(X|\u2715|\u00d7)$/.test((e.textContent||'').trim())); if (cl) { cl.click(); return 'cl' } return null })()`)
    if (!hit) break
    await sleep(600)
  }
  await sleep(800)
}
async function treeRowState(cdp, id) {
  return await cdp.evaluate(`(() => { const row = document.querySelector('[data-testid=category-tree-row][data-category-id=${JSON.stringify(id)}]'); if (!row) return { found: false, visible: false }; const r = row.getBoundingClientRect(); const toggle = row.querySelector('[data-testid=category-tree-toggle]'); return { found: true, visible: r.width > 0 && r.height > 0, expanded: toggle ? toggle.getAttribute('aria-expanded') : null, hasToggle: !!toggle, left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width) } })()`)
}
async function clickRowToggle(cdp, id) {
  return await cdp.evaluate(`(() => { const row = document.querySelector('[data-testid=category-tree-row][data-category-id=${JSON.stringify(id)}]'); if (!row) return { ok: false, reason: 'row-not-found' }; const tog = row.querySelector('[data-testid=category-tree-toggle]'); if (!tog) return { ok: false, reason: 'no-toggle' }; tog.click(); return { ok: true } })()`)
}
// capture 失败不吞掉：写盘失败或空结果 → 返回 { ok:false, error }，调用方据此记录 failed check。
async function capture(cdp, acceptDir, name) {
  // 高 CPU 负载（如用户游戏并行）下 Page.captureScreenshot 可能间歇性超时或返回空数据；
  // 采用更多重试 + 每次前留白 300ms，使截图对负载更稳。最终失败仍记录 failed check。
  for (let attempt = 0; attempt < 5; attempt++) {
    await sleep(300)
    try {
      const s = await cdp.send('Page.captureScreenshot', { format: 'png' }, { timeout: 90000 })
      if (s && s.data) {
        const f = path.join(acceptDir, name)
        const buf = Buffer.from(s.data, 'base64')
        fs.writeFileSync(f, buf)
        if (buf.length > 0) return { ok: true, path: f, size: buf.length }
      }
    } catch (err) { if (attempt === 4) return { ok: false, error: String(err && err.message || err) } }
    await sleep(1800)
  }
  return { ok: false, error: 'capture gave up for ' + name }
}
// capture 结果助手：写成功 → 记录 artifact + check pass；写失败 → check fail（绝不只打印日志）。
function recArt(p, recorder, checkId, shot) {
  if (shot && shot.ok) { try { recorder.recordArtifact(path.basename(shot.path), shot.path) } catch (_) {} p.check(checkId, 'artifact written non-empty this run', true, shot.path + ' size=' + shot.size) }
  else p.check(checkId, 'artifact write failed this run', false, JSON.stringify(shot || { ok: false, error: 'capture not produced' }))
}
const api = (cdp) => ({
  list: () => cdp.evaluate('window.electronAPI.categoryList()'),
  get: (id) => cdp.evaluate(`window.electronAPI.categoryGet({ categoryId: '${id}' })`),
  create: (p) => cdp.evaluate(`window.electronAPI.categoryCreate(${JSON.stringify(p)})`),
  update: (p) => cdp.evaluate(`window.electronAPI.categoryUpdate(${JSON.stringify(p)})`),
  del: (p) => cdp.evaluate(`window.electronAPI.categoryDelete(${JSON.stringify(p)})`),
  reorder: (p) => cdp.evaluate(`window.electronAPI.categoryReorder(${JSON.stringify(p)})`),
  resetSystem: (p) => cdp.evaluate(`window.electronAPI.categoryResetSystem(${JSON.stringify(p)})`),
})

// 真实 CDP Tab 遍历：有界序列（最多 maxHits），记录稳定身份，焦点循环回起点即停止。
async function tabTraversal(cdp, maxHits) {
  await cdp.evaluate(`(() => { const ae = document.activeElement; if (ae && ae.blur) ae.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); return true })()`)
  await sleep(300)
  async function key(k, code, vk) { await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await sleep(250) }
  const tabLog = []
  const seen = new Set()
  let loopDetected = false
  for (let i = 0; i < maxHits; i++) {
    await key('Tab', 'Tab', 9)
    const active = await cdp.evaluate(`(() => { const el = document.activeElement; if (!el) return null; const r = el.getBoundingClientRect(); const name = (el.getAttribute('aria-label') || (el.getAttribute('title')||'') || (el.textContent||'').trim().slice(0,40) || ''); return { index: ${i + 1}, tag: el.tagName, name, testid: el.getAttribute('data-testid') || '', id: el.id || '', disabled: !!el.disabled, tabindex: el.getAttribute('tabindex') || '', visibleInViewport: r.width > 0 && r.height > 0 && r.top >= 0 && r.top <= window.innerHeight, top: Math.round(r.top) } })()`)
    tabLog.push(active)
    const ident = active ? (active.tag + '|' + (active.testid || active.id || active.name) + '|' + active.tabindex + '|' + (active.disabled ? 'disabled' : '')) : 'NONE'
    if (active) { if (seen.has(ident)) { loopDetected = true; break } seen.add(ident) }
  }
  return { tabLog, loopDetected }
}
// 用真实 CDP Tab 推进到目标（新建分类按钮）并返回是否命中。testExpr 在 activeElement 上下文中求值。
async function tabTo(cdp, testExpr, maxHits) {
  await cdp.evaluate(`(() => { const ae = document.activeElement; if (ae && ae.blur) ae.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); return true })()`)
  await sleep(200)
  async function key(k, code, vk) { await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await sleep(250) }
  for (let i = 0; i < maxHits; i++) {
    await key('Tab', 'Tab', 9)
    const hit = await cdp.evaluate(`(() => { const el = document.activeElement; if (!el) return false; return (${testExpr}); })()`)
    if (hit) return { hit: true, step: i + 1 }
  }
  return { hit: false, step: -1 }
}

const SEL_IS_NEW_CATEGORY = "(el.getAttribute('data-testid') === 'category-create' || /新建分类/.test((el.getAttribute('aria-label')||'') + ' ' + (el.textContent||'').trim()))"

const BATCH_IMPORT_R8_CONTROL_CONTRACT = Object.freeze({
  id: 'round23-batch-import-cdp-harness-r8',
  version: 1,
  entry: {
    selector: 'button[data-nav-action="batch-import"]',
    exactCandidateCount: 1,
    exactVisibleEnabledCount: 1,
    sourceBranches: ['collapsed', 'expanded'],
  },
  selectors: {
    targetDialog: '.batch-import-overlay > .batch-import-content[role="dialog"][aria-modal="true"]',
    targetOption: '.batch-import-overlay .target-page-list > .target-page-item[role="button"]',
    batchDialog: '.batch-import-overlay > .batch-import-content',
    stepBadge: '.batch-import__step-badge-index',
    candidate: '.batch-import__file-list .batch-import__file-item',
    candidateCheckbox: '.batch-import__file-list .batch-import__file-item input[type="checkbox"]',
    confirmPanel: '.batch-import-confirm',
    confirmButton: '.batch-import__button--confirm',
    resultSummary: '.batch-import-result',
  },
  states: { scanning: '2', candidates: '3', metadata: '4', confirm: '5' },
  targetSelection: 'normalized exact text; exactly one enabled option',
  orderedSteps: [
    'unique-page-target', 'fixed-viewport', 'global-import-entry', 'target-category',
    'scan-state', 'candidate-state', 'metadata-state', 'confirm-state',
    'final-confirmation', 'summary-state',
  ],
  viewport: BATCH_IMPORT_R8_VIEWPORT,
  finalConfirmationLimit: 1,
})

function isStrictlyWithinBatchImportR8(parentPath, candidatePath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(candidatePath))
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

function sameBatchImportR8Path(left, right) {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function batchImportR8Realpath(fsImpl, filePath) {
  const realpath = fsImpl.realpathSync && fsImpl.realpathSync.native
    ? fsImpl.realpathSync.native
    : fsImpl.realpathSync
  if (typeof realpath !== 'function') throw new Error('R8 source filesystem must provide realpathSync')
  return path.resolve(realpath(filePath))
}

function batchImportR8IsReparsePoint(stat) {
  if (!stat || typeof stat.isSymbolicLink !== 'function' || stat.isSymbolicLink()) return true
  const attributes = Number(stat.attributes || 0)
  return Number.isInteger(attributes) && (attributes & 0x400) !== 0
}

function readBatchImportR8SourceFile(fsImpl, rootPath, rootRealPath, relativePath, encoding = 'utf8') {
  if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath) ||
      relativePath.split(/[\\/]/).some((part) => !part || part === '.' || part === '..')) {
    throw new Error('R8 source path is not a fixed relative file: ' + String(relativePath))
  }
  const parts = relativePath.split(/[\\/]+/)
  let currentPath = rootPath
  for (let index = 0; index < parts.length; index += 1) {
    currentPath = path.resolve(currentPath, parts[index])
    if (!isStrictlyWithinBatchImportR8(rootPath, currentPath)) throw new Error('R8 source path escaped project root: ' + relativePath)
    let stat
    try { stat = fsImpl.lstatSync(currentPath) }
    catch (error) {
      if (error && error.code === 'ENOENT') throw new Error('R8 source file is missing: ' + relativePath)
      throw error
    }
    if (batchImportR8IsReparsePoint(stat)) throw new Error('R8 source path contains a symlink/reparse point: ' + relativePath)
    const isLast = index === parts.length - 1
    if (isLast ? !stat.isFile() : !stat.isDirectory()) {
      throw new Error('R8 source path component has the wrong file type: ' + relativePath)
    }
    const realPath = batchImportR8Realpath(fsImpl, currentPath)
    if (!isStrictlyWithinBatchImportR8(rootRealPath, realPath) || !sameBatchImportR8Path(realPath, currentPath)) {
      throw new Error('R8 source realpath escaped or redirected: ' + relativePath)
    }
  }
  return fsImpl.readFileSync(currentPath, encoding)
}

function parseBatchImportR8VueSource(relativePath, sourceText) {
  const parsed = parseVueSfc(String(sourceText), { filename: relativePath })
  if (parsed.errors.length) throw new Error('R8 Vue SFC parse failed: ' + relativePath)
  if (!parsed.descriptor.template || !parsed.descriptor.template.ast) throw new Error('R8 Vue SFC template is missing: ' + relativePath)
  const blocks = [parsed.descriptor.script, parsed.descriptor.scriptSetup].filter(Boolean)
  if (!blocks.length) throw new Error('R8 Vue SFC script is missing: ' + relativePath)
  const scripts = blocks.map((block, index) => {
    const sourceFile = ts.createSourceFile(relativePath + '.' + index + '.ts', block.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    if (sourceFile.parseDiagnostics.length) throw new Error('R8 TypeScript source parse failed: ' + relativePath)
    return sourceFile
  })
  return { descriptor: parsed.descriptor, template: parsed.descriptor.template.ast, scripts }
}

function parseBatchImportR8HtmlSource(relativePath, sourceText) {
  const parseErrors = []
  const parsed = parseVueDom(String(sourceText), { filename: relativePath, onError: (error) => parseErrors.push(error) })
  if (parseErrors.length) throw new Error('R8 HTML source parse failed: ' + relativePath)
  return parsed
}

function parseBatchImportR8TsSource(relativePath, sourceText) {
  const sourceFile = ts.createSourceFile(relativePath, String(sourceText), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  if (sourceFile.parseDiagnostics.length) throw new Error('R8 TypeScript source parse failed: ' + relativePath)
  return sourceFile
}

function parseBatchImportR8JsSource(relativePath, sourceText) {
  const sourceFile = ts.createSourceFile(relativePath, String(sourceText), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  if (sourceFile.parseDiagnostics.length) throw new Error('R8 JavaScript source parse failed: ' + relativePath)
  return sourceFile
}

function collectBatchImportR8TemplateElements(rootNode, predicate = () => true) {
  const found = []
  const visit = (node, ancestors) => {
    if (!node || typeof node !== 'object') return
    let nextAncestors = ancestors
    if (node.type === 1) {
      nextAncestors = ancestors.concat(node)
      if (predicate(node, nextAncestors)) found.push({ node, ancestors: nextAncestors })
    }
    if (Array.isArray(node.children)) for (const child of node.children) visit(child, nextAncestors)
    if (Array.isArray(node.branches)) for (const branch of node.branches) visit(branch, nextAncestors)
  }
  visit(rootNode, [])
  return found
}

function batchImportR8TemplateAttribute(node, name) {
  return node && node.props && node.props.find((prop) => prop.type === 6 && prop.name === name) || null
}

function batchImportR8TemplateAttributeValue(node, name) {
  const attribute = batchImportR8TemplateAttribute(node, name)
  return attribute && attribute.value ? attribute.value.content : null
}

function batchImportR8TemplateAttributeValues(node, name) {
  return node && node.props ? node.props.filter((prop) => prop.type === 6 && prop.name === name) : []
}

function batchImportR8TemplateDirective(node, name, argument) {
  return node && node.props && node.props.find((prop) => prop.type === 7 && prop.name === name &&
    (!argument || (prop.arg && prop.arg.type === 4 && prop.arg.content === argument))) || null
}

function batchImportR8ParseExpression(expression, label) {
  const sourceFile = ts.createSourceFile(label + '.ts', 'const __r8Expression = (' + String(expression) + ');', ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  if (sourceFile.parseDiagnostics.length) throw new Error('R8 template expression parse failed: ' + label)
  const statement = sourceFile.statements[0]
  if (!statement || !ts.isVariableStatement(statement)) throw new Error('R8 template expression was not parsed: ' + label)
  const declaration = statement.declarationList.declarations[0]
  if (!declaration || !declaration.initializer) throw new Error('R8 template expression is empty: ' + label)
  let parsed = declaration.initializer
  while (ts.isParenthesizedExpression(parsed)) parsed = parsed.expression
  return parsed
}

function walkBatchImportR8Ts(node, visit) {
  if (!node) return
  visit(node)
  node.forEachChild((child) => walkBatchImportR8Ts(child, visit))
}

function batchImportR8PropertyPath(node) {
  if (!node) return ''
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node)) {
    return batchImportR8PropertyPath(node.expression)
  }
  if (node.kind === ts.SyntaxKind.ThisKeyword) return 'this'
  if (ts.isIdentifier(node)) return node.text
  if (ts.isPropertyAccessExpression(node)) return batchImportR8PropertyPath(node.expression) + '.' + node.name.text
  if (ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression)) {
    return batchImportR8PropertyPath(node.expression) + '.' + node.argumentExpression.text
  }
  return ''
}

function batchImportR8StringLiteral(node, expected) {
  return !!node && ts.isStringLiteralLike(node) && node.text === expected
}

function batchImportR8PropertyEquals(node, objectName, propertyName, literal) {
  return !!node && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    batchImportR8PropertyPath(node.left) === objectName + '.' + propertyName && batchImportR8StringLiteral(node.right, literal)
}

function batchImportR8ContainsPropertyEquals(node, objectName, propertyName, literal) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (batchImportR8PropertyEquals(candidate, objectName, propertyName, literal)) found = true
  })
  return found
}

function batchImportR8FindObjectMembers(objectLiteral, name) {
  if (!objectLiteral || !ts.isObjectLiteralExpression(objectLiteral)) return []
  return objectLiteral.properties.filter((property) => property.name &&
    (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) && property.name.text === name)
}

function batchImportR8ObjectMemberValue(property) {
  if (property && ts.isPropertyAssignment(property)) return property.initializer
  if (property && ts.isShorthandPropertyAssignment(property)) return property.name
  return null
}

function batchImportR8FindTopLevelFunction(scripts, name) {
  const matches = []
  for (const sourceFile of scripts) {
    for (const statement of sourceFile.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name && statement.name.text === name) matches.push(statement)
    }
  }
  return matches
}

function batchImportR8FindVariableDeclaration(scripts, name) {
  const matches = []
  for (const sourceFile of scripts) {
    walkBatchImportR8Ts(sourceFile, (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) matches.push(node)
    })
  }
  return matches
}

function batchImportR8FindTopLevelVariableDeclaration(scripts, name) {
  const matches = []
  for (const sourceFile of scripts) {
    for (const statement of sourceFile.statements) {
      if (!ts.isVariableStatement(statement)) continue
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name) matches.push(declaration)
      }
    }
  }
  return matches
}

function batchImportR8ContainsCall(node, receiverPath, methodName, argumentCheck = () => true) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (!ts.isCallExpression(candidate) || !ts.isPropertyAccessExpression(candidate.expression)) return
    if (candidate.expression.name.text !== methodName || batchImportR8PropertyPath(candidate.expression.expression) !== receiverPath) return
    if (argumentCheck(candidate.arguments)) found = true
  })
  return found
}

function batchImportR8ScriptImport(scripts, localName, moduleName) {
  const matches = []
  for (const sourceFile of scripts) {
    for (const statement of sourceFile.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== moduleName) continue
      const bindings = statement.importClause && statement.importClause.namedBindings
      if (statement.importClause && statement.importClause.name && statement.importClause.name.text === localName) matches.push(statement)
      if (bindings && ts.isNamespaceImport(bindings) && bindings.name.text === localName) matches.push(statement)
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) if ((element.propertyName || element.name).text === localName) matches.push(statement)
      }
    }
  }
  return matches
}

function batchImportR8ExportDefaultObject(scripts, relativePath) {
  const matches = []
  for (const sourceFile of scripts) {
    for (const statement of sourceFile.statements) {
      if (ts.isExportAssignment(statement) && ts.isObjectLiteralExpression(statement.expression)) matches.push(statement.expression)
    }
  }
  if (matches.length !== 1) throw new Error('R8 App must have one default component object: ' + relativePath)
  return matches[0]
}

function batchImportR8HasBatchImportEmit(expression, label) {
  const call = batchImportR8ParseExpression(expression, label)
  return ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === '$emit' &&
    call.arguments.length === 1 && batchImportR8StringLiteral(call.arguments[0], 'batch-import')
}

function batchImportR8TemplateBranch(ancestors, tag, negate) {
  return ancestors.some((node) => {
    if (node.tag !== tag) return false
    const directive = batchImportR8TemplateDirective(node, 'if')
    if (!directive || !directive.exp) return false
    let expression
    try { expression = batchImportR8ParseExpression(directive.exp.content, 'entry branch') }
    catch (_) { return false }
    if (negate) return ts.isPrefixUnaryExpression(expression) && expression.operator === ts.SyntaxKind.ExclamationToken &&
      ts.isIdentifier(expression.operand) && expression.operand.text === 'homeMenuExpanded'
    return ts.isIdentifier(expression) && expression.text === 'homeMenuExpanded'
  })
}

function batchImportR8ContainsAndPair(node, firstCheck, secondCheck) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (!ts.isBinaryExpression(candidate) || candidate.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) return
    if ((firstCheck(candidate.left) && secondCheck(candidate.right)) ||
        (firstCheck(candidate.right) && secondCheck(candidate.left))) found = true
  })
  return found
}

function batchImportR8ContainsOrPair(node, firstCheck, secondCheck) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (!ts.isBinaryExpression(candidate) || candidate.operatorToken.kind !== ts.SyntaxKind.BarBarToken) return
    if ((firstCheck(candidate.left) && secondCheck(candidate.right)) ||
        (firstCheck(candidate.right) && secondCheck(candidate.left))) found = true
  })
  return found
}

function assertBatchImportR8EntrySourceContract(navSource) {
  const template = navSource.template
  const staticEntries = collectBatchImportR8TemplateElements(template, (node) =>
    node.tag === 'button' && batchImportR8TemplateAttribute(node, 'data-nav-action'))
  const boundEntries = collectBatchImportR8TemplateElements(template, (node) =>
    node.tag === 'button' && batchImportR8TemplateDirective(node, 'bind', 'data-nav-action'))
  if (staticEntries.length !== 2 || boundEntries.length !== 1) throw new Error('R8 Nav must declare two branch entries and one guarded global projection site')

  const collapsed = staticEntries.filter(({ ancestors }) => batchImportR8TemplateBranch(ancestors, 'template', true))
  const expanded = staticEntries.filter(({ ancestors }) => batchImportR8TemplateBranch(ancestors, 'aside', false))
  if (collapsed.length !== 1 || expanded.length !== 1 || collapsed[0].node === expanded[0].node) {
    throw new Error('R8 Nav collapsed and expanded entries must be distinct mutually exclusive branches')
  }
  for (const [branch, entry] of [['collapsed', collapsed[0]], ['expanded', expanded[0]]]) {
    if (batchImportR8TemplateAttributeValue(entry.node, 'type') !== 'button' ||
        batchImportR8TemplateAttributeValue(entry.node, 'data-nav-action') !== 'batch-import' ||
        batchImportR8TemplateAttribute(entry.node, 'disabled') || batchImportR8TemplateAttribute(entry.node, 'hidden') ||
        batchImportR8TemplateAttributeValue(entry.node, 'aria-disabled') === 'true' ||
        batchImportR8TemplateDirective(entry.node, 'bind', 'disabled') || batchImportR8TemplateDirective(entry.node, 'bind', 'aria-disabled') ||
        batchImportR8TemplateDirective(entry.node, 'show') ||
        !batchImportR8HasBatchImportEmit(batchImportR8TemplateDirective(entry.node, 'on', 'click')?.exp?.content || '', branch + ' click')) {
      throw new Error('R8 Nav ' + branch + ' entry is not an enabled real batch-import event button')
    }
    const loop = entry.ancestors.some((node) => {
      const directive = batchImportR8TemplateDirective(node, 'for')
      return !!directive && !!directive.exp && /^item\s+in\s+resourceImportItems$/.test(directive.exp.content.trim())
    })
    if (!loop) throw new Error('R8 Nav ' + branch + ' entry is not bound to resource import items')
  }

  const globalEntry = boundEntries[0]
  const boundExpression = batchImportR8ParseExpression(batchImportR8TemplateDirective(globalEntry.node, 'bind', 'data-nav-action').exp.content, 'global action binding')
  const dynamicClick = batchImportR8ParseExpression(batchImportR8TemplateDirective(globalEntry.node, 'on', 'click')?.exp?.content || '', 'global action click')
  const dynamicAllowed = ts.isConditionalExpression(boundExpression) &&
    batchImportR8PropertyEquals(boundExpression.condition, 'item', 'action', 'batch-import') &&
    batchImportR8StringLiteral(boundExpression.whenTrue, 'batch-import') && ts.isIdentifier(boundExpression.whenFalse) && boundExpression.whenFalse.text === 'undefined'
  const clickAllowed = ts.isConditionalExpression(dynamicClick) &&
    batchImportR8PropertyEquals(dynamicClick.condition, 'item', 'action', 'batch-import') &&
    batchImportR8HasBatchImportEmit(dynamicClick.whenTrue.getText(), 'global action click branch')
  const clickFallback = clickAllowed && ts.isCallExpression(dynamicClick.whenFalse) && ts.isIdentifier(dynamicClick.whenFalse.expression) &&
    dynamicClick.whenFalse.expression.text === '$emit' && dynamicClick.whenFalse.arguments.length === 2 &&
    batchImportR8StringLiteral(dynamicClick.whenFalse.arguments[0], 'navigate') &&
    batchImportR8PropertyPath(dynamicClick.whenFalse.arguments[1]) === 'item.id'
  const globalVisibility = globalEntry.ancestors.slice().reverse().map((node) => batchImportR8TemplateDirective(node, 'if')).find(Boolean)
  const globalGuarded = !!globalVisibility && !!globalVisibility.exp && (() => {
    try {
      const expression = batchImportR8ParseExpression(globalVisibility.exp.content, 'global entry visibility')
      let valid = false
      walkBatchImportR8Ts(expression, (node) => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'showGlobalItem' &&
            node.arguments.length === 2 && batchImportR8PropertyPath(node.arguments[0]) === 'group' &&
            batchImportR8PropertyPath(node.arguments[1]) === 'item') valid = true
      })
      return valid
    } catch (_) { return false }
  })()
  const showGlobalItem = batchImportR8FindTopLevelFunction(navSource.scripts, 'showGlobalItem')
  const guardedProjection = showGlobalItem.length === 1 && showGlobalItem[0].body && showGlobalItem[0].body.statements.some((statement) => {
    if (!ts.isIfStatement(statement) || !statement.thenStatement) return false
    const rejectsResourcesImport = batchImportR8ContainsAndPair(
      statement.expression,
      (node) => batchImportR8PropertyEquals(node, 'group', 'key', 'resources'),
      (node) => batchImportR8PropertyEquals(node, 'item', 'action', 'batch-import'),
    )
    const hasReturnFalse = ts.isReturnStatement(statement.thenStatement)
      ? statement.thenStatement.expression && statement.thenStatement.expression.kind === ts.SyntaxKind.FalseKeyword
      : ts.isBlock(statement.thenStatement) && statement.thenStatement.statements.some((child) => ts.isReturnStatement(child) && child.expression && child.expression.kind === ts.SyntaxKind.FalseKeyword)
    return rejectsResourcesImport && hasReturnFalse
  })
  if (!dynamicAllowed || !clickFallback || !globalGuarded || !guardedProjection) {
    throw new Error('R8 Nav global projection must keep the resources batch-import item hidden from duplicate-entry rendering')
  }

  const importItems = batchImportR8FindTopLevelVariableDeclaration(navSource.scripts, 'resourceImportItems')
  if (importItems.length !== 1 || !importItems[0].initializer) throw new Error('R8 Nav must provide one resourceImportItems projection')
  const filtering = []
  walkBatchImportR8Ts(importItems[0].initializer, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== 'filter') return
    const predicate = node.arguments[0]
    if (predicate && ts.isArrowFunction(predicate) && batchImportR8ContainsPropertyEquals(predicate.body, 'item', 'action', 'batch-import')) filtering.push(node)
  })
  if (filtering.length !== 1) throw new Error('R8 Nav resource import projection must filter the actual batch-import action')

  return Object.freeze({
    file: 'src/components/app-shell/AppNavMenu.vue',
    selector: BATCH_IMPORT_R8_CONTROL_CONTRACT.entry.selector,
    sourceCandidateSites: 2,
    branches: Object.freeze([
      Object.freeze({ name: 'collapsed', line: collapsed[0].node.loc.start.line, event: 'batch-import' }),
      Object.freeze({ name: 'expanded', line: expanded[0].node.loc.start.line, event: 'batch-import' }),
    ]),
    guardedGlobalProjection: true,
  })
}

function assertBatchImportR8SidebarSourceContract(sidebarSource) {
  const navImports = batchImportR8ScriptImport(sidebarSource.scripts, 'AppNavMenu', './AppNavMenu.vue')
  const navComponents = collectBatchImportR8TemplateElements(sidebarSource.template, (node) => node.tag === 'AppNavMenu')
  const navEvent = navComponents.length === 1 && batchImportR8TemplateDirective(navComponents[0].node, 'on', 'batch-import')
  const eventGood = !!navEvent && batchImportR8HasBatchImportEmit(navEvent.exp?.content || '', 'sidebar forwarding')
  const emitDeclarations = []
  for (const sourceFile of sidebarSource.scripts) {
    walkBatchImportR8Ts(sourceFile, (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'defineEmits') emitDeclarations.push(node)
    })
  }
  const declaresEvent = emitDeclarations.length === 1 && emitDeclarations[0].typeArguments &&
    emitDeclarations[0].typeArguments.some((typeArgument) => ts.isTypeLiteralNode(typeArgument) &&
      typeArgument.members.some((member) => member.name && ts.isStringLiteralLike(member.name) && member.name.text === 'batch-import'))
  if (navImports.length !== 1 || navComponents.length !== 1 || !eventGood || !declaresEvent) {
    throw new Error('R8 AppSidebar must import AppNavMenu and forward its batch-import event')
  }
  return Object.freeze({ file: 'src/components/app-shell/AppSidebar.vue', child: 'AppNavMenu', event: 'batch-import' })
}

function batchImportR8ObjectMethod(objectLiteral, name) {
  const matches = objectLiteral && ts.isObjectLiteralExpression(objectLiteral)
    ? objectLiteral.properties.filter((property) => ts.isMethodDeclaration(property) && property.name &&
      (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) && property.name.text === name)
    : []
  return matches
}

function batchImportR8HasDirectStatementCall(method, predicate) {
  if (!method || !method.body) return false
  return method.body.statements.some((statement) => {
    if (!ts.isExpressionStatement(statement)) return false
    let expression = statement.expression
    while (ts.isParenthesizedExpression(expression) || ts.isVoidExpression(expression)) expression = expression.expression
    return predicate(expression)
  })
}

function batchImportR8IsHostOpenCall(node) {
  if (!node || !ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) ||
      node.expression.name.text !== 'openBatchImport' || node.arguments.length !== 0) return false
  const hostGetter = node.expression.expression
  if (!ts.isCallExpression(hostGetter) || !ts.isPropertyAccessExpression(hostGetter.expression) ||
      hostGetter.expression.name.text !== 'globalBatchImportHostRef' || hostGetter.arguments.length !== 0 ||
      batchImportR8PropertyPath(hostGetter.expression.expression) !== 'this') return false
  return !!node.expression.questionDotToken || !!hostGetter.questionDotToken
}

function assertBatchImportR8AppHostSourceContract(appSource) {
  const appObject = batchImportR8ExportDefaultObject(appSource.scripts, 'src/App.vue')
  const components = batchImportR8FindObjectMembers(appObject, 'components').map(batchImportR8ObjectMemberValue)
  const registeredSidebarMembers = components.length === 1 && components[0] && ts.isObjectLiteralExpression(components[0])
    ? batchImportR8FindObjectMembers(components[0], 'AppSidebar') : []
  const registeredHostMembers = components.length === 1 && components[0] && ts.isObjectLiteralExpression(components[0])
    ? batchImportR8FindObjectMembers(components[0], 'GlobalBatchImportHost') : []
  const registeredSidebar = registeredSidebarMembers.length === 1 && ts.isIdentifier(batchImportR8ObjectMemberValue(registeredSidebarMembers[0])) &&
    batchImportR8ObjectMemberValue(registeredSidebarMembers[0]).text === 'AppSidebar'
  const registeredHost = registeredHostMembers.length === 1 && ts.isIdentifier(batchImportR8ObjectMemberValue(registeredHostMembers[0])) &&
    batchImportR8ObjectMemberValue(registeredHostMembers[0]).text === 'GlobalBatchImportHost'
  const sidebarImports = batchImportR8ScriptImport(appSource.scripts, 'AppSidebar', './components/app-shell/AppSidebar.vue')
  const hostImports = batchImportR8ScriptImport(appSource.scripts, 'GlobalBatchImportHost', './components/app-shell/GlobalBatchImportHost.vue')
  const sidebarNodes = collectBatchImportR8TemplateElements(appSource.template, (node) => node.tag === 'AppSidebar')
  const hostNodes = collectBatchImportR8TemplateElements(appSource.template, (node) => node.tag === 'GlobalBatchImportHost')
  const hostRefNodes = collectBatchImportR8TemplateElements(appSource.template, (node) =>
    batchImportR8TemplateAttributeValue(node, 'ref') === 'globalBatchImportHost')
  if (sidebarImports.length !== 1 || hostImports.length !== 1 || !registeredSidebar || !registeredHost || sidebarNodes.length !== 1 ||
      hostNodes.length !== 1 || hostRefNodes.length !== 1 || hostRefNodes[0].node !== hostNodes[0].node) {
    throw new Error('R8 App must import, register, and mount one AppSidebar and one GlobalBatchImportHost')
  }

  const sidebarEvent = batchImportR8TemplateDirective(sidebarNodes[0].node, 'on', 'batch-import')
  if (!sidebarEvent || sidebarEvent.exp?.content.trim() !== 'openSidebarBatchImport') throw new Error('R8 AppSidebar event is disconnected from openSidebarBatchImport')
  const hostNode = hostNodes[0].node
  if (batchImportR8TemplateAttributeValue(hostNode, 'ref') !== 'globalBatchImportHost') throw new Error('R8 App GlobalBatchImportHost ref is incorrect')
  const providerBindings = [
    ['pages', 'pages'],
    ['registry-categories', 'registryCategories'],
    ['navigate-to', 'navigateToBatchImportTarget'],
  ]
  for (const [argument, expected] of providerBindings) {
    const binding = batchImportR8TemplateDirective(hostNode, 'bind', argument)
    if (!binding || !binding.exp || binding.exp.content.trim() !== expected) throw new Error('R8 App GlobalBatchImportHost provider binding is incorrect: ' + argument)
  }

  const methods = batchImportR8FindObjectMembers(appObject, 'methods').map(batchImportR8ObjectMemberValue)
  const hostRefMethods = methods.length === 1 ? batchImportR8ObjectMethod(methods[0], 'globalBatchImportHostRef') : []
  const openMethods = methods.length === 1 ? batchImportR8ObjectMethod(methods[0], 'openSidebarBatchImport') : []
  const workspaceMethods = methods.length === 1 ? batchImportR8ObjectMethod(methods[0], 'openWorkspaceStartBatchImport') : []
  const correctRef = hostRefMethods.length === 1 && hostRefMethods[0].body && (() => {
    const returns = hostRefMethods[0].body.statements.filter(ts.isReturnStatement)
    return returns.length === 1 && batchImportR8PropertyPath(returns[0].expression) === 'this.$refs.globalBatchImportHost'
  })()
  const sidebarCallsHost = openMethods.length === 1 && batchImportR8HasDirectStatementCall(openMethods[0], batchImportR8IsHostOpenCall)
  const workspaceUsesHost = workspaceMethods.length === 1 && (() => {
    const hostVariable = []
    walkBatchImportR8Ts(workspaceMethods[0].body, (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'host' && node.initializer &&
          ts.isCallExpression(node.initializer) && ts.isPropertyAccessExpression(node.initializer.expression) &&
          node.initializer.expression.name.text === 'globalBatchImportHostRef' && batchImportR8PropertyPath(node.initializer.expression.expression) === 'this') hostVariable.push(node)
    })
    return hostVariable.length === 1 && batchImportR8HasDirectStatementCall(workspaceMethods[0], (node) =>
      ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'openBatchImport' &&
      node.arguments.length === 0 && batchImportR8PropertyPath(node.expression.expression) === 'host')
  })()
  const coordinatorImports = batchImportR8ScriptImport(appSource.scripts, 'useBatchImportCoordinator', './composables/useBatchImportCoordinator')
  const dataMethods = batchImportR8ObjectMethod(appObject, 'data')
  const appCoordinator = []
  if (dataMethods.length === 1 && dataMethods[0].body) walkBatchImportR8Ts(dataMethods[0].body, (node) => {
    if (!ts.isObjectLiteralExpression(node)) return
    for (const member of batchImportR8FindObjectMembers(node, 'batchImportCoordinator')) {
      const initializer = batchImportR8ObjectMemberValue(member)
      if (initializer && ts.isCallExpression(initializer) && ts.isIdentifier(initializer.expression) &&
          initializer.expression.text === 'useBatchImportCoordinator' && initializer.arguments.length === 0) appCoordinator.push(member)
    }
  })
  const appNavGroupItems = []
  for (const sourceFile of appSource.scripts) walkBatchImportR8Ts(sourceFile, (node) => {
    if (!ts.isObjectLiteralExpression(node)) return
    const id = batchImportR8FindObjectMembers(node, 'id').map(batchImportR8ObjectMemberValue)
    const action = batchImportR8FindObjectMembers(node, 'action').map(batchImportR8ObjectMemberValue)
    if (id.some((value) => batchImportR8StringLiteral(value, 'batch-import')) && action.some((value) => batchImportR8StringLiteral(value, 'batch-import'))) appNavGroupItems.push(node)
  })
  if (!correctRef || !sidebarCallsHost || !workspaceUsesHost || coordinatorImports.length !== 1 || appCoordinator.length !== 1 || appNavGroupItems.length !== 1) {
    throw new Error('R8 App event/ref/provider path must reach the shared Host; workspace-start must reuse that Host')
  }
  return Object.freeze({
    file: 'src/App.vue',
    sidebarEvent: 'AppSidebar.batch-import -> openSidebarBatchImport',
    hostRef: 'globalBatchImportHost',
    hostCount: 1,
    providerBindings: Object.freeze({ pages: 'pages', registryCategories: 'registryCategories', navigateTo: 'navigateToBatchImportTarget' }),
    workspaceStartSharesHost: true,
    appCoordinatorUsesSharedComposable: true,
  })
}

function assertBatchImportR8GlobalHostSourceContract(hostSource) {
  const imports = batchImportR8ScriptImport(hostSource.scripts, 'useBatchImportCoordinator', '../../composables/useBatchImportCoordinator')
  const coordinatorDeclarations = batchImportR8FindVariableDeclaration(hostSource.scripts, 'coordinator').filter((declaration) =>
    declaration.initializer && ts.isCallExpression(declaration.initializer) && ts.isIdentifier(declaration.initializer.expression) &&
    declaration.initializer.expression.text === 'useBatchImportCoordinator' && declaration.initializer.arguments.length === 0)
  const coordinatorFactoryCalls = []
  for (const sourceFile of hostSource.scripts) walkBatchImportR8Ts(sourceFile, (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'useBatchImportCoordinator' && node.arguments.length === 0) coordinatorFactoryCalls.push(node)
  })
  const openFunctions = batchImportR8FindTopLevelFunction(hostSource.scripts, 'openBatchImport')
  const targetFunctions = batchImportR8FindTopLevelFunction(hostSource.scripts, 'onTargetPageClick')
  const confirmFunctions = batchImportR8FindTopLevelFunction(hostSource.scripts, 'onSharedBatchImportConfirm')
  const builderFunctions = batchImportR8FindTopLevelFunction(hostSource.scripts, 'buildBatchImportTargetPages')
  const setupModalFunctions = batchImportR8FindTopLevelFunction(hostSource.scripts, 'setupBatchImportModal')
  const nameFunctions = batchImportR8FindTopLevelFunction(hostSource.scripts, 'currentPageName')
  const resourcePages = batchImportR8FindTopLevelVariableDeclaration(hostSource.scripts, 'resourcePages')
  const decorateImports = batchImportR8ScriptImport(hostSource.scripts, 'decorateResourcePages', '../../composables/useCategoryRegistryOverlay')
  const typeLabelImports = batchImportR8ScriptImport(hostSource.scripts, 'batchImportResourceTypeLabel', '../../utils/batchImportDisplay')
  const propsInterfaces = []
  for (const sourceFile of hostSource.scripts) for (const statement of sourceFile.statements) {
    if (ts.isInterfaceDeclaration(statement) && statement.name.text === 'Props') propsInterfaces.push(statement)
  }
  const requiredProps = ['pages', 'registryCategories', 'navigateTo']
  const propsDeclared = propsInterfaces.length === 1 && requiredProps.every((name) =>
    propsInterfaces[0].members.some((member) => member.name &&
      (ts.isIdentifier(member.name) || ts.isStringLiteralLike(member.name)) && member.name.text === name))
  const propsCalls = []
  for (const sourceFile of hostSource.scripts) walkBatchImportR8Ts(sourceFile, (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'defineProps') propsCalls.push(node)
  })
  const propsTypeConnected = propsCalls.length === 1 && propsCalls[0].typeArguments && propsCalls[0].typeArguments.length === 1 &&
    ts.isTypeReferenceNode(propsCalls[0].typeArguments[0]) && propsCalls[0].typeArguments[0].typeName.getText() === 'Props'
  const exposes = []
  for (const sourceFile of hostSource.scripts) walkBatchImportR8Ts(sourceFile, (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'defineExpose') exposes.push(node)
  })
  const exposeHasOpen = exposes.length === 1 && exposes[0].arguments.length === 1 && ts.isObjectLiteralExpression(exposes[0].arguments[0]) &&
    batchImportR8FindObjectMembers(exposes[0].arguments[0], 'openBatchImport').some((member) => ts.isShorthandPropertyAssignment(member))
  const opensFromGlobal = openFunctions.length === 1 && batchImportR8HasDirectStatementCall(openFunctions[0], (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'then' && node.arguments.length === 1 && ts.isArrowFunction(node.arguments[0])) {
      node = node.expression.expression
    }
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== 'openFromGlobal' ||
        batchImportR8PropertyPath(node.expression.expression) !== 'coordinator' || node.arguments.length !== 1) return false
    const arg = node.arguments[0]
    return ts.isCallExpression(arg) && ts.isIdentifier(arg.expression) && arg.expression.text === 'buildBatchImportTargetPages' && arg.arguments.length === 0
  })
  const selectsTarget = targetFunctions.length === 1 && batchImportR8ContainsCall(targetFunctions[0].body, 'coordinator', 'onTargetPageSelected')
  const targetUsesNavigationProvider = targetFunctions.length === 1 && batchImportR8ContainsCall(targetFunctions[0].body, 'props', 'navigateTo')
  let usesPagesProvider = false
  let usesCategoryProvider = false
  for (const sourceFile of hostSource.scripts) walkBatchImportR8Ts(sourceFile, (node) => {
    const pathText = batchImportR8PropertyPath(node)
    if (pathText === 'props.pages') usesPagesProvider = true
    if (pathText === 'props.registryCategories') usesCategoryProvider = true
  })
  const confirmsThroughCoordinator = confirmFunctions.length === 1 && batchImportR8ContainsCall(confirmFunctions[0].body, 'coordinator', 'confirm')
  const components = collectBatchImportR8TemplateElements(hostSource.template, (node) => node.tag === 'BatchImportDialog')
  const confirmBinding = components.length === 1 && batchImportR8TemplateDirective(components[0].node, 'on', 'confirm')
  const confirmWired = !!confirmBinding && confirmBinding.exp?.content.trim() === 'onSharedBatchImportConfirm'
  const overlayOwners = collectBatchImportR8TemplateElements(hostSource.template, (node) => {
    const classes = batchImportR8TemplateAttributeValue(node, 'class')
    return typeof classes === 'string' && classes.split(/\s+/).includes('batch-import-overlay')
  })
  const resourceProjection = resourcePages.length === 1 && resourcePages[0].initializer &&
    batchImportR8HasDirectCall(resourcePages[0].initializer, 'decorateResourcePages') &&
    batchImportR8ContainsPropertyPath(resourcePages[0].initializer, 'props.pages') &&
    batchImportR8ContainsPropertyPath(resourcePages[0].initializer, 'props.registryCategories') &&
    batchImportR8HasDirectCall(resourcePages[0].initializer, 'currentPageName') &&
    batchImportR8HasDirectCall(resourcePages[0].initializer, 'batchImportResourceTypeLabel')
  const currentNameProjection = nameFunctions.length === 1 &&
    batchImportR8ContainsPropertyPath(nameFunctions[0].body, 'props.registryCategories') &&
    batchImportR8ContainsPropertyPath(nameFunctions[0].body, 'displayName') &&
    batchImportR8ContainsPropertyPath(nameFunctions[0].body, 'props.pages')
  const targetBuilderUsesProjection = builderFunctions.length === 1 && (() => {
    const builderBody = builderFunctions[0].body
    const filterCalls = batchImportR8FindCallExpressions(builderBody, 'resourcePages.value.filter')
    if (filterCalls.length !== 1 || filterCalls[0].arguments.length !== 1 || !ts.isArrowFunction(filterCalls[0].arguments[0]) ||
        filterCalls[0].arguments[0].parameters.length !== 1 || !ts.isIdentifier(filterCalls[0].arguments[0].parameters[0].name)) return false
    const filterCallback = filterCalls[0].arguments[0]
    const filterPageName = filterCallback.parameters[0].name.text
    if (!batchImportR8HasCallWithPaths(filterCallback.body, 'configById.has', [filterPageName + '.id'])) return false

    const mapCalls = []
    walkBatchImportR8Ts(builderBody, (candidate) => {
      if (!ts.isCallExpression(candidate) || !ts.isPropertyAccessExpression(candidate.expression) ||
          candidate.expression.name.text !== 'map' || candidate.expression.expression !== filterCalls[0] ||
          candidate.arguments.length !== 1 || !ts.isArrowFunction(candidate.arguments[0])) return
      mapCalls.push(candidate)
    })
    if (mapCalls.length !== 1) return false
    const mapCallback = mapCalls[0].arguments[0]
    if (mapCallback.parameters.length !== 1 || !ts.isIdentifier(mapCallback.parameters[0].name) || !ts.isBlock(mapCallback.body)) return false
    const resourcePageName = mapCallback.parameters[0].name.text
    const configDeclarations = []
    const returnStatements = []
    for (const statement of mapCallback.body.statements) {
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
        const initializer = declaration.initializer
        if (!ts.isIdentifier(declaration.name) || !initializer || !ts.isCallExpression(initializer) ||
            batchImportR8PropertyPath(initializer.expression) !== 'configById.get' || initializer.arguments.length !== 1 ||
            batchImportR8PropertyPath(initializer.arguments[0]) !== resourcePageName + '.id') continue
        configDeclarations.push({ declaration, statement })
      }
      if (ts.isReturnStatement(statement) && statement.expression && ts.isObjectLiteralExpression(statement.expression)) {
        returnStatements.push(statement)
      }
    }
    if (configDeclarations.length !== 1 || returnStatements.length !== 1) return false
    const configName = configDeclarations[0].declaration.name.text
    const configStatementIndex = mapCallback.body.statements.indexOf(configDeclarations[0].statement)
    const returnStatementIndex = mapCallback.body.statements.indexOf(returnStatements[0])
    const output = returnStatements[0].expression
    const memberInitializer = (name) => {
      const members = batchImportR8FindObjectMembers(output, name)
      return members.length === 1 && ts.isPropertyAssignment(members[0]) ? members[0].initializer : null
    }
    const idValue = memberInitializer('id')
    const nameValue = memberInitializer('name')
    const iconValue = memberInitializer('icon')
    const resourceTypesValue = memberInitializer('resourceTypes')
    return configStatementIndex >= 0 && configStatementIndex < returnStatementIndex &&
      batchImportR8PropertyPath(idValue) === configName + '.id' &&
      batchImportR8PropertyPath(nameValue) === resourcePageName + '.name' &&
      batchImportR8PropertyPath(iconValue) === resourcePageName + '.icon' &&
      !!resourceTypesValue && ts.isArrayLiteralExpression(resourceTypesValue) && resourceTypesValue.elements.length === 1 &&
      batchImportR8PropertyPath(resourceTypesValue.elements[0]) === configName + '.type'
  })()
  const watcherCalls = batchImportR8FindCallExpressions(hostSource.scripts[0], 'watch')
  const watcher = watcherCalls.length === 1 ? watcherCalls[0] : null
  const watcherInputs = watcher && ts.isArrowFunction(watcher.arguments[0]) ? watcher.arguments[0].body : null
  const watcherCallback = watcher && ts.isArrowFunction(watcher.arguments[1]) ? watcher.arguments[1].body : null
  const refsWatched = !!watcherInputs && batchImportR8ContainsPropertyPath(watcherInputs, 'batchImportTargetDialog.value') &&
    batchImportR8ContainsPropertyPath(watcherInputs, 'sharedBatchImportDialog.value.dialogContainer')
  const refHandoffReady = !!watcherCallback && batchImportR8HasDirectCall(watcherCallback, 'nextTick') &&
    batchImportR8HasDirectCall(watcherCallback, 'getCurrentBatchImportModal') &&
    batchImportR8HasDirectCall(watcherCallback, 'setupBatchImportModal') &&
    batchImportR8HasGuardedReturn(watcherCallback, (condition) => batchImportR8ContainsPropertyPath(condition, 'modal.isConnected')) &&
    batchImportR8FindCallIndex(watcherCallback, 'getCurrentBatchImportModal') < batchImportR8FindCallIndex(watcherCallback, 'setupBatchImportModal') &&
    batchImportR8HasPathComparison(watcherCallback, 'current.operationId', ts.SyntaxKind.ExclamationEqualsEqualsToken, 'operationId') &&
    batchImportR8HasPathComparison(watcherCallback, 'epoch', ts.SyntaxKind.ExclamationEqualsEqualsToken, 'batchImportFocusEpoch') &&
    batchImportR8HasPathComparison(watcherCallback, 'batchImportFocusOperationId', ts.SyntaxKind.ExclamationEqualsEqualsToken, 'operationId') &&
    batchImportR8ContainsPropertyPath(watcherCallback, 'batchImportActiveModal.value') &&
    batchImportR8ContainsPropertyPath(watcherCallback, 'modal.isConnected')
  const focusScopeLifecycle = setupModalFunctions.length === 1 &&
    batchImportR8HasDirectCall(setupModalFunctions[0].body, 'activateFocusTrap') &&
    batchImportR8HasDirectCall(setupModalFunctions[0].body, 'isolateBatchImportBackground') &&
    batchImportR8HasDirectCall(setupModalFunctions[0].body, 'teardownTrap') &&
    batchImportR8HasDirectCall(setupModalFunctions[0].body, 'teardownIsolation')
  if (imports.length !== 1 || coordinatorDeclarations.length !== 1 || coordinatorFactoryCalls.length !== 1 || openFunctions.length !== 1 || builderFunctions.length !== 1 ||
      !propsDeclared || !propsTypeConnected || !usesPagesProvider || !usesCategoryProvider || !targetUsesNavigationProvider ||
      !exposeHasOpen || !opensFromGlobal || !selectsTarget || !confirmsThroughCoordinator || components.length !== 1 || !confirmWired || overlayOwners.length !== 1 ||
      decorateImports.length !== 1 || typeLabelImports.length !== 1 || !resourceProjection || !currentNameProjection || !targetBuilderUsesProjection ||
      watcherCalls.length !== 1 || !refsWatched || !refHandoffReady || !focusScopeLifecycle) {
    throw new Error('R8 GlobalBatchImportHost must own one shared coordinator and expose the real import flow')
  }
  return Object.freeze({
    file: 'src/components/app-shell/GlobalBatchImportHost.vue',
    componentCount: 1,
    coordinatorCalls: 1,
    exposedMethod: 'openBatchImport',
    globalOpen: 'coordinator.openFromGlobal(buildBatchImportTargetPages())',
    targetSelection: 'coordinator.onTargetPageSelected',
    sharedConfirm: 'coordinator.confirm',
    nameProjection: 'decorateResourcePages(props.pages, props.registryCategories) -> currentPageName -> resourcePages.value',
    focusRefHandoff: 'single Host watcher refs -> nextTick epoch/operation guard -> connected active modal setup',
  })
}

function batchImportR8IsCoordinatorFactoryGuard(statement) {
  if (!statement || !ts.isIfStatement(statement) || statement.elseStatement || !ts.isPrefixUnaryExpression(statement.expression) ||
      statement.expression.operator !== ts.SyntaxKind.ExclamationToken || batchImportR8PropertyPath(statement.expression.operand) !== 'singleton' ||
      !ts.isExpressionStatement(statement.thenStatement) || !ts.isBinaryExpression(statement.thenStatement.expression) ||
      statement.thenStatement.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
      batchImportR8PropertyPath(statement.thenStatement.expression.left) !== 'singleton') return false
  const factory = statement.thenStatement.expression.right
  return ts.isCallExpression(factory) && ts.isIdentifier(factory.expression) && factory.expression.text === 'create' && factory.arguments.length === 0
}

function batchImportR8CoordinatorApiAlias(apiObject, publicName, implementationName) {
  const members = batchImportR8FindObjectMembers(apiObject, publicName)
  return members.length === 1 && batchImportR8PropertyPath(batchImportR8ObjectMemberValue(members[0])) === implementationName
}

function assertBatchImportR8CoordinatorSourceContract(sourceFile) {
  const scripts = [sourceFile]
  const singletonDeclarations = batchImportR8FindTopLevelVariableDeclaration(scripts, 'singleton')
  const createFunctions = batchImportR8FindTopLevelFunction(scripts, 'create')
  const providers = batchImportR8FindTopLevelFunction(scripts, 'useBatchImportCoordinator')
  const providerExported = providers.length === 1 && (providers[0].modifiers || []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
  const singletonInitializedToNull = singletonDeclarations.length === 1 && singletonDeclarations[0].initializer &&
    singletonDeclarations[0].initializer.kind === ts.SyntaxKind.NullKeyword
  const provider = providers.length === 1 ? providers[0] : null
  const providerReturns = provider && provider.body ? provider.body.statements.filter(ts.isReturnStatement) : []
  const providerGuards = provider && provider.body ? provider.body.statements.filter(batchImportR8IsCoordinatorFactoryGuard) : []
  const factoryCalls = []
  const singletonAssignments = []
  if (provider && provider.body) walkBatchImportR8Ts(provider.body, (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'create' && node.arguments.length === 0) factoryCalls.push(node)
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        batchImportR8PropertyPath(node.left) === 'singleton') singletonAssignments.push(node)
  })
  if (!providerExported || !singletonInitializedToNull || createFunctions.length !== 1 || !createFunctions[0].body ||
      providerReturns.length !== 1 || batchImportR8PropertyPath(providerReturns[0].expression) !== 'singleton' ||
      providerGuards.length !== 1 || factoryCalls.length !== 1 || singletonAssignments.length !== 1) {
    throw new Error('R8 coordinator must expose one exported create-backed singleton provider')
  }

  const createReturns = createFunctions[0].body.statements.filter(ts.isReturnStatement)
  const apiObject = createReturns.length === 1 && createReturns[0].expression && ts.isObjectLiteralExpression(createReturns[0].expression)
    ? createReturns[0].expression : null
  const nestedFunctions = new Map()
  const requiredFunctions = ['openForRP', 'openFromG', 'onTPS', 'confirm']
  for (const name of requiredFunctions) nestedFunctions.set(name, [])
  if (createFunctions[0].body) walkBatchImportR8Ts(createFunctions[0].body, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && nestedFunctions.has(node.name.text)) nestedFunctions.get(node.name.text).push(node)
  })
  const functionsUnique = requiredFunctions.every((name) => nestedFunctions.get(name).length === 1)
  const aliasesGood = !!apiObject && functionsUnique &&
    batchImportR8CoordinatorApiAlias(apiObject, 'openForResourcePage', 'openForRP') &&
    batchImportR8CoordinatorApiAlias(apiObject, 'openFromGlobal', 'openFromG') &&
    batchImportR8CoordinatorApiAlias(apiObject, 'onTargetPageSelected', 'onTPS') &&
    batchImportR8CoordinatorApiAlias(apiObject, 'confirm', 'confirm')
  if (!aliasesGood) throw new Error('R8 coordinator public API aliases are not wired to the real methods')

  const executeName = 'executeBatchImport'
  const executeImport = batchImportR8HasNamedImport(sourceFile, '../services/BatchImportService', executeName, executeName)
  const confirmFunction = nestedFunctions.get('confirm')[0]
  const confirmBody = confirmFunction.body
  const executeCalls = []
  let executeNameShadowed = false
  walkBatchImportR8Ts(createFunctions[0], (node) => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
        batchImportR8PropertyPath(node.name) === executeName) executeNameShadowed = true
  })
  if (confirmBody) walkBatchImportR8Ts(confirmBody, (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'executeBatchImport') executeCalls.push(node)
  })
  const executionFlows = []
  const assignmentOf = (statement, name) => {
    const expression = ts.isExpressionStatement(statement) ? statement.expression : null
    return expression && ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      batchImportR8PropertyPath(expression.left) === name ? expression.right : null
  }
  const isSummaryAssignment = (statement) => batchImportR8PropertyPath(assignmentOf(statement, 'state.summary')) === 'result'
  if (confirmBody) {
    for (const confirmStatement of confirmBody.statements) {
      if (!ts.isTryStatement(confirmStatement)) continue
      const directResultDeclarations = []
      for (const tryStatement of confirmStatement.tryBlock.statements) {
        if (!ts.isVariableStatement(tryStatement)) continue
        for (const declaration of tryStatement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name) && declaration.name.text === 'result') {
            directResultDeclarations.push({ statement: tryStatement, declaration })
          }
        }
      }
      if (directResultDeclarations.length !== 1) continue
      const resultDeclaration = directResultDeclarations[0]
      const statements = confirmStatement.tryBlock.statements
      let executionStatement = resultDeclaration.statement
      let initializer = resultDeclaration.declaration.initializer
      let legacyBranch = false
      if (!initializer) {
        const dispatches = statements.filter((statement) => ts.isIfStatement(statement) &&
          batchImportR8PropertyPath(statement.expression) === 'isSmartOperation' &&
          statement.elseStatement && ts.isBlock(statement.elseStatement))
        if (dispatches.length !== 1) continue
        const dispatch = dispatches[0]
        const fallback = dispatch.elseStatement.statements
        if (fallback.length !== 3 || statements.indexOf(dispatch) <= statements.indexOf(resultDeclaration.statement)) continue
        const captures = [
          ['op', 'currentOp'],
          ['ctx', 'op.context'],
          ['o', 'state.operationId'],
        ]
        if (!captures.every(([name, value]) => {
          const declarations = batchImportR8DirectVariable(sourceFile, confirmFunction, name)
          return declarations.length === 1 &&
            !!(declarations[0].statement.declarationList.flags & ts.NodeFlags.Const) &&
            batchImportR8PropertyPath(declarations[0].declaration.initializer) === value &&
            confirmBody.statements.indexOf(declarations[0].statement) < confirmBody.statements.indexOf(confirmStatement)
        })) continue
        const [guard, request, assignment] = fallback
        if (!ts.isIfStatement(guard) || guard.elseStatement ||
            !ts.isPrefixUnaryExpression(guard.expression) || guard.expression.operator !== ts.SyntaxKind.ExclamationToken ||
            batchImportR8PropertyPath(guard.expression.operand) !== 'ctx' ||
            !ts.isReturnStatement(guard.thenStatement) || guard.thenStatement.expression?.kind !== ts.SyntaxKind.NullKeyword ||
            !ts.isVariableStatement(request) || request.declarationList.declarations.length !== 1 ||
            batchImportR8PropertyPath(request.declarationList.declarations[0].name) !== 'req' ||
            !request.declarationList.declarations[0].initializer ||
            !ts.isObjectLiteralExpression(request.declarationList.declarations[0].initializer)) continue
        initializer = assignmentOf(assignment, 'result')
        executionStatement = dispatch
        legacyBranch = true
      }
      const executeCall = initializer && ts.isAwaitExpression(initializer) &&
        ts.isCallExpression(initializer.expression) && ts.isIdentifier(initializer.expression.expression) &&
        initializer.expression.expression.text === 'executeBatchImport'
        ? initializer.expression : null
      const dependencies = executeCall && executeCall.arguments[1]
      const dependenciesGood = legacyBranch
        ? !!dependencies && ts.isCallExpression(dependencies) && batchImportR8PropertyPath(dependencies.expression) === 'bd' &&
          dependencies.arguments.length === 1 && batchImportR8PropertyPath(dependencies.arguments[0]) === 'ctx'
        : batchImportR8PropertyPath(dependencies) === 'deps'
      const executeArgumentsGood = !!executeCall && executeCall.arguments.length === 3 &&
        batchImportR8PropertyPath(executeCall.arguments[0]) === 'req' &&
        dependenciesGood &&
        batchImportR8PropertyPath(executeCall.arguments[2]) === 'ctx.saveData'
      const summaryAssignments = statements.filter(isSummaryAssignment)
      if (legacyBranch && summaryAssignments.length === 0) {
        const closures = batchImportR8DirectVariable(sourceFile, { body: confirmStatement.tryBlock }, 'showSummary')
        const closure = closures.length === 1 ? closures[0].declaration.initializer : null
        if (closure && ts.isArrowFunction(closure) && closure.parameters.length === 0 && ts.isBlock(closure.body) &&
            closure.body.statements.filter(isSummaryAssignment).length === 1) {
          const closureIndex = statements.indexOf(closures[0].statement)
          const summaryCalls = statements.slice(closureIndex + 1).filter((statement) => {
            if (!ts.isIfStatement(statement) || statement.elseStatement || !ts.isExpressionStatement(statement.thenStatement)) return false
            const call = statement.thenStatement.expression
            return ts.isCallExpression(call) && batchImportR8PropertyPath(call.expression) === 'showSummary' && call.arguments.length === 0
          })
          const [early, late] = summaryCalls
          if (summaryCalls.length === 2 && ts.isPrefixUnaryExpression(early.expression) &&
              early.expression.operator === ts.SyntaxKind.ExclamationToken &&
              batchImportR8PropertyPath(early.expression.operand) === 'op.smartOptions.fromGlobalChooser' &&
              batchImportR8PropertyPath(late.expression) === 'op.smartOptions.fromGlobalChooser') summaryAssignments.push(late)
        }
      }
      const resultReturns = confirmStatement.tryBlock.statements.filter((statement) =>
        ts.isReturnStatement(statement) && batchImportR8PropertyPath(statement.expression) === 'result')
      const resultStatementIndex = statements.indexOf(executionStatement)
      const summaryStatementIndex = summaryAssignments.length === 1
        ? confirmStatement.tryBlock.statements.indexOf(summaryAssignments[0]) : -1
      const returnStatementIndex = resultReturns.length === 1
        ? confirmStatement.tryBlock.statements.indexOf(resultReturns[0]) : -1
      const resultDataFlowGood = resultStatementIndex >= 0 && summaryStatementIndex > resultStatementIndex &&
        returnStatementIndex > summaryStatementIndex &&
        !statements.slice(resultStatementIndex + 1, returnStatementIndex).some((statement) =>
          !!assignmentOf(statement, 'result') || ts.isReturnStatement(statement) || ts.isThrowStatement(statement))
      if (executeCall && executeArgumentsGood && resultDataFlowGood &&
          executeCalls.length === 1 && executeCalls[0] === executeCall) {
        executionFlows.push({ tryStatement: confirmStatement, legacyBranch })
      }
    }
  }
  if (!executeImport || executeNameShadowed || executeCalls.length !== 1 || executionFlows.length !== 1) {
    throw new Error('R8 coordinator confirm must execute the real BatchImport service with its current save callback')
  }

  const executionTry = executionFlows[0].tryStatement
  const allCleanupCalls = []
  if (confirmBody) walkBatchImportR8Ts(confirmBody, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'run' &&
        batchImportR8PropertyPath(node.expression.expression) === 'op.cleanupOnce' &&
        node.arguments.length === 0) allCleanupCalls.push(node)
  })
  const guardedCleanupCalls = []
  const finallyStatements = executionTry.finallyBlock ? executionTry.finallyBlock.statements : []
  for (const statement of finallyStatements) {
    if (!ts.isIfStatement(statement) || statement.elseStatement || !ts.isBinaryExpression(statement.expression) ||
        statement.expression.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) continue
    const pair = [batchImportR8PropertyPath(statement.expression.left), batchImportR8PropertyPath(statement.expression.right)]
    if (!(pair[0] === 'state.operationId' && pair[1] === 'o') && !(pair[0] === 'o' && pair[1] === 'state.operationId')) continue
    if (!ts.isBlock(statement.thenStatement)) continue
    for (const cleanupStatement of statement.thenStatement.statements) {
      if (!ts.isExpressionStatement(cleanupStatement) || !ts.isCallExpression(cleanupStatement.expression) ||
          !ts.isPropertyAccessExpression(cleanupStatement.expression.expression)) continue
      const call = cleanupStatement.expression
      if (call.expression.name.text === 'run' &&
          batchImportR8PropertyPath(call.expression.expression) === 'op.cleanupOnce' &&
          call.arguments.length === 0) guardedCleanupCalls.push(call)
    }
  }
  const cleansCurrentOperation = !!executionTry.finallyBlock &&
    allCleanupCalls.length === 1 && guardedCleanupCalls.length === 1 &&
    guardedCleanupCalls[0] === allCleanupCalls[0]
  if (!cleansCurrentOperation) throw new Error('R8 coordinator confirm must clean its current operation in the execution finally block')

  return Object.freeze({
    file: BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE,
    provider: 'export useBatchImportCoordinator -> singleton=create() -> return singleton',
    publicAliases: Object.freeze({ openForResourcePage: 'openForRP', openFromGlobal: 'openFromG', onTargetPageSelected: 'onTPS', confirm: 'confirm' }),
    confirmExecution: executionFlows[0].legacyBranch
      ? 'executeBatchImport(req, bd(ctx), ctx.saveData)' : 'executeBatchImport(req, deps, ctx.saveData)',
    confirmCleanup: 'current operation finally -> op.cleanupOnce.run()',
  })
}

function batchImportR8HtmlExecutableScript(node) {
  const typeAttributes = batchImportR8TemplateAttributeValues(node, 'type')
  if (typeAttributes.length === 0) return true
  if (typeAttributes.length !== 1 || !typeAttributes[0].value) return true
  const type = typeAttributes[0].value.content.trim().toLowerCase()
  return type === 'module' || type === 'text/javascript' || type === 'application/javascript' ||
    type === 'text/ecmascript' || type === 'application/ecmascript'
}

function assertBatchImportR8HtmlEntrySourceContract(rootNode) {
  const elements = collectBatchImportR8TemplateElements(rootNode)
  const appIds = elements.filter(({ node }) => batchImportR8TemplateAttributeValues(node, 'id').some((attribute) =>
    attribute.value && attribute.value.content === 'app'))
  const appMounts = elements.filter(({ node, ancestors }) => node.tag === 'div' &&
    batchImportR8TemplateAttributeValues(node, 'id').length === 1 &&
    batchImportR8TemplateAttributeValue(node, 'id') === 'app' && ancestors.some((ancestor) => ancestor.tag === 'body'))
  const scripts = elements.filter(({ node }) => node.tag === 'script')
  const executableScripts = scripts.filter(({ node }) => batchImportR8HtmlExecutableScript(node))
  const mainEntries = executableScripts.filter(({ node }) => {
    const typeAttributes = batchImportR8TemplateAttributeValues(node, 'type')
    const srcAttributes = batchImportR8TemplateAttributeValues(node, 'src')
    return typeAttributes.length === 1 && !!typeAttributes[0].value && typeAttributes[0].value.content.trim().toLowerCase() === 'module' &&
      srcAttributes.length === 1 && !!srcAttributes[0].value && srcAttributes[0].value.content === '/src/main.ts'
  })
  if (appIds.length !== 1 || appMounts.length !== 1 || executableScripts.length !== 1 || mainEntries.length !== 1) {
    throw new Error('R8 index entry must include one body #app mount and one executable /src/main.ts module')
  }
  return Object.freeze({ file: 'index.html', mount: 'div#app', module: '/src/main.ts', executableScriptCount: 1 })
}

function batchImportR8HasDefaultImport(sourceFile, moduleName, localName) {
  const matches = sourceFile.statements.filter((statement) => ts.isImportDeclaration(statement) &&
    ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text === moduleName &&
    statement.importClause && statement.importClause.name && statement.importClause.name.text === localName)
  return matches.length === 1
}

function batchImportR8HasNamedImport(sourceFile, moduleName, importedName, localName) {
  const imports = sourceFile.statements.filter((statement) => ts.isImportDeclaration(statement) &&
    ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text === moduleName)
  if (imports.length !== 1) return false
  const bindings = imports[0].importClause && imports[0].importClause.namedBindings
  if (!bindings || !ts.isNamedImports(bindings)) return false
  const matches = bindings.elements.filter((element) => !imports[0].importClause.isTypeOnly && !element.isTypeOnly && element.name.text === localName &&
    (element.propertyName || element.name).text === importedName)
  return matches.length === 1
}

function batchImportR8DirectVariable(sourceFile, functionNode, name) {
  const matches = []
  for (const statement of functionNode.body.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) matches.push({ statement, declaration })
    }
  }
  return matches
}

function batchImportR8UniqueObjectMemberValue(objectLiteral, name) {
  const members = batchImportR8FindObjectMembers(objectLiteral, name)
  return members.length === 1 && ts.isPropertyAssignment(members[0]) ? members[0].initializer : null
}

function batchImportR8ResolveInput(node, expectedPath) {
  return !!node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'resolve' &&
    node.arguments.length === 2 && ts.isIdentifier(node.arguments[0]) && node.arguments[0].text === '__dirname' &&
    batchImportR8StringLiteral(node.arguments[1], expectedPath)
}

function batchImportR8SameSyntax(actual, expected) {
  if (!actual || !expected || actual.kind !== expected.kind) return false
  if (ts.isIdentifier(actual) || ts.isStringLiteral(actual)) return actual.text === expected.text
  const nodes = (value) => value.getChildren().filter(child => child.kind !== ts.SyntaxKind.SemicolonToken)
  const actualChildren = nodes(actual)
  const expectedChildren = nodes(expected)
  return actualChildren.length === expectedChildren.length &&
    actualChildren.every((child, index) => batchImportR8SameSyntax(child, expectedChildren[index]))
}

function batchImportR8MatchReviewPrelude(sourceFile, initApp) {
  const expected = ts.createSourceFile('review-prelude.ts', `
    import { createApp } from 'vue'
    import './main.scss'
    import { createPinia } from 'pinia'
    import FunUI from './fun-ui'
    import i18n from './locales'
    import { readLibraryReview } from './composables/useLibraryReview'
    import { applyLibrarySession } from './services/librarySession'

    async function initApp() {
      const stopSession = window.electronAPI?.onLibrarySessionChanged?.(applyLibrarySession)
      if (stopSession) window.addEventListener('pagehide', stopSession, { once: true })
      const reviewState = await readLibraryReview()
      if (reviewState !== 'completed' && reviewState !== 'skipped') {
        const { default: LibraryReviewStartup } = await import('./components/library-review/LibraryReviewStartup.vue')
        createApp(LibraryReviewStartup, { state: reviewState }).use(FunUI).use(i18n).mount('#app')
        return
      }
      const [{ default: App }, { createAppRouter }] = await Promise.all([
        import('./App.vue'),
        import('./router'),
      ])
      const app = createApp(App, { libraryReviewSkipped: reviewState === 'skipped' })
    }
  `, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const imports = sourceFile.statements.filter(ts.isImportDeclaration)
  const expectedImports = expected.statements.filter(ts.isImportDeclaration)
  if (sourceFile.statements.length !== imports.length + 2 ||
      imports.length !== expectedImports.length ||
      !imports.every((statement, index) => batchImportR8SameSyntax(statement, expectedImports[index]))) return null

  const expectedBody = expected.statements.find(ts.isFunctionDeclaration).body.statements
  const expectedPrelude = expectedBody.slice(0, -1)
  const actualPrelude = initApp.body.statements.slice(0, expectedPrelude.length)
  if (actualPrelude.length !== expectedPrelude.length ||
      !actualPrelude.every((statement, index) => batchImportR8SameSyntax(statement, expectedPrelude[index]))) return null
  return { appStatement: expectedBody[expectedPrelude.length], preludeLength: actualPrelude.length }
}

function assertBatchImportR8MainSourceContract(sourceFile) {
  const importsGood = batchImportR8HasNamedImport(sourceFile, 'vue', 'createApp', 'createApp') &&
    batchImportR8HasDefaultImport(sourceFile, './App.vue', 'App') &&
    batchImportR8HasNamedImport(sourceFile, './router', 'createAppRouter', 'createAppRouter')
  if (!batchImportR8HasNamedImport(sourceFile, 'vue', 'createApp', 'createApp')) {
    throw new Error('R8 main entry imports must bind Vue createApp, App, and createAppRouter')
  }

  const initFunctions = sourceFile.statements.filter((statement) => ts.isFunctionDeclaration(statement) && statement.name && statement.name.text === 'initApp')
  const initCalls = sourceFile.statements.filter((statement) => ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    ts.isIdentifier(statement.expression.expression) && statement.expression.expression.text === 'initApp' && statement.expression.arguments.length === 0)
  const initApp = initFunctions.length === 1 ? initFunctions[0] : null
  if (!initApp || !initApp.body || initApp.parameters.length !== 0 ||
      !(initApp.modifiers || []).some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ||
      initCalls.length !== 1 || sourceFile.statements.indexOf(initCalls[0]) < sourceFile.statements.indexOf(initApp)) {
    throw new Error('R8 main entry must expose one invoked async initApp path')
  }

  const reviewPrelude = importsGood ? null : batchImportR8MatchReviewPrelude(sourceFile, initApp)
  if (!importsGood && !reviewPrelude) throw new Error('R8 main entry imports must bind Vue createApp, App, and createAppRouter')

  const statements = initApp.body.statements
  const routerVariables = batchImportR8DirectVariable(sourceFile, initApp, 'router')
  const appVariables = batchImportR8DirectVariable(sourceFile, initApp, 'app')
  const routerInitializer = routerVariables.length === 1 ? routerVariables[0].declaration.initializer : null
  const routerCall = routerInitializer && ts.isAwaitExpression(routerInitializer) ? routerInitializer.expression : null
  const appInitializer = appVariables.length === 1 ? appVariables[0].declaration.initializer : null
  const routerCreated = !!routerCall && ts.isCallExpression(routerCall) && ts.isIdentifier(routerCall.expression) &&
    routerCall.expression.text === 'createAppRouter' && routerCall.arguments.length === 0
  const appCreated = reviewPrelude
    ? appVariables.length === 1 && batchImportR8SameSyntax(appVariables[0].statement, reviewPrelude.appStatement)
    : !!appInitializer && ts.isCallExpression(appInitializer) && ts.isIdentifier(appInitializer.expression) &&
    appInitializer.expression.text === 'createApp' && appInitializer.arguments.length === 1 &&
    ts.isIdentifier(appInitializer.arguments[0]) && appInitializer.arguments[0].text === 'App'
  const useRouterStatements = []
  const readyStatements = []
  const mountStatements = []
  statements.forEach((statement, index) => {
    if (ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
        ts.isPropertyAccessExpression(statement.expression.expression) &&
        batchImportR8PropertyPath(statement.expression.expression) === 'app.use' && statement.expression.arguments.length === 1 &&
        ts.isIdentifier(statement.expression.arguments[0]) && statement.expression.arguments[0].text === 'router') {
      useRouterStatements.push(index)
    }
    if (ts.isExpressionStatement(statement) && ts.isAwaitExpression(statement.expression) &&
        ts.isCallExpression(statement.expression.expression) && ts.isPropertyAccessExpression(statement.expression.expression.expression) &&
        batchImportR8PropertyPath(statement.expression.expression.expression) === 'router.isReady' && statement.expression.expression.arguments.length === 0) {
      readyStatements.push(index)
    }
    if (ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
        ts.isPropertyAccessExpression(statement.expression.expression) &&
        batchImportR8PropertyPath(statement.expression.expression) === 'app.mount' && statement.expression.arguments.length === 1 &&
        batchImportR8StringLiteral(statement.expression.arguments[0], '#app')) {
      mountStatements.push(index)
    }
  })
  const routerIndex = routerVariables.length === 1 ? statements.indexOf(routerVariables[0].statement) : -1
  const appIndex = appVariables.length === 1 ? statements.indexOf(appVariables[0].statement) : -1
  const preludeLength = reviewPrelude?.preludeLength || 0
  const controlFreeSequence = statements.slice(preludeLength).every((statement) =>
    ts.isVariableStatement(statement) || ts.isExpressionStatement(statement))
  if (!routerCreated || !appCreated || useRouterStatements.length !== 1 || readyStatements.length !== 1 || mountStatements.length !== 1 ||
      routerIndex < preludeLength || appIndex <= routerIndex || useRouterStatements[0] <= appIndex || readyStatements[0] <= useRouterStatements[0] ||
      mountStatements[0] <= readyStatements[0] || !controlFreeSequence) {
    throw new Error('R8 main entry must await router readiness before mounting the imported App')
  }
  return Object.freeze({
    file: 'src/main.ts',
    flow: 'initApp -> await createAppRouter -> createApp(App) -> app.use(router) -> await router.isReady -> app.mount(#app)',
    initCallCount: 1,
  })
}

function batchImportR8HasUniqueStaticObjectProperties(objectLiteral) {
  if (!objectLiteral || !ts.isObjectLiteralExpression(objectLiteral)) return false
  const names = new Set()
  for (const property of objectLiteral.properties) {
    if (!ts.isPropertyAssignment(property) ||
        !(ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) ||
        names.has(property.name.text)) return false
    names.add(property.name.text)
  }
  return true
}

function batchImportR8HasUnambiguousObjectLiterals(node) {
  let valid = true
  const visit = (current) => {
    if (!valid) return
    if (ts.isObjectLiteralExpression(current) && !batchImportR8HasUniqueStaticObjectProperties(current)) {
      valid = false
      return
    }
    current.forEachChild(visit)
  }
  visit(node)
  return valid
}

function assertBatchImportR8ViteSourceContract(sourceFile) {
  const importsGood = batchImportR8HasNamedImport(sourceFile, 'vite', 'defineConfig', 'defineConfig') &&
    batchImportR8HasDefaultImport(sourceFile, '@vitejs/plugin-vue', 'vue') &&
    batchImportR8HasNamedImport(sourceFile, 'path', 'resolve', 'resolve')
  if (!importsGood) throw new Error('R8 Vite config imports must use defineConfig, the Vue plugin, and path.resolve')

  const defaults = sourceFile.statements.filter(ts.isExportAssignment)
  const configCalls = defaults.filter((statement) => ts.isCallExpression(statement.expression) &&
    ts.isIdentifier(statement.expression.expression) && statement.expression.expression.text === 'defineConfig' &&
    statement.expression.arguments.length === 1 && ts.isObjectLiteralExpression(statement.expression.arguments[0]))
  const config = configCalls.length === 1 ? configCalls[0].expression.arguments[0] : null
  if (defaults.length !== 1 || !config) throw new Error('R8 Vite config must export one real defineConfig object')
  if (!batchImportR8HasUnambiguousObjectLiterals(config)) {
    throw new Error('R8 Vite config must preserve Vue, asset paths, renderer/pet/video inputs, and server settings')
  }

  const plugins = batchImportR8UniqueObjectMemberValue(config, 'plugins')
  const vuePlugins = plugins && ts.isArrayLiteralExpression(plugins) ? plugins.elements.filter((element) =>
    ts.isCallExpression(element) && ts.isIdentifier(element.expression) && element.expression.text === 'vue' && element.arguments.length === 0) : []
  const cspCallbacks = batchImportR8FindTopLevelFunction([sourceFile], 'mainRendererCspDevPlugin')
  const cspDefinition = cspCallbacks.length === 1 ? cspCallbacks[0] : null
  const cspReturns = cspDefinition?.body?.statements.filter(ts.isReturnStatement) || []
  const cspPlugin = cspReturns.length === 1 ? cspReturns[0].expression : null
  const cspHook = cspPlugin && ts.isObjectLiteralExpression(cspPlugin)
    ? batchImportR8UniqueObjectMemberValue(cspPlugin, 'transformIndexHtml') : null
  const cspMembers = cspHook && ts.isObjectLiteralExpression(cspHook) ? batchImportR8FindObjectMembers(cspHook, 'handler') : []
  const cspHandler = cspMembers.length === 1 && ts.isMethodDeclaration(cspMembers[0]) ? cspMembers[0] : null
  const cspApproved = !!cspDefinition && cspDefinition.parameters.length === 0 &&
    !!cspPlugin && ts.isObjectLiteralExpression(cspPlugin) && cspPlugin.properties.length === 2 &&
    batchImportR8HasUniqueStaticObjectProperties(cspPlugin) &&
    batchImportR8StringLiteral(batchImportR8UniqueObjectMemberValue(cspPlugin, 'name'), 'myhub-main-renderer-csp-dev-hmr') &&
    !!cspHandler?.body && cspHook.properties.length === 2 &&
    batchImportR8StringLiteral(batchImportR8UniqueObjectMemberValue(cspHook, 'order'), 'post') &&
    batchImportR8HasGuardedReturn(cspHandler.body, (condition) =>
      batchImportR8ContainsPropertyPath(condition, 'context.server') && batchImportR8ContainsPropertyPath(condition, 'context.filename')) &&
    batchImportR8FindCallExpressions(cspHandler.body, 'html.replace').length === 1
  const approvedPlugins = !!plugins && ts.isArrayLiteralExpression(plugins) && vuePlugins.length === 1 &&
    (plugins.elements.length === 1 || (plugins.elements.length === 2 && plugins.elements[0] === vuePlugins[0] &&
      cspApproved && ts.isCallExpression(plugins.elements[1]) &&
      batchImportR8PropertyPath(plugins.elements[1].expression) === 'mainRendererCspDevPlugin' && plugins.elements[1].arguments.length === 0))
  const base = batchImportR8UniqueObjectMemberValue(config, 'base')
  const publicDir = batchImportR8UniqueObjectMemberValue(config, 'publicDir')
  const build = batchImportR8UniqueObjectMemberValue(config, 'build')
  const rollup = build && ts.isObjectLiteralExpression(build) ? batchImportR8UniqueObjectMemberValue(build, 'rollupOptions') : null
  const input = rollup && ts.isObjectLiteralExpression(rollup) ? batchImportR8UniqueObjectMemberValue(rollup, 'input') : null
  const inputNames = input && ts.isObjectLiteralExpression(input) ? input.properties.map((property) => property.name.text) : []
  const expectedInputs = inputNames.length === 3 && inputNames.includes('main') && inputNames.includes('pet') && inputNames.includes('video-player') &&
    batchImportR8ResolveInput(batchImportR8UniqueObjectMemberValue(input, 'main'), 'index.html') &&
    batchImportR8ResolveInput(batchImportR8UniqueObjectMemberValue(input, 'pet'), 'pet.html') &&
    batchImportR8ResolveInput(batchImportR8UniqueObjectMemberValue(input, 'video-player'), 'public/html/video-player.html')
  const server = batchImportR8UniqueObjectMemberValue(config, 'server')
  const port = batchImportR8UniqueObjectMemberValue(server, 'port')
  const host = batchImportR8UniqueObjectMemberValue(server, 'host')
  const strictPort = batchImportR8UniqueObjectMemberValue(server, 'strictPort')
  const open = batchImportR8UniqueObjectMemberValue(server, 'open')
  const serverNames = server && ts.isObjectLiteralExpression(server)
    ? server.properties.map((property) => property.name.text) : []
  const approvedServerProperties = serverNames.length === 4 && ['port', 'host', 'strictPort', 'open'].every((name) => serverNames.includes(name))
  const cacheMembers = batchImportR8FindObjectMembers(config, 'cacheDir')
  const cacheValue = cacheMembers.length === 1 ? batchImportR8ObjectMemberValue(cacheMembers[0]) : null
  const ownedCache = !!cacheValue && ts.isCallExpression(cacheValue) && ts.isIdentifier(cacheValue.expression) &&
    cacheValue.expression.text === 'resolve' && cacheValue.arguments.length === 2 &&
    ts.isIdentifier(cacheValue.arguments[0]) && cacheValue.arguments[0].text === '__dirname' &&
    batchImportR8StringLiteral(cacheValue.arguments[1], '../vite-cache')
  const portGood = !!port && ts.isNumericLiteral(port) && port.text === '5173'
  const openGood = !!open && open.kind === ts.SyntaxKind.FalseKeyword
  const productProfile = portGood && batchImportR8StringLiteral(host, '0.0.0.0') &&
    !!strictPort && strictPort.kind === ts.SyntaxKind.FalseKeyword && openGood && cacheMembers.length === 0
  const ownedProfile = portGood && batchImportR8StringLiteral(host, '127.0.0.1') &&
    !!strictPort && strictPort.kind === ts.SyntaxKind.TrueKeyword && openGood && ownedCache
  if (!approvedPlugins || !approvedServerProperties || !batchImportR8StringLiteral(base, './') || !batchImportR8StringLiteral(publicDir, 'public') ||
      !expectedInputs || (!productProfile && !ownedProfile)) {
    throw new Error('R8 Vite config must preserve Vue, asset paths, renderer/pet/video inputs, and server settings')
  }
  const profile = productProfile ? 'product' : 'owned'
  return Object.freeze({
    file: 'vite.config.js',
    vuePlugin: '@vitejs/plugin-vue',
    profile,
    base: './',
    publicDir: 'public',
    inputs: Object.freeze({ main: 'index.html', pet: 'pet.html', videoPlayer: 'public/html/video-player.html' }),
    cacheDirExpression: productProfile ? null : "resolve(__dirname, '../vite-cache')",
    server: Object.freeze({
      port: 5173,
      host: productProfile ? '0.0.0.0' : '127.0.0.1',
      strictPort: ownedProfile,
      open: false,
    }),
  })
}

function batchImportR8FindCallExpressions(node, calleePath) {
  const found = []
  walkBatchImportR8Ts(node, (candidate) => {
    if (ts.isCallExpression(candidate) && batchImportR8PropertyPath(candidate.expression) === calleePath) found.push(candidate)
  })
  return found
}

function batchImportR8HasDirectCall(node, calleePath) {
  return batchImportR8FindCallExpressions(node, calleePath).length > 0
}

function batchImportR8ContainsPropertyPath(node, expectedPath) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (batchImportR8PropertyPath(candidate) === expectedPath) found = true
  })
  return found
}

function batchImportR8ContainsAssignment(node, leftPath, rightLiteral) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (!ts.isBinaryExpression(candidate) || candidate.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
        batchImportR8PropertyPath(candidate.left) !== leftPath) return
    const rightMatches = typeof rightLiteral === 'boolean'
      ? candidate.right.kind === (rightLiteral ? ts.SyntaxKind.TrueKeyword : ts.SyntaxKind.FalseKeyword)
      : batchImportR8StringLiteral(candidate.right, rightLiteral)
    if (rightMatches) found = true
  })
  return found
}

function batchImportR8ContainsStringLiteral(node, expected) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (batchImportR8StringLiteral(candidate, expected)) found = true
  })
  return found
}

function batchImportR8HasCallWithFirstString(node, calleePath, firstArgument) {
  return batchImportR8FindCallExpressions(node, calleePath).some((call) => batchImportR8StringLiteral(call.arguments[0], firstArgument))
}

function batchImportR8HasCallWithPaths(node, calleePath, expectedPaths) {
  return batchImportR8FindCallExpressions(node, calleePath).some((call) =>
    expectedPaths.every((expected) => call.arguments.some((argument) => batchImportR8ContainsPropertyPath(argument, expected))))
}

function batchImportR8HasReturnInStatement(statement) {
  if (!statement) return false
  if (ts.isReturnStatement(statement)) return true
  return ts.isBlock(statement) && statement.statements.some(ts.isReturnStatement)
}

function batchImportR8HasGuardedReturn(node, conditionCheck) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (ts.isIfStatement(candidate) && conditionCheck(candidate.expression) && batchImportR8HasReturnInStatement(candidate.thenStatement)) found = true
  })
  return found
}

function batchImportR8HasTypeofStringGuard(node, expectedPath) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (!ts.isBinaryExpression(candidate) || candidate.operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return
    const left = candidate.left
    const right = candidate.right
    if (ts.isTypeOfExpression(left) && batchImportR8PropertyPath(left.expression) === expectedPath && batchImportR8StringLiteral(right, 'string')) found = true
  })
  return found
}

function batchImportR8HasNegatedPropertyPath(node, expectedPath) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (ts.isPrefixUnaryExpression(candidate) && candidate.operator === ts.SyntaxKind.ExclamationToken &&
        batchImportR8PropertyPath(candidate.operand) === expectedPath) found = true
  })
  return found
}

function batchImportR8HasNegatedCall(node, calleePath) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (ts.isPrefixUnaryExpression(candidate) && candidate.operator === ts.SyntaxKind.ExclamationToken &&
        ts.isCallExpression(candidate.operand) && batchImportR8PropertyPath(candidate.operand.expression) === calleePath) found = true
  })
  return found
}

function batchImportR8FlattenLogicalOr(node) {
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
    return [...batchImportR8FlattenLogicalOr(node.left), ...batchImportR8FlattenLogicalOr(node.right)]
  }
  return [node]
}

function batchImportR8HasInvalidImportInputGuard(fn) {
  if (!fn || !fn.body) return false
  let found = false
  walkBatchImportR8Ts(fn.body, (candidate) => {
    if (!ts.isIfStatement(candidate) || !ts.isBinaryExpression(candidate.expression) ||
        candidate.expression.operatorToken.kind !== ts.SyntaxKind.BarBarToken) return
    const condition = candidate.expression
    const terms = batchImportR8FlattenLogicalOr(condition)
    const plainObjectReject = terms.some((term) => batchImportR8HasNegatedCall(term, 'isPlainObjectImport') &&
      batchImportR8FindCallExpressions(term, 'isPlainObjectImport').some((call) => batchImportR8PropertyPath(call.arguments[0]) === 'input'))
    if (plainObjectReject && batchImportR8HasTypeofStringGuard(condition, 'input.pageId') &&
        batchImportR8HasTypeofStringGuard(condition, 'input.pageResourceType') &&
        batchImportR8HasNegatedPropertyPath(condition, 'input.pageId') &&
        batchImportR8HasNegatedPropertyPath(condition, 'input.pageResourceType') &&
        batchImportR8HasCallWithFirstString(candidate.thenStatement, 'importSourceFail', 'INVALID_INPUT')) found = true
  })
  return found
}

function batchImportR8HasInvalidSourceTokenGuard(fn) {
  if (!fn || !fn.body) return false
  let found = false
  walkBatchImportR8Ts(fn.body, (candidate) => {
    if (!ts.isIfStatement(candidate) || !ts.isBinaryExpression(candidate.expression) ||
        candidate.expression.operatorToken.kind !== ts.SyntaxKind.BarBarToken) return
    const condition = candidate.expression
    const terms = batchImportR8FlattenLogicalOr(condition)
    const plainObjectReject = terms.some((term) => batchImportR8HasNegatedCall(term, 'isPlainObjectImport') &&
      batchImportR8FindCallExpressions(term, 'isPlainObjectImport').some((call) => batchImportR8PropertyPath(call.arguments[0]) === 'input'))
    if (plainObjectReject && batchImportR8HasTypeofStringGuard(condition, 'input.sourceToken') &&
        batchImportR8HasNegatedPropertyPath(condition, 'input.sourceToken') &&
        batchImportR8ContainsStringLiteral(candidate.thenStatement, 'INVALID_INPUT') &&
        batchImportR8ContainsPropertyPath(candidate.thenStatement, 'ok')) found = true
  })
  return found
}

function batchImportR8HasCancellationGuard(fn) {
  if (!fn || !fn.body) return false
  let found = false
  walkBatchImportR8Ts(fn.body, (candidate) => {
    if (ts.isIfStatement(candidate) && batchImportR8ContainsOrPair(candidate.expression,
      (node) => batchImportR8PropertyPath(node) === 'result.canceled',
      (node) => batchImportR8HasNegatedPropertyPath(node, 'result.filePaths.length')) &&
      batchImportR8HasCallWithFirstString(candidate.thenStatement, 'importSourceFail', 'CANCELLED')) found = true
  })
  return found
}

function batchImportR8HasGuardedImportFailure(fn, conditionCheck, code) {
  if (!fn || !fn.body) return false
  let found = false
  walkBatchImportR8Ts(fn.body, (candidate) => {
    if (ts.isIfStatement(candidate) && conditionCheck(candidate.expression) &&
        batchImportR8HasCallWithFirstString(candidate.thenStatement, 'importSourceFail', code)) found = true
  })
  return found
}

function batchImportR8HasElementAccessIndex(node, objectPath, index) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (ts.isElementAccessExpression(candidate) && batchImportR8PropertyPath(candidate.expression) === objectPath &&
        candidate.argumentExpression && ts.isNumericLiteral(candidate.argumentExpression) &&
        Number(candidate.argumentExpression.text) === index) found = true
  })
  return found
}

function batchImportR8HasComparison(node, leftPath, operatorKind, literal) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (!ts.isBinaryExpression(candidate) || candidate.operatorToken.kind !== operatorKind ||
        batchImportR8PropertyPath(candidate.left) !== leftPath) return
    const rightMatches = typeof literal === 'number'
      ? ts.isNumericLiteral(candidate.right) && Number(candidate.right.text) === literal
      : batchImportR8StringLiteral(candidate.right, literal)
    if (rightMatches) found = true
  })
  return found
}

function batchImportR8HasElementAccessComparison(node, objectPath, argumentName, operatorKind, literal) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (!ts.isBinaryExpression(candidate) || candidate.operatorToken.kind !== operatorKind || !ts.isElementAccessExpression(candidate.left)) return
    const access = candidate.left
    if (batchImportR8PropertyPath(access.expression) !== objectPath || !access.argumentExpression ||
        !ts.isIdentifier(access.argumentExpression) || access.argumentExpression.text !== argumentName ||
        !batchImportR8StringLiteral(candidate.right, literal)) return
    found = true
  })
  return found
}

function batchImportR8HasPathComparison(node, leftPath, operatorKind, rightPath) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (ts.isBinaryExpression(candidate) && candidate.operatorToken.kind === operatorKind &&
        batchImportR8PropertyPath(candidate.left) === leftPath && batchImportR8PropertyPath(candidate.right) === rightPath) found = true
  })
  return found
}

function batchImportR8FindCallIndex(node, calleePath, firstStringArgument) {
  const call = batchImportR8FindCallExpressions(node, calleePath)
    .find((candidate) => firstStringArgument === undefined || batchImportR8StringLiteral(candidate.arguments[0], firstStringArgument))
  return call ? call.getStart() : -1
}

function batchImportR8ContainsDeletePath(node, expectedPath) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (ts.isDeleteExpression(candidate) && batchImportR8PropertyPath(candidate.expression) === expectedPath) found = true
  })
  return found
}

function batchImportR8ContainsElementAccess(node, objectPath, argumentName) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (ts.isElementAccessExpression(candidate) && batchImportR8PropertyPath(candidate.expression) === objectPath &&
        candidate.argumentExpression && ts.isIdentifier(candidate.argumentExpression) && candidate.argumentExpression.text === argumentName) found = true
  })
  return found
}

function batchImportR8ContainsDeleteElementAccess(node, objectPath, argumentName) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (!ts.isDeleteExpression(candidate) || !ts.isElementAccessExpression(candidate.expression)) return
    const access = candidate.expression
    if (batchImportR8PropertyPath(access.expression) === objectPath && access.argumentExpression &&
        ts.isIdentifier(access.argumentExpression) && access.argumentExpression.text === argumentName) found = true
  })
  return found
}

function batchImportR8HasGuardedThrow(node, conditionCheck) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (ts.isIfStatement(candidate) && conditionCheck(candidate.expression) && (() => {
      let nestedThrow = false
      walkBatchImportR8Ts(candidate.thenStatement, (child) => { if (ts.isThrowStatement(child)) nestedThrow = true })
      return nestedThrow
    })()) found = true
  })
  return found
}

function batchImportR8HasGuardedCall(node, conditionCheck, calleePath) {
  let found = false
  walkBatchImportR8Ts(node, (candidate) => {
    if (ts.isIfStatement(candidate) && conditionCheck(candidate.expression) &&
        batchImportR8FindCallExpressions(candidate.thenStatement, calleePath).length > 0) found = true
  })
  return found
}

function batchImportR8FindStatementCallIndex(fn, calleePath, firstStringArgument) {
  if (!fn || !fn.body || !ts.isBlock(fn.body)) return -1
  return fn.body.statements.findIndex((statement) => batchImportR8FindCallExpressions(statement, calleePath)
    .some((call) => firstStringArgument === undefined || batchImportR8StringLiteral(call.arguments[0], firstStringArgument)))
}

function batchImportR8FindStatementIfIndex(fn, conditionCheck) {
  if (!fn || !fn.body || !ts.isBlock(fn.body)) return -1
  return fn.body.statements.findIndex((statement) => ts.isIfStatement(statement) && conditionCheck(statement.expression) &&
    batchImportR8HasReturnInStatement(statement.thenStatement))
}

function batchImportR8FindSecureHandler(registerFunction, channel) {
  const matches = batchImportR8FindCallExpressions(registerFunction.body, 'secureHandle').filter((call) =>
    batchImportR8StringLiteral(call.arguments[1], channel))
  if (matches.length !== 1 || !ts.isArrowFunction(matches[0].arguments[2]) || !ts.isBlock(matches[0].arguments[2].body)) return null
  return matches[0].arguments[2]
}

function batchImportR8DialogRequestHasMode(callback, mode) {
  const calls = batchImportR8FindCallExpressions(callback, 'dialog.showOpenDialog')
  if (calls.length !== 1 || calls[0].arguments.length < 2 || !ts.isObjectLiteralExpression(calls[0].arguments[1])) return false
  const properties = batchImportR8FindObjectMembers(calls[0].arguments[1], 'properties')
  const value = properties.length === 1 ? batchImportR8ObjectMemberValue(properties[0]) : null
  return !!value && ts.isArrayLiteralExpression(value) && value.elements.length === 1 && batchImportR8StringLiteral(value.elements[0], mode)
}

function batchImportR8AssertDialogHandlerSource(sourceFile) {
  const register = batchImportR8FindTopLevelFunction([sourceFile], 'registerIpcHandlers')
  if (register.length !== 1 || !register[0].body) throw new Error('R8 source contract failed: main-import-source-selection-token-lifecycle')
  const folder = batchImportR8FindSecureHandler(register[0], 'import-select-folder-source')
  const file = batchImportR8FindSecureHandler(register[0], 'import-select-file-source')
  const release = batchImportR8FindSecureHandler(register[0], 'import-source-release')
  const contractId = 'main-import-source-selection-token-lifecycle'
  const folderPolicy = folder && batchImportR8FindCallExpressions(folder.body, 'resolvePageImportPolicy')
  const folderDialog = folder && batchImportR8FindCallIndex(folder.body, 'dialog.showOpenDialog')
  const folderToken = folder && batchImportR8FindCallExpressions(folder.body, 'sourceToken.createSourceToken')
  const folderRealpath = folder && batchImportR8FindCallExpressions(folder.body, 'fs.realpathSync')
  const folderCancel = folder && batchImportR8HasCancellationGuard(folder)
  if (!folder || !file || !release || !batchImportR8HasInvalidImportInputGuard(folder) ||
      !batchImportR8HasTypeofStringGuard(folder.body, 'input.pageResourceType') || !batchImportR8HasCallWithPaths(folder.body,
        'resolvePageImportPolicy', ['input.pageId', 'input.pageResourceType']) || !batchImportR8HasGuardedReturn(folder.body,
        (condition) => ts.isPrefixUnaryExpression(condition) && condition.operator === ts.SyntaxKind.ExclamationToken &&
          batchImportR8PropertyPath(condition.operand) === 'pol.ok') ||
      !batchImportR8DialogRequestHasMode(folder, 'openDirectory') || !folderCancel || folderPolicy.length !== 1 ||
      folderDialog < 0 || folderRealpath.length !== 1 || !batchImportR8HasElementAccessIndex(folderRealpath[0].arguments[0], 'result.filePaths', 0) || folderToken.length !== 1 ||
      !batchImportR8HasCallWithPaths(folderToken[0], 'sourceToken.createSourceToken', ['event.sender.id', 'pol.canonicalPageId', 'pol.canonicalPageResourceType', 'snap', 'realPath']) ||
      !batchImportR8ContainsPropertyPath(folder.body, 'pol.policy.policyId') || !batchImportR8ContainsPropertyPath(folder.body, 'pol.policyVersion') ||
      !batchImportR8ContainsPropertyPath(folder.body, 'pol.policy.strategy') || !batchImportR8ContainsPropertyPath(folder.body, 'pol.policy.extensions') ||
      !batchImportR8ContainsStringLiteral(folderToken[0], 'folder')) {
    throw new Error('R8 source contract failed: ' + contractId)
  }
  const folderPolicyIndex = batchImportR8FindCallIndex(folder.body, 'resolvePageImportPolicy')
  const folderTokenIndex = batchImportR8FindCallIndex(folder.body, 'sourceToken.createSourceToken')
  const folderCancelIndex = batchImportR8FindCallIndex(folder.body, 'importSourceFail', 'CANCELLED')
  const folderInputStatementIndex = batchImportR8FindStatementCallIndex(folder, 'importSourceFail', 'INVALID_INPUT')
  const folderPolicyStatementIndex = batchImportR8FindStatementCallIndex(folder, 'resolvePageImportPolicy')
  const folderPolicyGuardStatementIndex = batchImportR8FindStatementIfIndex(folder, (condition) =>
    ts.isPrefixUnaryExpression(condition) && condition.operator === ts.SyntaxKind.ExclamationToken &&
    batchImportR8PropertyPath(condition.operand) === 'pol.ok')
  const folderDialogStatementIndex = batchImportR8FindStatementCallIndex(folder, 'dialog.showOpenDialog')
  const folderTokenStatementIndex = batchImportR8FindStatementCallIndex(folder, 'sourceToken.createSourceToken')
  const folderCancelStatementIndex = batchImportR8FindStatementCallIndex(folder, 'importSourceFail', 'CANCELLED')
  if (folderPolicyIndex < 0 || folderDialog <= folderPolicyIndex || folderCancelIndex <= folderDialog ||
      folderTokenIndex <= folderCancelIndex || folderInputStatementIndex < 0 ||
      folderPolicyStatementIndex <= folderInputStatementIndex || folderPolicyGuardStatementIndex <= folderPolicyStatementIndex ||
      folderDialogStatementIndex <= folderPolicyGuardStatementIndex || folderCancelStatementIndex >= folderTokenStatementIndex) {
    throw new Error('R8 source contract failed: ' + contractId)
  }

  const filePolicy = batchImportR8FindCallExpressions(file.body, 'resolvePageImportPolicy')
  const fileToken = batchImportR8FindCallExpressions(file.body, 'sourceToken.createSourceToken')
  const fileChosen = batchImportR8FindVariableDeclaration([sourceFile], 'chosen')
  const fileRealpath = batchImportR8FindCallExpressions(file.body, 'fs.realpathSync')
  const fileStat = batchImportR8FindCallExpressions(file.body, 'fs.statSync')
  const fileIsAccepted = batchImportR8FindVariableDeclaration([sourceFile], 'isAccepted')
  const filePolicyIndex = batchImportR8FindCallIndex(file.body, 'resolvePageImportPolicy')
  const fileCancelIndex = batchImportR8FindCallIndex(file.body, 'importSourceFail', 'CANCELLED')
  const fileTokenIndex = batchImportR8FindCallIndex(file.body, 'sourceToken.createSourceToken')
  const fileDialogIndex = batchImportR8FindCallIndex(file.body, 'dialog.showOpenDialog')
  const fileInputStatementIndex = batchImportR8FindStatementCallIndex(file, 'importSourceFail', 'INVALID_INPUT')
  const filePolicyStatementIndex = batchImportR8FindStatementCallIndex(file, 'resolvePageImportPolicy')
  const filePolicyGuardStatementIndex = batchImportR8FindStatementIfIndex(file, (condition) =>
    ts.isPrefixUnaryExpression(condition) && condition.operator === ts.SyntaxKind.ExclamationToken &&
    batchImportR8PropertyPath(condition.operand) === 'pol.ok')
  const fileDialogStatementIndex = batchImportR8FindStatementCallIndex(file, 'dialog.showOpenDialog')
  const fileCancelStatementIndex = batchImportR8FindStatementCallIndex(file, 'importSourceFail', 'CANCELLED')
  const fileTokenStatementIndex = batchImportR8FindStatementCallIndex(file, 'sourceToken.createSourceToken')
  if (!batchImportR8HasInvalidImportInputGuard(file) || !batchImportR8HasTypeofStringGuard(file.body, 'input.pageId') || !batchImportR8HasTypeofStringGuard(file.body, 'input.pageResourceType') ||
      !batchImportR8HasCallWithPaths(file.body, 'resolvePageImportPolicy', ['input.pageId', 'input.pageResourceType']) ||
      !batchImportR8HasGuardedReturn(file.body, (condition) => ts.isPrefixUnaryExpression(condition) &&
        condition.operator === ts.SyntaxKind.ExclamationToken && batchImportR8PropertyPath(condition.operand) === 'pol.ok') ||
      !batchImportR8DialogRequestHasMode(file, 'openFile') || !batchImportR8HasCancellationGuard(file) ||
      filePolicy.length !== 1 || fileToken.length !== 1 || filePolicyIndex < 0 || fileDialogIndex <= filePolicyIndex ||
      fileCancelIndex < 0 || fileTokenIndex <= fileDialogIndex || fileCancelIndex >= fileTokenIndex ||
      fileInputStatementIndex < 0 || filePolicyStatementIndex <= fileInputStatementIndex ||
      filePolicyGuardStatementIndex <= filePolicyStatementIndex || fileDialogStatementIndex <= filePolicyGuardStatementIndex ||
      fileCancelStatementIndex >= fileTokenStatementIndex ||
      !batchImportR8HasCallWithPaths(fileToken[0], 'sourceToken.createSourceToken', ['event.sender.id', 'pol.canonicalPageId', 'pol.canonicalPageResourceType', 'snap', 'realPath', 'ext']) ||
      !batchImportR8ContainsPropertyPath(file.body, 'pol.policy.policyId') || !batchImportR8ContainsPropertyPath(file.body, 'pol.policyVersion') ||
      !batchImportR8ContainsPropertyPath(file.body, 'pol.policy.strategy') || !batchImportR8ContainsPropertyPath(file.body, 'pol.policy.extensions') ||
      !batchImportR8ContainsStringLiteral(fileToken[0], 'file') ||
      fileChosen.length !== 1 || !batchImportR8HasElementAccessIndex(fileChosen[0].initializer, 'result.filePaths', 0) ||
      fileRealpath.length !== 1 || batchImportR8PropertyPath(fileRealpath[0].arguments[0]) !== 'chosen' ||
      fileStat.length !== 1 || batchImportR8PropertyPath(fileStat[0].arguments[0]) !== 'realPath' ||
      !batchImportR8ContainsCall(file.body, 'stat', 'isFile') || !batchImportR8HasGuardedImportFailure(file,
        (condition) => batchImportR8HasNegatedCall(condition, 'stat.isFile'), 'NOT_A_FILE') ||
      fileIsAccepted.length !== 1 || !fileIsAccepted[0].initializer ||
      !batchImportR8HasCallWithFirstString(fileIsAccepted[0].initializer, 'accepted.includes', '*') ||
      !batchImportR8HasDirectCall(fileIsAccepted[0].initializer, 'accepted.some') ||
      !batchImportR8HasComparison(fileIsAccepted[0].initializer, 'e', ts.SyntaxKind.ExclamationEqualsEqualsToken, '<folder>') ||
      !batchImportR8HasDirectCall(fileIsAccepted[0].initializer, 'e.toLowerCase') ||
      !batchImportR8HasDirectCall(fileIsAccepted[0].initializer, 'ext.toLowerCase') ||
      !batchImportR8HasCallWithPaths(file.body, 'path.extname', ['realPath']) ||
      !batchImportR8HasGuardedImportFailure(file,
        (condition) => batchImportR8HasNegatedPropertyPath(condition, 'isAccepted'), 'EXTENSION_NOT_ACCEPTED')) {
    throw new Error('R8 source contract failed: ' + contractId)
  }

  const releaseBody = release.body
  const senderGuard = batchImportR8HasGuardedReturn(releaseBody, (condition) => {
    let found = false
    walkBatchImportR8Ts(condition, (node) => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
          (batchImportR8PropertyPath(node.left) === 'st.source.webContentsId' && batchImportR8PropertyPath(node.right) === 'senderId' ||
           batchImportR8PropertyPath(node.right) === 'st.source.webContentsId' && batchImportR8PropertyPath(node.left) === 'senderId')) found = true
    })
    return found && batchImportR8HasNegatedPropertyPath(condition, 'st.ok')
  })
  const senderGuardIndex = batchImportR8FindStatementIfIndex(release, (condition) => {
    let found = false
    walkBatchImportR8Ts(condition, (node) => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
          batchImportR8PropertyPath(node.left) === 'st.source.webContentsId' && batchImportR8PropertyPath(node.right) === 'senderId') found = true
    })
    return found
  })
  const revokeIndex = batchImportR8FindStatementCallIndex(release, 'sourceToken.revokeSource')
  const revokeDraftIndex = batchImportR8FindStatementCallIndex(release, 'draftSession.revokeBySource')
  const senderId = batchImportR8FindVariableDeclaration([sourceFile], 'senderId')
  const sourceLookupIndex = batchImportR8FindStatementCallIndex(release, 'sourceToken.getSourceToken')
  let senderFailure = false
  walkBatchImportR8Ts(releaseBody, (node) => {
    if (ts.isIfStatement(node) && batchImportR8HasNegatedPropertyPath(node.expression, 'st.ok') &&
        batchImportR8HasReturnInStatement(node.thenStatement) &&
        batchImportR8ContainsStringLiteral(node.thenStatement, 'SOURCE_TOKEN_NOT_FOUND')) {
      let ownerMismatch = false
      walkBatchImportR8Ts(node.expression, (candidate) => {
        if (ts.isBinaryExpression(candidate) && candidate.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
            batchImportR8PropertyPath(candidate.left) === 'st.source.webContentsId' &&
            batchImportR8PropertyPath(candidate.right) === 'senderId') ownerMismatch = true
      })
      if (ownerMismatch) senderFailure = true
    }
  })
  if (!batchImportR8HasInvalidSourceTokenGuard(release) ||
      !batchImportR8HasCallWithPaths(releaseBody, 'sourceToken.getSourceToken', ['input.sourceToken']) || !senderGuard ||
      senderId.length !== 1 || batchImportR8PropertyPath(senderId[0].initializer) !== 'event.sender.id' ||
      !batchImportR8HasCallWithPaths(releaseBody, 'sourceToken.revokeSource', ['input.sourceToken']) || senderGuardIndex < 0 ||
      !senderFailure || sourceLookupIndex < 0 || sourceLookupIndex >= senderGuardIndex ||
      revokeIndex <= senderGuardIndex || revokeDraftIndex < revokeIndex ||
      !batchImportR8HasCallWithPaths(releaseBody, 'draftSession.revokeBySource', ['input.sourceToken'])) {
    throw new Error('R8 source contract failed: ' + contractId)
  }
}

function batchImportR8AssertBatchImportDialogSource(source) {
  const contractId = 'batch-import-dialog-confirm-cancel-state'
  const overlays = collectBatchImportR8TemplateElements(source.template, (node) => {
    const classes = batchImportR8TemplateAttributeValue(node, 'class')
    return typeof classes === 'string' && classes.split(/\s+/).includes('batch-import-overlay')
  })
  const dialogs = collectBatchImportR8TemplateElements(source.template, (node) => {
    const classes = batchImportR8TemplateAttributeValue(node, 'class')
    return typeof classes === 'string' && classes.split(/\s+/).includes('batch-import-content')
  })
  const primary = batchImportR8FindTopLevelFunction(source.scripts, 'handlePrimaryAction')
  const confirm = batchImportR8FindTopLevelFunction(source.scripts, 'handleConfirm')
  const cancel = batchImportR8FindTopLevelFunction(source.scripts, 'handleCancel')
  const confirmEmits = []
  for (const script of source.scripts) confirmEmits.push(...batchImportR8FindCallExpressions(script, 'emit').filter((call) =>
    batchImportR8StringLiteral(call.arguments[0], 'confirm')))
  const targetDescriptor = batchImportR8FindTopLevelVariableDeclaration(source.scripts, 'targetDescriptor')
  const confirmStats = batchImportR8FindTopLevelVariableDeclaration(source.scripts, 'confirmStats')
  const descriptorUsesPolicy = targetDescriptor.length === 1 && targetDescriptor[0].initializer &&
    batchImportR8ContainsPropertyPath(targetDescriptor[0].initializer, 'registeredCtx.value') &&
    batchImportR8ContainsPropertyPath(targetDescriptor[0].initializer, 'PRODUCTION_RESOURCE_CLASS_MAP')
  const preflightUsesPolicy = confirmStats.length === 1 && confirmStats[0].initializer &&
    batchImportR8ContainsPropertyPath(confirmStats[0].initializer, 'registeredCtx.value') &&
    batchImportR8ContainsPropertyPath(confirmStats[0].initializer, 'targetDescriptor.value') &&
    batchImportR8FindCallExpressions(confirmStats[0].initializer, 'preflightImportConflicts').length === 1
  const dialogNode = dialogs.length === 1 ? dialogs[0].node : null
  const openStep = primary.length === 1 ? primary[0].body : null
  const stepCalls = openStep ? batchImportR8FindCallExpressions(openStep, 'moveToLocalStep') : []
  const movesToMetadata = stepCalls.some((call) => batchImportR8StringLiteral(call.arguments[0], 'metadata'))
  const movesToConfirm = stepCalls.some((call) => batchImportR8StringLiteral(call.arguments[0], 'confirm'))
  const isConfirmStepGuard = (condition) => {
    const isWrongStep = (node) => ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
      batchImportR8PropertyPath(node.left) === 'localStep.value' && batchImportR8StringLiteral(node.right, 'confirm')
    if (isWrongStep(condition)) return true
    if (!ts.isBinaryExpression(condition) || condition.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken ||
        !isWrongStep(condition.left) || !ts.isPrefixUnaryExpression(condition.right) ||
        condition.right.operator !== ts.SyntaxKind.ExclamationToken || !ts.isParenthesizedExpression(condition.right.operand)) return false
    const exception = condition.right.operand.expression
    return ts.isBinaryExpression(exception) && exception.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      batchImportR8PropertyPath(exception.left) === 'props.streamlined' &&
      batchImportR8PropertyPath(exception.right) === 'showCandidatesView.value'
  }
  const closeBlocked = batchImportR8FindTopLevelVariableDeclaration(source.scripts, 'closeBlocked')
  const closeGuard = closeBlocked.length === 1 ? closeBlocked[0].initializer : null
  const closeCallback = closeGuard && ts.isCallExpression(closeGuard) &&
    batchImportR8PropertyPath(closeGuard.expression) === 'computed' && closeGuard.arguments.length === 1
    ? closeGuard.arguments[0] : null
  const closePolicy = closeCallback && ts.isArrowFunction(closeCallback) ? closeCallback.body : null
  const scanningException = closePolicy && ts.isBinaryExpression(closePolicy) &&
    closePolicy.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
    batchImportR8PropertyPath(closePolicy.left) === 'blocking.value' && ts.isPrefixUnaryExpression(closePolicy.right) &&
    closePolicy.right.operator === ts.SyntaxKind.ExclamationToken && closePolicy.right.operand
  const scanningConditions = scanningException && ts.isParenthesizedExpression(scanningException) ? scanningException.expression : null
  const scansCanClose = !!scanningConditions && ts.isBinaryExpression(scanningConditions) &&
    scanningConditions.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
    batchImportR8PropertyPath(scanningConditions.left) === 'props.streamlined' &&
    batchImportR8PropertyPath(scanningConditions.right) === 'showScanning.value'
  if (overlays.length !== 1 || dialogs.length !== 1 || !dialogNode ||
      batchImportR8TemplateAttributeValue(dialogNode, 'role') !== 'dialog' ||
      batchImportR8TemplateAttributeValue(dialogNode, 'aria-modal') !== 'true' ||
      primary.length !== 1 || confirm.length !== 1 || cancel.length !== 1 || confirmEmits.length !== 1 ||
      !batchImportR8FindCallExpressions(openStep, 'handleConfirm').length || !movesToMetadata || !movesToConfirm ||
      !batchImportR8ContainsPropertyPath(openStep, 'showCandidatesView.value') ||
      !batchImportR8ContainsPropertyPath(openStep, 'showMetadataView.value') ||
      !batchImportR8ContainsPropertyPath(openStep, 'showConfirmView.value') ||
      !batchImportR8HasGuardedReturn(confirm[0].body, (condition) => ts.isPrefixUnaryExpression(condition) &&
        condition.operator === ts.SyntaxKind.ExclamationToken && batchImportR8PropertyPath(condition.operand) === 'internalVisible.value') ||
      !batchImportR8HasGuardedReturn(confirm[0].body, (condition) => batchImportR8PropertyPath(condition) === 'blocking.value') ||
      !batchImportR8HasGuardedReturn(confirm[0].body, isConfirmStepGuard) ||
      !batchImportR8HasGuardedReturn(confirm[0].body, (condition) => batchImportR8HasComparison(condition, 'selected.length', ts.SyntaxKind.EqualsEqualsEqualsToken, 0)) ||
      batchImportR8FindCallExpressions(confirm[0].body, 'getSelectedCandidates').length !== 1 ||
      !batchImportR8ContainsStringLiteral(confirmEmits[0], 'confirm') ||
      !batchImportR8ContainsPropertyPath(confirmEmits[0], 'selected') || !batchImportR8ContainsPropertyPath(confirmEmits[0], 'commonTags.value') ||
      !batchImportR8HasGuardedReturn(cancel[0].body, (condition) => batchImportR8PropertyPath(condition) === 'blocking.value' ||
        (scansCanClose && batchImportR8PropertyPath(condition) === 'closeBlocked.value')) ||
      !batchImportR8ContainsPropertyPath(cancel[0].body, 'internalVisible.value') ||
      !batchImportR8HasCallWithFirstString(cancel[0].body, 'emit', 'close') ||
      batchImportR8FindCallExpressions(cancel[0].body, 'emit').some((call) => batchImportR8StringLiteral(call.arguments[0], 'confirm')) ||
      !descriptorUsesPolicy || !preflightUsesPolicy ||
      source.scripts.some((script) => batchImportR8FindCallExpressions(script, 'executeBatchImport').length > 0)) {
    throw new Error('R8 source contract failed: ' + contractId)
  }
}

function batchImportR8AssertElectronDevSource(sourceFile) {
  const contractId = 'electron-dev-isolated-launcher'
  const scripts = [sourceFile]
  const parseArgs = batchImportR8FindTopLevelFunction(scripts, 'parseArgs')
  const normalizeTemp = batchImportR8FindTopLevelFunction(scripts, 'normalizeTempDataInput')
  const buildEnv = batchImportR8FindTopLevelFunction(scripts, 'buildElectronEnv')
  const runLaunch = batchImportR8FindTopLevelFunction(scripts, 'runLaunch')
  const signalHandlers = batchImportR8FindTopLevelFunction(scripts, 'installSignalHandlers')
  const createSession = batchImportR8FindTopLevelFunction(scripts, 'createSession')
  const spawnViteIndex = runLaunch.length === 1 ? batchImportR8FindStatementCallIndex(runLaunch[0], 'spawnVite') : -1
  const isolateGuardIndex = runLaunch.length === 1 && runLaunch[0].body ? runLaunch[0].body.statements.findIndex((statement) =>
    ts.isIfStatement(statement) && batchImportR8ContainsPropertyPath(statement.expression, 'args.isolateMisuse') &&
    batchImportR8HasReturnInStatement(statement.thenStatement)) : -1
  const smokeGuardIndex = runLaunch.length === 1 && runLaunch[0].body ? runLaunch[0].body.statements.findIndex((statement) =>
    ts.isIfStatement(statement) && batchImportR8ContainsPropertyPath(statement.expression, 'args.smoke') &&
    batchImportR8ContainsPropertyPath(statement.expression, 'args.tempData') &&
    batchImportR8HasReturnInStatement(statement.thenStatement)) : -1
  const spawnElectronIndex = runLaunch.length === 1 ? batchImportR8FindStatementCallIndex(runLaunch[0], 'spawnElectron') : -1
  let afterSeparatorFailsIsolation = false
  if (parseArgs.length === 1 && parseArgs[0].body) walkBatchImportR8Ts(parseArgs[0].body, (node) => {
    if (!ts.isIfStatement(node) || batchImportR8PropertyPath(node.expression) !== 'afterSep') return
    if (batchImportR8ContainsPropertyPath(node.thenStatement, 'isolateMisuse') &&
        batchImportR8ContainsStringLiteral(node.thenStatement, '--temp-data') &&
        batchImportR8ContainsCall(node.thenStatement, 'args.electronArgs', 'push')) afterSeparatorFailsIsolation = true
  })
  if (parseArgs.length !== 1 || buildEnv.length !== 1 || runLaunch.length !== 1 || signalHandlers.length !== 1 || createSession.length !== 1 ||
      !batchImportR8ContainsStringLiteral(parseArgs[0], '--temp-data') || !batchImportR8ContainsStringLiteral(parseArgs[0], '--') ||
      !batchImportR8HasComparison(parseArgs[0], 'a', ts.SyntaxKind.EqualsEqualsEqualsToken, '--') ||
      !batchImportR8ContainsPropertyPath(parseArgs[0], 'afterSep') || !batchImportR8ContainsPropertyPath(parseArgs[0], 'isolateMisuse') ||
      !afterSeparatorFailsIsolation || normalizeTemp.length !== 1 ||
      !batchImportR8HasDirectCall(parseArgs[0], 'normalizeTempDataInput') ||
      !batchImportR8ContainsCall(normalizeTemp[0], 'path', 'isAbsolute') ||
      isolateGuardIndex < 0 || smokeGuardIndex < 0 ||
      spawnViteIndex < 0 || spawnElectronIndex <= spawnViteIndex || isolateGuardIndex >= spawnViteIndex || smokeGuardIndex >= spawnViteIndex ||
      !batchImportR8ContainsPropertyPath(buildEnv[0], 'env.GRM_TEMP_DATA_ROOT') ||
      !batchImportR8ContainsDeletePath(buildEnv[0], 'env.ELECTRON_RUN_AS_NODE') ||
      batchImportR8FindCallExpressions(runLaunch[0].body, 'spawnElectron').length !== 1 ||
      batchImportR8FindCallExpressions(runLaunch[0].body, 'session.killAll').length < 2 ||
      !batchImportR8ContainsCall(signalHandlers[0], 'session', 'killAll') ||
      !batchImportR8ContainsPropertyPath(createSession[0], 'killAll')) {
    throw new Error('R8 source contract failed: ' + contractId)
  }
}

function batchImportR8AssertFixturePreloadSource(sourceFile) {
  const contractId = 'r8-fixture-preload-default-off-owned-dialog'
  const scripts = [sourceFile]
  const resolveFixture = batchImportR8FindTopLevelFunction(scripts, 'resolveFixtureDirectory')
  const exactDialog = batchImportR8FindTopLevelFunction(scripts, 'isExactFolderDialogRequest')
  const installHarness = batchImportR8FindTopLevelFunction(scripts, 'installDialogFixtureHarness')
  const installHook = batchImportR8FindTopLevelFunction(scripts, 'installDialogHookAtElectronLoad')
  const topLevelOptIn = sourceFile.statements.some((statement) => ts.isIfStatement(statement) &&
    batchImportR8ContainsAndPair(statement.expression,
      (node) => batchImportR8PropertyEquals(node, 'process', 'type', 'browser'),
      (node) => batchImportR8HasElementAccessComparison(node, 'process.env', 'FLAG_ENV', ts.SyntaxKind.EqualsEqualsEqualsToken, '1')) &&
    batchImportR8FindCallExpressions(statement.thenStatement, 'installDialogHookAtElectronLoad').length === 1)
  const defaultOff = resolveFixture.length === 1 && batchImportR8HasGuardedReturn(resolveFixture[0].body, (condition) =>
    batchImportR8ContainsOrPair(condition,
      (node) => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
        batchImportR8PropertyPath(node.left) === 'processType' && batchImportR8StringLiteral(node.right, 'browser'),
      (node) => batchImportR8ContainsElementAccess(node, 'env', 'FLAG_ENV')))
  const ownedPaths = resolveFixture.length === 1 && batchImportR8ContainsPropertyPath(resolveFixture[0], 'env.GRM_TEMP_DATA_ROOT') &&
    batchImportR8ContainsElementAccess(resolveFixture[0], 'env', 'FIXTURE_ENV') &&
    batchImportR8HasElementAccessComparison(resolveFixture[0], 'env', 'FLAG_ENV', ts.SyntaxKind.ExclamationEqualsEqualsToken, '1') &&
    batchImportR8FindCallExpressions(resolveFixture[0], 'path.isAbsolute').length >= 2 &&
    batchImportR8ContainsPropertyPath(resolveFixture[0], 'OWNER_MARKER') && batchImportR8ContainsPropertyPath(resolveFixture[0], 'OWNER_SCOPE') &&
    batchImportR8ContainsPropertyPath(resolveFixture[0], 'marker.scope') && batchImportR8ContainsPropertyPath(resolveFixture[0], 'marker.version') &&
    batchImportR8ContainsPropertyPath(resolveFixture[0], 'marker.runId') && batchImportR8ContainsPropertyPath(resolveFixture[0], 'marker.tempRoot') &&
    batchImportR8ContainsPropertyPath(resolveFixture[0], 'marker.dataRoot') && batchImportR8ContainsPropertyPath(resolveFixture[0], 'marker.fixtureDir') &&
    batchImportR8ContainsCall(resolveFixture[0], 'fsImpl', 'lstatSync') && batchImportR8HasDirectCall(resolveFixture[0], 'realpath') &&
    batchImportR8HasDirectCall(resolveFixture[0], 'isStrictlyWithin') && batchImportR8HasDirectCall(resolveFixture[0], 'samePath')
  const exactFolder = exactDialog.length === 1 && batchImportR8ContainsStringLiteral(exactDialog[0], 'openDirectory') &&
    batchImportR8ContainsPropertyPath(exactDialog[0], 'DIALOG_TITLE') && batchImportR8ContainsStringLiteral(exactDialog[0], 'title') &&
    batchImportR8ContainsStringLiteral(exactDialog[0], 'properties') &&
    batchImportR8HasComparison(exactDialog[0], 'args.length', ts.SyntaxKind.ExclamationEqualsEqualsToken, 2) &&
    batchImportR8HasComparison(exactDialog[0], 'optionKeys.length', ts.SyntaxKind.ExclamationEqualsEqualsToken, 2) &&
    batchImportR8HasComparison(exactDialog[0], 'properties.length', ts.SyntaxKind.ExclamationEqualsEqualsToken, 1) &&
    batchImportR8HasDirectCall(exactDialog[0], 'Array.isArray') &&
    batchImportR8HasDirectCall(exactDialog[0], 'Reflect.ownKeys') &&
    batchImportR8HasDirectCall(exactDialog[0], 'Object.getPrototypeOf') &&
    batchImportR8HasDirectCall(exactDialog[0], 'Object.getOwnPropertyDescriptor') &&
    batchImportR8HasCallWithFirstString(exactDialog[0], 'optionKeys.includes', 'title') &&
    batchImportR8HasCallWithFirstString(exactDialog[0], 'optionKeys.includes', 'properties') &&
    batchImportR8ContainsPropertyPath(exactDialog[0], 'directoryMode.value')
  const rejectsUnexpectedRequest = installHarness.length === 1 && batchImportR8HasGuardedThrow(installHarness[0].body,
    (condition) => batchImportR8HasNegatedCall(condition, 'isExactFolderDialogRequest') &&
      batchImportR8FindCallExpressions(condition, 'isExactFolderDialogRequest').some((call) => batchImportR8PropertyPath(call.arguments[0]) === 'args'))
  const oneShotOwnedDialog = installHarness.length === 1 && batchImportR8ContainsPropertyPath(installHarness[0], 'activation.mode') &&
    batchImportR8ContainsPropertyPath(installHarness[0], 'activation.fixturePath') &&
    batchImportR8HasGuardedThrow(installHarness[0].body, (condition) => batchImportR8PropertyPath(condition) === 'attempted') &&
    batchImportR8HasGuardedThrow(installHarness[0].body, (condition) =>
      batchImportR8HasComparison(condition, 'activation.mode', ts.SyntaxKind.ExclamationEqualsEqualsToken, 'ready')) &&
    batchImportR8ContainsAssignment(installHarness[0].body, 'attempted', true) && rejectsUnexpectedRequest
  const missingLoaderGuardThrow = installHook.length === 1 && batchImportR8HasGuardedThrow(installHook[0].body, (condition) =>
    ts.isBinaryExpression(condition) && condition.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
    ts.isTypeOfExpression(condition.left) && batchImportR8PropertyPath(condition.left.expression) === 'originalLoad' &&
    batchImportR8StringLiteral(condition.right, 'function'))
  const electronRequestGuard = installHook.length === 1 && batchImportR8HasComparison(
    installHook[0].body, 'request', ts.SyntaxKind.ExclamationEqualsEqualsToken, 'electron')
  const installsObservedLoad = installHook.length === 1 && (() => {
    let found = false
    walkBatchImportR8Ts(installHook[0].body, (candidate) => {
      if (ts.isBinaryExpression(candidate) && candidate.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          batchImportR8PropertyPath(candidate.left) === 'moduleLoader._load' &&
          batchImportR8PropertyPath(candidate.right) === 'observedLoad') found = true
    })
    return found
  })()
  const catchRecovery = installHook.length === 1 && (() => {
    const catchBlocks = []
    walkBatchImportR8Ts(installHook[0].body, (candidate) => {
      if (ts.isTryStatement(candidate) && candidate.catchClause) catchBlocks.push(candidate.catchClause.block)
    })
    const throws = (block) => {
      let found = false
      walkBatchImportR8Ts(block, (candidate) => { if (ts.isThrowStatement(candidate)) found = true })
      return found
    }
    const restoresOwnedLoader = (block) => {
      let found = false
      walkBatchImportR8Ts(block, (candidate) => {
        if (!ts.isIfStatement(candidate) || !batchImportR8HasPathComparison(candidate.expression, 'moduleLoader._load',
          ts.SyntaxKind.EqualsEqualsEqualsToken, 'observedLoad')) return
        walkBatchImportR8Ts(candidate.thenStatement, (statement) => {
          if (ts.isBinaryExpression(statement) && statement.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
              batchImportR8PropertyPath(statement.left) === 'moduleLoader._load' &&
              batchImportR8PropertyPath(statement.right) === 'originalLoad') found = true
        })
      })
      return found
    }
    return catchBlocks.length === 2 && catchBlocks.every((block) => throws(block) && restoresOwnedLoader(block))
  })()
  const failClosedHook = installHook.length === 1 && batchImportR8ContainsPropertyPath(installHook[0], 'moduleLoader._load') &&
    batchImportR8ContainsPropertyPath(installHook[0], 'originalLoad') && batchImportR8ContainsPropertyPath(installHook[0], 'observedLoad') &&
    batchImportR8FindCallExpressions(installHook[0].body, 'originalLoad.apply').length === 1 &&
    batchImportR8FindCallExpressions(installHook[0].body, 'installDialogFixtureHarness').length === 1 &&
    batchImportR8ContainsStringLiteral(installHook[0], 'electron') && electronRequestGuard &&
    missingLoaderGuardThrow && installsObservedLoad && catchRecovery && topLevelOptIn
  if (!defaultOff || !ownedPaths || !exactFolder || !oneShotOwnedDialog || !failClosedHook) {
    throw new Error('R8 source contract failed: ' + contractId)
  }
}

function batchImportR8AssertPreloadLifecycleSource(sourceFile) {
  const contractId = 'r15-preload-lifecycle-owned-child'
  const scripts = [sourceFile]
  const removeEnv = batchImportR8FindTopLevelFunction(scripts, 'removeInheritedTaskEnvironment')
  const createRoots = batchImportR8FindTopLevelFunction(scripts, 'createOwnedRoots')
  const assertRoot = batchImportR8FindTopLevelFunction(scripts, 'assertOwnedRoot')
  const assertFixture = batchImportR8FindTopLevelFunction(scripts, 'assertApprovedFixture')
  const runElectron = batchImportR8FindTopLevelFunction(scripts, 'runElectron')
  const runScenario = batchImportR8FindTopLevelFunction(scripts, 'runScenario')
  const removeOwnedRoots = batchImportR8FindTopLevelFunction(scripts, 'removeOwnedRoots')
  const envClean = removeEnv.length === 1 && batchImportR8ContainsStringLiteral(removeEnv[0], 'NODE_OPTIONS') &&
    batchImportR8ContainsStringLiteral(removeEnv[0], 'GRM_') && batchImportR8ContainsStringLiteral(removeEnv[0], 'ELECTRON_') &&
    batchImportR8ContainsCall(removeEnv[0], 'Object', 'keys') && batchImportR8ContainsDeleteElementAccess(removeEnv[0], 'env', 'key')
  const ownedRoot = createRoots.length === 1 && assertRoot.length === 1 && batchImportR8ContainsCall(createRoots[0], 'os', 'tmpdir') &&
    batchImportR8ContainsCall(createRoots[0], 'fs', 'mkdtempSync') && batchImportR8ContainsPropertyPath(createRoots[0], 'R8_OWNER_SCOPE') &&
    batchImportR8ContainsPropertyPath(createRoots[0], 'roots.dataRoot') && batchImportR8ContainsPropertyPath(createRoots[0], 'roots.fixtureDir') &&
    batchImportR8ContainsCall(assertRoot[0], 'fs', 'lstatSync') && batchImportR8ContainsCall(assertRoot[0], 'fs', 'realpathSync') &&
    batchImportR8ContainsPropertyPath(assertRoot[0], 'OWNER_MARKER') && batchImportR8ContainsPropertyPath(assertRoot[0], 'PROBE_OWNER_SCOPE')
  const fixtureApproved = assertFixture.length === 1 && batchImportR8ContainsCall(assertFixture[0], 'preload', 'resolveFixtureDirectory') &&
    batchImportR8ContainsStringLiteral(assertFixture[0], 'ready') && batchImportR8ContainsPropertyPath(assertFixture[0], 'roots.fixtureDir')
  const childIsolated = runElectron.length === 1 && batchImportR8HasCallWithPaths(runElectron[0], 'spawn', [
    'ELECTRON_PATH', 'roots.profileRoot', 'roots.appRoot',
  ]) && batchImportR8FindCallExpressions(runElectron[0], 'spawn').length === 1 &&
    batchImportR8ContainsPropertyPath(runElectron[0], 'ELECTRON_PATH') && batchImportR8ContainsPropertyPath(runElectron[0], 'roots.profileRoot') &&
    batchImportR8ContainsPropertyPath(runElectron[0], 'roots.appRoot') && batchImportR8ContainsPropertyPath(runElectron[0], 'roots.dataRoot') &&
    batchImportR8ContainsStringLiteral(runElectron[0], '--user-data-dir=') &&
    batchImportR8ContainsElementAccess(runElectron[0], 'env', 'FLAG_ENV') &&
    batchImportR8ContainsElementAccess(runElectron[0], 'env', 'FIXTURE_ENV') &&
    batchImportR8ContainsElementAccess(runElectron[0], 'env', 'TEMP_DATA_ENV') &&
    batchImportR8HasDirectCall(runElectron[0], 'removeInheritedTaskEnvironment') &&
    batchImportR8ContainsCall(runElectron[0], 'driver', 'createNodeRequireOption') &&
    batchImportR8ContainsCall(runElectron[0], 'child', 'kill') && batchImportR8ContainsCall(runElectron[0], 'child', 'once') &&
    batchImportR8ContainsStringLiteral(runElectron[0], 'close')
  const removeOwnedRootPath = removeOwnedRoots.length === 1 && batchImportR8FindCallExpressions(removeOwnedRoots[0].body, 'fs.rmSync').length === 1 &&
    batchImportR8FindCallIndex(removeOwnedRoots[0].body, 'assertOwnedRoot') <
      batchImportR8FindCallIndex(removeOwnedRoots[0].body, 'fs.rmSync') &&
    batchImportR8ContainsPropertyPath(removeOwnedRoots[0].body, 'rootReal')
  const cleanupFinally = runScenario.length === 1 && (() => {
    let valid = false
    walkBatchImportR8Ts(runScenario[0].body, (node) => {
      if (!ts.isTryStatement(node) || !node.finallyBlock) return
      const finallyCalls = batchImportR8FindCallExpressions(node.finallyBlock, 'removeOwnedRoots')
      if (finallyCalls.length && batchImportR8HasGuardedCall(node.finallyBlock,
        (condition) => batchImportR8ContainsPropertyPath(condition, 'childExited'), 'removeOwnedRoots')) valid = true
    })
    return valid && removeOwnedRootPath && batchImportR8ContainsPropertyPath(runScenario[0].body, 'result.pidExited')
  })()
  if (!envClean || !ownedRoot || !fixtureApproved || !childIsolated || !cleanupFinally) {
    throw new Error('R8 source contract failed: ' + contractId)
  }
}

function batchImportR8VerifySourceContracts(fsImpl, rootPath, rootRealPath) {
  if (BATCH_IMPORT_R8_SOURCE_CONTRACTS.length !== 5 ||
      new Set(BATCH_IMPORT_R8_SOURCE_CONTRACTS.map((item) => item.file)).size !== 5 ||
      new Set(BATCH_IMPORT_R8_SOURCE_CONTRACTS.map((item) => item.contractId)).size !== 5 ||
      BATCH_IMPORT_R8_SOURCE_CONTRACTS.some((item) => item.version !== 1 || !Array.isArray(item.checks) ||
        item.checks.length === 0 || new Set(item.checks).size !== item.checks.length)) {
    throw new Error('R8 fixed source contracts are invalid')
  }
  const sourceByFile = new Map(BATCH_IMPORT_R8_SOURCE_CONTRACTS.map((contract) => [contract.file,
    String(readBatchImportR8SourceFile(fsImpl, rootPath, rootRealPath, contract.file, 'utf8'))]))
  const dialogHandler = parseBatchImportR8JsSource('electron/ipc/dialog-handlers.js', sourceByFile.get('electron/ipc/dialog-handlers.js'))
  const batchDialog = parseBatchImportR8VueSource('src/components/BatchImportDialog.vue', sourceByFile.get('src/components/BatchImportDialog.vue'))
  const electronDev = parseBatchImportR8JsSource('scripts/electron-dev.cjs', sourceByFile.get('scripts/electron-dev.cjs'))
  const fixturePreload = parseBatchImportR8JsSource('scripts/round23-batch-import-dialog-fixture-preload.cjs',
    sourceByFile.get('scripts/round23-batch-import-dialog-fixture-preload.cjs'))
  const preloadLifecycle = parseBatchImportR8JsSource('src/tests/helpers/round23-batch-import-preload-lifecycle.cjs',
    sourceByFile.get('src/tests/helpers/round23-batch-import-preload-lifecycle.cjs'))
  batchImportR8AssertDialogHandlerSource(dialogHandler)
  batchImportR8AssertBatchImportDialogSource(batchDialog)
  batchImportR8AssertElectronDevSource(electronDev)
  batchImportR8AssertFixturePreloadSource(fixturePreload)
  batchImportR8AssertPreloadLifecycleSource(preloadLifecycle)
  return Object.freeze(BATCH_IMPORT_R8_SOURCE_CONTRACTS.map((contract) => Object.freeze({
    file: contract.file,
    contractId: contract.contractId,
    version: contract.version,
    checks: contract.checks,
  })))
}

function buildBatchImportR8SourceEvidence(fsImpl, rootPath, rootRealPath) {
  const protectedSourceContracts = batchImportR8VerifySourceContracts(fsImpl, rootPath, rootRealPath)
  const textByFile = new Map()
  for (const relativePath of BATCH_IMPORT_R8_UI_SOURCE_FILES) {
    textByFile.set(relativePath, String(readBatchImportR8SourceFile(fsImpl, rootPath, rootRealPath, relativePath, 'utf8')))
  }
  const coordinatorSourceText = String(readBatchImportR8SourceFile(
    fsImpl, rootPath, rootRealPath, BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE, 'utf8',
  ))
  const entryTextByFile = new Map(BATCH_IMPORT_R8_ENTRY_SOURCE_FILES.map((relativePath) =>
    [relativePath, String(readBatchImportR8SourceFile(fsImpl, rootPath, rootRealPath, relativePath, 'utf8'))]))
  const parsed = new Map(BATCH_IMPORT_R8_UI_SOURCE_FILES.map((relativePath) =>
    [relativePath, parseBatchImportR8VueSource(relativePath, textByFile.get(relativePath))]))
  const nav = assertBatchImportR8EntrySourceContract(parsed.get('src/components/app-shell/AppNavMenu.vue'))
  const sidebar = assertBatchImportR8SidebarSourceContract(parsed.get('src/components/app-shell/AppSidebar.vue'))
  const app = assertBatchImportR8AppHostSourceContract(parsed.get('src/App.vue'))
  const host = assertBatchImportR8GlobalHostSourceContract(parsed.get('src/components/app-shell/GlobalBatchImportHost.vue'))
  const coordinator = assertBatchImportR8CoordinatorSourceContract(
    parseBatchImportR8TsSource(BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE, coordinatorSourceText),
  )
  const entry = Object.freeze({
    html: assertBatchImportR8HtmlEntrySourceContract(parseBatchImportR8HtmlSource(
      'index.html', entryTextByFile.get('index.html'),
    )),
    main: assertBatchImportR8MainSourceContract(parseBatchImportR8TsSource(
      'src/main.ts', entryTextByFile.get('src/main.ts'),
    )),
    vite: assertBatchImportR8ViteSourceContract(parseBatchImportR8JsSource(
      'vite.config.js', entryTextByFile.get('vite.config.js'),
    )),
  })
  return Object.freeze({
    contract: 'round23-batch-import-source-qualification',
    version: 2,
    protectedSourceContracts,
    navigation: nav,
    sidebar,
    app,
    host,
    coordinator,
    entry,
  })
}

function verifyBatchImportR8Anchors(options = {}) {
  const overrideKeys = [
    'anchorOptions', 'appAnchorProfiles', 'coordinatorSourceFile', 'entrySourceFiles', 'runnerMarkers',
    'sourceAnchors', 'sourceContracts', 'sourceContractFiles', 'protectedSourceContracts', 'uiSourceFiles', 'sourceEvidence',
  ]
  if (overrideKeys.some((key) => Object.prototype.hasOwnProperty.call(options, key))) {
    throw new Error('R8 source contract overrides are not permitted')
  }
  const fsImpl = options.fsImpl || fs
  const rootPath = options.root || ROOT
  const runnerPath = options.runnerPath || __filename
  if (!path.isAbsolute(rootPath) || !path.isAbsolute(runnerPath)) throw new Error('R8 source contract requires absolute roots')
  if (fsImpl === fs && (!sameBatchImportR8Path(rootPath, ROOT) || !sameBatchImportR8Path(runnerPath, __filename))) {
    throw new Error('R8 production source roots are fixed to the active project and runner')
  }
  const root = path.resolve(rootPath)
  const rootStat = fsImpl.lstatSync(root)
  if (batchImportR8IsReparsePoint(rootStat) || !rootStat.isDirectory()) throw new Error('R8 project root must be a real directory')
  const rootRealPath = batchImportR8Realpath(fsImpl, root)
  if (!sameBatchImportR8Path(rootRealPath, root)) throw new Error('R8 project root realpath was redirected')
  const semanticSourceFiles = [...BATCH_IMPORT_R8_UI_SOURCE_FILES, BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE, ...BATCH_IMPORT_R8_ENTRY_SOURCE_FILES]
  const contractSourceFiles = BATCH_IMPORT_R8_SOURCE_CONTRACTS.map((contract) => contract.file)
  if (BATCH_IMPORT_R8_SOURCE_CONTRACTS.length !== 5 || BATCH_IMPORT_R8_UI_SOURCE_FILES.length !== 4 || BATCH_IMPORT_R8_ENTRY_SOURCE_FILES.length !== 3 ||
      new Set(contractSourceFiles).size !== 5 ||
      new Set(BATCH_IMPORT_R8_UI_SOURCE_FILES).size !== 4 ||
      new Set(BATCH_IMPORT_R8_ENTRY_SOURCE_FILES).size !== 3 || new Set(semanticSourceFiles).size !== 8 ||
      semanticSourceFiles.some((file) => contractSourceFiles.includes(file))) {
    throw new Error('R8 fixed source lists are invalid or overlap')
  }
  const sourceEvidence = buildBatchImportR8SourceEvidence(fsImpl, root, rootRealPath)

  const relativeRunner = path.relative(root, path.resolve(runnerPath)).replace(/\\/g, '/')
  if (relativeRunner !== 'scripts/round23-electron-accept.cjs') throw new Error('R8 runner path is not the fixed project runner')
  const runnerSource = String(readBatchImportR8SourceFile(fsImpl, root, rootRealPath, relativeRunner, 'utf8'))
  const runnerLines = runnerSource.split(/\r?\n/).map((line) => line.trimStart())
  const verifiedRunnerMarkers = BATCH_IMPORT_R8_RUNNER_ANCHOR_LINES.map((marker) => {
    const count = runnerLines.filter((line) => line.startsWith(marker)).length
    if (count !== 1) throw new Error('R8 runner anchor must occur exactly once: ' + marker)
    return marker
  })
  return Object.freeze({
    sourceEvidence,
    runner: Object.freeze({ file: relativeRunner, contractVersion: BATCH_IMPORT_R8_CONTROL_CONTRACT.version, markers: Object.freeze(verifiedRunnerMarkers) }),
  })
}

function createBatchImportR8Roots(tempParent = os.tmpdir()) {
  if (typeof tempParent !== 'string' || !path.isAbsolute(tempParent)) throw new Error('R8 temp parent must be absolute')
  const fsTempParent = fs.realpathSync(tempParent)
  if (!fs.statSync(fsTempParent).isDirectory()) throw new Error('R8 temp parent must be a directory')
  const osTempReal = fs.realpathSync(os.tmpdir())
  if (!sameBatchImportR8Path(fsTempParent, osTempReal) && !isStrictlyWithinBatchImportR8(osTempReal, fsTempParent)) {
    throw new Error('R8 temp parent must be within the OS temp directory')
  }
  let tempRoot = null
  try {
    tempRoot = fs.mkdtempSync(path.join(fsTempParent, 'grm-batch-import-cdp-r8-'))
    const root = fs.realpathSync(tempRoot)
    const rootStat = fs.lstatSync(root)
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory() || !isStrictlyWithinBatchImportR8(fsTempParent, root)) {
      throw new Error('R8 owned temp root is not a real child of the approved temp parent')
    }

    const acceptDir = path.join(root, 'accept')
    const dataRoot = path.join(root, 'data')
    const profileRoot = path.join(root, 'profile')
    const fixtureDir = path.join(dataRoot, 'fixtures', 'batch-import-source')
    for (const directory of [acceptDir, dataRoot, profileRoot, path.dirname(fixtureDir), fixtureDir]) {
      if (fs.existsSync(directory)) throw new Error('R8 fresh root path already exists: ' + path.basename(directory))
      fs.mkdirSync(directory)
    }

    const runId = crypto.randomUUID()
    const ownerMarkerValue = JSON.stringify({
      scope: BATCH_IMPORT_R8_OWNER_SCOPE,
      version: 1,
      runId,
      tempRoot: root,
      dataRoot,
      fixtureDir,
    })
    fs.writeFileSync(path.join(root, BATCH_IMPORT_R8_OWNER_MARKER), ownerMarkerValue, { flag: 'wx' })
    fs.writeFileSync(path.join(dataRoot, BATCH_IMPORT_R8_OWNER_MARKER), ownerMarkerValue, { flag: 'wx' })

    let cleaned = false
    const roots = {
      tempRoot: root,
      acceptDir,
      dataRoot,
      profileRoot,
      fixtureDir,
      runId,
      ownerMarkerValue,
      cleanup() {
        if (cleaned) return false
        const realRoot = fs.realpathSync(root)
        const st = fs.lstatSync(realRoot)
        const markerPath = path.join(realRoot, BATCH_IMPORT_R8_OWNER_MARKER)
        const markerStat = fs.lstatSync(markerPath)
        const marker = fs.readFileSync(markerPath, 'utf8')
        if (!sameBatchImportR8Path(realRoot, root) || st.isSymbolicLink() || !st.isDirectory() ||
            markerStat.isSymbolicLink() || !markerStat.isFile() || marker !== ownerMarkerValue) {
          throw new Error('R8 cleanup ownership proof failed; root preserved')
        }
        if (!isStrictlyWithinBatchImportR8(fsTempParent, realRoot)) throw new Error('R8 cleanup root escaped approved temp parent; root preserved')
        fs.rmSync(realRoot, { recursive: true, force: false })
        cleaned = true
        return true
      },
    }
    verifyBatchImportR8Roots(roots)
    return roots
  } catch (error) {
    if (tempRoot) {
      try {
        const realRoot = fs.realpathSync(tempRoot)
        const st = fs.lstatSync(realRoot)
        if (st.isDirectory() && !st.isSymbolicLink() && isStrictlyWithinBatchImportR8(fsTempParent, realRoot)) {
          fs.rmSync(realRoot, { recursive: true, force: true })
        }
      } catch (_) { /* Preserve the original failure and never guess at a cleanup target. */ }
    }
    throw error
  }
}

function verifyBatchImportR8Roots(roots, fsImpl = fs) {
  if (!roots || typeof roots !== 'object') throw new Error('R8 roots are required')
  const fields = ['tempRoot', 'acceptDir', 'dataRoot', 'profileRoot', 'fixtureDir']
  for (const field of fields) if (typeof roots[field] !== 'string' || !path.isAbsolute(roots[field])) throw new Error('R8 root must be absolute: ' + field)
  const real = (value) => {
    const fn = fsImpl.realpathSync && fsImpl.realpathSync.native ? fsImpl.realpathSync.native : fsImpl.realpathSync
    return path.resolve(fn(value))
  }
  const tempRoot = real(roots.tempRoot)
  const dataRoot = real(roots.dataRoot)
  const acceptDir = real(roots.acceptDir)
  const profileRoot = real(roots.profileRoot)
  const fixtureDir = real(roots.fixtureDir)
  const osTemp = real(os.tmpdir())
  if (!sameBatchImportR8Path(tempRoot, roots.tempRoot) ||
      !isStrictlyWithinBatchImportR8(osTemp, tempRoot) ||
      !sameBatchImportR8Path(dataRoot, path.join(tempRoot, 'data')) ||
      !sameBatchImportR8Path(acceptDir, path.join(tempRoot, 'accept')) ||
      !sameBatchImportR8Path(profileRoot, path.join(tempRoot, 'profile')) ||
      !sameBatchImportR8Path(fixtureDir, path.join(dataRoot, 'fixtures', 'batch-import-source')) ||
      !isStrictlyWithinBatchImportR8(dataRoot, fixtureDir)) throw new Error('R8 fresh root layout/realpath mismatch')

  const markerPath = path.join(tempRoot, BATCH_IMPORT_R8_OWNER_MARKER)
  const dataMarkerPath = path.join(dataRoot, BATCH_IMPORT_R8_OWNER_MARKER)
  const markerStat = fsImpl.lstatSync(markerPath)
  const dataMarkerStat = fsImpl.lstatSync(dataMarkerPath)
  if (markerStat.isSymbolicLink() || !markerStat.isFile() || dataMarkerStat.isSymbolicLink() || !dataMarkerStat.isFile()) {
    throw new Error('R8 ownership marker is not a regular file')
  }
  const markerValue = fsImpl.readFileSync(markerPath, 'utf8')
  if (!markerValue || markerValue !== fsImpl.readFileSync(dataMarkerPath, 'utf8') ||
      markerValue !== roots.ownerMarkerValue) throw new Error('R8 ownership markers do not match')
  const marker = JSON.parse(markerValue)
  if (marker.scope !== BATCH_IMPORT_R8_OWNER_SCOPE || marker.version !== 1 || marker.runId !== roots.runId ||
      !sameBatchImportR8Path(marker.tempRoot, tempRoot) || !sameBatchImportR8Path(marker.dataRoot, dataRoot) ||
      !sameBatchImportR8Path(marker.fixtureDir, fixtureDir)) throw new Error('R8 ownership marker identity mismatch')
  for (const directory of [tempRoot, acceptDir, dataRoot, profileRoot, fixtureDir]) {
    const directoryStat = fsImpl.lstatSync(directory)
    if (directoryStat.isSymbolicLink() || !directoryStat.isDirectory()) throw new Error('R8 root is not a real directory: ' + path.basename(directory))
  }
  return { tempRoot, acceptDir, dataRoot, profileRoot, fixtureDir, runId: marker.runId }
}

function deleteBatchImportR8EnvKey(env, key) {
  for (const existing of Object.keys(env)) if (existing.toUpperCase() === key.toUpperCase()) delete env[existing]
}

function buildBatchImportR8LaunchContract(roots, options = {}) {
  if (Object.prototype.hasOwnProperty.call(options, 'anchorOptions') ||
      Object.prototype.hasOwnProperty.call(options, 'coordinatorSourceFile') ||
      Object.prototype.hasOwnProperty.call(options, 'entrySourceFiles') ||
      Object.prototype.hasOwnProperty.call(options, 'runnerMarkers') ||
      Object.prototype.hasOwnProperty.call(options, 'sourceAnchors') ||
      Object.prototype.hasOwnProperty.call(options, 'sourceContracts') ||
      Object.prototype.hasOwnProperty.call(options, 'sourceContractFiles') ||
      Object.prototype.hasOwnProperty.call(options, 'protectedSourceContracts') ||
      Object.prototype.hasOwnProperty.call(options, 'appAnchorProfiles') ||
      Object.prototype.hasOwnProperty.call(options, 'uiSourceFiles') ||
      Object.prototype.hasOwnProperty.call(options, 'sourceEvidence')) {
    throw new Error('R8 launch contract source overrides are not permitted')
  }
  const port = Number(options.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('R8 CDP port must be an explicit valid port')
  const verifiedRoots = verifyBatchImportR8Roots(roots)
  const sourceVerification = verifyBatchImportR8Anchors()
  const baseEnv = options.env || process.env
  const env = { ...baseEnv }
  deleteBatchImportR8EnvKey(env, 'ELECTRON_RUN_AS_NODE')
  deleteBatchImportR8EnvKey(env, 'ELECTRON_DISABLE_GPU')
  deleteBatchImportR8EnvKey(env, 'GRM_SMOKE_TEST')
  env.GRM_TEMP_DATA_ROOT = verifiedRoots.dataRoot
  env.GRM_SMOKE_TEST = '0'
  env.GRM_BATCH_IMPORT_GPU_MODE = 'normal'
  env[BATCH_IMPORT_R8_FLAG_ENV] = '1'
  env[BATCH_IMPORT_R8_FIXTURE_ENV] = verifiedRoots.fixtureDir
  const preloadArgPath = BATCH_IMPORT_R8_PRELOAD.replace(/"/g, '\\"')
  const preloadArg = '--require "' + preloadArgPath + '"'
  env.NODE_OPTIONS = [String(baseEnv.NODE_OPTIONS || '').trim(), preloadArg].filter(Boolean).join(' ')

  const launcherArgs = [
    LAUNCHER, '--dev', '--temp-data', verifiedRoots.dataRoot, '--port', '5173', '--',
    '--user-data-dir=' + verifiedRoots.profileRoot,
    '--remote-debugging-port=' + String(port),
  ]
  return {
    phase: BATCH_IMPORT_R8_CONTROL_CONTRACT.id,
    mode: 'contract-only-no-runtime',
    launcherPath: process.execPath,
    launcherArgs,
    env,
    roots: verifiedRoots,
    expectedAppUrl: BATCH_IMPORT_R8_DEV_SERVER_ORIGIN,
    preloadPath: BATCH_IMPORT_R8_PRELOAD,
    gpuMode: 'normal',
    smoke: false,
    viewport: { ...BATCH_IMPORT_R8_VIEWPORT },
    controls: BATCH_IMPORT_R8_CONTROL_CONTRACT,
    sourceEvidence: sourceVerification.sourceEvidence,
    runnerEvidence: sourceVerification.runner,
    finalConfirmationLimit: 1,
    runtimeStarted: false,
  }
}

function selectUniqueBatchImportR8PageTarget(targets, expectedAppUrl) {
  if (!Array.isArray(targets) || typeof expectedAppUrl !== 'string') throw new Error('R8 CDP targets and expected app URL are required')
  let expectedOrigin
  try {
    const expected = new URL(expectedAppUrl)
    if (expected.origin !== BATCH_IMPORT_R8_DEV_SERVER_ORIGIN || expected.pathname !== '/' ||
        expected.search || expected.hash || expected.username || expected.password) throw new Error('expected exact dev origin')
    expectedOrigin = expected.origin
  } catch (_) { throw new Error('R8 expected app URL must be the exact Vite dev loopback origin') }
  const matches = targets.filter((target) => {
    if (!target || target.type !== 'page' || typeof target.url !== 'string' || typeof target.webSocketDebuggerUrl !== 'string' || !target.id) return false
    try {
      const url = new URL(target.url)
      if (url.origin !== expectedOrigin || url.protocol !== 'http:' || url.hostname !== 'localhost' || url.port !== '5173' ||
          url.username || url.password || url.search) return false
      const pathSegments = url.pathname.split('/').map((segment) => decodeURIComponent(segment).toLowerCase())
      if (pathSegments.includes('dist')) return false
      const ws = new URL(target.webSocketDebuggerUrl)
      if (ws.protocol !== 'ws:' && ws.protocol !== 'wss:') return false
      return true
    } catch (_) { return false }
  })
  if (matches.length !== 1) throw new Error('R8 requires exactly one matching CDP page target; found=' + matches.length)
  return matches[0]
}

function buildBatchImportR8SelectorProbe(selector) {
  if (typeof selector !== 'string' || !selector.trim() || selector.length > 512) throw new Error('R8 selector must be a bounded non-empty string')
  const selectorLiteral = JSON.stringify(selector)
  return `(() => {
    const nodes = Array.from(document.querySelectorAll(${selectorLiteral}));
    const elements = nodes.map((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const disabled = ('disabled' in el && !!el.disabled) || el.getAttribute('aria-disabled') === 'true';
      return { visible: rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden', disabled, text: (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim(), checked: el.matches('input[type="checkbox"]') ? !!el.checked : null };
    });
    const badge = Array.from(document.querySelectorAll(${JSON.stringify(BATCH_IMPORT_R8_CONTROL_CONTRACT.selectors.stepBadge)}));
    return {
      count: nodes.length,
      elements,
      stepBadgeCount: badge.length,
      stepNumber: badge.length === 1 ? (badge[0].textContent || '').trim() : null,
      selectedCandidateCount: document.querySelectorAll('.batch-import__file-list .batch-import__file-item input[type="checkbox"]:checked').length,
      confirmPanelCount: document.querySelectorAll(${JSON.stringify(BATCH_IMPORT_R8_CONTROL_CONTRACT.selectors.confirmPanel)}).length
    };
  })()`
}

function assertBatchImportR8Facts(facts, expected = {}) {
  if (!facts || !Array.isArray(facts.elements) || !Number.isInteger(facts.count) || facts.elements.length !== facts.count) {
    throw new Error('R8 selector probe returned invalid facts')
  }
  const exactCount = expected.count === undefined ? 1 : expected.count
  if (facts.count !== exactCount) throw new Error('R8 selector count mismatch: expected=' + exactCount + ' actual=' + facts.count)
  if (expected.minCount !== undefined && facts.count < expected.minCount) throw new Error('R8 selector count below minimum: ' + facts.count)
  const element = facts.elements.length === 1 ? facts.elements[0] : null
  if (expected.visible === true && (!element || element.visible !== true)) throw new Error('R8 selector is not uniquely visible')
  if (expected.enabled === true && (!element || element.disabled !== false)) throw new Error('R8 selector is not uniquely enabled')
  if (expected.enabled === false && (!element || element.disabled !== true)) throw new Error('R8 selector is not uniquely disabled')
  if (expected.exactText !== undefined && (!element || element.text !== expected.exactText)) throw new Error('R8 selector text did not match exactly')
  if (expected.stepNumber !== undefined && (facts.stepBadgeCount !== 1 || facts.stepNumber !== String(expected.stepNumber))) throw new Error('R8 coordinator step badge mismatch')
  if (expected.minSelectedCandidates !== undefined && facts.selectedCandidateCount < expected.minSelectedCandidates) throw new Error('R8 selected candidate count below minimum')
  if (expected.confirmPanelCount !== undefined && facts.confirmPanelCount !== expected.confirmPanelCount) throw new Error('R8 confirmation panel count mismatch')
  return facts
}

async function assertBatchImportR8SelectorState(cdp, selector, expected = {}) {
  if (!cdp || typeof cdp.evaluate !== 'function') throw new Error('R8 selector state requires a CDP evaluator')
  const facts = await cdp.evaluate(buildBatchImportR8SelectorProbe(selector))
  return assertBatchImportR8Facts(facts, expected)
}

async function assertBatchImportR8UniqueEntry(cdp) {
  if (!cdp || typeof cdp.evaluate !== 'function') throw new Error('R8 entry check requires a CDP evaluator')
  const expression = `(() => {
    const candidates = Array.from(document.querySelectorAll(${JSON.stringify(BATCH_IMPORT_R8_CONTROL_CONTRACT.entry.selector)}));
    const elements = candidates.map((el) => {
      let visible = true;
      for (let ancestor = el; ancestor && ancestor.nodeType === 1; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        const rect = ancestor.getBoundingClientRect();
        if (ancestor.hidden || ancestor.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || Number(style.opacity) === 0 || rect.width <= 0 || rect.height <= 0) { visible = false; break; }
      }
      const rect = el.getBoundingClientRect();
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) visible = false;
      return {
        tagName: String(el.tagName || '').toUpperCase(),
        action: el.getAttribute('data-nav-action'),
        visible,
        disabled: ('disabled' in el && !!el.disabled) || el.getAttribute('aria-disabled') === 'true',
        text: (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim(),
      };
    });
    return { count: candidates.length, elements };
  })()`
  const facts = await cdp.evaluate(expression)
  const checked = assertBatchImportR8Facts(facts, {
    count: BATCH_IMPORT_R8_CONTROL_CONTRACT.entry.exactCandidateCount,
    visible: true,
    enabled: true,
  })
  const element = checked.elements[0]
  if (element.tagName !== 'BUTTON' || element.action !== 'batch-import') throw new Error('R8 entry is not the current batch-import action button')
  return checked
}

async function assertBatchImportR8TargetOption(cdp, exactText) {
  if (!cdp || typeof cdp.evaluate !== 'function') throw new Error('R8 target check requires a CDP evaluator')
  if (typeof exactText !== 'string' || !exactText.trim()) throw new Error('R8 target label must be explicit and non-empty')
  const normalizedText = exactText.replace(/\s+/g, ' ').trim()
  const expression = `(() => {
    const options = Array.from(document.querySelectorAll(${JSON.stringify(BATCH_IMPORT_R8_CONTROL_CONTRACT.selectors.targetOption)}));
    const matches = options.filter((el) => (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() === ${JSON.stringify(normalizedText)});
    const elements = matches.map((el) => {
      const rect = el.getBoundingClientRect(); const style = getComputedStyle(el);
      return { visible: rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden', disabled: el.getAttribute('aria-disabled') === 'true' || !!el.disabled, text: (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() };
    });
    return { count: matches.length, elements };
  })()`
  const facts = await cdp.evaluate(expression)
  return assertBatchImportR8Facts(facts, { count: 1, visible: true, enabled: true, exactText: normalizedText })
}

async function setAndReadBatchImportR8Viewport(cdp) {
  if (!cdp || typeof cdp.send !== 'function' || typeof cdp.evaluate !== 'function') throw new Error('R8 viewport requires CDP send/evaluate')
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...BATCH_IMPORT_R8_VIEWPORT })
  const actual = await cdp.evaluate('({ width: window.innerWidth, height: window.innerHeight, deviceScaleFactor: window.devicePixelRatio })')
  if (!actual || actual.width !== BATCH_IMPORT_R8_VIEWPORT.width || actual.height !== BATCH_IMPORT_R8_VIEWPORT.height ||
      actual.deviceScaleFactor !== BATCH_IMPORT_R8_VIEWPORT.deviceScaleFactor) {
    throw new Error('R8 viewport readback mismatch: ' + JSON.stringify(actual))
  }
  return actual
}

async function runBatchImportR8Sequence(options = {}) {
  const steps = options.steps
  if (!Array.isArray(steps)) throw new Error('R8 sequence requires ordered steps')
  const outcome = {
    phase: BATCH_IMPORT_R8_CONTROL_CONTRACT.id,
    ok: false,
    failure: null,
    stepResults: [],
    finalConfirmationCount: 0,
    screenshotAttemptCount: 0,
    screenshotResult: null,
    evidenceWrittenBeforeCleanup: false,
    cleanupCompleted: false,
  }
  const expectedIds = BATCH_IMPORT_R8_CONTROL_CONTRACT.orderedSteps
  const actualIds = steps.map((step) => step && step.id)
  if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) {
    outcome.failure = 'R8 steps must exactly match the ordered control contract'
  } else {
    const malformed = steps.findIndex((step) => !step || typeof step.check !== 'function' || typeof step.action !== 'function')
    const finalIndexes = steps.map((step, index) => step && step.finalConfirmation === true ? index : -1).filter((index) => index >= 0)
    const expectedFinalIndex = expectedIds.indexOf('final-confirmation')
    if (malformed >= 0) outcome.failure = 'invalid R8 step definition: ' + expectedIds[malformed]
    else if (finalIndexes.length !== 1 || finalIndexes[0] !== expectedFinalIndex) outcome.failure = 'R8 must declare one final confirmation at its exact contract position'
  }

  if (!outcome.failure) {
    for (const step of steps) {
      try {
        const check = await step.check()
        if (!(check === true || (check && check.ok === true))) {
          outcome.failure = 'R8 state predicate failed: ' + step.id
          outcome.stepResults.push({ id: step.id, ok: false, state: check })
          break
        }
        if (step.finalConfirmation === true) outcome.finalConfirmationCount += 1
        const actionResult = await step.action()
        if (actionResult === false || (actionResult && typeof actionResult === 'object' && actionResult.ok === false)) {
          outcome.failure = 'R8 action failed: ' + step.id
          outcome.stepResults.push({ id: step.id, ok: false, result: actionResult })
          break
        }
        outcome.stepResults.push({ id: step.id, ok: true })
      } catch (error) {
        outcome.failure = String(error && error.message || error)
        outcome.stepResults.push({ id: step.id, ok: false, error: outcome.failure })
        break
      }
    }
  }
  if (!outcome.failure && outcome.finalConfirmationCount !== BATCH_IMPORT_R8_CONTROL_CONTRACT.finalConfirmationLimit) {
    outcome.failure = 'R8 sequence must attempt exactly one final confirmation'
  }

  if (outcome.failure) {
    if (typeof options.captureFailureScreenshot === 'function') {
      outcome.screenshotAttemptCount = 1
      try { outcome.screenshotResult = await options.captureFailureScreenshot() }
      catch (error) { outcome.screenshotResult = { ok: false, error: String(error && error.message || error) } }
    } else {
      outcome.screenshotAttemptCount = 0
      outcome.screenshotResult = { ok: false, error: 'failure screenshot adapter missing' }
    }
  }

  if (typeof options.writeEvidence === 'function') {
    try {
      await options.writeEvidence({ ...outcome, cleanupPending: true })
      outcome.evidenceWrittenBeforeCleanup = true
    } catch (error) { outcome.evidenceError = String(error && error.message || error) }
  } else {
    outcome.evidenceError = 'R8 evidence writer missing'
  }
  if (typeof options.cleanupOwnedProcesses === 'function') {
    try {
      await options.cleanupOwnedProcesses()
      outcome.cleanupCompleted = true
    } catch (error) { outcome.cleanupError = String(error && error.message || error) }
  } else {
    outcome.cleanupError = 'R8 owned-process cleanup adapter missing'
  }
  outcome.ok = !outcome.failure && !outcome.evidenceError && !outcome.cleanupError && outcome.cleanupCompleted
  return outcome
}

const BATCH_IMPORT_R8_OWNED_CHILDREN = new WeakMap()

function registerBatchImportR8OwnedChild(child) {
  if (!child || !Number.isSafeInteger(child.pid) || child.pid <= 0) throw new Error('R8 can register only a spawned child with an exact PID')
  const handle = Object.freeze({ scope: BATCH_IMPORT_R8_CONTROL_CONTRACT.id, pid: child.pid })
  BATCH_IMPORT_R8_OWNED_CHILDREN.set(handle, { child, pid: child.pid, cleaned: false })
  return handle
}

function cleanupBatchImportR8OwnedChild(handle, terminateTree = killTree) {
  const owned = BATCH_IMPORT_R8_OWNED_CHILDREN.get(handle)
  if (!owned || handle.pid !== owned.pid || typeof terminateTree !== 'function') throw new Error('R8 cleanup rejected an unowned process handle')
  if (owned.cleaned) return { pid: owned.pid, terminationRequested: false, alreadyHandled: true }
  owned.cleaned = true
  if (owned.child.pid !== owned.pid) throw new Error('R8 owned child PID changed; refusing cleanup')
  const exited = (owned.child.exitCode !== null && owned.child.exitCode !== undefined) ||
    (owned.child.signalCode !== null && owned.child.signalCode !== undefined)
  if (exited) return { pid: owned.pid, terminationRequested: false, alreadyExited: true }
  terminateTree(owned.pid)
  return { pid: owned.pid, terminationRequested: true, alreadyHandled: false }
}

// ====================================================================
// self-test：使用独立 os.tmpdir 临时目录，绝不动正式 23-category-accept-run；
// 不启动真实 Electron、不打开真实 SaveData；结束清理临时目录；非零退出。
// ====================================================================
async function runSelfTest(scenario) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-selftest-'))
  // 仅 missing-artifact 场景要求本轮必须生成全部截图以隔离该门禁；其余场景使用空截图清单，
  // 避免 missingArtifacts 干扰对注入故障的独立验证。
  const shotReqs = scenario === 'missing-artifact' ? REQUIRED_SCREENSHOTS : []
  const rec = createRecorder(tmp, EXPECTED_PHASES, shotReqs, REQUIRED_CHECKS_BY_PHASE)
  rec.setInfo('selfTest', true); rec.setInfo('scenario', scenario); rec.setInfo('acceptDir', tmp); rec.setInfo('startedAt', new Date().toISOString())
  let summary
  try {
    if (scenario === 'failure-propagation') {
      const p = rec.phase('three-level-hierarchy')
      const ids = REQUIRED_CHECKS_BY_PHASE['three-level-hierarchy']
      for (const id of ids) p.check(id, 'stub', id !== 'tree-hierarchy-indent', 'self-test stub')
    } else if (scenario === 'missing-required-check') {
      const p = rec.phase('three-level-hierarchy')
      p.check('create-A', 'present', true, 'only create-A'); p.check('create-B-parent', 'present', true, 'only create-B-parent')
    } else if (scenario === 'duplicate-check') {
      const p = rec.phase('three-level-hierarchy')
      const ids = REQUIRED_CHECKS_BY_PHASE['three-level-hierarchy']
      for (const id of ids) p.check(id, 'stub', true, 'self-test stub')
      p.check('create-A', 'dup of create-A', true, 'duplicate')
    } else if (scenario === 'missing-artifact') {
      const p = rec.phase('three-level-hierarchy')
      const ids = REQUIRED_CHECKS_BY_PHASE['three-level-hierarchy']
      for (const id of ids) p.check(id, 'stub', true, 'self-test stub (no artifact files actually written)')
    } else if (scenario === 'fatal-error') {
      const p = rec.phase('three-level-hierarchy')
      const ids = REQUIRED_CHECKS_BY_PHASE['three-level-hierarchy']
      for (const id of ids) p.check(id, 'stub', true, 'self-test stub')
      rec.setInfo('fatalError', 'intentional fatal error for self-test')
    }
    rec.save()
    summary = rec.finalize()
  } catch (err) { summary = { success: false, fatalError: String(err && err.message || err), scenario } }
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch (_) {}
  console.log('[accept:self-test] scenario=' + scenario + ' summary=', JSON.stringify(summary))
  console.log('[accept:self-test] expected non-zero exit. success=' + (summary && summary.success))
  process.exit((summary && summary.success) ? 0 : 2)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  if (args.selfTest) { await runSelfTest(args.selfTest); return }

  // 1) 任何截图/结果写入前由脚本自行创建 acceptDir 并只清理自己管理的已知产物。
  const removed = initAcceptDir(args.acceptDir)
  const recorder = createRecorder(args.acceptDir, EXPECTED_PHASES, REQUIRED_SCREENSHOTS, REQUIRED_CHECKS_BY_PHASE)
  recorder.setInfo('startedAt', new Date().toISOString()); recorder.setInfo('acceptDir', args.acceptDir); recorder.setInfo('ROOT', ROOT); recorder.setInfo('selfTest', false); recorder.setInfo('clearedStaleArtifacts', removed); recorder.setInfo('runId', recorder.runId); recorder.setInfo('generatedAt', recorder.generatedAt)

  const port = await freePort()
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-accept-'))
  recorder.setInfo('tempDataRoot', tempRoot)
  console.log('[accept] acceptDir=', args.acceptDir, 'tempDataRoot=', tempRoot, 'port=', port, 'runId=', recorder.runId)

  const launcher = await launchElectron(port, tempRoot)
  recorder.setInfo('launcherPid', launcher.child.pid)

  let cdp = null
  try {
    const conn = await connectCdp(port, launcher); cdp = conn.cdp; const mainWsUrl = conn.mainWsUrl
    recorder.setInfo('pageUrl', conn.pageUrl)
    console.log('[accept] CDP connected', conn.pageUrl)
    const preloadOk = await cdp.evaluate('typeof window.electronAPI !== \'undefined\' && !!window.electronAPI.categoryList')
    recorder.setInfo('preloadPresent', preloadOk)
    await sleep(6000)
    await navHash(cdp, '#/category-center')
    const a = api(cdp)

    { // migration
      const p = recorder.phase('migration-001-008')
      const out = launcher.state.output
      const m008 = out.match(/\[Migration 008\][^\n]*/)
      const migLine = (out || '').split(/\r?\n/).find((l) => l.indexOf('数据库已迁移') !== -1)
      p.check('migration008-marker', 'Migration 008 real (parentId + index)', !!m008, m008 && m008[0])
      p.check('version-advance', 'user_version 0->8', !!migLine && migLine.indexOf('v0') !== -1 && migLine.indexOf('v8') !== -1, migLine || '')
      await sleep(1000)
      const cats = await a.list(); const n = cats && cats.data && cats.data.categories && cats.data.categories.length
      p.check('migrated-categories-count', '10 system categories after migration', cats && cats.ok === true && n === 10, 'count=' + n)
      p.info('trace', (out || '').split(/\r?\n/).filter((l) => /Migration 00/.test(l)).join('\n'))
    }

    { // three-level hierarchy (REAL central tree expand)
      const p = recorder.phase('three-level-hierarchy')
      const cA = await a.create({ displayName: '父分类A', icon: '', parentId: null })
      const cB = await a.create({ displayName: '子分类B', icon: '', parentId: cA.data.category.id })
      const cC = await a.create({ displayName: '孙分类C', icon: '', parentId: cB.data.category.id })
      const A = cA.data.category.id, B = cB.data.category.id, C = cC.data.category.id
      p.info('ids', { A, B, C })
      p.check('create-A', 'root A created', cA.ok === true, 'A=' + A)
      p.check('create-B-parent', 'B parent=A', cB.ok === true && cB.data.category.parentId === A, 'B.parentId=' + cB.data.category.parentId)
      p.check('create-C-parent', 'C parent=B', cC.ok === true && cC.data.category.parentId === B, 'C.parentId=' + cC.data.category.parentId)
      await sleep(1500)
      const gB = await a.get(B); const ancB = (gB.data.ancestors || []).map((x) => x.displayName)
      p.check('ancestors-B', 'B.ancestors=[父分类A]', JSON.stringify(ancB) === JSON.stringify(['父分类A']), JSON.stringify(ancB))
      const gC = await a.get(C); const ancC = (gC.data.ancestors || []).map((x) => x.displayName)
      p.check('ancestors-C', 'C.ancestors=[父分类A,子分类B]', JSON.stringify(ancC) === JSON.stringify(['父分类A', '子分类B']), JSON.stringify(ancC))
      await dismissOverlays(cdp); await sleep(800)
      const stA = await treeRowState(cdp, A)
      p.check('tree-row-A-present', 'central tree row A present', stA.found && stA.visible, JSON.stringify(stA))
      p.check('tree-row-A-has-toggle', 'A row has own toggle', stA.hasToggle === true, 'hasToggle=' + stA.hasToggle)
      const tA = await clickRowToggle(cdp, A); await sleep(900)
      p.check('tree-expand-A-clicked', 'clicked A own toggle', tA.ok === true, JSON.stringify(tA))
      const stB = await treeRowState(cdp, B)
      p.check('tree-row-B-present-after-A', 'B row appears after expanding A', stB.found && stB.visible, JSON.stringify(stB))
      const tB = await clickRowToggle(cdp, B); await sleep(900)
      p.check('tree-expand-B-clicked', 'clicked B own toggle', tB.ok === true, JSON.stringify(tB))
      const stA2 = await treeRowState(cdp, A); const stB2 = await treeRowState(cdp, B); const stC2 = await treeRowState(cdp, C)
      p.check('tree-A-B-C-all-visible', 'A/B/C all visible expanded', stA2.visible && stB2.visible && stC2.found && stC2.visible, JSON.stringify({ A: stA2, B: stB2, C: stC2 }))
      p.check('tree-hierarchy-indent', 'indent A<B<C (left x)', isFinite(stA2.left) && isFinite(stB2.left) && isFinite(stC2.left) && stA2.left < stB2.left && stB2.left < stC2.left, JSON.stringify({ Aleft: stA2.left, Bleft: stB2.left, Cleft: stC2.left }))
      const shotTree = await capture(cdp, args.acceptDir, 'screenshot-tree-expanded.png'); recArt(p, recorder, 'capture-screenshot-tree-expanded', shotTree)
      await clickRowToggle(cdp, B); await sleep(900)
      const stC3 = await treeRowState(cdp, C)
      p.check('tree-collapse-B-hides-C', 'collapse B hides C', stC3.found === false || stC3.visible === false, JSON.stringify(stC3))
      await clickRowToggle(cdp, B); await sleep(900)
      const stC4 = await treeRowState(cdp, C)
      p.check('tree-reexpand-B-shows-C', 'reexpand B shows C', stC4.found && stC4.visible, JSON.stringify(stC4))
      await navHash(cdp, '#/category/' + C); await sleep(1500)
      const bc = await cdp.evaluate(`(() => ({ hash: window.location.hash, bodyHasC: document.body.innerText.includes('孙分类C') }))()`)
      p.check('detail-route-C', 'detail route C', bc.hash && bc.hash.indexOf('category/') !== -1 && bc.bodyHasC, JSON.stringify(bc))
      await navHash(cdp, '#/category-center'); await sleep(1200)
    }

    { // invalid parent gates
      const p = recorder.phase('invalid-parent-gates')
      const cats = (await a.list()).data.categories
      const sys = cats.find((c) => c.kind === 'system'); const A = cats.find((c) => c.displayName === '父分类A'); const B = cats.find((c) => c.displayName === '子分类B'); const C = cats.find((c) => c.displayName === '孙分类C')
      const sysMove = await a.update({ categoryId: sys.id, expectedVersion: sys.version, updates: { parentId: A.id } })
      p.check('system-cannot-be-child', 'system to custom -> CUSTOM_ONLY_OPERATION', sysMove.ok === false && sysMove.code === 'CUSTOM_ONLY_OPERATION', JSON.stringify(sysMove))
      const cToSys = await a.update({ categoryId: A.id, expectedVersion: A.version, updates: { parentId: sys.id } })
      p.check('custom-cannot-be-child-of-system', 'custom to system -> INVALID_PARENT', cToSys.ok === false && cToSys.code === 'CATEGORY_INVALID_PARENT', JSON.stringify(cToSys))
      const self = await a.update({ categoryId: A.id, expectedVersion: A.version, updates: { parentId: A.id } })
      p.check('self-parent-rejected', 'self -> CYCLE', self.ok === false && self.code === 'CATEGORY_PARENT_CYCLE', JSON.stringify(self))
      const desc = await a.update({ categoryId: A.id, expectedVersion: A.version, updates: { parentId: C.id } })
      p.check('descendant-as-parent-rejected', 'descendant as parent -> CYCLE', desc.ok === false && desc.code === 'CATEGORY_PARENT_CYCLE', JSON.stringify(desc))
      const deep = await a.create({ displayName: '第四层D', icon: '', parentId: C.id })
      p.check('depth-exceeded-rejected', 'depth 4 -> DEPTH_EXCEEDED', deep.ok === false && deep.code === 'CATEGORY_PARENT_DEPTH_EXCEEDED', JSON.stringify(deep))
      const before = await a.get(A.id)
      const fail1 = await a.update({ categoryId: A.id, expectedVersion: before.data.category.version, updates: { parentId: B.id } })
      const after = await a.get(A.id)
      const same = after.data.category.parentId === before.data.category.parentId && after.data.category.version === before.data.category.version && after.data.category.updatedAt === before.data.category.updatedAt && after.data.category.sortOrder === before.data.category.sortOrder
      p.check('state-unchanged-after-fail', 'state unchanged after fail', fail1.ok === false && same, JSON.stringify({ code: fail1.code, same }))
      const forged = await a.update({ categoryId: A.id, expectedVersion: after.data.category.version, updates: { parentId: 12345 } })
      p.check('forged-parent-shape-rejected', 'forged parentId -> INVALID_INPUT', forged.ok === false && forged.code === 'INVALID_INPUT', JSON.stringify(forged))
    }

    { // delete promotion
      const p = recorder.phase('delete-promotion')
      const P = await a.create({ displayName: '父级P', icon: '', parentId: null })
      const C1 = await a.create({ displayName: '子级C1', icon: '', parentId: P.data.category.id })
      const C2 = await a.create({ displayName: '子级C2', icon: '', parentId: P.data.category.id })
      const G = await a.create({ displayName: '孙级G', icon: '', parentId: C1.data.category.id })
      const c1ver = C1.data.category.version, c2ver = C2.data.category.version, g0 = G.data.category.version
      p.info('versionsBefore', { c1: c1ver, c2: c2ver, g: g0 })
      await sleep(1200)
      const Pv = (await a.get(P.data.category.id)).data.category.version
      const del = await a.del({ categoryId: P.data.category.id, expectedVersion: Pv })
      p.check('delete-succeeds', 'delete P ok', del.ok === true, JSON.stringify(del.data))
      p.check('promoted-children-real', 'promotedChildren=2', del.data && del.data.promotedChildren === 2, 'promotedChildren=' + del.data.promotedChildren)
      await sleep(1000)
      const ap = await a.get(P.data.category.id); p.check('parent-gone', 'P gone', ap.ok === false && ap.code === 'CATEGORY_NOT_FOUND', JSON.stringify(ap))
      const c1 = await a.get(C1.data.category.id); const c2 = await a.get(C2.data.category.id); const g = await a.get(G.data.category.id)
      p.check('c1-promoted-root', 'C1 root', c1.data.category.parentId === null, 'C1.parentId=' + c1.data.category.parentId)
      p.check('c2-promoted-root', 'C2 root', c2.data.category.parentId === null, 'C2.parentId=' + c2.data.category.parentId)
      p.check('grandchild-preserved', 'G parentId unchanged', g.data.category.parentId === C1.data.category.id, 'G.parentId=' + g.data.category.parentId)
      p.check('c1-version-once', 'C1 version +1', c1.data.category.version === c1ver + 1, 'C1=' + c1.data.category.version + ' before=' + c1ver)
      p.check('c2-version-once', 'C2 version +1', c2.data.category.version === c2ver + 1, 'C2=' + c2.data.category.version + ' before=' + c2ver)
      p.check('grandchild-version-unchanged', 'G version unchanged', g.data.category.version === g0, 'G=' + g.data.category.version + ' before=' + g0)
      const staleUpd = await a.update({ categoryId: C1.data.category.id, expectedVersion: 1, updates: { displayName: '改名冲突' } })
      p.check('stale-version-update-conflict', 'stale update -> VERSION_CONFLICT', staleUpd.ok === false && staleUpd.code === 'VERSION_CONFLICT', JSON.stringify(staleUpd))
      const staleMove = await a.update({ categoryId: C1.data.category.id, expectedVersion: 1, updates: { parentId: null } })
      p.check('stale-version-move-conflict', 'stale move -> VERSION_CONFLICT', staleMove.ok === false && staleMove.code === 'VERSION_CONFLICT', JSON.stringify(staleMove))
    }

    { // move + wide trees
      const p = recorder.phase('move-wide-tree')
      const W = await a.create({ displayName: '宽树W', icon: '', parentId: null })
      const W100 = await a.create({ displayName: '宽树W100', icon: '', parentId: null })
      let leafCount = 0
      for (let i = 0; i < 33; i++) { const r = await a.create({ displayName: 'W叶' + i, icon: '', parentId: W.data.category.id }); if (r.ok) leafCount++ }
      let leafCount100 = 0
      for (let i = 0; i < 100; i++) { const r = await a.create({ displayName: 'W100叶' + i, icon: '', parentId: W100.data.category.id }); if (r.ok) leafCount100++ }
      p.info('leafCounts', { w33: leafCount, w100: leafCount100 })
      await sleep(1200)
      const parentA = (await a.list()).data.categories.find((c) => c.displayName === '父分类A').id
      const wCur = (await a.get(W.data.category.id)).data.category
      const moveW = await a.update({ categoryId: W.data.category.id, expectedVersion: wCur.version, updates: { parentId: parentA } })
      p.check('wide-tree-move-succeeds', '33-leaf wide tree move ok (no DATABASE_ERROR)', moveW.ok === true, JSON.stringify({ ok: moveW.ok, code: moveW.code }))
      const w100Cur = (await a.get(W100.data.category.id)).data.category
      const moveW100 = await a.update({ categoryId: W100.data.category.id, expectedVersion: w100Cur.version, updates: { parentId: parentA } })
      p.check('wide-tree-100-move-succeeds', '100-leaf wide tree move ok', moveW100.ok === true, JSON.stringify({ ok: moveW100.ok, code: moveW100.code }))
      const R = await a.create({ displayName: '根R', icon: '', parentId: null })
      const aCur = (await a.get((await a.list()).data.categories.find((c) => c.displayName === '父分类A').id)).data.category
      const wrong = await a.update({ categoryId: aCur.id, expectedVersion: aCur.version, updates: { parentId: R.data.category.id } })
      p.check('subtree-depth-exceeded-rejected', '3-level subtree to non-root rejected', wrong.ok === false && wrong.code === 'CATEGORY_PARENT_DEPTH_EXCEEDED', JSON.stringify(wrong))
      const reload = await a.list()
      p.check('no-db-error-on-wide-tree', 'no DATABASE_ERROR after wide tree', reload.ok === true, 'count=' + (reload.data && reload.data.categories && reload.data.categories.length))
    }

    { // multi-window broadcast (real two-window via folder window) — 五个检查始终记录
      const p = recorder.phase('multi-window-broadcast')
      await cdp.evaluate(`(() => { window.__bc = 0; if (window.__u) window.__u(); window.__u = window.electronAPI.onCategoriesChanged(() => window.__bc++); return true })()`)
      await sleep(300)
      let folderSubscribed = false, setupErr = null, createdOk = false, created2Ok = false, resOk = false, mainC = 0, foldC = 0, mainC2 = 0, c1 = 0, mainProjectionOk = false
      let c2 = null
      try {
        const uuid = crypto.randomUUID()
        const fc = await cdp.evaluate(`window.electronAPI.folderCreate(${JSON.stringify({ pageId: 'games', resourceType: 'game', folder: { name: '多窗文件夹' }, sourceOpId: uuid })})`)
        p.info('folder-create', JSON.stringify({ ok: fc && fc.ok, id: fc && fc.data && fc.data.id }))
        const fid = fc && fc.data && fc.data.id
        if (fid) {
          const ow = await cdp.evaluate(`window.electronAPI.openFolderWindow({ folderId: '${fid}' })`)
          p.info('open-folder-window', JSON.stringify(ow)); p.info('targets-after-folder', JSON.stringify((await listTargets(port)).map((x) => ({ t: x.type, u: x.url, w: !!x.webSocketDebuggerUrl }))))
          await sleep(2500)
          let folderPage = null
          for (let i = 0; i < 16 && !folderPage; i++) { await sleep(500); folderPage = (await listTargets(port)).find((x) => x.type === 'page' && x.webSocketDebuggerUrl && x.webSocketDebuggerUrl !== mainWsUrl) }
          if (folderPage && folderPage.webSocketDebuggerUrl) {
            c2 = await Cdp.connect(folderPage.webSocketDebuggerUrl)
            await c2.send('Runtime.enable')
            const hasSub = await c2.evaluate('typeof window.electronAPI !== \'undefined\' && typeof window.electronAPI.onCategoriesChanged === \'function\'')
            p.info('folder-window-has-onCategoriesChanged', hasSub)
            if (hasSub) {
              await c2.evaluate(`(() => { window.__bc = 0; window.__u = window.electronAPI.onCategoriesChanged(() => window.__bc++); return true })()`)
              await sleep(300)
              folderSubscribed = true
              const created = await a.create({ displayName: '多窗广播样例', icon: '', parentId: null })
              createdOk = created && created.ok === true
              await sleep(1000)
              mainC = await cdp.evaluate('window.__bc'); foldC = await c2.evaluate('window.__bc')
              const mc = await a.list(); let vc = null; for (let i = 0; i < 8; i++) { vc = await c2.evaluate('window.electronAPI.categoryList()'); if (vc && vc.ok && vc.data && vc.data.categories && vc.data.categories.length > 0) break; await sleep(600) }
              const mid = ((mc.data && mc.data.categories) || []).map((x) => x.id).sort().join(',')
              const vid = ((vc.data && vc.data.categories) || []).map((x) => x.id).sort().join(',')
              mainProjectionOk = mc.ok === true && ((mc.data && mc.data.categories) || []).some((x) => x.displayName === '多窗广播样例')
              p.info('midEqualsVid', mid === vid)
              p.info('second-window-projection-read', JSON.stringify({ ok: vc && vc.ok, code: vc && vc.code, folderCount: ((vc.data && vc.data.categories) || []).length, note: 'folder window receives broadcast but its category IPC is role-restricted (non-main window); projection values not read via IPC' }))
              await c2.evaluate(`(() => { try { window.close() } catch (_) {} return true })()`)
              await sleep(1200)
              const created2 = await a.create({ displayName: '单窗后续广播', icon: '', parentId: null })
              created2Ok = created2 && created2.ok === true
              await sleep(1000)
              mainC2 = await cdp.evaluate('window.__bc')
              c2.ws.close()
            } else { p.info('folder-window-missing-sub-api', 'folder window lacks onCategoriesChanged') }
          } else { p.info('folder-window-target-not-found', 'folder window CDP target not found') }
        }
      } catch (err) { setupErr = String(err && err.message || err) }
      // 五个检查始终记录。任一无法证明二窗口均收到 → 相关检查以 false 记录（failed check），
      // 绝不只停留在 info；检查 = false 即导致 success=false 与非零退出。
      p.check('multi-window-both-receive', 'two windows each receive exactly 1 broadcast', folderSubscribed && createdOk && mainC === 1 && foldC === 1, JSON.stringify({ folderSubscribed, createdOk, mainC, foldC, setupErr }))
      p.check('multi-window-broadcast-delivery', 'two windows received same broadcast', folderSubscribed && mainC === 1 && foldC === 1, JSON.stringify({ folderSubscribed, mainC, foldC, setupErr }))
      p.check('main-window-projection-authoritative', 'main window projection reflects created category', folderSubscribed && mainProjectionOk, JSON.stringify({ folderSubscribed, mainProjectionOk, setupErr }))
      p.check('remaining-window-still-receives', 'remaining window still receives after destroy', folderSubscribed && created2Ok && mainC2 >= 2, JSON.stringify({ folderSubscribed, created2Ok, mainC2, setupErr }))
      const res = await a.create({ displayName: '单窗广播样例z', icon: '', parentId: null }); resOk = res && res.ok === true; await sleep(900); c1 = await cdp.evaluate('window.__bc')
      p.check('single-window-receives', 'single window receives broadcast (at least once)', resOk === true && c1 >= 1, 'c=' + c1)
    }

    { // responsive breakpoints
      const p = recorder.phase('responsive-breakpoints')
      await navHash(cdp, '#/category-center'); await dismissOverlays(cdp)
      await cdp.evaluate(`(() => { const bs = Array.from(document.querySelectorAll('button')); const h = bs.find(e => /隐藏导航栏|收起导航/.test((e.getAttribute('aria-label')||'') + ' ' + (e.textContent||''))); if (h) { h.click(); return true } return false })()`)
      await sleep(800)
      for (const width of [800, 1100, 1440]) {
        if (width === 1440) { await cdp.evaluate(`(() => { const bs = Array.from(document.querySelectorAll('button')); const o = bs.find(e => /显示导航栏|展开导航/.test((e.getAttribute('aria-label')||'') + ' ' + (e.textContent||''))); if (o) o.click(); return true })()`); await sleep(900) }
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(1500)
        const geo = await cdp.evaluate(`(() => { const q=(el)=>{ if(!el) return null; const r=el.getBoundingClientRect(); return { x:Math.round(r.x), y:Math.round(r.y), w:Math.round(r.width), h:Math.round(r.height), visible:r.width>0&&r.height>0 } }; const sidebar = document.querySelector('nav.sidebar'); const center = document.querySelector('.category-center-workspace'); const close = document.querySelector('[data-testid=category-workspace-right-close]'); const panel = document.querySelector('section.resource-context-panel'); const mask = document.querySelector('[aria-label="Close open panels"]'); const vmEl = document.querySelector('[data-viewport-mode]'); return { innerW: window.innerWidth, scrollW: document.documentElement.scrollWidth, horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1, viewportMode: vmEl ? vmEl.getAttribute('data-viewport-mode') : null, sidebar: q(sidebar), center: q(center), rightPanel: q(panel), mask: q(mask), hasMask: !!mask } })()`)
        p.check('no-horizontal-scroll-' + width, width + 'px no horizontal scroll', geo.horizontalScroll === false, JSON.stringify({ innerW: geo.innerW, scrollW: geo.scrollW }))
        p.info('breakpoint-' + width, JSON.stringify(geo))
        if (width === 1440) {
          p.check('three-column-1440', '1440 three columns visible', geo.sidebar && geo.sidebar.visible && geo.center && geo.center.visible && geo.rightPanel && geo.rightPanel.visible, JSON.stringify({ sidebar: geo.sidebar, center: geo.center, right: geo.rightPanel }))
          p.check('left-nav-visible-1440', 'left nav expanded width>120', geo.sidebar && geo.sidebar.visible && geo.sidebar.w > 120, 'sidebar.w=' + (geo.sidebar && geo.sidebar.w))
          p.check('right-rail-visible-1440', 'right rail expanded', geo.rightPanel && geo.rightPanel.w > 180, 'right.w=' + (geo.rightPanel && geo.rightPanel.w))
          const shot = await capture(cdp, args.acceptDir, 'screenshot-1440.png'); recArt(p, recorder, 'capture-screenshot-1440', shot)
        } else if (width === 800 || width === 1100) {
          const openState = await cdp.evaluate(`(() => { const mask = document.querySelector('[aria-label="Close open panels"]'); const close = document.querySelector('[data-testid=category-workspace-right-close]'); const panel = close && close.closest('[class*=context],[class*=panel]'); const pr = panel && panel.getBoundingClientRect(); return { mask: !!mask, panelVisible: !!(pr && pr.width>0 && pr.height>0) } })()`)
          p.check('drawer-open-' + width, width + 'px right panel open (drawer)', openState.panelVisible === true, JSON.stringify(openState))
          p.info('drawer-open-mask-' + width, openState.mask === true)
          const shotOpen = await capture(cdp, args.acceptDir, 'screenshot-' + width + '-open.png'); recArt(p, recorder, 'capture-screenshot-' + width + '-open', shotOpen)
          const closed = await cdp.evaluate(`(() => { const b = document.querySelector('[data-testid=category-workspace-right-close]'); if (!b) return { ok: false }; b.click(); return { ok: true, label: b.getAttribute('aria-label') || (b.textContent||'').trim() } })()`)
          await sleep(2200)
          const afterClose = await cdp.evaluate(`(() => { const mask = document.querySelector('[aria-label="Close open panels"]'); const close = document.querySelector('[data-testid=category-workspace-right-close]'); const panel = close && close.closest('[class*=context],[class*=panel]'); const pr = panel && panel.getBoundingClientRect(); const search = document.querySelector('[data-testid=category-search-input]'); const newBtn = Array.from(document.querySelectorAll('button')).find(e => /新建分类/.test((e.textContent||'').trim())); let sf=false, nf=false; if (search) { search.focus(); sf = document.activeElement === search } if (newBtn) { newBtn.focus(); nf = document.activeElement === newBtn } return { maskGone: !mask, panelHidden: !(pr && pr.width>0 && pr.height>0), searchFocusable: sf, newFocusable: nf } })()`)
          p.check('drawer-close-' + width, width + 'px drawer close effective (mask gone + panel hidden)', afterClose.maskGone && afterClose.panelHidden, JSON.stringify({ closed, afterClose }))
          p.check('drawer-close-search-focusable-' + width, width + 'px search focusable after close', afterClose.searchFocusable === true, 'sf=' + afterClose.searchFocusable)
          p.check('drawer-close-new-focusable-' + width, width + 'px new focusable after close', afterClose.newFocusable === true, 'nf=' + afterClose.newFocusable)
          const shotClosed = await capture(cdp, args.acceptDir, 'screenshot-' + width + '-closed.png'); recArt(p, recorder, 'capture-screenshot-' + width + '-closed', shotClosed)
          const reopen = await cdp.evaluate(`(() => { const bs = Array.from(document.querySelectorAll('button')); const o = bs.find(e => /^Show /.test(e.getAttribute('aria-label')||'') || /^显示 /.test(e.getAttribute('aria-label')||'')); if (o) { o.click(); return { ok: true, label: o.getAttribute('aria-label') } } return { ok: false } })()`)
          await sleep(2600)
          const reopened = await cdp.evaluate(`(() => { const mask = document.querySelector('[aria-label="Close open panels"]'); const close = document.querySelector('[data-testid=category-workspace-right-close]'); const panel = close && close.closest('[class*=context],[class*=panel]'); const pr = panel && panel.getBoundingClientRect(); return { mask: !!mask, panelVisible: !!(pr && pr.width>0 && pr.height>0) } })()`)
          p.check('drawer-reopen-' + width, width + 'px drawer reopen (mask+panel back)', reopen.ok === true && reopened.mask && reopened.panelVisible, JSON.stringify({ reopen, reopened }))
        }
      }
      await cdp.send('Emulation.clearDeviceMetricsOverride'); await sleep(500)
    }

    { // keyboard & accessibility — 真实 CDP Tab 证据
      const p = recorder.phase('keyboard-accessibility')
      await navHash(cdp, '#/category-center'); await dismissOverlays(cdp); await cdp.evaluate(`(() => { const b = document.querySelector('[data-testid=category-workspace-right-close]'); if (b) b.click(); const m = document.querySelector('[aria-label="Close open panels"]'); if (m) m.click(); return true })()`); await sleep(900)
      const acc = await cdp.evaluate(`(() => { const tree = document.querySelector('[role=list],[role=tree]'); const rows = document.querySelectorAll('[role=listitem],[role=treeitem]'); const focusables = document.querySelectorAll('button, [tabindex="0"], input, a[href]'); return { treeRole: tree ? tree.getAttribute('role') : null, rowCount: rows.length, focusableCount: focusables.length } })()`)
      p.check('tree-list-role', 'tree role=list', acc.treeRole === 'list', 'role=' + acc.treeRole)
      p.check('rows-present', 'tree rows present', acc.rowCount > 0, 'rows=' + acc.rowCount)
      const MAX_TAB = 80
      const trav = await tabTraversal(cdp, MAX_TAB)
      const tabLog = trav.tabLog
      p.info('tab-loop-detected', trav.loopDetected); p.info('tab-log', tabLog)
      p.check('tab-focus-identity-changes', 'Tab focus identity changes', tabLog.length >= 2 && tabLog.some((x, i) => i > 0 && !!x && JSON.stringify(x) !== JSON.stringify(tabLog[i - 1])), JSON.stringify(tabLog))
      const tabsText = tabLog.map((x) => x && x.name).join('|')
      p.check('tab-focus-hits-search', 'Tab focus hits search', /按名称搜索分类|search/.test(tabsText), tabsText)
      const newHitEntry = tabLog.find((e) => e && (e.testid === 'category-create' || /新建分类/.test(e.name || '')))
      p.check('tab-focus-hits-new', '新建分类 reached by real CDP Tab sequence', !!newHitEntry, JSON.stringify({ inRealTabOrder: !!newHitEntry, index: newHitEntry ? newHitEntry.index : -1, entry: newHitEntry, tabLog }))
      const newFocusableProbe = await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button')).find(e => /新建分类/.test((e.textContent||'').trim())); if (!b) return false; b.focus(); return document.activeElement === b })()`)
      p.check('new-category-programmatic-focusable', '新建分类 button programmatically focusable', newFocusableProbe === true, JSON.stringify({ inTabOrder: !!newHitEntry, focusable: newFocusableProbe, note: 'programmatic focus, NOT a Tab-hit assertion' }))
      p.check('tab-focus-hits-scope', 'Tab focus hits scope', /系统分类|用户自定义|全部|隐藏项目/.test(tabsText), tabsText)
      p.check('tab-focus-not-in-hidden-drawer', 'Tab focus not in hidden drawer', tabLog.every((x) => !x || x.visibleInViewport !== false), 'inViewportAll')
      // Enter：真实 Tab 到达新建分类按钮后再按 Enter 激活对话框
      const enterNav = await tabTo(cdp, SEL_IS_NEW_CATEGORY, MAX_TAB)
      p.info('enter-tab-reach', JSON.stringify(enterNav))
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
      await cdp.send('Input.dispatchKeyEvent', { type: 'char', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r' })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
      await sleep(900)
      const enterOpened = await cdp.evaluate('!!document.querySelector(\'[role=dialog],[class*=dialog],[class*=Dialog],[class*=modal],[class*=Modal]\')')
      p.check('enter-activates-dialog', 'real Enter opens dialog (after real Tab reaches button)', enterNav.hit === true && enterOpened, JSON.stringify({ tabReached: enterNav.hit, step: enterNav.step, opened: enterOpened }))
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }); await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }); await sleep(700)
      const afterEnterEsc = await cdp.evaluate('!!document.querySelector(\'[role=dialog],[class*=dialog],[class*=Dialog],[class*=modal],[class*=Modal]\')')
      p.check('escape-closes-after-enter', 'Escape closes after Enter', enterOpened === true && afterEnterEsc === false, JSON.stringify({ before: enterOpened, afterEsc: afterEnterEsc }))
      // Space：真实 Tab 到达新建分类按钮后再按 Space 激活对话框
      const spaceNav = await tabTo(cdp, SEL_IS_NEW_CATEGORY, MAX_TAB)
      p.info('space-tab-reach', JSON.stringify(spaceNav))
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 }); await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 }); await sleep(900)
      const spaceOpened = await cdp.evaluate('!!document.querySelector(\'[role=dialog],[class*=dialog],[class*=Dialog],[class*=modal],[class*=Modal]\')')
      p.check('space-activates-dialog', 'real Space opens dialog (after real Tab reaches button)', spaceNav.hit === true && spaceOpened, JSON.stringify({ tabReached: spaceNav.hit, step: spaceNav.step, opened: spaceOpened }))
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }); await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }); await sleep(700)
      const fv = await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button')).find(e => /新建分类/.test((e.textContent||'').trim())); if (!b) return { ok: false }; b.focus(); const cs = getComputedStyle(b); const r = b.getBoundingClientRect(); return { ok: true, outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, boxShadow: cs.boxShadow, inViewport: r.width>0 && r.height>0 && r.top>=0 } })()`)
      const fvPass = fv.ok && fv.outlineStyle !== 'none' && (parseFloat(fv.outlineWidth) > 0 || (fv.boxShadow && fv.boxShadow !== 'none')) && fv.inViewport
      p.check('focus-visible-styled', 'focus visible non-none + visible width/shadow + in viewport', fvPass === true, JSON.stringify(fv))
    }

  } catch (err) {
    console.error('[accept] ERROR:', err && err.stack)
    recorder.setInfo('fatalError', String(err && err.stack || err))
    if (launcher) { recorder.setInfo('launcherExitCode', launcher.state.exitCode); recorder.setInfo('launcherSignal', launcher.state.signalCode); recorder.setInfo('launcherOutputTail', controlledOutput(launcher.state)) }
  } finally {
    if (cdp) { try { cdp.ws.close() } catch (_) {} }
    if (launcher && launcher.child && launcher.child.pid) killTree(launcher.child.pid)
    await sleep(1800)
    if (!args.keep) { try { fs.rmSync(tempRoot, { recursive: true, force: true }); recorder.setInfo('tempDataRootCleaned', true); console.log('[accept] temp data root cleaned') } catch (_) { recorder.setInfo('tempDataRootCleaned', false) } } else { recorder.setInfo('tempDataRootCleaned', false) }
  }
  recorder.save()
  const summary = recorder.finalize()
  recorder.save()
  console.log('[accept] RESULT SUMMARY:', JSON.stringify(summary))
  if (summary && summary.success) { console.log('[accept] PASS — all expected phases / required checks present / no dup / no missing artifact / temp root cleaned'); process.exit(0) }
  else {
    console.error('[accept] FAIL — acceptance did not pass')
    if (summary) {
      if (summary.fatalError) console.error('  fatalError: ' + summary.fatalError)
      if (summary.missingPhases && summary.missingPhases.length) console.error('  missingPhases: ' + summary.missingPhases.join(','))
      if (summary.missingChecks && Object.keys(summary.missingChecks).length) console.error('  missingChecks: ' + JSON.stringify(summary.missingChecks))
      if (summary.duplicateChecks && Object.keys(summary.duplicateChecks).length) console.error('  duplicateChecks: ' + JSON.stringify(summary.duplicateChecks))
      if (summary.unexpectedCheckIds && Object.keys(summary.unexpectedCheckIds).length) console.error('  unexpectedCheckIds: ' + JSON.stringify(summary.unexpectedCheckIds))
      if (summary.failedChecks > 0) console.error('  failedChecks=' + summary.failedChecks + ': ' + (summary.failedChecksList || []).map((c) => c.phase + '/' + c.id).join(', '))
      if (summary.missingArtifacts && summary.missingArtifacts.length) console.error('  missingArtifacts: ' + summary.missingArtifacts.join(','))
      if (!summary.tempDataRootCleaned) console.error('  tempDataRootCleaned=false')
    }
    process.exit(summary && (summary.fatalError || (summary.missingArtifacts && summary.missingArtifacts.length)) ? 3 : 1)
  }
}

module.exports = {
  BATCH_IMPORT_R8_FLAG_ENV,
  BATCH_IMPORT_R8_FIXTURE_ENV,
  BATCH_IMPORT_R8_OWNER_MARKER,
  BATCH_IMPORT_R8_OWNER_SCOPE,
  BATCH_IMPORT_R8_PRELOAD,
  BATCH_IMPORT_R8_SOURCE_CONTRACTS,
  BATCH_IMPORT_R8_UI_SOURCE_FILES,
  BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE,
  BATCH_IMPORT_R8_ENTRY_SOURCE_FILES,
  BATCH_IMPORT_R8_CONTROL_CONTRACT,
  BATCH_IMPORT_R8_VIEWPORT,
  parseArgs,
  verifyBatchImportR8Anchors,
  createBatchImportR8Roots,
  verifyBatchImportR8Roots,
  buildBatchImportR8LaunchContract,
  selectUniqueBatchImportR8PageTarget,
  buildBatchImportR8SelectorProbe,
  assertBatchImportR8Facts,
  assertBatchImportR8SelectorState,
  assertBatchImportR8UniqueEntry,
  assertBatchImportR8TargetOption,
  setAndReadBatchImportR8Viewport,
  runBatchImportR8Sequence,
  registerBatchImportR8OwnedChild,
  cleanupBatchImportR8OwnedChild,
}

if (require.main === module) {
  main().catch((e) => { console.error('[accept] FATAL', e); process.exit(1) })
}
