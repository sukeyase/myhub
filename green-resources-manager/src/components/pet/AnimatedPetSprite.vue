<template>
  <div
    class="animated-pet-sprite"
    :data-animation-state="animator.state.value"
    :data-animation-row="animator.row.value"
    :data-animation-frame="animator.frame.value"
    role="img"
    :aria-label="alt"
  >
    <img
      v-if="!assetFailed"
      class="animated-pet-sprite__atlas"
      :src="src"
      alt=""
      draggable="false"
      :style="{ transform: animator.atlasTransform.value }"
      @error="assetFailed = true"
    />
    <img
      v-else-if="fallbackSrc && !fallbackFailed"
      class="animated-pet-sprite__fallback"
      :src="fallbackSrc"
      alt=""
      draggable="false"
      @error="fallbackFailed = true"
    />
    <!-- Round 5B-Fix 9 Lite：角色资产不存在 / 加载失败时显示安全占位，不崩溃、不白屏 -->
    <div v-else class="animated-pet-sprite__placeholder" aria-hidden="true">
      <span class="animated-pet-sprite__placeholder-shape"></span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { usePetSpriteAnimator } from '../../composables/pet/usePetSpriteAnimator'

withDefaults(
  defineProps<{
    src: string
    fallbackSrc?: string
    alt?: string
  }>(),
  { fallbackSrc: '', alt: '天爱星桌宠' }
)

const assetFailed = ref(false)
const fallbackFailed = ref(false)
const animator = usePetSpriteAnimator()

defineExpose(animator)
</script>

<style scoped>
.animated-pet-sprite {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  contain: strict;
}

.animated-pet-sprite__atlas {
  position: absolute;
  inset: 0 auto auto 0;
  width: 800%;
  height: 1100%;
  max-width: none;
  object-fit: fill;
  transform-origin: top left;
  image-rendering: auto;
  will-change: transform;
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
}

.animated-pet-sprite__fallback {
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
}

/* Round 5B-Fix 9 Lite：角色资产加载失败时的安全占位（不白屏、不崩溃） */
.animated-pet-sprite__placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  pointer-events: none;
  user-select: none;
}

.animated-pet-sprite__placeholder-shape {
  width: 96px;
  height: 96px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.35);
  border: 2px dashed rgba(120, 120, 120, 0.6);
}

@media (prefers-reduced-motion: reduce) {
  .animated-pet-sprite__atlas {
    will-change: auto;
  }
}
</style>
