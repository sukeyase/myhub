<template>
  <div
    class="type-capsule-bar"
    :class="{ 'type-capsule-bar--compact': compact }"
    role="group"
    :aria-label="ariaLabel || '资源类型范围'"
  >
    <label v-if="compact" class="type-capsule-bar__compact-control">
      <span class="type-capsule-bar__compact-label">范围</span>
      <select
        class="type-capsule-bar__select"
        :value="currentScope"
        :aria-label="ariaLabel || '资源类型范围'"
        data-testid="type-capsule-compact"
        @change="handleCompactChange"
      >
        <option v-for="scope in renderedScopes" :key="scope.id" :value="scope.id">
          {{ scope.label }}
        </option>
      </select>
    </label>
    <template v-else>
      <button
        v-for="scope in renderedScopes"
        :key="scope.id"
        type="button"
        class="type-capsule-bar__item"
        :class="{ 'type-capsule-bar__item--current': isCurrent(scope.id) }"
        :aria-current="isCurrent(scope.id) ? 'true' : undefined"
        :data-testid="'type-capsule-' + scope.id"
        @click="handleClick(scope.id)"
      >
        <AppIcon
          v-if="scope.icon !== undefined"
          class="type-capsule-bar__icon"
          :name="scope.icon"
          :size="14"
          decorative
        />
        <span class="type-capsule-bar__label">{{ scope.label }}</span>
      </button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import type { TypeCapsuleScope } from './typeCapsuleScopes'

const props = withDefaults(defineProps<{
  currentScope: string
  scopes: readonly TypeCapsuleScope[]
  ariaLabel?: string
  compact?: boolean
}>(), {
  ariaLabel: '',
  compact: false,
})

const emit = defineEmits<{ (e: 'navigate', scopeId: string): void }>()

// 确定性去重 + 跳过非法项（空 id / 空 label）；重复 id 保留首次出现。
const renderedScopes = computed<TypeCapsuleScope[]>(() => {
  const seen = new Set<string>()
  const out: TypeCapsuleScope[] = []
  const scopes = props.scopes
  if (!Array.isArray(scopes)) return out
  for (const scope of scopes) {
    if (scope === null || typeof scope !== 'object') continue
    const id = typeof scope.id === 'string' ? scope.id.trim() : ''
    if (id.length === 0) continue
    const label = typeof scope.label === 'string' ? scope.label.trim() : ''
    if (label.length === 0) continue
    if (seen.has(id)) continue
    seen.add(id)
    const icon = typeof scope.icon === 'string' && scope.icon.trim().length > 0 ? scope.icon.trim() : undefined
    out.push(icon === undefined ? { id, label } : { id, label, icon })
  }
  return out
})

function isCurrent(id: string): boolean {
  return id === props.currentScope
}

function handleClick(scopeId: string): void {
  // 当前项再次点击不得重复导航；非当前项只 emit 一次，不做任何状态修改。
  if (scopeId === props.currentScope) return
  emit('navigate', scopeId)
}

function handleCompactChange(event: Event): void {
  const target = event.currentTarget
  if (!(target instanceof HTMLSelectElement)) return
  handleClick(target.value)
}
</script>

<style scoped>
.type-capsule-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  max-width: 100%;
  overflow: visible;
  padding: var(--spacing-xs) var(--spacing-sm);
  scrollbar-width: thin;
}
.type-capsule-bar--compact {
  display: inline-flex;
  flex: 0 1 auto;
  width: fit-content;
  max-width: 100%;
  overflow: visible;
  padding: 0;
}
.type-capsule-bar__compact-control {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  gap: var(--spacing-xs);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}
.type-capsule-bar__compact-label {
  flex: 0 0 auto;
}
.type-capsule-bar__select {
  min-width: 7.5rem;
  max-width: min(15rem, 100%);
  min-height: 30px;
  box-sizing: border-box;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-primary) 5%, transparent);
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
}
.type-capsule-bar__select:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}
.type-capsule-bar__item {
  flex: 0 1 auto;
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  min-height: 30px;
  box-sizing: border-box;
  gap: var(--spacing-xs);
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--text-primary) 5%, transparent);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  white-space: nowrap;
  cursor: pointer;
}
.type-capsule-bar__item--current {
  border-color: var(--color-primary);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-weight: var(--font-weight-semibold);
}
.type-capsule-bar__icon {
  flex: 0 0 auto;
}
.type-capsule-bar__label {
  overflow-wrap: anywhere;
  white-space: normal;
}

@media (pointer: coarse) {
  .type-capsule-bar__select,
  .type-capsule-bar__item {
    min-height: max(2.75rem, 44px);
  }
}
</style>
