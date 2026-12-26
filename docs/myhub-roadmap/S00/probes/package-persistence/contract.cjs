'use strict'

// Serialized into the original packaged renderer. Return fixed evidence only.
async function exercise({ operation, generation, id, file, saveData, coverFile }) {
  const api = window.electronAPI
  const same = (a, b) => typeof a === 'string' && typeof b === 'string' &&
    a.replaceAll('/', '\\').toLowerCase() === b.replaceAll('/', '\\').toLowerCase()
  const root = await api.getSaveDataDirectory()
  const effective = await api.getSaveDataDirectory('initialization')
  if (!same(root, saveData) || !same(effective, saveData)) return { code: 'WRONG_LIBRARY' }
  const resourceType = 'novel'
  const canary = ['PRIVATE', 'CANARY', '7429'].join('_')
  const name = revision => 'S00 synthetic persistence ' + revision
  const target = { targetKind: 'resource', targetType: resourceType, targetId: id }
  const progress = generation === 1 ? 25 : 65

  if (operation === 'root') return { ok: true }
  if (operation === 'quit') {
    const preference = await api.setMinimizeToTray(false)
    if (!preference?.success) return { code: 'QUIT_PREFERENCE_FAILED' }
    setTimeout(() => { void api.closeWindow() }, 75)
    return { ok: true }
  }

  const page = await api.sqliteGetPageData('novels')
  if (!page?.ok || !Array.isArray(page.data)) return { code: 'PAGE_READ_FAILED' }
  if (operation === 'write') {
    const existing = page.data.find(item => item.id === id)
    if (generation === 1 ? page.data.length !== 0 :
        page.data.length !== 1 || existing?.name !== name(1) || !same(existing?.resourcePath, file)) {
      return { code: 'WRONG_INITIAL_STATE' }
    }
    const record = { id, name: name(generation), resourceType, resourcePath: file, description: canary }
    if (!(await api.sqliteSaveResource(resourceType, record, existing?.name))?.ok) {
      return { code: 'ENTRY_WRITE_FAILED' }
    }
    if (generation === 1 && !(await api.sqliteAddResourceToPage('novels', resourceType, id))?.ok) {
      return { code: 'PAGE_MEMBERSHIP_FAILED' }
    }
    if (!(await api.favoriteSet({ resourceType, resourceId: id, isFavorite: true }))?.ok) {
      return { code: 'FAVORITE_WRITE_FAILED' }
    }
    const canvas = document.createElement('canvas')
    canvas.width = generation === 1 ? 96 : 160
    canvas.height = 96
    const context = canvas.getContext('2d')
    context.fillStyle = generation === 1 ? '#e52648' : '#2463e5'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#fff'
    context.fillRect(5, 5, 15, 15)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const saved = await api.coverStudioSaveFromBytes(target, bytes, 'image/png', { focalX: 50, focalY: 50 })
    if (!saved?.ok || !/^[a-f0-9]{64}\.jpg$/.test(saved.override?.coverFileName) ||
        (generation === 2 && coverFile === saved.override.coverFileName)) return { code: 'COVER_WRITE_FAILED' }

    const after = await api.sqliteGetPageData('novels')
    if (!after?.ok || after.data?.length !== 1 || after.data[0].id !== id ||
        !same(after.data[0].resourcePath, file)) return { code: 'READ_SOURCE_MISMATCH' }
    const session = await api.createTextSession({ resourceRef: { resourceType, resourceId: id }, encoding: 'utf-8' })
    if (!session?.ok || typeof session.sessionId !== 'string') return { code: 'READ_SESSION_FAILED' }
    try {
      const old = await api.getNovelReadingState({ resourceId: id })
      if (!old?.ok || (generation === 2 && old.state?.readProgress !== 25)) return { code: 'OLD_PROGRESS_MISMATCH' }
      const result = await api.updateNovelReadingState({
        resourceId: id, sessionId: session.sessionId, sourceOpId: 's00-progress-' + generation,
        mode: generation === 1 ? 'bootstrap' : 'normal-progress',
        expectedOldState: old.state, patch: { readProgress: progress, currentPage: generation, readTime: generation * 10 },
      })
      if (!result?.ok || result.state?.readProgress !== progress) return { code: 'PROGRESS_WRITE_FAILED' }
    } finally {
      await api.closeTextSession({ sessionId: session.sessionId })
    }
    return { ok: true, coverFile: saved.override.coverFileName }
  }

  const row = page.data[0]
  if (page.data.length !== 1 || row?.id !== id || row.name !== name(generation) ||
      row.description !== canary || !same(row.resourcePath, file)) return { code: 'ENTRY_MISMATCH' }
  const favorites = await api.favoritesList({ pageIds: ['novels'], types: [resourceType] })
  if (!favorites?.ok || favorites.data?.total !== 1 || favorites.data.items?.length !== 1 ||
      favorites.data.items[0]?.id !== id || row.isFavorite !== true) return { code: 'FAVORITE_MISMATCH' }
  const cover = await api.coverStudioGetOverride(target)
  if (!cover?.ok || !/^[a-f0-9]{64}\.jpg$/.test(coverFile) ||
      cover.override?.coverFileName !== coverFile ||
      !/^custom-cover:\/\/[a-z0-9-]+\/[a-f0-9]{64}\.jpg\?v=\d+$/i.test(cover.override?.coverUrl)) {
    return { code: 'COVER_REFERENCE_MISMATCH' }
  }
  const image = new Image()
  image.src = cover.override.coverUrl
  try {
    await image.decode()
  } catch {
    return { code: 'COVER_DECODE_FAILED' }
  }
  if (image.naturalWidth < 1 || image.naturalHeight < 1) return { code: 'COVER_DECODE_FAILED' }
  const reading = await api.getNovelReadingState({ resourceId: id })
  if (!reading?.ok || reading.state?.readProgress !== progress ||
      reading.state.currentPage !== generation || reading.state.readTime !== generation * 10 ||
      !(reading.state.textFileFingerprint?.size > 0)) return { code: 'PROGRESS_MISMATCH' }
  return { ok: true, counts: { entries: 1, covers: 1, favorites: 1, progress: 1 } }
}

module.exports = { exercise }
