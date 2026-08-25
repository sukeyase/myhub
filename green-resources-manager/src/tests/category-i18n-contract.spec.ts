/**
 * Phase 14 — T-I1: 四语言 i18n 契约（零裸 key）
 *
 * - categories/views/search 新增键集合四语言完全一致
 * - errors.* 覆盖主进程 PUBLIC_ERROR_CODES 全部 15 码 + fallback（真实交叉校验）
 * - en / zh-CN 挂载真实组件：渲染文本不含裸 key
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { mount } from '@vue/test-utils'
import zhCNCategories from '../locales/zh-CN/categories.json'
import zhTWCategories from '../locales/zh-TW/categories.json'
import enCategories from '../locales/en/categories.json'
import jaCategories from '../locales/ja/categories.json'
import zhCNViews from '../locales/zh-CN/views.json'
import zhTWViews from '../locales/zh-TW/views.json'
import enViews from '../locales/en/views.json'
import jaViews from '../locales/ja/views.json'
import zhCNSearch from '../locales/zh-CN/search.json'
import zhTWSearch from '../locales/zh-TW/search.json'
import enSearch from '../locales/en/search.json'
import jaSearch from '../locales/ja/search.json'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import CategoryPickerDialog from '../components/category/CategoryPickerDialog.vue'
import CategoryEditDialog from '../components/category/CategoryEditDialog.vue'

const require = createRequire(import.meta.url)
const repo = require('../../electron/database/category-repository')

function keyTree(obj: Record<string, unknown>, prefix = ''): string[] {
  const out: string[] = []
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && typeof v === 'object') out.push(...keyTree(v as Record<string, unknown>, `${prefix}${k}.`))
    else out.push(`${prefix}${k}`)
  }
  return out.sort()
}

const originalLanguage = getCurrentLanguage()

afterEach(() => {
  setLanguage(originalLanguage)
  delete (window as any).electronAPI
})

describe('四语言键集合一致 (T-I1)', () => {
  it('categories.json：zh-CN / zh-TW / en / ja 键树完全一致', () => {
    const base = keyTree(zhCNCategories as any)
    expect(base.length).toBeGreaterThan(100)
    expect(keyTree(zhTWCategories as any)).toEqual(base)
    expect(keyTree(enCategories as any)).toEqual(base)
    expect(keyTree(jaCategories as any)).toEqual(base)
  })

  it('views.json 的 category-center 与 search.json 的 tagQuery 四语言齐备', () => {
    for (const views of [zhCNViews, zhTWViews, enViews, jaViews] as any[]) {
      expect(views['category-center']?.name).toBeTypeOf('string')
      expect(views['category-center']?.description).toBeTypeOf('string')
    }
    for (const search of [zhCNSearch, zhTWSearch, enSearch, jaSearch] as any[]) {
      expect(keyTree(search.tagQuery)).toEqual(['clear', 'invalid', 'pending', 'title'])
    }
  })

  it('errors.* 覆盖主进程 PUBLIC_ERROR_CODES 全部 18 码 + fallback（真实交叉校验）', () => {
    const codes = [...repo.PUBLIC_ERROR_CODES].sort()
    expect(codes.length).toBe(18)
    for (const categories of [zhCNCategories, zhTWCategories, enCategories, jaCategories] as any[]) {
      const errorKeys = Object.keys(categories.errors)
      for (const code of codes) {
        expect(errorKeys, `缺少错误码文案: ${code}`).toContain(code)
      }
      expect(errorKeys).toContain('fallback')
    }
  })

  it('Round 23C 批 1：三个层级错误键四语言齐备且均为非空字符串（无 Emoji 文案）', () => {
    // ACCEPT-108 P2：用 as const + keyof 收窄做明确类型索引，杜绝类型逃逸
    const hierarchyCodes = ['CATEGORY_INVALID_PARENT', 'CATEGORY_PARENT_CYCLE', 'CATEGORY_PARENT_DEPTH_EXCEEDED'] as const
    type HierarchyErrorCode = (typeof hierarchyCodes)[number]
    const locales: ReadonlyArray<{ loc: string; errors: Record<HierarchyErrorCode, string> }> = [
      { loc: 'zh-CN', errors: zhCNCategories.errors satisfies Record<HierarchyErrorCode, string> },
      { loc: 'zh-TW', errors: zhTWCategories.errors satisfies Record<HierarchyErrorCode, string> },
      { loc: 'en', errors: enCategories.errors satisfies Record<HierarchyErrorCode, string> },
      { loc: 'ja', errors: jaCategories.errors satisfies Record<HierarchyErrorCode, string> },
    ]
    for (const code of hierarchyCodes) {
      for (const { loc, errors } of locales) {
        const value = errors[code]
        expect(value, `${loc} 缺少 ${code}`).toBeTypeOf('string')
        expect(value.length, `${loc} 的 ${code} 为空`).toBeGreaterThan(0)
      }
    }
  })

  it('types.* 覆盖 11 个规范身份', () => {
    const expected = ['audio', 'audioFolder', 'games', 'manga', 'novel', 'other',
      'singleImage', 'software', 'video', 'videoFolder', 'website'].sort()
    for (const categories of [zhCNCategories, zhTWCategories, enCategories, jaCategories] as any[]) {
      expect(Object.keys(categories.types).sort()).toEqual(expected)
    }
  })
})

describe('真实组件渲染零裸 key (T-I1)', () => {
  function mountPicker() {
    ;(window as any).electronAPI = {
      categoryList: async () => ({ ok: true, data: { categories: [] } }),
      categoriesForResource: async () => ({ ok: true, data: { categoryIds: [] } }),
    }
    return mount(CategoryPickerDialog, {
      props: { visible: true, mode: 'batchAdd', members: [{ resourceType: 'game', resourceId: 'g-1' }], skippedCount: 1 },
      global: { plugins: [i18n as any] },
    })
  }

  for (const locale of ['zh-CN', 'en']) {
    it(`${locale}：CategoryPickerDialog 渲染文本不含 categories.* 裸 key`, async () => {
      setLanguage(locale)
      const w = mountPicker()
      await new Promise((r) => setTimeout(r, 0))
      const text = w.text()
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/categories\.[a-zA-Z.]+/)
      w.unmount()
    })

    it(`${locale}：CategoryEditDialog 渲染文本不含 categories.* 裸 key`, async () => {
      setLanguage(locale)
      const w = mount(CategoryEditDialog, {
        props: { visible: true, mode: 'create', category: null },
        global: { plugins: [i18n as any] },
      })
      await new Promise((r) => setTimeout(r, 0))
      expect(w.text()).not.toMatch(/categories\.[a-zA-Z.]+/)
      w.unmount()
    })
  }
})
