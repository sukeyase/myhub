#!/usr/bin/env node
'use strict'
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const net = require('net')
const crypto = require('crypto')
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

main().catch((e) => { console.error('[accept] FATAL', e); process.exit(1) })