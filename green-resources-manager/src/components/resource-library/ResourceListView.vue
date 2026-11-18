<template>
  <section class="resource-collection resource-collection--list" :aria-label="ariaLabel || undefined">
    <div
      class="resource-collection__items resource-collection__items--list"
      role="list"
      :data-view-mode="'list'"
      :style="itemsStyle"
    >
      <div
        v-for="(item, index) in items"
        :key="resolveKey(item, index)"
        class="resource-collection__item"
        role="listitem"
      >
        <slot name="item" :item="item" :index="index" :view-mode="'list'" />
      </div>
      <slot name="supplemental" />
    </div>
  </section>
</template>

<script setup lang="ts" generic="T">
// Round 23D 阶段一内部第二个步骤：列表模式表现组件。
// ResourceListView 是无状态表现组件：只经 props/events/slots 工作，
// 不调用任何 composable、不注册 IPC listener、不持有资源/文件夹/选择/筛选/分页/拖拽/推荐状态。
// 它与 ResourceCollectionGrid 共享同一份 items/itemKey/supplemental 槽契约，
// 使 grid 与 list 消费同一份 paginatedItems、同一选择身份和同一分页/搜索/排序/过滤结果。
import { computed } from 'vue'

type MaybeNumber = number | string

const props = withDefaults(defineProps<{
  items?: T[]
  itemKey?: keyof T | ((item: T, index: number) => string | number)
  ariaLabel?: string
  gap?: MaybeNumber
  padding?: MaybeNumber
}>(), {
  items: () => [],
  ariaLabel: '',
  gap: undefined,
  padding: undefined,
})

function resolveKey(item: T, index: number): string | number {
  if (typeof props.itemKey === 'function') return props.itemKey(item, index)
  if (props.itemKey) {
    const value = item[props.itemKey]
    if (typeof value === 'string' || typeof value === 'number') return value
  }
  return index
}

/** 列表容器样式：保持与网格一致的 gap/padding，但列宽固定为 minmax(0, 1fr)（单列，窄窗无横向滚动）。
 *  grid-template-columns 由 .resource-collection__items--list 类提供。 */
const itemsStyle = computed<Record<string, string>>(() => {
  const styles: Record<string, string> = {}
  if (props.gap !== undefined) styles.gap = typeof props.gap === 'number' ? `${props.gap}px` : props.gap
  if (props.padding !== undefined) styles.padding = typeof props.padding === 'number' ? `${props.padding}px` : props.padding
  return styles
})
</script>

<style src="../../styles/components/library-shell.scss" lang="scss"></style>
