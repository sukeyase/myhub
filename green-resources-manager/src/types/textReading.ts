/**
 * 第 20 阶段 Round 3 — 文本阅读类型定义
 *
 * 与主进程 text-handlers.js / text-session-registry.js / text-chunk-reader.js
 * 以及 preload / global.d.ts 六处契约一致。
 */

/** 受支持编码（Round 1） */
export type TextEncoding =
  | 'utf-8'
  | 'utf-16le'
  | 'utf-16be'
  | 'gb18030'
  | 'big5'
  | 'shift_jis'
  | 'auto'

/** 阅读进度更新模式（v7 §10.1） */
export type ReadingMode =
  | 'bootstrap'
  | 'normal-progress'
  | 'explicit-reset'
  | 'file-change-recovery'
  | 'explicit-encoding-change'

/** 文件变化恢复动作（v7 新增） */
export type RecoveryAction = 'reset' | 'keep-percentage'

/** 阅读状态 6 数值字段白名单 */
export const READING_STATE_NUMERIC_FIELDS = [
  'readProgress',
  'currentPage',
  'currentChapter',
  'readTime',
  'totalWords',
  'totalChars',
] as const

/** 文本文件指纹（严格两键，允许 null） */
export interface TextFileFingerprint {
  size: number
  mtimeMs: number
}

/** 完整阅读状态（恰好 8 键：6 数值 + encoding + fingerprint） */
export interface NovelReadingState {
  readProgress: number
  currentPage: number
  currentChapter: number
  readTime: number
  totalWords: number
  totalChars: number
  encoding: TextEncoding
  textFileFingerprint: TextFileFingerprint | null
}

/** updateNovelReadingState 输入（v7 §10.1，写死） */
export interface UpdateNovelReadingStateInput {
  resourceId: string
  sessionId: string
  mode: ReadingMode
  patch: Partial<Pick<NovelReadingState, (typeof READING_STATE_NUMERIC_FIELDS)[number]>>
  expectedOldState: NovelReadingState
  sourceOpId: string
  reset?: boolean
  recoveryToken?: string
  recoveryAction?: RecoveryAction
  encodingChangeToken?: string
  /** Main-process session-owned page-start anchor, never a raw client offset. */
  resumeAnchorId?: number
}

/** 解码块（R2 三套映射的渲染进程类型副本） */
export interface DecodedBlock {
  blockId: number
  byteStart: number
  byteEnd: number
  text: string
  unitTextCodeUnitStarts: Uint32Array
  unitCodePointStarts: Uint32Array
  unitByteEnds: Uint32Array
  unitCount: number
}

/** 读光标（渲染进程类型副本） */
export interface ReadCursor {
  cursorId: string
  sessionId: string
  generation: number
  byteCursor: number
  charCursor: number
  lineCursor: number
  columnCursor: number
}

/** 锚点引用（服务端权威） */
export interface TextAnchorRef {
  anchorId: number
  sessionId: string
}

/** 搜索匹配 */
export interface TextSearchMatch {
  text: string
  charOffset: number
  line: number
  column: number
  anchorRef: TextAnchorRef
}

/** 阅读进度保存调度参数 */
export interface ProgressSaveRequest {
  resourceId: string
  sessionId: string
  mode: ReadingMode
  patch: Partial<Pick<NovelReadingState, (typeof READING_STATE_NUMERIC_FIELDS)[number]>>
  recoveryToken?: string
  recoveryAction?: RecoveryAction
  encodingChangeToken?: string
  /** Main-process session-owned page-start anchor, never a raw client offset. */
  resumeAnchorId?: number
}
