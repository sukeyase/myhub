import { validateGameLaunchTools } from './gameLaunchTools'
import type { GameLaunchTools, GameLaunchToolsErrorCode } from '../types/gameLaunchTools'

export type GameLaunchToolsReadResult = { ok: true; value: GameLaunchTools | null } | { ok: false; code: GameLaunchToolsErrorCode | 'GAME_LAUNCH_TOOLS_READ_FAILED' }
export interface WorkspaceLayoutPreference {
  leftOpen?: boolean
  rightOpen?: boolean
  leftWidthRem?: number
  rightWidthRem?: number
}
export type WorkspaceLayoutPatch = Partial<WorkspaceLayoutPreference>
export type WorkspaceLayoutSaveResult = { ok: true } | { ok: false; error?: string }

type RecordData = Record<string, any>
const api = (): any => typeof window === 'undefined' ? undefined : window.electronAPI
const jsonCopy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const isRecord = (value: unknown): value is RecordData => value !== null && typeof value === 'object' && !Array.isArray(value)
const owns = (value: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key)
const nowIso = () => new Date().toISOString()
const revisions = new WeakMap<object, number>()
const revision = (owner: object) => revisions.get(owner) ?? 0
const bumpRevision = (owner: object) => revisions.set(owner, revision(owner) + 1)
const emptyProfile = () => ({ name: '', joinDate: nowIso(), loginHistory: [] as string[], checkInDays: [] as string[], totalUsageTime: 0 })

function queuePagePreference(owner: SaveManager, namespace: string, page: string, value: string | number): Promise<boolean> {
  const run = async () => {
    try {
      const settings = owner.settingsCache !== null && !owner.settingsCacheDirty ? jsonCopy(owner.settingsCache) : await owner.loadSettings()
      settings[namespace] = { ...settings[namespace], [page]: value }
      const submitted = jsonCopy(settings)
      const committed = jsonCopy(submitted)
      if ((await api()?.sqliteSaveSettings(submitted))?.ok !== true) return false
      owner.settingsCache = committed
      owner.settingsCacheDirty = false
      bumpRevision(owner)
      return true
    } catch { return false }
  }
  const task = owner.settingsSaveTail.then(run, run)
  owner.settingsSaveTail = task.then(() => undefined, () => undefined)
  owner.pendingSettingsWrites.add(task)
  void task.then(() => owner.pendingSettingsWrites.delete(task), () => owner.pendingSettingsWrites.delete(task))
  return task
}

function plainDataRecord(value: unknown): RecordData | null {
  if (!isRecord(value)) return null
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return null
  const copy = Object.create(null)
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return null
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return null
    Object.defineProperty(copy, key, { value: descriptor.value, enumerable: true, writable: true, configurable: true })
  }
  return copy
}

function validWorkspacePatch(surface: unknown, patch: unknown): patch is WorkspaceLayoutPatch {
  if (typeof surface !== 'string' || !surface.trim() || !isRecord(patch)) return false
  const keys = Object.keys(patch)
  if (!keys.length) return false
  return keys.every(key => {
    const value = patch[key]
    if (key === 'leftOpen' || key === 'rightOpen') return typeof value === 'boolean'
    return (key === 'leftWidthRem' || key === 'rightWidthRem') && typeof value === 'number' && Number.isFinite(value) && value > 0
  })
}

class SaveManager {
  dataDirectory = 'SaveData'
  version = '0.0.0'
  dataDirectories: Record<string, string> = {}
  filePaths: Record<string, string> = {}
  thumbnailDirectories: Record<string, string> = {}
  defaultData: RecordData = {
    games: [],
    images: [],
    settings: {
      theme: 'auto', sidebarWidth: 280, autoStart: false, minimizeToTray: true,
      disguiseMode: false, showWelcome: true, sageMode: false, safetyKey: 'Ctrl+Alt+Q', safetyAppPath: '',
      autoBackup: true, screenshotKey: 'Ctrl+F12', screenshotLocation: 'default', screenshotsPath: '',
      screenshotFormat: 'png', screenshotQuality: 90, screenshotNotification: true,
      autoOpenScreenshotFolder: false, smartWindowDetection: true, videoPlayMode: 'internal', lastView: 'games',
      sortSettings: { games: 'name', images: 'name', videos: 'name', novels: 'name', websites: 'name', audio: 'name' },
      layoutSettings: { games: 100, images: 100, videos: 100, novels: 100, websites: 100, audio: 100 },
      workspaceLayoutSettingsV1: {},
    },
  }
  settingsCache: RecordData | null = null
  settingsCacheDirty = false
  settingsReadInFlight: Promise<RecordData> | null = null
  settingsSaveTail: Promise<any> = Promise.resolve()
  pendingSettingsWrites = new Set<Promise<any>>()
  usageCheckpointAt: number | null = null
  usageCheckpointSession: string | null = null
  usageCheckpointInFlight: Promise<boolean> | null = null

  constructor() { this.setDataDirectory(this.dataDirectory) }

  private trackSettingsWrite<T>(task: Promise<T>): Promise<T> {
    this.pendingSettingsWrites.add(task)
    void task.then(() => this.pendingSettingsWrites.delete(task), () => this.pendingSettingsWrites.delete(task))
    return task
  }

  async flushPendingSettings(): Promise<boolean> {
    let success = true
    while (this.pendingSettingsWrites.size) {
      const results = await Promise.allSettled([...this.pendingSettingsWrites])
      for (const result of results) {
        if (result.status === 'rejected' || result.value === false || result.value?.ok === false) success = false
      }
    }
    return success
  }

  async getAppVersion(): Promise<string> {
    try {
      const info = await import('../../package.json')
      return info.version || info.default?.version || '0.0.0'
    } catch { return '0.0.0' }
  }

  setDataDirectory(directory: string): boolean {
    if (typeof directory !== 'string' || !directory.trim()) return false
    let root = directory.replace(/[\\/]+$/, '') || '/'
    if (/^[a-zA-Z]:$/.test(root)) root += '/'
    const join = (leaf: string) => root.endsWith('/') ? root + leaf : root + '/' + leaf
    this.dataDirectory = root
    const folders = { games: 'Game', software: 'Software', images: 'Image', singleImage: 'SingleImage', videos: 'Video', animeSeries: 'AnimeSeries', audios: 'Audio', websites: 'Website', novels: 'Novel', settings: 'Settings' }
    this.dataDirectories = Object.fromEntries(Object.entries(folders).map(([key, leaf]) => [key, join(leaf)]))
    this.filePaths = Object.fromEntries(Object.keys(folders).map(key => [key, this.dataDirectories[key] + '/' + key + '.json']))
    for (const leaf of ['collections', 'user', 'achievements']) this.filePaths[leaf] = join('Settings/' + leaf + '.json')
    this.filePaths.backup = join('backup.json')
    this.thumbnailDirectories = {
      videos: join('Video/Covers'), generatedVideoCovers: join('covers/generated-video'),
      animeSeries: join('AnimeSeries/Covers'), images: join('Image/Covers'), audios: join('Audio/Covers'), games: join('Game/Covers'),
    }
    return true
  }

  async initialize(): Promise<boolean> {
    try {
      this.version = await this.getAppVersion()
      const native = api()
      const selected = typeof native?.getSaveDataDirectory === 'function' ? await native.getSaveDataDirectory('initialization') : null
      if (selected !== null) {
        if (typeof selected !== 'string' || !(/^[a-zA-Z]:[\\/]/.test(selected) || selected.startsWith('/') || /^\\\\[^\\]+\\[^\\]+/.test(selected))) return false
        if (!this.setDataDirectory(selected)) return false
      } else {
        const bootstrap = await this.readJsonFile(this.filePaths.settings)
        const settings = bootstrap?.settings
        if (settings?.saveDataLocation === 'custom' && typeof settings.saveDataPath === 'string' && settings.saveDataPath.trim()) {
          if (!this.setDataDirectory(settings.saveDataPath.replace(/[\\/]+$/, '') + '/SaveData')) return false
        }
      }
      if (!await this.ensureDataDirectory()) return false
      for (const directory of Object.values(this.dataDirectories)) if (!await this.ensureDirectoryByPath(directory)) return false
      for (const directory of Object.values(this.thumbnailDirectories)) if (!await this.ensureDirectoryByPath(directory)) return false
      return await this.initializeDataFiles() !== false
    } catch { return false }
  }

  async ensureDirectoryByPath(path: string): Promise<boolean> {
    if (typeof path !== 'string' || !path) return false
    const native = api()
    if (!native) return true
    try { return (await native.ensureDirectory(path))?.success === true } catch { return false }
  }
  ensureDataDirectory(): Promise<boolean> { return this.ensureDirectoryByPath(this.dataDirectory) }
  ensureDataTypeDirectory(type: string): Promise<boolean> {
    return owns(this.dataDirectories, type) ? this.ensureDirectoryByPath(this.dataDirectories[type]) : Promise.resolve(false)
  }
  ensureThumbnailDirectory(type: string): Promise<boolean> {
    return owns(this.thumbnailDirectories, type) ? this.ensureDirectoryByPath(this.thumbnailDirectories[type]) : Promise.resolve(false)
  }

  async initializeDataFiles(): Promise<boolean> {
    const native = api()
    if (!native) return true
    const documents = {
      settings: { settings: this.defaultData.settings }, user: { user: emptyProfile() },
      achievements: { achievements: { unlockedAchievements: {}, lastCheckTime: nowIso() } }, collections: { collections: [] },
    }
    for (const [key, document] of Object.entries(documents)) {
      try {
        const result = await native.checkFileExists(this.filePaths[key])
        if (result?.success !== true || typeof result.exists !== 'boolean') return false
        if (!result.exists && !await this.writeJsonFile(this.filePaths[key], { ...document, timestamp: nowIso(), version: this.version })) return false
      } catch { return false }
    }
    return true
  }

  cleanDataForSerialization(data: any): any {
    const ancestors = new WeakSet<object>()
    const clean = (value: any): any => {
      if (typeof value === 'function' || typeof value === 'symbol') return undefined
      if (value === null || typeof value !== 'object') return value
      if (ancestors.has(value)) throw new TypeError('Cyclic persistence value')
      ancestors.add(value)
      try {
        if (value instanceof Date) return value.toISOString()
        if (value instanceof RegExp) return value.toString()
        if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack }
        if (value instanceof Set) return [...value].map(clean)
        if (value instanceof Map) return Object.fromEntries([...value].map(([key, entry]) => [key, clean(entry)]).filter(([, entry]) => entry !== undefined))
        if (Array.isArray(value)) return value.map(clean)
        const result = Object.create(null)
        for (const key of Object.keys(value)) {
          const entry = clean(value[key])
          if (entry !== undefined) Object.defineProperty(result, key, { value: entry, enumerable: true, configurable: true, writable: true })
        }
        return result
      } finally { ancestors.delete(value) }
    }
    return clean(data)
  }

  async writeJsonFile(path: string, data: any): Promise<boolean> {
    if (!path) return false
    try {
      const snapshot = jsonCopy(this.cleanDataForSerialization(data))
      const native = api()
      if (native) return (await native.writeJsonFile(path, snapshot))?.success === true
      localStorage.setItem(path, JSON.stringify(snapshot))
      return true
    } catch { return false }
  }
  async readJsonFile(path: string): Promise<any> {
    if (!path) return null
    try {
      const native = api()
      if (native) {
        const result = await native.readJsonFile(path)
        return result?.success === true ? result.data ?? null : null
      }
      const value = localStorage.getItem(path)
      return value === null ? null : JSON.parse(value)
    } catch { return null }
  }
  async saveThumbnail(type: string, filename: string, dataURL: string): Promise<string | null> {
    if (!await this.ensureThumbnailDirectory(type)) return null
    const path = this.thumbnailDirectories[type] + '/' + filename
    try { return (await api()?.saveThumbnail(path, dataURL))?.success === true ? path : null } catch { return null }
  }
  async deleteThumbnail(path: string): Promise<boolean> {
    if (!path || path.startsWith('data:')) return true
    try { return (await api()?.deleteThumbnail(path))?.success === true } catch { return false }
  }
  async saveCollections(collections: any[]): Promise<boolean> {
    if (!await this.ensureDataTypeDirectory('settings')) return false
    return this.writeJsonFile(this.filePaths.collections, { collections, timestamp: nowIso(), version: this.version })
  }
  async loadCollections(): Promise<any[]> {
    const data = await this.readJsonFile(this.filePaths.collections)
    return Array.isArray(data?.collections) ? data.collections : []
  }

  enqueueSettingsSave(settings: any): Promise<WorkspaceLayoutSaveResult> {
    let captured: any
    try { captured = jsonCopy(settings) } catch { return Promise.resolve({ ok: false }) }
    const run = async (): Promise<WorkspaceLayoutSaveResult> => {
      let submitted: any
      try {
        submitted = jsonCopy(captured)
        const latestLayout = this.settingsCache?.workspaceLayoutSettingsV1
        if (isRecord(latestLayout) && Object.keys(latestLayout).length) {
          submitted.workspaceLayoutSettingsV1 = { ...(isRecord(submitted.workspaceLayoutSettingsV1) ? submitted.workspaceLayoutSettingsV1 : {}), ...jsonCopy(latestLayout) }
        }
      } catch { return { ok: false } }
      try {
        const cache = jsonCopy(submitted)
        if ((await api()?.sqliteSaveSettings(submitted))?.ok !== true) return { ok: false }
        this.settingsCache = cache
        this.settingsCacheDirty = false
        bumpRevision(this)
        return { ok: true }
      } catch { return { ok: false } }
    }
    const task = this.settingsSaveTail.then(run, run)
    this.settingsSaveTail = task.then(() => undefined, () => undefined)
    return this.trackSettingsWrite(task)
  }
  async saveSettings(settings: any): Promise<boolean> { return (await this.enqueueSettingsSave(settings)).ok }

  async getWorkspaceLayout(surface: string): Promise<WorkspaceLayoutPreference | null> {
    const settings = await this.loadSettings()
    return jsonCopy(settings.workspaceLayoutSettingsV1?.[surface] ?? null)
  }
  enqueueWorkspaceLayoutPatch(surface: string, patch: WorkspaceLayoutPatch): Promise<WorkspaceLayoutSaveResult> {
    let captured: WorkspaceLayoutPatch
    try { captured = jsonCopy(patch) } catch { return Promise.resolve({ ok: false, error: 'settings-clone-failed' }) }
    if (!validWorkspacePatch(surface, captured)) return Promise.resolve({ ok: false, error: 'invalid-workspace-layout' })
    const run = async (): Promise<WorkspaceLayoutSaveResult> => {
      let submitted: any
      let cache: any
      try {
        const settings = this.settingsCache !== null && !this.settingsCacheDirty ? jsonCopy(this.settingsCache) : await this.loadSettings()
        const layouts = isRecord(settings.workspaceLayoutSettingsV1) ? settings.workspaceLayoutSettingsV1 : {}
        settings.workspaceLayoutSettingsV1 = { ...layouts, [surface]: { ...(isRecord(layouts[surface]) ? layouts[surface] : {}), ...captured } }
        submitted = jsonCopy(settings)
        cache = jsonCopy(submitted)
      } catch { return { ok: false, error: 'settings-clone-failed' } }
      try {
        if ((await api()?.sqliteSaveSettings(submitted))?.ok !== true) return { ok: false, error: 'settings-save-failed' }
        this.settingsCache = cache
        this.settingsCacheDirty = false
        bumpRevision(this)
        return { ok: true }
      } catch { return { ok: false, error: 'settings-save-failed' } }
    }
    const task = this.settingsSaveTail.then(run, run)
    this.settingsSaveTail = task.then(() => undefined, () => undefined)
    return this.trackSettingsWrite(task)
  }
  async saveWorkspaceLayout(surface: string, patch: WorkspaceLayoutPatch): Promise<boolean> { return (await this.enqueueWorkspaceLayoutPatch(surface, patch)).ok }

  __resetSettingsSaveStateForTest(): void {
    this.settingsCache = null
    this.settingsCacheDirty = false
    this.settingsReadInFlight = null
    this.settingsSaveTail = Promise.resolve()
    this.pendingSettingsWrites.clear()
    this.usageCheckpointAt = null
    this.usageCheckpointSession = null
    this.usageCheckpointInFlight = null
    bumpRevision(this)
  }

  async loadGameLaunchToolsResult(): Promise<GameLaunchToolsReadResult> {
    const tail = this.settingsSaveTail
    try { await tail } catch { /* A rejected preceding save does not prevent a fresh read. */ }
    try {
      const response = plainDataRecord(await api()?.sqliteGetSettings())
      if (!response || response.ok !== true) return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
      const settings = response.settings
      if (!isRecord(settings)) return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
      try {
        const settingsPrototype = Object.getPrototypeOf(settings)
        if (settingsPrototype !== Object.prototype && settingsPrototype !== null) return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
        const gameDescriptor = Object.getOwnPropertyDescriptor(settings, 'game')
        if (!gameDescriptor) return validateGameLaunchTools(undefined)
        if (!('value' in gameDescriptor) || !gameDescriptor.enumerable) return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
        const game = plainDataRecord(gameDescriptor.value)
        if (!game) return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
        return validateGameLaunchTools(game.launchTools)
      } catch { return { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' } }
    } catch { return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' } }
  }

  async loadSettings(): Promise<RecordData> {
    if (this.settingsCache !== null && !this.settingsCacheDirty) return jsonCopy(this.settingsCache)
    if (!this.settingsReadInFlight) {
      const startedRevision = revision(this)
      const read = this.readStoredSettings().then(stored => {
        if (revision(this) !== startedRevision && this.settingsCache !== null) return this.settingsCache
        if (stored !== null) {
          this.settingsCache = { ...jsonCopy(this.defaultData.settings), ...stored }
          this.settingsCacheDirty = false
          return this.settingsCache
        }
        return jsonCopy(this.defaultData.settings)
      })
      this.settingsReadInFlight = read
      void read.then(() => { if (this.settingsReadInFlight === read) this.settingsReadInFlight = null }, () => { if (this.settingsReadInFlight === read) this.settingsReadInFlight = null })
    }
    return jsonCopy(await this.settingsReadInFlight)
  }
  private async readStoredSettings(): Promise<RecordData | null> {
    try {
      const result = await api()?.sqliteGetSettings()
      return result?.ok === true && isRecord(result.settings) ? jsonCopy(result.settings) : null
    } catch { return null }
  }

  saveSortSetting(page: string, sort: string): Promise<boolean> { return queuePagePreference(this, 'sortSettings', page, sort) }
  async getSortSetting(page: string): Promise<string> { return (await this.loadSettings()).sortSettings?.[page] ?? 'name' }
  saveLayoutSetting(page: string, size: number): Promise<boolean> { return queuePagePreference(this, 'layoutSettings', page, size) }
  async getLayoutSetting(page: string): Promise<number> { return (await this.loadSettings()).layoutSettings?.[page] ?? 100 }

  async saveUserProfile(profile: any): Promise<boolean> {
    try {
      const snapshot = jsonCopy(profile)
      if ((await api()?.sqliteSaveUser(snapshot))?.ok !== true) return false
      try { window.dispatchEvent(new CustomEvent('grm:user-profile-saved')) } catch { /* A listener cannot revoke persistence. */ }
      return true
    } catch { return false }
  }

  async loadUserProfile(options: { rejectOnReadFailure?: boolean; requireTrustedRead?: boolean } = {}): Promise<any> {
    const defaults = emptyProfile()
    try {
      const result = await api()?.sqliteGetUser()
      if (result?.ok === true && isRecord(result.user)) {
        const source = result.user
        const profile: RecordData = {
          name: source.name ?? defaults.name,
          joinDate: source.joinDate ?? defaults.joinDate,
          loginHistory: source.loginHistory ?? defaults.loginHistory,
          checkInDays: source.checkInDays ?? defaults.checkInDays,
          totalUsageTime: source.totalUsageTime ?? defaults.totalUsageTime,
        }
        const avatar = source.avatarDataUrl
        if (typeof avatar === 'string' && avatar.length <= 4 * Math.ceil(2 * 1024 * 1024 / 3) + 64 &&
          /^data:image\/(?:png|jpeg|webp);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{4}|[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)$/.test(avatar)) profile.avatarDataUrl = avatar
        return jsonCopy(profile)
      }
      if (options.requireTrustedRead && !options.rejectOnReadFailure && result?.ok === false && result.code === 'USER_NOT_FOUND') return defaults
      if (options.rejectOnReadFailure || options.requireTrustedRead) throw new Error('User profile read failed')
      return defaults
    } catch (error) {
      if (options.rejectOnReadFailure || options.requireTrustedRead) throw error
      return defaults
    }
  }

  async saveAchievementStates(states: any): Promise<boolean> {
    if (!await this.ensureDataTypeDirectory('settings')) return false
    return this.writeJsonFile(this.filePaths.achievements, { achievements: states, timestamp: nowIso(), version: this.version })
  }
  async loadAchievementStates(): Promise<{ unlockedAchievements: Map<string, boolean>; lastCheckTime: string }> {
    const document = await this.readJsonFile(this.filePaths.achievements)
    const states = document?.achievements
    return {
      unlockedAchievements: new Map(isRecord(states?.unlockedAchievements) ? Object.entries(states.unlockedAchievements) as [string, boolean][] : []),
      lastCheckTime: typeof states?.lastCheckTime === 'string' ? states.lastCheckTime : nowIso(),
    }
  }
  async updateAchievementState(id: string, unlocked: boolean): Promise<boolean> { return this.updateAchievementStates(new Map([[id, unlocked]])) }
  async updateAchievementStates(changes: Map<string, boolean>): Promise<boolean> {
    try {
      const states = await this.loadAchievementStates()
      for (const [id, unlocked] of changes) states.unlockedAchievements.set(id, unlocked)
      states.lastCheckTime = nowIso()
      return this.saveAchievementStates(states)
    } catch { return false }
  }
  async isAchievementUnlocked(id: string): Promise<boolean> { return (await this.loadAchievementStates()).unlockedAchievements.get(id) === true }
  async getUnlockedAchievementIds(): Promise<string[]> { return [...(await this.loadAchievementStates()).unlockedAchievements].filter(([, unlocked]) => unlocked).map(([id]) => id) }

  async startUsageTracking(): Promise<boolean> {
    try {
      const profile = await this.loadUserProfile({ requireTrustedRead: true })
      const session = nowIso()
      profile.loginHistory = [session, ...(Array.isArray(profile.loginHistory) ? profile.loginHistory.slice(0, 1) : [])]
      if (!await this.saveUserProfile(profile)) return false
      this.usageCheckpointSession = session
      this.usageCheckpointAt = Date.parse(session)
      return true
    } catch { return false }
  }

  endUsageTracking(): Promise<boolean> { return this.checkpointUsageTracking() }

  checkpointUsageTracking(): Promise<boolean> {
    if (this.usageCheckpointInFlight) return this.usageCheckpointInFlight
    const task = (async () => {
      try {
        const profile = await this.loadUserProfile({ requireTrustedRead: true })
        const session = Array.isArray(profile.loginHistory) ? profile.loginHistory[0] : undefined
        if (!session) return true
        const started = typeof session === 'string' ? Date.parse(session) : NaN
        if (!Number.isFinite(started)) return false
        const origin = this.usageCheckpointSession === session && this.usageCheckpointAt !== null
          ? Math.max(started, this.usageCheckpointAt) : started
        const seconds = Math.max(0, Math.floor((Date.now() - origin) / 1000))
        if (!seconds) return true
        profile.totalUsageTime = (Number(profile.totalUsageTime) || 0) + seconds
        if (!await this.saveUserProfile(profile)) return false
        this.usageCheckpointSession = session
        this.usageCheckpointAt = origin + seconds * 1000
        return true
      } catch { return false }
    })()
    this.usageCheckpointInFlight = task
    void task.then(() => { if (this.usageCheckpointInFlight === task) this.usageCheckpointInFlight = null }, () => { if (this.usageCheckpointInFlight === task) this.usageCheckpointInFlight = null })
    return task
  }

  async getCurrentSessionDuration(): Promise<number> {
    const profile = await this.loadUserProfile()
    const started = Date.parse(profile.loginHistory?.[0])
    return Number.isFinite(started) ? Math.max(0, Math.floor((Date.now() - started) / 1000)) : 0
  }

  async getUsageTimeSnapshot(): Promise<{ sessionSeconds: number; totalSeconds: number }> {
    if (this.usageCheckpointInFlight) await this.usageCheckpointInFlight
    const profile = await this.loadUserProfile({ requireTrustedRead: true })
    const session = Array.isArray(profile.loginHistory) ? profile.loginHistory[0] : undefined
    const started = typeof session === 'string' ? Date.parse(session) : NaN
    const now = Date.now()
    const sessionSeconds = Number.isFinite(started) ? Math.max(0, Math.floor((now - started) / 1000)) : 0
    const origin = this.usageCheckpointSession === session && this.usageCheckpointAt !== null
      ? Math.max(started, this.usageCheckpointAt) : started
    const remainder = Number.isFinite(origin) ? Math.max(0, Math.floor((now - origin) / 1000)) : 0
    return { sessionSeconds, totalSeconds: (Number(profile.totalUsageTime) || 0) + remainder }
  }

  async getTotalUsageTime(): Promise<number> { return (await this.getUsageTimeSnapshot()).totalSeconds }

  formatUsageTime(seconds: number): string {
    if (seconds < 60) return seconds + '秒'
    if (seconds < 3600) {
      const minutes = Math.floor(seconds / 60)
      const remainder = seconds % 60
      return remainder > 0 ? minutes + '分' + remainder + '秒' : minutes + '分钟'
    }
    if (seconds < 86400) {
      const hours = Math.floor(seconds / 3600)
      const minutes = Math.floor(seconds % 3600 / 60)
      return hours + '小时' + (minutes > 0 ? minutes + '分钟' : '')
    }
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor(seconds % 86400 / 3600)
    return days + '天' + (hours > 0 ? hours + '小时' : '')
  }

  async backupEntireSaveData(maxBackups = 5): Promise<{ success: boolean; backupPath?: string; error?: string }> {
    const native = api()
    if (!native?.backupSaveDataDirectory) return { success: false, error: 'Electron API 不可用' }
    try {
      const result = await native.backupSaveDataDirectory(this.dataDirectory, maxBackups)
      return result?.success === true ? { success: true, backupPath: result.backupPath } : { success: false, error: result?.error }
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : String(error) } }
  }
}

export default new SaveManager()
