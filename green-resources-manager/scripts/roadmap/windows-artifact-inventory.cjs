'use strict'

const { lstatSync, realpathSync } = require('node:fs')
const path = require('node:path')

// Stock Electron 45.3.3 Windows x64 runtime as packaged by electron-builder.
// This build has no electronLanguages override, so the stock locale set ships.
const runtimeFiles = Object.freeze([
  'LICENSE.electron.txt', 'LICENSES.chromium.html',
  'chrome_100_percent.pak', 'chrome_200_percent.pak', 'resources.pak',
  'd3dcompiler_47.dll', 'dxcompiler.dll', 'electron_wer.dll', 'ffmpeg.dll',
  'icudtl.dat', 'snapshot_blob.bin', 'v8_context_snapshot.bin',
  'vulkan-1.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json',
  ...('af am ar bg bn ca cs da de el en-GB en-US es-419 es et fa fi fil fr gu he hi hr hu id it ja kn ko ' +
    'lt lv ml mr ms nb nl pl pt-BR pt-PT ro ru sk sl sr sv sw ta te th tr uk ur vi zh-CN zh-TW')
    .split(' ').map(locale => 'locales/' + locale + '.pak'),
])

const bindings = Object.freeze(['better-sqlite3', 'better-sqlite3-multiple-ciphers']
  .map(name => 'node_modules/' + name + '/prebuilds/win32-x64.node'))

const catalogAssets = Object.freeze([
  'electron/ipc/catalog-handlers.js',
  'electron/services/catalog-session.js',
  'electron/private/catalog-cover.js',
  'electron/preload/private-preload.js',
  'public/html/private-library.html',
  'public/html/private-library.css',
  'public/html/private-library.js',
  'public/html/private-catalog.css',
  'public/html/private-catalog.js',
])

function localFileSize(directory, expectedRoot, entry) {
  const filename = path.join(directory, entry)
  try {
    const info = lstatSync(filename)
    return info.isFile() && realpathSync(filename) === path.join(expectedRoot, entry) ? info.size : 0
  } catch {
    return 0
  }
}

function archiveFile(asar, archive, entry) {
  try {
    const file = asar.statFile(archive, path.normalize(entry), false)
    return file && !file.link && Number.isSafeInteger(file.size) && file.size > 0 ? file : null
  } catch {
    return null
  }
}

function checkWindowsInventory({ directory, expectedRoot, asar, archive }) {
  if (!runtimeFiles.every(file => localFileSize(directory, expectedRoot, file) > 0)) {
    return 'Windows artifact Electron runtime inventory failed'
  }
  if (!bindings.every(entry => {
    const archiveEntry = archiveFile(asar, archive, entry)
    return archiveEntry?.unpacked === true &&
      archiveEntry.size === localFileSize(directory, expectedRoot, 'resources/app.asar.unpacked/' + entry)
  })) {
    return 'Windows artifact native SQLite bindings failed'
  }
  if (!catalogAssets.every(entry => {
    const archiveEntry = archiveFile(asar, archive, entry)
    return archiveEntry && !archiveEntry.unpacked
  })) {
    return 'Windows artifact catalog assets failed'
  }
  return null
}

module.exports = { bindings, catalogAssets, checkWindowsInventory, runtimeFiles }
