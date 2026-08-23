<template>
  <div v-if="visible" class="loading-overlay">
    <div class="loading-content">
      <h2>Butter Manager</h2>
      <FunLoading :text="t('app.initializing')" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import FunLoading from '../../fun-ui/feedback/Loading/FunLoading.vue'

defineProps<{ visible: boolean }>()

// 保持原有文案与视觉：仅渲染启动遮罩，不参与启动流程或 Electron 初始化顺序。
const { t } = useI18n()
</script>

<style scoped>
/* 启动/加载遮罩（从 App.vue 原 scoped 样式原样迁入，保持定位/z-index/视觉） */
.loading-overlay {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background: var(--bg-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 9999;
  transition: opacity 0.3s ease;
}

.loading-content {
  text-align: center;
  color: var(--text-primary);
}

.loading-content h2 {
  margin: 0 0 20px 0;
  font-size: 1.5rem;
  font-weight: 600;
  color: var(--text-primary);
}
</style>
