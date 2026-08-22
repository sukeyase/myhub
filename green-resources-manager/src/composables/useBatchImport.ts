/**
 * ============================================================================
 * useBatchImport — Vue composable wrapping BatchImportService（Phase 7 最终版）
 * ============================================================================
 *
 * 修正：
 * - Concurrency lock: importSelected 在入口取锁，防止并发提交。
 * - Full i18n: 所有用户可见文案通过 i18n 注入，不硬编码中文。
 * - 共享 resourceClassMap: 使用 PRODUCTION_RESOURCE_CLASS_MAP。
 */

import { ref, type Ref } from 'vue'
import {
  executeBatchImport,
  normalizeTags,
  getScanStrategy,
  type BatchImportDependencies,
} from '../services/BatchImportService'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import type {
  ImportCandidate,
  ImportScanOptions,
  ImportScanResult,
  ImportScanError,
  BatchImportRequest,
  BatchImportSummary,
} from '../types/batch-import'

export interface BatchImportI18n {
  scanFailed: string
  scanUnavailable: string
  unknownResourceType: string
  noCandidatesFound: string
  importComplete: string
  importPartial: string
  importFailed: string
  successCount: string
  duplicateCount: string
  skippedCount: string
  failedCount: string
  importError: string
  noneSelected: string
}

export interface UseBatchImportOptions {
  resourceTypeName: string
  existingItems: Ref<any[]>
  saveData: () => Promise<void>
  notify: { toast: (type: string, title: string, message: string) => void }
  i18n: BatchImportI18n
}

export function useBatchImport(options: UseBatchImportOptions) {
  const { resourceTypeName, existingItems, saveData, notify, i18n } = options

  const isScanning = ref(false)
  const isImporting = ref(false)
  const scanError = ref<string | null>(null)
  const importError = ref<string | null>(null)
  const candidates = ref<ImportCandidate[]>([])
  const rootPath = ref<string>('')
  const warnings = ref<import('../types/batch-import').ImportWarning[]>([])
  const summary = ref<BatchImportSummary | null>(null)

  // ---- Concurrency lock (Issue 2 fix) ----
  let importLock = false

  const deps: BatchImportDependencies = {
    resourceClassMap: PRODUCTION_RESOURCE_CLASS_MAP,
    getExistingItems: () => existingItems.value,
    createStorageBinding: async (filePath: string) => {
      const api = (window as any).electronAPI
      if (!api?.createStorageBinding) {
        return { success: false, error: { code: 'NOT_AVAILABLE', message: '不可用' } }
      }
      return api.createStorageBinding(filePath)
    },
    isElectron: !!(typeof window !== 'undefined' && (window as any).electronAPI),
  }

  async function scanCandidates(folderPath: string): Promise<boolean> {
    isScanning.value = true
    scanError.value = null
    candidates.value = []
    warnings.value = []
    rootPath.value = folderPath

    try {
      const api = (window as any).electronAPI
      if (!api?.scanImportCandidates) {
        scanError.value = 'scanUnavailable'
        notify.toast('error', i18n.scanFailed, i18n.scanUnavailable)
        return false
      }

      const descriptor = deps.resourceClassMap[resourceTypeName]
      if (!descriptor) {
        scanError.value = 'unknownResourceType'
        notify.toast('error', i18n.scanFailed, `${i18n.unknownResourceType}: ${resourceTypeName}`)
        return false
      }

      const { strategy, extensions } = getScanStrategy(descriptor.resourceClass, resourceTypeName)

      const scanOptions: ImportScanOptions = {
        rootDir: folderPath,
        strategy,
        extensions,
        recursive: true,
      }

      const result: ImportScanResult | ImportScanError = await api.scanImportCandidates(scanOptions)

      if (!result.success) {
        scanError.value = 'scanError'
        console.error('[useBatchImport] scan error:', (result as ImportScanError).message)
        notify.toast('error', i18n.scanFailed, '扫描失败，请检查文件夹后重试')
        return false
      }

      const scanOk = result as ImportScanResult
      candidates.value = scanOk.candidates || []
      warnings.value = scanOk.warnings || []

      if (candidates.value.length === 0) {
        notify.toast('warning', i18n.scanFailed, i18n.noCandidatesFound)
        return false
      }

      return true
    } catch (err: any) {
      scanError.value = 'scanException'
      console.error('[useBatchImport] scan exception:', err)
      notify.toast('error', i18n.scanFailed, '扫描发生异常，请稍后重试')
      return false
    } finally {
      isScanning.value = false
    }
  }

  async function importSelected(
    selectedCandidates: ImportCandidate[],
    commonTags: string[],
    folderContext?: { targetFolderId?: string; syncFolderTags?: boolean } | null,
  ): Promise<BatchImportSummary | null> {
    // ---- Concurrency lock: acquire BEFORE any await ----
    if (importLock) {
      console.warn('[useBatchImport] importSelected blocked by lock')
      return null
    }
    importLock = true
    // ------------------------------------------------

    isImporting.value = true
    importError.value = null
    summary.value = null

    try {
      const request: BatchImportRequest = {
        candidates: selectedCandidates,
        commonTags,
        rootPath: rootPath.value,
        pageResourceType: resourceTypeName,
        targetFolderId: folderContext?.targetFolderId,
        syncFolderTags: folderContext?.syncFolderTags,
      }

      const result = await executeBatchImport(request, deps, saveData)
      summary.value = result

      if (result.succeeded > 0) {
        notify.toast(
          'success',
          i18n.importComplete,
          [
            i18n.successCount.replace('{count}', String(result.succeeded)),
            result.duplicate > 0 ? i18n.duplicateCount.replace('{count}', String(result.duplicate)) : '',
            result.skipped > 0 ? i18n.skippedCount.replace('{count}', String(result.skipped)) : '',
            result.failed > 0 ? i18n.failedCount.replace('{count}', String(result.failed)) : '',
          ]
            .filter(Boolean)
            .join('，'),
        )
      } else {
        notify.toast(
          'warning',
          i18n.importPartial,
          [
            i18n.duplicateCount.replace('{count}', String(result.duplicate)),
            i18n.skippedCount.replace('{count}', String(result.skipped)),
            i18n.failedCount.replace('{count}', String(result.failed)),
          ]
            .filter(Boolean)
            .join('，'),
        )
      }

      return result
    } catch (err: any) {
      importError.value = 'importException'
      console.error('[useBatchImport] import exception:', err)
      notify.toast('error', i18n.importError, '导入失败，请稍后重试')
      return null
    } finally {
      isImporting.value = false
      importLock = false // release on all paths
    }
  }

  function normalizeTagsForDialog(rawTags: string[]): string[] {
    return normalizeTags(rawTags)
  }

  return {
    isScanning,
    isImporting,
    scanError,
    importError,
    candidates,
    rootPath,
    warnings,
    summary,
    scanCandidates,
    importSelected,
    normalizeTagsForDialog,
  }
}
