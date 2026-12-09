/**
 * 资源 Action Handler 注册系统
 * 将资源操作逻辑与页面解耦，通过资源类型的 handlerName 自动路由到对应的 handler
 */

import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { ResourceField } from '../configs/resources/base/ResourceField.ts'
import { Game } from '../configs/resources/game.ts'
import type { GameLaunchConfig } from '../types/gameLaunchConfig'
import type {
  GameSessionBindingSnapshot,
  GameSessionLaunchInput,
  GameSessionResourceRef,
  GameSessionSnapshot,
  GameSessionTarget,
} from '../types/gameSession'
import { isArchiveFile } from '../composables/useArchive'
import notify from './NotificationService.ts'
import saveManager from './SaveManager.ts'
import type { ResourceActivityAction } from '../types/resourceActivity'
import { waitForAudioPlaybackConfirmation } from './audioPlaybackConfirmation'
import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'
import { classifyNovelFile } from '../constants/novelExtensions'
import type { ComicPagesResult, ComicViewerLease } from '../composables/useComicViewerSession'
import type { ResourceOpenWithChoice, ResourceOpenWithKind } from '../types/resourceOpenWith'
import { isResourceOpenWithChoice, isResourceOpenWithTransportDenial, openResourceWith } from './resourceOpenWith'
import { normalizeMediaResourceIdentity } from './mediaResourceIdentity'
import { emitRendererEvent } from '../services/rendererEventBus'

// ============================================================================
// Phase 11: ActionExecutionResult — every handler must return this
// ============================================================================

export interface ActionExecutionResult {
  ok: boolean
  /** Only present when ok:true. The activity type to record. */
  action?: 'open' | 'play' | 'read'
  /** Only present when ok:false. */
  code?: string
}

export type NovelReaderKind = 'text' | 'pdf' | 'epub'

export interface NovelReaderProgressPatch {
  currentPage?: number
  epubLocation?: string
}

const GAME_ENGINE_ENTRY_EXTENSIONS = new Set(['.tjs', '.xp3', '.txt', '.dat', '.___', '.nt2', '.nt3'])
const GAME_ENGINE_LAUNCH_FAILURES = new Set([
  'GAME_LAUNCH_TOOLS_READ_FAILED',
  'INVALID_GAME_LAUNCH_TOOLS',
  'GAME_LAUNCH_CONFIGURATION_REQUIRED',
  'GAME_LAUNCH_TOOL_NOT_FOUND',
  'GAME_LAUNCH_TOOL_ADAPTER_REQUIRED',
  'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH',
  'GAME_LAUNCH_ENTRY_REQUIRED',
  'GAME_LAUNCH_ENTRY_NOT_FOUND',
  'GAME_LAUNCH_ENTRY_INVALID',
  'CUSTOM_TEMPLATE_REQUIRED',
  'CUSTOM_MODE_UNSUPPORTED',
  'TOOL_KIND_MISMATCH',
  'TOOL_PROGRAM_UNSUPPORTED',
  'INVALID_GAME_LAUNCH_WORKING_DIRECTORY',
  'GAME_LAUNCH_ARGUMENTS_INVALID',
  'GAME_ENGINE_LOCAL_OPTIONS_INVALID',
  'GAME_ENGINE_ENTRY_CONFLICT',
  'GAME_ENGINE_ROOT_PATH_UNSUPPORTED',
])

function hasEngineEntryExtension(resourcePath: string): boolean {
  const fileName = resourcePath.split(/[\\/]/).pop() ?? ''
  const extensionIndex = fileName.lastIndexOf('.')
  return extensionIndex >= 0 && GAME_ENGINE_ENTRY_EXTENSIONS.has(fileName.slice(extensionIndex).toLowerCase())
}

function gameLaunchFailureMessage(code: string): string {
  switch (code) {
    case 'EXIT_GAME_SESSION_BUSY': return '上一局统计尚未保存，请稍后重试。'
    case 'GAME_LAUNCH_TOOLS_READ_FAILED': return '无法读取当前启动工具设置，请重新打开设置后重试。'
    case 'INVALID_GAME_LAUNCH_TOOLS': return '启动工具配置无效，请先在设置中修复。'
    case 'GAME_LAUNCH_CONFIGURATION_REQUIRED': return '请先在游戏详情中配置引擎启动方式和入口。'
    case 'GAME_LAUNCH_TOOL_NOT_FOUND': return '找不到已配置的启动工具，请到设置中检查程序路径。'
    case 'GAME_LAUNCH_TOOL_ADAPTER_REQUIRED': return '请在设置中的启动工具配置里选择对应的引擎适配方式。'
    case 'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH': return '启动工具类型与选择的引擎适配方式不匹配。'
    case 'GAME_LAUNCH_ENTRY_REQUIRED': return '请在游戏详情中选择并保存游戏入口。'
    case 'GAME_LAUNCH_ENTRY_NOT_FOUND': return '找不到已保存的游戏入口，请在游戏详情中重新选择。'
    case 'GAME_LAUNCH_ENTRY_INVALID': return '已保存的游戏入口路径或类型无效，请检查入口并重新选择。'
    case 'CUSTOM_TEMPLATE_REQUIRED': return '该自定义启动工具尚未保存启动模板，请先编辑并保存此工具。'
    case 'CUSTOM_MODE_UNSUPPORTED': return '当前启动方式暂不支持此生命周期设置，请改为“自身进程”并保存。'
    case 'TOOL_KIND_MISMATCH': return '启动配置与所选工具类型不匹配，请检查工具和入口设置。'
    case 'TOOL_PROGRAM_UNSUPPORTED': return '启动工具必须是可直接启动的程序；脚本请明确指定解释器。'
    case 'INVALID_GAME_LAUNCH_WORKING_DIRECTORY': return '启动工作目录无效或无法访问，请检查目录设置。'
    case 'GAME_LAUNCH_ARGUMENTS_INVALID': return '启动参数不符合所选引擎的参数格式。'
    case 'GAME_ENGINE_LOCAL_OPTIONS_INVALID': return '入口目录中的 ons_args 无法安全读取或包含无效选项。'
    case 'GAME_ENGINE_ENTRY_CONFLICT': return '启动参数不能覆盖已选择的游戏入口。'
    case 'GAME_ENGINE_ROOT_PATH_UNSUPPORTED': return '当前 ONS Yuri 0.7.6 适配器暂不支持此入口与工作目录的路径组合。请尝试使用资源目录，或较短的英文、数字本地路径。原配置已保留。'
    default: return '启动未能完成，请检查游戏启动设置。'
  }
}

function readGameSessionFailure(value: unknown): { code: string; message: string } {
  if (value && typeof value === 'object') {
    const result = value as Record<string, unknown>
    if (result.ok === false && result.code === 'UNAUTHORIZED') {
      return {
        code: 'UNAUTHORIZED',
        message: typeof result.message === 'string' ? result.message : '当前窗口无权启动游戏会话',
      }
    }
    if (result.success === false) {
      return {
        code: typeof result.error === 'string' ? result.error : 'LAUNCH_FAILED',
        message: typeof result.error === 'string' ? result.error : '未知错误',
      }
    }
  }
  return { code: 'LAUNCH_FAILED', message: '启动未能完成，请检查游戏启动设置。' }
}

function isSuccessfulGameSessionLaunch(
  value: unknown,
): value is { success: true; session: GameSessionSnapshot; launchKind?: 'engine' | 'custom' } {
  if (!value || typeof value !== 'object') return false
  const result = value as Record<string, unknown>
  const session = result.session
  if (!session || typeof session !== 'object') return false
  const snapshot = session as Record<string, unknown>
  return result.success === true &&
    typeof snapshot.sessionId === 'string' && snapshot.sessionId.length > 0 &&
    Boolean(snapshot.resourceRef && typeof snapshot.resourceRef === 'object')
}

function sameGameSessionResourceRef(left: GameSessionResourceRef, right: GameSessionResourceRef): boolean {
  return left.resourceType === right.resourceType && left.resourceId === right.resourceId
}

function isValidActionExecutionResult(v: any): v is ActionExecutionResult {
  return v && typeof v === 'object' && 'ok' in v && typeof v.ok === 'boolean'
}

// ============================================================================
// Phase 11: Handler descriptor with declared activity action
// ============================================================================

interface ActionHandlerDescriptor {
  activityAction?: 'open' | 'play' | 'read'
}

const actionHandlerDescriptors = new Map<string, ActionHandlerDescriptor>()

function getDeclaredActivityAction(
  handlerName: string,
): 'open' | 'play' | 'read' | null {
  return actionHandlerDescriptors.get(handlerName)?.activityAction ?? null
}

/**
 * Action Handler 函数类型
 */
export type ActionHandler = (
  resource: any,
  context: ActionHandlerContext,
  resolvedPath?: string,
) => Promise<ActionExecutionResult> | ActionExecutionResult

/**
 * Action Handler 上下文
 * 提供 handler 执行时需要的上下文信息
 */
export interface ActionHandlerContext {
  // 是否为 Electron 环境
  isElectronEnvironment: boolean
  
  // 更新资源的方法
  updateResource: (id: string, updates: any) => Promise<void>

  /** A-side single visit writer bound by GRV to the actual root/cache/source owner. */
  recordResourceOpenVisit?: (resource: any) => Promise<void>

  /** A-side one-time choice; never persisted to settings or the resource. */
  temporaryChoice?: ResourceOpenWithChoice | null
  
  // 检查资源是否正在运行（用于游戏等可执行资源）
  isResourceRunning?: (resource: any) => boolean
  
  // 添加运行资源的方法（用于游戏等可执行资源）
  addRunningResource?: (resourceInfo: any) => void
  
  // 移除运行资源的方法（用于游戏等可执行资源）
  removeRunningResource?: (resourceId: string) => void
  
  // 获取资源初始运行时长（用于游戏等可执行资源）
  getInitialPlayTime?: (resourceId: string) => number
  
  // 保存初始运行时长（用于游戏等可执行资源）
  saveInitialPlayTime?: (resourceId: string, playTime: number) => void

  /** Modern game-session registration belongs to the renderer store, not the resource page save path. */
  gameSessionResourceRef?: GameSessionResourceRef | null
  modernGameSessionApi?: boolean
  registerGameSession?: (snapshot: GameSessionSnapshot) => boolean
  syncGameSession?: (target: GameSessionTarget) => Promise<boolean>
  getPendingGameSession?: (resourceRef: GameSessionResourceRef) => GameSessionBindingSnapshot | undefined
  notifyGameProcessBindingPending?: (snapshot: GameSessionBindingSnapshot) => void
  
  // 关闭详情页面的方法
  closeDetail?: () => void
  
  // 显示终止确认对话框的方法（用于游戏等可执行资源）
  showTerminateConfirmDialog?: (resource: any) => void
  
  // 打开专辑/漫画的方法（用于图片/漫画资源）
  openAlbum?: (album: any) => Promise<void>
  
  // 设置当前专辑的方法（用于图片/漫画资源）
  setCurrentAlbum?: (album: any) => void
  
  // 设置当前页面索引的方法（用于图片/漫画资源）
  setCurrentPageIndex?: (index: number) => void
  
  // 清空页面数据的方法（用于图片/漫画资源）
  clearPages?: () => void
  
  // 更新浏览信息的方法（用于图片/漫画资源）；lease 为会话事务边界（PLAN-031）
  updateViewInfo?: (album: any, lease?: ComicViewerLease | null) => Promise<void>

  // Phase 11: loadAlbumPages accepts optional resolvedPath and returns result.
  // PLAN-032：可辨识联合——ok:true 时 pageCount>0 且 lease 必填；ok:false 携带明确 code。
  loadAlbumPages?: (resolvedPath?: string) => Promise<ComicPagesResult>

  // 显示阅读器的方法（用于图片/漫画资源）；show=true 时要求 lease 仍当前
  showComicViewer?: (show: boolean, lease?: ComicViewerLease | null) => void

  // 会话事务 lease 校验（PLAN-031/032）：未 dispose、generation 仍当前、完整权威身份一致
  isComicLeaseCurrent?: (lease: ComicViewerLease) => boolean

  // PLAN-032 唯一可见提交点：同步原子地把查看器置为可见并返回是否提交成功。
  // 必须在任何不可撤销的 visitedSessions/save/activity 之前调用。
  commitComicOpen?: (lease: ComicViewerLease) => boolean
  
  // 小说阅读器相关方法
  setCurrentNovel?: (novel: any) => void
  showNovelReader?: (show: boolean) => void
  showEbookReaderV2?: (show: boolean) => void
  setEbookReaderV2FilePath?: (filePath: string) => void
  // 当前 GRV action/session 仍拥有目标资源时才允许执行副作用。
  isCurrent?: () => boolean
  // 同步提交小说 reader 可见状态。不得先写统计或成功 activity。
  commitNovelOpen?: (novel: any, kind: NovelReaderKind, resolvedPath: string) => boolean
  // PDF/EPUB 的 session 专属进度 writer；TXT 仍走 TextReader 的权威服务。
  saveNovelProgress?: (novel: any, kind: NovelReaderKind, patch: NovelReaderProgressPatch) => Promise<void>
  getGlobalSettings?: () => Promise<any>
  getFileType?: (filePath: string) => string
  updateReadingStats?: (novel: any) => Promise<void>
}

type ResourceOpenWithDecision =
  | { ok: false; code: string }
  | { ok: true; disposition: 'internal' }
  | { ok: true; disposition: 'external'; mode: 'system' | 'program' }

function resourceOpenWithKind(resource: unknown): ResourceOpenWithKind | null {
  if (!resource || typeof resource !== 'object') return null
  const rawType = BaseResources.extractPrimitiveValue((resource as any).resourceType?.value ?? (resource as any).resourceType)
  switch (normalizeMediaResourceIdentity(typeof rawType === 'string' ? rawType : null)) {
    case 'website': return 'website'
    case 'singleImage': return 'singleImage'
    case 'manga': return 'manga'
    case 'video': return 'video'
    default: return null
  }
}

function resourceOpenWithChoice(resource: unknown, kind: ResourceOpenWithKind): ResourceOpenWithChoice | null | undefined {
  if (!resource || typeof resource !== 'object') return undefined
  const field = (resource as any).openWith
  const value = field instanceof ResourceField ? field.value : field
  if (value === undefined || value === null) return null
  if (!isResourceOpenWithChoice(value, kind)) return undefined
  return value.mode === 'program' ? { mode: 'program', programId: value.programId }
    : value.mode === 'internal' ? { mode: 'internal' } : { mode: 'system' }
}

async function dispatchResourceOpenWith(
  resource: unknown,
  context: ActionHandlerContext,
  kind: ResourceOpenWithKind,
  target: string,
): Promise<ResourceOpenWithDecision> {
  if (context.isCurrent && !context.isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
  const resourceChoice = resourceOpenWithChoice(resource, kind)
  const temporaryChoice = context.temporaryChoice ?? null
  if ((resourceChoice === undefined && temporaryChoice === null) ||
      (temporaryChoice != null && !isResourceOpenWithChoice(temporaryChoice, kind))) {
    return { ok: false, code: 'OPEN_WITH_INVALID_CHOICE' }
  }
  const result = await openResourceWith({
    kind,
    target,
    // A deliberate one-time choice may replace a malformed saved override for
    // this request only. Without that explicit choice, keep failing closed.
    resourceChoice: resourceChoice === undefined ? null : resourceChoice,
    ...(temporaryChoice != null ? { temporaryChoice } : {}),
  })
  if (context.isCurrent && !context.isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
  if (isResourceOpenWithTransportDenial(result)) return { ok: false, code: 'UNAUTHORIZED' }
  if (result.success === false) return { ok: false, code: result.code }
  if (result.disposition === 'internal') return { ok: true, disposition: 'internal' }
  return { ok: true, disposition: 'external', mode: result.mode }
}

async function recordResourceOpenVisit(resource: unknown, context: ActionHandlerContext): Promise<void> {
  if (context.isCurrent && !context.isCurrent()) throw new Error('RESOURCE_SCOPE_CHANGED')
  if (context.recordResourceOpenVisit) {
    await context.recordResourceOpenVisit(resource)
    return
  }
  const resourceId = BaseResources.extractPrimitiveValue((resource as any)?.id?.value ?? (resource as any)?.id)
  const visited = BaseResources.extractPrimitiveValue((resource as any)?.visitedSessions?.value ?? (resource as any)?.visitedSessions)
  if (context.updateResource && resourceId != null) {
    await context.updateResource(String(resourceId), {
      visitedSessions: [...(Array.isArray(visited) ? visited : []), new Date().toISOString()],
    })
  }
}

/**
 * Action Handler 注册表
 */
const actionHandlers = new Map<string, ActionHandler>()

/**
 * 注册 Action Handler
 * @param handlerName Handler 名称（对应资源类的 actionConfig.handlerName）
 * @param handler Handler 函数
 */
export function registerActionHandler(
  handlerName: string,
  handler: ActionHandler,
  descriptor?: ActionHandlerDescriptor,
): void {
  actionHandlers.set(handlerName, handler)
  if (descriptor) {
    actionHandlerDescriptors.set(handlerName, descriptor)
  }
  console.log(`[ResourceActionHandlers] 已注册 handler: ${handlerName}`)
}

/**
 * 获取 Action Handler
 * @param handlerName Handler 名称
 * @returns Handler 函数，如果不存在则返回 null
 */
export function getActionHandler(handlerName: string): ActionHandler | null {
  return actionHandlers.get(handlerName) || null
}

/**
 * 执行 Action Handler
 * @param resource 资源实例
 * @param context Handler 上下文
 * @returns 是否成功找到并执行了 handler
 */
/**
 * Phase 11: executeActionHandler returns ActionExecutionResult.
 *
 * Uses a local variable pattern: guarded callback is Promise<void>, but we
 * capture the handler's ActionExecutionResult in a closure variable.
 *
 * @param resource
 * @param context
 * @param overrideHandlerName  - Optional handler name override (e.g. 'launchWithLocale').
 *                               Passed as explicit parameter; does NOT mutate resource.constructor.
 */
export async function executeActionHandler(
  resource: any,
  context: ActionHandlerContext,
  overrideHandlerName?: string,
): Promise<ActionExecutionResult> {
  const handlerName =
    overrideHandlerName ??
    (typeof resource.constructor?.getActionHandlerName === 'function'
      ? resource.constructor.getActionHandlerName()
      : null)

  if (!handlerName) {
    return { ok: false, code: 'HANDLER_NOT_FOUND' }
  }

  const handler = getActionHandler(handlerName)
  if (!handler) {
    return { ok: false, code: 'HANDLER_NOT_FOUND' }
  }

  const resourceType = BaseResources.extractPrimitiveValue(
    resource.resourceType?.value || resource.resourceType,
  ) || ''

  let handlerResult: ActionExecutionResult | null = null

  try {
    await executeGuardedResourceAction(resource, resourceType, async (resolvedPath) => {
      if (context.isCurrent && !context.isCurrent()) {
        const err: any = new Error('RESOURCE_SCOPE_CHANGED')
        err.code = 'RESOURCE_SCOPE_CHANGED'
        throw err
      }
      const result = await handler(resource, context, resolvedPath)

      if (!isValidActionExecutionResult(result)) {
        handlerResult = { ok: false, code: 'INVALID_HANDLER_RESULT' }
        const err: any = new Error('INVALID_HANDLER_RESULT')
        err.code = 'INVALID_HANDLER_RESULT'
        throw err
      }

      handlerResult = result

      // Handler returned failure → notify Coordinator the pendingAction failed
      if (!result.ok) {
        const err: any = new Error(result.code || 'ACTION_FAILED')
        err.code = result.code || 'ACTION_FAILED'
        throw err
      }
    })

    // Guard completed + callback executed successfully
    if (handlerResult?.ok) {
      return handlerResult
    }

    // A shared Coordinator waiter has no result from its own callback. Reader actions
    // require their own visible commit; the legacy declared-action fallback stays for others.
    if (context.isCurrent && !context.isCurrent()) {
      return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    }
    const declaredAction = getDeclaredActivityAction(handlerName)
    if (context.modernGameSessionApi &&
        (handlerName === 'launchExecutable' || handlerName === 'launchWithLocale')) {
      // A shared guard waiter has no result from its own handler callback. The
      // owner records the one real launch; a waiter must not add another visit.
      return { ok: true }
    }
    if (['openNovelReader', 'openEpubReaderV2', 'openWebsite', 'openImage', 'openAlbum', 'playVideo'].includes(handlerName)) {
      return { ok: false, code: 'ACTION_NOT_EXECUTED' }
    }
    return declaredAction
      ? { ok: true, action: declaredAction }
      : { ok: false, code: 'INVALID_HANDLER_RESULT' }
  } catch (error: any) {
    return { ok: false, code: error?.code || 'ACTION_FAILED' }
  }
}

/**
 * 启动可执行文件的通用 Handler
 * 适用于所有可执行资源（Game, Software 等）
 */
export const launchExecutableHandler: ActionHandler = async (resource, context, resolvedPath) => {
  try {
    const rawPath = BaseResources.extractPrimitiveValue(
      resource.resourcePath?.value || resource.executablePath?.value || resource.resourcePath || resource.executablePath
    )
    const executablePath = resolvedPath || rawPath
    if (!executablePath?.trim()) {
      notify.toast('error', '启动失败', '未找到可执行路径')
      return { ok: false, code: 'NO_PATH' }
    }
    const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name)
    const resourceId = BaseResources.extractPrimitiveValue(resource.id?.value || resource.id)
    const isArchiveValue = BaseResources.extractPrimitiveValue(resource.isArchive?.value ?? resource.isArchive)
    const isArchive = Boolean(isArchiveValue) || (executablePath && isArchiveFile(executablePath))
    if (isArchive) {
      notify.toast('warning', '无法运行', '压缩包文件无法直接运行。请先解压后再运行。')
      return { ok: false, code: 'IS_ARCHIVE' }
    }

    if (context.isResourceRunning && context.isResourceRunning(resource)) {
      if (context.showTerminateConfirmDialog) {
        context.showTerminateConfirmDialog(resource)
      }
      return { ok: false, code: 'ALREADY_RUNNING' }
    }

    let gameLaunchConfig: GameLaunchConfig | undefined
    if (resource instanceof Game) {
      const launchConfigResult = resource.getLaunchConfigResult()
      if (launchConfigResult.ok === false) {
        notify.toast('error', '启动配置无效', '请检查游戏启动配置后重试。')
        return { ok: false, code: launchConfigResult.code }
      }
      const isEngineEntry = hasEngineEntryExtension(executablePath)
      const config = launchConfigResult.value
      if (isEngineEntry && (!config || config.mode !== 'tool')) {
        notify.toast('warning', '需要引擎配置', gameLaunchFailureMessage('GAME_LAUNCH_CONFIGURATION_REQUIRED'))
        return { ok: false, code: 'GAME_LAUNCH_CONFIGURATION_REQUIRED' }
      }
      if (config?.mode === 'locale') {
        return launchWithLocaleHandler(resource, context, resolvedPath)
      }
      if (config && config.mode !== 'direct' && config.mode !== 'tool') {
        notify.toast('warning', '启动方式暂不支持', '当前启动方式暂不支持。')
        return { ok: false, code: 'GAME_LAUNCH_MODE_UNSUPPORTED' }
      }
      if (config?.mode === 'tool') {
        if (config.version !== 2 && config.version !== 3) {
          notify.toast('warning', '需要选择入口', gameLaunchFailureMessage('GAME_LAUNCH_ENTRY_REQUIRED'))
          return { ok: false, code: 'GAME_LAUNCH_ENTRY_REQUIRED' }
        }
        gameLaunchConfig = config
      } else if (config?.mode === 'direct') {
        gameLaunchConfig = config
      }
    }

    const visitedSessionsValue = BaseResources.extractPrimitiveValue(resource.visitedSessions?.value || resource.visitedSessions)
    const visitedSessions = Array.isArray(visitedSessionsValue) ? visitedSessionsValue : []
    const playCountValue = BaseResources.extractPrimitiveValue(resource.playCount?.value || resource.playCount) || 0
    const playTimeValue = BaseResources.extractPrimitiveValue(resource.playTime?.value || resource.playTime) || 0

    const api = context.isElectronEnvironment ? window.electronAPI : undefined
    if (!api) {
      notify.toast('error', '启动失败', '当前环境不支持')
      return { ok: false, code: 'API_NOT_AVAILABLE' }
    }

    let launchKind: 'engine' | 'custom' | undefined
    if (typeof api.launchGameSession === 'function') {
      const resourceRef = context.gameSessionResourceRef
      const registerGameSession = context.registerGameSession
      const syncGameSession = context.syncGameSession
      if (!resourceRef || !registerGameSession || !syncGameSession) {
        notify.toast('error', '启动失败', '游戏会话状态服务不可用')
        return { ok: false, code: 'API_NOT_AVAILABLE' }
      }

      const input: GameSessionLaunchInput = {
        resourceRef,
        executablePath,
        launchRoute: 'normal',
        ...(resourceName != null ? { gameName: resourceName } : {}),
        ...(gameLaunchConfig ? { launchConfig: gameLaunchConfig } : {}),
      }
      const sessionResult: unknown = await api.launchGameSession(input)
      if (!isSuccessfulGameSessionLaunch(sessionResult)) {
        const failure = readGameSessionFailure(sessionResult)
        const isEngineFailure = GAME_ENGINE_LAUNCH_FAILURES.has(failure.code)
        const errorMessage = isEngineFailure ? gameLaunchFailureMessage(failure.code) : failure.message
        notify.toast('error', '启动失败', errorMessage)
        if (failure.code === 'UNAUTHORIZED' || failure.code === 'EXIT_GAME_SESSION_BUSY' ||
            isEngineFailure || failure.code === 'GAME_LAUNCH_MODE_UNSUPPORTED' ||
            failure.code === 'INVALID_GAME_LAUNCH_CONFIG') {
          return { ok: false, code: failure.code }
        }
        return { ok: false, code: 'LAUNCH_FAILED' }
      }

      const session = sessionResult.session
      launchKind = sessionResult.launchKind
      const matchingResource = sameGameSessionResourceRef(session.resourceRef, resourceRef)
      const registered = matchingResource && registerGameSession(session)
      let syncFailed = false
      if (matchingResource) {
        try {
          syncFailed = !(await syncGameSession({ resourceRef, sessionId: session.sessionId }))
        } catch {
          syncFailed = true
        }
      } else {
        syncFailed = true
      }
      if (session.phase === 'binding-required') {
        const pending = context.getPendingGameSession?.(resourceRef)
        if (pending?.sessionId === session.sessionId &&
            sameGameSessionResourceRef(pending.resourceRef, resourceRef)) {
          context.notifyGameProcessBindingPending?.(pending)
        }
        // An unconfirmed child launch is accepted as a pending attempt, not a
        // completed open/activity or a statistics-save failure.
        return { ok: true }
      }
      if (session.phase === 'binding-closed') return { ok: true }
      if (session.statsStatus !== 'saved' || !registered || syncFailed) {
        const startedLabel = launchKind === 'engine'
          ? '游戏引擎已启动'
          : launchKind === 'custom'
            ? '自定义启动程序已启动'
            : '游戏已启动'
        notify.toast('warning', startedLabel, `${resourceName} 已启动，但统计信息未保存或状态同步未完成。`)
      }
    } else {
      if (typeof api.launchGame !== 'function') {
        notify.toast('error', '启动失败', '当前环境不支持')
        return { ok: false, code: 'API_NOT_AVAILABLE' }
      }

      const result = gameLaunchConfig
        ? await api.launchGame(executablePath, resourceName, gameLaunchConfig)
        : await api.launchGame(executablePath, resourceName)
      if (!result.success) {
        const errorCode = result.error || 'LAUNCH_FAILED'
        const isEngineFailure = GAME_ENGINE_LAUNCH_FAILURES.has(errorCode)
        const errorMessage = isEngineFailure
          ? gameLaunchFailureMessage(errorCode)
          : result.error || '未知错误'
        notify.toast('error', '启动失败', errorMessage)
        if (!isEngineFailure && errorCode !== 'GAME_LAUNCH_MODE_UNSUPPORTED' && errorCode !== 'INVALID_GAME_LAUNCH_CONFIG') {
          return { ok: false, code: 'LAUNCH_FAILED' }
        }
        return { ok: false, code: errorCode }
      }

      launchKind = result.launchKind
      const launchTime = new Date().toISOString()
      const updates: any = { visitedSessions: [...visitedSessions, launchTime], playCount: playCountValue + 1 }
      if (context.addRunningResource) {
        context.addRunningResource({ id: resourceId, pid: result.pid, windowTitles: result.windowTitles || [], gameName: resourceName })
      }
      if (context.saveInitialPlayTime) context.saveInitialPlayTime(resourceId, playTimeValue)
      try {
        await context.updateResource(resourceId, updates)
      } catch {
        const startedLabel = result.launchKind === 'engine' ? '游戏引擎已启动' : '游戏已启动'
        notify.toast('warning', startedLabel, `${resourceName} 已启动，但统计信息未保存。`)
      }
    }
    if (launchKind === 'engine') {
      notify.toast('success', '游戏引擎已启动', `${resourceName} 已交由引擎启动`)
    } else {
      notify.toast('success', '启动成功', `${resourceName} 已启动`)
    }
    if (context.closeDetail) context.closeDetail()
    return { ok: true, action: 'open' }
  } catch (error: any) {
    console.error('启动资源失败:', error)
    notify.toast('error', '启动失败', `启动失败: ${error.message}`)
    return { ok: false, code: 'LAUNCH_FAILED' }
  }
}

/**
 * 使用转区工具（如 Locale Emulator）启动可执行文件。
 * 需在设置中配置 game.localeEmulatorPath（LEProc.exe 路径）；现有链路将目标路径直接交给工具，沿用工具自身配置。
 */
export const launchWithLocaleHandler: ActionHandler = async (resource, context, resolvedPath) => {
  try {
    const rawPath = BaseResources.extractPrimitiveValue(
      resource.resourcePath?.value || resource.executablePath?.value || resource.resourcePath || resource.executablePath
    )
    const executablePath = resolvedPath || rawPath
    if (!executablePath?.trim()) {
      notify.toast('error', '启动失败', '未找到可执行路径')
      return { ok: false, code: 'NO_PATH' }
    }
    const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name)
    const resourceId = BaseResources.extractPrimitiveValue(resource.id?.value || resource.id)
    const isArchiveValue = BaseResources.extractPrimitiveValue(resource.isArchive?.value ?? resource.isArchive)
    const isArchive = Boolean(isArchiveValue) || (executablePath && isArchiveFile(executablePath))
    if (isArchive) {
      notify.toast('warning', '无法运行', '压缩包文件无法直接运行')
      return { ok: false, code: 'IS_ARCHIVE' }
    }

    if (context.isResourceRunning?.(resource)) {
      if (context.showTerminateConfirmDialog) {
        context.showTerminateConfirmDialog(resource)
      }
      return { ok: false, code: 'ALREADY_RUNNING' }
    }

    if (resource instanceof Game) {
      const launchConfigResult = resource.getLaunchConfigResult()
      if (launchConfigResult.ok === false) {
        notify.toast('error', '启动配置无效', '请检查游戏启动配置后重试。')
        return { ok: false, code: launchConfigResult.code }
      }
    }

    const settings = await saveManager.loadSettings()
    const localeEmulatorPath = (settings?.game?.localeEmulatorPath || '').trim()
    if (!localeEmulatorPath) {
      notify.toast('warning', '转区启动', '请先在设置中指定转区工具路径')
      return { ok: false, code: 'NO_LOCALE_EMULATOR' }
    }

    const visitedSessionsValue = BaseResources.extractPrimitiveValue(resource.visitedSessions?.value || resource.visitedSessions)
    const visitedSessions = Array.isArray(visitedSessionsValue) ? visitedSessionsValue : []
    const playCountValue = BaseResources.extractPrimitiveValue(resource.playCount?.value || resource.playCount) || 0
    const playTimeValue = BaseResources.extractPrimitiveValue(resource.playTime?.value || resource.playTime) || 0

    const api = context.isElectronEnvironment ? window.electronAPI : undefined
    if (!api) {
      notify.toast('error', '启动失败', '当前环境不支持转区启动')
      return { ok: false, code: 'API_NOT_AVAILABLE' }
    }

    if (typeof api.launchGameSession === 'function') {
      const resourceRef = context.gameSessionResourceRef
      const registerGameSession = context.registerGameSession
      const syncGameSession = context.syncGameSession
      if (!resourceRef || !registerGameSession || !syncGameSession) {
        notify.toast('error', '启动失败', '游戏会话状态服务不可用')
        return { ok: false, code: 'API_NOT_AVAILABLE' }
      }

      const input: GameSessionLaunchInput = {
        resourceRef,
        executablePath,
        launchRoute: 'legacy-locale',
        localeEmulatorPath,
        ...(resourceName != null ? { gameName: resourceName } : {}),
      }
      const sessionResult: unknown = await api.launchGameSession(input)
      if (!isSuccessfulGameSessionLaunch(sessionResult)) {
        const failure = readGameSessionFailure(sessionResult)
        notify.toast(
          'error',
          '启动失败',
          failure.code === 'EXIT_GAME_SESSION_BUSY' ? gameLaunchFailureMessage(failure.code) : failure.message,
        )
        return {
          ok: false,
          code: failure.code === 'UNAUTHORIZED' || failure.code === 'EXIT_GAME_SESSION_BUSY'
            ? failure.code
            : 'LAUNCH_FAILED',
        }
      }

      const session = sessionResult.session
      const matchingResource = sameGameSessionResourceRef(session.resourceRef, resourceRef)
      const registered = matchingResource && registerGameSession(session)
      let syncFailed = false
      if (matchingResource) {
        try {
          syncFailed = !(await syncGameSession({ resourceRef, sessionId: session.sessionId }))
        } catch {
          syncFailed = true
        }
      } else {
        syncFailed = true
      }
      if (session.phase === 'binding-required') {
        const pending = context.getPendingGameSession?.(resourceRef)
        if (pending?.sessionId === session.sessionId &&
            sameGameSessionResourceRef(pending.resourceRef, resourceRef)) {
          context.notifyGameProcessBindingPending?.(pending)
        }
        return { ok: true }
      }
      if (session.phase === 'binding-closed') return { ok: true }
      if (session.statsStatus !== 'saved' || !registered || syncFailed) {
        notify.toast('warning', '游戏已启动', `${resourceName} 已启动，但统计信息未保存或状态同步未完成。`)
      }
    } else {
      if (typeof api.launchGameWithLocale !== 'function') {
        notify.toast('error', '启动失败', '当前环境不支持转区启动')
        return { ok: false, code: 'API_NOT_AVAILABLE' }
      }

      const result = await api.launchGameWithLocale(localeEmulatorPath, executablePath, resourceName)
      if (!result.success) {
        notify.toast('error', '启动失败', result.error || '未知错误')
        return { ok: false, code: 'LAUNCH_FAILED' }
      }

      const launchTime = new Date().toISOString()
      const updates: any = { visitedSessions: [...visitedSessions, launchTime], playCount: playCountValue + 1 }
      if (context.addRunningResource) {
        context.addRunningResource({ id: resourceId, pid: result.pid, windowTitles: result.windowTitles || [], gameName: resourceName })
      }
      if (context.saveInitialPlayTime) context.saveInitialPlayTime(resourceId, playTimeValue)
      try {
        await context.updateResource(resourceId, updates)
      } catch {
        notify.toast('warning', '游戏已启动', `${resourceName} 已启动，但统计信息未保存。`)
      }
    }
    notify.toast('success', '启动成功', `已使用转区启动: ${resourceName}`)
    if (context.closeDetail) context.closeDetail()
    return { ok: true, action: 'open' }
  } catch (error: any) {
    console.error('转区启动失败:', error)
    notify.toast('error', '启动失败', error.message || '未知错误')
    return { ok: false, code: 'LAUNCH_FAILED' }
  }
}

/**
 * 打开专辑/漫画的通用 Handler
 * 适用于图片专辑、漫画等资源类型
 *
 * PLAN-032 唯一可见提交点：
 *   1. loadAlbumPages 成功（ok:true 且 pageCount>0）必须携带有效 lease，否则
 *      INVALID_COMIC_LEASE fail-closed（不回退无 lease 打开，不调用 updateViewInfo /
 *      show / commit，不产生 activity/save）。
 *   2. 在任何不可撤销的 visitedSessions 修改 / saveData / 外层 activity 之前，
 *      先调用 commitComicOpen(lease) 同步原子地把查看器置为可见；提交失败
 *      （B 接管 / close / dispose / 身份缺失 / pages 为空）→ 立即 STALE，
 *      零持久化、零 activity。
 *   3. 可见提交成功后，一次 visitedSessions/save/activity 对应一次真实显示的浏览；
 *      保存 pending 期间即使 B 接管 / close / dispose，handler 不得再次 open、
 *      不得重开或覆盖当前会话，也不得把已完成的真实可见提交伪装成失败。
 */
export const openAlbumHandler: ActionHandler = async (resource, context, resolvedPath) => {
  try {
    const kind = resourceOpenWithKind(resource)
    if (kind) {
      const target = resolvedPath || BaseResources.extractPrimitiveValue(resource.resourcePath?.value ?? resource.resourcePath)
      if (typeof target !== 'string' || !target) return { ok: false, code: 'OPEN_WITH_TARGET_INVALID' }
      const decision = await dispatchResourceOpenWith(resource, context, kind, target)
      if (!decision.ok) return decision
      if (decision.disposition === 'external') {
        try { await recordResourceOpenVisit(resource, context) }
        catch (error: any) {
          if (error?.message === 'RESOURCE_SCOPE_CHANGED') return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
          console.warn('[ResourceActionHandlers] 外部查看已打开，但访问统计未保存:', error)
        }
        return { ok: true, action: 'read' }
      }
    }

    // dispatchResourceOpenWith awaits the main-process acknowledgement. Recheck
    // after returning from that async boundary before touching the shared viewer;
    // the request may have lost its page/resource owner after K's own check.
    if (context.isCurrent && !context.isCurrent()) {
      return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    }

    if (context.setCurrentAlbum) context.setCurrentAlbum(resource)
    if (context.setCurrentPageIndex) context.setCurrentPageIndex(0)
    if (context.clearPages) context.clearPages()

    // Load pages FIRST — do NOT update stats before confirming success
    let pageResult: ComicPagesResult = { ok: false, pageCount: 0, code: 'READ_FAILED' }
    if (context.loadAlbumPages) {
      pageResult = await context.loadAlbumPages(resolvedPath)
    }
    if (pageResult.ok === false) {
      return { ok: false, code: pageResult.code || 'READ_FAILED' }
    }
    // Never let a late page load commit or update statistics for a resource
    // whose owner changed while the viewer was loading. Preserve a failure
    // returned by the loader (especially STALE) before applying this guard.
    if (context.isCurrent && !context.isCurrent()) {
      return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    }
    if (pageResult.pageCount === 0) {
      return { ok: false, code: 'READ_FAILED' }
    }

    // PLAN-032：成功结果必须携带有效 lease（判别联合在类型层强制；此处为运行时防御）。
    if (!pageResult.lease) {
      return { ok: false, code: 'INVALID_COMIC_LEASE' }
    }
    const lease = pageResult.lease

    // PLAN-032 唯一可见提交点：同步原子可见提交必须先于任何不可撤销的持久化。
    // 缺少 commitComicOpen 的旧 context 一律 fail-closed（不保留无 lease 旧式回退）。
    if (!context.commitComicOpen) {
      return { ok: false, code: 'INVALID_COMIC_LEASE' }
    }
    if (!context.commitComicOpen(lease)) {
      return { ok: false, code: 'STALE' }
    }

    // 可见提交已成功：本次浏览真实显示，以下一次 visitedSessions/save 合法；
    // 保存 pending 期间会话变化不得使 handler 重开/覆盖或伪装失败。
    if (context.updateViewInfo) {
      try { await context.updateViewInfo(resource, lease) } catch { /* non-blocking */ }
    }
    return { ok: true, action: 'read' }
  } catch (error: any) {
    const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name)
    notify.toast('error', '打开失败', `无法打开 "${resourceName}"`)
    return { ok: false, code: 'READ_FAILED' }
  }
}

/**
 * 打开单图的 Handler
 * 复用漫画阅读器逻辑：将单图视为「仅一页的专辑」，走 setCurrentAlbum -> loadAlbumPages -> showComicViewer
 */
export const openImageHandler: ActionHandler = (resource, context, resolvedPath) => {
  return openAlbumHandler(resource, context, resolvedPath)
}

/**
 * 打开小说阅读器的通用 Handler
 * 适用于小说资源类型
 */
async function runNovelOpenHandler(
  resource: any,
  context: ActionHandlerContext,
  resolvedPath: string | undefined,
  forceEpubV2: boolean,
): Promise<ActionExecutionResult> {
  try {
    const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name)
    const rawNovPath = BaseResources.extractPrimitiveValue(
      resource.resourcePath?.value || resource.filePath?.value || resource.resourcePath || resource.filePath
    )
    const filePath = resolvedPath || rawNovPath
    
    const isCurrent = () => !context.isCurrent || context.isCurrent()
    if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }

    console.log('[ResourceActionHandlers] 开始打开小说:', resourceName, filePath)
    
    if (!filePath) {
      notify.toast('warning', '打开失败', '小说文件路径不存在')
      return { ok: false, code: 'NO_PATH' }
    }
    
    // 获取全局设置（打开模式）
    let openMode = 'internal'
    if (!forceEpubV2 && context.getGlobalSettings) {
      try {
        const globalSettings = await context.getGlobalSettings()
        openMode = globalSettings.novelDefaultOpenMode || globalSettings.novel?.defaultOpenMode || 'internal'
        if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      } catch (error) {
        console.warn('[ResourceActionHandlers] 获取全局设置失败，使用默认模式:', error)
        if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      }
    }
    
    console.log('[ResourceActionHandlers] 打开模式:', openMode)
    
    const fileKind = context.getFileType
      ? (context.getFileType(filePath) as string)
      : classifyNovelFile(filePath)

    if (forceEpubV2 && fileKind !== 'epub') {
      return { ok: false, code: 'EPUB_REQUIRED' }
    }

    const openExternally = async (unsupportedInternalFormat: boolean): Promise<ActionExecutionResult> => {
      if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      if (!context.isElectronEnvironment || !window.electronAPI?.openExternal) {
        const reason = unsupportedInternalFormat
          ? '此格式不支持应用内阅读，请手动打开此文件'
          : '请手动打开此文件进行阅读'
        notify.toast('info', '文件位置', `小说文件位置:\n${filePath}\n\n${reason}`)
        return { ok: false, code: 'API_NOT_AVAILABLE' }
      }
      const result = await window.electronAPI.openExternal(filePath)
      if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      if (!result.success) {
        notify.toast('error', '打开失败', `打开失败: ${result.error || '未知错误'}`)
        return { ok: false, code: 'OPEN_FAILED' }
      }
      if (context.updateReadingStats) {
        try { await context.updateReadingStats(resource) }
        catch (error) { console.warn('[ResourceActionHandlers] 更新访问记录失败:', error) }
      }
      if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      notify.native(
        unsupportedInternalFormat ? '已用外部程序打开' : '打开成功',
        `"${resourceName}" 已用默认程序打开`,
      )
      if (context.closeDetail) context.closeDetail()
      return { ok: true, action: 'read' }
    }

    if (!forceEpubV2 && openMode === 'external') return openExternally(false)
    if (!['epub', 'pdf', 'text'].includes(fileKind)) return openExternally(true)

    console.log('[ResourceActionHandlers] 文件类型:', fileKind)
    const kind = fileKind as NovelReaderKind
    if (!context.commitNovelOpen || !context.updateReadingStats ||
        (kind !== 'text' && !context.saveNovelProgress)) {
      return { ok: false, code: 'READER_CONTEXT_UNAVAILABLE' }
    }
    if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    if (!context.commitNovelOpen(resource, kind, filePath)) {
      return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    }

    // A visible reader is already committed. A statistics write failure must not
    // turn that visible success into a misleading open failure.
    try { await context.updateReadingStats(resource) }
    catch (error) { console.warn('[ResourceActionHandlers] 更新访问记录失败:', error) }
    if (!isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }

    notify.native('开始阅读', `"${resourceName}" 已在应用内打开`)
    if (context.closeDetail) context.closeDetail()
    return { ok: true, action: 'read' }
  } catch (error: any) {
    console.error('[ResourceActionHandlers] 打开小说失败:', error)
    const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name)
    notify.toast('error', '打开失败', `无法打开 "${resourceName}": ${error.message || '未知错误'}`)
    return { ok: false, code: error?.code || 'READ_FAILED' }
  }
}

export const openNovelReaderHandler: ActionHandler = (resource, context, resolvedPath) =>
  runNovelOpenHandler(resource, context, resolvedPath, false)

export const openEpubReaderV2Handler: ActionHandler = (resource, context, resolvedPath) =>
  runNovelOpenHandler(resource, context, resolvedPath, true)

/**
 * 打开网站的 Handler
 * 适用于 Website 资源类型
 */
export const openWebsiteHandler: ActionHandler = async (resource, context, resolvedPath) => {
  try {
    // 获取网站 URL（Website 类使用 resourcePath 字段存储 URL）
    const rawUrl = BaseResources.extractPrimitiveValue(
      resource.resourcePath?.value || resource.resourcePath
    )
    const url = resolvedPath || rawUrl
    const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name)
    if (!url) {
      return { ok: false, code: 'OPEN_WITH_TARGET_INVALID' }
    }

    const decision = await dispatchResourceOpenWith(resource, context, 'website', url)
    if (!decision.ok) return decision
    if (decision.disposition !== 'external') return { ok: false, code: 'OPEN_WITH_INVALID_CHOICE' }
    try { await recordResourceOpenVisit(resource, context) }
    catch (error: any) {
      if (error?.message === 'RESOURCE_SCOPE_CHANGED') return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      console.warn('[ResourceActionHandlers] 网站已打开，但访问统计未保存:', error)
    }
    notify.native('网站已打开', `正在访问: ${resourceName}`)
    if (context.closeDetail) context.closeDetail()
    return { ok: true, action: 'open' }
  } catch (error: any) {
    const code = error?.code === 'RESOURCE_SCOPE_CHANGED' ? 'RESOURCE_SCOPE_CHANGED' : 'OPEN_WITH_DISPATCH_FAILED'
    return { ok: false, code }
  }
}

type OpenableResource = Record<string, unknown>

function actionField(resource: OpenableResource, name: string): unknown {
  return BaseResources.extractPrimitiveValue(resource[name])
}

function preservedActionPath(resource: OpenableResource, resolved: string | undefined, allowLegacyFilePath = false) {
  const path = resolved || actionField(resource, 'resourcePath') || (allowLegacyFilePath ? actionField(resource, 'filePath') : undefined)
  return typeof path === 'string' && path.trim().length > 0 ? path : null
}

function actionList(resource: OpenableResource, name: string): string[] {
  const value = actionField(resource, name)
  return Array.isArray(value) ? value : []
}

function actionString(resource: OpenableResource, name: string): string {
  const value = actionField(resource, name)
  return typeof value === 'string' ? value : ''
}

function actionNumber(resource: OpenableResource, name: string): number {
  const value = actionField(resource, name)
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

async function appendAcknowledgedVisit(resource: OpenableResource, context: ActionHandlerContext) {
  const id = actionField(resource, 'id')
  if (!id || !context.updateResource) return
  const visitedSessions = [...actionList(resource, 'visitedSessions'), new Date().toISOString()]
  try {
    await context.updateResource(String(id), { visitedSessions })
  } catch (error) {
    console.warn('[ResourceActionHandlers] 更新访问记录失败:', error)
  }
}

/** Play through the shared player. Count a visit only after that request is confirmed. */
export const playAudioHandler: ActionHandler = async (resource, context, resolvedPath) => {
  const name = actionString(resource, 'name')
  try {
    const filePath = preservedActionPath(resource, resolvedPath)
    if (!filePath) {
      notify.toast('error', '播放失败', `音频 "${name}" 没有配置文件路径`)
      return { ok: false, code: 'NO_PATH' }
    }
    if (context.isCurrent && !context.isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }

    const visited = actionList(resource, 'visitedSessions')
    const activityRequestId = `audio_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const rawId = actionField(resource, 'id')
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? rawId : undefined
    const audio = {
      id,
      name,
      filePath,
      resourcePath: filePath,
      artist: actionString(resource, 'artist'),
      duration: actionNumber(resource, 'duration'),
      playCount: visited.length,
      lastPlayed: visited[visited.length - 1],
      firstPlayed: visited[0] || null,
      coverPath: actionString(resource, 'coverPath'),
      tags: actionList(resource, 'tags'),
      actors: actionList(resource, 'actors'),
      description: actionString(resource, 'description'),
      addedDate: actionString(resource, 'addedDate'),
      rating: actionNumber(resource, 'rating'),
      comment: actionString(resource, 'comment'),
      isFavorite: actionField(resource, 'isFavorite') === true,
      activityRequestId,
    }

    const confirmation = waitForAudioPlaybackConfirmation(activityRequestId, 5000)
    emitRendererEvent('global-play-audio', audio)
    if (!await confirmation) return { ok: false, code: 'PLAY_TIMEOUT' }
    if (context.isCurrent && !context.isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }

    await appendAcknowledgedVisit(resource, context)
    if (context.isCurrent && !context.isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    notify.native('开始播放', `正在播放: ${name}`)
    context.closeDetail?.()
    return { ok: true, action: 'play' }
  } catch (error: any) {
    console.error('[ResourceActionHandlers] 播放音频失败:', error)
    notify.toast('error', '播放失败', `播放音频失败: ${error?.message || '未知错误'}`)
    return { ok: false, code: 'PLAY_FAILED' }
  }
}

/**
 * 播放视频的 Handler
 * 适用于 Video 资源类型，逻辑与 VideoView / useVideoPlayback 一致
 */
export const playVideoHandler: ActionHandler = async (resource, context, resolvedPath) => {
  try {
    const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name)
    const rawVidPath = BaseResources.extractPrimitiveValue(
      resource.resourcePath?.value || resource.resourcePath
    )
    const rawResourceId = BaseResources.extractPrimitiveValue(resource.id?.value ?? resource.id)
    const resourceId = typeof rawResourceId === 'string' && rawResourceId.trim()
      ? rawResourceId.trim()
      : undefined
    const filePath = resolvedPath || rawVidPath
    const fileExists = BaseResources.extractPrimitiveValue(resource.fileExists?.value ?? resource.fileExists)

    if (!filePath) {
      return { ok: false, code: 'OPEN_WITH_TARGET_INVALID' }
    }

    if (fileExists === false) {
      return { ok: false, code: 'OPEN_WITH_TARGET_UNAVAILABLE' }
    }

    const decision = await dispatchResourceOpenWith(resource, context, 'video', filePath)
    if (!decision.ok) return decision

    if (decision.disposition === 'internal') {
      if (!window.electronAPI?.openVideoWindow) {
        return { ok: false, code: 'OPEN_WITH_DISPATCH_FAILED' }
      }
      const { themePack, colorScheme } = document.documentElement.dataset
      const parentFolderId = BaseResources.extractPrimitiveValue((resource as any).parentFolderId)
      const result = await window.electronAPI.openVideoWindow(filePath, {
        title: resourceName, width: 1200, height: 800,
        resizable: true, minimizable: true, maximizable: true,
        themePack, colorScheme,
        ...(resourceId ? { resourceId } : {}),
        ...(typeof parentFolderId === 'string' && parentFolderId
          ? { episodeScope: { kind: 'folder', id: parentFolderId } }
          : {}),
      })
      if (!result?.success) {
        return { ok: false, code: 'OPEN_WITH_DISPATCH_FAILED' }
      }
      if (context.isCurrent && !context.isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    }

    try { await recordResourceOpenVisit(resource, context) }
    catch (error: any) {
      if (error?.message === 'RESOURCE_SCOPE_CHANGED') return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      console.warn('[ResourceActionHandlers] 视频已打开，但观看统计未保存:', error)
    }
    if (context.closeDetail) context.closeDetail()
    return { ok: true, action: 'play' }
  } catch (error: any) {
    const code = error?.code === 'RESOURCE_SCOPE_CHANGED' ? 'RESOURCE_SCOPE_CHANGED' : 'OPEN_WITH_DISPATCH_FAILED'
    return { ok: false, code }
  }
}

/** Open a file with its associated system application, then record the acknowledged visit. */
export const launchDefaultHandler: ActionHandler = async (resource, context, resolvedPath) => {
  const name = actionField(resource, 'name')
  try {
    const filePath = preservedActionPath(resource, resolvedPath, true)
    if (!filePath) {
      notify.toast('error', '打开失败', `资源 "${name}" 没有配置文件路径`)
      return { ok: false, code: 'NO_PATH' }
    }
    if (context.isCurrent && !context.isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }

    const api = context.isElectronEnvironment ? window.electronAPI : undefined
    if (!api?.openExternal) {
      notify.toast('warning', '打开失败', '当前环境无法用系统默认应用打开文件')
      return { ok: false, code: 'API_NOT_AVAILABLE' }
    }
    const result = await api.openExternal(filePath)
    if (context.isCurrent && !context.isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    if (!result?.success) {
      notify.toast('error', '打开失败', result?.error || '未知错误')
      return { ok: false, code: 'OPEN_FAILED' }
    }

    if (resource.visitedSessions) await appendAcknowledgedVisit(resource, context)
    if (context.isCurrent && !context.isCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
    context.closeDetail?.()
    return { ok: true, action: 'open' }
  } catch (error: any) {
    console.error('[ResourceActionHandlers] 用默认应用打开失败:', error)
    notify.toast('error', '打开失败', `${name}: ${error?.message || '未知错误'}`)
    return { ok: false, code: 'OPEN_FAILED' }
  }
}

// Phase 11: openFolderHandler — opens folder in shell (videoFolder/audioFolder)
export const openFolderHandler: ActionHandler = async (resource, context, resolvedPath) => {
  // resolvedPath comes from executeActionHandler → executeGuardedResourceAction
  // Do NOT call executeGuardedResourceAction again inside this handler
  if (!resolvedPath) {
    return { ok: false, code: 'NO_PATH' }
  }
  const api = (window as any).electronAPI
  if (!context.isElectronEnvironment || !api?.openFolder) {
    return { ok: false, code: 'API_NOT_AVAILABLE' }
  }
  const result = await api.openFolder(resolvedPath)
  if (!result?.success) {
    return { ok: false, code: 'OPEN_FAILED' }
  }
  return { ok: true, action: 'open' }
}

// 注册默认的 handlers
registerActionHandler('launchExecutable', launchExecutableHandler, { activityAction: 'open' })
registerActionHandler('launchDefault', launchDefaultHandler, { activityAction: 'open' })
registerActionHandler('launchWithLocale', launchWithLocaleHandler, { activityAction: 'open' })
registerActionHandler('openAlbum', openAlbumHandler, { activityAction: 'read' })
registerActionHandler('openNovelReader', openNovelReaderHandler, { activityAction: 'read' })
registerActionHandler('openEpubReaderV2', openEpubReaderV2Handler, { activityAction: 'read' })
registerActionHandler('openWebsite', openWebsiteHandler, { activityAction: 'open' })
registerActionHandler('playAudio', playAudioHandler, { activityAction: 'play' })
registerActionHandler('playVideo', playVideoHandler, { activityAction: 'play' })
registerActionHandler('openImage', openImageHandler, { activityAction: 'read' })
registerActionHandler('openFolder', openFolderHandler, { activityAction: 'open' })
