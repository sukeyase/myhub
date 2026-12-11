<template>
  <section
    v-if="hasAnyCondition"
    class="search-condition-bar"
    role="region"
    :aria-label="t('search.conditionBar.selectedTitle')"
  >
    <div class="scb-toolbar">
      <div v-if="conditions.tags.length > 0" class="scb-mode" role="group" :aria-label="t('search.conditionBar.tagMode')">
        <button
          class="scb-mode-btn"
          :class="{ active: conditions.tagMode === 'all' }"
          type="button"
          @click="emit('set-mode', 'all')"
          :aria-pressed="conditions.tagMode === 'all'"
        >{{ t('search.conditionBar.modeAll') }}</button>
        <button
          class="scb-mode-btn"
          :class="{ active: conditions.tagMode === 'any' }"
          type="button"
          @click="emit('set-mode', 'any')"
          :aria-pressed="conditions.tagMode === 'any'"
        >{{ t('search.conditionBar.modeAny') }}</button>
      </div>

      <button
        v-if="remainingChipCount > 0"
        class="scb-expander"
        type="button"
        data-condition-expander
        aria-controls="search-condition-list"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >{{ expanded ? t('search.conditionBar.showLess') : t('search.conditionBar.moreConditions', { count: remainingChipCount }) }}</button>

      <button class="scb-clear" type="button" data-condition-clear-all @click="emit('clear-all')">
        {{ t('search.conditionBar.clearAll') }}
      </button>
    </div>

    <div id="search-condition-list" class="scb-chips">
      <span
        v-for="chip in visibleChips"
        :key="chip.key"
        class="scb-chip"
        :class="{
          'scb-chip-tag': chip.kind === 'tag',
          'scb-chip-exclude': chip.kind === 'exclude',
        }"
        :data-condition-key="chip.key"
        :data-condition-kind="chip.kind"
        :data-resource-class="chip.resourceClassKey"
        :data-category-id="chip.categoryId"
        :data-tag="chip.tag"
      >
        <span class="scb-chip-label">{{ chip.label }}</span>
        <button
          class="scb-chip-remove scb-chip-x"
          type="button"
          :data-condition-remove="chip.key"
          :aria-label="chip.removeLabel"
          @click="removeChip(chip)"
        >×</button>
      </span>
    </div>
  </section>
</template>

<script lang="ts">
import { computed, defineComponent, ref, type PropType } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CategoryRecord } from '../types/category'
import type { SearchConditions } from '../types/search'

type SearchResourceClassOption = { key: string; resourceTypes: readonly string[] }
type ConditionChip = {
  key: string
  kind: 'tag' | 'exclude' | 'resource-class' | 'category' | 'condition'
  label: string
  removeLabel: string
  value: string | readonly string[]
  resourceClassKey?: string
  categoryId?: string
  tag?: string
}

export default defineComponent({
  name: 'SearchConditionBar',
  props: {
    conditions: { type: Object as PropType<SearchConditions>, required: true },
    categories: { type: Array as PropType<readonly CategoryRecord[]>, default: () => [] },
    resourceClassOptions: { type: Array as PropType<readonly SearchResourceClassOption[]>, default: () => [] },
  },
  emits: ['remove-tag', 'remove-exclude', 'remove-resource-class', 'remove-category', 'set-mode', 'remove-condition', 'clear-all'],
  setup(props, { emit }) {
    const { t } = useI18n()
    const expanded = ref(false)

    const chips = computed<ConditionChip[]>(() => {
      const next: ConditionChip[] = []
      for (const tag of props.conditions.tags) {
        next.push({
          key: `tag:${tag}`, kind: 'tag', label: `#${tag}`,
          removeLabel: t('search.conditionBar.removeTag', { tag }), value: tag, tag,
        })
      }
      for (const tag of props.conditions.excludeTags) {
        next.push({
          key: `exclude:${tag}`, kind: 'exclude', label: `-#${tag}`,
          removeLabel: t('search.conditionBar.removeExcludeTag', { tag }), value: tag, tag,
        })
      }
      if (props.conditions.keyword) {
        next.push({
          key: 'keyword', kind: 'condition',
          label: `${t('search.conditionBar.keyword')}: ${props.conditions.keyword}`,
          removeLabel: t('search.conditionBar.removeKeyword'), value: 'keyword',
        })
      }

      for (const option of props.resourceClassOptions) {
        const selectedCount = option.resourceTypes.filter((type) => props.conditions.resourceTypes.includes(type)).length
        if (selectedCount === 0) continue
        const name = t(`search.classes.${option.key}`)
        next.push({
          key: `class:${option.key}`,
          kind: 'resource-class',
          resourceClassKey: option.key,
          label: selectedCount < option.resourceTypes.length ? t('search.conditionBar.partialClass', { name }) : name,
          removeLabel: t('search.conditionBar.removeResourceClass', { name }),
          value: option.resourceTypes,
        })
      }

      for (const categoryId of props.conditions.categoryIds) {
        const category = props.categories.find((item) => item.id === categoryId)
        const name = category?.displayName.trim() || t('search.filters.unknownCategory')
        next.push({
          key: `category:${categoryId}`,
          kind: 'category',
          categoryId,
          label: name,
          removeLabel: t('search.conditionBar.removeCategory', { name }),
          value: categoryId,
        })
      }

      if (props.conditions.favorite) {
        next.push({
          key: 'favorite', kind: 'condition', label: t('search.conditionBar.favorite'),
          removeLabel: t('search.conditionBar.removeFavorite'), value: 'favorite',
        })
      }
      if (props.conditions.availability !== 'any') {
        const valueKey = props.conditions.availability === 'drive-offline' ? 'driveOffline' : props.conditions.availability
        next.push({
          key: 'availability', kind: 'condition',
          label: `${t('search.conditionBar.availability')}: ${t(`search.availability.${valueKey}`)}`,
          removeLabel: t('search.conditionBar.removeAvailability'), value: 'availability',
        })
      }
      if (props.conditions.sort !== 'relevance') {
        next.push({
          key: 'sort', kind: 'condition',
          label: `${t('search.conditionBar.sort')}: ${t(`search.sort.${props.conditions.sort}`)}`,
          removeLabel: t('search.conditionBar.removeSort'), value: 'sort',
        })
      }

      const dateConditions: Array<keyof Pick<SearchConditions, 'createdAtFrom' | 'createdAtTo' | 'updatedAtFrom' | 'updatedAtTo'>> = [
        'createdAtFrom', 'createdAtTo', 'updatedAtFrom', 'updatedAtTo',
      ]
      for (const key of dateConditions) {
        const value = props.conditions[key]
        if (!value) continue
        next.push({
          key,
          kind: 'condition',
          label: `${t(`search.conditionBar.${key}`)}: ${value}`,
          removeLabel: t(`search.conditionBar.remove${key[0].toUpperCase()}${key.slice(1)}`),
          value: key,
        })
      }
      return next
    })

    const hasAnyCondition = computed(() => chips.value.length > 0)
    const remainingChipCount = computed(() => Math.max(0, chips.value.length - 4))
    const visibleChips = computed(() => expanded.value ? chips.value : chips.value.slice(0, 4))

    function removeChip(chip: ConditionChip): void {
      if (chip.kind === 'tag') emit('remove-tag', chip.value)
      else if (chip.kind === 'exclude') emit('remove-exclude', chip.value)
      else if (chip.kind === 'resource-class') emit('remove-resource-class', chip.value)
      else if (chip.kind === 'category') emit('remove-category', chip.value)
      else emit('remove-condition', chip.value)
    }

    return { t, emit, expanded, hasAnyCondition, remainingChipCount, visibleChips, removeChip }
  },
})
</script>

<style scoped>
.search-condition-bar {
  display: grid;
  gap: var(--spacing-xs);
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  margin-block-end: var(--spacing-md);
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
}
.scb-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-xs); }
.scb-mode { display: inline-flex; gap: var(--spacing-xs); }
.scb-mode-btn, .scb-expander, .scb-clear {
  min-height: 36px;
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-xs);
}
.scb-mode-btn.active { border-color: var(--color-primary); background: var(--bg-input-hover); color: var(--text-primary); font-weight: var(--font-weight-semibold); }
.scb-expander { color: var(--color-primary); }
.scb-clear { margin-inline-start: auto; color: var(--text-primary); }
.scb-mode-btn:focus-visible, .scb-expander:focus-visible, .scb-clear:focus-visible, .scb-chip-remove:focus-visible {
  outline: 3px solid var(--color-primary);
  outline-offset: 2px;
}
.scb-chips { display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-xs); min-width: 0; }
.scb-chip {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  max-width: 100%;
  min-height: 32px;
  padding-inline: var(--spacing-sm) var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-full);
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: var(--font-size-xs);
}
.scb-chip-label { min-width: 0; overflow-wrap: anywhere; }
.scb-chip-exclude { border-color: color-mix(in srgb, var(--color-error) 34%, var(--border-color)); color: var(--color-error); }
.scb-chip-remove {
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: var(--font-size-md);
}
.scb-chip-remove:hover { background: var(--bg-input-hover); }
@media (max-width: 40rem) {
  .scb-clear { margin-inline-start: 0; }
}
</style>
