<template>
  <div class="category-resource-view">
    <!-- Round 4B：统一共享页头（返回/搜索/排序入 actions 插槽） -->
    <AppPageHeader
      :title="category?.displayName || t('categories.detail.title')"
      :description="t('categories.detail.description')"
      :icon="resolveIconKey(category?.icon || 'folder')"
    >
      <template #actions>
        <button class="category-btn" @click="goBack"><AppIcon name="chevron-left" decorative size="14" /> {{ t('categories.detail.back') }}</button>
        <button class="category-btn" @click="openInSearch"><AppIcon name="search" decorative size="14" /> {{ t('categories.card.searchIn') }}</button>
        <label class="category-resource-sort">
          <span>{{ t('common.sort') }}</span>
          <select v-model="sortBy" class="category-resource-select">
            <option value="default">{{ t('categories.detail.sortDefault') }}</option>
            <option value="nameAsc">{{ t('categories.detail.sortNameAsc') }}</option>
            <option value="nameDesc">{{ t('categories.detail.sortNameDesc') }}</option>
            <option value="addedDesc">{{ t('categories.detail.sortAddedDesc') }}</option>
          </select>
        </label>
      </template>
    </AppPageHeader>

    <!-- 非阻断提示 -->
    <div v-if="sortBy !== 'default' && hasMore" class="category-resource-notice">
      {{ t('categories.detail.sortNotice', { loaded: loadedCount }) }}
    </div>
    <div v-if="skippedTotal > 0" class="category-resource-notice">
      {{ t('categories.detail.orphansNotice', { count: skippedTotal }) }}
    </div>
    <div v-if="reloadFailed" class="category-resource-notice category-resource-notice-error">
      {{ t('categories.center.reloadFailed') }}
    </div>

    <!-- 状态（AppStateBlock） -->
    <AppStateBlock v-if="loading" state="loading" :description="t('categories.center.loading')" />
    <AppStateBlock
      v-else-if="loadError"
      state="error"
      :title="t('categories.detail.loadError')"
      icon="warning"
      :action-label="t('categories.detail.retry')"
      @action="reload"
    />
    <AppStateBlock
      v-else-if="rawItems.length === 0"
      state="empty"
      :title="t('categories.detail.empty')"
      :description="t('categories.detail.emptyHint')"
      icon="folder"
      illustration-semantic="folder"
    />

    <template v-else>
      <div class="category-resource-grid">
        <MediaCard
          v-for="member in pagedItems"
          :key="member.identity + '::' + member.resourceId"
          :item="member.resource"
          :type="cardTypeFor(member)"
          :is-electron-environment="true"
          :tags-clickable="true"
          @click="openResource(member)"
          @contextmenu.prevent="showCardMenu($event, member)"
          @tag-click="handleTagClick"
        />
      </div>

      <!-- 前端显示分页 -->
      <div v-if="totalPages > 1" class="category-resource-pagination">
        <button :disabled="currentPage <= 1" @click="currentPage--">‹</button>
        <span>{{ currentPage }} / {{ totalPages }}</span>
        <button :disabled="currentPage >= totalPages" @click="currentPage++">›</button>
      </div>

      <!-- load-more（keyset 200/批，Codex 裁决 D3） -->
      <div v-if="hasMore" class="category-resource-loadmore">
        <button class="category-btn" :disabled="loadingMore" @click="loadMore">
          {{ t('categories.detail.loadMore') }}
          <span class="category-resource-loadmore-count">{{ t('categories.detail.loadedOf', { loaded: loadedCount, total: total }) }}</span>
        </button>
      </div>
    </template>

    <!-- 极简右键菜单：从此分类移出 -->
    <div
      v-if="cardMenu.visible"
      class="category-resource-context-menu"
      :style="{ left: cardMenu.x + 'px', top: cardMenu.y + 'px' }"
      @click.stop
    >
      <div class="category-resource-context-item" @click="removeFromCategory">
        {{ t('categories.contextMenu.removeFromCategory') }}
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, ref, computed, reactive, watch, onMounted, onBeforeUnmount } from 'vue'
import i18n from '../locales'
import { useRouter } from 'vue-router'
import MediaCard from '../components/MediaCard.vue'
import AppIcon from '../components/common/AppIcon.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import { useCategoryMembers, type HydratedCategoryMember } from '../composables/useCategoryMembers'
import { isSystemCategoryId, isCustomCategoryIdShape } from '../utils/categoryRoute'
import { mediaCardTypeForResource, CANONICAL_LEAF_TO_RAW_TYPE } from '../utils/resourceTypeRegistry'
import { buildTagSearchLocation } from '../utils/tagQueryRoute'
import { buildSearchLocation } from '../utils/searchQueryRoute'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import notify from '../utils/NotificationService.ts'
import type { CategoryRecord } from '../types/category'

const PAGE_SIZE = 40

/** 规范身份 → 内置 pageId（深链目标页；与 useFavorites 同源同值 + 容器身份） */
const IDENTITY_TO_PAGE: Record<string, string> = {
  games: 'games',
  software: 'software',
  manga: 'images',
  singleImage: 'single-image',
  video: 'videos',
  videoFolder: 'anime-series',
  novel: 'novels',
  website: 'websites',
  audio: 'audio',
  audioFolder: 'audio',
  other: 'other',
}

export default defineComponent({
  name: 'CategoryResourceView',
  components: { MediaCard, AppIcon, AppPageHeader, AppStateBlock },
  props: {
    categoryId: { type: String, required: true },
  },
  setup(props) {
    const router = useRouter()
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string

    const category = ref<CategoryRecord | null>(null)
    const sortBy = ref<'default' | 'nameAsc' | 'nameDesc' | 'addedDesc'>('default')
    const currentPage = ref(1)

    const members = useCategoryMembers(props.categoryId)

    const skippedTotal = computed(() => members.skippedOrphans.value + members.skippedInvalidRows.value)

    function nameOf(member: HydratedCategoryMember): string {
      const raw = BaseResources.extractPrimitiveValue(
        (member.resource as any)?.name?.value ?? (member.resource as any)?.name
      )
      return typeof raw === 'string' ? raw : ''
    }

    /** 排序仅作用于已加载集合（hasMore 时提示条外显，v3 §2.4） */
    const sortedItems = computed<HydratedCategoryMember[]>(() => {
      const list = [...members.rawItems.value]
      if (sortBy.value === 'nameAsc') list.sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
      else if (sortBy.value === 'nameDesc') list.sort((a, b) => nameOf(b).localeCompare(nameOf(a)))
      else if (sortBy.value === 'addedDesc') list.sort((a, b) => (a.addedAt < b.addedAt ? 1 : a.addedAt > b.addedAt ? -1 : 0))
      return list
    })

    const totalPages = computed(() => Math.max(1, Math.ceil(sortedItems.value.length / PAGE_SIZE)))
    const pagedItems = computed(() => {
      const start = (currentPage.value - 1) * PAGE_SIZE
      return sortedItems.value.slice(start, start + PAGE_SIZE)
    })
    watch(sortedItems, () => {
      if (currentPage.value > totalPages.value) currentPage.value = 1
    })

    function cardTypeFor(member: HydratedCategoryMember): string {
      return mediaCardTypeForResource(member.identity)
    }

    /** 卡片点击 → 深链到目标资源页（audioFolder 无深链契约身份，直接进 audio 页） */
    function openResource(member: HydratedCategoryMember): void {
      const pageId = IDENTITY_TO_PAGE[member.identity]
      if (!pageId) return
      if (member.identity === 'audioFolder') {
        router.push({ name: pageId }).catch(() => { /* 忽略 */ })
        return
      }
      const rawInJson = (member.resource as any)?.resourceType
      const rawType = BaseResources.extractPrimitiveValue(rawInJson?.value ?? rawInJson)
      const queryType = typeof rawType === 'string' && rawType !== ''
        ? rawType
        : CANONICAL_LEAF_TO_RAW_TYPE[member.identity] || member.identity
      router.push({
        name: pageId,
        query: { resourceId: member.resourceId, resourceType: queryType, pageId },
      }).catch(() => { /* 忽略 */ })
    }

    function handleTagClick(tag: string): void {
      router.push(buildTagSearchLocation([tag])).catch(() => { /* 忽略 */ })
    }

    /** Phase 17：携带当前分类 categoryIds 进入全局搜索 */
    function openInSearch(): void {
      router.push(buildSearchLocation({ categoryIds: [props.categoryId] })).catch(() => { /* 忽略 */ })
    }

    // ---- 右键：从此分类移出（单项，经 apply 单事务） ----
    const cardMenu = reactive({ visible: false, x: 0, y: 0, target: null as HydratedCategoryMember | null })

    function showCardMenu(event: MouseEvent, member: HydratedCategoryMember): void {
      cardMenu.visible = true
      cardMenu.x = event.clientX
      cardMenu.y = event.clientY
      cardMenu.target = member
    }

    function hideCardMenu(): void {
      cardMenu.visible = false
      cardMenu.target = null
    }

    async function removeFromCategory(): Promise<void> {
      const target = cardMenu.target
      hideCardMenu()
      if (!target) return
      try {
        const result = await (window as any).electronAPI.categoryMembersApply({
          members: [{ resourceType: target.identity, resourceId: target.resourceId }],
          addCategoryIds: [],
          removeCategoryIds: [props.categoryId],
        })
        if (!result || !result.ok) {
          notify.toast('error', t('categories.detail.title'), t('categories.errors.fallback'))
        }
        // 列表刷新由 categories-changed 广播驱动
      } catch (_) {
        notify.toast('error', t('categories.detail.title'), t('categories.errors.fallback'))
      }
    }

    async function loadCategoryMeta(): Promise<void> {
      try {
        const result = await (window as any).electronAPI.categoryGet({ categoryId: props.categoryId })
        if (result && result.ok && result.data) category.value = result.data.category
      } catch (_) { /* 名称显示回退默认标题 */ }
    }

    function goBack(): void {
      router.push({ name: 'category-center' }).catch(() => { /* 忽略 */ })
    }

    function reload(): void {
      members.load()
    }

    // 分类被删除（广播）→ 退回分类中心
    watch(members.deleted, (d) => {
      if (d) {
        notify.toast('warning', t('categories.detail.title'), t('categories.detail.deletedNotice'))
        goBack()
      }
    })

    onMounted(() => {
      // 参数守卫（v3 §1.1/§1.5）：系统 ID → 既有页面路由；非法 → 分类中心
      if (isSystemCategoryId(props.categoryId)) {
        router.replace({ name: props.categoryId }).catch(() => { /* 忽略 */ })
        return
      }
      if (!isCustomCategoryIdShape(props.categoryId)) {
        notify.toast('error', t('categories.detail.title'), t('categories.detail.invalidId'))
        router.replace({ name: 'category-center' }).catch(() => { /* 忽略 */ })
        return
      }
      window.addEventListener('click', hideCardMenu)
      members.subscribe()
      members.load()
      loadCategoryMeta()
    })

    onBeforeUnmount(() => {
      window.removeEventListener('click', hideCardMenu)
      members.dispose()
    })

    return {
      t,
      category, sortBy, currentPage,
      rawItems: members.rawItems,
      total: members.total,
      loading: members.loading,
      loadingMore: members.loadingMore,
      loadError: members.loadError,
      reloadFailed: members.reloadFailed,
      hasMore: members.hasMore,
      loadedCount: members.loadedCount,
      loadMore: members.loadMore,
      skippedTotal, sortedItems, totalPages, pagedItems,
      cardTypeFor, openResource, handleTagClick, openInSearch,
      cardMenu, showCardMenu, removeFromCategory,
      goBack, reload,
      resolveIconKey,
    }
  },
})
</script>

<style scoped>
.category-resource-view {
  height: 100%;
  overflow-y: auto;
  padding: var(--spacing-lg) var(--spacing-xl);
  box-sizing: border-box;
}
.category-resource-sort { display: flex; align-items: center; gap: 6px; font-size: 13px; white-space: nowrap; }
.category-resource-select {
  padding: 4px 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
}
.category-resource-notice {
  padding: 6px 12px;
  margin-bottom: 8px;
  border-radius: 6px;
  background: var(--status-warning-soft);
  font-size: 12px;
}
.category-resource-notice-error { background: var(--status-error-soft); }
.category-resource-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 14px;
}
.category-resource-pagination {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 12px;
  padding: 14px 0 6px;
}
.category-resource-pagination button {
  padding: 2px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.category-resource-pagination button:disabled { opacity: 0.4; cursor: default; }
.category-resource-loadmore { display: flex; justify-content: center; padding: 8px 0 16px; }
.category-resource-loadmore-count { font-size: 12px; opacity: 0.75; margin-left: 8px; }
.category-btn {
  padding: 5px 14px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.category-btn:disabled { opacity: 0.5; cursor: default; }
.category-resource-context-menu {
  position: fixed;
  z-index: 3000;
  min-width: 140px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-popover);
  box-shadow: var(--shadow-md);
  overflow: hidden;
}
.category-resource-context-item {
  padding: 8px 14px;
  font-size: 13px;
  cursor: pointer;
  color: var(--text-primary);
}
.category-resource-context-item:hover { background: var(--color-primary-soft); }
</style>
