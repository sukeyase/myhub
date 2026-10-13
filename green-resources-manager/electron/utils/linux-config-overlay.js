'use strict'

const fs = require('fs')
const path = require('path')
const dataRoot = require('./data-root')

function ordinaryDirectory(directory) {
  const stat = fs.lstatSync(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error('Configuration directory must be an ordinary directory')
  }
}

function getConfigOverlayRoot() {
  return path.join(dataRoot.resolveDataRoot(), 'configs')
}

// Seed defaults only. Never migrate user data, follow links, overwrite an edit,
// or fall back to an installation directory when the writable root fails.
function initializeConfigOverlay(sourceRoot) {
  if (!dataRoot.isPackagedLinux()) return
  ordinaryDirectory(sourceRoot)
  const root = dataRoot.resolveDataRoot()
  fs.mkdirSync(root, { recursive: true })
  ordinaryDirectory(root)
  const destination = getConfigOverlayRoot()

  function copyMissing(source, target) {
    fs.mkdirSync(target, { recursive: true })
    ordinaryDirectory(target)
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (/\.backup(?:\.|$)/.test(entry.name)) continue
      const from = path.join(source, entry.name)
      const to = path.join(target, entry.name)
      if (entry.isSymbolicLink()) throw new Error('Configuration seed links are not supported')
      if (entry.isDirectory()) {
        copyMissing(from, to)
      } else if (entry.isFile()) {
        try {
          fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL)
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
          const existing = fs.lstatSync(to)
          if (!existing.isFile() || existing.isSymbolicLink()) throw error
        }
      } else {
        throw new Error('Unsupported configuration seed entry')
      }
    }
  }
  copyMissing(sourceRoot, destination)
}

// Check existing path components on every operation as well as at startup.
function resolveOverlayPath(relativePath) {
  const root = getConfigOverlayRoot()
  const segments = relativePath ? relativePath.split('/') : []
  let current = root
  for (let index = 0; index <= segments.length; index++) {
    try {
      const stat = fs.lstatSync(current)
      if (stat.isSymbolicLink() || (index < segments.length && !stat.isDirectory())) {
        throw new Error('Unsafe configuration overlay path')
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (index < segments.length) current = path.join(current, segments[index])
  }
  return current
}

module.exports = { initializeConfigOverlay, getConfigOverlayRoot, resolveOverlayPath }
