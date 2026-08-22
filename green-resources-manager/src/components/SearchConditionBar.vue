<template>
  <div v-if="hasAnyCondition" class="search-condition-bar" aria-label="搜索条件">
    <!-- Tag 组合模式切换（AND=全部满足 / OR=任一满足） -->
    <div class="scb-mode" v-if="conditions.tags.length > 0">
      <button
        class="scb-mode-btn"
        :class="{ active: conditions.tagMode === 'all' }"
        @click="$emit('set-mode', 'all')"
        :aria-pressed="conditions.tagMode === 'all'"
      >{{ $t('search.conditionBar.modeAll') }}</button>
      <button
        class="scb-mode-btn"
        :class="{ active: conditions.tagMode === 'any' }"
        @click="$emit('set-mode', 'any')"
        :aria-pressed="conditions.tagMode === 'any'"
      >{{ $t('search.conditionBar.modeAny') }}</button>
    </div>

    <!-- 包含/任一 Tag -->
    <div v-if="conditions.tags.length > 0" class="scb-group">
      <span class="scb-label">{{ $t('search.conditionBar.tags') }}</span>
      <span
        v-for="tag in conditions.tags"
        :key="'tag:' + tag"
        class="scb-chip scb-chip-tag"
      >
        #{{ tag }}
        <button
          class="scb-chip-x"
          :aria-label="$t('search.conditionBar.removeTag', { tag })"
          @click="$emit('remove-tag', tag)"
        >×</button>
      </span>
    </div>

    <!-- 排除 Tag -->
    <div v-if="conditions.excludeTags.length > 0" class="scb-group">
      <span class="scb-label">{{ $t('search.conditionBar.excludeTags') }}</span>
      <span
        v-for="tag in conditions.excludeTags"
        :key="'ex:' + tag"
        class="scb-chip scb-chip-exclude"
      >
        -#{{ tag }}
        <button
          class="scb-chip-x"
          :aria-label="$t('search.conditionBar.removeExcludeTag', { tag })"
          @click="$emit('remove-exclude', tag)"
        >×</button>
      </span>
    </div>

    <!-- 其他条件 -->
    <div v-if="hasOtherConditions" class="scb-group">
      <span class="scb-label">{{ $t('search.conditionBar.other') }}</span>
      <span v-if="conditions.keyword" class="scb-chip">
        {{ $t('search.conditionBar.keyword') }}: {{ conditions.keyword }}
        <button class="scb-chip-x" :aria-label="$t('search.conditionBar.removeKeyword')" @click="$emit('remove-condition', 'keyword')">×</button>
      </span>
      <span v-if="conditions.categoryIds.length > 0" class="scb-chip">
        {{ $t('search.conditionBar.categoryIds') }}: {{ conditions.categoryIds.join(', ') }}
        <button class="scb-chip-x" :aria-label="$t('search.conditionBar.removeCategoryIds')" @click="$emit('remove-condition', 'categoryIds')">×</button>
      </span>
      <span v-if="conditions.resourceTypes.length > 0" class="scb-chip">
        {{ $t('search.conditionBar.resourceTypes') }}: {{ conditions.resourceTypes.join(', ') }}
        <button class="scb-chip-x" :aria-label="$t('search.conditionBar.removeResourceTypes')" @click="$emit('remove-condition', 'resourceTypes')">×</button>
      </span>
      <span v-if="conditions.favorite" class="scb-chip">
        {{ $t('search.conditionBar.favorite') }}
        <button class="scb-chip-x" :aria-label="$t('search.conditionBar.removeFavorite')" @click="$emit('remove-condition', 'favorite')">×</button>
      </span>
      <span v-if="conditions.availability !== 'any'" class="scb-chip">
        {{ $t('search.conditionBar.availability') }}: {{ conditions.availability }}
        <button class="scb-chip-x" :aria-label="$t('search.conditionBar.removeAvailability')" @click="$emit('remove-condition', 'availability')">×</button>
      </span>
      <span v-if="conditions.sort !== 'relevance'" class="scb-chip">
        {{ $t('search.conditionBar.sort') }}: {{ conditions.sort }}
        <button class="scb-chip-x" :aria-label="$t('search.conditionBar.removeSort')" @click="$emit('remove-condition', 'sort')">×</button>
      </span>
      <span v-if="hasDateCondition" class="scb-chip">
        {{ $t('search.conditionBar.dates') }}
        <button class="scb-chip-x" :aria-label="$t('search.conditionBar.removeDates')" @click="$emit('remove-condition', 'dates')">×</button>
      </span>
    </div>

    <button class="scb-clear" @click="$emit('clear-all')">{{ $t('search.conditionBar.clearAll') }}</button>
  </div>
</template>

<script lang="ts">
import { defineComponent, computed, type PropType } from 'vue'
import type { SearchConditions, TagMode } from '../types/search'

export default defineComponent({
  name: 'SearchConditionBar',
  props: {
    conditions: { type: Object as PropType<SearchConditions>, required: true },
  },
  emits: ['remove-tag', 'remove-exclude', 'set-mode', 'remove-condition', 'clear-all'],
  setup(props) {
    const hasDateCondition = computed(() =>
      !!(props.conditions.createdAtFrom || props.conditions.createdAtTo
        || props.conditions.updatedAtFrom || props.conditions.updatedAtTo))
    const hasOtherConditions = computed(() =>
      !!(props.conditions.keyword
        || props.conditions.categoryIds.length > 0
        || props.conditions.resourceTypes.length > 0
        || props.conditions.favorite
        || props.conditions.availability !== 'any'
        || props.conditions.sort !== 'relevance'
        || hasDateCondition.value))
    const hasAnyCondition = computed(() =>
      !!(props.conditions.tags.length > 0 || props.conditions.excludeTags.length > 0 || hasOtherConditions.value))
    return { hasDateCondition, hasOtherConditions, hasAnyCondition }
  },
})
</script>

<style scoped>
.search-condition-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding: 8px 14px;
  margin: 0 auto 14px;
  max-width: 900px;
  border: 1px solid var(--border-color, #E2E8F0);
  border-radius: 10px;
  background: var(--bg-secondary, #FFF);
}
.scb-mode { display: flex; gap: 4px; }
.scb-mode-btn {
  padding: 3px 10px;
  font-size: 12px;
  border: 1px solid var(--border-color, #E2E8F0);
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  color: var(--text-secondary, #475569);
}
.scb-mode-btn.active {
  background: var(--color-primary, #2563EB);
  border-color: var(--color-primary, #2563EB);
  color: #fff;
}
.scb-group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.scb-label { font-size: 12px; font-weight: 600; color: var(--text-secondary, #475569); }
.scb-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 10px;
  background: rgba(37, 99, 235, 0.08);
  border: 1px solid rgba(37, 99, 235, 0.25);
  font-size: 12px;
  color: var(--text-primary, #0F172A);
}
.scb-chip-exclude {
  background: rgba(220, 38, 38, 0.08);
  border-color: rgba(220, 38, 38, 0.25);
}
.scb-chip-x {
  border: none;
  background: transparent;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
  color: var(--text-secondary, #475569);
}
.scb-chip-x:hover { color: var(--text-primary, #0F172A); }
.scb-clear {
  margin-left: auto;
  padding: 3px 10px;
  font-size: 12px;
  border: 1px solid var(--border-color, #E2E8F0);
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  color: var(--text-secondary, #475569);
}
.scb-clear:hover { color: var(--text-primary, #0F172A); }
</style>
