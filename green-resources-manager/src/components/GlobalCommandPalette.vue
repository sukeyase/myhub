<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppModal from './common/AppModal.vue'
import AppIcon from './common/AppIcon.vue'
import { activateFocusTrap, getFocusableElements, isolateBackground } from '../utils/modalFocus'
import type { CommandPaletteEntry } from '../types/command-palette'

interface Props {
  visible: boolean
  query: string
  pages: CommandPaletteEntry[]
  categories: CommandPaletteEntry[]
  recent: CommandPaletteEntry[]
  resources: CommandPaletteEntry[]
  dossiers?: CommandPaletteEntry[]
  loadingRecent: boolean
  searchFailed: boolean
  returnFocus?: HTMLElement | null
}

const props = withDefaults(defineProps<Props>(), { returnFocus: null })
const emit = defineEmits<{
  'update:query': [value: string]
  close: []
  select: [entry: CommandPaletteEntry]
}>()

const { t } = useI18n()
const modalRef = ref<{ $el?: Element } | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)
const selectedEntryKey = ref<string | null>(null)
let focusRelease: (() => void) | null = null
let modalCleanup: (() => void) | null = null
let opener: HTMLElement | null = null

const isQueryActive = computed(() => props.query.trim().length > 0)
const groups = computed(() => {
  const result: Array<{ key: string; title: string; entries: CommandPaletteEntry[] }> = []
  if (props.pages.length) result.push({ key: 'pages', title: t('app.commandPalette.pages'), entries: props.pages })
  if (props.dossiers?.length) result.push({ key: 'dossiers', title: t('common.dossiers.title'), entries: props.dossiers })
  if (props.categories.length) result.push({ key: 'categories', title: t('app.commandPalette.categories'), entries: props.categories })
  if (props.recent.length || (props.loadingRecent && !isQueryActive.value)) {
    result.push({ key: 'recent', title: t('app.commandPalette.recent'), entries: props.recent })
  }
  if (props.resources.length || (props.searchFailed && isQueryActive.value)) {
    result.push({ key: 'resources', title: t('app.commandPalette.resources'), entries: props.resources })
  }
  return result
})
const flatEntries = computed(() => groups.value.flatMap(group => group.entries))
const hasAnyEntry = computed(() => flatEntries.value.length > 0)
const selectedIndex = computed(() => {
  if (!flatEntries.value.length) return -1
  const index = flatEntries.value.findIndex(entry => entryIdentity(entry) === selectedEntryKey.value)
  return index >= 0 ? index : 0
})
const activeOptionId = computed(() => {
  const entry = flatEntries.value[selectedIndex.value]
  return entry ? optionId(entry) : undefined
})

function entryIdentity(entry: CommandPaletteEntry): string {
  return `${entry.kind}::${entry.key}`
}

function optionId(entry: CommandPaletteEntry): string {
  return `global-command-option-${encodeURIComponent(entryIdentity(entry))}`
}

function modalRoot(): HTMLElement | null {
  const root = modalRef.value?.$el
  return root instanceof HTMLElement ? root : null
}

function isolatePaletteBackground(modalElement: HTMLElement): () => void {
  const appRoot = document.getElementById('app')
  if (!appRoot || !appRoot.contains(modalElement)) return () => undefined
  const teardowns: Array<() => void> = []
  let ancestor = modalElement.parentElement
  while (ancestor) {
    teardowns.push(isolateBackground({ modalElement, root: ancestor }))
    if (ancestor === appRoot) break
    ancestor = ancestor.parentElement
  }
  return () => {
    for (let index = teardowns.length - 1; index >= 0; index -= 1) teardowns[index]()
  }
}

function releaseModalFocus(restore: boolean): void {
  const ownedFocusSession = focusRelease !== null || modalCleanup !== null || opener !== null
  focusRelease?.()
  focusRelease = null
  modalCleanup?.()
  modalCleanup = null
  const target = opener
  opener = null
  if (!restore || !ownedFocusSession) return
  if (target?.isConnected && !target.closest('[inert], [aria-hidden="true"]')) {
    try { target.focus({ preventScroll: true }); return } catch { /* use the main surface below */ }
  }
  const main = document.querySelector<HTMLElement>('main.grm-desktop-frame__main')
  if (main) {
    try { (getFocusableElements(main)[0] ?? main).focus({ preventScroll: true }) } catch { /* ignore focus failures */ }
  }
}

async function activateModalFocus(): Promise<void> {
  await nextTick()
  const root = modalRoot()
  const dialog = root?.querySelector<HTMLElement>('.command-palette__content')
  if (!props.visible || !root || !dialog || focusRelease) return
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-label', t('app.commandPalette.title'))
  dialog.setAttribute('tabindex', '-1')
  focusRelease = activateFocusTrap({
    container: dialog,
    initialFocus: searchInput.value ?? dialog,
  })
  modalCleanup = isolatePaletteBackground(root)
  await nextTick()
  searchInput.value?.focus({ preventScroll: true })
}

function close(): void {
  emit('close')
}

function navigateSelection(direction: number): void {
  const count = flatEntries.value.length
  if (!count) return
  const nextIndex = (Math.max(0, selectedIndex.value) + direction + count) % count
  selectedEntryKey.value = entryIdentity(flatEntries.value[nextIndex])
  void nextTick(() => {
    const active = activeOptionId.value ? document.getElementById(activeOptionId.value) : null
    active?.scrollIntoView?.({ block: 'nearest' })
  })
}

function handleInputKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    navigateSelection(1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    navigateSelection(-1)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    const entry = flatEntries.value[selectedIndex.value]
    if (entry) emit('select', entry)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
  }
}

function selectEntry(entry: CommandPaletteEntry): void {
  emit('select', entry)
}

watch(() => props.visible, visible => {
  if (visible) {
    opener = props.returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    void activateModalFocus()
  } else {
    releaseModalFocus(true)
  }
}, { immediate: true, flush: 'post' })

watch(flatEntries, entries => {
  if (entries.some(entry => entryIdentity(entry) === selectedEntryKey.value)) return
  selectedEntryKey.value = entries[0] ? entryIdentity(entries[0]) : null
}, { flush: 'sync' })
watch(() => props.query, () => {
  selectedEntryKey.value = flatEntries.value[0] ? entryIdentity(flatEntries.value[0]) : null
}, { flush: 'sync' })
watch(() => props.visible, visible => {
  if (visible) selectedEntryKey.value = flatEntries.value[0] ? entryIdentity(flatEntries.value[0]) : null
}, { flush: 'sync' })

onBeforeUnmount(() => releaseModalFocus(true))
</script>

<template>
  <AppModal
    ref="modalRef"
    :model-value="visible"
    :title="t('app.commandPalette.title')"
    :max-width="'46rem'"
    :content-class="'command-palette__content'"
    :close-label="t('common.close')"
    @update:model-value="close"
  >
    <div class="command-palette__body">
      <label class="command-palette__search-label" for="global-command-palette-search">
        {{ t('app.commandPalette.placeholder') }}
      </label>
      <input
        id="global-command-palette-search"
        ref="searchInput"
        class="command-palette__search"
        type="search"
        :value="query"
        :placeholder="t('app.commandPalette.placeholder')"
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-controls="global-command-palette-results"
        :aria-expanded="visible"
        :aria-activedescendant="activeOptionId"
        autocomplete="off"
        spellcheck="false"
        @input="emit('update:query', ($event.target as HTMLInputElement).value)"
        @keydown="handleInputKeydown"
      >

      <div v-if="searchFailed && isQueryActive" class="command-palette__notice" role="status">
        {{ t('app.commandPalette.searchFailed') }}
      </div>
      <div id="global-command-palette-results" class="command-palette__results" role="listbox" :aria-label="t('app.commandPalette.title')">
        <section v-for="group in groups" :key="group.key" class="command-palette__group" role="group" :aria-label="group.title">
          <h3 class="command-palette__group-title">{{ group.title }}</h3>
          <p v-if="group.key === 'recent' && loadingRecent && group.entries.length === 0" class="command-palette__notice" role="status">
            {{ t('app.commandPalette.loadingRecent') }}
          </p>
          <button
            v-for="entry in group.entries"
            :key="entry.kind + '::' + entry.key"
            :id="optionId(entry)"
            type="button"
            class="command-palette__entry"
            role="option"
            :aria-selected="selectedEntryKey === entryIdentity(entry)"
            :data-command-index="flatEntries.indexOf(entry)"
            @mouseenter="selectedEntryKey = entryIdentity(entry)"
            @click="selectEntry(entry)"
          >
            <AppIcon :name="entry.icon" :size="18" decorative class="command-palette__entry-icon" />
            <span class="command-palette__entry-copy">
              <span class="command-palette__entry-title">{{ entry.title }}</span>
              <span v-if="entry.subtitle" class="command-palette__entry-subtitle">{{ entry.subtitle }}</span>
            </span>
          </button>
          <p v-if="group.key === 'recent' && !loadingRecent && group.entries.length === 0" class="command-palette__notice">
            {{ t('app.commandPalette.noRecent') }}
          </p>
        </section>
        <p v-if="!hasAnyEntry && !loadingRecent && !searchFailed" class="command-palette__notice">
          {{ t('app.commandPalette.noResults') }}
        </p>
      </div>
    </div>
  </AppModal>
</template>

<style scoped>
.command-palette__body {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  min-height: 18rem;
}

.command-palette__search-label {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.command-palette__search {
  box-sizing: border-box;
  width: 100%;
  min-height: var(--control-min-block-size);
  padding: 0 var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font: inherit;
}

.command-palette__search:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.command-palette__results {
  flex: 1 1 auto;
  min-height: 0;
  max-height: min(58vh, 36rem);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.command-palette__group + .command-palette__group {
  margin-top: var(--spacing-md);
}

.command-palette__group-title {
  margin: 0 0 var(--spacing-xs);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

.command-palette__entry {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  width: 100%;
  min-height: 2.9rem;
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
}

.command-palette__entry:hover,
.command-palette__entry[aria-selected="true"] {
  background: var(--action-secondary-hover);
}

.command-palette__entry:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.command-palette__entry-icon {
  flex: none;
  color: var(--text-secondary);
}

.command-palette__entry-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
}

.command-palette__entry-title,
.command-palette__entry-subtitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.command-palette__entry-title {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium);
}
.command-palette__entry-subtitle { color: var(--text-secondary); font-size: var(--font-size-xs); }
.command-palette__notice { margin: var(--spacing-sm) 0; color: var(--text-secondary); font-size: var(--font-size-sm); }

:deep(.command-palette__content) {
  width: min(90vw, 46rem);
  max-width: 46rem !important;
}
</style>
