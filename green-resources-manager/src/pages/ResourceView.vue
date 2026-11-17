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
                  <span class="legend-label">管理器资源: {{ formatBytes(getResourceSizeByDrive(disk.drive)) }}</span>
                </li>
              </ul>
            </div>
          </div>
        </section>

        <section class="storage-section distribution-section" aria-labelledby="resource-storage-distribution">
          <h2 id="resource-storage-distribution" class="section-title">
            <AppIcon name="chart" decorative size="18" /> 资源分布
          </h2>

          <div class="filter-section">
            <div class="filter-group">
              <label for="resource-storage-drive-filter">按硬盘筛选:</label>
              <select id="resource-storage-drive-filter" v-model="selectedDrive" @change="applyFilters">
                <option value="all">全部硬盘</option>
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
                  <span class="distribution-value">{{ formatBytes(item.size) }} ({{ item.count }}个)</span>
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
                  <span class="distribution-value">{{ formatBytes(item.size) }} ({{ item.count }}个)</span>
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
import { resolveIconKey } from '../utils/iconRegistry'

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
      diskInfo: [],
      allResources: [],
      filteredResources: [],
      selectedDrive: 'all',
      selectedResourceType: 'all',
      resourceTypes: [
        { id: 'game', pageId: 'games', labelKey: 'categories.types.games', icon: 'game' },
        { id: 'software', pageId: 'software', labelKey: 'categories.types.software', icon: 'software' },
        { id: 'image', pageId: 'images', labelKey: 'categories.types.manga', icon: 'manga' },
        { id: 'singleImage', pageId: 'single-image', labelKey: 'categories.types.singleImage', icon: 'single-image' },
        { id: 'video', pageId: 'videos', labelKey: 'categories.types.video', icon: 'video' },
        { id: 'anime', pageId: 'anime-series', labelKey: 'categories.types.videoFolder', icon: 'anime' },
        { id: 'novel', pageId: 'novels', labelKey: 'categories.types.novel', icon: 'novel' },
        { id: 'website', pageId: 'websites', labelKey: 'categories.types.website', icon: 'website' },
        { id: 'audio', pageId: 'audio', labelKey: 'categories.types.audio', icon: 'audio' },
        { id: 'other', pageId: 'other', labelKey: 'categories.types.other', icon: 'other' }
      ]
    }
  },
  computed: {
    distributionByDrive() {
      const driveMap = {}
      
      this.filteredResources.forEach(resource => {
        const drive = resource.drive || '未知'
        if (!driveMap[drive]) {
          driveMap[drive] = { drive, size: 0, count: 0 }
        }
        driveMap[drive].size += resource.size || 0
        driveMap[drive].count += 1
      })
      
      const result = Object.values(driveMap)
      const totalSize = result.reduce((sum, item) => sum + item.size, 0)
      
      return result.map(item => ({
        ...item,
        percent: totalSize > 0 ? Math.round((item.size / totalSize) * 100) : 0
      })).sort((a, b) => b.size - a.size)
    },
    distributionByType() {
      const typeMap = {}
      
      this.filteredResources.forEach(resource => {
        const type = resource.type
        if (!typeMap[type]) {
          const typeInfo = this.resourceTypes.find(t => t.id === type)
          typeMap[type] = {
            type,
            name: typeInfo ? this.$t(typeInfo.labelKey) : type,
            icon: typeInfo?.icon ?? 'other',
            size: 0,
            count: 0,
          }
        }
        typeMap[type].size += resource.size || 0
        typeMap[type].count += 1
      })
      
      const result = Object.values(typeMap)
      const totalSize = result.reduce((sum, item) => sum + item.size, 0)
      
      return result.map(item => ({
        ...item,
        percent: totalSize > 0 ? Math.round((item.size / totalSize) * 100) : 0
      })).sort((a, b) => b.size - a.size)
    }
  },
  methods: {
    resolveIconKey,
    async loadData() {
      try {
        this.isLoading = true
        await Promise.all([
          this.loadDiskInfo(),
          this.loadAllResources()
        ])
        this.applyFilters()
      } catch (error) {
        console.error('加载数据失败:', error)
      } finally {
        this.isLoading = false
      }
    },
    async loadDiskInfo() {
      try {
        const api = (window as any).electronAPI
        if (!api?.getLogicalDrivesInfo) {
          return
        }
        
        const result = await api.getLogicalDrivesInfo()
        
        if (result.success && result.drives) {
          this.diskInfo = result.drives.map(drive => ({
            drive: drive.driveLetter,
            friendlyName: drive.friendlyName || drive.driveLetter,
            mediaType: drive.mediaType || '未知',
            deviceId: drive.deviceId,
            busType: drive.busType || '未知',
            totalBytes: drive.totalBytes,
            usedBytes: drive.usedBytes,
            freeBytes: drive.freeBytes,
            usagePercent: drive.usagePercent
          }))
        }
      } catch (error) {
        console.error('加载硬盘信息失败:', error)
      }
    },
    async loadAllResources() {
      try {
        const api = (window as any).electronAPI
        if (!api?.sqliteGetPageData) {
          return
        }
        
        const resourcesByType = await Promise.all(this.resourceTypes.map(async ({ id, pageId }) => {
          const response = await api.sqliteGetPageData(pageId)
          const rows = response?.ok ? response.data ?? [] : []
          return rows.map(item => this.normalizeResource(item, id))
        }))
        this.allResources = resourcesByType.flat()
      } catch (error) {
        console.error('加载资源数据失败:', error)
      }
    },
    normalizeResource(item: any, type: string) {
      let size = 0
      let path = ''
      
      if (type === 'game' || type === 'software') {
        size = item.folderSize || item.size || 0
        path = item.installPath || item.folderPath || item.path || item.resourcePath || ''
      } else if (type === 'image') {
        size = item.folderSize || item.size || (item.pagesCount ? item.pagesCount * 5 * 1024 * 1024 : 0)
        path = item.folderPath || item.path || item.resourcePath || ''
      } else if (type === 'video' || type === 'anime') {
        size = item.fileSize || item.size || (item.duration ? item.duration * 1024 * 1024 : 0)
        path = item.filePath || item.folderPath || item.path || item.resourcePath || ''
      } else if (type === 'novel') {
        size = item.fileSize || item.size || 2 * 1024 * 1024
        path = item.filePath || item.folderPath || item.path || item.resourcePath || ''
      } else if (type === 'audio') {
        size = item.fileSize || item.size || 10 * 1024 * 1024
        path = item.filePath || item.path || item.resourcePath || ''
      } else if (type === 'singleImage' || type === 'other') {
        size = item.folderSize || item.fileSize || item.size || 0
        path = item.filePath || item.folderPath || item.path || item.resourcePath || ''
      }
      
      const drive = this.extractDriveFromPath(path)
      
      return {
        id: item.id,
        type,
        name: item.name,
        path,
        drive,
        size,
        addedDate: item.addedDate || null
      }
    },
    extractDriveFromPath(path: string) {
      if (!path) return null
      const match = path.match(/^([A-Za-z]):/)
      return match ? match[1].toUpperCase() + ':' : null
    },
    getResourceSizeByDrive(drive: string) {
      return this.allResources
        .filter(r => r.drive === drive)
        .reduce((sum, r) => sum + (r.size || 0), 0)
    },
    getResourceUsagePercent(disk: any) {
      if (!disk.totalBytes) return 0
      const resourceSize = this.getResourceSizeByDrive(disk.drive)
      return Math.min(100, Math.round((resourceSize / disk.totalBytes) * 100))
    },
    applyFilters() {
      this.filteredResources = this.allResources.filter(resource => {
        const driveMatch = this.selectedDrive === 'all' || resource.drive === this.selectedDrive
        const typeMatch = this.selectedResourceType === 'all' || resource.type === this.selectedResourceType
        return driveMatch && typeMatch
      })
    },
    getDiskIcon(mediaType: string) {
      const type = (mediaType || '').toLowerCase()
      if (type.includes('ssd')) return 'software'
      if (type.includes('hdd')) return 'database'
      return 'other'
    },
    formatBytes(bytes: number) {
      if (bytes === 0 || !bytes) return '0B'
      
      const k = 1024
      const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
      const i = Math.floor(Math.log(bytes) / Math.log(k))
      
      return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + sizes[i]
    },
    formatDate(dateStr: string) {
      if (!dateStr) return '-'
      const date = new Date(dateStr)
      if (isNaN(date.getTime())) return '-'
      return date.toLocaleDateString('zh-CN')
    }
  },
  async mounted() {
    await this.loadData()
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
</style>
