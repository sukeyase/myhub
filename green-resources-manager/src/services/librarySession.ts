import { shallowRef } from 'vue'

export interface LibrarySession {
  libraryId: string
  generation: number
}

const active = shallowRef<LibrarySession | null>(null)
const compatibilityScope = 'legacy'

export function librarySessionKey(): string {
  const session = active.value
  return session ? JSON.stringify([session.libraryId, session.generation]) : compatibilityScope
}

export function applyLibrarySession(session: Partial<LibrarySession> | null | undefined): void {
  if (!session || typeof session.libraryId !== 'string' || !session.libraryId ||
      typeof session.generation !== 'number' || !Number.isSafeInteger(session.generation) || session.generation < 0) return
  const current = active.value
  if (current?.libraryId === session.libraryId && current.generation >= session.generation) return
  active.value = { libraryId: session.libraryId, generation: session.generation }
}

export function captureLibrarySession(): () => boolean {
  const captured = active.value
  return () => active.value === captured
}

export async function authorizeNewResourceSource(input: {
  resourcePath: string
  resourceType: string
  resourceId?: string
  coverPath?: string
  storageBinding?: unknown
}): Promise<boolean> {
  const bridge = window.electronAPI
  if (!bridge?.authorizeNewResourceSource) return !bridge?.libraryReviewStatus
  const current = captureLibrarySession()
  try {
    return (await bridge.authorizeNewResourceSource(input)).ok && current()
  } catch {
    return false
  }
}
