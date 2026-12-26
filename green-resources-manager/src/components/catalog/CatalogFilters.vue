<script setup lang="ts">
import { reactive, watch } from 'vue'
import AppButton from '../common/AppButton.vue'
import { catalogAvailability, catalogTerms, catalogTypes, type CatalogFilters, type SavedFilter } from '../../services/catalogClient'

const props = defineProps<{ filters: CatalogFilters; saved: SavedFilter[]; busy: boolean; searchDisabled: boolean }>()
const emit = defineEmits<{
  search: [filters: CatalogFilters]
  restore: [filter: SavedFilter]
  save: [name: string, filters: CatalogFilters, filterId?: string]
  remove: [filterId: string]
}>()

const termFields = [
  ['includeTags', '包含标签'], ['excludeTags', '排除标签'], ['authors', '作者'],
  ['series', '系列'], ['formats', '格式'], ['sources', '来源'],
] as const
const draft = reactive({
  keyword: '', includeTags: '', excludeTags: '', authors: '', series: '', formats: '', sources: '',
  dateFrom: '', dateTo: '', progressMin: '', progressMax: '',
  availability: [] as string[], resourceTypes: [] as string[], favorite: '',
})
const choice = reactive({ id: '', name: '' })

watch(() => props.filters, filters => {
  draft.keyword = filters.keyword ?? ''
  for (const [key] of termFields) draft[key] = filters[key]?.join('，') ?? ''
  draft.dateFrom = filters.dateFrom ?? ''
  draft.dateTo = filters.dateTo ?? ''
  draft.progressMin = filters.progressMin?.toString() ?? ''
  draft.progressMax = filters.progressMax?.toString() ?? ''
  draft.availability = [...(filters.availability ?? [])]
  draft.resourceTypes = [...(filters.resourceTypes ?? [])]
  draft.favorite = filters.favorite === undefined ? '' : String(filters.favorite)
}, { immediate: true })

function filtersFromDraft(): CatalogFilters {
  const filters: CatalogFilters = {}
  if (draft.keyword.trim()) filters.keyword = draft.keyword.trim()
  for (const [key] of termFields) {
    const terms = catalogTerms(draft[key])
    if (terms.length) filters[key] = terms
  }
  if (draft.dateFrom) filters.dateFrom = draft.dateFrom
  if (draft.dateTo) filters.dateTo = draft.dateTo
  if (draft.progressMin !== '') filters.progressMin = Number(draft.progressMin)
  if (draft.progressMax !== '') filters.progressMax = Number(draft.progressMax)
  if (draft.availability.length) filters.availability = [...draft.availability]
  if (draft.resourceTypes.length) filters.resourceTypes = [...draft.resourceTypes]
  if (draft.favorite) filters.favorite = draft.favorite === 'true'
  return filters
}

function restore() {
  const filter = props.saved.find(filter => filter.id === choice.id)
  choice.name = filter?.name ?? ''
  if (filter) emit('restore', filter)
}

function remove() {
  emit('remove', choice.id)
  choice.id = ''
  choice.name = ''
}
</script>

<template>
  <form data-testid="catalog-filters" class="catalog-filter-form" @submit.prevent="emit('search', filtersFromDraft())">
    <div class="catalog-controls">
      <label class="catalog-grow">关键词
        <input v-model="draft.keyword" data-testid="catalog-keyword" maxlength="160" type="search" />
      </label>
      <AppButton type="primary" size="sm" native-type="submit" :disabled="searchDisabled">查询</AppButton>
      <AppButton size="sm" :disabled="searchDisabled" @click="emit('search', {})">清空</AppButton>
    </div>
    <details>
      <summary>标签与来源</summary>
      <p>用逗号分隔多个值。包含标签须全部匹配。</p>
      <div class="catalog-fields">
        <label v-for="[key, label] in termFields" :key="key">{{ label }}
          <input v-model="draft[key]" type="text" />
        </label>
      </div>
    </details>
    <details>
      <summary>日期、类型与状态</summary>
      <div class="catalog-fields">
        <label>起始日期<input v-model="draft.dateFrom" type="date" :max="draft.dateTo || undefined" /></label>
        <label>结束日期<input v-model="draft.dateTo" type="date" :min="draft.dateFrom || undefined" /></label>
        <label>最低进度（%）<input v-model="draft.progressMin" type="number" min="0" :max="draft.progressMax || 100" step="any" /></label>
        <label>最高进度（%）<input v-model="draft.progressMax" type="number" :min="draft.progressMin || 0" max="100" step="any" /></label>
        <label>资源类型
          <select v-model="draft.resourceTypes" multiple size="3">
            <option v-for="(label, key) in catalogTypes" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <label>可用性
          <select v-model="draft.availability" multiple size="3">
            <option v-for="(label, key) in catalogAvailability" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <label>收藏
          <select v-model="draft.favorite">
            <option value="">全部</option>
            <option value="true">已收藏</option>
            <option value="false">未收藏</option>
          </select>
        </label>
      </div>
    </details>
    <details>
      <summary>已保存的筛选</summary>
      <div class="catalog-controls">
        <label>恢复筛选
          <select v-model="choice.id" :disabled="busy" @change="restore">
            <option value="">{{ saved.length ? '选择筛选' : '尚未保存筛选' }}</option>
            <option v-for="filter in saved" :key="filter.id" :value="filter.id">{{ filter.name }}</option>
          </select>
        </label>
        <label>筛选名称<input v-model="choice.name" maxlength="80" type="text" /></label>
        <AppButton size="sm" :disabled="busy || !choice.name.trim()" @click="emit('save', choice.name.trim(), filtersFromDraft())">另存</AppButton>
        <AppButton v-if="choice.id" size="sm" :disabled="busy || !choice.name.trim()" @click="emit('save', choice.name.trim(), filtersFromDraft(), choice.id)">更新</AppButton>
        <AppButton v-if="choice.id" size="sm" :disabled="busy" @click="remove">移除筛选</AppButton>
      </div>
    </details>
  </form>
</template>

<style scoped>
.catalog-filter-form { display: grid; gap: var(--spacing-xs); }
</style>
