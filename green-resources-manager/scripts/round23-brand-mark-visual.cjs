#!/usr/bin/env node
'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')
const { execFileSync, spawn } = require('node:child_process')

const SOURCE_ROOT = path.resolve(__dirname, '..')
const PROJECT_ROOT = path.resolve(SOURCE_ROOT, '..')
const OWNED_ELECTRON_ROOT = 'C:\\Users\\34036\\Documents\\Codex\\2026-09-07\\grm-electron-isolated-validation-01a07b45'
const WORKSPACES_ROOT = path.join(PROJECT_ROOT, '.grm-workspaces')
const SAMPLE_SESSION_ROOT = path.join(WORKSPACES_ROOT, 'brand-mark-runtime-r10-20260921')
const RUN_FLAG = '--brand-visual'
const SESSION_ROOT_FLAG = '--session-root'
const COMPILE_ONLY_FLAG = '--compile-only'
const RUNNER_ID = 'round23-brand-mark-visual-r5'
const APP_ORIGIN = 'http://localhost:5173'
const APP_URL = APP_ORIGIN + '/'
const VITE_PORT = 5173
const CDP_PORT = 49268
const TASK_PORTS = Object.freeze([VITE_PORT, CDP_PORT])
const THEMES = Object.freeze(['a', 'b', 'd'])
const VIEWPORTS = Object.freeze([
  Object.freeze({ width: 1100, height: 900 }),
  Object.freeze({ width: 800, height: 900 }),
])
const STATES = Object.freeze(['baseline', 'focus-visible', 'hover', 'click-to-hide', 'request-failure-fallback'])
const APP_MARK_PATHS = Object.freeze({
  a: '/themes/a/brand/app-mark.svg',
  b: '/themes/b/app-mark.svg',
  d: '/themes/d/logo/app-mark.svg',
})
const BRAND_SELECTORS = Object.freeze({
  navigation: '#app-primary-navigation',
  host: '#app-primary-navigation .grm-desktop-brand',
  button: '#app-primary-navigation .grm-desktop-brand__mark-button',
  image: '#app-primary-navigation img.grm-desktop-brand__logo',
  title: '#app-primary-navigation .grm-desktop-brand__title',
  themeItem: '.setting-item',
  themeTitle: '.setting-title',
  themeSelect: 'select.setting-select',
  settingsNav: '#app-primary-navigation button[aria-label="设置"]',
})

const ACCEPTED_BRAND_ANCHORS = Object.freeze([
  Object.freeze({ file: 'public/app-mark-generic.svg', sha256: '0CE99796E5526D96AF1B7386DC2FEB4B4081B0B917C312F0A5A851729A3ADB5F' }),
  Object.freeze({ file: 'public/app-icon.png', sha256: '6E92409A206D9499F5CECBC8D442EF884F2506BE7B90E4A30B7E4E9E49B7DDB9' }),
  Object.freeze({ file: 'public/themes/a/brand/app-mark.svg', sha256: '5A90AA89AAC8C5D8F604F9A5CF3C1671BAB2F0F3AEFD7C8E68D5D572CE7A0B02' }),
  Object.freeze({ file: 'public/themes/b/app-mark.svg', sha256: '1AFCD4DB2669B10AB5C7369FF59D14A9B6B81BA02C87A0436BA37368E4C6C3F0' }),
  Object.freeze({ file: 'public/themes/d/logo/app-mark.svg', sha256: 'D605FB184250B56020852F110884BC6C6DE1ADBC015406D59D1D99E4D295D087' }),
  Object.freeze({ file: 'src/App.vue', sha256: 'BC0C326727A1B0C657C3CA8516DEC29CBCA497603B96BE73B08496907991A263' }),
  Object.freeze({ file: 'src/utils/themeRuntime.ts', sha256: '7B5E178E5DDD596B55747659670997EC3D1860BA160423A9C63509BBDB53CE73' }),
  Object.freeze({ file: 'src/components/app-shell/AppBrandMark.vue', sha256: '585C3E56CA0B528D305B5949E3DCB26AD72043997EF61F5BB2CA1A72EEF45DA3' }),
  Object.freeze({ file: 'src/tests/round5b-app-mark.spec.ts', sha256: '0D07E698ED8A07A41DA3ED3FB49599D3EAFAC9653FA93E0D5EE2953408CCD90A' }),
  Object.freeze({ file: 'src/tests/sidebar-brand-name.spec.ts', sha256: '6DFD5E0747FBDC1FD25851EF9219A35C67AF9D9D4B45E6806C4FF0E0A19E9A0B' }),
  Object.freeze({ file: 'src/tests/ui-framework/theme-asset-resolution.spec.ts', sha256: '05713613EC40033851ADCA16E574CB76857DAF28F68DD8E71CC58D4DB8BEDC72' }),
  Object.freeze({ file: 'src/tests/ui-framework/theme-asset-reactivity.spec.ts', sha256: 'C56374ED18792A4798401EED56ACFB5AEB8599707C7762ECBCC4E828C8CEA5B7' }),
])
const ACCEPTED_RUNTIME_SOURCE_ANCHORS = Object.freeze([
  Object.freeze({ file: 'package.json', sha256: '2030AEC3CE9CDD99D13CE311F34290FF3D1C08DD0B0AF0E69126869547081CB3' }),
  Object.freeze({ file: 'vite.config.js', sha256: '782EE6D611699BD9AC4E8F6E0F00462A8A313CB9F0B377AD12A272CA58BB6E45' }),
  Object.freeze({ file: 'electron/main.js', sha256: 'D7BDF7DCE4F85CFFD497D85442C99A3B677013AC63DDD661630D44754A60C3E7' }),
])
const ACCEPTED_OWNED_RUNTIME_ANCHORS = Object.freeze([
  Object.freeze({ file: 'node_modules/electron/dist/electron.exe', bytes: 176265728, sha256: 'F1FDB3E045EFF53D860BB757980DD194B392910FC8A9B640BAE912388CDA9C4C' }),
  Object.freeze({ file: 'node_modules/electron/package.json', bytes: 586, sha256: 'CD22371165A55D910E43117C5F9274A9F0F3CF13D205F8C489D41EEC6756B833' }),
  Object.freeze({ file: 'scripts/electron-dev.cjs', bytes: 13442, sha256: '9765FDD7DAEACB0CA47E30CDDBE12E0B3E7701EC39F2AAB7C89253C83300C71B' }),
  Object.freeze({ file: 'node_modules/better-sqlite3/build/Release/better_sqlite3.node', bytes: 1895424, sha256: '2917D991B2A4B56A272E440F15559C0255F53A2ADC777B2F08CD0A29DB38BA64' }),
  Object.freeze({ file: 'scripts/round23-resource-accept.cjs', bytes: 292766, sha256: '585AEEFB9075992D594EF6129CB999E07D67648927216CBFBE2599ADDC7F72B2' }),
  Object.freeze({ file: 'scripts/round23-electron-accept.cjs', bytes: 91835, sha256: 'DA3E3F5EC4C319B65D1F67C75E9413EE14EA9350E6F473102EA490D6E9588C51' }),
])
const PREIMAGE_ABSENT_PATHS = Object.freeze([
  'green-resources-manager/scripts/round23-brand-mark-visual.cjs',
  'green-resources-manager/src/tests/round23-brand-mark-visual-harness.spec.ts',
])
const REQUIRED_EVIDENCE_FIELDS = Object.freeze([
  'schemaVersion', 'runner', 'cell.theme', 'cell.viewport', 'cell.state', 'origin',
  'theme.dataTheme', 'theme.dataThemePack', 'image.srcAttribute', 'image.currentSrc',
  'image.complete', 'image.naturalWidth', 'image.naturalHeight', 'image.rect', 'image.style',
  'button.rect', 'button.ariaLabel', 'button.style', 'host.rect', 'viewport.innerWidth',
  'viewport.innerHeight', 'viewport.devicePixelRatio', 'nativeWindowBounds', 'osDisplayScale',
  'centers.imageButtonDelta', 'centers.buttonHostDelta', 'alpha.bounds', 'alpha.transparentMargins',
  'alpha.transparentPixelRatio', 'alpha.centroid', 'alpha.opticalCenterDelta', 'interactions',
])

function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']'
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}'
  }
  return JSON.stringify(value)
}

function pathKey(value, pathApi = path) {
  return pathApi.resolve(value).replace(/[\\/]+$/u, '').toLowerCase()
}

function isStrictDescendant(parent, target, pathApi = path) {
  const relative = pathApi.relative(pathApi.resolve(parent), pathApi.resolve(target))
  return Boolean(relative) && relative !== '..' && !relative.startsWith('..' + pathApi.sep) && !pathApi.isAbsolute(relative)
}

function makeCellId(theme, viewport, state) {
  return theme + '-' + viewport.width + 'x' + viewport.height + '-' + state
}

function buildVisualMatrix() {
  return THEMES.flatMap((theme) => VIEWPORTS.flatMap((viewport) => STATES.map((state) => Object.freeze({
    id: makeCellId(theme, viewport, state),
    theme,
    viewport: { width: viewport.width, height: viewport.height },
    state,
    expectedMarkPath: APP_MARK_PATHS[theme],
  }))))
}

function validateVisualMatrix(matrix) {
  const expected = buildVisualMatrix()
  if (!Array.isArray(matrix) || matrix.length !== expected.length) throw new Error('brand visual matrix must contain exactly 30 cells')
  const keys = new Set()
  for (let index = 0; index < matrix.length; index += 1) {
    const actual = matrix[index]
    const target = expected[index]
    if (!actual || actual.id !== target.id || actual.theme !== target.theme || actual.state !== target.state ||
        stableJson(actual.viewport) !== stableJson(target.viewport) || actual.expectedMarkPath !== target.expectedMarkPath) {
      throw new Error('brand visual matrix differs from its deterministic theme/viewport/state order at index ' + index)
    }
    if (keys.has(actual.id)) throw new Error('brand visual matrix contains a duplicate cell: ' + actual.id)
    keys.add(actual.id)
  }
  return true
}

function createCompilePlan() {
  const plan = {
    schemaVersion: 1,
    runner: RUNNER_ID,
    enabledByDefault: false,
    activation: { exactFlag: RUN_FLAG, sessionRootFlag: SESSION_ROOT_FLAG, sessionRoot: SAMPLE_SESSION_ROOT },
    preimages: PREIMAGE_ABSENT_PATHS.map((file) => ({ file, initialState: 'ABSENT', checkedBeforeWrite: true })),
    mode: { kind: 'electron-dev-current-source', sourceRoot: SOURCE_ROOT, ownedElectronRoot: OWNED_ELECTRON_ROOT, appEntry: 'electron/main.js', gpu: 'normal-default', smoke: false },
    acceptedBrandSourceAndOwnedAnchors: ACCEPTED_BRAND_ANCHORS,
    acceptedRuntimeSourceAnchors: ACCEPTED_RUNTIME_SOURCE_ANCHORS,
    acceptedOwnedRuntimeAnchors: ACCEPTED_OWNED_RUNTIME_ANCHORS,
    ports: [{ role: 'vite', address: '127.0.0.1', port: VITE_PORT }, { role: 'cdp', address: '127.0.0.1', port: CDP_PORT }],
    appPage: { url: APP_URL, origin: APP_ORIGIN, route: 'production app route; no file or dist renderer' },
    sessionLayout: {
      root: SAMPLE_SESSION_ROOT,
      dataRoot: path.join(SAMPLE_SESSION_ROOT, 'data-root'),
      saveData: path.join(SAMPLE_SESSION_ROOT, 'data-root', 'SaveData'),
      profile: path.join(SAMPLE_SESSION_ROOT, 'profile'),
      evidence: path.join(SAMPLE_SESSION_ROOT, 'evidence'),
    },
    selectors: BRAND_SELECTORS,
    themes: THEMES,
    viewports: VIEWPORTS,
    states: STATES,
    matrix: buildVisualMatrix(),
    evidence: {
      fullWindowPngPerCell: true,
      sameStemJsonPerCell: true,
      requiredFields: REQUIRED_EVIDENCE_FIELDS,
      minimumButtonCssPixels: 44,
      maxCenterDeltaCssPixels: 1,
      assetAlphaMeasuredFromLoadedImage: true,
      nativeBoundsAndDisplayScaleMeasured: true,
    },
    interactionContract: {
      themeSelection: 'production Settings UI select via pointer and keyboard; verify data-theme and data-theme-pack',
      focus: 'Tab traversal to actual brand button and :focus-visible proof',
      hover: 'pointer movement; active element preserved',
      click: 'one production button click; fixed generic raster mark while title and aria-label stay unchanged',
      fallback: 'CDP Fetch.failRequest for exact current app-mark URL; no synthetic error event',
      restoreRendererBetweenPersistentStates: true,
    },
    safety: {
      existingSession: 'refuse; session and evidence are never deleted',
      unrelatedPageOrWindow: 'refuse',
      fallbackVitePort: 'refuse',
      firstFailureStopsTargetActions: true,
      failureScreenshotAttempts: 1,
      evidenceBeforeCleanup: true,
      cleanupOnlyRecordedOwnedProcesses: true,
      runtimeInThisBatch: 'NOT VERIFIED; compile-only and focused source checks do not start runtime',
    },
  }
  validateCompilePlan(plan)
  const fingerprint = crypto.createHash('sha256').update(stableJson(plan)).digest('hex').toUpperCase()
  return Object.assign({}, plan, { fingerprint })
}

function validateCompilePlan(plan) {
  if (!plan || plan.schemaVersion !== 1 || plan.runner !== RUNNER_ID || plan.enabledByDefault !== false) throw new Error('compile plan identity or default-off contract is invalid')
  if (!plan.activation || plan.activation.exactFlag !== RUN_FLAG || plan.activation.sessionRootFlag !== SESSION_ROOT_FLAG) throw new Error('compile plan activation/session contract is invalid')
  const sessionRoot = validateSessionRootRequest(plan.activation.sessionRoot)
  if (!plan.mode || plan.mode.kind !== 'electron-dev-current-source' || plan.mode.gpu !== 'normal-default' || plan.mode.smoke !== false || plan.mode.appEntry !== 'electron/main.js') throw new Error('compile plan launch mode is not current-source dev with normal GPU and non-smoke settings')
  if (!Array.isArray(plan.acceptedBrandSourceAndOwnedAnchors) || plan.acceptedBrandSourceAndOwnedAnchors.length !== 12) throw new Error('compile plan must pin all twelve accepted R3 brand source/owned files')
  if (!Array.isArray(plan.acceptedRuntimeSourceAnchors) || plan.acceptedRuntimeSourceAnchors.length < 3) throw new Error('compile plan is missing source launch anchors')
  if (!Array.isArray(plan.acceptedOwnedRuntimeAnchors) || plan.acceptedOwnedRuntimeAnchors.length < 6) throw new Error('compile plan is missing owned Electron, launcher or native anchors')
  for (const anchor of [...plan.acceptedBrandSourceAndOwnedAnchors, ...plan.acceptedRuntimeSourceAnchors, ...plan.acceptedOwnedRuntimeAnchors]) {
    if (!anchor || typeof anchor.file !== 'string' || !/^[A-F0-9]{64}$/u.test(anchor.sha256)) throw new Error('compile plan contains an invalid source/runtime hash anchor')
    if (anchor.bytes !== undefined && (!Number.isInteger(anchor.bytes) || anchor.bytes <= 0)) throw new Error('compile plan contains an invalid runtime anchor size')
  }
  validateVisualMatrix(plan.matrix)
  if (!plan.ports || plan.ports.length !== 2 || plan.ports[0].port !== 5173 || plan.ports[1].port !== 49268 || plan.ports.some((port) => port.address !== '127.0.0.1')) throw new Error('compile plan ports must be strict loopback 5173 and 49268')
  if (!plan.sessionLayout) throw new Error('compile plan session layout is missing')
  const plannedSessionRoot = validateSessionRootRequest(plan.sessionLayout.root)
  if (pathKey(plannedSessionRoot) !== pathKey(sessionRoot) ||
      pathKey(plan.sessionLayout.dataRoot) !== pathKey(path.join(sessionRoot, 'data-root')) ||
      pathKey(plan.sessionLayout.saveData) !== pathKey(path.join(sessionRoot, 'data-root', 'SaveData')) ||
      pathKey(plan.sessionLayout.profile) !== pathKey(path.join(sessionRoot, 'profile')) ||
      pathKey(plan.sessionLayout.evidence) !== pathKey(path.join(sessionRoot, 'evidence'))) throw new Error('compile plan session children do not derive from its policy-approved root')
  if (!plan.evidence || plan.evidence.fullWindowPngPerCell !== true || plan.evidence.sameStemJsonPerCell !== true || plan.evidence.minimumButtonCssPixels !== 44 || plan.evidence.maxCenterDeltaCssPixels !== 1) throw new Error('compile plan evidence contract is incomplete')
  if (!plan.safety || plan.safety.firstFailureStopsTargetActions !== true || plan.safety.failureScreenshotAttempts !== 1 || plan.safety.evidenceBeforeCleanup !== true || plan.safety.cleanupOnlyRecordedOwnedProcesses !== true) throw new Error('compile plan failure/cleanup contract is incomplete')
  return true
}

function parseInvocation(argv, options = {}) {
  const args = Array.from(argv || [], String)
  if (args.length === 1 && args[0] === COMPILE_ONLY_FLAG) {
    const plan = createCompilePlan()
    validateCompilePlan(plan)
    return { status: 'compile-only', runner: RUNNER_ID, plan }
  }
  const runCount = args.filter((arg) => arg === RUN_FLAG).length
  if (runCount === 0) return { status: 'disabled', runner: RUNNER_ID, enabledByDefault: false, sideEffects: [] }
  if (runCount !== 1) return { status: 'refused', runner: RUNNER_ID, reason: 'the explicit brand visual flag must appear exactly once' }
  if (args.length !== 3 || args[1] !== SESSION_ROOT_FLAG) return { status: 'refused', runner: RUNNER_ID, reason: 'activation requires only --brand-visual --session-root <approved absolute path>' }
  try {
    return { status: 'run', runner: RUNNER_ID, sessionRoot: validateSessionRootRequest(args[2], options) }
  } catch (error) {
    return { status: 'refused', runner: RUNNER_ID, reason: error.message }
  }
}

async function dispatchInvocation(argv, dependencies = {}) {
  const parsed = parseInvocation(argv, dependencies.validationOptions || {})
  if (parsed.status !== 'run') return parsed
  if (typeof dependencies.run !== 'function') return { status: 'activation-validated', runner: RUNNER_ID, sessionRoot: parsed.sessionRoot }
  return dependencies.run(parsed)
}

function validateSessionRootRequest(sessionRoot, options = {}) {
  const pathApi = options.pathApi || path
  const projectRoot = pathApi.resolve(options.projectRoot || PROJECT_ROOT)
  const workspaceRoot = pathApi.resolve(options.workspaceRoot || WORKSPACES_ROOT)
  if (typeof sessionRoot !== 'string' || !sessionRoot.trim() || !pathApi.isAbsolute(sessionRoot)) throw new Error('session root must be an absolute path')
  if (sessionRoot.split(/[\\/]+/u).includes('..')) throw new Error('session root cannot contain parent-directory traversal')
  const resolved = pathApi.resolve(sessionRoot)
  const expectedWorkspaceRoot = pathApi.join(projectRoot, '.grm-workspaces')
  if (!isStrictDescendant(projectRoot, workspaceRoot, pathApi) || pathKey(workspaceRoot, pathApi) !== pathKey(expectedWorkspaceRoot, pathApi)) throw new Error('.grm-workspaces must be the direct child of the project root')
  if (pathKey(pathApi.dirname(resolved), pathApi) !== pathKey(workspaceRoot, pathApi)) throw new Error('session root must be a direct child of the project .grm-workspaces')
  if (!/^brand-mark-runtime-r[1-9][0-9]*-[0-9]{8}$/u.test(pathApi.basename(resolved))) throw new Error('session root name must match brand-mark-runtime-rN-YYYYMMDD')
  return resolved
}

function isLinkOrReparsePoint(stat) {
  if (!stat) return false
  if (typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink()) return true
  if (typeof stat.attributes === 'number' && (stat.attributes & 0x400) !== 0) return true
  if (Array.isArray(stat.attributes) && stat.attributes.some((attribute) => String(attribute).toLowerCase() === 'reparsepoint')) return true
  return false
}

function readPathChain(target, options = {}) {
  const fsApi = options.fsApi || fs
  const pathApi = options.pathApi || path
  const allowMissingFinal = options.allowMissingFinal === true
  const absolute = pathApi.resolve(target)
  const parsed = pathApi.parse(absolute)
  const segments = absolute.slice(parsed.root.length).split(pathApi.sep).filter(Boolean)
  let current = parsed.root
  let currentStat = null
  for (let index = 0; index < segments.length; index += 1) {
    current = pathApi.join(current, segments[index])
    let stat
    try {
      stat = fsApi.lstatSync(current)
    } catch (error) {
      if (allowMissingFinal && index === segments.length - 1 && error && error.code === 'ENOENT') return { exists: false, path: absolute, parent: pathApi.dirname(absolute) }
      throw new Error('cannot inspect path component ' + current + ': ' + (error && error.message ? error.message : String(error)))
    }
    if (isLinkOrReparsePoint(stat)) throw new Error('path is a symbolic link or reparse point: ' + current)
    if (index < segments.length - 1 && !stat.isDirectory()) throw new Error('path component is not a directory: ' + current)
    currentStat = stat
  }
  if (!segments.length) currentStat = fsApi.lstatSync(parsed.root)
  return { exists: true, path: absolute, stat: currentStat }
}

function assertFreshSessionLocation(sessionRoot, options = {}) {
  const pathApi = options.pathApi || path
  const fsApi = options.fsApi || fs
  const projectRoot = options.projectRoot || PROJECT_ROOT
  const workspaceRoot = options.workspaceRoot || WORKSPACES_ROOT
  const resolved = validateSessionRootRequest(sessionRoot, { pathApi, projectRoot, workspaceRoot })
  const workspace = readPathChain(workspaceRoot, { fsApi, pathApi })
  if (!workspace.stat.isDirectory()) throw new Error('.grm-workspaces is not a plain directory')
  const candidate = readPathChain(resolved, { fsApi, pathApi, allowMissingFinal: true })
  if (candidate.exists) throw new Error('the requested session already exists; session reuse is refused')
  return { sessionRoot: resolved, workspaceRoot: pathApi.resolve(workspaceRoot), exists: false }
}

function verifyAnchorSet(root, anchors, options = {}) {
  const fsApi = options.fsApi || fs
  const pathApi = options.pathApi || path
  const realRoot = fsApi.realpathSync(root)
  if (pathKey(realRoot, pathApi) !== pathKey(root, pathApi)) throw new Error('anchor root resolves through a link or alternate path: ' + root)
  readPathChain(root, { fsApi, pathApi })
  const verified = []
  for (const anchor of anchors) {
    const filePath = pathApi.join(root, anchor.file)
    const inspected = readPathChain(filePath, { fsApi, pathApi })
    if (!inspected.stat.isFile()) throw new Error('anchor is not a regular file: ' + anchor.file)
    const bytes = fsApi.readFileSync(filePath)
    const actual = crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase()
    if (actual !== anchor.sha256) throw new Error('anchor hash mismatch: ' + anchor.file)
    if (anchor.bytes !== undefined && bytes.length !== anchor.bytes) throw new Error('anchor size mismatch: ' + anchor.file)
    verified.push({ file: anchor.file, bytes: bytes.length, sha256: actual })
  }
  return verified
}

function verifyAcceptedAnchors(options = {}) {
  const sourceRoot = options.sourceRoot || SOURCE_ROOT
  const ownedRoot = options.ownedRoot || OWNED_ELECTRON_ROOT
  const sourceAnchors = [...ACCEPTED_BRAND_ANCHORS, ...ACCEPTED_RUNTIME_SOURCE_ANCHORS]
  const source = verifyAnchorSet(sourceRoot, sourceAnchors, options)
  const owned = verifyAnchorSet(ownedRoot, sourceAnchors, options)
  const runtime = verifyAnchorSet(ownedRoot, ACCEPTED_OWNED_RUNTIME_ANCHORS, options)
  return { sourceRoot, ownedRoot, source, owned, runtime }
}

function assertNoReparsePath(target, options = {}) {
  const result = readPathChain(target, options)
  if (!result.stat) throw new Error('path does not exist: ' + target)
  return result
}

function assertApprovedFreshSession(sessionRoot, options = {}) {
  const pathApi = options.pathApi || path
  const fsApi = options.fsApi || fs
  const fresh = assertFreshSessionLocation(sessionRoot, options)
  const layout = {
    root: fresh.sessionRoot,
    dataRoot: pathApi.join(fresh.sessionRoot, 'data-root'),
    saveData: pathApi.join(fresh.sessionRoot, 'data-root', 'SaveData'),
    profile: pathApi.join(fresh.sessionRoot, 'profile'),
    evidence: pathApi.join(fresh.sessionRoot, 'evidence'),
  }
  return layout
}

function createSessionLayout(sessionRoot, options = {}) {
  const fsApi = options.fsApi || fs
  const pathApi = options.pathApi || path
  const layout = assertApprovedFreshSession(sessionRoot, Object.assign({}, options, { fsApi, pathApi }))
  fsApi.mkdirSync(layout.root)
  for (const directory of new Set([layout.dataRoot, pathApi.dirname(layout.saveData), layout.saveData, layout.profile, layout.evidence])) {
    fsApi.mkdirSync(directory)
    const stat = assertNoReparsePath(directory, { fsApi, pathApi }).stat
    if (!stat.isDirectory()) throw new Error('new session component is not a plain directory: ' + directory)
  }
  if (fsApi.readdirSync(layout.saveData).length || fsApi.readdirSync(layout.profile).length) throw new Error('fresh isolated SaveData/profile directories are not empty')
  layout.ownerManifest = pathApi.join(layout.evidence, 'run-owner.json')
  layout.launchLog = pathApi.join(layout.evidence, 'process.log')
  return layout
}

function guardRuntimeFlags(argv, env = process.env, platform = process.platform) {
  const args = Array.from(argv || [], String)
  const blocked = args.find((arg) => /(?:^|[-_])smoke(?:$|[-_=])/iu.test(arg) ||
    /^--(?:disable-gpu|disable-gpu-compositing|disable-gpu-rasterization|use-gl|use-angle|headless|no-sandbox|in-process-gpu)(?:=|$)/iu.test(arg))
  if (blocked) throw new Error('smoke or non-normal-GPU argument is forbidden: ' + blocked)
  const active = /^(?:1|true|yes|on|software|swiftshader|headless|llvmpipe|softpipe|swr|warp)$/iu
  for (const [key, rawValue] of Object.entries(env || {})) {
    const value = String(rawValue || '').trim()
    if (/smoke/iu.test(key) && value && active.test(value)) throw new Error('smoke environment override is forbidden: ' + key)
    if (/(?:gpu|angle|opengl|swiftshader|mesa|gallium)/iu.test(key) && value && active.test(value)) throw new Error('non-normal-GPU environment override is forbidden: ' + key)
  }
  if (env.GRM_DEV_SERVER_BIN || env.GRM_ELECTRON_BIN || env.ELECTRON_OVERRIDE_DIST_PATH) throw new Error('custom Vite or Electron executable override is forbidden')
  if (env.NODE_OPTIONS && /--(?:require|import|loader|inspect)(?:=|\\s|$)/iu.test(env.NODE_OPTIONS)) throw new Error('NODE_OPTIONS may not inject code or inspectors')
  if (platform !== 'win32') throw new Error('the approved owned Electron run is Windows-only')
  return true
}

function buildLaunchEnvironment(baseEnv, dataRoot) {
  const env = Object.assign({}, baseEnv || {})
  for (const key of Object.keys(env)) {
    if (/smoke/iu.test(key) || /(?:gpu|angle|opengl|swiftshader|mesa|gallium)/iu.test(key)) delete env[key]
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.GRM_DEV_SERVER_BIN
  delete env.GRM_ELECTRON_BIN
  delete env.ELECTRON_OVERRIDE_DIST_PATH
  env.NODE_ENV = 'development'
  env.GRM_TEMP_DATA_ROOT = path.resolve(dataRoot)
  return env
}

function buildLaunchContract(layout, options = {}) {
  const env = buildLaunchEnvironment(options.env || process.env, layout.dataRoot)
  const viteScript = path.join(SOURCE_ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
  const electronExe = path.join(OWNED_ELECTRON_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
  return {
    mode: 'electron-dev-current-source',
    sourceRoot: SOURCE_ROOT,
    ownedElectronRoot: OWNED_ELECTRON_ROOT,
    vite: {
      executable: process.execPath,
      args: [viteScript, '--host', '127.0.0.1', '--port', String(VITE_PORT), '--strictPort', '--clearScreen', 'false'],
      cwd: SOURCE_ROOT,
      expectedListener: { address: '127.0.0.1', port: VITE_PORT },
    },
    electron: {
      executable: electronExe,
      args: [OWNED_ELECTRON_ROOT, '--user-data-dir=' + layout.profile, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + CDP_PORT],
      cwd: OWNED_ELECTRON_ROOT,
      expectedListener: { address: '127.0.0.1', port: CDP_PORT },
      gpu: 'normal-default',
      smoke: false,
    },
    env,
    ports: TASK_PORTS.slice(),
    fallbackPorts: false,
    runtimeStarted: false,
  }
}

async function assertPortsAvailable(ports, probe) {
  for (const port of ports) if (await probe(port) !== true) throw new Error('required loopback port is already occupied: ' + port)
  return true
}

function checkPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => server.close((error) => error ? reject(error) : resolve(true)))
  })
}

function assertNoUnexpectedListeners(rows, ownedPids = []) {
  const allowed = new Set(Array.from(ownedPids, Number))
  const listeners = Array.isArray(rows) ? rows : []
  for (const row of listeners) {
    const address = String(row.LocalAddress || row.localAddress || row.address || '').toLowerCase()
    const pid = Number(row.OwningProcess || row.owningProcess || row.pid)
    if (!['127.0.0.1', '::1', '0:0:0:0:0:0:0:1'].includes(address)) throw new Error('listener is not bound to loopback: ' + address)
    if (ownedPids.length && !allowed.has(pid)) throw new Error('listener PID is not owned by this run: ' + pid)
    if (!Number.isInteger(pid) || pid <= 0) throw new Error('listener PID is missing or invalid')
  }
  return listeners.length
}

function assertPortsReleased(rowsByPort) {
  for (const port of TASK_PORTS) {
    const rows = rowsByPort && rowsByPort[port] ? rowsByPort[port] : []
    if (rows.length) throw new Error('task port still has listeners after cleanup: ' + port)
  }
  return true
}

function normalizeExactAppUrl(value) {
  try {
    const parsed = new URL(value)
    return parsed.href
  } catch (_) {
    return ''
  }
}

function selectUniquePageTarget(targets, expectedUrl = APP_URL, port = CDP_PORT) {
  if (!Array.isArray(targets)) throw new Error('CDP target response is not an array')
  const pages = targets.filter((target) => target && target.type === 'page')
  if (pages.length !== 1) throw new Error('CDP must expose exactly one page window; unrelated and duplicate pages are refused')
  const target = pages[0]
  const url = normalizeExactAppUrl(target.url)
  if (url !== normalizeExactAppUrl(expectedUrl) || url !== APP_URL) throw new Error('CDP page is not the exact current-source localhost:5173 application root')
  if (typeof target.id !== 'string' || !target.id || typeof target.webSocketDebuggerUrl !== 'string') throw new Error('owned page target identity or debugger endpoint is missing')
  let socketUrl
  try { socketUrl = new URL(target.webSocketDebuggerUrl) } catch (_) { throw new Error('page debugger WebSocket URL is invalid') }
  if (socketUrl.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(socketUrl.hostname.toLowerCase()) || Number(socketUrl.port) !== port || !/^\/devtools\/page\//u.test(socketUrl.pathname)) {
    throw new Error('page debugger endpoint is not the exact approved loopback CDP port')
  }
  return Object.assign({}, target, { loopbackWebSocketUrl: 'ws://127.0.0.1:' + port + socketUrl.pathname })
}

function findPairedDevToolsTarget(targets, appTarget, port = CDP_PORT) {
  if (!Array.isArray(targets)) throw new Error('CDP target response is not an array')
  const others = targets.filter((target) => target && target.id !== appTarget.id)
  const paired = []
  for (const target of others) {
    if (target.type !== 'other' || typeof target.url !== 'string' || !target.url.startsWith('devtools://')) throw new Error('unrelated CDP window/target is present')
    let parsed
    try { parsed = new URL(target.url) } catch (_) { throw new Error('DevTools target URL is invalid') }
    const ws = parsed.searchParams.get('ws')
    const prefixes = ['127.0.0.1:', 'localhost:', '[::1]:'].map((host) => host + port + '/devtools/page/' + appTarget.id)
    if (!ws || !prefixes.some((prefix) => ws === prefix)) throw new Error('DevTools page is not paired to the unique owned application target')
    paired.push(target)
  }
  if (paired.length !== 1) throw new Error('exactly one owned DevTools page must be mapped before close')
  return paired[0]
}

function assertPageProof(proof) {
  if (!proof || proof.origin !== APP_ORIGIN || proof.pathname !== '/' || proof.moduleEntry !== '/src/main.ts' || proof.electronApi !== true || proof.distRenderer !== false) {
    throw new Error('live renderer is not the owned current-source Electron page at localhost:5173/')
  }
  return true
}

function rectCenter(rect) {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

function rectIsValid(rect) {
  return Boolean(rect && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(rect[key])) && rect.width > 0 && rect.height > 0)
}

function assertBrandMeasurement(measurement, cell) {
  if (!measurement || measurement.schemaVersion !== 1 || measurement.runner !== RUNNER_ID) throw new Error('brand evidence schema identity is missing')
  if (!measurement.cell || measurement.cell.theme !== cell.theme || measurement.cell.state !== cell.state || measurement.cell.id !== cell.id) throw new Error('brand evidence cell identity mismatch')
  if (measurement.origin !== APP_ORIGIN || measurement.theme?.dataTheme !== cell.theme || measurement.theme?.dataThemePack !== cell.theme) throw new Error('brand evidence origin or A/B/D theme attributes mismatch')
  const viewport = measurement.viewport
  if (!viewport || viewport.innerWidth !== cell.viewport.width || viewport.innerHeight !== cell.viewport.height || !Number.isFinite(viewport.devicePixelRatio) || viewport.devicePixelRatio <= 0) throw new Error('brand evidence CSS viewport/DPR mismatch')
  if (!measurement.nativeWindowBounds || !Number.isFinite(measurement.nativeWindowBounds.width) || measurement.nativeWindowBounds.width <= 0 || !Number.isFinite(measurement.nativeWindowBounds.height) || measurement.nativeWindowBounds.height <= 0 || !Number.isFinite(measurement.osDisplayScale) || measurement.osDisplayScale <= 0) throw new Error('native window bounds or OS display scale is missing')
  const image = measurement.image
  const button = measurement.button
  const host = measurement.host
  if (!image || image.complete !== true || !Number.isFinite(image.naturalWidth) || image.naturalWidth <= 0 || !Number.isFinite(image.naturalHeight) || image.naturalHeight <= 0 || !rectIsValid(image.rect)) throw new Error('brand image did not decode or has incomplete geometry')
  if (!button || !rectIsValid(button.rect) || !host || !rectIsValid(host.rect)) throw new Error('brand button/host geometry is incomplete')
  if (button.rect.width < 44 || button.rect.height < 44) throw new Error('brand interaction target is smaller than 44 CSS pixels')
  if (!image.style || !button.style || !Array.isArray(measurement.ancestorStyles) || !measurement.ancestorStyles.length) throw new Error('computed crop/mask/filter/shadow/overflow style evidence is incomplete')
  for (const key of ['objectFit', 'borderRadius', 'clipPath', 'mask', 'filter', 'boxShadow']) if (typeof image.style[key] !== 'string') throw new Error('image computed style field is missing: ' + key)
  for (const key of ['outlineStyle', 'outlineWidth', 'outlineOffset', 'transform', 'filter', 'boxShadow']) if (typeof button.style[key] !== 'string') throw new Error('button computed style field is missing: ' + key)
  if (!measurement.alpha || !Number.isFinite(measurement.alpha.transparentPixelRatio) || measurement.alpha.transparentPixelRatio < 0 || measurement.alpha.transparentPixelRatio > 1 ||
      !measurement.alpha.bounds || !measurement.alpha.transparentMargins || !measurement.alpha.centroid || !measurement.alpha.opticalCenterDelta || measurement.alpha.nonTransparentPixels <= 0) {
    throw new Error('loaded asset alpha bounds/margins/ratio/centroid are incomplete')
  }
  for (const group of [measurement.alpha.transparentMargins, measurement.alpha.centroid, measurement.alpha.opticalCenterDelta]) {
    if (!Object.values(group).every(Number.isFinite)) throw new Error('alpha analysis contains non-finite coordinates')
  }
  if (!measurement.centers || !measurement.centers.imageButtonDelta || !measurement.centers.buttonHostDelta) throw new Error('brand optical geometry deltas are missing')
  for (const delta of [measurement.centers.imageButtonDelta, measurement.centers.buttonHostDelta]) {
    if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y) || Math.abs(delta.x) > 1 || Math.abs(delta.y) > 1) throw new Error('brand image/button/host centers differ by more than one CSS pixel')
  }
  const expectedPath = cell.state === 'click-to-hide' ? '/app-icon.png'
    : (cell.state === 'request-failure-fallback' ? '/app-mark-generic.svg' : cell.expectedMarkPath)
  if (!image.currentSrc || new URL(image.currentSrc).origin !== APP_ORIGIN || new URL(image.currentSrc).pathname !== expectedPath) throw new Error('brand image currentSrc does not match the expected production/fallback asset')
  if (cell.state === 'click-to-hide' && image.srcAttribute !== './app-icon.png') throw new Error('click state did not retain the new fixed generic raster mark')
  if (cell.state === 'request-failure-fallback' && image.srcAttribute !== './app-mark-generic.svg') throw new Error('request-failure state did not use the neutral generic mark')
  if (['baseline', 'focus-visible', 'hover'].includes(cell.state)) {
    const sourceUrl = new URL(image.srcAttribute, APP_URL)
    if (sourceUrl.origin !== APP_ORIGIN || sourceUrl.pathname !== cell.expectedMarkPath) throw new Error('baseline/focus/hover state did not retain the selected app-mark source')
  }
  if (typeof measurement.title?.text !== 'string' || !measurement.title.text.trim() || !button.ariaLabel || measurement.title.text !== button.ariaLabel) throw new Error('brand title/button accessible label is empty or inconsistent')
  if (!measurement.interactions || !measurement.interactions[cell.state] || measurement.interactions[cell.state].verified !== true) throw new Error('state-specific production interaction is not verified')
  if (cell.state === 'focus-visible' && (measurement.interactions[cell.state].activeElementIsButton !== true || measurement.interactions[cell.state].focusVisible !== true)) throw new Error('focus state was not reached by keyboard on the actual button')
  if (cell.state === 'hover' && (measurement.interactions[cell.state].pointerHoveredButton !== true || measurement.interactions[cell.state].activeElementPreserved !== true)) throw new Error('hover state did not preserve focus while moving the pointer')
  if (cell.state === 'click-to-hide' && measurement.interactions[cell.state].titlePreserved !== true) throw new Error('click state changed the title or accessible label')
  if (cell.state === 'request-failure-fallback' && (measurement.interactions[cell.state].exactRequestFailed !== true || measurement.interactions[cell.state].requestUrl !== APP_ORIGIN + cell.expectedMarkPath)) throw new Error('fallback was not caused by one exact owned app-mark request failure')
  return true
}

async function runVisualSequence(ops) {
  const captured = []
  const matrixById = new Map(buildVisualMatrix().map((cell) => [cell.id, cell]))
  for (const theme of THEMES) {
    await ops.openSettingsThroughNavigation()
    await ops.selectThemeThroughSettings(theme)
    const themeProof = await ops.verifyTheme(theme)
    if (!themeProof || themeProof.dataTheme !== theme || themeProof.dataThemePack !== theme || themeProof.selectedValue !== theme) throw new Error('production Settings UI theme selection was not verified for ' + theme)
    for (const viewport of VIEWPORTS) {
      await ops.setNativeViewport(viewport)
      const viewportProof = await ops.readViewport()
      if (!viewportProof || viewportProof.innerWidth !== viewport.width || viewportProof.innerHeight !== viewport.height || !Number.isFinite(viewportProof.devicePixelRatio) || viewportProof.devicePixelRatio <= 0) throw new Error('native window did not produce the exact requested CSS viewport/DPR')
      for (const state of STATES) {
        const cell = matrixById.get(makeCellId(theme, viewport, state))
        if (!cell) throw new Error('matrix cell lookup failed: ' + makeCellId(theme, viewport, state))
        if (state !== 'baseline') await ops.reloadRenderer()
        if (state === 'focus-visible') await ops.reachBrandButtonByKeyboard()
        if (state === 'hover') await ops.hoverBrandButtonWithoutFocusChange()
        if (state === 'click-to-hide') await ops.clickBrandButtonOnce()
        if (state === 'request-failure-fallback') await ops.failExactAppMarkRequest(cell)
        const measurement = await ops.measureCell(cell)
        assertBrandMeasurement(measurement, cell)
        const record = await ops.writeCapture(cell, measurement)
        if (!record || record.id !== cell.id || record.screenshot !== cell.id + '.png' || record.manifest !== cell.id + '.json') throw new Error('full-window PNG and same-stem JSON were not written for ' + cell.id)
        captured.push(cell.id)
        if (state === 'click-to-hide' || state === 'request-failure-fallback') await ops.restoreRenderer()
      }
    }
  }
  const expectedIds = buildVisualMatrix().map((item) => item.id)
  if (stableJson(captured) !== stableJson(expectedIds)) throw new Error('captured brand matrix contains omissions, duplicates or reordered states')
  return { status: 'visual-evidence-captured', captures: captured, matrixCells: captured.length, runtimeOnly: true }
}

async function runWithFailureBoundary(options) {
  let value
  let primaryError = null
  let failureScreenshotAttempted = false
  let screenshotResult = null
  try {
    value = await options.runActions()
  } catch (error) {
    primaryError = error instanceof Error ? error : new Error(String(error))
  }
  if (primaryError) {
    if (typeof options.stopTargetActions === 'function') {
      try { await options.stopTargetActions(primaryError) } catch (error) { primaryError.stopError = error.message || String(error) }
    }
    let mayCapture = false
    try {
      mayCapture = typeof options.canCaptureFailureScreenshot === 'function'
        ? await options.canCaptureFailureScreenshot(primaryError)
        : Boolean(options.canCaptureFailureScreenshot)
    } catch (_) {}
    if (mayCapture && !(primaryError && primaryError.noScreenshotRetry)) {
      failureScreenshotAttempted = true
      try { screenshotResult = await options.captureFailureScreenshot(primaryError) } catch (error) { primaryError.failureScreenshotError = error.message || String(error) }
    }
    if (typeof options.persistFailure === 'function') {
      try { await options.persistFailure(primaryError, { screenshotAttempted: failureScreenshotAttempted, screenshotResult }) } catch (error) { primaryError.failureEvidenceError = error.message || String(error) }
    }
  }
  let cleanupResult
  try {
    cleanupResult = await options.cleanup({ primaryError, failureScreenshotAttempted })
  } catch (error) {
    if (primaryError) primaryError.cleanupError = error.message || String(error)
    else primaryError = error instanceof Error ? error : new Error(String(error))
  }
  if (primaryError) {
    primaryError.failureScreenshotAttempted = failureScreenshotAttempted
    primaryError.cleanupResult = cleanupResult || null
    throw primaryError
  }
  return { value, cleanupResult, failureScreenshotAttempted }
}

function assertOwnedCleanupCandidates(recordedProcesses, liveProcesses, candidatePids) {
  const recorded = new Map((recordedProcesses || []).map((item) => [Number(item.pid), item]))
  const live = new Map((liveProcesses || []).map((item) => [Number(item.ProcessId ?? item.pid), item]))
  const candidates = Array.from(new Set(Array.from(candidatePids || [], Number)))
  for (const pid of candidates) {
    const expected = recorded.get(pid)
    const actual = live.get(pid)
    if (!expected || !actual) throw new Error('cleanup PID is not both recorded and currently live: ' + pid)
    const executable = String(actual.ExecutablePath ?? actual.executablePath ?? '').toLowerCase()
    const commandLine = String(actual.CommandLine ?? actual.commandLine ?? '')
    const parentPid = Number(actual.ParentProcessId ?? actual.parentPid)
    const created = String(actual.CreationDate ?? actual.creationDate ?? '')
    if (executable !== String(expected.executablePath || '').toLowerCase() || commandLine !== String(expected.commandLine || '') ||
        parentPid !== Number(expected.parentPid) || created !== String(expected.creationDate || '')) throw new Error('cleanup PID identity changed; termination is refused: ' + pid)
    if (expected.owned !== true) throw new Error('cleanup PID is not marked owned by the run: ' + pid)
  }
  return candidates
}

function collectProcessTree(snapshot, rootPids) {
  const rows = Array.isArray(snapshot) ? snapshot : []
  const byParent = new Map()
  for (const row of rows) {
    const parent = Number(row.ParentProcessId ?? row.parentPid)
    if (!byParent.has(parent)) byParent.set(parent, [])
    byParent.get(parent).push(row)
  }
  const selected = new Map()
  const queue = Array.from(rootPids || [], Number)
  while (queue.length) {
    const pid = queue.shift()
    if (selected.has(pid)) continue
    const process = rows.find((row) => Number(row.ProcessId ?? row.pid) === pid)
    if (!process) continue
    selected.set(pid, process)
    for (const child of byParent.get(pid) || []) queue.push(Number(child.ProcessId ?? child.pid))
  }
  return Array.from(selected.values())
}

function quotePowerShell(value) {
  return "'" + String(value).replace(/'/gu, "''") + "'"
}

function runPowerShell(script, options = {}) {
  const encoded = Buffer.from(String(script), 'utf16le').toString('base64')
  return execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8', windowsHide: true, timeout: options.timeoutMs || 15000, maxBuffer: 8 * 1024 * 1024,
  }).trim()
}

function queryProcessTable() {
  const script = "$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine,CreationDate | ConvertTo-Json -Depth 3 -Compress"
  const output = runPowerShell(script)
  if (!output) return []
  const value = JSON.parse(output)
  return Array.isArray(value) ? value : [value]
}

function queryPortListeners(port) {
  const script = "$ErrorActionPreference='Stop'; $rows=@(Get-NetTCPConnection -State Listen -LocalPort " + Number(port) + " -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,OwningProcess); ConvertTo-Json -InputObject $rows -Compress"
  const output = runPowerShell(script)
  if (!output) return []
  const value = JSON.parse(output)
  return Array.isArray(value) ? value : [value]
}

function getJsonEndpoint(port, endpoint) {
  return new Promise((resolve, reject) => {
    const request = http.get({ hostname: '127.0.0.1', port, path: endpoint, timeout: 3000 }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => {
        if (response.statusCode !== 200) return reject(new Error('endpoint returned HTTP ' + response.statusCode + ': ' + endpoint))
        try { resolve(JSON.parse(body)) } catch (error) { reject(new Error('invalid endpoint JSON: ' + error.message)) }
      })
    })
    request.once('timeout', () => request.destroy(new Error('endpoint timeout: ' + endpoint)))
    request.once('error', reject)
  })
}

class CdpClient {
  constructor(socket) {
    this.socket = socket
    this.nextId = 0
    this.pending = new Map()
    this.listeners = new Map()
    socket.on('message', (raw) => {
      let message
      try { message = JSON.parse(raw.toString()) } catch (_) { return }
      if (message && message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id)
        this.pending.delete(message.id)
        clearTimeout(pending.timer)
        if (message.error) pending.reject(new Error(message.error.message || 'CDP command failed'))
        else pending.resolve(message.result || {})
      } else if (message && typeof message.method === 'string') {
        for (const listener of this.listeners.get(message.method) || []) listener(message.params || {})
      }
    })
    socket.on('error', (error) => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer)
        pending.reject(error)
      }
      this.pending.clear()
    })
  }

  static async connect(loopbackUrl) {
    const WebSocket = require('ws')
    const socket = new WebSocket(loopbackUrl)
    await new Promise((resolve, reject) => {
      socket.once('open', resolve)
      socket.once('error', reject)
    })
    return new CdpClient(socket)
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) || new Set()
    listeners.add(listener)
    this.listeners.set(method, listeners)
    return () => this.off(method, listener)
  }

  off(method, listener) {
    const listeners = this.listeners.get(method)
    if (listeners) {
      listeners.delete(listener)
      if (!listeners.size) this.listeners.delete(method)
    }
  }

  send(method, params = {}, timeoutMs = 20000) {
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('CDP command timed out: ' + method))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.socket.send(JSON.stringify({ id, method, params }), (error) => {
        if (error && this.pending.has(id)) {
          clearTimeout(timer)
          this.pending.delete(id)
          reject(error)
        }
      })
    })
  }

  async evaluate(expression, timeoutMs = 20000) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: false }, timeoutMs)
    if (result.exceptionDetails) throw new Error('page evaluation failed: ' + JSON.stringify(result.exceptionDetails).slice(0, 500))
    return result.result ? result.result.value : undefined
  }

  close() {
    if (this.socket && this.socket.readyState < 2) this.socket.close()
  }
}

function evaluateFunction(fn, ...args) {
  return '(' + fn.toString() + ')(' + args.map((item) => JSON.stringify(item)).join(',') + ')'
}

function browserPageProof() {
  const module = document.querySelector('script[type="module"][src]')
  return {
    href: location.href,
    origin: location.origin,
    pathname: location.pathname,
    moduleEntry: module ? module.getAttribute('src') : '',
    electronApi: Boolean(window.electronAPI),
    distRenderer: location.protocol === 'file:' || location.pathname.includes('/dist/'),
    userAgent: navigator.userAgent,
  }
}

function browserThemeSelectorInfo() {
  const rows = Array.from(document.querySelectorAll('.setting-item')).filter((item) => {
    const title = item.querySelector('.setting-title')
    const select = item.querySelector('select.setting-select')
    return Boolean(title && select && title.textContent.trim() === '主题模式')
  })
  if (rows.length !== 1) throw new Error('production Settings page must expose exactly one theme select')
  const row = rows[0]
  const select = row.querySelector('select.setting-select')
  select.scrollIntoView({ block: 'center', inline: 'nearest' })
  const rect = select.getBoundingClientRect()
  return {
    value: select.value,
    values: Array.from(select.options).map((option) => option.value),
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    selectedIndexes: Object.fromEntries(['a', 'b', 'd'].map((theme) => [theme, Array.from(select.options).findIndex((option) => option.value === theme)])),
  }
}

function browserThemeProof(theme) {
  const root = document.documentElement
  const matches = Array.from(document.querySelectorAll('.setting-item')).filter((item) => {
    const title = item.querySelector('.setting-title')
    const select = item.querySelector('select.setting-select')
    return Boolean(title && select && title.textContent.trim() === '主题模式')
  })
  return {
    dataTheme: root.getAttribute('data-theme'),
    dataThemePack: root.getAttribute('data-theme-pack'),
    selectedValue: matches.length === 1 ? matches[0].querySelector('select.setting-select').value : null,
    expected: theme,
  }
}

function browserSettingsButtonInfo() {
  const buttons = Array.from(document.querySelectorAll('#app-primary-navigation button')).filter((button) => button.getAttribute('aria-label') === '设置')
  if (buttons.length !== 1) throw new Error('production navigation must expose exactly one Settings button')
  const button = buttons[0]
  const rect = button.getBoundingClientRect()
  return { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, visible: Boolean(rect.width && rect.height) }
}

function browserBrandTargetInfo() {
  const host = document.querySelector('#app-primary-navigation .grm-desktop-brand')
  const button = document.querySelector('#app-primary-navigation .grm-desktop-brand__mark-button')
  const image = document.querySelector('#app-primary-navigation img.grm-desktop-brand__logo')
  const title = document.querySelector('#app-primary-navigation .grm-desktop-brand__title')
  if (!host || !button || !image || !title) throw new Error('production brand host/button/image/title is incomplete')
  const rect = button.getBoundingClientRect()
  const label = button.getAttribute('aria-label')
  return {
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
    buttonRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    ariaLabel: label,
    title: title.textContent.trim(),
    srcAttribute: image.getAttribute('src'),
    currentSrc: image.currentSrc,
  }
}

function browserFindBrandFocus() {
  const button = document.querySelector('#app-primary-navigation .grm-desktop-brand__mark-button')
  return {
    activeElementIsButton: Boolean(button && document.activeElement === button),
    focusVisible: Boolean(button && document.activeElement === button && button.matches(':focus-visible')),
    outlineStyle: button ? getComputedStyle(button).outlineStyle : '',
    outlineWidth: button ? getComputedStyle(button).outlineWidth : '',
  }
}

function browserHoverProof(before) {
  const button = document.querySelector('#app-primary-navigation .grm-desktop-brand__mark-button')
  const active = document.activeElement
  const after = active ? { tagName: active.tagName, id: active.id, ariaLabel: active.getAttribute('aria-label') } : null
  const same = JSON.stringify(before) === JSON.stringify(after)
  return { pointerHoveredButton: Boolean(button && button.matches(':hover')), activeElementPreserved: same, activeBefore: before, activeAfter: after }
}

function browserActiveElement() {
  const element = document.activeElement
  return element ? { tagName: element.tagName, id: element.id, ariaLabel: element.getAttribute('aria-label') } : null
}

function browserClickProof(expectedTitle, expectedLabel) {
  const button = document.querySelector('#app-primary-navigation .grm-desktop-brand__mark-button')
  const image = document.querySelector('#app-primary-navigation img.grm-desktop-brand__logo')
  const title = document.querySelector('#app-primary-navigation .grm-desktop-brand__title')
  return {
    srcAttribute: image ? image.getAttribute('src') : null,
    titlePreserved: Boolean(title && title.textContent.trim() === expectedTitle && button && button.getAttribute('aria-label') === expectedLabel),
    title: title ? title.textContent.trim() : null,
    ariaLabel: button ? button.getAttribute('aria-label') : null,
  }
}

function browserMeasureBrandMark(args) {
  const root = document.documentElement
  const host = document.querySelector(args.selectors.host)
  const button = document.querySelector(args.selectors.button)
  const image = document.querySelector(args.selectors.image)
  const title = document.querySelector(args.selectors.title)
  if (!host || !button || !image || !title) throw new Error('brand DOM probes disappeared before capture')
  const box = (element) => {
    const rect = element.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left }
  }
  const imageStyle = getComputedStyle(image)
  const buttonStyle = getComputedStyle(button)
  const ancestors = []
  let cursor = image
  while (cursor && cursor !== host.parentElement) {
    const style = getComputedStyle(cursor)
    ancestors.push({
      selector: cursor === image ? 'img' : (cursor === button ? 'button' : cursor.className || cursor.tagName),
      overflowX: style.overflowX, overflowY: style.overflowY, clipPath: style.clipPath,
      mask: style.mask, webkitMask: style.webkitMask, borderRadius: style.borderRadius,
      filter: style.filter, boxShadow: style.boxShadow, transform: style.transform,
    })
    cursor = cursor.parentElement
  }
  const naturalWidth = image.naturalWidth
  const naturalHeight = image.naturalHeight
  if (!image.complete || !naturalWidth || !naturalHeight) throw new Error('brand image has not decoded')
  const canvas = document.createElement('canvas')
  canvas.width = naturalWidth
  canvas.height = naturalHeight
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('canvas alpha analysis is unavailable')
  context.drawImage(image, 0, 0, naturalWidth, naturalHeight)
  const data = context.getImageData(0, 0, naturalWidth, naturalHeight).data
  let left = naturalWidth
  let top = naturalHeight
  let right = -1
  let bottom = -1
  let transparent = 0
  let nonTransparent = 0
  let alphaTotal = 0
  let alphaX = 0
  let alphaY = 0
  for (let y = 0; y < naturalHeight; y += 1) {
    for (let x = 0; x < naturalWidth; x += 1) {
      const alpha = data[(y * naturalWidth + x) * 4 + 3]
      if (alpha === 0) transparent += 1
      else {
        nonTransparent += 1
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
        alphaTotal += alpha
        alphaX += (x + 0.5) * alpha
        alphaY += (y + 0.5) * alpha
      }
    }
  }
  if (!nonTransparent || !alphaTotal) throw new Error('loaded brand image contains no visible alpha pixels')
  const imageRect = box(image)
  const buttonRect = box(button)
  const hostRect = box(host)
  const center = (rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })
  const imageCenter = center(imageRect)
  const buttonCenter = center(buttonRect)
  const hostCenter = center(hostRect)
  const alphaCenter = { x: alphaX / alphaTotal, y: alphaY / alphaTotal }
  return {
    schemaVersion: 1,
    runner: args.runner,
    cell: args.cell,
    origin: location.origin,
    theme: { dataTheme: root.getAttribute('data-theme'), dataThemePack: root.getAttribute('data-theme-pack') },
    image: {
      srcAttribute: image.getAttribute('src'), currentSrc: image.currentSrc, complete: image.complete,
      naturalWidth, naturalHeight, rect: imageRect,
      style: {
        objectFit: imageStyle.objectFit, objectPosition: imageStyle.objectPosition, borderRadius: imageStyle.borderRadius,
        clipPath: imageStyle.clipPath, mask: imageStyle.mask, webkitMask: imageStyle.webkitMask,
        filter: imageStyle.filter, boxShadow: imageStyle.boxShadow, overflowX: imageStyle.overflowX, overflowY: imageStyle.overflowY,
      },
    },
    button: {
      rect: buttonRect, ariaLabel: button.getAttribute('aria-label'),
      style: {
        outlineStyle: buttonStyle.outlineStyle, outlineWidth: buttonStyle.outlineWidth, outlineColor: buttonStyle.outlineColor,
        outlineOffset: buttonStyle.outlineOffset, transform: buttonStyle.transform, filter: buttonStyle.filter,
        boxShadow: buttonStyle.boxShadow, overflowX: buttonStyle.overflowX, overflowY: buttonStyle.overflowY,
      },
    },
    host: { rect: hostRect },
    title: { text: title.textContent.trim() },
    viewport: { innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio },
    nativeWindowBounds: args.nativeWindowBounds,
    osDisplayScale: args.osDisplayScale,
    centers: {
      imageButtonDelta: { x: imageCenter.x - buttonCenter.x, y: imageCenter.y - buttonCenter.y },
      buttonHostDelta: { x: buttonCenter.x - hostCenter.x, y: buttonCenter.y - hostCenter.y },
    },
    ancestorStyles: ancestors,
    alpha: {
      width: naturalWidth, height: naturalHeight,
      bounds: { left, top, right, bottom, width: right - left + 1, height: bottom - top + 1 },
      transparentMargins: { left, top, right: naturalWidth - 1 - right, bottom: naturalHeight - 1 - bottom },
      transparentPixels: transparent, nonTransparentPixels: nonTransparent,
      transparentPixelRatio: transparent / (naturalWidth * naturalHeight),
      centroid: alphaCenter,
      opticalCenterDelta: { x: alphaCenter.x - naturalWidth / 2, y: alphaCenter.y - naturalHeight / 2 },
    },
    interactions: args.interactions,
  }
}

function appMarkUrl(theme) {
  return APP_ORIGIN + APP_MARK_PATHS[theme]
}

function psNativeType() {
  return String.raw`
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Drawing;
using System.Drawing.Imaging;
public static class GrmBrandWindowNative {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public sealed class Info { public long Handle; public int ProcessId; public string Title; public bool Visible; public bool Foreground; public int Left; public int Top; public int Right; public int Bottom; public int Width; public int Height; public int Dpi; }
  public sealed class Capture { public long Handle; public int ProcessId; public int Left; public int Top; public int Right; public int Bottom; public int Width; public int Height; public int Dpi; public string File; }
  public delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr parameter);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr parameter);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);
  [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
  [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr hwnd);
  [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out RECT rect, int size);
  [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
  private static RECT GetFrameRect(IntPtr hwnd) { RECT r; if (DwmGetWindowAttribute(hwnd, 9, out r, Marshal.SizeOf(typeof(RECT))) == 0) return r; if (GetWindowRect(hwnd, out r)) return r; throw new InvalidOperationException("cannot read native window bounds"); }
  private static Info BuildInfo(IntPtr hwnd) {
    uint pid; GetWindowThreadProcessId(hwnd, out pid); RECT r = GetFrameRect(hwnd); StringBuilder title = new StringBuilder(1024); GetWindowText(hwnd, title, title.Capacity);
    return new Info { Handle = hwnd.ToInt64(), ProcessId = (int)pid, Title = title.ToString(), Visible = IsWindowVisible(hwnd), Foreground = GetForegroundWindow() == hwnd, Left = r.Left, Top = r.Top, Right = r.Right, Bottom = r.Bottom, Width = r.Right-r.Left, Height = r.Bottom-r.Top, Dpi = (int)GetDpiForWindow(hwnd) };
  }
  public static Info[] FindForPid(int expectedPid) {
    List<Info> found = new List<Info>();
    EnumWindows(delegate(IntPtr hwnd, IntPtr parameter) { uint pid; GetWindowThreadProcessId(hwnd, out pid); if ((int)pid == expectedPid && IsWindowVisible(hwnd)) found.Add(BuildInfo(hwnd)); return true; }, IntPtr.Zero);
    return found.ToArray();
  }
  public static Info Inspect(long handle, int expectedPid) {
    IntPtr hwnd = new IntPtr(handle); uint pid; GetWindowThreadProcessId(hwnd, out pid);
    if (!IsWindow(hwnd) || (int)pid != expectedPid || !IsWindowVisible(hwnd)) throw new InvalidOperationException("native window handle is not visible and owned by the expected process");
    return BuildInfo(hwnd);
  }
  public static Info Activate(long handle, int expectedPid) {
    IntPtr hwnd = new IntPtr(handle); Info current = Inspect(handle, expectedPid);
    if (!current.Foreground) { ShowWindow(hwnd, 9); SetForegroundWindow(hwnd); System.Threading.Thread.Sleep(150); }
    Info after = Inspect(handle, expectedPid); if (!after.Foreground) throw new InvalidOperationException("owned application window could not be made foreground"); return after;
  }
  public static Capture CapturePng(long handle, int expectedPid, string file) {
    Info info = Inspect(handle, expectedPid); if (!info.Foreground) throw new InvalidOperationException("owned application window is not foreground for screenshot");
    RECT r = GetFrameRect(new IntPtr(handle)); int width = r.Right-r.Left; int height = r.Bottom-r.Top;
    if (width <= 0 || height <= 0) throw new InvalidOperationException("native screenshot bounds are invalid");
    using (Bitmap bitmap = new Bitmap(width, height)) using (Graphics graphics = Graphics.FromImage(bitmap)) {
      graphics.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(width, height), CopyPixelOperation.SourceCopy);
      bitmap.Save(file, ImageFormat.Png);
    }
    return new Capture { Handle = handle, ProcessId = expectedPid, Left = r.Left, Top = r.Top, Right = r.Right, Bottom = r.Bottom, Width = width, Height = height, Dpi = info.Dpi, File = file };
  }
  public static bool Close(long handle, int expectedPid) {
    IntPtr hwnd = new IntPtr(handle); uint pid; GetWindowThreadProcessId(hwnd, out pid);
    if (!IsWindow(hwnd) || (int)pid != expectedPid) throw new InvalidOperationException("refusing to close a window whose process identity differs");
    return PostMessage(hwnd, 0x0010, IntPtr.Zero, IntPtr.Zero);
  }
}`
}

function nativePowerShellCall(methodExpression, timeoutMs = 20000) {
  const script = "$ErrorActionPreference='Stop'; $source=@'\n" + psNativeType() + "\n'@; Add-Type -TypeDefinition $source -ReferencedAssemblies System.Drawing; " + methodExpression + " | ConvertTo-Json -Depth 5 -Compress"
  const output = runPowerShell(script, { timeoutMs })
  return output ? JSON.parse(output) : null
}

function listOwnedWindows(pid) {
  const rows = nativePowerShellCall('[GrmBrandWindowNative]::FindForPid(' + Number(pid) + ')')
  return Array.isArray(rows) ? rows : (rows ? [rows] : [])
}

function inspectOwnedWindow(handle, pid) {
  return nativePowerShellCall('[GrmBrandWindowNative]::Inspect(' + Number(handle) + ', ' + Number(pid) + ')')
}

function activateOwnedWindow(handle, pid) {
  return nativePowerShellCall('[GrmBrandWindowNative]::Activate(' + Number(handle) + ', ' + Number(pid) + ')')
}

function captureOwnedWindowPng(handle, pid, targetPath) {
  return nativePowerShellCall('[GrmBrandWindowNative]::CapturePng(' + Number(handle) + ', ' + Number(pid) + ', ' + quotePowerShell(targetPath) + ')', 30000)
}

function closeOwnedWindowNormally(handle, pid) {
  return nativePowerShellCall('[GrmBrandWindowNative]::Close(' + Number(handle) + ', ' + Number(pid) + ')')
}

function pngDimensions(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24 || buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('native screenshot is not a complete PNG')
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

function flushFile(filePath) {
  const checked = assertNoReparsePath(filePath)
  if (!checked.stat.isFile()) throw new Error('durable evidence path is not a regular file: ' + filePath)
  const fd = fs.openSync(filePath, 'r+')
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

function writeDurableNewFile(filePath, contents) {
  const parent = assertNoReparsePath(path.dirname(filePath))
  if (!parent.stat.isDirectory()) throw new Error('durable file parent is not a plain directory: ' + path.dirname(filePath))
  const destination = readPathChain(filePath, { allowMissingFinal: true })
  if (destination.exists) throw new Error('durable file destination already exists: ' + filePath)
  const fd = fs.openSync(filePath, 'wx')
  try {
    fs.writeFileSync(fd, contents)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  return filePath
}

function writeDurableJson(filePath, value) {
  return writeDurableNewFile(filePath, JSON.stringify(value, null, 2) + '\n')
}

function atomicUpdateOwner(ownerPath, owner) {
  const ownerPathProof = assertNoReparsePath(ownerPath)
  if (!ownerPathProof.stat.isFile()) throw new Error('run owner manifest is not a plain file')
  const current = JSON.parse(fs.readFileSync(ownerPath, 'utf8'))
  if (current.runner !== RUNNER_ID || current.runNonce !== owner.runNonce || current.sessionRoot !== owner.sessionRoot) throw new Error('run owner manifest identity changed')
  const tempPath = ownerPath + '.' + owner.runNonce + '.tmp'
  writeDurableNewFile(tempPath, JSON.stringify(owner, null, 2) + '\n')
  assertNoReparsePath(ownerPath)
  fs.renameSync(tempPath, ownerPath)
  flushFile(ownerPath)
}

function appendDurableLog(state, channel, chunk) {
  const text = String(chunk)
  state.logTail = (state.logTail + text).slice(-12000)
  if (state.layout) {
    const parent = assertNoReparsePath(state.layout.evidence)
    if (!parent.stat.isDirectory()) throw new Error('launch log parent is not a plain evidence directory')
    const existing = readPathChain(state.layout.launchLog, { allowMissingFinal: true })
    if (existing.exists && !existing.stat.isFile()) throw new Error('launch log path is not a regular file')
    const fd = fs.openSync(state.layout.launchLog, 'a')
    try { fs.writeSync(fd, new Date().toISOString() + ' [' + channel + '] ' + text); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  }
}

function waitFor(predicate, options = {}) {
  const timeoutMs = options.timeoutMs || 15000
  const intervalMs = options.intervalMs || 250
  const startedAt = Date.now()
  return new Promise((resolve, reject) => {
    const poll = async () => {
      try {
        const value = await predicate()
        if (value) return resolve(value)
        if (Date.now() - startedAt >= timeoutMs) return reject(new Error(options.message || 'timed out waiting for a runtime predicate'))
        setTimeout(poll, intervalMs)
      } catch (error) { reject(error) }
    }
    poll()
  })
}

function startChild(state, role, contract) {
  const child = spawn(contract.executable, contract.args, {
    cwd: contract.cwd,
    env: state.launchContract.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: role !== 'electron',
  })
  const entry = { role, pid: child.pid || null, exitCode: null, signalCode: null }
  state.children[role] = { child, entry }
  if (child.stdout) child.stdout.on('data', (chunk) => appendDurableLog(state, role + ':stdout', chunk))
  if (child.stderr) child.stderr.on('data', (chunk) => appendDurableLog(state, role + ':stderr', chunk))
  child.once('error', (error) => { state.childErrors.push(role + ': ' + error.message) })
  child.once('exit', (code, signal) => { entry.exitCode = code; entry.signalCode = signal })
  if (!Number.isInteger(child.pid) || child.pid <= 0) throw new Error(role + ' process did not return an owned PID')
  return state.children[role]
}

function processIdentity(row) {
  return {
    pid: Number(row.ProcessId),
    parentPid: Number(row.ParentProcessId),
    executablePath: String(row.ExecutablePath || ''),
    commandLine: String(row.CommandLine || ''),
    creationDate: String(row.CreationDate || ''),
    owned: true,
  }
}

function proveOwnedProcessTree(snapshot, roots, state) {
  const processes = Array.isArray(snapshot) ? snapshot : []
  const selected = collectProcessTree(processes, roots)
  const byPid = new Map(selected.map((row) => [Number(row.ProcessId), row]))
  const vite = state.children.vite.entry
  const electron = state.children.electron.entry
  const viteRow = byPid.get(vite.pid)
  const electronRow = byPid.get(electron.pid)
  if (!viteRow || !electronRow) throw new Error('launched Vite/Electron roots are not both present in the live process tree')
  const viteExecutable = String(viteRow.ExecutablePath || '').toLowerCase()
  const electronExecutable = String(electronRow.ExecutablePath || '').toLowerCase()
  const expectedNode = process.execPath.toLowerCase()
  const expectedElectron = path.join(OWNED_ELECTRON_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe').toLowerCase()
  const viteScript = path.join(SOURCE_ROOT, 'node_modules', 'vite', 'bin', 'vite.js').toLowerCase()
  if (viteExecutable !== expectedNode || !String(viteRow.CommandLine || '').toLowerCase().includes(viteScript) || !String(viteRow.CommandLine || '').includes('127.0.0.1') || !String(viteRow.CommandLine || '').includes(String(VITE_PORT)) || !String(viteRow.CommandLine || '').includes('--strictPort')) throw new Error('Vite listener process identity does not match the strict current-source loopback launch')
  if (electronExecutable !== expectedElectron || !String(electronRow.CommandLine || '').toLowerCase().includes(path.resolve(OWNED_ELECTRON_ROOT).toLowerCase()) || !String(electronRow.CommandLine || '').toLowerCase().includes(state.layout.profile.toLowerCase()) || !String(electronRow.CommandLine || '').includes(String(CDP_PORT))) throw new Error('Electron browser process identity does not match the owned app/profile/CDP launch')
  const distRoot = path.join(OWNED_ELECTRON_ROOT, 'node_modules', 'electron', 'dist').toLowerCase()
  for (const row of selected) {
    const pid = Number(row.ProcessId)
    if (pid === vite.pid || pid === electron.pid) continue
    const executable = String(row.ExecutablePath || '').toLowerCase()
    if (!executable.startsWith(distRoot + path.sep.toLowerCase())) throw new Error('unexpected child process under the owned launch tree: ' + pid)
  }
  state.processSnapshot = processes
  state.ownedProcesses = selected.map(processIdentity)
  state.owner.ownedProcesses = state.ownedProcesses
  atomicUpdateOwner(state.layout.ownerManifest, state.owner)
  return selected
}

function assertListenerMatchesProcess(port, expectedPid) {
  const rows = queryPortListeners(port)
  assertNoUnexpectedListeners(rows, [expectedPid])
  if (rows.length !== 1 || Number(rows[0].LocalPort) !== port || Number(rows[0].OwningProcess) !== expectedPid) throw new Error('the exact task port does not have exactly one listener owned by the launched process: ' + port)
  return rows[0]
}

async function waitForJsonEndpoint(port, endpoint, options = {}) {
  return waitFor(async () => {
    try { return await getJsonEndpoint(port, endpoint) } catch (_) { return false }
  }, { timeoutMs: options.timeoutMs || 30000, intervalMs: 250, message: 'loopback endpoint did not become ready: ' + endpoint })
}

async function connectToTargets(state) {
  const version = await waitForJsonEndpoint(CDP_PORT, '/json/version')
  const browserUrl = version && version.webSocketDebuggerUrl
  if (typeof browserUrl !== 'string') throw new Error('owned Electron CDP browser endpoint is missing')
  const parsedBrowserUrl = new URL(browserUrl)
  if (parsedBrowserUrl.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsedBrowserUrl.hostname.toLowerCase()) || Number(parsedBrowserUrl.port) !== CDP_PORT) throw new Error('browser CDP endpoint is outside the exact loopback port')
  const browserWs = 'ws://127.0.0.1:' + CDP_PORT + parsedBrowserUrl.pathname
  state.browserCdp = await CdpClient.connect(browserWs)
  const targets = await waitFor(async () => {
    const list = await getJsonEndpoint(CDP_PORT, '/json')
    try { return selectUniquePageTarget(list) } catch (error) {
      if (/exactly one page window/u.test(error.message)) return false
      throw error
    }
  }, { timeoutMs: 30000, intervalMs: 250, message: 'one exact current-source application page target did not appear' })
  state.pageTarget = targets
  state.cdp = await CdpClient.connect(targets.loopbackWebSocketUrl)
  await state.cdp.send('Runtime.enable')
  await state.cdp.send('Page.enable')
  await state.cdp.send('Network.enable')
  const proof = await waitFor(async () => {
    const value = await state.cdp.evaluate(evaluateFunction(browserPageProof))
    try { assertPageProof(value); return value } catch (_) { return false }
  }, { timeoutMs: 30000, intervalMs: 250, message: 'current-source Electron page proof did not pass' })
  assertPageProof(proof)
  state.pageVerified = true
  state.owner.pageProof = proof
  const currentTargets = await getJsonEndpoint(CDP_PORT, '/json')
  const devToolsTarget = findPairedDevToolsTarget(currentTargets, state.pageTarget)
  const latestProcessSnapshot = queryProcessTable()
  proveOwnedProcessTree(latestProcessSnapshot, [state.children.vite.entry.pid, state.children.electron.entry.pid], state)
  const windowInfo = await state.browserCdp.send('Browser.getWindowForTarget', { targetId: state.pageTarget.id })
  if (!windowInfo || !Number.isInteger(windowInfo.windowId) || !windowInfo.bounds) throw new Error('CDP did not return an owned native BrowserWindow identity')
  state.windowId = windowInfo.windowId
  state.cdpBounds = windowInfo.bounds
  const electronRows = state.processSnapshot.filter((row) => Number(row.ProcessId) === state.children.electron.entry.pid)
  if (electronRows.length !== 1) throw new Error('owned Electron browser PID is not unique in the process snapshot')
  const ownedWindowRows = []
  const electronDist = path.join(OWNED_ELECTRON_ROOT, 'node_modules', 'electron', 'dist').toLowerCase() + path.sep
  const electronPids = state.processSnapshot.filter((row) => Number(row.ProcessId) === state.children.electron.entry.pid || String(row.ExecutablePath || '').toLowerCase().startsWith(electronDist)).map((row) => Number(row.ProcessId))
  state.electronWindowPids = Array.from(new Set(electronPids))
  for (const pid of state.electronWindowPids) ownedWindowRows.push(...listOwnedWindows(pid))
  const windows = Array.from(new Map(ownedWindowRows.map((item) => [Number(item.Handle), item])).values())
  let devToolsWindowInfo = null
  if (windows.filter((item) => item.Visible).length > 1) {
    devToolsWindowInfo = await state.browserCdp.send('Browser.getWindowForTarget', { targetId: devToolsTarget.id })
    if (!devToolsWindowInfo || !devToolsWindowInfo.bounds) throw new Error('separate DevTools native window has no exact CDP window mapping')
  }
  const mapped = mapOwnedNativeWindows(windows, windowInfo.bounds, devToolsWindowInfo && devToolsWindowInfo.bounds)
  state.nativeWindow = mapped.appWindow
  state.devToolsNativeWindow = mapped.devToolsWindow
  if (Number(state.nativeWindow.ProcessId) !== state.children.electron.entry.pid) throw new Error('mapped native app window is not owned by the exact launched Electron browser PID')
  state.owner.targetWindow = { handle: state.nativeWindow.Handle, processId: state.nativeWindow.ProcessId, title: state.nativeWindow.Title, bounds: state.nativeWindow }
  state.owner.devToolsWindow = state.devToolsNativeWindow
    ? { handle: state.devToolsNativeWindow.Handle, processId: state.devToolsNativeWindow.ProcessId, title: state.devToolsNativeWindow.Title, bounds: state.devToolsNativeWindow }
    : null
  atomicUpdateOwner(state.layout.ownerManifest, state.owner)
  const closed = await state.browserCdp.send('Target.closeTarget', { targetId: devToolsTarget.id })
  if (!closed || closed.success !== true) throw new Error('exact owned DevTools target did not close successfully')
  await waitFor(async () => {
    const now = await getJsonEndpoint(CDP_PORT, '/json')
    const appPages = now.filter((item) => item && item.type === 'page')
    const stillThere = now.some((item) => item && item.id === devToolsTarget.id)
    if (appPages.length !== 1 || appPages[0].id !== state.pageTarget.id || stillThere) throw new Error('closing owned DevTools changed the app target or left its target open')
    const native = inspectOwnedWindow(state.nativeWindow.Handle, state.children.electron.entry.pid)
    if (!native.Visible) throw new Error('owned application window disappeared while closing DevTools')
    const visibleRows = []
    for (const pid of state.electronWindowPids) visibleRows.push(...listOwnedWindows(pid))
    const visibleHandles = Array.from(new Map(visibleRows.filter((item) => item.Visible).map((item) => [Number(item.Handle), item])).keys())
    if (visibleHandles.length !== 1 || visibleHandles[0] !== Number(state.nativeWindow.Handle)) throw new Error('owned DevTools close left an unmapped visible window or hid the app')
    return true
  }, { timeoutMs: 8000, intervalMs: 200, message: 'owned DevTools close could not be verified' })
  state.nativeWindow = activateOwnedWindow(state.nativeWindow.Handle, state.children.electron.entry.pid)
  state.devToolsClosed = true
  state.owner.devToolsTarget = { id: devToolsTarget.id, url: devToolsTarget.url, closed: true, mappedWindow: state.devToolsNativeWindow }
  atomicUpdateOwner(state.layout.ownerManifest, state.owner)
  return proof
}

function nativeBoundsMatchCdp(native, cdpBounds) {
  if (!native || !cdpBounds || !Number.isFinite(cdpBounds.left) || !Number.isFinite(cdpBounds.top) || !Number.isFinite(cdpBounds.width) || !Number.isFinite(cdpBounds.height)) return false
  const scale = Number(native.Dpi || 96) / 96
  return Math.abs(native.Left / scale - cdpBounds.left) <= 8 && Math.abs(native.Top / scale - cdpBounds.top) <= 8 && Math.abs(native.Width / scale - cdpBounds.width) <= 8 && Math.abs(native.Height / scale - cdpBounds.height) <= 8
}

function mapOwnedNativeWindows(windows, appBounds, devToolsBounds = null) {
  const unique = Array.from(new Map((windows || []).filter((item) => item && item.Visible).map((item) => [Number(item.Handle), item])).values())
  const appMatches = unique.filter((item) => nativeBoundsMatchCdp(item, appBounds))
  if (appMatches.length !== 1) throw new Error('native app window cannot be mapped uniquely to the exact owned CDP page bounds')
  const appWindow = appMatches[0]
  const remaining = unique.filter((item) => Number(item.Handle) !== Number(appWindow.Handle))
  if (!remaining.length) return { appWindow, devToolsWindow: null }
  if (remaining.length !== 1 || !devToolsBounds || !nativeBoundsMatchCdp(remaining[0], devToolsBounds)) throw new Error('an unrelated visible native window exists in the owned Electron process tree')
  return { appWindow, devToolsWindow: remaining[0] }
}

async function setExactNativeViewport(state, viewport) {
  if (!state.windowId || !state.browserCdp) throw new Error('exact BrowserWindow mapping is required before resizing')
  let bounds = await state.browserCdp.send('Browser.getWindowBounds', { windowId: state.windowId })
  if (!bounds || !bounds.bounds) throw new Error('owned BrowserWindow bounds are unavailable')
  let next = bounds.bounds
  for (let attempt = 0; attempt < 7; attempt += 1) {
    const measured = await state.cdp.evaluate('({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})')
    if (measured.width === viewport.width && measured.height === viewport.height) break
    const widthDelta = viewport.width - measured.width
    const heightDelta = viewport.height - measured.height
    const updatedBounds = Object.assign({}, next, { width: Math.max(800, next.width + widthDelta), height: Math.max(600, next.height + heightDelta), windowState: 'normal' })
    await state.browserCdp.send('Browser.setWindowBounds', { windowId: state.windowId, bounds: updatedBounds })
    await waitFor(async () => {
      const after = await state.cdp.evaluate('({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})')
      return after.width !== measured.width || after.height !== measured.height ? after : false
    }, { timeoutMs: 5000, intervalMs: 100, message: 'owned BrowserWindow did not respond to native resize' })
    bounds = await state.browserCdp.send('Browser.getWindowBounds', { windowId: state.windowId })
    next = bounds.bounds
  }
  const actual = await state.cdp.evaluate('({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})')
  if (actual.width !== viewport.width || actual.height !== viewport.height || !Number.isFinite(actual.dpr) || actual.dpr <= 0) throw new Error('requested CSS viewport could not be proven from native window resizing')
  const native = activateOwnedWindow(state.nativeWindow.Handle, state.children.electron.entry.pid)
  if (!native.Visible) throw new Error('owned BrowserWindow is not visible after native resize')
  state.nativeWindow = native
  state.cdpBounds = (await state.browserCdp.send('Browser.getWindowBounds', { windowId: state.windowId })).bounds
  if (!nativeBoundsMatchCdp(native, state.cdpBounds)) throw new Error('native HWND no longer matches the owned CDP BrowserWindow bounds')
  state.owner.targetWindow = { handle: native.Handle, processId: native.ProcessId, title: native.Title, bounds: native }
  atomicUpdateOwner(state.layout.ownerManifest, state.owner)
  return Object.assign({}, actual, { nativeWindowBounds: native, osDisplayScale: Number(native.Dpi || 96) / 96 })
}

async function waitForPageReady(state) {
  return waitFor(async () => {
    const result = await state.cdp.evaluate('({ready:document.readyState==="complete",origin:location.origin,href:location.href})')
    return result && result.ready && result.origin === APP_ORIGIN && new URL(result.href).pathname === '/' ? result : false
  }, { timeoutMs: 15000, intervalMs: 200, message: 'renderer did not return to the exact app root after reload' })
}

async function reloadRenderer(state) {
  if (!state.pageVerified || !state.devToolsClosed) throw new Error('owned page/window proof is required before renderer reload')
  await state.cdp.send('Page.reload', { ignoreCache: true })
  await waitForPageReady(state)
  const proof = await state.cdp.evaluate(evaluateFunction(browserPageProof))
  assertPageProof(proof)
  return proof
}

async function openSettingsThroughNavigation(state) {
  const info = await state.cdp.evaluate(evaluateFunction(browserSettingsButtonInfo))
  if (!info || !info.visible || info.rect.width < 1 || info.rect.height < 1) throw new Error('production Settings navigation button is not visible')
  const x = info.rect.x + info.rect.width / 2
  const y = info.rect.y + info.rect.height / 2
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  await waitFor(async () => {
    const result = await state.cdp.evaluate('(function(){return Array.from(document.querySelectorAll(".setting-item")).filter(function(item){var title=item.querySelector(".setting-title");var select=item.querySelector("select.setting-select");return title&&select&&title.textContent.trim()==="主题模式"}).length===1})()')
    return result === true ? true : false
  }, { timeoutMs: 12000, intervalMs: 200, message: 'Settings UI did not expose its production theme selector after navigation' })
}

async function dispatchKey(state, key, modifiers = 0) {
  const keys = {
    Tab: { code: 9, keyCode: 9 }, Home: { code: 36, keyCode: 36 }, ArrowDown: { code: 40, keyCode: 40 }, Enter: { code: 13, keyCode: 13 },
  }
  const metadata = keys[key]
  if (!metadata) throw new Error('unsupported controlled UI key: ' + key)
  const params = { key, code: key, windowsVirtualKeyCode: metadata.keyCode, nativeVirtualKeyCode: metadata.keyCode, modifiers }
  await state.cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, params))
  await state.cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, params))
}

async function selectThemeThroughSettings(state, theme) {
  if (!THEMES.includes(theme)) throw new Error('theme is outside the A/B/D allowlist')
  const info = await state.cdp.evaluate(evaluateFunction(browserThemeSelectorInfo))
  const index = info && info.selectedIndexes ? info.selectedIndexes[theme] : -1
  if (!Number.isInteger(index) || index < 0 || !info.values.includes(theme)) throw new Error('Settings UI selector lacks theme option ' + theme)
  const x = info.rect.x + info.rect.width / 2
  const y = info.rect.y + info.rect.height / 2
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  await dispatchKey(state, 'Home')
  for (let step = 0; step < index; step += 1) await dispatchKey(state, 'ArrowDown')
  await dispatchKey(state, 'Enter')
  await waitFor(async () => {
    const proof = await state.cdp.evaluate(evaluateFunction(browserThemeProof, theme))
    return proof && proof.dataTheme === theme && proof.dataThemePack === theme && proof.selectedValue === theme ? proof : false
  }, { timeoutMs: 10000, intervalMs: 200, message: 'production Settings theme selection did not apply both theme root attributes' })
  return true
}

async function verifyTheme(state, theme) {
  const proof = await state.cdp.evaluate(evaluateFunction(browserThemeProof, theme))
  if (!proof || proof.dataTheme !== theme || proof.dataThemePack !== theme || proof.selectedValue !== theme) throw new Error('production Settings theme proof mismatch for ' + theme)
  return proof
}

async function reachBrandButtonByKeyboard(state) {
  const initial = await state.cdp.evaluate('document.activeElement && document.activeElement.blur(); true')
  if (initial !== true) throw new Error('could not establish a neutral keyboard traversal start')
  for (let index = 0; index < 80; index += 1) {
    await dispatchKey(state, 'Tab')
    const focus = await state.cdp.evaluate(evaluateFunction(browserFindBrandFocus))
    if (focus.activeElementIsButton) {
      if (!focus.focusVisible || focus.outlineStyle === 'none') throw new Error('brand button received keyboard focus without a visible focus ring')
      state.interactions.focus = { verified: true, activeElementIsButton: true, focusVisible: true }
      return state.interactions.focus
    }
  }
  throw new Error('Tab traversal did not reach the actual brand button within 80 key presses')
}

async function hoverBrandButtonWithoutFocusChange(state) {
  const before = await state.cdp.evaluate(evaluateFunction(browserActiveElement))
  const info = await state.cdp.evaluate(evaluateFunction(browserBrandTargetInfo))
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y, button: 'none' })
  const proof = await state.cdp.evaluate(evaluateFunction(browserHoverProof, before))
  if (!proof.pointerHoveredButton || !proof.activeElementPreserved) throw new Error('pointer hover did not activate the brand button while preserving focus')
  state.interactions.hover = { verified: true, pointerHoveredButton: true, activeElementPreserved: true, activeBefore: proof.activeBefore, activeAfter: proof.activeAfter }
  return state.interactions.hover
}

async function clickBrandButtonOnce(state) {
  const info = await state.cdp.evaluate(evaluateFunction(browserBrandTargetInfo))
  const button = info
  if (!button.ariaLabel || !button.title || button.ariaLabel !== button.title) throw new Error('brand title and button aria-label are not aligned before click')
  if (!button.buttonRect || button.buttonRect.width < 44 || button.buttonRect.height < 44) throw new Error('brand click target is smaller than 44 CSS pixels')
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y, button: 'none' })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 })
  const proof = await waitFor(async () => {
    const result = await state.cdp.evaluate(evaluateFunction(browserClickProof, info.title, info.ariaLabel))
    return result && result.srcAttribute === './app-icon.png' ? result : false
  }, { timeoutMs: 5000, intervalMs: 100, message: 'production brand click did not switch to the fixed generic raster mark' })
  if (!proof.titlePreserved) throw new Error('brand click changed the title or button aria-label')
  state.interactions.click = { verified: true, titlePreserved: true }
  return state.interactions.click
}

async function failExactAppMarkRequest(state, cell) {
  const url = appMarkUrl(cell.theme)
  const target = await state.cdp.evaluate(evaluateFunction(browserBrandTargetInfo))
  if (!target.currentSrc || target.currentSrc !== url) throw new Error('fallback request interception requires the exact currently rendered theme app-mark URL')
  await state.cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  let matched = 0
  let eventFailure = null
  let resolvePaused
  let rejectPaused
  const paused = new Promise((resolve, reject) => { resolvePaused = resolve; rejectPaused = reject })
  const unsubscribe = state.cdp.on('Fetch.requestPaused', async (event) => {
    matched += 1
    if (event.request.url !== url || event.resourceType !== 'Image' || matched !== 1) {
      eventFailure = new Error('Fetch interception matched an unexpected or duplicate request')
      try { await state.cdp.send('Fetch.continueRequest', { requestId: event.requestId }) } catch (_) {}
      rejectPaused(eventFailure)
      return
    }
    try {
      await state.cdp.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'Failed' })
      resolvePaused(event)
    } catch (error) { rejectPaused(error) }
  })
  try {
    await state.cdp.send('Fetch.enable', { patterns: [{ urlPattern: url, resourceType: 'Image', requestStage: 'Request' }] })
    await state.cdp.send('Page.reload', { ignoreCache: true })
    await Promise.race([paused, new Promise((_, reject) => setTimeout(() => reject(new Error('exact app-mark request was not observed')), 10000))])
    const proof = await waitFor(async () => {
      const result = await state.cdp.evaluate(evaluateFunction(browserBrandTargetInfo))
      return result && result.srcAttribute === './app-mark-generic.svg' ? result : false
    }, { timeoutMs: 8000, intervalMs: 150, message: 'production image error handler did not select the neutral generic mark' })
    if (matched !== 1 || eventFailure) throw eventFailure || new Error('exact app-mark request was not failed exactly once')
    if (!proof.title || proof.ariaLabel !== proof.title || !proof.currentSrc.endsWith('/app-mark-generic.svg')) throw new Error('loaded request-failure fallback did not preserve title/label')
    state.interactions.fallback = { verified: true, exactRequestFailed: true, requestUrl: url }
    return state.interactions.fallback
  } finally {
    unsubscribe()
    try { await state.cdp.send('Fetch.disable') } catch (_) {}
    try { await state.cdp.send('Network.setCacheDisabled', { cacheDisabled: false }) } catch (_) {}
  }
}

function measurementCellArgs(cell, interactions, native) {
  return {
    runner: RUNNER_ID,
    cell,
    selectors: BRAND_SELECTORS,
    interactions: { [cell.state]: Object.assign({ verified: true }, interactions[cell.state] || {}) },
    nativeWindowBounds: {
      handle: native.Handle,
      processId: native.ProcessId,
      x: native.Left,
      y: native.Top,
      width: native.Width,
      height: native.Height,
      title: native.Title,
    },
    osDisplayScale: Number(native.Dpi || 96) / 96,
  }
}

function captureWindowMeasurement(state, cell) {
  const native = inspectOwnedWindow(state.nativeWindow.Handle, state.children.electron.entry.pid)
  if (!native.Visible || !native.Foreground || !nativeBoundsMatchCdp(native, state.cdpBounds)) throw new Error('owned native window identity/foreground/bounds changed before measurement')
  state.nativeWindow = native
  return state.cdp.evaluate(evaluateFunction(browserMeasureBrandMark, measurementCellArgs(cell, state.interactions, native)), 20000)
}

function writeCellCapture(state, cell, measurement) {
  const evidenceDir = state.layout.evidence
  const screenshotName = cell.id + '.png'
  const manifestName = cell.id + '.json'
  const screenshotPath = path.join(evidenceDir, screenshotName)
  const manifestPath = path.join(evidenceDir, manifestName)
  if (!isStrictDescendant(evidenceDir, screenshotPath) || !isStrictDescendant(evidenceDir, manifestPath)) throw new Error('capture destination escapes the owned evidence directory')
  const screenshotPreimage = readPathChain(screenshotPath, { allowMissingFinal: true })
  const manifestPreimage = readPathChain(manifestPath, { allowMissingFinal: true })
  if (screenshotPreimage.exists || manifestPreimage.exists) throw new Error('capture destination already exists; evidence is never overwritten')
  const pngInfo = captureOwnedWindowPng(state.nativeWindow.Handle, state.children.electron.entry.pid, screenshotPath)
  if (!pngInfo || !fs.existsSync(screenshotPath)) throw new Error('full-window screenshot helper did not persist the PNG')
  flushFile(screenshotPath)
  const png = fs.readFileSync(screenshotPath)
  const dimensions = pngDimensions(png)
  if (dimensions.width !== pngInfo.Width || dimensions.height !== pngInfo.Height) throw new Error('full-window screenshot dimensions differ from proven native bounds')
  const measuredNative = measurement.nativeWindowBounds
  if (pngInfo.Handle !== measuredNative.handle || pngInfo.ProcessId !== measuredNative.processId ||
      pngInfo.Left !== measuredNative.x || pngInfo.Top !== measuredNative.y ||
      pngInfo.Width !== measuredNative.width || pngInfo.Height !== measuredNative.height) throw new Error('full-window PNG no longer matches the measured owned native HWND bounds')
  const record = {
    schemaVersion: 1,
    runner: RUNNER_ID,
    capturedAt: new Date().toISOString(),
    appRoot: OWNED_ELECTRON_ROOT,
    sourceRoot: SOURCE_ROOT,
    pageProof: state.owner.pageProof,
    cell,
    screenshot: screenshotName,
    screenshotSha256: crypto.createHash('sha256').update(png).digest('hex').toUpperCase(),
    screenshotPixels: dimensions,
    nativeCapture: pngInfo,
    measurement,
  }
  writeDurableJson(manifestPath, record)
  state.captureFiles.push({ screenshot: screenshotName, manifest: manifestName })
  state.owner.captures = state.captureFiles.slice()
  atomicUpdateOwner(state.layout.ownerManifest, state.owner)
  return { id: cell.id, screenshot: screenshotName, manifest: manifestName }
}

function createOwnerManifest(state, anchors, contract) {
  const runNonce = crypto.randomUUID()
  const owner = {
    schemaVersion: 1,
    runner: RUNNER_ID,
    runNonce,
    status: 'PREPARED',
    createdAt: new Date().toISOString(),
    runCount: 0,
    sessionRoot: state.layout.root,
    dataRoot: state.layout.dataRoot,
    isolatedSaveData: state.layout.saveData,
    profile: state.layout.profile,
    evidence: state.layout.evidence,
    sourceRoot: SOURCE_ROOT,
    ownedElectronRoot: OWNED_ELECTRON_ROOT,
    acceptedAnchors: anchors,
    launchContract: {
      mode: contract.mode,
      vite: { executable: contract.vite.executable, args: contract.vite.args, cwd: contract.vite.cwd, port: VITE_PORT },
      electron: { executable: contract.electron.executable, args: contract.electron.args, cwd: contract.electron.cwd, port: CDP_PORT, gpu: 'normal-default', smoke: false },
    },
    ports: { vite: VITE_PORT, cdp: CDP_PORT },
    parentPid: process.pid,
    childPids: {},
    ownedProcesses: [],
    targetWindow: null,
    pageProof: null,
    captures: [],
    devToolsTarget: null,
  }
  state.owner = owner
  writeDurableJson(state.layout.ownerManifest, owner)
  return owner
}

function assertNoOwnedRootProcess(processes) {
  const electronExe = path.join(OWNED_ELECTRON_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe').toLowerCase()
  const matching = (processes || []).filter((row) => String(row.ExecutablePath || '').toLowerCase() === electronExe)
  if (matching.length) throw new Error('an Electron process from the owned root already exists; session ownership is ambiguous')
  return true
}

function ensureFreshPorts() {
  for (const port of TASK_PORTS) {
    const rows = queryPortListeners(port)
    assertNoUnexpectedListeners(rows)
    if (rows.length) throw new Error('task port already has a listener; fallback or listener reuse is refused: ' + port)
  }
  return assertPortsAvailable(TASK_PORTS, checkPortAvailable)
}

async function waitForOwnedLaunch(state) {
  return waitFor(async () => {
    if (state.childErrors.length) throw new Error(state.childErrors.join('; '))
    for (const role of ['vite', 'electron']) {
      const child = state.children[role].child
      if (child.exitCode !== null) throw new Error(role + ' exited before the app page became ready')
    }
    const snapshot = queryProcessTable()
    const selected = collectProcessTree(snapshot, [state.children.vite.entry.pid, state.children.electron.entry.pid])
    if (!selected.some((row) => Number(row.ProcessId) === state.children.vite.entry.pid) || !selected.some((row) => Number(row.ProcessId) === state.children.electron.entry.pid)) return false
    proveOwnedProcessTree(snapshot, [state.children.vite.entry.pid, state.children.electron.entry.pid], state)
    const viteListeners = queryPortListeners(VITE_PORT)
    const cdpListeners = queryPortListeners(CDP_PORT)
    assertNoUnexpectedListeners(viteListeners, selected.map((row) => Number(row.ProcessId)))
    assertNoUnexpectedListeners(cdpListeners, selected.map((row) => Number(row.ProcessId)))
    if (viteListeners.length !== 1 || Number(viteListeners[0].OwningProcess) !== state.children.vite.entry.pid) return false
    if (cdpListeners.length !== 1 || Number(cdpListeners[0].OwningProcess) !== state.children.electron.entry.pid) return false
    if (viteListeners[0].LocalAddress !== '127.0.0.1' || cdpListeners[0].LocalAddress !== '127.0.0.1') throw new Error('owned server bound a non-loopback or wildcard address')
    const response = await new Promise((resolve, reject) => {
      const request = http.get({ hostname: '127.0.0.1', port: VITE_PORT, path: '/', timeout: 2000 }, (res) => { res.resume(); resolve(res.statusCode) })
      request.once('timeout', () => request.destroy(new Error('Vite root request timed out')))
      request.once('error', reject)
    }).catch(() => false)
    if (!(response >= 200 && response < 400)) return false
    return { snapshot: selected }
  }, { timeoutMs: 30000, intervalMs: 250, message: 'owned strict-port Vite/Electron processes did not become ready' })
}

function appendProcessChildrenToOwner(state) {
  const snapshot = queryProcessTable()
  proveOwnedProcessTree(snapshot, [state.children.vite.entry.pid, state.children.electron.entry.pid], state)
  state.owner.childPids = { vite: state.children.vite.entry.pid, electron: state.children.electron.entry.pid }
  atomicUpdateOwner(state.layout.ownerManifest, state.owner)
  return snapshot
}

async function waitForExit(predicate, timeoutMs = 10000) {
  return waitFor(async () => predicate() ? true : false, { timeoutMs, intervalMs: 200, message: 'owned process did not exit after graceful close' })
}

function terminateRecordedProcess(pid, state) {
  const live = queryProcessTable()
  const recorded = state.owner.ownedProcesses || []
  assertOwnedCleanupCandidates(recorded, live, [pid])
  const ownedChild = Object.values(state.children).find((item) => item.entry.pid === pid)
  if (ownedChild && ownedChild.child && ownedChild.child.exitCode === null) {
    if (!ownedChild.child.kill('SIGTERM')) throw new Error('recorded owned child process refused termination: ' + pid)
    return true
  }
  const result = spawn('taskkill.exe', ['/PID', String(pid), '/F'], { windowsHide: true, stdio: 'ignore' })
  return new Promise((resolve, reject) => {
    result.once('error', reject)
    result.once('exit', (code) => code === 0 ? resolve(true) : reject(new Error('taskkill failed for exact recorded PID ' + pid + ' with code ' + code)))
  })
}

async function cleanupOwnedRun(state, options = {}) {
  if (!state.layout || !state.owner) return { status: 'not-started' }
  const queryProcesses = typeof options.queryProcessTable === 'function' ? options.queryProcessTable : queryProcessTable
  const queryListeners = typeof options.queryPortListeners === 'function' ? options.queryPortListeners : queryPortListeners
  const waitForOwnedExit = typeof options.waitForExit === 'function' ? options.waitForExit : waitForExit
  const terminateProcess = typeof options.terminateRecordedProcess === 'function' ? options.terminateRecordedProcess : terminateRecordedProcess
  const errors = []
  const readChildPid = (role) => {
    const child = state.children?.[role]
    if (!child) return null
    const pid = child.entry?.pid
    if (!Number.isInteger(pid) || pid <= 0) {
      errors.push(role + ' child entry has no valid PID; refusing to wait or terminate an unidentified process')
      return null
    }
    return pid
  }
  const electronPid = readChildPid('electron')
  const vitePid = readChildPid('vite')
  if (state.nativeWindow && electronPid) {
    try { closeOwnedWindowNormally(state.nativeWindow.Handle, electronPid) } catch (error) { errors.push('normal window close: ' + error.message) }
  }
  if (electronPid) {
    try {
      await waitForOwnedExit(() => {
        const live = queryProcesses()
        return !live.some((row) => Number(row.ProcessId) === electronPid)
      }, 9000)
    } catch (error) { errors.push(error.message) }
  }
  const knownRoots = [electronPid, vitePid].filter(Number.isInteger)
  const snapshot = queryProcesses()
  const recordedPids = (state.owner.ownedProcesses || []).map((item) => Number(item.pid)).filter(Number.isInteger)
  const tree = collectProcessTree(snapshot, knownRoots.concat(recordedPids))
  const liveCandidates = tree.map((row) => Number(row.ProcessId))
  if (liveCandidates.length) {
    try {
      const listenerRows = Object.fromEntries(TASK_PORTS.map((port) => [port, queryListeners(port)]))
      for (const [portText, rows] of Object.entries(listenerRows)) assertNoUnexpectedListeners(rows, liveCandidates)
      const recorded = new Map((state.owner.ownedProcesses || []).map((item) => [Number(item.pid), item]))
      for (const row of tree) {
        const pid = Number(row.ProcessId)
        if (!recorded.has(pid)) {
          const executable = String(row.ExecutablePath || '').toLowerCase()
          const withinElectron = executable.startsWith(path.join(OWNED_ELECTRON_ROOT, 'node_modules', 'electron', 'dist').toLowerCase() + path.sep)
          if (pid !== vitePid && pid !== electronPid && !withinElectron) throw new Error('cleanup found an unrecorded descendant with uncertain ownership: ' + pid)
          recorded.set(pid, processIdentity(row))
        }
      }
      state.owner.ownedProcesses = Array.from(recorded.values())
      atomicUpdateOwner(state.layout.ownerManifest, state.owner)
      const deepestFirst = tree.slice().sort((a, b) => {
        const aDepth = processDepth(a, tree)
        const bDepth = processDepth(b, tree)
        return bDepth - aDepth
      })
      for (const row of deepestFirst) {
        const pid = Number(row.ProcessId)
        if (!queryProcesses().some((item) => Number(item.ProcessId) === pid)) continue
        try { await terminateProcess(pid, state) } catch (error) { errors.push('owned PID ' + pid + ': ' + error.message) }
      }
    } catch (error) { errors.push('owned process cleanup refused: ' + error.message) }
  }
  try {
    await waitFor(async () => {
      const live = queryProcesses()
      const livePids = new Set(live.map((row) => Number(row.ProcessId)))
      return !knownRoots.concat((state.owner.ownedProcesses || []).map((item) => Number(item.pid))).some((pid) => livePids.has(pid))
    }, { timeoutMs: 10000, intervalMs: 250, message: 'recorded launch root PIDs remain after cleanup' })
  } catch (error) { errors.push(error.message) }
  const listeners = Object.fromEntries(TASK_PORTS.map((port) => [port, queryListeners(port)]))
  if (errors.length) state.owner.cleanupErrors = errors
  const finalProcesses = queryProcesses()
  const allRecordedPids = new Set(knownRoots.concat((state.owner.ownedProcesses || []).map((item) => Number(item.pid))))
  state.owner.cleanup = { pidsRemaining: finalProcesses.filter((row) => allRecordedPids.has(Number(row.ProcessId))).map((row) => Number(row.ProcessId)), listeners }
  state.owner.status = errors.length ? 'CLEANUP_INCOMPLETE' : 'CLEANED'
  state.owner.cleanedAt = new Date().toISOString()
  atomicUpdateOwner(state.layout.ownerManifest, state.owner)
  assertPortsReleased(listeners)
  if (errors.length) throw new Error(errors.join('; '))
  return { status: 'cleaned', portsReleased: TASK_PORTS.slice(), sessionPreserved: true, evidencePreserved: true }
}

function processDepth(row, tree) {
  const byPid = new Map(tree.map((item) => [Number(item.ProcessId), item]))
  let depth = 0
  let current = row
  const visited = new Set()
  while (current && Number(current.ParentProcessId) !== 0 && !visited.has(Number(current.ParentProcessId))) {
    visited.add(Number(current.ParentProcessId))
    current = byPid.get(Number(current.ParentProcessId))
    if (current) depth += 1
  }
  return depth
}

function createRuntimeState(invocation) {
  return {
    invocation,
    layout: null,
    owner: null,
    launchContract: null,
    children: {},
    childErrors: [],
    ownedProcesses: [],
    processSnapshot: [],
    pageVerified: false,
    devToolsClosed: false,
    browserCdp: null,
    cdp: null,
    pageTarget: null,
    nativeWindow: null,
    windowId: null,
    cdpBounds: null,
    interactions: {},
    captureFiles: [],
    failureScreenshotAttempted: false,
    failureScreenshotFile: null,
    firstFailure: null,
    logTail: '',
  }
}

async function executeRuntime(invocation) {
  guardRuntimeFlags([RUN_FLAG], process.env)
  const state = createRuntimeState(invocation)
  const outcome = await runWithFailureBoundary({
    canCaptureFailureScreenshot: () => Boolean(state.pageVerified && state.nativeWindow && state.children.electron && state.layout),
    stopTargetActions: async () => { state.targetActionsStopped = true },
    captureFailureScreenshot: async (error) => {
      if (state.failureScreenshotAttempted) throw new Error('failure screenshot was already attempted')
      state.failureScreenshotAttempted = true
      const file = path.join(state.layout.evidence, 'failure.png')
      if (!isStrictDescendant(state.layout.evidence, file) || readPathChain(file, { allowMissingFinal: true }).exists) throw new Error('failure screenshot destination is outside evidence or already exists')
      const native = inspectOwnedWindow(state.nativeWindow.Handle, state.children.electron.entry.pid)
      if (!native.Visible || !nativeBoundsMatchCdp(native, state.cdpBounds)) throw new Error('failure screenshot window identity is no longer proven')
      activateOwnedWindow(native.Handle, native.ProcessId)
      const result = captureOwnedWindowPng(native.Handle, native.ProcessId, file)
      flushFile(file)
      const png = fs.readFileSync(file)
      const dimensions = pngDimensions(png)
      if (!result || result.Handle !== native.Handle || result.ProcessId !== native.ProcessId || dimensions.width !== result.Width || dimensions.height !== result.Height) throw new Error('failure PNG does not match the exact owned native window capture')
      state.failureScreenshotFile = { file: path.basename(file), sha256: crypto.createHash('sha256').update(png).digest('hex').toUpperCase(), pixels: dimensions, native: result }
      return state.failureScreenshotFile
    },
    persistFailure: async (error, screenshot) => {
      if (!state.layout || !state.owner) return
      const record = {
        schemaVersion: 1, runner: RUNNER_ID, runNonce: state.owner.runNonce,
        status: 'FAILED_FIRST_MISMATCH', failedAt: new Date().toISOString(),
        error: error.message || String(error), stage: error.stage || 'visual-action',
        stopLaterTargetActions: true,
        failureScreenshotAttempted: screenshot.screenshotAttempted,
        failureScreenshot: state.failureScreenshotFile,
        captures: state.captureFiles.slice(), logTail: state.logTail,
        processIdentities: state.owner.ownedProcesses,
      }
      writeDurableJson(path.join(state.layout.evidence, 'failure.json'), record)
      state.owner.status = 'FAILED_EVIDENCE_DURABLE_CLEANUP_PENDING'
      state.owner.failureRecord = 'failure.json'
      atomicUpdateOwner(state.layout.ownerManifest, state.owner)
    },
    runActions: async () => {
      const preparedLayout = assertApprovedFreshSession(invocation.sessionRoot)
      const anchors = verifyAcceptedAnchors()
      const contract = buildLaunchContract(preparedLayout)
      guardRuntimeFlags(contract.vite.args.concat(contract.electron.args), process.env)
      assertNoOwnedRootProcess(queryProcessTable())
      await ensureFreshPorts()
      state.layout = createSessionLayout(invocation.sessionRoot)
      state.launchContract = contract
      createOwnerManifest(state, anchors, contract)
      await ensureFreshPorts()
      assertNoOwnedRootProcess(queryProcessTable())
      for (const port of TASK_PORTS) {
        const rows = queryPortListeners(port)
        assertNoUnexpectedListeners(rows)
        if (rows.length) throw new Error('task port became occupied before launch: ' + port)
      }
      state.owner.runCount = 1
      state.owner.status = 'STARTING_SINGLE_RUN'
      state.owner.startedAt = new Date().toISOString()
      atomicUpdateOwner(state.layout.ownerManifest, state.owner)
      startChild(state, 'vite', contract.vite)
      startChild(state, 'electron', contract.electron)
      state.owner.childPids = { vite: state.children.vite.entry.pid, electron: state.children.electron.entry.pid }
      state.owner.status = 'STARTED_ONCE'
      atomicUpdateOwner(state.layout.ownerManifest, state.owner)
      await waitForOwnedLaunch(state)
      assertListenerMatchesProcess(VITE_PORT, state.children.vite.entry.pid)
      assertListenerMatchesProcess(CDP_PORT, state.children.electron.entry.pid)
      appendProcessChildrenToOwner(state)
      await connectToTargets(state)
      const run = await runVisualSequence({
        openSettingsThroughNavigation: () => openSettingsThroughNavigation(state),
        selectThemeThroughSettings: (theme) => selectThemeThroughSettings(state, theme),
        verifyTheme: (theme) => verifyTheme(state, theme),
        setNativeViewport: (viewport) => setExactNativeViewport(state, viewport),
        readViewport: () => state.cdp.evaluate('({innerWidth,innerHeight,devicePixelRatio})'),
        reloadRenderer: async () => { state.interactions = {}; await reloadRenderer(state); await activateOwnedWindow(state.nativeWindow.Handle, state.children.electron.entry.pid) },
        reachBrandButtonByKeyboard: () => reachBrandButtonByKeyboard(state),
        hoverBrandButtonWithoutFocusChange: () => hoverBrandButtonWithoutFocusChange(state),
        clickBrandButtonOnce: () => clickBrandButtonOnce(state),
        failExactAppMarkRequest: (cell) => failExactAppMarkRequest(state, cell),
        measureCell: async (cell) => {
          if (state.targetActionsStopped) throw new Error('target actions were stopped after an earlier mismatch')
          const measurement = await captureWindowMeasurement(state, cell)
          return measurement
        },
        writeCapture: (cell, measurement) => writeCellCapture(state, cell, measurement),
        restoreRenderer: async () => { state.interactions = {}; await reloadRenderer(state); await activateOwnedWindow(state.nativeWindow.Handle, state.children.electron.entry.pid) },
      })
      writeDurableJson(path.join(state.layout.evidence, 'run-summary.json'), {
        schemaVersion: 1, runner: RUNNER_ID, status: run.status,
        completedAt: new Date().toISOString(), runNonce: state.owner.runNonce,
        pageProof: state.owner.pageProof, captures: state.captureFiles,
        matrixCells: run.matrixCells, sourceOwnedRuntimeAnchors: anchors,
      })
      state.owner.status = 'EVIDENCE_DURABLE_CLEANUP_PENDING'
      state.owner.captures = state.captureFiles.slice()
      atomicUpdateOwner(state.layout.ownerManifest, state.owner)
      return run
    },
    cleanup: async () => {
      if (state.cdp) { state.cdp.close(); state.cdp = null }
      if (state.browserCdp) { state.browserCdp.close(); state.browserCdp = null }
      return cleanupOwnedRun(state)
    },
  })
  return { status: 'complete', runner: RUNNER_ID, sessionRoot: invocation.sessionRoot, result: outcome.value, cleanup: outcome.cleanupResult }
}

async function main(argv = process.argv.slice(2)) {
  const parsed = parseInvocation(argv)
  if (parsed.status === 'disabled') {
    process.stdout.write(JSON.stringify(parsed) + '\n')
    return 0
  }
  if (parsed.status === 'compile-only') {
    process.stdout.write(JSON.stringify(parsed.plan) + '\n')
    return 0
  }
  if (parsed.status !== 'run') {
    process.stderr.write(JSON.stringify(parsed) + '\n')
    return 2
  }
  try {
    const result = await dispatchInvocation(argv, { run: executeRuntime })
    process.stdout.write(JSON.stringify(result) + '\n')
    return 0
  } catch (error) {
    process.stderr.write(JSON.stringify({ status: 'failed', runner: RUNNER_ID, error: error.message || String(error), stage: error.stage || 'runtime', failureScreenshotAttempted: Boolean(error.failureScreenshotAttempted) }) + '\n')
    return 1
  }
}

module.exports = {
  RUNNER_ID, RUN_FLAG, SESSION_ROOT_FLAG, COMPILE_ONLY_FLAG, SOURCE_ROOT, PROJECT_ROOT,
  OWNED_ELECTRON_ROOT, WORKSPACES_ROOT, SAMPLE_SESSION_ROOT, APP_ORIGIN, APP_URL,
  VITE_PORT, CDP_PORT, TASK_PORTS, THEMES, VIEWPORTS, STATES, APP_MARK_PATHS,
  ACCEPTED_BRAND_ANCHORS, ACCEPTED_RUNTIME_SOURCE_ANCHORS, ACCEPTED_OWNED_RUNTIME_ANCHORS,
  REQUIRED_EVIDENCE_FIELDS, stableJson, pathKey, isStrictDescendant, buildVisualMatrix,
  validateVisualMatrix, createCompilePlan, validateCompilePlan, parseInvocation, dispatchInvocation,
  validateSessionRootRequest, readPathChain, assertFreshSessionLocation, verifyAnchorSet,
  verifyAcceptedAnchors, atomicUpdateOwner, assertApprovedFreshSession, createSessionLayout, guardRuntimeFlags,
  buildLaunchEnvironment, buildLaunchContract, assertPortsAvailable, assertNoUnexpectedListeners,
  assertPortsReleased, selectUniquePageTarget, findPairedDevToolsTarget, assertPageProof,
  assertBrandMeasurement, runVisualSequence, runWithFailureBoundary, assertOwnedCleanupCandidates,
  cleanupOwnedRun,
  collectProcessTree, pngDimensions, nativeBoundsMatchCdp, processDepth,
  mapOwnedNativeWindows,
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code }).catch((error) => {
    process.stderr.write(JSON.stringify({ status: 'failed', runner: RUNNER_ID, error: error.message || String(error) }) + '\n')
    process.exitCode = 1
  })
}
