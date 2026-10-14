import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import customPageManager from '../utils/CustomPageManager'
import singleImageConfig from '../../configs/pages/singleImagePage.json'

const require = createRequire(import.meta.url)
const { SYSTEM_CATEGORY_SEED } = require('../../electron/database/category-ids')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('shipped single-image default copy', () => {
  it('agrees with the existing page fallback and category reset seed without changing identity', () => {
    expect(singleImageConfig).toMatchObject({
      id: 'single-image', name: '单图', description: '可以管理单一图片文件',
      settingsKey: 'singleImage', resourceTypes: ['SingleImage'], icon: 'icon:single-image',
    })
    expect(customPageManager.getDefaultPages().find(page => page.id === singleImageConfig.id)).toMatchObject({
      name: singleImageConfig.name, description: singleImageConfig.description, type: 'SingleImage',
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
