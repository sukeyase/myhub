<template>
  <div v-if="visible && presentation === 'standalone'" class="mgdp-overlay" @mousedown="close">
    <div class="mgdp-content" @mousedown.stop>
      <div class="mgdp-header">
        <h2>{{ group?.displayName?.trim() || t('common.mediaGroups.openDetail') }}</h2>
        <button class="mgdp-close" @click="close" :aria-label="$t('common.close')">
          <AppIcon name="close" decorative size="16" />
        </button>
      </div>
      <div v-if="group" class="mgdp-body">
        <div v-if="!group.hasMain" class="mgdp-warning">{{ t('common.mediaGroups.mainMissingHint') }}</div>
        <div v-for="roleGroup in roleGroups" :key="roleGroup.key" class="mgdp-role-section">
          <h4 class="mgdp-role-title">{{ t('common.mediaGroups.' + roleGroup.label) }} ({{ roleGroup.members.length }})</h4>
          <div v-for="m in roleGroup.members" :key="m.id" class="mgdp-member">
            <span class="mgdp-member-type">{{ m.resourceType }}</span>
            <span class="mgdp-member-id">{{ m.resourceId }}</span>
            <span v-if="roleGroup.key !== 'main'" class="mgdp-member-actions">
              <button class="mgdp-btn-sm" @click="$emit('remove-member', m.id)">{{ t('common.mediaGroups.removeMember') }}</button>
            </span>
          </div>
        </div>
      </div>
      <div class="mgdp-footer">
        <button class="mgdp-btn" @click="$emit('change-main')" :disabled="!group?.hasMain">{{ t('common.mediaGroups.changeMain') }}</button>
        <button class="mgdp-btn" @click="$emit('add-member')">{{ t('common.mediaGroups.addMember') }}</button>
        <button class="mgdp-btn mgdp-btn-danger" @click="$emit('dissolve')">{{ t('common.mediaGroups.dissolve') }}</button>
      </div>
    </div>
  </div>

  <section
    v-else-if="visible && presentation === 'context' && group"
    class="mgdp-context"
    :aria-label="contextGroupName || t('home.contextGroup')"
  >
    <div class="mgdp-context__summary">
      <h3 class="mgdp-context__section-title">{{ t('home.contextGroup') }}</h3>
      <p v-if="!group.hasMain" class="mgdp-context__warning">{{ t('common.mediaGroups.mainMissing') }}</p>
    </div>

    <p v-if="contextStatus === 'loading'" class="mgdp-context__state" role="status">
      {{ t('home.contextGroupLoading') }}
    </p>
    <div v-else-if="contextStatus === 'error'" class="mgdp-context__error" role="alert">
      <span>{{ t('home.contextGroupLoadFailed') }}</span>
      <button type="button" class="mgdp-btn mgdp-context__retry" @click="retryContextGroup">
        {{ t('home.retry') }}
      </button>
    </div>

    <div v-else-if="contextStatus === 'ready'" class="mgdp-context__roles">
      <section v-for="roleGroup in contextRoleGroups" :key="roleGroup.key" class="mgdp-context__role-section">
        <h4 class="mgdp-context__role-title">
          {{ t('common.mediaGroups.' + roleGroup.label) }} ({{ roleGroup.members.length }})
        </h4>
        <div class="mgdp-context__member-list">
          <div v-for="member in roleGroup.members" :key="member.memberId" class="mgdp-context__member-row">
            <button
              type="button"
              class="mgdp-context__member"
              :disabled="!member.clickable || member.selection === null"
              :aria-label="contextMemberAriaLabel(member)"
              data-testid="mgdp-context-member"
              :data-member-id="member.memberId"
              @click="selectContextMember(member)"
            >
              <span class="mgdp-context__member-name">
                {{ member.name || t('home.contextGroupMemberUnavailable') }}
              </span>
              <span v-if="member.format" class="mgdp-context__member-format">{{ member.format }}</span>
              <span v-if="!member.clickable" class="mgdp-context__member-unavailable">
                {{ t('home.contextGroupMemberUnavailable') }}
              </span>
            </button>
            <button
              v-if="roleGroup.key !== 'main'"
              type="button"
              class="mgdp-btn-sm mgdp-context__remove"
              @click="$emit('remove-member', member.memberId)"
            >{{ t('common.mediaGroups.removeMember') }}</button>
          </div>
        </div>
      </section>
    </div>

    <div class="mgdp-context__actions">
      <button type="button" class="mgdp-btn mgdp-btn-primary" @click="$emit('add-member')">
        {{ t('common.mediaGroups.addMember') }}
      </button>
      <button type="button" class="mgdp-btn" @click="$emit('change-main')" :disabled="!group.hasMain">
        {{ t('common.mediaGroups.changeMain') }}
      </button>
      <button type="button" class="mgdp-btn mgdp-btn-danger" @click="$emit('dissolve')">
        {{ t('common.mediaGroups.dissolve') }}
      </button>
    </div>
  </section>
</template>

<script lang="ts">
import { defineComponent, computed, type PropType } from 'vue'
import AppIcon from './common/AppIcon.vue'
import i18n from '../locales'
import { useHomeContextGroup } from '../composables/useHomeContextGroup'
import type { HomeGroupMemberEntry, HomeGroupMemberSelection } from '../composables/useHomeContextGroup'
import type { MediaGroupData, MediaGroupMemberData } from '../types/MediaGroup'

type MediaGroupPresentation = 'standalone' | 'context'

const ROLE_ORDER = ['main', 'cover', 'alternateVideo', 'gallery', 'subtitle', 'audioTrack', 'attachment']
const ROLE_LABELS: Record<string, string> = {
  main: 'mainResource',
  cover: 'cover',
  alternateVideo: 'alternateVideo',
  gallery: 'gallery',
  subtitle: 'subtitle',
  audioTrack: 'audioTrack',
  attachment: 'attachment',
}

export default defineComponent({
  name: 'MediaGroupDetailPanel',
  components: { AppIcon },
  props: {
    visible: { type: Boolean, default: false },
    group: { type: Object as PropType<MediaGroupData | null>, default: null },
    presentation: { type: String as PropType<MediaGroupPresentation>, default: 'standalone' },
  },
  emits: {
    close: null,
    'change-main': null,
    'add-member': null,
    'remove-member': (memberId: string) => typeof memberId === 'string',
    dissolve: null,
    'select-member': (selection: HomeGroupMemberSelection) => Boolean(selection),
  },
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string) => string
    const roleGroups = computed(() => {
      if (!props.group) return []
      const map = new Map<string, MediaGroupMemberData[]>()
      for (const member of props.group.members) {
        if (!map.has(member.role)) map.set(member.role, [])
        map.get(member.role)?.push(member)
      }
      return ROLE_ORDER.filter(role => map.has(role)).map(role => ({
        key: role,
        label: ROLE_LABELS[role] || role,
        members: map.get(role) ?? [],
      }))
    })
    const contextGroup = useHomeContextGroup({
      getSource: () => ({ reference: null }),
      getDirectGroup: () => props.visible && props.presentation === 'context' ? props.group : null,
    })
    const contextStatus = computed(() => contextGroup.status.value)
    const contextGroupName = computed(() => contextGroup.groupName.value)
    const contextRoleGroups = computed(() => {
      const map = new Map<string, HomeGroupMemberEntry[]>()
      for (const member of contextGroup.members.value) {
        if (!map.has(member.role)) map.set(member.role, [])
        map.get(member.role)?.push(member)
      }
      return ROLE_ORDER.filter(role => map.has(role)).map(role => ({
        key: role,
        label: ROLE_LABELS[role] || role,
        members: map.get(role) ?? [],
      }))
    })

    function close(): void {
      emit('close')
    }

    function retryContextGroup(): void {
      void contextGroup.retry()
    }

    function contextMemberAriaLabel(member: HomeGroupMemberEntry): string {
      const name = member.name || t('home.contextGroupMemberUnavailable')
      const state = member.clickable
        ? t('home.contextGroupMemberClick')
        : t('home.contextGroupMemberUnavailable')
      return member.format ? `${name} · ${member.format} · ${state}` : `${name} · ${state}`
    }

    function selectContextMember(member: HomeGroupMemberEntry): void {
      if (props.presentation !== 'context' || !props.visible || !member.clickable || member.selection === null) return
      emit('select-member', member.selection)
    }

    return {
      t,
      roleGroups,
      contextStatus,
      contextGroupName,
      contextRoleGroups,
      close,
      retryContextGroup,
      contextMemberAriaLabel,
      selectContextMember,
    }
  },
})
</script>

<style scoped>
.mgdp-overlay { position: fixed; inset: 0; z-index: 3000; display: flex; align-items: stretch; justify-content: flex-end; background: rgba(0,0,0,.35); }
.mgdp-content { width: min(460px, 92vw); max-height: 100vh; overflow-y: auto; display: flex; flex-direction: column; background: var(--bg-card); color: var(--text-primary); box-shadow: -4px 0 24px rgba(0,0,0,.15); }
.mgdp-header { display: flex; align-items: center; justify-content: space-between; padding: 16px 20px; border-bottom: 1px solid rgba(128,128,128,.2); position: sticky; top: 0; background: inherit; z-index: 1; }
.mgdp-header h2 { margin: 0; font-size: 18px; font-weight: 700; overflow-wrap: anywhere; min-width: 0; }
.mgdp-close { flex: 0 0 auto; border: none; background: transparent; cursor: pointer; font-size: 18px; padding: 4px 8px; }
.mgdp-body { padding: 16px 20px; display: flex; flex-direction: column; gap: 16px; flex: 1; }
.mgdp-warning { padding: 10px 14px; border-radius: 8px; background: var(--status-error-soft, rgba(239,68,68,.1)); color: color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary)); font-size: 13px; }
.mgdp-role-section { display: flex; flex-direction: column; gap: 6px; }
.mgdp-role-title { margin: 0; font-size: 13px; font-weight: 600; opacity: .75; text-transform: capitalize; }
.mgdp-member { display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 6px; background: rgba(128,128,128,.05); font-size: 12px; }
.mgdp-member-type { opacity: .55; min-width: 60px; }
.mgdp-member-id { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mgdp-member-actions { display: flex; gap: 4px; }
.mgdp-btn-sm { padding: 2px 8px; font-size: 11px; border: 1px solid rgba(128,128,128,.3); border-radius: 4px; background: transparent; cursor: pointer; }
.mgdp-footer { display: flex; gap: 10px; padding: 14px 20px; border-top: 1px solid rgba(128,128,128,.2); position: sticky; bottom: 0; background: inherit; }
.mgdp-btn { padding: 6px 16px; border: 1px solid rgba(128,128,128,.35); border-radius: 6px; background: transparent; cursor: pointer; font-size: 12px; }
.mgdp-btn-danger { border-color: color-mix(in srgb, var(--status-error, #b91c1c) 55%, transparent); color: color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary)); }
.mgdp-btn:disabled { opacity: .5; cursor: not-allowed; }

.mgdp-context {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md, 0.75rem);
  min-width: 0;
  overflow-wrap: anywhere;
}
.mgdp-context__summary,
.mgdp-context__role-section {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 0.5rem);
  min-width: 0;
}
.mgdp-context__section-title,
.mgdp-context__role-title {
  margin: 0;
  color: var(--text-primary, var(--text-color, inherit));
  font-size: var(--font-size-md, 1rem);
  font-weight: 600;
}
.mgdp-context__role-title { font-size: var(--font-size-sm, 0.875rem); }
.mgdp-context__warning,
.mgdp-context__state,
.mgdp-context__error {
  margin: 0;
  color: var(--text-secondary, var(--text-muted, inherit));
  font-size: var(--font-size-sm, 0.875rem);
}
.mgdp-context__warning {
  padding: var(--spacing-sm, 0.5rem) var(--spacing-md, 0.75rem);
  border: 1px solid color-mix(in srgb, var(--status-error, #b91c1c) 28%, transparent);
  border-radius: var(--radius-md, 0.5rem);
  background: color-mix(in srgb, var(--status-error, #b91c1c) 8%, var(--bg-card, white));
  color: color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary));
}
.mgdp-context__error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm, 0.5rem);
}
.mgdp-context__retry { min-height: 44px; }
.mgdp-context__roles,
.mgdp-context__member-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md, 0.75rem);
  min-width: 0;
}
.mgdp-context__member-list { gap: var(--spacing-xs, 0.25rem); }
.mgdp-context__member-row {
  display: flex;
  align-items: stretch;
  gap: var(--spacing-sm, 0.5rem);
  min-width: 0;
}
.mgdp-context__member {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: var(--spacing-sm, 0.5rem);
  min-width: 0;
  min-height: 44px;
  padding: var(--spacing-sm, 0.5rem) var(--spacing-md, 0.75rem);
  border: 1px solid var(--border-color, rgba(128, 128, 128, 0.3));
  border-radius: var(--radius-md, 0.5rem);
  background: color-mix(in srgb, var(--bg-page, white) 45%, var(--bg-card, white));
  color: var(--text-primary, var(--text-color, inherit));
  text-align: start;
  cursor: pointer;
}
.mgdp-context__member:hover:not(:disabled) {
  border-color: var(--color-primary, var(--accent-color, #6e9ef8));
  background: color-mix(in srgb, var(--color-primary-soft, #eaf1ff) 58%, var(--bg-card, white));
}
.mgdp-context__member:disabled {
  cursor: default;
  background: color-mix(in srgb, var(--bg-page, white) 68%, var(--bg-card, white));
  color: var(--text-secondary, var(--text-muted, inherit));
}
.mgdp-context__member-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
.mgdp-context__member-format,
.mgdp-context__member-unavailable {
  flex: 0 0 auto;
  color: var(--text-secondary, var(--text-muted, inherit));
  font-size: var(--font-size-xs, 0.75rem);
  overflow-wrap: anywhere;
}
.mgdp-context__remove {
  flex: 0 0 auto;
  min-width: 44px;
  min-height: 44px;
  padding: var(--spacing-xs, 0.25rem) var(--spacing-sm, 0.5rem);
  border-color: color-mix(in srgb, var(--status-error, #b91c1c) 38%, transparent);
  color: color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary));
}
.mgdp-context__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm, 0.5rem);
  padding-block-start: var(--spacing-md, 0.75rem);
  border-block-start: 1px solid var(--border-color, rgba(128, 128, 128, 0.3));
}
.mgdp-context__actions .mgdp-btn {
  min-width: 44px;
  min-height: 44px;
  padding: var(--spacing-sm, 0.5rem) var(--spacing-md, 0.75rem);
  font-size: var(--font-size-sm, 0.875rem);
}
.mgdp-context__actions .mgdp-btn-primary {
  border-color: var(--color-primary, var(--accent-color, #6e9ef8));
  background: var(--color-primary, var(--accent-color, #6e9ef8));
  color: var(--text-on-accent, var(--bg-card, white));
}
.mgdp-context__actions .mgdp-btn-danger {
  border-color: color-mix(in srgb, var(--status-error, #b91c1c) 55%, transparent);
  color: color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary));
}
</style>

<style>
/* Group details use the same sheet, without separate solid header/footer slabs. */
:root[data-surface-material="frosted"] .mgdp-content {
  background: var(--surface-popover-background);
  background-image: var(--surface-sheet-highlight);
  color: var(--text-primary);
  border-inline-start: 1px solid var(--surface-border-color);
  backdrop-filter: var(--surface-sheet-filter);
  -webkit-backdrop-filter: var(--surface-sheet-filter);
  box-shadow: var(--surface-sheet-shadow);
}
:root[data-surface-material="frosted"] .mgdp-content :is(.mgdp-header, .mgdp-footer) {
  background: var(--surface-popover-background);
  border-color: var(--surface-border-color);
}
:root[data-surface-material="frosted"] :is(.mgdp-member, .mgdp-context__member) {
  background: transparent;
}
:root[data-surface-material="frosted"] .mgdp-context__member:hover:not(:disabled) {
  background: var(--surface-card-background);
}
</style>
