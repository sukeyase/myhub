const { desktopCapturer, dialog } = require('electron')
const { secureHandle } = require('../utils/ipc-gate')
const fs = require('fs')
const path = require('path')
const windowsUtils = require('../utils/windows-utils')
const { getScreenshotGameOwner } = require('./game-process')

const systemWindowName = /desktop|taskbar|start menu|myhub|electron|chrome|browser|system|windows|notification|通知/i
const previewSize = { width: 200, height: 150 }
const captureSize = { width: 1920, height: 1080 }
const imageFormats = new Set(['png', 'jpg', 'jpeg', 'webp'])
const imageEncodingWorld = 1001

function getWindowSources(thumbnailSize) {
  return desktopCapturer.getSources({ types: ['window'], thumbnailSize })
}

function isApplicationWindow(source) {
  return Boolean(source.name?.trim()) && !systemWindowName.test(source.name)
}

function normalizeTitle(title) {
  return typeof title === 'string' ? title.trim().normalize('NFC') : ''
}

function selectSource(sources, titles) {
  const names = [...new Set(titles.map(normalizeTitle).filter(Boolean))]
  for (const title of names) {
    const exact = sources.filter(source => normalizeTitle(source.name) === title)
    if (exact.length === 1) return exact[0]
  }

  const related = sources.filter(source => {
    if (!isApplicationWindow(source)) return false
    const name = normalizeTitle(source.name)
    return name.length >= 4 && names.some(title =>
      title.length >= 4 && (name.includes(title) || title.includes(name)))
  })
  return related.length === 1 ? related[0] : null
}

function chooseWindowForGame(sources, game) {
  const titles = Array.isArray(game.windowTitles) ? game.windowTitles : []
  return selectSource(sources, titles) ?? sources.find(isApplicationWindow)
}

async function selectGameWindow(sources, runningGames) {
  if (process.platform === 'win32') {
    const { owners, foregroundSourceId } = await windowsUtils.getWindowSourceOwners(sources.map(source => source.id))
    const focused = sources.find(source => source.id === foregroundSourceId)
    const foregroundGame = focused && runningGames.find(([, game]) => owners.get(focused.id) === game.pid && game.isCurrent())
    if (foregroundGame) {
      const [gameId, game] = foregroundGame
      return { gameId, game, source: focused }
    }

    for (const [gameId, game] of runningGames) {
      if (!game.isCurrent()) continue
      const ownedSources = sources.filter(source => owners.get(source.id) === game.pid)
      const source = chooseWindowForGame(ownedSources, game)
      if (source) return { gameId, game, source }
    }
    return null
  }

  // DesktopCapturer has no cross-platform PID API. Use exact, unambiguous launch-time titles.
  for (const [gameId, game] of runningGames) {
    if (!game.isCurrent()) continue
    const titles = game.windowTitles.map(normalizeTitle).filter(Boolean)
    const exact = sources.filter(source => titles.includes(normalizeTitle(source.name)))
    if (exact.length === 1) return { gameId, game, source: exact[0] }
  }
  return null
}

function getScreenshotsDirectory(appInstance) {
  const documents = appInstance.getPath('documents')
  const previous = path.join(documents, 'Butter Manager', 'Screenshots')
  return fs.existsSync(previous) ? previous : path.join(documents, '藏宝箱', 'Screenshots')
}

function screenshotPart(value) {
  return String(value).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim()
}

function prepareGameDirectory(base, gameId, gameName) {
  const prefix = screenshotPart(gameId) + '_'
  const folderName = prefix + screenshotPart(gameName)
  const expected = path.join(base, folderName)
  if (fs.existsSync(expected)) return expected

  if (fs.existsSync(base)) {
    const previous = fs.readdirSync(base, { withFileTypes: true })
      .find(entry => entry.isDirectory() && entry.name.startsWith(prefix))
    if (previous) {
      const previousPath = path.join(base, previous.name)
      try {
        fs.renameSync(previousPath, expected)
        return expected
      } catch {
        return fs.existsSync(previousPath) ? previousPath : expected
      }
    }
  }

  fs.mkdirSync(expected, { recursive: true })
  return expected
}

function timestampForFile(now) {
  const pad = value => String(value).padStart(2, '0')
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())]
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad)
  return date.join('-') + '_' + time.join('-')
}

function writeScreenshot(directory, gameName, format, buffer) {
  const stem = (screenshotPart(gameName) || 'Screenshot') + '_' + timestampForFile(new Date())
  for (let attempt = 1; ; attempt++) {
    const suffix = attempt === 1 ? '' : '_' + attempt
    const filename = stem + suffix + '.' + format
    const filepath = path.join(directory, filename)
    try {
      fs.writeFileSync(filepath, buffer, { flag: 'wx' })
      return { filename, filepath }
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
}

// Runs in the initiating app renderer's isolated world. Electron's NativeImage does not encode WebP.
async function encodeWebpInChromium(pngBase64, quality) {
  const png = Uint8Array.from(atob(pngBase64), character => character.charCodeAt(0))
  const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }))
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d').drawImage(bitmap, 0, 0)
    const encoded = await canvas.convertToBlob({ type: 'image/webp', quality })
    if (encoded.type !== 'image/webp') throw new Error('无法编码 WebP 截图')

    const bytes = new Uint8Array(await encoded.arrayBuffer())
    let result = ''
    for (let index = 0; index < bytes.length; index += 32768) {
      result += String.fromCharCode(...bytes.subarray(index, index + 32768))
    }
    return btoa(result)
  } finally {
    bitmap.close()
  }
}

async function encodeScreenshot(thumbnail, format, quality, sender) {
  if (thumbnail.isEmpty()) throw new Error('无法获取游戏窗口图像')

  const requestedQuality = Number(quality)
  const imageQuality = Number.isFinite(requestedQuality)
    ? Math.min(100, Math.max(1, Math.round(requestedQuality)))
    : 90
  if (format === 'jpg' || format === 'jpeg') return thumbnail.toJPEG(imageQuality)
  const png = thumbnail.toPNG()
  if (format === 'png') return png

  if (!sender || typeof sender.executeJavaScriptInIsolatedWorld !== 'function') {
    throw new Error('无法编码 WebP 截图')
  }
  const pngBase64 = JSON.stringify(png.toString('base64'))
  const code = '(' + encodeWebpInChromium.toString() + ')(' + pngBase64 + ',' + imageQuality / 100 + ')'
  const encoded = await sender.executeJavaScriptInIsolatedWorld(imageEncodingWorld, [{ code }])
  const webp = Buffer.from(encoded, 'base64')
  if (webp.toString('ascii', 0, 4) !== 'RIFF' || webp.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('无法编码 WebP 截图')
  }
  return webp
}

function authorizedRunningGames(request) {
  return Object.entries(request ?? {}).flatMap(([lookupKey, game]) => {
    const gameId = typeof game?.id === 'string' ? game.id : lookupKey
    const owner = getScreenshotGameOwner(gameId, game?.pid)
    if (!owner) return []

    const gameName = typeof game.gameName === 'string' ? game.gameName : owner.gameName
    const windowTitles = process.platform === 'win32' && Array.isArray(game.windowTitles)
      ? [...owner.windowTitles, ...game.windowTitles]
      : owner.windowTitles
    return [[gameId, { pid: game.pid, gameName, windowTitles, isCurrent: owner.isCurrent }]]
  })
}
async function takeScreenshot({ customDirectory, format, quality, runningGamesInfo, appInstance, sender }) {
  try {
    const runningGames = authorizedRunningGames(runningGamesInfo)
    if (!runningGames.length) throw new Error('没有运行中的游戏')

    const sources = await getWindowSources(captureSize)
    if (!sources.length) throw new Error('无法获取窗口源')

    const match = await selectGameWindow(sources, runningGames)
    if (!match) throw new Error('未找到任何运行中游戏的窗口')

    const { gameId, game, source } = match
    if (!game.isCurrent()) throw new Error('未找到任何运行中游戏的窗口')
    const gameName = game.gameName || gameId || source.name
    const requestedFormat = String(format).toLowerCase()
    const imageFormat = imageFormats.has(requestedFormat) ? requestedFormat : 'png'
    const buffer = await encodeScreenshot(source.thumbnail, imageFormat, quality, sender)
    if (!game.isCurrent()) throw new Error('未找到任何运行中游戏的窗口')

    const custom = typeof customDirectory === 'string' ? customDirectory.trim() : ''
    const base = custom || getScreenshotsDirectory(appInstance)
    const screenshotsDir = prepareGameDirectory(base, gameId, gameName)
    const file = writeScreenshot(screenshotsDir, gameName, imageFormat, buffer)
    return {
      success: true,
      ...file,
      windowName: source.name,
      gameFolder: path.basename(screenshotsDir),
      screenshotsDir,
      matchedGame: gameName,
      gameId: gameId,
    }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

async function chooseScreenshotsDirectory(getMainWindow) {
  const window = getMainWindow()
  const options = { title: '选择截图保存目录', properties: ['openDirectory', 'createDirectory'] }
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  return result.canceled ? null : result.filePaths[0] ?? null
}

function previewForSource(source) {
  return { id: source.id, name: source.name, thumbnail: source.thumbnail.toDataURL() }
}

async function getAvailableWindows() {
  try {
    const sources = await getWindowSources(previewSize)
    return { success: true, windows: sources.filter(isApplicationWindow).map(previewForSource) }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

async function getActiveWindow() {
  try {
    const sources = await getWindowSources(previewSize)
    if (!sources.length) return { success: false, error: '无法获取窗口信息' }

    const candidates = sources.filter(isApplicationWindow)
    let source = candidates[0]
    if (process.platform === 'win32' && candidates.length) {
      try {
        const { foregroundSourceId } = await windowsUtils.getWindowSourceOwners(candidates.map(candidate => candidate.id))
        source = candidates.find(candidate => candidate.id === foregroundSourceId) ?? source
      } catch {
        // Keep the available-window fallback when the foreground probe fails.
      }
    }
    return source
      ? { success: true, window: previewForSource(source) }
      : { success: false, error: '未找到活跃窗口' }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

function registerIpcHandlers(ipcMain, getMainWindow, appInstance) {
  secureHandle(ipcMain, 'take-screenshot', (event, customDirectory, format = 'png', quality = 90, runningGamesInfo = {}) =>
    takeScreenshot({ customDirectory, format, quality, runningGamesInfo, appInstance, sender: event.sender }))
  secureHandle(ipcMain, 'get-screenshots-directory', () => getScreenshotsDirectory(appInstance))
  secureHandle(ipcMain, 'set-screenshots-directory', () => chooseScreenshotsDirectory(getMainWindow))
  secureHandle(ipcMain, 'get-available-windows', getAvailableWindows)
  secureHandle(ipcMain, 'get-active-window', getActiveWindow)
}

module.exports = { registerIpcHandlers }
