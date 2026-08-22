<template>
  <div class="favorites-view">
    <!-- Round 4B：统一共享页头（名称/搜索/清空筛选入 actions 插槽） -->
    <AppPageHeader
      :title="$t('views.favorites.name')"
      :description="$t('views.favorites.description')"
      icon="favorites"
    >
      <template #actions>
        <input
          v-model="nameQuery"
          class="favorites-search"
          type="text"
          :placeholder="$t('common.favorites.searchPlaceholder')"
        >
        <button
          v-if="hasActiveFilters"
          class="favorites-clear-btn"
          @click="clearFilters"
        >{{ $t('common.favorites.clearFilters') }}</button>
      </template>
    </AppPageHeader>

    <div class="favorites-filters" v-if="typeOptions.length > 0 || tagOptions.length > 0">
      <div class="filter-row" v-if="typeOptions.length > 0">
        <span class="filter-label">{{ $t('common.favorites.typeFilterLabel') }}</span>
        <AppChip
          v-for="opt in typeOptions"
          :key="opt.type"
          as="button"
          :active="selectedTypes.includes(opt.type)"
          @click="toggleType(opt.type)"
        >{{ opt.label }} ({{ opt.count }})</AppChip>
      </div>
      <div class="filter-row" v-if="tagOptions.length > 0">
        <span class="filter-label">{{ $t('common.favorites.tagFilterLabel') }}</span>
        <AppChip
          v-for="opt in tagOptions.slice(0, 30)"
          :key="opt.tag"
          as="button"
          :active="selectedTags.includes(opt.tag)"
          @click="toggleTag(opt.tag)"
        >{{ opt.tag }} ({{ opt.count }})</AppChip>
      </div>
    </div>

    <!-- 非阻断提示条 -->
    <div v-if="noticeText" class="favorites-notice">{{ noticeText }}</div>
    <div v-if="reloadFailed" class="favorites-notice favorites-notice-error">
      {{ $t('common.favorites.reloadFailed') }}
      <button class="favorites-retry-inline" @click="retry">{{ $t('common.favorites.retry') }}</button>
    </div>

    <!-- 加载状态（AppStateBlock） -->
    <AppStateBlock v-if="loading" state="loading" :description="$t('common.favorites.loading')" />

    <!-- 数据库失败状态（AppStateBlock） -->
    <AppStateBlock
      v-else-if="loadError"
      state="error"
      :title="$t('common.favorites.loadErrorTitle')"
      icon="warning"
      :action-label="$t('common.favorites.retry')"
      @action="retry"
    />

    <!-- 空状态：区分"无任何收藏"与"筛选无结果" -->
    <AppStateBlock
      v-else-if="rawItems.length === 0"
      state="empty"
      :title="$t('common.favorites.empty')"
      :description="$t('common.favorites.emptyHint')"
      icon="star-outline"
      illustration-semantic="favorites"
    />
    <AppStateBlock
      v-else-if="filtered.length === 0"
      state="empty"
      :title="$t('common.favorites.filteredEmpty')"
      icon="search"
      illustration-semantic="filter"
      :action-label="$t('common.favorites.clearFilters')"
      @action="clearFilters"
    />

    <!-- 收藏网格：复用统一 MediaCard -->
    <div v-else class="favorites-grid">
      <MediaCard
        v-for="fav in pagedItems"
        :key="fav.canonicalType + '::' + fav.reference.resourceId"
        :item="fav.resource"
        :type="cardTypeFor(fav)"
        :is-electron-environment="true"
        @click="openResource(fav)"
        @contextmenu.prevent="showCardMenu($event, fav)"
      />
    </div>

    <!-- 分页 -->
    <div v-if="totalPages > 1" class="favorites-pagination">
      <button :disabled="currentPage <= 1" @click="currentPage--">‹</button>
      <span>{{ currentPage }} / {{ totalPages }}</span>
      <button :disabled="currentPage >= totalPages" @click="currentPage++">›</button>
    </div>

    <!-- 极简右键菜单：取消收藏 -->
    <div
      v-if="cardMenu.visible"
      class="favorites-context-menu"
      :style="{ left: cardMenu.x + 'px', top: cardMenu.y + 'px' }"
      @click.stop
    >
      <div class="favorites-context-item" @click="unfavoriteFromMenu">
        {{ $t('common.favorites.unfavorite') }}
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, ref, computed, reactive, onMounted, onBeforeUnmount, watch } from 'vue'
import MediaCard from '../components/MediaCard.vue'
import AppIcon from '../components/common/AppIcon.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import AppChip from '../components/common/AppChip.vue'
import { useFavorites, type HydratedFavorite } from '../composables/useFavorites'
import { mediaCardTypeForResource } from '../utils/resourceTypeRegistry'
import { toggleFavorite } from '../services/favoriteService'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'

const PAGE_SIZE = 40

export default defineComponent({
  name: 'FavoritesView',
  components: { MediaCard, AppIcon, AppPageHeader, AppStateBlock, AppChip },
  setup() {
    const router = useRouter()
    const { t } = useI18n()
    const fav = useFavorites()

    const currentPage = ref(1)
    const totalPages = computed(() =>
      Math.max(1, Math.ceil(fav.filtered.value.length / PAGE_SIZE))
    )
    const pagedItems = computed(() => {
      const start = (currentPage.value - 1) * PAGE_SIZE
      return fav.filtered.value.slice(start, start + PAGE_SIZE)
    })
    watch(fav.filtered, () => {
      if (currentPage.value > totalPages.value) currentPage.value = 1
    })

    const hasActiveFilters = computed(() =>
      fav.nameQuery.value.trim() !== '' ||
      fav.selectedTypes.value.length > 0 ||
      fav.selectedTags.value.length > 0
    )

    const noticeText = computed(() => {
      const parts: string[] = []
      if (fav.truncated.value) {
        parts.push(t('common.favorites.noticeTruncated', { total: fav.total.value }))
      }
      const skipped = fav.skippedOrphans.value + fav.skippedInvalidRows.value
      if (skipped > 0) {
        parts.push(t('common.favorites.noticeSkipped', { count: skipped }))
      }
      if (fav.skippedPageIds.value.length > 0) {
        parts.push(t('common.favorites.noticeSkippedPages', { count: fav.skippedPageIds.value.length }))
      }
      return parts.join(' · ')
    })

    function toggleType(type: string): void {
      const arr = fav.selectedTypes.value
      fav.selectedTypes.value = arr.includes(type)
        ? arr.filter((x: string) => x !== type)
        : [...arr, type]
    }

    function toggleTag(tag: string): void {
      const arr = fav.selectedTags.value
      fav.selectedTags.value = arr.includes(tag)
        ? arr.filter((x: string) => x !== tag)
        : [...arr, tag]
    }

    function cardTypeFor(item: HydratedFavorite): string {
      return mediaCardTypeForResource(item.canonicalType)
    }

    /** 点击卡片 → ResourceReference 深链跳转，由目标页 GRV 统一打开详情（守卫零旁路） */
    function openResource(item: HydratedFavorite): void {
      const ref_ = item.reference
      router.push({
        name: ref_.pageId,
        query: {
          resourceId: ref_.resourceId,
          resourceType: ref_.resourceType,
          pageId: ref_.pageId,
        },
      }).catch(() => { /* 忽略导航冗余错误 */ })
    }

    // ---- 极简右键菜单（取消收藏） ----
    const cardMenu = reactive({ visible: false, x: 0, y: 0, target: null as HydratedFavorite | null })

    function showCardMenu(event: MouseEvent, item: HydratedFavorite): void {
      cardMenu.visible = true
      cardMenu.x = event.clientX
      cardMenu.y = event.clientY
      cardMenu.target = item
    }

    function hideCardMenu(): void {
      cardMenu.visible = false
      cardMenu.target = null
    }

    async function unfavoriteFromMenu(): Promise<void> {
      const target = cardMenu.target
      hideCardMenu()
      if (!target) return
      try {
        await toggleFavorite(target.resource)
        // 移除由广播 false 分支完成（同窗口广播亦会到达）；此处不直接改列表
      } catch (_) {
        // 失败保持列表与状态不变（toast 由服务统一发出）
      }
    }

    onMounted(() => {
      window.addEventListener('click', hideCardMenu)
      fav.subscribe()
      fav.load()
    })

    onBeforeUnmount(() => {
      window.removeEventListener('click', hideCardMenu)
      fav.dispose()
    })

    function retry(): void {
      fav.load()
    }

    return {
      // useFavorites 状态
      rawItems: fav.rawItems,
      filtered: fav.filtered,
      loading: fav.loading,
      loadError: fav.loadError,
      reloadFailed: fav.reloadFailed,
      truncated: fav.truncated,
      nameQuery: fav.nameQuery,
      selectedTypes: fav.selectedTypes,
      selectedTags: fav.selectedTags,
      typeOptions: fav.typeOptions,
      tagOptions: fav.tagOptions,
      clearFilters: fav.clearFilters,
      // 本组件
      currentPage, totalPages, pagedItems,
      hasActiveFilters, noticeText,
      toggleType, toggleTag, cardTypeFor, openResource, retry,
      cardMenu, showCardMenu, unfavoriteFromMenu,
    }
  },
})
</script>

<style scoped>
.favorites-view {
  height: 100%;
  overflow-y: auto;
  padding: var(--spacing-lg) var(--spacing-xl);
  box-sizing: border-box;
}

.favorites-search {
  width: 220px;
  max-width: 60vw;
  padding: 6px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  outline: none;
}

.favorites-search:focus {
  border-color: var(--color-primary);
}

.favorites-clear-btn,
.favorites-retry-inline {
  padding: 4px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.favorites-filters {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: var(--spacing-md);
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.filter-label {
  font-size: var(--font-size-xs);
  opacity: 0.7;
  margin-right: 4px;
}

.favorites-notice {
  padding: 6px 12px;
  margin-bottom: 10px;
  border-radius: 6px;
  background: rgba(251, 191, 36, 0.12);
  font-size: 12px;
}

.favorites-notice-error {
  background: rgba(239, 68, 68, 0.12);
}

.favorites-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 14px;
}

.favorites-pagination {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 12px;
  padding: 16px 0;
}

.favorites-pagination button {
  padding: 2px 12px;
  border: 1px solid rgba(128, 128, 128, 0.35);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.favorites-pagination button:disabled {
  opacity: 0.4;
  cursor: default;
}

.favorites-context-menu {
  position: fixed;
  z-index: 3000;
  min-width: 120px;
  border: 1px solid rgba(128, 128, 128, 0.35);
  border-radius: 6px;
  background: var(--card-bg, #ffffff);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
  overflow: hidden;
}

.favorites-context-item {
  padding: 8px 14px;
  font-size: 13px;
  cursor: pointer;
  color: #111827;
}

.favorites-context-item:hover {
  background: rgba(251, 191, 36, 0.18);
}
</style>
