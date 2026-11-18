<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      tabindex="-1"
      @keydown.esc.capture.stop.prevent="cancel"
    >
      <AppModal
        :model-value="true"
        :title="title"
        :close-label="$t('common.close')"
        max-width="38rem"
        @update:model-value="handleVisibilityChange"
      >
        <div class="scraper-update-dialog__body">
          <p v-if="!selectedOption" class="scraper-update-dialog__hint" role="status">未找到匹配的刮削数据</p>
          <template v-else>
            <fieldset v-if="options.length > 1" class="scraper-update-dialog__choices">
              <legend>找到 {{ options.length }} 条匹配的刮削数据，请选择一条应用</legend>
              <div class="scraper-update-dialog__list">
                <label
                  v-for="({ match, name, type }, index) in options"
                  :key="match._id"
                  class="scraper-update-dialog__match"
                  :class="{ 'scraper-update-dialog__match--selected': index === activeIndex }"
                >
                  <input
                    v-model="activeIndex"
                    type="radio"
                    :name="choiceGroup"
                    :value="index"
                    :tabindex="index === activeIndex ? 0 : -1"
                  />
                  <span class="scraper-update-dialog__match-details">
                    <span class="scraper-update-dialog__name">{{ name }}</span>
                    <span v-if="type" class="scraper-update-dialog__type">{{ type }}</span>
                  </span>
                </label>
              </div>
            </fieldset>
            <div v-else class="scraper-update-dialog__single">
              <p class="scraper-update-dialog__hint">找到 1 条匹配的刮削数据</p>
              <div class="scraper-update-dialog__match-details">
                <span class="scraper-update-dialog__name">{{ selectedOption.name }}</span>
                <span v-if="selectedOption.type" class="scraper-update-dialog__type">{{ selectedOption.type }}</span>
              </div>
            </div>

            <section class="scraper-update-dialog__preview" :aria-labelledby="previewHeadingId">
              <h4 :id="previewHeadingId">更新预览</h4>
              <p class="scraper-update-dialog__hint" role="status">
                <template v-if="!selectedOption.data">无法读取这条刮削数据</template>
                <template v-else-if="updateEntries.length">将补全 {{ updateEntries.length }} 个空字段</template>
                <template v-else>主存档已有完整数据，无需更新</template>
              </p>
              <dl v-if="updateEntries.length" class="scraper-update-dialog__fields">
                <div v-for="{ key, value } in updateEntries" :key="key" class="scraper-update-dialog__field">
                  <dt>{{ key }}</dt>
                  <dd>{{ formatValue(value) }}</dd>
                </div>
              </dl>
            </section>
          </template>
        </div>

        <template #footer>
          <AppButton type="secondary" class="scraper-update-dialog__cancel" @click="cancel">取消</AppButton>
          <AppButton type="primary" :disabled="updateEntries.length === 0" @click="confirm">更新</AppButton>
        </template>
      </AppModal>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import AppButton from './common/AppButton.vue'
import AppModal from './common/AppModal.vue'
import { activateFocusTrap, isolateBackground } from '../utils/modalFocus'

interface ScraperMatch {
  _id: string | number
  jsonData?: unknown
  matchType?: string
}

const props = withDefaults(defineProps<{
  visible?: boolean
  matches?: ScraperMatch[]
  currentItem?: Record<string, unknown> | null
}>(), {
  visible: false,
  matches: () => [],
  currentItem: null,
})

const emit = defineEmits<{ confirm: [match: ScraperMatch]; cancel: [] }>()
const title = '刮削补全'
const id = useId()
const choiceGroup = `scraper-match-${id}`
const previewHeadingId = `scraper-preview-${id}`
const matchTypes = new Map([
  ['name', '同名'],
  ['folder', '同文件夹'],
  ['name+folder', '同名+同文件夹'],
])
// 与刮削库写入规则一致，身份字段、匹配字段和保留键不出现在补全预览。
const excludedKeys = new Set([
  'id', 'resourceType', 'resource_type', 'resourceFileName', 'resourceFolderName',
  '__proto__', 'constructor', 'prototype',
])

const dialog = ref<HTMLElement | null>(null)
const selectedIndex = ref(0)
const activeIndex = computed({
  get: () => props.matches[selectedIndex.value] ? selectedIndex.value : 0,
  set: (index: number) => { selectedIndex.value = index },
})
const options = computed(() => props.matches.map(match => {
  const data = readRecord(match.jsonData)
  return {
    match,
    data,
    name: data?.name || data?.resourcePath || `刮削 #${match._id}`,
    type: matchTypes.get(match.matchType ?? ''),
  }
}))
const selectedOption = computed(() => options.value[activeIndex.value])
const updateEntries = computed(() => {
  const currentItem = props.currentItem
  const data = selectedOption.value?.data
  if (!currentItem || !data) return []

  const entries = []
  for (const [key, value] of Object.entries(data)) {
    if (excludedKeys.has(key) || isEmpty(value)) continue
    const field = currentItem[key]
    const current = field && typeof field === 'object' && 'value' in field ? field.value : field
    if (isEmpty(current)) entries.push({ key, value })
  }
  return entries
})

function readRecord(input: unknown): Record<string, unknown> | null {
  try {
    const value: unknown = typeof input === 'string' ? JSON.parse(input) : input
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  } catch {
    return null
  }
}

function isEmpty(value: unknown) {
  return value === null || value === undefined || value === ''
}

function formatValue(value: unknown) {
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function confirm() {
  const match = selectedOption.value?.match
  if (match && updateEntries.value.length) emit('confirm', match)
}

function cancel() {
  emit('cancel')
}

function handleVisibilityChange(visible: boolean) {
  if (!visible) cancel()
}

watch(() => props.matches, () => { selectedIndex.value = 0 })

watch(() => props.visible, (visible, _, onCleanup) => {
  if (!visible) return

  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  let release: (() => void) | undefined
  let active = true
  onCleanup(() => {
    active = false
    release?.()
    if (opener?.isConnected) opener.focus()
  })

  void nextTick(() => {
    const host = dialog.value
    if (!active || !host) return
    const initialFocus = host.querySelector<HTMLElement>('input[type="radio"]:checked') ??
      host.querySelector<HTMLElement>('.scraper-update-dialog__cancel') ?? host
    const releaseTrap = activateFocusTrap({ container: host, initialFocus })
    const restoreBackground = isolateBackground({ root: document.body, modalElement: host })
    release = () => {
      releaseTrap()
      restoreBackground()
    }
  })
}, { immediate: true, flush: 'post' })
</script>

<style scoped>
.scraper-update-dialog__body,
.scraper-update-dialog__list,
.scraper-update-dialog__single,
.scraper-update-dialog__preview {
  display: grid;
  min-inline-size: 0;
}

.scraper-update-dialog__body {
  gap: var(--spacing-lg);
}

.scraper-update-dialog__hint,
.scraper-update-dialog__choices legend {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.scraper-update-dialog__choices {
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.scraper-update-dialog__choices legend {
  margin-block-end: var(--spacing-sm);
  padding: 0;
}

.scraper-update-dialog__list,
.scraper-update-dialog__single,
.scraper-update-dialog__preview {
  gap: var(--spacing-sm);
}

.scraper-update-dialog__match,
.scraper-update-dialog__single,
.scraper-update-dialog__preview {
  padding: var(--spacing-md);
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-md);
  background: var(--surface-card-background, var(--bg-card));
}

.scraper-update-dialog__match {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  box-sizing: border-box;
  min-inline-size: 0;
  min-block-size: var(--control-min-block-size);
  cursor: pointer;
}

.scraper-update-dialog__match:hover {
  background: var(--action-secondary-bg);
}

.scraper-update-dialog__match--selected {
  border-color: var(--color-primary);
  background: var(--action-secondary-hover);
}

.scraper-update-dialog__match:has(input:focus-visible) {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.scraper-update-dialog__match input {
  flex: none;
  margin: 0;
  accent-color: var(--color-primary);
  cursor: inherit;
}

.scraper-update-dialog__match-details {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--spacing-xs) var(--spacing-md);
  min-inline-size: 0;
}

.scraper-update-dialog__name {
  min-inline-size: 0;
  color: var(--text-primary);
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}

.scraper-update-dialog__type {
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  background: var(--action-secondary-bg);
  font-size: var(--font-size-sm);
  overflow-wrap: anywhere;
}

.scraper-update-dialog__preview h4,
.scraper-update-dialog__fields,
.scraper-update-dialog__field dd {
  margin: 0;
}

.scraper-update-dialog__preview h4 {
  font-size: var(--font-size-md);
}

.scraper-update-dialog__field {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  gap: var(--spacing-md);
  padding-block: var(--spacing-sm);
  border-block-start: 1px solid var(--surface-border-color, var(--border-color));
  font-size: var(--font-size-base);
  overflow-wrap: anywhere;
  user-select: text;
}

.scraper-update-dialog__field dt {
  color: var(--text-secondary);
}

.scraper-update-dialog__field dd {
  white-space: pre-wrap;
}
</style>
