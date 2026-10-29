<template>
    <div class="base-view">
        <!-- 基础视图内容 -->
        <div class="base-view-content">
            <!-- 工具栏 -->
        <GameToolbar ref="toolbar" 
                :search-query="searchQuery" 
                :sort-by="sortBy"
                :items="toolbarConfig.items"
                :add-button-text="toolbarConfig.addButtonText" 
                :add-folder-button-text="toolbarConfig.addFolderButtonText"
                :import-bookmark-button-text="toolbarConfig.importBookmarkButtonText"
                :search-placeholder="toolbarConfig.searchPlaceholder"
                :sort-options="toolbarConfig.sortOptions" 
                :page-type="toolbarConfig.pageType"
                :scale="scale"
                :show-layout-control="showLayoutControl"
                :is-multi-select-mode="isMultiSelectMode"
                @add-item="handleAddItem"
                @add-folder="handleAddFolder"
                @import-bookmark="handleImportBookmark"
                @button-click="handleButtonClick"
                @search="handleSearch"
                @update:searchQuery="handleSearchQueryUpdate"
                @update:sortBy="handleSortByUpdate"
                @sort-changed="handleSortChanged"
                @update:scale="$emit('update:scale', $event)"
                @toggle-multi-select="$emit('toggle-multi-select')" />

            <!-- 内容区域包装器，确保空状态始终在内容区域内 -->
            <div class="content-wrapper">
            <slot></slot>

            <!-- 空状态组件 -->
                <fun-empty-state
                    v-if="currentEmptyState"
                    :icon="currentEmptyState.icon"
                    :title="currentEmptyState.title"
                    :description="currentEmptyState.description"
                    :show-button="currentEmptyState.showButton"
                    :button-text="currentEmptyState.buttonText"
                    @action="handleEmptyStateAction"
                >
                    <template #icon>
                        <!-- Round 5A B6：受信主题空态插画（装饰性 aria-hidden）；与既有 AppIcon 互斥（v-else）：
                             插画有效时只显示插画；resolveThemeEmptyState 返回 null 时回退既有 AppIcon，绝不同时渲染两个视觉元素 -->
                        <img
                            v-if="emptyStateIllustration"
                            :src="emptyStateIllustration"
                            alt=""
                            aria-hidden="true"
                            class="base-view-empty-state-illustration"
                        />
                        <AppIcon
                            v-else
                            :name="resolveIconKey(currentEmptyState.icon)"
                            decorative
                            size="40"
                        />
                    </template>
                </fun-empty-state>
            </div>

            <!-- 分页导航位于可滚动内容之后，保持DOM与键盘顺序一致 -->
            <fun-pagination
                :current-page="paginationConfig.currentPage"
                :total-pages="paginationConfig.totalPages"
                :page-size="paginationConfig.pageSize"
                :total-items="paginationConfig.totalItems"
                :item-type="paginationConfig.itemType"
                @page-change="handlePageChange"
            />
        </div>

        <!-- 右键菜单：优先使用单次打开的 activeContextMenuItems -->
        <fun-context-menu :visible="showContextMenu" :position="contextMenuPos" :menu-items="activeContextMenuItems"
            @item-click="handleContextMenuClick" />
    </div>
</template>

<script>
import GameToolbar from './Toolbar.vue'
import AppIcon from './common/AppIcon.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import { acquireThemeAssets, getThemePack } from '../composables/themeAssets/useThemeAssets'
import { resolveThemeEmptyState } from '../utils/themeRuntime'

export default {
    name: 'BaseView',
    components: {
        GameToolbar,
        AppIcon
    },
    props: {
        // 空状态相关属性
        items: {
            type: Array,
            default: () => []
        },
        filteredItems: {
            type: Array,
            default: () => []
        },
        emptyStateConfig: {
            type: Object,
            default: () => ({
                emptyIcon: '',
                emptyTitle: '',
                emptyDescription: '',
                emptyButtonText: '',
                emptyButtonAction: null,
                noResultsIcon: 'search',
                noResultsTitle: '没有找到匹配的内容',
                noResultsDescription: '尝试使用不同的搜索词',
                noPageDataIcon: 'file',
                noPageDataTitle: '当前页没有内容',
                noPageDataDescription: '请切换到其他页面查看'
            })
        },
        // 工具栏相关属性
        toolbarConfig: {
            type: Object,
            default: () => ({
                addButtonText: '添加项目',
                searchPlaceholder: '搜索...',
                sortOptions: [],
                pageType: ''
            })
        },
        // 右键菜单相关属性
        contextMenuItems: {
            type: Array,
            default: () => []
        },
        // 分页相关属性
        paginationConfig: {
            type: Object,
            default: () => ({
                currentPage: 1,
                totalPages: 0,
                pageSize: 20,
                totalItems: 0,
                itemType: '项目'
            })
        },
        // 工具栏状态属性
        sortBy: {
            type: String,
            default: 'name'
        },
        searchQuery: {
            type: String,
            default: ''
        },
        // 布局控制相关属性
        scale: {
            type: Number,
            default: 100
        },
        showLayoutControl: {
            type: Boolean,
            default: false
        },
        isMultiSelectMode: {
            type: Boolean,
            default: false
        },
        // 是否有可见内容（普通资源或文件夹）。用于覆盖空状态判断。
        hasVisibleContent: {
            type: Boolean,
            default: false
        },
        // 文件夹列表（用于空状态判断和工具栏联动）
        folders: {
            type: Array,
            default: () => []
        },
        // Round 5B：显式空状态语义键（library/folder/search/filter）。缺省时沿用
        // 自动判断（空库→library、搜索无结果→search）；由父组件（GenericResourceView）
        // 在真实文件夹上下文 / 仅筛选无结果时传入覆盖。只接受白名单键，不做路径拼接。
        emptyStateKind: {
            type: String,
            default: ''
        }
    },
    emits: [
        'empty-state-action',
        'add-item',
        'add-folder',
        'import-bookmark',
        'sort-changed',
        'search-query-changed',
        'sort-by-changed',
        'context-menu-click',
        'page-change',
        'update:scale',
        'button-click',
        'search',
        'toggle-multi-select'
    ],
    computed: {
        currentEmptyState() {
            // 如果有文件夹或者通过 hasVisibleContent 明确告知有内容 → 不显示空状态
            if (this.hasVisibleContent || this.folders.length > 0) {
                return null
            }
            // Round 5B：显式语义覆盖（GenericResourceView 传入 folder/filter/search/library）。
            // 只接受白名单键；文案 / 按钮 / 动作行为沿用 emptyStateConfig 既有配置，不做路径拼接。
            const explicitKind = this.emptyStateKind
            if (explicitKind === 'folder') {
                return {
                    kind: 'folder',
                    icon: this.emptyStateConfig.emptyIcon,
                    title: this.emptyStateConfig.emptyTitle,
                    description: this.emptyStateConfig.emptyDescription,
                    showButton: !!this.emptyStateConfig.emptyButtonText,
                    buttonText: this.emptyStateConfig.emptyButtonText,
                    onAction: this.emptyStateConfig.emptyButtonAction
                }
            }
            if (explicitKind === 'search' || explicitKind === 'filter') {
                return {
                    kind: explicitKind,
                    icon: this.emptyStateConfig.noResultsIcon,
                    title: this.emptyStateConfig.noResultsTitle,
                    description: this.emptyStateConfig.noResultsDescription,
                    showButton: false,
                    buttonText: '',
                    onAction: null
                }
            }
            if (explicitKind === 'library') {
                return {
                    kind: 'library',
                    icon: this.emptyStateConfig.emptyIcon,
                    title: this.emptyStateConfig.emptyTitle,
                    description: this.emptyStateConfig.emptyDescription,
                    showButton: !!this.emptyStateConfig.emptyButtonText,
                    buttonText: this.emptyStateConfig.emptyButtonText,
                    onAction: this.emptyStateConfig.emptyButtonAction
                }
            }
            // 如果没有任何数据
            if (this.items.length === 0) {
                return {
                    kind: 'library',
                    icon: this.emptyStateConfig.emptyIcon,
                    title: this.emptyStateConfig.emptyTitle,
                    description: this.emptyStateConfig.emptyDescription,
                    showButton: !!this.emptyStateConfig.emptyButtonText,
                    buttonText: this.emptyStateConfig.emptyButtonText,
                    onAction: this.emptyStateConfig.emptyButtonAction
                }
            }

            // 如果有数据但没有搜索结果
            if (this.filteredItems.length === 0) {
                return {
                    kind: 'search',
                    icon: this.emptyStateConfig.noResultsIcon,
                    title: this.emptyStateConfig.noResultsTitle,
                    description: this.emptyStateConfig.noResultsDescription,
                    showButton: false,
                    buttonText: '',
                    onAction: null
                }
            }

            // 没有空状态需要显示
            return null
        },
        // Round 5A B6 + Round 5B：空态受信主题插画（只读 getThemePack，不重复 acquire）。
        // 空库 → library；搜索无结果 → search；文件夹上下文 → folder；仅筛选 → filter；
        // 其余状态 / resolveThemeEmptyState 返回 null → 不显示插画。
        emptyStateIllustration() {
            if (!this.currentEmptyState) return null
            const semantic = this.currentEmptyState.kind
            if (semantic !== 'library' && semantic !== 'search' && semantic !== 'folder' && semantic !== 'filter') return null
            return resolveThemeEmptyState(getThemePack(), semantic)
        }
    },
    data() {
        return {
            // 右键菜单相关数据
            showContextMenu: false,
            contextMenuPos: { x: 0, y: 0 },
            selectedItem: null,
            // 每次打开菜单时设置的菜单项，优先于 prop contextMenuItems
            activeContextMenuItems: [],
        }
    },
    mounted() {
        console.log('🔍 BaseView mounted, 初始 sortBy:', this.sortBy)
    },
    created() {
        // Round 5A B6：取得主题资产租约（幂等 disposer；beforeUnmount 中恰好释放一次）
        this._releaseThemeLease = acquireThemeAssets()
    },
    // 移除了 watch 监听器，因为现在通过事件直接传递
    methods: {
        resolveIconKey,
        // 处理空状态按钮点击
        handleEmptyStateAction() {
            if (this.currentEmptyState && this.currentEmptyState.onAction) {
                // 触发父组件的事件
                this.$emit('empty-state-action', this.currentEmptyState.onAction)
            }
        },

        // 处理添加项目按钮点击
        handleAddItem() {
            this.$emit('add-item')
        },

        // 处理添加文件夹按钮点击
        handleAddFolder() {
            this.$emit('add-folder')
        },

        // 处理导入书签按钮点击
        handleImportBookmark() {
            this.$emit('import-bookmark')
        },

        // 处理灵活工具栏按钮点击
        handleButtonClick(item) {
            console.log('🔘 BaseView 收到按钮点击:', item)
            this.$emit('button-click', item)
        },

        // 处理灵活工具栏搜索
        handleSearch(data) {
            console.log('🔍 BaseView 收到搜索:', data)
            this.$emit('search', data)
        },

        // 处理搜索查询更新（避免直接转发 v-model 事件导致递归）
        handleSearchQueryUpdate(newValue) {
            // 使用 nextTick 延迟发出事件，避免在响应式更新周期中触发递归
            this.$nextTick(() => {
                this.$emit('search-query-changed', newValue)
            })
        },

        // 处理排序方式更新（避免直接转发 v-model 事件导致递归）
        handleSortByUpdate(newValue) {
            // 使用 nextTick 延迟发出事件，避免在响应式更新周期中触发递归
            this.$nextTick(() => {
                this.$emit('sort-by-changed', newValue)
            })
        },

        // 处理排序变化
        handleSortChanged(data) {
            this.$emit('sort-changed', data)
        },

        // 显示右键菜单
        // customMenuItems: 可选。不传时使用 prop contextMenuItems（全局菜单）
        showContextMenuHandler(event, item, customMenuItems) {
            const menuItems = Array.isArray(customMenuItems) ? customMenuItems : this.contextMenuItems
            if (!Array.isArray(menuItems) || menuItems.length === 0) {
                this.closeContextMenu()
                return
            }
            event.preventDefault()
            this.selectedItem = item
            this.activeContextMenuItems = menuItems
            this.contextMenuPos = { x: event.clientX, y: event.clientY }
            this.showContextMenu = true
        },

        isActiveContextMenuLeaf(menuItem) {
            const visit = (items) => {
                for (const candidate of items) {
                    if (Array.isArray(candidate?.children) && candidate.children.length > 0) {
                        if (visit(candidate.children)) return true
                    } else if (candidate === menuItem) {
                        return true
                    }
                }
                return false
            }
            return visit(this.activeContextMenuItems)
        },

        // 处理右键菜单点击
        handleContextMenuClick(menuItem) {
            if (!this.showContextMenu || !this.selectedItem || !this.isActiveContextMenuLeaf(menuItem)) return
            const selectedItem = this.selectedItem

            // Consume exactly this snapshot before emitting: a synchronous listener
            // may open B while handling A, and no later cleanup may erase B.
            this.showContextMenu = false
            this.selectedItem = null
            this.activeContextMenuItems = []
            this.$emit('context-menu-click', {
                item: menuItem,
                selectedItem,
            })
        },

        // 关闭右键菜单
        closeContextMenu() {
            this.showContextMenu = false
            this.selectedItem = null
            this.activeContextMenuItems = []
        },

        // 处理分页变化
        handlePageChange(pageNum) {
            this.$emit('page-change', pageNum)
        }
    },
    mounted() {
        // 点击其他地方关闭右键菜单
        document.addEventListener('click', this.closeContextMenu)
    },
    beforeUnmount() {
        // 清理事件监听器
        document.removeEventListener('click', this.closeContextMenu)
        // Round 5A B6：释放主题资产租约（幂等 disposer，恰好一次；与 created 一一对应）
        if (this._releaseThemeLease) {
            this._releaseThemeLease()
            this._releaseThemeLease = null
        }
    },
    // 暴露方法给父组件
    expose: ['showContextMenuHandler', 'handleContextMenuClick', 'closeContextMenu', 'handleAddFolder']
}
</script>

<style scoped>
.base-view {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
}

.base-view-content {
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
    min-height: 0; /* 确保 flex 子元素可以缩小 */
}

/* 分页是内容滚动区之后的底部兄弟项，不随资源区收缩或进入其滚动范围。 */
.base-view-content > .fun-pagination {
    flex: 0 0 auto;
    min-width: 0;
    margin: var(--spacing-sm) 0 0;
}

/* 内容区域包装器：占据剩余空间，使用 flexbox 布局 */
.content-wrapper {
    flex: 1;
    display: flex;
    flex-direction: column;
    position: relative;
    min-height: 0; /* 确保可以缩小 */
    overflow: hidden;
}

/* slot 内容（第一个子元素，通常是 game-content、audio-content 等）正常显示 */
.content-wrapper > *:first-child {
    flex: 1;
    min-height: 0;
    overflow: auto;
    position: relative;
}

/* 空状态：使用绝对定位覆盖在内容区域上，始终居中显示 */
.content-wrapper .fun-empty-state {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10;
    pointer-events: none; /* 允许点击穿透到下层内容 */
}

/* 空状态内容可以接收点击事件 */
.content-wrapper .fun-empty-state > * {
    pointer-events: auto;
}

/* Round 5A B6：受信主题空态插画（装饰性静态，无持续动画） */
.base-view-empty-state-illustration {
    max-width: 128px;
    width: 60%;
    height: auto;
    flex-shrink: 0;
}
</style>
