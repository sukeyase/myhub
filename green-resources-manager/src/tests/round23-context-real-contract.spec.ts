// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { compileString } from 'sass'
import { parse as parseCss } from 'postcss'
import { runInNewContext } from 'node:vm'

type PhysicalProbeResult = {
  exists: boolean
  ready: boolean
  x: number
  y: number
  clipSafe: boolean
  hitTarget: boolean
  visibleIntersection: { left: number; top: number; right: number; bottom: number; width: number; height: number }
}

type ControlledCdp = {
  evaluate: (expression: string) => Promise<unknown>
  send: (method: string, params: Record<string, unknown>) => Promise<void>
}

const runner = require('../../scripts/round23-resource-accept.cjs') as {
  createRecorder: (path: string) => {
    phase: (name: string) => { check: (id: string, detail: string, pass: boolean, evidence: object) => void }
    results: { phases: Array<{ checks: Array<{ pass: boolean; status: string }> }> }
  }
  buildFixtureDefinition: (path: string) => {
    byPage: Record<string, Array<{ id: string; resourceType: string }>>
    group: { pageId: string; members: Array<{ resourceType: string; resourceId: string }> }
  }
  ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR: string
  physicalProbeExpression: (selectorExpression: string, matcherExpression?: string) => string
  resolvePhysicalTarget: (
    cdp: ControlledCdp,
    probeExpression: string,
    scrollExpression: string | null,
    label: string,
  ) => Promise<PhysicalProbeResult>
  physicalClickByText: (
    cdp: ControlledCdp,
    text: string,
    label?: string,
    candidatesSelector?: string,
    clickableChildSelector?: string | null,
  ) => Promise<PhysicalProbeResult>
}
afterEach(() => {
  vi.restoreAllMocks()
})

function componentStyle(file: string, scope: string) {
  const source = readFileSync(resolve('src/components', file), 'utf8')
  const block = parse(source).descriptor.styles[0]
  const css = compileString(block.content).css
  const compiled = compileStyle({ source: css, filename: file, id: scope, scoped: true })
  expect(compiled.errors).toEqual([])
  return parseCss(compiled.code)
}

describe('real context and acceptance contracts', () => {
  it('probes and physically targets the final primary card label at the true scroll end', async () => {
    type Rect = { left: number; top: number; width: number; height: number; right: number; bottom: number }
    const makeRect = (left: number, top: number, width: number, height: number): Rect => ({
      left, top, width, height, right: left + width, bottom: top + height,
    })
    const fixtureRoot = document.createElement('div')
    fixtureRoot.innerHTML =
      '<section class="resource-content"><div class="resource-collection"><div class="resource-collection__items">' +
      '<div class="resource-collection__item"><article class="media-card media-card--resource-library" id="primary-earlier-card"><h3 class="media-title" id="primary-earlier-label">Earlier resource</h3></article></div>' +
      '<div class="resource-collection__item"><article class="media-card media-card--resource-library" id="primary-final-card"><button class="resource-launch-action" id="primary-launch" type="button">Launch</button><h3 class="media-title" id="primary-final-label">Final resource</h3></article></div>' +
      '</div></div></section>' +
      '<aside class="recommendation-rail"><article class="media-card recommendation-card" id="recommendation-decoy"><h3 class="media-title" id="recommendation-final-label">Final resource</h3></article></aside>' +
      '<div class="foreign-hit-cover" id="foreign-hit-cover"></div>'
    const scrollHost = fixtureRoot.querySelector<HTMLElement>('.resource-content')!
    const collection = fixtureRoot.querySelector<HTMLElement>('.resource-collection')!
    const items = fixtureRoot.querySelector<HTMLElement>('.resource-collection__items')!
    const itemElements = Array.from(fixtureRoot.querySelectorAll<HTMLElement>('.resource-collection__item'))
    const previousItem = itemElements[0]!
    const finalItem = itemElements[1]!
    const previousCard = fixtureRoot.querySelector<HTMLElement>('#primary-earlier-card')!
    const previousLabel = fixtureRoot.querySelector<HTMLElement>('#primary-earlier-label')!
    const finalCard = fixtureRoot.querySelector<HTMLElement>('#primary-final-card')!
    const finalLabel = fixtureRoot.querySelector<HTMLElement>('#primary-final-label')!
    const launchButton = fixtureRoot.querySelector<HTMLElement>('#primary-launch')!
    const recommendation = fixtureRoot.querySelector<HTMLElement>('.recommendation-rail')!
    const recommendationCard = fixtureRoot.querySelector<HTMLElement>('#recommendation-decoy')!
    const recommendationLabel = fixtureRoot.querySelector<HTMLElement>('#recommendation-final-label')!
    const obstruction = fixtureRoot.querySelector<HTMLElement>('#foreign-hit-cover')!
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const hostRect = makeRect(
      Math.floor(viewportWidth * 0.04),
      Math.floor(viewportHeight * 0.04),
      Math.floor(viewportWidth * 0.86),
      Math.floor(viewportHeight * 0.82),
    )
    const cardRect = makeRect(hostRect.left + 24, hostRect.bottom - 1200, hostRect.width - 48, 1200)
    let finalLabelRect = makeRect(hostRect.left + 44, hostRect.bottom - 52, 180, 32)
    const launchRect = makeRect(hostRect.right - 112, hostRect.bottom - 170, 80, 32)
    const previousCardRect = makeRect(cardRect.left, cardRect.top - 1400, cardRect.width, 1000)
    const previousLabelRect = makeRect(previousCardRect.left + 20, previousCardRect.top + 80, 180, 32)
    const recommendationRect = makeRect(hostRect.left + 60, hostRect.top + 20, 180, 28)
    let obstructionEnabled = false
    let scrollRequests = 0
    const restorers: Array<() => void> = []
    const probeResults: PhysicalProbeResult[] = []
    const sent: Array<{ method: string; type: string; x: number; y: number; hitId: string | null }> = []
    const targetName = 'Final resource'
    const cardSelector = runner.ROUND23_PRIMARY_RESOURCE_CARD_SELECTOR
    const containsPoint = (rect: Rect, x: number, y: number): boolean =>
      x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom
    const rememberAndPatch = (target: object, key: PropertyKey, descriptor: PropertyDescriptor): void => {
      const original = Object.getOwnPropertyDescriptor(target, key)
      Object.defineProperty(target, key, { ...descriptor, configurable: true })
      restorers.push(() => {
        if (original) Object.defineProperty(target, key, original)
        else Reflect.deleteProperty(target, key)
      })
    }
    const patchRect = (element: Element, rect: () => Rect): void => {
      rememberAndPatch(element, 'getBoundingClientRect', {
        value: () => {
          const value = rect()
          return new DOMRect(value.left, value.top, value.width, value.height)
        },
      })
    }
    document.body.append(fixtureRoot)
    let testFailed = false
    let testFailure: unknown
    try {
      scrollHost.style.overflow = 'auto'
      obstruction.style.position = 'fixed'
      obstruction.style.pointerEvents = 'auto'
      obstruction.setAttribute('aria-hidden', 'true')
      const scrollHeight = hostRect.height + 1800
      const scrollTop = 1800
      rememberAndPatch(scrollHost, 'scrollHeight', { value: scrollHeight, writable: true, enumerable: true })
      rememberAndPatch(scrollHost, 'clientHeight', { value: hostRect.height, writable: true, enumerable: true })
      rememberAndPatch(scrollHost, 'scrollTop', { value: scrollTop, writable: true, enumerable: true })
      patchRect(scrollHost, () => hostRect)
      patchRect(collection, () => hostRect)
      patchRect(items, () => hostRect)
      patchRect(previousItem, () => previousCardRect)
      patchRect(previousCard, () => previousCardRect)
      patchRect(previousLabel, () => previousLabelRect)
      patchRect(finalItem, () => cardRect)
      patchRect(finalCard, () => cardRect)
      patchRect(finalLabel, () => finalLabelRect)
      patchRect(launchButton, () => launchRect)
      patchRect(recommendation, () => recommendationRect)
      patchRect(recommendationCard, () => recommendationRect)
      patchRect(recommendationLabel, () => recommendationRect)
      patchRect(obstruction, () => finalLabelRect)
      rememberAndPatch(finalLabel, 'scrollIntoView', {
        value: () => {
          scrollRequests += 1
        },
      })
      rememberAndPatch(document, 'elementFromPoint', {
        value: (x: number, y: number): Element | null => {
          if (obstructionEnabled && containsPoint(finalLabelRect, x, y)) return obstruction
          if (!containsPoint(hostRect, x, y)) return null
          if (containsPoint(launchRect, x, y)) return launchButton
          if (containsPoint(finalLabelRect, x, y)) return finalLabel
          if (containsPoint(recommendationRect, x, y)) return recommendationLabel
          if (containsPoint(previousLabelRect, x, y)) return previousLabel
          return null
        },
      })

      const cdp: ControlledCdp = {
        evaluate: async (expression: string): Promise<unknown> => {
          const result: unknown = runInNewContext(expression, {
            document,
            window,
            getComputedStyle: (element: Element) => window.getComputedStyle(element),
          })
          if (typeof result === 'object' && result !== null && 'ready' in result) {
            probeResults.push(result as PhysicalProbeResult)
          }
          return result
        },
        send: async (method: string, params: Record<string, unknown>): Promise<void> => {
          const hit = document.elementFromPoint(Number(params.x), Number(params.y))
          sent.push({
            method,
            type: String(params.type),
            x: Number(params.x),
            y: Number(params.y),
            hitId: hit?.id || null,
          })
        },
      }

      expect(scrollHost.scrollTop + scrollHost.clientHeight).toBe(scrollHost.scrollHeight)
      expect(finalCard.getBoundingClientRect().height).toBeGreaterThan(900)
      expect(hostRect.right).toBeLessThan(viewportWidth)
      expect(hostRect.bottom).toBeLessThan(viewportHeight)
      expect(document.querySelectorAll(cardSelector)).toHaveLength(2)
      expect(Array.from(fixtureRoot.querySelectorAll('.media-title')).filter(label => label.textContent?.trim() === targetName)).toHaveLength(2)

      const targetExpression =
        'Array.from(document.querySelectorAll(' + JSON.stringify(cardSelector) + '))' +
        '.map(card => card.querySelector(".media-title"))' +
        '.find(label => label?.textContent?.trim() === ' + JSON.stringify(targetName) + ')'
      const probeExpression = runner.physicalProbeExpression(targetExpression)
      const directProbe = await runner.resolvePhysicalTarget(cdp, probeExpression, null, 'final primary card title')
      expect(directProbe).toMatchObject({ exists: true, ready: true, clipSafe: true, hitTarget: true })

      const clickProbe = await runner.physicalClickByText(
        cdp,
        targetName,
        'final primary card title',
        cardSelector,
        '.media-title',
      )
      expect(clickProbe).toMatchObject({ exists: true, ready: true, clipSafe: true, hitTarget: true })
      expect(containsPoint(finalLabelRect, clickProbe.x, clickProbe.y)).toBe(true)
      expect(containsPoint(launchRect, clickProbe.x, clickProbe.y)).toBe(false)
      expect(containsPoint(recommendationRect, clickProbe.x, clickProbe.y)).toBe(false)
      expect(sent.map(event => [event.method, event.type, event.hitId])).toEqual([
        ['Input.dispatchMouseEvent', 'mouseMoved', 'primary-final-label'],
        ['Input.dispatchMouseEvent', 'mousePressed', 'primary-final-label'],
        ['Input.dispatchMouseEvent', 'mouseReleased', 'primary-final-label'],
      ])
      expect(sent.every(event => event.x === clickProbe.x && event.y === clickProbe.y)).toBe(true)

      sent.length = 0
      scrollRequests = 0
      finalLabelRect = makeRect(hostRect.left + 44, hostRect.top - 40, 180, 32)
      await expect(
        runner.physicalClickByText(cdp, targetName, 'clipped final primary title', cardSelector, '.media-title'),
      ).rejects.toThrow('physical target is not safely interactable')
      expect(sent).toEqual([])
      expect(scrollRequests).toBe(1)
      expect(probeResults.slice(-2).map(probe => [probe.ready, probe.clipSafe])).toEqual([
        [false, false],
        [false, false],
      ])

      sent.length = 0
      scrollRequests = 0
      finalLabelRect = makeRect(hostRect.left + 44, hostRect.bottom - 52, 180, 32)
      obstructionEnabled = true
      await expect(
        runner.physicalClickByText(cdp, targetName, 'obstructed final primary title', cardSelector, '.media-title'),
      ).rejects.toThrow('physical target is not safely interactable')
      expect(sent).toEqual([])
      expect(scrollRequests).toBe(1)
      expect(probeResults.slice(-2).map(probe => [probe.ready, probe.clipSafe, probe.hitTarget])).toEqual([
        [false, true, false],
        [false, true, false],
      ])
    } catch (error) {
      testFailed = true
      testFailure = error
    }

    const cleanupFailures: unknown[] = []
    for (const restore of restorers.reverse()) {
      try {
        restore()
      } catch (error) {
        cleanupFailures.push(error)
      }
    }
    try {
      if (fixtureRoot.parentNode) fixtureRoot.remove()
    } catch (error) {
      cleanupFailures.push(error)
    }
    const formatFailure = (failure: unknown): string =>
      failure instanceof Error ? failure.stack || failure.message : String(failure)
    const failureDetails: string[] = []
    if (testFailed) {
      failureDetails.push('Primary case-1 assertion/evaluation failure:\n' + formatFailure(testFailure))
    }
    cleanupFailures.forEach((failure, index) => {
      failureDetails.push('Fixture cleanup failure ' + (index + 1) + ':\n' + formatFailure(failure))
    })
    if (failureDetails.length > 0) throw new Error(failureDetails.join('\n'))
  })

  it('checks the bounded scrolling host and visible detail probe, not the entire long scroll content', () => {
    const source = readFileSync('scripts/round23-resource-accept.cjs', 'utf8')
    const start = source.indexOf('    const panelVisible =', source.indexOf('for (const width of [800, 1100, 1440])'))
    const end = source.indexOf('     keyboard.check(', start)
    expect(start).toBeGreaterThan(0)
    const host = { x: 430, y: 64, w: 352, h: 828, right: 782, bottom: 892, display: 'block', visibility: 'visible' }
    const geometry = { width: 800, panel: { ...host, h: 2600, bottom: 2664 }, panelHost: host, detailProbe: { ...host, x: 450, y: 400, w: 120, h: 20, right: 570, bottom: 420 }, clipping: [{ rect: host }], leftMode: null, rightMode: 'overlay', mask: host, countText: '' }
    const evaluate = () => runInNewContext(`(() => { ${source.slice(start, end)} return { panelWithinViewport, detailProbeVisible, clippingSafe } })()`, { geometry, width: 800, leftReopenEvidence: { modeWhenOpened: 'overlay' } })
    expect(evaluate()).toEqual({ panelWithinViewport: true, detailProbeVisible: true, clippingSafe: true })
    geometry.detailProbe.bottom = 930
    expect(evaluate()).toMatchObject({ detailProbeVisible: false, clippingSafe: false })
  })

  it('keeps compiled embedded styles scoped and standalone modal positioning fixed', () => {
    const modal = componentStyle('DetailPanel.vue', 'data-v-detail')
    const embedded = componentStyle('resource-library/ResourceLibraryContextContent.vue', 'data-v-context')
    const properties = (css: ReturnType<typeof parseCss>, selector: string) => {
      const values: Record<string, string> = {}
      css.walkRules(selector, rule => { rule.walkDecls(declaration => { values[declaration.prop] = declaration.value }) })
      return values
    }
    expect(properties(modal, '.detail-overlay[data-v-detail]').position).toBe('fixed')
    expect(properties(embedded, '.resource-library-context[data-v-context] .detail-overlay')).toMatchObject({ position: 'static', 'z-index': 'auto' })
    expect(properties(embedded, '.resource-library-context[data-v-context] .detail-content')['max-height']).toBe('none')
    expect(properties(embedded, '.resource-library-context[data-v-context] .detail-body')['flex-direction']).toBe('column')
    embedded.walkRules(rule => {
      if (rule.selector.includes('.detail-')) expect(rule.selector.startsWith('.resource-library-context[data-v-context] ')).toBe(true)
    })
  })

  it('rejects business statuses as acceptance statuses without appending a malformed check', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const recorder = runner.createRecorder(resolve(tmpdir(), 'grm-recorder-no-io'))
    const phase = recorder.phase('context-detail-availability')
    expect(() => phase.check('availability-available', 'observed status', false, { status: 'probing' })).toThrow('invalid acceptance status')
    expect(recorder.results.phases[0].checks).toEqual([])
    phase.check('availability-available', 'observed status', false, { availabilityStatus: 'probing' })
    phase.check('availability-offline', 'observed status', true, { availabilityStatus: 'drive-offline' })
    expect(recorder.results.phases[0].checks.map(check => [check.pass, check.status])).toEqual([[false, 'FAIL'], [true, 'PASS']])
  })

  it('uses currently supported group identities backed by exact same-page resources', () => {
    const root = mkdtempSync(resolve(tmpdir(), 'grm-context-contract-'))
    try {
      const fixture = runner.buildFixtureDefinition(root)
      expect(fixture.group.members).toHaveLength(2)
      const supported = new Set(['video', 'singleImage', 'manga', 'audio', 'other'])
      const rows = fixture.byPage[fixture.group.pageId]
      for (const member of fixture.group.members) {
        expect(supported.has(member.resourceType)).toBe(true)
        const exact = rows.filter(row => row.id === member.resourceId)
        expect(exact).toHaveLength(1)
        expect(exact[0].resourceType === member.resourceType || (exact[0].resourceType === 'movie' && member.resourceType === 'video')).toBe(true)
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
