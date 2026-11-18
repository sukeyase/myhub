<template>
  <BatchTagDialog
    :visible="visible"
    title="批量增加标签"
    field-label="标签"
    @close="emit('close')"
    @confirm="emit('confirm', $event)"
  />
</template>

<script setup lang="ts">
import BatchTagDialog from './BatchTagDialog.vue'

defineOptions({ name: 'BatchAddTagDialog' })

withDefaults(defineProps<{ visible?: boolean }>(), { visible: false })
const emit = defineEmits<{ close: []; confirm: [tags: string[]] }>()
</script>
