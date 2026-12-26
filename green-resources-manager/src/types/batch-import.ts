/**
 * 批量导入相关类型定义
 *
 * 第六阶段：异步文件夹候选扫描器
 * 本文件定义 ImportScanOptions、ImportCandidate 及相关类型。
 */

/** 导入扫描策略 */
export type ImportScanStrategy =
  | 'all-files'
  | 'folders-as-resources'
  | 'launcher-candidates'

/** 扫描候选项类型 */
export type ImportCandidateKind = 'file' | 'folder'
export type MixedPackageMediaKind = 'still' | 'gif' | 'video'

/** Canonical main-process ResourceClass names returned by Auto-Classify only. */
export type ImportClassifiedResourceType =
  | 'Game' | 'Software' | 'Image' | 'Manga' | 'SingleImage' | 'Video'
  | 'Anime' | 'Novel' | 'Audio' | 'AudioFolder' | 'Website' | 'Other'

/** 扫描警告（脱敏，不暴露内部堆栈） */
export interface ImportWarning {
  /** 警告代码，如 PERMISSION_DENIED、SYMLINK_SKIPPED */
  code: string
  /** 脱敏后的警告消息 */
  message: string
  /** 可选：关联的相对路径（脱敏） */
  path?: string
}

/** 导入扫描选项 */
export interface ImportScanOptions {
  /** 扫描根目录（规范化绝对路径） */
  rootDir: string
  /** 扫描策略 */
  strategy: ImportScanStrategy
  /** 接受的扩展名列表（含 '.' 前缀，小写）。支持 '*' 和 '<folder>' 特殊标记 */
  extensions: string[]
  /** 是否递归扫描（默认 true） */
  recursive?: boolean
}

export type ImportContentRating = 'unknown' | 'general'

/** 单个导入候选项 */
export interface ImportCandidate {
  /** Main-process source policy verdict. */
  contentRating?: ImportContentRating
  /** Opaque main-process identity for a candidate in one selected-source operation. */
  candidateId?: string
  /** 规范化绝对路径 */
  absolutePath: string
  /** 相对于扫描根目录的路径，不得以 '..' 逃逸 */
  relativePath: string
  /** 候选项类型：文件或文件夹 */
  kind: ImportCandidateKind
  /** 文件/文件夹名称（不含路径） */
  name: string
  /**
   * 扩展名（小写，含 '.' 前缀）。
   * 文件夹的 extension 为空字符串 ''。
   */
  extension: string
  /**
   * 建议的资源类型（基于扩展名映射）。
   * 无法匹配时为 null。不得将未知输入直接用作数据库表名。
   */
  suggestedResourceType: string | null
  /** Whitelisted canonical class name; only present for automatic classification. */
  classifiedResourceType?: ImportClassifiedResourceType
  /** Known installers, crash handlers, and uninstallers remain visible but unselected by default. */
  isNoiseCandidate?: boolean
  /** True when the coordinator's targeted page snapshot already contains this path. */
  duplicateInDB?: boolean
  /** 扫描过程中的警告（如无权限、符号链接跳过等），无警告时为 null */
  warning?: ImportWarning | null
}

export interface MixedPackageScanCandidate {
  candidateId: string
  candidate: ImportCandidate
}

export interface MixedPackageCounts {
  still: number
  gif: number
  video: number
}

export interface MixedPackageCardData {
  packageId: string
  relativePath: string
  contentRating?: ImportContentRating
  suggestedTitle: string
  suggestedCreator: string
  /** Scanner-proposed Collections center label; older manifests may omit it. */
  suggestedDisplayName?: string
  mediaKinds: MixedPackageMediaKind[]
  counts: MixedPackageCounts
  members: Record<MixedPackageMediaKind, string[]>
  memberDetails: Array<{
    candidateId: string
    relativePath: string
    name: string
    extension: string
    kind: MixedPackageMediaKind
    contentRating?: ImportContentRating
  }>
  albumCandidateId?: string
  albumEligible: boolean
  autoEligible: boolean
  sameKindEligible: boolean
  defaultStaticMode: 'album' | 'singles'
}

/** Main-owned, selected-source package scan. Membership is addressed only by opaque IDs. */
export interface MixedPackageManifest {
  manifestToken: string
  sourceToken: string
  operationId: number
  packages: MixedPackageCardData[]
  candidates: MixedPackageScanCandidate[]
}

export interface MixedPackagePlan {
  packageId: string
  enabled: boolean
  title: string
  creatorName: string
  /** Editable media-group label, independent from the raw work title. */
  displayName?: string
  staticMode: 'album' | 'singles'
  createOrLinkCategory: boolean
}

export interface SmartPackageCommitWork {
  packageId: string
  title: string
  creatorName: string
  /** Optional for compatibility with callers predating editable group labels. */
  displayName?: string
  staticMode: 'album' | 'singles'
  creatorCategoryName?: string
}

export interface SmartPackageCommitInput {
  manifestToken: string
  sourceToken: string
  operationId: number
  /** Selected opaque candidate IDs; active packages import only their selected ID intersection. */
  selectedCandidateIds: string[]
  confirmedGeneralCandidateIds?: string[]
  packages: SmartPackageCommitWork[]
  categoryIds: string[]
  commonTags: string[]
  /** Frozen C-step/category policy; empty means unrestricted. */
  allowedResourceTypes?: string[]
}

export interface SmartPackageCommitSuccessData {
  resourceResults: Array<{
    resourceId: string
    resourceType: string
    resourceName: string
    candidateIds: string[]
    reused: boolean
  }>
  resourceIds: string[]
  groupIds: string[]
  createdGroupIds: string[]
  pageIds: string[]
  groupPageIds: string[]
  categoryIds: string[]
  createdCreatorCategoryIds: string[]
  resourceCount: number
  createdResourceCount: number
  reusedResourceCount: number
  groupCount: number
  categoryMemberCount: number
  categoryCreatedCount: number
  categoryLinkResult: { ok: true; addedCount: number; skippedCount: number }
  skippedCandidateResults?: Array<{
    candidateIds: string[]
    reason: 'RESOURCE_TYPE_NOT_ALLOWED' | 'UNSUPPORTED_CANDIDATE_TYPE'
  }>
  createdGroupMemberCount: number
  createdGroupResourceCount: number
  createdGroupCompanionCount: number
  referencedExistingGroupMemberCount: number
  categoryChanged: boolean
  tagChanged: boolean
}

export type SmartPackageCommitResult =
  | {
      ok: true
      data: SmartPackageCommitSuccessData
    }
  | { ok: false; code: string; message?: string; failures?: GroupCommitFailureMember[] }

/** 扫描结果 */
export interface ImportScanResult {
  success: true
  candidates: ImportCandidate[]
  warnings: ImportWarning[]
}

/** 扫描错误结果 */
export interface ImportScanError {
  success: false
  code: string
  message: string
}

/** Atomic native file/folder selection and scan request. */
export interface ImportSelectedSourcesInput {
  source: 'files' | 'folder' | 'drop' | 'recent'
  recentRootId?: string
  mode: 'page' | 'auto'
  /** Renderer operation identity; stored with package manifests to reject stale commits. */
  operationId?: number
  pageId?: string
  resourceType?: string
  /** Drop paths obtained from electronAPI.getPathForFile; revalidated in main. */
  paths?: string[]
}

/** Result of an atomic native source selection and scan. */
export type ImportSelectedSourcesResult =
  | {
      success: true
      candidates: ImportCandidate[]
      warnings: ImportWarning[]
      rootPath: string
      sourceToken?: string
      scanProof?: string
      mixedPackageManifest?: MixedPackageManifest
    }
  | { success: false; code: string; message: string }

export interface SqliteBatchResourcePageEntry {
  /** Explicit review of the selected source, separate from resource data. */
  contentRating?: 'general'
  pageId: string
  resourceType: string
  resource: Record<string, unknown>
}

export type SqliteBatchAddResourcesToPagesResult =
  | { ok: true; count: number }
  | { ok: false; code: string; message?: string }

// ============================================================================
// 第七阶段：批量导入请求与摘要
// ============================================================================

/** 批量导入请求（从对话框发送到服务层） */
export interface BatchImportRequest {
  /** 用户选中的候选项（必须使用 ImportCandidate.absolutePath） */
  candidates: ImportCandidate[]
  /** 公共标签（原始输入，由服务层规范化） */
  commonTags: string[]
  /** 扫描根目录绝对路径 */
  rootPath: string
  /** 当前页面资源类型（用于选择正确的 ResourceClass） */
  pageResourceType: string
  /** 目标文件夹 ID（可选，用于将导入的资源归属到指定文件夹） */
  targetFolderId?: string
  /** 是否将文件夹标签合并到导入资源的标签（可选） */
  syncFolderTags?: boolean
}

/** 单条导入结果 */
export interface BatchImportItemResult {
  /** 候选项绝对路径 */
  absolutePath: string
  /** 结果状态 */
  status: 'success' | 'duplicate' | 'skipped' | 'failed'
  /** 资源名称（成功时） */
  resourceName?: string
  /** 失败原因（失败/跳过时） */
  reason?: string
  /** 创建后的资源 ID（成功时） */
  resourceId?: string
  pageId?: string
  resourceType?: string
}

/** 批量导入摘要 */
export interface BatchImportSummary {
  /** 选中的候选项总数 */
  total: number
  /** 成功导入的数量 */
  succeeded: number
  /** 数据库中已存在的数量 */
  duplicate: number
  /** 跳过的数量（批次内重复、类型不匹配等） */
  skipped: number
  /** 失败的数量（创建/保存异常） */
  failed: number
  /** Optional result of applying custom-category memberships after import. */
  categoryLinkResult?: { ok: boolean; addedCount: number; skippedCount?: number; message?: string }
  /** 逐项结果明细 */
  items: BatchImportItemResult[]
  groupIds?: string[]
}
// ============================================================================
// 23B-02 受信批量导入：源选择 / 草稿扫描 / 分组提交类型
// ============================================================================

/** 确认分组中的成员角色字面量（与主进程 VALID_ROLES 一致）。 */
export type ConfirmDraftRole = 'main' | 'cover' | 'alternateVideo' | 'gallery' | 'subtitle' | 'audioTrack' | 'attachment'

/** 提交分组的单个成员：只允许回传 candidateId + role（无路径/表名/类型/id/StorageBinding）。 */
export interface ConfirmDraftMember {
  candidateId: string
  role: ConfirmDraftRole
}

/** 提交的单个候选组。 */
export interface ConfirmDraftGroup {
  groupCandidateId: string
  displayName?: string
  members: ConfirmDraftMember[]
}

export interface GroupDraftCommitInput {
  draftSessionToken: string
  confirmed: ConfirmDraftGroup[]
  confirmedGeneralCandidateIds?: string[]
}

/** 分组成败成员明细。 */
export interface GroupCommitFailureMember {
  candidateId: string
  code: string
}

/** 源选择结果（成功信封）。 */
export type ImportSourceSelectionResult =
  | {
      success: true
      sourceToken: string
      displayPath: string
      kind: 'file' | 'folder'
      name?: string
      extension?: string
      candidate?: ImportCandidate
    }
  | { success: false; code: string; message: string }

/** 受信草稿扫描成功数据。 */
export interface DraftScanSuccessData {
  draftSessionToken: string
  groups: import('./MediaGroup').GroupCandidateData[]
  sourceOpId: string | null
}

export type DraftScanResult =
  | { ok: true; data: DraftScanSuccessData }
  | { ok: false; code: string; message: string }

/** 分组提交成功数据。 */
export interface GroupCommitData {
  createdGroupIds: string[]
  createdCompanionCount: number
  referencedExistingCount: number
  skippedMembers: Array<{ candidateId: string; reason: string }>
  failedMembers: Array<{ candidateId: string; code: string }>
}

/** 分组提交结果。 */
export type GroupCommitResult =
  | { ok: true; data: GroupCommitData }
  | { ok: false; code: string; message: string; failures?: GroupCommitFailureMember[] }

/** 协调器分组草案状态。 */
export interface GroupDraft {
  draftSessionToken: string
  sourceOpId: string | null
  groups: import('./MediaGroup').GroupCandidateData[]
}
