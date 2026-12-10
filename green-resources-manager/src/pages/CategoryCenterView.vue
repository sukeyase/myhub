<template>
  <div class="category-center">
    <nav v-if="discoveryAvailable" class="category-discovery-nav" :aria-label="t('views.category-center.name')">
      <button
        v-for="tab in facetDimensions"
        :key="tab"
        type="button"
        class="category-scope__chip"
        :class="{ 'category-scope__chip--active': dimension === tab }"
        :aria-current="dimension === tab ? 'page' : undefined"
        :data-testid="'category-dimension-' + tab"
        @click="selectDimension(tab)"
      >{{ t('categories.discovery.' + tab) }}</button>
    </nav>
    <CategoryDiscoveryPortal v-if="dimension !== 'collections'" :dimension="dimension" />
    <template v-else>
    <!-- Round 23C 批 2：三栏工作区薄壳（右栏稳定引导态）。 -->
    <CategoryCenterWorkspace
      :right-open="workspacePanels.rightOpen.value"
      :right-label="t('categories.center.workspaceRightLabel')"
      :right-title="t('categories.center.workspaceRightTitle')"
      :right-guide="t('categories.center.workspaceRightGuide')"
      :right-close-label="t('categories.center.workspaceRightClose')"
      :toolbar-label="t('categories.center.toolbarLabel')"
      @update:right-open="workspacePanels.setRightOpen"
      @close="workspacePanels.setRightOpen(false)"
    >
      <template #header>
        <AppPageHeader
          class="category-center__page-header"
          :title="t('views.category-center.name')"
          :description="t('views.category-center.description')"
          icon="category-center"
        >
          <template #actions>
            <AppSearchField
              v-model="searchQuery"
              class="category-search"
              type="text"
              input-class="category-search__input"
              input-test-id="category-search-input"
              clear-button-class="category-search__clear"
              clear-button-test-id="category-search-clear"
              :placeholder="t('categories.center.searchPlaceholder')"
              :ariaLabel="t('categories.center.searchInputAria')"
              :clear-label="t('categories.center.clearSearchAria')"
              @clear="searchQuery = ''"
            />
            <button type="button" class="category-btn category-btn-primary" @click="openCreateDialog">
              <AppIcon name="plus" decorative size="16" /> {{ t('categories.center.create') }}
            </button>
          </template>
        </AppPageHeader>
      </template>

      <template #toolbar>
        <!-- Round 23C 批 4：范围切换（全部/系统分类/用户自定义/隐藏项目，取代旧“显示隐藏分类”
             复选框）与分类名称搜索（纯前端过滤）。搜索始终在当前范围内执行；
             过滤与路径计算零 IPC、不修改任何分类数据。 -->
        <div class="category-toolbar">
          <div
            class="category-scope"
            role="group"
            :aria-label="t('categories.center.scopePlaceholder')"
            data-testid="category-scope"
          >
            <button
              v-for="option in scopeOptions"
              :key="option.value"
              type="button"
              class="category-scope__chip"
              :class="{ 'category-scope__chip--active': scope === option.value }"
              :aria-pressed="scope === option.value ? 'true' : 'false'"
              :data-testid="'category-scope-' + option.value"
              @click="setScope(option.value)"
            >{{ t(option.labelKey) }}</button>
          </div>

          <div class="category-toolbar__spacer" aria-hidden="true"></div>
        </div>
      </template>

      <template #main>
        <div v-if="reloadFailed" class="category-center-notice">{{ t('categories.center.reloadFailed') }}</div>

        <!-- 互斥主状态机：loading / listError / emptyAll / loaded -->
        <AppStateBlock v-if="status === 'loading'" state="loading" :description="t('categories.center.loading')" />
        <AppStateBlock
          v-else-if="status === 'listError'"
          state="error"
          :title="t('categories.center.loadError')"
          icon="warning"
          :action-label="t('categories.center.retry')"
          @action="load"
        />
        <AppStateBlock
          v-else-if="status === 'emptyAll'"
          state="empty"
          :title="t('categories.center.emptyAll')"
          :description="t('categories.center.emptyAllHint')"
          icon="folder"
          illustration-semantic="folder"
          :action-label="t('categories.center.create')"
          @action="openCreateDialog"
        />

        <template v-else>
          <!-- 任意当前分类计数未知：显示非阻断提示条（绝不显示猜测的 0）。 -->
          <div v-if="countsUnknown" class="category-center-notice" data-testid="category-counts-unknown">
            {{ t('categories.center.countsUnknown') }}
          </div>

          <!-- 批 4：有数据但当前范围或搜索条件无命中时，显示 searchNoResult 独立空态
              （区别于 emptyAll：emptyAll 只在分类数据本身为空时出现）。 -->
          <AppStateBlock
            v-if="showSearchNoResult"
            state="empty"
            :title="t('categories.center.searchNoResult')"
            :description="t('categories.center.searchNoResultHint')"
            icon="folder"
            illustration-semantic="folder"
            :action-label="t('categories.center.clearFilters')"
            data-testid="category-search-no-result"
            @action="clearAllFilters"
          />

          <template v-else>
            <!-- 系统分类：统一横向媒体入口卡（注册表投影决定顺序与可见性；
                 范围不含系统或该范围内无命中时整节隐藏）。 -->
            <section v-if="showSystemSection" class="category-section category-section--system" :aria-label="t('categories.center.systemSection')">
              <div class="category-system-layout-actions">
                <h3 class="category-section-title">{{ t('categories.center.systemSection') }}</h3>
                <span>{{ t('categories.center.layoutHint') }}</span>
                <button type="button" class="category-btn" data-testid="restore-system-layout" @click="restoreSystemLayout">{{ t('categories.center.restoreLayout') }}</button>
              </div>
              <div class="category-system-gallery" data-testid="category-system-gallery">
                <div
                  v-for="cat in filteredSystem"
                  :key="cat.id"
                  class="system-category-tile"
                  :data-system-category-id="cat.id"
                  :class="{ 'is-dragging': dragState?.categoryId === cat.id,
                    'is-drop-before': activeDropZone?.categoryId === cat.id && activeDropZone.kind === 'before',
                    'is-drop-after': activeDropZone?.categoryId === cat.id && activeDropZone.kind === 'after' }"
                  @dragover="previewSystemDrag($event, cat)"
                  @drop="dropSystemDrag($event, cat)"
                  @click.capture="guardSystemDragClick"
                >
                <button type="button" draggable="true" class="system-category-drag-handle"
                  :aria-label="t('categories.center.dragGripAria', { name: cat.displayName })"
                  :title="t('categories.center.dragGripAria', { name: cat.displayName })"
                  :data-category-id="cat.id"
                  @click.stop
                  @dragstart.stop="startSystemDrag($event, cat)"
                  @dragend="endSystemDrag"
                  @keydown.alt.up.prevent="handleMoveSibling(cat, -1)"
                  @keydown.alt.down.prevent="handleMoveSibling(cat, 1)"
                  @keydown.esc.prevent="endSystemDrag"
                ><svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true" focusable="false">
                    <circle cx="6" cy="4" r="1.4" /><circle cx="12" cy="4" r="1.4" />
                    <circle cx="6" cy="9" r="1.4" /><circle cx="12" cy="9" r="1.4" />
                    <circle cx="6" cy="14" r="1.4" /><circle cx="12" cy="14" r="1.4" />
                  </svg></button>
                <CategoryCard
                  :category="cat"
                  :selected="contextCategoryId === cat.id"
                  :count="store.countOf(cat.id)"
                  :count-label="countLabel(cat)"
                  :count-tooltip="t('categories.center.countTooltipSystem')"
                  :kind-badge="t('categories.card.systemBadge')"
                  :hidden-badge-label="t('categories.card.hiddenBadge')"
                  :enter-label="t('categories.card.enterResource')"
                  :actions="menuActions(cat)"
                  :menu-more-text="t('categories.menu.more')"
                  :menu-label="t('categories.menu.label')"
                  :menu-trigger-aria="t('categories.menu.openAria', { name: cat.displayName })"
                  :parent-path="parentPathFor(cat)"
                  @select="handleRowSelect(cat)"
                  @enter="openCategory(cat)"
                />
                </div>
              </div>
            </section>

            <!-- 自定义分类：与收藏馆目标一致的分类行。 -->
            <section v-if="showCustomSection" class="category-section category-section--custom" :aria-label="t('categories.center.customSection')">
              <h3 class="category-section-title">{{ t('categories.center.customSection') }}</h3>
              <AppStateBlock
                v-if="showCustomEmptyBlock"
                state="empty"
                :title="t('categories.center.emptyCustom')"
                :description="t('categories.center.emptyCustomHint')"
                icon="folder"
                illustration-semantic="folder"
                :action-label="t('categories.center.create')"
                @action="openCreateDialog"
              />
              <!-- 批 4 契约保留：筛选激活（范围切换或搜索）时按既有平铺行呈现命中项并附父路径。 -->
              <div v-else-if="filtersActive" class="category-row-list" data-testid="category-row-list">
                <CategoryRow
                  v-for="cat in filteredCustom"
                  :key="cat.id"
                  :category="cat"
                  :count="store.countOf(cat.id)"
                  :count-label="countLabel(cat)"
                  :count-tooltip="t('categories.center.countTooltipCustom')"
                  :kind-badge="t('categories.card.customBadge')"
                  :hidden-badge-label="t('categories.card.hiddenBadge')"
                  :enter-label="t('categories.card.enterResource')"
                  :actions="menuActions(cat)"
                  :menu-more-text="t('categories.menu.more')"
                  :menu-label="t('categories.menu.label')"
                  :menu-trigger-aria="t('categories.menu.openAria', { name: cat.displayName })"
                  :parent-path="parentPathFor(cat)"
                  @enter="openCategory(cat)"
                />
              </div>
              <!-- 批 6：默认视图（无筛选）渲染真实父子树；展开集合为页面内存态。 -->
              <div
                v-else
                class="category-row-list category-tree-list"
                data-testid="category-row-list"
                role="list"
                :aria-label="t('categories.center.customSection')"
                @pointerup="cancelDrag"
                @pointercancel="cancelDrag"
              >
                <MyCategoryTreeRow
                  v-for="row in treeRows"
                  :key="row.record.id"
                  :record="row.record"
                  :depth="row.depth"
                  :has-children="row.hasChildren"
                  :expanded="row.expanded"
                  :count="store.countOf(row.record.id)"
                  :capsules="row.capsules"
                  :hidden-count="row.hiddenCount"
                  :count-label="countLabel(row.record)"
                  :count-tooltip="t('categories.center.countTooltipCustom')"
                  :kind-badge="t('categories.card.customBadge')"
                  :hidden-badge-label="t('categories.card.hiddenBadge')"
                  :enter-label="t('categories.card.enterResource')"
                  :child-chips-label="t('categories.center.childChipsLabel')"
                  :overflow-title="t('categories.center.childOverflowAria', { count: row.hiddenCount })"
                  :expand-aria="t('categories.center.expandAria', { name: row.record.displayName })"
                  :collapse-aria="t('categories.center.collapseAria', { name: row.record.displayName })"
                  :view-all-label="t('categories.center.viewAll')"
                  :menu-more-text="t('categories.menu.more')"
                  :menu-label="t('categories.menu.label')"
                  :menu-trigger-aria="t('categories.menu.openAria', { name: row.record.displayName })"
                  :actions="menuActions(row.record)"
                  :drag-grip-aria="t('categories.center.dragGripAria', { name: row.record.displayName })"
                  :dragging="dragState !== null"
                  :active-drop-zone="activeDropZone"
                  :drop-valid="dropValid"
                  @toggle="toggleExpanded(row.record.id)"
                  @enter="openCategory(row.record)"
                  @enter-child="enterChild"
                  @select="handleRowSelect(row.record)"
                  @dragstart="startDrag"
                  @drag-preview="previewDrag"
                  @drop="dropDrag"
                  @dragend="cancelDrag"
                  @move-sibling="handleMoveSibling"
                />
              </div>
            </section>
          </template>
        </template>
      </template>

      <!-- 批 7｜右栏分类上下文：当前分类摘要 + 子分类紧凑列表 + 代表资源懒加载。
           未选中分类时不提供此插槽内容，由 CategoryCenterWorkspace 保留稳定引导态；
           分类被删除/消失时退回引导态。 -->
      <template v-if="contextCategory" #right-content>
        <CategoryContextContent
          :category="contextCategory"
          :count="store.countOf(contextCategory.id)"
          :children="contextChildren"
          :child-counts="contextChildCounts"
          :rep-loading="contextMembersLoading"
          :rep-error="contextMembersError"
          :rep-items="contextMembersItems"
          :tag-facets="contextTagFacets"
          :tag-loading="contextTagsLoading"
          :tag-error="contextTagsError"
          :selected-resource-key="selectedContextResourceKey"
          :kind-badge="t('categories.card.' + (contextCategory.kind === 'system' ? 'systemBadge' : 'customBadge'))"
          @edit="handleContextEdit"
          @enter-child="handleContextEnterChild"
          @view-all="handleContextViewAll"
          @select-resource="handleContextSelectResource"
          @retry="handleContextRetry"
          @retry-tags="handleContextTagsRetry"
          @select-tag="handleContextTagSelect"
        />
      </template>
    </CategoryCenterWorkspace>

    <!-- 对话框 -->
    <CategoryEditDialog
      :visible="editDialog.visible"
      :mode="editDialog.mode"
      :category="editDialog.category"
      :categories="categories"
      @close="editDialog.visible = false"
      @saved="handleSaved"
      @conflict="handleDialogConflict"
    />
    <CategoryDeleteConfirmDialog
      :visible="deleteDialog.visible"
      :category="deleteDialog.category"
      :member-count="deleteDialog.category ? countOf(deleteDialog.category.id) : null"
      :children-count="deleteDialog.category ? directChildrenCountOf(deleteDialog.category.id) : null"
      @close="deleteDialog.visible = false"
      @confirmed="handleDeleted"
      @conflict="handleDialogConflict"
    />
    <!-- 批 8｜移动到其他父级…（仅自定义分类；复用 ParentSelector/eligibleParentsOf） -->
    <MoveCategoryDialog
      :visible="moveDialog.visible"
      :category="moveDialog.category"
      :categories="categories"
      @close="moveDialog.visible = false"
      @move="handleMoveConfirm"
    />
    </template>
  </div>
</template>


<script lang="ts">
import { defineComponent, ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import i18n from '../locales'
import { useRouter } from 'vue-router'
import CategoryDiscoveryPortal from '../components/category/pixiv/CategoryDiscoveryPortal.vue'
import { facetDimension, facetDimensions, kindByDimension, type FacetDimension } from '../components/category/pixiv/facetDimensions'
import { useWorkspaceStartRouteNavigation } from '../composables/useWorkspaceStartNavigation'
import CategoryEditDialog from '../components/category/CategoryEditDialog.vue'
import CategoryDeleteConfirmDialog from '../components/category/CategoryDeleteConfirmDialog.vue'
import CategoryCenterWorkspace from '../components/category/center/CategoryCenterWorkspace.vue'
import CategoryCard from '../components/category/center/CategoryCard.vue'
import CategoryRow from '../components/category/center/CategoryRow.vue'
import MyCategoryTreeRow from '../components/category/center/MyCategoryTreeRow.vue'
import CategoryContextContent from '../components/category/center/CategoryContextContent.vue'
import MoveCategoryDialog from '../components/category/center/MoveCategoryDialog.vue'
import {
  buildMyCategoryForest,
  childCapsuleProjection,
  siblingPositionOf,
  compareBySortOrderThenId,
  contextDescendantRows,
  type MyCategoryNode,
  type ContextChildRow,
} from '../components/category/center/myCategoryTree'
import AppIcon from '../components/common/AppIcon.vue'
import AppSearchField from '../components/common/AppSearchField.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import { useCategories } from '../composables/useCategories'
import { useCategoryMoveSession } from '../composables/useCategoryMoveSession'
import { useCategoryContextMembers } from '../composables/useCategoryContextMembers'
import { useCategoryContextTags } from '../composables/useCategoryContextTags'
import { useWorkspacePanels } from '../composables/useWorkspacePanels'
import { buildCategoryLocation } from '../utils/categoryRoute'
import { hasFacetDiscovery } from '../utils/facetRoute'
import { buildSearchLocation } from '../utils/searchQueryRoute'
import notify from '../utils/NotificationService.ts'
import confirmService from '../utils/ConfirmService'
import { buildCategoryNodeIndex, categoryParentPath } from '../utils/categoryTree'
import type { ContextRepresentativeResource } from '../composables/useCategoryContextMembers'
import { resolveDropPlan, type DropPlacement, type CategoryDropIntent } from '../components/category/center/reorderPlan'
import type { CategoryRecord, CategoryTagFacet, CategoriesChangedPayload, CategoryDeleteResult } from '../types/category'
import type { CategoryMenuAction } from '../components/category/center/categoryMenu'

/**
 * 批 4｜分类范围（取代旧 showHidden 布尔开关）。
 * - all：未隐藏的系统分类 + 未隐藏的用户自定义分类；
 * - system：仅未隐藏的系统分类；
 * - custom：仅未隐藏的用户自定义分类；
 * - hidden：仅当前隐藏的项目（不因 system/custom 身份遗漏任何一方）。
 */
type CategoryScope = 'all' | 'system' | 'custom' | 'hidden'

const SCOPE_OPTIONS: ReadonlyArray<{ value: CategoryScope; labelKey: string }> = [
  { value: 'all', labelKey: 'categories.center.scopeAll' },
  { value: 'system', labelKey: 'categories.center.scopeSystem' },
  { value: 'custom', labelKey: 'categories.center.scopeCustom' },
  { value: 'hidden', labelKey: 'categories.center.scopeHidden' },
]

export default defineComponent({
  name: 'CategoryCenterView',
  components: {
    CategoryEditDialog,
    CategoryDeleteConfirmDialog,
    CategoryCenterWorkspace,
    CategoryDiscoveryPortal,
    CategoryCard,
    CategoryRow,
    MyCategoryTreeRow,
    CategoryContextContent,
    MoveCategoryDialog,
    AppIcon,
    AppSearchField,
    AppPageHeader,
    AppStateBlock,
  },
  setup() {
    const router = useRouter()
    const discoveryAvailable = hasFacetDiscovery()
    const dimension = computed(() => discoveryAvailable
      ? facetDimension(router.currentRoute.value.query.dimension ?? router.currentRoute.value.query.tab)
      : 'collections')
    function selectDimension(tab: FacetDimension) {
      if (tab === dimension.value) return
      void workspaceStartRouteNavigation.push({ name: 'category-center', query: tab === 'collections' ? { tab } : { dimension: kindByDimension[tab] } })
    }
    const workspaceStartRouteNavigation = useWorkspaceStartRouteNavigation(router)
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string
    const store = useCategories()
    // 批 8｜移动/排序会话：单会话操作队列 + 乐观更新 + 失败回滚（唯一排序算法来源）。
    const session = useCategoryMoveSession({
      store,
      onFailure: (code) => failToast(code),
      onConflict: () => conflictToast(),
    })
    /** 批 8｜乐观展示列表（页面树/卡片序列渲染来源）；无排队操作时 = 权威快照。 */
    const categories = session.categories
    const displaySystem = computed(() => categories.value.filter((c) => c.kind === 'system').sort(compareBySortOrderThenId))
    const displayCustom = computed(() => categories.value.filter((c) => c.kind === 'custom'))
    // Round 23C 批 2：右栏开关由 useWorkspacePanels 唯一管理（对照 HomeView 先例）。
    // 左栏不渲染（无 #left 插槽，left-open 恒 false）；右栏默认关闭；主动选择或手动打开时才展示上下文。
    const workspacePanels = useWorkspacePanels({ leftOpen: false, rightOpen: false })

    // 批 4｜范围与搜索为纯前端视图状态；切换/输入零 IPC，不修改分类数据，
    // 列表顺序始终派生自 store 权威数组——清除筛选后自然恢复既有排序，无重排副作用。
    const scope = ref<CategoryScope>('all')
    const searchQuery = ref('')
    /**
     * 批 6｜「我的分类」展开集合：仅保存在当前页面内存中；
     * 不写数据库、不新增设置、零 IPC。筛选激活/清除不修改本集合——
     * 清除搜索后恢复树形排序并保留用户此前的合理展开状态。
     */
    const expandedIds = ref<Set<string>>(new Set())
    /** 收起行真实子分类胶囊上限（超出部分以真实计数徽标呈现，不伪造子分类）。 */
    const MAX_CHILD_CAPSULES = 4

    function toggleExpanded(categoryId: string): void {
      const next = new Set(expandedIds.value)
      if (next.has(categoryId)) next.delete(categoryId)
      else next.add(categoryId)
      expandedIds.value = next
    }
    const editDialog = reactive({
      visible: false,
      mode: 'create' as 'create' | 'edit',
      category: null as CategoryRecord | null,
    })
    const deleteDialog = reactive({
      visible: false,
      category: null as CategoryRecord | null,
    })

    /** 搜索规范化：仅去首尾空白 + 小写折叠（大小写差异）；不做其他改写。 */
    const normalizedQuery = computed(() => searchQuery.value.trim().toLowerCase())

    function matchesQuery(cat: CategoryRecord): boolean {
      const q = normalizedQuery.value
      if (q === '') return true
      return cat.displayName.trim().toLowerCase().includes(q)
    }

    function matchesScope(cat: CategoryRecord): boolean {
      switch (scope.value) {
        case 'system':
          return cat.kind === 'system' && !cat.isHidden
        case 'custom':
          return cat.kind === 'custom' && !cat.isHidden
        case 'hidden':
          return cat.isHidden
        case 'all':
        default:
          return !cat.isHidden
      }
    }

    const scopeIncludesSystem = computed(() =>
      scope.value === 'all' || scope.value === 'system' || scope.value === 'hidden'
    )
    const scopeIncludesCustom = computed(() =>
      scope.value === 'all' || scope.value === 'custom' || scope.value === 'hidden'
    )

    /** 当前范围 + 搜索共同作用下的命中列表（先范围后搜索，搜索不越过范围）。 */
    const filteredSystem = computed(() =>
      displaySystem.value.filter((c) => matchesScope(c) && matchesQuery(c))
    )
    const filteredCustom = computed(() =>
      displayCustom.value.filter((c) => matchesScope(c) && matchesQuery(c))
    )

    /** 是否存在激活的筛选条件（非默认范围或非空搜索）。 */
    const filtersActive = computed(() => scope.value !== 'all' || normalizedQuery.value !== '')

    /** 有数据但当前条件无命中 → searchNoResult 空态（emptyAll 由 store.status 单独表达）。 */
    const showSearchNoResult = computed(() =>
      store.status.value === 'loaded' &&
      filteredSystem.value.length === 0 &&
      filteredCustom.value.length === 0
    )

    /** 区块可见性：范围排除的一方整节隐藏；默认视图保留既有“空自定义”提示语义。 */
    const showSystemSection = computed(() =>
      scopeIncludesSystem.value &&
      (filteredSystem.value.length > 0 ||
        (!filtersActive.value && displaySystem.value.length === 0))
    )
    const showCustomSection = computed(() =>
      scopeIncludesCustom.value &&
      (filteredCustom.value.length > 0 ||
        (!filtersActive.value && displayCustom.value.length === 0))
    )
    /** 仅保留原有语义：默认视图且确实没有自定义分类时显示 emptyCustom 提示。 */
    const showCustomEmptyBlock = computed(() =>
      !filtersActive.value && displayCustom.value.length === 0
    )

    /**
     * 批 4｜搜索命中的父路径（根 → 直接父，不含自身）：
     * 仅在搜索激活时计算并展示；使用已加载列表 + parentId 纯前端推导，零 IPC。
     * 链路损坏（缺失父级/孤儿/环）按 categoryTree 契约降级为不显示，命中项保持可见。
     */
    const nodeIndex = computed(() => buildCategoryNodeIndex(categories.value))
    const parentPathTexts = computed<Record<string, string>>(() => {
      if (normalizedQuery.value === '') return {}
      const map: Record<string, string> = {}
      for (const cat of [...filteredSystem.value, ...filteredCustom.value]) {
        const parts = categoryParentPath(cat.id, nodeIndex.value)
        if (parts.length > 0) map[cat.id] = parts.join(' / ')
      }
      return map
    })
    function parentPathFor(cat: CategoryRecord): string | null {
      return parentPathTexts.value[cat.id] ?? null
    }

    // ------------------------------------------------------------------
    // 批 6｜中央「我的分类」树（默认视图）
    // - 仅 custom 分类进入本树；system 分类继续留在系统分类区域；
    // - 树由 parentId + sortOrder + id 纯函数派生（myCategoryTree.ts），
    //   孤儿/自指/环安全降级为可见的降级根，绝不挂起或伪造父级；
    // - 按 DFS 先序展开态平铺为行序列，DOM 顺序即树的先序。
    // ------------------------------------------------------------------
    interface FlatTreeRow {
      record: CategoryRecord
      depth: number
      hasChildren: boolean
      expanded: boolean
      capsules: CategoryRecord[]
      hiddenCount: number
    }

    // 默认视图沿用既有隐藏语义：隐藏项不出现在树中（isHidden 只作用于自身、不级联——
    // 被隐藏节点的后代因父链在本视图不可解析而以降级根身份保持可见，绝不静默消失；
    // 隐藏项本身仍经「隐藏项目」范围平铺呈现）。
    const myForest = computed<MyCategoryNode[]>(() =>
      buildMyCategoryForest(displayCustom.value.filter((c) => !c.isHidden))
    )

    const treeRows = computed<FlatTreeRow[]>(() => {
      if (filtersActive.value) return [] // 筛选激活时走既有平铺投影，树不渲染
      const out: FlatTreeRow[] = []
      const walk = (node: MyCategoryNode): void => {
        const expanded = expandedIds.value.has(node.record.id)
        const projection = childCapsuleProjection(node, MAX_CHILD_CAPSULES)
        out.push({
          record: node.record,
          depth: node.depth - 1,
          hasChildren: node.children.length > 0,
          expanded,
          capsules: projection.capsules.map((c) => c.record),
          hiddenCount: projection.hiddenCount,
        })
        if (expanded) {
          for (const child of node.children) walk(child)
        }
      }
      for (const root of myForest.value) walk(root)
      return out
    })

    /** 子分类胶囊/展开子行进入对应分类详情（三层结构逐层可达）。 */
    function enterChild(child: CategoryRecord): void {
      openCategory(child)
    }

    // ------------------------------------------------------------------
    // 批 7｜右栏分类上下文（摘要 + parentId 子分类 + 只读 Tag facets + 代表资源）
    // - contextCategoryId：页面 UI 态，选中某分类即成为右栏当前上下文；
    // - 代表资源经 useCategoryContextMembers 独立会话懒加载（小额 limit、代次门禁、
    //   防抖合并、失败重试、卸载释放）；单击代表资源仅选中高亮，不播放/阅读/打开；
    // - 当前分类被删除或从列表消失 → 退回引导态（clearContext）。
    // ------------------------------------------------------------------
    const contextCategoryId = ref<string | null>(null)
    /** 当前代表资源中「仅选中高亮」的那一项（不触发任何播放/打开/启动）。 */
    const selectedContextResourceKey = ref<string | null>(null)
    const contextMembers = useCategoryContextMembers()
    const contextTags = useCategoryContextTags()

    const contextCategory = computed<CategoryRecord | null>(() => {
      if (contextCategoryId.value === null) return null
      return categories.value.find((c) => c.id === contextCategoryId.value) ?? null
    })
    /** 当前分类的真实后代子分类行（含层级缩进深度；system/不存在 → 空）。 */
    const contextChildren = computed<ContextChildRow[]>(() =>
      contextDescendantRows(contextCategoryId.value, categories.value)
    )
    /** 子分类 id → 直属数量（null=未知）。 */
    const contextChildCounts = computed<Record<string, number | null>>(() => {
      const map: Record<string, number | null> = {}
      for (const row of contextChildren.value) map[row.record.id] = store.countOf(row.record.id)
      return map
    })
    const contextMembersLoading = computed(() => contextMembers.loading.value)
    const contextMembersError = computed(() => contextMembers.error.value !== '')
    const contextMembersItems = computed(() => contextMembers.items.value)
    const contextTagFacets = computed(() => contextTags.facets.value)
    const contextTagsLoading = computed(() => contextTags.loading.value)
    const contextTagsError = computed(() => contextTags.error.value !== '')

    /** 选中某分类为右栏当前上下文（同一次选择/展开的重复触发由 composable 防抖合并）。 */
    function handleRowSelect(record: CategoryRecord): void {
      workspacePanels.requestPanelOpen('right')
      selectedContextResourceKey.value = null
      contextCategoryId.value = record.id
      contextMembers.setCategory(record.id)
      contextTags.setCategory(record.id)
    }

    /** 清空右栏当前上下文（回到稳定引导态）。 */
    function clearContext(): void {
      workspacePanels.releasePanelRequest('right')
      selectedContextResourceKey.value = null
      contextCategoryId.value = null
      contextMembers.setCategory(null)
      contextTags.setCategory(null)
    }

    function handleContextEdit(): void {
      const cat = contextCategory.value
      if (cat) openEditDialog(cat)
    }
    function handleContextEnterChild(child: CategoryRecord): void {
      openCategory(child)
    }
    function handleContextViewAll(): void {
      const cat = contextCategory.value
      if (cat) openCategory(cat)
    }
    /** 单击代表资源：只选中 + 高亮，绝不出于工具栏/查看器/阅读器/播放器启动。 */
    function handleContextSelectResource(item: ContextRepresentativeResource): void {
      selectedContextResourceKey.value = item.key
    }
    function handleContextRetry(): void {
      void contextMembers.retry()
    }
    function handleContextTagsRetry(): void {
      void contextTags.retry()
    }
    function handleContextTagSelect(facet: CategoryTagFacet): void {
      const category = contextCategory.value
      if (
        !category ||
        contextCategoryId.value !== category.id ||
        contextTags.categoryId.value !== category.id ||
        contextTags.loading.value ||
        contextTags.error.value !== '' ||
        !Number.isSafeInteger(facet.count) ||
        facet.count <= 0 ||
        !contextTags.facets.value.includes(facet)
      ) return

      void workspaceStartRouteNavigation.push(buildSearchLocation({
        categoryIds: [category.id],
        tags: [facet.tagDisplay],
      }))
    }

    // 当前分类被删除（广播命中）或从权威列表消失 → 退回引导态（不闪旧内容）。
    watch(
      () => contextMembers.deleted.value,
      (del) => {
        if (del) clearContext()
      },
    )
    watch(
      () => store.categories.value,
      (cats) => {
        if (contextCategoryId.value !== null && !cats.some((c) => c.id === contextCategoryId.value)) {
          clearContext()
        }
      },
    )


    // ACCEPT-115 P1 返工：scopeOptions 直接暴露稳定常量（value + labelKey），
    // 不在 setup 时用 t() 求值一次；标签翻译改由模板渲染期调用 t(option.labelKey)，
    // 与页面其余文案一样接入 vue-i18n 响应式 locale，应用内 setLanguage 即时生效，
    // 且不引入任何 watch 缓存或状态重置。
    const scopeOptions = SCOPE_OPTIONS

    function setScope(value: CategoryScope): void {
      scope.value = value
    }

    /** 清除全部筛选：回到「全部」+ 空搜索；列表顺序与页面状态不受影响。 */
    function clearAllFilters(): void {
      scope.value = 'all'
      searchQuery.value = ''
    }

    /** 计数标签：权威计数 → 「{count} 项资源」；未知 → 稳定占位「—」，绝不显示 0。 */
    function countLabel(cat: CategoryRecord): string {
      const c = store.countOf(cat.id)
      if (c === null) return t('categories.center.countUnknown')
      return t('categories.card.countLabel', { count: c })
    }

    /**
     * Round 23C 批 9｜删除确认所需的「直接子分类数量」。
     * - 只统计 parentId === categoryId 的直接子分类，绝不统计全部后代（孙级及更深不计入）；
     * - 来源为当前权威分类树（store.categories，权威 categoryList 结果）；
     * - 分类全集尚未成功加载（status !== 'loaded'）时返回 null（未知），绝不把未知伪装成 0；
     * - 真实 0 与正数照常返回，与资源成员数量（countOf，成员关系数）严格区分、互不混淆。
     */
    function directChildrenCountOf(categoryId: string): number | null {
      if (store.status.value !== 'loaded') return null
      return store.categories.value.filter((c) => c.parentId === categoryId).length
    }

    /**
     * 构建“更多”菜单动作（权限矩阵 v4 §11.2；批 3 不含“移动到其他父级”）。
     * - system：搜索/编辑/上移/下移/隐藏取消隐藏/恢复默认；无删除、无移动父级。
     * - custom：搜索/编辑/上移/下移/隐藏取消隐藏/删除；无恢复默认、无移动父级。
     * 全部动作仅调用既有 useCategories 写封装与既有路由构造器，禁止绕过封装。
     */
    function menuActions(cat: CategoryRecord): CategoryMenuAction[] {
      // 批 6｜上移/下移为同级兄弟语义：首项禁用上移、末项禁用下移。
      // 兄弟集合与顺序口径与 useCategories.moveCategory 的 DFS 全集提交一致
      // （parentId 相同者互为兄弟；根集合含 system 与 custom 根）。
      const systemSiblings = displaySystem.value
      const position = cat.kind === 'system'
        ? { index: systemSiblings.findIndex(c => c.id === cat.id), size: systemSiblings.length }
        : siblingPositionOf(categories.value, cat.id)
      const actions: CategoryMenuAction[] = [
        {
          id: 'search',
          label: t('categories.card.searchIn'),
          iconKey: 'search',
          onClick: () => openCategorySearch(cat),
        },
        {
          id: 'edit',
          label: t('categories.card.edit'),
          iconKey: 'edit',
          onClick: () => openEditDialog(cat),
        },
        {
          id: 'moveUp',
          label: t('categories.card.moveUp'),
          iconKey: 'chevron-up',
          disabled: position.index <= 0,
          onClick: () => void move(cat, -1),
        },
        {
          id: 'moveDown',
          label: t('categories.card.moveDown'),
          iconKey: 'chevron-down',
          disabled: position.index < 0 || position.index >= position.size - 1,
          onClick: () => void move(cat, 1),
        },
        {
          id: 'toggleHidden',
          label: cat.isHidden ? t('categories.card.unhide') : t('categories.card.hide'),
          iconKey: 'eye',
          onClick: () => void toggleHidden(cat),
        },
      ]
      if (cat.kind === 'system') {
        actions.push({
          id: 'reset',
          label: t('categories.card.reset'),
          iconKey: 'refresh',
          onClick: () => void resetSystem(cat),
        })
      } else {
        // 批 8｜移动到其他父级…（仅 custom；复用 ParentSelector / eligibleParentsOf）。
        actions.push({
          id: 'moveParent',
          label: t('categories.card.moveToParent'),
          iconKey: 'folder-open',
          onClick: () => openMoveDialog(cat),
        })
        actions.push({
          id: 'delete',
          label: t('categories.card.delete'),
          iconKey: 'trash',
          danger: true,
          onClick: () => openDeleteDialog(cat),
        })
      }
      return actions
    }

    function openCategory(cat: CategoryRecord): void {
      void workspaceStartRouteNavigation.push(buildCategoryLocation(cat.id))
    }

    /** Phase 17：携带 categoryIds 进入全局搜索（系统/自定义分类均可） */
    function openCategorySearch(cat: CategoryRecord): void {
      void workspaceStartRouteNavigation.push(buildSearchLocation({ categoryIds: [cat.id] }))
    }

    function openCreateDialog(): void {
      editDialog.mode = 'create'
      editDialog.category = null
      editDialog.visible = true
    }

    function openEditDialog(cat: CategoryRecord): void {
      editDialog.mode = 'edit'
      editDialog.category = cat
      editDialog.visible = true
    }

    function openDeleteDialog(cat: CategoryRecord): void {
      deleteDialog.category = cat
      deleteDialog.visible = true
    }

    function handleSaved(): void {
      store.scheduleReload()
    }

    function handleDeleted(data: CategoryDeleteResult): void {
      deleteDialog.visible = false
      // ACCEPT-126 阻断一｜handleDeleted 只消费已经过对话框完整运行时守卫的真实回执：
      // removedMembers 与 promotedChildren 均为服务端 categoryDelete 返回的有限非负整数，
      // 禁止使用 ?? 0 / || 0 或其他默认值冒充服务端回执（promotedChildren 缺失时对话框本就不会成功）。
      notify.toast(
        'success',
        t('categories.delete.title'),
        t('categories.delete.success', {
          count: data.removedMembers,
          promoted: data.promotedChildren,
        }),
      )
    }

    /**
     * 修复轮（v3 §3.4）：对话框 VERSION_CONFLICT →
     * 立即整表重载（store.load 并行调用 categoryList + categoryResourceCounts）+ 固定冲突 toast。
     */
    function handleDialogConflict(): void {
      store.load()
      conflictToast()
    }

    function conflictToast(): void {
      notify.toast('warning', t('categories.center.title'), t('categories.center.conflictReloaded'))
    }

    function failToast(code: string | undefined): void {
      const key = 'categories.errors.' + (code || '')
      const translated = code ? t(key) : ''
      const message = !code || translated === key ? t('categories.errors.fallback') : translated
      notify.toast('error', t('categories.center.title'), message)
    }

    async function move(cat: CategoryRecord, direction: -1 | 1): Promise<void> {
      // 批 8｜与 Alt+方向键共用同一会话排序算法；失败提示由会话层统一处理。
      if (cat.kind === 'system') {
        const index = displaySystem.value.findIndex(c => c.id === cat.id)
        const neighbor = displaySystem.value[index + direction]
        if (neighbor) session.drop({ categoryId: cat.id, targetParentId: null, refId: neighbor.id,
          placement: direction < 0 ? 'before' : 'after' })
      } else session.moveSibling(cat.id, direction)
      await nextTick()
      focusCategory(cat.id)
    }

    async function toggleHidden(cat: CategoryRecord): Promise<void> {
      const result = await store.updateCategory({
        categoryId: cat.id,
        expectedVersion: cat.version,
        updates: { isHidden: !cat.isHidden },
      })
      if (!result.ok) {
        if (result.code === 'VERSION_CONFLICT') conflictToast()
        else failToast(result.code)
      }
    }

    /**
     * 批 5：恢复默认确认改走 ConfirmService 应用内模态（GlobalDialogHost 注入的真实应用内确认）。
     * - 确认后才调用既有 resetSystemCategory 封装；取消 → 零写 IPC；
     * - 进行中不叠加第二个确认框；卸载后晚到的确认结果不执行陈旧动作。
     */
    let resetConfirmInFlight = false
    let viewDisposed = false
    let disposeContextBroadcast: (() => void) | null = null
    async function resetSystem(cat: CategoryRecord): Promise<void> {
      if (resetConfirmInFlight) return
      resetConfirmInFlight = true
      try {
        const confirmed = await confirmService.confirm(
          t('categories.card.resetConfirm', { name: cat.displayName }),
          t('categories.card.reset'),
          false,
        )
        if (viewDisposed) return
        if (!confirmed) return
        const result = await store.resetSystemCategory({ categoryId: cat.id, expectedVersion: cat.version })
        if (!result.ok) {
          if (result.code === 'VERSION_CONFLICT') conflictToast()
          else failToast(result.code)
        }
      } finally {
        resetConfirmInFlight = false
      }
    }


    // ------------------------------------------------------------------
    // 批 8｜「移动到其他父级…」对话框（仅 custom；复用 ParentSelector/eligibleParentsOf）
    // ------------------------------------------------------------------
    const moveDialog = reactive({
      visible: false,
      category: null as CategoryRecord | null,
    })
    function openMoveDialog(cat: CategoryRecord): void {
      moveDialog.category = cat
      moveDialog.visible = true
    }
    function handleMoveConfirm(payload: { categoryId: string; parentId: string | null }): void {
      moveDialog.visible = false
      session.moveToParent(payload.categoryId, payload.parentId)
    }

    // ------------------------------------------------------------------
    // 批 8｜指针拖拽会话（状态机 + 放置合法性提示）
    // - dragState：当前被拖拽分类；activeDropZone/dropValid：预览与合法性；
    // - 提交走 session.drop（必要时 moveParent + reorder 排队）；零 IPC 仅当计划非法。
    // ------------------------------------------------------------------
    const dragState = ref<{ categoryId: string } | null>(null)
    const activeDropZone = ref<{ kind: DropPlacement; categoryId: string } | null>(null)
    const dropValid = ref(true)

    function startDrag(record: CategoryRecord): void {
      dragState.value = { categoryId: record.id }
      activeDropZone.value = null
      dropValid.value = true
    }
    function previewDrag(intent: CategoryDropIntent): void {
      if (!dragState.value || !isSameDragSection(intent)) return
      const merged: CategoryDropIntent = { ...intent, categoryId: dragState.value.categoryId }
      activeDropZone.value = { kind: intent.placement, categoryId: intent.refId ?? intent.targetParentId ?? '' }
      dropValid.value = resolveDropPlan(categories.value, merged) !== null
    }
    function isSameDragSection(intent: CategoryDropIntent): boolean {
      const source = categories.value.find(c => c.id === dragState.value?.categoryId)
      const target = categories.value.find(c => c.id === (intent.refId ?? intent.targetParentId))
      return !!source && !!target && source.kind === target.kind
    }
    function dropDrag(intent: CategoryDropIntent): void {
      if (!dragState.value || !isSameDragSection(intent)) { cancelDrag(); return }
      const merged: CategoryDropIntent = { ...intent, categoryId: dragState.value.categoryId }
      session.drop(merged)
      cancelDrag()
    }
    function cancelDrag(): void {
      dragState.value = null
      activeDropZone.value = null
      dropValid.value = true
    }

    // System gallery uses the existing serialized reorder owner and persistent registry.
    // Drag originates only on the grip; picture clicks keep their direct-entry behavior.
    let suppressSystemClickUntil = 0
    function startSystemDrag(event: DragEvent, cat: CategoryRecord): void {
      startDrag(cat)
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', cat.id)
      }
    }
    function systemDragIntent(event: DragEvent, cat: CategoryRecord): CategoryDropIntent | null {
      const source = categories.value.find(c => c.id === dragState.value?.categoryId)
      if (!source || source.kind !== 'system' || source.id === cat.id) return null
      const target = event.currentTarget
      if (!(target instanceof HTMLElement)) return null
      const rect = target.getBoundingClientRect()
      return { categoryId: source.id, targetParentId: null, refId: cat.id,
        placement: event.clientX < rect.left + rect.width / 2 ? 'before' : 'after' }
    }
    function previewSystemDrag(event: DragEvent, cat: CategoryRecord): void {
      const intent = systemDragIntent(event, cat)
      if (!intent) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      previewDrag(intent)
    }
    function dropSystemDrag(event: DragEvent, cat: CategoryRecord): void {
      const intent = systemDragIntent(event, cat)
      if (!intent) { endSystemDrag(); return }
      event.preventDefault()
      event.stopPropagation()
      dropDrag(intent)
      endSystemDrag()
    }
    function endSystemDrag(): void {
      cancelDrag()
      suppressSystemClickUntil = Date.now() + 350
    }
    function guardSystemDragClick(event: MouseEvent): void {
      if (dragState.value || Date.now() < suppressSystemClickUntil) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    function restoreSystemLayout(): void {
      cancelDrag()
      session.restoreSystemOrder()
    }

    // ------------------------------------------------------------------
    // 批 8｜键盘（Alt+方向键）同级移动；操作后焦点保持在移动后的同分类行
    // ------------------------------------------------------------------
    function handleMoveSibling(record: CategoryRecord, direction: -1 | 1): void {
      if (record.kind === 'system') { void move(record, direction); return }
      session.moveSibling(record.id, direction)
      void nextTick(() => focusCategory(record.id))
    }
    function focusCategory(categoryId: string): void {
      if (viewDisposed) return
      const row = document.querySelector<HTMLElement>('[data-category-id="' + categoryId + '"]')
      row?.focus()
    }

    /** 页面级广播路由（唯一订阅入口）：列表/计数和两个右栏 owner 统一从此分发。 */
    function onContextBroadcast(payload: CategoriesChangedPayload): void {
      store.handleBroadcast(payload)
      contextMembers.handleBroadcast(payload)
      contextTags.handleBroadcast(payload)
    }

    onMounted(() => {
      // 批 7｜页面唯一订阅 onCategoriesChanged，路由到 store（列表/计数）与
      // 右栏成员/facet owner。避免各 owner 重复订阅；只注册一次，卸载时成对释放。
      const a = window.electronAPI
      if (a && typeof a.onCategoriesChanged === 'function') {
        disposeContextBroadcast = a.onCategoriesChanged(onContextBroadcast)
      }
      if (dimension.value === 'collections') store.load()
    })
    watch(dimension, (next) => {
      if (next === 'collections') store.load()
    })
    onBeforeUnmount(() => {
      viewDisposed = true // 卸载后晚到确认结果一律丢弃（不执行陈旧 reset）
      if (disposeContextBroadcast) {
        try { disposeContextBroadcast() } catch { /* 忽略 */ }
        disposeContextBroadcast = null
      }
      store.dispose()
      contextMembers.dispose()
      contextTags.dispose()
      session.dispose()
    })

    return {
      t,
      discoveryAvailable, dimension, facetDimensions, selectDimension,
      store,
      // 批 8：父级选择候选来源（对话框只读消费；Ref 顶层返回 → 模板自动解包）
      categories,
      workspacePanels,
      counts: store.counts,
      countOf: store.countOf,
      countLabel,
      directChildrenCountOf,
      menuActions,
      status: store.status,
      loading: store.loading,
      loadError: store.loadError,
      reloadFailed: store.reloadFailed,
      countsUnknown: store.countsUnknown,
      load: store.load,
      editDialog, deleteDialog, moveDialog,
      openMoveDialog, handleMoveConfirm,
      dragState, activeDropZone, dropValid, startDrag, previewDrag, dropDrag, cancelDrag,
      startSystemDrag, previewSystemDrag, dropSystemDrag, endSystemDrag, guardSystemDragClick, restoreSystemLayout,
      handleMoveSibling,
      scope, searchQuery, scopeOptions, setScope, clearAllFilters,
      filteredSystem, filteredCustom,
      filtersActive, showSearchNoResult,
      showSystemSection, showCustomSection, showCustomEmptyBlock,
      parentPathFor,
      treeRows, toggleExpanded, enterChild,
      contextCategoryId, contextCategory, contextChildren, contextChildCounts,
      contextMembersLoading, contextMembersError, contextMembersItems,
      contextTagFacets, contextTagsLoading, contextTagsError,
      selectedContextResourceKey,
      handleRowSelect, handleContextEdit, handleContextEnterChild, handleContextViewAll,
      handleContextSelectResource, handleContextRetry,
      handleContextTagsRetry, handleContextTagSelect,
      openCategory, openCategorySearch, openCreateDialog, openEditDialog, openDeleteDialog,
      handleSaved, handleDeleted, handleDialogConflict, move, toggleHidden, resetSystem,
    }
  },
})
</script>


<style scoped>
.category-center {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  padding: 0;
  box-sizing: border-box;
}
.category-discovery-nav {
  display: flex;
  flex: 0 0 auto;
  gap: var(--spacing-md);
  overflow-x: auto;
  padding-inline: var(--spacing-lg);
  border-block-end: 1px solid var(--border-color);
}
.category-discovery-nav button { flex: 0 0 auto; }
.category-toolbar {
  display: flex;
  align-items: stretch;
  column-gap: var(--spacing-md);
  row-gap: var(--spacing-sm);
  flex-wrap: wrap;
  width: 100%;
  min-width: 0;
}
.category-center :deep(.category-center__page-header) {
  margin-block-end: var(--spacing-sm);
}
.category-center :deep(.app-page-header__actions) {
  flex: 1 1 23rem;
  justify-content: flex-end;
}
.category-center :deep(.app-page-header__leading) {
  flex: 1 1 12rem;
}
/* 范围是页面内导航：用位置、字重与下划线区分当前项，主操作留给新建。 */
.category-scope {
  display: flex;
  align-items: stretch;
  flex: 0 1 auto;
  flex-wrap: wrap;
  min-width: 0;
  gap: var(--spacing-md);
  padding: 0;
  background: transparent;
}
.category-scope__chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 2.5rem;
  padding: var(--spacing-xs) 0.25rem;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: var(--font-size-base);
  font-weight: 400;
  line-height: 1.5;
  text-align: center;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
  transition:
    color var(--duration-fast) var(--ease-out),
    background-color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out);
}
.category-scope__chip:hover:not(:disabled) {
  background: transparent;
  color: var(--text-primary);
}
.category-scope__chip:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}
.category-scope__chip:active:not(:disabled) {
  background: transparent;
  color: var(--color-primary);
}
.category-scope__chip--active,
.category-scope__chip--active:hover:not(:disabled) {
  background: transparent;
  border-bottom-color: var(--color-primary);
  color: var(--color-primary);
  box-shadow: none;
  font-weight: var(--font-weight-semibold);
}

/* 分类搜索沿用共享控件外观；此处只约束工具栏宽度。 */
.category-search {
  flex: 1 1 12rem;
  min-width: min(100%, 12rem);
  max-width: 19rem;
}
.category-toolbar__spacer { display: none; }
.category-center-notice {
  padding: 6px 12px;
  margin-bottom: 10px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--status-warning) 32%, var(--border-color));
  background: color-mix(in srgb, var(--status-warning-soft) 78%, var(--bg-card));
  color: var(--text-primary);
  font-size: 0.75rem;
  font-weight: 400;
  line-height: 1.5;
}
.category-section-title {
  margin: 0 0 var(--spacing-sm);
  color: var(--text-primary);
  font-size: var(--font-size-lg);
  line-height: 1.35;
  font-weight: var(--font-weight-semibold);
}
.category-section + .category-section {
  margin-block-start: var(--spacing-lg);
  padding-block-start: var(--spacing-md);
  border-block-start: 1px solid var(--border-color);
}
/* 按中央内容区宽度而非窗口宽度换列，避免详情栏把入口卡挤成长条。 */
.category-section--system {
  container: category-gallery / inline-size;
}
.category-system-gallery {
  display: grid;
  /* Use the actual central gallery width after inspector/scenic space. The
     half-width floor retains two compact cards; wider galleries add tracks
     around a comfortable 16rem target rather than stretching two posters. */
  grid-template-columns: repeat(auto-fill, minmax(min(16rem, calc((100% - var(--spacing-md)) / 2)), 1fr));
  gap: var(--spacing-md);
  grid-auto-rows: max-content;
  align-items: stretch;
  justify-items: stretch;
}
@container category-gallery (max-width: 23.5rem) {
  .category-system-gallery {
    grid-template-columns: minmax(0, 1fr);
  }
}
.system-category-tile {
  position: relative;
  display: flex;
  min-inline-size: 0;
}
.system-category-drag-handle {
  position: absolute;
  inset-block-start: 0.25rem;
  inset-inline-start: 0.25rem;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-inline-size: 2.75rem;
  min-block-size: 2.75rem;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-lg);
  background: transparent;
  color: var(--text-secondary);
  cursor: grab;
  touch-action: none;
}
.system-category-drag-handle:hover:not(:disabled) {
  background: var(--color-primary-soft);
  color: var(--color-primary);
  border-color: var(--border-color-strong);
}
.system-category-drag-handle:focus-visible {
  background: var(--color-primary-soft);
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.system-category-drag-handle:active:not(:disabled) {
  cursor: grabbing;
}
.system-category-drag-handle:disabled {
  cursor: default;
  opacity: 0.5;
}
.system-category-tile.is-dragging {
  opacity: 0.55;
}
.system-category-tile.is-drop-before::before,
.system-category-tile.is-drop-after::after {
  content: '';
  position: absolute;
  inset-block: 0.5rem;
  inline-size: 3px;
  border-radius: var(--radius-pill);
  background: var(--color-primary);
  pointer-events: none;
}
.system-category-tile.is-drop-before::before {
  inset-inline-start: -0.375rem;
}
.system-category-tile.is-drop-after::after {
  inset-inline-end: -0.375rem;
}
.category-system-layout-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  margin-inline-start: auto;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}
/* 自定义分类纵向行：单列堆叠（收藏馆目标，非九宫格按钮墙）。 */
.category-row-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}
.category-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 2.75rem;
  gap: var(--spacing-xs);
  padding-inline: var(--spacing-md);
  padding-block: 5px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--bg-card) 60%, transparent);
  color: var(--text-primary);
  font-family: inherit;
  font-size: var(--font-size-base);
  font-weight: 400;
  line-height: var(--line-height-base);
  text-align: center;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.category-btn:hover {
  border-color: var(--border-color-strong);
  background: var(--bg-input-hover);
}
.category-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.category-btn:active:not(:disabled) {
  transform: translateY(1px);
}
.category-btn-primary {
  padding-inline: 1rem;
  border-radius: var(--radius-lg);
  font-weight: var(--font-weight-semibold);
  background: var(--color-primary);
  border-color: var(--color-primary);
  color: var(--text-inverse);
}
.category-btn-primary:hover:not(:disabled) {
  background: var(--color-primary-hover);
  border-color: var(--color-primary-hover);
  color: var(--text-inverse);
}
.category-center :deep(.category-center-workspace) {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

@media (max-width: 50rem) {
  .category-center {
    padding: 0;
  }
  .category-center :deep(.app-page-header__actions) {
    flex-basis: 100%;
    justify-content: flex-start;
  }

  .category-toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .category-scope {
    display: flex;
    box-sizing: border-box;
    width: 100%;
    flex: 0 0 auto;
    flex-wrap: wrap;
  }

  .category-search {
    width: 100%;
    flex: 1 1 12rem;
    min-width: 0;
    max-width: none;
  }
}
</style>
