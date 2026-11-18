<template>
  <div v-if="visible" class="grm-desktop-boot-overlay" role="status" aria-live="polite">
    <div class="grm-desktop-boot-overlay__content">
      <h2>{{ appTitle }}</h2>
      <FunLoading :text="t('app.initializing')" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import FunLoading from '../../fun-ui/feedback/Loading/FunLoading.vue'

withDefaults(defineProps<{
  visible: boolean
  appTitle?: string
}>(), {
  appTitle: 'myhub（我的仓库）',
})

const { t } = useI18n()
</script>

<style scoped>
.grm-desktop-boot-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-primary);
  color: var(--text-primary);
  transition: opacity 0.3s ease;
}

.grm-desktop-boot-overlay__content {
  color: var(--text-primary);
  text-align: center;
}

.grm-desktop-boot-overlay__content h2 {
  margin: 0 0 20px;
  color: var(--text-primary);
  font-size: 1.5rem;
  font-weight: 650;
}
</style>
