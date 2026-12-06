<template>
  <div class="category-resource-view">
    <!-- Round 4B：统一共享页头（返回/搜索/排序入 actions 插槽） -->
    <AppPageHeader
      :title="category?.displayName || t('categories.detail.title')"
      :description="t('categories.detail.description')"
      :icon="resolveIconKey(category?.icon || 'folder')"
    >
      <template #actions>
        <button class="category-btn" @click="goBack">
          <AppIcon name="chevron-left" decorative size="14" /> {{ backLabel }}
        </button>
        <button class="category-btn" @click="openInSearch"><AppIcon name="search" decorative size="14" /> {{ t('categories.card.searchIn') }}</button>
        <button class="category-btn category-btn-primary" @click="openCategoryImport('files')">
          <AppIcon name="file" decorative size="14" /> {{ t('categories.detail.importResources') }}
        </button>
        <button class="category-btn" @click="openCategoryImport('folder')">
          <AppIcon name="folder" decorative size="14" /> {{ t('categories.detail.importFolder') }}
        </button>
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

    <div
      class="category-resource-workspace"
      :class="{ 'is-drag-over': categoryDragOver, 'has-preview': !!selectedPreview }"
      @dragover="handleCategoryDragOver"
      @dragleave="handleCategoryDragLeave"
      @drop="handleCategoryDrop"
    >
    <main class="category-resource-main">
    <!-- 批 6｜面包屑：分类中心 / 祖先分类…… / 当前分类。
         每个祖先段进入对应 category-detail；「分类中心」段返回分类中心；
         当前段为纯文本（aria-current=location），不产生重复导航。
         失效父级/损坏链：只渲染可确认的祖先前缀，不伪造缺失父名，
         当前分类按根级回退（返回分类中心），页面不崩溃不循环。 -->
    <nav
      v-if="breadcrumbSegments.length > 0"
      class="category-breadcrumb"
      :aria-label="t('categories.detail.breadcrumbLabel')"
      data-testid="category-breadcrumb"
    >
      <button
        type="button"
        class="category-breadcrumb__link"
        data-testid="breadcrumb-center"
        @click="goCenter"
      >{{ t('categories.detail.breadcrumbCenter') }}</button>
      <template v-for="segment in breadcrumbSegments" :key="segment.id">
        <span class="category-breadcrumb__sep" aria-hidden="true">/</span>
        <button
          v-if="!segment.isCurrent"
          type="button"
          class="category-breadcrumb__link"
          data-testid="breadcrumb-ancestor"
          :data-category-id="segment.id"
          @click="goCategory(segment.id)"
        >{{ segment.name }}</button>
        <span
          v-else
          class="category-breadcrumb__current"
          aria-current="location"
          data-testid="breadcrumb-current"
        >{{ segment.name }}</span>
      </template>
    </nav>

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
          @click="previewResource(member)"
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

    </main>

    <aside v-if="selectedPreview" class="category-resource-preview" :aria-label="t('categories.detail.previewTitle')">
      <header class="category-resource-preview__header">
        <h2>{{ t('categories.detail.previewTitle') }}</h2>
        <div class="category-resource-preview__actions">
          <button type="button" class="category-btn" @click="openResource(selectedPreview)">
            {{ t('categories.detail.openSource') }}
          </button>
          <button type="button" class="category-btn" @click="selectedPreview = null">
            {{ t('common.close') }}
          </button>
        </div>
      </header>
      <DetailPanel
        :visible="true"
        :embedded="true"
        :item="selectedPreview.resource"
        :type="detailPreviewType(selectedPreview)"
        @close="selectedPreview = null"
      />
    </aside>
    </div>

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
import DetailPanel from '../components/DetailPanel.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import { useCategoryMembers, type HydratedCategoryMember } from '../composables/useCategoryMembers'
import { isSystemCategoryId, isCustomCategoryIdShape } from '../utils/categoryRoute'
import { mediaCardTypeForResource, CANONICAL_LEAF_TO_RAW_TYPE } from '../utils/resourceTypeRegistry'
import { buildSearchLocation } from '../utils/searchQueryRoute'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import notify from '../utils/NotificationService.ts'
import type { CategoryRecord } from '../types/category'
import type { DetailPanelType } from '../types/detailPanel'
import { useBatchImportCoordinator } from '../composables/useBatchImportCoordinator'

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
  components: { MediaCard, AppIcon, AppPageHeader, AppStateBlock, DetailPanel },
  props: {
    categoryId: { type: String, required: true },
  },
  setup(props) {
    const router = useRouter()
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string

    const category = ref<CategoryRecord | null>(null)
    const selectedPreview = ref<HydratedCategoryMember | null>(null)
    const categoryDragOver = ref(false)
    const batchImportCoordinator = useBatchImportCoordinator()
    // 批 6｜categoryGet 已返回的 ancestors（根 → 直接父）；不另造读取 IPC。
    const ancestors = ref<CategoryRecord[]>([])
    const sortBy = ref<'default' | 'nameAsc' | 'nameDesc' | 'addedDesc'>('default')
    const currentPage = ref(1)

    /** 失效父级/损坏链脱敏警告标签：只输出固定标签，不含路径、SQL、id 或异常原文。 */
    const BREADCRUMB_CHAIN_WARN_TAG = 'grm-category-breadcrumb-chain-invalid'
    let chainWarned = false

    // ---- 同路由参数切换会话（ACCEPT-119 P1）----
    // categoryGet/ancestors 等元数据随 props.categoryId 切换整体重建：
    // metaGeneration 递增使旧分类的晚到 categoryGet 结果零写入。
    let metaGeneration = 0

    function resetMetaSession(): void {
      category.value = null
      ancestors.value = []
      chainWarned = false
      currentPage.value = 1
      cardMenu.visible = false
      cardMenu.target = null
      selectedPreview.value = null
    }

    /** 面包屑段（祖先段可点击；当前段为纯文本）。 */
    interface BreadcrumbSegment {
      readonly id: string
      readonly name: string
      readonly isCurrent: boolean
    }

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

    function previewResource(member: HydratedCategoryMember): void {
      selectedPreview.value = member
    }

    function detailPreviewType(member: HydratedCategoryMember): DetailPanelType {
      switch (member.identity) {
        case 'games': return 'game'
        case 'software': return 'software'
        case 'manga': case 'singleImage': return 'image'
        case 'video': return 'video'
        case 'videoFolder': case 'audioFolder': return 'folder'
        case 'audio': return 'audio'
        case 'novel': return 'novel'
        case 'website': return 'website'
        default: return 'file'
      }
    }

    function openCategoryImport(source: 'files' | 'folder' | 'drop', paths?: string[]): void {
      const currentCategory = category.value
      if (!currentCategory || currentCategory.kind !== 'custom') return
      const allowedResourceTypes = Array.isArray(currentCategory.allowedResourceTypes)
        ? [...currentCategory.allowedResourceTypes]
        : []
      void batchImportCoordinator.openSmartImport({
        source,
        ...(paths ? { paths: [...paths] } : {}),
        categoryId: props.categoryId,
        allowedResourceTypes,
        onImported: async () => { await members.load() },
      })
    }

    function handleCategoryDragOver(event: DragEvent): void {
      const transfer = event.dataTransfer
      if (!transfer || (!transfer.types.includes('Files') && transfer.files.length === 0)) return
      event.preventDefault()
      transfer.dropEffect = 'copy'
      categoryDragOver.value = true
    }

    function handleCategoryDragLeave(event: DragEvent): void {
      const current = event.currentTarget
      const next = event.relatedTarget
      if (current instanceof Node && next instanceof Node && current.contains(next)) return
      categoryDragOver.value = false
    }

    function handleCategoryDrop(event: DragEvent): void {
      categoryDragOver.value = false
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (files.length === 0) return
      event.preventDefault()
      const api = window.electronAPI
      const paths = files.map(file => {
        try { return api?.getPathForFile?.(file) ?? '' } catch { return '' }
      }).filter(path => path.trim() !== '')
      if (paths.length === 0) {
        notify.toast('error', t('categories.detail.title'), t('categories.detail.dropPathFailed'))
        return
      }
      openCategoryImport('drop', paths)
    }

    function handleTagClick(tag: string): void {
      router.push(buildSearchLocation({ categoryIds: [props.categoryId], tags: [tag], tagMode: 'all' })).catch(() => { /* 忽略 */ })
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
      const gen = ++metaGeneration
      const requestedCategoryId = props.categoryId // 请求报文在发起时刻绑定当前分类
      const api = window.electronAPI
      if (!api || typeof api.categoryGet !== 'function') return
      try {
        const result = await api.categoryGet({ categoryId: requestedCategoryId })
        // 元数据晚到门禁：已切换分类或已卸载 → 零写入，绝不覆盖新会话。
        if (gen !== metaGeneration || props.categoryId !== requestedCategoryId) return
        if (result && result.ok && result.data) {
          category.value = result.data.category
          // 批 6：ancestors 来自既有 categoryGet 返回（根 → 直接父）；结构异常时按空处理。
          ancestors.value = Array.isArray(result.data.ancestors) ? result.data.ancestors : []
        }
      } catch (_) { /* 名称显示回退默认标题 */ }
    }

    /**
     * 批 6｜可确认祖先前缀校验。
     * 渲染端防御（repository 理论上保证不断链，数据库损坏时兜底）：
     * - 前缀必须自根完整可信：anc[0].parentId === null；相邻 anc[i+1].parentId === anc[i].id；
     * - 末位必须确为当前分类的直接父（anc[k].id === category.parentId）；
     * - 祖先不得包含当前分类自身、不得重复（环）、不得为 system 分类；
     * - 任一条件不满足 → 只保留满足全部条件的更长前缀；没有则视为断链：
     *   当前分类按根级回退（面包屑只显示 分类中心 / 当前，返回分类中心），
     *   记录一次脱敏 warning 标签（固定标签，无数据值），绝不伪造缺失父名。
     */
    const confirmedAncestors = computed<CategoryRecord[]>(() => {
      const current = category.value
      if (!current || current.parentId === null || current.parentId === current.id) return []
      const seen = new Set<string>([current.id])
      const confirmed: CategoryRecord[] = []
      for (const ancestor of ancestors.value) {
        if (!ancestor || typeof ancestor.id !== 'string') break
        if (ancestor.id === current.id || seen.has(ancestor.id)) break
        if (ancestor.kind !== 'custom') break
        const previous = confirmed[confirmed.length - 1]
        if (previous) {
          if (ancestor.parentId !== previous.id) break
        } else if (ancestor.parentId !== null) {
          break // 首个祖先无法确认是根 → 整条链不可信
        }
        seen.add(ancestor.id)
        confirmed.push(ancestor)
        if (ancestor.id === current.parentId) return confirmed // 已覆盖直接父：前缀完整
      }
      // 走完仍未确认直接父：链不完整或断裂。
      if (!chainWarned) {
        chainWarned = true
        console.warn(BREADCRUMB_CHAIN_WARN_TAG)
      }
      return []
    })

    /** 面包屑段序列：分类中心段由模板固定渲染；此处给出 祖先……/当前。 */
    const breadcrumbSegments = computed<BreadcrumbSegment[]>(() => {
      const current = category.value
      if (!current) return []
      const segments: BreadcrumbSegment[] = confirmedAncestors.value.map((a) => ({
        id: a.id,
        name: a.displayName,
        isCurrent: false,
      }))
      segments.push({ id: current.id, name: current.displayName, isCurrent: true })
      return segments
    })

    /** 返回目标：有可确认直接父分类 → 父分类详情；否则分类中心。 */
    const backTargetCategoryId = computed<string | null>(() => {
      const confirmed = confirmedAncestors.value
      return confirmed.length > 0 ? confirmed[confirmed.length - 1].id : null
    })

    const backLabel = computed<string>(() => {
      const parentId = backTargetCategoryId.value
      const parent = parentId ? confirmedAncestors.value[confirmedAncestors.value.length - 1] : null
      return parent
        ? t('categories.detail.backToParent', { name: parent.displayName })
        : t('categories.detail.back')
    })

    function goCenter(): void {
      router.push({ name: 'category-center' }).catch(() => { /* 忽略冗余导航 */ })
    }

    function goCategory(targetCategoryId: string): void {
      router.push({ name: 'category-detail', params: { categoryId: targetCategoryId } }).catch(() => { /* 忽略冗余导航 */ })
    }

    function goBack(): void {
      const parentId = backTargetCategoryId.value
      if (parentId) goCategory(parentId)
      else goCenter()
    }

    function reload(): void {
      members.load()
    }

    // ---- 同路由参数切换（ACCEPT-119 P1）----
    // 面包屑祖先 / 返回父分类 只改变 category-detail 的 categoryId 参数，
    // Vue Router 复用本实例：此处显式切换整个分类详情会话。
    watch(
      () => props.categoryId,
      (nextId: string, prevId: string) => {
        if (nextId === prevId) return
        metaGeneration += 1        // 使旧分类晚到 categoryGet 结果零写入
        resetMetaSession()          // 清空旧元数据/分页/右键目标，避免陈旧内容冒充新分类
        members.switchCategory(nextId)
        if (!isCustomCategoryIdShape(nextId)) return // 防御：非法目标不发起成员/元数据请求
        members.load()
        void loadCategoryMeta()
      },
    )

    // 分类被删除（广播）→ 退回分类中心
    watch(members.deleted, (d) => {
      if (d) {
        notify.toast('warning', t('categories.detail.title'), t('categories.detail.deletedNotice'))
        goBack()
      }
    })

    // ACCEPT-126 阻断二｜结构变化（create/update/reorder/reset，或祖先/他分类 delete，含父分类删除
    // 提升当前子分类）→ 防抖权威元数据刷新。依赖 useCategoryMembers 的单一 categories-changed
    // 订阅与 metaRefreshToken 防抖；loadCategoryMeta 自带 metaGeneration 代次门禁与
    // props.categoryId 门禁，晚到旧响应零写入；绝不重复加载成员列表，不创建新的路由实例。
    watch(
      () => members.metaRefreshToken.value,
      () => {
        if (!isCustomCategoryIdShape(props.categoryId)) return
        if (members.deleted.value) return // 自身已被删除：退出路径已接管，不刷新成不存在详情
        void loadCategoryMeta()
      },
    )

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
      metaGeneration += 1 // 卸载后晚到 categoryGet 结果零写入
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
      selectedPreview, categoryDragOver, previewResource, detailPreviewType,
      openCategoryImport, handleCategoryDragOver, handleCategoryDragLeave, handleCategoryDrop,
      cardMenu, showCardMenu, removeFromCategory,
      goBack, goCenter, goCategory, reload,
      breadcrumbSegments, backLabel,
      resolveIconKey,
    }
  },
})
</script>

<style scoped>
.category-resource-view {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: var(--spacing-lg) var(--spacing-xl);
  box-sizing: border-box;
}
.category-resource-workspace { display: flex; flex: 1 1 auto; gap: var(--spacing-lg, 16px); min-height: 0; position: relative; }
.category-resource-workspace.is-drag-over::after { content: ''; position: absolute; inset: 6px; pointer-events: none; border: 2px dashed var(--color-primary); border-radius: var(--radius-lg, 12px); background: color-mix(in srgb, var(--color-primary) 5%, transparent); }
.category-resource-main { flex: 1 1 auto; min-width: 0; min-height: 0; overflow-y: auto; }
.category-resource-preview { flex: 0 0 min(360px, 34%); min-width: 270px; max-height: 100%; overflow-y: auto; padding: var(--spacing-md, 12px); border: 1px solid var(--border-color); border-radius: var(--radius-lg, 12px); background: var(--bg-card); }
.category-resource-preview__header { display: flex; align-items: center; justify-content: space-between; gap: var(--spacing-sm, 8px); margin-bottom: var(--spacing-md, 12px); }
.category-resource-preview__header h2 { margin: 0; color: var(--text-primary); font-size: var(--font-size-base, 14px); }
.category-resource-preview__actions { display: flex; gap: 6px; }
.category-resource-sort { display: flex; align-items: center; gap: 6px; font-size: 13px; white-space: nowrap; }
/* 批 6｜面包屑：弱化路径导航（分类中心 / 祖先…… / 当前），祖先与中心段可点击。 */
.category-breadcrumb {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
  font-size: 13px;
}
.category-breadcrumb__link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-primary);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
}
.category-breadcrumb__link:hover { text-decoration: underline; }
.category-breadcrumb__link:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.category-breadcrumb__sep { color: var(--text-tertiary); }
.category-breadcrumb__current { color: var(--text-secondary); font-weight: 600; }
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
.category-btn-primary { color: var(--color-primary); border-color: color-mix(in srgb, var(--color-primary) 45%, var(--border-color)); }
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
@media (max-width: 900px) {
  .category-resource-workspace.has-preview { flex-direction: column; overflow-y: auto; }
  .category-resource-workspace.has-preview .category-resource-main { overflow: visible; }
  .category-resource-preview { flex: 0 0 auto; min-width: 0; max-height: 55%; }
}
</style>
