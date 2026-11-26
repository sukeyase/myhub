import { ref, shallowRef, toRaw, type Ref } from 'vue'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { ResourceField } from '../../configs/resources/base/ResourceField.ts'
import { buildResourceModelCandidate, buildResourceModelFieldPatch, type ResourceModelFieldPatch } from '../../utils/resourceModelCandidate'
import notify from '../../utils/NotificationService.ts'
import { errorMessageOrFallback } from './errorMessage'

export interface MyhubScraperMatch {
  _id: string | number
  jsonData?: unknown
  matchType?: string
}

export interface MyhubScraperTarget {
  readonly resource: BaseResources
  readonly id: string
  readonly rawType: string
  readonly scope: object
  readonly cacheOnly: boolean
  readonly cacheFolderId: string | null
}

export interface MyhubScraperOptions<TTarget extends MyhubScraperTarget> {
  isElectronEnvironment: Readonly<Ref<boolean>>
  getResourceFilePath: (resource: BaseResources) => string | null
  captureTarget: (resource: unknown) => TTarget | null
  isTargetCurrent: (target: TTarget) => boolean
  isBatchSaveScopeCurrent: (scope: TTarget['scope']) => boolean
  enqueueWrite: <T>(scope: TTarget['scope'], task: (scope: TTarget['scope']) => Promise<T>) => Promise<T>
  scraperTableForResource: (resource: unknown) => string | null
  resourceModelPatchForField: (
    resource: BaseResources,
    patches: ResourceModelFieldPatch[],
    fieldName: string,
  ) => ResourceModelFieldPatch | undefined
  projectResourceMenuCandidateFields: (
    target: TTarget,
    candidateData: Record<string, unknown>,
    patches: ResourceModelFieldPatch[],
    fieldNames: readonly string[],
  ) => { projected: number; skipped: number }
  cacheOnlyPageIdForTarget: (target: TTarget) => string
  refreshCachedChildren: (folderId: string, pageId: string) => Promise<void>
}

const SCRAPER_ONLY_KEYS = ['resourceFileName', 'resourceFolderName']
const scraperExcludedFields = new Set([
  'id', 'resourceType', 'resource_type', ...SCRAPER_ONLY_KEYS,
  '__proto__', 'constructor', 'prototype',
])

const isScraperEmptyValue = (value: unknown): boolean => value === null || value === undefined || value === ''

const scraperFillUpdates = (resource: BaseResources, incoming: Record<string, unknown>): Record<string, unknown> => {
  const updates: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(incoming)) {
    if (scraperExcludedFields.has(key) || isScraperEmptyValue(value)) continue
    const field = Reflect.get(resource, key)
    const current = field instanceof ResourceField ? field.value : field
    if (isScraperEmptyValue(current)) updates[key] = value
  }
  return updates
}

/** Owns scraper dialog state and its guarded search/apply transactions. */
export function useMyhubScraper<TTarget extends MyhubScraperTarget>(options: MyhubScraperOptions<TTarget>) {
  const {
    isElectronEnvironment,
    getResourceFilePath,
    captureTarget,
    isTargetCurrent,
    isBatchSaveScopeCurrent,
    enqueueWrite,
    scraperTableForResource,
    resourceModelPatchForField,
    projectResourceMenuCandidateFields,
    cacheOnlyPageIdForTarget,
    refreshCachedChildren,
  } = options

  const showScraperDialog = ref(false)
  const scraperMatches = ref<MyhubScraperMatch[]>([])
  const scraperCurrentItem = shallowRef<BaseResources | null>(null)
  const scraperContextTarget = shallowRef<TTarget | null>(null)
  let scraperIntentSequence = 0
  let scraperApplyOperation: {
    intent: number
    target: TTarget
    match: MyhubScraperMatch
    promise: Promise<void>
  } | null = null

  const closeScraperDialog = (expectedIntent?: number): void => {
    if (expectedIntent !== undefined && expectedIntent !== scraperIntentSequence) return
    scraperIntentSequence += 1
    showScraperDialog.value = false
    scraperMatches.value = []
    scraperCurrentItem.value = null
    scraperContextTarget.value = null
  }

  const searchScraper = async (resource: unknown): Promise<void> => {
    const intent = ++scraperIntentSequence
    showScraperDialog.value = false
    scraperMatches.value = []
    scraperCurrentItem.value = null
    scraperContextTarget.value = null

    const target = captureTarget(resource)
    const item = target?.resource
    const scraperTable = scraperTableForResource(resource)
    if (!target || !item || !scraperTable || !isTargetCurrent(target)) return
    const rawName = Reflect.get(item, 'name')
    const nameValue = rawName instanceof ResourceField ? rawName.value : BaseResources.extractPrimitiveValue(rawName)
    const name = typeof nameValue === 'string' ? nameValue : String(nameValue ?? '')
    const resourcePath = getResourceFilePath(item) || BaseResources.extractPrimitiveValue(
      Reflect.get(item, 'folderPath'),
    ) || ''
    const isCurrentSearch = (): boolean => intent === scraperIntentSequence &&
      isTargetCurrent(target) &&
      scraperTableForResource(item) === scraperTable &&
      (() => {
        const currentName = Reflect.get(item, 'name')
        const value = currentName instanceof ResourceField ? currentName.value : BaseResources.extractPrimitiveValue(currentName)
        const currentPath = getResourceFilePath(item) || BaseResources.extractPrimitiveValue(
          Reflect.get(item, 'folderPath'),
        ) || ''
        return (typeof value === 'string' ? value : String(value ?? '')) === name && currentPath === resourcePath
      })()

    if (!isElectronEnvironment.value || !window.electronAPI?.scraperDbSearch) {
      if (isCurrentSearch()) notify.toast('error', '刮削', '当前环境不支持刮削功能')
      return
    }
    try {
      const result = await window.electronAPI.scraperDbSearch(scraperTable, name, resourcePath)
      if (!isCurrentSearch()) return
      if (!result?.ok) {
        notify.toast('error', '刮削', result?.message || '搜索刮削库失败')
        return
      }
      const matches = result.matches || []
      if (matches.length === 0) {
        notify.toast('info', '刮削', '未找到匹配的刮削数据（同名或同文件夹）')
        return
      }
      scraperMatches.value = matches
      scraperCurrentItem.value = item
      scraperContextTarget.value = target
      showScraperDialog.value = true
    } catch (error: unknown) {
      if (isCurrentSearch()) notify.toast('error', '刮削', errorMessageOrFallback(error, '搜索失败'))
    }
  }

  const confirmScraperUpdate = async (match: MyhubScraperMatch): Promise<void> => {
    const item = scraperCurrentItem.value
    const target = scraperContextTarget.value
    const intent = scraperIntentSequence
    const isCurrentMatch = (): boolean => !!match && scraperMatches.value.some(candidate =>
      candidate === match || toRaw(candidate) === toRaw(match),
    )
    const isCurrentDialog = (): boolean => intent === scraperIntentSequence && showScraperDialog.value &&
      scraperCurrentItem.value === item && scraperContextTarget.value === target &&
      !!item && !!target && target.resource === item && isCurrentMatch() &&
      isTargetCurrent(target)
    if (!item || !target || target.resource !== item || !isCurrentMatch() || !isTargetCurrent(target)) return
    if (scraperApplyOperation?.intent === intent && scraperApplyOperation.target === target &&
        (scraperApplyOperation.match === match ||
          toRaw(scraperApplyOperation.match) === toRaw(match))) return scraperApplyOperation.promise
    if (!window.electronAPI?.scraperDbApply || !isElectronEnvironment.value) {
      if (isCurrentDialog()) {
        notify.toast('error', '刮削', '当前环境不支持刮削功能')
        closeScraperDialog(intent)
      }
      return
    }
    const scraperTable = scraperTableForResource(item)
    const mainId = BaseResources.extractPrimitiveValue(item.id?.value ?? item.id)
    const jsonData = match.jsonData
    let scraped: unknown = jsonData
    if (typeof jsonData === 'string') {
      try { scraped = JSON.parse(jsonData) } catch { scraped = null }
    }
    if ((typeof mainId !== 'string' && typeof mainId !== 'number') || !String(mainId).trim() || !scraperTable ||
        scraped === null || typeof scraped !== 'object' || Array.isArray(scraped)) {
      if (isCurrentDialog()) {
        notify.toast('error', '刮削', '参数不完整')
        closeScraperDialog(intent)
      }
      return
    }
    const parsedScraperData = scraped as Record<string, unknown>
    const fillUpdates = scraperFillUpdates(item, parsedScraperData)
    const fillCandidate = buildResourceModelCandidate(item, fillUpdates)
    const fillCandidateData = fillCandidate.getSaveData() as Record<string, unknown>
    const fillPatches = buildResourceModelFieldPatch(item, fillCandidate, fillCandidateData)
    const fillableFields = Object.keys(fillUpdates).filter(key => resourceModelPatchForField(item, fillPatches, key))
    const fillPatchByField = new Map(fillableFields.map(key => [key, resourceModelPatchForField(item, fillPatches, key)!]))
    let backendInput: string
    if (typeof jsonData === 'string') {
      backendInput = jsonData
    } else {
      try {
        const serialized = JSON.stringify(parsedScraperData)
        if (typeof serialized !== 'string') throw new Error('SCRAPER_DATA_NOT_SERIALIZABLE')
        backendInput = serialized
      } catch {
        if (isCurrentDialog()) {
          notify.toast('error', '刮削', '刮削数据无法安全传递')
          closeScraperDialog(intent)
        }
        return
      }
    }

    const operation = (async (): Promise<void> => {
      const result = await enqueueWrite(target.scope, async currentScope => {
        if (!isBatchSaveScopeCurrent(currentScope) || !isTargetCurrent(target)) {
          return { kind: 'stale' as const }
        }
        const applied = await window.electronAPI!.scraperDbApply!(scraperTable, mainId, backendInput)
        if (!applied?.ok) return { kind: 'failed' as const, message: applied?.message || '更新失败' }
        if (!isBatchSaveScopeCurrent(currentScope) || !isTargetCurrent(target)) {
          return { kind: 'committed-stale' as const }
        }

        let projectionIncomplete = false
        let committedFieldNames: string[] = []
        try {
          const committedData = applied.committedData
          const actualFields = Array.isArray(applied.filledFields)
            ? [...new Set(applied.filledFields.filter((key): key is string =>
              typeof key === 'string' && !scraperExcludedFields.has(key),
            ))]
            : null
          if (!committedData || typeof committedData !== 'object' || Array.isArray(committedData) || !actualFields) {
            projectionIncomplete = fillableFields.length > 0
          } else {
            const committedUpdates: Record<string, unknown> = {}
            for (const key of actualFields) {
              if (!fillableFields.includes(key) || !Object.prototype.hasOwnProperty.call(committedData, key)) {
                projectionIncomplete = true
                continue
              }
              const value = committedData[key]
              if (isScraperEmptyValue(value)) {
                projectionIncomplete = true
                continue
              }
              committedUpdates[key] = value
            }
            committedFieldNames = Object.keys(committedUpdates)
            const committedCandidate = buildResourceModelCandidate(item, committedUpdates)
            const committedCandidateData = committedCandidate.getSaveData() as Record<string, unknown>
            const committedPatches = buildResourceModelFieldPatch(item, committedCandidate, committedCandidateData)
            const guardedPatches = committedFieldNames.flatMap(key => {
              const beforePatch = fillPatchByField.get(key)
              const afterPatch = resourceModelPatchForField(item, committedPatches, key)
              if (!beforePatch || !afterPatch) {
                projectionIncomplete = true
                return []
              }
              return [{ ...afterPatch, before: beforePatch.before, shape: beforePatch.shape }]
            })
            if (committedFieldNames.length !== guardedPatches.length) projectionIncomplete = true
            if (!isBatchSaveScopeCurrent(currentScope) || !isTargetCurrent(target)) {
              return { kind: 'committed-stale' as const }
            }
            const projection = projectResourceMenuCandidateFields(
              target,
              committedCandidateData,
              guardedPatches,
              committedFieldNames,
            )
            if (projection.skipped > 0 || projection.projected !== committedFieldNames.length) {
              projectionIncomplete = true
            }
          }
        } catch (error: unknown) {
          projectionIncomplete = true
          console.error('[MyhubResourceView] 刮削数据已提交，但界面字段同步失败:', error)
        }

        if (!isBatchSaveScopeCurrent(currentScope) || !isTargetCurrent(target)) {
          return { kind: 'committed-stale' as const }
        }
        if (isCurrentDialog()) {
          closeScraperDialog(intent)
          if (projectionIncomplete) {
            notify.toast('warning', '刮削已写入', '刮削数据已保存，当前界面未能完整同步')
          } else {
            notify.toast('success', '刮削', '补全成功')
          }
        }
        if (target.cacheOnly && target.cacheFolderId) {
          try {
          await refreshCachedChildren(target.cacheFolderId, cacheOnlyPageIdForTarget(target))
          } catch (error: unknown) {
            console.warn('[MyhubResourceView] 刮削数据已提交，但文件夹子资源刷新失败:', error)
          }
        }
        return { kind: 'committed' as const }
      })
      if (result.kind === 'failed' && isCurrentDialog()) {
        notify.toast('error', '刮削', result.message)
        closeScraperDialog(intent)
      }
    })()

    const pending = { intent, target, match, promise: operation }
    scraperApplyOperation = pending
    try {
      await operation
    } catch (error: unknown) {
      if (isCurrentDialog()) {
        notify.toast('error', '刮削', errorMessageOrFallback(error, '更新失败'))
        closeScraperDialog(intent)
      }
    } finally {
      if (scraperApplyOperation === pending) scraperApplyOperation = null
    }
  }

  return {
    showScraperDialog,
    scraperMatches,
    scraperCurrentItem,
    searchScraper,
    confirmScraperUpdate,
    closeScraperDialog,
  }
}
