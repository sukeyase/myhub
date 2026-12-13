import { expect, it, vi } from 'vitest'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'

const localRequire = createRequire(import.meta.url)
const preloadContract = localRequire('../../scripts/preload-semantic-contract.cjs') as {
  analyzePreloadSemantics: (
    source: string,
    manifest: Record<string, any>,
  ) => {
    ok: boolean
    errors: string[]
    keys: string[]
    expectedKeys: string[]
    noEagerInvoke: boolean
  }
}

type Manifest = Record<string, any>

const preloadSource = fs.readFileSync('electron/preload.js', 'utf8')
const manifest = JSON.parse(fs.readFileSync('scripts/preload-semantic-contract.json', 'utf8')) as Manifest
const expectedLaunchGameRow = [
  'launchGame',
  'launch-game',
  3,
  [0, 1, 2],
  { optionalTailNullish: 2 },
]

function replaceExactlyOne(source: string, before: string, after: string): string {
  const start = source.indexOf(before)
  if (start < 0 || source.indexOf(before, start + before.length) >= 0) {
    throw new Error('expected one fixed in-memory preload fragment')
  }
  return source.slice(0, start) + after + source.slice(start + before.length)
}

function replaceLaunchGame(source: string, replacement: string): string {
  const startMarker = '  launchGame:'
  const nextMarker = '  // Launch game with locale'
  const start = source.indexOf(startMarker)
  const next = source.indexOf(nextMarker, start + startMarker.length)
  if (start < 0 || source.indexOf(startMarker, start + startMarker.length) >= 0 || next < 0) {
    throw new Error('expected one fixed in-memory launchGame property')
  }
  const lineBreak = source.lastIndexOf('\n', next)
  const blockEnd = lineBreak > start && source[lineBreak - 1] === '\r' ? lineBreak - 1 : lineBreak
  const original = source.slice(start, blockEnd)
  return replaceExactlyOne(source, original, replacement)
}

function cloneManifest(): Manifest {
  return JSON.parse(JSON.stringify(manifest)) as Manifest
}

function launchGameRow(candidate: Manifest): any[] {
  const rows = candidate.defaultApis.invokes.filter((row: unknown) =>
    Array.isArray(row) && row[0] === 'launchGame'
  )
  if (rows.length !== 1) throw new Error('expected one launchGame row in the controlled manifest')
  return rows[0]
}

it('accepts the full preload against the fixed optional launch contract and fixed common API surface', () => {
  const analysis = preloadContract.analyzePreloadSemantics(preloadSource, manifest)
  const launchRows = manifest.defaultApis.invokes.filter((row: unknown) =>
    Array.isArray(row) && row[0] === 'launchGame'
  )
  const memberReadRows = manifest.defaultApis.invokes.filter((row: unknown) =>
    Array.isArray(row) && row[0] === 'mediaGroupReadMembers'
  )
  const openWithApis = ['getResourceOpenWithOptions', 'openResourceWith']
  const gameSessionApis = [
    'launchGameSession',
    'terminateGameSession',
    'syncGameSessions',
    'listGameSessionCandidates',
    'bindGameSessionCandidate',
    'cancelGameSessionBinding',
    'onGameSessionChanged',
  ]
  const backgroundProviderApis = ['getBackgroundProviderStatus']
  const resourceTrashApis = ['resourceTrashPreview', 'resourceTrashCommit']
  const resourcePreviewApis = ['getResourcePreview', 'getResourcePreviewsBatch']
  const lanMobileApis = ['getLanMobileStatus', 'startLanMobile', 'stopLanMobile', 'renewLanMobileCode']

  const additionalApis = [
    'coverStudioGetOverride', 'coverStudioGetOverridesBatch', 'coverStudioSaveFromFile',
    'coverStudioSaveFromBytes', 'coverStudioSaveFromMember', 'coverStudioUpdateFocal',
    'coverStudioResetToDefault', 'coverStudioPickFile', 'coverStudioListSources',
    'saveMangaReading', 'listMediaBookmarks', 'addMediaBookmark', 'updateMediaBookmark',
    'deleteMediaBookmark', 'setMangaPageCover', 'openVideoBookmark',
    'importCancelSelectedScan', 'importListRecentSources', 'importRecordRecentSources',
    'importDiscardRecentSourceProof', 'importGetPreferredMode', 'importSetPreferredMode',
    'dossiers', 'onImportScanProgress', 'onMediaCoverUpdated', 'onCoverOverrideChanged',
    'facetsListSummary', 'facetsQueryResources', 'facetsReclassify', 'facetsPin',
    'scanTextChapters', 'createStorageBindingsBatch',
  ]

  expect(analysis.ok, analysis.errors.join('\n')).toBe(true)
  expect(analysis.noEagerInvoke).toBe(true)
  expect(analysis.keys).toHaveLength(322)
  expect(new Set(analysis.keys).size).toBe(322)
  expect([...analysis.keys].sort()).toEqual([...analysis.expectedKeys].sort())
  expect(analysis.expectedKeys).toHaveLength(322)
  expect(analysis.keys.filter((key: string) => [...openWithApis, ...gameSessionApis].includes(key)).sort())
    .toEqual([...openWithApis, ...gameSessionApis].sort())
  const exitApis = ['onAppExitRequest', 'respondAppExit', 'requestAppExit', 'cancelAppExit']
  expect(analysis.keys.filter((key: string) => exitApis.includes(key)).sort()).toEqual([...exitApis].sort())
  const snapshotApis = ['databaseSnapshotCreate', 'databaseSnapshotInspect', 'databaseSnapshotRestore', 'databaseSnapshotOpenLast']
  expect(analysis.keys.filter((key: string) => snapshotApis.includes(key)).sort()).toEqual([...snapshotApis].sort())
  const outcomeApis = ['databaseRestoreGetOutcome', 'databaseRestoreAcknowledgeOutcome', 'onDatabaseRestoreOutcomeReady']
  expect(analysis.keys.filter((key: string) => outcomeApis.includes(key)).sort()).toEqual([...outcomeApis].sort())
  const resourceNameApis = ['onResourceNameChanged']
  expect(analysis.keys.filter(key => resourceNameApis.includes(key))).toEqual(resourceNameApis)
  const appearanceApis = ['onAppearanceCommitted']
  expect(analysis.keys.filter((key: string) => appearanceApis.includes(key))).toEqual(appearanceApis)
  expect(manifest.defaultApis.events.filter((row: unknown) => Array.isArray(row) && appearanceApis.includes(row[0]))).toEqual([
    ['onAppearanceCommitted', 'appearance-committed', 1, 'no-args', 'remove-listener'],
  ])
  expect(analysis.keys.filter(key => additionalApis.includes(key)).sort()).toEqual([...additionalApis].sort())
  expect(analysis.keys.filter((key: string) => ![
    ...exitApis,
    ...snapshotApis,
    ...outcomeApis,
    ...appearanceApis,
    ...resourceNameApis,
    ...backgroundProviderApis,
    ...openWithApis,
    ...gameSessionApis,
    ...resourceTrashApis,
    ...resourcePreviewApis,
    ...lanMobileApis,
    ...additionalApis,
    'mediaGroupCommitSmartPackages',
    'mediaGroupListGallery',
    'mediaGroupReadGallery',
    'checkFilesExist',
  ].includes(key))).toHaveLength(255)
  expect(manifest.defaultApis.invokes.filter((row: unknown) => Array.isArray(row) && snapshotApis.includes(row[0]))).toEqual([
    ['databaseSnapshotCreate', 'database-snapshot-create', 0],
    ['databaseSnapshotInspect', 'database-snapshot-inspect', 0],
    ['databaseSnapshotRestore', 'database-snapshot-restore', 1],
    ['databaseSnapshotOpenLast', 'database-snapshot-open-last', 0],
  ])
  expect(manifest.defaultApis.invokes.filter((row: unknown) => Array.isArray(row) && exitApis.includes(row[0]))).toEqual([
    ['cancelAppExit', 'app-exit-cancel', 0],
    ['respondAppExit', 'app-exit-response', 1],
    ['requestAppExit', 'app-exit-retry', 0],
  ])
  expect(manifest.defaultApis.invokes.filter((row: unknown) => Array.isArray(row) && backgroundProviderApis.includes(row[0]))).toEqual([
    ['getBackgroundProviderStatus', 'backgroundProvider:getStatus', 0],
  ])
  expect(manifest.defaultApis.invokes.filter((row: unknown) => Array.isArray(row) && lanMobileApis.includes(row[0]))).toEqual([
    ['getLanMobileStatus', 'lan-mobile:status', 0],
    ['startLanMobile', 'lan-mobile:start', 1],
    ['stopLanMobile', 'lan-mobile:stop', 0],
    ['renewLanMobileCode', 'lan-mobile:renew-code', 0],
  ])
  expect(analysis.keys.filter((key: string) => resourceTrashApis.includes(key)).sort())
    .toEqual([...resourceTrashApis].sort())
  expect(manifest.defaultApis.invokes.filter((row: unknown) => Array.isArray(row) && resourceTrashApis.includes(row[0]))).toEqual([
    ['resourceTrashPreview', 'resource-trash-preview', 1],
    ['resourceTrashCommit', 'resource-trash-commit', 1],
  ])
  expect(analysis.keys.filter((key: string) => resourcePreviewApis.includes(key)).sort())
    .toEqual([...resourcePreviewApis].sort())
  expect(manifest.defaultApis.invokes.filter((row: unknown) => Array.isArray(row) && resourcePreviewApis.includes(row[0]))).toEqual([
    ['getResourcePreview', 'get-resource-preview', 1],
    ['getResourcePreviewsBatch', 'get-resource-previews-batch', 1],
  ])
  expect(manifest.defaultApis.invokes.filter((row: unknown) => Array.isArray(row) && openWithApis.includes(row[0]))).toEqual([
    ['getResourceOpenWithOptions', 'get-resource-open-with-options', 1],
    ['openResourceWith', 'open-resource-with', 1],
  ])
  expect(manifest.defaultApis.invokes.filter((row: unknown) => Array.isArray(row) && gameSessionApis.includes(row[0]))).toEqual([
    ['launchGameSession', 'launch-game-session', 1],
    ['terminateGameSession', 'terminate-game-session', 1],
    ['syncGameSessions', 'sync-game-sessions', 1],
    ['listGameSessionCandidates', 'list-game-session-candidates', 1],
    ['bindGameSessionCandidate', 'bind-game-session-candidate', 1],
    ['cancelGameSessionBinding', 'cancel-game-session-binding', 1],
  ])
  expect(manifest.defaultApis.events.filter((row: unknown) => Array.isArray(row) && gameSessionApis.includes(row[0]))).toEqual([
    ['onGameSessionChanged', 'game-session-changed', 1, 'direct', 'remove-listener'],
  ])
  expect(launchRows).toEqual([expectedLaunchGameRow])
  expect(memberReadRows).toEqual([['mediaGroupReadMembers', 'media-group-read-members', 1]])
})

it('keeps preload inert and forwards only non-null launchConfig values as the third IPC argument', () => {
  const exposed: Array<{ name: string; api: Record<string, (...args: unknown[]) => unknown> }> = []
  const returnedPromise = Promise.resolve({ accepted: true })
  const invoke = vi.fn((...args: unknown[]) => {
    void args
    return returnedPromise
  })
  const on = vi.fn()
  const removeListener = vi.fn()
  const removeAllListeners = vi.fn()
  const window = { addEventListener: vi.fn() }

  runInNewContext(preloadSource, {
    require: (name: string) => {
      if (name !== 'electron') throw new Error('unexpected preload dependency')
      return {
        contextBridge: {
          exposeInMainWorld: (name: string, api: Record<string, (...args: unknown[]) => unknown>) => {
            exposed.push({ name, api })
          },
        },
        ipcRenderer: { invoke, on, removeListener, removeAllListeners },
      }
    },
    window,
    console: { log: vi.fn() },
  })

  expect(exposed).toHaveLength(1)
  expect(exposed[0].name).toBe('electronAPI')
  expect(invoke).not.toHaveBeenCalled()
  expect(on).toHaveBeenCalledTimes(1)
  expect(window.addEventListener).toHaveBeenCalledTimes(1)

  const launchGame = exposed[0].api.launchGame
  if (typeof launchGame !== 'function') throw new Error('preload did not expose launchGame')
  const executablePath = 'C:/owned/game.exe'
  const gameName = 'Owned Game'
  const launchConfig = { profileId: 'owned-profile', args: ['--safe'] }

  expect(launchGame(executablePath, gameName)).toBe(returnedPromise)
  expect(launchGame(executablePath, gameName, undefined)).toBe(returnedPromise)
  expect(launchGame(executablePath, gameName, null)).toBe(returnedPromise)
  expect(launchGame(executablePath, gameName, launchConfig)).toBe(returnedPromise)

  expect(invoke).toHaveBeenCalledTimes(4)
  expect(invoke.mock.calls.map(call => call.length)).toEqual([3, 3, 3, 4])
  expect(invoke).toHaveBeenNthCalledWith(1, 'launch-game', executablePath, gameName)
  expect(invoke).toHaveBeenNthCalledWith(2, 'launch-game', executablePath, gameName)
  expect(invoke).toHaveBeenNthCalledWith(3, 'launch-game', executablePath, gameName)
  expect(invoke).toHaveBeenNthCalledWith(4, 'launch-game', executablePath, gameName, launchConfig)
  expect(invoke.mock.calls[3][3]).toBe(launchConfig)
  expect(launchConfig).toEqual({ profileId: 'owned-profile', args: ['--safe'] })
})

it('rejects source guards other than the exact third-parameter nullish comparison', () => {
  const accepted = preloadContract.analyzePreloadSemantics(preloadSource, manifest)
  expect(accepted.ok, accepted.errors.join('\n')).toBe(true)

  const invalidGuards: Array<[string, string]> = [
    ['strict null only', 'launchConfig === null'],
    ['truthiness', '!launchConfig'],
    ['wrong parameter', 'gameName == null'],
    ['logical OR', 'launchConfig == null || launchConfig === undefined'],
    ['call expression', 'isLaunchConfigNull(launchConfig)'],
    ['side effect', '(launchConfig = null) == null'],
    ['reversed condition branches', 'launchConfig != null'],
  ]

  for (const [caseName, invalidGuard] of invalidGuards) {
    const candidate = replaceExactlyOne(preloadSource, 'launchConfig == null', invalidGuard)
    const analysis = preloadContract.analyzePreloadSemantics(candidate, manifest)
    expect(analysis.ok, caseName + ': ' + analysis.errors.join('\n')).toBe(false)
  }
})

it('rejects altered invoke branches and keeps conditional syntax closed for every other API', () => {
  const twoArgumentCall = "ipcRenderer.invoke('launch-game', executablePath, gameName)"
  const threeArgumentCall = "ipcRenderer.invoke('launch-game', executablePath, gameName, launchConfig)"
  const lineEnding = preloadSource.includes('\r\n') ? '\r\n' : '\n'
  const invalidSources: Array<[string, string]> = [
    ['wrong channel in nullish branch', replaceExactlyOne(
      preloadSource,
      twoArgumentCall,
      "ipcRenderer.invoke('launch-other', executablePath, gameName)",
    )],
    ['wrong channel in non-nullish branch', replaceExactlyOne(
      preloadSource,
      threeArgumentCall,
      "ipcRenderer.invoke('launch-other', executablePath, gameName, launchConfig)",
    )],
    ['swapped parameters', replaceExactlyOne(
      preloadSource,
      twoArgumentCall,
      "ipcRenderer.invoke('launch-game', gameName, executablePath)",
    )],
    ['omitted third-branch argument', replaceExactlyOne(
      preloadSource,
      threeArgumentCall,
      "ipcRenderer.invoke('launch-game', executablePath, gameName)",
    )],
    ['extra nullish-branch argument', replaceExactlyOne(
      preloadSource,
      twoArgumentCall,
      "ipcRenderer.invoke('launch-game', executablePath, gameName, launchConfig)",
    )],
    ['constant argument', replaceExactlyOne(
      preloadSource,
      threeArgumentCall,
      "ipcRenderer.invoke('launch-game', executablePath, 'fixed-game', launchConfig)",
    )],
    ['object-wrapped argument', replaceExactlyOne(
      preloadSource,
      threeArgumentCall,
      "ipcRenderer.invoke('launch-game', executablePath, { gameName }, launchConfig)",
    )],
    ['spread argument', replaceExactlyOne(
      preloadSource,
      threeArgumentCall,
      "ipcRenderer.invoke('launch-game', executablePath, ...[gameName, launchConfig])",
    )],
    ['spoofed IPC receiver', replaceExactlyOne(
      preloadSource,
      twoArgumentCall,
      "fakeRenderer.invoke('launch-game', executablePath, gameName)",
    )],
    ['receiver shadow', replaceExactlyOne(
      preloadSource,
      'launchGame: (executablePath, gameName, launchConfig)',
      'launchGame: (ipcRenderer, gameName, launchConfig)',
    )],
    ['nested call', replaceExactlyOne(
      preloadSource,
      twoArgumentCall,
      "forward(ipcRenderer.invoke('launch-game', executablePath, gameName))",
    )],
    ['eager side-effect call', replaceExactlyOne(
      preloadSource,
      twoArgumentCall,
      "(recordLaunchAttempt(), ipcRenderer.invoke('launch-game', executablePath, gameName))",
    )],
    ['extra invoke call', replaceExactlyOne(
      preloadSource,
      twoArgumentCall,
      "(ipcRenderer.invoke('unapproved-channel'), ipcRenderer.invoke('launch-game', executablePath, gameName))",
    )],
    ['block-bodied conditional', replaceLaunchGame(
      preloadSource,
      [
        '  launchGame: (executablePath, gameName, launchConfig) => {',
        '    return launchConfig == null',
        "      ? ipcRenderer.invoke('launch-game', executablePath, gameName)",
        "      : ipcRenderer.invoke('launch-game', executablePath, gameName, launchConfig)",
        '  },',
      ].join(lineEnding),
    )],
    ['optional invoke call', replaceExactlyOne(
      preloadSource,
      twoArgumentCall,
      "ipcRenderer.invoke?.('launch-game', executablePath, gameName)",
    )],
    ['conditional added to another invoke API', replaceExactlyOne(
      preloadSource,
      "getAppVersion: () => ipcRenderer.invoke('get-app-version')",
      "getAppVersion: (version) => version == null ? ipcRenderer.invoke('get-app-version') : ipcRenderer.invoke('get-app-version', version)",
    )],
  ]

  for (const [caseName, candidate] of invalidSources) {
    const analysis = preloadContract.analyzePreloadSemantics(candidate, manifest)
    expect(analysis.ok, caseName + ': ' + analysis.errors.join('\n')).toBe(false)
  }
})

it('fails closed on manifest drift and leaves diagnostic and startup contracts untouched', () => {
  const accepted = preloadContract.analyzePreloadSemantics(preloadSource, manifest)
  expect(accepted.ok, accepted.errors.join('\n')).toBe(true)
  const originalDiagnostic = JSON.stringify(manifest.diagnostic)
  const originalStartup = JSON.stringify(manifest.startupListeners)
  expect(manifest.diagnostic).toEqual({
    key: 'round23NativeWindowWitness',
    channel: 'round23-native-window-witness',
    flags: [['GRM_SMOKE_TEST', '1'], ['GRM_ROUND23_NATIVE_WINDOW_WITNESS', '1']],
    params: 1,
    arguments: [{ challenge: 0 }],
  })
  expect(manifest.startupListeners).toEqual([
    ['ipcRenderer.on', 'app-ready', 'Electron application is ready'],
    ['window.addEventListener', 'DOMContentLoaded', 'Vue application loaded'],
  ])
  const invalidManifests: Array<[string, Manifest]> = []

  const wrongKey = cloneManifest()
  launchGameRow(wrongKey)[0] = 'launchGameAlias'
  invalidManifests.push(['wrong key', wrongKey])

  const wrongTailIndex = cloneManifest()
  launchGameRow(wrongTailIndex)[4] = { optionalTailNullish: 1 }
  invalidManifests.push(['wrong optional-tail index', wrongTailIndex])

  const wrongParameterCount = cloneManifest()
  launchGameRow(wrongParameterCount)[2] = 2
  invalidManifests.push(['wrong parameter count', wrongParameterCount])

  const wrongChannel = cloneManifest()
  launchGameRow(wrongChannel)[1] = 'other-channel'
  invalidManifests.push(['wrong channel', wrongChannel])

  const wrongForwarding = cloneManifest()
  launchGameRow(wrongForwarding)[3] = [1, 0, 2]
  invalidManifests.push(['wrong parameter forwarding', wrongForwarding])

  const extraDescriptor = cloneManifest()
  launchGameRow(extraDescriptor)[4] = { optionalTailNullish: 2, mode: 'optional' }
  invalidManifests.push(['extra descriptor field', extraDescriptor])

  const duplicate = cloneManifest()
  duplicate.defaultApis.invokes.push([...launchGameRow(duplicate)])
  invalidManifests.push(['duplicate launchGame row', duplicate])

  const missing = cloneManifest()
  missing.defaultApis.invokes = missing.defaultApis.invokes.filter((row: unknown[]) => row[0] !== 'launchGame')
  invalidManifests.push(['missing launchGame row', missing])

  const invalidFifthField = cloneManifest()
  launchGameRow(invalidFifthField)[4] = ['optionalTailNullish', 2]
  invalidManifests.push(['invalid fifth field', invalidFifthField])

  const descriptorOnOtherApi = cloneManifest()
  const getVersionRow = descriptorOnOtherApi.defaultApis.invokes.find((row: unknown[]) => row[0] === 'getAppVersion')
  if (!getVersionRow) throw new Error('expected the fixed getAppVersion manifest row')
  getVersionRow.push([], { optionalTailNullish: 2 })
  invalidManifests.push(['descriptor on another API', descriptorOnOtherApi])

  const changedDiagnostic = cloneManifest()
  changedDiagnostic.diagnostic.flags.push(['GRM_UNAPPROVED_FLAG', '1'])
  invalidManifests.push(['changed diagnostic contract', changedDiagnostic])

  const changedStartup = cloneManifest()
  changedStartup.startupListeners[0][1] = 'unapproved-startup-event'
  invalidManifests.push(['changed startup contract', changedStartup])

  for (const [caseName, candidate] of invalidManifests) {
    const diagnosticBefore = JSON.stringify(candidate.diagnostic)
    const startupBefore = JSON.stringify(candidate.startupListeners)
    const analysis = preloadContract.analyzePreloadSemantics(preloadSource, candidate)
    expect(analysis.ok, caseName + ': ' + analysis.errors.join('\n')).toBe(false)
    expect(JSON.stringify(candidate.diagnostic)).toBe(diagnosticBefore)
    expect(JSON.stringify(candidate.startupListeners)).toBe(startupBefore)
  }

  expect(JSON.stringify(manifest.diagnostic)).toBe(originalDiagnostic)
  expect(JSON.stringify(manifest.startupListeners)).toBe(originalStartup)
})
