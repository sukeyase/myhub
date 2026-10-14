const fs = require('node:fs')
const path = require('node:path')

/** Pure eligibility only: do not normalize away case, symlinks or path components. */
function isUnboundPosixResourcePath(binding, originalPath) {
  return binding == null && typeof originalPath === 'string' &&
    path.posix.isAbsolute(originalPath) && !originalPath.startsWith('//') && !originalPath.includes('\0')
}

/** POSIX resources use their existing absolute path; Windows volume bindings are not portable. */
function resolveLocalResourcePath(binding, originalPath) {
  if (binding != null) {
    return { success: false, error: { code: 'UNSUPPORTED', message: '此系统不支持 Windows 磁盘绑定' } }
  }
  if (!isUnboundPosixResourcePath(binding, originalPath)) {
    return { success: false, error: { code: 'INVALID_ARGUMENT', message: '需要本地绝对路径' } }
  }
  try {
    const stat = fs.statSync(originalPath)
    if (stat.isFile() || stat.isDirectory()) return { success: true, status: 'AVAILABLE', resolvedPath: originalPath }
  } catch (_) { /* Missing or inaccessible local resources share the normal recovery result. */ }
  return { success: true, status: 'RESOURCE_NOT_FOUND', binding: null }
}

module.exports = { resolveLocalResourcePath, isUnboundPosixResourcePath }
