import { nextTick, toRaw } from 'vue'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import type { ResourceEnrichmentController } from '../../composables/useResourceEnrichment'
import { readImageResourceEntries } from '../../utils/imageResourceEntries'
import { calculateResourceSizesBatch, updateResourceSize } from '../../utils/ResourceSizeService.ts'
import notify from '../../utils/NotificationService.ts'
import { resolveResourceAvailability } from '../../services/ResourceAvailabilityService'
import type { StorageBinding } from '../../types/storageBinding'
import { normalizeResourceType } from '../../utils/resourceReference'
import { isRemoteWebsiteResource } from '../../utils/resourceLocalAvailability'

type EnrichmentRecord = Record<string, unknown>
type ResourceClassForEnrichment = {
  cardDisplayConfig?: unknown
  getCardDisplayConfig?: () => unknown
}

type EnrichmentElectronApi = NonNullable<Window['electronAPI']>

const MAX_CONCURRENT_VIDEO_DURATION_PROBES = 3
const MAX_CONCURRENT_COUNT_JOBS = 4
const UNRESOLVED_VIDEO_DURATION_FILE = 'unresolved'

type VideoDurationProbeJob = {
  key: string
  path: string
  signature: string | null
  probe: (path: string) => Promise<number>
  readCurrentSignature: () => Promise<string | null>
  promise: Promise<number>
  resolve: (duration: number) => void
  reject: (error: unknown) => void
  interestedRuns: Set<() => boolean>
}

const videoDurationProbeJobs = new Map<string, VideoDurationProbeJob>()
const queuedVideoDurationProbeJobs: VideoDurationProbeJob[] = []
const failedVideoDurationProbeSignatures = new Set<string>()
let activeVideoDurationProbeCount = 0

function videoDurationProbeKey(path: string, signature: string | null): string {
  return JSON.stringify([path, signature])
}

type CountJobLane = 'manga' | 'anime'
type CountJob = {
  isCurrent: () => boolean
  run: () => Promise<void>
  resolve: () => void
  reject: (error: unknown) => void
}

const countJobQueues: Record<CountJobLane, CountJob[]> = { manga: [], anime: [] }
const activeCountJobCounts: Record<CountJobLane, number> = { manga: 0, anime: 0 }

function pumpCountJobQueue(lane: CountJobLane): void {
  const queue = countJobQueues[lane]
  while (activeCountJobCounts[lane] < MAX_CONCURRENT_COUNT_JOBS) {
    const job = queue.shift()
    if (!job) return
    let isCurrent = false
    try {
      isCurrent = job.isCurrent()
    } catch {
      // A disposed caller cannot keep queued count work alive.
    }
    if (!isCurrent) {
      job.resolve()
      continue
    }

    activeCountJobCounts[lane] += 1
    void Promise.resolve()
      .then(job.run)
      .then(
        () => {
          activeCountJobCounts[lane] -= 1
          job.resolve()
          pumpCountJobQueue(lane)
        },
        error => {
          activeCountJobCounts[lane] -= 1
          job.reject(error)
          pumpCountJobQueue(lane)
        },
      )
  }
}

function scheduleCountJob(lane: CountJobLane, isCurrent: () => boolean, run: () => Promise<void>): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    countJobQueues[lane].push({ isCurrent, run, resolve, reject })
    pumpCountJobQueue(lane)
  })
}

function pumpVideoDurationProbeQueue(): void {
  while (activeVideoDurationProbeCount < MAX_CONCURRENT_VIDEO_DURATION_PROBES) {
    const job = queuedVideoDurationProbeJobs.shift()
    if (!job) return
    if (videoDurationProbeJobs.get(job.key) !== job) continue

    let hasCurrentInterest = false
    for (const isCurrent of job.interestedRuns) {
      try {
        if (isCurrent()) {
          hasCurrentInterest = true
          break
        }
      } catch {
        // A disposed caller cannot keep queued work alive.
      }
    }
    if (!hasCurrentInterest) {
      videoDurationProbeJobs.delete(job.key)
      job.resolve(0)
      continue
    }

    activeVideoDurationProbeCount += 1
    void Promise.resolve()
      .then(() => job.probe(job.path))
      .then(
        duration => {
          activeVideoDurationProbeCount -= 1
          pumpVideoDurationProbeQueue()
          void completeVideoDurationProbe(job, { duration })
        },
        error => {
          activeVideoDurationProbeCount -= 1
          pumpVideoDurationProbeQueue()
          void completeVideoDurationProbe(job, { error })
        },
      )
  }
}

async function completeVideoDurationProbe(
  job: VideoDurationProbeJob,
  result: { duration: number } | { error: unknown },
): Promise<void> {
  let currentSignature: string | null = null
  try {
    currentSignature = await job.readCurrentSignature()
  } catch {
    // A failed signature read cannot authorize a stale result or failure memo.
  }

  if (videoDurationProbeJobs.get(job.key) === job) videoDurationProbeJobs.delete(job.key)
  if (currentSignature !== job.signature) {
    job.resolve(0)
    return
  }

  if ('error' in result) {
    failedVideoDurationProbeSignatures.add(job.key)
    job.reject(result.error)
    return
  }

  if (!Number.isFinite(result.duration) || result.duration <= 0) {
    failedVideoDurationProbeSignatures.add(job.key)
  } else {
    failedVideoDurationProbeSignatures.delete(job.key)
  }
  job.resolve(result.duration)
}

/** Shares each observed path version across callers and caps active work for the renderer session. */
function requestVideoDurationProbe(
  path: string,
  signature: string | null,
  probe: (path: string) => Promise<number>,
  readCurrentSignature: () => Promise<string | null>,
  isCurrent: () => boolean,
): Promise<number> {
  const key = videoDurationProbeKey(path, signature)
  const existing = videoDurationProbeJobs.get(key)
  if (existing) {
    existing.interestedRuns.add(isCurrent)
    return existing.promise
  }

  let resolve!: (duration: number) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<number>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  const job: VideoDurationProbeJob = {
    key,
    path,
    signature,
    probe,
    readCurrentSignature,
    promise,
    resolve,
    reject,
    interestedRuns: new Set([isCurrent]),
  }
  videoDurationProbeJobs.set(key, job)
  queuedVideoDurationProbeJobs.push(job)
  pumpVideoDurationProbeQueue()
  return promise
}

async function getVideoDurationFailureSignature(
  path: string,
  getElectronApi: () => EnrichmentElectronApi | undefined,
): Promise<string | null> {
  try {
    const api = getElectronApi()
    if (typeof api?.getFileStats !== 'function') return null
    const stats = await api.getFileStats(path)
    if (!stats.success) return UNRESOLVED_VIDEO_DURATION_FILE
    if (stats.isFile === false || typeof stats.size !== 'number' || !Number.isFinite(stats.size)) return null
    const mtime = stats.mtime instanceof Date ? stats.mtime.getTime() : Number.NaN
    if (!Number.isFinite(mtime)) return null
    return `file:${stats.size}:${mtime}`
  } catch {
    return UNRESOLVED_VIDEO_DURATION_FILE
  }
}

async function runWithConcurrency<TTask>(
  tasks: TTask[],
  concurrency: number,
  shouldContinue: () => boolean,
  runTask: (task: TTask) => Promise<void>,
): Promise<void> {
  let nextTask = 0
  const workerCount = Math.min(concurrency, tasks.length)
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (shouldContinue()) {
      const taskIndex = nextTask
      nextTask += 1
      const task = tasks[taskIndex]
      if (task === undefined) return
      await runTask(task)
    }
  }))
}

export interface MyhubEnrichmentJobsOptions<T extends BaseResources, TFilterData = unknown> {
  /** Current resource collection, read at the time each job starts. */
  getItems: () => T[]
  /** The page's existing generation/revision owner; this module never creates a second owner. */
  enrichment: ResourceEnrichmentController<T>
  isElectronEnvironment: () => boolean
  getResourceType: () => string
  getPageId: () => string | undefined
  getResourceClass: () => ResourceClassForEnrichment
  getElectronApi: () => EnrichmentElectronApi | undefined
  getResourceFilePath: (item: unknown) => string | null
  resourceOpenWithBindingSnapshot: (item: unknown) => string | null
  availabilityRevisions: WeakMap<object, number>
  setFileExists: (item: T, exists: boolean) => void
  extractAvailabilityFilters?: () => void
  getFilterData: () => TFilterData
  publishFilterData: (data: TFilterData) => void
  updateResourceSize: (item: T, size: number) => void
  saveData: () => Promise<void>
  getFolderVideos: (item: T, path: string) => Promise<unknown[]>
  getVideoDuration: (path: string) => Promise<number>
  getAudioDuration: (path: string) => Promise<number>
  audioDurationInFlight: Map<string, Promise<number>>
}

/**
 * Owns the six resource enrichment jobs and their shared generation gate.
 * Callers pass the page's existing useResourceEnrichment controller so mounted,
 * watcher, explicit check, and unmount behavior continue to share one revision owner.
 */
export function useMyhubEnrichmentJobs<T extends BaseResources, TFilterData = unknown>(
  options: MyhubEnrichmentJobsOptions<T, TFilterData>,
) {
  const {
    getItems,
    enrichment,
    isElectronEnvironment,
    getResourceType,
    getPageId,
    getResourceClass,
    getElectronApi,
    getResourceFilePath,
    resourceOpenWithBindingSnapshot,
    availabilityRevisions,
    setFileExists,
    extractAvailabilityFilters,
    getFilterData,
    publishFilterData,
    updateResourceSize: writeResourceSize,
    saveData,
    getFolderVideos,
    getVideoDuration,
    getAudioDuration,
    audioDurationInFlight,
  } = options

  const isEnrichmentRecord = (value: unknown): value is EnrichmentRecord => (
    value !== null && typeof value === 'object' && !Array.isArray(value)
  )

  /** Read ResourceField/ref-like wrappers using the shared resource field semantics. */
  function readEnrichmentField(item: unknown, key: string): unknown {
    if (!isEnrichmentRecord(item)) return undefined
    return BaseResources.extractPrimitiveValue(item[key])
  }

  /** Write through an existing wrapper; add a plain field only when no wrapper exists. */
  function writeEnrichmentField(item: unknown, key: string, value: unknown): boolean {
    if (!isEnrichmentRecord(item)) return false
    let field: unknown = item[key]
    const visited = new Set<object>()
    while (field !== null && typeof field === 'object' && !Array.isArray(field) && 'value' in field) {
      if (visited.has(field)) return false
      visited.add(field)
      const nested = field.value
      if (nested !== null && typeof nested === 'object' && !Array.isArray(nested) && 'value' in nested) {
        field = nested
        continue
      }
      field.value = value
      return true
    }
    item[key] = value
    return true
  }

  function isUnknownEnrichmentValue(value: unknown): boolean {
    return value === null || value === undefined || value === 0
  }

  function validPathValue(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null
  }

  /** Sizes may use the executable path when the resource path is missing. */
  function sizeProbePath(item: unknown): string | null {
    return validPathValue(readEnrichmentField(item, 'resourcePath'))
      ?? validPathValue(readEnrichmentField(item, 'executablePath'))
  }

  /** Folder counts and video durations are tied to the resource folder/file path. */
  function resourceProbePath(item: unknown): string | null {
    return validPathValue(readEnrichmentField(item, 'resourcePath'))
  }

  function stillMatchesProbe(item: unknown, field: string, path: string, capturedValue: unknown, useSizePath: boolean): boolean {
    const currentPath = useSizePath ? sizeProbePath(item) : resourceProbePath(item)
    const currentValue = readEnrichmentField(item, field)
    return currentPath === path
      && isUnknownEnrichmentValue(currentValue)
      && Object.is(currentValue, capturedValue)
  }

  function currentBadgeField(): string | null {
    const resourceClass = getResourceClass()
    const config = resourceClass.cardDisplayConfig
      || (typeof resourceClass.getCardDisplayConfig === 'function' ? resourceClass.getCardDisplayConfig() : null)
    if (!isEnrichmentRecord(config)) return null
    const badge = config['badge']
    if (!isEnrichmentRecord(badge)) return null
    return typeof badge['field'] === 'string' ? badge['field'] : null
  }

  /**
   * File availability uses grouped and bounded probes. Results are committed in
   * queued batches, then availability filters are rebuilt once for the current run.
   */
  const checkFileExistenceGated = async (gen: number): Promise<void> => {
    if (!enrichment.isCurrent(gen)) return
    const localApi = isElectronEnvironment() ? getElectronApi() : undefined
    const groups = new Map<string, Array<{
      item: T
      path: string | null
      binding: StorageBinding | null
      bindingSnapshot: string
      revision: number
    }>>()
    for (const item of getItems()) {
      if (isRemoteWebsiteResource(item)) continue
      const path = getResourceFilePath(item)
      const binding: StorageBinding | null = BaseResources.extractPrimitiveValue(item.storageBinding) ?? null
      const bindingSnapshot = resourceOpenWithBindingSnapshot(item)
      if (bindingSnapshot === null) continue
      const key = JSON.stringify([path, bindingSnapshot])
      const group = groups.get(key)
      const revision = availabilityRevisions.get(toRaw(item)) ?? 0
      const target = { item, path, binding, bindingSnapshot, revision }
      if (group) group.push(target)
      else groups.set(key, [target])
    }

    const work = Array.from(groups.values())
    const results = new Map<typeof work[number], { exists: boolean; missing: boolean }>()
    let nextGroup = 0
    let flushQueued = false
    let missingCount = 0

    function flushResults() {
      flushQueued = false
      if (enrichment.isCurrent(gen)) {
        for (const [group, { exists, missing }] of results) {
          for (const target of group) {
            enrichment.commit(gen, target.item, current => {
              if (isRemoteWebsiteResource(current) ||
                  (availabilityRevisions.get(toRaw(current)) ?? 0) !== target.revision ||
                  getResourceFilePath(current) !== target.path ||
                  resourceOpenWithBindingSnapshot(current) !== target.bindingSnapshot) return
              setFileExists(current, exists)
              if (missing) missingCount++
            })
          }
        }
      }
      results.clear()
    }

    function accept(group: typeof work[number], exists: boolean, missing: boolean) {
      if (!enrichment.isCurrent(gen)) return
      results.set(group, { exists, missing })
      if (!flushQueued) {
        flushQueued = true
        queueMicrotask(flushResults)
      }
    }

    async function probe(groupsToCheck: typeof work, takeNext: () => number): Promise<void> {
      while (enrichment.isCurrent(gen)) {
        const group = groupsToCheck[takeNext()]
        if (!group) return
        const target = group[0]
        try {
          if (target.binding) {
            if (!localApi?.resolveResourcePath) continue
            const result = await resolveResourceAvailability(target.binding, target.path ?? undefined)
            if (result.success) {
              accept(group, result.status === 'AVAILABLE', result.status === 'RESOURCE_NOT_FOUND')
            }
          } else if (!localApi?.checkFileExists) {
            accept(group, true, false)
          } else if (!target.path) {
            accept(group, false, true)
          } else {
            const result = await localApi.checkFileExists(target.path)
            if (result.success) {
              const exists = result.exists === true
              accept(group, exists, !exists)
            }
          }
        } catch (error) {
          console.warn('[GenericResourceView] 检测文件可用性失败:', error)
        }
      }
    }

    const localGroups = localApi?.checkFilesExist
      ? work.filter(group => !group[0].binding && group[0].path)
      : []
    const batchGroups = new Set(localGroups)
    const singleGroups = work.filter(group => !batchGroups.has(group))
    const singleRange = Array.from({ length: Math.min(8, singleGroups.length) }, () =>
      probe(singleGroups, () => nextGroup++),
    )

    async function checkLocalPaths(): Promise<void> {
      for (let offset = 0; offset < localGroups.length && enrichment.isCurrent(gen); offset += 64) {
        const batch = localGroups.slice(offset, offset + 64)
        try {
          const reply = await localApi?.checkFilesExist?.(batch.map(group => group[0].path ?? ''))
          if (reply?.success && reply.results?.length === batch.length) {
            for (const [index, exists] of reply.results.entries()) {
              if (typeof exists === 'boolean') accept(batch[index], exists, !exists)
            }
            continue
          }
        } catch (error) {
          console.warn('[GenericResourceView] 批量检测不可用，改用逐项检查:', error)
        }

        let next = 0
        await Promise.all(Array.from({ length: Math.min(8, batch.length) }, () =>
          probe(batch, () => next++),
        ))
      }
    }

    await Promise.all([...singleRange, checkLocalPaths()])
    if (!enrichment.isCurrent(gen)) return

    flushResults()

    if (missingCount > 0) {
      notify.toast('warning', '文件检测完成', `检测到 ${missingCount} 个文件不存在`)
    }
    extractAvailabilityFilters?.()
    await nextTick()
    if (enrichment.isCurrent(gen)) publishFilterData(getFilterData())
  }

  /**
   * Public explicit check keeps its zero-argument promise contract and starts a
   * new generation through the same page owner as the automatic batch.
   */
  const checkFileExistence = async (): Promise<void> => {
    const gen = enrichment.beginBatch()
    if (gen === null) return
    await checkFileExistenceGated(gen)
  }

  // Automatic folder size calculation preserves unknown-only and badge gating.
  const calculateResourceSizes = async (gen: number): Promise<void> => {
    if (!enrichment.isCurrent(gen)
      || !isElectronEnvironment()
      || currentBadgeField() !== 'folderSize') return

    const resourcesToCalculate: T[] = []
    const snapshots = new Map<unknown, { path: string; folderSize: unknown }>()
    for (const item of getItems()) {
      const path = sizeProbePath(item)
      const folderSize = readEnrichmentField(item, 'folderSize')
      if (!path || !isUnknownEnrichmentValue(folderSize)) continue
      resourcesToCalculate.push(item)
      snapshots.set(item, { path, folderSize })
    }
    if (resourcesToCalculate.length === 0 || !enrichment.isCurrent(gen)) return

    const updatedCount = await calculateResourceSizesBatch(
      resourcesToCalculate,
      isElectronEnvironment(),
      getResourceType() === 'Game',
      undefined,
      {
        isAlive: () => enrichment.isCurrent(gen),
        commit: (capturedItem, size) => {
          const snapshot = snapshots.get(capturedItem)
          if (!snapshot || !enrichment.isCurrent(gen)) return false
          let wrote = false
          const accepted = enrichment.commit(gen, capturedItem, currentItem => {
            if (!enrichment.isCurrent(gen)
              || !stillMatchesProbe(currentItem, 'folderSize', snapshot.path, snapshot.folderSize, true)) return
            writeResourceSize(currentItem, size)
            wrote = true
          })
          return accepted && wrote
        },
      },
    )
    if (updatedCount > 0 && enrichment.isCurrent(gen)) await saveData()
  }

  function pathForUnknownImageCount(item: unknown): string | null {
    if (!isEnrichmentRecord(item)) return null
    const count = BaseResources.extractPrimitiveValue(item.pagesCount)
    if (count != null && count !== 0) return null
    const path = BaseResources.extractPrimitiveValue(item.resourcePath)
    return typeof path === 'string' && path.trim() ? path : null
  }

  const calculateMangaPagesCounts = async (gen: number): Promise<void> => {
    const api = getElectronApi()
    if (!enrichment.isCurrent(gen) || !isElectronEnvironment() || !api) return

    const resourceClass = getResourceClass()
    const cardConfig = resourceClass.cardDisplayConfig || resourceClass.getCardDisplayConfig?.()
    const cardBadge = isEnrichmentRecord(cardConfig) ? cardConfig.badge : undefined
    if (!isEnrichmentRecord(cardBadge) || cardBadge.field !== 'pagesCount') return

    const targets = getItems().flatMap(item => {
      const path = pathForUnknownImageCount(item)
      return path ? [{ item, path, pagesCount: readEnrichmentField(item, 'pagesCount') }] : []
    })

    let updatedCount = 0
    await runWithConcurrency(targets, 4, () => enrichment.isCurrent(gen), async ({ item, path, pagesCount }) => {
      await scheduleCountJob('manga', () => enrichment.isCurrent(gen), async () => {
        try {
          const listing = await readImageResourceEntries(api, path)
          if (!enrichment.isCurrent(gen) || !listing || listing.entries.length === 0) return
          let wrote = false
          enrichment.commit(gen, item, current => {
            if (!enrichment.isCurrent(gen)
              || !stillMatchesProbe(current, 'pagesCount', path, pagesCount, false)) return
            if (Object.is(readEnrichmentField(current, 'pagesCount'), listing.entries.length)) return
            wrote = writeEnrichmentField(current, 'pagesCount', listing.entries.length)
          })
          if (wrote) updatedCount += 1
        } catch (error) {
          console.warn('[GenericResourceView] 获取漫画页数失败:', error)
        }
      })
    })
    if (updatedCount > 0 && enrichment.isCurrent(gen)) await saveData()
  }

  // Auto-count anime/video folder entries only for unknown badge values.
  const calculateAnimeVideoCounts = async (gen: number): Promise<void> => {
    if (!enrichment.isCurrent(gen) || currentBadgeField() !== 'videoCount') return

    const resourcesToCalculate = getItems().flatMap(item => {
      const path = resourceProbePath(item)
      const videoCount = readEnrichmentField(item, 'videoCount')
      return path && isUnknownEnrichmentValue(videoCount) ? [{ item, path, videoCount }] : []
    })

    let updatedCount = 0
    await runWithConcurrency(resourcesToCalculate, 4, () => enrichment.isCurrent(gen), async ({ item, path, videoCount }) => {
      await scheduleCountJob('anime', () => enrichment.isCurrent(gen), async () => {
        let count = 0
        try {
          const videos = await getFolderVideos(item, path)
          count = Array.isArray(videos) ? videos.length : 0
        } catch (error) {
          console.warn('[GenericResourceView] 获取番剧视频数量失败:', error)
          return
        }
        if (!enrichment.isCurrent(gen)) return
        let wrote = false
        enrichment.commit(gen, item, currentItem => {
          if (!enrichment.isCurrent(gen)
            || !stillMatchesProbe(currentItem, 'videoCount', path, videoCount, false)) return
          if (Object.is(readEnrichmentField(currentItem, 'videoCount'), count)) return
          wrote = writeEnrichmentField(currentItem, 'videoCount', count)
        })
        if (wrote) updatedCount += 1
      })
    })
    if (updatedCount > 0 && enrichment.isCurrent(gen)) await saveData()
  }

  /** Refresh video duration only while its value is unknown. */
  const refreshUnknownVideoDurations = async (gen: number): Promise<void> => {
    if (!enrichment.isCurrent(gen)) return

    const resourcesToUpdate = getItems().flatMap(item => {
      const path = resourceProbePath(item)
      const duration = readEnrichmentField(item, 'duration')
      return path && isUnknownEnrichmentValue(duration) ? [{ item, path, duration }] : []
    })
    let updatedCount = 0
    await runWithConcurrency(
      resourcesToUpdate,
      MAX_CONCURRENT_VIDEO_DURATION_PROBES,
      () => enrichment.isCurrent(gen),
      async ({ item, path, duration: durationBefore }) => {
        let signatureBeforeProbe: string | null = null
        try {
          signatureBeforeProbe = await getVideoDurationFailureSignature(path, getElectronApi)
        } catch (error) {
          console.warn('[GenericResourceView] 读取视频文件状态失败:', error)
        }
        if (!enrichment.isCurrent(gen)) return
        const probeKey = videoDurationProbeKey(path, signatureBeforeProbe)
        if (failedVideoDurationProbeSignatures.has(probeKey)) return

        let duration: number
        try {
          duration = await requestVideoDurationProbe(
            path,
            signatureBeforeProbe,
            getVideoDuration,
            () => getVideoDurationFailureSignature(path, getElectronApi),
            () => enrichment.isCurrent(gen),
          )
        } catch (error) {
          if (!enrichment.isCurrent(gen)) return
          console.warn('[GenericResourceView] 获取视频时长失败:', error)
          return
        }
        if (!enrichment.isCurrent(gen)) return
        if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
          return
        }

        let wrote = false
        enrichment.commit(gen, item, currentItem => {
          if (!enrichment.isCurrent(gen)
            || !stillMatchesProbe(currentItem, 'duration', path, durationBefore, false)) return
          wrote = writeEnrichmentField(currentItem, 'duration', duration)
        })
        if (wrote) updatedCount += 1
      },
    )

    if (updatedCount > 0 && enrichment.isCurrent(gen)) await saveData()
  }

  function readWrappedField(item: unknown, key: string, valueFallback: 'nullish' | 'truthy' = 'nullish'): unknown {
    if (!isEnrichmentRecord(item)) return undefined
    const field = item[key]
    if (field !== null && typeof field === 'object' && 'value' in field) {
      const nestedValue = field.value
      return BaseResources.extractPrimitiveValue(valueFallback === 'truthy' ? nestedValue || field : nestedValue ?? field)
    }
    return BaseResources.extractPrimitiveValue(field)
  }

  /**
   * Audio-only identity filter plus single-flight path probing. Unsupported or
   * non-audio resources never reach the duration probe or acquire duration fields.
   */
  const refreshUnknownAudioDurations = async (gen: number): Promise<void> => {
    const toUpdate = getItems().filter((item: T) => {
      const rawType = readWrappedField(item, 'resourceType')
      if (normalizeResourceType(rawType) !== 'audio') return false
      const duration = readWrappedField(item, 'duration')
      return (duration === undefined || duration === null || duration === 0) && readEnrichmentField(item, 'resourcePath') != null
    })
    if (toUpdate.length === 0) return
    let updatedCount = 0
    for (const item of toUpdate) {
      // Stop immediately when a new batch or unmount invalidates this run.
      if (!enrichment.isCurrent(gen)) return
      const pathValue = readWrappedField(item, 'resourcePath', 'truthy')
      if (!pathValue || typeof pathValue !== 'string' || !pathValue.trim()) continue
      const rid = String(readWrappedField(item, 'id') ?? '')
      const probeKey = `${rid}::${pathValue}`
      // Reuse an in-flight probe across batches so mounted and watcher starts do not duplicate IPC.
      let probe = audioDurationInFlight.get(probeKey)
      if (!probe) {
        probe = getAudioDuration(pathValue)
        audioDurationInFlight.set(probeKey, probe)
        probe.then(
          () => { audioDurationInFlight.delete(probeKey) },
          () => { audioDurationInFlight.delete(probeKey) },
        )
      }
      try {
        const duration = await probe
        if (!enrichment.isCurrent(gen)) return
        if (duration > 0) {
          const committed = enrichment.commit(gen, item, current => {
            if (!isEnrichmentRecord(current)) return
            if (isEnrichmentRecord(current['duration']) && 'value' in current['duration']) {
              current['duration'].value = duration
            } else {
              writeEnrichmentField(current, 'duration', duration)
            }
          })
          if (committed) updatedCount++
        }
      } catch (error) {
        console.warn('[GenericResourceView] 获取音频时长失败:', error)
      }
    }
    if (updatedCount > 0 && enrichment.isCurrent(gen)) await saveData()
  }

  /** Runs the page's ordered enrichment jobs under the single shared generation. */
  async function runEnrichmentBatch(): Promise<void> {
    const gen = enrichment.beginBatch()
    if (gen === null) return
    await checkFileExistenceGated(gen)
    if (!enrichment.isCurrent(gen)) return
    await calculateResourceSizes(gen)
    if (!enrichment.isCurrent(gen)) return
    await calculateMangaPagesCounts(gen)
    if (!enrichment.isCurrent(gen)) return
    await calculateAnimeVideoCounts(gen)
    if (!enrichment.isCurrent(gen)) return
    if (getResourceType() === 'Video') {
      void refreshUnknownVideoDurations(gen)
    }
    if (getResourceType() === 'Audio' || getPageId() === 'audio') {
      void refreshUnknownAudioDurations(gen)
    }
  }

  return {
    runEnrichmentBatch,
    checkFileExistence,
    audioDurationInFlightKeys: () => Array.from(audioDurationInFlight.keys()),
  }
}
