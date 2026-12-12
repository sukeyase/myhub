/**
 * 第 20 阶段 Round 4 — 文本阅读器核心状态管理（v7 §六/§八 协议）
 *
 * 统一管理 sessionId / cursorId / generation / operationId / 当前分块 / 锚点 /
 * 搜索 / loading-error 状态，全部经 9 个 IPC 通道与主进程交互：
 *
 * - 禁止调用旧的整文件 readTextFile；不在渲染进程自行解码；不接收/保存 resolvedPath
 * - 首次打开创建 session + 索引 + cursor（charOffset 0 定位）
 * - 上一页/下一页/跳转/搜索走 cursor/anchor/charOffset 服务端权威协议
 * - generation + operationId 双重隔离：旧 generation、旧 operation、晚到异步结果
 *   一律不得覆盖当前页面；快速连续翻页先取消旧 operation
 * - 切换资源清理旧 cursor/session
 * - 编码切换：explicit-encoding-change（encodingChangeToken）→ 成功后关旧 session
 *   → 重建 session/cursor → 按原百分比重新定位
 * - FILE_CHANGED 恢复：file-change-recovery（recoveryToken + recoveryAction）成功
 *   后旧 session 失效 → 重建 session
 * - 进度保存走 useReadingProgressSaver：normal-progress / explicit-reset /
 *   file-change-recovery / explicit-encoding-change 四模式
 * - 卸载/关闭/切换资源前 flushAll；flush 失败不伪装成功
 * - 所有结束路径清除未完成 operation 与引用
 */
import { ref, type Ref } from 'vue'
import { textReadingService } from '../services/textReadingService'
import { useReadingProgressSaver } from './useReadingProgressSaver'
import type {
  ReadingMode,
  RecoveryAction,
  NovelReadingState,
  TextSearchMatch,
  TextEncoding,
} from '../types/textReading'

export interface ResourceRef {
  resourceType: string
  resourceId: string | number
}

export interface TextReadingError {
  code: string
  message: string
}

export interface UseTextReadingOptions {
  resourceRef: ResourceRef
  maxChars?: number
  service?: typeof textReadingService
  saver?: ReturnType<typeof useReadingProgressSaver>
}

/** 页起点记录（用于上一页锚点定位） */
interface PageStart {
  anchorId: number
  charOffset: number
}

/** 编码候选（服务端检测结果） */
export interface EncodingCandidate {
  encoding: string
  score: number
  preview?: string
}

function defaultSaver() {
  return useReadingProgressSaver()
}

export function useTextReading(options: UseTextReadingOptions) {
  const service = options.service || textReadingService
  const saver = options.saver || defaultSaver()
  const maxChars = options.maxChars || 2000
  const resourceRef = { ...options.resourceRef }

  // ------------------------------------------------------------------
  // 状态
  // ------------------------------------------------------------------
  const sessionId = ref<string | null>(null)
  const cursorId = ref<string | null>(null)
  const generation = ref(0)
  const readOperationId = ref<string | null>(null)
  const indexOperationId = ref<string | null>(null)
  const pageText = ref('')
  const loading = ref(false)
  const error = ref<TextReadingError | null>(null)

  // 编码/检测信息（createTextSession 返回）
  const encoding = ref<string | null>(null)
  const detected = ref<string | null>(null)
  const confidence = ref<string | null>(null)
  const candidates = ref<EncodingCandidate[]>([])

  // 阅读状态
  const progress = ref(0) // 0-100
  const pageIndex = ref(0) // 已翻页数（从 1 起）
  const canGoPrevious = ref(false)
  const canGoNext = ref(true)

  // 文件变化恢复
  const fileChanged = ref(false)
  const recoveryToken = ref<string | null>(null)

  /**
   * 资源级操作串行队列（open/close/switchResource 全部排队执行）。
   * v3 latest-wins：requestId 在 public open()/switchResource() 被调用时**同步**提交
   * （++resourceRequestSeq），而非任务出队时才生成——新请求到达后，正在 await 的旧 open
   * 立即在下一个检查点发现 superseded；已排队尚未开始的过期任务直接跳过（不 createTextSession）。
   */
  let resourceChain: Promise<unknown> = Promise.resolve()
  /** 资源请求代数：每次 public open/switchResource 调用同步递增 */
  let resourceRequestSeq = 0

  type ExitAttemptResult = { ok: boolean; code?: string }
  type ExitAttemptPhase = 'preparing' | 'ready' | 'committing'
  type ExitLease = {
    attemptId: string
    phase: ExitAttemptPhase
    preparePromise: Promise<ExitAttemptResult>
    commitPromise?: Promise<ExitAttemptResult>
  }
  type AcceptedSourceOperation = {
    settled: Promise<void>
    failureCode?: string
  }

  let exitLease: ExitLease | null = null
  const retiredExitAttemptIds = new Set<string>()
  const acceptedSourceOperations = new Set<AcceptedSourceOperation>()
  let exitFlushQueue: Promise<void> = Promise.resolve()

  function validExitAttemptId(attemptId: unknown): attemptId is string {
    return typeof attemptId === 'string' &&
      attemptId.length > 0 &&
      attemptId.length <= 128 &&
      attemptId.trim() === attemptId
  }

  function exitFailure(code: string): ExitAttemptResult {
    return { ok: false, code }
  }

  function sourceFailureCode(result: unknown): string | undefined {
    if (typeof result !== 'object' || result === null) return undefined
    try {
      const structured = result as { ok?: unknown; code?: unknown }
      if (structured.ok !== false) return undefined
      return typeof structured.code === 'string' && structured.code
        ? structured.code
        : 'EXIT_OPERATION_FAILED'
    } catch {
      return 'EXIT_OPERATION_FAILED'
    }
  }

  /** 先登记再执行，保留原 Promise 的结果和拒绝行为，同时观察其结算。 */
  function trackAcceptedOperation<T>(operation: () => Promise<T>): Promise<T> {
    let settle!: () => void
    const record: AcceptedSourceOperation = {
      settled: new Promise<void>((resolve) => {
        settle = resolve
      }),
    }
    acceptedSourceOperations.add(record)

    let operationPromise: Promise<T>
    try {
      operationPromise = operation()
    } catch (error) {
      operationPromise = Promise.reject<T>(error)
    }

    void operationPromise.then(
      (result) => {
        record.failureCode = sourceFailureCode(result)
        acceptedSourceOperations.delete(record)
        settle()
      },
      () => {
        record.failureCode = 'EXIT_OPERATION_FAILED'
        acceptedSourceOperations.delete(record)
        settle()
      }
    )
    return operationPromise
  }

  function chainResource<T>(fn: () => Promise<T>): Promise<T> {
    const next = resourceChain.then(fn, fn)
    resourceChain = next.catch(() => undefined)
    return next
  }

  /** 请求是否已被更新的 open/switch 取代 */
  function isSuperseded(requestId: number): boolean {
    return requestId !== resourceRequestSeq
  }

  // 会话内状态（非响应式，内部游标）
  let initialized = false
  let supportsResumeAnchor = false
  let retryExitSave = false
  // pos 语义（写死）：始终是「当前页末尾」charOffset（下一页起点）。
  // applyChunkResult 进入时 pos 是本页起点（调用方设置），push 记录起点后 pos += 页长转为末尾；
  // previousPage 用「历史起点 + 本页长」恢复末尾。禁止同一变量混用起点/末尾。
  let pos = 0
  let totalChars: number | null = null
  let indexBuiltForSession: string | null = null
  let indexUnavailable = false
  /** 翻页历史：每页起点 { anchorId, charOffset }（含当前位置；连续上一页复用历史 entry） */
  let pageStarts: PageStart[] = []
  /** 当前位置索引（历史中的当前页） */
  let currentPageIdx = -1
  let pageNumberOffset = 0
  let reachedEof = false
  let opSeq = 0

  function nextOpId(): string {
    opSeq += 1
    return `rd-${resourceRef.resourceId}-${Date.now().toString(36)}-${opSeq}`
  }

  function clearOpRefs() {
    readOperationId.value = null
    indexOperationId.value = null
  }

  function resetPageHistory() {
    pageStarts = []
    currentPageIdx = -1
    pageNumberOffset = 0
  }

  function resetPageState() {
    pos = 0
    resetPageHistory()
    reachedEof = false
    pageText.value = ''
    pageIndex.value = 0
    canGoPrevious.value = false
    canGoNext.value = true
  }

  /** 页码沿用已验证的恢复锚点，翻页历史仍只记录本次会话。 */
  function currentPageNumber(): number {
    return pageNumberOffset + currentPageIdx + 1
  }

  function setError(code: string, message: string) {
    error.value = { code, message }
  }

  function mapServiceError(res: { ok: boolean; code?: string; message?: string }): TextReadingError {
    const code = res.code || 'READ_FAILED'
    return { code, message: res.message || '操作失败' }
  }

  // ------------------------------------------------------------------
  // 内部工具
  // ------------------------------------------------------------------

  /** 取消当前读 operation（fire-and-forget，晚到结果由 op 身份检查丢弃） */
  function cancelReadOperation() {
    const sid = sessionId.value
    const opId = readOperationId.value
    if (sid && opId) {
      readOperationId.value = null
      void service.cancelTextOperation(sid, opId).catch(() => {})
    }
  }

  /** 当前 op 是否仍然有效（晚到结果丢弃判据） */
  function isCurrentRead(opId: string, gen: number): boolean {
    return readOperationId.value === opId && generation.value === gen && sessionId.value !== null
  }

  /** 建立文本索引（同一 session 只建一次；FILE_TOO_LARGE 降级为顺序阅读）。
   *  v3：reqId 传入时，await 后先检查请求是否过期——过期则**不写 totalChars**。 */
  async function ensureIndex(reqId?: number): Promise<boolean> {
    const sid = sessionId.value
    if (!sid) return false
    if (indexBuiltForSession === sid) return true
    if (indexUnavailable) return false
    const opId = nextOpId()
    indexOperationId.value = opId
    const res = await service.buildTextIndex(sid, opId)
    indexOperationId.value = null
    if (reqId !== undefined && isSuperseded(reqId)) return false // 过期：不写 totalChars
    if (res.ok) {
      totalChars = typeof res.totalChars === 'number' ? res.totalChars : null
      indexBuiltForSession = sid
      return true
    }
    if (res.code === 'FILE_TOO_LARGE') {
      indexUnavailable = true
      return false
    }
    throw mapServiceError(res)
  }

  /** 按 charOffset/anchor 定位新 cursor 并读取一页（跳转/上一页共用）。
   *  v3：reqId 传入时，await 后先检查请求是否过期——过期则**不写 pageText/不 applyChunkResult**。 */
  async function readAt(opId: string, seek: { anchorId?: number; charOffset?: number }, startOffset: number, reqId?: number) {
    const sid = sessionId.value
    if (!sid) return
    const gen = generation.value
    const input: Record<string, unknown> = {
      sessionId: sid,
      maxChars,
      operationId: opId,
    }
    if (seek.anchorId !== undefined) input.anchorId = seek.anchorId
    else if (seek.charOffset !== undefined) input.charOffset = seek.charOffset
    const result = await service.readTextChunk(input as never)
    if (reqId !== undefined && isSuperseded(reqId)) return // 过期：不落 pageText
    if (!isCurrentRead(opId, gen)) return // 旧 op / 旧 generation：丢弃
    if (!result.ok) {
      handleReadError(result)
      return
    }
    cursorId.value = result.cursorId || cursorId.value
    pos = startOffset
    applyChunkResult(result)
  }

  /**
   * v6：提交新资源请求（open/close/switchResource）时**立即**取消当前可取消的
   * 读/索引 operation——不依赖 resourceChain 出队（队首 openInternal 挂起时
   * closeInternal 无法执行，取消必须提前发出，否则 close 会被旧 IPC 永久阻塞）。
   *
   * 安全规则：
   * - 使用**快照**的 sessionId/operationId 调用 cancelTextOperation（异步取消不得误伤
   *   后来创建的新 session/新 operation）
   * - 同步清理引用（readOperationId/indexOperationId 置 null）后才发起取消——
   *   后续新操作会设置新引用，旧取消回调（fire-and-forget，不处理响应）不会清除新引用
   * - createTextSession 无 operationId，不伪造取消——由 resourceRequestSeq 令其失效，
   *   create 返回后 abandonSession 关闭晚到 session
   */
  function cancelCurrentOperations(): void {
    const sid = sessionId.value
    const readOp = readOperationId.value
    if (sid && readOp) {
      readOperationId.value = null // 快照后立即清理引用（身份保护）
      void service.cancelTextOperation(sid, readOp).catch(() => {})
    }
    const indexOp = indexOperationId.value
    if (sid && indexOp) {
      indexOperationId.value = null
      void service.cancelTextOperation(sid, indexOp).catch(() => {})
    }
  }

  /**
   * v5：放弃当前/传入的 session（superseded/失败路径统一清理）。
   * 关闭 session、清空 sessionId/cursorId/操作引用/pageText——晚到结果不得落状态。
   */
  async function abandonSession(sid: string | null | undefined): Promise<void> {
    if (sid) {
      await service.closeTextSession(sid).catch(() => {})
    }
    sessionId.value = null
    cursorId.value = null
    readOperationId.value = null
    indexOperationId.value = null
    pageText.value = ''
  }

  /** 允许快速翻页：若已有翻页在途，先取消旧 op 再发起新请求（晚到结果由 op 身份检查丢弃） */
  function beginNavigation(): string {
    cancelReadOperation()
    loading.value = true
    error.value = null
    const opId = nextOpId()
    readOperationId.value = opId
    return opId
  }

  /**
   * 应用分块结果（前进/跳转路径）：
   * 截断当前位置之后的历史（覆盖回退分支）→ push 新页 → 更新进度并保存 normal-progress。
   */
  function applyChunkResult(result: {
    text?: string
    startAnchorRef?: { anchorId: number; sessionId: string }
    truncated?: boolean
  }) {
    const text = result.text || ''
    if (text === '') {
      reachedEof = true
      canGoNext.value = false
      loading.value = false
      return
    }
    // 截断当前位置之后的历史（A→B→C→B 后前进到新 C 分支时覆盖旧 C）
    pageStarts = pageStarts.slice(0, currentPageIdx + 1)
    // 进入时 pos = 本页起点 → 记录真实起点
    pageStarts.push({
      anchorId: result.startAnchorRef?.anchorId ?? 0,
      charOffset: pos,
    })
    currentPageIdx = pageStarts.length - 1
    pageText.value = text
    pageIndex.value = currentPageNumber()
    canGoPrevious.value = currentPageIdx > 0
    if (result.truncated) {
      canGoNext.value = true
    } else if (text.length < maxChars) {
      reachedEof = true
      canGoNext.value = false
    } else {
      canGoNext.value = true
    }
    pos += codePointCount(text) // pos 转为本页末尾（= 下一页起点）
    const pct = totalChars && totalChars > 0
      ? Math.min(100, Math.round((pos / totalChars) * 100))
      : 0
    progress.value = pct
    loading.value = false
    // 普通进度保存（normal-progress）
    saveProgress('normal-progress', {
      readProgress: pct,
      currentPage: pageIndex.value,
      totalChars: totalChars ?? 0,
    })
  }

  function codePointCount(text: string): number {
    // 迭代器按 code point 计数（代理对/组合序列不拆）
    let n = 0
    for (const _ of text) n += 1
    return n
  }

  function saveProgress(mode: ReadingMode, patch: Record<string, number>) {
    const sid = sessionId.value
    if (!sid) return
    saver.saveNow({
      resourceId: String(resourceRef.resourceId),
      sessionId: sid,
      mode,
      patch,
      ...(supportsResumeAnchor && mode === 'normal-progress' && pageStarts[currentPageIdx]?.anchorId
        ? { resumeAnchorId: pageStarts[currentPageIdx].anchorId } : {}),
    })
  }

  /** 读取/搜索错误处理：SESSION_STALE → FILE_CHANGED 恢复提示（附 recoveryToken） */
  function handleReadError(result: { code?: string; recoveryToken?: string; message?: string }) {
    loading.value = false
    if (result.code === 'SESSION_STALE' || result.code === 'FILE_CHANGED') {
      fileChanged.value = true
      recoveryToken.value = result.recoveryToken || null
      error.value = null
      return
    }
    setError(result.code || 'READ_FAILED', result.message || '读取失败')
  }

  // ------------------------------------------------------------------
  // 公开动作
  // ------------------------------------------------------------------

  /**
   * 打开阅读器：读取状态 → 创建 session → 建索引 → 按原进度定位 → 首读。
   * 首次阅读（无持久状态）走 bootstrap 保存。
   */
  function open(): Promise<{ ok: boolean; code?: string }> {
    if (exitLease) return Promise.resolve(exitFailure('EXIT_PREPARING'))
    return trackAcceptedOperation(() => openOperation())
  }

  async function openOperation(): Promise<{ ok: boolean; code?: string }> {
    // v6：先立即取消当前可取消的 read/index（latest-wins 请求不被旧可取消操作无限阻塞）
    cancelCurrentOperations()
    // v3：requestId 在调用时同步提交（latest-wins）
    const requestId = ++resourceRequestSeq
    return chainResource(() => openInternal(requestId))
  }

  async function openInternal(requestId: number): Promise<{ ok: boolean; code?: string }> {
    await closeQuiet()
    generation.value += 1
    initialized = false
    resetPageState()
    loading.value = true
    error.value = null
    fileChanged.value = false
    recoveryToken.value = null

    // 1. 读取持久化状态（可能不存在）
    let readingState: NovelReadingState | null = null
    supportsResumeAnchor = false
    try {
      const st = await service.getNovelReadingState(String(resourceRef.resourceId))
      if (isSuperseded(requestId)) return { ok: false, code: 'SUPERSEDED' }
      if (st.ok && st.state) {
        supportsResumeAnchor = Object.prototype.hasOwnProperty.call(st, 'resumeCharOffset')
        readingState = st.state as NovelReadingState
        saver.setKnownState(String(resourceRef.resourceId), readingState)
      }
    } catch {
      if (isSuperseded(requestId)) return { ok: false, code: 'SUPERSEDED' }
      readingState = null
    }

    // 2. 创建 session（持久化 encoding 为 auto/未知 → 自动检测）
    const persistedEncoding =
      readingState && readingState.encoding && readingState.encoding !== 'auto'
        ? readingState.encoding
        : undefined
    let sess
    try {
      sess = await service.createTextSession({
        resourceRef: { ...resourceRef },
        encoding: persistedEncoding,
      })
    } catch (e: any) {
      if (isSuperseded(requestId)) return { ok: false, code: 'SUPERSEDED' }
      setError(e?.code || 'SESSION_CREATE_FAILED', e?.message || '无法打开文本会话')
      loading.value = false
      return { ok: false, code: e?.code || 'SESSION_CREATE_FAILED' }
    }
    if (!sess.ok) {
      if (isSuperseded(requestId)) return { ok: false, code: 'SUPERSEDED' }
      handleReadError(sess)
      return { ok: false, code: sess.code || 'SESSION_CREATE_FAILED' }
    }
    if (isSuperseded(requestId)) {
      // 晚到的 session：立即关闭，不得暴露或落状态（sessionId/encoding/pageText 从未写入）
      await abandonSession(sess.sessionId as string)
      return { ok: false, code: 'SUPERSEDED' }
    }
    sessionId.value = sess.sessionId || null
    encoding.value = sess.encoding || null
    detected.value = sess.detected || null
    confidence.value = sess.confidence || null
    candidates.value = (sess.candidates || []).map((c: EncodingCandidate) => ({ ...c }))

    // Imported rows already have a state object, but a null fingerprint means
    // first read. Establish the authoritative encoding/fingerprint with CAS
    // before any normal-progress save or explicit encoding-change transaction.
    const needsBootstrap = !readingState || readingState.textFileFingerprint === null
    if (needsBootstrap) {
      const saved = await saverSaveNow('bootstrap', { readProgress: readingState?.readProgress ?? 0 })
      if (isSuperseded(requestId)) return { ok: false, code: 'SUPERSEDED' }
      if (!saved) {
        const code = saver.lastResult.value?.code || 'READING_STATE_CONFLICT'
        setError(code, '阅读状态初始化失败')
        loading.value = false
        return { ok: false, code }
      }
    }

    // 3. 已初始化资源的编码变化使用原有 token/CAS 契约。
    if (!needsBootstrap && sess.encodingChangeToken && readingState) {
      const saved = await saverSaveNow('explicit-encoding-change', {
        encodingChangeToken: sess.encodingChangeToken,
        readProgress: readingState.readProgress,
      })
      if (isSuperseded(requestId)) return { ok: false, code: 'SUPERSEDED' }
      if (!saved) {
        // 编码切换冲突：不阻塞阅读，但仍使用检测编码继续（错误提示由上层展示）
        setError(saver.lastResult.value?.code || 'ENCODING_CHANGE_TOKEN_INVALID', '编码变更未能保存')
      }
    }

    // 4. 索引（charOffset 定位依赖）
    try {
      await ensureIndex(requestId)
    } catch (e: any) {
      if (isSuperseded(requestId)) {
        await abandonSession(sessionId.value)
        return { ok: false, code: 'SUPERSEDED' }
      }
      setError(e?.code || 'INDEX_FAILED', e?.message || '索引构建失败')
      loading.value = false
      return { ok: false, code: e?.code || 'INDEX_FAILED' }
    }
    if (isSuperseded(requestId)) {
      await abandonSession(sessionId.value)
      return { ok: false, code: 'SUPERSEDED' }
    }

    // 5. 首次定位：按持久化百分比 → 首读
    const startPct = readingState && readingState.readProgress > 0 ? readingState.readProgress : 0
    const hasResumeAnchor = !needsBootstrap && !!sess.resumeAnchorRef && Number.isSafeInteger(sess.resumeCharOffset)
    const startOffset = hasResumeAnchor
      ? sess.resumeCharOffset!
      : startPct > 0 && totalChars && totalChars > 0
        ? Math.floor((totalChars * startPct) / 100)
        : 0
    const savedPage = readingState?.currentPage ?? 0
    if (hasResumeAnchor && Number.isSafeInteger(savedPage) && savedPage > 0) {
      pageNumberOffset = savedPage - 1
    }
    const opId = nextOpId()
    readOperationId.value = opId
    try {
      await readAt(opId, hasResumeAnchor ? { anchorId: sess.resumeAnchorRef!.anchorId } : { charOffset: startOffset }, startOffset, requestId)
    } catch (e: any) {
      if (isSuperseded(requestId)) {
        await abandonSession(sessionId.value)
        return { ok: false, code: 'SUPERSEDED' }
      }
      if (isCurrentRead(opId, generation.value)) {
        setError(e?.code || 'READ_FAILED', e?.message || '读取失败')
        loading.value = false
      }
      return { ok: false, code: e?.code || 'READ_FAILED' }
    }
    if (isSuperseded(requestId)) {
      await abandonSession(sessionId.value)
      return { ok: false, code: 'SUPERSEDED' }
    }

    initialized = true
    return { ok: true }
  }

  /**
   * saver.saveNow 包装：返回是否成功（flush 失败不伪装成功）。
   * Round 4 修复：saveNow 可 await（等待本资源在途与追加保存全部完成）；
   * sessionIdOverride 用于 explicit-encoding-change 必须使用签发 token 的新 sessionId
   * （token.ownerSessionId = 签发 session；用旧 sessionId 提交会被主进程拒绝）。
   */
  async function saverSaveNow(
    mode: ReadingMode,
    extra: { recoveryToken?: string; recoveryAction?: RecoveryAction; encodingChangeToken?: string; readProgress?: number },
    sessionIdOverride?: string
  ): Promise<boolean> {
    const sid = sessionIdOverride || sessionId.value
    if (!sid) return false
    // v3：只依据本次 saveNow 的结构化结果（不复用历史 lastResult）
    const result = await saver.saveNow({
      resourceId: String(resourceRef.resourceId),
      sessionId: sid,
      mode,
      patch: extra.readProgress !== undefined ? { readProgress: extra.readProgress } : {},
      recoveryToken: extra.recoveryToken,
      recoveryAction: extra.recoveryAction,
      encodingChangeToken: extra.encodingChangeToken,
    })
    return result.ok
  }

  /** 下一页（同 cursor 续读；快速翻页取消旧 operation） */
  function nextPage(): Promise<void> {
    if (exitLease) return Promise.resolve()
    return trackAcceptedOperation(() => nextPageOperation())
  }

  async function nextPageOperation(): Promise<void> {
    if (fileChanged.value || !initialized || !sessionId.value) return
    if (!canGoNext.value && reachedEof) return
    const opId = beginNavigation()
    const gen = generation.value
    try {
      const result = await service.readTextChunk({
        sessionId: sessionId.value,
        cursorId: cursorId.value || undefined,
        maxChars,
        operationId: opId,
      })
      if (!isCurrentRead(opId, gen)) return // 旧 op：丢弃
      if (!result.ok) {
        handleReadError(result)
        return
      }
      cursorId.value = result.cursorId || cursorId.value
      applyChunkResult(result)
    } catch (e: any) {
      if (isCurrentRead(opId, gen)) {
        setError(e?.code || 'READ_FAILED', e?.message || '读取失败')
        loading.value = false
      }
    }
  }

  /**
   * 上一页：按历史锚点重新定位 cursor，复用历史 entry（不新增）。
   * 连续回退 A→B→C→B→A 时 currentPageIdx 正确回退，pageIndex/进度/保存值准确。
   */
  function previousPage(): Promise<void> {
    if (exitLease) return Promise.resolve()
    return trackAcceptedOperation(() => previousPageOperation())
  }

  async function previousPageOperation(): Promise<void> {
    if (fileChanged.value || !initialized || !sessionId.value) return
    if (currentPageIdx <= 0) return
    const prev = pageStarts[currentPageIdx - 1]
    const opId = beginNavigation()
    const gen = generation.value
    try {
      const result = await service.readTextChunk({
        sessionId: sessionId.value,
        anchorId: prev.anchorId,
        maxChars,
        operationId: opId,
      })
      if (!isCurrentRead(opId, gen)) return
      if (!result.ok) {
        handleReadError(result)
        return
      }
      cursorId.value = result.cursorId || cursorId.value
      // 回退到历史上一页：不 push 新 entry，复用历史（含 anchorId/charOffset）
      currentPageIdx -= 1
      pageText.value = result.text || ''
      // pos 语义统一：当前页末尾 = 历史起点 + 本页长
      pos = pageStarts[currentPageIdx].charOffset + codePointCount(pageText.value)
      pageIndex.value = currentPageNumber()
      canGoPrevious.value = currentPageIdx > 0
      canGoNext.value = true
      reachedEof = false
      const pct = totalChars && totalChars > 0
        ? Math.min(100, Math.round((pos / totalChars) * 100))
        : 0
      progress.value = pct
      loading.value = false
      // 普通进度保存（normal-progress；服务端 max 合并防倒退）
      saveProgress('normal-progress', {
        readProgress: pct,
        currentPage: pageIndex.value,
        totalChars: totalChars ?? 0,
      })
    } catch (e: any) {
      if (isCurrentRead(opId, gen)) {
        setError(e?.code || 'READ_FAILED', e?.message || '读取失败')
        loading.value = false
      }
    }
  }

  /** 进度跳转（0-100，charOffset 定位） */
  function jumpToPercent(pct: number): Promise<void> {
    if (exitLease) return Promise.resolve()
    return trackAcceptedOperation(() => jumpToPercentOperation(pct))
  }

  async function jumpToPercentOperation(pct: number): Promise<void> {
    if (fileChanged.value || !initialized || !sessionId.value) return
    const clamped = Math.max(0, Math.min(100, pct))
    if (!totalChars || totalChars <= 0) {
      setError('INDEX_UNAVAILABLE', '大文件不支持进度跳转，请使用顺序翻页')
      return
    }
    const targetOffset = Math.floor((totalChars * clamped) / 100)
    const opId = beginNavigation()
    const gen = generation.value
    try {
      const result = await service.readTextChunk({
        sessionId: sessionId.value,
        charOffset: targetOffset,
        maxChars,
        operationId: opId,
      })
      if (!isCurrentRead(opId, gen)) return
      if (!result.ok) {
        handleReadError(result)
        return
      }
      cursorId.value = result.cursorId || cursorId.value
      resetPageHistory()
      pos = targetOffset
      applyChunkResult(result)
    } catch (e: any) {
      if (isCurrentRead(opId, gen)) {
        setError(e?.code || 'READ_FAILED', e?.message || '读取失败')
        loading.value = false
      }
    }
  }

  /** 文本搜索（不移动 cursor） */
  function search(query: string): Promise<TextSearchMatch[]> {
    if (exitLease) return Promise.resolve([])
    return trackAcceptedOperation(() => searchOperation(query))
  }

  async function searchOperation(query: string): Promise<TextSearchMatch[]> {
    const sid = sessionId.value
    if (!sid || !query.trim() || loading.value || fileChanged.value) return []
    const opId = nextOpId()
    readOperationId.value = opId
    const gen = generation.value
    const res = await service.searchText({
      sessionId: sid,
      operationId: opId,
      query: query.trim(),
      maxResults: 50,
    })
    if (!isCurrentRead(opId, gen)) return []
    if (!res.ok) {
      handleReadError(res)
      return []
    }
    return (res.matches || []) as TextSearchMatch[]
  }

  /** 跳转到搜索结果 */
  function jumpToMatch(match: TextSearchMatch): Promise<void> {
    if (exitLease) return Promise.resolve()
    return trackAcceptedOperation(() => jumpToMatchOperation(match))
  }

  async function jumpToMatchOperation(match: TextSearchMatch): Promise<void> {
    const sid = sessionId.value
    if (fileChanged.value || !initialized || !sid || match.anchorRef.sessionId !== sid) return
    const previousCursor = cursorId.value
    const opId = beginNavigation()
    const gen = generation.value
    try {
      const result = await service.readTextChunk({
        sessionId: sid,
        anchorId: match.anchorRef.anchorId,
        maxChars,
        operationId: opId,
      })
      if (sessionId.value !== sid) return
      if (!isCurrentRead(opId, gen)) {
        const discardedCursor = result.ok && result.cursorId
        if (discardedCursor && discardedCursor !== previousCursor && discardedCursor !== cursorId.value) {
          void service.closeTextCursor(sid, discardedCursor).catch(() => {})
        }
        return
      }
      if (!result.ok) {
        handleReadError(result)
        return
      }
      if (result.cursorId && result.cursorId !== previousCursor) {
        cursorId.value = result.cursorId
        if (previousCursor) void service.closeTextCursor(sid, previousCursor).catch(() => {})
      }
      resetPageHistory()
      pos = match.charOffset || 0
      applyChunkResult(result)
    } catch (e: any) {
      if (isCurrentRead(opId, gen)) {
        setError(e?.code || 'READ_FAILED', e?.message || '读取失败')
        loading.value = false
      }
    }
  }

  /** 从头阅读（explicit-reset：进度归零 + 不改变 fingerprint/encoding） */
  function restartFromBeginning(): Promise<void> {
    if (exitLease) return Promise.resolve()
    return trackAcceptedOperation(() => restartFromBeginningOperation())
  }

  async function restartFromBeginningOperation(): Promise<void> {
    if (fileChanged.value || !initialized || !sessionId.value) return
    const ok = await saverSaveNow('explicit-reset', {})
    if (!ok) {
      setError(
        saver.lastResult.value?.code || 'READING_STATE_CONFLICT',
        saver.lastResult.value?.code === 'READING_STATE_CONFLICT' ? '进度状态冲突，无法从头阅读' : '重置进度失败'
      )
      return
    }
    const opId = beginNavigation()
    const gen = generation.value
    try {
      const result = await service.readTextChunk({
        sessionId: sessionId.value,
        charOffset: 0,
        maxChars,
        operationId: opId,
      })
      if (!isCurrentRead(opId, gen)) return
      if (!result.ok) {
        handleReadError(result)
        return
      }
      cursorId.value = result.cursorId || cursorId.value
      resetPageHistory()
      pos = 0
      applyChunkResult(result)
    } catch (e: any) {
      if (isCurrentRead(opId, gen)) {
        setError(e?.code || 'READ_FAILED', e?.message || '读取失败')
        loading.value = false
      }
    }
  }

  /** 编码切换：explicit-encoding-change → 成功后重建 session 并按百分比重定位 */
  function changeEncoding(newEncoding: string): Promise<void> {
    if (exitLease) return Promise.resolve()
    return trackAcceptedOperation(() => changeEncodingOperation(newEncoding))
  }

  async function changeEncodingOperation(newEncoding: string): Promise<void> {
    const sid = sessionId.value
    if (!sid || fileChanged.value) return
    if (newEncoding === encoding.value) return
    cancelReadOperation()
    loading.value = true
    error.value = null
    const oldSessionId = sid
    const oldGen = generation.value
    let newSession
    try {
      newSession = await service.createTextSession({
        resourceRef: { ...resourceRef },
        encoding: newEncoding as TextEncoding,
      })
    } catch (e: any) {
      setError(e?.code || 'SESSION_CREATE_FAILED', e?.message || '无法以新编码创建会话')
      loading.value = false
      return
    }
    if (!newSession.ok) {
      setError(newSession.code || 'SESSION_CREATE_FAILED', newSession.message || '无法以新编码创建会话')
      loading.value = false
      return
    }
    const keepPct = progress.value
    // 持久化 encoding 与 session 不一致 → 签发 token → explicit-encoding-change。
    // 必须用签发 token 的新 sessionId 提交（token.ownerSessionId = 新 session，
    // 旧 sessionId 提交 → RECOVERY_TOKEN_INVALID / SESSION_NOT_FOUND）。
    if (newSession.encodingChangeToken) {
      const saved = await saverSaveNow(
        'explicit-encoding-change',
        {
          encodingChangeToken: newSession.encodingChangeToken,
          readProgress: keepPct,
        },
        newSession.sessionId as string
      )
      if (!saved) {
        setError(
          saver.lastResult.value?.code || 'ENCODING_CHANGE_TOKEN_INVALID',
          '编码切换冲突，未能保存'
        )
        // 失败：只关闭新 session，保留旧 session（旧编码继续可读）
        await service.closeTextSession(newSession.sessionId as string).catch(() => {})
        loading.value = false
        return
      }
    }
    // 成功：关闭旧 session（含旧 cursor/anchor/token），切换到新 session
    if (sessionId.value === oldSessionId) {
      await service.closeTextSession(oldSessionId).catch(() => {})
    }
    sessionId.value = newSession.sessionId || null
    cursorId.value = null
    generation.value = oldGen + 1
    encoding.value = newSession.encoding || null
    detected.value = newSession.detected || null
    confidence.value = newSession.confidence || null
    candidates.value = (newSession.candidates || []).map((c: EncodingCandidate) => ({ ...c }))
    indexBuiltForSession = null
    indexUnavailable = false
    totalChars = null
    resetPageState()
    try {
      await ensureIndex()
    } catch (e: any) {
      setError(e?.code || 'INDEX_FAILED', e?.message || '索引构建失败')
      loading.value = false
      return
    }
    // 按原百分比重新定位
    const targetOffset =
      keepPct > 0 && totalChars && totalChars > 0
        ? Math.floor((totalChars * keepPct) / 100)
        : 0
    const opId = nextOpId()
    readOperationId.value = opId
    try {
      await readAt(opId, { charOffset: targetOffset }, targetOffset)
    } catch (e: any) {
      if (isCurrentRead(opId, generation.value)) {
        setError(e?.code || 'READ_FAILED', e?.message || '读取失败')
        loading.value = false
      }
    }
  }

  /** 文件变化恢复：从头开始（reset）/ 保持百分比（keep-percentage） */
  function recoverFromFileChange(action: RecoveryAction): Promise<void> {
    if (exitLease) return Promise.resolve()
    return trackAcceptedOperation(() => recoverFromFileChangeOperation(action))
  }

  async function recoverFromFileChangeOperation(action: RecoveryAction): Promise<void> {
    const sid = sessionId.value
    const tok = recoveryToken.value
    if (!sid || !tok || loading.value) return
    loading.value = true
    error.value = null
    cancelReadOperation()
    const saved = await saverSaveNow('file-change-recovery', {
      recoveryToken: tok,
      recoveryAction: action,
    })
    if (!saved) {
      const code = saver.lastResult.value?.code
      if (code === 'FILE_CHANGED') {
        // 文件再次变化：新 token（响应已携带）
        const fresh = saver.lastResult.value
        recoveryToken.value = (fresh as { recoveryToken?: string })?.recoveryToken ?? null
      }
      setError(code || 'RECOVERY_TOKEN_INVALID', '文件恢复失败，请重试')
      loading.value = false
      return
    }
    // 恢复成功：旧 session 已失效（repo 已关闭）→ 重建 session
    recoveryToken.value = null
    fileChanged.value = false
    const freshState = saver.getKnownState(String(resourceRef.resourceId))
    const enc = freshState && freshState.encoding && freshState.encoding !== 'auto' ? freshState.encoding : undefined
    try {
      await recreateSession(enc)
    } catch (e: any) {
      // 重建失败：结构化错误，不产生 unhandled rejection
      setError(e?.code || 'SESSION_CREATE_FAILED', '无法重建文本会话')
      loading.value = false
      return
    }
    // 重新定位：reset → 0；keep-percentage → 原百分比
    const pct = action === 'reset' ? 0 : (freshState?.readProgress ?? progress.value)
    const targetOffset =
      pct > 0 && totalChars && totalChars > 0 ? Math.floor((totalChars * pct) / 100) : 0
    const opId = nextOpId()
    readOperationId.value = opId
    try {
      await readAt(opId, { charOffset: targetOffset }, targetOffset)
    } catch (e: any) {
      if (isCurrentRead(opId, generation.value)) {
        setError(e?.code || 'READ_FAILED', e?.message || '读取失败')
        loading.value = false
      }
    }
  }

  /** 重建 session（不改变已有持久化状态；成功后需重新定位） */
  async function recreateSession(enc?: string): Promise<void> {
    if (sessionId.value) {
      await service.closeTextSession(sessionId.value).catch(() => {})
    }
    sessionId.value = null
    cursorId.value = null
    readOperationId.value = null
    indexOperationId.value = null
    generation.value += 1
    indexBuiltForSession = null
    indexUnavailable = false
    totalChars = null
    resetPageState()
    const res = await service.createTextSession({
      resourceRef: { ...resourceRef },
      encoding: enc as TextEncoding | undefined,
    })
    if (!res.ok) {
      setError(res.code || 'SESSION_CREATE_FAILED', res.message || '无法重建文本会话')
      throw mapServiceError(res)
    }
    sessionId.value = res.sessionId || null
    encoding.value = res.encoding || null
    detected.value = res.detected || null
    confidence.value = res.confidence || null
    candidates.value = (res.candidates || []).map((c: EncodingCandidate) => ({ ...c }))
    if (res.encodingChangeToken) {
      // 重建后如与持久化 encoding 不一致，静默保留检测结果（token 随 session 关闭清除）
    }
    try {
      await ensureIndex()
    } catch (e: any) {
      throw mapServiceError({ ok: false, code: e?.code, message: e?.message })
    }
  }

  /** flush 当前资源全部待保存进度，并返回本次刷新结果 */
  async function flushProgress(): Promise<{ ok: boolean; code?: string }> {
    try {
      return await saver.flushResource(String(resourceRef.resourceId))
    } catch {
      return { ok: false, code: 'SAVE_FAILED' }
    }
  }

  /** 静默关闭（open 前置清理；不抛错） */
  async function closeQuiet(): Promise<void> {
    cancelReadOperation()
    if (sessionId.value) {
      if (cursorId.value) {
        await service.closeTextCursor(sessionId.value, cursorId.value).catch(() => {})
        cursorId.value = null
      }
      await service.closeTextSession(sessionId.value).catch(() => {})
      sessionId.value = null
    }
    readOperationId.value = null
    indexOperationId.value = null
  }

  /**
   * 关闭/卸载（串行队列执行）：flush 进度 → 取消 operation → 关闭 cursor → 关闭 session。
   * flush 失败不伪装成功（错误写入 error 状态并保留）。
   * 返回结构化结果 `{ ok, code? }`：ok:false 表示保存失败，调用方（switchResource）
   * 据此中止切换，不得静默清除错误。
   */
  function close(): Promise<{ ok: boolean; code?: string }> {
    if (exitLease) return Promise.resolve(exitFailure('EXIT_PREPARING'))
    return trackAcceptedOperation(() => closeOperation())
  }

  async function closeOperation(): Promise<{ ok: boolean; code?: string }> {
    // v6：**立即**取消当前可取消的 read/index（快照参数），不依赖队列出队——
    // 队首 openInternal 正在 await buildTextIndex/readTextChunk 时 closeInternal 无法执行，
    // 首次取消必须在此发出，否则 close 会被旧 IPC 永久阻塞。
    cancelCurrentOperations()
    // v5：调用时同步递增 resourceRequestSeq——正在 await 的 open/switchResource
    // 立即在下一个检查点发现 superseded；已排队未开始的过期任务直接跳过；
    // close 自身是终止性操作，不因后续请求失效（后续 open 排队在其后正常执行）。
    ++resourceRequestSeq
    return chainResource(() => closeInternal())
  }

  async function closeInternal(): Promise<{ ok: boolean; code?: string }> {
    // 1. 先取消在途读与索引操作（用当前 sessionId，不误伤其他 session），避免新 op 干扰保存
    const activeSid = sessionId.value
    if (activeSid && indexOperationId.value) {
      void service.cancelTextOperation(activeSid, indexOperationId.value).catch(() => {})
      indexOperationId.value = null
    }
    cancelReadOperation()
    // 2. flush 全部待保存进度：只依据本次 flush 的结构化结果（v3：不复用历史 lastResult）
    let flushResult: { ok: boolean; code?: string } = { ok: true }
    try {
      flushResult = await saver.flushAll()
    } catch {
      flushResult = { ok: false, code: 'SAVE_FAILED' }
    }
    if (!flushResult.ok) {
      setError(flushResult.code || 'SAVE_FAILED', '进度保存失败')
      // v3 显式放弃策略：资源关闭后失败进度无法再保存 → 放弃 failed pending
      // （错误保留在 error 状态；用户重试产生新调度后真正成功才清除）
      saver.discardFailed(String(resourceRef.resourceId))
    }
    // 3. 关闭 cursor / session
    await closeQuiet()
    generation.value += 1
    initialized = false
    resetPageState()
    // 注意：不在 close 末尾清除 error——flush 失败（SAVE_FAILED 等）必须保留给调用方
    fileChanged.value = false
    recoveryToken.value = null
    encoding.value = null
    detected.value = null
    confidence.value = null
    candidates.value = []
    return flushResult.ok ? { ok: true } : { ok: false, code: flushResult.code || 'SAVE_FAILED' }
  }

  /**
   * 切换资源（串行队列执行）：先关闭旧资源，flush 失败 → 中止切换
   * （保留旧状态与错误，不打开新资源）；成功后才更新 resourceRef 并 open。
   * 返回结构化结果 `{ ok, code? }`。
   */
  function switchResource(next: ResourceRef): Promise<{ ok: boolean; code?: string }> {
    if (exitLease) return Promise.resolve(exitFailure('EXIT_PREPARING'))
    return trackAcceptedOperation(() => switchResourceOperation(next))
  }

  async function switchResourceOperation(next: ResourceRef): Promise<{ ok: boolean; code?: string }> {
    // v6：先立即取消当前可取消的 read/index（旧资源在途读取不阻塞切换）
    cancelCurrentOperations()
    // v3：requestId 在调用时同步提交——快速 n1→n2→n3 时 n1/n2 立即失效
    const requestId = ++resourceRequestSeq
    return chainResource(async () => {
      // 已排队但尚未开始的过期任务：直接跳过，不得 createTextSession
      if (isSuperseded(requestId)) return { ok: false, code: 'SUPERSEDED' }
      const closed = await closeInternal()
      if (isSuperseded(requestId)) return { ok: false, code: 'SUPERSEDED' } // close 期间被取代
      if (!closed.ok) {
        // 旧资源保存失败：中止切换，错误已保留在 error 状态
        return { ok: false, code: closed.code || 'SAVE_FAILED' }
      }
      ;(resourceRef as { resourceType: string; resourceId: string | number }).resourceType = next.resourceType
      ;(resourceRef as { resourceType: string; resourceId: string | number }).resourceId = next.resourceId
      return openInternal(requestId)
    })
  }

  function finishExitPreparation(lease: ExitLease, result: ExitAttemptResult): ExitAttemptResult {
    if (exitLease !== lease) return exitFailure('EXIT_PREPARE_CANCELLED')
    if (result.ok) {
      lease.phase = 'ready'
      return result
    }
    exitLease = null
    retiredExitAttemptIds.add(lease.attemptId)
    return result
  }

  async function flushForExit(lease: ExitLease): Promise<
    | { cancelled: true }
    | { cancelled: false; result: ExitAttemptResult }
  > {
    const queuedFlush = exitFlushQueue.then(async () => {
      if (exitLease !== lease) return { cancelled: true } as const
      try {
        return { cancelled: false, result: await saver.flushAll() } as const
      } catch {
        return { cancelled: false, result: exitFailure('SAVE_FAILED') } as const
      }
    })
    exitFlushQueue = queuedFlush.then(() => undefined, () => undefined)
    return queuedFlush
  }

  async function runExitPreparation(lease: ExitLease): Promise<ExitAttemptResult> {
    try {
      const admitted = [...acceptedSourceOperations]
      await Promise.all(admitted.map((operation) => operation.settled))
      if (exitLease !== lease) return exitFailure('EXIT_PREPARE_CANCELLED')

      const flush = await flushForExit(lease)
      if (exitLease !== lease) return exitFailure('EXIT_PREPARE_CANCELLED')
      if (flush.cancelled === true) return exitFailure('EXIT_PREPARE_CANCELLED')
      if (!flush.result.ok) {
        retryExitSave = true
        return finishExitPreparation(lease, exitFailure(flush.result.code || 'SAVE_FAILED'))
      }

      const sourceFailure = admitted.find((operation) => operation.failureCode)?.failureCode
      if (sourceFailure) {
        return finishExitPreparation(lease, exitFailure(sourceFailure))
      }
      return finishExitPreparation(lease, { ok: true })
    } catch {
      return finishExitPreparation(lease, exitFailure('EXIT_OPERATION_FAILED'))
    }
  }

  function prepareExit(attemptId: string): Promise<ExitAttemptResult> {
    if (!validExitAttemptId(attemptId)) {
      return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
    }
    if (retiredExitAttemptIds.has(attemptId)) {
      return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
    }
    if (exitLease) {
      return exitLease.attemptId === attemptId
        ? exitLease.preparePromise
        : Promise.resolve(exitFailure('EXIT_ATTEMPT_BUSY'))
    }

    if (retryExitSave) {
      saver.retryFailed(String(resourceRef.resourceId))
      retryExitSave = false
    }
    let resolvePrepare!: (result: ExitAttemptResult) => void
    const preparePromise = new Promise<ExitAttemptResult>((resolve) => {
      resolvePrepare = resolve
    })
    const lease: ExitLease = {
      attemptId,
      phase: 'preparing',
      preparePromise,
    }
    exitLease = lease
    void runExitPreparation(lease).then(
      resolvePrepare,
      () => resolvePrepare(finishExitPreparation(lease, exitFailure('EXIT_OPERATION_FAILED')))
    )
    return preparePromise
  }

  function abortExit(attemptId: string): ExitAttemptResult {
    if (!validExitAttemptId(attemptId)) return exitFailure('INVALID_EXIT_ATTEMPT')
    if (!exitLease || exitLease.attemptId !== attemptId) {
      return exitFailure('STALE_EXIT_ATTEMPT')
    }
    if (exitLease.phase === 'committing') return exitFailure('EXIT_COMMIT_IN_PROGRESS')

    const lease = exitLease
    exitLease = null
    retiredExitAttemptIds.add(lease.attemptId)
    return { ok: true }
  }

  async function runExitCommit(lease: ExitLease): Promise<ExitAttemptResult> {
    try {
      const result = await chainResource(() => closeInternal())
      return result.ok ? { ok: true } : exitFailure(result.code || 'SAVE_FAILED')
    } catch {
      return exitFailure('EXIT_COMMIT_FAILED')
    } finally {
      if (exitLease === lease) {
        exitLease = null
        retiredExitAttemptIds.add(lease.attemptId)
      }
    }
  }

  function commitExit(attemptId: string): Promise<ExitAttemptResult> {
    if (!validExitAttemptId(attemptId)) {
      return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
    }
    if (!exitLease || exitLease.attemptId !== attemptId) {
      return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
    }
    const lease = exitLease
    if (lease.phase === 'preparing') {
      return Promise.resolve(exitFailure('EXIT_NOT_PREPARED'))
    }
    if (lease.phase === 'committing') {
      return lease.commitPromise || Promise.resolve(exitFailure('EXIT_COMMIT_FAILED'))
    }

    let resolveCommit!: (result: ExitAttemptResult) => void
    const commitPromise = new Promise<ExitAttemptResult>((resolve) => {
      resolveCommit = resolve
    })
    lease.phase = 'committing'
    lease.commitPromise = commitPromise
    void runExitCommit(lease).then(
      resolveCommit,
      () => resolveCommit(exitFailure('EXIT_COMMIT_FAILED'))
    )
    return commitPromise
  }

  /** 测试辅助：当前恢复 token（断言用） */
  function _getRecoveryToken(): string | null {
    return recoveryToken.value
  }

  return {
    // 状态
    sessionId,
    cursorId,
    generation,
    pageText,
    loading,
    error,
    encoding,
    detected,
    confidence,
    candidates,
    progress,
    pageIndex,
    canGoPrevious,
    canGoNext,
    fileChanged,
    recoveryToken,
    // 动作
    open,
    close,
    switchResource,
    nextPage,
    previousPage,
    jumpToPercent,
    search,
    jumpToMatch,
    getPageStartAnchor: () => pageStarts[currentPageIdx]?.anchorId,
    getResourceRef: () => ({ ...resourceRef }),
    showChapterFileChange: (result: { code?: string; recoveryToken?: string }) => {
      if (!exitLease && (result.code === 'FILE_CHANGED' || result.code === 'SESSION_STALE')) handleReadError(result)
    },
    restartFromBeginning,
    changeEncoding,
    recoverFromFileChange,
    flushProgress,
    prepareExit,
    abortExit,
    commitExit,
    saver,
    // 测试辅助
    _getRecoveryToken,
  }
}

export type UseTextReading = ReturnType<typeof useTextReading>
