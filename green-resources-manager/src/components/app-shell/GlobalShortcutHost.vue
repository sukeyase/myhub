<template>
  <QuickLookModal
    v-if="quickLook.isOpen.value"
    :visible="quickLook.isOpen.value"
    :current-item="quickLook.currentItem.value"
    :current-index="quickLook.currentIndex.value"
    :item-count="quickLook.itemCount.value"
    :return-focus="quickLookReturnFocus"
    @close="quickLook.close"
    @open="openQuickLookCurrent"
  />
  <GlobalCommandPalette
    :visible="paletteVisible"
    :query="paletteQuery"
    :pages="pageEntries"
    :categories="categoryEntries"
    :recent="recentEntries"
    :resources="globalSearchEntries"
    :dossiers="dossierEntries"
    :loading-recent="recentLoading && !disguiseMode"
    :search-failed="false"
    :return-focus="paletteReturnFocus"
    @update:query="paletteQuery = $event"
    @close="closePalette"
    @select="selectPaletteEntry"
  />
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import GlobalCommandPalette from '../GlobalCommandPalette.vue'
import type { CommandPaletteEntry } from '../../types/command-palette'
import { useQuickLookContext } from '../../composables/useQuickLookContext'
import { useHomeRecentEntries, type HomeRecentEntry } from '../../composables/useHomeRecentEntries'
import { decorateResourcePages } from '../../composables/useCategoryRegistryOverlay'
import { createResourceReference } from '../../utils/resourceReference'
import { isKnownCategoryIdShape } from '../../utils/categoryRoute'
import { resolveIconKey } from '../../utils/iconRegistry'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'
import { hasBlockingShortcutOverlay, isQuickLookControlTarget, isQuickLookEditorOrReaderTarget } from '../../utils/quickLookShortcutGuards'
import type { PageConfig } from '../../types/page'
import type { CategoryRecord } from '../../types/category'

export interface ShortcutNavigationTarget {
  kind: 'page' | 'category' | 'search' | 'recent' | 'dossier'
  dossierId?: string
  pageId?: string
  categoryId?: string
  keyword?: string
  resourceId?: string
  resourceType?: string
}

interface Props {
  enabled: boolean
  pages: PageConfig[]
  registryCategories: CategoryRecord[] | null
  navigateTarget: (target: ShortcutNavigationTarget) => void | Promise<void>
}

const props = withDefaults(defineProps<Props>(), { registryCategories: null })
const { t } = useI18n()
const quickLook = useQuickLookContext()
const quickLookReturnFocus = ref<HTMLElement | null>(null)
// Card handlers can open Quick Look without going through the global key handler.
watch(quickLook.isOpen, open => {
  if (!open) quickLookReturnFocus.value = null
}, { flush: 'sync' })
const paletteVisible = ref(false)
const paletteQuery = ref('')
const paletteReturnFocus = ref<HTMLElement | null>(null)
const disguiseMode = ref(isDisguiseModeEnabled())
const recent = useHomeRecentEntries({ limit: 8, fallbackToVisitedSessions: false })
const QuickLookModal = defineAsyncComponent(() => import('../QuickLookModal.vue'))
let paletteNavigationEpoch = 0
let removeGlobalKeydown: (() => void) | null = null
let removeDisguiseListeners: (() => void) | null = null

const visiblePages = computed(() => decorateResourcePages(
  props.pages.filter(page => !page.isHidden),
  props.registryCategories,
))

function matchesQuery(query: string, ...values: Array<string | undefined>): boolean {
  const needle = query.trim().normalize('NFC').toLocaleLowerCase()
  if (!needle) return true
  return values.some(value => (value ?? '').normalize('NFC').toLocaleLowerCase().includes(needle))
}

const pageEntries = computed<CommandPaletteEntry[]>(() => visiblePages.value
  .filter(page => matchesQuery(paletteQuery.value, page.name, page.description))
  .map(page => ({
    kind: 'page',
    key: page.id,
    title: page.name,
    subtitle: page.description,
    icon: resolveIconKey(page.icon),
    payload: { pageId: page.id },
  })))

const visibleCustomCategoryRecords = computed(() => (props.registryCategories ?? [])
  .filter(category => category.kind === 'custom' && !category.isHidden)
  .sort((left, right) => left.sortOrder !== right.sortOrder
    ? left.sortOrder - right.sortOrder
    : left.id.localeCompare(right.id)))

const categoryEntries = computed<CommandPaletteEntry[]>(() => visibleCustomCategoryRecords.value
  .filter(category => matchesQuery(paletteQuery.value, category.displayName))
  .map(category => ({
    kind: 'category',
    key: category.id,
    title: category.displayName,
    icon: resolveIconKey(category.icon || 'folder'),
    payload: { categoryId: category.id },
  })))

function recentTitle(entry: HomeRecentEntry): string {
  return entry.name
}

const recentEntries = computed<CommandPaletteEntry[]>(() => {
  if (disguiseMode.value) return []
  return recent.entries.value
    .filter(entry => matchesQuery(paletteQuery.value, recentTitle(entry), entry.canonicalType, entry.format))
    .map(entry => ({
      kind: 'recent',
      key: entry.key,
      title: entry.name,
      subtitle: [t(entry.typeLabelKey || 'home.typeOther'), entry.format].filter(Boolean).join(' · '),
      icon: resolveIconKey(entry.iconKey),
      payload: { entryKey: entry.key, resourceId: entry.resourceId, resourceType: entry.canonicalType, pageId: entry.pageId },
    }))
})

const globalSearchEntries = computed<CommandPaletteEntry[]>(() => {
  const keyword = paletteQuery.value.trim()
  if (!keyword || keyword.length > 128) return []
  return [{
    kind: 'resource',
    key: 'global-search',
    title: t('app.commandPalette.searchAll', { keyword }),
    icon: 'search',
    payload: { keyword },
  }]
})

const dossierResults = ref<CommandPaletteEntry[]>([])
const dossierEntries = computed<CommandPaletteEntry[]>(() => {
  const title = t('common.dossiers.command')
  const center: CommandPaletteEntry = { kind: 'dossier', key: 'center', title, icon: 'archive', payload: null }
  return [
    ...(matchesQuery(paletteQuery.value, title, t('common.dossiers.title')) ? [center] : []),
    ...dossierResults.value,
  ]
})

watch([paletteVisible, paletteQuery, disguiseMode], ([visible, rawQuery, disguised], _, cleanup) => {
  dossierResults.value = []
  const query = rawQuery.trim()
  if (!visible || disguised || !query || query.length > 128) return
  let current = true
  const timer = window.setTimeout(() => { void search() }, 120)
  cleanup(() => {
    current = false
    window.clearTimeout(timer)
  })

  async function search() {
    try {
      const result = await window.electronAPI?.dossiers?.list({ query, limit: 20 })
      if (!current || !result?.success) return
      dossierResults.value = result.items.map(item => ({
        kind: 'dossier',
        key: item.id,
        title: item.title,
        subtitle: item.aliases.join(' · ') || item.subtitle,
        icon: 'archive',
        payload: item.id,
      }))
    } catch {
      // Other command groups remain available.
    }
  }
}, { flush: 'sync' })

const recentLoading = computed(() => recent.loading.value)

function openPalette(): void {
  if (!props.enabled || paletteVisible.value || quickLook.isOpen.value || hasBlockingShortcutOverlay(false)) return
  paletteNavigationEpoch += 1
  paletteReturnFocus.value = document.activeElement instanceof HTMLElement ? document.activeElement : null
  paletteQuery.value = ''
  paletteVisible.value = true
  if (!disguiseMode.value) void recent.load()
}

function closePalette(): void {
  paletteNavigationEpoch += 1
  paletteVisible.value = false
}

function openQuickLookSelected(target: EventTarget | null): boolean {
  if (isQuickLookControlTarget(target)) return false
  const opened = quickLook.openSelected()
  if (!opened) return false
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const selectedCard = active && active !== document.body && active.matches('[data-quicklook-selectable="true"]')
    ? active
    : document.querySelector<HTMLElement>('[data-quicklook-selectable="true"][aria-current="true"], [data-quicklook-selectable="true"][aria-selected="true"], [data-quicklook-current="true"]')
  quickLookReturnFocus.value = selectedCard ?? (active && active !== document.body
    ? active
    : null)
  return true
}

function handleGlobalKeydown(event: KeyboardEvent): void {
  if (!props.enabled || event.defaultPrevented) return
  if (event.isComposing || event.keyCode === 229) return
  const target = event.target

  if (quickLook.isOpen.value) {
    if (hasBlockingShortcutOverlay(true)) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      quickLook.close()
      return
    }
    const inQuickLook = target instanceof Element && Boolean(target.closest('.quicklook-modal__content'))
    if (!inQuickLook) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (isQuickLookControlTarget(target, false)) return
      event.preventDefault()
      event.stopPropagation()
      quickLook.move(event.key === 'ArrowRight' ? 1 : -1)
      return
    }
    if (event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space') {
      if (!isQuickLookControlTarget(target)) {
        event.preventDefault()
        event.stopPropagation()
        quickLook.close()
      }
    }
    return
  }

  if (event.ctrlKey && !event.altKey && !event.metaKey && (event.key.toLowerCase() === 'k' || event.code === 'KeyK')) {
    if (hasBlockingShortcutOverlay(false) || isQuickLookEditorOrReaderTarget(target)) return
    event.preventDefault()
    event.stopPropagation()
    openPalette()
    return
  }
  if (hasBlockingShortcutOverlay(false) || isQuickLookControlTarget(target)) return
  if (event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space') {
    if (target instanceof Element && target.closest('[data-quicklook-selectable="true"]')) return
    if (!openQuickLookSelected(target)) return
    event.preventDefault()
    event.stopPropagation()
  }
}

function openQuickLookCurrent(mode: 'internal' | 'system'): void {
  void quickLook.openCurrent(mode)
}

async function selectPaletteEntry(entry: CommandPaletteEntry): Promise<void> {
  if (!paletteVisible.value) return
  const permittedDossier = entry.kind === 'dossier' && dossierEntries.value.includes(entry)
  const epoch = ++paletteNavigationEpoch
  paletteVisible.value = false
  await nextTick()
  if (epoch !== paletteNavigationEpoch || paletteVisible.value) return

  if (entry.kind === 'dossier') {
    if (!permittedDossier || (entry.payload && disguiseMode.value)) return
    await props.navigateTarget({ kind: 'dossier', dossierId: typeof entry.payload === 'string' ? entry.payload : undefined })
  } else if (entry.kind === 'page') {
    const pageId = (entry.payload as { pageId?: unknown } | null)?.pageId
    if (typeof pageId !== 'string' || !visiblePages.value.some(page => page.id === pageId)) return
    await props.navigateTarget({ kind: 'page', pageId })
  } else if (entry.kind === 'category') {
    const categoryId = (entry.payload as { categoryId?: unknown } | null)?.categoryId
    if (typeof categoryId !== 'string' || !visibleCustomCategoryRecords.value.some(category => category.id === categoryId)) return
    await props.navigateTarget({ kind: 'category', categoryId })
  } else if (entry.kind === 'recent') {
    if (disguiseMode.value) return
    const payload = entry.payload as { entryKey?: unknown; resourceId?: unknown; resourceType?: unknown; pageId?: unknown } | null
    if (!payload || typeof payload.entryKey !== 'string' || !recent.entries.value.some(row => row.key === payload.entryKey)) return
    if (typeof payload.resourceId !== 'string' || typeof payload.resourceType !== 'string' || typeof payload.pageId !== 'string') return
    const reference = createResourceReference(payload.resourceId, payload.resourceType, payload.pageId)
    if (!reference || !isKnownCategoryIdShape(reference.pageId)) return
    await props.navigateTarget({
      kind: 'recent',
      resourceId: reference.resourceId,
      resourceType: reference.resourceType,
      pageId: reference.pageId,
    })
  } else if (entry.kind === 'resource') {
    const payload = entry.payload as { keyword?: unknown } | null
    const keyword = typeof payload?.keyword === 'string' ? payload.keyword.trim() : ''
    if (!keyword || keyword !== paletteQuery.value.trim()) return
    await props.navigateTarget({ kind: 'search', keyword })
  }
}

function refreshDisguiseMode(): void {
  disguiseMode.value = isDisguiseModeEnabled()
}

onMounted(() => {
  const keydown = (event: KeyboardEvent) => handleGlobalKeydown(event)
  document.addEventListener('keydown', keydown)
  removeGlobalKeydown = () => document.removeEventListener('keydown', keydown)
  window.addEventListener('disguise-mode-changed', refreshDisguiseMode)
  window.addEventListener('storage', refreshDisguiseMode)
  removeDisguiseListeners = () => {
    window.removeEventListener('disguise-mode-changed', refreshDisguiseMode)
    window.removeEventListener('storage', refreshDisguiseMode)
  }
})

onBeforeUnmount(() => {
  removeGlobalKeydown?.()
  removeGlobalKeydown = null
  removeDisguiseListeners?.()
  removeDisguiseListeners = null
  recent.dispose()
  quickLook.close()
})

</script>
