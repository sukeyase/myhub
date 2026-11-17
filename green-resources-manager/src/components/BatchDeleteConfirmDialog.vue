<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { activateFocusTrap, isolateBackground } from '../utils/modalFocus'
import AppButton from './common/AppButton.vue'
import AppIcon from './common/AppIcon.vue'
import AppModal from './common/AppModal.vue'

const props = withDefaults(defineProps<{
  visible?: boolean
  count?: number
}>(), { visible: false, count: 0 })
const emit = defineEmits<{ close: []; confirm: [] }>()
const dialog = ref<HTMLElement | null>(null)

function requestClose() {
  emit('close')
}

watch(() => props.visible, (visible, _, onCleanup) => {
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
      initialFocus: host.querySelector<HTMLElement>('.batch-delete-confirm-dialog__cancel') ?? host,
    })

    release = () => {
      deactivate()
      restore()
    }
  })
}, { immediate: true, flush: 'post' })
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="dialog"
      class="batch-delete-confirm-dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="$t('common.resourceTrash.batchRemoveTitle')"
      tabindex="-1"
      @keydown.esc.capture.stop.prevent="requestClose"
    >
      <AppModal
        :model-value="true"
        :title="$t('common.resourceTrash.batchRemoveTitle')"
        :close-label="$t('common.close')"
        max-width="28.125rem"
        @update:model-value="requestClose"
      >
        <div class="batch-delete-confirm-dialog__content">
          <AppIcon name="warning" decorative size="24" />
          <div class="batch-delete-confirm-dialog__copy">
            <p class="batch-delete-confirm-dialog__prompt">{{ $t('common.resourceTrash.batchRemovePrompt') }}</p>
            <p class="batch-delete-confirm-dialog__description">
              {{ $t('common.resourceTrash.batchRemoveDescription', { count }) }}
            </p>
          </div>
        </div>

        <template #footer>
          <AppButton
            type="secondary"
            class="batch-delete-confirm-dialog__cancel"
            @click="requestClose"
          >{{ $t('common.cancel') }}</AppButton>
          <AppButton
            type="danger"
            class="batch-delete-confirm-dialog__confirm"
            @click="emit('confirm')"
          >{{ $t('common.resourceTrash.batchRemoveConfirm') }}</AppButton>
        </template>
      </AppModal>
    </div>
  </Teleport>
</template>

<style scoped>
.batch-delete-confirm-dialog__content {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: var(--spacing-sm);
}

.batch-delete-confirm-dialog__copy {
  display: grid;
  gap: var(--spacing-xs);
  min-width: 0;
}

.batch-delete-confirm-dialog__prompt,
.batch-delete-confirm-dialog__description {
  margin: 0;
  overflow-wrap: anywhere;
}

.batch-delete-confirm-dialog__prompt {
  font-weight: var(--font-weight-semibold);
}

.batch-delete-confirm-dialog__description {
  color: var(--text-secondary);
}
</style>
