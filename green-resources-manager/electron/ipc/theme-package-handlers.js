/**
 * 主题包只读 IPC 处理器（第 21 阶段 §10.6-18；Round 1 修复：真实窗口身份校验）
 *
 * 通道：themePackages:list / themePackages:get
 *
 * sender 信任模型（Round 1 修复：不再仅依赖 URL / parent / isDestroyed）：
 * 1. event.sender.id 必须已由主进程窗口创建处登记（trusted-webcontents 登记表，
 *    仅主窗口 / 文件夹窗口的真实 webContents）；
 * 2. event.sender 必须与登记的 webContents 是**同一个对象**（严格身份，伪造同 id
 *    对象无法通过）；窗口销毁（closed）时注销 → 立即失去权限；
 * 3. sender / mainFrame / senderFrame 任一缺失或销毁均拒绝；
 * 4. senderFrame 必须与 sender.mainFrame 严格同一对象（顶层主帧身份，子 frame 拒绝）；
 * 5. senderFrame.parent === null（顶层帧）；
 * 6. validateSenderFrame 精确校验应用入口 / dev origin（现有规则不变）；
 * 7. 不通过 renderer 提供的任何参数决定可信 id；不把任意 file:// 页面加入白名单；
 * 8. 对外错误只返回公开错误码（theme.invalid / theme.missing / theme.tooLarge / theme.unsafe）。
 *
 * 主题根通过 options.getThemesRoot() 注入（main.js 传 SaveData/Themes；测试传临时目录）。
 */

const path = require('path')
const { validateSenderFrame } = require('../utils/validate-sender-frame')
const { isTrustedSenderObject } = require('../utils/trusted-webcontents')
const { secureHandle } = require('../utils/ipc-gate')
const loader = require('../services/theme-package-loader')

/** 未授权响应：沿用主题包 error 信封，只返回公开错误码，不泄露任何路径 */
function denyTheme() {
  return { ok: false, error: 'theme.invalid' }
}

/**
 * 默认严格 sender 校验（真实窗口身份 + 主帧身份 + 精确 URL）：
 * - sender 必须是已登记的真实 webContents 对象（同一对象身份）；
 * - sender 未销毁；mainFrame 存在；
 * - senderFrame === sender.mainFrame（严格同一对象；子 frame 拒绝）；
 * - senderFrame.parent === null（顶层帧）；
 * - validateSenderFrame（精确应用入口 / dev origin）。
 * @param {unknown} event
 * @returns {boolean}
 */
function defaultIsTrustedSender(event) {
  const e = event
  if (!e || !e.sender) return false
  // 1. 登记身份：必须是主进程窗口创建处登记的同一个 webContents 对象
  if (!isTrustedSenderObject(e.sender)) return false
  // 2. sender 未销毁
  if (typeof e.sender.isDestroyed === 'function' && e.sender.isDestroyed()) return false
  // 3. mainFrame 必须存在
  if (!e.sender.mainFrame) return false
  // 4. senderFrame 必须与 sender.mainFrame 严格同一对象（顶层主帧身份）
  if (e.senderFrame !== e.sender.mainFrame) return false
  // 5. 顶层帧（子 frame 拒绝）
  if (!e.senderFrame || e.senderFrame.parent !== null) return false
  // 6. URL 必须为精确应用入口 / dev origin
  if (typeof e.senderFrame.url !== 'string') return false
  return validateSenderFrame(e)
}

/**
 * 注册只读主题包 IPC 处理器。
 * @param {{ handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown> | unknown) => void }} ipcMain
 * @param {{ getThemesRoot: () => string | null, isTrustedSender?: (event: unknown) => boolean }} options
 */
function registerIpcHandlers(ipcMain, options) {
  const getThemesRoot = options.getThemesRoot
  const isTrusted = options.isTrustedSender || defaultIsTrustedSender

  const guard = (event) => {
    if (!isTrusted(event)) {
      return { ok: false, error: 'theme.invalid' }
    }
    return { ok: true }
  }

  const resolveRoot = () => {
    try {
      const root = getThemesRoot()
      if (!root || typeof root !== 'string' || root.length === 0) return null
      return root
    } catch {
      return null
    }
  }

  secureHandle(ipcMain, 'themePackages:list', async (event) => {
    try {
      const g = guard(event)
      if (!g.ok) return { ok: false, error: g.error }
      const root = resolveRoot()
      if (!root) return { ok: false, error: 'theme.missing' }
      const result = loader.listThemePackages({ themesRoot: root })
      if (!result.ok) return { ok: false, error: result.error }
      // 只返回脱敏摘要（id/name/base），不泄漏任何路径
      return { ok: true, themes: result.themes }
    } catch {
      return { ok: false, error: 'theme.invalid' }
    }
  }, { deny: denyTheme })

  secureHandle(ipcMain, 'themePackages:get', async (event, themeId) => {
    try {
      const g = guard(event)
      if (!g.ok) return { ok: false, error: g.error }
      if (typeof themeId !== 'string' || !loader.isValidThemeId(themeId)) {
        return { ok: false, error: 'theme.invalid' }
      }
      const root = resolveRoot()
      if (!root) return { ok: false, error: 'theme.missing' }
      const loaded = loader.loadThemePackage(path.join(root, themeId), { themesRoot: root })
      if (!loaded.ok) return { ok: false, error: loaded.error }
      // 返回摘要：去掉 colors/background.resolvedPath 等内部字段？保留 id/name/base/可选外观字段，
      // 始终不返回绝对路径（resolvedPath 不下发）。
      const theme = {
        id: loaded.theme.id,
        name: loaded.theme.name,
        base: loaded.theme.base,
        fileCount: loaded.theme.fileCount,
        totalSize: loaded.theme.totalSize,
      }
      for (const key of ['radius', 'shadow', 'density', 'iconPack', 'covers', 'oversizedRefs']) {
        if (loaded.theme[key] !== undefined) theme[key] = loaded.theme[key]
      }
      if (loaded.theme.fontScale !== undefined) theme.fontScale = loaded.theme.fontScale
      if (loaded.theme.colors) theme.colors = loaded.theme.colors
      if (loaded.theme.background) {
        theme.background = { source: 'theme', path: loaded.theme.background.path }
        if (loaded.theme.background.fit) theme.background.fit = loaded.theme.background.fit
        if (loaded.theme.background.fixed !== undefined) theme.background.fixed = loaded.theme.background.fixed
        if (loaded.theme.background.blur !== undefined) theme.background.blur = loaded.theme.background.blur
        if (loaded.theme.background.overlayOpacity !== undefined) theme.background.overlayOpacity = loaded.theme.background.overlayOpacity
      }
      return { ok: true, theme }
    } catch {
      return { ok: false, error: 'theme.invalid' }
    }
  }, { deny: denyTheme })
}

module.exports = { registerIpcHandlers, defaultIsTrustedSender }
