<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import AppButton from '../common/AppButton.vue'
import type { RuleMode } from '../../composables/useLibraryReview'

const props = defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ changed: []; updating: [pending: boolean] }>()
let disposed = false
onBeforeUnmount(() => { disposed = true })
const readFailed = ref(false)
const rules = ref<{ path: string; mode: RuleMode }[]>([])
const busy = ref(false)
const error = ref('')

async function load() {
  rules.value = []
  readFailed.value = false
  try {
    const result = await window.electronAPI?.libraryReviewRules?.()
    if (disposed) return
    if (result?.ok) rules.value = result.rules
    else readFailed.value = true
  } catch {
    if (!disposed) readFailed.value = true
  }
}

async function refresh() {
  if (busy.value || props.disabled) return
  busy.value = true
  await load()
  if (!disposed) busy.value = false
}

async function change(mode: RuleMode | null, path?: string) {
  if (busy.value || props.disabled) return
  emit('updating', true)
  rules.value = []
  busy.value = true
  error.value = ''
  let changed = false
  try {
    const result = mode
      ? await window.electronAPI?.libraryReviewChooseRule?.(mode)
      : await window.electronAPI?.libraryReviewRemoveRule?.(path!)
    if (disposed) return
    if (result?.ok) changed = true
    else if (!result || (result.ok === false && result.code !== 'CANCELLED')) {
      error.value = '目录规则未能保存。请检查目录是否可访问，以及是否已有保护规则。'
    }
  } catch {
    if (!disposed) error.value = '目录规则未能保存。'
  } finally {
    if (!disposed) await load()
    if (!disposed) {
      busy.value = false
      if (changed) emit('changed')
      emit('updating', false)
    }
  }
}

onMounted(refresh)
</script>

<template>
  <section class="library-source-rules" aria-label="来源目录">
    <h3>来源目录</h3>
    <p>保护目录优先于普通目录。私密库写入尚未开放，添加保护规则不会移动或隔离旧记录。</p>
    <div class="library-source-rules__actions">
      <AppButton :disabled="busy || disabled" @click="change('protected')">添加保护目录</AppButton>
      <AppButton :disabled="busy || disabled" @click="change('general')">信任普通目录</AppButton>
    </div>
    <p v-if="busy" role="status">正在读取或更新目录规则…</p>
    <div v-else-if="readFailed">
      <p role="alert">无法读取目录规则，请重试。</p>
      <AppButton :disabled="disabled" @click="refresh">重试读取规则</AppButton>
    </div>
    <ul v-else-if="rules.length">
      <li v-for="rule in rules" :key="rule.path">
        <span>{{ rule.mode === 'protected' ? '保护' : '普通' }} · {{ rule.path }}</span>
        <AppButton size="sm" :disabled="busy || disabled" @click="change(null, rule.path)">移除规则</AppButton>
      </li>
    </ul>
    <p v-else>尚未设置来源目录。</p>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.library-source-rules { display: grid; gap: .65rem; }
.library-source-rules h3, .library-source-rules p, .library-source-rules ul { margin: 0; }
.library-source-rules__actions { display: flex; flex-wrap: wrap; gap: .5rem; }
.library-source-rules li { margin-block: .4rem; overflow-wrap: anywhere; }
.library-source-rules li .fun-button { margin-inline-start: .7rem; }
</style>
