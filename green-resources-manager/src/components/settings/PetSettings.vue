<template>
  <div class="settings-section">
    <div class="settings-grid">
      <SettingToggle
        title="显示桌宠"
        description="在桌面上显示一个可拖动的桌宠"
        :model-value="petWindowVisible"
        :disabled="exitLocked"
        @update:model-value="onPetWindowToggle"
      />
    </div>
  </div>
</template>

<script lang="ts">
import { useServiceSettingsExit } from '../../composables/useServiceSettingsExit'
import notify from '../../utils/NotificationService'
import SettingToggle from './SettingToggle.vue'

export default {
  name: 'PetSettings',
  setup() { return useServiceSettingsExit() },
  components: {
    SettingToggle
  },
  props: {
    settings: {
      type: Object,
      required: true
    }
  },
  emits: ['update:settings'],
  data() {
    return {
      petWindowVisible: false,
      nativeQueue: Promise.resolve()
    }
  },
  async mounted() {
    // 检查桌宠窗口是否可见
    await this.checkPetWindowVisibility()
  },
  methods: {
    checkPetWindowVisibility() {
      return this.queuePetOperation(() => this.readPetWindowVisibility())
    },
    queuePetOperation(command: () => Promise<void>) {
      if (!this.acceptsServiceInput()) return Promise.resolve()
      const previous = this.nativeQueue
      const operation = this.runServiceOperation(async () => {
        await previous
        if (this.isServiceOwnerAlive()) await command()
      })
      this.nativeQueue = operation.catch(() => {})
      return operation
    },
    async readPetWindowVisibility() {
      try {
        if (window.electronAPI && window.electronAPI.isPetWindowVisible) {
          const result = await window.electronAPI.isPetWindowVisible()
          if (!this.isServiceOwnerAlive()) return
          this.petWindowVisible = result.visible || false
        }
      } catch (error) {
        console.error('检查桌宠窗口状态失败:', error)
      }
    },
    
    onPetWindowToggle(newValue: boolean) {
      return this.queuePetOperation(() => this.performPetWindowToggle(newValue))
    },
    async performPetWindowToggle(newValue: boolean) {
      this.petWindowVisible = newValue
      try {
        if (window.electronAPI && window.electronAPI.togglePetWindow) {
          const result = await window.electronAPI.togglePetWindow()
          if (!this.isServiceOwnerAlive()) return
          if (result.success) {
            this.petWindowVisible = result.visible || false
            notify.success(
              '桌宠已' + (this.petWindowVisible ? '显示' : '隐藏'),
              this.petWindowVisible ? '桌宠已显示在桌面上，可以拖动它' : '桌宠已隐藏'
            )
          } else {
            // 恢复状态
            this.petWindowVisible = !newValue
            notify.error('操作失败', '无法切换桌宠显示状态')
          }
        } else {
          notify.warning('功能不可用', '当前环境不支持桌宠功能')
          this.petWindowVisible = !newValue
        }
      } catch (error: any) {
        if (!this.isServiceOwnerAlive()) return
        console.error('切换桌宠显示状态失败:', error)
        notify.error('操作失败', `切换桌宠显示状态失败: ${error.message}`)
        this.petWindowVisible = !newValue
      }
    }
  }
}
</script>

<style scoped>
.settings-section {
  border-bottom: 1px solid var(--border-color);
  padding: 30px;
  transition: border-color 0.3s ease;
}

.settings-grid {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
</style>

