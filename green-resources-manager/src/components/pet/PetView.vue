<template>
  <div class="pet-view">
    <div id="pet-image" ref="spriteRoot" class="pet-image" :style="spriteGeometry">
      <AnimatedPetSprite
        ref="sprite"
        src="./imgs/pets/tianai-xing/spritesheet.webp"
        fallback-src="./pet-placeholder.svg"
        alt="天爱星桌宠"
      />
    </div>
    <div
      id="interaction-area"
      class="interaction-area"
      :style="spriteGeometry"
      aria-hidden="true"
      @pointerdown="interaction.handlePointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @lostpointercapture="onPointerCancel"
      @pointerleave="sprite?.stopLook()"
      @wheel="handleWheel"
    ></div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import petLayout from '../../../shared/pet-layout.json'
import { usePetInteraction } from '../../composables/pet/usePetInteraction'
import { usePetZoom } from '../../composables/pet/usePetZoom'
import AnimatedPetSprite from './AnimatedPetSprite.vue'

const spriteRoot = ref<HTMLElement | null>(null)
const sprite = ref<InstanceType<typeof AnimatedPetSprite> | null>(null)
const spriteGeometry = {
  left: `${petLayout.safeMargin}px`,
  bottom: `${petLayout.safeMargin}px`,
  width: `${petLayout.spriteWidth}px`,
  height: `${petLayout.spriteHeight}px`
}

const interaction = usePetInteraction({
  get value() {
    return spriteRoot.value
  }
}, [])
const { handleWheel } = usePetZoom()

function onPointerMove(event: PointerEvent) {
  const movement = interaction.handlePointerMove(event)
  if (movement === 'left' || movement === 'right') {
    sprite.value?.playMovement(movement)
  } else if (movement === 'idle') {
    sprite.value?.playIdle()
  } else if (movement === 'hover' && event.currentTarget instanceof HTMLElement) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const { clientX, clientY } = event
    if (clientX >= bounds.left && clientX < bounds.right && clientY >= bounds.top && clientY < bounds.bottom) {
      sprite.value?.lookAt(clientX, clientY, bounds)
    } else {
      sprite.value?.stopLook()
    }
  }
}

function onPointerUp(event: PointerEvent) {
  const release = interaction.handlePointerUp(event)
  if (release?.type === 'drag') sprite.value?.playIdle()
  if (release?.type === 'click') sprite.value?.playWave()
}

function onPointerCancel(event: PointerEvent) {
  if (interaction.cancelPointer(event)) sprite.value?.playIdle()
}

function stopInteraction() {
  if (interaction.cancelGesture()) {
    sprite.value?.playIdle()
  } else {
    sprite.value?.stopLook()
  }
}

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') stopInteraction()
}

onMounted(() => {
  window.addEventListener('blur', stopInteraction)
  window.addEventListener('pagehide', stopInteraction)
  document.addEventListener('visibilitychange', onVisibilityChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('blur', stopInteraction)
  window.removeEventListener('pagehide', stopInteraction)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  interaction.cancelGesture()
  sprite.value?.dispose()
})
</script>

<style scoped>
.pet-view {
  position: relative;
  width: 100%;
  height: 100%;
}

.pet-image,
.interaction-area {
  position: absolute;
}

.pet-image {
  pointer-events: none;
}

.interaction-area {
  pointer-events: auto;
  touch-action: none;
}
</style>
