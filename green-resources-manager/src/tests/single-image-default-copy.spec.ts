import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import singleImageConfig from '../../configs/pages/singleImagePage.json'
import type { PageConfig } from '../configs/pages/PageConfigLoader'

const require = createRequire(import.meta.url)
const { SYSTEM_CATEGORY_SEED } = require('../../electron/database/category-ids')
const { buildDefaultPages } = require('../../scripts/generate-default-pages.cjs') as {
  buildDefaultPages(): Array<{ fileName: string; config: PageConfig }>
}
function readPageJson(fileName: string) {
  return JSON.parse(readFileSync(resolve('configs/pages', fileName), 'utf8'))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('shipped page defaults', () => {
  it('ships one compatible external file per system category and matches the authored profiles', () => {
    const defaults = buildDefaultPages()
    const order = readPageJson('pageOrder.json') as Array<{ fileName: string }>
    expect(order.map(item => item.fileName).sort()).toEqual(defaults.map(item => item.fileName).sort())
    expect(defaults.map(item => item.config.id)).toEqual(SYSTEM_CATEGORY_SEED.map((seed: { id: string }) => seed.id))
    for (const { fileName, config } of defaults) {
      expect(readPageJson(fileName), fileName).toEqual(config)
    }
  })

  it('agrees with the category reset seed without changing identity', () => {
    expect(singleImageConfig).toMatchObject({
      id: 'single-image', name: '单图', description: '收藏并浏览独立的图片文件',
      settingsKey: 'singleImage', resourceTypes: ['SingleImage'], icon: 'icon:single-image',
    })
    expect(SYSTEM_CATEGORY_SEED.find((page: { id: string }) => page.id === singleImageConfig.id)).toMatchObject({
      displayName: singleImageConfig.name, description: singleImageConfig.description,
      icon: singleImageConfig.icon, allowedResourceTypes: ['singleImage'],
    })
  })

  it('loads the neutral label from the actual shipped manifest on startup and a fresh reload', async () => {
    vi.stubGlobal('electronAPI', {
      readJsonFile: vi.fn(async (filePath: string) => ({
        success: true, data: JSON.parse(readFileSync(resolve(filePath), 'utf8')),
      })),
    })
    for (let startup = 0; startup < 2; startup++) {
      vi.resetModules()
      const { pageConfigLoader } = await import('../configs/pages/PageConfigLoader')
      await pageConfigLoader.ready()
      expect(pageConfigLoader.getPageConfig('single-image')).toEqual(singleImageConfig)
      expect(pageConfigLoader.getAllPageConfigs().find(page => page.config.id === 'single-image')?.config.name).toBe('单图')
      expect(pageConfigLoader.getFileNameByPageId('single-image')).toBe('singleImagePage.json')
    }
  })
})
