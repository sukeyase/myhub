'use strict'

/** Return true only for a complete, parseable HTTP(S) URL suitable for shell.openExternal. */
function isAllowedExternalHttpUrl(value) {
  if (typeof value !== 'string') return false
  const input = value.trim()
  if (!/^https?:\/\//i.test(input)) return false

  try {
    const parsed = new URL(input)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname !== ''
  } catch {
    return false
  }
}

module.exports = { isAllowedExternalHttpUrl }
