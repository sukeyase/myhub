<script setup lang="ts">
import { useWorkspaceStartRouteNavigation } from '../../../composables/useWorkspaceStartNavigation'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import AppButton from '../../common/AppButton.vue'
import AppSelect from '../../common/AppSelect.vue'
import AppPageHeader from '../../common/AppPageHeader.vue'
import AppSearchField from '../../common/AppSearchField.vue'
import AppStateBlock from '../../common/AppStateBlock.vue'
import i18n from '../../../locales'
import { isDisguiseModeEnabled } from '../../../utils/disguiseMode'
import { canOpenDossierStudio, openDossierStudio, studioText } from '../../dossier/dossierStudio'
import FacetDiscoveryBoard from './FacetDiscoveryBoard.vue'
import FacetResultGallery from './FacetResultGallery.vue'
import type { FacetMaskedResourceItem, FacetRef, FacetResourceItem, FacetResourceType, FacetSummaryItem } from '../../../types/facets'
import { dimensionByKind, kindByDimension, type DiscoveryDimension } from './facetDimensions'

const props = defineProps<{ dimension: DiscoveryDimension }>()
const router = useRouter()
const navigation = useWorkspaceStartRouteNavigation(router)
const route = useRoute()
const api = window.electronAPI
const t = (key: string) => i18n.global.t('categories.discovery.' + key)
type Summary = FacetSummaryItem
type Result = FacetResourceItem | FacetMaskedResourceItem
type Criterion = FacetRef
const PAGE_SIZE = 24
const kinds = Object.values(kindByDimension)
const kind = computed(() => kindByDimension[props.dimension])
const queryText = computed(() => typeof route.query.q === 'string' ? route.query.q : '')
const boardSort = computed(() => {
  const sort = route.query.boardSort
  return sort === 'name' || sort === 'recent' ? sort : 'count'
})
const boardPage = computed(() => readPage(route.query.boardPage))
const page = computed(() => readPage(route.query.page))
const resultSort = computed(() => {
  const sort = route.query.sort
  return sort === 'name' || sort === 'added' ? sort : 'updated'
})
const resourceTypes: FacetResourceType[] = ['games', 'software', 'manga', 'singleImage', 'video', 'novel', 'website', 'audio', 'other', 'audioFolder', 'videoFolder', 'mediaGroup']
const resourceType = computed(() => resourceTypes.find(type => type === route.query.type) ?? '')
const canonical = computed<Criterion | null>(() =>
  typeof route.query.canonical === 'string' && route.query.canonical
    ? { dimension: kind.value, canonical: route.query.canonical }
    : null)
const dossierBusy = ref(false)
const dossierError = ref(false)
const extraInclude = computed(() => readCriteria(route.query.include))
const exclude = computed(() => readCriteria(route.query.exclude))
const include = computed(() => canonical.value
  ? [canonical.value, ...extraInclude.value.filter(item => encode(item) !== encode(canonical.value!))]
  : extraInclude.value)
const dossierCriteria = computed(() => include.value.filter(
  (item): item is Criterion & { dimension: 'character' | 'creator' | 'series' } => item.dimension !== 'tag',
))
watch(() => route.fullPath, () => { dossierError.value = false })
async function showFacetDossier(item: typeof dossierCriteria.value[number]) {
  const dossiers = api?.dossiers
  if (!dossiers || dossierBusy.value || !canOpenDossierStudio()) return
  const origin = router.currentRoute.value
  const capture = navigation.capture()
  const isCurrent = () => router.currentRoute.value === origin
    && navigation.isCurrent(capture) && canOpenDossierStudio()
  dossierBusy.value = true
  dossierError.value = false
  try {
    const result = await dossiers.findByFacet(item.dimension, item.canonical)
    if (!isCurrent()) return
    if (!result.success) {
      dossierError.value = true
      return
    }
    if (result.item) {
      await navigation.push({ name: 'dossier-detail', params: { dossierId: result.item.id } }, capture)
      return
    }
    openDossierStudio({ facet: { ...item, label: labels.get(encode(item)) ?? item.canonical } })
  } catch {
    if (isCurrent()) dossierError.value = true
  } finally {
    dossierBusy.value = false
  }
}
const hasResults = computed(() => include.value.length > 0 || exclude.value.length > 0)
const board = ref<Summary[]>([])
const boardTotal = ref(0)
const results = ref<Result[]>([])
const resultTotal = ref(0)
const suggestions = ref<Summary[]>([])
const labels = new Map<string, string>()
const boardLoading = ref(false)
const resultLoading = ref(false)
const boardError = ref(false)
const resultError = ref(false)
const mutationError = ref(false)
const mutationBusy = ref(false)
const reload = ref(0)
const disguiseMode = ref(isDisguiseModeEnabled())
const searchDraft = ref(queryText.value)
const facetSearch = ref('')
const suggestionsOpen = ref(false)
const autocomplete = ref<HTMLElement>()

function readPage(value: unknown) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 10000 ? parsed : 1
}

function encode(item: Criterion) {
  return item.dimension + ':' + item.canonical
}

function readCriteria(value: unknown): Criterion[] {
  const values = Array.isArray(value) ? value : [value]
  return [...new Set(values)].flatMap(entry => {
    if (typeof entry !== 'string') return []
    const separator = entry.indexOf(':')
    if (separator < 1) return []
    const itemKind = kinds.find(known => known === entry.slice(0, separator))
    const itemValue = entry.slice(separator + 1)
    return itemKind && itemValue ? [{ dimension: itemKind, canonical: itemValue }] : []
  }).slice(0, 24)
}

function patchQuery(query: LocationQueryRaw, replace = false) {
  const location = { name: 'category-center', query: { ...route.query, ...query } }
  return replace ? navigation.replace(location) : navigation.push(location)
}

function clearFilters() {
  searchDraft.value = ''
  facetSearch.value = ''
  closeSuggestions()
  void navigation.push({ name: 'category-center', query: { dimension: kind.value } })
}

function openFacet(item: Criterion & { display?: string }) {
  if (item.display) labels.set(encode(item), item.display)
  void patchQuery({
    dimension: item.dimension, canonical: item.canonical,
    q: undefined, include: undefined, exclude: undefined, page: undefined,
  })
}

function setCriteria(item: Criterion & { display?: string }, mode: 'include' | 'exclude' | 'removeInclude' | 'removeExclude') {
  const key = encode(item)
  if (item.display) labels.set(key, item.display)
  const included = extraInclude.value.filter(candidate => encode(candidate) !== key).map(encode)
  const excluded = exclude.value.filter(candidate => encode(candidate) !== key).map(encode)
  const isCanonical = canonical.value && encode(canonical.value) === key
  if (mode === 'include' && !isCanonical) included.push(key)
  if (mode === 'exclude') excluded.push(key)
  void patchQuery({
    canonical: isCanonical && (mode === 'exclude' || mode === 'removeInclude') ? undefined : route.query.canonical,
    include: included.length ? included : undefined,
    exclude: excluded.length ? excluded : undefined,
    page: undefined,
  })
  if (suggestionsOpen.value) autocomplete.value?.querySelector('input')?.focus()
  closeSuggestions()
}

function closeSuggestions() {
  suggestionsOpen.value = false
}

function dismissOutside(event: Event) {
  if (event.target instanceof Node && !autocomplete.value?.contains(event.target)) closeSuggestions()
}

function dismissOnBlur(event: FocusEvent) {
  if (!(event.relatedTarget instanceof Node) || !autocomplete.value?.contains(event.relatedTarget)) closeSuggestions()
}

function hideDiscovery() {
  disguiseMode.value = true
  labels.clear()
  board.value = []
  suggestions.value = []
  results.value = []
  searchDraft.value = ''
  facetSearch.value = ''
  closeSuggestions()
  if (hasResults.value || queryText.value) {
    void patchQuery({ canonical: undefined, include: undefined, exclude: undefined, q: undefined, page: undefined }, true)
  }
}

function refreshDisguise() {
  if (isDisguiseModeEnabled()) hideDiscovery()
  else disguiseMode.value = false
}

onMounted(() => {
  window.addEventListener('disguise-mode-changed', refreshDisguise)
  document.addEventListener('pointerdown', dismissOutside)
  refreshDisguise()
})
onBeforeUnmount(() => {
  window.removeEventListener('disguise-mode-changed', refreshDisguise)
  document.removeEventListener('pointerdown', dismissOutside)
})

watch(queryText, value => { searchDraft.value = value })
watch(() => props.dimension, () => { facetSearch.value = ''; closeSuggestions() })
watch(searchDraft, (value, _old, cleanup) => {
  if (value.trim() === queryText.value) return
  const timer = setTimeout(() => {
    void patchQuery({ q: value.trim() || undefined, page: undefined, boardPage: undefined }, true)
  }, 220)
  cleanup(() => clearTimeout(timer))
})

watch([kind, queryText, boardPage, boardSort, hasResults, disguiseMode, reload], async (_value, _old, cleanup) => {
  let current = true
  cleanup(() => { current = false })
  board.value = []
  boardTotal.value = 0
  boardError.value = false
  boardLoading.value = false
  if (hasResults.value || disguiseMode.value) return
  boardLoading.value = true
  try {
    const response = await api.facetsListSummary?.({
      dimension: kind.value, query: queryText.value,
      sortBy: boardSort.value,
      offset: (boardPage.value - 1) * PAGE_SIZE, limit: PAGE_SIZE,
    })
    if (!current) return
    if (response?.success === false && response.error === 'DISGUISE_ACTIVE') hideDiscovery()
    else if (response?.success) {
      board.value = response.items
      boardTotal.value = response.total
    } else boardError.value = true
  } catch {
    if (current) boardError.value = true
  } finally {
    if (current) boardLoading.value = false
  }
}, { immediate: true })

watch([include, exclude, queryText, page, resultSort, resourceType, disguiseMode, reload], async (_value, _old, cleanup) => {
  let current = true
  cleanup(() => { current = false })
  results.value = []
  resultTotal.value = 0
  resultError.value = false
  resultLoading.value = false
  if (!hasResults.value || disguiseMode.value) return
  resultLoading.value = true
  try {
    const response = await api.facetsQueryResources?.({
      keyword: queryText.value, include: include.value, exclude: exclude.value,
      resourceTypes: resourceType.value ? [resourceType.value] : undefined,
      sortBy: resultSort.value,
      offset: (page.value - 1) * PAGE_SIZE, limit: PAGE_SIZE,
    })
    if (!current) return
    if (response?.success === false && response.error === 'DISGUISE_ACTIVE') hideDiscovery()
    else if (response?.success && response.items.some(item => item.masked)) hideDiscovery()
    else if (response?.success) {
      results.value = response.items
      resultTotal.value = response.total
    } else resultError.value = true
  } catch {
    if (current) resultError.value = true
  } finally {
    if (current) resultLoading.value = false
  }
}, { immediate: true })

watch([facetSearch, suggestionsOpen, disguiseMode, reload], (_value, _old, cleanup) => {
  suggestions.value = []
  if (!suggestionsOpen.value || disguiseMode.value || !facetSearch.value.trim()) return
  let current = true
  const timer = setTimeout(async () => {
    try {
      const response = await api.facetsListSummary?.({ query: facetSearch.value.trim(), limit: 8 })
      if (!current) return
      if (response?.success === false && response.error === 'DISGUISE_ACTIVE') hideDiscovery()
      else if (response?.success) suggestions.value = response.items
    } catch {
      if (current) suggestions.value = []
    }
  }, 180)
  cleanup(() => { current = false; clearTimeout(timer) })
})

async function mutate(item: Summary, nextKind?: Criterion['dimension']) {
  if (disguiseMode.value || mutationBusy.value) return
  mutationBusy.value = true
  mutationError.value = false
  try {
    const response = nextKind
      ? await api.facetsReclassify?.({ dimension: 'tag', canonical: item.canonical, targetDimension: nextKind })
      : await api.facetsPin?.({ dimension: item.dimension, canonical: item.canonical, pinned: !item.pinned })
    if (response?.success === false && response.error === 'DISGUISE_ACTIVE') hideDiscovery()
    else if (response?.success) reload.value += 1
    else mutationError.value = true
  } catch {
    mutationError.value = true
  } finally {
    mutationBusy.value = false
  }
}
</script>

<template>
  <section class="facet-portal" data-testid="category-discovery-portal">
    <AppPageHeader :title="t('title')" :description="t('hint')" icon="category-center">
      <template v-if="!disguiseMode" #actions>
        <AppSearchField
          v-model="searchDraft"
          class="facet-board-search"
          input-test-id="facet-board-search"
          :ariaLabel="t('search')"
          :placeholder="t('search')"
          :clear-label="t('remove')"
        />
      </template>
    </AppPageHeader>

    <template v-if="!disguiseMode">
      <div class="facet-toolbar">
        <div ref="autocomplete" class="facet-autocomplete" @keydown.esc.stop="closeSuggestions" @focusout="dismissOnBlur">
          <input
            v-model="facetSearch"
            type="search"
            :aria-label="t('add')"
            :placeholder="t('add')"
            aria-controls="category-facet-suggestions"
            data-testid="facet-autocomplete"
            @input="suggestionsOpen = true"
            @focus="suggestionsOpen = true"
          />
          <ul v-show="suggestionsOpen && suggestions.length" id="category-facet-suggestions" class="facet-suggestions">
            <li v-for="item in suggestions" :key="encode(item)">
              <span>{{ t(dimensionByKind[item.dimension]) }} · {{ item.display }}</span>
              <AppButton size="sm" variant="soft" :aria-label="t('include') + ' ' + item.display" @click="setCriteria(item, 'include')">{{ t('include') }}</AppButton>
              <AppButton size="sm" variant="soft" :aria-label="t('exclude') + ' ' + item.display" @click="setCriteria(item, 'exclude')">{{ t('exclude') }}</AppButton>
            </li>
          </ul>
        </div>
        <label v-if="!hasResults" class="facet-sort">
          <span>{{ t('sort') }}</span>
          <AppSelect
            :model-value="boardSort"
            :options="[
              { value: 'count', label: t('count') },
              { value: 'name', label: t('alphabetical') },
              { value: 'recent', label: t('recent') },
            ]"
            size="sm"
            @update:model-value="patchQuery({ boardSort: $event, boardPage: undefined })"
          />
        </label>
      </div>

      <p v-if="dossierError" role="alert">{{ studioText('failure') }}</p>
      <ul v-if="hasResults" class="facet-active" data-testid="facet-active-filters">
        <li>
          <AppButton size="sm" variant="soft" pill @click="clearFilters">{{ t('clearFilters') }}</AppButton>
        </li>
        <li v-for="item in include" :key="'include-' + encode(item)">
          <AppButton size="sm" variant="soft" pill :aria-label="t('remove') + ' ' + t('include') + ' ' + (labels.get(encode(item)) ?? item.canonical)" @click="setCriteria(item, 'removeInclude')">
            {{ t('include') }} · {{ t(dimensionByKind[item.dimension]) }} · {{ labels.get(encode(item)) ?? item.canonical }} <span aria-hidden="true">×</span>
          </AppButton>
        </li>
        <li v-for="item in dossierCriteria" v-show="canOpenDossierStudio()" :key="'dossier-' + encode(item)">
          <AppButton size="sm" variant="soft" icon="archive" pill :disabled="dossierBusy" @click="showFacetDossier(item)">
            {{ studioText('facet') }} · {{ labels.get(encode(item)) ?? item.canonical }}
          </AppButton>
        </li>
        <li v-for="item in exclude" :key="'exclude-' + encode(item)">
          <AppButton size="sm" variant="soft" pill :aria-label="t('remove') + ' ' + t('exclude') + ' ' + (labels.get(encode(item)) ?? item.canonical)" @click="setCriteria(item, 'removeExclude')">
            {{ t('exclude') }} · {{ t(dimensionByKind[item.dimension]) }} · {{ labels.get(encode(item)) ?? item.canonical }} <span aria-hidden="true">×</span>
          </AppButton>
        </li>
      </ul>
    </template>

    <FacetResultGallery
      v-if="hasResults && !disguiseMode"
      :items="results"
      :loading="resultLoading"
      :error="resultError"
      :page="page"
      :page-size="PAGE_SIZE"
      :total="resultTotal"
      :resource-type="resourceType"
      :sort="resultSort"
      :disguise-mode="disguiseMode"
      @update:page="patchQuery({ page: String($event) })"
      @update:resource-type="patchQuery({ type: $event || undefined, page: undefined })"
      @update:sort="patchQuery({ sort: $event, page: undefined })"
      @retry="reload += 1"
    />
    <AppStateBlock v-else-if="boardLoading" state="loading" />
    <AppStateBlock v-else-if="boardError" state="error" :title="t('error')" :action-label="t('retry')" @action="reload += 1" />
    <AppStateBlock v-else-if="disguiseMode || !board.length" state="empty" :title="t('empty')" icon="category-center" />
    <FacetDiscoveryBoard
      v-else
      :dimension="dimension"
      :items="board"
      :busy="mutationBusy"
      @open="openFacet"
      @include="setCriteria($event, 'include')"
      @exclude="setCriteria($event, 'exclude')"
      @pin="mutate"
      @reclassify="mutate"
    />
    <p v-if="mutationError" role="alert">{{ t('mutationError') }}</p>
    <div v-if="!hasResults && !disguiseMode && (boardPage > 1 || boardTotal > PAGE_SIZE)" class="facet-pager">
      <AppButton size="sm" variant="soft" :disabled="boardPage === 1" @click="patchQuery({ boardPage: String(boardPage - 1) })">{{ t('previous') }}</AppButton>
      <span>{{ boardPage }}</span>
      <AppButton size="sm" variant="soft" :disabled="boardPage * PAGE_SIZE >= boardTotal" @click="patchQuery({ boardPage: String(boardPage + 1) })">{{ t('next') }}</AppButton>
    </div>
  </section>
</template>

<style scoped>
.facet-portal {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: var(--spacing-lg);
}
.facet-toolbar, .facet-pager, .facet-active {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  margin-block: var(--spacing-md);
}
.facet-board-search { min-inline-size: min(100%, 16rem); }
.facet-active, .facet-suggestions { list-style: none; padding: 0; }
.facet-autocomplete { position: relative; flex: 0 1 25rem; min-width: min(100%, 14rem); }
.facet-autocomplete input {
  box-sizing: border-box;
  inline-size: 100%;
  min-block-size: var(--control-min-block-size, 36px);
  padding-inline: var(--control-padding-inline, 12px);
  border: 1px solid var(--border-color-input, var(--border-color));
  border-radius: var(--radius-md, 9px);
  background: var(--bg-input);
  color: var(--text-primary);
  font: inherit;
}
.facet-autocomplete input::placeholder { color: var(--text-secondary); opacity: 1; }
.facet-autocomplete input:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
@media (pointer: coarse) {
  .facet-autocomplete input { min-block-size: 44px; }
}
.facet-sort {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-sm);
  max-inline-size: 100%;
  min-inline-size: 0;
  margin-inline-start: auto;
}
.facet-sort > span { flex: none; white-space: nowrap; }
.facet-sort :deep(.fun-select) { inline-size: auto; }
.facet-suggestions {
  position: absolute;
  inset-inline: 0;
  top: 100%;
  z-index: 5;
  max-block-size: 20rem;
  overflow: auto;
  margin: var(--spacing-xs) 0;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  box-shadow: var(--shadow-md);
}
.facet-suggestions li { display: flex; align-items: center; flex-wrap: wrap; gap: var(--spacing-xs); padding: var(--spacing-sm); }
.facet-suggestions span { flex: 1 1 8rem; overflow-wrap: anywhere; }
.facet-active li, .facet-active :deep(.fun-button) { min-inline-size: 0; max-inline-size: 100%; }
.facet-active :deep(.fun-button) {
  height: auto;
  min-height: var(--button-height, 30px);
  padding-block: 4px;
}
.facet-active :deep(.fun-button__content) {
  min-inline-size: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}
@media (pointer: coarse) {
  .facet-active :deep(.fun-button) { min-height: 44px; }
}
.facet-pager { justify-content: center; }
</style>
