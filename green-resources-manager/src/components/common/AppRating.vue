<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import AppTextarea from './AppTextarea.vue'
import { resolveIconKey } from '../../utils/iconRegistry'

const props = withDefaults(defineProps<{
  modelValue?: number
  maxStars?: number
  showText?: boolean
  showComment?: boolean
  comment?: string
  commentPlaceholder?: string
  commentRows?: number
  noRatingText?: string
  starIcon?: string
  disabled?: boolean
}>(), {
  modelValue: 0,
  maxStars: 5,
  showText: true,
  comment: '',
  commentPlaceholder: '在此输入你的评价...',
  commentRows: 4,
  noRatingText: '未评价',
  starIcon: 'star-filled',
})

const emit = defineEmits<{
  'update:modelValue': [rating: number]
  'update:comment': [comment: string]
  change: [rating: number]
  'comment-change': [comment: string]
}>()

const labels = ['劣作', '庸作', '良作', '佳作', '神作']
const preview = ref(0)
const rating = computed(() => preview.value || props.modelValue)

function previewRating(star: number) {
  if (!props.disabled) preview.value = star
}

function rate(star: number) {
  if (props.disabled) return
  preview.value = 0
  emit('update:modelValue', star)
  emit('change', star)
}

function updateComment(value: string) {
  emit('update:comment', value)
  emit('comment-change', value)
}
</script>

<template>
  <div class="fun-rate">
    <div class="fun-rate__stars" role="group" aria-label="评分" @mouseleave="preview = 0">
      <button
        v-for="star in maxStars"
        :key="star"
        type="button"
        class="fun-rate__star"
        :class="{ 'fun-rate__star--filled': star <= rating }"
        :aria-label="star + ' 星'"
        :aria-pressed="star === modelValue"
        :disabled="disabled"
        @mouseenter="previewRating(star)"
        @click="rate(star)"
      >
        <AppIcon :name="resolveIconKey(starIcon)" decorative size="20" />
      </button>
      <span v-if="showText" class="fun-rate__text" :class="{ 'fun-rate__text--no-rating': !rating }">
        {{ rating ? labels[rating - 1] : noRatingText }}
      </span>
    </div>

    <div v-if="showComment" class="fun-rate__comment">
      <AppTextarea
        class="fun-rate__comment-input"
        :model-value="comment"
        :placeholder="commentPlaceholder"
        :aria-label="commentPlaceholder"
        :rows="commentRows"
        @update:model-value="updateComment"
        @blur="updateComment(($event.currentTarget as HTMLTextAreaElement).value)"
      />
    </div>
  </div>
</template>

<style scoped>
.fun-rate {
  display: grid;
  gap: var(--spacing-md);
}

.fun-rate__stars {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
}

.fun-rate__star {
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  min-width: 24px;
  min-height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
}

.fun-rate__star--filled {
  color: var(--status-warning);
}

.fun-rate__star:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.fun-rate__star:disabled {
  cursor: default;
}

.fun-rate__text {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
}

.fun-rate__text--no-rating {
  color: var(--text-secondary);
}
</style>
