<template>
  <div class="home-view">
    <!-- H1：首页工作区外壳（三栏骨架：无 #left；右栏初始收起 + 引导态；开关只由 useWorkspacePanels 管理） -->
    <HomeWorkspaceShell
      :right-open="workspaceRightOpen"
      @update:right-open="handleWorkspaceRightUpdate"
      @close="closeHomeContext"
    >
      <template #main>
        <div class="home-content">
      <!-- 第23阶段 23A-02：首页搜索入口（只构造规范搜索路由，真正搜索由 SearchView 执行） -->
      <HomeSearchBar
        ref="searchBarRef"
        :max-length="homeSearchMaxLength"
        :hint="searchHint"
        @submit="handleSearchSubmit"
      />

      <!-- 第23阶段 23A-03：首页资源类型导航（单一映射事实来源 src/config/homeTypeChips.ts） -->
      <HomeTypeChips
        :selected-id="homeTypeSelection"
        @update:selected-id="handleHomeTypeSelect"
        @search-request="handleHomeTypeSearchRequest"
      />

      <!-- 推荐区：真实 recommendationQuery 引擎（Phase 19 Round 1），替换旧随机 shuffle -->
      <RecommendationSection
        :hits="recommendations.state.hits"
        :loading="recommendations.state.loading"
        :disabled="recommendations.state.disabled"
        :error="recommendations.state.error"
        :error-code="recommendations.state.errorCode"
        :limit="6"
        :feedback-enabled="true"
        @refresh="recommendations.refresh()"
        @select="handleRecommendationSelect($event)"
        @dismiss="handleRecommendationDismiss($event)"
        @reduce-tag="handleRecommendationReduceTag($event)"
        @clear-feedback="handleRecommendationClearFeedback"
      />

      <!-- 第21阶段 Round 3：批量导入快捷入口卡片（Round 4A 保留入口 + 图标换 AppIcon + 令牌化） -->
      <div
        class="batch-import-card"
        role="button"
        tabindex="0"
        @click="openBatchImport"
        @keydown.enter="openBatchImport"
      >
        <div class="batch-import-card-content">
          <span class="batch-import-card-icon">
            <AppIcon name="import" decorative size="20" />
          </span>
          <div class="batch-import-card-text">
            <h3>{{ $t('home.batchImport') }}</h3>
            <p>{{ $t('home.batchImportDescription') }}</p>
          </div>
          <AppIcon name="chevron-right" decorative size="16" class="batch-import-card-arrow" />
        </div>
      </div>

      <div class="recent-section">
        <div class="section-header">
          <h2 class="section-title">{{ $t('home.recentBrowsing') }}</h2>
          <a href="#" class="view-more-link" @click.prevent="navigateToRecent">{{ $t('home.viewAll') }}</a>
        </div>
        <!-- 第23阶段 23A-05：加载/空/错误三态经 AppStateBlock；错误重试真实重新发起请求 -->
        <AppStateBlock
          v-if="recentLoading"
          state="loading"
          :title="$t('home.recentLoading')"
        />
        <AppStateBlock
          v-else-if="recentError"
          state="error"
          :title="$t('home.recentLoadFailed')"
          :action-label="$t('home.recentRetry')"
          @action="handleRecentRetry"
        />
        <AppStateBlock
          v-else-if="hasRecentTypeFilter && visibleRecentEntries.length === 0"
          state="empty"
          :title="$t('home.typeEmptyFiltered')"
          :action-label="$t('home.typeClearFilter')"
          illustration-semantic="filter"
          @action="clearHomeTypeFilter"
        />
        <AppStateBlock
          v-else-if="visibleRecentEntries.length === 0"
          state="empty"
          :title="$t('home.noRecentBrowsing')"
          illustration-semantic="library"
        />
        <HomeRecentStrip
          v-else
          :entries="visibleRecentEntries"
          :selected-key="selectedRecentKey"
          @select="handleRecentSelect"
        />
      </div>

      <!-- 第23阶段 23A-07：首页“我的收藏”主面板（真实收藏链；卡片选择/更多/清除过滤事件） -->
      <HomeFavoriteGrid
        :type-filter-id="homeTypeSelection"
        :selected-key="selectedFavoriteKey"
        @select="handleFavoriteSelect"
        @more="handleFavoriteMore"
        @clear-filter="clearHomeTypeFilter"
      />

      <!-- 第23阶段 23A-08：首页资源包预览（真实媒体组；数据接线见 useHomePackagePreview）。
           单击只选择/展开；不启动/不播放/不打开成员；无资源包时不渲染假卡。 -->
      <section
        v-if="showPackageSection"
        class="home-package-section"
        :aria-label="$t('home.packagePreview')"
        data-testid="home-package-section"
      >
        <h2 class="home-package-section__title">{{ $t('home.packagePreview') }}</h2>

        <AppStateBlock
          v-if="packageLoading"
          state="loading"
          :title="$t('home.packageLoading')"
        />
        <AppStateBlock
          v-else-if="packageStatus === 'error'"
          state="error"
          :title="$t('home.packageLoadFailed')"
          :action-label="$t('home.retry')"
          @action="handlePackageRetry"
        />
        <template v-else-if="packageStatus === 'partial'">
          <div class="home-package-section__notice" role="status">
            <span class="home-package-section__notice-text">{{ $t('home.packagePartialNotice') }}</span>
            <button
              type="button"
              class="home-package-section__notice-retry"
              @click="handlePackageRetry"
            >{{ $t('home.retry') }}</button>
          </div>
          <div class="home-package-section__items" role="list">
            <HomePackageCard
              v-for="pkg in packagePackages"
              :key="pkg.key"
              class="home-package-section__item"
              :package-data="pkg"
              :selected="pkg.key === selectedPackageKey"
              @select="handlePackageSelect"
              @view-all="handlePackageViewAll"
            />
          </div>
        </template>
        <div
          v-else-if="packageStatus === 'ready' && packagePackages.length > 0"
          class="home-package-section__items"
          role="list"
        >
          <HomePackageCard
            v-for="pkg in packagePackages"
            :key="pkg.key"
            class="home-package-section__item"
            :package-data="pkg"
            :selected="pkg.key === selectedPackageKey"
            @select="handlePackageSelect"
            @view-all="handlePackageViewAll"
          />
        </div>
        <!-- ready + 空结果：不渲染任何占位/假卡（area 不渲染，showPackageSection=false） -->
      </section>

      <!-- 第23阶段 23A-06：首页继续阅读与最近播放入口（两个独立分区；纯展示 + select/retry/view-all 事件） -->
      <HomeContinueSection
        :reading-entries="readingEntries"
        :reading-loading="readingLoading"
        :reading-error="readingError"
        :play-entries="playEntries"
        :play-loading="playLoading"
        :play-error="playError"
        :selected-reading-key="selectedReadingKey"
        :selected-play-key="selectedPlayKey"
        @select="handleContinueSectionSelect"
        @retry-reading="handleContinueReadingRetry"
        @retry-play="handleRecentPlayRetry"
        @view-all-novels="navigateToNovels"
      />

      <!-- 第23阶段 23A-09：首页主要分类入口（真实分类列表 + 真实计数；点击只经 buildCategoryLocation 导航） -->
      <HomeCategoryEntries
        :entries="categoryEntries"
        :status="categoryStatus"
        :loading="categoryLoading"
        :error-code="categoryErrorCode"
        :counts-unknown="categoryCountsUnknown"
        @select="handleCategorySelect"
        @retry="handleCategoryRetry"
      />
      </div>
      </template>
    </HomeWorkspaceShell>
  </div>
</template>

<script lang="ts">
import HomeRecentStrip from '../components/home/HomeRecentStrip.vue'
import HomeContinueSection from '../components/home/HomeContinueSection.vue'
import HomeFavoriteGrid from '../components/home/HomeFavoriteGrid.vue'
import HomePackageCard from '../components/home/HomePackageCard.vue'
import HomeCategoryEntries from '../components/home/HomeCategoryEntries.vue'
import RecommendationSection from '../components/recommendation/RecommendationSection.vue'
import HomeWorkspaceShell from '../components/home/HomeWorkspaceShell.vue'
import HomeSearchBar from '../components/home/HomeSearchBar.vue'
import HomeTypeChips from '../components/home/HomeTypeChips.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import { buildSearchLocation } from '../utils/searchQueryRoute'
import { HOME_TYPE_ALL_ID, findHomeTypeChip } from '../config/homeTypeChips'
import AppIcon from '../components/common/AppIcon.vue'
import { useRecommendations } from '../composables/useRecommendations'
import { useWorkspacePanels } from '../composables/useWorkspacePanels'
import { useDetailPanelState } from '../composables/useDetailPanelState'
import { useHomeSelection } from '../composables/useHomeSelection'
import type { HomeSelectionReference } from '../composables/useHomeSelection'
import type { HomeFavoriteEntry } from '../components/home/HomeFavoriteGrid.vue'
import { useHomeSearchNavigation, HOME_SEARCH_KEYWORD_MAX_CODE_UNITS } from '../composables/useHomeSearchNavigation'
import { useHomeRecentEntries } from '../composables/useHomeRecentEntries'
import type { HomeRecentEntry } from '../composables/useHomeRecentEntries'
import { useHomeContinueEntries } from '../composables/useHomeContinueEntries'
import { useHomePackagePreview } from '../composables/useHomePackagePreview'
import type { HomePackagePreview } from '../composables/useHomePackagePreview'
import { useHomeCategoryEntries } from '../composables/useHomeCategoryEntries'
import type { HomeCategoryEntry } from '../composables/useHomeCategoryEntries'
import { buildCategoryLocation } from '../utils/categoryRoute'
import type { HomeContinueReadingEntry, HomeRecentPlayEntry } from '../composables/useHomeContinueEntries'
import { handleFeedbackDismiss, handleFeedbackReduceTag, handleFeedbackClear } from '../composables/recommendationFeedbackOwner'
import type { RecommendationHit } from '../types/recommendation'
import { createResourceReference } from '../utils/resourceReference'

/** 首页经统一选链打开右栏的“资源实体”（全部为真实组合导出的类型，非虚构 interface）。 */
type HomeResourceEntryItem = HomeRecentEntry | HomeFavoriteEntry | HomeContinueReadingEntry | HomeRecentPlayEntry

/**
 * 首页可经统一选链打开右栏的实体对象：
 * 资源条目（最近浏览/收藏/继续阅读/最近播放/资源包/推荐命中）。
 * 资源包（HomePackagePreview）与推荐命中（RecommendationHit）来自真实事件载荷。
 */
type HomeSelectionItem = HomeResourceEntryItem | HomePackagePreview | RecommendationHit

/** 空白字符串按缺失处理（非空即视为存在）。 */
function nonEmptyIdentity(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * 命中是否携带任一非空 resource-专属顶层身份字段。
 * 顶层 pageId 是各类实体的共享上下文（folder/mediaGroup 也用 pageId），不作为 resource 冲突字段；
 * 这里只看 resource-专属字段：reference（任一字段非空）或顶层 resourceType / resourceId。
 */
function hasResourceIdentityField(hit: RecommendationHit): boolean {
  if (hit.reference !== undefined && hit.reference !== null) {
    if (
      nonEmptyIdentity(hit.reference.resourceType) ||
      nonEmptyIdentity(hit.reference.resourceId) ||
      nonEmptyIdentity(hit.reference.pageId)
    ) {
      return true
    }
  }
  return nonEmptyIdentity(hit.resourceType) || nonEmptyIdentity(hit.resourceId)
}

/**
 * 从真实 RecommendationHit 构造统一选择身份（fail-closed，含跨 kind 冲突检查）。
 * 只把以下顶层字段当作实体身份字段：resource（reference 或 resourceType/resourceId/pageId）、
 * folder（folderId/pageId）、mediaGroup（groupId/pageId）。matchedMembers / parentFolderId / ancestors
 * 等推荐说明或层级字段不参与本轮的顶层身份冲突判定。
 *
 * - resource：非空 folderId / groupId → 拒绝；reference 与 fallback 双份存在时必须规范化后完全一致，
 *   任一字段冲突 → 拒绝（不得静默优先 reference）；resourceType 经权威 createResourceReference 规范化。
 * - folder：非空 groupId、或任一非空 resource 顶层身份字段 → 拒绝；缺 folderId/pageId → 拒绝。
 * - mediaGroup：非空 folderId、或任一非空 resource 顶层身份字段 → 拒绝；缺 groupId/pageId → 拒绝。
 * 空白字符串按缺失处理，但非空冲突字段绝不静默忽略。非法命中一律返回 null（不打开右栏、不导航、
 * 不记录活动、不写数据库、不伪造 ID）。
 */
function recommendationHitReference(hit: RecommendationHit): HomeSelectionReference | null {
  if (hit.kind === 'resource') {
    // 跨 kind 冲突：非空 folderId / groupId 一律拒绝。
    if (nonEmptyIdentity(hit.folderId) || nonEmptyIdentity(hit.groupId)) return null

    const ref = hit.reference
    const refPresent = ref !== undefined && ref !== null
    const topTypePresent = nonEmptyIdentity(hit.resourceType)
    const topIdPresent = nonEmptyIdentity(hit.resourceId)
    // fallback 开始提供 = 顶层 resourceType / resourceId 任一非空；
    // 顶层 pageId 是所有 kind 共用的必填上下文字段，不代表顶层 resource fallback 已存在。
    const fallbackStarted = topTypePresent || topIdPresent

    if (refPresent) {
      const fromRef = createResourceReference(ref.resourceId, ref.resourceType, ref.pageId)
      if (fromRef === null) return null
      if (fallbackStarted) {
        // 顶层 resourceType / resourceId 只提供一项（不完整 fallback）→ fail-closed，不静默退回 reference。
        if (!(topTypePresent && topIdPresent)) return null
        // 完整 fallback：用共享顶层 pageId 构造，并与 reference 规范化后逐项一致才允许。
        const fromFb = createResourceReference(hit.resourceId, hit.resourceType, hit.pageId)
        if (fromFb === null) return null
        if (
          fromFb.resourceId !== fromRef.resourceId ||
          fromFb.resourceType !== fromRef.resourceType ||
          fromFb.pageId !== fromRef.pageId
        ) {
          return null
        }
        return { kind: 'resource', reference: fromRef }
      }
      // reference-only：顶层 resourceType/resourceId 均缺失；共享顶层 pageId 必须与 reference.pageId 一致。
      if (!nonEmptyIdentity(hit.pageId) || hit.pageId.trim() !== fromRef.pageId) return null
      return { kind: 'resource', reference: fromRef }
    }

    // 无 reference：只有完整 fallback（顶层 resourceType + resourceId + pageId 均非空）才允许。
    if (!fallbackStarted) return null
    if (!(topTypePresent && topIdPresent)) return null
    const fromFallback = createResourceReference(hit.resourceId, hit.resourceType, hit.pageId)
    if (fromFallback === null) return null
    return { kind: 'resource', reference: fromFallback }
  }

  if (hit.kind === 'folder') {
    // 跨 kind 冲突：非空 groupId，或任一非空 resource 顶层身份字段，一律拒绝。
    if (nonEmptyIdentity(hit.groupId) || hasResourceIdentityField(hit)) return null
    const folderId = hit.folderId
    const pageId = hit.pageId
    if (!nonEmptyIdentity(folderId) || !nonEmptyIdentity(pageId)) return null
    return { kind: 'folder', folderId: folderId.trim(), pageId: pageId.trim() }
  }

  if (hit.kind === 'mediaGroup') {
    // 跨 kind 冲突：非空 folderId，或任一非空 resource 顶层身份字段，一律拒绝。
    if (nonEmptyIdentity(hit.folderId) || hasResourceIdentityField(hit)) return null
    const groupId = hit.groupId
    const pageId = hit.pageId
    if (!nonEmptyIdentity(groupId) || !nonEmptyIdentity(pageId)) return null
    return { kind: 'mediaGroup', groupId: groupId.trim(), pageId: pageId.trim() }
  }

  return null
}

export default {
  name: 'HomeView',
  components: {
    HomeRecentStrip,
    HomeContinueSection,
    HomeFavoriteGrid,
    HomePackageCard,
    HomeCategoryEntries,
    RecommendationSection,
    HomeWorkspaceShell,
    HomeSearchBar,
    HomeTypeChips,
    AppStateBlock,
    AppIcon
  },
  setup() {
    // 首页推荐上下文 { kind: 'home' }，limit 6（设计报告 §2）
    const recommendations = useRecommendations({
      context: { kind: 'home' },
      limit: 6
    })
    // H1：首页工作区右栏开关唯一所有者 useWorkspacePanels（页面级，PLAN-041 §4.1）。
    // 无 #left 插槽 → leftOpen 恒 false 且不渲染左面板；rightOpen 初值 false（右栏收起）。
    const workspacePanels = useWorkspacePanels({ leftOpen: false, rightOpen: false })
    // 第23阶段 23A-10：当前选中实体的唯一所有者是 HomeView 经 useDetailPanelState 注入的控制器，
    // 身份与请求代次由 useHomeSelection 唯一维护。R-2：show 先写选中项再置 isOpen，状态提交完成后才经 onOpened 打开右栏。
    const homeSelection = useHomeSelection()
    const detailPanel = useDetailPanelState<HomeSelectionItem>({
      onOpened: () => { workspacePanels.setRightOpen(true) },
    })
    // 第23阶段 23A-05：最近浏览数据组合（活动定序 + 真实水合 + 请求代次/卸载门禁）。
    // 本组合自注册组件作用域卸载门禁；mounted 中调用 recentLoad() 发起首轮加载。
    const recentEntries = useHomeRecentEntries()
    // 第23阶段 23A-06：继续阅读与最近播放数据组合（两个独立分区，各自请求代次/卸载门禁）。
    // 本组合自注册组件作用域卸载门禁；mounted 中调用 continueLoad() 同时发起两个分区首轮加载。
    const continueEntries = useHomeContinueEntries()
    // 第23阶段 23A-08：首页资源包预览（真实媒体组；独立请求代次/卸载门禁；mounted 中发起首轮加载）。
    const packagePreview = useHomePackagePreview()
    // 第23阶段 23A-09：首页主要分类入口（真实 categoryList + categoryResourceCounts；独立请求代次/卸载门禁）。
    const categoryEntries = useHomeCategoryEntries()
    return {
      recommendations,
      workspacePanels,
      workspaceRightOpen: workspacePanels.rightOpen,
      homeSelection,
      detailPanel,
      homeSearchMaxLength: HOME_SEARCH_KEYWORD_MAX_CODE_UNITS,
      recentEntries: recentEntries.entries,
      recentLoading: recentEntries.loading,
      recentError: recentEntries.error,
      recentLoad: recentEntries.load,
      readingEntries: continueEntries.continueReading.entries,
      readingLoading: continueEntries.continueReading.loading,
      readingError: continueEntries.continueReading.error,
      playEntries: continueEntries.recentPlay.entries,
      playLoading: continueEntries.recentPlay.loading,
      playError: continueEntries.recentPlay.error,
      continueLoad: continueEntries.load,
      continueLoadReading: continueEntries.continueReading.load,
      continueLoadPlay: continueEntries.recentPlay.load,
      packagePackages: packagePreview.packages,
      packageLoading: packagePreview.loading,
      packageStatus: packagePreview.status,
      packageErrorCode: packagePreview.errorCode,
      packageFailedPageIds: packagePreview.failedPageIds,
      packageLoad: packagePreview.load,
      packageRetry: packagePreview.retry,
      categoryEntries: categoryEntries.entries,
      categoryStatus: categoryEntries.status,
      categoryLoading: categoryEntries.loading,
      categoryErrorCode: categoryEntries.errorCode,
      categoryCountsUnknown: categoryEntries.countsUnknown,
      categoryLoad: categoryEntries.load,
      categoryRetry: categoryEntries.retry
    }
  },
  data() {
    return {
      searchHint: '',
      // 第23阶段 23A-05：最近浏览选中项身份键（只驱动描边与 select 契约；右栏接线在 23A-10）
      selectedRecentKey: '',
      // 第23阶段 23A-06：继续阅读/最近播放选中项身份键（只驱动描边与 select 契约；右栏接线在 23A-10）
      selectedReadingKey: '',
      selectedPlayKey: '',
      // 第23阶段 23A-07：首页收藏卡选中项身份键（只驱动描边与 select 契约；右栏接线在 23A-10）
      selectedFavoriteKey: '',
      // 第23阶段 23A-08：首页资源包卡选中项身份键（只驱动描边与 select/expand 契约；右栏接线在 23A-10）
      selectedPackageKey: '',
      // 第23阶段 23A-03：首页局部类型过滤（默认“全部”）。只存内存、不改 URL、
      // 不写资源页筛选状态；刷新后回到“全部”。后续陈列区域消费该值做纯客户端过滤。
      homeTypeSelection: HOME_TYPE_ALL_ID
    }
  },
  computed: {
    /**
     * 第23阶段 23A-05：最近浏览条目的局部类型过滤（纯客户端，不发起新请求、不改 URL）。
     * 规范身份映射以 homeTypeChips.ts 为唯一事实来源；“更多”不参与过滤，“混合包”不伪造资源类型。
     */
    visibleRecentEntries(): HomeRecentEntry[] {
      const chip = findHomeTypeChip(this.homeTypeSelection)
      if (!chip || chip.id === HOME_TYPE_ALL_ID) {
        return this.recentEntries
      }
      if (chip.kind !== 'resourceTypes' || chip.resourceTypes.length === 0) {
        return []
      }
      return this.recentEntries.filter((entry: HomeRecentEntry) =>
        chip.resourceTypes.includes(entry.canonicalType),
      )
    },
    /** 是否存在局部类型过滤（决定过滤命中 0 条时的区域级空状态与清除动作）。 */
    hasRecentTypeFilter(): boolean {
      const chip = findHomeTypeChip(this.homeTypeSelection)
      return chip !== null && chip.id !== HOME_TYPE_ALL_ID
    },
    /**
     * 第23阶段 23A-08：资源包分区是否渲染。
     * ready + 空结果（全部候选页成功但均无资源包）时不渲染任何假卡/占位；
     * loading / error / partial / 有资源包时渲染。
     */
    showPackageSection(): boolean {
      if (this.packageLoading) return true
      if (this.packageStatus === 'error') return true
      if (this.packageStatus === 'partial') return true
      return this.packageStatus === 'ready' && this.packagePackages.length > 0
    },
  },
  created() {
    // 第23阶段 23A-02：首页搜索入口——关键词清洗 + 规范搜索路由 + 导航失败处理的唯一实现。
    // 用 this.$router（Options API 既有风格）而非 useRouter()，避免无 router 环境产生 inject 警告。
    this.homeSearch = useHomeSearchNavigation(this.$router)
  },
  methods: {
    navigateTo(viewId: string) {
      this.$router.push({ name: viewId }).catch(err => {
        if (err.name !== 'NavigationDuplicated') {
          console.error('导航失败:', err)
        }
      })
    },
    navigateToRecent() {
      // 导航到最近浏览页面
      this.navigateTo('recent')
    },
    /**
     * 第23阶段 23A-02：首页搜索入口提交。
     * 只负责构造规范搜索路由（useHomeSearchNavigation），真正搜索由 SearchView 监听 route.query 后执行；
     * 不直接执行 IPC、不导入 useGlobalSearch、不复制 SearchView 的查询/筛选/分页/结果状态。
     */
    async handleSearchSubmit(raw: string) {
      const outcome = await this.homeSearch.submitKeyword(raw)
      if (outcome.status === 'empty') {
        // trim 后为空：不导航、不产生空 query、不提示错误；输入框保持/恢复焦点
        this.searchHint = ''
        this.focusHomeSearch()
        return
      }
      if (outcome.status === 'failed') {
        // 导航拒绝：保留输入、停留当前首页、不回退 home；显示受控失败提示并恢复焦点
        this.searchHint = this.$t('home.searchNavigationFailed')
        this.focusHomeSearch()
        return
      }
      // navigated / duplicated：重复导航静默处理；不重复触发搜索执行链
      this.searchHint = outcome.truncated ? this.$t('home.searchLengthLimit') : ''
    },
    /**
     * 第23阶段 23A-03：首页类型导航——更新首页局部类型过滤。
     * 只改内存状态：不改 URL、不发起查询、不写资源页筛选状态、不进入搜索 query；
     * “全部”(HOME_TYPE_ALL_ID) 是默认选中项，选择它即清除局部过滤。
     */
    handleHomeTypeSelect(id: string) {
      this.homeTypeSelection = id
    },
    /**
     * 第23阶段 23A-03：空结果契约——清除局部类型过滤回到“全部”。
     * 局部过滤命中 0 条时，未来对应陈列区域显示“该类型暂无资源”区域级空状态，
     * 并通过本动作暴露清除过滤入口；不得静默回退“全部”。
     */
    clearHomeTypeFilter() {
      this.homeTypeSelection = HOME_TYPE_ALL_ID
    },
    /**
     * 第23阶段 23A-03：进入全库搜索——只经 buildSearchLocation 构造规范搜索路由。
     * 禁止手写搜索路由或手写 query 序列化；本方法只负责导航，实际搜索仍由 SearchView 执行。
     */
    async handleHomeTypeSearchRequest(types: readonly string[]) {
      const location = buildSearchLocation({ resourceTypes: [...types] })
      try {
        await this.$router.push(location)
      } catch (err) {
        if (err.name !== 'NavigationDuplicated') {
          console.warn('[home-type-chips] 搜索路由导航失败:', err)
        }
      }
    },
    focusHomeSearch() {
      const bar = this.$refs.searchBarRef
      if (bar && typeof bar.focusInput === 'function') {
        bar.focusInput()
      }
    },
    /**
     * 第23阶段 23A-10：把资源实体选择接入统一选链。
     * 先记录选中身份与请求代次（useHomeSelection.select），再调用 useDetailPanelState.show(item)（先选后开）。
     * R-7：重复选择同一实体幂等——不重复读取代次、不重复 show、不触发任何副作用。
     */
    /**
     * 第23阶段 23A-10 / ACCEPT-068：统一选链提交（fail-closed）。
     * reference 为 null（身份字段缺失/为空/冲突）或 select 返回 valid=false（非法身份）时，
     * 不打开右栏、不导航、不记录、不伪造 ID。仅当发生真实选择改变（changed=true）才 show(item)。
     * R-2：只经 useDetailPanelState.show(item)——其内部先写 selectedItem 再置 isOpen，
     * 状态提交完成后才触发 onOpened → setRightOpen(true)。禁止在点击处理器里先开右栏。
     */
    commitSelection(item: HomeSelectionItem, reference: HomeSelectionReference | null) {
      if (reference === null) return
      const outcome = this.homeSelection.select(reference)
      if (!outcome.valid) return
      if (!outcome.changed) return
      this.detailPanel.show(item)
    },
    /** 资源条目（最近浏览/收藏/继续阅读/最近播放）→ resource 身份 → 统一选链。 */
    selectResource(item: HomeResourceEntryItem) {
      const reference: HomeSelectionReference = {
        kind: 'resource',
        reference: { resourceId: item.resourceId, resourceType: item.canonicalType, pageId: item.pageId },
      }
      this.commitSelection(item, reference)
    },
    /**
     * 第23阶段 23A-10：唯一关闭入口（R-3/R-4）。语义顺序固定：
     * 1) setRightOpen(false)；2) useDetailPanelState.close()；3) 使尚未完成的选择请求失效（useHomeSelection.invalidate）。
     * 右栏内部关闭按钮 / update:rightOpen=false / ESC / 遮罩全部走本函数，禁止复制第二套关闭顺序。
     */
    closeHomeContext() {
      this.workspacePanels.setRightOpen(false)
      this.detailPanel.close()
      this.homeSelection.invalidate()
    },
    /**
     * 第23阶段 23A-10：右栏 update:rightOpen 事件入口。
     * 关闭（false）一律走 closeHomeContext()（先关右栏、再关详情、最后作废选择）；
     * 手动显示（true）只置 setRightOpen(true)（无选择时右栏呈现稳定引导态，不建立选择状态）。
     */
    handleWorkspaceRightUpdate(open: boolean) {
      if (open) {
        this.workspacePanels.setRightOpen(true)
      } else {
        this.closeHomeContext()
      }
    },
    /**
     * 第23阶段 23A-05：最近浏览项单击——记录选中身份键并接入统一选链，
     * 不启动/不播放/不打开/不写活动/不保存数据库；右栏业务接线见 23A-10。
     */
    handleRecentSelect(entry: HomeRecentEntry) {
      this.selectedRecentKey = entry.key
      this.selectResource(entry)
    },
    /** 第23阶段 23A-05：错误态重试——真实重新发起活动查询与水合请求（新代次）。 */
    handleRecentRetry() {
      this.recentLoad()
    },
    /**
     * 第23阶段 23A-07：收藏卡单击——只记录选中身份键并驱动描边，
     * 只发出选择契约，不启动/不播放/不打开/不写活动/不保存数据库（选链接线见 23A-10）。
     */
    handleFavoriteSelect(entry: HomeFavoriteEntry) {
      this.selectedFavoriteKey = entry.key
      this.selectResource(entry)
    },
    /**
     * 第23阶段 23A-07：收藏卡“更多”按钮——本轮仅接收事件，不设计具体菜单操作；
     * 具体接线留待后续阶段。
     */
    handleFavoriteMore() {
      // 预留：更多菜单操作在后续阶段接线。
    },
    /**
     * 第23阶段 23A-08：资源包卡单击——只记录选中身份键并驱动描边，
     * 发出选择/展开契约；不启动/不播放/不打开成员/不写活动/不保存数据库；
     * 右栏业务接线在 23A-10 之后生效。
     */
    handlePackageSelect(pkg: HomePackagePreview) {
      this.selectedPackageKey = pkg.key
      // ACCEPT-068 P1-1：资源包（mediaGroup 身份）进入统一选链并驱动右栏引导态。
      this.commitSelection(pkg, { kind: 'mediaGroup', groupId: pkg.groupId, pageId: pkg.pageId })
    },
    /**
     * 第23阶段 23A-08：“查看全部 N 项资源”——本轮仅上抛事件，不导航、不打开、不播放；
     * 具体资源包详情入口留待后续阶段接线。
     */
    handlePackageViewAll(pkg: HomePackagePreview) {
      this.selectedPackageKey = pkg.key
    },
    /** 第23阶段 23A-08：资源包错误态/部分失败重试——真实重新发起请求（新代次，只重试失败页）。 */
    handlePackageRetry() {
      this.packageRetry()
    },
    /**
     * 第23阶段 23A-09：主要分类入口点击——只负责导航。
     * 无条件经既有 buildCategoryLocation(id) 构造规范路由（系统 → {name:pageId}，custom-* →
     * category-detail，非法/无法识别 → category-center 防御回退），再把返回值交给 Vue Router。
     * 禁止手写路由名称或复制判断逻辑；不启动/不播放/不打开资源/不写活动/不写数据库。
     */
    handleCategorySelect(entry: HomeCategoryEntry) {
      const location = buildCategoryLocation(entry.id)
      this.$router.push(location).catch((err: unknown) => {
        if (err instanceof Error && err.name !== 'NavigationDuplicated') {
          console.warn('[home-category-entries] 分类导航失败:', err)
        }
      })
    },
    /** 第23阶段 23A-09：分类入口错误态/计数缺失重试——真实重新发起分类与计数加载（新代次）。 */
    handleCategoryRetry() {
      this.categoryRetry()
    },
    /**
     * 第23阶段 23A-06：继续阅读/最近播放项单击——只记录选中身份键并驱动描边，
     * 只发出选择契约，不启动/不播放/不打开/不写活动/不保存数据库；
     * 选链接线见 23A-10。
     */
    handleContinueSectionSelect(entry: HomeContinueReadingEntry | HomeRecentPlayEntry) {
      if (entry.kind === 'continueReading') {
        this.selectedReadingKey = entry.key
      } else {
        this.selectedPlayKey = entry.key
      }
      this.selectResource(entry)
    },
    /** 第23阶段 23A-06：继续阅读错误态重试——真实重新调用 sqliteGetPageData('novels')（新代次）。 */
    handleContinueReadingRetry() {
      this.continueLoadReading()
    },
    /** 第23阶段 23A-06：最近播放错误态重试——真实重新调用 activityQuery 与页面读取（新代次）。 */
    handleRecentPlayRetry() {
      this.continueLoadPlay()
    },
    /** 第23阶段 23A-06：查看全部小说——进入既有小说资源页路由（不新增页面、不手写路由）。 */
    navigateToNovels() {
      this.navigateTo('novels')
    },
    // 第21阶段 Round 3：首页批量导入快捷入口——打开全局 BatchImportDialog
    openBatchImport() {
      window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    },
    /**
     * 推荐命中进入统一选择链并打开右栏引导态，不再执行旧页面导航。
     */
    handleRecommendationSelect(hit: RecommendationHit) {
      // ACCEPT-068 P1-2：合法推荐命中进入统一选链（打开右栏引导态），不再执行旧页面导航；
      // 非法/冲突命中 fail-closed（recommendationHitReference 返回 null，不打开右栏、不导航）。
      this.commitSelection(hit, recommendationHitReference(hit))
    },
    handleRecommendationDismiss(entityKey: string) {
      handleFeedbackDismiss(entityKey, () => this.recommendations.refresh())
    },
    handleRecommendationReduceTag(tag: string) {
      handleFeedbackReduceTag(tag, () => this.recommendations.refresh())
    },
    handleRecommendationClearFeedback() {
      handleFeedbackClear(() => this.recommendations.refresh())
    },
  },
  async mounted() {
    // 推荐区触发时机：mounted() + 手动刷新按钮（设计报告 §2）
    this.recommendations.refresh()
    // 第23阶段 23A-05：最近浏览首轮加载（活动查询 + 真实水合；请求代次/卸载门禁由组合持有）
    this.recentLoad()
    // 第23阶段 23A-06：继续阅读与最近播放首轮加载（两个独立分区，各自请求代次/卸载门禁）
    this.continueLoad()
    // 第23阶段 23A-08：资源包预览首轮加载（独立请求代次/卸载门禁）
    this.packageLoad()
    // 第23阶段 23A-09：主要分类入口首轮加载（真实 categoryList + categoryResourceCounts）
    this.categoryLoad()
  },
  beforeUnmount() {
    // R-6：唯一选中状态所有者卸载时 dispose；卸载后迟到回调零写入、零保存、零通知、不再开右栏。
    this.homeSelection.dispose()
    this.detailPanel.dispose()
  },
}
</script>

<style scoped>
.home-view {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* H1：中央内容区滚动由 AdaptiveWorkspaceShell__main 承担；这里只保留内边距 */
.home-content {
  padding: var(--spacing-2xl);
}

/* 第21阶段 Round 3：批量导入快捷入口卡片（Round 4A 令牌化） */
.batch-import-card {
  margin-bottom: var(--spacing-xl);
  background: var(--bg-card);
  border-radius: var(--radius-lg);
  padding: var(--spacing-lg) var(--spacing-xl);
  box-shadow: var(--shadow-sm);
  cursor: pointer;
  transition: box-shadow var(--duration-base) var(--ease-out), transform var(--duration-base) var(--ease-out);
  border-left: 4px solid var(--color-primary);
}

.batch-import-card:hover {
  box-shadow: var(--shadow-md);
  transform: translateY(-1px);
}

.batch-import-card:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.batch-import-card-content {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  min-width: 0;
}

.batch-import-card-icon {
  width: 40px;
  height: 40px;
  border-radius: var(--radius-lg);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.batch-import-card-arrow {
  margin-left: auto;
  flex-shrink: 0;
  color: var(--text-tertiary);
}

.batch-import-card-text {
  min-width: 0;
}

.batch-import-card-text h3 {
  margin: 0 0 0.25rem 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.batch-import-card-text p {
  margin: 0;
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

/* 最近浏览区域 */
.recent-section {
  margin-bottom: var(--spacing-3xl);
  background: var(--bg-card);
  border-radius: var(--radius-lg);
  padding: var(--spacing-xl);
  box-shadow: var(--shadow-sm);
}

.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
  margin-bottom: var(--spacing-lg);
}

.section-title {
  font-size: var(--font-size-2xl);
  font-weight: var(--font-weight-semibold);
  margin: 0;
  color: var(--text-primary);
}

.view-more-link {
  color: var(--text-secondary);
  text-decoration: none;
  font-size: var(--font-size-sm);
  transition: color var(--duration-fast) var(--ease-out);
}

.view-more-link:hover {
  color: var(--color-primary);
}

/* 第23阶段 23A-08：资源包预览分区（中等层级面板；一级大卡 vs 普通卡尺寸差由 HomePackageCard 保证） */
.home-package-section {
  margin-bottom: var(--spacing-3xl);
  padding: var(--spacing-xl);
  background: var(--bg-card);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.home-package-section__title {
  margin: 0 0 var(--spacing-lg) 0;
  font-size: var(--font-size-2xl);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
}

/* 部分加载失败提示条：保留成功结果 + 可重试；可访问语义 role="status" */
.home-package-section__notice {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-md);
  padding: var(--spacing-sm) var(--spacing-md);
  border-radius: var(--radius-md);
  background: var(--status-warning-soft);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.home-package-section__notice-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.home-package-section__notice-retry {
  flex: 0 0 auto;
  padding: 2px var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.home-package-section__notice-retry:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.home-package-section__notice-retry:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* 资源包卡网格：默认自适应；宽屏 ≥1440 两列（保留大卡身份，不退化为普通卡同尺寸）。 */
.home-package-section__items {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: var(--spacing-md);
  min-width: 0;
}

@media (min-width: 1101px) and (max-width: 1439px) {
  .home-package-section__items {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--spacing-sm);
  }
}

@media (max-width: 800px) {
  .home-package-section {
    padding: var(--spacing-lg);
  }
  .home-package-section__items {
    grid-template-columns: 1fr;
    gap: var(--spacing-sm);
  }
}

@media (max-width: 768px) {
  .home-content {
    padding: var(--spacing-md);
  }
}
</style>