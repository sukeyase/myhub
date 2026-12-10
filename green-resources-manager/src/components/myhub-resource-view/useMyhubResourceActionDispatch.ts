import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import type { ResourceModelFieldPatch } from '../../utils/resourceModelCandidate'
import { classifyNovelFile } from '../../constants/novelExtensions'
import { recordActivityFromParts } from '../../services/ResourceActivityService'
import type {
  GameSessionBindingSnapshot,
  GameSessionResourceRef,
  GameSessionSnapshot,
  GameSessionTarget,
} from '../../types/gameSession'
import type { FolderVideo } from '../../types/video'
import type { ResourceOpenWithChoice, ResourceOpenWithKind } from '../../types/resourceOpenWith'
import { normalizeMediaResourceIdentity } from '../../utils/mediaResourceIdentity'
import { resourceIdentityKey } from '../../composables/useComicViewerSession'
import { executeActionHandler, type ActionExecutionResult, type ActionHandlerContext, type NovelReaderKind, type NovelReaderProgressPatch } from '../../utils/ResourceActionHandlers'
import { reportResourceActionForAcceptance } from '../../utils/resourceActionAcceptanceObservation'
import type { ResourceActionOptions } from '../../composables/useResourceLibraryActions'
import type { MyhubNovelReaderSourceSession } from './useMyhubReaderSessions'
import type { ComicViewerLease } from '../../composables/useComicViewerSession'
import type { useGameRunningStore } from '../../stores/game-running'
import type { createScopedResourceSaver } from '../../utils/scopedResourceSaver'
import type { useComicViewerSession } from '../../composables/useComicViewerSession'
import i18n from '../../locales'
import notify from '../../utils/NotificationService.ts'

type ResourceActionScope = { readonly items: BaseResources[] }
type ActionCell<T> = { value: T }
type ScopedResourceSaver = ReturnType<typeof createScopedResourceSaver>
type GameRunningStore = ReturnType<typeof useGameRunningStore>
type ComicViewerSession = ReturnType<typeof useComicViewerSession>
type NovelActionSourceCapture<TScope extends ResourceActionScope> = MyhubNovelActionSourceCapture<TScope>
type ExecutableMenuActionSnapshot<TScope extends ResourceActionScope> = MyhubExecutableMenuActionSnapshot<TScope>
type ResourceOpenWithActionSnapshot<TScope extends ResourceActionScope> = MyhubResourceOpenWithActionSnapshot<TScope>
type NovelReaderSourceSession<TScope extends ResourceActionScope> = MyhubNovelReaderSourceSession<TScope>

export type MyhubNovelActionSourceCapture<TScope extends ResourceActionScope> = {
  readonly sourcePageId: string
  readonly scope: TScope
  readonly isCurrent: () => boolean
}

export type MyhubResourceMenuMutationTarget<TScope extends ResourceActionScope> = {
  readonly resource: BaseResources
  readonly id: string
  readonly rawType: string
  readonly canonicalType: string
  readonly resourceClass: Function
  readonly scope: TScope
  readonly cacheOnly: boolean
  readonly cacheFolderId: string | null
  readonly cacheSource: object | null
  readonly parentFolderId: string | null
}

export type MyhubExecutableMenuActionSnapshot<TScope extends ResourceActionScope> = {
  readonly target: MyhubResourceMenuMutationTarget<TScope> | null
  readonly actionKey: 'launch' | 'launchWithLocale' | 'terminate'
  readonly wasRunning: boolean
  readonly wasPending: boolean
  readonly modernSessionApi: boolean
  readonly pendingSessionId: string | null
  readonly runtime: { readonly pid: number; readonly startTime: number; readonly sessionId?: string } | null
  stateChangeNotified: boolean
}

export type MyhubResourceOpenWithActionSnapshot<TScope extends ResourceActionScope> = {
  readonly resource: BaseResources
  readonly kind: ResourceOpenWithKind
  readonly id: string
  readonly rawType: string
  readonly canonicalType: string
  readonly sourcePath: string | null
  readonly bindingSnapshot: string | null
  readonly resourceChoice: ResourceOpenWithChoice | null
  readonly temporaryChoice: ResourceOpenWithChoice | null
  readonly resourceChoiceInvalid: boolean
  readonly choiceSignature: string
  readonly scope: TScope
  readonly sourcePageId: string
  readonly mutationTarget: MyhubResourceMenuMutationTarget<TScope> | null
  readonly sourceCaptureCurrent: (() => boolean) | null
  readonly episodeVideo: FolderVideo | null
  readonly returnFocusTarget: HTMLElement | null
  readonly dialogOperationId: number | null
  readonly resourceLabel: string
}

export interface MyhubResourceActionDispatchPorts<TScope extends ResourceActionScope> {
  readonly items: ActionCell<BaseResources[]>
  readonly isFolderWindow: ActionCell<boolean>
  readonly folderWindowPageId: () => string | null | undefined
  readonly pageConfigId: () => string | undefined
  readonly currentPageId: ActionCell<string>
  readonly resourceType: ActionCell<string | null | undefined>
  readonly isElectronEnvironment: ActionCell<boolean>
  readonly supportsRunningTracking: ActionCell<boolean>
  readonly gameInitialPlayTimes: ActionCell<Map<string, number>>
  readonly showTerminateConfirmDialog: ActionCell<boolean>
  readonly resourceToTerminate: ActionCell<unknown>
  readonly currentReadingNovel: ActionCell<BaseResources | null>
  readonly showNovelReader: ActionCell<boolean>
  readonly showEbookReaderV2: ActionCell<boolean>
  readonly ebookReaderV2FilePath: ActionCell<string>
  readonly epubReadingSession: ActionCell<unknown>
  readonly novelReaderResolvedPath: ActionCell<string>
  readonly readerCloseError: ActionCell<string | null>
  readonly novelReaderSession: ActionCell<MyhubNovelReaderSourceSession<TScope> | null>
  readonly comicReaderProgressSession: ActionCell<MyhubNovelReaderSourceSession<TScope> | null>
  readonly comicViewerSession: ComicViewerSession
  readonly gameRunningStore: GameRunningStore
  readonly scopedSaver: ScopedResourceSaver
  readonly pageWrites: { isPreparing: () => boolean }
  readonly captureBatchSaveScope: () => TScope
  readonly isBatchSaveScopeCurrent: (scope: TScope) => boolean
  readonly isResourceLibraryPayloadCurrent: (resource: BaseResources) => boolean
  readonly getGameSessionResourceRef: (resource: unknown) => GameSessionResourceRef | null
  readonly isModernGameSessionApiAvailable: () => boolean
  readonly getGameProcessBindingReturnFocusTarget: (resource: BaseResources) => HTMLElement | null
  readonly resourceOpenWithKind: (resource: unknown) => ResourceOpenWithKind | null
  readonly captureResourceOpenWithAction: (
    resource: unknown,
    sourceCapture?: MyhubNovelActionSourceCapture<TScope>,
  ) => MyhubResourceOpenWithActionSnapshot<TScope> | null
  readonly resourceOpenWithInFlight: Set<string>
  readonly currentComicOpenRequestGeneration: () => number
  readonly advanceComicOpenRequestGeneration: () => number
  readonly advanceNovelReaderGeneration: () => number
  readonly beginAction: () => number
  readonly isActionGenerationCurrent: (generation: number | null) => boolean
  readonly isDisposed: () => boolean
  readonly isResourceOpenWithActionCurrent: (snapshot: MyhubResourceOpenWithActionSnapshot<TScope>) => boolean
  readonly isExecutableMenuActionTargetCurrent: (
    snapshot: MyhubExecutableMenuActionSnapshot<TScope>,
    resource: unknown,
  ) => boolean
  readonly isExecutableMenuActionRuntimeCurrent: (snapshot: MyhubExecutableMenuActionSnapshot<TScope>) => boolean
  readonly reportExecutableMenuStateChanged: (snapshot: MyhubExecutableMenuActionSnapshot<TScope>) => void
  readonly openGameProcessBindingDialog: (
    resource: unknown,
    snapshot: GameSessionBindingSnapshot,
    scope: TScope,
    returnFocusTarget: HTMLElement | null,
    isCurrent: () => boolean,
  ) => boolean
  readonly sameResourceObjectReference: (left: unknown, right: unknown) => boolean
  readonly sameGameSessionResourceRef: (left: GameSessionResourceRef, right: GameSessionResourceRef) => boolean
  readonly isResourceRunning: (resource: unknown) => boolean
  readonly isGameSessionTerminationForbidden: (resource: unknown, expectedSessionId?: string) => boolean
  readonly notifyGameSessionTerminationForbidden: () => void
  readonly notifyGameProcessBindingPending: (snapshot: GameSessionBindingSnapshot) => void
  readonly clearActiveExecutableMenuTerminateTarget: () => void
  readonly closeResourceDetail?: () => void
  readonly getDetailSelectedItem: () => unknown
  readonly saveData: () => Promise<unknown>
  readonly captureResourceMenuMutationTarget: (
    resource: unknown,
  ) => MyhubResourceMenuMutationTarget<TScope> | null
  readonly isResourceMenuMutationTargetCurrent: (target: MyhubResourceMenuMutationTarget<TScope>) => boolean
  readonly getCacheOnlyResourceSaver: (target: MyhubResourceMenuMutationTarget<TScope>) => ScopedResourceSaver
  readonly persistPageScope: (scope: TScope, resources?: BaseResources[]) => Promise<unknown>
  readonly enqueueResourceViewWrite: <T>(
    scope: TScope,
    task: (scope: TScope) => Promise<T>,
  ) => Promise<T>
  readonly buildResourceModelCandidate: <T extends BaseResources>(current: T, updates: unknown) => T
  readonly buildResourceModelFieldPatch: <T extends BaseResources>(
    current: T,
    candidate: T,
    candidateData?: Record<string, unknown>,
  ) => ResourceModelFieldPatch[]
  readonly resourceModelPatchForField: (
    resource: BaseResources,
    patches: ResourceModelFieldPatch[],
    fieldName: string,
  ) => ResourceModelFieldPatch | undefined
  readonly projectResourceMenuCandidateFields: (
    target: MyhubResourceMenuMutationTarget<TScope>,
    candidateData: Record<string, unknown>,
    patches: ResourceModelFieldPatch[],
    fieldNames: readonly string[],
  ) => { projected: number; skipped: number }
  readonly resourceOpenWithErrorKey: (code: string | undefined) => string
  readonly recordResourceOpenWithVisit: (snapshot: MyhubResourceOpenWithActionSnapshot<TScope>) => Promise<void>
  readonly readResourceOpenWithSourceRow: (
    snapshot: MyhubResourceOpenWithActionSnapshot<TScope>,
  ) => Promise<Record<string, unknown>>
  readonly createNovelReaderSourceSession: (
    resource: BaseResources,
    sourcePageId: string,
    scope: TScope,
    isSourceCurrent: () => boolean,
    isActionCurrent: () => boolean,
  ) => MyhubNovelReaderSourceSession<TScope>
  readonly createComicReaderProgressSession: (
    resource: BaseResources,
    sourcePageId: string,
    scope: TScope,
    isSourceCurrent: () => boolean,
    isActionCurrent: () => boolean,
  ) => MyhubNovelReaderSourceSession<TScope>
  readonly activateComicReaderProgressSession: (session: MyhubNovelReaderSourceSession<TScope>) => void
  readonly retireActiveComicReaderProgressSession: () => void
  readonly retireNovelReaderSession: (session: MyhubNovelReaderSourceSession<TScope>) => void
  readonly reportComicReaderProgressFailure: (session: MyhubNovelReaderSourceSession<TScope>) => void
  readonly saveNovelReaderVisit: (session: MyhubNovelReaderSourceSession<TScope>) => Promise<void>
}

/** Build the GRV resource action dispatcher around its live application owners. */
export function useMyhubResourceActionDispatch<TScope extends ResourceActionScope>(
  ports: MyhubResourceActionDispatchPorts<TScope>,
) {
  const {
    items,
    isFolderWindow,
    folderWindowPageId,
    pageConfigId,
    currentPageId,
    resourceType,
    isElectronEnvironment,
    supportsRunningTracking,
    gameInitialPlayTimes,
    showTerminateConfirmDialog,
    resourceToTerminate,
    currentReadingNovel,
    showNovelReader,
    showEbookReaderV2,
    ebookReaderV2FilePath,
    epubReadingSession,
    novelReaderResolvedPath,
    readerCloseError,
    novelReaderSession,
    comicReaderProgressSession,
    comicViewerSession,
    gameRunningStore,
    scopedSaver,
    pageWrites,
    captureBatchSaveScope,
    isBatchSaveScopeCurrent,
    isResourceLibraryPayloadCurrent,
    getGameSessionResourceRef,
    isModernGameSessionApiAvailable,
    getGameProcessBindingReturnFocusTarget,
    resourceOpenWithKind,
    captureResourceOpenWithAction,
    resourceOpenWithInFlight,
    currentComicOpenRequestGeneration,
    advanceComicOpenRequestGeneration,
    advanceNovelReaderGeneration,
    beginAction,
    isActionGenerationCurrent,
    isDisposed,
    isResourceOpenWithActionCurrent,
    isExecutableMenuActionTargetCurrent,
    isExecutableMenuActionRuntimeCurrent,
    reportExecutableMenuStateChanged,
    openGameProcessBindingDialog,
    sameResourceObjectReference,
    sameGameSessionResourceRef,
    isResourceRunning,
    isGameSessionTerminationForbidden,
    notifyGameSessionTerminationForbidden,
    notifyGameProcessBindingPending,
    clearActiveExecutableMenuTerminateTarget,
    closeResourceDetail,
    getDetailSelectedItem,
    saveData,
    captureResourceMenuMutationTarget,
    isResourceMenuMutationTargetCurrent,
    getCacheOnlyResourceSaver,
    persistPageScope,
    enqueueResourceViewWrite,
    buildResourceModelCandidate,
    buildResourceModelFieldPatch,
    resourceModelPatchForField,
    projectResourceMenuCandidateFields,
    resourceOpenWithErrorKey,
    recordResourceOpenWithVisit,
    readResourceOpenWithSourceRow,
    createNovelReaderSourceSession,
    createComicReaderProgressSession,
    activateComicReaderProgressSession,
    retireActiveComicReaderProgressSession,
    retireNovelReaderSession,
    reportComicReaderProgressFailure,
    saveNovelReaderVisit,
  } = ports
    const handleResourceActionWithSource = async (
      resource: BaseResources,
      options?: ResourceActionOptions,
      sourceCapture?: NovelActionSourceCapture<TScope>,
      executableMenuAction?: ExecutableMenuActionSnapshot<TScope>,
      providedOpenWithSnapshot?: ResourceOpenWithActionSnapshot<TScope>,
    ) => {
      // 从资源实例获取实际的资源类型
      const actualResourceType = BaseResources.extractPrimitiveValue(
        resource.resourceType?.value || resource.resourceType
      ) || resource?.constructor?.name || resourceType.value

      const actionResourceId = BaseResources.extractPrimitiveValue(resource.id?.value ?? resource.id)
      const actionResourceType = BaseResources.extractPrimitiveValue(resource.resourceType?.value || resource.resourceType) || ''
      const actionGameSessionRef = getGameSessionResourceRef(resource)
      const actionHandlerName = options?.handlerName ?? (
        typeof (resource.constructor as (Function & { getActionHandlerName?: () => string | null }) | undefined)?.getActionHandlerName === 'function'
          ? (resource.constructor as Function & { getActionHandlerName: () => string | null }).getActionHandlerName()
          : null
      )
      const modernGameSessionLaunchAction = actionGameSessionRef !== null &&
        isModernGameSessionApiAvailable() &&
        (actionHandlerName === 'launchExecutable' || actionHandlerName === 'launchWithLocale')
      const gameProcessBindingReturnTarget = modernGameSessionLaunchAction
        ? getGameProcessBindingReturnFocusTarget(resource)
        : null

      const scope = sourceCapture?.scope ?? captureBatchSaveScope()
      const sourcePageId = sourceCapture?.sourcePageId || (
        isFolderWindow.value ? folderWindowPageId() : pageConfigId()
      ) || currentPageId.value
      const canonicalType = normalizeMediaResourceIdentity(actualResourceType)
      const isNovelAction = canonicalType === 'novel'
      const openWithKind = resourceOpenWithKind(resource)
      const isOpenWithAction = openWithKind !== null
      const isComicViewerOpenAction = openWithKind === 'singleImage' || openWithKind === 'manga'
      const openWithSnapshot = isOpenWithAction
        ? (providedOpenWithSnapshot ?? captureResourceOpenWithAction(resource, sourceCapture))
        : null
      if (isOpenWithAction && !openWithSnapshot) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      const openWithDispatchKey = openWithSnapshot
        ? `${openWithSnapshot.rawType}::${openWithSnapshot.id}`
        : null
      // A duplicate entrance for the same resource must not supersede the
      // already-running comic viewer request before it is rejected.
      if (openWithDispatchKey && resourceOpenWithInFlight.has(openWithDispatchKey)) {
        return { ok: false, code: 'ACTION_NOT_EXECUTED' }
      }
      const comicOpenRequestGenerationForAction = isComicViewerOpenAction
        ? advanceComicOpenRequestGeneration()
        : null
      const actionNeedsCurrentGuard = isNovelAction || sourceCapture !== undefined || isOpenWithAction ||
        modernGameSessionLaunchAction
      const isComicOpenRequestCurrent = () => comicOpenRequestGenerationForAction === null ||
        comicOpenRequestGenerationForAction === currentComicOpenRequestGeneration()
      const novelActionGeneration = isNovelAction ? beginAction() : null
      // Once comic open has committed, pending progress stays tied to the captured
      // source page. The row id/type/path check in writeNovelReaderSessionFields is
      // the authoritative source validation; do not bind it to viewer or menu state.
      const isPersistenceSourceCurrent = () => !isDisposed() &&
        isBatchSaveScopeCurrent(scope) && sourcePageId.trim().length > 0
      const isSourceCurrent = () => !isDisposed() && isBatchSaveScopeCurrent(scope) &&
        isComicOpenRequestCurrent() &&
        (sourceCapture ? sourceCapture.isCurrent() : (
          resource instanceof BaseResources && isResourceLibraryPayloadCurrent(resource)
        ))
      const isActionCurrent = () => isSourceCurrent() && !pageWrites.isPreparing() &&
        isActionGenerationCurrent(novelActionGeneration) &&
        (!openWithSnapshot || isResourceOpenWithActionCurrent(openWithSnapshot))
      const isHandlerCurrent = () => {
        if (executableMenuAction) {
          if (!isExecutableMenuActionTargetCurrent(executableMenuAction, resource)) return false
          if (!isExecutableMenuActionRuntimeCurrent(executableMenuAction)) {
            reportExecutableMenuStateChanged(executableMenuAction)
            return false
          }
        }
        return !actionNeedsCurrentGuard || isActionCurrent()
      }
      if (modernGameSessionLaunchAction && actionGameSessionRef) {
        const pending = gameRunningStore.getPendingGameSession(actionGameSessionRef)
        if (pending) {
          if (!isActionCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
          openGameProcessBindingDialog(
            resource,
            pending,
            scope,
            gameProcessBindingReturnTarget,
            isActionCurrent,
          )
          return { ok: true }
        }
      }
      if (isNovelAction && !isActionCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      let novelSourceSession: NovelReaderSourceSession<TScope> | null = null
      if (isNovelAction && resource instanceof BaseResources) {
        try {
          novelSourceSession = createNovelReaderSourceSession(
            resource,
            sourcePageId,
            scope,
            isSourceCurrent,
            isActionCurrent,
          )
        } catch (error) {
          notify.toast('error', '打开失败', error instanceof Error ? error.message : '阅读上下文不可用')
          return { ok: false, code: error instanceof Error ? error.message : 'READER_CONTEXT_UNAVAILABLE' }
        }
      }
      if (isNovelAction && !novelSourceSession) return { ok: false, code: 'READER_CONTEXT_UNAVAILABLE' }
      const detailSelectionAtStart = getDetailSelectedItem()
      // Preserve a comic action's result after close/dispose only when this
      // exact action passed the real viewer-session commit point.
      let comicOpenCommitted = false
      let comicSourceSession: NovelReaderSourceSession<TScope> | null = null
      const hasCommittedComicOpen = () => isComicViewerOpenAction && comicOpenCommitted

      if (openWithDispatchKey) resourceOpenWithInFlight.add(openWithDispatchKey)
      if (openWithSnapshot && !openWithSnapshot.mutationTarget && openWithSnapshot.sourceCaptureCurrent) {
        try {
          await readResourceOpenWithSourceRow(openWithSnapshot)
          if (!isActionCurrent()) throw new Error('RESOURCE_SCOPE_CHANGED')
        } catch (error) {
          if (openWithDispatchKey) resourceOpenWithInFlight.delete(openWithDispatchKey)
          const code = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
            ? error.message
            : 'SOURCE_PAGE_UNAVAILABLE'
          return { ok: false, code: code === 'RESOURCE_SOURCE_CHANGED' || code === 'RESOURCE_NOT_IN_SOURCE_PAGE'
            ? 'RESOURCE_SCOPE_CHANGED'
            : code }
        }
      }

      const actionMutationTarget = captureResourceMenuMutationTarget(resource)

      // 构建 handler 上下文
      const context: ActionHandlerContext = {
        isElectronEnvironment: isElectronEnvironment.value,
        isCurrent: actionNeedsCurrentGuard || executableMenuAction ? isHandlerCurrent : undefined,
        temporaryChoice: options?.temporaryChoice ?? null,
        recordResourceOpenVisit: async (targetResource: unknown) => {
          if (!openWithSnapshot || !sameResourceObjectReference(targetResource, openWithSnapshot.resource)) {
            throw new Error('RESOURCE_SCOPE_CHANGED')
          }
          try {
            await recordResourceOpenWithVisit(openWithSnapshot)
          } catch (error) {
            const code = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
              ? error.message
              : ''
            if (code === 'RESOURCE_SOURCE_CHANGED' || code === 'RESOURCE_NOT_IN_SOURCE_PAGE') {
              throw new Error('RESOURCE_SCOPE_CHANGED')
            }
            throw error
          }
        },
        updateResource: async (id: string, updates: unknown) => {
          const target = actionMutationTarget
          const isTargetCurrent = () => !!target && isSourceCurrent() && isResourceMenuMutationTargetCurrent(target)
          if (!target || String(id ?? '') !== target.id || !isTargetCurrent()) throw new Error('RESOURCE_SCOPE_CHANGED')
          if (!updates || typeof updates !== 'object' || Array.isArray(updates)) throw new Error('RESOURCE_UPDATE_INVALID')
          // Own the submitted data before admission; the caller cannot retarget queued work.
          const submitted = JSON.parse(JSON.stringify(updates)) as Record<string, unknown>
          await enqueueResourceViewWrite(target.scope, async () => {
            if (!isTargetCurrent()) throw new Error('RESOURCE_SCOPE_CHANGED')
            const candidate = buildResourceModelCandidate(target.resource, submitted)
            const data = candidate.getSaveData() as Record<string, unknown>
            const patches = buildResourceModelFieldPatch(target.resource, candidate, data)
            const fields = Object.keys(submitted).filter(key => resourceModelPatchForField(target.resource, patches, key))
            if (fields.length === 0) return
            if (target.cacheOnly) {
              await getCacheOnlyResourceSaver(target).saveResourceCandidate(target.resource, data)
            } else if (isFolderWindow.value) {
              await scopedSaver.saveResourceCandidate(target.resource, data)
            } else {
              const candidatePage = target.scope.items.map(current =>
                sameResourceObjectReference(current, target.resource) ? candidate : current,
              )
              await persistPageScope(target.scope, candidatePage)
            }
            if (!isTargetCurrent()) return
            projectResourceMenuCandidateFields(target, data, patches, fields)
          })
        },
        isResourceRunning: (resource: unknown) => {
          return isResourceRunning(resource)
        },
        addRunningResource: (resourceInfo: { id: string; pid: number; windowTitles?: string[]; gameName?: string }) => {
          // 凡配置了 launchExecutable 的资源（游戏、软件等）都登记到运行列表
          if (supportsRunningTracking.value) {
            gameRunningStore.addRunningGame({
              id: resourceInfo.id,
              pid: resourceInfo.pid,
              windowTitles: resourceInfo.windowTitles || [],
              gameName: resourceInfo.gameName || ''
            })
          }
        },
        removeRunningResource: (resourceId: string) => {
          if (supportsRunningTracking.value) {
            gameRunningStore.removeRunningGame(resourceId)
          }
        },
        getInitialPlayTime: (resourceId: string) => {
          // 获取资源启动时的初始 playTime
          const actionIdentity = resourceIdentityKey(resource)
          const item = items.value.find((candidate: BaseResources) =>
            String(candidate.id?.value ?? candidate.id ?? '') === String(resourceId) &&
            (!actionNeedsCurrentGuard || (actionIdentity !== null && resourceIdentityKey(candidate) === actionIdentity)),
          )
          if (item) {
          const playTime = BaseResources.extractPrimitiveValue(Reflect.get(item, 'playTime'))
            return playTime != null ? playTime : 0
          }
          return 0
        },
        saveInitialPlayTime: (resourceId: string, playTime: number) => {
          // 保存初始运行时长到 Map 中
          gameInitialPlayTimes.value.set(resourceId, playTime)
        },
        gameSessionResourceRef: actionGameSessionRef,
        modernGameSessionApi: actionGameSessionRef !== null && isModernGameSessionApiAvailable(),
        registerGameSession: (snapshot: GameSessionSnapshot) => {
          if (!actionGameSessionRef || !sameGameSessionResourceRef(snapshot.resourceRef, actionGameSessionRef)) return false
          return gameRunningStore.applyGameSessionSnapshot(snapshot)
        },
        getPendingGameSession: (resourceRef: GameSessionResourceRef) => {
          if (!actionGameSessionRef || !sameGameSessionResourceRef(resourceRef, actionGameSessionRef)) return undefined
          return gameRunningStore.getPendingGameSession(resourceRef)
        },
        syncGameSession: (target) => {
          if (!actionGameSessionRef || !sameGameSessionResourceRef(target.resourceRef, actionGameSessionRef)) return Promise.resolve(false)
          return gameRunningStore.syncGameSessionTarget(target)
        },
        notifyGameProcessBindingPending: (snapshot: GameSessionBindingSnapshot) => {
          if (!modernGameSessionLaunchAction || !isActionCurrent() || !actionGameSessionRef ||
              !sameGameSessionResourceRef(snapshot.resourceRef, actionGameSessionRef)) return
          notifyGameProcessBindingPending(snapshot)
        },
        closeDetail: () => {
          if (actionNeedsCurrentGuard || (actionGameSessionRef !== null && isModernGameSessionApiAvailable())) {
            // Only close the exact detail that initiated this action; a late A must not close B.
            if (sourceCapture || !isActionCurrent() || !sameResourceObjectReference(detailSelectionAtStart, resource)) return
          }
          closeResourceDetail?.()
        },
        showTerminateConfirmDialog: (resource: unknown) => {
          if (isGameSessionTerminationForbidden(resource, executableMenuAction?.runtime?.sessionId)) {
            notifyGameSessionTerminationForbidden()
            return
          }
          if (executableMenuAction) {
            if (isExecutableMenuActionTargetCurrent(executableMenuAction, resource) &&
                !isExecutableMenuActionRuntimeCurrent(executableMenuAction)) {
              reportExecutableMenuStateChanged(executableMenuAction)
            }
            return
          }
          clearActiveExecutableMenuTerminateTarget()
          // 显示终止确认对话框
          showTerminateConfirmDialog.value = true
          resourceToTerminate.value = resource
        },
        // PLAN-030：漫画查看器相关方法全部委托给 useComicViewerSession（唯一所有者）。
        // updateViewInfo（浏览 activity/save）保持 GRV 注入，供 handler 成功路径消费。
        setCurrentAlbum: comicViewerSession.setCurrentAlbum,
        setCurrentPageIndex: comicViewerSession.setCurrentPageIndex,
        clearPages: comicViewerSession.clearPages,
        updateViewInfo: async (album: unknown, lease?: ComicViewerLease | null) => {
          // PLAN-031：会话事务边界——lease 已过期（B 接管 / close / dispose）时不写 activity/save
          if (lease && !comicViewerSession.isLeaseCurrent(lease)) return
          if (comicSourceSession && window.electronAPI?.saveMangaReading) {
            if (!sameResourceObjectReference(album, comicSourceSession.resource)) return
            await saveNovelReaderVisit(comicSourceSession)
            return
          }
          if (openWithSnapshot) {
            if (!sameResourceObjectReference(album, openWithSnapshot.resource) || !isActionCurrent()) return
            await recordResourceOpenWithVisit(openWithSnapshot)
            return
          }
          // PLAN-031：按完整权威身份（resourceType:id）匹配，避免同 id 不同资源类型写错对象
          const albumKey = resourceIdentityKey(album)
          if (albumKey === null) return
          const item = items.value.find((i) => resourceIdentityKey(i) === albumKey)
          if (!item) return
          const now = new Date().toISOString()
          // 兼容 ResourceField 与纯数组两种结构
          const visitedSessions = Reflect.get(item, 'visitedSessions') as unknown
          if (visitedSessions != null && typeof visitedSessions === 'object' && 'value' in visitedSessions) {
            const visitedSessionsField = Reflect.get(item, 'visitedSessions') as { value: unknown }
            const sessions = Array.isArray(visitedSessionsField.value) ? visitedSessionsField.value : []
            visitedSessionsField.value = [...sessions, now]
          } else if (Array.isArray(visitedSessions)) {
            Reflect.set(item, 'visitedSessions', [...visitedSessions, now])
          } else {
            Reflect.set(item, 'visitedSessions', [now])
          }
          await saveData()
        },
        loadAlbumPages: comicViewerSession.loadAlbumPages,
        showComicViewer: comicViewerSession.openViewer,
        isComicLeaseCurrent: comicViewerSession.isLeaseCurrent,
        // PLAN-032：唯一可见提交点。handler 在任意不可撤销的
        // visitedSessions/save/activity 之前同步原子完成可见提交。
        commitComicOpen: (lease: ComicViewerLease) => {
          const album = comicViewerSession.currentAlbum.value
          if (canonicalType === 'manga') {
            if (!(resource instanceof BaseResources) || !sameResourceObjectReference(album, resource)) {
              notify.toast('error', '保存阅读位置不可用', '漫画来源信息无效，未打开可恢复进度的阅读器')
              return false
            }
            try {
              comicSourceSession = createComicReaderProgressSession(
                resource,
                sourcePageId,
                scope,
                isPersistenceSourceCurrent,
                isActionCurrent,
              )
            } catch {
              notify.toast('error', '保存阅读位置不可用', '漫画来源信息无效，未打开可恢复进度的阅读器')
              return false
            }
          }
          const committed = comicViewerSession.commitOpen(lease)
          if (committed) {
            comicOpenCommitted = true
            const progressSession = comicSourceSession
            if (progressSession) {
              activateComicReaderProgressSession(progressSession)
              const savedPage = BaseResources.extractPrimitiveValue(Reflect.get(resource, 'currentPage'))
              if (typeof savedPage === 'number' && Number.isInteger(savedPage) &&
                  savedPage > comicViewerSession.pages.value.length) {
                void progressSession.saveProgress({ currentPage: comicViewerSession.currentPageIndex.value + 1 })
                  .catch(() => reportComicReaderProgressFailure(progressSession))
              }
            } else {
              retireActiveComicReaderProgressSession()
            }
          } else if (comicSourceSession) {
            retireNovelReaderSession(comicSourceSession)
            comicSourceSession = null
          }
          return committed
        },
        // 小说只经同步可见提交点打开；PDF/EPUB 的后续写入仍由该来源 session 持有。
        commitNovelOpen: (novel: BaseResources, kind: NovelReaderKind, resolvedPath: string) => {
          const session = novelSourceSession
          if (!session || session.resource !== novel || session.committed || !session.isActionCurrent()) return false
          if ((kind === 'pdf' || kind === 'epub') && typeof session.saveProgress !== 'function') return false

          const previous = novelReaderSession.value
          if (previous && previous !== session) retireNovelReaderSession(previous)
          advanceNovelReaderGeneration()
          session.kind = kind
          session.resolvedPath = resolvedPath
          session.committed = true
          currentReadingNovel.value = novel
          novelReaderSession.value = session
          novelReaderResolvedPath.value = resolvedPath
          readerCloseError.value = null

          if (kind === 'epub') {
            showNovelReader.value = false
            showEbookReaderV2.value = true
            ebookReaderV2FilePath.value = resolvedPath
            epubReadingSession.value = {
              key: session.key,
              initialLocation: BaseResources.extractPrimitiveValue(Reflect.get(novel, 'epubLocation')) || '',
              saveLocation: (cfi: string) => {
                if (novelReaderSession.value !== session || ebookReaderV2FilePath.value !== resolvedPath) {
                  return Promise.reject(new Error('RESOURCE_SCOPE_CHANGED'))
                }
                return session.saveProgress({ epubLocation: cfi })
              },
            }
          } else {
            showEbookReaderV2.value = false
            ebookReaderV2FilePath.value = ''
            epubReadingSession.value = null
            showNovelReader.value = true
          }
          return true
        },
        saveNovelProgress: (novel: BaseResources, kind: NovelReaderKind, patch: NovelReaderProgressPatch) => {
          const session = novelSourceSession
          if (!session || session.resource !== novel || !session.committed || session.kind !== kind) {
            return Promise.reject(new Error('RESOURCE_SCOPE_CHANGED'))
          }
          return session.saveProgress(patch)
        },
        getGlobalSettings: async () => {
          // 获取全局设置（用于小说打开模式等）
          try {
            const saveManager = (await import('../../utils/SaveManager.ts')).default
            const settings = await saveManager.loadSettings()

            // 返回小说相关设置
            return {
              novelDefaultOpenMode: settings.novel?.defaultOpenMode || settings.novelDefaultOpenMode || 'internal',
              novel: settings.novel || {}
            }
          } catch (error) {
            console.warn('[GenericResourceView] 获取全局设置失败:', error)
            return {
              novelDefaultOpenMode: 'internal',
              novel: {}
            }
          }
        },
        getFileType: (filePath: string): string => {
          // Round 4：统一扩展名契约（v7 §十二）；未知扩展名不默认当 TXT
          if (!filePath) return 'unknown'
          return classifyNovelFile(filePath)
        },
        updateReadingStats: async (novel: BaseResources) => {
          const session = novelSourceSession
          if (!session || session.resource !== novel) throw new Error('READER_CONTEXT_UNAVAILABLE')
          await saveNovelReaderVisit(session)
          if (!session.committed) retireNovelReaderSession(session)
        }
      }

      // Phase 11: use executeActionHandler which returns ActionExecutionResult
      // overrideHandlerName is passed as explicit parameter, not by mutating constructor
      let result: ActionExecutionResult
      try {
        result = await executeActionHandler(resource, context, options?.handlerName)
      } finally {
        if (openWithDispatchKey) resourceOpenWithInFlight.delete(openWithDispatchKey)
      }
      if ((isNovelAction || isOpenWithAction || modernGameSessionLaunchAction) &&
          result.ok && !isActionCurrent() && !hasCommittedComicOpen()) {
        result = { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      }
      if (novelSourceSession && !novelSourceSession.committed) retireNovelReaderSession(novelSourceSession)
      if (comicSourceSession && !comicSourceSession.committed) retireNovelReaderSession(comicSourceSession)
      reportResourceActionForAcceptance({
        resourceId: BaseResources.extractPrimitiveValue(resource.id?.value ?? resource.id),
        resourceType: BaseResources.extractPrimitiveValue(resource.resourceType?.value ?? resource.resourceType),
        name: BaseResources.extractPrimitiveValue(resource.name?.value ?? resource.name),
      }, result)

      // 守卫在路径解析失败时已将错误规范化为结果；这类失败没有经过具体 handler，
      // 因此由 GRV 负责一次用户可见反馈。handler 自己产生的失败提示、Coordinator
      // 的取消/重试结果不在这里重复提示。
      if (!result.ok && (result.code === 'RESOURCE_NOT_FOUND' || result.code === 'RESOLVE_FAILED')) {
        notify.toast(
          'error',
          String(i18n.global.t('common.error')),
          String(i18n.global.t('common.resourceNotFound')),
        )
      } else if (!result.ok && result.code === 'ACTION_NOT_EXECUTED' && isOpenWithAction &&
          openWithSnapshot?.dialogOperationId === null) {
        notify.toast(
          'error',
          String(i18n.global.t('settings.openWith.temporary.title')),
          String(i18n.global.t('settings.openWith.temporary.openFailed')),
        )
      } else if (!result.ok && result.code === 'ACTION_NOT_EXECUTED') {
        notify.toast('warning', '阅读器未打开', '本次阅读操作没有执行，请重试')
      } else if (!result.ok && result.code === 'READER_CONTEXT_UNAVAILABLE') {
        notify.toast('error', '打开失败', '阅读器上下文不可用')
      } else if (!result.ok && result.code === 'EPUB_REQUIRED') {
        notify.toast('warning', '格式不支持', 'EPUB 阅读器 V2 仅支持 EPUB 文件')
      } else if (!result.ok && isOpenWithAction && openWithSnapshot?.dialogOperationId === null &&
          result.code !== 'RESOURCE_SCOPE_CHANGED' && result.code !== 'CANCELLED') {
        notify.toast(
          'error',
          String(i18n.global.t('settings.openWith.temporary.title')),
          String(i18n.global.t(resourceOpenWithErrorKey(result.code))),
        )
      }

      // Phase 11: record activity only on confirmed success
      if (result.ok && result.action && (!actionNeedsCurrentGuard || isActionCurrent() || hasCommittedComicOpen())) {
        const rid = hasCommittedComicOpen()
          ? actionResourceId
          : BaseResources.extractPrimitiveValue(resource.id?.value ?? resource.id)
        const rtypeRaw = hasCommittedComicOpen()
          ? actionResourceType
          : BaseResources.extractPrimitiveValue(resource.resourceType?.value || resource.resourceType) || ''
        const activityPageId = hasCommittedComicOpen()
          ? sourcePageId
          : (sourceCapture ? sourcePageId : (isFolderWindow.value
            ? (folderWindowPageId() ?? '')
            : (pageConfigId() ?? '')))
        if (rid && rtypeRaw && activityPageId) {
          recordActivityFromParts(String(rid), rtypeRaw, activityPageId, result.action).catch(() => {})
        }
      }

      return result  // ActionExecutionResult — caller can check result.ok and result.action
    }
  return handleResourceActionWithSource
}
