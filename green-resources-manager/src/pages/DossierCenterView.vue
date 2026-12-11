<template>
  <main class="dossier-center">
    <AppPageHeader layout="page" :title="t('common.dossiers.title')" icon="archive">
      <template #actions>
        <AppSearchField size="sm" :clear-label="t('search.clearSearch')" v-model="query" :max-length="128" :disabled="disguised" :placeholder="t('common.dossiers.search')" :ariaLabel="t('common.dossiers.search')" @clear="query = ''" />
        <AppButton type="primary" size="sm" variant="solid" icon="plus" :disabled="disguised" @click="openStudio()">
          {{ t('common.dossiers.new') }}
        </AppButton>
      </template>
    </AppPageHeader>
    <div v-if="!disguised" class="filters">
      <AppSegmentedControl size="sm" v-model="filter" pressed :options="filters.map(value => ({ value, label: t('common.dossiers.' + value) }))"
        :aria-label="t('common.filter')" />
      <label :for="sortId">{{ t('common.sort') }}
        <AppSelect size="sm" :id="sortId" :model-value="sort" :options="sortOptions" @update:model-value="sort = $event as typeof sort" />
      </label>
    </div>
    <details v-if="suggestions.length && !disguised" class="suggestions" open>
      <summary>{{ t('common.dossiers.suggestions', { count: suggestions.length }) }}</summary>
      <div class="suggestion-list">
        <AppButton v-for="suggestion in suggestions" :key="suggestion.dimension + ':' + suggestion.canonical"
          size="sm" variant="soft" @click="openStudio(suggestion)">
          {{ t('common.dossiers.generate', { name: suggestion.label }) }} <small>{{ suggestion.count }}</small>
        </AppButton>
      </div>
    </details>
    <AppStateBlock v-if="loading && !disguised" state="loading" />
    <AppStateBlock v-else-if="failed && !disguised" state="error" :title="t('common.dossiers.loadError')"
      :action-label="t('categories.discovery.retry')" @action="reload++" />
    <AppStateBlock v-else-if="disguised || !items.length" state="empty" :title="t('common.dossiers.empty')" />
    <div v-else class="dossier-center__grid">
      <DossierCard v-for="item in items" :key="item.id" :dossier="item" />
    </div>
    <nav v-if="!disguised && !failed && (page > 0 || total > pageSize)" class="pager" :aria-label="t('common.dossiers.title')">
      <AppButton size="sm" variant="soft" :disabled="page === 0 || loading" @click="page--">{{ t('categories.discovery.previous') }}</AppButton>
      <span>{{ page + 1 }}</span>
      <AppButton size="sm" variant="soft" :disabled="(page + 1) * pageSize >= total || loading" @click="page++">{{ t('categories.discovery.next') }}</AppButton>
    </nav>
  </main>
</template>

<script setup lang="ts">
import AppButton from '../components/common/AppButton.vue'
import AppSelect from '../components/common/AppSelect.vue'
import AppSegmentedControl from '../components/common/AppSegmentedControl.vue'
import { computed, ref, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useWorkspaceStartRouteNavigation } from '../composables/useWorkspaceStartNavigation'
import { useI18n } from 'vue-i18n'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppSearchField from '../components/common/AppSearchField.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import DossierCard from '../components/dossier/DossierCard.vue'
import { openDossierStudio } from '../components/dossier/dossierStudio'
import { useDossierDisguise } from '../components/dossier/useDossierDisguise'
import type { Dossier, DossierSuggestion } from '../types/dossiers'

const { t } = useI18n()
const navigation = useWorkspaceStartRouteNavigation(useRouter())

function openStudio(facet?: DossierSuggestion) {
  const capture = navigation.capture()
  openDossierStudio({
    facet,
    onSaved: id => { void navigation.push({ name: 'dossier-detail', params: { dossierId: id } }, capture) },
  })
}

const filters = ['all', 'character', 'creator', 'work', 'pinned'] as const
const filter = ref<typeof filters[number]>('all')
const query = ref('')
const sortId = useId()
const sort = ref<'recent' | 'name' | 'rating'>('recent')
const sortOptions = computed(() => [
  { value: 'recent', label: t('search.sort.updatedAt') },
  { value: 'name', label: t('categories.discovery.alphabetical') },
  { value: 'rating', label: t('common.dossiers.rating') },
])
const items = ref<Dossier[]>([])
const suggestions = ref<DossierSuggestion[]>([])
const disguised = useDossierDisguise()
const loading = ref(false)
const failed = ref(false)
const total = ref(0)
const page = ref(0)
const pageSize = 36
const reload = ref(0)

watch([query, filter, sort], () => { page.value = 0 }, { flush: 'sync' })
watch([query, filter, sort, page, disguised, reload], async ([search, selected, order, pageIndex, hidden], _, cleanup) => {
  let current = true
  cleanup(() => { current = false })
  loading.value = !hidden
  failed.value = false
  items.value = []
  if (hidden) return
  const kind = selected === 'all' || selected === 'pinned' ? undefined : selected
  try {
    const result = await window.electronAPI?.dossiers?.list({
      query: search.trim(), kind, pinned: selected === 'pinned' || undefined, sort: order, offset: pageIndex * pageSize, limit: pageSize,
    })
    if (!current) return
    if (!result?.success) {
      failed.value = true
      return
    }
    items.value = result.items
    total.value = result.total
  } catch {
    if (current) failed.value = true
  } finally {
    if (current) loading.value = false
  }
}, { immediate: true })

watch(disguised, async (hidden, _, cleanup) => {
  suggestions.value = []
  if (hidden) return
  let current = true
  cleanup(() => { current = false })
  try {
    const result = await window.electronAPI?.dossiers?.suggestFromLibrary()
    if (current && result?.success) suggestions.value = result.items
  } catch {
    // Suggestions are independent of the dossier list.
  }
}, { immediate: true })
</script>

<style scoped>
.dossier-center { min-width: 0; min-height: 0; overflow-y: auto; padding-inline: var(--page-gutter-x); padding-block-end: var(--spacing-lg); }
.filters, .suggestion-list, .pager { display: flex; flex-wrap: wrap; align-items: center; gap: var(--page-toolbar-gap); }
.filters { justify-content: space-between; margin-bottom: var(--spacing-lg); }
.filters > label { display: flex; align-items: center; gap: var(--page-toolbar-gap); }
.suggestions { padding: var(--spacing-md); margin-bottom: var(--spacing-lg); background: var(--bg-card); border: 1px solid var(--surface-border-color, var(--border-color)); border-radius: var(--radius-md); }
.suggestions summary { cursor: pointer; font-weight: var(--font-weight-semibold); }
.suggestion-list { margin-top: var(--spacing-sm); }
.dossier-center__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr)); gap: var(--spacing-lg); }
.pager { justify-content: center; margin-block: var(--spacing-lg); }
</style>
