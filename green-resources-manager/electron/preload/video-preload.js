/**
 * 视频窗口仅暴露本地打开、已绑定的播放进度、字幕、连续播放和关闭协调。
 * 主进程校验窗口和页面。渲染进程通过不透明句柄切换视频，字幕由主进程发现或经系统对话框选择。
 * 关闭通知固定监听 playback:prepare-video-close。
 */

const { contextBridge, ipcRenderer } = require('electron')

const api = {
  /** 用系统默认程序打开本地文件（主进程 open-external 通道受 sender 校验 + 协议白名单） */
  openExternal: (filePath) => ipcRenderer.invoke('open-external', filePath),
  /** 当前视频窗口只可读写主进程在创建窗口时绑定的单个视频进度。 */
  readPlayback: () => ipcRenderer.invoke('playback:read'),
  beginPlayback: () => ipcRenderer.invoke('playback:begin'),
  updatePlayback: (sample) => ipcRenderer.invoke('playback:update', sample),
  closePlayback: (input) => ipcRenderer.invoke('playback:close', input),
  onVideoPlaybackCloseRequested: (callback) => {
    if (typeof callback !== 'function') return () => {}
    const listener = () => { void callback() }
    ipcRenderer.on('playback:prepare-video-close', listener)
    return () => ipcRenderer.removeListener('playback:prepare-video-close', listener)
  },
  listVideoBookmarks: () => ipcRenderer.invoke('video:bookmarks:list'),
  addVideoBookmark: (input) => ipcRenderer.invoke('video:bookmarks:add', input),
  updateVideoBookmark: (input) => ipcRenderer.invoke('video:bookmarks:update', input),
  deleteVideoBookmark: (input) => ipcRenderer.invoke('video:bookmarks:delete', typeof input === 'string' ? { id: input } : input),
  saveVideoFrame: (input) => ipcRenderer.invoke('video:save-frame', input),
  listVideoEpisodes: () => ipcRenderer.invoke('video:list-episodes'),
  switchVideoEpisode: (id, sample) => ipcRenderer.invoke('video:switch-episode', id, sample),
  loadVideoSubtitles: () => ipcRenderer.invoke('video:load-subtitles'),
  pickVideoSubtitles: () => ipcRenderer.invoke('video:pick-subtitles'),
  videoPlaybackCloseReady: () => ipcRenderer.invoke('playback:video-close-ready'),
}

// 只暴露最小面；不允许渲染进程任意访问 ipcRenderer
contextBridge.exposeInMainWorld('electronAPI', Object.freeze(api))
