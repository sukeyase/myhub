<template>
  <section class="compatible-category-selector" :aria-busy="loading">
    <div class="compatible-category-selector__heading">
      <p class="compatible-category-selector__title">{{ t('categories.importSelector.title') }}</p>
      <p class="compatible-category-selector__hint">{{ t('categories.importSelector.hint') }}</p>
      <p v-if="modelValue.length >= 32" class="compatible-category-selector__limit">{{ t('categories.importSelector.limitReached') }}</p>
    </div>

    <p v-if="loading" class="compatible-category-selector__state" role="status">
      {{ t('categories.center.loading') }}
    </p>
    <p v-else-if="loadError" class="compatible-category-selector__state compatible-category-selector__state--error" role="alert">
      {{ t('categories.importSelector.loadError') }}
    </p>
    <p v-else-if="customCategories.length === 0" class="compatible-category-selector__state">
      {{ t('categories.importSelector.empty') }}
    </p>
    <ul v-else class="compatible-category-selector__list">
      <li v-for="category in customCategories" :key="category.id">
        <label
          class="compatible-category-selector__option"
          :class="{ 'is-disabled': !isCompatible(category) }"
          :title="category.allowedResourceTypes.length ? allowedTypes(category) : undefined"
        >
          <input
            type="checkbox"
            :checked="modelValue.includes(category.id)"
            :disabled="disabled || !isCompatible(category) || (modelValue.length >= 32 && !modelValue.includes(category.id))"
            @change="toggle(category.id, ($event.target as HTMLInputElement).checked)"
          >
          <span class="compatible-category-selector__name">{{ category.displayName }}</span>
          <span v-if="category.allowedResourceTypes.length" class="compatible-category-selector__types">
            {{ allowedTypes(category) }}
          </span>
        </label>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CategoryRecord } from '../../types/category'
import { normalizeMediaResourceIdentity } from '../../utils/mediaResourceIdentity'

const props = withDefaults(defineProps<{
  modelValue: string[]
  resourceTypes: string[]
  disabled?: boolean
}>(), { disabled: false })

const emit = defineEmits<{ 'update:modelValue': [value: string[]] }>()
const { t } = useI18n()
const categories = ref<CategoryRecord[]>([])
const loading = ref(false)
const loadError = ref(false)
let loadGeneration = 0
let alive = true

const customCategories = computed(() => categories.value
  .filter(category => category.kind === 'custom')
  .sort((a, b) => a.sortOrder - b.sortOrder))

const resourceIdentities = computed(() => [...new Set(props.resourceTypes
  .map(type => normalizeMediaResourceIdentity(type))
  .filter((identity): identity is string => Boolean(identity)))])

function isCompatible(category: CategoryRecord): boolean {
  const allowed = Array.isArray(category.allowedResourceTypes) ? category.allowedResourceTypes : []
  if (allowed.length === 0) return true
  if (resourceIdentities.value.length === 0) return false
  return resourceIdentities.value.some(identity => allowed.includes(identity))
}

function allowedTypes(category: CategoryRecord): string {
  return category.allowedResourceTypes.map(identity => {
    const key = `categories.types.${identity}`
    const translated = t(key)
    return translated === key ? identity : translated
  }).join(' / ')
}

function toggle(categoryId: string, checked: boolean): void {
  const category = customCategories.value.find(item => item.id === categoryId)
  if (props.disabled || !category || !isCompatible(category)) return
  const next = new Set(props.modelValue)
  if (checked) next.add(categoryId)
  else next.delete(categoryId)
  emit('update:modelValue', [...next])
}

async function loadCategories(): Promise<void> {
  const generation = ++loadGeneration
  const api = typeof window === 'undefined' ? null : window.electronAPI
  if (!api || typeof api.categoryList !== 'function') {
    loadError.value = true
    categories.value = []
    return
  }
  loading.value = true
  loadError.value = false
  try {
    const result = await api.categoryList()
    if (!alive || generation !== loadGeneration) return
    if (!result?.ok || !Array.isArray(result.data?.categories)) throw new Error('CATEGORY_LIST_FAILED')
    categories.value = result.data.categories
  } catch {
    if (alive && generation === loadGeneration) loadError.value = true
  } finally {
    if (alive && generation === loadGeneration) loading.value = false
  }
}

void loadCategories()
onBeforeUnmount(() => {
  alive = false
  loadGeneration += 1
})
</script>

<style scoped lang="scss">
.compatible-category-selector {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
  min-width: 0;
}

.compatible-category-selector__heading { display: flex; flex-direction: column; gap: 2px; }
.compatible-category-selector__title { margin: 0; color: var(--text-primary); font-size: var(--font-size-sm, 13px); font-weight: 600; }
.compatible-category-selector__hint { margin: 0; color: var(--text-secondary); font-size: var(--font-size-xs, 12px); line-height: 1.45; }
.compatible-category-selector__limit { margin: 0; color: var(--status-warning, #b45309); font-size: var(--font-size-xs, 12px); }
.compatible-category-selector__state { margin: 0; color: var(--text-secondary); font-size: var(--font-size-sm, 13px); }
.compatible-category-selector__state--error { color: var(--status-danger, #b91c1c); }
.compatible-category-selector__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
  gap: var(--spacing-xs, 4px);
  max-height: 150px;
  overflow: auto;
  margin: 0;
  padding: 0;
  list-style: none;
}
.compatible-category-selector__option {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm, 8px);
  min-width: 0;
  min-height: 34px;
  padding: 5px var(--spacing-sm, 8px);
  color: var(--text-primary);
  background: var(--bg-secondary, transparent);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md, 8px);
  cursor: pointer;
  &.is-disabled { opacity: 0.58; cursor: not-allowed; }
}
.compatible-category-selector__name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.compatible-category-selector__types { margin-left: auto; color: var(--text-tertiary, var(--text-secondary)); font-size: 10px; text-align: right; }
</style>
