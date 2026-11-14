<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="dialog"
      class="path-update-dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      tabindex="-1"
      @keydown.esc.capture.stop.prevent="requestCancel"
    >
      <AppModal
        :model-value="true"
        :title="title"
        :close-label="$t('common.close')"
        content-class="path-update-dialog__sheet"
        @update:model-value="handleVisibilityChange"
      >
        <p class="path-update-dialog__description">{{ description }}</p>
        <dl class="path-update-dialog__comparison">
          <div class="path-update-dialog__resource">
            <dt>{{ itemNameLabel }}</dt>
            <dd>{{ itemName }}</dd>
          </div>
          <div class="path-update-dialog__card">
            <dt>
              <span>当前路径</span>
              <span class="path-update-dialog__status path-update-dialog__status--missing">{{ missingLabel }}</span>
            </dt>
            <dd><code>{{ oldPath }}</code></dd>
          </div>
          <div class="path-update-dialog__card">
            <dt>
              <span>新路径</span>
              <span class="path-update-dialog__status path-update-dialog__status--found">{{ foundLabel }}</span>
            </dt>
            <dd><code>{{ newPath }}</code></dd>
          </div>
        </dl>
        <p class="path-update-dialog__question">{{ question }}</p>

        <template #footer>
          <AppButton type="secondary" class="path-update-dialog__cancel" @click="requestCancel">{{ cancelText }}</AppButton>
          <AppButton type="primary" @click="emit('confirm')">{{ confirmText }}</AppButton>
        </template>
      </AppModal>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import AppButton from './common/AppButton.vue'
import AppModal from './common/AppModal.vue'
import { activateFocusTrap, isolateBackground } from '../utils/modalFocus'

const props = withDefaults(defineProps<{
  visible?: boolean
  title?: string
  description?: string
  itemNameLabel?: string
  itemName?: string
  oldPath?: string
  newPath?: string
  missingLabel?: string
  foundLabel?: string
  question?: string
  cancelText?: string
  confirmText?: string
}>(), {
  visible: false,
  title: '更新路径',
  description: '发现同名但路径不同的文件：',
  itemNameLabel: '名称',
  itemName: '',
  oldPath: '',
  newPath: '',
  missingLabel: '文件丢失',
  foundLabel: '文件存在',
  question: '是否要更新路径？',
  cancelText: '取消',
  confirmText: '更新路径',
})

const emit = defineEmits<{ confirm: []; cancel: [] }>()
const dialog = ref<HTMLElement | null>(null)

function requestCancel() {
  emit('cancel')
}

function handleVisibilityChange(visible: boolean) {
  if (!visible) requestCancel()
}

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
    const restoreBackground = isolateBackground({ root: document.body, modalElement: host })
    const releaseTrap = activateFocusTrap({
      container: host,
      initialFocus: host.querySelector<HTMLElement>('.path-update-dialog__cancel') ?? host,
    })
    release = () => {
      releaseTrap()
      restoreBackground()
    }
  })
}, { immediate: true, flush: 'post' })
</script>

<style scoped>
.path-update-dialog__description,
.path-update-dialog__question {
  margin: 0;
}

.path-update-dialog__comparison {
  display: grid;
  gap: var(--spacing-sm);
  margin: var(--spacing-lg) 0;
}

.path-update-dialog__resource,
.path-update-dialog__card dt {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs) var(--spacing-sm);
}

.path-update-dialog__resource dt {
  color: var(--text-secondary);
}

.path-update-dialog__resource dd,
.path-update-dialog__card dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.path-update-dialog__card {
  min-width: 0;
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-md);
  background: var(--surface-card-background, var(--bg-card));
}

.path-update-dialog__card dt {
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--spacing-xs);
  font-weight: var(--font-weight-semibold);
}

.path-update-dialog__card code {
  color: var(--text-primary);
  font-family: var(--font-family-mono, monospace);
  font-size: var(--font-size-sm);
  overflow-wrap: anywhere;
  user-select: text;
}

.path-update-dialog__status {
  max-width: 100%;
  padding: var(--spacing-2xs) var(--spacing-xs);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  overflow-wrap: anywhere;
}

.path-update-dialog__status--missing {
  background: var(--status-error-soft);
}

.path-update-dialog__status--found {
  background: var(--status-success-soft);
}
</style>
