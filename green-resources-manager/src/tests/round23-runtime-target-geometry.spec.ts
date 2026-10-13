// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number; x: number; y: number }
type PhysicalTargetEvidence = {
  exists: boolean
  ready: boolean
  x: number
  y: number
  viewport: boolean
  pointInViewport: boolean
  interactable: boolean
  clipSafe: boolean
  hitTarget: boolean
  visibleIntersection: { left: number; top: number; right: number; bottom: number; width: number; height: number } | null
}
type CdpClient = {
  evaluate: (expression: string) => Promise<unknown>
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
}
type BackdropFixtureOptions = {
  targetRect?: Rect
  clipRect?: Rect
  hit?: 'target' | 'foreign' | 'none'
  parentAttributes?: Array<[string, string]>
  pointerEvents?: string
}
type RunnerApi = {
  physicalClickByText: (
    cdp: CdpClient,
    text: string,
    label?: string,
    candidatesSelector?: string,
  ) => Promise<PhysicalTargetEvidence>
}

const runner = require('../../scripts/round23-resource-accept.cjs') as RunnerApi

function makeRect(left: number, top: number, right: number, bottom: number): Rect {
  return { left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top }
}

function createBackdropFixture(options: BackdropFixtureOptions = {}) {
  const originalHtml = document.body.innerHTML
  const originalElementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
  const originalWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')
  const originalHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
  document.body.innerHTML = '<div class="adaptive-workspace-shell__main" style="overflow: hidden"><button class="adaptive-workspace-shell__backdrop" aria-label="Close open panels"><span>close panels</span></button></div><div id="foreign-overlay"></div>'
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1100 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })

  const workspace = document.querySelector('.adaptive-workspace-shell__main') as HTMLElement
  const target = document.querySelector('[aria-label="Close open panels"]') as HTMLButtonElement
  const foreignOverlay = document.querySelector('#foreign-overlay') as HTMLElement
  const targetRect = options.targetRect || makeRect(0, 0, 1100, 900)
  const clipRect = options.clipRect || makeRect(0, 92.6667, 1100, 900)
  Object.defineProperty(workspace, 'getBoundingClientRect', { configurable: true, value: vi.fn(() => clipRect) })
  Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: vi.fn(() => targetRect) })
  Object.defineProperty(target, 'scrollIntoView', { configurable: true, value: vi.fn() })
  Object.defineProperty(foreignOverlay, 'getBoundingClientRect', { configurable: true, value: vi.fn(() => makeRect(0, 0, 1100, 900)) })
  if (options.pointerEvents) target.style.pointerEvents = options.pointerEvents
  for (const [name, value] of options.parentAttributes || []) workspace.setAttribute(name, value)

  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      if (options.hit === 'none') return null
      if (options.hit === 'foreign') return foreignOverlay
      const insideTarget = x >= targetRect.left && x <= targetRect.right && y >= targetRect.top && y <= targetRect.bottom
      const insideClip = x >= clipRect.left && x <= clipRect.right && y >= clipRect.top && y <= clipRect.bottom
      return insideTarget && insideClip && x >= 0 && x <= 1100 && y >= 0 && y <= 900 ? target : null
    },
  })

  const sent: Array<{ method: string; params?: Record<string, unknown> }> = []
  const cdp: CdpClient = {
    evaluate: async expression => window.eval(expression),
    send: async (method, params = {}) => { sent.push({ method, params }); return {} },
  }

  return {
    cdp,
    sent,
    cleanup: () => {
      document.body.innerHTML = originalHtml
      if (originalElementFromPoint) Object.defineProperty(document, 'elementFromPoint', originalElementFromPoint)
      else Reflect.deleteProperty(document, 'elementFromPoint')
      if (originalWidth) Object.defineProperty(window, 'innerWidth', originalWidth)
      else Reflect.deleteProperty(window, 'innerWidth')
      if (originalHeight) Object.defineProperty(window, 'innerHeight', originalHeight)
      else Reflect.deleteProperty(window, 'innerHeight')
    },
  }
}

describe('Round 23 physical target visible-intersection safety', () => {
  it('accepts the R9 full-viewport backdrop when its chosen point is inside the clipped visible intersection', async () => {
    const fixture = createBackdropFixture()
    try {
      const target = await runner.physicalClickByText(
        fixture.cdp,
        'Close open panels',
        'R9 backdrop geometry',
        '[aria-label="Close open panels"]',
      )

      expect(target).toMatchObject({
        exists: true,
        ready: true,
        x: 550,
        y: 450,
        pointInViewport: true,
        interactable: true,
        clipSafe: true,
        hitTarget: true,
      })
      expect(target.visibleIntersection).toMatchObject({ left: 0, top: 92.6667, right: 1100, bottom: 900 })
      expect(fixture.sent.filter(event => event.method === 'Input.dispatchMouseEvent').map(event => event.params?.type)).toEqual([
        'mouseMoved', 'mousePressed', 'mouseReleased',
      ])
    } finally {
      fixture.cleanup()
    }
  })

  const unsafeCases: Array<[string, BackdropFixtureOptions]> = [
    ['zero visible intersection', { clipRect: makeRect(0, 901, 1100, 1000), hit: 'none' as const }],
    ['off-viewport target point', { targetRect: makeRect(-300, 20, -100, 80), hit: 'none' as const }],
    ['foreign overlay hit', { targetRect: makeRect(100, 120, 300, 200), hit: 'foreign' as const }],
    ['pointer-events suppression', { targetRect: makeRect(100, 120, 300, 200), pointerEvents: 'none' }],
    ['hidden ancestor', { targetRect: makeRect(100, 120, 300, 200), parentAttributes: [['hidden', '']] }],
    ['aria-hidden ancestor', { targetRect: makeRect(100, 120, 300, 200), parentAttributes: [['aria-hidden', 'true']] }],
    ['inert ancestor', { targetRect: makeRect(100, 120, 300, 200), parentAttributes: [['inert', '']] }],
    ['aria-disabled ancestor', { targetRect: makeRect(100, 120, 300, 200), parentAttributes: [['aria-disabled', 'true']] }],
  ]

  it.each(unsafeCases)('refuses %s before physical input', async (_name, options) => {
    const fixture = createBackdropFixture(options)
    try {
      await expect(runner.physicalClickByText(
        fixture.cdp,
        'Close open panels',
        'controlled unsafe target',
        '[aria-label="Close open panels"]',
      )).rejects.toThrow(/not safely interactable|could not be scrolled into view/)
      expect(fixture.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
    } finally {
      fixture.cleanup()
    }
  })
})
