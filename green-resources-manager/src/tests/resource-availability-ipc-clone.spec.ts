import { afterEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { deserialize, serialize } from 'node:v8'
import { resolveResourceAvailability } from '../services/ResourceAvailabilityService'
import type { StorageBinding } from '../types/storageBinding'

afterEach(() => { vi.unstubAllGlobals() })
const binding = (): StorageBinding => ({ version: 1, stableId: 'owned-offline-volume', identitySource: 'volume-guid', identityReliable: true, relativePath: 'games/item.exe', entryKind: 'file', originalDriveLetter: 'Z:', volumeLabelHint: 'Owned fixture', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' })

describe('actual availability service IPC serialization boundary', () => {
  it('sends a clonable snapshot of a Vue reactive binding without changing identity', async () => {
    const model = reactive(binding())
    const expected = binding()
    let received: StorageBinding | null = null
    const resolveResourcePath = vi.fn(async (input: StorageBinding) => {
      received = deserialize(serialize(input))
      return { success: true, status: 'DRIVE_NOT_CONNECTED', binding: received }
    })
    vi.stubGlobal('electronAPI', { resolveResourcePath })
    await expect(resolveResourceAvailability(model, 'Z:/games/item.exe', false)).resolves.toMatchObject({ status: 'DRIVE_NOT_CONNECTED' })
    expect(received).toEqual(expected)
    expect(resolveResourcePath.mock.calls[0][0]).not.toBe(model)
    model.relativePath = 'games/later.exe'
    expect(received?.relativePath).toBe('games/item.exe')
    expect(resolveResourcePath.mock.calls[0].slice(1)).toEqual(['Z:/games/item.exe', false])
  })

  it('preserves the null binding and original failure result', async () => {
    const failure = { success: false, error: { code: 'INVALID_BINDING', message: 'invalid' } }
    const resolveResourcePath = vi.fn(async () => failure)
    vi.stubGlobal('electronAPI', { resolveResourcePath })
    expect(await resolveResourceAvailability(null)).toBe(failure)
    expect(resolveResourcePath).toHaveBeenCalledExactlyOnceWith(null, undefined, false)
  })
})
