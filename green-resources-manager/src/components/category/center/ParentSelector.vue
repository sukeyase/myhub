<template>
  <!--
    Round 23C 批 5｜父级选择共享件（仅提示用途）：
    - 候选来自 utils/categoryTree.eligibleParentsOf（排除自身/后代/system/超深/损坏目标）；
    - 显示根级选项、同名消歧父路径、移动后层级与剩余可嵌套深度；
    - 数据损坏时 fail-closed 禁用并提示，绝不声称无效候选可用；
    - repository 是最终安全门禁：本组件只做提前过滤与提示。
  -->
  <div class="parent-selector">
    <!-- ACCEPT-117 P1：真实控件必须携带调用方传入的本地化可访问名称；
         空值时不渲染属性（避免空名称），不使用 id/for，多实例无重复 id 风险。 -->
    <select
      class="category-field-input parent-selector__control"
      :value="modelValue ?? ''"
      :disabled="disabled || !result.ok"
      :aria-label="ariaLabel || undefined"
      :data-testid="testid"
      @change="onChange"
    >
      <option v-if="rootAllowed" value="" data-testid="parent-option-root">{{ rootOptionLabel }}</option>
      <option
        v-for="candidate in result.candidates"
        :key="candidate.id"
        :value="candidate.id"
        :data-testid="'parent-option-' + candidate.id"
      >{{ optionLabel(candidate) }}</option>
    </select>
    <p v-if="!result.ok" class="category-field-hint" role="alert" data-testid="parent-data-invalid">
      {{ t('categories.edit.parentDataInvalid') }}
    </p>
    <p v-else-if="hintText !== ''" class="category-field-hint" data-testid="parent-depth-hint">{{ hintText }}</p>
  </div>
</template>

<script lang="ts">
import { defineComponent, computed, type PropType } from 'vue'
import i18n from '../../../locales'
import {
  CATEGORY_MAX_DEPTH,
  eligibleParentsOf,
  type EligibleParentCandidate,
} from '../../../utils/categoryTree'
import type { CategoryRecord } from '../../../types/category'

export default defineComponent({
  name: 'CategoryParentSelector',
  props: {
    /** 权威分类列表（renderer 已加载投影；本组件零 IPC）。 */
    categories: { type: Array as PropType<CategoryRecord[]>, required: true },
    /** 当前编辑的分类 id；null = 新建模式（自身子树高度按 1 计）。 */
    categoryId: { type: String as PropType<string | null>, default: null },
    /** 选中的 parentId；null = 根级。 */
    modelValue: { type: String as PropType<string | null>, default: null },
    disabled: { type: Boolean, default: false },
    ariaLabel: { type: String, default: '' },
    testid: { type: String, default: 'parent-selector' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string

    const result = computed(() => eligibleParentsOf(props.categoryId, props.categories))

    const rootAllowed = computed(() =>
      result.value.ok &&
      result.value.ownSubtreeHeight !== null &&
      result.value.ownSubtreeHeight <= CATEGORY_MAX_DEPTH
    )

    const rootOptionLabel = computed(() => t('categories.edit.parentRootOption'))

    function optionLabel(candidate: EligibleParentCandidate): string {
      const pathText = candidate.parentPath.length > 0
        ? candidate.parentPath.join(' / ') + ' / '
        : ''
      const level = String(t('categories.edit.parentOptionLevel', { level: candidate.levelAfterMove }))
      return `${pathText}${candidate.displayName}（${level}）`
    }

    const selectedCandidate = computed(() =>
      props.modelValue === null
        ? null
        : result.value.candidates.find((c) => c.id === props.modelValue) ?? null
    )

    const hintText = computed<string>(() => {
      if (!result.value.ok) return ''
      const own = result.value.ownSubtreeHeight ?? CATEGORY_MAX_DEPTH
      if (selectedCandidate.value) {
        if (selectedCandidate.value.remainingDepth <= 0) {
          return String(t('categories.edit.parentDepthMax'))
        }
        return String(t('categories.edit.parentDepthHint', {
          level: selectedCandidate.value.levelAfterMove,
          remaining: selectedCandidate.value.remainingDepth,
        }))
      }
      if (props.modelValue === null) {
        const remaining = CATEGORY_MAX_DEPTH - own
        if (remaining <= 0) return String(t('categories.edit.parentDepthMax'))
        return String(t('categories.edit.parentDepthHintRoot', { remaining }))
      }
      // 当前值不在候选中（并发变更等）：不伪造深度提示。
      return ''
    })

    function onChange(event: Event): void {
      const value = (event.target as HTMLSelectElement).value
      emit('update:modelValue', value === '' ? null : value)
    }

    return { t, result, rootAllowed, rootOptionLabel, optionLabel, hintText, onChange }
  },
})
</script>

<style scoped>
.parent-selector { display: flex; flex-direction: column; gap: 4px; }
.parent-selector__control { width: 100%; }
.category-field-hint { font-size: 12px; opacity: 0.7; margin: 0; }
</style>
