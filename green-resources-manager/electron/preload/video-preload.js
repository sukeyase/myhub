/**
 * ============================================================================
 * 视频播放窗口最小 preload（Round 5B-Fix 2）
 * ============================================================================
 *
 * 视频窗口不再复用主窗口完整 preload（那会把全部 ~130 个 IPC 通道暴露给
 * 视频播放页，且旧代码指向不存在的项目根 preload.js）。
 *
 * 本 preload 只暴露视频播放器页面实际需要的最小能力：
 *   - openExternal(path)：用户点击“使用系统默认程序打开”时，经主进程受控
 *     open-external 通道用系统默认程序打开该视频文件。
 *
 * 不暴露文件系统读写 / 数据库 / shell / 删除 / 设置等任何其他能力。
 * 绝不调用 ipcRenderer.send/invoke 之外的任何主进程能力。
 * ============================================================================
 */

const { contextBridge, ipcRenderer } = require('electron')

const api = {
  /** 用系统默认程序打开本地文件（主进程 open-external 通道受 sender 校验 + 协议白名单） */
  openExternal: (filePath) => ipcRenderer.invoke('open-external', filePath),
}

// 只暴露最小面；不允许渲染进程任意访问 ipcRenderer
contextBridge.exposeInMainWorld('electronAPI', Object.freeze(api))
