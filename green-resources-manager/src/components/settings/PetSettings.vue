<template>
  <div class="settings-section pet-settings">
    <section class="service-group">
      <header class="service-heading">
        <AppIcon name="paw" decorative size="16" />
        <div><h3>{{ $t('settings.pet.title') }}</h3><p>{{ $t('settings.pet.description') }}</p></div>
      </header>
      <div class="settings-grid">
      <SettingToggle
        :title="$t('settings.pet.toggleTitle')"
        :description="$t('settings.pet.toggleDescription')"
        :model-value="petWindowVisible"
        :disabled="exitLocked"
        @update:model-value="onPetWindowToggle"
      />
      </div>
      <div class="service-announcement" role="status" aria-live="polite" aria-atomic="true">{{ feedbackKey ? $t('settings.pet.' + feedbackKey) : '' }}</div>
    </section>
  </div>
</template>

<script lang="ts">
import { useServiceSettingsExit } from '../../composables/useServiceSettingsExit'
import notify from '../../utils/NotificationService'
import AppIcon from '../common/AppIcon.vue'
import SettingToggle from './SettingToggle.vue'

export default {
  name: 'PetSettings',
  setup() { return useServiceSettingsExit() },
  components: {
    SettingToggle, AppIcon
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
      feedbackKey: '',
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
            this.feedbackKey = this.petWindowVisible ? 'shown' : 'hidden'
            notify.success(this.$t('settings.pet.' + this.feedbackKey + 'Title'), this.$t('settings.pet.' + this.feedbackKey))
          } else {
            // 恢复状态
            this.petWindowVisible = !newValue
            this.feedbackKey = 'failed'
            notify.error(this.$t('settings.pet.failedTitle'), this.$t('settings.pet.failed'))
          }
        } else {
          this.feedbackKey = 'unavailable'
          notify.warning(this.$t('settings.pet.unavailableTitle'), this.$t('settings.pet.unavailable'))
          this.petWindowVisible = !newValue
        }
      } catch (error: any) {
        if (!this.isServiceOwnerAlive()) return
        console.error('切换桌宠显示状态失败:', error)
        this.feedbackKey = 'failed'
        notify.error(this.$t('settings.pet.failedTitle'), this.$t('settings.pet.failed'))
        this.petWindowVisible = !newValue
      }
    }
  }
}
</script>

<style scoped>

.settings-section { container-type: inline-size; width: 100%; min-width: 0; color: var(--text-primary); }
.service-group { min-width: 0; padding: clamp(1rem, 2.2vw, 1.4rem); border: 1px solid color-mix(in srgb, var(--border-color) 82%, var(--color-primary) 18%); border-radius: var(--radius-xl); background: var(--bg-card); }
.service-heading { display: grid; grid-template-columns: 1rem minmax(0, 1fr); align-items: start; gap: .65rem; margin-block-end: .45rem; }
.service-heading > :first-child { color: var(--color-primary); margin-block-start: .15rem; }
.service-heading h3 { margin: 0; font-size: 1rem; font-weight: 650; line-height: 1.35; overflow-wrap: anywhere; }
.service-heading p { margin: .3rem 0 0; color: var(--text-secondary); font-size: .875rem; line-height: 1.5; overflow-wrap: anywhere; }
.settings-grid { border: 0; padding: 0; margin: 0; min-width: 0; display: grid; }
:deep(.setting-item) { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: .65rem 1.25rem; min-width: 0; padding: .9rem 0; border-bottom: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent); }
:deep(.setting-item:last-child) { border-bottom: 0; }
:deep(.setting-label) { display: flex; flex: 1 1 15rem; flex-direction: column; gap: .3rem; min-width: 0; overflow-wrap: anywhere; }
:deep(.setting-title) { color: var(--text-primary); font-size: .95rem; font-weight: 650; line-height: 1.35; }
:deep(.setting-desc) { max-width: 58ch; color: var(--text-secondary); font-size: .82rem; line-height: 1.5; }
:deep(.setting-control) { display: flex; align-items: center; gap: .6rem; min-width: 0; max-width: 100%; }
:deep(.fun-switch) { box-sizing: border-box; flex: 0 0 52px; width: 52px; height: 44px; }
:deep(.fun-switch__slider) { top: 10px; bottom: 10px; border-radius: var(--radius-pill); background: var(--bg-popover); }
:deep(.fun-switch__slider::before) { background: var(--bg-card); }
:deep(.fun-switch input:checked + .fun-switch__slider) { background: var(--color-primary); }
:deep(.fun-switch input:focus-visible + .fun-switch__slider) { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.service-announcement { font-size: .82rem; line-height: 1.5; color: var(--text-secondary); overflow-wrap: anywhere; }
.service-announcement:empty { display: block; height: 0; }
:global([data-theme="a"] .pet-settings .service-group), :global([data-theme="a"] .update-settings .service-group) { background: color-mix(in srgb, var(--bg-card) 84%, transparent); box-shadow: var(--shadow-xs); backdrop-filter: blur(.55rem); }
:global([data-theme="b"] .pet-settings .service-group), :global([data-theme="b"] .update-settings .service-group) { border-radius: var(--radius-lg); background-color: var(--bg-card); background-image: repeating-linear-gradient(180deg, transparent 0, transparent .6rem, color-mix(in srgb, var(--color-primary) 2%, transparent) .6rem, color-mix(in srgb, var(--color-primary) 2%, transparent) .67rem); box-shadow: none; }
:global([data-theme="d"] .pet-settings .service-group), :global([data-theme="d"] .update-settings .service-group) { border-inline-start-width: 2px; background: linear-gradient(135deg, color-mix(in srgb, var(--color-primary-soft) 48%, transparent), transparent 46%), var(--bg-card); }
@container (max-width: 480px) {
  :deep(.setting-item) { flex-direction: column; align-items: stretch; }
  :deep(.setting-label) { flex-basis: auto; }
  :deep(.setting-control) { justify-content: flex-start; }
}
@media (prefers-reduced-motion: reduce) {
  :deep(.setting-item), :deep(.setting-title), :deep(.setting-desc), :deep(.fun-switch__slider), :deep(.fun-switch__slider::before), .btn { transition: none; }
}
</style>
