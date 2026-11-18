<template>
  <BatchTagDialog
    :visible="visible"
    title="批量删除标签"
    field-label="要删除的标签"
    @close="emit('close')"
    @confirm="emit('confirm', $event)"
  />
</template>

<script setup lang="ts">
import BatchTagDialog from './BatchTagDialog.vue'

defineOptions({ name: 'BatchDeleteTagDialog' })

withDefaults(defineProps<{ visible?: boolean }>(), { visible: false })
const emit = defineEmits<{ close: []; confirm: [tags: string[]] }>()
</script>
