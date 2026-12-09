<script lang="ts">
export interface OutlineEntry {
  title: string
  dest: string | unknown[] | null
  items: OutlineEntry[]
}
</script>

<script setup lang="ts">
defineProps<{ entries: OutlineEntry[] }>()
const emit = defineEmits<{ select: [destination: OutlineEntry['dest']] }>()
</script>

<template>
  <ul class="pdf-outline">
    <li v-for="(entry, index) in entries" :key="index">
      <button v-if="entry.dest" type="button" @click="emit('select', entry.dest)">{{ entry.title }}</button>
      <span v-else>{{ entry.title }}</span>
      <PdfOutlineList v-if="entry.items.length" :entries="entry.items" @select="emit('select', $event)" />
    </li>
  </ul>
</template>

<style scoped>
.pdf-outline {
  list-style: none;
  margin: 0;
  padding: 6px;
}

.pdf-outline .pdf-outline { padding: 0 0 0 12px; }

.pdf-outline button,
.pdf-outline span {
  display: block;
  width: 100%;
  padding: 8px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  overflow-wrap: anywhere;
}

.pdf-outline button { cursor: pointer; }
.pdf-outline button:hover { background: var(--action-secondary-hover, var(--bg-tertiary)); }
.pdf-outline button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
</style>
