const { contextBridge, ipcRenderer, webUtils } = require('electron')

// Expose secure APIs to renderer process
const electronApi = {
  authorizeNewResourceSource: (input) => ipcRenderer.invoke('authorize-new-resource-source', input),
  onLibrarySessionChanged: (callback) => {
    const listener = (_event, session) => callback(session)
    ipcRenderer.on('library-session-changed', listener)
    return () => ipcRenderer.removeListener('library-session-changed', listener)
  },
  catalogTools: input => ipcRenderer.invoke('catalog:tools', input),
  privateLibraryOpen: () => ipcRenderer.invoke('private-library:open'),
  privateLibraryLock: () => ipcRenderer.invoke('private-library:lock'),
  libraryReviewStatus: () => ipcRenderer.invoke('library-review:status'),
  libraryReviewAction: (state) => ipcRenderer.invoke('library-review:action', state),
  libraryReviewList: (input) => ipcRenderer.invoke('library-review:list', input),
  libraryReviewConfirm: (input) => ipcRenderer.invoke('library-review:confirm', input),
  libraryReviewRules: () => ipcRenderer.invoke('library-review:rules'),
  libraryReviewChooseRule: (mode) => ipcRenderer.invoke('library-review:choose-rule', mode),
  libraryReviewRemoveRule: (id) => ipcRenderer.invoke('library-review:remove-rule', id),
  coverStudioGetOverride: target => ipcRenderer.invoke('coverStudio:getOverride', target),
  coverStudioGetOverridesBatch: targets => ipcRenderer.invoke('coverStudio:getOverridesBatch', targets),
  coverStudioSaveFromFile: (target, focal) => ipcRenderer.invoke('coverStudio:saveFromFile', target, focal),
  coverStudioSaveFromBytes: (target, bytes, mime, focal) => ipcRenderer.invoke('coverStudio:saveFromBytes', target, bytes, mime, focal),
  coverStudioSaveFromMember: (target, member, focal) => ipcRenderer.invoke('coverStudio:saveFromMember', target, member, focal),
  coverStudioUpdateFocal: (target, focal) => ipcRenderer.invoke('coverStudio:updateFocal', target, focal),
  coverStudioResetToDefault: target => ipcRenderer.invoke('coverStudio:resetToDefault', target),
  coverStudioPickFile: target => ipcRenderer.invoke('coverStudio:pickFile', target),
  coverStudioListSources: target => ipcRenderer.invoke('coverStudio:listSources', target),
  onCoverOverrideChanged: callback => {
    const listener = (_event, target) => callback(target)
    ipcRenderer.on('cover-override-changed', listener)
    return () => ipcRenderer.removeListener('cover-override-changed', listener)
  },
  saveMangaReading: (input) => ipcRenderer.invoke('manga:save-reading', input),
  listMediaBookmarks: (input) => ipcRenderer.invoke('media:bookmarks:list', input),
  addMediaBookmark: (input) => ipcRenderer.invoke('media:bookmarks:add', input),
  updateMediaBookmark: (input) => ipcRenderer.invoke('media:bookmarks:update', input),
  deleteMediaBookmark: (input) => ipcRenderer.invoke('media:bookmarks:delete', input),
  setMangaPageCover: (input) => ipcRenderer.invoke('manga:set-page-cover', input),
  openVideoBookmark: (input) => ipcRenderer.invoke('video:open-bookmark', input),
  onMediaCoverUpdated: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('media:cover-updated', listener)
    return () => ipcRenderer.removeListener('media:cover-updated', listener)
  },
  getPathForFile: (file) => webUtils.getPathForFile(file),
  onAppearanceCommitted: (callback) => {
    const fn = () => callback()
    ipcRenderer.on('appearance-committed', fn)
    return () => ipcRenderer.removeListener('appearance-committed', fn)
  },
  // System info
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  listLogicalDrives: () => ipcRenderer.invoke('list-logical-drives'),
  
  // Window controls
  minimizeWindow: () => ipcRenderer.invoke('minimize-window'),
  maximizeWindow: () => ipcRenderer.invoke('maximize-window'),
  closeWindow: () => ipcRenderer.invoke('close-window'),
  cancelAppExit: () => ipcRenderer.invoke('app-exit-cancel'),
  onAppExitRequest: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('app-exit-request', listener)
    void ipcRenderer.invoke('app-exit-ready').catch(() => {})
    return () => ipcRenderer.removeListener('app-exit-request', listener)
  },
  respondAppExit: (response) => ipcRenderer.invoke('app-exit-response', response),
  requestAppExit: () => ipcRenderer.invoke('app-exit-retry'),
  
  // Window content controls
  reloadWindow: () => ipcRenderer.invoke('reload-window'),
  forceReloadWindow: () => ipcRenderer.invoke('force-reload-window'),
  toggleDevTools: () => ipcRenderer.invoke('toggle-dev-tools'),
  setFullscreen: (fullscreen) => ipcRenderer.invoke('set-fullscreen', fullscreen),
  toggleFullscreen: () => ipcRenderer.invoke('toggle-fullscreen'),
  
  // Zoom controls
  setZoomLevel: (zoomLevel) => ipcRenderer.invoke('set-zoom-level', zoomLevel),
  getZoomLevel: () => ipcRenderer.invoke('get-zoom-level'),
  zoomIn: () => ipcRenderer.invoke('zoom-in'),
  zoomOut: () => ipcRenderer.invoke('zoom-out'),
  resetZoom: () => ipcRenderer.invoke('reset-zoom'),
  // Listen for app zoom changes and show notification
  onAppZoomChanged: (callback) => {
    const fn = (event, data) => callback(data)
    ipcRenderer.on('app-zoom-changed', fn)
    return () => ipcRenderer.removeListener('app-zoom-changed', fn)
  },
  
  // File dialogs (openFile/saveFile removed - no IPC handler)
  
  // JSON file operations
  writeJsonFile: (filePath, data) => ipcRenderer.invoke('write-json-file', filePath, data),
  readJsonFile: (filePath) => ipcRenderer.invoke('read-json-file', filePath),
  deleteFile: (filePath) => ipcRenderer.invoke('delete-file', filePath),
  deleteDirectory: (dirPath) => ipcRenderer.invoke('delete-directory', dirPath),
  ensureDirectory: (dirPath) => ipcRenderer.invoke('ensure-directory', dirPath),
  renameFolder: (oldPath, newPath) => ipcRenderer.invoke('rename-folder', oldPath, newPath),
  
  // File operations
  writeFile: (filePath, buffer) => ipcRenderer.invoke('write-file', filePath, buffer),
  saveThumbnail: (filePath, dataUrl) => ipcRenderer.invoke('save-thumbnail', filePath, dataUrl),
  getFileStats: (filePath) => ipcRenderer.invoke('get-file-stats', filePath),
  listFiles: (dirPath) => ipcRenderer.invoke('list-files', dirPath),
  searchMatchingFiles: (rootDir, extensions) => ipcRenderer.invoke('search-matching-files', rootDir, extensions),
  // 异步导入候选扫描器（第6阶段�?
  scanImportCandidates: (options) => ipcRenderer.invoke('scan-import-candidates', options),
  // 受信批量导入源（23B-02）：只回传 opaque token，不回传路径
  importSelectFolderSource: (input) => ipcRenderer.invoke('import-select-folder-source', input),
  importSelectFileSource: (input) => ipcRenderer.invoke('import-select-file-source', input),
  importSourceRelease: (input) => ipcRenderer.invoke('import-source-release', input),
  importScanFolderSource: (input) => ipcRenderer.invoke('import-scan-folder-source', input),
  importScanSelectedSources: (input) => ipcRenderer.invoke('import-scan-selected-sources', input),
  importCancelSelectedScan: (operationId) => ipcRenderer.invoke('import-cancel-selected-scan', operationId),
  importListRecentSources: () => ipcRenderer.invoke('import-list-recent-sources'),
  importRecordRecentSources: (scanProof, resources) => ipcRenderer.invoke('import-record-recent-sources', scanProof, resources),
  importDiscardRecentSourceProof: (scanProof) => ipcRenderer.invoke('import-discard-recent-source-proof', scanProof),
  importGetPreferredMode: () => ipcRenderer.invoke('import-get-preferred-mode'),
  importSetPreferredMode: (mode) => ipcRenderer.invoke('import-set-preferred-mode', mode),
  onImportScanProgress: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('import-scan-progress', listener)
    return () => ipcRenderer.removeListener('import-scan-progress', listener)
  },
  importBuildFileCandidate: (input) => ipcRenderer.invoke('import-build-file-candidate', input),
  
  // Disguise image support
  readDisguiseImages: () => ipcRenderer.invoke('read-disguise-images'),
  getAppRootPath: () => ipcRenderer.invoke('get-app-root-path'),
  
  // File selection dialogs
  selectExecutableFile: () => ipcRenderer.invoke('select-executable-file'),
  detectLocaleEmulator: () => ipcRenderer.invoke('detect-locale-emulator'),
  selectImageFile: (defaultPath) => ipcRenderer.invoke('select-image-file', defaultPath),
  selectScreenshotImage: (screenshotDir) => ipcRenderer.invoke('select-screenshot-image', screenshotDir),
  selectVideoFile: () => ipcRenderer.invoke('select-video-file'),
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  // Select file with extension filters (unified entry)
  selectFileWithExtensions: (filters, defaultPath, title) => ipcRenderer.invoke('select-file-with-extensions', filters, defaultPath, title),
  listImageFiles: (folderPath) => ipcRenderer.invoke('list-image-files', folderPath),
  listImageFilesInArchive: (archivePath) => ipcRenderer.invoke('list-image-files-in-archive', archivePath),
  getFolderSize: (filePath) => ipcRenderer.invoke('get-folder-size', filePath),
  checkFileExists: (filePath) => ipcRenderer.invoke('check-file-exists', filePath),
  checkFilesExist: (filePaths) => ipcRenderer.invoke('check-files-exist', filePaths),

  // 主题包只读 API（第21阶段 Round 1；数据经主进程校验、脱敏）
  themePackagesList: () => ipcRenderer.invoke('themePackages:list'),
  themePackagesGet: (themeId) => ipcRenderer.invoke('themePackages:get', themeId),

  // Wallpaper Engine 只读预留状态；此 API 不探测、不启动外部引擎
  getBackgroundProviderStatus: () => ipcRenderer.invoke('backgroundProvider:getStatus'),

  getLanMobileStatus: () => ipcRenderer.invoke('lan-mobile:status'),
  startLanMobile: (input) => ipcRenderer.invoke('lan-mobile:start', input),
  stopLanMobile: () => ipcRenderer.invoke('lan-mobile:stop'),
  renewLanMobileCode: () => ipcRenderer.invoke('lan-mobile:renew-code'),
  beginPlayback: (input) => ipcRenderer.invoke('playback:begin', input),
  readAudioSidecar: (leaseToken) => ipcRenderer.invoke('read-audio-sidecar', leaseToken),
  readPlayback: (input) => ipcRenderer.invoke('playback:read', input),
  updatePlayback: (sample) => ipcRenderer.invoke('playback:update', sample),
  closePlayback: (input) => ipcRenderer.invoke('playback:close', input),

  // File URL operations
  getFileUrl: (filePath) => ipcRenderer.invoke('get-file-url', filePath),
  // Convert local file to data:URL to avoid CORS issues
  readFileAsDataUrl: (filePath) => ipcRenderer.invoke('read-file-as-data-url', filePath),
  readPdfFileBytes: (filePath) => ipcRenderer.invoke('read-pdf-file-bytes', filePath),
  openExternal: (filePath) => ipcRenderer.invoke('open-external', filePath),
  getResourceOpenWithOptions: (request) => ipcRenderer.invoke('get-resource-open-with-options', request),
  openResourceWith: (request) => ipcRenderer.invoke('open-resource-with', request),
  
  // Game operations
  launchGame: (executablePath, gameName, launchConfig) => launchConfig == null
    ? ipcRenderer.invoke('launch-game', executablePath, gameName)
    : ipcRenderer.invoke('launch-game', executablePath, gameName, launchConfig),
  // Launch game with locale emulator (LEProc -run)
  launchGameWithLocale: (localeEmulatorPath, executablePath, gameName) => ipcRenderer.invoke('launch-game-with-locale', localeEmulatorPath, executablePath, gameName),
  // Force terminate game
  terminateGame: (executablePath, gameName) => ipcRenderer.invoke('terminate-game', executablePath, gameName),
  launchGameSession: (input) => ipcRenderer.invoke('launch-game-session', input),
  terminateGameSession: (input) => ipcRenderer.invoke('terminate-game-session', input),
  syncGameSessions: (input) => ipcRenderer.invoke('sync-game-sessions', input),
  listGameSessionCandidates: (input) => ipcRenderer.invoke('list-game-session-candidates', input),
  bindGameSessionCandidate: (input) => ipcRenderer.invoke('bind-game-session-candidate', input),
  cancelGameSessionBinding: (input) => ipcRenderer.invoke('cancel-game-session-binding', input),
  // Get all window titles by PID
  getAllWindowTitlesByPID: (pid) => ipcRenderer.invoke('get-all-window-titles-by-pid', pid),
  
  // System information
  getSystemInfo: () => ipcRenderer.invoke('get-system-info'),
  
  // Disk information
  getDiskInfo: () => ipcRenderer.invoke('get-disk-info'),
  getDiskTypeByPath: (filePath) => ipcRenderer.invoke('get-disk-type-by-path', filePath),
  getLogicalDrivesInfo: () => ipcRenderer.invoke('get-logical-drives-info'),

  // SQLite database operations (for Database page)
  sqliteGetAllTablesData: () => ipcRenderer.invoke('sqlite-get-all-tables-data'),
  // Read page data from database
  sqliteGetPageData: (pageId) => ipcRenderer.invoke('sqlite-get-page-data', pageId),
  // Save resource to database
  sqliteSaveResource: (resourceType, resource, expectedName) => expectedName === undefined
    ? ipcRenderer.invoke('sqlite-save-resource', resourceType, resource)
    : ipcRenderer.invoke('sqlite-save-resource', resourceType, resource, expectedName),
  // Add resource to page index
  sqliteAddResourceToPage: (pageId, resourceType, resourceId) => ipcRenderer.invoke('sqlite-add-resource-to-page', pageId, resourceType, resourceId),
  // Save page resources (batch)
  sqliteSavePageResources: (pageId, resources) => ipcRenderer.invoke('sqlite-save-page-resources', pageId, resources),
  sqliteBatchAddResourcesToPages: (entries) => ipcRenderer.invoke('sqlite-batch-add-resources-to-pages', entries),
  // Delete resource from database
  sqliteDeleteResource: (tableName, resourceId) => ipcRenderer.invoke('sqlite-delete-resource', tableName, resourceId),
  // Read settings from SQLite
  sqliteGetSettings: () => ipcRenderer.invoke('sqlite-get-settings'),
  // Save settings to SQLite
  sqliteSaveSettings: (settings) => ipcRenderer.invoke('sqlite-save-settings', settings),
  // Apply independent settings fields to the latest SQLite record in one transaction
  sqlitePatchSettings: (operations, initialSettings) => ipcRenderer.invoke('sqlite-patch-settings', operations, initialSettings),
  achievementUpdateStates: (updates) => ipcRenderer.invoke('achievement-update-states', updates),
  achievementEnsureInitialized: () => ipcRenderer.invoke('achievement-ensure-initialized'),
  // Read user from SQLite
  sqliteGetUser: () => ipcRenderer.invoke('sqlite-get-user'),
  // Save user to SQLite
  sqliteSaveUser: (user) => ipcRenderer.invoke('sqlite-save-user', user),

    // Resource activity records
    activityAdd: (input) => ipcRenderer.invoke('activity-add', input),
    activityQuery: (filter) => ipcRenderer.invoke('activity-query', filter),
    activityDelete: (id) => ipcRenderer.invoke('activity-delete', id),
    activityClear: () => ipcRenderer.invoke('activity-clear'),
    activityCleanup: () => ipcRenderer.invoke('activity-cleanup'),

  // Scraper database operations
  scraperDbImport: (scrapableFieldsByTable, sourceDbPath) => ipcRenderer.invoke('scraper-db-import', scrapableFieldsByTable, sourceDbPath),
  scraperDbGetAll: () => ipcRenderer.invoke('scraper-db-get-all'),
  scraperDbClear: () => ipcRenderer.invoke('scraper-db-clear'),
  scraperDbSearch: (sourceTable, name, resourcePath) => ipcRenderer.invoke('scraper-db-search', sourceTable, name, resourcePath),
  scraperDbApply: (sourceTable, mainResourceId, jsonData) => ipcRenderer.invoke('scraper-db-apply', sourceTable, mainResourceId, jsonData),
  scraperDbReadExternal: (dbPath) => ipcRenderer.invoke('scraper-db-read-external', dbPath),
  scraperDbMerge: (overwrites, adds) => ipcRenderer.invoke('scraper-db-merge', overwrites, adds),
  
  // Get file icon
  getFileIcon: (filePath, size) => ipcRenderer.invoke('get-file-icon', filePath, size),
  getResourcePreview: (input) => ipcRenderer.invoke('get-resource-preview', input),
  getResourcePreviewsBatch: (inputs) => ipcRenderer.invoke('get-resource-previews-batch', inputs),
  
  // Check WinRAR installation
  checkWinRARInstalled: () => ipcRenderer.invoke('check-winrar-installed'),
  
  // Extract archive
  extractArchive: (archivePath, outputDir, password) => ipcRenderer.invoke('extract-archive', archivePath, outputDir, password),
  
  // Test archive password (verify only, no extraction)
  testArchivePassword: (archivePath, password) => ipcRenderer.invoke('test-archive-password', archivePath, password),
  
  // Compress file/folder
  compressFile: (sourcePath, archivePath) => ipcRenderer.invoke('compress-file', sourcePath, archivePath),
  
  // Read archive password list
  readArchivePasswords: (options) => ipcRenderer.invoke('read-archive-passwords', options),
  
  // Write password list to file
  writeArchivePasswords: (passwords) => ipcRenderer.invoke('write-archive-passwords', passwords),
  
  // ֪ͨ
  showNotification: (title, body) => ipcRenderer.invoke('show-notification', title, body),
  
  // Screenshot functionality
  takeScreenshot: (directory, format, quality, runningGameNames) => ipcRenderer.invoke('take-screenshot', directory, format, quality, runningGameNames),
  getScreenshotsDirectory: () => ipcRenderer.invoke('get-screenshots-directory'),
  setScreenshotsDirectory: () => ipcRenderer.invoke('set-screenshots-directory'),
  
  // Save data directory management
  getSaveDataDirectory: (mode) => ipcRenderer.invoke('get-save-data-directory', mode),
  setSaveDataDirectory: () => ipcRenderer.invoke('set-save-data-directory'),
  
  openFolder: (filePath) => ipcRenderer.invoke('open-folder', filePath),
  getAvailableWindows: () => ipcRenderer.invoke('get-available-windows'),
  getActiveWindow: () => ipcRenderer.invoke('get-active-window'),
  updateGlobalShortcut: (newKey) => ipcRenderer.invoke('update-global-shortcut', newKey),
  checkGlobalShortcutAvailable: (key) => ipcRenderer.invoke('check-global-shortcut-available', key),
  updateShowWindowShortcut: (newKey) => ipcRenderer.invoke('update-show-window-shortcut', newKey),
  
  // Select audio file
  selectAudioFile: () => ipcRenderer.invoke('select-audio-file'),
  
  // Select novel file
  selectNovelFile: () => ipcRenderer.invoke('select-novel-file'),
  
  // Read text file content
  readTextFile: (filePath) => ipcRenderer.invoke('read-text-file', filePath),
  
  // Open file location
  openFileFolder: (filePath) => ipcRenderer.invoke('open-file-folder', filePath),
  
  // Open video player window
  openVideoWindow: (filePath, options) => ipcRenderer.invoke('open-video-window', filePath, options),
  
  // Auto-start on boot
  setAutoStart: (enabled) => ipcRenderer.invoke('set-auto-start', enabled),
  getAutoStart: () => ipcRenderer.invoke('get-auto-start'),
  
  // System tray management
  createTray: () => ipcRenderer.invoke('create-tray'),
  destroyTray: () => ipcRenderer.invoke('destroy-tray'),
  setTrayTooltip: (tooltip) => ipcRenderer.invoke('set-tray-tooltip', tooltip),
  setTrayContextMenu: (menuTemplate) => ipcRenderer.invoke('set-tray-context-menu', menuTemplate),
  minimizeToTray: () => ipcRenderer.invoke('minimize-to-tray'),
  restoreFromTray: () => ipcRenderer.invoke('restore-from-tray'),
  setMinimizeToTray: (enabled) => ipcRenderer.invoke('set-minimize-to-tray', enabled),
  getMinimizeToTray: () => ipcRenderer.invoke('get-minimize-to-tray'),
  
  // Auto-update
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  quitAndInstall: () => ipcRenderer.invoke('quit-and-install'),
  
  // Event listeners
  onMenuAction: (callback) => ipcRenderer.on('menu-action', callback),
  onAppUpdate: (callback) => ipcRenderer.on('app-update', callback),
  onGameProcessEnded: (callback) => {
    ipcRenderer.on('game-process-ended', callback)
    return () => ipcRenderer.removeListener('game-process-ended', callback)
  },
  onGameSessionChanged: (callback) => {
    ipcRenderer.on('game-session-changed', callback)
    return () => ipcRenderer.removeListener('game-session-changed', callback)
  },
  onGlobalScreenshotTrigger: (callback) => ipcRenderer.on('global-screenshot-trigger', callback),
  onFlashPlayerError: (callback) => ipcRenderer.on('flash-player-error', callback),
  
  // Remove event listeners
  removeGlobalScreenshotListener: () => ipcRenderer.removeAllListeners('global-screenshot-trigger'),
  removeFlashPlayerErrorListener: () => ipcRenderer.removeAllListeners('flash-player-error'),
  removeAllListeners: (channel) => ipcRenderer.removeAllListeners(channel),
  
  // Auto-update event listeners
  onUpdateChecking: (callback) => {
    ipcRenderer.on('update-checking', callback)
    return () => ipcRenderer.removeListener('update-checking', callback)
  },
  onUpdateAvailable: (callback) => {
    ipcRenderer.on('update-available', callback)
    return () => ipcRenderer.removeListener('update-available', callback)
  },
  onUpdateNotAvailable: (callback) => {
    ipcRenderer.on('update-not-available', callback)
    return () => ipcRenderer.removeListener('update-not-available', callback)
  },
  onUpdateError: (callback) => {
    ipcRenderer.on('update-error', callback)
    return () => ipcRenderer.removeListener('update-error', callback)
  },
  
  // Safety key
  setSafetyKey: (enabled, url, shortcut) => ipcRenderer.invoke('set-safety-key', enabled, url, shortcut),
  onSafetyKeyTriggered: (callback) => {
    const fn = () => callback()
    ipcRenderer.on('safety-key-triggered', fn)
    return () => ipcRenderer.removeListener('safety-key-triggered', fn)
  },
  
  // Backup save data directory
  backupSaveDataDirectory: (saveDataDir, maxBackups) => ipcRenderer.invoke('backup-save-data-directory', saveDataDir, maxBackups),
  
  // Cover management
  saveCoverToFolder: (sourceImagePath, saveDataDir, resourceType, resourceId) => ipcRenderer.invoke('save-cover-to-folder', sourceImagePath, saveDataDir, resourceType, resourceId),
  saveCoverFromDataUrl: (dataUrl, saveDataDir, resourceType, resourceId) => ipcRenderer.invoke('save-cover-from-dataurl', dataUrl, saveDataDir, resourceType, resourceId),
  getCoverFullPath: (coverPath, saveDataDir) => ipcRenderer.invoke('get-cover-full-path', coverPath, saveDataDir),
  
  // Pet functionality
  showPetWindow: () => ipcRenderer.invoke('show-pet-window'),
  hidePetWindow: () => ipcRenderer.invoke('hide-pet-window'),
  togglePetWindow: () => ipcRenderer.invoke('toggle-pet-window'),
  isPetWindowVisible: () => ipcRenderer.invoke('is-pet-window-visible'),
  getPetWindowPosition: () => ipcRenderer.invoke('get-pet-window-position'),
  movePetWindow: (x, y) => ipcRenderer.invoke('move-pet-window', x, y),
  resizePetWindow: (width, height) => ipcRenderer.invoke('resize-pet-window', width, height),
  // Pet window zoom
  setPetWindowZoom: (zoomLevel) => ipcRenderer.invoke('set-pet-window-zoom', zoomLevel),
  getPetWindowZoom: () => ipcRenderer.invoke('get-pet-window-zoom'),
  adjustPetWindowZoom: (delta) => ipcRenderer.invoke('adjust-pet-window-zoom', delta),
  
  // Tab management
  tabCreate: (options) => ipcRenderer.invoke('tab-create', options),
  tabClose: (tabId) => ipcRenderer.invoke('tab-close', { tabId }),
  tabActivate: (tabId) => ipcRenderer.invoke('tab-activate', { tabId }),
  tabGetAll: () => ipcRenderer.invoke('tab-get-all'),
  tabNavigate: (tabId, url) => ipcRenderer.invoke('tab-navigate', { tabId, url }),
  openFolderInTab: (input) => ipcRenderer.invoke('tab-open-folder', input),
  captureFolderTabState: (input) => ipcRenderer.invoke('tab-folder-capture', input),
  navigateFolderTab: (input) => ipcRenderer.invoke('tab-folder-navigate', input),
  folderTabRouteReady: (input) => ipcRenderer.invoke('tab-folder-route-ready', input),
  folderTabRouteFailed: (input) => ipcRenderer.invoke('tab-folder-route-failed', input),
  
  // Tab event listeners
  onTabLoaded: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('tab-loaded', listener)
    let active = true
    return () => { if (active) { active = false; ipcRenderer.removeListener('tab-loaded', listener) } }
  },
  onTabClosed: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('tab-closed', listener)
    let active = true
    return () => { if (active) { active = false; ipcRenderer.removeListener('tab-closed', listener) } }
  },
  onTabActivated: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('tab-activated', listener)
    let active = true
    return () => { if (active) { active = false; ipcRenderer.removeListener('tab-activated', listener) } }
  },
  onTabTitleUpdated: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('tab-title-updated', listener)
    let active = true
    return () => { if (active) { active = false; ipcRenderer.removeListener('tab-title-updated', listener) } }
  },
  onTabStateChanged: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('tab-state-changed', listener)
    let active = true
    return () => { if (active) { active = false; ipcRenderer.removeListener('tab-state-changed', listener) } }
  },
  onTabAction: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('tab-action', listener)
    let active = true
    return () => { if (active) { active = false; ipcRenderer.removeListener('tab-action', listener) } }
  },

    // Storage volume information
    listStorageVolumes: () => ipcRenderer.invoke('list-storage-volumes'),
    getStorageInfoForPath: (filePath) => ipcRenderer.invoke('get-storage-info-for-path', filePath),

	    // StorageBinding (Phase 5)
	    createStorageBinding: (filePath) => ipcRenderer.invoke('create-storage-binding', filePath),
	    createStorageBindingsBatch: (filePaths) => ipcRenderer.invoke('create-storage-bindings-batch', filePaths),
	    resolveResourcePath: (storageBinding, originalPath, isWebsite, useFreshSnapshot) => ipcRenderer.invoke('resolve-resource-path', storageBinding, originalPath, isWebsite, useFreshSnapshot),
	    rebindStorage: (reference, newPath, expectedOldBinding) => ipcRenderer.invoke('rebind-storage', reference, newPath, expectedOldBinding),
	    bindStorageToResource: (reference, binding) => ipcRenderer.invoke('bind-storage-to-resource', reference, binding),

	// 资源文件夹操作（�?阶段�?
	folderCreate: (input) => ipcRenderer.invoke('folder-create', input),
	folderUpdate: (input) => ipcRenderer.invoke('folder-update', input),
	folderGet: (input) => ipcRenderer.invoke('folder-get', input),
	folderList: (input) => ipcRenderer.invoke('folder-list', input),
	folderDelete: (input) => ipcRenderer.invoke('folder-delete', input),
	folderAssign: (input) => ipcRenderer.invoke('folder-assign', input),
	folderUnassign: (input) => ipcRenderer.invoke('folder-unassign', input),
	folderChildren: (input) => ipcRenderer.invoke('folder-children', input),

	// 文件夹独立窗口（第11阶段）
	openFolderWindow: (input) => ipcRenderer.invoke('open-folder-window', input),
	focusMainWindow: () => ipcRenderer.invoke('focus-main-window'),

		// �ļ��з������ǩͬ������9�׶Σ�
		folderCoverStage: (input) => ipcRenderer.invoke('folder-cover-stage', input),
		folderCoverFinalize: (input) => ipcRenderer.invoke('folder-cover-finalize', input),
		folderCoverDiscard: (input) => ipcRenderer.invoke('folder-cover-discard', input),
		folderCoverClear: (input) => ipcRenderer.invoke('folder-cover-clear', input),
		folderCoverStagingPreview: (input) => ipcRenderer.invoke('folder-cover-staging-preview', input),
		folderSyncTags: (input) => ipcRenderer.invoke('folder-sync-tags', input),
		folderAssignMany: (input) => ipcRenderer.invoke('folder-assign-many', input),
		// 嵌套文件夹树（第15阶段）
		folderMove: (input) => ipcRenderer.invoke('folder-move', input),
		folderMoveResources: (input) => ipcRenderer.invoke('folder-move-resources', input),
		folderTreeChildren: (input) => ipcRenderer.invoke('folder-tree-children', input),
		folderAncestors: (input) => ipcRenderer.invoke('folder-ancestors', input),
		folderChildCounts: (input) => ipcRenderer.invoke('folder-child-counts', input),
		folderDeletePreview: (input) => ipcRenderer.invoke('folder-delete-preview', input),
		folderTreeSearch: (input) => ipcRenderer.invoke('folder-tree-search', input),
		onFoldersChanged: (callback) => {
			const fn = (_event, data) => callback(data)
			ipcRenderer.on('folders-changed', fn)
			return () => ipcRenderer.removeListener('folders-changed', fn)
		},

	onResourceNameChanged: (callback) => {
		const listener = (_event, payload) => callback(payload)
		ipcRenderer.on('resource-name-changed', listener)
		return () => ipcRenderer.removeListener('resource-name-changed', listener)
	},

	// 收藏中心与统一收藏写入口（第12阶段）
	favoritesList: (input) => ipcRenderer.invoke('favorites-list-resources', input),
	favoriteSet: (input) => ipcRenderer.invoke('favorite-set', input),
	onResourceFavoriteChanged: (callback) => {
		const fn = (event, data) => callback(data)
		ipcRenderer.on('resource-favorite-changed', fn)
		return () => ipcRenderer.removeListener('resource-favorite-changed', fn)
	},

	// 统一分类注册表（第13阶段）
	categoryList: () => ipcRenderer.invoke('category-list'),
	categoryGet: (input) => ipcRenderer.invoke('category-get', input),
	categoryCreate: (input) => ipcRenderer.invoke('category-create', input),
	categoryUpdate: (input) => ipcRenderer.invoke('category-update', input),
	categoryReorder: (input) => ipcRenderer.invoke('category-reorder', input),
	categoryResetSystem: (input) => ipcRenderer.invoke('category-reset-system', input),
	categoryDelete: (input) => ipcRenderer.invoke('category-delete', input),
	categoryMembersAdd: (input) => ipcRenderer.invoke('category-members-add', input),
	categoryMembersRemove: (input) => ipcRenderer.invoke('category-members-remove', input),
	categoryMembersList: (input) => ipcRenderer.invoke('category-members-list', input),
	categoriesForResource: (input) => ipcRenderer.invoke('category-categories-for-resource', input),
	categoryResourceCounts: () => ipcRenderer.invoke('category-resource-counts'),
	categoryTagFacets: (input) => ipcRenderer.invoke('category-tag-facets', input),
	categoryMembersHydrate: (input) => ipcRenderer.invoke('category-members-hydrate', input),
	categoryMembersApply: (input) => ipcRenderer.invoke('category-members-apply', input),
	onCategoriesChanged: (callback) => {
		const fn = (event, data) => callback(data)
		ipcRenderer.on('categories-changed', fn)
		return () => ipcRenderer.removeListener('categories-changed', fn)
	},

		// 媒体组（第16阶段）
		mediaGroupCreate: (input) => ipcRenderer.invoke('media-group-create', input),
		mediaGroupGet: (input) => ipcRenderer.invoke('media-group-get', input),
		mediaGroupList: (input) => ipcRenderer.invoke('media-group-list', input),
		mediaGroupListUngrouped: (input) => ipcRenderer.invoke('media-group-list-ungrouped', input),
		mediaGroupAddMember: (input) => ipcRenderer.invoke('media-group-add-member', input),
		mediaGroupRemoveMember: (input) => ipcRenderer.invoke('media-group-remove-member', input),
		mediaGroupChangeRole: (input) => ipcRenderer.invoke('media-group-change-role', input),
		mediaGroupChangeMain: (input) => ipcRenderer.invoke('media-group-change-main', input),
		mediaGroupMerge: (input) => ipcRenderer.invoke('media-group-merge', input),
		mediaGroupSplit: (input) => ipcRenderer.invoke('media-group-split', input),
		mediaGroupDissolve: (input) => ipcRenderer.invoke('media-group-dissolve', input),
		mediaGroupSelectScanRoot: () => ipcRenderer.invoke('media-group-select-scan-root'),
		mediaGroupStartScan: (input) => ipcRenderer.invoke('media-group-start-scan', input),
		mediaGroupConfirmCandidates: (input) => ipcRenderer.invoke('media-group-confirm-candidates', input),
		mediaGroupStartDraftScanFromImportSource: (input) => ipcRenderer.invoke('media-group-start-draft-scan-from-import-source', input),
		mediaGroupCommitDraft: (input) => ipcRenderer.invoke('media-group-commit-draft', input),
		mediaGroupRevokeDraft: (input) => ipcRenderer.invoke('media-group-revoke-draft', input),
		mediaGroupGetByResource: (input) => ipcRenderer.invoke('media-group-get-by-resource', input),
		mediaGroupReadMembers: (input) => ipcRenderer.invoke('media-group-read-members', input),
		mediaGroupCommitSmartPackages: (input) => ipcRenderer.invoke('media-group-commit-smart-packages', input),
		mediaGroupListGallery: (input) => ipcRenderer.invoke('media-group-list-gallery', input),
		mediaGroupReadGallery: (input) => ipcRenderer.invoke('media-group-read-gallery', input),
		onMediaGroupsChanged: (callback) => {
			const fn = (_event, data) => callback(data)
			ipcRenderer.on('media-groups-changed', fn)
			return () => ipcRenderer.removeListener('media-groups-changed', fn)
		},

		// 全局搜索（第17阶段）
		searchQuery: (input) => ipcRenderer.invoke('search-query', input),
		searchTagReconcile: (input) => ipcRenderer.invoke('search-tag-reconcile', input),

		// 本地 Tag 相似推荐（第18阶段 Round 2）
		recommendQuery: (input) => ipcRenderer.invoke('recommend-query', input),

		// 文本阅读（第20阶段 Round 3，9 通道）
		createTextSession: (input) => ipcRenderer.invoke('createTextSession', input),
		closeTextSession: (input) => ipcRenderer.invoke('closeTextSession', input),
		closeTextCursor: (input) => ipcRenderer.invoke('closeTextCursor', input),
		cancelTextOperation: (input) => ipcRenderer.invoke('cancelTextOperation', input),
		readTextChunk: (input) => ipcRenderer.invoke('readTextChunk', input),
		buildTextIndex: (input) => ipcRenderer.invoke('buildTextIndex', input),
		searchText: (input) => ipcRenderer.invoke('searchText', input),
		scanTextChapters: (input) => ipcRenderer.invoke('scanTextChapters', input),
		updateNovelReadingState: (input) => ipcRenderer.invoke('updateNovelReadingState', input),
		getNovelReadingState: (input) => ipcRenderer.invoke('getNovelReadingState', input),
		databaseSnapshotCreate: () => ipcRenderer.invoke('database-snapshot-create'),
		databaseSnapshotInspect: () => ipcRenderer.invoke('database-snapshot-inspect'),
		databaseSnapshotRestore: (candidateId) => ipcRenderer.invoke('database-snapshot-restore', candidateId),
    databaseRestoreGetOutcome: () => ipcRenderer.invoke('database-restore-get-outcome'),
    databaseRestoreAcknowledgeOutcome: (identity) => ipcRenderer.invoke('database-restore-acknowledge-outcome', identity),
    onDatabaseRestoreOutcomeReady: (callback) => {
      const listener = () => callback()
      ipcRenderer.on('database-restore-outcome-ready', listener)
      return () => ipcRenderer.removeListener('database-restore-outcome-ready', listener)
    },
    resourceTrashPreview: (input) => ipcRenderer.invoke('resource-trash-preview', input),
    resourceTrashCommit: (input) => ipcRenderer.invoke('resource-trash-commit', input),
    dossiers: {
      list: (input) => ipcRenderer.invoke('dossiers:list', input),
      get: (id) => ipcRenderer.invoke('dossiers:get', id),
      create: (input) => ipcRenderer.invoke('dossiers:create', input),
      update: (id, input) => ipcRenderer.invoke('dossiers:update', id, input),
      remove: (id) => ipcRenderer.invoke('dossiers:remove', id),
      attach: (id, entities) => ipcRenderer.invoke('dossiers:attach', id, entities),
      resources: (id, input) => ipcRenderer.invoke('dossiers:resources', id, input),
      findByFacet: (dimension, canonical) => ipcRenderer.invoke('dossiers:findByFacet', dimension, canonical),
      suggestFromLibrary: () => ipcRenderer.invoke('dossiers:suggestFromLibrary'),
      draftFromResources: (entities) => ipcRenderer.invoke('dossiers:draftFromResources', entities),
    },
    facetsListSummary: (input) => ipcRenderer.invoke('facets:listSummary', input),
    facetsQueryResources: (input) => ipcRenderer.invoke('facets:queryResources', input),
    facetsReclassify: (input) => ipcRenderer.invoke('facets:reclassify', input),
    facetsPin: (input) => ipcRenderer.invoke('facets:pin', input),
		databaseSnapshotOpenLast: () => ipcRenderer.invoke('database-snapshot-open-last'),
}

if (typeof process !== 'undefined' && typeof process.env === 'object' &&
  process.env.GRM_SMOKE_TEST === '1' && process.env.GRM_ROUND23_NATIVE_WINDOW_WITNESS === '1') {
  electronApi.round23NativeWindowWitness = (challenge) => ipcRenderer.invoke('round23-native-window-witness', { challenge })
}

contextBridge.exposeInMainWorld('electronAPI', electronApi)

// Wait for process ready
ipcRenderer.on('app-ready', () => {
  console.log('Electron application is ready')
})

// App startup event
window.addEventListener('DOMContentLoaded', () => {
  console.log('Vue application loaded')
})

// Only a browser-generated drop grants the scanner access to these paths.
globalThis.addEventListener?.('drop', event => {
  if (!event.isTrusted || !event.dataTransfer) return
  const files = event.dataTransfer.files
  if (files.length === 0 || files.length > 256) return
  const paths = Array.from(files, file => webUtils.getPathForFile(file)).filter(Boolean)
  if (paths.length > 0) void ipcRenderer.invoke('import-register-native-drop', paths).catch(() => {})
}, true)
