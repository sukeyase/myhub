import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveResourceAvailability } from '../services/ResourceAvailabilityService'
import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'

const binding = {
  version: 1 as const,
  stableId: '11111111-2222-3333-4444-555555555555',
  identitySource: 'volume-guid' as const,
  identityReliable: true,
  relativePath: 'Games/game.exe',
  entryKind: 'file' as const,
  originalDriveLetter: 'D:',
  volumeLabelHint: 'Fixture',
  createdAt: '2026-12-07T00:00:00.000Z',
  updatedAt: '2026-12-07T00:00:00.000Z',
}

function installResolver() {
  const resolveResourcePath = vi.fn().mockResolvedValue({
    success: true,
    status: 'AVAILABLE',
    resolvedPath: 'D:\\Games\\game.exe',
  })
  ;(window as any).electronAPI = { resolveResourcePath }
  return resolveResourcePath
}

afterEach(() => {
  ;(window as any).electronAPI = undefined
  vi.restoreAllMocks()
})

describe('fresh storage snapshot routing', () => {
  it('keeps ordinary availability on the three-argument cached path', async () => {
    const resolveResourcePath = installResolver()

    await resolveResourceAvailability(binding, 'D:\\Games\\game.exe', false)

    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(resolveResourcePath).toHaveBeenCalledWith(binding, 'D:\\Games\\game.exe', false)
  })

  it('forwards an explicit fresh snapshot request through the existing IPC method', async () => {
    const resolveResourcePath = installResolver()

    await resolveResourceAvailability(binding, 'D:\\Games\\game.exe', false, true)

    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(resolveResourcePath).toHaveBeenCalledWith(binding, 'D:\\Games\\game.exe', false, true)
  })

  it('uses fresh resolution for a guarded bound action and cached resolution for an unbound action', async () => {
    const resolveResourcePath = installResolver()
    const action = vi.fn(async () => {})
    const boundResource = {
      id: { value: 'game-1' },
      name: { value: 'Game' },
      resourceType: { value: 'game' },
      resourcePath: { value: 'D:\\Games\\game.exe' },
      storageBinding: { value: binding },
    }

    await executeGuardedResourceAction(boundResource, 'game', action)
    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(resolveResourcePath).toHaveBeenCalledWith(
      { ...binding }, 'D:\\Games\\game.exe', false, true,
    )

    resolveResourcePath.mockClear()
    const unboundResource = { ...boundResource, storageBinding: { value: null } }
    await executeGuardedResourceAction(unboundResource, 'game', action)
    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(resolveResourcePath).toHaveBeenCalledWith(null, 'D:\\Games\\game.exe', false)
  })
})
