/** Native paths are returned unchanged; whitespace-only replies are not selections. */
export function selectedSettingsPath(reply: unknown): string | null {
  return typeof reply === 'string' && reply.trim().length > 0 ? reply : null
}

type SaveDataPickerReply =
  | { kind: 'cancelled' | 'unsupported' | 'invalid' }
  | { kind: 'failed'; error: string }
  | { kind: 'selected'; directory: string; message: string; copiedFiles: number }

export function readSaveDataPickerReply(reply: unknown): SaveDataPickerReply {
  if (reply === null || reply === undefined) return { kind: 'cancelled' }
  if (typeof reply !== 'object') return { kind: 'invalid' }
  const record = reply as Record<string, unknown>
  if (record.success === false) {
    if (record.code === 'STORAGE_RELOCATION_UNSUPPORTED') return { kind: 'unsupported' }
    return { kind: 'failed', error: typeof record.error === 'string' ? record.error : '' }
  }
  const directory = selectedSettingsPath(record.directory)
  if (record.success !== true || directory === null) return { kind: 'invalid' }
  return {
    kind: 'selected', directory,
    message: typeof record.message === 'string' ? record.message : '',
    copiedFiles: typeof record.copiedFiles === 'number' && Number.isFinite(record.copiedFiles)
      ? Math.max(0, record.copiedFiles) : 0,
  }
}
