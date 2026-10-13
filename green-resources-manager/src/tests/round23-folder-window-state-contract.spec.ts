// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'

type CardState = { ok: boolean; count: number; mode: string | null; reason?: string }
type CdpClient = { evaluate: (expression: string) => Promise<unknown> }
type RunnerApi = {
  ROUND23_ROOT_FOLDER_CARD_SELECTOR: string
  readRound23FolderCardState: (cdp: CdpClient, selector?: string) => Promise<CardState>
  waitForRound23FolderCardMode: (cdp: CdpClient, selector: string, expectedMode: string) => Promise<CardState>
  evaluateRound23FolderWindowStateContract: (before: CardState, after: CardState) => { ok: boolean; reason?: string }
  evaluateRound23FolderTreeContextTabAction: (evidence: unknown) => { pass: boolean; reasons: string[] }
  evaluateRound23FolderTabLifecycleContract: (evidence: unknown) => { pass: boolean; reasons: string[] }
  evaluateRound23ExplicitFolderWindowContract: (evidence: unknown) => { pass: boolean; reasons: string[] }
}

const runner = require('../../scripts/round23-resource-accept.cjs') as RunnerApi

function cdpForDocument(): CdpClient {
  return {
    evaluate: async expression => new Function('document', `return (${expression})`)(document),
  }
}

function mountFolderCards(markup: string) {
  document.body.innerHTML = markup
}

function readyFolderPage() {
  return {
    route: '#/folder/r23root?pageId=games',
    pageVisible: true,
    preloadAvailable: true,
    loading: false,
    errorVisible: false,
    folderId: 'r23root',
    pageId: 'games',
    contentReady: true,
    contentName: 'Round23 根文件夹',
  }
}

function validFolderTreeContextTabAction() {
  return {
    source: 'resource-library-folder-tree-context-tab',
    path: 'resource-library-folder-tree-context-tab',
    routeBefore: '#/games',
    folderId: 'r23root',
    rootRowSelector: '.resource-library-folder-tree__row',
    rootRowTargetCount: 1,
    rootRowName: 'Round23 根文件夹',
    rootRowAriaLevel: '1',
    physicalInput: [
      { target: 'resource-library-folder-tree-row', button: 'right', clickCount: 1, events: [{ type: 'mousePressed', acknowledged: true }, { type: 'mouseReleased', acknowledged: true }] },
      { target: 'folder-tree-context-menu-item', button: 'left', clickCount: 1, events: [{ type: 'mousePressed', acknowledged: true }, { type: 'mouseReleased', acknowledged: true }] },
    ],
    menu: { visible: true, rootCount: 1, text: ['在新标签页打开'], exactTargetCount: 1 },
    menuItemClick: { text: '在新标签页打开', targetCount: 1, button: 'left', clickCount: 1 },
    invocationCount: 1,
  }
}

function validFolderTabLifecycle() {
  const home = { id: 'home-tab', kind: 'home', isHome: true }
  const firstFolderTab = { id: 'folder-tab-1', kind: 'folder-route', route: { folderId: 'r23root', pageId: 'games' } }
  const reopenedFolderTab = { id: 'folder-tab-2', kind: 'folder-route', route: { folderId: 'r23root', pageId: 'games' } }
  return {
    mainWindowId: 'main-window',
    before: { tabs: [home], activeTabId: 'home-tab', windowIds: ['main-window'] },
    open: { invocationCount: 1, tabs: [home, firstFolderTab], activeTabId: firstFolderTab.id, windowIds: ['main-window'], target: readyFolderPage(), actionEvidence: validFolderTreeContextTabAction() },
    close: { invocationCount: 1, closedTabId: firstFolderTab.id, tabs: [home], activeTabId: 'home-tab', windowIds: ['main-window'] },
    reopen: { invocationCount: 1, tabs: [home, reopenedFolderTab], activeTabId: reopenedFolderTab.id, windowIds: ['main-window'], target: readyFolderPage(), actionEvidence: validFolderTreeContextTabAction() },
  }
}

function validExplicitFolderWindowLifecycle() {
  const home = { id: 'home-tab', kind: 'home', isHome: true }
  return {
    mainWindowId: 'main-window',
    before: { tabs: [home], windowIds: ['main-window'] },
    open: { invocationCount: 1, tabs: [home], windowIds: ['main-window', 'folder-window-1'], target: { ...readyFolderPage(), windowId: 'folder-window-1' } },
    close: { invocationCount: 1, closedWindowId: 'folder-window-1', mainWindowAlive: true, tabs: [home], windowIds: ['main-window'] },
    reopen: { invocationCount: 1, tabs: [home], windowIds: ['main-window', 'folder-window-2'], target: { ...readyFolderPage(), windowId: 'folder-window-2' } },
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('Round 23 folder-window state contract', () => {
  it('waits for observed state without relying on a renderer animation frame', async () => {
    const evaluate = vi.fn()
      .mockResolvedValueOnce({ count: 1, mode: 'false' })
      .mockResolvedValue({ count: 1, mode: 'true' })
    const result = await runner.waitForRound23FolderCardMode({ evaluate }, '.folder-card', 'true')
    expect(result).toMatchObject({ ok: true, mode: 'true' })
    expect(evaluate).toHaveBeenCalledTimes(2)
    expect(evaluate.mock.calls.every(([expression]) => !expression.includes('requestAnimationFrame') && !expression.includes('new Promise'))).toBe(true)
  })

  it('returns the unchanged observed state after the bounded wait, not a fabricated success', async () => {
    vi.useFakeTimers()
    const evaluate = vi.fn().mockResolvedValue({ count: 1, mode: 'false' })
    const pending = runner.waitForRound23FolderCardMode({ evaluate }, '.folder-card', 'true')
    await vi.advanceTimersByTimeAsync(1000)
    await expect(pending).resolves.toMatchObject({ ok: true, mode: 'false' })
    expect(evaluate.mock.calls.length).toBeLessThanOrEqual(41)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('preserves read failures immediately without scheduling another poll', async () => {
    vi.useFakeTimers()
    const failure = new Error('CDP read failed')
    const evaluate = vi.fn().mockRejectedValue(failure)
    await expect(runner.waitForRound23FolderCardMode({ evaluate }, '.folder-card', 'true')).rejects.toBe(failure)
    expect(evaluate).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses the exact root selector and ignores a same-text card with another identity', async () => {
    mountFolderCards(`
      <div class="folder-card folder-card--resource-library" aria-label="other" aria-expanded="true">
        <div class="folder-card-name">Round23 根文件夹</div>
      </div>
      <div class="folder-card folder-card--resource-library" aria-label="Round23 根文件夹" aria-expanded="false">
        <div class="folder-card-name">Round23 根文件夹</div>
      </div>
    `)

    const state = await runner.readRound23FolderCardState(cdpForDocument())
    expect(runner.ROUND23_ROOT_FOLDER_CARD_SELECTOR).toBe('.folder-card--resource-library[aria-label="Round23 根文件夹"]')
    expect(state).toMatchObject({ ok: true, count: 1, mode: 'false' })
  })

  it.each([
    ['collapsed remains collapsed', { ok: true, count: 1, mode: 'false' }, { ok: true, count: 1, mode: 'false' }],
    ['expanded remains expanded', { ok: true, count: 1, mode: 'true' }, { ok: true, count: 1, mode: 'true' }],
  ])('%s is accepted by the actual contract helper', (_label, before, after) => {
    expect(runner.evaluateRound23FolderWindowStateContract(before, after)).toMatchObject({ ok: true })
  })

  it('rejects an unexpected mode transition', () => {
    expect(runner.evaluateRound23FolderWindowStateContract(
      { ok: true, count: 1, mode: 'false' },
      { ok: true, count: 1, mode: 'true' },
    )).toMatchObject({ ok: false })
  })

  it.each([
    ['missing', '<div class="folder-card folder-card--resource-library" aria-expanded="false"></div>'],
    ['duplicate', '<div class="folder-card folder-card--resource-library" aria-label="Round23 根文件夹" aria-expanded="false"></div><div class="folder-card folder-card--resource-library" aria-label="Round23 根文件夹" aria-expanded="false"></div>'],
    ['invalid aria', '<div class="folder-card folder-card--resource-library" aria-label="Round23 根文件夹" aria-expanded="maybe"></div>'],
  ])('fails closed for %s exact-root state', async (_label, markup) => {
    mountFolderCards(markup)
    const state = await runner.readRound23FolderCardState(cdpForDocument())
    expect(state.ok).toBe(false)
    expect(runner.evaluateRound23FolderWindowStateContract(state, state)).toMatchObject({ ok: false })
  })

})

describe('Round 23 explicit folder-tree context tab versus explicit BrowserWindow', () => {
  it('accepts a ready folder route opened through the explicit tree context item, then closed and reopened in the same BrowserWindow', () => {
    expect(runner.evaluateRound23FolderTabLifecycleContract(validFolderTabLifecycle())).toMatchObject({ pass: true, reasons: [] })
  })

  it('rejects an ordinary folder-card/default click even if the tab projection otherwise looks ready', () => {
    const evidence = validFolderTabLifecycle()
    evidence.open.actionEvidence = { ...validFolderTreeContextTabAction(), source: 'folder-card-default-open', path: 'folder-card-default-open' }
    evidence.reopen.actionEvidence = { ...validFolderTreeContextTabAction(), source: 'folder-card-default-open', path: 'folder-card-default-open' }
    expect(runner.evaluateRound23FolderTabLifecycleContract(evidence).pass).toBe(false)
  })

  it('accepts a physical right-click and unique exact context-menu target as the tab trigger', () => {
    expect(runner.evaluateRound23FolderTreeContextTabAction(validFolderTreeContextTabAction())).toMatchObject({ pass: true, reasons: [] })
  })

  it.each([
    ['multiple root rows', evidence => { evidence.rootRowTargetCount = 2 }],
    ['a left-click on the tree row', evidence => { evidence.physicalInput[0].button = 'left' }],
    ['an ambiguous duplicate menu item', evidence => { evidence.menu.exactTargetCount = 2; evidence.menu.text = ['在新标签页打开', '在新标签页打开'] }],
    ['a menu item without a physical release', evidence => { evidence.physicalInput[1].events[1].acknowledged = false }],
  ])('fails closed when the folder-tree context tab has %s', (_label, mutate) => {
    const evidence = validFolderTreeContextTabAction()
    mutate(evidence)
    expect(runner.evaluateRound23FolderTreeContextTabAction(evidence).pass).toBe(false)
  })

  it.each([
    ['creates an independent BrowserWindow', evidence => { evidence.open.windowIds.push('unexpected-window') }],
    ['does not reach folder content', evidence => { evidence.open.target.contentReady = false }],
    ['does not close the opened tab', evidence => { evidence.close.tabs.push(evidence.open.tabs[1]) }],
    ['does not reopen the route', evidence => { evidence.reopen.target.route = '#/games' }],
    ['activates an unrelated tab', evidence => { evidence.open.activeTabId = 'home-tab' }],
  ])('fails closed when the explicit folder-tree context tab %s', (_label, mutate) => {
    const evidence = validFolderTabLifecycle()
    mutate(evidence)
    expect(runner.evaluateRound23FolderTabLifecycleContract(evidence).pass).toBe(false)
  })

  it('accepts an explicitly requested folder BrowserWindow with independent close and reopen', () => {
    expect(runner.evaluateRound23ExplicitFolderWindowContract(validExplicitFolderWindowLifecycle())).toMatchObject({ pass: true, reasons: [] })
  })

  it.each([
    ['reuses the main BrowserWindow', evidence => { evidence.open.target.windowId = 'main-window' }],
    ['mutates the folder-tab projection', evidence => { evidence.open.tabs.push({ id: 'unexpected-tab', kind: 'folder-route' }) }],
    ['rewrites an existing tab route', evidence => { evidence.open.tabs[0] = { ...evidence.open.tabs[0], route: { pageId: 'unexpected' } } }],
    ['closes the main BrowserWindow with the folder window', evidence => { evidence.close.mainWindowAlive = false }],
    ['does not reopen as a second window', evidence => { evidence.reopen.windowIds = ['main-window'] }],
    ['does not reach ready content', evidence => { evidence.reopen.target.contentReady = false }],
  ])('fails closed when the explicit window %s', (_label, mutate) => {
    const evidence = validExplicitFolderWindowLifecycle()
    mutate(evidence)
    expect(runner.evaluateRound23ExplicitFolderWindowContract(evidence).pass).toBe(false)
  })
})
