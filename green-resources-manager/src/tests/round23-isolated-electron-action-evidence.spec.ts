import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { mount } from '@vue/test-utils'
import { toRaw } from 'vue'
import DetailPanel from '../components/DetailPanel.vue'
import { Game } from '../configs/resources/game'

const { evaluateRound23ExternalActionEvidence } = require('../../scripts/round23-resource-accept.cjs')

const EXPECTED = {
  resourceType: 'game',
  resourceId: 'game-r23-01',
  name: 'Round23 游戏资源 1',
  availability: 'drive-offline',
  actionKey: 'launch',
  targetClass: 'btn-play',
  route: '#/games',
}

function validEvidence() {
  return {
    identityEvidence: {
      route: '#/games',
      fixtureMatch: true,
      selectedCard: { matchCount: 1, exactName: EXPECTED.name, resourceType: 'game', detailSelected: true },
      persisted: { resourceType: 'game', resourceId: EXPECTED.resourceId, name: EXPECTED.name },
    },
    actionProbe: {
      installed: true,
      current: true,
      detailIdentity: { resourceType: 'game', resourceId: EXPECTED.resourceId, name: EXPECTED.name },
      availability: EXPECTED.availability,
      buttonCount: 1,
      totalButtonCount: 4,
      visible: true,
      disabled: false,
      targetActionKey: 'launch',
      targetClass: 'btn-play',
      targetSelector: '.detail-actions button.btn-play',
      targetSameBefore: true,
      targetSameAfter: true,
    },
    clickObservation: {
      dispatched: true,
      clickCount: 1,
      eventTypes: ['click'],
      targetIsButton: true,
      targetSameAfterEvent: true,
      physicalTarget: { selector: '.detail-actions button.btn-play' },
    },
    terminalState: {
      before: { detailOpen: true, resourceId: EXPECTED.resourceId, availability: EXPECTED.availability },
      after: { detailOpen: true, resourceId: EXPECTED.resourceId, availability: EXPECTED.availability, identityObserved: true, actionIdentity: { resourceType: 'game', resourceId: EXPECTED.resourceId, name: EXPECTED.name } },
      detailOpen: true,
      resourceId: EXPECTED.resourceId,
      availability: EXPECTED.availability,
      postActionObserved: true,
      guardFeedbackAdded: true,
      guardFeedbackCause: 'drive-offline',
      transitionObserved: false,
      actionIdentity: { resourceType: 'game', resourceId: EXPECTED.resourceId, name: EXPECTED.name },
      guardResult: { observed: true, source: 'resource-action-result', outcome: 'blocked', cause: 'drive-offline', code: 'DRIVE_NOT_CONNECTED' },
    },
    logDelta: {
      baselineReady: true,
      adapterEnabled: true,
      adapterReadyCount: 1,
      calls: [],
      deltaRecordCount: 0,
      invalidLines: 0,
      invalidRecordCount: 0,
      filePresentBefore: true,
      filePresentAfter: true,
      prefixUnchanged: true,
      appendOnly: true,
      schemaValid: true,
      ownerBound: true,
      sideEffect: false,
    },
  }
}

async function collectActionResultFromRunner(alerts: string[], mode: 'none' | 'cancelled' | 'wrong-identity' | 'duplicate-completion' | 'cdp-error' = 'none') {
  const source = readFileSync(resolve(process.cwd(), 'scripts/round23-resource-accept.cjs'), 'utf8')
  const start = source.indexOf("  const expectedAction = { resourceType: 'game'")
  const end = source.indexOf('  const externalActionEvidence = options.externalIoAdapter', start)
  if (start < 0 || end < 0) throw new Error('round23 action collector boundaries not found')

  const persistedRow = { id: EXPECTED.resourceId, resourceType: EXPECTED.resourceType, name: EXPECTED.name, availability: EXPECTED.availability }
  const fixture = { byPage: { games: [persistedRow] } }
  const owner = { operation: 'adapter-ready', called: false, root: 'owned-root', rootOwnershipToken: 'owned-token', runId: 'collector-run', adapterInstanceId: 'collector-adapter' }
  const log = { exists: true, raw: '{"operation":"adapter-ready"}\n', records: [owner], invalidLines: [], invalidRecords: [] }
  let logReads = 0
  let physicalClicks = 0
  let clock = 0
  const token = '10000000-0000-4000-8000-000000000001'
  const attribute = 'data-grm-action-observer-token'
  const previousAttribute = document.documentElement.getAttribute(attribute)
  const root = document.createElement('div')
  root.innerHTML = `<article class="media-card media-card--resource-library media-card--resource-library-detail-selected" data-type="game"><h3 class="media-title">${EXPECTED.name}</h3></article><div data-testid="resource-library-context"><h2 class="detail-title">${EXPECTED.name}<span class="resource-type-badge">game</span></h2><span data-testid="resource-library-availability" data-status="drive-offline"></span><div class="detail-actions"><button class="btn-play">launch</button><button>folder</button><button>edit</button><button>remove</button></div></div>`
  for (const alert of alerts) {
    const node = document.createElement('div'); node.setAttribute('role', 'alert'); node.textContent = alert; root.append(node)
  }
  document.body.append(root)
  const rect = () => new DOMRect(10, 10, 200, 100)
  const launch = root.querySelector<HTMLButtonElement>('.btn-play')!
  launch.getBoundingClientRect = rect
  launch.addEventListener('click', () => {
    if (mode === 'none' || mode === 'cdp-error') return
    const dialog = document.createElement('div')
    dialog.className = 'insert-drive-overlay'
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('data-resource-id', mode === 'wrong-identity' ? 'different-resource' : EXPECTED.resourceId)
    dialog.setAttribute('data-resource-type', EXPECTED.resourceType)
    dialog.setAttribute('data-operation-id', 'grd_100_ab12')
    dialog.innerHTML = `<div class="insert-drive-dialog"><h3 class="dialog-title">硬盘未连接</h3><p class="resource-name">${EXPECTED.name}</p><div class="dialog-actions"><button>retry</button><button>rebind</button><button>cancel</button></div></div>`
    dialog.querySelector<HTMLElement>('.insert-drive-dialog')!.getBoundingClientRect = rect
    dialog.querySelector('.dialog-actions button:last-child')!.addEventListener('click', () => {
      dialog.remove()
      const detail = { token, resourceId: EXPECTED.resourceId, resourceType: EXPECTED.resourceType, name: EXPECTED.name, result: { ok: false, code: 'CANCELLED' } }
      document.dispatchEvent(new CustomEvent('grm:resource-action-complete', { detail }))
      if (mode === 'duplicate-completion') document.dispatchEvent(new CustomEvent('grm:resource-action-complete', { detail }))
    })
    root.append(dialog)
  })
  const browserWindow = { document, location: { hash: '#/games' }, electronAPI: { sqliteGetPageData: async () => [persistedRow] } }
  const browser = vm.createContext({ window: browserWindow, document, innerWidth: 1440, innerHeight: 900 })
  const cdp = {
    evaluate: async (expression: string) => {
      if (mode === 'cdp-error' && physicalClicks > 0 && expression.includes('const detail = document.querySelector')) throw new Error('controlled CDP failure')
      return new vm.Script(expression).runInContext(browser)
    },
  }
  const physicalClick = async (_cdp: unknown, selector: string) => {
    physicalClicks += 1
    const target = root.querySelector(selector)
    if (!target) throw new Error(`missing exact physical target ${selector}`)
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    return { selector: `document.querySelector(${JSON.stringify(selector)})`, x: 10, y: 10, w: 40, h: 20 }
  }
  const waitForCondition = async (_label: string, predicate: () => Promise<unknown>) => {
    const value = await predicate()
    if (value) return value
    throw new Error('controlled collector timeout')
  }
  const readRound23ExternalActionLog = () => {
    logReads += 1
    return log
  }
  const context = vm.createContext({
    cdp,
    fixture,
    persistedIdentity: { resourceId: EXPECTED.resourceId, resourceType: EXPECTED.resourceType, name: EXPECTED.name, resourcePath: null, storageBinding: { stableId: 'collector-binding' }, resolvedPath: null },
    options: { externalIoAdapter: true, tempRoot: 'owned-root' },
    physicalClick,
    waitForCondition,
    readRound23ExternalActionLog,
    crypto: { randomUUID: () => token },
    Date: class extends Date { static now() { return clock } },
    sleep: async (ms: number) => { clock += ms },
    recorder: { setInfo() {} },
  })
  try {
    const result = await new vm.Script(`(async () => { ${source.slice(start, end)} return { actionResult, expectedAction } })()`).runInContext(context)
    return { ...result, physicalClicks, logReads }
  } finally {
    root.remove()
    if (previousAttribute === null) document.documentElement.removeAttribute(attribute)
    else document.documentElement.setAttribute(attribute, previousAttribute)
  }
}

describe('Round 23 isolated Electron action evidence predicate', () => {
  it.each([false, true])('accepts the actual Game config with one launch target among four actions, embedded=%s', async embedded => {
    const item = Game.fromJSON({ id: EXPECTED.resourceId, name: EXPECTED.name, resourceType: 'game' })
    const wrapper = mount(DetailPanel, {
      props: { visible: true, embedded, item, type: 'game' },
      global: { stubs: { 'fun-rate': true, 'fun-tag': true } },
    })
    try {
      expect(wrapper.get('.detail-title').text()).toContain(EXPECTED.name)
      expect(wrapper.get('.resource-type-badge').text()).toBeTruthy()
      expect(wrapper.findAll('.detail-actions button')).toHaveLength(4)
      expect(wrapper.findAll('.detail-actions:not(.detail-actions--removal) button')).toHaveLength(3)
      expect(wrapper.findAll('.detail-actions--removal button')).toHaveLength(1)
      expect(wrapper.get('.detail-content').element.lastElementChild).toBe(wrapper.get('.detail-actions--removal').element)
      const expectedActions = [
        ['btn-play', 'launch'], ['btn-open-folder', 'folder'], ['btn-edit', 'edit'], ['btn-remove', 'remove'],
      ]
      for (const [className] of expectedActions) {
        const buttons = wrapper.findAll(`.detail-actions button.${className}`)
        expect(buttons).toHaveLength(1)
        await buttons[0].trigger('click')
      }
      const emitted = wrapper.emitted('action') ?? []
      expect(emitted.map(event => event[0])).toEqual(expectedActions.map(([, key]) => key))
      emitted.forEach(event => { expect(toRaw(event[1] as object)).toBe(item) })
    } finally {
      wrapper.unmount()
    }
    const evidence = evaluateRound23ExternalActionEvidence(validEvidence(), EXPECTED)
    expect(evidence.pass).toBe(true)
    expect(evidence.status).toBe('PASS')
    expect(evidence.externalIoCalls).toBe(0)
    expect(evidence.externalBoundary).toBe('none')
    expect(evidence.sideEffect).toBe(false)
  })

  it.each([false, true])('forwards every public action once with embedded=%s', async (embedded) => {
    const item = { id: EXPECTED.resourceId, name: EXPECTED.name }
    const actions = [
      { key: 'launch', class: 'btn-play', label: 'Launch', icon: 'play' },
      { key: 'open-folder', class: 'btn-open-folder', label: 'Folder', icon: 'folder' },
      { key: 'edit', class: 'btn-edit', label: 'Edit', icon: 'edit' },
      { key: 'remove', class: 'btn-remove', label: 'Remove', icon: 'trash' },
    ]
    const wrapper = mount(DetailPanel, { props: { visible: true, embedded, item, actions, type: 'game' } })
    try {
      expect(wrapper.findAll('.detail-actions button')).toHaveLength(4)
      expect(wrapper.findAll('.detail-actions:not(.detail-actions--removal) button')).toHaveLength(3)
      expect(wrapper.get('.detail-actions--removal button').classes()).toContain('btn-remove')
      for (const action of actions) {
        const buttons = wrapper.findAll(`button.${action.class}`)
        expect(buttons).toHaveLength(1)
        await buttons[0].trigger('click')
      }
      expect(wrapper.emitted('action')).toEqual(actions.map(action => [action.key, item]))
    } finally {
      wrapper.unmount()
    }
  })

  it('rejects a generic one-button page, missing identity, and the pre-click offline label as proof', () => {
    const input = validEvidence()
    input.actionProbe = { ...input.actionProbe, installed: false, current: false, buttonCount: 1, totalButtonCount: 1, visible: false, targetSelector: null }
    input.identityEvidence = { ...input.identityEvidence, fixtureMatch: false, selectedCard: { ...input.identityEvidence.selectedCard, matchCount: 0 }, persisted: null }
    input.clickObservation = { dispatched: false, clickCount: 0, eventTypes: [], targetIsButton: false, targetSameAfterEvent: false, physicalTarget: null }
    input.terminalState.postActionObserved = false
    input.terminalState.guardFeedbackAdded = false
    input.terminalState.actionIdentity = null

    const evidence = evaluateRound23ExternalActionEvidence(input, EXPECTED)
    expect(evidence.pass).toBe(false)
    expect(evidence.status).toBe('NOT VERIFIED')
    expect(evidence.reasons).toEqual(expect.arrayContaining(['action-target-not-current-unavailable-resource', 'exactly-one-click-not-observed', 'guard-terminal-state-not-observed']))
  })

  it('rejects missing calls, missing/NaN ready count, log replacement, appended records, and side effects', () => {
    const cases = [
      (() => { const value = validEvidence(); delete value.logDelta.calls; return value })(),
      (() => { const value = validEvidence(); delete value.logDelta.adapterReadyCount; return value })(),
      (() => { const value = validEvidence(); value.logDelta.adapterReadyCount = Number.NaN; return value })(),
      (() => { const value = validEvidence(); value.logDelta.prefixUnchanged = false; return value })(),
      (() => { const value = validEvidence(); value.logDelta.deltaRecordCount = 1; value.logDelta.calls = [{ called: false }]; return value })(),
      (() => { const value = validEvidence(); value.logDelta.sideEffect = true; return value })(),
    ]

    for (const value of cases) expect(evaluateRound23ExternalActionEvidence(value, EXPECTED).pass).toBe(false)
  })

  it('does not accept an existing terminal state when the post-click causal evidence is absent or mismatched', () => {
    const input = validEvidence()
    input.terminalState.postActionObserved = false
    input.terminalState.guardFeedbackAdded = true
    input.terminalState.guardFeedbackCause = 'missing'
    expect(evaluateRound23ExternalActionEvidence(input, EXPECTED).pass).toBe(false)
  })

  it('executes the runner collector and rejects a click without a public guard result, including an unrelated alert', async () => {
    for (const alerts of [[], ['其它提示']]) {
      const collected = await collectActionResultFromRunner(alerts)
      const evidence = evaluateRound23ExternalActionEvidence(collected.actionResult, collected.expectedAction)
      expect(collected.physicalClicks).toBe(1)
      expect(collected.logReads).toBe(2)
      expect(evidence.pass).toBe(false)
      expect(evidence.status).toBe('NOT VERIFIED')
      expect(evidence.reasons).toEqual(expect.arrayContaining(['guard-completion-not-observed']))
    }
  })

  it('executes actual collector expressions through dialog opening, physical cancel and exactly one matching completion', async () => {
    const collected = await collectActionResultFromRunner([], 'cancelled')
    expect(collected.physicalClicks).toBe(2)
    expect(evaluateRound23ExternalActionEvidence(collected.actionResult, EXPECTED).pass).toBe(true)
    expect(collected.actionResult.terminalState.guardResult.code).toBe('CANCELLED')
    expect(document.documentElement.hasAttribute('data-grm-action-observer-token')).toBe(false)
  })

  it.each(['wrong-identity', 'duplicate-completion'] as const)('rejects %s from the actual collector', async mode => {
    const collected = await collectActionResultFromRunner([], mode)
    expect(evaluateRound23ExternalActionEvidence(collected.actionResult, EXPECTED).pass).toBe(false)
    expect(collected.physicalClicks).toBe(mode === 'wrong-identity' ? 1 : 2)
  })

  it('propagates the original CDP failure and removes owned observation state', async () => {
    await expect(collectActionResultFromRunner([], 'cdp-error')).rejects.toThrow('controlled CDP failure')
    expect(document.documentElement.hasAttribute('data-grm-action-observer-token')).toBe(false)
  })
})
