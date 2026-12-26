<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import AppButton from '../common/AppButton.vue'
import AppIcon from '../common/AppIcon.vue'
import AppModal from '../common/AppModal.vue'
import AppPagination from '../common/AppPagination.vue'
import CatalogFiltersPanel from './CatalogFilters.vue'
import CatalogInspector from './CatalogInspector.vue'
import {
  catalogKey, catalogRequest, catalogStatus, catalogType, openCatalogSession, retireCatalogSession,
  type CatalogAction, type CatalogFilters, type CatalogItem, type CatalogRef, type CatalogResult,
  type CatalogSession, type SavedFilter,
} from '../../services/catalogClient'
import { librarySessionKey } from '../../services/librarySession'
import { toggleFavorite } from '../../services/favoriteService'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'

const props = defineProps<{ open: boolean; afterTagsCommit?: (refs: CatalogRef[]) => Promise<void> }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const pageSize = 24
const selectedLimit = 200
const session = shallowRef<CatalogSession>()
const layer = ref<HTMLElement>()
const queryForm = shallowRef<CatalogFilters>({})
const applied = shallowRef<CatalogFilters>({})
const saved = ref<SavedFilter[]>([])
const items = ref<CatalogItem[]>([])
const selected = ref(new Map<string, CatalogItem>())
const selection = computed(() => [...selected.value.values()])
const page = ref(1)
const total = ref(0)
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))
const statistics = shallowRef<Extract<CatalogResult<'statistics'>, { ok: true }>>()
const listMode = ref(true)
const opening = ref(false)
const calls = ref(0)
const activeQuery = shallowRef<{ progressive: boolean; filtersKey: string }>()
const querying = computed(() => Boolean(activeQuery.value))
const counting = ref(false)
const readingSaved = ref(false)
const busy = computed(() => opening.value || querying.value || readingSaved.value || calls.value > 0)
const searchDisabled = computed(() => !session.value || opening.value || calls.value > 0 ||
  (activeQuery.value !== undefined && !activeQuery.value.progressive))
const loaded = ref(false)
const failure = ref('')
const queryFailed = ref(false)
const savedFailed = ref(false)
const visible = ref(false)
let epoch = 0
let savedStarted = false
let opener: HTMLElement | null = null

function reset() {
  epoch++
  session.value = undefined
  queryForm.value = {}
  applied.value = {}
  saved.value = []
  items.value = []
  selected.value = new Map()
  statistics.value = undefined
  page.value = 1
  total.value = 0
  calls.value = 0
  activeQuery.value = undefined
  readingSaved.value = false
  savedStarted = false
  counting.value = false
  opening.value = false
  loaded.value = false
  failure.value = ''
  queryFailed.value = false
  savedFailed.value = false
}
const isCurrent = (generation: number) => generation === epoch && visible.value && !isDisguiseModeEnabled()

function invalidate() {
  retireCatalogSession()
  const wasVisible = visible.value
  visible.value = false
  reset()
  if (wasVisible) emit('update:open', false)
}

function disguiseChanged() {
  if (isDisguiseModeEnabled()) invalidate()
}

watch(librarySessionKey, invalidate, { flush: 'sync' })
onMounted(() => {
  window.addEventListener('disguise-mode-changed', disguiseChanged)
  window.addEventListener('storage', disguiseChanged)
})
onBeforeUnmount(() => {
  epoch++
  window.removeEventListener('disguise-mode-changed', disguiseChanged)
  window.removeEventListener('storage', disguiseChanged)
})

function reportFailure(code?: string) {
  const messages: Record<string, string> = {
    FIELD_LOCKED: '所选资源中有标签已锁定。检查字段锁后重试。',
    RESOURCE_NOT_FOUND: '资源已变化。重新查询后重试。',
    INVALID_INPUT: '请检查输入后重试。',
    CATALOG_INVALID_INPUT: '请检查输入后重试。',
    CATALOG_MONITOR_INPUT: '请选择有效的资源后重试。',
  }
  failure.value = (code && messages[code]) || '操作暂未完成，请重试。'
}

function sessionEnded() {
  reset()
  failure.value = '资料库会话已结束，请重新连接。'
}

async function request<A extends CatalogAction>(
  action: A, input: Record<string, unknown> = {},
): Promise<CatalogResult<A> | undefined> {
  const active = session.value
  if (!active) return
  const start = epoch
  calls.value++
  failure.value = ''
  try {
    const result = await catalogRequest(active, action, input)
    if (!isCurrent(start) || session.value !== active) return
    if (result.ok === false) {
      if (result.code === 'CATALOG_SESSION_ENDED') {
        sessionEnded()
        return
      }
      reportFailure(result.code)
    }
    return result
  } finally {
    if (isCurrent(start)) calls.value--
  }
}

function filtersKey(filters: CatalogFilters) {
  return JSON.stringify(Object.entries(filters).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => [key, Array.isArray(value) ? [...value].sort() : value]))
}

async function query(pageNumber: number, filters = applied.value, progressive = false): Promise<void> {
  const active = session.value
  if (!active || (activeQuery.value && !(progressive && activeQuery.value.progressive))) return
  const start = epoch
  const run = { progressive, filtersKey: filtersKey(filters) }
  const current = () => isCurrent(start) && activeQuery.value === run
  const fetchPage = async (input: Record<string, unknown>) => {
    const result = await catalogRequest(active, 'query', input, current)
    if (!current()) return
    if (result.ok === false) {
      if (result.code === 'CATALOG_SESSION_ENDED') sessionEnded()
      else reportFailure(result.code)
    }
    return result
  }
  let retryPage: number | undefined
  activeQuery.value = run
  counting.value = false
  queryFailed.value = false
  failure.value = ''
  try {
    let result = await fetchPage({ filters, page: pageNumber, pageSize, ...(progressive ? { progressive: true } : {}) })
    if (!current()) return
    if (result?.ok && result.partial === true && progressive && result.continuationId) {
      counting.value = true
      items.value = result.items
      result = await fetchPage({ continuationId: result.continuationId })
      if (!current()) return
    }
    if (!result?.ok || result.partial === true || !Number.isFinite(result.total)) {
      if (counting.value) items.value = []
      queryFailed.value = true
      return
    }
    const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize))
    if (pageNumber > lastPage) {
      retryPage = lastPage
    } else {
      items.value = result.items
      for (const item of result.items) {
        const key = catalogKey(item.ref)
        if (selected.value.has(key)) selected.value.set(key, item)
      }
      page.value = result.page
      total.value = result.total
      loaded.value = true
    }
  } finally {
    if (current()) {
      counting.value = false
      activeQuery.value = undefined
      if (!savedStarted) {
        savedStarted = true
        void loadSaved()
      }
    }
  }
  if (retryPage !== undefined) await query(retryPage, filters)
}

async function loadSaved() {
  const active = session.value
  if (!active || readingSaved.value) return
  const start = epoch
  const current = () => isCurrent(start)
  readingSaved.value = true
  try {
    const result = await catalogRequest(active, 'savedFilters', {}, current)
    if (!current()) return
    if (result.ok === false && result.code === 'CATALOG_SESSION_ENDED') {
      sessionEnded()
      return
    }
    savedFailed.value = !result.ok
    if (result.ok) saved.value = result.items
  } finally {
    if (current()) readingSaved.value = false
  }
}

async function connect() {
  if (!visible.value || opening.value) return
  const start = epoch
  opening.value = true
  failure.value = ''
  try {
    const result = await openCatalogSession()
    if (!isCurrent(start)) return
    if (result.ok === false) {
      failure.value = '暂时无法访问目录，请重试。'
      return
    }
    session.value = result
    opening.value = false
    void query(1, applied.value, true)
  } finally {
    if (isCurrent(start)) opening.value = false
  }
}

async function visibility(open: boolean) {
  if (open) {
    if (isDisguiseModeEnabled()) {
      invalidate()
      emit('update:open', false)
      return
    }
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    visible.value = true
    void nextTick(() => layer.value?.focus())
    await connect()
    return
  }
  visible.value = false
  reset()
  const focus = opener
  opener = null
  await nextTick()
  if (focus?.isConnected) focus.focus()
}
watch(() => props.open, visibility, { immediate: true, flush: 'sync' })

function dismiss() { emit('update:open', false) }

function handleKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    dismiss()
  } else if (event.key === 'Tab') {
    const controls = [...(layer.value?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]',
    ) ?? [])].filter(element => {
      const collapsed = element.closest('details:not([open])')
      return !collapsed || element === collapsed.querySelector('summary')
    })
    const first = controls[0]
    const last = controls[controls.length - 1]
    if (!first || !last) return
    if (event.shiftKey && (document.activeElement === first || document.activeElement === layer.value)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === layer.value)) {
      event.preventDefault()
      first.focus()
    }
  }
}

async function search(filters: CatalogFilters) {
  if (searchDisabled.value) return
  queryForm.value = { ...filters }
  if (activeQuery.value?.filtersKey === filtersKey(filters)) return
  applied.value = queryForm.value
  statistics.value = undefined
  items.value = []
  loaded.value = false
  page.value = 1
  total.value = 0
  await query(1, applied.value, true)
}
async function saveFilter(name: string, filters: CatalogFilters, filterId?: string) {
  const result = await request('saveFilter', filterId ? { name, filters, filterId } : { name, filters })
  if (result?.ok) await loadSaved()
}
async function removeFilter(filterId: string) {
  const result = await request('deleteFilter', { filterId })
  if (result?.ok) await loadSaved()
}
async function loadStatistics() {
  const result = await request('statistics', { filters: applied.value })
  if (result?.ok) statistics.value = result
}

function toggleSelection(item: CatalogItem) {
  if (busy.value) return
  const key = catalogKey(item.ref)
  if (selected.value.has(key)) selected.value.delete(key)
  else if (selected.value.size < selectedLimit) selected.value.set(key, item)
}

async function refresh() {
  await query(page.value)
  if (statistics.value) await loadStatistics()
}

async function favorite(item: CatalogItem) {
  if (busy.value || !session.value || session.value.libraryId !== item.ref.libraryId) return
  const start = epoch
  calls.value++
  failure.value = ''
  try {
    const result = await toggleFavorite({ id: item.ref.resourceId, resourceType: item.ref.resourceType, isFavorite: item.favorite })
    if (!isCurrent(start)) return
    item.favorite = result.isFavorite
    await refresh()
  } catch {
    if (isCurrent(start)) reportFailure()
  } finally {
    if (isCurrent(start)) calls.value--
  }
}

async function tagsCommitted(refs: CatalogRef[]) {
  const start = epoch
  try {
    await props.afterTagsCommit?.(refs)
  } catch {
    if (isCurrent(start)) failure.value = '标签已保存。当前资源页暂未刷新。'
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="visible" ref="layer" role="dialog" aria-modal="true" aria-label="整理资料库"
      tabindex="-1" data-testid="catalog-workspace" @keydown="handleKey">
      <AppModal :model-value="true" title="整理资料库" max-width="72rem" @update:model-value="dismiss">
        <div class="catalog-workspace">
          <p v-if="opening && !counting && !loaded && !queryFailed" role="status">正在读取资料库…</p>
          <div v-if="failure" role="alert" class="catalog-message">{{ failure }}</div>
          <AppButton v-if="!session && !opening" size="sm" type="primary" @click="connect">重新连接</AppButton>
          <div v-if="session" class="catalog-layout">
            <section class="catalog-results" aria-label="筛选和结果">
              <CatalogFiltersPanel :filters="queryForm" :saved="saved" :busy="busy" :search-disabled="searchDisabled"
                @search="search" @restore="search($event.filters)" @save="saveFilter" @remove="removeFilter" />
              <AppButton v-if="savedFailed" size="sm" :disabled="busy" @click="loadSaved">重试读取已保存筛选</AppButton>

              <div class="catalog-controls catalog-result-controls">
                <AppButton size="sm" :aria-pressed="listMode" @click="listMode = true">列表</AppButton>
                <AppButton size="sm" :aria-pressed="!listMode" @click="listMode = false">卡片</AppButton>
                <AppButton size="sm" :disabled="busy" @click="loadStatistics">查看统计</AppButton>
                <AppButton v-if="selection.length" size="sm" :disabled="busy" @click="selected.clear()">清空选择</AppButton>
              </div>
              <section v-if="statistics" class="catalog-panel" aria-label="统计">
                <p>命中 {{ statistics.total }} 项 · 收藏 {{ statistics.favorites }} 项</p>
                <p v-if="Object.keys(statistics.byType).length">{{ Object.entries(statistics.byType).map(([type, count]) => catalogType(type) + ' ' + count).join(' · ') }}</p>
                <p v-if="Object.keys(statistics.byAvailability).length">{{ Object.entries(statistics.byAvailability).map(([status, count]) => catalogStatus(status) + ' ' + count).join(' · ') }}</p>
              </section>

              <p v-if="queryFailed" role="status">暂时无法读取结果。</p>
              <AppButton v-if="queryFailed" size="sm" :disabled="busy" @click="query(page, applied, page === 1 && !loaded)">重试查询</AppButton>
              <p v-else-if="counting" role="status">正在统计…</p>
              <p v-else-if="loaded && !items.length" role="status">没有符合条件的资源。可以调整筛选后再查询。</p>
              <p v-else-if="!loaded && !opening && querying" role="status">正在查询…</p>
              <p v-if="selection.length >= selectedLimit" role="status">已达到 {{ selectedLimit }} 项选择上限。</p>
              <ul data-testid="catalog-results" :class="['catalog-result-list', { 'catalog-result-grid': !listMode }]" :aria-busy="busy && !counting">
                <li v-for="item in items" :key="catalogKey(item.ref)" class="catalog-panel">
                  <label class="catalog-item-name">
                    <input type="checkbox" :checked="selected.has(catalogKey(item.ref))"
                      :disabled="busy || (!selected.has(catalogKey(item.ref)) && selection.length >= selectedLimit)"
                      data-testid="catalog-select-item" @change="toggleSelection(item)" />
                    <AppIcon name="file" size="16" decorative />
                    <strong>{{ item.name || catalogType(item.ref.resourceType) }}</strong>
                  </label>
                  <p>{{ catalogType(item.ref.resourceType) }} · {{ catalogStatus(item.availability) }}<template v-if="item.favorite"> · 已收藏</template><template v-if="item.progress != null"> · {{ Math.round(item.progress) }}%</template></p>
                  <p v-if="item.tags.length">{{ item.tags.join(' · ') }}</p>
                  <p v-if="item.authors.length || item.series || item.format || item.source || item.date">
                    {{ [item.authors.join('、'), item.series, item.format, item.source, item.date].filter(Boolean).join(' · ') }}
                  </p>
                </li>
              </ul>
              <fieldset v-if="loaded && !counting" class="catalog-pagination" :disabled="busy">
                <AppPagination :current-page="page" :total-pages="totalPages"
                  :total-items="total" :page-size="pageSize" item-type="资源" @page-change="query($event)" />
              </fieldset>
            </section>
            <CatalogInspector :selected="selection" :busy="busy"
              :request="request" :refresh="refresh" :tags-committed="tagsCommitted" :favorite="favorite" />
          </div>
        </div>
      </AppModal>
    </div>
  </Teleport>
</template>

<style scoped>
.catalog-workspace { min-width: 0; overflow-wrap: anywhere; container-type: inline-size; }
.catalog-layout { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: var(--spacing-lg); align-items: start; }
.catalog-results { display: grid; gap: var(--spacing-sm); min-width: 0; }
.catalog-workspace :deep(.catalog-panel) { padding: var(--spacing-sm); border-radius: var(--radius-md); border: 1px solid var(--border-color); }
.catalog-workspace :deep(p) { margin: var(--spacing-xs) 0; }
.catalog-workspace :deep(summary) { cursor: pointer; font-weight: var(--font-weight-semibold); }
.catalog-workspace :deep(.catalog-controls) { display: flex; align-items: end; flex-wrap: wrap; gap: var(--spacing-xs); margin-block: var(--spacing-xs); }
.catalog-workspace :deep(.catalog-fields) { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); gap: var(--spacing-xs); margin-block: var(--spacing-xs); }
.catalog-workspace :deep(.catalog-controls label),
.catalog-workspace :deep(.catalog-fields label) { display: grid; gap: var(--spacing-xs); min-width: 0; }
.catalog-workspace :deep(.catalog-grow) { flex: 1 1 8rem; }
.catalog-workspace :deep(input:not([type=checkbox])),
.catalog-workspace :deep(select) {
  box-sizing: border-box; width: 100%; min-width: 0; min-height: 2rem; padding: var(--spacing-xs);
  border: 1px solid var(--border-color); border-radius: var(--radius-sm); background: var(--bg-input, var(--bg-popover));
  color: inherit; font: inherit;
}
.catalog-message { margin-block: var(--spacing-sm); color: var(--status-error, var(--text-primary)); }
.catalog-result-list { display: grid; gap: var(--spacing-xs); padding: 0; margin: 0; list-style: none; }
.catalog-result-grid { grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); }
.catalog-item-name { display: flex; align-items: center; gap: var(--spacing-xs); cursor: pointer; }
.catalog-pagination { border: 0; padding: 0; min-inline-size: 0; margin: 0; }
@container (max-width: 47rem) {
  .catalog-layout { grid-template-columns: minmax(0, 1fr); }
}
</style>
