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

          <!-- 系统分类：统一横向媒体入口卡（注册表投影决定顺序与可见性）。 -->
          <section :aria-label="t('categories.center.systemSection')">
            <h3 class="category-section-title">{{ t('categories.center.systemSection') }}</h3>
            <div class="category-system-gallery" data-testid="category-system-gallery">
              <CategoryCard
                v-for="cat in visibleSystem"
                :key="cat.id"
                :category="cat"
                :count="store.countOf(cat.id)"
                :count-label="countLabel(cat)"
                :count-tooltip="t('categories.center.countTooltipSystem')"
                :kind-badge="t('categories.card.systemBadge')"
                :hidden-badge-label="t('categories.card.hiddenBadge')"
                :enter-label="t('categories.card.enterResource')"
                :actions="menuActions(cat)"
                :menu-more-text="t('categories.menu.more')"
                :menu-label="t('categories.menu.label')"
                :menu-trigger-aria="t('categories.menu.openAria', { name: cat.displayName })"
                @enter="openCategory(cat)"
              />
            </div>
          </section>

          <!-- 自定义分类：与收藏馆目标一致的分类行。 -->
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
            <div v-else class="category-row-list" data-testid="category-row-list">
              <CategoryRow
                v-for="cat in visibleCustom"
                :key="cat.id"
                :category="cat"
                :count="store.countOf(cat.id)"
                :count-label="countLabel(cat)"
                :count-tooltip="t('categories.center.countTooltipCustom')"
                :kind-badge="t('categories.card.customBadge')"
                :hidden-badge-label="t('categories.card.hiddenBadge')"
                :enter-label="t('categories.card.enterResource')"
                :actions="menuActions(cat)"
                :menu-more-text="t('categories.menu.more')"
                :menu-label="t('categories.menu.label')"
                :menu-trigger-aria="t('categories.menu.openAria', { name: cat.displayName })"
                @enter="openCategory(cat)"
              />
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
import CategoryCard from '../components/category/center/CategoryCard.vue'
import CategoryRow from '../components/category/center/CategoryRow.vue'
import AppIcon from '../components/common/AppIcon.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import { useCategories } from '../composables/useCategories'
import { useWorkspacePanels } from '../composables/useWorkspacePanels'
import { buildCategoryLocation } from '../utils/categoryRoute'
import { buildSearchLocation } from '../utils/searchQueryRoute'
import notify from '../utils/NotificationService.ts'
import type { CategoryRecord } from '../types/category'
import type { CategoryMenuAction } from '../components/category/center/categoryMenu'

export default defineComponent({
  name: 'CategoryCenterView',
  components: {
    CategoryEditDialog,
    CategoryDeleteConfirmDialog,
    CategoryCenterWorkspace,
    CategoryCard,
    CategoryRow,
    AppIcon,
    AppPageHeader,
    AppStateBlock,
  },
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

    /**
     * 构建“更多”菜单动作（权限矩阵 v4 §11.2；批 3 不含“移动到其他父级”）。
     * - system：搜索/编辑/上移/下移/隐藏取消隐藏/恢复默认；无删除、无移动父级。
     * - custom：搜索/编辑/上移/下移/隐藏取消隐藏/删除；无恢复默认、无移动父级。
     * 全部动作仅调用既有 useCategories 写封装与既有路由构造器，禁止绕过封装。
     */
    function menuActions(cat: CategoryRecord): CategoryMenuAction[] {
      const actions: CategoryMenuAction[] = [
        {
          id: 'search',
          label: t('categories.card.searchIn'),
          iconKey: 'search',
          onClick: () => openCategorySearch(cat),
        },
        {
          id: 'edit',
          label: t('categories.card.edit'),
          iconKey: 'edit',
          onClick: () => openEditDialog(cat),
        },
        {
          id: 'moveUp',
          label: t('categories.card.moveUp'),
          iconKey: 'chevron-up',
          onClick: () => void move(cat, -1),
        },
        {
          id: 'moveDown',
          label: t('categories.card.moveDown'),
          iconKey: 'chevron-down',
          onClick: () => void move(cat, 1),
        },
        {
          id: 'toggleHidden',
          label: cat.isHidden ? t('categories.card.unhide') : t('categories.card.hide'),
          iconKey: 'eye',
          onClick: () => void toggleHidden(cat),
        },
      ]
      if (cat.kind === 'system') {
        actions.push({
          id: 'reset',
          label: t('categories.card.reset'),
          iconKey: 'refresh',
          onClick: () => void resetSystem(cat),
        })
      } else {
        actions.push({
          id: 'delete',
          label: t('categories.card.delete'),
          iconKey: 'trash',
          danger: true,
          onClick: () => openDeleteDialog(cat),
        })
      }
      return actions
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
      store,
      workspacePanels,
      counts: store.counts,
      countOf: store.countOf,
      countLabel,
      menuActions,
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
/* 系统分类横向媒体入口卡：auto-fill 小卡（约两行排列，非等大按钮墙）。 */
.category-system-gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 12px;
}
/* 自定义分类纵向行：单列堆叠（收藏馆目标，非九宫格按钮墙）。 */
.category-row-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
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
