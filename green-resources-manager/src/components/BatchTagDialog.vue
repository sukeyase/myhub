<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      tabindex="-1"
      @keydown.esc.capture.stop.prevent="emit('close')"
    >
      <AppModal
        :model-value="true"
        :title="title"
        :close-label="$t('common.close')"
        max-width="31.25rem"
        @update:model-value="emit('close')"
      >
        <div class="batch-tag-dialog__field">
          <span class="batch-tag-dialog__label">{{ fieldLabel }}</span>
          <AppTagInput v-model="tags" placeholder="输入标签后按回车添加" :allow-duplicate="false" />
        </div>

        <template #footer>
          <AppButton type="secondary" @click="emit('close')">取消</AppButton>
          <AppButton type="primary" @click="submitTags">保存</AppButton>
        </template>
      </AppModal>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import AppButton from './common/AppButton.vue'
import AppModal from './common/AppModal.vue'
import AppTagInput from './common/AppTagInput.vue'
import { activateFocusTrap, isolateBackground } from '../utils/modalFocus'

const props = defineProps<{ visible: boolean; title: string; fieldLabel: string }>()
const emit = defineEmits<{ close: []; confirm: [tags: string[]] }>()
const dialog = ref<HTMLElement | null>(null)
const tags = ref<string[]>([])

function submitTags() {
  if (tags.value.length) emit('confirm', [...tags.value])
}

watch(() => props.visible, (visible, _, onCleanup) => {
  if (!visible) {
    tags.value = []
    return
  }

  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  let release: (() => void) | undefined
  let current = true
  onCleanup(() => {
    current = false
    release?.()
    if (opener?.isConnected) opener.focus()
  })
  void nextTick(() => {
    const container = dialog.value
    if (!current || !container) return
    const restoreBackground = isolateBackground({ root: document.body, modalElement: container })
    const releaseTrap = activateFocusTrap({
      container,
      initialFocus: container.querySelector<HTMLElement>('input') ?? container,
    })
    release = () => {
      releaseTrap()
      restoreBackground()
    }
  })
}, { immediate: true, flush: 'post' })
</script>

<style scoped>
.batch-tag-dialog__field {
  display: grid;
  gap: var(--spacing-sm);
  min-width: 0;
}

.batch-tag-dialog__label {
  color: var(--text-primary);
  font-weight: var(--font-weight-semibold);
}
</style>
