<template>
  <fun-card
    class="media-group-card"
    :class="{ 'main-missing': !group.hasMain }"
    :clickable="true"
    @click="$emit('click', group)"
    @contextmenu.prevent="$emit('contextmenu', $event, group)"
  >
    <div class="mgc-cover">
      <div v-if="!group.hasMain" class="mgc-main-missing-badge"><AppIcon name="warning" decorative size="12" /> {{ t('mediaGroups.mainMissing') }}</div>
      <div v-if="group.members.length" class="mgc-member-count">{{ t('mediaGroups.memberCount', { count: group.members.length }) }}</div>
      <div class="mgc-summary">
        <span v-if="altVideoCount" class="mgc-alt-badge">{{ altVideoCount }} alt</span>
      </div>
    </div>
    <div class="mgc-info">
      <h3 class="mgc-title">{{ group.displayName || group.canonicalGroupKey }}</h3>
      <div class="mgc-roles">
        <span v-for="role in roleSummary" :key="role" class="mgc-role-tag">{{ role }}</span>
      </div>
    </div>
  </fun-card>
</template>

<script lang="ts">
import { defineComponent, computed, type PropType } from 'vue'
import AppIcon from './common/AppIcon.vue'
import i18n from '../locales'
import type { MediaGroupData } from '../types/MediaGroup'

export default defineComponent({
  name: 'MediaGroupCard',
  components: { AppIcon },
  props: {
    group: { type: Object as PropType<MediaGroupData>, required: true },
  },
  emits: ['click', 'contextmenu'],
  setup(props) {
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string

    const altVideoCount = computed(() =>
      props.group.members.filter(m => m.role === 'alternateVideo').length
    )

    const roleSummary = computed(() => {
      const roles = new Set<string>()
      for (const m of props.group.members) {
        if (m.role === 'main') roles.add(t('mediaGroups.mainResource'))
        else if (m.role === 'cover') roles.add(t('mediaGroups.cover'))
        else if (m.role === 'gallery' && !roles.has(t('mediaGroups.gallery'))) roles.add(t('mediaGroups.gallery'))
        else if (m.role === 'subtitle') roles.add(t('mediaGroups.subtitle'))
        else if (m.role === 'audioTrack') roles.add(t('mediaGroups.audioTrack'))
        else if (m.role === 'attachment') roles.add(t('mediaGroups.attachment'))
      }
      // limit to 4
      const arr = [...roles]
      if (arr.length <= 4) return arr
      return arr.slice(0, 3).concat(`+${arr.length - 3}`)
    })

    return { t, altVideoCount, roleSummary }
  },
})
</script>

<style scoped>
.media-group-card {
  position: relative;
  display: flex;
  flex-direction: column;
  transition: transform .15s ease, box-shadow .15s ease;
}
.media-group-card:hover { transform: translateY(-2px); }
.media-group-card.main-missing { border: 1px dashed rgba(239, 68, 68, 0.5); }
.mgc-cover {
  aspect-ratio: 16 / 9;
  background: var(--surface-alt, #f1f5f9);
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  border-radius: 8px 8px 0 0;
  overflow: hidden;
}
.mgc-main-missing-badge {
  position: absolute; top: 6px; left: 6px;
  background: rgba(239, 68, 68, 0.85); color: #fff;
  padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600;
}
.mgc-member-count {
  position: absolute; bottom: 6px; right: 6px;
  background: rgba(0,0,0,.55); color: #fff;
  padding: 1px 8px; border-radius: 10px; font-size: 11px;
}
.mgc-summary { position: absolute; bottom: 6px; left: 6px; }
.mgc-alt-badge { font-size: 10px; background: rgba(59,130,246,.8); color: #fff; padding: 1px 6px; border-radius: 8px; }
.mgc-info { padding: 10px 12px 12px; }
.mgc-title { margin: 0; font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mgc-roles { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.mgc-role-tag {
  font-size: 10px; padding: 1px 8px;
  border-radius: 8px; background: rgba(128,128,128,.15);
}
</style>
