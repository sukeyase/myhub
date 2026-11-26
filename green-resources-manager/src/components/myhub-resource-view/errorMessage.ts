/** Preserve clear IPC/service feedback while replacing missing or empty messages with fallback copy. */
export function errorMessageOrFallback(error: unknown, fallback: string): string {
  const message = error !== null && typeof error === 'object' && 'message' in error
    ? Reflect.get(error, 'message')
    : undefined
  return typeof message === 'string' && message.trim() ? message : fallback
}
