'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { secureHandle } = require('../utils/ipc-gate')
const { getTrustedRole } = require('../utils/trusted-webcontents')
const { validPage } = require('../database/media-bookmarks')
const { comparablePath, isLocalPath } = require('../lan/lan-media')
const { checkedStat, withFile, dimensions } = require('../lan/lan-reader')
const { detectImageFormat } = require('../utils/folder-cover-cache')
const { readFirstArchiveEntryBufferBounded } = require('../utils/archive-protocol')
const { sortComicPageNames } = require('../utils/comic-page-list')

const MAX_FRAME = 4 * 1024 * 1024
const MAX_PAGE_BYTES = 16 * 1024 * 1024
const fail = code => ({ ok: false, code })

function exact(input, keys, optional = []) {
  return input && typeof input === 'object' && !Array.isArray(input) &&
    Reflect.ownKeys(input).every(key => keys.includes(key) || optional.includes(key)) &&
    keys.every(key => Object.hasOwn(input, key))
}

function jpegFrame(url) {
  const prefix = 'data:image/jpeg;base64,'
  if (typeof url !== 'string' || url.length > prefix.length + Math.ceil(MAX_FRAME / 3) * 4 ||
      !url.startsWith(prefix)) return null
  const value = url.slice(prefix.length)
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) return null
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length < 8 || bytes.length > MAX_FRAME || bytes.toString('base64') !== value ||
      bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return null
  const size = dimensions(bytes, 'jpeg')
  return size?.every(edge => edge > 0 && edge <= 1920) ? bytes : null
}

async function readMangaPage(file, index, expectedName) {
  const stat = await checkedStat(file)
  if (!stat) return null
  if (stat.isFile() && /\.(cbz|zip)$/i.test(file)) {
    const bytes = await readFirstArchiveEntryBufferBounded(file, entries => {
      const sorted = sortComicPageNames(entries.map(entry => entry.name))
      const selected = sorted[index]
      return selected === expectedName && sorted.indexOf(selected) === sorted.lastIndexOf(selected) ? selected : null
    }, { maxEntryBytes: MAX_PAGE_BYTES })
    const after = await checkedStat(file)
    return after && ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => after[key] === stat[key]) ? bytes : null
  }
  if (!stat.isDirectory()) return null
  const entries = await fs.promises.readdir(file, { withFileTypes: true })
  const name = sortComicPageNames(entries.filter(entry => entry.isFile()).map(entry => entry.name))[index]
  if (!name || name !== expectedName) return null
  const page = path.join(file, name)
  const bytes = await withFile(page, await checkedStat(page), MAX_PAGE_BYTES, async (handle, size) => {
    const bytes = Buffer.alloc(size)
    return (await handle.read(bytes, 0, size, 0)).bytesRead === size ? bytes : null
  })
  const after = await checkedStat(file)
  return after && ['dev', 'ino', 'mtimeNs', 'ctimeNs'].every(key => after[key] === stat[key]) ? bytes : null
}

function writeManagedImage(root, type, purpose, bytes, extension = '.jpg') {
  if (!isLocalPath(root)) throw new Error('Invalid library root')
  const canonical = fs.realpathSync(root)
  if (comparablePath(canonical) !== comparablePath(root)) throw new Error('Unexpected library root')
  let directory = canonical
  const mediaDirectory = type === 'manga' ? 'images' : 'videos'
  for (const segment of [mediaDirectory, purpose === 'cover' ? 'covers' : 'screenshots']) {
    directory = path.join(directory, segment)
    try { fs.mkdirSync(directory) } catch (error) { if (error.code !== 'EEXIST') throw error }
    const stat = fs.lstatSync(directory)
    if (!stat.isDirectory() || stat.isSymbolicLink() || comparablePath(fs.realpathSync(directory)) !== comparablePath(directory)) {
      throw new Error('Unexpected image directory')
    }
  }
  const file = path.join(directory, (purpose === 'cover' ? 'cover_' : 'snapshot_') + randomUUID() + extension)
  const handle = fs.openSync(file, 'wx')
  try {
    try { fs.writeFileSync(handle, bytes) } finally { fs.closeSync(handle) }
  } catch (error) {
    try { fs.unlinkSync(file) } catch { /* best effort after a failed write */ }
    throw error
  }
  return { file, coverPath: path.relative(canonical, file).split(path.sep).join('/') }
}

function registerMediaBookmarkHandlers(ipcMain, {
  bookmarks, playback, getVideoBinding, openVideoWindow, resolveMediaPath,
  nativeImage, onCoverUpdated,
}) {
  const register = (name, roles, handler) => secureHandle(ipcMain, name, async (event, ...args) => {
    try { return await handler(event.sender, args) } catch { return fail('MEDIA_UNAVAILABLE') }
  }, { allowedRoles: roles })
  const shapes = { list: [], add: [], update: ['id'], delete: ['id'] }
  for (const [action, keys] of Object.entries(shapes)) {
    const optional = action === 'add' || action === 'update' ? ['label', 'note'] : []
    register('video:bookmarks:' + action, ['video'], (sender, args) => {
      const binding = getVideoBinding(sender)
      if (!binding) return fail('MEDIA_SCOPE_CHANGED')
      const [input] = args
      const required = action === 'add' ? [...keys, 'positionMs'] : keys
      if (action === 'list' ? args.length !== 0 : args.length !== 1 || !exact(input, required, optional)) return fail('INVALID_INPUT')
      return bookmarks.run(binding, action, input, binding.databasePath)
    })
    register('media:bookmarks:' + action, ['main'], (_sender, [input, ...extra]) => {
      const required = action === 'add' ? [...keys, input?.resourceType === 'manga' ? 'pageIndex' : 'positionMs'] : keys
      if (extra.length || !exact(input, ['resourceType', 'resourceId', ...required], optional)) return fail('INVALID_INPUT')
      return bookmarks.run(input, action, input)
    })
  }

  function readSource(reference, expectedPath) {
    return bookmarks.run(reference, 'source', {}, expectedPath)
  }

  async function resolveSource(source) {
    if (!source.ok || typeof source.path !== 'string' || source.path.includes('\0')) return null
    const resolved = await resolveMediaPath(source.binding, source.path)
    return resolved?.success && resolved.status === 'AVAILABLE' && isLocalPath(resolved.resolvedPath)
      ? resolved.resolvedPath : null
  }

  function sameSource(reference, source) {
    const current = readSource(reference, source.source)
    return current.ok && current.path === source.path && JSON.stringify(current.binding) === JSON.stringify(source.binding)
      && JSON.stringify(current.cover) === JSON.stringify(source.cover)
  }

  function saveCover(reference, source, root, bytes, extension) {
    const { file, coverPath } = writeManagedImage(root, reference.resourceType, 'cover', bytes, extension)
    const saved = bookmarks.run(reference, 'cover', { previous: source.cover, coverPath }, source.source)
    if (!saved.ok) {
      try { fs.unlinkSync(file) } catch { /* best effort cleanup of this operation's file */ }
      return saved
    }
    try { onCoverUpdated?.({ resourceType: reference.resourceType, resourceId: reference.resourceId, coverPath }) } catch { /* cover is committed */ }
    return saved
  }

  const frameSaves = new WeakSet()
  register('video:save-frame', ['video'], async (sender, [input, ...extra]) => {
    if (extra.length || !exact(input, ['dataUrl', 'purpose']) || !['snapshot', 'cover'].includes(input.purpose)) return fail('INVALID_INPUT')
    const binding = getVideoBinding(sender)
    if (!binding) return fail('MEDIA_SCOPE_CHANGED')
    const bytes = jpegFrame(input.dataUrl)
    if (!bytes) return fail('INVALID_IMAGE')
    const source = readSource(binding, binding.databasePath)
    if (!source.ok) return source
    if (frameSaves.has(sender)) return fail('BUSY')
    frameSaves.add(sender)
    try {
      const sourceFile = await resolveSource(source)
      const current = getVideoBinding(sender)
      if (!sourceFile || !binding.file || comparablePath(sourceFile) !== comparablePath(binding.file) ||
          !current || current.generation !== binding.generation || current.resourceId !== binding.resourceId ||
          current.libraryId !== binding.libraryId || current.databasePath !== binding.databasePath ||
          !sameSource(binding, source)) return fail('MEDIA_SCOPE_CHANGED')
      const image = nativeImage.createFromBuffer(bytes)
      if (image.isEmpty()) return fail('INVALID_IMAGE')
      const jpeg = image.toJPEG(92)
      if (jpeg.length === 0 || jpeg.length > MAX_FRAME) return fail('INVALID_IMAGE')
      const root = path.dirname(source.source)
      if (input.purpose === 'cover') return saveCover(binding, source, root, jpeg)
      writeManagedImage(root, 'video', 'snapshot', jpeg)
      return { ok: true }
    } finally { frameSaves.delete(sender) }
  })

  register('manga:set-page-cover', ['main'], async (sender, [input, ...extra]) => {
    if (extra.length || !exact(input, ['resourceId', 'pageIndex', 'pageName']) || !validPage(input.pageIndex) ||
        typeof input.pageName !== 'string' || input.pageName.length === 0 || input.pageName.length > 4096 ||
        input.pageName.includes('\0')) return fail('INVALID_INPUT')
    const reference = { resourceType: 'manga', resourceId: input.resourceId }
    const source = readSource(reference)
    const root = source.ok ? path.dirname(source.source) : null
    const file = await resolveSource(source)
    if (!file) return fail('NOT_FOUND')
    const bytes = await readMangaPage(file, input.pageIndex, input.pageName)
    const format = bytes && detectImageFormat(bytes)
    const size = format ? dimensions(bytes, format.mime.slice('image/'.length)) : null
    if (!size?.every(edge => edge > 0 && edge <= 8192) || size[0] * size[1] > 32_000_000) return fail('INVALID_IMAGE')
    if (getTrustedRole(sender) !== 'main' || !sameSource(reference, source)) {
      return fail('MEDIA_SCOPE_CHANGED')
    }
    return saveCover(reference, source, root, bytes, format.ext)
  })

  register('video:open-bookmark', ['main'], async (sender, [input, ...extra]) => {
    if (extra.length || !exact(input, ['resourceId', 'id'], ['themePack', 'colorScheme']) ||
        (Object.hasOwn(input, 'themePack') && !['a', 'b', 'd'].includes(input.themePack)) ||
        (Object.hasOwn(input, 'colorScheme') && !['light', 'dark'].includes(input.colorScheme))) return fail('INVALID_INPUT')
    const library = playback.getLibraryId()
    if (!library?.ok) return fail('MEDIA_SCOPE_CHANGED')
    const reference = { resourceType: 'video', resourceId: input.resourceId, libraryId: library.libraryId }
    const source = readSource(reference)
    if (!source.ok) return source
    const file = await resolveSource(source)
    if (!file || getTrustedRole(sender) !== 'main' || !sameSource(reference, source)) return fail('MEDIA_SCOPE_CHANGED')
    const result = bookmarks.run(reference, 'get', { id: input.id }, source.source)
    if (!result.ok) return result
    const opened = await openVideoWindow(file, {
      resourceId: reference.resourceId,
      title: typeof source.title === 'string' ? source.title : undefined,
      themePack: input.themePack,
      colorScheme: input.colorScheme,
      authorizedBookmark: { positionMs: result.bookmark.positionMs, databasePath: source.source, libraryId: library.libraryId },
    })
    return opened?.success ? { ok: true } : fail('MEDIA_UNAVAILABLE')
  })
}

module.exports = { registerMediaBookmarkHandlers, jpegFrame }
