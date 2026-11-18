import { expect, it, vi } from 'vitest'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'

const localRequire = createRequire(import.meta.url)
const preloadContract = localRequire('../../scripts/preload-semantic-contract.cjs') as {
  analyzePreloadSemantics: (source: string, manifest: Record<string, any>) => {
    ok: boolean
    errors: string[]
    keys: string[]
    expectedKeys: string[]
    noEagerInvoke: boolean
  }
  assessRuntimeKeys: (expected: string[], runtime: string[], allowedDiagnosticKeys?: string[]) => {
    ok: boolean
    missingKeys: string[]
    extraKeys: string[]
    duplicateKeys: string[]
    unexpectedExtraKeys: string[]
  }
}

const manifest = JSON.parse(fs.readFileSync('scripts/preload-semantic-contract.json', 'utf8')) as Record<string, any>

function replaceOnce(source: string, before: string, after: string): string {
  const lineEnding = source.includes('\r\n') ? '\r\n' : '\n'
  const normalizedSource = source.replace(/\r\n/g, '\n')
  const normalizedBefore = before.replace(/\r\n/g, '\n')
  const normalizedAfter = after.replace(/\r\n/g, '\n')
  const start = normalizedSource.indexOf(normalizedBefore)
  if (start < 0 || normalizedSource.indexOf(normalizedBefore, start + normalizedBefore.length) >= 0) {
    throw new Error('expected one source fragment for a controlled in-memory contract case')
  }
  const replaced = normalizedSource.slice(0, start) + normalizedAfter + normalizedSource.slice(start + normalizedBefore.length)
  return lineEnding === '\r\n' ? replaced.replace(/\n/g, '\r\n') : replaced
}

it('replaceOnce preserves LF and CRLF while requiring exactly one marker', () => {
  const marker = 'first\nsecond'
  const replacement = 'changed'
  const lfSource = `before\n${marker}\nafter`
  const crlfSource = lfSource.replace(/\n/g, '\r\n')

  expect(replaceOnce(lfSource, marker, replacement)).toBe(`before\n${replacement}\nafter`)
  expect(replaceOnce(crlfSource, marker, replacement)).toBe(`before\r\n${replacement}\r\nafter`)
  expect(() => replaceOnce(lfSource, 'missing marker', replacement)).toThrow()
  expect(() => replaceOnce(`${crlfSource}\r\n${marker}`, marker, replacement)).toThrow()
})

function cloneManifest(): Record<string, any> {
  return JSON.parse(JSON.stringify(manifest))
}

it('actual preload exposes the independent semantic contract and stays inert before startup', () => {
  const source = fs.readFileSync('electron/preload.js', 'utf8')
  const assessment = preloadContract.analyzePreloadSemantics(source, manifest)
  expect(assessment.ok, assessment.errors.join('\n')).toBe(true)
  expect(assessment.noEagerInvoke).toBe(true)

  const exposed: Array<{ name: string; api: Record<string, unknown> }> = []
  const invoke = vi.fn(() => { throw new Error('preload contract inspection must not invoke IPC') })
  const on = vi.fn()
  const removeListener = vi.fn()
  const removeAllListeners = vi.fn()
  runInNewContext(source, {
    require: (name: string) => {
      if (name !== 'electron') throw new Error('unexpected preload dependency')
      return {
        contextBridge: {
          exposeInMainWorld: (name: string, api: Record<string, unknown>) => exposed.push({ name, api }),
        },
        ipcRenderer: { invoke, on, removeListener, removeAllListeners },
      }
    },
    window: { addEventListener: vi.fn() },
    console: { log: vi.fn() },
  })

  expect(exposed).toHaveLength(1)
  expect(exposed[0].name).toBe('electronAPI')
  expect(Object.keys(exposed[0].api).sort()).toEqual([...assessment.expectedKeys].sort())
  expect(exposed[0].api.folderList).toBeDefined()
  expect(exposed[0].api.favoriteSet).toBeDefined()
  expect(exposed[0].api.categoryList).toBeDefined()
  expect(exposed[0].api.openFolderInTab).toBeDefined()
  expect(exposed[0].api.categoryTagFacets).toBeDefined()
  expect(invoke).not.toHaveBeenCalled()
  expect(on).toHaveBeenCalledTimes(1)
  expect(on).toHaveBeenCalledWith('app-ready', expect.any(Function))
})

it('requires three direct safety-key arguments and forwards them unchanged', () => {
  const source = fs.readFileSync('electron/preload.js', 'utf8')
  const accepted = preloadContract.analyzePreloadSemantics(source, manifest)
  expect(accepted.ok, accepted.errors.join('\n')).toBe(true)
  expect(manifest.defaultApis.invokes.filter((row: unknown) =>
    Array.isArray(row) && row[0] === 'setSafetyKey'
  )).toEqual([['setSafetyKey', 'set-safety-key', 3]])

  const original = "setSafetyKey: (enabled, url, shortcut) => ipcRenderer.invoke('set-safety-key', enabled, url, shortcut)"
  const invalid = [
    "setSafetyKey: (enabled, url) => ipcRenderer.invoke('set-safety-key', enabled, url)",
    "setSafetyKey: (enabled, url, shortcut) => ipcRenderer.invoke('set-safety-key', enabled, url)",
    "setSafetyKey: (enabled, url, shortcut) => ipcRenderer.invoke('set-safety-key', enabled, shortcut, url)",
    "setSafetyKey: (enabled, url, shortcut) => ipcRenderer.invoke('set-safety-key', enabled, url, 'Escape')",
    "setSafetyKey: (enabled, url, shortcut) => ipcRenderer.invoke('set-safety-key', enabled, url, shortcut.trim())",
  ]
  for (const mutation of invalid) {
    const result = preloadContract.analyzePreloadSemantics(replaceOnce(source, original, mutation), manifest)
    expect(result.ok).toBe(false)
    expect(result.errors.join('\n')).toContain('setSafetyKey')
  }

  const exposed: Array<Record<string, unknown>> = []
  const invoke = vi.fn()
  runInNewContext(source, {
    require: (name: string) => {
      if (name !== 'electron') throw new Error('unexpected preload dependency')
      return {
        contextBridge: { exposeInMainWorld: (_name: string, api: Record<string, unknown>) => exposed.push(api) },
        ipcRenderer: { invoke, on: vi.fn(), removeListener: vi.fn(), removeAllListeners: vi.fn() },
      }
    },
    window: { addEventListener: vi.fn() },
    console: { log: vi.fn() },
  })
  expect(exposed).toHaveLength(1)
  const setSafetyKey = exposed[0].setSafetyKey
  if (typeof setSafetyKey !== 'function') throw new Error('missing setSafetyKey bridge')
  const url = 'https://example.test/path?x=1&y=2'
  const shortcut = '  Ctrl+Shift+F8  '
  setSafetyKey(true, url, shortcut)
  expect(invoke).toHaveBeenCalledExactlyOnceWith('set-safety-key', true, url, shortcut)
})

it('rejects capability drift and same-key IPC channel or parameter changes', () => {
  const source = fs.readFileSync('electron/preload.js', 'utf8')
  const accepted = preloadContract.analyzePreloadSemantics(source, manifest)
  expect(accepted.ok, accepted.errors.join('\n')).toBe(true)
  const expectBindingShadowRejected = (candidate: string) => {
    const result = preloadContract.analyzePreloadSemantics(candidate, manifest)
    expect(result.ok).toBe(false)
    expect(result.errors.some(error => error.startsWith('BINDING_SHADOW:'))).toBe(true)
  }

  const receiverParameterShadow = replaceOnce(
    source,
    "setFullscreen: (fullscreen) => ipcRenderer.invoke('set-fullscreen', fullscreen)",
    "setFullscreen: (ipcRenderer) => ipcRenderer.invoke('set-fullscreen', ipcRenderer)",
  )
  expectBindingShadowRejected(receiverParameterShadow)

  const receiverLocalShadow = replaceOnce(
    source,
    "onAppZoomChanged: (callback) => {\n    const fn = (event, data) => callback(data)\n    ipcRenderer.on('app-zoom-changed', fn)\n    return () => ipcRenderer.removeListener('app-zoom-changed', fn)\n  },",
    "onAppZoomChanged: (callback) => {\n    const ipcRenderer = (event, data) => callback(data)\n    ipcRenderer.on('app-zoom-changed', ipcRenderer)\n    return () => ipcRenderer.removeListener('app-zoom-changed', ipcRenderer)\n  },",
  )
  expectBindingShadowRejected(receiverLocalShadow)

  const callbackParameterShadow = replaceOnce(
    source,
    "onAppZoomChanged: (callback) => {\n    const fn = (event, data) => callback(data)",
    "onAppZoomChanged: (callback) => {\n    const fn = (event, callback) => callback(callback)",
  )
  expectBindingShadowRejected(callbackParameterShadow)

  const wrongChannel = replaceOnce(
    source,
    "getAppVersion: () => ipcRenderer.invoke('get-app-version')",
    "getAppVersion: () => ipcRenderer.invoke('get-system-info')",
  )
  expect(preloadContract.analyzePreloadSemantics(wrongChannel, manifest).ok).toBe(false)

  const reorderedParameters = replaceOnce(
    source,
    "sqliteSaveResource: (resourceType, resource) => ipcRenderer.invoke('sqlite-save-resource', resourceType, resource)",
    "sqliteSaveResource: (resourceType, resource) => ipcRenderer.invoke('sqlite-save-resource', resource, resourceType)",
  )
  expect(preloadContract.analyzePreloadSemantics(reorderedParameters, manifest).ok).toBe(false)

  const changedObjectField = replaceOnce(
    source,
    "tabClose: (tabId) => ipcRenderer.invoke('tab-close', { tabId })",
    "tabClose: (tabId) => ipcRenderer.invoke('tab-close', { id: tabId })",
  )
  expect(preloadContract.analyzePreloadSemantics(changedObjectField, manifest).ok).toBe(false)

  const unknownFunctionBody = replaceOnce(
    source,
    "getAppVersion: () => ipcRenderer.invoke('get-app-version')",
    "getAppVersion: () => { ipcRenderer.invoke('unexpected-eager-call'); return ipcRenderer.invoke('get-app-version') }",
  )
  expect(preloadContract.analyzePreloadSemantics(unknownFunctionBody, manifest).ok).toBe(false)

  const missingApi = replaceOnce(
    source,
    "categoryTagFacets: (input) => ipcRenderer.invoke('category-tag-facets', input),\n",
    '',
  )
  expect(preloadContract.analyzePreloadSemantics(missingApi, manifest).ok).toBe(false)

  const extraApi = replaceOnce(
    source,
    '\n}\n\nif (typeof process',
    "\n  unexpectedExtraCapability: () => ipcRenderer.invoke('unexpected-extra-capability'),\n}\n\nif (typeof process",
  )
  expect(preloadContract.analyzePreloadSemantics(extraApi, manifest).ok).toBe(false)

  const computedApiKey = replaceOnce(
    source,
    '\n}\n\nif (typeof process',
    "\n  ['dynamicCapability']: () => ipcRenderer.invoke('dynamic-capability'),\n}\n\nif (typeof process",
  )
  expect(preloadContract.analyzePreloadSemantics(computedApiKey, manifest).ok).toBe(false)

  const spreadApi = replaceOnce(
    source,
    '\n}\n\nif (typeof process',
    '\n  ...unknownCapabilities,\n}\n\nif (typeof process',
  )
  expect(preloadContract.analyzePreloadSemantics(spreadApi, manifest).ok).toBe(false)

  const duplicateApi = replaceOnce(
    source,
    "categoryTagFacets: (input) => ipcRenderer.invoke('category-tag-facets', input),\n",
    "categoryTagFacets: (input) => ipcRenderer.invoke('category-tag-facets', input),\n\tcategoryTagFacets: (input) => ipcRenderer.invoke('category-tag-facets', input),\n",
  )
  expect(preloadContract.analyzePreloadSemantics(duplicateApi, manifest).ok).toBe(false)

  const changedEventCleanup = replaceOnce(
    source,
    "ipcRenderer.removeListener('app-zoom-changed', fn)",
    "ipcRenderer.removeListener('other-event', fn)",
  )
  expect(preloadContract.analyzePreloadSemantics(changedEventCleanup, manifest).ok).toBe(false)

  const missingContract = cloneManifest()
  missingContract.defaultApis.invokes = missingContract.defaultApis.invokes
    .filter((entry: unknown[]) => entry[0] !== 'categoryTagFacets')
  expect(preloadContract.analyzePreloadSemantics(source, missingContract).ok).toBe(false)

  const extraContract = cloneManifest()
  extraContract.defaultApis.invokes.push(['unapprovedContractKey', 'unapproved-contract-key', 0])
  expect(preloadContract.analyzePreloadSemantics(source, extraContract).ok).toBe(false)

  const duplicateContract = cloneManifest()
  duplicateContract.defaultApis.invokes.push([...duplicateContract.defaultApis.invokes[0]])
  expect(preloadContract.analyzePreloadSemantics(source, duplicateContract).ok).toBe(false)

  const runtimeKeys = accepted.expectedKeys
  expect(preloadContract.assessRuntimeKeys(runtimeKeys, runtimeKeys).ok).toBe(true)
  expect(preloadContract.assessRuntimeKeys(runtimeKeys, runtimeKeys.slice(1)).missingKeys.length).toBeGreaterThan(0)
  expect(preloadContract.assessRuntimeKeys(runtimeKeys, [...runtimeKeys, 'unknownRuntimeCapability']).unexpectedExtraKeys)
    .toEqual(['unknownRuntimeCapability'])
  expect(preloadContract.assessRuntimeKeys(runtimeKeys, [...runtimeKeys, runtimeKeys[0]]).duplicateKeys)
    .toEqual([runtimeKeys[0]])

  const diagnosticKey = manifest.diagnostic.key as string
  const optedInKeys = preloadContract.assessRuntimeKeys(runtimeKeys, [...runtimeKeys, diagnosticKey], [diagnosticKey])
  expect(optedInKeys.ok).toBe(true)
  const widenedOptIn = preloadContract.assessRuntimeKeys(
    runtimeKeys,
    [...runtimeKeys, diagnosticKey, 'unknownRuntimeCapability'],
    [diagnosticKey],
  )
  expect(widenedOptIn.ok).toBe(false)
  expect(widenedOptIn.unexpectedExtraKeys).toEqual(['unknownRuntimeCapability'])
})

it('exposes the native-window witness only for both exact smoke flags and never invokes IPC eagerly', async () => {
  const source = fs.readFileSync('electron/preload.js', 'utf8')
  const assessment = preloadContract.analyzePreloadSemantics(source, manifest)
  expect(assessment.ok, assessment.errors.join('\n')).toBe(true)
  const expectedDefault = [...assessment.expectedKeys].sort()

  const run = (env?: Record<string, string>, omitProcess = false) => {
    const exposed: Array<{ name: string; api: Record<string, (...args: unknown[]) => unknown> }> = []
    const invoke = vi.fn((...args: unknown[]) => Promise.resolve(args))
    const on = vi.fn()
    const removeListener = vi.fn()
    const removeAllListeners = vi.fn()
    const window = { addEventListener: vi.fn() }
    const sandbox: Record<string, unknown> = {
      require: (name: string) => {
        if (name !== 'electron') throw new Error('unexpected preload dependency')
        return {
          contextBridge: {
            exposeInMainWorld: (name: string, api: Record<string, (...args: unknown[]) => unknown>) => exposed.push({ name, api }),
          },
          ipcRenderer: { invoke, on, removeListener, removeAllListeners },
        }
      },
      window,
      console: { log: vi.fn() },
    }
    if (!omitProcess) sandbox.process = { env: env ?? {} }
    runInNewContext(source, sandbox)
    expect(exposed).toHaveLength(1)
    expect(exposed[0].name).toBe('electronAPI')
    expect(invoke).not.toHaveBeenCalled()
    expect(on).toHaveBeenCalledTimes(1)
    expect(on).toHaveBeenCalledWith('app-ready', expect.any(Function))
    expect(window.addEventListener).toHaveBeenCalledTimes(1)
    expect(window.addEventListener).toHaveBeenCalledWith('DOMContentLoaded', expect.any(Function))
    return { keys: Object.keys(exposed[0].api), api: exposed[0].api, invoke }
  }

  const matrix = [
    { env: undefined, omitProcess: true, optedIn: false },
    { env: {}, omitProcess: false, optedIn: false },
    { env: { GRM_SMOKE_TEST: '1' }, omitProcess: false, optedIn: false },
    { env: { GRM_ROUND23_NATIVE_WINDOW_WITNESS: '1' }, omitProcess: false, optedIn: false },
    { env: { GRM_SMOKE_TEST: 'true', GRM_ROUND23_NATIVE_WINDOW_WITNESS: '1' }, omitProcess: false, optedIn: false },
    { env: { GRM_SMOKE_TEST: '1', GRM_ROUND23_NATIVE_WINDOW_WITNESS: 'true' }, omitProcess: false, optedIn: false },
    { env: { GRM_SMOKE_TEST: '1', GRM_ROUND23_NATIVE_WINDOW_WITNESS: '1' }, omitProcess: false, optedIn: true },
  ]

  let optedInResult: ReturnType<typeof run> | undefined
  for (const entry of matrix) {
    const result = run(entry.env, entry.omitProcess)
    if (entry.optedIn) {
      expect(result.keys.sort()).toEqual([...expectedDefault, manifest.diagnostic.key].sort())
      expect(result.api[manifest.diagnostic.key]).toBeTypeOf('function')
      optedInResult = result
    } else {
      expect(result.keys.sort()).toEqual(expectedDefault)
      expect(result.api[manifest.diagnostic.key]).toBeUndefined()
    }
  }

  await optedInResult?.api[manifest.diagnostic.key]('owned-challenge')
  expect(optedInResult?.invoke).toHaveBeenCalledTimes(1)
  expect(optedInResult?.invoke).toHaveBeenCalledWith(
    manifest.diagnostic.channel,
    { challenge: 'owned-challenge' },
  )
})
