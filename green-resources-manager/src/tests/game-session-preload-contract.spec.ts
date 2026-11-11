// @vitest-environment node

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const PRELOAD_PATH = resolve(process.cwd(), 'electron', 'preload.js')
const MANIFEST_PATH = resolve(process.cwd(), 'scripts', 'preload-semantic-contract.json')
const SEMANTIC_HELPER = require('../../scripts/preload-semantic-contract.cjs') as {
  analyzePreloadSemantics: (source: string, manifest: Record<string, unknown>) => { ok: boolean; errors: string[]; noEagerInvoke: boolean }
}
const PRELOAD_SOURCE = readFileSync(PRELOAD_PATH, 'utf8')
const PRELOAD_MANIFEST = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Record<string, unknown>

type InvokeCall = { channel: string; args: unknown[] }

function createPreloadHarness() {
  const calls: InvokeCall[] = []
  const listeners = new Map<string, Set<(...args: any[]) => void>>()
  const removed: Array<{ channel: string; listener: (...args: any[]) => void }> = []
  const denial = { ok: false, code: 'UNAUTHORIZED', message: '未授权的调用来源' }
  const ipcRenderer = {
    invoke: async (channel: string, ...args: unknown[]) => {
      calls.push({ channel, args })
      return { ...denial, channel }
    },
    on: (channel: string, listener: (...args: any[]) => void) => {
      const registered = listeners.get(channel) ?? new Set()
      registered.add(listener)
      listeners.set(channel, registered)
      return ipcRenderer
    },
    removeListener: (channel: string, listener: (...args: any[]) => void) => {
      listeners.get(channel)?.delete(listener)
      removed.push({ channel, listener })
      return ipcRenderer
    },
    removeAllListeners: () => ipcRenderer,
  }
  let exposedApi: Record<string, any> | null = null
  runInNewContext(PRELOAD_SOURCE, {
    require: (specifier: string) => {
      if (specifier !== 'electron') throw new Error('unexpected preload dependency: ' + specifier)
      return {
        contextBridge: { exposeInMainWorld: (_name: string, api: Record<string, any>) => { exposedApi = api } },
        ipcRenderer,
      }
    },
    process: { env: {} },
    window: { addEventListener: () => undefined },
    console: { log() {}, warn() {}, error() {} },
  })
  const api = exposedApi as Record<string, any> | null
  if (!api) throw new Error('preload did not expose electronAPI')
  return { api, calls, listeners, removed, denial }
}

describe('game session preload bridge contract', () => {
  it('passes each session request through one fixed IPC argument and preserves transport denial', async () => {
    const fixture = createPreloadHarness()
    const launchInput = {
      resourceRef: { resourceType: 'games', resourceId: 'fixture-game' },
      executablePath: 'C:\\owned\\game.exe',
      launchRoute: 'normal',
    }
    const targetInput = { resourceRef: launchInput.resourceRef, sessionId: 'session-1' }
    const syncInput = { targets: [targetInput] }
    const candidatesInput = { resourceRef: launchInput.resourceRef, sessionId: 'session-1' }
    const bindInput = { resourceRef: launchInput.resourceRef, sessionId: 'session-1', selectionId: 'selection-1', candidateId: 'candidate-1' }
    const cancelInput = { resourceRef: launchInput.resourceRef, sessionId: 'session-1', scope: 'attempt' }

    await expect(fixture.api.launchGameSession(launchInput)).resolves.toEqual({ ...fixture.denial, channel: 'launch-game-session' })
    await expect(fixture.api.terminateGameSession(targetInput)).resolves.toEqual({ ...fixture.denial, channel: 'terminate-game-session' })
    await expect(fixture.api.syncGameSessions(syncInput)).resolves.toEqual({ ...fixture.denial, channel: 'sync-game-sessions' })
    await expect(fixture.api.listGameSessionCandidates(candidatesInput)).resolves.toEqual({ ...fixture.denial, channel: 'list-game-session-candidates' })
    await expect(fixture.api.bindGameSessionCandidate(bindInput)).resolves.toEqual({ ...fixture.denial, channel: 'bind-game-session-candidate' })
    await expect(fixture.api.cancelGameSessionBinding(cancelInput)).resolves.toEqual({ ...fixture.denial, channel: 'cancel-game-session-binding' })
    expect(fixture.calls).toEqual([
      { channel: 'launch-game-session', args: [launchInput] },
      { channel: 'terminate-game-session', args: [targetInput] },
      { channel: 'sync-game-sessions', args: [syncInput] },
      { channel: 'list-game-session-candidates', args: [candidatesInput] },
      { channel: 'bind-game-session-candidate', args: [bindInput] },
      { channel: 'cancel-game-session-binding', args: [cancelInput] },
    ])
  })

  it('keeps the legacy launch ABI and returns an exact session-listener unsubscribe', async () => {
    const fixture = createPreloadHarness()
    await fixture.api.launchGame('C:\\owned\\legacy.exe', 'Legacy')
    await fixture.api.launchGame('C:\\owned\\legacy.exe', 'Legacy', null)
    await fixture.api.launchGame('C:\\owned\\legacy.exe', 'Legacy', { mode: 'direct' })
    expect(fixture.calls.slice(0, 3)).toEqual([
      { channel: 'launch-game', args: ['C:\\owned\\legacy.exe', 'Legacy'] },
      { channel: 'launch-game', args: ['C:\\owned\\legacy.exe', 'Legacy'] },
      { channel: 'launch-game', args: ['C:\\owned\\legacy.exe', 'Legacy', { mode: 'direct' }] },
    ])

    const received: unknown[] = []
    const unsubscribe = fixture.api.onGameSessionChanged((_event: unknown, payload: unknown) => received.push(payload))
    const registered = [...(fixture.listeners.get('game-session-changed') || [])]
    expect(registered).toHaveLength(1)
    const listener = registered[0]
    if (!listener) throw new Error('session listener was not registered')
    const payload = { resourceRef: { resourceType: 'games', resourceId: 'fixture-game' }, sessionId: 'session-1', phase: 'running' }
    listener({}, payload)
    expect(received).toEqual([payload])
    unsubscribe()
    expect(fixture.listeners.get('game-session-changed')?.size).toBe(0)
    expect(fixture.removed).toEqual([{ channel: 'game-session-changed', listener }])
  })

  it('keeps the semantic manifest aligned with the seven game session bridge keys without eager invokes', () => {
    const result = SEMANTIC_HELPER.analyzePreloadSemantics(PRELOAD_SOURCE, PRELOAD_MANIFEST)
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual([])
    expect(result.noEagerInvoke).toBe(true)
  })
})
