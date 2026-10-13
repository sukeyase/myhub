/**
 * 共享相对路径校验（Phase 17 基础层）
 *
 * 从 storage-binding-service 的内部闭包函数抽取而来（v4 设计 §0.5.2 / §6.2）：
 * storage-binding-service 的 create/resolve/rebind 与 availability-resolver 必须
 * 复用本模块导出的 validateRelativePath，严禁保留第二份复制实现。
 *
 * 行为与抽取前完全一致：
 *   - 空字符串合法（卷根目录本身）
 *   - 非字符串拒绝
 *   - 绝对路径拒绝
 *   - 以 ".." / "../" / "..\" 开头拒绝
 *   - 盘符绝对路径（C:\ …）拒绝
 *   - UNC（\\server\share 与 //server/share）拒绝
 *   - 普通相对路径允许
 *
 * 纯函数：无数据库、文件系统或全局状态副作用。
 */

const path = require('path')

/**
 * @param {unknown} relativePath
 * @param {object} [pathApi] - path 模块（默认 path.win32）
 * @returns {boolean}
 */
function validateRelativePath(relativePath, pathApi) {
  const api = pathApi || path.win32

  if (typeof relativePath !== 'string') return false
  // 空字符串表示卷根目录本身，合法
  if (relativePath === '') return true
  // 不得是绝对路径
  if (api.isAbsolute(relativePath)) return false
  // 不得以 .. 开头
  if (relativePath === '..' || relativePath.startsWith('..\\') || relativePath.startsWith('../')) return false
  // 不得包含盘符
  if (/^[a-zA-Z]:[/\\]/.test(relativePath)) return false
  // 不得是 UNC
  if (relativePath.startsWith('\\\\') || relativePath.startsWith('//')) return false
  return true
}

module.exports = { validateRelativePath }
