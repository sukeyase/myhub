'use strict'

// Electron WebFrameMain has no `id`. frameTreeNodeId is browser-global,
// stable for the frame lifetime, and never reused after removal (Electron 29).
// Both session creation and subsequent access must use this same identity.
function getOwnerFrameId(event) {
  try {
    const id = event && event.senderFrame && event.senderFrame.frameTreeNodeId
    return Number.isSafeInteger(id) && id >= 0 ? id : undefined
  } catch (_) { return undefined }
}

function getOwnerWebContentsId(event) {
  try {
    const id = event && event.sender && event.sender.id
    return Number.isSafeInteger(id) && id >= 0 ? id : undefined
  } catch (_) { return undefined }
}

module.exports = { getOwnerFrameId, getOwnerWebContentsId }
