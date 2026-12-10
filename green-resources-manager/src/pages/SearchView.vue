<template>
  <div class="search-view">
    <div class="search-content">
      <div class="search-reading-surface" data-reading-surface="module">
        <!-- 第21阶段 Round 4A 视觉修复：统一迁移到共享 AppPageHeader，
             修复索引按钮放入 actions 插槽（保留原有功能/loading/disabled/事件行为） -->
        <AppPageHeader
          :title="$t('search.title')"
          :description="$t('search.description')"
          icon="search"
        >
          <template #actions>
            <button
              class="search-maintain-btn"
              :disabled="reconciling"
              @click="repairIndex"
            >
              {{ reconciling ? $t('search.busy.repairRunning') : $t('search.busy.repairIndex') }}
            </button>
          </template>
        </AppPageHeader>

        <div class="search-box-container">
          <div class="search-box">
            <AppSearchField
              v-model="keywordInput"
              @input="onKeywordInput"
              @keyup.enter="commitKeyword"
              @clear="clearKeyword"
              :placeholder="$t('search.placeholder')"
              :ariaLabel="$t('search.placeholder')"
              :clear-label="$t('search.clearSearch')"
              type="text"
              input-class="search-input"
              clear-button-class="clear-btn"
              leading-icon-class="search-icon"
              ref="searchInput"
            />
          </div>
        </div>

        <!-- 渐进条件条（多 Tag 默认 AND / OR / 排除 / 逐项移除） -->
        <SearchConditionBar
          :conditions="conditions"
          :categories="categories"
          :resource-class-options="resourceClassOptions"
          @remove-tag="removeTag"
          @remove-exclude="removeExcludeTag"
          @remove-resource-class="removeResourceClass"
          @remove-category="removeCategory"
          @set-mode="setMode"
          @remove-condition="removeCondition"
          @clear-all="clearAllConditions"
        />

        <div v-if="state.searched" class="search-body">
          <aside class="search-facets">
            <SearchFilterControls
              :conditions="conditions"
              :categories="categoryOptions"
              :categories-loading="categoriesLoading"
              :categories-error="categoriesError"
              :resource-class-options="resourceClassOptions"
              :custom-category-scope="true"
              @change="applyFilterChange"
              @retry="retryCategories"
            >
              <template #tags>
                <SearchFacetPanel
                  :facets="state.facets"
                  :searched="state.searched"
                  :loading="state.loading"
                  :has-error="!!state.error"
                  :total="state.total"
                  :title="$t('search.facet.currentScopeTitle')"
                  @facet-include="onFacetAction($event, 'include')"
                  @facet-any="onFacetAction($event, 'any')"
                  @facet-exclude="onFacetAction($event, 'exclude')"
                  @retry="retry"
                />
              </template>
            </SearchFilterControls>
          </aside>

          <section class="search-results-area">
            <div v-if="state.total > 0" class="search-results-toolbar">
              <span class="search-results-toolbar__count">{{ $t('search.foundResults', { count: state.total }) }}</span>
              <div class="search-results-toolbar__layout" role="group" :aria-label="$t('search.view.label')">
                <button
                  type="button"
                  class="search-view-toggle"
                  :class="{ 'is-active': resultLayout === 'list' }"
                  :aria-pressed="resultLayout === 'list'"
                  @click="resultLayout = 'list'"
                >{{ $t('search.view.list') }}</button>
                <button
                  type="button"
                  class="search-view-toggle"
                  :class="{ 'is-active': resultLayout === 'grid' }"
                  :aria-pressed="resultLayout === 'grid'"
                  @click="resultLayout = 'grid'"
                >{{ $t('search.view.grid') }}</button>
              </div>
            </div>
            <!-- loading（AppStateBlock 共享状态块） -->
            <AppStateBlock
              v-if="state.loading && state.hits.length === 0"
              state="loading"
              :description="$t('search.status.loading')"
            />

            <!-- error（BUSY 只能提示稍后重试，不提供会再次启动协调的入口） -->
            <AppStateBlock
              v-else-if="state.error"
              state="error"
              :title="errorText"
              :action-label="$t('search.errors.retry')"
              @action="retry"
            />

            <!-- empty -->
            <AppStateBlock
              v-else-if="state.total === 0"
              state="empty"
              :title="$t('search.noResults')"
              :illustration-semantic="emptySemantic"
            />

            <!-- results -->
            <div v-else class="results-list" :class="`results-list--${resultLayout}`">
              <div
                v-for="hit in state.hits"
                :key="hitKey(hit)"
                class="result-item"
                :class="'result-kind-' + hit.kind"
                @contextmenu.prevent.stop="showReferenceMenu($event, hit)"
              >
                <!-- 资源命中 -->
                <template v-if="hit.kind === 'resource'">
                  <div class="result-main" @click="openResource(hit)" role="button" tabindex="0" @keydown.enter="openResource(hit)">
                    <SearchResourceCover
                      :hit="hit"
                      :disguise-mode="disguiseModeState"
                      :layout="resultLayout === 'grid' ? 'gallery' : 'list'"
                    />
                    <div class="result-content">
                      <div class="result-name"><SearchHighlightedText :text="hit.name || hit.id" :query="conditions.keyword" /></div>
                      <div class="result-meta">
                        <span>{{ $t('search.kinds.resource') }}</span>
                        <span>·</span>
                        <span>{{ pageLabel(hit.pageId) }}</span>
                        <span v-if="hit.isFavorite" class="meta-fav"><AppIcon name="star-filled" decorative size="13" /></span>
                        <AppChip :tone="availTone(hit.availability)" class="meta-avail">{{ availabilityLabel(hit.availability) }}</AppChip>
                      </div>
                      <div v-if="hit.description" class="result-description"><SearchHighlightedText :text="hit.description" :query="conditions.keyword" /></div>
                      <div v-if="hit.tags.length > 0" class="result-tags">
                        <span v-for="tag in hit.tags" :key="tag" class="tag-pill">#{{ tag }}</span>
                      </div>
                    </div>
                  </div>
                  <div class="result-actions">
                    <!-- 打开/播放/阅读/浏览：必须经 openResourceHit → executeActionHandler → executeGuardedResourceAction 守卫链 -->
                    <button class="btn" @click="launchResource(hit)">{{ $t('search.actions.open') }}</button>
                    <button v-if="hit.resourceType !== 'website'" class="btn" @click="showInFolder(hit)">{{ $t('search.actions.showInFolder') }}</button>
                  </div>
                </template>

                <!-- 文件夹命中 -->
                <template v-else-if="hit.kind === 'folder'">
                  <div class="result-main" @click="locateFolder(hit)">
                    <span class="result-kind-cover" :class="{ 'result-kind-cover--gallery': resultLayout === 'grid' }">
                      <AppIcon name="folder" decorative :size="resultLayout === 'grid' ? 44 : 24" />
                    </span>
                    <div class="result-content">
                      <div class="result-name"><SearchHighlightedText :text="hit.name || hit.folderId" :query="conditions.keyword" /></div>
                      <div class="result-meta">
                        <span>{{ $t('search.kinds.folder') }}</span>
                        <span>·</span>
                        <span>{{ pageLabel(hit.pageId) }}</span>
                        <AppChip :tone="availTone(hit.availability)" class="meta-avail">{{ availabilityLabel(hit.availability) }}</AppChip>
                      </div>
                      <div v-if="hit.tags.length > 0" class="result-tags">
                        <span v-for="tag in hit.tags" :key="tag" class="tag-pill">#{{ tag }}</span>
                      </div>
                      <div v-if="hit.description" class="result-description"><SearchHighlightedText :text="hit.description" :query="conditions.keyword" /></div>
                      <div v-if="hit.ancestors && hit.ancestors.length > 0" class="result-ancestors">
                        <span v-for="(anc, idx) in hit.ancestors" :key="anc.folderId">
                          {{ Number(idx) > 0 ? ' / ' : '' }}{{ anc.name || anc.folderId }}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div class="result-actions">
                    <button class="btn" @click="locateFolder(hit)">{{ $t('search.actions.openFolder') }}</button>
                  </div>
                </template>

                <!-- 媒体组命中 -->
                <template v-else>
                  <div class="result-main" @click="openGroup(hit)">
                    <span class="result-kind-cover" :class="{ 'result-kind-cover--gallery': resultLayout === 'grid' }">
                      <AppIcon name="video" decorative :size="resultLayout === 'grid' ? 44 : 24" />
                    </span>
                    <div class="result-content">
                      <div class="result-name"><SearchHighlightedText :text="hit.displayName.trim() || $t('common.mediaGroups.unnamed')" :query="conditions.keyword" /></div>
                      <div class="result-meta">
                        <span>{{ $t('search.kinds.mediaGroup') }}</span>
                        <span>·</span>
                        <span>{{ pageLabel(hit.pageId) }}</span>
                        <span>·</span>
                        <span>{{ $t('search.mediaGroup.memberCount', { count: hit.memberCount }) }}</span>
                        <AppChip :tone="availTone(hit.availability)" class="meta-avail">{{ availabilityLabel(hit.availability) }}</AppChip>
                      </div>
                      <div v-if="hit.matchedMembers && hit.matchedMembers.length > 0" class="result-tags">
                        <span v-for="m in hit.matchedMembers" :key="m.resourceType + ':' + m.resourceId" class="tag-pill">{{ m.name }}</span>
                      </div>
                    </div>
                  </div>
                  <div class="result-actions">
                    <button class="btn" @click="openGroup(hit)">{{ $t('search.actions.openDetail') }}</button>
                  </div>
                </template>
              </div>

              <!-- load more -->
              <div v-if="state.hasMore" class="load-more-wrap" :class="{ 'load-more-wrap--grid': resultLayout === 'grid' }">
                <button class="btn load-more-btn" :disabled="state.loading" @click="loadMore">
                  {{ state.loading ? $t('search.status.loadingMore') : $t('search.status.loadMore') }}
                </button>
              </div>
            </div>
          </section>
        </div>

        <div v-else class="search-placeholder">
          <p>{{ $t('search.startSearch') }}</p>
        </div>
      </div>
    </div>

    <!-- 媒体组详情面板（既有组件，组成员不重复展示为独立结果） -->
    <MediaGroupDetailPanel
      :visible="showSearchGroupDetail"
      :group="searchSelectedGroup"
      :editable="false"
      @close="showSearchGroupDetail = false"
      @dissolve="handleSearchGroupDissolve"
    />
    <FunContextMenu
      :visible="resourceMenuVisible"
      :position="resourceMenuPosition"
      :menu-items="resourceMenuItems"
      @item-click="handleReferenceMenuItemClick"
    />
  </div>
</template>

<script lang="ts">
import { canOpenCoverStudio, resourceCoverTarget } from '../composables/useCoverOverride'
import { openUnifiedCoverStudio } from '../composables/useUnifiedCoverStudio'
import { canOpenDossierStudio, openDossierEntity, studioMenuAction } from '../components/dossier/dossierStudio'
import { computed, defineComponent, watch } from 'vue'
import { useRouter } from 'vue-router'
import { parseSearchQuery, buildSearchLocation, emptyConditions } from '../utils/searchQueryRoute'
import { useGlobalSearch } from '../composables/useGlobalSearch'
import { useCategories } from '../composables/useCategories'
import { createResourceReference, normalizeResourceType } from '../utils/resourceReference'
import { isKnownCategoryIdShape } from '../utils/categoryRoute'
import type { ResourceReference } from '../types/resourceReference'
import {
  useResourceReferenceMenu,
  type ResourceReferenceMenuAction,
  type ResourceReferenceMenuItem,
} from '../composables/useResourceReferenceMenu'
import { useWorkspaceStartRouteNavigation } from '../composables/useWorkspaceStartNavigation'
import {
  buildResourceDeepLink,
  buildResourceLaunchLink,
  openFolderHit,
  showInFolderForHit,
  locateFolderHit,
  fetchGroupDetail,
} from '../utils/searchResultActions'
import type {
  SearchConditions,
  SearchFacet,
  ResourceSearchHit,
  FolderSearchHit,
  MediaGroupSearchHit,
  UnifiedSearchHit,
  AvailStatus,
} from '../types/search'
import MediaGroupDetailPanel from '../components/MediaGroupDetailPanel.vue'
import SearchConditionBar from '../components/SearchConditionBar.vue'
import SearchFacetPanel from '../components/SearchFacetPanel.vue'
import SearchFilterControls from '../components/search/SearchFilterControls.vue'
import AppSearchField from '../components/common/AppSearchField.vue'
import AppIcon from '../components/common/AppIcon.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import AppChip from '../components/common/AppChip.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import SearchHighlightedText from '../components/search/SearchHighlightedText.vue'
import SearchResourceCover from '../components/search/SearchResourceCover.vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import notify from '../utils/NotificationService.ts'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'

function newSourceOpId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

type SearchResourceClassOption = { key: string; resourceTypes: readonly string[] }
type SearchInputHandle = { focus(): void }
type SearchHitIdentity =
  | { kind: 'resource'; pageId: string; resourceId: string; resourceType: string; reference: ResourceReference }
  | { kind: 'folder'; pageId: string; folderId: string; resourceType: string }
  | { kind: 'mediaGroup'; pageId: string; groupId: string }

function validResourceHitReference(hit: ResourceSearchHit): ResourceReference | null {
  const reference = createResourceReference(hit.resourceId, hit.resourceType, hit.pageId)
  const supplied = hit.reference
  if (!reference || !supplied) return null
  if (!reference.resourceId.trim() || !isKnownCategoryIdShape(reference.pageId)) return null
  if (reference.resourceId !== hit.resourceId || reference.pageId !== hit.pageId) return null
  if (reference.resourceType !== hit.resourceType || reference.resourceType !== normalizeResourceType(hit.resourceType)) return null
  if (
    supplied.resourceId !== reference.resourceId ||
    supplied.resourceType !== reference.resourceType ||
    supplied.pageId !== reference.pageId
  ) return null
  return reference
}

function searchHitIdentity(hit: UnifiedSearchHit): SearchHitIdentity | null {
  if (hit.kind === 'resource') {
    const reference = validResourceHitReference(hit)
    return reference
      ? { kind: hit.kind, pageId: hit.pageId, resourceId: hit.resourceId, resourceType: reference.resourceType, reference: hit.reference }
      : null
  }
  if (hit.kind === 'folder') {
    return typeof hit.folderId === 'string' && hit.folderId.trim() && isKnownCategoryIdShape(hit.pageId)
      ? { kind: hit.kind, pageId: hit.pageId, folderId: hit.folderId, resourceType: hit.resourceType }
      : null
  }
  return typeof hit.groupId === 'string' && hit.groupId.trim() && isKnownCategoryIdShape(hit.pageId)
    ? { kind: hit.kind, pageId: hit.pageId, groupId: hit.groupId }
    : null
}

function matchesSearchHitIdentity(hit: UnifiedSearchHit, identity: SearchHitIdentity): boolean {
  if (hit.kind !== identity.kind || hit.pageId !== identity.pageId) return false
  if (hit.kind === 'resource' && identity.kind === 'resource') {
    const currentReference = validResourceHitReference(hit)
    return hit.resourceId === identity.resourceId
      && currentReference?.resourceType === identity.resourceType
      && hit.reference === identity.reference
  }
  if (hit.kind === 'folder' && identity.kind === 'folder') {
    return hit.folderId === identity.folderId && hit.resourceType === identity.resourceType
  }
  return hit.kind === 'mediaGroup' && identity.kind === 'mediaGroup' && hit.groupId === identity.groupId
}

const SEARCH_RESOURCE_CLASS_OPTIONS: readonly SearchResourceClassOption[] = [
  { key: 'singleImage', resourceTypes: ['singleImage'] },
  { key: 'manga', resourceTypes: ['manga'] },
  { key: 'software', resourceTypes: ['software'] },
  { key: 'games', resourceTypes: ['games'] },
  { key: 'movie', resourceTypes: ['video'] },
  { key: 'anime', resourceTypes: ['videoFolder'] },
  { key: 'novel', resourceTypes: ['novel'] },
  { key: 'website', resourceTypes: ['website'] },
  { key: 'sound', resourceTypes: ['audio', 'audioFolder'] },
  { key: 'other', resourceTypes: ['other'] },
]

export default defineComponent({
  name: 'SearchView',
  components: { MediaGroupDetailPanel, SearchConditionBar, SearchFacetPanel, SearchFilterControls, AppSearchField, AppIcon, AppStateBlock, AppChip, AppPageHeader, SearchHighlightedText, SearchResourceCover, FunContextMenu },
  setup() {
    const workspaceStartRouteNavigation = useWorkspaceStartRouteNavigation(useRouter())
    const search = useGlobalSearch()
    const categoryState = useCategories()
    const referenceMenu = useResourceReferenceMenu<UnifiedSearchHit>()
    watch(() => search.state.hits, () => referenceMenu.invalidate(), { flush: 'sync' })
    watch(() => JSON.stringify(search.conditions), () => referenceMenu.invalidate(), { flush: 'sync' })
    const categoryOptions = computed(() => categoryState.categories.value.filter((category) => !category.isHidden))
    const categoriesError = computed(() =>
      categoryState.loadError.value || (categoryState.reloadFailed.value ? 'DATABASE_ERROR' : '')
    )
    return {
      workspaceStartRouteNavigation,
      search,
      referenceMenu,
      resourceMenuVisible: referenceMenu.visible,
      resourceMenuPosition: referenceMenu.position,
      resourceMenuItems: referenceMenu.menuItems,
      categories: categoryState.categories,
      categoryOptions,
      categoriesLoading: categoryState.loading,
      categoriesError,
      resourceClassOptions: SEARCH_RESOURCE_CLASS_OPTIONS,
      subscribeCategories: categoryState.subscribe,
      loadCategories: categoryState.load,
      disposeCategories: categoryState.dispose,
    }
  },
  data() {
    return {
      keywordInput: '',
      keywordTimeout: null as NodeJS.Timeout | null,
      showSearchGroupDetail: false,
      searchSelectedGroup: null as any,
      /** 独立索引维护运行中（按钮禁用防重复调用） */
      reconciling: false,
      /** 仅影响当前结果的呈现方式，不改写搜索条件或 cursor。 */
      resultLayout: 'list' as 'list' | 'grid',
      disguiseModeState: false,
    }
  },
  computed: {
    conditions(): SearchConditions {
      return this.search.conditions as unknown as SearchConditions
    },
    state(): any {
      return this.search.state
    },
    /**
     * Round 5B：搜索空状态插画语义。
     * - 关键词非空 → search（搜索无结果）
     * - 无关键词但命中筛选（条件字段 / facets）→ filter（仅筛选导致无结果）
     * - 完全无条件（整库为空）→ search（任务允许 search|filter，取 search）
     * 仅返回 EmptyStateSemanticKey 白名单键，不拼接任何资产路径。
     */
    emptySemantic(): string {
      const c = this.conditions
      const hasKeyword = !!(c.keyword && c.keyword.trim())
      if (hasKeyword) return 'search'
      const hasFacet = Array.isArray(this.state.facets) && this.state.facets.length > 0
      const hasConditionFilter =
        (Array.isArray(c.tags) && c.tags.length > 0) ||
        (Array.isArray(c.excludeTags) && c.excludeTags.length > 0) ||
        (Array.isArray(c.categoryIds) && c.categoryIds.length > 0) ||
        (Array.isArray(c.resourceTypes) && c.resourceTypes.length > 0) ||
        c.favorite === true ||
        (c.availability && c.availability !== 'any') ||
        c.sort !== 'relevance' ||
        !!(c.createdAtFrom || c.createdAtTo || c.updatedAtFrom || c.updatedAtTo)
      return hasFacet || hasConditionFilter ? 'filter' : 'search'
    },
    errorText(): string {
      const code = this.state.error
      const map: Record<string, string> = {
        INVALID_INPUT: this.$t('search.errors.invalidInput'),
        INVALID_CURSOR: this.$t('search.errors.invalidCursor'),
        DATABASE_BUSY: this.$t('search.busy.databaseBusy'),
        RECONCILE_BUSY: this.$t('search.busy.reconcileBusy'),
        DATABASE_ERROR: this.$t('search.errors.databaseError'),
        UNAUTHORIZED: this.$t('search.errors.unauthorized'),
      }
      return map[code] || this.$t('search.errors.unknown')
    },
  },
  watch: {
    '$route.query': {
      handler() {
        this.syncFromUrl()
      },
      deep: true,
    },
    'conditions': {
      handler() {
        this.syncUrlFromConditions()
      },
      deep: true,
    },
  },
  methods: {
    showReferenceMenu(event: MouseEvent, hit: UnifiedSearchHit): void {
      const identity = searchHitIdentity(hit)
      if (!identity) {
        this.referenceMenu.invalidate()
        return
      }
      const hitsAtOpen = this.search.state.hits
      const queryAtOpen = JSON.stringify(this.search.conditions)
      const actions: ResourceReferenceMenuAction[] = []
      if (hit.kind === 'resource') {
        actions.push({ key: 'openDetail', icon: 'eye', label: String(this.$t('search.actions.openDetail')) })
        if (canOpenCoverStudio()) actions.push({ key: 'change-cover', icon: 'manga', label: '更换封面' })
        if (identity.kind === 'resource' && identity.resourceType !== 'website') {
          actions.push({ key: 'showInFolder', icon: 'folder-open', label: String(this.$t('search.actions.showInFolder')) })
        }
      } else if (hit.kind === 'folder') {
        actions.push({ key: 'openFolder', icon: 'folder', label: String(this.$t('search.actions.openFolder')) })
      } else {
        actions.push({ key: 'openGroup', icon: 'video', label: String(this.$t('search.actions.openDetail')) })
      }
      if (canOpenDossierStudio() && hit.kind !== 'folder') actions.push(studioMenuAction())
      this.referenceMenu.open(event, hit, actions, () =>
        this.search.state.hits === hitsAtOpen &&
        JSON.stringify(this.search.conditions) === queryAtOpen &&
        this.search.state.hits.includes(hit) &&
        matchesSearchHitIdentity(hit, identity),
      )
    },
    handleReferenceMenuItemClick(item: ResourceReferenceMenuItem): void {
      const consumed = this.referenceMenu.consume(item)
      if (!consumed) return
      const hit = consumed.target
      if (consumed.key === 'change-cover' && hit.kind === 'resource') {
        const target = resourceCoverTarget(hit.resourceType, hit.resourceId)
        if (target) openUnifiedCoverStudio(target)
      } else if (consumed.key === 'dossier') {
        if (hit.kind === 'resource') openDossierEntity(hit.resourceType, hit.resourceId)
        else if (hit.kind === 'mediaGroup') openDossierEntity('mediaGroup', hit.groupId)
      } else if (consumed.key === 'openDetail' && hit.kind === 'resource' && validResourceHitReference(hit)) {
        this.openResource(hit)
      } else if (consumed.key === 'showInFolder' && hit.kind === 'resource' && hit.resourceType !== 'website') {
        void this.showInFolder(hit)
      } else if (consumed.key === 'openFolder' && hit.kind === 'folder') {
        this.locateFolder(hit)
      } else if (consumed.key === 'openGroup' && hit.kind === 'mediaGroup') {
        void this.openGroup(hit)
      }
    },
    // ---- URL ⇄ 条件 双向一致（循环防护：JSON 相等即跳过） ----
    syncFromUrl() {
      const route = (this as any).$route
      // 离开搜索页时（深链导航到资源页等）不得把视图拉回搜索页
      if (!route || route.name !== 'search') return
      const parsed = parseSearchQuery((route && route.query) || {})
      if (parsed.conditions.keyword !== this.keywordInput) {
        this.keywordInput = parsed.conditions.keyword
      }
      this.search.applyConditions(parsed.conditions)
    },
    syncUrlFromConditions() {
      const route = (this as any).$route
      if (!route || route.name !== 'search') return
      const loc = buildSearchLocation(this.conditions as any)
      const currentQuery = (route && route.query) || {}
      const nextQuery = loc && typeof loc !== 'string' ? loc.query || {} : {}
      if (JSON.stringify(currentQuery) === JSON.stringify(nextQuery)) return
      void this.workspaceStartRouteNavigation.replace({
        name: 'search',
        params: route.params,
        query: nextQuery as any,
        hash: route.hash,
      })
    },
    // ---- 关键词 ----
    onKeywordInput() {
      if (this.keywordTimeout) clearTimeout(this.keywordTimeout)
      this.keywordTimeout = setTimeout(() => this.commitKeyword(), 300)
    },
    commitKeyword() {
      if (this.keywordTimeout) { clearTimeout(this.keywordTimeout); this.keywordTimeout = null }
      const kw = (this.keywordInput || '').trim()
      if (kw !== this.conditions.keyword) {
        this.search.applyConditions({ keyword: kw })
      }
    },
    clearKeyword() {
      this.keywordInput = ''
      if (this.conditions.keyword) this.search.applyConditions({ keyword: '' })
      if (this.$refs.searchInput) (this.$refs.searchInput as SearchInputHandle).focus()
    },
    // ---- 条件条交互 ----
    removeTag(tag: string) {
      this.search.removeTag(tag)
    },
    removeExcludeTag(tag: string) {
      this.search.toggleExcludeTag(tag)
    },
    applyFilterChange(patch: Partial<SearchConditions>) {
      this.search.applyConditions(patch)
    },
    retryCategories() {
      void this.loadCategories()
    },
    removeResourceClass(resourceTypes: readonly string[]) {
      const removed = new Set(resourceTypes)
      this.search.applyConditions({
        resourceTypes: this.conditions.resourceTypes.filter((type) => !removed.has(type)),
      })
    },
    removeCategory(categoryId: string) {
      this.search.applyConditions({
        categoryIds: this.conditions.categoryIds.filter((id) => id !== categoryId),
      })
    },
    setMode(mode: 'all' | 'any') {
      if (mode !== this.conditions.tagMode) this.search.applyConditions({ tagMode: mode })
    },
    removeCondition(key: string) {
      const patch: Partial<SearchConditions> = {}
      switch (key) {
        case 'keyword': patch.keyword = ''; this.keywordInput = ''; break
        case 'categoryIds': patch.categoryIds = []; break
        case 'resourceTypes': patch.resourceTypes = []; break
        case 'createdAtFrom': patch.createdAtFrom = ''; break
        case 'createdAtTo': patch.createdAtTo = ''; break
        case 'updatedAtFrom': patch.updatedAtFrom = ''; break
        case 'updatedAtTo': patch.updatedAtTo = ''; break
        case 'favorite': patch.favorite = false; break
        case 'availability': patch.availability = 'any'; break
        case 'sort': patch.sort = 'relevance'; break
        case 'dates':
          patch.createdAtFrom = ''; patch.createdAtTo = ''
          patch.updatedAtFrom = ''; patch.updatedAtTo = ''
          break
        default: return
      }
      this.search.applyConditions(patch)
    },
    clearAllConditions() {
      this.keywordInput = ''
      this.search.clearAll()
    },
    // ---- Facet 三动作：AND 包含 / OR 任一 / 排除（继续叠加搜索） ----
    onFacetAction(facet: SearchFacet, action: 'include' | 'any' | 'exclude') {
      this.search.applyFacetAction(facet, action)
    },
    // ---- 结果动作 ----
    openResource(hit: ResourceSearchHit) {
      // 查看详情：深链到准确资源页（reference 契约），不写回 payload
      void this.workspaceStartRouteNavigation.push(buildResourceDeepLink(hit))
    },
    /**
     * 打开/播放/阅读/浏览：深链到目标资源页（权威引用 + action=open 一次性标记）。
     * 目标 GenericResourceView 水合真实资源后，用其完整生产动作上下文
     * （handleResourceAction → executeActionHandler → executeGuardedResourceAction）
     * 执行动作——阅读器可见、守卫执行、统计副作用与普通卡片点击完全一致。
     * audioFolder 例外：audio 页由页面主类 Audio 转换行，深链会错误触发 playAudio，
     * 因此直接走 openFolderHit（AudioFolder 实例 + openFolderHandler 完整上下文 + 守卫）。
     */
    launchResource(hit: ResourceSearchHit) {
      if (hit.resourceType === 'audioFolder') {
        openFolderHit(hit, notify)
        return
      }
      void this.workspaceStartRouteNavigation.push(buildResourceLaunchLink(hit))
    },
    async showInFolder(hit: ResourceSearchHit) {
      const api = (window as any).electronAPI
      await showInFolderForHit(hit, notify, api)
    },
    locateFolder(hit: FolderSearchHit) {
      locateFolderHit(hit)
    },
    async openGroup(hit: MediaGroupSearchHit) {
      const capture = this.workspaceStartRouteNavigation.capture()
      const group = await fetchGroupDetail(hit)
      if (!this.workspaceStartRouteNavigation.isCurrent(capture)) return
      if (group) {
        this.searchSelectedGroup = group
        this.showSearchGroupDetail = true
        return
      }
      // 回退：进入组所在页面并携带 groupId（既有页面契约）
      void this.workspaceStartRouteNavigation.push({ name: hit.pageId, query: { groupId: hit.groupId } }, capture)
    },
    handleSearchGroupDissolve() {
      this.showSearchGroupDetail = false
      this.searchSelectedGroup = null
    },
    loadMore() {
      this.search.loadMore()
    },
    updateDisguiseModeState() {
      this.disguiseModeState = isDisguiseModeEnabled()
    },
    handleDisguiseModeStorage(event: StorageEvent) {
      if (event.key === 'butter-manager-settings') this.updateDisguiseModeState()
    },
    retry() {
      this.search.retry()
    },
    /**
     * 独立索引维护入口（与忙状态无关）。
     * 运行中按钮禁用，禁止重复调用；完成后重新搜索第一页。
     */
    async repairIndex() {
      const api = (window as any).electronAPI
      if (!api?.searchTagReconcile || this.reconciling) return
      this.reconciling = true
      try {
        const r = await api.searchTagReconcile({ sourceOpId: newSourceOpId() })
        if (r && r.ok) {
          notify.toast('success', '', this.$t('search.busy.repairDone'))
          this.search.refresh()
        } else {
          notify.toast('error', '', this.$t('search.busy.repairFailed'))
        }
      } catch (_) {
        notify.toast('error', '', this.$t('search.busy.repairFailed'))
      } finally {
        this.reconciling = false
      }
    },
    availabilityLabel(status: AvailStatus): string {
      const map: Record<string, string> = {
        available: this.$t('search.availability.available'),
        missing: this.$t('search.availability.missing'),
        'drive-offline': this.$t('search.availability.driveOffline'),
        unknown: this.$t('search.availability.unknown'),
      }
      return map[status] || status
    },
    pageLabel(pageId: string): string {
      const category = this.categories.find((item) => item.id === pageId)
      if (category?.displayName?.trim()) return category.displayName

      const resourceType = normalizeResourceType(pageId)
      return resourceType
        ? String(this.$t(`categories.types.${resourceType}`))
        : String(this.$t('search.filters.unknownCategory'))
    },
    /** availability → AppChip 语义色调（Round 4A：硬编码色改为语义令牌） */
    availTone(status: AvailStatus): 'default' | 'success' | 'warning' | 'error' {
      const map: Record<string, 'default' | 'success' | 'warning' | 'error'> = {
        available: 'success',
        missing: 'error',
        'drive-offline': 'warning',
        unknown: 'default',
      }
      return map[status] || 'default'
    },
    hitKey(hit: UnifiedSearchHit): string {
      if (hit.kind === 'resource') return `r:${hit.resourceType}:${hit.resourceId}`
      if (hit.kind === 'folder') return `f:${hit.folderId}`
      return `g:${hit.groupId}`
    },
  },
  mounted() {
    this.updateDisguiseModeState()
    window.addEventListener('storage', this.handleDisguiseModeStorage)
    window.addEventListener('disguise-mode-changed', this.updateDisguiseModeState)
    this.subscribeCategories()
    void this.loadCategories()
    const route = (this as any).$route
    const hasRouteConditions = !!(route && route.query && Object.keys(route.query).length > 0)
    this.syncFromUrl()
    // 无 URL 条件时：空条件 = 全集 U，同样请求第一页（cursor 分页，不一次加载全部）
    if (!hasRouteConditions && !this.state.searched) {
      this.search.refresh()
    }
    this.$nextTick(() => {
      if (this.$refs.searchInput) (this.$refs.searchInput as SearchInputHandle).focus()
    })
  },
  beforeUnmount() {
    if (this.keywordTimeout) clearTimeout(this.keywordTimeout)
    window.removeEventListener('storage', this.handleDisguiseModeStorage)
    window.removeEventListener('disguise-mode-changed', this.updateDisguiseModeState)
    this.disposeCategories()
  },
})
</script>

<style scoped>
.search-view {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.search-content {
  flex: 1;
  min-width: 0;
  padding: var(--spacing-2xl);
  overflow-y: auto;
}

.search-reading-surface {
  box-sizing: border-box;
  min-width: 0;
}

:root[data-theme="b"][data-color-scheme="light"] .search-content,
:root[data-theme="b"][data-color-scheme="dark"] .search-content {
  padding: var(--spacing-lg);
}

:root[data-theme="b"][data-color-scheme="light"] .search-reading-surface,
:root[data-theme="b"][data-color-scheme="dark"] .search-reading-surface {
  padding: var(--spacing-lg);
  border-radius: var(--radius-lg);
}

.search-maintain-btn {
  margin-top: 8px;
  padding: 3px 12px;
  font-size: var(--font-size-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.search-maintain-btn:hover:not(:disabled) {
  border-color: var(--color-primary);
  color: var(--color-primary);
}
.search-maintain-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.search-box-container {
  max-width: 640px;
  margin: 0 auto 14px;
}

.search-box {
  position: relative;
  display: flex;
  align-items: center;
}

.search-body {
  display: flex;
  gap: var(--spacing-md);
  width: 100%;
  max-width: 1100px;
  margin: 0 auto;
  align-items: flex-start;
  min-width: 0;
}

.search-facets {
  display: grid;
  align-content: start;
  gap: var(--spacing-md);
  width: 248px;
  flex: 0 0 248px;
  min-width: 0;
}

.search-results-area {
  flex: 1;
  min-width: 0;
}

.search-results-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-md);
  margin-bottom: var(--spacing-sm);
}

.search-results-toolbar__count {
  min-width: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  font-variant-numeric: tabular-nums;
}

.search-results-toolbar__layout {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
}

.search-view-toggle {
  min-height: 2rem;
  padding: 3px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  cursor: pointer;
}

.search-view-toggle:hover:not(.is-active) {
  background: var(--action-secondary-hover, var(--bg-hover));
  color: var(--text-primary);
}

.search-view-toggle.is-active {
  border-color: var(--action-secondary-border, var(--border-color));
  background: var(--action-secondary-bg, var(--bg-card));
  color: var(--action-secondary-fg, var(--text-primary));
}

.search-view-toggle:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

@media (max-width: 800px) {
  .search-content {
    padding: var(--spacing-lg);
  }

  .search-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  .search-facets {
    width: auto;
  }
}

@media (max-width: 480px) {
  .search-results-toolbar {
    align-items: flex-start;
    flex-direction: column;
  }
}

.results-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.result-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-md);
  padding: var(--spacing-md) var(--spacing-lg);
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  transition: all var(--duration-fast) var(--ease-out);
}

.result-item:hover {
  border-color: var(--color-primary);
  box-shadow: var(--shadow-sm);
}

.result-main {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-md);
  flex: 1;
  min-width: 0;
  cursor: pointer;
}

.result-kind-cover {
  display: grid;
  flex: 0 0 64px;
  place-items: center;
  width: 64px;
  height: 48px;
  margin-top: 0;
  border-radius: var(--radius-md, 8px);
  background: var(--bg-tertiary);
  color: var(--text-secondary);
}

.results-list--grid .result-kind-cover--gallery {
  align-self: stretch;
  flex: 0 0 auto;
  width: 100%;
  height: auto;
  aspect-ratio: 16 / 9;
  border-radius: 0;
  background: var(--bg-tertiary);
}

.result-content { flex: 1; min-width: 0; }

.result-name {
  font-size: var(--font-size-card-title);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.result-meta {
  display: flex;
  gap: 6px;
  align-items: center;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
  margin: 3px 0 6px;
  flex-wrap: wrap;
}

/* 收藏星标：语义令牌（Round 4A），非硬编码色 */
.meta-fav { color: var(--color-favorite); }

/* availability chip：颜色语义由 AppChip tone 承载，这里只保留紧凑字号 */
.meta-avail {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.result-description {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-bottom: 6px;
}

.result-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.tag-pill {
  padding: 1px 9px;
  border-radius: 10px;
  background: var(--color-primary-soft);
  border: 1px solid var(--color-primary-soft);
  font-size: var(--font-size-xs);
  color: var(--color-primary);
}

.result-ancestors {
  margin-top: 6px;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: var(--text-tertiary);
}

.result-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}

.result-actions > .btn {
  background: var(--result-action-bg, var(--action-secondary-bg, var(--bg-card)));
  color: var(--action-secondary-fg, var(--text-primary));
  border: 1px solid var(--result-action-border, var(--action-secondary-border, var(--border-color)));
  box-shadow: none;
}

.result-actions > .btn:hover:not(:disabled) {
  background: var(--action-secondary-hover, var(--bg-hover));
}

.results-list--list {
  --result-action-bg: transparent;
  --result-action-border: color-mix(in srgb, var(--action-secondary-border, var(--border-color)) 50%, transparent);
}

.results-list--list .result-item:is(:hover, :focus-within) {
  --result-action-bg: var(--action-secondary-bg, var(--bg-card));
  --result-action-border: var(--action-secondary-border, var(--border-color));
}

.results-list--list .result-actions > .btn:focus-visible {
  outline: 2px solid var(--focus-ring, var(--color-primary));
  outline-offset: 2px;
}

.results-list--grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));
  align-items: stretch;
}

.results-list--grid .result-item {
  min-width: 0;
  flex-direction: column;
  align-items: stretch;
  padding: 0;
  overflow: hidden;
}

.results-list--grid .result-main {
  flex-direction: column;
  align-items: stretch;
  gap: 0;
}

.results-list--grid .result-content {
  width: 100%;
  padding: var(--spacing-md) var(--spacing-lg) 0;
  box-sizing: border-box;
}

.results-list--grid .result-actions { padding: 0 var(--spacing-lg) var(--spacing-md); }

.results-list--grid .result-name {
  display: -webkit-box;
  overflow: hidden;
  white-space: normal;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.results-list--grid .result-actions {
  flex-direction: row;
}

.results-list--grid .result-actions > .btn {
  flex: 1 1 0;
  min-width: 0;
  overflow-wrap: anywhere;
}

.load-more-wrap {
  display: flex;
  justify-content: center;
  padding: 10px 0 4px;
}

.results-list--grid .load-more-wrap--grid { grid-column: 1 / -1; }

.search-placeholder {
  text-align: center;
  padding: 3rem;
  color: var(--text-secondary);
}
</style>
