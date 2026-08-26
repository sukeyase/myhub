<template>
  <!--
    Round 23C 批 7｜右栏分类上下文内容（当前分类摘要 + 子分类紧凑列表 + 代表资源懒加载）。

    契约（任务书 二）：
    - 摘要卡：真实分类图标/名称/描述/直属资源数量；数量未知用既有占位「—」绝不显示 0；
      custom=完整编辑入口，system=受限配置入口（复用既有编辑对话框与写封装，权限由对话框矩阵强限制）。
    - 子分类列表：真实直接子分类，紧凑行表现层级缩进；每行名称+数量+进入箭头；点击进入 category-detail。
    - 代表资源懒加载：只显示真实水合结果；加载/错误/空/选中四态；代表资源单击只选中高亮（不播放/阅读/打开）。
    - 不渲染递进 Tag 或最近使用（留给 23E）。
  -->
  <div v-if="category" class="category-context" data-testid="category-context">
    <!-- 摘要卡 -->
    <section
      class="category-context-summary"
      :aria-label="t('categories.context.summaryAria', { name: category.displayName })"
      data-testid="category-context-summary"
    >
      <div class="category-context-summary__head">
        <span class="category-context-summary__icon" aria-hidden="true">
          <AppIcon :name="resolveIconKey(category.icon || 'folder')" decorative :size="22" />
        </span>
        <div class="category-context-summary__body">
          <div class="category-context-summary__title-row">
            <h3 class="category-context-summary__name">{{ category.displayName }}</h3>
            <span class="category-context-summary__kind">{{ kindBadge }}</span>
          </div>
          <p v-if="category.description" class="category-context-summary__desc">{{ category.description }}</p>
          <p class="category-context-summary__count">{{ countLabel }}</p>
        </div>
        <button
          type="button"
          class="category-context-summary__edit"
          :aria-label="t('categories.context.editAria', { name: category.displayName })"
          :data-testid="'category-context-edit-' + category.kind"
          @click="emit('edit')"
        >
          <AppIcon name="edit" decorative :size="14" />
          {{ category.kind === 'system' ? t('categories.context.editSystem') : t('categories.context.editCustom') }}
        </button>
      </div>
    </section>

    <!-- 子分类紧凑列表 -->
    <section
      class="category-context-section"
      :aria-label="t('categories.context.childrenTitle')"
      data-testid="category-context-children"
    >
      <h4 class="category-context-section__title">{{ t('categories.context.childrenTitle') }}</h4>
      <ul v-if="children.length > 0" class="category-context-children" data-testid="category-context-children-list">
        <li
          v-for="child in children"
          :key="child.record.id"
          class="category-context-child"
          :style="{ paddingLeft: (child.depth * 14) + 'px' }"
          :data-category-id="child.record.id"
          :data-child-depth="child.depth"
        >
          <button
            type="button"
            class="category-context-child__row"
            :aria-label="t('categories.context.enterChildAria', { name: child.record.displayName })"
            :data-testid="'category-context-child-' + child.record.id"
            @click="emit('enterChild', child.record)"
          >
            <AppIcon name="folder" decorative :size="14" class="category-context-child__icon" />
            <span class="category-context-child__name">{{ child.record.displayName }}</span>
            <span class="category-context-child__count">{{ childCountLabel(child.record.id) }}</span>
            <AppIcon name="chevron-right" decorative :size="14" class="category-context-child__arrow" />
          </button>
        </li>
      </ul>
      <p v-else class="category-context-empty" data-testid="category-context-no-children">
        {{ t('categories.context.noChildren') }}
      </p>
    </section>

    <!-- 代表资源（懒加载） -->
    <section
      class="category-context-section"
      :aria-label="t('categories.context.representativeTitle')"
      data-testid="category-context-representative"
    >
      <h4 class="category-context-section__title">{{ t('categories.context.representativeTitle') }}</h4>

      <!-- 正在加载 -->
      <div v-if="repLoading" class="category-context-rep-state" data-testid="context-rep-loading">
        <AppIcon name="spinner" decorative :size="16" />
        <span>{{ t('categories.context.repLoading') }}</span>
      </div>

      <!-- 加载失败 + 重试 -->
      <div v-else-if="repError" class="category-context-rep-state category-context-rep-state--error" data-testid="context-rep-error">
        <span>{{ t('categories.context.repError') }}</span>
        <button
          type="button"
          class="category-context-rep-retry"
          :aria-label="t('categories.context.repRetry')"
          data-testid="context-rep-retry"
          @click="emit('retry')"
        >{{ t('categories.context.repRetry') }}</button>
      </div>

      <!-- 真实空态（无成员） -->
      <div v-else-if="repItems.length === 0" class="category-context-rep-state" data-testid="context-rep-empty">
        <span>{{ t('categories.context.repEmpty') }}</span>
        <span class="category-context-rep-empty-hint">{{ t('categories.context.repEmptyHint') }}</span>
      </div>

      <!-- 真实代表资源 -->
      <template v-else>
        <ul class="category-context-rep" data-testid="context-rep-list">
          <li v-for="item in repItems" :key="item.key" class="category-context-rep-item">
            <button
              type="button"
              class="category-context-rep-card"
              :class="{ 'category-context-rep-card--selected': selectedResourceKey === item.key }"
              :aria-label="t('categories.context.repSelectAria', { name: item.name })"
              :aria-pressed="selectedResourceKey === item.key ? 'true' : 'false'"
              :data-testid="'context-rep-item-' + item.identity + ':' + item.resourceId"
              :data-rep-key="item.key"
              @click="emit('selectResource', item)"
            >
              <span class="category-context-rep-card__cover">
                <AppIcon :name="repIcon(item)" decorative :size="20" />
              </span>
              <span class="category-context-rep-card__body">
                <span class="category-context-rep-card__name">{{ item.name }}</span>
                <span class="category-context-rep-card__meta">{{ repMeta(item) }}</span>
                <HomeAvailabilityBadge :status="item.availability" compact />
              </span>
            </button>
          </li>
        </ul>
        <button
          type="button"
          class="category-context-viewall"
          :data-testid="categoryContextViewAllTestId"
          @click="emit('viewAll')"
        >{{ t('categories.center.viewAll') }}</button>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import i18n from '../../../locales'
import AppIcon from '../../common/AppIcon.vue'
import HomeAvailabilityBadge from '../../home/HomeAvailabilityBadge.vue'
import { resolveIconKey } from '../../../utils/iconRegistry'
import type { CategoryRecord } from '../../../types/category'
import type { ContextChildRow } from './myCategoryTree'
import type { ContextRepresentativeResource } from '../../../composables/useCategoryContextMembers'

const props = withDefaults(defineProps<{
  /** 当前上下文分类（null 不渲染本组件，由页面保留引导态）。 */
  category: CategoryRecord | null
  /** 直属资源数量；null=未知占位（绝不显示 0）。 */
  count: number | null
  /** 子分类紧凑列表（含层级缩进深度；真实后代，零伪造）。 */
  children: ContextChildRow[]
  /** 子分类 id → 直属数量（null=未知）。 */
  childCounts: Record<string, number | null>
  /** 代表资源请求状态（由页面接 composable 传入）。 */
  repLoading: boolean
  repError: boolean
  repItems: ContextRepresentativeResource[]
  selectedResourceKey: string | null
  /** 当前分类身份徽标文案（页面本地化后传入）。 */
  kindBadge: string
}>(), {
  category: null,
  count: null,
  children: () => [],
  childCounts: () => ({}),
  repLoading: false,
  repError: false,
  repItems: () => [],
  selectedResourceKey: null,
  kindBadge: '',
})

const emit = defineEmits<{
  edit: []
  enterChild: [child: CategoryRecord]
  viewAll: []
  selectResource: [item: ContextRepresentativeResource]
  retry: []
}>()

const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string

/** 数量标签：未知 → 占位「—」（绝不显示 0）；0 是真实值照常显示。 */
function countLabelOf(count: number | null): string {
  if (count === null) return t('categories.center.countUnknown')
  return t('categories.card.countLabel', { count })
}

// 摘要直属数量：响应式派生值——props.count 改变或应用到语言切换（t() 内部读取 locale ref）
// 都会使本 computed 重新求值；同一挂载实例从分类 A 切到 B 或 setLanguage 后立即更新，
// 绝不保留 setup 时缓存的旧数量/旧语言。未知继续用占位「—」，绝不伪装为 0。
const countLabel = computed(() => countLabelOf(props.count))

function childCountLabel(childId: string): string {
  return countLabelOf(props.childCounts[childId] ?? null)
}

/** 代表资源类型占位图标（受信注册表键）。 */
function repIcon(item: ContextRepresentativeResource): string {
  return repIconKey(item.identity)
}

function repIconKey(identity: string): string {
  if (identity === 'games' || identity === 'software') return 'game'
  if (identity === 'video' || identity === 'videoFolder') return 'video'
  if (identity === 'manga') return 'image'
  if (identity === 'singleImage') return 'image'
  if (identity === 'novel') return 'novel'
  if (identity === 'website') return 'website'
  if (identity === 'audio' || identity === 'audioFolder') return 'audio'
  return 'file'
}

/** 类型 + 格式元信息（类型来自真实规范身份 i18n；格式来自真实扩展名派生）。 */
function repMeta(item: ContextRepresentativeResource): string {
  const typeLabel = t('categories.types.' + item.identity)
  return item.format ? typeLabel + ' · ' + item.format : typeLabel
}

/** 查看全部 testid 需要稳定（不随分类变化）。 */
const categoryContextViewAllTestId = 'context-rep-view-all'
</script>

<style scoped>
.category-context {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
  padding: var(--spacing-md) 0;
}

.category-context-summary {
  padding: var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card, var(--card-bg, rgba(255,255,255,0.6)));
}
.category-context-summary__head { display: flex; align-items: flex-start; gap: var(--spacing-sm); }
.category-context-summary__icon { flex: none; display: inline-flex; }
.category-context-summary__body { flex: 1; min-width: 0; }
.category-context-summary__title-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.category-context-summary__name { margin: 0; font-size: 15px; font-weight: 600; overflow-wrap: break-word; }
.category-context-summary__kind { font-size: 11px; padding: 1px 8px; border-radius: 8px; background: rgba(128,128,128,0.18); }
.category-context-summary__desc { margin: 4px 0 0; font-size: 12px; opacity: .75; overflow-wrap: break-word; }
.category-context-summary__count { margin: 6px 0 0; font-size: 12px; opacity: .8; }
.category-context-summary__edit {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 4px 10px; border: 1px solid var(--border-color); border-radius: var(--radius-md, 8px);
  background: transparent; color: var(--text-secondary); font-family: inherit; font-size: 12px; cursor: pointer;
}
.category-context-summary__edit:hover { color: var(--color-primary); border-color: var(--color-primary); }
.category-context-summary__edit:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }

.category-context-section { margin-top: var(--spacing-sm); }
.category-context-section__title { margin: 0 0 8px; font-size: 13px; opacity: .85; }

.category-context-children { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.category-context-child { margin: 0; }
.category-context-child__row {
  display: flex; align-items: center; gap: 6px; width: 100%;
  padding: 6px 8px; border: 1px solid var(--border-color); border-radius: 8px;
  background: transparent; color: var(--text-primary); font-family: inherit; font-size: 13px; cursor: pointer;
  text-align: left;
}
.category-context-child__row:hover { background: var(--bg-input-hover); }
.category-context-child__row:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }
.category-context-child__icon { flex: none; color: var(--text-secondary); }
.category-context-child__name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.category-context-child__count { flex: none; font-size: 11px; opacity: .7; }
.category-context-child__arrow { flex: none; color: var(--text-tertiary); }

.category-context-empty { margin: 0; font-size: 12px; opacity: .7; }

.category-context-rep-state {
  display: flex; align-items: center; gap: 8px; padding: 10px 12px;
  font-size: 12px; color: var(--text-secondary); flex-wrap: wrap;
}
.category-context-rep-state--error { color: var(--status-error, #c0392b); }
.category-context-rep-empty-hint { opacity: .7; width: 100%; }
.category-context-rep-retry {
  padding: 3px 10px; border: 1px solid var(--border-color); border-radius: 8px;
  background: transparent; color: var(--color-primary); font-family: inherit; font-size: 12px; cursor: pointer;
}
.category-context-rep-retry:hover { background: var(--color-primary-soft); }
.category-context-rep-retry:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }

.category-context-rep { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.category-context-rep-item { margin: 0; }
.category-context-rep-card {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 8px 10px; border: 1px solid var(--border-color); border-radius: 10px;
  background: transparent; color: var(--text-primary); font-family: inherit; font-size: 13px; cursor: pointer;
  text-align: left; transition: border-color var(--duration-fast, 120ms) var(--ease-out, ease-out);
}
.category-context-rep-card:hover { background: var(--bg-input-hover); }
.category-context-rep-card:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }
.category-context-rep-card--selected {
  border-color: var(--color-primary);
  box-shadow: inset 0 0 0 1px var(--color-primary-soft);
}
.category-context-rep-card__cover {
  flex: none; width: 34px; height: 34px; border-radius: 8px;
  display: inline-flex; align-items: center; justify-content: center;
  background: rgba(128,128,128,0.12); color: var(--text-secondary);
}
.category-context-rep-card__body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.category-context-rep-card__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.category-context-rep-card__meta { font-size: 11px; opacity: .7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.category-context-viewall {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 10px; border: 1px solid var(--color-primary); border-radius: 8px;
  background: transparent; color: var(--color-primary); font-family: inherit; font-size: 12px; cursor: pointer;
}
.category-context-viewall:hover { background: var(--color-primary-soft); }
.category-context-viewall:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }
</style>