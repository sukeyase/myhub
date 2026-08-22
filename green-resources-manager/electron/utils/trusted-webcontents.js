/**
 * ============================================================================
 * 可信 webContents 登记表（第 21 阶段 Round 1 修复：IPC sender 身份校验）
 * ============================================================================
 *
 * 问题：defaultIsTrustedSender 仅依赖 URL / parent / isDestroyed，普通对象只要
 * 伪造 sender.isDestroyed() => false、senderFrame.parent === null、
 * senderFrame.url === 真实应用 file URL 即可通过 —— 没有任何真实窗口身份校验。
 *
 * 本模块建立"真实应用窗口身份"登记表：
 * - 只有主进程在窗口创建时显式登记的真实 webContents（主窗口 / 文件夹窗口 /
 *   视频窗口 / 桌宠窗口）才拥有可信身份；登记以 webContents.id 为键、保存真实
 *   对象引用与**明确角色**（Round 5B-Fix 5）；
 * - 信任判定要求 event.sender 与登记的 webContents 是**同一个对象**
 *   （严格 === 身份），伪造相同 sender.id 的不同对象无法通过；
 * - 角色用于通道级授权（secureHandle 的 allowedRoles）：main / folder / video / pet；
 * - 窗口销毁（closed / destroyed）时必须 unregister —— 销毁后立即失去权限；
 * - unregister 必须传入登记时的**原始 webContents 对象引用**（Round 5B-Fix 5），
 *   禁止传 `{ id }` 临时对象（身份不匹配则拒绝，防止误删同 id 新窗口身份）；
 * - 不依赖任何 renderer 提供的参数（id 来自 event.sender，登记只发生在主进程窗口创建处）；
 * - 纯 Node 模块（不 require electron），可注入测试。
 * ============================================================================
 */

/** 窗口角色常量 */
const ROLE_MAIN = 'main'
const ROLE_FOLDER = 'folder'
const ROLE_VIDEO = 'video'
const ROLE_PET = 'pet'

/** 合法角色集合（register 时校验，缺失 / 未知角色一律拒绝） */
const VALID_ROLES = new Set([ROLE_MAIN, ROLE_FOLDER, ROLE_VIDEO, ROLE_PET])

/** id → { wc, role, page }（真实对象引用 + 明确角色 + 该窗口绑定的页面策略） */
const trusted = new Map()

/**
 * Round 5B-Fix 7：规范化页面策略（由主进程窗口创建处传入，禁止 renderer 声明）。
 * - main/folder：无独立文件路径，策略即角色自身（index 入口 / index+文件夹路由）。
 * - pet/video：必须提供创建窗口时确定的精确页面路径；缺失 → path=null（生产 fail-closed）。
 * @param {string} role
 * @param {{ type?: string, path?: string|null }} [pageSpec]
 * @returns {{ type: string, path: string|null }}
 */
function normalizePageSpec(role, pageSpec) {
  if (role === ROLE_PET || role === ROLE_VIDEO) {
    const p = pageSpec && typeof pageSpec.path === 'string' && pageSpec.path.length > 0
      ? pageSpec.path
      : null
    return { type: role, path: p }
  }
  return { type: role, path: null }
}

/**
 * 登记一个真实窗口的 webContents、明确角色与**该窗口绑定的页面策略**。
 * @param {object} wc - Electron webContents（须有数值 id）
 * @param {string} role - 明确角色：'main' | 'folder' | 'video' | 'pet'
 * @param {{ type?: string, path?: string|null }} [pageSpec] - 该窗口实际允许的页面策略/精确入口
 * @returns {boolean} 是否成功登记（角色缺失/未知、无 id 或已销毁返回 false）
 */
function registerTrustedWebContents(wc, role, pageSpec) {
  if (!VALID_ROLES.has(role)) return false // 禁止缺失或未知角色
  if (!wc || typeof wc.id !== 'number' || Number.isNaN(wc.id)) return false
  if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return false
  trusted.set(wc.id, { wc, role, page: normalizePageSpec(role, pageSpec) })
  return true
}

/**
 * 注销（窗口 closed / destroyed 时调用）。
 * 必须使用登记时的原始 webContents 对象引用（=== 身份）；传 `{ id }` 临时对象
 * 或同 id 的不同对象一律拒绝（返回 false，不影响已登记身份）。
 * @param {object} wc
 * @returns {boolean} 是否确实存在并移除
 */
function unregisterTrustedWebContents(wc) {
  if (!wc || typeof wc.id !== 'number' || Number.isNaN(wc.id)) return false
  const entry = trusted.get(wc.id)
  if (!entry || entry.wc !== wc) return false
  trusted.delete(wc.id)
  return true
}

/**
 * 按 id 获取登记的真实 webContents 对象。
 * @param {number} id
 * @returns {object | null}
 */
function getTrustedWebContents(id) {
  if (typeof id !== 'number') return null
  const entry = trusted.get(id)
  return entry ? entry.wc : null
}

/**
 * 严格身份校验：event.sender 必须是登记的同一个 webContents 对象。
 * @param {object} sender - event.sender
 * @returns {boolean}
 */
function isTrustedSenderObject(sender) {
  return getTrustedEntry(sender) !== null
}

/**
 * Round 5B-Fix 7：获取 sender 的完整登记条目（含绑定页面策略）。
 * 严格 === 身份；未登记 / 同 id 异对象 → null。
 * @param {object} sender - event.sender
 * @returns {{ wc: object, role: string, page: { type: string, path: string|null } } | null}
 */
function getTrustedEntry(sender) {
  if (!sender || typeof sender.id !== 'number' || Number.isNaN(sender.id)) return null
  const entry = trusted.get(sender.id)
  if (!entry || entry.wc !== sender) return null
  return entry
}

/**
 * 获取 sender 的登记角色（严格 === 身份；未登记 / 同 id 异对象 → null）。
 * @param {object} sender - event.sender
 * @returns {string|null} 'main' | 'folder' | 'video' | 'pet' | null
 */
function getTrustedRole(sender) {
  const entry = getTrustedEntry(sender)
  return entry ? entry.role : null
}

/** 已登记 id 列表（测试/诊断用） */
function getTrustedWebContentsIds() {
  return [...trusted.keys()]
}

/** 清空登记表（测试隔离用；生产代码禁止调用） */
function clearTrustedWebContents() {
  trusted.clear()
}

module.exports = {
  ROLE_MAIN,
  ROLE_FOLDER,
  ROLE_VIDEO,
  ROLE_PET,
  VALID_ROLES,
  registerTrustedWebContents,
  unregisterTrustedWebContents,
  getTrustedWebContents,
  isTrustedSenderObject,
  getTrustedRole,
  getTrustedEntry,
  getTrustedWebContentsIds,
  clearTrustedWebContents,
}
