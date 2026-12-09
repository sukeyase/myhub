<template>
  <span class="search-highlight-text">
    <template v-for="(segment, index) in segments" :key="index">
      <mark v-if="segment.matched">{{ segment.text }}</mark>
      <span v-else>{{ segment.text }}</span>
    </template>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ text: string; query: string }>()

interface Segment { text: string; matched: boolean }

const segments = computed<Segment[]>(() => {
  const source = typeof props.text === 'string' ? props.text : ''
  const query = typeof props.query === 'string' ? props.query.trim() : ''
  if (!source || !query) return [{ text: source, matched: false }]

  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  try {
    const matcher = new RegExp(escapedQuery, 'giu')
    const result: Segment[] = []
    let cursor = 0
    for (const match of source.matchAll(matcher)) {
      const start = match.index ?? cursor
      const matchedText = match[0]
      if (!matchedText) continue
      if (start > cursor) result.push({ text: source.slice(cursor, start), matched: false })
      result.push({ text: source.slice(start, start + matchedText.length), matched: true })
      cursor = start + matchedText.length
    }
    if (cursor < source.length) result.push({ text: source.slice(cursor), matched: false })
    return result.length ? result : [{ text: source, matched: false }]
  } catch {
    return [{ text: source, matched: false }]
  }
})
</script>

<style scoped>
.search-highlight-text mark {
  border-radius: 0.2em;
  background: var(--color-primary-soft);
  color: var(--text-primary);
  -webkit-box-decoration-break: clone;
  box-decoration-break: clone;
}
</style>
