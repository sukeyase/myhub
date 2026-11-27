<template>
  <button
    v-if="isButton"
    type="button"
    :class="mergedClass"
    :style="styleAttr"
    :data-testid="testId"
    :disabled="disabled"
    :aria-pressed="active ? 'true' : undefined"
    :aria-label="ariaLabel || undefined"
    @click="onClick"
  >
    <AppIcon v-if="active" name="check" decorative size="14" class="app-chip__indicator" />
    <span class="app-chip__label"><slot></slot></span>
  </button>
  <span
    v-else
    :class="mergedClass"
    :style="styleAttr"
    :data-testid="testId"
    :aria-disabled="disabled ? 'true' : undefined"
    :aria-current="active ? 'true' : undefined"
    :aria-label="ariaLabel || undefined"
  >
    <AppIcon v-if="active" name="check" decorative size="14" class="app-chip__indicator" />
    <span class="app-chip__label"><slot></slot></span>
  </span>
</template>

<script lang="ts">
/**
 * AppChip — 主题无关的筛选/标签/状态胶囊
 *
 * - 支持 default / active / disabled 三态；button（可交互）与 span（非交互展示）两种语义。
 * - 不用颜色作为唯一状态提示：active 时额外输出 check 指示图标 +
 *   aria-pressed（button）/ aria-current（span）；disabled 输出 disabled / aria-disabled。
 * - 键盘焦点：button 为原生按钮（Tab 聚焦，Enter/Space 激活），:focus-visible 描边清晰可见。
 * - 语义色调（tone）映射到设计令牌（default/primary/success/warning/error/info）。
 * - 只透传 class / style / data-testid / title 属性，不把任意字符串当作 HTML/SVG 渲染。
 */
import { defineComponent, computed, type StyleValue } from 'vue'
import AppIcon from './AppIcon.vue'

const CHIP_TONES = ['default', 'primary', 'success', 'warning', 'error', 'info'] as const
type ChipTone = (typeof CHIP_TONES)[number]

export default defineComponent({
  name: 'AppChip',
  components: { AppIcon },
  inheritAttrs: false,
  props: {
    /** 渲染语义：button = 可交互（原生按钮 + 键盘激活）；span = 非交互展示 */
    as: { type: String as () => 'button' | 'span', default: 'span' },
    /** active 状态（非纯颜色提示：附加 check 图标 + aria-pressed/current） */
    active: { type: Boolean, default: false },
    /** disabled 状态（button 禁用点击；span 输出 aria-disabled） */
    disabled: { type: Boolean, default: false },
    /** 语义色调（映射设计令牌） */
    tone: { type: String as () => ChipTone, default: 'default' },
    /** 显式可访问名（需要时输出 aria-label） */
    ariaLabel: { type: String, default: '' },
  },
  emits: ['click'],
  setup(props, { attrs, emit }) {
    const isButton = computed(() => props.as === 'button')
    const tone = computed<ChipTone>(() =>
      CHIP_TONES.includes(props.tone as ChipTone) ? (props.tone as ChipTone) : 'default',
    )
    const chipClasses = computed(() => [
      'app-chip',
      `app-chip--${tone.value}`,
      { 'app-chip--active': props.active },
      { 'app-chip--disabled': props.disabled },
      { 'app-chip--interactive': isButton.value },
    ])
    // 与 AppIcon 相同的受信透传策略：只放行 class / style / data-testid / title
    const mergedClass = computed(() => {
      const parts = ['app-chip', `app-chip--${tone.value}`]
      if (props.active) parts.push('app-chip--active')
      if (props.disabled) parts.push('app-chip--disabled')
      if (isButton.value) parts.push('app-chip--interactive')
      const attrClass = attrs.class
      if (attrClass) {
        if (Array.isArray(attrClass)) {
          for (const c of attrClass) if (c) parts.push(String(c))
        } else if (typeof attrClass === 'object' && attrClass !== null) {
          for (const k of Object.keys(attrClass)) {
            if (attrClass[k]) parts.push(k)
          }
        } else {
          parts.push(String(attrClass))
        }
      }
      return parts
    })
    // Vue keeps fallthrough style values generic in attrs; preserve its full StyleValue shape.
    const styleAttr = computed<StyleValue | undefined>(() => attrs.style as StyleValue | undefined)
    const testId = computed(() => {
      const value = attrs['data-testid']
      return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined
    })
    function onClick(e: MouseEvent) {
      if (props.disabled || !isButton.value) return
      emit('click', e)
    }
    return { isButton, chipClasses, mergedClass, styleAttr, testId, onClick }
  },
})
</script>

<style scoped>
.app-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 2px var(--spacing-sm);
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-color);
  font-family: inherit;
  line-height: 1.5;
  font-weight: var(--font-weight-medium);
  color: var(--text-secondary);
  background: var(--bg-input-hover);
  overflow-wrap: anywhere;
  vertical-align: middle;
}

span.app-chip {
  font-size: var(--font-size-sm);
}

button.app-chip--interactive {
  font-size: var(--font-size-base);
}

.app-chip__indicator {
  flex-shrink: 0;
}

.app-chip__label {
  overflow-wrap: anywhere;
}

/* 语义色调（全部来自设计令牌，浅色/深色/custom 自动跟随） */
.app-chip--primary {
  background: var(--color-primary-soft);
  border-color: var(--color-primary-soft);
  color: var(--color-primary);
}
.app-chip--success {
  background: var(--status-success-soft);
  border-color: var(--status-success-soft);
  color: var(--status-success);
}
.app-chip--warning {
  background: var(--status-warning-soft);
  border-color: var(--status-warning-soft);
  color: var(--status-warning);
}
.app-chip--error {
  background: var(--status-error-soft);
  border-color: var(--status-error-soft);
  color: var(--status-error);
}
.app-chip--info {
  background: var(--status-info-soft);
  border-color: var(--status-info-soft);
  color: var(--status-info);
}

/* active：颜色之外同时给出 check 图标 + aria 语义，不依赖颜色唯一提示 */
.app-chip--active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

/* 可交互（button）：键盘可聚焦，focus-visible 描边清晰 */
.app-chip--interactive {
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}
.app-chip--interactive:hover:not(:disabled) {
  border-color: var(--border-color-strong);
}
.app-chip--interactive:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.app-chip--interactive:disabled,
.app-chip--disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>
