import { computed, ref } from 'vue'

const MIN_CARD_WIDTH = 100

export function useDisplayLayout(initialScale = 80, baseWidth = 200) {
  const scale = ref(initialScale)
  const cardWidth = computed(() => {
    const width = baseWidth * (scale.value / 100)
    return Math.max(MIN_CARD_WIDTH, Math.round(width))
  })

  function updateScale(percent: number) {
    scale.value = percent
  }

  const layoutStyles = computed(() => ({
    display: 'grid',
    gridTemplateColumns: `repeat(auto-fill, minmax(${cardWidth.value}px, 1fr))`,
    justifyContent: 'stretch',
  }))

  return { scale, updateScale, layoutStyles }
}
