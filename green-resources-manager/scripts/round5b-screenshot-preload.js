/**
 * Round 5B 截图专用 preload（仅用于视觉验收，绝不经由此文件读写真实 SaveData）
 *
 * 提供最小 electronAPI stub：所有数据方法返回受控空值，settings.theme 由
 * additionalArguments（--r5b-theme=）控制 A/B/D 主题，--r5b-locale 控制语言。
 * 不加载项目 electron/main.js，不 require better-sqlite3（避免原生模块 ABI 问题）。
 */
const { contextBridge } = require('electron')

const args = process.argv || []
const argOf = (key) => {
  const a = args.find((x) => x.startsWith(key))
  return a ? a.split('=').slice(1).join('=') : undefined
}
const theme = argOf('--r5b-theme') || 'a'
const locale = argOf('--r5b-locale') || 'zh-CN'

try {
  localStorage.setItem('app-language', locale)
} catch (_) {
  /* 忽略 */
}

const appearance = {
  themeId: theme,
  accent: '',
  density: 'comfortable',
  fontScale: 1,
  radius: 'medium',
  shadow: 'normal',
  background: { source: 'none', path: '', enabled: true, fit: 'cover', fixed: true, blur: 0, overlayOpacity: 0.45 },
}

const generic = () => Promise.resolve({ ok: true, data: [] })
const okTrue = () => Promise.resolve({ ok: true })
const successEmpty = () => Promise.resolve({ success: true, files: [] })

const api = {
  platform: 'win32',
  sqliteGetSettings: () => Promise.resolve({ ok: true, settings: { theme, backgroundImagePath: '', appearance, customAppTitle: '', customAppSubtitle: '' } }),
  sqliteSaveSettings: () => Promise.resolve({ ok: true }),
  sqliteGetUser: () => Promise.resolve({ ok: true, user: { name: '', joinDate: '', loginHistory: [], checkInDays: [], totalUsageTime: 0 } }),
  getAppVersion: () => Promise.resolve('0.0.0'),
  themePackagesList: () => Promise.resolve({ ok: true, themes: [] }),
  themePackagesGet: () => Promise.resolve({ ok: false, error: 'theme.missing' }),
  tabGetAll: () => Promise.resolve({ success: true, tabs: [{ id: 'home-tab', isHome: true }], activeTabId: 'home-tab' }),
  onAppZoomChanged: () => () => {},
  getLanguage: () => locale,
  setLanguage: (l) => { try { localStorage.setItem('app-language', l) } catch (_) {} },
  isMaximized: () => Promise.resolve(false),
  getDisplays: () => Promise.resolve([]),
  getLogicalDrives: () => Promise.resolve([]),
  getDiskInfo: () => Promise.resolve({ success: true, disks: [] }),
  onDisplayChange: () => {},
  removeDisplayChangeListener: () => {},
  sqliteGetPageData: (pageId) => Promise.resolve({ ok: true, data: [], pageId }),
  sqliteGetResourcesByPage: () => Promise.resolve({ ok: true, data: [] }),
  sqliteGetResourceById: () => Promise.resolve({ ok: true, data: null }),
  sqliteGetCategories: () => Promise.resolve({ ok: true, data: [] }),
  sqliteGetCategoryMembers: () => Promise.resolve({ ok: true, data: { members: [], total: 0 } }),
  sqliteGetFavorites: () => Promise.resolve({ ok: true, data: [] }),
  sqliteGetRecent: () => Promise.resolve({ ok: true, data: [] }),
  folderGet: () => Promise.resolve({ ok: true, data: null }),
  folderChildren: () => Promise.resolve({ ok: true, data: [] }),
  folderTreeChildren: () => Promise.resolve({ ok: true, data: [] }),
  folderAncestors: () => Promise.resolve({ ok: true, data: [] }),
  folderTreeGet: () => Promise.resolve({ ok: true, data: [] }),
  searchQuery: () => Promise.resolve({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
  searchTagReconcile: () => Promise.resolve({ ok: true, data: { indexedRows: 0 } }),
  mediaGroupList: () => Promise.resolve({ ok: true, data: [] }),
  mediaGroupGet: () => Promise.resolve({ ok: true, data: null }),
  activityAdd: () => Promise.resolve({ ok: true, data: { id: 'a1' } }),
  resolveResourcePath: () => Promise.resolve({ success: true, status: 'AVAILABLE', resolvedPath: '', binding: null }),
  launchGame: () => Promise.resolve({ success: true }),
  openFolder: () => Promise.resolve({ success: true }),
  openExternal: () => Promise.resolve({}),
  openFolderWindow: () => Promise.resolve({ ok: true }),
}

const successMethods = [
  'ensureDirectory', 'readJsonFile', 'writeJsonFile', 'listFiles', 'deleteFile',
  'deleteDirectory', 'getFileUrl', 'readFileAsDataUrl', 'checkFileExists', 'getFileStats',
  'setAutoLaunch', 'getAutoLaunchStatus', 'getMinimizeToTrayStatus', 'setMinimizeToTray',
  'setDisguiseMode', 'getDisguiseModeStatus', 'setSafetyKey', 'getSafetyKeyStatus',
  'setScreenshotKey', 'getScreenshotKeyStatus', 'getScreenshotSettings', 'setScreenshotSettings',
  'setShowWindowShortcut', 'getShowWindowShortcutStatus', 'selectDirectory', 'selectFile',
  'copyDirectory', 'recommendationGet', 'recommendationFeedback', 'checkIn',
]
for (const n of successMethods) api[n] = successEmpty

const okMethods = [
  'categoryCreate', 'categoryDelete', 'categoryUpdate', 'categoryMove', 'categoryAssign',
  'folderCreate', 'folderUpdate', 'folderDelete', 'folderAssign', 'folderUnassign',
  'folderMove', 'folderAddTag', 'folderRemoveTag', 'folderDeletePreview',
  'resourceUpdate', 'resourceDelete', 'resourceMove', 'batchImport', 'importScan',
  'tagIndex', 'tagReconcile', 'tagRename', 'tagMerge', 'tagDelete',
]
for (const n of okMethods) api[n] = okTrue

// 兜底：未知方法返回受控空值（避免前端因方法缺失崩溃）
for (const n of ['sqliteExecute', 'sqliteRawQuery', 'storageGetAll', 'storageBindingGet', 'driveList']) {
  api[n] = generic
}

contextBridge.exposeInMainWorld('electronAPI', api)
