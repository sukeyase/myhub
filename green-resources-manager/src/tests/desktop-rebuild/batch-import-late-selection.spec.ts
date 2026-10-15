import { afterEach, describe, expect, it } from 'vitest'
import {
  __resetCoordinatorForTest,
  useBatchImportCoordinator,
  type ResourcePageImportContext,
} from '../../composables/useBatchImportCoordinator'
import type { ImportCandidate } from '../../types/batch-import'

type RendererElectronApi = NonNullable<typeof window.electronAPI>
type ImportIpc = Pick<
  RendererElectronApi,
  | 'importSelectFolderSource'
  | 'importScanFolderSource'
  | 'importSourceRelease'
  | 'selectFolder'
  | 'scanImportCandidates'
  | 'mediaGroupStartDraftScanFromImportSource'
  | 'mediaGroupRevokeDraft'
>
type SyntheticElectronApi = Pick<
  ImportIpc,
  | 'importSourceRelease'
  | 'selectFolder'
  | 'scanImportCandidates'
  | 'mediaGroupStartDraftScanFromImportSource'
  | 'mediaGroupRevokeDraft'
> & Partial<Pick<ImportIpc, 'importSelectFolderSource' | 'importScanFolderSource'>>
type SourceSelectionResult = Awaited<ReturnType<ImportIpc['importSelectFolderSource']>>
type TrustedScanResult = Awaited<ReturnType<ImportIpc['importScanFolderSource']>>
type LegacyFolderSelectionResult = Awaited<ReturnType<ImportIpc['selectFolder']>>

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
}

interface ContextFixture {
  context: ResourcePageImportContext
  cleanupCount(): number
  saveCount(): number
}

interface IpcCalls {
  sourceSelect: Array<Parameters<ImportIpc['importSelectFolderSource']>[0]>
  sourceScan: Array<Parameters<ImportIpc['importScanFolderSource']>[0]>
  sourceRelease: Array<Parameters<ImportIpc['importSourceRelease']>[0]>
  legacyFolderSelect: number
  legacyScan: Array<Parameters<ImportIpc['scanImportCandidates']>[0]>
  groupDraftScan: Array<Parameters<ImportIpc['mediaGroupStartDraftScanFromImportSource']>[0]>
  groupDraftRevoke: Array<Parameters<ImportIpc['mediaGroupRevokeDraft']>[0]>
}

interface Fixture {
  coordinator: ReturnType<typeof useBatchImportCoordinator>
  calls: IpcCalls
  registerContext(context: ResourcePageImportContext): void
  hold<T>(gate: Deferred<T>, cleanupValue: T): Promise<T>
  track<T>(promise: Promise<T>): Promise<T>
  setSourceSelect(handler: ImportIpc['importSelectFolderSource']): void
  setSourceScan(handler: ImportIpc['importScanFolderSource']): void
  setSourceRelease(handler: ImportIpc['importSourceRelease']): void
  setLegacyFolderSelect(handler: ImportIpc['selectFolder']): void
  installLegacyApi(): void
  dispose(): Promise<void>
}

const GAME_TARGETS = [
  { id: 'games', name: 'Owned games', icon: 'game', resourceTypes: ['Game'] },
]
const SOFTWARE_TARGETS = [
  { id: 'software', name: 'Owned software', icon: 'software', resourceTypes: ['Software'] },
]

const SYNTHETIC_CANDIDATE: ImportCandidate = {
  absolutePath: 'C:\\SYNTHETIC_ROOT\\owned-game.exe',
  relativePath: 'owned-game.exe',
  kind: 'file',
  name: 'Owned game',
  extension: '.exe',
  suggestedResourceType: 'Game',
}

const FAILED_SOURCE_SELECTION: SourceSelectionResult = {
  success: false,
  code: 'SYNTHETIC_CLEANUP',
  message: 'SYNTHETIC_CLEANUP',
}
const FAILED_TRUSTED_SCAN: TrustedScanResult = {
  success: false,
  code: 'SYNTHETIC_CLEANUP',
  message: 'SYNTHETIC_CLEANUP',
}
const FAILED_LEGACY_SELECTION: LegacyFolderSelectionResult = { success: false }

const activeFixtures = new Set<Pick<Fixture, 'dispose'>>()

function deferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | null = null
  let rejectPromise: ((reason?: unknown) => void) | null = null
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  return {
    promise,
    resolve(value: T): void {
      if (settled) return
      settled = true
      resolvePromise?.(value)
    },
    reject(reason?: unknown): void {
      if (settled) return
      settled = true
      rejectPromise?.(reason)
    },
  }
}

function sourceSelection(sourceToken: string): SourceSelectionResult {
  return {
    success: true,
    sourceToken,
    displayPath: 'SYNTHETIC_DISPLAY_PATH',
    kind: 'folder',
  }
}

function createContextFixture(pageId = 'games', resourceType = 'Game'): ContextFixture {
  let cleanupCalls = 0
  let saveCalls = 0
  const context: ResourcePageImportContext = {
    pageId,
    resourceType,
    existingItems: { value: [] },
    saveData: async () => { saveCalls += 1 },
    notify: { toast: (_type, _title, _message) => undefined },
    onCleanup: () => { cleanupCalls += 1 },
  }
  return {
    context,
    cleanupCount: () => cleanupCalls,
    saveCount: () => saveCalls,
  }
}

function startGlobalOperation(fixture: Fixture, pageId: string): Promise<boolean> {
  return fixture.track(fixture.coordinator.onTargetPageSelected({
    pageId,
    navigateTo: () => undefined,
  }))
}

function createFixture(): Fixture {
  const previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const coordinator = useBatchImportCoordinator()
  if (coordinator.state.phase !== 'idle') {
    throw new Error('The owned coordinator must be idle before this fixture starts')
  }

  const calls: IpcCalls = {
    sourceSelect: [],
    sourceScan: [],
    sourceRelease: [],
    legacyFolderSelect: 0,
    legacyScan: [],
    groupDraftScan: [],
    groupDraftRevoke: [],
  }
  const ownedUnregisters: Array<() => void> = []
  const deferredCleanup: Array<() => void> = []
  const inFlight = new Set<Promise<unknown>>()
  let disposed = false

  let sourceSelectHandler: ImportIpc['importSelectFolderSource'] = async () => sourceSelection('SYNTHETIC_SOURCE_TOKEN')
  let sourceScanHandler: ImportIpc['importScanFolderSource'] = async () => ({
    success: true as const,
    candidates: [SYNTHETIC_CANDIDATE],
    warnings: [],
  })
  let sourceReleaseHandler: ImportIpc['importSourceRelease'] = async () => ({ ok: true as const })
  let legacyFolderSelectHandler: ImportIpc['selectFolder'] = async () => ({
    success: true,
    path: 'SYNTHETIC_LEGACY_FOLDER',
  })

  const importSelectFolderSource: ImportIpc['importSelectFolderSource'] = (input) => {
    calls.sourceSelect.push(input)
    return sourceSelectHandler(input)
  }
  const importScanFolderSource: ImportIpc['importScanFolderSource'] = (input) => {
    calls.sourceScan.push(input)
    return sourceScanHandler(input)
  }
  const importSourceRelease: ImportIpc['importSourceRelease'] = (input) => {
    calls.sourceRelease.push(input)
    return sourceReleaseHandler(input)
  }
  const selectFolder: ImportIpc['selectFolder'] = () => {
    calls.legacyFolderSelect += 1
    return legacyFolderSelectHandler()
  }
  const scanImportCandidates: ImportIpc['scanImportCandidates'] = (input) => {
    calls.legacyScan.push(input)
    return Promise.resolve({ success: true as const, candidates: [SYNTHETIC_CANDIDATE], warnings: [] })
  }

  const sharedSyntheticApi: Pick<
    SyntheticElectronApi,
    | 'importSourceRelease'
    | 'selectFolder'
    | 'scanImportCandidates'
    | 'mediaGroupStartDraftScanFromImportSource'
    | 'mediaGroupRevokeDraft'
  > = {
    importSourceRelease,
    selectFolder,
    scanImportCandidates,
    mediaGroupStartDraftScanFromImportSource: async (input) => {
      calls.groupDraftScan.push(input)
      return { ok: false as const, code: 'SYNTHETIC_NOT_USED', message: 'SYNTHETIC_NOT_USED' }
    },
    mediaGroupRevokeDraft: async (input) => {
      calls.groupDraftRevoke.push(input)
      return { ok: true as const, state: 'SYNTHETIC_REVOKED' }
    },
  }
  const trustedApi: SyntheticElectronApi = {
    ...sharedSyntheticApi,
    importSelectFolderSource,
    importScanFolderSource,
  }
  const legacyApi: SyntheticElectronApi = { ...sharedSyntheticApi }

  function installApi(api: SyntheticElectronApi): void {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: api,
    })
  }

  const fixture: Fixture = {
    coordinator,
    calls,
    registerContext(context): void {
      ownedUnregisters.push(coordinator.registerPageContext(context.pageId, context))
    },
    hold<T>(gate, cleanupValue): Promise<T> {
      deferredCleanup.push(() => gate.resolve(cleanupValue))
      return gate.promise
    },
    track<T>(promise): Promise<T> {
      inFlight.add(promise)
      void promise.then(
        () => { inFlight.delete(promise) },
        () => { inFlight.delete(promise) },
      )
      return promise
    },
    setSourceSelect(handler): void { sourceSelectHandler = handler },
    setSourceScan(handler): void { sourceScanHandler = handler },
    setSourceRelease(handler): void { sourceReleaseHandler = handler },
    setLegacyFolderSelect(handler): void { legacyFolderSelectHandler = handler },
    installLegacyApi(): void { installApi(legacyApi) },
    async dispose(): Promise<void> {
      if (disposed) return
      disposed = true
      coordinator.close()
      for (const settle of deferredCleanup.splice(0)) settle()
      await Promise.allSettled([...inFlight])
      for (const unregister of ownedUnregisters.splice(0).reverse()) unregister()
      if (coordinator.state.sourceToken) await coordinator.releaseSource()
      else coordinator.close()
      __resetCoordinatorForTest()
      if (previousElectronApi) Object.defineProperty(window, 'electronAPI', previousElectronApi)
      else Reflect.deleteProperty(window, 'electronAPI')
      activeFixtures.delete(fixture)
    },
  }

  activeFixtures.add(fixture)
  installApi(trustedApi)
  return fixture
}

afterEach(async () => {
  for (const fixture of [...activeFixtures]) await fixture.dispose()
})

describe('coordinator cancels late folder selection and scan results by operation ownership', () => {
  it('stale trusted target selection releases only its returned token and leaves the reopened target operation intact', async () => {
    const fixture = createFixture()
    const context = createContextFixture()
    fixture.registerContext(context.context)
    await fixture.coordinator.openFromGlobal(GAME_TARGETS)

    const selectionGate = deferred<SourceSelectionResult>()
    const selectionStarted = deferred<void>()
    fixture.hold(selectionGate, FAILED_SOURCE_SELECTION)
    fixture.hold(selectionStarted, undefined)
    fixture.setSourceSelect((input) => {
      if (input.pageId === 'games') {
        selectionStarted.resolve(undefined)
        return selectionGate.promise
      }
      return Promise.resolve(sourceSelection('SYNTHETIC_REPLACEMENT_TOKEN'))
    })
    fixture.setSourceRelease(async ({ sourceToken }) => sourceToken === 'SYNTHETIC_OLD_TOKEN'
      ? { ok: false as const, code: 'SYNTHETIC_RELEASE_DENIED' }
      : { ok: true as const })

    const oldOperation = startGlobalOperation(fixture, 'games')
    await selectionStarted.promise
    fixture.coordinator.close()
    await fixture.coordinator.openFromGlobal(SOFTWARE_TARGETS)
    const replacementContext = createContextFixture('software', 'Software')
    fixture.registerContext(replacementContext.context)
    expect(await startGlobalOperation(fixture, 'software')).toBe(true)

    selectionGate.resolve(sourceSelection('SYNTHETIC_OLD_TOKEN'))
    expect(await oldOperation).toBe(false)

    expect(fixture.calls.sourceSelect).toEqual([
      { pageId: 'games', pageResourceType: 'Game' },
      { pageId: 'software', pageResourceType: 'Software' },
    ])
    expect(fixture.calls.sourceScan).toEqual([{ sourceToken: 'SYNTHETIC_REPLACEMENT_TOKEN' }])
    expect(fixture.calls.sourceRelease).toEqual([{ sourceToken: 'SYNTHETIC_OLD_TOKEN' }])
    expect(fixture.calls.groupDraftScan).toEqual([])
    expect(context.cleanupCount()).toBe(1)
    expect(replacementContext.cleanupCount()).toBe(0)
    expect(fixture.coordinator.state.phase).toBe('selecting-candidates')
    expect(fixture.coordinator.state.targetPageId).toBe('software')
    expect(fixture.coordinator.state.sourceToken).toBe('SYNTHETIC_REPLACEMENT_TOKEN')
    expect(fixture.coordinator.state.candidates).toEqual([SYNTHETIC_CANDIDATE])

    expect(await fixture.coordinator.releaseSource()).toEqual({ ok: true })
    expect(fixture.calls.sourceRelease).toEqual([
      { sourceToken: 'SYNTHETIC_OLD_TOKEN' },
      { sourceToken: 'SYNTHETIC_REPLACEMENT_TOKEN' },
    ])
    expect(replacementContext.cleanupCount()).toBe(1)
  })

  it('a stale trusted selection rejection does not replace the reopened operation state', async () => {
    const fixture = createFixture()
    const context = createContextFixture()
    fixture.registerContext(context.context)
    await fixture.coordinator.openFromGlobal(GAME_TARGETS)

    const selectionGate = deferred<SourceSelectionResult>()
    const selectionStarted = deferred<void>()
    fixture.hold(selectionGate, FAILED_SOURCE_SELECTION)
    fixture.hold(selectionStarted, undefined)
    fixture.setSourceSelect((input) => {
      if (input.pageId === 'games') {
        selectionStarted.resolve(undefined)
        return selectionGate.promise
      }
      return Promise.resolve(sourceSelection('SYNTHETIC_REPLACEMENT_TOKEN'))
    })

    const oldOperation = startGlobalOperation(fixture, 'games')
    await selectionStarted.promise
    fixture.coordinator.close()
    await fixture.coordinator.openFromGlobal(SOFTWARE_TARGETS)
    const replacementContext = createContextFixture('software', 'Software')
    fixture.registerContext(replacementContext.context)
    expect(await startGlobalOperation(fixture, 'software')).toBe(true)

    selectionGate.reject(new Error('SYNTHETIC_LATE_SELECTION_REJECTION'))
    expect(await oldOperation).toBe(false)

    expect(fixture.calls.sourceScan).toEqual([{ sourceToken: 'SYNTHETIC_REPLACEMENT_TOKEN' }])
    expect(fixture.calls.sourceRelease).toEqual([])
    expect(fixture.coordinator.state.phase).toBe('selecting-candidates')
    expect(fixture.coordinator.state.targetPageId).toBe('software')
    expect(fixture.coordinator.state.sourceToken).toBe('SYNTHETIC_REPLACEMENT_TOKEN')
    expect(fixture.coordinator.state.candidates).toEqual([SYNTHETIC_CANDIDATE])

    expect(await fixture.coordinator.releaseSource()).toEqual({ ok: true })
    expect(fixture.calls.sourceRelease).toEqual([{ sourceToken: 'SYNTHETIC_REPLACEMENT_TOKEN' }])
  })

  it('a late legacy resource-page folder choice does not start the fallback scan after close', async () => {
    const fixture = createFixture()
    fixture.installLegacyApi()
    const context = createContextFixture()

    const selectionGate = deferred<LegacyFolderSelectionResult>()
    const selectionStarted = deferred<void>()
    fixture.hold(selectionGate, FAILED_LEGACY_SELECTION)
    fixture.hold(selectionStarted, undefined)
    fixture.setLegacyFolderSelect(() => {
      selectionStarted.resolve(undefined)
      return selectionGate.promise
    })

    const oldOperation = fixture.track(fixture.coordinator.openForResourcePage(context.context))
    await selectionStarted.promise
    fixture.coordinator.close()
    selectionGate.resolve({ success: true, path: 'SYNTHETIC_LEGACY_FOLDER' })

    expect(await oldOperation).toBe(false)
    expect(fixture.calls.legacyFolderSelect).toBe(1)
    expect(fixture.calls.legacyScan).toEqual([])
    expect(fixture.calls.groupDraftScan).toEqual([])
    expect(fixture.calls.sourceRelease).toEqual([])
    expect(context.cleanupCount()).toBe(1)
    expect(fixture.coordinator.state.phase).toBe('idle')
  })

  it('late target navigation resolution cannot select a source and late rejection cannot close a replacement operation', async () => {
    const fixture = createFixture()
    const context = createContextFixture()
    fixture.registerContext(context.context)
    await fixture.coordinator.openFromGlobal(GAME_TARGETS)

    const navigationGate = deferred<void>()
    fixture.hold(navigationGate, undefined)
    const oldResolution = fixture.track(fixture.coordinator.onTargetPageSelected({
      pageId: 'games',
      navigateTo: () => navigationGate.promise,
    }))
    fixture.coordinator.close()
    await fixture.coordinator.openFromGlobal(SOFTWARE_TARGETS)
    navigationGate.resolve(undefined)

    expect(await oldResolution).toBe(false)
    expect(fixture.calls.sourceSelect).toEqual([])
    expect(fixture.calls.sourceScan).toEqual([])
    expect(fixture.coordinator.state.phase).toBe('selecting-target')
    expect(fixture.coordinator.state.availablePages.map((page) => page.id)).toEqual(['software'])

    fixture.coordinator.close()
    await fixture.coordinator.openFromGlobal(GAME_TARGETS)
    const gameContext = createContextFixture()
    fixture.registerContext(gameContext.context)
    const rejectedNavigationGate = deferred<void>()
    fixture.hold(rejectedNavigationGate, undefined)
    const oldRejection = fixture.track(fixture.coordinator.onTargetPageSelected({
      pageId: 'games',
      navigateTo: () => rejectedNavigationGate.promise,
    }))
    fixture.coordinator.close()
    await fixture.coordinator.openFromGlobal(SOFTWARE_TARGETS)
    rejectedNavigationGate.reject(new Error('SYNTHETIC_LATE_NAVIGATION_REJECTION'))

    expect(await oldRejection).toBe(false)
    expect(fixture.coordinator.state.phase).toBe('selecting-target')
    expect(fixture.coordinator.state.availablePages.map((page) => page.id)).toEqual(['software'])
    expect(fixture.calls.sourceSelect).toEqual([])
    expect(fixture.calls.sourceScan).toEqual([])
  })

  it('an in-flight trusted scan result after replacement releases its token and cannot start grouping or write state', async () => {
    const fixture = createFixture()
    const context = createContextFixture()
    fixture.registerContext(context.context)
    await fixture.coordinator.openFromGlobal(GAME_TARGETS)
    const scanToken = 'SYNTHETIC_IN_FLIGHT_TOKEN'

    const scanGate = deferred<TrustedScanResult>()
    const scanStarted = deferred<void>()
    fixture.hold(scanGate, FAILED_TRUSTED_SCAN)
    fixture.hold(scanStarted, undefined)
    fixture.setSourceSelect(async (input) => sourceSelection(
      input.pageId === 'games' ? scanToken : 'SYNTHETIC_REPLACEMENT_TOKEN',
    ))
    fixture.setSourceScan((input) => {
      if (input.sourceToken === scanToken) {
        scanStarted.resolve(undefined)
        return scanGate.promise
      }
      return Promise.resolve({ success: true as const, candidates: [SYNTHETIC_CANDIDATE], warnings: [] })
    })

    const oldOperation = startGlobalOperation(fixture, 'games')
    await scanStarted.promise
    fixture.coordinator.close()
    await fixture.coordinator.openFromGlobal(SOFTWARE_TARGETS)
    const replacementContext = createContextFixture('software', 'Software')
    fixture.registerContext(replacementContext.context)
    expect(await startGlobalOperation(fixture, 'software')).toBe(true)
    scanGate.resolve({ success: true, candidates: [SYNTHETIC_CANDIDATE], warnings: [] })

    expect(await oldOperation).toBe(false)
    expect(fixture.calls.sourceScan).toEqual([
      { sourceToken: scanToken },
      { sourceToken: 'SYNTHETIC_REPLACEMENT_TOKEN' },
    ])
    expect(fixture.calls.sourceRelease).toEqual([{ sourceToken: scanToken }])
    expect(fixture.calls.groupDraftScan).toEqual([])
    expect(fixture.coordinator.state.phase).toBe('selecting-candidates')
    expect(fixture.coordinator.state.targetPageId).toBe('software')
    expect(fixture.coordinator.state.sourceToken).toBe('SYNTHETIC_REPLACEMENT_TOKEN')
    expect(fixture.coordinator.state.candidates).toEqual([SYNTHETIC_CANDIDATE])
    expect(replacementContext.cleanupCount()).toBe(0)

    expect(await fixture.coordinator.releaseSource()).toEqual({ ok: true })
    expect(fixture.calls.sourceRelease).toEqual([
      { sourceToken: scanToken },
      { sourceToken: 'SYNTHETIC_REPLACEMENT_TOKEN' },
    ])
  })

  it('a rejected trusted scan after replacement still releases only the old token', async () => {
    const fixture = createFixture()
    const context = createContextFixture()
    fixture.registerContext(context.context)
    await fixture.coordinator.openFromGlobal(GAME_TARGETS)

    const scanGate = deferred<TrustedScanResult>()
    const scanStarted = deferred<void>()
    fixture.hold(scanGate, FAILED_TRUSTED_SCAN)
    fixture.hold(scanStarted, undefined)
    fixture.setSourceSelect(async (input) => sourceSelection(
      input.pageId === 'games' ? 'SYNTHETIC_REJECTED_SCAN_TOKEN' : 'SYNTHETIC_REPLACEMENT_TOKEN',
    ))
    fixture.setSourceScan((input) => {
      if (input.sourceToken === 'SYNTHETIC_REJECTED_SCAN_TOKEN') {
        scanStarted.resolve(undefined)
        return scanGate.promise
      }
      return Promise.resolve({ success: true as const, candidates: [SYNTHETIC_CANDIDATE], warnings: [] })
    })

    const oldOperation = startGlobalOperation(fixture, 'games')
    await scanStarted.promise
    fixture.coordinator.close()
    await fixture.coordinator.openFromGlobal(SOFTWARE_TARGETS)
    const replacementContext = createContextFixture('software', 'Software')
    fixture.registerContext(replacementContext.context)
    expect(await startGlobalOperation(fixture, 'software')).toBe(true)

    scanGate.reject(new Error('SYNTHETIC_LATE_SCAN_REJECTION'))
    expect(await oldOperation).toBe(false)

    expect(fixture.calls.sourceScan).toEqual([
      { sourceToken: 'SYNTHETIC_REJECTED_SCAN_TOKEN' },
      { sourceToken: 'SYNTHETIC_REPLACEMENT_TOKEN' },
    ])
    expect(fixture.calls.sourceRelease).toEqual([{ sourceToken: 'SYNTHETIC_REJECTED_SCAN_TOKEN' }])
    expect(fixture.calls.groupDraftScan).toEqual([])
    expect(context.cleanupCount()).toBe(1)
    expect(fixture.coordinator.state.phase).toBe('selecting-candidates')
    expect(fixture.coordinator.state.targetPageId).toBe('software')
    expect(fixture.coordinator.state.sourceToken).toBe('SYNTHETIC_REPLACEMENT_TOKEN')
    expect(fixture.coordinator.state.candidates).toEqual([SYNTHETIC_CANDIDATE])

    expect(await fixture.coordinator.releaseSource()).toEqual({ ok: true })
    expect(fixture.calls.sourceRelease).toEqual([
      { sourceToken: 'SYNTHETIC_REJECTED_SCAN_TOKEN' },
      { sourceToken: 'SYNTHETIC_REPLACEMENT_TOKEN' },
    ])
  })

  it('a live resource-page operation still scans once, retains candidates, and releases through the normal API', async () => {
    const fixture = createFixture()
    const context = createContextFixture()

    expect(await fixture.coordinator.openForResourcePage(context.context)).toBe(true)

    expect(fixture.calls.sourceSelect).toEqual([{ pageId: 'games', pageResourceType: 'Game' }])
    expect(fixture.calls.sourceScan).toEqual([{ sourceToken: 'SYNTHETIC_SOURCE_TOKEN' }])
    expect(fixture.calls.sourceRelease).toEqual([])
    expect(fixture.calls.groupDraftScan).toEqual([])
    expect(fixture.coordinator.state.phase).toBe('selecting-candidates')
    expect(fixture.coordinator.state.candidates).toEqual([SYNTHETIC_CANDIDATE])
    expect(fixture.coordinator.state.rootPath).toBe('SYNTHETIC_DISPLAY_PATH')
    expect(fixture.coordinator.state.sourceToken).toBe('SYNTHETIC_SOURCE_TOKEN')
    expect(context.cleanupCount()).toBe(0)
    expect(context.saveCount()).toBe(0)

    expect(await fixture.coordinator.releaseSource()).toEqual({ ok: true })
    expect(fixture.calls.sourceRelease).toEqual([{ sourceToken: 'SYNTHETIC_SOURCE_TOKEN' }])
    expect(context.cleanupCount()).toBe(1)
    expect(context.saveCount()).toBe(0)
    expect(fixture.coordinator.state.phase).toBe('idle')
  })
})

describe('native folder cancellation cleanly ends the owned import operation', () => {
  for (const entry of ['resource', 'global'] as const) {
    for (const selection of ['trusted', 'legacy-empty', 'legacy-native'] as const) {
      it(`${entry}: ${selection} cancellation cleans once, never scans or saves, and permits reopening`, async () => {
        const fixture = createFixture()
        const context = createContextFixture()
        fixture.registerContext(context.context)
        if (selection === 'trusted') fixture.setSourceSelect(async () => ({ success: false, code: 'CANCELLED', message: '未选择文件夹' }))
        else {
          fixture.installLegacyApi()
          fixture.setLegacyFolderSelect(async () => selection === 'legacy-native' ? { success: false, error: '未选择文件夹' } : { success: false })
        }
        if (entry === 'global') await fixture.coordinator.openFromGlobal(GAME_TARGETS)
        const result = entry === 'global' ? await startGlobalOperation(fixture, 'games') : await fixture.coordinator.openForResourcePage(context.context)
        expect(result).toBe(false)
        expect(fixture.coordinator.state).toMatchObject({ phase: 'idle', visible: false, loading: false, scanError: '', sourceToken: '' })
        expect(fixture.calls.sourceScan).toEqual([])
        expect(fixture.calls.legacyScan).toEqual([])
        expect(fixture.calls.groupDraftScan).toEqual([])
        expect(fixture.calls.groupDraftRevoke).toEqual([])
        expect(context.saveCount()).toBe(0)
        expect(context.cleanupCount()).toBe(1)
        fixture.coordinator.close()
        expect(context.cleanupCount()).toBe(1)
        expect(await fixture.coordinator.openFromGlobal(GAME_TARGETS)).toBe(true)
        expect(fixture.coordinator.state.phase).toBe('selecting-target')
      })
    }
    for (const failure of ['capacity', 'selection', 'scan', 'legacy-error'] as const) {
      it(`${entry}: preserves ${failure} as a retryable error`, async () => {
        const fixture = createFixture()
        const context = createContextFixture()
        fixture.registerContext(context.context)
        if (failure === 'legacy-error') {
          fixture.installLegacyApi()
          fixture.setLegacyFolderSelect(async () => ({ success: false, error: 'permission denied' }))
        } else if (failure === 'scan') fixture.setSourceScan(async () => ({ success: false, code: 'SCAN_ERROR', message: 'failed' }))
        else fixture.setSourceSelect(async () => ({ success: false, code: failure === 'capacity' ? 'SOURCE_TOKEN_CAPACITY_EXCEEDED' : 'SELECT_ERROR', message: 'failed' }))
        if (entry === 'global') await fixture.coordinator.openFromGlobal(GAME_TARGETS)
        const result = entry === 'global' ? await startGlobalOperation(fixture, 'games') : await fixture.coordinator.openForResourcePage(context.context)
        expect(result).toBe(false)
        expect(fixture.coordinator.state.phase).toBe('selecting-candidates')
        expect(fixture.coordinator.state.visible).toBe(true)
        expect(fixture.coordinator.state.scanError).toContain(failure === 'capacity' ? '过多' : '扫描失败')
        expect(context.cleanupCount()).toBe(0)
        expect(context.saveCount()).toBe(0)
      })
    }
  }
})
