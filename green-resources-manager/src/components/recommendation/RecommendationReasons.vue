<template>
  <div class="rec-reasons">
    <span v-if="primaryText" class="rec-reason-primary">{{ primaryText }}</span>
    <span v-if="secondaryText" class="rec-reason-secondary" :title="secondaryText">{{ secondaryText }}</span>
  </div>
</template>

<script lang="ts">
import type { RecommendationReason } from '../../types/recommendation'

/** 引擎理由码 → recommendation.reasons.* i18n 键（设计报告 §4.2；UI 不自行排序，取 reasons[0]/[1]） */
const REASON_I18N_KEY: Record<string, string> = {
  'tag-overlap': 'tagOverlap',
  'favorite': 'favorite',
  'recent-activity': 'recentActivity',
  'recently-added': 'recentlyAdded',
  'folder-collapse': 'folderCollapse',
  'group-members': 'groupMembers',
}

export default {
  name: 'RecommendationReasons',
  props: {
    reasons: {
      type: Array as () => RecommendationReason[],
      default: () => [],
    },
  },
  computed: {
    primaryText(): string | null {
      return this.reasonText(0)
    },
    /** 副理由（hover 显示） */
    secondaryText(): string | null {
      return this.reasonText(1)
    },
  },
  methods: {
    reasonText(index: number): string | null {
      const reason = this.reasons[index]
      if (!reason) return null
      const key = REASON_I18N_KEY[reason.code]
      if (!key) return null
      return this.$t(`recommendation.reasons.${key}`)
    },
  },
}
</script>

<style scoped>
.rec-reasons {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.rec-reason-primary {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: #2563eb;
  background: rgba(37, 99, 235, 0.08);
  padding: 1px 8px;
  border-radius: 8px;
  white-space: nowrap;
}

.rec-reason-secondary {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: #94a3b8;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
