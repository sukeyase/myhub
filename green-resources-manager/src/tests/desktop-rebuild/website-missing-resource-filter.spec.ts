import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { Website } from '../../configs/resources/website.ts'
import { useResourceFilter } from '../../composables/useResourceFilter'
import { setLanguage } from '../../locales'

vi.mock('../../configs/pages/PageConfigLoader.ts', () => {
  const fallbackConfig = {
    id: 'website-missing-filter-test',
    name: '网站筛选测试',
    filterConfig: [],
    sortOptions: [],
  }
  const configuredConfig = {
    id: 'website-missing-filter-configured-test',
    name: '网站筛选配置测试',
    filterConfig: [
      {
        key: 'missing-resources',
        title: '丢失的资源',
        filterType: 'missingResources',
        params: { missingLabel: '丢失的资源' },
      },
    ],
    sortOptions: [],
  }
  return {
    pageConfigLoader: {
      getPageConfig: (id: string) => {
        if (id === fallbackConfig.id) return fallbackConfig
        if (id === configuredConfig.id) return configuredConfig
        return null
      },
    },
  }
})

type Wrapped<T> = { value: T | undefined }
type FilterFixture = {
  id: string | Wrapped<string>
  name: string | Wrapped<string>
  resourceType: string | Wrapped<string>
  resourcePath: string | Wrapped<string>
  fileExists: boolean | Wrapped<boolean>
}

const stops: Array<() => void> = []

afterEach(() => {
  while (stops.length) {
    try { stops.pop()?.() } catch { /* ignore cleanup errors */ }
  }
  setLanguage('zh-CN')
})

function makeWebsite(id: string, resourcePath: string, fileExists: boolean): Website {
  const website = new Website()
  website.id.value = id
  website.name.value = id
  website.resourceType.value = 'website'
  website.resourcePath.value = resourcePath
  website.fileExists.value = fileExists
  return website
}

function createWebsiteFixtures() {
  const remoteHttp = makeWebsite(
    'remote-http',
    'http://fixture.invalid/resource?keep=1',
    false,
  )
  remoteHttp.resourceType.value = 'Website'
  const remoteHttps: FilterFixture = {
    id: { value: 'remote-https' },
    name: { value: 'remote-https' },
    resourceType: { value: 'website' },
    resourcePath: { value: 'https://fixture.invalid/resource?keep=1' },
    fileExists: { value: false },
  }
  const missingHtml = makeWebsite('missing-html', 'C:\\QA\\missing.html', false)
  const missingUrl: FilterFixture = {
    id: 'missing-url',
    name: 'missing-url',
    resourceType: 'website',
    resourcePath: 'C:\\QA\\missing.url',
    fileExists: false,
  }
  const existingHtml = makeWebsite('existing-html', 'C:\\QA\\existing.html', true)

  return {
    items: [remoteHttp, remoteHttps, missingHtml, missingUrl, existingHtml] as FilterFixture[],
    remoteHttp,
    remoteHttps,
  }
}

function readField<T>(field: T | Wrapped<T>): T | undefined {
  if (field && typeof field === 'object' && 'value' in field) {
    return field.value as T | undefined
  }
  return field as T
}

function ids(items: FilterFixture[]): string[] {
  return items.map(item => readField(item.id) ?? '')
}

function createFilter(items: FilterFixture[], pageId = 'website-missing-filter-test') {
  const resourceItems = ref<FilterFixture[]>(items)
  const filter = useResourceFilter<FilterFixture>(
    resourceItems,
    ref(''),
    ref(''),
    pageId,
  )
  stops.push(filter.stopLocaleWatch)
  filter.extractAllFilters()
  return filter
}

function callFilterMethod(engine: object, name: string, itemName: string): void {
  const candidate = Object.entries(engine).find(([key]) => key === name)?.[1]
  if (typeof candidate !== 'function') throw new Error(`Missing filter method: ${name}`)
  candidate(itemName)
}

describe('Website missing-resource filter', () => {
  it('counts and includes missing local Website files while preserving all rows when unfiltered', () => {
    const { items, remoteHttp, remoteHttps } = createWebsiteFixtures()
    const engine = createFilter(items)
    const allIds = ids(items).sort()

    expect(ids(engine.filteredItems.value).sort()).toEqual(allIds)
    expect(engine.getFilterData().filters.find(filter => filter.key === 'missing-resources')?.items)
      .toEqual([{ name: '丢失的资源', count: 2 }])

    callFilterMethod(engine, 'filterByMissing-resources', '丢失的资源')
    expect(ids(engine.filteredItems.value).sort()).toEqual(['missing-html', 'missing-url'])
    expect(remoteHttp.fileExists.value).toBe(false)
    expect(readField(remoteHttps.fileExists)).toBe(false)
  })

  it('excludes missing local Website files but retains HTTP and HTTPS Websites', () => {
    const { items } = createWebsiteFixtures()
    const engine = createFilter(items)

    callFilterMethod(engine, 'excludeByMissing-resources', '丢失的资源')
    expect(ids(engine.filteredItems.value).sort()).toEqual([
      'existing-html',
      'remote-http',
      'remote-https',
    ])
  })

  it('uses the configured missingResources filter for the Website page metadata', () => {
    const { items, remoteHttp, remoteHttps } = createWebsiteFixtures()
    const engine = createFilter(items, 'website-missing-filter-configured-test')

    expect(ids(engine.filteredItems.value).sort()).toEqual(ids(items).sort())
    expect(engine.getFilterData().filters.find(filter => filter.key === 'missing-resources')?.items)
      .toEqual([{ name: '丢失的资源', count: 2 }])

    callFilterMethod(engine, 'filterByMissing-resources', '丢失的资源')
    expect(ids(engine.filteredItems.value).sort()).toEqual(['missing-html', 'missing-url'])
    expect(remoteHttp.fileExists.value).toBe(false)
    expect(readField(remoteHttps.fileExists)).toBe(false)

    const excludeEngine = createFilter(items, 'website-missing-filter-configured-test')
    callFilterMethod(excludeEngine, 'excludeByMissing-resources', '丢失的资源')
    expect(ids(excludeEngine.filteredItems.value).sort()).toEqual([
      'existing-html',
      'remote-http',
      'remote-https',
    ])
  })

  it('keeps the existing missing behavior for non-Website resources with an HTTP path', () => {
    const website = makeWebsite('remote-website', 'https://fixture.invalid/site', false)
    const game: FilterFixture = {
      id: 'remote-game',
      name: 'remote-game',
      resourceType: 'game',
      resourcePath: 'https://fixture.invalid/game.exe',
      fileExists: false,
    }
    const engine = createFilter([website, game])

    expect(engine.getFilterData().filters.find(filter => filter.key === 'missing-resources')?.items)
      .toEqual([{ name: '丢失的资源', count: 1 }])
    callFilterMethod(engine, 'filterByMissing-resources', '丢失的资源')
    expect(ids(engine.filteredItems.value)).toEqual(['remote-game'])
  })
})
