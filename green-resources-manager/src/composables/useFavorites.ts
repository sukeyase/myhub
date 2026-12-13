/**
 * Phase 12: 收藏中心数据与筛选 composable
 *
 * 职责：
 * - 构建有序可导航 pageIds（与动态路由同源：pageConfigManager.getPages() 过滤 isHidden）
 * - 调用 favoritesList、经 resourceTypeRegistry 水合真实资源类实例
 * - 名称 / 类型 / tag 组合筛选（AND）
 * - 跨窗口广播：false → 按 (规范身份, id) 完整键即时移除；
 *   true → 防抖合并整体重载（300ms 窗口）；重载失败保持现有列表
 * - 卸载清理：debounce timer + 广播 disposer + 存活 flag 丢弃晚到结果
 */

import { ref, computed } from 'vue'
import { applyMediaCoverUpdate } from '../utils/applyMediaCoverUpdate'
import pageConfigManager from '../utils/PageConfigManager'
import { createResourceClassByTypeMap, CANONICAL_LEAF_TO_RAW_TYPE } from '../utils/resourceTypeRegistry'
import { isFavoritableResourceType } from '../utils/favoriteStatus'
import { createResourceReference, normalizeResourceType } from '../utils/resourceReference'
import type { ResourceReference } from '../types/resourceReference'
import { onFavoriteChanged, type FavoriteChangedPayload } from '../services/favoriteService'
import { Novel } from '@resources/novel.ts'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { pageConfigLoader } from '../configs/pages/PageConfigLoader.ts'

export interface HydratedFavorite {
  /** 水合后的真实资源类实例（MediaCard 直接消费） */
  resource: any
  /** 精确跳转引用 */
  reference: ResourceReference
  /** 规范身份（favorites-repository 返回的库内真实规范身份） */
  canonicalType: string
}

/** 规范身份 → 内置 pageId（用于类型显示名；与 GRV 既有映射同源同值） */
const CANONICAL_TYPE_TO_BUILTIN_PAGE: Record<string, string> = {
  games: 'games',
  software: 'software',
  manga: 'images',
  singleImage: 'single-image',
  video: 'videos',
  videoFolder: 'anime-series',
  novel: 'novels',
  website: 'websites',
  audio: 'audio',
  other: 'other',
}

const RELOAD_DEBOUNCE_MS = 300

export function useFavorites() {
  const rawItems = ref<HydratedFavorite[]>([])
  const loading = ref(false)
  const loadError = ref('')
  const truncated = ref(false)
  const total = ref(0)
  const skippedOrphans = ref(0)
  const skippedInvalidRows = ref(0)
  const skippedPageIds = ref<string[]>([])
  /** 广播触发的重载失败（非阻断提示条，保持现有列表） */
  const reloadFailed = ref(false)

  const nameQuery = ref('')
  const selectedTypes = ref<string[]>([])
  const selectedTags = ref<string[]>([])

  let alive = true
  let reloadTimer: ReturnType<typeof setTimeout> | null = null
  let disposeBroadcast: (() => void) | null = null
  let disposeCoverBroadcast: (() => void) | undefined
  let disposeNameBroadcast: (() => void) | undefined
  let pendingMetadata: Map<string, { name?: string; author?: string }> | undefined
  let requestVersion = 0
  const classMap = createResourceClassByTypeMap()

  function isCurrentRequest(version: number): boolean {
    return alive && requestVersion === version
  }

  function tagsOf(resource: any): string[] {
    const raw = BaseResources.extractPrimitiveValue(resource?.tags?.value ?? resource?.tags)
    return Array.isArray(raw) ? raw.map((t: any) => String(t)) : []
  }

  function nameOf(resource: any): string {
    const raw = BaseResources.extractPrimitiveValue(resource?.name?.value ?? resource?.name)
    return typeof raw === 'string' ? raw : ''
  }

  /** 类型显示名：规范身份 → 内置页配置名；缺失回退规范串 */
  function typeDisplayName(canonicalType: string): string {
    const pageId = CANONICAL_TYPE_TO_BUILTIN_PAGE[canonicalType]
    if (pageId) {
      const config = pageConfigLoader.getPageConfig(pageId)
      if (config?.name) return config.name
    }
    return canonicalType
  }

  /** 有序可导航 pageIds（默认页 + 自定义页，过滤隐藏页；与动态路由同源） */
  async function buildNavigablePageIds(): Promise<string[]> {
    await pageConfigManager.init()
    const pages = await pageConfigManager.getPages()
    return pages.filter((p: any) => !p.isHidden).map((p: any) => p.id)
  }

  const metadataKey = (resourceType: string, resourceId: string) => JSON.stringify([resourceType, resourceId])

  function hydrateRow(row: { id: string; resourceType: string; pageId: string; jsonData: Record<string, unknown> }): HydratedFavorite | null {
    const reference = createResourceReference(row.id, row.resourceType, row.pageId)
    if (!reference) return null
    // 1) jsonData.resourceType 合法时优先使用真实模型类型；
    // 2) 字段缺失（合法旧数据）时，仅按仓储已验证的规范 row.resourceType
    //    经收藏类型白名单回退选择模型类；
    // 3) 未知或不支持收藏的身份没有白名单映射 → 拒绝，禁止降级成 Other。
    const rawTypeInJson = (row.jsonData as any)?.resourceType
    let rawType: string | undefined
    if (typeof rawTypeInJson === 'string' && rawTypeInJson !== '') {
      rawType = rawTypeInJson
    } else if (rawTypeInJson === undefined || rawTypeInJson === null) {
      rawType = row.resourceType === 'videoFolder' ? 'animation' : CANONICAL_LEAF_TO_RAW_TYPE[row.resourceType]
    }
    // 一致性防线：所选模型类型的规范身份必须等于仓储返回的规范身份
    // （容器/伪造 jsonData.resourceType 在此被拒；normalizeResourceType 对容器返回 '' 或异身份）
    if (rawType && normalizeResourceType(rawType) !== row.resourceType) {
      console.warn('[useFavorites] 类型身份不一致，跳过:', rawTypeInJson ?? row.resourceType, row.id)
      return null
    }
    const descriptor = rawType && isFavoritableResourceType(rawType) ? classMap[rawType] : undefined
    if (!descriptor || typeof (descriptor.resourceClass as any)?.fromJSON !== 'function') {
      console.warn('[useFavorites] 未知资源类型，跳过:', rawTypeInJson ?? row.resourceType, row.id)
      return null
    }
    try {
      const patch = pendingMetadata?.get(metadataKey(row.resourceType, row.id))
      const resource = (descriptor.resourceClass as any).fromJSON(
        patch ? { ...row.jsonData, ...patch } : row.jsonData,
      )
      // reference/canonicalType 恒保持仓储返回的规范身份
      return { resource, reference, canonicalType: row.resourceType }
    } catch (e) {
      console.warn('[useFavorites] 水合失败，跳过:', row.id, e)
      return null
    }
  }

  async function load(): Promise<void> {
    if (!alive) return
    const version = ++requestVersion
    const api = (window as any).electronAPI
    if (!api || typeof api.favoritesList !== 'function') {
      if (isCurrentRequest(version)) {
        loadError.value = 'API_NOT_AVAILABLE'
        loading.value = false
      }
      return
    }
    loading.value = true
    loadError.value = ''
    try {
      const pageIds = await buildNavigablePageIds()
      if (!isCurrentRequest(version)) return
      pendingMetadata = new Map()
      const result = await api.favoritesList({ pageIds })
      if (!isCurrentRequest(version)) return // 晚到结果丢弃
      if (!result || result.ok !== true || !result.data) {
        loadError.value = (result && result.code) || 'DATABASE_ERROR'
        return
      }
      const hydrated: HydratedFavorite[] = []
      for (const row of result.data.items) {
        const h = hydrateRow(row)
        if (h) hydrated.push(h)
      }
      rawItems.value = hydrated
      total.value = result.data.total
      truncated.value = result.data.truncated
      skippedOrphans.value = result.data.skippedOrphans
      skippedInvalidRows.value = result.data.skippedInvalidRows
      skippedPageIds.value = result.data.skippedPageIds || []
      reloadFailed.value = false
    } catch (e) {
      if (!isCurrentRequest(version)) return
      loadError.value = 'DATABASE_ERROR'
    } finally {
      if (isCurrentRequest(version)) {
        pendingMetadata = undefined
        loading.value = false
      }
    }
  }

  /** 广播触发的防抖重载：失败保持现有列表 + 非阻断提示 */
  function scheduleReload(): void {
    if (reloadTimer) clearTimeout(reloadTimer)
    reloadTimer = setTimeout(async () => {
      reloadTimer = null
      const api = (window as any).electronAPI
      if (!alive || !api || typeof api.favoritesList !== 'function') return
      const version = ++requestVersion
      // 后台重载取代较旧 load 的 loading 所有权，避免失效请求留下加载状态。
      loading.value = false
      try {
        const pageIds = await buildNavigablePageIds()
        if (!isCurrentRequest(version)) return
        pendingMetadata = new Map()
        const result = await api.favoritesList({ pageIds })
        if (!isCurrentRequest(version)) return
        if (!result || result.ok !== true || !result.data) {
          reloadFailed.value = true // 保持现有列表
          return
        }
        const hydrated: HydratedFavorite[] = []
        for (const row of result.data.items) {
          const h = hydrateRow(row)
          if (h) hydrated.push(h)
        }
        rawItems.value = hydrated
        total.value = result.data.total
        truncated.value = result.data.truncated
        skippedOrphans.value = result.data.skippedOrphans
        skippedInvalidRows.value = result.data.skippedInvalidRows
        skippedPageIds.value = result.data.skippedPageIds || []
        reloadFailed.value = false
      } catch (_) {
        if (isCurrentRequest(version)) reloadFailed.value = true
      } finally {
        if (isCurrentRequest(version)) {
          pendingMetadata = undefined
          loading.value = false
        }
      }
    }, RELOAD_DEBOUNCE_MS)
  }

  function handleBroadcast(payload: FavoriteChangedPayload): void {
    if (!alive) return
    if (payload.isFavorite === false) {
      // 使旧快照失效，避免重新放回该键；false 广播本身不发起查询。
      requestVersion += 1
      pendingMetadata = undefined
      loading.value = false
      // 按 (规范身份, resourceId) 完整键即时移除 —— 同 id 异身份不误删
      rawItems.value = rawItems.value.filter(
        (f: HydratedFavorite) => !(f.canonicalType === payload.resourceType && f.reference.resourceId === payload.resourceId)
      )
    } else {
      // 新收藏的完整行数据由整体重载获得；多条 true 广播防抖合并为一次
      scheduleReload()
    }
  }

  function subscribe(): void {
    disposeCoverBroadcast ??= window.electronAPI?.onMediaCoverUpdated?.(update => {
      if (!alive) return
      for (const item of rawItems.value) applyMediaCoverUpdate(item.resource, update)
    })
    disposeNameBroadcast ??= window.electronAPI?.onResourceNameChanged?.(update => {
      if (!alive || typeof update?.resourceId !== 'string' || typeof update.resourceType !== 'string') return
      const patch: { name?: string; author?: string } = {}
      if (typeof update.name === 'string') patch.name = update.name
      if (update.resourceType === 'novel' && typeof update.author === 'string') patch.author = update.author
      if (patch.name === undefined && patch.author === undefined) return
      const key = metadataKey(update.resourceType, update.resourceId)
      pendingMetadata?.set(key, { ...pendingMetadata.get(key), ...patch })
      for (const item of rawItems.value) {
        if (item.canonicalType !== update.resourceType || item.reference.resourceId !== update.resourceId) continue
        if (patch.name !== undefined) item.resource.name.value = patch.name
        if (patch.author !== undefined && item.resource instanceof Novel) item.resource.author.value = patch.author
      }
    })
    disposeBroadcast ??= onFavoriteChanged(handleBroadcast)
  }

  function dispose(): void {
    alive = false
    pendingMetadata = undefined
    disposeNameBroadcast?.()
    disposeNameBroadcast = undefined
    disposeCoverBroadcast?.()
    disposeCoverBroadcast = undefined
    if (reloadTimer) {
      clearTimeout(reloadTimer)
      reloadTimer = null
    }
    if (disposeBroadcast) {
      try { disposeBroadcast() } catch (_) { /* 忽略 */ }
      disposeBroadcast = null
    }
  }

  // ---- 名称 / 类型范围；供最终结果与 Tag 候选共用 ----
  const nameAndTypeFiltered = computed<HydratedFavorite[]>(() => {
    const q = nameQuery.value.trim().toLowerCase()
    return rawItems.value.filter((f: HydratedFavorite) => {
      if (q && !nameOf(f.resource).toLowerCase().includes(q)) return false
      if (selectedTypes.value.length > 0 && !selectedTypes.value.includes(f.canonicalType)) return false
      return true
    })
  })

  // ---- 组合筛选（名称 AND 类型 OR 集合 AND 所有已选 Tag） ----
  const filtered = computed<HydratedFavorite[]>(() => {
    return nameAndTypeFiltered.value.filter((f: HydratedFavorite) => {
      if (selectedTags.value.length > 0) {
        const tags = tagsOf(f.resource)
        if (!selectedTags.value.every((t: string) => tags.includes(t))) return false
      }
      return true
    })
  })

  /** 类型选项（含计数） */
  const typeOptions = computed(() => {
    const counts = new Map<string, number>()
    for (const f of rawItems.value) {
      counts.set(f.canonicalType, (counts.get(f.canonicalType) || 0) + 1)
    }
    return [...counts.entries()].map(([type, count]) => ({
      type,
      label: typeDisplayName(type),
      count,
    }))
  })

  /** tag 选项（含计数） */
  const tagOptions = computed(() => {
    const counts = new Map<string, number>()
    for (const f of nameAndTypeFiltered.value) {
      for (const t of new Set(tagsOf(f.resource))) {
        counts.set(t, (counts.get(t) || 0) + 1)
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([tag, count]) => ({ tag, count }))
  })

  function clearFilters(): void {
    nameQuery.value = ''
    selectedTypes.value = []
    selectedTags.value = []
  }

  return {
    // 状态
    rawItems, filtered, loading, loadError, reloadFailed,
    truncated, total, skippedOrphans, skippedInvalidRows, skippedPageIds,
    // 筛选
    nameQuery, selectedTypes, selectedTags, typeOptions, tagOptions, clearFilters,
    typeDisplayName,
    // 生命周期
    load, subscribe, dispose,
    // 测试可见
    scheduleReload, handleBroadcast,
  }
}
