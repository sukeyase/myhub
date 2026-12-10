'use strict'

const { secureHandle } = require('../utils/ipc-gate')
const { getTrustedRole } = require('../utils/trusted-webcontents')
const { readAudioSidecar } = require('../services/audio-sidecar')
const { LEASE_PATTERN } = require('../database/media-playback')

function fail(code) { return { ok: false, code } }

function validResourceId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 255 && !/[\u0000-\u001f\u007f]/.test(value)
}

function validSample(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  const keys = Reflect.ownKeys(input)
  return keys.length === 5 &&
    ['lease', 'sequence', 'positionMs', 'durationMs', 'completed'].every(key => Object.prototype.hasOwnProperty.call(input, key)) &&
    typeof input.lease === 'string' && LEASE_PATTERN.test(input.lease) &&
    Number.isSafeInteger(input.sequence) && input.sequence >= 1 &&
    Number.isSafeInteger(input.positionMs) && input.positionMs >= 0 &&
    Number.isSafeInteger(input.durationMs) && input.durationMs >= 0 &&
    typeof input.completed === 'boolean'
}

function registerMediaPlaybackIpcHandlers(ipcMain, { service, getVideoBinding, acknowledgeVideoClose } = {}) {
  if (!service || typeof getVideoBinding !== 'function' || typeof acknowledgeVideoClose !== 'function') {
    throw new TypeError('Playback service and video binding readers are required')
  }
  const roles = ['main', 'folder', 'video']
  const audioOwnerLifecycles = new WeakMap()

  const audioOwner = event => `electron:audio:${event.sender.id}`

  function trackAudioOwnerLifecycle(sender, owner) {
    let lifecycle = audioOwnerLifecycles.get(sender)
    if (!lifecycle) {
      lifecycle = { owner, active: false }
      const release = () => {
        if (!lifecycle.active) return
        lifecycle.active = false
        service.closeOwner(lifecycle.owner)
      }
      audioOwnerLifecycles.set(sender, lifecycle)
      sender.on('render-process-gone', release)
      sender.once('destroyed', release)
    }
    lifecycle.active = true
  }

  secureHandle(ipcMain, 'playback:read', async (event, input) => {
    const role = getTrustedRole(event.sender)
    let reference
    let bookmarkPositionMs
    if (role === 'main' || role === 'folder') {
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          Reflect.ownKeys(input).length !== 2 ||
          !Object.prototype.hasOwnProperty.call(input, 'resourceType') ||
          !Object.prototype.hasOwnProperty.call(input, 'resourceId') ||
          input.resourceType !== 'audio' || !validResourceId(input.resourceId)) return fail('INVALID_INPUT')
      reference = { resourceType: 'audio', resourceId: input.resourceId }
    } else if (role === 'video') {
      if (input !== undefined) return fail('INVALID_INPUT')
      const binding = getVideoBinding(event.sender)
      if (!binding || binding.resourceType !== 'video' || !validResourceId(binding.resourceId)) return fail('NOT_FOUND')
      reference = { resourceType: 'video', resourceId: binding.resourceId, libraryId: binding.libraryId }
      bookmarkPositionMs = binding.bookmarkPositionMs
    } else {
      return fail('UNAUTHORIZED')
    }
    const snapshot = service.readProgress(reference)
    if (!snapshot?.ok) return fail(snapshot?.code || 'PLAYBACK_UNAVAILABLE')
    return { ok: true, progress: snapshot.progress,
      ...(Number.isSafeInteger(bookmarkPositionMs) ? { bookmarkPositionMs } : {}) }
  }, { allowedRoles: roles })

  secureHandle(ipcMain, 'playback:begin', async (event, input) => {
    const role = getTrustedRole(event.sender)
    if (role === 'main' || role === 'folder') {
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          !Reflect.ownKeys(input).every(key => ['resourceType', 'resourceId', 'audioSourcePath'].includes(key)) ||
          !Object.prototype.hasOwnProperty.call(input, 'resourceType') ||
          !Object.prototype.hasOwnProperty.call(input, 'resourceId') ||
          input.resourceType !== 'audio' || !validResourceId(input.resourceId)) return fail('INVALID_INPUT')
      const owner = audioOwner(event)
      const begun = service.begin({
        resourceType: 'audio', resourceId: input.resourceId,
        owner, recordActivity: false,
        ...(Object.hasOwn(input, 'audioSourcePath') && typeof input.audioSourcePath === 'string' &&
          input.audioSourcePath.length <= 4096 && !input.audioSourcePath.includes('\0')
          ? { audioSourcePath: input.audioSourcePath } : {}),
      })
      if (begun?.ok) trackAudioOwnerLifecycle(event.sender, owner)
      return begun
    }
    if (role === 'video') {
      if (input !== undefined) return fail('INVALID_INPUT')
      const binding = getVideoBinding(event.sender)
      if (!binding || binding.resourceType !== 'video' || !validResourceId(binding.resourceId)) return fail('NOT_FOUND')
      return service.begin({
        resourceType: 'video', resourceId: binding.resourceId, libraryId: binding.libraryId,
        owner: `electron:video:${event.sender.id}`, recordActivity: false,
      })
    }
    return fail('UNAUTHORIZED')
  }, { allowedRoles: roles })

  secureHandle(ipcMain, 'playback:update', async (event, input) => {
    if (!validSample(input)) return fail('INVALID_INPUT')
    const role = getTrustedRole(event.sender)
    if (role === 'main' || role === 'folder') return service.update(input, audioOwner(event))
    if (role === 'video') {
      if (!getVideoBinding(event.sender)) return fail('STALE_LEASE')
      return service.update(input, `electron:video:${event.sender.id}`)
    }
    return fail('UNAUTHORIZED')
  }, { allowedRoles: roles })

  secureHandle(ipcMain, 'playback:close', async (event, input) => {
    const role = getTrustedRole(event.sender)
    const owner = role === 'main' || role === 'folder' ? audioOwner(event)
      : role === 'video' ? `electron:video:${event.sender.id}` : null
    if (!owner) return fail('UNAUTHORIZED')
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        !Reflect.ownKeys(input).every(key => key === 'lease' || (role === 'video' && key === 'finalSample')) ||
        !Object.prototype.hasOwnProperty.call(input, 'lease') ||
        typeof input.lease !== 'string' || !LEASE_PATTERN.test(input.lease)) return fail('INVALID_INPUT')
    if (role === 'video' && !getVideoBinding(event.sender)) return fail('STALE_LEASE')
    if (Object.hasOwn(input, 'finalSample')) {
      const finalSample = input.finalSample
      if (!validSample(finalSample) || finalSample.lease !== input.lease) return fail('INVALID_INPUT')
      const saved = service.update(finalSample, owner)
      if (!saved?.ok) return saved || fail('PLAYBACK_UNAVAILABLE')
    }
    return service.close({ lease: input.lease }, owner)
  }, { allowedRoles: roles })

  const sidecarReads = new WeakSet()
  secureHandle(ipcMain, 'read-audio-sidecar', async (event, token, ...extra) => {
    const unavailable = { status: 'unavailable' }
    if (extra.length || typeof token !== 'string' || !LEASE_PATTERN.test(token) ||
        sidecarReads.has(event.sender) || typeof service.resolveActiveAudioSource !== 'function') return unavailable
    sidecarReads.add(event.sender)
    try {
      const owner = audioOwner(event)
      const source = await service.resolveActiveAudioSource(token, owner)
      if (!source) return unavailable
      const rows = await readAudioSidecar(source, async () => await service.resolveActiveAudioSource(token, owner) === source)
      if (!rows.length || await service.resolveActiveAudioSource(token, owner) !== source) return unavailable
      return { status: 'ready', rows }
    } catch { return unavailable } finally { sidecarReads.delete(event.sender) }
  }, { allowedRoles: ['main', 'folder'], deny: () => ({ status: 'unavailable' }) })

  secureHandle(ipcMain, 'playback:video-close-ready', async event => {
    if (getTrustedRole(event.sender) !== 'video' || !getVideoBinding(event.sender)) return fail('UNAUTHORIZED')
    return acknowledgeVideoClose(event.sender)
  }, { allowedRoles: ['video'] })
}

module.exports = { registerMediaPlaybackIpcHandlers, validSample }
