<template>
  <div class="settings-section archive-settings">
    <fieldset class="settings-grid archive-settings__group" :disabled="exitLocked">
      <legend class="visually-hidden">{{ t('settings.archive.title') }}</legend>
      <header class="archive-settings__heading">
        <span class="archive-settings__mark" aria-hidden="true"></span>
        <div>
          <h3>{{ t('settings.archive.title') }}</h3>
          <p>{{ t('settings.archive.description') }}</p>
        </div>
      </header>
      <div class="password-editor-container">
        <div class="password-editor-header">
          <span class="password-count" role="status">{{ hasLoaded ? t('settings.archive.passwordCount', { count: passwords.length }) : t('settings.archive.notLoaded') }}</span>
          <div class="password-actions">
            <AppButton size="lg" icon="plus" class="btn-add" @click="addPassword" :disabled="!hasLoaded">
              {{ t('settings.archive.addPassword') }}
            </AppButton>
            <AppButton size="lg" type="primary" icon="save" :loading="isSaving" :aria-busy="isSaving" class="btn-save" @click="savePasswords" :disabled="!hasLoaded">
              {{ isSaving ? t('settings.archive.saving') : t('common.save') }}
            </AppButton>
          </div>
        </div>
        <div v-if="!hasLoaded" class="password-load-status" role="status">
          <p v-if="isLoading">{{ t('settings.archive.loading') }}</p>
          <template v-else>
            <p>{{ t('settings.archive.loadFailed') }}</p>
            <AppButton size="lg" icon="refresh" class="btn-retry" @click="loadPasswords">{{ t('settings.archive.retry') }}</AppButton>
          </template>
        </div>
        <div v-else-if="loadError" class="password-load-status" role="status">
          <p>{{ t('settings.archive.reloadFailedPreserved') }}</p>
          <AppButton size="lg" icon="refresh" class="btn-retry" @click="loadPasswords" :disabled="isLoading">{{ t('settings.archive.retry') }}</AppButton>
        </div>
        <div class="password-list">
          <div v-for="(password, index) in passwords" :key="index" class="password-item">
            <label class="password-label">
              <span class="visually-hidden">{{ t('settings.archive.passwordLabel', { index: index + 1 }) }}</span>
              <input :value="password" type="text" class="password-input" :placeholder="t('settings.archive.passwordPlaceholder')"
                autocomplete="off" autocapitalize="off" :spellcheck="false" @input="handlePasswordInput(index, $event)" />
            </label>
            <AppButton size="lg" type="danger" variant="ghost" icon="trash" class="btn-remove" @click="removePassword(index)"
              :title="t('settings.archive.removePassword', { index: index + 1 })" :aria-label="t('settings.archive.removePassword', { index: index + 1 })" />
          </div>
          <div v-if="hasLoaded && passwords.length === 0" class="empty-passwords"><p>{{ t('settings.archive.empty') }}</p></div>
        </div>
        <div class="password-editor-footer">
          <div class="footer-actions">
            <AppButton size="lg" variant="ghost" icon="folder" class="btn-open-folder" @click="openPasswordFolder">{{ t('settings.archive.openFolder') }}</AppButton>
            <AppButton size="lg" variant="ghost" icon="file" class="btn-open-file" @click="openPasswordFile">{{ t('settings.archive.openFile') }}</AppButton>
          </div>
        </div>
      </div>
    </fieldset>
  </div>
</template>

<script lang="ts">
import { useI18n } from 'vue-i18n'
import AppButton from '../common/AppButton.vue'
import notify from '../../utils/NotificationService.ts'
import { useArchiveSettingsDraft } from '../../composables/useArchiveSettingsDraft'

export default {
  name: 'ArchiveSettings',
  components: { AppButton },
  props: { settings: { type: Object, required: true } },
  emits: ['update:settings'],
  setup() {
    const { t } = useI18n()
    const draft = useArchiveSettingsDraft(window.electronAPI || {}, (kind, title, message) => notify.toast(kind, title, message), t)
    function handlePasswordInput(index: number, event: Event): void {
      if (event.currentTarget instanceof HTMLInputElement) {
        draft.editPassword(index, event.currentTarget.value)
      }
    }
    return { t, ...draft, handlePasswordInput }
  }
}
</script>

<style scoped>
.archive-settings { container: archive-settings / inline-size; width: 100%; min-width: 0; padding: 0; border: 0; color: var(--text-primary); }
.archive-settings__group { position: relative; display: grid; gap: 1rem; box-sizing: border-box; min-width: 0; margin: 0; padding: 1rem; border: 1px solid var(--border-color); border-radius: var(--radius-xl); background: var(--bg-card); box-shadow: var(--shadow-xs); }
.archive-settings__heading { display: grid; grid-template-columns: 0.7rem minmax(0, 1fr); gap: 0.65rem; align-items: start; }
.archive-settings__mark { width: 0.55rem; height: 0.55rem; margin-block-start: 0.34rem; border: 1px solid var(--color-primary); border-radius: 50%; background: var(--color-primary-soft); }
.archive-settings__heading h3 { margin: 0; font-size: 1rem; font-weight: 650; line-height: 1.3; overflow-wrap: anywhere; }
.archive-settings__heading p { max-width: 64ch; margin: 0.3rem 0 0; color: var(--text-secondary); font-size: 0.875rem; line-height: 1.5; overflow-wrap: anywhere; }
.password-editor-container { min-width: 0; }
.password-editor-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0.75rem; padding-block-end: 0.85rem; border-bottom: 1px solid var(--border-color); }
.password-count { color: var(--text-secondary); font-size: 0.875rem; overflow-wrap: anywhere; }
.password-actions, .footer-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; min-width: 0; }
.password-list { display: grid; gap: 0.6rem; max-height: min(26rem, 50vh); overflow-y: auto; padding: 0.3rem; margin: 0.65rem -0.3rem; scrollbar-gutter: stable; }
.password-item { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
.password-label { display: block; flex: 1; min-width: 0; }
.password-input { box-sizing: border-box; width: 100%; min-width: 0; min-height: 44px; padding: 0.6rem 0.75rem; border: 1px solid var(--border-color-input, var(--border-color)); border-radius: var(--radius-md); background: var(--bg-input, var(--bg-card)); color: var(--text-primary); font: inherit; font-size: 0.9rem; }
.archive-settings .btn-remove { flex: 0 0 44px; width: 44px; }
.password-input:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.password-input:disabled { opacity: 0.65; cursor: not-allowed; }
.empty-passwords { padding: 1.5rem 0.5rem; text-align: center; color: var(--text-secondary); }
.empty-passwords p, .password-load-status p { margin: 0; font-size: 0.875rem; line-height: 1.5; overflow-wrap: anywhere; }
.password-load-status { display: grid; justify-items: start; gap: 0.75rem; padding-block-start: 1rem; color: var(--text-secondary); }
.password-editor-footer { padding-block-start: 0.85rem; border-top: 1px solid var(--border-color); }
.visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
:global([data-theme="a"] .archive-settings__group) { background: color-mix(in srgb, var(--bg-card) 84%, transparent); backdrop-filter: blur(var(--theme-content-blur, 0.55rem)); }
:global([data-theme="b"] .archive-settings__mark) { border-radius: 2px; transform: rotate(45deg); }
:global([data-theme="d"] .archive-settings__mark) { border-color: transparent; border-radius: 85% 20% 85% 20%; background: color-mix(in srgb, var(--color-accent) 62%, var(--color-primary-soft)); transform: rotate(28deg); }
@container archive-settings (max-width: 420px) {
  .password-editor-header { align-items: stretch; flex-direction: column; }
  .password-actions, .footer-actions { display: grid; grid-template-columns: minmax(0, 1fr); }
  .archive-settings__group { padding: 0.85rem; }
}
</style>
