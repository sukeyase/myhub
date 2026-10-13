<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import { useLogicalIconVariant } from '../../composables/useLogicalIconVariant'
import { resolveRuntimeThemeIcon } from '../../utils/themeRuntime'

defineOptions({ name: 'AdaptiveThemeIcon', inheritAttrs: false })

const props = withDefaults(defineProps<{
  name?: string | number
  size?: number | string
  themeId?: string
  label?: string
  ariaLabel?: string
  decorative?: boolean
}>(), {
  name: '',
  size: 20,
  themeId: 'a',
  label: '',
  ariaLabel: '',
  decorative: false,
})

const selection = useLogicalIconVariant(() => props.themeId, () => props.size)
const accessibleLabel = computed(() => props.ariaLabel || props.label)
const loadFailed = ref(false)
const asset = computed(() => resolveRuntimeThemeIcon(props.themeId, props.name, props.size))
watch(() => asset.value.url, () => { loadFailed.value = false })

/**
 * 固定逻辑尺寸容器（唯一尺寸权威）。
 * 若不显式约束外层容器，<img width/height:100%> 在 auto 尺寸的 inline-flex 父级中
 * 会回落到 SVG 固有尺寸（默认 300×300），导致 chevron/import 等图标膨胀成巨型方块。
 * 这里用安全的内联 style（值只来自 selection.logicalSize，白名单数字）把容器锁定为
 * logicalSize×logicalSize，img 的 100% 便始终解析为该尺寸，任何场景都不会出现 300×300。
 */
const containerStyle = computed(() => {
  const px = `${selection.value.logicalSize}px`
  return {
    width: px,
    height: px,
    minWidth: px,
    maxWidth: px,
    minHeight: px,
    maxHeight: px,
    flexBasis: px,
    flexShrink: '0',
    flexGrow: '0',
  }
})
</script>

<template>
  <span
    class="adaptive-theme-icon"
    :style="containerStyle"
    :data-theme-pack="selection.themePack"
    :data-icon-variant="selection.variant"
    :data-logical-size="selection.logicalSize"
  >
    <img
      v-if="!loadFailed"
      class="adaptive-theme-icon__asset"
      :src="asset.url"
      :width="selection.logicalSize"
      :height="selection.logicalSize"
      :alt="decorative ? '' : accessibleLabel"
      :aria-hidden="decorative ? 'true' : undefined"
      :role="decorative ? undefined : 'img'"
      draggable="false"
      @error="loadFailed = true"
    >
    <AppIcon
      v-else
      :name="name"
      :size="selection.logicalSize"
      :label="accessibleLabel"
      :decorative="decorative"
    />
  </span>
</template>

<style scoped>
.adaptive-theme-icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  color: inherit;
  line-height: 0;
  vertical-align: middle;
}

.adaptive-theme-icon__asset {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
  user-select: none;
}
</style>
