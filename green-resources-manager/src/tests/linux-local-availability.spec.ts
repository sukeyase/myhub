// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const { createAvailabilityResolver, createAsyncAvailabilityResolver } = require('../../electron/services/availability-resolver')
const unsupported = { success: false, error: { code: 'UNSUPPORTED' } }
const regular = { isFile: () => true, isDirectory: () => false }

for (const mode of ['sync', 'async']) describe(`Linux local availability ${mode}`, () => {
  function setup(options: any = {}) {
    const stat = vi.fn(() => regular)
    const access = vi.fn(() => undefined)
    const listVolumes = options.listVolumes || vi.fn(async () => unsupported)
    const deps = { platform: 'linux', listVolumes, ...options }
    const service = mode === 'sync'
      ? createAvailabilityResolver({ ...deps, fsApi: options.realFs ? fs : { statSync: stat, accessSync: access, existsSync: vi.fn() } })
      : createAsyncAvailabilityResolver({ ...deps, fsPromisesApi: options.realFs ? fs.promises : { stat, access } })
    return { stat, access, listVolumes, run: (entities: any[]) => mode === 'sync' ? service.resolveAvailabilityBatch(entities) : service.resolveAvailabilityBatchAsync(entities) }
  }
  it('checks exact original paths and R_OK once per eligible entity, enumerating once', async () => {
    const r = setup()
    const paths = ['/tmp/漫画 #1 100%.cbz', '/tmp/MixedCase', '/tmp/a/../b']
    expect([...(await r.run(paths.map(resourcePath => ({ resourcePath })))).values()]).toEqual(paths.map(() => 'available'))
    expect(r.listVolumes).toHaveBeenCalledTimes(1)
    expect(r.stat.mock.calls).toEqual(paths.map(p => [p]))
    expect(r.access.mock.calls).toEqual(paths.map(p => [p, fs.constants.R_OK]))
  })
  it('does not retain fallback capability across batches', async () => {
    const listVolumes = vi.fn().mockResolvedValueOnce(unsupported).mockRejectedValueOnce(new Error('failure'))
    const r = setup({ listVolumes })
    expect((await r.run([{ resourcePath: '/tmp/file' }])).get(0)).toBe('available')
    expect((await r.run([{ resourcePath: '/tmp/file' }])).get(0)).toBe('unknown')
    expect(r.stat).toHaveBeenCalledTimes(1)
  })
  it.each(['win32', 'darwin'])('does not enable fallback on %s', async platform => {
    const r = setup({ platform })
    expect((await r.run([{ resourcePath: '/tmp/file' }])).get(0)).toBe('unknown')
    expect(r.stat).not.toHaveBeenCalled()
  })
  it.each([
    null, {}, { success: false }, { success: false, error: { code: 'STORAGE_ENUMERATION_FAILED' } },
    { success: true, error: { code: 'UNSUPPORTED' } }, { error: { code: 'UNSUPPORTED' } },
    { success: true, data: [] },
  ])('never treats malformed or other enumeration results as unsupported: %j', async result => {
    const r = setup({ listVolumes: vi.fn(async () => result) })
    expect((await r.run([{ resourcePath: '/tmp/file' }])).get(0)).toBe('unknown')
    expect(r.stat).not.toHaveBeenCalled()
  })
  it('does not fallback on thrown errors, including an UNSUPPORTED code', async () => {
    const r = setup({ listVolumes: vi.fn(async () => { throw Object.assign(new Error(), { code: 'UNSUPPORTED' }) }) })
    expect([...(await r.run([{ resourcePath: '/tmp/file' }, { resourcePath: 'https://example.com' }])).values()]).toEqual(['unknown', 'available'])
    expect(r.stat).not.toHaveBeenCalled()
  })
  it.each([{}, false, 0, '', { stableId: '' }, { version: 1, stableId: 'windows-guid' }])('rejects any present binding in either field: %j', async binding => {
    const r = setup()
    const entities = [
      { resourcePath: '/tmp/file', storageBinding: binding },
      { resourcePath: '/tmp/file', storageBinding: null, _storageBinding: binding },
      { resourcePath: '/tmp/file', storageBinding: binding, _storageBinding: null },
    ]
    expect([...(await r.run(entities)).values()]).toEqual(['unknown', 'unknown', 'unknown'])
    expect(r.stat).not.toHaveBeenCalled()
  })
  it('allows null/undefined bindings and physical folder paths', async () => {
    const r = setup()
    expect([...(await r.run([{ resourcePath: '/tmp/file', storageBinding: null }, { _physicalFolderPath: '/tmp/folder', _storageBinding: undefined }])).values()]).toEqual(['available', 'available'])
  })
  it.each(['C:\\file', 'C:/file', '\\\\server\\share', '\\\\?\\C:\\file', '//server/share', 'file:///tmp/file', 'relative', '', '/tmp/a\0b'])('rejects foreign/invalid path %s before filesystem access', async resourcePath => {
    const r = setup()
    expect((await r.run([{ resourcePath }])).get(0)).toBe('unknown')
    expect(r.stat).not.toHaveBeenCalled()
  })
  for (const stage of ['stat', 'access'] as const) it.each([
    ['ENOENT', 'missing'], ['ENOTDIR', 'missing'], ['EACCES', 'unknown'], ['EPERM', 'unknown'], ['ELOOP', 'unknown'], ['EIO', 'unknown'], ['OTHER', 'unknown'],
  ])(`${stage} maps %s to %s and isolates each item`, async (code, status) => {
    const r = setup()
    r[stage].mockImplementationOnce(() => { throw Object.assign(new Error(), { code }) })
    expect([...(await r.run([{ resourcePath: '/tmp/bad' }, { resourcePath: '/tmp/good' }])).values()]).toEqual([status, 'available'])
  })
  it('does not read special files', async () => {
    const r = setup()
    r.stat.mockReturnValue({ isFile: () => false, isDirectory: () => false })
    expect((await r.run([{ resourcePath: '/tmp/special' }])).get(0)).toBe('unknown')
    expect(r.access).not.toHaveBeenCalled()
  })
  it.skipIf(process.platform !== 'linux')('checks real synthetic files/directories, missing paths, broken links and ENOTDIR', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-linux-availability-'))
    try {
      const file = path.join(root, '漫画 #1 100%.cbz')
      fs.writeFileSync(file, 'synthetic')
      const broken = path.join(root, 'broken')
      fs.symlinkSync(path.join(root, 'missing-target'), broken)
      const r = setup({ realFs: true })
      expect([...(await r.run([root, file, path.join(root, 'missing'), broken, file + '/child'].map(resourcePath => ({ resourcePath })))).values()]).toEqual(['available', 'available', 'missing', 'missing', 'missing'])
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
})


it('bounds asynchronous Linux filesystem work and preserves input order', async () => {
  let active = 0
  let peak = 0
  const listVolumes = vi.fn(async () => unsupported)
  const resolver = createAsyncAvailabilityResolver({ platform: 'linux', listVolumes, concurrency: 3,
    fsPromisesApi: {
      stat: async () => regular,
      access: async (p: string) => {
        active++; peak = Math.max(peak, active)
        await new Promise(resolve => setTimeout(resolve, p.endsWith('0') ? 8 : 1))
        active--
        if (p.endsWith('5')) throw Object.assign(new Error(), { code: 'EACCES' })
      },
    },
  })
  const statuses = await resolver.resolveAvailabilityBatchAsync(Array.from({ length: 12 }, (_, i) => ({ resourcePath: `/tmp/${i}` })))
  expect(peak).toBe(3)
  expect(active).toBe(0)
  expect([...statuses.keys()]).toEqual(Array.from({ length: 12 }, (_, i) => i))
  expect([...statuses.values()]).toEqual(Array.from({ length: 12 }, (_, i) => i === 5 ? 'unknown' : 'available'))
  expect(listVolumes).toHaveBeenCalledTimes(1)
})
