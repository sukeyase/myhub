'use strict'

const { randomUUID } = require('node:crypto')

function createPrivateSession(electron, allowedAssets, entryURL) {
  const session = electron.session.fromPartition(`private-library-${randomUUID()}`, { cache: false })

  session.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.resourceType === 'mainFrame'
      ? details.url === entryURL
      : allowedAssets.get(details.url) === details.resourceType
    callback({ cancel: !allowed })
  })
  session.setPermissionCheckHandler(() => false)
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.setDevicePermissionHandler(() => false)
  session.setDisplayMediaRequestHandler((_request, callback) => callback({}))
  session.on('will-download', event => event.preventDefault())

  return session
}

function clearPrivateSession(session) {
  for (const clear of [() => session.clearStorageData(), () => session.clearCache()]) {
    try {
      Promise.resolve(clear()).catch(() => {})
    } catch {
      // Session may already be tearing down.
    }
  }
}

module.exports = { createPrivateSession, clearPrivateSession }
