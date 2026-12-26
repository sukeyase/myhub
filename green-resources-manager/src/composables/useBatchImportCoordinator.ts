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
import { effectScope, reactive, watch } from 'vue'
import {
  executeBatchImport, executeSmartBatchImport, getScanStrategy, normalizePathForComparison,
  canonicalSmartImportIdentity, resolveSmartImportTargetPageId,
  summarizeSmartPackageCommit,
  type BatchImportDependencies, type ResourceClassDescriptor, type SmartBatchImportEntry, type SmartBatchImportRequest,
} from '../services/BatchImportService'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import type { ImportCandidate, GroupDraftCommitInput, BatchImportSummary, BatchImportRequest, GroupDraft, ConfirmDraftGroup, ConfirmDraftRole, GroupCommitResult, ConfirmDraftMember, ImportWarning, MixedPackageManifest, MixedPackagePlan, ImportSelectedSourcesResult, SmartPackageCommitInput, SmartPackageCommitResult } from '../types/batch-import'
import type { ImportSelectedSourcesInput } from '../types/batch-import'
import type { GroupCandidateData } from '../types/MediaGroup'
import { chooseImageResourceCover, readImageResourceEntries } from '../utils/imageResourceEntries'
import { applyImportedCategoryMemberships } from '../services/category-import-link'
import { captureLibrarySession, librarySessionKey } from '../services/librarySession'

// ---- types ----
export type CoordinatorPhase =
  | 'idle' | 'selecting-target' | 'navigating-to-target'
  | 'scanning' | 'selecting-candidates' | 'importing' | 'summary'

export interface CoordinatorState {
  visible: boolean; phase: CoordinatorPhase; operationId: number; targetPageId: string
  availablePages: Array<{ id: string; name: string; icon: string; resourceTypes: string[] }>
  candidates: ImportCandidate[]; rootPath: string; loading: boolean; warnings: ImportWarning[]
  legacyCandidates: ImportCandidate[]
  mixedPackageManifest: MixedPackageManifest | null
  mixedPackagingAvailable: boolean
  mixedPackagingEnabled: boolean
  forceSameKindPackaging: boolean
  mixedPackagePlans: MixedPackagePlan[]
  showSummary: boolean; summary: BatchImportSummary | null
  targetFolderContext: { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null
  mgPageId: string; scanError: string; importError: string
  sourceToken: string; groupDraft: GroupDraft | null; groupCommit: GroupCommitResult | null
  groupingEnabled: boolean; groupingAvailable: boolean; groupingScanPending: boolean
  draftConfirm: ConfirmDraftGroup[]; groupingError: string
  smartMode: boolean; defaultCategoryIds: string[]
  /** Read-only UI projection of the active operation policy; null means category policy is still resolving. */
  presentationAllowedResourceTypes: string[] | null
  incremental: boolean; scanDiscovered: number; scanCountsByType: Record<string, number>
  resultCreatorNames: string[]; resultCreatorLinking: boolean; resultCreatorStatus: string
  categoryLinkResult: { ok: boolean; addedCount: number; message?: string } | null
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
  isLibrarySessionCurrent: () => boolean
  context: ResourcePageImportContext | null
  /** v10：操作级不可变目标快照（含 folderTags 数组深拷贝）。confirm 只从该快照读目标归属。 */
  targetContext: { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null
  cleanupOnce: { count: number; run(): void }
  smartMode?: boolean
  smartOptions?: OpenSmartImportOptions
  scanProof?: string
  resultCreatorPaths?: Map<string, Set<string>>
  categoryId?: string
  allowedResourceTypes?: string[]
  categoryPolicies?: Map<string, string[]>
  categoryPoliciesPromise?: Promise<Map<string, string[]>>
  onImported?: (s: BatchImportSummary) => Promise<void>
}

export interface OpenSmartImportOptions {
  source: ImportSelectedSourcesInput['source']
  recentRootId?: string
  fromGlobalChooser?: boolean
  fixedTarget?: { pageId: string; resourceType: string }
  paths?: string[]
  target?: ResourcePageImportContext
  categoryId?: string
  /** Frozen canonical identities for the target custom category; [] means unrestricted. */
  allowedResourceTypes?: string[]
  onImported?: (s: BatchImportSummary) => Promise<void>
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
    availablePages: [], candidates: [], rootPath: '', legacyCandidates: [],
    mixedPackageManifest: null, mixedPackagingAvailable: false, mixedPackagingEnabled: false,
    forceSameKindPackaging: false, mixedPackagePlans: [],
    loading: false, showSummary: false, summary: null,
    targetFolderContext: null, mgPageId: '', scanError: '', importError: '',
    sourceToken: '', groupDraft: null, groupCommit: null, warnings: [],
    groupingEnabled: false, groupingAvailable: false, groupingScanPending: false,
    draftConfirm: [], groupingError: '',
    incremental: false, scanDiscovered: 0, scanCountsByType: {},
    resultCreatorNames: [], resultCreatorLinking: false, resultCreatorStatus: '',
    smartMode: false, defaultCategoryIds: [], presentationAllowedResourceTypes: [], categoryLinkResult: null,
  }
}
function resolveRCM(rt: string) {
  if (PRODUCTION_RESOURCE_CLASS_MAP[rt]) return PRODUCTION_RESOURCE_CLASS_MAP[rt]
  const c = rt.charAt(0).toUpperCase() + rt.slice(1)
  return PRODUCTION_RESOURCE_CLASS_MAP[c] || undefined
}

function fallbackPackageDisplayName(creatorName: string, title: string): string {
  const creator = String(creatorName || '').trim()
  const workTitle = String(title || '').trim()
  const fold = (value: string) => value.normalize('NFC').toLocaleLowerCase('en-US').replace(/\s+/gu, '')
  const suggested = creator && workTitle && !fold(workTitle).includes(fold(creator))
    ? `${creator} · ${workTitle}`
    : workTitle
  return Array.from(suggested).slice(0, 240).join('')
}
/** 受信批量导入专用 IPC 子集（来自全局 Window.electronAPI，不引入 any）。 */
type BaseElectronImportIpc = Pick<
  NonNullable<typeof window.electronAPI>,
  | 'importSelectFolderSource' | 'importScanFolderSource' | 'importSelectFileSource' | 'importBuildFileCandidate'
  | 'mediaGroupStartDraftScanFromImportSource' | 'mediaGroupRevokeDraft'
  | 'importSourceRelease' | 'selectFolder' | 'scanImportCandidates' | 'createStorageBinding' | 'createStorageBindingsBatch'
>
type SelectedSourceScanResult =
  | Extract<ImportSelectedSourcesResult, { success: true }>
  | { success: false; code: string; message: string }
type ElectronImportIpc = BaseElectronImportIpc & {
  importScanSelectedSources?: (input: ImportSelectedSourcesInput) => Promise<SelectedSourceScanResult>
  importCancelSelectedScan?: (operationId: number) => Promise<unknown>
  onImportScanProgress?: (listener: (progress: { operationId: number; discovered: number; countsByType?: Record<string, number> }) => void) => () => void
  importDiscardRecentSourceProof?: (scanProof: string) => Promise<unknown>
  importRecordRecentSources?: (scanProof: string, resources: Array<{ resourceType: string; resourceId: string }>) => Promise<unknown>
  mediaGroupCommitDraft?: (input: GroupDraftCommitInput) => Promise<GroupCommitResult>
  mediaGroupCommitSmartPackages?: (input: SmartPackageCommitInput) => Promise<SmartPackageCommitResult>
  sqliteGetPageData?: (pageId: string) => Promise<{ ok: boolean; data?: Array<any>; message?: string }>
  sqliteBatchAddResourcesToPages?: (entries: SmartBatchImportEntry[]) => Promise<{ ok: boolean; count?: number; code?: string; message?: string }>
  categoryList?: () => Promise<{ ok: boolean; data?: { categories?: Array<{ id: string; allowedResourceTypes?: string[] }> }; code?: string; message?: string }>
  categoryMembersApply?: (input: { members: Array<{ resourceType: string; resourceId: string }>; addCategoryIds: string[]; removeCategoryIds: string[] }) => Promise<{ ok: boolean; data?: { addedCount?: number }; code?: string; message?: string }>
  listImageFiles?: (path: string) => Promise<{ success: boolean; files?: string[] }>
  listImageFilesInArchive?: (path: string) => Promise<{ success: boolean; files?: string[] }>
}
function getIpc(): ElectronImportIpc | null {
  if (typeof window === 'undefined') return null
  return window.electronAPI ?? null
}
function isEl() { return !!getIpc() }
function bd(ctx: ResourcePageImportContext): BatchImportDependencies {
  const ipc = getIpc()
  const deps: BatchImportDependencies = {
    resourceClassMap: PRODUCTION_RESOURCE_CLASS_MAP,
    getExistingItems: () => ctx.existingItems.value,
    createStorageBinding: async (p: string) => {
      const ipc = getIpc()
      if (!ipc?.createStorageBinding) return { success: false, error: { code: 'NA', message: '' } }
      return ipc.createStorageBinding(p)
    },
    isElectron: isEl(),
  }
  if (typeof ipc?.createStorageBindingsBatch === 'function') {
    deps.createStorageBindingsBatch = (paths) => ipc.createStorageBindingsBatch(paths)
  }
  return deps
}

function canonicalAllowedTypes(types: unknown): string[] {
  if (!Array.isArray(types)) return []
  return [...new Set(types.map(canonicalSmartImportIdentity).filter((value): value is string => Boolean(value)))].sort()
}

async function readCategoryPolicies(
  ipc: ElectronImportIpc,
  fallback?: { categoryId?: string; allowedResourceTypes?: string[] },
): Promise<Map<string, string[]>> {
  const policies = new Map<string, string[]>()
  if (typeof ipc.categoryList === 'function') {
    try {
      const result = await ipc.categoryList()
      for (const category of result?.ok ? result.data?.categories || [] : []) {
        if (!category || typeof category.id !== 'string' || !category.id.startsWith('custom-')) continue
        if (!Array.isArray(category.allowedResourceTypes)) continue
        policies.set(category.id, canonicalAllowedTypes(category.allowedResourceTypes))
      }
    } catch {
      // Optional category metadata must not block ordinary batch scanning.
    }
  }
  if (fallback?.categoryId && !policies.has(fallback.categoryId) && Array.isArray(fallback.allowedResourceTypes)) {
    policies.set(fallback.categoryId, canonicalAllowedTypes(fallback.allowedResourceTypes))
  }
  return policies
}

function extractPageImportItems(data: Array<any>): Array<{ resourcePath?: string }> {
  const items: Array<{ resourcePath?: string }> = []
  for (const row of data || []) {
    if (!row || typeof row !== 'object') continue
    const resourcePath = row.resourcePath && typeof row.resourcePath === 'object' && 'value' in row.resourcePath
      ? row.resourcePath.value
      : row.resourcePath
    if (typeof resourcePath === 'string' && resourcePath.trim()) items.push({ resourcePath })
  }
  return items
}

async function readExistingPageImportItemsByPage(
  ipc: ElectronImportIpc,
  pageIds: string[],
  fallback?: ResourcePageImportContext | null,
): Promise<Map<string, Array<{ resourcePath?: string }>>> {
  const trustedPageIds = [...new Set(pageIds.filter(pageId => Object.prototype.hasOwnProperty.call(PRTM, pageId)))]
  if (trustedPageIds.length === 0) return new Map()
  if (typeof ipc.sqliteGetPageData === 'function' && trustedPageIds.length > 0) {
    const results = await Promise.all(trustedPageIds.map(pageId => ipc.sqliteGetPageData!(pageId)))
    if (results.some(result => !result?.ok || !Array.isArray(result.data))) throw new Error('DATABASE_ERROR')
    return new Map(trustedPageIds.map((pageId, index) => [pageId, extractPageImportItems(results[index].data || [])]))
  }
  if (fallback && trustedPageIds.length === 1 && fallback.pageId === trustedPageIds[0]) {
    return new Map([[trustedPageIds[0], extractPageImportItems(fallback.existingItems.value || [])]])
  }
  throw new Error('DATABASE_ERROR')
}

function markCandidateDatabaseDuplicates(
  candidates: ImportCandidate[],
  existingItemsByPage: Map<string, Array<{ resourcePath?: string }>>,
  mode: 'page' | 'auto',
  pageId?: string,
): void {
  const existingPathsByPage = new Map<string, Set<string>>()
  for (const [existingPageId, existingItems] of existingItemsByPage) {
    const existingPaths = new Set<string>()
    for (const item of existingItems) {
      if (typeof item.resourcePath === 'string' && item.resourcePath.trim()) {
        existingPaths.add(normalizePathForComparison(item.resourcePath))
      }
    }
    existingPathsByPage.set(existingPageId, existingPaths)
  }
  for (const candidate of candidates) {
    const targetPageId = resolveSmartImportTargetPageId(candidate, mode, pageId)
    candidate.duplicateInDB = Boolean(targetPageId && existingPathsByPage.get(targetPageId)?.has(normalizePathForComparison(candidate.absolutePath)))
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

async function revokeLateGroupDraft(a: ElectronImportIpc, draftSessionToken: string): Promise<void> {
  if (!draftSessionToken || typeof a.mediaGroupRevokeDraft !== 'function') return
  try {
    await a.mediaGroupRevokeDraft({ draftSessionToken })
  } catch {
    // A stale or already released draft must not affect a later import operation.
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

/** Select and scan one or more files under the existing page policy. */
async function chooseAndScanFilesForPage(
  a: ElectronImportIpc,
  pageId: string,
  resourceType: string,
  isOperationCurrent: () => boolean,
): Promise<FolderScanOutcome> {
  if (typeof a.importScanSelectedSources === 'function') {
    const result = await a.importScanSelectedSources({
      source: 'files', mode: 'page', pageId,
      resourceType: canonicalClassFor(pageId, resourceType),
    })
    if (!isOperationCurrent()) {
      const token = (result as any)?.sourceToken
      if ((result as any)?.success && typeof token === 'string') await releaseLateFolderSource(a, token)
      return cancelledFolderScan()
    }
    if (result.success === false && result.code === 'CANCELLED') return cancelledFolderScan()
    if (result.success === false) {
      return { ok: false, sourceToken: '', rootPath: '', candidates: [], warnings: [], scanError: result.message || '扫描失败，请检查来源后重试' }
    }
    const sourceToken = typeof (result as any).sourceToken === 'string' ? (result as any).sourceToken : ''
    return {
      ok: true,
      sourceToken,
      rootPath: result.rootPath,
      candidates: result.candidates || [],
      warnings: result.warnings || [],
      scanError: '',
    }
  }

  if (typeof a.importSelectFileSource !== 'function') {
    return { ok: false, sourceToken: '', rootPath: '', candidates: [], warnings: [], scanError: '当前环境不支持文件选择导入' }
  }
  const selected = await a.importSelectFileSource({ pageId, pageResourceType: canonicalClassFor(pageId, resourceType) })
  if (!isOperationCurrent()) {
    if (selected.success === true) await releaseLateFolderSource(a, selected.sourceToken)
    return cancelledFolderScan()
  }
  if (selected.success === false) {
    if (selected.code === 'CANCELLED') return cancelledFolderScan()
    return { ok: false, sourceToken: '', rootPath: '', candidates: [], warnings: [], scanError: selected.message || '扫描失败' }
  }
  const built = selected.candidate
    ? { success: true as const, candidate: selected.candidate }
    : await a.importBuildFileCandidate({ sourceToken: selected.sourceToken })
  if (!isOperationCurrent()) {
    await releaseLateFolderSource(a, selected.sourceToken)
    return cancelledFolderScan()
  }
  if (built.success === false) {
    return { ok: false, sourceToken: selected.sourceToken, rootPath: selected.displayPath || '', candidates: [], warnings: [], scanError: built.message || '扫描失败' }
  }
  return {
    ok: true,
    sourceToken: selected.sourceToken,
    rootPath: selected.displayPath || built.candidate.absolutePath,
    candidates: [built.candidate],
    warnings: [],
    scanError: '',
  }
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
  const libraryEffects = effectScope(true)
  let active = false; let cfLocked = false; let importing = false; let opIdC = 0
  let currentOp: ActiveOp | null = null
  let sourceReview: { candidates: ImportCandidate[]; key: string } | null = null
  let activeGroupDraftScan: { op: ActiveOp; sourceToken: string; promise: Promise<void> } | null = null
  const reg = new Map<string, ResourcePageImportContext>()
  const waiters = new Map<string, WaiterEntry[]>()
  let gN: { toast: (t: string, title: string, msg: string) => void } | null = null

  function ownsCurrentOperation(op: ActiveOp): boolean {
    return active && currentOp === op && state.operationId === op.opId && op.isLibrarySessionCurrent()
  }

  function clearGroupDraftState() {
    revokeSourceReview()
    activeGroupDraftScan = null
    state.groupDraft = null
    state.groupingEnabled = false
    state.groupingAvailable = false
    state.groupingScanPending = false
    state.draftConfirm = []
    state.groupingError = ''
  }

  function clearMixedPackageState() {
    state.legacyCandidates = []
    state.mixedPackageManifest = null
    state.mixedPackagingAvailable = false
    state.mixedPackagingEnabled = false
    state.forceSameKindPackaging = false
    state.mixedPackagePlans = []
  }

  function packageMemberIds(pkg: MixedPackageManifest['packages'][number]): string[] {
    return [...pkg.members.still, ...pkg.members.gif, ...pkg.members.video]
  }

  function normalizedParent(value: string): string {
    const normalized = normalizePathForComparison(value).replace(/\\/g, '/')
    const lastSeparator = normalized.lastIndexOf('/')
    if (lastSeparator < 0) return ''
    if (lastSeparator === 0) return '/'
    if (lastSeparator === 2 && /^[a-z]:$/i.test(normalized.slice(0, 2))) return normalized.slice(0, 3)
    return normalized.slice(0, lastSeparator)
  }

  function refreshMixedPackageCandidates() {
    revokeSourceReview()
    const manifest = state.mixedPackageManifest
    if (!state.mixedPackagingAvailable || !manifest || (!state.mixedPackagingEnabled && !state.incremental)) {
      state.candidates = state.legacyCandidates.slice()
      return
    }

    const candidateById = new Map<string, ImportCandidate>()
    for (const entry of manifest.candidates) {
      candidateById.set(entry.candidateId, { ...entry.candidate, candidateId: entry.candidateId })
    }
    const eligiblePackages = manifest.packages.filter(pkg => pkg.autoEligible || (state.forceSameKindPackaging && pkg.sameKindEligible))
    const eligibleMemberIds = new Set<string>()
    const representedContainerFolders = new Map<string, Set<'Manga' | 'Anime'>>()
    const enabledPlanIds = new Set(state.mixedPackagePlans.filter(plan => plan.enabled).map(plan => plan.packageId))
    for (const pkg of eligiblePackages) {
      const memberIds = packageMemberIds(pkg)
      const alreadyCovered = state.incremental && pkg.autoEligible && memberIds.length > 0
        && memberIds.every(id => candidateById.get(id)?.duplicateInDB)
      if (!(state.mixedPackagingEnabled && enabledPlanIds.has(pkg.packageId)) && !alreadyCovered) continue
      for (const candidateId of memberIds) {
        eligibleMemberIds.add(candidateId)
      }
      const addRepresentedContainer = (candidateIds: string[], className: 'Manga' | 'Anime') => {
        for (const candidateId of candidateIds) {
          const member = candidateById.get(candidateId)
          if (!member || member.kind !== 'file' || !member.absolutePath) continue
          const folderKey = normalizePathForComparison(normalizedParent(member.absolutePath))
          if (!folderKey) continue
          const classes = representedContainerFolders.get(folderKey) || new Set<'Manga' | 'Anime'>()
          classes.add(className)
          representedContainerFolders.set(folderKey, classes)
        }
      }
      // Suppress only the exact legacy container that the enabled package's
      // selected leaves represent. This covers GIF-only image folders and
      // video folders while leaving unrelated Anime/Manga folders intact.
      addRepresentedContainer([...pkg.members.still, ...pkg.members.gif], 'Manga')
      addRepresentedContainer(pkg.members.video, 'Anime')
    }

    const result: ImportCandidate[] = []
    const seenPaths = new Set<string>()
    const add = (candidate: ImportCandidate) => {
      const key = normalizePathForComparison(candidate.absolutePath)
      if (!key || seenPaths.has(key)) return
      seenPaths.add(key)
      result.push(candidate)
    }
    for (const candidate of state.legacyCandidates) {
      if (candidate.kind === 'folder') {
        const representedClasses = representedContainerFolders.get(normalizePathForComparison(candidate.absolutePath))
        if (candidate.classifiedResourceType === 'Manga' && representedClasses?.has('Manga')) continue
        if (candidate.classifiedResourceType === 'Anime' && representedClasses?.has('Anime')) continue
      }
      add(candidate)
    }
    for (const candidateId of eligibleMemberIds) {
      const candidate = candidateById.get(candidateId)
      if (candidate) add(candidate)
    }
    result.sort((left, right) => left.relativePath.localeCompare(right.relativePath, undefined, { numeric: true }))
    state.candidates = result
  }

  function initializeMixedPackageState(
    manifest: MixedPackageManifest | null,
    legacyCandidates: ImportCandidate[],
    packageCommitAvailable: boolean,
  ) {
    if (manifest) {
      const candidateIdByPath = new Map(manifest.candidates.map(entry => [
        normalizePathForComparison(entry.candidate.absolutePath), entry.candidateId,
      ]))
      state.legacyCandidates = legacyCandidates.map(candidate => {
        const candidateId = candidateIdByPath.get(normalizePathForComparison(candidate.absolutePath))
        if (candidateId) return { ...candidate, candidateId }
        const { candidateId: _untrustedId, ...withoutId } = candidate
        return withoutId
      })
    } else {
      state.legacyCandidates = legacyCandidates.slice()
    }
    state.mixedPackageManifest = manifest
    state.mixedPackagingAvailable = Boolean(manifest && packageCommitAvailable && !currentOp?.pageId)
    state.forceSameKindPackaging = false
    state.mixedPackagingEnabled = Boolean(state.mixedPackagingAvailable && manifest?.packages.some(pkg => pkg.autoEligible))
    const candidateById = new Map((manifest?.candidates || []).map(entry => [entry.candidateId, entry.candidate]))
    state.mixedPackagePlans = (manifest?.packages || []).map(pkg => {
      const hasImportableMember = packageMemberIds(pkg).some(candidateId => !candidateById.get(candidateId)?.duplicateInDB)
      return {
        packageId: pkg.packageId,
        enabled: Boolean(state.mixedPackagingEnabled && pkg.autoEligible && hasImportableMember),
        title: pkg.suggestedTitle,
        creatorName: pkg.suggestedCreator,
        displayName: pkg.suggestedDisplayName || fallbackPackageDisplayName(pkg.suggestedCreator, pkg.suggestedTitle),
        staticMode: pkg.defaultStaticMode,
        createOrLinkCategory: false,
      }
    })
    refreshMixedPackageCandidates()
  }

  function setMixedPackagingEnabled(enabled: boolean) {
    if (!state.mixedPackagingAvailable) return
    state.mixedPackagingEnabled = Boolean(enabled)
    state.importError = ''
    refreshMixedPackageCandidates()
  }

  function setForceSameKindPackaging(enabled: boolean) {
    if (!state.mixedPackagingAvailable || !state.mixedPackagingEnabled) return
    state.forceSameKindPackaging = Boolean(enabled)
    state.importError = ''
    const manifest = state.mixedPackageManifest
    if (manifest) {
      const byId = new Map(manifest.packages.map(pkg => [pkg.packageId, pkg]))
      state.mixedPackagePlans = state.mixedPackagePlans.map(plan => {
        const pkg = byId.get(plan.packageId)
        if (!pkg?.sameKindEligible || pkg.autoEligible) return plan
        return { ...plan, enabled: Boolean(enabled) }
      })
    }
    refreshMixedPackageCandidates()
  }

  function setMixedPackageSelection(packageId: string, enabled: boolean) {
    state.mixedPackagePlans = state.mixedPackagePlans.map(plan => plan.packageId === packageId
      ? { ...plan, enabled: Boolean(enabled) }
      : plan)
    state.importError = ''
    refreshMixedPackageCandidates()
  }

  function updateMixedPackagePlan(packageId: string, patch: Partial<Omit<MixedPackagePlan, 'packageId'>>) {
    const pkg = state.mixedPackageManifest?.packages.find(item => item.packageId === packageId)
    if (!pkg) return
    state.mixedPackagePlans = state.mixedPackagePlans.map(plan => {
      if (plan.packageId !== packageId) return plan
      const next = { ...plan, ...patch }
      if (!pkg.albumEligible) next.staticMode = 'singles'
      if ('creatorName' in patch && (!String(next.creatorName || '').trim() || Array.from(next.creatorName).length > 50)) {
        next.createOrLinkCategory = false
      }
      return next
    })
    state.importError = ''
  }

  function prepareGroupDraftScan(a: ElectronImportIpc, pageId: string, resourceType: string, sourceToken: string) {
    clearGroupDraftState()
    state.groupingAvailable = Boolean(
      sourceToken &&
      canonicalClassFor(pageId, resourceType) === 'Video' &&
      typeof a.mediaGroupStartDraftScanFromImportSource === 'function',
    )
  }

  function groupDraftScanStillCurrent(run: { op: ActiveOp; sourceToken: string }): boolean {
    return ownsCurrentOperation(run.op) &&
      state.phase === 'selecting-candidates' &&
      state.sourceToken === run.sourceToken &&
      state.groupingAvailable &&
      state.groupingEnabled
  }

  function nop() { sourceReview = null; opIdC += 1; state.operationId = opIdC; return opIdC }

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
    active = false; cfLocked = false; importing = false; currentOp = null; activeGroupDraftScan = null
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

  function requestGroupDraftScan(): Promise<void> {
    const op = currentOp
    const sourceToken = state.sourceToken
    const ipc = getIpc()
    if (!op || !ipc || !state.groupingAvailable || !sourceToken) {
      state.groupingEnabled = false
      state.groupingScanPending = false
      return Promise.resolve()
    }
    if (state.groupDraft) return Promise.resolve()

    const existingRun = activeGroupDraftScan
    if (existingRun && existingRun.op === op && existingRun.sourceToken === sourceToken) {
      state.groupingScanPending = true
      return existingRun.promise
    }

    if (typeof ipc.mediaGroupStartDraftScanFromImportSource !== 'function') {
      state.groupingAvailable = false
      state.groupingEnabled = false
      state.groupingScanPending = false
      return Promise.resolve()
    }

    const run: { op: ActiveOp; sourceToken: string; promise: Promise<void> } = {
      op, sourceToken, promise: Promise.resolve(),
    }
    state.groupingScanPending = true
    state.groupingError = ''
    run.promise = Promise.resolve()
      .then(() => startGroupDraftScan(ipc, sourceToken, op.pageId, op.resourceType))
      .then(async (result) => {
        if (!groupDraftScanStillCurrent(run)) {
          if (activeGroupDraftScan === run) activeGroupDraftScan = null
          if (result.ok === true) await revokeLateGroupDraft(ipc, result.groupDraft.draftSessionToken)
          return
        }
        state.groupingScanPending = false
        state.draftConfirm = []
        if (result.ok === true) {
          state.groupDraft = result.groupDraft
          state.groupingError = ''
        } else {
          state.groupDraft = null
          state.groupingError = result.message
        }
      })
      .catch(() => {
        if (!groupDraftScanStillCurrent(run)) return
        state.groupingScanPending = false
        state.groupDraft = null
        state.draftConfirm = []
        state.groupingError = '分组扫描失败'
      })
      .finally(() => {
        if (activeGroupDraftScan === run) activeGroupDraftScan = null
      })
    activeGroupDraftScan = run
    return run.promise
  }

  async function freezeCategoryPolicies(op: ActiveOp): Promise<Map<string, string[]>> {
    if (op.categoryPolicies) return op.categoryPolicies
    if (op.categoryPoliciesPromise) {
      try { op.categoryPolicies = await op.categoryPoliciesPromise } catch { op.categoryPolicies = new Map() }
    }
    if (!op.categoryPolicies) op.categoryPolicies = new Map()
    return op.categoryPolicies
  }

  async function applySelectedCategories(
    op: ActiveOp,
    selectedIds: string[],
    summary: BatchImportSummary,
    candidateByPath: Map<string, ImportCandidate>,
  ): Promise<{ ok: boolean; addedCount: number; message?: string } | null> {
    const categoryIds = [...new Set((selectedIds || []).filter((id): id is string => typeof id === 'string' && id.length > 0))]
    if (categoryIds.length === 0) return null
    const ipc = getIpc()
    if (!ipc || typeof ipc.categoryMembersApply !== 'function') {
      return { ok: false, addedCount: 0, message: '当前环境不支持分类关联' }
    }
    const policies = await freezeCategoryPolicies(op)
    if (!ownsCurrentOperation(op)) return null
    const refs: Array<{ resourceType: string; resourceId: string }> = []
    const seenRefs = new Set<string>()
    for (const item of summary.items) {
      if (item.status !== 'success' || !item.resourceId) continue
      const candidate = candidateByPath.get(normalizePathForComparison(item.absolutePath))
      const rawType = op.smartMode && !op.resourceType
        ? (candidate as (ImportCandidate & { classifiedResourceType?: string }) | undefined)?.classifiedResourceType
        : op.resourceType
      const identity = canonicalSmartImportIdentity(item.resourceType || rawType)
      if (!identity) continue
      const key = `${identity}\u0000${item.resourceId}`
      if (seenRefs.has(key)) continue
      seenRefs.add(key)
      refs.push({ resourceType: identity, resourceId: item.resourceId })
    }
    return applyImportedCategoryMemberships({
      api: input => ownsCurrentOperation(op)
        ? ipc.categoryMembersApply!(input)
        : Promise.resolve({ ok: false, code: 'LIBRARY_SESSION_EXPIRED' }),
      categoryIds,
      members: refs,
      allowedResourceTypesByCategory: policies,
    })
  }

  async function refreshAffectedContexts(op: ActiveOp, summary: BatchImportSummary): Promise<void> {
    const pageIds = new Set<string>()
    if (op.smartMode) {
      for (const item of summary.items) {
        if (item.status !== 'success') continue
        const candidate = state.candidates.find(value => normalizePathForComparison(value.absolutePath) === normalizePathForComparison(item.absolutePath)) as (ImportCandidate & { classifiedResourceType?: string }) | undefined
        if (!candidate) continue
        const pageId = resolveSmartImportTargetPageId(candidate, op.resourceType ? 'page' : 'auto', op.pageId)
        if (pageId) pageIds.add(pageId)
      }
    } else if (op.pageId) {
      pageIds.add(op.pageId)
    }

    const contexts = new Set<ResourcePageImportContext>()
    for (const pageId of pageIds) {
      const context = reg.get(pageId)
      if (context) contexts.add(context)
    }
    if (op.context && pageIds.has(op.context.pageId)) contexts.add(op.context)
    if (contexts.size === 0 && op.context && op.context.onImported) contexts.add(op.context)
    for (const context of contexts) {
      if (!ownsCurrentOperation(op)) return
      if (!context.onImported) continue
      try { await context.onImported(summary) } catch {
        if (!ownsCurrentOperation(op)) return
        state.importError = '导入已完成，但页面刷新失败'
        context.notify.toast('warning', '导入完成', '导入已完成，但页面刷新失败')
      }
    }
    if (op.onImported && ownsCurrentOperation(op)) {
      try { await op.onImported(summary) } catch {
        if (!ownsCurrentOperation(op)) return
        state.importError = '导入已完成，但页面刷新失败'
        ;(op.context?.notify || gN)?.toast('warning', '导入完成', '导入已完成，但页面刷新失败')
      }
    }
  }

  async function refreshSmartPackageContexts(op: ActiveOp, pageIds: string[], summary: BatchImportSummary): Promise<void> {
    const contexts = new Set<ResourcePageImportContext>()
    for (const pageId of pageIds) {
      const context = reg.get(pageId)
      if (context) contexts.add(context)
    }
    if (op.context && pageIds.includes(op.context.pageId)) contexts.add(op.context)
    if (contexts.size === 0 && op.context?.onImported) contexts.add(op.context)
    for (const context of contexts) {
      if (!ownsCurrentOperation(op)) return
      if (!context.onImported) continue
      try { await context.onImported(summary) } catch {
        if (!ownsCurrentOperation(op)) return
        state.importError = '导入已完成，但页面刷新失败'
        context.notify.toast('warning', '导入完成', '导入已完成，但页面刷新失败')
      }
    }
    if (op.onImported && ownsCurrentOperation(op)) {
      try { await op.onImported(summary) } catch {
        if (!ownsCurrentOperation(op)) return
        state.importError = '导入已完成，但页面刷新失败'
        ;(op.context?.notify || gN)?.toast('warning', '导入完成', '导入已完成，但页面刷新失败')
      }
    }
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
    const op: ActiveOp = { opId: o, isLibrarySessionCurrent: captureLibrarySession(), pageId: ctx.pageId, resourceType: ctx.resourceType, context: ctx, targetContext, cleanupOnce: co }
    currentOp = op
    const isOperationCurrent = () => ownsCurrentOperation(op)
    op.categoryPoliciesPromise = readCategoryPolicies(ipc)
    void op.categoryPoliciesPromise.then((policies) => {
      if (isOperationCurrent()) op.categoryPolicies = policies
    })

    state.visible = true; state.phase = 'scanning'; state.loading = true; state.scanError = ''
    state.candidates = []; state.rootPath = ''
    clearMixedPackageState()
    state.sourceToken = ''; clearGroupDraftState()
    state.targetPageId = ctx.pageId; state.targetFolderContext = ctx.targetFolderContext || null
    state.mgPageId = ctx.mgPageId || ctx.pageId; state.showSummary = false; state.summary = null
    state.smartMode = false; state.defaultCategoryIds = []; state.presentationAllowedResourceTypes = []; state.categoryLinkResult = null

    try {
      const sc = await chooseAndScanFolder(ipc, ctx.pageId, ctx.resourceType, desc, isOperationCurrent)
      if (!isOperationCurrent()) return false
      if (sc.cancelled) { dispOp(op); return false }
      if (!sc.ok) {
        state.scanError = sc.scanError || '扫描失败，请检查文件夹后重试'
        state.sourceToken = sc.sourceToken
        prepareGroupDraftScan(ipc, ctx.pageId, ctx.resourceType, '')
        state.loading = false; state.phase = 'selecting-candidates'
        return false
      }
      state.candidates = sc.candidates; state.rootPath = sc.rootPath; state.sourceToken = sc.sourceToken; state.warnings = sc.warnings
      prepareGroupDraftScan(ipc, ctx.pageId, ctx.resourceType, sc.sourceToken)
      state.loading = false; state.phase = 'selecting-candidates'
      return true
    } catch {
      if (!isOperationCurrent()) return false
      state.scanError = '扫描发生异常'; state.loading = false; state.phase = 'selecting-candidates'; return false
    }
  }

  async function openSmartImport(options: OpenSmartImportOptions): Promise<boolean> {
    // The global Auto-Classify entry is opened from the existing page chooser.
    // It may replace that idle chooser, but never an active scan or save.
    const chooserId = options.fromGlobalChooser && state.phase === 'selecting-target' ? state.operationId : 0
    if (active && state.phase === 'selecting-target' && !importing) {
      if (chooserId) active = false
      else dispOp(null)
    }
    if (active) return false
    const ipc = getIpc()
    if (!isEl() || !ipc) return false
    const target = options.target || options.fixedTarget || null
    const context = options.target || null
    if (target && !vpr(target.pageId, target.resourceType)) {
      context?.notify.toast('error', '导入失败', `不支持: ${target.pageId}/${target.resourceType}`)
      return false
    }
    if (options.source === 'drop' && (!Array.isArray(options.paths) || options.paths.length === 0)) return false

    active = true
    const operationId = chooserId || nop()
    const op: ActiveOp = {
      opId: operationId,
      isLibrarySessionCurrent: captureLibrarySession(),
      pageId: target?.pageId || '',
      resourceType: target?.resourceType || '',
      context,
      targetContext: snapshotTargetContext(context?.targetFolderContext),
      cleanupOnce: makeCO(() => context?.onCleanup?.()),
      smartMode: true,
      smartOptions: {
        ...options,
        ...(Array.isArray(options.paths) ? { paths: [...options.paths] } : {}),
        ...(Array.isArray(options.allowedResourceTypes) ? { allowedResourceTypes: [...options.allowedResourceTypes] } : {}),
      },
      categoryId: options.categoryId,
      allowedResourceTypes: Array.isArray(options.allowedResourceTypes)
        ? canonicalAllowedTypes(options.allowedResourceTypes)
        : undefined,
      onImported: options.onImported,
    }
    currentOp = op
    const isOperationCurrent = () => ownsCurrentOperation(op)
    const handlePickerCancellation = () => {
      if (!isOperationCurrent()) return
      if (!chooserId) {
        dispOp(op)
        return
      }
      op.cleanupOnce.run()
      currentOp = null
      state.loading = false
      state.phase = 'selecting-target'
    }
    op.categoryPoliciesPromise = readCategoryPolicies(ipc, {
      categoryId: options.categoryId,
      allowedResourceTypes: options.allowedResourceTypes,
    })
    void op.categoryPoliciesPromise.then((policies) => {
      if (isOperationCurrent()) {
        op.categoryPolicies = policies
        if (!op.allowedResourceTypes && options.categoryId) {
          op.allowedResourceTypes = policies.get(options.categoryId)
        }
        state.presentationAllowedResourceTypes = op.allowedResourceTypes === undefined
          ? []
          : [...op.allowedResourceTypes]
      }
    })

    state.visible = true
    state.phase = 'scanning'
    state.loading = true
    state.scanError = ''
    state.candidates = []
    state.rootPath = ''
    clearMixedPackageState()
    state.warnings = []
    state.sourceToken = ''
    state.targetPageId = target?.pageId || ''
    state.targetFolderContext = context?.targetFolderContext || null
    state.mgPageId = context?.mgPageId || target?.pageId || ''
    state.showSummary = false
    state.summary = null
    state.smartMode = true
    state.defaultCategoryIds = options.categoryId ? [options.categoryId] : []
    state.presentationAllowedResourceTypes = op.allowedResourceTypes !== undefined
      ? [...op.allowedResourceTypes]
      : options.categoryId ? null : []
    state.categoryLinkResult = null
    state.importError = ''
    state.groupCommit = null
    clearGroupDraftState()

    state.incremental = options.source === 'recent'
    state.scanDiscovered = 0
    state.scanCountsByType = {}
    const desc = context ? resolveRCM(context.resourceType) : undefined
    let unsubscribe: (() => void) | undefined
    try {
      let sc: FolderScanOutcome | { ok: true; sourceToken: string; rootPath: string; candidates: ImportCandidate[]; warnings: ImportWarning[]; scanError: string; mixedPackageManifest?: MixedPackageManifest; cancelled?: boolean }
      if (options.source === 'folder' && context && desc) {
        // Reuse the trusted folder-source lifecycle so Video grouping remains available.
        sc = await chooseAndScanFolder(ipc, context.pageId, context.resourceType, desc, isOperationCurrent)
      } else if (options.source === 'files' && context) {
        sc = await chooseAndScanFilesForPage(ipc, context.pageId, context.resourceType, isOperationCurrent)
      } else if (typeof ipc.importScanSelectedSources === 'function') {
        unsubscribe = ipc.onImportScanProgress?.(progress => {
          if (isOperationCurrent() && progress.operationId === operationId) {
            state.scanDiscovered = progress.discovered
            state.scanCountsByType = progress.countsByType || {}
          }
        })
        const scanResult = await ipc.importScanSelectedSources({
          source: options.source,
          mode: target ? 'page' : 'auto',
          operationId,
          ...(options.recentRootId ? { recentRootId: options.recentRootId } : {}),
          ...(target ? { pageId: target.pageId, resourceType: canonicalClassFor(target.pageId, target.resourceType) } : {}),
          ...(Array.isArray(options.paths) ? { paths: [...options.paths] } : {}),
        })
        if (!isOperationCurrent()) {
          const lateToken = (scanResult as any)?.sourceToken
          if (scanResult?.success && scanResult.scanProof) {
            void ipc.importDiscardRecentSourceProof?.(scanResult.scanProof).catch(() => {})
          }
          if ((scanResult as any)?.success && typeof lateToken === 'string') await releaseLateFolderSource(ipc, lateToken)
          return false
        }
        if (scanResult.success === false && scanResult.code === 'CANCELLED') {
          handlePickerCancellation()
          return false
        }
        if (scanResult.success === false) {
          sc = { ok: false, sourceToken: '', rootPath: '', candidates: [], warnings: [], scanError: scanResult.message || '扫描失败，请检查来源后重试' }
        } else {
          op.scanProof = scanResult.scanProof
          const sourceToken = typeof (scanResult as any).sourceToken === 'string' ? (scanResult as any).sourceToken : ''
          sc = {
            ok: true,
            sourceToken,
            rootPath: scanResult.rootPath,
            candidates: scanResult.candidates || [],
            warnings: scanResult.warnings || [],
            scanError: '',
            ...(!target && scanResult.mixedPackageManifest
              ? { mixedPackageManifest: scanResult.mixedPackageManifest }
              : {}),
          }
        }
      } else {
        sc = { ok: false, sourceToken: '', rootPath: '', candidates: [], warnings: [], scanError: '当前环境不支持此导入来源' }
      }

      if (!isOperationCurrent()) return false
      if (sc.cancelled) { handlePickerCancellation(); return false }
      if (!sc.ok) {
        state.scanError = sc.scanError || '扫描失败，请检查来源后重试'
        state.sourceToken = sc.sourceToken
        state.loading = false
        state.phase = 'selecting-candidates'
        return false
      }

      state.sourceToken = sc.sourceToken
      const scanMode = target ? 'page' : 'auto'
      const mixedManifest = 'mixedPackageManifest' in sc ? sc.mixedPackageManifest || null : null
      const packageCandidates = mixedManifest?.candidates.map(entry => ({ ...entry.candidate, candidateId: entry.candidateId })) || []
      const preflightCandidates = [...sc.candidates, ...packageCandidates]
      const candidatePageIds = [...new Set(preflightCandidates
        .map(candidate => resolveSmartImportTargetPageId(candidate, scanMode, target?.pageId))
        .filter((pageId): pageId is string => Boolean(pageId)))]
      const incrementalAlbumPackages = state.incremental && typeof ipc.mediaGroupCommitSmartPackages === 'function'
        && (!op.allowedResourceTypes?.length || op.allowedResourceTypes.includes('manga'))
        ? mixedManifest?.packages.filter(pkg => pkg.autoEligible && pkg.albumEligible && pkg.albumCandidateId && pkg.defaultStaticMode === 'album') || []
        : []
      if (incrementalAlbumPackages.length && !candidatePageIds.includes('images')) candidatePageIds.push('images')
      let existingSnapshot: Map<string, Array<{ resourcePath?: string }>>
      try {
        existingSnapshot = await readExistingPageImportItemsByPage(ipc, candidatePageIds, context)
      } catch {
        if (!isOperationCurrent()) return false
        state.candidates = []
        state.rootPath = sc.rootPath
        state.sourceToken = sc.sourceToken
        state.scanError = '读取现有资源失败，请重试'
        state.loading = false
        state.phase = 'selecting-candidates'
        return false
      }
      if (!isOperationCurrent()) return false
      markCandidateDatabaseDuplicates(preflightCandidates, existingSnapshot, scanMode, target?.pageId)

      if (incrementalAlbumPackages.length) {
        const existingAlbums = new Set((existingSnapshot.get('images') || []).flatMap(item =>
          item.resourcePath ? [normalizePathForComparison(item.resourcePath)] : [],
        ))
        const packageCandidateById = new Map(packageCandidates.map(candidate => [candidate.candidateId, candidate]))
        const automaticallyCoveredPaths = new Set<string>()
        for (const pkg of incrementalAlbumPackages) {
          const stills = pkg.members.still.map(id => packageCandidateById.get(id))
          const parents = new Set(stills.map(still => still?.kind === 'file' ? normalizedParent(still.absolutePath) : ''))
          const albumPath = parents.values().next().value
          if (parents.size !== 1 || !albumPath || !existingAlbums.has(normalizePathForComparison(albumPath))) continue
          for (const still of stills) {
            if (still) automaticallyCoveredPaths.add(normalizePathForComparison(still.absolutePath))
          }
        }
        for (const candidate of preflightCandidates) {
          if (candidate.kind === 'file' && automaticallyCoveredPaths.has(normalizePathForComparison(candidate.absolutePath))) {
            candidate.duplicateInDB = true
          }
        }
      }

      const duplicateByCandidateId = new Map(packageCandidates
        .filter(candidate => candidate.candidateId)
        .map(candidate => [candidate.candidateId as string, Boolean(candidate.duplicateInDB)]))
      const markedManifest = mixedManifest ? {
        ...mixedManifest,
        candidates: mixedManifest.candidates.map(entry => ({
          ...entry,
          candidate: { ...entry.candidate, candidateId: entry.candidateId, duplicateInDB: duplicateByCandidateId.get(entry.candidateId) || false },
        })),
      } : null

      state.rootPath = sc.rootPath
      state.sourceToken = sc.sourceToken
      state.warnings = sc.warnings
      state.scanDiscovered = Math.max(state.scanDiscovered, sc.candidates.length)
      initializeMixedPackageState(markedManifest, sc.candidates, typeof ipc.mediaGroupCommitSmartPackages === 'function')
      if (target) prepareGroupDraftScan(ipc, target.pageId, target.resourceType, sc.sourceToken)
      else clearGroupDraftState()
      state.loading = false
      state.phase = 'selecting-candidates'
      return true
    } catch {
      if (!isOperationCurrent()) return false
      state.scanError = '扫描发生异常'
      state.loading = false
      state.phase = 'selecting-candidates'
      return false
    } finally {
      unsubscribe?.()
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
    state.sourceToken = ''; state.groupCommit = null; clearGroupDraftState()
    clearMixedPackageState()
    state.smartMode = false; state.defaultCategoryIds = []; state.presentationAllowedResourceTypes = []; state.categoryLinkResult = null
    return true
  }

  async function onTPS(opts: { pageId: string; navigateTo: (id: string) => void | Promise<void>; source?: 'files' | 'folder' }): Promise<boolean> {
    const pid = opts.pageId; const o = state.operationId
    const auth = state.availablePages.find(p => p.id === pid)
    if (!auth) { state.importError = '选择的页面无效'; dispOp(currentOp); return false }
    if (!vpr(auth.id, auth.resourceTypes?.[0] || '')) { failOperation(null, '页面资源类型不匹配', '页面资源类型不匹配'); return false }
    const rt = auth.resourceTypes?.[0]!

    state.targetPageId = pid; state.mgPageId = pid
    state.phase = 'navigating-to-target'; state.loading = true

    const co = makeCO(null)
    const op: ActiveOp = { opId: o, isLibrarySessionCurrent: captureLibrarySession(), pageId: pid, resourceType: rt, context: null, targetContext: null, cleanupOnce: co }
    if (opts.source === 'files') {
      op.smartMode = true
      op.smartOptions = { source: 'files' }
    }
    currentOp = op
    const isOperationCurrent = () => ownsCurrentOperation(op)
    const policyIpc = getIpc()
    op.categoryPoliciesPromise = policyIpc ? readCategoryPolicies(policyIpc) : Promise.resolve(new Map())
    void op.categoryPoliciesPromise.then((policies) => {
      if (isOperationCurrent()) op.categoryPolicies = policies
    })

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
    state.smartMode = opts.source === 'files'
    state.defaultCategoryIds = []
    state.presentationAllowedResourceTypes = []
    state.categoryLinkResult = null
    state.sourceToken = ''; clearGroupDraftState()
    try {
      if (opts.source === 'files' && op.context) op.smartOptions = { source: 'files', target: op.context }
      const sc = opts.source === 'files'
        ? await chooseAndScanFilesForPage(ipc, pid, rt, isOperationCurrent)
        : await chooseAndScanFolder(ipc, pid, rt, desc, isOperationCurrent)
      if (!isOperationCurrent()) return false
      if (sc.cancelled) { dispOp(op); return false }
      if (!sc.ok) {
        state.scanError = sc.scanError || '扫描失败，请检查文件夹后重试'
        state.sourceToken = sc.sourceToken
        prepareGroupDraftScan(ipc, pid, rt, '')
        state.loading = false; state.phase = 'selecting-candidates'
        return false
      }
      if (opts.source === 'files') {
        try {
          const existingItems = await readExistingPageImportItemsByPage(ipc, [pid], ctx)
          if (!isOperationCurrent()) return false
          markCandidateDatabaseDuplicates(sc.candidates, existingItems, 'page', pid)
        } catch {
          if (!isOperationCurrent()) return false
          state.scanError = '读取现有资源失败，请重试'
          state.loading = false
          state.phase = 'selecting-candidates'
          return false
        }
      }
      state.candidates = sc.candidates; state.rootPath = sc.rootPath; state.sourceToken = sc.sourceToken; state.warnings = sc.warnings
      prepareGroupDraftScan(ipc, pid, rt, sc.sourceToken)
      state.loading = false; state.phase = 'selecting-candidates'
      return true
    } catch {
      if (!isOperationCurrent()) return false
      state.scanError = '扫描发生异常'; state.loading = false; state.phase = 'selecting-candidates'; return false
    }
  }

  function reviewSelection(selection: ImportCandidate[]) {
    const selectedPaths = [...new Set(selection.map(candidate => normalizePathForComparison(candidate.absolutePath)))].sort()
    const selectedPathSet = new Set(selectedPaths)
    const pendingPaths = new Set(state.candidates
      .filter(candidate => candidate.contentRating === 'unknown' && selectedPathSet.has(normalizePathForComparison(candidate.absolutePath)))
      .map(candidate => normalizePathForComparison(candidate.absolutePath)))

    const selectedDraftIds = state.groupingEnabled && state.groupDraft
      ? new Set(state.draftConfirm.flatMap(group => group.members.map(member => member.candidateId)))
      : new Set<string>()
    const draftMembers = state.groupDraft?.groups.flatMap(group => group.members) ?? []
    const pendingDraftIds = draftMembers
      .filter(member => member.contentRating === 'unknown' && selectedDraftIds.has(member.candidateId))
      .map(member => member.candidateId)

    return {
      pendingPaths,
      pendingDraftIds,
      selectedDraftIds,
      count: pendingPaths.size + pendingDraftIds.length,
      key: JSON.stringify([
        state.operationId, state.sourceToken, state.rootPath, state.mixedPackageManifest?.manifestToken,
        state.candidates.map(candidate => [candidate.absolutePath, candidate.candidateId, candidate.kind, candidate.contentRating]),
        state.mixedPackagingEnabled ? state.mixedPackagePlans.map(plan => [plan.packageId, plan.enabled, plan.staticMode]) : [],
        state.groupDraft?.draftSessionToken, state.draftConfirm, selectedPaths,
      ]),
    }
  }

  function revokeSourceReview() { sourceReview = null }

  function confirmGeneralSourceSelection(selection: ImportCandidate[]) {
    if (!currentOp || !ownsCurrentOperation(currentOp) || state.phase !== 'selecting-candidates' || state.groupingScanPending) return false
    const review = reviewSelection(selection)
    if (!review.count) return false
    sourceReview = { candidates: state.candidates, key: review.key }
    return true
  }

  /** strict confirm：仅 currentOp.context；输入校验 + 候选身份校验 + 权威候选解析。 */
  async function confirm(
    sc: ImportCandidate[], ct: string[], selectedCategoryIds?: string[],
  ): Promise<BatchImportSummary | null> {
    if (cfLocked) return null
    if (state.groupingEnabled && state.groupingScanPending) return null
    if (!currentOp || !ownsCurrentOperation(currentOp)) return null
    const isSmartRoute = currentOp.smartMode === true && state.smartMode
    if (!currentOp.context && !isSmartRoute) return null
    if (currentOp.opId !== state.operationId) return null
    if (state.phase !== 'selecting-candidates') return null
    if (importing) return null
    // v7 输入约束
    if (state.scanError) return null
    if (!state.rootPath && !isSmartRoute) return null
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
      if (auth.contentRating !== undefined && auth.contentRating !== 'unknown' && auth.contentRating !== 'general') return null
      if (seenPaths.has(key)) continue // 重复选择安全去重
      seenPaths.add(key)
      if (state.incremental && auth.duplicateInDB) continue
      resolved.push(auth) // 使用权威扫描对象，忽略调用者 name/kind/extension/relativePath
    }
    if (resolved.length === 0) return null
    const review = reviewSelection(sc)
    if (review.count && (sourceReview?.key !== review.key || sourceReview.candidates !== state.candidates)) return null
    const isSmartOperation = isSmartRoute || resolved.some(candidate => candidate.contentRating !== undefined)
    const resolvedPaths = new Set(resolved.map(candidate => normalizePathForComparison(candidate.absolutePath)))
    const excludedDuplicates = currentOp.smartOptions?.fromGlobalChooser
      ? [...authByPath].filter(([path, candidate]) => candidate.duplicateInDB && !resolvedPaths.has(path))
      : []
    const selectedIdsForPackages = new Set(resolved.map(candidate => candidate.candidateId).filter((id): id is string => Boolean(id)))
    const selectedPackagePlans = state.mixedPackagingAvailable && state.mixedPackagingEnabled && state.mixedPackageManifest
      ? state.mixedPackagePlans.filter(plan => plan.enabled && state.mixedPackageManifest?.packages.some(pkg =>
        pkg.packageId === plan.packageId && [...pkg.members.still, ...pkg.members.gif, ...pkg.members.video].some(id => selectedIdsForPackages.has(id))))
      : []
    const invalidPackagePlan = selectedPackagePlans.find(plan => {
      const titleLength = Array.from(plan.title).length
      const creatorLength = Array.from(plan.creatorName).length
      const displayName = String(plan.displayName || '')
      const displayNameLength = Array.from(displayName).length
      if (!plan.title.trim()) return 'PACKAGE_TITLE_REQUIRED'
      if (titleLength > 240) return 'PACKAGE_TITLE_TOO_LONG'
      if (creatorLength > 80) return 'PACKAGE_CREATOR_TOO_LONG'
      if (!displayName.trim()) return 'PACKAGE_DISPLAY_NAME_REQUIRED'
      if (displayNameLength > 240) return 'PACKAGE_DISPLAY_NAME_TOO_LONG'
      if (plan.createOrLinkCategory && creatorLength > 50) return 'PACKAGE_CATEGORY_TOO_LONG'
      return ''
    })
    if (invalidPackagePlan) {
      const titleLength = Array.from(invalidPackagePlan.title).length
      const creatorLength = Array.from(invalidPackagePlan.creatorName).length
      const displayName = String(invalidPackagePlan.displayName || '')
      const displayNameLength = Array.from(displayName).length
      state.importError = !invalidPackagePlan.title.trim() ? 'PACKAGE_TITLE_REQUIRED'
        : titleLength > 240 ? 'PACKAGE_TITLE_TOO_LONG'
          : creatorLength > 80 ? 'PACKAGE_CREATOR_TOO_LONG'
            : !displayName.trim() ? 'PACKAGE_DISPLAY_NAME_REQUIRED'
              : displayNameLength > 240 ? 'PACKAGE_DISPLAY_NAME_TOO_LONG' : 'PACKAGE_CATEGORY_TOO_LONG'
      return null
    }

    // 捕获局部 op，后续只清理该 op（避免异步结束时 currentOp 变化）
    const op = currentOp
    const draftSessionToken = state.groupDraft?.draftSessionToken || ''
    const confirmedDraft = state.draftConfirm.map(group => ({
      ...group, members: group.members.map(member => ({ ...member })),
    }))
    const groupingEnabled = state.groupingEnabled
    revokeSourceReview()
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
    const requestedCategories = [...new Set([
      ...(selectedCategoryIds === undefined ? state.defaultCategoryIds : selectedCategoryIds),
      ...(op.smartOptions?.fromGlobalChooser && op.categoryId ? [op.categoryId] : []),
    ])]

    try {
      let result: BatchImportSummary
      let smartPackageCommitUsed = false
      let smartPackagePageIds: string[] = []
      if (isSmartOperation) {
        const ipc = getIpc()
        if (!ipc || typeof ipc.sqliteBatchAddResourcesToPages !== 'function') throw new Error('DATABASE_ERROR')
        const categoryPolicies = await freezeCategoryPolicies(op)
        if (op.allowedResourceTypes === undefined && op.categoryId) {
          op.allowedResourceTypes = categoryPolicies.get(op.categoryId)
        }
        state.presentationAllowedResourceTypes = op.allowedResourceTypes === undefined
          ? []
          : [...op.allowedResourceTypes]
        if (state.operationId !== o || !op.isLibrarySessionCurrent()) return null
        const importMode = op.resourceType ? 'page' : 'auto'

        const manifest = state.mixedPackageManifest
        const activePackagePlans = state.mixedPackagingAvailable && state.mixedPackagingEnabled && manifest
          ? state.mixedPackagePlans.filter(plan => plan.enabled && manifest.packages.some(pkg => pkg.packageId === plan.packageId))
          : []
        const manifestCandidateById = new Map<string, ImportCandidate>((manifest?.candidates || []).map(entry => [
          entry.candidateId,
          { ...entry.candidate, candidateId: entry.candidateId },
        ]))
        const selectedCandidatesById = new Map<string, ImportCandidate>()
        for (const candidate of resolved) {
          if (candidate.candidateId) selectedCandidatesById.set(candidate.candidateId, candidate)
        }
        const allowedSet = new Set((op.allowedResourceTypes || []).map(canonicalSmartImportIdentity).filter((value): value is string => Boolean(value)))
        const albumAllowed = allowedSet.size === 0 || allowedSet.has('manga')
        const activePackageMemberIds = new Set<string>()
        const completeAlbumStillIds = new Set<string>()
        for (const plan of activePackagePlans) {
          const pkg = manifest?.packages.find(candidate => candidate.packageId === plan.packageId)
          if (!pkg) continue
          for (const candidateId of packageMemberIds(pkg)) activePackageMemberIds.add(candidateId)
          if (albumAllowed && plan.staticMode === 'album' && pkg.albumEligible && pkg.members.still.length > 0 &&
              pkg.members.still.every(candidateId => selectedCandidatesById.has(candidateId))) {
            for (const candidateId of pkg.members.still) completeAlbumStillIds.add(candidateId)
          }
        }
        const effectiveIdentityForCandidate = (candidate: ImportCandidate) =>
          candidate.candidateId && completeAlbumStillIds.has(candidate.candidateId)
            ? 'manga'
            : canonicalSmartImportIdentity(candidate.classifiedResourceType)
        const selectedIds: string[] = []
        const duplicateCandidates: ImportCandidate[] = []
        const packageDuplicateCandidates: ImportCandidate[] = []
        const restrictedCandidates: ImportCandidate[] = []
        for (const candidate of resolved) {
          if (candidate.duplicateInDB) {
            const isActivePackageMember = Boolean(candidate.candidateId && activePackageMemberIds.has(candidate.candidateId))
            if (isActivePackageMember) {
              const identity = effectiveIdentityForCandidate(candidate)
              if (allowedSet.size > 0 && (!identity || !allowedSet.has(identity))) {
                restrictedCandidates.push(candidate)
                continue
              }
              // An explicitly checked duplicate can join an enabled package.
              // The main-process transaction decides whether its existing row
              // is reusable and preserves existing group ownership while handling new members.
              packageDuplicateCandidates.push(candidate)
              if (candidate.candidateId) selectedIds.push(candidate.candidateId)
              continue
            }
            duplicateCandidates.push(candidate)
            continue
          }
          const identity = effectiveIdentityForCandidate(candidate)
          if (allowedSet.size > 0 && (!identity || !allowedSet.has(identity))) {
            restrictedCandidates.push(candidate)
            continue
          }
          if (candidate.candidateId) selectedIds.push(candidate.candidateId)
        }
        const selectedIdSet = new Set(selectedIds)
        const packagePlans = activePackagePlans.flatMap(plan => {
          const pkg = manifest?.packages.find(candidate => candidate.packageId === plan.packageId)
          if (!pkg) return []
          const members = [...pkg.members.still, ...pkg.members.gif, ...pkg.members.video]
          const admitted = members.filter(candidateId => selectedIdSet.has(candidateId))
          if (admitted.length === 0) return []
          const allAlbumStillsSelected = pkg.albumEligible && pkg.members.still.length > 0 &&
            pkg.members.still.every(candidateId => selectedIdSet.has(candidateId))
          return [{
            packageId: plan.packageId,
            title: plan.title.trim(),
            creatorName: plan.creatorName.trim(),
            displayName: String(plan.displayName || '').trim(),
            staticMode: albumAllowed && plan.staticMode === 'album' && allAlbumStillsSelected ? 'album' as const : 'singles' as const,
            ...(plan.createOrLinkCategory && plan.creatorName.trim() ? { creatorCategoryName: plan.creatorName.trim() } : {}),
          }]
        })

        if (packagePlans.length > 0) {
          smartPackageCommitUsed = true
          if (!manifest || !state.sourceToken || manifest.sourceToken !== state.sourceToken || manifest.operationId !== o ||
              resolved.some(candidate => !candidate.duplicateInDB && !restrictedCandidates.includes(candidate) && !candidate.candidateId)) {
            throw new Error('PACKAGE_MANIFEST_MISMATCH')
          }
          if (packagePlans.some(plan => !plan.title || !plan.displayName)) throw new Error('PACKAGE_METADATA_REQUIRED')
          if (typeof ipc.mediaGroupCommitSmartPackages !== 'function') throw new Error('PACKAGE_COMMIT_UNAVAILABLE')
          let committed: SmartPackageCommitResult
          try {
            committed = await ipc.mediaGroupCommitSmartPackages({
              manifestToken: manifest.manifestToken,
              sourceToken: state.sourceToken,
              operationId: o,
              selectedCandidateIds: selectedIds,
              ...(review.pendingPaths.size ? { confirmedGeneralCandidateIds: selectedIds } : {}),
              packages: packagePlans,
              categoryIds: requestedCategories,
              commonTags: effectiveTags,
              ...(op.allowedResourceTypes !== undefined ? { allowedResourceTypes: [...op.allowedResourceTypes] } : {}),
            })
          } catch {
            committed = { ok: false, code: 'DATABASE_ERROR', message: '智能分组导入失败，未保存任何资源' }
          }
          if (state.operationId !== o || !op.isLibrarySessionCurrent()) return null
          if (committed.ok === false) {
            state.importError = committed.message || '智能分组导入失败，未保存任何资源'
            const duplicateCount = duplicateCandidates.length + packageDuplicateCandidates.length
            result = {
              total: resolved.length,
              succeeded: 0,
              duplicate: duplicateCount,
              skipped: restrictedCandidates.length,
              failed: Math.max(0, resolved.length - duplicateCount - restrictedCandidates.length),
              items: [
                ...duplicateCandidates.map(candidate => ({ absolutePath: candidate.absolutePath, status: 'duplicate' as const, reason: 'duplicateInDB' })),
                ...packageDuplicateCandidates.map(candidate => ({ absolutePath: candidate.absolutePath, status: 'duplicate' as const, reason: 'duplicateInDB' })),
                ...restrictedCandidates.map(candidate => ({ absolutePath: candidate.absolutePath, status: 'skipped' as const, reason: 'typeMismatch' })),
                ...resolved.filter(candidate => !candidate.duplicateInDB && !restrictedCandidates.includes(candidate)).map(candidate => ({ absolutePath: candidate.absolutePath, status: 'failed' as const, reason: `saveFailed:${committed.code || 'DATABASE_ERROR'}` })),
              ],
            }
          } else {
            const data = committed.data
            smartPackagePageIds = data.pageIds
            const resultCandidatesById = new Map(manifestCandidateById)
            for (const [candidateId, candidate] of selectedCandidatesById) resultCandidatesById.set(candidateId, candidate)
            result = summarizeSmartPackageCommit(data, resultCandidatesById, duplicateCandidates, restrictedCandidates)
            state.categoryLinkResult = data.categoryLinkResult
            state.groupCommit = data.createdGroupIds.length > 0 ? {
              ok: true,
              data: {
                createdGroupIds: data.createdGroupIds,
                createdCompanionCount: data.createdGroupCompanionCount,
                referencedExistingCount: data.referencedExistingGroupMemberCount,
                skippedMembers: [],
                failedMembers: [],
              },
            } : null
          }
        }

        if (!smartPackageCommitUsed) {
        const targetPageIds = [...new Set(resolved
          .map(candidate => resolveSmartImportTargetPageId(candidate, importMode, op.pageId))
          .filter((pageId): pageId is string => Boolean(pageId)))]
        const existingItemsByPage = await readExistingPageImportItemsByPage(ipc, targetPageIds, ctx)
        if (state.operationId !== o || !op.isLibrarySessionCurrent()) return null
        const smartRequest: SmartBatchImportRequest = {
          candidates: resolved,
          ...(review.pendingPaths.size ? { confirmedGeneralPaths: review.pendingPaths } : {}),
          commonTags: effectiveTags,
          existingItemsByPage,
          mode: importMode,
          ...(op.pageId ? { pageId: op.pageId } : {}),
          ...(op.resourceType ? { pageResourceType: op.resourceType } : {}),
          ...(op.allowedResourceTypes ? { allowedResourceTypes: [...op.allowedResourceTypes] } : {}),
          targetFolderId: cfId,
        }
        const smartDeps = {
          resourceClassMap: PRODUCTION_RESOURCE_CLASS_MAP,
          getExistingItems: () => [...existingItemsByPage.values()].flat(),
          createStorageBinding: async (filePath: string) => {
            if (typeof ipc.createStorageBinding !== 'function') return { success: false, error: { code: 'NA', message: '' } }
            return ipc.createStorageBinding(filePath)
          },
          ...(typeof ipc.createStorageBindingsBatch === 'function'
            ? { createStorageBindingsBatch: (filePaths: string[]) => ipc.createStorageBindingsBatch(filePaths) }
            : {}),
          isElectron: true,
          persistBatchResources: (entries: SmartBatchImportEntry[]) => ownsCurrentOperation(op)
            ? ipc.sqliteBatchAddResourcesToPages!(entries)
            : Promise.resolve({ ok: false, code: 'LIBRARY_SESSION_EXPIRED' }),
          chooseMangaCover: async (absolutePath: string) => {
            const listing = await readImageResourceEntries(ipc, absolutePath)
            return listing ? chooseImageResourceCover(absolutePath, listing) : undefined
          },
        }
        result = await executeSmartBatchImport(smartRequest, smartDeps)
        }
      } else {
        if (!ctx) return null
        const req: BatchImportRequest = {
          candidates: resolved, commonTags: effectiveTags, rootPath: state.rootPath,
          pageResourceType: ctx.resourceType,
          targetFolderId: cfId, syncFolderTags: cfST,
        }
        result = await executeBatchImport(req, bd(ctx), ctx.saveData)
      }
      if (state.operationId !== o || !op.isLibrarySessionCurrent()) return null

      // T2 门禁：仅当 T1 确实成功导入至少一个资源（succeeded > 0）时允许尝试 T2。
      // T1 返回全失败摘要（succeeded=0/failed>0）或 T1 真实抛异常（外层 catch）时，mediaGroupCommitDraft 必须为 0 次；
      // 分组选项关闭时无论 T1 结果如何，T2 始终 0 次。用户选择与角色覆盖来自 draftConfirm。
      if (!smartPackageCommitUsed) state.groupCommit = null
      const groupingOn = !smartPackageCommitUsed && groupingEnabled && result.succeeded > 0 && !!draftSessionToken && confirmedDraft.length > 0
      if (groupingOn) {
        const ipc = getIpc()
        if (ipc && typeof ipc.mediaGroupCommitDraft === 'function') {
          try {
            const gr = await ipc.mediaGroupCommitDraft({
              draftSessionToken, confirmed: confirmedDraft,
              ...(review.pendingDraftIds.length ? { confirmedGeneralCandidateIds: [...review.selectedDraftIds] } : {}),
            })
            if (!ownsCurrentOperation(op)) return null
            state.groupCommit = gr
            if (!gr.ok) {
              state.importError = '资源分组失败：' + (('message' in gr && gr.message) || '无法完成分组')
            }
          } catch {
            if (!ownsCurrentOperation(op)) return null
            state.groupCommit = { ok: false, code: 'DATABASE_ERROR', message: '资源分组失败', failures: [] }
            state.importError = '资源分组失败'
          }
        }
      }

      if (result.succeeded > 0) {
        const explicitCreators = new Set(effectiveTags.flatMap(tag => {
          const match = /^(?:creator|author|artist|developer|publisher|作者|创作者|創作者|画师|畫師)[:：]\s*(.+)$/iu.exec(tag)
          return match ? [match[1].trim()] : []
        }).filter(Boolean))
        const creatorByCandidateId = new Map<string, Set<string>>()
        if (smartPackageCommitUsed) for (const plan of selectedPackagePlans) {
          const pkg = state.mixedPackageManifest?.packages.find(pkg => pkg.packageId === plan.packageId)
          const creator = plan.creatorName.trim()
          if (!pkg || !creator) continue
          for (const id of [...pkg.members.still, ...pkg.members.gif, ...pkg.members.video]) {
            const creators = creatorByCandidateId.get(id) || new Set<string>()
            creators.add(creator)
            creatorByCandidateId.set(id, creators)
          }
        }
        const creatorPaths = new Map<string, Set<string>>()
        for (const item of result.items) {
          if (item.status !== 'success' || !item.resourceId) continue
          const path = normalizePathForComparison(item.absolutePath)
          const candidateId = authByPath.get(path)?.candidateId
          const inferred = candidateId ? creatorByCandidateId.get(candidateId) : undefined
          const names = inferred || explicitCreators
          if (names.size !== 1) continue
          const creator = [...names][0]
          const paths = creatorPaths.get(creator) || new Set<string>()
          paths.add(path)
          creatorPaths.set(creator, paths)
        }
        op.resultCreatorPaths = creatorPaths
        state.resultCreatorNames = [...creatorPaths.keys()]
      }
      if (!smartPackageCommitUsed && result.succeeded > 0 && requestedCategories.length > 0) {
        const linkResult = await applySelectedCategories(op, requestedCategories, result, authByPath)
        if (state.operationId !== o || !op.isLibrarySessionCurrent()) return null
        if (linkResult) {
          result.categoryLinkResult = linkResult
          state.categoryLinkResult = linkResult
        }
      }
      if (excludedDuplicates.length > 0) {
        const summarizedPaths = new Set(result.items.map(item => normalizePathForComparison(item.absolutePath)))
        for (const [path, candidate] of excludedDuplicates) {
          if (summarizedPaths.has(path)) continue
          result.items.push({ absolutePath: candidate.absolutePath, status: 'duplicate', reason: 'duplicateInDB' })
          result.duplicate += 1
          result.total += 1
        }
      }
      if (state.groupCommit?.ok) result.groupIds ??= [...state.groupCommit.data.createdGroupIds]
      if (op.pageId) for (const item of result.items) {
        if (item.status === 'success') {
          item.pageId ??= op.pageId
          item.resourceType ??= resolveRCM(op.resourceType)?.resourceTypeValue
        }
      }
      if (!ownsCurrentOperation(op)) return null
      if (op.scanProof && result.succeeded > 0) {
        const committed = result.items.flatMap(item =>
          item.status === 'success' && item.resourceType && item.resourceId
            ? [{ resourceType: item.resourceType, resourceId: item.resourceId }] : [],
        )
        if (committed.length) await getIpc()?.importRecordRecentSources?.(op.scanProof, committed).catch(() => {})
      }
      if (!ownsCurrentOperation(op)) return null
      const showSummary = () => {
        state.summary = result; state.showSummary = true; state.loading = false; state.phase = 'summary'
      }
      if (!op.smartOptions?.fromGlobalChooser) showSummary()

      // onImported 异常：数据已保存，保留摘要 + 稳定通知 + 错误状态
      if (result.succeeded > 0) {
        if (smartPackageCommitUsed) await refreshSmartPackageContexts(op, smartPackagePageIds, result)
        else if (isSmartOperation) await refreshAffectedContexts(op, result)
        else if (ctx?.onImported) {
          try { await ctx.onImported(result) } catch {
            if (!ownsCurrentOperation(op)) return null
            state.importError = '导入已完成，但页面刷新失败'
            ctx.notify.toast('warning', '导入完成', '导入已完成，但页面刷新失败')
          }
        }
      }
      if (!ownsCurrentOperation(op)) return null
      if (result.succeeded > 0) {
        const notify = ctx?.notify || gN
        notify?.toast('success', '导入完成',
          `成功 ${result.succeeded} 个` + (result.duplicate > 0 ? `，重复 ${result.duplicate} 个` : '') +
          (result.skipped > 0 ? `，跳过 ${result.skipped} 个` : '') + (result.failed > 0 ? `，失败 ${result.failed} 个` : ''))
        if (result.categoryLinkResult && !result.categoryLinkResult.ok) {
          notify?.toast('warning', '导入完成', result.categoryLinkResult.message || '资源已保存，但分类关联失败')
        }
      }
      if (!ownsCurrentOperation(op)) return null
      if (op.smartOptions?.fromGlobalChooser) showSummary()
      // success cleanup（finally 统一执行，这里不重复）
      return result
    } catch {
      if (state.operationId !== o || !op.isLibrarySessionCurrent()) return null
      state.importError = '导入过程中发生错误'; state.loading = false; state.phase = 'selecting-candidates'
      ;(ctx?.notify || gN)?.toast('error', '导入失败', '导入过程中发生错误')
      return null
    } finally {
      if (state.operationId === o) {
        cfLocked = false; importing = false
        op.cleanupOnce.run() // 成功/失败/onImported 异常均在此 cleanup 恰一次
        if (!op.isLibrarySessionCurrent()) close()
      }
    }
  }

  /** 普通 Close/ESC/遮罩：只撤销当前 draft（sender 约束的 media-group-revoke-draft），
   *  不影响同 sender 其他 draft、不级联同 source 其他 draft。 */
  function close() {
    if (importing) return
    revokeSourceReview()
    const ipc = getIpc()
    const op = currentOp
    if (op?.scanProof) void ipc?.importDiscardRecentSourceProof?.(op.scanProof).catch(() => {})
    if (op && state.phase === 'scanning') void ipc?.importCancelSelectedScan?.(op.opId).catch(() => {})
    const draftToken = state.groupDraft?.draftSessionToken || ''
    if (ipc && typeof ipc.mediaGroupRevokeDraft === 'function' && draftToken) {
      ipc.mediaGroupRevokeDraft({ draftSessionToken: draftToken }).catch(() => {})
    }
    if (op?.smartMode && state.sourceToken && ipc && typeof ipc.importSourceRelease === 'function') {
      ipc.importSourceRelease({ sourceToken: state.sourceToken }).catch(() => {})
    }
    dispOp(currentOp)
  }

  /** Back/重新选择来源/扫描失败重试：先释放旧 source（等待 importSourceRelease），成功后再清理旧 operation。
   *  有 source token 时等待释放结果；释放失败返回可重试错误，不静默创建新 source。
   *  无 source token（旧环境/回退路径）时仅安全释放本地 operation，不发送空 token。 */
  async function releaseSource(): Promise<{ ok: boolean; message?: string }> {
    if (state.groupingScanPending) {
      state.groupingEnabled = false
      state.groupingScanPending = false
      state.draftConfirm = []
    }
    const ipc = getIpc()
    const op = currentOp
    const discardProof = () => {
      if (op?.scanProof) void ipc?.importDiscardRecentSourceProof?.(op.scanProof).catch(() => {})
    }
    const src = state.sourceToken
    if (src && ipc && typeof ipc.importSourceRelease === 'function') {
      try {
        const rel = await ipc.importSourceRelease({ sourceToken: src })
        if (op !== currentOp) return { ok: false }
        if (rel && rel.ok) {
          discardProof()
          dispOp(op)
          return { ok: true }
        }
        // 释放失败：不清空本地状态/旧 source token，保留以便重试；返回脱敏、可重试错误
        return { ok: false, message: '释放旧导入来源失败，请重试' }
      } catch {
        return { ok: false, message: '释放旧导入来源失败，请重试' }
      }
    }
    // 无 source token 或 IPC 不可用：安全释放本地 operation，不发送空 token
    discardProof()
    dispOp(op)
    return { ok: true }
  }

  async function retrySmartImport(): Promise<boolean> {
    const op = currentOp
    if (!op?.smartMode || !op.smartOptions || importing) return false
    const options = op.smartOptions
    const release = await releaseSource()
    if (!release.ok) {
      state.scanError = release.message || '释放旧导入来源失败，请重试'
      return false
    }
    return openSmartImport(options)
  }

  /** 用户主动开启后才扫描媒体组草稿；关闭时保留已扫描草稿但清空确认项。 */
  function setGroupingEnabled(enabled: boolean): Promise<void> {
    if (!enabled) {
      state.groupingEnabled = false
      state.groupingScanPending = false
      state.draftConfirm = []
      state.groupingError = ''
      return Promise.resolve()
    }
    if (!state.groupingAvailable) return Promise.resolve()
    state.groupingEnabled = true
    if (state.groupDraft) return Promise.resolve()
    state.groupingError = ''
    return requestGroupDraftScan()
  }

  /** 用户确认后的分组选择与角色覆盖；由 BatchImportDialog/GroupingStep 传回。 */
  function setDraftConfirm(confirm: ConfirmDraftGroup[]) {
    revokeSourceReview()
    state.draftConfirm = Array.isArray(confirm) ? confirm : []
  }

  function __reset() {
    libraryEffects.stop()
    dispOp(currentOp); cancelW(); reg.clear()
    Object.assign(state, es()); opIdC = 0; gN = null
  }

  async function linkResultCreatorCategory(categoryId: string, creatorName: string) {
    const op = currentOp
    const summary = state.summary
    const paths = op?.resultCreatorPaths?.get(creatorName)
    if (!op || !ownsCurrentOperation(op) || !summary || !paths?.size || state.phase !== 'summary' || state.resultCreatorLinking) return
    state.resultCreatorLinking = true
    state.resultCreatorStatus = ''
    try {
      const candidateByPath = new Map(state.candidates.map(candidate => [normalizePathForComparison(candidate.absolutePath), candidate]))
      const creatorSummary = { ...summary, items: summary.items.filter(item => paths.has(normalizePathForComparison(item.absolutePath))) }
      const result = await applySelectedCategories(op, [categoryId], creatorSummary, candidateByPath)
      if (!ownsCurrentOperation(op)) return
      state.resultCreatorStatus = result?.ok ? 'success' : 'failed'
      if (result) state.categoryLinkResult = result
    } catch {
      if (ownsCurrentOperation(op)) state.resultCreatorStatus = 'failed'
    } finally {
      if (currentOp === op) state.resultCreatorLinking = false
    }
  }

  libraryEffects.run(() => watch(librarySessionKey, () => {
    revokeSourceReview()
    if (importing) {
      if (state.phase === 'summary') {
        state.summary = null
        state.showSummary = false
        state.phase = 'importing'
        state.loading = true
      }
      return
    }
    if (active) close()
  }, { flush: 'sync' }))

  return {
    state, setGlobalNotify: setGN,
    registerPageContext,
    getRegisteredContext: (id: string) => reg.get(id),
    getPresentationAllowedResourceTypes: (): readonly string[] | null =>
      state.presentationAllowedResourceTypes === null ? null : [...state.presentationAllowedResourceTypes],
    openForResourcePage: openForRP,
    openSmartImport,
    openFromGlobal: openFromG,
    onTargetPageSelected: onTPS,
    confirm, close, releaseSource, reviewSelection, confirmGeneralSourceSelection, revokeSourceReview, retrySmartImport, linkResultCreatorCategory,
    setGroupingEnabled, setDraftConfirm,
    setMixedPackagingEnabled, setForceSameKindPackaging,
    setMixedPackageSelection, updateMixedPackagePlan,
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
