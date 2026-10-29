const { contextBridge, ipcRenderer } = require('electron')

// Expose secure APIs to renderer process
contextBridge.exposeInMainWorld('electronAPI', {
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
  
  // ...
  
  // ...
  writeJsonFile: (filePath, data) => ipcRenderer.invoke('write-json-file', filePath, data),
  readJsonFile: (filePath) => ipcRenderer.invoke('read-json-file', filePath),
  deleteFile: (filePath) => ipcRenderer.invoke('delete-file', filePath),
  deleteDirectory: (dirPath) => ipcRenderer.invoke('delete-directory', dirPath),
  ensureDirectory: (dirPath) => ipcRenderer.invoke('ensure-directory', dirPath),
  renameFolder: (oldPath, newPath) => ipcRenderer.invoke('rename-folder', oldPath, newPath),
  
  // ...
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
  importBuildFileCandidate: (input) => ipcRenderer.invoke('import-build-file-candidate', input),
  
  // ...
  readDisguiseImages: () => ipcRenderer.invoke('read-disguise-images'),
  getAppRootPath: () => ipcRenderer.invoke('get-app-root-path'),
  
  // ...
  selectExecutableFile: () => ipcRenderer.invoke('select-executable-file'),
  detectLocaleEmulator: () => ipcRenderer.invoke('detect-locale-emulator'),
  selectImageFile: (defaultPath) => ipcRenderer.invoke('select-image-file', defaultPath),
  selectScreenshotImage: (screenshotDir) => ipcRenderer.invoke('select-screenshot-image', screenshotDir),
  selectVideoFile: () => ipcRenderer.invoke('select-video-file'),
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  // ...
  selectFileWithExtensions: (filters, defaultPath, title) => ipcRenderer.invoke('select-file-with-extensions', filters, defaultPath, title),
  listImageFiles: (folderPath) => ipcRenderer.invoke('list-image-files', folderPath),
  getFolderSize: (filePath) => ipcRenderer.invoke('get-folder-size', filePath),
  checkFileExists: (filePath) => ipcRenderer.invoke('check-file-exists', filePath),

  // 主题包只读 API（第21阶段 Round 1；数据经主进程校验、脱敏）
  themePackagesList: () => ipcRenderer.invoke('themePackages:list'),
  themePackagesGet: (themeId) => ipcRenderer.invoke('themePackages:get', themeId),

  // Wallpaper Engine 只读预留状态；此 API 不探测、不启动外部引擎
  getBackgroundProviderStatus: () => ipcRenderer.invoke('backgroundProvider:getStatus'),

  // Select file with extension filters (unified entry)
  getFileUrl: (filePath) => ipcRenderer.invoke('get-file-url', filePath),
  // ...
  readFileAsDataUrl: (filePath) => ipcRenderer.invoke('read-file-as-data-url', filePath),
  openExternal: (filePath) => ipcRenderer.invoke('open-external', filePath),
  
  // ...
  launchGame: (executablePath, gameName) => ipcRenderer.invoke('launch-game', executablePath, gameName),
  // ...
  launchGameWithLocale: (localeEmulatorPath, executablePath, gameName) => ipcRenderer.invoke('launch-game-with-locale', localeEmulatorPath, executablePath, gameName),
  // ...
  terminateGame: (executablePath) => ipcRenderer.invoke('terminate-game', executablePath),
  // ...
  getAllWindowTitlesByPID: (pid) => ipcRenderer.invoke('get-all-window-titles-by-pid', pid),
  
  // Launch game with locale emulator
  getSystemInfo: () => ipcRenderer.invoke('get-system-info'),
  
  // ...
  getDiskInfo: () => ipcRenderer.invoke('get-disk-info'),
  getDiskTypeByPath: (filePath) => ipcRenderer.invoke('get-disk-type-by-path', filePath),
  getLogicalDrivesInfo: () => ipcRenderer.invoke('get-logical-drives-info'),
  
  // ...
  getFileIcon: (filePath, size) => ipcRenderer.invoke('get-file-icon', filePath, size),
  
  // ...
  checkWinRARInstalled: () => ipcRenderer.invoke('check-winrar-installed'),
  
  // ...
  extractArchive: (archivePath, outputDir, password) => ipcRenderer.invoke('extract-archive', archivePath, outputDir, password),
  
  // Read page data from database
  testArchivePassword: (archivePath, password) => ipcRenderer.invoke('test-archive-password', archivePath, password),
  
  // ...
  compressFile: (sourcePath, archivePath) => ipcRenderer.invoke('compress-file', sourcePath, archivePath),
  
  // Save page resources (batch)
  readArchivePasswords: () => ipcRenderer.invoke('read-archive-passwords'),
  
  // ...
  writeArchivePasswords: (passwords) => ipcRenderer.invoke('write-archive-passwords', passwords),
  
  // ֪ͨ
  showNotification: (title, body) => ipcRenderer.invoke('show-notification', title, body),
  
  // ...
  takeScreenshot: (directory, format, quality, runningGameNames) => ipcRenderer.invoke('take-screenshot', directory, format, quality, runningGameNames),
  getScreenshotsDirectory: () => ipcRenderer.invoke('get-screenshots-directory'),
  setScreenshotsDirectory: () => ipcRenderer.invoke('set-screenshots-directory'),
  
  // Migrate user from JSON
  getSaveDataDirectory: () => ipcRenderer.invoke('get-save-data-directory'),
  setSaveDataDirectory: () => ipcRenderer.invoke('set-save-data-directory'),
  
  openFolder: (filePath) => ipcRenderer.invoke('open-folder', filePath),
  getAvailableWindows: () => ipcRenderer.invoke('get-available-windows'),
  getActiveWindow: () => ipcRenderer.invoke('get-active-window'),
  updateGlobalShortcut: (newKey) => ipcRenderer.invoke('update-global-shortcut', newKey),
  checkGlobalShortcutAvailable: (key) => ipcRenderer.invoke('check-global-shortcut-available', key),
  
  // ...
  selectAudioFile: () => ipcRenderer.invoke('select-audio-file'),
  
  // ...
  selectNovelFile: () => ipcRenderer.invoke('select-novel-file'),
  
  // ...
  readTextFile: (filePath) => ipcRenderer.invoke('read-text-file', filePath),
  
  // ...
  openFileFolder: (filePath) => ipcRenderer.invoke('open-file-folder', filePath),
  
  // ...
  openVideoWindow: (filePath, options) => ipcRenderer.invoke('open-video-window', filePath, options),
  
  // ...
  setAutoStart: (enabled) => ipcRenderer.invoke('set-auto-start', enabled),
  getAutoStart: () => ipcRenderer.invoke('get-auto-start'),
  
  // Extract archive
  createTray: () => ipcRenderer.invoke('create-tray'),
  destroyTray: () => ipcRenderer.invoke('destroy-tray'),
  setTrayTooltip: (tooltip) => ipcRenderer.invoke('set-tray-tooltip', tooltip),
  setTrayContextMenu: (menuTemplate) => ipcRenderer.invoke('set-tray-context-menu', menuTemplate),
  minimizeToTray: () => ipcRenderer.invoke('minimize-to-tray'),
  restoreFromTray: () => ipcRenderer.invoke('restore-from-tray'),
  setMinimizeToTray: (enabled) => ipcRenderer.invoke('set-minimize-to-tray', enabled),
  getMinimizeToTray: () => ipcRenderer.invoke('get-minimize-to-tray'),
  
  // ...
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  quitAndInstall: () => ipcRenderer.invoke('quit-and-install'),
  
  // ...
  onMenuAction: (callback) => ipcRenderer.on('menu-action', callback),
  onAppUpdate: (callback) => ipcRenderer.on('app-update', callback),
  onGameProcessEnded: (callback) => ipcRenderer.on('game-process-ended', callback),
  onGlobalScreenshotTrigger: (callback) => ipcRenderer.on('global-screenshot-trigger', callback),
  onFlashPlayerError: (callback) => ipcRenderer.on('flash-player-error', callback),
  
  // ...
  removeGlobalScreenshotListener: () => ipcRenderer.removeAllListeners('global-screenshot-trigger'),
  removeFlashPlayerErrorListener: () => ipcRenderer.removeAllListeners('flash-player-error'),
  removeAllListeners: (channel) => ipcRenderer.removeAllListeners(channel),
  
  // ...
  onUpdateChecking: (callback) => ipcRenderer.on('update-checking', callback),
  onUpdateAvailable: (callback) => ipcRenderer.on('update-available', callback),
  onUpdateNotAvailable: (callback) => ipcRenderer.on('update-not-available', callback),
  onUpdateError: (callback) => ipcRenderer.on('update-error', callback),
  
  // ...
  setSafetyKey: (enabled, url) => ipcRenderer.invoke('set-safety-key', enabled, url),
  onSafetyKeyTriggered: (callback) => {
    const fn = () => callback()
    ipcRenderer.on('safety-key-triggered', fn)
    return () => ipcRenderer.removeListener('safety-key-triggered', fn)
  },
  
  // ...
  backupSaveDataDirectory: (saveDataDir, maxBackups) => ipcRenderer.invoke('backup-save-data-directory', saveDataDir, maxBackups),
  
  // ...
  showPetWindow: () => ipcRenderer.invoke('show-pet-window'),
  hidePetWindow: () => ipcRenderer.invoke('hide-pet-window'),
  togglePetWindow: () => ipcRenderer.invoke('toggle-pet-window'),
  isPetWindowVisible: () => ipcRenderer.invoke('is-pet-window-visible'),
  getPetWindowPosition: () => ipcRenderer.invoke('get-pet-window-position'),
  movePetWindow: (x, y) => ipcRenderer.invoke('move-pet-window', x, y),
  resizePetWindow: (width, height) => ipcRenderer.invoke('resize-pet-window', width, height),
  getPetAffection: () => ipcRenderer.invoke('get-pet-affection'),
  savePetAffection: (affection) => ipcRenderer.invoke('save-pet-affection', affection),
  getPetData: () => ipcRenderer.invoke('get-pet-data'),
  savePetData: (data) => ipcRenderer.invoke('save-pet-data', data),
  // ...
  setPetWindowZoom: (zoomLevel) => ipcRenderer.invoke('set-pet-window-zoom', zoomLevel),
  getPetWindowZoom: () => ipcRenderer.invoke('get-pet-window-zoom'),
  adjustPetWindowZoom: (delta) => ipcRenderer.invoke('adjust-pet-window-zoom', delta),
  
  // ...
  tabCreate: (options) => ipcRenderer.invoke('tab-create', options),
  tabClose: (tabId) => ipcRenderer.invoke('tab-close', { tabId }),
  tabActivate: (tabId) => ipcRenderer.invoke('tab-activate', { tabId }),
  tabGetAll: () => ipcRenderer.invoke('tab-get-all'),
  tabNavigate: (tabId, url) => ipcRenderer.invoke('tab-navigate', { tabId, url }),
  
  // ...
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

    // ...
    listStorageVolumes: () => ipcRenderer.invoke('list-storage-volumes'),
    getStorageInfoForPath: (filePath) => ipcRenderer.invoke('get-storage-info-for-path', filePath),

	    // StorageBinding (Phase 5)
	    createStorageBinding: (filePath) => ipcRenderer.invoke('create-storage-binding', filePath),
	    resolveResourcePath: (storageBinding, originalPath, isWebsite) => ipcRenderer.invoke('resolve-resource-path', storageBinding, originalPath, isWebsite),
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
		databaseSnapshotOpenLast: () => ipcRenderer.invoke('database-snapshot-open-last'),

})

// Cover management
ipcRenderer.on('app-ready', () => {
  // ...
})

// Pet functionality
window.addEventListener('DOMContentLoaded', () => {
  // ...
})
