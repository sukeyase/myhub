// @vitest-environment node
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { expect, test, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { createResourcePreviewService } = require('../../electron/services/resource-preview-service.js')
const { createSourcePathEvaluator } = require('../../electron/services/library-source-policy.js')

test('cached previews and every new automatic entry are denied after a protection change', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'myhub-library-preview-'))
  const input = { resourcePath: path.join(root, 'sample.png'), resourceType: 'SingleImage' }
  try {
    await fs.writeFile(input.resourcePath, 'PRIVATE_CANARY_7429')
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 10, 0, 20, 1, 1, 0x11, 0, 0xff, 0xd9])
    const image = { isEmpty: () => false, getSize: () => ({ width: 20, height: 10 }), toJPEG: () => jpeg }
    const createFromPath = vi.fn(() => image)
    const resolveResourcePath = async (_binding: unknown, resourcePath: string) => ({
      success: true, status: 'AVAILABLE', resolvedPath: resourcePath,
    })
    const canonicalRoot = await fs.realpath(root)
    input.resourcePath = path.join(canonicalRoot, 'sample.png')
    const gif = {
      animatedGif: true, resourceId: 'gif-fixture', resourceType: 'SingleImage',
      resourcePath: path.join(canonicalRoot, 'single.gif'),
    }
    await fs.writeFile(gif.resourcePath, Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'))
    let generation = 0
    let rules: { path: string; mode: 'protected' }[] = []
    const service = createResourcePreviewService({
      resolveResourcePath,
      authorizeAnimatedGif: async (_id: string, resourcePath: string) => ({ resourcePath, isCurrent: async () => true }),
      getSaveDataDirectory: () => path.join(canonicalRoot, 'isolated-storage'),
      getCacheRoot: () => path.join(canonicalRoot, 'isolated-cache'),
      getLegacyCacheRoot: () => path.join(canonicalRoot, 'isolated-legacy-cache'),
      nativeImage: { createFromPath },
      sourceAccess: async () => {
        const started = generation
        const evaluate = createSourcePathEvaluator(rules)
        return {
          key: 'fixture-' + started,
          isCurrent: () => generation === started,
          allows: async (source: string) => {
            const result = await evaluate(source)
            return result.traversable && result.allowsAggregate
          },
        }
      },
    })
    expect(await service.getResourcePreview(input)).toMatchObject({ success: true, data: { kind: 'thumbnail' } })
    expect(await service.getResourcePreview(gif)).toMatchObject({ success: true, data: { kind: 'animated-gif' } })
    expect(await service.getCachedResourcePreviewPath(input)).not.toBeNull()
    createFromPath.mockClear()
    rules = [{ path: canonicalRoot, mode: 'protected' }]
    generation++
    expect(await service.getResourcePreview(input)).toMatchObject({ success: false })
    expect(await service.getResourcePreviewsBatch([input])).toMatchObject([{ success: false }])
    expect(await service.getResourcePreview(gif)).toMatchObject({ success: false })
    expect(await service.getCachedResourcePreviewPath(input)).toBeNull()
    expect(createFromPath).not.toHaveBeenCalled()
  } finally {
    // The one directory created by this test stays inside its resolved temporary parent.
    const absoluteRoot = path.resolve(root)
    if (path.dirname(absoluteRoot) === path.resolve(os.tmpdir()) &&
        path.basename(absoluteRoot).startsWith('myhub-library-preview-')) {
      await fs.rm(absoluteRoot, { recursive: true, force: true })
    }
  }
})
