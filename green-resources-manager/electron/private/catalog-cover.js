'use strict'

const { createAttachmentStorage, BLOCK_SIZE } = require('./managed-media')
const { dimensions } = require('../lan/lan-reader')
const { privateTransferPending, TRANSFER_PAUSED } = require('../database/catalog-relations')

const INPUT_LIMIT = BLOCK_SIZE
const OUTPUT_LIMIT = 128 * 1024
const IMAGE_EDGE_LIMIT = 2048
const PIXEL_LIMIT = 4_000_000
const THUMBNAIL_EDGE = 240
const EMPTY = Object.freeze({ ok: true, cover: null })
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex')

function hasTable(db, table) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table))
}

function registeredCover(db, { libraryId, resourceType, resourceId }) {
  if (!hasTable(db, 'private_resources')) return null
  const resource = db.prepare(`
    SELECT storage_mode, object_id FROM private_resources
    WHERE library_id = ? AND id = ? AND resource_type = ?
      AND classification IN ('general', 'adult')
  `).get(libraryId, resourceId, resourceType)
  if (!resource) return null
  if (hasTable(db, 'private_attachments')) {
    const cover = db.prepare(`
      SELECT object_id FROM private_attachments
      WHERE library_id = ? AND resource_id = ? AND kind = 'cover' AND ready = 1
        AND byte_length BETWEEN 1 AND ?
      ORDER BY object_id LIMIT 1
    `).get(libraryId, resourceId, INPUT_LIMIT)
    if (cover) return { attachment: true, objectId: cover.object_id }
  }
  if (resourceType === 'singleImage' && resource.storage_mode === 'managed' && resource.object_id) {
    return { attachment: false, objectId: resource.object_id }
  }
  return null
}

function boundedSize(width, height) {
  return [width, height].every(edge => Number.isInteger(edge) && edge > 0 && edge <= IMAGE_EDGE_LIMIT) &&
    width * height <= PIXEL_LIMIT
}

function checkedImageSize(bytes) {
  let kind
  if (bytes.length >= 33 && bytes.subarray(0, 8).equals(PNG_SIGNATURE) && bytes.readUInt32BE(8) === 13) kind = 'png'
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes.readUInt16BE(bytes.length - 2) === 0xffd9) kind = 'jpeg'
  const size = kind && dimensions(bytes, kind)
  return size && boundedSize(...size) ? size : null
}

async function readPrivateCatalogCover({ ref, libraryId, store, root, managed, assertCurrent }) {
  assertCurrent()
  if (typeof libraryId !== 'string' || ref?.libraryId !== libraryId ||
      typeof ref.resourceId !== 'string' || typeof ref.resourceType !== 'string') return EMPTY
  let bytes
  let jpeg
  const resolveCover = () => store.withDatabase(db => {
    assertCurrent()
    const activeLibrary = db.prepare('SELECT library_id FROM private_library WHERE singleton = 1').get()
    if (activeLibrary?.library_id !== libraryId) return null
    if (privateTransferPending(db)) return TRANSFER_PAUSED
    return registeredCover(db, ref)
  })
  try {
    const registered = resolveCover()
    if (registered === TRANSFER_PAUSED) return TRANSFER_PAUSED
    if (!registered) return EMPTY
    const storage = registered.attachment ? createAttachmentStorage({ root, store }) : managed
    if (!storage) return EMPTY
    const handle = storage.issueHandle({ objectId: registered.objectId, libraryId, assertCurrent })
    const readable = storage.openHandle(handle)
    if (!Number.isSafeInteger(readable.size) || readable.size < 1 || readable.size > INPUT_LIMIT) return EMPTY
    bytes = await readable.readBlock(0)
    assertCurrent()
    const currentCover = resolveCover()
    if (currentCover === TRANSFER_PAUSED) return TRANSFER_PAUSED
    if (currentCover?.objectId !== registered.objectId || currentCover.attachment !== registered.attachment) return EMPTY
    if (!Buffer.isBuffer(bytes) || bytes.length !== readable.size || !checkedImageSize(bytes)) return EMPTY
    const { nativeImage } = require('electron')
    const image = nativeImage.createFromBuffer(bytes)
    if (image.isEmpty()) return EMPTY
    const { width, height } = image.getSize()
    if (!boundedSize(width, height)) return EMPTY
    const largest = Math.max(width, height)
    const thumbnail = largest <= THUMBNAIL_EDGE ? image : image.resize(width >= height
      ? { width: THUMBNAIL_EDGE, quality: 'good' }
      : { height: THUMBNAIL_EDGE, quality: 'good' })
    jpeg = thumbnail.toJPEG(75)
    assertCurrent()
    if (!jpeg.length || jpeg.length > OUTPUT_LIMIT) return EMPTY
    return { ok: true, cover: 'data:image/jpeg;base64,' + jpeg.toString('base64') }
  } catch {
    assertCurrent()
    return EMPTY
  } finally {
    if (Buffer.isBuffer(bytes)) bytes.fill(0)
    if (Buffer.isBuffer(jpeg)) jpeg.fill(0)
  }
}

module.exports = { readPrivateCatalogCover }
