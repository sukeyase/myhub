/**
 * ZIP 压缩与已支持格式解压入口。
 * 只规划并提示目标；文件操作由现有 Electron archive IPC 负责。
 */
import { type Ref } from 'vue'
import notify from '../utils/NotificationService'
import confirmService from '../utils/ConfirmService'

const ARCHIVE_EXTENSIONS = ['.zip', '.rar', '.7z', '.tar', '.gz', '.tar.gz', '.bz2', '.tar.bz2', '.xz', '.tar.xz']
const BASIC_EXTRACT_EXTENSIONS = ['.zip', '.cbz', '.7z']

export interface ArchiveOperationResult {
  success: boolean
  code?: string
  archivePath?: string
  outputPath?: string
  outputDir?: string
  message?: string
  error?: string
  requiresPassword?: boolean
  partialOutput?: string
  warning?: string
}

export interface ArchiveItem {
  name: string
  path: string
  isArchive?: boolean
  isCurrent?: () => boolean
}

export interface ArchiveOptions {
  isElectronEnvironment: Ref<boolean>
  trackOperation?: (operation: Promise<ArchiveOperationResult>) => Promise<ArchiveOperationResult>
}

type PathParts = { parent: string; name: string }
type ArchiveSource = PathParts & { path: string }
type Operation = 'compress' | 'extract'
type Destination = 'choose' | 'beside'

export function isArchiveFile(filePath: string | null | undefined): boolean {
  if (!filePath || typeof filePath !== 'string') return false
  const fileName = filePath.toLowerCase()
  return ARCHIVE_EXTENSIONS.some(ext => fileName.endsWith(ext))
}

export function isBasicExtractArchiveFile(filePath: string | null | undefined): boolean {
  if (!filePath || typeof filePath !== 'string') return false
  const fileName = filePath.toLowerCase()
  return BASIC_EXTRACT_EXTENSIONS.some(ext => fileName.endsWith(ext))
}

/** Backend archive APIs accept absolute Windows drive paths and UNC paths only. */
export function isLocalArchivePath(filePath: string | null | undefined): boolean {
  if (!filePath || typeof filePath !== 'string') return false
  const value = filePath.trim()
  if (!value || /^\\\\[?.]\\/.test(value)) return false
  return /^[a-zA-Z]:[\\/]/.test(value) || /^\\\\[^\\/]+[\\/][^\\/]+(?:[\\/]|$)/.test(value)
}

function pathParts(filePath: string): PathParts | null {
  if (!isLocalArchivePath(filePath)) return null
  const value = filePath.trim()
  const clean = value.replace(/[\\/]+$/, '')
  if (!clean || /^[a-zA-Z]:$/.test(clean) || /^\\\\[^\\/]+[\\/][^\\/]+$/.test(clean)) return null

  const separator = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'))
  if (separator < 0) return null
  const name = clean.slice(separator + 1)
  if (!name || name === '.' || name === '..') return null

  let parent = clean.slice(0, separator)
  if (separator === 2 && /^[a-zA-Z]:/.test(clean)) parent = clean.slice(0, 3)
  if (!parent) parent = clean.slice(0, 1)
  return { parent, name }
}

export function isValidArchiveSourcePath(filePath: string | null | undefined): boolean {
  return typeof filePath === 'string' && pathParts(filePath) !== null
}

function joinPath(directory: string, name: string): string {
  if (directory.endsWith('\\') || directory.endsWith('/')) return directory + name
  return directory + (directory.includes('\\') ? '\\' : '/') + name
}

function archiveStem(name: string): string | null {
  const extensionIndex = name.lastIndexOf('.')
  return extensionIndex > 0 ? name.slice(0, extensionIndex) : null
}

function itemIsCurrent(item: ArchiveItem): boolean {
  try {
    return item.isCurrent?.() !== false
  } catch {
    return false
  }
}

function toastUnavailable(action: '压缩' | '解压'): void {
  notify.toast('error', action + '失败', '当前环境不支持文件夹选择或归档功能')
}

function failureMessage(result: ArchiveOperationResult, fallback: string): string {
  if (result.code === 'OUTPUT_EXISTS') return '目标已存在，请选择其他位置。原有文件或目录未覆盖。'
  if (result.requiresPassword || result.code === 'PASSWORD_REQUIRED' || result.code === 'PASSWORD_INCORRECT') {
    return '该压缩包需要密码，请使用外部工具解压。'
  }
  const message = result.error || fallback
  return result.partialOutput
    ? message + '；部分结果可能留在：' + result.partialOutput
    : message
}

export function useArchive(options: ArchiveOptions) {
  const { isElectronEnvironment } = options

  async function requestArchiveOperation(
    operation: () => Promise<ArchiveOperationResult>,
  ): Promise<ArchiveOperationResult> {
    const normalized = Promise.resolve()
      .then(operation)
      .catch((): ArchiveOperationResult => ({
        success: false,
        code: 'ARCHIVE_FAILED',
        error: '压缩或解压操作失败，请重试。',
      }))
    return options.trackOperation ? options.trackOperation(normalized) : normalized
  }

  async function inspectSource(
    filePath: string,
    action: '压缩' | '解压',
    requireFile: boolean,
    item: ArchiveItem,
    plannedParts?: PathParts,
  ): Promise<ArchiveSource | null> {
    if (!itemIsCurrent(item)) return null
    if (!isElectronEnvironment.value || !isLocalArchivePath(filePath)) {
      notify.toast('error', action + '失败', '只支持可访问的本地文件或文件夹')
      return null
    }

    const parts = plannedParts ?? pathParts(filePath)
    if (!parts) {
      notify.toast('error', action + '失败', '源路径无效或指向磁盘根目录')
      return null
    }
    if (!window.electronAPI?.getFileStats) {
      toastUnavailable(action)
      return null
    }

    try {
      const stats = await window.electronAPI.getFileStats(filePath)
      if (!itemIsCurrent(item)) return null
      if (!stats.success || (stats.isFile !== true && stats.isDirectory !== true)) {
        notify.toast('error', action + '失败', stats.error || '源文件或文件夹不存在或无法访问')
        return null
      }
      if (requireFile && stats.isFile !== true) {
        notify.toast('warning', '无法解压', '解压源必须是 ZIP、CBZ 或 7Z 文件')
        return null
      }
      return {
        ...parts,
        path: filePath,
      }
    } catch {
      if (itemIsCurrent(item)) notify.toast('error', action + '失败', '无法读取源文件或文件夹')
      return null
    }
  }

  async function outputIsAvailable(outputPath: string, action: '压缩' | '解压', item: ArchiveItem): Promise<boolean> {
    if (!itemIsCurrent(item)) return false
    if (!window.electronAPI?.checkFileExists) {
      toastUnavailable(action)
      return false
    }
    try {
      const result = await window.electronAPI.checkFileExists(outputPath)
      if (!itemIsCurrent(item)) return false
      if (!result.success) {
        notify.toast('error', action + '失败', result.error || '无法检查目标位置')
        return false
      }
      if (result.exists) {
        notify.toast('warning', '目标已存在', '不会覆盖已有文件或目录，请选择其他位置或取消。')
        return false
      }
      return true
    } catch {
      if (itemIsCurrent(item)) notify.toast('error', action + '失败', '无法检查目标位置')
      return false
    }
  }

  async function chooseTargetParent(action: '压缩' | '解压', item: ArchiveItem): Promise<string | null> {
    if (!itemIsCurrent(item)) return null
    if (!isElectronEnvironment.value || !window.electronAPI?.selectFolder) {
      toastUnavailable(action)
      return null
    }
    try {
      const result = await window.electronAPI.selectFolder()
      if (!itemIsCurrent(item) || !result.success || !result.path) return null
      if (!isLocalArchivePath(result.path)) {
        notify.toast('error', action + '失败', '选择的目标文件夹路径无效')
        return null
      }
      return result.path
    } catch {
      if (itemIsCurrent(item)) notify.toast('error', action + '失败', '无法选择目标文件夹')
      return null
    }
  }

  async function runAction(item: ArchiveItem, operation: Operation, destination: Destination): Promise<void> {
    if (!itemIsCurrent(item)) return
    const extracting = operation === 'extract'
    const action = extracting ? '解压' : '压缩'
    const api = window.electronAPI
    const nativeOperation = extracting ? api?.extractArchive : api?.compressFile
    if (!nativeOperation) {
      toastUnavailable(action)
      return
    }
    if (extracting && !isBasicExtractArchiveFile(item.path)) {
      notify.toast('warning', '无法解压', '仅支持 ZIP、CBZ 和 7Z 压缩包。')
      return
    }

    const source = await inspectSource(item.path, action, extracting, item)
    if (!source || !itemIsCurrent(item)) return
    const targetName = extracting ? archiveStem(source.name) : source.name + '.zip'
    if (!targetName) {
      notify.toast('error', '解压失败', '无法从压缩包磁盘名称生成目标文件夹')
      return
    }

    const parent = destination === 'beside' ? source.parent : await chooseTargetParent(action, item)
    if (!parent || !itemIsCurrent(item)) return
    const output = joinPath(parent, targetName)
    if (!await outputIsAvailable(output, action, item) || !itemIsCurrent(item)) return

    const description = extracting ? '解压到新文件夹' : '压缩为 ZIP'
    const title = '确认' + action + (destination === 'beside' ? '到所在目录' : '')
    const confirmed = await confirmService.confirm(
      '操作：' + description + '\n资源：' + item.name +
        '\n源：' + source.path + '\n输出：' + output + '\n目标已存在时不会覆盖。',
      title,
    )
    if (!confirmed || !itemIsCurrent(item)) return

    const rechecked = await inspectSource(source.path, action, extracting, item, source)
    if (!rechecked || !await outputIsAvailable(output, action, item) || !itemIsCurrent(item)) return
    notify.toast('info', '正在' + action, '正在' + action + ' ' + item.name + '…')
    const result = await requestArchiveOperation(() => nativeOperation(source.path, output))
    if (!itemIsCurrent(item)) return
    if (!result.success) {
      notify.toast('error', action + '失败', failureMessage(result, action + '过程中发生错误'))
      return
    }

    const actualOutput = (extracting ? result.outputDir : result.archivePath) || result.outputPath || output
    const suffix = result.warning
      ? '；' + result.warning + (result.partialOutput ? '：' + result.partialOutput : '')
      : ''
    const prefix = extracting ? '文件已解压到：' : 'ZIP 已保存到：'
    notify.toast('success', action + '成功', prefix + actualOutput + suffix)
  }

  return {
    compressFile: (item: ArchiveItem) => runAction(item, 'compress', 'choose'),
    compressFileToCurrentDir: (item: ArchiveItem) => runAction(item, 'compress', 'beside'),
    extractArchive: (item: ArchiveItem) => runAction(item, 'extract', 'choose'),
    extractArchiveToCurrentDir: (item: ArchiveItem) => runAction(item, 'extract', 'beside'),
  }
}
