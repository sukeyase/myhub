/**
 * Shared preload.js path resolver.
 *
 * Used by main-window.js and folder-window.js to locate the preload script
 * in both dev (Vite) and production (packaged) environments.
 */

const path = require('path')
const { app } = require('electron')

/**
 * @param {boolean} isDev
 * @returns {string} Resolved absolute path to preload.js
 */
function resolvePreloadPath(isDev) {
  if (isDev) {
    return path.join(__dirname, '../preload.js')
  }
  const fs = require('fs')
  const appPath = app.getAppPath()
  const possiblePaths = [
    path.join(appPath, 'electron', 'preload.js'),
    path.join(appPath, 'preload.js'),
    path.join(__dirname, '../preload.js'),
  ]
  const found = possiblePaths.find(p => fs.existsSync(p))
  if (!found) {
    console.warn('[resolve-preload-path] not found, tried:', possiblePaths)
  }
  return found || possiblePaths[0]
}

module.exports = { resolvePreloadPath }
