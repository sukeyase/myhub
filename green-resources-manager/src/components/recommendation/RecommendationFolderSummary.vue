<template>
  <div class="rec-folder-summary-card">
    <div class="rfs-header">
      <span class="rfs-title">{{ $t('recommendation.folderSummary.hitsInFolder', { count: memberCount }) }}</span>
      <button
        type="button"
        class="rfs-expand"
        :class="{ 'rfs-expand-open': expanded }"
        @click.stop="expanded = !expanded"
      >
        {{ $t('recommendation.folderSummary.expandToSee') }}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="12" height="12"
          viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"
          class="rfs-chevron"
          :class="{ 'rfs-chevron-open': expanded }"
        ><polyline points="6 9 12 15 18 9"></polyline></svg>
      </button>
    </div>
    <ul v-if="expanded && members.length > 0" class="rfs-members">
      <li v-for="m in members" :key="`${m.resourceType}-${m.resourceId}`" class="rfs-member">
        <span class="rfs-member-name">{{ m.name }}</span>
        <span class="rfs-member-role">{{ m.role }}</span>
      </li>
    </ul>
  </div>
</template>

<script lang="ts">
export default {
  name: 'RecommendationFolderSummary',
  props: {
    members: {
      type: Array as () => Array<{ resourceType: string; resourceId: string; name: string; role: string }>,
      default: () => [],
    },
  },
  emits: [] as string[],
  data() {
    return {
      expanded: false,
    }
  },
  computed: {
    memberCount(): number {
      return this.members.length || 0
    },
  },
}
</script>

<style scoped>
.rec-folder-summary-card {
  margin-top: 6px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  overflow: hidden;
}

.rfs-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  background: #f8fafc;
}

.rfs-title {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: #475569;
}

.rfs-expand {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: none;
  border: none;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  color: #2563eb;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;
}

.rfs-expand:hover {
  background: rgba(37, 99, 235, 0.06);
}

.rfs-chevron {
  transition: transform 0.15s ease;
}

.rfs-chevron-open {
  transform: rotate(180deg);
}

.rfs-members {
  list-style: none;
  margin: 0;
  padding: 6px 10px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: #fff;
}

.rfs-member {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.rfs-member-name {
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-regular);
  color: #0f172a;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  margin-right: 8px;
}

.rfs-member-role {
  color: #94a3b8;
  flex-shrink: 0;
}
</style>
