<template>
  <ComicViewer v-if="sequence" visible :album="sequence.album" :pages="sequence.pages"
    :initial-page-index="sequence.initialPageIndex" @close="close" />
</template>

<script setup lang="ts">
import { onMounted, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ComicViewer from '../ComicViewer.vue'
import type { DossierResourceItem } from '../../types/dossiers'
import { executeGuardedResourceAction } from '../../services/executeGuardedResourceAction'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'
import { readImageResourceEntries, resolveImageResourceEntry } from '../../utils/imageResourceEntries'
import notify from '../../utils/NotificationService'
import { useDossierDisguise } from './useDossierDisguise'

const props = defineProps<{
  entries: readonly DossierResourceItem[]
  selectedId: string
  scopeKey: string
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const disguised = useDossierDisguise()
const sequence = ref<{
  album: { name: string; resourceType: string }
  pages: string[]
  initialPageIndex: number
} | null>(null)
let request = 0
let selectedRequest: AbortController | undefined

function close() {
  request++
  selectedRequest?.abort()
  sequence.value = null
  emit('close')
}

function closePendingOnEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && selectedRequest && !sequence.value && !event.defaultPrevented) close()
}

onMounted(() => window.addEventListener('keydown', closePendingOnEscape))
onScopeDispose(() => window.removeEventListener('keydown', closePendingOnEscape))

async function resolvePages(item: DossierResourceItem, isCurrent: () => boolean, signal?: AbortSignal) {
  const resource = { ...item, id: item.resourceId }
  let pages: string[] = []
  if (!isCurrent() || (!resource.resourcePath && !resource.storageBinding)) return pages
  await executeGuardedResourceAction(resource, item.resourceType, async path => {
    if (!isCurrent()) return
    if (item.resourceType === 'singleImage') {
      pages = [path]
      return
    }
    const listing = await readImageResourceEntries(window.electronAPI, path)
    if (isCurrent() && listing) {
      pages = listing.entries.map(entry => resolveImageResourceEntry(path, entry, listing.archive))
    }
  }, { allowDialog: Boolean(signal), signal })
  return pages
}

watch([() => props.scopeKey, () => props.selectedId, () => props.entries, disguised], async (_, __, cleanup) => {
  const generation = ++request
  const controller = new AbortController()
  cleanup(() => {
    request++
    controller.abort()
    if (selectedRequest === controller) selectedRequest = undefined
  })
  sequence.value = null
  const isCurrent = () => generation === request && !disguised.value && !isDisguiseModeEnabled()
  if (!props.selectedId || !isCurrent()) return
  const candidates = props.entries.filter(item => !item.masked && item.entityKind === 'resource' &&
    (item.resourceType === 'manga' || item.resourceType === 'singleImage'))
  const selectedIndex = candidates.findIndex(item =>
    JSON.stringify([item.entityKind, item.resourceType, item.resourceId]) === props.selectedId)
  const chosen = candidates[selectedIndex]
  if (!chosen) return
  selectedRequest = controller
  try {
    const selectedPages = await resolvePages(chosen, isCurrent, controller.signal)
    if (!isCurrent()) return
    if (!selectedPages.length) throw new Error('NO_IMAGE_PAGES')

    const pagesByItem: string[][] = candidates.map(() => [])
    pagesByItem[selectedIndex] = selectedPages
    let next = 0
    const workers = Array.from({ length: Math.min(12, candidates.length - 1) }, async () => {
      while (next < candidates.length && isCurrent()) {
        const index = next++
        if (index === selectedIndex) continue
        const candidate = candidates[index]
        if (!candidate) continue
        try {
          pagesByItem[index] = await resolvePages(candidate, isCurrent)
        } catch {
          // Unavailable neighbors are skipped without interrupting the selected resource.
        }
      }
    })
    await Promise.all(workers)
    if (!isCurrent()) return
    const pages = pagesByItem.flat()
    sequence.value = {
      album: { name: chosen.name, resourceType: pages.length === 1 ? chosen.resourceType : 'manga' },
      pages,
      initialPageIndex: pagesByItem.slice(0, selectedIndex).reduce((count, itemPages) => count + itemPages.length, 0),
    }
  } catch (error) {
    if (!isCurrent()) return
    if ((error as { code?: string } | null)?.code !== 'CANCELLED') {
      notify.toast('error', '', t('collections.memberOpenFailed'))
    }
    close()
  }
}, { immediate: true, flush: 'sync' })
</script>
