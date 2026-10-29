<template>
  <div class="settings-section version-information">
    <section class="service-group" aria-labelledby="version-information-title">
      <header class="service-heading">
        <AppIcon name="settings" decorative size="16" />
        <div>
          <h3 id="version-information-title">{{ $t('settings.updates.title') }}</h3>
          <p>{{ $t('settings.updates.description') }}</p>
        </div>
      </header>

      <div class="setting-item" role="group" aria-labelledby="installed-version-title">
        <div class="setting-label">
          <span id="installed-version-title" class="setting-title">{{ $t('settings.updates.versionTitle') }}</span>
          <span class="setting-desc">{{ $t('settings.updates.versionDescription') }}</span>
        </div>
        <div class="setting-control">
          <span class="version-value">{{ currentVersion }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<script lang="ts">
import { useServiceSettingsExit } from '../../composables/useServiceSettingsExit'
import AppIcon from '../common/AppIcon.vue'
import packageJson from '../../../package.json'

export default {
  name: 'UpdateSettings',
  setup() {
    return useServiceSettingsExit()
  },
  components: { AppIcon },
  props: {
    settings: {
      type: Object,
      required: true
    },
    currentVersion: {
      type: String,
      default: packageJson.version
    }
  },
  emits: ['update:settings']
}
</script>

<style scoped>
.settings-section { container-type: inline-size; width: 100%; min-width: 0; color: var(--text-primary); }
.service-group { min-width: 0; padding: clamp(1rem, 2.2vw, 1.4rem); border: 1px solid color-mix(in srgb, var(--border-color) 82%, var(--color-primary) 18%); border-radius: var(--radius-xl); background: var(--bg-card); }
.service-heading { display: grid; grid-template-columns: 1rem minmax(0, 1fr); align-items: start; gap: .65rem; margin-block-end: .8rem; }
.service-heading :deep(svg) { margin-block-start: .15rem; }
.service-heading h3 { margin: 0; font-size: 1rem; font-weight: 650; line-height: 1.35; overflow-wrap: anywhere; }
.service-heading p { margin: .3rem 0 0; color: var(--text-secondary); font-size: .875rem; line-height: 1.5; overflow-wrap: anywhere; }
.setting-item { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: .65rem 1.25rem; min-width: 0; padding: .9rem 0; border-top: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent); }
.setting-label { display: flex; flex: 1 1 15rem; flex-direction: column; gap: .3rem; min-width: 0; overflow-wrap: anywhere; }
.setting-title { color: var(--text-primary); font-size: .95rem; font-weight: 650; line-height: 1.35; }
.setting-desc { max-width: 58ch; color: var(--text-secondary); font-size: .82rem; line-height: 1.5; }
.setting-control { display: flex; align-items: center; min-width: 0; max-width: 100%; }
.version-value { display: inline-block; max-width: 100%; padding: .35rem .6rem; border: 1px solid var(--border-color); border-radius: var(--radius-md); background: var(--bg-popover); color: var(--text-primary); font: 600 .9rem/1.4 monospace; overflow-wrap: anywhere; }
:global([data-theme="a"] .version-information .service-group) { background: var(--bg-card); box-shadow: var(--shadow-xs); backdrop-filter: none; -webkit-backdrop-filter: none; }
:global([data-theme="b"] .version-information .service-group) { border-radius: var(--radius-lg); background-color: var(--bg-card); background-image: repeating-linear-gradient(180deg, transparent 0, transparent .6rem, color-mix(in srgb, var(--color-primary) 2%, transparent) .6rem, color-mix(in srgb, var(--color-primary) 2%, transparent) .67rem); box-shadow: none; }
:global([data-theme="d"] .version-information .service-group) { border-inline-start-width: 2px; background: linear-gradient(135deg, color-mix(in srgb, var(--color-primary-soft) 48%, transparent), transparent 46%), var(--bg-card); }
:global(:root[data-surface-material="frosted"] .settings-view .settings-main .version-information .service-group) { background: transparent; background-image: none; box-shadow: none; backdrop-filter: none; -webkit-backdrop-filter: none; border-color: transparent; }
@container (max-width: 480px) {
  .setting-item { flex-direction: column; align-items: stretch; }
  .setting-label { flex-basis: auto; }
  .setting-control { justify-content: flex-start; }
}
</style>
