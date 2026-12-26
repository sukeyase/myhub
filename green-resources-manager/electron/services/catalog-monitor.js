'use strict'

const { randomUUID } = require('node:crypto')
const { promises: fs, watch } = require('node:fs')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { createCatalogHealth, inspectSource, safePath, contains, snapshot, fault } = require('./catalog-health')

const MAX_ROOTS = 8
const MAX_DIRECTORIES = 256
const MAX_ENTRIES = 10000
const CANCELLED = 'CATALOG_MONITOR_CANCELLED'
const displayCounts = () => ({ files: 0, added: 0, changed: 0, removed: 0 })

function createCatalogMonitor({
  scope, libraryId, assertCurrent, withDatabase, chooseDirectory,
  evaluateSource = () => false, confirmContent, checkManagedSource, resolveBoundSource,
  debounceMs = 250, stabilityMs = 500, recoveryMs = 3000,
}) {
  if (!['public', 'private'].includes(scope) || typeof libraryId !== 'string' || !libraryId ||
      [assertCurrent, withDatabase, chooseDirectory, evaluateSource].some(fn => typeof fn !== 'function')) {
    throw fault('CATALOG_MONITOR_INPUT')
  }
  const roots = new Map()
  const jobs = new Set()
  let disposed = false
  let choosing = false
  let scanGeneration = 0

  const health = createCatalogHealth({
    scope, libraryId, withDatabase, evaluateSource, confirmContent, checkManagedSource, resolveBoundSource,
    isOffline: file => [...roots.values()].some(state => state.status === 'offline' && contains(state.root, file)),
  })

  function dispose() {
    if (disposed) return
    disposed = true
    for (const state of roots.values()) stop(state)
    for (const job of jobs) job.controller.abort()
  }

  function current() {
    if (!disposed) {
      try {
        assertCurrent()
        return
      } catch {
        dispose()
      }
    }
    throw fault(CANCELLED)
  }

  async function runJob(state, run) {
    const controller = new AbortController()
    const job = { state, controller }
    jobs.add(job)
    const checkpoint = () => {
      current()
      if (controller.signal.aborted || (state && !roots.has(state.id))) throw fault(CANCELLED)
    }
    try {
      checkpoint()
      const result = await run(checkpoint, controller.signal)
      checkpoint()
      return result
    } catch (error) {
      if (controller.signal.aborted || disposed || error?.code === CANCELLED) return { status: 'cancelled' }
      throw error
    } finally {
      jobs.delete(job)
    }
  }

  function stop(state) {
    roots.delete(state.id)
    clearTimeout(state.timer)
    clearInterval(state.recovery)
    for (const watcher of state.watchers.values()) watcher.close()
    state.watchers.clear()
    state.pending.clear()
    state.entries.clear()
    for (const job of jobs) if (job.state === state) job.controller.abort()
  }

  function schedule(state, directory) {
    if (disposed || !roots.has(state.id)) return
    if (directory) state.pending.add(directory)
    clearTimeout(state.timer)
    state.timer = setTimeout(() => {
      state.timer = null
      if (state.running || !state.pending.size) return
      const pending = [...state.pending]
      state.pending.clear()
      scan(state, pending).catch(() => {
        unavailable(state)
      })
    }, debounceMs)
    state.timer.unref()
  }

  function watchDirectory(state, directory, stat) {
    const identity = [stat.dev, stat.ino].join(':')
    const prior = state.watchers.get(directory)
    if (prior?.identity === identity) return
    if (prior) {
      prior.close()
      state.watchers.delete(directory)
    }
    if (state.watchers.size >= MAX_DIRECTORIES) return
    try {
      const watcher = watch(directory, { persistent: false }, () => schedule(state, directory))
      const entry = { identity, close: () => watcher.close() }
      watcher.on('error', () => {
        watcher.close()
        if (state.watchers.get(directory) === entry) state.watchers.delete(directory)
        schedule(state, state.root)
      })
      state.watchers.set(directory, entry)
    } catch {
      state.status = 'unavailable'
    }
  }

  function detach(state) {
    for (const watcher of state.watchers.values()) watcher.close()
    state.watchers.clear()
    state.pending.clear()
  }

  function unavailable(state) {
    detach(state)
    state.entries.clear()
    state.counts = displayCounts()
    state.status = 'unavailable'
  }

  function markRootUnavailable(state, status) {
    if (status === 'unavailable') {
      unavailable(state)
    } else {
      detach(state)
      state.status = 'offline'
    }
  }

  function commitScan(state, entries, directories, starts, limited) {
    const previous = state.entries
    let added = 0
    let changed = 0
    let removed = 0
    for (const [file, metadata] of entries) {
      if (!previous.has(file)) added++
      else if (previous.get(file) !== metadata) changed++
    }
    for (const [file, metadata] of previous) {
      if (entries.has(file)) continue
      if (limited && entries.size < MAX_ENTRIES) entries.set(file, metadata)
      else if (!limited) removed++
    }
    state.entries = entries
    state.counts = { files: entries.size, added, changed, removed }
    state.status = limited ? 'limited' : 'watching'
    for (const [directory, watcher] of state.watchers) {
      if (starts.some(start => contains(start, directory)) && !directories.has(directory)) {
        watcher.close()
        state.watchers.delete(directory)
      }
    }
  }

  async function scan(state, requested) {
    if (state.running) return state.running
    const starts = requested.filter(candidate => contains(state.root, candidate) &&
      !requested.some(other => other !== candidate && contains(other, candidate)))
    const unaffectedWatchers = [...state.watchers.keys()].filter(
      watched => !starts.some(start => contains(start, watched))
    ).length
    state.running = runJob(state, async (checkpoint, signal) => {
      health.assertDatabase(checkpoint)
      const inspect = (file, expected) => inspectSource(file, {
        scope, libraryId, evaluateSource, purpose: 'monitor', expected, checkpoint,
      })
      const root = await inspect(state.root, 'directory')
      checkpoint()
      const rootIdentity = root.stat && [root.stat.dev, root.stat.ino].join(':')
      if (root.status !== 'available' || (state.rootIdentity && rootIdentity !== state.rootIdentity)) {
        markRootUnavailable(state, root.status)
        return { status: state.status, counts: { ...state.counts } }
      }
      const entries = new Map([...state.entries].filter(([file]) => !starts.some(start => contains(start, file))))
      const directories = new Set()
      const proposals = new Map()
      const pending = [...starts]
      let examined = 0
      let limited = false
      while (pending.length && !limited) {
        const directory = pending.pop()
        if (directories.size + unaffectedWatchers >= MAX_DIRECTORIES) {
          limited = true
          break
        }
        const directoryProbe = await inspect(directory, 'directory')
        checkpoint()
        if (directoryProbe.status !== 'available') continue
        let reader
        try {
          reader = await fs.opendir(directoryProbe.file)
        } catch {
          continue
        }
        let verified = false
        try {
          const rechecked = await inspect(directory, 'directory')
          checkpoint()
          verified = rechecked.status === 'available' && rechecked.stat.dev === directoryProbe.stat.dev &&
            rechecked.stat.ino === directoryProbe.stat.ino
        } finally {
          if (!verified) await reader.close()
        }
        if (!verified) continue
        directories.add(directory)
        // Start watching before enumerating so writes during a scan queue a follow-up.
        watchDirectory(state, directory, directoryProbe.stat)
        if (!state.watchers.has(directory)) limited = true
        for await (const child of reader) {
          checkpoint()
          if (++examined > MAX_ENTRIES || entries.size + proposals.size >= MAX_ENTRIES) {
            limited = true
            break
          }
          const file = path.join(directory, child.name)
          if (!contains(state.root, file)) continue
          if (child.isDirectory()) {
            pending.push(file)
          } else if (child.isFile()) {
            const probe = await inspect(file)
            checkpoint()
            if (probe.status !== 'available' || !probe.stat.isFile()) continue
            const metadata = snapshot(probe.stat)
            if (state.entries.get(file) === metadata) entries.set(file, metadata)
            else proposals.set(file, metadata)
          }
        }
      }
      if (proposals.size) await delay(stabilityMs, undefined, { signal })
      for (const [file, metadata] of proposals) {
        const probe = await inspect(file)
        checkpoint()
        if (probe.status === 'available' && snapshot(probe.stat) === metadata) {
          entries.set(file, metadata)
        } else if (probe.status === 'available') {
          const old = state.entries.get(file)
          if (old !== undefined) entries.set(file, old)
          state.pending.add(path.dirname(file))
        }
      }
      health.assertDatabase(checkpoint)
      commitScan(state, entries, directories, starts, limited)
      return { status: state.status, counts: { ...state.counts } }
    })
    try {
      return await state.running
    } finally {
      state.running = null
      if (state.pending.size) schedule(state)
    }
  }

  async function recover(state) {
    if (state.running || state.recovering) return
    state.recovering = true
    try {
      await runJob(state, async checkpoint => {
        health.assertDatabase(checkpoint)
        const root = await inspectSource(state.root, {
          scope, libraryId, evaluateSource, purpose: 'monitor', expected: 'directory', checkpoint,
        })
        checkpoint()
        if (root.status !== 'available' || [root.stat.dev, root.stat.ino].join(':') !== state.rootIdentity) {
          markRootUnavailable(state, root.status)
        } else if (!state.watchers.has(state.root)) {
          schedule(state, state.root)
        }
      })
    } catch {
      unavailable(state)
    } finally {
      state.recovering = false
    }
  }

  async function start() {
    if (choosing || roots.size >= MAX_ROOTS) return { status: 'unavailable' }
    choosing = true
    try {
      return await runJob(null, async checkpoint => {
        health.assertDatabase(checkpoint)
        const selected = await chooseDirectory()
        health.assertDatabase(checkpoint)
        if (selected === null) return { status: 'declined' }
        const root = safePath(selected, scope)
        if (!root || [...roots.values()].some(state => contains(state.root, root) || contains(root, state.root))) {
          return { status: 'unavailable' }
        }
        const probe = await inspectSource(root, {
          scope, libraryId, evaluateSource, purpose: 'monitor', expected: 'directory', checkpoint,
        })
        health.assertDatabase(checkpoint)
        if (probe.status !== 'available') return { status: 'unavailable' }
        const id = randomUUID()
        const state = {
          id, root, rootIdentity: [probe.stat.dev, probe.stat.ino].join(':'),
          status: 'watching', counts: displayCounts(), watchers: new Map(),
          entries: new Map(), pending: new Set(), running: null, timer: null,
        }
        roots.set(id, state)
        state.recovery = setInterval(() => { void recover(state) }, recoveryMs)
        state.recovery.unref()
        schedule(state, root)
        return { status: 'watching', monitorId: id }
      })
    } finally {
      choosing = false
    }
  }

  async function execute(input) {
    try {
      current()
      switch (input?.action) {
        case 'monitorStart':
          return await start()
        case 'monitorStatus':
          try {
            health.assertDatabase(current)
          } catch (error) {
            for (const state of roots.values()) stop(state)
            throw error
          }
          return { monitors: [...roots.values()].map(state => ({
            monitorId: state.id, status: state.status, counts: { ...state.counts },
          })) }
        case 'monitorStop': {
          const state = roots.get(input.monitorId)
          if (!state) return { status: 'unavailable' }
          stop(state)
          return { status: 'stopped' }
        }
        case 'rescan': {
          const state = roots.get(input.monitorId)
          if (!state) return { status: 'unavailable' }
          const requestedGeneration = scanGeneration
          if (state.running) await state.running
          current()
          if (!roots.has(state.id) || requestedGeneration !== scanGeneration) return { status: 'cancelled' }
          clearTimeout(state.timer)
          state.pending.clear()
          return await scan(state, [state.root])
        }
        case 'health':
        case 'duplicates':
          return await runJob(null, checkpoint => health[input.action](input, checkpoint))
        case 'cancelScan':
          scanGeneration++
          for (const job of jobs) job.controller.abort()
          for (const state of roots.values()) {
            clearTimeout(state.timer)
            state.pending.clear()
          }
          return { status: 'cancelled' }
        default:
          throw fault('CATALOG_MONITOR_INPUT')
      }
    } catch (error) {
      if (error?.code === CANCELLED) return { status: 'cancelled' }
      if (['CATALOG_MONITOR_INPUT', 'CATALOG_MONITOR_DATABASE'].includes(error?.code)) throw error
      throw fault('CATALOG_MONITOR_FAILED')
    }
  }

  return { execute, dispose }
}

module.exports = { createCatalogMonitor }
