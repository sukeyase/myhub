'use strict'

const { secureHandle } = require('../utils/ipc-gate')
const { rasterMime, readImageFile } = require('../services/custom-cover-service')
const fail = code => ({ ok: false, code })

function registerCoverStudioHandlers(ipcMain, { service, dialog, windowForSender }) {
  const selectionPending = new WeakSet()
  async function selectImage(sender, target, save) {
    const start = service.begin(target)
    if (!start.ok) return start
    if (selectionPending.has(sender)) return fail('PICKER_BUSY')
    selectionPending.add(sender)
    try {
      const selection = await dialog.showOpenDialog(windowForSender(sender), {
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }],
      })
      if (selection.canceled || selection.filePaths.length !== 1) return fail('CANCELLED')
      const before = service.checkStart(start)
      if (!before.ok) return before
      const bytes = await readImageFile(selection.filePaths[0])
      const mime = rasterMime(bytes)
      if (!mime) return fail('INVALID_IMAGE')
      const after = service.checkStart(start)
      if (!after.ok) return after
      return save ? save(start, bytes, mime) : { ok: true, bytes: new Uint8Array(bytes), mime }
    } finally {
      selectionPending.delete(sender)
    }
  }

  const operations = {
    getOverride: [1, (_sender, target) => service.get(target)],
    getOverridesBatch: [1, (_sender, targets) => service.batch(targets)],
    saveFromFile: [2, (sender, target, focal) => selectImage(sender, target,
      (start, bytes, mime) => service.imageSave(start, bytes, mime, focal))],
    saveFromBytes: [4, (_sender, target, bytes, mime, focal) => {
      if (typeof mime !== 'string') return fail('INVALID_IMAGE')
      return service.imageSave(service.begin(target), bytes, mime, focal)
    }],
    saveFromMember: [3, (_sender, target, member, focal) => service.saveMember(target, member, focal)],
    updateFocal: [2, (_sender, target, focal) => service.updateFocal(target, focal)],
    resetToDefault: [1, (_sender, target) => service.reset(target)],
    pickFile: [1, (sender, target) => selectImage(sender, target)],
    listSources: [1, (_sender, target) => service.listSources(target)],
  }
  for (const [operation, [arity, handler]] of Object.entries(operations)) {
    secureHandle(ipcMain, 'coverStudio:' + operation, async (event, ...args) => {
      if (args.length !== arity) return fail('INVALID_INPUT')
      try { return await handler(event.sender, ...args) } catch { return fail('COVER_UNAVAILABLE') }
    }, { allowedRoles: ['main'] })
  }
}

module.exports = { registerCoverStudioHandlers }
