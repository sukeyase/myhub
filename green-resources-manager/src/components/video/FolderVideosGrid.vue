<template>
  <section ref="episodeSection" class="folder-videos-section">
    <h4>文件夹中的视频 ({{ videos.length }} 个)</h4>
    <div v-if="videos.length" class="folder-videos-grid">
      <AppCard
        v-for="(video, index) in videos"
        :key="video.path"
        class="folder-video-card"
        :shadow="false"
        @contextmenu.prevent.stop="emit('open-with', $event, video)"
      >
        <div class="folder-video-preview">
          <img
            v-if="video.thumbnail"
            :key="video.thumbnail"
            :src="getThumbnailUrl(video.thumbnail)"
            :alt="video.name"
            loading="lazy"
            decoding="async"
            @error="handleThumbnailError"
          >
          <AppIcon v-else name="video" decorative size="32" />
        </div>
        <div class="folder-video-info">
          <div class="video-name" :title="video.name">{{ video.name }}</div>
          <div class="video-actions">
            <AppButton
              class="play-btn"
              type="secondary"
              icon="play"
              aria-label="播放视频"
              title="播放视频"
              @click.stop="emit('play-video', video)"
            />
            <AppButton
              class="open-with-btn"
              type="tertiary"
              icon="more"
              :aria-label="$t('settings.openWith.temporary.title')"
              :title="$t('settings.openWith.temporary.title')"
              @click.stop="emit('open-with', $event, video)"
            />
            <AppButton
              class="generate-thumbnail-btn"
              type="tertiary"
              :icon="video.isGeneratingThumbnail ? 'spinner' : 'camera'"
              :disabled="video.isGeneratingThumbnail"
              :aria-label="video.thumbnail ? '重新生成缩略图' : '生成缩略图'"
              :title="video.thumbnail ? '重新生成缩略图' : '生成缩略图'"
              @click.stop="emit('generate-thumbnail', video, index)"
            />
          </div>
        </div>
      </AppCard>
    </div>
    <p v-else class="no-videos">该文件夹中没有找到视频文件</p>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUpdate, onUpdated, ref } from 'vue'
import AppButton from '../common/AppButton.vue'
import AppCard from '../common/AppCard.vue'
import AppIcon from '../common/AppIcon.vue'
import type { FolderVideo } from '../../types/video'

defineOptions({ name: 'FolderVideosGrid' })
defineProps<{
  videos: FolderVideo[]
  getThumbnailUrl: (thumbnail: string) => string
  handleThumbnailError: (event: Event) => void
}>()
const emit = defineEmits<{
  'play-video': [video: FolderVideo]
  'generate-thumbnail': [video: FolderVideo, index: number]
  'open-with': [event: MouseEvent, video: FolderVideo]
}>()

const episodeSection = ref<HTMLElement | null>(null)
let focusedButton: HTMLButtonElement | null = null

onBeforeUpdate(() => {
  const active = document.activeElement
  focusedButton = active instanceof HTMLButtonElement && episodeSection.value?.contains(active) ? active : null
})

onUpdated(() => {
  // A keyed episode can move in the grid without transferring focus to a different episode.
  if (focusedButton?.isConnected && document.activeElement === document.body) {
    focusedButton.focus({ preventScroll: true })
  }
  focusedButton = null
})
</script>

<style scoped>
.folder-videos-section {
  display: grid;
  gap: var(--spacing-md);
  min-inline-size: 0;
  margin-block-start: var(--spacing-lg);
}

.folder-videos-section h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
}

.folder-videos-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 12rem), 1fr));
  gap: var(--spacing-md);
  max-block-size: 500px;
  overflow-y: auto;
  padding: var(--spacing-xs);
}

.folder-videos-grid > .folder-video-card {
  overflow: hidden;
  padding: 0;
}

.folder-video-preview {
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--bg-secondary);
  color: var(--text-secondary);
}

.folder-video-preview img {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.folder-video-info {
  display: grid;
  gap: var(--spacing-sm);
  min-inline-size: 0;
  padding: var(--spacing-sm);
}

.video-name {
  overflow: hidden;
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.video-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
}

.video-actions > button {
  min-inline-size: 44px;
  min-block-size: 44px;
}

.no-videos {
  margin: 0;
  padding: var(--spacing-lg);
  color: var(--text-secondary);
}
</style>
