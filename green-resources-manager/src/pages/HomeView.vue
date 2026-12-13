<template>
  <div class="home-view">
    <!-- H1：首页工作区外壳（三栏骨架：无 #left；右栏初始收起 + 引导态；开关只由 useWorkspacePanels 管理） -->
    <HomeWorkspaceShell
      :right-open="workspaceRightOpen"
      :layout-pressure="workspacePanels.layoutPressure.value"
      @update:host-width="workspacePanels.setHostWidth($event)"
      @viewport-mode="workspacePanels.setViewportMode($event)"
      @update:right-open="handleWorkspaceRightUpdate"
      @close="closeHomeContext"
    >
      <template #header-actions>
        <button
          type="button"
          class="grm-desktop-home-import-card batch-import-card"
          :aria-label="$t('home.batchImport')"
          :title="$t('home.batchImportDescription')"
          @click="openBatchImport"
        >
          <span class="batch-import-card-icon"><AppIcon name="import" decorative size="20" /></span>
          <span>{{ $t('home.batchImport') }}</span>
        </button>
      </template>
      <template #main>
        <div class="home-content">
      <!-- 第23阶段 23A-02：首页搜索入口（只构造规范搜索路由，真正搜索由 SearchView 执行） -->
      <div class="home-search-type-surface" data-testid="home-search-type-surface" data-reading-surface="module">
        <CharacterThemeScene
          v-if="characterScene.pack && !disguiseMode"
          class="home-character-art"
          :theme="characterScene.pack"
          :scheme="characterScene.mode"
          variant="hero"
        />
        <div class="home-search-type-controls">
          <h1 v-if="characterScene.pack && !disguiseMode" class="home-character-title">
            {{ $t(`settings.theme.${characterScene.pack}`) }}
          </h1>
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
        </div>
      </div>

      <div class="grm-desktop-home-recent-section recent-section" data-reading-surface="module">
        <div class="grm-desktop-home-section-header section-header">
          <h2 class="grm-desktop-home-section-title section-title"><span class="home-scene-readable-text">{{ $t('home.recentBrowsing') }}</span></h2>
          <a
            href="#"
            class="grm-desktop-home-view-more view-more-link"
            @click.prevent="navigateToRecent"
          >{{ $t('home.viewAll') }}</a>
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
      <div class="home-gallery" :class="{ 'home-gallery--with-packages': showPackageSection }">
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
        data-reading-surface="module"
      >
        <div class="grm-desktop-home-section-header home-package-section__header">
          <h2 class="home-package-section__title"><span class="home-scene-readable-text">{{ $t('home.packagePreview') }}</span></h2>
          <a
            href="#"
            class="grm-desktop-home-view-more view-more-link"
            data-testid="home-package-view-all"
            @click.prevent="navigateToCollections"
          >{{ $t('home.viewAll') }}</a>
        </div>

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

      </div>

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

      <!-- 推荐区：真实 recommendationQuery 引擎（Phase 19 Round 1），作为首页次级收尾内容。 -->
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
      </div>
      </template>

      <!-- 第23阶段 23A-11：首页右栏基础资源详情。
           kind=resource → 填充既有 #right-content 插槽为只读详情；
           未选中 / folder / mediaGroup → 不提供该插槽内容，HomeWorkspaceShell 保留低干扰引导态。
           详情组件不写库、不记录活动、不启动/播放/终止/删除、不做右栏相似推荐或文件夹/资源组成员。 -->
      <template v-if="homeContextDetail" #right-content>
        <HomeResourceContextContent
          :detail="homeContextDetail"
          @tag="handleHomeContextTagClick"
          @more="handleHomeContextMore"
          @group-member-select="handleGroupMemberSelect"
          @folder-open="handleFolderOpen"
          @recommendation-select="handleRecommendationSelect"
        />
      </template>
    </HomeWorkspaceShell>
  </div>
</template>

<script lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import CharacterThemeScene from '../components/home/CharacterThemeScene.vue'
import { useCharacterSceneContext } from '../composables/useAppearance'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import { useRouter } from 'vue-router'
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
import { useWorkspaceStartRouteNavigation } from '../composables/useWorkspaceStartNavigation'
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
import { createResourceReference, normalizeResourceType } from '../utils/resourceReference'
import type { ResourceReference } from '../types/resourceReference'
import { navigateToFacet } from '../utils/facetRoute'
import { buildTagSearchLocation } from '../utils/tagQueryRoute'
import { isFavoritableResourceType } from '../utils/favoriteStatus'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { HOME_TYPE_CHIPS } from '../config/homeTypeChips'
import type { IconKey } from '../utils/iconRegistry'
import HomeResourceContextContent from '../components/home/HomeResourceContextContent.vue'
import type { HomeResourceContextDetail } from '../components/home/HomeResourceContextContent.vue'
import type { HomeContextFolderCrumb } from '../composables/useHomeContextFolder'
import type { HomeGroupMemberSelection } from '../composables/useHomeContextGroup'
import type { HomeAvailabilityStatus } from '../components/home/HomeAvailabilityBadge.vue'
import type { StorageBinding } from '../types/storageBinding'
import type { ResourceAvailabilityProbeInput } from '../types/resourceAvailability'
import { emitRendererEvent } from '../services/rendererEventBus'

/** 首页经统一选链打开右栏的“资源实体”（全部为真实组合导出的类型，非虚构 interface）。 */
type HomeResourceEntryItem = HomeRecentEntry | HomeFavoriteEntry | HomeContinueReadingEntry | HomeRecentPlayEntry

/**
 * 首页可经统一选链打开右栏的实体对象：
 * 资源条目（最近浏览/收藏/继续阅读/最近播放/资源包/推荐命中）。
 * 资源包（HomePackagePreview）与推荐命中（RecommendationHit）来自真实事件载荷。
 */
type HomeSelectionItem = HomeResourceEntryItem | HomePackagePreview | RecommendationHit | HomeGroupMemberSelection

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

/**
 * 第23阶段 23A-11｜首页右栏基础资源详情 — 归一化辅助（只读，零写库/零活动/零启动/零删除）。
 *
 * 真实字段来源（只消费 HomeView 当前已选中的真实 resource 数据与规范 ResourceReference）：
 * - 规范身份：reference.resourceType / reference.resourceId / reference.pageId（权威，已规范化）。
 * - 名称：真实 resource 行 name 字段（favorite 携带真实资源对象；recent/continue/play/推荐命中的 name 为真实展示名）。
 * - 封面：真实资源 cover 候选字段序列（favorite 用 resource 对象；recent/continue/play 用已派生 cover；推荐命中用 resourcePayload）。
 * - 类型·平台：类型经 homeTypeChips 唯一映射（标签键 + 受信图标）；平台 = 真实格式（resourcePath 扩展名派生），不伪造 PC/1080P。
 * - 评分：真实资源 rating 字段（{ResourceField<number>} 兼容裸值与 {value} 形态），非有限正数 → null。
 * - Tag：真实资源 tags 字段（string[]）；空白 Tag 此处净化；无 Tag → []。
 * - 收藏：真实资源 isFavorite 字段（只读展示 + favoriteService 切换）。
 * 缺失字段一律返回稳定占位/空，绝不猜造；不根据名称/数组位置/entityKey 伪造资源身份。
 *
 * 类型边界：只用结构读取（ResourceField 兼容）、真实导出类型与 homeTypeChips 单一映射事实来源；
 * 不使用宽泛类型断言或显式类型抑制指令。
 */

/** 真实资源字段的只读结构读取面（运行时是真实资源实例；字段面为最小所需，绝不新造 interface）。 */
interface ContextSourceResource {
  readonly id?: unknown
  readonly resourceType?: unknown
  readonly name?: unknown
  readonly resourcePath?: unknown
  readonly coverPath?: unknown
  readonly cover?: unknown
  readonly thumbnail?: unknown
  readonly coverImage?: unknown
  readonly image?: unknown
  readonly favicon?: unknown
  readonly icon?: unknown
  readonly isFavorite?: unknown
  readonly rating?: unknown
  readonly tags?: unknown
  readonly parentFolderId?: unknown
  /** 真实 StorageBinding 持久化字段（运行时是真实资源实例字段；最小结构读取，验证后使用）。 */
  readonly storageBinding?: unknown
}

/** 真实名称（'name' in item 窄化到携带 name 的 union 成员；缺失 → ''）。 */
function contextName(item: HomeSelectionItem): string {
  if (!('name' in item)) return ''
  return item.name
}

/** 真实封面（'cover' in item 窄化到携带 cover 的 union 成员；缺失 → ''）。 */
function contextCover(item: HomeSelectionItem): string {
  if (!('cover' in item)) return ''
  return item.cover
}

/** 真实格式（'format' in item 窄化到携带 format 的 union 成员；缺失 → ''）。 */
function contextFormat(item: HomeSelectionItem): string {
  if (!('format' in item)) return ''
  return item.format
}

/** 读取真实资源字段（兼容 ResourceField {value} 与裸值；BaseResources.extractPrimitiveValue 处理）。 */
function readContextField(resource: ContextSourceResource | null, key: keyof ContextSourceResource): unknown {
  if (resource === null) return undefined
  return BaseResources.extractPrimitiveValue(resource[key])
}

/** 读取字符串字段（非字符串/缺失 → ''）。 */
function readContextString(resource: ContextSourceResource | null, key: keyof ContextSourceResource): string {
  const raw = readContextField(resource, key)
  return typeof raw === 'string' ? raw : ''
}

/** 读取真实评分：有限正数为有评分；0/缺失/NaN/Infinity/负数/非数字 → null（不伪造）。 */
function readContextRating(resource: ContextSourceResource | null): number | null {
  const raw = readContextField(resource, 'rating')
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null
}

/** 读取真实 Tag 数组：只保留非空字符串；非数组 → []（不伪造）。 */
function readContextTags(resource: ContextSourceResource | null): readonly string[] {
  const raw = readContextField(resource, 'tags')
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const itemTag of raw) {
    const value = typeof itemTag === 'string' ? itemTag.trim() : ''
    if (!value) continue
    if (seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
}

/** 规范身份 → 类型标签键 + 图标（唯一事实来源 homeTypeChips.ts；防御回退用规范串 + other 图标）。 */
function contextChipMeta(canonicalType: string): { labelKey: string; iconKey: IconKey } {
  for (const chip of HOME_TYPE_CHIPS) {
    if (chip.resourceTypes.includes(canonicalType)) {
      return { labelKey: chip.labelKey, iconKey: chip.iconKey }
    }
  }
  return { labelKey: '', iconKey: 'other' }
}

/** 从真实资源对象构建封面（复用既有候选字段序列；单图资源文件本身即封面）。 */
function deriveContextCover(resource: ContextSourceResource | null, canonicalType: string): string {
  const fields: readonly (keyof ContextSourceResource)[] = [
    'coverPath', 'cover', 'thumbnail', 'coverImage', 'image', 'favicon', 'icon',
  ]
  for (const field of fields) {
    const value = readContextString(resource, field)
    if (value) return value
  }
  if (resource !== null && canonicalType === 'singleImage') {
    return readContextString(resource, 'resourcePath')
  }
  return ''
}

/** 从真实 resourcePath 派生格式（复用已验证的双分隔符 + 转义点号口径）。 */
function deriveContextFormat(resource: ContextSourceResource | null): string {
  const resourcePath = readContextString(resource, 'resourcePath')
  if (!resourcePath) return ''
  const lastSegment = resourcePath.split(/[\\/]/).pop() ?? ''
  const match = /\.([A-Za-z0-9]+)$/.exec(lastSegment)
  return match ? match[1].toUpperCase() : ''
}

/** 从推荐命中 resourcePayload 读取封面候选（Payload 为真实持久化字段；Record 读取不越权）。 */
function deriveRecommendationCover(hit: RecommendationHit): string {
  const payload = hit.resourcePayload
  if (payload === undefined || payload === null) return ''
  for (const key of ['coverPath', 'cover', 'thumbnail'] as const) {
    const raw = BaseResources.extractPrimitiveValue(payload[key])
    if (typeof raw === 'string' && raw) return raw
  }
  return ''
}

/** 从推荐命中 resourcePayload 派生格式（真实资源路径扩展名）。 */
function deriveRecommendationFormat(hit: RecommendationHit): string {
  const payload = hit.resourcePayload
  if (payload === undefined || payload === null) return ''
  const raw = BaseResources.extractPrimitiveValue(payload.resourcePath)
  if (typeof raw !== 'string' || !raw) return ''
  const lastSegment = raw.split(/[\\/]/).pop() ?? ''
  const match = /\.([A-Za-z0-9]+)$/.exec(lastSegment)
  return match ? match[1].toUpperCase() : ''
}

/** 是否推荐 resource 命中（携带真实 name + tags + resourcePayload）。 */
function isRecommendationResourceItem(item: HomeSelectionItem): item is RecommendationHit {
  return 'kind' in item && item.kind === 'resource' && 'resourcePayload' in item
}

/** 从优先携带真实 resource 对象的 union 成员提取 ContextSourceResource（仅 favorite 入口提供）。 */
function contextResourceOf(item: HomeSelectionItem): ContextSourceResource | null {
  if (!('resource' in item)) return null
  const res = item.resource
  if (res === null || res === undefined) return null
  return res
}

/**
 * 第23阶段 23A-12：从选中条目派生真实 parentFolderId（所在文件夹权威输入）。
 * - favorite 入口携带真实资源对象（resource.parentFolderId 真实字段）；
 * - 推荐 resource 命中可从真实持久化 resourcePayload.parentFolderId 或顶层 parentFolderId 读取；
 * - recent/continue/play 入口不携带真实资源对象 → null（无合法父文件夹，不请求）。
 * 空白/非字符串按 null 处理；绝不伪造“根目录”。
 */
function deriveHomeContextParentFolderId(item: HomeSelectionItem): string | null {
  const resource = contextResourceOf(item)
  const fromResource = readContextString(resource, 'parentFolderId')
  if (fromResource) return fromResource
  if (isRecommendationResourceItem(item)) {
    const payload = item.resourcePayload
    if (payload !== undefined && payload !== null) {
      const raw = BaseResources.extractPrimitiveValue(payload.parentFolderId)
      if (typeof raw === 'string' && raw) return raw
    }
    if (typeof item.parentFolderId === 'string' && item.parentFolderId) return item.parentFolderId
  }
  return null
}

/** 从真实资源实例读取真实 resourcePath（结构读取；非字符串/空白 → null）。 */
function readResourcePathValue(resource: ContextSourceResource | null): string | null {
  if (resource === null) return null
  const raw = BaseResources.extractPrimitiveValue(resource.resourcePath)
  return typeof raw === 'string' && raw.trim() !== '' ? raw : null
}

/** 从真实资源实例读取规范 StorageBinding（结构验证；非真实 binding 形状 → null）。 */
function readResourceStorageBinding(resource: ContextSourceResource | null): StorageBinding | null {
  if (resource === null) return null
  const raw = BaseResources.extractPrimitiveValue(resource.storageBinding)
  return isRealStorageBinding(raw) ? raw : null
}

/** 从推荐命中 resourcePayload 读取真实 resourcePath（真实持久化字段）。 */
function readRecommendationPath(item: RecommendationHit): string | null {
  const payload = item.resourcePayload
  if (payload === undefined || payload === null) return null
  const raw = BaseResources.extractPrimitiveValue(payload.resourcePath)
  return typeof raw === 'string' && raw.trim() !== '' ? raw : null
}

/** 从推荐命中 resourcePayload 读取规范 StorageBinding（真实持久化字段；验证后使用）。 */
function readRecommendationStorageBinding(item: RecommendationHit): StorageBinding | null {
  const payload = item.resourcePayload
  if (payload === undefined || payload === null) return null
  const raw = BaseResources.extractPrimitiveValue(payload.storageBinding)
  return isRealStorageBinding(raw) ? raw : null
}

/** 运行时校验真实 StorageBinding 形状（无类型断言；只读关键字段，齐全才视为真 binding）。 */
function isRealStorageBinding(value: unknown): value is StorageBinding {
  if (value === null || typeof value !== 'object') return false
  let version: unknown
  if ('version' in value) version = value.version
  else return false
  let stableId: unknown
  if ('stableId' in value) stableId = value.stableId
  else return false
  let relativePath: unknown
  if ('relativePath' in value) relativePath = value.relativePath
  else return false
  let identitySource: unknown
  if ('identitySource' in value) identitySource = value.identitySource
  else return false
  if (version !== 1) return false
  if (typeof stableId !== 'string' || stableId.trim() === '') return false
  if (typeof relativePath !== 'string') return false
  if (identitySource !== 'volume-guid' && identitySource !== 'volume-serial') return false
  return true
}

/** 推荐命中 availability（四态）→ 统一显示状态（直接消费引擎结果；不扩展成虚假 StorageBinding）。 */
function recommendationAvailabilityStatus(hit: RecommendationHit): HomeAvailabilityStatus {
  if (hit.availability === 'available') return 'available'
  if (hit.availability === 'drive-offline') return 'drive-offline'
  if (hit.availability === 'missing') return 'missing'
  return 'unknown'
}

/**
 * 构造当前选中资源的可用性探测输入（诚实来源，绝不猜造）。
 * - known：仅推荐 resource 命中携带权威 availability；其余 → null。
 * - resourcePath / storageBinding：来自真实选中资源、真实 resourcePayload 或现有资源类实例；
 *   绝不根据名称/位置猜路径、根据 pageId 猜硬盘、创建虚假 StorageBinding。
 * - isWebsite：按规范身份诚实派生，交给服务契约。
 * - 绝不包含探测解析路径。
 */
function buildHomeAvailabilityProbeInput(item: HomeSelectionItem, reference: ResourceReference): ResourceAvailabilityProbeInput {
  const canonicalType = normalizeResourceType(reference.resourceType)
  const resource = contextResourceOf(item)
  let resourcePath: string | null = null
  let storageBinding: StorageBinding | null = null
  if (isRecommendationResourceItem(item)) {
    resourcePath = readRecommendationPath(item)
    storageBinding = readRecommendationStorageBinding(item)
  } else {
    resourcePath = readResourcePathValue(resource)
    storageBinding = readResourceStorageBinding(resource)
  }
  return {
    known: isRecommendationResourceItem(item) ? recommendationAvailabilityStatus(item) : null,
    resourcePath,
    storageBinding,
    isWebsite: canonicalType === 'website',
    identity: reference,
  }
}

/**
 * 从选中的真实资源条目构造右栏基础详情（cast-free 判别读取）。
 * - favorite 入口携带真实资源对象（resource.rating / resource.tags / resource.isFavorite 真实字段）；
 *   recent/continue/play 入口只携带展示字段（名称/封面/格式），不带评分/Tag，因此评分/Tag 为稳定占位。
 * - 推荐命中（resource kind）携带真实 name + tags + resourcePayload（封面/格式来自真实持久化字段），评分禁用。
 * 统一经 ContextSourceResource / homeTypeChips 读取，避免类型逃逸。
 */
function buildHomeResourceContextItem(
  item: HomeSelectionItem,
  reference: ResourceReference,
): HomeResourceContextDetail | null {
  const canonicalType = normalizeResourceType(reference.resourceType)
  if (!canonicalType) return null
  const meta = contextChipMeta(canonicalType)
  const name = contextName(item)
  if (!name) return null

  // 真实资源对象（仅 favorite 入口携带）：作为收藏切换与评分/Tag 读取来源。
  const favResource = contextResourceOf(item)

  let cover = contextCover(item) || deriveContextCover(favResource, canonicalType)
  let format = contextFormat(item) || deriveContextFormat(favResource)
  let rating = readContextRating(favResource)
  let tags = readContextTags(favResource)

  // 推荐命中（resource kind）：真实 name + tags + resourcePayload（封面/格式来自真实持久化字段），评分禁用。
  if (isRecommendationResourceItem(item)) {
    cover = cover || deriveRecommendationCover(item)
    format = format || deriveRecommendationFormat(item)
    tags = readContextTags({ tags: item.tags })
  }

  const favouritable = isFavoritableResourceType(canonicalType)
  const resource = favResource !== null && favouritable ? favResource : null

  return {
    reference,
    name,
    cover,
    typeLabelKey: meta.labelKey,
    iconKey: meta.iconKey,
    format,
    rating,
    tags,
    favoritable: favouritable,
    resource,
    parentFolderId: deriveHomeContextParentFolderId(item),
    availability: buildHomeAvailabilityProbeInput(item, reference),
  }
}

/** 首页右栏当前选中的普通资源详情（未选中/folder/mediaGroup → null，保持低干扰引导态）。 */
function buildHomeResourceContextDetail(
  item: HomeSelectionItem | null,
  reference: ResourceReference | null,
): HomeResourceContextDetail | null {
  if (item === null || reference === null) return null
  return buildHomeResourceContextItem(item, reference)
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
    CharacterThemeScene,
    HomeTypeChips,
    AppStateBlock,
    AppIcon,
    HomeResourceContextContent
  },
  setup() {
    const characterScene = useCharacterSceneContext()
    const disguiseMode = ref(isDisguiseModeEnabled())
    const syncDisguiseMode = () => { disguiseMode.value = isDisguiseModeEnabled() }
    onMounted(() => {
      window.addEventListener('disguise-mode-changed', syncDisguiseMode)
      window.addEventListener('storage', syncDisguiseMode)
    })
    onBeforeUnmount(() => {
      window.removeEventListener('disguise-mode-changed', syncDisguiseMode)
      window.removeEventListener('storage', syncDisguiseMode)
    })
    const workspaceStartRouteNavigation = useWorkspaceStartRouteNavigation(useRouter())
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
    // Round 23C 批 2：首页主要分类入口订阅 categories-changed——其他窗口修改分类后防抖刷新。
    // 幂等订阅：只在挂载时注册一次，卸载时精确注销，重复事件防抖合并为一次 load()；
    // 代次/陈旧响应门禁由 useHomeCategoryEntries 内部持有，卸载后晚到结果不写回；
    // 刷新失败保留上一份成功投影（composable 契约，不切换成空态）。
    let categoryRefreshTimer: ReturnType<typeof setTimeout> | null = null
    let categoryRefreshDisposer: (() => void) | null = null
    let categoryRefreshAlive = true
    const categoryRefreshHandler = () => {
      if (!categoryRefreshAlive) return
      if (categoryRefreshTimer) clearTimeout(categoryRefreshTimer)
      categoryRefreshTimer = setTimeout(() => {
        categoryRefreshTimer = null
        if (!categoryRefreshAlive) return
        categoryEntries.refreshPreservingSnapshot()
      }, 300)
    }
    onMounted(() => {
      const api = window.electronAPI
      if (api && typeof api.onCategoriesChanged === 'function') {
        categoryRefreshDisposer = api.onCategoriesChanged(categoryRefreshHandler)
      }
    })
    onBeforeUnmount(() => {
      categoryRefreshAlive = false
      if (categoryRefreshTimer) clearTimeout(categoryRefreshTimer)
      categoryRefreshTimer = null
      if (categoryRefreshDisposer) {
        try { categoryRefreshDisposer() } catch (_) { /* 忽略 */ }
        categoryRefreshDisposer = null
      }
    })
    return {
      characterScene,
      disguiseMode,
      recommendations,
      workspaceStartRouteNavigation,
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
    /**
     * 第23阶段 23A-11：首页右栏当前选中普通资源详情。
     * - kind=resource（含推荐 resource 命中）→ 归一化只读基础详情；
     * - 未选中 / folder / mediaGroup → null（右栏维持低干扰引导态，等待下一阶段）。
     * 来源：homeSelection.current（权威 identity + 代次）与 detailPanel.selectedItem（真实选中数据）。
     */
    homeContextDetail(): HomeResourceContextDetail | null {
      const sel = this.homeSelection.current.value
      if (sel === null || sel.reference.kind !== 'resource') return null
      const item = this.detailPanel.selectedItem.value
      if (item === null) return null
      return buildHomeResourceContextDetail(item, sel.reference.reference)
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
    navigateToCollections() {
      const capture = this.workspaceStartRouteNavigation.capture()
      void this.workspaceStartRouteNavigation.push({ name: 'collections' }, capture)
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
    /** 首页资源包卡“查看全部 N 项资源”进入对应的完整媒体组详情。 */
    handlePackageViewAll(pkg: HomePackagePreview) {
      this.selectedPackageKey = pkg.key
      const capture = this.workspaceStartRouteNavigation.capture()
      void this.workspaceStartRouteNavigation.push({
        name: 'collections',
        query: { groupId: pkg.groupId, pageId: pkg.pageId },
      }, capture)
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
      emitRendererEvent('home-open-batch-import', undefined)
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
    /**
     * 第23阶段 23A-11：右栏 Tag 点击——走项目既有 Tag 搜索路由构造契约。
     * 只经 buildTagSearchLocation 构造规范搜索路由并交给 Vue Router，不在首页执行全局搜索、
     * 不手写搜索 query；空白/非法 Tag 直接 return 不导航，不清理、不回退、不提示。
     */
    handleHomeContextTagClick(tag: string) {
      const value = typeof tag === 'string' ? tag.trim() : ''
      if (!value) return
      if (navigateToFacet(this.$router, 'tag', value, this.workspaceStartRouteNavigation)) return
      const location = buildTagSearchLocation([value])
      this.$router.push(location).catch((err: unknown) => {
        if (err instanceof Error && err.name !== 'NavigationDuplicated') {
          console.warn('[home-context] Tag 搜索路由导航失败:', err)
        }
      })
    },
    /**
     * 第23阶段 23A-11：右栏“更多”入口外壳。
     * 本轮仅为安全外壳：只接收事件、不设计具体菜单操作、不接线任何启动/终止/删除/截图危险 handler；
     * 具体更多菜单操作留待后续阶段，本阶段不写库、不记录活动、不启动/播放。
     */
    handleHomeContextMore() {
      // 预留：右栏更多菜单操作在后续阶段接线。
    },
    /**
     * 第23阶段 23A-12（ACCEPT-075 返工）：资源包成员点击——只进入首页现有统一选择链。
     * 载荷为真实水合资源选择 payload（规范 reference + 真实 ResourceClass.fromJSON 实例 + 展示字段），
     * 不再根据展示 DTO 猜测资源字段。先更新选择（useHomeSelection.select）再经 useDetailPanelState.show
     * 打开/更新右栏（R-2）；reference 与 resource 的 ID/规范类型一致性已在 composable 层 fail-closed，
     * 不一致成员不会上抛本事件。不启动/不播放/不自动播放/不记录活动/不写资源/不删除文件/不写回探测解析路径。
     */
    handleGroupMemberSelect(selection: HomeGroupMemberSelection) {
      this.commitSelection(selection, {
        kind: 'resource',
        reference: selection.reference,
      })
    },
    /**
     * 第23阶段 23A-12：文件夹路径条目点击——复用项目现有 folder 窗口公开契约
     * electronAPI.openFolderWindow({ folderId })，由主进程守卫；不调用 shell 打开真实路径、
     * 不新增 IPC、不写数据库、不移动资源、不记录活动。
     */
    handleFolderOpen(crumb: HomeContextFolderCrumb) {
      const api = window.electronAPI
      if (!api || typeof api.openFolderWindow !== 'function') return
      api.openFolderWindow({ folderId: crumb.id }).catch((err: unknown) => {
        if (err instanceof Error) {
          console.warn('[home-context] 打开文件夹窗口失败:', err.message)
        }
      })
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

/* 中央内容区滚动由 AdaptiveWorkspaceShell__main 承担；这里只约束首页内容轴。 */
.home-content {
  box-sizing: border-box;
  width: 100%;
  max-width: 1440px;
  container-type: inline-size;
  container-name: home-content;
  min-width: 0;
  margin-inline: auto;
  padding: var(--spacing-lg) clamp(var(--spacing-lg), 2.2vw, var(--spacing-3xl));
}

.home-search-type-surface {
  min-width: 0;
  margin-bottom: var(--spacing-lg);
  padding: var(--spacing-md) var(--spacing-lg);
  border: 1px solid var(--workspace-glass-border, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--workspace-glass-soft, var(--bg-card));
}

.home-character-art,
.home-character-title {
  display: none;
}

/* The hero owns the character artwork while this workspace is visible. */
:root[data-background-source='theme'] .home-view:has(.home-character-art) {
  background: var(--bg-page);
}

:root[data-background-source='theme'] .home-search-type-surface:has(.home-character-art) {
  position: relative;
  display: grid;
  align-items: center;
  min-height: clamp(11.75rem, 29vh, 14.5rem);
  background: var(--bg-card);
}

:root[data-background-source='theme'] .home-character-art {
  display: block;
  position: absolute;
  inset: 0 0 0 auto;
  width: min(48%, 35rem);
  border-radius: inherit;
}

.home-search-type-controls {
  position: relative;
  min-width: 0;
}

:root[data-background-source='theme'] .home-search-type-surface:has(.home-character-art) .home-search-type-controls {
  width: 59%;
}

:root[data-background-source='theme'] .home-character-title {
  display: block;
  width: fit-content;
  max-width: 100%;
  margin: 0 0 var(--spacing-sm);
  color: var(--text-primary);
  font-family: var(--font-family-display, var(--font-family-base));
  font-size: var(--font-size-xl, 1.25rem);
  overflow-wrap: anywhere;
}

@media (max-height: 740px) {
  :root[data-background-source='theme'] .home-search-type-surface:has(.home-character-art) {
    min-height: 10rem;
  }
}

@container home-content (max-width: 39rem) {
  :root[data-background-source='theme'] .home-search-type-surface:has(.home-character-art) .home-search-type-controls {
    width: 100%;
  }

  :root[data-background-source='theme'] .home-character-title {
    max-width: 56%;
    min-height: 2.5rem;
  }

  :root[data-background-source='theme'] .home-character-art {
    width: 47%;
    bottom: auto;
    height: 4.25rem;
  }
}

/* The frosted reading surface paints its menu as part of the same layer. */
.home-search-type-surface:has(.home-type-chips__overflow-menu) {
  position: relative;
  z-index: 1;
}

/* A small header action leaves the gallery as the primary content. */
.grm-desktop-home-import-card {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm);
  min-height: 44px;
  padding: var(--spacing-sm) var(--spacing-lg);
  border: 1px solid var(--workspace-glass-border, var(--border-color));
  border-radius: var(--radius-full, 999px);
  background: var(--workspace-glass-soft, var(--bg-card));
  color: var(--color-primary);
  font: inherit;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  box-shadow: var(--shadow-sm);
  cursor: pointer;
}
.grm-desktop-home-import-card:hover {
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
}
.grm-desktop-home-import-card:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* Container queries respond to the actual center column, including an open detail panel. */
.home-gallery {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: var(--spacing-lg);
  margin-bottom: var(--spacing-xl);
}
.home-gallery :deep(.home-favorite-grid),
.home-gallery .home-package-section {
  margin-bottom: 0;
}
@container home-content (min-width: 800px) {
  .home-gallery--with-packages {
    grid-template-columns: minmax(0, 1fr) minmax(230px, 28%);
  }
  .home-gallery--with-packages .home-package-section__items {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* 最近浏览区域：面板负责分组，条目本身仍由 HomeRecentStrip 横向滚动。 */
.grm-desktop-home-recent-section {
  margin-bottom: var(--spacing-xl);
  padding: var(--spacing-md) var(--spacing-lg);
  border: 1px solid var(--workspace-glass-border, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--workspace-glass-soft, var(--bg-card));
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

/* The recent rail stays compact even before any activity exists. Keep the shared
   status/retry component and trusted theme illustration, only change its layout. */
.recent-section :deep(.app-state-block:not(.app-state-block--empty)) {
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: wrap;
  min-height: 76px;
  padding: var(--spacing-sm);
  gap: var(--spacing-md);
}
.home-content :is(.recent-section, .home-gallery) :deep(.app-state-block--empty) {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr);
  grid-template-areas: 'visual title' 'visual detail';
  align-content: center;
  align-items: center;
  min-height: 64px;
  gap: 0 var(--spacing-md);
  padding: var(--spacing-xs) 0;
  text-align: start;
}

.home-content :is(.recent-section, .home-gallery) :deep(.app-state-block--empty :is(.app-state-block__illustration, .app-state-block__icon)) {
  grid-area: visual;
  justify-self: center;
}

.home-content :is(.recent-section, .home-gallery) :deep(.app-state-block--empty .app-state-block__illustration) {
  width: 48px;
  height: 48px;
  max-width: 100%;
  object-fit: contain;
}

.home-content :is(.recent-section, .home-gallery) :deep(.app-state-block--empty .app-state-block__title),
.recent-section :deep(.app-state-block__title) {
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
}

.home-content :is(.recent-section, .home-gallery) :deep(.app-state-block--empty .app-state-block__title) {
  grid-area: title;
}

.home-content :is(.recent-section, .home-gallery) :deep(.app-state-block--empty .app-state-block__desc) {
  grid-area: detail;
}

.home-content :is(.recent-section, .home-gallery) :deep(.app-state-block--empty .app-state-block__action) {
  grid-area: detail;
  justify-self: start;
}

.home-content :is(.recent-section, .home-gallery) :deep(.app-state-block--empty .app-state-block__action),
.recent-section :deep(.app-state-block__action) {
  margin-top: 0;
  min-height: 44px;
}

@container home-content (min-width: 42rem) {
  .home-content :is(.recent-section, .home-gallery) :deep(.app-state-block--empty:has(.app-state-block__action)) {
    grid-template-columns: 48px minmax(0, 1fr) max-content;
    grid-template-areas: 'visual title detail';
  }
}

.grm-desktop-home-section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
  margin-bottom: var(--spacing-sm);
}

.grm-desktop-home-section-title {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
  margin: 0;
  color: var(--text-primary);
}

.grm-desktop-home-view-more {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding-inline: var(--spacing-sm);
  color: var(--text-secondary);
  text-decoration: none;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  transition: color var(--duration-fast) var(--ease-out);
}

.grm-desktop-home-view-more:hover {
  color: var(--color-primary);
}

.grm-desktop-home-view-more:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  border-radius: var(--radius-sm);
}

/* 第23阶段 23A-08：资源包预览分区（包卡宽度由实际内容轴限制）。 */
.home-package-section {
  margin-bottom: var(--spacing-xl);
  padding: var(--spacing-md) var(--spacing-lg);
  border: 1px solid var(--workspace-glass-border, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--workspace-glass-soft, var(--bg-card));
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.home-package-section__title {
  margin: 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
  color: var(--text-primary);
}

.home-package-section__header {
  margin-bottom: var(--spacing-lg);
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
  line-height: var(--line-height-base);
}

.home-package-section__notice-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.home-package-section__notice-retry {
  flex: 0 0 auto;
  min-height: 44px;
  font-size: var(--font-size-compact);
  line-height: var(--line-height-base);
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

/* 资源包卡网格：由内容轴决定列数，单张包卡限制在 240～300px，不被 1fr 拉满。 */
.home-package-section__items {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 300px));
  justify-content: start;
  gap: var(--spacing-lg);
  min-width: 0;
}

@media (max-width: 800px) {
  .home-content {
    padding: var(--spacing-lg);
  }
  .home-package-section {
    padding: var(--spacing-lg);
  }
}
</style>
