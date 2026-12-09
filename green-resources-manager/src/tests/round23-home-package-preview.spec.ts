/**
 * 第23阶段 23A-08｜首页资源包预览与真实数据接线 — 定向测试
 *
 * 覆盖（对应任务目标 §8.5.3 A 组与 B 组 + 卡片行为 + 源码门禁）：
 *  A 组（页面筛选 7 项）：system/custom/unlimited/hidden/非法 ID + video 判定。
 *  B 组（全局候选查询与稳定排序 14 项）：第4页唯一有组、第4页最新组、并发上限、每页恰一次、
 *     部分失败保留成功结果、失败页重试只重试失败页、幂等、旧代次丢弃、并列稳定排序、
 *     截断时机（去重→排序→截取）、全部失败错误态、categoryList 失败 mediaGroupList 0 次、
 *     全部成功为空零假卡、RESOURCE_TYPE_MISMATCH 0 次、不变式与显式 limit/offset、卸载与代次。
 *  卡片行为：无资源包、单成员组、异构成员混合标签、同构成员不显示、部分离线部分可用、
 *     长标题/Unicode/封面失败、点击不播放不启动不打开成员、四语言键树一致、可访问语义。
 *  源码门禁：候选 pageId 无 slice(0,K)、无无界 Promise.all、无新增 invoke 通道、
 *     无硬编码假资源包、六类类型逃逸模式、无 Emoji 正式图标。
 *
 * 全部测试只访问 mock electronAPI / 内存 i18n，不访问真实 SaveData 或真实 database.db。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import i18n from '../locales'
import {
  useHomePackagePreview,
  HOME_PACKAGE_DISPLAY_COUNT,
  HOME_PACKAGE_PAGE_LIMIT,
  HOME_PACKAGE_QUERY_CONCURRENCY,
} from '../composables/useHomePackagePreview'
import type { HomePackagePreview } from '../composables/useHomePackagePreview'
import HomePackageCard from '../components/home/HomePackageCard.vue'
import type { CategoryRecord } from '../types/category'
import type {
  MediaGroupData,
  MediaGroupGalleryReadMember,
  MediaGroupGallerySummary,
  MediaGroupMemberData,
} from '../types/MediaGroup'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'

// ---------------------------------------------------------------------------
// 夹具与工具
// ---------------------------------------------------------------------------

/** 构造一个分类记录（默认为 hidden=false、sortOrder=0、allowedResourceTypes=['video']）。 */
function makeCategory(partial: Partial<CategoryRecord> & { id: string }): CategoryRecord {
  return {
    kind: partial.kind ?? 'custom',
    displayName: partial.displayName ?? '分类-' + partial.id,
    icon: partial.icon ?? 'other',
    color: partial.color ?? '#000000',
    description: partial.description ?? '',
    allowedResourceTypes: partial.allowedResourceTypes ?? ['video'],
    parentId: partial.parentId ?? null,
    sortOrder: partial.sortOrder ?? 0,
    isHidden: partial.isHidden ?? false,
    version: partial.version ?? 1,
    createdAt: partial.createdAt ?? '2026-01-01T00:00:00.000Z',
    updatedAt: partial.updatedAt ?? '2026-01-01T00:00:00.000Z',
    ...partial,
  }
}

/** 构造一个媒体组成员。 */
function makeMember(
  resourceType: string,
  resourceId: string,
  role: MediaGroupMemberData['role'],
  sortOrder = 0,
): MediaGroupMemberData {
  return {
    id: 'm-' + resourceType + '-' + resourceId,
    groupId: '',
    resourceType,
    resourceId,
    role,
    sortOrder,
    addedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

/** 构造一个媒体组。 */
function makeGroup(
  id: string,
  pageId: string,
  opts: {
    displayName?: string
    canonicalGroupKey?: string
    updatedAt?: string
    members?: MediaGroupMemberData[]
    hasMain?: boolean
  } = {},
): MediaGroupData {
  return {
    id,
    pageId,
    canonicalGroupKey: opts.canonicalGroupKey ?? 'ck-' + id,
    displayName: opts.displayName ?? '资源包-' + id,
    version: 1,
    hasMain: opts.hasMain ?? (opts.members && opts.members.length > 0 ? true : false),
    members: opts.members ?? [makeMember('video', 'v1', 'main', 0)],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: opts.updatedAt ?? '2026-01-01T00:00:00.000Z',
  }
}

function okGroup(pageId: string, groups: MediaGroupData[]) {
  return { pageId, groups }
}

/** mediaGroupList 成功返回（枚举实现）。 */
function okList(groups: MediaGroupData[]): { ok: true; data: MediaGroupData[] } {
  return { ok: true, data: groups }
}

function failList(code: string): { ok: false; code: string; message: string } {
  return { ok: false, code, message: code }
}

/** 分类列表成功封套。 */
function okCategories(categories: CategoryRecord[]): { ok: true; data: { categories: CategoryRecord[] } } {
  return { ok: true, data: { categories } }
}

/** 生成合法 custom-* 分类 ID（regex: custom-[0-9]{10,16}-[0-9a-f]{8}）。 */
function customId(n: number): string {
  return 'custom-1411111111-' + (0xabcdef00 + n).toString(16).padStart(8, '0')
}

/** 检测字符串是否包含 Emoji（正式 UI 禁止 Emoji 图标）。 */
function containsEmoji(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x1F300 && code <= 0x1FAFF) return true
    if (code >= 0x2600 && code <= 0x27BF) return true
  }
  return false
}

function deferred<T>() {
  let resolveFn!: (value: T) => void
  let rejectFn!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolveFn = res
    rejectFn = rej
  })
  return { promise, resolve: resolveFn, reject: rejectFn }
}

interface ApiMock {
  categoryList: ReturnType<typeof vi.fn>
  mediaGroupList: ReturnType<typeof vi.fn>
  sqliteGetPageData?: ReturnType<typeof vi.fn>
  resolveResourcePath?: ReturnType<typeof vi.fn>
}

/** 安装最小 electronAPI mock（categoryList 立即返回；mediaGroupList / sqlite 按需覆盖）。 */
function installApi(categories: CategoryRecord[], opts: { sqlite?: boolean } = {}): ApiMock {
  const api: ApiMock = {
    categoryList: vi.fn(async () => okCategories(categories)),
    mediaGroupList: vi.fn(),
    resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: '' })),
  }
  if (opts.sqlite) {
    api.sqliteGetPageData = vi.fn(async () => ({ ok: true, data: [] }))
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Batch D all-media home package projection', () => {
  it('shows an image-owned package without category/video fallback and preserves its owner route identity', async () => {
    const summary: MediaGroupGallerySummary = {
      id: 'image-package', pageId: 'single-image', canonicalGroupKey: 'image-key',
      displayName: 'Still and album package', creatorName: 'Studio North', version: 7,
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
      memberCount: 4, creators: ['Studio North'], counts: { image: 12, gif: 1, video: 0, total: 13 },
      cover: {
        resourceType: 'singleImage', resourceId: 'still-main', pageId: 'single-image',
        name: 'Cover still', resourcePath: 'C:\\media\\still-main.jpg', sourcePath: 'C:\\media\\still-main.jpg',
        storageBinding: { stableId: 'volume-art', entryKind: 'file' },
      },
    }
    const members: MediaGroupGalleryReadMember[] = [
      {
        memberId: 'still-main-member', role: 'main', sortOrder: 0, kind: 'still', format: 'JPG', availability: 'unknown',
        resource: { id: 'still-main', resourceType: 'singleImage', pageId: 'single-image', name: 'Cover still', resourcePath: 'C:\\media\\still-main.jpg', storageBinding: { stableId: 'volume-art', entryKind: 'file' } },
      },
      {
        memberId: 'album-member', role: 'gallery', sortOrder: 1, kind: 'album', format: 'CBZ', availability: 'unknown',
        resource: { id: 'album-1', resourceType: 'manga', pageId: 'images', name: 'Volume one', resourcePath: 'C:\\media\\volume-one.cbz', pagesCount: 12 },
      },
    ]
    const list = vi.fn(async ({ limit, offset }: { limit: number; offset: number }) => ({
      ok: true as const, data: { groups: [summary].slice(offset, offset + limit), total: 1, offset, limit },
    }))
    const read = vi.fn(async ({ groupId, expectedVersion, limit, offset }: { groupId: string; expectedVersion: number; limit: number; offset: number }) => ({
      ok: true as const,
      data: { groupId, version: expectedVersion, pageId: 'single-image', limit, offset, total: 4, members: members.slice(offset, offset + limit) },
    }))
    vi.stubGlobal('electronAPI', { mediaGroupListGallery: list, mediaGroupReadGallery: read })

    const preview = useHomePackagePreview()
    await preview.load()

    expect(preview.status.value).toBe('ready')
    expect(preview.packages.value).toHaveLength(1)
    expect(preview.packages.value[0]).toMatchObject({
      groupId: 'image-package', pageId: 'single-image', title: 'Still and album package',
      memberCount: 4, isMixed: true,
      mainPreview: { resourceType: 'singleImage', resourceId: 'still-main', name: 'Cover still', resourcePath: 'C:\\media\\still-main.jpg' },
    })
    expect(read).toHaveBeenCalledWith({ groupId: 'image-package', expectedVersion: 7, limit: 500, offset: 0 })
    preview.dispose()
  })
})

// ---------------------------------------------------------------------------
// A 组：页面筛选（§8.5.3 A）
// ---------------------------------------------------------------------------

describe('23A-08｜页面筛选（group-capable 唯一算法）', () => {
  it('1. videos（allowedResourceTypes=["video"]）进入候选集合并被调用恰一次', async () => {
    const api = installApi([
      makeCategory({ id: 'videos', kind: 'system', allowedResourceTypes: ['video'] }),
      makeCategory({ id: 'games', kind: 'system', allowedResourceTypes: ['games'] }),
    ])
    api.mediaGroupList.mockImplementation(async (input) => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.status.value).toBe('ready')
    expect(api.mediaGroupList).toHaveBeenCalledTimes(1)
    expect(api.mediaGroupList).toHaveBeenCalledWith({ pageId: 'videos', limit: HOME_PACKAGE_PAGE_LIMIT, offset: 0 })
    preview.dispose()
  })

  it('2. 不支持 video 的系统页（games/images/anime-series/novels/audio/other）各自 0 次调用', async () => {
    const api = installApi([
      makeCategory({ id: 'games', kind: 'system', allowedResourceTypes: ['games'] }),
      makeCategory({ id: 'images', kind: 'system', allowedResourceTypes: ['manga'] }),
      makeCategory({ id: 'anime-series', kind: 'system', allowedResourceTypes: ['videoFolder'] }),
      makeCategory({ id: 'novels', kind: 'system', allowedResourceTypes: ['novel'] }),
      makeCategory({ id: 'audio', kind: 'system', allowedResourceTypes: ['audio', 'audioFolder'] }),
      makeCategory({ id: 'other', kind: 'system', allowedResourceTypes: ['other'] }),
    ])
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.status.value).toBe('ready')
    expect(preview.packages.value).toEqual([])
    expect(api.mediaGroupList).toHaveBeenCalledTimes(0)
    for (const id of ['games', 'images', 'anime-series', 'novels', 'audio', 'other']) {
      expect(api.mediaGroupList).not.toHaveBeenCalledWith(expect.objectContaining({ pageId: id }))
    }
    preview.dispose()
  })

  it('3. 自定义受限分类允许 video → 被调用恰一次', async () => {
    const api = installApi([
      makeCategory({ id: 'custom-1411111111-abcdef12', allowedResourceTypes: ['video'] }),
    ])
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(api.mediaGroupList).toHaveBeenCalledTimes(1)
    expect(api.mediaGroupList).toHaveBeenCalledWith({ pageId: 'custom-1411111111-abcdef12', limit: HOME_PACKAGE_PAGE_LIMIT, offset: 0 })
    preview.dispose()
  })

  it('4. 自定义分类不含 video（["manga","singleImage"]）→ 0 次调用', async () => {
    const api = installApi([
      makeCategory({ id: 'custom-1411111111-abcdef12', allowedResourceTypes: ['manga', 'singleImage'] }),
    ])
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(api.mediaGroupList).toHaveBeenCalledTimes(0)
    preview.dispose()
  })

  it('5. 自定义分类 allowedResourceTypes=[] 按 unlimited 视为允许并被调用', async () => {
    const api = installApi([
      makeCategory({ id: 'custom-1411111111-abcdef12', allowedResourceTypes: [] }),
    ])
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(api.mediaGroupList).toHaveBeenCalledTimes(1)
    expect(api.mediaGroupList).toHaveBeenCalledWith({ pageId: 'custom-1411111111-abcdef12', limit: HOME_PACKAGE_PAGE_LIMIT, offset: 0 })
    preview.dispose()
  })

  it('6. 隐藏分类即使允许 video 也 0 次调用', async () => {
    const api = installApi([
      makeCategory({ id: 'custom-1411111111-abcdef12', allowedResourceTypes: ['video'], isHidden: true }),
    ])
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(api.mediaGroupList).toHaveBeenCalledTimes(0)
    preview.dispose()
  })

  it('7. 非法分类 ID 0 次调用', async () => {
    const api = installApi([
      makeCategory({ id: 'test-game', allowedResourceTypes: ['video'] }),
    ])
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(api.mediaGroupList).toHaveBeenCalledTimes(0)
    preview.dispose()
  })
})

// ---------------------------------------------------------------------------
// B 组：全局候选查询与稳定排序（§8.5.3 B）
// ---------------------------------------------------------------------------

function fourCategories(): CategoryRecord[] {
  return [1, 2, 3, 4].map((i) =>
    makeCategory({ id: customId(i), allowedResourceTypes: ['video'] }),
  )
}

describe('23A-08｜全局候选查询与稳定排序', () => {
  it('8. 4 个候选页前三页为空、第4页有组 → 展示第4页资源包，四页各查一次', async () => {
    const cats = fourCategories()
    const api = installApi(cats)
    const p4id = cats[3].id
    const group = makeGroup('g4', p4id, { displayName: '第四页资源包', members: [makeMember('video', 'v1', 'main')] })
    api.mediaGroupList.mockImplementation(async (input) => {
      if (input.pageId === p4id) return okList([group])
      return okList([])
    })
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.status.value).toBe('ready')
    expect(preview.packages.value).toHaveLength(1)
    expect(preview.packages.value[0].key).toBe('g4')
    expect(preview.packages.value[0].pageId).toBe(p4id)
    // 四页各查一次
    expect(api.mediaGroupList).toHaveBeenCalledTimes(4)
    for (const c of cats) {
      expect(api.mediaGroupList).toHaveBeenCalledWith({ pageId: c.id, limit: HOME_PACKAGE_PAGE_LIMIT, offset: 0 })
    }
    preview.dispose()
  })

  it('9. 第4页拥有全局最新组 → 排序后排第一', async () => {
    const cats = fourCategories()
    const api = installApi(cats)
    const p4id = cats[3].id
    const oldG = makeGroup('gOld', cats[0].id, { updatedAt: '2026-01-01T00:00:00.000Z', members: [makeMember('video', 'v1', 'main')] })
    const newG = makeGroup('gNew', p4id, { updatedAt: '2026-02-01T00:00:00.000Z', members: [makeMember('video', 'v2', 'main')] })
    api.mediaGroupList.mockImplementation(async (input) => {
      if (input.pageId === cats[0].id) return okList([oldG])
      if (input.pageId === p4id) return okList([newG])
      return okList([])
    })
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.packages.value[0].key).toBe('gNew')
    expect(preview.packages.value[0].title).toBe(newG.displayName)
    preview.dispose()
  })

  it('9a. 未命名组使用水合后的主资源名称，且保留本地化空名称回退', async () => {
    const pageId = 'videos'
    const api = installApi([makeCategory({ id: pageId, kind: 'system', allowedResourceTypes: ['video'] })], { sqlite: true })
    const group = makeGroup('g-unnamed', pageId, {
      displayName: '  ',
      canonicalGroupKey: 'videos::manual::mg_private',
      members: [makeMember('video', 'v-main', 'main')],
    })
    api.mediaGroupList.mockImplementation(async input => (input.pageId === pageId ? okList([group]) : okList([])))
    api.sqliteGetPageData!.mockImplementation(async () => ({ ok: true, data: [{ id: 'v-main', resourceType: 'video', name: '海岸慢镜' }] }))

    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.packages.value[0].title).toBe('海岸慢镜')
    expect(preview.packages.value[0].title).not.toContain('mg_private')
    preview.dispose()

    const card = mountCard(makePackagePreview({ title: '' }))
    expect(card.find('.home-package-card__title').text()).toBe(i18n.global.t('common.mediaGroups.unnamed'))
    expect(card.find('.home-package-card__title').attributes('title')).toBe(i18n.global.t('common.mediaGroups.unnamed'))
    card.unmount()
  })

  it('9b. 没有 main 角色时不把其他成员名称当作组标题', async () => {
    const pageId = 'videos'
    const api = installApi([makeCategory({ id: pageId, kind: 'system', allowedResourceTypes: ['video'] })], { sqlite: true })
    const group = makeGroup('g-no-main', pageId, {
      displayName: '',
      members: [makeMember('video', 'v-gallery', 'gallery')],
      hasMain: false,
    })
    api.mediaGroupList.mockImplementation(async input => (input.pageId === pageId ? okList([group]) : okList([])))
    api.sqliteGetPageData!.mockImplementation(async () => ({ ok: true, data: [{ id: 'v-gallery', name: '不应作为标题的成员' }] }))

    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.packages.value[0].title).toBe('')
    expect(preview.packages.value[0].mainPreview?.name).toBe('不应作为标题的成员')
    preview.dispose()
  })

  it('9c. 封面优先预览时，标题仍独立取真实 main 名称；main 行缺失则回退本地化未命名', async () => {
    const pageId = 'videos'
    const members = [
      makeMember('singleImage', 'cover', 'cover', 0),
      ...Array.from({ length: 4 }, (_, index) => makeMember('singleImage', `gallery-${index}`, 'gallery', index + 1)),
      makeMember('video', 'main-video', 'main', 5),
    ]
    const group = makeGroup('g-cover-main-title', pageId, { displayName: '  ', members })
    const categories = [makeCategory({ id: pageId, kind: 'system', allowedResourceTypes: ['video'] })]
    const imageRows = [
      { id: 'cover', resourceType: 'singleImage', name: '审计独立封面' },
      ...Array.from({ length: 4 }, (_, index) => ({ id: `gallery-${index}`, resourceType: 'singleImage', name: `图库 ${index}` })),
    ]

    const apiWithMain = installApi(categories, { sqlite: true })
    apiWithMain.mediaGroupList.mockImplementation(async input => (input.pageId === pageId ? okList([group]) : okList([])))
    apiWithMain.sqliteGetPageData!.mockImplementation(async target => ({
      ok: true,
      data: target === 'single-image' ? imageRows : target === 'videos' ? [{ id: 'main-video', resourceType: 'video', name: '海岸慢镜' }] : [],
    }))
    const withMain = useHomePackagePreview()
    await withMain.load()
    const currentPackage = withMain.packages.value[0]
    expect(currentPackage.title).toBe('海岸慢镜')
    expect(currentPackage.mainPreview?.name).toBe('审计独立封面')
    expect(currentPackage.representativeMembers.some(member => member.resourceId === 'main-video')).toBe(false)
    const card = mountCard(currentPackage)
    expect(card.find('.home-package-card__title').text()).toBe('海岸慢镜')
    card.unmount()
    withMain.dispose()

    const apiMissingMainRow = installApi(categories, { sqlite: true })
    apiMissingMainRow.mediaGroupList.mockImplementation(async input => (input.pageId === pageId ? okList([group]) : okList([])))
    apiMissingMainRow.sqliteGetPageData!.mockImplementation(async target => ({
      ok: true,
      data: target === 'single-image' ? imageRows : [],
    }))
    const missingMainRow = useHomePackagePreview()
    await missingMainRow.load()
    const missingPackage = missingMainRow.packages.value[0]
    expect(missingPackage.title).toBe('')
    expect(missingPackage.mainPreview?.name).toBe('审计独立封面')
    const unnamedCard = mountCard(missingPackage)
    expect(unnamedCard.find('.home-package-card__title').text()).toBe(i18n.global.t('common.mediaGroups.unnamed'))
    unnamedCard.unmount()
    missingMainRow.dispose()
  })

  it('10. 候选页 7 个、并发上限 3 → 任意时刻 maxInFlight <= 3', async () => {
    const cats = Array.from({ length: 7 }, (_, i) =>
      makeCategory({ id: customId(i), allowedResourceTypes: ['video'] }),
    )
    const api = installApi(cats)
    let inFlight = 0
    let maxInFlight = 0
    const callDefers: Array<{ input: { pageId: string; limit: number; offset: number }; d: ReturnType<typeof deferred> }> = []
    api.mediaGroupList = vi.fn((input: { pageId: string; limit: number; offset: number }) => {
      const d = deferred<{ ok: true; data: MediaGroupData[] }>()
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      callDefers.push({ input, d })
      d.promise.finally(() => { inFlight -= 1 })
      return d.promise
    })
    const preview = useHomePackagePreview()
    const loadPromise = preview.load()
    // 让 categoryList + 前 3 个查询开始
    await flushPromises()
    expect(maxInFlight).toBeGreaterThanOrEqual(1)
    expect(maxInFlight).toBeLessThanOrEqual(HOME_PACKAGE_QUERY_CONCURRENCY)
    // 释放一个，泵下一个
    callDefers[0].d.resolve(okList([]))
    await flushPromises()
    expect(maxInFlight).toBeLessThanOrEqual(HOME_PACKAGE_QUERY_CONCURRENCY)
    // 逐步释放全部（含泵过程中新出现的调用），直至完成
    const resolved = new Set<number>()
    for (let guard = 0; guard < 200; guard++) {
      const pending = callDefers
        .map((c, idx) => ({ c, idx }))
        .filter(({ idx }) => !resolved.has(idx))
      if (pending.length === 0) break
      for (const { c, idx } of pending) {
        resolved.add(idx)
        c.d.resolve(okList([]))
      }
      await flushPromises()
    }
    await loadPromise
    await flushPromises()
    expect(maxInFlight).toBeLessThanOrEqual(HOME_PACKAGE_QUERY_CONCURRENCY)
    preview.dispose()
  })

  it('11. 7 个候选 pageId 每个最终恰查询一次（总调用数 = 候选数）', async () => {
    const cats = Array.from({ length: 7 }, (_, i) =>
      makeCategory({ id: customId(i), allowedResourceTypes: ['video'] }),
    )
    const api = installApi(cats)
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(api.mediaGroupList).toHaveBeenCalledTimes(7)
    const perId = new Map<string, number>()
    for (const call of api.mediaGroupList.mock.calls) {
      const id = (call[0] as { pageId: string }).pageId
      perId.set(id, (perId.get(id) ?? 0) + 1)
    }
    for (const c of cats) {
      expect(perId.get(c.id)).toBe(1)
    }
    preview.dispose()
  })

  it('12. 部分页面失败：成功结果保留、failedPageIds 记录、状态为 partial、不进入整体错误态', async () => {
    const cats = [1, 2, 3, 4, 5].map((i) =>
      makeCategory({ id: customId(i), allowedResourceTypes: ['video'] }),
    )
    const api = installApi(cats)
    const okG = makeGroup('gOk', cats[0].id, { members: [makeMember('video', 'v1', 'main')] })
    api.mediaGroupList.mockImplementation(async (input) => {
      if (input.pageId === cats[0].id) return okList([okG])
      if (input.pageId === cats[1].id || input.pageId === cats[2].id) return failList('DATABASE_ERROR')
      return okList([])
    })
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.status.value).toBe('partial')
    expect(preview.failedPageIds.value).toEqual([cats[1].id, cats[2].id])
    expect(preview.packages.value).toHaveLength(1)
    expect(preview.packages.value[0].key).toBe('gOk')
    preview.dispose()
  })

  it('13. 重试只重试失败页；成功页不重复；重复点击幂等；全部成功后回到 ready', async () => {
    const cats = [1, 2, 3, 4, 5].map((i) =>
      makeCategory({ id: customId(i), allowedResourceTypes: ['video'] }),
    )
    const api = installApi(cats)
    const okG = makeGroup('gOk', cats[0].id, { members: [makeMember('video', 'v1', 'main')] })
    const failPages = new Set([cats[1].id, cats[2].id])
    api.mediaGroupList.mockImplementation(async (input) => {
      if (input.pageId === cats[0].id) return okList([okG])
      if (failPages.has(input.pageId)) return failList('DATABASE_ERROR')
      return okList([])
    })
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.status.value).toBe('partial')
    const successPageId = cats[0].id
    const successCalls = api.mediaGroupList.mock.calls.filter(
      (c) => (c[0] as { pageId: string }).pageId === successPageId,
    ).length
    expect(successCalls).toBe(1)

    // 让失败页在重试时成功
    failPages.clear()
    const gRetried = makeGroup('gRetry', cats[1].id, { members: [makeMember('video', 'v2', 'main')] })
    api.mediaGroupList.mockImplementation(async (input) => {
      if (input.pageId === cats[0].id) return okList([okG])
      if (input.pageId === cats[1].id) return okList([gRetried])
      return okList([])
    })
    await preview.retry()
    await flushPromises()
    expect(preview.status.value).toBe('ready')
    expect(preview.failedPageIds.value).toEqual([])
    // 成功页没有被重复查询
    const successCallsAfter = api.mediaGroupList.mock.calls.filter(
      (c) => (c[0] as { pageId: string }).pageId === successPageId,
    ).length
    expect(successCallsAfter).toBe(1)
    // 全部成功后结果按全局排序重算：包含重试得到的组
    expect(preview.packages.value.map((p) => p.key)).toContain('gRetry')

    // 重复点击重试幂等（ready 后 retry 不再发新请求）
    const totalBefore = api.mediaGroupList.mock.calls.length
    await preview.retry()
    expect(api.mediaGroupList.mock.calls.length).toBe(totalBefore)
    preview.dispose()
  })

  it('14. updatedAt 相同的跨页与同页组按 group.id ASC 稳定排序', async () => {
    const cats = [1, 2].map((i) =>
      makeCategory({ id: customId(i), allowedResourceTypes: ['video'] }),
    )
    const api = installApi(cats)
    const sameTime = '2026-06-01T00:00:00.000Z'
    const gB = makeGroup('gB', cats[0].id, { updatedAt: sameTime, members: [makeMember('video', 'vB', 'main')] })
    const gA = makeGroup('gA', cats[1].id, { updatedAt: sameTime, members: [makeMember('video', 'vA', 'main')] })
    const gD = makeGroup('gD', cats[1].id, { updatedAt: sameTime, members: [makeMember('video', 'vD', 'main')] })
    api.mediaGroupList.mockImplementation(async (input) => {
      if (input.pageId === cats[0].id) return okList([gB])
      if (input.pageId === cats[1].id) return okList([gA, gD])
      return okList([])
    })
    const preview = useHomePackagePreview()
    await preview.load()
    // DISPLAY_COUNT=2，排序后应为 gA, gB（id ASC；gD 第三位被截掉）
    // 但需先证明稳定排序发生在截断前：先取前2 = gA,gB
    expect(preview.packages.value.map((p) => p.key)).toEqual(['gA', 'gB'])
    preview.dispose()
  })

  it('15. 截断发生于“去重→全局排序”之后，而不是按页面顺序截断', async () => {
    const cats = [1, 2].map((i) =>
      makeCategory({ id: customId(i), allowedResourceTypes: ['video'] }),
    )
    const api = installApi(cats)
    const gOld = makeGroup('gOld', cats[0].id, { updatedAt: '2026-01-01T00:00:00.000Z', members: [makeMember('video', 'vO', 'main')] })
    const gNewest = makeGroup('gNewest', cats[1].id, { updatedAt: '2026-03-01T00:00:00.000Z', members: [makeMember('video', 'vN', 'main')] })
    const gMid = makeGroup('gMid', cats[1].id, { updatedAt: '2026-02-01T00:00:00.000Z', members: [makeMember('video', 'vM', 'main')] })
    // 第2页第2条（gMid）较新于第1页首条（gOld）：若按页顺序截断每页首条会漏掉 gMid
    api.mediaGroupList.mockImplementation(async (input) => {
      if (input.pageId === cats[0].id) return okList([gOld])
      if (input.pageId === cats[1].id) return okList([gNewest, gMid])
      return okList([])
    })
    const preview = useHomePackagePreview()
    await preview.load()
    // 全局排序：gNewest, gMid, gOld → 截取前2 = gNewest, gMid（证明非页面顺序截断）
    expect(preview.packages.value.map((p) => p.key)).toEqual(['gNewest', 'gMid'])
    preview.dispose()
  })

  it('16. 全部候选页面失败 → 整体错误态且可重试（重试真实重发全部候选）', async () => {
    const cats = [1, 2, 3].map((i) =>
      makeCategory({ id: customId(i), allowedResourceTypes: ['video'] }),
    )
    const api = installApi(cats)
    api.mediaGroupList.mockImplementation(async () => failList('DATABASE_ERROR'))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.status.value).toBe('error')
    expect(preview.errorCode.value).toBe('ALL_PAGES_FAILED')
    expect(preview.packages.value).toEqual([])
    const firstCalls = api.mediaGroupList.mock.calls.length
    expect(firstCalls).toBe(3)

    // 重试：改用成功，重发全部候选（因为整体错误态重试走全量 load）
    api.mediaGroupList.mockImplementation(async () => okList([]))
    await preview.retry()
    await flushPromises()
    expect(preview.status.value).toBe('ready')
    expect(api.mediaGroupList.mock.calls.length).toBe(6)
    preview.dispose()
  })

  it('17. categoryList 失败 → mediaGroupList 调用 0 次、分区错误态可重试', async () => {
    const api = installApi([makeCategory({ id: 'videos', kind: 'system', allowedResourceTypes: ['video'] })])
    api.categoryList.mockResolvedValue({ ok: false, code: 'DATABASE_ERROR', message: 'x' })
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.status.value).toBe('error')
    expect(api.mediaGroupList).toHaveBeenCalledTimes(0)
    // 重试走全量 load，categoryList 成功后可正常查询
    api.categoryList.mockResolvedValue(okCategories([makeCategory({ id: 'videos', kind: 'system', allowedResourceTypes: ['video'] })]))
    await preview.retry()
    await flushPromises()
    expect(preview.status.value).toBe('ready')
    expect(api.mediaGroupList).toHaveBeenCalledTimes(1)
    preview.dispose()
  })

  it('18. 全部候选页成功但为空 → 稳定空状态零假卡', async () => {
    const api = installApi(fourCategories())
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.status.value).toBe('ready')
    expect(preview.packages.value).toEqual([])
    preview.dispose()
  })

  it('19. 正常流程 RESOURCE_TYPE_MISMATCH 为 0 次', async () => {
    const api = installApi([
      makeCategory({ id: 'videos', kind: 'system', allowedResourceTypes: ['video'] }),
      makeCategory({ id: 'custom-1411111111-abcdef12', kind: 'custom', allowedResourceTypes: ['video'] }),
    ])
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.resourceTypeMismatchCount.value).toBe(0)
    preview.dispose()
  })

  it('20. 不变式：PAGE_LIMIT >= DISPLAY_COUNT 且在 1~200；所有调用显式携带 limit 与 offset=0', async () => {
    expect(HOME_PACKAGE_PAGE_LIMIT).toBeGreaterThanOrEqual(HOME_PACKAGE_DISPLAY_COUNT)
    expect(HOME_PACKAGE_PAGE_LIMIT).toBeGreaterThanOrEqual(1)
    expect(HOME_PACKAGE_PAGE_LIMIT).toBeLessThanOrEqual(200)
    const api = installApi(fourCategories())
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    for (const call of api.mediaGroupList.mock.calls) {
      const input = call[0] as { pageId: string; limit?: number; offset?: number }
      expect(input.limit).toBe(HOME_PACKAGE_PAGE_LIMIT)
      expect(input.offset).toBe(0)
    }
    preview.dispose()
  })

  it('21. 在途时卸载晚到结果零写入；连续两次刷新旧代次结果丢弃', async () => {
    const api = installApi([makeCategory({ id: 'videos', kind: 'system', allowedResourceTypes: ['video'] })])
    const callDefers: Array<{ input: { pageId: string }; d: ReturnType<typeof deferred> }> = []
    api.mediaGroupList = vi.fn((input: { pageId: string }) => {
      const d = deferred<{ ok: true; data: MediaGroupData[] }>()
      callDefers.push({ input, d })
      return d.promise
    })
    const groupA = makeGroup('gA', 'videos', { members: [makeMember('video', 'vA', 'main')] })
    const groupB = makeGroup('gB', 'videos', { members: [makeMember('video', 'vB', 'main')] })

    const preview = useHomePackagePreview()
    const first = preview.load()
    await flushPromises()
    // 第二次刷新（新代次）
    const second = preview.load()
    await flushPromises()
    expect(callDefers.length).toBe(2)
    // 释放第二次（最新代次）为 gB
    callDefers[1].d.resolve(okList([groupB]))
    await second
    await flushPromises()
    expect(preview.status.value).toBe('ready')
    expect(preview.packages.value.map((p) => p.key)).toEqual(['gB'])

    // 释放第一次（旧代次）晚到为 gA：必须被丢弃
    callDefers[0].d.resolve(okList([groupA]))
    await first
    await flushPromises()
    expect(preview.packages.value.map((p) => p.key)).toEqual(['gB'])

    // 在途时卸载：晚到结果零写入
    callDefers.length = 0
    const third = preview.load()
    await flushPromises()
    preview.dispose()
    callDefers[0].d.resolve(okList([groupA]))
    await third
    await flushPromises()
    expect(preview.packages.value).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 卡片行为
// ---------------------------------------------------------------------------

/** 构造一张可直接喂给 HomePackageCard 的展示模型（纯夹具）。 */
function makePackagePreview(partial: Partial<HomePackagePreview>): HomePackagePreview {
  return {
    key: partial.key ?? 'g1',
    groupId: partial.groupId ?? 'g1',
    pageId: partial.pageId ?? 'videos',
    title: partial.title ?? '资源包标题',
    memberCount: partial.memberCount ?? 2,
    isMixed: partial.isMixed ?? false,
    mainPreview: partial.mainPreview ?? {
      resourceType: 'video',
      resourceId: 'v1',
      role: 'main',
      name: '主资源',
      cover: '',
      format: 'MP4',
      typeLabelKey: 'home.typeVideo',
      iconKey: 'video',
    },
    representativeMembers: partial.representativeMembers ?? [
      { resourceType: 'video', resourceId: 'v1', role: 'main', name: '主资源', cover: '', format: 'MP4', typeLabelKey: 'home.typeVideo', iconKey: 'video' },
    ],
    ...partial,
  }
}

function mountCard(pkg: HomePackagePreview) {
  return mount(HomePackageCard, {
    props: { packageData: pkg },
    global: { plugins: [i18n] },
  })
}

describe('23A-08｜资源包卡片行为', () => {
  it('无资源包：不渲染任何假卡/占位（ready 空态由 HomeView showPackageSection 收敛）', async () => {
    // 直接断言 composable 给出空数组；HomeView 模板在 ready+空时不渲染（showPackageSection=false）
    const api = installApi(fourCategories())
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.status.value).toBe('ready')
    expect(preview.packages.value).toEqual([])
    expect(preview.packages.value.length).toBe(0)
    preview.dispose()
  })

  it('单成员组：卡片显示 1 个成员、无混合标签、成员数正确', () => {
    const pkg = makePackagePreview({
      memberCount: 1,
      isMixed: false,
      representativeMembers: [
        { resourceType: 'video', resourceId: 'v1', role: 'main', name: '单个视频', cover: '', format: 'MP4', typeLabelKey: 'home.typeVideo', iconKey: 'video' },
      ],
    })
    const w = mountCard(pkg)
    expect(w.findAll('.home-package-card__member')).toHaveLength(1)
    expect(w.find('.home-package-card__mixed').exists()).toBe(false)
    expect(w.text()).toContain('1')
    expect(w.text()).toContain(i18n.global.t('home.packageViewAll', { n: 1 }))
    w.unmount()
  })

  it('异构成员显示混合标签；同构成员不显示', () => {
    const mixed = makePackagePreview({
      isMixed: true,
      representativeMembers: [
        { resourceType: 'video', resourceId: 'v1', role: 'main', name: '视频', cover: '', format: 'MP4', typeLabelKey: 'home.typeVideo', iconKey: 'video' },
        { resourceType: 'manga', resourceId: 'm1', role: 'gallery', name: '漫画', cover: '', format: 'JPG', typeLabelKey: 'home.typeManga', iconKey: 'manga' },
      ],
    })
    const wMixed = mountCard(mixed)
    expect(wMixed.find('.home-package-card__mixed').exists()).toBe(true)
    expect(wMixed.text()).toContain(i18n.global.t('home.packageMixed'))
    wMixed.unmount()

    const homo = makePackagePreview({
      isMixed: false,
      representativeMembers: [
        { resourceType: 'video', resourceId: 'v1', role: 'main', name: '视频A', cover: '', format: 'MP4', typeLabelKey: 'home.typeVideo', iconKey: 'video' },
        { resourceType: 'video', resourceId: 'v2', role: 'alternateVideo', name: '视频B', cover: '', format: 'MP4', typeLabelKey: 'home.typeVideo', iconKey: 'video' },
      ],
    })
    const wHomo = mountCard(homo)
    expect(wHomo.find('.home-package-card__mixed').exists()).toBe(false)
    expect(wHomo.text()).not.toContain(i18n.global.t('home.packageMixed'))
    wHomo.unmount()
  })

  it('未展示成员/任何成员离线都不能产生虚假的“部分可用”标签；卡片不再消费 partialAvailable', () => {
    // 展示模型不再携带 partialAvailable（可用性探测已移除，未探测不构造“部分可用”结论）
    const pkg = makePackagePreview({
      representativeMembers: [
        { resourceType: 'video', resourceId: 'v1', role: 'main', name: '视频A', cover: '', format: 'MP4', typeLabelKey: 'home.typeVideo', iconKey: 'video' },
        { resourceType: 'video', resourceId: 'v2', role: 'alternateVideo', name: '视频B', cover: '', format: 'MP4', typeLabelKey: 'home.typeVideo', iconKey: 'video' },
      ],
    })
    expect('partialAvailable' in pkg).toBe(false)
    const w = mountCard(pkg)
    // 卡片不再渲染“部分可用”标签，也不消费 partialAvailable
    expect(w.find('.home-package-card__partial').exists()).toBe(false)
    expect(w.text()).not.toContain(i18n.global.t('home.packagePartialAvailable'))
    w.unmount()
  })

  it('长标题、Unicode、封面失败回退占位图标（不显示破图）', async () => {
    const pkg = makePackagePreview({
      title: '这是一个非常非常非常冗长的资源包标题，用来验证省略与换行不会破坏布局 · すごい長いタイトル · ゲーム・漫画のパック',
      mainPreview: { resourceType: 'video', resourceId: 'v1', role: 'cover', name: '主预览', cover: 'bad://broken-cover.jpg', format: 'MP4', typeLabelKey: 'home.typeVideo', iconKey: 'video' },
      representativeMembers: [],
    })
    const w = mountCard(pkg)
    const title = w.find('.home-package-card__title')
    expect(title.attributes('title')).toBe(pkg.title)
    // 封面加载失败 → 触发 error 事件 → 回退图标（无破图 img）
    const img = w.find('.home-package-card__main-img')
    if (img.exists()) {
      img.trigger('error')
      await flushPromises()
    }
    // 长标题仍有 title 完整值且不吞掉布局
    expect(w.find('.home-package-card__main-fallback').exists()).toBe(true)
    w.unmount()
  })

  it('点击卡片只发出 select/查看事件，不播放、不启动、不打开成员（相关调用 0 次）', async () => {
    const api = installApi([], { sqlite: true })
    const pkg = makePackagePreview({})
    const w = mountCard(pkg)
    await w.find('.home-package-card__body').trigger('click')
    const emitted = w.emitted('select')
    expect(emitted).toBeTruthy()
    expect(emitted?.[0]?.[0]).toMatchObject({ key: 'g1' })
    // 无任何播放/启动/打开/保存相关登录
    expect(api.mediaGroupList).not.toHaveBeenCalled()
    expect(api.resolveResourcePath).not.toHaveBeenCalled()
    w.unmount()
    vi.unstubAllGlobals()
  })

  it('四语言 home.json 键树完全一致且包含本轮全部新键', () => {
    const keys = Object.keys(zhCNHome).sort()
    for (const home of [zhTWHome, enHome, jaHome]) {
      expect(Object.keys(home).sort()).toEqual(keys)
    }
    for (const key of [
      'packagePreview', 'packageLoading', 'packageLoadFailed', 'packagePartialNotice',
      'noPackages', 'packageMixed', 'packageMemberCount', 'packageViewAll',
    ]) {
      expect(keys).toContain(key)
    }
  })

  it('mixed / 错误 / 空状态与重试具有可访问语义（DOM/role 断言）', () => {
    const pkg = makePackagePreview({})
    const w = mountCard(pkg)
    // 混合标签使用 role="status"
    const mixed = makePackagePreview({ isMixed: true })
    const wm = mountCard(mixed)
    expect(wm.find('.home-package-card__mixed').attributes('role')).toBe('status')
    // 卡主体是 button，有可访问名
    expect(w.find('.home-package-card__body').attributes('role')).toBeUndefined()
    expect(w.find('.home-package-card__body').attributes('aria-label')).toBeTruthy()
    // 查看全部按钮为显式 button + aria-label
    expect(w.find('.home-package-card__view-all').attributes('aria-label')).toBeTruthy()
    w.unmount()
    wm.unmount()
  })
})

// ---------------------------------------------------------------------------
// 可用性边界（P1-1：移除越界列表级探测，不构造“部分可用”结论）
// ---------------------------------------------------------------------------

describe('23A-08｜可用性边界（不批量探测、不构造部分可用结论）', () => {
  it('1. 首页资源包 load 后 resolveResourcePath 调用 0 次', async () => {
    const api = installApi([makeCategory({ id: 'videos', kind: 'system', allowedResourceTypes: ['video'] })])
    api.mediaGroupList.mockImplementation(async () => okList([]))
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.status.value).toBe('ready')
    expect(api.resolveResourcePath).not.toHaveBeenCalled()
    preview.dispose()
  })

  it('2. 两张卡、多成员时 resolveResourcePath 仍为 0 次', async () => {
    const cats = fourCategories()
    const api = installApi(cats)
    const g1 = makeGroup('g1', cats[0].id, { members: [makeMember('video', 'v1', 'main'), makeMember('manga', 'm1', 'gallery')] })
    const g2 = makeGroup('g2', cats[1].id, { members: [makeMember('audio', 'a1', 'audioTrack'), makeMember('other', 'o1', 'attachment')] })
    api.mediaGroupList.mockImplementation(async (input) => {
      if (input.pageId === cats[0].id) return okList([g1])
      if (input.pageId === cats[1].id) return okList([g2])
      return okList([])
    })
    const preview = useHomePackagePreview()
    await preview.load()
    expect(preview.packages.value.length).toBe(2)
    expect(api.resolveResourcePath).not.toHaveBeenCalled()
    preview.dispose()
  })

  it('3. 部分查询失败的 partial 状态保留；packagePartialNotice 语义为“查询失败”而非成员离线', async () => {
    const cats = [1, 2, 3].map((i) => makeCategory({ id: customId(i), allowedResourceTypes: ['video'] }))
    const api = installApi(cats)
    const okG = makeGroup('g1', cats[0].id)
    api.mediaGroupList.mockImplementation(async (input) => {
      if (input.pageId === cats[0].id) return okList([okG])
      if (input.pageId === cats[1].id) return failList('DATABASE_ERROR')
      return okList([])
    })
    const preview = useHomePackagePreview()
    await preview.load()
    // 查询失败仍进入 partial（页面查询失败语义），不是成员离线语义
    expect(preview.status.value).toBe('partial')
    expect(preview.failedPageIds.value).toEqual([cats[1].id])
    // packagePartialNotice 键在四语言保留且非空（查询失败提示，不是“部分可用”）
    for (const home of [zhCNHome, zhTWHome, enHome, jaHome]) {
      const v = (home as Record<string, unknown>)['packagePartialNotice']
      expect(typeof v).toBe('string')
      expect((v as string).length).toBeGreaterThan(0)
    }
    expect((zhCNHome as Record<string, unknown>)['packagePartialAvailable']).toBeUndefined()
    preview.dispose()
  })
})

// ---------------------------------------------------------------------------
// 格式派生（P2-1：Windows/Unix 双分隔符 + 转义点号；复用 HomeFavoriteGrid 已验证口径）
// ---------------------------------------------------------------------------

describe('23A-08｜格式派生（真实 composable 路径）', () => {
  /** 构造单一资源包，成员 resourcePath 由调用方指定，返回 load 后的 preview。 */
  async function loadWithResourcePath(resourcePath: string | undefined) {
    const pageId = 'videos'
    const api = installApi([makeCategory({ id: pageId, kind: 'system', allowedResourceTypes: ['video'] })])
    const group = makeGroup('g1', pageId, { members: [makeMember('video', 'v1', 'main')] })
    api.mediaGroupList.mockImplementation(async (input) => (input.pageId === pageId ? okList([group]) : okList([])))
    const row: Record<string, unknown> = { id: 'v1', name: '影片' }
    if (resourcePath !== undefined) row['resourcePath'] = resourcePath
    api.sqliteGetPageData = vi.fn(async () => ({ ok: true, data: [row] }))
    const preview = useHomePackagePreview()
    await preview.load()
    return preview
  }

  it('6. Windows 有扩展名路径 → MP4', async () => {
    const p = await loadWithResourcePath('C:\\media\\movie.mp4')
    expect(p.status.value).toBe('ready')
    expect(p.packages.value).toHaveLength(1)
    expect(p.packages.value[0].mainPreview.format).toBe('MP4')
    p.dispose()
  })

  it('7. Windows 无扩展名路径（README）→ 空', async () => {
    const p = await loadWithResourcePath('C:\\media\\README')
    expect(p.packages.value[0].mainPreview.format).toBe('')
    p.dispose()
  })

  it('8. 尾随点（file.）→ 空', async () => {
    const p = await loadWithResourcePath('C:\\media\\file.')
    expect(p.packages.value[0].mainPreview.format).toBe('')
    p.dispose()
  })

  it('9. Unix 路径（/mnt/media/book.epub）→ EPUB', async () => {
    const p = await loadWithResourcePath('/mnt/media/book.epub')
    expect(p.packages.value[0].mainPreview.format).toBe('EPUB')
    p.dispose()
  })

  it('10. 无 resourcePath → 空（卡片不得显示伪格式）', async () => {
    const p = await loadWithResourcePath(undefined)
    expect(p.packages.value[0].mainPreview.format).toBe('')
    p.dispose()
  })
})

// ---------------------------------------------------------------------------
// 源码门禁
// ---------------------------------------------------------------------------

describe('23A-08｜源码门禁', () => {
  it('composable：候选 pageId 无查询前截断（候选推导函数内无 slice），无无界 Promise.all', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/composables/useHomePackagePreview.ts'), 'utf-8')
    // 候选集合必须完整交给查询；候选推导函数 deriveCandidates 内不得出现任何 .slice( 截断
    const start = src.indexOf('function deriveCandidates')
    const end = src.indexOf('function globalGroupCompare')
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    expect(src.slice(start, end)).not.toContain('.slice(')
    // 无无界并发批量请求；有限 worker 池可等待全部结果 settled。
    expect(src).not.toContain('Promise.all(')
    expect(src).toContain('HOME_PACKAGE_QUERY_CONCURRENCY')
  })

  it('composable：无新增 invoke 通道、无硬编码假资源包、无 Emoji 正式图标、六类类型逃逸为零', () => {
    const join = (head: string, tail: string) => head + tail
    const forbiddenType = [
      join('any', '[]'),
      join(':', ' any'),
      join('as ', 'any'),
      join('unknown ', 'as'),
      join('@ts-', 'ignore'),
      join('@ts-', 'nocheck'),
    ]
    const src = readFileSync(resolve(process.cwd(), 'src/composables/useHomePackagePreview.ts'), 'utf-8')
    expect(src).not.toContain('invoke(')
    expect(src).not.toContain('ipcRenderer')
    // 禁止越界可用性依赖（列表级不批量探测；本阶段无可用性探测/StorageBinding/类型逃逸）
    for (const needle of [
      'StorageBinding', 'resolveResourceAvailability', 'resolveResourcePath',
      'ResourceAvailabilityService', 'as StorageBinding',
    ]) {
      expect(src, 'composable 含 ' + needle).not.toContain(needle)
    }
    // 禁止示例假资源包（目标图示例名：夏日物语 / 星之彼端 / 12 个资源作为字面假数据）
    for (const fake of ['夏日物语', '星之彼端', '混合包 · 12']) {
      expect(src).not.toContain(fake)
    }
    expect(forbiddenType.filter((needle) => src.includes(needle))).toEqual([])
    expect(containsEmoji(src)).toBe(false)
  })

  it('HomePackageCard：纯展示，不调用 Electron API、不播放/启动/打开成员、不导航', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/home/HomePackageCard.vue'), 'utf-8')
    for (const forbidden of [
      'electronAPI', 'invoke(', 'ipcRenderer', 'router', 'navigateTo',
      'activityAdd', 'sqliteSaveResource', 'openVideoWindow', 'launchGame',
      'openExternal', 'openFileFolder', 'GlobalAudioPlayer', 'saveData',
      'mediaGroupList', 'mediaGroupGetByResource',
      'partialAvailable', 'resolveResourcePath', 'resolveResourceAvailability', 'StorageBinding',
    ]) {
      expect(src, 'HomePackageCard 含 ' + forbidden).not.toContain(forbidden)
    }
    expect(containsEmoji(src)).toBe(false)
  })
})
