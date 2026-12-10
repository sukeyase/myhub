import { shallowRef } from 'vue'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { createPendingWriteExitOwner } from '../../composables/createPendingWriteExitOwner'
import { normalizeMediaResourceIdentity } from '../../utils/mediaResourceIdentity'
import { createScopedResourceSaver } from '../../utils/scopedResourceSaver'
import type { NovelReaderKind, NovelReaderProgressPatch } from '../../utils/ResourceActionHandlers'

export type MyhubNovelReaderSourceSession<TScope> = {
  readonly key: symbol
  readonly resource: BaseResources
  readonly resourceId: string
  readonly canonicalType: string
  readonly rawType: string
  readonly sourcePageId: string
  readonly sourcePath: string
  readonly scope: TScope
  readonly isSourceCurrent: () => boolean
  readonly isPersistenceSourceCurrent: () => boolean
  readonly isActionCurrent: () => boolean
  readonly isSessionCurrent: () => boolean
  readonly progressOwnerKind: 'novel' | 'comic'
  readonly saver: ReturnType<typeof createScopedResourceSaver>
  readonly progressOwner: ReturnType<typeof createPendingWriteExitOwner>
  readonly pendingFields: NovelReaderProgressPatch
  pendingVisitAt: string | null
  pendingCount: number
  retired: boolean
  committed: boolean
  progressErrorShown: boolean
  kind: NovelReaderKind | 'comic' | null
  resolvedPath: string
  onPdfPageChanged: (pageNum: number) => void
  saveProgress: (patch: NovelReaderProgressPatch) => Promise<void>
}

type ReaderCacheSaverTarget<TScope> = {
  readonly resource: BaseResources
  readonly id: string
  readonly rawType: string
  readonly canonicalType: string
  readonly resourceClass: any
  readonly scope: TScope
  readonly cacheOnly: true
  readonly cacheFolderId: string
  readonly cacheSource: object
  readonly parentFolderId: null
}

type ReaderScope = { items: unknown[] }
type ResourceSaver = ReturnType<typeof createScopedResourceSaver>
type QueueReaderWrite<TScope> = <T>(
  scope: TScope,
  task: (scope: TScope) => Promise<T>,
  track?: (operation: Promise<T>) => Promise<T>,
  allowDuringPageExit?: boolean,
  allowAcceptedScopeAfterChange?: boolean,
) => Promise<T>

export interface UseMyhubReaderSessionsOptions<TScope extends ReaderScope> {
  readonly scopedSaver: ResourceSaver
  readonly folderTreeResourceSources: (resource: BaseResources) => Array<{ folderId: string; source: object }>
  readonly registeredResourceInstanceDescriptor: (resource: unknown) => { readonly resourceClass: any } | null
  readonly sameResourceObjectReference: (left: unknown, right: unknown) => boolean
  readonly getCacheOnlyResourceSaver: (target: ReaderCacheSaverTarget<TScope>) => ResourceSaver
  readonly enqueueResourceViewWrite: QueueReaderWrite<TScope>
  readonly reportProgressFailure: (kind: 'novel' | 'comic') => void
}

/** Owns the verified source sessions that persist novel and comic reading progress. */
export function useMyhubReaderSessions<TScope extends ReaderScope>(
  options: UseMyhubReaderSessionsOptions<TScope>,
) {
  const novelReaderSession = shallowRef<MyhubNovelReaderSourceSession<TScope> | null>(null)
  const comicReaderProgressSession = shallowRef<MyhubNovelReaderSourceSession<TScope> | null>(null)
  const novelReaderSourceSessions = new Set<MyhubNovelReaderSourceSession<TScope>>()
  let novelReaderActionGeneration = 0
  let novelReaderDisposed = false

  const beginAction = (): number => ++novelReaderActionGeneration
  const isActionGenerationCurrent = (generation: number | null): boolean =>
    !novelReaderDisposed && (generation === null || generation === novelReaderActionGeneration)
  const isDisposed = (): boolean => novelReaderDisposed
  const dispose = (): void => {
    if (novelReaderDisposed) return
    novelReaderDisposed = true
    novelReaderActionGeneration += 1
  }

  const novelSourcePath = (resource: BaseResources): string => {
    const target = resource as any
    return String(BaseResources.extractPrimitiveValue(
      target.resourcePath?.value || target.filePath?.value || target.resourcePath || target.filePath,
    ) ?? '')
  }

  const getNovelReaderSaver = (
    resource: BaseResources,
    resourceId: string,
    canonicalType: string,
    rawType: string,
    scope: TScope,
  ): ResourceSaver => {
    if (scope.items.some(candidate => options.sameResourceObjectReference(candidate, resource)) &&
        options.scopedSaver.getSnapshot(resourceId) !== undefined) {
      return options.scopedSaver
    }

    const cacheSources = options.folderTreeResourceSources(resource)
    if (cacheSources.length === 1) {
      const descriptor = options.registeredResourceInstanceDescriptor(resource)
      return options.getCacheOnlyResourceSaver({
        resource,
        id: resourceId,
        rawType,
        canonicalType,
        resourceClass: descriptor?.resourceClass,
        scope,
        cacheOnly: true,
        cacheFolderId: cacheSources[0].folderId,
        cacheSource: cacheSources[0].source,
        parentFolderId: null,
      })
    }

    const saver = createScopedResourceSaver({
      getSaveData: (item: BaseResources) => item.getSaveData(),
      saveResource: async (resourceType: string, data: unknown) => {
        const api = window.electronAPI
        if (!api || typeof api.sqliteSaveResource !== 'function') {
          return { ok: false, message: '资源保存服务不可用' }
        }
        return api.sqliteSaveResource(resourceType, data)
      },
      extractId: (item: BaseResources) => {
        const id = BaseResources.extractPrimitiveValue(item.id)
        return id === null || id === undefined || String(id).trim() === '' ? null : String(id)
      },
      extractResourceType: (item: BaseResources) => String(BaseResources.extractPrimitiveValue(item.resourceType) ?? ''),
    })
    saver.initSnapshots([resource])
    return saver
  }

  const readerFieldsAreEmpty = (session: MyhubNovelReaderSourceSession<TScope>): boolean =>
    session.pendingVisitAt === null && Object.keys(session.pendingFields).length === 0

  const cleanupRetiredNovelReaderSession = (session: MyhubNovelReaderSourceSession<TScope>): void => {
    if (session.retired && session.pendingCount === 0 && readerFieldsAreEmpty(session)) {
      novelReaderSourceSessions.delete(session)
    }
  }

  const retireNovelReaderSession = (session: MyhubNovelReaderSourceSession<TScope>): void => {
    session.retired = true
    cleanupRetiredNovelReaderSession(session)
  }

  const observeNovelReaderWrite = (
    session: MyhubNovelReaderSourceSession<TScope>,
    operation: Promise<void>,
  ): Promise<void> => {
    session.pendingCount += 1
    void operation.then(
      () => {
        session.pendingCount -= 1
        cleanupRetiredNovelReaderSession(session)
      },
      () => {
        session.pendingCount -= 1
        cleanupRetiredNovelReaderSession(session)
      },
    )
    return operation
  }

  const setNovelField = (resource: BaseResources, fieldName: string, value: unknown): void => {
    const target = resource as any
    const field = target[fieldName]
    if (field && typeof field === 'object' && 'value' in field) field.value = value
    else target[fieldName] = value
  }

  const writeNovelReaderSessionFields = (
    session: MyhubNovelReaderSourceSession<TScope>,
    requireCurrent: boolean,
  ): Promise<void> => {
    const fieldSnapshot: NovelReaderProgressPatch = { ...session.pendingFields }
    const visitSnapshot = session.pendingVisitAt
    if (Object.keys(fieldSnapshot).length === 0 && visitSnapshot === null) return Promise.resolve()

    return options.enqueueResourceViewWrite(session.scope, async () => {
      const current = () => {
        if (!requireCurrent) return true
        if (!session.committed) return session.isActionCurrent()
        return session.progressOwnerKind === 'comic'
          ? session.isPersistenceSourceCurrent()
          : session.isSessionCurrent()
      }
      if (!current()) throw new Error('RESOURCE_SCOPE_CHANGED')
      const api = window.electronAPI
      let persistedFields: Record<string, unknown>
      const saveMangaReading = session.progressOwnerKind === 'comic' ? api?.saveMangaReading : undefined
      if (saveMangaReading) {
        const result = await saveMangaReading({
          resourceId: session.resourceId,
          sourcePageId: session.sourcePageId,
          sourcePath: session.sourcePath,
          ...(fieldSnapshot.currentPage === undefined ? {} : { currentPage: fieldSnapshot.currentPage }),
          ...(visitSnapshot === null ? {} : { visitedAt: visitSnapshot }),
        })
        if (result.ok === false) throw new Error(result.code)
        persistedFields = {
          ...(fieldSnapshot.currentPage === undefined ? {} : { currentPage: fieldSnapshot.currentPage }),
          ...(visitSnapshot === null ? {} : { visitedSessions: result.visitedSessions }),
        }
        if (visitSnapshot !== null && !Array.isArray(result.visitedSessions)) throw new Error('INVALID_MANGA_READING_ACK')
      } else {
        if (!api || typeof api.sqliteGetPageData !== 'function') throw new Error('SOURCE_PAGE_UNAVAILABLE')
        const pageResult = await api.sqliteGetPageData(session.sourcePageId)
        if (!current()) throw new Error('RESOURCE_SCOPE_CHANGED')
        if (!pageResult?.ok || !Array.isArray(pageResult.data)) throw new Error('SOURCE_PAGE_UNAVAILABLE')

        const row = pageResult.data.find((candidate: any) =>
          String(candidate?.id ?? '').trim() === session.resourceId &&
          normalizeMediaResourceIdentity(candidate?.resourceType) === session.canonicalType,
        ) as Record<string, unknown> | undefined
        if (!row) throw new Error('RESOURCE_NOT_IN_SOURCE_PAGE')
        const rowPath = String(BaseResources.extractPrimitiveValue(
          (row as any).resourcePath?.value || (row as any).filePath?.value ||
            (row as any).resourcePath || (row as any).filePath,
        ) ?? '')
        if (rowPath !== session.sourcePath) throw new Error('RESOURCE_SOURCE_CHANGED')

        const candidate: Record<string, unknown> = { ...row }
        if (fieldSnapshot.currentPage !== undefined) candidate.currentPage = fieldSnapshot.currentPage
        if (fieldSnapshot.epubLocation !== undefined) candidate.epubLocation = fieldSnapshot.epubLocation
        if (visitSnapshot !== null) {
          const visited = Array.isArray(row.visitedSessions) ? [...row.visitedSessions] : []
          candidate.visitedSessions = visited.includes(visitSnapshot) ? visited : [...visited, visitSnapshot]
        }
        if (!current()) throw new Error('RESOURCE_SCOPE_CHANGED')
        await session.saver.saveResourceCandidate(session.resource, candidate)
        persistedFields = candidate
      }

      // Keep the ACK on its verified source candidate, even after another album
      // takes over. Never project it to a new album or over newer comic progress.
      const newerComicPositionIsPending = session.progressOwnerKind === 'comic' &&
        Array.from(novelReaderSourceSessions).some(candidate =>
          candidate !== session &&
          candidate.progressOwnerKind === 'comic' &&
          candidate.resourceId === session.resourceId &&
          candidate.canonicalType === session.canonicalType &&
          candidate.sourcePageId === session.sourcePageId &&
          candidate.sourcePath === session.sourcePath &&
          candidate.pendingFields.currentPage !== undefined,
        )
      const currentPageAckIsLatest = session.progressOwnerKind !== 'comic' ||
        fieldSnapshot.currentPage === undefined ||
        session.pendingFields.currentPage === undefined ||
        Object.is(session.pendingFields.currentPage, fieldSnapshot.currentPage)
      const stillOwnsLiveModel = session.committed
        ? (session.progressOwnerKind === 'comic'
          ? session.isPersistenceSourceCurrent()
          : session.isSessionCurrent())
        : session.isActionCurrent()
      if (stillOwnsLiveModel) {
        if (saveMangaReading) {
          session.saver.applyPersistedPatch(session.resourceId, persistedFields, 'manga-reading')
        }
        if (fieldSnapshot.currentPage !== undefined && currentPageAckIsLatest && !newerComicPositionIsPending) {
          setNovelField(session.resource, 'currentPage', fieldSnapshot.currentPage)
        }
        if (fieldSnapshot.epubLocation !== undefined) {
          setNovelField(session.resource, 'epubLocation', fieldSnapshot.epubLocation)
        }
        if (visitSnapshot !== null) {
          setNovelField(session.resource, 'visitedSessions', persistedFields.visitedSessions)
        }
      }
      for (const [field, value] of Object.entries(fieldSnapshot)) {
        if (Object.is((session.pendingFields as any)[field], value)) delete (session.pendingFields as any)[field]
      }
      if (session.pendingVisitAt === visitSnapshot) session.pendingVisitAt = null
    }, operation => operation, true, true)
  }

  const queueNovelReaderSessionFields = (session: MyhubNovelReaderSourceSession<TScope>): Promise<void> => {
    const current = session.committed ? session.isSessionCurrent() : session.isActionCurrent()
    if (!current) return Promise.reject(new Error('RESOURCE_SCOPE_CHANGED'))
    const operation = writeNovelReaderSessionFields(session, true)
    const tracked = session.progressOwner.track(operation)
    return observeNovelReaderWrite(session, tracked)
  }

  const createNovelReaderSourceSession = (
    resource: BaseResources,
    sourcePageId: string,
    scope: TScope,
    isSourceCurrent: () => boolean,
    isActionCurrent: () => boolean,
    progressOwnerKind: 'novel' | 'comic' = 'novel',
  ): MyhubNovelReaderSourceSession<TScope> => {
    const resourceIdValue = BaseResources.extractPrimitiveValue(resource.id)
    const rawTypeValue = BaseResources.extractPrimitiveValue(resource.resourceType)
    const resourceId = String(resourceIdValue ?? '').trim()
    const rawType = String(rawTypeValue ?? '')
    const canonicalType = normalizeMediaResourceIdentity(rawType) || ''
    const expectedCanonicalType = progressOwnerKind === 'comic' ? 'manga' : 'novel'
    if (!resourceId || canonicalType !== expectedCanonicalType || !sourcePageId) throw new Error('READER_CONTEXT_UNAVAILABLE')

    const saver = getNovelReaderSaver(resource, resourceId, canonicalType, rawType, scope)
    let session: MyhubNovelReaderSourceSession<TScope>
    const progressOwner = createPendingWriteExitOwner(() => {
      const operation = writeNovelReaderSessionFields(session, false)
      return observeNovelReaderWrite(session, operation)
    })
    session = {
      key: Symbol(`${progressOwnerKind}-reader:${resourceId}`),
      resource,
      resourceId,
      canonicalType,
      rawType,
      sourcePageId,
      sourcePath: novelSourcePath(resource),
      scope,
      isSourceCurrent,
      isPersistenceSourceCurrent: isSourceCurrent,
      isActionCurrent,
      isSessionCurrent: () => (progressOwnerKind === 'comic'
        ? comicReaderProgressSession.value === session
        : novelReaderSession.value === session) && session.isSourceCurrent(),
      progressOwnerKind,
      saver,
      progressOwner,
      pendingFields: {},
      pendingVisitAt: null,
      pendingCount: 0,
      retired: false,
      committed: false,
      progressErrorShown: false,
      kind: null,
      resolvedPath: '',
      onPdfPageChanged: (pageNum: number) => {
        if (session.kind !== 'pdf' || !session.isSessionCurrent() || !Number.isInteger(pageNum) || pageNum < 1) return
        void session.saveProgress({ currentPage: pageNum }).catch(() => {
          if (session.isSessionCurrent() && !session.progressErrorShown) {
            session.progressErrorShown = true
            options.reportProgressFailure('novel')
          }
        })
      },
      saveProgress: async (patch: NovelReaderProgressPatch) => {
        if (!session.isSessionCurrent()) throw new Error('RESOURCE_SCOPE_CHANGED')
        if (session.kind === 'pdf' || session.kind === 'comic') {
          if (patch.currentPage === undefined || !Number.isInteger(patch.currentPage) || patch.currentPage < 1 ||
              patch.epubLocation !== undefined) throw new Error('INVALID_READER_PROGRESS')
          session.pendingFields.currentPage = patch.currentPage
        } else if (session.kind === 'epub') {
          if (typeof patch.epubLocation !== 'string' || !patch.epubLocation.startsWith('epubcfi(') ||
              patch.epubLocation.length > 10000 || patch.currentPage !== undefined) {
            throw new Error('INVALID_READER_PROGRESS')
          }
          session.pendingFields.epubLocation = patch.epubLocation
        } else {
          throw new Error('READER_PROGRESS_UNAVAILABLE')
        }
        return queueNovelReaderSessionFields(session)
      },
    }
    novelReaderSourceSessions.add(session)
    return session
  }

  const activateComicReaderProgressSession = (session: MyhubNovelReaderSourceSession<TScope>): void => {
    const previous = comicReaderProgressSession.value
    if (previous && previous !== session) retireNovelReaderSession(previous)
    session.kind = 'comic'
    session.committed = true
    comicReaderProgressSession.value = session
  }

  const retireActiveComicReaderProgressSession = (): void => {
    const previous = comicReaderProgressSession.value
    comicReaderProgressSession.value = null
    if (previous) retireNovelReaderSession(previous)
  }

  const createComicReaderProgressSession = (
    resource: BaseResources,
    sourcePageId: string,
    scope: TScope,
    isSourceCurrent: () => boolean,
    isActionCurrent: () => boolean,
  ): MyhubNovelReaderSourceSession<TScope> => createNovelReaderSourceSession(
    resource,
    sourcePageId,
    scope,
    isSourceCurrent,
    isActionCurrent,
    'comic',
  )

  const reportComicReaderProgressFailure = (session: MyhubNovelReaderSourceSession<TScope>): void => {
    if (!session.isSessionCurrent() || session.progressErrorShown) return
    session.progressErrorShown = true
    options.reportProgressFailure('comic')
  }

  const saveNovelReaderVisit = (session: MyhubNovelReaderSourceSession<TScope>): Promise<void> => {
    if (!(session.committed ? session.isSessionCurrent() : session.isActionCurrent())) {
      return Promise.reject(new Error('RESOURCE_SCOPE_CHANGED'))
    }
    session.pendingVisitAt ??= new Date().toISOString()
    return queueNovelReaderSessionFields(session)
  }

  const getExitOwners = () => Array.from(novelReaderSourceSessions, session => session.progressOwner.owner)

  return {
    novelReaderSession,
    comicReaderProgressSession,
    beginAction,
    isActionGenerationCurrent,
    isDisposed,
    dispose,
    createNovelReaderSourceSession,
    createComicReaderProgressSession,
    activateComicReaderProgressSession,
    retireActiveComicReaderProgressSession,
    retireNovelReaderSession,
    reportComicReaderProgressFailure,
    saveNovelReaderVisit,
    getExitOwners,
  }
}
