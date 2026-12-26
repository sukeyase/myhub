const electron = require('electron')
const { app, BrowserWindow, dialog, ipcMain, shell, protocol, nativeImage, session } = electron
const { autoUpdater } = require('electron-updater')
const path = require('path')
const { fileURLToPath } = require('node:url')

// 引入系统托盘模块
const systemTray = require('./tray/system-tray')
// 引入窗口模块
const mainWindowModule = require('./window/main-window')
const videoWindowModule = require('./window/video-window')
const { createVideoEpisodeScopeReader } = require('./window/video-episode-scope')
const petWindowModule = require('./window/pet-window')
const folderWindowModule = require('./window/folder-window')
// 引入菜单模块
const appMenu = require('./menu/app-menu')
// 引入服务模块
const gameProcess = require('./services/game-process')
const screenshot = require('./services/screenshot')
const shortcuts = require('./services/shortcuts')
const autoUpdaterService = require('./services/auto-updater')
// 引入 IPC 处理器模块
const dialogHandlers = require('./ipc/dialog-handlers')
const fileHandlers = require('./ipc/file-handlers')
const pathHandlers = require('./ipc/path-handlers')
const systemHandlers = require('./ipc/system-handlers')
const settingsHandlers = require('./ipc/settings-handlers')
const achievementStateHandlers = require('./ipc/achievement-state-handlers')
const { registerDatabaseSnapshotHandlers } = require('./ipc/database-snapshot-handlers')
const { createDatabaseSnapshotSourceFactory } = require('./services/database-snapshot-source')
const mediaHandlers = require('./ipc/media-handlers')
const resourcePreviewHandlers = require('./ipc/resource-preview-handlers')
const resourceTrashHandlers = require('./ipc/resource-trash-handlers')
const tabHandlers = require('./ipc/tab-handlers')
const round23NativeWindowWitnessHandlers = require('./ipc/round23-native-window-witness')
const storageHandlers = require('./ipc/storage-handlers')
const storageBindingHandlers = require('./ipc/storage-binding-handlers')
const importScannerHandlers = require('./ipc/import-scanner-handlers')
const { createLibraryReview, registerLibraryReviewHandlers } = require('./ipc/library-review-handlers')
const libraryPolicy = require('./database/library-policy-repository')
const { loadSourceRules, createSourcePathEvaluator, evaluateSourcePath } = require('./services/library-source-policy')
const { canonicalResourceIdentity } = require('./database/resource-identity')
const { getTrustedRole } = require('./utils/trusted-webcontents')
const resourceFolderHandlers = require('./ipc/resource-folder-handlers')
const favoritesHandlers = require('./ipc/favorites-handlers')
const { publishResourceNameChanged } = require('./ipc/resource-name-commit-events')
const categoryHandlers = require('./ipc/category-handlers')
const mediaGroupHandlers = require('./ipc/media-group-handlers')
const searchHandlers = require('./ipc/search-handlers')
const recommendationHandlers = require('./ipc/recommendation-handlers')
const { registerFacetIpcHandlers } = require('./ipc/facet-handlers')
const { registerDossierIpcHandlers } = require('./ipc/dossier-handlers')
const categoryLegacyImport = require('./database/category-legacy-import')
const { configureSenderValidation } = require('./utils/validate-sender-frame')
const { secureHandle, setLibraryReviewGate } = require('./utils/ipc-gate')
const { registerCatalogHandlers } = require('./ipc/catalog-handlers')
const { createCatalogSessionController, createCatalogDialogs } = require('./services/catalog-session')
const { createCatalogQueryConnection } = require('./services/catalog-query-connection')
const { safePath: safeCatalogPath } = require('./services/catalog-health')
const { assertOrdinaryTransferClear } = require('./private/library-transfer')
const { createPrivateHost } = require('./private/private-host')
const { hasPrivateBoundary } = require('./private/ordinary-boundary')
const { installOrdinaryProtocolGuard } = require('./private/ordinary-protocol')
const { getTempDataRoot } = require('./utils/data-root')
const { createCategoriesChangedBroadcaster } = require('./ipc/category-change-events')
const { createAppearanceSettingsCommitHandler, createAppearanceSettingsPatchCommitHandler } = require('./ipc/appearance-commit-events')
const themePackageHandlers = require('./ipc/theme-package-handlers')
const backgroundProviderHandlers = require('./ipc/background-provider-handlers')
const { createLanMobileHost } = require('./lan/lan-server')
const { createLanLibraryReader, createLanCatalogItemReader } = require('./lan/lan-library')
const { createLanCollectionsReader } = require('./lan/lan-collections')
const { createLanCoverReader } = require('./lan/lan-cover')
const { createLanResourceReader } = require('./lan/lan-catalog')
const { createLanFavorites } = require('./lan/lan-favorites')
const { createLanMedia } = require('./lan/lan-media')
const { createLanReader, createLanReadingKey } = require('./lan/lan-reader')
const { createLanSimilarReader } = require('./lan/lan-similar')
const { createLanDiscoveryReader } = require('./lan/lan-discovery')
const { registerLanMobileIpcHandlers } = require('./lan/lan-ipc')
const { createMediaPlaybackService } = require('./database/media-playback')
const { registerMediaPlaybackIpcHandlers } = require('./ipc/media-playback-handlers')
const { registerMediaBookmarkHandlers } = require('./ipc/media-bookmark-handlers')
const { createMediaBookmarks } = require('./database/media-bookmarks')
const { createMediaPathResolver } = require('./lan/lan-media')
const { createResourcePreviewService } = require('./services/resource-preview-service')
const { createResourceGifAuthorizer } = require('./services/resource-gif-authorizer')
const { createDevelopmentPreviewProtocol } = require('./utils/development-preview-protocol')
// 引入工具模块
const fileUtils = require('./utils/file-utils')
const pathUtils = require('./utils/path-utils')
const windowsUtils = require('./utils/windows-utils')
const sqlite = require('./database/sqlite')
const broadcastCategoriesChanged = createCategoriesChangedBroadcaster()
function notifyResourceTagsCommitted() {
  try { broadcastCategoriesChanged('tags') } catch (_) { /* keep committed writes successful */ }
}
const resourceActivity = require('./database/resource-activity')
const scraperDb = require('./database/scraper-db')
// Round 21A：Electron smoke test 钩子（仅 GRM_SMOKE_TEST=1 时输出结构化标记）
const smokeHooks = require('./smoke/smoke-hooks')
smokeHooks.installUncaughtHandler()

// 判断是否为开发环境
// Round 21A：GRM_FORCE_PRODUCTION=1 允许在未打包源码上强制生产模式（加载 dist 构建产物），
// 供一键启动器 --prod 与 Electron smoke test 使用；默认行为不变。
const isDev = process.env.GRM_FORCE_PRODUCTION === '1'
  ? false
  : (process.env.NODE_ENV === 'development' || !app.isPackaged)

const developmentPreviewProtocol = createDevelopmentPreviewProtocol({ enabled: isDev })
let developmentPreviewProtocolRegistered = false

require('./services/electron-early-startup').configureEarlyStartup(app)

// 是否启用最小化到托盘功能
let minimizeToTrayEnabled = true

const lanCatalogStorage = {
  Database: require('better-sqlite3'),
  resolveDatabasePath: sqlite.getExistingDatabasePathForSnapshot,
}
const resourcePreviewService = createResourcePreviewService({
  app,
  nativeImage,
  getSaveDataDirectory: () => sqlite.getSaveDataDirectory(),
  authorizeAnimatedGif: createResourceGifAuthorizer(lanCatalogStorage),
  sourceAccess: previewSourceAccess,
})
const resolveDesktopMediaPath = createMediaPathResolver()
let sourcePolicyEntry
async function previewSourceAccess() {
  const snapshot = libraryReview.snapshot()
  if (!snapshot.libraryId) return null
  const key = JSON.stringify([snapshot.libraryId, snapshot.generation])
  if (sourcePolicyEntry?.key !== key) {
    sourcePolicyEntry = { key, evaluator: loadSourceRules().then(rules => ({
      evaluate: createSourcePathEvaluator(rules),
      restrictDirectoryShell: rules.some(rule => rule.mode === 'protected'),
    })) }
  }
  const entry = sourcePolicyEntry
  const evaluator = await entry.evaluator.catch(() => null)
  if (!evaluator) {
    if (sourcePolicyEntry === entry) sourcePolicyEntry = undefined
    return null
  }
  return {
    key,
    restrictDirectoryShell: evaluator.restrictDirectoryShell,
    isCurrent: () => {
      const current = libraryReview.snapshot()
      return current.libraryId === snapshot.libraryId && current.generation === snapshot.generation
    },
    allows: async source => {
      const decision = await evaluator.evaluate(source)
      return decision.traversable && decision.allowsAggregate
    },
  }
}

let folderAddAdmissions = new WeakMap()
const folderAddOwners = new WeakSet()
const fieldValueForAdmission = value => value && typeof value === 'object' ? value.value : value

function folderAddAdmissionKey(type, id, source, binding) {
  const parts = binding && typeof binding === 'object' && !Array.isArray(binding)
    ? Object.entries(binding).sort(([left], [right]) => left.localeCompare(right))
    : []
  return JSON.stringify([canonicalResourceIdentity(type), id, source?.trim() || '', parts])
}

async function authorizeNewResourceSource(input, sender) {
  const isFolder = getTrustedRole(sender) === 'folder'
  const request = {}
  if (isFolder) folderAddAdmissions.set(sender, request)
  if (!input || typeof input.resourcePath !== 'string' || input.resourcePath.length > 32768 ||
      (input.coverPath != null && (typeof input.coverPath !== 'string' || input.coverPath.length > 32768))) return false
  const access = await previewSourceAccess()
  if (!access?.isCurrent()) return false
  const source = input.resourcePath.trim()
  if (source) {
    if (/^https?:\/\//i.test(source)) {
      if (String(input.resourceType).toLowerCase() !== 'website') return false
      const parsed = new URL(source)
      if (parsed.username || parsed.password || !parsed.hostname) return false
    } else {
      const resolution = await resolveDesktopMediaPath(input.storageBinding, source)
      if (!resolution?.success || resolution.status !== 'AVAILABLE' ||
          (resolution.resolvedPath !== source && !await access.allows(source)) ||
          !await access.allows(resolution.resolvedPath)) return false
    }
  }
  const coverSource = input.coverPath?.trim()
  if (coverSource && !/^https?:\/\//i.test(coverSource)) {
    const coverPath = /^file:/i.test(coverSource) ? fileURLToPath(coverSource) : coverSource
    if (!await access.allows(coverPath)) return false
  }
  if (!access.isCurrent() || (isFolder && folderAddAdmissions.get(sender) !== request)) return false
  if (isFolder && getTrustedRole(sender) === 'folder' && typeof input.resourceId === 'string' &&
      input.resourceId.trim() && input.resourceId.length <= 255 && canonicalResourceIdentity(input.resourceType)) {
    folderAddAdmissions.set(sender, {
      key: folderAddAdmissionKey(input.resourceType, input.resourceId, source, input.storageBinding),
      isCurrent: access.isCurrent,
      expiresAt: Date.now() + 3 * 60 * 1000,
    })
    if (!folderAddOwners.has(sender)) {
      folderAddOwners.add(sender)
      sender.once('destroyed', () => folderAddAdmissions.delete(sender))
    }
  }
  return true
}

function consumeFolderAddAdmission(event, type, resource) {
  if (getTrustedRole(event.sender) !== 'folder' || !resource) return false
  const id = fieldValueForAdmission(resource.id)
  const source = fieldValueForAdmission(resource.resourcePath)
  if (typeof id !== 'string' || (source != null && typeof source !== 'string')) return false
  const key = folderAddAdmissionKey(type, id, source, resource.storageBinding)
  const entry = folderAddAdmissions.get(event.sender)
  if (entry?.key !== key) return false
  folderAddAdmissions.delete(event.sender)
  return Boolean(entry.isCurrent() && entry.expiresAt > Date.now())
}
function publishCoverOverrideChange(target, pageId) {
  const { getTrustedRole } = require('./utils/trusted-webcontents')
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || getTrustedRole(window.webContents) !== 'main') continue
    window.webContents.send('cover-override-changed', target)
  }
  if (target.targetKind === 'media_group') mediaGroupHandlers.broadcastCoverStudioGroupChange(pageId, target.targetId)
}
const customCovers = require('./services/custom-cover-service').createCustomCoverService({
  ...lanCatalogStorage,
  readDisguiseMode: require('./lan/lan-cover').readDisguiseMode,
  resolveMediaPath: resolveDesktopMediaPath,
  nativeImage,
  onChanged: publishCoverOverrideChange,
})
const mediaPlayback = createMediaPlaybackService({
  Database: lanCatalogStorage.Database,
  resolveDatabasePath: lanCatalogStorage.resolveDatabasePath,
  resolveMediaPath: resolveDesktopMediaPath,
})
const lanCollections = createLanCollectionsReader(lanCatalogStorage)
const readLanResourceCover = createLanCoverReader({ ...lanCatalogStorage, resourcePreviewService })
const lanMobile = createLanMobileHost({
  readLibrary: createLanLibraryReader({
    ...lanCatalogStorage, includeCoverReferences: true, includeResourceReferences: true,
  }),
  readCover: reference => reference?.kind === 'folder-cover'
    ? lanCollections.readFolderCover(reference)
    : readLanResourceCover(reference),
  readResource: createLanResourceReader(lanCatalogStorage),
  readPlaybackResource: createLanCatalogItemReader(lanCatalogStorage),
  readSimilar: createLanSimilarReader(lanCatalogStorage),
  readHome: createLanDiscoveryReader(lanCatalogStorage),
  readCollections: lanCollections.readCollections,
  readCollection: lanCollections.readCollection,
  tagFilterEnabled: true,
  categoryFilterEnabled: true,
  ...createLanFavorites(lanCatalogStorage),
  ...createLanMedia(lanCatalogStorage),
  ...createLanReader({
    ...lanCatalogStorage,
    getReadingKey: createLanReadingKey(path.join(app.getPath('userData'), 'lan-reading-key')),
  }),
  playbackService: mediaPlayback,
})
let lanMobileSuspended = false
function initializeLegacyCategoryRegistry() {
  // ========== 第 0.5 步：遗留分类数据幂等导入 + pending 补齐（第13阶段） ==========
  // 全部只读扫描旧来源；重启不重复导入、删除不复活、失败下次启动自动重试。
  // 日志脱敏：只输出计数与受控错误码，绝不输出路径、SQL、异常原文或用户输入。
  try {
    const importResult = categoryLegacyImport.importLegacySources()
    if (importResult.ok) {
      const r = importResult.report
      console.log(
        `[Main] 分类遗留导入: units imported=${r.units.imported} partial=${r.units.partial}` +
        ` skipped=${r.units.skipped} failed=${r.units.failed} tombstoned=${r.units.tombstoned};` +
        ` members added=${r.members.added} pending=${r.members.pending}`
      )
    } else {
      console.error('[Main] category-legacy-import failed:', importResult.code)
    }
    const reconcileResult = categoryLegacyImport.reconcilePendingMembers()
    if (reconcileResult.ok) {
      const rr = reconcileResult.report
      if (rr.completed > 0 || rr.purged > 0) {
        console.log(`[Main] 分类 pending 补齐: completed=${rr.completed} stillPending=${rr.stillPending} purged=${rr.purged}`)
      }
    }
  } catch (e) {
    // 导入属尽力而为：失败不阻断应用启动，下次启动自动重试（固定文案，不输出异常原文）
    console.error('[Main] category-legacy-import unexpected failure (will retry on next launch)')
  }
}

function isLocalCatalogPath(source) {
  return typeof source === 'string' && !/^[\\/]{2}/.test(source)
}

function createCatalogSourceAccess(rules, assertCurrent) {
  const localRules = rules.every(rule => isLocalCatalogPath(rule.path))
  const evaluate = createSourcePathEvaluator(rules)
  const general = source => localRules && isLocalCatalogPath(source) && safeCatalogPath(source, 'public') &&
    evaluateSourcePath(source, rules).disposition === 'general'

  async function allows(source, { purpose }) {
    if (!general(source)) return false
    assertCurrent()
    const decision = await evaluate(source)
    assertCurrent()
    if (decision.disposition === 'general') return purpose === 'monitor' || decision.allowsAggregate
    // For a missing item, verify the nearest ancestor before reporting unavailable storage.
    // Existing paths with an unverified identity must still be denied.
    const fs = require('node:fs/promises')
    let candidate = source
    while (true) {
      try {
        await fs.lstat(candidate)
        assertCurrent()
        if (candidate === source) return false
        const parent = await evaluate(candidate)
        assertCurrent()
        return parent.disposition === 'general' && (purpose === 'monitor' || parent.allowsAggregate)
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) return false
        const parent = path.dirname(candidate)
        if (parent === candidate) return false
        candidate = parent
      }
    }
  }
  return { general, allows }
}

let catalogSettingsTransitions = 0
let catalogExitPending = false
const publicCatalog = createCatalogSessionController({
  resolve(frame) {
    const window = mainWindowModule.getMainWindow()
    const { libraryId, generation } = libraryReview.snapshot()
    const databasePath = lanCatalogStorage.resolveDatabasePath()
    function assertWindowCurrent() {
      const current = libraryReview.snapshot()
      if (!window || window !== mainWindowModule.getMainWindow() || window.isDestroyed() ||
          window.webContents.isDestroyed() || window.webContents.mainFrame !== frame ||
          getTrustedRole(window.webContents) !== 'main' || mainWindowModule.getRendererRecovery?.(window)?.isUnavailable() ||
          catalogSettingsTransitions || catalogExitPending || applicationExit.isQuitting() || libraryReview.locked() ||
          !libraryId || libraryId !== current.libraryId || generation !== current.generation) throw new Error('CATALOG_UNAVAILABLE')
    }
    function assertPathCurrent() {
      if (!databasePath || databasePath !== lanCatalogStorage.resolveDatabasePath()) throw new Error('CATALOG_UNAVAILABLE')
    }
    function validateDatabase(db) {
      assertOrdinaryTransferClear(db)
      const policy = libraryPolicy.getLibraryPolicy(db)
      const settings = db.prepare('SELECT jsonData FROM settings WHERE id = ?').get('main')
      const parsed = settings ? JSON.parse(settings.jsonData) : {}
      if (policy.libraryId !== libraryId || !['completed', 'skipped'].includes(policy.reviewState) ||
          !parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
          (parsed.disguiseMode !== undefined && parsed.disguiseMode !== false)) throw new Error('CATALOG_UNAVAILABLE')
    }
    assertWindowCurrent()
    const { assertQueryDatabaseCurrent, withQueryDatabase, disposeQueryDatabase } =
      createCatalogQueryConnection({
        Database: lanCatalogStorage.Database,
        databasePath,
        assertCurrent: assertWindowCurrent,
        assertPathCurrent,
        validateDatabase,
      })
    function assertCurrent() {
      assertWindowCurrent()
      assertPathCurrent()
      assertQueryDatabaseCurrent()
    }

    function withDatabase(readOrWrite) {
      assertCurrent()
      const db = new lanCatalogStorage.Database(databasePath, { fileMustExist: true, timeout: 200 })
      try {
        assertCurrent()
        validateDatabase(db)
        return readOrWrite(db)
      } finally {
        db.close()
      }
    }
    const sourceAccess = createCatalogSourceAccess(withDatabase(libraryPolicy.listSourceRules), assertCurrent)
    return {
      scope: 'public', libraryId, assertCurrent, withDatabase, withQueryDatabase, disposeQueryDatabase,
      assertQueryCurrent: assertWindowCurrent,
      monitor: {
        ...createCatalogDialogs(dialog, window),
        evaluateSource: sourceAccess.allows,
        async resolveBoundSource({ source, binding }) {
          if (!binding?.stableId || binding.version !== 1 || !sourceAccess.general(source)) return null
          assertCurrent()
          const result = await resolveDesktopMediaPath(binding, source)
          assertCurrent()
          if (!result?.success) return null
          if (result.status === 'DRIVE_NOT_CONNECTED') return { status: 'offline' }
          if (result.status === 'AVAILABLE' && isLocalCatalogPath(result.resolvedPath)) {
            return { status: 'available', path: result.resolvedPath }
          }
          return null
        },
      },
    }
  },
  onTagsCommitted: notifyResourceTagsCommitted,
})

const privateHost = createPrivateHost({
  electron,
  getOrdinaryDataRoot: getTempDataRoot,
  readOrdinaryState(databasePath) {
    const main = mainWindowModule.getMainWindow()
    if (!main || main.isDestroyed() || main.webContents.isDestroyed() || main.webContents.isCrashed() ||
        mainWindowModule.getRendererRecovery?.(main)?.isUnavailable() || applicationExit.isQuitting() ||
        catalogSettingsTransitions || catalogExitPending || libraryReview.locked() || path.relative(databasePath, lanCatalogStorage.resolveDatabasePath())) return null
    const { libraryId, generation } = libraryReview.snapshot()
    if (!libraryId) return null
    const db = new lanCatalogStorage.Database(databasePath, { readonly: true, fileMustExist: true })
    try {
      const current = libraryPolicy.getLibraryPolicy(db)
      if (current.libraryId !== libraryId || !['completed', 'skipped'].includes(current.reviewState)) return null
      const row = db.prepare('SELECT jsonData FROM settings WHERE id = ?').get('main')
      const settings = row ? JSON.parse(row.jsonData) : {}
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null
      return {
        library: JSON.stringify([libraryId, generation]),
        disguise: settings.disguiseMode === undefined ? false : settings.disguiseMode,
        theme: settings.appearance?.themeId,
      }
    } finally {
      db.close()
    }
  },
})

function revokeCatalogAndPrivate(reason) {
  publicCatalog.dispose()
  privateHost.lock(reason)
}

function guardCatalogSettings(handler) {
  return async (...args) => {
    let changed = false
    try {
      const guarded = handler(sqlite, () => BrowserWindow.getAllWindows(), reason => {
        if (!changed) catalogSettingsTransitions++
        changed = true
        revokeCatalogAndPrivate(reason)
      })
      return await guarded(...args)
    } finally {
      if (changed) catalogSettingsTransitions--
    }
  }
}

const libraryReview = createLibraryReview({
  openDatabase: () => new lanCatalogStorage.Database(lanCatalogStorage.resolveDatabasePath(), { fileMustExist: true }),
  stopOrdinary: () => {
    revokeCatalogAndPrivate('review')
    return lanMobile.stop()
  },
  onChanged: () => {
    revokeCatalogAndPrivate('library-changed')
    setLibraryReviewGate(libraryReview.locked)
    if (!libraryReview.locked()) initializeLegacyCategoryRegistry()
  },
  onRulesChanged: () => {
    revokeCatalogAndPrivate('library-changed')
    folderAddAdmissions = new WeakMap()
    setLibraryReviewGate(libraryReview.locked)
    const { libraryId, generation } = libraryReview.snapshot()
    if (!libraryId) return
    const { getTrustedRole } = require('./utils/trusted-webcontents')
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && ['main', 'folder'].includes(getTrustedRole(window.webContents))) {
        window.webContents.send('library-session-changed', { libraryId, generation })
      }
    }
  },
  pickDirectory: owner => dialog.showOpenDialog(owner, { properties: ['openDirectory'] }),
  windowForSender: sender => {
    const window = mainWindowModule.getMainWindow()
    return window && !window.isDestroyed() && window.webContents === sender ? window : null
  },
  policy: libraryPolicy,
})

let databaseSnapshotControl = null
const { createApplicationExitCoordinator } = require('./services/application-exit')
const applicationExit = createApplicationExitCoordinator({
  getWindow: () => mainWindowModule.getMainWindow(),
  isRendererUnavailable: window => mainWindowModule.getRendererRecovery?.(window)?.isUnavailable(),
  promptUnavailable: (window, kind) => {
    catalogExitPending = false
    return mainWindowModule.getRendererRecovery?.(window)?.ask(kind)
  },
  stopServices: async (attemptContext) => {
    if (!attemptContext || typeof attemptContext.attemptId !== 'string' ||
        !['quit', 'restore'].includes(attemptContext.kind)) return { ok: false }
    catalogExitPending = true
    revokeCatalogAndPrivate(attemptContext.kind)
    const gate = await gameProcess.beginApplicationExit(attemptContext.attemptId, attemptContext.kind)
    if (!gate || gate.ok !== true) {
      return attemptContext.kind === 'restore' && gate?.code === 'EXIT_GAME_SESSION_BUSY'
        ? { ok: false, code: 'EXIT_GAME_SESSION_BUSY' }
        : { ok: false }
    }
    if (!gameProcess.isApplicationExitCurrent(attemptContext.attemptId, attemptContext.kind)) return { ok: false }
    lanMobileSuspended = true
    const results = await Promise.allSettled([
      lanMobile.stop(),
      databaseSnapshotControl
        ? Promise.resolve().then(() => databaseSnapshotControl.stopAndWait())
        : Promise.resolve({ ok: true }),
      Promise.resolve().then(() => systemHandlers.stopArchiveOperationsAndWait()),
    ])
    if (!results.every(result => result.status === 'fulfilled' && result.value?.ok === true) ||
        !gameProcess.isApplicationExitCurrent(attemptContext.attemptId, attemptContext.kind)) return { ok: false }
    if (attemptContext.kind === 'quit') {
      const checkpoint = await gameProcess.checkpointApplicationQuit(attemptContext.attemptId)
      if (!checkpoint || checkpoint.ok !== true ||
          !gameProcess.isApplicationExitCurrent(attemptContext.attemptId, attemptContext.kind)) return { ok: false }
    }
    return { ok: true }
  },
  onExitAborted: (attemptId, code) => {
    catalogExitPending = false
    lanMobileSuspended = false
    return gameProcess.abortApplicationExit(attemptId, code)
  },
  quit: () => app.quit(),
  notifyFailure: (code, { discardedRenderer = false } = {}) => {
    console.error('[Main] Application exit kept open:', code)
    const servicesMayBeStopped = ['EXIT_SERVICE_FAILED', 'EXIT_SERVICE_TIMEOUT', 'EXIT_RESUME_FAILED', 'EXIT_RESTORE_FAILED', 'EXIT_RESTORE_RECOVERY_REQUIRED'].includes(code)
    const gameSessionBusy = code === 'EXIT_GAME_SESSION_BUSY'
    const restoreNeedsRecovery = code === 'EXIT_RESTORE_RECOVERY_REQUIRED'
    const retryAvailable = servicesMayBeStopped || gameSessionBusy
    const detail = restoreNeedsRecovery
      ? '恢复或重启请求未能安全完成或撤销。后台服务可能已经停止；请保持应用打开，检查测试配置目录后再处理，避免重复安排重启。'
      : gameSessionBusy
      ? '游戏仍在运行、启动中或有统计尚未完成保存。请结束游戏或等待统计保存后重试恢复。'
      : servicesMayBeStopped
      ? '后台服务未能确认全部停止。数据库快照和归档功能可能已停止或仍在停止；保留窗口不代表这些功能已恢复。可重试退出，或暂时保持打开检查状态。'
      : '请检查保存状态后重试退出。'
    const options = {
      type: 'warning',
      title: '暂时无法退出',
      message: '退出尚未完成，应用已保持打开。',
      detail: discardedRenderer || code === 'EXIT_RENDERER_UNAVAILABLE'
        ? `${detail} 尚未确认写入的数据可能丢失。`
        : detail,
      buttons: restoreNeedsRecovery ? ['保持打开'] : retryAvailable ? ['重试退出', '保持打开'] : ['确定'],
      defaultId: retryAvailable && !restoreNeedsRecovery ? 1 : 0,
      cancelId: retryAvailable && !restoreNeedsRecovery ? 1 : 0,
    }
    const window = mainWindowModule.getMainWindow()
    const warning = window && !window.isDestroyed()
      ? dialog.showMessageBox(window, options)
      : dialog.showMessageBox(options)
    Promise.resolve(warning).then(result => {
      if (retryAvailable && !restoreNeedsRecovery && result.response === 0) applicationExit.retry()
    }).catch(() => {})
  },
})
const ownedRestoreStartup = require('./services/database-restore-startup')
const windowsRestoreEntry = process.platform === 'win32'
  ? require('./services/database-restore-windows-entry')
  : null
const { createSyntheticRestoreRequests } = require('./services/database-restore-ui-request')
function requestCatalogSafeRestore(intent) {
  revokeCatalogAndPrivate('restore')
  const result = applicationExit.requestRestore(intent)
  if (result?.ok) catalogExitPending = true
  return result
}
const syntheticRestoreRequests = windowsRestoreEntry ? null : createSyntheticRestoreRequests({
  getContext: () => ownedRestoreStartup.getOwnedStartupContext(),
  requestExit: requestCatalogSafeRestore,
  relaunch: options => app.relaunch(options),
})
const windowsPortableContext = windowsRestoreEntry
  ? require('./utils/windows-portable').resolveWindowsPortableContext({
      platform: process.platform,
      isPackaged: app.isPackaged,
      env: process.env,
    })
  : null
const windowsRestoreRequests = windowsRestoreEntry
  ? windowsRestoreEntry.createWindowsRestoreRequests({
      getMainWindow: () => mainWindowModule.getMainWindow(),
      requestExit: requestCatalogSafeRestore,
      relaunch: options => app.relaunch(windowsPortableContext
        ? { ...options, execPath: windowsPortableContext.executablePath }
        : options),
      argv: process.argv,
    })
  : null
const restoreRequests = windowsRestoreEntry ? windowsRestoreRequests : syntheticRestoreRequests
mainWindowModule.setApplicationExitCoordinator(applicationExit)
app.on('before-quit', () => {
  catalogExitPending = true
  revokeCatalogAndPrivate('quit')
})
app.on('before-quit', applicationExit.beforeQuit)
secureHandle(ipcMain, 'app-exit-ready', event => {
  const window = mainWindowModule.getMainWindow()
  if (!window || window.isDestroyed() || event.sender !== window.webContents) {
    return { ok: false, code: 'UNAUTHORIZED' }
  }
  mainWindowModule.getRendererRecovery?.(window)?.markSubscribed()
  return { ok: true }
}, { allowedRoles: ['main'] })
secureHandle(ipcMain, 'app-exit-response', (event, response) => {
  const result = applicationExit.respond(event, response)
  if (
    windowsRestoreRequests &&
    result?.ok === true &&
    response?.ok === false &&
    response?.code === 'EXIT_CANCELLED'
  ) {
    windowsRestoreRequests.cancelPending(event.sender)
  }
  return result
}, {
  allowedRoles: ['main'],
})
secureHandle(ipcMain, 'app-exit-retry', (event) => {
  const window = mainWindowModule.getMainWindow()
  if (!window || window.isDestroyed() || event.sender !== window.webContents) {
    return { ok: false, code: 'UNAUTHORIZED' }
  }
  return applicationExit.retry() || { ok: true }
}, { allowedRoles: ['main'] })

secureHandle(ipcMain, 'app-exit-cancel', (event) => {
  const window = mainWindowModule.getMainWindow()
  if (!window || window.isDestroyed() || event.sender !== window.webContents) return { ok: false, code: 'UNAUTHORIZED' }
  const result = applicationExit.cancel()
  if (windowsRestoreRequests && result?.ok === true) {
    windowsRestoreRequests.cancelPending(event.sender)
  }
  return result
}, { allowedRoles: ['main'] })

function createWindow() {
  // 使用主窗口模块创建窗口
  const existing = mainWindowModule.getMainWindow()
  const window = mainWindowModule.createMainWindow(
    isDev,
    () => minimizeToTrayEnabled,
    () => systemTray.getTray(),
    (options) => systemTray.displayBalloon(options),
    privateHost.shouldHoldSmokeWindow
  )
  if (window !== existing) {
    window.prependListener('close', () => revokeCatalogAndPrivate('main-close'))
    window.once('closed', () => {
      revokeCatalogAndPrivate('main-destroyed')
      void lanMobile.stop().catch(() => {})
    })
    window.webContents.prependListener('render-process-gone', () => revokeCatalogAndPrivate('main-renderer-gone'))
    window.webContents.once('destroyed', () => revokeCatalogAndPrivate('main-renderer-destroyed'))
    window.webContents.on('did-start-navigation', details => {
      if (details.isMainFrame && !details.isSameDocument) revokeCatalogAndPrivate('main-navigation')
    })
  }
  return window
}

function failWindowsMainStartup(code) {
  if (!windowsRestoreEntry) return
  try { windowsRestoreEntry.failMainStartup(code) } catch (_) {}
}

let mainStartupReady = false
let startupFocusPending = false

// 单实例锁：确保应用只能运行一个实例
const gotTheLock = windowsRestoreEntry
  ? windowsRestoreEntry.hasSingleInstanceLock()
  : ownedRestoreStartup.hasSingleInstanceLock() || app.requestSingleInstanceLock()

if (!gotTheLock) {
  // 如果获取锁失败，说明已有实例在运行，直接退出
  console.log('应用已在运行，退出当前实例')
  app.quit()
} else {
  process.on('SIGINT', () => {
    console.log('收到 SIGINT，准备退出应用')
    app.quit()
  })
  process.on('SIGTERM', () => {
    console.log('收到 SIGTERM，准备退出应用')
    app.quit()
  })
  // 监听第二个实例启动的事件
  app.on('second-instance', (event, commandLine, workingDirectory) => {
    if (!mainStartupReady) {
      startupFocusPending = true
      return
    }
    // 当用户尝试启动第二个实例时，将焦点移到已运行的应用窗口
    console.log('检测到第二个实例启动，将焦点移到已运行的窗口')
    
    const mainWindow = mainWindowModule.getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      // 使用主窗口模块的方法显示并聚焦窗口
      mainWindowModule.showAndFocusMainWindow()
      console.log('已运行的窗口已显示并聚焦')
    } else {
      // 如果窗口不存在（可能被销毁了），重新创建
      console.log('主窗口不存在，重新创建窗口')
      createWindow()
    }
  })
  
  // 当 Electron 完成初始化并准备创建浏览器窗口时调用此方法
  const mainStartup = app.whenReady().then(async () => {
    smokeHooks.emit('app-ready', { electron: process.versions.electron, node: process.versions.node })

    // Establish writable storage before migrations, imports or any renderer.
    try {
      const startupDataRoot = require('./utils/data-root')
      startupDataRoot.configureDataRoot({
        platform: process.platform,
        isPackaged: app.isPackaged,
        userData: app.isPackaged && process.platform === 'linux' ? app.getPath('userData') : null,
      })
      if (startupDataRoot.isPackagedLinux()) {
        require('./utils/linux-config-overlay').initializeConfigOverlay(
          path.resolve(process.resourcesPath, '..', 'configs')
        )
      }
    } catch (error) {
      failWindowsMainStartup('STORAGE_INITIALIZATION_FAILED')
      console.error('[Main] Writable storage initialization failed:', error)
      dialog.showErrorBox('存储初始化失败', '无法初始化应用存储，请检查用户数据目录和配置文件的访问权限。')
      app.quit()
      return
    }

    // ========== 第 0 步：数据库初始化与迁移（必须在一切业务读写之前） ==========
    let migrationResult
    if (windowsRestoreEntry) {
      const dbFactory = windowsRestoreEntry.getMainDatabaseFactory()
      if (typeof dbFactory !== 'function') {
        throw new Error('DATABASE_ADMISSION_REQUIRED')
      }
      migrationResult = await sqlite.initializeDatabase({ dbFactory })
    } else {
      const databasePath = sqlite.getDatabasePath()
      if (fs.existsSync(databasePath)) {
        const db = new lanCatalogStorage.Database(databasePath, { readonly: true, fileMustExist: true })
        try {
          require('./private/library-transfer').assertOrdinaryTransferClear(db)
        } finally {
          db.close()
        }
      }
      migrationResult = await sqlite.initializeDatabase()
    }
    if (!migrationResult.ok) {
      failWindowsMainStartup('DATABASE_INITIALIZATION_FAILED')
      console.error('[Main] ============================================')
      console.error('[Main] 数据库迁移失败，应用无法安全启动')
      console.error(`[Main] 错误: ${migrationResult.message}`)
      if (migrationResult.backupPath) {
        console.error(`[Main] 备份已保存至: ${migrationResult.backupPath}`)
      }
      console.error('[Main] 请检查数据库状态或从备份恢复后重试')
      console.error('[Main] ============================================')
      // 显示错误对话框并退出
      dialog.showErrorBox(
        '数据库迁移失败',
        `无法安全启动应用。\n\n原因: ${migrationResult.message}\n\n` +
        (migrationResult.backupPath
          ? `数据备份已保存至:\n${migrationResult.backupPath}\n\n`
          : '') +
        '请检查数据库完整性或从备份恢复后重试。\n' +
        '如问题持续，请联系支持。'
      )
      app.quit()
      return
    }

    const restoredReview = windowsRestoreEntry?.requiresRestoredLibraryReview?.() === true
    if (restoredReview) libraryReview.initialize({ restored: true })
    else libraryReview.initialize()
    if (windowsRestoreEntry) {
      const initialized = windowsRestoreEntry.markDatabaseInitialized(restoredReview
        ? { migrationResult, persistReview: libraryReview.persistRestoredReview }
        : { migrationResult })
      if (initialized === false) throw new Error('DATABASE_ADMISSION_REQUIRED')
    }

    privateHost.initialize()
    if (hasPrivateBoundary()) installOrdinaryProtocolGuard(session.defaultSession)

    if (migrationResult.appliedMigrations.length > 0) {
      console.log(`[Main] 数据库已迁移: v${migrationResult.fromVersion} → v${migrationResult.toVersion}`)
      if (migrationResult.backupPath) {
        console.log(`[Main] 迁移前备份: ${migrationResult.backupPath}`)
      }
    }
    smokeHooks.emit('db-ready', { fromVersion: migrationResult.fromVersion, toVersion: migrationResult.toVersion })
    require('./services/import-source-token').setLibrarySessionReader?.(() => {
      const { libraryId, generation } = libraryReview.snapshot()
      const databasePath = libraryId && lanCatalogStorage.resolveDatabasePath()
      return databasePath ? { libraryId, generation, databasePath: path.normalize(databasePath) } : null
    })
    setLibraryReviewGate(libraryReview.locked)
    configureSenderValidation({
      isDev,
      indexPath: path.join(app.getAppPath(), 'dist', 'index.html'),
      pagesRoot: app.getAppPath(),
    })
    registerLibraryReviewHandlers(ipcMain, libraryReview)
    registerCatalogHandlers(ipcMain, { getMainWindow: mainWindowModule.getMainWindow, catalog: publicCatalog })

    const privateUnavailable = { ok: false, code: 'PRIVATE_UNAVAILABLE' }
    const isCurrentMain = event => mainWindowModule.getMainWindow()?.webContents === event.sender &&
      event.senderFrame === event.sender.mainFrame
    secureHandle(ipcMain, 'private-library:open', (event, ...args) => {
      if (args.length || !isCurrentMain(event)) return privateUnavailable
      return privateHost.open()
    }, { allowedRoles: ['main'], deny: () => privateUnavailable })
    secureHandle(ipcMain, 'private-library:lock', (event, ...args) => {
      if (args.length || !isCurrentMain(event)) return privateUnavailable
      privateHost.lock('manual')
      return { ok: true }
    }, { allowedRoles: ['main'], deny: () => privateUnavailable })

    if (!libraryReview.locked()) initializeLegacyCategoryRegistry()

    // 注册 archive 协议，用于 CBZ 漫画包内图片（archive:///path/to/file.cbz#entryName）
    const { readArchiveEntryBuffer } = require('./utils/archive-protocol')
    protocol.registerBufferProtocol('archive', (request, callback) => {
      if (libraryReview.locked()) return callback(Buffer.alloc(0))
      void readArchiveEntryBuffer(request.url).then(callback, error => {
        console.error('读取漫画页失败:', error.message)
        callback(Buffer.alloc(0))
      })
    })

    protocol.handle('custom-cover', request => libraryReview.locked()
      ? new Response(null, { status: 403 })
      : customCovers.protocolResponse(request))
    require('./ipc/cover-studio-handlers').registerCoverStudioHandlers(ipcMain, {
      service: customCovers,
      dialog,
      windowForSender: sender => BrowserWindow.fromWebContents(sender) || mainWindowModule.getMainWindow(),
    })

    if (isDev) developmentPreviewProtocolRegistered = developmentPreviewProtocol.register(protocol)

    // Phase 16: register web-contents-created BEFORE createWindow to catch main window
    const destroyedCleanupFns = []
    app.on('web-contents-created', (_event, wc) => {
      const wcId = wc.id
      wc.on('destroyed', () => { for (const fn of destroyedCleanupFns) { try { fn(wcId) } catch (_) {} } })
    })

    createWindow()
    // 获取主窗口实例
    const mainWindow = mainWindowModule.getMainWindow()
    if (windowsRestoreEntry) windowsRestoreEntry.observeMainWindow(mainWindow)
    else ownedRestoreStartup.observeMainWindow(mainWindow)
    appMenu.createMenu(() => mainWindowModule.getMainWindow())

    // 主窗口关闭时清理所有文件夹窗口（第11阶段）
    mainWindow.on('closed', () => {
      folderWindowModule.cleanupAll()
    })

    // 创建系统托盘
    systemTray.createTray(() => mainWindowModule.getMainWindow())
    
    // 注册系统托盘相关的 IPC 处理器
    systemTray.registerIpcHandlers(
      ipcMain,
      () => mainWindowModule.getMainWindow(),
      () => minimizeToTrayEnabled,
      (enabled) => { minimizeToTrayEnabled = enabled }
    )
    
    // 注册主窗口相关的 IPC 处理器
    mainWindowModule.registerIpcHandlers(ipcMain)
    
    // 注册视频窗口相关的 IPC 处理器
    videoWindowModule.registerIpcHandlers(ipcMain, isDev, mediaPlayback, {
      readScope: createVideoEpisodeScopeReader({ ...lanCatalogStorage, resolveMediaPath: resolveDesktopMediaPath }),
      getFolderScope: folderWindowModule.getFolderScope,
      resolveDatabasePath: lanCatalogStorage.resolveDatabasePath,
    })
    registerMediaPlaybackIpcHandlers(ipcMain, {
      service: mediaPlayback,
      getVideoBinding: videoWindowModule.getPlaybackBinding,
      acknowledgeVideoClose: videoWindowModule.acknowledgePlaybackClose,
    })
    
    registerMediaBookmarkHandlers(ipcMain, {
      bookmarks: createMediaBookmarks(lanCatalogStorage),
      playback: mediaPlayback,
      getVideoBinding: videoWindowModule.getMediaBookmarkBinding,
      resolveMediaPath: resolveDesktopMediaPath,
      openVideoWindow: (file, options) => videoWindowModule.openVideoWindow(file, options, isDev),
      nativeImage,
      onCoverUpdated: data => {
        const { getTrustedRole } = require('./utils/trusted-webcontents')
        for (const window of BrowserWindow.getAllWindows()) {
          if (!window.isDestroyed() && ['main', 'folder'].includes(getTrustedRole(window.webContents))) {
            window.webContents.send('media:cover-updated', data)
          }
        }
      },
    })

    // 桌宠统计和文本阅读按需打开当前存档数据库。测试进程不注入生产工厂。
    const dbFactory = process.env.VITEST || process.env.NODE_ENV === 'test'
      ? null
      : () => {
          const Database = require('better-sqlite3')
          return new Database(sqlite.getDatabasePath())
        }
    petWindowModule.registerIpcHandlers(ipcMain, isDev)
    
    // 注册游戏进程相关的 IPC 处理器
    gameProcess.registerIpcHandlers(ipcMain, () => mainWindowModule.getMainWindow())
    
    // 注册截图相关的 IPC 处理器
    screenshot.registerIpcHandlers(ipcMain, () => mainWindowModule.getMainWindow(), app)
    
    // 注册对话框相关的 IPC 处理器
    dialogHandlers.registerIpcHandlers(ipcMain, () => mainWindowModule.getMainWindow(), dialog, { loadSourceRules })
    
    // 注册文件操作相关的 IPC 处理器
    fileHandlers.registerIpcHandlers(ipcMain, fileUtils, pathUtils, { loadSourceRules })
    achievementStateHandlers.registerAchievementStateIpcHandlers(ipcMain, fileUtils)
    
    // 注册路径/URL 相关的 IPC 处理器
    pathHandlers.registerIpcHandlers(ipcMain, pathUtils)
    
    // 注册系统信息相关的 IPC 处理器
    systemHandlers.registerIpcHandlers(ipcMain, app, windowsUtils, shell, () => mainWindowModule.getMainWindow())
    
    // 注册设置相关的 IPC 处理器
    settingsHandlers.registerIpcHandlers(ipcMain, app, dialog, () => mainWindowModule.getMainWindow())

    databaseSnapshotControl = registerDatabaseSnapshotHandlers(ipcMain, {
      dbFactory: createDatabaseSnapshotSourceFactory({
        Database: require('better-sqlite3'),
        resolveDatabasePath: () => sqlite.getExistingDatabasePathForSnapshot(),
      }),
      getMainWindow: () => mainWindowModule.getMainWindow(),
      dialog,
      shell,
      restoreRequests,
    })
    
    require('./services/database-restore-outcome').registerDatabaseRestoreOutcomeHandlers(ipcMain, {
      getMainWindow: () => mainWindowModule.getMainWindow(),
      getOutcome: () => windowsRestoreEntry
        ? windowsRestoreEntry.getWindowsRestoreOutcome()
        : ownedRestoreStartup.getOwnedRestoreOutcome(),
    })

    // 注册媒体相关的 IPC 处理器
    mediaHandlers.registerIpcHandlers(ipcMain, shell, pathUtils)
    resourcePreviewHandlers.registerResourcePreviewIpcHandlers(ipcMain, {
      service: resourcePreviewService,
      authorizeNewResourceSource,
      developmentThumbnailProtocol: developmentPreviewProtocolRegistered ? developmentPreviewProtocol : null,
    })
    resourceTrashHandlers.registerResourceTrashIpcHandlers(ipcMain, { shell })
    
    // 注册标签页相关的 IPC 处理器
    tabHandlers.registerTabHandlers(ipcMain, mainWindow, isDev)

    // Round 23 owned-only native-window identity witness; the handler stays absent by default.
    round23NativeWindowWitnessHandlers.registerRound23NativeWindowWitnessWhenEnabled(ipcMain, BrowserWindow, process.env)

    // 注册存储卷信息相关的 IPC 处理器
    storageHandlers.registerIpcHandlers(ipcMain)

    // 注册 StorageBinding 相关 IPC 处理器（第5阶段）
    storageBindingHandlers.registerIpcHandlers(ipcMain)

    // 注册导入扫描器 IPC 处理器（第6阶段）
    importScannerHandlers.registerIpcHandlers(ipcMain, { loadSourceRules })

    // 配置文件夹窗口管理器（第11阶段）
    folderWindowModule.configure({
      isDev,
      appPath: app.getAppPath(),
      indexPath: path.join(app.getAppPath(), 'dist', 'index.html'),
      BrowserWindow,
      dialog,
      repo: require('./database/resource-folder-repository'),
    })

    // 注册资源文件夹 IPC 处理器（第8阶段）+ 文件夹窗口生命周期回调（第11阶段）
    // Phase 15: focus main window from folder window
    secureHandle(ipcMain, 'focus-main-window', async (event) => {
      const { validateSenderFrame } = require('./utils/validate-sender-frame')
      if (!validateSenderFrame(event)) return { ok: false, code: 'UNAUTHORIZED' }
      try {
        if (!mainWindow || mainWindow.isDestroyed()) {
          return { ok: false, code: 'MAIN_WINDOW_UNAVAILABLE', message: '主窗口不可用' }
        }
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.focus()
        return { ok: true }
      } catch (e) { return { ok: false, code: 'FOCUS_FAILED', message: '无法聚焦主窗口' } }
    })

    resourceFolderHandlers.registerFolderIpcHandlers(ipcMain, {
      onFolderUpdated(folderId, updatedFolder) {
        if (updatedFolder?.name) {
          folderWindowModule.updateFolderWindowTitle(folderId, updatedFolder.name)
        }
      },
      onFolderDeleted(folderId) {
        folderWindowModule.closeFolderWindow(folderId)
      },
    })

    // 注册文件夹窗口 IPC 处理器（第11阶段）
    folderWindowModule.registerIpcHandlers(ipcMain)

    // Round 5B-Fix 2：配置破坏性路径守卫（应用真实 SaveData / 应用根 / 临时目录）
    // Round 5B-Fix 3：dataDirectory 取 sqlite 单一事实来源（默认 + 自定义存档 + 临时数据根
    // 覆盖），并记录临时数据根日志；临时目录只信任 %TEMP%\GreenResourcesManager 子目录。
    const destructivePathGuard = require('./utils/destructive-path-guard')
    const dataRoot = require('./utils/data-root')
    dataRoot.logIfRedirected()
    fileUtils.setDeleteGuardConfig(destructivePathGuard.buildGuardConfig({
      dataDirectory: sqlite.getSaveDataDirectory(),
      appRoot: app.getAppPath(),
      tempDir: require('os').tmpdir(),
    }))
    favoritesHandlers.registerFavoritesIpcHandlers(ipcMain)

    // 注册主题包只读 IPC 处理器（第21阶段 Round 1；严格 sender 校验见 theme-package-handlers.js）
    themePackageHandlers.registerIpcHandlers(ipcMain, {
      getThemesRoot: () => path.join(dataRoot.getSaveDataDir(), 'Themes'),
    })

    backgroundProviderHandlers.registerIpcHandlers(ipcMain)
    registerLanMobileIpcHandlers(ipcMain, lanMobile, () => !lanMobileSuspended && !libraryReview.locked())

    // 注册统一分类注册表 IPC 处理器（第13阶段）
    categoryHandlers.registerCategoryIpcHandlers(ipcMain)

    // 注册媒体组 IPC 处理器（第16阶段）
    mediaGroupHandlers.registerMediaGroupIpcHandlers(ipcMain, {
      onWebContentsDestroyed: (fn) => { destroyedCleanupFns.push(fn) },
    }, { loadSourceRules })

    // 注册全局搜索 IPC 处理器（第17阶段 Round 3 接线）
    searchHandlers.registerSearchIpcHandlers(ipcMain)

    // 注册推荐 IPC 处理器（第18阶段 Round 2 接线）
    recommendationHandlers.registerRecommendationIpcHandlers(ipcMain)
    registerDossierIpcHandlers(ipcMain, {
      onRemoved: (file, targetId) => {
        customCovers.collectFromDatabase(file)
        for (const targetKind of ['dossier_avatar', 'dossier_banner']) {
          publishCoverOverrideChange({ targetKind, targetType: '', targetId })
        }
      },
      resolveDatabasePath: sqlite.getExistingDatabasePathForSnapshot,
    })
    registerFacetIpcHandlers(ipcMain, {
      resolveDatabasePath: sqlite.getExistingDatabasePathForSnapshot,
    })

    const textHandlers = require('./ipc/text-handlers')
    textHandlers.registerTextIpcHandlers(ipcMain, { dbFactory })

    // 数据库页面读取各表的原始记录。
    secureHandle(ipcMain, 'sqlite-get-all-tables-data', () => sqlite.getAllTablesData())

    // 从数据库读取页面数据
    secureHandle(ipcMain, 'sqlite-get-page-data', (event, pageId) => sqlite.getPageData(pageId))

    const { createMangaReadingWriter } = require('./database/manga-reading')
    const saveMangaReading = createMangaReadingWriter(lanCatalogStorage)
    secureHandle(ipcMain, 'manga:save-reading', (event, input, ...extra) => {
      if (extra.length) return { ok: false, code: 'INVALID_INPUT' }
      const { getTrustedRole } = require('./utils/trusted-webcontents')
      const role = getTrustedRole(event.sender)
      const folderId = role === 'folder' ? folderWindowModule.getFolderScope(event.sender) : undefined
      return saveMangaReading(input, folderId)
    }, { allowedRoles: ['main', 'folder'] })
    
    // 保存资源到数据库
    secureHandle(ipcMain, 'sqlite-save-resource', (event, resourceType, resource, expectedName) =>
      sqlite.saveResourceToTable(resourceType, resource, notifyResourceTagsCommitted, publishResourceNameChanged, expectedName,
        { confirmedGeneral: consumeFolderAddAdmission(event, resourceType, resource) }))
    
    // 添加资源到页面索引
    secureHandle(ipcMain, 'sqlite-add-resource-to-page', (event, pageId, resourceType, resourceIdOrCandidate) => sqlite.addResourceToPage(pageId, resourceType, resourceIdOrCandidate, notifyResourceTagsCommitted))
    
    // 保存页面资源（批量）
    secureHandle(ipcMain, 'sqlite-save-page-resources', (event, pageId, resources) => sqlite.savePageResources(pageId, resources, notifyResourceTagsCommitted))

    // 原子追加多类型资源与系统页面索引；不重写既有页面链接。
    secureHandle(ipcMain, 'sqlite-batch-add-resources-to-pages', (event, entries) => sqlite.batchAddResourcesToPages(entries, notifyResourceTagsCommitted))
    
    // 从数据库删除资源
    secureHandle(ipcMain, 'sqlite-delete-resource', (event, tableName, resourceId) => sqlite.deleteResourceFromTable(tableName, resourceId, notifyResourceTagsCommitted))
    
    // 从 SQLite 读取设置数据
    secureHandle(ipcMain, 'sqlite-get-settings', () => sqlite.getSettingsFromSqlite())
    
    // 保存设置数据到 SQLite
    secureHandle(ipcMain, 'sqlite-save-settings', guardCatalogSettings(createAppearanceSettingsCommitHandler))

    // 原子合并设置字段，避免多个窗口以旧全量快照互相覆盖
    secureHandle(ipcMain, 'sqlite-patch-settings', guardCatalogSettings(createAppearanceSettingsPatchCommitHandler))
    
    // 从 SQLite 读取用户数据
    secureHandle(ipcMain, 'sqlite-get-user', () => sqlite.getUserFromSqlite())
    
    // 保存用户数据到 SQLite
    secureHandle(ipcMain, 'sqlite-save-user', (event, user) => sqlite.saveUserToSqlite(user))
    
    // ---- 资源活动记录 IPC ----
    secureHandle(ipcMain, 'activity-add', (_event, input) => {
      try {
        if (!input || typeof input !== 'object') {
          return { ok: false, code: 'INVALID_INPUT', message: '参数必须是对象' }
        }
        return resourceActivity.addActivity(input)
      } catch (err) {
        return { ok: false, code: 'IPC_ERROR', message: err.message }
      }
    })

    secureHandle(ipcMain, 'activity-query', (_event, filter) => {
      try {
        return resourceActivity.queryActivities(filter || {})
      } catch (err) {
        return { ok: false, code: 'IPC_ERROR', message: err.message }
      }
    })

    secureHandle(ipcMain, 'activity-delete', (_event, id) => {
      try {
        return resourceActivity.deleteActivity(id)
      } catch (err) {
        return { ok: false, code: 'IPC_ERROR', message: err.message }
      }
    })

    secureHandle(ipcMain, 'activity-clear', () => {
      try {
        return resourceActivity.clearActivities()
      } catch (err) {
        return { ok: false, code: 'IPC_ERROR', message: err.message }
      }
    })

    secureHandle(ipcMain, 'activity-cleanup', () => {
      try {
        return resourceActivity.cleanupActivities()
      } catch (err) {
        return { ok: false, code: 'IPC_ERROR', message: err.message }
      }
    })

    // 数据库初始化后执行一次活动清理
    resourceActivity.initialCleanup()

    // 刮削库数据库操作
    secureHandle(ipcMain, 'scraper-db-import', (event, scrapableFieldsByTable, sourceDbPath) => scraperDb.scraperDbImportFromArchive(scrapableFieldsByTable, sourceDbPath))
    secureHandle(ipcMain, 'scraper-db-get-all', () => scraperDb.scraperDbGetAll())
    secureHandle(ipcMain, 'scraper-db-clear', () => scraperDb.scraperDbClear())
    secureHandle(ipcMain, 'scraper-db-search', (event, sourceTable, name, resourcePath) => scraperDb.scraperDbSearch(sourceTable, name, resourcePath))
    secureHandle(ipcMain, 'scraper-db-apply', (event, sourceTable, mainResourceId, jsonData) => scraperDb.scraperDbApplyToResource(sourceTable, mainResourceId, jsonData))
    secureHandle(ipcMain, 'scraper-db-read-external', (event, dbPath) => scraperDb.scraperDbReadExternal(dbPath))
    secureHandle(ipcMain, 'scraper-db-merge', (event, overwrites, adds) => scraperDb.scraperDbMerge(overwrites, adds))
    
    // 注册快捷键相关的 IPC 处理器
    shortcuts.registerIpcHandlers(
      ipcMain,
      () => mainWindowModule.getMainWindow(),
      () => gameProcess,
      () => mainWindowModule.showAndFocusMainWindow(),
      revokeCatalogAndPrivate
    )

    // 从 SQLite 读取设置，根据 showWindowShortcutEnabled 决定是否注册 F2 快捷键
    const initializeShowWindowShortcut = async () => {
      try {
        const result = await sqlite.getSettingsFromSqlite()
        let shouldEnable = false
        let shortcutKey = 'F2'
        
        if (result && result.ok && result.settings) {
          shouldEnable = result.settings.showWindowShortcutEnabled === true
          shortcutKey = result.settings.showWindowShortcut || 'F2'
          console.log('[main] 从设置读取的 showWindowShortcutEnabled:', shouldEnable)
        } else {
          console.log('[main] 未找到设置，默认不启用 F2 快捷键')
        }
        
        if (shouldEnable) {
          console.log('[main] 启用 F2 快捷键')
          shortcuts.updateShowWindowShortcut(
            shortcutKey,
            () => mainWindowModule.getMainWindow(),
            () => mainWindowModule.showAndFocusMainWindow()
          )
        } else {
          console.log('[main] 不启用 F2 快捷键')
          // 确保不注册任何快捷键
          shortcuts.updateShowWindowShortcut(
            '',
            () => mainWindowModule.getMainWindow(),
            () => mainWindowModule.showAndFocusMainWindow()
          )
        }
      } catch (error) {
        console.error('[main] 初始化 F2 快捷键失败:', error)
        // 出错时默认不启用
        shortcuts.updateShowWindowShortcut(
          '',
          () => mainWindowModule.getMainWindow(),
          () => mainWindowModule.showAndFocusMainWindow()
        )
      }
    }
    
    // 执行初始化
    initializeShowWindowShortcut()
    
    // 初始化自动更新（私人构建：不连接公开 GitHub）
    console.log(`[Main] ${app.getName()} ${app.getVersion()}-private — 私人构建版本`)
    console.log('[Main] 自动更新已禁用，版本管理由用户手动控制')
    autoUpdaterService.initAutoUpdater(
      autoUpdater,
      () => mainWindowModule.getMainWindow(),
      (options) => systemTray.displayBalloon(options),
      dialog,
      isDev
    )
    
    // 注册自动更新相关的 IPC 处理器
    autoUpdaterService.registerIpcHandlers(ipcMain, autoUpdater, isDev, () => mainWindowModule.getMainWindow())
    
    // 在 macOS 上，当单击 dock 图标并且没有其他窗口打开时，
    // 通常在应用程序中重新创建窗口
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow()
      } else {
        // 如果窗口存在，显示并聚焦
        mainWindowModule.showAndFocusMainWindow()
      }
    })
    if (windowsRestoreEntry?.markMainHandlersReady() === false) throw new Error('DATABASE_ADMISSION_REQUIRED')
    mainStartupReady = true
    if (startupFocusPending) {
      startupFocusPending = false
      mainWindowModule.showAndFocusMainWindow()
    }
  })

  mainStartup.catch(() => {
    mainStartupReady = false
    failWindowsMainStartup('MAIN_STARTUP_FAILED')
    console.error('[Main] Profile startup failed')
    const mainWindow = mainWindowModule.getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) app.quit()
    else app.exit(78)
  })
}

// 当所有窗口都被关闭时退出应用
app.on('window-all-closed', () => {
  // 在 macOS 上，除非用户用 Cmd + Q 确定地退出，
  // 否则绝大部分应用及其菜单栏会保持激活
  if (process.platform !== 'darwin' && !applicationExit.isQuitting()) {
    app.quit()
  }
})

// 监听子进程崩溃（包括 GPU），记录并给出建议
app.on('child-process-gone', (event, details) => {
  if (details && details.type === 'GPU') {
    console.error('GPU process crashed:', details)
    const msg = '检测到 GPU 进程崩溃，已启用稳定化标志。如仍复现，可使用 GRM_DISABLE_GPU=1 重新启动以禁用 GPU。'
    const mainWindow = mainWindowModule.getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      const contents = mainWindow.webContents
      if (!contents.isDestroyed() && !contents.isCrashed() &&
          !mainWindowModule.getRendererRecovery?.(mainWindow)?.isUnavailable()) {
        contents.send('gpu-crashed', { message: msg, details })
      }
    }
  }
})

// 安全相关：防止新窗口创建
app.on('web-contents-created', (event, contents) => {
  contents.on('new-window', (event, navigationUrl) => {
    event.preventDefault()
    // 可以在这里处理新窗口的创建逻辑
  })
})

// 应用退出时注销快捷键和销毁托盘
app.on('will-quit', () => {
  publicCatalog.dispose()
  privateHost.shutdown()
  void lanMobile.stop().catch(() => {})
  void gameProcess.releaseChildProcessTrackers()
  // 清理文件夹窗口（第11阶段）
  folderWindowModule.cleanupAll()
  shortcuts.unregisterAllShortcuts()
  // 销毁系统托盘
  systemTray.destroyTray()
})
