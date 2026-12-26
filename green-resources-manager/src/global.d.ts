declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<{}, {}, any>
  export default component
}

// Vite ?url 导入：将模块作为 URL 引入
declare module 'pdfjs-dist/build/pdf.worker.min.mjs?url' {
  const src: string
  export default src
}

// 导入文件选择过滤器类�?
import type { FileSelectFilter } from './class/game'
import type { StorageBinding, CreateBindingResult, ResolveResult, RebindResult, BindToResourceResult } from './types/storageBinding'
import type { GameLaunchConfig } from './types/gameLaunchConfig'
import type { GameLaunchToolAdapterId } from './types/gameLaunchTools'
import type {
  GameSessionLaunchInput,
  GameSessionLaunchResult,
  GameSessionCandidatesInput,
  GameSessionCandidatesResult,
  GameSessionCandidateBindingInput,
  GameSessionBindingCancelInput,
  GameSessionBindingOperationResult,
  GameSessionSnapshot,
  GameSessionSyncInput,
  GameSessionSyncResult,
  GameSessionTerminateInput,
  GameSessionOperationResult,
} from './types/gameSession'
import type { AddMediaBookmarkInput, MediaBookmark, MediaBookmarkIdentity, MediaBookmarkResult, MediaCoverUpdated } from './types/mediaBookmark'
import type { BackgroundProviderStatusResult } from './types/backgroundProvider'
import type { LanMobileStatusResult } from './types/lanMobile'
import type {
  PlaybackBeginResult,
  PlaybackOperationResult,
  PlaybackProgressIdentity,
  PlaybackProgressUpdate,
  PlaybackReadResult,
} from './types/playbackProgress'
import type {
  OpenResourceWithIpcResult,
  OpenResourceWithRequest,
  ResourceOpenWithOptionsIpcResult,
  ResourceOpenWithOptionsRequest,
} from './types/resourceOpenWith'
import type { GetResourcePreviewInput, GetResourcePreviewResult } from './types/resourcePreview'
import type { ImportScanOptions, ImportCandidate, ImportScanResult, ImportScanError, ImportWarning, ImportSourceSelectionResult, ImportSelectedSourcesInput, ImportSelectedSourcesResult, SqliteBatchResourcePageEntry, SqliteBatchAddResourcesToPagesResult, DraftScanResult, GroupCommitResult, ConfirmDraftGroup, SmartPackageCommitInput, SmartPackageCommitResult } from './types/batch-import'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryMemberRef,
  CategoryMembersListInput,
  CategoryMembersListResult,
  CategoryCreateInput,
  CategoryUpdateInput,
  CategoryReorderInput,
  CategoriesChangedPayload,
  CategoryCountsResult,
  CategoryTagFacetsResult,
  CategoryMembersHydrateResult,
  CategoryMembersApplyInput,
  CategoryMembersApplyResult,
  CategoryGetResult,
  CategoryDeleteResult,
} from './types/category'
import type {
  MediaGroupData,
  GroupCandidateData,
  MediaGroupConfirmCandidate,
  MediaGroupReadMembersInput,
  MediaGroupReadMembersResult,
  MediaGroupGalleryListInput,
  MediaGroupGalleryListResult,
  MediaGroupGalleryReadInput,
  MediaGroupGalleryReadResult,
} from './types/MediaGroup'
import type {
  SearchQuery,
  SearchResult,
  SearchTagReconcileInput,
  SearchTagReconcileResult,
} from './types/search'
import type {
  RecommendationQueryInput,
  RecommendationResult,
} from './types/recommendation'
import type {
  FacetListResult, FacetMaskedResourceItem, FacetMutationResult, FacetPinInput, FacetReclassifyInput, FacetResourceItem,
  FacetResourceQuery, FacetSummaryInput, FacetSummaryItem,
} from './types/facets'
import type { DossierApi } from './types/dossiers'
import type {
  ResourceActivity,
  ActivityAddInput,
  ActivityQueryFilter,
} from './types/resourceActivity'
import type {
  DatabaseSnapshotCreateResult,
  DatabaseSnapshotInspectResult,
  DatabaseSnapshotOpenLastResult,
  DatabaseSnapshotRestoreResult,
  DatabaseRestoreOutcomeIdentity,
  DatabaseRestoreGetOutcomeResult,
  DatabaseRestoreAcknowledgeOutcomeResult,
} from './types/databaseSnapshot'
import type {
  FolderRouteFailureCode,
  FolderRoutePhase,
  FolderTabOpenInput,
  WorkspaceAction,
  WorkspaceTabProjection,
  WorkspaceTabStateSnapshot,
} from './types/workspace-tab'

// 主题包 IPC 契约（第21阶段 Round 1，与 electron/ipc/theme-package-handlers.js 一致）
// 公开错误码固定枚举：theme.invalid / theme.missing / theme.tooLarge / theme.unsafe
type ThemePackagePublicError =
  | 'theme.invalid'
  | 'theme.missing'
  | 'theme.tooLarge'
  | 'theme.unsafe'

interface ThemePackageBackgroundSummary {
  source: 'theme'
  path: string
  fit?: string
  fixed?: boolean
  blur?: number
  overlayOpacity?: number
}

interface ThemePackageSummary {
  id: string
  name: string
  base: 'light' | 'dark'
  colors?: Record<string, string>
  radius?: string
  shadow?: string
  density?: string
  fontScale?: number
  iconPack?: string
  covers?: Record<string, string>
  background?: ThemePackageBackgroundSummary
  fileCount: number
  totalSize: number
  oversizedRefs?: string[]
}

interface ThemePackagesListResponse {
  ok: boolean
  themes?: ThemePackageSummary[]
  error?: ThemePackagePublicError
}

interface ThemePackagesGetResponse {
  ok: boolean
  theme?: ThemePackageSummary
  error?: ThemePackagePublicError
}

// 存储卷信息类型（�?阶段�?
interface VolumeInfo {
  driveLetter: string | null
  driveLetters: string[]
  volumeId: string | null
  volumeSerial: string | null
  volumeLabel: string | null
  busType: string | null
  mediaType: string | null
  friendlyName: string | null
  fileSystem: string | null
  capacity: number | null
  freeSpace: number | null
  isReady: boolean
  stableId: string | null
  identitySource: 'volume-guid' | 'volume-serial' | 'none'
  identityReliable: boolean
}

// Electron API 类型声明
declare global {
  interface GameProcessEndedEventPayload {
    pid: number | null
    playTime: number
    executablePath: string
  }

  interface Window {
    electronAPI?: import('./types/coverStudio').CoverStudioAPI & import('./composables/useLibraryReview').LibraryReviewBridge & {
      // 应用信息
      getAppVersion: () => Promise<string>
      getSystemInfo: () => Promise<any>

      // 检�?WinRAR 是否已安�?
      checkWinRARInstalled: () => Promise<{ success: boolean; installed: boolean; path?: string | null; executable?: string | null; error?: string }>

      // 解压压缩包文�?
      extractArchive: (archivePath: string, outputDir: string, password?: string | null) => Promise<{ success: boolean; code?: string; outputDir?: string; outputPath?: string; message?: string; error?: string; requiresPassword?: boolean; exitCode?: number | null; signal?: string | null; partialOutput?: string }>
      testArchivePassword: (archivePath: string, password?: string | null) => Promise<{ success: boolean; code?: string; passwordCorrect?: boolean; requiresPassword?: boolean; message?: string; error?: string; exitCode?: number | null; signal?: string | null }>

      // 压缩文件或文件夹
      compressFile: (sourcePath: string, archivePath: string) => Promise<{ success: boolean; code?: string; archivePath?: string; outputPath?: string; message?: string; error?: string; exitCode?: number | null; signal?: string | null; partialOutput?: string; warning?: string }>
      readArchivePasswords: (options?: { createIfMissing?: boolean }) => Promise<{ success: boolean; passwords?: string[]; filePath?: string; fileCreated?: boolean; error?: string }>
      writeArchivePasswords: (passwords: string[] | string) => Promise<{ success: boolean; filePath?: string; error?: string }>

      // 窗口控制
      minimizeWindow: () => Promise<any>
      maximizeWindow: () => Promise<any>
      closeWindow: () => Promise<any>
      onAppExitRequest: (callback: (request: { attemptId: string; phase: 'prepare' | 'abort'; code?: string; purpose?: 'restore' }) => void) => () => void
      respondAppExit: (response: { attemptId: string; phase: 'prepare'; ok: boolean; code?: string }) => Promise<{ ok: boolean; code?: string }>
      cancelAppExit?: () => Promise<{ ok: boolean; code?: string }>
      requestAppExit: () => Promise<{ ok: boolean; code?: string }>

      // 窗口内容控制
      reloadWindow: () => Promise<void>
      forceReloadWindow: () => Promise<void>
      toggleDevTools: () => Promise<void>
      setFullscreen: (fullscreen: boolean) => Promise<void>
      toggleFullscreen: () => Promise<void>

      // 缩放控制
      setZoomLevel: (zoomLevel: number) => Promise<void>
      getZoomLevel: () => Promise<number>
      zoomIn: () => Promise<void>
      zoomOut: () => Promise<void>
      resetZoom: () => Promise<void>
      onAppZoomChanged: (callback: (data: { zoomLevel: number }) => void) => () => void

      // 主窗口标签投影：仅主进程 -> renderer；旧 tab API 保持兼容
      tabCreate: (options?: { url?: string | null; title?: string }) => Promise<{ success: boolean; tabId?: string; error?: string }>
      tabClose: (tabId: string) => Promise<{ success: boolean; closed?: boolean; activeTabId?: string; error?: string }>
      tabActivate: (tabId: string) => Promise<{ success: boolean; opId?: number; error?: string }>
      tabGetAll: () => Promise<{ success: boolean; tabs: WorkspaceTabProjection['tabs']; activeTabId?: string; pendingTabId?: string | null; activeSurfaceStatus?: WorkspaceTabProjection['activeSurfaceStatus']; revision?: number; opId?: number; error?: string }>
      tabNavigate: (tabId: string, url: string) => Promise<{ success: boolean; error?: string }>
      openFolderInTab: (input: FolderTabOpenInput) => Promise<{ success: boolean; tabId?: string; opId?: number; error?: string }>
      captureFolderTabState: (input: { tabId: string; state: WorkspaceTabStateSnapshot }) => Promise<{ success: boolean; tabId?: string; error?: string }>
      navigateFolderTab: (input: { tabId: string; folderId: string; pageId: string }) => Promise<{ success: boolean; tabId?: string; opId?: number; error?: string }>
      folderTabRouteReady: (input: { tabId: string; opId: number; phase: FolderRoutePhase; routeKey: `${string}:${string}` }) => Promise<{ success: boolean; tabId?: string; opId?: number; error?: string }>
      folderTabRouteFailed: (input: { tabId: string; opId: number; phase: FolderRoutePhase; code: FolderRouteFailureCode }) => Promise<{ success: boolean; rolledBack?: boolean; error?: string }>
      onTabLoaded: (callback: (data: { tabId: string; url: string | null }) => void) => () => void
      onTabClosed: (callback: (data: { tabId: string }) => void) => () => void
      onTabActivated: (callback: (data: { tabId: string }) => void) => () => void
      onTabTitleUpdated: (callback: (data: { tabId: string; title: string }) => void) => () => void
      onTabStateChanged: (callback: (data: WorkspaceTabProjection) => void) => () => void
      onTabAction: (callback: (data: WorkspaceAction) => void) => () => void

      // 文件操作
      selectExecutableFile: () => Promise<string | null>
      detectLocaleEmulator: () => Promise<string | null>
      selectImageFile: (defaultPath?: string) => Promise<string | null>
      selectScreenshotImage: (screenshotDir?: string) => Promise<string | null>
      selectVideoFile: () => Promise<string | null>
      selectAudioFile: () => Promise<string | null>
      selectNovelFile: () => Promise<string | null>
      selectFolder: () => Promise<{ success: boolean; path?: string; error?: string }>
      // 根据过滤器数组选择文件（统一入口�?
      selectFileWithExtensions: (filters?: FileSelectFilter[], defaultPath?: string | null, title?: string) => Promise<string | null>

      // 文件系统操作
      checkFileExists: (filePath: string) => Promise<{ success: boolean; exists?: boolean; error?: string }>
      checkFilesExist?: (filePaths: string[]) => Promise<{ success: boolean; results?: (boolean | null)[] }>
      ensureDirectory: (dirPath: string) => Promise<{ success: boolean; error?: string }>
      getFolderSize: (filePath: string) => Promise<{ success: boolean; size?: number; error?: string }>
      openFileFolder: (filePath: string) => Promise<{ success: boolean; folderPath?: string; error?: string }>
      openFolder: (filePath: string) => Promise<{ success: boolean; error?: string }>
      renameFolder: (oldPath: string, newPath: string) => Promise<{ success: boolean; error?: string }>
      openExternal: (urlOrPath: string) => Promise<{ success: boolean; error?: string }>
      getResourceOpenWithOptions: (request: ResourceOpenWithOptionsRequest) => Promise<ResourceOpenWithOptionsIpcResult>
      openResourceWith: (request: OpenResourceWithRequest) => Promise<OpenResourceWithIpcResult>
      getFileIcon: (filePath: string, size?: number) => Promise<{ success: boolean; icon?: string; error?: string }>
      getResourcePreview?: (input: GetResourcePreviewInput) => Promise<GetResourcePreviewResult>
      getResourcePreviewsBatch?: (inputs: GetResourcePreviewInput[]) => Promise<GetResourcePreviewResult[]>

      // Resource recycle bin; callers handle the optional bridge on older preload versions.
      resourceTrashPreview?: (input: { resourceRef: { resourceType: string; resourceId: string } }) => Promise<
        | {
            ok: true
            targetKind?: 'file'
            previewToken: string
            targetPath: string
            volume: { driveLetter: string; label: string; fileSystem: string }
            count: 1
            sizeBytes: number
            expiresAt: number
          }
        | {
            ok: true
            targetKind: 'directory'
            fileCount: number
            previewToken: string
            targetPath: string
            volume: { driveLetter: string; label: string; fileSystem: string }
            count: 1
            sizeBytes: number
            expiresAt: number
          }
        | { ok: false; code: string }
      >
      resourceTrashCommit?: (input: { previewToken: string }) => Promise<
        | {
            ok: true
            targetKind?: 'file'
            targetPath: string
            volume: { driveLetter: string; label: string; fileSystem: string }
            count: 1
            sizeBytes: number
          }
        | {
            ok: true
            targetKind: 'directory'
            fileCount: number
            targetPath: string
            volume: { driveLetter: string; label: string; fileSystem: string }
            count: 1
            sizeBytes: number
          }
        | { ok: false; code: string }
      >

      // JSON 文件操作
      writeJsonFile: (filePath: string, data: any) => Promise<{ success: boolean; error?: string }>
      readJsonFile: (filePath: string) => Promise<{ success: boolean; data?: any; error?: string }>
      // 备份整个存档目录
      backupSaveDataDirectory: (saveDataDir: string, maxBackups?: number) => Promise<{ success: boolean; backupPath?: string; backupNumber?: number; copiedFiles?: number; copiedFolders?: number; error?: string }>
      deleteFile: (filePath: string) => Promise<{ success: boolean; error?: string }>
      deleteDirectory: (dirPath: string) => Promise<{ success: boolean; error?: string }>

      // 主题包只读 API（第21阶段 Round 1；数据经主进程校验、脱敏，绝不包含绝对路径）
      themePackagesList: () => Promise<ThemePackagesListResponse>
      themePackagesGet: (themeId: string) => Promise<ThemePackagesGetResponse>

      // Wallpaper Engine 只读预留状态（默认关闭，不代表已安装、已连接或正在播放）
      getBackgroundProviderStatus: () => Promise<BackgroundProviderStatusResult>

      getLanMobileStatus?: () => Promise<LanMobileStatusResult>
      startLanMobile?: (input: { address: string }) => Promise<LanMobileStatusResult>
      stopLanMobile?: () => Promise<LanMobileStatusResult>
      renewLanMobileCode?: () => Promise<LanMobileStatusResult>

      // Optional cross-device playback progress. The video window is bound to
      // its verified resource by the main process and calls beginPlayback()
      // without an identity; the main renderer supplies the audio identity.
      readPlayback?: (identity?: PlaybackProgressIdentity) => Promise<PlaybackReadResult>
      beginPlayback?: (identity?: PlaybackProgressIdentity & { audioSourcePath?: string }) => Promise<PlaybackBeginResult>
      readAudioSidecar?: (leaseToken: string) => Promise<{ status: 'ready' | 'unavailable'; rows?: Array<{ time: number | null; text: string }> }>
      updatePlayback?: (input: PlaybackProgressUpdate) => Promise<PlaybackOperationResult>
      closePlayback?: (input: { lease: string; finalSample?: PlaybackProgressUpdate }) => Promise<PlaybackOperationResult>
      saveMangaReading?: (input: {
        resourceId: string; sourcePageId: string; sourcePath: string; currentPage?: number; visitedAt?: string
      }) => Promise<MediaBookmarkResult<{ visitedSessions?: string[] }>>
      listMediaBookmarks?: (input: MediaBookmarkIdentity) => Promise<MediaBookmarkResult<{ bookmarks: MediaBookmark[] }>>
      addMediaBookmark?: (input: AddMediaBookmarkInput) => Promise<MediaBookmarkResult<{ bookmark: MediaBookmark }>>
      updateMediaBookmark?: (input: MediaBookmarkIdentity & { id: string; label?: string; note?: string | null }) => Promise<MediaBookmarkResult<{ bookmark: MediaBookmark }>>
      deleteMediaBookmark?: (input: MediaBookmarkIdentity & { id: string }) => Promise<MediaBookmarkResult>
      setMangaPageCover?: (input: { resourceId: string; pageIndex: number; pageName: string }) => Promise<MediaBookmarkResult<{ coverPath: string }>>
      openVideoBookmark?: (input: { resourceId: string; id: string; themePack?: 'a' | 'b' | 'd'; colorScheme?: 'light' | 'dark' }) => Promise<MediaBookmarkResult>
      onMediaCoverUpdated?: (callback: (data: MediaCoverUpdated) => void) => () => void
      onVideoPlaybackCloseRequested?: (callback: () => void | Promise<void>) => () => void
      videoPlaybackCloseReady?: () => Promise<PlaybackOperationResult>

      // 文件读写
      writeFile: (filePath: string, buffer: Buffer) => Promise<{ success: boolean; error?: string }>
      saveThumbnail: (filePath: string, dataUrl: string) => Promise<{ success: boolean; error?: string }>
      getFileStats: (filePath: string) => Promise<{ success: boolean; size?: number; isFile?: boolean; isDirectory?: boolean; mtime?: Date; ctime?: Date; atime?: Date; birthtime?: Date; error?: string }>
      getPathForFile: (file: File) => string
      listFiles: (dirPath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>
      searchMatchingFiles: (rootDir: string, extensions: string[]) => Promise<{ success: boolean; files?: string[]; error?: string }>
      // 异步导入候选扫描器（第6阶段�?
      scanImportCandidates: (options: ImportScanOptions) => Promise<ImportScanResult | ImportScanError>
      // 受信批量导入源（23B-02）：只回传 opaque token，不回传路径
      importSelectFolderSource: (input: { pageId: string; pageResourceType: string }) => Promise<ImportSourceSelectionResult>
      importSelectFileSource: (input: { pageId: string; pageResourceType: string }) => Promise<ImportSourceSelectionResult>
      importSourceRelease: (input: { sourceToken: string }) => Promise<{ ok: true } | { ok: false; code: string }>
      importScanFolderSource: (input: { sourceToken: string }) => Promise<ImportScanResult | ImportScanError>
      importScanSelectedSources: (input: ImportSelectedSourcesInput) => Promise<ImportSelectedSourcesResult>
      importCancelSelectedScan: (operationId: number) => Promise<boolean>
      importListRecentSources: () => Promise<Array<{ id: string; label: string; lastScannedAt: number }>>
      importRecordRecentSources: (scanProof: string, resources: Array<{ resourceType: string; resourceId: string }>) => Promise<boolean>
      importDiscardRecentSourceProof: (scanProof: string) => Promise<boolean>
      importGetPreferredMode: () => Promise<string | null>
      importSetPreferredMode: (mode: string) => Promise<boolean>
      onImportScanProgress: (callback: (payload: { operationId: number; discovered: number; countsByType: Record<string, number> }) => void) => () => void
      importBuildFileCandidate: (input: { sourceToken: string }) => Promise<{ success: true; candidate: ImportCandidate } | { success: false; code: string; message: string }>
      listImageFiles: (folderPath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>
      listImageFilesInArchive: (archivePath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>

      // 文件URL处理
      getFileUrl: (filePath: string) => Promise<{ success: boolean; url?: string; error?: string }>
      readFileAsDataUrl: (filePath: string) => Promise<string | null>
      readPdfFileBytes: (filePath: string) => Promise<ArrayBuffer | null>

      // 文本文件操作
      readTextFile: (filePath: string) => Promise<{ success: boolean; content?: string; fileSize?: number; wordCount?: number; encoding?: string; error?: string }>

      // 游戏启动
        launchGame: (executablePath: string, gameName?: string, launchConfig?: GameLaunchConfig | null) => Promise<{ success: boolean; pid?: number; windowTitles?: string[]; error?: string; launchKind?: 'engine' | 'custom'; adapterId?: GameLaunchToolAdapterId }>
      terminateGame: (executablePath: string, gameName?: string) => Promise<{ success: boolean; pid?: number | null; playTime?: number; error?: string }>
      // 使用转区工具启动游戏（LEProc -run�?
      launchGameWithLocale: (localeEmulatorPath: string, executablePath: string, gameName?: string) => Promise<{ success: boolean; pid?: number; windowTitles?: string[]; error?: string }>
      launchGameSession: (input: GameSessionLaunchInput) => Promise<GameSessionLaunchResult>
      terminateGameSession: (input: GameSessionTerminateInput) => Promise<GameSessionOperationResult>
      syncGameSessions: (input: GameSessionSyncInput) => Promise<GameSessionSyncResult>
      listGameSessionCandidates: (input: GameSessionCandidatesInput) => Promise<GameSessionCandidatesResult>
      bindGameSessionCandidate: (input: GameSessionCandidateBindingInput) => Promise<GameSessionBindingOperationResult>
      cancelGameSessionBinding: (input: GameSessionBindingCancelInput) => Promise<GameSessionBindingOperationResult>
      // 通过 PID 获取所有窗口标�?
      getAllWindowTitlesByPID: (pid: number) => Promise<{ success: boolean; windowTitles?: string[]; error?: string }>

      // 系统功能
      showNotification: (title: string, body: string) => Promise<void>
      takeScreenshot: (directory?: string, format?: string, quality?: number, runningGamesInfo?: Record<string, { id: string; pid: number; windowTitles?: string[]; gameName?: string | null; startTime?: number }>) => Promise<{ success: boolean; filepath?: string; filename?: string; windowName?: string; gameFolder?: string; screenshotsDir?: string; matchedGame?: string | null; gameId?: string | null; error?: string }>
      updateGlobalShortcut: (newKey: string) => Promise<{ success: boolean; key?: string; error?: string }>
      checkGlobalShortcutAvailable: (key: string) => Promise<{ success: boolean; available?: boolean; error?: string }>

      // 截图目录管理
      getScreenshotsDirectory: () => Promise<string>
      setScreenshotsDirectory: () => Promise<string | null>

      // 存档目录管理
      getSaveDataDirectory: {
        (): Promise<string>
        (mode: 'initialization'): Promise<string | null>
      }
      setSaveDataDirectory: () => Promise<{ success: boolean; directory?: string; message?: string; copiedFiles?: number; error?: string } | null>

      // 窗口管理
      getAvailableWindows: () => Promise<{ success: boolean; windows?: Array<{ id: string; name: string; thumbnail: string }>; error?: string }>
      getActiveWindow: () => Promise<{ success: boolean; window?: { id: string; name: string; thumbnail: string }; error?: string }>

      // 视频播放
      openVideoWindow: (filePath: string, options?: any) => Promise<{ success: boolean; error?: string }>

      // 开机自�?
      setAutoStart: (enabled: boolean) => Promise<{ success: boolean; enabled?: boolean; error?: string }>
      getAutoStart: () => Promise<{ success: boolean; enabled?: boolean; error?: string }>

      // 系统托盘
      createTray: () => Promise<{ success: boolean; message?: string; error?: string }>
      destroyTray: () => Promise<{ success: boolean; message?: string; error?: string }>
      setTrayTooltip: (tooltip: string) => Promise<{ success: boolean; message?: string; error?: string }>
      setTrayContextMenu: (menuTemplate: any) => Promise<{ success: boolean; message?: string; error?: string }>
      minimizeToTray: () => Promise<{ success: boolean; message?: string; error?: string }>
      restoreFromTray: () => Promise<{ success: boolean; message?: string; error?: string }>
      setMinimizeToTray: (enabled: boolean) => Promise<{ success: boolean; enabled?: boolean; error?: string }>
      getMinimizeToTray: () => Promise<{ success: boolean; enabled?: boolean; error?: string }>

      // 自动更新
      checkForUpdates: () => Promise<{ success: boolean; message?: string; error?: string }>
      quitAndInstall: () => Promise<{ success: boolean; error?: string }>

      // 事件监听
      onMenuAction: (callback: (event: any, data: any) => void) => void
      onAppUpdate: (callback: (event: any, data: any) => void) => void
      onGameProcessEnded: (callback: (event: unknown, data: GameProcessEndedEventPayload) => void) => (() => void)
      onGameSessionChanged: (callback: (event: unknown, data: GameSessionSnapshot) => void) => (() => void)
      onGlobalScreenshotTrigger: (callback: () => void) => void
      onUpdateChecking: (callback: () => void) => void
      onUpdateAvailable: (callback: (event: any, data: any) => void) => void
      onUpdateNotAvailable: (callback: (event: any, data: any) => void) => void
      onUpdateError: (callback: (event: any, data: any) => void) => void

      // 移除事件监听�?
      removeGlobalScreenshotListener: () => void
      removeAllListeners: (channel: string) => void

      // 安全键（主进程全局快捷键）
      setSafetyKey: (
        enabled: boolean,
        url: string,
        shortcut?: string
      ) => Promise<{
        success: boolean
        error?: string
      }>

      onSafetyKeyTriggered: (
        callback: () => void
      ) => () => void

      // 桌宠功能
      showPetWindow: () => Promise<{ success: boolean }>
      hidePetWindow: () => Promise<{ success: boolean }>
      togglePetWindow: () => Promise<{ success: boolean; visible?: boolean }>
      isPetWindowVisible: () => Promise<{ visible: boolean }>
      getPetWindowPosition: () => Promise<{ success: boolean; x?: number; y?: number; error?: string }>
      movePetWindow: (x: number, y: number) => Promise<{ success: boolean; error?: string }>
      resizePetWindow: (width: number, height: number) => Promise<{ success: boolean; error?: string }>
      // 桌宠窗口缩放
      setPetWindowZoom: (zoomLevel: number) => Promise<{ success: boolean; zoomLevel?: number; error?: string }>
      getPetWindowZoom: () => Promise<{ success: boolean; zoomLevel?: number; error?: string }>
      adjustPetWindowZoom: (delta: number) => Promise<{ success: boolean; zoomLevel?: number; error?: string }>

      // SQLite 数据库操�?
      sqliteGetAllTablesData: () => Promise<{ ok: boolean; tables?: Array<{ tableName: string; rows: Array<any> }>; message?: string }>
      sqliteGetPageData: (pageId: string) => Promise<{ ok: boolean; data?: Array<any>; message?: string }>
      sqliteDeleteResource: (tableName: string, resourceId: string) => Promise<{ ok: boolean; message?: string }>
      sqliteSaveResource: (resourceType: string, resource: any, guard?: import('./types/resourceEdit').ResourceSaveGuard) => Promise<import('./types/resourceEdit').ResourceSaveResult>
      /** String keeps association-only behavior; a candidate creates its row and page link atomically. */
      sqliteAddResourceToPage: (pageId: string, resourceType: string, resourceIdOrCandidate: string | ({ id: string; resourceType: string } & Record<string, any>)) => Promise<{ ok: boolean; message?: string }>
      sqliteBatchAddResourcesToPages: (entries: SqliteBatchResourcePageEntry[]) => Promise<SqliteBatchAddResourcesToPagesResult>
      sqliteSavePageResources: (pageId: string, resources: Array<any>) => Promise<{ ok: boolean; message?: string }>
      onAppearanceCommitted: (callback: () => void) => () => void
      sqliteGetSettings: () => Promise<{ ok: boolean; settings?: any; timestamp?: string; version?: string; message?: string }>
      sqliteSaveSettings: (settings: any) => Promise<{ ok: boolean; message?: string }>
      sqliteGetUser: () => Promise<{ ok: boolean; user?: any; timestamp?: string; version?: string; message?: string; code?: string }>
      sqliteSaveUser: (user: any) => Promise<{ ok: boolean; message?: string }>
      databaseSnapshotCreate?: () => Promise<DatabaseSnapshotCreateResult>
      databaseSnapshotInspect?: () => Promise<DatabaseSnapshotInspectResult>
      databaseSnapshotOpenLast?: () => Promise<DatabaseSnapshotOpenLastResult>
      databaseSnapshotRestore?: (candidateId: string) => Promise<DatabaseSnapshotRestoreResult>
      databaseRestoreGetOutcome?: () => Promise<DatabaseRestoreGetOutcomeResult>
      databaseRestoreAcknowledgeOutcome?: (identity: DatabaseRestoreOutcomeIdentity) => Promise<DatabaseRestoreAcknowledgeOutcomeResult>
      onDatabaseRestoreOutcomeReady?: (callback: () => void) => () => void

	      // 资源文件夹操作（�?阶段�?
	      folderCreate: (input: { pageId: string; resourceType: string; sourceOpId: string; folder: { name: string; description?: string; tags?: string[]; metadata?: Record<string, unknown>; physicalFolderPath?: string; storageBinding?: import('./types/storageBinding').StorageBinding | null; defaultOpenMode?: 'expand' | 'window'; parentFolderId?: string | null } }) => Promise<{ ok: boolean; data?: any; code?: string; message?: string }>
	      folderUpdate: (input: { folderId: string; updates: { name?: string; description?: string; tags?: string[]; metadata?: Record<string, unknown>; physicalFolderPath?: string; storageBinding?: import('./types/storageBinding').StorageBinding | null; defaultOpenMode?: 'expand' | 'window' }; sourceOpId: string }) => Promise<{ ok: boolean; data?: any; code?: string; message?: string }>
	      folderGet: (input: { folderId: string }) => Promise<{ ok: boolean; data?: any; code?: string; message?: string }>
	      folderList: (input: { pageId: string; resourceType: string | string[] }) => Promise<{ ok: boolean; data?: any[]; code?: string; message?: string }>
	      folderDelete: (input: { folderId: string; strategy?: 'promote' | 'purge-records'; previewToken?: string; sourceOpId: string }) => Promise<{ ok: boolean; deletedFolders?: number; deletedResources?: number; code?: string; message?: string }>
	      folderAssign: (input: { resourceId: string; resourceType: string; folderId: string; sourceOpId: string }) => Promise<{ ok: boolean; code?: string; message?: string }>
	      folderUnassign: (input: { resourceId: string; resourceType: string; sourceOpId: string }) => Promise<{ ok: boolean; code?: string; message?: string }>
	      folderChildren: (input: { folderId: string }) => Promise<{ ok: boolean; data?: any[]; code?: string; message?: string }>
	      // Phase 15: Nested folder tree
	      folderMove: (input: { folderId: string; targetParentFolderId: string | null; expectedOldParentFolderId: string | null; sourceOpId: string }) => Promise<{ ok: boolean; code?: string; message?: string }>
	      folderMoveResources: (input: { items: Array<{ resourceType: string; resourceId: string; expectedOldParentFolderId: string | null }>; targetFolderId: string | null; sourceOpId: string }) => Promise<{ ok: boolean; movedCount?: number; failedResourceId?: string; code?: string; message?: string }>
	      folderTreeChildren: (input: { pageId: string; parentFolderId: string | null }) => Promise<{ ok: boolean; data?: Array<{ id: string; pageId: string; resourceType: string; name: string; parentFolderId: string | null; recovered?: boolean }>; code?: string; message?: string }>
	      folderAncestors: (input: { folderId: string }) => Promise<{ ok: boolean; data?: Array<{ id: string; name: string; pageId: string; parentFolderId: string | null; recovered?: boolean }>; code?: string; message?: string }>
	      folderChildCounts: (input: { pageId: string; folderIds: string[] }) => Promise<{ ok: boolean; data?: Record<string, { folders: number; resources: number }>; code?: string; message?: string }>
	      folderDeletePreview: (input: { folderId: string }) => Promise<{ ok: boolean; data?: { folderId: string; folderName: string; isLeaf: boolean; counts: { directChildFolders: number; directResources: number; descendantFolders: number; descendantResources: number }; previewToken: string; generatedAt: string }; code?: string; message?: string }>
	      folderTreeSearch: (input: { pageId: string; query: string; limit?: number }) => Promise<{ ok: boolean; data?: { matches: Array<{ kind: 'folder'; folder: any; ancestors: any[] } | { kind: 'resource'; resourceType: string; resourceId: string; resource: any; parentFolderId: string | null; ancestors: any[]; recovered?: boolean }>; truncated: boolean; skippedInvalidRows: number }; code?: string; message?: string }>
	      onFoldersChanged: (callback: (payload: { changeType: 'create' | 'update' | 'move' | 'delete-promote' | 'delete-purge' | 'resources-moved'; pageId: string; folderId?: string; affectedFolderIds?: string[]; invalidateScope: 'nodes' | 'page'; sourceOpId: string; seq: number }) => void) => () => void
	      focusMainWindow: () => Promise<{ ok: boolean; code?: string; message?: string }>

	      // �ļ��з������ǩͬ������9�׶Σ�
	      folderCoverStage: (input: {
	        folderId: string
	        coverMode: 'child-resource' | 'custom'
	        coverResourceId?: string
	        sourcePath?: string
	        operationId: string
	      }) => Promise<{
	        ok: boolean
	        stagingToken?: string
	        stagingExt?: string
	        stagingSize?: { width: number; height: number }
	        code?: string
	        message?: string
	      }>

	      folderCoverFinalize: (input: {
	        folderId: string
	        stagingToken: string
	        expectedOperationId: string
	        sourceOpId: string
	      }) => Promise<{
	        ok: boolean
	        cachedCoverPath?: string
	        code?: string
	        message?: string
	      }>

	      folderCoverDiscard: (input: {
	        folderId: string
	        stagingToken: string
	        expectedOperationId: string
	      }) => Promise<{
	        ok: boolean
	        code?: string
	        message?: string
	      }>

	      folderCoverClear: (input: {
	        folderId: string
	        sourceOpId: string
	      }) => Promise<{
	        ok: boolean
	        code?: string
	        message?: string
	      }>

	      folderCoverStagingPreview: (input: {
	        folderId: string
	        stagingToken: string
	      }) => Promise<{
	        ok: boolean
	        dataUrl?: string
	        code?: string
	        message?: string
	      }>

	      folderSyncTags: (input: {
	        folderId: string
	        targetResourceIds: string[]
	        sourceOpId: string
	      }) => Promise<{
	        ok: boolean
	        updatedCount?: number
	        code?: string
	        message?: string
	      }>

	      folderAssignMany: (input: {
	        folderId: string
	        resourceIds: string[]
	        sourceOpId: string
	      }) => Promise<{
	        ok: boolean
	        assignedCount?: number
	        code?: string
	        message?: string
	      }>

      // 收藏中心与统一收藏写入口（第12阶段）
      // 错误码：INVALID_INPUT | INVALID_RESOURCE_TYPE | UNSUPPORTED_RESOURCE_TYPE
      //        | RESOURCE_TYPE_MISMATCH | RESOURCE_NOT_FOUND | UNAUTHORIZED
      //        | DATABASE_BUSY | DATABASE_ERROR
      favoritesList: (input: { pageIds: string[]; types?: string[] }) => Promise<{
        ok: boolean
        data?: {
          items: Array<{ id: string; resourceType: string; pageId: string; jsonData: Record<string, unknown> }>
          total: number
          truncated: boolean
          skippedOrphans: number
          skippedPageIds: string[]
          skippedInvalidRows: number
        }
        code?: string
        message?: string
      }>
      onResourceNameChanged?: (callback: (payload: { resourceType: string; resourceId: string; name?: string; author?: string }) => void) => () => void
      favoriteSet: (input: { resourceType: string; resourceId: string; isFavorite: boolean }) => Promise<{
        ok: boolean
        data?: { resourceType: string; resourceId: string; isFavorite: boolean }
        code?: string
        message?: string
      }>
      onResourceFavoriteChanged: (
        callback: (payload: { resourceType: string; resourceId: string; isFavorite: boolean }) => void
      ) => () => void

      // 统一分类注册表（第13阶段；Round 23C 批 1 起错误码合计 18 个，新增
      // CATEGORY_INVALID_PARENT | CATEGORY_PARENT_CYCLE | CATEGORY_PARENT_DEPTH_EXCEEDED）
      // 错误码：INVALID_INPUT | UNAUTHORIZED | CATEGORY_NOT_FOUND | CATEGORY_NAME_TAKEN
      //        | SYSTEM_CATEGORY_UNDELETABLE | SYSTEM_ONLY_OPERATION | CUSTOM_ONLY_OPERATION
      //        | INVALID_RESOURCE_TYPE | RESOURCE_NOT_FOUND | RESOURCE_TYPE_MISMATCH
      //        | VERSION_CONFLICT | RESOURCE_TYPE_NOT_ALLOWED | CATEGORY_MEMBERS_TYPE_CONFLICT
      //        | CATEGORY_INVALID_PARENT | CATEGORY_PARENT_CYCLE | CATEGORY_PARENT_DEPTH_EXCEEDED
      //        | DATABASE_BUSY | DATABASE_ERROR
      // 所有含 categoryId 的通道先过 validateCategoryId —— 'test-game' 等遗留 id 一律 INVALID_INPUT
      categoryList: () => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>
      // ancestors 按「根 → 直接父」排列，根分类为空数组
      categoryGet: (input: { categoryId: string }) => Promise<CategoryEnvelope<CategoryGetResult>>
      categoryCreate: (input: CategoryCreateInput) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>
      categoryUpdate: (input: CategoryUpdateInput) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>
      // 载荷不变；reorder 永不修改 parentId（移动父级唯一通道为 categoryUpdate）
      categoryReorder: (input: CategoryReorderInput) => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>
      categoryResetSystem: (input: { categoryId: string; expectedVersion: number }) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>
      // 含子分类时采用「直接子分类提升」：每个直接子分类 parentId=被删者的父 id、version+1、updatedAt 刷新
      categoryDelete: (input: { categoryId: string; expectedVersion: number }) => Promise<CategoryEnvelope<CategoryDeleteResult>>
      categoryMembersAdd: (input: { categoryId: string; members: CategoryMemberRef[] }) => Promise<CategoryEnvelope<{ addedCount: number; duplicateCount: number }>>
      categoryMembersRemove: (input: { categoryId: string; members: CategoryMemberRef[] }) => Promise<CategoryEnvelope<{ removedCount: number; missingCount: number }>>
      // 稳定 keyset 分页：total = types 过滤后的原始成员行数；nextCursor=null 表示遍历完成；
      // 游标不透明、跨请求有效；>2000 条成员可逐页完整访问，无全局截断
      categoryMembersList: (input: CategoryMembersListInput) => Promise<CategoryEnvelope<CategoryMembersListResult>>
      categoriesForResource: (input: { resourceType: string; resourceId: string }) => Promise<CategoryEnvelope<{ categoryIds: string[] }>>
      // Phase 14 / Tag facets（合计 15 invoke + onCategoriesChanged = 16 个 category API；错误码 18 个，
      // 新增 RESOURCE_TYPE_NOT_ALLOWED | CATEGORY_MEMBERS_TYPE_CONFLICT）
      categoryResourceCounts: () => Promise<CategoryEnvelope<CategoryCountsResult>>
      // 只读聚合现有 Tag 索引；索引未就绪或分类不存在时以失败封套返回
      categoryTagFacets: (input: { categoryId: string }) => Promise<CategoryEnvelope<CategoryTagFacetsResult>>
      // 分页/游标语义与 categoryMembersList 逐字一致（共享 keyset 扫描）；items 含已解析 jsonData
      categoryMembersHydrate: (input: CategoryMembersListInput) => Promise<CategoryEnvelope<CategoryMembersHydrateResult>>
      // 跨分类原子成员操作：任一失败全部回滚；纯 remove 不要求资源存在；成功恰广播一次 categories-changed
      categoryMembersApply: (input: CategoryMembersApplyInput) => Promise<CategoryEnvelope<CategoryMembersApplyResult>>
      onCategoriesChanged: (callback: (payload: CategoriesChangedPayload) => void) => () => void

      // 存储卷信息（�?阶段�?
      listStorageVolumes: () => Promise<{ success: true; data: VolumeInfo[] } | { success: false; error: { code: string; message: string } }>
      getStorageInfoForPath: (filePath: string) => Promise<{ success: true; data: { matchedVolume: VolumeInfo; matchedBy: string } } | { success: false; error: { code: string; message: string } }>

      // StorageBinding（第5阶段�?
      createStorageBinding: (filePath: string) => Promise<CreateBindingResult>
      createStorageBindingsBatch: (filePaths: string[]) => Promise<
        | { success: true; data: { results: CreateBindingResult[] } }
        | { success: false; error: { code: string; message: string } }
      >
      resolveResourcePath: (storageBinding: StorageBinding | null, originalPath?: string, isWebsite?: boolean, useFreshSnapshot?: boolean) => Promise<ResolveResult>
      rebindStorage: (reference: { resourceId: string; resourceType: string }, newPath: string, expectedOldBinding: StorageBinding | null) => Promise<RebindResult>
      bindStorageToResource: (reference: { resourceId: string; resourceType: string }, binding: StorageBinding) => Promise<BindToResourceResult>

      // 刮削库数据库操作
      scraperDbImport: (scrapableFieldsByTable?: Record<string, string[]>, sourceDbPath?: string) => Promise<{ ok: boolean; count?: number; message?: string }>
      scraperDbGetAll: () => Promise<{ ok: boolean; data?: Array<any>; message?: string }>
      scraperDbClear: () => Promise<{ ok: boolean; message?: string }>
      scraperDbSearch: (sourceTable: string, name: string, resourcePath: string) => Promise<{ ok: boolean; matches?: Array<any>; message?: string }>
      scraperDbApply: (
        sourceTable: string,
        mainResourceId: string | number,
        jsonData: string | Record<string, unknown>,
      ) => Promise<{
        ok: boolean
        message?: string
        committedData?: Record<string, unknown>
        filledFields?: string[]
      }>
      scraperDbReadExternal: (dbPath: string) => Promise<{ ok: boolean; data?: Array<{ _id: number; sourceTable: string; updateTime: string; author: string | null; jsonData: string }>; message?: string }>
      scraperDbMerge: (overwrites: Array<{ localId: number; sourceTable: string; jsonData: string; updateTime: string; author: string | null }>, adds: Array<{ sourceTable: string; jsonData: string; updateTime: string; author: string | null }>) => Promise<{ ok: boolean; overwritten?: number; added?: number; message?: string }>

      // 文件夹独立窗口（第11阶段）
      openFolderWindow: (input: {
        folderId: string
      }) => Promise<{
        ok: boolean
        existed?: boolean
        code?: string
        message?: string
      }>

      // 媒体组（第16阶段）
      mediaGroupCreate: (input: {
        pageId: string; members: Array<{ resourceType: string; resourceId: string; role: string }>;
        displayName?: string; sourceOpId: string
      }) => Promise<{ ok: true; data: { groupId: string } } | { ok: false; code: string; message: string }>

      mediaGroupGet: (input: { groupId: string }) => Promise<{ ok: true; data: MediaGroupData | null } | { ok: false; code: string; message: string }>

      mediaGroupList: (input: { pageId: string; limit?: number; offset?: number }) => Promise<{ ok: true; data: MediaGroupData[] } | { ok: false; code: string; message: string }>

      mediaGroupListGallery: (input: MediaGroupGalleryListInput) => Promise<MediaGroupGalleryListResult>

      mediaGroupReadGallery: (input: MediaGroupGalleryReadInput) => Promise<MediaGroupGalleryReadResult>

      mediaGroupCommitSmartPackages: (input: SmartPackageCommitInput) => Promise<SmartPackageCommitResult>

      mediaGroupListUngrouped: (input: { pageId: string; limit?: number; offset?: number; scope?: 'page' }) => Promise<{ ok: true; data: Array<{ resourceType: string; resourceId: string }>; total?: number } | { ok: false; code: string; message: string }>

      mediaGroupAddMember: (input: { groupId: string; resourceType: string; resourceId: string; role: string; sortOrder?: number; expectedVersion: number; sourceOpId: string }) => Promise<{ ok: true; data: string } | { ok: false; code: string; message: string }>

      mediaGroupRemoveMember: (input: { groupId: string; memberId: string; expectedVersion: number; sourceOpId: string }) => Promise<{ ok: true } | { ok: false; code: string; message: string }>

      mediaGroupChangeRole: (input: { groupId: string; memberId: string; newRole: string; expectedVersion: number; sourceOpId: string }) => Promise<{ ok: true } | { ok: false; code: string; message: string }>

      mediaGroupChangeMain: (input: { groupId: string; newMainMemberId: string; expectedVersion: number; sourceOpId: string }) => Promise<{ ok: true } | { ok: false; code: string; message: string }>

      mediaGroupMerge: (input: { sourceGroupIds: string[]; targetGroupId: string; expectedVersions: Record<string, number>; sourceOpId: string }) => Promise<{ ok: true } | { ok: false; code: string; message: string }>

      mediaGroupSplit: (input: { groupId: string; memberIds: string[]; newGroupMainMemberId: string; originalReplacementMainMemberId?: string; allowOriginalMainMissing?: boolean; expectedVersion: number; sourceOpId: string }) => Promise<{ ok: true; data: { newGroupId: string } } | { ok: false; code: string; message: string }>

      mediaGroupDissolve: (input: { groupId: string; expectedVersion: number; sourceOpId: string }) => Promise<{ ok: true } | { ok: false; code: string; message: string }>

      mediaGroupSelectScanRoot: () => Promise<{ success: true; rootToken: string; displayName: string } | { success: false; error: string }>

      mediaGroupStartScan: (input: { pageId: string; rootToken: string }) => Promise<{ ok: true; data: { scanSessionId: string; groups: GroupCandidateData[] } } | { ok: false; code: string; message: string }>

      mediaGroupConfirmCandidates: (input: { scanSessionId: string; confirmed: MediaGroupConfirmCandidate[]; commonTags?: string[]; sourceOpId: string }) => Promise<{ ok: true; data: { groupIds: string[] } } | { ok: false; code: string; message: string; failures?: Array<{ candidateId: string; code: string }> }>
      mediaGroupStartDraftScanFromImportSource: (input: { sourceToken: string }) => Promise<DraftScanResult>
      mediaGroupCommitDraft: (input: { draftSessionToken: string; confirmed: ConfirmDraftGroup[] }) => Promise<GroupCommitResult>
      mediaGroupRevokeDraft: (input: { draftSessionToken: string }) => Promise<{ ok: true; state: string } | { ok: false; code: string; message: string }>

      mediaGroupGetByResource: (input: { resourceType: string; resourceId: string }) => Promise<{ ok: true; data: MediaGroupData | null } | { ok: false; code: string; message: string }>

      mediaGroupReadMembers: (input: MediaGroupReadMembersInput) => Promise<MediaGroupReadMembersResult>

      onMediaGroupsChanged: (callback: (payload: { changeType: string; pageId: string; groupId?: string; affectedGroupIds?: string[]; invalidateScope: string; sourceOpId: string; seq: number }) => void) => () => void

      // 全局搜索（第17阶段 Round 3）
      searchQuery: (input: SearchQuery) => Promise<SearchResult>
      searchTagReconcile: (input: SearchTagReconcileInput) => Promise<SearchTagReconcileResult>

      // 本地 Tag 相似推荐（第18阶段 Round 2）
      recommendQuery: (input: RecommendationQueryInput) => Promise<RecommendationResult>
      dossiers?: DossierApi
      facetsListSummary?: (input?: FacetSummaryInput) => Promise<FacetListResult<FacetSummaryItem>>
      facetsQueryResources?: (input?: FacetResourceQuery) => Promise<FacetListResult<FacetResourceItem | FacetMaskedResourceItem>>
      facetsReclassify?: (input: FacetReclassifyInput) => Promise<FacetMutationResult>
      facetsPin?: (input: FacetPinInput) => Promise<FacetMutationResult>

      // 文本阅读（第20阶段 Round 3，9 通道）
      createTextSession: (input: { resourceRef: { resourceType: string; resourceId: string | number }; encoding?: string; expectedStorageBinding?: unknown }) => Promise<{ ok: boolean; sessionId?: string; detected?: string; encoding?: string; confidence?: string; candidates?: Array<{ encoding: string; score: number; preview?: string }>; fileInfo?: { size: number }; resumeAnchorRef?: { anchorId: number; sessionId: string }; resumeCharOffset?: number; encodingChangeToken?: string; code?: string; message?: string }>
      closeTextSession: (input: { sessionId: string }) => Promise<{ ok: boolean; code?: string }>
      closeTextCursor: (input: { sessionId: string; cursorId: string }) => Promise<{ ok: boolean; code?: string }>
      cancelTextOperation: (input: { sessionId: string; operationId: string }) => Promise<{ ok: boolean; code?: string }>
      scanTextChapters?: (input: { sessionId: string; operationId: string; bookmark?: import('./utils/textReaderLocal').TextBookmark; bookmarkAnchorId?: number }) => Promise<{ ok: boolean; chapters?: import('./types/textReading').TextSearchMatch[]; truncated?: boolean; bookmark?: import('./types/textReading').TextSearchMatch; savedBookmark?: import('./utils/textReaderLocal').TextBookmark; code?: string; recoveryToken?: string }>
      readTextChunk: (input: { sessionId: string; cursorId?: string; maxChars?: number; anchorId?: number; charOffset?: number; operationId: string }) => Promise<{ ok: boolean; text?: string; startAnchorRef?: { anchorId: number; sessionId: string }; endAnchorRef?: { anchorId: number; sessionId: string }; truncated?: boolean; cursorId?: string; operationId?: string; code?: string; message?: string }>
      buildTextIndex: (input: { sessionId: string; operationId: string }) => Promise<{ ok: boolean; totalChars?: number; lineCount?: number; anchorCount?: number; sparse?: boolean; operationId?: string; code?: string; fallback?: string; message?: string }>
      searchText: (input: { sessionId: string; operationId: string; query: string; maxResults?: number }) => Promise<{ ok: boolean; matches?: Array<{ text: string; charOffset: number; line: number; column: number; anchorRef: { anchorId: number; sessionId: string } }>; truncated?: boolean; operationId?: string; code?: string; message?: string }>
      updateNovelReadingState: (input: { resourceId: string; sessionId: string; mode: string; patch: Record<string, number>; expectedOldState: Record<string, unknown>; sourceOpId: string; reset?: boolean; recoveryToken?: string; recoveryAction?: string; encodingChangeToken?: string; resumeAnchorId?: number }) => Promise<{ ok: boolean; state?: Record<string, unknown>; code?: string; currentState?: Record<string, unknown>; recoveryToken?: string; message?: string }>
      getNovelReadingState: (input: { resourceId: string }) => Promise<{ ok: boolean; state?: Record<string, unknown>; resumeCharOffset?: number | null; code?: string }>

      // 活动记录添加与查询（第23阶段 23A-04）
      // envelope 与 electron/database/resource-activity.js 逐字段对齐：
      // - activityAdd 成功 data 为 { id: string; skipped?: boolean }，去重窗口内 id 为空且 skipped=true（视为已跳过，非失败）
      // - activityQuery 成功 data 为 ResourceActivity[]，按 occurredAt DESC，可为空数组
      activityAdd: (input: ActivityAddInput) => Promise<
        | {
            ok: true
            data: {
              id: string
              skipped?: boolean
            }
            message?: string
          }
        | {
            ok: false
            code: string
            message: string
          }
      >

      activityQuery: (filter: ActivityQueryFilter) => Promise<
        | {
            ok: true
            data: ResourceActivity[]
          }
        | {
            ok: false
            code: string
            message: string
          }
      >

      // 其他方法
      [key: string]: any
    }
  }
}

export interface FolderWindowScope {
  readonly folderId: string
  readonly pageId: string
}

// 导出空对象，使这个文件成为模块
export {}


