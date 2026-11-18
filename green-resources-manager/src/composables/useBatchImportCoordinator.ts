/**
 * v7 — cleanup 异常安全、onImported 异常、confirm 输入约束、failOperation 统一退出。
 *
 * - makeCO: run 开始即置 called，保存局部 callback 后清空，try/catch 执行。
 * - dispOp: 保证即使 cleanup 异常，waiter 仍取消、锁仍释放。
 * - confirm: 捕获局部 const op = currentOp，仅清理该 op。
 * - onImported 抛错: 保留摘要、稳定通知、cleanup 在 finally。
 * - confirm 输入: scanError 空 / rootPath 非空 / candidates 非空 / 选择非空且都在本次扫描内。
 * - 导航: await Promise.resolve(navigateTo(pid))，统一 failOperation。
 */
import { reactive } from 'vue'
import {
  executeBatchImport, getScanStrategy, normalizePathForComparison,
  type BatchImportDependencies, type ResourceClassDescriptor,
} from '../services/BatchImportService'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import type { ImportCandidate, BatchImportSummary, BatchImportRequest, GroupDraft, ConfirmDraftGroup, ConfirmDraftRole, GroupCommitResult, ConfirmDraftMember, ImportWarning } from '../types/batch-import'
import type { GroupCandidateData } from '../types/MediaGroup'

// ---- types ----
export type CoordinatorPhase =
  | 'idle' | 'selecting-target' | 'navigating-to-target'
  | 'scanning' | 'selecting-candidates' | 'importing' | 'summary'

export interface CoordinatorState {
  visible: boolean; phase: CoordinatorPhase; operationId: number; targetPageId: string
  availablePages: Array<{ id: string; name: string; icon: string; resourceTypes: string[] }>
  candidates: ImportCandidate[]; rootPath: string; loading: boolean; warnings: ImportWarning[]
  showSummary: boolean; summary: BatchImportSummary | null
  targetFolderContext: { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null
  mgPageId: string; scanError: string; importError: string
  sourceToken: string; groupDraft: GroupDraft | null; groupCommit: GroupCommitResult | null
  groupingEnabled: boolean; draftConfirm: ConfirmDraftGroup[]; groupingError: string
}

export interface ResourcePageImportContext {
  pageId: string; resourceType: string
  existingItems: { value: any[] }; saveData: () => Promise<void>
  notify: { toast: (t: string, title: string, msg: string) => void }
  targetFolderContext?: { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null
  mgPageId?: string
  onImported?: (s: BatchImportSummary) => Promise<void>
  onCleanup?: () => void
}

// ---- operation ----
interface ActiveOp {
  opId: number; pageId: string; resourceType: string
  context: ResourcePageImportContext | null
  /** v10：操作级不可变目标快照（含 folderTags 数组深拷贝）。confirm 只从该快照读目标归属。 */
  targetContext: { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null
  cleanupOnce: { count: number; run(): void }
}

/** 深拷贝 targetFolderContext（folderTags 数组复制），使操作目标不受后续外部修改影响。 */
function snapshotTargetContext(
  tfc?: { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null,
): { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null {
  if (!tfc) return null
  return {
    targetFolderId: tfc.targetFolderId,
    syncFolderTags: tfc.syncFolderTags,
    folderTags: Array.isArray(tfc.folderTags) ? [...tfc.folderTags] : [],
  }
}

/**
 * v11：从调用方 commonTags + 操作级不可变目标快照生成最终 effectiveTags。
 * - 先规范化调用方标签；
 * - 仅当 op.targetContext.syncFolderTags === true 时合并 op.targetContext.folderTags；
 * - trim、去空值、NFC 规范化；
 * - 按规范化值稳定去重（保持首次出现顺序）。
 */
function buildEffectiveTags(
  userTags: string[],
  target?: { syncFolderTags?: boolean; folderTags?: string[] } | null,
): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const push = (tag: unknown) => {
    if (typeof tag !== 'string') return
    const norm = tag.trim().normalize('NFC')
    if (norm === '') return
    if (seen.has(norm)) return
    seen.add(norm)
    result.push(norm)
  }
  for (const t of userTags) push(t)
  if (target?.syncFolderTags === true && Array.isArray(target.folderTags)) {
    for (const t of target.folderTags) push(t)
  }
  return result
}

/** 异常安全的 once cleanup：run 开始即标记 called，保存局部 callback 后立即清空，try/catch 执行。 */
function makeCO(fn: (() => void) | null) {
  let called = false
  let callback: (() => void) | null = fn
  return {
    count: 0,
    run() {
      if (called) return
      called = true
      const cb = callback
      callback = null
      if (!cb) return
      this.count += 1
      try {
        cb()
      } catch (e) {
        // 脱敏：不打印原始 message/堆栈，只记录类型
        console.warn('[coordinator] cleanup callback failed:', typeof e === 'object' ? 'error' : 'unknown')
      }
    },
  }
}

// ---- whitelist ----
const PRTM: Record<string, string[]> = {
  games: ['Game'], software: ['Software'], images: ['Image', 'Manga'],
  'single-image': ['SingleImage'], videos: ['Video'], 'anime-series': ['Anime'],
  novels: ['Novel'], websites: ['Website'], audio: ['Audio', 'AudioFolder'], other: ['Other'],
}
function gvrt(pid: string): string[] { return PRTM[pid] || [] }
function vpr(pid: string, rt: string): boolean {
  const v = gvrt(pid); if (!v.length) return false
  return v.some(r => r === rt || resolveRCM(r)?.resourceTypeValue === rt)
}

// ---- helpers ----
function es(): CoordinatorState {
  return {
    visible: false, phase: 'idle', operationId: 0, targetPageId: '',
    availablePages: [], candidates: [], rootPath: '',
    loading: false, showSummary: false, summary: null,
    targetFolderContext: null, mgPageId: '', scanError: '', importError: '',
    sourceToken: '', groupDraft: null, groupCommit: null, warnings: [],
    groupingEnabled: false, draftConfirm: [], groupingError: '',
  }
}
function resolveRCM(rt: string) {
  if (PRODUCTION_RESOURCE_CLASS_MAP[rt]) return PRODUCTION_RESOURCE_CLASS_MAP[rt]
  const c = rt.charAt(0).toUpperCase() + rt.slice(1)
  return PRODUCTION_RESOURCE_CLASS_MAP[c] || undefined
}
/** 受信批量导入专用 IPC 子集（来自全局 Window.electronAPI，不引入 any）。 */
type ElectronImportIpc = Pick<
  NonNullable<typeof window.electronAPI>,
  | 'importSelectFolderSource' | 'importScanFolderSource' | 'importSelectFileSource' | 'importBuildFileCandidate'
  | 'mediaGroupStartDraftScanFromImportSource' | 'mediaGroupCommitDraft' | 'mediaGroupRevokeDraft'
  | 'importSourceRelease' | 'selectFolder' | 'scanImportCandidates' | 'createStorageBinding'
>
function getIpc(): ElectronImportIpc | null {
  if (typeof window === 'undefined') return null
  return window.electronAPI ?? null
}
function isEl() { return !!getIpc() }
function bd(ctx: ResourcePageImportContext): BatchImportDependencies {
  return {
    resourceClassMap: PRODUCTION_RESOURCE_CLASS_MAP,
    getExistingItems: () => ctx.existingItems.value,
    createStorageBinding: async (p: string) => {
      const ipc = getIpc()
      if (!ipc?.createStorageBinding) return { success: false, error: { code: 'NA', message: '' } }
      return ipc.createStorageBinding(p)
    },
    isElectron: isEl(),
  }
}


/** 由 (pageId, resourceType) 推导 12 规范 ResourceClass 名（用于受信源选择）。 */
function canonicalClassFor(pid: string, rt: string): string {
  const allowed = gvrt(pid) || []
  if (allowed.includes(rt)) return rt
  for (const cls of allowed) {
    const dd = resolveRCM(cls)
    if (dd && dd.resourceTypeValue === rt) return cls
  }
  return allowed[0] || rt
}

/**
 * 选择文件夹源并扫描。优先受信 sourceToken IPC（唯一授权依据）；
 * 旧环境/测试而新 IPC 缺失时回退 selectFolder + scanImportCandidates，保持既有回归可用。
 */
interface FolderScanOutcome {
  cancelled?: boolean
  ok: boolean
  sourceToken: string
  rootPath: string
  candidates: ImportCandidate[]
  warnings: ImportWarning[]
  scanError: string
}

function cancelledFolderScan(): FolderScanOutcome {
  return { ok: false, cancelled: true, sourceToken: '', rootPath: '', candidates: [], warnings: [], scanError: '' }
}

async function releaseLateFolderSource(a: ElectronImportIpc, sourceToken: string): Promise<void> {
  if (!sourceToken || typeof a.importSourceRelease !== 'function') return
  try {
    await a.importSourceRelease({ sourceToken })
  } catch {
    // 取消后的迟到来源只做一次尽力释放；不让清理失败触碰后续操作。
  }
}

async function chooseAndScanFolder(
  a: ElectronImportIpc,
  pageId: string,
  resourceType: string,
  desc: ResourceClassDescriptor,
  isOperationCurrent: () => boolean,
): Promise<FolderScanOutcome> {
  const useTrusted = !!(a && typeof a.importSelectFolderSource === 'function' && typeof a.importScanFolderSource === 'function')
  const canonicalClass = canonicalClassFor(pageId, resourceType)
  if (useTrusted) {
    const sel = await a.importSelectFolderSource({ pageId, pageResourceType: canonicalClass })
    if (!isOperationCurrent()) {
      if (sel?.success) await releaseLateFolderSource(a, sel.sourceToken)
      return cancelledFolderScan()
    }
    if (sel && sel.success) {
      let sr: Awaited<ReturnType<ElectronImportIpc['importScanFolderSource']>>
      try {
        sr = await a.importScanFolderSource({ sourceToken: sel.sourceToken })
      } catch (error) {
        if (!isOperationCurrent()) {
          await releaseLateFolderSource(a, sel.sourceToken)
          return cancelledFolderScan()
        }
        throw error
      }
      if (!isOperationCurrent()) {
        await releaseLateFolderSource(a, sel.sourceToken)
        return cancelledFolderScan()
      }
      if (sr && sr.success) return { ok: true, sourceToken: sel.sourceToken, rootPath: sel.displayPath || '', candidates: sr.candidates || [], warnings: sr.warnings || [], scanError: '' }
      if (sr && 'code' in sr && sr.code === 'SOURCE_TOKEN_CAPACITY_EXCEEDED') {
        return { ok: false, sourceToken: sel.sourceToken, rootPath: sel.displayPath || '', candidates: [], warnings: [], scanError: '当前打开的导入流程过多，请关闭其他导入流程后重试' }
      }
      return { ok: false, sourceToken: sel.sourceToken, rootPath: sel.displayPath || '', candidates: [], warnings: [], scanError: '扫描失败，请检查文件夹后重试' }
    }
    if (sel && 'code' in sel && sel.code === 'CANCELLED') return cancelledFolderScan()
    if (sel && 'code' in sel && sel.code === 'SOURCE_TOKEN_CAPACITY_EXCEEDED') {
      return { ok: false, sourceToken: '', rootPath: '', candidates: [], warnings: [], scanError: '当前打开的导入流程过多，请关闭其他导入流程后重试' }
    }
    return { ok: false, sourceToken: '', rootPath: '', candidates: [], warnings: [], scanError: '扫描失败，请检查文件夹后重试' }
  }
  const fr = await a.selectFolder()
  if (!isOperationCurrent()) return cancelledFolderScan()
  if (!fr.success && (!fr.error || fr.error === '未选择文件夹')) return cancelledFolderScan()
  if (!fr.success || !fr.path) return { ok: false, sourceToken: '', rootPath: '', candidates: [], warnings: [], scanError: '扫描失败，请检查文件夹后重试' }
  const { strategy, extensions } = getScanStrategy(desc.resourceClass, resourceType)
  const sr = await a.scanImportCandidates({ rootDir: fr.path, strategy, extensions, recursive: true })
  if (!isOperationCurrent()) return cancelledFolderScan()
  if (sr && sr.success) return { ok: true, sourceToken: '', rootPath: fr.path, candidates: sr.candidates || [], warnings: sr.warnings || [], scanError: '' }
  return { ok: false, sourceToken: '', rootPath: fr.path, candidates: [], warnings: [], scanError: '扫描失败，请检查文件夹后重试' }
}

/** 受信分组草稿扫描结果（结构化联合；不吞掉容量等错误）。 */
export type GroupDraftScanResult =
  | { ok: true; groupDraft: GroupDraft }
  | { ok: false; code: string; message: string }

/**
 * 仅 Video 页面 + 文件夹源时尝试媒体组草稿扫描，返回结构化结果。
 * - DRAFT_SESSION_CAPACITY_EXCEEDED / SOURCE_TOKEN_CAPACITY_EXCEEDED → 稳定容量提示；
 * - 其余失败 → 分组扫描失败（不阻塞普通 T1）。
 */
async function startGroupDraftScan(
  a: ElectronImportIpc, sourceToken: string, pageId: string, resourceType: string,
): Promise<GroupDraftScanResult> {
  if (!sourceToken) return { ok: false, code: 'NO_SOURCE_TOKEN', message: '' }
  if (!a || typeof a.mediaGroupStartDraftScanFromImportSource !== 'function') return { ok: false, code: 'IPC_UNAVAILABLE', message: '' }
  const canonical = canonicalClassFor(pageId, resourceType)
  if (canonical !== 'Video') return { ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }
  try {
    const r = await a.mediaGroupStartDraftScanFromImportSource({ sourceToken })
    if (r && r.ok && r.data && r.data.draftSessionToken) {
      return { ok: true, groupDraft: { draftSessionToken: r.data.draftSessionToken, sourceOpId: r.data.sourceOpId ?? null, groups: r.data.groups || [] } }
    }
    if (r && 'code' in r && r.code === 'DRAFT_SESSION_CAPACITY_EXCEEDED') {
      return { ok: false, code: 'DRAFT_SESSION_CAPACITY_EXCEEDED', message: '当前导入会话过多，请关闭其他导入流程后重试' }
    }
    if (r && 'code' in r && r.code === 'SOURCE_TOKEN_CAPACITY_EXCEEDED') {
      return { ok: false, code: 'SOURCE_TOKEN_CAPACITY_EXCEEDED', message: '当前打开的导入流程过多，请关闭其他导入流程后重试' }
    }
    const failCode = r && 'code' in r && r.code ? r.code : 'GROUPING_SCAN_FAILED'
    const failMsg = r && 'message' in r && r.message ? r.message : '分组扫描失败'
    return { ok: false, code: failCode, message: failMsg }
  } catch {
    return { ok: false, code: 'GROUPING_SCAN_FAILED', message: '分组扫描失败' }
  }
}
let singleton: ReturnType<typeof create> | null = null

type WaiterEntry = {
  resolve: (c: ResourcePageImportContext) => void; reject: (e: Error) => void
  opId: number; timer: ReturnType<typeof setTimeout>; settled: boolean
}

function create() {
  const state = reactive<CoordinatorState>(es())
  let active = false; let cfLocked = false; let importing = false; let opIdC = 0
  let currentOp: ActiveOp | null = null
  const reg = new Map<string, ResourcePageImportContext>()
  const waiters = new Map<string, WaiterEntry[]>()
  let gN: { toast: (t: string, title: string, msg: string) => void } | null = null

  function ownsCurrentOperation(op: ActiveOp): boolean {
    return active && currentOp === op && state.operationId === op.opId
  }

  function nop() { opIdC += 1; state.operationId = opIdC; return opIdC }

  function cancelW(opId?: number) {
    for (const [, list] of waiters) {
      for (const w of list) {
        if ((opId === undefined || w.opId === opId) && !w.settled) {
          w.settled = true; clearTimeout(w.timer); w.reject(new Error('cancelled'))
        }
      }
    }
    for (const [k, list] of [...waiters]) {
      const r = list.filter(w => !w.settled)
      if (r.length === 0) waiters.delete(k); else waiters.set(k, r)
    }
  }

  /** 释放操作：cleanup（异常安全）+ 取消 waiter + 释放锁 + 重置状态。 */
  function dispOp(op: ActiveOp | null, opts?: { resetState?: boolean }) {
    if (op) {
      try { op.cleanupOnce.run() } catch { /* run() 内部已捕获，此处兜底 */ }
      cancelW(op.opId)
    }
    active = false; cfLocked = false; importing = false; currentOp = null
    if (opts?.resetState !== false) Object.assign(state, es())
  }

  /** 统一失败退出：通知 + 完整释放 + 重置状态。 */
  function failOperation(op: ActiveOp | null, message: string, notifyMsg: string) {
    state.importError = message
    if (gN) gN.toast('error', '导入失败', notifyMsg)
    dispOp(op)
  }

  // ---- registry ----
  function registerPageContext(pageId: string, ctx: ResourcePageImportContext): () => void {
    if (ctx.pageId !== pageId) return () => {}
    if (!vpr(pageId, ctx.resourceType)) return () => {}
    reg.set(pageId, ctx)
    const list = waiters.get(pageId)
    if (list) {
      for (const w of list) {
        if (!w.settled && w.opId === state.operationId && ctx.pageId === pageId && vpr(pageId, ctx.resourceType)) {
          w.settled = true; clearTimeout(w.timer); w.resolve(ctx)
        }
      }
      const r = list.filter(w => !w.settled)
      if (r.length === 0) waiters.delete(pageId); else waiters.set(pageId, r)
    }
    return () => { if (reg.get(pageId) === ctx) reg.delete(pageId) }
  }

  function waitForPC(pageId: string, opId: number, ms = 15000): Promise<ResourcePageImportContext> {
    const ex = reg.get(pageId)
    if (ex && ex.pageId === pageId && vpr(pageId, ex.resourceType)) return Promise.resolve(ex)
    return new Promise<ResourcePageImportContext>((resolve, reject) => {
      const timer = setTimeout(() => {
        const l = waiters.get(pageId)
        if (l) {
          const e = l.find(x => x === entry)
          if (e && !e.settled) { e.settled = true; e.reject(new Error('timeout')) }
        }
      }, ms)
      const entry: WaiterEntry = { resolve, reject, opId, timer, settled: false }
      if (!waiters.has(pageId)) waiters.set(pageId, [])
      waiters.get(pageId)!.push(entry)
    })
  }

  // ==== public API ====
  function setGN(n: typeof gN) { gN = n }

  async function openForRP(ctx: ResourcePageImportContext): Promise<boolean> {
    if (active) { ctx.notify.toast('warning', '操作忙', '当前有导入操作正在进行'); return false }
    const ipc = getIpc()
    if (!isEl() || !ipc) { ctx.notify.toast('error', '操作失败', '当前环境不支持'); return false }
    if (!vpr(ctx.pageId, ctx.resourceType)) {
      ctx.notify.toast('error', '导入失败', `不支持: ${ctx.pageId}/${ctx.resourceType}`); return false
    }
    const desc = resolveRCM(ctx.resourceType)!
    active = true
    const o = nop()
    const co = makeCO(() => ctx.onCleanup?.())
    // v10：操作开始时复制目标上下文为不可变快照
    const targetContext = snapshotTargetContext(ctx.targetFolderContext)
    const op: ActiveOp = { opId: o, pageId: ctx.pageId, resourceType: ctx.resourceType, context: ctx, targetContext, cleanupOnce: co }
    currentOp = op
    const isOperationCurrent = () => ownsCurrentOperation(op)

    state.visible = true; state.phase = 'scanning'; state.loading = true; state.scanError = ''
    state.candidates = []; state.rootPath = ''
    state.targetPageId = ctx.pageId; state.targetFolderContext = ctx.targetFolderContext || null
    state.mgPageId = ctx.mgPageId || ctx.pageId; state.showSummary = false; state.summary = null

    try {
      const sc = await chooseAndScanFolder(ipc, ctx.pageId, ctx.resourceType, desc, isOperationCurrent)
      if (!isOperationCurrent()) return false
      if (sc.cancelled) { dispOp(op); return false }
      if (!sc.ok) {
        state.scanError = sc.scanError || '扫描失败，请检查文件夹后重试'
        state.sourceToken = sc.sourceToken; state.groupDraft = null
        state.loading = false; state.phase = 'selecting-candidates'
        return false
      }
      state.candidates = sc.candidates; state.rootPath = sc.rootPath; state.sourceToken = sc.sourceToken; state.warnings = sc.warnings
      const gd = await startGroupDraftScan(ipc, sc.sourceToken, ctx.pageId, ctx.resourceType)
      if (!isOperationCurrent()) return false
      if (gd.ok) {
        state.groupDraft = gd.groupDraft; state.groupingEnabled = false; state.draftConfirm = []; state.groupingError = ''
      } else {
        state.groupDraft = null; state.groupingEnabled = false; state.draftConfirm = []; state.groupingError = 'message' in gd ? gd.message : ''
      }
      state.loading = false; state.phase = 'selecting-candidates'
      return true
    } catch {
      if (!isOperationCurrent()) return false
      state.scanError = '扫描发生异常'; state.loading = false; state.phase = 'selecting-candidates'; return false
    }
  }

  async function openFromG(
    pages: Array<{ id: string; name: string; icon: string; resourceTypes: string[] }>
  ): Promise<boolean> {
    if (active) return false
    active = true; nop(); currentOp = null
    state.visible = true; state.phase = 'selecting-target'
    state.availablePages = pages.filter(p => {
      const rt = p.resourceTypes?.[0]
      return rt && vpr(p.id, rt) && resolveRCM(rt)
    })
    state.targetPageId = ''; state.candidates = []; state.rootPath = ''
    state.loading = false; state.showSummary = false; state.summary = null
    state.targetFolderContext = null; state.mgPageId = ''; state.scanError = ''; state.importError = ''
    return true
  }

  async function onTPS(opts: { pageId: string; navigateTo: (id: string) => void | Promise<void> }): Promise<boolean> {
    const pid = opts.pageId; const o = state.operationId
    const auth = state.availablePages.find(p => p.id === pid)
    if (!auth) { state.importError = '选择的页面无效'; dispOp(currentOp); return false }
    if (!vpr(auth.id, auth.resourceTypes?.[0] || '')) { failOperation(null, '页面资源类型不匹配', '页面资源类型不匹配'); return false }
    const rt = auth.resourceTypes?.[0]!

    state.targetPageId = pid; state.mgPageId = pid
    state.phase = 'navigating-to-target'; state.loading = true

    const co = makeCO(null)
    const op: ActiveOp = { opId: o, pageId: pid, resourceType: rt, context: null, targetContext: null, cleanupOnce: co }
    currentOp = op
    const isOperationCurrent = () => ownsCurrentOperation(op)

    // 受保护的导航：统一 await Promise.resolve（同步 throw / 异步 reject 都覆盖）
    try {
      await Promise.resolve(opts.navigateTo(pid))
    } catch {
      if (!isOperationCurrent()) return false
      failOperation(op, '导航到目标页面失败', '导航到目标页面失败')
      return false
    }
    if (!isOperationCurrent()) return false

    // 等待 context
    let ctx: ResourcePageImportContext | null = null
    try {
      ctx = await waitForPC(pid, o, 15000)
      if (!isOperationCurrent()) return false
      if (ctx.pageId !== pid) { failOperation(op, '注册上下文 pageId 不匹配', '注册上下文 pageId 不匹配'); return false }
      if (!vpr(pid, ctx.resourceType)) { failOperation(op, '注册上下文 resourceType 不匹配', '注册上下文 resourceType 不匹配'); return false }
      op.cleanupOnce = makeCO(() => ctx.onCleanup?.())
      op.context = ctx
      // v10：注册 context 解析后，将其 targetFolderContext 复制为操作级不可变快照
      op.targetContext = snapshotTargetContext(ctx.targetFolderContext)
    } catch {
      if (!isOperationCurrent()) return false
      failOperation(op, '等待目标页面就绪超时', '等待目标页面就绪超时')
      return false
    }

    // 扫描
    const ipc = getIpc()
    if (!isEl() || !ipc) { failOperation(op, '当前环境不支持', '当前环境不支持'); return false }
    const desc = resolveRCM(rt)!
    if (!desc) { failOperation(op, '不支持的资源类型', '不支持的资源类型'); return false }
    state.phase = 'scanning'; state.loading = true; state.scanError = ''
    try {
      const sc = await chooseAndScanFolder(ipc, pid, rt, desc, isOperationCurrent)
      if (!isOperationCurrent()) return false
      if (sc.cancelled) { dispOp(op); return false }
      if (!sc.ok) {
        state.scanError = sc.scanError || '扫描失败，请检查文件夹后重试'
        state.sourceToken = sc.sourceToken; state.groupDraft = null
        state.loading = false; state.phase = 'selecting-candidates'
        return false
      }
      state.candidates = sc.candidates; state.rootPath = sc.rootPath; state.sourceToken = sc.sourceToken; state.warnings = sc.warnings
      const gd = await startGroupDraftScan(ipc, sc.sourceToken, pid, rt)
      if (!isOperationCurrent()) return false
      if (gd.ok) {
        state.groupDraft = gd.groupDraft; state.groupingEnabled = false; state.draftConfirm = []; state.groupingError = ''
      } else {
        state.groupDraft = null; state.groupingEnabled = false; state.draftConfirm = []; state.groupingError = 'message' in gd ? gd.message : ''
      }
      state.loading = false; state.phase = 'selecting-candidates'
      return true
    } catch {
      if (!isOperationCurrent()) return false
      state.scanError = '扫描发生异常'; state.loading = false; state.phase = 'selecting-candidates'; return false
    }
  }

  /** strict confirm：仅 currentOp.context；输入校验 + 候选身份校验 + 权威候选解析。 */
  async function confirm(
    sc: ImportCandidate[], ct: string[]
  ): Promise<BatchImportSummary | null> {
    if (cfLocked) return null
    if (!currentOp) return null
    if (!currentOp.context) return null
    if (currentOp.opId !== state.operationId) return null
    if (state.phase !== 'selecting-candidates') return null
    if (importing) return null
    // v7 输入约束
    if (state.scanError) return null
    if (!state.rootPath) return null
    if (!state.candidates || state.candidates.length === 0) return null
    if (!sc || sc.length === 0) return null

    // v8：建立权威候选映射（规范化路径 → 扫描候选对象），不信任调用者字段
    const authByPath = new Map<string, ImportCandidate>()
    for (const c of state.candidates) {
      if (c && c.absolutePath) authByPath.set(normalizePathForComparison(c.absolutePath), c)
    }
    if (authByPath.size === 0) return null

    // selectedCandidates 只用于选择身份；解析为权威对象并去重
    const resolved: ImportCandidate[] = []
    const seenPaths = new Set<string>()
    for (const sel of sc) {
      if (!sel || !sel.absolutePath) return null
      const key = normalizePathForComparison(sel.absolutePath)
      const auth = authByPath.get(key)
      if (!auth) return null // 扫描外路径拒绝
      if (seenPaths.has(key)) continue // 重复选择安全去重
      seenPaths.add(key)
      resolved.push(auth) // 使用权威扫描对象，忽略调用者 name/kind/extension/relativePath
    }
    if (resolved.length === 0) return null

    // 捕获局部 op，后续只清理该 op（避免异步结束时 currentOp 变化）
    const op = currentOp
    cfLocked = true
    const ctx = op.context
    const o = state.operationId
    importing = true
    state.phase = 'importing'; state.loading = true; state.importError = ''

    // v10：最终保存归属只读操作级不可变快照（不读可变的 state.targetFolderContext）
    const cfId = op.targetContext?.targetFolderId || undefined
    const cfST = op.targetContext?.syncFolderTags || false

    // v11：最终标签由 coordinator 从调用方 commonTags + 私有快照生成（权威合并，稳定去重）
    const effectiveTags = buildEffectiveTags(ct, op.targetContext)

    try {
      const req: BatchImportRequest = {
        candidates: resolved, commonTags: effectiveTags, rootPath: state.rootPath,
        pageResourceType: ctx.resourceType,
        targetFolderId: cfId, syncFolderTags: cfST,
      }
      const deps = bd(ctx)
      const result = await executeBatchImport(req, deps, ctx.saveData)
      if (state.operationId !== o) return null
      state.summary = result; state.showSummary = true; state.loading = false; state.phase = 'summary'

      // T2 门禁：仅当 T1 确实成功导入至少一个资源（succeeded > 0）时允许尝试 T2。
      // T1 返回全失败摘要（succeeded=0/failed>0）或 T1 真实抛异常（外层 catch）时，mediaGroupCommitDraft 必须为 0 次；
      // 分组选项关闭时无论 T1 结果如何，T2 始终 0 次。用户选择与角色覆盖来自 draftConfirm。
      state.groupCommit = null
      const draftSessionToken = state.groupDraft?.draftSessionToken || ''
      const confirmedDraft = state.draftConfirm
      const groupingOn = state.groupingEnabled && result.succeeded > 0 && !!draftSessionToken && confirmedDraft.length > 0
      if (groupingOn) {
        const ipc = getIpc()
        if (ipc && typeof ipc.mediaGroupCommitDraft === 'function') {
          try {
            const gr = await ipc.mediaGroupCommitDraft({ draftSessionToken, confirmed: confirmedDraft })
            state.groupCommit = gr
            if (!gr.ok) {
              state.importError = '资源分组失败：' + (('message' in gr && gr.message) || '无法完成分组')
            }
          } catch {
            state.groupCommit = { ok: false, code: 'DATABASE_ERROR', message: '资源分组失败', failures: [] }
            state.importError = '资源分组失败'
          }
        }
      }

      // onImported 异常：数据已保存，保留摘要 + 稳定通知 + 错误状态
      if (result.succeeded > 0 && ctx.onImported) {
        try {
          await ctx.onImported(result)
        } catch {
          state.importError = '导入已完成，但页面刷新失败'
          ctx.notify.toast('warning', '导入完成', '导入已完成，但页面刷新失败')
        }
      }
      if (result.succeeded > 0) {
        ctx.notify.toast('success', '导入完成',
          `成功 ${result.succeeded} 个` + (result.duplicate > 0 ? `，重复 ${result.duplicate} 个` : '') +
          (result.skipped > 0 ? `，跳过 ${result.skipped} 个` : '') + (result.failed > 0 ? `，失败 ${result.failed} 个` : ''))
      }
      // success cleanup（finally 统一执行，这里不重复）
      return result
    } catch {
      if (state.operationId !== o) return null
      state.importError = '导入过程中发生错误'; state.loading = false
      ctx.notify.toast('error', '导入失败', '导入过程中发生错误')
      return null
    } finally {
      if (state.operationId === o) {
        cfLocked = false; importing = false
        op.cleanupOnce.run() // 成功/失败/onImported 异常均在此 cleanup 恰一次
      }
    }
  }

  /** 普通 Close/ESC/遮罩：只撤销当前 draft（sender 约束的 media-group-revoke-draft），
   *  不影响同 sender 其他 draft、不级联同 source 其他 draft。 */
  function close() {
    if (importing) return
    const ipc = getIpc()
    const draftToken = state.groupDraft?.draftSessionToken || ''
    if (ipc && typeof ipc.mediaGroupRevokeDraft === 'function' && draftToken) {
      ipc.mediaGroupRevokeDraft({ draftSessionToken: draftToken }).catch(() => {})
    }
    dispOp(currentOp)
  }

  /** Back/重新选择来源/扫描失败重试：先释放旧 source（等待 importSourceRelease），成功后再清理旧 operation。
   *  有 source token 时等待释放结果；释放失败返回可重试错误，不静默创建新 source。
   *  无 source token（旧环境/回退路径）时仅安全释放本地 operation，不发送空 token。 */
  async function releaseSource(): Promise<{ ok: boolean; message?: string }> {
    const ipc = getIpc()
    const src = state.sourceToken
    if (src && ipc && typeof ipc.importSourceRelease === 'function') {
      try {
        const rel = await ipc.importSourceRelease({ sourceToken: src })
        if (rel && rel.ok) {
          dispOp(currentOp)
          return { ok: true }
        }
        // 释放失败：不清空本地状态/旧 source token，保留以便重试；返回脱敏、可重试错误
        return { ok: false, message: '释放旧导入来源失败，请重试' }
      } catch {
        return { ok: false, message: '释放旧导入来源失败，请重试' }
      }
    }
    // 无 source token 或 IPC 不可用：安全释放本地 operation，不发送空 token
    dispOp(currentOp)
    return { ok: true }
  }

  /** 用户切换“识别并分组”；关闭时清空已确认分组（零 T2）。 */
  function setGroupingEnabled(enabled: boolean) {
    state.groupingEnabled = !!enabled && !!state.groupDraft
    if (!enabled) state.draftConfirm = []
  }

  /** 用户确认后的分组选择与角色覆盖；由 BatchImportDialog/GroupingStep 传回。 */
  function setDraftConfirm(confirm: ConfirmDraftGroup[]) {
    state.draftConfirm = Array.isArray(confirm) ? confirm : []
  }

  function __reset() {
    dispOp(currentOp); cancelW(); reg.clear()
    Object.assign(state, es()); opIdC = 0; gN = null
  }

  return {
    state, setGlobalNotify: setGN,
    registerPageContext,
    getRegisteredContext: (id: string) => reg.get(id),
    openForResourcePage: openForRP,
    openFromGlobal: openFromG,
    onTargetPageSelected: onTPS,
    confirm, close, releaseSource,
    setGroupingEnabled, setDraftConfirm,
    __resetForTest: __reset,
  }
}

export function useBatchImportCoordinator() {
  if (!singleton) singleton = create()
  return singleton
}
export function __resetCoordinatorForTest() {
  singleton?.__resetForTest()
  singleton = null
}
