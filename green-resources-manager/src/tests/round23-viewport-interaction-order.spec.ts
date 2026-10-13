import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'

const runner = require('../../scripts/round23-resource-accept.cjs')

async function runActualViewportPreparation(width: number, decorativeAnimation = false, delayedMode = false) {
  const source = readFileSync(resolve(process.cwd(), 'scripts/round23-resource-accept.cjs'), 'utf8')
  const loop = source.indexOf('for (const width of [800, 1100, 1440]) {')
  const start = source.indexOf('\n', loop)
  const end = source.indexOf('     await waitForCondition(`available card at viewport', start)
  if (loop < 0 || start < 0 || end < 0) throw new Error('missing actual viewport preparation')
  const root = document.createElement('div')
  const frame = document.createElement('div')
  frame.className = 'grm-desktop-frame'
  const header = document.createElement('header')
  header.className = 'grm-desktop-frame__header'
  const primaryToggle = document.createElement('button')
  primaryToggle.className = 'grm-desktop-navigation-toggle'
  primaryToggle.textContent = 'navigation'
  const workspace = document.createElement('div')
  workspace.className = 'grm-desktop-frame__workspace'
  const navigationHost = document.createElement('aside')
  navigationHost.className = 'grm-desktop-frame__navigation'
  navigationHost.dataset.displayMode = width === 800 ? 'overlay' : 'docked'
  const navigation = document.createElement('nav')
  navigation.id = 'app-primary-navigation'
  navigation.style.display = 'block'
  const navigationItem = document.createElement('button')
  navigationItem.className = 'grm-desktop-navigation__item'
  navigationItem.textContent = '资源库'
  navigation.append(navigationItem)
  navigationHost.append(navigation)
  const main = document.createElement('main')
  main.className = 'grm-desktop-frame__main'
  const leftToggle = document.createElement('button')
  leftToggle.className = 'adaptive-workspace-shell__toggle--left'
  leftToggle.textContent = 'left'
  const mode = width === 800 ? 'compact' : width === 1100 ? 'tablet' : 'desktop'
  const shell = document.createElement('section')
  shell.className = 'adaptive-workspace-shell'
  shell.dataset.viewportMode = delayedMode ? 'compact' : mode
  main.append(leftToggle, shell)
  header.append(primaryToggle)
  workspace.append(navigationHost, main)
  frame.append(header, workspace)
  root.append(frame)
  document.body.append(root)
  const defineRect = (element: Element, left: number, top: number, elementWidth: number, elementHeight: number) => {
    Object.defineProperty(element, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        x: left,
        y: top,
        left,
        top,
        right: left + elementWidth,
        bottom: top + elementHeight,
        width: elementWidth,
        height: elementHeight,
        toJSON: () => ({}),
      }),
    })
  }
  defineRect(frame, 0, 0, 800, 900)
  defineRect(header, 0, 0, 800, 60)
  defineRect(workspace, 0, 0, 800, 900)
  defineRect(navigationHost, 0, 0, 351, 900)
  defineRect(navigation, 0, 0, 351, 900)
  defineRect(primaryToggle, 326, 70, 24, 24)
  defineRect(main, 351, 60, 449, 840)
  defineRect(leftToggle, 360, 70, 24, 24)
  if (decorativeAnimation) Object.defineProperty(main, 'getAnimations', { value: () => [{ playState: 'running', transitionProperty: 'background-color' }] })
  const actions: string[] = []
  if (width === 800) navigationItem.focus()
  const setLeft = (open: boolean) => {
    root.querySelector('.adaptive-workspace-shell__panel--left')?.remove()
    root.querySelector('.adaptive-workspace-shell__backdrop')?.remove()
    if (!open) return
    const panel = document.createElement('aside')
    panel.className = `adaptive-workspace-shell__panel--left${width === 800 ? ' adaptive-workspace-shell__panel--overlay' : ''}`
    main.append(panel)
    if (width === 800) {
      const backdrop = document.createElement('div')
      backdrop.className = 'adaptive-workspace-shell__backdrop'
      root.append(backdrop)
    }
  }
  const unmountNavigation = () => {
    navigationHost.remove()
    primaryToggle.focus()
  }
  setLeft(true)
  const browser = vm.createContext({ document, window: { innerWidth: width }, getComputedStyle })
  const cdp = {
    send: async (method: string, params: { type?: string; key?: string }) => {
      if (method === 'Input.dispatchKeyEvent' && params.type === 'keyDown' && params.key === 'Escape') {
        actions.push('Escape')
        unmountNavigation()
      }
      return {}
    },
    evaluate: async (expression: string) => {
      const result = new vm.Script(expression).runInContext(browser)
      if (expression.includes('dataset.viewportMode')) shell.dataset.viewportMode = mode
      return result
    },
  }
  const physicalClick = async (_cdp: unknown, selector: string) => {
    if (shell.dataset.viewportMode !== mode) throw new Error('responsive component still has the previous media-query mode')
    if (width === 800 && navigationHost.isConnected) throw new Error('primary navigation covers target')
    if (width === 800 && root.querySelector('.adaptive-workspace-shell__backdrop')) throw new Error('workspace overlay covers target')
    if (selector !== '.adaptive-workspace-shell__toggle--left') throw new Error('unexpected workspace target')
    actions.push('toggle-left')
    setLeft(!root.querySelector('.adaptive-workspace-shell__panel--left'))
    return {}
  }
  const waitForCondition = async (_label: string, predicate: () => Promise<unknown>) => {
    const result = await predicate(); if (!result) throw new Error('actual preparation state did not settle'); return result
  }
  const context = vm.createContext({ width, cdp, physicalClick, waitForCondition, waitForDomState: runner.waitForDomState, navigateHash: async () => undefined,
    sendKey: async (_cdp: unknown, key: string) => { if (key !== 'Escape') throw new Error('unexpected key'); actions.push('Escape'); if (width === 800) setLeft(false) },
    closeResponsivePrimaryNavigation: runner.closeResponsivePrimaryNavigation,
  })
  try {
    const evidence = await new vm.Script(`(async () => { ${source.slice(start, end)} return leftReopenEvidence })()`).runInContext(context)
    const currentNavigation = root.querySelector<HTMLElement>('#app-primary-navigation')
    return { evidence, actions, leftOpen: !!root.querySelector('.adaptive-workspace-shell__panel--left'), primaryVisible: !!currentNavigation && currentNavigation.style.display !== 'none' }
  } finally { root.remove() }
}

describe('actual responsive acceptance interaction order', () => {
  it('waits for the component media-query mode, not only the emulated innerWidth', async () => {
    expect((await runActualViewportPreparation(1100, false, true)).evidence.pass).toBe(true)
  })
  it('does not wait for unrelated paint animation before geometry-safe input', async () => {
    const result = await runActualViewportPreparation(800, true)
    expect(result.evidence.pass).toBe(true)
  })
  it('closes the primary overlay before workspace input and leaves compact content unobstructed for wheel', async () => {
    const result = await runActualViewportPreparation(800)
    expect(result.actions).toEqual(['Escape', 'Escape', 'toggle-left', 'Escape'])
    expect(result.evidence).toMatchObject({ pass: true, modeWhenOpened: 'overlay', closedForMainScroll: true })
    expect(result.leftOpen).toBe(false)
    expect(result.primaryVisible).toBe(false)
  })

  it('preserves docked primary navigation and reopens the docked workspace panel', async () => {
    const result = await runActualViewportPreparation(1440)
    expect(result.actions).toEqual(['toggle-left', 'toggle-left'])
    expect(result.evidence.pass).toBe(true)
    expect(result.leftOpen).toBe(true)
    expect(result.primaryVisible).toBe(true)
  })
})
