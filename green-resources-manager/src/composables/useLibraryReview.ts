import { applyLibrarySession, type LibrarySession } from '../services/librarySession'

export type LibraryReviewState = 'loading' | 'pending' | 'active' | 'completed' | 'skipped' | 'unavailable'
export type RuleMode = 'general' | 'protected'
export type ReviewGroup = 'directory' | 'type' | 'batch'
export interface ReviewItem {
  id: string
  type: string
  title?: string
  classification: 'general' | 'protected' | 'unknown'
  confirmed: boolean
}

type Failure = { ok: false; code: string }
type Result<T = object> = Promise<({ ok: true } & T) | Failure>
type StateResult = Result<{ state: Exclude<LibraryReviewState, 'loading' | 'unavailable'>; scheduled?: boolean } & Partial<LibrarySession>>

export interface LibraryReviewBridge {
  authorizeNewResourceSource?: (input: { resourcePath: string; resourceType: string; resourceId?: string; coverPath?: string; storageBinding?: unknown }) => Result
  onLibrarySessionChanged?: (callback: (session: LibrarySession) => void) => () => void
  libraryReviewStatus?: () => StateResult
  libraryReviewAction?: (state: 'active' | 'skipped' | 'completed' | 'schedule') => StateResult
  libraryReviewList?: (input: { group: ReviewGroup; page: number; label?: string }) => Result<{
    groups: { label: string; count: number }[]
    items: ReviewItem[]
    total: number
  }>
  libraryReviewConfirm?: (input: { items: Pick<ReviewItem, 'id' | 'type'>[]; acknowledged: true }) => Result
  libraryReviewRules?: () => Result<{ rules: { path: string; mode: RuleMode }[] }>
  libraryReviewChooseRule?: (mode: RuleMode) => Result
  libraryReviewRemoveRule?: (path: string) => Result
}

export async function readLibraryReview(api = window.electronAPI): Promise<LibraryReviewState> {
  if (!api?.libraryReviewStatus) return 'completed'
  try {
    const result = await api.libraryReviewStatus()
    if (result.ok) applyLibrarySession(result)
    return result.ok && ['pending', 'active', 'completed', 'skipped'].includes(result.state) ? result.state : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

export async function changeLibraryReview(state: 'active' | 'skipped' | 'completed') {
  const result = await window.electronAPI?.libraryReviewAction?.(state)
  if (result?.ok) window.location.reload()
  return result
}
