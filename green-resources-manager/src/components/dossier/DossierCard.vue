<template>
  <DossierRouteLink class="dossier-card" :to="{ name: 'dossier-detail', params: { dossierId: dossier.id } }">
    <div class="portrait">
      <img v-if="url" :src="url" :style="{ objectPosition: position }" alt="" loading="lazy">
      <AppIcon v-else name="archive" size="32" decorative />
      <span class="badge">
        <AppIcon v-if="dossier.pinned" name="star-filled" size="14" />
        {{ t('common.dossiers.' + dossier.kind) }}
      </span>
    </div>
    <div class="caption">
      <strong>{{ dossier.title }}</strong>
      <span v-if="dossier.subtitle">{{ dossier.subtitle }}</span>
      <span v-if="dossier.tags.length">{{ dossier.tags.slice(0, 3).join(' · ') }}</span>
      <span class="counts">{{ countLabel }}</span>
    </div>
  </DossierRouteLink>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DossierRouteLink from './DossierRouteLink.vue'
import AppIcon from '../common/AppIcon.vue'
import { useDossierArtwork } from './useDossierArtwork'
import type { Dossier } from '../../types/dossiers'

const props = defineProps<{ dossier: Dossier }>()
const { t } = useI18n()
const { url, position } = useDossierArtwork('dossier_avatar', () => props.dossier.id,
  () => props.dossier.avatarResource?.coverPath, () => props.dossier.avatarSource?.cropPosition)
const countLabel = computed(() => {
  const counts = props.dossier.counts ?? {}
  const images = (counts.manga ?? 0) + (counts.singleImage ?? 0)
  const videos = (counts.video ?? 0) + (counts.videoFolder ?? 0)
  const games = counts.games ?? 0
  const other = Object.values(counts).reduce((sum, count) => sum + (count ?? 0), 0) - images - videos - games
  const groups = [[images, 'countImages'], [videos, 'countVideos'], [games, 'countGames'], [other, 'countOther']] as const
  return groups.filter(([count]) => count > 0).map(([count, key]) => t('common.dossiers.' + key, { count })).join(' · ')
    || t('common.dossiers.countOther', { count: 0 })
})
</script>

<style scoped>
.dossier-card { display: grid; align-content: start; background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--surface-border-color, var(--border-color)); border-radius: var(--radius-lg); text-decoration: none; overflow: hidden; }
.dossier-card:hover { border-color: var(--color-primary); }
.dossier-card:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.portrait { position: relative; aspect-ratio: 3 / 4; display: grid; place-items: center; background: linear-gradient(145deg, var(--bg-tertiary), var(--bg-secondary)); color: var(--color-primary); overflow: hidden; }
.portrait img { position: absolute; width: 100%; height: 100%; object-fit: cover; }
.badge { position: absolute; inset: var(--spacing-sm) var(--spacing-sm) auto auto; display: inline-flex; align-items: center; gap: var(--spacing-xs); padding: var(--spacing-xs) var(--spacing-sm); border-radius: var(--radius-full); background: var(--bg-card); color: var(--text-primary); font-size: var(--font-size-sm); }
.caption { display: grid; gap: var(--spacing-xs); padding: var(--spacing-md); overflow-wrap: anywhere; }
.caption strong { font-size: var(--font-size-lg); }
.caption span { color: var(--text-secondary); font-size: var(--font-size-sm); }
.counts { margin-top: var(--spacing-xs); }
</style>
