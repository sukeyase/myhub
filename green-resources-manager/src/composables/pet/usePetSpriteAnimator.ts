import { computed, getCurrentInstance, onBeforeUnmount, ref } from 'vue'

export type PetAnimationState =
  | 'idle'
  | 'running-right'
  | 'running-left'
  | 'waving'
  | 'jumping'
  | 'failed'
  | 'waiting'
  | 'running'
  | 'review'
  | 'look'

type AnimationDefinition = {
  row: number
  durations: number[]
  loop: boolean
}

const ANIMATIONS: Record<Exclude<PetAnimationState, 'look'>, AnimationDefinition> = {
  idle: { row: 0, durations: [280, 110, 110, 140, 140, 320], loop: true },
  'running-right': { row: 1, durations: [120, 120, 120, 120, 120, 120, 120, 220], loop: true },
  'running-left': { row: 2, durations: [120, 120, 120, 120, 120, 120, 120, 220], loop: true },
  waving: { row: 3, durations: [140, 140, 140, 280], loop: false },
  jumping: { row: 4, durations: [140, 140, 140, 140, 280], loop: false },
  failed: { row: 5, durations: [140, 140, 140, 140, 140, 140, 140, 240], loop: false },
  waiting: { row: 6, durations: [150, 150, 150, 150, 150, 260], loop: true },
  running: { row: 7, durations: [120, 120, 120, 120, 120, 220], loop: true },
  review: { row: 8, durations: [150, 150, 150, 150, 150, 280], loop: false }
}

export function usePetSpriteAnimator() {
  const state = ref<PetAnimationState>('idle')
  const row = ref(ANIMATIONS.idle.row)
  const frame = ref(0)
  let timer: ReturnType<typeof setTimeout> | undefined
  let operationId = 0

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  const start = (nextState: Exclude<PetAnimationState, 'look'>) => {
    if (state.value === nextState && timer !== undefined) return
    clearTimer()
    operationId += 1
    const currentOperation = operationId
    const definition = ANIMATIONS[nextState]
    state.value = nextState
    row.value = definition.row
    frame.value = 0

    const advance = () => {
      if (currentOperation !== operationId) return
      const lastFrame = definition.durations.length - 1
      if (frame.value >= lastFrame) {
        if (definition.loop) {
          frame.value = 0
        } else {
          start('idle')
          return
        }
      } else {
        frame.value += 1
      }
      timer = setTimeout(advance, definition.durations[frame.value])
    }

    timer = setTimeout(advance, definition.durations[0])
  }

  const lookAt = (clientX: number, clientY: number, bounds: DOMRect | Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>) => {
    const centerX = bounds.left + bounds.width / 2
    const centerY = bounds.top + bounds.height * 0.34
    const dx = clientX - centerX
    const dy = clientY - centerY
    if (Math.hypot(dx, dy) < 18) {
      if (state.value === 'look') start('idle')
      return
    }

    clearTimer()
    operationId += 1
    const degrees = (Math.atan2(dx, -dy) * 180) / Math.PI
    const directionIndex = Math.round(((degrees + 360) % 360) / 22.5) % 16
    state.value = 'look'
    row.value = directionIndex < 8 ? 9 : 10
    frame.value = directionIndex < 8 ? directionIndex : directionIndex - 8
  }

  const stopLook = () => {
    if (state.value === 'look') start('idle')
  }

  const atlasTransform = computed(
    () => `translate3d(${-frame.value * 12.5}%, ${-row.value * (100 / 11)}%, 0)`
  )

  start('idle')
  if (getCurrentInstance()) onBeforeUnmount(clearTimer)

  return {
    state,
    row,
    frame,
    atlasTransform,
    playIdle: () => start('idle'),
    playWave: () => start('waving'),
    playJump: () => start('jumping'),
    playFailure: () => start('failed'),
    playWaiting: () => start('waiting'),
    playWorking: () => start('running'),
    playReview: () => start('review'),
    playMovement: (direction: 'left' | 'right') => start(direction === 'left' ? 'running-left' : 'running-right'),
    lookAt,
    stopLook,
    dispose: clearTimer
  }
}
