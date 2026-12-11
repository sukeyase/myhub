#!/usr/bin/env node
'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')
const { execFileSync, spawn, spawnSync } = require('node:child_process')
const zlib = require('node:zlib')

const PROJECT_ROOT = path.resolve(__dirname, '..', '..')
const OWNED_APP_ROOT = 'C:\\Users\\34036\\Documents\\Codex\\2026-09-07\\grm-electron-isolated-validation-01a07b45'
const WORKSPACES_ROOT = path.join(PROJECT_ROOT, '.grm-workspaces')
const EXAMPLE_SESSION_ROOT = path.join(WORKSPACES_ROOT, 'message-center-runtime-20260921-r10')
const SESSION_ROOT_NAME_PATTERN = /^message-center-runtime-(\d{4})(\d{2})(\d{2})-r([1-9]\d*)$/u
const RUN_FLAG = '--run-message-center-r4-visual-r5'
const SESSION_ROOT_FLAG = '--session-root'
const COMPILE_ONLY_FLAG = '--compile-only'
const RUNNER_ID = 'message-center-r4-visual-harness-r5'
const EXPECTED_ORIGIN = 'http://localhost:5173'
const EXPECTED_DOCUMENT_ROOT_URL = EXPECTED_ORIGIN + '/'
const EXPECTED_APP_ROOT_HASH = '#/'
const EXPECTED_APP_ROOT_URL = EXPECTED_DOCUMENT_ROOT_URL + EXPECTED_APP_ROOT_HASH
const EXPECTED_PAGE_URL = EXPECTED_DOCUMENT_ROOT_URL
const PRE_PROOF_ALLOWED_APP_HASHES = Object.freeze([
  '#/', '#/search', '#/debug', '#/database',
  '#/users', '#/users/profile', '#/users/achievements', '#/users/statistics',
  '#/messages', '#/settings', '#/help', '#/changelog', '#/collections', '#/recent', '#/favorites',
  '#/category-center', '#/resource-view', '#/resource-library',
  '#/single-image', '#/websites', '#/images', '#/software', '#/games', '#/videos',
  '#/anime-series', '#/novels', '#/audio', '#/other',
])
const VITE_PORT = 5173
const CDP_PORT = 49267
const PAGE_PROOF_MODULE_CANDIDATE_LIMIT = 8
const CURRENT_MESSAGE_SOURCE_PROOF_HANDLES = new WeakMap()
const CURRENT_MESSAGE_SOURCE_PROOF_HANDLE_BY_PROOF = new WeakMap()
let currentMessageSourceProofSequence = 0
const SOURCE_PROOF_PARSE_STATUSES = Object.freeze([
  'raw_sha_match', 'vite_export_string', 'http_error', 'response_error',
  'marker_missing', 'ambiguous_export', 'non_string_export', 'truncated_json', 'invalid_json',
])
const PAGE_READINESS_DIAGNOSTIC_MAX_TARGETS = 8
const PAGE_READINESS_DIAGNOSTIC_MAX_TEXT_LENGTH = 240
const APP_READINESS_STABLE_SAMPLES = 2
const APP_READINESS_CLASSIFICATIONS = Object.freeze([
  'ready', 'boot_overlay_present', 'main_surface_missing', 'main_surface_hidden', 'unavailable',
])
const ROUTE_READINESS_OBSERVER_KEY = '__grmRouteReadinessObserver'
const ROUTE_READINESS_RUNTIME_ERROR_CATEGORIES = Object.freeze([
  'dynamic_import_failed', 'runtime_exception', 'console_error', 'unhandled_rejection', 'observation_failed',
])
const ROUTE_READINESS_MAX_RUNTIME_ERRORS = 4
const ROUTE_TO_DOM_TIMELINE_MAX_ENTRIES = 16
const ROUTE_TO_DOM_TIMELINE_STAGES = Object.freeze([
  'dispatch-return', 'first-observation', 'route-event', 'state-change', 'observation',
  'final-success', 'final-timeout', 'unknown',
])
const ROUTE_TO_DOM_TIMELINE_HASH_CLASSES = Object.freeze([
  'target', 'canonical_root', 'empty', 'approved_internal', 'other', 'unavailable',
])
const ROUTE_READINESS_TARGETS = Object.freeze({
  '#/messages': Object.freeze({ routeName: 'messages', routePath: '/messages', selector: '.message-center-view' }),
  '#/settings': Object.freeze({ routeName: 'settings', routePath: '/settings', selector: 'section.settings-main[data-testid="settings-content"]' }),
})
const TASK_PORTS = Object.freeze([VITE_PORT, CDP_PORT])
const STORAGE_KEY = 'notificationMessages'
const THEME_SETTING_TITLE = '主题模式'
const BUBBLE_WIDTH_TOLERANCE_PX = 1
const BUBBLE_MAX_WIDTH_REM = 34
const CONTRAST_TARGET_KINDS = Object.freeze(['title', 'body', 'time', 'status-label'])
const ACTION_BUTTON_MIN_WIDTH_PX = 76
const ACTION_BUTTON_MIN_HEIGHT_PX = 34
const ACTION_BUTTON_MIN_VISIBLE_RATIO = 0.8
const THEMES = Object.freeze(['a', 'b', 'd'])
const THEME_SELECTION_OPTION_VALUES = Object.freeze([
  'dark', 'ukiyoe', 'chinese', 'forest', 'ocean', 'cream', 'a', 'b', 'd', 'auto',
])
const THEME_SELECTION_DIAGNOSTIC_MAX_STEPS = 16
const THEME_SELECTION_DIAGNOSTIC_MAX_EVENTS = 32
const THEME_SELECTION_FOCUS_CONTROL_MAX_STEPS = 12
const VIEWPORTS = Object.freeze([
  Object.freeze({ width: 800, height: 900, deviceScaleFactor: 1, mobile: false }),
  Object.freeze({ width: 1100, height: 900, deviceScaleFactor: 1, mobile: false }),
  Object.freeze({ width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }),
])
const CAPTURE_POINTS = Object.freeze([
  Object.freeze({ id: 'initial', kind: 'initial' }),
  Object.freeze({ id: 'bottom', kind: 'bottom' }),
  Object.freeze({ id: 'short', kind: 'fixture', fixtureId: 'r4-r5-short-001' }),
  Object.freeze({ id: 'medium', kind: 'fixture', fixtureId: 'r4-r5-medium-002' }),
  Object.freeze({ id: 'long', kind: 'fixture', fixtureId: 'r4-r5-long-003' }),
])
const ALLOWED_ACTIONS = Object.freeze(['theme-select', 'mark-read'])
const FORBIDDEN_ACTIONS = Object.freeze([
  'copy-nonfixture', 'delete-nonfixture', 'clear-all', 'mark-all-read', 'mutate-nonfixture', 'access-real-SaveData',
])
const PREIMAGE_ABSENT_PATHS = Object.freeze([
  'green-resources-manager/scripts/round23-message-center-r4-visual.cjs',
  'green-resources-manager/src/tests/round23-message-center-r4-visual-harness.spec.ts',
])
const REFRESH_INPUT_PREIMAGE = Object.freeze({
  runner: Object.freeze({
    file: 'green-resources-manager/scripts/round23-message-center-r4-visual.cjs',
    bytes: 119928,
    sha256: '94B2E64254479FB537B5B2C1E06134A20D15DFC50B08348569CF2B4BD5F693B1',
  }),
  harnessSpec: Object.freeze({
    file: 'green-resources-manager/src/tests/round23-message-center-r4-visual-harness.spec.ts',
    bytes: 60423,
    sha256: '512715226DDA921021878C000187C4C0A93970666E5B45DE3B32AD7263B26C95',
  }),
  messageCenterPage: Object.freeze({
    file: 'green-resources-manager/src/pages/MessageCenterView.vue',
    bytes: 19204,
    sha256: 'D2AFE7FB69DBF5C8D4748CDBB7C041B5735F609F77A6022B7E318B4B11F24029',
  }),
  bubbleLayoutSpec: Object.freeze({
    file: 'green-resources-manager/src/tests/message-center-bubble-layout.spec.ts',
    bytes: 15951,
    sha256: '6D16766D6BE2C5D57236C21A18F6EF9F995EF6FAE3ECB464639A407A093719C5',
  }),
})
const SOURCE_ANCHORS = Object.freeze([
  Object.freeze({ file: 'package.json', sha256: '2030AEC3CE9CDD99D13CE311F34290FF3D1C08DD0B0AF0E69126869547081CB3' }),
  Object.freeze({ file: 'vite.config.js', sha256: '782EE6D611699BD9AC4E8F6E0F00462A8A313CB9F0B377AD12A272CA58BB6E45' }),
  Object.freeze({ file: 'scripts/electron-dev.cjs', sha256: '9765FDD7DAEACB0CA47E30CDDBE12E0B3E7701EC39F2AAB7C89253C83300C71B' }),
  Object.freeze({ file: 'src/main.ts', sha256: '65F28C6717DBABF70D242FAEEABD25D81FED6CB541E06BBB4809DDBC2423C43C' }),
  Object.freeze({ file: 'src/App.vue', sha256: 'BDAF8DAA86CF1D25F945A5CFB3A8A7660C8D50FC0E2FDF7BA5618A151B4CD778' }),
  Object.freeze({ file: 'src/router/index.ts', sha256: '1DB67DCB0467A2C7FAA86BB3720C531CB264B74C2413D6FADC79687A743EB023' }),
  Object.freeze({ file: 'src/pages/MessageCenterView.vue', sha256: '9D3DF5168BCE2356AB0BDAE0002D8F51BD938DF1C3EA627A119064CD334176CD' }),
  Object.freeze({ file: 'src/tests/message-center-bubble-layout.spec.ts', sha256: 'C377FA561E84C444F6452BBB68E3FBD98E0A7A9652C52EEEA5A7C894ACC59BEF' }),
  Object.freeze({ file: 'src/fun-ui/feedback/Notification/NotificationStore.ts', sha256: '998E325B66468D78F3D3FC4B8370160EEA2F4DA316552CFA9467C2C2EDF86D91' }),
  Object.freeze({ file: 'src/pages/SettingsView.vue', sha256: '4831AA76F13C9EB513F2D02E4F8AC3381FCDBE6AB1C741AA6B1B9058A2A85970' }),
  Object.freeze({ file: 'src/components/settings/GeneralSettings.vue', sha256: 'E21CFFF999AFD8670F9E35C6699B5F38ABD05A0507815A36DA8E2DEA63ED0E29' }),
  Object.freeze({ file: 'src/components/settings/SettingSelect.vue', sha256: '88A0A1DBFA61FEEB8D9C64D0C1EE7CF37CFE44A26AF6649FD772D2FB77CB8B0F' }),
  Object.freeze({ file: 'electron/main.js', sha256: 'D7BDF7DCE4F85CFFD497D85442C99A3B677013AC63DDD661630D44754A60C3E7' }),
])

const FIXTURE_WINDOWS_PATH = 'D:\\Resources\\Message Center\\2026\\通知中心.txt'
const FIXTURE_NO_SPACE_SEGMENT = 'R'.repeat(160)
const FIXTURES = Object.freeze([
  Object.freeze({
    id: 'r4-r5-short-001',
    type: 'info',
    title: '短消息',
    content: '短消息检查完成',
    timestamp: '2026-09-20T18:00:00.000Z',
    read: false,
  }),
  Object.freeze({
    id: 'r4-r5-medium-002',
    type: 'info',
    title: '中等长度消息',
    content: '中消息布局与阅读顺序检查。'.repeat(12),
    timestamp: '2026-09-20T18:01:00.000Z',
    read: false,
  }),
  Object.freeze({
    id: 'r4-r5-long-003',
    type: 'info',
    title: '长消息换行检查',
    content: '长消息布局检查。'.repeat(44) + '\n路径示例：' + FIXTURE_WINDOWS_PATH + '\n连续内容：' + FIXTURE_NO_SPACE_SEGMENT + '\n继续检查滚动与阅读顺序。'.repeat(36),
    timestamp: '2026-09-20T18:02:00.000Z',
    read: false,
  }),
])

const SELECTORS = Object.freeze({
  page: '.message-center-view',
  list: '.message-list',
  item: '.message-list > .message-item',
  bubble: '.message-item',
  status: '.message-status',
  statusLabel: '.message-status-label',
  title: '.message-title',
  text: '.message-text',
  time: 'time.message-time',
  actions: '.message-actions',
  unread: '.action-mark-read',
  unreadCount: null,
  markRead: '.action-mark-read',
  copy: '.message-actions .action-copy',
  delete: '.message-actions .action-delete',
  empty: '.empty-state',
  themeSelect: '.setting-item select.setting-select',
})

const MESSAGE_CENTER_SOURCE_CONTRACT = Object.freeze({
  contract: 'R20_SINGLE_SIDED_CONTENT_WIDTH_BUBBLE',
  pageFile: 'src/pages/MessageCenterView.vue',
  focusedLayoutSpec: 'src/tests/message-center-bubble-layout.spec.ts',
  selectors: Object.freeze({
    list: SELECTORS.list,
    item: SELECTORS.item,
    bubble: SELECTORS.bubble,
    status: SELECTORS.status,
    time: SELECTORS.time,
    title: SELECTORS.title,
    text: SELECTORS.text,
    actions: SELECTORS.actions,
    unread: SELECTORS.unread,
    markRead: SELECTORS.markRead,
    copy: SELECTORS.copy,
    delete: SELECTORS.delete,
  }),
  requiredMarkup: Object.freeze([
    'message-list',
    'message-item',
    'message-status',
    'message-status-label',
    'time.message-time',
    'message-title',
    'message-text',
    'message-actions',
    'action-mark-read',
    'action-copy',
    'action-delete',
  ]),
  requiredStyles: Object.freeze([
    '.message-list overflow-y:auto',
    '.message-item width:fit-content',
    '.message-item max-width:34rem',
    '.message-item align-self:flex-start',
    '.message-title overflow-wrap:anywhere',
    '.message-text overflow-wrap:anywhere',
    '.message-actions flex-wrap:wrap',
    '.message-actions max-width:100%',
    '.action-btn min-width:76px',
    '.action-btn min-height:34px',
    '.action-btn:focus-visible outline',
  ]),
  forbiddenBubbleDescendants: Object.freeze([
    'img',
    '.message-avatar',
    '.message-composer',
    'input',
    'textarea',
    '[contenteditable="true"]',
  ]),
})

const LIVE_INTERACTION_PLAN = Object.freeze({
  status: 'PLANNED_NOT_RUN',
  fixtureIds: Object.freeze(FIXTURES.map((item) => item.id)),
  onlyFixedFixtures: true,
  onlyAfterOwnedPageProof: true,
  storageKey: STORAGE_KEY,
  actions: Object.freeze([
    Object.freeze({
      id: 'copy-fixed-fixture',
      action: 'copy',
      scope: 'fixed-fixture-only',
      selector: SELECTORS.copy,
      fixtureId: FIXTURES[0].id,
      expectedClipboard: 'title + newline + content + newline + 时间: formatTime(timestamp)',
      expectedStorageChange: false,
    }),
    Object.freeze({
      id: 'delete-cancel-fixed-fixture',
      action: 'delete',
      scope: 'fixed-fixture-only',
      selector: SELECTORS.delete,
      fixtureId: FIXTURES[1].id,
      confirmationSurface: 'confirmService.confirm',
      confirmationResult: false,
      expectedStorageChange: false,
      expectedRemainingFixtureIds: Object.freeze(FIXTURES.map((item) => item.id)),
    }),
    Object.freeze({
      id: 'delete-confirm-fixed-fixture',
      action: 'delete',
      scope: 'fixed-fixture-only',
      selector: SELECTORS.delete,
      fixtureId: FIXTURES[2].id,
      confirmationSurface: 'confirmService.confirm',
      confirmationResult: true,
      expectedRemovedFixtureId: FIXTURES[2].id,
      expectedRemainingFixtureIds: Object.freeze([FIXTURES[0].id, FIXTURES[1].id]),
    }),
    Object.freeze({
      id: 'mark-read-fixed-fixture',
      action: 'mark-read',
      scope: 'fixed-fixture-only',
      selector: SELECTORS.markRead,
      fixtureId: FIXTURES[0].id,
      status: 'PLANNED_NOT_RUN',
      expectedRead: true,
      expectedUnreadCount: FIXTURES.length - 1,
      expectedRemainingFixtureIds: Object.freeze(FIXTURES.map((item) => item.id)),
      expectedMarkReadButtonVisible: false,
      expectedActionCount: 1,
    }),
  ]),
  markRead: Object.freeze({
    status: 'PLANNED_NOT_RUN',
    selector: SELECTORS.markRead,
    sourceAvailability: 'PRESENT_FOR_UNREAD_ONLY',
    fixtureId: FIXTURES[0].id,
    onMissing: 'FAIL_CLOSED',
    targetSizeContract: Object.freeze({
      minWidthPx: ACTION_BUTTON_MIN_WIDTH_PX,
      minHeightPx: ACTION_BUTTON_MIN_HEIGHT_PX,
      minVisibleWidthRatio: ACTION_BUTTON_MIN_VISIBLE_RATIO,
      minVisibleHeightRatio: ACTION_BUTTON_MIN_VISIBLE_RATIO,
    }),
  }),
  forbidden: Object.freeze([
    'clear-all',
    'mark-all-read',
    'mutate-nonfixture',
    'access-real-SaveData',
  ]),
})

const REQUIRED_EVIDENCE_FIELDS = Object.freeze([
  'route.hash', 'viewport.innerWidth', 'viewport.innerHeight', 'viewport.devicePixelRatio', 'rootFontSizePx',
  'theme.dataTheme', 'theme.dataThemePack', 'theme.dataColorScheme', 'locale',
  'page.rect', 'list.rect', 'list.scrollTop', 'list.clientHeight', 'list.scrollHeight',
  'list.scrollWidth', 'document.clientWidth', 'document.scrollWidth',
  'items[].itemRect', 'items[].domOrder', 'items[].bubbleRect', 'items[].statusRect', 'items[].typeRect',
  'items[].titleRect', 'items[].textRect', 'items[].timeRect', 'items[].actionsRect',
  'items[].textCodePoints', 'items[].textLineCount', 'items[].text.overflowWrap',
  'items[].forbiddenContentCount', 'items[].bubbleStyle.maxWidth', 'items[].bubbleStyle.boxShadow',
  'items[].beforePseudo', 'items[].afterPseudo', 'items[].scrollOwner',
  'items[].buttonNames', 'items[].buttonDisabled', 'items[].buttonVisible', 'items[].buttonHitTargets', 'items[].buttonRects',
  'items[].focusVisible', 'items[].focusOutline', 'items[].contrastTargets', 'items[].contrastSamples',
  'items[].contrastSamples[].source.screenshot', 'items[].contrastSamples[].source.screenshotSha256',
  'items[].contrastSamples[].source.listRect', 'items[].contrastSamples[].source.textRect',
  'items[].contrastSamples[].source.samplePoint', 'items[].tallReachability',
  'items[].backgroundImage', 'items[].backgroundColor',
  'focusTrace.tab', 'focusTrace.tab[].fixtureId', 'focusTrace.shiftTab',
  'focusTrace.shiftTab[].fixtureId', 'focusTrace.returnToAction', 'focusTrace.returnToAction.fixtureId',
])

function codePointCount(value) {
  return Array.from(String(value)).length
}

function makeFixtureSummary(fixtures) {
  return fixtures.map((message) => ({
    id: message.id,
    type: message.type,
    timestamp: message.timestamp,
    read: message.read,
    codePoints: codePointCount(message.content),
    containsCjk: /\p{Script=Han}/u.test(message.content),
    containsWindowsPath: message.content.includes(FIXTURE_WINDOWS_PATH),
    noSpaceRun: (message.content.match(/\S{160,}/u) || [''])[0].length,
  }))
}

function validateFixtures(fixtures) {
  const errors = []
  if (!Array.isArray(fixtures) || fixtures.length !== 3) return ['fixture set must contain exactly three records']
  const expectedIds = ['r4-r5-short-001', 'r4-r5-medium-002', 'r4-r5-long-003']
  const expectedKeys = ['content', 'id', 'read', 'timestamp', 'title', 'type']
  for (let i = 0; i < fixtures.length; i += 1) {
    const message = fixtures[i]
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      errors.push('fixture ' + i + ' is not an object')
      continue
    }
    if (JSON.stringify(Object.keys(message).sort()) !== JSON.stringify(expectedKeys)) errors.push('fixture ' + i + ' schema mismatch')
    if (message.id !== expectedIds[i]) errors.push('fixture ' + i + ' ID mismatch')
    if (message.type !== 'info' || typeof message.title !== 'string' || !message.title.trim()) errors.push('fixture ' + i + ' metadata invalid')
    if (typeof message.content !== 'string') errors.push('fixture ' + i + ' content invalid')
    if (message.read !== false) errors.push('fixture ' + i + ' must start unread')
    if (typeof message.timestamp !== 'string' || !Number.isFinite(Date.parse(message.timestamp))) errors.push('fixture ' + i + ' timestamp invalid')
    else if (new Date(message.timestamp).toISOString() !== message.timestamp) errors.push('fixture ' + i + ' timestamp must be canonical ISO')
  }
  if (errors.length) return errors
  const shortLength = codePointCount(fixtures[0].content)
  const mediumLength = codePointCount(fixtures[1].content)
  const longContent = fixtures[2].content
  const longLength = codePointCount(longContent)
  if (shortLength < 1 || shortLength > 20) errors.push('short fixture must contain 1 to 20 Unicode code points')
  if (mediumLength < 120 || mediumLength > 240) errors.push('medium fixture must contain 120 to 240 Unicode code points')
  if (longLength < 700) errors.push('long fixture must contain at least 700 Unicode code points')
  if (!/\p{Script=Han}/u.test(longContent)) errors.push('long fixture must contain CJK text')
  if (!longContent.includes(FIXTURE_WINDOWS_PATH)) errors.push('long fixture must contain the fixed Windows-like path')
  if (!(longContent.match(/\S{160,}/u) || [])[0]) errors.push('long fixture must contain a 160-character no-space segment')
  return errors
}

function assertValidFixtures(fixtures) {
  const errors = validateFixtures(fixtures)
  if (errors.length) throw new Error('fixture contract failed: ' + errors.join('; '))
  return true
}

function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']'
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}'
  }
  return JSON.stringify(value)
}

function buildVisualMatrix() {
  return THEMES.flatMap((theme) => VIEWPORTS.map((viewport) => ({
    theme,
    viewport: { width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.deviceScaleFactor, mobile: viewport.mobile },
    capturePoints: CAPTURE_POINTS.map((point) => point.id),
  })))
}

function createCompilePlan() {
  const plan = {
    schemaVersion: 1,
    status: 'SOURCE_PLAN_READY_FOR_LATER_LIVE_RUN',
    liveUiStatus: 'LIVE UI NOT VERIFIED',
    humanVisualReview: 'PENDING',
    runner: RUNNER_ID,
    enabledByDefault: false,
    activation: { exactFlag: RUN_FLAG, sessionRootFlag: SESSION_ROOT_FLAG, sessionRoot: EXAMPLE_SESSION_ROOT },
    preimage: {
      historicalInitialCreation: {
        runner: { path: PREIMAGE_ABSENT_PATHS[0], state: 'ABSENT' },
        focusedSpec: { path: PREIMAGE_ABSENT_PATHS[1], state: 'ABSENT' },
        verifiedImmediatelyBeforeOriginalWrite: true,
      },
      refreshTaskInput: REFRESH_INPUT_PREIMAGE,
    },
    ownedAppRoot: OWNED_APP_ROOT,
    sourceAnchors: SOURCE_ANCHORS,
    sourceInventory: {
      pageFile: MESSAGE_CENTER_SOURCE_CONTRACT.pageFile,
      focusedLayoutSpec: MESSAGE_CENTER_SOURCE_CONTRACT.focusedLayoutSpec,
      contract: MESSAGE_CENTER_SOURCE_CONTRACT.contract,
      selectors: MESSAGE_CENTER_SOURCE_CONTRACT.selectors,
      requiredMarkup: MESSAGE_CENTER_SOURCE_CONTRACT.requiredMarkup,
      requiredStyles: MESSAGE_CENTER_SOURCE_CONTRACT.requiredStyles,
      staticOnly: true,
      requiredMarkReadVisibility: 'unread-only',
      dynamicEvidenceRequired: true,
    },
    sessionLayout: {
      root: EXAMPLE_SESSION_ROOT,
      tempData: path.join(EXAMPLE_SESSION_ROOT, 'data-root'),
      saveData: path.join(EXAMPLE_SESSION_ROOT, 'data-root', 'SaveData'),
      chromiumProfile: path.join(EXAMPLE_SESSION_ROOT, 'chromium-user-data'),
      evidence: path.join(EXAMPLE_SESSION_ROOT, 'evidence'),
      ownership: path.join(EXAMPLE_SESSION_ROOT, 'ownership.json'),
    },
    ports: { vite: VITE_PORT, cdp: CDP_PORT, checkedAndReleased: TASK_PORTS },
    page: {
      expectedDocumentRootUrl: EXPECTED_DOCUMENT_ROOT_URL,
      expectedAppRootUrl: EXPECTED_APP_ROOT_URL,
      expectedOrigin: EXPECTED_ORIGIN,
      route: '#/messages',
    },
    storage: { origin: EXPECTED_ORIGIN, eligibleKey: STORAGE_KEY, writeCount: 1, reloadRequired: true },
    fixtures: makeFixtureSummary(FIXTURES),
    fixtureCoverage: {
      exactMessageCount: FIXTURES.length,
      messageLengths: ['short', 'medium', 'long'],
      listScrollPoints: ['initial', 'bottom'],
      keyboardFocusTargets: [SELECTORS.markRead, SELECTORS.copy, SELECTORS.delete],
    },
    matrix: buildVisualMatrix(),
    scalePolicy: {
      requestedDeviceScaleFactor: 1,
      minimumDevicePixelRatio: 1,
      evidenceField: 'viewport.devicePixelRatio',
      mode: 'normal-GPU',
    },
    capturePoints: CAPTURE_POINTS,
    selectors: SELECTORS,
    liveInteractionPlan: LIVE_INTERACTION_PLAN,
    allowedActions: ALLOWED_ACTIONS,
    forbiddenActions: FORBIDDEN_ACTIONS,
    requiredEvidenceFields: REQUIRED_EVIDENCE_FIELDS,
    failurePolicy: {
      stopAtFirstCriticalFailure: true, failureScreenshotMaximum: 1, failureJsonMaximum: 1,
      screenshotRetries: 0, additionalSessions: 0, gpuFallbacks: 0, preserveEvidenceBeforeCleanup: true,
    },
    cleanupPolicy: {
      terminateOnlyProvenOwnedPids: true, verifyPidsExited: true, verifyPortsReleased: true, preserveSession: true,
    },
    currentBatchRuntime: 'SOURCE_PLAN_READY_FOR_LATER_LIVE_RUN; LIVE UI NOT VERIFIED; human visual review pending',
  }
  const fingerprint = crypto.createHash('sha256').update(stableJson(plan)).digest('hex').toUpperCase()
  return Object.assign({}, plan, { fingerprint })
}

function extractStyleRule(styles, selector) {
  const escaped = selector.replace(/[.*+?^$()|[\]\\]/gu, '\\$&')
  const expression = new RegExp('(?:^|\\n)\\s*' + escaped + '\\s*\\{', 'u')
  const match = expression.exec(styles)
  if (!match) return null
  const openBrace = match.index + match[0].lastIndexOf('{')
  let depth = 1
  for (let index = openBrace + 1; index < styles.length; index += 1) {
    if (styles[index] === '{') depth += 1
    else if (styles[index] === '}') {
      depth -= 1
      if (depth === 0) return styles.slice(openBrace + 1, index)
    }
  }
  return null
}

function cssDeclarationValues(rule, property) {
  if (!rule) return []
  const escaped = property.replace(/[.*+?^$()|[\]\\]/gu, '\\$&')
  const expression = new RegExp('(?:^|[;\\n])\\s*' + escaped + '\\s*:\\s*([^;]+)', 'gu')
  const values = []
  let match
  while ((match = expression.exec(rule)) !== null) values.push(match[1].trim().replace(/\s+/gu, ' '))
  return values
}

function assertMessageCenterSourceInventory(sourceText, historical = false) {
  if (typeof sourceText !== 'string' || !sourceText.trim()) throw new Error('R20 source inventory requires MessageCenterView.vue text')
  const source = sourceText.replace(/\r\n/gu, '\n')
  const templateStart = source.indexOf('<template')
  const scriptStart = source.indexOf('<script', templateStart)
  const styleStart = source.indexOf('<style')
  const styleOpen = source.indexOf('>', styleStart)
  const styleEnd = source.indexOf('</style>', styleOpen)
  if (templateStart < 0 || scriptStart < 0 || styleStart < 0 || styleOpen < 0 || styleEnd < 0) {
    throw new Error('R20 source inventory cannot locate the Vue template and style blocks')
  }
  const template = source.slice(templateStart, scriptStart)
  const listStart = template.indexOf('<div v-else class="message-list">')
  const listEnd = template.indexOf('<!-- 分页 -->', listStart)
  if (listStart < 0 || listEnd < 0) throw new Error('R20 source inventory cannot locate the message list template')
  const listMarkup = template.slice(listStart, listEnd)
  const requiredMarkup = [
    ['message item loop', /v-for="message in paginatedMessages"/u],
    ['message status', /class="message-status"/u],
    ['message status label', /class="message-status-label"/u],
    ['semantic time', /<time class="message-time"/u],
    ['message title', /class="message-title"/u],
    ['message body', /class="message-text"/u],
    ['message actions', /class="message-actions"/u],
    ['mark-read action', historical ? /class="action-btn action-mark-read"/u : /<AppIconButton\b[^>]*\bclass="action-mark-read"[^>]*\/>/u],
    ['copy action', historical ? /class="action-btn action-copy"/u : /<AppIconButton\b[^>]*\bclass="action-copy"[^>]*\/>/u],
    ['delete action', historical ? /class="action-btn action-delete"/u : /<AppIconButton\b[^>]*\bclass="action-delete"[^>]*\/>/u],
  ]
  const markupFailures = requiredMarkup.filter(([, pattern]) => !pattern.test(listMarkup)).map(([name]) => name)
  if (markupFailures.length) throw new Error('R20 source inventory is missing ' + markupFailures.join(', '))
  const markReadPattern = historical ? /<button\b[^>]*\bclass="[^"]*\baction-mark-read\b[^"]*"[^>]*>[\s\S]*?<\/button>/giu : /<AppIconButton\b[^>]*\bclass="action-mark-read"[^>]*\/>/gu
  const markReadButtonMatches = listMarkup.match(markReadPattern) || []
  if (markReadButtonMatches.length !== 1) throw new Error('R20 message list must contain exactly one mark-read action')
  const markReadButton = markReadButtonMatches[0]
  const markReadOpeningTag = markReadButton.slice(0, markReadButton.indexOf('>') + 1)
  if (!/\bv-if="!message\.read"/u.test(markReadOpeningTag)) {
    throw new Error('R20 mark-read action must render only for unread messages')
  }
  const requiredMarkReadAttributes = historical ? [
    ['button type', /\btype="button"/u],
    ['click handler', /@click="markMessageAsRead\(message\.id\)"/u],
    ['tooltip', /\btitle="标为已读"/u],
    ['accessible name', /\baria-label="标为已读"/u],
    ['16px AppIcon', /<AppIcon\b[^>]*\bsize="16"/u],
  ] : [
    ['shared small icon button', /\bsize="sm"/u],
    ['mark-read icon', /\bicon="check-circle"/u],
    ['click handler', /@click="markMessageAsRead\(message\.id\)"/u],
    ['localized accessible name and tooltip', /:label="messageControls\.markRead"/u],
  ]
  const markReadAttributeFailures = requiredMarkReadAttributes
    .filter(([, pattern]) => !pattern.test(markReadButton))
    .map(([name]) => name)
  if (markReadAttributeFailures.length) {
    throw new Error('R20 mark-read action is missing ' + markReadAttributeFailures.join(', '))
  }
  if (/<\s*(?:img|input|textarea)\b|message-avatar|message-composer|contenteditable\s*=\s*["']true["']/iu.test(listMarkup)) {
    throw new Error('R20 message bubble may not contain chat composer or avatar content')
  }

  const styles = source.slice(styleOpen + 1, styleEnd)
  const listRule = extractStyleRule(styles, '.message-list')
  const itemRule = extractStyleRule(styles, '.message-item')
  const itemHoverRule = extractStyleRule(styles, '.message-item:hover')
  const titleRule = extractStyleRule(styles, '.message-title')
  const textRule = extractStyleRule(styles, '.message-text')
  const actionsRule = extractStyleRule(styles, '.message-actions')
  const actionButtonRule = extractStyleRule(styles, '.action-btn')
  const focusRule = extractStyleRule(styles, '.action-btn:focus-visible')
  if (!listRule || cssDeclarationValues(listRule, 'overflow-y').slice(-1)[0] !== 'auto') {
    throw new Error('R20 message list must own vertical scrolling')
  }
  if (!itemRule || cssDeclarationValues(itemRule, 'width').slice(-1)[0] !== 'fit-content') {
    throw new Error('R20 message item width must be fit-content')
  }
  if (cssDeclarationValues(itemRule, 'align-self').slice(-1)[0] !== 'flex-start') {
    throw new Error('R20 messages must remain single-sided at the logical start')
  }
  if (!cssDeclarationValues(itemRule, 'max-width').includes('min(100%, 34rem)')) {
    throw new Error('R20 message item maximum must not exceed 34rem')
  }
  if (cssDeclarationValues(itemRule, 'box-shadow').length || cssDeclarationValues(itemHoverRule, 'box-shadow').length) {
    throw new Error('R20 message bubble may not use a box shadow')
  }
  if (cssDeclarationValues(titleRule, 'overflow-wrap').slice(-1)[0] !== 'anywhere' ||
      cssDeclarationValues(textRule, 'overflow-wrap').slice(-1)[0] !== 'anywhere') {
    throw new Error('R20 message title and body must wrap anywhere')
  }
  if (!actionsRule || cssDeclarationValues(actionsRule, 'flex-wrap').slice(-1)[0] !== 'wrap' ||
      cssDeclarationValues(actionsRule, 'max-width').slice(-1)[0] !== '100%') {
    throw new Error('R20 message actions must wrap within the bubble width')
  }
  if (historical && (!actionButtonRule || cssDeclarationValues(actionButtonRule, 'min-width').slice(-1)[0] !== '76px' ||
      cssDeclarationValues(actionButtonRule, 'min-height').slice(-1)[0] !== '34px')) {
    throw new Error('R20 message actions must retain the 76px by 34px control target')
  }
  const focusOutline = cssDeclarationValues(focusRule, 'outline').slice(-1)[0] || ''
  if (historical && (!focusOutline.includes('var(--accent-color)') || cssDeclarationValues(focusRule, 'outline-offset').slice(-1)[0] !== '2px')) {
    throw new Error('R20 message actions require a focus-visible accent outline')
  }

  return {
    valid: true,
    contract: MESSAGE_CENTER_SOURCE_CONTRACT.contract,
    staticOnly: true,
    markReadControlPresent: true,
    markReadVisibleOnlyWhenUnread: true,
    selectors: MESSAGE_CENTER_SOURCE_CONTRACT.selectors,
    checks: [
      'single-sided content-width bubble',
      'status, time, title, body, mark-read, copy and delete markup',
      'unread-only mark-read control',
      'message action row wraps within bubble width',
      'measured live geometry remains required',
    ],
  }
}

function pathKey(value, pathApi) {
  return pathApi.resolve(value).replace(/[\\/]+$/u, '').toLowerCase()
}

function isStrictDescendant(parent, target, pathApi) {
  const relative = pathApi.relative(pathApi.resolve(parent), pathApi.resolve(target))
  return Boolean(relative) && relative !== '..' && !relative.startsWith('..' + pathApi.sep) && !pathApi.isAbsolute(relative)
}

function isValidSessionRootName(name) {
  const match = SESSION_ROOT_NAME_PATTERN.exec(name)
  if (!match || match[0] !== name) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const calendarDate = new Date(0)
  calendarDate.setUTCHours(0, 0, 0, 0)
  calendarDate.setUTCFullYear(year, month - 1, day)
  return calendarDate.getUTCFullYear() === year &&
    calendarDate.getUTCMonth() === month - 1 &&
    calendarDate.getUTCDate() === day
}

function validateSessionRootRequest(sessionRoot, options = {}) {
  const pathApi = options.pathApi || path
  const projectRoot = options.projectRoot || PROJECT_ROOT
  const workspaceRoot = options.workspaceRoot || WORKSPACES_ROOT
  if (typeof sessionRoot !== 'string' || !sessionRoot.trim() || !pathApi.isAbsolute(sessionRoot)) throw new Error('session root must be an absolute path')
  const resolved = pathApi.resolve(sessionRoot)
  if (!isStrictDescendant(projectRoot, workspaceRoot, pathApi)) throw new Error('.grm-workspaces is outside the project root')
  if (!isStrictDescendant(workspaceRoot, resolved, pathApi)) throw new Error('session root escapes .grm-workspaces')
  if (pathKey(pathApi.dirname(resolved), pathApi) !== pathKey(workspaceRoot, pathApi)) {
    throw new Error('session root must be a direct child of .grm-workspaces')
  }
  if (!isValidSessionRootName(pathApi.basename(resolved))) {
    throw new Error('session root name must match message-center-runtime-YYYYMMDD-rN with a valid date and positive round')
  }
  return resolved
}

function isLinkOrReparsePoint(stat) {
  if (!stat) return false
  if (typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink()) return true
  if (typeof stat.attributes === 'number' && (stat.attributes & 0x400) !== 0) return true
  if (Array.isArray(stat.attributes) && stat.attributes.some((attribute) => String(attribute).toLowerCase() === 'reparsepoint')) return true
  return false
}

function assertSafePathStat(stat, label) {
  if (!stat) throw new Error(label + ' does not exist')
  if (isLinkOrReparsePoint(stat)) throw new Error(label + ' is a link or reparse point')
  return stat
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
  for (let i = 0; i < segments.length; i += 1) {
    current = pathApi.join(current, segments[i])
    let stat
    try {
      stat = fsApi.lstatSync(current)
    } catch (error) {
      if (allowMissingFinal && i === segments.length - 1 && error && error.code === 'ENOENT') {
        return { exists: false, path: absolute, parent: pathApi.dirname(absolute) }
      }
      throw new Error('cannot inspect path component ' + current + ': ' + (error && error.message ? error.message : String(error)))
    }
    assertSafePathStat(stat, current)
    if (i < segments.length - 1 && !stat.isDirectory()) throw new Error('path component is not a directory: ' + current)
    currentStat = stat
  }
  if (!segments.length) {
    currentStat = fsApi.lstatSync(parsed.root)
    assertSafePathStat(currentStat, parsed.root)
  }
  return { exists: true, path: absolute, stat: currentStat }
}

function assertFreshSessionLocation(sessionRoot, options = {}) {
  const pathApi = options.pathApi || path
  const fsApi = options.fsApi || fs
  const projectRoot = options.projectRoot || PROJECT_ROOT
  const workspaceRoot = options.workspaceRoot || WORKSPACES_ROOT
  const resolved = validateSessionRootRequest(sessionRoot, { pathApi, projectRoot, workspaceRoot })
  const workspace = readPathChain(workspaceRoot, { fsApi, pathApi })
  if (!workspace.stat.isDirectory()) throw new Error('.grm-workspaces is not a directory')
  const candidate = readPathChain(resolved, { fsApi, pathApi, allowMissingFinal: true })
  if (candidate.exists) throw new Error('session root already exists; reused ownership is refused')
  return { sessionRoot: resolved, workspaceRoot: pathApi.resolve(workspaceRoot), exists: false }
}

function parseInvocation(argv, options = {}) {
  const args = Array.from(argv || [])
  if (args.length === 1 && args[0] === COMPILE_ONLY_FLAG) return { status: 'compile-only', plan: createCompilePlan() }
  const flags = args.filter((arg) => arg === RUN_FLAG).length
  if (flags === 0) return { status: 'disabled', runner: RUNNER_ID, enabledByDefault: false, sideEffects: [] }
  if (flags !== 1) return { status: 'refused', runner: RUNNER_ID, reason: 'R5 activation flag must appear exactly once' }
  if (args.length !== 3 || args[1] !== SESSION_ROOT_FLAG) {
    return { status: 'refused', runner: RUNNER_ID, reason: 'activation requires exactly the R5 flag and --session-root <absolute fresh path>' }
  }
  const pathApi = options.pathApi || path
  try {
    return { status: 'run', runner: RUNNER_ID, sessionRoot: validateSessionRootRequest(args[2], Object.assign({}, options, { pathApi })) }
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

function guardRuntimeFlags(argv, env = process.env) {
  const args = Array.from(argv || []).map(String)
  const badArg = args.find((arg) =>
    /(?:^|[-_])smoke(?:$|[-_=])/iu.test(arg) ||
    /^--(?:disable-gpu|disable-gpu-compositing|disable-gpu-rasterization|use-gl|use-angle|headless|no-sandbox|in-process-gpu)(?:=|$)/iu.test(arg))
  if (badArg) throw new Error('smoke or non-normal-GPU argument is prohibited: ' + badArg)
  const enabled = /^(?:1|true|yes|on|software|swiftshader|headless|llvmpipe|softpipe|swr|warp)$/iu
  for (const [key, rawValue] of Object.entries(env || {})) {
    const value = String(rawValue || '').trim()
    if (/smoke/iu.test(key) && value && enabled.test(value)) throw new Error('smoke environment flag is prohibited: ' + key)
    if (/(?:gpu|angle|opengl|swiftshader|mesa|libgl|gallium)/iu.test(key) && value && enabled.test(value)) throw new Error('non-normal-GPU environment override is prohibited: ' + key)
  }
  if (env.GRM_DEV_SERVER_BIN) throw new Error('custom Vite executable override is prohibited')
  if (env.ELECTRON_OVERRIDE_DIST_PATH) throw new Error('custom Electron executable override is prohibited')
  if (env.NODE_OPTIONS && /--(?:require|import|loader|inspect)(?:=|\s|$)/iu.test(env.NODE_OPTIONS)) throw new Error('NODE_OPTIONS may not inject loaders, imports or inspectors')
  if (process.platform !== 'win32') throw new Error('the approved R4 Electron session is Windows-only')
  return true
}

function buildLauncherEnvironment(baseEnv, tempDataRoot) {
  const env = Object.assign({}, baseEnv || {})
  delete env.ELECTRON_RUN_AS_NODE
  delete env.GRM_SMOKE_TEST
  delete env.GRM_DEV_SERVER_BIN
  env.NODE_ENV = 'development'
  env.GRM_TEMP_DATA_ROOT = path.resolve(tempDataRoot)
  return env
}

function parseCssRgb(value) {
  const matches = String(value || '').match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?/iu)
  if (!matches) return null
  const alphaRaw = matches[4] === undefined ? 1 : (matches[4].endsWith('%') ? Number(matches[4].slice(0, -1)) / 100 : Number(matches[4]))
  return {
    r: Math.max(0, Math.min(255, Number(matches[1]))),
    g: Math.max(0, Math.min(255, Number(matches[2]))),
    b: Math.max(0, Math.min(255, Number(matches[3]))),
    a: Math.max(0, Math.min(1, alphaRaw)),
  }
}

function relativeLuminance(rgb) {
  function linear(channel) {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b)
}

function contrastRatio(foreground, background) {
  const l1 = relativeLuminance(foreground)
  const l2 = relativeLuminance(background)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function pngPaeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function decodePngRgba(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input)
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(signature)) throw new Error('screenshot is not a PNG')
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = -1
  let interlace = -1
  const idat = []
  while (offset + 12 <= buffer.length) {
    const size = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const start = offset + 8
    const end = start + size
    if (end + 4 > buffer.length) throw new Error('truncated PNG chunk')
    if (type === 'IHDR') {
      width = buffer.readUInt32BE(start)
      height = buffer.readUInt32BE(start + 4)
      bitDepth = buffer[start + 8]
      colorType = buffer[start + 9]
      interlace = buffer[start + 12]
    } else if (type === 'IDAT') idat.push(buffer.subarray(start, end))
    else if (type === 'IEND') break
    offset = end + 4
  }
  const channelCount = ({ 0: 1, 2: 3, 4: 2, 6: 4 })[colorType]
  if (!width || !height || bitDepth !== 8 || !channelCount || interlace !== 0) throw new Error('unsupported PNG screenshot encoding')
  const bytesPerPixel = channelCount
  const rowBytes = width * bytesPerPixel
  const inflated = zlib.inflateSync(Buffer.concat(idat))
  if (inflated.length !== height * (rowBytes + 1)) throw new Error('unexpected PNG data length')
  const rgba = Buffer.alloc(width * height * 4)
  let sourceOffset = 0
  let previous = Buffer.alloc(rowBytes)
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[sourceOffset++]
    const row = Buffer.from(inflated.subarray(sourceOffset, sourceOffset + rowBytes))
    sourceOffset += rowBytes
    for (let x = 0; x < rowBytes; x += 1) {
      const left = x >= bytesPerPixel ? row[x - bytesPerPixel] : 0
      const above = previous[x]
      const upperLeft = x >= bytesPerPixel ? previous[x - bytesPerPixel] : 0
      let predictor = 0
      if (filter === 1) predictor = left
      else if (filter === 2) predictor = above
      else if (filter === 3) predictor = Math.floor((left + above) / 2)
      else if (filter === 4) predictor = pngPaeth(left, above, upperLeft)
      else if (filter !== 0) throw new Error('unsupported PNG row filter')
      row[x] = (row[x] + predictor) & 0xff
    }
    for (let x = 0; x < width; x += 1) {
      const src = x * bytesPerPixel
      const dst = (y * width + x) * 4
      if (colorType === 6) {
        rgba[dst] = row[src]; rgba[dst + 1] = row[src + 1]; rgba[dst + 2] = row[src + 2]; rgba[dst + 3] = row[src + 3]
      } else if (colorType === 2) {
        rgba[dst] = row[src]; rgba[dst + 1] = row[src + 1]; rgba[dst + 2] = row[src + 2]; rgba[dst + 3] = 255
      } else if (colorType === 4) {
        rgba[dst] = row[src]; rgba[dst + 1] = row[src]; rgba[dst + 2] = row[src]; rgba[dst + 3] = row[src + 1]
      } else {
        rgba[dst] = row[src]; rgba[dst + 1] = row[src]; rgba[dst + 2] = row[src]; rgba[dst + 3] = 255
      }
    }
    previous = row
  }
  return { width, height, rgba }
}

function samplePngPixel(image, x, y) {
  if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height) ||
      image.width <= 0 || image.height <= 0 || !image.rgba || image.rgba.length !== image.width * image.height * 4) {
    throw new Error('decoded screenshot pixels are invalid')
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('contrast sample point is not finite')
  const px = Math.floor(x)
  const py = Math.floor(y)
  if (px < 0 || py < 0 || px >= image.width || py >= image.height) {
    throw new Error('contrast sample point is outside the screenshot')
  }
  const offset = (py * image.width + px) * 4
  return { x: px, y: py, r: image.rgba[offset], g: image.rgba[offset + 1], b: image.rgba[offset + 2], a: image.rgba[offset + 3] }
}

function assertScreenshotViewport(pngBuffer, expectedViewport) {
  const image = decodePngRgba(pngBuffer)
  if (!expectedViewport || image.width !== expectedViewport.width || image.height !== expectedViewport.height) {
    throw new Error('screenshot pixels do not match the requested CSS viewport')
  }
  return image
}

function sampleContrastEvidence(measurement, pngBuffer, expectedViewport, source) {
  const image = assertScreenshotViewport(pngBuffer, expectedViewport)
  if (!measurement || !Array.isArray(measurement.items) || measurement.items.length === 0) {
    throw new Error('contrast target measurement items are missing')
  }
  if (!source || typeof source.screenshot !== 'string' || !source.screenshot ||
      !/^[A-F0-9]{64}$/u.test(String(source.screenshotSha256 || '')) ||
      typeof source.captureMode !== 'string' || !source.captureMode ||
      !source.viewport || source.viewport.width !== image.width || source.viewport.height !== image.height ||
      !Number.isFinite(source.listScrollTop) || source.listScrollTop < 0 || !isPositiveRect(source.listRect) ||
      !containsRect({ left: 0, top: 0, right: image.width, bottom: image.height, width: image.width, height: image.height }, source.listRect)) {
    throw new Error('contrast screenshot source mapping is incomplete')
  }
  const out = []
  for (const item of measurement.items) {
    if (!item || typeof item.id !== 'string' || !item.id ||
        !Array.isArray(item.contrastTargets) || item.contrastTargets.length === 0) {
      throw new Error('contrast targets are missing for a measured fixture')
    }
    const seenKinds = new Set()
    for (const target of item.contrastTargets) {
      if (!target || target.fixtureId !== item.id || !CONTRAST_TARGET_KINDS.includes(target.kind) || seenKinds.has(target.kind)) {
        throw new Error('contrast target fixture or kind mapping is invalid')
      }
      seenKinds.add(target.kind)
      if (target.visible !== true) throw new Error('contrast target text is not fully visible in the screenshot')
      if (!isPositiveRect(target.textRect) || !target.textPoint ||
          !containsRect(source.listRect, target.textRect) ||
          !Number.isFinite(target.textPoint.x) || !Number.isFinite(target.textPoint.y) ||
          target.textPoint.x < target.textRect.left || target.textPoint.x > target.textRect.right ||
          target.textPoint.y < target.textRect.top || target.textPoint.y > target.textRect.bottom) {
        throw new Error('contrast target visible text geometry is incomplete')
      }
      if (target.textPoint.x < 0 || target.textPoint.y < 0 ||
          target.textPoint.x >= image.width || target.textPoint.y >= image.height) {
        throw new Error('contrast target text is outside the screenshot')
      }
      if (!target.samplePoint || !Number.isFinite(target.samplePoint.x) || !Number.isFinite(target.samplePoint.y)) {
        throw new Error('contrast background sample point is invalid')
      }
    const foreground = parseCssRgb(target.foreground)
      if (!foreground || foreground.a !== 1 || ![foreground.r, foreground.g, foreground.b].every(Number.isFinite)) {
        throw new Error('cannot resolve opaque foreground color for ' + target.kind + ' on ' + target.fixtureId)
      }
      const background = samplePngPixel(image, target.samplePoint.x, target.samplePoint.y)
      if (background.a !== 255) throw new Error('screenshot background pixel is not opaque for ' + target.kind)
      const ratio = contrastRatio(foreground, background)
      if (!Number.isFinite(ratio)) throw new Error('contrast ratio could not be resolved for ' + target.kind)
      out.push({
        fixtureId: target.fixtureId,
        kind: target.kind,
        foreground: target.foreground,
        background: { r: background.r, g: background.g, b: background.b, a: background.a },
        samplePoint: { x: background.x, y: background.y },
        method: 'PNG pixel sampled immediately before the visible text fragment',
        ratio: Number(ratio.toFixed(3)),
        threshold: 4.5,
        pass: ratio >= 4.5,
        source: {
          screenshot: source.screenshot,
          screenshotSha256: source.screenshotSha256,
          captureMode: source.captureMode,
          viewport: { width: image.width, height: image.height },
          listScrollTop: source.listScrollTop,
          listRect: Object.assign({}, source.listRect),
          textRect: Object.assign({}, target.textRect),
          textPoint: { x: target.textPoint.x, y: target.textPoint.y },
          samplePoint: { x: background.x, y: background.y },
        },
      })
    }
  }
  return out
}

function buildMatrixEvidenceKey(theme, viewport, point) {
  return theme + '-' + viewport.width + 'x' + viewport.height + '-' + point.id
}

function assertImportedFixtureState(observed, fixtures = FIXTURES) {
  if (!observed || observed.origin !== EXPECTED_ORIGIN) throw new Error('fixture import origin mismatch')
  if (observed.hash !== '#/messages') throw new Error('fixture import route is not the Message Center')
  const expectedIds = fixtures.map((item) => item.id).sort()
  const actualIds = Array.isArray(observed.storageIds) ? observed.storageIds.slice().sort() : []
  if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) throw new Error('fixture storage IDs do not match exactly')
  const unreadIds = Array.isArray(observed.unreadIds) ? observed.unreadIds.slice().sort() : []
  if (JSON.stringify(unreadIds) !== JSON.stringify(expectedIds)) throw new Error('fixture read flags do not start unread')
  if (observed.visibleCount !== fixtures.length) throw new Error('fixture visible message count mismatch')
  if (Array.isArray(observed.records) && (observed.records.length !== fixtures.length || observed.records.some((item) => item.read !== false))) {
    throw new Error('fixture records do not match the unread-only isolated seed')
  }
  if (observed.emptyState !== false) throw new Error('message center unexpectedly shows an empty state')
  const expectedContents = fixtures.map((item) => item.content).sort()
  const actualContents = Array.isArray(observed.visibleContents) ? observed.visibleContents.slice().sort() : []
  if (JSON.stringify(actualContents) !== JSON.stringify(expectedContents)) throw new Error('visible message content does not match the exact fixture set')
  return { fixtureIds: expectedIds, unreadCount: fixtures.length }
}

function assertMarkReadOutcome(before, after, fixtureId, fixtures = FIXTURES) {
  const expectedIds = fixtures.map((item) => item.id).sort()
  if (!before || before.summaryCount !== fixtures.length || before.uiUnreadCount !== fixtures.length) throw new Error('mark-read pre-state must have exactly three unread fixtures')
  if (!after || after.summaryCount !== fixtures.length - 1 || after.uiUnreadCount !== fixtures.length - 1) throw new Error('mark-read must reduce unread count by exactly one')
  const records = Array.isArray(after.records) ? after.records : []
  if (JSON.stringify(records.map((item) => item.id).sort()) !== JSON.stringify(expectedIds)) throw new Error('mark-read changed the fixture ID set')
  const target = records.find((item) => item.id === fixtureId)
  if (!target || target.read !== true || target.hasMarkReadButton) throw new Error('marked fixture did not become read in the UI and storage')
  const untouched = records.filter((item) => item.id !== fixtureId)
  if (untouched.some((item) => item.read !== false || !item.hasMarkReadButton)) throw new Error('mark-read changed a non-target fixture')
  if (after.actionCount !== 1) throw new Error('mark-read action count must equal one')
  return { markedId: fixtureId, beforeUnread: fixtures.length, afterUnread: fixtures.length - 1, actionCount: 1 }
}

function isApprovedOwnedPageTargetUrl(value, expectedUrl = EXPECTED_DOCUMENT_ROOT_URL) {
  try {
    const parsed = new URL(value)
    const expected = new URL(expectedUrl)
    return parsed.origin === expected.origin && parsed.pathname === expected.pathname && parsed.search === '' &&
      !parsed.username && !parsed.password &&
      (parsed.hash === '' || PRE_PROOF_ALLOWED_APP_HASHES.includes(parsed.hash))
  } catch (_) {
    return false
  }
}

function selectUniquePageTarget(targets, expectedUrl = EXPECTED_DOCUMENT_ROOT_URL, port = CDP_PORT) {
  const sameOriginPages = (Array.isArray(targets) ? targets : []).filter((target) => {
    if (!target || target.type !== 'page') return false
    try { return new URL(target.url).origin === EXPECTED_ORIGIN } catch (_) { return false }
  })
  if (sameOriginPages.length !== 1) throw new Error('CDP must expose exactly one page target for the owned application origin')
  const target = sameOriginPages[0]
  if (!isApprovedOwnedPageTargetUrl(target.url, expectedUrl)) throw new Error('CDP page target URL is outside the expected application root')
  if (typeof target.webSocketDebuggerUrl !== 'string') throw new Error('CDP page target has no WebSocket debugger URL')
  let wsUrl
  try { wsUrl = new URL(target.webSocketDebuggerUrl) } catch (_) { throw new Error('CDP debugger URL is invalid') }
  if (wsUrl.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(wsUrl.hostname.toLowerCase()) || Number(wsUrl.port) !== port) {
    throw new Error('CDP debugger endpoint is not the approved loopback port')
  }
  if (!/^\/devtools\/page\//u.test(wsUrl.pathname)) throw new Error('CDP target is not a page debugger endpoint')
  return Object.assign({}, target, { loopbackWebSocketUrl: 'ws://127.0.0.1:' + port + wsUrl.pathname })
}

function assertOwnedPageProof(info) {
  const pageLocationAtStart = info && info.pageLocationStart
    ? info.pageLocationStart
    : info ? { href: info.url, origin: info.origin, pathname: info.pathname, search: info.search, hash: info.hash } : null
  const pageLocationAtEnd = info && info.pageLocationEnd ? info.pageLocationEnd : pageLocationAtStart
  const moduleDiagnostic = createPageProofModuleDiagnostic(info)
  if (!info || info.url !== EXPECTED_APP_ROOT_URL || info.origin !== EXPECTED_ORIGIN || info.pathname !== '/' ||
      !isExactPageRootSnapshot(pageLocationAtStart) || !isExactPageRootSnapshot(pageLocationAtEnd)) {
    const error = new Error('live page URL does not match the approved application root')
    if (moduleDiagnostic) error.pageProofDiagnostic = moduleDiagnostic
    error.pageUrlDiagnostic = createPageUrlDiagnostic(info || {})
    throw error
  }
  if (info.moduleEntryCount !== 1 || info.moduleSrc !== '/src/main.ts') {
    const error = new Error('live page module entry does not match the owned app root')
    if (moduleDiagnostic) error.pageProofDiagnostic = moduleDiagnostic
    throw error
  }
  const expectedHash = SOURCE_ANCHORS.find((item) => item.file === 'src/pages/MessageCenterView.vue').sha256
  if (info.sourceStatus !== 200 || info.messageCenterSourceSha256 !== expectedHash) {
    const error = new Error('live Message Center source does not match the owned app root fingerprint')
    error.sourceProofDiagnostic = createPageProofSourceDiagnostic(info)
    throw error
  }
  if (info.htmlLang !== 'zh-CN') throw new Error('live locale differs from the approved R4 preflight locale')
  return Object.freeze({
    verified: true,
    appRoot: OWNED_APP_ROOT,
    url: info.url,
    messageCenterSourceSha256: info.messageCenterSourceSha256,
    moduleSrc: info.moduleSrc,
    ...moduleDiagnostic,
    origin: info.origin,
    pageUrlDiagnostic: createPageUrlDiagnostic(info),
  })
}

function readCurrentPageProofDataFields(value, fields, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(label + ' must be an object')
  }
  const result = Object.create(null)
  for (const field of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field)
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new Error(label + ' contains a missing or accessor field')
    }
    result[field] = descriptor.value
  }
  return result
}

function readCurrentPageProofLocation(snapshot, label) {
  return readCurrentPageProofDataFields(snapshot, ['href', 'origin', 'pathname', 'search', 'hash'], label)
}

function readCurrentPageProofModuleDiagnostic(info, moduleEntryCount) {
  const ownValue = (object, key) => {
    const descriptor = Object.getOwnPropertyDescriptor(object, key)
    return descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined
  }
  const sourceCandidates = ownValue(info, 'moduleCandidates')
  const candidates = []
  if (Array.isArray(sourceCandidates)) {
    const length = ownValue(sourceCandidates, 'length')
    for (let index = 0; index < Math.min(length, PAGE_PROOF_MODULE_CANDIDATE_LIMIT); index += 1) {
      const candidate = ownValue(sourceCandidates, String(index))
      candidates.push(candidate === '/@vite/client' || candidate === '/src/main.ts' ? candidate : '/[other]')
    }
  }
  return createPageProofModuleDiagnostic({
    moduleCandidates: candidates,
    moduleCandidateCount: ownValue(info, 'moduleCandidateCount'),
    moduleCandidatesTruncated: ownValue(info, 'moduleCandidatesTruncated') === true,
    moduleEntryCount,
  })
}

function assertCurrentOwnedPageProof(info, handle) {
  const handleRecord = handle && (typeof handle === 'object' || typeof handle === 'function')
    ? CURRENT_MESSAGE_SOURCE_PROOF_HANDLES.get(handle)
    : null
  if (!handleRecord) throw new Error('current Message Center source proof handle is not registered')

  const observation = readCurrentPageProofDataFields(info, [
    'currentSourceProofId', 'url', 'origin', 'pathname', 'moduleSrc', 'moduleEntryCount',
    'htmlLang', 'sourceStatus', 'sourceParseStatus', 'sourceMatchesCurrent',
    'pageLocationStart', 'pageLocationEnd',
  ], 'current Message Center page proof')
  if (observation.currentSourceProofId !== handleRecord.proofId) {
    throw new Error('current Message Center page proof belongs to a different source handle')
  }

  const pageLocationStart = readCurrentPageProofLocation(observation.pageLocationStart, 'current page start location')
  const pageLocationEnd = readCurrentPageProofLocation(observation.pageLocationEnd, 'current page end location')
  const safeObservation = {
    url: observation.url,
    origin: observation.origin,
    pathname: observation.pathname,
    pageLocationStart,
    pageLocationEnd,
  }
  const moduleDiagnostic = readCurrentPageProofModuleDiagnostic(info, observation.moduleEntryCount)
  if (observation.url !== EXPECTED_APP_ROOT_URL || observation.origin !== EXPECTED_ORIGIN ||
      observation.pathname !== '/' || !isExactPageRootSnapshot(pageLocationStart) ||
      !isExactPageRootSnapshot(pageLocationEnd)) {
    const error = new Error('current Message Center page URL did not remain at the approved application root')
    error.pageUrlDiagnostic = createPageUrlDiagnostic(safeObservation)
    error.pageProofDiagnostic = moduleDiagnostic
    throw error
  }
  if (observation.moduleEntryCount !== 1 || observation.moduleSrc !== '/src/main.ts') {
    const error = new Error('current Message Center page must contain one approved application module')
    error.pageProofDiagnostic = moduleDiagnostic
    throw error
  }
  if (observation.sourceStatus !== 200 || observation.sourceMatchesCurrent !== true ||
      !['raw_source_match', 'vite_export_string'].includes(observation.sourceParseStatus)) {
    throw new Error('served Message Center source does not match this run current source')
  }
  if (observation.htmlLang !== 'zh-CN') {
    throw new Error('current Message Center page locale is not zh-CN')
  }

  const proof = Object.freeze({
    verified: true,
    currentSourceVerified: true,
    url: observation.url,
    origin: observation.origin,
    moduleSrc: observation.moduleSrc,
    moduleEntryCount: observation.moduleEntryCount,
    htmlLang: observation.htmlLang,
    sourceStatus: observation.sourceStatus,
    sourceParseStatus: observation.sourceParseStatus,
    ...moduleDiagnostic,
    pageUrlDiagnostic: createPageUrlDiagnostic(safeObservation),
  })
  CURRENT_MESSAGE_SOURCE_PROOF_HANDLE_BY_PROOF.set(proof, handle)
  return proof
}

function createPageProofModuleDiagnostic(info) {
  if (!info || typeof info !== 'object') return null
  const sourceCandidates = Array.isArray(info.moduleCandidates) ? info.moduleCandidates : []
  const candidates = sourceCandidates.slice(0, PAGE_PROOF_MODULE_CANDIDATE_LIMIT).map((candidate) =>
    candidate === '/@vite/client' || candidate === '/src/main.ts' ? candidate : '/[other]')
  const candidateCount = Number.isSafeInteger(info.moduleCandidateCount) && info.moduleCandidateCount >= 0
    ? info.moduleCandidateCount
    : sourceCandidates.length
  const entryCount = Number.isSafeInteger(info.moduleEntryCount) && info.moduleEntryCount >= 0
    ? info.moduleEntryCount
    : 0
  return Object.freeze({
    moduleCandidates: candidates,
    moduleCandidateCount: candidateCount,
    moduleCandidatesTruncated: info.moduleCandidatesTruncated === true || candidateCount > candidates.length,
    moduleEntryCount: entryCount,
  })
}

function isExactPageRootSnapshot(snapshot) {
  return classifyPageLocationSnapshot(snapshot).matchesExpectedRoot
}

function unavailablePageLocationDiagnostic(hrefLength = 0) {
  return Object.freeze({
    matchesExpectedRoot: false,
    origin: 'unavailable',
    pathname: 'unavailable',
    hash: 'unavailable',
    query: 'unavailable',
    credentials: 'unavailable',
    hrefLength,
  })
}

function classifyPageLocationSnapshot(snapshot) {
  if (!snapshot || typeof snapshot.href !== 'string') return unavailablePageLocationDiagnostic()
  const hrefLength = Math.min(snapshot.href.length, 2048)
  try {
    const parsed = new URL(snapshot.href)
    const fieldsMatch = (snapshot.origin === undefined || snapshot.origin === parsed.origin) &&
      (snapshot.pathname === undefined || snapshot.pathname === parsed.pathname) &&
      (snapshot.search === undefined || snapshot.search === parsed.search) &&
      (snapshot.hash === undefined || snapshot.hash === parsed.hash)
    const matchesExpectedRoot = fieldsMatch && snapshot.href === EXPECTED_APP_ROOT_URL &&
      parsed.href === EXPECTED_APP_ROOT_URL && parsed.origin === EXPECTED_ORIGIN && parsed.pathname === '/' &&
      parsed.search === '' && parsed.hash === EXPECTED_APP_ROOT_HASH && !parsed.username && !parsed.password
    return Object.freeze({
      matchesExpectedRoot,
      origin: parsed.origin === EXPECTED_ORIGIN ? 'approved' : 'other',
      pathname: parsed.pathname === '/' ? 'root' : 'other',
      hash: parsed.hash === EXPECTED_APP_ROOT_HASH
        ? 'canonical_root'
        : parsed.hash === '' ? 'empty' : PRE_PROOF_ALLOWED_APP_HASHES.includes(parsed.hash) ? 'approved_internal' : 'other',
      query: parsed.search === '' ? 'empty' : 'present',
      credentials: parsed.username || parsed.password ? 'present' : 'absent',
      hrefLength,
    })
  } catch (_) {
    return Object.freeze({
      matchesExpectedRoot: false,
      origin: 'invalid',
      pathname: 'invalid',
      hash: 'invalid',
      query: 'invalid',
      credentials: 'unknown',
      hrefLength,
    })
  }
}

function sanitizePageLocationDiagnostic(info) {
  if (!info || typeof info !== 'object') return unavailablePageLocationDiagnostic()
  const allowed = (value, values) => values.includes(value) ? value : 'unavailable'
  return Object.freeze({
    matchesExpectedRoot: info.matchesExpectedRoot === true,
    origin: allowed(info.origin, ['approved', 'other', 'invalid', 'unavailable']),
    pathname: allowed(info.pathname, ['root', 'other', 'invalid', 'unavailable']),
    hash: allowed(info.hash, ['canonical_root', 'empty', 'approved_internal', 'other', 'invalid', 'unavailable']),
    query: allowed(info.query, ['empty', 'present', 'invalid', 'unavailable']),
    credentials: allowed(info.credentials, ['present', 'absent', 'unknown', 'unavailable']),
    hrefLength: Number.isSafeInteger(info.hrefLength) && info.hrefLength >= 0
      ? Math.min(info.hrefLength, 2048)
      : 0,
  })
}

function createPageUrlDiagnostic(info) {
  const previous = info && info.pageUrlDiagnostic ? info.pageUrlDiagnostic : info || {}
  const fallbackStart = info && typeof info.url === 'string'
    ? { href: info.url, origin: info.origin, pathname: info.pathname, search: info.search, hash: info.hash }
    : null
  const proofStart = info && info.pageLocationStart
    ? classifyPageLocationSnapshot(info.pageLocationStart)
    : previous.proofStart
      ? sanitizePageLocationDiagnostic(previous.proofStart)
      : classifyPageLocationSnapshot(fallbackStart)
  const proofEnd = info && info.pageLocationEnd
    ? classifyPageLocationSnapshot(info.pageLocationEnd)
    : previous.proofEnd
      ? sanitizePageLocationDiagnostic(previous.proofEnd)
      : unavailablePageLocationDiagnostic()
  const beforeFixtureInjection = info && info.pageLocationAtInjection
    ? classifyPageLocationSnapshot(info.pageLocationAtInjection)
    : previous.beforeFixtureInjection
      ? sanitizePageLocationDiagnostic(previous.beforeFixtureInjection)
      : unavailablePageLocationDiagnostic()
  return Object.freeze({
    expectedRootUrl: EXPECTED_APP_ROOT_URL,
    proofStart,
    proofEnd,
    beforeFixtureInjection,
  })
}

function createPageProofSourceDiagnostic(info) {
  if (!info || typeof info !== 'object') return null
  const parseStatus = SOURCE_PROOF_PARSE_STATUSES.includes(info.sourceParseStatus)
    ? info.sourceParseStatus
    : 'response_error'
  const sourceStatus = Number.isInteger(info.sourceStatus) && info.sourceStatus >= 0 && info.sourceStatus <= 599
    ? info.sourceStatus
    : null
  const sourceResponseLength = Number.isSafeInteger(info.sourceResponseLength) && info.sourceResponseLength >= 0
    ? info.sourceResponseLength
    : 0
  const safeHash = (value) => typeof value === 'string' && /^[A-F0-9]{64}$/u.test(value) ? value : ''
  return Object.freeze({
    sourceStatus,
    sourceParseStatus: parseStatus,
    sourceResponseLength,
    sourceResponseSha256: safeHash(info.sourceResponseSha256),
    messageCenterSourceSha256: safeHash(info.messageCenterSourceSha256),
  })
}

function isPositiveRect(rect) {
  return Boolean(rect) &&
    ['left', 'top', 'right', 'bottom', 'width', 'height'].every((field) => Number.isFinite(rect[field])) &&
    rect.width > 0 && rect.height > 0
}

function containsRect(outer, inner, tolerance = 1) {
  return isPositiveRect(outer) && isPositiveRect(inner) &&
    inner.left >= outer.left - tolerance && inner.right <= outer.right + tolerance &&
    inner.top >= outer.top - tolerance && inner.bottom <= outer.bottom + tolerance
}

function assertTallReachabilityEvidence(target, measure, expected) {
  const proof = target && target.tallReachability
  if (!proof || proof.fixtureId !== target.id || proof.capturePointId !== expected.point.id ||
      !Number.isFinite(proof.rowHeight) || Math.abs(proof.rowHeight - target.itemRect.height) > 1 ||
      !Number.isFinite(proof.listHeight) || Math.abs(proof.listHeight - measure.list.clientHeight) > 1) {
    throw new Error('tall message reachability evidence is incomplete')
  }
  const samples = Array.isArray(target.contrastSamples) ? target.contrastSamples : []
  const textSample = (kind) => samples.find((sample) => sample && sample.fixtureId === target.id && sample.kind === kind)
  const title = textSample('title')
  const body = textSample('body')
  const time = textSample('time')
  const validTextSegment = (sample) => Boolean(sample && sample.pass === true && sample.threshold === 4.5 &&
    sample.source && sample.source.screenshot && /^[A-F0-9]{64}$/u.test(String(sample.source.screenshotSha256 || '')) &&
    sample.source.viewport && sample.source.viewport.width === expected.viewport.width &&
    sample.source.viewport.height === expected.viewport.height && Number.isFinite(sample.source.listScrollTop) &&
    isPositiveRect(sample.source.listRect) && isPositiveRect(sample.source.textRect) &&
    containsRect({ left: 0, top: 0, right: expected.viewport.width, bottom: expected.viewport.height,
      width: expected.viewport.width, height: expected.viewport.height }, sample.source.listRect) &&
    containsRect(sample.source.listRect, sample.source.textRect))
  if (!validTextSegment(title) || !validTextSegment(body) || !validTextSegment(time) ||
      Math.abs(title.source.listScrollTop - time.source.listScrollTop) > 64) {
    throw new Error('tall message top or body text segment evidence is incomplete')
  }
  const action = proof.actions
  const actionNames = ['标为已读', '复制消息', '删除消息']
  const viewportRect = { left: 0, top: 0, right: expected.viewport.width, bottom: expected.viewport.height,
    width: expected.viewport.width, height: expected.viewport.height }
  const nearRect = (left, right) => isPositiveRect(left) && isPositiveRect(right) &&
    ['left', 'top', 'right', 'bottom'].every((key) => Math.abs(left[key] - right[key]) <= 1)
  if (!action || action.fixtureId !== target.id || action.visible !== true ||
      typeof action.screenshot !== 'string' || !action.screenshot ||
      !/^[A-F0-9]{64}$/u.test(String(action.screenshotSha256 || '')) ||
      !action.viewport || action.viewport.width !== expected.viewport.width || action.viewport.height !== expected.viewport.height ||
      !Number.isFinite(action.listScrollTop) || action.listScrollTop < 0 ||
      action.listScrollTop > measure.list.scrollHeight - measure.list.clientHeight + 1 ||
      !nearRect(action.listRect, measure.list.rect) || !containsRect(viewportRect, action.listRect) ||
      !isPositiveRect(action.rowRect) || Math.abs(action.rowRect.height - proof.rowHeight) > 1 ||
      !isPositiveRect(action.actionsRect) || !containsRect(action.rowRect, action.actionsRect) ||
      !containsRect(action.listRect, action.actionsRect) || !containsRect(viewportRect, action.actionsRect) ||
      JSON.stringify(action.buttonNames) !== JSON.stringify(actionNames) ||
      !Array.isArray(action.buttonDisabled) || action.buttonDisabled.length !== actionNames.length ||
      action.buttonDisabled.some((disabled) => disabled !== false) ||
      !Array.isArray(action.buttonVisible) || action.buttonVisible.length !== actionNames.length ||
      action.buttonVisible.some((visible) => visible !== true) ||
      !Array.isArray(action.buttonHitTargets) || action.buttonHitTargets.length !== actionNames.length ||
      action.buttonHitTargets.some((hit) => hit !== true) ||
      !Array.isArray(action.buttonRects) || action.buttonRects.length !== actionNames.length ||
      action.buttonRects.some((rect) => !containsRect(action.actionsRect, rect) ||
        !containsRect(action.listRect, rect) || !containsRect(viewportRect, rect))) {
    throw new Error('tall message action segment is not fully reachable and visible')
  }
  if (body.source.listScrollTop < Math.min(title.source.listScrollTop, time.source.listScrollTop) - 1 ||
      action.listScrollTop < body.source.listScrollTop - 1) {
    throw new Error('tall message segment sequence is inconsistent')
  }
}

function assertVisualEvidence(evidence, expected) {
  if (!evidence || !evidence.measurement) throw new Error('visual evidence measurement is missing')
  const measure = evidence.measurement
  if (measure.route.hash !== '#/messages') throw new Error('visual evidence route is not the Message Center')
  if (measure.viewport.innerWidth !== expected.viewport.width || measure.viewport.innerHeight !== expected.viewport.height ||
      !Number.isFinite(measure.viewport.devicePixelRatio) || measure.viewport.devicePixelRatio < expected.viewport.deviceScaleFactor) {
    throw new Error('live viewport scale is below 1x or does not match the requested matrix cell')
  }
  if (measure.theme.dataTheme !== expected.theme || measure.theme.dataThemePack !== expected.theme) throw new Error('live A/B/D theme state mismatch')
  if (measure.page.visible !== true || measure.list.visible !== true || !Array.isArray(measure.items) ||
      measure.items.length !== FIXTURES.length) throw new Error('Message Center page, list or fixture geometry is incomplete')
  if (measure.document.scrollWidth > measure.document.clientWidth || measure.list.scrollWidth > measure.list.clientWidth) throw new Error('horizontal overflow detected')
  if (!Number.isFinite(measure.list.clientHeight) || !Number.isFinite(measure.list.scrollHeight) ||
      measure.list.scrollHeight <= measure.list.clientHeight + 1) throw new Error('message list is not vertically scrollable for the fixture set')
  if (!Array.isArray(measure.scrollOwners) || measure.scrollOwners.length !== 1 || measure.scrollOwners[0] !== SELECTORS.list) {
    throw new Error('message flow does not have exactly one list scroll owner')
  }
  const byId = Object.fromEntries(measure.items.map((item) => [item.id, item]))
  if (!byId[FIXTURES[0].id] || !byId[FIXTURES[1].id] || !byId[FIXTURES[2].id]) throw new Error('visual measurement does not contain all fixture IDs')
  const shortWidth = byId[FIXTURES[0].id].bubbleRect.width
  const mediumWidth = byId[FIXTURES[1].id].bubbleRect.width
  const longItem = byId[FIXTURES[2].id]
  const longWidth = longItem.bubbleRect.width
  const listRect = measure.list.rect
  if (!isPositiveRect(listRect) || !Number.isFinite(measure.rootFontSizePx) || measure.rootFontSizePx <= 0) {
    throw new Error('live list bounds or root font scale are missing')
  }
  const bubbleMaximumPx = BUBBLE_MAX_WIDTH_REM * measure.rootFontSizePx
  const actionNames = ['标为已读', '复制消息', '删除消息']
  for (const item of measure.items) {
    const bubbleRect = item.bubbleRect
    const itemRect = item.itemRect
    if (!isPositiveRect(bubbleRect)) throw new Error('every bubble width must be finite and positive')
    if (!isPositiveRect(itemRect)) throw new Error('live message item width must be finite and positive')
    if (Math.abs(itemRect.width - bubbleRect.width) > BUBBLE_WIDTH_TOLERANCE_PX) {
      throw new Error('R20 message item and bubble must share the same content-width geometry')
    }
    if (bubbleRect.width > bubbleMaximumPx + BUBBLE_WIDTH_TOLERANCE_PX) throw new Error('message bubble exceeds the live 34rem maximum')
    if (bubbleRect.left < listRect.left - BUBBLE_WIDTH_TOLERANCE_PX ||
        bubbleRect.right > listRect.right + BUBBLE_WIDTH_TOLERANCE_PX) {
      throw new Error('message bubble is outside the live list width')
    }
    if (item.bubbleStyle.alignSelf !== 'flex-start') throw new Error('message bubble is not aligned to the single-sided start')
    if (item.bubbleStyle.boxShadow !== 'none') throw new Error('message bubble has a box shadow')
    if (item.forbiddenContentCount !== 0) throw new Error('message bubble contains a chat composer or avatar')

    const materialRects = [item.statusRect, item.typeRect, item.timeRect, item.titleRect, item.textRect, item.actionsRect]
    if (materialRects.some((rect) => !isPositiveRect(rect))) throw new Error('required message geometry is incomplete')
    if (materialRects.some((rect) => !containsRect(bubbleRect, rect))) throw new Error('message status, text or action geometry is outside the bubble')
    if (!item.text || !Number.isFinite(item.text.clientWidth) || item.text.clientWidth <= 0 ||
        !Number.isFinite(item.text.scrollWidth)) throw new Error('message body wrapping evidence is incomplete')
    if (item.text.scrollWidth > item.text.clientWidth) throw new Error('message text overflows horizontally')
    if (!item.scrollOwner || item.scrollOwner !== SELECTORS.list || !Array.isArray(item.buttonNames) ||
        !Array.isArray(item.buttonRects) || !Array.isArray(item.buttonDisabled) ||
        item.buttonRects.length !== actionNames.length || item.buttonNames.length !== actionNames.length ||
        item.buttonDisabled.length !== actionNames.length) throw new Error('scroll or accessible action evidence is incomplete')
    if (JSON.stringify(item.buttonNames) !== JSON.stringify(actionNames)) throw new Error('mark-read/copy/delete action names do not match the message contract')
    if (item.buttonDisabled.some((disabled) => disabled !== false)) throw new Error('every action button must be enabled')
    if (item.buttonRects.some((rect) => !isPositiveRect(rect))) throw new Error('message action button geometry is incomplete')
    if (item.buttonRects.some((rect) => !containsRect(bubbleRect, rect))) throw new Error('action button is clipped by the message bubble')
    if (!Array.isArray(item.contrastTargets) || item.contrastTargets.length !== CONTRAST_TARGET_KINDS.length ||
        item.contrastTargets.some((target) => !target || target.fixtureId !== item.id || !CONTRAST_TARGET_KINDS.includes(target.kind)) ||
        new Set(item.contrastTargets.map((target) => target.kind)).size !== CONTRAST_TARGET_KINDS.length) {
      throw new Error('text contrast targets are incomplete or duplicated')
    }
    const contrastSamples = Array.isArray(item.contrastSamples) ? item.contrastSamples : []
    if (contrastSamples.length !== CONTRAST_TARGET_KINDS.length ||
        new Set(contrastSamples.map((sample) => sample && sample.kind)).size !== CONTRAST_TARGET_KINDS.length ||
        CONTRAST_TARGET_KINDS.some((kind) => !contrastSamples.some((sample) => sample && sample.kind === kind))) {
      throw new Error('text contrast evidence is incomplete or below 4.5:1')
    }
    for (const sample of contrastSamples) {
      const source = sample && sample.source
      const background = sample && sample.background
      if (!sample || sample.fixtureId !== item.id || sample.pass !== true || sample.threshold !== 4.5 ||
          !Number.isFinite(sample.ratio) || sample.ratio < 4.5 || !source ||
          typeof source.screenshot !== 'string' || !source.screenshot ||
          !/^[A-F0-9]{64}$/u.test(String(source.screenshotSha256 || '')) ||
          !source.viewport || source.viewport.width !== expected.viewport.width || source.viewport.height !== expected.viewport.height ||
          !Number.isFinite(source.listScrollTop) || source.listScrollTop < 0 || !isPositiveRect(source.listRect) ||
          !containsRect({ left: 0, top: 0, right: expected.viewport.width, bottom: expected.viewport.height,
            width: expected.viewport.width, height: expected.viewport.height }, source.listRect) ||
          !isPositiveRect(source.textRect) || !containsRect(source.listRect, source.textRect) ||
          !source.textPoint || !Number.isFinite(source.textPoint.x) || !Number.isFinite(source.textPoint.y) ||
          source.textPoint.x < 0 || source.textPoint.y < 0 || source.textPoint.x >= expected.viewport.width || source.textPoint.y >= expected.viewport.height ||
          !source.samplePoint || !Number.isFinite(source.samplePoint.x) || !Number.isFinite(source.samplePoint.y) ||
          source.samplePoint.x < 0 || source.samplePoint.y < 0 || source.samplePoint.x >= expected.viewport.width || source.samplePoint.y >= expected.viewport.height ||
          !background || background.a !== 255 || ![background.r, background.g, background.b].every(Number.isFinite)) {
        throw new Error('text contrast evidence is incomplete or below 4.5:1')
      }
    }
    if (!item.beforePseudo || typeof item.beforePseudo !== 'object' || !isPositiveRect(item.beforePseudo.rect) ||
        !item.afterPseudo || typeof item.afterPseudo !== 'object') throw new Error('message material pseudo-element evidence is missing')
  }
  if (mediumWidth - shortWidth <= BUBBLE_WIDTH_TOLERANCE_PX || longWidth - shortWidth <= BUBBLE_WIDTH_TOLERANCE_PX) {
    throw new Error('short bubble must be materially narrower than medium and long')
  }
  if (mediumWidth - longWidth > BUBBLE_WIDTH_TOLERANCE_PX) throw new Error('long bubble is materially narrower than medium')
  if (longItem.textCodePoints < 700 || longItem.textLineCount < 2 || longItem.text.overflowWrap !== 'anywhere') {
    throw new Error('long message must wrap across multiple lines')
  }
  let targetPoint = expected.point.kind === 'fixture'
    ? byId[expected.point.fixtureId]
    : null
  if (expected.point.kind === 'bottom') {
    const domOrders = measure.items.map((item) => item && item.domOrder)
    if (domOrders.some((domOrder) => !Number.isSafeInteger(domOrder) || domOrder < 0) ||
        new Set(domOrders).size !== measure.items.length) {
      throw new Error('bottom target DOM order is missing or ambiguous')
    }
    const domOrderedItems = measure.items.slice().sort((left, right) => left.domOrder - right.domOrder)
    for (let index = 1; index < domOrderedItems.length; index += 1) {
      if (domOrderedItems[index - 1].itemRect.bottom > domOrderedItems[index].itemRect.top) {
        throw new Error('bottom target DOM row geometry overlaps or contradicts DOM order')
      }
    }
    targetPoint = domOrderedItems[domOrderedItems.length - 1] || null
    if (!targetPoint) throw new Error('bottom target DOM order is missing or ambiguous')
  }
  if (targetPoint) {
    const tallerThanList = targetPoint.itemRect.height > measure.list.clientHeight + 1
    if (tallerThanList) assertTallReachabilityEvidence(targetPoint, measure, expected)
    else if (targetPoint.withinListViewport !== true) throw new Error('target message geometry is outside the list viewport')
  } else if (expected.point.kind === 'bottom') {
    throw new Error('bottom target DOM order is missing or ambiguous')
  }
  if (expected.point.kind === 'bottom' && measure.list.atBottom !== true) throw new Error('bottom state predicate failed')
  if (expected.point.kind === 'initial' && measure.list.scrollTop !== 0) throw new Error('initial list state is not at the top')
  if (expected.point.id === 'initial') {
    const focusedItems = measure.items.filter((item) => item && item.focusVisible === true)
    const focusOwner = focusedItems.length === 1 ? focusedItems[0] : null
    const hasFocusRing = (snapshot, name, fixtureId, actionClass) => {
      const rect = snapshot && snapshot.rect
      const outlineWidth = snapshot ? Number.parseFloat(snapshot.outlineWidth) : Number.NaN
      return Boolean(snapshot && snapshot.tag === 'button' && snapshot.accessibleName === name &&
        typeof snapshot.className === 'string' && snapshot.className.split(/\s+/u).includes(actionClass) &&
        snapshot.fixtureId === fixtureId &&
        snapshot.focusVisible === true && snapshot.outlineStyle !== 'none' && Number.isFinite(outlineWidth) && outlineWidth > 0 &&
        rect && Number.isFinite(rect.x) && Number.isFinite(rect.y) && Number.isFinite(rect.width) && Number.isFinite(rect.height) &&
        rect.width > 0 && rect.height > 0 && rect.x >= 0 && rect.y >= 0 &&
        rect.x + rect.width <= expected.viewport.width && rect.y + rect.height <= expected.viewport.height)
    }
    const focusTrace = measure.focusTrace || {}
    const actionClassByName = new Map([
      ['标为已读', 'action-mark-read'], ['复制消息', 'action-copy'], ['删除消息', 'action-delete'],
    ])
    const focusedOwnerHasRing = focusOwner && focusOwner.focusOutline && focusOwner.focusOutline.style !== 'none' &&
      Number.isFinite(Number.parseFloat(focusOwner.focusOutline.width)) && Number.parseFloat(focusOwner.focusOutline.width) > 0
    if (!Array.isArray(focusTrace.tab) || !Array.isArray(focusTrace.shiftTab) ||
        !focusOwner || !focusedOwnerHasRing ||
        !focusTrace.tab.some((item) => hasFocusRing(item, '标为已读', focusOwner.id, 'action-mark-read')) ||
        !focusTrace.tab.some((item) => hasFocusRing(item, '复制消息', focusOwner.id, 'action-copy')) ||
        !focusTrace.tab.some((item) => hasFocusRing(item, '删除消息', focusOwner.id, 'action-delete')) ||
        !focusTrace.shiftTab.some((item) => item && item.tag === 'button' && actionClassByName.has(item.accessibleName) &&
          hasFocusRing(item, item.accessibleName, focusOwner.id, actionClassByName.get(item.accessibleName))) ||
        !hasFocusRing(focusTrace.returnToAction, '删除消息', focusOwner.id, 'action-delete')) {
      throw new Error('keyboard focus evidence is incomplete or lacks a visible focus ring on message actions')
    }
  }
  return true
}

async function runVisualSequence(ops) {
  const proof = await ops.verifyOwnedPage()
  await ops.injectFixtures(proof)
  await ops.reloadPage()
  if (typeof ops.waitForReloadedReadiness !== 'function') throw new TypeError('reload app readiness gate is required')
  await ops.waitForReloadedReadiness()
  await ops.routeToMessages()
  const imported = assertImportedFixtureState(await ops.readFixtureState())
  const snapshots = []
  for (const theme of THEMES) {
    await ops.openSettings()
    await ops.selectThemeThroughSettings(theme)
    await ops.verifyTheme(theme)
    await ops.routeToMessages()
    for (const viewport of VIEWPORTS) {
      await ops.setViewport(viewport)
      for (const point of CAPTURE_POINTS) {
        await ops.positionList(point)
        const cell = { theme, viewport, point }
        const focusTrace = typeof ops.captureFocusForFirstCell === 'function'
          ? await ops.captureFocusForFirstCell(cell)
          : { tab: [], shiftTab: [] }
        if (point.id === 'initial') {
          const restored = await ops.positionList(point)
          if (!restored || restored.scrollTop !== 0) throw new Error('initial list did not return to scrollTop 0 after keyboard focus evidence')
        }
        const evidence = await ops.captureCell(cell, focusTrace)
        assertVisualEvidence(evidence, { theme, viewport, point })
        snapshots.push(evidence.fileBase)
      }
    }
  }
  const markFixture = FIXTURES[0]
  await ops.captureActionState('before')
  const before = await ops.readActionState()
  if (before.summaryCount !== FIXTURES.length || before.uiUnreadCount !== FIXTURES.length) throw new Error('mark-read pre-state count is not exactly three')
  await ops.markReadOnce(markFixture)
  const after = await ops.readActionState()
  const markRead = assertMarkReadOutcome(before, after, markFixture.id)
  await ops.captureActionState('after')
  await ops.verifyActionLedger()
  return {
    status: 'visual-evidence-captured',
    fixtureIds: imported.fixtureIds,
    snapshots,
    matrixCells: buildVisualMatrix().length,
    markRead,
    forbiddenActions: FORBIDDEN_ACTIONS.map((action) => ({ action, count: 0 })),
  }
}

async function runWithFailureBoundary(options) {
  let value
  let primaryError = null
  const persistenceErrors = []
  try {
    value = await options.runActions()
  } catch (error) {
    primaryError = error instanceof Error ? error : new Error(String(error))
  }
  if (primaryError) {
    const mayCapture = typeof options.canCaptureFailureScreenshot === 'function'
      ? options.canCaptureFailureScreenshot(primaryError)
      : Boolean(options.canCaptureFailureScreenshot)
    if (mayCapture && !primaryError.noScreenshotRetry) {
      try { await options.captureFailureScreenshot(primaryError) } catch (error) {
        persistenceErrors.push('failure screenshot: ' + (error && error.message ? error.message : String(error)))
      }
    }
    try { await options.writeFailureJson(primaryError, persistenceErrors) } catch (error) {
      persistenceErrors.push('failure JSON: ' + (error && error.message ? error.message : String(error)))
    }
  }
  let cleanupResult
  try {
    cleanupResult = await options.cleanup()
  } catch (error) {
    const cleanupError = error instanceof Error ? error : new Error(String(error))
    if (!primaryError) {
      primaryError = cleanupError
      try { await options.writeFailureJson(primaryError, persistenceErrors) } catch (writeError) {
        persistenceErrors.push('failure JSON: ' + (writeError && writeError.message ? writeError.message : String(writeError)))
      }
    } else primaryError.cleanupError = cleanupError
  }
  if (primaryError) {
    if (persistenceErrors.length) primaryError.persistenceErrors = persistenceErrors
    throw primaryError
  }
  return { value, cleanupResult }
}

function assertPortsAvailable(ports, probe) {
  return (async () => {
    for (const port of ports) {
      if (await probe(port) !== true) throw new Error('required task port is already occupied: ' + port)
    }
    return true
  })()
}

function checkPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => server.close((error) => error ? reject(error) : resolve(true)))
  })
}

function assertNoReparsePath(target, options = {}) {
  return readPathChain(target, Object.assign({}, options, { allowMissingFinal: false }))
}

function readCurrentMessageSourceProofOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('current Message Center source options must be a plain object')
  }
  const prototype = Object.getPrototypeOf(options)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error('current Message Center source options must be a plain object')
  }
  const descriptors = Object.getOwnPropertyDescriptors(options)
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== 'string' || !['fsApi', 'pathApi'].includes(key)) {
      throw new Error('current Message Center source options only accept controlled fs/path seams')
    }
    if (!Object.prototype.hasOwnProperty.call(descriptors[key], 'value')) {
      throw new Error('current Message Center source seams must be data properties')
    }
  }
  const fsApi = descriptors.fsApi ? (descriptors.fsApi.value === undefined ? fs : descriptors.fsApi.value) : fs
  const pathApi = descriptors.pathApi ? (descriptors.pathApi.value === undefined ? path : descriptors.pathApi.value) : path
  if (!fsApi || (typeof fsApi !== 'object' && typeof fsApi !== 'function') ||
      !pathApi || (typeof pathApi !== 'object' && typeof pathApi !== 'function')) {
    throw new Error('current Message Center source seams are invalid')
  }
  return { fsApi, pathApi }
}

function createCurrentMessageSourceProof(options = {}) {
  const { fsApi, pathApi } = readCurrentMessageSourceProofOptions(options)
  const appRoot = pathApi.resolve(__dirname, '..')
  const pagePath = pathApi.resolve(appRoot, MESSAGE_CENTER_SOURCE_CONTRACT.pageFile)
  if (!isStrictDescendant(appRoot, pagePath, pathApi)) {
    throw new Error('current Message Center page path is outside its script-adjacent app root')
  }

  let realRoot
  try {
    realRoot = fsApi.realpathSync(appRoot)
  } catch (_) {
    throw new Error('current Message Center app root cannot be resolved as a plain path')
  }
  if (pathKey(realRoot, pathApi) !== pathKey(appRoot, pathApi)) {
    throw new Error('current Message Center app root resolves through a link or alternate path')
  }

  let rootPath
  let sourcePath
  try {
    rootPath = assertNoReparsePath(appRoot, { fsApi, pathApi })
    sourcePath = assertNoReparsePath(pagePath, { fsApi, pathApi })
  } catch (_) {
    throw new Error('current Message Center source path must contain only plain in-root components')
  }
  if (!rootPath.stat.isDirectory()) throw new Error('current Message Center app root is not a directory')
  if (!sourcePath.stat.isFile()) throw new Error('current Message Center source is not a regular file')

  let sourceContents
  try {
    sourceContents = fsApi.readFileSync(pagePath)
  } catch (_) {
    throw new Error('current Message Center source could not be read')
  }
  const sourceText = typeof sourceContents === 'string'
    ? sourceContents
    : Buffer.isBuffer(sourceContents)
      ? sourceContents.toString('utf8')
      : null
  if (sourceText === null) throw new Error('current Message Center source must be UTF-8 text')
  assertMessageCenterSourceInventory(sourceText)

  if (!Number.isSafeInteger(currentMessageSourceProofSequence + 1)) {
    throw new Error('current Message Center source proof handles are exhausted')
  }
  const proofId = 'message-current-source-' + String(++currentMessageSourceProofSequence)
  const handle = Object.freeze(Object.create(null))
  CURRENT_MESSAGE_SOURCE_PROOF_HANDLES.set(handle, Object.freeze({ sourceText, proofId }))
  return handle
}

function verifyOwnedSourceRoot(options = {}) {
  const fsApi = options.fsApi || fs
  const pathApi = options.pathApi || path
  const appRoot = options.appRoot || OWNED_APP_ROOT
  const realRoot = fsApi.realpathSync(appRoot)
  if (pathKey(realRoot, pathApi) !== pathKey(appRoot, pathApi)) throw new Error('owned app root resolves through a link or alternate path')
  assertNoReparsePath(appRoot, { fsApi, pathApi })
  const verified = []
  for (const anchor of SOURCE_ANCHORS) {
    const filePath = pathApi.join(appRoot, anchor.file)
    const result = assertNoReparsePath(filePath, { fsApi, pathApi })
    if (!result.stat.isFile()) throw new Error('owned source anchor is not a regular file: ' + anchor.file)
    const contents = fsApi.readFileSync(filePath)
    const actual = crypto.createHash('sha256').update(contents).digest('hex').toUpperCase()
    if (actual !== anchor.sha256) throw new Error('owned source anchor changed: ' + anchor.file)
    if (anchor.file === MESSAGE_CENTER_SOURCE_CONTRACT.pageFile) assertMessageCenterSourceInventory(contents.toString('utf8'), true)
    verified.push({ file: anchor.file, sha256: actual })
  }
  return { appRoot, verified }
}

function createSessionLayout(sessionRoot, options = {}) {
  const fsApi = options.fsApi || fs
  const pathApi = options.pathApi || path
  const root = assertFreshSessionLocation(sessionRoot, options).sessionRoot
  fsApi.mkdirSync(root)
  assertNoReparsePath(root, { fsApi, pathApi })
  const layout = {
    root,
    tempData: path.join(root, 'data-root'),
    saveData: path.join(root, 'data-root', 'SaveData'),
    chromiumProfile: path.join(root, 'chromium-user-data'),
    evidence: path.join(root, 'evidence'),
    ownership: path.join(root, 'ownership.json'),
  }
  fsApi.mkdirSync(layout.tempData)
  fsApi.mkdirSync(layout.saveData)
  fsApi.mkdirSync(layout.chromiumProfile)
  fsApi.mkdirSync(layout.evidence)
  for (const directory of [layout.tempData, layout.saveData, layout.chromiumProfile, layout.evidence]) {
    const checked = assertNoReparsePath(directory, { fsApi, pathApi })
    if (!checked.stat.isDirectory()) throw new Error('session path is not a directory: ' + directory)
  }
  if (fsApi.readdirSync(layout.saveData).length !== 0 || fsApi.readdirSync(layout.chromiumProfile).length !== 0) throw new Error('isolated SaveData or Chromium profile is not empty')
  const probePath = path.join(layout.saveData, '.r5-write-probe')
  fsApi.writeFileSync(probePath, 'r5 isolated write probe\n', { flag: 'wx' })
  fsApi.unlinkSync(probePath)
  return layout
}

function makeRunNonce() {
  return crypto.randomUUID()
}

function writeNewJson(filePath, value) {
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' })
}

function updateOwnedJson(filePath, nonce, value) {
  const checked = assertNoReparsePath(filePath)
  if (!checked.stat.isFile()) throw new Error('ownership marker is not a regular file')
  const current = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  if (current.runNonce !== nonce || current.runner !== RUNNER_ID) throw new Error('ownership marker was replaced or belongs to another run')
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'w' })
}

function launcherArguments(layout) {
  return [
    path.join(OWNED_APP_ROOT, 'scripts', 'electron-dev.cjs'),
    '--temp-data', layout.tempData,
    '--port', String(VITE_PORT),
    '--timeout', '30000',
    '--',
    '--user-data-dir=' + layout.chromiumProfile,
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=' + CDP_PORT,
  ]
}

function launcherOwnerRecord(layout, nonce) {
  return {
    runner: RUNNER_ID,
    runNonce: nonce,
    status: 'PREPARED',
    createdAt: new Date().toISOString(),
    appRoot: OWNED_APP_ROOT,
    sessionRoot: layout.root,
    tempDataRoot: layout.tempData,
    isolatedSaveData: layout.saveData,
    chromiumProfile: layout.chromiumProfile,
    evidenceRoot: layout.evidence,
    launcherPath: path.join(OWNED_APP_ROOT, 'scripts', 'electron-dev.cjs'),
    launcherPid: null,
    ownedPids: [],
    ports: TASK_PORTS,
    gpuMode: 'normal-default',
    smokeMode: false,
  }
}

function appendLaunchLog(state, channel, chunk) {
  state.launchLogParts.push({ at: new Date().toISOString(), channel, text: String(chunk) })
  if (state.launchLogPath && !state.launchLogWriteFailed) {
    try { fs.appendFileSync(state.launchLogPath, chunk, { encoding: 'utf8' }) } catch (error) {
      state.launchLogWriteFailed = true
      state.launchLogParts.push({ at: new Date().toISOString(), channel: 'harness', text: 'launch log persistence failed: ' + error.message })
    }
  }
}

function startLauncher(state, environment) {
  const args = launcherArguments(state.layout)
  state.launcherCommand = [process.execPath].concat(args)
  state.launcher = spawn(process.execPath, args, {
    cwd: OWNED_APP_ROOT,
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  state.launcher.stdout.on('data', (chunk) => appendLaunchLog(state, 'stdout', chunk))
  state.launcher.stderr.on('data', (chunk) => appendLaunchLog(state, 'stderr', chunk))
  state.launcher.once('error', (error) => { state.launcherError = error })
  state.launcher.once('exit', (code, signal) => { state.launcherExit = { code, signal } })
  state.owner.launcherPid = state.launcher.pid || null
  state.owner.status = 'LAUNCHED'
  state.owner.launcherCommand = state.launcherCommand
  updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate, options = {}) {
  const timeoutMs = options.timeoutMs || 30000
  const intervalMs = options.intervalMs || 250
  const started = Date.now()
  let lastError = null
  while (Date.now() - started < timeoutMs) {
    try {
      const result = await predicate()
      if (result) return result
    } catch (error) { lastError = error }
    await delay(intervalMs)
  }
  const error = new Error(options.message || 'readiness wait timed out')
  if (lastError) error.cause = lastError
  throw error
}

function canonicalProcessPath(value) {
  if (!value) return ''
  return path.win32.resolve(String(value)).replace(/[\\/]+$/u, '').toLowerCase()
}

function commandContainsPath(commandLine, targetPath) {
  return String(commandLine || '').toLowerCase().replace(/\\+/gu, '\\').includes(path.win32.resolve(targetPath).toLowerCase().replace(/\\+/gu, '\\'))
}

function commandHasPathArgument(commandLine, targetPath) {
  const target = canonicalProcessPath(targetPath)
  const argumentsInCommand = String(commandLine || '').match(/"[^"]*"|[^\s]+/gu) || []
  return argumentsInCommand.some((argument) => {
    const value = argument.startsWith('"') && argument.endsWith('"')
      ? argument.slice(1, -1)
      : argument
    return canonicalProcessPath(value) === target
  })
}

function commandHasPathOption(commandLine, optionName, targetPath) {
  const expectedPath = canonicalProcessPath(targetPath)
  const expectedOption = String(optionName).toLowerCase()
  const argumentsInCommand = String(commandLine || '').match(/"[^"]*"|[^\s]+/gu) || []
  const unquote = (value) => String(value || '').replace(/^"([\s\S]*)"$/u, '$1')
  for (let index = 0; index < argumentsInCommand.length; index += 1) {
    const argument = unquote(argumentsInCommand[index])
    const separator = argument.indexOf('=')
    if (separator >= 0 && argument.slice(0, separator).toLowerCase() === expectedOption) {
      return canonicalProcessPath(unquote(argument.slice(separator + 1))) === expectedPath
    }
    if (argument.toLowerCase() === expectedOption && argumentsInCommand[index + 1]) {
      return canonicalProcessPath(unquote(argumentsInCommand[index + 1])) === expectedPath
    }
  }
  return false
}

function commandMatchesEsbuildService(commandLine, executablePath) {
  const match = /^(?:"([^"]+)"|(\S+))\s+--service=0\.21\.5\s+--ping$/iu.exec(String(commandLine || '').trim())
  const launchedExecutable = match && (match[1] || match[2])
  return Boolean(launchedExecutable &&
    canonicalProcessPath(launchedExecutable) === canonicalProcessPath(executablePath))
}

function commandHasPort(commandLine, flag, port) {
  const escaped = String(flag)
  return new RegExp(escaped + '(?:=|\\s+)' + String(port) + '\\b', 'iu').test(String(commandLine || ''))
}

function isWithinWindows(parent, child) {
  const relative = path.win32.relative(path.win32.resolve(parent), path.win32.resolve(child))
  return relative === '' || (!path.win32.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..\\'))
}

function proveOwnedProcessTree(processes, owner, options = {}) {
  const list = Array.isArray(processes) ? processes : []
  const rootPid = Number(owner.launcherPid)
  const root = list.find((item) => Number(item.ProcessId) === rootPid)
  if (!root) throw new Error('owned launcher PID is absent from the process snapshot')
  if (canonicalProcessPath(root.ExecutablePath) !== canonicalProcessPath(owner.nodeExecutable)) throw new Error('launcher executable identity mismatch')
  if (!commandContainsPath(root.CommandLine, owner.launcherPath) ||
      !commandContainsPath(root.CommandLine, owner.tempDataRoot) ||
      !commandHasPort(root.CommandLine, '--port', VITE_PORT)) throw new Error('launcher command line does not match the isolated R4 contract')
  const byPid = new Map(list.map((item) => [Number(item.ProcessId), item]))
  const ancestorsOf = (processId) => {
    const ancestors = new Set()
    let current = byPid.get(Number(processId))
    while (current && Number(current.ParentProcessId)) {
      const parentId = Number(current.ParentProcessId)
      if (ancestors.has(parentId)) break
      ancestors.add(parentId)
      current = byPid.get(parentId)
    }
    return ancestors
  }
  const viteBin = path.win32.join(owner.appRoot, 'node_modules', 'vite', 'bin', 'vite.js')
  const esbuildExe = path.win32.join(owner.appRoot, 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe')
  const electronDist = path.win32.join(owner.appRoot, 'node_modules', 'electron', 'dist')
  const electronExe = path.win32.join(electronDist, 'electron.exe')
  const systemRoot = String(process.env.SystemRoot || '')
  const consoleHostExe = path.win32.isAbsolute(systemRoot)
    ? path.win32.join(systemRoot, 'System32', 'conhost.exe')
    : ''
  const hasCompleteIdentity = (item) => {
    const pid = Number(item.ProcessId)
    const parentPid = Number(item.ParentProcessId)
    const name = String(item.Name || '').trim()
    const executable = String(item.ExecutablePath || '').trim()
    return Number.isSafeInteger(pid) && pid > 0 &&
      Number.isSafeInteger(parentPid) && parentPid > 0 &&
      Boolean(name && executable && String(item.CommandLine || '').trim() && String(item.CreationDate || '').trim()) &&
      name.toLowerCase() === path.win32.basename(executable).toLowerCase()
  }
  const vite = list.filter((item) => Number(item.ProcessId) !== rootPid &&
    canonicalProcessPath(item.ExecutablePath) === canonicalProcessPath(owner.nodeExecutable) &&
    commandContainsPath(item.CommandLine, viteBin))
  const electronMain = list.filter((item) => Number(item.ProcessId) !== rootPid &&
    hasCompleteIdentity(item) &&
    String(item.Name).toLowerCase() === 'electron.exe' &&
    canonicalProcessPath(item.ExecutablePath) === canonicalProcessPath(electronExe) &&
    Number(item.ParentProcessId) === rootPid &&
    commandHasPathArgument(item.CommandLine, owner.appRoot) &&
    commandHasPathOption(item.CommandLine, '--user-data-dir', owner.chromiumProfile) &&
    commandHasPort(item.CommandLine, '--remote-debugging-port', CDP_PORT) &&
    !/(?:^|\s)--type(?:\s|=|$)/iu.test(String(item.CommandLine)))
  const electronChildren = []
  const consoleHosts = []
  const esbuildHelpers = []
  if (vite.length > 1) throw new Error('ambiguous Vite or Electron process identity')
  if (electronMain.length > 1) throw new Error('ambiguous Vite or Electron process identity')
  const vitePid = vite.length === 1 ? Number(vite[0].ProcessId) : null
  const electronMainPid = electronMain.length === 1 ? Number(electronMain[0].ProcessId) : null
  for (const item of list.filter((candidate) => Number(candidate.ProcessId) !== rootPid)) {
    if (vite.includes(item) || electronMain.includes(item)) continue
    const pid = Number(item.ProcessId)
    const executable = String(item.ExecutablePath || '')
    const commandLine = String(item.CommandLine || '')
    if (electronMainPid !== null &&
        hasCompleteIdentity(item) &&
        isWithinWindows(electronDist, executable) &&
        canonicalProcessPath(executable) !== canonicalProcessPath(electronDist) &&
        ancestorsOf(pid).has(electronMainPid)) {
      electronChildren.push(item)
      continue
    }
    if (consoleHostExe &&
        String(item.Name || '').toLowerCase() === 'conhost.exe' &&
        Number(item.ParentProcessId) === rootPid &&
        canonicalProcessPath(executable) === canonicalProcessPath(consoleHostExe) &&
        String(item.CreationDate || '').trim() &&
        String(item.CommandLine || '').trim()) {
      consoleHosts.push(item)
      continue
    }
    if (vitePid !== null &&
        String(item.Name || '').toLowerCase() === 'esbuild.exe' &&
        canonicalProcessPath(executable) === canonicalProcessPath(esbuildExe) &&
        Number(item.ParentProcessId) === vitePid &&
        String(item.CreationDate || '').trim() &&
        String(item.CommandLine || '').trim() &&
        commandMatchesEsbuildService(commandLine, esbuildExe)) {
      esbuildHelpers.push(item)
      continue
    }
    throw new Error('unexpected process identity below the owned launcher: PID ' + pid)
  }
  if (esbuildHelpers.length > 1) throw new Error('ambiguous esbuild helper process identity')
  if (options.requireVite && vite.length !== 1) throw new Error('owned Vite process is missing')
  if (options.requireElectron && electronMain.length !== 1) throw new Error('owned Electron main process is missing')
  electronChildren.sort((left, right) => Number(left.ProcessId) - Number(right.ProcessId))
  const owned = [root].concat(vite, esbuildHelpers, electronMain, electronChildren, consoleHosts)
  return { pids: owned.map((item) => Number(item.ProcessId)), launcher: root, vite, esbuildHelpers, electronMain, electronChildren, consoleHosts }
}

function powershellPath() {
  const root = process.env.SystemRoot || 'C:\\Windows'
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function queryProcessTree(rootPid) {
  if (process.platform !== 'win32') throw new Error('process-tree inspection is supported only on Windows')
  const script = "$ErrorActionPreference='Stop';$rootPid=" + Number(rootPid) +
    ";$all=Get-CimInstance Win32_Process;$byPid=@{};foreach($p in $all){$byPid[[int]$p.ProcessId]=$p};" +
    "$q=New-Object System.Collections.Queue;$q.Enqueue($rootPid);$seen=@{};$out=@();" +
    "while($q.Count -gt 0){$id=[int]$q.Dequeue();if($seen.ContainsKey($id)){continue};$seen[$id]=$true;" +
    "if($byPid.ContainsKey($id)){$p=$byPid[$id];$out+=([pscustomobject]@{ProcessId=[int]$p.ProcessId;ParentProcessId=[int]$p.ParentProcessId;Name=$p.Name;ExecutablePath=$p.ExecutablePath;CommandLine=$p.CommandLine;CreationDate=[string]$p.CreationDate});" +
    "foreach($child in $all){if([int]$child.ParentProcessId -eq $id){$q.Enqueue([int]$child.ProcessId)}}}};" +
    "ConvertTo-Json -InputObject @($out) -Compress -Depth 4"
  const stdout = execFileSync(powershellPath(), ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
  }).trim()
  if (!stdout) return []
  const parsed = JSON.parse(stdout)
  return Array.isArray(parsed) ? parsed : [parsed]
}

function queryProcessIds(pids) {
  const ids = Array.from(new Set((pids || []).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0)))
  if (!ids.length) return []
  const script = "$ErrorActionPreference='Stop';$wanted=@(" + ids.join(',') + ");" +
    "$rows=Get-CimInstance Win32_Process|Where-Object{$wanted -contains [int]$_.ProcessId}|" +
    "Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,CreationDate;" +
    "ConvertTo-Json -InputObject @($rows) -Compress -Depth 4"
  const stdout = execFileSync(powershellPath(), ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024,
  }).trim()
  if (!stdout) return []
  const parsed = JSON.parse(stdout)
  return Array.isArray(parsed) ? parsed : [parsed]
}

function spawnTaskkill(rootPid) {
  const result = spawnSync('taskkill.exe', ['/PID', String(rootPid), '/T', '/F'], {
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  })
  if (result.error) throw result.error
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

async function cleanupOwnedProcesses(state) {
  if (!state.launcher || !state.launcher.pid) return { status: 'not-started', pids: [] }
  const owner = Object.assign({}, state.owner, {
    launcherPid: state.launcher.pid,
    nodeExecutable: process.execPath,
    launcherPath: path.join(OWNED_APP_ROOT, 'scripts', 'electron-dev.cjs'),
    appRoot: OWNED_APP_ROOT,
    tempDataRoot: state.layout.tempData,
    chromiumProfile: state.layout.chromiumProfile,
  })
  let snapshot = queryProcessTree(state.launcher.pid)
  let proof = snapshot.length ? proveOwnedProcessTree(snapshot, owner, { requireVite: false, requireElectron: false }) : null
  const knownPids = proof ? proof.pids.slice() : [Number(state.launcher.pid)]
  state.lastProcessSnapshot = snapshot
  if (state.launcher.exitCode == null && state.launcher.signalCode == null) {
    try { state.launcher.kill('SIGTERM') } catch (_) {}
  }
  await waitFor(async () => queryProcessIds(knownPids).length === 0, {
    timeoutMs: 8000, intervalMs: 250, message: 'owned PIDs did not exit after graceful shutdown',
  }).catch(async () => {
    const live = queryProcessIds(knownPids)
    for (const item of live) {
      const previous = (state.lastProcessSnapshot || []).find((entry) => Number(entry.ProcessId) === Number(item.ProcessId))
      if (!previous || previous.CreationDate !== item.CreationDate ||
          canonicalProcessPath(previous.ExecutablePath) !== canonicalProcessPath(item.ExecutablePath) ||
          String(previous.CommandLine || '') !== String(item.CommandLine || '')) throw new Error('PID identity changed before owned cleanup; refusing termination')
    }
    snapshot = queryProcessTree(state.launcher.pid)
    if (snapshot.length) {
      proof = proveOwnedProcessTree(snapshot, owner, { requireVite: false, requireElectron: false })
      for (const pid of proof.pids) if (!knownPids.includes(pid)) knownPids.push(pid)
      spawnTaskkill(state.launcher.pid)
    } else {
      for (const item of live) {
        if (Number(item.ProcessId) === Number(state.launcher.pid)) spawnTaskkill(state.launcher.pid)
        else if (isWithinWindows(path.win32.join(OWNED_APP_ROOT, 'node_modules', 'electron', 'dist'), item.ExecutablePath) ||
                 commandContainsPath(item.CommandLine, path.win32.join(OWNED_APP_ROOT, 'node_modules', 'vite', 'bin', 'vite.js'))) {
          spawnTaskkill(Number(item.ProcessId))
        } else throw new Error('live PID has no proven session identity; refusing termination')
      }
    }
  })
  await waitFor(async () => queryProcessIds(knownPids).length === 0, {
    timeoutMs: 8000, intervalMs: 250, message: 'owned PIDs remain after cleanup',
  })
  await assertPortsAvailable(TASK_PORTS, checkPortAvailable)
  state.owner.status = 'CLEANED'
  state.owner.ownedPids = Array.from(new Set(knownPids)).sort((a, b) => a - b)
  state.owner.pidsVerifiedExited = true
  state.owner.portsVerifiedReleased = TASK_PORTS.slice()
  state.owner.cleanedAt = new Date().toISOString()
  updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
  return { status: 'cleaned', pids: state.owner.ownedPids, portsReleased: TASK_PORTS.slice() }
}

function getJsonTargets(port = CDP_PORT) {
  return new Promise((resolve, reject) => {
    const request = http.get({ hostname: '127.0.0.1', port, path: '/json', timeout: 3000 }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => {
        if (response.statusCode !== 200) return reject(new Error('CDP target endpoint returned HTTP ' + response.statusCode))
        try {
          const parsed = JSON.parse(body)
          if (!Array.isArray(parsed)) throw new Error('CDP target response is not an array')
          resolve(parsed)
        } catch (error) { reject(new Error('invalid CDP target response: ' + error.message)) }
      })
    })
    request.once('timeout', () => request.destroy(new Error('CDP target endpoint timeout')))
    request.once('error', reject)
  })
}

class CdpClient {
  constructor(socket) {
    this.socket = socket
    this.nextId = 0
    this.pending = new Map()
    socket.on('message', (raw) => {
      let message
      try { message = JSON.parse(raw.toString()) } catch (_) { return }
      if (!message || !message.id || !this.pending.has(message.id)) return
      const pending = this.pending.get(message.id)
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      if (message.error) pending.reject(new Error(message.error.message || 'CDP command failed'))
      else pending.resolve(message.result || {})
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
    if (result.exceptionDetails) throw new Error('page evaluation failed: ' + JSON.stringify(result.exceptionDetails).slice(0, 600))
    return result.result ? result.result.value : undefined
  }

  close() {
    if (this.socket && this.socket.readyState < 2) this.socket.close()
  }
}

async function waitForOwnedProcessTree(state) {
  const owner = Object.assign({}, state.owner, {
    launcherPid: state.launcher.pid,
    nodeExecutable: process.execPath,
    launcherPath: path.join(OWNED_APP_ROOT, 'scripts', 'electron-dev.cjs'),
    appRoot: OWNED_APP_ROOT,
    tempDataRoot: state.layout.tempData,
    chromiumProfile: state.layout.chromiumProfile,
  })
  const proof = await waitFor(async () => {
    if (state.launcherError) throw state.launcherError
    if (state.launcherExit) throw new Error('electron-dev launcher exited before the app page was ready')
    const snapshot = queryProcessTree(state.launcher.pid)
    if (!snapshot.length) return false
    const current = proveOwnedProcessTree(snapshot, owner, { requireVite: true, requireElectron: true })
    state.lastProcessSnapshot = snapshot
    state.lastProcessProof = current
    return current
  }, { timeoutMs: 30000, intervalMs: 300, message: 'owned Electron and Vite processes did not become ready' })
  state.owner.status = 'OWNED_PROCESSES_VERIFIED'
  state.owner.ownedPids = proof.pids.slice()
  updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
  return proof
}

async function waitForPageTarget() {
  return waitFor(async () => {
    const targets = await getJsonTargets(CDP_PORT)
    const appPages = targets.filter((target) => {
      if (!target || target.type !== 'page') return false
      try { return new URL(target.url).origin === EXPECTED_ORIGIN } catch (_) { return false }
    })
    if (appPages.length > 1) throw new Error('ambiguous Electron application page targets')
    if (!appPages.length) return false
    return selectUniquePageTarget(targets)
  }, { timeoutMs: 30000, intervalMs: 300, message: 'owned Electron page target did not become ready' })
}

async function browserOwnedPageProof(expectedSourceSha256) {
  const pageLocationStart = {
    href: location.href,
    origin: location.origin,
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
  }
  const moduleCandidateLimit = 8
  const moduleNodes = Array.from(document.querySelectorAll('script[type="module"][src]'))
  const moduleRecords = moduleNodes.map((script) => {
    let diagnosticPath = '/[other]'
    let isAppEntry = false
    try {
      const candidate = new URL(script.getAttribute('src'), location.origin)
      if (candidate.origin === location.origin && !candidate.username && !candidate.password) {
        if (candidate.pathname === '/src/main.ts') {
          diagnosticPath = '/src/main.ts'
          isAppEntry = true
        } else if (candidate.pathname === '/@vite/client') {
          diagnosticPath = '/@vite/client'
        }
      }
    } catch (_) {}
    return { diagnosticPath, isAppEntry }
  })
  const appEntries = moduleRecords.filter((record) => record.isAppEntry)
  const moduleSrc = appEntries.length === 1 ? '/src/main.ts' : ''
  let sourceStatus = null
  let sourceParseStatus = 'response_error'
  let sourceResponseLength = 0
  let sourceResponseSha256 = ''
  let sourceHash = ''
  const toHex = (bytes) => Array.from(new Uint8Array(bytes))
    .map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase()
  const hashText = async (text) => toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  const parseViteExportString = (responseText) => {
    let index = 0
    while (/\s/u.test(responseText[index] || '')) index += 1
    const marker = 'export default'
    if (responseText.slice(index, index + marker.length) !== marker) return { status: 'marker_missing' }
    index += marker.length
    while (/\s/u.test(responseText[index] || '')) index += 1
    if (responseText[index] !== '"') return { status: 'non_string_export' }
    const valueStart = index
    let escaped = false
    for (index += 1; index < responseText.length; index += 1) {
      const character = responseText[index]
      if (escaped) {
        escaped = false
        continue
      }
      if (character === '\\') {
        escaped = true
        continue
      }
      if (character !== '"') continue
      let value
      try { value = JSON.parse(responseText.slice(valueStart, index + 1)) } catch (_) { return { status: 'invalid_json' } }
      if (typeof value !== 'string') return { status: 'non_string_export' }
      const tail = responseText.slice(index + 1)
      if (/\bexport\s+default\b/u.test(tail)) return { status: 'ambiguous_export' }
      return { status: 'vite_export_string', value }
    }
    return { status: 'truncated_json' }
  }

  try {
    const response = await fetch('/src/pages/MessageCenterView.vue?raw', { cache: 'no-store' })
    sourceStatus = Number.isInteger(response.status) ? response.status : null
    const transformed = await response.text()
    if (typeof transformed !== 'string') {
      sourceParseStatus = 'response_error'
    } else {
      sourceResponseLength = Number.isSafeInteger(transformed.length) && transformed.length >= 0 ? transformed.length : 0
      sourceResponseSha256 = await hashText(transformed)
      if (sourceStatus !== 200) {
        sourceParseStatus = 'http_error'
      } else if (sourceResponseSha256 === expectedSourceSha256) {
        sourceHash = sourceResponseSha256
        sourceParseStatus = 'raw_sha_match'
      } else {
        const parsed = parseViteExportString(transformed)
        sourceParseStatus = parsed.status
        if (parsed.status === 'vite_export_string') {
          sourceHash = await hashText(parsed.value)
        }
      }
    }
  } catch (_) {
    sourceParseStatus = 'response_error'
  }
  const pageLocationEnd = {
    href: location.href,
    origin: location.origin,
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
  }
  return {
    url: pageLocationStart.href,
    origin: pageLocationStart.origin,
    pathname: pageLocationStart.pathname,
    pageLocationStart,
    pageLocationEnd,
    moduleSrc,
    moduleCandidates: moduleRecords.slice(0, moduleCandidateLimit).map((record) => record.diagnosticPath),
    moduleCandidateCount: moduleRecords.length,
    moduleCandidatesTruncated: moduleRecords.length > moduleCandidateLimit,
    moduleEntryCount: appEntries.length,
    htmlLang: document.documentElement.lang,
    sourceStatus,
    sourceParseStatus,
    sourceResponseLength,
    sourceResponseSha256,
    messageCenterSourceSha256: sourceHash,
  }
}

function pageProofExpression() {
  const expectedSourceSha256 = SOURCE_ANCHORS.find((item) => item.file === 'src/pages/MessageCenterView.vue').sha256
  return '(' + browserOwnedPageProof.toString() + ')(' + JSON.stringify(expectedSourceSha256) + ')'
}

async function browserCurrentMessagePageProof(expectedSourceText, currentSourceProofId, expectedOrigin, expectedAppRootUrl, moduleCandidateLimit) {
  const readPageLocation = () => ({
    href: location.href,
    origin: location.origin,
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
  })
  const pageLocationStart = readPageLocation()
  const moduleNodes = Array.from(document.querySelectorAll('script[type="module"][src]'))
  const moduleRecords = moduleNodes.map((script) => {
    let diagnosticPath = '/[other]'
    let isAppEntry = false
    try {
      const candidate = new URL(script.getAttribute('src'), location.origin)
      if (candidate.origin === location.origin && !candidate.username && !candidate.password) {
        if (candidate.pathname === '/src/main.ts') {
          diagnosticPath = '/src/main.ts'
          isAppEntry = true
        } else if (candidate.pathname === '/@vite/client') {
          diagnosticPath = '/@vite/client'
        }
      }
    } catch (_) {}
    return { diagnosticPath, isAppEntry }
  })
  const appEntries = moduleRecords.filter((record) => record.isAppEntry)
  const moduleSrc = appEntries.length === 1 ? '/src/main.ts' : ''
  let sourceStatus = null
  let sourceParseStatus = 'response_error'
  let sourceResponseLength = 0
  let sourceMatchesCurrent = false
  const exactStartRoot = pageLocationStart.href === expectedAppRootUrl &&
    pageLocationStart.origin === expectedOrigin && pageLocationStart.pathname === '/' &&
    pageLocationStart.search === '' && pageLocationStart.hash === '#/'
  const parseViteExportString = (responseText) => {
    let index = 0
    while (/\s/u.test(responseText[index] || '')) index += 1
    const marker = 'export default'
    if (responseText.slice(index, index + marker.length) !== marker) return { status: 'marker_missing' }
    index += marker.length
    while (/\s/u.test(responseText[index] || '')) index += 1
    if (responseText[index] !== '"') return { status: 'non_string_export' }
    const valueStart = index
    let escaped = false
    for (index += 1; index < responseText.length; index += 1) {
      const character = responseText[index]
      if (escaped) {
        escaped = false
        continue
      }
      if (character === '\\') {
        escaped = true
        continue
      }
      if (character !== '"') continue
      let value
      try { value = JSON.parse(responseText.slice(valueStart, index + 1)) } catch (_) { return { status: 'invalid_json' } }
      if (typeof value !== 'string') return { status: 'non_string_export' }
      const tail = responseText.slice(index + 1)
      if (/\bexport\s+default\b/u.test(tail)) return { status: 'ambiguous_export' }
      return { status: 'vite_export_string', value }
    }
    return { status: 'truncated_json' }
  }

  if (!exactStartRoot) {
    sourceParseStatus = 'root_mismatch'
  } else {
    try {
      const response = await fetch('/src/pages/MessageCenterView.vue?raw', { cache: 'no-store' })
      sourceStatus = Number.isInteger(response && response.status) ? response.status : null
      if (sourceStatus !== 200) {
        sourceParseStatus = 'http_error'
      } else {
        const transformed = await response.text()
        if (typeof transformed !== 'string') {
          sourceParseStatus = 'response_error'
        } else {
          sourceResponseLength = transformed.length
          if (transformed === expectedSourceText) {
            sourceMatchesCurrent = true
            sourceParseStatus = 'raw_source_match'
          } else {
            const parsed = parseViteExportString(transformed)
            sourceParseStatus = parsed.status
            if (parsed.status === 'vite_export_string') sourceMatchesCurrent = parsed.value === expectedSourceText
          }
        }
      }
    } catch (_) {
      sourceParseStatus = 'response_error'
    }
  }

  const pageLocationEnd = readPageLocation()
  return {
    currentSourceProofId,
    url: pageLocationStart.href,
    origin: pageLocationStart.origin,
    pathname: pageLocationStart.pathname,
    pageLocationStart,
    pageLocationEnd,
    moduleSrc,
    moduleEntryCount: appEntries.length,
    moduleCandidates: moduleRecords.slice(0, moduleCandidateLimit).map((record) => record.diagnosticPath),
    moduleCandidateCount: moduleRecords.length,
    moduleCandidatesTruncated: moduleRecords.length > moduleCandidateLimit,
    htmlLang: document.documentElement.lang,
    sourceStatus,
    sourceParseStatus,
    sourceResponseLength,
    sourceMatchesCurrent,
  }
}

function currentPageProofExpression(handle) {
  const handleRecord = handle && (typeof handle === 'object' || typeof handle === 'function')
    ? CURRENT_MESSAGE_SOURCE_PROOF_HANDLES.get(handle)
    : null
  if (!handleRecord) throw new Error('current Message Center source proof handle is not registered')
  return '(' + browserCurrentMessagePageProof.toString() + ')(' +
    JSON.stringify(handleRecord.sourceText) + ',' + JSON.stringify(handleRecord.proofId) + ',' +
    JSON.stringify(EXPECTED_ORIGIN) + ',' + JSON.stringify(EXPECTED_APP_ROOT_URL) + ',' + JSON.stringify(PAGE_PROOF_MODULE_CANDIDATE_LIMIT) + ')'
}

async function browserInjectFixtures(expectedOrigin, expectedAppRootUrl, fixtures) {
  const pageLocationAtInjection = {
    href: location.href,
    origin: location.origin,
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
  }
  let parsedLocation = null
  try { parsedLocation = new URL(pageLocationAtInjection.href) } catch (_) {}
  const exactRoot = pageLocationAtInjection.href === expectedAppRootUrl &&
    pageLocationAtInjection.origin === expectedOrigin && pageLocationAtInjection.pathname === '/' &&
    pageLocationAtInjection.search === '' && pageLocationAtInjection.hash === '#/' &&
    Boolean(parsedLocation && parsedLocation.href === expectedAppRootUrl && parsedLocation.origin === expectedOrigin &&
      parsedLocation.pathname === '/' && parsedLocation.search === '' && parsedLocation.hash === '#/' &&
      !parsedLocation.username && !parsedLocation.password)
  if (!exactRoot) return { accepted: false, pageLocationAtInjection }
  const key = 'notificationMessages'
  if (localStorage.getItem(key) !== null) throw new Error('fresh isolated profile already has notificationMessages')
  const serialized = JSON.stringify(fixtures)
  localStorage.setItem(key, serialized)
  const saved = JSON.parse(localStorage.getItem(key) || 'null')
  return {
    accepted: true,
    origin: location.origin,
    key,
    writeCount: 1,
    ids: Array.isArray(saved) ? saved.map((item) => item.id) : [],
    unreadCount: Array.isArray(saved) ? saved.filter((item) => item.read === false).length : -1,
  }
}

function fixtureInjectionExpression(proof, fixtures = FIXTURES) {
  if (!proof || proof.verified !== true || proof.appRoot !== OWNED_APP_ROOT || proof.url !== EXPECTED_APP_ROOT_URL) {
    throw new Error('owned page proof is required before isolated fixture injection')
  }
  assertValidFixtures(fixtures)
  return '(' + browserInjectFixtures.toString() + ')(' + JSON.stringify(EXPECTED_ORIGIN) + ',' + JSON.stringify(EXPECTED_APP_ROOT_URL) + ',' + JSON.stringify(fixtures) + ')'
}

function currentFixtureInjectionExpression(proof, handle, fixtures = FIXTURES) {
  const proofHandle = proof && (typeof proof === 'object' || typeof proof === 'function')
    ? CURRENT_MESSAGE_SOURCE_PROOF_HANDLE_BY_PROOF.get(proof)
    : null
  if (!proofHandle || proofHandle !== handle) {
    throw new Error('current Message Center fixture proof is not registered for this handle')
  }
  const handleRecord = handle && (typeof handle === 'object' || typeof handle === 'function')
    ? CURRENT_MESSAGE_SOURCE_PROOF_HANDLES.get(handle)
    : null
  if (!handleRecord) {
    throw new Error('current Message Center source proof handle is not registered')
  }
  assertValidFixtures(fixtures)
  return '(' + browserInjectFixtures.toString() + ')(' + JSON.stringify(EXPECTED_ORIGIN) + ',' + JSON.stringify(EXPECTED_APP_ROOT_URL) + ',' + JSON.stringify(fixtures) + ')'
}

function browserReadFixtureState(expectedOrigin) {
  if (location.origin !== expectedOrigin) throw new Error('fixture read origin mismatch')
  const raw = localStorage.getItem('notificationMessages')
  const records = raw ? JSON.parse(raw) : []
  const root = document.querySelector('.message-center-view')
  const list = document.querySelector('.message-list')
  const rows = list ? Array.from(list.querySelectorAll(':scope > .message-item')) : []
  const visibleContents = rows.map((row) => {
    const text = row.querySelector('.message-text')
    return text ? text.textContent : ''
  })
  const unreadIds = Array.isArray(records) ? records.filter((item) => item && item.read === false).map((item) => item.id) : []
  const unreadUi = root ? root.querySelectorAll('.action-mark-read').length : -1
  return {
    origin: location.origin,
    hash: location.hash,
    storageIds: Array.isArray(records) ? records.map((item) => item.id) : [],
    unreadIds,
    records: Array.isArray(records) ? records.map((item) => ({
      id: item.id,
      read: item.read,
      hasMarkReadButton: Boolean(root && Array.from(root.querySelectorAll('.message-list > .message-item')).some((row) =>
        row.querySelector('.message-text') && row.querySelector('.message-text').textContent === item.content && row.querySelector('.action-mark-read'))),
    })) : [],
    summaryCount: Array.isArray(records) ? records.filter((item) => item && item.read === false).length : -1,
    uiUnreadCount: unreadUi,
    visibleCount: rows.length,
    visibleContents,
    emptyState: Boolean(root && root.querySelector('.empty-state')),
  }
}

function fixtureStateExpression() {
  return '(' + browserReadFixtureState.toString() + ')(' + JSON.stringify(EXPECTED_ORIGIN) + ')'
}

async function browserSelectThemeInfo(expectedTitle) {
  const candidates = Array.from(document.querySelectorAll('.setting-item')).filter((item) => {
    const title = item.querySelector('.setting-title')
    const select = item.querySelector('select.setting-select')
    return Boolean(title && select && title.textContent.trim() === expectedTitle)
  })
  if (candidates.length !== 1) throw new Error('Settings UI does not expose exactly one localized theme selector')
  const item = candidates[0]
  const select = item.querySelector('select.setting-select')
  const values = Array.from(select.options).map((option) => option.value)
  const targets = ['a', 'b', 'd']
  if (!targets.every((value) => values.includes(value))) throw new Error('Settings UI is missing A/B/D theme options')
  select.scrollIntoView({ block: 'center', inline: 'nearest' })
  const rect = select.getBoundingClientRect()
  return {
    title: item.querySelector('.setting-title').textContent.trim(),
    value: select.value,
    values,
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    targetIndexes: Object.fromEntries(targets.map((value) => [value, values.indexOf(value)])),
  }
}

function selectThemeInfoExpression() {
  return '(' + browserSelectThemeInfo.toString() + ')(' + JSON.stringify(THEME_SETTING_TITLE) + ')'
}

async function browserVerifyTheme(theme) {
  return {
    hash: location.hash,
    theme: document.documentElement.getAttribute('data-theme'),
    themePack: document.documentElement.getAttribute('data-theme-pack'),
    colorScheme: document.documentElement.getAttribute('data-color-scheme'),
    selectedValue: Array.from(document.querySelectorAll('.setting-item')).map((item) => {
      const title = item.querySelector('.setting-title')
      const select = item.querySelector('select.setting-select')
      return title && select && title.textContent.trim() === '主题模式' ? select.value : null
    }).find((value) => value !== null),
    expected: theme,
  }
}

function verifyThemeExpression(theme) {
  return '(' + browserVerifyTheme.toString() + ')(' + JSON.stringify(theme) + ')'
}

function browserPreparePoint(payload) {
  const list = document.querySelector('.message-list')
  if (!list) throw new Error('message list is missing')
  if (payload.kind === 'initial') list.scrollTop = 0
  else if (payload.kind === 'bottom') list.scrollTop = list.scrollHeight
  else {
    const fixture = payload.fixture
    const row = Array.from(list.querySelectorAll(':scope > .message-item')).find((item) => {
      const text = item.querySelector('.message-text')
      return text && text.textContent === fixture.content
    })
    if (!row) throw new Error('target fixture row is missing before scroll capture')
    row.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve({
    scrollTop: list.scrollTop, clientHeight: list.clientHeight, scrollHeight: list.scrollHeight,
  }))))
}

function browserPrepareContrastTarget(payload) {
  const list = document.querySelector('.message-list')
  if (!list) throw new Error('message list is missing before contrast target positioning')
  const fixture = payload.fixture
  const row = Array.from(list.querySelectorAll(':scope > .message-item')).find((item) => {
    const text = item.querySelector('.message-text')
    return text && text.textContent === fixture.content
  })
  if (!row) throw new Error('contrast target fixture row is missing before text positioning')
  const selectorByKind = {
    title: '.message-title',
    body: '.message-text',
    time: 'time.message-time',
    'status-label': '.message-status-label',
  }
  const element = row.querySelector(selectorByKind[payload.kind])
  if (!element) throw new Error('contrast target text is missing before text positioning')
  const range = document.createRange()
  range.selectNodeContents(element)
  const bounds = Array.from(range.getClientRects()).find((candidate) => candidate.width > 0 && candidate.height > 0)
  if (!bounds) throw new Error('contrast target has no rendered text fragment to position')
  const listRect = list.getBoundingClientRect()
  const targetCenterY = bounds.top + bounds.height / 2
  const listCenterY = listRect.top + list.clientHeight / 2
  const maximum = Math.max(0, list.scrollHeight - list.clientHeight)
  list.scrollTop = Math.max(0, Math.min(maximum, list.scrollTop + targetCenterY - listCenterY))
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve({
    scrollTop: list.scrollTop, clientHeight: list.clientHeight, scrollHeight: list.scrollHeight,
  }))))
}

function contrastTargetPositionExpression(fixture, kind) {
  return '(' + browserPrepareContrastTarget.toString() + ')(' + JSON.stringify({
    fixture: { id: fixture.id, content: fixture.content },
    kind,
  }) + ')'
}

function browserPositionFixtureActions(payload) {
  const list = document.querySelector('.message-list')
  if (!list) throw new Error('message list is missing before tall-fixture action positioning')
  const matchingRows = Array.from(list.querySelectorAll(':scope > .message-item')).filter((item) => {
    const text = item.querySelector('.message-text')
    return text && text.textContent === payload.fixture.content
  })
  if (matchingRows.length !== 1) throw new Error('tall-fixture action row identity is missing or ambiguous')
  const row = matchingRows[0]
  const actions = row.querySelector('.message-actions')
  if (!actions) throw new Error('tall-fixture action area is missing')
  const beforeScrollTop = list.scrollTop
  const listRect = list.getBoundingClientRect()
  const actionsRect = actions.getBoundingClientRect()
  const maximum = Math.max(0, list.scrollHeight - list.clientHeight)
  const delta = actionsRect.top + actionsRect.height / 2 - (listRect.top + list.clientHeight / 2)
  list.scrollTop = Math.max(0, Math.min(maximum, beforeScrollTop + delta))
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve({
    fixtureId: payload.fixture.id,
    rowMatches: matchingRows.length,
    beforeScrollTop,
    scrollTop: list.scrollTop,
    clientHeight: list.clientHeight,
    scrollHeight: list.scrollHeight,
  }))))
}

function fixtureActionsPositionExpression(fixture) {
  return '(' + browserPositionFixtureActions.toString() + ')(' + JSON.stringify({
    fixture: { id: fixture.id, content: fixture.content },
  }) + ')'
}

function browserRestoreMessageListScroll(payload) {
  const list = document.querySelector('.message-list')
  if (!list) throw new Error('message list is missing while restoring tall-fixture evidence')
  list.scrollTop = payload.scrollTop
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve({
    scrollTop: list.scrollTop,
    clientHeight: list.clientHeight,
    scrollHeight: list.scrollHeight,
  }))))
}

function restoreMessageListScrollExpression(scrollTop) {
  return '(' + browserRestoreMessageListScroll.toString() + ')(' + JSON.stringify({ scrollTop }) + ')'
}

function preparePointExpression(point) {
  const fixture = point.fixtureId ? FIXTURES.find((item) => item.id === point.fixtureId) : null
  return '(' + browserPreparePoint.toString() + ')(' + JSON.stringify({
    kind: point.kind,
    fixture: fixture ? { id: fixture.id, content: fixture.content } : null,
  }) + ')'
}

function browserFocusSnapshot(fixtures) {
  const element = document.activeElement
  if (!element) return null
  const style = getComputedStyle(element)
  const rect = element.getBoundingClientRect()
  const row = typeof element.closest === 'function' ? element.closest('.message-item') : null
  const messageText = row && row.querySelector('.message-text')
  const matchingFixtures = messageText && Array.isArray(fixtures)
    ? fixtures.filter((fixture) => fixture && typeof fixture.id === 'string' && messageText.textContent === fixture.content)
    : []
  const labelledBy = element.getAttribute('aria-labelledby')
  const accessibleName = element.getAttribute('aria-label') ||
    (labelledBy && document.getElementById(labelledBy)?.textContent.trim()) ||
    element.getAttribute('title') ||
    (element.innerText || element.textContent || '').trim().slice(0, 120)
  return {
    tag: element.tagName.toLowerCase(),
    id: element.id || '',
    className: typeof element.className === 'string' ? element.className : '',
    accessibleName,
    fixtureId: matchingFixtures.length === 1 ? matchingFixtures[0].id : null,
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    focusVisible: element.matches(':focus-visible'),
    outlineStyle: style.outlineStyle,
    outlineWidth: style.outlineWidth,
    outlineColor: style.outlineColor,
    outlineOffset: style.outlineOffset,
  }
}

function focusSnapshotExpression() {
  const fixtures = FIXTURES.map((fixture) => ({ id: fixture.id, content: fixture.content }))
  return '(' + browserFocusSnapshot.toString() + ')(' + JSON.stringify(fixtures) + ')'
}

function browserMeasureVisualPage(payload) {
  const rect = (element) => {
    if (!element) return null
    const value = element.getBoundingClientRect()
    return { x: value.x, y: value.y, left: value.left, top: value.top, right: value.right, bottom: value.bottom, width: value.width, height: value.height }
  }
  const intersects = (outer, inner) => Boolean(outer && inner && inner.left >= outer.left - 1 && inner.right <= outer.right + 1 && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1)
  const parsePx = (value) => {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  const pseudoRect = (element, pseudo) => {
    const base = rect(element)
    if (!base) return null
    const style = getComputedStyle(element, pseudo)
    const width = parsePx(style.width)
    const height = parsePx(style.height)
    if (!width || !height || style.content === 'none' || style.display === 'none') return null
    const direction = getComputedStyle(element).direction
    const inlineStart = parsePx(style.insetInlineStart)
    const blockStart = style.insetBlockStart === 'auto' ? null : parsePx(style.insetBlockStart)
    const blockEnd = style.insetBlockEnd === 'auto' ? null : parsePx(style.insetBlockEnd)
    let left = direction === 'rtl' ? base.right - inlineStart - width : base.left + inlineStart
    let top = blockStart !== null ? base.top + blockStart : (blockEnd !== null ? base.bottom - blockEnd - height : base.top)
    const origin = String(style.transformOrigin || '50% 50%').split(' ').map(parsePx)
    const ox = origin[0] || width / 2
    const oy = origin[1] || height / 2
    const matrixMatch = String(style.transform || '').match(/^matrix\(([^)]+)\)$/u)
    if (matrixMatch) {
      const m = matrixMatch[1].split(',').map(Number)
      if (m.length === 6 && m.every(Number.isFinite)) {
        const corners = [[0, 0], [width, 0], [width, height], [0, height]].map(([x, y]) => [
          m[0] * (x - ox) + m[2] * (y - oy) + m[4] + ox,
          m[1] * (x - ox) + m[3] * (y - oy) + m[5] + oy,
        ])
        const xs = corners.map((point) => point[0])
        const ys = corners.map((point) => point[1])
        left += Math.min(...xs)
        top += Math.min(...ys)
        return { left, top, right: left + Math.max(...xs) - Math.min(...xs), bottom: top + Math.max(...ys) - Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
      }
    }
    return { left, top, right: left + width, bottom: top + height, width, height }
  }
  const pseudo = (element, name) => {
    const style = getComputedStyle(element, name)
    return {
      content: style.content, position: style.position,
      insetInlineStart: style.insetInlineStart, insetBlockStart: style.insetBlockStart, insetBlockEnd: style.insetBlockEnd,
      transform: style.transform, rect: pseudoRect(element, name),
      backgroundColor: style.backgroundColor, backgroundImage: style.backgroundImage, border: style.border,
    }
  }
  const page = document.querySelector('.message-center-view')
  const list = document.querySelector('.message-list')
  if (!page || !list) throw new Error('Message Center page or list is not visible')
  const allRows = Array.from(list.querySelectorAll(':scope > .message-item'))
  const viewportRect = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  const fullyInside = (outer, inner) => Boolean(outer && inner && inner.left >= outer.left && inner.right <= outer.right &&
    inner.top >= outer.top && inner.bottom <= outer.bottom)
  const contrastTarget = (element, kind, fixtureId, row) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const fragments = Array.from(range.getClientRects()).map((value) => ({
      x: value.x, y: value.y, left: value.left, top: value.top, right: value.right, bottom: value.bottom,
      width: value.width, height: value.height,
    })).filter((value) => value.width > 0 && value.height > 0)
    const listRect = rect(list)
    const textRect = fragments.find((fragment) => fullyInside(viewportRect, fragment) && fullyInside(listRect, fragment)) || fragments[0] || rect(element)
    const textPoint = textRect ? { x: textRect.left + Math.min(0.5, textRect.width / 2), y: textRect.top + textRect.height / 2 } : null
    const samplePoint = textRect ? { x: textRect.left - 3, y: textRect.top + textRect.height / 2 } : null
    let visibleStyle = Boolean(textRect && textPoint && samplePoint)
    let current = element
    while (current && current !== row.parentElement) {
      const style = getComputedStyle(current)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
          Number.parseFloat(style.opacity || '1') !== 1) visibleStyle = false
      current = current.parentElement
    }
    const textHit = textPoint && textPoint.x >= 0 && textPoint.y >= 0 &&
      textPoint.x < window.innerWidth && textPoint.y < window.innerHeight
      ? document.elementFromPoint(textPoint.x, textPoint.y)
      : null
    const sampleHit = samplePoint && samplePoint.x >= 0 && samplePoint.y >= 0 &&
      samplePoint.x < window.innerWidth && samplePoint.y < window.innerHeight
      ? document.elementFromPoint(samplePoint.x, samplePoint.y)
      : null
    const visible = Boolean(visibleStyle && fullyInside(viewportRect, textRect) && fullyInside(listRect, textRect) &&
      textPoint && samplePoint && samplePoint.x >= viewportRect.left && samplePoint.x < viewportRect.right &&
      samplePoint.y >= viewportRect.top && samplePoint.y < viewportRect.bottom &&
      textHit && (textHit === element || element.contains(textHit)) && sampleHit && row.contains(sampleHit))
    return {
      kind, fixtureId, foreground: getComputedStyle(element).color,
      textRect, textPoint, samplePoint, visible,
    }
  }
  const items = payload.fixtures.map((fixture) => {
    const row = allRows.find((candidate) => {
      const text = candidate.querySelector('.message-text')
      return text && text.textContent === fixture.content
    })
    if (!row) throw new Error('fixture row is missing from the live Message Center')
    const bubble = row
    const title = row.querySelector('.message-title')
    const text = row.querySelector('.message-text')
    const time = row.querySelector('time.message-time')
    const actions = row.querySelector('.message-actions')
    const typeLabel = row.querySelector('.message-status-label')
    const status = row.querySelector('.message-status')
    if (!bubble || !title || !text || !time || !actions || !status || !typeLabel) throw new Error('fixture row is missing required material or action nodes')
    const bubbleStyle = getComputedStyle(bubble)
    const textStyle = getComputedStyle(text)
    const range = document.createRange()
    range.selectNodeContents(text)
    const lineRects = Array.from(range.getClientRects())
    const buttons = Array.from(actions.querySelectorAll('button'))
    const buttonNames = buttons.map((button) => {
      const labelledBy = button.getAttribute('aria-labelledby')
      return button.getAttribute('aria-label') ||
        (labelledBy && document.getElementById(labelledBy)?.textContent.trim()) ||
        button.getAttribute('title') ||
        (button.innerText || button.textContent || '').trim()
    })
    const buttonRects = buttons.map((button) => rect(button))
    const buttonDisabled = buttons.map((button) => Boolean(button.disabled || button.getAttribute('aria-disabled') === 'true'))
    const buttonVisible = buttons.map((button) => {
      let current = button
      while (current && current !== document.body) {
        const style = getComputedStyle(current)
        if (!style || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
            Number.parseFloat(style.opacity || '1') <= 0) return false
        current = current.parentElement
      }
      return Boolean(button.getClientRects().length)
    })
    const buttonHitTargets = buttons.map((button) => {
      const bounds = button.getBoundingClientRect()
      if (bounds.width <= 0 || bounds.height <= 0) return false
      const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
      return Boolean(hit && (hit === button || button.contains(hit)))
    })
    const contrastTargets = [
      contrastTarget(title, 'title', fixture.id, row),
      contrastTarget(text, 'body', fixture.id, row),
      contrastTarget(time, 'time', fixture.id, row),
      contrastTarget(typeLabel, 'status-label', fixture.id, row),
    ]
    const rowRect = rect(row)
    const bubbleRect = rect(bubble)
    const listRect = rect(list)
    const ownerChain = []
    let parent = list
    while (parent && parent !== document.body) {
      const style = getComputedStyle(parent)
      if (/(auto|scroll|overlay)/u.test(style.overflowY) && parent.scrollHeight > parent.clientHeight + 1) {
        ownerChain.push(parent.matches('.message-list') ? '.message-list' : parent.tagName.toLowerCase() + (parent.className ? '.' + String(parent.className).trim().replace(/\s+/gu, '.') : ''))
      }
      parent = parent.parentElement
    }
    const before = pseudo(bubble, '::before')
    const after = pseudo(bubble, '::after')
    const pageStyle = getComputedStyle(page)
    const active = document.activeElement && row.contains(document.activeElement) ? document.activeElement : null
    const activeStyle = active ? getComputedStyle(active) : null
    return {
      id: fixture.id,
      domOrder: allRows.indexOf(row),
      itemRect: rowRect,
      bubbleRect,
      titleRect: rect(title),
      textRect: rect(text),
      timeRect: rect(time),
      actionsRect: rect(actions),
      typeRect: rect(typeLabel),
      statusRect: rect(status),
      withinListViewport: intersects(listRect, rowRect) && intersects(listRect, rect(time)) && intersects(listRect, rect(actions)),
      textCodePoints: Array.from(text.textContent).length,
      textLineCount: Math.max(1, lineRects.length),
      forbiddenContentCount: row.querySelectorAll('img, .message-avatar, .message-composer, input, textarea, [contenteditable="true"]').length,
      text: { clientWidth: text.clientWidth, scrollWidth: text.scrollWidth, overflowWrap: textStyle.overflowWrap, wordBreak: textStyle.wordBreak, lineHeight: textStyle.lineHeight, whiteSpace: textStyle.whiteSpace },
      bubbleStyle: {
        width: bubbleStyle.width, maxWidth: bubbleStyle.maxWidth, marginInlineStart: bubbleStyle.marginInlineStart,
        padding: bubbleStyle.padding, backgroundColor: bubbleStyle.backgroundColor, backgroundImage: bubbleStyle.backgroundImage,
        border: bubbleStyle.border, borderRadius: bubbleStyle.borderRadius, boxShadow: bubbleStyle.boxShadow,
        alignSelf: bubbleStyle.alignSelf, direction: bubbleStyle.direction,
      },
      beforePseudo: before,
      afterPseudo: after,
      scrollOwner: ownerChain.length === 1 ? ownerChain[0] : '',
      scrollOwners: ownerChain,
      buttonNames,
      buttonDisabled,
      buttonVisible,
      buttonHitTargets,
      buttonRects,
      focusVisible: Boolean(active && active.matches(':focus-visible')),
      focusOutline: active ? { style: activeStyle.outlineStyle, width: activeStyle.outlineWidth, color: activeStyle.outlineColor } : null,
      contrastTargets,
      backgroundImage: pageStyle.backgroundImage,
      backgroundColor: bubbleStyle.backgroundColor,
    }
  })
  const scrollOwners = Array.from(new Set(items.flatMap((item) => item.scrollOwners)))
  return {
    route: { hash: location.hash, href: location.href },
    viewport: { innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio },
    rootFontSizePx: parsePx(getComputedStyle(document.documentElement).fontSize),
    theme: {
      dataTheme: document.documentElement.getAttribute('data-theme'),
      dataThemePack: document.documentElement.getAttribute('data-theme-pack'),
      dataColorScheme: document.documentElement.getAttribute('data-color-scheme'),
    },
    locale: document.documentElement.lang,
    page: { visible: Boolean(page.getClientRects().length), rect: rect(page) },
    list: {
      visible: Boolean(list.getClientRects().length), rect: rect(list), scrollTop: list.scrollTop,
      clientHeight: list.clientHeight, scrollHeight: list.scrollHeight, scrollWidth: list.scrollWidth,
      clientWidth: list.clientWidth, atBottom: list.scrollTop + list.clientHeight >= list.scrollHeight - 1,
    },
    document: {
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      clientHeight: document.documentElement.clientHeight,
      scrollHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
    },
    emptyState: Boolean(document.querySelector('.empty-state')),
    items,
    scrollOwners,
    focusTrace: payload.focusTrace,
  }
}

function measureExpression(focusTrace) {
  return '(' + browserMeasureVisualPage.toString() + ')(' + JSON.stringify({ fixtures: FIXTURES, focusTrace }) + ')'
}

function browserSnapshotStorage() {
  return localStorage.getItem('notificationMessages')
}

function snapshotStorageExpression() {
  return '(' + browserSnapshotStorage.toString() + ')()'
}

async function browserMarkReadTarget(fixture, minVisibleRatio) {
  const root = document.querySelector('.message-center-view')
  const list = root ? root.querySelector('.message-list') : null
  if (!root || !list) throw new Error('message list is missing before the single mark-read action')
  const rows = root ? Array.from(root.querySelectorAll('.message-list > .message-item')) : []
  const row = rows.find((candidate) => {
    const text = candidate.querySelector('.message-text')
    return text && text.textContent === fixture.content
  })
  const button = row ? row.querySelector('.action-mark-read') : null
  if (!row || !button) throw new Error('single mark-read control is missing for the isolated fixture')
  const viewportRect = {
    left: 0,
    top: 0,
    right: Math.max(0, Number(window.innerWidth) || 0),
    bottom: Math.max(0, Number(window.innerHeight) || 0),
  }
  viewportRect.width = viewportRect.right - viewportRect.left
  viewportRect.height = viewportRect.bottom - viewportRect.top
  const copyRect = (rect) => ({
    left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
    width: rect.width, height: rect.height,
  })
  const intersect = (leftRect, rightRect) => {
    const left = Math.max(leftRect.left, rightRect.left)
    const top = Math.max(leftRect.top, rightRect.top)
    const right = Math.min(leftRect.right, rightRect.right)
    const bottom = Math.min(leftRect.bottom, rightRect.bottom)
    return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
  }
  const capture = () => {
    const listRect = copyRect(list.getBoundingClientRect())
    const rowRect = copyRect(row.getBoundingClientRect())
    const buttonRect = copyRect(button.getBoundingClientRect())
    return {
      listRect, rowRect, buttonRect,
      intersectionRect: intersect(listRect, viewportRect),
      scrollTop: Number(list.scrollTop),
      scrollLeft: Number(list.scrollLeft),
    }
  }
  const before = capture()
  const visibleArea = before.intersectionRect
  if (visibleArea.width > 0 && visibleArea.height > 0 && before.buttonRect.width > 0 && before.buttonRect.height > 0) {
    const deltaX = before.buttonRect.left < visibleArea.left
      ? before.buttonRect.left - visibleArea.left
      : before.buttonRect.right > visibleArea.right ? before.buttonRect.right - visibleArea.right : 0
    const deltaY = before.buttonRect.top < visibleArea.top
      ? before.buttonRect.top - visibleArea.top
      : before.buttonRect.bottom > visibleArea.bottom ? before.buttonRect.bottom - visibleArea.bottom : 0
    const maxScrollLeft = Math.max(0, Number(list.scrollWidth) - Number(list.clientWidth))
    const maxScrollTop = Math.max(0, Number(list.scrollHeight) - Number(list.clientHeight))
    const nextScrollLeft = Math.min(maxScrollLeft, Math.max(0, before.scrollLeft + deltaX))
    const nextScrollTop = Math.min(maxScrollTop, Math.max(0, before.scrollTop + deltaY))
    if (Number.isFinite(nextScrollLeft) && nextScrollLeft !== before.scrollLeft) list.scrollLeft = nextScrollLeft
    if (Number.isFinite(nextScrollTop) && nextScrollTop !== before.scrollTop) list.scrollTop = nextScrollTop
  }
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()))
  await nextFrame()
  const first = capture()
  await nextFrame()
  const final = capture()
  const sameRect = (left, right) => ['left', 'top', 'right', 'bottom', 'width', 'height']
    .every((key) => Number.isFinite(left[key]) && Number.isFinite(right[key]) && Math.abs(left[key] - right[key]) <= 0.5)
  const stable = sameRect(first.listRect, final.listRect) && sameRect(first.rowRect, final.rowRect) &&
    sameRect(first.buttonRect, final.buttonRect) && first.scrollTop === final.scrollTop && first.scrollLeft === final.scrollLeft
  const buttonRect = final.buttonRect
  const intersectionRect = final.intersectionRect
  const visibleButtonRect = intersect(buttonRect, intersectionRect)
  const visibleWidthRatio = Number.isFinite(buttonRect.width) && buttonRect.width > 0
    ? visibleButtonRect.width / buttonRect.width : 0
  const visibleHeightRatio = Number.isFinite(buttonRect.height) && buttonRect.height > 0
    ? visibleButtonRect.height / buttonRect.height : 0
  const sufficientVisibleArea = Number.isFinite(visibleWidthRatio) && Number.isFinite(visibleHeightRatio) &&
    visibleWidthRatio >= minVisibleRatio && visibleHeightRatio >= minVisibleRatio
  const withinVisibleIntersection = buttonRect.width > 0 && buttonRect.height > 0 &&
    buttonRect.left >= intersectionRect.left && buttonRect.top >= intersectionRect.top &&
    buttonRect.right <= intersectionRect.right && buttonRect.bottom <= intersectionRect.bottom
  const fractions = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]]
  const hitSamples = fractions.map(([xFraction, yFraction]) => {
    const x = buttonRect.left + buttonRect.width * xFraction
    const y = buttonRect.top + buttonRect.height * yFraction
    if (x < intersectionRect.left || x >= intersectionRect.right || y < intersectionRect.top || y >= intersectionRect.bottom) {
      return { x, y, targetHit: false, hitElement: null, inVisibleIntersection: false }
    }
    let hit = null
    let hitTestError = false
    try { hit = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null } catch (_) { hitTestError = true }
    const targetHit = Boolean(hit && (hit === button || button.contains(hit)))
    const className = hit && typeof hit.className === 'string' ? hit.className.slice(0, 80) : ''
    return {
      x, y, targetHit, inVisibleIntersection: true, hitTestError,
      hitElement: hit ? { tagName: String(hit.tagName || '').slice(0, 32), className } : null,
    }
  })
  const clickPoint = hitSamples.find((sample) => sample.targetHit) || null
  return {
    rowVisible: Boolean(row.getClientRects().length),
    buttonVisible: Boolean(button.getClientRects().length),
    fixtureId: fixture.id,
    stable,
    scrollBefore: { top: before.scrollTop, left: before.scrollLeft },
    scrollAfter: { top: final.scrollTop, left: final.scrollLeft },
    rowRect: final.rowRect,
    buttonRect,
    listRect: final.listRect,
    viewportRect,
    intersectionRect,
    visibleButtonRect,
    visibleWidthRatio,
    visibleHeightRatio,
    sufficientVisibleArea,
    withinVisibleIntersection,
    hitSamples,
    targetHit: Boolean(clickPoint),
    chosenPoint: clickPoint ? { x: clickPoint.x, y: clickPoint.y } : null,
    x: clickPoint ? clickPoint.x : null,
    y: clickPoint ? clickPoint.y : null,
  }
}

function markReadTargetExpression(fixture) {
  return '(' + browserMarkReadTarget.toString() + ')(' + JSON.stringify({ id: fixture.id, content: fixture.content }) + ',' + JSON.stringify(ACTION_BUTTON_MIN_VISIBLE_RATIO) + ')'
}

function browserVerifyActionState(expectedOrigin) {
  if (location.origin !== expectedOrigin) throw new Error('mark-read verification origin mismatch')
  const records = JSON.parse(localStorage.getItem('notificationMessages') || '[]')
  const root = document.querySelector('.message-center-view')
  const rows = root ? Array.from(root.querySelectorAll('.message-list > .message-item')) : []
  return {
    origin: location.origin,
    summaryCount: records.filter((item) => item && item.read === false).length,
    uiUnreadCount: root ? root.querySelectorAll('.action-mark-read').length : -1,
    records: records.map((item) => {
      const row = rows.find((candidate) => {
        const text = candidate.querySelector('.message-text')
        return text && text.textContent === item.content
      })
      return {
        id: item.id, read: item.read,
        hasMarkReadButton: Boolean(row && row.querySelector('.action-mark-read')),
      }
    }),
  }
}

function actionStateExpression() {
  return '(' + browserVerifyActionState.toString() + ')(' + JSON.stringify(EXPECTED_ORIGIN) + ')'
}

function browserSetHash(hash) {
  location.hash = hash
  window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve({ hash: location.hash }))))
}

function routeExpression(hash) {
  return '(' + browserSetHash.toString() + ')(' + JSON.stringify(hash) + ')'
}

function browserRouteReadinessObserver(action, targetHash, target, observerKey, expectedOrigin, expectedRootHash, approvedHashes, pageReadinessSnapshot, timelineStage) {
  const errorCategories = ['dynamic_import_failed', 'runtime_exception', 'console_error', 'unhandled_rejection', 'observation_failed']
  const routePaths = { home: '/', messages: '/messages', settings: '/settings' }
  const pageRoots = [
    { identity: 'home', selector: '.home-view' },
    { identity: 'messages', selector: '.message-center-view' },
    { identity: 'settings', selector: 'section.settings-main[data-testid="settings-content"]' },
  ]
  const dynamicImportFailure = (value) => typeof value === 'string' && /(?:dynamically imported|dynamic import|importing a module script|loading (?:a )?chunk)/iu.test(value)
  const timelineStages = ['dispatch-return', 'first-observation', 'route-event', 'state-change', 'observation', 'final-success', 'final-timeout', 'unknown']
  const maxTimelineEntries = 16

  const isVisible = (element) => {
    if (!element || !element.isConnected) return false
    let current = element
    while (current && current.nodeType === 1) {
      const style = window.getComputedStyle(current)
      if (!style || style.display === 'none' || style.visibility === 'hidden' ||
          style.visibility === 'collapse' || style.opacity === '0') return false
      current = current.parentElement
    }
    const rect = element.getBoundingClientRect()
    return Boolean(rect && rect.width > 0 && rect.height > 0)
  }
  const readVisiblePageIdentity = () => {
    const visibleIdentities = pageRoots
      .filter((root) => Array.from(document.querySelectorAll(root.selector)).some(isVisible))
      .map((root) => root.identity)
    if (visibleIdentities.length === 1) return visibleIdentities[0]
    if (visibleIdentities.length > 1) return 'other'
    const pageContent = document.querySelector('.grm-desktop-frame__page-content')
    if (pageContent && Array.from(pageContent.children).some(isVisible)) return 'other'
    return 'none'
  }

  if (action === 'dispose') {
    const existing = window[observerKey]
    if (existing && typeof existing.dispose === 'function') existing.dispose()
    return true
  }

  if (action === 'install') {
    const prior = window[observerKey]
    if (prior && typeof prior.dispose === 'function') prior.dispose()
    const initialHash = location.hash
    const startedAt = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
    let routeEventObserved = false
    let routeEventName = 'unavailable'
    let routeEventPath = 'unavailable'
    const runtimeErrorCategories = []
    let runtimeErrorsTruncated = false
    const routeToDomTimeline = []
    let routeToDomTimelineTruncated = false
    let lastTimelineStateKey = null
    const recordError = (category) => {
      if (!errorCategories.includes(category)) return
      if (runtimeErrorCategories.includes(category)) return
      if (runtimeErrorCategories.length >= 4) {
        runtimeErrorsTruncated = true
        return
      }
      runtimeErrorCategories.push(category)
    }
    const eventText = (value) => {
      if (typeof value === 'string') return value.slice(0, 512)
      if (value && typeof value.message === 'string') return value.message.slice(0, 512)
      return ''
    }
    const normalizeHashClass = (value) => {
      if (typeof value !== 'string') return 'unavailable'
      if (value === targetHash) return 'target'
      if (value === expectedRootHash) return 'canonical_root'
      if (value === '') return 'empty'
      if (approvedHashes.includes(value)) return 'approved_internal'
      return 'other'
    }
    const rootCount = (selector) => {
      try { return Math.min(2, Array.from(document.querySelectorAll(selector)).length) } catch (_) {
        recordError('observation_failed')
        return null
      }
    }
    const readTimelineState = () => {
      let page = null
      try { page = pageReadinessSnapshot() } catch (_) { recordError('observation_failed') }
      let hashClass = 'unavailable'
      try { hashClass = normalizeHashClass(location.hash) } catch (_) { recordError('observation_failed') }
      let targetSelectorPresent = null
      let visiblePageIdentity = 'unavailable'
      let homeRootCount = null
      let messageRootCount = null
      try {
        targetSelectorPresent = Boolean(document.querySelector(target.selector))
        visiblePageIdentity = readVisiblePageIdentity()
        homeRootCount = rootCount('.home-view')
        messageRootCount = rootCount('.message-center-view')
      } catch (_) { recordError('observation_failed') }
      const bootOverlayPresent = page && typeof page === 'object' ? page.bootOverlayPresent === true : null
      const mainSurfaceVisible = page && typeof page === 'object' ? page.mainSurfaceVisible === true : null
      return {
        hashClass,
        routeEventName,
        routeEventObserved,
        homeRootCount,
        messageRootCount,
        loading: page && typeof page === 'object' ? bootOverlayPresent === true || mainSurfaceVisible !== true : null,
        bootOverlayPresent,
        readyState: page && ['loading', 'interactive', 'complete'].includes(page.readyState) ? page.readyState : 'unavailable',
        visiblePageIdentity,
        domCommitted: targetSelectorPresent === null || visiblePageIdentity === 'unavailable'
          ? null
          : Boolean(targetSelectorPresent && visiblePageIdentity === target.routeName),
      }
    }
    const recordTimeline = (stage, force = false) => {
      const state = readTimelineState()
      const stateKey = JSON.stringify(state)
      if (!force && stateKey === lastTimelineStateKey) return false
      if (routeToDomTimeline.length >= maxTimelineEntries) {
        routeToDomTimelineTruncated = true
        return false
      }
      lastTimelineStateKey = stateKey
      const now = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
      const atMs = Math.max(0, Math.min(15000, Math.round((now - startedAt) * 100) / 100))
      routeToDomTimeline.push({
        atMs,
        stage: timelineStages.includes(stage) ? stage : 'unknown',
        ...state,
      })
      return true
    }
    const onRouteChanged = (event) => {
      routeEventObserved = true
      const routeName = event && event.detail && event.detail.routeName
      if (routeName === 'home' || routeName === 'messages' || routeName === 'settings') {
        routeEventName = routeName
        routeEventPath = routePaths[routeName]
      } else {
        routeEventName = 'other'
        routeEventPath = 'other'
      }
      recordTimeline('route-event', true)
    }
    const onError = (event) => {
      const message = eventText(event && event.message)
      const detail = eventText(event && event.error)
      recordError(dynamicImportFailure(message + ' ' + detail) ? 'dynamic_import_failed' : 'runtime_exception')
    }
    const onUnhandledRejection = (event) => {
      const reason = eventText(event && event.reason)
      recordError(dynamicImportFailure(reason) ? 'dynamic_import_failed' : 'unhandled_rejection')
    }
    let mutationObserver = null
    const observer = {
      initialHash,
      read: () => ({
        routeEventName,
        routeEventPath,
        routeEventObserved,
        runtimeErrorCategories: runtimeErrorCategories.slice(0, 4),
        runtimeErrorsTruncated,
        routeToDomTimeline: routeToDomTimeline.slice(0, maxTimelineEntries),
        routeToDomTimelineTruncated,
      }),
      recordError,
      recordTimeline,
      dispose: () => {
        try { mutationObserver?.disconnect() } catch (_) {}
        window.removeEventListener('route-changed', onRouteChanged)
        window.removeEventListener('error', onError)
        window.removeEventListener('unhandledrejection', onUnhandledRejection)
        if (window[observerKey] === observer) delete window[observerKey]
      },
    }
    window.addEventListener('route-changed', onRouteChanged)
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onUnhandledRejection)
    try {
      const observationRoot = document.documentElement || document.body
      if (typeof MutationObserver === 'function' && observationRoot) {
        mutationObserver = new MutationObserver(() => { recordTimeline('state-change') })
        mutationObserver.observe(observationRoot, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
        })
      }
    } catch (_) { recordError('observation_failed') }
    window[observerKey] = observer
    return { installed: true }
  }

  if (action !== 'snapshot' && action !== 'record') return { observerAvailable: false }
  const observer = window[observerKey]
  if (!observer || typeof observer.read !== 'function') return { observerAvailable: false }
  if (action === 'record') {
    observer.recordTimeline(timelineStage || 'observation', true)
    return { recorded: true, ...observer.read() }
  }
  let page
  try { page = pageReadinessSnapshot() } catch (_) {
    observer.recordError('observation_failed')
    page = null
  }
  let pageLocation = {
    origin: 'unavailable', pathname: 'unavailable', hash: 'unavailable',
    query: 'unavailable', credentials: 'unavailable', hrefLength: 0,
  }
  if (page && typeof page.href === 'string') {
    try {
      const parsed = new URL(page.href)
      pageLocation = {
        origin: parsed.origin === expectedOrigin ? 'approved' : 'other',
        pathname: parsed.pathname === '/' ? 'root' : 'other',
        hash: parsed.hash === expectedRootHash
          ? 'canonical_root'
          : parsed.hash === '' ? 'empty' : approvedHashes.includes(parsed.hash) ? 'approved_internal' : 'other',
        query: parsed.search === '' ? 'empty' : 'present',
        credentials: parsed.username || parsed.password ? 'present' : 'absent',
        hrefLength: Math.min(page.href.length, 2048),
      }
    } catch (_) {
      pageLocation = {
        origin: 'invalid', pathname: 'invalid', hash: 'invalid',
        query: 'invalid', credentials: 'unknown', hrefLength: 0,
      }
    }
  }
  let targetSelectorPresent = false
  let visiblePageIdentity = 'none'
  try {
    targetSelectorPresent = Boolean(document.querySelector(target.selector))
    visiblePageIdentity = readVisiblePageIdentity()
  } catch (_) { observer.recordError('observation_failed') }
  const exactTargetHash = Boolean(page && page.hash === targetHash)
  const domCommitted = targetSelectorPresent && visiblePageIdentity === target.routeName
  const snapshotStage = typeof timelineStage === 'string' ? timelineStage : 'observation'
  const forceTimelineEntry = ['first-observation', 'final-success', 'final-timeout'].includes(snapshotStage)
  observer.recordTimeline(snapshotStage, forceTimelineEntry)
  const hashState = !page || typeof page.hash !== 'string'
    ? 'unavailable'
    : exactTargetHash ? 'target'
      : page.hash === observer.initialHash ? 'unchanged' : 'other'
  const currentState = observer.read()
  return {
    observerAvailable: true,
    target: target.routeName,
    pageLocation,
    hashState,
    exactTargetHash,
    readyState: page && ['loading', 'interactive', 'complete'].includes(page.readyState) ? page.readyState : 'unavailable',
    app: page ? {
      bootOverlayPresent: page.bootOverlayPresent === true,
      mainSurfacePresent: page.mainSurfacePresent === true,
      mainSurfaceVisible: page.mainSurfaceVisible === true,
    } : null,
    routeEventName: currentState.routeEventName,
    routeEventPath: currentState.routeEventPath,
    routeEventObserved: currentState.routeEventObserved,
    targetSelectorPresent,
    visiblePageIdentity,
    domCommitted,
    runtimeErrorCategories: currentState.runtimeErrorCategories,
    runtimeErrorsTruncated: currentState.runtimeErrorsTruncated,
    routeToDomTimeline: currentState.routeToDomTimeline,
    routeToDomTimelineTruncated: currentState.routeToDomTimelineTruncated,
  }
}

function routeReadinessObserverExpression(action, hash, timelineStage) {
  const target = ROUTE_READINESS_TARGETS[hash]
  if (!target) throw new Error('unsupported route readiness target')
  return '(' + browserRouteReadinessObserver.toString() + ')(' +
    JSON.stringify(action) + ',' + JSON.stringify(hash) + ',' + JSON.stringify(target) + ',' +
    JSON.stringify(ROUTE_READINESS_OBSERVER_KEY) + ',' + JSON.stringify(EXPECTED_ORIGIN) + ',' +
    JSON.stringify(EXPECTED_APP_ROOT_HASH) + ',' +
    JSON.stringify(PRE_PROOF_ALLOWED_APP_HASHES) + ',' + browserPageReadinessSnapshot.toString() + ',' +
    JSON.stringify(timelineStage || null) + ')'
}

function createRouteRuntimeErrorCollector(socket) {
  const categories = []
  let truncated = false
  let attached = false
  const categorySet = new Set(ROUTE_READINESS_RUNTIME_ERROR_CATEGORIES)
  const record = (category) => {
    if (!categorySet.has(category) || categories.includes(category)) return
    if (categories.length >= ROUTE_READINESS_MAX_RUNTIME_ERRORS) {
      truncated = true
      return
    }
    categories.push(category)
  }
  const dynamicImportFailure = (value) => typeof value === 'string' && /(?:dynamically imported|dynamic import|importing a module script|loading (?:a )?chunk)/iu.test(value)
  const onMessage = (raw) => {
    let message
    try { message = JSON.parse(typeof raw === 'string' ? raw : raw.toString()) } catch (_) { return }
    if (!message || typeof message.method !== 'string') return
    let category = null
    let candidateText = ''
    if (message.method === 'Runtime.exceptionThrown' && message.params && message.params.exceptionDetails) {
      const details = message.params.exceptionDetails
      const exception = details.exception
      candidateText = [details.text, exception && exception.description, exception && exception.value]
        .filter((value) => typeof value === 'string').join(' ').slice(0, 2048)
      category = dynamicImportFailure(candidateText) ? 'dynamic_import_failed' : 'runtime_exception'
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params && message.params.type === 'error') {
      const args = Array.isArray(message.params.args) ? message.params.args.slice(0, 6) : []
      candidateText = args.map((arg) => arg && (arg.description || arg.value))
        .filter((value) => typeof value === 'string').join(' ').slice(0, 2048)
      category = dynamicImportFailure(candidateText) ? 'dynamic_import_failed' : 'console_error'
    }
    if (category) record(category)
  }
  if (socket && typeof socket.on === 'function') {
    socket.on('message', onMessage)
    attached = true
  }
  return {
    record,
    snapshot: () => ({ categories: categories.slice(0, ROUTE_READINESS_MAX_RUNTIME_ERRORS), truncated }),
    dispose: () => {
      if (!attached) return
      if (typeof socket.off === 'function') socket.off('message', onMessage)
      else if (typeof socket.removeListener === 'function') socket.removeListener('message', onMessage)
      attached = false
    },
  }
}

function classifyRouteHashValue(value, targetHash) {
  if (typeof value !== 'string') return 'unavailable'
  if (value === targetHash) return 'target'
  if (value === EXPECTED_APP_ROOT_HASH) return 'canonical_root'
  if (value === '') return 'empty'
  return 'other'
}

function classifyRouteHashSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return 'unavailable'
  if (snapshot.exactTargetHash === true || snapshot.hashState === 'target') return 'target'
  const hash = snapshot.pageLocation && snapshot.pageLocation.hash
  if (hash === 'canonical_root' || hash === 'empty') return hash
  if (hash === 'other' || hash === 'approved_internal' || hash === 'invalid') return 'other'
  return 'unavailable'
}

function normalizeRouteDispatch(value) {
  const source = value && typeof value === 'object' ? value : {}
  const allowed = (candidate) => ['target', 'canonical_root', 'empty', 'other', 'unavailable'].includes(candidate)
    ? candidate
    : 'unavailable'
  const returnedHashClass = allowed(source.returnedHashClass)
  return {
    attempted: source.attempted === true,
    returnedHashClass,
    exactTargetAtReturn: source.exactTargetAtReturn === true && returnedHashClass === 'target',
    firstObservedHashClass: allowed(source.firstObservedHashClass),
  }
}

function normalizeRouteToDomTimeline(value) {
  const source = value && typeof value === 'object' ? value : {}
  const rawTimeline = Array.isArray(source.routeToDomTimeline) ? source.routeToDomTimeline : []
  const allowed = (candidate, values, fallback = 'unavailable') => values.includes(candidate) ? candidate : fallback
  const nullableBoolean = (candidate) => typeof candidate === 'boolean' ? candidate : null
  const rootCount = (candidate) => Number.isSafeInteger(candidate) && candidate >= 0 ? Math.min(candidate, 2) : null
  const timeline = rawTimeline.slice(0, ROUTE_TO_DOM_TIMELINE_MAX_ENTRIES).map((item) => {
    const entry = item && typeof item === 'object' && !Array.isArray(item) ? item : {}
    const atMs = Number.isFinite(entry.atMs) && entry.atMs >= 0
      ? Math.min(Math.round(entry.atMs * 100) / 100, 15000)
      : null
    return {
      atMs,
      stage: allowed(entry.stage, ROUTE_TO_DOM_TIMELINE_STAGES, 'unknown'),
      hashClass: allowed(entry.hashClass, ROUTE_TO_DOM_TIMELINE_HASH_CLASSES),
      routeEventName: allowed(entry.routeEventName, ['home', 'messages', 'settings', 'other', 'unavailable']),
      routeEventObserved: nullableBoolean(entry.routeEventObserved),
      homeRootCount: rootCount(entry.homeRootCount),
      messageRootCount: rootCount(entry.messageRootCount),
      loading: nullableBoolean(entry.loading),
      bootOverlayPresent: nullableBoolean(entry.bootOverlayPresent),
      readyState: allowed(entry.readyState, ['loading', 'interactive', 'complete', 'unavailable']),
      visiblePageIdentity: allowed(entry.visiblePageIdentity, ['home', 'messages', 'settings', 'other', 'none', 'unavailable']),
      domCommitted: nullableBoolean(entry.domCommitted),
    }
  })
  return {
    routeToDomTimeline: timeline,
    routeToDomTimelineTruncated: source.routeToDomTimelineTruncated === true || rawTimeline.length > ROUTE_TO_DOM_TIMELINE_MAX_ENTRIES,
  }
}

function createRouteReadinessDiagnostic(value, hash, runtimeObservation, routeDispatch) {
  const source = value && typeof value === 'object' ? value : {}
  const target = ROUTE_READINESS_TARGETS[hash] || (source.target === 'settings'
    ? ROUTE_READINESS_TARGETS['#/settings']
    : source.target === 'messages' ? ROUTE_READINESS_TARGETS['#/messages'] : null)
  const allowed = (candidate, values, fallback = 'unavailable') => values.includes(candidate) ? candidate : fallback
  const page = source.pageLocation && typeof source.pageLocation === 'object' ? source.pageLocation : {}
  const pageLocation = {
    origin: allowed(page.origin, ['approved', 'other', 'invalid', 'unavailable']),
    pathname: allowed(page.pathname, ['root', 'other', 'invalid', 'unavailable']),
    hash: allowed(page.hash, ['canonical_root', 'empty', 'approved_internal', 'other', 'invalid', 'unavailable']),
    query: allowed(page.query, ['empty', 'present', 'invalid', 'unavailable']),
    credentials: allowed(page.credentials, ['present', 'absent', 'unknown', 'unavailable']),
    hrefLength: Number.isSafeInteger(page.hrefLength) && page.hrefLength >= 0 ? Math.min(page.hrefLength, 2048) : 0,
  }
  const readyState = allowed(source.readyState, ['loading', 'interactive', 'complete'])
  const appReadiness = source.appReadiness
    ? allowed(source.appReadiness, APP_READINESS_CLASSIFICATIONS)
    : classifyAppReadiness(source.app)
  const routeEventName = allowed(source.routeEventName, ['home', 'messages', 'settings', 'other', 'unavailable'])
  const routeEventPath = allowed(source.routeEventPath, ['/', '/messages', '/settings', 'other', 'unavailable'])
  const exactTargetHash = source.exactTargetHash === true
  const hashState = allowed(source.hashState, ['unchanged', 'target', 'other', 'unavailable'])
  const routeEventObserved = source.routeEventObserved === true
  const targetSelectorPresent = source.targetSelectorPresent === true
  const visiblePageIdentity = allowed(source.visiblePageIdentity, ['home', 'messages', 'settings', 'other', 'none'], 'none')
  const domCommitted = Boolean(target && targetSelectorPresent && visiblePageIdentity === target.routeName)
  const dispatch = normalizeRouteDispatch(routeDispatch)
  const timeline = normalizeRouteToDomTimeline(source)
  const currentHashClass = classifyRouteHashSnapshot(source)
  const inputCategories = []
  const sourceCategories = Array.isArray(source.runtimeErrorCategories) ? source.runtimeErrorCategories : []
  const extraCategories = runtimeObservation && Array.isArray(runtimeObservation.categories) ? runtimeObservation.categories :
    Array.isArray(runtimeObservation) ? runtimeObservation : []
  let runtimeErrorsTruncated = source.runtimeErrorsTruncated === true || Boolean(runtimeObservation && runtimeObservation.truncated === true)
  for (const category of sourceCategories.concat(extraCategories)) {
    if (!ROUTE_READINESS_RUNTIME_ERROR_CATEGORIES.includes(category) || inputCategories.includes(category)) continue
    if (inputCategories.length >= ROUTE_READINESS_MAX_RUNTIME_ERRORS) {
      runtimeErrorsTruncated = true
      continue
    }
    inputCategories.push(category)
  }
  const documentComplete = readyState === 'complete'
  let failureKind = 'observation_failed'
  if (target && dispatch.attempted && dispatch.returnedHashClass !== 'unavailable' && !dispatch.exactTargetAtReturn) failureKind = 'hash_write_not_applied'
  else if (target && dispatch.exactTargetAtReturn && (
    (dispatch.firstObservedHashClass !== 'target' && dispatch.firstObservedHashClass !== 'unavailable') ||
    (currentHashClass !== 'target' && currentHashClass !== 'unavailable')
  )) failureKind = 'hash_write_reverted'
  else if (target && hashState === 'unchanged') failureKind = 'hash_unchanged'
  else if (target && !exactTargetHash) failureKind = hashState === 'unavailable' ? 'observation_failed' : 'target_hash_mismatch'
  else if (target && exactTargetHash && inputCategories.includes('dynamic_import_failed')) failureKind = 'component_load_or_render_error'
  else if (target && exactTargetHash && !domCommitted && inputCategories.some((category) =>
    ['runtime_exception', 'console_error', 'unhandled_rejection'].includes(category))) failureKind = 'component_load_or_render_error'
  else if (target && exactTargetHash && !domCommitted && routeEventObserved) failureKind = 'route_event_only'
  else if (target && exactTargetHash && !domCommitted && visiblePageIdentity === 'home') failureKind = 'homepage_still_visible'
  else if (target && exactTargetHash && !domCommitted && !targetSelectorPresent) failureKind = 'selector_missing'
  else if (target && exactTargetHash && !domCommitted) failureKind = 'page_identity_mismatch'
  else if (target && exactTargetHash && domCommitted && !documentComplete) failureKind = 'document_not_complete'
  else if (target && exactTargetHash && domCommitted && appReadiness !== 'ready') failureKind = 'app_not_ready'
  else if (target && exactTargetHash && domCommitted && documentComplete && appReadiness === 'ready') failureKind = 'ready'
  return {
    target: target ? target.routeName : 'unavailable',
    targetSelector: target ? (target.routeName === 'messages' ? 'message_center' : 'settings_content') : 'unavailable',
    pageLocation,
    hashState,
    exactTargetHash,
    readyState,
    documentComplete,
    appReadiness,
    routeEventName,
    routeEventPath,
    routeEventObserved,
    targetSelectorPresent,
    visiblePageIdentity,
    domCommitted,
    runtimeErrorCategories: inputCategories,
    runtimeErrorsTruncated,
    routeDispatch: dispatch,
    routeToDomTimeline: timeline.routeToDomTimeline,
    routeToDomTimelineTruncated: timeline.routeToDomTimelineTruncated,
    failureKind,
  }
}

function browserNormalizePreProofPageRoot(expectedOrigin, expectedDocumentRootUrl, expectedAppRootUrl, allowedHashes, pageContext) {
  const currentDocument = pageContext ? pageContext.document : document
  const currentLocation = pageContext ? pageContext.location : location
  const currentWindow = pageContext ? pageContext.window : window
  const expectedAppRootHash = expectedAppRootUrl.slice(expectedDocumentRootUrl.length)
  const href = currentLocation.href
  let parsed
  try { parsed = new URL(href) } catch (_) { return { normalized: false, href } }
  if (currentDocument.readyState !== 'complete' || parsed.origin !== expectedOrigin ||
      currentLocation.origin !== expectedOrigin || parsed.pathname !== '/' || currentLocation.pathname !== '/' ||
      parsed.search !== '' || parsed.username || parsed.password || parsed.hash !== currentLocation.hash ||
      href !== expectedDocumentRootUrl + parsed.hash) {
    return { normalized: false, href }
  }
  if (parsed.hash === expectedAppRootHash && href === expectedAppRootUrl) {
    return { normalized: true, href: currentLocation.href }
  }
  if (!Array.isArray(allowedHashes) || !allowedHashes.includes(parsed.hash)) return { normalized: false, href }
  currentLocation.hash = expectedAppRootHash
  currentWindow.dispatchEvent(new currentWindow.PopStateEvent('popstate', { state: currentWindow.history.state }))
  return { normalized: currentLocation.href === expectedAppRootUrl, href: currentLocation.href }
}

function preProofRootNormalizationExpression() {
  return '(' + browserNormalizePreProofPageRoot.toString() + ')(' +
    JSON.stringify(EXPECTED_ORIGIN) + ',' + JSON.stringify(EXPECTED_DOCUMENT_ROOT_URL) + ',' +
    JSON.stringify(EXPECTED_APP_ROOT_URL) + ',' +
    JSON.stringify(PRE_PROOF_ALLOWED_APP_HASHES) + ')'
}

function browserCurrentViewport() {
  return { width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio }
}

function currentViewportExpression() {
  return '(' + browserCurrentViewport.toString() + ')()'
}

function browserReadTheme() {
  const values = Array.from(document.querySelectorAll('.setting-item')).map((item) => {
    const title = item.querySelector('.setting-title')
    const select = item.querySelector('select.setting-select')
    return title && select && title.textContent.trim() === '主题模式' ? select.value : null
  }).filter((value) => value !== null)
  return {
    theme: document.documentElement.getAttribute('data-theme'),
    themePack: document.documentElement.getAttribute('data-theme-pack'),
    colorScheme: document.documentElement.getAttribute('data-color-scheme'),
    settingValues: values,
  }
}

function currentThemeExpression() {
  return '(' + browserReadTheme.toString() + ')()'
}

function browserThemeSelectionSnapshot(phase, key = null) {
  const item = Array.from(document.querySelectorAll('.setting-item')).find((candidate) => {
    const title = candidate.querySelector('.setting-title')
    return title && title.textContent.trim() === '主题模式' && candidate.querySelector('select.setting-select')
  })
  const select = item ? item.querySelector('select.setting-select') : null
  const active = document.activeElement
  const observer = globalThis.__grmThemeSelectionObserver
  const classifyTarget = (target) => {
    if (!target) return 'NONE'
    if (select && (target === select || select.contains(target))) return 'SELECT'
    if (target === document.body) return 'BODY'
    return 'OTHER'
  }
  const readRect = () => {
    if (!select) return null
    const rect = select.getBoundingClientRect()
    const values = [rect.x, rect.y, rect.width, rect.height]
    if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) return null
    if (rect.width <= 0 || rect.height <= 0) return null
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  }
  const selectRect = readRect()
  const selectCenter = selectRect
    ? { x: selectRect.x + selectRect.width / 2, y: selectRect.y + selectRect.height / 2 }
    : null
  let elementFromPoint = 'UNAVAILABLE'
  if (selectCenter && typeof document.elementFromPoint === 'function') {
    try { elementFromPoint = classifyTarget(document.elementFromPoint(selectCenter.x, selectCenter.y)) } catch (_) {}
  }
  return {
    phase, key,
    selectRect,
    selectCenter,
    elementFromPoint,
    value: select ? select.value : null,
    selectFocused: Boolean(select && active === select),
    activeElement: active ? { tag: classifyTarget(active), className: active === select ? (active.className || '') : '' } : null,
    mousePressedTarget: observer ? observer.mousePressedTarget : 'UNAVAILABLE',
    mouseReleasedTarget: observer ? observer.mouseReleasedTarget : 'UNAVAILABLE',
    lastKeyReceiver: observer ? observer.lastKeyReceiver : 'UNAVAILABLE',
    keyReceiverCount: observer ? observer.keyReceiverCount : 0,
    eventTrace: observer ? observer.eventTrace.slice(0, 32) : [],
    inputCount: observer ? observer.inputCount : 0,
    changeCount: observer ? observer.changeCount : 0,
    lastEventValue: observer ? observer.lastEventValue : null,
    dataTheme: document.documentElement.getAttribute('data-theme'),
    dataThemePack: document.documentElement.getAttribute('data-theme-pack'),
  }
}

function browserInstallThemeSelectionObserver() {
  const prior = globalThis.__grmThemeSelectionObserver
  if (prior && prior.select) {
    prior.select.removeEventListener('input', prior.onInput)
    prior.select.removeEventListener('change', prior.onChange)
  }
  if (prior && Array.isArray(prior.listeners)) {
    for (const listener of prior.listeners) {
      document.removeEventListener(listener.type, listener.handler, true)
    }
  }
  delete globalThis.__grmThemeSelectionObserver
  const item = Array.from(document.querySelectorAll('.setting-item')).find((candidate) => {
    const title = candidate.querySelector('.setting-title')
    return title && title.textContent.trim() === '主题模式' && candidate.querySelector('select.setting-select')
  })
  const select = item ? item.querySelector('select.setting-select') : null
  if (!select) return { installed: false }
  const classifyTarget = (target) => {
    if (!target) return 'NONE'
    if (target === select || select.contains(target)) return 'SELECT'
    if (target === document.body) return 'BODY'
    return 'OTHER'
  }
  const observer = {
    select,
    inputCount: 0,
    changeCount: 0,
    lastEventValue: null,
    mousePressedTarget: 'UNAVAILABLE',
    mouseReleasedTarget: 'UNAVAILABLE',
    lastKeyReceiver: 'UNAVAILABLE',
    keyReceiverCount: 0,
    eventTrace: [],
    listeners: [],
  }
  const eventTypes = ['mousedown', 'mouseup', 'click', 'focus', 'blur', 'keydown', 'keyup', 'input', 'change']
  for (const type of eventTypes) {
    const handler = (event) => {
      const target = classifyTarget(event.target)
      const key = event.type === 'keydown' || event.type === 'keyup' ? event.key : null
      observer.eventTrace.push({ type: event.type, key, target })
      if (observer.eventTrace.length > 32) observer.eventTrace.shift()
      if (event.type === 'mousedown') observer.mousePressedTarget = target
      if (event.type === 'mouseup') observer.mouseReleasedTarget = target
      if (event.type === 'keydown' || event.type === 'keyup') {
        observer.lastKeyReceiver = target
        observer.keyReceiverCount += 1
      }
    }
    observer.listeners.push({ type, handler })
    document.addEventListener(type, handler, true)
  }
  observer.onInput = () => {
    observer.inputCount += 1
    observer.lastEventValue = observer.select.value
  }
  observer.onChange = () => {
    observer.changeCount += 1
    observer.lastEventValue = observer.select.value
  }
  select.addEventListener('input', observer.onInput)
  select.addEventListener('change', observer.onChange)
  globalThis.__grmThemeSelectionObserver = observer
  return { installed: true }
}

function browserDisposeThemeSelectionObserver() {
  const observer = globalThis.__grmThemeSelectionObserver
  if (observer && observer.select) {
    observer.select.removeEventListener('input', observer.onInput)
    observer.select.removeEventListener('change', observer.onChange)
  }
  if (observer && Array.isArray(observer.listeners)) {
    for (const listener of observer.listeners) {
      document.removeEventListener(listener.type, listener.handler, true)
    }
  }
  delete globalThis.__grmThemeSelectionObserver
  return true
}

function themeSelectionObserverExpression(action, phase, key) {
  if (action === 'install') return '(' + browserInstallThemeSelectionObserver.toString() + ')()'
  if (action === 'dispose') return '(' + browserDisposeThemeSelectionObserver.toString() + ')()'
  return '(' + browserThemeSelectionSnapshot.toString() + ')(' + JSON.stringify(phase || 'unknown') + ',' + JSON.stringify(key || null) + ')'
}

async function dispatchKey(cdp, key, modifiers = 0) {
  const codes = { Tab: 9, Home: 36, ArrowDown: 40, Enter: 13 }
  const code = codes[key]
  if (!code) throw new Error('unsupported keyboard key in controlled UI action: ' + key)
  const params = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers }
  await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, params))
  await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, params))
}

async function dispatchNativeSelectKey(cdp, key) {
  const codes = { Home: 36, ArrowDown: 40, Enter: 13 }
  const code = codes[key]
  if (!code) throw new Error('unsupported native select key in controlled UI action: ' + key)
  const params = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code }
  await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, params))
  await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, params))
}

async function captureFocusTrace(cdp) {
  await cdp.evaluate('document.activeElement && document.activeElement.blur(); true')
  const snapshotExpression = focusSnapshotExpression()
  const tab = []
  const shiftTab = []
  const foundActions = new Set()
  for (let i = 0; i < 64; i += 1) {
    await dispatchKey(cdp, 'Tab')
    const snapshot = await cdp.evaluate(snapshotExpression)
    tab.push(snapshot)
    if (snapshot && snapshot.focusVisible && snapshot.className.includes('action-mark-read')) foundActions.add('标为已读')
    if (snapshot && snapshot.focusVisible && snapshot.className.includes('action-copy')) foundActions.add('复制消息')
    if (snapshot && snapshot.focusVisible && snapshot.className.includes('action-delete')) foundActions.add('删除消息')
    if (foundActions.size === 3) break
  }
  for (let i = 0; i < 2; i += 1) {
    await dispatchKey(cdp, 'Tab', 8)
    shiftTab.push(await cdp.evaluate(snapshotExpression))
  }
  const returnToAction = []
  for (let i = 0; i < 6; i += 1) {
    await dispatchKey(cdp, 'Tab')
    const snapshot = await cdp.evaluate(snapshotExpression)
    returnToAction.push(snapshot)
    if (snapshot && snapshot.accessibleName === '删除消息' && snapshot.focusVisible) break
  }
  return { tab, shiftTab, returnToAction: returnToAction[returnToAction.length - 1] || null }
}

async function captureScreenshotOnce(cdp) {
  try {
    const result = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false })
    const buffer = Buffer.from(result.data || '', 'base64')
    if (!buffer.length) throw new Error('CDP returned an empty screenshot')
    return buffer
  } catch (error) {
    error.noScreenshotRetry = true
    error.stage = 'screenshot'
    throw error
  }
}

function writeEvidenceOnce(filePath, contents) {
  fs.writeFileSync(filePath, contents, { flag: 'wx' })
}

async function navigateToHash(state, hash, wait = waitFor) {
  const target = ROUTE_READINESS_TARGETS[hash]
  if (!target) throw new Error('unsupported route readiness target')

  const runtimeErrors = createRouteRuntimeErrorCollector(state.cdp && state.cdp.socket)
  let observerInstalled = false
  let lastSnapshot = null
  let firstSnapshotObserved = false
  const routeDispatch = {
    attempted: false,
    returnedHashClass: 'unavailable',
    exactTargetAtReturn: false,
    firstObservedHashClass: 'unavailable',
  }
  let error = null
  try {
    if (state.cdp && typeof state.cdp.send === 'function' && state.cdp.socket) {
      try { await state.cdp.send('Runtime.enable', {}, 1000) } catch (_) { runtimeErrors.record('observation_failed') }
    }
    try {
      const installResult = await state.cdp.evaluate(routeReadinessObserverExpression('install', hash))
      if (!installResult || installResult.installed !== true) throw new Error('observer installation failed')
      observerInstalled = true
    } catch (_) {
      runtimeErrors.record('observation_failed')
      throw new Error('route readiness observer could not be installed')
    }

    routeDispatch.attempted = true
    let dispatchResult
    try {
      dispatchResult = await state.cdp.evaluate(routeExpression(hash))
      const returnedHash = dispatchResult && typeof dispatchResult === 'object' ? dispatchResult.hash : undefined
      routeDispatch.returnedHashClass = classifyRouteHashValue(returnedHash, hash)
      routeDispatch.exactTargetAtReturn = routeDispatch.returnedHashClass === 'target'
    } catch (_) {
      runtimeErrors.record('observation_failed')
      throw new Error('route change could not be dispatched')
    }
    try {
      await state.cdp.evaluate(routeReadinessObserverExpression('record', hash, 'dispatch-return'), 1500)
    } catch (_) { runtimeErrors.record('observation_failed') }
    try {
      return await wait(async () => {
        try {
          const snapshotStage = firstSnapshotObserved ? 'observation' : 'first-observation'
          lastSnapshot = await state.cdp.evaluate(routeReadinessObserverExpression('snapshot', hash, snapshotStage), 1500)
        } catch (_) {
          runtimeErrors.record('observation_failed')
          return false
        }
        if (!lastSnapshot || lastSnapshot.observerAvailable !== true) runtimeErrors.record('observation_failed')
        if (!firstSnapshotObserved && lastSnapshot && lastSnapshot.observerAvailable === true) {
          routeDispatch.firstObservedHashClass = classifyRouteHashSnapshot(lastSnapshot)
          firstSnapshotObserved = true
        }
        const diagnostic = createRouteReadinessDiagnostic(lastSnapshot, hash, runtimeErrors.snapshot(), routeDispatch)
        if (diagnostic.failureKind !== 'ready') return false
        try {
          const finalSnapshot = await state.cdp.evaluate(routeReadinessObserverExpression('snapshot', hash, 'final-success'), 1500)
          if (finalSnapshot && finalSnapshot.observerAvailable === true) lastSnapshot = finalSnapshot
        } catch (_) { runtimeErrors.record('observation_failed') }
        const finalDiagnostic = createRouteReadinessDiagnostic(lastSnapshot, hash, runtimeErrors.snapshot(), routeDispatch)
        return finalDiagnostic.failureKind === 'ready' ? finalDiagnostic : false
      }, { timeoutMs: 15000, intervalMs: 200, message: 'route did not become ready: ' + hash })
    } catch (waitError) {
      error = waitError
      try {
        lastSnapshot = await state.cdp.evaluate(routeReadinessObserverExpression('snapshot', hash, 'final-timeout'), 1500)
        if (!lastSnapshot || lastSnapshot.observerAvailable !== true) runtimeErrors.record('observation_failed')
      } catch (_) { runtimeErrors.record('observation_failed') }
      if (!firstSnapshotObserved && lastSnapshot && lastSnapshot.observerAvailable === true) {
        routeDispatch.firstObservedHashClass = classifyRouteHashSnapshot(lastSnapshot)
        firstSnapshotObserved = true
      }
      error.routeReadinessDiagnostic = createRouteReadinessDiagnostic(lastSnapshot, hash, runtimeErrors.snapshot(), routeDispatch)
      error.stage = 'route-readiness'
      throw error
    }
  } catch (caughtError) {
    error = error || caughtError
    if (!error.routeReadinessDiagnostic) {
      if (!firstSnapshotObserved && lastSnapshot && lastSnapshot.observerAvailable === true) {
        routeDispatch.firstObservedHashClass = classifyRouteHashSnapshot(lastSnapshot)
        firstSnapshotObserved = true
      }
      error.routeReadinessDiagnostic = createRouteReadinessDiagnostic(lastSnapshot, hash, runtimeErrors.snapshot(), routeDispatch)
      error.stage = 'route-readiness'
    }
    throw error
  } finally {
    if (observerInstalled) {
      try { await state.cdp.evaluate(routeReadinessObserverExpression('dispose', hash), 1500) } catch (_) {}
    }
    runtimeErrors.dispose()
  }
}

async function verifyLiveOwnedPage(state) {
  const info = await state.cdp.evaluate(pageProofExpression(), 25000)
  const proof = assertOwnedPageProof(info)
  state.pageVerified = true
  state.owner.pageProof = proof
  state.owner.status = 'LIVE_PAGE_ROOT_VERIFIED'
  updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
  return proof
}

async function injectLiveFixtures(state, proof) {
  const expression = fixtureInjectionExpression(proof)
  const result = await state.cdp.evaluate(expression)
  if (!result || result.accepted !== true) {
    const error = new Error('live page URL changed before isolated fixture injection')
    error.pageUrlDiagnostic = createPageUrlDiagnostic({
      pageUrlDiagnostic: proof && proof.pageUrlDiagnostic,
      pageLocationAtInjection: result && result.pageLocationAtInjection,
    })
    throw error
  }
  const expectedIds = FIXTURES.map((item) => item.id).sort()
  const actualIds = Array.isArray(result && result.ids) ? result.ids.slice().sort() : []
  if (result.origin !== EXPECTED_ORIGIN || result.key !== STORAGE_KEY || result.writeCount !== 1 ||
      JSON.stringify(actualIds) !== JSON.stringify(expectedIds) || result.unreadCount !== FIXTURES.length) {
    throw new Error('isolated localStorage fixture injection did not write the exact schema once')
  }
  state.fixtureInjected = true
  state.owner.fixtureStorageKey = STORAGE_KEY
  state.owner.fixtureWriteCount = 1
  updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
}

async function readFixtureState(state) {
  return state.cdp.evaluate('(' + browserReadFixtureState.toString() + ')(' + JSON.stringify(EXPECTED_ORIGIN) + ')')
}

async function readActionState(state) {
  const result = await state.cdp.evaluate('(' + browserVerifyActionState.toString() + ')(' + JSON.stringify(EXPECTED_ORIGIN) + ')')
  result.actionCount = state.actionLedger.filter((item) => item.action === 'mark-read').length
  return result
}

function normalizeThemeSelectionValue(value) {
  return THEME_SELECTION_OPTION_VALUES.includes(value) ? value : 'unavailable'
}

function normalizeThemeSelectionTarget(value) {
  return ['SELECT', 'BODY', 'OTHER', 'NONE', 'UNAVAILABLE'].includes(value) ? value : 'UNAVAILABLE'
}

function normalizeThemeSelectionRect(value) {
  if (!value || typeof value !== 'object') return null
  const fields = ['x', 'y', 'width', 'height']
  if (!fields.every((field) => typeof value[field] === 'number' && Number.isFinite(value[field]) && Math.abs(value[field]) <= 1000000)) return null
  if (value.width <= 0 || value.height <= 0) return null
  return { x: value.x, y: value.y, width: value.width, height: value.height }
}

function normalizeThemeSelectionCenter(value) {
  if (!value || typeof value !== 'object') return null
  if (typeof value.x !== 'number' || !Number.isFinite(value.x) || Math.abs(value.x) > 1000000) return null
  if (typeof value.y !== 'number' || !Number.isFinite(value.y) || Math.abs(value.y) > 1000000) return null
  return { x: value.x, y: value.y }
}

function normalizeThemeSelectionKey(value) {
  return ['Home', 'ArrowDown', 'Enter', 'Tab'].includes(value) ? value : null
}

function normalizeThemeSelectionEventTrace(value) {
  if (!Array.isArray(value)) return []
  return value.slice(0, THEME_SELECTION_DIAGNOSTIC_MAX_EVENTS).map((event) => {
    const source = event && typeof event === 'object' ? event : {}
    return {
      type: ['mousedown', 'mouseup', 'click', 'focus', 'blur', 'keydown', 'keyup', 'input', 'change'].includes(source.type)
        ? source.type : 'unavailable',
      key: normalizeThemeSelectionKey(source.key),
      target: normalizeThemeSelectionTarget(source.target),
    }
  })
}

function normalizeThemeSelectionSnapshot(snapshot) {
  const value = snapshot && typeof snapshot === 'object' ? snapshot : {}
  const active = value.activeElement && typeof value.activeElement === 'object' ? value.activeElement : {}
  const phase = ['before', 'mouse-pressed', 'mouse-released', 'home-after', 'arrow-down-after', 'enter-after', 'success-final', 'timeout-final', 'focus-tab-after', 'focus-shift-tab-after'].includes(value.phase)
    ? value.phase : 'unknown'
  const key = normalizeThemeSelectionKey(value.key)
  const activeTag = ['SELECT', 'BODY'].includes(active.tag) ? active.tag : 'OTHER'
  return {
    phase, key,
    selectRect: normalizeThemeSelectionRect(value.selectRect),
    selectCenter: normalizeThemeSelectionCenter(value.selectCenter),
    elementFromPoint: normalizeThemeSelectionTarget(value.elementFromPoint),
    value: normalizeThemeSelectionValue(value.value),
    selectFocused: value.selectFocused === true,
    activeElement: { tag: activeTag, className: active.className === 'setting-select' ? 'setting-select' : '' },
    mousePressedTarget: normalizeThemeSelectionTarget(value.mousePressedTarget),
    mouseReleasedTarget: normalizeThemeSelectionTarget(value.mouseReleasedTarget),
    lastKeyReceiver: normalizeThemeSelectionTarget(value.lastKeyReceiver),
    keyReceiverCount: Number.isInteger(value.keyReceiverCount) ? Math.max(0, Math.min(THEME_SELECTION_DIAGNOSTIC_MAX_EVENTS, value.keyReceiverCount)) : 0,
    inputCount: Number.isInteger(value.inputCount) ? Math.max(0, Math.min(99, value.inputCount)) : 0,
    changeCount: Number.isInteger(value.changeCount) ? Math.max(0, Math.min(99, value.changeCount)) : 0,
    lastEventValue: normalizeThemeSelectionValue(value.lastEventValue),
    dataTheme: normalizeThemeSelectionValue(value.dataTheme),
    dataThemePack: normalizeThemeSelectionValue(value.dataThemePack),
  }
}

function normalizeThemeSelectionFocusControl(control) {
  if (!control || typeof control !== 'object') return null
  const normalizeSteps = (value) => Array.isArray(value)
    ? value.slice(0, THEME_SELECTION_FOCUS_CONTROL_MAX_STEPS).map(normalizeThemeSelectionSnapshot)
    : []
  return {
    schemaVersion: 1,
    tab: normalizeSteps(control.tab),
    shiftTab: normalizeSteps(control.shiftTab),
    selectFocused: control.selectFocused === true,
    observationErrors: Number.isInteger(control.observationErrors)
      ? Math.max(0, Math.min(9, control.observationErrors)) : 0,
    eventTrace: normalizeThemeSelectionEventTrace(control.eventTrace),
  }
}

function normalizeThemeSelectionDiagnostic(diagnostic) {
  const value = diagnostic && typeof diagnostic === 'object' ? diagnostic : {}
  const optionValues = Array.isArray(value.optionValues)
    ? value.optionValues.filter((option) => THEME_SELECTION_OPTION_VALUES.includes(option)).slice(0, THEME_SELECTION_OPTION_VALUES.length)
    : []
  const steps = Array.isArray(value.steps)
    ? value.steps.slice(0, THEME_SELECTION_DIAGNOSTIC_MAX_STEPS).map(normalizeThemeSelectionSnapshot)
    : []
  const timeoutFinal = value.timeoutFinal ? normalizeThemeSelectionSnapshot(value.timeoutFinal) : null
  return {
    schemaVersion: 2,
    targetTheme: normalizeThemeSelectionValue(value.targetTheme),
    optionValues,
    targetIndex: Number.isInteger(value.targetIndex) ? value.targetIndex : -1,
    selectRect: normalizeThemeSelectionRect(value.selectRect),
    selectCenter: normalizeThemeSelectionCenter(value.selectCenter),
    elementFromPoint: normalizeThemeSelectionTarget(value.elementFromPoint),
    mousePressedTarget: normalizeThemeSelectionTarget(value.mousePressedTarget),
    mouseReleasedTarget: normalizeThemeSelectionTarget(value.mouseReleasedTarget),
    lastKeyReceiver: normalizeThemeSelectionTarget(value.lastKeyReceiver),
    keyReceiverCount: Number.isInteger(value.keyReceiverCount)
      ? Math.max(0, Math.min(THEME_SELECTION_DIAGNOSTIC_MAX_EVENTS, value.keyReceiverCount)) : 0,
    eventTrace: normalizeThemeSelectionEventTrace(value.eventTrace),
    steps,
    timeoutFinal,
    focusControl: normalizeThemeSelectionFocusControl(value.focusControl),
    observationErrors: Number.isInteger(value.observationErrors) ? Math.max(0, Math.min(9, value.observationErrors)) : 0,
  }
}

function updateThemeSelectionDiagnosticFromRaw(diagnostic, raw) {
  if (!diagnostic || !raw || typeof raw !== 'object') return
  diagnostic.selectRect = normalizeThemeSelectionRect(raw.selectRect)
  diagnostic.selectCenter = normalizeThemeSelectionCenter(raw.selectCenter)
  diagnostic.elementFromPoint = normalizeThemeSelectionTarget(raw.elementFromPoint)
  diagnostic.mousePressedTarget = normalizeThemeSelectionTarget(raw.mousePressedTarget)
  diagnostic.mouseReleasedTarget = normalizeThemeSelectionTarget(raw.mouseReleasedTarget)
  diagnostic.lastKeyReceiver = normalizeThemeSelectionTarget(raw.lastKeyReceiver)
  diagnostic.keyReceiverCount = Number.isInteger(raw.keyReceiverCount)
    ? Math.max(0, Math.min(THEME_SELECTION_DIAGNOSTIC_MAX_EVENTS, raw.keyReceiverCount)) : 0
  diagnostic.eventTrace = normalizeThemeSelectionEventTrace(raw.eventTrace)
}

async function captureThemeSelectionDiagnostic(state, phase, key = null) {
  if (!state.themeSelectionDiagnostic) return null
  try {
    const raw = await state.cdp.evaluate(themeSelectionObserverExpression('snapshot', phase, key))
    const snapshot = normalizeThemeSelectionSnapshot(raw)
    updateThemeSelectionDiagnosticFromRaw(state.themeSelectionDiagnostic, raw)
    if (state.themeSelectionDiagnostic.steps.length < THEME_SELECTION_DIAGNOSTIC_MAX_STEPS) {
      state.themeSelectionDiagnostic.steps.push(snapshot)
    }
    state.themeSelectionDiagnostic.timeoutFinal = snapshot
    return snapshot
  } catch (_) {
    state.themeSelectionDiagnostic.observationErrors += 1
    return null
  }
}

async function captureThemeSelectionFocusControl(cdp) {
  const control = {
    schemaVersion: 1,
    tab: [],
    shiftTab: [],
    selectFocused: false,
    observationErrors: 0,
    eventTrace: [],
  }
  const capture = async (phase, modifiers, target) => {
    try {
      await dispatchKey(cdp, 'Tab', modifiers)
      const raw = await cdp.evaluate(themeSelectionObserverExpression('snapshot', phase, 'Tab'))
      const snapshot = normalizeThemeSelectionSnapshot(raw)
      target.push(snapshot)
      control.eventTrace = normalizeThemeSelectionEventTrace(raw && raw.eventTrace)
      if (snapshot.selectFocused) control.selectFocused = true
    } catch (_) {
      control.observationErrors += 1
    }
  }
  for (let i = 0; i < THEME_SELECTION_FOCUS_CONTROL_MAX_STEPS && !control.selectFocused; i += 1) {
    await capture('focus-tab-after', 0, control.tab)
  }
  for (let i = 0; i < 2 && !control.selectFocused; i += 1) {
    await capture('focus-shift-tab-after', 8, control.shiftTab)
  }
  return normalizeThemeSelectionFocusControl(control)
}

async function openSettings(state) {
  return navigateToHash(state, '#/settings')
}

async function selectThemeThroughSettings(state, theme) {
  const info = await state.cdp.evaluate('(' + browserSelectThemeInfo.toString() + ')(' + JSON.stringify(THEME_SETTING_TITLE) + ')')
  const targetIndex = info.targetIndexes && info.targetIndexes[theme]
  if (!Number.isInteger(targetIndex) || targetIndex < 0) throw new Error('Settings theme selector lacks target value ' + theme)
  const selectRect = normalizeThemeSelectionRect(info.rect)
  const selectCenter = selectRect
    ? { x: selectRect.x + selectRect.width / 2, y: selectRect.y + selectRect.height / 2 }
    : null
  state.themeSelectionDiagnostic = {
    schemaVersion: 2,
    targetTheme: theme,
    optionValues: Array.isArray(info.values) ? info.values.slice() : [],
    targetIndex,
    selectRect,
    selectCenter,
    elementFromPoint: 'UNAVAILABLE',
    mousePressedTarget: 'UNAVAILABLE',
    mouseReleasedTarget: 'UNAVAILABLE',
    lastKeyReceiver: 'UNAVAILABLE',
    keyReceiverCount: 0,
    eventTrace: [],
    steps: [],
    timeoutFinal: null,
    focusControl: null,
    observationErrors: 0,
  }
  let observerInstalled = false
  let focusControlAttempted = false
  try {
    if (!selectRect || !selectCenter) throw new Error('Settings theme selector has invalid geometry')
    const install = await state.cdp.evaluate(themeSelectionObserverExpression('install'))
    if (!install || install.installed !== true) throw new Error('Settings theme selection observer could not be installed')
    observerInstalled = true
    await captureThemeSelectionDiagnostic(state, 'before')
    const x = selectCenter.x
    const y = selectCenter.y
    await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
    await state.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await captureThemeSelectionDiagnostic(state, 'mouse-pressed')
    await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    const mouseReleasedSnapshot = await captureThemeSelectionDiagnostic(state, 'mouse-released')
    if (!mouseReleasedSnapshot || mouseReleasedSnapshot.selectFocused !== true) {
      focusControlAttempted = true
      state.themeSelectionDiagnostic.focusControl = await captureThemeSelectionFocusControl(state.cdp)
      if (!state.themeSelectionDiagnostic.focusControl || state.themeSelectionDiagnostic.focusControl.selectFocused !== true) {
        throw new Error('Settings theme selector did not receive focus through bounded Tab fallback')
      }
    }
    await dispatchNativeSelectKey(state.cdp, 'Home')
    await captureThemeSelectionDiagnostic(state, 'home-after', 'Home')
    for (let i = 0; i < targetIndex; i += 1) {
      await dispatchNativeSelectKey(state.cdp, 'ArrowDown')
      await captureThemeSelectionDiagnostic(state, 'arrow-down-after', 'ArrowDown')
    }
    await dispatchNativeSelectKey(state.cdp, 'Enter')
    await captureThemeSelectionDiagnostic(state, 'enter-after', 'Enter')
    state.actionLedger.push({ action: 'theme-select', theme, control: 'Settings UI select.setting-select' })
    await waitFor(async () => {
      const result = await state.cdp.evaluate('(' + browserReadTheme.toString() + ')()')
      return result && result.theme === theme && result.themePack === theme && result.settingValues.includes(theme) ? result : false
    }, { timeoutMs: 10000, intervalMs: 200, message: 'Settings UI did not apply theme ' + theme })
    await captureThemeSelectionDiagnostic(state, 'success-final')
  } catch (error) {
    await captureThemeSelectionDiagnostic(state, 'timeout-final')
    if (observerInstalled && !focusControlAttempted) {
      focusControlAttempted = true
      try {
        state.themeSelectionDiagnostic.focusControl = await captureThemeSelectionFocusControl(state.cdp)
      } catch (_) {
        state.themeSelectionDiagnostic.focusControl = {
          schemaVersion: 1, tab: [], shiftTab: [], selectFocused: false, observationErrors: 1, eventTrace: [],
        }
      }
    }
    error.themeSelectionDiagnostic = normalizeThemeSelectionDiagnostic(state.themeSelectionDiagnostic)
    throw error
  } finally {
    if (observerInstalled) {
      try { await state.cdp.evaluate(themeSelectionObserverExpression('dispose')) } catch (_) {}
    }
  }
}

async function verifyTheme(state, theme) {
  const result = await state.cdp.evaluate('(' + browserReadTheme.toString() + ')()')
  if (!result || result.theme !== theme || result.themePack !== theme || !result.settingValues.includes(theme)) {
    throw new Error('Settings UI theme selection did not persist to the page attributes')
  }
  return result
}

function readFiniteViewportReadbackValue(source, key) {
  if (!source || (typeof source !== 'object' && typeof source !== 'function')) return null
  try {
    const value = source[key]
    return Number.isFinite(value) ? value : null
  } catch (_) {
    return null
  }
}

const DEVICE_SCALE_FACTOR_READBACK_TOLERANCE = 1e-6

function isViewportReadbackFieldMismatch(field, expected, actual) {
  if (field !== 'deviceScaleFactor') return actual[field] !== expected[field]
  if (!Number.isFinite(expected[field]) || !Number.isFinite(actual[field])) return true
  return Math.abs(actual[field] - expected[field]) > DEVICE_SCALE_FACTOR_READBACK_TOLERANCE
}

function normalizeViewportReadbackDiagnostic(value) {
  const source = value && typeof value === 'object' ? value : {}
  let kind = 'read-failure'
  let expectedSource = null
  let actualSource = null
  try {
    if (source.kind === 'field-mismatch') kind = 'field-mismatch'
    expectedSource = source.expected
    actualSource = source.actual
  } catch (_) {}
  const expected = {
    width: readFiniteViewportReadbackValue(expectedSource, 'width'),
    height: readFiniteViewportReadbackValue(expectedSource, 'height'),
    deviceScaleFactor: readFiniteViewportReadbackValue(expectedSource, 'deviceScaleFactor'),
  }
  const actual = {
    width: readFiniteViewportReadbackValue(actualSource, 'width'),
    height: readFiniteViewportReadbackValue(actualSource, 'height'),
    deviceScaleFactor: readFiniteViewportReadbackValue(actualSource, 'deviceScaleFactor'),
  }
  const fields = ['width', 'height', 'deviceScaleFactor']
  return {
    schemaVersion: 1,
    kind,
    expected,
    actual,
    mismatchedFields: kind === 'field-mismatch'
      ? fields.filter((field) => isViewportReadbackFieldMismatch(field, expected, actual))
      : [],
  }
}

async function setViewport(state, viewport) {
  await state.cdp.send('Emulation.setDeviceMetricsOverride', viewport)
  const expected = { width: viewport.width, height: viewport.height, deviceScaleFactor: 1 }
  let actual
  try {
    actual = await state.cdp.evaluate('(' + browserCurrentViewport.toString() + ')()')
  } catch (_) {
    const error = new Error('viewport readback failed')
    error.viewportReadbackDiagnostic = normalizeViewportReadbackDiagnostic({ kind: 'read-failure', expected, actual: null })
    throw error
  }
  const diagnostic = normalizeViewportReadbackDiagnostic({ kind: 'field-mismatch', expected, actual })
  if (diagnostic.mismatchedFields.length) {
    const error = new Error('viewport did not read back exactly')
    error.viewportReadbackDiagnostic = diagnostic
    throw error
  }
  return actual
}

async function positionList(state, point) {
  const fixture = point.fixtureId ? FIXTURES.find((item) => item.id === point.fixtureId) : null
  const expression = '(' + browserPreparePoint.toString() + ')(' + JSON.stringify({ kind: point.kind, fixture }) + ')'
  const result = await state.cdp.evaluate(expression)
  if (!result || result.clientHeight <= 0) throw new Error('message list cannot be positioned for evidence capture')
  return result
}

async function positionContrastTarget(state, fixture, kind) {
  const result = await state.cdp.evaluate(contrastTargetPositionExpression(fixture, kind))
  if (!result || result.clientHeight <= 0) throw new Error('message list cannot position the requested contrast target')
  return result
}

async function captureContrastScreenshot(state, cell, measurement, fixtureId, targets, captureMode, key) {
  if (!Array.isArray(targets) || targets.length === 0) throw new Error('no visible contrast target can be sampled for ' + fixtureId)
  const targetSuffix = captureMode === 'fixture-viewport' ? '' : '-' + targets[0].kind
  const screenshotName = key + '-contrast-' + fixtureId + targetSuffix + '.png'
  if (state.capturedKeys.has(screenshotName)) throw new Error('duplicate contrast screenshot capture is prohibited: ' + screenshotName)
  state.capturedKeys.add(screenshotName)
  const png = await captureScreenshotOnce(state.cdp)
  const screenshotSha256 = crypto.createHash('sha256').update(png).digest('hex').toUpperCase()
  writeEvidenceOnce(path.join(state.layout.evidence, screenshotName), png)
  state.successScreenshots.push(screenshotName)
  const item = measurement.items.find((candidate) => candidate.id === fixtureId)
  if (!item) throw new Error('contrast screenshot measurement is missing fixture ' + fixtureId)
  const source = {
    screenshot: screenshotName,
    screenshotSha256,
    captureMode,
    viewport: { width: cell.viewport.width, height: cell.viewport.height },
    listScrollTop: measurement.list.scrollTop,
    listRect: Object.assign({}, measurement.list.rect),
  }
  const samples = sampleContrastEvidence({
    items: [{ id: item.id, contrastTargets: targets }],
  }, png, cell.viewport, source)
  return {
    samples,
    screenshot: { file: screenshotName, sha256: screenshotSha256, fixtureId, kinds: targets.map((target) => target.kind) },
  }
}

async function captureContrastEvidenceForCell(state, cell, focusTrace, originalMeasurement) {
  const contrast = []
  const screenshots = []
  const expression = measureExpression(focusTrace)
  let captureError = null
  try {
    for (const fixture of FIXTURES) {
      await positionList(state, { kind: 'fixture', fixtureId: fixture.id })
      const measurement = await state.cdp.evaluate(expression, 20000)
      const item = measurement && Array.isArray(measurement.items) ? measurement.items.find((candidate) => candidate.id === fixture.id) : null
      if (!item || !Array.isArray(item.contrastTargets) || item.contrastTargets.length !== CONTRAST_TARGET_KINDS.length ||
          CONTRAST_TARGET_KINDS.some((kind) => item.contrastTargets.filter((target) => target && target.kind === kind && target.fixtureId === fixture.id).length !== 1)) {
        throw new Error('contrast measurement is missing one or more text targets for ' + fixture.id)
      }
      const sampledKinds = new Set()
      const visibleTargets = item.contrastTargets.filter((target) => target.visible === true)
      if (visibleTargets.length) {
        const captured = await captureContrastScreenshot(state, cell, measurement, fixture.id, visibleTargets, 'fixture-viewport',
          buildMatrixEvidenceKey(cell.theme, cell.viewport, cell.point))
        contrast.push(...captured.samples)
        screenshots.push(captured.screenshot)
        for (const sample of captured.samples) sampledKinds.add(sample.kind)
      }
      for (const kind of CONTRAST_TARGET_KINDS) {
        if (sampledKinds.has(kind)) continue
        await positionContrastTarget(state, fixture, kind)
        const targetMeasurement = await state.cdp.evaluate(expression, 20000)
        const targetItem = targetMeasurement && Array.isArray(targetMeasurement.items)
          ? targetMeasurement.items.find((candidate) => candidate.id === fixture.id)
          : null
        const target = targetItem && Array.isArray(targetItem.contrastTargets)
          ? targetItem.contrastTargets.filter((candidate) => candidate && candidate.kind === kind && candidate.fixtureId === fixture.id)
          : []
        if (target.length !== 1) throw new Error('contrast target disappeared while positioning ' + kind + ' on ' + fixture.id)
        const captured = await captureContrastScreenshot(state, cell, targetMeasurement, fixture.id, target, 'text-target-viewport',
          buildMatrixEvidenceKey(cell.theme, cell.viewport, cell.point))
        contrast.push(...captured.samples)
        screenshots.push(captured.screenshot)
        sampledKinds.add(kind)
      }
      if (CONTRAST_TARGET_KINDS.some((kind) => !sampledKinds.has(kind))) {
        throw new Error('contrast evidence did not cover all text targets for ' + fixture.id)
      }
    }
  } catch (error) {
    captureError = error
  }

  let restoreError = null
  try {
    const restored = await positionList(state, cell.point)
    const expectedScrollTop = originalMeasurement && originalMeasurement.list && originalMeasurement.list.scrollTop
    if (!restored || !Number.isFinite(expectedScrollTop) ||
        (cell.point.id === 'initial' ? restored.scrollTop !== 0 : Math.abs(restored.scrollTop - expectedScrollTop) > 1)) {
      throw new Error('contrast capture did not restore the original list scroll position')
    }
  } catch (error) {
    restoreError = error
  }
  if (captureError && restoreError) throw new AggregateError([captureError, restoreError], 'contrast capture failed and list restoration also failed')
  if (captureError) throw captureError
  if (restoreError) throw restoreError
  return { contrast, screenshots }
}

async function captureTallFixtureActionsEvidence(state, cell, fixture, originalMeasurement) {
  const key = buildMatrixEvidenceKey(cell.theme, cell.viewport, cell.point) +
    '-reachability-' + fixture.id + '-actions.png'
  if (state.capturedKeys.has(key)) throw new Error('duplicate tall-fixture action evidence capture is prohibited: ' + key)
  state.capturedKeys.add(key)
  let captureError = null
  let evidence = null
  try {
    const positioned = await state.cdp.evaluate(fixtureActionsPositionExpression(fixture), 20000)
    if (!positioned || positioned.fixtureId !== fixture.id || positioned.rowMatches !== 1 ||
        !Number.isFinite(positioned.beforeScrollTop) || !Number.isFinite(positioned.scrollTop) ||
        !Number.isFinite(positioned.clientHeight) || positioned.clientHeight <= 0 ||
        !Number.isFinite(positioned.scrollHeight) || positioned.scrollHeight <= positioned.clientHeight + 1) {
      throw new Error('tall-fixture action area cannot be positioned in the message list')
    }
    const measurement = await state.cdp.evaluate(measureExpression({ tab: [], shiftTab: [] }), 20000)
    const item = measurement && Array.isArray(measurement.items)
      ? measurement.items.find((candidate) => candidate && candidate.id === fixture.id)
      : null
    const list = measurement && measurement.list
    const viewportRect = { left: 0, top: 0, right: cell.viewport.width, bottom: cell.viewport.height,
      width: cell.viewport.width, height: cell.viewport.height }
    const actionNames = ['标为已读', '复制消息', '删除消息']
    const buttonsVisible = item && item.buttonVisible
    const hitTargets = item && item.buttonHitTargets
    const geometryVisible = Boolean(item && list && isPositiveRect(list.rect) && isPositiveRect(item.itemRect) &&
      isPositiveRect(item.actionsRect) && containsRect(list.rect, item.actionsRect) &&
      containsRect(viewportRect, item.actionsRect) && containsRect(item.itemRect, item.actionsRect) &&
      Array.isArray(item.buttonRects) && item.buttonRects.length === actionNames.length &&
      item.buttonRects.every((rect) => isPositiveRect(rect) && containsRect(item.actionsRect, rect) &&
        containsRect(list.rect, rect) && containsRect(viewportRect, rect)))
    const semanticVisible = Boolean(item && JSON.stringify(item.buttonNames) === JSON.stringify(actionNames) &&
      Array.isArray(item.buttonDisabled) && item.buttonDisabled.length === actionNames.length &&
      item.buttonDisabled.every((disabled) => disabled === false) && Array.isArray(buttonsVisible) &&
      buttonsVisible.length === actionNames.length && buttonsVisible.every((visible) => visible === true) &&
      Array.isArray(hitTargets) && hitTargets.length === actionNames.length && hitTargets.every((hit) => hit === true))
    const priorItem = originalMeasurement && Array.isArray(originalMeasurement.items)
      ? originalMeasurement.items.find((candidate) => candidate && candidate.id === fixture.id)
      : null
    const priorButtonsVisible = Boolean(priorItem && Array.isArray(priorItem.buttonRects) &&
      priorItem.buttonRects.length === actionNames.length && priorItem.buttonRects.every((rect) =>
        containsRect(originalMeasurement.list.rect, rect)))
    if (!item || !priorItem || !list || item.id !== fixture.id || item.textCodePoints < 1 ||
        Math.abs(item.itemRect.height - priorItem.itemRect.height) > 1 || !geometryVisible || !semanticVisible ||
        Math.abs(positioned.beforeScrollTop - originalMeasurement.list.scrollTop) > 1 ||
        Math.abs(positioned.clientHeight - list.clientHeight) > 1 || Math.abs(positioned.scrollHeight - list.scrollHeight) > 1 ||
        Math.abs(list.scrollTop - positioned.scrollTop) > 1 ||
        (!priorButtonsVisible && Math.abs(list.scrollTop - positioned.beforeScrollTop) <= 1)) {
      throw new Error('tall message action segment is not fully reachable and visible')
    }
    const png = await captureScreenshotOnce(state.cdp)
    assertScreenshotViewport(png, cell.viewport)
    const screenshotSha256 = crypto.createHash('sha256').update(png).digest('hex').toUpperCase()
    writeEvidenceOnce(path.join(state.layout.evidence, key), png)
    state.successScreenshots.push(key)
    evidence = {
      fixtureId: fixture.id,
      visible: true,
      screenshot: key,
      screenshotSha256,
      viewport: { width: cell.viewport.width, height: cell.viewport.height },
      scrollTopBefore: positioned.beforeScrollTop,
      listScrollTop: list.scrollTop,
      listRect: Object.assign({}, list.rect),
      rowRect: Object.assign({}, item.itemRect),
      actionsRect: Object.assign({}, item.actionsRect),
      buttonRects: item.buttonRects.map((rect) => Object.assign({}, rect)),
      buttonNames: item.buttonNames.slice(),
      buttonDisabled: item.buttonDisabled.slice(),
      buttonVisible: buttonsVisible.slice(),
      buttonHitTargets: hitTargets.slice(),
    }
  } catch (error) {
    captureError = error instanceof Error ? error : new Error(String(error))
  }

  let restoreError = null
  try {
    const expectedScrollTop = originalMeasurement && originalMeasurement.list && originalMeasurement.list.scrollTop
    const restored = await state.cdp.evaluate(restoreMessageListScrollExpression(expectedScrollTop), 20000)
    if (!restored || !Number.isFinite(expectedScrollTop) ||
        Math.abs(restored.scrollTop - expectedScrollTop) > 1) {
      throw new Error('tall-fixture action capture did not restore the original list scroll position')
    }
  } catch (error) {
    restoreError = error instanceof Error ? error : new Error(String(error))
  }
  if (captureError && restoreError) {
    throw new AggregateError([captureError, restoreError], 'tall-fixture action capture failed and list restoration also failed')
  }
  if (captureError) throw captureError
  if (restoreError) throw restoreError
  return evidence
}

async function captureFocusForFirstCell(state, cell) {
  if (cell.point.id !== 'initial') return { tab: [], shiftTab: [] }
  return captureFocusTrace(state.cdp)
}

async function captureCell(state, cell, focusTrace) {
  const key = buildMatrixEvidenceKey(cell.theme, cell.viewport, cell.point)
  if (state.capturedKeys.has(key)) throw new Error('duplicate screenshot capture is prohibited: ' + key)
  state.capturedKeys.add(key)
  const measurement = await state.cdp.evaluate(measureExpression(focusTrace), 20000)
  if (cell.point.id === 'initial' && (!measurement || !measurement.list || measurement.list.scrollTop !== 0)) {
    throw new Error('initial official measurement must be captured at list scrollTop 0')
  }
  const png = await captureScreenshotOnce(state.cdp)
  assertScreenshotViewport(png, cell.viewport)
  const screenshotName = key + '.png'
  const screenshotPath = path.join(state.layout.evidence, screenshotName)
  writeEvidenceOnce(screenshotPath, png)
  state.successScreenshots.push(screenshotName)
  const contrastEvidence = await captureContrastEvidenceForCell(state, cell, focusTrace, measurement)
  const contrast = contrastEvidence.contrast
  for (const item of measurement.items) {
    item.contrastSamples = contrast.filter((sample) => sample.fixtureId === item.id)
    item.scrollOwner = item.scrollOwners.length === 1 ? item.scrollOwners[0] : ''
  }
  let targetItem = cell.point.kind === 'fixture'
    ? measurement.items.find((item) => item && item.id === cell.point.fixtureId)
    : null
  if (cell.point.kind === 'bottom' && measurement.items.every((item) => item &&
      Number.isSafeInteger(item.domOrder) && item.domOrder >= 0) &&
      new Set(measurement.items.map((item) => item.domOrder)).size === measurement.items.length) {
    targetItem = measurement.items.slice().sort((left, right) => left.domOrder - right.domOrder).slice(-1)[0] || null
  }
  let reachabilityEvidenceScreenshots = []
  if (targetItem && targetItem.itemRect.height > measurement.list.clientHeight + 1) {
    const fixture = FIXTURES.find((item) => item.id === targetItem.id)
    if (!fixture) throw new Error('tall message target fixture identity is missing')
    const actions = await captureTallFixtureActionsEvidence(state, cell, fixture, measurement)
    targetItem.tallReachability = {
      fixtureId: targetItem.id,
      capturePointId: cell.point.id,
      rowHeight: targetItem.itemRect.height,
      listHeight: measurement.list.clientHeight,
      actions,
    }
    reachabilityEvidenceScreenshots = [{
      file: actions.screenshot,
      sha256: actions.screenshotSha256,
      fixtureId: actions.fixtureId,
      segment: 'actions',
    }]
  }
  const record = {
    schemaVersion: 1,
    runner: RUNNER_ID,
    runNonce: state.owner.runNonce,
    capturedAt: new Date().toISOString(),
    appRoot: OWNED_APP_ROOT,
    pageRootVerified: state.pageVerified,
    fixtureStorageKey: STORAGE_KEY,
    fixtureIds: FIXTURES.map((item) => item.id),
    cell: { theme: cell.theme, viewport: cell.viewport, point: cell.point },
    screenshot: screenshotName,
    screenshotSha256: crypto.createHash('sha256').update(png).digest('hex').toUpperCase(),
    contrastEvidenceScreenshots: contrastEvidence.screenshots,
    reachabilityEvidenceScreenshots,
    contrast,
    measurement,
  }
  writeEvidenceOnce(path.join(state.layout.evidence, key + '.json'), JSON.stringify(record, null, 2) + '\n')
  state.evidenceFiles.push(key + '.json')
  return Object.assign({}, record, { fileBase: key, measurement })
}

async function captureActionState(state, phase) {
  const name = 'mark-read-' + phase
  if (state.capturedKeys.has(name)) throw new Error('duplicate action screenshot is prohibited: ' + name)
  state.capturedKeys.add(name)
  const actionState = await readActionState(state)
  const png = await captureScreenshotOnce(state.cdp)
  writeEvidenceOnce(path.join(state.layout.evidence, name + '.png'), png)
  const record = {
    schemaVersion: 1,
    runner: RUNNER_ID,
    runNonce: state.owner.runNonce,
    capturedAt: new Date().toISOString(),
    pageRootVerified: state.pageVerified,
    phase,
    state: actionState,
    screenshot: name + '.png',
    screenshotSha256: crypto.createHash('sha256').update(png).digest('hex').toUpperCase(),
  }
  writeEvidenceOnce(path.join(state.layout.evidence, name + '.json'), JSON.stringify(record, null, 2) + '\n')
  state.evidenceFiles.push(name + '.json')
}



async function clickMarkReadOnce(state, fixture) {
  if (state.actionLedger.some((item) => item.action === 'mark-read')) throw new Error('mark-read action has already been attempted')
  const expression = markReadTargetExpression(fixture)
  const target = await state.cdp.evaluate(expression)
  state.markReadTargetDiagnostic = target || { fixtureId: fixture.id, targetReturned: false }
  if (!target || !target.rowVisible || !target.buttonVisible || !target.buttonRect ||
      target.buttonRect.width < ACTION_BUTTON_MIN_WIDTH_PX || target.buttonRect.height < ACTION_BUTTON_MIN_HEIGHT_PX ||
      target.stable !== true || target.sufficientVisibleArea !== true || target.targetHit !== true ||
      !Number.isFinite(target.x) || !Number.isFinite(target.y)) {
    const error = new Error('mark-read target is not physically clickable: missing, clipped, unstable or not hit-testable')
    error.markReadTargetDiagnostic = state.markReadTargetDiagnostic
    throw error
  }
  state.actionLedger.push({ action: 'mark-read', id: fixture.id })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y, button: 'none' })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: target.x, y: target.y, button: 'left', clickCount: 1 })
  await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y, button: 'left', clickCount: 1 })
  await waitFor(async () => {
    const result = await readActionState(state)
    return result.summaryCount === FIXTURES.length - 1 && result.uiUnreadCount === FIXTURES.length - 1 ? result : false
  }, { timeoutMs: 8000, intervalMs: 200, message: 'single mark-read action did not update the unread count' })
}

function makeRuntimeState(invocation) {
  return {
    invocation, layout: null, owner: null, launcher: null, launcherCommand: [],
    launcherExit: null, launcherError: null, launchLogPath: null, launchLogParts: [],
    launchLogWriteFailed: false, cdp: null, pageVerified: false, fixtureInjected: false,
    capturedKeys: new Set(), successScreenshots: [], evidenceFiles: [], actionLedger: [], markReadTargetDiagnostic: null,
    themeSelectionDiagnostic: null,
    lastProcessSnapshot: [], lastProcessProof: null, failureScreenshotAttempted: false, failureJsonAttempted: false,
  }
}

function initializeSession(state) {
  const sessionRoot = assertFreshSessionLocation(state.invocation.sessionRoot).sessionRoot
  const source = verifyOwnedSourceRoot()
  state.layout = createSessionLayout(sessionRoot)
  state.launchLogPath = path.join(state.layout.evidence, 'launcher.log')
  writeEvidenceOnce(state.launchLogPath, '')
  state.owner = {
    runner: RUNNER_ID,
    runNonce: makeRunNonce(),
    status: 'PREPARED',
    createdAt: new Date().toISOString(),
    appRoot: OWNED_APP_ROOT,
    sessionRoot: state.layout.root,
    tempDataRoot: state.layout.tempData,
    isolatedSaveData: state.layout.saveData,
    chromiumProfile: state.layout.chromiumProfile,
    evidenceRoot: state.layout.evidence,
    launcherPath: path.join(OWNED_APP_ROOT, 'scripts', 'electron-dev.cjs'),
    launcherPid: null,
    ownedPids: [],
    ports: TASK_PORTS,
    gpuMode: 'normal-default',
    smokeMode: false,
    sourceAnchors: source.verified,
  }
  writeNewJson(state.layout.ownership, state.owner)
  return state.layout
}

const PAGE_ROOT_READINESS_ERROR = 'owned app root URL did not become ready'

function boundedPageDiagnosticText(value, maxLength = PAGE_READINESS_DIAGNOSTIC_MAX_TEXT_LENGTH) {
  if (typeof value !== 'string') return null
  return value.replace(/[\u0000-\u001f\u007f]/gu, ' ').slice(0, maxLength)
}

function browserPageReadinessSnapshot() {
  const bootOverlay = document.querySelector('.grm-desktop-boot-overlay')
  const mainSurface = document.querySelector('.grm-desktop-frame__main-surface')
  let mainSurfaceVisible = false
  try {
    if (mainSurface && mainSurface.hidden !== true &&
        !(typeof mainSurface.hasAttribute === 'function' && mainSurface.hasAttribute('hidden')) &&
        !(typeof mainSurface.getAttribute === 'function' && mainSurface.getAttribute('aria-hidden') === 'true')) {
      const style = getComputedStyle(mainSurface)
      const rect = mainSurface.getBoundingClientRect()
      mainSurfaceVisible = Boolean(style && style.display !== 'none' && style.visibility === 'visible' &&
        Number(style.opacity) > 0 && rect && Number(rect.width) > 0 && Number(rect.height) > 0 &&
        typeof mainSurface.getClientRects === 'function' && mainSurface.getClientRects().length > 0)
    }
  } catch (_) {}
  return {
    readyState: document.readyState,
    href: location.href,
    origin: location.origin,
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
    bootOverlayPresent: Boolean(bootOverlay),
    mainSurfacePresent: Boolean(mainSurface),
    mainSurfaceVisible,
  }
}

function pageReadinessExpression() {
  return '(' + browserPageReadinessSnapshot.toString() + ')()'
}

function classifyAppReadiness(value) {
  if (!value || typeof value !== 'object') return 'unavailable'
  const classification = value.bootOverlayPresent === true
    ? 'boot_overlay_present'
    : value.mainSurfacePresent !== true
      ? 'main_surface_missing'
      : value.mainSurfaceVisible !== true
        ? 'main_surface_hidden'
        : 'ready'
  return APP_READINESS_CLASSIFICATIONS.includes(classification) ? classification : 'unavailable'
}

function createPageReadinessObservation(value, evaluationSucceeded) {
  const readReadyState = () => {
    const readyState = value && typeof value === 'object' ? value.readyState : null
    return ['loading', 'interactive', 'complete'].includes(readyState) ? readyState : 'unavailable'
  }
  const pageLocation = value && typeof value === 'object' && typeof value.href === 'string'
    ? classifyPageLocationSnapshot({
        href: value.href,
        origin: value.origin,
        pathname: value.pathname,
        search: value.search,
        hash: value.hash,
      })
    : unavailablePageLocationDiagnostic()
  return {
    readyState: readReadyState(),
    matchesExpectedRoot: pageLocation.matchesExpectedRoot,
    origin: pageLocation.origin,
    pathname: pageLocation.pathname,
    hash: pageLocation.hash,
    query: pageLocation.query,
    credentials: pageLocation.credentials,
    hrefLength: pageLocation.hrefLength,
    appReadiness: classifyAppReadiness(value),
    evaluationSucceeded: evaluationSucceeded === true,
  }
}

function sanitizePageTargetUrl(value) {
  if (typeof value !== 'string') return unavailablePageLocationDiagnostic()
  try {
    const parsed = new URL(value)
    return classifyPageLocationSnapshot({
      href: value,
      origin: parsed.origin,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
    })
  } catch (_) {
    return Object.freeze({
      matchesExpectedRoot: false,
      origin: 'invalid',
      pathname: 'invalid',
      hash: 'invalid',
      query: 'invalid',
      credentials: 'unknown',
      hrefLength: 0,
    })
  }
}

function snapshotPageReadinessTargets(targets) {
  if (!Array.isArray(targets)) throw new TypeError('CDP page target response was not an array')
  const pageTargets = targets.filter((target) => target && target.type === 'page')
  return {
    pageTargets: pageTargets.slice(0, PAGE_READINESS_DIAGNOSTIC_MAX_TARGETS).map((target) => ({
      type: boundedPageDiagnosticText(target.type, 32),
      location: sanitizePageTargetUrl(target.url),
    })),
    pageTargetsTruncated: pageTargets.length > PAGE_READINESS_DIAGNOSTIC_MAX_TARGETS,
  }
}

function pageReadinessDiagnosticCaptureError(error) {
  void error
  return 'CDP page target capture failed'
}

async function capturePageReadinessDiagnostic(observation, readTargets) {
  const diagnostic = {
    observation,
    pageTargets: [],
    pageTargetsTruncated: false,
  }
  try {
    Object.assign(diagnostic, snapshotPageReadinessTargets(await readTargets()))
  } catch (error) {
    diagnostic.diagnosticError = pageReadinessDiagnosticCaptureError(error)
  }
  return diagnostic
}

function isApprovedPreProofPageObservation(observation) {
  if (!observation || observation.readyState !== 'complete' ||
      observation.origin !== EXPECTED_ORIGIN || observation.pathname !== '/') return false
  try {
    const url = new URL(observation.href)
    return url.origin === EXPECTED_ORIGIN && url.pathname === '/' && url.search === '' &&
      !url.username && !url.password && url.hash === observation.hash &&
      PRE_PROOF_ALLOWED_APP_HASHES.includes(url.hash) &&
      url.href === EXPECTED_DOCUMENT_ROOT_URL + url.hash
  } catch (_) {
    return false
  }
}

function isCanonicalAppRootObservation(observation) {
  return Boolean(observation && observation.readyState === 'complete' &&
    classifyPageLocationSnapshot({
      href: observation.href,
      origin: observation.origin,
      pathname: observation.pathname,
      search: observation.search,
      hash: observation.hash,
    }).matchesExpectedRoot)
}

async function waitForOwnedPageReadiness(options = {}) {
  const evaluate = options.evaluate
  const wait = options.wait || waitFor
  const readTargets = options.readTargets || (() => getJsonTargets(CDP_PORT))
  const normalizeToRoot = options.normalizeToRoot
  if (typeof evaluate !== 'function') throw new TypeError('page readiness evaluator is required')
  let latestObservation = createPageReadinessObservation(null, false)
  let normalizationAttempted = false
  let normalizationFailed = false
  let stableReadinessSamples = 0
  let lastCanonicalHref = ''
  const readinessDeadline = Date.now() + 15000
  try {
    return await wait(async () => {
      let result
      try {
        result = await evaluate(pageReadinessExpression())
      } catch (error) {
        latestObservation = createPageReadinessObservation(null, false)
        throw error
      }
      latestObservation = createPageReadinessObservation(result, true)
      if (normalizationFailed) return false
      if (isCanonicalAppRootObservation(result) && classifyAppReadiness(result) === 'ready') {
        stableReadinessSamples = result.href === lastCanonicalHref ? stableReadinessSamples + 1 : 1
        lastCanonicalHref = result.href
        if (stableReadinessSamples >= APP_READINESS_STABLE_SAMPLES) return result
        return false
      }
      stableReadinessSamples = 0
      lastCanonicalHref = ''
      if (isCanonicalAppRootObservation(result)) return false
      if (typeof normalizeToRoot !== 'function' || normalizationAttempted || !isApprovedPreProofPageObservation(result)) return false

      normalizationAttempted = true
      try {
        const normalized = await normalizeToRoot({
          observation: result,
          timeoutMs: Math.max(1, readinessDeadline - Date.now()),
        })
        if (!normalized || normalized.normalized !== true || normalized.href !== EXPECTED_APP_ROOT_URL) {
          throw new Error('pre-proof route normalization did not reach the exact application root')
        }
      } catch (error) {
        normalizationFailed = true
        throw error
      }
      return false
    }, { timeoutMs: 15000, intervalMs: 250, message: PAGE_ROOT_READINESS_ERROR })
  } catch (error) {
    if (!error || error.message !== PAGE_ROOT_READINESS_ERROR) throw error
    let diagnostic
    try {
      diagnostic = await capturePageReadinessDiagnostic(latestObservation, readTargets)
    } catch (captureError) {
      diagnostic = {
        observation: latestObservation,
        pageTargets: [],
        pageTargetsTruncated: false,
        diagnosticError: pageReadinessDiagnosticCaptureError(captureError),
      }
    }
    error.pageReadinessDiagnostic = diagnostic
    throw error
  }
}

async function connectToOwnedPage(state) {
  await waitForPageTarget()
  const target = selectUniquePageTarget(await getJsonTargets(CDP_PORT))
  state.cdp = await CdpClient.connect(target.loopbackWebSocketUrl)
  await state.cdp.send('Runtime.enable')
  await state.cdp.send('Page.enable')
  const routeNormalization = {
    status: 'not-attempted',
    attempts: 0,
    expectedHref: EXPECTED_APP_ROOT_URL,
  }
  state.owner.preProofRouteNormalization = routeNormalization
  updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
  try {
    const observation = await waitForOwnedPageReadiness({
      evaluate: (expression) => state.cdp.evaluate(expression),
      normalizeToRoot: async ({ observation: before, timeoutMs }) => {
        routeNormalization.status = 'attempted'
        routeNormalization.attempts += 1
        routeNormalization.fromHashClass = classifyPageLocationSnapshot({
          href: before.href,
          origin: before.origin,
          pathname: before.pathname,
          search: before.search,
          hash: before.hash,
        }).hash
        updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
        const result = await state.cdp.evaluate(preProofRootNormalizationExpression(), timeoutMs)
        routeNormalization.normalized = Boolean(result && result.normalized === true)
        routeNormalization.normalizedHrefMatches = Boolean(result && result.href === EXPECTED_APP_ROOT_URL)
        updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
        if (!routeNormalization.normalized || !routeNormalization.normalizedHrefMatches) {
          throw new Error('CDP pre-proof route normalization did not reach the exact application root')
        }
        return result
      },
    })
    routeNormalization.status = routeNormalization.attempts ? 'verified' : 'not-needed'
    routeNormalization.finalHashClass = classifyPageLocationSnapshot({
      href: observation.href, origin: observation.origin, pathname: observation.pathname,
      search: observation.search, hash: observation.hash,
    }).hash
    routeNormalization.finalHrefMatches = isCanonicalAppRootObservation(observation)
    routeNormalization.finalAppReadiness = classifyAppReadiness(observation)
    updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
  } catch (error) {
    routeNormalization.status = routeNormalization.attempts ? 'failed' : 'not-attempted'
    const diagnostic = error && error.pageReadinessDiagnostic
    if (diagnostic && diagnostic.observation) {
      routeNormalization.finalHashClass = diagnostic.observation.hash
      routeNormalization.finalHrefMatches = diagnostic.observation.matchesExpectedRoot
      routeNormalization.finalReadyState = diagnostic.observation.readyState
      routeNormalization.finalAppReadiness = diagnostic.observation.appReadiness
    }
    try {
      updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
    } catch (persistError) {
      error.routeNormalizationPersistenceError = persistError && persistError.message ? persistError.message : String(persistError)
    }
    throw error
  }
  return target
}

async function writeRunSummary(state, result) {
  const summary = {
    schemaVersion: 1, runner: RUNNER_ID, runNonce: state.owner.runNonce,
    status: 'evidence-complete-cleanup-pending', createdAt: new Date().toISOString(),
    appRoot: OWNED_APP_ROOT, sessionRoot: state.layout.root, sourceAnchors: state.owner.sourceAnchors,
    pageProof: state.owner.pageProof, result, actionLedger: state.actionLedger,
    markReadTargetDiagnostic: state.markReadTargetDiagnostic || null,
    forbiddenActions: FORBIDDEN_ACTIONS.map((action) => ({ action, count: 0 })),
    screenshots: state.successScreenshots.slice(), evidence: state.evidenceFiles.slice(),
  }
  writeEvidenceOnce(path.join(state.layout.evidence, 'run-summary.json'), JSON.stringify(summary, null, 2) + '\n')
  state.evidenceFiles.push('run-summary.json')
}

async function preserveFailure(state, error, persistenceErrors = []) {
  if (!state.layout || !fs.existsSync(state.layout.evidence)) return
  if (state.cdp && state.pageVerified && !state.failureScreenshotAttempted && !(error && error.noScreenshotRetry)) {
    state.failureScreenshotAttempted = true
    try {
      const png = await captureScreenshotOnce(state.cdp)
      writeEvidenceOnce(path.join(state.layout.evidence, 'failure.png'), png)
      state.evidenceFiles.push('failure.png')
    } catch (captureError) { persistenceErrors.push('failure screenshot: ' + captureError.message) }
  }
  if (!state.failureJsonAttempted) {
    state.failureJsonAttempted = true
    const record = createFailureRecord(state, error, persistenceErrors)
    try {
      writeEvidenceOnce(path.join(state.layout.evidence, 'failure.json'), JSON.stringify(record, null, 2) + '\n')
      state.evidenceFiles.push('failure.json')
    } catch (writeError) { persistenceErrors.push('failure JSON: ' + writeError.message) }
  }
}

function createFailureRecord(state, error, persistenceErrors = []) {
  const record = {
    schemaVersion: 1, runner: RUNNER_ID, runNonce: state.owner ? state.owner.runNonce : null,
    status: 'failed', failedAt: new Date().toISOString(),
    stage: error && error.stage ? error.stage : 'critical-action',
    error: error && error.message ? error.message : String(error),
    pageRootVerified: state.pageVerified, fixtureInjected: state.fixtureInjected,
    stopLaterTargetActions: true,
    failureScreenshot: state.failureScreenshotAttempted ? 'failure.png' : null,
    successScreenshots: state.successScreenshots.slice(), actions: state.actionLedger.slice(),
    forbiddenActions: FORBIDDEN_ACTIONS.map((action) => ({ action, count: 0 })),
    persistenceErrors: persistenceErrors.slice(),
  }
  if (error && error.pageReadinessDiagnostic) record.pageReadinessDiagnostic = error.pageReadinessDiagnostic
  if (error && error.routeReadinessDiagnostic) {
    record.routeReadinessDiagnostic = createRouteReadinessDiagnostic(error.routeReadinessDiagnostic, undefined, undefined, error.routeReadinessDiagnostic.routeDispatch)
  }
  if (error && error.pageProofDiagnostic) record.pageProofDiagnostic = createPageProofModuleDiagnostic(error.pageProofDiagnostic)
  if (error && error.pageUrlDiagnostic) record.pageUrlDiagnostic = createPageUrlDiagnostic({ pageUrlDiagnostic: error.pageUrlDiagnostic })
  if (error && error.sourceProofDiagnostic) Object.assign(record, createPageProofSourceDiagnostic(error.sourceProofDiagnostic))
  if (error && error.themeSelectionDiagnostic) record.themeSelectionDiagnostic = normalizeThemeSelectionDiagnostic(error.themeSelectionDiagnostic)
  if (error && error.viewportReadbackDiagnostic) record.viewportReadbackDiagnostic = normalizeViewportReadbackDiagnostic(error.viewportReadbackDiagnostic)
  const markReadTargetDiagnostic = state.markReadTargetDiagnostic || (error && error.markReadTargetDiagnostic)
  if (markReadTargetDiagnostic) record.markReadTargetDiagnostic = markReadTargetDiagnostic
  return record
}

async function executeRuntimeActions(state) {
  guardRuntimeFlags(state.invocation.argv || [RUN_FLAG, SESSION_ROOT_FLAG, state.invocation.sessionRoot])
  assertValidFixtures(FIXTURES)
  assertFreshSessionLocation(state.invocation.sessionRoot)
  const source = verifyOwnedSourceRoot()
  await assertPortsAvailable(TASK_PORTS, checkPortAvailable)
  initializeSession(state)
  state.owner.sourceAnchors = source.verified
  const environment = buildLauncherEnvironment(process.env, state.layout.tempData)
  startLauncher(state, environment)
  await waitForOwnedProcessTree(state)
  const target = await connectToOwnedPage(state)
  state.owner.pageTarget = { type: target.type, url: target.url, webSocketDebuggerUrl: target.loopbackWebSocketUrl }
  updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
  const result = await runVisualSequence({
    verifyOwnedPage: () => verifyLiveOwnedPage(state),
    injectFixtures: (proof) => injectLiveFixtures(state, proof),
    reloadPage: async () => {
      await state.cdp.send('Page.reload', { ignoreCache: false })
      await waitFor(async () => {
        const page = await state.cdp.evaluate('({ok:document.readyState==="complete"})')
        return page && page.ok ? page : false
      }, { timeoutMs: 15000, intervalMs: 250, message: 'page reload did not complete' })
    },
    waitForReloadedReadiness: () => waitForOwnedPageReadiness({
      evaluate: (expression) => state.cdp.evaluate(expression),
    }),
    routeToMessages: () => navigateToHash(state, '#/messages'),
    readFixtureState: () => readFixtureState(state),
    readActionState: () => readActionState(state),
    openSettings: () => openSettings(state),
    selectThemeThroughSettings: (theme) => selectThemeThroughSettings(state, theme),
    verifyTheme: (theme) => verifyTheme(state, theme),
    setViewport: (viewport) => setViewport(state, viewport),
    positionList: (point) => positionList(state, point),
    captureFocusForFirstCell: (cell) => captureFocusForFirstCell(state, cell),
    captureCell: (cell, focusTrace) => captureCell(state, cell, focusTrace),
    captureActionState: (phase) => captureActionState(state, phase),
    markReadOnce: (fixture) => clickMarkReadOnce(state, fixture),
    verifyActionLedger: async () => {
      const count = state.actionLedger.filter((item) => item.action === 'mark-read').length
      const unexpected = state.actionLedger.filter((item) => !ALLOWED_ACTIONS.includes(item.action))
      if (count !== 1 || unexpected.length) throw new Error('action ledger violates the one-mark-read contract')
    },
  })
  await writeRunSummary(state, result)
  state.owner.status = 'EVIDENCE_COMPLETE_CLEANUP_PENDING'
  state.owner.evidenceFiles = state.evidenceFiles.slice()
  updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
  return result
}

async function runHarness(invocation) {
  const state = makeRuntimeState(invocation)
  const controlled = await runWithFailureBoundary({
    runActions: async () => {
      try { return await executeRuntimeActions(state) } catch (error) { state.firstFailure = error; throw error }
    },
    canCaptureFailureScreenshot: (error) => Boolean(state.cdp && state.pageVerified && !(error && error.noScreenshotRetry)),
    captureFailureScreenshot: async (error) => {
      const persistence = []
      await preserveFailure(state, error, persistence)
      if (persistence.length) throw new Error(persistence.join('; '))
    },
    writeFailureJson: async (error, persistenceErrors) => preserveFailure(state, error, persistenceErrors),
    cleanup: async () => {
      if (state.cdp) { state.cdp.close(); state.cdp = null }
      const cleanup = await cleanupOwnedProcesses(state)
      if (state.layout && state.owner) {
        state.owner.status = cleanup.status === 'cleaned' ? 'CLEANED' : 'NOT_STARTED'
        state.owner.cleanup = cleanup
        updateOwnedJson(state.layout.ownership, state.owner.runNonce, state.owner)
      }
      return cleanup
    },
  })
  return { status: 'complete', result: controlled.value, cleanup: controlled.cleanupResult, sessionRoot: invocation.sessionRoot }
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
  parsed.argv = argv
  try {
    const result = await dispatchInvocation(argv, { run: () => runHarness(parsed) })
    process.stdout.write(JSON.stringify(result) + '\n')
    return 0
  } catch (error) {
    process.stderr.write(JSON.stringify(createFailureOutput(error)) + '\n')
    return 1
  }
}

function createFailureOutput(error) {
  const output = {
    status: 'failed', runner: RUNNER_ID,
    error: error && error.message ? error.message : String(error),
    stage: error && error.stage ? error.stage : 'runtime',
    cleanupError: error && error.cleanupError ? error.cleanupError.message : null,
    persistenceErrors: error && error.persistenceErrors ? error.persistenceErrors : [],
  }
  if (error && error.pageReadinessDiagnostic) output.pageReadinessDiagnostic = error.pageReadinessDiagnostic
  if (error && error.routeReadinessDiagnostic) {
    output.routeReadinessDiagnostic = createRouteReadinessDiagnostic(error.routeReadinessDiagnostic, undefined, undefined, error.routeReadinessDiagnostic.routeDispatch)
  }
  if (error && error.pageProofDiagnostic) output.pageProofDiagnostic = createPageProofModuleDiagnostic(error.pageProofDiagnostic)
  if (error && error.pageUrlDiagnostic) output.pageUrlDiagnostic = createPageUrlDiagnostic({ pageUrlDiagnostic: error.pageUrlDiagnostic })
  if (error && error.sourceProofDiagnostic) Object.assign(output, createPageProofSourceDiagnostic(error.sourceProofDiagnostic))
  if (error && error.themeSelectionDiagnostic) output.themeSelectionDiagnostic = normalizeThemeSelectionDiagnostic(error.themeSelectionDiagnostic)
  if (error && error.viewportReadbackDiagnostic) output.viewportReadbackDiagnostic = normalizeViewportReadbackDiagnostic(error.viewportReadbackDiagnostic)
  if (error && error.markReadTargetDiagnostic) output.markReadTargetDiagnostic = error.markReadTargetDiagnostic
  return output
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code }).catch((error) => {
    process.stderr.write(JSON.stringify(createFailureOutput(error)) + '\n')
    process.exitCode = 1
  })
}

module.exports = {
  RUNNER_ID, RUN_FLAG, SESSION_ROOT_FLAG, COMPILE_ONLY_FLAG, PROJECT_ROOT, OWNED_APP_ROOT,
  WORKSPACES_ROOT, EXAMPLE_SESSION_ROOT, EXPECTED_ORIGIN, EXPECTED_PAGE_URL,
  EXPECTED_DOCUMENT_ROOT_URL, EXPECTED_APP_ROOT_HASH, EXPECTED_APP_ROOT_URL,
  PRE_PROOF_ALLOWED_APP_HASHES, VITE_PORT, CDP_PORT, ROUTE_TO_DOM_TIMELINE_MAX_ENTRIES,
  TASK_PORTS, STORAGE_KEY, THEME_SETTING_TITLE, THEMES, VIEWPORTS, CAPTURE_POINTS, PREIMAGE_ABSENT_PATHS,
  REFRESH_INPUT_PREIMAGE, SOURCE_ANCHORS, MESSAGE_CENTER_SOURCE_CONTRACT, LIVE_INTERACTION_PLAN,
  FIXTURES, SELECTORS, REQUIRED_EVIDENCE_FIELDS, FORBIDDEN_ACTIONS, BUBBLE_MAX_WIDTH_REM,
  codePointCount, validateFixtures, assertValidFixtures, stableJson, createCompilePlan, buildVisualMatrix,
  assertMessageCenterSourceInventory, measureExpression, contrastTargetPositionExpression,
  fixtureActionsPositionExpression, restoreMessageListScrollExpression,
  isStrictDescendant, validateSessionRootRequest, isLinkOrReparsePoint, assertSafePathStat, readPathChain,
  assertFreshSessionLocation, parseInvocation, dispatchInvocation, guardRuntimeFlags, buildLauncherEnvironment,
  parseCssRgb, relativeLuminance, contrastRatio, decodePngRgba, samplePngPixel, sampleContrastEvidence,
  assertImportedFixtureState, assertMarkReadOutcome, selectUniquePageTarget, assertOwnedPageProof,
  createCurrentMessageSourceProof, currentPageProofExpression, assertCurrentOwnedPageProof,
  pageProofExpression, createPageProofModuleDiagnostic, createPageUrlDiagnostic, createPageProofSourceDiagnostic,
  fixtureInjectionExpression, currentFixtureInjectionExpression,
  buildMatrixEvidenceKey, assertVisualEvidence, runVisualSequence,
  setViewport,
  browserNormalizePreProofPageRoot, preProofRootNormalizationExpression,
  isApprovedPreProofPageObservation, waitForOwnedPageReadiness, createFailureRecord, createFailureOutput,
  createRouteReadinessDiagnostic, normalizeRouteToDomTimeline, createRouteRuntimeErrorCollector,
  navigateToHash, runWithFailureBoundary, assertPortsAvailable, verifyOwnedSourceRoot, createSessionLayout,
  launcherArguments, proveOwnedProcessTree, selectThemeThroughSettings, captureThemeSelectionFocusControl, main,
  captureContrastEvidenceForCell, captureTallFixtureActionsEvidence, focusSnapshotExpression,
  clickMarkReadOnce,
}
