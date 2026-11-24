'use strict'

const { getTrustedRole } = require('../utils/trusted-webcontents')

// A commit invalidates appearance only; settings and file paths never travel on this event.
function createAppearanceSettingsCommitHandler(sqlite, getAllWindows) {
  return async function saveSettings(event, settings) {
    let previous
    try { previous = await sqlite.getSettingsFromSqlite() } catch (_) {}
    const result = await sqlite.saveSettingsToSqlite(settings)
    if (!result?.ok || !settings?.appearance) return result
    if (previous?.ok && JSON.stringify(previous.settings?.appearance) === JSON.stringify(settings.appearance)) return result
    try {
      for (const window of getAllWindows()) {
        try {
          const target = window.webContents
          if (window.isDestroyed() || target.isDestroyed() || target === event.sender) continue
          if (!['main', 'folder'].includes(getTrustedRole(target))) continue
          target.send('appearance-committed')
        } catch (_) { /* Notification failure must not change an already committed result. */ }
      }
    } catch (_) {}
    return result
  }
}

function createAppearanceSettingsPatchCommitHandler(sqlite, getAllWindows) {
  return async function patchSettings(event, operations, initialSettings) {
    const result = await sqlite.patchSettingsToSqlite(operations, initialSettings)
    if (!result?.ok || result.appearanceChanged !== true) return result
    try {
      for (const window of getAllWindows()) {
        try {
          const target = window.webContents
          if (window.isDestroyed() || target.isDestroyed() || target === event.sender) continue
          if (!['main', 'folder'].includes(getTrustedRole(target))) continue
          target.send('appearance-committed')
        } catch (_) { /* Notification failure must not change an already committed result. */ }
      }
    } catch (_) {}
    return result
  }
}

module.exports = { createAppearanceSettingsCommitHandler, createAppearanceSettingsPatchCommitHandler }
