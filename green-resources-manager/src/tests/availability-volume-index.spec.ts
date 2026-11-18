import { describe, expect, it, vi } from 'vitest'
import path from 'node:path'

const { createAvailabilityResolver, createAsyncAvailabilityResolver, classifyEntity } = require('../../electron/services/availability-resolver')

const volume = (stableId: string, drive: string, isReady = true) => ({ stableId, driveLetters: [drive], isReady, busType: 'SATA' })
const entity = (stableId: unknown, extra = {}) => ({
  resourcePath: 'D:\\file.exe',
  storageBinding: { version: 1, stableId, relativePath: 'file.exe', identitySource: 'volume-guid', identityReliable: true, ...extra },
})

for (const mode of ['sync', 'async']) {
  describe(`${mode} batch-local volume lookup`, () => {
    function resolver(listVolumes: any) {
      const paths: string[] = []
      const service = mode === 'sync'
        ? createAvailabilityResolver({ listVolumes, pathApi: path.win32, fsApi: { existsSync: (p: string) => { paths.push(p); return true } } })
        : createAsyncAvailabilityResolver({ listVolumes, pathApi: path.win32, fsPromisesApi: { access: async (p: string) => { paths.push(p) } } })
      return { paths, run: (entities: any[]) => mode === 'sync' ? service.resolveAvailabilityBatch(entities) : service.resolveAvailabilityBatchAsync(entities) }
    }

    it('preserves duplicate IDs, first-ready order, serial ambiguity and per-entity checks', async () => {
      const volumes = [volume('same', 'D:', false), volume('same', 'F:'), volume('same', 'E:'), volume('offline', 'G:', false)]
      const listVolumes = vi.fn(async () => ({ success: true, data: volumes }))
      const { paths, run } = resolver(listVolumes)
      const entities = [entity('same'), entity('same'), entity('same', { identitySource: 'volume-serial' }), entity('offline'), entity('absent'), entity('same', { relativePath: '..\\escape' }), entity('same', { identityReliable: false })]
      const result = await run(entities)
      expect([...result.values()]).toEqual(['available', 'available', 'unknown', 'drive-offline', 'drive-offline', 'unknown', 'unknown'])
      expect(paths).toEqual(['F:\\file.exe', 'F:\\file.exe'])
      expect(listVolumes).toHaveBeenCalledTimes(1)
      for (let i = 0; i < entities.length; i++) {
        const standalone = classifyEntity(entities[i], volumes, true, path.win32)
        expect(result.get(i)).toBe(standalone.status === 'needs_fs_check' ? 'available' : standalone.status)
      }
    })

    it('rebuilds after every enumeration and never reuses previous-query matches', async () => {
      const volumes = [volume('same', 'D:')]
      const listVolumes = vi.fn(async () => ({ success: true, data: volumes }))
      const { paths, run } = resolver(listVolumes)
      expect((await run([entity('same')])).get(0)).toBe('available')
      volumes[0] = volume('same', 'E:')
      expect((await run([entity('same')])).get(0)).toBe('available')
      volumes.length = 0
      expect((await run([entity('same')])).get(0)).toBe('drive-offline')
      expect(paths).toEqual(['D:\\file.exe', 'E:\\file.exe'])
      expect(listVolumes).toHaveBeenCalledTimes(3)
    })

    it('retains malformed-enumeration isolation and HTTP bypass', async () => {
      const volumes = [null, volume('same', 'D:')]
      const { paths, run } = resolver(async () => ({ success: true, data: volumes }))
      const entities = [entity('same'), { resourcePath: 'https://example.com' }, { resourcePath: 'D:\\file.exe' }]
      expect([...(await run(entities)).values()]).toEqual(['unknown', 'available', 'unknown'])
      expect(paths).toEqual([])
    })

    it('reads stable IDs once per volume rather than once per entity-volume pair', async () => {
      let identityReads = 0
      const volumes = Array.from({ length: 20 }, (_, i) => ({
        ...volume(`id-${i}`, 'D:'),
        get stableId() { identityReads++; return `id-${i}` },
      }))
      const { paths, run } = resolver(async () => ({ success: true, data: volumes }))
      const entities = Array.from({ length: 100 }, (_, i) => entity(`id-${i % 20}`))
      expect([...(await run(entities)).values()].every(status => status === 'available')).toBe(true)
      expect(paths).toHaveLength(100)
      expect(identityReads).toBe(20)
    })

    it('matches stable IDs by exact identity without string coercion', async () => {
      const volumes = [volume('1', 'D:'), volume('SAME', 'E:')]
      const { paths, run } = resolver(async () => ({ success: true, data: volumes }))
      expect([...(await run([entity(1), entity('same'), entity('1')])).values()]).toEqual(['drive-offline', 'drive-offline', 'available'])
      expect(paths).toEqual(['D:\\file.exe'])
    })
  })
}
