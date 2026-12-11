'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHmac, randomBytes, randomUUID } = require('node:crypto')
const { Readable } = require('node:stream')
const repo = require('../database/cover-override-repository')
const facets = require('../database/facet-index-repository')
const groups = require('../database/media-group-repository')
const { readCoverSourceReferences } = require('../database/dossier-repository')
const folders = require('../database/resource-folder-repository')
const { canonicalResourceIdentity, identityToTableName, TABLE_LEGACY_DEFAULT_TYPE } = require('../database/resource-identity')
const { detectImageFormat } = require('../utils/folder-cover-cache')
const { listArchiveEntriesFast, readFirstArchiveEntryBufferBounded } = require('../utils/archive-protocol')
const { sortComicPageNames } = require('../utils/comic-page-list')
const { resolveSavedCoverPath } = require('../lan/lan-cover')
const { validateRelativePath } = require('../utils/storage-path-validation')
const { checkedStat, withFile, dimensions } = require('../lan/lan-reader')
const { isLocalPath, comparablePath, OPEN_FLAGS } = require('../lan/lan-media')

const VIDEO_MIMES = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm',
  '.mov': 'video/quicktime', '.ogv': 'video/ogg', '.mkv': 'video/x-matroska',
}
const MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/bmp'])
const fail = code => ({ ok: false, code })
const good = override => ({ ok: true, override })

function rasterMime(bytes, claimed) {
  if (!(bytes instanceof Uint8Array) || bytes.length > repo.MAX_COVER_BYTES) return null
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const mime = detectImageFormat(buffer)?.mime
  if (!MIMES.has(mime) || (claimed && claimed !== mime)) return null
  const size = dimensions(buffer, mime.slice(6))
  return size?.every(edge => edge > 0 && edge <= 8192) && size[0] * size[1] <= 32 * 1024 * 1024 ? mime : null
}

function encodeCover(nativeImage, bytes, mime, maxEdge = 1600) {
  if (!rasterMime(bytes, mime)) return null
  let image = nativeImage.createFromBuffer(Buffer.from(bytes))
  if (image.isEmpty()) return null
  const initial = image.getSize()
  if (![initial.width, initial.height].every(edge => Number.isInteger(edge) && edge > 0 && edge <= 8192) ||
      initial.width * initial.height > 32 * 1024 * 1024) return null
  if (Math.max(initial.width, initial.height) > maxEdge) {
    const fit = initial.width >= initial.height ? { width: maxEdge } : { height: maxEdge }
    image = image.resize({ ...fit, quality: 'best' })
  }
  const { width, height } = image.getSize()
  const jpeg = image.toJPEG(88)
  if (![width, height].every(edge => Number.isInteger(edge) && edge > 0 && edge <= maxEdge) ||
      jpeg.length > repo.MAX_COVER_BYTES || jpeg[0] !== 255 || jpeg[1] !== 216) return null
  return { jpeg, width, height, aspectRatio: width / height }
}

function validFocal(focal) {
  return focal && Object.keys(focal).length === 2 &&
    [focal.focalX, focal.focalY].every(value => Number.isFinite(value) && value >= 0 && value <= 100)
}

function readResource(db, type, id) {
  const resourceType = canonicalResourceIdentity(type)
  const table = identityToTableName(resourceType)
  if (!table || !repo.validId(id) || !repo.hasTable(db, table)) return null
  const row = db.prepare(`SELECT jsonData FROM "${table}" WHERE id=?`).get(id)
  if (!row) return null
  const data = JSON.parse(row.jsonData)
  if (!data || canonicalResourceIdentity(field(data.resourceType) ?? TABLE_LEGACY_DEFAULT_TYPE[table]) !== resourceType) return null
  return { resourceType, resourceId: id, data }
}

const ENTITY_TABLES = {
  media_group: 'media_groups', dossier_avatar: 'resource_dossiers',
  dossier_banner: 'resource_dossiers', folder: 'resource_folders',
}

function targetExists(db, target) {
  if (target.targetKind === 'resource') return Boolean(readResource(db, target.targetType, target.targetId))
  if (repo.isCreatorCover(target)) return repo.hasTable(db, 'resource_facets') &&
    facets.creatorFacetMembers(db, target.targetId).length > 0
  const table = ENTITY_TABLES[target.targetKind]
  return repo.hasTable(db, table) && Boolean(db.prepare(`SELECT 1 FROM "${table}" WHERE id=?`).get(target.targetId))
}

function groupRefs(db, id) {
  return db.prepare('SELECT id,resourceType,resourceId,role,updatedAt FROM media_group_members WHERE groupId=? ORDER BY sortOrder,id').all(id)
}

function references(db, target, candidate, limit) {
  const id = target.targetId
  if (target.targetKind === 'resource') return [{ resourceType: target.targetType, resourceId: id }]
  if (target.targetKind === 'media_group') return groupRefs(db, id)
  if (target.targetKind === 'folder') {
    return folders.getChildResourcesTx(db, id)
      .map(row => ({ resourceType: row.resourceType, resourceId: row.id }))
  }
  if (repo.isCreatorCover(target)) {
    const filter = candidate && { id: candidate.resourceId, source: identityToTableName(candidate.resourceType) }
    return facets.creatorFacetMembers(db, id, filter, limit).flatMap(row => {
      if (row.source === 'media_groups') {
        return candidate
          ? db.prepare('SELECT resourceType,resourceId FROM media_group_members WHERE groupId=? AND resourceId=?').all(row.id, candidate.resourceId)
          : db.prepare('SELECT resourceType,resourceId FROM media_group_members WHERE groupId=? ORDER BY sortOrder,id LIMIT 40').all(row.id)
      }
      return [{ resourceType: row.resourceType, resourceId: row.id }]
    })
  }
  return readCoverSourceReferences(db, id).flatMap(row =>
    row.entityKind === 'media_group' ? groupRefs(db, row.groupId) : [row])
}

function field(value) {
  return value && typeof value === 'object' && 'value' in value ? value.value : value
}

async function readImageFile(file) {
  return withFile(file, await checkedStat(file), repo.MAX_COVER_BYTES, async (fd, size) => {
    const bytes = Buffer.alloc(size)
    let offset = 0
    while (offset < size) {
      const result = await fd.read(bytes, offset, size - offset, offset)
      if (result.bytesRead === 0) return null
      offset += result.bytesRead
    }
    return bytes
  })
}

async function pageNames(file) {
  const stat = await checkedStat(file)
  if (stat?.isDirectory()) {
    const entries = await fs.promises.readdir(file, { withFileTypes: true })
    return sortComicPageNames(entries.filter(entry => entry.isFile()).map(entry => entry.name))
  }
  if (stat?.isFile() && /\.(cbz|zip)$/i.test(file)) return sortComicPageNames(await listArchiveEntriesFast(file))
  return []
}

async function pageBytes(file, name, index) {
  const stat = await checkedStat(file)
  if (stat?.isDirectory()) return readImageFile(path.join(file, name))
  if (!stat?.isFile() || !/\.(cbz|zip)$/i.test(file)) return null
  return readFirstArchiveEntryBufferBounded(file, entries => {
    const ordered = sortComicPageNames(entries.map(entry => entry.name))
    return ordered[index] === name && ordered.indexOf(name) === ordered.lastIndexOf(name) ? name : null
  }, { maxEntryBytes: repo.MAX_COVER_BYTES })
}

function safeDirectory(root, create) {
  if (!isLocalPath(root) || comparablePath(fs.realpathSync(root)) !== comparablePath(root)) return null
  let directory = root
  for (const suffix of ['Thumbnails', 'custom-covers']) {
    directory = path.join(directory, suffix)
    if (create) {
      try { fs.mkdirSync(directory) } catch (error) { if (error.code !== 'EEXIST') throw error }
    }
    const stat = fs.lstatSync(directory, { throwIfNoEntry: false })
    if (!stat?.isDirectory() || stat.isSymbolicLink() ||
        comparablePath(fs.realpathSync(directory)) !== comparablePath(directory)) return null
  }
  return directory
}

function storeFile(root, name, bytes) {
  const directory = safeDirectory(root, true)
  if (!directory) throw new Error('Cover cache unavailable')
  const file = path.join(directory, name)
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (stat?.isFile() && !stat.isSymbolicLink() && stat.size === bytes.length && fs.readFileSync(file).equals(bytes)) return false
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new Error('Cover cache unavailable')
  const temp = path.join(directory, '.' + randomUUID() + '.tmp')
  try {
    fs.writeFileSync(temp, bytes, { flag: 'wx' })
    fs.renameSync(temp, file)
  } finally {
    try { fs.unlinkSync(temp) } catch { /* rename completed or write never started */ }
  }
  return true
}

function cleanFile(root, name) {
  if (!repo.COVER_NAME.test(name)) return false
  try {
    const directory = safeDirectory(root, false)
    if (!directory) return !fs.existsSync(path.join(root, 'Thumbnails', 'custom-covers'))
    const file = path.join(directory, name)
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!stat) return true
    if (!stat.isFile() || stat.isSymbolicLink()) return false
    fs.unlinkSync(file)
    return true
  } catch {
    return false
  }
}

function restoreGroupProjection(db, target) {
  if (!repo.hasTable(db, 'resource_cover_group_projection')) return
  const groupId = target.targetId
  const previous = db.prepare('SELECT * FROM resource_cover_group_projection WHERE groupId=?').get(groupId)
  if (!previous) return
  const group = groups.getGroupByIdTx(db, groupId)
  const member = group?.members.find(row => row.id === previous.memberId)
  if (member?.role === 'cover' && member.updatedAt === previous.installedAt) {
    groups.changeMemberRoleTx(db, { groupId, memberId: member.id, newRole: previous.oldRole, expectedVersion: group.version })
  }
  db.prepare('DELETE FROM resource_cover_group_projection WHERE groupId=?').run(groupId)
}

function projectGroupCover(db, target, memberRef) {
  restoreGroupProjection(db, target)
  if (!memberRef || !['singleImage', 'manga'].includes(memberRef.resourceType)) return
  const groupId = target.targetId
  const group = groups.getGroupByIdTx(db, groupId)
  const member = group.members.find(row => row.resourceId === memberRef.resourceId &&
    canonicalResourceIdentity(row.resourceType) === memberRef.resourceType)
  if (!member || member.role === 'main' || member.role === 'cover') return
  groups.changeMemberRoleTx(db, { groupId, memberId: member.id, newRole: 'cover', expectedVersion: group.version })
  const installedAt = db.prepare('SELECT updatedAt FROM media_group_members WHERE id=?').pluck().get(member.id)
  db.exec(`
    CREATE TABLE IF NOT EXISTS resource_cover_group_projection (
      groupId TEXT PRIMARY KEY, memberId TEXT NOT NULL, oldRole TEXT NOT NULL, installedAt TEXT NOT NULL
    )
  `)
  db.prepare('INSERT INTO resource_cover_group_projection VALUES (?,?,?,?)').run(groupId, member.id, member.role, installedAt)
}

function createCustomCoverService({ Database, resolveDatabasePath, readDisguiseMode, nativeImage, resolveMediaPath, onChanged }) {
  const secret = randomBytes(32)
  const videoGrants = new Map()
  const representativeRequests = new Map()
  function scope() {
    const file = resolveDatabasePath()
    const stat = file && fs.statSync(file, { bigint: true, throwIfNoEntry: false })
    if (!stat?.isFile()) return null
    const token = createHmac('sha256', secret).update(`${file}:\0${stat.dev}:${stat.ino}:${stat.birthtimeNs}`).digest('hex').slice(0, 48)
    return { file, root: path.dirname(file), token }
  }

  function access(expected, write, action) {
    try {
      const current = scope()
      if (!current || (expected && current.token !== expected.token)) return fail('PROFILE_CHANGED')
      const db = new Database(current.file, { readonly: !write, fileMustExist: true, timeout: 500 })
      try {
        if (readDisguiseMode(db) !== false) return fail('DISGUISE_MODE')
        return action(db, current)
      } finally {
        db.close()
      }
    } catch {
      return fail('COVER_UNAVAILABLE')
    }
  }

  function collect(expected = null) {
    const pending = access(expected, false, db => repo.hasTable(db, 'resource_cover_cleanup') &&
      Boolean(db.prepare('SELECT 1 FROM resource_cover_cleanup LIMIT 1').get()))
    if (pending !== true) return
    access(expected, true, (db, context) => db.transaction(() => {
      const remove = db.prepare('DELETE FROM resource_cover_cleanup WHERE coverFileName=?')
      const names = db.prepare('SELECT coverFileName FROM resource_cover_cleanup LIMIT 256').pluck().all()
      for (const name of names) {
        if (!repo.COVER_NAME.test(name) || repo.coverOwners(db, name).length > 0 || cleanFile(context.root, name)) remove.run(name)
      }
    }).immediate())
  }

  function present(row, context) {
    if (!row) return null
    const coverUrl = repo.COVER_NAME.test(row.coverFileName || '')
      ? `custom-cover://${context.token}/${row.coverFileName}?v=${row.updatedAtMs}` : null
    return { ...row, coverUrl }
  }

  function get(input) {
    const target = repo.normalizeTarget(input)
    if (!target) return fail('INVALID_INPUT')
    return access(null, false, (db, context) =>
      good((repo.isCreatorCover(target) || targetExists(db, target)) ? present(repo.readCoverOverride(db, target), context) : null))
  }

  function batch(inputs) {
    if (!Array.isArray(inputs) || inputs.length > 256) return fail('INVALID_INPUT')
    const targets = inputs.map(input => {
      if (input?.targetKind !== 'creator_representative') return repo.normalizeTarget(input)
      const target = repo.normalizeTarget({ ...input, targetKind: 'creator_cover' })
      return target && { ...target, targetKind: input.targetKind }
    })
    if (targets.some(target => !target)) return fail('INVALID_INPUT')
    collect()
    return access(null, false, (db, context) => {
      const creatorRows = repo.readCreatorCoverOverrides(db, targets.filter(repo.isCreatorCover))
      const creators = new Map(creatorRows.map(row => [JSON.stringify([row.targetKind, row.targetId]), row]))
      return {
        ok: true,
        entries: targets.map(target => {
          if (target.targetKind === 'creator_representative') {
            const identity = Buffer.from(target.targetId).toString('base64url')
            return {
              ...target, coverUrl: `custom-cover://${context.token}/creator/${identity}`,
              focalX: 50, focalY: 50, coverFileName: null, sourceResourceType: null,
              sourceResourceId: null, width: null, height: null, aspectRatio: null, updatedAtMs: 0,
            }
          }
          if (repo.isCreatorCover(target)) return present(creators.get(JSON.stringify([target.targetKind, target.targetId])), context)
          return targetExists(db, target) ? present(repo.readCoverOverride(db, target), context) : null
        }),
      }
    })
  }

  function begin(input) {
    const target = repo.normalizeTarget(input)
    if (!target) return fail('INVALID_INPUT')
    return access(null, repo.isCreatorCover(target), (db, context) => {
      if (repo.isCreatorCover(target) && !facets.ensure(db).ok) return fail('COVER_UNAVAILABLE')
      const previous = repo.isCreatorCover(target) ? repo.readCoverOverride(db, target) : null
      return targetExists(db, target) || previous
        ? { ok: true, target, context, creatorRevision: previous?.updatedAtMs ?? null }
        : fail('TARGET_NOT_FOUND')
    })
  }

  function commit(start, mode, focal, asset, source) {
    if (!start.ok) return start
    if (mode !== 'reset' && !validFocal(focal)) return fail('INVALID_INPUT')
    return access(start.context, true, (db, context) => {
      const { target } = start
      let created = null
      let pageId = ''
      let result
      try {
        result = db.transaction(() => {
          if (readDisguiseMode(db) !== false) return fail('DISGUISE_MODE')
          if (repo.isCreatorCover(target) && !facets.ensure(db).ok) return fail('COVER_UNAVAILABLE')
          if (!targetExists(db, target) && !(repo.isCreatorCover(target) && mode === 'reset')) return fail('TARGET_NOT_FOUND')
          if (source && !sameMember(db, target, source)) return fail('SOURCE_CHANGED')
          if (!repo.ensureCoverOverrideSchema(db, target)) return fail('COVER_UNAVAILABLE')
          const previous = repo.readCoverOverride(db, target)
          if (repo.isCreatorCover(target) && (previous?.updatedAtMs ?? null) !== start.creatorRevision) {
            return fail('TARGET_CHANGED')
          }
          if (target.targetKind === 'media_group') {
            pageId = db.prepare('SELECT pageId FROM media_groups WHERE id=?').pluck().get(target.targetId)
            if (mode !== 'focal') projectGroupCover(db, target, source)
          }
          let row = null
          if (mode === 'reset') repo.deleteCoverOverride(db, target)
          else {
            const old = mode === 'focal' ? previous : null
            row = {
              ...target, focalX: focal.focalX, focalY: focal.focalY,
              coverFileName: asset ? repo.hashName(asset.jpeg) : old?.coverFileName ?? null,
              sourceResourceType: source?.resourceType ?? old?.sourceResourceType ?? null,
              sourceResourceId: source?.resourceId ?? old?.sourceResourceId ?? null,
              width: asset?.width ?? old?.width ?? null, height: asset?.height ?? old?.height ?? null,
              aspectRatio: asset?.aspectRatio ?? old?.aspectRatio ?? null,
              updatedAtMs: Math.max(Date.now(), (previous?.updatedAtMs ?? 0) + 1),
            }
            if (asset && storeFile(context.root, row.coverFileName, asset.jpeg)) created = row.coverFileName
            repo.writeCoverOverride(db, row, asset?.jpeg)
          }
          const oldName = previous?.coverFileName
          if (oldName && oldName !== row?.coverFileName) {
            for (const owner of repo.coverOwners(db, oldName)) {
              if (!repo.isCreatorCover(owner) && !targetExists(db, owner)) repo.deleteCoverOverride(db, owner)
            }
            repo.deleteUnreferencedAsset(db, oldName)
          }
          return good(present(row, context))
        }).immediate()
      } catch (error) {
        if (created && !repo.readCoverAsset(db, created)) cleanFile(context.root, created)
        throw error
      }
      if (result.ok) {
        collect(context)
        try { onChanged?.(target, pageId) } catch { /* Database commit completed. */ }
      }
      return result
    })
  }

  function imageSave(start, bytes, mime, focal) {
    if (!start.ok) return start
    if (mime === 'image/x-ms-bmp') mime = 'image/bmp'
    if (mime !== undefined && !MIMES.has(mime)) return fail('INVALID_IMAGE')
    const asset = encodeCover(nativeImage, bytes, mime)
    return asset ? commit(start, 'save', focal, asset) : fail('INVALID_IMAGE')
  }

  function scopedResources(db, target, candidate, limit) {
    const seen = new Set()
    return references(db, target, candidate, limit).flatMap(ref => {
      if (candidate && (canonicalResourceIdentity(ref.resourceType) !== candidate.resourceType || ref.resourceId !== candidate.resourceId)) return []
      const resource = readResource(db, ref.resourceType, ref.resourceId)
      if (!resource) return []
      const key = JSON.stringify([resource.resourceType, resource.resourceId])
      if (seen.has(key)) return []
      seen.add(key)
      return [resource]
    })
  }

  function sameMember(db, target, expected) {
    const actual = scopedResources(db, target, expected).find(ref =>
      ref.resourceType === expected.resourceType && ref.resourceId === expected.resourceId)
    return actual && JSON.stringify(actual.data) === JSON.stringify(expected.data)
  }

  async function resolveFile(resource, useCover = false) {
    const data = resource.data
    const original = field(useCover ? data.coverPath || data.thumbnail : data.resourcePath)
    if (typeof original !== 'string' || !original || original.includes('\0')) return null
    const binding = useCover ? undefined : field(data.storageBinding)
    if (binding != null && (typeof binding !== 'object' || Array.isArray(binding) ||
      binding.version !== 1 || typeof binding.stableId !== 'string' || !binding.stableId.trim() ||
      binding.stableId.length > 512 || !validateRelativePath(binding.relativePath) ||
      /[:\u0000]/.test(binding.relativePath) || binding.relativePath.length > 4096)) return null
    if (!isLocalPath(original) &&
      (binding == null || original.length > 4096 || /[:\u0000]/.test(original) || !validateRelativePath(original))) return null
    const resolved = await resolveMediaPath(binding, original)
    return resolved?.success && resolved.status === 'AVAILABLE' && isLocalPath(resolved.resolvedPath)
      ? resolved.resolvedPath : null
  }

  async function memberBytes(resource, index) {
    const type = resource.resourceType
    if (type === 'manga') {
      const file = await resolveFile(resource)
      const names = file ? await pageNames(file) : []
      const selected = index ?? 0
      const name = names[selected]
      if (!name) return null
      const bytes = await pageBytes(file, name, selected)
      return bytes && (await pageNames(file))[selected] === name ? bytes : null
    }
    if (index !== undefined || type === 'video') return null
    const file = await resolveFile(resource, type !== 'singleImage')
    return file ? readImageFile(file) : null
  }

  async function saveMember(input, member, focal) {
    const start = begin(input)
    if (!start.ok) return start
    if (!member || !repo.validId(member.resourceId) || !validFocal(focal) ||
        !Object.keys(member).every(key => ['resourceType', 'resourceId', 'pageIndex'].includes(key)) ||
        (member.pageIndex !== undefined && (!Number.isSafeInteger(member.pageIndex) || member.pageIndex < 0 || member.pageIndex > 100000))) {
      return fail('INVALID_INPUT')
    }
    const type = canonicalResourceIdentity(member.resourceType)
    const source = access(start.context, false, db => scopedResources(db, start.target, { resourceType: type, resourceId: member.resourceId }).find(ref =>
      ref.resourceType === type && ref.resourceId === member.resourceId) || fail('SOURCE_NOT_FOUND'))
    if (source.ok === false) return source
    const bytes = await memberBytes(source, member.pageIndex)
    const asset = encodeCover(nativeImage, bytes)
    return asset ? commit(start, 'save', focal, asset, source) : fail('INVALID_IMAGE')
  }

  function preview(bytes) {
    const asset = encodeCover(nativeImage, bytes, undefined, 256)
    return asset ? 'data:image/jpeg;base64,' + asset.jpeg.toString('base64') : null
  }

  async function listSources(input) {
    const start = begin(input)
    if (!start.ok) return start
    const candidates = access(start.context, false, db => {
      const bookmarked = repo.hasTable(db, 'media_bookmarks')
        ? db.prepare("SELECT positionMs FROM media_bookmarks WHERE resourceType='manga' AND resourceId=? ORDER BY positionMs LIMIT 50").pluck()
        : null
      const resources = scopedResources(db, start.target)
      const videos = resources.filter(resource => resource.resourceType === 'video')
      const stills = resources.filter(resource => resource.resourceType !== 'video').slice(0, 40)
      return [...videos, ...stills.map(resource => ({
        ...resource, bookmarks: resource.resourceType === 'manga' ? bookmarked?.all(resource.resourceId) ?? [] : [],
      }))]
    })
    if (!Array.isArray(candidates)) return candidates
    const sources = []
    const videos = []
    for (const resource of candidates) {
      if (resource.resourceType === 'video' ? videos.length >= 8 : sources.length >= 96) continue
      try {
        const { resourceType, resourceId, data } = resource
        const name = String(field(data.name) || field(data.title) || resourceId).slice(0, 256)
        const ref = { resourceType, resourceId, name }
        if (resourceType === 'video') {
          const file = await resolveFile(resource)
          const stat = file && await checkedStat(file)
          const mime = file && VIDEO_MIMES[path.extname(file).toLowerCase()]
          if (mime && stat?.isFile() && stat.size > 0n && stat.size <= BigInt(Number.MAX_SAFE_INTEGER)) {
            const id = randomUUID()
            if (videoGrants.size >= 256) videoGrants.delete(videoGrants.keys().next().value)
            videoGrants.set(id, {
              target: start.target, context: start.context, resource, file, stat, mime, expires: Date.now() + 30 * 60 * 1000,
            })
            videos.push({ ...ref, kind: 'video', src: `custom-cover://${start.context.token}/video/${id}` })
          }
        } else if (resourceType === 'manga') {
          const file = await resolveFile(resource)
          if (!file) continue
          const names = await pageNames(file)
          const marks = new Set(resource.bookmarks.filter(index => Number.isSafeInteger(index) && index >= 0 && index < names.length))
          const indices = new Set([...marks, ...names.slice(0, 24).map((_name, index) => index)])
          for (const pageIndex of indices) {
            if (sources.length >= 96) break
            const src = preview(await pageBytes(file, names[pageIndex], pageIndex))
            if (src) sources.push({ ...ref, kind: 'album', src, pageIndex, bookmarked: marks.has(pageIndex) })
          }
        } else {
          const src = preview(await memberBytes(resource))
          if (src) sources.push({ ...ref, kind: 'image', src })
        }
      } catch { /* An unavailable source does not hide the remaining members. */ }
    }
    return access(start.context, repo.isCreatorCover(start.target), db => {
      if (repo.isCreatorCover(start.target) && !facets.ensure(db).ok) return fail('COVER_UNAVAILABLE')
      if (!targetExists(db, start.target)) return fail('TARGET_NOT_FOUND')
      const identity = ref => JSON.stringify([ref.resourceType, ref.resourceId])
      const current = new Map(scopedResources(db, start.target).map(ref => [identity(ref), ref.data]))
      const originals = new Map(candidates.map(ref => [identity(ref), ref.data]))
      return {
        ok: true,
        sources: [...videos, ...sources].filter(item => {
          const key = identity(item)
          return current.has(key) && JSON.stringify(current.get(key)) === JSON.stringify(originals.get(key))
        }),
      }
    })
  }

  function readProtocolCover(url) {
    const match = /^custom-cover:\/\/([a-f0-9]{48})\/([a-f0-9]{64}\.jpg)\?v=\d{1,16}$/.exec(url)
    if (!match) return null
    const [, token, name] = match
    return access({ token }, false, (db, context) => {
      if (!repo.coverOwners(db, name).some(owner => repo.isCreatorCover(owner) || targetExists(db, owner))) return null
      const bytes = repo.readCoverAsset(db, name)
      if (bytes) {
        try { storeFile(context.root, name, bytes) } catch { /* Snapshot-embedded image remains usable. */ }
      }
      return bytes
    })
  }

  async function readVideoRequest(request) {
    const match = /^custom-cover:\/\/([a-f0-9]{48})\/video\/([a-f0-9-]{36})$/.exec(request.url)
    if (!match) return null
    const grant = videoGrants.get(match[2])
    if (!grant || grant.context.token !== match[1] || grant.expires <= Date.now()) return null
    const creator = repo.isCreatorCover(grant.target)
    const authorized = () => access(grant.context, creator, db =>
      (!creator || facets.ensure(db).ok) &&
      targetExists(db, grant.target) && Boolean(sameMember(db, grant.target, grant.resource))) === true
    if (!authorized()) return null
    const identity = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
    const handle = await fs.promises.open(grant.file, OPEN_FLAGS)
    let handedOff = false
    try {
      const stat = await checkedStat(grant.file)
      if (!stat || identity(stat) !== identity(grant.stat) ||
          identity(await handle.stat({ bigint: true })) !== identity(grant.stat) || !authorized()) return null
      const size = Number(stat.size)
      const range = request.headers.get('Range')
      let start = 0
      let end = size - 1
      if (range) {
        const bounds = /^bytes=(\d+)-(\d*)$/.exec(range)
        if (!bounds) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
        start = Number(bounds[1])
        if (bounds[2]) end = Math.min(end, Number(bounds[2]))
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) {
          return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
        }
      }
      const headers = {
        'Content-Type': grant.mime, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
      }
      if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
      if (request.method === 'HEAD') return new Response(null, { status: range ? 206 : 200, headers })
      const body = Readable.toWeb(handle.createReadStream({ start, end }))
      const response = new Response(body, { status: range ? 206 : 200, headers })
      handedOff = true
      return response
    } finally {
      if (!handedOff) await handle.close()
    }
  }

  async function readRepresentativeCover(url) {
    const match = /^custom-cover:\/\/([a-f0-9]{48})\/creator\/([A-Za-z0-9_-]{1,535})$/.exec(url)
    if (!match) return null
    const [, token, identity] = match
    const targetId = Buffer.from(identity, 'base64url').toString('utf8')
    const target = repo.normalizeTarget({ targetKind: 'creator_cover', targetType: '', targetId })
    if (!target || Buffer.from(targetId).toString('base64url') !== identity) return null
    const selection = access({ token }, true, (db, context) => ({
      root: context.root,
      candidates: facets.ensure(db).ok ? scopedResources(db, target, undefined, 4).slice(0, 8) : [],
    }))
    if (!selection.candidates) return null
    for (const candidate of selection.candidates) {
      try {
        const { coverPath, cachedCoverPath, thumbnail } = candidate.data
        let asset = null
        for (const source of [coverPath, cachedCoverPath, thumbnail]) {
          const cover = resolveSavedCoverPath(field(source), selection.root)
          if (!cover) continue
          try {
            asset = encodeCover(nativeImage, await readImageFile(cover), undefined, 256)
            if (asset) break
          } catch { /* Fall back to another registered cover or the work's own image. */ }
        }
        if (!asset && ['singleImage', 'manga'].includes(candidate.resourceType)) {
          asset = encodeCover(nativeImage, await memberBytes(candidate), undefined, 256)
        }
        if (!asset) continue
        const current = access({ token }, true, db => facets.ensure(db).ok && sameMember(db, target, candidate))
        if (current === true) return asset.jpeg
      } catch { /* Unavailable artwork can fall through to the next indexed work. */ }
    }
    return null
  }

  async function representativeBytes(url) {
    const current = representativeRequests.get(url)
    if (current) return current
    if (representativeRequests.size >= 64) return null
    const result = readRepresentativeCover(url)
    representativeRequests.set(url, result)
    try { return await result } finally { representativeRequests.delete(url) }
  }

  async function protocolResponse(request) {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 })
    try {
      if (request.url.includes('/video/')) {
        return await readVideoRequest(request) || new Response(null, { status: 404 })
      }
      const bytes = request.url.includes('/creator/')
        ? await representativeBytes(request.url)
        : readProtocolCover(request.url)
      if (Buffer.isBuffer(bytes)) return new Response(request.method === 'HEAD' ? null : bytes, {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      })
    } catch { /* Missing or inaccessible media receives the same response. */ }
    return new Response(null, { status: 404 })
  }

  return {
    get, batch, begin, imageSave, listSources, saveMember, readProtocolCover, protocolResponse,
    collectFromDatabase: file => {
      const current = scope()
      if (current?.file === file) collect(current)
    },
    updateFocal: (input, focal) => commit(begin(input), 'focal', focal),
    reset: input => commit(begin(input), 'reset'),
    checkStart: start => access(start.context, false, db => targetExists(db, start.target)
      ? { ok: true } : fail('TARGET_NOT_FOUND')),
  }
}

module.exports = { createCustomCoverService, encodeCover, rasterMime, readImageFile }
