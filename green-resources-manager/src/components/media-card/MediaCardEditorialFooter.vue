<template>
  <div class="media-editorial-footer">
    <h3 class="media-editorial-title" :title="title">{{ title }}</h3>
    <div class="media-editorial-byline">
      <component
        :is="credit.field === 'category' ? 'span' : 'button'"
        v-if="credit.name"
        :type="credit.field === 'category' ? undefined : 'button'"
        class="media-editorial-credit"
        :title="credit.name"
        @click="activateCredit"
        @keydown.enter.stop
        @keydown.space.stop
      >
        <span class="media-editorial-avatar" :data-tone="avatar.tone" aria-hidden="true">
          <img
            v-if="avatarUrl"
            :key="avatarUrl"
            :src="avatarUrl"
            :style="{ objectPosition: position }"
            alt=""
            loading="lazy"
            decoding="async"
            draggable="false"
            @error="markAvatarFailed"
          >
          <template v-else>{{ avatar.initial }}</template>
        </span>
        <span class="media-editorial-credit-name">{{ credit.name }}</span>
      </component>
      <div v-if="!selecting" class="media-editorial-actions">
        <button
          v-if="favoriteEnabled"
          type="button"
          class="media-editorial-button media-editorial-heart"
          :aria-label="$t(favorite ? 'home.favoriteToggleOn' : 'home.favoriteToggleOff')"
          :title="$t(favorite ? 'home.favoriteToggleOn' : 'home.favoriteToggleOff')"
          :aria-pressed="favorite"
          :aria-disabled="favoritePending || undefined"
          @click.stop="!favoritePending && $emit('favorite-toggle')"
          @keydown.enter.stop
          @keydown.space.stop
        >
          <AppIcon name="heart" decorative size="18" />
        </button>
        <button
          v-if="menuLabel"
          type="button"
          class="media-editorial-button resource-library-more media-editorial-more"
          aria-haspopup="menu"
          :aria-label="menuLabel"
          :title="menuLabel"
          @click.stop="$emit('masonry-menu', $event)"
          @keydown.enter.stop
          @keydown.space.stop
        >
          <AppIcon name="more" decorative size="18" />
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useCreatorAppearance } from '../../composables/useCreatorAppearance'
import AppIcon from '../common/AppIcon.vue'
import { useEditorialDossierAvatar } from './useEditorialDossierAvatar'

const props = defineProps({
  title: { type: String, required: true },
  credit: { type: Object, required: true },
  menuLabel: String,
  selecting: Boolean,
  favorite: Boolean,
  favoriteEnabled: Boolean,
  favoritePending: Boolean,
})
const emit = defineEmits(['creator-click', 'favorite-toggle', 'masonry-menu'])

function activateCredit(event) {
  const { field, name } = props.credit
  if (field === 'category') return
  event.stopPropagation()
  emit('creator-click', { field, name })
}

const isCreator = computed(() => ['creator', 'author', 'developer'].includes(props.credit.field))
const creator = useCreatorAppearance(() => isCreator.value ? props.credit.name : undefined)
const { url: dossierAvatar, position: dossierPosition, disguised } = useEditorialDossierAvatar(() => props.credit)
const position = computed(() => isCreator.value ? creator.position.value : dossierPosition.value)
const failedDossierAvatar = ref('')
const failedEmbeddedAvatar = ref('')
function markAvatarFailed(event) {
  if (isCreator.value) return creator.markFailed(event)
  const source = event.currentTarget.getAttribute('src')
  if (source === dossierAvatar.value) failedDossierAvatar.value = source
  if (source === props.credit.avatar) failedEmbeddedAvatar.value = source
}
const avatarUrl = computed(() => {
  if (disguised.value) return ''
  if (isCreator.value) return creator.url.value
  if (dossierAvatar.value && dossierAvatar.value !== failedDossierAvatar.value) return dossierAvatar.value
  return props.credit.avatar !== failedEmbeddedAvatar.value ? props.credit.avatar : ''
})
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
const avatar = computed(() => {
  const name = props.credit.name
  let hash = 0
  for (const char of name) hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0
  const initial = segmenter?.segment(name)[Symbol.iterator]().next().value?.segment ?? Array.from(name)[0]
  return { initial, tone: hash % 3 }
})
</script>
