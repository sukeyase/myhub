<template>
  <div class="category-center">
    <!-- Round 23C 批 2：三栏工作区薄壳（右栏稳定引导态）。 -->
    <CategoryCenterWorkspace
      :right-open="workspacePanels.rightOpen.value"
      :right-label="t('categories.center.workspaceRightLabel')"
      :right-title="t('categories.center.workspaceRightTitle')"
      :right-guide="t('categories.center.workspaceRightGuide')"
      :right-close-label="t('categories.center.workspaceRightClose')"
      :toolbar-label="t('categories.center.toolbarLabel')"
      @update:right-open="workspacePanels.setRightOpen"
      @close="workspacePanels.setRightOpen(false)"
    >
      <template #header>
        <AppPageHeader
          :title="t('views.category-center.name')"
          :description="t('views.category-center.description')"
          icon="category-center"
        >
          <template #actions>
            <button class="category-btn category-btn-primary" @click="openCreateDialog">
              <AppIcon name="plus" decorative size="16" /> {{ t('categories.center.create') }}
            </button>
            <label class="category-center-toggle">
              <input v-model="showHidden" type="checkbox">
              <span>{{ t('categories.center.showHidden') }}</span>
            </label>
          </template>
        </AppPageHeader>
      </template>

      <template #toolbar>
        <!-- 工具行布局槽位：范围 / 搜索为批 4 槽位占位（本阶段非交互，不伪装为已完成）；
             新建分类为本批可用主操作。 -->
        <div class="category-toolbar">
          <div
            class="category-toolbar__slot category-toolbar__slot--scope"
            data-testid="category-scope-slot"
            aria-disabled="true"
          >
            <span class="category-toolbar__slot-label">{{ t('categories.center.scopePlaceholder') }}</span>
            <AppIcon name="chevron-down" decorative size="14" />
          </div>
          <div
            class="category-toolbar__slot category-toolbar__slot--search"
            data-testid="category-search-slot"
            aria-disabled="true"
          >
            <AppIcon name="search" decorative size="16" />
            <span class="category-toolbar__slot-label">{{ t('categories.center.searchPlaceholder') }}</span>
          </div>
          <div class="category-toolbar__spacer" aria-hidden="true"></div>
        </div>
      </template>

      <template #main>
        <div v-if="reloadFailed" class="category-center-notice">{{ t('categories.center.reloadFailed') }}</div>

        <!-- 互斥主状态机：loading / listError / emptyAll / loaded -->
        <AppStateBlock v-if="status === 'loading'" state="loading" :description="t('categories.center.loading')" />
        <AppStateBlock
          v-else-if="status === 'listError'"
          state="error"
          :title="t('categories.center.loadError')"
          icon="warning"
          :action-label="t('categories.center.retry')"
          @action="load"
        />
        <AppStateBlock
          v-else-if="status === 'emptyAll'"
          state="empty"
          :title="t('categories.center.emptyAll')"
          :description="t('categories.center.emptyAllHint')"
          icon="folder"
          illustration-semantic="folder"
          :action-label="t('categories.center.create')"
          @action="openCreateDialog"
        />

        <template v-else>
          <!-- 任意当前分类计数未知：显示非阻断提示条（绝不显示猜测的 0）。 -->
          <div v-if="countsUnknown" class="category-center-notice" data-testid="category-counts-unknown">
            {{ t('categories.center.countsUnknown') }}
          </div>

          <!-- 系统分类 -->
          <section :aria-label="t('categories.center.systemSection')">
            <h3 class="category-section-title">{{ t('categories.center.systemSection') }}</h3>
            <div class="category-grid">
              <article
                v-for="cat in visibleSystem"
                :key="cat.id"
                class="category-card"
                :class="{ 'category-card-hidden': cat.isHidden }"
                tabindex="0"
                role="button"
                :aria-label="cat.displayName"
                @click="openCategory(cat)"
                @keydown.enter.self="openCategory(cat)"
              >
                <span v-if="cat.color" class="category-card-colorbar" :style="{ background: cat.color }" aria-hidden="true" />
                <div class="category-card-main">
                  <div class="category-card-head">
                    <span class="category-card-icon" aria-hidden="true"><AppIcon :name="resolveIconKey(cat.icon || '')" decorative size="20" /></span>
                    <span class="category-card-name">{{ cat.displayName }}</span>
                    <span class="category-card-badge">{{ t('categories.card.systemBadge') }}</span>
                    <span v-if="cat.isHidden" class="category-card-badge category-card-badge-hidden">{{ t('categories.card.hiddenBadge') }}</span>
                  </div>
                  <p v-if="cat.description" class="category-card-desc" :title="cat.description">{{ cat.description }}</p>
                  <p
                    class="category-card-count"
                    :data-count-unknown="countOf(cat.id) === null ? 'true' : 'false'"
                    :title="t('categories.center.countTooltipSystem')"
                  >
                    {{ countLabel(cat) }}
                  </p>
                  <div class="category-card-actions" @click.stop>
                    <button class="category-action-btn category-action-enter" :aria-label="t('categories.card.enterResource') + ' ' + cat.displayName" @click="openCategory(cat)"><AppIcon name="chevron-right" decorative size="14" /> {{ t('categories.card.enterResource') }}</button>
                    <button class="category-action-btn" :aria-label="t('categories.card.searchIn') + ' ' + cat.displayName" @click="openCategorySearch(cat)"><AppIcon name="search" decorative size="14" /> {{ t('categories.card.searchIn') }}</button>
                    <button class="category-action-btn" :aria-label="t('categories.card.edit') + ' ' + cat.displayName" @click="openEditDialog(cat)"><AppIcon name="edit" decorative size="14" /> {{ t('categories.card.edit') }}</button>
                    <button class="category-action-btn" :aria-label="t('categories.card.moveUp') + ' ' + cat.displayName" @click="move(cat, -1)"><AppIcon name="chevron-up" decorative size="14" /></button>
                    <button class="category-action-btn" :aria-label="t('categories.card.moveDown') + ' ' + cat.displayName" @click="move(cat, 1)"><AppIcon name="chevron-down" decorative size="14" /></button>
                    <button class="category-action-btn" @click="toggleHidden(cat)">
                      {{ cat.isHidden ? t('categories.card.unhide') : t('categories.card.hide') }}
                    </button>
                    <button class="category-action-btn" @click="resetSystem(cat)">{{ t('categories.card.reset') }}</button>
                  </div>
                </div>
              </article>
            </div>
          </section>

          <!-- 自定义分类 -->
          <section :aria-label="t('categories.center.customSection')">
            <h3 class="category-section-title">{{ t('categories.center.customSection') }}</h3>
            <AppStateBlock
              v-if="visibleCustom.length === 0"
              state="empty"
              :title="t('categories.center.emptyCustom')"
              :description="t('categories.center.emptyCustomHint')"
              icon="folder"
              illustration-semantic="folder"
              :action-label="t('categories.center.create')"
              @action="openCreateDialog"
            />
            <div v-else class="category-grid">
              <article
                v-for="cat in visibleCustom"
                :key="cat.id"
                class="category-card"
                :class="{ 'category-card-hidden': cat.isHidden }"
                tabindex="0"
                role="button"
                :aria-label="cat.displayName"
                @click="openCategory(cat)"
                @keydown.enter.self="openCategory(cat)"
              >
                <span v-if="cat.color" class="category-card-colorbar" :style="{ background: cat.color }" aria-hidden="true" />
                <div class="category-card-main">
                  <div class="category-card-head">
                    <span class="category-card-icon" aria-hidden="true"><AppIcon :name="resolveIconKey(cat.icon || '')" decorative size="20" /></span>
                    <span class="category-card-name">{{ cat.displayName }}</span>
                    <span class="category-card-badge">{{ t('categories.card.customBadge') }}</span>
                    <span v-if="cat.isHidden" class="category-card-badge category-card-badge-hidden">{{ t('categories.card.hiddenBadge') }}</span>
                  </div>
                  <p v-if="cat.description" class="category-card-desc" :title="cat.description">{{ cat.description }}</p>
                  <p
                    class="category-card-count"
                    :data-count-unknown="countOf(cat.id) === null ? 'true' : 'false'"
                    :title="t('categories.center.countTooltipCustom')"
                  >
                    {{ countLabel(cat) }}
                  </p>
                  <div class="category-card-actions" @click.stop>
                    <button class="category-action-btn category-action-enter" :aria-label="t('categories.card.enterResource') + ' ' + cat.displayName" @click="openCategory(cat)"><AppIcon name="chevron-right" decorative size="14" /> {{ t('categories.card.enterResource') }}</button>
                    <button class="category-action-btn" :aria-label="t('categories.card.searchIn') + ' ' + cat.displayName" @click="openCategorySearch(cat)"><AppIcon name="search" decorative size="14" /> {{ t('categories.card.searchIn') }}</button>
                    <button class="category-action-btn" :aria-label="t('categories.card.edit') + ' ' + cat.displayName" @click="openEditDialog(cat)"><AppIcon name="edit" decorative size="14" /> {{ t('categories.card.edit') }}</button>
                    <button class="category-action-btn" :aria-label="t('categories.card.moveUp') + ' ' + cat.displayName" @click="move(cat, -1)"><AppIcon name="chevron-up" decorative size="14" /></button>
                    <button class="category-action-btn" :aria-label="t('categories.card.moveDown') + ' ' + cat.displayName" @click="move(cat, 1)"><AppIcon name="chevron-down" decorative size="14" /></button>
                    <button class="category-action-btn" @click="toggleHidden(cat)">
                      {{ cat.isHidden ? t('categories.card.unhide') : t('categories.card.hide') }}
                    </button>
                    <button class="category-action-btn category-action-danger" @click="openDeleteDialog(cat)"><AppIcon name="trash" decorative size="14" /> {{ t('categories.card.delete') }}</button>
                  </div>
                </div>
              </article>
            </div>
          </section>
        </template>
      </template>
    </CategoryCenterWorkspace>

    <!-- 对话框 -->
    <CategoryEditDialog
      :visible="editDialog.visible"
      :mode="editDialog.mode"
      :category="editDialog.category"
      @close="editDialog.visible = false"
      @saved="handleSaved"
      @conflict="handleDialogConflict"
    />
    <CategoryDeleteConfirmDialog
      :visible="deleteDialog.visible"
      :category="deleteDialog.category"
      :member-count="deleteDialog.category ? countOf(deleteDialog.category.id) : null"
      @close="deleteDialog.visible = false"
      @confirmed="handleDeleted"
      @conflict="handleDialogConflict"
    />
  </div>
</template>


<script lang="ts">
import { defineComponent, ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue'
import i18n from '../locales'
import { useRouter } from 'vue-router'
import CategoryEditDialog from '../components/category/CategoryEditDialog.vue'
import CategoryDeleteConfirmDialog from '../components/category/CategoryDeleteConfirmDialog.vue'
import CategoryCenterWorkspace from '../components/category/center/CategoryCenterWorkspace.vue'
import AppIcon from '../components/common/AppIcon.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import { useCategories } from '../composables/useCategories'
import { useWorkspacePanels } from '../composables/useWorkspacePanels'
import { buildCategoryLocation } from '../utils/categoryRoute'
import { buildSearchLocation } from '../utils/searchQueryRoute'
import notify from '../utils/NotificationService.ts'
import type { CategoryRecord } from '../types/category'

export default defineComponent({
  name: 'CategoryCenterView',
  components: { CategoryEditDialog, CategoryDeleteConfirmDialog, CategoryCenterWorkspace, AppIcon, AppPageHeader, AppStateBlock },
  setup() {
    const router = useRouter()
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string
    const store = useCategories()
    // Round 23C 批 2：右栏开关由 useWorkspacePanels 唯一管理（对照 HomeView 先例）。
    // 左栏不渲染（无 #left 插槽，left-open 恒 false）；右栏默认打开以展示稳定引导态。
    const workspacePanels = useWorkspacePanels({ leftOpen: false, rightOpen: true })

    const showHidden = ref(true)
    const editDialog = reactive({
      visible: false,
      mode: 'create' as 'create' | 'edit',
      category: null as CategoryRecord | null,
    })
    const deleteDialog = reactive({
      visible: false,
      category: null as CategoryRecord | null,
    })

    const visibleSystem = computed(() =>
      store.systemCategories.value.filter((c) => showHidden.value || !c.isHidden)
    )
    const visibleCustom = computed(() =>
      store.customCategories.value.filter((c) => showHidden.value || !c.isHidden)
    )

    /** 计数标签：权威计数 → 「{count} 项资源」；未知 → 稳定占位「—」，绝不显示 0。 */
    function countLabel(cat: CategoryRecord): string {
      const c = store.countOf(cat.id)
      if (c === null) return t('categories.center.countUnknown')
      return t('categories.card.countLabel', { count: c })
    }

    function openCategory(cat: CategoryRecord): void {
      router.push(buildCategoryLocation(cat.id)).catch(() => { /* 忽略冗余导航 */ })
    }

    /** Phase 17：携带 categoryIds 进入全局搜索（系统/自定义分类均可） */
    function openCategorySearch(cat: CategoryRecord): void {
      router.push(buildSearchLocation({ categoryIds: [cat.id] })).catch(() => { /* 忽略冗余导航 */ })
    }

    function openCreateDialog(): void {
      editDialog.mode = 'create'
      editDialog.category = null
      editDialog.visible = true
    }

    function openEditDialog(cat: CategoryRecord): void {
      editDialog.mode = 'edit'
      editDialog.category = cat
      editDialog.visible = true
    }

    function openDeleteDialog(cat: CategoryRecord): void {
      deleteDialog.category = cat
      deleteDialog.visible = true
    }

    function handleSaved(): void {
      store.scheduleReload()
    }

    function handleDeleted(data: { removedMembers: number }): void {
      deleteDialog.visible = false
      notify.toast('success', t('categories.delete.title'), t('categories.delete.success', { count: data?.removedMembers ?? 0 }))
    }

    /**
     * 修复轮（v3 §3.4）：对话框 VERSION_CONFLICT →
     * 立即整表重载（store.load 并行调用 categoryList + categoryResourceCounts）+ 固定冲突 toast。
     */
    function handleDialogConflict(): void {
      store.load()
      conflictToast()
    }

    function conflictToast(): void {
      notify.toast('warning', t('categories.center.title'), t('categories.center.conflictReloaded'))
    }

    function failToast(code: string | undefined): void {
      const key = 'categories.errors.' + (code || '')
      const translated = code ? t(key) : ''
      const message = !code || translated === key ? t('categories.errors.fallback') : translated
      notify.toast('error', t('categories.center.title'), message)
    }

    async function move(cat: CategoryRecord, direction: -1 | 1): Promise<void> {
      const result = await store.moveCategory(cat.id, direction)
      if (!result.ok) {
        if (result.code === 'VERSION_CONFLICT') conflictToast()
        else if (result.code !== 'INVALID_INPUT') failToast(result.code)
      }
    }

    async function toggleHidden(cat: CategoryRecord): Promise<void> {
      const result = await store.updateCategory({
        categoryId: cat.id,
        expectedVersion: cat.version,
        updates: { isHidden: !cat.isHidden },
      })
      if (!result.ok) {
        if (result.code === 'VERSION_CONFLICT') conflictToast()
        else failToast(result.code)
      }
    }

    async function resetSystem(cat: CategoryRecord): Promise<void> {
      if (!window.confirm(t('categories.card.resetConfirm', { name: cat.displayName }))) return
      const result = await store.resetSystemCategory({ categoryId: cat.id, expectedVersion: cat.version })
      if (!result.ok) {
        if (result.code === 'VERSION_CONFLICT') conflictToast()
        else failToast(result.code)
      }
    }

    onMounted(() => {
      store.subscribe()
      store.load()
    })
    onBeforeUnmount(() => {
      store.dispose()
    })

    return {
      t,
      resolveIconKey,
      store,
      workspacePanels,
      counts: store.counts,
      countOf: store.countOf,
      countLabel,
      status: store.status,
      loading: store.loading,
      loadError: store.loadError,
      reloadFailed: store.reloadFailed,
      countsUnknown: store.countsUnknown,
      load: store.load,
      showHidden, editDialog, deleteDialog,
      visibleSystem, visibleCustom,
      openCategory, openCategorySearch, openCreateDialog, openEditDialog, openDeleteDialog,
      handleSaved, handleDeleted, handleDialogConflict, move, toggleHidden, resetSystem,
    }
  },
})
</script>


<style scoped>
.category-center {
  height: 100%;
  overflow-y: auto;
  padding: var(--spacing-lg) var(--spacing-xl);
  box-sizing: border-box;
}
.category-toolbar {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
  width: 100%;
  min-width: 0;
}
/* 范围/搜索槽位占位：批 4 接入真实能力；本阶段仅呈现布局，非交互（aria-disabled），
   带弱化样式，明确不伪装为已完成功能。 */
.category-toolbar__slot {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-tertiary);
  font-size: 13px;
  cursor: not-allowed;
  user-select: none;
  opacity: 0.7;
}
.category-toolbar__slot--scope { min-width: 110px; }
.category-toolbar__slot--search { min-width: 200px; }
.category-toolbar__spacer { flex: 1 1 auto; }
.category-center-toggle { display: flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer; }
.category-center-notice {
  padding: 6px 12px;
  margin-bottom: 10px;
  border-radius: 6px;
  background: var(--status-warning-soft);
  font-size: 12px;
}
.category-section-title { margin: 18px 0 10px; font-size: 15px; opacity: 0.85; }
.category-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}
.category-card {
  position: relative;
  display: flex;
  border: 1px solid rgba(128, 128, 128, 0.3);
  border-radius: 10px;
  overflow: hidden;
  cursor: pointer;
  background: var(--card-bg, rgba(255, 255, 255, 0.6));
}
.category-card:focus-visible { outline: 2px solid var(--primary-color, #3b82f6); outline-offset: 2px; }
.category-card-hidden { opacity: 0.6; }
.category-card-colorbar { width: 4px; flex: none; }
.category-card-main { flex: 1; padding: 10px 12px; min-width: 0; }
.category-card-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.category-card-icon { font-size: 18px; }
.category-card-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.category-card-badge {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.18);
}
.category-card-badge-hidden { background: rgba(107, 114, 128, 0.35); }
.category-card-desc {
  margin: 4px 0 0;
  font-size: 12px;
  opacity: 0.75;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.category-card-count { margin: 4px 0 0; font-size: 12px; opacity: 0.8; }
.category-card-actions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 8px; }
.category-action-btn {
  padding: 2px 8px;
  border: 1px solid rgba(128, 128, 128, 0.35);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}
.category-action-btn:hover { background: rgba(128, 128, 128, 0.12); }
.category-action-danger { color: var(--status-error); border-color: var(--status-error-soft); }
.category-btn {
  padding: 5px 14px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.category-btn-primary {
  background: var(--color-primary);
  border-color: var(--color-primary);
  color: var(--text-inverse);
}
</style>
