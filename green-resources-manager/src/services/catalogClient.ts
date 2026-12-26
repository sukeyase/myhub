import { librarySessionKey } from './librarySession'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'

export interface CatalogRef {
  libraryId: string
  resourceType: string
  resourceId: string
}

export interface CatalogItem {
  ref: CatalogRef
  name: string
  tags: string[]
  authors: string[]
  series: string | null
  format: string | null
  source: string | null
  date: string | null
  progress: number | null
  availability: string
  favorite: boolean
  lockedFields: string[]
}

export const catalogTypes = {
  games: '游戏', software: '软件', manga: '漫画', singleImage: '图片', video: '视频',
  videoFolder: '动画', novel: '小说', website: '网站', audio: '音频', other: '其他',
}
export const catalogAvailability = {
  available: '可用', missing: '文件缺失', offline: '设备离线', unavailable: '不可访问', unchecked: '未检查',
}
export const catalogStatuses: Record<string, string> = {
  ...catalogAvailability,
  watching: '监视中', limited: '部分扫描', stopped: '已停止',
  declined: '已取消确认', cancelled: '已取消', complete: '已完成',
  candidate: '同尺寸候选', 'matching-content': '内容一致',
}
export const catalogKey = (ref: CatalogRef) => JSON.stringify([ref.libraryId, ref.resourceType, ref.resourceId])
export const catalogType = (type: string) => catalogTypes[type as keyof typeof catalogTypes] ?? '资源'
export const catalogStatus = (status: string) => catalogStatuses[status] ?? '状态未知'
export const catalogTerms = (value: string) => [...new Set(value.split(/[,，、]/u).map(term => term.trim()).filter(Boolean))]

export interface CatalogFilters {
  keyword?: string
  includeTags?: string[]
  excludeTags?: string[]
  authors?: string[]
  series?: string[]
  formats?: string[]
  sources?: string[]
  dateFrom?: string
  dateTo?: string
  progressMin?: number
  progressMax?: number
  availability?: string[]
  resourceTypes?: string[]
  favorite?: boolean
}

interface Session {
  sessionId: string
  libraryId: string
  scope: 'public'
}

export interface SavedFilter { id: string; name: string; filters: CatalogFilters }
export interface Monitor {
  monitorId: string
  status: string
  counts: { files: number; added: number; changed: number; removed: number }
}
export interface Relation { ref: CatalogRef; name: string; kind: string; direction: 'incoming' | 'outgoing' }
export interface Suggestion { ref: CatalogRef; name: string; reasons: { code: string; detail?: string }[] }
export interface Progress { ref: CatalogRef; name: string; position: number; duration?: number | null }
export interface DuplicateGroup { status: string; items: CatalogRef[] }

type QueryPage = { items: CatalogItem[]; page: number; pageSize: number }
type QueryResponse = QueryPage & (
  | { partial?: false; total: number }
  | { partial: true; continuationId: string }
)

interface CatalogActions {
  status: object
  query: QueryResponse
  statistics: { total: number; favorites: number; byType: Record<string, number>; byAvailability: Record<string, number> }
  savedFilters: { items: SavedFilter[] }
  saveFilter: { filter: SavedFilter }
  deleteFilter: { deleted: boolean }
  batchTags: { changed: number }
  setLock: { lockedFields: string[] }
  monitorStart: { status: string }
  monitorStatus: { monitors: Monitor[] }
  monitorStop: { status: string }
  rescan: { status: string }
  health: { status: string; items: (CatalogRef & { status: string })[] }
  duplicates: { status: string; groups: DuplicateGroup[]; skipped: number }
  cancelScan: { status: string }
  link: { changed: boolean }
  unlink: { changed: boolean }
  relations: { items: Relation[] }
  feedback: { recorded: boolean }
  continue: { items: Progress[] }
  suggestions: { items: Suggestion[] }
}

type Failure = { ok: false; code: string }
type Result<T> = ({ ok: true } & T) | Failure
type Bridge = (input: Record<string, unknown>) => Promise<unknown>
const api = () => (window.electronAPI as (typeof window.electronAPI & { catalogTools?: Bridge }) | undefined)
export const hasCatalogTools = () => typeof api()?.catalogTools === 'function'
let cached: { libraryKey: string; session: Session } | undefined
let pending: { libraryKey: string; request: Promise<Result<Session>> } | undefined
let epoch = 0

export function retireCatalogSession() {
  cached = undefined
  pending = undefined
  epoch++
}

async function send<T>(input: Record<string, unknown>, current: () => boolean): Promise<Result<T>> {
  if (!current() || isDisguiseModeEnabled()) return { ok: false, code: 'CATALOG_SESSION_ENDED' }
  try {
    const result = await api()?.catalogTools?.(input) as Result<T> | undefined
    if (!current() || isDisguiseModeEnabled()) return { ok: false, code: 'CATALOG_SESSION_ENDED' }
    if (result?.ok === true) return result
    return { ok: false, code: result?.code ?? 'CATALOG_UNAVAILABLE' }
  } catch {
    return { ok: false, code: 'CATALOG_UNAVAILABLE' }
  }
}

export async function openCatalogSession(): Promise<Result<Session>> {
  const libraryKey = librarySessionKey()
  const currentEpoch = epoch
  const current = () => libraryKey === librarySessionKey() && currentEpoch === epoch
  if (pending?.libraryKey === libraryKey) return pending.request
  async function open(): Promise<Result<Session>> {
    if (cached?.libraryKey === libraryKey) {
      const session = cached.session
      const result = await send<object>({ action: 'status', sessionId: session.sessionId, libraryId: session.libraryId }, current)
      if (result.ok === true) return { ok: true, ...session }
      if (result.code !== 'CATALOG_SESSION_ENDED' || !current()) return result
    }
    const result = await send<Session>({ action: 'session' }, current)
    if (result.ok === false) return result
    if (result.scope !== 'public' || typeof result.sessionId !== 'string' || !result.sessionId ||
        typeof result.libraryId !== 'string' || !result.libraryId) return { ok: false, code: 'CATALOG_UNAVAILABLE' }
    cached = { libraryKey, session: { sessionId: result.sessionId, libraryId: result.libraryId, scope: result.scope } }
    return result
  }
  const request = open()
  pending = { libraryKey, request }
  try {
    return await request
  } finally {
    if (pending?.request === request) pending = undefined
  }
}

export async function catalogRequest<A extends keyof CatalogActions>(
  session: Session, action: A, input: Record<string, unknown> = {},
  ownsRequest: () => boolean = () => true,
): Promise<Result<CatalogActions[A]>> {
  const current = () => ownsRequest() &&
    cached?.libraryKey === librarySessionKey() && cached.session.sessionId === session.sessionId
  const result = await send<CatalogActions[A]>({ ...input, action, sessionId: session.sessionId, libraryId: session.libraryId }, current)
  if (result.ok === false && result.code === 'CATALOG_SESSION_ENDED' && current()) retireCatalogSession()
  return result
}

export type CatalogSession = Session
export type CatalogAction = keyof CatalogActions
export type CatalogResult<A extends CatalogAction> = Result<CatalogActions[A]>
