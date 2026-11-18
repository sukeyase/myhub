<!-- Modified for myhub. The storage overview uses the current resource library categories. -->
<template>
  <div class="resource-view">
    <div class="storage-scroll">
      <AppPageHeader
        :title="$t('views.resource-view.name')"
        :description="$t('views.resource-view.description')"
        icon="resource-view"
      />

      <div v-if="isLoading" class="storage-section">
        <AppStateBlock state="loading" :description="$t('app.loading')" />
      </div>

      <div v-else class="resource-layout">
        <section class="storage-section disk-section" aria-labelledby="resource-storage-disks">
          <h2 id="resource-storage-disks" class="section-title">
            <AppIcon name="software" decorative size="18" /> 硬盘存储概览
          </h2>
          <div class="disk-grid">
            <div v-for="disk in diskInfo" :key="disk.drive" class="disk-card">
              <h3 class="disk-name">
                <AppIcon :name="resolveIconKey(getDiskIcon(disk.mediaType))" decorative size="18" />
                {{ disk.drive }}
              </h3>

              <div class="storage-bars" aria-hidden="true">
                <span class="storage-bar-used" :style="{ width: disk.usagePercent + '%' }"></span>
                <span class="storage-bar-resources" :style="{ width: getResourceUsagePercent(disk) + '%' }"></span>
              </div>

              <ul class="storage-legend">
                <li class="legend-item">
                  <span class="legend-dot legend-total" aria-hidden="true"></span>
                  <span class="legend-label">总容量: {{ formatBytes(disk.totalBytes) }}</span>
                </li>
                <li class="legend-item">
                  <span class="legend-dot legend-used" aria-hidden="true"></span>
                  <span class="legend-label">硬盘已用: {{ formatBytes(disk.usedBytes) }} ({{ disk.usagePercent }}%)</span>
                </li>
                <li class="legend-item">
                  <span class="legend-dot legend-resources" aria-hidden="true"></span>
                  <span class="legend-label">已记录资源大小: {{ formatBytes(getResourceSizeByDrive(disk.drive)) }}</span>
                </li>
              </ul>
            </div>
          </div>
        </section>

        <section class="storage-section distribution-section" aria-labelledby="resource-storage-distribution">
          <h2 id="resource-storage-distribution" class="section-title">
            <AppIcon name="chart" decorative size="18" /> 资源分布
          </h2>
          <p class="storage-note">资源容量只汇总记录中明确的正尺寸；0 或缺失显示“未知”，远程网站链接不适用，本地网站文件仍按记录统计；数值不代表硬盘实际占用。</p>
          <p
            v-if="pageReadStatus !== 'loading' && pageReadStatus !== 'complete'"
            class="storage-note storage-note--status"
            role="status"
            :title="pageReadFailedIds.join('、')"
          >
            <template v-if="pageReadStatus === 'partial'">
              部分资源页面读取失败（{{ pageReadFailedIds.length }}/{{ pageReadPageCount }}），当前统计不完整。
            </template>
            <template v-else-if="pageReadStatus === 'failed'">
              资源页面读取失败（{{ pageReadFailedIds.length }}/{{ pageReadPageCount }}），无法提供完整统计。
            </template>
            <template v-else>资源页面配置不可用，无法确认当前统计是否完整。</template>
          </p>

          <div class="filter-section">
            <div class="filter-group">
              <label for="resource-storage-drive-filter">按硬盘筛选:</label>
              <select id="resource-storage-drive-filter" v-model="selectedDrive" @change="applyFilters">
                <option value="all">全部硬盘</option>
                <option value="unknown">未知 / 未映射</option>
                <option value="not-applicable">不适用</option>
                <option v-for="disk in diskInfo" :key="disk.drive" :value="disk.drive">{{ disk.drive }} - {{ disk.friendlyName }}</option>
              </select>
            </div>
            <div class="filter-group">
              <label for="resource-storage-type-filter">按资源类型筛选:</label>
              <select id="resource-storage-type-filter" v-model="selectedResourceType" @change="applyFilters">
                <option value="all">全部类型</option>
                <option v-for="type in resourceTypes" :key="type.id" :value="type.id">{{ $t(type.labelKey) }}</option>
              </select>
            </div>
          </div>

          <div class="distribution-grid">
            <div class="distribution-card">
              <h3>按硬盘分布</h3>
              <div class="distribution-list">
                <div v-for="item in distributionByDrive" :key="item.drive" class="distribution-item">
                  <span class="distribution-label">{{ item.drive }}</span>
                  <div class="distribution-bar-wrapper" aria-hidden="true">
                    <div class="distribution-bar" :style="{ width: (item.percent || 0) + '%' }"></div>
                  </div>
                  <span class="distribution-value">{{ formatDistributionSize(item) }} ({{ item.count }}个)</span>
                </div>
              </div>
            </div>

            <div class="distribution-card">
              <h3>按类型分布</h3>
              <div class="distribution-list">
                <div v-for="item in distributionByType" :key="item.type" class="distribution-item">
                  <span class="distribution-label">
                    <AppIcon :name="resolveIconKey(item.icon)" decorative size="14" />
                    <span>{{ item.name }}</span>
                  </span>
                  <div class="distribution-bar-wrapper" aria-hidden="true">
                    <div class="distribution-bar" :style="{ width: (item.percent || 0) + '%' }"></div>
                  </div>
                  <span class="distribution-value">{{ formatDistributionSize(item) }} ({{ item.count }}个)</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import AppIcon from '../components/common/AppIcon.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import { pageConfigLoader } from '../configs/pages/PageConfigLoader'
import {
  NOT_APPLICABLE_RESOURCE_DRIVE,
  projectResourceStorage,
  summarizeResourceStorage,
  UNKNOWN_RESOURCE_DRIVE,
  type ResourceStorageBucket,
  type ResourceStoragePageRows,
  type ResourceStorageResource,
} from '../utils/resourceStorageOverview'
import { resolveIconKey } from '../utils/iconRegistry'

interface ResourceStorageApi {
  getLogicalDrivesInfo?: () => Promise<unknown>
  sqliteGetPageData?: (pageId: string) => Promise<unknown>
}

interface NativeDriveView {
  drive: string
  friendlyName: string
  mediaType: string
  totalBytes: number
  usedBytes: number
  freeBytes: number
  usagePercent: number
}

interface OverviewResource extends ResourceStorageResource {
  id: string
  type: string
  drive: string
  size: number | null
}

interface DriveDistributionItem extends ResourceStorageBucket {
  drive: string
  size: number | null
  percent: number
}

interface TypeDistributionItem extends ResourceStorageBucket {
  type: string
  name: string
  icon: string
  size: number | null
  percent: number
}

interface NativeDriveRecord {
  driveLetter?: unknown
  friendlyName?: unknown
  mediaType?: unknown
  totalBytes?: unknown
  usedBytes?: unknown
  freeBytes?: unknown
  usagePercent?: unknown
}

interface NativeDriveResult {
  success?: unknown
  drives?: unknown
}

interface NativePageDataResult {
  ok?: unknown
  data?: unknown
}

type PageReadStatus = 'loading' | 'complete' | 'partial' | 'failed' | 'unavailable'

interface ConfiguredPageRowsResult {
  pages: ResourceStoragePageRows[]
  failedPageIds: string[]
  pageCount: number
  status: Exclude<PageReadStatus, 'loading'>
}

function resourceStorageApi(): ResourceStorageApi | undefined {
  return (window as unknown as { electronAPI?: ResourceStorageApi }).electronAPI
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function normalizeDriveLetter(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^([a-z]):?$/i.exec(value.trim())
  return match ? match[1].toUpperCase() + ':' : null
}

function finiteNonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function nativeDriveViews(result: unknown): NativeDriveView[] {
  const payload = recordOf(result) as NativeDriveResult | null
  if (!payload || payload.success !== true || !Array.isArray(payload.drives)) return []

  const disks: NativeDriveView[] = []
  for (const driveValue of payload.drives) {
    const drive = recordOf(driveValue) as NativeDriveRecord | null
    if (!drive) continue
    const letter = normalizeDriveLetter(drive.driveLetter)
    const totalBytes = finiteNonNegative(drive.totalBytes)
    const usedBytes = finiteNonNegative(drive.usedBytes)
    const freeBytes = finiteNonNegative(drive.freeBytes)
    const usagePercent = finiteNonNegative(drive.usagePercent)
    if (!letter || totalBytes === null || usedBytes === null || freeBytes === null || usagePercent === null) continue

    disks.push({
      drive: letter,
      friendlyName: typeof drive.friendlyName === 'string' ? drive.friendlyName : letter,
      mediaType: typeof drive.mediaType === 'string' ? drive.mediaType : 'Unknown',
      totalBytes,
      usedBytes,
      freeBytes,
      usagePercent,
    })
  }
  return disks
}

async function configuredPageRows(api: ResourceStorageApi | undefined): Promise<ConfiguredPageRowsResult> {
  let pagesById: Map<string, { pageId: string; resourceTypes: string[] }>
  try {
    await pageConfigLoader.ready()
    const metas = pageConfigLoader.getAllPageConfigs()
    if (!Array.isArray(metas)) {
      return { pages: [], failedPageIds: [], pageCount: 0, status: 'unavailable' }
    }
    pagesById = new Map<string, { pageId: string; resourceTypes: string[] }>()
    for (const meta of metas) {
      const config = meta?.config
      const pageId = typeof config?.id === 'string' ? config.id.trim() : ''
      const resourceTypes = Array.isArray(config?.resourceTypes) ? config.resourceTypes : []
      if (!pageId || resourceTypes.length === 0 || pagesById.has(pageId)) continue
      pagesById.set(pageId, { pageId, resourceTypes })
    }
  } catch {
    return { pages: [], failedPageIds: [], pageCount: 0, status: 'unavailable' }
  }

  const configuredPages = Array.from(pagesById.values())
  if (configuredPages.length === 0) {
    return { pages: [], failedPageIds: [], pageCount: 0, status: 'unavailable' }
  }

  const results = await Promise.all(configuredPages.map(async page => {
    if (!api?.sqliteGetPageData) return { ok: false as const, pageId: page.pageId }
    try {
      const result = recordOf(await api.sqliteGetPageData(page.pageId)) as NativePageDataResult | null
      if (!result || result.ok !== true || !Array.isArray(result.data)) {
        return { ok: false as const, pageId: page.pageId }
      }
      return {
        ok: true as const,
        page: { ...page, rows: result.data as unknown[] },
      }
    } catch {
      return { ok: false as const, pageId: page.pageId }
    }
  }))

  const pages: ResourceStoragePageRows[] = []
  const failedPageIds: string[] = []
  for (const result of results) {
    if (result.ok) pages.push(result.page)
    else failedPageIds.push(result.pageId)
  }
  const status = failedPageIds.length === 0
    ? 'complete'
    : pages.length === 0
      ? 'failed'
      : 'partial'

  return { pages, failedPageIds, pageCount: configuredPages.length, status }
}

async function nativeDriveResult(api: ResourceStorageApi | undefined): Promise<unknown> {
  if (!api?.getLogicalDrivesInfo) return null
  try {
    return await api.getLogicalDrivesInfo()
  } catch {
    return null
  }
}

export default {
  name: 'ResourceView',
  components: {
    AppIcon,
    AppPageHeader,
    AppStateBlock
  },
  data() {
    return {
      isLoading: true,
      diskInfo: [] as NativeDriveView[],
      allResources: [] as OverviewResource[],
      filteredResources: [] as OverviewResource[],
      selectedDrive: 'all',
      selectedResourceType: 'all',
      pageReadStatus: 'loading' as PageReadStatus,
      pageReadFailedIds: [] as string[],
      pageReadPageCount: 0,
      resourceTypes: [
        { id: 'games', pageId: 'games', labelKey: 'categories.types.games', icon: 'game' },
        { id: 'software', pageId: 'software', labelKey: 'categories.types.software', icon: 'software' },
        { id: 'manga', pageId: 'images', labelKey: 'categories.types.manga', icon: 'manga' },
        { id: 'singleImage', pageId: 'single-image', labelKey: 'categories.types.singleImage', icon: 'single-image' },
        { id: 'video', pageId: 'videos', labelKey: 'categories.types.video', icon: 'video' },
        { id: 'videoFolder', pageId: 'anime-series', labelKey: 'categories.types.videoFolder', icon: 'anime' },
        { id: 'novel', pageId: 'novels', labelKey: 'categories.types.novel', icon: 'novel' },
        { id: 'website', pageId: 'websites', labelKey: 'categories.types.website', icon: 'website' },
        { id: 'audio', pageId: 'audio', labelKey: 'categories.types.audio', icon: 'audio' },
        { id: 'audioFolder', pageId: 'audio', labelKey: 'categories.types.audio', icon: 'audio' },
        { id: 'other', pageId: 'other', labelKey: 'categories.types.other', icon: 'other' }
      ],
      ownerActive: true,
      requestId: 0,
      ownerIdentity: {} as object,
    }
  },
  computed: {
    distributionByDrive(): DriveDistributionItem[] {
      const buckets = Object.values(summarizeResourceStorage(this.filteredResources).byDrive)
      const totalSize = buckets.reduce((sum, bucket) => sum + bucket.knownBytes, 0)
      return buckets.map(bucket => ({
        ...bucket,
        drive: bucket.key === UNKNOWN_RESOURCE_DRIVE
          ? '未知 / 未映射'
          : bucket.key === NOT_APPLICABLE_RESOURCE_DRIVE
            ? '不适用'
            : bucket.key,
        size: bucket.knownCount > 0 ? bucket.knownBytes : null,
        percent: totalSize > 0 ? Math.round((bucket.knownBytes / totalSize) * 100) : 0,
      })).sort((left, right) => right.knownBytes - left.knownBytes)
    },
    distributionByType(): TypeDistributionItem[] {
      const buckets = Object.values(summarizeResourceStorage(this.filteredResources).byType)
      const totalSize = buckets.reduce((sum, bucket) => sum + bucket.knownBytes, 0)
      return buckets.map(bucket => {
        const typeInfo = this.resourceTypes.find(type => type.id === bucket.key)
        return {
          ...bucket,
          type: bucket.key,
          name: typeInfo ? this.$t(typeInfo.labelKey) : bucket.key,
          icon: typeInfo?.icon ?? 'other',
          size: bucket.knownCount > 0 ? bucket.knownBytes : null,
          percent: totalSize > 0 ? Math.round((bucket.knownBytes / totalSize) * 100) : 0,
        }
      }).sort((left, right) => right.knownBytes - left.knownBytes)
    }
  },
  methods: {
    resolveIconKey,
    async loadData() {
      const owner = this.ownerIdentity
      const request = ++this.requestId
      this.isLoading = true
      const api = resourceStorageApi()
      try {
        const [driveResult, pageResult] = await Promise.all([
          this.loadDiskInfo(api),
          this.loadAllResources(api),
        ])
        if (!this.ownerActive || this.ownerIdentity !== owner || this.requestId !== request) return

        const nativeDrives = recordOf(driveResult)
        const availableDrives = nativeDrives?.success === true && Array.isArray(nativeDrives.drives)
          ? nativeDrives.drives
          : []
        this.diskInfo = nativeDriveViews(driveResult)
        this.allResources = projectResourceStorage(pageResult.pages, availableDrives).resources.map(resource => ({
          ...resource,
          id: resource.resourceId,
          type: resource.resourceType,
          drive: resource.driveKey,
          size: resource.sizeBytes,
        }))
        this.pageReadStatus = pageResult.status
        this.pageReadFailedIds = pageResult.failedPageIds
        this.pageReadPageCount = pageResult.pageCount
        this.applyFilters()
      } catch (error) {
        if (this.ownerActive && this.ownerIdentity === owner && this.requestId === request) {
          this.pageReadStatus = 'unavailable'
          this.pageReadFailedIds = []
          this.pageReadPageCount = 0
          console.error('加载数据失败:', error)
        }
      } finally {
        if (this.ownerActive && this.ownerIdentity === owner && this.requestId === request) {
          this.isLoading = false
        }
      }
    },
    async loadDiskInfo(api: ResourceStorageApi | undefined = resourceStorageApi()): Promise<unknown> {
      return nativeDriveResult(api)
    },
    async loadAllResources(api: ResourceStorageApi | undefined = resourceStorageApi()): Promise<ConfiguredPageRowsResult> {
      return configuredPageRows(api)
    },
    getResourceSizeByDrive(drive: string): number | null {
      const resources = this.allResources.filter(resource => resource.drive === drive && resource.locationStatus === 'known')
      if (resources.length === 0) return 0
      const knownResources = resources.filter(resource => resource.sizeStatus === 'known' && resource.size !== null)
      if (knownResources.length === 0) return null
      return knownResources.reduce((sum, resource) => sum + (resource.size ?? 0), 0)
    },
    getResourceUsagePercent(disk: NativeDriveView): number {
      if (disk.totalBytes <= 0) return 0
      const knownSize = this.getResourceSizeByDrive(disk.drive)
      if (knownSize === null) return 0
      return Math.min(100, Math.round((knownSize / disk.totalBytes) * 100))
    },
    applyFilters(): void {
      this.filteredResources = this.allResources.filter(resource => {
        const driveMatches = this.selectedDrive === 'all' || resource.drive === this.selectedDrive
        const typeMatches = this.selectedResourceType === 'all' || resource.type === this.selectedResourceType
        return driveMatches && typeMatches
      })
    },
    formatDistributionSize(item: ResourceStorageBucket): string {
      if (item.count > 0 && item.notApplicableCount === item.count) return '不适用'
      if (item.knownCount === 0 && item.unknownSizeCount > 0 && item.notApplicableCount === 0) return '未知'
      const parts: string[] = []
      if (item.knownCount > 0) parts.push(this.formatBytes(item.knownBytes))
      if (item.unknownSizeCount > 0) parts.push(item.unknownSizeCount + '项未知')
      if (item.notApplicableCount > 0) parts.push(item.notApplicableCount + '项不适用')
      return parts.length > 0 ? parts.join(' + ') : '未知'
    },
    getDiskIcon(mediaType: string): string {
      const type = (mediaType || '').toLowerCase()
      if (type.includes('ssd')) return 'software'
      if (type.includes('hdd')) return 'database'
      return 'other'
    },
    formatBytes(bytes: number | null | undefined): string {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '未知'
      if (bytes === 0) return '0B'

      const units = ['B', 'KB', 'MB', 'GB', 'TB']
      const unitIndex = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
      return parseFloat((bytes / Math.pow(1024, unitIndex)).toFixed(1)) + units[unitIndex]
    }
  },
  mounted() {
    void this.loadData()
  },
  beforeUnmount() {
    this.ownerActive = false
    this.requestId += 1
  }
}
</script>

<style scoped>
.resource-view {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  min-block-size: 0;
  block-size: 100%;
  overflow: hidden;
  container: storage-view / inline-size;
  --storage-panel-tint: color-mix(in srgb, var(--bg-popover) 88%, var(--color-primary));
  --storage-track: color-mix(in srgb, var(--text-secondary) 23%, var(--bg-popover));
  --storage-used: color-mix(in srgb, var(--color-primary) 61%, var(--bg-popover));
}

.storage-scroll {
  flex: 1;
  min-block-size: 0;
  padding: clamp(var(--spacing-md), 2.5cqi, var(--spacing-2xl));
  overflow-y: auto;
  scrollbar-gutter: stable;
}

.resource-layout {
  display: grid;
  gap: var(--spacing-md);
  align-items: start;
}

.storage-section {
  min-inline-size: 0;
  padding: var(--spacing-md);
  border: 1px solid var(--storage-track);
  border-radius: var(--radius-xl);
  background: var(--bg-popover);
  background: color-mix(in srgb, var(--storage-panel-tint) 38%, var(--surface-card-background, var(--bg-card)));
  backdrop-filter: var(--surface-backdrop-filter, none);
  -webkit-backdrop-filter: var(--surface-backdrop-filter, none);
  box-shadow: var(--shadow-xs);
  color: var(--text-primary);
}

@container storage-view (min-width: 55rem) {
  .resource-layout {
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  }
}

.section-title,
.disk-name,
.distribution-card h3 {
  margin: 0;
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-tight);
}

.section-title,
.disk-name {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.section-title {
  margin-bottom: var(--spacing-md);
  font-size: var(--font-size-md);
}

.section-title :deep(.app-icon),
.disk-name :deep(.app-icon),
.distribution-label :deep(.app-icon) {
  flex: none;
  color: var(--color-primary);
}

.disk-grid,
.filter-section,
.distribution-grid {
  display: grid;
  gap: var(--spacing-sm);
}

.disk-grid {
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 11.5rem), 1fr));
}

.disk-card,
.distribution-card {
  min-inline-size: 0;
  padding: var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--color-primary-soft);
  background: color-mix(in srgb, var(--storage-panel-tint) 55%, transparent);
}

.disk-name,
.distribution-card h3 {
  font-size: var(--font-size-base);
}

.storage-bars,
.distribution-bar-wrapper {
  position: relative;
  block-size: 0.45rem;
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: var(--storage-track);
}

.storage-bars {
  margin-block: var(--spacing-sm);
}

.storage-bar-used,
.storage-bar-resources {
  position: absolute;
  inset-block: 0;
  inset-inline-start: 0;
  border-radius: inherit;
}

.storage-bar-used,
.legend-used {
  background: var(--storage-used);
}

.storage-bar-resources,
.legend-resources,
.distribution-bar {
  background: var(--color-primary);
}

.storage-legend {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.legend-item {
  display: flex;
  align-items: baseline;
  gap: var(--spacing-xs);
}

.legend-dot {
  flex: 0 0 0.45rem;
  block-size: 0.45rem;
  border-radius: var(--radius-sm);
}

.legend-total {
  background: var(--storage-track);
}

.legend-label,
.distribution-value {
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.legend-label,
.filter-group label,
.distribution-item {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.filter-section {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
  margin-bottom: var(--spacing-md);
}

.filter-group {
  display: grid;
  gap: var(--spacing-xs);
  min-inline-size: 0;
}

.filter-group label {
  color: var(--text-secondary);
}

.filter-group select {
  inline-size: 100%;
  min-inline-size: 0;
  min-block-size: var(--control-min-block-size);
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color-input, var(--border-color));
  border-radius: var(--radius-md);
  background: var(--bg-popover);
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-base);
  cursor: pointer;
}

.filter-group select:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.distribution-grid {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
}

.distribution-list {
  display: grid;
  gap: var(--spacing-sm);
}

.distribution-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, auto);
  grid-template-areas:
    "label value"
    "bar bar";
  align-items: start;
  gap: var(--spacing-xs) var(--spacing-sm);
}

.distribution-list:not(:empty) {
  margin-top: var(--spacing-sm);
}

.distribution-label {
  grid-area: label;
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-xs);
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.distribution-label :deep(.app-icon) {
  margin-top: 2px;
}

.distribution-value {
  grid-area: value;
  text-align: end;
}

.distribution-bar-wrapper {
  grid-area: bar;
  block-size: 0.35rem;
}

.distribution-bar {
  block-size: 100%;
  border-radius: inherit;
}

.storage-note {
  margin: calc(var(--spacing-md) * -1) 0 var(--spacing-md);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.storage-note--status {
  margin-top: 0;
}
</style>
