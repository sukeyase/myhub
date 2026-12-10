<template>
  <DossierRouteLink class="dossier-related" :to="{ name: 'dossier-detail', params: { dossierId: dossier.id } }">
    <span><img v-if="url" :src="url" alt=""><AppIcon v-else name="archive" size="14" decorative /></span>
    {{ dossier.title }}
  </DossierRouteLink>
</template>

<script setup lang="ts">
import DossierRouteLink from './DossierRouteLink.vue'
import AppIcon from '../common/AppIcon.vue'
import { useResolvedCoverSource } from '../../composables/useResolvedCoverSource'
import type { FacetResourceItem } from '../../types/facets'

const props = defineProps<{ dossier: { id: string; title: string; avatarResource?: FacetResourceItem | null } }>()
const { url } = useResolvedCoverSource(() => props.dossier.avatarResource?.coverPath, { ownerKey: () => props.dossier.id })
</script>

<style scoped>
.dossier-related { display: inline-flex; align-items: center; gap: var(--spacing-xs); padding: var(--spacing-xs) var(--spacing-sm); border: 1px solid var(--border-color); border-radius: var(--radius-full); color: var(--text-primary); text-decoration: none; }
.dossier-related:hover { color: var(--color-primary); }
.dossier-related span { display: grid; place-items: center; width: 1.5rem; height: 1.5rem; flex: none; border-radius: 50%; overflow: hidden; background: var(--bg-secondary); color: var(--color-primary); }
.dossier-related img { width: 100%; height: 100%; object-fit: cover; }
</style>
