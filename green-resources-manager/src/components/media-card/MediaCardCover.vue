<template>
  <div class="media-image" :class="{ 'media-image--default-cover': defaultCover }">
    <slot
      :cover-key="coverKey"
      :cover-image-attributes="coverImageAttributes"
      :handle-cover-error="handleCoverError"
    />
    <div
      v-if="fallbackEnabled && fallbackVisible && fallbackKey === coverKey"
      class="resource-library-cover-fallback"
      role="img"
      :aria-label="fallbackLabel"
    >
      <AppIcon :name="coverIcon" decorative size="28" />
      <span>{{ fallbackLabel }}</span>
    </div>
    <slot name="overlay" />
  </div>
</template>

<script>
import AppIcon from '../common/AppIcon.vue'

export default {
  name: 'MediaCardCover',
  components: { AppIcon },
  props: {
    defaultCover: {
      type: Boolean,
      default: false,
    },
    coverKey: {
      type: String,
      default: '',
    },
    source: {
      type: String,
      default: '',
    },
    alt: {
      type: String,
      default: '',
    },
    fallbackEnabled: {
      type: Boolean,
      default: false,
    },
    fallbackVisible: {
      type: Boolean,
      default: false,
    },
    fallbackKey: {
      type: String,
      default: null,
    },
    fallbackLabel: {
      type: String,
      default: '',
    },
    coverIcon: {
      type: String,
      default: 'placeholder',
    },
  },
  emits: ['cover-error'],
  computed: {
    coverImageAttributes() {
      return {
        src: this.source,
        alt: this.alt,
        loading: 'lazy',
        draggable: 'false',
      }
    },
  },
  methods: {
    handleCoverError(event, renderKey = this.coverKey) {
      this.$emit('cover-error', {
        event,
        image: event?.currentTarget || event?.target,
        key: renderKey,
      })
    },
  },
}
</script>
