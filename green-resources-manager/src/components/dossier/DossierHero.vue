<template>
  <header class="hero">
    <img v-if="bannerUrl" class="hero__banner" :src="bannerUrl" :style="{ objectPosition: bannerPosition }" alt="">
    <div class="hero__body">
      <button v-if="avatarUrl" type="button" class="hero__portrait" :aria-label="t('common.dossiers.enlarge')" @click="dialog?.showModal()">
        <img :src="avatarUrl" :style="{ objectPosition: avatarPosition }" alt="">
      </button>
      <div v-else class="hero__portrait"><AppIcon name="archive" size="48" decorative /></div>
      <div class="hero__content">
        <div class="hero__actions"><slot name="actions" /></div>
        <p class="hero__kind">{{ t('common.dossiers.' + dossier.kind) }}</p>
        <div class="hero__title">
          <h1>{{ dossier.title }}</h1>
          <span v-if="dossier.rating" class="hero__rating" :aria-label="t('common.dossiers.rating')">
            <AppIcon name="star-filled" size="16" decorative /> {{ dossier.rating }}/5
          </span>
        </div>
        <p v-if="dossier.subtitle" class="hero__subtitle">{{ dossier.subtitle }}</p>
        <p v-if="dossier.aliases.length" class="hero__kind">{{ dossier.aliases.join(' · ') }}</p>
        <div v-if="dossier.tags.length" class="hero__tags">
          <AppChip v-for="tag in dossier.tags" :key="tag">{{ tag }}</AppChip>
        </div>
        <dl v-if="dossier.attributes.length" class="hero__attributes">
          <div v-for="(attribute, index) in dossier.attributes" :key="index">
            <dt>{{ attribute.label }}</dt>
            <dd>{{ attribute.value }}</dd>
          </div>
        </dl>
        <nav v-if="dossier.relatedDossiers?.length" class="hero__related" :aria-label="t('common.dossiers.related')">
          <h2>{{ t('common.dossiers.related') }}</h2>
          <div>
            <DossierRelatedLink v-for="related in dossier.relatedDossiers" :key="related.id" :dossier="related" />
          </div>
        </nav>
        <section v-if="dossier.bioText" class="hero__bio">
          <h2>{{ t('common.dossiers.notes') }}</h2>
          <p>{{ dossier.bioText }}</p>
        </section>
      </div>
    </div>

    <Teleport to="body">
      <dialog ref="dialog" class="hero__viewer" :aria-label="t('common.dossiers.enlarge')" @click.self="dialog?.close()">
        <img v-if="avatarUrl" :src="avatarUrl" :alt="dossier.title">
        <AppButton variant="soft" @click="dialog?.close()">{{ t('common.close') }}</AppButton>
      </dialog>
    </Teleport>
  </header>
</template>

<script setup lang="ts">
import AppButton from '../common/AppButton.vue'
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import AppChip from '../common/AppChip.vue'
import DossierRelatedLink from './DossierRelatedLink.vue'
import { useDossierArtwork } from './useDossierArtwork'
import type { Dossier } from '../../types/dossiers'

const props = defineProps<{ dossier: Dossier }>()
const { t } = useI18n()
const dialog = ref<HTMLDialogElement>()
const { url: avatarUrl, position: avatarPosition } = useDossierArtwork('dossier_avatar', () => props.dossier.id,
  () => props.dossier.avatarResource?.coverPath, () => props.dossier.avatarSource?.cropPosition)
const { url: bannerUrl, position: bannerPosition } = useDossierArtwork('dossier_banner', () => props.dossier.id,
  () => props.dossier.bannerResource?.coverPath, () => props.dossier.bannerSource?.cropPosition)
watch(avatarUrl, () => dialog.value?.close())
</script>

<style scoped>
.hero { position: relative; overflow: hidden; isolation: isolate; border: 1px solid var(--surface-border-color, var(--border-color)); border-radius: var(--radius-xl); background: var(--bg-card); }
.hero__banner { position: absolute; inset: 0; z-index: -1; width: 100%; height: min(100%, 20rem); object-fit: cover; opacity: .28; }
.hero__body {
  display: grid;
  grid-template-columns: minmax(8rem, 15rem) minmax(0, 1fr);
  gap: var(--spacing-xl);
  padding: var(--spacing-lg);
  background: linear-gradient(to bottom, transparent, var(--bg-card) 21rem);
}
.hero__portrait { display: grid; place-items: center; min-width: 0; width: 100%; align-self: start; aspect-ratio: 3 / 4; overflow: hidden; border: 1px solid var(--surface-border-color, var(--border-color)); border-radius: var(--radius-lg); background: var(--bg-secondary); color: var(--color-primary); }
button.hero__portrait { cursor: zoom-in; padding: 0; }
.hero__portrait img { width: 100%; height: 100%; object-fit: cover; }
.hero__content { min-width: 0; background: var(--bg-card); border-radius: var(--radius-lg); padding: var(--spacing-md); overflow-wrap: anywhere; }
.hero__actions, .hero__title, .hero__rating, .hero__tags, .hero__related > div { display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-sm); }
.hero__actions { justify-content: end; margin-bottom: var(--spacing-md); }
.hero h1 { margin: 0; font-size: var(--font-size-2xl); font-weight: 700; }
.hero h2 { font-size: var(--font-size-md); margin: 0 0 var(--spacing-xs); }
.hero p { margin: var(--spacing-xs) 0; }
.hero__kind { color: var(--text-secondary); font-size: var(--font-size-sm); }
.hero__rating { color: var(--color-primary); font-size: var(--font-size-sm); }
.hero__subtitle { font-size: var(--font-size-md); }
.hero__attributes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--spacing-xs) var(--spacing-lg); margin-block: var(--spacing-md); }
.hero__attributes > div { padding-block: var(--spacing-xs); border-bottom: 1px solid var(--surface-border-color, var(--border-color)); }
.hero__attributes dt { font-size: var(--font-size-sm); color: var(--text-secondary); }
.hero__attributes dd { margin: 0; font-size: var(--font-size-md); font-weight: 500; }
.hero__tags, .hero__related, .hero__bio { margin-top: var(--spacing-md); }
.hero__bio p { white-space: pre-wrap; line-height: var(--line-height-relaxed, 1.6); }
.hero__viewer { max-width: 100vw; max-height: 100vh; padding: var(--spacing-md); border: 0; border-radius: var(--radius-lg); background: var(--bg-card); color: var(--text-primary); }
.hero__viewer::backdrop { background: var(--bg-overlay); }
.hero__viewer img { display: block; max-width: calc(100vw - 3rem); max-height: 82vh; object-fit: contain; margin-bottom: var(--spacing-sm); }
@container dossier-detail (max-width: 620px) {
  .hero__body { grid-template-columns: minmax(0, 1fr); gap: var(--spacing-md); }
  .hero__attributes { grid-template-columns: minmax(0, 1fr); }
  .hero__portrait { max-width: 12rem; justify-self: center; }
  .hero__actions { justify-content: start; }
}
</style>
