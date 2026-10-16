/**
 * 第 20 阶段 Round 3 — 文本阅读渲染进程服务
 *
 * 包装 preload 的 9 个文本阅读通道；输入全部为白名单自有 data property
 * （由 preload 侧 IPC 再次校验）。不暴露 filePath/fingerprint 参数。
 */
import type {
  TextEncoding,
  ReadingMode,
  RecoveryAction,
  NovelReadingState,
  UpdateNovelReadingStateInput,
  TextAnchorRef,
  TextSearchMatch,
} from '../types/textReading'

/** preload 暴露的文本阅读 API 形状 */
interface TextReadingApi {
  createTextSession: (input: unknown) => Promise<unknown>
  closeTextSession: (input: unknown) => Promise<unknown>
  closeTextCursor: (input: unknown) => Promise<unknown>
  cancelTextOperation: (input: unknown) => Promise<unknown>
  readTextChunk: (input: unknown) => Promise<unknown>
  buildTextIndex: (input: unknown) => Promise<unknown>
  searchText: (input: unknown) => Promise<unknown>
  updateNovelReadingState: (input: unknown) => Promise<unknown>
  getNovelReadingState: (input: unknown) => Promise<unknown>
}

function getApi(): TextReadingApi | null {
  const w = window as unknown as { electronAPI?: TextReadingApi }
  return w.electronAPI || null
}

export interface CreateTextSessionInput {
  resourceRef: { resourceType: string; resourceId: string | number }
  encoding?: TextEncoding | 'auto'
  expectedStorageBinding?: unknown
}

export interface CreateTextSessionResult {
  ok: boolean
  sessionId?: string
  detected?: string
  encoding?: string
  confidence?: string
  candidates?: Array<{ encoding: string; score: number; preview?: string }>
  fileInfo?: { size: number }
  resumeAnchorRef?: TextAnchorRef
  resumeCharOffset?: number
  encodingChangeToken?: string
  code?: string
  message?: string
}

export interface ReadTextChunkInput {
  sessionId: string
  cursorId?: string
  maxChars?: number
  anchorId?: number
  charOffset?: number
  operationId: string
}

export interface ReadTextChunkResult {
  ok: boolean
  text?: string
  startAnchorRef?: TextAnchorRef
  endAnchorRef?: TextAnchorRef
  truncated?: boolean
  cursorId?: string
  operationId?: string
  code?: string
  message?: string
}

export interface BuildTextIndexResult {
  ok: boolean
  totalChars?: number
  lineCount?: number
  anchorCount?: number
  sparse?: boolean
  operationId?: string
  code?: string
  fallback?: string
  message?: string
}

export interface SearchTextInput {
  sessionId: string
  operationId: string
  query: string
  maxResults?: number
}

export interface SearchTextResult {
  ok: boolean
  matches?: TextSearchMatch[]
  truncated?: boolean
  operationId?: string
  code?: string
  message?: string
}

export interface UpdateReadingStateResult {
  ok: boolean
  state?: NovelReadingState
  code?: string
  currentState?: NovelReadingState
  recoveryToken?: string
  message?: string
}

/** 渲染进程侧直接映射 9 通道；任何 API 缺失时抛错（fail-closed） */
export const textReadingService = {
  createTextSession(input: CreateTextSessionInput): Promise<CreateTextSessionResult> {
    const api = getApi()
    if (!api) throw new Error('文本阅读服务不可用')
    return api.createTextSession(input) as Promise<CreateTextSessionResult>
  },

  closeTextSession(sessionId: string): Promise<{ ok: boolean; code?: string }> {
    const api = getApi()
    if (!api) throw new Error('文本阅读服务不可用')
    return api.closeTextSession({ sessionId }) as Promise<{ ok: boolean; code?: string }>
  },

  closeTextCursor(sessionId: string, cursorId: string): Promise<{ ok: boolean; code?: string }> {
    const api = getApi()
    if (!api) throw new Error('文本阅读服务不可用')
    return api.closeTextCursor({ sessionId, cursorId }) as Promise<{ ok: boolean; code?: string }>
  },

  cancelTextOperation(sessionId: string, operationId: string): Promise<{ ok: boolean; code?: string }> {
    const api = getApi()
    if (!api) throw new Error('文本阅读服务不可用')
    return api.cancelTextOperation({ sessionId, operationId }) as Promise<{ ok: boolean; code?: string }>
  },

  readTextChunk(input: ReadTextChunkInput): Promise<ReadTextChunkResult> {
    const api = getApi()
    if (!api) throw new Error('文本阅读服务不可用')
    return api.readTextChunk(input) as Promise<ReadTextChunkResult>
  },

  buildTextIndex(sessionId: string, operationId: string): Promise<BuildTextIndexResult> {
    const api = getApi()
    if (!api) throw new Error('文本阅读服务不可用')
    return api.buildTextIndex({ sessionId, operationId }) as Promise<BuildTextIndexResult>
  },

  searchText(input: SearchTextInput): Promise<SearchTextResult> {
    const api = getApi()
    if (!api) throw new Error('文本阅读服务不可用')
    return api.searchText(input) as Promise<SearchTextResult>
  },

  updateNovelReadingState(input: UpdateNovelReadingStateInput): Promise<UpdateReadingStateResult> {
    const api = getApi()
    if (!api) throw new Error('文本阅读服务不可用')
    return api.updateNovelReadingState(input) as Promise<UpdateReadingStateResult>
  },

  getNovelReadingState(resourceId: string): Promise<{ ok: boolean; state?: NovelReadingState; resumeCharOffset?: number | null; code?: string }> {
    const api = getApi()
    if (!api) throw new Error('文本阅读服务不可用')
    return api.getNovelReadingState({ resourceId }) as Promise<{ ok: boolean; state?: NovelReadingState; resumeCharOffset?: number | null; code?: string }>
  },
}

export type { ReadingMode, RecoveryAction, NovelReadingState }
