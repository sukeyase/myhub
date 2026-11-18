<template>
  <details class="bundled-guide">
    <summary class="bundled-guide__summary">
      <AppIcon name="novel" size="22" decorative />
      <span>{{ label }}</span>
      <AppIcon class="bundled-guide__chevron" name="chevron-down" size="18" decorative />
    </summary>

    <div class="bundled-guide__body" lang="zh-CN">
      <nav aria-label="说明书目录" class="bundled-guide__chapters">
        <button
          v-for="(chapter, index) in chapters"
          :key="chapter.title"
          type="button"
          :aria-current="index === activeIndex ? 'true' : undefined"
          @click="activeIndex = index"
        >
          {{ chapter.title }}
        </button>
      </nav>

      <article class="bundled-guide__article" aria-labelledby="bundled-guide-chapter">
        <h3 id="bundled-guide-chapter" aria-live="polite">{{ activeChapter.title }}</h3>
        <template v-for="(block, index) in activeChapter.blocks" :key="index">
          <figure v-if="block.kind === 'image'">
            <img :src="block.url" :alt="block.caption" width="1440" height="900" loading="lazy" />
            <figcaption>{{ block.caption }}</figcaption>
          </figure>
          <h4 v-else-if="block.kind === 'heading'">{{ block.text }}</h4>
          <component v-else-if="block.kind === 'list'" :is="block.ordered ? 'ol' : 'ul'">
            <li v-for="(item, itemIndex) in block.items" :key="itemIndex">
              <template v-for="(part, partIndex) in inlineParts(item)" :key="partIndex">
                <code v-if="part.code">{{ part.text }}</code>
                <template v-else>{{ part.text }}</template>
              </template>
            </li>
          </component>
          <component v-else :is="block.kind === 'note' ? 'blockquote' : 'p'">
            <template v-for="(part, partIndex) in inlineParts(block.text)" :key="partIndex">
              <code v-if="part.code">{{ part.text }}</code>
              <template v-else>{{ part.text }}</template>
            </template>
          </component>
        </template>
      </article>
    </div>
  </details>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import i18n from '../../locales'
import guideMarkdown from '../../../docs/user-guide.md?raw'
import homeImage from '../../../../docs/screenshots/myhub-home-b.webp'
import libraryImage from '../../../../docs/screenshots/myhub-library-d.webp'
import readerImage from '../../../../docs/screenshots/myhub-reader-a.webp'

type GuideBlock =
  | { kind: 'image'; caption: string; url: string }
  | { kind: 'heading' | 'note' | 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }

const labels = {
  'zh-CN': 'Windows 使用说明',
  'zh-TW': 'Windows 使用說明（簡體中文）',
  en: 'Windows user guide (Simplified Chinese)',
  ja: 'Windows ユーザーガイド（簡体字中国語）',
} as const

const guideImages: Record<string, string> = {
  'myhub-home-b.webp': homeImage,
  'myhub-library-d.webp': libraryImage,
  'myhub-reader-a.webp': readerImage,
}

const label = computed(() => labels[i18n.global.locale.value as keyof typeof labels] ?? labels['zh-CN'])

// The repository guide uses headings, blank-line-separated paragraphs, lists,
// callouts and bundled screenshots. Vue renders all text as text nodes.
function readBlocks(lines: string[]): GuideBlock[] {
  return lines.join('\n').trim().split(/\n\s*\n/).flatMap((block): GuideBlock[] => {
    if (!block || block.includes('](release-status.md)')) return []
    if (block.startsWith('### ')) return [{ kind: 'heading', text: block.slice(4) }]
    if (block.startsWith('> ')) return [{ kind: 'note', text: block.slice(2) }]

    const image = block.match(/^!\[([^\]]+)\]\(\.\.\/\.\.\/docs\/screenshots\/([^/)]+)\)$/)
    if (image) {
      const [, caption, filename] = image
      const url = guideImages[filename]
      return url ? [{ kind: 'image', caption, url }] : []
    }

    const listMarker = /^(?:\d+\.|-) /
    if (listMarker.test(block)) {
      return [{
        kind: 'list',
        ordered: /^\d+\./.test(block),
        items: block.split('\n').map((line) => line.replace(listMarker, '')),
      }]
    }

    return [{ kind: 'paragraph', text: block }]
  })
}

function inlineParts(text: string) {
  return text.split('`').map((part, index) => ({ text: part, code: index % 2 === 1 }))
}

const [intro, ...sections] = guideMarkdown.replace(/\r\n/g, '\n').trim().split(/^## /m)
const chapters = [
  { title: '软件概览', blocks: readBlocks(intro.split('\n').slice(1)) },
  ...sections.map((section) => {
    const [title, ...lines] = section.split('\n')
    return { title, blocks: readBlocks(lines) }
  }),
]

const activeIndex = ref(0)
const activeChapter = computed(() => chapters[activeIndex.value])
</script>

<style scoped>
.bundled-guide {
  margin-block-end: 24px;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  background: var(--bg-card);
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.bundled-guide__summary {
  display: flex;
  align-items: center;
  gap: 10px;
  min-block-size: var(--control-min-block-size);
  padding: 8px 14px;
  border-radius: 11px;
  list-style: none;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  cursor: pointer;
}

.bundled-guide__summary::-webkit-details-marker {
  display: none;
}

.bundled-guide__summary :deep(.app-icon) {
  flex: none;
  color: var(--color-primary);
}

.bundled-guide__chevron {
  margin-inline-start: auto;
}

.bundled-guide[open] .bundled-guide__chevron {
  transform: rotate(180deg);
}

.bundled-guide__body {
  padding: 0 clamp(12px, 3vw, 24px) 20px;
}

.bundled-guide__chapters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding-block: 12px;
  border-block: 1px solid var(--border-color);
}

.bundled-guide__chapters button {
  flex: 0 1 auto;
  max-inline-size: 100%;
  min-block-size: var(--control-min-block-size);
  padding: 6px 10px;
  border: 1px solid var(--action-secondary-border);
  border-radius: 8px;
  background: var(--action-secondary-bg);
  color: var(--action-secondary-fg);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.bundled-guide__summary:hover,
.bundled-guide__chapters button:hover {
  background: var(--action-secondary-hover);
}

.bundled-guide__chapters button[aria-current='true'] {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--action-primary-fg);
}

.bundled-guide__summary:focus-visible,
.bundled-guide__chapters button:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.bundled-guide__article {
  padding-block-start: 16px;
  line-height: var(--line-height-relaxed);
}

.bundled-guide__article :is(p, ol, ul, figure, blockquote) {
  margin: 0 0 12px;
}

.bundled-guide__article :is(h3, h4) {
  margin: 0 0 8px;
}

.bundled-guide__article :is(ol, ul) {
  padding-inline-start: 1.5em;
}

.bundled-guide__article blockquote {
  padding: 8px 12px;
  border-inline-start: 3px solid var(--color-primary);
  background: var(--color-primary-soft);
}

.bundled-guide__article code {
  font-family: var(--font-family-mono);
}

.bundled-guide__article figure img {
  display: block;
  inline-size: 100%;
  block-size: auto;
  border: 1px solid var(--border-color);
  border-radius: 8px;
}

.bundled-guide__article figcaption {
  margin-block-start: 5px;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}
</style>
