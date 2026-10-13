#!/usr/bin/env node
'use strict'

/**
 * Round 23 Stage 5 — real Electron resource-library acceptance runner.
 *
 * This file is intentionally self-contained.  It owns only a unique Temp
 * data root, a unique Chromium profile, a unique local Vite/Electron process
 * pair, and a unique evidence directory.  It never falls back to SaveData.
 * The browser part is not a substitute for the existing Edge fixture runner:
 * it is the real Electron -> preload -> IPC -> Vue path.
 */

const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const net = require('net')
const http = require('http')
const crypto = require('crypto')
const vm = require('vm')

const ROOT = path.resolve(__dirname, '..')
const TASKS_ROOT = path.resolve(ROOT, '..', 'deepseek-tasks')
const DEFAULT_ACCEPT_BASE = path.join(TASKS_ROOT, 'results', '23-resource-library-electron-acceptance-runs')
const DEFAULT_VITE_PORT = 5173
const { resolveElectronExecutable } = require('./lib/electron-resolve.cjs')
const { probeElectronAbi } = require('./ensure-electron-native.cjs')
const {
  readRound23ExternalActionLog,
  ROOT_MARKER_NAME,
  ROOT_MARKER_OWNER,
  ROOT_MARKER_VERSION,
  ROOT_TOKEN_ENV,
  RUN_ID_ENV,
} = require('../electron/utils/round23-smoke-external-adapter')
const {
  DIAGNOSTIC_ENV: ROUND23_IPC_DIAGNOSTIC_ENV,
  TARGET_CHANNEL: ROUND23_IPC_TARGET_CHANNEL,
  readRound23IpcDenialObservation,
} = require('../electron/utils/round23-ipc-denial-observer')

const EXPECTED_PHASES = Object.freeze([
  'environment-preflight',
  'resource-library-entry-and-routes',
  'mixed-collection-and-scroll',
  'folder-window-and-inline',
  'context-detail-availability',
  'keyboard-and-responsive-geometry',
  'preload-and-sender-security',
  'isolation-and-cleanup',
])

const REQUIRED_CHECKS_BY_PHASE = Object.freeze({
  'environment-preflight': Object.freeze([
    'electron-binary-present', 'electron-abi-ready', 'temp-root-unique',
    'fixture-resource-dir-owned', 'runtime-root-contract', 'real-electron-launch',
    'real-cdp-connection',
  ]),
  'resource-library-entry-and-routes': Object.freeze([
    'app-entry-to-resource-library', 'resource-library-route', 'type-capsule-count',
    'ten-type-routes', 'capsule-current-switch-no-stale-context', 'aggregate-count-real-fixture',
  ]),
  'mixed-collection-and-scroll': Object.freeze([
    'mixed-resources-and-folders', 'resources-before-supplemental', 'grid-mode', 'list-mode',
    'tree-root-child-grandchild', 'breadcrumb-navigation', 'tree-search',
    'wheel-scroll-owner', 'last-item-reachable', 'horizontal-scroll-free',
  ]),
  'folder-window-and-inline': Object.freeze([
    'folder-default-tab-lifecycle', 'folder-default-tab-no-browserwindow', 'folder-explicit-window-route-content',
    'folder-explicit-window-independent-close', 'folder-explicit-window-reopen', 'inline-expand-real',
  ]),
  'context-detail-availability': Object.freeze([
    'resource-detail-opens', 'right-panel-close', 'right-panel-reopen', 'selection-switch-no-stale',
    'folder-path-real', 'group-members-real-count', 'recommendation-section-real',
    'availability-available', 'availability-offline', 'availability-safe-no-destructive-action',
    'resolved-path-not-identity',
  ]),
  'keyboard-and-responsive-geometry': Object.freeze([
    'real-tab-count-recorded', 'tab-focus-identity-changes', 'focus-visible-geometry',
    'physical-contextmenu', 'primary-action-exactly-once', 'expand-does-not-launch',
    'viewport-800', 'viewport-1100', 'viewport-1440', 'overlay-keyboard-boundary',
  ]),
  'preload-and-sender-security': Object.freeze([
    'preload-key-set-baseline', 'preload-key-count-baseline', 'no-ipc-widening',
    'main-window-security', 'folder-window-security', 'top-frame-authorization-source',
    'window-open-denied-source',
  ]),
  'isolation-and-cleanup': Object.freeze([
    'data-root-isolated', 'database-fingerprint-unchanged', 'backup-and-pet-baseline-unchanged',
    'own-processes-exited', 'debug-port-closed', 'temp-root-removed', 'cleanup-complete',
  ]),
})

const REQUIRED_ARTIFACTS = Object.freeze([
  'resource-library-1440.png',
  'resource-library-1100.png',
  'resource-library-800.png',
  'resource-library-context.png',
])

const ROUND23_FOLDER_TREE_CONTEXT_TAB_SOURCE = 'resource-library-folder-tree-context-tab'
const ROUND23_FOLDER_TREE_CONTEXT_TAB_LABEL = '在新标签页打开'

const ROUND23_NATIVE_WINDOW_WITNESS_API_KEY = 'round23NativeWindowWitness'
const RECORDER_VERSION = 'round23-resource-accept-v2'
const ARTIFACT_ASSOCIATION_FIELDS = Object.freeze(['phase', 'check', 'viewport', 'route', 'behavior'])
// A required capture must be newer than the run reservation. The old
// two-second grace window accepted a 1005ms-old file as current-run evidence.
const ARTIFACT_MTIME_SKEW_MS = 0
const ROUND23_SAFETY_DB_ENV = 'GRM_ROUND23_SAFETY_DB'
const ROUND23_EXTERNAL_IO_ENV = 'GRM_ROUND23_EXTERNAL_IO'
const ACCEPTANCE_HOLD_OPEN_ENV = 'GRM_ROUND23_ACCEPTANCE_HOLD_OPEN'
const REQUIRED_ARTIFACT_ASSOCIATIONS = Object.freeze({
  'resource-library-1440.png': Object.freeze({ phase: 'keyboard-and-responsive-geometry', check: 'viewport-1440', viewport: '1440x900', route: '#/games', behavior: 'responsive geometry/scroll overlay' }),
  'resource-library-1100.png': Object.freeze({ phase: 'keyboard-and-responsive-geometry', check: 'viewport-1100', viewport: '1100x900', route: '#/games', behavior: 'responsive geometry/scroll overlay' }),
  'resource-library-800.png': Object.freeze({ phase: 'keyboard-and-responsive-geometry', check: 'viewport-800', viewport: '800x900', route: '#/games', behavior: 'responsive geometry/scroll overlay' }),
  'resource-library-context.png': Object.freeze({ phase: 'context-detail-availability', check: 'resource-detail-opens', viewport: /^\d+x\d+$/, route: '#/games', behavior: 'right panel/detail/group/recommendation/availability' }),
  'resource-library-folder-tab.png': Object.freeze({ phase: 'folder-window-and-inline', check: 'folder-default-tab-lifecycle', viewport: /^\d+x\d+$/, route: '#/tab/folder/r23root?pageId=games', behavior: 'explicit folder-tree context-menu tab lifecycle in main BrowserWindow' }),
  'resource-library-explicit-window.png': Object.freeze({ phase: 'folder-window-and-inline', check: 'folder-explicit-window-route-content', viewport: /^\d+x\d+$/, route: '#/folder/r23root?pageId=games', behavior: 'explicit independent BrowserWindow' }),
  'resource-library-explicit-window-reopen.png': Object.freeze({ phase: 'folder-window-and-inline', check: 'folder-explicit-window-reopen', viewport: /^\d+x\d+$/, route: '#/folder/r23root?pageId=games', behavior: 'reopened explicit independent BrowserWindow' }),
})
const ROUND23_SCROLL_MATRIX_VIEWPORTS = Object.freeze([800, 1100, 1440])
const ROUND23_SCROLL_MATRIX_MIN_TARGET_HIT_SIZE = 44
const ROUND23_SCROLL_MATRIX_PAGES = Object.freeze([
  Object.freeze({ id: 'home', route: '#/', pageSelector: '.home-view', ownerSelector: '.adaptive-workspace-shell__main', lastItemSelector: '.recommendation-section .recommendation-card', entry: 'route' }),
  Object.freeze({ id: 'resource-library', route: '#/games', pageSelector: '.generic-resource-view', ownerSelector: '.resource-content', lastItemSelector: '.resource-collection__items > .resource-collection__item :is(.media-card, .folder-card--resource-library, .recommendation-card)', entry: 'route' }),
  Object.freeze({ id: 'category-center', route: '#/category-center', pageSelector: '.category-center', ownerSelector: '.adaptive-workspace-shell__main', lastItemSelector: '[data-testid="category-row-list"] > .category-card:last-child', lastItemSelectors: Object.freeze(['.category-system-gallery > .category-card:last-child', '[data-testid="category-row-list"] > .category-card:last-child']), entry: 'route' }),
  Object.freeze({ id: 'batch-import-entry', route: '#/', pageSelector: '.batch-import-overlay', ownerSelector: '.batch-import__body', lastItemSelector: '.target-page-list > .target-page-item', entry: 'home-batch-import' }),
])
const TYPE_ROUTE_IDS = Object.freeze(['games', 'software', 'images', 'single-image', 'videos', 'anime-series', 'novels', 'websites', 'audio', 'other'])
const TYPE_ROUTE_LABELS = Object.freeze({
  games: '游戏', software: '软件', images: '漫画', 'single-image': '单图', videos: '电影',
  'anime-series': '番剧', novels: '小说', websites: '网站', audio: '声音', other: '其它',
})
const RECORDER_NEGATIVE_SCENARIOS = Object.freeze([
  'failure-propagation', 'missing-required', 'duplicate-check', 'unknown-check', 'missing-artifact',
  'zero-artifact', 'old-artifact', 'old-current-artifact', 'stale-artifact', 'hash-mismatch',
  'wrong-artifact-association', 'same-artifact-path', 'fatal', 'cleanup-failure',
])
const FORMAL_SUCCESS_SCENARIOS = Object.freeze(['normal', 'formal-contract', 'port-order'])
const FORMAL_NEGATIVE_SCENARIOS = Object.freeze([
  'phase-throw', 'io-throw', 'connect-failure', 'runtime-enable-failure', 'manifest-failure',
  'manifest-rename-failure', 'root-missing', 'owner-cleanup-failure', 'delete-failure',
  'cdp-close-failure', 'port-stuck', 'bad-800-mask', 'false-expression', 'wrong-negative-cause',
  'late-safety-read', 'expand-no-state-change', 'expand-route-change', 'expand-launches-window',
  'expand-duplicate-action', 'seed-write-failure',
])

const ROUND23_STARTUP_STAGES = Object.freeze({
  INITIALIZATION: 'initialization',
  ELECTRON_ABI: 'electron-abi',
  ROOT_CONTRACT: 'root-contract',
  VITE_STARTUP: 'vite-startup',
  TARGET_DISCOVERY_CONNECTION: 'target-discovery-connection',
  RUNTIME_PAGE_ENABLE: 'runtime-page-enable',
  MAIN_DOCUMENT_READINESS: 'main-document-readiness',
  PRELOAD_ROOT_REQUEST: 'preload-root-request',
})
const ROUND23_STARTUP_REASONS = Object.freeze({
  ELECTRON_ABI_NOT_READY: 'electron-abi-not-ready',
  ROOT_CONTRACT_FAILED: 'root-contract-failed',
  VITE_STARTUP_FAILED: 'vite-startup-failed',
  TARGET_DISCOVERY_CONNECTION_FAILED: 'target-discovery-connection-failed',
  RUNTIME_PAGE_ENABLE_FAILED: 'runtime-page-enable-failed',
  ELECTRON_EXITED: 'electron-exited',
  MAIN_FRAME_EVIDENCE_MISSING: 'main-frame-evidence-missing',
  RUNTIME_EVIDENCE_MALFORMED: 'runtime-evidence-malformed',
  CHROME_ERROR: 'chrome-error',
  NON_MAIN_FRAME: 'non-main-frame',
  UNEXPECTED_EXTERNAL_MAIN_FRAME: 'unexpected-external-main-frame',
  UNEXPECTED_EXTERNAL_LOCATION: 'unexpected-external-location',
  UNEXPECTED_EXTERNAL_DOCUMENT: 'unexpected-external-document',
  CDP_FRAME_READ_FAILED: 'cdp-frame-read-failed',
  CDP_RUNTIME_EVALUATE_FAILED: 'cdp-runtime-evaluate-failed',
  READINESS_TIMEOUT: 'readiness-timeout',
  PRELOAD_INTERFACE_TIMEOUT: 'preload-interface-timeout',
  PRELOAD_INTERFACE_MISSING: 'preload-interface-missing',
  PRELOAD_INTERFACE_MALFORMED: 'preload-interface-malformed',
  ROOT_REQUEST_EVALUATION_FAILED: 'root-request-evaluation-failed',
  UNKNOWN_FAILURE: 'unknown-failure',
})
const ROUND23_STARTUP_STAGE_VALUES = new Set(Object.values(ROUND23_STARTUP_STAGES))
const ROUND23_STARTUP_REASON_VALUES = new Set(Object.values(ROUND23_STARTUP_REASONS))

function annotateRound23StartupFailure(error, stage, reason) {
  const target = error && (typeof error === 'object' || typeof error === 'function') && typeof error.message === 'string' ? error : new Error(String(error))
  const existing = target.round23StartupFailure
  if (existing && ROUND23_STARTUP_STAGE_VALUES.has(existing.stage) && ROUND23_STARTUP_REASON_VALUES.has(existing.reason)) return target
  Object.defineProperty(target, 'round23StartupFailure', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: Object.freeze({ stage, reason }),
  })
  return target
}

function createRound23StartupFailure(stage, reason) {
  return annotateRound23StartupFailure(new Error(`round23 startup failure: ${reason}`), stage, reason)
}

function classifyRound23StartupFailure(error, fallbackStage) {
  const candidate = error?.round23StartupFailure
  if (candidate && ROUND23_STARTUP_STAGE_VALUES.has(candidate.stage) && ROUND23_STARTUP_REASON_VALUES.has(candidate.reason)) return { stage: candidate.stage, reason: candidate.reason }
  return {
    stage: ROUND23_STARTUP_STAGE_VALUES.has(fallbackStage) ? fallbackStage : ROUND23_STARTUP_STAGES.INITIALIZATION,
    reason: ROUND23_STARTUP_REASONS.UNKNOWN_FAILURE,
  }
}

function nowIso() { return new Date().toISOString() }
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }
function safeString(value) { return String(value == null ? '' : value) }
function fileExistsNonEmpty(filePath) {
  try { const stat = fs.statSync(filePath); return stat.isFile() && stat.size > 0 } catch (_) { return false }
}
function sha256File(filePath) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase() } catch (_) { return null }
}
function fileFingerprint(filePath) {
  try {
    const stat = fs.statSync(filePath)
    return { sha256: sha256File(filePath), size: stat.size, mtimeUtc: stat.mtime.toISOString() }
  } catch (_) { return { sha256: null, size: null, mtimeUtc: null } }
}

function resolveSafetyBaselineDatabasePath() {
  const configured = process.env[ROUND23_SAFETY_DB_ENV]
  if (configured === undefined) return path.join(ROOT, 'SaveData', 'database.db')
  if (typeof configured !== 'string' || !configured.trim() || !path.isAbsolute(configured.trim())) {
    throw new Error(`${ROUND23_SAFETY_DB_ENV} must be an absolute path when provided`)
  }
  return path.resolve(configured.trim())
}

function hasNonEmptyFingerprint(fingerprint) {
  return Boolean(
    fingerprint &&
    typeof fingerprint.sha256 === 'string' && /^[A-F0-9]{64}$/.test(fingerprint.sha256) &&
    Number.isInteger(fingerprint.size) && fingerprint.size > 0 &&
    typeof fingerprint.mtimeUtc === 'string' && fingerprint.mtimeUtc.length > 0
  )
}

const ROUND23_ROOT_FOLDER_CARD_SELECTOR = '.folder-card--resource-library[aria-label="Round23 根文件夹"]'
const ROUND23_FOLDER_CARD_MODES = new Set(['true', 'false'])

function normalizeRound23FolderCardState(observation) {
  const count = Number.isInteger(observation?.count) ? observation.count : null
  const mode = typeof observation?.mode === 'string' ? observation.mode : null
  if (count !== 1) {
    return {
      ok: false,
      count,
      mode: null,
      reason: count === 0 ? 'missing' : count === null ? 'malformed' : 'duplicate',
    }
  }
  if (!ROUND23_FOLDER_CARD_MODES.has(mode)) {
    return { ok: false, count, mode, reason: 'invalid-aria-expanded' }
  }
  return { ok: true, count, mode }
}

function round23FolderCardStateExpression(selector = ROUND23_ROOT_FOLDER_CARD_SELECTOR) {
  return `(() => {
    const cards = Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
    return { count: cards.length, mode: cards.length === 1 ? cards[0].getAttribute('aria-expanded') : null }
  })()`
}

async function readRound23FolderCardState(cdp, selector = ROUND23_ROOT_FOLDER_CARD_SELECTOR) {
  return normalizeRound23FolderCardState(await cdp.evaluate(round23FolderCardStateExpression(selector)))
}

async function waitForRound23FolderCardMode(cdp, selector, expectedMode) {
  const deadline = Date.now() + 1000
  while (true) {
    const state = await readRound23FolderCardState(cdp, selector)
    if (!state.ok || state.mode === expectedMode) return state
    const remaining = deadline - Date.now()
    if (remaining <= 0) return state
    await sleep(Math.min(25, remaining))
  }
}

function evaluateRound23FolderWindowStateContract(before, after) {
  const beforeState = normalizeRound23FolderCardState(before)
  const afterState = normalizeRound23FolderCardState(after)
  if (!beforeState.ok || !afterState.ok) {
    return { ok: false, before: beforeState, after: afterState, reason: 'state-not-unique-and-valid' }
  }
  if (beforeState.mode !== afterState.mode) {
    return { ok: false, before: beforeState, after: afterState, reason: 'mode-changed' }
  }
  return { ok: true, before: beforeState, after: afterState, reason: null }
}

function round23ScrollMatrixOwnerScrollability(row) {
  const scrollHeight = row?.ownerScrollHeight
  const clientHeight = row?.ownerClientHeight
  const isDomScrollDimension = value => typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value)
  if (!isDomScrollDimension(scrollHeight) || !isDomScrollDimension(clientHeight) || scrollHeight < 0 || clientHeight <= 0 || scrollHeight < clientHeight) return { known: false, scrollable: null }
  return { known: true, scrollable: scrollHeight > clientHeight + 1 }
}

function round23ScrollMatrixWheelContract(row) {
  const scrollability = round23ScrollMatrixOwnerScrollability(row)
  if (!scrollability.known) return false
  const wheelCount = Number(row?.expectedOwnerWheelCount ?? row?.wheelDispatchCount)
  return scrollability.scrollable ? Number.isInteger(wheelCount) && wheelCount > 0 : wheelCount === 0
}

function evaluateRound23ScrollMatrixContract(rows) {
  const expected = ROUND23_SCROLL_MATRIX_PAGES.flatMap(page => ROUND23_SCROLL_MATRIX_VIEWPORTS.map(viewport => `${page.id}@${viewport}`))
  const input = Array.isArray(rows) ? rows : []
  const keys = input.map(row => row && typeof row.pageId === 'string' && Number.isInteger(row.viewport) ? `${row.pageId}@${row.viewport}` : 'invalid-row')
  const duplicates = [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index && key !== 'invalid-row'))]
  const unexpected = [...new Set(keys.filter(key => !expected.includes(key) && key !== 'invalid-row'))]
  const missing = expected.filter(key => !keys.includes(key))
  const matrixComplete = expected.length === input.length && missing.length === 0 && duplicates.length === 0 && unexpected.length === 0
  const wheelFailures = []
  const lastItemFailures = []
  const horizontalFailures = []
  const baseReasonsFor = row => {
    const descriptor = ROUND23_SCROLL_MATRIX_PAGES.find(page => page.id === row?.pageId)
    const reasons = []
    if (!descriptor || !ROUND23_SCROLL_MATRIX_VIEWPORTS.includes(row?.viewport)) reasons.push('unexpected-page-or-viewport')
    if (row?.routeReady !== true) reasons.push('route-not-ready')
    if (row?.ownerCount !== 1) reasons.push('scroll-owner-count-not-one')
    if (!descriptor || row?.ownerSelector !== descriptor.ownerSelector) reasons.push('scroll-owner-selector-mismatch')
    return reasons
  }
  const diagnosticEvidenceKnown = row => {
    const diagnostics = row?.lastItemDiagnostics
    const identity = diagnostics?.selected?.identity
    const containment = diagnostics?.fullContainment
    const failureEdges = diagnostics?.failureEdges
    const rectangleIsValid = evidence => evidence?.valid === true && evidence.rect &&
      ['left', 'top', 'right', 'bottom', 'width', 'height'].every(field => Number.isFinite(evidence.rect[field]))
    const expectedFailureEdges = ['top', 'bottom', 'left', 'right'].filter(edge => containment?.[edge] === false)
    const failureEdgesMatch = Array.isArray(failureEdges) && failureEdges.length === expectedFailureEdges.length &&
      expectedFailureEdges.every((edge, index) => failureEdges[index] === edge)
    return Boolean(
      diagnostics && diagnostics.stability?.stable === true &&
      Number.isSafeInteger(diagnostics.candidateCount) && diagnostics.candidateCount > 0 &&
      identity && typeof identity.kind === 'string' && identity.kind.length > 0 &&
      rectangleIsValid(diagnostics.ownerRect) && rectangleIsValid(diagnostics.targetRect) &&
      Number.isSafeInteger(diagnostics.ownerClientHeight) && diagnostics.ownerClientHeight > 0 &&
      diagnostics.ownerClientHeight === row?.ownerClientHeight &&
      diagnostics.pointerTarget?.known === true &&
      ['top', 'bottom', 'left', 'right'].every(edge => typeof containment?.[edge] === 'boolean') &&
      failureEdgesMatch && Array.isArray(diagnostics.failureReasons) &&
      typeof row?.lastItemVisible === 'boolean' && typeof row?.lastItemOperable === 'boolean' &&
      typeof row?.lastItemFullyContained === 'boolean'
    )
  }
  for (const [index, row] of input.entries()) {
    const key = keys[index]
    const baseReasons = baseReasonsFor(row)
    const wheelReasons = [...baseReasons]
    const lastItemReasons = [...baseReasons]
    const horizontalReasons = [...baseReasons]
    const scrollability = round23ScrollMatrixOwnerScrollability(row)
    if (!scrollability.known) wheelReasons.push('scroll-owner-geometry-unknown')
    if (scrollability.scrollable !== false && (!Number.isInteger(row?.wheelDispatchCount) || row.wheelDispatchCount < 1)) wheelReasons.push('physical-wheel-not-observed')
    if (scrollability.scrollable === true && (!Number.isFinite(row?.wheelStartTop) || !Number.isFinite(row?.wheelEndTop) || row.wheelEndTop <= row.wheelStartTop)) wheelReasons.push('wheel-made-no-progress')
    if (scrollability.scrollable === false && (!Number.isFinite(row?.wheelStartTop) || !Number.isFinite(row?.wheelEndTop) || row.wheelEndTop !== row.wheelStartTop)) wheelReasons.push('non-scrollable-owner-position-invalid')
    if (scrollability.scrollable === false && row?.wheelDispatchCount !== 0) wheelReasons.push('unexpected-wheel-for-non-scrollable-owner')
    if (!Number.isSafeInteger(row?.expectedOwnerWheelCount) || row.expectedOwnerWheelCount !== row?.wheelDispatchCount) wheelReasons.push('wheel-owner-observation-mismatch')
    if (row?.wheelReached !== true) wheelReasons.push('wheel-did-not-reach-end')
    if (!round23ScrollMatrixWheelContract(row)) wheelReasons.push('physical-wheel-contract-invalid')

    if (row?.wheelReached !== true) lastItemReasons.push('wheel-did-not-reach-end')
    if (!diagnosticEvidenceKnown(row)) lastItemReasons.push('last-item-diagnostics-unknown')
    if (row?.lastItemVisible !== true) lastItemReasons.push('last-item-not-visible')
    if (row?.lastItemOperable !== true) lastItemReasons.push('last-item-not-operable')
    if (row?.lastItemReachable !== true) lastItemReasons.push('last-item-not-reachable')
    const reportedLastItemFailures = row?.lastItemDiagnostics?.failureReasons
    if (Array.isArray(reportedLastItemFailures) && reportedLastItemFailures.length) {
      lastItemReasons.push(...reportedLastItemFailures.filter(reason => !String(reason).startsWith('last-item-outside-owner:')))
    }

    if (row?.horizontalDiagnostics?.known !== true) horizontalReasons.push('horizontal-geometry-unknown')
    if (row?.horizontalOverflow !== false) horizontalReasons.push('horizontal-overflow-or-unknown')
    if (!matrixComplete) {
      wheelReasons.push('scroll-matrix-incomplete')
      lastItemReasons.push('scroll-matrix-incomplete')
      horizontalReasons.push('scroll-matrix-incomplete')
    }
    if (wheelReasons.length) wheelFailures.push({ key, reasons: [...new Set(wheelReasons)] })
    if (lastItemReasons.length) lastItemFailures.push({ key, reasons: [...new Set(lastItemReasons)] })
    if (horizontalReasons.length) horizontalFailures.push({ key, reasons: [...new Set(horizontalReasons)] })
  }
  const wheel = { pass: matrixComplete && wheelFailures.length === 0, failures: wheelFailures }
  const lastItem = { pass: matrixComplete && lastItemFailures.length === 0, failures: lastItemFailures }
  const horizontal = { pass: matrixComplete && horizontalFailures.length === 0, failures: horizontalFailures }
  const mergedFailures = new Map()
  for (const [contract, contractFailures] of [['wheel', wheelFailures], ['last-item', lastItemFailures], ['horizontal', horizontalFailures]]) {
    for (const failure of contractFailures) {
      const existing = mergedFailures.get(failure.key) || { key: failure.key, reasons: [] }
      existing.reasons.push(...failure.reasons.map(reason => `${contract}:${reason}`))
      mergedFailures.set(failure.key, existing)
    }
  }
  return {
    pass: matrixComplete && wheel.pass && lastItem.pass && horizontal.pass,
    matrixComplete,
    expectedCount: expected.length,
    actualCount: input.length,
    missing,
    duplicates,
    unexpected,
    wheel,
    lastItem,
    horizontal,
    failures: [...mergedFailures.values()].map(failure => ({ ...failure, reasons: [...new Set(failure.reasons)] })),
  }
}

function evaluateRound23FolderPageReadiness(evidence, expected = {}) {
  const expectedFolderId = expected.folderId || 'r23root'
  const expectedPageId = expected.pageId || 'games'
  const expectedRoute = expected.route || `#/folder/${expectedFolderId}?pageId=${expectedPageId}`
  const reasons = []
  if (evidence?.route !== expectedRoute) reasons.push('route-mismatch')
  if (evidence?.folderId !== expectedFolderId) reasons.push('folder-identity-mismatch')
  if (evidence?.pageId !== expectedPageId) reasons.push('page-identity-mismatch')
  if (evidence?.pageVisible !== true) reasons.push('folder-page-not-visible')
  if (evidence?.preloadAvailable !== true) reasons.push('preload-unavailable')
  if (evidence?.loading !== false) reasons.push('still-loading-or-unknown')
  if (evidence?.errorVisible !== false) reasons.push('error-visible-or-unknown')
  if (evidence?.contentReady !== true) reasons.push('folder-content-not-ready')
  if (evidence?.contentName !== (expected.contentName || 'Round23 根文件夹')) reasons.push('folder-content-identity-mismatch')
  return { pass: reasons.length === 0, reasons }
}

function round23FolderTabRouteIdentity(route) {
  if (typeof route !== 'string') return null
  const match = route.match(/^#\/tab\/folder\/([^/?#]+)\?([^#]+)$/)
  if (!match) return null
  let folderId = null
  try { folderId = decodeURIComponent(match[1]) } catch (_) { return null }
  if (!folderId || folderId.includes('/')) return null
  const params = new URLSearchParams(match[2])
  const requiredKeys = ['pageId', 'tabId', 'opId', 'phase']
  const keys = [...params.keys()]
  if (keys.length !== requiredKeys.length || keys.some(key => !requiredKeys.includes(key))) return null
  if (requiredKeys.some(key => params.getAll(key).length !== 1)) return null
  const pageId = params.get('pageId')
  const tabId = params.get('tabId')
  const opIdText = params.get('opId')
  const phase = params.get('phase')
  if (!pageId || !tabId || !/^[1-9]\d*$/.test(opIdText || '') || !['activation', 'navigation'].includes(phase)) return null
  const opId = Number(opIdText)
  if (!Number.isSafeInteger(opId)) return null
  return { route, folderId, pageId, tabId, opId, phase }
}

function evaluateRound23FolderTabPageReadiness(evidence, expected = {}) {
  const expectedFolderId = expected.folderId || 'r23root'
  const expectedPageId = expected.pageId || 'games'
  const expectedTabId = expected.tabId
  const expectedOpId = expected.opId
  const expectedPhase = expected.phase || 'activation'
  const identity = round23FolderTabRouteIdentity(evidence?.route)
  const reasons = []
  if (!identity) reasons.push('folder-tab-route-identity-invalid')
  if (identity?.folderId !== expectedFolderId || evidence?.folderId !== expectedFolderId) reasons.push('folder-identity-mismatch')
  if (identity?.pageId !== expectedPageId || evidence?.pageId !== expectedPageId) reasons.push('page-identity-mismatch')
  if (typeof expectedTabId !== 'string' || !expectedTabId || identity?.tabId !== expectedTabId || evidence?.tabId !== expectedTabId) reasons.push('tab-identity-mismatch')
  if (!Number.isSafeInteger(expectedOpId) || expectedOpId < 1 || identity?.opId !== expectedOpId || evidence?.opId !== expectedOpId || evidence?.projectionOpId !== expectedOpId) reasons.push('operation-identity-mismatch')
  if (identity?.phase !== expectedPhase || evidence?.phase !== expectedPhase) reasons.push('tab-phase-mismatch')
  if (expected?.activeTabId !== expectedTabId) reasons.push('folder-tab-not-active-in-projection')
  if (expected?.activeSurfaceStatus !== 'confirmed') reasons.push('folder-tab-surface-not-confirmed')
  if (!expected?.mainTargetId || expected?.targetId !== expected.mainTargetId) reasons.push('folder-tab-not-in-main-renderer')
  if (!expected?.mainWindowId || expected?.windowId !== expected.mainWindowId) reasons.push('folder-tab-not-in-main-window')
  if (expected?.nativeWindowWitnessRequired === true) {
    if (evidence?.nativeWindowWitnessValid !== true) reasons.push('folder-tab-native-window-witness-invalid')
    if (evidence?.windowInstanceToken !== expected?.mainInstanceToken) reasons.push('folder-tab-native-window-instance-mismatch')
    if (evidence?.webContentsId !== expected?.mainWebContentsId) reasons.push('folder-tab-native-webcontents-mismatch')
  }
  if (evidence?.pageVisible !== true) reasons.push('folder-page-not-visible')
  if (evidence?.preloadAvailable !== true) reasons.push('preload-unavailable')
  if (evidence?.loading !== false) reasons.push('still-loading-or-unknown')
  if (evidence?.errorVisible !== false) reasons.push('error-visible-or-unknown')
  if (evidence?.breadcrumbVisible !== true) reasons.push('folder-breadcrumb-not-visible')
  if (evidence?.contentReady !== true) reasons.push('folder-content-not-ready')
  if (evidence?.contentName !== (expected.contentName || 'Round23 根文件夹')) reasons.push('folder-content-identity-mismatch')
  return { pass: reasons.length === 0, reasons }
}

function evaluateRound23FolderArtifactExecutionContract(evidence) {
  const expectedByPath = Object.freeze({
    'resource-library-folder-tree-context-tab': 'resource-library-folder-tab.png',
    'explicit-browser-window': 'resource-library-explicit-window.png',
    'explicit-browser-window-reopen': 'resource-library-explicit-window-reopen.png',
  })
  const executions = Array.isArray(evidence?.executions) ? evidence.executions : []
  const artifacts = Array.isArray(evidence?.artifacts) ? evidence.artifacts : []
  const reasons = []
  const seenPaths = new Set()
  const seenArtifacts = new Set()
  const satisfiedArtifactNames = []
  const executedNames = new Set()
  for (const execution of executions) {
    const expectedName = expectedByPath[execution?.path]
    if (!expectedName) { reasons.push(`unknown-execution-path:${String(execution?.path)}`); continue }
    if (seenPaths.has(execution.path)) reasons.push(`duplicate-execution-path:${execution.path}`)
    seenPaths.add(execution.path)
    if (execution.ready === true) {
      if (execution.artifactName !== expectedName) reasons.push(`ready-path-artifact-name-mismatch:${execution.path}`)
      else executedNames.add(expectedName)
    } else if (execution.artifactName !== null) {
      reasons.push(`unready-path-declared-artifact:${execution.path}`)
    }
  }
  for (const artifact of artifacts) {
    if (!Object.values(expectedByPath).includes(artifact?.name)) { reasons.push(`unexpected-folder-artifact:${String(artifact?.name)}`); continue }
    if (seenArtifacts.has(artifact.name)) reasons.push(`duplicate-folder-artifact:${artifact.name}`)
    seenArtifacts.add(artifact.name)
    if (!executedNames.has(artifact.name)) { reasons.push(`artifact-without-ready-execution:${artifact.name}`); continue }
    if (artifact.captured !== true || artifact.associationValid !== true) { reasons.push(`artifact-capture-invalid:${artifact.name}`); continue }
    satisfiedArtifactNames.push(artifact.name)
  }
  for (const name of executedNames) if (!seenArtifacts.has(name)) reasons.push(`ready-execution-artifact-missing:${name}`)
  return { pass: reasons.length === 0, satisfiedArtifactNames, reasons }
}

function evaluateRound23FolderTabRouteLifecycleContract(evidence) {
  const reasons = []
  const mainWindowId = evidence?.mainWindowId
  const mainTargetId = evidence?.mainTargetId
  const before = evidence?.before
  const opened = evidence?.open
  const secondOpened = evidence?.secondOpen
  const closed = evidence?.close
  const reopened = evidence?.reopen
  const nativeWindowWitnessRequired = evidence?.nativeWindowWitnessRequired === true
  const mainNativeWindowIdentity = evidence?.mainNativeWindowIdentity
  const hasId = value => typeof value === 'string' && value.trim().length > 0
  const isMainOnly = state => {
    if (!Array.isArray(state?.windowIds) || state.windowIds.length !== 1 || state.windowIds[0] !== mainWindowId) return false
    if (!nativeWindowWitnessRequired) return true
    const owner = state?.mainNativeWindowIdentity
    const identities = state?.windowIdentities
    return state?.nativeWindowWitnessComplete === true && owner?.role === 'main' && owner.windowId === mainWindowId &&
      owner.instanceToken === mainNativeWindowIdentity?.instanceToken && owner.webContentsId === mainNativeWindowIdentity?.webContentsId &&
      Array.isArray(identities) && identities.length === 1 && identities[0]?.windowId === mainWindowId && identities[0]?.instanceToken === mainNativeWindowIdentity?.instanceToken
  }
  const tabs = state => Array.isArray(state?.tabs) ? state.tabs : []
  const folderTabs = state => tabs(state).filter(tab => tab?.kind === 'folder-route' && tab?.route?.folderId === 'r23root' && tab?.route?.pageId === 'games')
  const baseTabs = tabs(before)
  const preservesBaseTabs = state => baseTabs.length > 0 && baseTabs.every(base => tabs(state).some(tab => tab?.id === base?.id && JSON.stringify({ kind: tab?.kind, isHome: tab?.isHome, route: tab?.route || null, title: tab?.title || null }) === JSON.stringify({ kind: base?.kind, isHome: base?.isHome, route: base?.route || null, title: base?.title || null })))
  const exactBaseTabs = state => tabs(state).length === baseTabs.length && preservesBaseTabs(state)
  const basePlusOneFolderTab = state => tabs(state).length === baseTabs.length + 1 && preservesBaseTabs(state)
  const basePlusTwoFolderTabs = state => tabs(state).length === baseTabs.length + 2 && preservesBaseTabs(state)
  const readyTarget = (state, tab) => {
    if (!state?.target || !tab) return false
    return evaluateRound23FolderTabPageReadiness(state.target, {
      folderId: 'r23root',
      pageId: 'games',
      tabId: tab.id,
      opId: state.projectionOpId,
      phase: 'activation',
      activeTabId: state.activeTabId,
      activeSurfaceStatus: state.activeSurfaceStatus,
      mainTargetId,
      targetId: state.target.targetId,
      mainWindowId,
      windowId: state.target.windowId,
      nativeWindowWitnessRequired,
      mainInstanceToken: mainNativeWindowIdentity?.instanceToken,
      mainWebContentsId: mainNativeWindowIdentity?.webContentsId,
    }).pass
  }
  const openAction = evaluateRound23FolderTreeContextTabAction(opened?.actionEvidence)
  const secondOpenAction = evaluateRound23FolderTreeContextTabAction(secondOpened?.actionEvidence)
  const reopenAction = evaluateRound23FolderTreeContextTabAction(reopened?.actionEvidence)
  if (!hasId(mainWindowId)) reasons.push('main-window-identity-missing')
  if (!hasId(mainTargetId)) reasons.push('main-renderer-identity-missing')
  if (nativeWindowWitnessRequired && (mainNativeWindowIdentity?.role !== 'main' || mainNativeWindowIdentity?.windowId !== mainWindowId || typeof mainNativeWindowIdentity?.instanceToken !== 'string' || !Number.isSafeInteger(mainNativeWindowIdentity?.webContentsId))) reasons.push('main-native-window-witness-missing')
  if (!before || !isMainOnly(before) || folderTabs(before).length !== 0) reasons.push('invalid-before-tab-or-window-baseline')
  if (!openAction.pass) reasons.push('folder-tab-open-not-explicit-tree-context-action')
  const openedTabs = folderTabs(opened)
  const firstTab = openedTabs.length === 1 ? openedTabs[0] : null
  if (opened?.invocationCount !== 1 || !firstTab || !basePlusOneFolderTab(opened) || !isMainOnly(opened) || opened.activeTabId !== firstTab?.id) reasons.push('folder-tab-open-not-exactly-one-in-main-window')
  if (!readyTarget(opened, firstTab)) reasons.push('folder-tab-open-page-not-ready')
  const secondTabs = folderTabs(secondOpened)
  const firstStillOpen = firstTab && secondTabs.some(tab => tab?.id === firstTab.id && JSON.stringify({ kind: tab?.kind, route: tab?.route || null, title: tab?.title || null }) === JSON.stringify({ kind: firstTab.kind, route: firstTab.route || null, title: firstTab.title || null }))
  const secondTab = secondTabs.find(tab => !openedTabs.some(openTab => openTab?.id === tab?.id)) || null
  const uniqueSecondOpenIds = secondTabs.length === 2 && new Set(secondTabs.map(tab => tab?.id)).size === 2
  if (secondOpened?.invocationCount !== 1 || !secondOpenAction.pass || !firstStillOpen || !secondTab || !uniqueSecondOpenIds || !basePlusTwoFolderTabs(secondOpened) || !isMainOnly(secondOpened) || secondOpened.activeTabId !== secondTab?.id) reasons.push('folder-tab-second-open-not-simultaneous-and-distinct')
  if (!readyTarget(secondOpened, secondTab)) reasons.push('folder-tab-second-open-page-not-ready')
  const afterFirstClose = closed?.afterFirstClose
  const remainingAfterFirstClose = folderTabs(afterFirstClose)
  if (closed?.invocationCount !== 2 || !firstTab || !secondTab || JSON.stringify(closed?.closedTabIds) !== JSON.stringify([firstTab.id, secondTab.id])) reasons.push('folder-tab-close-sequence-not-exact')
  if (!afterFirstClose || remainingAfterFirstClose.length !== 1 || remainingAfterFirstClose[0]?.id !== secondTab?.id || !basePlusOneFolderTab(afterFirstClose) || !isMainOnly(afterFirstClose) || afterFirstClose.activeTabId !== secondTab?.id) reasons.push('folder-tab-first-close-did-not-preserve-second')
  const closedTabs = folderTabs(closed)
  if (closedTabs.length !== 0 || !exactBaseTabs(closed) || !isMainOnly(closed) || closed?.activeTabId !== before?.activeTabId) reasons.push('folder-tab-close-not-exact-or-main-lost')
  if (!reopenAction.pass) reasons.push('folder-tab-reopen-not-explicit-tree-context-action')
  const reopenedTabs = folderTabs(reopened)
  const reopenedTab = reopenedTabs.length === 1 ? reopenedTabs[0] : null
  if (reopened?.invocationCount !== 1 || !reopenedTab || reopenedTab?.id === firstTab?.id || reopenedTab?.id === secondTab?.id || !basePlusOneFolderTab(reopened) || !isMainOnly(reopened) || reopened?.activeTabId !== reopenedTab?.id) reasons.push('folder-tab-reopen-not-exactly-one-in-main-window')
  if (!readyTarget(reopened, reopenedTab)) reasons.push('folder-tab-reopen-page-not-ready')
  return { pass: reasons.length === 0, reasons }
}

// Retained for the older source-only contract fixture; the physical runner uses the strict route lifecycle contract.
function evaluateRound23FolderTabLifecycleContract(evidence) {
  const reasons = []
  const mainWindowId = evidence?.mainWindowId
  const before = evidence?.before
  const opened = evidence?.open
  const closed = evidence?.close
  const reopened = evidence?.reopen
  const hasId = value => typeof value === 'string' && value.trim().length > 0
  const isMainOnly = state => Array.isArray(state?.windowIds) && state.windowIds.length === 1 && state.windowIds[0] === mainWindowId
  const tabs = state => Array.isArray(state?.tabs) ? state.tabs : []
  const folderTabs = state => tabs(state).filter(tab => tab?.kind === 'folder-route' && tab?.route?.folderId === 'r23root' && tab?.route?.pageId === 'games')
  const baseTabs = tabs(before)
  const preservesBaseTabs = state => baseTabs.length > 0 && baseTabs.every(base => tabs(state).some(tab => tab?.id === base?.id && JSON.stringify({ kind: tab?.kind, isHome: tab?.isHome, route: tab?.route || null, title: tab?.title || null }) === JSON.stringify({ kind: base?.kind, isHome: base?.isHome, route: base?.route || null, title: base?.title || null })))
  const exactBaseTabs = state => tabs(state).length === baseTabs.length && preservesBaseTabs(state)
  const basePlusOneFolderTab = state => tabs(state).length === baseTabs.length + 1 && preservesBaseTabs(state)
  const openAction = evaluateRound23FolderTreeContextTabAction(opened?.actionEvidence)
  const reopenAction = evaluateRound23FolderTreeContextTabAction(reopened?.actionEvidence)
  if (!hasId(mainWindowId)) reasons.push('main-window-identity-missing')
  if (!before || !isMainOnly(before) || folderTabs(before).length !== 0) reasons.push('invalid-before-tab-or-window-baseline')
  if (!openAction.pass) reasons.push('folder-tab-open-not-explicit-tree-context-action')
  const openedTabs = folderTabs(opened)
  const openTab = openedTabs.length === 1 ? openedTabs[0] : null
  if (opened?.invocationCount !== 1 || !openTab || !basePlusOneFolderTab(opened) || !isMainOnly(opened) || opened.activeTabId !== openTab?.id) reasons.push('folder-tab-open-not-exactly-one-in-main-window')
  if (!evaluateRound23FolderPageReadiness(opened?.target).pass) reasons.push('folder-tab-open-page-not-ready')
  const closedTabs = folderTabs(closed)
  if (closed?.invocationCount !== 1 || !openTab || closed?.closedTabId !== openTab.id || closedTabs.length !== 0 || !exactBaseTabs(closed) || !isMainOnly(closed) || closed?.activeTabId !== before?.activeTabId) reasons.push('folder-tab-close-not-exact-or-main-lost')
  if (!reopenAction.pass) reasons.push('folder-tab-reopen-not-explicit-tree-context-action')
  const reopenedTabs = folderTabs(reopened)
  const reopenedTab = reopenedTabs.length === 1 ? reopenedTabs[0] : null
  if (reopened?.invocationCount !== 1 || !reopenedTab || reopenedTab?.id === openTab?.id || !basePlusOneFolderTab(reopened) || !isMainOnly(reopened) || reopened?.activeTabId !== reopenedTab?.id) reasons.push('folder-tab-reopen-not-exactly-one-in-main-window')
  if (!evaluateRound23FolderPageReadiness(reopened?.target).pass) reasons.push('folder-tab-reopen-page-not-ready')
  return { pass: reasons.length === 0, reasons }
}

function evaluateRound23FolderTreeContextTabAction(evidence) {
  const reasons = []
  const expectedSource = 'resource-library-folder-tree-context-tab'
  const expectedMenuText = '在新标签页打开'
  const physicalInput = Array.isArray(evidence?.physicalInput) ? evidence.physicalInput : []
  const rightClick = physicalInput.find(input => input?.target === 'resource-library-folder-tree-row')
  const menuClick = physicalInput.find(input => input?.target === 'folder-tree-context-menu-item')
  const hasAcknowledgedEvent = (input, type) => Array.isArray(input?.events) && input.events.some(event => event?.type === type && event?.acknowledged === true)
  const menuText = Array.isArray(evidence?.menu?.text) ? evidence.menu.text : []
  if (evidence?.source !== expectedSource || evidence?.path !== expectedSource) reasons.push('source-or-path-is-not-explicit-folder-tree-context-tab')
  if (evidence?.routeBefore !== '#/games') reasons.push('folder-tree-context-tab-started-outside-games-route')
  if (evidence?.folderId !== 'r23root' || evidence?.rootRowSelector !== '.resource-library-folder-tree__row' || evidence?.rootRowTargetCount !== 1 || evidence?.rootRowName !== 'Round23 根文件夹' || evidence?.rootRowAriaLevel !== '1') reasons.push('root-folder-tree-row-not-unique-and-exact')
  if (rightClick?.button !== 'right' || rightClick?.clickCount !== 1 || !hasAcknowledgedEvent(rightClick, 'mousePressed') || !hasAcknowledgedEvent(rightClick, 'mouseReleased')) reasons.push('root-folder-tree-row-was-not-physically-right-clicked')
  if (evidence?.menu?.visible !== true || evidence?.menu?.rootCount !== 1 || !menuText.includes(expectedMenuText) || evidence?.menu?.exactTargetCount !== 1) reasons.push('folder-tree-context-menu-item-not-unique-and-observed')
  if (evidence?.menuItemClick?.text !== expectedMenuText || evidence?.menuItemClick?.targetCount !== 1 || menuClick?.button !== 'left' || menuClick?.clickCount !== 1 || !hasAcknowledgedEvent(menuClick, 'mousePressed') || !hasAcknowledgedEvent(menuClick, 'mouseReleased')) reasons.push('explicit-new-tab-menu-item-was-not-physically-selected')
  if (evidence?.invocationCount !== 1) reasons.push('explicit-folder-tree-context-tab-was-not-invoked-once')
  return { pass: reasons.length === 0, reasons }
}

function evaluateRound23ExplicitFolderWindowContract(evidence) {
  const reasons = []
  const mainWindowId = evidence?.mainWindowId
  const before = evidence?.before
  const opened = evidence?.open
  const closed = evidence?.close
  const reopened = evidence?.reopen
  const hasId = value => typeof value === 'string' && value.trim().length > 0
  const tabFingerprint = state => Array.isArray(state?.tabs) ? state.tabs.map(tab => ({ id: tab?.id, kind: tab?.kind || null, isHome: tab?.isHome === true, title: tab?.title || null, route: tab?.route || null })) : null
  const sameTabs = state => Array.isArray(tabFingerprint(state)) && Array.isArray(tabFingerprint(before)) && JSON.stringify(tabFingerprint(state)) === JSON.stringify(tabFingerprint(before))
  if (!hasId(mainWindowId) || !before || !Array.isArray(before.windowIds) || before.windowIds.length !== 1 || before.windowIds[0] !== mainWindowId || !Array.isArray(before.tabs)) reasons.push('invalid-explicit-window-baseline')
  const firstWindowId = opened?.target?.windowId
  if (opened?.invocationCount !== 1 || !hasId(firstWindowId) || firstWindowId === mainWindowId || !sameTabs(opened) || !Array.isArray(opened?.windowIds) || opened.windowIds.length !== 2 || !opened.windowIds.includes(mainWindowId) || !opened.windowIds.includes(firstWindowId)) reasons.push('explicit-window-open-not-independent-or-mutated-tabs')
  if (!evaluateRound23FolderPageReadiness(opened?.target).pass) reasons.push('explicit-window-page-not-ready')
  if (closed?.invocationCount !== 1 || closed?.closedWindowId !== firstWindowId || closed?.mainWindowAlive !== true || !sameTabs(closed) || !Array.isArray(closed?.windowIds) || closed.windowIds.length !== 1 || closed.windowIds[0] !== mainWindowId) reasons.push('explicit-window-close-not-independent')
  const secondWindowId = reopened?.target?.windowId
  const nativeWindowWitnessRequired = evidence?.nativeWindowWitnessRequired === true
  const reopenedInstanceIsDistinct = nativeWindowWitnessRequired
    ? reopened?.target?.nativeWindowWitnessValid === true && typeof reopened?.target?.windowInstanceToken === 'string' && reopened.target.windowInstanceToken !== opened?.target?.windowInstanceToken && reopened?.target?.webContentsId !== opened?.target?.webContentsId
    : secondWindowId !== firstWindowId
  if (reopened?.invocationCount !== 1 || !hasId(secondWindowId) || secondWindowId === mainWindowId || !reopenedInstanceIsDistinct || !sameTabs(reopened) || !Array.isArray(reopened?.windowIds) || reopened.windowIds.length !== 2 || !reopened.windowIds.includes(mainWindowId) || !reopened.windowIds.includes(secondWindowId)) reasons.push('explicit-window-reopen-not-independent-or-mutated-tabs')
  if (!evaluateRound23FolderPageReadiness(reopened?.target).pass) reasons.push('explicit-window-reopen-page-not-ready')
  const nativeWindowSequence = nativeWindowWitnessRequired
    ? evaluateRound23NativeWindowSequence(evidence.nativeWindowSequence)
    : { pass: true, reasons: [] }
  if (!nativeWindowSequence.pass) reasons.push(...nativeWindowSequence.reasons.map(reason => `explicit-window-${reason}`))
  return { pass: reasons.length === 0, reasons, nativeWindowSequence }
}

function evaluateRound23ResourceActionIsolationContract(evidence) {
  const failures = []
  const notVerified = []
  const owns = key => Object.prototype.hasOwnProperty.call(evidence || {}, key)
  const selection = evidence?.selection || {}
  const primary = evidence?.primaryAction || {}
  const location = evidence?.folderLocation || {}
  const folderTreeTab = evidence?.folderTreeContextTab || {}
  const inlineExpand = evidence?.inlineExpand || {}
  const explicit = evidence?.explicitWindow || {}
  const selectionWithoutWindowPass = selection.routeBefore === '#/games' && selection.routeAfter === '#/games' && typeof selection.selectedResourceId === 'string' && selection.selectedResourceId.length > 0 && selection.detailResourceId === selection.selectedResourceId && selection.detailVisible === true && selection.actionCount === 0 && selection.externalIoCalls === 0 && selection.folderOpenCount === 0 && selection.tabDelta === 0
  const selectionWindowEvidenceComplete = Number.isInteger(selection.windowDelta)
  const selectionPass = selectionWithoutWindowPass && selection.windowDelta === 0
  const selectionStatus = selectionPass
    ? 'PASS'
    : selectionWithoutWindowPass && !selectionWindowEvidenceComplete
      ? 'NOT VERIFIED'
      : 'FAIL'
  const selectionVerified = selectionStatus !== 'NOT VERIFIED'
  const primaryActionPass = primary.source === '.detail-actions button.btn-play' && primary.resourceId === 'game-r23-01' && primary.invocationCount === 1 && primary.completionCount === 1 && primary.clickCount === 1 && primary.guardBlocked === true && primary.launchSideEffects === 0 && primary.externalIoCalls === 0 && primary.duplicateEffects === 0
  const folderLocationPass = location.source === 'resource-library-context-folder-crumb' && location.folderId === 'r23root' && location.invocationCount === 1 && location.targetReady === true && typeof location.targetId === 'string' && location.targetId.length > 0 && location.windowDelta === 1 && location.tabDelta === 0
  const folderTreeContextTabPass = folderTreeTab.source === 'resource-library-folder-tree-context-tab' && folderTreeTab.path === 'resource-library-folder-tree-context-tab' && folderTreeTab.folderId === 'r23root' && folderTreeTab.invocationCount === 1 && folderTreeTab.targetReady === true && typeof folderTreeTab.tabId === 'string' && folderTreeTab.tabId.length > 0 && folderTreeTab.windowDelta === 0 && folderTreeTab.tabDelta === 1
  const inlineExpandPass = inlineExpand.source === 'resource-library-folder-card-inline-expand' && inlineExpand.folderId === 'r23child' && inlineExpand.invocationCount === 1 && inlineExpand.targetReady === true && inlineExpand.routeBefore === '#/games' && inlineExpand.routeAfter === '#/games' && inlineExpand.windowDelta === 0 && inlineExpand.tabDelta === 0
  const inlineStateWithoutWindowProof = inlineExpand.source === 'resource-library-folder-card-inline-expand' && inlineExpand.folderId === 'r23child' && inlineExpand.invocationCount === 1 && inlineExpand.targetReady === true && inlineExpand.routeBefore === '#/games' && inlineExpand.routeAfter === '#/games' && inlineExpand.windowDelta === null && inlineExpand.tabDelta === 0
  const inlineExpandStatus = inlineExpandPass ? 'PASS' : inlineStateWithoutWindowProof ? 'NOT VERIFIED' : 'FAIL'
  const explicitWindowPass = explicit.source === 'resource-library-folder-tree-window-button' && explicit.folderId === 'r23root' && explicit.invocationCount === 1 && explicit.targetReady === true && typeof explicit.targetId === 'string' && explicit.targetId.length > 0 && explicit.windowDelta === 1 && explicit.tabDelta === 0
  if (owns('selection') && selectionStatus === 'FAIL') failures.push('selection-is-not-side-effect-free')
  if (owns('selection') && selectionStatus === 'NOT VERIFIED') notVerified.push('selection-window-evidence-incomplete')
  if (owns('primaryAction') && !primaryActionPass) failures.push('primary-action-is-not-an-exactly-once-guarded-action')
  if (owns('folderLocation') && !folderLocationPass) failures.push('folder-location-action-is-not-exactly-once')
  if (owns('folderTreeContextTab') && !folderTreeContextTabPass) failures.push('folder-tree-context-tab-is-not-exactly-once')
  if (owns('inlineExpand') && inlineExpandStatus === 'FAIL') failures.push('ordinary-folder-card-inline-expand-changed-tab-or-window-state')
  if (owns('inlineExpand') && inlineExpandStatus === 'NOT VERIFIED') notVerified.push('inline-expand-window-evidence-incomplete')
  if (owns('explicitWindow') && !explicitWindowPass) failures.push('explicit-window-action-is-not-independent')
  if (owns('folderLocation') && owns('explicitWindow') && folderLocationPass && explicitWindowPass && location.targetId === explicit.targetId) failures.push('folder-location-and-explicit-window-share-target')
  const status = failures.length > 0 ? 'FAIL' : notVerified.length > 0 ? 'NOT VERIFIED' : 'PASS'
  return { pass: status === 'PASS', status, selectionPass, selectionStatus, selectionVerified, primaryActionPass, folderLocationPass, folderTreeContextTabPass, inlineExpandPass, inlineExpandStatus, explicitWindowPass, failures, notVerified }
}

function round23InlineTabProjectionDelta(beforeTabs, afterTabs) {
  if (!Array.isArray(beforeTabs) || !Array.isArray(afterTabs)) return null
  const routeIdentity = route => {
    if (route === null) return JSON.stringify(['null'])
    if (typeof route === 'string') return route.trim().length > 0 ? JSON.stringify(['string', route]) : null
    if (!route || typeof route !== 'object' || Array.isArray(route)) return null
    try {
      const prototype = Object.getPrototypeOf(route)
      const keys = Object.keys(route).sort()
      if ((prototype !== Object.prototype && prototype !== null) || keys.length !== 2 || keys[0] !== 'folderId' || keys[1] !== 'pageId') return null
      if (typeof route.folderId !== 'string' || route.folderId.trim().length === 0 || typeof route.pageId !== 'string' || route.pageId.trim().length === 0) return null
      return JSON.stringify(['folder-route', route.folderId, route.pageId])
    } catch (_) {
      return null
    }
  }
  const identities = tabs => {
    const keys = tabs.map(tab => {
      if (typeof tab?.id !== 'string' || tab.id.length === 0 || typeof tab?.kind !== 'string' || tab.kind.length === 0) return null
      const route = routeIdentity(tab.route)
      if (route === null) return null
      return JSON.stringify([tab.id, tab.kind, route])
    })
    return keys.some(key => key === null) || new Set(keys).size !== keys.length ? null : new Set(keys)
  }
  const before = identities(beforeTabs)
  const after = identities(afterTabs)
  if (!before || !after) return null
  const added = [...after].filter(key => !before.has(key)).length
  const removed = [...before].filter(key => !after.has(key)).length
  if (added === 0 && removed === 0) return 0
  return added > 0 ? added : -removed
}

function round23FolderPageReadinessExpression() {
  return `(() => {
    const page = document.querySelector('.folder-window-page')
    const rect = page?.getBoundingClientRect()
    const route = location.hash
    const match = route.match(/^#\\/folder\\/([^?]+)\\?pageId=([^&]+)$/)
    const contentName = page?.querySelector('.grm-desktop-folder-breadcrumb__current[aria-current="location"]')?.textContent?.trim() || ''
    return {
      route,
      pageVisible: !!page && !!rect && rect.width > 0 && rect.height > 0 && getComputedStyle(page).display !== 'none' && getComputedStyle(page).visibility !== 'hidden',
      preloadAvailable: typeof window.electronAPI?.folderGet === 'function' && typeof window.electronAPI?.folderTreeChildren === 'function',
      loading: !!page?.querySelector('.loading-hint'),
      errorVisible: !!page?.querySelector('[role="alert"]'),
      folderId: match?.[1] || null,
      pageId: match?.[2] || null,
      contentReady: !!page?.querySelector('.generic-resource-view') && !!page?.querySelector('.resource-content'),
      contentName,
    }
  })()`
}

function round23FolderTabPageReadinessExpression() {
  return `(() => {
    const page = document.querySelector('.folder-window-page')
    const rect = page?.getBoundingClientRect()
    const route = location.hash
    const match = route.match(/^#\\/tab\\/folder\\/([^/?#]+)\\?([^#]+)$/)
    const params = match ? new URLSearchParams(match[2]) : new URLSearchParams()
    const breadcrumb = page?.querySelector('.grm-desktop-folder-breadcrumb__current[aria-current="location"]')
    const breadcrumbRect = breadcrumb?.getBoundingClientRect()
    const breadcrumbStyle = breadcrumb ? getComputedStyle(breadcrumb) : null
    let folderId = null
    try { folderId = match ? decodeURIComponent(match[1]) : null } catch (_) {}
    const api = window.electronAPI
    return {
      route,
      pageVisible: !!page && !!rect && rect.width > 0 && rect.height > 0 && getComputedStyle(page).display !== 'none' && getComputedStyle(page).visibility !== 'hidden',
      preloadAvailable: typeof api?.folderGet === 'function' && typeof api?.folderTreeChildren === 'function' && typeof api?.tabGetAll === 'function' && typeof api?.tabRouteReady === 'function',
      loading: !!page?.querySelector('.loading-hint'),
      errorVisible: !!page?.querySelector('[role="alert"]') || !!document.querySelector('.grm-tab-surface-error[role="alert"]'),
      folderId,
      pageId: params.get('pageId'),
      tabId: params.get('tabId'),
      opId: Number(params.get('opId')),
      phase: params.get('phase'),
      breadcrumbVisible: !!breadcrumb && !!breadcrumbRect && breadcrumbRect.width > 0 && breadcrumbRect.height > 0 && breadcrumbStyle?.display !== 'none' && breadcrumbStyle?.visibility !== 'hidden',
      contentReady: !!page?.querySelector('.generic-resource-view') && !!page?.querySelector('.resource-content'),
      contentName: breadcrumb?.textContent?.trim() || '',
    }
  })()`
}

async function readRound23TabProjection(cdp) {
  return cdp.evaluate(`(async () => {
    const api = window.electronAPI
    if (typeof api?.tabGetAll !== 'function') return { success: false, reason: 'tabGetAll-unavailable', tabs: [], activeTabId: null, opId: null, activeSurfaceStatus: null }
    const result = await api.tabGetAll()
    return { success: result?.success === true, reason: result?.success === true ? null : (result?.error || 'tabGetAll-failed'), tabs: Array.isArray(result?.tabs) ? result.tabs : [], activeTabId: typeof result?.activeTabId === 'string' ? result.activeTabId : null, opId: Number.isSafeInteger(result?.opId) ? result.opId : null, activeSurfaceStatus: typeof result?.activeSurfaceStatus === 'string' ? result.activeSurfaceStatus : null }
  })()`)
}

async function readRound23BrowserWindowId(cdp, targetId) {
  if (typeof targetId !== 'string' || targetId.length === 0) return { ok: false, windowId: null, reason: 'target-id-missing' }
  try {
    const result = await cdp.send('Browser.getWindowForTarget', { targetId })
    const windowId = result?.windowId
    return Number.isInteger(windowId) ? { ok: true, windowId: String(windowId), rawWindowId: windowId } : { ok: false, windowId: null, reason: 'window-id-missing', result }
  } catch (error) {
    return { ok: false, windowId: null, reason: error?.message || String(error) }
  }
}

async function readRound23WindowIds(cdp, targets, origin) {
  const relevant = Array.isArray(targets) ? targets.filter(target => target?.type === 'page' && typeof target.url === 'string' && target.url.startsWith(origin)) : []
  const observed = []
  const failures = []
  for (const target of relevant) {
    const result = await readRound23BrowserWindowId(cdp, target.id)
    if (result.ok) observed.push({ targetId: target.id, url: target.url, windowId: result.windowId })
    else failures.push({ targetId: target.id, url: target.url, reason: result.reason })
  }
  return { complete: failures.length === 0, ids: [...new Set(observed.map(item => item.windowId))].sort(), observed, failures }
}

function normalizeRound23NativeWindowId(value) {
  if (Number.isSafeInteger(value) && value > 0) return String(value)
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) return value
  return null
}

function evaluateRound23NativeWindowWitness(response, expectedChallenge, expectedRole) {
  const reasons = []
  const allowedKeys = ['ok', 'challenge', 'webContentsId', 'role', 'windowId', 'instanceToken', 'windows']
  if (!response || typeof response !== 'object' || Array.isArray(response)) return { pass: false, reasons: ['witness-response-missing'], identity: null }
  let keys
  try { keys = Object.keys(response).sort() } catch (_) { return { pass: false, reasons: ['witness-response-unreadable'], identity: null } }
  if (keys.length !== allowedKeys.length || keys.some((key, index) => key !== [...allowedKeys].sort()[index])) reasons.push('witness-response-fields-invalid')
  if (response.ok !== true) reasons.push('witness-not-authorized-or-unavailable')
  if (typeof expectedChallenge !== 'string' || expectedChallenge.length === 0 || response.challenge !== expectedChallenge) reasons.push('witness-challenge-mismatch')
  if (!['main', 'folder'].includes(expectedRole) || response.role !== expectedRole) reasons.push('witness-role-mismatch')
  if (!Number.isSafeInteger(response.webContentsId) || response.webContentsId < 1) reasons.push('witness-webcontents-id-invalid')
  const windowId = normalizeRound23NativeWindowId(response.windowId)
  if (!windowId) reasons.push('witness-owner-window-id-invalid')
  if (typeof response.instanceToken !== 'string' || response.instanceToken.length === 0) reasons.push('witness-owner-instance-token-invalid')

  const windows = Array.isArray(response.windows) ? response.windows : []
  if (windows.length === 0) reasons.push('witness-window-set-empty')
  const normalizedWindows = []
  const windowIds = new Set()
  const instanceTokens = new Set()
  for (const item of windows) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { reasons.push('witness-window-member-invalid'); continue }
    let itemKeys
    try { itemKeys = Object.keys(item).sort() } catch (_) { reasons.push('witness-window-member-invalid'); continue }
    if (itemKeys.length !== 2 || itemKeys[0] !== 'instanceToken' || itemKeys[1] !== 'windowId') { reasons.push('witness-window-member-fields-invalid'); continue }
    const itemWindowId = normalizeRound23NativeWindowId(item.windowId)
    if (!itemWindowId) { reasons.push('witness-window-member-id-invalid'); continue }
    if (typeof item.instanceToken !== 'string' || item.instanceToken.length === 0) { reasons.push('witness-window-member-token-invalid'); continue }
    if (windowIds.has(itemWindowId)) reasons.push('witness-window-id-duplicate')
    if (instanceTokens.has(item.instanceToken)) reasons.push('witness-window-instance-token-duplicate')
    windowIds.add(itemWindowId)
    instanceTokens.add(item.instanceToken)
    normalizedWindows.push({ windowId: itemWindowId, instanceToken: item.instanceToken })
  }
  const ownerMatches = normalizedWindows.filter(item => item.windowId === windowId && item.instanceToken === response.instanceToken)
  if (ownerMatches.length !== 1) reasons.push('witness-owner-not-in-complete-window-set')
  if (normalizedWindows.length !== windows.length) reasons.push('witness-window-set-incomplete')

  const identity = reasons.length === 0 ? {
    challenge: response.challenge,
    role: response.role,
    webContentsId: response.webContentsId,
    windowId,
    instanceToken: response.instanceToken,
    windows: normalizedWindows.sort((left, right) => Number(left.windowId) - Number(right.windowId)),
  } : null
  return { pass: reasons.length === 0, reasons: [...new Set(reasons)], identity }
}

function evaluateRound23NativeWindowWitnessCheckStatus(witnesses) {
  const results = (Array.isArray(witnesses) ? witnesses : [witnesses]).filter(witness => witness && witness.complete !== true)
  if (results.length === 0) return null
  return results.some(witness => witness.responseObserved === true) ? 'FAIL' : 'NOT VERIFIED'
}

async function readRound23NativeWindowWitness(cdp, target, expectedRole, options = {}) {
  const listTargets = options.listCdpTargets || listCdpTargets
  const targetId = target?.id
  const targetUrl = target?.url
  const socketUrl = target?.webSocketDebuggerUrl
  const challenge = typeof options.challenge === 'string' && options.challenge.length > 0
    ? options.challenge
    : crypto.randomUUID()
  const fail = reason => ({ complete: false, responseObserved: false, reason, reasons: [reason], targetId: typeof targetId === 'string' ? targetId : null, challenge, expectedRole, identity: null })
  if (typeof targetId !== 'string' || targetId.length === 0 || target?.type !== 'page' || typeof targetUrl !== 'string' || typeof socketUrl !== 'string' || socketUrl.length === 0) return fail('target-identity-invalid')
  const targetStillCurrent = async () => {
    const targets = await listTargets(options.debugPort)
    if (!Array.isArray(targets)) return false
    const matching = targets.filter(item => item?.id === targetId && item?.type === 'page')
    return matching.length === 1 && matching[0].url === targetUrl && matching[0].webSocketDebuggerUrl === socketUrl
  }
  try {
    if (!(await targetStillCurrent())) return fail('target-not-current-before-witness')
  } catch (_) {
    return fail('target-inspection-failed-before-witness')
  }

  let response
  const expression = `(async () => { const api = window.electronAPI; const witness = api && api.round23NativeWindowWitness; if (typeof witness !== 'function') return null; return await witness(${JSON.stringify(challenge)}); })()`
  try {
    if (!cdp || typeof cdp.evaluate !== 'function') return fail('target-runtime-unavailable')
    response = await cdp.evaluate(expression)
  } catch (_) {
    return fail('target-witness-evaluation-failed')
  }

  try {
    if (!(await targetStillCurrent())) return fail('target-changed-during-witness')
  } catch (_) {
    return fail('target-inspection-failed-after-witness')
  }

  let responseObserved = false
  try { responseObserved = !!response && typeof response === 'object' && !Array.isArray(response) && response.ok === true } catch (_) {}
  const assessment = evaluateRound23NativeWindowWitness(response, challenge, expectedRole)
  if (!assessment.pass) return { ...fail(assessment.reasons[0] || 'witness-assessment-failed'), responseObserved, reasons: assessment.reasons, targetEvaluationCount: 1 }
  return {
    complete: true,
    responseObserved: true,
    reason: null,
    reasons: [],
    targetId,
    targetEvaluationCount: 1,
    ...assessment.identity,
    identity: assessment.identity,
  }
}

async function readRound23WindowIdentitiesFromTarget(cdp, target, expectedRole, options = {}) {
  const witness = await readRound23NativeWindowWitness(cdp, target, expectedRole, options)
  if (!witness.complete) return {
    complete: false,
    ids: [],
    identities: [],
    observed: [witness],
    failures: [{ targetId: witness.targetId, reason: witness.reason }],
    witness,
  }
  const identities = witness.windows
  return {
    complete: true,
    ids: identities.map(item => item.windowId).sort(),
    identities,
    observed: [witness],
    failures: [],
    witness,
  }
}

function evaluateRound23NativeWindowSequence(evidence) {
  const reasons = []
  const main = evidence?.main
  const first = evidence?.open?.owner
  const reopened = evidence?.reopen?.owner
  const isIdentity = item => item && normalizeRound23NativeWindowId(item.windowId) !== null && typeof item.instanceToken === 'string' && item.instanceToken.length > 0 && Number.isSafeInteger(item.webContentsId) && item.webContentsId > 0
  const isWindowPair = item => item && normalizeRound23NativeWindowId(item.windowId) !== null && typeof item.instanceToken === 'string' && item.instanceToken.length > 0
  const identityKey = item => `${normalizeRound23NativeWindowId(item?.windowId)}:${item?.instanceToken}`
  const validSet = set => Array.isArray(set) && set.length > 0 && set.every(isWindowPair) && new Set(set.map(item => normalizeRound23NativeWindowId(item.windowId))).size === set.length && new Set(set.map(item => item.instanceToken)).size === set.length
  const sameSet = (actual, expected) => validSet(actual) && validSet(expected) && actual.length === expected.length && actual.every(item => expected.some(other => identityKey(other) === identityKey(item)))
  if (!isIdentity(main) || main.role !== 'main' || typeof main.targetId !== 'string' || main.targetId.length === 0) reasons.push('main-target-witness-invalid')
  const mainOnly = isIdentity(main) ? [{ windowId: normalizeRound23NativeWindowId(main.windowId), instanceToken: main.instanceToken, webContentsId: main.webContentsId, role: 'main' }] : []
  const firstSet = [...mainOnly, ...(isIdentity(first) ? [first] : [])]
  const reopenedSet = [...mainOnly, ...(isIdentity(reopened) ? [reopened] : [])]
  if (!sameSet(evidence?.before, mainOnly) || !sameSet(evidence?.close, mainOnly)) reasons.push('main-window-set-did-not-return-to-baseline')
  if (!isIdentity(first) || first.role !== 'folder' || first.webContentsId === main?.webContentsId || first.windowId === main?.windowId || typeof evidence?.open?.targetId !== 'string' || evidence.open.targetId === main?.targetId) reasons.push('first-folder-target-not-independent')
  if (evidence?.open?.witnessValid !== true) reasons.push('first-folder-target-witness-not-bound-to-main-window-set')
  if (!sameSet(evidence?.open?.windows, firstSet)) reasons.push('first-folder-window-set-incomplete-or-inconsistent')
  if (!isIdentity(reopened) || reopened.role !== 'folder' || reopened.webContentsId === main?.webContentsId || reopened.windowId === main?.windowId || typeof evidence?.reopen?.targetId !== 'string' || evidence.reopen.targetId === main?.targetId) reasons.push('reopened-folder-target-not-independent')
  if (evidence?.reopen?.witnessValid !== true) reasons.push('reopened-folder-target-witness-not-bound-to-main-window-set')
  if (!sameSet(evidence?.reopen?.windows, reopenedSet)) reasons.push('reopened-folder-window-set-incomplete-or-inconsistent')
  if (isIdentity(first) && isIdentity(reopened)) {
    if (identityKey(first) === identityKey(reopened) || first.instanceToken === reopened.instanceToken || first.webContentsId === reopened.webContentsId) reasons.push('reopened-folder-instance-was-reused')
    if (evidence?.open?.targetId === evidence?.reopen?.targetId) reasons.push('reopened-folder-target-was-reused')
  }
  return { pass: reasons.length === 0, reasons }
}

async function readRound23ActionSurfaceSnapshot(cdp, browserCdp, debugPort, mainPageUrl, listTargets, options = {}) {
  const targets = await listTargets(debugPort)
  const projection = await readRound23TabProjection(cdp)
  const windows = await readRound23WindowIds(browserCdp, targets, new URL(mainPageUrl).origin)
  const log = options.externalIoAdapter ? readRound23ExternalActionLog(options.tempRoot) : null
  const externalIoCalls = log && log.exists && Array.isArray(log.records) && Array.isArray(log.invalidLines) && log.invalidLines.length === 0
    ? log.records.filter(record => record?.called === true).length
    : null
  return { route: await cdp.evaluate('location.hash'), projection, windowIds: windows.complete ? windows.ids : [], windowEvidence: windows, targetIds: targets.filter(target => target?.type === 'page' && typeof target.url === 'string' && target.url.startsWith(new URL(mainPageUrl).origin)).map(target => target.id).sort(), externalIoCalls }
}

function parseArgs(argv) {
  const args = { acceptBase: DEFAULT_ACCEPT_BASE, keep: false, selfTests: [], help: false, ipcDenialDiagnostic: false, compileOnly: false }
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i]
    if (item === '--accept-dir' && argv[i + 1]) args.acceptBase = argv[++i]
    else if (item.startsWith('--accept-dir=')) args.acceptBase = item.slice('--accept-dir='.length)
    else if (item === '--compile-only') args.compileOnly = true
    else if (item === '--keep') args.keep = true
    else if (item === '--ipc-denial-diagnostic') args.ipcDenialDiagnostic = true
    else if (item === '--self-test-normal') args.selfTests.push('normal')
    else if (item === '--self-test-failure-propagation') args.selfTests.push('failure-propagation')
    else if (item === '--self-test-missing-required') args.selfTests.push('missing-required')
    else if (item === '--self-test-duplicate-check') args.selfTests.push('duplicate-check')
    else if (item === '--self-test-unknown-check') args.selfTests.push('unknown-check')
    else if (item === '--self-test-missing-artifact') args.selfTests.push('missing-artifact')
    else if (item === '--self-test-zero-artifact') args.selfTests.push('zero-artifact')
    else if (item === '--self-test-old-artifact') args.selfTests.push('old-artifact')
    else if (item === '--self-test-hash-mismatch') args.selfTests.push('hash-mismatch')
    else if (item === '--self-test-stale-artifact') args.selfTests.push('stale-artifact')
    else if (item === '--self-test-old-current-artifact') args.selfTests.push('old-current-artifact')
    else if (item === '--self-test-wrong-artifact-association') args.selfTests.push('wrong-artifact-association')
    else if (item === '--self-test-same-artifact-path') args.selfTests.push('same-artifact-path')
    else if (item === '--self-test-formal-contract') args.selfTests.push('formal-contract')
    else if (item === '--self-test-fatal') args.selfTests.push('fatal')
    else if (item === '--self-test-cleanup-failure') args.selfTests.push('cleanup-failure')
    else if (item === '--self-test-phase-throw') args.selfTests.push('phase-throw')
    else if (item === '--self-test-io-throw') args.selfTests.push('io-throw')
    else if (item === '--self-test-connect-failure') args.selfTests.push('connect-failure')
    else if (item === '--self-test-runtime-enable-failure') args.selfTests.push('runtime-enable-failure')
    else if (item === '--self-test-manifest-failure') args.selfTests.push('manifest-failure')
    else if (item === '--self-test-manifest-rename-failure') args.selfTests.push('manifest-rename-failure')
    else if (item === '--self-test-root-missing') args.selfTests.push('root-missing')
    else if (item === '--self-test-owner-cleanup-failure') args.selfTests.push('owner-cleanup-failure')
    else if (item === '--self-test-delete-failure') args.selfTests.push('delete-failure')
    else if (item === '--self-test-cdp-close-failure') args.selfTests.push('cdp-close-failure')
    else if (item === '--self-test-port-stuck') args.selfTests.push('port-stuck')
    else if (item === '--self-test-port-order') args.selfTests.push('port-order')
    else if (item === '--self-test-bad-800-mask') args.selfTests.push('bad-800-mask')
    else if (item === '--self-test-false-expression') args.selfTests.push('false-expression')
    else if (item === '--self-test-wrong-negative-cause') args.selfTests.push('wrong-negative-cause')
    else if (item === '--self-test-cause-mismatch') args.selfTests.push('cause-mismatch')
    else if (item === '--self-test-late-safety-read') args.selfTests.push('late-safety-read')
    else if (item === '--self-test-expand-no-state-change') args.selfTests.push('expand-no-state-change')
    else if (item === '--self-test-expand-route-change') args.selfTests.push('expand-route-change')
    else if (item === '--self-test-expand-launches-window') args.selfTests.push('expand-launches-window')
    else if (item === '--self-test-expand-duplicate-action') args.selfTests.push('expand-duplicate-action')
    else if (item === '--self-test-expression-guard') args.selfTests.push('expression-guard')
    else if (item === '--self-test-exact-target') args.selfTests.push('exact-target')
    else if (item === '--self-test-seed-write-failure') args.selfTests.push('seed-write-failure')
    else if (item === '--self-test-all') args.selfTests.push('all')
    else if (item === '--help' || item === '-h') args.help = true
  }
  if (!path.isAbsolute(args.acceptBase)) args.acceptBase = path.resolve(ROOT, args.acceptBase)
  return args
}

function printHelp() {
  console.log('usage: node scripts/round23-resource-accept.cjs [--accept-dir <base>] [--keep]')
  console.log('       node scripts/round23-resource-accept.cjs --compile-only')
  console.log('       node scripts/round23-resource-accept.cjs --ipc-denial-diagnostic [--accept-dir <base>] [--keep]')
  console.log('       node scripts/round23-resource-accept.cjs --self-test-normal')
  console.log('       node scripts/round23-resource-accept.cjs --self-test-failure-propagation')
  console.log('       node scripts/round23-resource-accept.cjs --self-test-formal-contract')
  console.log('       node scripts/round23-resource-accept.cjs --self-test-phase-throw --self-test-io-throw')
  console.log('       node scripts/round23-resource-accept.cjs --self-test-connect-failure --self-test-runtime-enable-failure --self-test-delete-failure')
  console.log('       node scripts/round23-resource-accept.cjs --self-test-manifest-failure --self-test-manifest-rename-failure')
  console.log('       node scripts/round23-resource-accept.cjs --self-test-false-expression --self-test-wrong-negative-cause --self-test-late-safety-read')
  console.log('       node scripts/round23-resource-accept.cjs --self-test-cause-mismatch')
  console.log('       node scripts/round23-resource-accept.cjs --self-test-exact-target')
  console.log('       node scripts/round23-resource-accept.cjs --self-test-all')
}

function buildPreloadBaseline() {
  const sourcePath = path.join(ROOT, 'electron', 'preload.js')
  const manifestPath = path.join(ROOT, 'scripts', 'preload-semantic-contract.json')
  let contractVersion = null
  try {
    const source = fs.readFileSync(sourcePath, 'utf8')
    const manifestText = fs.readFileSync(manifestPath, 'utf8')
    const manifest = JSON.parse(manifestText)
    const manifestVersion = manifest && typeof manifest === 'object' && !Array.isArray(manifest)
      ? manifest.schemaVersion
      : null
    contractVersion = typeof manifestVersion === 'number' ? manifestVersion : null
    const { analyzePreloadSemantics } = require('./preload-semantic-contract.cjs')
    const semantic = analyzePreloadSemantics(source, manifest)
    const semanticErrors = Array.isArray(semantic && semantic.errors)
      ? semantic.errors.map(error => String(error))
      : []
    const expectedKeys = Array.isArray(semantic && semantic.expectedKeys)
      ? [...semantic.expectedKeys]
      : []
    const expectedKeysValid = expectedKeys.length > 0 &&
      expectedKeys.every(key => typeof key === 'string' && key.length > 0) &&
      new Set(expectedKeys).size === expectedKeys.length &&
      !expectedKeys.includes(ROUND23_NATIVE_WINDOW_WITNESS_API_KEY)
    if (contractVersion !== 1 && semanticErrors.length === 0) semanticErrors.push('MANIFEST_VERSION: unsupported preload contract version')
    if (!expectedKeysValid && semanticErrors.length === 0) semanticErrors.push('EXPECTED_KEYS: manifest did not produce a complete default key list')
    if ((!semantic || semantic.ok !== true) && semanticErrors.length === 0) semanticErrors.push('PRELOAD_SEMANTICS: source did not match the explicit manifest')
    if ((!semantic || semantic.noEagerInvoke !== true) && semanticErrors.length === 0) semanticErrors.push('NO_EAGER_INVOKE: source did not pass the inert-call contract')
    const semanticValid = Boolean(
      semantic &&
      semantic.ok === true &&
      semantic.noEagerInvoke === true &&
      contractVersion === 1 &&
      expectedKeysValid &&
      semanticErrors.length === 0
    )
    return {
      sourcePath,
      manifestPath,
      contractVersion,
      semanticValid,
      semanticErrors: Object.freeze(semanticErrors),
      noEagerInvoke: semanticValid && semantic.noEagerInvoke === true,
      keys: Object.freeze(semanticValid ? expectedKeys : []),
    }
  } catch (error) {
    const message = error && typeof error.message === 'string' ? error.message : String(error)
    return {
      sourcePath,
      manifestPath,
      contractVersion,
      semanticValid: false,
      semanticErrors: Object.freeze(['PRELOAD_BASELINE: ' + message]),
      noEagerInvoke: false,
      keys: Object.freeze([]),
    }
  }
}

function assessPreloadSecurity(baseline, runtimeKeys, expectedDiagnosticKeys = []) {
  const { assessRuntimeKeys } = require('./preload-semantic-contract.cjs')
  const isBaselineObject = Boolean(baseline && typeof baseline === 'object' && !Array.isArray(baseline))
  const baselineKeys = isBaselineObject && Array.isArray(baseline.keys) ? [...baseline.keys] : []
  const semanticErrors = isBaselineObject && Array.isArray(baseline.semanticErrors)
    ? [...baseline.semanticErrors].map(error => String(error))
    : []
  const contractVersion = isBaselineObject ? baseline.contractVersion : null
  const semanticValid = isBaselineObject && baseline.semanticValid === true
  const noEagerInvoke = isBaselineObject && baseline.noEagerInvoke === true
  const semanticErrorsValid = isBaselineObject &&
    Array.isArray(baseline.semanticErrors) &&
    baseline.semanticErrors.length === 0
  const fixedPathsValid = isBaselineObject &&
    baseline.sourcePath === path.join(ROOT, 'electron', 'preload.js') &&
    baseline.manifestPath === path.join(ROOT, 'scripts', 'preload-semantic-contract.json')
  const baselineKeysValid = baselineKeys.length > 0 &&
    baselineKeys.every(key => typeof key === 'string' && key.length > 0) &&
    new Set(baselineKeys).size === baselineKeys.length &&
    !baselineKeys.includes(ROUND23_NATIVE_WINDOW_WITNESS_API_KEY)
  const baselineValid = contractVersion === 1 &&
    semanticValid &&
    semanticErrorsValid &&
    noEagerInvoke &&
    fixedPathsValid &&
    baselineKeysValid
  const runtimeKeysValid = Array.isArray(runtimeKeys) && runtimeKeys.every(key => typeof key === 'string')
  const allowedDiagnosticKeys = Array.isArray(expectedDiagnosticKeys) ? [...expectedDiagnosticKeys] : []
  const diagnosticAllowlistValid = Array.isArray(expectedDiagnosticKeys) &&
    expectedDiagnosticKeys.length <= 1 &&
    expectedDiagnosticKeys.every(key => key === ROUND23_NATIVE_WINDOW_WITNESS_API_KEY)
  const safeDiagnosticKeys = diagnosticAllowlistValid ? allowedDiagnosticKeys : []
  const runtimeAssessment = assessRuntimeKeys(baselineKeys, runtimeKeys, safeDiagnosticKeys)
  const missingKeys = Array.isArray(runtimeAssessment.missingKeys) ? [...runtimeAssessment.missingKeys] : []
  const extraKeys = Array.isArray(runtimeAssessment.extraKeys) ? [...runtimeAssessment.extraKeys] : []
  const duplicateKeys = Array.isArray(runtimeAssessment.duplicateKeys) ? [...runtimeAssessment.duplicateKeys] : []
  const unexpectedExtraKeys = Array.isArray(runtimeAssessment.unexpectedExtraKeys)
    ? [...runtimeAssessment.unexpectedExtraKeys]
    : []
  const diagnosticKeyCount = runtimeKeysValid
    ? runtimeKeys.filter(key => key === ROUND23_NATIVE_WINDOW_WITNESS_API_KEY).length
    : null
  const diagnosticOptedIn = diagnosticAllowlistValid &&
    allowedDiagnosticKeys.length === 1 &&
    allowedDiagnosticKeys[0] === ROUND23_NATIVE_WINDOW_WITNESS_API_KEY
  const diagnosticKeysPresent = diagnosticAllowlistValid &&
    (diagnosticOptedIn ? diagnosticKeyCount === 1 : diagnosticKeyCount === 0)
  if (diagnosticOptedIn && diagnosticKeyCount === 0 && !missingKeys.includes(ROUND23_NATIVE_WINDOW_WITNESS_API_KEY)) {
    missingKeys.push(ROUND23_NATIVE_WINDOW_WITNESS_API_KEY)
  }
  const securityValid = baselineValid &&
    runtimeKeysValid &&
    diagnosticAllowlistValid &&
    runtimeAssessment.ok === true &&
    diagnosticKeysPresent
  return {
    contractVersion,
    semanticValid,
    semanticErrors,
    noEagerInvoke,
    baselineValid,
    semanticErrorsValid,
    fixedPathsValid,
    runtimeKeysValid,
    diagnosticAllowlistValid,
    allowedDiagnosticKeys,
    missingKeys,
    extraKeys,
    unexpectedExtraKeys,
    duplicateKeys,
    diagnosticKeyCount,
    diagnosticKeysPresent,
    keySetMatches: securityValid,
    noIpcWidening: securityValid,
  }
}

function createRecorder(outputDir, options = {}) {
  const runId = options.runId || crypto.randomUUID()
  const expectedPhases = options.expectedPhases || EXPECTED_PHASES
  const requiredChecksByPhase = options.requiredChecksByPhase || REQUIRED_CHECKS_BY_PHASE
  const requiredArtifacts = options.requiredArtifacts || REQUIRED_ARTIFACTS
  const expectedCheckCount = Object.values(requiredChecksByPhase).reduce((total, checks) => total + checks.length, 0)
  const results = {
    version: RECORDER_VERSION,
    info: { runId, generatedAt: nowIso(), runStartedMs: Date.now() },
    phases: [],
    artifacts: [],
    screenshotAssociations: [],
    blockers: [],
    summary: null,
  }
  const artifactRegistry = new Map()
  const artifactPathRegistry = new Map()
  const outputRoot = path.resolve(outputDir)
  let finalizeCalls = 0

  function setInfo(key, value) { results.info[key] = value }
  function addBlocker(value) { results.blockers.push(String(value)) }
  function phase(name, executions = 1) {
    if (!expectedPhases.includes(name)) throw new Error(`unknown phase: ${name}`)
    if (results.phases.some(item => item.name === name)) throw new Error(`phase already executed: ${name}`)
    if (executions !== 0 && executions !== 1) throw new TypeError(`phase ${name} executions must be 0 or 1`)
    const current = { name, executions, status: executions === 1 ? 'EXECUTED' : 'NOT VERIFIED', startedAt: nowIso(), checks: [], info: {} }
    results.phases.push(current)
    console.log(`[accept] START phase=${name}`)
    return {
      check(id, detail, pass, evidence) {
        if (arguments.length !== 4) throw new TypeError(`check(${name}) requires (id, detail, pass, evidence)`)
        if (typeof id !== 'string' || id.trim().length === 0) throw new TypeError(`check(${name}) id must be a non-empty string`)
        if (typeof detail !== 'string' || detail.trim().length === 0) throw new TypeError(`check(${name}) detail must be a non-empty string`)
        if (typeof pass !== 'boolean') throw new TypeError(`check(${name}/${id}) pass must be boolean`)
        if (evidence === undefined) throw new TypeError(`check(${name}/${id}) evidence is required`)
        const normalizedEvidence = evidence === undefined ? null : evidence
        const status = normalizedEvidence && typeof normalizedEvidence === 'object' && normalizedEvidence.status
          ? normalizedEvidence.status
          : pass === true ? 'PASS' : 'FAIL'
        if (!['PASS', 'FAIL', 'NOT VERIFIED'].includes(status)) throw new TypeError(`check(${name}/${id}) invalid acceptance status: ${status}`)
        current.checks.push({ id, detail: safeString(detail), pass: pass === true, status, evidence: normalizedEvidence })
      },
      info(key, value) { current.info[key] = value },
    }
  }
  function reserveArtifact(name, filePath, association = null) {
    const normalized = path.resolve(filePath)
    if (artifactRegistry.has(name)) throw new Error(`artifact already reserved: ${name}`)
    if (fs.existsSync(normalized)) throw new Error(`refusing to adopt pre-existing artifact: ${normalized}`)
    const entry = { name, path: normalized, size: 0, sha256: null, mtimeMs: null, runId, recordedAt: nowIso(), recordedAtMs: Date.now(), association, reservationToken: crypto.randomUUID(), createdToken: null, createdAtMs: null }
    artifactRegistry.set(name, entry)
    artifactPathRegistry.set(normalized, name)
    results.artifacts = [...artifactRegistry.values()]
    if (association) results.screenshotAssociations.push({ name, ...association, runId })
    return entry
  }
  function recordArtifact(name, filePath, artifactRunId = runId, association = null, createdToken = null) {
    const normalized = path.resolve(filePath)
    const entry = artifactRegistry.get(name) || reserveArtifact(name, normalized, association)
    if (entry.path !== normalized) throw new Error(`artifact path changed: ${name}`)
    entry.runId = artifactRunId
    if (association) entry.association = association
    entry.createdToken = createdToken || entry.createdToken || crypto.randomUUID()
    entry.createdAtMs = Date.now()
    try {
      const stat = fs.statSync(normalized)
      entry.size = stat.size
      entry.sha256 = sha256File(normalized)
      entry.mtimeMs = stat.mtimeMs
    } catch (_) {}
    results.artifacts = [...artifactRegistry.values()]
    if (entry.association && !results.screenshotAssociations.some(item => item.name === name)) results.screenshotAssociations.push({ name, ...entry.association, runId: entry.runId })
    return entry
  }
  function setCleanup(value) { results.info.cleanup = value }
  function finalize() {
    finalizeCalls += 1
    if (finalizeCalls !== 1) throw new Error('recorder.finalize() may run exactly once')
    const actualPhaseNames = results.phases.map(item => item.name)
    const duplicatePhases = [...new Set(actualPhaseNames.filter((name, index) => actualPhaseNames.indexOf(name) !== index))]
    const missingPhases = expectedPhases.filter(name => !actualPhaseNames.includes(name))
    const unknownPhases = actualPhaseNames.filter(name => !expectedPhases.includes(name))
    const zeroCheckPhases = results.phases.filter(item => item.checks.length === 0).map(item => item.name)
    const invalidPhaseExecutions = results.phases.filter(item => item.executions === 0 && item.checks.some(check => check.status !== 'NOT VERIFIED' || check.evidence?.executions !== 0)).map(item => item.name)
    const duplicateChecks = {}
    const unexpectedCheckIds = {}
    const missingChecks = {}
    const failedChecksList = []
    let totalChecks = 0
    let passedChecks = 0
    for (const current of results.phases) {
      const seen = new Set()
      const duplicates = []
      const allowed = new Set(requiredChecksByPhase[current.name] || [])
      const unexpected = []
      for (const check of current.checks) {
        totalChecks += 1
        if (check.pass) passedChecks += 1
        else failedChecksList.push({ phase: current.name, id: check.id, detail: check.detail, evidence: check.evidence })
        if (seen.has(check.id) && !duplicates.includes(check.id)) duplicates.push(check.id)
        seen.add(check.id)
        if (!allowed.has(check.id)) unexpected.push(check.id)
      }
      if (duplicates.length) duplicateChecks[current.name] = duplicates
      if (unexpected.length) unexpectedCheckIds[current.name] = unexpected
      const present = new Set(current.checks.map(check => check.id))
      const missing = (requiredChecksByPhase[current.name] || []).filter(id => !present.has(id))
      if (missing.length) missingChecks[current.name] = missing
    }
    const invalidArtifacts = []
    const artifactPaths = new Map()
    for (const name of requiredArtifacts) {
      const entry = artifactRegistry.get(name)
      if (!entry) { invalidArtifacts.push({ name, reason: 'missing-record' }); continue }
      const priorName = artifactPaths.get(entry.path)
      if (priorName) invalidArtifacts.push({ name, reason: 'duplicate-artifact-path', path: entry.path, priorName })
      else artifactPaths.set(entry.path, name)
      if (entry.runId !== runId) { invalidArtifacts.push({ name, reason: 'old-run-id', runId: entry.runId }); continue }
      const relative = path.relative(outputRoot, entry.path)
      if (relative.startsWith('..') || path.isAbsolute(relative)) { invalidArtifacts.push({ name, reason: 'outside-run-directory', path: entry.path }); continue }
      let stat = null
      try { stat = fs.statSync(entry.path) } catch (_) {}
       if (!entry.createdToken || !entry.createdAtMs || entry.createdAtMs < results.info.runStartedMs) { invalidArtifacts.push({ name, reason: 'missing-creation-token', createdToken: entry.createdToken, createdAtMs: entry.createdAtMs }); continue }
       if (!stat || !stat.isFile() || stat.size <= 0) { invalidArtifacts.push({ name, reason: 'missing-or-zero-byte', size: entry.size }); continue }
      if (stat.mtimeMs < results.info.runStartedMs - ARTIFACT_MTIME_SKEW_MS) { invalidArtifacts.push({ name, reason: 'stale-file-mtime', mtimeMs: stat.mtimeMs, runStartedMs: results.info.runStartedMs, allowedSkewMs: ARTIFACT_MTIME_SKEW_MS }); continue }
      if (entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) { invalidArtifacts.push({ name, reason: 'recorded-file-metadata-changed', recorded: { size: entry.size, mtimeMs: entry.mtimeMs }, actual: { size: stat.size, mtimeMs: stat.mtimeMs } }); continue }
      const actualHash = sha256File(entry.path)
      if (!actualHash) { invalidArtifacts.push({ name, reason: 'missing-hash' }); continue }
      if (actualHash !== entry.sha256) { invalidArtifacts.push({ name, reason: 'hash-mismatch', recorded: entry.sha256, actual: actualHash }); continue }
      if (!entry.association || ARTIFACT_ASSOCIATION_FIELDS.some(field => typeof entry.association[field] !== 'string' || entry.association[field].trim().length === 0)) {
        invalidArtifacts.push({ name, reason: 'missing-association', association: entry.association }); continue
      }
      const requiredAssociation = REQUIRED_ARTIFACT_ASSOCIATIONS[name]
      if (!requiredAssociation || requiredAssociation.phase !== entry.association.phase || requiredAssociation.check !== entry.association.check || requiredAssociation.route !== entry.association.route || requiredAssociation.behavior !== entry.association.behavior || (requiredAssociation.viewport instanceof RegExp ? !requiredAssociation.viewport.test(entry.association.viewport) : requiredAssociation.viewport !== entry.association.viewport)) {
        invalidArtifacts.push({ name, reason: 'association-does-not-match-authoritative-map', expected: requiredAssociation, actual: entry.association }); continue
      }
      const associatedPhase = results.phases.find(item => item.name === entry.association.phase)
       if (!associatedPhase || associatedPhase.executions !== 1 || !associatedPhase.checks.some(check => check.id === entry.association.check)) invalidArtifacts.push({ name, reason: 'association-check-not-executed', association: entry.association })
    }
    const hashes = new Map()
    for (const entry of artifactRegistry.values()) {
      if (!entry.sha256) continue
      const prior = hashes.get(entry.sha256)
      if (prior) invalidArtifacts.push({ name: entry.name, reason: 'duplicate-artifact-hash', hash: entry.sha256, priorName: prior })
      else hashes.set(entry.sha256, entry.name)
    }
    const cleanup = results.info.cleanup || {}
    const cleanupOk = cleanup.ok === true
    const fatalError = results.info.fatalError || ''
    const success = !fatalError &&
      duplicatePhases.length === 0 && unknownPhases.length === 0 && missingPhases.length === 0 &&
      zeroCheckPhases.length === 0 && Object.keys(missingChecks).length === 0 &&
      Object.keys(duplicateChecks).length === 0 && Object.keys(unexpectedCheckIds).length === 0 &&
      invalidPhaseExecutions.length === 0 && totalChecks === expectedCheckCount && failedChecksList.length === 0 && invalidArtifacts.length === 0 && cleanupOk
    results.summary = {
      expectedPhases: [...expectedPhases],
      runId,
      actualPhases: actualPhaseNames,
      phaseExecutions: Object.fromEntries(results.phases.map(item => [item.name, item.executions])),
      duplicatePhases,
      unknownPhases,
      missingPhases,
      zeroCheckPhases,
      invalidPhaseExecutions,
      expectedCheckCount,
      totalChecks,
      passedChecks,
      failedChecks: failedChecksList.length,
      failedChecksList,
      missingChecks,
      duplicateChecks,
      unexpectedCheckIds,
      requiredArtifacts: [...requiredArtifacts],
      invalidArtifacts,
      cleanupOk,
      finalizeCalls,
      fatalError,
      success,
      finalizedAt: nowIso(),
    }
    return results.summary
  }
  function persistFinalManifest(options = {}) {
    fs.mkdirSync(outputDir, { recursive: true })
    const resultPath = path.join(outputDir, 'results.json')
    const tempPath = `${resultPath}.tmp-${process.pid}-${crypto.randomUUID()}`
    if (options.fail) throw new Error('synthetic atomic manifest write failure')
    const io = options.io || {}
    ;(io.writeFile || fs.writeFileSync)(tempPath, JSON.stringify(results, null, 2), 'utf8')
    ;(io.rename || fs.renameSync)(tempPath, resultPath)
    results.info.manifestPath = resultPath
    results.info.manifestPersisted = true
    return resultPath
  }
  function save() { return persistFinalManifest() }
  function reserveRequiredArtifacts() {
    for (const name of requiredArtifacts) {
      const expected = REQUIRED_ARTIFACT_ASSOCIATIONS[name]
      reserveArtifact(name, path.join(outputRoot, name), expected)
    }
  }
  return { runId, results, phase, setInfo, addBlocker, recordArtifact, reserveArtifact, reserveRequiredArtifacts, setCleanup, finalize, save, persistFinalManifest }
}

function writeSelfTestArtifacts(recorder, outputDir, scenario) {
  let sharedPath = null
  for (const name of REQUIRED_ARTIFACTS) {
    const expected = REQUIRED_ARTIFACT_ASSOCIATIONS[name]
    recorder.reserveArtifact(name, scenario === 'same-artifact-path' ? path.join(outputDir, 'same-artifact.png') : path.join(outputDir, name), {
      phase: expected.phase,
      check: expected.check,
      viewport: expected.viewport instanceof RegExp ? '1440x900' : expected.viewport,
      route: expected.route,
      behavior: expected.behavior,
    })
  }
  for (const name of REQUIRED_ARTIFACTS) {
    if (scenario === 'missing-artifact' && name === REQUIRED_ARTIFACTS[0]) continue
    const filePath = scenario === 'same-artifact-path'
      ? (sharedPath || (sharedPath = path.join(outputDir, 'same-artifact.png')))
      : path.join(outputDir, name)
    const content = scenario === 'zero-artifact' && name === REQUIRED_ARTIFACTS[0]
      ? Buffer.alloc(0)
      : Buffer.from(`round23-self-test-png-placeholder:${name}`, 'utf8')
    if (!fs.existsSync(filePath) || scenario !== 'same-artifact-path') fs.writeFileSync(filePath, content)
    if ((scenario === 'stale-artifact' || scenario === 'old-current-artifact') && name === REQUIRED_ARTIFACTS[0]) {
      const old = new Date('2020-01-01T00:00:00.000Z')
      const currentButOld = scenario === 'old-current-artifact' ? new Date(Date.now() - 1005) : old
      fs.utimesSync(filePath, currentButOld, currentButOld)
    } else {
      const current = new Date(Math.max(Date.now(), recorder.results.info.runStartedMs + 1))
      fs.utimesSync(filePath, current, current)
    }
    const expected = REQUIRED_ARTIFACT_ASSOCIATIONS[name]
    const association = {
      phase: expected.phase,
      check: expected.check,
      viewport: expected.viewport instanceof RegExp ? '1440x900' : expected.viewport,
      route: expected.route,
      behavior: expected.behavior,
    }
    if (scenario === 'wrong-artifact-association' && name === REQUIRED_ARTIFACTS[0]) association.check = 'wrong-check'
    if (!(scenario === 'missing-artifact' && name === REQUIRED_ARTIFACTS[0])) {
      recorder.recordArtifact(name, filePath, scenario === 'old-artifact' && name === REQUIRED_ARTIFACTS[0] ? 'previous-run-id' : recorder.runId, association)
    }
  }
}

function matchesRecorderNegative(scenario, summary) {
  if (!RECORDER_NEGATIVE_SCENARIOS.includes(scenario) || !summary || summary.success !== false || summary.finalizeCalls !== 1) return false
  const allPhasesExecuted = summary.actualPhases?.length === EXPECTED_PHASES.length && EXPECTED_PHASES.every(name => summary.phaseExecutions?.[name] === 1)
  const failedIds = summary.failedChecksList?.map(check => check.id) || []
  const invalidReasons = summary.invalidArtifacts?.map(item => item.reason) || []
  if (scenario === 'failure-propagation') return allPhasesExecuted && summary.totalChecks === 64 && summary.failedChecks === 1 && failedIds.length === 1 && failedIds[0] === 'last-item-reachable' && summary.cleanupOk === true
  if (scenario === 'missing-required') return allPhasesExecuted && summary.missingChecks?.['resource-library-entry-and-routes']?.includes('ten-type-routes') && summary.totalChecks === 63 && summary.cleanupOk === true
  if (scenario === 'duplicate-check') return allPhasesExecuted && summary.duplicateChecks?.['keyboard-and-responsive-geometry']?.includes('real-tab-count-recorded') && summary.totalChecks === 65 && summary.cleanupOk === true
  if (scenario === 'unknown-check') return allPhasesExecuted && summary.unexpectedCheckIds?.['keyboard-and-responsive-geometry']?.includes('not-in-contract') && summary.totalChecks === 65 && summary.cleanupOk === true
  if (scenario === 'missing-artifact') return allPhasesExecuted && invalidReasons.includes('missing-creation-token') && summary.cleanupOk === true
  if (scenario === 'zero-artifact') return allPhasesExecuted && invalidReasons.includes('missing-or-zero-byte') && summary.cleanupOk === true
  if (scenario === 'old-artifact') return allPhasesExecuted && invalidReasons.includes('old-run-id') && summary.cleanupOk === true
  if (scenario === 'old-current-artifact' || scenario === 'stale-artifact') return allPhasesExecuted && invalidReasons.includes('stale-file-mtime') && summary.cleanupOk === true
  if (scenario === 'hash-mismatch') return allPhasesExecuted && invalidReasons.includes('recorded-file-metadata-changed') && summary.cleanupOk === true
  if (scenario === 'wrong-artifact-association') return allPhasesExecuted && invalidReasons.includes('association-does-not-match-authoritative-map') && summary.cleanupOk === true
  if (scenario === 'same-artifact-path') return allPhasesExecuted && invalidReasons.includes('duplicate-artifact-path') && summary.cleanupOk === true
  if (scenario === 'fatal') return allPhasesExecuted && summary.fatalError === 'synthetic fatal' && summary.failedChecks === 0 && summary.cleanupOk === true
  if (scenario === 'cleanup-failure') return allPhasesExecuted && summary.cleanupOk === false && summary.failedChecks === 0 && summary.fatalError === ''
  return false
}

function recordBlockedChecks(recorder, phaseName, reason) {
  const phase = recorder.phase(phaseName, 0)
  const evidence = { status: 'NOT VERIFIED', reason, executions: 0, syntheticIo: false }
  for (const checkId of REQUIRED_CHECKS_BY_PHASE[phaseName]) {
    phase.check(checkId, `NOT VERIFIED: ${reason}`, false, { ...evidence, checkId })
  }
  return phase
}

function recordMissingChecksForExecutedPhases(recorder, reason) {
  for (const current of recorder.results.phases) {
    const present = new Set(current.checks.map(check => check.id))
    for (const checkId of REQUIRED_CHECKS_BY_PHASE[current.name] || []) {
      if (present.has(checkId)) continue
      current.checks.push({ id: checkId, detail: `NOT VERIFIED: ${reason}`, pass: false, status: 'NOT VERIFIED', evidence: { status: 'NOT VERIFIED', reason, executions: current.executions, syntheticIo: false, checkId } })
    }
  }
}

function validateRunnerCheckCallContract() {
  const ts = require('typescript')
  const source = fs.readFileSync(__filename, 'utf8')
  const file = ts.createSourceFile(__filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const failures = []
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'check') {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1
      const lineText = source.split(/\r?\n/)[line - 1] || ''
      const preceding = source.slice(Math.max(0, node.getFullStart() - 160), node.getStart(file))
      const intentionalNegative = /contract-negative-check-call/.test(lineText) || /contract-negative-check-call/.test(preceding)
      if (!intentionalNegative && node.arguments.length !== 4) failures.push({ line, reason: 'argument-count', count: node.arguments.length })
      const detailLooksString = node.arguments[1] && (ts.isStringLiteralLike(node.arguments[1]) || node.arguments[1].kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral || node.arguments[1].kind === ts.SyntaxKind.TemplateExpression)
      const passLooksString = node.arguments[2] && (ts.isStringLiteralLike(node.arguments[2]) || node.arguments[2].kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral || node.arguments[2].kind === ts.SyntaxKind.TemplateExpression)
      if (!intentionalNegative && node.arguments.length === 4 && ((node.arguments[1] && (node.arguments[1].kind === ts.SyntaxKind.TrueKeyword || node.arguments[1].kind === ts.SyntaxKind.FalseKeyword)) || (!detailLooksString && passLooksString))) {
        failures.push({ line, reason: 'detail-pass-order' })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return { ok: failures.length === 0, failures, parser: `typescript-${ts.version}` }
}

async function createSyntheticCdp(fixtureGetter, scenario, role = 'main', sharedWorld = null, onWindowClose = null, options = {}) {
  const { Window } = await import('happy-dom')
  const initialHash = options.initialHash || (role === 'folder' ? '#/folder/r23root?pageId=games' : '#/resource-library')
  const world = sharedWorld || { hash: initialHash, width: 1440, listMode: 'grid', aggregatePage: 0, search: false, rootExpanded: false, childExpanded: false, breadcrumb: 'page', context: false, selected: 'available', menu: false, leftOpen: true, folderOpen: false, primaryEvents: [], expandEvents: [], actionEvents: [], tab: 0, screenshotCount: 0, closed: false, scrollTop: 0, revealed: new Set() }
  const domWindow = new Window({ width: world.width, height: 900 })
  const document = domWindow.document
  const preloadKeys = buildPreloadBaseline().keys
  const canonical = type => ({ game: 'games', manga: 'manga', 'single-image': 'singleImage', movie: 'video', animation: 'videoFolder', novel: 'novel', website: 'website', audio: 'audio', software: 'software', other: 'other' }[type] || type)
  const fixtureItems = () => {
    const fixture = fixtureGetter() || { byPage: {} }
    return Object.values(fixture.byPage).flat().map(item => ({ id: item.id, type: canonical(item.resourceType), name: item.name }))
  }
  const mainLocation = {
    get hash() { return world.hash },
    get href() { return `http://localhost:5173${world.hash}` },
    set hash(value) {
      if (String(value) === world.hash) return
      world.hash = String(value)
      world.aggregatePage = 0
      world.context = false
      world.menu = false
      if (world.hash === '#/games') { world.rootExpanded = false; world.childExpanded = false; world.scrollTop = 0; world.revealed = new Set() }
      render()
    },
  }
  const electronAPI = Object.fromEntries(preloadKeys.map(key => [key, () => undefined]))
  electronAPI.getSaveDataDirectory = () => cdp.__root || null
  electronAPI.sqliteGetPageData = async pageId => fixtureGetter()?.byPage?.[pageId] || []
  const sandboxWindow = {
    document,
    location: mainLocation,
    electronAPI,
    close: () => { world.closed = true; if (onWindowClose) onWindowClose() },
  }
  Object.defineProperties(sandboxWindow, {
    top: { configurable: true, get: () => sandboxWindow },
    parent: { configurable: true, get: () => sandboxWindow },
  })
  Object.defineProperties(document, {
    documentURI: { configurable: true, get: () => mainLocation.href },
    readyState: { configurable: true, get: () => 'complete' },
  })
  Object.defineProperty(sandboxWindow, 'innerWidth', { configurable: true, get: () => world.width })
  Object.defineProperty(sandboxWindow, 'innerHeight', { configurable: true, get: () => 900 })
  const computedStyle = element => ({ display: element?.__hidden ? 'none' : 'block', visibility: element?.__hidden ? 'hidden' : 'visible', overflow: element?.classList?.contains('resource-content') ? 'auto' : 'visible', overflowX: 'visible', overflowY: element?.classList?.contains('resource-content') ? 'auto' : 'visible', outline: '2px solid rgb(50, 120, 220)', outlineStyle: 'solid', outlineWidth: '2px', boxShadow: 'none' })
  const sandbox = { window: sandboxWindow, document, location: mainLocation, getComputedStyle: computedStyle, MutationObserver: domWindow.MutationObserver, MouseEvent: domWindow.MouseEvent, KeyboardEvent: domWindow.KeyboardEvent, CustomEvent: domWindow.CustomEvent, requestAnimationFrame: callback => setTimeout(callback, 0), setTimeout, clearTimeout, URL, Buffer, console, Promise, Array, JSON, Number, String, Boolean, Math, Date, Set, Map }
  Object.defineProperty(sandbox, 'innerWidth', { configurable: true, get: () => world.width })
  Object.defineProperty(sandbox, 'innerHeight', { configurable: true, get: () => 900 })
  Object.defineProperty(document.documentElement, 'scrollWidth', { configurable: true, get: () => world.width })
  const rectFor = (element, index = 0) => {
    const classes = element.classList
    let x = 20; let y = 20; let w = 120; let h = 40
    if (classes.contains('resource-content')) { x = 0; y = 0; w = Math.max(600, world.width - 400); h = 500 }
    else if (classes.contains('resource-collection__item')) { x = 300; y = index === 33 ? 420 : 20 + (index * 50) - world.scrollTop; w = 240; h = 80 }
    else if (classes.contains('media-card')) { const itemIndex = Number(element.dataset.index || 0); x = 300; y = world.revealed.has(element.dataset.resourceId) ? 220 : 20 + itemIndex * 50 - world.scrollTop; w = 240; h = 80 }
    else if (classes.contains('media-title')) { const card = rectFor(element.closest('.media-card')); x = card.x + 8; y = card.y + 48; w = card.w - 16; h = 24 }
    else if (classes.contains('app-page-header__title')) { x = 1000; y = 80; w = 200; h = 28 }
    else if (classes.contains('folder-card')) { x = 650; y = (element.getAttribute('aria-label') === 'Round23 子文件夹' ? 420 : 300) - world.scrollTop; w = 240; h = 100 }
    else if (classes.contains('folder-card-name')) { const item = element.closest('.resource-collection__item'); const index = Array.from(document.querySelectorAll('.resource-collection__item')).indexOf(item); const rect = rectFor(item, index); x = rect.x + 8; y = rect.y + 20; w = rect.w - 16; h = 24 }
    else if (classes.contains('resource-library-folder-tree__row')) { x = 0; y = 80 + Number(element.dataset.level || 1) * 34; w = 280; h = 30 }
    else if (classes.contains('resource-library-folder-tree__window-btn')) { x = 200; y = 80 + Number(element.parentElement?.dataset.level || 1) * 34; w = 80; h = 24 }
    else if (classes.contains('resource-library-folder-tree__chevron')) { x = 8; y = 80 + Number(element.parentElement?.dataset.level || 1) * 34; w = 24; h = 24 }
    else if (classes.contains('resource-context-panel') || classes.contains('adaptive-workspace-shell__panel--right')) { x = world.width === 800 ? 600 : world.width === 1100 ? 700 : 1040; y = 0; w = world.width === 800 ? 200 : 400; h = 500 }
    else if (classes.contains('detail-tag-clickable')) { x = (world.width === 800 ? 600 : world.width === 1100 ? 700 : 1040) + 20; y = 180; w = 120; h = 20 }
    else if (classes.contains('adaptive-workspace-shell__panel--left')) { x = 0; y = 0; w = world.width === 800 ? 280 : 300; h = 500 }
    else if (element.getAttribute('aria-label') === 'Close open panels') { x = 0; y = 0; w = world.width === 800 ? world.width + (scenario === 'bad-800-mask' ? 1000 : 0) : world.width; h = 900 }
    else if (element.id === 'folder-tree-search-input') { x = 20; y = 190; w = 180; h = 30 }
    else if (classes.contains('type-capsule-bar__item')) { const capsuleIndex = ['__all__', ...TYPE_ROUTE_IDS].indexOf(element.dataset.testid.slice('type-capsule-'.length)); x = 130 + capsuleIndex * 86; y = 20; w = 80; h = 32 }
    else if (element.classList.contains('resource-library-scope__pager')) { x = 1150; y = 20; w = 80; h = 32 }
    else if (element.getAttribute('data-view-id') === 'resource-library' && element.closest('#app-primary-navigation')) { const navItems = Array.from(element.closest('.grm-desktop-navigation__menu')?.querySelectorAll('button[data-view-id]') || []); const navIndex = Math.max(0, navItems.indexOf(element)); x = 20; y = 20 + navIndex * 44; w = 180; h = 36 }
    else if (element.dataset.testid === 'app-resource-library') { x = 20; y = 20; w = 90; h = 32 }
    else if (element.dataset.testid === 'grv-right-close') { x = world.width === 800 ? 620 : world.width === 1100 ? 720 : 1060; y = 440; w = 80; h = 32 }
    else if (element.classList.contains('detail-actions')) { x = world.width === 800 ? 620 : world.width === 1100 ? 720 : 1060; y = 300; w = 80; h = 32 }
    else if (element.closest?.('.detail-actions')) { x = world.width === 800 ? 620 : world.width === 1100 ? 720 : 1060; y = 300; w = 80; h = 32 }
    else if (element.classList.contains('grm-desktop-navigation-toggle')) { x = 240; y = 560; w = 90; h = 32 }
    else if (element.classList.contains('adaptive-workspace-shell__toggle--left')) { x = 20; y = 560; w = 90; h = 32 }
    else if (element.dataset.viewMode === 'list') { x = 900; y = 100; w = 80; h = 32 }
    else if (element.classList.contains('resource-library-folder-tree__search-clear')) { x = 220; y = 190; w = 60; h = 30 }
    else if (element.classList.contains('resource-library-folder-tree__crumb--root')) { x = 20; y = 260; w = 80; h = 30 }
    else if (element.tagName === 'BUTTON' || element.getAttribute('role') === 'button') { x = 20 + (index % 8) * 80; y = 700 + Math.floor(index / 8) * 45; w = 70; h = 32 }
    return { x, y, left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, w, h }
  }
  const installRect = (element, index = 0) => {
    element.getBoundingClientRect = () => rectFor(element, index)
    element.scrollIntoView = () => {
      const resource = element.dataset.resourceId ? element : element.closest('.media-card[data-resource-id]')
      if (resource) {
        world.revealed.add(resource.dataset.resourceId)
        world.scrollTop = Math.min(650, Math.max(0, Number(resource.dataset.index || 0) * 50 - 200))
      } else if (element.classList.contains('folder-card')) {
        world.scrollTop = element.getAttribute('aria-label') === 'Round23 子文件夹' ? 100 : 0
      }
    }
    if (element.classList.contains('resource-content')) {
      Object.defineProperty(element, 'scrollTop', { configurable: true, get: () => world.scrollTop, set: value => { world.scrollTop = Math.max(0, Math.min(900, Number(value) || 0)) } })
      Object.defineProperty(element, 'scrollHeight', { configurable: true, get: () => 1400 })
      Object.defineProperty(element, 'clientHeight', { configurable: true, get: () => 500 })
    }
  }
  const bind = (selector, handler) => document.querySelectorAll(selector).forEach((element, index) => { installRect(element, index); element.addEventListener('click', handler); element.addEventListener('contextmenu', event => { event.preventDefault(); world.menu = true; render() }) })
  function render() {
    if (role === 'folder') {
      document.body.innerHTML = '<div id="app" data-v-app><main class="folder-window-page"><h1>Round23 根文件夹</h1></main></div>'
      installRect(document.querySelector('.folder-window-page'))
      return
    }
    const fixture = fixtureGetter() || { byPage: {}, group: { members: [] }, resourceCount: 0 }
    const nav = '<nav id="app-primary-navigation" class="grm-desktop-navigation"><div class="grm-desktop-navigation__menu"><div class="grm-desktop-navigation__content"><nav class="grm-desktop-navigation__primary-rail" aria-label="全局导航"><ul class="grm-desktop-navigation__primary-fixed"><li class="grm-desktop-navigation__item-wrapper"><button type="button" class="grm-desktop-navigation__rail-item" aria-label="收起资源分类" aria-expanded="true"><span class="grm-desktop-navigation__icon">toggle</span></button></li></ul></nav><aside class="grm-desktop-navigation__category-column" aria-label="资源分类导航"><ul class="grm-desktop-navigation__category-footer" aria-label="资源管理"><li class="grm-desktop-navigation__category-item-wrapper"><button type="button" class="grm-desktop-navigation__category-item" data-view-id="resource-library" aria-label="资源库"><span class="grm-desktop-navigation__category-label">资源库</span></button></li></ul></aside></div></div></nav>'
    const appShell = content => `<div id="app" data-v-app><button class="grm-desktop-navigation-toggle">navigation</button>${content}</div>`
    const bindResourceLibraryNav = () => {
      bind('#app-primary-navigation .grm-desktop-navigation__menu button[data-view-id="resource-library"][aria-label="资源库"]', () => { mainLocation.hash = '#/resource-library' })
      bind('.grm-desktop-navigation-toggle', () => { world.primaryVisible = world.primaryVisible === false; render() })
      if (world.primaryVisible === false) document.querySelectorAll('#app-primary-navigation,#app-primary-navigation *').forEach(element => { element.__hidden = true })
    }
    if (world.hash === '#/') {
      document.body.innerHTML = appShell(`${nav}<main class="home-view"><button class="home-type-chips__search">在资源库中搜索</button><button data-testid="external-resource-library">资源库</button></main>`)
      bindResourceLibraryNav()
      return
    }
    if (world.hash === '#/resource-library') {
      const capsules = ['__all__', ...TYPE_ROUTE_IDS].map(id => `<button class="type-capsule-bar__item" data-testid="type-capsule-${id}">${id}</button>`).join('')
      const items = fixtureItems().slice(world.aggregatePage === 0 ? 0 : 24, world.aggregatePage === 0 ? 24 : fixture.resourceCount).map(item => `<article class="resource-library-scope__card" data-resource-id="${item.id}" data-resource-type="${item.type}"><span class="resource-library-scope__card-name">${item.name}</span></article>`).join('')
      document.body.innerHTML = appShell(`${nav}<main class="resource-library-route"><nav>${capsules}</nav><span class="resource-library-scope__count">共 ${fixture.resourceCount || fixtureItems().length} 项</span><span class="resource-library-scope__pager-status">${world.aggregatePage === 0 ? '1 / 2' : '2 / 2'}</span><section class="resource-library-scope__pagination"><button class="resource-library-scope__pager" ${world.aggregatePage === 1 ? 'disabled' : ''}>next</button></section><section>${items}</section></main>`)
      bindResourceLibraryNav()
      bind('.type-capsule-bar__item', event => { mainLocation.hash = `#/${event.currentTarget.dataset.testid.slice('type-capsule-'.length)}` })
      const pager = document.querySelector('.resource-library-scope__pager'); if (pager) { installRect(pager); pager.addEventListener('click', () => { world.aggregatePage = 1; render() }) }
      document.querySelectorAll('.resource-library-scope__card').forEach(installRect)
      return
    }
    const isGames = world.hash === '#/games'
    const capsules = ['__all__', ...TYPE_ROUTE_IDS].map(id => `<button class="type-capsule-bar__item" data-testid="type-capsule-${id}">${id}</button>`).join('')
    const items = isGames ? fixture.byPage.games || [] : fixture.byPage[world.hash.slice(2)] || []
    const cards = items.map((item, index) => `<article class="resource-collection__item"><div class="media-card media-card--resource-library ${world.selected === 'offline' && item.id === 'game-r23-01' ? 'media-card--resource-library-detail-selected' : ''}" data-type="${item.resourceType}" data-resource-id="${item.id}" data-index="${index}"><div class="media-image"><img alt="${item.name}" /></div><div class="media-info"><h3 class="media-title"><span>${item.name}</span></h3></div></div></article>`).join('')
    const folders = isGames ? '<article class="resource-collection__item"><div class="folder-card folder-card--resource-library" role="button" tabindex="0" aria-expanded="false" aria-label="Round23 根文件夹"><div class="folder-card-name">Round23 根文件夹</div></div></article><article class="resource-collection__item"><div class="folder-card folder-card--resource-library" role="button" tabindex="0" aria-expanded="' + String(world.childExpanded) + '" aria-label="Round23 子文件夹"><div class="folder-card-name">Round23 子文件夹</div></div></article>' : ''
    const pageLabel = TYPE_ROUTE_LABELS.games
    const breadcrumbMarkup = world.breadcrumb === 'child'
      ? `<button class="resource-library-folder-tree__crumb resource-library-folder-tree__crumb--root">${pageLabel}</button><span class="resource-library-folder-tree__separator">/</span><button class="resource-library-folder-tree__crumb">Round23 根文件夹</button><span class="resource-library-folder-tree__separator">/</span><span class="resource-library-folder-tree__crumb resource-library-folder-tree__crumb--current" aria-current="true">Round23 子文件夹</span>`
      : world.breadcrumb === 'root'
        ? `<button class="resource-library-folder-tree__crumb resource-library-folder-tree__crumb--root">${pageLabel}</button><span class="resource-library-folder-tree__separator">/</span><span class="resource-library-folder-tree__crumb resource-library-folder-tree__crumb--current" aria-current="true">Round23 根文件夹</span>`
        : `<span class="resource-library-folder-tree__crumb resource-library-folder-tree__crumb--root resource-library-folder-tree__crumb--current" aria-current="true">${pageLabel}</span>`
    const treeRows = `${world.rootExpanded ? `<div class="resource-library-folder-tree__row" aria-level="1" aria-expanded="true" data-level="1"><button class="resource-library-folder-tree__chevron">toggle</button><span class="resource-library-folder-tree__row-name">Round23 根文件夹</span></div>` : '<div class="resource-library-folder-tree__row" aria-level="1" aria-expanded="false" data-level="1"><button class="resource-library-folder-tree__chevron">toggle</button><span class="resource-library-folder-tree__row-name">Round23 根文件夹</span></div>'}${world.rootExpanded ? `<div class="resource-library-folder-tree__row" aria-level="2" aria-expanded="${world.childExpanded}" data-level="2"><button class="resource-library-folder-tree__chevron">toggle</button><span class="resource-library-folder-tree__row-name">Round23 子文件夹</span></div>` : ''}${world.rootExpanded && world.childExpanded ? '<div class="resource-library-folder-tree__row" aria-level="3" aria-expanded="true" data-level="3"><span class="resource-library-folder-tree__row-name">Round23 孙文件夹</span></div>' : ''}<input id="folder-tree-search-input" class="folder-tree-search-input" value="${world.search ? '孙文件夹' : ''}"/><button class="resource-library-folder-tree__search-clear">clear</button>${world.search ? '<span class="resource-library-folder-tree__search-status">1</span><div class="resource-library-folder-tree__row--search">孙文件夹</div>' : ''}`
    const tree = isGames ? `<aside class="resource-library-folder-tree">${treeRows}<div class="resource-library-folder-tree__breadcrumb">${breadcrumbMarkup}</div></aside>` : ''
    const panel = world.context ? `<aside class="adaptive-workspace-shell__panel--right ${world.width <= 1100 ? 'adaptive-workspace-shell__panel--overlay' : ''}"><section class="resource-context-panel" data-testid="resource-library-context"><h2 class="detail-title">${world.selected === 'offline' ? 'Round23 游戏资源 1' : 'Round23 可用资源'} <span class="resource-type-badge">game</span></h2>${(fixture.group?.members || []).some(member => member.resourceId === world.selectedId) ? '<div class="resource-library-context__group-count">2</div>' : ''}<div>${(fixture.group?.members || []).map(member => { const item = (fixture.byPage[fixture.group?.pageId] || []).find(resource => resource.id === member.resourceId); return `<button data-testid="resource-library-group-member" aria-label="member ${member.resourceId} ${item?.name || ''}" title="member ${member.resourceId} ${item?.name || ''}"><span class="resource-library-context__group-member-label">${item?.name || ''}</span></button>` }).join('')}</div><div class="recommendation-section"><div data-test="recommendation-empty">empty</div></div><div data-testid="resource-library-availability" data-status="${world.selected === 'offline' ? 'drive-offline' : 'available'}">${world.selected === 'offline' ? 'drive-offline' : 'available'}</div><div data-testid="resource-library-context-folder">folder</div><div data-testid="resource-library-folder-path">Round23 根文件夹 / Round23 子文件夹</div><div class="detail-actions"><button class="btn-play">launch</button><button class="btn-open-folder">folder</button><button class="btn-edit">edit</button><button class="btn-remove">remove</button></div><button data-testid="grv-right-close">close</button></section></aside>` : ''
    const left = world.leftOpen ? `<aside class="adaptive-workspace-shell__panel--left ${world.width === 800 ? 'adaptive-workspace-shell__panel--overlay' : ''}">left</aside>` : ''
    const mask = (world.width <= 1100 && world.context) || (world.width === 800 && world.leftOpen) ? '<div class="adaptive-workspace-shell__backdrop" aria-label="Close open panels"></div>' : ''
    document.body.innerHTML = appShell(`${nav}<main class="generic-resource-view adaptive-workspace-shell" data-viewport-mode="${world.width === 800 ? 'compact' : world.width === 1100 ? 'tablet' : 'desktop'}"><h1 class="app-page-header__title">Games</h1><nav>${capsules}</nav><button class="adaptive-workspace-shell__toggle--left">left</button>${left}${tree}<section class="resource-content"><section class="resource-collection"><div class="resource-collection__items ${world.listMode === 'list' ? 'resource-collection__items--list' : ''}" data-view-mode="${world.listMode}">${cards}${folders}</div></section></section><button data-view-mode="list">列表</button>${panel}${mask}</main>`)
    bindResourceLibraryNav()
    bind('.type-capsule-bar__item', event => { mainLocation.hash = event.currentTarget.dataset.testid === 'type-capsule-__all__' ? '#/resource-library' : `#/${event.currentTarget.dataset.testid.slice('type-capsule-'.length)}` })
    bind('.app-page-header__title', () => { world.menu = false; render() })
    bind('.media-card', event => { world.selectedId = event.currentTarget.dataset.resourceId; world.selected = event.currentTarget.dataset.resourceId === 'game-r23-01' ? 'offline' : 'available'; world.context = true; render() })
    bind('.folder-card[aria-label="Round23 根文件夹"]', () => { world.folderOpen = true })
    bind('.folder-card[aria-label="Round23 子文件夹"]', event => { world.childExpanded = !world.childExpanded; event.currentTarget.setAttribute('aria-expanded', String(world.childExpanded)) })
    bind('.resource-library-folder-tree__row[aria-level="1"] .resource-library-folder-tree__chevron', () => { world.rootExpanded = !world.rootExpanded; render() })
    bind('.resource-library-folder-tree__row[aria-level="2"] .resource-library-folder-tree__chevron', () => { world.childExpanded = !world.childExpanded; render() })
    bind('.resource-library-folder-tree__row', event => { world.breadcrumb = event.currentTarget.getAttribute('aria-level') === '2' ? 'child' : 'root'; render() })
    bind('.resource-library-folder-tree__crumb--root', () => { world.breadcrumb = 'page'; render() })
    bind('.resource-library-folder-tree__search-clear', () => { world.search = false; render() })
    bind('.adaptive-workspace-shell__toggle--left', () => { world.leftOpen = !world.leftOpen; render() })
    bind('.resource-context-panel [data-testid="grv-right-close"]', () => { world.context = false; render() })
    bind('[aria-label="Close open panels"]', () => { world.context = false; if (world.width === 800) world.leftOpen = false; render() })
    bind('[data-view-mode="list"]', () => { world.listMode = 'list'; render() })
    if (world.context) {
      const panel = document.querySelector('.resource-context-panel')
      if (panel && !panel.querySelector('.detail-tag-clickable')) {
        const tag = document.createElement('span')
        tag.className = 'detail-tag-clickable'
        tag.textContent = 'Round23 tag'
        panel.append(tag)
      }
    }
    document.querySelectorAll('.resource-collection__item').forEach((element, index) => installRect(element, index))
    document.querySelectorAll('.app-page-header__title,.media-card,.media-title,.folder-card-name,.folder-card,.resource-library-folder-tree__row,.resource-content,.resource-context-panel,.resource-library-context__group-count,.detail-tag-clickable,.adaptive-workspace-shell__panel--left,.adaptive-workspace-shell__panel--right,[aria-label="Close open panels"],button,input,[role="button"]').forEach((element, index) => installRect(element, index))
    const rootWindowRow = document.querySelector('.resource-library-folder-tree__row[aria-level="1"]')
    if (rootWindowRow && !rootWindowRow.querySelector('.resource-library-folder-tree__window-btn')) {
      const windowButton = document.createElement('button')
      windowButton.className = 'resource-library-folder-tree__window-btn'
      windowButton.textContent = 'open'
      windowButton.setAttribute('aria-label', 'open folder window')
      rootWindowRow.append(windowButton)
      installRect(windowButton)
      windowButton.addEventListener('click', () => { world.folderOpen = true })
    }
    if (world.menu) {
      const menu = document.createElement('div')
      menu.className = 'fun-context-menu'
      menu.innerHTML = '<button class="fun-context-item"><span class="fun-context-label">打开</span></button><button class="fun-context-item"><span class="fun-context-label">删除</span></button>'
      document.body.append(menu)
      installRect(menu)
    }
  }
  document.elementFromPoint = (x, y) => {
    const candidates = Array.from(document.querySelectorAll('button,input,[role="button"],.grm-desktop-navigation__rail-item,.grm-desktop-navigation__category-item,.app-page-header__title,.media-card,.media-title,.detail-tag-clickable,.folder-card,.resource-content,.resource-collection__items,.resource-library-folder-tree__row,[aria-label="Close open panels"]')).filter(element => { const r = element.getBoundingClientRect(); const style = computedStyle(element); return style.display !== 'none' && style.visibility !== 'hidden' && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom })
    const priority = element => element.classList.contains('grm-desktop-navigation-toggle') ? 6 : element.classList.contains('detail-tag-clickable') ? 5.5 : element.classList.contains('adaptive-workspace-shell__toggle--left') ? 5 : element.getAttribute('aria-label') === 'Close open panels' ? 4 : element.classList.contains('media-title') ? 3.5 : element.tagName === 'BUTTON' || element.tagName === 'INPUT' || element.classList.contains('media-card') || element.classList.contains('folder-card') || element.classList.contains('grm-desktop-navigation__rail-item') || element.classList.contains('grm-desktop-navigation__category-item') ? 3 : 2
    return candidates.sort((a, b) => priority(b) - priority(a))[0] || null
  }
  render()
  const targets = () => {
    const list = [{ id: 'main', type: 'page', url: `http://localhost:5173${world.hash}`, webSocketDebuggerUrl: 'ws://synthetic/main' }]
    if (world.folderOpen) list.push({ id: 'folder-r23', type: 'page', url: 'http://localhost:5173/#/folder/r23root?pageId=games', webSocketDebuggerUrl: 'ws://synthetic/folder' })
    return list
  }
  const cdp = {
    world,
    root: null,
    async send(method, params = {}) {
      if (method === 'Page.captureScreenshot') {
        if (scenario === 'io-throw' || (scenario === 'wrong-negative-cause' && world.width <= 800)) throw new Error(scenario === 'wrong-negative-cause' ? 'PROBE_UNRELATED_CAPTURE_FAILURE' : 'synthetic Page.captureScreenshot I/O failure')
        world.screenshotCount += 1
        return { data: Buffer.from(`synthetic-screenshot-${role}-${world.screenshotCount}-${crypto.randomUUID()}`, 'utf8').toString('base64') }
      }
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: `synthetic-${role}`, url: mainLocation.href } } }
      if (method === 'Emulation.setDeviceMetricsOverride') { world.width = params.width; render(); return {} }
      if (method === 'Emulation.clearDeviceMetricsOverride') { world.width = 1440; render(); return {} }
      if (method === 'Input.insertText') { world.search = true; render(); return {} }
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseWheel') { const owner = document.querySelector('.resource-content'); if (owner) owner.scrollTop = Math.min(900, owner.scrollTop + Math.max(800, owner.clientHeight * 0.9)); return {} }
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseMoved') {
        const element = document.elementFromPoint(params.x, params.y)
        const event = new domWindow.MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: params.x, clientY: params.y })
        Object.defineProperty(event, 'isTrusted', { configurable: true, value: true })
        element?.dispatchEvent(event)
        return {}
      }
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') {
        const element = document.elementFromPoint(params.x, params.y)
         if (!element) throw new Error(`synthetic input missed every DOM target at ${params.x},${params.y}; candidates=${JSON.stringify(Array.from(document.querySelectorAll('button,input,[role="button"],.media-card,.folder-card,.resource-content,.resource-collection__items,.resource-library-folder-tree__row,[aria-label="Close open panels"]')).map(item => ({ className: item.className, label: item.getAttribute('aria-label'), rect: item.getBoundingClientRect() })).filter(item => item.rect.left <= params.x && params.x <= item.rect.right && item.rect.top <= params.y && params.y <= item.rect.bottom))}`)
         const eventType = params.button === 'right' ? 'contextmenu' : 'click'
         element.dispatchEvent(new domWindow.MouseEvent(eventType, { bubbles: true, cancelable: true, button: params.button === 'right' ? 2 : 0, clientX: params.x, clientY: params.y }))
         if (eventType === 'contextmenu' && world.menu && !document.querySelector('.context-menu')) render()
         return {}
      }
      if (method === 'Input.dispatchKeyEvent' && params.type === 'keyUp') {
        if (params.key === 'Tab') {
          const focusable = Array.from(document.querySelectorAll('button,input,[role="button"]'))
          const current = focusable.indexOf(document.activeElement)
          focusable[(current + 1 + focusable.length) % focusable.length]?.focus()
        } else if (params.key === 'Escape') { world.menu = false; world.context = false; if (world.width === 800) world.leftOpen = false; render() }
        else if (params.key === 'Enter' || params.key === ' ') {
          const active = document.activeElement
          const label = active?.getAttribute('aria-label') || ''
          if (label === 'Round23 根文件夹') world.folderOpen = true
          if (label === 'Round23 子文件夹') {
            if (scenario === 'expand-no-state-change') return {}
            if (scenario === 'expand-route-change') mainLocation.hash = '#/resource-library'
            if (scenario === 'expand-launches-window') world.folderOpen = true
            if (scenario === 'expand-duplicate-action') { active.setAttribute('aria-expanded', 'false'); active.setAttribute('aria-expanded', 'true') }
            world.childExpanded = true
            active.setAttribute('aria-expanded', 'true')
          }
        }
        await new Promise(resolve => setTimeout(resolve, 0))
        return {}
      }
      return {}
    },
    async evaluate(expression) {
      if (typeof expression !== 'string' || expression.trim().length === 0) throw new TypeError('synthetic CDP evaluate requires a non-empty expression')
      try { new vm.Script(expression) } catch (error) { throw new Error(`synthetic CDP expression compile failure: ${error.message}; expression=${expression}`) }
      if (scenario === 'phase-throw' && (expression.startsWith('({ hash: window.location.hash') || expression.includes('#app-primary-navigation'))) throw new Error('synthetic phase body entry failure')
      if (scenario === 'false-expression' && expression === RESOURCE_LIBRARY_ENTRY_ROUTE_EXPRESSION) expression = `${expression} && false`
      try { return await Promise.resolve(vm.runInNewContext(expression, sandbox, { filename: 'round23-synthetic-cdp.js' })) } catch (error) { throw new Error(`synthetic CDP expression evaluation failure: ${error.message}; expression=${expression}`) }
    },
    async close() { world.closed = true },
  }
  Object.defineProperty(cdp, 'root', { get: () => cdp.__root || null, set: value => { cdp.__root = value } })
  cdp.targets = targets
  return cdp
}

function exerciseRecorderNegativeSelfTest(scenario) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-round23-accept-selftest-'))
  const recorder = createRecorder(temp, { requiredArtifacts: REQUIRED_ARTIFACTS })
  recorder.setInfo('selfTest', true)
  recorder.setInfo('scenario', scenario)
  for (const phaseName of EXPECTED_PHASES) {
    const phase = recorder.phase(phaseName)
    for (const checkId of REQUIRED_CHECKS_BY_PHASE[phaseName]) {
      if (scenario === 'missing-required' && phaseName === 'resource-library-entry-and-routes' && checkId === 'ten-type-routes') continue
      phase.check(checkId, `synthetic recorder assertion ${checkId}`, scenario !== 'failure-propagation' || checkId !== 'last-item-reachable', { mode: 'self-test', syntheticIo: true, checkId })
    }
  }
  if (scenario === 'duplicate-check') recorder.results.phases.find(item => item.name === 'keyboard-and-responsive-geometry').checks.push({ id: 'real-tab-count-recorded', detail: 'synthetic duplicate', pass: true, status: 'PASS', evidence: { mode: 'self-test', syntheticIo: true } })
  if (scenario === 'unknown-check') recorder.results.phases.find(item => item.name === 'keyboard-and-responsive-geometry').checks.push({ id: 'not-in-contract', detail: 'synthetic unknown', pass: true, status: 'PASS', evidence: { mode: 'self-test', syntheticIo: true } })
  if (scenario === 'fatal') recorder.setInfo('fatalError', 'synthetic fatal')
  if (scenario === 'cleanup-failure') recorder.setCleanup({ ok: false, error: 'synthetic cleanup failure' })
  else recorder.setCleanup({ ok: true, tempRootRemoved: true, ownProcessesExited: true, debugPortClosed: true, durableEvidencePresent: true })
  writeSelfTestArtifacts(recorder, temp, scenario)
  if (scenario === 'hash-mismatch') {
    const mutatedPath = path.join(temp, REQUIRED_ARTIFACTS[0])
    fs.appendFileSync(mutatedPath, 'post-record mutation')
    const current = new Date(Math.max(Date.now(), recorder.results.info.runStartedMs + 1))
    fs.utimesSync(mutatedPath, current, current)
  }
  const summary = recorder.finalize()
  try { recorder.persistFinalManifest() } catch (error) { summary.success = false; summary.fatalError = error.stack || String(error) }
  const observed = summary.success === false
  const targeted = matchesRecorderNegative(scenario, summary)
  const invariant = observed && targeted
  console.log(`[accept:self-test] scenario=${scenario} expectedSuccess=false observedSuccess=${summary.success} targeted=${targeted} invariant=${invariant}`)
  console.log(`[accept:self-test] failed=${summary.failedChecks} missingChecks=${JSON.stringify(summary.missingChecks)} invalidArtifacts=${JSON.stringify(summary.invalidArtifacts)}`)
  try { fs.rmSync(temp, { recursive: true, force: true }) } catch (error) { console.error('[accept:self-test] cleanup failed', error.message); return false }
  return invariant
}

async function runSyntheticFormalSelfTest(scenario, options = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-round23-accept-formal-selftest-'))
  let execution = { tempRoot: null, fixture: null, mainCdp: null, processEntries: new Map(), processStopped: false }
  let safetyReadCount = 0
  let syntheticEntryNow = 0
  const spawnSynthetic = (_command, args, _options) => {
    const child = { exitCode: null, kill() { this.exitCode = 0 } }
    const state = { pid: 32000 + execution.processEntries.size, output: '', error: null, exited: false, exitCode: null, signal: null }
    const entry = { child, state, args }
    execution.processEntries.set(child, entry)
    return entry
  }
  const waitSynthetic = async child => {
    const entry = execution.processEntries.get(child)
    if (entry) {
      const rootProbe = entry.args?.some(item => /root-contract-probe/.test(String(item)))
      const exitCode = scenario === 'root-missing' && rootProbe ? 2 : 0
      entry.state.exited = true
      entry.state.exitCode = exitCode
      entry.child.exitCode = exitCode
    }
    return true
  }
  const terminateSynthetic = async entry => { execution.processStopped = true; entry.state.exited = true; entry.state.exitCode = 0; entry.child.exitCode = 0; return { pid: entry.state.pid, exited: true, exitCode: 0, signal: null } }
  const mainCdp = await createSyntheticCdp(() => execution.fixture, scenario, 'main', null, null, { initialHash: '#/' })
   const listTargets = async () => mainCdp.targets()
  const connectSynthetic = async (name) => {
    if (name === 'main') {
      if (scenario === 'connect-failure') throw new Error('synthetic CDP connect failure')
      mainCdp.root = scenario === 'root-mismatch' ? path.join(execution.tempRoot || os.tmpdir(), 'wrong', 'SaveData') : path.join(execution.tempRoot || os.tmpdir(), 'SaveData')
      if (scenario === 'cdp-close-failure') mainCdp.close = async () => { throw new Error('synthetic CDP close failure') }
      if (scenario === 'runtime-enable-failure') {
        const originalSend = mainCdp.send.bind(mainCdp)
        mainCdp.send = async (method, params = {}) => {
          if (method === 'Runtime.enable') throw new Error('synthetic Runtime.enable failure')
          return originalSend(method, params)
        }
      }
      return mainCdp
    }
    return await createSyntheticCdp(() => execution.fixture, scenario, 'folder', null, () => { mainCdp.world.folderOpen = false })
  }
  const io = { syntheticIo: true, writeFile: fs.writeFileSync, spawnOwned: spawnSynthetic, waitForExit: waitSynthetic, terminateOwnedProcess: terminateSynthetic }
  const injected = {
    resolveElectronExecutable: () => ({ path: process.execPath, source: 'self-test' }),
    probeElectronAbi: () => true,
    freePort: async () => 45230,
    isPortOpen: async port => port === 45230 ? (scenario === 'port-stuck' || (scenario === 'port-order' && execution.processEntries.size >= 3 && !execution.processStopped)) : false,
    spawnOwned: spawnSynthetic,
    terminateOwnedProcess: scenario === 'owner-cleanup-failure' ? async () => { throw new Error('synthetic process exit failure') } : terminateSynthetic,
    httpGetText: async () => ({ status: 200, body: '<html>synthetic</html>' }),
    waitForCondition: async (label, predicate) => label === 'Vite server' ? true : predicate(),
    onTempRoot: root => { execution.tempRoot = root },
    probeStartupRootFailClosed: (tempRoot, runId, owner) => probeStartupRootFailClosed(tempRoot, runId, owner, io),
    buildFixtureDefinition: (root, owner) => { execution.fixture = buildFixtureDefinition(root, owner); return execution.fixture },
    seedIsolatedFixture: (...args) => scenario === 'seed-write-failure'
      ? seedIsolatedFixture(...args, { ...io, writeFile: () => { throw new Error('synthetic fixture write failure') } })
      : seedIsolatedFixture(...args, io),
    connectionOwnerOptions: { connect: connectSynthetic },
    connectMainTarget: (...args) => connectMainTarget(...args, { listTargets, connect: connectSynthetic }),
     runResourceLibraryAcceptance: (cdp, debugPort, electron, fixture, outputDir, recorder, connectionOwner, runtimeOptions = {}) => runResourceLibraryAcceptance(cdp, debugPort, electron, fixture, outputDir, recorder, connectionOwner, { ...runtimeOptions, listCdpTargets: listTargets, syntheticIo: true, entryNow: () => syntheticEntryNow, entrySleep: async ms => { syntheticEntryNow += ms } }),
     ...(scenario === 'late-safety-read' ? { readBaselineSafety: rootDbPath => { safetyReadCount += 1; if (safetyReadCount === 3) throw new Error('PROBE_LATE_SAFETY_READ'); return readBaselineSafety(rootDbPath) } } : {}),
     ...(scenario === 'delete-failure' ? { resourceOwnerOptions: { removeFile: () => { throw new Error('synthetic owned resource delete failure') }, removeDirectory: () => { throw new Error('synthetic owned directory delete failure') } } } : {}),
     manifestIo: scenario === 'manifest-failure'
      ? { writeFile: () => { throw new Error('synthetic atomic manifest write failure') } }
      : scenario === 'manifest-rename-failure'
        ? { rename: () => { throw new Error('synthetic atomic manifest rename failure') } }
        : undefined,
  }
  const exitCode = await runFormal({ acceptBase: path.join(temp, 'durable'), keep: false }, injected)
  const runDirs = fs.existsSync(path.join(temp, 'durable')) ? fs.readdirSync(path.join(temp, 'durable')).map(name => path.join(temp, 'durable', name)) : []
  const resultPath = runDirs.map(dir => path.join(dir, 'results.json')).find(file => fs.existsSync(file))
  const manifest = resultPath ? JSON.parse(fs.readFileSync(resultPath, 'utf8')) : null
  const failureEvidencePath = runDirs.map(dir => path.join(dir, 'finalize-write-failure.json')).find(file => fs.existsSync(file))
  const failureEvidence = failureEvidencePath ? JSON.parse(fs.readFileSync(failureEvidencePath, 'utf8')) : null
  const summary = manifest?.summary || failureEvidence?.summary || null
  const syntheticRunId = manifest?.info?.runId || failureEvidence?.runId
  const expectedSuccess = FORMAL_SUCCESS_SCENARIOS.includes(scenario)
  const expectedFailure = FORMAL_NEGATIVE_SCENARIOS.includes(scenario)
  const matchContext = { exitCode, manifest, failureEvidence, failureEvidencePath, resultPath, summary }
  const targetedNegative = matchesFormalNegative(scenario, matchContext)
  const causeMismatch = (options.causeMismatchScenarios || []).map(expectedScenario => ({ scenario: expectedScenario, rejected: !matchesFormalNegative(expectedScenario, matchContext) }))
  const causeMismatchOk = causeMismatch.length === 0 || causeMismatch.every(item => item.rejected)
  const invariant = expectedSuccess
    ? exitCode === 0 && summary?.success === true
    : expectedFailure
      ? targetedNegative && causeMismatchOk
      : false
  const displayScenario = options.label || scenario
  console.log(`[accept:self-test] scenario=${displayScenario} actualScenario=${scenario} expectedFailure=${expectedFailure} observedExit=${exitCode} phases=${summary?.actualPhases?.length || 0} finalizeCalls=${summary?.finalizeCalls || 0} invariant=${invariant}`)
  if (causeMismatch.length) console.log(`[accept:self-test] scenario=${displayScenario} causeMismatch=${JSON.stringify(causeMismatch)} causeMismatchOk=${causeMismatchOk}`)
  if (expectedFailure) {
    const cleanup = manifest?.info?.cleanup || failureEvidence?.residual || {}
    const witness = {
      fatal: String(summary?.fatalError || '').split('\n')[0],
      phaseExecutions: Object.fromEntries((manifest?.phases || []).map(item => [item.name, item.executions])),
      cleanup: { ok: cleanup.ok, connectionCloseOk: cleanup.connectionCloseOk, remainingConnections: cleanup.remainingConnections, debugPortClosed: cleanup.debugPortClosed, tempRootRemoved: cleanup.tempRootRemoved, ownedDeleted: cleanup.ownedResourceCleanup?.deleted, remainingFiles: cleanup.ownedResourceCleanup?.remainingFiles?.length, remainingDirectories: cleanup.ownedResourceCleanup?.remainingDirectories?.length, finalSafetyReadOk: cleanup.finalSafetyReadOk },
      keyChecks: (manifest?.phases || []).flatMap(item => item.checks || []).filter(item => ['runtime-root-contract', 'real-electron-launch', 'real-cdp-connection', 'folder-explicit-window-route-content', 'folder-explicit-window-reopen', 'overlay-keyboard-boundary', 'expand-does-not-launch', 'own-processes-exited', 'debug-port-closed', 'temp-root-removed', 'cleanup-complete'].includes(item.id)).map(item => ({ id: item.id, status: item.status, evidenceStatus: item.evidence?.status }))
    }
    console.log(`[accept:self-test] scenario=${displayScenario} targeted=${targetedNegative} witness=${JSON.stringify(witness)}`)
  }
  let syntheticOuterCleanup = true
  try {
    if (execution.tempRoot && fs.existsSync(execution.tempRoot)) fs.rmSync(execution.tempRoot, { recursive: true, force: true })
    if (syntheticRunId) {
      const syntheticSeedPath = path.join(ROOT, `.grm-round23-seed-${syntheticRunId}.cjs`)
      if (fs.existsSync(syntheticSeedPath)) fs.rmSync(syntheticSeedPath, { force: true })
    }
    syntheticOuterCleanup = !execution.tempRoot || !fs.existsSync(execution.tempRoot)
    fs.rmSync(temp, { recursive: true, force: true })
  } catch (error) { console.error('[accept:self-test] cleanup failed', error.message); return false }
  console.log(`[accept:self-test] scenario=${displayScenario} syntheticOuterCleanup=${syntheticOuterCleanup}`)
  return invariant
}

async function runSyntheticExpressionGuardSelfTest() {
  const cdp = await createSyntheticCdp(() => ({ byPage: {}, expected: {}, group: {}, resourceCount: 0 }), 'normal')
  let invalidRejected = false
  let unknownRejected = false
  const brokenExpression = '(() => { const broken = "' + 'unterminated; })()'
  try { await cdp.evaluate(brokenExpression) } catch (_) { invalidRejected = true }
  try { await physicalClick(cdp, '.unmodeled-target', 'unmodeled target') } catch (_) { unknownRejected = true }
  const invariant = invalidRejected && unknownRejected
  console.log(`[accept:self-test] scenario=expression-guard invalidRejected=${invalidRejected} unknownRejected=${unknownRejected} invariant=${invariant}`)
  return invariant
}

async function runSyntheticExactTargetSelfTest() {
  const { Window } = await import('happy-dom')
  const domWindow = new Window({ width: 800, height: 900 })
  const document = domWindow.document
  const results = []
  const rect = (left, top, width = 120, height = 80) => ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, w: width, h: height })
  const setupCards = (cards, options = {}) => {
    document.body.innerHTML = cards.map((card, index) => {
      const classes = card.kind === 'folder' ? 'folder-card' : 'media-card'
      const ownName = card.kind === 'folder' ? `<div class="folder-card-name">${card.name}</div>` : `<div class="media-image"><img alt="${card.name}" /></div><div class="media-info"><h3 class="media-title"><span>${card.name}</span></h3></div>`
      const childCopy = card.childCopy ? `<button class="child-copy">${card.childCopy}</button>` : ''
      return `<div class="${classes}" data-target-id="${card.id}" aria-label="${card.kind === 'folder' ? card.name : ''}">${ownName}${childCopy}</div>`
    }).join('')
    const nodes = Array.from(document.querySelectorAll('.media-card,.folder-card'))
    const scrollCalls = []
    nodes.forEach((node, index) => {
      const card = cards[index]
      let visible = card.visible !== false
      node.getBoundingClientRect = () => visible ? rect(card.left ?? index * 140 + 20, card.top ?? 20) : rect(card.left ?? index * 140 + 20, -120)
      node.scrollIntoView = () => { scrollCalls.push(card.id); visible = true }
      node.style.display = 'block'
      node.style.visibility = 'visible'
      node.style.pointerEvents = 'auto'
    })
    document.elementFromPoint = (x, y) => nodes.find(node => { const r = node.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom }) || null
    const sent = []
    const cdp = {
      evaluate: async expression => domWindow.eval(expression),
      send: async (method, params) => { if (method === 'Input.dispatchMouseEvent') sent.push({ ...params, target: document.elementFromPoint(params.x, params.y)?.getAttribute('data-target-id') || null }); return {} },
    }
    return { nodes, scrollCalls, sent, cdp, options }
  }
  const run = async (name, action, expected) => {
    let value = null
    let error = null
    try { value = await action() } catch (caught) { error = caught.message || String(caught) }
    const result = expected(value, error)
    results.push({ name, ...result })
  }

  {
    const state = setupCards([{ id: 'resource-10', name: 'Round23 游戏资源 10', left: 20 }, { id: 'resource-1', name: 'Round23 游戏资源 1', left: 200 }])
    await run('prefix-collision-resource-1', () => physicalClickByText(state.cdp, 'Round23 游戏资源 1'), () => ({ pass: state.sent.length === 3 && state.sent.every(event => event.target === 'resource-1'), sent: state.sent }))
  }
  {
    const state = setupCards([{ id: 'resource-10', name: 'Round23 游戏资源 10', left: 20 }])
    await run('missing-exact-only-prefix', () => physicalClickByText(state.cdp, 'Round23 游戏资源 1'), (_value, error) => ({ pass: !!error && /exactly one own-name node/.test(error) && state.sent.length === 0, error, sent: state.sent }))
  }
  {
    const state = setupCards([{ id: 'resource-10', name: 'Round23 游戏资源 10', left: 20 }])
    await run('context-missing-exact-only-prefix', () => physicalContextMenuByText(state.cdp, 'Round23 游戏资源 1'), (_value, error) => ({ pass: !!error && /exactly one own-name node/.test(error) && state.sent.length === 0, error, sent: state.sent }))
  }
  {
    const state = setupCards([{ id: 'resource-10', name: 'Round23 游戏资源 10', left: 20 }, { id: 'resource-1', name: 'Round23 游戏资源 1', left: 200, top: 20, visible: false }])
    const target = state.nodes.find(node => node.getAttribute('data-target-id') === 'resource-1')
    target.scrollIntoView = () => { state.scrollCalls.push('resource-1'); target.remove() }
    await run('removed-during-scroll-with-prefix-survivor', () => physicalClickByText(state.cdp, 'Round23 游戏资源 1'), (_value, error) => ({ pass: !!error && /exactly one own-name node/.test(error) && state.sent.length === 0, error, scrollCalls: state.scrollCalls, sent: state.sent }))
  }
  {
    const state = setupCards([{ id: 'resource-10', name: 'Round23 游戏资源 10', left: 20 }, { id: 'resource-11', name: 'Round23 游戏资源 11', left: 200 }, { id: 'resource-1', name: 'Round23 游戏资源 1', left: 380 }])
    const targets = []
    for (const name of ['Round23 游戏资源 1', 'Round23 游戏资源 10', 'Round23 游戏资源 11']) {
      const before = state.sent.length
      await physicalClickByText(state.cdp, name)
      targets.push(state.sent.slice(before).map(event => event.target))
    }
    await run('exact-target-not-first-and-prefix-10-11', () => targets, value => ({ pass: JSON.stringify(value) === JSON.stringify([['resource-1', 'resource-1', 'resource-1'], ['resource-10', 'resource-10', 'resource-10'], ['resource-11', 'resource-11', 'resource-11']]), targets: value }))
  }
  {
    const state = setupCards([{ id: 'same-a', name: 'Round23 同名资源', left: 20 }, { id: 'same-b', name: 'Round23 同名资源', left: 200 }])
    await run('same-name-ambiguity', () => physicalClickByText(state.cdp, 'Round23 同名资源'), (_value, error) => ({ pass: !!error && /exactly one own-name node/.test(error) && state.sent.length === 0, error, sent: state.sent }))
  }
  {
    const state = setupCards([{ id: 'parent', kind: 'folder', name: 'Round23 父文件夹', childCopy: 'Round23 子文案', left: 20 }, { id: 'child-copy', name: 'Round23 子文案', left: 200 }])
    await run('parent-own-name-not-child-text', () => physicalContextMenuByText(state.cdp, 'Round23 父文件夹'), () => ({ pass: state.sent.length === 3 && state.sent.every(event => event.target === 'parent'), sent: state.sent }))
  }
  {
    const state = setupCards([{ id: 'removable', name: 'Round23 可移除资源', left: 20 }])
    await physicalClickByText(state.cdp, 'Round23 可移除资源')
    const sentBeforeRemoval = state.sent.length
    document.querySelector('[data-target-id="removable"]').remove()
    await run('missing-and-removed-target', () => physicalClickByText(state.cdp, 'Round23 可移除资源'), (_value, error) => ({ pass: !!error && /exactly one own-name node/.test(error) && state.sent.length === sentBeforeRemoval, error, sent: state.sent.slice(sentBeforeRemoval) }))
  }
  {
    const state = setupCards([{ id: 'offscreen', name: 'Round23 滚动资源', top: 20, left: 20, visible: false }])
    await run('scroll-then-reprobe-exact-target', () => physicalClickByText(state.cdp, 'Round23 滚动资源'), () => ({ pass: state.scrollCalls.length === 1 && state.sent.length === 3 && state.sent.every(event => event.target === 'offscreen'), scrollCalls: state.scrollCalls, sent: state.sent }))
  }
  const invariant = results.every(item => item.pass === true)
  console.log(`[accept:self-test] scenario=exact-target cases=${results.length} invariant=${invariant} results=${JSON.stringify(results)}`)
  await domWindow.happyDOM.close()
  return invariant
}

function matchesFormalNegative(scenario, context) {
  const { exitCode, manifest, failureEvidence, failureEvidencePath, resultPath, summary } = context
  if (!FORMAL_NEGATIVE_SCENARIOS.includes(scenario) || exitCode === 0 || !summary || summary.success !== false || summary.finalizeCalls !== 1) return false
  const durableEvidence = Boolean(resultPath || failureEvidencePath)
  const contract = summary.actualPhases?.length === EXPECTED_PHASES.length && summary.expectedCheckCount === 64 && summary.totalChecks === 64
  const phase = name => manifest?.phases?.find(item => item.name === name) || null
  const check = (phaseName, id) => phase(phaseName)?.checks?.find(item => item.id === id) || null
  const phaseBlocked = name => {
    const current = phase(name)
    return Boolean(current && current.executions === 0 && current.status === 'NOT VERIFIED' && current.checks.length === REQUIRED_CHECKS_BY_PHASE[name].length && current.checks.every(item => item.status === 'NOT VERIFIED' && item.evidence?.status === 'NOT VERIFIED'))
  }
  const cleanup = manifest?.info?.cleanup || failureEvidence?.residual || {}
  const cleanOwnedRun = cleanup.ok === true && cleanup.tempRootRemoved === true && cleanup.ownedResourceCleanup?.deleted === true && (cleanup.cleanupFailures || []).length === 0
  const fatalIncludes = token => typeof summary.fatalError === 'string' && summary.fatalError.includes(token)
  const exactFailedCheck = (phaseName, id) => summary.failedChecksList?.length === 1 && summary.failedChecksList[0].phase === phaseName && summary.failedChecksList[0].id === id
  if (!contract || !durableEvidence) return false
  if (scenario === 'phase-throw') return fatalIncludes('synthetic phase body entry failure') && phase('resource-library-entry-and-routes')?.executions === 1 && check('resource-library-entry-and-routes', 'app-entry-to-resource-library')?.status === 'NOT VERIFIED' && check('resource-library-entry-and-routes', 'resource-library-route')?.status === 'NOT VERIFIED' && cleanOwnedRun
  if (scenario === 'io-throw') return fatalIncludes('synthetic Page.captureScreenshot I/O failure') && phase('folder-window-and-inline')?.executions === 1 && check('folder-window-and-inline', 'folder-explicit-window-route-content')?.status === 'PASS' && check('folder-window-and-inline', 'folder-explicit-window-reopen')?.status === 'NOT VERIFIED' && phaseBlocked('context-detail-availability') && cleanOwnedRun
  if (scenario === 'connect-failure') return fatalIncludes('synthetic CDP connect failure') && check('environment-preflight', 'electron-binary-present')?.status === 'PASS' && check('environment-preflight', 'electron-abi-ready')?.status === 'PASS' && check('environment-preflight', 'fixture-resource-dir-owned')?.status === 'PASS' && check('environment-preflight', 'runtime-root-contract')?.status === 'NOT VERIFIED' && check('environment-preflight', 'real-electron-launch')?.status === 'NOT VERIFIED' && check('environment-preflight', 'real-cdp-connection')?.status === 'NOT VERIFIED' && phaseBlocked('resource-library-entry-and-routes') && cleanOwnedRun
  if (scenario === 'runtime-enable-failure') return fatalIncludes('synthetic Runtime.enable failure') && check('environment-preflight', 'electron-binary-present')?.status === 'PASS' && check('environment-preflight', 'electron-abi-ready')?.status === 'PASS' && check('environment-preflight', 'fixture-resource-dir-owned')?.status === 'PASS' && check('environment-preflight', 'runtime-root-contract')?.status === 'NOT VERIFIED' && check('environment-preflight', 'real-electron-launch')?.status === 'NOT VERIFIED' && check('environment-preflight', 'real-cdp-connection')?.status === 'NOT VERIFIED' && phaseBlocked('resource-library-entry-and-routes') && cleanOwnedRun
  if (scenario === 'root-missing') return fatalIncludes('startup root contract did not fail closed') && check('environment-preflight', 'runtime-root-contract')?.status === 'FAIL' && check('environment-preflight', 'runtime-root-contract')?.evidence?.startupRootProbe?.failClosed === false && phaseBlocked('resource-library-entry-and-routes') && cleanOwnedRun
  if (scenario === 'seed-write-failure') return fatalIncludes('synthetic fixture write failure') && check('environment-preflight', 'fixture-resource-dir-owned')?.status === 'PASS' && check('environment-preflight', 'real-electron-launch')?.status === 'NOT VERIFIED' && phaseBlocked('resource-library-entry-and-routes') && cleanOwnedRun
  if (scenario === 'manifest-failure' || scenario === 'manifest-rename-failure') return !resultPath && failureEvidencePath && failureEvidence?.error?.includes('synthetic atomic manifest') && failureEvidence?.summary?.finalizeCalls === 1 && failureEvidence.summary.success === false && cleanup.ok === true && cleanup.tempRootRemoved === true
  if (scenario === 'delete-failure') return cleanup.ok === false && cleanup.ownedResourceCleanup?.ok === false && cleanup.ownedResourceCleanup?.deleted === false && cleanup.ownedResourceCleanup?.remainingFiles?.length > 0 && cleanup.ownedResourceCleanup?.remainingDirectories?.length > 0 && cleanup.tempRootRemoved === false && check('isolation-and-cleanup', 'cleanup-complete')?.status === 'FAIL'
  if (scenario === 'owner-cleanup-failure') return cleanup.ok === false && cleanup.ownedResourceCleanup?.deleted === false && cleanup.tempRootRemoved === false && check('isolation-and-cleanup', 'own-processes-exited')?.status === 'FAIL' && check('isolation-and-cleanup', 'cleanup-complete')?.status === 'FAIL'
  if (scenario === 'cdp-close-failure') return cleanup.ok === false && cleanup.connectionCloseOk === false && cleanup.remainingConnections?.includes('main') && cleanup.ownedResourceCleanup?.deleted === false && cleanup.tempRootRemoved === false && check('isolation-and-cleanup', 'temp-root-removed')?.status === 'FAIL' && check('isolation-and-cleanup', 'cleanup-complete')?.status === 'FAIL'
  if (scenario === 'port-stuck') return cleanup.ok === false && cleanup.debugPortClosed === false && cleanup.ownedResourceCleanup?.deleted === false && cleanup.tempRootRemoved === false && check('isolation-and-cleanup', 'debug-port-closed')?.status === 'FAIL'
  if (scenario === 'bad-800-mask') return !summary.fatalError && exactFailedCheck('keyboard-and-responsive-geometry', 'overlay-keyboard-boundary') && cleanOwnedRun
  if (scenario === 'false-expression') return fatalIncludes('timeout waiting for resource library route from app entry') && phase('resource-library-entry-and-routes')?.executions === 1 && check('resource-library-entry-and-routes', 'app-entry-to-resource-library')?.status === 'NOT VERIFIED' && check('resource-library-entry-and-routes', 'resource-library-route')?.status === 'NOT VERIFIED' && cleanOwnedRun
  if (scenario === 'wrong-negative-cause') return fatalIncludes('PROBE_UNRELATED_CAPTURE_FAILURE') && check('keyboard-and-responsive-geometry', 'overlay-keyboard-boundary')?.status === 'NOT VERIFIED' && check('keyboard-and-responsive-geometry', 'overlay-keyboard-boundary')?.evidence?.status === 'NOT VERIFIED'
  if (scenario === 'late-safety-read') return cleanup.ok === false && cleanup.finalSafetyReadOk === false && cleanup.finalSafetyError?.includes('PROBE_LATE_SAFETY_READ') && cleanup.ownedResourceCleanup?.deleted === false && check('isolation-and-cleanup', 'cleanup-complete')?.status === 'FAIL'
  if (['expand-no-state-change', 'expand-route-change', 'expand-launches-window', 'expand-duplicate-action'].includes(scenario)) {
    const evidence = check('keyboard-and-responsive-geometry', 'expand-does-not-launch')?.evidence || {}
    if (!check('keyboard-and-responsive-geometry', 'expand-does-not-launch')) return false
    if (scenario === 'expand-no-state-change') return evidence.transition === false && evidence.mutationEvidence?.count === 0
    if (scenario === 'expand-route-change') return evidence.after?.route === '#/resource-library'
    if (scenario === 'expand-launches-window') return evidence.after?.targetsAfter > evidence.after?.targetsBefore
    return evidence.oneExpandMutation === false && (evidence.mutationEvidence?.count || 0) >= 2
  }
  return false
}

async function runSelfTest(scenario) {
  if (RECORDER_NEGATIVE_SCENARIOS.includes(scenario)) return exerciseRecorderNegativeSelfTest(scenario)
  if (scenario === 'expression-guard') return runSyntheticExpressionGuardSelfTest()
  if (scenario === 'exact-target') return runSyntheticExactTargetSelfTest()
  if (scenario === 'cause-mismatch') return runSyntheticFormalSelfTest('wrong-negative-cause', { label: 'cause-mismatch', causeMismatchScenarios: FORMAL_NEGATIVE_SCENARIOS.filter(item => item !== 'wrong-negative-cause') })
  if (FORMAL_SUCCESS_SCENARIOS.includes(scenario) || FORMAL_NEGATIVE_SCENARIOS.includes(scenario)) return runSyntheticFormalSelfTest(scenario === 'formal-contract' ? 'normal' : scenario)
  console.error(`[accept:self-test] unknown scenario rejected: ${scenario}`)
  return false
}

async function runRequestedSelfTests(names) {
  const scenarios = names.includes('all')
    ? ['normal', 'expression-guard', 'exact-target', 'cause-mismatch', 'failure-propagation', 'missing-required', 'duplicate-check', 'unknown-check', 'missing-artifact', 'zero-artifact', 'old-artifact', 'old-current-artifact', 'stale-artifact', 'hash-mismatch', 'wrong-artifact-association', 'same-artifact-path', 'fatal', 'cleanup-failure', 'phase-throw', 'io-throw', 'connect-failure', 'runtime-enable-failure', 'manifest-failure', 'manifest-rename-failure', 'root-missing', 'owner-cleanup-failure', 'delete-failure', 'cdp-close-failure', 'port-stuck', 'port-order', 'bad-800-mask', 'false-expression', 'wrong-negative-cause', 'late-safety-read', 'expand-no-state-change', 'expand-route-change', 'expand-launches-window', 'expand-duplicate-action', 'seed-write-failure', 'formal-contract']
    : names
  let ok = true
  for (const scenario of scenarios) ok = (await runSelfTest(scenario)) && ok
  return ok
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = address && typeof address === 'object' ? address.port : 0
      server.close(error => error ? reject(error) : resolve(port))
    })
  })
}

function isPortOpen(port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ port, host: '127.0.0.1' })
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('error', () => { socket.destroy(); resolve(false) })
    socket.setTimeout(400, () => { socket.destroy(); resolve(false) })
  })
}

function httpGetJson(port, pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}${pathname}`, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { body += chunk })
      response.on('end', () => {
        try { resolve(JSON.parse(body)) } catch (error) { reject(new Error(`invalid JSON from ${pathname}: ${error.message}`)) }
      })
    })
    req.once('error', reject)
    req.setTimeout(1500, () => req.destroy(new Error(`HTTP timeout ${pathname}`)))
  })
}

function httpGetText(port, pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}${pathname}`, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { body += chunk })
      response.on('end', () => resolve({ status: response.statusCode, body }))
    })
    req.once('error', reject)
    req.setTimeout(1500, () => req.destroy(new Error(`HTTP timeout ${pathname}`)))
  })
}

async function waitForCondition(label, predicate, timeoutMs = 30000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await predicate()
      if (value) return value
    } catch (error) { lastError = error }
    await sleep(intervalMs)
  }
  const timeoutError = new Error(`timeout waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`)
  if (lastError?.round23StartupFailure) annotateRound23StartupFailure(timeoutError, lastError.round23StartupFailure.stage, lastError.round23StartupFailure.reason)
  throw timeoutError
}

async function waitForCount(label, readCount, minimum, timeoutMs = 30000, intervalMs = 100) {
  return waitForCondition(label, async () => {
    const value = Number(await readCount())
    return Number.isFinite(value) && value >= minimum ? value : false
  }, timeoutMs, intervalMs)
}

function spawnOwned(command, args, options) {
  const child = spawn(command, args, options)
  const state = { pid: child.pid || null, output: '', error: null, exited: false, exitCode: null, signal: null }
  child.stdout?.on('data', chunk => { state.output += chunk.toString() })
  child.stderr?.on('data', chunk => { state.output += chunk.toString() })
  child.once('error', error => { state.error = error.message; state.exited = true })
  child.once('exit', (code, signal) => { state.exited = true; state.exitCode = code; state.signal = signal })
  return { child, state }
}

function waitForExit(child, timeoutMs = 10000) {
  if (!child || child.exitCode !== null) return Promise.resolve(true)
  return new Promise(resolve => {
    let settled = false
    const finish = value => { if (!settled) { settled = true; resolve(value) } }
    const timer = setTimeout(() => finish(false), timeoutMs)
    child.once('exit', () => { clearTimeout(timer); finish(true) })
    child.once('error', () => { clearTimeout(timer); finish(true) })
  })
}

async function terminateOwnedProcess(entry) {
  if (!entry || !entry.child || entry.state.exited) return { pid: entry?.state?.pid || null, exited: true }
  const pid = entry.state.pid
  if (process.platform === 'win32' && pid) {
    await new Promise(resolve => {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      killer.once('exit', resolve)
      killer.once('error', resolve)
    })
  } else {
    try { entry.child.kill('SIGTERM') } catch (_) {}
  }
  const exited = await waitForExit(entry.child, 12000)
  return { pid, exited }
}

class CdpClient {
  constructor(socket) {
    this.socket = socket
    this.nextId = 0
    this.pending = new Map()
    this.transportError = null
    this.rejectPending = error => {
      for (const [id, pending] of this.pending.entries()) {
        this.pending.delete(id)
        clearTimeout(pending.timer)
        pending.reject(error)
      }
    }
    socket.on('message', raw => {
      let message
      try { message = JSON.parse(raw.toString()) } catch (_) { return }
      if (!message.id || !this.pending.has(message.id)) return
      const pending = this.pending.get(message.id)
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      if (message.error) pending.reject(new Error(message.error.message || 'CDP error'))
      else pending.resolve(message.result)
    })
    socket.on('error', error => {
      this.transportError = error instanceof Error ? error : new Error(String(error))
      this.rejectPending(this.transportError)
    })
    socket.on('close', () => {
      const error = this.transportError || new Error('CDP socket closed')
      this.transportError = error
      this.rejectPending(error)
    })
  }
  static async connect(webSocketUrl) {
    const WebSocket = require('ws')
    const socket = new WebSocket(webSocketUrl)
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
    return new CdpClient(socket)
  }
  send(method, params = {}, timeoutMs = 20000) {
    if (!this.socket || this.socket.readyState !== 1 || this.transportError) {
      return Promise.reject(this.transportError || new Error('CDP socket is not open'))
    }
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout ${method}`)) }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.socket.send(JSON.stringify({ id, method, params }), error => {
          if (!error) return
          const pending = this.pending.get(id)
          if (!pending) return
          this.pending.delete(id)
          clearTimeout(pending.timer)
          reject(error)
        })
      } catch (error) {
        const pending = this.pending.get(id)
        if (!pending) return
        this.pending.delete(id)
        clearTimeout(pending.timer)
        reject(error)
      }
    })
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result?.exceptionDetails) throw new Error(`Runtime.evaluate exception ${JSON.stringify(result.exceptionDetails)}`)
    return result?.result?.value
  }
  close(timeoutMs = 5000) {
    if (!this.socket || this.socket.readyState === 3) return Promise.resolve()
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (error = null) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error) reject(error)
        else resolve()
      }
      const timer = setTimeout(() => finish(new Error(`CDP close timeout after ${timeoutMs}ms`)), timeoutMs)
      this.socket.once('close', () => finish())
      this.socket.once('error', error => finish(error))
      try { this.socket.close() } catch (error) { finish(error) }
    })
  }
}

function createConnectionOwner(options = {}) {
  const connections = new Map()
  return {
    adopt(name, cdp) {
      if (typeof name !== 'string' || name.length === 0) throw new TypeError('connection name must be non-empty')
      if (!cdp || typeof cdp.close !== 'function') throw new TypeError(`connection ${name} is not closable`)
      if (connections.has(name)) throw new Error(`connection already owned: ${name}`)
      connections.set(name, cdp)
      return cdp
    },
    async connect(name, webSocketUrl) {
      const cdp = await (options.connect ? options.connect(name, webSocketUrl) : CdpClient.connect(webSocketUrl))
      this.adopt(name, cdp)
      return cdp
    },
    async close(name) {
      const cdp = connections.get(name)
      if (!cdp) return
      await cdp.close()
      connections.delete(name)
    },
    async closeAll() {
      const errors = []
      for (const name of [...connections.keys()]) {
        try { await this.close(name) } catch (error) { errors.push(new Error(`close ${name}: ${error.message || error}`)) }
      }
      if (errors.length) throw new AggregateError(errors, 'one or more owned CDP connections failed to close')
    },
    names() { return [...connections.keys()] },
  }
}

function createResourceOwner(options = {}) {
  const files = new Map()
  const directories = new Map()
  const processes = new Map()
  let processResults = null
  return {
    registerFile(name, filePath) {
      if (typeof name !== 'string' || !name || !path.isAbsolute(filePath)) throw new TypeError('owned file requires an absolute path and name')
      if (files.has(name)) throw new Error(`owned file already registered: ${name}`)
      if (fs.existsSync(filePath)) throw new Error(`refusing to overwrite pre-existing owned file: ${filePath}`)
      files.set(name, path.resolve(filePath))
      return filePath
    },
    registerDirectory(name, directoryPath) {
      if (typeof name !== 'string' || !name || !path.isAbsolute(directoryPath)) throw new TypeError('owned directory requires an absolute path and name')
      if (directories.has(name)) throw new Error(`owned directory already registered: ${name}`)
      if (fs.existsSync(directoryPath)) throw new Error(`refusing to adopt pre-existing owned directory: ${directoryPath}`)
      directories.set(name, path.resolve(directoryPath))
      return directoryPath
    },
    registerProcess(name, entry) {
      if (typeof name !== 'string' || !name || !entry?.child || !entry?.state) throw new TypeError('owned process entry is invalid')
      if (processes.has(name)) throw new Error(`owned process already registered: ${name}`)
      processes.set(name, entry)
      return entry
    },
    async stopProcesses() {
      const failures = []
      if (processResults) return { processResults, failures: [], allExited: processResults.length === processes.size && processResults.every(item => item.exited) }
      processResults = []
      for (const [name, entry] of processes) {
        try {
           const result = await (options.terminateProcess || terminateOwnedProcess)(entry)
          processResults.push({ name, ...result })
          if (!result.exited) failures.push(`owned process did not exit: ${name}`)
        } catch (error) {
          failures.push(`owned process ${name}: ${error.message || error}`)
          processResults.push({ name, pid: entry.state.pid, exited: false, error: String(error) })
        }
      }
      const allExited = processResults.length === processes.size && processResults.every(item => item.exited)
      if (!allExited) failures.push('owned process tree was not fully confirmed exited')
      return { processResults, failures, allExited }
    },
    async removeResources() {
      const failures = []
      for (const [name, filePath] of files) {
        try {
          if (fs.existsSync(filePath)) (options.removeFile || (target => fs.rmSync(target, { force: true })))(filePath)
          if (fs.existsSync(filePath)) failures.push(`owned file remained: ${name}:${filePath}`)
        } catch (error) { failures.push(`owned file ${name}: ${error.message || error}`) }
      }
      for (const [name, directoryPath] of directories) {
        try {
          if (fs.existsSync(directoryPath)) (options.removeDirectory || (target => fs.rmSync(target, { recursive: true, force: true })))(directoryPath)
          if (fs.existsSync(directoryPath)) failures.push(`owned directory remained: ${name}:${directoryPath}`)
        } catch (error) { failures.push(`owned directory ${name}: ${error.message || error}`) }
      }
      return { failures, remainingFiles: [...files.values()].filter(filePath => fs.existsSync(filePath)), remainingDirectories: [...directories.values()].filter(directoryPath => fs.existsSync(directoryPath)) }
    },
    async cleanup(options = {}) {
      const stopped = await this.stopProcesses()
      const failures = [...stopped.failures]
      const disposableDeleteAllowed = options.allowDelete === true && stopped.allExited
      let removed = { failures: [], remainingFiles: [...files.values()].filter(filePath => fs.existsSync(filePath)), remainingDirectories: [...directories.values()].filter(directoryPath => fs.existsSync(directoryPath)) }
      if (disposableDeleteAllowed) removed = await this.removeResources()
      else failures.push('owned files and directories were retained because global cleanup safety was not confirmed')
      failures.push(...removed.failures)
      return { ok: failures.length === 0, processResults: stopped.processResults, failures, remainingFiles: removed.remainingFiles, remainingDirectories: removed.remainingDirectories, disposableDeleteAllowed, deleted: disposableDeleteAllowed && removed.remainingFiles.length === 0 && removed.remainingDirectories.length === 0 }
    },
    names() { return { files: [...files.keys()], directories: [...directories.keys()], processes: [...processes.keys()] } },
  }
}

async function listCdpTargets(port) {
  try { const result = await httpGetJson(port, '/json'); return Array.isArray(result) ? result : [] } catch (_) { return [] }
}

async function connectRound23BrowserCdp(port, connectionOwner, options = {}) {
  if (options.browserCdp) return options.browserCdp
  if (typeof options.connectBrowserCdp === 'function') {
    const cdp = await options.connectBrowserCdp(port)
    if (!cdp || typeof cdp.send !== 'function') throw new TypeError('injected browser-level CDP connection is invalid')
    if (typeof cdp.close === 'function') connectionOwner.adopt('round23-browser', cdp)
    return cdp
  }
  const version = await httpGetJson(port, '/json/version')
  if (typeof version?.webSocketDebuggerUrl !== 'string') throw new Error('browser-level CDP endpoint is missing')
  const parsed = new URL(version.webSocketDebuggerUrl)
  if (parsed.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname.toLowerCase()) || Number(parsed.port) !== port) throw new Error('browser-level CDP endpoint is outside the owned loopback port')
  const browserUrl = `ws://127.0.0.1:${port}${parsed.pathname}${parsed.search}`
  return connectionOwner.connect('round23-browser', browserUrl)
}

async function connectMainTarget(port, electronEntry, connectionOwner, io = {}) {
  const targetList = io.listTargets || listCdpTargets
  const discoveryWait = io.waitForCondition || waitForCondition
  let page
  try {
    page = await discoveryWait('Electron CDP main page target', async () => {
      if (electronEntry.state.exited) {
        throw annotateRound23StartupFailure(new Error(`Electron exited before main document ready code=${electronEntry.state.exitCode} signal=${electronEntry.state.signal}`), ROUND23_STARTUP_STAGES.TARGET_DISCOVERY_CONNECTION, ROUND23_STARTUP_REASONS.ELECTRON_EXITED)
      }
      const targets = await targetList(port)
      return targets.find(target => target.type === 'page' && target.webSocketDebuggerUrl && /localhost:5173/.test(target.url || '')) || false
    }, 60000, 200)
  } catch (error) {
    throw annotateRound23StartupFailure(error, ROUND23_STARTUP_STAGES.TARGET_DISCOVERY_CONNECTION, error?.round23StartupFailure?.reason || ROUND23_STARTUP_REASONS.TARGET_DISCOVERY_CONNECTION_FAILED)
  }
  if (!page || typeof page.webSocketDebuggerUrl !== 'string') throw annotateRound23StartupFailure(new Error('CDP main page target missing'), ROUND23_STARTUP_STAGES.TARGET_DISCOVERY_CONNECTION, ROUND23_STARTUP_REASONS.TARGET_DISCOVERY_CONNECTION_FAILED)
  let cdp
  try {
    cdp = await (io.connect ? io.connect('main', page.webSocketDebuggerUrl) : connectionOwner.connect('main', page.webSocketDebuggerUrl))
  } catch (error) {
    throw annotateRound23StartupFailure(error, ROUND23_STARTUP_STAGES.TARGET_DISCOVERY_CONNECTION, ROUND23_STARTUP_REASONS.TARGET_DISCOVERY_CONNECTION_FAILED)
  }
  if (io.connect) connectionOwner.adopt('main', cdp)
  try {
    try {
      await cdp.send('Runtime.enable')
      await cdp.send('Page.enable')
    } catch (error) {
      throw annotateRound23StartupFailure(error, ROUND23_STARTUP_STAGES.RUNTIME_PAGE_ENABLE, ROUND23_STARTUP_REASONS.RUNTIME_PAGE_ENABLE_FAILED)
    }
    await waitForMainDocumentReady(cdp, page, electronEntry, io)
  } catch (error) {
    try { await connectionOwner.close('main') } catch (_) {}
    throw error
  }
  return { cdp, page }
}

async function waitForMainDocumentReady(cdp, page, electronEntry, io = {}) {
  let terminalError = null
  const wait = io.waitForCondition || waitForCondition
  const timeoutMs = Number.isFinite(io.documentReadyTimeoutMs) ? io.documentReadyTimeoutMs : 60000
  const intervalMs = Number.isFinite(io.documentReadyIntervalMs) ? io.documentReadyIntervalMs : 200
  let ready
  try {
    ready = await wait('Electron main application document', async () => {
    if (electronEntry?.state?.exited) {
      terminalError = annotateRound23StartupFailure(new Error(`Electron exited before main document ready code=${electronEntry.state.exitCode} signal=${electronEntry.state.signal}`), ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, ROUND23_STARTUP_REASONS.ELECTRON_EXITED)
      return true
    }
    try {
      let frameTree
      try {
        frameTree = await cdp.send('Page.getFrameTree')
      } catch (error) {
        throw annotateRound23StartupFailure(error, ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, ROUND23_STARTUP_REASONS.CDP_FRAME_READ_FAILED)
      }
      const mainFrame = frameTree?.frameTree?.frame
      if (!mainFrame || typeof mainFrame.url !== 'string' || typeof mainFrame.id !== 'string') throw createRound23StartupFailure(ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, ROUND23_STARTUP_REASONS.MAIN_FRAME_EVIDENCE_MISSING)
      const classify = value => {
        if (typeof value !== 'string' || value.length === 0) return { scheme: 'empty', devOriginAllowed: false, appShellPath: false }
        let parsed
        try { parsed = new URL(value) } catch (_) { return { scheme: 'other', devOriginAllowed: false, appShellPath: false } }
        const protocol = parsed.protocol.toLowerCase()
        const scheme = protocol === 'http:' ? 'http' : protocol === 'https:' ? 'https' : protocol === 'file:' ? 'file' : protocol === 'about:' ? 'about' : protocol === 'chrome-error:' ? 'chrome-error' : 'other'
        return {
          scheme,
          devOriginAllowed: scheme === 'http' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') && parsed.port === '5173',
          appShellPath: parsed.pathname === '/' || parsed.pathname === '/index.html',
        }
      }
      const frame = classify(mainFrame.url)
      let runtime
      try {
        runtime = await cdp.evaluate(`(() => {
        const classify = value => {
          if (typeof value !== 'string' || value.length === 0) return { scheme: 'empty', devOriginAllowed: false, appShellPath: false }
          let parsed
          try { parsed = new URL(value) } catch (_) { return { scheme: 'other', devOriginAllowed: false, appShellPath: false } }
          const protocol = parsed.protocol.toLowerCase()
          const scheme = protocol === 'http:' ? 'http' : protocol === 'https:' ? 'https' : protocol === 'file:' ? 'file' : protocol === 'about:' ? 'about' : protocol === 'chrome-error:' ? 'chrome-error' : 'other'
          return {
            scheme,
            devOriginAllowed: scheme === 'http' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') && parsed.port === '5173',
            appShellPath: parsed.pathname === '/' || parsed.pathname === '/index.html',
          }
        }
        return {
          topFrame: window.top === window && window.parent === window,
          location: classify(window.location?.href),
          document: classify(document.documentURI),
          locationExactAboutBlank: window.location?.href === 'about:blank',
          documentExactAboutBlank: document.documentURI === 'about:blank',
          readyState: document.readyState,
          preloadReady: Boolean(window.electronAPI && typeof window.electronAPI.getSaveDataDirectory === 'function'),
        }
        })()`)
      } catch (error) {
        throw annotateRound23StartupFailure(error, ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, ROUND23_STARTUP_REASONS.CDP_RUNTIME_EVALUATE_FAILED)
      }
      if (!runtime || typeof runtime !== 'object' || !runtime.location || !runtime.document || typeof runtime.readyState !== 'string' || typeof runtime.topFrame !== 'boolean' || typeof runtime.preloadReady !== 'boolean' || typeof runtime.locationExactAboutBlank !== 'boolean' || typeof runtime.documentExactAboutBlank !== 'boolean') throw createRound23StartupFailure(ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, ROUND23_STARTUP_REASONS.RUNTIME_EVIDENCE_MALFORMED)
      if (!['loading', 'interactive', 'complete'].includes(runtime.readyState)) throw createRound23StartupFailure(ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, ROUND23_STARTUP_REASONS.RUNTIME_EVIDENCE_MALFORMED)
      const schemes = [frame.scheme, runtime.location.scheme, runtime.document.scheme]
      if (schemes.includes('chrome-error')) throw annotateRound23StartupFailure(new Error('terminal chrome-error'), ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, ROUND23_STARTUP_REASONS.CHROME_ERROR)
      if (runtime.topFrame !== true) throw annotateRound23StartupFailure(new Error('unexpected non-main-frame'), ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, ROUND23_STARTUP_REASONS.NON_MAIN_FRAME)
      const target = classify(page?.url)
      const initialEmptyDocument = mainFrame.url === ':' && page?.type === 'page' && target.devOriginAllowed && target.appShellPath && mainFrame.parentId == null && (mainFrame.unreachableUrl == null || mainFrame.unreachableUrl === '') && runtime.topFrame === true && runtime.locationExactAboutBlank === true && runtime.documentExactAboutBlank === true
      if (initialEmptyDocument) return false
      const frameIsApplication = frame.devOriginAllowed && frame.appShellPath
      const runtimeIsApplication = runtime.location.devOriginAllowed && runtime.location.appShellPath && runtime.document.devOriginAllowed && runtime.document.appShellPath
      const frameAndRuntimeAgree = frame.scheme === runtime.document.scheme && frame.devOriginAllowed === runtime.document.devOriginAllowed && frame.appShellPath === runtime.document.appShellPath
      const readinessFacts = [
        { name: 'main-frame', value: frame },
        { name: 'location', value: runtime.location },
        { name: 'document', value: runtime.document },
      ]
      const terminalFact = readinessFacts.find(fact => !((fact.value.scheme === 'about' || fact.value.scheme === 'empty') || (fact.value.devOriginAllowed && fact.value.appShellPath)))
      if (terminalFact) {
        const reasonByFact = { 'main-frame': ROUND23_STARTUP_REASONS.UNEXPECTED_EXTERNAL_MAIN_FRAME, location: ROUND23_STARTUP_REASONS.UNEXPECTED_EXTERNAL_LOCATION, document: ROUND23_STARTUP_REASONS.UNEXPECTED_EXTERNAL_DOCUMENT }
        const messageByFact = { 'main-frame': 'unexpected non-application main-frame', location: 'unexpected non-application', document: 'unexpected non-application' }
        throw annotateRound23StartupFailure(new Error(messageByFact[terminalFact.name] || 'unexpected non-application'), ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, reasonByFact[terminalFact.name] || ROUND23_STARTUP_REASONS.UNKNOWN_FAILURE)
      }
      if (!frameIsApplication || !runtimeIsApplication || !frameAndRuntimeAgree || runtime.topFrame !== true || !['interactive', 'complete'].includes(runtime.readyState) || !runtime.preloadReady) return false
      return { frameId: mainFrame.id, pageTargetId: page.id, readyState: runtime.readyState }
    } catch (error) {
      terminalError = error
      return true
    }
    }, timeoutMs, intervalMs)
  } catch (error) {
    if (error?.round23StartupFailure) throw error
    throw annotateRound23StartupFailure(error, ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, ROUND23_STARTUP_REASONS.READINESS_TIMEOUT)
  }
  if (terminalError) throw terminalError
  return ready
}

const RESOURCE_LIBRARY_ENTRY_LABELS = Object.freeze(['资源库', 'Resource Library'])
const INITIAL_DESKTOP_VIEWPORT = Object.freeze({ width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
const INITIAL_DESKTOP_VIEWPORT_READ_EXPRESSION = '({ width: window.innerWidth, height: window.innerHeight })'
const RESOURCE_LIBRARY_APP_READY_EXPRESSION = `(() => {
  const appRoot = document.querySelector('#app')
  const mounted = Boolean(appRoot && appRoot.hasAttribute('data-v-app'))
  const navigationRoots = Array.from(document.querySelectorAll('#app-primary-navigation'))
  const navigationRoot = navigationRoots.length === 1 ? navigationRoots[0] : null
  const navigationMenus = navigationRoot ? Array.from(navigationRoot.querySelectorAll('.grm-desktop-navigation__menu')) : []
  const navigation = navigationMenus.length === 1 ? navigationMenus[0] : null
  const bootOverlay = document.querySelector('.grm-desktop-boot-overlay')
  const navigationStyle = navigationRoot ? getComputedStyle(navigationRoot) : null
  const navigationVisible = Boolean(navigationRoot && navigationStyle && navigationStyle.display !== 'none' && navigationStyle.visibility !== 'hidden' && navigationStyle.pointerEvents !== 'none')
  const navigationDomReady = Boolean(navigation && navigation.querySelector('.grm-desktop-navigation__item-wrapper'))
  return {
    mounted,
    navigationPresent: Boolean(navigationRoot),
    navigationDomReady,
    bootVisible: Boolean(bootOverlay),
    navigationVisible,
    appReady: mounted && Boolean(navigationRoot) && navigationDomReady && !bootOverlay && navigationVisible,
  }
})()`
const RESOURCE_LIBRARY_ENTRY_ROUTE_EXPRESSION = 'window.location.hash === "#/resource-library" && !!document.querySelector(".resource-library-route")'

function resourceLibraryEntryExpression(kind = 'state') {
  const labels = JSON.stringify(RESOURCE_LIBRARY_ENTRY_LABELS)
  const target = kind === 'target'
  return `(() => {
    const labels = new Set(${labels})
    const roots = Array.from(document.querySelectorAll('#app-primary-navigation'))
    const root = roots.length === 1 ? roots[0] : null
    const navigationMenus = root ? Array.from(root.querySelectorAll('.grm-desktop-navigation__menu')) : []
    const nav = navigationMenus.length === 1 ? navigationMenus[0] : null
    const candidates = nav ? Array.from(nav.querySelectorAll('.grm-desktop-navigation__primary-rail button.grm-desktop-navigation__rail-item[data-view-id], .grm-desktop-navigation__category-footer button.grm-desktop-navigation__category-item[data-view-id]')) : []
    const matches = candidates.filter(node => node.getAttribute('data-view-id') === 'resource-library' && labels.has(String(node.getAttribute('aria-label') || '')))
    ${target ? 'return matches.length === 1 ? matches[0] : null' : `
    const hash = String(window.location.hash || '')
    const routeState = hash === '' || hash === '#/' ? 'home' : hash === '#/resource-library' ? 'resource-library' : hash === '#/search' ? 'search' : 'other'
    return { navPresent: Boolean(root && nav), navItemCount: candidates.length, candidateCount: matches.length, routeState, marker: !!document.querySelector('.resource-library-route') }`}
  })()`
}

function resourceLibraryBreadcrumbExpression(expectedRootLabel, output = 'state') {
  const expectedLabelCheck = expectedRootLabel === undefined ? 'true' : `rootLabel === ${JSON.stringify(String(expectedRootLabel))}`
  const returnExpression = output === 'root' ? 'state.rootState' : 'state'
  return `(() => {
    const containers = Array.from(document.querySelectorAll('.resource-library-folder-tree__breadcrumb'))
    const container = containers.length === 1 ? containers[0] : null
    const crumbs = container ? Array.from(container.querySelectorAll('.resource-library-folder-tree__crumb')) : []
    const roots = crumbs.filter(crumb => crumb.classList.contains('resource-library-folder-tree__crumb--root'))
    const root = roots.length === 1 ? roots[0] : null
    const rootLabel = String(root?.textContent || '').replace(/\\s+/g, ' ').trim()
    const folderSegments = crumbs.filter(crumb => !crumb.classList.contains('resource-library-folder-tree__crumb--root'))
    const rootState = containers.length === 1 && roots.length === 1 && !!root && root.tagName === 'SPAN' && root.getAttribute('aria-current') === 'true' && crumbs.length === 1 && folderSegments.length === 0 && rootLabel.length > 0 && (${expectedLabelCheck})
    const state = {
      containerCount: containers.length,
      crumbCount: crumbs.length,
      rootCount: roots.length,
      rootTag: root?.tagName || null,
      rootCurrent: root?.getAttribute('aria-current') || null,
      rootLabel,
      rootClassName: root ? String(root.className || '').replace(/\\s+/g, ' ').trim() : null,
      folderSegmentCount: folderSegments.length,
      rootState,
    }
    return ${returnExpression}
  })()`
}

function dispatchPhysicalClick(cdp, rect) {
  return (async () => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  })()
}

async function setInitialDesktopViewport(cdp, entry, options = {}) {
  if (options.tempRoot && options.syntheticIo !== true) {
    const nativeExpression = '({ width:innerWidth, height:innerHeight, availableWidth:screen.availWidth, availableHeight:screen.availHeight })'
    const before = await cdp.evaluate(nativeExpression)
    if (!before || ![before.width, before.height, before.availableWidth, before.availableHeight].every(value => Number.isFinite(value) && value > 0)) throw new Error('native input viewport malformed')
    if (before.width < 1440 || before.height < 900) {
      if (before.availableWidth < 1440 || before.availableHeight < 900) throw new Error('screen cannot contain the required physical input viewport')
      await cdp.evaluate('(async () => { if (typeof window.electronAPI?.maximizeWindow !== "function") throw new Error("owned maximize API absent"); const result = await window.electronAPI.maximizeWindow(); if (result?.ok === false) throw new Error("owned maximize rejected: " + result.code); return true })()')
      await waitForDomState(cdp, 'innerWidth >= 1440 && innerHeight >= 900', 'owned native input viewport', 3000)
    }
    const after = await cdp.evaluate(nativeExpression)
    if (!after || after.width < 1440 || after.height < 900) throw new Error('native input viewport remains too small')
    entry.info('nativeViewport', { before, after })
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...INITIAL_DESKTOP_VIEWPORT })
  const readViewport = async () => {
    const value = await cdp.evaluate(INITIAL_DESKTOP_VIEWPORT_READ_EXPRESSION)
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Number.isInteger(value.width) || !Number.isInteger(value.height)) {
      throw new Error('initial desktop viewport readback malformed')
    }
    return value.width === INITIAL_DESKTOP_VIEWPORT.width && value.height === INITIAL_DESKTOP_VIEWPORT.height ? value : false
  }
  const firstRead = await readViewport()
  let viewport = firstRead
  if (!viewport) {
    let readError = null
    const terminalReadError = {}
    const readForWait = async () => {
      try { return await readViewport() } catch (error) { readError = error; return terminalReadError }
    }
    try {
      viewport = await (options.waitForCondition || waitForCondition)('initial desktop viewport', readForWait, 5000, 100)
    } catch (error) {
      if (readError) throw readError
      throw error
    }
    if (readError) throw readError
  }
  entry.info('initialViewport', {
    stage: 'verified',
    requested: { ...INITIAL_DESKTOP_VIEWPORT },
    actual: { width: viewport.width, height: viewport.height },
    verified: true,
  })
  return { width: viewport.width, height: viewport.height }
}

async function waitForResourceLibraryRoute(cdp, options = {}) {
  const now = options.entryNow || Date.now
  const wait = options.entrySleep || sleep
  const deadline = now() + 30000
  while (now() < deadline) {
    const ready = await cdp.evaluate(RESOURCE_LIBRARY_ENTRY_ROUTE_EXPRESSION)
    if (ready) return ready
    await wait(150)
  }
  throw new Error('timeout waiting for resource library route from app entry')
}

async function waitForResourceLibraryAppReady(cdp, options = {}) {
  const now = options.entryNow || Date.now
  const wait = options.entrySleep || sleep
  const timeoutMs = Number.isFinite(options.appReadyTimeoutMs) ? options.appReadyTimeoutMs : 30000
  const intervalMs = Number.isFinite(options.appReadyIntervalMs) ? options.appReadyIntervalMs : 150
  const electronEntry = options.electronEntry
  const deadline = now() + timeoutMs
  let lastState = null
  while (now() < deadline) {
    if (electronEntry?.state?.exited) {
      throw annotateRound23StartupFailure(new Error(`Electron exited before application ready code=${electronEntry.state.exitCode} signal=${electronEntry.state.signal}`), ROUND23_STARTUP_STAGES.MAIN_DOCUMENT_READINESS, ROUND23_STARTUP_REASONS.ELECTRON_EXITED)
    }
    const state = await cdp.evaluate(RESOURCE_LIBRARY_APP_READY_EXPRESSION)
    if (!state || typeof state !== 'object' || Array.isArray(state) || typeof state.mounted !== 'boolean' || typeof state.navigationPresent !== 'boolean' || typeof state.navigationDomReady !== 'boolean' || typeof state.bootVisible !== 'boolean' || typeof state.navigationVisible !== 'boolean' || typeof state.appReady !== 'boolean') {
      throw new Error('application readiness evidence malformed')
    }
    if (state.appReady) return state
    lastState = state
    const remaining = deadline - now()
    if (remaining <= 0) break
    await wait(Math.min(intervalMs, remaining))
  }
  throw new Error(`timeout waiting for application ready: ${JSON.stringify(lastState)}`)
}

async function resolvePhysicalTarget(cdp, probeExpression, scrollExpression, label) {
  let probe = await cdp.evaluate(probeExpression)
  if (!probe?.exists) throw new Error(`physical target missing: ${label}; probe=${JSON.stringify(probe)}`)
  if (!probe.ready && scrollExpression) {
    const scrollResult = await cdp.evaluate(scrollExpression)
    if (!scrollResult?.scrolled) throw new Error(`physical target could not be scrolled into view: ${label}; probe=${JSON.stringify({ probe, scrollResult })}`)
    await sleep(25)
    probe = await cdp.evaluate(probeExpression)
  }
  if (!probe?.ready) throw new Error(`physical target is not safely interactable: ${label}; probe=${JSON.stringify(probe)}`)
  return probe
}

function physicalProbeExpression(selectorExpression, matcherExpression = 'true') {
  return `(() => {
    const el = (${selectorExpression});
    if (!el) return { exists: false, selector: ${JSON.stringify(selectorExpression)} };
    const r = el.getBoundingClientRect();
    const intersection = { left: Math.max(r.left, 0), top: Math.max(r.top, 0), right: Math.min(r.right, window.innerWidth), bottom: Math.min(r.bottom, window.innerHeight) };
    const clipping = [];
    const clips = value => ['hidden', 'clip', 'auto', 'scroll', 'overlay'].includes(value);
    const effectiveOverflow = (style, axis) => {
      const value = style[axis];
      return value && value !== 'visible' ? value : style.overflow || value || 'visible';
    };
    for (let ancestor = el.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const ancestorStyle = getComputedStyle(ancestor);
      const overflowX = effectiveOverflow(ancestorStyle, 'overflowX');
      const overflowY = effectiveOverflow(ancestorStyle, 'overflowY');
      const clipX = clips(overflowX);
      const clipY = clips(overflowY);
      if (!clipX && !clipY) continue;
      const ar = ancestor.getBoundingClientRect();
      const before = { ...intersection };
      if (clipX) {
        intersection.left = Math.max(intersection.left, ar.left);
        intersection.right = Math.min(intersection.right, ar.right);
      }
      if (clipY) {
        intersection.top = Math.max(intersection.top, ar.top);
        intersection.bottom = Math.min(intersection.bottom, ar.bottom);
      }
      clipping.push({ tag: ancestor.tagName, className: String(ancestor.className || ''), rect: { left: ar.left, top: ar.top, right: ar.right, bottom: ar.bottom }, clipX, clipY, intersection: { left: intersection.left, top: intersection.top, right: intersection.right, bottom: intersection.bottom }, inside: intersection.right > intersection.left && intersection.bottom > intersection.top, previousIntersection: before });
    }
    const visibleWidth = Math.max(0, intersection.right - intersection.left);
    const visibleHeight = Math.max(0, intersection.bottom - intersection.top);
    const clipSafe = visibleWidth > 0 && visibleHeight > 0;
    let cx = r.left + r.width / 2;
    let cy = r.top + r.height / 2;
    const centerVisible = clipSafe && cx >= intersection.left && cx < intersection.right && cy >= intersection.top && cy < intersection.bottom;
    if (clipSafe && !centerVisible) {
      cx = intersection.left + visibleWidth / 2;
      cy = intersection.top + visibleHeight / 2;
    }
    const pointInViewport = cx >= 0 && cy >= 0 && cx < window.innerWidth && cy < window.innerHeight;
    const pointInVisibleIntersection = clipSafe && cx >= intersection.left && cx < intersection.right && cy >= intersection.top && cy < intersection.bottom;
    let interactable = true;
    const suppression = [];
    for (let current = el; current; current = current.parentElement) {
      const currentStyle = getComputedStyle(current);
      let disabled = current.disabled === true;
      try { disabled = disabled || current.matches?.(':disabled') === true; } catch {}
      const reasons = [];
      if (current.hidden || current.hasAttribute('hidden')) reasons.push('hidden');
      if (currentStyle.display === 'none') reasons.push('display-none');
      if (currentStyle.visibility === 'hidden' || currentStyle.visibility === 'collapse') reasons.push('visibility-hidden');
      if (currentStyle.contentVisibility === 'hidden') reasons.push('content-visibility-hidden');
      if (current === el && currentStyle.pointerEvents === 'none') reasons.push('pointer-events-none');
      if (current.getAttribute('aria-hidden') === 'true') reasons.push('aria-hidden');
      if (current.inert === true || current.hasAttribute('inert')) reasons.push('inert');
      if (current.getAttribute('aria-disabled') === 'true') reasons.push('aria-disabled');
      if (disabled) reasons.push('disabled');
      const opacity = Number.parseFloat(currentStyle.opacity);
      if (Number.isFinite(opacity) && opacity === 0) reasons.push('opacity-zero');
      if (reasons.length > 0) suppression.push({ tag: current.tagName, className: String(current.className || ''), reasons });
    }
    interactable = suppression.length === 0;
    const viewport = r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight;
    const hit = pointInViewport ? document.elementFromPoint(cx, cy) : null;
    const hitTarget = !!hit && (hit === el || el.contains(hit));
    const visibleIntersection = { left: intersection.left, top: intersection.top, right: Math.max(intersection.left, intersection.right), bottom: Math.max(intersection.top, intersection.bottom), width: visibleWidth, height: visibleHeight };
    return { exists: true, ready: r.width > 0 && r.height > 0 && pointInViewport && pointInVisibleIntersection && interactable && clipSafe && hitTarget && (${matcherExpression}), x: cx, y: cy, w: r.width, h: r.height, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, viewport, pointInViewport, pointInVisibleIntersection, visibleIntersection, interactable, suppression, clipSafe, clipping, hitTarget, hitTag: hit?.tagName || null, hitClassName: String(hit?.className || ''), selector: ${JSON.stringify(selectorExpression)} };
  })()`
}

function physicalScrollExpression(selectorExpression) {
  return `(() => { const el = (${selectorExpression}); if (!el || typeof el.scrollIntoView !== 'function') return { scrolled: false, reason: 'missing-scroll-target' }; el.scrollIntoView({ block: 'center', inline: 'nearest' }); return { scrolled: true }; })()`
}

async function physicalClick(cdp, selector, label = selector) {
  const selectorExpression = `document.querySelector(${JSON.stringify(selector)})`
  const rect = await resolvePhysicalTarget(cdp, physicalProbeExpression(selectorExpression), physicalScrollExpression(selectorExpression), label)
  await dispatchPhysicalClick(cdp, rect)
  return rect
}

async function waitForDomState(cdp, expression, label, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs
  do {
    const state = await cdp.evaluate(expression)
    if (state) return state
    await sleep(25)
  } while (Date.now() < deadline)
  throw new Error(`timeout waiting for DOM state: ${label}`)
}

function physicalNamedTargetExpression(text, candidatesSelector) {
  const expected = JSON.stringify(text)
  return `(() => {
    const expected = ${expected}
    const candidates = Array.from(document.querySelectorAll(${JSON.stringify(candidatesSelector)}))
    const describe = node => {
      const aria = node.getAttribute('aria-label')?.trim() || ''
      const ownName = node.classList.contains('folder-card')
        ? Array.from(node.children).find(child => child.classList?.contains('folder-card-name'))?.textContent?.trim() || ''
        : node.querySelector('.media-title')?.textContent?.trim() || node.querySelector('.media-image img[alt]')?.getAttribute('alt')?.trim() || ''
      return { node, identities: [aria, ownName].filter(Boolean), aria, ownName }
    }
    const described = candidates.map(describe)
    const exactMatches = described.filter(item => item.identities.includes(expected))
    if (exactMatches.length !== 1) {
      throw new Error('physical target name must resolve to exactly one own-name node with exact identity: expected=' + expected + '; exactMatches=' + exactMatches.length + '; candidates=' + JSON.stringify(described.map(item => item.identities)))
    }
    return exactMatches[0].node
  })()`
}

const ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR = '.resource-content > .resource-collection > .resource-collection__items > .resource-collection__item > .media-card--resource-library'
const ROUND23_PRIMARY_CHILD_FOLDER_SELECTOR = '.resource-content > .resource-collection > .resource-collection__items > .resource-collection__item > .folder-card--resource-library[aria-label="Round23 子文件夹"]'

async function physicalClickByText(cdp, text, label = text, candidatesSelector = '.media-card,.folder-card', clickableChildSelector = null) {
  const namedCardExpression = physicalNamedTargetExpression(text, candidatesSelector)
  const selectorExpression = clickableChildSelector
    ? `(() => { const card = (${namedCardExpression}); return card.querySelector(${JSON.stringify(clickableChildSelector)}); })()`
    : namedCardExpression
  const rect = await resolvePhysicalTarget(cdp, physicalProbeExpression(selectorExpression), physicalScrollExpression(selectorExpression), label)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  return rect
}

async function physicalClickTreeRow(cdp, name, selectorSuffix = '', label = name) {
  const selectorExpression = `(() => { const row = Array.from(document.querySelectorAll('.resource-library-folder-tree__row')).find(node => node.querySelector('.resource-library-folder-tree__row-name')?.textContent?.trim() === ${JSON.stringify(name)}); return row ? (${selectorSuffix ? `row.querySelector(${JSON.stringify(selectorSuffix)})` : 'row'}) : null; })()`
  if (selectorSuffix === '.resource-library-folder-tree__window-btn') {
    const rowExpression = `(() => { const rows = Array.from(document.querySelectorAll('.resource-library-folder-tree__row')).filter(row => row.getAttribute('role') === 'treeitem' && row.getAttribute('aria-level') === '1' && row.querySelector('.resource-library-folder-tree__row-name')?.textContent?.trim() === ${JSON.stringify(name)}); return rows.length === 1 ? rows[0] : null; })()`
    const rowRect = await resolvePhysicalTarget(cdp, physicalProbeExpression(rowExpression), physicalScrollExpression(rowExpression), `${label} safe tree row hover target`)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rowRect.x, y: rowRect.y })
  }
  const rect = await resolvePhysicalTarget(cdp, physicalProbeExpression(selectorExpression), physicalScrollExpression(selectorExpression), label)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  return rect
}

const ROUND23_TREE_EXPANSION_WAIT_LABEL = 'root tree expansion'
const ROUND23_TREE_EXPANSION_TIMEOUT_MS = 12000
const ROUND23_TREE_EXPANSION_INTERVAL_MS = 150
const ROUND23_TREE_CLICK_OBSERVATION_KEY = '__round23TreeClickObservationV1'
const ROUND23_TREE_CLICK_EVENT_TYPES = ['mousedown', 'mouseup', 'click']
const ROUND23_TREE_CLICK_HIT_CATEGORIES = ['target', 'target-descendant', 'other', 'none']

function round23TreeClickObservationInstallExpression() {
  return `(() => { /* ROUND23_TREE_CLICK_OBSERVATION_INSTALL */
    const key = ${JSON.stringify(ROUND23_TREE_CLICK_OBSERVATION_KEY)}
    const eventTypes = ${JSON.stringify(ROUND23_TREE_CLICK_EVENT_TYPES)}
    const finite = value => Number.isFinite(value) ? Math.round(value * 100) / 100 : null
    const emptyEvents = () => Object.fromEntries(['capture', 'target', 'bubble'].map(stage => [stage, Object.fromEntries(eventTypes.map(type => [type, null]))]))
    const now = () => typeof performance?.now === 'function' ? performance.now() : Date.now()
    const startedAt = now()
    const rowClass = row => {
      if (!row || row.nodeType !== 1) return 'other'
      const level = row.getAttribute('aria-level')
      const name = String(row.querySelector('.resource-library-folder-tree__row-name')?.textContent || '').replace(/\\s+/g, ' ').trim()
      if (level === '1' && name === 'Round23 根文件夹') return 'root'
      if (level === '2' && name === 'Round23 子文件夹') return 'child'
      if (level === '3' && name === 'Round23 孙文件夹') return 'grandchild'
      return 'other'
    }
    const rows = () => Array.from(document.querySelectorAll('.resource-library-folder-tree__row'))
    const rootRows = rows().filter(row => rowClass(row) === 'root')
    const root = rootRows.length === 1 ? rootRows[0] : null
    const candidates = root ? Array.from(root.querySelectorAll('button.resource-library-folder-tree__chevron')) : []
    const target = candidates.length === 1 ? candidates[0] : null
    const originalTarget = target
    const identityMap = new WeakMap()
    let nextIdentity = 0
    const identityToken = node => {
      if (!node || node.nodeType !== 1) return null
      const existing = identityMap.get(node)
      if (existing) return existing
      if (nextIdentity >= 8) return null
      const token = 'tree-target-' + String(nextIdentity + 1)
      nextIdentity += 1
      identityMap.set(node, token)
      return token
    }
    const targetResolution = {
      rootRowCount: rootRows.length,
      uniqueRootRow: rootRows.length === 1,
      chevronCandidateCount: candidates.length,
      uniqueTarget: candidates.length === 1,
      targetResolved: !!target,
      targetInsideRoot: !!target && !!root && root.contains(target),
      tagName: target?.tagName === 'BUTTON' ? 'BUTTON' : target ? 'other' : null,
      isButton: target?.tagName === 'BUTTON',
    }
    const rectOf = node => {
      if (!node || typeof node.getBoundingClientRect !== 'function') return null
      const value = node.getBoundingClientRect()
      return { left: finite(value.left), top: finite(value.top), right: finite(value.right), bottom: finite(value.bottom), width: finite(value.width), height: finite(value.height) }
    }
    const clips = value => ['hidden', 'clip', 'auto', 'scroll', 'overlay'].includes(value)
    const overflow = (style, axis) => style ? (style[axis] || style.overflow || 'visible') : 'visible'
    const viewport = () => ({ width: finite(window.innerWidth), height: finite(window.innerHeight) })
    const scroll = node => {
      const tree = node?.closest?.('.resource-library-folder-tree') || null
      const documentScroller = document.scrollingElement || document.documentElement || document.body
      return {
        targetLeft: finite(node?.scrollLeft),
        targetTop: finite(node?.scrollTop),
        treeLeft: finite(tree?.scrollLeft),
        treeTop: finite(tree?.scrollTop),
        documentLeft: finite(documentScroller?.scrollLeft),
        documentTop: finite(documentScroller?.scrollTop),
        pageX: finite(window.scrollX),
        pageY: finite(window.scrollY),
      }
    }
    const visibleIntersectionOf = node => {
      const targetRect = rectOf(node)
      const viewportState = viewport()
      if (!node || !targetRect || !Number.isFinite(viewportState.width) || !Number.isFinite(viewportState.height)) return null
      const intersection = { left: Math.max(targetRect.left, 0), top: Math.max(targetRect.top, 0), right: Math.min(targetRect.right, viewportState.width), bottom: Math.min(targetRect.bottom, viewportState.height) }
      for (let ancestor = node.parentElement; ancestor; ancestor = ancestor.parentElement) {
        let style = null
        try { style = getComputedStyle(ancestor) } catch (_) {}
        const clipX = clips(overflow(style, 'overflowX'))
        const clipY = clips(overflow(style, 'overflowY'))
        if (!clipX && !clipY) continue
        const ancestorRect = rectOf(ancestor)
        if (!ancestorRect) continue
        if (clipX) { intersection.left = Math.max(intersection.left, ancestorRect.left); intersection.right = Math.min(intersection.right, ancestorRect.right) }
        if (clipY) { intersection.top = Math.max(intersection.top, ancestorRect.top); intersection.bottom = Math.min(intersection.bottom, ancestorRect.bottom) }
      }
      const width = Math.max(0, intersection.right - intersection.left)
      const height = Math.max(0, intersection.bottom - intersection.top)
      return { left: finite(intersection.left), top: finite(intersection.top), right: finite(Math.max(intersection.left, intersection.right)), bottom: finite(Math.max(intersection.top, intersection.bottom)), width: finite(width), height: finite(height) }
    }
    const describeTarget = node => {
      const isConnected = node?.isConnected === true
      return {
        isConnected,
        identity: identityToken(node),
        rect: isConnected ? rectOf(node) : null,
        visibleIntersection: isConnected ? visibleIntersectionOf(node) : null,
        viewport: viewport(),
        devicePixelRatio: finite(window.devicePixelRatio),
        scroll: scroll(node),
      }
    }
    const currentTargetOf = () => {
      const currentRootRows = rows().filter(row => rowClass(row) === 'root')
      const currentRoot = currentRootRows.length === 1 ? currentRootRows[0] : null
      const currentCandidates = currentRoot ? Array.from(currentRoot.querySelectorAll('button.resource-library-folder-tree__chevron')) : []
      return currentCandidates.length === 1 ? currentCandidates[0] : null
    }
    const categoryOf = (node, reference) => !node ? 'none' : node === reference ? 'target' : reference?.contains(node) ? 'target-descendant' : 'other'
    const buildProbe = () => {
      const targetRect = rectOf(target)
      const viewportWidth = finite(window.innerWidth)
      const viewportHeight = finite(window.innerHeight)
      if (!target || !targetRect || ![targetRect.left, targetRect.top, targetRect.right, targetRect.bottom, targetRect.width, targetRect.height, viewportWidth, viewportHeight].every(value => Number.isFinite(value))) {
        return { exists: !!target, ready: false, buttonRect: targetRect, visibleIntersection: null, center: null, edgeHitTests: [], clipSafe: false, interactable: false, viewport: { width: viewportWidth, height: viewportHeight }, devicePixelRatio: finite(window.devicePixelRatio), scroll: scroll(target), target: describeTarget(target), originalTarget: describeTarget(originalTarget), hitTarget: false }
      }
      const intersection = { left: Math.max(targetRect.left, 0), top: Math.max(targetRect.top, 0), right: Math.min(targetRect.right, viewportWidth), bottom: Math.min(targetRect.bottom, viewportHeight) }
      let clipAncestorCount = 0
      for (let ancestor = target.parentElement; ancestor; ancestor = ancestor.parentElement) {
        let style = null
        try { style = getComputedStyle(ancestor) } catch (_) {}
        const clipX = clips(overflow(style, 'overflowX'))
        const clipY = clips(overflow(style, 'overflowY'))
        if (!clipX && !clipY) continue
        const ancestorRect = rectOf(ancestor)
        if (!ancestorRect) continue
        clipAncestorCount += 1
        if (clipX) { intersection.left = Math.max(intersection.left, ancestorRect.left); intersection.right = Math.min(intersection.right, ancestorRect.right) }
        if (clipY) { intersection.top = Math.max(intersection.top, ancestorRect.top); intersection.bottom = Math.min(intersection.bottom, ancestorRect.bottom) }
      }
      const visibleWidth = Math.max(0, intersection.right - intersection.left)
      const visibleHeight = Math.max(0, intersection.bottom - intersection.top)
      const clipSafe = visibleWidth > 0 && visibleHeight > 0
      let centerX = targetRect.left + targetRect.width / 2
      let centerY = targetRect.top + targetRect.height / 2
      const centerVisible = clipSafe && centerX >= intersection.left && centerX < intersection.right && centerY >= intersection.top && centerY < intersection.bottom
      if (clipSafe && !centerVisible) { centerX = intersection.left + visibleWidth / 2; centerY = intersection.top + visibleHeight / 2 }
      const hitAt = (x, y) => {
        const hit = x >= 0 && y >= 0 && x < viewportWidth && y < viewportHeight ? document.elementFromPoint(x, y) : null
        const hitCategory = !hit ? 'none' : hit === target ? 'target' : target.contains(hit) ? 'target-descendant' : 'other'
        return { x: finite(x), y: finite(y), hitCategory, hitTarget: hitCategory === 'target' || hitCategory === 'target-descendant' }
      }
      const center = hitAt(centerX, centerY)
      const insetX = Math.min(2, Math.max(0.5, visibleWidth / 4))
      const insetY = Math.min(2, Math.max(0.5, visibleHeight / 4))
      const edgeHitTests = [
        { edge: 'top', ...hitAt(intersection.left + visibleWidth / 2, intersection.top + insetY) },
        { edge: 'right', ...hitAt(intersection.right - insetX, intersection.top + visibleHeight / 2) },
        { edge: 'bottom', ...hitAt(intersection.left + visibleWidth / 2, intersection.bottom - insetY) },
        { edge: 'left', ...hitAt(intersection.left + insetX, intersection.top + visibleHeight / 2) },
      ]
      let interactable = true
      for (let current = target; current; current = current.parentElement) {
        let style = null
        try { style = getComputedStyle(current) } catch (_) {}
        if (current.hidden || current.hasAttribute('hidden') || style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse' || style?.pointerEvents === 'none' || current.getAttribute('aria-hidden') === 'true' || current.inert === true || current.hasAttribute('inert') || current.getAttribute('aria-disabled') === 'true' || current.disabled === true) interactable = false
      }
      const pointInViewport = center.x >= 0 && center.y >= 0 && center.x < viewportWidth && center.y < viewportHeight
      const visibleIntersection = { left: finite(intersection.left), top: finite(intersection.top), right: finite(Math.max(intersection.left, intersection.right)), bottom: finite(Math.max(intersection.top, intersection.bottom)), width: finite(visibleWidth), height: finite(visibleHeight) }
      return {
        exists: true,
        ready: targetResolution.targetResolved && targetResolution.targetInsideRoot && targetResolution.isButton && targetRect.width > 0 && targetRect.height > 0 && clipSafe && pointInViewport && center.hitTarget && interactable,
        buttonRect: targetRect,
        visibleIntersection,
        clipAncestorCount,
        clipSafe,
        interactable,
        viewport: { width: viewportWidth, height: viewportHeight },
        devicePixelRatio: finite(window.devicePixelRatio),
        scroll: scroll(target),
        dispatchPoint: { x: center.x, y: center.y },
        center,
        edgeHitTests,
        target: describeTarget(target),
        originalTarget: describeTarget(originalTarget),
        hitTarget: center.hitTarget,
      }
    }
    const targetProbe = buildProbe()
    let latestTargetResolution = targetResolution
    let latestTargetProbe = targetProbe
    let lastMouseMove = null
    const refreshCurrentProbe = () => {
      const currentRootRows = rows().filter(row => rowClass(row) === 'root')
      const currentRoot = currentRootRows.length === 1 ? currentRootRows[0] : null
      const currentCandidates = currentRoot ? Array.from(currentRoot.querySelectorAll('button.resource-library-folder-tree__chevron')) : []
      const currentTarget = currentCandidates.length === 1 ? currentCandidates[0] : null
      const sameTarget = !!target && target.isConnected === true && currentTarget === target && !!currentRoot?.contains(target)
      latestTargetResolution = {
        rootRowCount: currentRootRows.length,
        uniqueRootRow: currentRootRows.length === 1,
        chevronCandidateCount: currentCandidates.length,
        uniqueTarget: currentCandidates.length === 1,
        targetResolved: sameTarget,
        targetInsideRoot: sameTarget,
        tagName: currentTarget?.tagName === 'BUTTON' ? 'BUTTON' : currentTarget ? 'other' : null,
        isButton: currentTarget?.tagName === 'BUTTON',
      }
      const probe = buildProbe()
      latestTargetProbe = { ...probe, ready: sameTarget && probe.ready }
      return { targetResolution: latestTargetResolution, targetProbe: latestTargetProbe, lastMouseMove }
    }
    const events = emptyEvents()
    const timeline = []
    const firstChangeMs = { rootExpanded: null, childExpanded: null, childRowRendered: null, loading: null, error: null }
    const addTimeline = item => { if (timeline.length < 24) timeline.push({ atMs: finite(Math.max(0, now() - startedAt)), ...item }) }
    const setFirst = (key, item) => { if (firstChangeMs[key] === null) { firstChangeMs[key] = finite(Math.max(0, now() - startedAt)); addTimeline(item) } }
    const eventTargetCategory = (value, reference) => categoryOf(value, reference)
    const recordEvent = (stage, event) => {
      if (!eventTypes.includes(event.type) || events[stage][event.type]) return
      const currentTarget = currentTargetOf()
      events[stage][event.type] = {
        observed: true,
        isTrusted: event.isTrusted === true,
        button: Number.isFinite(event.button) ? event.button : null,
        x: finite(event.clientX),
        y: finite(event.clientY),
        targetCategory: eventTargetCategory(event.target, currentTarget || originalTarget),
        originalTargetCategory: eventTargetCategory(event.target, originalTarget),
        actualTargetIdentity: identityToken(event.target),
        actualTargetIsConnected: event.target?.isConnected === true,
        currentTargetIdentity: identityToken(currentTarget),
        originalTargetIdentity: identityToken(originalTarget),
        currentTargetRelation: eventTargetCategory(event.target, currentTarget || originalTarget),
        originalTargetRelation: eventTargetCategory(event.target, originalTarget),
      }
    }
    const mouseMoveCaptureHandler = event => {
      if (event.type !== 'mousemove') return
      const currentTarget = currentTargetOf()
      const currentTargetRelation = eventTargetCategory(event.target, currentTarget || originalTarget)
      const originalTargetRelation = eventTargetCategory(event.target, originalTarget)
      lastMouseMove = {
        observed: true,
        isTrusted: event.isTrusted === true,
        x: finite(event.clientX),
        y: finite(event.clientY),
        targetCategory: currentTargetRelation,
        originalTargetCategory: originalTargetRelation,
        actualTargetIdentity: identityToken(event.target),
        currentTargetIdentity: identityToken(currentTarget),
        originalTargetIdentity: identityToken(originalTarget),
        currentTargetRelation,
        originalTargetRelation,
      }
    }
    document.addEventListener('mousemove', mouseMoveCaptureHandler, true)
    const captureHandlers = {}
    const targetHandlers = {}
    const bubbleHandlers = {}
    for (const type of eventTypes) {
      captureHandlers[type] = event => recordEvent('capture', event)
      bubbleHandlers[type] = event => recordEvent('bubble', event)
      document.addEventListener(type, captureHandlers[type], true)
      document.addEventListener(type, bubbleHandlers[type], false)
      if (target) { targetHandlers[type] = event => recordEvent('target', event); target.addEventListener(type, targetHandlers[type], false) }
    }
    const tree = target?.closest('.resource-library-folder-tree') || document.querySelector('.resource-library-folder-tree') || document.body
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'childList') {
          const addedRows = Array.from(record.addedNodes || []).filter(node => node?.nodeType === 1).flatMap(node => [node, ...Array.from(node.querySelectorAll?.('.resource-library-folder-tree__row') || [])])
          if (addedRows.some(row => rowClass(row) === 'child')) setFirst('childRowRendered', { kind: 'child-row-rendered', rowClass: 'child' })
        }
        const row = record.target?.closest?.('.resource-library-folder-tree__row') || (record.target?.matches?.('.resource-library-folder-tree__row') ? record.target : null)
        const currentClass = rowClass(row)
        if (record.attributeName === 'aria-expanded' && (currentClass === 'root' || currentClass === 'child')) {
          const key = currentClass === 'root' ? 'rootExpanded' : 'childExpanded'
          setFirst(key, { kind: 'aria-expanded', rowClass: currentClass, value: row.getAttribute('aria-expanded') === 'true' })
        }
        if (record.attributeName === 'class' && row) {
          if (row.classList.contains('resource-library-folder-tree__row--loading')) setFirst('loading', { kind: 'loading', rowClass: currentClass })
          if (row.classList.contains('resource-library-folder-tree__row--error') || !!row.querySelector('.resource-library-folder-tree__row-meta--error')) setFirst('error', { kind: 'error', rowClass: currentClass })
        }
      }
    }) : null
    try { observer?.observe(tree, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-expanded', 'class'] }) } catch (_) {}
    let finished = false
    let finishResult = null
    const hitAt = (x, y) => {
      const currentTarget = currentTargetOf()
      const hit = Number.isFinite(x) && Number.isFinite(y) ? document.elementFromPoint(x, y) : null
      const hitCategory = eventTargetCategory(hit, currentTarget || originalTarget)
      const originalHitCategory = eventTargetCategory(hit, originalTarget)
      return {
        x: finite(x),
        y: finite(y),
        hitCategory,
        originalHitCategory,
        hitTarget: hitCategory === 'target' || hitCategory === 'target-descendant',
        hitIdentity: identityToken(hit),
        currentTargetIdentity: identityToken(currentTarget),
        originalTargetIdentity: identityToken(originalTarget),
        currentTarget: describeTarget(currentTarget),
        originalTarget: describeTarget(originalTarget),
      }
    }
    const finish = async () => {
      if (finished) return finishResult
      finished = true
      await Promise.resolve()
      let observerRemoved = true
      try { observer?.disconnect() } catch (_) { observerRemoved = false }
      let removedCount = 0
      for (const type of eventTypes) {
        try { document.removeEventListener(type, captureHandlers[type], true); removedCount += 1 } catch (_) {}
        try { document.removeEventListener(type, bubbleHandlers[type], false); removedCount += 1 } catch (_) {}
        if (target && targetHandlers[type]) { try { target.removeEventListener(type, targetHandlers[type], false); removedCount += 1 } catch (_) {} }
      }
      try { document.removeEventListener('mousemove', mouseMoveCaptureHandler, true); removedCount += 1 } catch (_) {}
      await Promise.resolve()
      finishResult = {
        targetResolution: latestTargetResolution,
        targetProbe: latestTargetProbe,
        lastMouseMove,
        events,
        timeline: timeline.slice(0, 24),
        firstChangeMs,
        cleanup: { listenersRemoved: removedCount === eventTypes.length * (target ? 3 : 2) + 1, observerRemoved, temporaryStateRemoved: true },
      }
      try { delete window[key] } catch (_) {}
      return finishResult
    }
    window[key] = { finish, hitAt, probeCurrent: refreshCurrentProbe }
    return { installed: true, targetResolution, targetProbe, listenerPlan: { capture: eventTypes.length, target: target ? eventTypes.length : 0, bubble: eventTypes.length } }
  })()`
}

function round23TreeClickObservationFinishExpression() {
  return `(() => { /* ROUND23_TREE_CLICK_OBSERVATION_FINISH */ return window[${JSON.stringify(ROUND23_TREE_CLICK_OBSERVATION_KEY)}]?.finish ? window[${JSON.stringify(ROUND23_TREE_CLICK_OBSERVATION_KEY)}].finish() : { installed: false, targetResolution: null, targetProbe: null, events: null, timeline: [], firstChangeMs: {}, cleanup: { listenersRemoved: false, observerRemoved: false, temporaryStateRemoved: true } } })()`
}

function round23TreeClickHitExpression(x, y) {
  const safeX = Number.isFinite(x) ? x : 0
  const safeY = Number.isFinite(y) ? y : 0
  return `(() => { /* ROUND23_TREE_CLICK_HIT */ return window[${JSON.stringify(ROUND23_TREE_CLICK_OBSERVATION_KEY)}]?.hitAt ? window[${JSON.stringify(ROUND23_TREE_CLICK_OBSERVATION_KEY)}].hitAt(${JSON.stringify(safeX)}, ${JSON.stringify(safeY)}) : { x: ${JSON.stringify(safeX)}, y: ${JSON.stringify(safeY)}, hitCategory: 'none', hitTarget: false } })()`
}

function round23TreeClickCurrentProbeExpression() {
  return `(() => { /* ROUND23_TREE_CLICK_CURRENT_PROBE */ return window[${JSON.stringify(ROUND23_TREE_CLICK_OBSERVATION_KEY)}]?.probeCurrent ? window[${JSON.stringify(ROUND23_TREE_CLICK_OBSERVATION_KEY)}].probeCurrent() : null })()`
}

function round23TreeExpansionStateExpression() {
  return `(() => { /* ROUND23_TREE_EXPANSION_STATE */
    const knownNames = new Map([
      ['Round23 根文件夹', 'root'],
      ['Round23 子文件夹', 'child'],
      ['Round23 孙文件夹', 'grandchild'],
    ])
    const allRows = Array.from(document.querySelectorAll('.resource-library-folder-tree__row'))
    const rows = allRows.map(row => {
      const rawName = String(row.querySelector('.resource-library-folder-tree__row-name')?.textContent || '').replace(/\\s+/g, ' ').trim()
      const rawLevel = row.getAttribute('aria-level')
      const ariaLevel = /^[1-9]$/.test(String(rawLevel || '')) ? String(rawLevel) : 'other'
      const rawExpanded = row.getAttribute('aria-expanded')
      const ariaExpanded = rawExpanded === 'true' || rawExpanded === 'false' ? rawExpanded : null
      return {
        nameClass: knownNames.get(rawName) || 'other',
        ariaLevel,
        ariaExpanded,
        chevronCount: row.querySelectorAll('.resource-library-folder-tree__chevron').length,
        chevronButtonCount: row.querySelectorAll('button.resource-library-folder-tree__chevron').length,
        loading: row.classList.contains('resource-library-folder-tree__row--loading'),
        error: row.classList.contains('resource-library-folder-tree__row--error') || !!row.querySelector('.resource-library-folder-tree__row-meta--error'),
      }
    })
    const levelCounts = { '1': 0, '2': 0, '3': 0, other: 0 }
    for (const row of rows) levelCounts[row.ariaLevel] = (levelCounts[row.ariaLevel] || 0) + 1
    const trackedRows = rows.filter(row => row.nameClass !== 'other').slice(0, 12)
    return {
      rowCount: allRows.length,
      rows: trackedRows,
      otherRowCount: rows.filter(row => row.nameClass === 'other').length,
      truncated: rows.filter(row => row.nameClass !== 'other').length > trackedRows.length,
      levelCounts,
      loadingCount: rows.filter(row => row.nameClass !== 'other' && row.loading).length,
      errorCount: rows.filter(row => row.nameClass !== 'other' && row.error).length,
      stateCount: document.querySelectorAll('.resource-library-folder-tree__state').length,
    }
  })()`
}

function round23TreeChildPresentExpression() {
  return `Array.from(document.querySelectorAll('.resource-library-folder-tree__row')).some(row => row.querySelector('.resource-library-folder-tree__row-name')?.textContent?.trim() === 'Round23 子文件夹' && row.getAttribute('aria-level') === '2')`
}

function normalizeRound23TreeExpansionSnapshot(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const sourceRows = Array.isArray(source.rows) ? source.rows : []
  const rows = sourceRows.slice(0, 12).map(row => {
    const item = row && typeof row === 'object' && !Array.isArray(row) ? row : {}
    const nameClass = ['root', 'child', 'grandchild', 'other'].includes(item.nameClass) ? item.nameClass : 'other'
    const rawLevel = String(item.ariaLevel ?? '')
    return {
      nameClass,
      ariaLevel: /^[1-9]$/.test(rawLevel) ? rawLevel : 'other',
      ariaExpanded: item.ariaExpanded === 'true' || item.ariaExpanded === 'false' ? item.ariaExpanded : null,
      chevronCount: Number.isInteger(item.chevronCount) && item.chevronCount >= 0 ? item.chevronCount : 0,
      chevronButtonCount: Number.isInteger(item.chevronButtonCount) && item.chevronButtonCount >= 0 ? item.chevronButtonCount : 0,
      loading: item.loading === true,
      error: item.error === true,
    }
  })
  const count = (candidate, fallback) => Number.isInteger(candidate) && candidate >= 0 ? candidate : fallback
  const levelCounts = source.levelCounts && typeof source.levelCounts === 'object' && !Array.isArray(source.levelCounts)
    ? {
        '1': count(source.levelCounts['1'], rows.filter(row => row.ariaLevel === '1').length),
        '2': count(source.levelCounts['2'], rows.filter(row => row.ariaLevel === '2').length),
        '3': count(source.levelCounts['3'], rows.filter(row => row.ariaLevel === '3').length),
        other: count(source.levelCounts.other, rows.filter(row => row.ariaLevel === 'other').length),
      }
    : {
        '1': rows.filter(row => row.ariaLevel === '1').length,
        '2': rows.filter(row => row.ariaLevel === '2').length,
        '3': rows.filter(row => row.ariaLevel === '3').length,
        other: rows.filter(row => row.ariaLevel === 'other').length,
      }
  const loadingCount = count(source.loadingCount, rows.filter(row => row.loading).length)
  const errorCount = count(source.errorCount, rows.filter(row => row.error).length)
  const stateCount = count(source.stateCount, 0)
  return {
    rowCount: count(source.rowCount, rows.length),
    rows,
    otherRowCount: count(source.otherRowCount, rows.filter(row => row.nameClass === 'other').length),
    truncated: source.truncated === true,
    levelCounts,
    loadingCount,
    errorCount,
    stateCount,
    loadState: errorCount > 0 ? 'error' : loadingCount > 0 ? 'loading' : rows.length === 0 ? 'empty' : 'idle',
  }
}

async function observeRound23TreeExpansionState(cdp) {
  try {
    return { state: normalizeRound23TreeExpansionSnapshot(await cdp.evaluate(round23TreeExpansionStateExpression())), error: null }
  } catch (error) {
    return { state: { captureStatus: 'failed' }, error }
  }
}

function normalizeRound23TreeClickObservation(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const resolutionSource = source.targetResolution && typeof source.targetResolution === 'object' && !Array.isArray(source.targetResolution) ? source.targetResolution : {}
  const targetResolution = {
    rootRowCount: Number.isInteger(resolutionSource.rootRowCount) && resolutionSource.rootRowCount >= 0 ? resolutionSource.rootRowCount : 0,
    uniqueRootRow: resolutionSource.uniqueRootRow === true,
    chevronCandidateCount: Number.isInteger(resolutionSource.chevronCandidateCount) && resolutionSource.chevronCandidateCount >= 0 ? resolutionSource.chevronCandidateCount : 0,
    uniqueTarget: resolutionSource.uniqueTarget === true,
    targetResolved: resolutionSource.targetResolved === true,
    targetInsideRoot: resolutionSource.targetInsideRoot === true,
    tagName: resolutionSource.tagName === 'BUTTON' ? 'BUTTON' : resolutionSource.tagName ? 'other' : null,
    isButton: resolutionSource.isButton === true,
  }
  const finite = value => Number.isFinite(value) ? Math.round(value * 100) / 100 : null
  const normalizeIdentity = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(value) ? value : null
  const normalizeRect = value => {
    const rect = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
    return { left: finite(rect.left), top: finite(rect.top), right: finite(rect.right), bottom: finite(rect.bottom), width: finite(rect.width), height: finite(rect.height) }
  }
  const normalizeViewport = value => ({ width: finite(value?.width), height: finite(value?.height) })
  const normalizeScroll = value => ({
    targetLeft: finite(value?.targetLeft), targetTop: finite(value?.targetTop),
    treeLeft: finite(value?.treeLeft), treeTop: finite(value?.treeTop),
    documentLeft: finite(value?.documentLeft), documentTop: finite(value?.documentTop),
    pageX: finite(value?.pageX), pageY: finite(value?.pageY),
  })
  const normalizeTargetSnapshot = value => {
    const snapshot = value && typeof value === 'object' && !Array.isArray(value) ? value : null
    if (!snapshot) return null
    return {
      isConnected: typeof snapshot.isConnected === 'boolean' ? snapshot.isConnected : null,
      identity: normalizeIdentity(snapshot.identity),
      rect: snapshot.rect ? normalizeRect(snapshot.rect) : null,
      visibleIntersection: snapshot.visibleIntersection ? normalizeRect(snapshot.visibleIntersection) : null,
      viewport: normalizeViewport(snapshot.viewport),
      devicePixelRatio: finite(snapshot.devicePixelRatio),
      scroll: normalizeScroll(snapshot.scroll),
    }
  }
  const normalizeHit = value => {
    const hit = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
    const hitCategory = ROUND23_TREE_CLICK_HIT_CATEGORIES.includes(hit.hitCategory) ? hit.hitCategory : 'none'
    return {
      x: finite(hit.x),
      y: finite(hit.y),
      hitCategory,
      originalHitCategory: ROUND23_TREE_CLICK_HIT_CATEGORIES.includes(hit.originalHitCategory) ? hit.originalHitCategory : 'none',
      hitTarget: hit.hitTarget === true,
      hitIdentity: normalizeIdentity(hit.hitIdentity),
      currentTargetIdentity: normalizeIdentity(hit.currentTargetIdentity),
      originalTargetIdentity: normalizeIdentity(hit.originalTargetIdentity),
      currentTarget: normalizeTargetSnapshot(hit.currentTarget),
      originalTarget: normalizeTargetSnapshot(hit.originalTarget),
    }
  }
  const probeSource = source.targetProbe && typeof source.targetProbe === 'object' && !Array.isArray(source.targetProbe) ? source.targetProbe : {}
  const visibleSource = probeSource.visibleIntersection && typeof probeSource.visibleIntersection === 'object' && !Array.isArray(probeSource.visibleIntersection) ? probeSource.visibleIntersection : null
  const targetProbe = {
    exists: probeSource.exists === true,
    ready: probeSource.ready === true,
    buttonRect: probeSource.buttonRect ? normalizeRect(probeSource.buttonRect) : null,
    visibleIntersection: visibleSource ? { ...normalizeRect(visibleSource), width: finite(visibleSource.width), height: finite(visibleSource.height) } : null,
    clipAncestorCount: Number.isInteger(probeSource.clipAncestorCount) && probeSource.clipAncestorCount >= 0 ? probeSource.clipAncestorCount : 0,
    clipSafe: probeSource.clipSafe === true,
    interactable: probeSource.interactable === true,
    viewport: { width: finite(probeSource.viewport?.width), height: finite(probeSource.viewport?.height) },
    devicePixelRatio: finite(probeSource.devicePixelRatio),
    scroll: normalizeScroll(probeSource.scroll),
    dispatchPoint: probeSource.dispatchPoint ? { x: finite(probeSource.dispatchPoint.x), y: finite(probeSource.dispatchPoint.y) } : null,
    center: probeSource.center ? normalizeHit(probeSource.center) : null,
    edgeHitTests: Array.isArray(probeSource.edgeHitTests) ? probeSource.edgeHitTests.slice(0, 4).map(item => ({ edge: ['top', 'right', 'bottom', 'left'].includes(item?.edge) ? item.edge : 'other', ...normalizeHit(item) })) : [],
    target: normalizeTargetSnapshot(probeSource.target),
    originalTarget: normalizeTargetSnapshot(probeSource.originalTarget),
    hitTarget: probeSource.hitTarget === true,
  }
  const emptyEvents = () => Object.fromEntries(['capture', 'target', 'bubble'].map(stage => [stage, Object.fromEntries(ROUND23_TREE_CLICK_EVENT_TYPES.map(type => [type, null]))]))
  const eventsSource = source.events && typeof source.events === 'object' && !Array.isArray(source.events) ? source.events : {}
  const events = emptyEvents()
  for (const stage of ['capture', 'target', 'bubble']) {
    for (const type of ROUND23_TREE_CLICK_EVENT_TYPES) {
      const item = eventsSource[stage]?.[type]
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      events[stage][type] = {
        observed: item.observed === true,
        isTrusted: typeof item.isTrusted === 'boolean' ? item.isTrusted : null,
        button: Number.isFinite(item.button) ? item.button : null,
        x: finite(item.x),
        y: finite(item.y),
        targetCategory: ROUND23_TREE_CLICK_HIT_CATEGORIES.includes(item.targetCategory) ? item.targetCategory : 'none',
        originalTargetCategory: ROUND23_TREE_CLICK_HIT_CATEGORIES.includes(item.originalTargetCategory) ? item.originalTargetCategory : 'none',
        actualTargetIdentity: normalizeIdentity(item.actualTargetIdentity),
        actualTargetIsConnected: typeof item.actualTargetIsConnected === 'boolean' ? item.actualTargetIsConnected : null,
        currentTargetIdentity: normalizeIdentity(item.currentTargetIdentity),
        originalTargetIdentity: normalizeIdentity(item.originalTargetIdentity),
        currentTargetRelation: ROUND23_TREE_CLICK_HIT_CATEGORIES.includes(item.currentTargetRelation) ? item.currentTargetRelation : 'none',
        originalTargetRelation: ROUND23_TREE_CLICK_HIT_CATEGORIES.includes(item.originalTargetRelation) ? item.originalTargetRelation : 'none',
      }
    }
  }
  const timeline = Array.isArray(source.timeline) ? source.timeline.slice(0, 24).map(item => {
    const entry = item && typeof item === 'object' && !Array.isArray(item) ? item : {}
    return { atMs: finite(entry.atMs), kind: ['aria-expanded', 'child-row-rendered', 'loading', 'error'].includes(entry.kind) ? entry.kind : 'other', rowClass: ['root', 'child', 'grandchild', 'other'].includes(entry.rowClass) ? entry.rowClass : 'other', ...(typeof entry.value === 'boolean' ? { value: entry.value } : {}) }
  }) : []
  const firstSource = source.firstChangeMs && typeof source.firstChangeMs === 'object' && !Array.isArray(source.firstChangeMs) ? source.firstChangeMs : {}
  const firstChangeMs = Object.fromEntries(['rootExpanded', 'childExpanded', 'childRowRendered', 'loading', 'error'].map(key => [key, finite(firstSource[key])]))
  const moveSource = source.lastMouseMove && typeof source.lastMouseMove === 'object' && !Array.isArray(source.lastMouseMove) ? source.lastMouseMove : null
  const lastMouseMove = moveSource ? {
    observed: moveSource.observed === true,
    isTrusted: typeof moveSource.isTrusted === 'boolean' ? moveSource.isTrusted : null,
    x: finite(moveSource.x),
    y: finite(moveSource.y),
    targetCategory: ROUND23_TREE_CLICK_HIT_CATEGORIES.includes(moveSource.targetCategory) ? moveSource.targetCategory : 'none',
    originalTargetCategory: ROUND23_TREE_CLICK_HIT_CATEGORIES.includes(moveSource.originalTargetCategory) ? moveSource.originalTargetCategory : 'none',
    actualTargetIdentity: normalizeIdentity(moveSource.actualTargetIdentity),
    currentTargetIdentity: normalizeIdentity(moveSource.currentTargetIdentity),
    originalTargetIdentity: normalizeIdentity(moveSource.originalTargetIdentity),
    currentTargetRelation: ROUND23_TREE_CLICK_HIT_CATEGORIES.includes(moveSource.currentTargetRelation) ? moveSource.currentTargetRelation : 'none',
    originalTargetRelation: ROUND23_TREE_CLICK_HIT_CATEGORIES.includes(moveSource.originalTargetRelation) ? moveSource.originalTargetRelation : 'none',
  } : null
  const cleanupSource = source.cleanup && typeof source.cleanup === 'object' && !Array.isArray(source.cleanup) ? source.cleanup : {}
  return { installed: source.installed === true, targetResolution, targetProbe, lastMouseMove, events, timeline, firstChangeMs, cleanup: { listenersRemoved: cleanupSource.listenersRemoved === true, observerRemoved: cleanupSource.observerRemoved === true, temporaryStateRemoved: cleanupSource.temporaryStateRemoved === true } }
}

function normalizeRound23TreeClickPointObservation(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const normalizeIdentity = candidate => typeof candidate === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(candidate) ? candidate : null
  const finite = candidate => Number.isFinite(candidate) ? Math.round(candidate * 100) / 100 : null
  const normalizeRect = candidate => {
    const rect = candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate : {}
    return { left: finite(rect.left), top: finite(rect.top), right: finite(rect.right), bottom: finite(rect.bottom), width: finite(rect.width), height: finite(rect.height) }
  }
  const normalizeTarget = candidate => {
    const target = candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate : null
    if (!target) return null
    return {
      isConnected: typeof target.isConnected === 'boolean' ? target.isConnected : null,
      identity: normalizeIdentity(target.identity),
      rect: target.rect ? normalizeRect(target.rect) : null,
      visibleIntersection: target.visibleIntersection ? normalizeRect(target.visibleIntersection) : null,
      viewport: { width: finite(target.viewport?.width), height: finite(target.viewport?.height) },
      devicePixelRatio: finite(target.devicePixelRatio),
      scroll: {
        targetLeft: finite(target.scroll?.targetLeft), targetTop: finite(target.scroll?.targetTop),
        treeLeft: finite(target.scroll?.treeLeft), treeTop: finite(target.scroll?.treeTop),
        documentLeft: finite(target.scroll?.documentLeft), documentTop: finite(target.scroll?.documentTop),
        pageX: finite(target.scroll?.pageX), pageY: finite(target.scroll?.pageY),
      },
    }
  }
  const category = ['target', 'target-descendant', 'other', 'none'].includes(source.hitCategory) ? source.hitCategory : 'none'
  return {
    x: finite(source.x),
    y: finite(source.y),
    hitCategory: category,
    originalHitCategory: ['target', 'target-descendant', 'other', 'none'].includes(source.originalHitCategory) ? source.originalHitCategory : 'none',
    hitTarget: source.hitTarget === true,
    hitIdentity: normalizeIdentity(source.hitIdentity),
    currentTargetIdentity: normalizeIdentity(source.currentTargetIdentity),
    originalTargetIdentity: normalizeIdentity(source.originalTargetIdentity),
    currentTarget: normalizeTarget(source.currentTarget),
    originalTarget: normalizeTarget(source.originalTarget),
  }
}

function round23TreeClickObserved(events, type) {
  return ['capture', 'target', 'bubble'].some(stage => events?.[stage]?.[type]?.observed === true)
}

function round23TargetHitCategory(value) {
  return value === 'target' || value === 'target-descendant'
}

function round23TreeClickEventRecords(observation, type) {
  return ['capture', 'target', 'bubble']
    .map(stage => observation?.events?.[stage]?.[type])
    .filter(item => item?.observed === true)
}

function classifyRound23InterEventFailure(before, after, click, observation) {
  if (!observation || !Array.isArray(click?.dispatch) || click.dispatch.length === 0) return null
  const dispatch = click.dispatch
  const moved = dispatch.find(item => item?.type === 'mouseMoved')
  const pressed = dispatch.find(item => item?.type === 'mousePressed')
  const released = dispatch.find(item => item?.type === 'mouseReleased')
  const captureClick = observation.events?.capture?.click
  const movementRecord = moved?.actualMouseMove?.observed === true ? moved.actualMouseMove : null
  const eventRecords = [...['mousedown', 'mouseup', 'click'].flatMap(type => round23TreeClickEventRecords(observation, type)), ...(movementRecord ? [movementRecord] : [])]
  const originalBefore = moved?.before?.originalTarget || observation.targetProbe?.originalTarget || observation.targetProbe?.target
  const originalAfter = released?.after?.originalTarget || pressed?.after?.originalTarget || moved?.after?.originalTarget || originalBefore
  const currentAfter = released?.after?.currentTarget || pressed?.after?.currentTarget || moved?.after?.currentTarget
  const originalIdentity = originalBefore?.identity || moved?.before?.originalTargetIdentity || observation.targetProbe?.originalTarget?.identity || null
  const currentIdentity = currentAfter?.identity || released?.after?.currentTargetIdentity || pressed?.after?.currentTargetIdentity || moved?.after?.currentTargetIdentity || null
  const originalDisconnected = originalAfter?.isConnected === false || moved?.after?.originalTarget?.isConnected === false
  const currentConnected = currentAfter?.isConnected === true || released?.after?.currentTarget?.isConnected === true || pressed?.after?.currentTarget?.isConnected === true
  if (originalDisconnected && currentConnected && originalIdentity && currentIdentity && originalIdentity !== currentIdentity && movementRecord) return 'target-replaced'

  const movedBeforeHit = moved?.before?.originalHitCategory || moved?.before?.hitCategory
  const movedAfterHit = moved?.after?.originalHitCategory || moved?.after?.hitCategory
  const currentStable = originalBefore?.isConnected === true && originalAfter?.isConnected === true && originalIdentity && currentIdentity && originalIdentity === currentIdentity
  const shiftedEventObserved = eventRecords.some(item => item.currentTargetRelation === 'other' && item.originalTargetRelation === 'other' && item.actualTargetIdentity)
  if (currentStable && round23TargetHitCategory(movedBeforeHit) && !round23TargetHitCategory(movedAfterHit)) return 'hit-shifted-after-move'

  const expectedHitStable = dispatch.filter(item => item?.type !== 'mouseMoved').every(item => round23TargetHitCategory(item?.before?.originalHitCategory || item?.before?.hitCategory) && round23TargetHitCategory(item?.after?.originalHitCategory || item?.after?.hitCategory))
  const coordinateReference = pressed || moved
  const coordinateChanged = eventRecords.some(item => Number.isFinite(item.x) && Number.isFinite(item.y) && (Math.abs(item.x - Number(coordinateReference?.x)) > 0.01 || Math.abs(item.y - Number(coordinateReference?.y)) > 0.01))
  if (currentStable && expectedHitStable && shiftedEventObserved && coordinateChanged && Number.isFinite(coordinateReference?.x) && Number.isFinite(coordinateReference?.y)) return 'coordinate-mismatch'

  const rootExpanded = after?.rows?.some(row => row.nameClass === 'root' && row.ariaLevel === '1' && row.ariaExpanded === 'true') || before?.rows?.some(row => row.nameClass === 'root' && row.ariaLevel === '1' && row.ariaExpanded === 'true')
  const stableTargetEventObserved = eventRecords.some(item => item.currentTargetRelation === 'target' || item.currentTargetRelation === 'target-descendant')
  if (!rootExpanded && captureClick?.observed === true && stableTargetEventObserved) return 'handler-or-state'
  if (!rootExpanded && click.dispatchAcknowledged === true && eventRecords.length === 0) return 'unknown'
  if (!rootExpanded && click.dispatchAcknowledged === true && !captureClick?.observed) return 'unknown'
  return null
}

function classifyRound23TreeExpansionFailure(before, after, click, observation = null) {
  if (before?.captureStatus === 'failed' || after?.captureStatus === 'failed') return 'tree-state-capture-failed'
  if (click?.preflightFailureCategory) return click.preflightFailureCategory
  const interEventCategory = classifyRound23InterEventFailure(before, after, click, observation)
  if (interEventCategory) return interEventCategory
  const targetProbe = observation?.targetProbe
  const dispatchHits = Array.isArray(click?.dispatch) ? click.dispatch : []
  if (targetProbe && !targetProbe.ready) return 'target-not-hit'
  if ((before?.errorCount || 0) > 0 || (after?.errorCount || 0) > 0) return 'load-error'
  if ((before?.loadingCount || 0) > 0 || (after?.loadingCount || 0) > 0) return 'tree-load-still-active'
  const beforeRoots = before.rows.filter(row => row.nameClass === 'root' && row.ariaLevel === '1')
  const afterRoots = after.rows.filter(row => row.nameClass === 'root' && row.ariaLevel === '1')
  if (beforeRoots.length === 0) return 'target-not-hit'
  if (click.attempted && !click.dispatchAcknowledged) {
    return targetProbe && !targetProbe.ready ? 'target-not-hit' : beforeRoots.some(row => row.chevronCount === 0 || row.chevronButtonCount === 0) ? 'target-not-hit' : 'physical-click-failed'
  }
  if (after.rows.some(row => row.nameClass === 'child' && row.ariaLevel !== '2')) return 'child-level-mismatch'
  const namedChildren = after.rows.filter(row => row.nameClass === 'child' && row.ariaLevel === '2').length
  if ((after.levelCounts?.['2'] || 0) > namedChildren) return 'expected-child-identity-not-observed'
  const childPresent = after.rows.some(row => row.nameClass === 'child' && row.ariaLevel === '2')
  const rootExpandedBeforeOrAfter = afterRoots.some(row => row.ariaExpanded === 'true') || beforeRoots.some(row => row.ariaExpanded === 'true')
  if (rootExpandedBeforeOrAfter && !childPresent) return 'state-changed-child-not-rendered'
  if (dispatchHits.some(item => item?.hitTarget === false)) return 'target-not-hit'
  if (observation && !round23TreeClickObserved(observation.events, 'mousedown') && !round23TreeClickObserved(observation.events, 'mouseup')) return 'unknown'
  if (observation && !round23TreeClickObserved(observation.events, 'click')) return 'unknown'
  if (click.attempted && click.dispatchAcknowledged && afterRoots.every(row => row.ariaExpanded !== 'true')) return 'unknown'
  if (afterRoots.length === 0) return 'root-row-missing-after-click'
  return 'unknown'
}

function attachRound23TreeExpansionDiagnostic(error, diagnostic) {
  if (error && (typeof error === 'object' || typeof error === 'function')) {
    Object.defineProperty(error, 'treeExpansionDiagnostic', { configurable: true, enumerable: false, value: diagnostic, writable: false })
    return error
  }
  const wrapped = new Error('root tree expansion failed')
  Object.defineProperty(wrapped, 'cause', { configurable: true, enumerable: false, value: error, writable: false })
  Object.defineProperty(wrapped, 'treeExpansionDiagnostic', { configurable: true, enumerable: false, value: diagnostic, writable: false })
  return wrapped
}

function recordRound23TreeExpansionFailure(phase, error, before, after, click, waitStarted, observation = null) {
  const diagnostic = {
    stage: 'root-tree-expansion',
    failureCategory: classifyRound23TreeExpansionFailure(before, after, click, observation),
    waitLabel: ROUND23_TREE_EXPANSION_WAIT_LABEL,
    waitTimeoutMs: ROUND23_TREE_EXPANSION_TIMEOUT_MS,
    waitIntervalMs: ROUND23_TREE_EXPANSION_INTERVAL_MS,
    waitStatus: waitStarted ? 'timed-out' : 'not-reached',
    before,
    physicalClick: { ...click },
    targetResolution: observation?.targetResolution || null,
    targetProbe: observation?.targetProbe || null,
    events: observation?.events || null,
    timeline: observation?.timeline || [],
    firstChangeMs: observation?.firstChangeMs || {},
    cleanup: observation?.cleanup || null,
    after,
  }
  const evidence = { status: 'FAIL', fatalStage: 'root-tree-expansion', diagnostic }
  try {
    phase.check('tree-root-child-grandchild', 'root tree expansion failed before child and grandchild checks could run', false, evidence)
  } catch (recordError) {
    const primary = error instanceof Error ? error : new Error(String(error))
    const combined = new AggregateError([primary, recordError], 'root tree expansion and fatal diagnostic recording both failed', { cause: primary })
    Object.defineProperty(combined, 'treeExpansionDiagnostic', { configurable: true, enumerable: false, value: diagnostic, writable: false })
    throw combined
  }
  throw attachRound23TreeExpansionDiagnostic(error, diagnostic)
}

async function runRound23RootTreeExpansion(cdp, phase, options = {}) {
  const wait = options.waitForCondition || waitForCondition
  const click = { attempted: false, targetResolved: false, dispatchAcknowledged: false, dispatchedEventCount: 0, acknowledgedEventCount: 0, preflightFailureCategory: null, dispatch: [] }
  let before = null
  let observation = null
  let observationInstalled = false
  let observationFinished = false
  let waitStarted = false
  let failureRecorded = false
  const finishObservation = async () => {
    if (!observationInstalled || observationFinished) return observation
    observationFinished = true
    try {
      observation = normalizeRound23TreeClickObservation(await cdp.evaluate(round23TreeClickObservationFinishExpression()))
    } catch (error) {
      observation = normalizeRound23TreeClickObservation({ cleanup: { listenersRemoved: false, observerRemoved: false, temporaryStateRemoved: false }, finishError: error?.message || 'finish-failed' })
    }
    return observation
  }
  const fail = async (error, waitWasStarted) => {
    const afterResult = await observeRound23TreeExpansionState(cdp)
    const finalObservation = await finishObservation()
    failureRecorded = true
    recordRound23TreeExpansionFailure(phase, error, before || { captureStatus: 'failed' }, afterResult.state, click, waitWasStarted, finalObservation)
  }
  try {
    const beforeResult = await observeRound23TreeExpansionState(cdp)
    before = beforeResult.state
    if (beforeResult.error) return await fail(beforeResult.error, false)
    const installed = await cdp.evaluate(round23TreeClickObservationInstallExpression())
    observationInstalled = installed?.installed === true
    const initialObservation = normalizeRound23TreeClickObservation(installed)
    observation = initialObservation
    const targetIsReady = initialObservation.targetProbe.ready === true
    click.targetResolved = initialObservation.targetResolution.targetResolved === true
    const rootNeedsExpansion = before.rows.some(row => row.nameClass === 'root' && row.ariaLevel === '1' && row.ariaExpanded !== 'true')
    const targetAttemptNeeded = rootNeedsExpansion || before.rows.filter(row => row.nameClass === 'root').length === 0
    if (targetAttemptNeeded) {
      click.attempted = true
      if (!targetIsReady) return await fail(new Error('physical tree target did not hit the unique root chevron'), false)
      let dispatchPoint = initialObservation.targetProbe.dispatchPoint
      if (!dispatchPoint || !Number.isFinite(dispatchPoint.x) || !Number.isFinite(dispatchPoint.y)) return await fail(new Error('physical tree dispatch point is malformed'), false)
      const originalTargetIdentity = initialObservation.targetProbe.originalTarget?.identity || initialObservation.targetProbe.target?.identity || null
      const sameRect = (left, right) => !!left && !!right && ['left', 'top', 'right', 'bottom', 'width', 'height'].every(key => Number.isFinite(left[key]) && Number.isFinite(right[key]) && left[key] === right[key])
      const samePhysicalTarget = current => !!originalTargetIdentity
        && current?.targetResolution?.uniqueRootRow === true
        && current?.targetResolution?.uniqueTarget === true
        && current?.targetResolution?.targetResolved === true
        && current?.targetResolution?.targetInsideRoot === true
        && current?.targetResolution?.isButton === true
        && current?.targetProbe?.target?.identity === originalTargetIdentity
        && current?.targetProbe?.target?.isConnected === true
      const hitStillTargetsOriginal = hit => !!originalTargetIdentity
        && hit?.currentTargetIdentity === originalTargetIdentity
        && hit?.originalTargetIdentity === originalTargetIdentity
        && hit?.currentTarget?.isConnected === true
        && hit?.originalTarget?.isConnected === true
      const hitConfirmsTargetRect = (hit, expectedRect) => hitStillTargetsOriginal(hit)
        && sameRect(expectedRect, hit.currentTarget.rect)
        && sameRect(expectedRect, hit.originalTarget.rect)
      const movementReachedSameTarget = (move, point) => move?.observed === true
        && move.isTrusted === true
        && move.originalTargetIdentity === originalTargetIdentity
        && move.currentTargetIdentity === originalTargetIdentity
        && round23TargetHitCategory(move.originalTargetRelation)
        && round23TargetHitCategory(move.currentTargetRelation)
        && Number.isFinite(move.x) && Number.isFinite(move.y)
        && move.x === Math.trunc(point.x) && move.y === Math.trunc(point.y)
      let stableTargetRect = initialObservation.targetProbe.buttonRect
      let layoutRetargetUsed = false
      const compactTargetResolution = current => {
        const resolution = current?.targetResolution || {}
        return {
          rootRowCount: Number.isInteger(resolution.rootRowCount) ? resolution.rootRowCount : 0,
          uniqueRootRow: resolution.uniqueRootRow === true,
          chevronCandidateCount: Number.isInteger(resolution.chevronCandidateCount) ? resolution.chevronCandidateCount : 0,
          uniqueTarget: resolution.uniqueTarget === true,
          targetResolved: resolution.targetResolved === true,
          targetInsideRoot: resolution.targetInsideRoot === true,
          isButton: resolution.isButton === true,
        }
      }
      const compactTargetProbe = current => {
        const probe = current?.targetProbe || {}
        const target = probe.target || null
        return {
          ready: probe.ready === true,
          buttonRect: probe.buttonRect || null,
          dispatchPoint: probe.dispatchPoint || null,
          center: probe.center ? { hitCategory: probe.center.hitCategory, hitTarget: probe.center.hitTarget === true } : null,
          target: target ? { isConnected: target.isConnected === true, identity: target.identity || null } : null,
        }
      }
      const compactHitObservation = hit => ({
        x: hit.x,
        y: hit.y,
        hitCategory: hit.hitCategory,
        originalHitCategory: hit.originalHitCategory,
        hitTarget: hit.hitTarget === true,
        hitIdentity: hit.hitIdentity || null,
        currentTargetIdentity: hit.currentTargetIdentity || null,
        originalTargetIdentity: hit.originalTargetIdentity || null,
        currentTarget: hit.currentTarget ? { isConnected: hit.currentTarget.isConnected, identity: hit.currentTarget.identity, rect: hit.currentTarget.rect } : null,
        originalTarget: hit.originalTarget ? { isConnected: hit.originalTarget.isConnected, identity: hit.originalTarget.identity, rect: hit.originalTarget.rect } : null,
      })
      const dispatchTreeEvent = async event => {
        let eventToSend = { ...event }
        const preflightProbe = normalizeRound23TreeClickObservation(await cdp.evaluate(round23TreeClickCurrentProbeExpression()))
        observation = preflightProbe
        const requestedHit = normalizeRound23TreeClickPointObservation(await cdp.evaluate(round23TreeClickHitExpression(event.x, event.y)))
        const targetMatches = samePhysicalTarget(preflightProbe)
        const currentRect = preflightProbe.targetProbe.buttonRect
        const hitRect = requestedHit.currentTarget?.rect
        const hitTargetMatchesOriginal = hitStillTargetsOriginal(requestedHit)
        const hitShowsReplacement = requestedHit.originalTargetIdentity === originalTargetIdentity
          && !!requestedHit.currentTargetIdentity
          && requestedHit.currentTargetIdentity !== originalTargetIdentity
        let dispatchBefore = requestedHit
        let retarget = null
        let failureCategory = null

        if (!targetMatches) {
          const replacementObserved = requestedHit.originalTargetIdentity === originalTargetIdentity
            && !!requestedHit.currentTargetIdentity
            && requestedHit.currentTargetIdentity !== originalTargetIdentity
          failureCategory = replacementObserved ? 'target-replaced-before-input' : 'target-resolution-changed-before-input'
        } else if (!preflightProbe.targetProbe.ready) {
          failureCategory = preflightProbe.targetProbe.center?.hitCategory === 'other'
            ? 'obstructed-before-input'
            : 'target-not-ready-before-input'
        } else if (hitShowsReplacement) {
          failureCategory = 'target-replaced-before-input'
        } else if (!sameRect(stableTargetRect, currentRect) || (hitTargetMatchesOriginal && !sameRect(currentRect, hitRect))) {
          if (event.type !== 'mouseMoved' || layoutRetargetUsed) failureCategory = 'target-layout-unstable-before-input'
          else {
            const hitObservedMotion = hitTargetMatchesOriginal && !sameRect(currentRect, hitRect)
            const retargetProbe = hitObservedMotion
              ? normalizeRound23TreeClickObservation(await cdp.evaluate(round23TreeClickCurrentProbeExpression()))
              : preflightProbe
            const retargetRect = retargetProbe.targetProbe.buttonRect
            const point = retargetProbe.targetProbe.dispatchPoint
            if (!samePhysicalTarget(retargetProbe)) failureCategory = 'target-resolution-changed-before-input'
            else if (!retargetProbe.targetProbe.ready) failureCategory = retargetProbe.targetProbe.center?.hitCategory === 'other'
              ? 'obstructed-before-input'
              : 'target-not-ready-before-input'
            else if (hitObservedMotion && !sameRect(retargetRect, hitRect)) failureCategory = 'target-layout-unstable-before-input'
            else if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) failureCategory = 'target-layout-unlocatable-before-input'
            else {
              layoutRetargetUsed = true
              stableTargetRect = retargetRect
              eventToSend = { ...event, x: point.x, y: point.y }
              const retargetHit = normalizeRound23TreeClickPointObservation(await cdp.evaluate(round23TreeClickHitExpression(point.x, point.y)))
              retarget = { x: point.x, y: point.y, hit: compactHitObservation(retargetHit) }
              if (retargetHit.currentTargetIdentity && retargetHit.currentTargetIdentity !== originalTargetIdentity) failureCategory = 'target-replaced-before-input'
              else if (retargetHit.hitTarget && hitConfirmsTargetRect(retargetHit, retargetRect)) dispatchBefore = retargetHit
              else if (hitStillTargetsOriginal(retargetHit) && !sameRect(retargetRect, retargetHit.currentTarget?.rect)) failureCategory = 'target-layout-unstable-before-input'
              else if (retargetHit.hitCategory === 'other') failureCategory = 'obstructed-before-input'
              else failureCategory = retargetHit.hitCategory === 'other' ? 'obstructed-before-input' : 'target-not-hit-before-input'
            }
          }
        } else if (requestedHit.hitTarget && !hitTargetMatchesOriginal) {
          failureCategory = 'target-resolution-changed-before-input'
        } else if (!requestedHit.hitTarget) {
          failureCategory = requestedHit.hitCategory === 'other' ? 'obstructed-before-input' : 'target-not-hit-before-input'
        }

        const dispatch = {
          type: event.type,
          x: eventToSend.x,
          y: eventToSend.y,
          requestedPoint: { x: event.x, y: event.y },
          button: event.button || 'left',
          hitCategory: dispatchBefore.hitCategory,
          hitTarget: dispatchBefore.hitTarget,
          before: dispatchBefore,
          after: null,
          acknowledged: false,
          sent: false,
          preflight: {
            failureCategory,
            requestedHit: compactHitObservation(requestedHit),
            targetResolution: compactTargetResolution(preflightProbe),
            targetProbe: compactTargetProbe(preflightProbe),
            retarget,
          },
        }
        click.dispatch.push(dispatch)
        if (failureCategory) {
          click.preflightFailureCategory = failureCategory
          throw new Error(`physical tree input preflight blocked: ${failureCategory}`)
        }
        click.dispatchedEventCount += 1
        dispatch.sent = true
        await cdp.send('Input.dispatchMouseEvent', eventToSend)
        dispatch.acknowledged = true
        click.acknowledgedEventCount += 1
        try {
          dispatch.after = normalizeRound23TreeClickPointObservation(await cdp.evaluate(round23TreeClickHitExpression(eventToSend.x, eventToSend.y)))
        } catch (_) {
          dispatch.after = null
        }
        let currentProbe = null
        if (event.type === 'mouseMoved') {
          currentProbe = normalizeRound23TreeClickObservation(await cdp.evaluate(round23TreeClickCurrentProbeExpression()))
          dispatch.actualMouseMove = currentProbe.lastMouseMove
          observation = currentProbe
        }
        return { dispatch, currentProbe }
      }
      const initialMove = await dispatchTreeEvent({ type: 'mouseMoved', x: dispatchPoint.x, y: dispatchPoint.y })
      dispatchPoint = { x: initialMove.dispatch.x, y: initialMove.dispatch.y }
      if (!movementReachedSameTarget(initialMove.currentProbe?.lastMouseMove, dispatchPoint)) throw new Error('physical tree mouse move did not reach the same root chevron')
      if (!samePhysicalTarget(initialMove.currentProbe)) throw new Error('root chevron changed during physical mouse movement')
      if (!initialMove.currentProbe.targetProbe.ready) throw new Error('root chevron became obscured or non-interactable after mouse movement')

      if (!sameRect(stableTargetRect, initialMove.currentProbe.targetProbe.buttonRect)) {
        if (layoutRetargetUsed) throw new Error('root chevron continued moving before a stable physical click point was confirmed')
        const retargetPoint = initialMove.currentProbe.targetProbe.dispatchPoint
        if (!retargetPoint || !Number.isFinite(retargetPoint.x) || !Number.isFinite(retargetPoint.y)) throw new Error('shifted root chevron has no stable visible dispatch point')
        const retargetMove = await dispatchTreeEvent({ type: 'mouseMoved', x: retargetPoint.x, y: retargetPoint.y })
        const settledProbe = retargetMove.currentProbe
        const settledPoint = { x: retargetMove.dispatch.x, y: retargetMove.dispatch.y }
        if (!movementReachedSameTarget(retargetMove.currentProbe?.lastMouseMove, settledPoint)) throw new Error('retargeted physical mouse move did not reach the same root chevron')
        if (!samePhysicalTarget(settledProbe) || !settledProbe.targetProbe.ready) throw new Error('root chevron was replaced, obscured, or non-interactable after retargeting')
        if (!sameRect(stableTargetRect, settledProbe.targetProbe.buttonRect) || !retargetMove.dispatch.after?.hitTarget) throw new Error('root chevron continued moving before a stable physical click point was confirmed')
        dispatchPoint = settledPoint
      } else if (!initialMove.dispatch.after?.hitTarget) throw new Error('root chevron moved away from the original physical mouse point')

      await dispatchTreeEvent({ type: 'mousePressed', x: dispatchPoint.x, y: dispatchPoint.y, button: 'left', clickCount: 1 })
      await dispatchTreeEvent({ type: 'mouseReleased', x: dispatchPoint.x, y: dispatchPoint.y, button: 'left', clickCount: 1 })
      const dispatchedTypes = click.dispatch.map(item => item.type)
      click.dispatchAcknowledged = click.acknowledgedEventCount === click.dispatchedEventCount
        && dispatchedTypes.includes('mouseMoved')
        && dispatchedTypes.includes('mousePressed')
        && dispatchedTypes.includes('mouseReleased')
    }
    waitStarted = true
    await wait(
      ROUND23_TREE_EXPANSION_WAIT_LABEL,
      () => cdp.evaluate(round23TreeChildPresentExpression()),
      ROUND23_TREE_EXPANSION_TIMEOUT_MS,
      ROUND23_TREE_EXPANSION_INTERVAL_MS,
    )
    const afterResult = await observeRound23TreeExpansionState(cdp)
    const finalObservation = await finishObservation()
    return {
      status: 'PASS',
      click,
      diagnostic: {
        stage: 'root-tree-expansion',
        failureCategory: null,
        waitLabel: ROUND23_TREE_EXPANSION_WAIT_LABEL,
        waitTimeoutMs: ROUND23_TREE_EXPANSION_TIMEOUT_MS,
        waitIntervalMs: ROUND23_TREE_EXPANSION_INTERVAL_MS,
        waitStatus: 'settled',
        before,
        physicalClick: { ...click },
        targetResolution: finalObservation?.targetResolution || null,
        targetProbe: finalObservation?.targetProbe || null,
        events: finalObservation?.events || null,
        timeline: finalObservation?.timeline || [],
        firstChangeMs: finalObservation?.firstChangeMs || {},
        cleanup: finalObservation?.cleanup || null,
        after: afterResult.state,
      },
    }
  } catch (error) {
    if (failureRecorded) throw error
    return await fail(error, waitStarted)
  } finally {
    if (observationInstalled && !observationFinished) await finishObservation()
  }
}

async function dispatchPhysicalMouseSequence(cdp, rect, button, target, evidence) {
  const input = { target, button, clickCount: 1, x: rect.x, y: rect.y, events: [] }
  evidence.push(input)
  const events = [
    { type: 'mouseMoved', x: rect.x, y: rect.y },
    { type: 'mousePressed', x: rect.x, y: rect.y, button, clickCount: 1 },
    { type: 'mouseReleased', x: rect.x, y: rect.y, button, clickCount: 1 },
  ]
  for (const event of events) {
    const observed = { ...event, acknowledged: false }
    input.events.push(observed)
    await cdp.send('Input.dispatchMouseEvent', event)
    observed.acknowledged = true
  }
  return input
}

function round23RootFolderTreeRowStateExpression() {
  return `(() => {
    const rows = Array.from(document.querySelectorAll('.resource-library-folder-tree__row')).filter(row => {
      const name = String(row.querySelector('.resource-library-folder-tree__row-name')?.textContent || '').replace(/\\s+/g, ' ').trim()
      return row.getAttribute('role') === 'treeitem' && row.getAttribute('aria-level') === '1' && name === 'Round23 根文件夹'
    })
    const row = rows.length === 1 ? rows[0] : null
    return { route: location.hash, count: rows.length, name: row?.querySelector('.resource-library-folder-tree__row-name')?.textContent?.trim() || null, ariaLevel: row?.getAttribute('aria-level') || null }
  })()`
}

function round23FolderTreeContextMenuStateExpression() {
  return `(() => {
    const menus = Array.from(document.querySelectorAll('.fun-context-menu'))
    const visible = menus.filter(menu => {
      const style = getComputedStyle(menu)
      const rect = menu.getBoundingClientRect()
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
    })
    const labels = visible.flatMap(menu => Array.from(menu.querySelectorAll('.fun-context-item')).map(item => {
      const label = item.querySelector('.fun-context-label')
      return String(label?.textContent || item.textContent || '').replace(/\\s+/g, ' ').trim()
    }))
    return { visible: visible.length === 1 && menus.length === 1, rootCount: menus.length, text: labels, exactTargetCount: labels.filter(label => label === ${JSON.stringify(ROUND23_FOLDER_TREE_CONTEXT_TAB_LABEL)}).length }
  })()`
}

async function runRound23FolderTreeContextTabAction(cdp) {
  const evidence = {
    source: ROUND23_FOLDER_TREE_CONTEXT_TAB_SOURCE,
    path: ROUND23_FOLDER_TREE_CONTEXT_TAB_SOURCE,
    routeBefore: null,
    folderId: 'r23root',
    rootRowSelector: '.resource-library-folder-tree__row',
    rootRowTargetCount: 0,
    rootRowName: null,
    rootRowAriaLevel: null,
    physicalInput: [],
    menu: { visible: false, rootCount: 0, text: [], exactTargetCount: 0 },
    menuItemClick: { text: null, targetCount: 0, button: 'left', clickCount: 1 },
    invocationCount: 0,
    error: null,
  }
  const contract = () => evaluateRound23FolderTreeContextTabAction(evidence)
  try {
    const rowState = await cdp.evaluate(round23RootFolderTreeRowStateExpression())
    evidence.routeBefore = rowState?.route || null
    evidence.rootRowTargetCount = Number.isInteger(rowState?.count) ? rowState.count : 0
    evidence.rootRowName = rowState?.name || null
    evidence.rootRowAriaLevel = rowState?.ariaLevel || null
    if (evidence.routeBefore !== '#/games' || evidence.rootRowTargetCount !== 1) throw new Error(`root folder tree target must be unique on #/games; route=${evidence.routeBefore}; count=${evidence.rootRowTargetCount}`)

    const rowSelectorExpression = `(() => { const matches = Array.from(document.querySelectorAll('.resource-library-folder-tree__row')).filter(row => row.getAttribute('role') === 'treeitem' && row.getAttribute('aria-level') === '1' && String(row.querySelector('.resource-library-folder-tree__row-name')?.textContent || '').replace(/\\s+/g, ' ').trim() === 'Round23 根文件夹'); return matches.length === 1 ? matches[0] : null })()`
    const rowRect = await resolvePhysicalTarget(cdp, physicalProbeExpression(rowSelectorExpression), physicalScrollExpression(rowSelectorExpression), 'unique Round23 root folder tree row')
    await dispatchPhysicalMouseSequence(cdp, rowRect, 'right', 'resource-library-folder-tree-row', evidence.physicalInput)

    const menuExpression = round23FolderTreeContextMenuStateExpression()
    try {
      await waitForCondition('folder-tree context menu after physical right-click', async () => {
        const state = await cdp.evaluate(menuExpression)
        if (state?.rootCount > 0) evidence.menu = state
        return state?.rootCount > 0
      }, 3000, 50)
    } catch (_) {}
    evidence.menu = await cdp.evaluate(menuExpression) || evidence.menu
    evidence.menuItemClick.targetCount = Number.isInteger(evidence.menu?.exactTargetCount) ? evidence.menu.exactTargetCount : 0
    if (evidence.menu?.visible !== true || evidence.menu?.rootCount !== 1 || evidence.menuItemClick.targetCount !== 1) throw new Error(`folder-tree context menu must expose exactly one visible ${ROUND23_FOLDER_TREE_CONTEXT_TAB_LABEL} item; observed=${JSON.stringify(evidence.menu)}`)

    const itemSelectorExpression = `(() => {
      const labels = Array.from(document.querySelectorAll('.fun-context-menu .fun-context-item')).filter(item => {
        const label = item.querySelector('.fun-context-label')
        return String(label?.textContent || item.textContent || '').replace(/\\s+/g, ' ').trim() === ${JSON.stringify(ROUND23_FOLDER_TREE_CONTEXT_TAB_LABEL)}
      })
      return labels.length === 1 ? labels[0] : null
    })()`
    const itemRect = await resolvePhysicalTarget(cdp, physicalProbeExpression(itemSelectorExpression), physicalScrollExpression(itemSelectorExpression), 'exact folder-tree context-menu new-tab item')
    evidence.menuItemClick.text = ROUND23_FOLDER_TREE_CONTEXT_TAB_LABEL
    await dispatchPhysicalMouseSequence(cdp, itemRect, 'left', 'folder-tree-context-menu-item', evidence.physicalInput)
    evidence.invocationCount = 1
  } catch (error) {
    evidence.error = error?.stack || String(error)
  }
  return { evidence, contract: contract() }
}

async function physicalContextMenuByText(cdp, text) {
  const selectorExpression = physicalNamedTargetExpression(text, '.folder-card,.media-card')
  const rect = await resolvePhysicalTarget(cdp, physicalProbeExpression(selectorExpression), physicalScrollExpression(selectorExpression), text)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'right', clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'right', clickCount: 1 })
  return rect
}

async function sendKey(cdp, key, code, windowsVirtualKeyCode) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode })
}

const PRIMARY_NAVIGATION_STATE_EXPRESSION = `(() => {
  const navigation = document.querySelector('#app-primary-navigation')
  const host = navigation?.closest('.grm-desktop-frame__navigation')
  const toggle = document.querySelector('.grm-desktop-navigation-toggle')
  const main = document.querySelector('main.grm-desktop-frame__main')
  const isEffectivelyHidden = element => {
    if (!element) return true
    for (let current = element; current; current = current.parentElement) {
      if (current.hidden || current.getAttribute('aria-hidden') === 'true' || current.hasAttribute('inert')) return true
      const style = getComputedStyle(current)
      if (style.display === 'none' || style.visibility === 'hidden') return true
    }
    return false
  }
  const higherModal = Array.from(document.querySelectorAll('[aria-modal="true"]')).some(modal => {
    if (navigation?.contains(modal)) return false
    return !isEffectivelyHidden(modal)
  })
  const active = document.activeElement
  const navigationFocus = !!navigation && !!active && navigation.contains(active) && !isEffectivelyHidden(active)
  const navigationRect = navigation?.getBoundingClientRect()
  const navigationVisible = !!navigation && !!navigationRect && navigationRect.width > 0 && navigationRect.height > 0 && !isEffectivelyHidden(navigation)
  const focusRestored = !navigation && !!active && !isEffectivelyHidden(active) && ((toggle && active === toggle) || (main && (active === main || main.contains(active))))
  return { present: !!navigation, visible: navigationVisible, mode: host?.dataset.displayMode || null, higherModal, navigationFocus, focusRestored, activeElement: active ? { tag: active.tagName, id: active.id || '', className: String(active.className || ''), ariaLabel: active.getAttribute('aria-label') || '' } : null }
})()`

async function closeResponsivePrimaryNavigation(cdp, label = 'responsive primary navigation close') {
  const before = await cdp.evaluate(PRIMARY_NAVIGATION_STATE_EXPRESSION)
  if (!before?.visible) return { attempted: false, before, after: before, input: null }
  if (!['docked', 'overlay'].includes(before.mode)) throw new Error(`primary navigation display mode malformed: ${JSON.stringify(before)}`)
  if (before.mode === 'overlay') {
    if (before.higherModal === true) throw new Error(`primary navigation close blocked by higher modal: ${JSON.stringify(before)}`)
    if (before.navigationFocus !== true) throw new Error(`primary navigation overlay focus precondition failed: ${JSON.stringify(before)}`)
    await sendKey(cdp, 'Escape', 'Escape', 27)
  } else {
    await physicalClick(cdp, '.grm-desktop-navigation-toggle', `${label} via header toggle`)
  }
  await waitForDomState(cdp, `(${PRIMARY_NAVIGATION_STATE_EXPRESSION}).present === false`, `${label} settled`, 5000)
  const after = await cdp.evaluate(PRIMARY_NAVIGATION_STATE_EXPRESSION)
  if (before.mode === 'overlay' && (after.higherModal === true || after.focusRestored !== true)) throw new Error(`primary navigation overlay close did not restore safe focus: ${JSON.stringify({ before, after })}`)
  return { attempted: true, before, after, input: before.mode === 'overlay' ? 'Escape' : 'header-toggle' }
}

const PHYSICAL_WHEEL_MAX_ITERATIONS = 20
const PHYSICAL_WHEEL_SETTLEMENT_BUDGET_MS = 1000
const PHYSICAL_WHEEL_SETTLEMENT_INTERVAL_MS = 25
const ROUND23_SCROLL_MATRIX_DIAGNOSTIC_SAMPLE_COUNT = 5
const ROUND23_SCROLL_MATRIX_DIAGNOSTIC_SAMPLE_INTERVAL_MS = 25
const RESPONSIVE_RESOURCE_LAYOUT_TRANSITIONS = Object.freeze([
  'margin-left', 'left', 'width', 'height', 'transform', 'padding-left', 'padding-inline-start', 'opacity',
])
const RESPONSIVE_RESOURCE_OVERLAY_STATE_EXPRESSION = `(() => {
  const isVisible = element => {
    if (!element) return false
    for (let current = element; current; current = current.parentElement) {
      if (current.hidden || current.hasAttribute('hidden') || current.getAttribute('aria-hidden') === 'true' || current.hasAttribute('inert')) return false
      const style = getComputedStyle(current)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.contentVisibility === 'hidden') return false
    }
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }
  const responsivePanels = Array.from(document.querySelectorAll('.adaptive-workspace-shell__panel--overlay')).filter(isVisible)
  const contextPanels = Array.from(document.querySelectorAll('.resource-context-panel')).filter(isVisible)
  const backdrops = Array.from(new Set(document.querySelectorAll('.adaptive-workspace-shell__backdrop, [aria-label="Close open panels"]'))).filter(isVisible)
  const higherModal = Array.from(document.querySelectorAll('[aria-modal="true"]')).some(modal => isVisible(modal) && !responsivePanels.some(panel => panel === modal || panel.contains(modal)) && !contextPanels.some(panel => panel === modal || panel.contains(modal)))
  const layoutNodes = Array.from(document.querySelectorAll('.grm-desktop-frame__main, .adaptive-workspace-shell__header, .adaptive-workspace-shell__panel--overlay, .adaptive-workspace-shell__backdrop, [aria-label="Close open panels"]'))
  const transitions = ${JSON.stringify(RESPONSIVE_RESOURCE_LAYOUT_TRANSITIONS)}
  const layoutSettled = layoutNodes.every(node => !node.getAnimations?.().some(animation => animation.playState === 'running' && transitions.includes(animation.transitionProperty)))
  const responsivePanelCount = responsivePanels.length
  const contextPanelCount = contextPanels.length
  const backdropCount = backdrops.length
  const closed = responsivePanelCount === 0 && contextPanelCount === 0 && backdropCount === 0 && higherModal === false && layoutSettled
  return { responsivePanelCount, contextPanelCount, backdropCount, higherModal, layoutSettled, closed }
})()`

function validateResponsiveResourceOverlayState(state, label) {
  if (!state || typeof state !== 'object' || Array.isArray(state) || !Number.isSafeInteger(state.responsivePanelCount) || state.responsivePanelCount < 0 || !Number.isSafeInteger(state.contextPanelCount) || state.contextPanelCount < 0 || !Number.isSafeInteger(state.backdropCount) || state.backdropCount < 0 || typeof state.higherModal !== 'boolean' || typeof state.layoutSettled !== 'boolean' || typeof state.closed !== 'boolean') {
    throw new Error(`responsive resource overlay state malformed (${label}): ${JSON.stringify(state)}`)
  }
  const expectedClosed = state.responsivePanelCount === 0 && state.contextPanelCount === 0 && state.backdropCount === 0 && state.higherModal === false && state.layoutSettled
  if (state.closed !== expectedClosed) throw new Error(`responsive resource overlay state inconsistent (${label}): ${JSON.stringify(state)}`)
  return state
}

async function closeResponsiveResourceOverlaysBeforeWheel(cdp) {
  const before = validateResponsiveResourceOverlayState(await cdp.evaluate(RESPONSIVE_RESOURCE_OVERLAY_STATE_EXPRESSION), 'before')
  if (before.higherModal) throw new Error(`responsive resource overlay close blocked by higher modal: ${JSON.stringify(before)}`)
  const needsEscape = before.responsivePanelCount > 0 || before.contextPanelCount > 0 || before.backdropCount > 0
  if (needsEscape) await sendKey(cdp, 'Escape', 'Escape', 27)
  if (!before.closed) await waitForDomState(cdp, `(${RESPONSIVE_RESOURCE_OVERLAY_STATE_EXPRESSION}).closed === true`, 'responsive resource overlays and layout settled before wheel', 5000)
  const after = validateResponsiveResourceOverlayState(await cdp.evaluate(RESPONSIVE_RESOURCE_OVERLAY_STATE_EXPRESSION), 'after')
  if (after.higherModal || !after.closed) throw new Error(`responsive resource overlays did not settle before wheel: ${JSON.stringify({ before, after })}`)
  return { attempted: needsEscape, input: needsEscape ? 'Escape' : null, before, after }
}

function physicalWheelStateExpression(selector) {
  return `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const style = getComputedStyle(el); return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, x: r.left + r.width / 2, y: r.top + r.height / 2, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, ready: r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight && style.display !== 'none' && style.visibility !== 'hidden' && style.pointerEvents !== 'none' && (!!hit && (hit === el || el.contains(hit))) }; })()`
}

function physicalWheelAtBottom(state) {
  return state.scrollHeight <= state.clientHeight + 1 || state.scrollTop + state.clientHeight >= state.scrollHeight - 1
}

async function waitForPhysicalWheelSettlement(cdp, selector, previous, deadline) {
  const expression = physicalWheelStateExpression(selector)
  let current = await cdp.evaluate(expression)
  let lastTop = previous.scrollTop
  let stableSamples = 0
  while (current) {
    if (!current.ready) return { state: current, settled: false }
    if (physicalWheelAtBottom(current)) return { state: current, settled: true }
    stableSamples = current.scrollTop > previous.scrollTop && current.scrollTop === lastTop ? stableSamples + 1 : 0
    if (stableSamples >= 2) return { state: current, settled: true }
    lastTop = current.scrollTop
    const remaining = deadline - Date.now()
    if (remaining <= 0) return { state: current, settled: false }
    await sleep(Math.min(PHYSICAL_WHEEL_SETTLEMENT_INTERVAL_MS, remaining))
    current = await cdp.evaluate(expression)
  }
  return { state: null, settled: false }
}

async function physicalWheelUntilBottom(cdp, selector) {
  const samples = []
  for (let i = 0; i < PHYSICAL_WHEEL_MAX_ITERATIONS; i += 1) {
    const before = await cdp.evaluate(physicalWheelStateExpression(selector))
    if (!before) return { reached: false, samples }
    if (!before.ready) throw new Error(`physical wheel owner is not safely interactable: ${selector}; probe=${JSON.stringify(before)}`)
    samples.push(before)
    if (physicalWheelAtBottom(before)) return { reached: true, samples }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: before.x, y: before.y, deltaX: 0, deltaY: Math.max(800, before.clientHeight * 0.9) })
    // The bounded no-progress budget belongs to this input, not to the entire collection.
    const settlement = await waitForPhysicalWheelSettlement(cdp, selector, before, Date.now() + PHYSICAL_WHEEL_SETTLEMENT_BUDGET_MS)
    samples.push(settlement.state)
    if (!settlement.state || !settlement.state.ready || !settlement.settled) return { reached: false, samples }
    if (physicalWheelAtBottom(settlement.state)) return { reached: true, samples }
  }
  return { reached: false, samples }
}

function round23ScrollMatrixCandidateEvidenceExpression(page) {
  const selectors = Array.isArray(page.lastItemSelectors) ? page.lastItemSelectors : [page.lastItemSelector]
  return `(() => {
    const selectors = ${JSON.stringify(selectors)}
    const descriptor = ${JSON.stringify(page)}
    const sources = selectors.slice(0, 4).map((selector, sourceIndex) => ({ selector, sourceIndex, nodes: Array.from(document.querySelectorAll(selector)) }))
    const candidateCount = sources.reduce((count, source) => count + source.nodes.length, 0)
    const selectedSource = sources.slice().reverse().find(source => source.nodes.length > 0) || null
    const selectedElement = selectedSource ? selectedSource.nodes[selectedSource.nodes.length - 1] : null
    const targetKind = element => {
      if (!element) return null
      if (descriptor.id === 'home' && element.matches('.recommendation-card')) return 'home-recommendation'
      if (descriptor.id === 'resource-library') {
        if (element.matches('.media-card')) return 'resource'
        if (element.matches('.folder-card--resource-library')) return 'supplemental-folder'
        if (element.matches('.recommendation-card')) return 'supplemental-recommendation'
      }
      if (descriptor.id === 'category-center') {
        if (element.matches('.category-card--system')) return 'system-category'
        if (element.matches('.category-card--custom')) return 'custom-category'
      }
      if (descriptor.id === 'batch-import-entry' && element.matches('.target-page-item')) return 'batch-import-target'
      return null
    }
    const identity = element => {
      if (!element) return null
      const rawClassName = typeof element.className === 'string' ? element.className : element.getAttribute?.('class') || ''
      const classTokens = String(rawClassName).trim().split(/\\s+/).filter(token => /^[A-Za-z0-9_-]{1,48}$/.test(token)).slice(0, 4)
      return { kind: targetKind(element), tagName: typeof element.tagName === 'string' ? element.tagName : null, classTokens, role: element.getAttribute?.('role') || null, tabIndex: Number.isInteger(element.tabIndex) ? element.tabIndex : null }
    }
    return {
      candidateCount,
      sourceCounts: sources.map(source => ({ selector: source.selector, candidateCount: source.nodes.length })),
      selected: selectedSource ? { sourceSelector: selectedSource.selector, sourceIndex: selectedSource.sourceIndex, candidateIndex: selectedSource.nodes.length - 1, identity: identity(selectedElement) } : null,
      selectedElement,
    }
  })()`
}

function round23ScrollMatrixProbeExpression(page, token) {
  return `(() => {
    const descriptor = ${JSON.stringify(page)}
    const pageNodes = Array.from(document.querySelectorAll(descriptor.pageSelector))
    const owners = Array.from(document.querySelectorAll(descriptor.ownerSelector))
    const owner = owners.length === 1 ? owners[0] : null
    const candidateEvidence = ${round23ScrollMatrixCandidateEvidenceExpression(page)}
    const last = candidateEvidence.selectedElement
    const routeReady = location.hash === descriptor.route && pageNodes.length === 1
    if (!owner || !routeReady) return { routeReady, pageCount: pageNodes.length, ownerCount: owners.length, lastItemCount: last ? 1 : 0, ownerSelector: owner?.matches(descriptor.ownerSelector) ? descriptor.ownerSelector : null }
    if (window.__round23ScrollMatrixObserver) throw new Error('foreign scroll-matrix observer already exists')
    owner.scrollTop = 0
    const wheelEvents = []
    const listener = event => {
      let nearest = null
      for (let node = event.target instanceof Element ? event.target : null; node; node = node.parentElement) {
        const style = getComputedStyle(node)
        if (/(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) { nearest = node; break }
      }
      wheelEvents.push({ expectedOwner: nearest === owner, targetTag: event.target?.tagName || null, nearestClass: nearest?.className?.toString?.() || '', nearestScrollHeight: nearest?.scrollHeight ?? null, nearestClientHeight: nearest?.clientHeight ?? null })
    }
    document.addEventListener('wheel', listener, { capture: true, passive: true })
    window.__round23ScrollMatrixObserver = { token: ${JSON.stringify(token)}, listener, wheelEvents, owner, startScrollTop: owner.scrollTop, startScrollHeight: owner.scrollHeight }
    const rect = owner.getBoundingClientRect()
    return { routeReady, pageCount: pageNodes.length, ownerCount: owners.length, ownerMatches: owner.matches(descriptor.ownerSelector), ownerScrollTop: owner.scrollTop, ownerScrollHeight: owner.scrollHeight, ownerClientHeight: owner.clientHeight, ownerRect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }, lastItemCount: last ? 1 : 0 }
  })()`
}

function round23ScrollMatrixResultExpression(page, token) {
  return `(() => {
    const descriptor = ${JSON.stringify(page)}
    const observer = window.__round23ScrollMatrixObserver
    if (!observer || observer.token !== ${JSON.stringify(token)}) return { observerMissing: true }
    const owner = observer.owner
    const candidateEvidence = ${round23ScrollMatrixCandidateEvidenceExpression(page)}
    const target = candidateEvidence.selectedElement
    const readRect = element => {
      if (!element) return { valid: false, rect: null, reason: 'missing' }
      let rect
      try { rect = element.getBoundingClientRect() } catch (_) { return { valid: false, rect: null, reason: 'read-failed' } }
      if (!rect || typeof rect !== 'object') return { valid: false, rect: null, reason: 'missing' }
      const fields = ['left', 'top', 'right', 'bottom', 'width', 'height']
      const values = Object.fromEntries(fields.map(field => [field, Number.isFinite(rect[field]) ? rect[field] : null]))
      const invalidFields = fields.filter(field => values[field] === null)
      if (invalidFields.length) return { valid: false, rect: values, reason: 'non-finite-fields:' + invalidFields.join(',') }
      if (values.width <= 0 || values.height <= 0) return { valid: false, rect: values, reason: 'non-positive-size' }
      if (values.right < values.left || values.bottom < values.top) return { valid: false, rect: values, reason: 'inverted-edges' }
      return { valid: true, rect: values, reason: null }
    }
    const ownerRectEvidence = readRect(owner)
    const targetRectEvidence = readRect(target)
    const ownerRect = ownerRectEvidence.rect
    const targetRect = targetRectEvidence.rect
    const geometryValid = ownerRectEvidence.valid && targetRectEvidence.valid
    const ownerClientHeight = Number.isSafeInteger(owner?.clientHeight) && owner.clientHeight > 0 ? owner.clientHeight : null
    const ownerClientWidth = Number.isSafeInteger(owner?.clientWidth) && owner.clientWidth > 0 ? owner.clientWidth : null
    const ownerClientTop = Number.isSafeInteger(owner?.clientTop) && owner.clientTop >= 0 ? owner.clientTop : null
    const ownerClientLeft = Number.isSafeInteger(owner?.clientLeft) && owner.clientLeft >= 0 ? owner.clientLeft : null
    const containment = {
      top: geometryValid && targetRect.top >= ownerRect.top - 1,
      bottom: geometryValid && targetRect.bottom <= ownerRect.bottom + 1,
      left: geometryValid && targetRect.left >= ownerRect.left - 1,
      right: geometryValid && targetRect.right <= ownerRect.right + 1,
    }
    const fullContainment = containment
    const failureEdges = geometryValid ? ['top', 'bottom', 'left', 'right'].filter(edge => !fullContainment[edge]) : []
    const failureReasons = []
    if (!owner) failureReasons.push('scroll-owner-missing')
    if (!target) failureReasons.push('last-item-candidate-missing')
    if (!ownerRectEvidence.valid) failureReasons.push('owner-rect-' + ownerRectEvidence.reason)
    if (!targetRectEvidence.valid) failureReasons.push('target-rect-' + targetRectEvidence.reason)
    if (!Number.isSafeInteger(ownerClientHeight) || !Number.isSafeInteger(ownerClientWidth) || ownerClientTop === null || ownerClientLeft === null) failureReasons.push('scroll-owner-client-geometry-unknown')
    const targetKind = candidateEvidence.selected?.identity?.kind || null
    const knownClickSurface = typeof targetKind === 'string' && targetKind.length > 0
    const viewportWidth = Number.isFinite(window.innerWidth) && window.innerWidth > 0 ? window.innerWidth : null
    const viewportHeight = Number.isFinite(window.innerHeight) && window.innerHeight > 0 ? window.innerHeight : null
    const clientBox = geometryValid && ownerClientHeight !== null && ownerClientWidth !== null && ownerClientTop !== null && ownerClientLeft !== null
      ? { left: ownerRect.left + ownerClientLeft, top: ownerRect.top + ownerClientTop, right: ownerRect.left + ownerClientLeft + ownerClientWidth, bottom: ownerRect.top + ownerClientTop + ownerClientHeight }
      : null
    const clipBox = clientBox && viewportWidth !== null && viewportHeight !== null
      ? { left: Math.max(0, clientBox.left), top: Math.max(0, clientBox.top), right: Math.min(viewportWidth, clientBox.right), bottom: Math.min(viewportHeight, clientBox.bottom) }
      : null
    const visibleRegion = geometryValid && clipBox
      ? { left: Math.max(targetRect.left, clipBox.left), top: Math.max(targetRect.top, clipBox.top), right: Math.min(targetRect.right, clipBox.right), bottom: Math.min(targetRect.bottom, clipBox.bottom) }
      : null
    const visibleWidth = visibleRegion ? Math.max(0, visibleRegion.right - visibleRegion.left) : null
    const visibleHeight = visibleRegion ? Math.max(0, visibleRegion.bottom - visibleRegion.top) : null
    const hitPoint = visibleWidth >= ${ROUND23_SCROLL_MATRIX_MIN_TARGET_HIT_SIZE} && visibleHeight >= ${ROUND23_SCROLL_MATRIX_MIN_TARGET_HIT_SIZE}
      ? { x: visibleRegion.left + visibleWidth / 2, y: visibleRegion.top + visibleHeight / 2 }
      : null
    const targetVisibilityFailures = []
    if (!target) targetVisibilityFailures.push('last-item-candidate-missing')
    let ancestor = target
    while (ancestor && owner) {
      if (ancestor.hidden || ancestor.hasAttribute?.('hidden') || ancestor.getAttribute?.('aria-hidden') === 'true' || ancestor.hasAttribute?.('inert')) {
        targetVisibilityFailures.push('target-hidden-ancestor')
        break
      }
      let style
      try { style = getComputedStyle(ancestor) } catch (_) { targetVisibilityFailures.push('target-style-unavailable'); break }
      const opacity = Number.parseFloat(style.opacity)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.contentVisibility === 'hidden' || (Number.isFinite(opacity) && opacity <= 0)) {
        targetVisibilityFailures.push('target-css-hidden')
        break
      }
      if (ancestor === owner) break
      ancestor = ancestor.parentElement
    }
    if (target && ancestor !== owner) targetVisibilityFailures.push('target-not-contained-by-scroll-owner')
    if (visibleWidth === null || visibleHeight === null) targetVisibilityFailures.push('target-visible-geometry-unknown')
    else if (visibleWidth < ${ROUND23_SCROLL_MATRIX_MIN_TARGET_HIT_SIZE} || visibleHeight < ${ROUND23_SCROLL_MATRIX_MIN_TARGET_HIT_SIZE}) targetVisibilityFailures.push('target-visible-area-below-min-hit-size')
    let targetStyle = null
    if (target) {
      try { targetStyle = getComputedStyle(target) } catch (_) { targetVisibilityFailures.push('target-style-unavailable') }
    }
    const targetDisabled = !!target && (target.disabled === true || target.getAttribute?.('aria-disabled') === 'true' || (() => { try { return target.matches(':disabled') } catch (_) { return false } })())
    const nativeActionSurface = !!target && (/^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(target.tagName || '') || target.getAttribute?.('role') === 'button' || (Number.isInteger(target.tabIndex) && target.tabIndex >= 0))
    const pointerEvents = targetStyle?.pointerEvents || null
    const actionSemanticsKnown = knownClickSurface && (nativeActionSurface || targetStyle?.cursor === 'pointer')
    let hitTarget = null
    let hitTestFailure = null
    if (hitPoint && target) {
      try { hitTarget = document.elementFromPoint(hitPoint.x, hitPoint.y) } catch (_) { hitTestFailure = 'target-hit-test-failed' }
    }
    const hitWithinTarget = !!hitTarget && !!target && (hitTarget === target || target.contains(hitTarget))
    if (hitPoint && !hitTarget && !hitTestFailure) hitTestFailure = 'target-hit-test-empty'
    if (hitPoint && hitTarget && !hitWithinTarget) hitTestFailure = 'target-hit-test-blocked'
    if (hitTestFailure) targetVisibilityFailures.push(hitTestFailure)
    const lastItemVisible = !!target && targetVisibilityFailures.every(reason => !['target-hidden-ancestor', 'target-css-hidden', 'target-not-contained-by-scroll-owner', 'target-visible-geometry-unknown', 'target-visible-area-below-min-hit-size', 'target-hit-test-empty', 'target-hit-test-blocked', 'target-hit-test-failed'].includes(reason)) && visibleWidth >= ${ROUND23_SCROLL_MATRIX_MIN_TARGET_HIT_SIZE} && visibleHeight >= ${ROUND23_SCROLL_MATRIX_MIN_TARGET_HIT_SIZE} && hitWithinTarget
    const lastItemOperable = lastItemVisible && actionSemanticsKnown && targetDisabled === false && pointerEvents !== 'none'
    const lastItemFullyContained = geometryValid && ['top', 'bottom', 'left', 'right'].every(edge => fullContainment[edge])
    const lastItemReachable = lastItemVisible && lastItemOperable
    if (target && !knownClickSurface) targetVisibilityFailures.push('target-action-semantics-unknown')
    if (target && !actionSemanticsKnown) targetVisibilityFailures.push('target-not-an-action-surface')
    if (targetDisabled) targetVisibilityFailures.push('target-disabled')
    if (pointerEvents === 'none') targetVisibilityFailures.push('target-pointer-events-disabled')
    failureReasons.push(...targetVisibilityFailures)
    const documentScrollWidth = Number.isSafeInteger(document.documentElement?.scrollWidth) ? document.documentElement.scrollWidth : null
    const ownerScrollWidth = Number.isSafeInteger(owner?.scrollWidth) ? owner.scrollWidth : null
    const horizontalGeometryKnown = documentScrollWidth !== null && viewportWidth !== null && ownerScrollWidth !== null && ownerClientWidth !== null
    const horizontalOverflow = horizontalGeometryKnown
      ? documentScrollWidth > viewportWidth + 1 || ownerScrollWidth > ownerClientWidth + 1
      : null
    const wheelEvents = observer.wheelEvents
    const lastItemDiagnostics = {
      candidateCount: candidateEvidence.candidateCount,
      sourceCounts: candidateEvidence.sourceCounts,
      selected: candidateEvidence.selected,
      ownerRect: ownerRectEvidence,
      targetRect: targetRectEvidence,
      ownerClientHeight,
      clientBox,
      visibleRegion: visibleRegion ? { ...visibleRegion, width: visibleWidth, height: visibleHeight } : null,
      pointerTarget: { known: true, kind: targetKind, ready: lastItemOperable, disabled: targetDisabled, pointerEvents, hitPoint, hitWithinTarget, hitTarget: hitTarget ? { tagName: hitTarget.tagName || null, className: typeof hitTarget.className === 'string' ? hitTarget.className : '' } : null },
      lastItemVisible,
      lastItemOperable,
      lastItemFullyContained,
      fullContainment,
      containment: fullContainment,
      preScroll: { scrollTop: observer.startScrollTop ?? null, scrollHeight: observer.startScrollHeight ?? null },
      postScroll: { scrollTop: owner?.scrollTop ?? null, scrollHeight: owner?.scrollHeight ?? null },
      failureEdges,
      failureReasons,
    }
    return { pageId: descriptor.id, viewport: window.innerWidth, routeReady: location.hash === descriptor.route && document.querySelectorAll(descriptor.pageSelector).length === 1, ownerCount: document.querySelectorAll(descriptor.ownerSelector).length, ownerSelector: owner?.matches(descriptor.ownerSelector) ? descriptor.ownerSelector : null, wheelDispatchCount: wheelEvents.length, expectedOwnerWheelCount: wheelEvents.filter(event => event.expectedOwner).length, wheelStartTop: observer.startScrollTop ?? 0, wheelEndTop: owner?.scrollTop ?? null, wheelAtBottom: !!owner && Number.isFinite(owner.scrollHeight) && Number.isFinite(owner.clientHeight) && (owner.scrollHeight <= owner.clientHeight + 1 || owner.scrollTop + owner.clientHeight >= owner.scrollHeight - 1), lastItemVisible, lastItemOperable, lastItemFullyContained, lastItemReachable, lastItemDiagnostics, horizontalOverflow, horizontalDiagnostics: { known: horizontalGeometryKnown, documentScrollWidth, viewportWidth, ownerScrollWidth, ownerClientWidth }, ownerScrollHeight: owner?.scrollHeight ?? null, ownerClientHeight, wheelEvents }
  })()`
}

function round23ScrollMatrixObserverCleanupExpression(token) {
  return `(() => { const observer = window.__round23ScrollMatrixObserver; if (!observer || observer.token !== ${JSON.stringify(token)}) return false; document.removeEventListener('wheel', observer.listener, { capture: true }); delete window.__round23ScrollMatrixObserver; return true })()`
}

function scrollMatrixDiagnosticSample(result) {
  const diagnostics = result?.lastItemDiagnostics || {}
  return {
    scrollTop: Number.isFinite(result?.wheelEndTop) ? result.wheelEndTop : null,
    scrollHeight: Number.isFinite(result?.ownerScrollHeight) ? result.ownerScrollHeight : null,
    ownerClientHeight: Number.isSafeInteger(result?.ownerClientHeight) ? result.ownerClientHeight : null,
    ownerRect: diagnostics.ownerRect?.rect || null,
    targetRect: diagnostics.targetRect?.rect || null,
    visibleRegion: diagnostics.visibleRegion || null,
    fullContainment: diagnostics.fullContainment || null,
    pointerTarget: diagnostics.pointerTarget || null,
    lastItemVisible: result?.lastItemVisible === true,
    lastItemOperable: result?.lastItemOperable === true,
    lastItemFullyContained: result?.lastItemFullyContained === true,
    failureEdges: diagnostics.failureEdges || [],
    failureReasons: diagnostics.failureReasons || [],
    candidateCount: Number.isSafeInteger(diagnostics.candidateCount) ? diagnostics.candidateCount : null,
    selected: diagnostics.selected ? { sourceSelector: diagnostics.selected.sourceSelector, sourceIndex: diagnostics.selected.sourceIndex, candidateIndex: diagnostics.selected.candidateIndex, identity: diagnostics.selected.identity } : null,
  }
}

async function readRound23ScrollMatrixResult(cdp, page, token) {
  const expression = round23ScrollMatrixResultExpression(page, token)
  const first = await cdp.evaluate(expression)
  if (!first || first.observerMissing || first.lastItemDiagnostics == null) {
    await cdp.evaluate(round23ScrollMatrixObserverCleanupExpression(token))
    return first
  }

  const samples = [scrollMatrixDiagnosticSample(first)]
  let final = first
  let stable = false
  let stableCount = 1
  let previousSignature = JSON.stringify(samples[0])
  let samplingFailure = null
  try {
    for (let index = 1; index < ROUND23_SCROLL_MATRIX_DIAGNOSTIC_SAMPLE_COUNT; index += 1) {
      await sleep(ROUND23_SCROLL_MATRIX_DIAGNOSTIC_SAMPLE_INTERVAL_MS)
      const current = await cdp.evaluate(expression)
      if (!current || current.observerMissing || current.lastItemDiagnostics == null) {
        samplingFailure = 'diagnostic-sample-missing'
        break
      }
      final = current
      const sample = scrollMatrixDiagnosticSample(current)
      samples.push(sample)
      const signature = JSON.stringify(sample)
      stableCount = signature === previousSignature ? stableCount + 1 : 1
      previousSignature = signature
      if (stableCount >= 3) {
        stable = true
        break
      }
    }
  } catch (_) {
    samplingFailure = 'diagnostic-sample-evaluation-failed'
  }

  await cdp.evaluate(round23ScrollMatrixObserverCleanupExpression(token))
  const failureReasons = [...(final.lastItemDiagnostics?.failureReasons || [])]
  if (!stable) failureReasons.push('target-geometry-unstable')
  return {
    ...final,
    lastItemVisible: stable && final.lastItemVisible === true,
    lastItemOperable: stable && final.lastItemOperable === true,
    lastItemReachable: stable && final.lastItemReachable === true,
    lastItemDiagnostics: {
      ...final.lastItemDiagnostics,
      failureReasons: [...new Set(failureReasons)],
      stability: { stable, sampleCount: samples.length, samples, failureReason: samplingFailure },
    },
  }
}

async function runRound23ScrollMatrix(cdp, options = {}) {
  const rows = []
  const startViewport = await cdp.evaluate('({ width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio })')
  for (const page of ROUND23_SCROLL_MATRIX_PAGES) {
    for (const viewport of ROUND23_SCROLL_MATRIX_VIEWPORTS) {
      const token = crypto.randomUUID()
      let row = { pageId: page.id, viewport, routeReady: false, ownerSelector: page.ownerSelector, ownerCount: 0, wheelDispatchCount: 0, expectedOwnerWheelCount: null, wheelStartTop: null, wheelEndTop: null, wheelReached: false, lastItemVisible: false, lastItemOperable: false, lastItemFullyContained: false, lastItemReachable: false, lastItemDiagnostics: null, horizontalOverflow: null, horizontalDiagnostics: null }
      try {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport, height: startViewport?.height || 900, deviceScaleFactor: startViewport?.deviceScaleFactor || 1, mobile: false })
        await waitForCondition(`scroll matrix viewport ${viewport}`, () => cdp.evaluate(`window.innerWidth === ${viewport}`), 5000, 100)
        await navigateHash(cdp, page.route, page.id === 'home' || page.id === 'batch-import-entry' ? '.home-view' : page.pageSelector)
        if (page.entry === 'home-batch-import') {
          await physicalClick(cdp, '.grm-desktop-home-import-card', 'scroll matrix batch import entry')
          await waitForCondition('batch import scroll matrix entry', () => cdp.evaluate('!!document.querySelector(".batch-import-overlay")'), 12000, 100)
        }
        if ((page.id === 'resource-library' || page.id === 'category-center') && (viewport === 800 || viewport === 1100)) {
          row.responsiveOverlayNormalization = await closeResponsiveResourceOverlaysBeforeWheel(cdp)
        }
        const probe = await cdp.evaluate(round23ScrollMatrixProbeExpression(page, token))
        row = { ...row, routeReady: probe?.routeReady === true, ownerCount: Number.isInteger(probe?.ownerCount) ? probe.ownerCount : 0, wheelStartTop: Number.isFinite(probe?.ownerScrollTop) ? probe.ownerScrollTop : null, ownerScrollHeight: probe?.ownerScrollHeight ?? null, ownerClientHeight: probe?.ownerClientHeight ?? null, initialProbe: probe }
        if (!probe?.routeReady || probe.ownerCount !== 1 || probe.ownerMatches !== true) {
          row.failure = 'page or unique scroll owner did not reach its exact ready state'
        } else {
          const wheel = await physicalWheelUntilBottom(cdp, page.ownerSelector)
          const settled = await readRound23ScrollMatrixResult(cdp, page, token)
          row = { ...row, ...settled, wheelDispatchCount: Number.isInteger(settled?.expectedOwnerWheelCount) ? settled.expectedOwnerWheelCount : 0, wheelReached: wheel.reached === true, wheelSamples: wheel.samples, wheelStartTop: probe.ownerScrollTop }
          if (settled?.observerMissing) row.failure = 'wheel observer was missing after physical input'
        }
      } catch (error) {
        row.failure = error?.stack || String(error)
        try {
          await cdp.evaluate(`(() => { const observer = window.__round23ScrollMatrixObserver; if (observer?.token !== ${JSON.stringify(token)}) return false; document.removeEventListener('wheel', observer.listener, { capture: true }); delete window.__round23ScrollMatrixObserver; return true })()`)
        } catch (cleanupError) { row.observerCleanupFailure = cleanupError?.message || String(cleanupError) }
      }
      rows.push(row)
      if (page.entry === 'home-batch-import') {
        try {
          const open = await cdp.evaluate('!!document.querySelector(".batch-import-overlay")')
          if (open) {
            await physicalClick(cdp, '.batch-import__close-btn', 'close scroll matrix batch import entry')
            await waitForCondition('batch import scroll matrix close', () => cdp.evaluate('!document.querySelector(".batch-import-overlay")'), 10000, 100)
          }
        } catch (error) {
          row.closeFailure = error?.stack || String(error)
        }
      }
    }
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: startViewport?.height || 900, deviceScaleFactor: startViewport?.deviceScaleFactor || 1, mobile: false })
  await navigateHash(cdp, '#/games', '.generic-resource-view')
  const contract = evaluateRound23ScrollMatrixContract(rows)
  if (options.phase) options.phase.info('scrollMatrix', { rows, contract })
  return { rows, contract }
}

async function captureScreenshot(cdp, outputDir, name, recorder, association, io = {}) {
  if (!recorder.results.artifacts.some(item => item.name === name)) recorder.reserveArtifact(name, path.join(outputDir, name), association)
  const result = await cdp.send('Page.captureScreenshot', { format: 'png' }, 30000)
  if (!result?.data) throw new Error(`empty screenshot ${name}`)
  const filePath = path.join(outputDir, name)
  const buffer = Buffer.from(result.data, 'base64')
  ;(io.writeFile || fs.writeFileSync)(filePath, buffer)
  if (!fileExistsNonEmpty(filePath)) throw new Error(`zero-byte screenshot ${name}`)
  const createdToken = crypto.randomUUID()
  recorder.recordArtifact(name, filePath, recorder.runId, association, createdToken)
  return { path: filePath, size: buffer.length, createdToken, sha256: sha256File(filePath), mtimeMs: fs.statSync(filePath).mtimeMs }
}

function readProjectSecurityEvidence() {
  const mainWindow = fs.readFileSync(path.join(ROOT, 'electron', 'window', 'main-window.js'), 'utf8')
  const folderWindow = fs.readFileSync(path.join(ROOT, 'electron', 'window', 'folder-window.js'), 'utf8')
  const sender = fs.readFileSync(path.join(ROOT, 'electron', 'utils', 'validate-sender-frame.js'), 'utf8')
  const security = {
    mainWindow: {
      nodeIntegrationFalse: /nodeIntegration:\s*false/.test(mainWindow),
      contextIsolationTrue: /contextIsolation:\s*true/.test(mainWindow),
      webSecurityTrue: /webSecurity:\s*true/.test(mainWindow),
    },
    folderWindow: {
      nodeIntegrationFalse: /nodeIntegration:\s*false/.test(folderWindow),
      contextIsolationTrue: /contextIsolation:\s*true/.test(folderWindow),
      webSecurityTrue: /webSecurity:\s*true/.test(folderWindow),
    },
    topFrameAuthorization: /frame\.parent !== null/.test(sender) && /getTrustedEntry\(event\.sender\)/.test(sender),
    windowOpenDenied: /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/.test(mainWindow) && /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/.test(folderWindow),
  }
  return security
}

function readBaselineSafety(rootDbPath) {
  const saveData = path.dirname(rootDbPath)
  const appRoot = path.dirname(saveData)
  const backupRoots = [path.join(saveData, 'Backups'), path.join(appRoot, 'Backups')]
  const backup = backupRoots.map(folder => {
    if (!fs.existsSync(folder)) return { folder, exists: false, files: 0, bytes: 0 }
    const files = fs.readdirSync(folder, { recursive: true }).map(name => path.join(folder, name)).filter(item => { try { return fs.statSync(item).isFile() } catch (_) { return false } })
    return { folder, exists: true, files: files.length, bytes: files.reduce((sum, item) => sum + fs.statSync(item).size, 0) }
  })
  const pet = path.join(saveData, 'pet-data.json')
  return { database: fileFingerprint(rootDbPath), backup, petExists: fs.existsSync(pet) }
}

function buildFixtureDefinition(tempRoot, resourceOwner) {
  const resourceDir = path.join(tempRoot, 'fixture-resources')
  if (resourceOwner) resourceOwner.registerDirectory('fixture-resource-dir', resourceDir)
  fs.mkdirSync(resourceDir, { recursive: true })
  const availableFile = path.join(resourceDir, 'available-round23.bin')
  if (resourceOwner) resourceOwner.registerFile('available-fixture', availableFile)
  fs.writeFileSync(availableFile, 'round23-available-fixture', 'utf8')
  const databasePath = path.join(tempRoot, 'SaveData', 'database.db')
  const tags = ['round23-shared', '中文标签', 'long-title-proof']
  const gameResources = []
  for (let index = 0; index < 32; index += 1) {
    const id = `game-r23-${String(index).padStart(2, '0')}`
    gameResources.push({
      id,
      resourceType: 'game',
      name: index === 0 ? 'Round23 可用资源｜超长标题与多标签' : `Round23 游戏资源 ${index}`,
      description: 'Round23 synthetic offline fixture',
      resourcePath: index === 0 ? availableFile : path.join(resourceDir, `missing-${index}.exe`),
      fileExists: index === 0,
      isFavorite: index === 0,
      tags,
      developers: ['Round23'],
      publisher: ['Offline Fixture'],
      visitedSessions: [],
      playTime: 0,
      addedDate: '2026-09-07T00:00:00.000Z',
      availability: index === 0 ? 'available' : index === 1 ? 'drive-offline' : 'missing',
      storageBinding: index === 1 ? {
        version: 1, stableId: 'round23-offline-volume', identitySource: 'volume-guid', identityReliable: true,
        relativePath: 'round23/missing-1.exe', entryKind: 'file', originalDriveLetter: 'Z:', volumeLabelHint: 'Round23-Offline',
        createdAt: '2026-09-07T00:00:00.000Z', updatedAt: '2026-09-07T00:00:00.000Z',
      } : null,
      parentFolderId: index <= 1 ? 'r23root' : null,
    })
  }
  const otherResources = [
    ['software', 'software-r23-00', '软件'], ['manga', 'manga-r23-00', '漫画'], ['single-image', 'single-image-r23-00', '单图'],
    ['movie', 'video-r23-00', '电影'], ['animation', 'anime-r23-00', '番剧'], ['novel', 'novel-r23-00', '小说'],
    ['website', 'website-r23-00', '网站'], ['audio', 'audio-r23-00', '声音'], ['other', 'other-r23-00', '其它'],
  ].map(([resourceType, id, label]) => ({
    id, resourceType, name: `Round23 ${label} 资源`, description: 'Round23 synthetic resource', resourcePath: availableFile,
    fileExists: true, isFavorite: false, tags, addedDate: '2026-09-07T00:00:00.000Z', visitedSessions: [],
    availability: 'available', storageBinding: null,
  }))
  const byPage = {
    games: gameResources, software: [otherResources[0]], images: [otherResources[1]], 'single-image': [otherResources[2]],
    videos: [otherResources[3]], 'anime-series': [otherResources[4]], novels: [otherResources[5]], websites: [otherResources[6]],
    audio: [otherResources[7]], other: [otherResources[8]],
  }
  byPage.videos.push({ ...otherResources[3], id: 'video-r23-01', name: 'Round23 电影备用资源' })
  const folderDefinitions = [
    { id: 'r23root', name: 'Round23 根文件夹', parentFolderId: null, defaultOpenMode: 'expand', tags: ['round23-root', '中文标签'] },
    { id: 'r23child', name: 'Round23 子文件夹', parentFolderId: 'r23root', defaultOpenMode: 'expand', tags: ['round23-child'] },
    { id: 'r23grand', name: 'Round23 孙文件夹', parentFolderId: 'r23child', defaultOpenMode: 'expand', tags: ['round23-grand'] },
  ]
  const startupSettings = { lastView: 'home', hasShowUpdateDialog: true }
  const allResources = Object.values(byPage).flat()
  const canonicalAggregateType = resourceType => ({ game: 'games', manga: 'manga', 'single-image': 'singleImage', movie: 'video', animation: 'videoFolder', novel: 'novel', website: 'website', audio: 'audio', software: 'software', other: 'other' }[resourceType] || resourceType)
  return {
    resourceDir, availableFile, databasePath, folderIds: folderDefinitions.map(folder => folder.id),
    resourceCount: allResources.length, gameCount: gameResources.length,
    startupSettings,
    byPage, folders: folderDefinitions,
    group: { id: 'mg-r23', pageId: 'videos', canonicalGroupKey: 'videos::round23', displayName: 'Round23 资源组', members: [
      { id: 'mgm-r23-main', resourceType: 'video', resourceId: 'video-r23-00', role: 'main', sortOrder: 0 },
      { id: 'mgm-r23-alternate', resourceType: 'video', resourceId: 'video-r23-01', role: 'alternateVideo', sortOrder: 1 },
    ] },
    expected: {
      aggregateIds: allResources.map(resource => `${canonicalAggregateType(resource.resourceType)}::${resource.id}`),
      aggregateNames: allResources.map(resource => resource.name),
      gamesIds: gameResources.map(resource => resource.id),
      folderNames: folderDefinitions.map(folder => folder.name),
    },
  }
}

async function probeStartupRootFailClosed(tempRoot, runId, resourceOwner, io = {}) {
  const probePath = path.join(tempRoot, `root-contract-probe-${runId}.cjs`)
  resourceOwner.registerFile('root-contract-probe', probePath)
  const source = `'use strict'\nconst dataRoot = require(${JSON.stringify(path.join(ROOT, 'electron', 'utils', 'data-root.js'))})\ntry { dataRoot.getSaveDataDir(); process.exitCode = 2 } catch (error) { if (!/GRM_TEMP_DATA_ROOT/.test(String(error && error.message || error))) process.exitCode = 3; else process.exitCode = 0 }\n`
  ;(io.writeFile || fs.writeFileSync)(probePath, source, 'utf8')
  const env = { ...process.env, GRM_SMOKE_TEST: '1' }
  delete env.GRM_TEMP_DATA_ROOT
  delete env[ACCEPTANCE_HOLD_OPEN_ENV]
  const child = (io.spawnOwned || spawnOwned)(process.execPath, [probePath], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  resourceOwner.registerProcess('root-contract-probe', child)
  const exited = await (io.waitForExit || waitForExit)(child.child, 10000)
  return { exited, exitCode: child.state.exitCode, failClosed: exited === true && child.state.exitCode === 0, probePath, syntheticIo: Boolean(io.syntheticIo) }
}

async function seedIsolatedFixture(electronPath, tempRoot, userDataRoot, runId, fixture, resourceOwner, io = {}) {
  const fixturePath = path.join(tempRoot, 'fixture-definition.json')
  const seedPath = path.join(ROOT, `.grm-round23-seed-${runId}.cjs`)
  if (!resourceOwner) throw new Error('fixture seed requires an owned-resource registry')
  resourceOwner.registerFile('fixture-definition', fixturePath)
  ;(io.writeFile || fs.writeFileSync)(fixturePath, JSON.stringify(fixture), 'utf8')
  const seedSource = `'use strict'\nconst fs = require('fs')\nconst path = require('path')\nconst { app } = require('electron')\nconst fixture = JSON.parse(fs.readFileSync(${JSON.stringify(fixturePath)}, 'utf8'))\napp.whenReady().then(async () => {\n  let connection = null\n  let exitCode = 0\n  try {\n    const sqlite = require(path.join(process.cwd(), 'electron', 'database', 'sqlite'))\n    const initialized = await sqlite.initializeDatabase()\n    if (!initialized || !initialized.ok) throw new Error('isolated database initialization failed: ' + JSON.stringify(initialized))\n    for (const [pageId, resources] of Object.entries(fixture.byPage)) {\n      const result = await sqlite.savePageResources(pageId, resources)\n      if (!result || !result.ok) throw new Error('savePageResources failed: ' + pageId + ' ' + JSON.stringify(result))\n    }\n    const repo = require(path.join(process.cwd(), 'electron', 'database', 'resource-folder-repository'))\n    for (const folder of fixture.folders) {\n      const result = await repo.createFolder({ id: folder.id, pageId: 'games', resourceType: 'game', ...folder, description: 'Round23 nested fixture', metadata: { count: 3 } })\n      if (!result || !result.ok) throw new Error('createFolder failed: ' + folder.id + ' ' + JSON.stringify(result))\n    }\n    const Database = require('better-sqlite3')\n    connection = new Database(fixture.databasePath)\n    const now = '2026-09-07T00:00:00.000Z'\n    const group = fixture.group\n    connection.prepare('INSERT OR REPLACE INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)').run(group.id, group.pageId, group.canonicalGroupKey, group.displayName, now, now)\n    const member = connection.prepare('INSERT OR REPLACE INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)')\n    for (const item of group.members) member.run(item.id, group.id, item.resourceType, item.resourceId, item.role, item.sortOrder, now, now)\n  } catch (error) {\n    exitCode = 1\n    process.stderr.write(String(error && (error.stack || error.message) || error))\n  } finally {\n    try { if (connection && connection.open) connection.close() } catch (error) { exitCode = 1; process.stderr.write(String(error && error.message || error)) }\n    app.exit(exitCode)\n  }\n})\n`
  resourceOwner.registerFile('seed-script', seedPath)
  const startupSettingsSeedMarker = "    if (!initialized || !initialized.ok) throw new Error('isolated database initialization failed: ' + JSON.stringify(initialized))\n"
  const startupSettingsSeedBlock = [
    '    const startupSettings = fixture.startupSettings',
    "    if (!startupSettings || startupSettings.lastView !== 'home' || startupSettings.hasShowUpdateDialog !== true || Object.keys(startupSettings).length !== 2) throw new Error('fixture startup settings are invalid: ' + JSON.stringify(startupSettings))",
    '    const settingsSave = await sqlite.saveSettingsToSqlite(startupSettings)',
    "    if (!settingsSave || settingsSave.ok !== true) throw new Error('settings save failed: ' + JSON.stringify(settingsSave))",
    '    const settingsRead = await sqlite.getSettingsFromSqlite()',
    "    if (!settingsRead || settingsRead.ok !== true) throw new Error('settings read failed: ' + JSON.stringify(settingsRead))",
    "    if (!settingsRead.settings || settingsRead.settings.lastView !== 'home' || settingsRead.settings.hasShowUpdateDialog !== true) throw new Error('startup settings read-back mismatch: ' + JSON.stringify(settingsRead.settings))",
  ].join('\n')
  const materializedSeedSource = seedSource.replace(startupSettingsSeedMarker, startupSettingsSeedMarker + startupSettingsSeedBlock + '\n')
  ;(io.writeFile || fs.writeFileSync)(seedPath, materializedSeedSource, 'utf8')
  const seedEnv = { ...process.env, NODE_ENV: 'development', GRM_SMOKE_TEST: '1', GRM_TEMP_DATA_ROOT: tempRoot, ELECTRON_DISABLE_GPU: '1' }
  delete seedEnv[ACCEPTANCE_HOLD_OPEN_ENV]
  delete seedEnv.ELECTRON_RUN_AS_NODE
  const seed = (io.spawnOwned || spawnOwned)(electronPath, [seedPath, `--user-data-dir=${userDataRoot}`], { cwd: ROOT, env: seedEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  resourceOwner.registerProcess('fixture-seed', seed)
  const exited = await (io.waitForExit || waitForExit)(seed.child, 60000)
  if (!exited) {
    const termination = await (io.terminateOwnedProcess || terminateOwnedProcess)(seed)
    throw new Error(`fixture seed Electron did not exit: ${JSON.stringify(termination)} output=${seed.state.output}`)
  }
  if (seed.state.exitCode !== 0) throw new Error(`fixture seed Electron failed code=${seed.state.exitCode} output=${seed.state.output}`)
  return { fixturePath, seedPath, pid: seed.state.pid, exitCode: seed.state.exitCode, output: seed.state.output }
}

function buildFormalElectronLaunchContract(parentEnv, { tempRoot, rootOwnershipToken, runId }) {
  const electronEnv = {
    ...parentEnv,
    NODE_ENV: 'development',
    GRM_SMOKE_TEST: '1',
    GRM_ROUND23_NATIVE_WINDOW_WITNESS: '1',
    GRM_TEMP_DATA_ROOT: tempRoot,
    [ROOT_TOKEN_ENV]: rootOwnershipToken,
    [RUN_ID_ENV]: runId,
    [ACCEPTANCE_HOLD_OPEN_ENV]: '1',
    [ROUND23_EXTERNAL_IO_ENV]: 'record',
  }
  delete electronEnv.ELECTRON_DISABLE_GPU
  delete electronEnv.ELECTRON_RUN_AS_NODE

  const externalIoAdapter = electronEnv[ROUND23_EXTERNAL_IO_ENV] === 'record'
  if (!externalIoAdapter) throw new Error('formal Electron launch requires the external I/O record contract')

  return Object.freeze({
    electronEnv: Object.freeze(electronEnv),
    resourceLibraryOptions: Object.freeze({ externalIoAdapter, tempRoot }),
  })
}

async function runFormal(args, injected = {}) {
  const deps = {
    resolveElectronExecutable,
    probeElectronAbi,
    freePort,
    isPortOpen,
    spawnOwned,
    terminateOwnedProcess,
    waitForCondition,
    connectMainTarget,
    httpGetText,
    probeStartupRootFailClosed,
    seedIsolatedFixture,
    runResourceLibraryAcceptance,
    buildFixtureDefinition,
    readProjectSecurityEvidence,
    readBaselineSafety,
    ...injected,
  }
  const runId = crypto.randomUUID()
  const outputDir = path.join(args.acceptBase, runId)
  fs.mkdirSync(outputDir, { recursive: true })
  const recorder = createRecorder(outputDir, { runId })
  recorder.reserveRequiredArtifacts()
  recorder.setInfo('acceptBase', args.acceptBase)
  recorder.setInfo('outputDir', outputDir)
  recorder.setInfo('startedAt', nowIso())
  recorder.setInfo('cwd', process.cwd())
  recorder.setInfo('root', ROOT)
  recorder.setInfo('nodeVersion', process.version)
  recorder.setInfo('platform', process.platform)
  recorder.setInfo('electronVersion', (() => { try { return require('electron/package.json').version } catch (_) { return null } })())
  recorder.setInfo('durableEvidence', { outputDir, manifest: path.join(outputDir, 'results.json'), requiredArtifacts: REQUIRED_ARTIFACTS })
  const rootDbPath = resolveSafetyBaselineDatabasePath()
  const safetyBefore = deps.readBaselineSafety(rootDbPath)
  recorder.setInfo('safetyBefore', safetyBefore)
  recorder.setInfo('safetyBaselineDatabase', rootDbPath)
  recorder.setInfo('safetyBaselineReady', hasNonEmptyFingerprint(safetyBefore.database))
  recorder.setInfo('preloadBaseline', buildPreloadBaseline())
  let tempRoot = null
  let userDataRoot = null
  let debugPort = null
  let vite = null
  let electron = null
  let seedResult = null
  let mainCdp = null
  const connectionOwner = createConnectionOwner(injected.connectionOwnerOptions || {})
  let fixture = null
  let cleanupError = null
    let dataRootWasVerified = false
    let realElectronStarted = false
    let startupRootProbe = { failClosed: false, status: 'NOT VERIFIED' }
  let rootOwnershipToken = null
  const resourceOwner = createResourceOwner({ terminateProcess: deps.terminateOwnedProcess, ...(injected.resourceOwnerOptions || {}) })
  const previousEnvironment = { GRM_TEMP_DATA_ROOT: process.env.GRM_TEMP_DATA_ROOT, GRM_SMOKE_TEST: process.env.GRM_SMOKE_TEST, [ROOT_TOKEN_ENV]: process.env[ROOT_TOKEN_ENV], [RUN_ID_ENV]: process.env[RUN_ID_ENV] }
  try {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `grm-round23-electron-${runId.slice(0, 8)}-`))
    rootOwnershipToken = crypto.randomUUID()
    const rootMarkerPath = path.join(tempRoot, ROOT_MARKER_NAME)
    resourceOwner.registerFile('root-ownership-marker', rootMarkerPath)
    fs.writeFileSync(rootMarkerPath, JSON.stringify({
      version: ROOT_MARKER_VERSION,
      owner: ROOT_MARKER_OWNER,
      root: fs.realpathSync(tempRoot),
      token: rootOwnershipToken,
    }), 'utf8')
    userDataRoot = fs.mkdtempSync(path.join(tempRoot, 'chromium-'))
    debugPort = await deps.freePort()
    recorder.setInfo('tempRoot', tempRoot)
    recorder.setInfo('userDataRoot', userDataRoot)
    recorder.setInfo('debugPort', debugPort)
    const environment = recorder.phase('environment-preflight')
    if (typeof deps.onTempRoot === 'function') deps.onTempRoot(tempRoot)
    const resolvedElectron = deps.resolveElectronExecutable(ROOT)
    const electronPresent = fs.existsSync(resolvedElectron.path)
    const abiReady = electronPresent && deps.probeElectronAbi()
    try {
      startupRootProbe = await deps.probeStartupRootFailClosed(tempRoot, runId, resourceOwner)
    } catch (error) {
      startupRootProbe = { failClosed: false, status: 'FAIL', error: error.stack || String(error) }
      recorder.addBlocker(`startup root fail-closed probe failed: ${error.message || error}`)
    }
    if (abiReady) fixture = deps.buildFixtureDefinition(tempRoot, resourceOwner)
    recorder.setInfo('startupRootFailClosed', startupRootProbe)
    environment.check('electron-binary-present', 'installed Electron executable exists', electronPresent, resolvedElectron)
    environment.check('electron-abi-ready', 'better-sqlite3 loads in installed Electron without rebuild/download', abiReady, { verifiedWithoutInstall: true })
    environment.check('temp-root-unique', 'owned unique temp root and userData child', path.isAbsolute(tempRoot) && path.isAbsolute(userDataRoot) && userDataRoot.startsWith(tempRoot), { tempRoot, userDataRoot, runId })
    const fixtureDirectory = path.join(tempRoot, 'fixture-resources')
    const fixtureDirectoryOwned = resourceOwner.names().directories.includes('fixture-resource-dir') && fs.existsSync(fixtureDirectory)
    environment.check('fixture-resource-dir-owned', 'fixture directory is created and owned before fixture writes', fixtureDirectoryOwned, { fixtureDirectory, owner: resourceOwner.names(), status: fixtureDirectoryOwned ? 'PASS' : 'NOT VERIFIED' })
    if (startupRootProbe.failClosed !== true) {
      environment.check('runtime-root-contract', 'startup smoke mode without GRM_TEMP_DATA_ROOT must fail closed before DB/window', false, { status: 'FAIL', startupRootProbe })
      throw new Error(`startup root contract did not fail closed: ${JSON.stringify(startupRootProbe)}`)
    }
    if (!abiReady) {
      recorder.addBlocker('NOT VERIFIED: real Electron was not started because the installed better-sqlite3 binary failed the offline Electron ABI probe; no prebuild-install/electron-rebuild was run.')
      environment.check('runtime-root-contract', 'NOT VERIFIED because Electron did not start', false, { status: 'NOT VERIFIED', reason: 'electron-abi-ready', startupRootProbe })
      environment.check('real-electron-launch', 'NOT VERIFIED because Electron did not start', false, { status: 'NOT VERIFIED', reason: 'electron-abi-ready' })
      environment.check('real-cdp-connection', 'NOT VERIFIED because Electron did not start', false, { status: 'NOT VERIFIED', reason: 'electron-abi-ready' })
      for (const phaseName of EXPECTED_PHASES.slice(1, 6)) recordBlockedChecks(recorder, phaseName, 'real Electron unavailable after ABI preflight')
      const security = readProjectSecurityEvidence()
      const securityPhase = recorder.phase('preload-and-sender-security')
      const baseline = recorder.results.info.preloadBaseline
      securityPhase.info('sourceOnly', {
        ...security,
        preloadContractVersion: baseline.contractVersion,
        preloadSemanticValid: baseline.semanticValid,
        preloadSemanticErrors: baseline.semanticErrors,
        preloadNoEagerInvoke: baseline.noEagerInvoke,
        preloadSourceKeyCount: baseline.keys.length,
      })
      for (const checkId of REQUIRED_CHECKS_BY_PHASE['preload-and-sender-security']) {
        securityPhase.check(checkId, 'NOT VERIFIED: runtime Electron/preload evidence unavailable; source-only inspection is retained separately', false, { status: 'NOT VERIFIED', reason: 'electron ABI blocker', sourceOnly: true, evidenceLevel: 'source-only', runtimeObserved: false, runtimeStatus: 'NOT VERIFIED', source: security })
      }
    } else {
      process.env[ROOT_TOKEN_ENV] = rootOwnershipToken
      seedResult = await deps.seedIsolatedFixture(resolvedElectron.path, tempRoot, userDataRoot, runId, fixture, resourceOwner)
      recorder.setInfo('fixture', fixture)
      recorder.setInfo('fixtureSeed', seedResult)
      process.env.GRM_SMOKE_TEST = '1'
      process.env.GRM_TEMP_DATA_ROOT = tempRoot
      const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
      if (await deps.isPortOpen(DEFAULT_VITE_PORT)) throw new Error(`refusing to use occupied Vite port ${DEFAULT_VITE_PORT}`)
      const viteEnv = { ...process.env }
      delete viteEnv[ACCEPTANCE_HOLD_OPEN_ENV]
      vite = deps.spawnOwned(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(DEFAULT_VITE_PORT)], { cwd: ROOT, env: viteEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      resourceOwner.registerProcess('vite', vite)
      await deps.waitForCondition('Vite server', async () => {
        if (vite.state.exited) throw new Error(`Vite exited code=${vite.state.exitCode}`)
        const response = await deps.httpGetText(DEFAULT_VITE_PORT, '/')
        return response.status === 200 && /<html/i.test(response.body)
      }, 60000, 200)
      const formalLaunchContract = buildFormalElectronLaunchContract(process.env, { tempRoot, rootOwnershipToken, runId })
      electron = deps.spawnOwned(resolvedElectron.path, [ROOT, `--user-data-dir=${userDataRoot}`, `--remote-debugging-port=${debugPort}`], { cwd: ROOT, env: formalLaunchContract.electronEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      resourceOwner.registerProcess('electron', electron)
      realElectronStarted = true
      recorder.setInfo('ownedPids', { vite: vite.state.pid, electron: electron.state.pid })
      const connected = await deps.connectMainTarget(debugPort, electron, connectionOwner)
      mainCdp = connected.cdp
      const environmentRootResult = await mainCdp.evaluate('window.electronAPI && window.electronAPI.getSaveDataDirectory ? window.electronAPI.getSaveDataDirectory() : null')
      const environmentRoot = typeof environmentRootResult === 'string' ? environmentRootResult : null
      const expectedSaveData = path.join(tempRoot, 'SaveData')
      dataRootWasVerified = path.resolve(environmentRoot || '') === path.resolve(expectedSaveData)
      environment.check('runtime-root-contract', 'runtime getSaveDataDirectory resolves to owned temp SaveData', dataRootWasVerified, { runtime: environmentRootResult, runtimeType: typeof environmentRootResult, expected: expectedSaveData })
      if (!dataRootWasVerified) throw new Error(`runtime data root mismatch: expected ${expectedSaveData} got ${JSON.stringify(environmentRootResult)}`)
      environment.check('real-electron-launch', 'real Electron child remains alive after page load', realElectronStarted && !electron.state.exited, { pid: electron.state.pid, pageUrl: connected.page.url })
      const preloadKeys = await mainCdp.evaluate('window.electronAPI ? Object.keys(window.electronAPI).sort() : []')
      environment.check('real-cdp-connection', 'CDP is connected to actual Electron renderer with preload', Array.isArray(preloadKeys) && preloadKeys.length > 0, { preloadCount: preloadKeys.length })
      await deps.runResourceLibraryAcceptance(mainCdp, debugPort, electron, fixture, outputDir, recorder, connectionOwner, {
        ...formalLaunchContract.resourceLibraryOptions,
      })
      const security = deps.readProjectSecurityEvidence()
      const securityPhase = recorder.phase('preload-and-sender-security')
      const baseline = recorder.results.info.preloadBaseline
      const preloadAssessment = assessPreloadSecurity(baseline, preloadKeys, [ROUND23_NATIVE_WINDOW_WITNESS_API_KEY])
      const diagnosticWitnessCount = Array.isArray(preloadKeys)
        ? preloadKeys.filter(key => key === ROUND23_NATIVE_WINDOW_WITNESS_API_KEY).length
        : null
      const preloadEvidence = {
        contractVersion: baseline.contractVersion,
        semanticValid: baseline.semanticValid,
        semanticErrors: baseline.semanticErrors,
        noEagerInvoke: baseline.noEagerInvoke,
        baselineValid: preloadAssessment.baselineValid,
        semanticErrorsValid: preloadAssessment.semanticErrorsValid,
        fixedPathsValid: preloadAssessment.fixedPathsValid,
        runtimeKeysValid: preloadAssessment.runtimeKeysValid,
        diagnosticAllowlistValid: preloadAssessment.diagnosticAllowlistValid,
        defaultKeyCount: baseline.keys.length,
        runtimeKeyCount: Array.isArray(preloadKeys) ? preloadKeys.length : null,
        missingKeys: preloadAssessment.missingKeys,
        extraKeys: preloadAssessment.extraKeys,
        unexpectedExtraKeys: preloadAssessment.unexpectedExtraKeys,
        duplicateKeys: preloadAssessment.duplicateKeys,
        allowedDiagnosticKeys: preloadAssessment.allowedDiagnosticKeys,
        diagnosticWitnessCount,
        diagnosticWitnessPresent: preloadAssessment.diagnosticKeysPresent,
      }
      securityPhase.check('preload-key-set-baseline', 'runtime electronAPI key set matches the semantic default baseline plus the exact opted-in witness key', preloadAssessment.keySetMatches, preloadEvidence)
      const preloadKeyCountMatches = preloadAssessment.keySetMatches &&
        Array.isArray(preloadKeys) &&
        preloadKeys.length === baseline.keys.length + 1 &&
        diagnosticWitnessCount === 1
      securityPhase.check('preload-key-count-baseline', 'runtime electronAPI key count matches the semantic default baseline plus exactly one opted-in witness key', preloadKeyCountMatches, { ...preloadEvidence, optedInWitnessKeys: 1 })
      securityPhase.check('no-ipc-widening', 'semantic default baseline and runtime key set show no widening beyond the exact opted-in witness key', preloadAssessment.noIpcWidening, preloadEvidence)
      securityPhase.check('main-window-security', 'source-only main window secure preferences; runtime BrowserWindow preferences are NOT VERIFIED', Object.values(security.mainWindow).every(Boolean), { status: Object.values(security.mainWindow).every(Boolean) ? 'PASS' : 'FAIL', sourceOnly: true, evidenceLevel: 'source-only', runtimeObserved: false, runtimeStatus: 'NOT VERIFIED', source: security.mainWindow })
      securityPhase.check('folder-window-security', 'source-only folder window secure preferences; runtime BrowserWindow preferences are NOT VERIFIED', Object.values(security.folderWindow).every(Boolean), { status: Object.values(security.folderWindow).every(Boolean) ? 'PASS' : 'FAIL', sourceOnly: true, evidenceLevel: 'source-only', runtimeObserved: false, runtimeStatus: 'NOT VERIFIED', source: security.folderWindow })
      securityPhase.check('top-frame-authorization-source', 'source-only top-frame and trusted-webcontents checks; runtime authorization is NOT VERIFIED', security.topFrameAuthorization, { status: security.topFrameAuthorization ? 'PASS' : 'FAIL', sourceOnly: true, evidenceLevel: 'source-only', runtimeObserved: false, runtimeStatus: 'NOT VERIFIED', source: { topFrameAuthorization: security.topFrameAuthorization } })
      securityPhase.check('window-open-denied-source', 'source-only new-window denial check; runtime handler behavior is NOT VERIFIED', security.windowOpenDenied, { status: security.windowOpenDenied ? 'PASS' : 'FAIL', sourceOnly: true, evidenceLevel: 'source-only', runtimeObserved: false, runtimeStatus: 'NOT VERIFIED', source: { windowOpenDenied: security.windowOpenDenied } })
    }
  } catch (error) {
    recorder.setInfo('fatalError', error.stack || error.message || String(error))
    recorder.addBlocker(`fatal: ${error.message || error}`)
    console.error('[accept] FATAL', error.stack || error)
    for (const phaseName of EXPECTED_PHASES.slice(1, -1)) {
      if (!recorder.results.phases.some(item => item.name === phaseName)) recordBlockedChecks(recorder, phaseName, `execution stopped before ${phaseName}`)
    }
    recordMissingChecksForExecutedPhases(recorder, 'execution stopped before this required check')
  } finally {
    const cleanupPhase = recorder.results.phases.some(item => item.name === 'isolation-and-cleanup')
      ? recorder.results.phases.find(item => item.name === 'isolation-and-cleanup')
      : recorder.phase('isolation-and-cleanup')
    const cleanupFailures = []
    let connectionCloseOk = true
    try { await connectionOwner.closeAll() } catch (error) { connectionCloseOk = false; cleanupFailures.push(error.stack || String(error)) }
    const remainingConnections = connectionOwner.names()
    let processResults = []
    let ownProcessesExited = false
    let processStop = { processResults: [], failures: [], allExited: false }
    try { processStop = await resourceOwner.stopProcesses(); processResults = processStop.processResults; ownProcessesExited = processStop.allExited; cleanupFailures.push(...processStop.failures) } catch (error) { cleanupFailures.push(error.stack || String(error)) }
    let debugPortClosed = debugPort === null ? true : false
    try { debugPortClosed = debugPort === null ? true : !(await deps.isPortOpen(debugPort)) } catch (error) { cleanupFailures.push(error.stack || String(error)) }
    const viteWasOwned = resourceOwner.names().processes.includes('vite')
    let vitePortClosed = !viteWasOwned
    try { vitePortClosed = !viteWasOwned || !(await deps.isPortOpen(DEFAULT_VITE_PORT)) } catch (error) { cleanupFailures.push(error.stack || String(error)) }
    let safetyAfterBeforeCleanup = null
    try { safetyAfterBeforeCleanup = deps.readBaselineSafety(rootDbPath) } catch (error) { cleanupFailures.push(error.stack || String(error)) }
    let safetyAfter = null
    let finalSafetyReadOk = false
    let finalSafetyError = null
    try { safetyAfter = deps.readBaselineSafety(rootDbPath); finalSafetyReadOk = true } catch (error) { finalSafetyError = error.stack || String(error); cleanupFailures.push(finalSafetyError) }
    const databaseFingerprintUnchanged = finalSafetyReadOk && hasNonEmptyFingerprint(safetyBefore.database) && hasNonEmptyFingerprint(safetyAfter.database) && JSON.stringify(safetyBefore.database) === JSON.stringify(safetyAfter.database)
    const backupAndPetUnchanged = finalSafetyReadOk && JSON.stringify(safetyBefore.backup) === JSON.stringify(safetyAfter.backup) && safetyBefore.petExists === safetyAfter.petExists
    const globalCleanupSafe = connectionCloseOk && ownProcessesExited && debugPortClosed && vitePortClosed && finalSafetyReadOk && databaseFingerprintUnchanged && backupAndPetUnchanged
    let ownedResourceCleanup = { ok: false, processResults, failures: [], remainingFiles: [], remainingDirectories: [], disposableDeleteAllowed: false, deleted: false }
    try { ownedResourceCleanup = await resourceOwner.cleanup({ allowDelete: globalCleanupSafe }); if (!ownedResourceCleanup.ok) cleanupFailures.push(...ownedResourceCleanup.failures) } catch (error) { cleanupFailures.push(error.stack || String(error)); ownedResourceCleanup = { ok: false, processResults, failures: [String(error)], remainingFiles: [], remainingDirectories: [], disposableDeleteAllowed: false, deleted: false } }
    processResults = ownedResourceCleanup.processResults
    ownProcessesExited = processResults.length === resourceOwner.names().processes.length && processResults.every(item => item.exited)
    const runtimeRootVerified = realElectronStarted && dataRootWasVerified
    cleanupPhase.check('data-root-isolated', 'runtime root was owned and verified before any UI/IPC acceptance', runtimeRootVerified, { dataRootWasVerified, realElectronStarted, tempRoot, rootVerifiedBeforeAcceptance: runtimeRootVerified, status: runtimeRootVerified ? 'PASS' : 'NOT VERIFIED' })
    cleanupPhase.check('database-fingerprint-unchanged', 'real SaveData database hash/size/mtime unchanged', databaseFingerprintUnchanged, { before: safetyBefore.database, after: safetyAfter?.database || null, finalSafetyReadOk, finalSafetyError })
    cleanupPhase.check('backup-and-pet-baseline-unchanged', 'Backups and pet-data.json baseline unchanged', backupAndPetUnchanged, { before: safetyBefore, after: safetyAfter || { status: 'NOT VERIFIED', error: finalSafetyError }, finalSafetyReadOk })
    cleanupPhase.check('own-processes-exited', 'only owned process tree entries were terminated and awaited', ownProcessesExited && processStop.failures.length === 0, { processResults, expectedProcessCount: resourceOwner.names().processes.length, actualProcessCount: processResults.length, failures: processStop.failures })
    cleanupPhase.check('debug-port-closed', 'all owned CDP and Vite ports are closed after owned process termination', debugPortClosed && vitePortClosed, { debugPort, debugPortClosed, vitePort: viteWasOwned ? DEFAULT_VITE_PORT : null, vitePortClosed, connectionCloseOk, remainingConnections })
    let tempRootRemoved = false
    try {
      if (tempRoot && !args.keep && globalCleanupSafe && ownedResourceCleanup.deleted) {
        fs.rmSync(tempRoot, { recursive: true, force: true })
        tempRootRemoved = !fs.existsSync(tempRoot)
      } else if (tempRoot && !args.keep) {
        cleanupFailures.push('owned temp root retained because process, port, or registered-resource ownership was not cleanly resolved')
      }
    } catch (error) { cleanupFailures.push(error.stack || String(error)) }
    cleanupPhase.check('temp-root-removed', 'owned temp root removed after process exit', args.keep ? false : tempRootRemoved, { keep: args.keep, tempRoot })
    const cleanupOk = cleanupFailures.length === 0 && connectionCloseOk && ownedResourceCleanup.ok && ownProcessesExited && debugPortClosed && vitePortClosed && finalSafetyReadOk && databaseFingerprintUnchanged && backupAndPetUnchanged && (args.keep ? true : tempRootRemoved)
    cleanupPhase.check('cleanup-complete', 'cleanup has no failure', cleanupOk, { ownProcessesExited, debugPortClosed, vitePortClosed, connectionCloseOk, remainingConnections, tempRootRemoved, cleanupFailures, ownedResourceCleanup })
    cleanupError = cleanupFailures.length ? cleanupFailures.join('\n') : null
    recorder.setCleanup({ ok: cleanupOk, ownProcessesExited, debugPortClosed, vitePortClosed, connectionCloseOk, remainingConnections, tempRootRemoved, dataRootWasVerified, realElectronStarted, processResults, ownedResourceCleanup, cleanupFailures, finalSafetyReadOk, finalSafetyError, databaseFingerprintUnchanged, backupAndPetUnchanged })
    recorder.setInfo('safetyAfter', safetyAfter || { status: 'NOT VERIFIED', error: finalSafetyError })
    recorder.setInfo('cleanupError', cleanupError)
    recorder.setInfo('finishedAt', nowIso())
    if (previousEnvironment.GRM_TEMP_DATA_ROOT === undefined) delete process.env.GRM_TEMP_DATA_ROOT
    else process.env.GRM_TEMP_DATA_ROOT = previousEnvironment.GRM_TEMP_DATA_ROOT
    if (previousEnvironment.GRM_SMOKE_TEST === undefined) delete process.env.GRM_SMOKE_TEST
    else process.env.GRM_SMOKE_TEST = previousEnvironment.GRM_SMOKE_TEST
    if (previousEnvironment[ROOT_TOKEN_ENV] === undefined) delete process.env[ROOT_TOKEN_ENV]
    else process.env[ROOT_TOKEN_ENV] = previousEnvironment[ROOT_TOKEN_ENV]
  }
  const summary = recorder.finalize()
  let manifestWriteError = null
  try {
    recorder.persistFinalManifest(injected.manifestIo ? { io: injected.manifestIo } : {})
  } catch (error) {
    manifestWriteError = error.stack || String(error)
    recorder.setInfo('finalizeWriteFailure', manifestWriteError)
    summary.success = false
    summary.fatalError = summary.fatalError || manifestWriteError
    recorder.addBlocker(`finalize-write-failure: ${error.message || error}`)
    try { fs.writeFileSync(path.join(outputDir, 'finalize-write-failure.json'), JSON.stringify({ runId, error: manifestWriteError, summary, residual: recorder.results.info.cleanup }, null, 2), 'utf8') } catch (_) {}
  }
  if (manifestWriteError) console.error('[accept] FINALIZE WRITE FAILURE', manifestWriteError)
  console.log('[accept] RESULT', JSON.stringify(summary))
  return summary.success ? 0 : 1
}

async function navigateHash(cdp, hash, markerSelector = null) {
  await cdp.evaluate(`window.location.hash = ${JSON.stringify(hash)}`)
  await waitForCondition(`route ${hash}`, async () => {
    const state = await cdp.evaluate(`({ hash: window.location.hash, marker: ${markerSelector ? `!!document.querySelector(${JSON.stringify(markerSelector)})` : 'true'} })`)
    return state.hash === hash && state.marker
  }, 30000, 150)
}

function round23ResourceLibraryRouteReadinessExpression() {
  return `(() => {
    const route = location.hash
    const resourceView = document.querySelector('.generic-resource-view')
    const resourceViewRect = resourceView?.getBoundingClientRect()
    const rows = Array.from(document.querySelectorAll('.resource-library-folder-tree__row')).filter(row =>
      row.getAttribute('role') === 'treeitem' &&
      row.getAttribute('aria-level') === '1' &&
      row.querySelector('.resource-library-folder-tree__row-name')?.textContent?.trim() === 'Round23 根文件夹'
    )
    const root = rows.length === 1 ? rows[0] : null
    const rootRect = root?.getBoundingClientRect()
    const rootStyle = root ? getComputedStyle(root) : null
    return {
      route,
      resourceViewVisible: !!resourceView && !!resourceViewRect && resourceViewRect.width > 0 && resourceViewRect.height > 0 && getComputedStyle(resourceView).display !== 'none' && getComputedStyle(resourceView).visibility !== 'hidden',
      rootRowCount: rows.length,
      rootRowVisible: !!root && !!rootRect && rootRect.width > 0 && rootRect.height > 0 && rootStyle?.display !== 'none' && rootStyle?.visibility !== 'hidden',
    }
  })()`
}

async function restoreRound23ResourceLibraryRoute(cdp, label = 'folder segment') {
  let state = null
  try {
    await navigateHash(cdp, '#/games', '.generic-resource-view')
    state = await waitForCondition(`${label} root folder tree ready`, async () => {
      const candidate = await cdp.evaluate(round23ResourceLibraryRouteReadinessExpression())
      return candidate?.route === '#/games' && candidate?.resourceViewVisible === true && candidate?.rootRowCount === 1 && candidate?.rootRowVisible === true
        ? candidate
        : false
    }, 12000, 150)
    return { ready: true, status: 'READY', route: state, reason: null }
  } catch (error) {
    try { state = await cdp.evaluate(round23ResourceLibraryRouteReadinessExpression()) } catch (_) {}
    return { ready: false, status: 'NOT VERIFIED', route: state, reason: error?.message || String(error) }
  }
}

async function runRound23ResourceRouteSegment(cdp, label, action, options = {}) {
  const route = await restoreRound23ResourceLibraryRoute(cdp, label)
  if (!route.ready) return { status: 'NOT VERIFIED', route, result: null, reason: route.reason || 'resource-library-route-not-ready' }
  if (options.allowed === false) return { status: 'NOT VERIFIED', route, result: null, reason: options.blockedReason || 'segment-prerequisite-unavailable' }
  try {
    return { status: 'EXECUTED', route, result: await action(), reason: null }
  } catch (error) {
    return { status: 'FAIL', route, result: null, error: error?.stack || String(error), reason: error?.message || String(error) }
  }
}

function evaluateRound23ExternalActionEvidence(actionResult, expected = {}) {
  const expectedResourceType = expected.resourceType || 'game'
  const expectedResourceId = expected.resourceId || 'game-r23-01'
  const expectedName = expected.name || 'Round23 游戏资源 1'
  const expectedAvailability = expected.availability || 'drive-offline'
  const actionProbe = actionResult?.actionProbe || {}
  const clickObservation = actionResult?.clickObservation || {}
  const terminalState = actionResult?.terminalState || {}
  const logDelta = actionResult?.logDelta || {}
  const identityEvidence = actionResult?.identityEvidence || {}
  const calls = Array.isArray(logDelta.calls) ? logDelta.calls : null
  const eventTypes = Array.isArray(clickObservation.eventTypes) ? clickObservation.eventTypes : null
  const invalidLines = Number.isInteger(logDelta.invalidLines) ? logDelta.invalidLines : null
  const externalBoundary = calls === null
    ? null
    : calls.length === 0
      ? 'none'
      : calls.every(record => record?.externalBoundary === 'none') ? 'none' : 'unknown'
  const sideEffect = typeof logDelta.sideEffect === 'boolean' ? logDelta.sideEffect : null
  const reasons = []

  const observedGuardResult = actionResult?.guardResult || terminalState.guardResult || null
  const guardResultCodes = {
    'drive-offline': new Set(['DRIVE_NOT_CONNECTED']),
    missing: new Set(['RESOURCE_NOT_FOUND']),
    'binding-required': new Set(['NO_BINDING']),
    unknown: new Set(['BINDING_UNRELIABLE']),
  }
  const allowedGuardCodes = guardResultCodes[expectedAvailability] || new Set()
  const guardResultOk = observedGuardResult?.observed === true &&
    observedGuardResult?.source === 'resource-action-result' &&
    observedGuardResult?.outcome === 'blocked' &&
    observedGuardResult?.cause === expectedAvailability &&
    (allowedGuardCodes.has(observedGuardResult?.code) ||
      (expectedAvailability === 'drive-offline' && observedGuardResult?.code === 'CANCELLED' &&
        terminalState.dialogObserved === true && terminalState.dialogClosed === true &&
        terminalState.cancelObservation?.dispatched === true &&
        terminalState.cancelObservation?.clickCount === 1 &&
        terminalState.completionCount === 1 &&
        observedGuardResult?.token === actionProbe.observationToken))

  const observedIdentity = actionProbe.detailIdentity
  const persistedIdentity = identityEvidence.persisted
  const selectedCard = identityEvidence.selectedCard
  const identityOk = identityEvidence.route === (expected.route || '#/games') &&
    identityEvidence.fixtureMatch === true &&
    selectedCard?.matchCount === 1 &&
    selectedCard?.exactName === expectedName &&
    selectedCard?.resourceType === expectedResourceType &&
    selectedCard?.detailSelected === true &&
    persistedIdentity?.resourceType === expectedResourceType &&
    persistedIdentity?.resourceId === expectedResourceId &&
    persistedIdentity?.name === expectedName &&
    observedIdentity?.resourceType === persistedIdentity?.resourceType &&
    observedIdentity?.resourceId === persistedIdentity?.resourceId &&
    observedIdentity?.name === persistedIdentity?.name
  const targetOk = actionProbe.targetActionKey === (expected.actionKey || 'launch') &&
    actionProbe.targetClass === (expected.targetClass || 'btn-play') &&
    actionProbe.targetSelector === '.detail-actions button.btn-play' &&
    actionProbe.buttonCount === 1 &&
    actionProbe.totalButtonCount >= 4 &&
    actionProbe.visible === true &&
    actionProbe.disabled === false &&
    actionProbe.targetSameBefore === true &&
    actionProbe.targetSameAfter === true
  if (actionProbe.installed !== true || actionProbe.current !== true || !identityOk || !targetOk || actionProbe.availability !== expectedAvailability) {
    reasons.push('action-target-not-current-unavailable-resource')
  }
  if (clickObservation.dispatched !== true || clickObservation.clickCount !== 1 || eventTypes === null || eventTypes.length !== 1 || eventTypes[0] !== 'click' || clickObservation.targetIsButton !== true || clickObservation.targetSameAfterEvent !== true || !['.detail-actions button.btn-play', 'document.querySelector(".detail-actions button.btn-play")'].includes(clickObservation.physicalTarget?.selector)) {
    reasons.push('exactly-one-click-not-observed')
  }
  const causalFeedback = terminalState.guardFeedbackAdded === true && terminalState.guardFeedbackCause === expectedAvailability
  const causalTransition = terminalState.transitionObserved === true && terminalState.transitionCause === expectedAvailability
  const afterIdentity = terminalState.after?.actionIdentity
  const terminalIdentityOk = terminalState.after?.identityObserved === true &&
    afterIdentity?.resourceType === expectedResourceType &&
    afterIdentity?.resourceId === expectedResourceId &&
    afterIdentity?.name === expectedName
  if (terminalState.postActionObserved !== true || !terminalState.before || !terminalState.after || terminalState.before.resourceId !== expectedResourceId || terminalState.after.resourceId !== expectedResourceId || terminalState.after.availability !== expectedAvailability || !terminalIdentityOk || (!causalFeedback && !causalTransition)) {
    reasons.push('guard-terminal-state-not-observed')
  }
  if (!guardResultOk) reasons.push('guard-completion-not-observed')
  if (logDelta.baselineReady !== true || logDelta.adapterEnabled !== true || !Number.isInteger(logDelta.adapterReadyCount) || logDelta.adapterReadyCount !== 1 || logDelta.ownerBound !== true) reasons.push('record-only-adapter-not-ready')
  if (logDelta.filePresentBefore !== true || logDelta.filePresentAfter !== true || logDelta.prefixUnchanged !== true || logDelta.appendOnly !== true || logDelta.schemaValid !== true || logDelta.invalidRecordCount !== 0) reasons.push('new-external-log-corruption')
  if (invalidLines !== 0) reasons.push('new-external-log-corruption')
  if (calls === null) reasons.push('external-log-calls-missing')
  else if (calls.length !== 0) reasons.push('new-external-io-call-observed')
  if (logDelta.deltaRecordCount !== 0) reasons.push('new-external-log-record-observed')
  if (externalBoundary !== 'none') reasons.push('external-boundary-not-none')
  if (sideEffect !== false) reasons.push('external-side-effect-observed')

  return {
    pass: reasons.length === 0,
    status: reasons.length === 0 ? 'PASS' : 'NOT VERIFIED',
    reasons,
    externalIoCalls: calls === null ? null : calls.length,
    externalBoundary,
    sideEffect,
    invalidLogLines: invalidLines,
    actionProbe,
    clickObservation,
    terminalState,
    guardResult: observedGuardResult,
    logDelta,
  }
}

async function runResourceLibraryAppEntry(cdp, entry, options = {}) {
  entry.info('appReadiness', { stage: 'waiting', mountReached: false })
  const appReadiness = await waitForResourceLibraryAppReady(cdp, options)
  entry.info('appReadiness', { stage: 'ready', mountReached: appReadiness.mounted, navigationVisible: appReadiness.navigationVisible, bootVisible: appReadiness.bootVisible })
  const stateExpression = resourceLibraryEntryExpression('state')
  entry.info('entryObservation', { stage: 'before-await', candidateCount: null, inputAttempted: false, inputCompleted: false, routeState: 'unknown', marker: null })
  const appEntry = await cdp.evaluate(stateExpression)
  const knownCandidateCount = Number.isInteger(appEntry?.candidateCount) ? appEntry.candidateCount : null
  const knownRouteState = ['home', 'resource-library', 'search', 'other'].includes(appEntry?.routeState) ? appEntry.routeState : 'unknown'
  const knownMarker = typeof appEntry?.marker === 'boolean' ? appEntry.marker : null
  entry.info('entryObservation', { stage: 'before-input', candidateCount: knownCandidateCount, inputAttempted: false, inputCompleted: false, routeState: knownRouteState, marker: knownMarker })
  if (knownCandidateCount !== 1) throw new Error(`resource library app entry requires exactly one matching nav item; candidateCount=${knownCandidateCount === null ? 'unknown' : knownCandidateCount}`)

  const targetExpression = resourceLibraryEntryExpression('target')
  const rect = await resolvePhysicalTarget(cdp, physicalProbeExpression(targetExpression), physicalScrollExpression(targetExpression), 'resource-library app navigation')
  entry.info('entryObservation', { stage: 'input-attempted', candidateCount: knownCandidateCount, inputAttempted: true, inputCompleted: false, routeState: knownRouteState, marker: knownMarker })
  await dispatchPhysicalClick(cdp, rect)
  entry.info('entryObservation', { stage: 'input-complete', candidateCount: knownCandidateCount, inputAttempted: true, inputCompleted: true, routeState: knownRouteState, marker: knownMarker })
  const afterInput = await cdp.evaluate(stateExpression)
  const afterInputRouteState = ['home', 'resource-library', 'search', 'other'].includes(afterInput?.routeState) ? afterInput.routeState : 'unknown'
  const afterInputMarker = typeof afterInput?.marker === 'boolean' ? afterInput.marker : null
  entry.info('entryObservation', { stage: 'after-input', candidateCount: Number.isInteger(afterInput?.candidateCount) ? afterInput.candidateCount : knownCandidateCount, inputAttempted: true, inputCompleted: true, routeState: afterInputRouteState, marker: afterInputMarker })
  entry.info('entryObservation', { stage: 'route-wait', candidateCount: Number.isInteger(afterInput?.candidateCount) ? afterInput.candidateCount : knownCandidateCount, inputAttempted: true, inputCompleted: true, routeState: afterInputRouteState, marker: afterInputMarker })
  await waitForResourceLibraryRoute(cdp, options)
  const routeState = await cdp.evaluate(stateExpression)
  const routeMarker = await cdp.evaluate('!!document.querySelector(".resource-library-route")')
  const verifiedRouteState = ['home', 'resource-library', 'search', 'other'].includes(routeState?.routeState) ? routeState.routeState : 'unknown'
  const verifiedMarker = typeof routeMarker === 'boolean' ? routeMarker : null
  entry.info('entryObservation', { stage: 'route-verified', candidateCount: Number.isInteger(routeState?.candidateCount) ? routeState.candidateCount : knownCandidateCount, inputAttempted: true, inputCompleted: true, routeState: verifiedRouteState, marker: verifiedMarker })
  entry.check('app-entry-to-resource-library', 'physical app navigation reaches resource-library', rect !== null && appEntry?.routeState === 'home' && appEntry?.marker === false && verifiedRouteState === 'resource-library' && verifiedMarker === true, { appEntry, navTarget: rect, afterInput, route: routeState })
  entry.check('resource-library-route', 'resource-library route marker is rendered', verifiedRouteState === 'resource-library' && verifiedMarker === true, { routeState: verifiedRouteState, marker: verifiedMarker })
  return { appEntry, navTarget: rect, afterInput, route: routeState }
}

async function runResourceLibraryBreadcrumbNavigation(cdp) {
  await physicalClickTreeRow(cdp, 'Round23 根文件夹', '', 'root folder tree row')
  await waitForCondition('root breadcrumb', () => cdp.evaluate('document.querySelectorAll(".resource-library-folder-tree__breadcrumb .resource-library-folder-tree__crumb").length >= 1'), 12000, 150)
  const breadcrumbBeforeChild = await cdp.evaluate(resourceLibraryBreadcrumbExpression())
  if (!breadcrumbBeforeChild || breadcrumbBeforeChild.containerCount !== 1 || breadcrumbBeforeChild.rootCount !== 1 || typeof breadcrumbBeforeChild.rootLabel !== 'string' || breadcrumbBeforeChild.rootLabel.trim().length === 0) throw new Error('breadcrumb page-root baseline missing')
  await physicalClickTreeRow(cdp, 'Round23 子文件夹', '', 'child folder tree row')
  await waitForCondition('child breadcrumb', () => cdp.evaluate('document.querySelector(".resource-library-folder-tree__breadcrumb")?.textContent.includes("Round23 子文件夹")'), 12000, 150)
  const childBreadcrumbText = await cdp.evaluate('document.querySelector(".resource-library-folder-tree__breadcrumb")?.textContent || ""')
  const breadcrumbBack = await physicalClick(cdp, '.resource-library-folder-tree__crumb--root', 'breadcrumb back to root')
  await waitForCondition('breadcrumb back to root', () => cdp.evaluate(resourceLibraryBreadcrumbExpression(breadcrumbBeforeChild.rootLabel, 'root')), 12000, 150)
  const afterBack = await cdp.evaluate(resourceLibraryBreadcrumbExpression(breadcrumbBeforeChild.rootLabel))
  return { childBreadcrumbText, breadcrumbBack, breadcrumbBeforeChild, afterBack }
}

function round23FolderRouteTarget(target, origin) {
  return target?.type === 'page' && target?.webSocketDebuggerUrl && typeof target.url === 'string' && target.url.startsWith(origin) && /#\/folder\/r23root\?pageId=games(?:$|&)/.test(target.url)
}

function round23FolderTabRouteTarget(target, origin) {
  if (target?.type !== 'page' || !target?.webSocketDebuggerUrl || typeof target.url !== 'string') return false
  try {
    const url = new URL(target.url)
    const identity = round23FolderTabRouteIdentity(url.hash)
    return url.origin === origin && identity?.folderId === 'r23root' && identity?.pageId === 'games'
  } catch (_) {
    return false
  }
}

function round23FolderRouteTab(tab) {
  return tab?.kind === 'folder-route' && tab?.route?.folderId === 'r23root' && tab?.route?.pageId === 'games'
}

async function runRound23FolderTreeContextTabLifecycle(cdp, browserCdp, debugPort, mainPageUrl, connectionOwner, outputDir, recorder, folderPhase, options = {}) {
  const listTargets = options.listCdpTargets || listCdpTargets
  const origin = new URL(mainPageUrl).origin
  const initialTargets = await listTargets(debugPort)
  const mainTarget = initialTargets.find(target => target.type === 'page' && target.url === mainPageUrl) || null
  const mainWindow = await readRound23NativeWindowWitness(cdp, mainTarget, 'main', { debugPort, listCdpTargets: listTargets })
  const mainWindowIdentity = mainWindow.complete ? mainWindow.identity : null
  const mainWindowId = mainWindowIdentity?.windowId || null
  const mainInstanceToken = mainWindowIdentity?.instanceToken || null
  const mainWebContentsId = mainWindowIdentity?.webContentsId || null
  const snapshot = async () => {
    const targets = await listTargets(debugPort)
    const projection = await readRound23TabProjection(cdp)
    const currentMainTargets = targets.filter(target => target?.id === mainTarget?.id && target?.type === 'page')
    const windows = await readRound23WindowIdentitiesFromTarget(cdp, currentMainTargets.length === 1 ? currentMainTargets[0] : null, 'main', { debugPort, listCdpTargets: listTargets })
    const projectedTabs = Array.isArray(projection.tabs) ? projection.tabs : []
    return {
      targets,
      projection,
      windows,
      state: { tabs: projectedTabs, activeTabId: projection.activeTabId, opId: projection.opId, activeSurfaceStatus: projection.activeSurfaceStatus, windowIds: windows.complete ? windows.ids : [], windowIdentities: windows.complete ? windows.identities : [], nativeWindowWitnessComplete: windows.complete, nativeWindowWitnessEvidence: windows.witness || null, mainNativeWindowIdentity: windows.witness?.identity || null },
      folderTabs: projectedTabs.filter(round23FolderRouteTab),
      folderTargets: targets.filter(target => round23FolderTabRouteTarget(target, origin)),
    }
  }
  const openPath = async (label, baselineSnapshot, captureFolderArtifact = false) => {
    const baselineFolderTabIds = new Set((baselineSnapshot?.folderTabs || []).map(tab => tab.id))
    const activeNewTabTarget = state => {
      const activeTab = (state?.folderTabs || []).find(tab => tab?.id === state?.projection?.activeTabId && !baselineFolderTabIds.has(tab.id))
      if (!activeTab || !Number.isSafeInteger(state?.projection?.opId)) return { tab: null, targets: [] }
      const targets = (state.folderTargets || []).filter(target => {
        let identity = null
        try { identity = round23FolderTabRouteIdentity(new URL(target.url).hash) } catch (_) {}
        return target?.id === mainTarget?.id && identity?.tabId === activeTab.id && identity?.opId === state.projection.opId && identity?.phase === 'activation'
      })
      return { tab: activeTab, targets }
    }
    const actionResult = await runRound23FolderTreeContextTabAction(cdp)
    const actionEvidence = actionResult.evidence
    let observed = null
    let waitError = null
    try {
      if (actionResult.contract.pass) {
        try {
          await waitForCondition(`${label} active folder-tab route identity`, async () => {
            observed = await snapshot()
            const active = activeNewTabTarget(observed)
            return active.tab !== null && active.targets.length === 1
          }, 30000, 150)
        } catch (error) { waitError = error?.message || String(error) }
      }
      observed = await snapshot()
    } catch (error) {
      return await failedOpenResult(error, baselineSnapshot, actionEvidence)
    }
    const newTabs = observed.folderTabs.filter(tab => !baselineFolderTabIds.has(tab.id))
    const active = activeNewTabTarget(observed)
    const activeTab = active.tab
    const candidate = active.targets.length === 1 ? active.targets[0] : null
    let targetEvidence = null
    let targetClient = null
    if (candidate) {
      if (candidate.id === mainTarget?.id) targetClient = cdp
      if (!targetClient) return await failedOpenResult(new Error(`${label} folder tab route did not stay in the main renderer`), baselineSnapshot, actionEvidence)
      await targetClient.send('Runtime.enable')
      await targetClient.send('Page.enable')
      const window = await readRound23NativeWindowWitness(targetClient, candidate, 'main', { debugPort, listCdpTargets: listTargets })
      const nativeWindowWitnessValid = window.complete === true && window.windowId === mainWindowId && window.instanceToken === mainInstanceToken &&
        window.webContentsId === mainWebContentsId && JSON.stringify(window.windows) === JSON.stringify(observed.state.windowIdentities)
      const expected = {
        folderId: 'r23root',
        pageId: 'games',
        tabId: activeTab?.id,
        opId: observed.projection.opId,
        phase: 'activation',
        activeTabId: observed.projection.activeTabId,
        activeSurfaceStatus: observed.projection.activeSurfaceStatus,
        mainTargetId: mainTarget?.id,
        targetId: candidate.id,
        mainWindowId,
        windowId: window.complete ? window.windowId : null,
        nativeWindowWitnessRequired: true,
        mainInstanceToken,
        mainWebContentsId,
      }
      const pageEvidence = async () => {
        const page = await targetClient.evaluate(round23FolderTabPageReadinessExpression())
        return {
          ...page,
          targetId: candidate.id,
          windowId: window.complete ? window.windowId : null,
          windowInstanceToken: window.instanceToken || null,
          webContentsId: window.webContentsId || null,
          nativeWindowWitnessValid,
          nativeWindowIdentity: window.identity,
          projectionOpId: observed.projection.opId,
          activeTabId: observed.projection.activeTabId,
          activeSurfaceStatus: observed.projection.activeSurfaceStatus,
        }
      }
      let lastPage = null
      let lastReadiness = null
      try {
        await waitForCondition(`${label} folder page content ready`, async () => {
          lastPage = await pageEvidence()
          lastReadiness = evaluateRound23FolderTabPageReadiness(lastPage, expected)
          return lastReadiness.pass
        }, 30000, 150)
      } catch (error) { waitError = waitError || error?.message || String(error) }
      if (!lastPage) {
        lastPage = await pageEvidence()
        lastReadiness = evaluateRound23FolderTabPageReadiness(lastPage, expected)
      }
      targetEvidence = { ...lastPage, readiness: lastReadiness, windowEvidence: window, readinessWaitError: waitError }
      if (captureFolderArtifact && actionResult.contract.pass && targetEvidence.readiness?.pass === true && targetEvidence.nativeWindowWitnessValid === true && targetEvidence.windowId === mainWindowId && newTabs.length === 1) {
        const association = { phase: 'folder-window-and-inline', check: 'folder-default-tab-lifecycle', viewport: `${await targetClient.evaluate('innerWidth')}x${await targetClient.evaluate('innerHeight')}`, route: '#/tab/folder/r23root?pageId=games', behavior: 'explicit folder-tree context-menu tab lifecycle in main BrowserWindow' }
        await captureScreenshot(targetClient, outputDir, 'resource-library-folder-tab.png', recorder, association)
      }
    }
    const error = !actionResult.contract.pass
      ? actionEvidence.error || actionResult.contract.reasons.join(', ')
      : !targetEvidence?.readiness?.pass
        ? waitError || targetEvidence?.readiness?.reasons?.join(', ') || 'folder-tab target or readiness evidence missing'
        : null
    return { click: actionResult.contract.pass ? actionEvidence.menuItemClick : null, actionEvidence, actionContract: actionResult.contract, observed, projection: observed.projection, state: observed.state, targets: observed.targets, folderTabs: newTabs, allFolderTabs: observed.folderTabs, folderTargets: active.targets, targetEvidence, targetClient, error }
  }
  const closeTab = async (folderTab, projection, label) => {
    if (!folderTab || !Array.isArray(projection.tabs)) return { invocationCount: 0, closedTabId: null, error: 'folder tab missing' }
    const index = projection.tabs.findIndex(tab => tab.id === folderTab.id)
    if (index < 0 || !folderTab.title) return { invocationCount: 0, closedTabId: null, error: 'folder tab projection lacks a closeable identity' }
    const probe = await cdp.evaluate(`(() => { const list = document.querySelector('.grm-desktop-tabs__list'); const node = list?.children[${index}] || null; const title = node?.querySelector('.grm-desktop-tabs__title')?.textContent?.trim() || ''; const close = node?.querySelector('.grm-desktop-tabs__close') || null; return { count: node && title === ${JSON.stringify(folderTab.title)} && close ? 1 : 0, selector: '.grm-desktop-tabs__list > .grm-desktop-tabs__tab:nth-child(${index + 1}) .grm-desktop-tabs__close', title, expectedTitle: ${JSON.stringify(folderTab.title)} } })()`)
    if (probe?.count !== 1) return { invocationCount: 0, closedTabId: null, error: 'exact projected tab close control missing', probe }
    const click = await physicalClick(cdp, probe.selector, label)
    let closedSnapshot = null
    try {
      await waitForCondition(`${label} tab removal`, async () => {
        closedSnapshot = await snapshot()
        return !closedSnapshot.folderTabs.some(tab => tab.id === folderTab.id)
      }, 15000, 100)
    } catch (_) {}
    closedSnapshot = closedSnapshot || await snapshot()
    return { invocationCount: 1, closedTabId: folderTab.id, click, snapshot: closedSnapshot }
  }
  const activateProjectedTab = async (tab, projection, label) => {
    if (!tab || !Array.isArray(projection?.tabs)) return { invocationCount: 0, tabId: null, error: 'projected tab missing' }
    const index = projection.tabs.findIndex(item => item?.id === tab.id)
    if (index < 0 || !tab.title) return { invocationCount: 0, tabId: tab.id, error: 'projected tab lacks a stable index or title' }
    const probe = await cdp.evaluate(`(() => { const list = document.querySelector('.grm-desktop-tabs__list'); const node = list?.children[${index}] || null; const title = node?.querySelector('.grm-desktop-tabs__title')?.textContent?.trim() || ''; const isTab = node?.getAttribute('role') === 'tab'; return { count: node && isTab && title === ${JSON.stringify(tab.title)} ? 1 : 0, selector: '.grm-desktop-tabs__list > .grm-desktop-tabs__tab:nth-child(${index + 1})', title, expectedTitle: ${JSON.stringify(tab.title)} } })()`)
    if (probe?.count !== 1) return { invocationCount: 0, tabId: tab.id, error: 'exact projected tab activation target missing', probe }
    const click = await physicalClick(cdp, probe.selector, label)
    await waitForCondition(`${label} projection confirmation`, async () => {
      const current = await readRound23TabProjection(cdp)
      return current.success && current.activeTabId === tab.id && current.activeSurfaceStatus === 'confirmed'
    }, 15000, 100)
    return { invocationCount: 1, tabId: tab.id, click, projection: await readRound23TabProjection(cdp) }
  }
  const cleanupCreatedFolderTabs = async (baselineSnapshot, label) => {
    const baselineFolderTabIds = new Set((baselineSnapshot?.folderTabs || []).map(tab => tab.id))
    const cleanup = []
    let current = await snapshot()
    const createdIds = current.folderTabs.filter(tab => !baselineFolderTabIds.has(tab.id)).map(tab => tab.id)
    for (const tabId of createdIds) {
      const tab = current.projection?.tabs?.find(item => item?.id === tabId)
      if (!tab) {
        cleanup.push({ tabId, invocationCount: 0, closed: true, reason: 'owned tab already absent' })
        continue
      }
      try {
        const result = await closeTab(tab, current.projection, `${label} ${tabId}`)
        current = result.snapshot || await snapshot()
        cleanup.push({ tabId, invocationCount: result.invocationCount, closed: !current.projection?.tabs?.some(item => item?.id === tabId), error: result.error || null })
      } catch (error) {
        cleanup.push({ tabId, invocationCount: 0, closed: false, error: error?.stack || String(error) })
      }
    }
    return { attempts: cleanup, snapshot: current, closed: createdIds.every(tabId => !current.projection?.tabs?.some(item => item?.id === tabId)) }
  }
  const closeNewWindows = async (targets, beforeIds, label) => {
    const closed = []
    for (const target of targets) {
      if (target.id === mainTarget?.id || beforeIds.has(target.id)) continue
      let client = null
      const connectionName = `${label}-${target.id}`
      let window = { complete: false, windowId: null, instanceToken: null }
      try {
        client = await connectionOwner.connect(connectionName, target.webSocketDebuggerUrl)
        await client.send('Runtime.enable')
        window = await readRound23NativeWindowWitness(client, target, 'folder', { debugPort, listCdpTargets: listTargets })
        if (!window.complete) {
          closed.push({ targetId: target.id, windowId: null, closed: false, reason: window.reason || 'native-window-witness-unavailable' })
          continue
        }
        if (window.windowId === mainWindowId) {
          closed.push({ targetId: target.id, windowId: window.windowId, instanceToken: window.instanceToken, closed: false, reason: 'refused-to-close-target-bound-to-main-window' })
          continue
        }
        await client.evaluate('window.close()')
        await waitForCondition(`${label} owned target close`, async () => !(await listTargets(debugPort)).some(item => item.id === target.id), 20000, 150)
        closed.push({ targetId: target.id, windowId: window.windowId, instanceToken: window.instanceToken, closed: true })
      } catch (error) {
        closed.push({ targetId: target.id, windowId: window.windowId, instanceToken: window.instanceToken, closed: false, reason: 'owned-target-close-failed' })
      } finally {
        try { await connectionOwner.close(connectionName) } catch (_) {}
      }
    }
    return closed
  }
  const readNewPageTargets = async beforeIds => {
    const targets = await listTargets(debugPort)
    const origin = new URL(mainPageUrl).origin
    return targets.filter(target => target?.type === 'page' && typeof target.url === 'string' && target.url.startsWith(origin) && !beforeIds.has(target.id))
  }
  const failedOpenResult = async (error, baselineSnapshot, actionEvidence = null) => {
    const baselineFolderTabIds = new Set((baselineSnapshot?.folderTabs || []).map(tab => tab.id))
    let observed = null
    try { observed = await snapshot() } catch (_) {}
    let projection = observed?.projection || { success: false, tabs: [], activeTabId: null, opId: null, activeSurfaceStatus: null, reason: 'tab projection unavailable after open failure' }
    if (!observed) {
      try { projection = await readRound23TabProjection(cdp) } catch (_) {}
      let targets = []
      try { targets = await listTargets(debugPort) } catch (_) {}
      const folderTargets = targets.filter(target => round23FolderTabRouteTarget(target, origin))
      let windows = { complete: false, ids: [], observed: [], failures: [{ reason: 'window snapshot unavailable after open failure' }] }
      const currentMainTargets = targets.filter(target => target?.id === mainTarget?.id && target?.type === 'page')
      try { windows = await readRound23WindowIdentitiesFromTarget(cdp, currentMainTargets.length === 1 ? currentMainTargets[0] : null, 'main', { debugPort, listCdpTargets: listTargets }) } catch (_) {}
      const projectedTabs = Array.isArray(projection.tabs) ? projection.tabs : []
      observed = {
        targets,
        projection,
        windows,
        state: { tabs: projectedTabs, activeTabId: projection.activeTabId || null, opId: projection.opId ?? null, activeSurfaceStatus: projection.activeSurfaceStatus ?? null, windowIds: windows.complete ? windows.ids : [], windowIdentities: windows.complete ? windows.identities : [], nativeWindowWitnessComplete: windows.complete, nativeWindowWitnessEvidence: windows.witness || null, mainNativeWindowIdentity: windows.witness?.identity || null },
        folderTabs: projectedTabs.filter(round23FolderRouteTab),
        folderTargets,
      }
    }
    const allFolderTabs = observed.folderTabs || []
    const newFolderTabs = allFolderTabs.filter(tab => !baselineFolderTabIds.has(tab.id))
    return {
      click: null,
      observed,
      projection,
      state: observed?.state || { tabs: projection.tabs || [], activeTabId: projection.activeTabId || null, opId: projection.opId ?? null, activeSurfaceStatus: projection.activeSurfaceStatus ?? null, windowIds: [] },
      folderTabs: newFolderTabs,
      allFolderTabs,
      folderTargets: observed?.folderTargets || [],
      targetEvidence: null,
      actionEvidence,
      error: error?.stack || String(error),
    }
  }

  const stateFromSnapshot = value => ({
    tabs: value?.projection?.tabs || [],
    activeTabId: value?.projection?.activeTabId || null,
    projectionOpId: value?.projection?.opId ?? null,
    activeSurfaceStatus: value?.projection?.activeSurfaceStatus ?? null,
    windowIds: value?.state?.windowIds || [],
    windowIdentities: value?.state?.windowIdentities || [],
    nativeWindowWitnessComplete: value?.state?.nativeWindowWitnessComplete === true,
    nativeWindowWitnessEvidence: value?.state?.nativeWindowWitnessEvidence || null,
    mainNativeWindowIdentity: value?.state?.mainNativeWindowIdentity || null,
  })
  const stateFromOpenResult = value => ({
    tabs: value?.projection?.tabs || [],
    activeTabId: value?.projection?.activeTabId || null,
    projectionOpId: value?.projection?.opId ?? null,
    activeSurfaceStatus: value?.projection?.activeSurfaceStatus ?? null,
    windowIds: value?.state?.windowIds || [],
    windowIdentities: value?.state?.windowIdentities || [],
    nativeWindowWitnessComplete: value?.state?.nativeWindowWitnessComplete === true,
    nativeWindowWitnessEvidence: value?.state?.nativeWindowWitnessEvidence || null,
    mainNativeWindowIdentity: value?.state?.mainNativeWindowIdentity || null,
    target: value?.targetEvidence || null,
    invocationCount: value?.actionEvidence?.invocationCount || 0,
    actionEvidence: value?.actionEvidence || null,
  })
  const beforeSnapshot = await snapshot()
  const beforeTargetIds = new Set(beforeSnapshot.targets.map(target => target.id))
  await navigateHash(cdp, '#/games', '.generic-resource-view')
  let openedResult
  try { openedResult = await openPath('first explicit folder-tree context tab open', beforeSnapshot) }
  catch (error) { openedResult = await failedOpenResult(error, beforeSnapshot, error?.actionEvidence || null) }
  const openedTab = openedResult.folderTabs.length === 1 ? openedResult.folderTabs[0] : null

  let tabReturnEvidence = null
  let secondBaseSnapshot = null
  let secondOpenedResult
  if (openedTab && openedResult.targetEvidence?.readiness?.pass === true) {
    try {
      const homeTab = openedResult.projection?.tabs?.find(tab => tab?.id === 'home-tab' || tab?.isHome === true)
      tabReturnEvidence = await activateProjectedTab(homeTab, openedResult.projection, 'return to home tab while first folder tab remains open')
      await navigateHash(cdp, '#/games', '.generic-resource-view')
      secondBaseSnapshot = await snapshot()
      if (!secondBaseSnapshot.folderTabs.some(tab => tab.id === openedTab.id)) throw new Error('first folder tab disappeared before the second explicit open')
      secondOpenedResult = await openPath('second explicit folder-tree context tab open', secondBaseSnapshot, true)
    } catch (error) {
      secondOpenedResult = await failedOpenResult(error, secondBaseSnapshot || openedResult.observed || beforeSnapshot, error?.actionEvidence || null)
    }
  } else {
    secondOpenedResult = await failedOpenResult(new Error('second explicit folder-tab open skipped because the first tab did not reach verified readiness'), openedResult.observed || beforeSnapshot)
  }
  const secondTab = secondOpenedResult.folderTabs.length === 1 ? secondOpenedResult.folderTabs[0] : null

  let closeFirstResult = { invocationCount: 0, closedTabId: null, error: 'first folder tab close was not reached' }
  let closeSecondResult = { invocationCount: 0, closedTabId: null, error: 'second folder tab close was not reached' }
  let afterFirstCloseSnapshot = null
  let afterCloseSnapshot = null
  let closeError = null
  if (openedTab && secondTab && secondOpenedResult.targetEvidence?.readiness?.pass === true) {
    try {
      closeFirstResult = await closeTab(openedTab, secondOpenedResult.projection, 'close first explicit folder-tree context tab')
      afterFirstCloseSnapshot = closeFirstResult.snapshot || await snapshot()
      const firstWasRemoved = !afterFirstCloseSnapshot.folderTabs.some(tab => tab.id === openedTab.id)
      const secondWasPreserved = afterFirstCloseSnapshot.folderTabs.some(tab => tab.id === secondTab.id)
      if (!firstWasRemoved || !secondWasPreserved) throw new Error('closing the first folder tab did not preserve the second projected tab')
      closeSecondResult = await closeTab(secondTab, afterFirstCloseSnapshot.projection, 'close second explicit folder-tree context tab')
      afterCloseSnapshot = closeSecondResult.snapshot || await snapshot()
      if (afterCloseSnapshot.folderTabs.some(tab => tab.id === openedTab.id || tab.id === secondTab.id)) throw new Error('folder tabs remained after the two explicit closes')
    } catch (error) {
      closeError = error?.stack || String(error)
      afterCloseSnapshot = afterCloseSnapshot || afterFirstCloseSnapshot || await snapshot()
    }
  } else {
    closeError = 'two ready, distinct simultaneous folder tabs were not available for the close sequence'
    afterCloseSnapshot = await snapshot()
  }

  const canReopen = !!openedTab && !!secondTab && closeFirstResult.invocationCount === 1 && closeSecondResult.invocationCount === 1 && afterCloseSnapshot?.folderTabs?.every(tab => beforeSnapshot.folderTabs.some(base => base.id === tab.id))
  let reopenedResult
  let reopenBaseSnapshot = afterCloseSnapshot || await snapshot()
  if (canReopen && !reopenBaseSnapshot.folderTabs.some(tab => tab.id === openedTab.id || tab.id === secondTab.id)) {
    try {
      await navigateHash(cdp, '#/games', '.generic-resource-view')
      reopenBaseSnapshot = await snapshot()
      reopenedResult = await openPath('explicit folder-tree context tab reopen after both closes', reopenBaseSnapshot)
    } catch (error) {
      reopenedResult = await failedOpenResult(error, reopenBaseSnapshot, error?.actionEvidence || null)
    }
  } else {
    reopenedResult = await failedOpenResult(new Error('folder-tab reopen skipped because the exact close sequence did not restore its baseline'), reopenBaseSnapshot)
  }
  const reopenedTab = reopenedResult.folderTabs.length === 1 ? reopenedResult.folderTabs[0] : null
  let reopenCleanup = { invocationCount: 0, closedTabId: null, error: 'reopened folder route was not a tab' }
  if (reopenedTab) {
    try { reopenCleanup = await closeTab(reopenedTab, reopenedResult.projection, 'close reopened folder-tree context tab') }
    catch (error) { reopenCleanup = { invocationCount: 0, closedTabId: reopenedTab.id, error: error?.stack || String(error) } }
  }
  let createdTabCleanup
  try { createdTabCleanup = await cleanupCreatedFolderTabs(beforeSnapshot, 'folder-tree-context-tab owned cleanup') }
  catch (error) { createdTabCleanup = { attempts: [], snapshot: null, closed: false, error: error?.stack || String(error) } }
  let unexpectedWindowCleanup = []
  try { unexpectedWindowCleanup = await closeNewWindows(await readNewPageTargets(beforeTargetIds), beforeTargetIds, 'folder-tree-context-tab owned-window cleanup') }
  catch (error) { unexpectedWindowCleanup = [{ closed: false, reason: error?.stack || String(error) }] }

  const before = stateFromSnapshot(beforeSnapshot)
  const open = stateFromOpenResult(openedResult)
  const secondOpen = stateFromOpenResult(secondOpenedResult)
  const afterFirstClose = afterFirstCloseSnapshot ? stateFromSnapshot(afterFirstCloseSnapshot) : null
  const close = {
    ...stateFromSnapshot(afterCloseSnapshot),
    invocationCount: closeFirstResult.invocationCount + closeSecondResult.invocationCount,
    closedTabIds: [closeFirstResult.closedTabId, closeSecondResult.closedTabId].filter(Boolean),
    afterFirstClose,
  }
  const reopen = stateFromOpenResult(reopenedResult)
  const lifecycleEvidence = { nativeWindowWitnessRequired: true, mainNativeWindowIdentity, mainWindowId, mainTargetId: mainTarget?.id || null, before, open, secondOpen, close, reopen, tabReturnEvidence }
  const lifecycle = evaluateRound23FolderTabRouteLifecycleContract(lifecycleEvidence)
  const routeStates = [before, open, secondOpen, close, reopen]
  const windowIdentityEvidenceComplete = !!mainWindowId && routeStates.every(state => Array.isArray(state.windowIds) && state.windowIds.length > 0 && state.windowIds.includes(mainWindowId))
  const stableMainWindowIdentity = !!mainWindowIdentity && routeStates.every(state => state.nativeWindowWitnessComplete === true && state.mainNativeWindowIdentity?.windowId === mainWindowId && state.mainNativeWindowIdentity?.instanceToken === mainInstanceToken && state.mainNativeWindowIdentity?.webContentsId === mainWebContentsId && Array.isArray(state.windowIdentities) && state.windowIdentities.length === 1 && state.windowIdentities[0]?.windowId === mainWindowId && state.windowIdentities[0]?.instanceToken === mainInstanceToken)
  const nativeWindowWitnessStatus = evaluateRound23NativeWindowWitnessCheckStatus([
    mainWindow,
    ...routeStates.map(state => state.nativeWindowWitnessEvidence),
    ...[open, secondOpen, reopen].map(state => state.target?.windowEvidence),
  ])
  const noWindow = windowIdentityEvidenceComplete && stableMainWindowIdentity && routeStates.every(state => state.windowIds.length === 1 && state.windowIds[0] === mainWindowId) && createdTabCleanup.closed && unexpectedWindowCleanup.every(item => item.closed)
  const action = { ...(openedResult.actionEvidence || {}), source: ROUND23_FOLDER_TREE_CONTEXT_TAB_SOURCE, path: ROUND23_FOLDER_TREE_CONTEXT_TAB_SOURCE, folderId: 'r23root', invocationCount: open.invocationCount, targetReady: open.target?.readiness?.pass === true && open.target?.windowId === mainWindowId && openedResult.folderTabs.length === 1, tabId: openedTab?.id || null, secondTabId: secondTab?.id || null, secondInvocationCount: secondOpen.invocationCount, simultaneousDistinctTabs: !!openedTab && !!secondTab && openedTab.id !== secondTab.id && secondOpen.tabs.filter(round23FolderRouteTab).length === 2, windowDelta: open.windowIds.length === 1 && before.windowIds.length === 1 ? open.windowIds[0] === before.windowIds[0] ? 0 : 1 : null, tabDelta: open.tabs.length === before.tabs.length + 1 ? 1 : open.tabs.length === before.tabs.length ? 0 : null }
  const artifactExecution = { path: ROUND23_FOLDER_TREE_CONTEXT_TAB_SOURCE, ready: secondOpen.target?.readiness?.pass === true, artifactName: secondOpen.target?.readiness?.pass === true ? 'resource-library-folder-tab.png' : null }
  const firstError = openedResult.error || secondOpenedResult.error || closeError || reopenedResult.error || (createdTabCleanup.closed ? null : 'owned folder-tab cleanup left a created tab')
  const lifecycleCheckEvidence = { lifecycleEvidence, lifecycle, firstOpenError: openedResult.error || null, secondOpenError: secondOpenedResult.error || null, closeError, reopenError: reopenedResult.error || null, cleanup: { createdTabCleanup, unexpectedWindowCleanup }, ...(nativeWindowWitnessStatus ? { status: nativeWindowWitnessStatus, reason: nativeWindowWitnessStatus === 'FAIL' ? 'received native BrowserWindow witness contradicts the expected identity' : 'native BrowserWindow identity witness unavailable' } : {}) }
  folderPhase.check('folder-default-tab-lifecycle', 'two physical ResourceLibraryFolderTree context opens create distinct same-renderer folder tabs concurrently; both close and the route reopens with a third ready identity', lifecycle.pass, lifecycleCheckEvidence)
  folderPhase.check('folder-default-tab-no-browserwindow', 'the explicit tree context-menu tab action preserves the single main BrowserWindow and renderer identities', noWindow, { mainWindowId, mainTargetId: mainTarget?.id || null, beforeWindowIds: before.windowIds, openWindowIds: open.windowIds, secondOpenWindowIds: secondOpen.windowIds, reopenWindowIds: reopen.windowIds, cleanup: { createdTabCleanup, unexpectedWindowCleanup }, ...(nativeWindowWitnessStatus ? { status: nativeWindowWitnessStatus, reason: nativeWindowWitnessStatus === 'FAIL' ? 'received native BrowserWindow witness contradicts the expected identity' : 'native BrowserWindow identity witness unavailable' } : {}) })
  return { lifecycleEvidence, lifecycle, action, artifactExecution, openedResult, secondOpenedResult, reopenedResult, error: firstError, cleanup: { createdTabCleanup, unexpectedWindowCleanup, reopenCleanup, afterCloseSnapshot } }
}

async function runRound23ExplicitFolderWindowLifecycle(cdp, browserCdp, debugPort, mainPageUrl, mainWindowId, connectionOwner, outputDir, recorder, options = {}) {
  const listTargets = options.listCdpTargets || listCdpTargets
  const origin = new URL(mainPageUrl).origin
  const initialTargets = await listTargets(debugPort)
  const mainTarget = initialTargets.find(item => item?.type === 'page' && item.url === mainPageUrl) || null
  const mainTargetId = mainTarget?.id || null
  const snapshot = async () => {
    const targets = await listTargets(debugPort)
    const projection = await readRound23TabProjection(cdp)
    const currentMainTargets = targets.filter(target => target?.id === mainTargetId && target?.type === 'page')
    const windows = await readRound23WindowIdentitiesFromTarget(cdp, currentMainTargets.length === 1 ? currentMainTargets[0] : null, 'main', { debugPort, listCdpTargets: listTargets })
    return { targets, projection, windows, state: { tabs: projection.tabs, activeTabId: projection.activeTabId, windowIds: windows.complete ? windows.ids : [], windowIdentities: windows.complete ? windows.identities : [], nativeWindowWitnessComplete: windows.complete, nativeWindowWitnessEvidence: windows.witness || null, mainNativeWindowIdentity: windows.witness?.identity || null }, folderTargets: targets.filter(target => round23FolderRouteTarget(target, origin)) }
  }
  const safeSnapshot = async () => {
    try { return await snapshot() } catch (error) {
      let targets = []
      let projection = { success: false, tabs: [], activeTabId: null, reason: 'tab projection unavailable' }
      let windows = { complete: false, ids: [], observed: [], failures: [{ reason: error?.message || String(error) }] }
      try { targets = await listTargets(debugPort) } catch (_) {}
      try { projection = await readRound23TabProjection(cdp) } catch (_) {}
      const currentMainTargets = targets.filter(target => target?.id === mainTargetId && target?.type === 'page')
      try { windows = await readRound23WindowIdentitiesFromTarget(cdp, currentMainTargets.length === 1 ? currentMainTargets[0] : null, 'main', { debugPort, listCdpTargets: listTargets }) } catch (_) {}
      return { targets, projection, windows, state: { tabs: projection.tabs || [], activeTabId: projection.activeTabId || null, windowIds: windows.complete ? windows.ids : [], windowIdentities: windows.complete ? windows.identities : [], nativeWindowWitnessComplete: windows.complete, nativeWindowWitnessEvidence: windows.witness || null, mainNativeWindowIdentity: windows.witness?.identity || null }, folderTargets: targets.filter(target => round23FolderRouteTarget(target, origin)), error: error?.stack || String(error) }
    }
  }
  const cleanupNewFolderTargets = async (priorTargetIds, label) => {
    let targets = []
    try { targets = await listTargets(debugPort) } catch (_) {}
    const candidates = targets.filter(target => target?.type === 'page' && typeof target.url === 'string' && target.url.startsWith(origin) && target.id !== mainTargetId && !priorTargetIds.has(target.id))
    const results = []
    for (const target of candidates) {
      let commandResult = null
      try {
        commandResult = await browserCdp.send('Target.closeTarget', { targetId: target.id })
        await waitForCondition(`${label} exact folder target cleanup`, async () => !(await listTargets(debugPort)).some(item => item.id === target.id), 20000, 150)
        results.push({ targetId: target.id, url: target.url, closed: true, commandResult })
      } catch (error) {
        const targetGone = !(await listTargets(debugPort)).some(item => item.id === target.id)
        results.push({ targetId: target.id, url: target.url, closed: targetGone, commandResult, reason: error?.message || String(error) })
      }
    }
    return results
  }
  const beforeSnapshot = await snapshot()
  const openOnce = async (label, priorTargetIds, connectionName) => {
    let click = null
    let error = null
    try { click = await physicalClickTreeRow(cdp, 'Round23 根文件夹', '.resource-library-folder-tree__window-btn', label) }
    catch (caught) { error = caught?.stack || String(caught) }
    let observed = null
    try {
      if (!click) throw new Error('explicit-folder physical click was not observed')
      await waitForCondition(`${label} independent BrowserWindow target`, async () => {
        observed = await safeSnapshot()
        return observed.folderTargets.some(target => !priorTargetIds.has(target.id))
      }, 20000, 150)
    } catch (_) {}
    observed = await safeSnapshot()
    const candidates = observed.folderTargets.filter(target => !priorTargetIds.has(target.id))
    const target = candidates.length === 1 ? candidates[0] : null
    let client = null
    let page = null
    let window = { complete: false, windowId: null, instanceToken: null, webContentsId: null, reason: 'folder target missing or ambiguous' }
    if (target) {
      try {
        client = await connectionOwner.connect(connectionName, target.webSocketDebuggerUrl)
        await client.send('Runtime.enable')
        await client.send('Page.enable')
        try {
          await waitForCondition(`${label} folder content ready`, async () => {
            page = await client.evaluate(round23FolderPageReadinessExpression())
            return evaluateRound23FolderPageReadiness(page).pass
          }, 30000, 150)
        } catch (_) {}
        if (!page) page = await client.evaluate(round23FolderPageReadinessExpression())
        const witness = await readRound23NativeWindowWitness(client, target, 'folder', { debugPort, listCdpTargets: listTargets })
        const windowSetMatchesMain = witness.complete === true && JSON.stringify(witness.windows) === JSON.stringify(observed.state.windowIdentities)
        window = witness.complete
          ? { complete: true, windowId: witness.windowId, instanceToken: witness.instanceToken, webContentsId: witness.webContentsId, role: witness.role, windows: witness.windows, targetId: witness.targetId, challenge: witness.challenge, targetEvaluationCount: witness.targetEvaluationCount, windowSetMatchesMain }
          : { complete: false, windowId: null, instanceToken: null, webContentsId: null, reason: witness.reason, reasons: witness.reasons, targetId: witness.targetId, challenge: witness.challenge, targetEvaluationCount: witness.targetEvaluationCount, windowSetMatchesMain: false }
        page = { ...page, windowId: window.windowId, windowEvidence: window, nativeWindowWitnessValid: window.complete && window.role === 'folder' && windowSetMatchesMain, nativeWindowIdentity: witness.identity || null, windowInstanceToken: window.instanceToken, webContentsId: window.webContentsId }
        if (evaluateRound23FolderPageReadiness(page).pass && page.nativeWindowWitnessValid === true && window.windowId && window.windowId !== mainWindowId) {
          const name = connectionName === 'round23-explicit-folder-window'
            ? 'resource-library-explicit-window.png'
            : 'resource-library-explicit-window-reopen.png'
          const check = connectionName === 'round23-explicit-folder-window'
            ? 'folder-explicit-window-route-content'
            : 'folder-explicit-window-reopen'
          const behavior = connectionName === 'round23-explicit-folder-window'
            ? 'explicit independent BrowserWindow'
            : 'reopened explicit independent BrowserWindow'
          const association = { phase: 'folder-window-and-inline', check, viewport: `${await client.evaluate('innerWidth')}x${await client.evaluate('innerHeight')}`, route: '#/folder/r23root?pageId=games', behavior }
          await captureScreenshot(client, outputDir, name, recorder, association)
        }
      } catch (caught) { error = caught?.stack || String(caught) }
    }
    return { click, observed, projection: observed.projection, state: observed.state, target, client, page, window, candidates, error }
  }
  const beforeTargetIds = new Set(beforeSnapshot.targets.map(target => target.id))
  let opened
  try { opened = await openOnce('explicit root folder tree window button', beforeTargetIds, 'round23-explicit-folder-window') }
  catch (error) { opened = { click: null, observed: await safeSnapshot(), projection: { tabs: [] }, state: { tabs: [], windowIds: [] }, target: null, client: null, page: null, window: { ok: false, windowId: null }, candidates: [], error: error?.stack || String(error) } }
  const open = {
    invocationCount: opened.click ? 1 : 0,
    tabs: opened.projection.tabs,
    windowIds: opened.state.windowIds,
    windowIdentities: opened.state.windowIdentities || [],
    target: opened.page ? { ...opened.page, windowId: opened.window.windowId } : null,
  }
  let close = { invocationCount: 0, closedWindowId: null, closedWindowInstanceToken: null, mainWindowAlive: false, tabs: opened.projection.tabs, windowIds: opened.state.windowIds, windowIdentities: opened.state.windowIdentities || [] }
  if (opened.target && opened.client) {
    let closed = false
    let closeError = null
    let closeInvocationCount = 0
    try { closeInvocationCount = 1; await opened.client.evaluate('window.close()') } catch (error) { closeError = error?.message || String(error) }
    try {
      await waitForCondition('explicit folder window closes while main remains', async () => {
        const current = await safeSnapshot()
        const mainTargetId = beforeSnapshot.targets.find(item => item.url === mainPageUrl)?.id
        const targetGone = !current.targets.some(target => target.id === opened.target.id)
        const mainAlive = current.targets.some(target => target.id === mainTargetId)
        return targetGone && mainAlive ? current : false
      }, 20000, 150)
      closed = true
    } catch (_) {}
    const afterClose = await safeSnapshot()
    close = { invocationCount: closeInvocationCount, closedWindowId: opened.window.windowId, closedWindowInstanceToken: opened.window.instanceToken, mainWindowAlive: closed, tabs: afterClose.projection.tabs, windowIds: afterClose.state.windowIds, windowIdentities: afterClose.state.windowIdentities || [], nativeWindowWitnessComplete: afterClose.state.nativeWindowWitnessComplete === true, nativeWindowWitnessEvidence: afterClose.state.nativeWindowWitnessEvidence || null, mainNativeWindowIdentity: afterClose.state.mainNativeWindowIdentity || null, targetGone: !afterClose.targets.some(target => target.id === opened.target.id), error: closeError }
    try { await connectionOwner.close('round23-explicit-folder-window') } catch (_) {}
  }
  const openedCleanup = await cleanupNewFolderTargets(beforeTargetIds, 'explicit-folder-open-cleanup')
  const reopenBase = await safeSnapshot()
  const reopenBeforeIds = new Set(reopenBase.targets.map(target => target.id))
  let reopened
  if (openedCleanup.every(item => item.closed)) {
    try { reopened = await openOnce('explicit root folder window reopen', reopenBeforeIds, 'round23-explicit-folder-window-reopen') }
    catch (error) { reopened = { click: null, observed: await safeSnapshot(), projection: { tabs: [] }, state: { tabs: [], windowIds: [] }, target: null, client: null, page: null, window: { ok: false, windowId: null }, candidates: [], error: error?.stack || String(error) } }
  } else {
    reopened = { click: null, observed: reopenBase, projection: reopenBase.projection, state: reopenBase.state, target: null, client: null, page: null, window: { ok: false, windowId: null, reason: 'prior explicit folder target cleanup failed' }, candidates: [], error: 'reopen skipped because an exact prior folder target remains' }
  }
  const reopen = {
    invocationCount: reopened.click ? 1 : 0,
    tabs: reopened.projection.tabs,
    windowIds: reopened.state.windowIds,
    windowIdentities: reopened.state.windowIdentities || [],
    target: reopened.page ? { ...reopened.page, windowId: reopened.window.windowId } : null,
  }
  let reopenCleanup = { closed: false, reason: 'reopened target missing or ambiguous' }
  if (reopened.target && reopened.client) {
    try {
      await reopened.client.evaluate('window.close()')
      await waitForCondition('explicit folder reopen target cleanup', async () => !(await listTargets(debugPort)).some(target => target.id === reopened.target.id), 20000, 150)
      reopenCleanup = { closed: true, targetId: reopened.target.id, windowId: reopened.window.windowId, method: 'window.close' }
    } catch (error) { reopenCleanup = { closed: false, targetId: reopened.target.id, windowId: reopened.window.windowId, reason: error?.message || String(error) } }
    try { await connectionOwner.close('round23-explicit-folder-window-reopen') } catch (_) {}
  }
  const forcedReopenCleanup = await cleanupNewFolderTargets(reopenBeforeIds, 'explicit-folder-reopen-cleanup')
  if (reopened.target && !reopenCleanup.closed) {
    const targetGone = !(await listTargets(debugPort)).some(target => target.id === reopened.target.id)
    reopenCleanup = { ...reopenCleanup, closed: targetGone, targetId: reopened.target.id, windowId: reopened.window.windowId, forced: forcedReopenCleanup }
  }
  const before = { tabs: beforeSnapshot.projection.tabs, windowIds: beforeSnapshot.state.windowIds, windowIdentities: beforeSnapshot.state.windowIdentities || [], nativeWindowWitnessComplete: beforeSnapshot.state.nativeWindowWitnessComplete === true, nativeWindowWitnessEvidence: beforeSnapshot.state.nativeWindowWitnessEvidence || null, mainNativeWindowIdentity: beforeSnapshot.state.mainNativeWindowIdentity || null }
  const nativeWindowSequence = {
    main: beforeSnapshot.state.mainNativeWindowIdentity ? { ...beforeSnapshot.state.mainNativeWindowIdentity, targetId: mainTargetId } : null,
    before: before.windowIdentities,
    open: { owner: opened.window, windows: open.windowIdentities, targetId: opened.target?.id || null, witnessValid: opened.target?.nativeWindowWitnessValid === true },
    close: close.windowIdentities,
    reopen: { owner: reopened.window, windows: reopen.windowIdentities, targetId: reopened.target?.id || null, witnessValid: reopened.target?.nativeWindowWitnessValid === true },
  }
  const nativeWindowWitnessStatus = evaluateRound23NativeWindowWitnessCheckStatus([before.nativeWindowWitnessEvidence, opened.target ? opened.window : null, close.nativeWindowWitnessEvidence, reopened.target ? reopened.window : null])
  const nativeWindowWitnessUnavailable = nativeWindowWitnessStatus === 'NOT VERIFIED'
  const nativeWindowWitnessComplete = nativeWindowWitnessStatus === null && opened.target?.nativeWindowWitnessValid === true && reopened.target?.nativeWindowWitnessValid === true && reopenCleanup.closed === true
  const lifecycleEvidence = { nativeWindowWitnessRequired: true, nativeWindowSequence, mainWindowId, before, open, close, reopen }
  const lifecycle = evaluateRound23ExplicitFolderWindowContract(lifecycleEvidence)
  const action = { source: 'resource-library-folder-tree-window-button', folderId: 'r23root', invocationCount: open.invocationCount, targetReady: evaluateRound23FolderPageReadiness(open.target).pass && !!open.target?.windowId && open.target.windowId !== mainWindowId, targetId: opened.target?.id || null, windowDelta: open.windowIds.length - before.windowIds.length, tabDelta: open.tabs.length - before.tabs.length }
  const artifactExecutions = [
    { path: 'explicit-browser-window', ready: action.targetReady, artifactName: action.targetReady ? 'resource-library-explicit-window.png' : null },
    { path: 'explicit-browser-window-reopen', ready: evaluateRound23FolderPageReadiness(reopen.target).pass && reopen.target?.windowId !== mainWindowId, artifactName: reopen.target && evaluateRound23FolderPageReadiness(reopen.target).pass && reopen.target.windowId !== mainWindowId ? 'resource-library-explicit-window-reopen.png' : null },
  ]
  return { lifecycleEvidence, lifecycle, action, artifactExecutions, opened, reopened, openedCleanup, reopenCleanup, forcedReopenCleanup, nativeWindowWitnessComplete, nativeWindowWitnessUnavailable, nativeWindowWitnessStatus, error: opened.error || reopened.error || null }
}

async function runResourceLibraryAcceptance(cdp, debugPort, electron, fixture, outputDir, recorder, connectionOwner, options = {}) {
  const listTargets = options.listCdpTargets || listCdpTargets
  const actionEvidence = { selection: null, primaryAction: null, folderLocation: null, folderTreeContextTab: null, inlineExpand: null, explicitWindow: null }
  let folderArtifactExecutionContract = null
  let selectionActionObservation = null
  const entry = recorder.phase('resource-library-entry-and-routes')
  await setInitialDesktopViewport(cdp, entry, options)
  await runResourceLibraryAppEntry(cdp, entry, { ...options, electronEntry: electron })
  const capsuleCount = await cdp.evaluate('document.querySelectorAll(".type-capsule-bar__item").length')
  entry.check('type-capsule-count', 'all plus ten real type capsules are rendered', capsuleCount === 11, { count: capsuleCount, expected: 11 })
  const routeEvidence = []
  for (const id of TYPE_ROUTE_IDS) {
    const selector = `[data-testid="type-capsule-${id}"]`
    await physicalClick(cdp, selector, selector)
    const expectedHash = `#/${id}`
    await waitForCondition(`type route ${id}`, () => cdp.evaluate(`window.location.hash === ${JSON.stringify(expectedHash)} && !!document.querySelector(".generic-resource-view")`), 30000, 150)
    routeEvidence.push({ id, hash: await cdp.evaluate('window.location.hash'), generic: await cdp.evaluate('!!document.querySelector(".generic-resource-view")') })
  }
  entry.check('ten-type-routes', 'ten type capsules navigate to ten real GenericResourceView routes', routeEvidence.length === 10 && routeEvidence.every(item => item.generic), routeEvidence)
  await navigateHash(cdp, '#/games', '.generic-resource-view')
  const switched = await cdp.evaluate('({ hash: window.location.hash, cards: document.querySelectorAll(".media-card").length, folderCards: document.querySelectorAll(".folder-card").length })')
  const staleAggregateRoute = await cdp.evaluate('!!document.querySelector(".resource-library-route")')
  entry.check('capsule-current-switch-no-stale-context', 'switching from aggregate route to games replaces scope without stale aggregate cards', switched.hash === '#/games' && switched.cards > 0 && !staleAggregateRoute, { ...switched, staleAggregateRoute })
  await navigateHash(cdp, '#/resource-library', '.resource-library-route')
  await waitForCondition('aggregate fixture first page', () => cdp.evaluate('document.querySelectorAll(".resource-library-scope__card").length > 0 && !!document.querySelector(".resource-library-scope__pager-status")'), 30000, 150)
  const aggregatePages = []
  const aggregateItems = []
  for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
    const page = await cdp.evaluate(`(() => ({ page: document.querySelector('.resource-library-scope__pager-status')?.textContent?.trim() || '', items: Array.from(document.querySelectorAll('.resource-library-scope__card')).map(card => ({ id: card.getAttribute('data-resource-id'), type: card.getAttribute('data-resource-type'), name: card.querySelector('.resource-library-scope__card-name')?.textContent?.trim() || '' })), nextDisabled: !!document.querySelector('.resource-library-scope__pagination .resource-library-scope__pager:last-of-type')?.disabled }))()`)
    aggregatePages.push({ page: page.page, count: page.items.length })
    aggregateItems.push(...page.items)
    if (page.nextDisabled) break
    await physicalClick(cdp, '.resource-library-scope__pagination .resource-library-scope__pager:last-of-type', 'aggregate next page')
    await waitForCondition('aggregate next page render', async () => {
      const next = await cdp.evaluate('document.querySelector(".resource-library-scope__pager-status")?.textContent || ""')
      return next !== page.page
    }, 12000, 100)
  }
  const aggregateBody = await cdp.evaluate('document.querySelector(".resource-library-scope__count")?.textContent || ""')
  const actualAggregateIds = aggregateItems.map(item => `${item.type}::${item.id}`)
  const expectedAggregateIds = [...fixture.expected.aggregateIds].sort()
  const expectedAggregateNames = [...fixture.expected.aggregateNames].sort()
  const actualAggregateNames = aggregateItems.map(item => item.name).sort()
  const pageSizes = aggregatePages.map(page => page.count)
  entry.check('aggregate-count-real-fixture', 'all aggregate pages are traversed with canonical identities, 24-per-page pagination, and real names', aggregateItems.length === fixture.resourceCount && JSON.stringify(pageSizes) === JSON.stringify([24, fixture.resourceCount - 24]) && new Set(actualAggregateIds).size === fixture.resourceCount && JSON.stringify([...actualAggregateIds].sort()) === JSON.stringify(expectedAggregateIds) && JSON.stringify(actualAggregateNames) === JSON.stringify(expectedAggregateNames) && aggregateBody === `共 ${fixture.resourceCount} 项`, { pageCount: aggregatePages.length, pageSizes, pages: aggregatePages, actualIds: actualAggregateIds, actualNames: aggregateItems.map(item => item.name), expectedCount: fixture.resourceCount, body: aggregateBody })

  const collection = recorder.phase('mixed-collection-and-scroll')
  await navigateHash(cdp, '#/games', '.generic-resource-view')
  await waitForCondition('games fixture cards', () => cdp.evaluate('document.querySelectorAll(".media-card").length >= 8 && document.querySelectorAll(".folder-card").length >= 1'), 30000, 150)
  const mixed = await cdp.evaluate(`(() => { const root = document.querySelector('.resource-collection__items'); if (!root) return null; const children = Array.from(root.children); return { childCount: children.length, mediaIndex: children.findIndex(e => !!e.querySelector('.media-card')), folderIndex: children.findIndex(e => !!e.querySelector('.folder-card')), listMode: root.getAttribute('data-view-mode') || null, horizontal: document.documentElement.scrollWidth > window.innerWidth + 1 }; })()`)
  collection.check('mixed-resources-and-folders', 'games view has resources and folders in one collection', !!mixed && mixed.mediaIndex >= 0 && mixed.folderIndex >= 0, mixed)
  const collectionOrder = await cdp.evaluate('(() => { const root = document.querySelector(".resource-collection__items"); return root ? Array.from(root.children).map((element, index) => ({ index, kind: element.querySelector(".media-card") ? "resource" : element.querySelector(".folder-card") ? "folder" : "other" })) : [] })()')
  const resourceIndices = collectionOrder.filter(item => item.kind === 'resource').map(item => item.index)
  const folderIndices = collectionOrder.filter(item => item.kind === 'folder').map(item => item.index)
  const allResourcesBeforeFolders = resourceIndices.length > 0 && folderIndices.length > 0 && Math.max(...resourceIndices) < Math.min(...folderIndices)
  collection.check('resources-before-supplemental', 'every resource entry precedes every supplemental folder entry', allResourcesBeforeFolders, { mixed, collectionOrder, resourceIndices, folderIndices })
  collection.check('grid-mode', 'real collection starts in grid mode', mixed?.listMode === 'grid' || mixed?.listMode === null, mixed)
  const listButton = await cdp.evaluate(`(() => { const el = Array.from(document.querySelectorAll('button')).find(node => /列表|list/i.test((node.textContent || '') + ' ' + (node.getAttribute('aria-label') || '') + ' ' + (node.getAttribute('title') || ''))); if (!el) return null; const r = el.getBoundingClientRect(); return { selector: '[data-view-mode=list]', x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`)
  if (listButton && listButton.w > 0) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: listButton.x, y: listButton.y })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: listButton.x, y: listButton.y, button: 'left', clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: listButton.x, y: listButton.y, button: 'left', clickCount: 1 })
  }
  await waitForCondition('list mode', () => cdp.evaluate('!!document.querySelector(".resource-collection__items--list") || !!document.querySelector("[data-view-mode=list]")'), 12000, 150)
  const listMode = await cdp.evaluate('!!document.querySelector(".resource-collection__items--list") || document.querySelector("[data-view-mode=list]") !== null')
  collection.check('list-mode', 'physical list control changes the collection to list mode', listMode === true, { listButton, listMode })
  const rootExpansion = await runRound23RootTreeExpansion(cdp, collection)
  const childRow = await cdp.evaluate('Array.from(document.querySelectorAll(".resource-library-folder-tree__row")).find(row => row.querySelector(".resource-library-folder-tree__row-name")?.textContent.trim() === "Round23 子文件夹")?.getAttribute("aria-expanded") || null')
  if (childRow !== 'true') await physicalClickTreeRow(cdp, 'Round23 子文件夹', '.resource-library-folder-tree__chevron', 'child folder tree chevron')
  await waitForCondition('grandchild tree expansion', () => cdp.evaluate('Array.from(document.querySelectorAll(".resource-library-folder-tree__row")).some(row => row.querySelector(".resource-library-folder-tree__row-name")?.textContent.trim() === "Round23 孙文件夹" && row.getAttribute("aria-level") === "3")'), 12000, 150)
  const rows = await cdp.evaluate('Array.from(document.querySelectorAll(".resource-library-folder-tree__row")).map(row => ({ name: row.querySelector(".resource-library-folder-tree__row-name")?.textContent.trim() || "", level: row.getAttribute("aria-level"), expanded: row.getAttribute("aria-expanded") }))')
  collection.check('tree-root-child-grandchild', 'real tree expands root to child to grandchild and exposes levels 1, 2, and 3', rows.some(row => row.name === 'Round23 根文件夹' && row.level === '1' && row.expanded === 'true') && rows.some(row => row.name === 'Round23 子文件夹' && row.level === '2' && row.expanded === 'true') && rows.some(row => row.name === 'Round23 孙文件夹' && row.level === '3'), { rows, rootExpansion: rootExpansion.diagnostic })
  const breadcrumbNavigation = await runResourceLibraryBreadcrumbNavigation(cdp)
  collection.check('breadcrumb-navigation', 'real tree navigation goes down to child and back through the breadcrumb root control', breadcrumbNavigation.childBreadcrumbText.includes('Round23 根文件夹') && breadcrumbNavigation.childBreadcrumbText.includes('Round23 子文件夹') && !!breadcrumbNavigation.breadcrumbBack && breadcrumbNavigation.afterBack?.rootState === true, breadcrumbNavigation)
  await navigateHash(cdp, '#/games', '.generic-resource-view')
  const search = await physicalClick(cdp, '#folder-tree-search-input', 'folder tree search')
  await cdp.send('Input.insertText', { text: '孙文件夹' })
  await waitForCondition('folder tree search result', () => cdp.evaluate('document.querySelectorAll(".resource-library-folder-tree__row--search").length >= 1'), 12000, 150)
  const searchRows = await cdp.evaluate('document.querySelectorAll(".resource-library-folder-tree__row--search").length')
  const searchStatus = await cdp.evaluate('document.querySelector(".resource-library-folder-tree__search-status")?.textContent || ""')
  const clearSearch = await physicalClick(cdp, '.resource-library-folder-tree__search-clear', 'folder tree clear search')
  await waitForCondition('folder tree search clear', () => cdp.evaluate('(() => { const state = { value: document.querySelector("#folder-tree-search-input")?.value || "", active: !!document.querySelector(".resource-library-folder-tree__search-status"), hits: document.querySelectorAll(".resource-library-folder-tree__row--search").length, rows: document.querySelectorAll(".resource-library-folder-tree__row").length }; return state.value === "" && state.active === false && state.hits === 0 && state.rows > 0 ? state : false })()'), 12000, 150)
  const clearedSearchState = await cdp.evaluate('({ value: document.querySelector("#folder-tree-search-input")?.value || "", active: !!document.querySelector(".resource-library-folder-tree__search-status"), hits: document.querySelectorAll(".resource-library-folder-tree__row--search").length, rows: document.querySelectorAll(".resource-library-folder-tree__row").length })')
  collection.check('tree-search', 'tree search returns the real grandchild hit and the physical clear action resets query and rows', Number(searchRows) === 1 && searchStatus === '1' && clearedSearchState.value === '' && !clearedSearchState.active && clearedSearchState.hits === 0 && clearedSearchState.rows > 0, { searchRows, searchStatus, clearSearch, clearedSearchState })
  const scrollMatrix = await runRound23ScrollMatrix(cdp, { phase: collection })
  const scrollContract = scrollMatrix.contract
  collection.check('wheel-scroll-owner', 'all 12 approved page and viewport cells record required physical wheel evidence for their unique actual scroll owner', scrollContract.wheel.pass, { matrixComplete: scrollContract.matrixComplete, contract: scrollContract.wheel, rows: scrollMatrix.rows.map(row => ({ pageId: row.pageId, viewport: row.viewport, routeReady: row.routeReady, ownerSelector: row.ownerSelector, ownerCount: row.ownerCount, ownerScrollHeight: row.ownerScrollHeight, ownerClientHeight: row.ownerClientHeight, wheelStartTop: row.wheelStartTop, wheelEndTop: row.wheelEndTop, wheelDispatchCount: row.wheelDispatchCount, expectedOwnerWheelCount: row.expectedOwnerWheelCount, wheelReached: row.wheelReached, failure: row.failure || null })) })
  collection.check('last-item-reachable', 'after the physical wheel reaches bottom, each cell has a stable visible content target with an unobstructed actionable hit region; whole-target containment is recorded separately', scrollContract.lastItem.pass, { matrixComplete: scrollContract.matrixComplete, contract: scrollContract.lastItem, rows: scrollMatrix.rows.map(row => ({ pageId: row.pageId, viewport: row.viewport, wheelReached: row.wheelReached, lastItemVisible: row.lastItemVisible, lastItemOperable: row.lastItemOperable, lastItemFullyContained: row.lastItemFullyContained, lastItemReachable: row.lastItemReachable, lastItemDiagnostics: row.lastItemDiagnostics || null, failure: row.failure || null })) })
  collection.check('horizontal-scroll-free', 'the root document and measured scroll owner have no horizontal overflow at all 12 page and viewport cells', scrollContract.horizontal.pass, { matrixComplete: scrollContract.matrixComplete, contract: scrollContract.horizontal, rows: scrollMatrix.rows.map(row => ({ pageId: row.pageId, viewport: row.viewport, horizontalOverflow: row.horizontalOverflow, horizontalDiagnostics: row.horizontalDiagnostics })) })

  let browserCdp = options.browserCdp || null
  let browserCdpError = null
  if (!browserCdp) {
    try { browserCdp = await connectRound23BrowserCdp(debugPort, connectionOwner, options) }
    catch (error) {
      browserCdpError = error?.stack || String(error)
      browserCdp = { send: async () => { throw new Error(`browser-level CDP unavailable: ${browserCdpError}`) } }
    }
  }
  const folderPhase = recorder.phase('folder-window-and-inline')
  await navigateHash(cdp, '#/games', '.generic-resource-view')
  const mainPageUrl = await cdp.evaluate('location.href')
  const folderTreeContextTabLifecycle = await runRound23FolderTreeContextTabLifecycle(cdp, browserCdp, debugPort, mainPageUrl, connectionOwner, outputDir, recorder, folderPhase, { listCdpTargets: listTargets })
  actionEvidence.folderTreeContextTab = folderTreeContextTabLifecycle.action
  let mainWindowId = folderTreeContextTabLifecycle.lifecycleEvidence.mainWindowId
  const explicitSegment = await runRound23ResourceRouteSegment(cdp, 'explicit folder window lifecycle', async () => {
    return await runRound23ExplicitFolderWindowLifecycle(cdp, browserCdp, debugPort, mainPageUrl, mainWindowId, connectionOwner, outputDir, recorder, { listCdpTargets: listTargets })
  }, { allowed: typeof mainWindowId === 'string' && mainWindowId.length > 0, blockedReason: 'main BrowserWindow identity unavailable' })
  let explicitFolderLifecycle = explicitSegment.result
  if (!explicitFolderLifecycle) {
    const targets = await listTargets(debugPort)
    const projection = await readRound23TabProjection(cdp)
    const mainTarget = targets.find(target => target?.type === 'page' && target.url === mainPageUrl) || null
    const windows = await readRound23WindowIdentitiesFromTarget(cdp, mainTarget, 'main', { debugPort, listCdpTargets: listTargets })
    const before = { tabs: projection.tabs, windowIds: windows.complete ? windows.ids : [], windowIdentities: windows.complete ? windows.identities : [], nativeWindowWitnessComplete: windows.complete, nativeWindowWitnessEvidence: windows.witness || null, mainNativeWindowIdentity: windows.witness?.identity || null }
    const unavailable = { invocationCount: 0, tabs: projection.tabs, windowIds: before.windowIds, windowIdentities: before.windowIdentities, target: null }
    const lifecycleEvidence = { nativeWindowWitnessRequired: true, nativeWindowSequence: null, mainWindowId, before, open: unavailable, close: { invocationCount: 0, closedWindowId: null, closedWindowInstanceToken: null, mainWindowAlive: false, tabs: projection.tabs, windowIds: before.windowIds, windowIdentities: before.windowIdentities }, reopen: unavailable }
    const nativeWindowWitnessStatus = evaluateRound23NativeWindowWitnessCheckStatus([windows.witness])
    explicitFolderLifecycle = { lifecycleEvidence, lifecycle: evaluateRound23ExplicitFolderWindowContract(lifecycleEvidence), action: { source: 'resource-library-folder-tree-window-button', folderId: 'r23root', invocationCount: 0, targetReady: false, targetId: null, windowDelta: 0, tabDelta: 0 }, artifactExecutions: [{ path: 'explicit-browser-window', ready: false, artifactName: null }, { path: 'explicit-browser-window-reopen', ready: false, artifactName: null }], nativeWindowWitnessComplete: false, nativeWindowWitnessUnavailable: nativeWindowWitnessStatus === 'NOT VERIFIED', nativeWindowWitnessStatus, error: explicitSegment.error || explicitSegment.reason || 'explicit folder-window lifecycle was not executed', reopenCleanup: { closed: false, reason: explicitSegment.status === 'NOT VERIFIED' ? 'lifecycle was blocked before an owned window could be opened' : 'lifecycle failed before an owned window could be opened' } }
  }
  actionEvidence.explicitWindow = explicitFolderLifecycle.action
  const folderArtifactExecutions = [folderTreeContextTabLifecycle.artifactExecution, ...explicitFolderLifecycle.artifactExecutions]
  const dynamicFolderNames = Object.keys(REQUIRED_ARTIFACT_ASSOCIATIONS).filter(name => name.startsWith('resource-library-folder-') || name.startsWith('resource-library-explicit-window'))
  const folderArtifactEvidence = recorder.results.artifacts.filter(item => dynamicFolderNames.includes(item.name)).map(item => {
    const expected = REQUIRED_ARTIFACT_ASSOCIATIONS[item.name]
    const association = item.association || {}
    const associationValid = !!expected && expected.phase === association.phase && expected.check === association.check && expected.route === association.route && expected.behavior === association.behavior && (expected.viewport instanceof RegExp ? expected.viewport.test(association.viewport) : expected.viewport === association.viewport)
    return { name: item.name, captured: !!item.createdToken && item.size > 0 && typeof item.sha256 === 'string', associationValid }
  })
  folderArtifactExecutionContract = evaluateRound23FolderArtifactExecutionContract({ executions: folderArtifactExecutions, artifacts: folderArtifactEvidence })
  folderPhase.info('folderLifecycle', { browserCdpError, folderTreeContextTab: folderTreeContextTabLifecycle.lifecycleEvidence, explicitSegment: { status: explicitSegment.status, route: explicitSegment.route, reason: explicitSegment.reason || null, error: explicitSegment.error || null }, explicit: explicitFolderLifecycle.lifecycleEvidence, explicitLifecycle: explicitFolderLifecycle.lifecycle, explicitError: explicitFolderLifecycle.error || null, openedCleanup: explicitFolderLifecycle.openedCleanup || [], reopenCleanup: explicitFolderLifecycle.reopenCleanup, forcedReopenCleanup: explicitFolderLifecycle.forcedReopenCleanup || [] })
  folderPhase.info('folderArtifacts', { executions: folderArtifactExecutions, artifacts: folderArtifactEvidence, contract: folderArtifactExecutionContract })
  const explicitVisibleTargetReady = evaluateRound23FolderPageReadiness(explicitFolderLifecycle.lifecycleEvidence.open?.target).pass
  const explicitCheckStatus = explicitSegment.status === 'NOT VERIFIED'
    ? 'NOT VERIFIED'
    : explicitFolderLifecycle.nativeWindowWitnessStatus === 'FAIL'
      ? 'FAIL'
      : explicitFolderLifecycle.nativeWindowWitnessStatus === 'NOT VERIFIED' && explicitVisibleTargetReady
        ? 'NOT VERIFIED'
        : explicitSegment.status === 'FAIL' ? 'FAIL' : null
  const explicitOpenReady = explicitFolderLifecycle.action.targetReady && explicitFolderLifecycle.action.windowDelta === 1 && explicitFolderLifecycle.action.tabDelta === 0
  const explicitCloseReady = explicitFolderLifecycle.lifecycleEvidence.close?.invocationCount === 1 && explicitFolderLifecycle.lifecycleEvidence.close?.mainWindowAlive === true && explicitFolderLifecycle.lifecycleEvidence.close?.closedWindowId === explicitFolderLifecycle.lifecycleEvidence.open?.target?.windowId && explicitFolderLifecycle.lifecycleEvidence.close?.closedWindowInstanceToken === explicitFolderLifecycle.lifecycleEvidence.open?.target?.windowInstanceToken && explicitFolderLifecycle.lifecycleEvidence.close?.targetGone === true && explicitFolderLifecycle.lifecycleEvidence.close?.nativeWindowWitnessComplete === true
  const explicitReopenTarget = explicitFolderLifecycle.lifecycleEvidence.reopen?.target
  const explicitReopenIdentityDistinct = explicitReopenTarget?.nativeWindowWitnessValid === true
    ? explicitReopenTarget.windowInstanceToken !== explicitFolderLifecycle.lifecycleEvidence.open?.target?.windowInstanceToken && explicitReopenTarget.webContentsId !== explicitFolderLifecycle.lifecycleEvidence.open?.target?.webContentsId
    : explicitReopenTarget?.windowId !== explicitFolderLifecycle.lifecycleEvidence.open?.target?.windowId
  const explicitReopenReady = explicitFolderLifecycle.lifecycleEvidence.reopen?.invocationCount === 1 && evaluateRound23FolderPageReadiness(explicitReopenTarget).pass && explicitReopenTarget?.windowId !== mainWindowId && explicitReopenIdentityDistinct && explicitFolderLifecycle.reopenCleanup?.closed === true
  folderPhase.check('folder-explicit-window-route-content', 'the explicit tree window control opens one independent BrowserWindow with exact folder route, preload, and loaded content', explicitOpenReady && folderArtifactExecutionContract.pass, { ...(explicitCheckStatus ? { status: explicitCheckStatus } : {}), lifecycle: explicitFolderLifecycle.lifecycle, open: explicitFolderLifecycle.lifecycleEvidence.open, action: explicitFolderLifecycle.action, artifactContract: folderArtifactExecutionContract, error: explicitFolderLifecycle.error || null, routeReset: explicitSegment.route })
  folderPhase.check('folder-explicit-window-independent-close', 'closing the explicit folder BrowserWindow removes its own target while the main BrowserWindow and tab projection remain', explicitCloseReady, { ...(explicitCheckStatus ? { status: explicitCheckStatus } : {}), ...explicitFolderLifecycle.lifecycleEvidence.close, routeReset: explicitSegment.route })
  folderPhase.check('folder-explicit-window-reopen', 'the explicit control opens a second ready independent BrowserWindow after close, with a new identity and captured ready-path evidence', explicitReopenReady && folderArtifactExecutionContract.pass, { ...(explicitCheckStatus ? { status: explicitCheckStatus } : {}), reopen: explicitFolderLifecycle.lifecycleEvidence.reopen, cleanup: explicitFolderLifecycle.reopenCleanup, artifactContract: folderArtifactExecutionContract, routeReset: explicitSegment.route })
  const inlineSegment = await runRound23ResourceRouteSegment(cdp, 'inline child folder expansion', async () => {
    let inlineBefore = await readRound23FolderCardState(cdp, ROUND23_PRIMARY_CHILD_FOLDER_SELECTOR)
    if (!inlineBefore.ok) throw new Error('inline child folder must be unique with a valid expansion state')
    if (inlineBefore.mode === 'true') {
      await physicalClick(cdp, ROUND23_PRIMARY_CHILD_FOLDER_SELECTOR, 'collapse inline child before expansion check')
      inlineBefore = await waitForRound23FolderCardMode(cdp, ROUND23_PRIMARY_CHILD_FOLDER_SELECTOR, 'false')
    }
    if (!inlineBefore.ok || inlineBefore.mode !== 'false') throw new Error('inline child did not reach its collapsed precondition')
    const captureInlineProjection = async () => {
      const targets = await listTargets(debugPort)
      const projection = await readRound23TabProjection(cdp)
      const windows = await readRound23WindowIds(browserCdp, targets, new URL(mainPageUrl).origin)
      return {
        route: await cdp.evaluate('location.hash'),
        tabs: projection?.success === true && Array.isArray(projection.tabs) ? projection.tabs : null,
        windowIds: windows?.complete === true && Array.isArray(windows.ids) ? [...windows.ids].sort() : null,
      }
    }
    const inlineProjectionBefore = await captureInlineProjection()
    await physicalClick(cdp, ROUND23_PRIMARY_CHILD_FOLDER_SELECTOR, 'inline child folder')
    const inlineAfter = await waitForRound23FolderCardMode(cdp, ROUND23_PRIMARY_CHILD_FOLDER_SELECTOR, 'true')
    const inline = await waitForCount('inline child expansion', () => cdp.evaluate('document.querySelectorAll(".folder-card--resource-library").length'), 2, 12000, 150)
    const inlineProjectionAfter = await captureInlineProjection()
    const inlineAction = {
      source: 'resource-library-folder-card-inline-expand',
      folderId: 'r23child',
      invocationCount: 1,
      targetReady: inlineBefore.mode === 'false' && inlineAfter.ok && inlineAfter.mode === 'true' && inline >= 2,
      routeBefore: inlineProjectionBefore.route,
      routeAfter: inlineProjectionAfter.route,
      tabDelta: round23InlineTabProjectionDelta(inlineProjectionBefore.tabs, inlineProjectionAfter.tabs),
      windowDelta: Array.isArray(inlineProjectionBefore.windowIds) && Array.isArray(inlineProjectionAfter.windowIds)
        ? JSON.stringify(inlineProjectionBefore.windowIds) === JSON.stringify(inlineProjectionAfter.windowIds) ? 0 : 1
        : null,
    }
    return { inlineBefore, inlineAfter, inline, inlineProjectionBefore, inlineProjectionAfter, inlineAction, inlineActionContract: evaluateRound23ResourceActionIsolationContract({ inlineExpand: inlineAction }) }
  })
  if (inlineSegment.result) {
    const { inlineBefore, inlineAfter, inline, inlineProjectionBefore, inlineProjectionAfter, inlineAction, inlineActionContract } = inlineSegment.result
    actionEvidence.inlineExpand = inlineAction
    folderPhase.check('inline-expand-real', 'ordinary child folder-card activation expands inline while preserving route, tab projection, and BrowserWindow identities', inlineActionContract.inlineExpandPass, { ...(inlineActionContract.inlineExpandStatus === 'NOT VERIFIED' ? { status: 'NOT VERIFIED' } : {}), before: inlineBefore, after: inlineAfter, folderCards: inline, expectedMinimum: 2, action: inlineAction, projectionBefore: inlineProjectionBefore, projectionAfter: inlineProjectionAfter, contract: inlineActionContract })
  } else {
    actionEvidence.inlineExpand = { source: 'resource-library-folder-card-inline-expand', folderId: 'r23child', invocationCount: 0, targetReady: false }
    const status = inlineSegment.status === 'NOT VERIFIED' ? 'NOT VERIFIED' : 'FAIL'
    folderPhase.check('inline-expand-real', 'ordinary child folder-card activation expands inline while preserving route, tab projection, and BrowserWindow identities', false, { status, reason: inlineSegment.reason || inlineSegment.error || 'inline segment did not execute', routeReset: inlineSegment.route, action: actionEvidence.inlineExpand })
  }

  const context = recorder.phase('context-detail-availability')
  await navigateHash(cdp, '#/games', '.generic-resource-view')
  await waitForCondition('game card title', () => cdp.evaluate('Array.from(document.querySelectorAll(".media-card")).some(el => (el.textContent || "").includes("Round23 可用资源"))'), 12000, 150)
  await physicalClickByText(cdp, 'Round23 可用资源｜超长标题与多标签', 'available resource card', ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
  const panel = await waitForCondition('resource context panel', () => cdp.evaluate('!!document.querySelector("[data-testid=resource-library-context]") && !!document.querySelector(".resource-context-panel")'), 15000, 150)
  context.check('resource-detail-opens', 'available synthetic resource opens its right detail panel', panel === true, await cdp.evaluate('document.querySelector("[data-testid=resource-library-context]")?.innerText || ""'))
  await navigateHash(cdp, '#/videos', '.generic-resource-view')
  await physicalClickByText(cdp, 'Round23 电影 资源', 'supported video group resource', ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
  await waitForCondition('group members loaded', () => cdp.evaluate('document.querySelectorAll("[data-testid=resource-library-group-member]").length === 2'), 12000, 150)
  const groupCount = await cdp.evaluate('document.querySelectorAll("[data-testid=resource-library-group-member]").length')
  const groupMembers = await cdp.evaluate('Array.from(document.querySelectorAll("[data-testid=resource-library-group-member]")).map(node => ({ label: node.querySelector(".resource-library-context__group-member-label")?.textContent?.trim() || "", ariaLabel: node.getAttribute("aria-label") || "", title: node.getAttribute("title") || "", disabled: node.disabled === true }))')
  const expectedMemberNames = fixture.group.members.map(member => fixture.byPage[fixture.group.pageId].find(resource => resource.id === member.resourceId)?.name || '').sort()
  const actualMemberNames = groupMembers.map(member => member.label).sort()
  context.check('group-members-real-count', 'selected group renders the real member buttons and their DOM identities match the fixture names', Number(groupCount) === fixture.group.members.length && JSON.stringify(actualMemberNames) === JSON.stringify(expectedMemberNames) && groupMembers.every(member => member.ariaLabel.includes(member.label) && member.title.includes(member.label)), { groupCount, expected: fixture.group.members.length, expectedMemberNames, groupMembers, actualMemberNames })
  const recommendationState = await cdp.evaluate('({ section: !!document.querySelector(".recommendation-section"), empty: !!document.querySelector("[data-test=recommendation-empty]"), cards: document.querySelectorAll(".recommendation-section .rec-grid > *").length })')
  context.check('recommendation-section-real', 'recommendation section is rendered with a real empty-or-card state', recommendationState.section && (recommendationState.empty || recommendationState.cards > 0), recommendationState)
  await navigateHash(cdp, '#/games', '.generic-resource-view')
  await physicalClickByText(cdp, 'Round23 可用资源｜超长标题与多标签', 'available resource after group check', ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
  await waitForCondition('available status settled', () => cdp.evaluate('document.querySelector("[data-testid=resource-library-availability]")?.getAttribute("data-status") === "available"'), 15000, 150)
  const availabilityAvailable = await cdp.evaluate('document.querySelector("[data-testid=resource-library-availability]")?.getAttribute("data-status") || null')
  context.check('availability-available', 'available fixture reports the available status', availabilityAvailable === 'available', { availabilityStatus: availabilityAvailable, resourceId: 'game-r23-00' })
  await physicalClickByText(cdp, 'Round23 游戏资源 1', 'offline resource card', ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
  const availabilityOffline = await waitForCondition('offline availability', () => cdp.evaluate('document.querySelector("[data-testid=resource-library-availability]")?.getAttribute("data-status") === "drive-offline"'), 15000, 150)
  context.check('availability-offline', 'wrong-volume fixture reports the drive-offline status', availabilityOffline === true, { availabilityStatus: await cdp.evaluate('document.querySelector("[data-testid=resource-library-availability]")?.getAttribute("data-status") || null'), resourceId: 'game-r23-01' })
  const closeRect = await physicalClick(cdp, '[data-testid="grv-right-close"]', 'right panel close')
  await waitForCondition('right panel closed', () => cdp.evaluate('!document.querySelector(".adaptive-workspace-shell__panel--right")'), 12000, 150)
  context.check('right-panel-close', 'physical host close removes the whole right panel, distinct from clearing its detail selection', await cdp.evaluate('!document.querySelector("[data-testid=resource-library-context]") && !document.querySelector(".adaptive-workspace-shell__panel--right")'), closeRect)
  await physicalClickByText(cdp, 'Round23 可用资源｜超长标题与多标签', 'reopen available resource card', ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
  await waitForCondition('right panel reopen', () => cdp.evaluate('!!document.querySelector("[data-testid=resource-library-context]")'), 12000, 150)
  context.check('right-panel-reopen', 'reselecting a resource reopens the right panel', await cdp.evaluate('!!document.querySelector("[data-testid=resource-library-context]")'), await cdp.evaluate('document.querySelector("[data-testid=resource-library-context]")?.innerText || ""'))
  const selectionBeforeSnapshot = await readRound23ActionSurfaceSnapshot(cdp, browserCdp, debugPort, mainPageUrl, listTargets, options)
  await cdp.evaluate(`(() => {
    if (window.__round23SelectionAudit) throw new Error('foreign selection-action observer already exists')
    const events = []
    const clickListener = event => {
      const target = event.target instanceof Element ? event.target : null
      if (!target) return
      if (target.closest('.resource-library-action, .detail-actions button')) events.push({ kind: 'primary-action', type: event.type })
      if (target.closest('.resource-library-context__folder-crumb, .resource-library-folder-tree__window-btn, .folder-card--resource-library')) events.push({ kind: 'folder-open', type: event.type })
    }
    const completionListener = event => events.push({ kind: 'resource-action-complete', token: event.detail?.token || null })
    document.addEventListener('click', clickListener, true)
    document.addEventListener('grm:resource-action-complete', completionListener)
    window.__round23SelectionAudit = { events, clickListener, completionListener }
    return true
  })()`)
  await physicalClickByText(cdp, 'Round23 游戏资源 1', 'selection switch to offline resource', ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
  const switchedDetail = await waitForCondition('selection switch', () => cdp.evaluate('(() => { const title = document.querySelector("[data-testid=resource-library-context] h2.detail-title"); const badge = title?.querySelector(".resource-type-badge"); const heading = title ? Array.from(title.childNodes).filter(node => node !== badge).map(node => node.textContent || "").join("").trim() : ""; return heading === "Round23 游戏资源 1" && badge?.textContent?.trim() === "game" })()'), 12000, 150)
  const switchedHeading = await cdp.evaluate('(() => { const title = document.querySelector("[data-testid=resource-library-context] h2.detail-title"); const badge = title?.querySelector(".resource-type-badge"); return title ? { heading: Array.from(title.childNodes).filter(node => node !== badge).map(node => node.textContent || "").join("").trim(), badge: badge?.textContent?.trim() || "" } : { heading: "", badge: "" } })()')
  const selectionObserver = await cdp.evaluate(`(() => { const observer = window.__round23SelectionAudit; if (!observer) return { installed: false, events: [] }; document.removeEventListener('click', observer.clickListener, true); document.removeEventListener('grm:resource-action-complete', observer.completionListener); delete window.__round23SelectionAudit; return { installed: true, events: observer.events } })()`)
  const selectionAfterSnapshot = await readRound23ActionSurfaceSnapshot(cdp, browserCdp, debugPort, mainPageUrl, listTargets, options)
  selectionActionObservation = { before: selectionBeforeSnapshot, after: selectionAfterSnapshot, observer: selectionObserver }
  await waitForCondition('switched offline resource settled before guarded action', () => cdp.evaluate('document.querySelector("[data-testid=resource-library-availability]")?.getAttribute("data-status") === "drive-offline"'), 15000, 150)
  const pathState = await cdp.evaluate('({ folder: !!document.querySelector("[data-testid=resource-library-context-folder]"), path: document.querySelector("[data-testid=resource-library-folder-path]")?.textContent || "" })')
  const locationBeforeSnapshot = await readRound23ActionSurfaceSnapshot(cdp, browserCdp, debugPort, mainPageUrl, listTargets, options)
  const locationBeforeIds = new Set(locationBeforeSnapshot.targetIds)
  const locationCrumbSelector = '.resource-library-context__folder-crumb[title="Round23 根文件夹"]'
  const locationCrumbCount = await cdp.evaluate(`document.querySelectorAll(${JSON.stringify(locationCrumbSelector)}).length`)
  let locationClick = null
  let locationCandidate = null
  let locationClient = null
  let locationPage = null
  let locationWindow = { ok: false, windowId: null, reason: 'folder-location target not observed' }
  let locationAfterSnapshot = null
  let locationCleanup = { closed: false, reason: 'folder-location target not opened' }
  if (locationCrumbCount === 1) {
    try {
      locationClick = await physicalClick(cdp, locationCrumbSelector, 'resource detail folder location crumb')
      await waitForCondition('folder-location independent BrowserWindow', async () => (await listTargets(debugPort)).some(target => round23FolderRouteTarget(target, new URL(mainPageUrl).origin) && !locationBeforeIds.has(target.id)), 20000, 150)
      const candidates = (await listTargets(debugPort)).filter(target => round23FolderRouteTarget(target, new URL(mainPageUrl).origin) && !locationBeforeIds.has(target.id))
      locationCandidate = candidates.length === 1 ? candidates[0] : null
      if (locationCandidate) {
        locationClient = await connectionOwner.connect('round23-folder-location-window', locationCandidate.webSocketDebuggerUrl)
        await locationClient.send('Runtime.enable')
        await locationClient.send('Page.enable')
        try {
          await waitForCondition('folder-location folder content ready', async () => {
            locationPage = await locationClient.evaluate(round23FolderPageReadinessExpression())
            return evaluateRound23FolderPageReadiness(locationPage).pass
          }, 30000, 150)
        } catch (_) {}
        if (!locationPage) locationPage = await locationClient.evaluate(round23FolderPageReadinessExpression())
        locationWindow = await readRound23BrowserWindowId(browserCdp, locationCandidate.id)
        locationAfterSnapshot = await readRound23ActionSurfaceSnapshot(cdp, browserCdp, debugPort, mainPageUrl, listTargets, options)
        await locationClient.evaluate('window.close()')
        let closed = false
        try {
          await waitForCondition('folder-location window close', async () => {
            const targets = await listTargets(debugPort)
            return !targets.some(target => target.id === locationCandidate.id) && targets.some(target => target.url === mainPageUrl)
          }, 20000, 150)
          closed = true
        } catch (_) {}
        locationCleanup = { closed, targetGone: !(await listTargets(debugPort)).some(target => target.id === locationCandidate.id), mainWindowAlive: (await listTargets(debugPort)).some(target => target.url === mainPageUrl), targetId: locationCandidate.id, windowId: locationWindow.windowId }
        try { await connectionOwner.close('round23-folder-location-window') } catch (_) {}
      }
    } catch (error) {
      locationCleanup = { closed: false, reason: error?.stack || String(error) }
      if (locationCandidate && locationClient) {
        try { await locationClient.evaluate('window.close()') } catch (_) {}
        try { await connectionOwner.close('round23-folder-location-window') } catch (_) {}
      }
    }
  }
  locationAfterSnapshot = locationAfterSnapshot || await readRound23ActionSurfaceSnapshot(cdp, browserCdp, debugPort, mainPageUrl, listTargets, options)
  const locationWindowDelta = locationBeforeSnapshot.windowEvidence.complete && locationAfterSnapshot.windowEvidence.complete
    ? locationAfterSnapshot.windowIds.filter(id => !locationBeforeSnapshot.windowIds.includes(id)).length
    : null
  const locationTabDelta = locationBeforeSnapshot.projection.success && locationAfterSnapshot.projection.success
    ? locationAfterSnapshot.projection.tabs.length - locationBeforeSnapshot.projection.tabs.length
    : null
  actionEvidence.folderLocation = {
    source: 'resource-library-context-folder-crumb',
    folderId: 'r23root',
    invocationCount: locationClick ? 1 : 0,
    targetReady: evaluateRound23FolderPageReadiness(locationPage).pass && locationWindow.windowId !== mainWindowId,
    targetId: locationCandidate?.id || null,
    windowDelta: locationWindowDelta,
    tabDelta: locationTabDelta,
  }
  const locationIsolation = evaluateRound23ResourceActionIsolationContract({ folderLocation: actionEvidence.folderLocation })
  context.check('folder-path-real', 'detail panel shows the persisted root-folder path and its crumb opens exactly one ready independent folder window', pathState.folder && /Round23 根文件夹/.test(pathState.path) && locationIsolation.folderLocationPass && locationCleanup.closed === true && locationCleanup.targetGone === true && locationCleanup.mainWindowAlive === true, { pathState, crumb: { selector: locationCrumbSelector, count: locationCrumbCount }, action: actionEvidence.folderLocation, contract: locationIsolation, cleanup: locationCleanup })
  const persistedIdentity = await cdp.evaluate(`(async () => { const raw = await window.electronAPI.sqliteGetPageData('games'); const rows = Array.isArray(raw) ? raw : (raw?.resources || raw?.data || []); const row = rows.find(item => item && (item.id === 'game-r23-01' || item.resourceId === 'game-r23-01')); return row ? { resourceId: row.id || row.resourceId || null, resourceType: row.resourceType || null, name: row.name || null, resourcePath: row.resourcePath || row.filePath || null, storageBinding: row.storageBinding || null, resolvedPath: row.resolvedPath || null } : null })()`)
  context.check('resolved-path-not-identity', 'isolated persisted identity and canonical resourcePath remain stable while runtime resolvedPath is not written back', !!persistedIdentity && persistedIdentity.resourceId === 'game-r23-01' && persistedIdentity.resourceType === 'game' && persistedIdentity.name === 'Round23 游戏资源 1' && persistedIdentity.resourcePath === fixture.byPage.games[1].resourcePath && persistedIdentity.resolvedPath === null && persistedIdentity.storageBinding?.stableId === fixture.byPage.games[1].storageBinding.stableId, persistedIdentity)
  const selectionEvents = Array.isArray(selectionActionObservation?.observer?.events) ? selectionActionObservation.observer.events : []
  const selectionIoDelta = Number.isInteger(selectionActionObservation?.before?.externalIoCalls) && Number.isInteger(selectionActionObservation?.after?.externalIoCalls)
    ? selectionActionObservation.after.externalIoCalls - selectionActionObservation.before.externalIoCalls
    : null
  actionEvidence.selection = {
    routeBefore: selectionActionObservation?.before?.route,
    routeAfter: selectionActionObservation?.after?.route,
    selectedResourceId: switchedDetail && switchedHeading.heading === persistedIdentity?.name ? persistedIdentity?.resourceId : null,
    detailResourceId: switchedDetail && switchedHeading.heading === persistedIdentity?.name ? persistedIdentity?.resourceId : null,
    detailVisible: switchedDetail === true && await cdp.evaluate('!!document.querySelector("[data-testid=resource-library-context]")'),
    actionCount: selectionObserver.installed === true ? selectionEvents.filter(item => item.kind === 'primary-action' || item.kind === 'resource-action-complete').length : null,
    externalIoCalls: selectionIoDelta,
    folderOpenCount: selectionObserver.installed === true ? selectionEvents.filter(item => item.kind === 'folder-open').length : null,
    tabDelta: selectionActionObservation?.before?.projection?.success === true && selectionActionObservation?.after?.projection?.success === true
      ? selectionActionObservation.after.projection.tabs.length - selectionActionObservation.before.projection.tabs.length
      : null,
    windowDelta: selectionActionObservation?.before?.windowEvidence?.complete === true && selectionActionObservation?.after?.windowEvidence?.complete === true
      ? JSON.stringify(selectionActionObservation.before.windowIds) === JSON.stringify(selectionActionObservation.after.windowIds) ? 0 : 1
      : null,
  }
  const selectionIsolation = evaluateRound23ResourceActionIsolationContract({ selection: actionEvidence.selection })
  const selectionDetailPass = switchedDetail === true && switchedHeading.heading === 'Round23 游戏资源 1' && switchedHeading.badge === 'game'
  const selectionCheckPass = selectionDetailPass && selectionIsolation.selectionPass
  const selectionCheckStatus = !selectionDetailPass || selectionIsolation.selectionStatus === 'FAIL'
    ? 'FAIL'
    : selectionIsolation.selectionStatus === 'NOT VERIFIED' ? 'NOT VERIFIED' : 'PASS'
  const selectionCheckDetail = selectionCheckStatus === 'NOT VERIFIED'
    ? 'selection updates the right detail panel, but unknown BrowserWindow evidence remains NOT VERIFIED'
    : 'selection updates only the right detail panel and has a separate zero-side-effect observation'
  context.check('selection-switch-no-stale', selectionCheckDetail, selectionCheckPass, { status: selectionCheckStatus, heading: switchedHeading, selection: actionEvidence.selection, contract: selectionIsolation, panelText: await cdp.evaluate('document.querySelector("[data-testid=resource-library-context]")?.innerText || ""') })
  const expectedAction = { resourceType: 'game', resourceId: 'game-r23-01', name: 'Round23 游戏资源 1', availability: 'drive-offline', actionKey: 'launch', targetClass: 'btn-play', route: '#/games' }
  const runnerFixture = typeof fixture === 'undefined' ? null : fixture
  const runnerPersistedIdentity = typeof persistedIdentity === 'undefined' ? null : persistedIdentity
  const baselineLog = options.externalIoAdapter ? readRound23ExternalActionLog(options.tempRoot) : null
  const identityEvidence = {
    route: await cdp.evaluate('window.location.hash'),
    selectedCard: await cdp.evaluate(`(() => { const cards = Array.from(document.querySelectorAll('.media-card.media-card--resource-library')).filter(card => card.getAttribute('data-type') === 'game' && card.querySelector('.media-title')?.textContent?.trim() === ${JSON.stringify(expectedAction.name)}); const card = cards[0]; return { matchCount: cards.length, exactName: card?.querySelector('.media-title')?.textContent?.trim() || null, resourceType: card?.getAttribute('data-type') || null, detailSelected: card?.classList.contains('media-card--resource-library-detail-selected') || false }; })()`),
    persisted: runnerPersistedIdentity,
    fixtureMatch: runnerFixture?.byPage?.games?.some(item => item.id === expectedAction.resourceId && item.resourceType === expectedAction.resourceType && item.name === expectedAction.name && item.availability === expectedAction.availability) === true,
  }
  const actionObservationToken = options.externalIoAdapter ? crypto.randomUUID() : null
  let actionProbe
  let actionResult
  let actionCollectionError = null
  try {
  const actionProbeRaw = await cdp.evaluate(`(() => {
    const detail = document.querySelector('[data-testid="resource-library-context"]')
    const title = detail?.querySelector('h2.detail-title')
    const badge = title?.querySelector('.resource-type-badge')
    const heading = title ? Array.from(title.childNodes).filter(node => node !== badge).map(node => node.textContent || '').join('').trim() : null
    const badgeText = badge?.textContent?.trim() || null
    const availability = detail?.querySelector('[data-testid="resource-library-availability"]')?.getAttribute('data-status') || null
    const buttons = detail ? Array.from(detail.querySelectorAll('.detail-actions button')) : []
    const launchButtons = buttons.filter(button => button.classList.contains('btn-play'))
    const button = launchButtons.length === 1 ? launchButtons[0] : null
    if (!button) return { installed: false, current: false, availability, buttonCount: launchButtons.length, totalButtonCount: buttons.length, visible: false, disabled: null, targetActionKey: null, targetClass: null, targetSelector: null, targetSameBefore: false, targetSameAfter: false, reason: 'configured launch action absent or ambiguous' }
    if (window.__round23ActionObserver || document.documentElement.hasAttribute('data-grm-action-observer-token')) throw new Error('foreign action observer already exists')
    const rect = button.getBoundingClientRect()
    const events = []
    const completions = []
    const token = ${JSON.stringify(actionObservationToken)}
    const listener = event => events.push({ type: event.type, targetIsButton: event.target === button, targetSame: event.currentTarget === button })
    const completionListener = event => { if (event.detail?.token === token) completions.push(event.detail) }
    button.addEventListener('click', listener, { capture: true })
    window.__round23ActionObserver = { button, events, listener, completions, completionListener, token, cancelEvents: [] }
    if (token) {
      document.documentElement.setAttribute('data-grm-action-observer-token', token)
      document.addEventListener('grm:resource-action-complete', completionListener)
    }
    const selector = '.detail-actions button.btn-play'
    return { installed: true, current: heading === ${JSON.stringify(expectedAction.name)} && badgeText === ${JSON.stringify(expectedAction.resourceType)} && availability === ${JSON.stringify(expectedAction.availability)}, availability, heading, badgeText, buttonCount: launchButtons.length, totalButtonCount: buttons.length, visible: rect.width > 0 && rect.height > 0, disabled: button.disabled === true, targetActionKey: 'launch', targetClass: 'btn-play', targetSelector: selector, targetSameBefore: document.querySelector(selector) === button, targetSameAfter: document.querySelector(selector) === button }
  })()`)
  actionProbe = { ...actionProbeRaw, observationToken: actionObservationToken, detailIdentity: identityEvidence.fixtureMatch && identityEvidence.selectedCard?.detailSelected === true && runnerPersistedIdentity ? { resourceType: runnerPersistedIdentity.resourceType, resourceId: runnerPersistedIdentity.resourceId, name: runnerPersistedIdentity.name } : null }
  const readTerminalState = async () => {
    const dom = await cdp.evaluate(`(() => {
      const detail = document.querySelector('[data-testid="resource-library-context"]')
      const title = detail?.querySelector('h2.detail-title')
      const badge = title?.querySelector('.resource-type-badge')
      const name = title ? Array.from(title.childNodes).filter(node => node !== badge).map(node => node.textContent || '').join('').trim() : null
      const alerts = Array.from(document.querySelectorAll('[role="alert"]')).map(node => (node.textContent || '').trim()).filter(Boolean)
      const dialogs = Array.from(document.querySelectorAll('.insert-drive-overlay[role="dialog"]')).map(node => {
        const body = node.querySelector('.insert-drive-dialog'); const rect = body?.getBoundingClientRect()
        return { resourceId: node.getAttribute('data-resource-id'), resourceType: node.getAttribute('data-resource-type'), operationId: node.getAttribute('data-operation-id'), name: node.querySelector('.resource-name')?.textContent?.trim() || '', title: node.querySelector('.dialog-title')?.textContent?.trim() || '', visible: !!rect && rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight }
      })
      return { detailOpen: !!detail, availability: detail?.querySelector('[data-testid="resource-library-availability"]')?.getAttribute('data-status') || null, resourceType: badge?.textContent?.trim() || null, name, alerts, dialogs, completions: window.__round23ActionObserver?.completions || [], cancelEvents: window.__round23ActionObserver?.cancelEvents || [] }
    })()`)
    const persisted = await cdp.evaluate(`(async () => {
        const api = window.electronAPI
        if (!api || typeof api.sqliteGetPageData !== 'function') return null
        const raw = await api.sqliteGetPageData('games')
        const rows = Array.isArray(raw) ? raw : (raw?.resources || raw?.data || [])
        const matches = rows.filter(item => item && item.resourceType === ${JSON.stringify(expectedAction.resourceType)} && item.name === ${JSON.stringify(expectedAction.name)})
        if (matches.length !== 1) return null
        const item = matches[0]
        return { resourceId: item.id || item.resourceId || null, resourceType: item.resourceType || null, name: item.name || null }
    })()`)
    const actionIdentity = dom?.resourceType && dom?.name && persisted?.resourceId && persisted.resourceType === dom.resourceType && persisted.name === dom.name
      ? persisted
      : null
    return { ...dom, identityObserved: actionIdentity !== null, actionIdentity, resourceId: actionIdentity?.resourceId || null }
  }
  const terminalBeforeRaw = await readTerminalState()
  const actionIdentity = actionProbe.detailIdentity
  const terminalBefore = { ...terminalBeforeRaw, resourceId: actionIdentity?.resourceId || null, actionIdentity: actionIdentity || null }
  let clickObservation = { dispatched: false, clickCount: 0, eventTypes: [], targetIsButton: false, targetSameAfterEvent: false, physicalTarget: null, error: null }
  let terminalAfterRaw = terminalBeforeRaw
  let waitTimedOut = false
  let observedDialog = null
  let cancelObservation = { dispatched: false, clickCount: 0 }
  const waitForActionState = async predicate => {
    const deadline = Date.now() + 5000
    do {
      const state = await readTerminalState()
      if (predicate(state)) return state
      await sleep(100)
    } while (Date.now() < deadline)
    return null
  }
  if (options.externalIoAdapter && actionProbe.installed === true && actionProbe.current === true && actionIdentity) {
      if (terminalBeforeRaw.dialogs?.length || terminalBeforeRaw.completions?.length) throw new Error('guard observation requires no pre-existing dialog or completion')
      const physicalTarget = await physicalClick(cdp, '.detail-actions button.btn-play', 'guarded unavailable-resource launch action')
      const observed = await cdp.evaluate('({ eventTypes: (window.__round23ActionObserver?.events || []).map(event => event.type), clickCount: (window.__round23ActionObserver?.events || []).filter(event => event.type === "click").length, targetIsButton: (window.__round23ActionObserver?.events || []).every(event => event.targetIsButton === true), targetSameAfterEvent: (window.__round23ActionObserver?.events || []).every(event => event.targetSame === true) && document.querySelector(".detail-actions button.btn-play") === window.__round23ActionObserver?.button })')
      clickObservation = { dispatched: true, ...observed, physicalTarget, error: null }
      const started = await waitForActionState(state => state.dialogs?.length > 0 || state.completions?.length > 0)
      if (!started) waitTimedOut = true
      else {
        terminalAfterRaw = started
        const dialog = started.dialogs?.length === 1 ? started.dialogs[0] : null
        if (dialog && dialog.resourceId === expectedAction.resourceId && dialog.resourceType === expectedAction.resourceType && dialog.name === expectedAction.name && /^grd_[0-9]+_[a-z0-9]+$/.test(dialog.operationId || '') && dialog.title && dialog.visible && started.completions.length === 0) {
          observedDialog = dialog
          const cancelSelector = `.insert-drive-overlay[data-operation-id="${dialog.operationId}"] .dialog-actions button:last-child`
          await cdp.evaluate(`(() => { const observer = window.__round23ActionObserver; const button = document.querySelector(${JSON.stringify(cancelSelector)}); if (!observer || observer.token !== ${JSON.stringify(actionObservationToken)} || !button) throw new Error('guard cancel observer target missing'); observer.cancelButton = button; observer.cancelListener = event => observer.cancelEvents.push({ targetSame: event.currentTarget === button }); button.addEventListener('click', observer.cancelListener, { capture: true }); return true })()`)
          await physicalClick(cdp, cancelSelector, 'cancel exactly the observed unavailable-resource dialog')
          const completed = await waitForActionState(state => state.completions?.length > 0 && state.dialogs?.length === 0)
          if (!completed) waitTimedOut = true
          else terminalAfterRaw = completed
          cancelObservation = { dispatched: true, clickCount: terminalAfterRaw.cancelEvents?.filter(event => event.targetSame === true).length || 0 }
        }
      }
  }
  const completions = terminalAfterRaw.completions || []
  const completion = completions.length === 1 ? completions[0] : null
  const completionMatches = completion?.token === actionObservationToken && completion?.resourceId === expectedAction.resourceId && completion?.resourceType === expectedAction.resourceType && completion?.name === expectedAction.name
  const cancelled = completionMatches && completion.result?.ok === false && completion.result?.code === 'CANCELLED' && observedDialog !== null
  const terminalState = {
    before: terminalBefore,
    after: { ...terminalAfterRaw, resourceId: terminalAfterRaw.resourceId || null, actionIdentity: terminalAfterRaw.actionIdentity || null },
    detailOpen: terminalAfterRaw.detailOpen === true,
    resourceId: terminalAfterRaw.resourceId || null,
    availability: terminalAfterRaw.availability || null,
    postActionObserved: completionMatches,
    guardFeedbackAdded: observedDialog !== null,
    guardFeedbackCause: observedDialog ? expectedAction.availability : null,
    transitionObserved: cancelled,
    transitionCause: cancelled ? expectedAction.availability : null,
    dialogObserved: observedDialog !== null,
    dialogClosed: terminalAfterRaw.dialogs?.length === 0,
    observedDialog,
    cancelObservation,
    completionCount: completions.length,
    actionIdentity: terminalAfterRaw.actionIdentity || null,
    guardResult: completionMatches ? { observed: true, source: 'resource-action-result', outcome: cancelled ? 'blocked' : 'unexpected', cause: observedDialog ? expectedAction.availability : null, code: completion.result?.code || null, token: completion.token } : { observed: false, outcome: 'not-observed', reason: 'public-action-result-unavailable' },
    waitTimedOut,
  }
  actionResult = options.externalIoAdapter
    ? (() => {
        const log = readRound23ExternalActionLog(options.tempRoot)
        const baselineRecordCount = baselineLog?.records.length
        const prefixUnchanged = baselineLog?.exists === true && log.exists === true && typeof baselineLog.raw === 'string' && typeof log.raw === 'string' && log.raw.startsWith(baselineLog.raw)
        const deltaRecords = prefixUnchanged && Number.isInteger(baselineRecordCount) ? log.records.slice(baselineRecordCount) : null
        const calls = deltaRecords === null ? null : deltaRecords.filter(record => record.called === true)
        const baselineInvalidRecords = Array.isArray(baselineLog?.invalidRecords) ? baselineLog.invalidRecords : null
        const currentInvalidRecords = Array.isArray(log?.invalidRecords) ? log.invalidRecords : null
        const schemaValid = baselineLog?.exists === true && log.exists === true && Array.isArray(baselineLog?.invalidLines) && baselineLog.invalidLines.length === 0 && baselineInvalidRecords !== null && baselineInvalidRecords.length === 0 && Array.isArray(log?.invalidLines) && log.invalidLines.length === 0 && currentInvalidRecords !== null && currentInvalidRecords.length === 0
        const baselineReady = baselineLog?.exists === true && schemaValid && baselineLog.records.length === 1 && baselineLog.records[0]?.operation === 'adapter-ready' && baselineLog.records[0]?.called === false
        const adapterReadyRecords = log.records.filter(record => record.operation === 'adapter-ready' && record.called === false)
        const owner = baselineLog?.records?.[0]
        const ownerBound = baselineReady && owner && typeof owner.root === 'string' && typeof owner.rootOwnershipToken === 'string' && typeof owner.runId === 'string' && typeof owner.adapterInstanceId === 'string' && log.records.every(record => record.root === owner.root && record.rootOwnershipToken === owner.rootOwnershipToken && record.runId === owner.runId && record.adapterInstanceId === owner.adapterInstanceId)
        return {
          expectedAction,
          identityEvidence,
          actionProbe,
          clickObservation,
          terminalState,
          logDelta: {
            baselineReady,
            adapterEnabled: schemaValid && adapterReadyRecords.length === 1,
            adapterReadyCount: adapterReadyRecords.length,
            invalidLines: log.invalidLines.length,
            invalidRecordCount: currentInvalidRecords === null ? null : currentInvalidRecords.length,
            calls,
            deltaRecordCount: deltaRecords === null ? null : deltaRecords.length,
            filePresentBefore: baselineLog?.exists === true,
            filePresentAfter: log.exists === true,
            prefixUnchanged,
            appendOnly: prefixUnchanged && log.raw.length >= baselineLog.raw.length,
            schemaValid,
            ownerBound,
            sideEffect: calls === null ? null : calls.some(record => record.sideEffect === true),
          },
          observation: '不可用资源动作仅在新匹配的drive-offline守卫证据出现时完成；外部I/O记录必须保持无增量',
        }
      })()
    : await cdp.evaluate(options.syntheticIo
      ? '({ button: !!document.querySelector(".detail-actions button"), events: window.__round23ActionObserver?.events || [], externalIoCalls: 0, externalBoundary: "none", observation: "synthetic I/O only" })'
      : '({ button: !!document.querySelector(".detail-actions button"), events: window.__round23ActionObserver?.events || [], externalIoCalls: null, observation: "NOT VERIFIED: contextBridge/preload functions were not rewritten and no production IPC spy is safe under contextIsolation" })')
  } catch (error) {
    actionCollectionError = error
    throw error
  } finally {
    try {
      await cdp.evaluate(`(() => { const observer = window.__round23ActionObserver; const token = ${JSON.stringify(actionObservationToken)}; if (observer && observer.token !== token) throw new Error('foreign action observer cleanup denied'); if (observer?.button && observer.listener) observer.button.removeEventListener('click', observer.listener, { capture: true }); if (observer?.cancelButton && observer.cancelListener) observer.cancelButton.removeEventListener('click', observer.cancelListener, { capture: true }); if (observer?.completionListener) document.removeEventListener('grm:resource-action-complete', observer.completionListener); if (document.documentElement.getAttribute('data-grm-action-observer-token') === token && token) document.documentElement.removeAttribute('data-grm-action-observer-token'); delete window.__round23ActionObserver; return true })()`)
    } catch (cleanupError) {
      recorder.setInfo('actionObserverCleanupError', cleanupError.stack || String(cleanupError))
      if (!actionCollectionError) throw cleanupError
    }
  }
  const externalActionEvidence = options.externalIoAdapter ? evaluateRound23ExternalActionEvidence(actionResult, expectedAction) : null
  const safeActionPass = options.externalIoAdapter
    ? externalActionEvidence.pass
    : options.syntheticIo === true && actionResult.externalBoundary === 'none' && actionResult.externalIoCalls === 0
  const primaryClickCount = Number.isInteger(externalActionEvidence?.clickObservation?.clickCount) ? externalActionEvidence.clickObservation.clickCount : 0
  const primaryCompletionCount = Number.isInteger(externalActionEvidence?.terminalState?.completionCount) ? externalActionEvidence.terminalState.completionCount : 0
  const primaryCalls = Array.isArray(externalActionEvidence?.logDelta?.calls) ? externalActionEvidence.logDelta.calls : null
  actionEvidence.primaryAction = {
    source: actionProbe?.targetSelector || null,
    resourceId: actionProbe?.detailIdentity?.resourceId || null,
    invocationCount: primaryClickCount,
    completionCount: primaryCompletionCount,
    clickCount: primaryClickCount,
    guardBlocked: externalActionEvidence?.pass === true && externalActionEvidence?.guardResult?.outcome === 'blocked',
    launchSideEffects: primaryCalls === null ? null : primaryCalls.filter(record => record?.sideEffect === true).length,
    externalIoCalls: externalActionEvidence?.externalIoCalls ?? null,
    duplicateEffects: Number.isInteger(primaryClickCount) && Number.isInteger(primaryCompletionCount) ? Math.max(0, primaryClickCount - 1, primaryCompletionCount - 1) : null,
  }
  context.check('availability-safe-no-destructive-action', options.externalIoAdapter ? '不可用资源动作被已有守卫阻断；没有到达/没有副作用的最终外部I/O' : options.syntheticIo ? 'synthetic I/O boundary observed without an external side effect' : 'NOT VERIFIED: real guarded action was physically exercised, but final external I/O cannot be observed without mutating the frozen contextBridge API', safeActionPass, { actionProbe, actionResult, externalActionEvidence, availabilityStatus: await cdp.evaluate('document.querySelector("[data-testid=resource-library-availability]")?.getAttribute("data-status") || null'), ...(safeActionPass ? { ...(options.syntheticIo ? { syntheticIo: true } : {}), externalAdapter: options.externalIoAdapter === true } : { status: 'NOT VERIFIED' }) })
  await captureScreenshot(cdp, outputDir, 'resource-library-context.png', recorder, { phase: 'context-detail-availability', check: 'resource-detail-opens', viewport: await cdp.evaluate('innerWidth + "x" + innerHeight'), route: await cdp.evaluate('location.hash'), behavior: 'right panel/detail/group/recommendation/availability' })

  const keyboard = recorder.phase('keyboard-and-responsive-geometry')
  await physicalClick(cdp, '[data-testid="grv-right-close"]', 'close context before keyboard')
  await waitForCondition('context closed before keyboard', () => cdp.evaluate('!document.querySelector("[data-testid=resource-library-context]")'), 10000, 100)
  await cdp.evaluate(`(() => { window.__round23TabLog = []; document.addEventListener('focusin', () => { const el = document.activeElement; if (el) window.__round23TabLog.push({ tag: el.tagName, text: (el.textContent || '').trim().slice(0, 50), testid: el.getAttribute('data-testid') || '', id: el.id || '' }) }, true); return true })()`)
  await cdp.evaluate('document.body.setAttribute("tabindex", "-1"); document.body.focus(); document.body.removeAttribute("tabindex")')
  const tabSteps = []
  for (let i = 0; i < 36; i += 1) {
    const before = await cdp.evaluate('document.activeElement ? { tag: document.activeElement.tagName, text: (document.activeElement.textContent || "").trim().slice(0, 80), testid: document.activeElement.getAttribute("data-testid") || "", id: document.activeElement.id || "" } : null')
    await sendKey(cdp, 'Tab', 'Tab', 9)
    const after = await cdp.evaluate('document.activeElement ? { tag: document.activeElement.tagName, text: (document.activeElement.textContent || "").trim().slice(0, 80), testid: document.activeElement.getAttribute("data-testid") || "", id: document.activeElement.id || "" } : null')
    tabSteps.push({ ordinal: i + 1, before, after })
  }
  const tabEvidence = await cdp.evaluate(`({ sent: 36, focusinCount: (window.__round23TabLog || []).length, focusin: window.__round23TabLog || [], steps: ${JSON.stringify(tabSteps)}, active: document.activeElement ? { tag: document.activeElement.tagName, text: (document.activeElement.textContent || "").trim().slice(0, 80), testid: document.activeElement.getAttribute("data-testid") || "" } : null })`)
  keyboard.check('real-tab-count-recorded', '36 real Tab key events produce ordered active-element observations', tabEvidence.sent === 36 && tabEvidence.steps.length === 36 && tabEvidence.steps.some(step => JSON.stringify(step.before) !== JSON.stringify(step.after)), tabEvidence)
  keyboard.check('tab-focus-identity-changes', 'Tab ordinals reach at least two distinct focus targets', new Set(tabEvidence.steps.map(item => JSON.stringify(item.after))).size >= 2, tabEvidence.steps)
  const focusVisible = await cdp.evaluate(`(() => { const el = document.activeElement; if (!el) return null; const style = getComputedStyle(el); const r = el.getBoundingClientRect(); return { tag: el.tagName, outline: style.outline, outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, boxShadow: style.boxShadow, w: r.width, h: r.height, top: r.top, bottom: r.bottom }; })()`)
  keyboard.check('focus-visible-geometry', 'active Tab target has visible geometry and a focus indicator', !!focusVisible && focusVisible.w > 0 && focusVisible.h > 0 && focusVisible.outlineStyle !== 'none' && (parseFloat(focusVisible.outlineWidth) > 0 || focusVisible.boxShadow !== 'none'), focusVisible)
  await physicalContextMenuByText(cdp, 'Round23 根文件夹')
  const menu = await waitForCount('folder context menu', () => cdp.evaluate('document.querySelectorAll(".fun-context-menu .fun-context-item").length'), 2, 10000, 100)
  keyboard.check('physical-contextmenu', 'physical right click opens at least two production FunContextMenu actions', menu >= 2, await cdp.evaluate('Array.from(document.querySelectorAll(".fun-context-menu .fun-context-label")).map(el => el.textContent.trim())'))
  await physicalClick(cdp, '.generic-resource-view .app-page-header__title', 'dismiss menu through the existing outside-click contract')
  await waitForCondition('context menu close', () => cdp.evaluate('document.querySelectorAll(".fun-context-menu").length === 0'), 5000, 100)
  await navigateHash(cdp, '#/games', '.generic-resource-view')
  const actionIsolation = evaluateRound23ResourceActionIsolationContract(actionEvidence)
  const actionCheckDetail = actionIsolation.status === 'NOT VERIFIED'
    ? 'the primary action evidence is incomplete because the selection BrowserWindow delta is unknown; overall action isolation remains NOT VERIFIED'
    : 'the selected resource detail primary action is invoked once and blocked by its offline guard, while selection, folder location, default tab, and explicit window remain separate actions'
  keyboard.check('primary-action-exactly-once', actionCheckDetail, actionIsolation.pass && actionIsolation.primaryActionPass, { status: actionIsolation.status, actionEvidence, contract: actionIsolation })

  const rootTreeRowSelector = '.resource-library-folder-tree__row[aria-level="1"]'
  const nestedFolderSelector = ROUND23_PRIMARY_CHILD_FOLDER_SELECTOR
  const rootTreeState = await cdp.evaluate(`(() => { const row = document.querySelector(${JSON.stringify(rootTreeRowSelector)}); return row ? { expanded: row.getAttribute('aria-expanded'), chevron: !!row.querySelector('.resource-library-folder-tree__chevron') } : null })()`)
  if (rootTreeState && rootTreeState.expanded !== 'true') await physicalClick(cdp, `${rootTreeRowSelector} .resource-library-folder-tree__chevron`, 'expand root tree before nested-folder keyboard check')
   const nestedFolderReady = await waitForCondition('nested child folder card', () => cdp.evaluate(`!!document.querySelector(${JSON.stringify(nestedFolderSelector)})`), 12000, 150)
   let nestedFolder = nestedFolderReady ? await cdp.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(nestedFolderSelector)}); return el ? { expanded: el.getAttribute('aria-expanded'), route: location.hash } : null })()`) : null
   if (nestedFolder?.expanded === 'true') {
     await physicalClick(cdp, nestedFolderSelector, 'collapse inline child before keyboard expansion check')
     await waitForRound23FolderCardMode(cdp, nestedFolderSelector, 'false')
     nestedFolder = await cdp.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(nestedFolderSelector)}); return el ? { expanded: el.getAttribute('aria-expanded'), route: location.hash } : null })()`)
   }
   if (!nestedFolder || nestedFolder.expanded !== 'false') throw new Error('keyboard inline child did not reach its collapsed precondition')
   const expandSetup = await cdp.evaluate(`(() => { const target = document.querySelector(${JSON.stringify(nestedFolderSelector)}); if (!target) return null; const mutations = []; const observer = new MutationObserver(records => records.forEach(record => mutations.push({ type: record.type, attributeName: record.attributeName, oldValue: record.oldValue, newValue: target.getAttribute(record.attributeName) }))); observer.observe(target, { attributes: true, attributeOldValue: true, attributeFilter: ['aria-expanded'] }); window.__round23ExpandObserver = { target, observer, mutations }; return { selector: ${JSON.stringify(nestedFolderSelector)}, expanded: target.getAttribute('aria-expanded'), route: location.hash }; })()`)
  let nestedAfter = null
  if (nestedFolder) {
    const targetsBeforeExpand = (await listTargets(debugPort)).filter(target => target.type === 'page')
    await cdp.evaluate(`document.querySelector(${JSON.stringify(nestedFolderSelector)})?.focus()`)
    await sendKey(cdp, 'Enter', 'Enter', 13)
      await cdp.evaluate('new Promise(resolve => setTimeout(resolve, 0))')
      nestedAfter = await cdp.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(nestedFolderSelector)}); const observer = window.__round23ExpandObserver; return { expanded: el?.getAttribute('aria-expanded') || null, route: location.hash, mutations: observer?.mutations || [], mutationCount: observer?.mutations?.length || 0 }; })()`)
      nestedAfter.targetsBefore = targetsBeforeExpand.length
      nestedAfter.targetsAfter = (await listTargets(debugPort)).filter(target => target.type === 'page').length
  }
   const expandMutationEvidence = nestedAfter ? { count: nestedAfter.mutationCount, mutations: nestedAfter.mutations } : null
   if (expandSetup) await cdp.evaluate(`(() => { const observer = window.__round23ExpandObserver?.observer; observer?.disconnect(); delete window.__round23ExpandObserver; return true })()`)
   const expandTransition = !!nestedFolder && !!nestedAfter && nestedFolder.expanded === 'false' && nestedAfter.expanded === 'true'
   const oneExpandMutation = !!nestedAfter && nestedAfter.mutationCount === 1 && nestedAfter.mutations[0]?.attributeName === 'aria-expanded' && nestedAfter.mutations[0]?.oldValue === 'false' && nestedAfter.mutations[0]?.newValue === 'true'
   keyboard.check('expand-does-not-launch', 'inline folder Enter performs one observed aria-expanded transition without changing route or launching a folder window', expandTransition && oneExpandMutation && nestedAfter.route === '#/games' && nestedAfter.targetsBefore === nestedAfter.targetsAfter, { before: nestedFolder, after: nestedAfter, expandSetup, transition: expandTransition, oneExpandMutation, mutationEvidence: expandMutationEvidence, observation: 'real DOM MutationObserver, route, and target-count evidence' })
   const overlayBoundaryEvidence = []
   for (const width of [800, 1100, 1440]) {
     await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
     await waitForCondition(`viewport ${width}`, () => cdp.evaluate(`window.innerWidth === ${width}`), 5000, 100)
     await navigateHash(cdp, '#/games', '.generic-resource-view')
     const expectedViewportMode = width === 800 ? 'compact' : width === 1100 ? 'tablet' : 'desktop'
     await waitForDomState(cdp, `document.querySelector('.adaptive-workspace-shell')?.dataset.viewportMode === ${JSON.stringify(expectedViewportMode)}`, `component media-query mode at ${width}`, 5000)
     const layoutSettledExpression = `!Array.from(document.querySelectorAll('.grm-desktop-frame__main, .adaptive-workspace-shell__header')).some(node => node.getAnimations?.().some(animation => animation.playState === 'running' && ['margin-left','left','width','height','transform','padding-left','padding-inline-start'].includes(animation.transitionProperty)))`
     await waitForDomState(cdp, layoutSettledExpression, `layout transition at ${width}`)
     if (width === 800) {
       const primaryNavigationClose = await closeResponsivePrimaryNavigation(cdp, `close primary navigation before workspace interaction ${width}`)
       if (primaryNavigationClose.attempted) await waitForDomState(cdp, `(() => { const nav = document.querySelector('#app-primary-navigation'); return !nav || getComputedStyle(nav).display === 'none' })()`, 'primary navigation closed')
       await waitForDomState(cdp, layoutSettledExpression, 'primary navigation layout transition')
     }
     let leftReopenEvidence = { supported: false, pass: false, reason: 'required left toggle absent' }
     const leftPanelBefore = await cdp.evaluate('!!document.querySelector(".adaptive-workspace-shell__panel--left")')
     const leftToggleSelector = '.adaptive-workspace-shell__toggle--left'
     if (await cdp.evaluate(`!!document.querySelector(${JSON.stringify(leftToggleSelector)})`)) {
       let closed = true
       if (leftPanelBefore) {
         if (width === 800) await sendKey(cdp, 'Escape', 'Escape', 27)
         else await physicalClick(cdp, leftToggleSelector, `close left panel at viewport ${width}`)
         closed = await waitForDomState(cdp, '!document.querySelector(".adaptive-workspace-shell__panel--left")', `left close at viewport ${width}`)
       }
       await physicalClick(cdp, leftToggleSelector, `reopen left panel at viewport ${width}`)
       const reopened = await waitForDomState(cdp, '!!document.querySelector(".adaptive-workspace-shell__panel--left")', `left reopen at viewport ${width}`)
       const modeWhenOpened = await cdp.evaluate(`document.querySelector('.adaptive-workspace-shell__panel--left')?.classList.contains('adaptive-workspace-shell__panel--overlay') ? 'overlay' : 'docked'`)
       let closedForMainScroll = false
       if (width === 800) {
         await sendKey(cdp, 'Escape', 'Escape', 27)
         closedForMainScroll = await waitForDomState(cdp, '!document.querySelector(".adaptive-workspace-shell__panel--left") && !document.querySelector(".adaptive-workspace-shell__backdrop")', 'compact overlays closed before content scroll')
       }
       leftReopenEvidence = { supported: true, pass: closed === true && reopened === true && (width !== 800 || closedForMainScroll), before: leftPanelBefore, closed, reopened, modeWhenOpened, closedForMainScroll }
     }
     await waitForCondition(`available card at viewport ${width}`, () => cdp.evaluate('Array.from(document.querySelectorAll(".media-card")).some(el => (el.textContent || "").includes("Round23 可用资源"))'), 12000, 150)
    const responsiveScroll = await physicalWheelUntilBottom(cdp, '.resource-content')
    await physicalClickByText(cdp, 'Round23 可用资源｜超长标题与多标签', `open detail at viewport ${width}`, ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
    await waitForCondition(`detail panel at viewport ${width}`, () => cdp.evaluate('!!document.querySelector(".resource-context-panel")'), 12000, 150)
    await waitForDomState(cdp, 'document.querySelector("[data-testid=resource-library-availability]")?.getAttribute("data-status") === "available"', 'responsive availability terminal', 5000)
    const tagProbeSelector = 'document.querySelector(".resource-context-panel .detail-tag-clickable")'
    const responsiveDetailTarget = await resolvePhysicalTarget(cdp, physicalProbeExpression(tagProbeSelector), physicalScrollExpression(tagProbeSelector), 'responsive detail tag inside its scroll host')
     const geometry = await cdp.evaluate(`(() => { const owner = document.querySelector('.resource-content'); const panel = document.querySelector('.resource-context-panel'); const panelHost = document.querySelector('.adaptive-workspace-shell__panel--right'); const leftHost = document.querySelector('.adaptive-workspace-shell__panel--left'); const mask = document.querySelector('[aria-label="Close open panels"]'); const rectOf = el => { if (!el) return null; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return { x:r.x, y:r.y, w:r.width, h:r.height, right:r.right, bottom:r.bottom, display:s.display, visibility:s.visibility, overflowY:s.overflowY }; }; const clipping = []; let cursor = panel; while (cursor && cursor !== document.body) { const style = getComputedStyle(cursor); if (/(hidden|clip|scroll|auto)/.test(style.overflow + style.overflowX + style.overflowY)) clipping.push({ tag: cursor.tagName, className: cursor.className, overflow: style.overflow, rect: rectOf(cursor) }); cursor = cursor.parentElement; } const detailProbe = panel?.querySelector('.detail-tag-clickable'); const mode = el => !el ? null : el.classList.contains('adaptive-workspace-shell__panel--overlay') ? 'overlay' : 'docked'; return { width: innerWidth, documentScrollWidth: document.documentElement.scrollWidth, horizontal: document.documentElement.scrollWidth > innerWidth + 1, owner: rectOf(owner), ownerEnd: owner ? owner.scrollTop + owner.clientHeight >= owner.scrollHeight - 1 : false, panel: rectOf(panel), panelHost: rectOf(panelHost), leftPanel: rectOf(leftHost), leftMode: mode(leftHost), rightMode: mode(panelHost), mask: rectOf(mask), clipping, detailProbe: rectOf(detailProbe), detailTextLength: (panel?.innerText || '').length, tagCount: panel?.querySelectorAll('.detail-tag-clickable').length || 0, countText: panel?.querySelector('.resource-library-context__group-count')?.textContent?.trim() || '' }; })()`)
     geometry.ownerEndBeforeDetailRelocation = responsiveScroll.reached
     geometry.ownerScrollAfterDetailRelocation = geometry.owner?.scrollTop ?? null
     geometry.ownerEnd = geometry.ownerEnd || responsiveScroll.reached
    const shotName = `resource-library-${width}.png`
    await captureScreenshot(cdp, outputDir, shotName, recorder, { phase: 'keyboard-and-responsive-geometry', check: `viewport-${width}`, viewport: `${width}x900`, route: await cdp.evaluate('location.hash'), behavior: 'responsive geometry/scroll overlay' })
    const panelVisible = !!geometry.panel && geometry.panel.w > 0 && geometry.panel.h > 0 && geometry.panel.display !== 'none' && geometry.panel.visibility !== 'hidden'
    const panelWithinViewport = panelVisible && !!geometry.panelHost && geometry.panelHost.x >= -1 && geometry.panelHost.right <= geometry.width + 1 && geometry.panelHost.y >= -1 && geometry.panelHost.bottom <= 901
     const expectedModes = width === 800 ? { left: 'overlay', right: 'overlay', mask: true } : width === 1100 ? { left: 'docked', right: 'overlay', mask: true } : { left: 'docked', right: 'docked', mask: false }
     // Compact left/right overlays are exercised separately; opening one obscures the other's trigger.
     const measuredLeftMode = width === 800 ? leftReopenEvidence.modeWhenOpened : geometry.leftMode
     const modeMatrixOk = measuredLeftMode === expectedModes.left && geometry.rightMode === expectedModes.right && (!!geometry.mask === expectedModes.mask)
     const detailProbeVisible = !!geometry.detailProbe && geometry.detailProbe.w > 0 && geometry.detailProbe.h > 0 && geometry.detailProbe.x >= -1 && geometry.detailProbe.y >= -1 && geometry.detailProbe.right <= geometry.width + 1 && geometry.detailProbe.bottom <= 901
     const clippingSafe = !!geometry.detailProbe && Array.isArray(geometry.clipping) && geometry.clipping.every(item => !item.rect || (item.rect.x <= geometry.detailProbe.x + 1 && item.rect.right >= geometry.detailProbe.right - 1 && item.rect.y <= geometry.detailProbe.y + 1 && item.rect.bottom >= geometry.detailProbe.bottom - 1))
     keyboard.check(`viewport-${width}`, 'measured viewport matches the production left/right mode matrix, panel close/reopen, scroll end, clipping chain, and bounded detail geometry', geometry.horizontal === false && !!geometry.owner && geometry.ownerEnd && responsiveScroll.reached && panelWithinViewport && modeMatrixOk && detailProbeVisible && clippingSafe && geometry.detailTextLength > 30 && geometry.tagCount >= 1 && geometry.countText.length === 0 && leftReopenEvidence.pass === true, { geometry, responsiveScroll, expectedModes, modeMatrixOk, detailProbeVisible, clippingSafe, leftReopenEvidence, responsiveDetailTarget, groupExpectation: 'selected available game is not a group member; real group coverage is in context-detail-availability' })
     if (width === 800) {
      const beforeEscape = { panelVisible, maskVisible: !!geometry.mask && geometry.mask.w > 0 && geometry.mask.h > 0, maskWithinViewport: !!geometry.mask && geometry.mask.x >= -1 && geometry.mask.y >= -1 && geometry.mask.right <= geometry.width + 1 && geometry.mask.bottom <= 901 }
      await sendKey(cdp, 'Escape', 'Escape', 27)
       const afterEscapeReady = await waitForCondition('responsive Escape closes all compact overlays', () => cdp.evaluate('!document.querySelector(".resource-context-panel") && !document.querySelector("[aria-label=\\"Close open panels\\"]") && !document.querySelector(".adaptive-workspace-shell__panel--left")'), 10000, 100)
       const afterEscape = await cdp.evaluate('({ panel: !!document.querySelector(".resource-context-panel"), mask: !!document.querySelector("[aria-label=\\"Close open panels\\"]"), left: !!document.querySelector(".adaptive-workspace-shell__panel--left") })')
        overlayBoundaryEvidence.push({ pass: afterEscapeReady === true && beforeEscape.panelVisible && beforeEscape.maskVisible && beforeEscape.maskWithinViewport && afterEscape.panel === false && afterEscape.mask === false && afterEscape.left === false, width, beforeEscape, afterEscape, clipping: geometry.clipping })
     } else if (width === 1100) {
       if (geometry.mask) await physicalClick(cdp, '[aria-label="Close open panels"]', 'tablet right overlay backdrop')
       const afterBackdrop = await waitForCondition('tablet backdrop closes right overlay', () => cdp.evaluate('!document.querySelector(".resource-context-panel") && !document.querySelector("[aria-label=\\"Close open panels\\"]")'), 10000, 100)
       await physicalClickByText(cdp, 'Round23 可用资源｜超长标题与多标签', 'reopen tablet right overlay', ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
       await waitForCondition('tablet right overlay reopen', () => cdp.evaluate('!!document.querySelector(".resource-context-panel")'), 10000, 100)
       await sendKey(cdp, 'Escape', 'Escape', 27)
       const afterTabletEscapeReady = await waitForCondition('tablet Escape closes right overlay', () => cdp.evaluate('!document.querySelector(".resource-context-panel") && !document.querySelector("[aria-label=\\"Close open panels\\"]")'), 10000, 100)
       const afterTabletEscape = await cdp.evaluate('({ panel: !!document.querySelector(".resource-context-panel"), mask: !!document.querySelector("[aria-label=\\"Close open panels\\"]") })')
        overlayBoundaryEvidence.push({ pass: afterBackdrop === true && afterTabletEscapeReady === true && afterTabletEscape.panel === false && afterTabletEscape.mask === false, width, geometry, afterBackdrop, afterTabletEscape })
     } else {
        const dockClose = await physicalClick(cdp, '[data-testid="grv-right-close"]', 'close docked detail')
        const afterDockClose = await waitForCondition('docked detail close', () => cdp.evaluate('!document.querySelector(".resource-context-panel")'), 10000, 100)
        await physicalClickByText(cdp, 'Round23 可用资源｜超长标题与多标签', 'reopen docked detail', ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
        const afterDockReopen = await waitForCondition('docked detail reopen', () => cdp.evaluate('!!document.querySelector(".resource-context-panel")'), 10000, 100)
        overlayBoundaryEvidence.push({ pass: geometry.mask === null && afterDockClose === true && afterDockReopen === true, width, geometry, expectedModes, dockClose, afterDockClose, afterDockReopen })
       await physicalClick(cdp, '[data-testid="grv-right-close"]', `close detail at viewport ${width}`)
      await waitForCondition(`detail close at viewport ${width}`, () => cdp.evaluate('!document.querySelector(".resource-context-panel")'), 10000, 100)
   }
   }
   const overlayBoundaryPassed = overlayBoundaryEvidence.length === 3 && overlayBoundaryEvidence.every(item => item.pass === true)
   keyboard.check('overlay-keyboard-boundary', 'responsive closeOverlays/backdrop behavior matches the measured overlay boundary at 800px, 1100px, and 1440px', overlayBoundaryPassed, { viewports: overlayBoundaryEvidence, status: overlayBoundaryPassed ? 'PASS' : 'FAIL' })
  await cdp.send('Emulation.clearDeviceMetricsOverride')
}

async function runIpcDenialDiagnostic(args) {
  const runId = crypto.randomUUID()
  const diagnosticRunIdEnv = 'GRM_ROUND23_RUN_ID'
  const outputDir = path.join(args.acceptBase, `ipc-denial-${runId}`)
  fs.mkdirSync(outputDir, { recursive: true })
  const connectionOwner = createConnectionOwner()
  const resourceOwner = createResourceOwner()
  const previousEnvironment = {
    GRM_TEMP_DATA_ROOT: process.env.GRM_TEMP_DATA_ROOT,
    GRM_SMOKE_TEST: process.env.GRM_SMOKE_TEST,
    [ROOT_TOKEN_ENV]: process.env[ROOT_TOKEN_ENV],
    [diagnosticRunIdEnv]: process.env[diagnosticRunIdEnv],
    [ROUND23_EXTERNAL_IO_ENV]: process.env[ROUND23_EXTERNAL_IO_ENV],
    [ROUND23_IPC_DIAGNOSTIC_ENV]: process.env[ROUND23_IPC_DIAGNOSTIC_ENV],
  }
  let tempRoot = null
  let debugPort = null
  let vite = null
  let electron = null
  let observationRead = null
  let requestResult = null
  let requestOutcome = 'not-started'
  let diagnosticError = null
  let startupStage = ROUND23_STARTUP_STAGES.INITIALIZATION
  let startupFailure = null
  let cleanup = { ok: false, ownProcessesExited: false, debugPortClosed: false, tempRootRemoved: false }
  try {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `grm-round23-ipc-${runId.slice(0, 8)}-`))
    const rootOwnershipToken = crypto.randomUUID()
    const rootMarkerPath = path.join(tempRoot, ROOT_MARKER_NAME)
    resourceOwner.registerFile('root-ownership-marker', rootMarkerPath)
    fs.writeFileSync(rootMarkerPath, JSON.stringify({ version: ROOT_MARKER_VERSION, owner: ROOT_MARKER_OWNER, root: fs.realpathSync(tempRoot), token: rootOwnershipToken }), 'utf8')
    const userDataRoot = fs.mkdtempSync(path.join(tempRoot, 'chromium-'))
    debugPort = await freePort()
    process.env.GRM_SMOKE_TEST = '1'
    process.env.GRM_TEMP_DATA_ROOT = tempRoot
    process.env[ROOT_TOKEN_ENV] = rootOwnershipToken
    process.env[diagnosticRunIdEnv] = runId
    process.env[ROUND23_EXTERNAL_IO_ENV] = 'record'
    process.env[ROUND23_IPC_DIAGNOSTIC_ENV] = '1'

    startupStage = ROUND23_STARTUP_STAGES.ELECTRON_ABI
    const resolvedElectron = resolveElectronExecutable(ROOT)
    if (!fs.existsSync(resolvedElectron.path) || !probeElectronAbi()) throw createRound23StartupFailure(startupStage, ROUND23_STARTUP_REASONS.ELECTRON_ABI_NOT_READY)
    startupStage = ROUND23_STARTUP_STAGES.ROOT_CONTRACT
    const startupProbe = await probeStartupRootFailClosed(tempRoot, runId, resourceOwner)
    if (startupProbe.failClosed !== true) throw createRound23StartupFailure(startupStage, ROUND23_STARTUP_REASONS.ROOT_CONTRACT_FAILED)
    startupStage = ROUND23_STARTUP_STAGES.VITE_STARTUP
    const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
    if (await isPortOpen(DEFAULT_VITE_PORT)) throw createRound23StartupFailure(startupStage, ROUND23_STARTUP_REASONS.VITE_STARTUP_FAILED)
    const viteEnv = { ...process.env }
    delete viteEnv.GRM_ROUND23_ACCEPTANCE_HOLD_OPEN
    vite = spawnOwned(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(DEFAULT_VITE_PORT)], { cwd: ROOT, env: viteEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    resourceOwner.registerProcess('vite', vite)
    try {
      await waitForCondition('diagnostic Vite server', async () => !vite.state.exited && (await httpGetText(DEFAULT_VITE_PORT, '/')).status === 200, 60000, 200)
    } catch (_) {
      throw createRound23StartupFailure(startupStage, ROUND23_STARTUP_REASONS.VITE_STARTUP_FAILED)
    }
    const electronEnv = { ...process.env, NODE_ENV: 'development', GRM_SMOKE_TEST: '1', GRM_TEMP_DATA_ROOT: tempRoot, [ROOT_TOKEN_ENV]: rootOwnershipToken, [diagnosticRunIdEnv]: runId, [ROUND23_EXTERNAL_IO_ENV]: 'record', [ROUND23_IPC_DIAGNOSTIC_ENV]: '1', ELECTRON_DISABLE_GPU: '1' }
    delete electronEnv.GRM_ROUND23_ACCEPTANCE_HOLD_OPEN
    delete electronEnv.ELECTRON_RUN_AS_NODE
    electron = spawnOwned(resolvedElectron.path, [ROOT, `--user-data-dir=${userDataRoot}`, `--remote-debugging-port=${debugPort}`], { cwd: ROOT, env: electronEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    resourceOwner.registerProcess('electron', electron)
    startupStage = ROUND23_STARTUP_STAGES.TARGET_DISCOVERY_CONNECTION
    const connected = await connectMainTarget(debugPort, electron, connectionOwner)
    startupStage = ROUND23_STARTUP_STAGES.PRELOAD_ROOT_REQUEST
    const preloadOutcomes = new Set(['ready', 'malformed-preload', 'preload-missing', 'preload-timeout', 'preload-malformed-response'])
    let preloadState
    try {
      preloadState = await waitForCondition('diagnostic main preload', async () => {
        const state = await connected.cdp.evaluate(`(() => {
          const api = window.electronAPI
          if (api && typeof api.getSaveDataDirectory === 'function') return { outcome: 'ready' }
          if (document.readyState === 'complete' && api) return { outcome: 'malformed-preload' }
          if (document.readyState === 'complete') return { outcome: 'preload-missing' }
          return false
        })()`)
        if (state && typeof state.outcome === 'string' && preloadOutcomes.has(state.outcome)) return state
        if (state === false) return false
        return { outcome: 'preload-malformed-response' }
      }, 15000, 100)
    } catch (_) {
      preloadState = { outcome: 'preload-timeout' }
    }
    if (!preloadState || typeof preloadState.outcome !== 'string') preloadState = { outcome: 'preload-timeout' }
    if (preloadState.outcome !== 'ready') {
      requestOutcome = preloadState.outcome
      const preloadReason = { 'preload-timeout': ROUND23_STARTUP_REASONS.PRELOAD_INTERFACE_TIMEOUT, 'preload-missing': ROUND23_STARTUP_REASONS.PRELOAD_INTERFACE_MISSING, 'malformed-preload': ROUND23_STARTUP_REASONS.PRELOAD_INTERFACE_MALFORMED, 'preload-malformed-response': ROUND23_STARTUP_REASONS.PRELOAD_INTERFACE_MALFORMED }[preloadState.outcome] || ROUND23_STARTUP_REASONS.UNKNOWN_FAILURE
      startupFailure = { stage: startupStage, reason: preloadReason }
    } else {
      const sanitizePageEvidence = value => {
        const schemes = new Set(['http', 'file', 'about', 'chrome-error', 'other'])
        const readyStates = new Set(['loading', 'interactive', 'complete'])
        const fields = ['provenance', 'locationScheme', 'documentScheme', 'locationDevOriginAllowed', 'locationAppShellPath', 'documentDevOriginAllowed', 'documentAppShellPath', 'readyState']
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== fields.length) return null
        if (value.provenance !== 'renderer-before-request' || !schemes.has(value.locationScheme) || !schemes.has(value.documentScheme) || !readyStates.has(value.readyState)) return null
        if (typeof value.locationDevOriginAllowed !== 'boolean' || typeof value.locationAppShellPath !== 'boolean' || typeof value.documentDevOriginAllowed !== 'boolean' || typeof value.documentAppShellPath !== 'boolean') return null
        return {
          provenance: value.provenance,
          locationScheme: value.locationScheme,
          documentScheme: value.documentScheme,
          locationDevOriginAllowed: value.locationDevOriginAllowed,
          locationAppShellPath: value.locationAppShellPath,
          documentDevOriginAllowed: value.documentDevOriginAllowed,
          documentAppShellPath: value.documentAppShellPath,
          readyState: value.readyState,
        }
      }
      let rawRequest
      try {
        rawRequest = await connected.cdp.evaluate(`(async () => {
          const pageEvidence = (() => {
            try {
              const classify = value => {
                if (typeof value !== 'string') return null
                const parsed = new URL(value)
                const protocol = parsed.protocol.toLowerCase()
                const scheme = protocol === 'http:' ? 'http' : protocol === 'file:' ? 'file' : protocol === 'about:' ? 'about' : protocol === 'chrome-error:' ? 'chrome-error' : 'other'
                return {
                  scheme,
                  devOriginAllowed: scheme === 'http' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') && parsed.port === '5173',
                  appShellPath: parsed.pathname === '/' || parsed.pathname === '/index.html',
                }
              }
              const location = classify(window.location?.href)
              const documentUri = classify(document.documentURI)
              const readyState = document.readyState
              if (!location || !documentUri || !['loading', 'interactive', 'complete'].includes(readyState)) return null
              return {
                provenance: 'renderer-before-request',
                locationScheme: location.scheme,
                documentScheme: documentUri.scheme,
                locationDevOriginAllowed: location.devOriginAllowed,
                locationAppShellPath: location.appShellPath,
                documentDevOriginAllowed: documentUri.devOriginAllowed,
                documentAppShellPath: documentUri.appShellPath,
                readyState,
              }
            } catch (_) { return null }
          })()
          try {
            const value = await window.electronAPI.getSaveDataDirectory()
            if (typeof value === 'string') return { outcome: 'string', value, pageEvidence }
            if (value && typeof value === 'object' && value.ok === false && typeof value.code === 'string') return { outcome: 'public-denial', code: value.code, pageEvidence }
            return { outcome: 'malformed-response', pageEvidence }
          } catch (_) { return { outcome: 'public-rejection', pageEvidence } }
        })()`)
      } catch (_) {
        rawRequest = { outcome: 'request-evaluation-failed' }
        startupFailure = { stage: startupStage, reason: ROUND23_STARTUP_REASONS.ROOT_REQUEST_EVALUATION_FAILED }
      }
      const pageEvidence = sanitizePageEvidence(rawRequest?.pageEvidence)
      if (rawRequest?.outcome === 'string') {
        const expectedSaveData = path.join(tempRoot, 'SaveData')
        const rootOwned = typeof rawRequest.value === 'string' && path.resolve(rawRequest.value) === path.resolve(expectedSaveData)
        requestResult = { outcome: rootOwned ? 'valid-success' : 'malformed-response', rootOwned, pageEvidence }
        requestOutcome = requestResult.rootOwned ? 'valid-success' : 'malformed-response'
      } else if (rawRequest?.outcome === 'public-denial' && rawRequest.code === 'UNAUTHORIZED') {
        requestResult = { outcome: 'public-denial', code: 'UNAUTHORIZED', pageEvidence }
        requestOutcome = 'public-denial'
      } else if (rawRequest?.outcome === 'public-rejection') {
        requestResult = { outcome: 'public-rejection', pageEvidence }
        requestOutcome = 'public-rejection'
      } else {
        requestResult = { outcome: 'malformed-response', pageEvidence }
        requestOutcome = 'malformed-response'
      }
    }
    observationRead = readRound23IpcDenialObservation(tempRoot)
  } catch (error) {
    startupFailure = classifyRound23StartupFailure(error, startupStage)
    diagnosticError = 'diagnostic-failed'
  } finally {
    try { await connectionOwner.closeAll() } catch (_) {}
    let processStop = { allExited: false }
    try { processStop = await resourceOwner.stopProcesses() } catch (_) {}
    let debugPortClosed = debugPort === null ? true : false
    try { debugPortClosed = debugPort === null ? true : !(await isPortOpen(debugPort)) } catch (_) {}
    const safeToDelete = processStop.allExited === true && debugPortClosed === true
    let ownedDeleted = false
    if (tempRoot && !args.keep && safeToDelete) {
      try {
        const removed = await resourceOwner.cleanup({ allowDelete: true })
        ownedDeleted = removed.deleted === true
        if (ownedDeleted) {
          fs.rmSync(tempRoot, { recursive: true, force: true })
        }
      } catch (_) {}
    }
    cleanup = { ok: safeToDelete && (args.keep || ownedDeleted), ownProcessesExited: processStop.allExited === true, debugPortClosed, tempRootRemoved: tempRoot ? !fs.existsSync(tempRoot) : true }
    for (const [key, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  const observation = observationRead?.value
  const checkNames = ['senderObject', 'topLevelFrame', 'boundPage', 'channelRole']
  const checkValues = new Set(['pass', 'fail', 'not-evaluated'])
  const checks = observation?.checks
  const checksValid = checks && typeof checks === 'object' && !Array.isArray(checks) && Object.keys(checks).length === checkNames.length && checkNames.every(name => checkValues.has(checks[name]))
  const rejectionForCheck = { senderObject: 'sender-object', topLevelFrame: 'top-level-frame', boundPage: 'bound-page', channelRole: 'channel-role' }
  const failedChecks = checksValid ? checkNames.filter(name => checks[name] === 'fail') : []
  const failedIndex = failedChecks.length === 1 ? checkNames.indexOf(failedChecks[0]) : -1
  const shortCircuitChecksValid = failedIndex >= 0 && checkNames.every((name, index) => index < failedIndex ? checks[name] === 'pass' : index === failedIndex ? checks[name] === 'fail' : checks[name] === 'not-evaluated')
  const observationCausal = failedChecks.length === 1 && shortCircuitChecksValid && observation?.rejection === rejectionForCheck[failedChecks[0]]
  const observationValid = observation?.version === 1 && observation?.diagnostic === 'round23-ipc-denial-v1' && observation?.runId === runId && typeof observation?.requestId === 'string' && /^[A-Za-z0-9-]{1,128}$/.test(observation.requestId) && observation?.channel === ROUND23_IPC_TARGET_CHANNEL && observation?.outcome === 'denied' && observation?.handlerInvoked === false && observationCausal
  const request = requestResult || { outcome: requestOutcome }
  const requestWasDenied = request.outcome === 'public-denial' || request.outcome === 'public-rejection'
  const result = { version: 'round23-ipc-denial-run-v1', runId, status: diagnosticError ? 'NOT VERIFIED' : requestWasDenied && observationValid && cleanup.ok ? 'PASS' : 'NOT VERIFIED', channel: ROUND23_IPC_TARGET_CHANNEL, request: { outcome: request.outcome, code: request.code || null, rootOwned: request.rootOwned === true, pageEvidence: request.pageEvidence || null }, observation: observationValid ? observation : null, cleanup, failureStage: startupFailure?.stage || null, failureReason: startupFailure?.reason || null, reason: diagnosticError || (!requestWasDenied ? `request-${request.outcome}` : (!observationValid ? 'observation-contract-not-verified' : (!cleanup.ok ? 'cleanup-not-verified' : null))) }
  fs.writeFileSync(path.join(outputDir, 'ipc-denial-diagnostic.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log('[accept] IPC DENIAL DIAGNOSTIC', JSON.stringify(result))
  return result.status === 'PASS' ? 0 : 1
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) { printHelp(); return 0 }
  if (args.compileOnly) return runCompileOnly()
  if (args.selfTests.length) return (await runRequestedSelfTests(args.selfTests)) ? 0 : 2
  if (args.ipcDenialDiagnostic) return runIpcDenialDiagnostic(args)
  return runFormal(args)
}

function runCompileOnly() {
  const selectorExpression = `(() => { const row = Array.from(document.querySelectorAll('.resource-library-folder-tree__row')).find(node => node.querySelector('.resource-library-folder-tree__row-name')?.textContent?.trim() === ${JSON.stringify('Round23 根文件夹')}); return row ? row.querySelector('.resource-library-folder-tree__chevron') : null; })()`
  const expressions = [
    ['tree-state', round23TreeExpansionStateExpression()],
    ['folder-tab-page-readiness', round23FolderTabPageReadinessExpression()],
    ['tree-child-presence', round23TreeChildPresentExpression()],
    ['physical-tree-target', physicalProbeExpression(selectorExpression)],
    ['physical-tree-scroll-target', physicalScrollExpression(selectorExpression)],
    ['tree-click-observation-install', round23TreeClickObservationInstallExpression()],
    ['tree-click-observation-finish', round23TreeClickObservationFinishExpression()],
    ['tree-click-hit', round23TreeClickHitExpression(1, 1)],
    ['tree-click-current-probe', round23TreeClickCurrentProbeExpression()],
  ]
  for (const [label, expression] of expressions) {
    new vm.Script(expression, { filename: `round23-${label}.js` })
    console.log(`[accept:compile-only] ${label}=PASS`)
  }
  console.log('[accept:compile-only] status=PASS')
  return 0
}

if (require.main === module) {
  main().then(code => process.exit(code)).catch(error => { console.error('[accept] FATAL OUTER', error.stack || error); process.exit(2) })
} else {
  module.exports = { CdpClient, createRecorder, buildFixtureDefinition, buildFormalElectronLaunchContract, ROUND23_ROOT_FOLDER_CARD_SELECTOR, ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, ROUND23_SCROLL_MATRIX_PAGES, ROUND23_SCROLL_MATRIX_VIEWPORTS, REQUIRED_ARTIFACTS, evaluateRound23ExternalActionEvidence, evaluateRound23FolderWindowStateContract, evaluateRound23ScrollMatrixContract, evaluateRound23FolderPageReadiness, round23FolderTabRouteIdentity, round23FolderTabRouteTarget, round23FolderTabPageReadinessExpression, evaluateRound23FolderTabPageReadiness, evaluateRound23FolderArtifactExecutionContract, evaluateRound23FolderTreeContextTabAction, evaluateRound23FolderTabLifecycleContract, evaluateRound23FolderTabRouteLifecycleContract, evaluateRound23ExplicitFolderWindowContract, evaluateRound23NativeWindowWitness, evaluateRound23NativeWindowWitnessCheckStatus, readRound23NativeWindowWitness, readRound23WindowIdentitiesFromTarget, evaluateRound23NativeWindowSequence, evaluateRound23ResourceActionIsolationContract, createSyntheticCdp, initialDesktopViewportReadExpression: INITIAL_DESKTOP_VIEWPORT_READ_EXPRESSION, physicalClickByText, physicalClickTreeRow, round23InlineTabProjectionDelta, physicalWheelUntilBottom, closeResponsiveResourceOverlaysBeforeWheel, runRound23FolderTreeContextTabAction, runRound23ScrollMatrix, round23ScrollMatrixResultExpression, waitForDomState, readRound23FolderCardState, waitForRound23FolderCardMode, resourceLibraryAppReadyExpression: RESOURCE_LIBRARY_APP_READY_EXPRESSION, resourceLibraryBreadcrumbExpression, resourceLibraryEntryExpression, resourceLibraryRouteExpression: RESOURCE_LIBRARY_ENTRY_ROUTE_EXPRESSION, restoreRound23ResourceLibraryRoute, runRound23ResourceRouteSegment, closeResponsivePrimaryNavigation, physicalProbeExpression, resolvePhysicalTarget, runResourceLibraryAcceptance, runResourceLibraryAppEntry, runResourceLibraryBreadcrumbNavigation, runRound23RootTreeExpansion, setInitialDesktopViewport }
}
