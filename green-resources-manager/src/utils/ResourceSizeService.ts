import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { isArchiveFile } from '../composables/useArchive'

interface ResourceSizeTarget {
  resourcePath?: unknown
  executablePath?: unknown
  folderSize?: unknown
}

type SizeBridge = Pick<NonNullable<Window['electronAPI']>, 'getFileStats' | 'getFolderSize'>

function resourceFilePath(resource: ResourceSizeTarget): string {
  for (const field of [resource.resourcePath, resource.executablePath]) {
    const value = BaseResources.extractPrimitiveValue(field)
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function containingDirectory(filePath: string): string {
  const posixAbsolute = filePath.startsWith('/') && !filePath.startsWith('//')
  const slash = posixAbsolute
    ? filePath.lastIndexOf('/')
    : Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))

  if (slash < 0) return ''
  const parent = filePath.slice(0, slash)
  return slash === 0 || /^[a-z]:$/i.test(parent) ? filePath.slice(0, slash + 1) : parent
}

function bytes(result: { success: boolean; size?: number } | undefined): number | null {
  const size = result?.success ? result.size : undefined
  return typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : null
}

async function probeSize(
  api: SizeBridge,
  resource: ResourceSizeTarget,
  includeContainingDirectory: boolean,
  folderSize: (directory: string) => ReturnType<SizeBridge['getFolderSize']> | undefined = directory => api.getFolderSize?.(directory),
): Promise<number | null> {
  const filePath = resourceFilePath(resource)
  if (!filePath || !api.getFileStats) return null

  try {
    const stats = await api.getFileStats(filePath)
    if (!stats?.success) return null

    const fileBytes = bytes(stats)
    if (isArchiveFile(filePath)) return fileBytes
    if (stats.isDirectory) return bytes(await folderSize(filePath))

    const parent = includeContainingDirectory && fileBytes !== null ? containingDirectory(filePath) : ''
    if (!parent) return fileBytes

    return bytes(await folderSize(parent)) ?? fileBytes
  } catch {
    return null
  }
}

export async function calculateResourceSize(
  resource: ResourceSizeTarget,
  isElectronEnvironment: boolean,
  includeContainingDirectory = false,
): Promise<number | null> {
  const api = isElectronEnvironment ? window.electronAPI : undefined
  return api ? probeSize(api, resource, includeContainingDirectory) : null
}

export function updateResourceSize(resource: ResourceSizeTarget, size: number | null): void {
  if (size === null) return

  const field = resource.folderSize
  if (field && typeof field === 'object' && 'value' in field) {
    field.value = size
  } else {
    resource.folderSize = size
  }
}

export async function calculateAndUpdateResourceSize(
  resource: ResourceSizeTarget,
  isElectronEnvironment: boolean,
  includeContainingDirectory = false,
): Promise<boolean> {
  const size = await calculateResourceSize(resource, isElectronEnvironment, includeContainingDirectory)
  if (size === null) return false

  updateResourceSize(resource, size)
  return true
}

export interface ResourceSizeCommitGate {
  isAlive: () => boolean
  commit: (resource: unknown, size: number) => boolean
}

export async function calculateResourceSizesBatch(
  resources: readonly ResourceSizeTarget[],
  isElectronEnvironment: boolean,
  includeContainingDirectory = false,
  onProgress?: (current: number, total: number) => void,
  gate?: ResourceSizeCommitGate,
): Promise<number> {
  const api = isElectronEnvironment ? window.electronAPI : undefined
  if (!api) return 0
  if (!gate) {
    console.warn('[ResourceSizeService] 缺少提交门禁，未启动批量探测')
    return 0
  }
  const total = resources.length
  const files = new Map<string, Promise<number | null>>()
  const directories = new Map<string, Promise<Awaited<ReturnType<SizeBridge['getFolderSize']>> | undefined>>()
  let committed = 0
  let completed = 0
  let nextIndex = 0

  function folderSize(directory: string) {
    const existing = directories.get(directory)
    if (existing) return existing
    const read = Promise.resolve().then(() => api.getFolderSize?.(directory))
    directories.set(directory, read)
    return read
  }

  async function worker() {
    while (gate.isAlive() && nextIndex < total) {
      const resource = resources[nextIndex++]
      const path = resourceFilePath(resource)
      let sizeResult = files.get(path)
      if (!sizeResult) {
        sizeResult = probeSize(api, resource, includeContainingDirectory, folderSize)
        files.set(path, sizeResult)
      }

      const size = await sizeResult
      if (!gate.isAlive()) return
      if (size !== null && gate.commit(resource, size)) committed += 1
      onProgress?.(++completed, total)
    }
  }

  await Promise.all(Array.from({ length: Math.min(4, total) }, worker))

  return committed
}
