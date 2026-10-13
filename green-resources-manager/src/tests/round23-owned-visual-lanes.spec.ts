import { describe, expect, it } from 'vitest'

const runner = require('../../../deepseek-tasks/results/23-owned-motion-lanes.cjs')

function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    rect: { x: 0, y: 0, width: 800, height: 900, right: 800, bottom: 900 },
    clientWidth: 800,
    scrollWidth: 800,
    display: 'block',
    visibility: 'visible',
    contentVisibility: 'visible',
    opacity: 1,
    clientRects: 1,
    ...overrides,
  }
}

function validGeometry(overrides: Record<string, unknown> = {}) {
  return {
    width: 800,
    routeState: '#/resource-library',
    resourceCardCount: 1,
    main: snapshot(),
    page: snapshot(),
    resourceRoute: snapshot(),
    document: snapshot(),
    body: snapshot(),
    resourceCard: { ...snapshot(), resourceId: 'game-r23-00', name: 'Round23 resource' },
    horizontalOverflow: { main: false, page: false, route: false, document: false, body: false },
    ...overrides,
  }
}

describe('owned default-D visual lane guards', () => {
  it('requires visible positive geometry for every required container and the first real card', () => {
    expect(runner.validateResourceGeometry(validGeometry())).toBe(true)
    expect(runner.validateResourceGeometry(validGeometry({ main: snapshot({ display: 'none' }) }))).toBe(false)
    expect(runner.validateResourceGeometry(validGeometry({ resourceRoute: snapshot({ rect: { x: 0, y: 0, width: 0, height: 900 } }) }))).toBe(false)
    expect(runner.validateResourceGeometry(validGeometry({ resourceCard: { ...snapshot({ rect: { x: 0, y: 0, width: 800, height: 0 } }), resourceId: 'game-r23-00', name: 'Round23 resource' } }))).toBe(false)
  })

  it('requires a populated resource card rather than only a positive card count', () => {
    expect(runner.validateResourceGeometry(validGeometry({ resourceCardCount: 1, resourceCard: { ...snapshot(), resourceId: '', name: '' } }))).toBe(false)
  })

  it('rejects the 800px offscreen-container counterexample even when internal overflow is false', () => {
    const offscreen = snapshot({ rect: { x: 900, y: 0, width: 800, height: 900, right: 1700, bottom: 900 } })
    expect(runner.validateResourceGeometry(validGeometry({ main: offscreen, page: offscreen, resourceRoute: offscreen, document: offscreen }))).toBe(false)
  })

  it('restores and verifies the original 1440x900 entry viewport before hand-back', async () => {
    const calls: Array<{ method: string; params: unknown }> = []
    const info: Array<{ name: string; value: unknown }> = []
    const cdp = {
      send: async (method: string, params: unknown) => { calls.push({ method, params }); return {} },
      evaluate: async () => ({ width: 1440, height: 900 }),
    }
    const phase = { info: (name: string, value: unknown) => info.push({ name, value }) }
    await expect(runner.restoreEntryViewport(cdp, phase)).resolves.toMatchObject({ width: 1440, height: 900 })
    expect(calls).toEqual([{ method: 'Emulation.setDeviceMetricsOverride', params: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false } }])
    expect(info).toHaveLength(1)
    expect(info[0]).toMatchObject({ name: 'defaultDEntryViewportRestored', value: { verified: true } })
  })

  it('fails closed when viewport restoration readback is not 1440x900', async () => {
    const cdp = {
      send: async () => ({}),
      evaluate: async () => ({ width: 800, height: 900 }),
    }
    await expect(runner.restoreEntryViewport(cdp, { info: () => undefined })).rejects.toThrow('default D entry viewport restore failed')
  })
})
