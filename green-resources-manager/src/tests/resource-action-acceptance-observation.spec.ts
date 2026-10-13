import { afterEach, describe, expect, it, vi } from 'vitest'
import { reportResourceActionForAcceptance } from '../utils/resourceActionAcceptanceObservation'

const attribute = 'data-grm-action-observer-token'
const token = '10000000-0000-4000-8000-000000000001'
const identity = { resourceId: 'game-1', resourceType: 'game', name: 'Fixture game' }
const result = { ok: false, code: 'CANCELLED' } as const
const originalAttribute = document.documentElement.getAttribute(attribute)

afterEach(() => {
  if (originalAttribute === null) document.documentElement.removeAttribute(attribute)
  else document.documentElement.setAttribute(attribute, originalAttribute)
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('resource action acceptance observation', () => {
  it.each(['absent', 'invalid', 'production'] as const)('is inert when observation is %s', mode => {
    document.documentElement.removeAttribute(attribute)
    if (mode !== 'absent') document.documentElement.setAttribute(attribute, mode === 'invalid' ? 'invalid-owner' : token)
    if (mode === 'production') vi.stubEnv('DEV', false)
    const dispatch = vi.spyOn(document, 'dispatchEvent')
    reportResourceActionForAcceptance(identity, result)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('projects only the exact identity and immutable completion, with no paths or mutation', () => {
    document.documentElement.setAttribute(attribute, token)
    const dispatch = vi.spyOn(document, 'dispatchEvent').mockImplementation(() => true)
    const extendedIdentity = { ...identity, resourcePath: 'private-path' }
    const extendedResult = { ...result, resolvedPath: 'runtime-path' }
    reportResourceActionForAcceptance(extendedIdentity, extendedResult)
    expect(dispatch).toHaveBeenCalledTimes(1)
    const event = dispatch.mock.calls[0]?.[0]
    expect(event).toBeInstanceOf(CustomEvent)
    if (!(event instanceof CustomEvent)) throw new Error('missing observation event')
    expect(event.detail).toEqual({ token, ...identity, result })
    expect(Object.isFrozen(event.detail)).toBe(true)
    expect(Object.isFrozen(event.detail.result)).toBe(true)
    expect(result).toEqual({ ok: false, code: 'CANCELLED' })
  })

  it('rejects missing identity and isolates observation errors', () => {
    document.documentElement.setAttribute(attribute, token)
    const dispatch = vi.spyOn(document, 'dispatchEvent').mockImplementation(() => { throw new Error('observer failed') })
    reportResourceActionForAcceptance({ ...identity, resourceId: null }, result)
    expect(dispatch).not.toHaveBeenCalled()
    expect(() => reportResourceActionForAcceptance(identity, result)).not.toThrow()
    expect(dispatch).toHaveBeenCalledTimes(1)
  })
})
