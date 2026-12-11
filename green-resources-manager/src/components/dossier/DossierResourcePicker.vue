<template>
  <section class="dossier-picker" :aria-label="t('common.dossiers.addResources')">
    <AppSearchField :clear-label="t('search.clearSearch')" v-model="keyword" :max-length="128" :disabled="busy"
      :placeholder="t('search.placeholder')" :ariaLabel="t('search.placeholder')" />
    <AppStateBlock v-if="loading" state="loading" />
    <AppStateBlock v-else-if="failed" state="error" :title="t('common.dossiers.loadError')" />
    <AppStateBlock v-else-if="!items.length" state="empty" :title="t('search.noResults')" />
    <ul v-else class="picker-list">
      <li v-for="item in items" :key="key(item)">
        <label>
          <input type="checkbox" :checked="selected.has(key(item))" :disabled="busy" @change="toggle(item)">
          {{ item.name }}
          <small>{{ item.entityKind === 'group' ? t('search.kinds.mediaGroup') : t('categories.types.' + item.resourceType) }}</small>
        </label>
      </li>
    </ul>
    <div class="picker-actions">
      <label class="picker-role" :for="roleId">
        <span>{{ t('common.dossiers.role') }}</span>
        <AppSelect :id="roleId" :model-value="role" :disabled="busy"
          :options="roles.map(value => ({ value, label: t('common.dossiers.' + value) }))"
          @update:model-value="role = $event as DossierRole" />
      </label>
      <AppButton variant="soft" :disabled="page === 0 || loading || busy" @click="page--">{{ t('categories.discovery.previous') }}</AppButton>
      <AppButton variant="soft" :disabled="(page + 1) * pageSize >= total || loading || busy" @click="page++">{{ t('categories.discovery.next') }}</AppButton>
      <AppButton variant="soft" :disabled="busy" @click="emit('close')">{{ t('common.cancel') }}</AppButton>
      <AppButton type="primary" variant="solid" :disabled="!selected.size || busy" @click="emit('attach', [...selected.values()].map(entity => ({ ...entity, role })))">
        {{ t('common.dossiers.attachCount', { count: selected.size }) }}
      </AppButton>
    </div>
  </section>
</template>

<script setup lang="ts">
import AppButton from '../common/AppButton.vue'
import AppSelect from '../common/AppSelect.vue'
import { reactive, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppSearchField from '../common/AppSearchField.vue'
import AppStateBlock from '../common/AppStateBlock.vue'
import type { FacetResourceItem } from '../../types/facets'
import type { DossierEntity, DossierRole } from '../../types/dossiers'

defineProps<{ busy: boolean }>()
const emit = defineEmits<{ close: []; attach: [entities: DossierEntity[]] }>()
const { t } = useI18n()
const keyword = ref('')
const page = ref(0)
const total = ref(0)
const pageSize = 20
const items = ref<FacetResourceItem[]>([])
const roles: DossierRole[] = ['member', 'featured', 'attachment']
const roleId = useId()
const role = ref<DossierRole>('member')
const selected = reactive(new Map<string, DossierEntity>())
const loading = ref(false)
const failed = ref(false)
const key = (item: FacetResourceItem) => JSON.stringify([item.entityKind, item.resourceType, item.resourceId])

function toggle(item: FacetResourceItem) {
  const id = key(item)
  if (selected.delete(id)) return
  if (item.entityKind === 'group') {
    selected.set(id, { entityKind: 'media_group', groupId: item.resourceId })
  } else if (item.entityKind === 'resource' && item.resourceType !== 'mediaGroup') {
    selected.set(id, { entityKind: 'resource', resourceType: item.resourceType, resourceId: item.resourceId })
  }
}

watch(keyword, () => { page.value = 0 }, { flush: 'sync' })
watch([keyword, page], async ([query, pageIndex], _, cleanup) => {
  let current = true
  cleanup(() => { current = false })
  loading.value = true
  failed.value = false
  items.value = []
  try {
    const result = await window.electronAPI?.facetsQueryResources?.({ keyword: query.trim(), offset: pageIndex * pageSize, limit: pageSize })
    if (!current) return
    if (!result?.success) {
      failed.value = true
      return
    }
    items.value = result.items.filter((item): item is FacetResourceItem => item.masked !== true && item.entityKind !== 'folder')
    total.value = result.total
  } catch {
    if (current) failed.value = true
  } finally {
    if (current) loading.value = false
  }
}, { immediate: true })
</script>

<style scoped>
.dossier-picker { display: grid; gap: var(--spacing-sm); padding: var(--spacing-md); border: 1px solid var(--surface-border-color, var(--border-color)); border-radius: var(--radius-md); background: var(--bg-card); }
.picker-list { display: grid; gap: var(--spacing-xs); list-style: none; padding: 0; margin: 0; max-height: 16rem; overflow: auto; }
.picker-list label { display: flex; align-items: center; flex-wrap: wrap; gap: var(--spacing-sm); padding: var(--spacing-xs); cursor: pointer; }
.picker-list small { color: var(--text-secondary); }
.picker-actions { display: flex; flex-wrap: wrap; gap: var(--spacing-sm); justify-content: end; }
.picker-role { display: inline-flex; gap: var(--spacing-xs); align-items: center; min-inline-size: 0; max-inline-size: 100%; margin-inline-end: auto; }
.picker-role > span { flex: none; white-space: nowrap; }
.picker-role :deep(.fun-select) { inline-size: auto; }
</style>
