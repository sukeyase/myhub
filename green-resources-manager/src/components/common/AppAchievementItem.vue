<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'

export interface AchievementItemData {
  id: string
  title: string
  description: string
  kind: 'progress' | 'trigger'
  unlocked: boolean
  current: number | null
  target: number | null
  isHidden?: boolean
  hiddenTip?: string
}

const props = defineProps<{ achievement: AchievementItemData }>()
const concealed = computed(() => props.achievement.isHidden && !props.achievement.unlocked)
const title = computed(() => concealed.value ? '？？？' : props.achievement.title)
const description = computed(() => concealed.value
  ? props.achievement.hiddenTip || '继续探索以解锁这个成就'
  : props.achievement.description)

const target = computed(() => props.achievement.target ?? 0)
const maximum = computed(() => target.value > 0 ? target.value : 1)
const progress = computed(() => Math.max(0, Math.min(target.value, props.achievement.current ?? 0)))
const progressTitle = computed(() => {
  const percent = Math.round(progress.value / maximum.value * 100)
  return '进度: ' + percent + '%'
})
</script>

<template>
  <div
    class="fun-achievement-item"
    :class="achievement.unlocked ? 'fun-achievement-item--completed' : 'fun-achievement-item--in-progress'"
  >
    <div class="fun-achievement-item__icon"><AppIcon name="trophy" decorative size="24" /></div>
    <div class="fun-achievement-item__info">
      <div class="fun-achievement-item__title">
        <span>{{ title }}</span>
        <span v-if="achievement.unlocked" class="fun-achievement-item__badge fun-achievement-item__badge--completed">已完成</span>
        <span v-else class="fun-achievement-item__badge fun-achievement-item__badge--in-progress">进行中</span>
      </div>
      <div class="fun-achievement-item__description">{{ description }}</div>
      <div v-if="achievement.kind === 'progress'" class="fun-achievement-item__progress">
        <progress
          class="fun-achievement-item__progress-bar"
          :max="maximum"
          :value="progress"
          :title="progressTitle"
          :aria-label="title + ' ' + progressTitle"
        />
        <span class="fun-achievement-item__progress-text">{{ achievement.current }}/{{ achievement.target }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fun-achievement-item {
  --achievement-accent: var(--color-primary);
  --achievement-tint: var(--color-primary-soft);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--spacing-lg);
  padding: var(--spacing-lg);
  border: 1px solid var(--border-color);
  border-inline-start-color: var(--achievement-accent);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
}

.fun-achievement-item--completed {
  --achievement-accent: var(--status-success);
  --achievement-tint: var(--status-success-soft);
}

.fun-achievement-item__icon {
  display: grid;
  place-items: center;
  inline-size: 2.5rem;
  block-size: 2.5rem;
  border-radius: var(--radius-md);
  background: var(--achievement-tint);
  color: var(--text-primary);
}

.fun-achievement-item__info {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.fun-achievement-item__title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--spacing-xs) var(--spacing-sm);
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
}

.fun-achievement-item__badge {
  padding: 0 var(--spacing-sm);
  border-radius: var(--radius-pill);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.fun-achievement-item__badge--completed {
  background-color: var(--status-success-soft);
}

.fun-achievement-item__badge--in-progress {
  background-color: var(--color-primary-soft);
}

.fun-achievement-item__description {
  margin-block-start: var(--spacing-xs);
  color: var(--text-secondary);
  font-size: var(--font-size-base);
}

.fun-achievement-item__progress {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-block-start: var(--spacing-sm);
}

.fun-achievement-item__progress-bar {
  flex: 1;
  min-inline-size: 0;
  block-size: 0.5rem;
  overflow: hidden;
  border: 0;
  border-radius: var(--radius-pill);
  appearance: none;
  background: var(--bg-input-hover);
}

.fun-achievement-item__progress-bar::-webkit-progress-bar {
  background: var(--bg-input-hover);
}

.fun-achievement-item__progress-bar::-webkit-progress-value {
  border-radius: var(--radius-pill);
  background: var(--achievement-accent);
}

.fun-achievement-item__progress-bar::-moz-progress-bar {
  border-radius: var(--radius-pill);
  background: var(--achievement-accent);
}

.fun-achievement-item__progress-text {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
