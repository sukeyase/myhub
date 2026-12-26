'use strict'

const { hasPrivateBoundary, isPrivatePathAsync } = require('./ordinary-boundary')

const guardedSessions = new WeakSet()

function installOrdinaryProtocolGuard(session) {
  if (guardedSessions.has(session)) return
  session.webRequest.onBeforeRequest((details, callback) => {
    if (!hasPrivateBoundary() || !/^file:/i.test(details.url)) {
      callback({ cancel: false })
      return
    }
    void isPrivatePathAsync(details.url).then(
      blocked => callback({ cancel: blocked }),
      () => callback({ cancel: true }),
    )
  })
  guardedSessions.add(session)
}

module.exports = { installOrdinaryProtocolGuard }
