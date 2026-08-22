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

/** 单个导入候选项 */
export interface ImportCandidate {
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
  /** 扫描过程中的警告（如无权限、符号链接跳过等），无警告时为 null */
  warning?: ImportWarning | null
}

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
  /** 逐项结果明细 */
  items: BatchImportItemResult[]
}
