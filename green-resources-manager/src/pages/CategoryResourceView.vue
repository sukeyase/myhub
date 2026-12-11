<template>
  <div class="category-resource-view">
    <!-- 共享页头 actions 只保留导航与导入入口。 -->
    <AppPageHeader layout="page"
      :title="category?.displayName || t('categories.detail.title')"
      :description="t('categories.detail.description')"
      :icon="resolveIconKey(category?.icon || 'folder')"
    >
      <template #actions>
        <AppButton type="secondary" size="sm" variant="soft" class="category-btn" @click="goBack">
          <AppIcon name="chevron-left" decorative size="14" /> {{ backLabel }}
        </AppButton>
        <AppButton type="secondary" size="sm" variant="soft" @click="openInSearch"><AppIcon name="search" decorative size="14" /> {{ t('categories.card.searchIn') }}</AppButton>
        <AppButton type="primary" size="sm" variant="solid" class="category-btn-primary" @click="openCategoryImport('files')">
          <AppIcon name="file" decorative size="14" /> {{ t('categories.detail.importResources') }}
        </AppButton>
        <AppButton type="primary" size="sm" variant="soft" @click="openCategoryImport('folder')">
          <AppIcon name="folder" decorative size="14" /> {{ t('categories.detail.importFolder') }}
        </AppButton>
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

    <div v-if="!loading && !loadError" class="category-resource-toolbar">
      <ResourceViewOptions v-model="viewMode" v-model:cover-fit="coverFit" />
      <AppButton v-if="creatorFilter" type="secondary" size="sm" variant="soft" class="creator-filter" @click="creatorFilter = null">
        {{ t('common.resourceView.clearCreator', { name: creatorFilter.name }) }}
      </AppButton>
      <span class="category-resource-toolbar__count">
        {{ t('categories.detail.resourceCount', { count: total }) }}
      </span>
      <AppSearchField size="sm"
        v-model="keywordFilter"
        class="category-resource-toolbar__search"
        input-class="category-resource-toolbar__search-input"
        :placeholder="t('categories.detail.resourceSearchPlaceholder')"
        :ariaLabel="t('categories.detail.resourceSearchPlaceholder')"
        :clear-label="t('common.clear')"
        type="search"
        @clear="keywordFilter = ''"
      />
      <div class="category-resource-toolbar__control category-resource-sort">
        <label :for="sortControlId">{{ t('common.sort') }}</label>
        <AppSelect :id="sortControlId" v-model="sortBy" class="category-resource-select" size="sm" :options="sortOptions" />
      </div>
      <label class="category-resource-toolbar__control category-resource-size">
        <span>{{ t('categories.detail.cardSize') }}</span>
        <AppSlider v-model="cardSize" input-id="category-resource-card-size" :min="140" :max="260" :step="20" unit="px" />
      </label>
    </div>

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
      v-else-if="rawItems.length === 0 && !hasMore"
      state="empty"
      :title="t('categories.detail.empty')"
      :description="t('categories.detail.emptyHint')"
      icon="folder"
      illustration-semantic="folder"
    />

    <template v-else>
      <AppStateBlock
        v-if="filteredItems.length === 0"
        state="empty"
        :title="keywordFilter.trim() ? t('categories.detail.noMatches') : t('categories.detail.loadedEmpty')"
        :icon="keywordFilter.trim() ? 'search' : 'folder'"
        :description="!keywordFilter.trim() && hasMore ? t('categories.detail.loadedEmptyHint') : undefined"
        :illustration-semantic="keywordFilter.trim() ? 'search' : 'folder'"
      />
      <ResourceLibraryCollection
        v-else-if="pagedItems.length > 0"
        :class="{ 'category-resource-grid': viewMode === 'grid' }"
        :items="pagedItems"
        :item-key="coverIdentity"
        :view-mode="viewMode"
        :scale="cardSize / 180 * 100"
        :custom-layout-style="legacyGridStyle"
        :single-column-on-mobile="false"
      >
        <template #item="{ item: member, viewMode: itemViewMode }">
          <MediaCard
            :aggregate-read-only="itemViewMode !== 'grid'"
            :resource-library-presentation="itemViewMode === 'list'"
            :masonry="itemViewMode === 'masonry'"
            :masonry-cover-fit="coverFit"
            :data-library-cover-fit="itemViewMode !== 'list' ? coverFit : undefined"
            :cover-identity="coverIdentity(member)"
            :masonry-favorite="canFavoriteCard(member)"
            :favorite-pending="cardFavorite.pending.has(coverIdentity(member))"
            :masonry-menu-label="t('common.resourceView.menu')"
            @creator-click="handleCreatorClick"
            @favorite-toggle="toggleCardFavorite(member)"
            @masonry-menu="showCardMenu($event, member, false)"
            :item="member.resource"
            :type="cardTypeFor(member)"
            :is-detail-selected="selectedPreview?.identity === member.identity && selectedPreview?.resourceId === member.resourceId"
            :is-electron-environment="true"
            :tags-clickable="true"
            role="button"
            tabindex="0"
            data-quicklook-selectable="true"
            :aria-current="selectedPreview?.identity === member.identity && selectedPreview?.resourceId === member.resourceId ? 'true' : undefined"
            :data-quicklook-key="`${member.identity}::${member.resourceId}`"
            @click="previewResource(member)"
            @keydown.capture="handleMemberKeydown($event, member)"
            @contextmenu.prevent="showCardMenu($event, member)"
            @tag-click="handleTagClick"
          />
        </template>
      </ResourceLibraryCollection>

      <nav
        v-if="hasMore || loadedCount > 0"
        class="category-resource-pagination"
        :aria-label="t('categories.detail.paginationLabel')"
      >
        <span class="category-resource-pagination__range">
          {{ t('categories.detail.resultsRange', { start: visibleStart, end: visibleEnd, matches: filteredItems.length, loaded: loadedCount, total }) }}
        </span>
        <div class="category-resource-pagination__pages">
          <button v-if="currentPage > 1" type="button" @click="currentPage--">{{ t('categories.detail.previousPage') }}</button>
          <span>{{ t('categories.detail.pageStatus', { page: currentPage, pages: totalPages }) }}</span>
          <button v-if="currentPage < totalPages" type="button" @click="currentPage++">
            {{ t('categories.detail.nextPage') }}
          </button>
          <button v-else-if="hasMore" type="button" class="category-btn category-resource-loadmore" :disabled="loadingMore" @click="loadMore">
            {{ loadingMore ? t('categories.detail.loadingMore') : t('categories.detail.loadMore') }}
          </button>
        </div>
      </nav>
    </template>

    </main>

    <aside v-if="selectedPreview" class="category-resource-preview" :aria-label="t('categories.detail.previewTitle')">
      <header class="category-resource-preview__header">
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
        @tag-click="handleTagClick"
      />
    </aside>
    </div>

    <FunContextMenu
      :visible="cardMenu.visible"
      :position="{ x: cardMenu.x, y: cardMenu.y }"
      :menu-items="categoryMenuItems"
      :focus-trigger="cardMenu.trigger"
      @item-click="handleCardMenuItemClick"
      @dismiss="dismissCardMenu"
    />
  </div>
</template>

<script lang="ts">
import { useId, defineComponent, ref, computed, reactive, watch, onMounted, onBeforeUnmount } from 'vue'
import i18n from '../locales'
import { useRouter } from 'vue-router'
import MediaCard from '../components/MediaCard.vue'
import ResourceLibraryCollection from '../components/resource-library/ResourceLibraryCollection.vue'
import { isFavoritableResourceType } from '../utils/favoriteStatus'
import ResourceViewOptions from '../components/resource-library/ResourceViewOptions.vue'
import { useResourceViewPreference } from '../composables/useResourceViewPreference'
import { useResourceCardFavorite } from '../composables/useResourceCardFavorite'
import { canOpenCoverStudio, resourceCoverTarget } from '../composables/useCoverOverride'
import { openUnifiedCoverStudio } from '../composables/useUnifiedCoverStudio'
import { canOpenDossierStudio, openDossierEntity, studioMenuAction } from '../components/dossier/dossierStudio'
import { hasFacetDiscovery, navigateToEditorialFacet, navigateToFacet } from '../utils/facetRoute'
import { matchesEditorialCreator, type EditorialCreatorSelection } from '../components/media-card/editorialCredit'
import AppButton from '../components/common/AppButton.vue'
import AppIcon from '../components/common/AppIcon.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import AppSelect from '../components/common/AppSelect.vue'
import AppSlider from '../components/common/AppSlider.vue'
import AppSearchField from '../components/common/AppSearchField.vue'
import DetailPanel from '../components/DetailPanel.vue'
import FunContextMenu, { type ContextMenuItem } from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import { useCategoryMembers, type HydratedCategoryMember } from '../composables/useCategoryMembers'
import { isSystemCategoryId, isCustomCategoryIdShape } from '../utils/categoryRoute'
import { mediaCardTypeForResource, CANONICAL_LEAF_TO_RAW_TYPE } from '../utils/resourceTypeRegistry'
import { buildSearchLocation } from '../utils/searchQueryRoute'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { executeResourceFolderAction } from '../utils/genericResourceFolderAction'
import { executeActionHandler } from '../utils/ResourceActionHandlers'
import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'
import { useQuickLookContext, type QuickLookOpenMode } from '../composables/useQuickLookContext'
import { useWorkspaceStartRouteNavigation } from '../composables/useWorkspaceStartNavigation'
import { hasBlockingShortcutOverlay, isQuickLookControlTarget } from '../utils/quickLookShortcutGuards'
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
  components: { MediaCard, ResourceLibraryCollection, ResourceViewOptions, AppButton, AppIcon, AppPageHeader, AppStateBlock, AppSelect, AppSlider, AppSearchField, DetailPanel, FunContextMenu },
  props: {
    categoryId: { type: String, required: true },
  },
  setup(props) {
    const router = useRouter()
    const workspaceStartRouteNavigation = useWorkspaceStartRouteNavigation(router)
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string

    const category = ref<CategoryRecord | null>(null)
    const selectedPreview = ref<HydratedCategoryMember | null>(null)
    const categoryDragOver = ref(false)
    const keywordFilter = ref('')
    const cardSize = ref(180)
    const batchImportCoordinator = useBatchImportCoordinator()
    // 批 6｜categoryGet 已返回的 ancestors（根 → 直接父）；不另造读取 IPC。
    const ancestors = ref<CategoryRecord[]>([])
    const sortControlId = useId()
    const sortBy = ref<'default' | 'nameAsc' | 'nameDesc' | 'addedDesc'>('default')
    const viewMode = useResourceViewPreference(() => 'category.' + props.categoryId, 'masonry')
    const coverFit = ref<'cover' | 'contain'>('cover')
    const creatorFilter = ref<EditorialCreatorSelection | null>(null)
    function handleCreatorClick(selection: EditorialCreatorSelection) {
      if (!navigateToEditorialFacet(router, selection, workspaceStartRouteNavigation)) creatorFilter.value = selection
    }
    const cardFavorite = useResourceCardFavorite()
    const coverIdentity = (item: HydratedCategoryMember) => JSON.stringify(['category', props.categoryId, item.identity, item.resourceId])
    const canFavoriteCard = (item: HydratedCategoryMember) => isFavoritableResourceType(item.identity)
    function toggleCardFavorite(item: HydratedCategoryMember) {
      if (!canFavoriteCard(item) || !pagedItems.value.includes(item)) return
      return cardFavorite.toggle(coverIdentity(item), item.resource)
    }
    const legacyGridStyle = computed(() => ({
      gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, ' + cardSize.value + 'px), 1fr))',
      gap: '14px',
      padding: '0',
    }))
    const currentPage = ref(1)
    watch(creatorFilter, () => { currentPage.value = 1 })

    /** 失效父级/损坏链脱敏警告标签：只输出固定标签，不含路径、SQL、id 或异常原文。 */
    const BREADCRUMB_CHAIN_WARN_TAG = 'grm-category-breadcrumb-chain-invalid'
    let chainWarned = false

    // ---- 同路由参数切换会话（ACCEPT-119 P1）----
    // categoryGet/ancestors 等元数据随 props.categoryId 切换整体重建：
    // metaGeneration 递增使旧分类的晚到 categoryGet 结果零写入。
    let metaGeneration = 0
    let categorySession = 0

    function resetMetaSession(): void {
      categorySession += 1
      category.value = null
      ancestors.value = []
      chainWarned = false
      currentPage.value = 1
      cardMenu.visible = false
      cardMenu.target = null
      cardMenu.trigger = null
      keywordFilter.value = ''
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

    function descriptionOf(member: HydratedCategoryMember): string {
      const raw = BaseResources.extractPrimitiveValue(
        (member.resource as any)?.description?.value ?? (member.resource as any)?.description
      )
      return typeof raw === 'string' ? raw : ''
    }

    const sortOptions = computed(() => [
      { value: 'default', label: t('categories.detail.sortDefault') },
      { value: 'nameAsc', label: t('categories.detail.sortNameAsc') },
      { value: 'nameDesc', label: t('categories.detail.sortNameDesc') },
      { value: 'addedDesc', label: t('categories.detail.sortAddedDesc') },
    ])

    /** 排序仅作用于已加载集合（hasMore 时提示条外显，v3 §2.4） */
    const sortedItems = computed<HydratedCategoryMember[]>(() => {
      const list = [...members.rawItems.value]
      if (sortBy.value === 'nameAsc') list.sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
      else if (sortBy.value === 'nameDesc') list.sort((a, b) => nameOf(b).localeCompare(nameOf(a)))
      else if (sortBy.value === 'addedDesc') list.sort((a, b) => (a.addedAt < b.addedAt ? 1 : a.addedAt > b.addedAt ? -1 : 0))
      return list
    })

    const filteredItems = computed<HydratedCategoryMember[]>(() => {
      const query = keywordFilter.value.trim().toLocaleLowerCase()
      const selection = creatorFilter.value
      return sortedItems.value.filter(member =>
        (!query || `${nameOf(member)}\n${descriptionOf(member)}`.toLocaleLowerCase().includes(query)) &&
        (!selection || matchesEditorialCreator(member.resource, selection))
      )
    })

    const totalPages = computed(() => Math.max(1, Math.ceil(filteredItems.value.length / PAGE_SIZE)))
    const pagedItems = computed(() => {
      const start = (currentPage.value - 1) * PAGE_SIZE
      return filteredItems.value.slice(start, start + PAGE_SIZE)
    })
    const visibleStart = computed(() => filteredItems.value.length > 0 ? (currentPage.value - 1) * PAGE_SIZE + 1 : 0)
    const visibleEnd = computed(() => Math.min(currentPage.value * PAGE_SIZE, filteredItems.value.length))
    watch([sortBy, keywordFilter], () => { currentPage.value = 1 })
    watch(filteredItems, () => {
      if (currentPage.value > totalPages.value) currentPage.value = 1
    })

    function cardTypeFor(member: HydratedCategoryMember): string {
      return mediaCardTypeForResource(member.identity)
    }

    /** 卡片点击 → 深链到目标资源页（audioFolder 无深链契约身份，直接进 audio 页） */
    function openResource(member: HydratedCategoryMember, action: 'open' | undefined = undefined): Promise<boolean> {
      const pageId = IDENTITY_TO_PAGE[member.identity]
      if (!pageId) return Promise.resolve(false)
      if (member.identity === 'audioFolder') {
        if (action === 'open') {
          return openAudioFolder(member)
        }
        return workspaceStartRouteNavigation.push({ name: pageId })
      }
      const rawInJson = (member.resource as any)?.resourceType
      const rawType = BaseResources.extractPrimitiveValue(rawInJson?.value ?? rawInJson)
      const queryType = typeof rawType === 'string' && rawType !== ''
        ? rawType
        : CANONICAL_LEAF_TO_RAW_TYPE[member.identity] || member.identity
      return workspaceStartRouteNavigation.push({
        name: pageId,
        query: { resourceId: member.resourceId, resourceType: queryType, pageId, ...(action ? { action } : {}) },
      })
    }

    /** 与资源页普通卡片一致：进入可信资源深链并消费 action=open。 */
    function launchResource(member: HydratedCategoryMember): Promise<boolean> {
      return openResource(member, 'open')
    }

    function memberResourcePath(resource: any): string | null {
      const value = BaseResources.extractPrimitiveValue(resource?.resourcePath?.value ?? resource?.resourcePath)
      return typeof value === 'string' && value.trim() ? value : null
    }

    async function openAudioFolder(member: HydratedCategoryMember): Promise<boolean> {
      const result = await executeActionHandler(member.resource, {
        isElectronEnvironment: true,
        updateResource: async () => { /* Folder open does not update the resource. */ },
      })
      if (!result.ok) {
        notify.toast('error', t('categories.detail.title'), t('categories.errors.fallback'))
      }
      return result.ok
    }

    async function openMemberFolder(member: HydratedCategoryMember): Promise<void> {
      await executeResourceFolderAction(
        member.resource,
        notify,
        true,
        (window as any).electronAPI,
        memberResourcePath,
      )
    }

    /** Quick Look's system action uses the existing storage/path guard before the shell call. */
    async function openMemberWithSystem(member: HydratedCategoryMember): Promise<void> {
      if (member.identity === 'audioFolder' || member.identity === 'videoFolder') {
        await openMemberFolder(member)
        return
      }
      const api = (window as any).electronAPI
      if (!api?.openExternal) {
        notify.toast('error', t('categories.detail.title'), t('categories.errors.fallback'))
        return
      }
      try {
        await executeGuardedResourceAction(member.resource, member.identity, async resolvedPath => {
          const result = await api.openExternal(resolvedPath)
          if (!result?.success) throw new Error('SYSTEM_OPEN_FAILED')
        })
      } catch (_) {
        notify.toast('error', t('categories.detail.title'), t('categories.errors.fallback'))
      }
    }

    async function openQuickLookItem(member: HydratedCategoryMember, mode: QuickLookOpenMode): Promise<boolean | void> {
      if (member.identity === 'audioFolder') return openAudioFolder(member)
      if (mode === 'system') return openMemberWithSystem(member)
      return launchResource(member)
    }

    function previewResource(member: HydratedCategoryMember): void {
      selectedPreview.value = member
    }

    function handleMemberKeydown(event: KeyboardEvent, member: HydratedCategoryMember): void {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (event.target !== event.currentTarget) return
      if (hasBlockingShortcutOverlay(false) || isQuickLookControlTarget(event.target)) return
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        const trigger = event.currentTarget
        if (!(trigger instanceof HTMLElement)) return
        event.preventDefault()
        event.stopPropagation()
        const bounds = trigger.getBoundingClientRect()
        showCardMenu({ clientX: bounds.left, clientY: bounds.bottom, currentTarget: trigger }, member)
        return
      }
      const opensQuickLook = event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space'
      if (event.key !== 'Enter' && !opensQuickLook) return
      event.preventDefault()
      event.stopPropagation()
      previewResource(member)
      if (opensQuickLook) quickLook.openSelected()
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
      if (navigateToFacet(router, 'tag', tag, workspaceStartRouteNavigation)) return
      router.push(buildSearchLocation({ categoryIds: [props.categoryId], tags: [tag], tagMode: 'all' })).catch(() => { /* 忽略 */ })
    }

    /** Phase 17：携带当前分类 categoryIds 进入全局搜索 */
    function openInSearch(): void {
      router.push(buildSearchLocation({ categoryIds: [props.categoryId] })).catch(() => { /* 忽略 */ })
    }

    // ---- 右键：从此分类移出（单项，经 apply 单事务） ----
    const cardMenu = reactive({
      visible: false, x: 0, y: 0, target: null as HydratedCategoryMember | null,
      trigger: null as HTMLButtonElement | null,
    })

    const categoryMenuItems = computed<ContextMenuItem[]>(() => {
      const items: ContextMenuItem[] = [
        { key: 'open', icon: 'eye', label: t('search.actions.open') },
      ]
      const member = cardMenu.target
      if (member && canOpenCoverStudio() && resourceCoverTarget(member.identity, member.resourceId)) {
        items.push({ key: 'change-cover', icon: 'manga', label: '更换封面' })
      }
      if (canOpenDossierStudio()) items.push(studioMenuAction())
      if (cardMenu.target?.identity !== 'website') {
        items.push({ key: 'showInFolder', icon: 'folder-open', label: t('search.actions.showInFolder') })
      }
      items.push(
        { key: 'openSourcePage', icon: 'folder', label: t('categories.detail.openSourcePage') },
        { key: 'removeFromCategory', icon: 'trash', label: t('categories.contextMenu.removeFromCategory') },
      )
      return items
    })

    function showCardMenu(
      event: Pick<MouseEvent, 'clientX' | 'clientY' | 'currentTarget'>,
      member: HydratedCategoryMember,
      selectPreview = true,
    ): void {
      cardMenu.visible = true
      const bounds = event instanceof MouseEvent && event.type === 'click' && event.detail === 0 &&
        event.currentTarget instanceof HTMLElement ? event.currentTarget.getBoundingClientRect() : null
      cardMenu.x = bounds?.left ?? event.clientX
      cardMenu.y = bounds?.bottom ?? event.clientY
      cardMenu.target = member
      // The shared menu only needs focus and bounds. MediaCard's focusable root may be a div.
      cardMenu.trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget as HTMLButtonElement : null
      if (selectPreview) selectedPreview.value = member
    }

    function hideCardMenu(): void {
      cardMenu.visible = false
      cardMenu.target = null
      cardMenu.trigger = null
    }

    function dismissCardMenu(restoreFocus: boolean): void {
      const trigger = cardMenu.trigger
      hideCardMenu()
      if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true })
    }

    async function removeFromCategory(): Promise<void> {
      const target = cardMenu.target
      hideCardMenu()
      if (!target) return
      const session = categorySession
      const categoryId = props.categoryId
      try {
        const result = await (window as any).electronAPI.categoryMembersApply({
          members: [{ resourceType: target.identity, resourceId: target.resourceId }],
          addCategoryIds: [],
          removeCategoryIds: [categoryId],
        })
        if (session !== categorySession || categoryId !== props.categoryId) return
        if (!result || !result.ok) {
          notify.toast('error', t('categories.detail.title'), t('categories.errors.fallback'))
          return
        }
        if (result.data?.removedCount || result.data?.missingCount) clearMemberPreview(target)
        // 列表刷新由 categories-changed 广播驱动
      } catch (_) {
        if (session === categorySession && categoryId === props.categoryId) {
          notify.toast('error', t('categories.detail.title'), t('categories.errors.fallback'))
        }
      }
    }

    function handleCardMenuItemClick(item: ContextMenuItem): void {
      const target = cardMenu.target
      if (item.key === 'removeFromCategory') {
        void removeFromCategory()
        return
      }
      if (item.key === 'change-cover') {
        dismissCardMenu(true)
        const coverTarget = target && resourceCoverTarget(target.identity, target.resourceId)
        if (coverTarget && canOpenCoverStudio()) openUnifiedCoverStudio(coverTarget)
        return
      }
      hideCardMenu()
      if (!target) return
      if (item.key === 'dossier') openDossierEntity(target.identity, target.resourceId)
      else if (item.key === 'open') launchResource(target)
      else if (item.key === 'showInFolder') void openMemberFolder(target)
      else if (item.key === 'openSourcePage') openResource(target)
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
      router.push(hasFacetDiscovery() ? { name: 'category-center', query: { tab: 'collections' } } : { name: 'category-center' }).catch(() => { /* 忽略冗余导航 */ })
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
        quickLook.close()
        creatorFilter.value = null
        coverFit.value = 'cover'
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

    const quickLook = useQuickLookContext()
    function clearMemberPreview(member: HydratedCategoryMember): void {
      const preview = selectedPreview.value
      if (preview?.identity === member.identity && preview.resourceId === member.resourceId) {
        selectedPreview.value = null
      }
      const item = quickLook.currentItem.value
      if (isActiveCategory() && item?.scope === 'category' && item.key === `${member.identity}::${member.resourceId}`) {
        quickLook.close()
      }
    }

    watch(members.rawItems, items => {
      // A partial page cannot establish that a previously loaded member is gone.
      if (members.hasMore.value || items.length !== members.total.value) return
      const preview = selectedPreview.value
      if (preview && !items.some(item => item.identity === preview.identity && item.resourceId === preview.resourceId)) {
        clearMemberPreview(preview)
      }
      const quickLookItem = quickLook.currentItem.value
      if (isActiveCategory() && quickLookItem?.scope === 'category'
        && !items.some(item => `${item.identity}::${item.resourceId}` === quickLookItem.key)) {
        quickLook.close()
      }
    })

    function isActiveCategory(): boolean {
      return router.currentRoute.value.name === 'category-detail'
        && String(router.currentRoute.value.params.categoryId ?? '') === props.categoryId
    }

    const unregisterQuickLook = quickLook.register<HydratedCategoryMember>({
      scope: 'category',
      getOrderedItems: () => filteredItems.value,
      getSelectedItem: () => selectedPreview.value,
      getKey: member => `${member.identity}::${member.resourceId}`,
      getResource: member => member.resource,
      getResourceType: member => member.identity,
      getTitle: nameOf,
      getSubtitle: descriptionOf,
      selectItem: member => {
        const index = filteredItems.value.findIndex(item =>
          item.identity === member.identity && item.resourceId === member.resourceId
        )
        if (index < 0) return
        currentPage.value = Math.floor(index / PAGE_SIZE) + 1
        selectedPreview.value = member
      },
      openItem: openQuickLookItem,
      isActive: isActiveCategory,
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
      categorySession += 1
      metaGeneration += 1 // 卸载后晚到 categoryGet 结果零写入
      unregisterQuickLook()
      window.removeEventListener('click', hideCardMenu)
      members.dispose()
    })

    return {
      t,
      viewMode, coverFit, creatorFilter, handleCreatorClick, coverIdentity, canFavoriteCard, cardFavorite, toggleCardFavorite, legacyGridStyle,
      category, sortBy, sortOptions, sortControlId, currentPage, keywordFilter, cardSize,
      rawItems: members.rawItems,
      total: members.total,
      loading: members.loading,
      loadingMore: members.loadingMore,
      loadError: members.loadError,
      reloadFailed: members.reloadFailed,
      hasMore: members.hasMore,
      loadedCount: members.loadedCount,
      loadMore: members.loadMore,
      skippedTotal, sortedItems, filteredItems, totalPages, pagedItems, visibleStart, visibleEnd,
      cardTypeFor, openResource, launchResource, handleTagClick, openInSearch,
      selectedPreview, categoryDragOver, previewResource, handleMemberKeydown, detailPreviewType,
      openCategoryImport, handleCategoryDragOver, handleCategoryDragLeave, handleCategoryDrop,
      cardMenu, categoryMenuItems, showCardMenu, dismissCardMenu, hideCardMenu, removeFromCategory, handleCardMenuItemClick,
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
  padding-inline: var(--page-gutter-x);
  padding-block-end: var(--spacing-lg);
  box-sizing: border-box;
}
.category-resource-workspace { display: flex; flex: 1 1 auto; gap: var(--spacing-lg, 16px); min-height: 0; position: relative; }
.category-resource-workspace.is-drag-over::after { content: ''; position: absolute; inset: 6px; pointer-events: none; border: 2px dashed var(--color-primary); border-radius: var(--radius-lg, 12px); background: color-mix(in srgb, var(--color-primary) 5%, transparent); }
.category-resource-main { container-type: inline-size; flex: 1 1 auto; min-width: 0; min-height: 0; overflow-y: auto; }
.category-resource-preview { flex: 0 0 min(360px, 34%); min-width: 270px; max-height: 100%; overflow-y: auto; padding: var(--spacing-md, 12px); border: 1px solid var(--surface-border-color, var(--border-color)); border-radius: var(--radius-lg, 12px); background: var(--surface-popover-background, var(--bg-card)); backdrop-filter: var(--surface-sheet-filter, none); -webkit-backdrop-filter: var(--surface-sheet-filter, none); box-shadow: var(--surface-sheet-shadow, var(--shadow-sm)); }
.category-resource-preview__header { display: flex; align-items: center; justify-content: space-between; gap: var(--spacing-sm, 8px); margin-bottom: var(--spacing-md, 12px); }
.category-resource-preview__actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; width: 100%; }
.category-resource-sort { max-inline-size: 100%; }
.category-resource-toolbar { display: flex; flex-wrap: nowrap; align-items: center; gap: var(--page-toolbar-gap); margin-block: var(--page-toolbar-gap); }
.category-resource-toolbar__count { flex: 0 0 auto; color: var(--text-secondary); font-size: var(--font-size-sm, 12px); font-variant-numeric: tabular-nums; white-space: nowrap; }
.category-resource-toolbar__search { flex: 1 1 180px; min-width: min(140px, 100%); max-width: 320px; }
.category-resource-toolbar__control { display: flex; align-items: center; gap: var(--spacing-sm, 8px); color: var(--text-secondary); font-size: var(--font-size-sm, 12px); white-space: nowrap; }
.category-resource-toolbar :deep(.fun-select.category-resource-select) { flex: 0 1 180px; min-width: 0; max-width: 220px; }
.category-resource-size { flex: 0 0 auto; }
.category-resource-size :deep(.fun-slider__input) { inline-size: 76px; flex-basis: 76px; }
.category-resource-toolbar { --control-min-block-size: 32px; }
@media (pointer: coarse) {
  .category-resource-toolbar { --control-min-block-size: 44px; }
}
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
.category-resource-notice {
  padding: 6px 12px;
  margin-bottom: 8px;
  border-radius: 6px;
  background: var(--status-warning-soft);
  font-size: 12px;
}
.category-resource-notice-error { background: var(--status-error-soft); }
.category-resource-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--spacing-sm, 8px) var(--spacing-md, 12px);
  padding: var(--spacing-md, 12px) 0 6px;
  margin-top: var(--spacing-sm, 8px);
  border-top: 1px solid var(--border-color);
}
.category-resource-pagination__range { flex: 1 1 220px; min-width: 0; color: var(--text-secondary); font-size: var(--font-size-sm, 12px); line-height: var(--line-height-base); font-variant-numeric: tabular-nums; }
.category-resource-pagination__pages { display: flex; align-items: center; justify-content: center; gap: 8px; color: var(--text-secondary); font-size: var(--font-size-sm, 12px); white-space: nowrap; }
.category-resource-pagination__pages button {
  min-width: 2.25rem;
  min-height: 2.25rem;
  padding: 2px 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--action-secondary-bg, transparent);
  color: var(--text-secondary);
  cursor: pointer;
}
.category-resource-pagination__pages button:hover:not(:disabled) { background: var(--action-secondary-hover, var(--bg-hover)); color: var(--text-primary); }
.category-resource-pagination__pages button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.category-resource-pagination__pages button:disabled { opacity: 0.4; cursor: default; }
.category-resource-pagination__pages .category-resource-loadmore { min-width: 0; min-height: 2.25rem; padding: 5px 12px; }
.category-btn:not(.fun-button) {
  padding: 5px 14px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.category-btn:disabled { opacity: 0.5; cursor: default; }
@container (width < 680px) {
  .category-resource-toolbar { flex-wrap: wrap; }
}

@media (max-width: 900px) {
  .category-resource-workspace.has-preview {
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }
  .category-resource-workspace.has-preview .category-resource-main {
    flex: 1 1 0;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .category-resource-preview {
    flex: 0 1 46%;
    min-width: 0;
    min-height: 0;
    max-height: 55%;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .category-resource-preview__header {
    position: sticky;
    top: calc(-1 * var(--spacing-md, 12px));
    z-index: 2;
    padding: var(--spacing-md, 12px);
    margin: calc(-1 * var(--spacing-md, 12px)) calc(-1 * var(--spacing-md, 12px)) var(--spacing-md, 12px);
    border-bottom: 1px solid var(--surface-border-color, var(--border-color));
    background: var(--surface-popover-background, var(--bg-card));
  }
  .category-resource-preview__actions .category-btn:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
}
@media (max-width: 700px) {
  .category-resource-toolbar__count { flex-basis: 100%; }
  .category-resource-toolbar__search { flex-basis: 100%; max-width: none; }
  .category-resource-size { flex: 1 1 100%; min-width: 0; }
  .category-resource-size :deep(.fun-slider) { flex: 1 1 auto; min-width: 0; }
  .category-resource-pagination__range { flex-basis: 100%; }
  .category-resource-pagination__pages { flex-wrap: wrap; justify-content: flex-start; }
}
</style>
