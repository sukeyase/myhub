/**
 * SaveManager - 统一管理存档和读档功能
 * 支持本地 JSON 文件存储、文件导入导出、数据备份等功能
 */
import { INVALID_GAME_LAUNCH_TOOLS, validateGameLaunchTools } from './gameLaunchTools'
import type { GameLaunchToolsValidation } from '../types/gameLaunchTools'

export type GameLaunchToolsReadResult =
  | GameLaunchToolsValidation
  | { ok: false; code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }

export interface WorkspaceLayoutPreference {
  leftOpen?: boolean
  rightOpen?: boolean
  leftWidthRem?: number
  rightWidthRem?: number
}

export interface WorkspaceLayoutPatch {
  leftOpen?: boolean
  rightOpen?: boolean
  leftWidthRem?: number
  rightWidthRem?: number
}

export interface WorkspaceLayoutSaveResult {
  ok: boolean
  error?: string
}

const WORKSPACE_LAYOUT_SETTINGS_KEY = 'workspaceLayoutSettingsV1'

function isSettingsRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

type OwnDataPropertyResult =
  | { kind: 'missing' }
  | { kind: 'data'; value: unknown }
  | { kind: 'invalid' }

function isPlainOrNullPrototypeRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function readOwnDataProperty(
  record: Record<string, unknown>,
  key: string,
): OwnDataPropertyResult {
  const descriptor = Object.getOwnPropertyDescriptor(record, key)
  if (!descriptor) {
    return Reflect.has(record, key) ? { kind: 'invalid' } : { kind: 'missing' }
  }
  if (!('value' in descriptor)) return { kind: 'invalid' }
  return { kind: 'data', value: descriptor.value }
}

function invalidGameLaunchTools(): GameLaunchToolsValidation {
  return { ok: false, code: INVALID_GAME_LAUNCH_TOOLS }
}

function readGameLaunchToolsNamespace(
  settings: Record<string, unknown>,
): GameLaunchToolsValidation {
  try {
    const gameProperty = readOwnDataProperty(settings, 'game')
    if (gameProperty.kind === 'missing') return validateGameLaunchTools(undefined)
    if (gameProperty.kind !== 'data' || !isPlainOrNullPrototypeRecord(gameProperty.value)) {
      return invalidGameLaunchTools()
    }

    const launchToolsProperty = readOwnDataProperty(gameProperty.value, 'launchTools')
    if (launchToolsProperty.kind === 'missing') return validateGameLaunchTools(undefined)
    if (launchToolsProperty.kind !== 'data') return invalidGameLaunchTools()

    return validateGameLaunchTools(launchToolsProperty.value)
  } catch {
    return invalidGameLaunchTools()
  }
}

function readWorkspaceLayout(value: unknown): WorkspaceLayoutPreference | null {
  if (!isSettingsRecord(value)) return null
  const layout: WorkspaceLayoutPreference = {}
  if (typeof value.leftOpen === 'boolean') layout.leftOpen = value.leftOpen
  if (typeof value.rightOpen === 'boolean') layout.rightOpen = value.rightOpen
  if (typeof value.leftWidthRem === 'number' && Number.isFinite(value.leftWidthRem)) {
    layout.leftWidthRem = value.leftWidthRem
  }
  if (typeof value.rightWidthRem === 'number' && Number.isFinite(value.rightWidthRem)) {
    layout.rightWidthRem = value.rightWidthRem
  }
  return Object.keys(layout).length > 0 ? layout : null
}

function normalizeWorkspaceLayoutPatch(patch: WorkspaceLayoutPatch): WorkspaceLayoutPatch | null {
  const normalized: WorkspaceLayoutPatch = {}
  let hasValue = false
  if (typeof patch.leftOpen === 'boolean') {
    normalized.leftOpen = patch.leftOpen
    hasValue = true
  }
  if (typeof patch.rightOpen === 'boolean') {
    normalized.rightOpen = patch.rightOpen
    hasValue = true
  }
  if (typeof patch.leftWidthRem === 'number' && Number.isFinite(patch.leftWidthRem) && patch.leftWidthRem > 0) {
    normalized.leftWidthRem = patch.leftWidthRem
    hasValue = true
  }
  if (typeof patch.rightWidthRem === 'number' && Number.isFinite(patch.rightWidthRem) && patch.rightWidthRem > 0) {
    normalized.rightWidthRem = patch.rightWidthRem
    hasValue = true
  }
  return hasValue ? normalized : null
}

class SaveManager {
  dataDirectory: string
  version: string
  dataDirectories: Record<string, string>
  filePaths: Record<string, string>
  thumbnailDirectories: Record<string, string>
  defaultData: Record<string, any>
  // 数据缓存
  dataCache: Record<string, any> = {}
  // 设置缓存
  settingsCache: Record<string, any> | null = null
  settingsCacheDirty: boolean = false  // 标记缓存是否已被修改，需要写入磁盘
  // settings 保存串行化队列（Phase 19 Round 1，设计报告 v11 §13.1）
  // tail 恒为已吞掉链错误的 Promise，后续任务在 A 的 IPC 完成前不会开始。
  settingsSaveTail: Promise<void> = Promise.resolve()
  private pendingSettingsWrites = new Set<Promise<{ ok: boolean }>>()
  private usageCheckpointAt: number | null = null
  private usageCheckpointSession: string | null = null
  private usageCheckpointInFlight: Promise<boolean> | null = null

  private trackSettingsWrite<T extends { ok: boolean }>(task: Promise<T>): Promise<T> {
    this.pendingSettingsWrites.add(task)
    void task.then(() => this.pendingSettingsWrites.delete(task), () => this.pendingSettingsWrites.delete(task))
    return task
  }

  async flushPendingSettings(): Promise<boolean> {
    let ok = true
    while (this.pendingSettingsWrites.size > 0) {
      const results = await Promise.allSettled([...this.pendingSettingsWrites])
      if (results.some(result => result.status !== 'fulfilled' || result.value.ok !== true)) ok = false
    }
    return ok
  }

  constructor() {
    this.dataDirectory = 'SaveData'
    this.version = '0.0.0' // 默认版本号，将在初始化时更新
    
    // 各种数据类型的根目录
    this.dataDirectories = {
      games: `${this.dataDirectory}/Game`,
      software: `${this.dataDirectory}/Software`,
      images: `${this.dataDirectory}/Image`,
      singleImage: `${this.dataDirectory}/SingleImage`,
      videos: `${this.dataDirectory}/Video`,
      animeSeries: `${this.dataDirectory}/AnimeSeries`,
      audios: `${this.dataDirectory}/Audio`,
      websites: `${this.dataDirectory}/Website`,
      novels: `${this.dataDirectory}/Novel`,
      settings: `${this.dataDirectory}/Settings`
    }
    
    // 各种数据类型的存档文件路径
    this.filePaths = {
      games: `${this.dataDirectories.games}/games.json`,
      software: `${this.dataDirectories.software}/software.json`,
      images: `${this.dataDirectories.images}/images.json`,
      singleImage: `${this.dataDirectories.singleImage}/singleImage.json`,
      videos: `${this.dataDirectories.videos}/videos.json`,
      animeSeries: `${this.dataDirectories.animeSeries}/animeSeries.json`,
      audios: `${this.dataDirectories.audios}/audios.json`,
      websites: `${this.dataDirectories.websites}/websites.json`,
      novels: `${this.dataDirectories.novels}/novels.json`,
      settings: `${this.dataDirectories.settings}/settings.json`,
      collections: `${this.dataDirectories.settings}/collections.json`,
      user: `${this.dataDirectories.settings}/user.json`, // 用户数据文件
      achievements: `${this.dataDirectories.settings}/achievements.json`, // 成就状态文件
      backup: `${this.dataDirectory}/backup.json` // 备份文件仍在根目录
    }
    
    // 缩略图目录
    this.thumbnailDirectories = {
      videos: `${this.dataDirectories.videos}/Covers`,
      animeSeries: `${this.dataDirectories.animeSeries}/Covers`,
      images: `${this.dataDirectories.images}/Covers`,
      audios: `${this.dataDirectories.audios}/Covers`,
      games: `${this.dataDirectories.games}/Covers`
    }
    
    // 默认数据结构
    this.defaultData = {
      games: [],
      images: [],
      settings: {
        theme: 'auto',
        sidebarWidth: 280,
        autoStart: false,
        minimizeToTray: true,
        disguiseMode: false,
        showWelcome: true,
        sageMode: false,
        safetyKey: 'Ctrl+Alt+Q',
        safetyAppPath: '',
        autoBackup: true,
        screenshotKey: 'Ctrl+F12',
        screenshotLocation: 'default',
        screenshotsPath: '',
        screenshotFormat: 'png',
        screenshotQuality: 90,
        screenshotNotification: true,
        autoOpenScreenshotFolder: false,
        smartWindowDetection: true,
        // Round 4C: 视频默认内置播放（internal），系统默认程序打开作为显式操作保留
        videoPlayMode: 'internal',
        lastView: 'games', // 记录最后访问的页面
        // 各页面的排序方式设置
        sortSettings: {
          games: 'name',
          images: 'name', 
          videos: 'name',
          novels: 'name',
          websites: 'name',
          audio: 'name'
        },
        // 各页面的布局缩放设置
        layoutSettings: {
          games: 100,
          images: 100,
          videos: 100,
          novels: 100,
          websites: 100,
          audio: 100
        },
        workspaceLayoutSettingsV1: {}
      }
    }
  }

  /**
   * 写入 JSON 文件
   * @param {string} filePath - 文件路径
   * @param {Object} data - 要写入的数据
   * @returns {Promise<boolean>} 写入是否成功
   */
  /**
   * 获取应用版本号
   * @returns {Promise<string>} 版本号
   */
  async getAppVersion() {
    try {
      
      
      //从 package.json 导入
      try {
        const packageJson = await import('../../package.json')
        return packageJson.version || '0.0.0'
      } catch (importError) {
        console.warn('无法从 package.json 获取版本号:', importError)
      }
      
      return '0.0.0'
    } catch (error) {
      console.warn('获取版本号失败:', error)
      return '0.0.0'
    }
  }

  /**
   * 初始化存档系统
   * 检查并创建必要的文件夹和默认文件
   * @returns {Promise<boolean>} 初始化是否成功
   */
  async initialize() {
    try {
      // 获取应用版本号
      this.version = await this.getAppVersion()
      
      // Main owns packaged Linux and isolated-test roots. Do not reread a
      // bootstrap custom-path setting that could override an isolation root.
      const redirectedDirectory = window.electronAPI?.getSaveDataDirectory
        ? await window.electronAPI.getSaveDataDirectory('initialization')
        : null
      if (redirectedDirectory != null) {
        if (typeof redirectedDirectory !== 'string' || !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(redirectedDirectory)) {
          throw new Error('Storage initialization did not return an absolute directory')
        }
        this.setDataDirectory(redirectedDirectory)
      }

      // Keep the existing Windows/unpackaged bootstrap behavior.
      if (!redirectedDirectory) try {
        const rootSettingsPath = `${this.dataDirectory}/Settings/settings.json`
        const rootSettings = await this.readJsonFile(rootSettingsPath)
        
        if (rootSettings && rootSettings.settings) {
          const settings = rootSettings.settings
          if (settings.saveDataLocation === 'custom' && settings.saveDataPath) {
            // 切换到自定义存档目录
            const customPath = settings.saveDataPath + '/SaveData'
            console.log('检测到自定义存档目录设置，切换到:', customPath)
            this.setDataDirectory(customPath)
          } else {
            console.log('使用默认存档目录')
          }
        } else {
          console.log('未找到设置文件，使用默认存档目录')
        }
      } catch (error) {
        console.warn('读取根目录设置失败，使用默认目录:', error)
      }
      
      // 检查主存档目录是否存在
      const mainDirExists = await this.ensureDataDirectory()
      if (!mainDirExists) {
        console.error('无法创建主存档目录:', this.dataDirectory)
        return false
      }
      
      // 创建所有子目录
      const directories = Object.values(this.dataDirectories)
      for (const dir of directories) {
        const created = await this.ensureDirectoryByPath(dir)
        if (!created) {
          console.error('无法创建目录:', dir)
          return false
        }
      }
      
      // 创建缩略图目录
      const thumbnailDirs = Object.values(this.thumbnailDirectories)
      for (const dir of thumbnailDirs) {
        const created = await this.ensureDirectoryByPath(dir)
        if (!created) {
          console.error('无法创建缩略图目录:', dir)
          return false
        }
      }
      
      // 检查并创建默认数据文件
      await this.initializeDataFiles()
      return true
    } catch (error) {
      console.error('初始化存档系统失败:', error)
      return false
    }
  }

  /**
   * 设置数据目录（用于自定义存档位置）
   * @param {string} newDirectory - 新的数据目录路径
   * @returns {boolean} 设置是否成功
   */
  setDataDirectory(newDirectory) {
    try {
      console.log('=== 设置新的数据目录 ===')
      console.log('原目录:', this.dataDirectory)
      console.log('新目录:', newDirectory)
      
      // 更新主目录
      this.dataDirectory = newDirectory
      
      // 重新构建所有路径
      this.dataDirectories = {
        games: `${this.dataDirectory}/Game`,
        software: `${this.dataDirectory}/Software`,
        images: `${this.dataDirectory}/Image`,
        singleImage: `${this.dataDirectory}/SingleImage`,
        videos: `${this.dataDirectory}/Video`,
        animeSeries: `${this.dataDirectory}/AnimeSeries`,
        audios: `${this.dataDirectory}/Audio`,
        websites: `${this.dataDirectory}/Website`,
        novels: `${this.dataDirectory}/Novel`,
        settings: `${this.dataDirectory}/Settings`
      }
      
      this.filePaths = {
        games: `${this.dataDirectories.games}/games.json`,
        software: `${this.dataDirectories.software}/software.json`,
        images: `${this.dataDirectories.images}/images.json`,
        singleImage: `${this.dataDirectories.singleImage}/singleImage.json`,
        videos: `${this.dataDirectories.videos}/videos.json`,
        animeSeries: `${this.dataDirectories.animeSeries}/animeSeries.json`,
        audios: `${this.dataDirectories.audios}/audios.json`,
        websites: `${this.dataDirectories.websites}/websites.json`,
        novels: `${this.dataDirectories.novels}/novels.json`,
        settings: `${this.dataDirectories.settings}/settings.json`,
        collections: `${this.dataDirectories.settings}/collections.json`,
        user: `${this.dataDirectories.settings}/user.json`,
        achievements: `${this.dataDirectories.settings}/achievements.json`,
        backup: `${this.dataDirectory}/backup.json`
      }
      
      this.thumbnailDirectories = {
        videos: `${this.dataDirectories.videos}/Covers`,
        animeSeries: `${this.dataDirectories.animeSeries}/Covers`,
        images: `${this.dataDirectories.images}/Covers`,
        audios: `${this.dataDirectories.audios}/Covers`,
        games: `${this.dataDirectories.games}/Covers`
      }
      
      console.log('数据目录设置完成')
      console.log('新的数据目录:', this.dataDirectory)
      console.log('新的文件路径:', this.filePaths)
      
      return true
    } catch (error) {
      console.error('设置数据目录失败:', error)
      return false
    }
  }

  /**
   * 通过路径确保目录存在
   * @param {string} dirPath - 目录路径
   * @returns {Promise<boolean>} 目录创建是否成功
   */
  async ensureDirectoryByPath(dirPath) {
    try {
      if (window.electronAPI && window.electronAPI.ensureDirectory) {
        const result = await window.electronAPI.ensureDirectory(dirPath)
        return result.success
      }
      return true // 如果 Electron API 不可用，假设目录存在
    } catch (error) {
      console.error('创建目录失败:', dirPath, error)
      return false
    }
  }

  /**
   * 初始化数据文件
   * 检查文件是否存在，如果不存在则创建默认文件
   * @returns {Promise<void>}
   */
  async initializeDataFiles() {
    try {
      // console.log('=== 初始化数据文件 ===')
      
      // 检查并创建各种数据文件
      const dataTypes = ['games', 'images', 'videos', 'audios', 'websites', 'novels', 'settings', 'user', 'achievements', 'collections']
      
      for (const dataType of dataTypes) {
        const filePath = this.filePaths[dataType]
        const fileExists = await this.fileExists(filePath)
        
        if (!fileExists) {
          console.log(`创建默认 ${dataType} 文件:`, filePath)
          await this.createDefaultDataFile(dataType)
        } else {
          //文件存在，啥也不用干
          // console.log(`✅ ${dataType} 文件已存在:`, filePath)
        }
      }
    } catch (error) {
      console.error('初始化数据文件失败:', error)
      throw error
    }
  }

  /**
   * 检查文件是否存在
   * @param {string} filePath - 文件路径
   * @returns {Promise<boolean>} 文件是否存在
   */
  async fileExists(filePath) {
    try {
      if (window.electronAPI && window.electronAPI.readJsonFile) {
        const result = await window.electronAPI.readJsonFile(filePath)
        return result.success
      } else {
        // 浏览器环境下的降级处理
        return false
      }
    } catch (error) {
      return false
    }
  }

  /**
   * 创建默认数据文件
   * @param {string} dataType - 数据类型
   * @returns {Promise<boolean>} 创建是否成功
   */
  async createDefaultDataFile(dataType) {
    try {
      const filePath = this.filePaths[dataType]
      let defaultData = {}
      
      switch (dataType) {
        case 'games':
          defaultData = { games: [] }
          break
        case 'images':
          defaultData = { images: [] }
          break
        case 'videos':
          defaultData = { videos: [] }
          break
        case 'audios':
          defaultData = { audios: [] }
          break
        case 'websites':
          defaultData = { websites: [] }
          break
        case 'novels':
          defaultData = { novels: [] }
          break
        case 'settings':
          defaultData = { settings: this.defaultData.settings }
          break
        case 'user':
          defaultData = { 
            user: {
              name: '',
              joinDate: new Date().toISOString(),
              loginHistory: [], // 登录时间队列，最多2个元素：[本次登录时间, 上一次登录时间]
              checkInDays: [],
              totalUsageTime: 0 // 总使用时长（秒）
            }
          }
          break
        case 'achievements':
          defaultData = { 
            achievements: {
              unlockedAchievements: new Map(), // 存储已解锁的成就ID和状态
              lastCheckTime: new Date().toISOString()
            }
          }
          break
        case 'collections':
          defaultData = { collections: [] }
          break
        default:
          console.warn('未知的数据类型:', dataType)
          return false
      }
      
      // 写入默认数据
      if (window.electronAPI && window.electronAPI.writeJsonFile) {
        const result = await window.electronAPI.writeJsonFile(filePath, defaultData)
        if (result.success) {
          console.log(`✅ 默认 ${dataType} 文件创建成功:`, filePath)
          return true
        } else {
          console.error(`❌ 创建默认 ${dataType} 文件失败:`, result.error)
          return false
        }
      } else {
        console.warn('Electron API 不可用，无法创建默认文件')
        return false
      }
    } catch (error) {
      console.error(`创建默认 ${dataType} 文件失败:`, error)
      return false
    }
  }

  /**
   * 清理数据中的不可序列化内容
   * @param {any} data - 要清理的数据
   * @returns {any} 清理后的数据
   */
  cleanDataForSerialization(data) {
    if (data === null || data === undefined) {
      return data
    }
    
    if (typeof data === 'function') {
      return undefined // 函数无法序列化，返回 undefined
    }
    
    if (typeof data === 'symbol') {
      return undefined // Symbol 无法序列化，返回 undefined
    }
    
    if (data instanceof Date) {
      return data.toISOString() // 日期转换为字符串
    }
    
    if (data instanceof RegExp) {
      return data.toString() // 正则表达式转换为字符串
    }
    
    if (data instanceof Error) {
      return {
        name: data.name,
        message: data.message,
        stack: data.stack
      }
    }
    
    if (data instanceof Map) {
      return Object.fromEntries(data) // Map 转换为普通对象
    }
    
    if (data instanceof Set) {
      return Array.from(data) // Set 转换为数组
    }
    
    if (Array.isArray(data)) {
      return data.map(item => this.cleanDataForSerialization(item))
    }
    
    if (typeof data === 'object') {
      const cleaned = {}
      for (const [key, value] of Object.entries(data)) {
        const cleanedValue = this.cleanDataForSerialization(value)
        if (cleanedValue !== undefined) {
          cleaned[key] = cleanedValue
        }
      }
      return cleaned
    }
    
    return data
  }

  async writeJsonFile(filePath, data) {
    try {
      // 添加调试信息
      if (!filePath) {
        console.error('writeJsonFile: filePath 参数为空')
        console.error('当前 filePaths:', this.filePaths)
        throw new Error('文件路径不能为空')
      }
      
      // 备份逻辑已移到 electron.js 中统一处理，这里不再需要
      
      if (window.electronAPI && window.electronAPI.writeJsonFile) {
        // 清理数据，移除不可序列化的内容
        const cleanedData = this.cleanDataForSerialization(data)
        
        // 先序列化数据，确保可以安全传递
        let serializedData
        try {
          serializedData = JSON.parse(JSON.stringify(cleanedData))
        } catch (serializeError) {
          console.error('数据序列化失败:', serializeError)
          console.error('原始数据:', data)
          console.error('清理后数据:', cleanedData)
          throw new Error(`数据序列化失败: ${serializeError.message}`)
        }
        
        const result = await window.electronAPI.writeJsonFile(filePath, serializedData)
        return result.success
      } else {
        // 降级处理：使用 localStorage
        console.warn('Electron API 不可用，使用 localStorage 作为降级方案')
        const cleanedData = this.cleanDataForSerialization(data)
        localStorage.setItem(filePath, JSON.stringify(cleanedData))
        return true
      }
    } catch (error) {
      console.error('写入文件失败:', error)
      console.error('文件路径:', filePath)
      console.error('数据内容:', data)
      return false
    }
  }

  /**
   * 读取 JSON 文件
   * @param {string} filePath - 文件路径
   * @returns {Promise<Object|null>} 读取的数据
   */
  async readJsonFile(filePath) {
    try {
      if (window.electronAPI && window.electronAPI.readJsonFile) {
        const result = await window.electronAPI.readJsonFile(filePath)
        return result.success ? result.data : null
      } else {
        // 降级处理：使用 localStorage
        console.warn('Electron API 不可用，使用 localStorage 作为降级方案')
        const data = localStorage.getItem(filePath)
        return data ? JSON.parse(data) : null
      }
    } catch (error) {
      console.error('读取文件失败:', error)
      return null
    }
  }

  /**
   * 确保数据目录存在
   * @returns {Promise<boolean>} 目录创建是否成功
   */
  async ensureDataDirectory() {
    try {
      if (window.electronAPI && window.electronAPI.ensureDirectory) {
        const result = await window.electronAPI.ensureDirectory(this.dataDirectory)
        return result.success
      }
      return true // 如果 Electron API 不可用，假设目录存在
    } catch (error) {
      console.error('创建数据目录失败:', error)
      return false
    }
  }

  /**
   * 确保指定数据类型的目录存在
   * @param {string} dataType - 数据类型 ('games', 'images', 'videos', 'audios', 'websites', 'novels', 'settings')
   * @returns {Promise<boolean>} 目录创建是否成功
   */
  async ensureDataTypeDirectory(dataType) {
    try {
      const dirPath = this.dataDirectories[dataType]
      if (!dirPath) {
        console.error('未知的数据类型:', dataType)
        return false
      }

      if (window.electronAPI && window.electronAPI.ensureDirectory) {
        const result = await window.electronAPI.ensureDirectory(dirPath)
        return result.success
      }
      return true // 如果 Electron API 不可用，假设目录存在
    } catch (error) {
      console.error(`创建${dataType}数据目录失败:`, error)
      return false
    }
  }

  /**
   * 确保缩略图目录存在
   * @param {string} type - 数据类型 ('videos', 'images', 'audios', 'games')
   * @returns {Promise<boolean>} 目录创建是否成功
   */
  async ensureThumbnailDirectory(type) {
    try {
      const dirPath = this.thumbnailDirectories[type]
      if (!dirPath) {
        console.error('未知的缩略图类型:', type)
        return false
      }

      if (window.electronAPI && window.electronAPI.ensureDirectory) {
        const result = await window.electronAPI.ensureDirectory(dirPath)
        return result.success
      }
      return true // 如果 Electron API 不可用，假设目录存在
    } catch (error) {
      console.error('创建缩略图目录失败:', error)
      return false
    }
  }

  /**
   * 保存缩略图文件
   * @param {string} type - 数据类型 ('videos', 'images', 'audios', 'games')
   * @param {string} filename - 文件名
   * @param {string} dataUrl - base64数据URL
   * @returns {Promise<string|null>} 保存的文件路径，失败返回null
   */
  async saveThumbnail(type, filename, dataUrl) {
    try {
      // 确保目录存在
      const dirCreated = await this.ensureThumbnailDirectory(type)
      if (!dirCreated) {
        console.error('无法创建缩略图目录')
        return null
      }

      const dirPath = this.thumbnailDirectories[type]
      const filePath = `${dirPath}/${filename}`

      if (window.electronAPI && window.electronAPI.saveThumbnail) {
        const result = await window.electronAPI.saveThumbnail(filePath, dataUrl)
        if (result.success) {
          console.log('缩略图保存成功:', filePath)
          return filePath
        } else {
          console.error('缩略图保存失败:', result.error)
          return null
        }
      } else {
        console.warn('Electron API 不可用，无法保存缩略图')
        return null
      }
    } catch (error) {
      console.error('保存缩略图失败:', error)
      return null
    }
  }

  /**
   * 删除缩略图文件
   * @param {string} filePath - 缩略图文件路径
   * @returns {Promise<boolean>} 删除是否成功
   */
  async deleteThumbnail(filePath) {
    try {
      if (!filePath || filePath.startsWith('data:')) {
        // 如果是base64数据或空路径，直接返回成功
        return true
      }

      if (window.electronAPI && window.electronAPI.deleteFile) {
        const result = await window.electronAPI.deleteFile(filePath)
        return result.success
      } else {
        console.warn('Electron API 不可用，无法删除缩略图')
        return false
      }
    } catch (error) {
      console.error('删除缩略图失败:', error)
      return false
    }
  }

  /**
   * 保存合集数据到本地 JSON 文件
   * @param {Array} collections - 合集数据数组
   * @returns {Promise<boolean>} 保存是否成功
   */
  async saveCollections(collections) {
    try {
      await this.ensureDataTypeDirectory('settings')
      const data = {
        collections: collections,
        timestamp: new Date().toISOString(),
        version: this.version
      }
      const success = await this.writeJsonFile(this.filePaths.collections, data)
      if (success) {
        console.log('合集数据保存成功:', collections.length, '个合集')
      }
      return success
    } catch (error) {
      console.error('保存合集数据失败:', error)
      return false
    }
  }

  /**
   * 从本地 JSON 文件加载合集数据
   * @returns {Promise<Array>} 合集数据数组
   */
  async loadCollections() {
    try {
      const data = await this.readJsonFile(this.filePaths.collections)
      if (data && Array.isArray(data.collections)) {
        console.log('加载合集数据:', data.collections.length, '个合集')
        return data.collections
      }
      return []
    } catch (error) {
      console.error('加载合集数据失败:', error)
      return []
    }
  }

  /**
   * 串行化 settings 保存（Phase 19 Round 1，设计报告 v11 §13.1）。
   * 每个调用捕获自己的不可变深拷贝快照；A 的 IPC 完成前 B 不调用 sqliteSaveSettings；
   * A 失败不阻塞 B；每个调用返回自己的结果；只有对应 IPC 成功后才更新 committed settingsCache。
   * @param {Object} settings - 设置数据对象
   * @returns {Promise<{ok: boolean}>} 保存结果
   */
  enqueueSettingsSave(settings) {
    // 1. 入队快照克隆放入 try/catch（循环引用/BigInt/抛异常 getter 等）
    let snapshot
    try {
      snapshot = JSON.parse(JSON.stringify(settings))
    } catch {
      // 克隆失败: resolve false，不 reject，不调用 IPC，不修改 cache，不破坏 tail
      return Promise.resolve({ ok: false })
    }

    const task = this.settingsSaveTail.then(async () => {
      // 7. IPC 前的二次克隆失败也按当前 task 返回 false
      let payload
      try {
        // Full settings saves retain only the latest committed workspace-layout namespace.
        const latestLayout = isSettingsRecord(this.settingsCache?.[WORKSPACE_LAYOUT_SETTINGS_KEY])
          ? this.settingsCache[WORKSPACE_LAYOUT_SETTINGS_KEY]
          : null
        const snapshotWithLatestLayout = latestLayout !== null && Object.keys(latestLayout).length > 0
          ? { ...snapshot, [WORKSPACE_LAYOUT_SETTINGS_KEY]: latestLayout }
          : snapshot
        payload = JSON.parse(JSON.stringify(snapshotWithLatestLayout))
      } catch {
        return { ok: false }
      }

      try {
        const result = await window.electronAPI.sqliteSaveSettings(payload)
        if (!result?.ok) return { ok: false }
        // Cache exactly the payload that the successful IPC committed.
        this.settingsCache = JSON.parse(JSON.stringify(payload))
        this.settingsCacheDirty = false
        return { ok: true }
      } catch {
        return { ok: false }
      }
    })

    // 7. queue tail 吞掉链错误，后续任务继续；调用方仍获得自己的结果
    this.settingsSaveTail = task.then(
      () => undefined,
      () => undefined,
    )

    return this.trackSettingsWrite(task)
  }

  /**
   * 兼容包装: 所有既有调用方自动进入同一 FIFO 队列，保持 Promise<boolean> 契约
   * @param {Object} settings - 设置数据对象
   * @returns {Promise<boolean>} 保存是否成功
   */
  async saveSettings(settings) {
    const result = await this.enqueueSettingsSave(settings)
    return result.ok
  }

  async getWorkspaceLayout(surfaceKey: string): Promise<WorkspaceLayoutPreference | null> {
    const key = surfaceKey.trim()
    if (!key) return null
    try {
      const settings = await this.loadSettings()
      const layouts = isSettingsRecord(settings?.[WORKSPACE_LAYOUT_SETTINGS_KEY])
        ? settings[WORKSPACE_LAYOUT_SETTINGS_KEY]
        : null
      return layouts === null ? null : readWorkspaceLayout(layouts[key])
    } catch {
      return null
    }
  }

  enqueueWorkspaceLayoutPatch(
    surfaceKey: string,
    patch: WorkspaceLayoutPatch,
  ): Promise<WorkspaceLayoutSaveResult> {
    const key = surfaceKey.trim()
    const normalized = normalizeWorkspaceLayoutPatch(patch)
    if (!key || normalized === null) {
      return Promise.resolve({ ok: false, error: 'invalid-workspace-layout' })
    }

    const task = this.settingsSaveTail.then(async () => {
      const baseSettings = this.settingsCache ?? await this.loadSettings()
      const existingLayouts = isSettingsRecord(baseSettings[WORKSPACE_LAYOUT_SETTINGS_KEY])
        ? baseSettings[WORKSPACE_LAYOUT_SETTINGS_KEY]
        : {}
      const existing = isSettingsRecord(existingLayouts[key]) ? existingLayouts[key] : {}
      const nextSettings = {
        ...baseSettings,
        [WORKSPACE_LAYOUT_SETTINGS_KEY]: {
          ...existingLayouts,
          [key]: { ...existing, ...normalized },
        },
      }

      let payload: Record<string, unknown>
      try {
        const cloned = JSON.parse(JSON.stringify(nextSettings))
        if (!isSettingsRecord(cloned)) return { ok: false, error: 'settings-clone-failed' }
        payload = cloned
      } catch {
        return { ok: false, error: 'settings-clone-failed' }
      }

      try {
        const result = await window.electronAPI.sqliteSaveSettings(payload)
        if (!result?.ok) return { ok: false, error: 'settings-save-failed' }
        this.settingsCache = JSON.parse(JSON.stringify(payload))
        this.settingsCacheDirty = false
        return { ok: true }
      } catch {
        return { ok: false, error: 'settings-save-failed' }
      }
    })

    this.settingsSaveTail = task.then(
      () => undefined,
      () => undefined,
    )
    return this.trackSettingsWrite(task)
  }

  async saveWorkspaceLayout(surfaceKey: string, patch: WorkspaceLayoutPatch): Promise<boolean> {
    const result = await this.enqueueWorkspaceLayoutPatch(surfaceKey, patch)
    return result.ok
  }

  /**
   * 测试用: 重置 singleton 队列与 cache，防跨测试污染（禁止在生产代码中调用）
   */
  __resetSettingsSaveStateForTest() {
    this.settingsSaveTail = Promise.resolve()
    this.pendingSettingsWrites.clear()
    this.settingsCache = null
    this.settingsCacheDirty = false
  }

  /**
   * Read the persisted game launch-tools namespace without using defaults or cache fallbacks.
   */
  async loadGameLaunchToolsResult(): Promise<GameLaunchToolsReadResult> {
    const settingsSaveTailAtCall = this.settingsSaveTail
    try {
      await settingsSaveTailAtCall
    } catch {
      // A failed queue tail must not prevent a fresh read attempt.
    }

    try {
      if (typeof window === 'undefined') {
        return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
      }

      const electronApi = window.electronAPI
      const readSettings = electronApi?.sqliteGetSettings
      if (typeof readSettings !== 'function') {
        return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
      }

      const response: unknown = await readSettings.call(electronApi)
      if (!isPlainOrNullPrototypeRecord(response)) {
        return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
      }

      const okProperty = readOwnDataProperty(response, 'ok')
      if (okProperty.kind !== 'data' || okProperty.value !== true) {
        return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
      }

      const settingsProperty = readOwnDataProperty(response, 'settings')
      if (settingsProperty.kind !== 'data' || !isPlainOrNullPrototypeRecord(settingsProperty.value)) {
        return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
      }

      return readGameLaunchToolsNamespace(settingsProperty.value)
    } catch {
      return { ok: false, code: 'GAME_LAUNCH_TOOLS_READ_FAILED' }
    }
  }

  /**
   * 从 SQLite 加载设置数据
   * @returns {Promise<Object>} 设置数据对象
   */
  async loadSettings() {
    // 优先使用缓存，减少数据库读取
    if (this.settingsCache) {
      console.log('从缓存加载设置数据')
      return JSON.parse(JSON.stringify(this.settingsCache))
    }

    // 只从 SQLite 读取
    if (!window.electronAPI || !window.electronAPI.sqliteGetSettings) {
      console.error('当前环境无法访问 SQLite（请使用 Electron 运行），返回默认设置')
      this.settingsCache = this.defaultData.settings
      return JSON.parse(JSON.stringify(this.defaultData.settings))
    }

    try {
      const result = await window.electronAPI.sqliteGetSettings()
      if (result?.ok && result.settings) {
        console.log('从 SQLite 加载设置数据成功')
        const sqliteSettings = result.settings
        const resultSettings = { ...this.defaultData.settings, ...sqliteSettings }
        this.settingsCache = resultSettings
        return JSON.parse(JSON.stringify(resultSettings))
      } else {
        // SQLite 中未找到设置数据，返回默认设置
        console.log('SQLite 中未找到设置数据，使用默认设置')
        this.settingsCache = this.defaultData.settings
        return JSON.parse(JSON.stringify(this.defaultData.settings))
      }
    } catch (error) {
      console.error('从 SQLite 加载设置失败:', error)
      // 出错时返回默认设置
      this.settingsCache = this.defaultData.settings
      return JSON.parse(JSON.stringify(this.defaultData.settings))
    }
  }

  /**
   * 保存页面排序方式
   * @param {string} pageType - 页面类型 ('games', 'images', 'videos', 'novels', 'websites', 'audio')
   * @param {string} sortBy - 排序方式
   * @returns {Promise<boolean>} 保存是否成功
   */
  async saveSortSetting(pageType, sortBy) {
    try {
      const settings = await this.loadSettings()
      if (settings) {
        if (!settings.sortSettings) {
          settings.sortSettings = {}
        }
        settings.sortSettings[pageType] = sortBy
        const success = await this.saveSettings(settings)
        if (success) {
          console.log(`✅ 已保存${pageType}页面排序方式:`, sortBy)
        }
        return success
      }
      return false
    } catch (error) {
      console.error(`保存${pageType}页面排序方式失败:`, error)
      return false
    }
  }

  /**
   * 获取页面排序方式
   * @param {string} pageType - 页面类型 ('games', 'images', 'videos', 'novels', 'websites', 'audio')
   * @returns {Promise<string>} 排序方式
   */
  async getSortSetting(pageType) {
    try {
      const settings = await this.loadSettings()
      if (settings && settings.sortSettings && settings.sortSettings[pageType]) {
        console.log(`✅ 加载${pageType}页面排序方式:`, settings.sortSettings[pageType])
        return settings.sortSettings[pageType]
      }
      return 'name' // 默认按名称排序
    } catch (error) {
      console.error(`获取${pageType}页面排序方式失败:`, error)
      return 'name'
    }
  }

  /**
   * 保存页面布局缩放设置
   * @param {string} pageType - 页面类型 ('games', 'images', 'videos', 'novels', 'websites', 'audio')
   * @param {number} scale - 缩放比例 (50-200)
   * @returns {Promise<boolean>} 保存是否成功
   */
  async saveLayoutSetting(pageType, scale) {
    try {
      const settings = await this.loadSettings()
      if (settings) {
        if (!settings.layoutSettings) {
          settings.layoutSettings = {}
        }
        settings.layoutSettings[pageType] = scale
        const success = await this.saveSettings(settings)
        if (success) {
          console.log(`✅ 已保存${pageType}页面布局缩放:`, scale)
        }
        return success
      }
      return false
    } catch (error) {
      console.error(`保存${pageType}页面布局缩放失败:`, error)
      return false
    }
  }

  /**
   * 获取页面布局缩放设置
   * @param {string} pageType - 页面类型 ('games', 'images', 'videos', 'novels', 'websites', 'audio')
   * @returns {Promise<number>} 缩放比例
   */
  async getLayoutSetting(pageType) {
    try {
      const settings = await this.loadSettings()
      if (settings && settings.layoutSettings && settings.layoutSettings[pageType] !== undefined) {
        console.log(`✅ 加载${pageType}页面布局缩放:`, settings.layoutSettings[pageType])
        return settings.layoutSettings[pageType]
      }
      return 100 // 默认100%
    } catch (error) {
      console.error(`获取${pageType}页面布局缩放失败:`, error)
      return 100
    }
  }

  /**
   * 保存用户资料数据到 SQLite
   * @param {Object} userProfile - 用户资料数据对象
   * @returns {Promise<boolean>} 保存是否成功
   */
  async saveUserProfile(userProfile) {
    try {
      // 只保存到 SQLite
      if (!window.electronAPI || !window.electronAPI.sqliteSaveUser) {
        console.error('当前环境无法访问 SQLite 保存功能（请使用 Electron 运行）')
        return false
      }
      
      const profileSnapshot = JSON.parse(JSON.stringify(userProfile))
      const sqliteResult = await window.electronAPI.sqliteSaveUser(profileSnapshot)
      if (sqliteResult?.ok) {
        try {
          window.dispatchEvent(new CustomEvent('grm:user-profile-saved'))
        } catch (notificationError) {
          // The SQLite write is already committed; notification failure must not reverse it.
          try {
            console.error('用户资料保存通知失败:', notificationError)
          } catch {
            // Keep notification diagnostics isolated from the committed save result.
          }
        }
        console.log('用户资料已保存到 SQLite')
        return true
      } else {
        console.error('保存用户资料到 SQLite 失败:', sqliteResult?.message)
        return false
      }
    } catch (error) {
      console.error('保存用户资料失败:', error)
      return false
    }
  }

  /**
   * 从 SQLite 加载用户资料数据
   * @param {Object} [options] - 用户资料读取策略
   * @param {boolean} [options.rejectOnReadFailure] - 任何读取失败时拒绝，优先于可信读取模式
   * @param {boolean} [options.requireTrustedRead] - 仅接受明确成功的对象或明确的无记录结果
   * @returns {Promise<Object>} 用户资料数据对象
   */
  async loadUserProfile(options?: { rejectOnReadFailure?: boolean; requireTrustedRead?: boolean }) {
    const rejectOnReadFailure = options?.rejectOnReadFailure === true
    const requireTrustedRead = options?.requireTrustedRead === true
    // 只从 SQLite 读取
    if (!window.electronAPI || !window.electronAPI.sqliteGetUser) {
      console.error('当前环境无法访问 SQLite（请使用 Electron 运行），返回默认用户资料')
      if (rejectOnReadFailure || requireTrustedRead) {
        throw new Error('当前环境无法访问 SQLite 用户资料读取功能')
      }
      return {
        name: '',
        joinDate: new Date().toISOString(),
        loginHistory: [], // 登录时间队列，最多2个元素：[本次登录时间, 上一次登录时间]
        checkInDays: [],
        totalUsageTime: 0 // 总使用时长（秒）
      }
    }

    try {
      const result = await window.electronAPI.sqliteGetUser()
      if (requireTrustedRead && !rejectOnReadFailure) {
        const hasTrustedProfile = result?.ok === true
          && typeof result.user === 'object'
          && result.user !== null
          && !Array.isArray(result.user)
        const isExplicitlyMissing = result?.ok === false && result.code === 'USER_NOT_FOUND'
        if (!hasTrustedProfile && !isExplicitlyMissing) {
          throw new Error('SQLite 用户资料读取结果无法确认')
        }
      }
      if (result?.ok && result.user) {
        if (rejectOnReadFailure
          && (typeof result.user !== 'object' || result.user === null || Array.isArray(result.user))) {
          throw new Error('SQLite 返回的用户资料格式无效')
        }
        console.log('从 SQLite 加载用户资料成功')
        const maximumAvatarDataUrlLength = 4 * Math.ceil((2 * 1024 * 1024) / 3) + 64
        const avatarDataUrl = result.user.avatarDataUrl
        const hasValidAvatarDataUrl = typeof avatarDataUrl === 'string'
          && avatarDataUrl.length <= maximumAvatarDataUrlLength
          && /^data:image\/(png|jpeg|webp);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/.test(avatarDataUrl)
        // 确保所有必需字段存在
        const userProfile = {
          name: result.user.name || '',
          joinDate: result.user.joinDate || new Date().toISOString(),
          loginHistory: result.user.loginHistory || [],
          checkInDays: result.user.checkInDays || [],
          totalUsageTime: result.user.totalUsageTime || 0,
          ...(hasValidAvatarDataUrl ? { avatarDataUrl } : {})
        }
        return userProfile
      } else {
        // SQLite 中未找到用户数据，返回默认用户资料
        console.log('SQLite 中未找到用户数据，使用默认用户资料')
        if (rejectOnReadFailure) {
          throw new Error('SQLite 未返回有效的用户资料记录')
        }
        return {
          name: '',
          joinDate: new Date().toISOString(),
          loginHistory: [], // 登录时间队列，最多2个元素：[本次登录时间, 上一次登录时间]
          checkInDays: [],
          totalUsageTime: 0 // 总使用时长（秒）
        }
      }
    } catch (error) {
      console.error('从 SQLite 加载用户资料失败:', error)
      if (rejectOnReadFailure || requireTrustedRead) throw error
      // 出错时返回默认用户资料
      return {
        name: '',
        joinDate: new Date().toISOString(),
        loginHistory: [], // 登录时间队列，最多2个元素：[本次登录时间, 上一次登录时间]
        checkInDays: [],
        totalUsageTime: 0 // 总使用时长（秒）
      }
    }
  }


  /**
   * 从文件导入用户数据
   * @param {File} file - 要导入的文件
   * @returns {Promise<Object>} 导入结果
   */
  async importUserData(file) {
    try {
      const text = await file.text()
      const data = JSON.parse(text)
      
      // 验证数据格式
      if (!data.type || data.type !== 'user' || !data.data) {
        throw new Error('无效的用户数据文件格式')
      }

      const result = {
        success: true,
        imported: {
          user: false
        },
        errors: []
      }

      // 导入用户数据
      if (data.data && typeof data.data === 'object') {
        if (await this.saveUserProfile(data.data)) {
          result.imported.user = true
        } else {
          result.errors.push('用户数据导入失败')
        }
      }

      console.log('用户数据导入成功:', result)
      return result
    } catch (error) {
      console.error('导入用户数据失败:', error)
      return {
        success: false,
        error: error.message,
        imported: { user: false },
        errors: [error.message]
      }
    }
  }

  /**
   * 保存成就状态数据到本地 JSON 文件
   * @param {Object} achievementStates - 成就状态数据对象
   * @returns {Promise<boolean>} 保存是否成功
   */
  async saveAchievementStates(achievementStates) {
    try {
      await this.ensureDataTypeDirectory('settings')
      
      const data = {
        achievements: achievementStates,
        timestamp: new Date().toISOString(),
        version: this.version
      }
      
      const success = await this.writeJsonFile(this.filePaths.achievements, data)
      if (success) {
        console.log('成就状态保存成功')
      }
      return success
    } catch (error) {
      console.error('保存成就状态失败:', error)
      return false
    }
  }

  /**
   * 从本地 JSON 文件加载成就状态数据
   * @returns {Promise<Object>} 成就状态数据对象
   */
  async loadAchievementStates() {
    try {
      const data = await this.readJsonFile(this.filePaths.achievements)
      if (data && data.achievements) {
        console.log('成就状态加载成功')
        // 将Map对象从普通对象转换回来
        const achievementStates = data.achievements
        if (achievementStates.unlockedAchievements && typeof achievementStates.unlockedAchievements === 'object') {
          achievementStates.unlockedAchievements = new Map(Object.entries(achievementStates.unlockedAchievements))
        } else {
          achievementStates.unlockedAchievements = new Map()
        }
        return achievementStates
      }
      
      // 如果文件不存在，返回默认成就状态
      console.log('成就状态文件不存在，返回默认状态')
      return {
        unlockedAchievements: new Map(),
        lastCheckTime: new Date().toISOString()
      }
    } catch (error) {
      console.error('加载成就状态失败:', error)
      return {
        unlockedAchievements: new Map(),
        lastCheckTime: new Date().toISOString()
      }
    }
  }

  /**
   * 更新单个成就的解锁状态
   * @param {string} achievementId - 成就ID
   * @param {boolean} unlocked - 是否已解锁
   * @returns {Promise<boolean>} 更新是否成功
   */
  async updateAchievementState(achievementId, unlocked) {
    try {
      const achievementStates = await this.loadAchievementStates()
      achievementStates.unlockedAchievements.set(achievementId, unlocked)
      achievementStates.lastCheckTime = new Date().toISOString()
      
      return await this.saveAchievementStates(achievementStates)
    } catch (error) {
      console.error('更新成就状态失败:', error)
      return false
    }
  }

  /**
   * 批量更新成就解锁状态
   * @param {Map} newAchievementStates - 新的成就状态Map
   * @returns {Promise<boolean>} 更新是否成功
   */
  async updateAchievementStates(newAchievementStates) {
    try {
      const achievementStates = await this.loadAchievementStates()
      
      // 更新所有成就状态
      newAchievementStates.forEach((unlocked, achievementId) => {
        achievementStates.unlockedAchievements.set(achievementId, unlocked)
      })
      
      achievementStates.lastCheckTime = new Date().toISOString()
      
      return await this.saveAchievementStates(achievementStates)
    } catch (error) {
      console.error('批量更新成就状态失败:', error)
      return false
    }
  }

  /**
   * 检查成就是否已解锁
   * @param {string} achievementId - 成就ID
   * @returns {Promise<boolean>} 是否已解锁
   */
  async isAchievementUnlocked(achievementId) {
    try {
      const achievementStates = await this.loadAchievementStates()
      return achievementStates.unlockedAchievements.get(achievementId) || false
    } catch (error) {
      console.error('检查成就状态失败:', error)
      return false
    }
  }

  /**
   * 获取所有已解锁的成就ID列表
   * @returns {Promise<Array>} 已解锁的成就ID数组
   */
  async getUnlockedAchievementIds() {
    try {
      const achievementStates = await this.loadAchievementStates()
      const unlockedIds = []
      
      achievementStates.unlockedAchievements.forEach((unlocked, achievementId) => {
        if (unlocked) {
          unlockedIds.push(achievementId)
        }
      })
      
      return unlockedIds
    } catch (error) {
      console.error('获取已解锁成就列表失败:', error)
      return []
    }
  }

  /**
   * 开始使用时长跟踪
   * @returns {Promise<boolean>} 开始跟踪是否成功
   */
  async startUsageTracking() {
    try {
      const userProfile = await this.loadUserProfile({ requireTrustedRead: true })
      
      // 确保 loginHistory 数组存在
      if (!userProfile.loginHistory) {
        userProfile.loginHistory = []
      }
      
      const now = new Date().toISOString()
      
      // Previously saved totals are authoritative. Login history is not a running
      // clock: recovering time from it counts offline hours and double-counts checkpoints.

      // 更新登录历史队列：将旧的 loginHistory[0] 移到 [1]（作为上一次登录时间）
      // 将当前时间设为 loginHistory[0]（作为本次登录时间）
      if (userProfile.loginHistory.length > 0) {
        // 如果有旧的登录时间，将其移到 [1] 位置
        userProfile.loginHistory[1] = userProfile.loginHistory[0]
        // 确保数组长度不超过2
        userProfile.loginHistory = userProfile.loginHistory.slice(0, 2)
      }
      // 将当前登录时间设为 [0]
      userProfile.loginHistory[0] = now
      // 确保数组长度不超过2（防止数组意外扩展）
      if (userProfile.loginHistory.length > 2) {
        userProfile.loginHistory = userProfile.loginHistory.slice(0, 2)
      }
      
      if (!(await this.saveUserProfile(userProfile))) {
        return false
      }
      this.usageCheckpointAt = new Date(now).getTime()
      this.usageCheckpointSession = now
      console.log('开始使用时长跟踪')
      
      return true
    } catch (error) {
      console.error('开始使用时长跟踪失败:', error)
      return false
    }
  }

  /**
   * 结束使用时长跟踪并更新总时长
   * @returns {Promise<boolean>} 结束跟踪是否成功
   */
  endUsageTracking(): Promise<boolean> {
    return this.checkpointUsageTracking()
  }

  /** Persist elapsed time without ending the session; cancelled exits can keep running. */
  checkpointUsageTracking(): Promise<boolean> {
    if (this.usageCheckpointInFlight) return this.usageCheckpointInFlight
    const operation = (async () => {
      try {
        const userProfile = await this.loadUserProfile({ requireTrustedRead: true })
        const loginTime = userProfile.loginHistory?.[0]
        if (!loginTime) return true
        const start = this.usageCheckpointSession === loginTime && this.usageCheckpointAt !== null
          ? this.usageCheckpointAt : new Date(loginTime).getTime()
        const now = Date.now()
        if (!Number.isFinite(start)) return false
        const seconds = Math.max(0, Math.floor((now - start) / 1000))
        if (seconds === 0) return true
        const snapshot = { ...userProfile, totalUsageTime: (Number(userProfile.totalUsageTime) || 0) + seconds }
        if (!(await this.saveUserProfile(snapshot))) return false
        // Only advance after the write is confirmed; retry cannot double-count it.
        this.usageCheckpointAt = start + seconds * 1000
        this.usageCheckpointSession = loginTime
        return true
      } catch (error) {
        console.error('使用时长保存失败:', error)
        return false
      }
    })()
    this.usageCheckpointInFlight = operation
    void operation.finally(() => { if (this.usageCheckpointInFlight === operation) this.usageCheckpointInFlight = null })
    return operation
  }

  /**
   * 获取当前会话使用时长（秒）
   * @returns {Promise<number>} 当前会话使用时长
   */
  async getCurrentSessionDuration() {
    try {
      const userProfile = await this.loadUserProfile()
      
      // 使用 loginHistory[0] 作为当前会话开始时间
      if (userProfile.loginHistory && userProfile.loginHistory.length > 0 && userProfile.loginHistory[0]) {
        const sessionStart = new Date(userProfile.loginHistory[0])
        const now = new Date()
        return Math.floor((now.getTime() - sessionStart.getTime()) / 1000)
      }
      
      return 0
    } catch (error) {
      console.error('获取当前会话时长失败:', error)
      return 0
    }
  }

  /** Read the full current session and total with already-checkpointed seconds reconciled. */
  async getUsageTimeSnapshot(): Promise<{ sessionSeconds: number; totalSeconds: number }> {
    const pendingCheckpoint = this.usageCheckpointInFlight
    if (pendingCheckpoint) await pendingCheckpoint

    const userProfile = await this.loadUserProfile({ requireTrustedRead: true })
    const persistedTotalSeconds = Number(userProfile.totalUsageTime) || 0
    const loginTime = userProfile.loginHistory?.[0]
    if (!loginTime) return { sessionSeconds: 0, totalSeconds: persistedTotalSeconds }

    const sessionStart = new Date(loginTime).getTime()
    if (!Number.isFinite(sessionStart)) throw new Error('当前会话开始时间无效')

    const now = Date.now()
    const sessionSeconds = Math.max(0, Math.floor((now - sessionStart) / 1000))
    const checkpointStart = this.usageCheckpointSession === loginTime && this.usageCheckpointAt !== null
      ? this.usageCheckpointAt
      : sessionStart
    if (!Number.isFinite(checkpointStart)) throw new Error('当前使用时长checkpoint起点无效')

    const uncheckpointedSeconds = Math.max(0, Math.floor((now - checkpointStart) / 1000))
    return {
      sessionSeconds,
      totalSeconds: persistedTotalSeconds + uncheckpointedSeconds,
    }
  }

  /**
   * 获取总使用时长（秒）
   * @returns {Promise<number>} 总使用时长
   */
  async getTotalUsageTime() {
    try {
      const userProfile = await this.loadUserProfile()
      return userProfile.totalUsageTime || 0
    } catch (error) {
      console.error('获取总使用时长失败:', error)
      return 0
    }
  }

  /**
   * 格式化使用时长显示
   * @param {number} seconds - 秒数
   * @returns {string} 格式化后的时长字符串
   */
  formatUsageTime(seconds) {
    if (seconds < 60) {
      return `${seconds}秒`
    } else if (seconds < 3600) {
      const minutes = Math.floor(seconds / 60)
      const remainingSeconds = seconds % 60
      return remainingSeconds > 0 ? `${minutes}分${remainingSeconds}秒` : `${minutes}分钟`
    } else if (seconds < 86400) {
      const hours = Math.floor(seconds / 3600)
      const minutes = Math.floor((seconds % 3600) / 60)
      return minutes > 0 ? `${hours}小时${minutes}分钟` : `${hours}小时`
    } else {
      const days = Math.floor(seconds / 86400)
      const hours = Math.floor((seconds % 86400) / 3600)
      return hours > 0 ? `${days}天${hours}小时` : `${days}天`
    }
  }

  /**
   * 备份整个存档目录
   * @param {number} maxBackups - 保留的备份数量，默认5个
   * @returns {Promise<{success: boolean, backupPath?: string, error?: string}>} 备份结果
   */
  async backupEntireSaveData(maxBackups = 5) {
    try {
      if (!window.electronAPI || !window.electronAPI.backupSaveDataDirectory) {
        return { success: false, error: 'Electron API 不可用' }
      }

      const result = await window.electronAPI.backupSaveDataDirectory(this.dataDirectory, maxBackups)
      if (result.success) {
        console.log('✅ 整个存档备份成功:', result.backupPath)
        return { success: true, backupPath: result.backupPath }
      } else {
        console.error('备份整个存档失败:', result.error)
        return { success: false, error: result.error }
      }
    } catch (error) {
      console.error('备份整个存档失败:', error)
      return { success: false, error: error.message }
    }
  }

  /**
   * 删除页面数据
   * @param {string} pageId - 页面ID
   * @returns {Promise<boolean>} 是否删除成功
   */
  async deletePageData(pageId) {
    // 检查是否为默认页面类型
    if (this.filePaths[pageId]) {
      console.warn('无法删除默认页面数据:', pageId)
      return false
    }

    // 自定义页面
    const customDir = `${this.dataDirectory}/CustomPages/${pageId}`
    
    if (window.electronAPI && window.electronAPI.deleteDirectory) {
      const result = await window.electronAPI.deleteDirectory(customDir)
      return result.success
    }
    
    return false
  }
}

// 创建单例实例
const saveManager = new SaveManager()

export default saveManager
