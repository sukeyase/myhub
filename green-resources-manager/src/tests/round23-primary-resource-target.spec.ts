// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'

type Input = { type: string; x: number; y: number }
type Rect = { left: number; top: number; right: number; bottom: number }
type Cdp = {
  evaluate: (expression: string) => Promise<unknown>
  send: (method: string, input: Input) => Promise<object>
}
type PhysicalResult = {
  exists: boolean
  ready: boolean
  x: number
  y: number
  viewport: boolean
  pointInViewport: boolean
  pointInVisibleIntersection: boolean
  visibleIntersection: { left: number; top: number; right: number; bottom: number; width: number; height: number }
  interactable: boolean
  clipSafe: boolean
  hitTarget: boolean
  hitTag: string | null
  hitClassName: string
}
type FixtureOptions = {
  cardRect?: DOMRect
  titleRect?: DOMRect
  launchRect?: DOMRect
  clipRect?: DOMRect
  overlayRect?: DOMRect
}
const runner = require('../../scripts/round23-resource-accept.cjs') as {
  ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR: string
  physicalClickByText: (cdp: Cdp, name: string, label: string, selector: string, clickableChildSelector?: string) => Promise<PhysicalResult>
}

const ownedFixtureCleanup = new Set<() => void>()

function fixture(primaryCount: number, options: FixtureOptions = {}) {
  const ownedOverrides: Array<{ target: object; key: string; descriptor?: PropertyDescriptor }> = []
  const scrollCalls: string[] = []
  const sent: Array<{ method: string; input: Input }> = []
  const host = document.createElement('div')
  const cleanup = () => {
    ownedFixtureCleanup.delete(cleanup)
    for (const override of [...ownedOverrides].reverse()) {
      if (override.descriptor) Object.defineProperty(override.target, override.key, override.descriptor)
      else Reflect.deleteProperty(override.target, override.key)
    }
    host.remove()
  }
  ownedFixtureCleanup.add(cleanup)
  const override = (target: object, key: string, value: unknown) => {
    ownedOverrides.push({ target, key, descriptor: Object.getOwnPropertyDescriptor(target, key) })
    Object.defineProperty(target, key, { configurable: true, writable: true, value })
  }
  const contains = (rect: Rect, x: number, y: number) => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom

  override(window, 'innerWidth', 1024)
  override(window, 'innerHeight', 768)
  host.innerHTML = `<div class="resource-content"><section class="resource-collection"><div class="resource-collection__items">
    ${Array.from({ length: primaryCount }, (_, i) => `<div class="resource-collection__item"><div id="primary-${i}" class="media-card media-card--resource-library"><span class="media-title">Same resource</span></div></div>`).join('')}
    <div class="resource-collection__item"><div class="folder-tree-children"><div class="media-card media-card--resource-library"><span class="media-title">Same resource</span></div></div></div>
  </div></section></div><div class="outside-copy"><div class="media-card media-card--resource-library"><span class="media-title">Same resource</span></div></div>`
  document.body.append(host)

  const primary = host.querySelector<HTMLElement>('#primary-0')
  const title = primary?.querySelector<HTMLElement>('.media-title')
  const content = host.querySelector<HTMLElement>('.resource-content')
  let launch: HTMLButtonElement | null = null
  let overlay: HTMLElement | null = null
  if (primary) {
    const cardRect = options.cardRect || new DOMRect(20, 20, 100, 60)
    override(primary, 'getBoundingClientRect', () => cardRect)
    override(primary, 'scrollIntoView', () => { scrollCalls.push('card') })
  }
  if (title && options.titleRect) {
    const titleRect = options.titleRect
    override(title, 'getBoundingClientRect', () => titleRect)
    override(title, 'scrollIntoView', () => { scrollCalls.push('title') })
  } else if (title) {
    override(title, 'scrollIntoView', () => { scrollCalls.push('title') })
  }
  if (primary && options.launchRect) {
    launch = document.createElement('button')
    launch.type = 'button'
    launch.className = 'media-card__launch'
    primary.append(launch)
    const launchRect = options.launchRect
    override(launch, 'getBoundingClientRect', () => launchRect)
  }
  if (content && options.clipRect) {
    content.style.overflow = 'hidden'
    const clipRect = options.clipRect
    override(content, 'getBoundingClientRect', () => clipRect)
  }
  if (options.overlayRect) {
    overlay = document.createElement('div')
    overlay.className = 'foreign-overlay'
    host.append(overlay)
    const overlayRect = options.overlayRect
    override(overlay, 'getBoundingClientRect', () => overlayRect)
  }
  override(document, 'elementFromPoint', (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return null
    if (overlay && contains(overlay.getBoundingClientRect(), x, y)) return overlay
    if (options.clipRect && content && !contains(content.getBoundingClientRect(), x, y)) return null
    if (launch && contains(launch.getBoundingClientRect(), x, y)) return launch
    if (title && options.titleRect && contains(title.getBoundingClientRect(), x, y)) return title
    if (primary && contains(primary.getBoundingClientRect(), x, y)) return primary
    return null
  })

  return {
    scrollCalls,
    cdp: {
      evaluate: async expression => new Function('document', 'window', 'getComputedStyle', `return (${expression})`)(document, window, getComputedStyle),
      send: async (method: string, input: Input) => { sent.push({ method, input }); return {} },
    } satisfies Cdp,
    sent,
    cleanup,
  }
}

afterEach(() => {
  for (const cleanup of [...ownedFixtureCleanup]) cleanup()
})

describe('actual primary resource click scope', () => {
  it('clicks the detail title instead of the launch button at the card center', async () => {
    const { cdp, sent } = fixture(1, {
      cardRect: new DOMRect(20, 20, 100, 100),
      titleRect: new DOMRect(20, 72, 100, 26),
      launchRect: new DOMRect(60, 60, 20, 20),
    })
    const target = await runner.physicalClickByText(cdp, 'Same resource', 'detail title', runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
    expect(target).toMatchObject({ x: 70, y: 85, hitTarget: true, hitClassName: 'media-title' })
    expect(sent).toHaveLength(3)
    expect(sent.every(entry => entry.input.x === 70 && entry.input.y === 85)).toBe(true)
  })

  it('clicks an oversized card at its visible intersection and keeps title input on the title', async () => {
    const { cdp, sent } = fixture(1, {
      cardRect: new DOMRect(20, 20, 100, 2000),
      titleRect: new DOMRect(20, 72, 100, 26),
      launchRect: new DOMRect(98, 380, 18, 32),
    })
    const cardTarget = await runner.physicalClickByText(cdp, 'Same resource', 'whole card', runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR)
    expect(cardTarget).toMatchObject({
      exists: true,
      ready: true,
      x: 70,
      y: 394,
      viewport: false,
      pointInViewport: true,
      pointInVisibleIntersection: true,
      clipSafe: true,
      hitTarget: true,
      hitClassName: 'media-card media-card--resource-library',
    })
    expect(cardTarget.visibleIntersection).toEqual({ left: 20, top: 20, right: 120, bottom: 768, width: 100, height: 748 })
    expect(sent.map(entry => entry.input.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    expect(sent.every(entry => entry.input.x === 70 && entry.input.y === 394)).toBe(true)

    sent.length = 0
    const titleTarget = await runner.physicalClickByText(cdp, 'Same resource', 'detail title', runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')
    expect(titleTarget).toMatchObject({ x: 70, y: 85, pointInViewport: true, pointInVisibleIntersection: true, hitTarget: true, hitClassName: 'media-title' })
    expect(sent.map(entry => entry.input.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    expect(sent.every(entry => entry.input.x === 70 && entry.input.y === 85)).toBe(true)
  })

  it('refuses a primary card with an empty visible intersection before input', async () => {
    const { cdp, sent } = fixture(1, {
      cardRect: new DOMRect(20, 20, 100, 2000),
      clipRect: new DOMRect(0, 2100, 800, 100),
    })
    await expect(runner.physicalClickByText(cdp, 'Same resource', 'clipped whole card', runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR)).rejects.toThrow('not safely interactable')
    expect(sent).toEqual([])
  })

  it('refuses a covered detail title without falling back to another card region', async () => {
    const { cdp, sent } = fixture(1, {
      cardRect: new DOMRect(20, 20, 100, 2000),
      titleRect: new DOMRect(20, 72, 100, 26),
      overlayRect: new DOMRect(20, 72, 100, 26),
    })
    await expect(runner.physicalClickByText(cdp, 'Same resource', 'covered detail title', runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')).rejects.toThrow('not safely interactable')
    expect(sent).toEqual([])
  })

  it('refuses a title outside the viewport when the owned fixture cannot scroll it back', async () => {
    const { cdp, sent, scrollCalls } = fixture(1, {
      cardRect: new DOMRect(20, 20, 100, 2000),
      titleRect: new DOMRect(20, 900, 100, 26),
    })
    await expect(runner.physicalClickByText(cdp, 'Same resource', 'offscreen detail title', runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')).rejects.toThrow('not safely interactable')
    expect(scrollCalls).toEqual(['title'])
    expect(sent).toEqual([])
  })

  it('does not fall back to the action area when the requested detail title is missing', async () => {
    const { cdp, sent } = fixture(1)
    const primary = document.getElementById('primary-0')!
    primary.setAttribute('aria-label', 'Same resource')
    primary.querySelector('.media-title')!.remove()
    await expect(runner.physicalClickByText(cdp, 'Same resource', 'detail title', runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR, '.media-title')).rejects.toThrow('physical target missing')
    expect(sent).toEqual([])
  })

  it('targets the primary list without treating nested and outside copies as ambiguity', async () => {
    const { cdp, sent } = fixture(1)
    await runner.physicalClickByText(cdp, 'Same resource', 'primary card', runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR)
    expect(sent.map(entry => entry.input.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    expect(sent.every(entry => entry.method === 'Input.dispatchMouseEvent' && entry.input.x === 70 && entry.input.y === 50)).toBe(true)
  })

  it('still rejects two exact-name cards inside the selected primary scope without input', async () => {
    const { cdp, sent } = fixture(2)
    await expect(runner.physicalClickByText(cdp, 'Same resource', 'primary card', runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR)).rejects.toThrow('exactMatches=2')
    expect(sent).toEqual([])
  })

  it('does not fall back to a nested or outside card when the primary card is missing', async () => {
    const { cdp, sent } = fixture(0)
    await expect(runner.physicalClickByText(cdp, 'Same resource', 'primary card', runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR)).rejects.toThrow('exactMatches=0')
    expect(sent).toEqual([])
  })
})
