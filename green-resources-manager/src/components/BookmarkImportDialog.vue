<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { activateFocusTrap, isolateBackground } from '../utils/modalFocus'
import { deduplicateBookmarks, parseBookmarkFromFile, type ParsedBookmark } from '../utils/BookmarkParser'
import AppButton from './common/AppButton.vue'
import AppIcon from './common/AppIcon.vue'
import AppModal from './common/AppModal.vue'
import AppTag from './common/AppTag.vue'

const props = withDefaults(defineProps<{ visible?: boolean }>(), { visible: false })
const emit = defineEmits<{ close: []; confirm: [bookmarks: ParsedBookmark[]] }>()

const dialog = ref<HTMLElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const internalVisible = ref(false)
const phase = ref<'pick' | 'read' | 'preview' | 'error'>('pick')
const error = ref('')
const bookmarks = shallowRef<ParsedBookmark[]>([])
const selectedUrls = ref(new Set<string>())

const importsByUrl = computed(() => new Map(bookmarks.value.map(bookmark => [bookmark.url, bookmark])))
const isAllSelected = computed({
  get: () => bookmarks.value.length > 0 && selectedUrls.value.size === bookmarks.value.length,
  set: select => {
    selectedUrls.value = select ? new Set(importsByUrl.value.keys()) : new Set()
  },
})

let activeSession: symbol | null = null
let activeRead: symbol | null = null

function clearSelection() {
  phase.value = 'pick'
  error.value = ''
  bookmarks.value = []
  selectedUrls.value = new Set()
  if (fileInput.value) fileInput.value.value = ''
}

function invalidateSession() {
  activeSession = null
  activeRead = null
}

function reset() {
  invalidateSession()
  clearSelection()
  if (props.visible && internalVisible.value) activeSession = Symbol()
}

function returnToUpload() {
  reset()
  void nextTick(() => dialog.value?.querySelector<HTMLElement>('.bookmark-import__upload-button')?.focus())
}

watch(() => props.visible, visible => {
  internalVisible.value = visible
  reset()
}, { immediate: true })

watch(internalVisible, (visible, _, onCleanup) => {
  if (!visible) return

  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  let release: (() => void) | undefined
  let current = true
  onCleanup(() => {
    current = false
    release?.()
    if (opener?.isConnected) opener.focus()
  })

  void nextTick(() => {
    const host = dialog.value
    if (!current || !host) return
    const restore = isolateBackground({ root: document.body, modalElement: host })
    const deactivate = activateFocusTrap({
      container: host,
      initialFocus: host.querySelector<HTMLElement>('.bookmark-import__upload-button') ?? host,
    })
    release = () => {
      deactivate()
      restore()
    }
  })
}, { immediate: true, flush: 'post' })

function isCurrentRead(session: symbol, read: symbol) {
  return props.visible && internalVisible.value && activeSession === session && activeRead === read
}

async function handleFileSelect(event: Event) {
  const file = (event.currentTarget as HTMLInputElement).files?.[0]
  const session = activeSession
  if (!file || !session || !props.visible || !internalVisible.value) return

  const read = Symbol()
  activeRead = read
  phase.value = 'read'
  void nextTick(() => {
    if (isCurrentRead(session, read) && phase.value === 'read') {
      dialog.value?.querySelector<HTMLElement>('.bookmark-import__button--cancel')?.focus()
    }
  })

  try {
    const parsed = await parseBookmarkFromFile(file)
    if (!isCurrentRead(session, read)) return

    bookmarks.value = deduplicateBookmarks(parsed)
    selectedUrls.value = new Set()
    phase.value = 'preview'
  } catch (cause) {
    if (!isCurrentRead(session, read)) return

    error.value = cause instanceof Error ? cause.message : '解析书签文件失败'
    bookmarks.value = []
    selectedUrls.value = new Set()
    phase.value = 'error'
  }
}

function selectBookmark(url: string, event: Event) {
  if ((event.currentTarget as HTMLInputElement).checked) selectedUrls.value.add(url)
  else selectedUrls.value.delete(url)
}

function dismiss() {
  internalVisible.value = false
  reset()
}

function cancel() {
  dismiss()
  emit('close')
}

function confirm() {
  if (phase.value !== 'preview' || !selectedUrls.value.size) return

  const selected = Array.from(selectedUrls.value, url => importsByUrl.value.get(url)!)
  dismiss()
  emit('confirm', selected)
}

onBeforeUnmount(invalidateSession)
defineExpose({ reset })
</script>

<template>
  <Teleport to="body">
    <div
      v-if="internalVisible"
      ref="dialog"
      class="bookmark-import-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="导入书签"
      tabindex="-1"
      @keydown.esc.capture.stop.prevent="cancel"
    >
      <AppModal :model-value="true" title="导入书签" @update:model-value="cancel">
        <section v-if="phase === 'pick'" class="bookmark-import__status">
          <input ref="fileInput" type="file" accept=".html" hidden @change="handleFileSelect" />
          <p>请选择从浏览器导出的 HTML 书签文件。</p>
          <AppButton
            type="primary"
            icon="folder-open"
            class="bookmark-import__upload-button"
            @click="fileInput?.click()"
          >选择书签文件</AppButton>
        </section>
        <section v-else-if="phase === 'read'" class="bookmark-import__loading bookmark-import__status" role="status">
          <AppIcon name="spinner" decorative />
          <p class="bookmark-import__loading-text">正在解析书签文件...</p>
        </section>
        <section v-else-if="phase === 'error'" class="bookmark-import__error bookmark-import__status" role="alert">
          <p class="bookmark-import__error-text">{{ error }}</p>
          <AppButton type="secondary" class="bookmark-import__retry-button" @click="returnToUpload">重试</AppButton>
        </section>
        <section v-else-if="!bookmarks.length" class="bookmark-import__status">
          <p>未找到书签</p>
          <AppButton type="secondary" @click="returnToUpload">重新选择文件</AppButton>
        </section>
        <template v-else>
          <div class="bookmark-import__header-row">
            <label class="bookmark-import__select-all">
              <input
                v-model="isAllSelected"
                type="checkbox"
                :indeterminate.prop="selectedUrls.size > 0 && !isAllSelected"
              />
              全选
            </label>
            <span class="bookmark-import__count">{{ selectedUrls.size }}/{{ bookmarks.length }}</span>
          </div>
          <ul class="bookmark-import__bookmark-list">
            <li v-for="bookmark in bookmarks" :key="bookmark.url">
              <label class="bookmark-import__bookmark-item">
                <input
                  type="checkbox"
                  :checked="selectedUrls.has(bookmark.url)"
                  @change="selectBookmark(bookmark.url, $event)"
                />
                <span class="bookmark-import__bookmark-info">
                  <span class="bookmark-import__bookmark-name">{{ bookmark.name }}</span>
                  <span class="bookmark-import__bookmark-url">{{ bookmark.url }}</span>
                  <span v-if="bookmark.tags?.length" class="bookmark-import__bookmark-tags">
                    <AppTag
                      v-for="(tag, index) in bookmark.tags"
                      :key="index"
                      class="bookmark-import__tag"
                      :text="tag"
                    />
                  </span>
                </span>
              </label>
            </li>
          </ul>
        </template>
        <template #footer>
          <AppButton type="secondary" class="bookmark-import__button--cancel" @click="cancel">取消</AppButton>
          <AppButton
            type="primary"
            class="bookmark-import__button--confirm"
            :disabled="!selectedUrls.size"
            @click="confirm"
          >导入 ({{ selectedUrls.size }})</AppButton>
        </template>
      </AppModal>
    </div>
  </Teleport>
</template>

<style scoped>
.bookmark-import__status {
  display: grid;
  justify-items: start;
  gap: var(--spacing-sm);
  color: var(--text-secondary);
}

.bookmark-import__status p {
  margin: 0;
}

.bookmark-import__header-row,
.bookmark-import__select-all {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.bookmark-import__header-row {
  justify-content: space-between;
  padding-block-end: var(--spacing-sm);
  border-block-end: 1px solid var(--border-color);
}

.bookmark-import__bookmark-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.bookmark-import__bookmark-item {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-sm);
  padding-block: var(--spacing-sm);
  cursor: pointer;
}

.bookmark-import__bookmark-list li + li {
  border-block-start: 1px solid var(--border-color);
}

.bookmark-import__bookmark-info {
  display: grid;
  min-width: 0;
  gap: var(--spacing-xs);
  overflow-wrap: anywhere;
}

.bookmark-import__bookmark-url,
.bookmark-import__count {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.bookmark-import__bookmark-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
}
</style>
