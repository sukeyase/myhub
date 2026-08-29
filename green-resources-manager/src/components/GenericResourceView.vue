<template>
  <div class="generic-resource-view">
    <!-- Round 4C：个人媒体库工作区外壳（左筛选辅助区 + 主内容区；窄窗覆盖弹出/隐藏） -->
    <AdaptiveWorkspaceShell
      class="generic-resource-workspace"
      :left-open="workspaceLeftOpen"
      :right-open="workspaceRightOpen"
      left-label="筛选"
      right-label="资源详情"
      @update:left-open="setWorkspaceLeftOpen"
      @update:right-open="onRightPanelToggle"
    >
      <template #header>
        <AppPageHeader
          :title="pageHeaderTitle"
          :description="pageHeaderDescription"
          :icon="pageHeaderIcon"
        />
      </template>

      <!-- 左辅助区：筛选器（个人收藏柜风格的筛选架） -->
      <template #left>
        <FilterSidebar
          :filters="pageFilterData.filters"
          :is-loading="pageFilterLoading"
          @filter-select="dispatchFilterSelect"
          @filter-exclude="dispatchFilterExclude"
          @filter-clear="dispatchFilterClear"
        />
      </template>

      <!-- 主内容区：个人媒体库页框 + 资源画廊网格 -->
      <template #main>
        <LibraryPageFrame>
          <BaseView
      ref="baseView"
      :items="items"
      :filtered-items="filteredItems"
      :empty-state-kind="emptyStateKind"
      :empty-state-config="emptyStateConfig"
      :toolbar-config="toolbarConfig" 
      :context-menu-items="contextMenuItems"
      :pagination-config="paginationConfig" 
      :sort-by="sortBy" 
      :search-query="searchQuery"
      :scale="scale" 
      :show-layout-control="true"
      :is-multi-select-mode="isMultiSelectMode"
      :has-visible-content="mountCollection"
      :folders="folders"
      @update:scale="updateScale"
      @empty-state-action="handleEmptyStateAction" 
      @add-item="showAddDialogHandler"
      @add-folder="openAddFolderDialog"
      @button-click="handleButtonClick"
      @sort-changed="handleSortChanged"
      @search-query-changed="handleSearchQueryChanged" 
      @sort-by-changed="handleSortByChanged"
      @context-menu-click="handleContextMenuClick" 
      @page-change="handlePageChange"
      @toggle-multi-select="toggleMultiSelectMode">
      
    <!-- 主内容区域 -->
    <!-- 直接使用 div + useDragAndDrop，避免 FunDropZone 组件的性能问题 -->
    <div 
      class="resource-content"
      :class="{ 'drag-over': isDragOver }"
      @drop="handleDragDrop"
      @dragover="handleDragOver"
      @dragenter="handleDragEnter"
      @dragleave="handleDragLeave"
    >
      <!-- Round 23D 阶段一（第一个内部步骤）：资源与文件夹经同一集合壳同网格共存。
           资源先于文件夹；supplemental 槽投影现有文件夹组（卡片 + 递归子 + 推荐）。 -->
      <ResourceLibraryCollection
        v-if="(viewMode === 'grid' || viewMode === 'list') && mountCollection"
        :view-mode="collectionViewMode"
        :items="paginatedItems"
        :item-key="resourceItemKey"
        :has-visible-folders="hasVisibleFolders"
        :scale="scale"
        :base-width="displayLayoutBaseWidth"
        :min-scaled-width="displayLayoutMinWidth"
        :max-scaled-width="displayLayoutMaxWidth"
        :custom-layout-style="customLayoutStyle"
        :class="{ 'is-dragging': isDragOver }"
      >
        <template #item="{ item }">
          <MediaCard
            :key="item.id?.value || item.id"
            :item="item"
            :type="(resourceType || 'game').toLowerCase()"
            :is-electron-environment="isElectronEnvironment"
            :file-exists="getFileExists(item)"
            :scale="scale"
            :is-running="isResourceRunning(item)"
            :is-multi-select-mode="isMultiSelectMode"
            :is-selected="isItemSelected(item)"
            :tags-clickable="true"
            @click="showDetail(item)"
            @contextmenu.prevent="handleContextMenu($event, item)"
            @action="handleResourceAction"
            @toggle-select="toggleSelectItem(item)"
            @tag-click="handleTagClick"
          />
        </template>
        <template #supplemental>
          <!-- 文件夹卡片 + 原位展开区（第8阶段 + 第10阶段）
               Phase 12: "仅看收藏"激活时整体隐藏分类文件夹卡（容器不可收藏） -->
          <template v-if="!favoritesFilterActive">
          <template v-for="folder in folders" :key="'folder-group-' + folder.id">
            <div class="resource-collection__item" role="listitem">
              <ExpandableResourceFolderCard
                :folder="folder"
                :child-count="folderChildCounts[folder.id] || 0"
                :scale="scale"
                :is-expanded="expandedFolderId === folder.id"
                @click="handleFolderClick(folder)"
                @contextmenu="handleFolderCardContextMenu"
              />
            </div>
            <!-- Phase 15: nested tree children（递归子级也作为列表项承载，保证 role=list 的直接子级均为 listitem） -->
            <div v-if="folderTree.isExpanded(folder.id)" class="resource-collection__item" role="listitem">
              <FolderTreeChildren
                :page-id="currentPageId"
                :parent-folder-id="folder.id"
                :expanded-ids="folderTree.expandedIds.value"
                :node-states="folderTree.nodeStates"
                :children-cache="folderTree.childrenCache.value"
                @toggle="(fid: string) => handleFolderRecToggle(fid)"
                @resource-click="(resource) => handleResourceAction(resource)"
              >
                <template #resource-card="{ resource }">
                  <MediaCard
                    :item="resource"
                    :scale="scale"
                    :is-electron-environment="isElectronEnvironment"
                    :is-multi-select-mode="isMultiSelectMode"
                    :file-exists="getFileExists"
                    :is-running="isResourceRunning"
                    :is-selected="isItemSelected"
                    @click="() => showDetail(resource)"
                    @contextmenu="(event) => handleContextMenu(event, resource)"
                    @toggle-select="() => toggleSelectItem(resource)"
                  />
                </template>
                <!-- Phase 19 Round 2 v3: 嵌套文件夹推荐扩展点（递归 slot） -->
                <template #recommendation="{ folderId: nestedFid }">
                  <RecommendationSection
                    v-if="!isFolderWindow && activeRecommendationFolderId === nestedFid && folderRecommendations && folderRecommendations.state"
                    :hits="folderRecommendations.state.hits"
                    :loading="folderRecommendations.state.loading"
                    :disabled="folderRecommendations.state.disabled"
                    :error="folderRecommendations.state.error"
                    :error-code="folderRecommendations.state.errorCode"
                    :limit="4"
                    :feedback-enabled="true"
                    @refresh="folderRecommendations.refresh()"
                    @dismiss="setFeedbackSource('folder'); handleRecDismiss($event)"
                    @reduce-tag="setFeedbackSource('folder'); handleRecReduceTag($event)"
                    @clear-feedback="setFeedbackSource('folder'); handleRecClearFeedback()"
                  />
                </template>
              </FolderTreeChildren>
            </div>
            <!-- Phase 19 Round 2 v3：顶层文件夹展开推荐（作为列表项承载） -->
            <div v-if="!isFolderWindow && activeRecommendationFolderId === folder.id && folderRecommendations && folderRecommendations.state" class="resource-collection__item" role="listitem">
              <RecommendationSection
                :hits="folderRecommendations.state.hits"
                :loading="folderRecommendations.state.loading"
                :disabled="folderRecommendations.state.disabled"
                :error="folderRecommendations.state.error"
                :error-code="folderRecommendations.state.errorCode"
                :limit="4"
                :feedback-enabled="true"
                @refresh="folderRecommendations.refresh()"
                @dismiss="setFeedbackSource('folder'); handleRecDismiss($event)"
                @reduce-tag="setFeedbackSource('folder'); handleRecReduceTag($event)"
                @clear-feedback="setFeedbackSource('folder'); handleRecClearFeedback()"
              />
            </div>
          </template>
          </template>
        </template>
      </ResourceLibraryCollection>
      <!-- Phase 16: Groups mode -->
      <FunGrid
        v-if="viewMode === 'groups' && (mg.groups.value.length > 0 || mg.ungrouped.value.length > 0)"
        mode="auto-fill"
        :scale="scale"
        :baseWidth="displayLayoutBaseWidth"
        :minScaledWidth="displayLayoutMinWidth"
        :maxScaledWidth="displayLayoutMaxWidth"
        gap="20px"
        padding="10px 20px"
        :singleColumnOnMobile="true"
      >
        <MediaGroupCard
          v-for="group in mg.groups.value"
          :key="'g-' + group.id"
          :group="group"
          @click="(g: MediaGroupData) => { selectedGroup = g; showGroupDetailPanel = true }"
          @contextmenu.prevent="(e: MouseEvent, g: MediaGroupData) => handleGroupContextMenu(e, g)"
        />
        <!-- Ungrouped resources in groups mode -->
        <MediaCard
          v-for="item in mgUngroupedItems"
          :key="'u-' + (item.id?.value || item.id)"
          :item="item"
          :type="(resourceType || 'game').toLowerCase()"
          :is-electron-environment="isElectronEnvironment"
          :file-exists="true"
          :scale="scale"
          :is-running="false"
          :is-multi-select-mode="false"
          :is-selected="false"
          @click="(item: any) => showDetail(item)"
        />
      </FunGrid>
      <div v-else-if="viewMode === 'groups'" class="empty-grid">{{ $t('mediaGroups.noCandidates') }}</div>
      <div v-else-if="viewMode === 'grid' || viewMode === 'list'" class="empty-grid" :class="{ 'is-dragging': isDragOver }"></div>
      <!-- Phase 16: toolbar view mode toggle button (rendered via toolbarConfig.buttons) -->
    </div>
          </BaseView>
        </LibraryPageFrame>
      </template>

      <!-- Round 5B-Fix 2：右侧资源详情真正接入工作区右侧面板（#right slot）。
           开启详情 → 打开右侧面板；关闭右侧面板（toggle/Escape/遮罩）→ 关闭详情。
           800px 以下由 AdaptiveWorkspaceShell 作为 overlay 弹出，无横向滚动。 -->
      <template #right>
        <DetailPanel
          v-if="showDetailDialog && selectedItem"
          :visible="true"
          :item="selectedItem"
          :type="detailPanelType"
          :is-running="selectedItem ? isResourceRunning(selectedItem) : false"
          :on-update-resource="updateResource"
          :on-toggle-favorite="handleToggleFavorite"
          @close="closeDetail"
          @action="handleDetailAction"
          @tag-click="handleTagClick"
        >
          <!-- 图片/漫画预览（Image/Manga 类型） -->
          <template #extra>
            <AlbumPagesGrid
              v-if="shouldShowPreview"
              :pages="detailPages"
              :currentPage="detailCurrentPage"
              :pageSize="detailPageSize"
              :totalPages="detailTotalPages"
              :resolveImage="resolveImage"
              :handleImageError="handleImageError"
              @page-click="handleDetailPageClick"
              @page-change="handleDetailPageChange"
            />
            <!-- 番剧/文件夹视频列表（Anime 类型，用于替换视频页） -->
            <FolderVideosGrid
              v-else-if="isAnimeWithFolderVideos"
              :videos="selectedItem?.folderVideos || []"
              :get-thumbnail-url="getThumbnailUrlForFolderVideo"
              :handle-thumbnail-error="handleFolderVideoThumbnailError"
              @play-video="playFolderVideo"
              @generate-thumbnail="generateFolderVideoThumbnail"
            />
            <!-- Phase 19 Round 2: 资源详情推荐（设计报告 §2）
                 Round 5B-Fix 5：文件夹独立窗口绝不渲染详情推荐（!isFolderWindow 守卫） -->
            <RecommendationSection
              v-if="!isFolderWindow && detailRecommendations && detailRecommendations.state"
              :hits="detailRecommendations.state.hits"
              :loading="detailRecommendations.state.loading"
              :disabled="detailRecommendations.state.disabled"
              :error="detailRecommendations.state.error"
              :error-code="detailRecommendations.state.errorCode"
              :limit="4"
              :feedback-enabled="true"
              @refresh="detailRecommendations.refresh()"
              @dismiss="setFeedbackSource('detail'); handleRecDismiss($event)"
              @reduce-tag="setFeedbackSource('detail'); handleRecReduceTag($event)"
              @clear-feedback="setFeedbackSource('detail'); handleRecClearFeedback()"
            />
          </template>
        </DetailPanel>
        <div v-else class="grv-right-panel-empty">{{ $t('common.detail.rightEmptyHint') }}</div>
      </template>
    </AdaptiveWorkspaceShell>

    <!-- 添加资源对话框 -->
    <ResourcesEditDialog
      :visible="showAddDialog"
      mode="add"
      :resource-class="ResourceClass"
      :is-electron-environment="isElectronEnvironment"
      :available-tags="allTags"
      :available-tags-by-field="availableTagsByField"
      :enable-engine-auto-detect="dialogConfig.enableEngineAutoDetect"
      :enable-screenshot-cover="dialogConfig.enableScreenshotCover"
      :enable-randomize-thumbnail="dialogConfig.enableRandomizeThumbnail"
      :add-title="dialogConfig.addTitle"
      :edit-title="dialogConfig.editTitle"
      :add-button-text="dialogConfig.addButtonText"
      :edit-button-text="dialogConfig.editButtonText"
      @close="closeAddDialog"
      @confirm="handleAddConfirm"
      @randomize-thumbnail="handleRandomizeThumbnail"
    />
    
    <!-- 编辑资源对话框 -->
    <ResourcesEditDialog
      :visible="showEditDialog"
      mode="edit"
      :resource-class="ResourceClass"
      :resource-data="editForm"
      :is-electron-environment="isElectronEnvironment"
      :available-tags="allTags"
      :available-tags-by-field="availableTagsByField"
      :enable-engine-auto-detect="dialogConfig.enableEngineAutoDetect"
      :enable-screenshot-cover="dialogConfig.enableScreenshotCover"
      :enable-randomize-thumbnail="dialogConfig.enableRandomizeThumbnail"
      :add-title="dialogConfig.addTitle"
      :edit-title="dialogConfig.editTitle"
      :add-button-text="dialogConfig.addButtonText"
      :edit-button-text="dialogConfig.editButtonText"
      @close="closeEdit"
      @confirm="handleEditConfirm"
      @randomize-thumbnail="handleRandomizeThumbnail"
    />
    
    <!-- 漫画/图片查看器（用于 Image/Manga 资源类型） -->
    <ComicViewer
      :visible="showComicViewer"
      :album="currentAlbum"
      :pages="pages"
      :initial-page-index="currentPageIndex"
      @close="closeComicViewer"
      @page-change="handleComicViewerPageChange"
    />
    
    <!-- 小说阅读器（用于 Novel 资源类型） -->
    <div v-if="showNovelReader && currentReadingNovel" class="novel-reader-overlay" @click="closeNovelReader">
      <div class="novel-reader-content" @click.stop>
        <div class="reader-header">
          <div class="reader-title">
            <h3>{{ getNovelName(currentReadingNovel) }}</h3>
            <p class="reader-author">{{ getNovelAuthor(currentReadingNovel) }}</p>
          </div>
          <div class="reader-controls">
            <button class="btn-close-reader" @click="closeNovelReader" title="关闭阅读器" aria-label="关闭阅读器">
              <span class="btn-icon"><AppIcon name="close" decorative size="14" /></span>
            </button>
          </div>
        </div>
        <div class="reader-content" ref="readerContent">
          <!-- PDF 文件使用 PDF 阅读器 -->
          <PdfReader
            v-if="getNovelFileType(currentReadingNovel) === 'pdf'"
            :file-path="getNovelFilePath(currentReadingNovel)"
            :initial-page="getNovelCurrentPage(currentReadingNovel) || 1"
            @page-changed="handlePdfPageChanged"
          />
          <!-- 文本格式（统一扩展名契约 TEXT_READER_EXTENSIONS）使用新版分块阅读器 -->
          <TextReader
            v-else-if="getNovelFileType(currentReadingNovel) === 'text' && novelReaderResourceRef"
            :resource-ref="novelReaderResourceRef"
            :title="getNovelName(currentReadingNovel)"
            @close="closeNovelReader"
          />
        </div>
      </div>
    </div>
    
    <!-- EPUB阅读器V2（用于 Novel 资源类型） -->
    <div v-if="showEbookReaderV2" class="novel-reader-overlay" @click="closeEbookReaderV2">
      <div class="novel-reader-content" @click.stop>
        <div class="reader-header">
          <div class="reader-title">
            <h3>{{ getNovelNameByPath(ebookReaderV2FilePath) }}</h3>
          </div>
          <div class="reader-controls">
            <button class="btn-close-reader" @click="closeEbookReaderV2" title="关闭阅读器" aria-label="关闭阅读器">
              <span class="btn-icon"><AppIcon name="close" decorative size="14" /></span>
            </button>
          </div>
        </div>
        <div class="reader-content-wrapper ebook-reader-v2-content">
          <!-- 左侧章节导航栏 -->
          <div class="chapter-navigation-sidebar">
            <div class="chapter-nav-header">
              <h4>章节列表</h4>
            </div>
            <ContentView
              :ifShowContent="true"
              :navigation="ebookNavigation"
              :bookAvailable="ebookBookAvailable"
              @jumpTo="handleEbookJumpTo"
            />
          </div>
          <!-- 右侧阅读器 -->
          <div class="reader-content-main">
            <EbookReader
              ref="ebookReaderRef"
              :file-path="ebookReaderV2FilePath"
              @close="closeEbookReaderV2"
              @navigation-updated="handleNavigationUpdated"
              @rendition-ready="handleRenditionReady"
            />
          </div>
        </div>
      </div>
    </div>
    
    <!-- 路径更新确认对话框 -->
    <PathUpdateDialog
      :visible="showPathUpdateDialog"
      :title="pathUpdateDialogTitle"
      :description="pathUpdateDialogDescription"
      :item-name-label="pathUpdateItemNameLabel"
      :item-name="pathUpdateItemName"
      :old-path="pathUpdateOldPath"
      :new-path="pathUpdateNewPath"
      :missing-label="pathUpdateMissingLabel"
      :found-label="pathUpdateFoundLabel"
      :question="pathUpdateQuestion"
      @confirm="confirmPathUpdate"
      @cancel="closePathUpdateDialog"
    />

    <!-- 刮削补全对话框 -->
    <ScraperUpdateDialog
      :visible="showScraperDialog"
      :matches="scraperMatches"
      :current-item="scraperCurrentItem"
      @confirm="confirmScraperUpdate"
      @cancel="closeScraperDialog"
    />

    <!-- 批量增加tag对话框 -->
    <BatchAddTagDialog
      :visible="showBatchAddTagDialog"
      @close="closeBatchAddTagDialog"
      @confirm="handleBatchAddTagConfirm"
    />

    <!-- 批量删除tag对话框 -->
    <BatchDeleteTagDialog
      :visible="showBatchDeleteTagDialog"
      @close="closeBatchDeleteTagDialog"
      @confirm="handleBatchDeleteTagConfirm"
    />

    <!-- 批量删除确认对话框 -->
    <BatchDeleteConfirmDialog
      :visible="showBatchDeleteConfirmDialog"
      :count="selectedItems.size"
      @close="closeBatchDeleteConfirmDialog"
      @confirm="handleBatchDeleteConfirm"
    />

    <!-- Phase 14: 分类选择器（单资源 / 批量；一次 categoryMembersApply 原子提交） -->
    <CategoryPickerDialog
      :visible="categoryPickerVisible"
      :mode="categoryPickerMode"
      :members="categoryPickerMembers"
      :skipped-count="categoryPickerSkipped"
      @close="closeCategoryPicker"
      @applied="handleCategoryApplied"
    />
    
    <!-- 强制结束程序确认对话框 -->
    <div v-if="showTerminateConfirmDialog" class="modal-overlay" @click="closeTerminateConfirmDialog">
      <div class="modal-content" @click.stop>
        <div class="modal-header">
          <h3>强制结束程序</h3>
          <button class="btn-close" @click="closeTerminateConfirmDialog" aria-label="关闭"><AppIcon name="close" decorative size="16" /></button>
        </div>
        <div class="modal-body">
          <p>确定要强制结束程序 <strong>{{ terminateResourceName }}</strong> 吗？</p>
          <p style="color: var(--text-secondary); font-size: 0.9rem; margin-top: 10px;">
            此操作将立即终止程序进程，未保存的数据可能会丢失。
          </p>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" @click="closeTerminateConfirmDialog">取消</button>
          <button class="btn-confirm" @click="confirmTerminateGame" style="background: #ef4444;">确认结束</button>
        </div>
      </div>
    </div>
  </div>

  <!-- 批量导入由 App.vue 的 BatchImportCoordinator 接管（第21阶段 Round 3） -->

  <!-- 书签导入对话框 -->
  <BookmarkImportDialog
    ref="bookmarkImportDialogRef"
    :visible="showBookmarkImportDialog"
    @close="closeBookmarkImportDialog"
    @confirm="handleBookmarkImportConfirm"
  />

  <!-- Phase 16: 媒体组详情面板 -->
  <MediaGroupDetailPanel
    :visible="showGroupDetailPanel"
    :group="selectedGroup"
    @close="showGroupDetailPanel = false"
    @change-main="handleGroupChangeMain"
    @add-member="handleGroupAddMember"
    @remove-member="handleGroupRemoveMember"
    @dissolve="handleGroupDissolve"
  />
  <!-- Phase 16: 创建媒体组对话框 -->
  <GroupCreateDialog
    :visible="showGroupCreateDialog"
    :pageId="currentPageId"
    :ungrouped="mg.ungrouped.value"
    :has-more="mg.ungroupedHasMore.value"
    :loading="mg.ungroupedLoading.value"
    :load-error="mg.loadError.value"
    @close="showGroupCreateDialog = false"
    @created="handleGroupCreated"
    @load-more="mg.loadMoreUngrouped(currentPageId)"
  />

  <!-- Phase 16: 合并媒体组对话框 -->
  <GroupMergeConfirmDialog
    :visible="showGroupMergeDialog"
    :source-groups="mergeSourceGroups"
    :target-group="selectedGroup"
    :submitting="groupMutating"
    :has-more="mergeHasMore"
    @close="showGroupMergeDialog = false"
    @merge="handleGroupMergeConfirm"
    @load-more="handleMergeLoadMore"
  />

  <!-- Phase 16: 拆分媒体组对话框 -->
  <GroupSplitDialog
    :visible="showGroupSplitDialog"
    :group="selectedGroup"
    :submitting="groupMutating"
    @close="showGroupSplitDialog = false"
    @split="handleGroupSplitConfirm"
  />

  <!-- Phase 16: 添加成员选择器 -->
  <div v-if="showGroupAddMemberPicker" class="grm-dialog-overlay" @mousedown="showGroupAddMemberPicker = false"><div class="grm-dialog" @mousedown.stop role="dialog" aria-modal="true">
    <div class="grm-dialog-header"><h3>{{ $t('mediaGroups.addMember') }}</h3><button class="grm-dialog-close" @click="showGroupAddMemberPicker = false" aria-label="关闭"><AppIcon name="close" decorative size="16" /></button></div>
    <div class="grm-dialog-body">
      <div v-if="mg.loadError.value" class="grm-error">{{ mg.loadError.value }}</div>
      <div v-if="mg.ungrouped.value.length === 0 && !mg.loadError.value" class="grm-empty">{{ $t('mediaGroups.noCandidates') }}</div>
      <div v-else-if="mg.ungrouped.value.length > 0" class="grm-member-list">
        <label v-for="u in mg.ungrouped.value" :key="u.resourceType + '::' + u.resourceId" class="grm-picker-option" :class="{ selected: addMemberSelected === u.resourceType + '::' + u.resourceId }">
          <input type="radio" :value="u.resourceType + '::' + u.resourceId" v-model="addMemberSelected" @change="onAddMemberSelect(u.resourceType)">
          <span>{{ u.resourceType }}/{{ u.resourceId }}</span>
        </label>
      </div>
      <select v-if="addMemberSelected" v-model="addMemberRole" class="grm-select">
        <option v-for="r in addMemberCompatibleRoles" :key="r" :value="r">{{ $t('mediaGroups.' + roleKey(r)) }}</option>
      </select>
      <div v-if="mg.ungroupedHasMore.value" class="grm-pagination"><button class="grm-btn" :disabled="mg.ungroupedLoading.value" @click="mg.loadMoreUngrouped(currentPageId)">{{ $t('mediaGroups.loadMore') }}</button></div>
    </div>
    <div class="grm-dialog-footer">
      <button class="grm-btn" @click="showGroupAddMemberPicker = false">{{ $t('cancel') }}</button>
      <button class="grm-btn grm-btn-primary" :disabled="!addMemberCanConfirm" @click="handleGroupAddMemberConfirm">{{ $t('confirm') }}</button>
    </div>
  </div></div>

  <!-- Phase 16: 更换主资源选择器 -->
  <div v-if="showGroupChangeMainPicker" class="grm-dialog-overlay" @mousedown="showGroupChangeMainPicker = false"><div class="grm-dialog" @mousedown.stop role="dialog" aria-modal="true">
    <div class="grm-dialog-header"><h3>{{ $t('mediaGroups.changeMain') }}</h3><button class="grm-dialog-close" @click="showGroupChangeMainPicker = false" aria-label="关闭"><AppIcon name="close" decorative size="16" /></button></div>
    <div class="grm-dialog-body">
      <div v-if="changeMainCandidates.length === 0" class="grm-empty">{{ $t('mediaGroups.noAlternateVideo') }}</div>
      <label v-for="m in changeMainCandidates" :key="m.id" class="grm-picker-option" :class="{ selected: changeMainSelected === m.id }">
        <input type="radio" :value="m.id" v-model="changeMainSelected">
        <span>{{ m.resourceType }}/{{ m.resourceId }} ({{ m.role }})</span>
      </label>
    </div>
    <div class="grm-dialog-footer">
      <button class="grm-btn" @click="showGroupChangeMainPicker = false">{{ $t('cancel') }}</button>
      <button class="grm-btn grm-btn-primary" :disabled="!changeMainSelected || groupMutating" @click="handleGroupChangeMainConfirm">{{ $t('confirm') }}</button>
    </div>
  </div></div>

  <!-- Phase 15: 文件夹编辑对话框 -->
  <ResourceFolderEditDialog
    :visible="showFolderDialog"
    :mode="folderDialogMode"
    :resource-class="ResourceClass"
    :folder-data="editingFolder"
    :is-electron-environment="isElectronEnvironment"
    :available-tags="allTags"
    :available-tags-by-field="availableTagsByField"
    :parent-folder-id="pendingCreateParentFolderId"
    :track-pending-op="(id: string) => folderTree.trackPendingOp(id)"
    :clear-pending-op="(id: string) => folderTree.clearPendingOp(id)"
    @close="closeFolderDialog"
    @confirm="handleFolderConfirm"
  />

  <!-- Phase 15: 树形文件夹选择器 -->
  <FolderPickerDialog
    :visible="showFolderPicker"
    :page-id="currentPageId"
    :show-root-option="pickerShowRootOption"
    :disabled-folder-ids="pickerDisabledFolderIds"
    :title="pickerTitle"
    :descendant-scanning="pickerDescendantScanning"
    :descendant-error="pickerDescendantError"
    @close="closeFolderPicker"
    @select="handlePickerSelect"
    @create-new="openAddFolderDialog"
  />

  <!-- Phase 15: 删除确认对话框 -->
  <FolderDeleteConfirmDialog
    :visible="showDeleteConfirm"
    :folder-id="deletingFolder?.id || ''"
    :is-leaf="deletePreview?.isLeaf || false"
    :preview="deletePreview"
    :loading-preview="deletePreviewLoading"
    :error-msg="deletePreviewError"
    :confirming="deleteConfirming"
    @cancel="cancelDelete"
    @confirm="handleDeleteConfirm"
  />

  <!-- Phase 16: HTML-based group context menu (i18n) -->
  <div v-if="showGroupContextMenu" class="group-context-menu" :style="{ position: 'fixed', left: groupContextMenuPos.x + 'px', top: groupContextMenuPos.y + 'px', zIndex: 9999, background: 'var(--card-bg, #fff)', border: '1px solid var(--border-color, #e2e8f0)', borderRadius: '8px', boxShadow: '0 4px 16px rgba(0,0,0,.15)', padding: '6px 0', minWidth: '180px' }" @click.stop @mouseleave="showGroupContextMenu = false">
    <div v-for="item in [{l:$t('mediaGroups.openDetail'),a:'openDetail'},{l:$t('mediaGroups.play'),a:'play'},{l:$t('mediaGroups.addMember'),a:'addMember'},{l:$t('mediaGroups.changeMain'),a:'changeMain'},{l:$t('mediaGroups.merge'),a:'merge'},{l:$t('mediaGroups.split'),a:'split'},{type:'sep'},{l:$t('mediaGroups.dissolve'),a:'dissolve',danger:true}]" :key="item.a||'sep'" @click="item.a && handleGroupContextAction(item.a)" :style="{padding:'6px 14px',cursor:item.a?'pointer':'default',fontSize:'13px',color:item.danger?'#b91c1c':item.type==='sep'?'transparent':(item.a?'inherit':'transparent'),borderTop:item.type==='sep'?'1px solid rgba(128,128,128,.15)':'none',margin:item.type==='sep'?'3px 0':'0'}">{{ item.type === 'sep' ? '' : item.l }}</div>
  </div>
</template>

<script lang="ts">
import { defineComponent, ref, computed, onMounted, onBeforeUnmount, watch, toRefs, getCurrentInstance } from 'vue'
import BaseView from './BaseView.vue'
import MediaCard from './MediaCard.vue'
import DetailPanel from './DetailPanel.vue'
import AppIcon from './common/AppIcon.vue'
import AppPageHeader from './common/AppPageHeader.vue'
import AdaptiveWorkspaceShell from './ui-shell/AdaptiveWorkspaceShell.vue'
import LibraryPageFrame from './library-shell/LibraryPageFrame.vue'
import ResourceLibraryCollection from './resource-library/ResourceLibraryCollection.vue'
import FilterSidebar from './FilterSidebar.vue'
import { useWorkspacePanels } from '../composables/useWorkspacePanels'
import { resolveIconKey } from '../utils/iconRegistry'
import AlbumPagesGrid from './image/AlbumPagesGrid.vue'
import ComicViewer from './ComicViewer.vue'
import PdfReader from './PdfReader.vue'
import TextReader from './TextReader.vue'
import EbookReader from './epub-reader-v2/EbookReader.vue'
import ContentView from './epub-reader-v2/ContentView.vue'
import PathUpdateDialog from './PathUpdateDialog.vue'
import { useBatchImportCoordinator } from '../composables/useBatchImportCoordinator'
import BatchAddTagDialog from './BatchAddTagDialog.vue'
import BatchDeleteTagDialog from './BatchDeleteTagDialog.vue'
import BatchDeleteConfirmDialog from './BatchDeleteConfirmDialog.vue'
import CategoryPickerDialog from './category/CategoryPickerDialog.vue'
import BookmarkImportDialog from './BookmarkImportDialog.vue'
import { createResourcePage } from '../composables/createResourcePage'
// // import { FunDropZone } from '../fun-ui'  // 临时移除，避免性能问题  // 临时移除，避免性能问题
import FunGrid from '../fun-ui/layout/Grid/FunGrid.vue'
import { useDragAndDrop } from '../composables/useDragAndDrop'
import { useResourceFolders } from '../composables/useResourceFolders'
import { useResourceFolderActions } from '../composables/useResourceFolderActions'
import { useFolderTree } from '../composables/useFolderTree'
import FolderTreeChildren from './FolderTreeChildren.vue'
import FolderBreadcrumb from './FolderBreadcrumb.vue'
import FolderDeleteConfirmDialog from './FolderDeleteConfirmDialog.vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import type { ImportCandidate, BatchImportSummary } from '../types/batch-import'
// 资源类导入
import { Game } from '@resources/game.ts'
import { Software } from '@resources/soft.ts'
import { Manga } from '@resources/manga.ts'
import { SingleImage } from '@resources/singleImage.ts'
import { Video } from '@resources/video.ts'
import { VideoFolder } from '@resources/videoFolder.ts'
import { Novel } from '@resources/novel.ts'
import { Website } from '@resources/website.ts'
import { Audio } from '@resources/audio.ts'
import { AudioFolder } from '@resources/audioFolder.ts'
import { Other } from '@resources/other.ts'
import { pageConfigLoader, type PageConfig } from '../configs/pages/PageConfigLoader.ts'
import { executeActionHandler, getActionHandler, type ActionHandlerContext, type ActionExecutionResult } from '../utils/ResourceActionHandlers'
import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'
import { classifyNovelFile } from '../constants/novelExtensions'
import { executeResourceFolderAction } from '../utils/genericResourceFolderAction'
import { recordActivityFromParts } from '../services/ResourceActivityService'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'
// Phase 12: 统一收藏切换入口 + 广播订阅 + 深链消费
import { toggleFavorite as toggleFavoriteService, onFavoriteChanged } from '../services/favoriteService'
import { canonicalTypeOf } from '../utils/favoriteStatus'
import { inspectResourceReferenceQuery, removeReferenceFields } from '../utils/resourceRouteReference'
import { normalizeResourceType } from '../utils/resourceReference'
import { categoryMemberRefFromItem, categoryMemberRefsFromItems } from '../utils/categoryMemberRef'
import { buildTagSearchLocation } from '../utils/tagQueryRoute'
import { useRoute, useRouter } from 'vue-router'
import i18n from '../locales'
import { useGameRunningStore } from '../stores/game-running'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import notify from '../utils/NotificationService.ts'
import saveManager from '../utils/SaveManager.ts'
import { calculateAndUpdateResourceSize, calculateResourceSizesBatch, updateResourceSize } from '../utils/ResourceSizeService.ts'
import { getGameScreenshotFolderPath, useGameScreenshot } from '../composables/game/useGameScreenshot'
// Phase 19 Round 2: 推荐界面 + 深链
import RecommendationSection from '../components/recommendation/RecommendationSection.vue'
import { useRecommendations } from '../composables/useRecommendations'
import { useFolderRecommendation } from '../composables/useFolderRecommendation'
import { inspectUnifiedDeepLink, removeAllDeepLinkFields, fingerprintOf, invalidFingerprintOf } from '../utils/recommendationDeepLink'
import { hydrateFolder } from '../composables/useFolderHydration'
import { handleFeedbackDismiss, handleFeedbackReduceTag, handleFeedbackClear } from '../composables/recommendationFeedbackOwner'
import type { RecommendationContext } from '../types/recommendation'
import { useResourceFilter } from '../composables/useResourceFilter'
import { useResourceCollection } from '../composables/useResourceCollection'
import { useDetailPanelState } from '../composables/useDetailPanelState'
import { useResourceViewers } from '../composables/useResourceViewers'
import { useComicViewerSession, resourceIdentityKey, type ComicViewerLease } from '../composables/useComicViewerSession'
// 第22阶段｜页面富集任务卸载失效与陈旧整页保存阻断：六类富集作业统一生命周期门禁
import { useResourceEnrichment } from '../composables/useResourceEnrichment'
import { useImagePages } from '../composables/image/useImagePages'
import { useImageCache } from '../composables/image/useImageCache'
import { useVideoDuration } from '../composables/video/useVideoDuration'
import { useAudioDuration } from '../composables/audio/useAudioDuration'
import { useVideoFolder } from '../composables/video/useVideoFolder'
import { useVideoPlayback } from '../composables/video/useVideoPlayback'
import { useVideoThumbnail } from '../composables/video/useVideoThumbnail'
import FolderVideosGrid from './video/FolderVideosGrid.vue'
import ResourcesEditDialog from './ResourcesEditDialog.vue'
import ResourceFolderEditDialog from './ResourceFolderEditDialog.vue'
import ResourceFolderCard from './ResourceFolderCard.vue'
import ExpandableResourceFolderCard from './ExpandableResourceFolderCard.vue'
import FolderChildrenGrid from './FolderChildrenGrid.vue'
import FolderPickerDialog from './FolderPickerDialog.vue'
import ScraperUpdateDialog from './ScraperUpdateDialog.vue'
import type { FilterItem } from '../types/filter'
import coverManager from '../utils/CoverManager.ts'
import { assignImportedResourcesToFolder, assignImportedWithTracking } from '../services/folderCreateImportFlow'
import { useInlineFolderExpansion } from '../composables/useInlineFolderExpansion'
import { useInlineFolderMutationRefresh } from '../composables/useInlineFolderMutationRefresh'
import { useDescendantScan } from '../composables/useDescendantScan'
// Phase 16: Media groups
import MediaGroupCard from './MediaGroupCard.vue'
import GroupCreateDialog from './GroupCreateDialog.vue'
import GroupMergeConfirmDialog from './GroupMergeConfirmDialog.vue'
import GroupSplitDialog from './GroupSplitDialog.vue'
import MediaGroupDetailPanel from './MediaGroupDetailPanel.vue'
import { useMediaGroups } from '../composables/useMediaGroups'
import type { MediaGroupData } from '../types/MediaGroup'
import { normalizeMediaResourceIdentity, resolveMediaPageId, getCompatibleRolesForAddMember, getCompatibleRoles } from '../utils/mediaResourceIdentity'

// 刮削数据专有字段，不写入主存档
const SCRAPER_ONLY_KEYS = ['resourceFileName', 'resourceFolderName']

// 资源类型 -> 刮削库表名
const RESOURCE_TYPE_TO_SCRAPER_TABLE: Record<string, string> = {
  Game: 'games',
  Software: 'software',
  Image: 'manga',
  Manga: 'manga',
  SingleImage: 'singleImage',
  Video: 'video',
  Anime: 'videoFolder',
  Novel: 'novel',
  Website: 'website',
  Audio: 'audio',
  Other: 'other'
}

// 资源类型到资源类的映射（使用共享生产配置，包含完整 ResourceClassDescriptor）
const resourceClassMap = PRODUCTION_RESOURCE_CLASS_MAP as Record<string, { resourceClass: any; resourceTypeValue: string }>

export default defineComponent({
  name: 'GenericResourceView',
  components: {
    BaseView,
    MediaCard,
    DetailPanel,
    AppIcon,
    AppPageHeader,
    AdaptiveWorkspaceShell,
    LibraryPageFrame,
    ResourceLibraryCollection,
    FilterSidebar,
    AlbumPagesGrid,
    ComicViewer,
    PdfReader,
    TextReader,
    EbookReader,
    ContentView,
    ResourcesEditDialog,
    ResourceFolderEditDialog,
    ResourceFolderCard,
    ExpandableResourceFolderCard,
    FolderChildrenGrid,
    FolderTreeChildren,
    FolderBreadcrumb,
    FolderDeleteConfirmDialog,
    FolderPickerDialog,
    PathUpdateDialog,
    ScraperUpdateDialog,
    FolderVideosGrid,
    BatchAddTagDialog,
    BatchDeleteTagDialog,
    BatchDeleteConfirmDialog,
    CategoryPickerDialog,
    BookmarkImportDialog,
    // FunDropZone,  // 临时移除，避免性能问题
    FunGrid,
    // Phase 16: Media groups
    MediaGroupCard,
    MediaGroupDetailPanel,
    GroupCreateDialog,
    GroupMergeConfirmDialog,
    GroupSplitDialog,
    // Phase 19 Round 2: 推荐区
    RecommendationSection,
  },
  emits: ['filter-data-updated'],
  props: {
    pageConfig: {
      type: Object,
      required: false,
      default: null
    },
    resourceType: {
      type: String,
      required: false,
      default: null
    },
    items: {
      type: Array,
      default: () => []
    },
    folderWindowScope: {
      type: Object,
      required: false,
      default: null,
    },
  },
  setup(props, { emit }) {
    const t = (key: string) => i18n.global.t(key) as string
    const isFolderWindow = computed(() => props.folderWindowScope !== null)

    // Round 4C：个人媒体库工作区外壳（左筛选辅助区 + 主内容区；窄窗覆盖弹出/隐藏）
    const {
      leftOpen: workspaceLeftOpen,
      rightOpen: workspaceRightOpen,
      setLeftOpen: setWorkspaceLeftOpen,
      setRightOpen: setWorkspaceRightOpen,
    } = useWorkspacePanels({ leftOpen: true, rightOpen: false })

    // 页面级共享页头（pageConfig 驱动；icon 经受信注册表解析）
    const pageHeaderTitle = computed(() => props.pageConfig?.name || props.resourceType || '资源')
    const pageHeaderDescription = computed(() => props.pageConfig?.description || '')
    const pageHeaderIcon = computed(() => resolveIconKey(props.pageConfig?.icon || ''))

    // 筛选器数据本地镜像：供页面内 FilterSidebar 渲染（同时保持向上 emit 兼容 App.vue）
    const pageFilterData = ref<{ filters: any[] }>({ filters: [] })
    const pageFilterLoading = ref(true)
    const publishFilterData = (filterData: any) => {
      pageFilterData.value = filterData && Array.isArray(filterData.filters) ? filterData : { filters: [] }
      pageFilterLoading.value = false
      emit('filter-data-updated', pageFilterData.value)
    }
    // 本地 FilterSidebar → 直接调用组件 handleFilterEvent（主窗口与文件夹窗口均可用，无全局事件依赖）
    const currentInstance = getCurrentInstance()
    const dispatchFilterSelect = (payload: any) => {
      const proxy = currentInstance?.proxy as any
      if (proxy && typeof proxy.handleFilterEvent === 'function') proxy.handleFilterEvent('filter-select', payload)
    }
    const dispatchFilterExclude = (payload: any) => {
      const proxy = currentInstance?.proxy as any
      if (proxy && typeof proxy.handleFilterEvent === 'function') proxy.handleFilterEvent('filter-exclude', payload)
    }
    const dispatchFilterClear = (filterKey: string) => {
      const proxy = currentInstance?.proxy as any
      if (proxy && typeof proxy.handleFilterEvent === 'function') proxy.handleFilterEvent('filter-clear', filterKey)
    }

    // 从 pageConfig 或 resourceType prop 获取资源类型
    const resourceType = computed(() => {
      return props.pageConfig?.type || props.resourceType || 'Game'
    })
    
    // 获取资源类
    const resourceConfig = resourceClassMap[resourceType.value]
    if (!resourceConfig) {
      console.error(`未找到资源类型 ${resourceType.value} 的配置`)
      return {
        items: ref([]),
        filteredItems: ref([]),
        searchQuery: ref(''),
        sortBy: ref('name-asc'),
        scale: ref(100),
        paginatedItems: ref([]),
        emptyStateConfig: {},
        toolbarConfig: {},
        contextMenuItems: [],
        paginationConfig: {},
        isElectronEnvironment: ref(false)
      }
    }

    const ResourceClass = resourceConfig.resourceClass
    const canonicalResourceType = resourceConfig.resourceTypeValue

    // ==========================================================================
    // ==========================================================================
    // 文件夹状态（第8阶段 + 第9阶段）
    // ==========================================================================
    const folderComposable = useResourceFolders()
    // Phase 16: Media groups mode
    // Phase 16: Media groups mode。
    // Round 23D 阶段一内部第二个步骤：viewMode 扩展为 grid | list | groups 三种真实状态。
    // grid 与 list 消费同一份 paginatedItems/选择身份/分页/搜索/排序/过滤结果；groups 走原 FunGrid 与媒体组状态。
    const viewMode = ref<'grid' | 'list' | 'groups'>('grid')
    const mg = useMediaGroups()
    const showGroupCreateDialog = ref(false)
    const showGroupDetailPanel = ref(false)
    const showGroupMergeDialog = ref(false)
    const showGroupSplitDialog = ref(false)
    const showGroupAddMemberPicker = ref(false)
    const showGroupChangeMainPicker = ref(false)
    const selectedGroup = ref<MediaGroupData | null>(null)
    const mergeSourceGroups = ref<MediaGroupData[]>([])
    const mergeOffset = ref(0)
    const mergeHasMore = ref(false)
    const mergeLoading = ref(false)
    const addMemberSelected = ref('')
    const addMemberRole = ref('cover')

    const addMemberCompatibleRoles = computed(() => {
      if (!addMemberSelected.value) return []
      const [rt] = addMemberSelected.value.split('::')
      const identity = normalizeMediaResourceIdentity(rt)
      return identity ? getCompatibleRolesForAddMember(identity) : []
    })

    function onAddMemberSelect(rawType: string) {
      const roles = getCompatibleRolesForAddMember(normalizeMediaResourceIdentity(rawType) || '')
      addMemberRole.value = roles.length > 0 ? roles[0] : ''
    }

    const addMemberCanConfirm = computed(() => {
      if (!addMemberSelected.value || groupMutating.value) return false
      if (addMemberCompatibleRoles.value.length === 0) return false
      return addMemberCompatibleRoles.value.includes(addMemberRole.value)
    })
    const changeMainSelected = ref('')
    const groupMutating = ref(false)
    let groupsSubscribed = false

    // Round 23D 阶段一内部第二个步骤：复用现有 toolbar 配置增加明确的网格/列表切换入口。
    // BaseView 经 Toolbar 消费 toolbarConfig.items（而非 buttons）；此处产出可渲染的 items 数组，
    // 既保留页面既有按钮/右栏控制，又提供网格/列表与媒体组切换入口。
    interface ToolbarModeButton {
      id?: string
      type: string
      label?: string
      action?: string
      icon?: string
      buttonType?: 'primary' | 'secondary'
      placeholder?: string
    }
    const toolbarConfig = computed(() => {
      const pageToolbar = props.pageConfig?.toolbarConfig
      const baseItems = pageToolbar?.items ?? []
      const modeButtons: ToolbarModeButton[] = [
        {
          id: 'toggle-grid-list',
          type: 'button',
          icon: viewMode.value === 'list' ? 'category-center' : 'clipboard',
          label: viewMode.value === 'list' ? '网格' : '列表',
          action: 'toggleGridList',
        },
        {
          id: 'toggle-groups-mode',
          type: 'button',
          icon: viewMode.value === 'groups' ? 'clipboard' : 'category-center',
          label: viewMode.value === 'groups' ? '网格' : '媒体组',
          action: 'toggleViewMode',
        },
      ]
      if (viewMode.value === 'groups') {
        modeButtons.push({ id: 'create-group', type: 'button', icon: 'plus', label: '创建媒体组', action: 'showGroupCreateDialog' })
      }
      // 右侧控制（多选/布局/排序）：页面基础 items 已含时不再重复添加，避免重复渲染。
      const rightControls: ToolbarModeButton[] = []
      const baseItemTypes = (pageToolbar?.items ?? []).map((item: { type?: string }) => item.type)
      if (!baseItemTypes.includes('multi-select')) rightControls.push({ type: 'multi-select' })
      if (!baseItemTypes.includes('layout')) rightControls.push({ type: 'layout' })
      // 页面的真实排序选项在 pageConfig.sortOptions（顶层），并非一定在 toolbarConfig.sortOptions。
      if (props.pageConfig?.sortOptions && props.pageConfig.sortOptions.length > 0 && !baseItemTypes.includes('sort')) rightControls.push({ type: 'sort' })
      return {
        ...(pageToolbar ?? {}),
        sortOptions: props.pageConfig?.sortOptions ? props.pageConfig.sortOptions.map(o => ({ id: o.id, label: o.label })) : pageToolbar?.sortOptions,
        items: [...baseItems, ...modeButtons, ...rightControls],
      }
    })

    // Map ungrouped refs to actual items for MediaCard rendering
    const mgUngroupedItems = computed(() => {
      const ug = mg.ungrouped.value
      if (!ug || !ug.length) return []
      return ug.map(u => items.value.find((it: any) => {
        const id = it.id?.value || it.id
        const itRt = normalizeMediaResourceIdentity(it.resourceType?.value || it.resourceType)
        const uRt = normalizeMediaResourceIdentity(u.resourceType)
        return id === u.resourceId && itRt === uRt
      })).filter(Boolean)
    })

    // Round 23D 阶段一内部第二个步骤：grid/list 切换与 groups 切换互不覆盖，且都不重新加载资源集合。
    // grid <-> list 只改变当前集合表现组件；groups 仍走原 FunGrid 与媒体组状态,仅在进入 groups 时拉取媒体组。
    function toggleViewMode() {
      if (viewMode.value === 'groups') {
        viewMode.value = 'grid'
      } else {
        viewMode.value = 'groups'
        mg.fetchGroups(currentPageId.value)
        mg.fetchUngrouped(currentPageId.value)
        if (!groupsSubscribed) {
          groupsSubscribed = true
          mg.subscribe((payload) => {
            if (payload.pageId === currentPageId.value || payload.invalidateScope === 'page') {
              mg.fetchGroups(currentPageId.value)
              mg.fetchUngrouped(currentPageId.value)
            }
          })
        }
      }
    }

    // 网格 <-> 列表切换：只更新 viewMode，不调用 sqliteGetPageData/folderList，不创建第二套加载流程。
    function toggleGridList() {
      viewMode.value = viewMode.value === 'list' ? 'grid' : 'list'
    }

    const showGroupContextMenu = ref(false)
    const groupContextMenuPos = ref({ x: 0, y: 0 })

    function handleGroupContextMenu(event: MouseEvent, group: MediaGroupData) {
      event.preventDefault()
      selectedGroup.value = group
      groupContextMenuPos.value = { x: event.clientX, y: event.clientY }
      showGroupContextMenu.value = true
    }

    function handleGroupContextAction(action: string) {
      showGroupContextMenu.value = false
      if (!selectedGroup.value) return
      switch (action) {
        case 'openDetail': showGroupDetailPanel.value = true; break
        case 'addMember': handleGroupAddMember(); break
        case 'changeMain': handleGroupChangeMain(); break
        case 'merge': handleGroupMerge(); break
        case 'split': handleGroupSplit(); break
        case 'dissolve': handleGroupDissolve(); break
        case 'play': handleGroupPlay(); break
      }
    }

    const showFolderDialog = ref(false)
    const folderDialogMode = ref<'add' | 'edit'>('add')
    const editingFolder = ref<any>(null)
    const showFolderPicker = ref(false)
    // Phase 15: separate picker targets by mode
    const pickerMode = ref<'assign-resource' | 'move-resource' | 'move-folder'>('assign-resource')
    const pickerTargetResource = ref<any>(null)
    const pickerTargetFolder = ref<any>(null)
    const pickerShowRootOption = computed(() => pickerMode.value === 'move-resource' || pickerMode.value === 'move-folder')
    // Phase 15 Round B3: descendant scan via composable
    const descendantScan = useDescendantScan({
      getApi: () => (window as any).electronAPI,
      getPageId: () => currentPageId.value,
    })
    const pickerDisabledFolderIds = descendantScan.disabledFolderIds
    const pickerDescendantScanning = descendantScan.scanning
    const pickerDescendantError = descendantScan.error
    // Load descendants when picker opens in move-folder mode
    watch(showFolderPicker, (open) => {
      if (!open) {
        descendantScan.reset()
        return
      }
      if (pickerMode.value === 'move-folder' && pickerTargetFolder.value) {
        descendantScan.startScan(pickerTargetFolder.value.id)
      } else {
        pickerDisabledFolderIds.value = []
      }
    }, { immediate: false })
    const pickerTitle = computed(() => {
      if (pickerMode.value === 'move-folder') return i18n.global.t('common.folders.tree.moveFolderTitle')
      if (pickerMode.value === 'move-resource') return i18n.global.t('common.folders.tree.moveResourceTitle')
      return i18n.global.t('common.folders.tree.selectTargetFolder')
    })
    const pendingCreateParentFolderId = ref<string | null>(null)
    const showSyncTagsDialog = ref(false)
    const showFolderCoverPicker = ref(false)
    // Phase 9: pending folder context for create+import flow
    const pendingFolderContext = ref<{ folderId: string; folderTags: string[]; syncTags: boolean } | null>(null)
    // Phase 15: nested folder tree
    const folderTree = useFolderTree()
    const showDeleteConfirm = ref(false)
    const deletingFolder = ref<any>(null)
    const deletePreview = ref<any>(null)
    const deletePreviewLoading = ref(false)
    const deleteConfirming = ref(false)
    const deletePreviewError = ref<string | null>(null)

    // ==========================================================================
    // Phase 10: 原位展开文件夹 (composable)
    // ==========================================================================
    const expansion = useInlineFolderExpansion({
      getChildResourcesResult: (folderId: string) => folderComposable.getChildResourcesResult(folderId),
      getItems: () => items.value,
    })
    const {
      expandedFolderId,
      expandedChildren,
      expandedChildrenLoading,
      expandedChildrenError,
      expandedChildrenWarning,
      loadExpandedChildren,
      expandFolder,
      forceExpandFolder,
      collapseFolder,
      toggleFolder,
      reloadExpandedChildren,
      dispose: disposeExpansion,
    } = expansion

    // Phase 11: helper to resolve resource class for mixed child types
    function getResourceClassForItem(raw: any): any {
      const rt = (raw.resourceType || '').toString().toLowerCase()
      const map: Record<string, any> = {
        'game': Game, 'games': Game,
        'software': Software, 'soft': Software,
        'manga': Manga, 'image': Manga, 'images': Manga,
        'single-image': SingleImage, 'singleimage': SingleImage,
        'video': Video, 'movie': Video,
        'videofolder': VideoFolder, 'animation': VideoFolder,
        'novel': Novel,
        'website': Website,
        'audio': Audio,
        'audiofolder': AudioFolder, // Phase 17 修复：audioFolder 行必须水合成 AudioFolder 实例（此前误映射 Audio 导致分派到 playAudio）
        'other': Other,
      }
      return map[rt] || null
    }

    function handleFolderClick(folder: any) {
      if (folder.defaultOpenMode === 'window') {
        const api = (window as any).electronAPI
        if (api?.openFolderWindow) {
          api.openFolderWindow({ folderId: folder.id }).catch((err: any) => {
            console.error('[GenericResourceView] openFolderWindow failed:', err)
          })
        }
      } else {
        handleFolderRecToggle(folder.id)
      }
    }

    function handleExpandedFolderImport(folderId: string) {
      const folder = folderComposable.folders.value.find((f: any) => f.id === folderId)
      if (!folder) return
      pendingFolderContext.value = {
        folderId: folder.id,
        folderTags: folder.tags || [],
        syncTags: true,
      }
      if (isElectronEnvironment.value && (window as any).electronAPI) {
        // 第21阶段 Round 3 v4：委托给 coordinator，附带 cleanup 和不可变 folderId
        const capturedFolderId = pendingFolderContext.value?.folderId
        batchImportCoordinator.openForResourcePage({
          pageId: currentPageId.value || pageConfig.value?.id || '',
          resourceType: resourceType.value,
          existingItems: items, saveData, notify,
          targetFolderContext: pendingFolderContext.value
            ? { targetFolderId: capturedFolderId, syncFolderTags: pendingFolderContext.value.syncTags, folderTags: pendingFolderContext.value.folderTags }
            : null,
          mgPageId: currentPageId.value,
          onCleanup: () => { pendingFolderContext.value = null },
          onImported: async () => {
            await reloadCurrentView()
            if (capturedFolderId) folderTree?.refreshNode?.(capturedFolderId)
            pendingFolderContext.value = null
          },
        })
      }
    }

    // Phase 9: clear pending folder context from all exit paths
    function clearPendingFolderContext() {
      pendingFolderContext.value = null
    }

    // v10：解析本次批量导入的文件夹目标。
    // - 文件夹独立窗口（folderWindowScope）：目标固定为当前文件夹窗口作用域 folderId，
    //   不依赖 pendingFolderContext（clearPendingFolderContext 不会丢失它）。
    // - 普通分类页：使用 pendingFolderContext（显式选择的目标文件夹）。
    function resolveImportFolderTarget(): { targetFolderId?: string; syncFolderTags?: boolean; folderTags?: string[] } | null {
      if (isFolderWindow.value && props.folderWindowScope?.folderId) {
        return { targetFolderId: props.folderWindowScope.folderId, syncFolderTags: false, folderTags: [] }
      }
      const pfc = pendingFolderContext.value
      if (pfc?.folderId) {
        return { targetFolderId: pfc.folderId, syncFolderTags: pfc.syncTags, folderTags: pfc.folderTags }
      }
      return null
    }

    // 确定当前页面的文件夹查询 resourceTypes（audio 页需要查两种）
    const folderQueryTypes = computed<string[]>(() => {
      if (resourceType.value === 'Audio') return ['audio', 'audioFolder']
      return [canonicalResourceType]
    })

    // 加载文件夹
    const loadFolders = async () => {
      const pid = pageConfig.value?.id
      if (!pid) return
      const types = folderQueryTypes.value
      try {
        await folderComposable.loadFolders(pid, types)
      } catch (e: any) {
        console.error('[GenericResourceView] loadFolders failed:', e)
      }
    }

    // 子资源计数缓存
    const folderChildCounts = ref<Record<string, number>>({})

    const refreshFolderChildCounts = async () => {
      const folders = folderComposable.folders?.value || []
      for (const f of folders) {
        try {
          const count = await folderComposable.getChildCount(f.id)
          folderChildCounts.value = { ...folderChildCounts.value, [f.id]: count }
        } catch { /* ignore */ }
      }
    }

    // 文件夹对话框
    const openAddFolderDialog = (parentId?: string | null) => {
      folderDialogMode.value = 'add'
      editingFolder.value = null
      pendingCreateParentFolderId.value = parentId ?? null
      showFolderDialog.value = true
    }

    const openEditFolderDialog = (folder: any) => {
      folderDialogMode.value = 'edit'
      editingFolder.value = folder
      showFolderDialog.value = true
    }

    const closeFolderDialog = () => {
      showFolderDialog.value = false
      pendingCreateParentFolderId.value = null
    }

    const handleFolderConfirm = async (folderData: any) => {
      const pid = pageConfig.value?.id
      if (!pid) return
      const sourceOpId = crypto.randomUUID()
      folderTree.trackPendingOp(sourceOpId)
      try {
      if (folderDialogMode.value === 'add') {
        const syncTags = folderData.syncTagsToNewImports ?? true
        delete folderData.syncTagsToNewImports
        const result = await folderComposable.createFolder({
          pageId: pid,
          resourceType: canonicalResourceType,
          folder: { ...folderData, parentFolderId: pendingCreateParentFolderId.value },
        }, sourceOpId)
        if (result) {
          showFolderDialog.value = false
          await refreshFolderChildCounts()
          // v8: 创建成功后立即捕获不可变 folderId（不再异步读取可变 pendingFolderContext）
          const capturedFolderId = result.id
          const capturedFolderTags = result.tags || []
          // Phase 9: set pending folder context for auto-open import
          pendingFolderContext.value = {
            folderId: capturedFolderId,
            folderTags: capturedFolderTags,
            syncTags,
          }
          // 第21阶段 Round 3 v8：auto-trigger 委托给 coordinator
          if (isElectronEnvironment.value && window.electronAPI) {
            batchImportCoordinator.openForResourcePage({
              pageId: currentPageId.value || pageConfig.value?.id || '',
              resourceType: resourceType.value,
              existingItems: items, saveData, notify,
              targetFolderContext: { targetFolderId: capturedFolderId, syncFolderTags: syncTags, folderTags: capturedFolderTags },
              mgPageId: currentPageId.value,
              onCleanup: () => { pendingFolderContext.value = null },
              onImported: async () => {
                await reloadCurrentView()
                if (capturedFolderId) folderTree?.refreshNode?.(capturedFolderId)
                pendingFolderContext.value = null
              },
            })
          }
        }
      } else {
        if (editingFolder.value?.id) {
          // Strip immutable fields from folderUpdate (parentFolderId, cover, etc.)
          const { coverMode, coverResourceId, cachedCoverPath, hasStagingCover, syncTagsToNewImports, parentFolderId, ...updatableFields } = folderData
          const result = await folderComposable.updateFolder(editingFolder.value.id, updatableFields, sourceOpId)
          if (result) {
            if (hasStagingCover && coverMode) {
              const finalResult = await coverManager.finalizeFolderCover({
                folderId: editingFolder.value.id,
                coverMode,
                coverResourceId,
              })
              if (!finalResult.ok) {
                notify.toast('warning', '封面设置失败', '文件夹信息已保存，封面设置失败：' + (finalResult.message || '未知错误'))
              }
            }
            showFolderDialog.value = false
          }
        }
      }
      } finally {
        folderTree.clearPendingOp(sourceOpId)
      }
    }

    // Phase 15: 文件夹选择器
    const openFolderPickerForResource = (resource: any) => {
      pickerMode.value = 'assign-resource'
      pickerTargetResource.value = resource
      pickerTargetFolder.value = null
      showFolderPicker.value = true
    }
    const openFolderPickerForMoveResource = (resource: any) => {
      pickerMode.value = 'move-resource'
      pickerTargetResource.value = resource
      pickerTargetFolder.value = null
      showFolderPicker.value = true
    }
    const openFolderPickerForMoveFolder = (folder: any) => {
      pickerMode.value = 'move-folder'
      pickerTargetFolder.value = folder
      pickerTargetResource.value = null
      showFolderPicker.value = true
    }
    const closeFolderPicker = () => {
      showFolderPicker.value = false
      pickerTargetResource.value = null
      pickerTargetFolder.value = null
    }
    const handlePickerSelect = async (selectedFolderId: string | null) => {
      if (pickerMode.value === 'move-folder' && pickerTargetFolder.value) {
        const folder = pickerTargetFolder.value
        const oldParent = folder.parentFolderId ?? null
        const sourceOpId = crypto.randomUUID()
        folderTree.trackPendingOp(sourceOpId)
        try {
          const api = (window as any).electronAPI
          const result = await api.folderMove({
            folderId: folder.id,
            targetParentFolderId: selectedFolderId,
            expectedOldParentFolderId: oldParent,
            sourceOpId,
          })
          if (result.ok) {
            closeFolderPicker()
            await loadFolders()
            if (oldParent) folderTree.invalidateNode(oldParent)
            if (selectedFolderId) folderTree.invalidateNode(selectedFolderId)
            refreshFolderChildCounts()
          } else {
            notify.toast('error', '移动失败', result.message || '移动文件夹失败')
          }
        } catch (e: any) {
          notify.toast('error', '移动失败', e?.message || '未知错误')
        } finally {
          folderTree.clearPendingOp(sourceOpId)
        }
        return
      }
      // Resource modes
      const r = pickerTargetResource.value
      if (!r) return
      if (pickerMode.value === 'move-resource') {
        await handleMoveResource(r, selectedFolderId)
      } else {
        // assign-resource
        if (selectedFolderId) {
          const sourceOpId = crypto.randomUUID()
          folderTree.trackPendingOp(sourceOpId)
          try {
            const api = (window as any).electronAPI
            const rt = r.resourceType || (r.jsonData?.resourceType) || 'other'
            await api.folderAssign({ resourceId: r.id, resourceType: rt, folderId: selectedFolderId, sourceOpId })
          } catch { /* ignore */ }
          finally {
            folderTree.clearPendingOp(sourceOpId)
          }
        }
      }
      closeFolderPicker()
    }

    // 资源类型到页面配置 ID 的映射
    const resourceTypeToPageIdMap: Record<string, string> = {
      Game: 'games',
      Software: 'software',
      Image: 'images',
      Manga: 'images',
      SingleImage: 'single-image',
      Video: 'videos',
      Anime: 'anime-series',
      Novel: 'novels',
      Website: 'websites',
      Audio: 'audio',
      Other: 'other'
    }

    // 获取页面配置（从 JSON 配置加载器）
    const pageConfig = computed(() => {
      const pageId = resourceTypeToPageIdMap[resourceType.value]
      if (!pageId) {
        console.error(`未找到资源类型 ${resourceType.value} 对应的页面配置 ID`)
        return undefined
      }
      const config = pageConfigLoader.getPageConfig(pageId)
      if (!config) {
        console.error(`未找到页面配置 ID ${pageId} 的配置`)
      }
      return config
    })

    // Phase 15: reactive pageId for tree and picker
    const currentPageId = computed(() => pageConfig.value?.id || '')
    // Keep folderTree pageId in sync
    watch(currentPageId, (pid) => { if (pid) folderTree.setPageId(pid) }, { immediate: true })

    // Phase 19 Round 2 v4: 统一文件夹推荐状态（必须在 currentPageId 定义之后）
    const recFolder = useFolderRecommendation({ folderTree, currentPageId })
    const { activeRecommendationFolderId, setActiveRecFolder, handleFolderRecToggle, resetActiveRecFolder } = recFolder

    // 获取对话框配置
    const dialogConfig = computed(() => {
      return pageConfig.value?.dialogConfig || {
        addTitle: '添加资源',
        editTitle: '编辑资源',
        addButtonText: '添加',
        editButtonText: '保存修改'
      }
    })

    // 当前资源类型是否使用 launchExecutable（游戏、软件等可执行程序），用于运行状态与时长追踪
    const supportsRunningTracking = computed(() =>
      ResourceClass?.actionConfig?.handlerName === 'launchExecutable'
    )

    // 响应式数据
    const items = ref<any[]>([])
    const isElectronEnvironment = ref(!!(typeof window !== 'undefined' && (window as any).electronAPI))
    const searchQuery = ref('')
    const sortBy = ref('name-asc')
    
    // 多选模式相关
    const isMultiSelectMode = ref(false)
    const selectedItems = ref<Set<string>>(new Set())
    
    // 数据加载状态（Round 22C6：资源集合加载状态域唯一实现位于 useResourceCollection；
    // items 写入唯一位于新 composable，此处仅保留别名供既有深链 watcher 读取）
    const collection = useResourceCollection<BaseResources>({
      items,
      api: window.electronAPI ?? undefined,
      isElectronEnvironment: isElectronEnvironment.value,
      normalHydrator: (row: unknown, index: number): BaseResources | null => {
        const rowClass = getResourceClassForItem(row)
        if (!rowClass) return null
        try {
          return rowClass.fromJSON(row)
        } catch (e) {
          console.error(`[GenericResourceView] fromJSON 第 ${index} 条失败（不输出原始记录）`, e)
          throw e
        }
      },
      scopedHydrator: (row: unknown, index: number): BaseResources | null => {
        try {
          const resourceClass = getResourceClassForItem(row)
          if (!resourceClass?.fromJSON) return null
          return resourceClass.fromJSON(row)
        } catch (e) {
          console.error(`[GenericResourceView] scoped fromJSON 第 ${index} 条失败（不输出原始记录）`, e)
          return null
        }
      },
      onNormalCommitted: () => {
        if (filterComposable.extractAllFilters) {
          filterComposable.extractAllFilters()
          setTimeout(() => {
            publishFilterData(filterComposable.getFilterData())
          }, 100)
        }
      },
      onScopedCommitted: (committedItems: readonly BaseResources[]) => {
        scopedSaver.initSnapshots(committedItems)
      },
    })
    const isLoadingData = collection.isLoadingData
    const hasLoadedData = collection.hasLoadedData
    
    // 第21阶段 Round 3：批量导入由 App.vue 的 coordinator 统一管理
    const batchImportCoordinator = useBatchImportCoordinator()

    // 书签导入对话框相关
    const showBookmarkImportDialog = ref(false)
    const bookmarkImportDialogRef = ref<any>(null)

    // 批量增加tag对话框相关
    const showBatchAddTagDialog = ref(false)

    // 批量删除tag对话框相关
    const showBatchDeleteTagDialog = ref(false)

    // 批量删除确认对话框相关
    const showBatchDeleteConfirmDialog = ref(false)

    const { getVideoDuration } = useVideoDuration()
    const { getAudioDuration } = useAudioDuration()
    // 音频时长 single-flight（第22阶段）：probeKey → in-flight Promise。
    // 防止 mounted 批次与 items.length watcher 批次对同一音频并发发起重复 IPC 探测；
    // 新批次遇到旧批次发起的在途探测时复用同一 Promise（不重复探测），
    // settle 后经门禁由当前有效批次提交；条目在 Promise settle 后立即移除（最终正确释放）。
    const audioDurationInFlight = new Map<string, Promise<number>>()

    // 第22阶段｜页面富集任务卸载失效与陈旧整页保存阻断：
    // 六类页面富集作业（checkFileExistence / calculateResourceSizes /
    // calculateMangaPagesCounts / calculateAnimeVideoCounts /
    // refreshUnknownVideoDurations / refreshUnknownAudioDurations）的统一生命周期门禁。
    // onMounted 与 items.length watcher 都不再直接启动作业，只经由 runEnrichmentBatch：
    // 每次调度递增 generation（最新批次胜出），onBeforeUnmount 调 dispose 作废全部在途批次。
    const enrichment = useResourceEnrichment({ getItems: () => items.value })

    // 音频 single-flight 在途探测键的只读观察口（诊断/测试用；不暴露 Promise 本体）
    const audioDurationInFlightKeys = (): string[] => Array.from(audioDurationInFlight.keys())

    // 番剧页面：文件夹视频列表、播放、缩略图（用于替换视频页时展示集数列表）
    const videoFolderComposable = useVideoFolder(pageConfig.value?.id || '')
    const videoPlaybackComposable = useVideoPlayback()
    const videoThumbnailComposable = useVideoThumbnail()
    
    /**
     * 从文件路径提取资源名称
     */
    const extractNameFromPath = (filePath: string): string => {
      if (!filePath) return '未知资源'
      const fileName = filePath.split(/[\\/]/).pop() || ''
      const nameWithoutExt = fileName.replace(/\.[^/.]+$/, '')
      
      let cleanName = nameWithoutExt
        .replace(/[-_\s]+/g, ' ')
        .trim()
      
      if (!cleanName) {
        cleanName = nameWithoutExt
      }
      
      return cleanName.charAt(0).toUpperCase() + cleanName.slice(1)
    }
    
    /**
     * 处理拖拽文件
     */
    const handleFileDrop = async (files: File[]) => {
      try {
        
        if (files.length === 0) {
          notify.toast('error', '拖拽失败', '请拖拽文件到此处')
          return
        }
        
        let addedCount = 0
        let failedCount = 0
        let typeMismatchCount = 0
        
        for (const file of files) {
          const filePath = (file as any).path || file.name
            const fileName = file.name.toLowerCase()
            
            // 获取文件扩展名
            const fileExt = fileName.includes('.') 
              ? '.' + fileName.split('.').pop() 
              : ''
            
            // 检测是否为文件夹
            const isFolder = (() => {
              // 方法1: 检查 webkitGetAsEntry
              const entry = typeof (file as any).webkitGetAsEntry === 'function'
                ? (file as any).webkitGetAsEntry()
                : null
              if (entry && entry.isDirectory) {
                return true
              }
              
              // 方法2: 检查文件类型和扩展名
              // 文件夹通常没有文件类型，且没有扩展名（或扩展名不在常见文件扩展名列表中）
              const hasExtension = /\.\w+$/.test(fileName)
              const isLikelyDirectory = (!file.type || file.type === '') && !hasExtension
              
              return isLikelyDirectory
            })()
            
            
            // 检查是否已存在相同路径
            const existingItem = items.value.find((item: any) => {
              const itemPath = BaseResources.extractPrimitiveValue(
                item.resourcePath?.value || item.resourcePath
              )
              return itemPath === filePath
            })
            
            if (existingItem) {
              failedCount++
              continue
            }
            
            // 根据页面配置的 resourceTypes 自动匹配资源类型
            const pageResourceTypes = props.pageConfig?.resourceTypes || [resourceType.value]
            
            let matchedResourceType: string | null = null
            let MatchedResourceClass: any = null
            
            // 遍历页面支持的资源类型，找到第一个匹配的
            for (const resType of pageResourceTypes) {
              const config = resourceClassMap[resType]
              if (!config) {
                console.warn(`[GenericResourceView] 未找到资源类型配置: ${resType}`)
                continue
              }
              
              const ResourceClassToCheck = config.resourceClass
              const acceptedExtensions = ResourceClassToCheck.acceptedExtensions || []
              
              
              // 检查是否接受所有文件类型
              if (acceptedExtensions.includes('*')) {
                matchedResourceType = resType
                MatchedResourceClass = ResourceClassToCheck
                break
              }
              
              // 如果是文件夹，检查是否接受文件夹
              if (isFolder && acceptedExtensions.includes('<folder>')) {
                matchedResourceType = resType
                MatchedResourceClass = ResourceClassToCheck
                break
              }
              
              // 检查文件扩展名是否匹配（非文件夹情况）
              if (!isFolder && acceptedExtensions.some((ext: string) => ext.toLowerCase() === fileExt)) {
                matchedResourceType = resType
                MatchedResourceClass = ResourceClassToCheck
                break
              }
            }
            
            // 如果没有匹配的资源类型
            if (!matchedResourceType || !MatchedResourceClass) {
              console.warn('[GenericResourceView] 文件不匹配页面的资源类型配置')
              typeMismatchCount++
              continue
            }
            
            // 创建匹配到的资源类型
            const resourceData: any = {
              id: `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
              resourceType: matchedResourceType === 'Anime' ? 'videoFolder' : (matchedResourceType === 'Video' ? 'video' : matchedResourceType.toLowerCase()),
              name: extractNameFromPath(file.name),
              description: '',
              tags: [],
              resourcePath: filePath,
              coverPath: '',
              folderSize: 0,
              playTime: 0,
              playCount: 0,
              visitedSessions: [],
              addedDate: new Date().toISOString(),
              fileExists: true
            }
            
            // 自动扫描图片并设置封面（仅针对图片/漫画类型）
            if ((matchedResourceType === 'Image' || matchedResourceType === 'Manga') && isElectronEnvironment.value && window.electronAPI) {
              
              // 检查是否为压缩包
              const isArchive = /\.(zip|rar|7z|cbz)$/i.test(filePath.toLowerCase())
              
              try {
                if (isArchive && window.electronAPI.listImageFilesInArchive) {
                  const resp = await window.electronAPI.listImageFilesInArchive(filePath)
                  if (resp.success && resp.files && resp.files.length > 0) {
                    // 优先查找名为 cover 的图片
                    const coverImage = resp.files.find((file: string) => {
                      const fileName = file.toLowerCase()
                      return fileName.includes('cover') || fileName.includes('front') || fileName.includes('thumb')
                    })
                    const targetImage = coverImage || resp.files[0]
                    const coverPath = `archive://${encodeURIComponent(filePath)}!/${targetImage}`
                    resourceData.coverPath = coverPath
                  }
                } else if (window.electronAPI.listImageFiles) {
                  const resp = await window.electronAPI.listImageFiles(filePath)
                  if (resp.success && resp.files && resp.files.length > 0) {
                    // 优先查找名为 cover 的图片
                    const coverImage = resp.files.find((file: string) => {
                      const fileName = file.toLowerCase()
                      return fileName.includes('cover') || fileName.includes('front') || fileName.includes('thumb')
                    })
                    const targetImage = coverImage || resp.files[0]
                    resourceData.coverPath = targetImage
                  }
                }
              } catch (error) {
                console.warn('[GenericResourceView] 扫描图片失败:', error)
                // 扫描失败不影响添加，继续使用空封面
              }
              
            }
            
            // 获取文件大小（失败则抛出，不静默吞错）
            if (isElectronEnvironment.value && window.electronAPI) {
              if (window.electronAPI.getFileStats) {
                const result = await window.electronAPI.getFileStats(filePath)
                if (result.success && result.size) {
                  resourceData.folderSize = result.size
                }
              } else if (window.electronAPI.getFolderSize) {
                const result = await window.electronAPI.getFolderSize(filePath)
                if (result.success) {
                  resourceData.folderSize = result.size
                }
              }
            }
            
            // 使用匹配到的资源类创建实例
            const resource = MatchedResourceClass.fromJSON(resourceData)
            
            // 添加到列表
          items.value.push(resource)
          addedCount++
        }
        
        if (addedCount > 0) {
          await saveData()
          notify.toast(
            'success',
            '添加成功',
            `成功添加 ${addedCount} 个资源${failedCount > 0 ? `，${failedCount} 个失败` : ''}${typeMismatchCount > 0 ? `，${typeMismatchCount} 个类型不匹配` : ''}`
          )
        } else if (typeMismatchCount > 0) {
          notify.toast(
            'error',
            '资源类型不匹配',
            `${typeMismatchCount} 个文件的类型不匹配当前页面的配置`
          )
        } else if (failedCount > 0) {
          notify.toast(
            'error',
            '添加失败',
            `${failedCount} 个文件添加失败（可能已存在）`
          )
        }
      } catch (error: any) {
        console.error('[GenericResourceView] 处理拖拽失败:', error)
        notify.toast('error', '处理失败', `处理拖拽文件失败: ${error.message}`)
        throw error
      }
    }
    
    /**
     * 处理拖拽错误
     */
    const handleDropError = (error: { type: 'size' | 'count' | 'type', message: string }) => {
      const title = error.type === 'size' ? '文件过大' : 
                    error.type === 'count' ? '文件数量超限' : 
                    '文件类型不支持'
      notify.toast('error', title, error.message)
    }
    
    // 使用拖拽 composable（直接使用，避免 FunDropZone 组件的性能问题）
    const { isDragOver, handleDragOver, handleDragEnter, handleDragLeave, handleDrop: handleDragDrop } = useDragAndDrop({
      acceptedExtensions: [],
      enabled: true,
      onDrop: handleFileDrop
    })
    
    /**
     * 保存页面数据到文件
     */
    // Phase 11: scoped resource saver with serialized per-resource saves
    const scopedSaver = createScopedResourceSaver({
      getSaveData: (item: any) => (item as any).getSaveData(),
      saveResource: async (resourceType: string, data: any) => {
        return window.electronAPI.sqliteSaveResource(resourceType, data)
      },
      extractId: (item: any) => {
        const id = BaseResources.extractPrimitiveValue(item.id?.value ?? item.id)
        return id ? String(id) : null
      },
      extractResourceType: (item: any) => {
        return BaseResources.extractPrimitiveValue(
          item.resourceType?.value || item.resourceType
        ) || resourceType.value
      },
    })

    const saveData = isFolderWindow.value
      ? async () => { await scopedSaver.saveDirtyResources(items.value) }
      : async () => {
      const pageId = pageConfig.value?.id
      if (!pageId) {
        throw new Error('无法保存数据：pageId 不存在')
      }

      if (!isElectronEnvironment.value || !window.electronAPI || !window.electronAPI.sqliteSavePageResources) {
        throw new Error('不在 Electron 环境或数据库 API 不可用，无法保存')
      }
      const saveableData = items.value.map(item => (item as any).getSaveData())
      saveableData.forEach((item, index) => {
      })
      const result = await window.electronAPI.sqliteSavePageResources(pageId, saveableData)
      if (!result || !result.ok) {
        throw new Error((result && result.message) ? result.message : '保存页面数据到数据库失败')
      }
      return true
    }

    // 第21阶段 Round 3 v3：注册当前页面 import context（全局入口通过 pageId 查找）
    const _pageIdForContext = pageConfig.value?.id || currentPageId.value || ''
    const unregisterImportContext = batchImportCoordinator.registerPageContext(_pageIdForContext, {
      pageId: _pageIdForContext,
      resourceType: resourceType.value,
      existingItems: items,
      saveData,
      notify,
      // v10：文件夹独立窗口模式，注册上下文必须携带 folderWindowScope.folderId 作为导入目标。
      // 该值不依赖 pendingFolderContext（clearPendingFolderContext 不会丢失它）。
      targetFolderContext: isFolderWindow.value && props.folderWindowScope
        ? { targetFolderId: props.folderWindowScope.folderId, syncFolderTags: false, folderTags: [] }
        : null,
      onImported: async (_summary: BatchImportSummary) => {
        await reloadCurrentView()
        pendingFolderContext.value = null
      },
      onCleanup: () => {
        pendingFolderContext.value = null
      },
    })

    // 文件夹操作 composable（第8阶段）：统一管理 parentFolderId 状态更新
    const folderActions = useResourceFolderActions({
      folderComposable,
      items,
      folderChildCounts,
      saveData,
      refreshFolderChildCounts,
      canonicalResourceType,
      folderPickerTargetResource: pickerTargetResource,
      showFolderPicker,
      trackPendingOp: (id: string) => folderTree.trackPendingOp(id),
      clearPendingOp: (id: string) => folderTree.clearPendingOp(id),
    })
    const { setResourceParentFolderId, handleDeleteFolder, handleFolderPickerSelect, handleUnassignResource, handleMoveResource } = folderActions

    // Phase 10: 归属操作包装 (composable)
    // Complete actions (from useResourceFolderActions) own: API + parentFolderId + counts + save.
    // The mutation-refresh composable only adds collapse-before-delete and reload-after-success.
    const mutationRefresh = useInlineFolderMutationRefresh({
      getExpandedFolderId: () => expandedFolderId.value,
      collapseFolder,
      reloadExpandedChildren,
      deleteFolder: handleDeleteFolder,
      unassignResource: handleUnassignResource,
      moveResource: handleMoveResource,
      refreshFolderChildCounts,
    })
    const {
      deleteFolderAndCollapse,
      unassignResourceAndRefresh,
      moveResourceAndRefresh,
      refreshAfterImport,
    } = mutationRefresh

    // FolderPicker select → moveResourceAndRefresh with the current picker target.
    const handleFolderPickerSelectAndRefresh = async (selectedFolderId: string) => {
      const r = pickerTargetResource.value
      if (!r) return
      await moveResourceAndRefresh(r, selectedFolderId)
    }

    // 游戏截图功能（仅 Game 类型且 Electron 环境）
    const gameScreenshotComposable =
      resourceType.value === 'Game' && isElectronEnvironment.value
        ? useGameScreenshot(
            isElectronEnvironment,
            () => gameRunningStore.getRunningGamesMap(),
            async (result: { gameId?: string; filepath: string }) => {
              if (!result?.gameId || !result?.filepath) return
              const item = items.value.find((i: any) => (i.id?.value || i.id) === result.gameId)
              if (!item) return
              // 当封面为空（未设置、已清除或仅空白）时，将本次截图设为封面
              const currentCover = item.coverPath?.value ?? item.coverPath ?? (item as any).image
              const isCoverEmpty = currentCover == null || String(currentCover).trim() === ''
              if (!isCoverEmpty) return
              if (item.coverPath && typeof item.coverPath === 'object' && 'value' in item.coverPath) {
                item.coverPath.value = result.filepath
              } else {
                (item as any).coverPath = result.filepath
              }
              await saveData()
              const name = item.name?.value ?? item.name
              notify.toast('success', '封面已更新', `已自动将截图设置为 "${name}" 的封面图`)
            }
          )
        : null

    // PLAN-030：漫画查看器会话状态（currentAlbum/pages/currentPageIndex/isOpen）
    // 由 useComicViewerSession 唯一拥有；GRV 不再定义这四个 ref。
    
    // 详情页图片预览相关状态（用于 Image/Manga 资源类型）
    const detailPages = ref<string[]>([])

    // Round 22C8：详情打开状态与当前选中资源唯一所有者（同步基础状态控制器）。
    // onOpened 为右栏单向桥接：show 状态提交完成后显式打开 workspace right；
    // controller.close 本身绝不关闭右栏（右栏关闭只由 toggle/ESC/遮罩入口负责）。
    const detailPanel = useDetailPanelState<unknown>({
      onOpened: () => {
        // Round 5B-Fix 2：开启详情 → 打开工作区右侧面板（详情已接入 #right slot）
        setWorkspaceRightOpen(true)
      },
    })

    // 兼容适配（完全复刻 ImageView.vue）：showDetailModal 只为 useImageCache 保留，
    // 是 controller 打开 Ref 的只读 computed，不复制第二份 boolean，不做 watcher 镜像
    const showDetailModal = computed(() => detailPanel.showDetailDialog.value)
    
    // 使用详情页图片分页 composable（完全复刻 ImageView.vue）
    const imagePagesComposable = useImagePages({
      pages: detailPages,
      defaultPageSize: 50
    })

    // Round 22C9：详情预览请求边界（useResourceViewers 唯一 loader）。
    // selectedItem/isOpen 读自 C8 controller；Electron API、设置读取、分页、
    // 截图路径解析与 folderVideos 扫描均为注入回调；detailPages 的写入唯一位于
    // loader（GRV 只读消费 detailPages 与分页结果，不保留第二套 generation 或
    // 晚到提交链）。旧 GRV 详情预览 watcher 已整体删除。
    const previewLoader = useResourceViewers({
      selectedItem: detailPanel.selectedItem,
      isOpen: detailPanel.isOpen,
      resourceType: () => resourceType.value,
      items,
      detailPages,
      electronApi: window.electronAPI ?? undefined,
      isElectronEnvironment: () => isElectronEnvironment.value,
      loadImageSettings: imagePagesComposable.loadImageSettings,
      resetPagination: imagePagesComposable.resetPagination,
      updateTotalPages: imagePagesComposable.updateTotalPages,
      getGameScreenshotFolderPath,
      getFolderVideos: videoFolderComposable.getFolderVideos,
    })

    // PLAN-030：漫画查看器会话（唯一所有者）。isDetailOpen 读自 C8 controller；
    // onViewActivity 为详情预览 handoff 后的浏览 activity/save 回调（非致命：
    // 失败不破坏已确认的查看器会话；资源字段写入只命中 items 中同一权威身份）。
    const comicViewerSession = useComicViewerSession({
      electronApi: window.electronAPI ?? undefined,
      isElectronEnvironment: () => isElectronEnvironment.value,
      isDetailOpen: () => detailPanel.showDetailDialog.value,
      onViewActivity: async (album: unknown) => {
        // PLAN-031：按完整权威身份（`${resourceType}:${id}`）匹配，避免同 id 不同资源类型写错对象
        const albumKey = resourceIdentityKey(album)
        if (albumKey === null) return
        const item = items.value.find((i) => resourceIdentityKey(i) === albumKey)
        if (item) {
          const now = new Date().toISOString()
          if (item.visitedSessions != null && typeof item.visitedSessions === 'object' && 'value' in item.visitedSessions) {
            const sessions = Array.isArray(item.visitedSessions.value) ? item.visitedSessions.value : []
            item.visitedSessions.value = [...sessions, now]
          } else if (Array.isArray(item.visitedSessions)) {
            item.visitedSessions = [...item.visitedSessions, now]
          } else {
            item.visitedSessions = [now]
          }
          await saveData()
        }
      },
    })

    // 小说阅读器相关状态（用于 Novel 资源类型）
    const currentReadingNovel = ref<any>(null)
    const showNovelReader = ref(false)
    const showEbookReaderV2 = ref(false)
    const ebookReaderV2FilePath = ref<string>('')

    // Round 4：TextReader 只接收 resourceRef（不接收 resolvedPath；主进程独立解析）
    const novelReaderResourceRef = computed(() => {
      const novel = currentReadingNovel.value
      if (!novel) return null
      const id = BaseResources.extractPrimitiveValue(novel.id?.value ?? novel.id)
      if (id === undefined || id === null || id === '') return null
      return { resourceType: 'novel', resourceId: String(id) }
    })

    // 检查 Electron 环境
    isElectronEnvironment.value = !!(window as any).electronAPI

    // 获取排序选项
    const sortOptions = pageConfig.value?.sortOptions || []

    // 游戏运行状态管理（使用 store）
    const gameRunningStore = useGameRunningStore()
    
    // 存储游戏启动时的初始 playTime（Map<resourceId, initialPlayTime>）
    const gameInitialPlayTimes = ref<Map<string, number>>(new Map())
    
    // 定时器引用（用于定期更新总时长）
    let playtimeUpdateTimer: ReturnType<typeof setInterval> | null = null
    // 进程结束事件订阅的精确退订句柄（onBeforeUnmount 时调用，幂等）
    let gameProcessEndedUnsubscribe: (() => void) | null = null
    
    // 强制结束程序确认对话框状态
    const showTerminateConfirmDialog = ref(false)
    const showScraperDialog = ref(false)
    const scraperMatches = ref<any[]>([])
    const scraperCurrentItem = ref<any>(null)
    const resourceToTerminate = ref<any>(null)

    // 检查资源是否正在运行（凡使用 launchExecutable 的资源都会登记到 store，按 id 查询即可）
    const isResourceRunning = (resource: any): boolean => {
      const resourceId = resource.id?.value || resource.id
      if (!resourceId) return false
      return gameRunningStore.isGameRunning(resourceId)
    }

    // 创建用于筛选的“运行中”函数（游戏/软件等可执行程序共用同一 store）
    const isGameRunningForFilter = (item: any) => {
      return gameRunningStore.isGameRunning(item.id?.value || item.id)
    }

    // 多选模式相关方法
    const toggleMultiSelectMode = () => {
      isMultiSelectMode.value = !isMultiSelectMode.value
      if (!isMultiSelectMode.value) {
        selectedItems.value.clear()
      }
    }
    
    const isItemSelected = (item: any): boolean => {
      const itemId = item.id?.value || item.id
      return selectedItems.value.has(itemId)
    }
    
    const toggleSelectItem = (item: any) => {
      const itemId = item.id?.value || item.id
      if (selectedItems.value.has(itemId)) {
        selectedItems.value.delete(itemId)
      } else {
        selectedItems.value.add(itemId)
      }
    }

    const handleBatchAddTag = () => {
      if (selectedItems.value.size === 0) {
        notify.toast('warning', '批量增加tag', '请先选择要操作的项目')
        return
      }
      showBatchAddTagDialog.value = true
    }

    const closeBatchAddTagDialog = () => {
      showBatchAddTagDialog.value = false
    }

    const handleBatchAddTagConfirm = async (tags: string[]) => {
      if (tags.length === 0) {
        notify.toast('warning', '批量增加tag', '请至少输入一个标签')
        return
      }

      let successCount = 0
      let failCount = 0

      for (const itemId of selectedItems.value) {
        const item = items.value.find((i: any) => (i.id?.value || i.id) === itemId)
        if (item) {
          try {
            const currentTags = BaseResources.extractPrimitiveValue(item.tags?.value ?? item.tags) || []
            const newTags = [...new Set([...currentTags, ...tags])]
            
            if (item.tags && typeof item.tags === 'object' && 'value' in item.tags) {
              item.tags.value = newTags
            } else {
              item.tags = newTags
            }
            successCount++
          } catch (error) {
            console.error(`[GenericResourceView] 批量增加tag失败: ${itemId}`, error)
            failCount++
          }
        }
      }

      if (successCount > 0) {
        await saveData()
        notify.toast('success', '批量增加tag', `成功为 ${successCount} 个项目添加标签${failCount > 0 ? `，${failCount} 个失败` : ''}`)
      } else {
        notify.toast('error', '批量增加tag', '添加失败')
      }

      closeBatchAddTagDialog()
    }

    const handleBatchDeleteTag = () => {
      if (selectedItems.value.size === 0) {
        notify.toast('warning', '批量删除tag', '请先选择要操作的项目')
        return
      }
      showBatchDeleteTagDialog.value = true
    }

    const closeBatchDeleteTagDialog = () => {
      showBatchDeleteTagDialog.value = false
    }

    const handleBatchDeleteTagConfirm = async (tags: string[]) => {
      if (tags.length === 0) {
        notify.toast('warning', '批量删除tag', '请至少输入一个标签')
        return
      }

      let successCount = 0
      let failCount = 0

      for (const itemId of selectedItems.value) {
        const item = items.value.find((i: any) => (i.id?.value || i.id) === itemId)
        if (item) {
          try {
            const currentTags = BaseResources.extractPrimitiveValue(item.tags?.value ?? item.tags) || []
            const newTags = currentTags.filter((tag: string) => !tags.includes(tag))
            
            if (item.tags && typeof item.tags === 'object' && 'value' in item.tags) {
              item.tags.value = newTags
            } else {
              item.tags = newTags
            }
            successCount++
          } catch (error) {
            console.error(`[GenericResourceView] 批量删除tag失败: ${itemId}`, error)
            failCount++
          }
        }
      }

      if (successCount > 0) {
        await saveData()
        notify.toast('success', '批量删除tag', `成功从 ${successCount} 个项目删除标签${failCount > 0 ? `，${failCount} 个失败` : ''}`)
      } else {
        notify.toast('error', '批量删除tag', '删除失败')
      }

      closeBatchDeleteTagDialog()
    }

    const handleBatchDelete = () => {
      if (selectedItems.value.size === 0) {
        notify.toast('warning', '批量删除文件', '请先选择要操作的项目')
        return
      }
      showBatchDeleteConfirmDialog.value = true
    }

    const closeBatchDeleteConfirmDialog = () => {
      showBatchDeleteConfirmDialog.value = false
    }

    const handleBatchDeleteConfirm = async () => {
      const deleteCount = selectedItems.value.size

      try {
        for (const itemId of selectedItems.value) {
          const index = items.value.findIndex((i: any) => (i.id?.value || i.id) === itemId)
          if (index > -1) {
            items.value.splice(index, 1)
          }
        }

        await saveData()
        notify.toast('success', '批量删除文件', `成功删除 ${deleteCount} 个项目`)

        selectedItems.value.clear()
        isMultiSelectMode.value = false
      } catch (error) {
        console.error('[GenericResourceView] 批量删除文件失败:', error)
        notify.toast('error', '批量删除文件', '删除失败')
      }

      closeBatchDeleteConfirmDialog()
    }

    const contextMenuItems = computed(() => {
      if (isMultiSelectMode.value) {
        return [
          { key: 'batchAddTag', icon: 'tag', label: '批量增加tag' },
          { key: 'batchDeleteTag', icon: 'tag', label: '批量删除tag' },
          { key: 'batchAddCategory', icon: 'category-center', label: i18n.global.t('categories.contextMenu.batchAdd') },
          { key: 'batchRemoveCategory', icon: 'category-center', label: i18n.global.t('categories.contextMenu.batchRemove') },
          { key: 'batchDelete', icon: 'trash', label: '批量删除文件' }
        ]
      } else {
        return [
          ...(ResourceClass.contextMenuItems || []),
          { key: 'scraper', icon: 'import', label: '刮削' },
          { key: 'manageCategories', icon: 'category-center', label: i18n.global.t('categories.contextMenu.manage') },
          { key: 'assignToFolder', icon: 'folder', label: '加入文件夹' },
          { key: 'unassignFromFolder', icon: 'unlock', label: '解除文件夹归属' },
        ]
      }
    })

    // 包装 context menu click handler，先处理文件夹操作
    const handleContextMenuClickWrapper = (payload: any) => {
      const menuItem = payload?.item
      const selectedResource = payload?.selectedItem
      if (menuItem && selectedResource) {
        const key = menuItem.key
        if (key === 'assignToFolder') {
          openFolderPickerForResource(selectedResource)
          return
        }
        if (key === 'moveToFolder') {
          openFolderPickerForMoveResource(selectedResource)
          return
        }
        if (key === 'unassignFromFolder') {
          unassignResourceAndRefresh(selectedResource)
          return
        }
        if (key === 'editFolderAction') {
          openEditFolderDialog(selectedResource)
          return
        }
        if (key === 'edit-cover') {
          openEditFolderDialog(selectedResource)
          return
        }
        if (key === 'createSubfolder') {
          openAddFolderDialog(selectedResource.id)
          return
        }
        if (key === 'moveFolderAction') {
          openFolderPickerForMoveFolder(selectedResource)
          return
        }
        if (key === 'openFolderInWindow') {
          const api = (window as any).electronAPI
          if (api?.openFolderWindow) {
            api.openFolderWindow({ folderId: selectedResource.id }).catch((err: any) => {
              console.error('[GenericResourceView] openFolderWindow failed:', err)
            })
          }
          return
        }
        if (key === 'expandFolderInline') {
          forceExpandFolder(selectedResource.id)
          return
        }
        if (key === 'deleteFolderAction') {
          handleDeleteWithPreview(selectedResource)
          return
        }
      }
      // 委托给原有 handler
      resourcePage.handleContextMenuClick(payload)
    }


    // 使用通用筛选 composable（传入页面配置 ID 和额外数据）
    const filterComposable = useResourceFilter(
      items,
      searchQuery,
      sortBy,
      pageConfig.value?.id || '',
      { isGameRunning: isGameRunningForFilter },
      // Phase 12: 语言切换重建筛选器后，把新数据推给 FilterSidebar
      { onFiltersRebuilt: () => { try { publishFilterData(filterComposable.getFilterData()) } catch (_) { /* 忽略 */ } } }
    )

    // ==================== Phase 12: 收藏 ====================
    // Router 安全边界：无 Router 挂载（隔离冒烟测试等）时 useRoute/useRouter 返回 undefined。
    // 深链消费仅在真实 Router 注入时启用；无 Router 时不注册任何读取 route 的 watcher，也绝不抛错。
    const route = useRoute() as ReturnType<typeof useRoute> | undefined
    const router = useRouter() as ReturnType<typeof useRouter> | undefined
    const hasRouterContext = !!(route && router)

    /** "仅看收藏"是否激活（激活时隐藏分类文件夹卡并折叠展开区） */
    const favoritesFilterActive = computed(() => {
      const st = (filterComposable.filterStates as any)?.favorites
      return !!(st && ((st.selected?.value?.length || 0) > 0))
    })

    /** 统一收藏切换入口（注入 DetailPanel）；失败由 favoriteService 统一 toast */
    const handleToggleFavorite = (item: any) => toggleFavoriteService(item)

    // ==================== Phase 14: 分类选择器 + Tag 契约 ====================
    const categoryPickerVisible = ref(false)
    const categoryPickerMode = ref<'single' | 'batchAdd' | 'batchRemove'>('single')
    const categoryPickerMembers = ref<Array<{ resourceType: string; resourceId: string }>>([])
    const categoryPickerSkipped = ref(0)

    /** 单资源右键"管理分类" */
    const openCategoryPickerForResource = (item: any) => {
      const memberRef = categoryMemberRefFromItem(item, resourceType.value)
      if (!memberRef) {
        notify.toast('warning', i18n.global.t('categories.contextMenu.manage') as string,
          i18n.global.t('categories.picker.skippedInvalid', { count: 1 }) as string)
        return
      }
      categoryPickerMembers.value = [memberRef]
      categoryPickerSkipped.value = 0
      categoryPickerMode.value = 'single'
      categoryPickerVisible.value = true
    }

    /** 多选集合按 id 反查实例（主列表 + 展开文件夹子资源） */
    const collectSelectedInstances = (): { instances: any[]; missingCount: number } => {
      const pool: any[] = [...(items.value as any[]), ...((expandedChildren.value as any[]) || [])]
      const byId = new Map<string, any>()
      for (const it of pool) {
        const rawId = it?.id !== null && typeof it?.id === 'object' && 'value' in it.id ? it.id.value : it?.id
        if (typeof rawId === 'string') byId.set(rawId, it)
      }
      const instances: any[] = []
      let missingCount = 0
      for (const id of selectedItems.value) {
        const found = byId.get(id)
        if (found) instances.push(found)
        else missingCount++
      }
      return { instances, missingCount }
    }

    /** 批量加入/移出分类（500 上限在对话框与服务端双保险） */
    const openBatchCategoryPicker = (mode: 'batchAdd' | 'batchRemove') => {
      if (selectedItems.value.size === 0) {
        notify.toast('warning', i18n.global.t(`categories.contextMenu.${mode}`) as string,
          '请先选择要操作的项目')
        return
      }
      const { instances, missingCount } = collectSelectedInstances()
      const { refs, skippedCount } = categoryMemberRefsFromItems(instances, resourceType.value)
      if (refs.length === 0) {
        notify.toast('warning', i18n.global.t(`categories.contextMenu.${mode}`) as string,
          i18n.global.t('categories.picker.skippedInvalid', { count: skippedCount + missingCount }) as string)
        return
      }
      categoryPickerMembers.value = refs
      categoryPickerSkipped.value = skippedCount + missingCount
      categoryPickerMode.value = mode
      categoryPickerVisible.value = true
    }

    const closeCategoryPicker = () => {
      categoryPickerVisible.value = false
    }

    const handleCategoryApplied = (data: any) => {
      const parts: string[] = []
      if (data && (data.addedCount > 0 || data.duplicateCount > 0)) {
        parts.push(i18n.global.t('categories.picker.resultAdded', { added: data.addedCount, dup: data.duplicateCount }) as string)
      }
      if (data && (data.removedCount > 0 || data.missingCount > 0)) {
        parts.push(i18n.global.t('categories.picker.resultRemoved', { removed: data.removedCount, missing: data.missingCount }) as string)
      }
      notify.toast('success', i18n.global.t('categories.contextMenu.manage') as string,
        parts.join(' · ') || i18n.global.t('categories.picker.resultNoChange') as string)
    }

    /** Tag 点击 → 第 17 阶段可复用查询契约（本阶段占位入口，不做搜索） */
    const handleTagClick = (tag: string) => {
      if (!hasRouterContext || !router) return
      router.push(buildTagSearchLocation([tag])).catch(() => { /* 忽略 */ })
    }
    // ==================== Phase 14 结束 ====================

    /** 重算筛选计数并推送给 FilterSidebar */
    const pushFilterData = () => {
      try {
        if (filterComposable.extractAllFilters) filterComposable.extractAllFilters()
        publishFilterData(filterComposable.getFilterData())
      } catch (_) { /* 忽略 */ }
    }

    /** 跨窗口收藏广播：规范身份 + resourceId 双条件匹配；同值幂等 */
    let disposeFavoriteChanged: (() => void) | null = null
    const handleFavoriteBroadcast = (payload: { resourceType: string; resourceId: string; isFavorite: boolean }) => {
      if (!payload) return
      let changed = false
      for (const item of items.value as any[]) {
        const id = BaseResources.extractPrimitiveValue(item?.id?.value ?? item?.id)
        if (String(id) !== payload.resourceId) continue
        if (canonicalTypeOf(item) !== payload.resourceType) continue
        const field = item.isFavorite
        const current = field !== null && typeof field === 'object' && 'value' in field ? field.value : field
        const currentBool = current === true || current === 1
        if (currentBool !== payload.isFavorite) {
          if (field !== null && typeof field === 'object' && 'value' in field) {
            field.value = payload.isFavorite
          } else {
            item.isFavorite = payload.isFavorite
          }
          changed = true
        }
        // 文件夹窗口：字段级快照补丁（绝不整份覆盖，防冗余脏写且不吞未保存修改）
        if (isFolderWindow.value) {
          scopedSaver.applyPersistedPatch(String(id), { isFavorite: payload.isFavorite })
        }
      }
      if (changed) pushFilterData()
    }

    // ==================== Phase 19 Round 2: 统一深链 consumer（设计报告 v11 §7–§9） ====================
    let deepLinkBusy = false
    let deepLinkDisposed = false
    let deepLinkOpId = 0
    let lastConsumedFingerprint: string | null = null
    let lastInvalidFingerprint: string | null = null
    let lastDeepLinkPageId = currentPageId.value

    /** 提取自旧 consumeResourceReference：资源深链消费（权威双匹配 + action=open + busy 守卫） */
    async function consumeValidatedResourceReference(
      ref: { resourceId: string; resourceType: string; pageId: string },
      action?: 'open',
    ): Promise<void> {
      if (deepLinkBusy || deepLinkDisposed) return
      deepLinkBusy = true
      try {
        const target = (items.value as any[]).find((it: any) => {
          const id = BaseResources.extractPrimitiveValue(it?.id?.value ?? it?.id)
          if (String(id) !== ref.resourceId) return false
          const rawType = BaseResources.extractPrimitiveValue(it?.resourceType?.value ?? it?.resourceType ?? it?.constructor?.name)
          return normalizeResourceType(rawType) === ref.resourceType
        })
        if (!target) {
          notify.toast('error', i18n.global.t('common.error') as string, i18n.global.t('common.resourceNotFound') as string)
          return
        }
        if (action === 'open') {
          await handleResourceAction(target).catch(() => {})
        } else {
          showDetailAndRecordActivity(target)
        }
      } finally {
        deepLinkBusy = false
      }
    }

    async function consumeFolderDeepLink(target: { folderId: string; pageId: string }, opId: number) {
      const capturedOpId = opId
      const result = await hydrateFolder(target)
      if (deepLinkDisposed || deepLinkOpId !== capturedOpId) return
      if (!result.ok) {
        notify.toast('error', i18n.global.t('common.error') as string, '文件夹未找到')
        return
      }
      router!.push({ name: 'folder-window', params: { folderId: target.folderId } }).catch(() => {})
    }

    async function consumeMediaGroupDeepLink(target: { groupId: string; pageId: string }, opId: number) {
      const capturedOpId = opId
      const result = await window.electronAPI.mediaGroupGet({ groupId: target.groupId })
      if (deepLinkDisposed || deepLinkOpId !== capturedOpId) return
      if (!result.ok || !result.data) {
        notify.toast('error', i18n.global.t('common.error') as string, '媒体组未找到')
        return
      }
      const group = result.data
      if (group.id !== target.groupId || group.pageId !== target.pageId) {
        notify.toast('error', i18n.global.t('common.error') as string, '媒体组未找到')
        return
      }
      viewMode.value = 'groups'
      selectedGroup.value = group as any
      showGroupDetailPanel.value = true
    }

    function consumeUnifiedDeepLink(pageId: string, query: Record<string, unknown>) {
      if (deepLinkDisposed || isFolderWindow.value) return
      const target = inspectUnifiedDeepLink(query, pageId)

      if (target.kind === 'none') return

      if (target.kind === 'invalid') {
        ++deepLinkOpId
        const fp = invalidFingerprintOf(query)
        if (fp === lastInvalidFingerprint) return
        lastInvalidFingerprint = fp
        const cleaned = removeAllDeepLinkFields(query)
        let p: any
        try { p = router!.replace({ query: cleaned }) } catch { return }
        if (p && typeof p.catch === 'function') {
          p.then(() => { if (lastInvalidFingerprint === fp) lastInvalidFingerprint = null }).catch(() => {})
        } else {
          if (lastInvalidFingerprint === fp) lastInvalidFingerprint = null
        }
        return
      }

      const fp = fingerprintOf(target)
      if (fp === lastConsumedFingerprint) return
      lastConsumedFingerprint = fp

      const thisOpId = ++deepLinkOpId
      const cleaned = removeAllDeepLinkFields(query)
      router!.replace({ query: cleaned }).then(() => {
        if (lastConsumedFingerprint === fp) lastConsumedFingerprint = null
      }).catch(() => {})

      switch (target.kind) {
        case 'resource':
          consumeValidatedResourceReference({
            resourceId: target.resourceId,
            resourceType: normalizeResourceType(target.resourceType),
            pageId: target.pageId,
          }, target.action).catch(() => {})
          break
        case 'folder':
          consumeFolderDeepLink(target, thisOpId)
          break
        case 'mediaGroup':
          consumeMediaGroupDeepLink(target, thisOpId)
          break
      }
    }

    // 统一深链 watcher（§7.6 + §9.2）：只保留一套；页面切换递增 opId；immediate 消费 mount 时已存在 query）
    if (hasRouterContext && route) {
      watch(
        [() => currentPageId.value, () => route.query],
        ([pageId, query]) => {
          if (pageId !== lastDeepLinkPageId) {
            lastDeepLinkPageId = pageId as string
            ++deepLinkOpId
            lastConsumedFingerprint = null
            lastInvalidFingerprint = null
            // 页面切换 → 清空文件夹推荐 active id
            resetActiveRecFolder()
          }
          if (!isLoadingData.value && hasLoadedData.value) {
            consumeUnifiedDeepLink(pageId as string, (query || {}) as Record<string, unknown>)
          }
        },
        { immediate: true },
      )
    }
    // ==================== 统一深链结束 ====================

    // 从筛选器状态中获取所有标签（用于编辑对话框，兼容单一口径）
    const allTags = computed<FilterItem[]>(() => {
      const tagsState = filterComposable.filterStates?.tags
      return tagsState?.items?.value || []
    })

    // 按字段 key 提供各自的候选列表（开发商用 developers 数据，标签用 tags 数据）
    const availableTagsByField = computed<Record<string, FilterItem[]>>(() => {
      const states = filterComposable.filterStates
      if (!states || typeof states !== 'object') return {}
      const map: Record<string, FilterItem[]> = {}
      for (const key of Object.keys(states)) {
        const items = (states as any)[key]?.items?.value
        map[key] = Array.isArray(items) ? items : []
      }
      return map
    })

    // 终止游戏方法
    const terminateGame = async (resource: any) => {
      try {
        const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name)
        const executablePath = BaseResources.extractPrimitiveValue(
          resource.resourcePath?.value || resource.executablePath?.value || resource.resourcePath || resource.executablePath
        )
        const resourceId = BaseResources.extractPrimitiveValue(resource.id?.value || resource.id)

        if (!isElectronEnvironment.value || !window.electronAPI || !window.electronAPI.terminateGame) {
          notify.toast('error', '操作失败', '当前环境不支持强制结束程序功能')
          return
        }

        const result = await window.electronAPI.terminateGame(executablePath, resourceName)

        if (result.success) {
          // 与 process-ended 共用同一“一次消费”语义：只有第一个与当前会话 pid 匹配的
          // 完成信号才能消费会话并产生副作用（修改时长 + 保存一次）。
          const sessionDuration = gameRunningStore.consumeRunningGame(resourceId, result.pid ?? null)
          if (sessionDuration !== null) {
            const currentPlayTime = BaseResources.extractPrimitiveValue(resource.playTime?.value || resource.playTime) || 0
            const initialPlayTime = gameInitialPlayTimes.value.get(resourceId)
            const basePlayTime = initialPlayTime !== undefined ? initialPlayTime : currentPlayTime
            const totalPlayTime = basePlayTime + sessionDuration

            const item = items.value.find((i: any) => (i.id?.value || i.id) === resourceId)
            if (item) {
              if (item.playTime && typeof item.playTime === 'object' && 'value' in item.playTime) {
                item.playTime.value = totalPlayTime
              } else {
                item.playTime = totalPlayTime
              }
            }
            gameInitialPlayTimes.value.delete(resourceId)
            await saveData()
          }

          notify.toast('success', '程序已结束', `${resourceName} 已强制结束`)
        } else {
          console.warn('[GenericResourceView] 强制结束程序失败:', result.error)
          notify.toast('error', '结束失败', `结束失败: ${result.error || '未知错误'}`)
        }
      } catch (error) {
        console.error('[GenericResourceView] 终止程序失败:', error)
        notify.toast('error', '结束失败', `结束失败: ${error.message || '未知错误'}`)
      }
    }

    // 处理可执行程序进程结束事件（游戏/软件等）
    const handleGameProcessEnded = async (data: GameProcessEndedEventPayload) => {
      // 根据 executablePath 找到对应的资源
      const resource = items.value.find((item: any) => {
        const itemPath = BaseResources.extractPrimitiveValue(
          item.resourcePath?.value || item.executablePath?.value || item.resourcePath || item.executablePath
        )
        return itemPath === data.executablePath
      })

      if (!resource) {
        console.warn('[GenericResourceView] 未找到对应的资源（executablePath 不匹配）')
        return
      }

      const resourceId = BaseResources.extractPrimitiveValue(resource.id?.value || resource.id)

      // 一次性消费：仅当事件 pid 与 store 当前会话 pid 一致时才移除并返回会话时长。
      // 旧 pid、找不到会话、已消费的重复事件一律返回 null，直接退出，不产生副作用。
      const sessionDuration = gameRunningStore.consumeRunningGame(resourceId, data.pid)
      if (sessionDuration === null) {
        return
      }

      const currentPlayTime = BaseResources.extractPrimitiveValue(resource.playTime?.value || resource.playTime) || 0
      const initialPlayTime = gameInitialPlayTimes.value.get(resourceId)
      const basePlayTime = initialPlayTime !== undefined ? initialPlayTime : currentPlayTime
      const totalPlayTime = basePlayTime + sessionDuration

      // 更新资源数据
      if (resource.playTime && typeof resource.playTime === 'object' && 'value' in resource.playTime) {
        resource.playTime.value = totalPlayTime
      } else {
        resource.playTime = totalPlayTime
      }
      // visitedSessions 在启动时已记录，此处仅更新 playTime
      gameInitialPlayTimes.value.delete(resourceId)

      // 持久化到数据库
      try {
        await saveData()
      } catch (err) {
        console.error('[GenericResourceView] 游戏时长保存到数据库失败:', err)
        notify.toast('error', '保存失败', `游戏时长未能写入数据库: ${err.message}`)
        throw err
      }
    }

    // 处理资源操作（根据 actionConfig 启动资源；可选 options.handlerName 指定要执行的 handler，如 'launchWithLocale'）
    const handleResourceAction = async (resource: any, options?: { handlerName?: string }) => {
      // 从资源实例获取实际的资源类型
      const actualResourceType = BaseResources.extractPrimitiveValue(
        resource.resourceType?.value || resource.resourceType
      ) || resource?.constructor?.name || resourceType.value
      
      // 构建 handler 上下文
      const context: ActionHandlerContext = {
        isElectronEnvironment: isElectronEnvironment.value,
        updateResource: async (id: string, updates: any) => {
          const idStr = String(id ?? '')
          const item = items.value.find((i: any) => String(i.id?.value ?? i.id ?? '') === idStr)
          if (item) {
            Object.keys(updates).forEach(key => {
              if (item[key] && typeof item[key] === 'object' && 'value' in item[key]) {
                item[key].value = updates[key]
              } else {
                item[key] = updates[key]
              }
            })
            await saveData()
          }
        },
        isResourceRunning: (resource: any) => {
          return isResourceRunning(resource)
        },
        addRunningResource: (resourceInfo: any) => {
          // 凡配置了 launchExecutable 的资源（游戏、软件等）都登记到运行列表
          if (supportsRunningTracking.value) {
            gameRunningStore.addRunningGame({
              id: resourceInfo.id,
              pid: resourceInfo.pid,
              windowTitles: resourceInfo.windowTitles || [],
              gameName: resourceInfo.gameName || ''
            })
          }
        },
        removeRunningResource: (resourceId: string) => {
          if (supportsRunningTracking.value) {
            gameRunningStore.removeRunningGame(resourceId)
          }
        },
        getInitialPlayTime: (resourceId: string) => {
          // 获取资源启动时的初始 playTime
          const item = items.value.find((i: any) => (i.id?.value || i.id) === resourceId)
          if (item) {
            const playTime = item.playTime?.value ?? item.playTime
            return playTime != null ? playTime : 0
          }
          return 0
        },
        saveInitialPlayTime: (resourceId: string, playTime: number) => {
          // 保存初始运行时长到 Map 中
          gameInitialPlayTimes.value.set(resourceId, playTime)
        },
        closeDetail: () => {
          // 关闭详情页面（如果有的话）
          if ((resourcePage as any).closeDetail) {
            (resourcePage as any).closeDetail()
          }
        },
        showTerminateConfirmDialog: (resource: any) => {
          // 显示终止确认对话框
          showTerminateConfirmDialog.value = true
          resourceToTerminate.value = resource
        },
        // PLAN-030：漫画查看器相关方法全部委托给 useComicViewerSession（唯一所有者）。
        // updateViewInfo（浏览 activity/save）保持 GRV 注入，供 handler 成功路径消费。
        setCurrentAlbum: comicViewerSession.setCurrentAlbum,
        setCurrentPageIndex: comicViewerSession.setCurrentPageIndex,
        clearPages: comicViewerSession.clearPages,
        updateViewInfo: async (album: unknown, lease?: ComicViewerLease | null) => {
          // PLAN-031：会话事务边界——lease 已过期（B 接管 / close / dispose）时不写 activity/save
          if (lease && !comicViewerSession.isLeaseCurrent(lease)) return
          // PLAN-031：按完整权威身份（resourceType:id）匹配，避免同 id 不同资源类型写错对象
          const albumKey = resourceIdentityKey(album)
          if (albumKey === null) return
          const item = items.value.find((i) => resourceIdentityKey(i) === albumKey)
          if (!item) return
          const now = new Date().toISOString()
          // 兼容 ResourceField 与纯数组两种结构
          if (item.visitedSessions != null && typeof item.visitedSessions === 'object' && 'value' in item.visitedSessions) {
            const sessions = Array.isArray(item.visitedSessions.value) ? item.visitedSessions.value : []
            item.visitedSessions.value = [...sessions, now]
          } else if (Array.isArray(item.visitedSessions)) {
            item.visitedSessions = [...item.visitedSessions, now]
          } else {
            item.visitedSessions = [now]
          }
          await saveData()
        },
        loadAlbumPages: comicViewerSession.loadAlbumPages,
        showComicViewer: comicViewerSession.openViewer,
        isComicLeaseCurrent: comicViewerSession.isLeaseCurrent,
        // PLAN-032：唯一可见提交点。handler 在任意不可撤销的
        // visitedSessions/save/activity 之前同步原子完成可见提交。
        commitComicOpen: comicViewerSession.commitOpen,
        // 小说阅读器相关方法（用于 Novel 资源类型）
        setCurrentNovel: (novel: any) => {
          currentReadingNovel.value = novel
        },
        showNovelReader: (show: boolean) => {
          showNovelReader.value = show
        },
        showEbookReaderV2: (show: boolean) => {
          showEbookReaderV2.value = show
        },
        setEbookReaderV2FilePath: (filePath: string) => {
          ebookReaderV2FilePath.value = filePath
        },
        getGlobalSettings: async () => {
          // 获取全局设置（用于小说打开模式等）
          try {
            const saveManager = (await import('../utils/SaveManager.ts')).default
            const settings = await saveManager.loadSettings()
            
            // 返回小说相关设置
            return {
              novelDefaultOpenMode: settings.novel?.defaultOpenMode || settings.novelDefaultOpenMode || 'internal',
              novel: settings.novel || {}
            }
          } catch (error) {
            console.warn('[GenericResourceView] 获取全局设置失败:', error)
            return {
              novelDefaultOpenMode: 'internal',
              novel: {}
            }
          }
        },
        getFileType: (filePath: string): string => {
          // Round 4：统一扩展名契约（v7 §十二）；未知扩展名不默认当 TXT
          if (!filePath) return 'unknown'
          return classifyNovelFile(filePath)
        },
        updateReadingStats: async (novel: any) => {
          const novelId = String(BaseResources.extractPrimitiveValue(novel.id?.value ?? novel.id) ?? '')
          const item = items.value.find((i: any) => String(i.id?.value ?? i.id ?? '') === novelId)
          if (!item?.visitedSessions || typeof item.visitedSessions !== 'object' || !('value' in item.visitedSessions)) return
          const now = new Date().toISOString()
          const arr = Array.isArray(item.visitedSessions.value) ? [...item.visitedSessions.value] : []
          arr.push(now)
          item.visitedSessions.value = arr
          await saveData()
        }
      }

      // Phase 11: use executeActionHandler which returns ActionExecutionResult
      // overrideHandlerName is passed as explicit parameter, not by mutating constructor
      const result = await executeActionHandler(resource, context, options?.handlerName)

      // Phase 11: record activity only on confirmed success
      if (result.ok && result.action) {
        const rid = BaseResources.extractPrimitiveValue(resource.id?.value ?? resource.id)
        const rtypeRaw = BaseResources.extractPrimitiveValue(resource.resourceType?.value || resource.resourceType) || ''
        const pid = isFolderWindow.value
          ? (props.folderWindowScope?.pageId ?? '')
          : (pageConfig.value?.id ?? '')
        if (rid && rtypeRaw && pid) {
          recordActivityFromParts(String(rid), rtypeRaw, pid, result.action).catch(() => {})
        }
      }

      return result  // ActionExecutionResult — caller can check result.ok and result.action
    }

    // PLAN-030：关闭查看器与翻页统一委托给漫画查看器会话（唯一所有者）。
    // 关闭语义（详情打开保留 album/pages；否则清空）与幂等性由 session.close 保证。
    const closeComicViewer = () => comicViewerSession.close()
    const handleComicViewerPageChange = (newIndex: number) => comicViewerSession.changePage(newIndex)

    // 小说阅读器相关方法
    const closeNovelReader = () => {
      showNovelReader.value = false
      currentReadingNovel.value = null
    }

    const closeEbookReaderV2 = () => {
      showEbookReaderV2.value = false
      ebookReaderV2FilePath.value = ''
      ebookNavigation.value = null
      ebookBookAvailable.value = false
      ebookRendition.value = null
    }

    // EPUB 阅读器 V2 相关状态
    const ebookNavigation = ref<any>(null)
    const ebookBookAvailable = ref(false)
    const ebookRendition = ref<any>(null)

    const handleNavigationUpdated = (navigation: any) => {
      ebookNavigation.value = navigation
      ebookBookAvailable.value = true
    }

    const handleRenditionReady = (rendition: any) => {
      ebookRendition.value = rendition
    }

    const ebookReaderRef = ref<any>(null)

    const handleEbookJumpTo = (href: string) => {
      if (ebookReaderRef.value && typeof ebookReaderRef.value.jumpTo === 'function') {
        ebookReaderRef.value.jumpTo(href)
      }
    }

    // 小说辅助方法
    const getNovelName = (novel: any): string => {
      return BaseResources.extractPrimitiveValue(novel.name?.value || novel.name) || '未知小说'
    }

    const getNovelAuthor = (novel: any): string => {
      return BaseResources.extractPrimitiveValue(novel.author?.value || novel.author) || ''
    }

    const getNovelFilePath = (novel: any): string => {
      return BaseResources.extractPrimitiveValue(
        novel.resourcePath?.value || novel.filePath?.value || novel.resourcePath || novel.filePath
      ) || ''
    }

    const getNovelFileType = (novel: any): string => {
      // Round 4：统一扩展名契约（v7 §十二）；未知扩展名不默认当 TXT
      const filePath = getNovelFilePath(novel)
      if (!filePath) return 'unknown'
      return classifyNovelFile(filePath)
    }

    const getNovelCurrentPage = (novel: any): number => {
      return BaseResources.extractPrimitiveValue(novel.currentPage?.value || novel.currentPage) || 1
    }

    const getNovelNameByPath = (filePath: string): string => {
      if (!filePath) return '未知小说'
      const novel = items.value.find((n: any) => {
        const nPath = BaseResources.extractPrimitiveValue(
          n.resourcePath?.value || n.filePath?.value || n.resourcePath || n.filePath
        )
        return nPath === filePath
      })
      return novel ? getNovelName(novel) : (filePath.split(/[\\/]/).pop() || '未知小说')
    }

    // 处理 PDF 页面变化
    const handlePdfPageChanged = async (pageNum: number) => {
      if (!currentReadingNovel.value) return
      
      const novelId = BaseResources.extractPrimitiveValue(currentReadingNovel.value.id?.value || currentReadingNovel.value.id)
      const item = items.value.find((i: any) => (i.id?.value || i.id) === novelId)
      if (item) {
        if (item.currentPage && typeof item.currentPage === 'object' && 'value' in item.currentPage) {
          item.currentPage.value = pageNum
        } else {
          item.currentPage = pageNum
        }
      }
    }

    // 文本阅读进度由 TextReader → useTextReading → reading-state 仓库权威保存
    // （不再写入模型字段，避免普通资源保存覆盖 reading-state 权威字段，v7 §9.13）

    // 使用筛选 composable 的 filteredItems（已经是响应式的）
    // 直接使用 filterComposable.filteredGames，确保引用正确
    const filteredItems = filterComposable.filteredGames

    // Round 5B：动态资源页空状态语义键（仅传 EmptyStateSemanticKey 白名单键，不 acquire
    // 主题租约、不拼接路径；供 BaseView 决定受信主题插画）。
    // - 文件夹窗口（真实文件夹上下文）且无子资源 → folder
    // - 普通分类页整体为空 → library
    // - 文字搜索无结果 → search；仅筛选器导致无结果 → filter
    // - 有可见内容 / 子文件夹 → ''（不覆盖，BaseView 依 hasVisibleContent 不显示空状态）
    const emptyStateKind = computed(() => {
      const total = (items.value?.length ?? 0)
      const visible = (filteredItems.value?.length ?? 0)
      const hasFolders = (folderComposable.folders.value?.length ?? 0) > 0
      if (hasFolders || visible > 0) return ''
      if (isFolderWindow.value && total === 0) return 'folder'
      if (total === 0) return 'library'
      const q = (searchQuery.value || '').trim()
      return q ? 'search' : 'filter'
    })
    

    // 监听 items 变化，自动提取筛选器数据（完全按照 ImageView 的方式）
    // 临时注释掉，测试性能问题
    // watch([items], () => {
    //   if (filterComposable.extractAllFilters && items.value.length > 0) {
    //     filterComposable.extractAllFilters()
    //     // 延迟更新筛选器数据，确保数据已提取
    //     setTimeout(() => {
    //       // 注意：这里不能直接 emit，需要在 methods 中通过 updateFilterData 处理
    //     }, 0)
    //   }
    // }, { immediate: false, deep: true })

    // 创建右键菜单处理器（简化版；launch/folder/terminate/edit/remove 在 handleDetailActionImpl 定义后统一绑定）
    /** Phase 11: Unified detail entry — all paths go through showDetailAndRecordActivity */
    const showDetailAndRecordActivity = (item: any) => {
      resourcePage.showDetail(item)
      const rid = BaseResources.extractPrimitiveValue(item.id?.value ?? item.id)
      const rtypeRaw = BaseResources.extractPrimitiveValue(item.resourceType?.value || item.resourceType) || ''
      const pid = isFolderWindow.value
        ? (props.folderWindowScope?.pageId ?? '')
        : (pageConfig.value?.id ?? '')
      if (rid && rtypeRaw && pid) {
        recordActivityFromParts(String(rid), rtypeRaw, pid, 'view').catch(() => {})
      }
    }

    const contextMenuHandlers: Record<string, (item: any) => void | Promise<void>> = {
      detail: (item: any) => {
        showDetailAndRecordActivity(item)
      },
      edit: (item: any) => {
        // 编辑
      },
      remove: (item: any) => {
        const index = items.value.findIndex((i: any) => (i.id?.value || i.id) === (item.id?.value || item.id))
        if (index > -1) {
          items.value.splice(index, 1)
        }
      },
      scraper: async (item: any) => {
        if (!isElectronEnvironment.value || !window.electronAPI?.scraperDbSearch) {
          notify.toast('error', '刮削', '当前环境不支持刮削功能')
          return
        }
        const rt = resourceType.value
        const scraperTable = RESOURCE_TYPE_TO_SCRAPER_TABLE[rt]
        if (!scraperTable) {
          notify.toast('error', '刮削', `资源类型 ${rt} 暂不支持刮削`)
          return
        }
        const name = BaseResources.extractPrimitiveValue(item.name?.value || item.name) || ''
        const resourcePath = getResourceFilePath(item) || BaseResources.extractPrimitiveValue(item.folderPath?.value ?? item.folderPath) || ''
        try {
          const res = await window.electronAPI.scraperDbSearch(scraperTable, name, resourcePath)
          if (!res?.ok) {
            notify.toast('error', '刮削', res?.message || '搜索刮削库失败')
            return
          }
          const matches = res.matches || []
          if (matches.length === 0) {
            notify.toast('info', '刮削', '未找到匹配的刮削数据（同名或同文件夹）')
            return
          }
          scraperMatches.value = matches
          scraperCurrentItem.value = item
          showScraperDialog.value = true
        } catch (e: any) {
          notify.toast('error', '刮削', e?.message || '搜索失败')
        }
      },
      'update-folder-size': async (item: any) => {
        if (!isElectronEnvironment.value) {
          const errorMsg = '当前环境不支持文件夹大小计算功能'
          notify.toast('error', '操作失败', errorMsg)
          return
        }
        
        const cardConfig = item.constructor?.cardDisplayConfig || 
                         (typeof item.constructor?.getCardDisplayConfig === 'function' 
                           ? item.constructor.getCardDisplayConfig() 
                           : null)
        
        if (cardConfig?.badge?.field !== 'folderSize') {
          const errorMsg = `该资源类型(${item.constructor?.name || '未知'})不支持文件夹大小计算，需要配置badge.field为'folderSize'`
          notify.toast('error', '操作失败', errorMsg)
          return
        }
        
        try {
          const itemName = BaseResources.extractPrimitiveValue(item.name?.value || item.name) || '未知'
          const oldSize = BaseResources.extractPrimitiveValue(item.folderSize?.value || item.folderSize) || 0
          
          // 计算资源大小
          const success = await calculateAndUpdateResourceSize(
            item, 
            isElectronEnvironment.value, 
            resourceType.value === 'Game' // 游戏类型计算文件夹大小
          )
          
          if (success) {
            const newSize = BaseResources.extractPrimitiveValue(item.folderSize?.value || item.folderSize) || 0
            const oldSizeMB = (oldSize / 1024 / 1024).toFixed(2)
            const newSizeMB = (newSize / 1024 / 1024).toFixed(2)
            
            notify.toast(
              'success',
              '更新成功',
              `"${itemName}" 文件夹大小已更新\n旧大小: ${oldSizeMB} MB\n新大小: ${newSizeMB} MB`
            )
          } else {
            const errorMsg = `无法获取 "${itemName}" 的文件夹大小`
            notify.toast('error', '更新失败', errorMsg)
          }
        } catch (error: any) {
          const itemName = BaseResources.extractPrimitiveValue(item.name?.value || item.name) || '未知'
          const errorMsg = `无法获取 "${itemName}" 的文件夹大小: ${error.message}`
          console.error('[GenericResourceView] 文件夹大小计算异常:', error)
          notify.toast('error', '更新失败', errorMsg)
        }
      }
    }

    // 路径更新对话框相关方法
    const confirmPathUpdate = async () => {
      try {
        const { existingItem, newPath } = resourcePage.pathUpdateInfo.value

        if (!existingItem || !newPath) {
          console.error('[GenericResourceView] 路径更新信息不完整')
          return
        }

        const itemName = BaseResources.extractPrimitiveValue(existingItem.name?.value || existingItem.name)
        const oldPath = BaseResources.extractPrimitiveValue(
          existingItem.resourcePath?.value || existingItem.executablePath?.value || existingItem.resourcePath || existingItem.executablePath
        )

        // 更新资源路径
        if (existingItem.resourcePath && typeof existingItem.resourcePath === 'object' && 'value' in existingItem.resourcePath) {
          existingItem.resourcePath.value = newPath
        } else if (existingItem.executablePath && typeof existingItem.executablePath === 'object' && 'value' in existingItem.executablePath) {
          existingItem.executablePath.value = newPath
        } else {
          existingItem.resourcePath = newPath
          existingItem.executablePath = newPath
        }
        
        if (existingItem.fileExists && typeof existingItem.fileExists === 'object' && 'value' in existingItem.fileExists) {
          existingItem.fileExists.value = true
        } else {
          existingItem.fileExists = true
        }

        // 重新计算文件夹大小（如果资源类型支持）
        if (isElectronEnvironment.value && window.electronAPI && window.electronAPI.getFolderSize) {
          try {
            const result = await window.electronAPI.getFolderSize(newPath)
            if (result.success) {
              if (existingItem.folderSize && typeof existingItem.folderSize === 'object' && 'value' in existingItem.folderSize) {
                existingItem.folderSize.value = result.size
              } else {
                existingItem.folderSize = result.size
              }
            }
          } catch (error) {
            console.error('[GenericResourceView] 获取文件夹大小失败:', error)
          }
        }

        // 保存更新后的数据
        await saveData()

        // 关闭对话框
        resourcePage.closePathUpdateDialog()

        // 显示成功通知
        notify.toast(
          'success',
          '路径更新成功',
          `资源 "${itemName}" 的路径已更新`
        )


      } catch (error: any) {
        console.error('[GenericResourceView] 更新资源路径失败:', error)
        notify.toast('error', '更新失败', `更新资源路径失败: ${error.message}`)
      }
    }

    // 强制结束程序确认对话框相关方法
    const closeTerminateConfirmDialog = () => {
      showTerminateConfirmDialog.value = false
      resourceToTerminate.value = null
    }

    const confirmTerminateGame = async () => {
      if (resourceToTerminate.value) {
        await terminateGame(resourceToTerminate.value)
        closeTerminateConfirmDialog()
      }
    }

    // 计算属性：获取终止资源的名称
    const terminateResourceName = computed(() => {
      if (!resourceToTerminate.value) return ''
      return BaseResources.extractPrimitiveValue(
        resourceToTerminate.value.name?.value || resourceToTerminate.value.name
      ) || '未知资源'
    })

    // 路径更新对话框的计算属性（根据资源类型动态生成）
    const pathUpdateDialogTitle = computed(() => {
      const itemType = pageConfig.value?.name || '资源'
      return `更新${itemType}路径`
    })

    const pathUpdateDialogDescription = computed(() => {
      const itemType = pageConfig.value?.name || '资源'
      return `发现同名但路径不同的${itemType}文件：`
    })

    const pathUpdateItemNameLabel = computed(() => {
      const itemType = pageConfig.value?.name || '资源'
      return `${itemType}名称`
    })

    const pathUpdateItemName = computed(() => {
      const existingItem = resourcePage.pathUpdateInfo.value.existingItem
      if (!existingItem) return ''
      return BaseResources.extractPrimitiveValue(existingItem.name?.value || existingItem.name) || ''
    })

    const pathUpdateOldPath = computed(() => {
      const existingItem = resourcePage.pathUpdateInfo.value.existingItem
      if (!existingItem) return ''
      return BaseResources.extractPrimitiveValue(
        existingItem.resourcePath?.value || existingItem.executablePath?.value || existingItem.resourcePath || existingItem.executablePath
      ) || ''
    })

    const pathUpdateNewPath = computed(() => {
      return resourcePage.pathUpdateInfo.value.newPath || ''
    })

    const pathUpdateMissingLabel = computed(() => '文件丢失')
    const pathUpdateFoundLabel = computed(() => '文件存在')
    const pathUpdateQuestion = computed(() => '是否要更新路径？')

    // 使用工厂函数创建资源页面（简化版）
    // 使用图片缓存 composable（完全复刻 ImageView.vue，需要在 resourcePage 之前创建）
    const imageCacheComposable = useImageCache({
      enableThumbnails: true,
      jpegQuality: 80,
      thumbnailSize: 200,
      maxCacheSize: 50 * 1024 * 1024, // 50MB
      preloadCount: 3,
      isComicViewer: comicViewerSession.isOpen,
      isDetailModal: showDetailModal,
      pages: detailPages
    })
    
    const resourcePage = createResourcePage({
      pageConfig: {
        pageType: pageConfig.value?.id || 'games',
        itemType: pageConfig.value?.name || '资源',
        defaultPageSize: pageConfig.value?.defaultPageSize || 20
      },
      items: items,
      filteredItems: filteredItems,
      searchQuery: searchQuery,
      sortBy: sortBy,
      crudConfig: {
        items: items,
        onAdd: async (data: any) => {
          const newItem = new ResourceClass()
          
          for (const key in data) {
            if (key in newItem) {
              const field = (newItem as any)[key]
              if (field && typeof field === 'object' && 'value' in field) {
                field.value = BaseResources.extractPrimitiveValue(data[key])
              } else {
                (newItem as any)[key] = data[key]
              }
            }
          }
          
          
          // 处理封面：保存到 cover 文件夹
          const resourceId = BaseResources.extractPrimitiveValue(newItem.id?.value || newItem.id)
          if (resourceId) {
            const processedItem = await coverManager.processCoverForResource(newItem, resourceType.value, resourceId)
            if (processedItem) {
              Object.assign(newItem, processedItem)
            }
          }
          
          // 如果资源有 folderSize 字段配置，自动计算大小
          const cardConfig = newItem.constructor?.cardDisplayConfig || 
                           (typeof newItem.constructor?.getCardDisplayConfig === 'function' 
                             ? newItem.constructor.getCardDisplayConfig() 
                             : null)
          if (cardConfig?.badge?.field === 'folderSize' && isElectronEnvironment.value) {
            await calculateAndUpdateResourceSize(
              newItem, 
              isElectronEnvironment.value, 
              resourceType.value === 'Game' // 游戏类型计算文件夹大小
            )
          }
          
          items.value.push(newItem)
          
          // 保存数据
          await saveData()
          
          return newItem
        },
        onUpdate: async (id: string, updates: any) => {
          const item = items.value.find((i: any) => (i.id?.value || i.id) === id)
          if (item) {
            // 更新 ResourceField 的值（而不是直接覆盖对象）
            Object.keys(updates).forEach(key => {
              if (item[key] && typeof item[key] === 'object' && 'value' in item[key]) {
                // 是 ResourceField，更新 value
                item[key].value = BaseResources.extractPrimitiveValue(updates[key])
              } else {
                // 不是 ResourceField，直接赋值（如 folderSize, playTime 等额外字段）
                item[key] = updates[key]
              }
            })
            
            // 处理封面：如果封面字段被更新了，保存到 cover 文件夹
            const hasCoverUpdate = ['coverPath', 'cover', 'thumbnail', 'thumbnailPath'].some(
              field => updates[field] !== undefined
            )
            if (hasCoverUpdate) {
              const resourceId = BaseResources.extractPrimitiveValue(item.id?.value || item.id)
              if (resourceId) {
                const processedItem = await coverManager.processCoverForResource(item, resourceType.value, resourceId)
                if (processedItem) {
                  Object.assign(item, processedItem)
                }
              }
            }
            
            // 仅当更新了 resourcePath、且当前没有 folderSize 数据时才计算大小（不覆盖已有值）
            if (updates.resourcePath && isElectronEnvironment.value) {
              const cardConfig = item.constructor?.cardDisplayConfig || 
                               (typeof item.constructor?.getCardDisplayConfig === 'function' 
                                 ? item.constructor.getCardDisplayConfig() 
                                 : null)
              if (cardConfig?.badge?.field === 'folderSize') {
                const folderSize = BaseResources.extractPrimitiveValue(item.folderSize?.value ?? item.folderSize)
                if (folderSize === undefined || folderSize === null) {
                  await calculateAndUpdateResourceSize(
                    item, 
                    isElectronEnvironment.value, 
                    resourceType.value === 'Game' // 游戏类型计算文件夹大小
                  )
                }
              }
            }
            
            // 保存数据
            await saveData()
          }
        },
        onDelete: async (id: string) => {
          const index = items.value.findIndex((i: any) => (i.id?.value || i.id) === id)
          if (index > -1) {
            items.value.splice(index, 1)
            
            // 保存数据
            await saveData()
          }
        },
        onLoad: async () => {
          // 数据已在 onMounted 时加载
        },
        onSave: async () => {
          // 调用统一的保存函数
          await saveData()
        },
        getItemName: (item: any) => item.name?.value || item.name,
        itemType: pageConfig.value?.name || '资源'
      },
      // Round 22C8：注入同一详情控制器（唯一详情打开/选中状态所有者）
      detailPanel: detailPanel,
      contextMenuHandlers: contextMenuHandlers,
      emptyState: pageConfig.value?.emptyStateConfig || {
        icon: 'file',
        title: '暂无数据',
        description: '点击"添加"按钮添加新项目',
        buttonText: '添加',
        buttonAction: 'showAddDialog'
      },
      toolbar: {
        ...pageConfigLoader.getToolbarConfig(resourceTypeToPageIdMap[resourceType.value]),
        addFolderButtonText: '添加文件夹',
        sortOptions: sortOptions.map(option => ({
          id: option.id,
          label: option.label
        }))
      },
      displayLayout: pageConfig.value?.displayLayoutConfig,
      // 不提供 getStats，让 DetailPanel 使用配置生成的数据记录
      // getStats: (item: any) => {
      //   // 简化版统计信息
      //   return [
      //     { label: '名称', value: item.name?.value || item.name || '未知' }
      //   ]
      // },
      // 不提供 getActions，让 DetailPanel 使用默认的 actions（会根据 type 自动生成对应的按钮）
      // getActions: (item: any) => {
      //   return [
      //     { key: 'edit', icon: '✏️', label: '编辑', class: 'btn-edit' },
      //     { key: 'remove', icon: '🗑️', label: '删除', class: 'btn-remove' }
      //   ]
      // }
    })

    // 获取文件存在性状态（辅助函数）
    const getFileExists = (item: any): boolean => {
      if (item.fileExists && typeof item.fileExists === 'object' && 'value' in item.fileExists) {
        return item.fileExists.value !== false
      }
      return item.fileExists !== false
    }

    // 设置文件存在性状态（辅助函数）
    const setFileExists = (item: any, exists: boolean): void => {
      if (item.fileExists && typeof item.fileExists === 'object' && 'value' in item.fileExists) {
        item.fileExists.value = exists
      } else {
        item.fileExists = exists
      }
    }

    // 获取资源文件路径（支持多种字段名）
    const getResourceFilePath = (item: any): string | null => {
      // 尝试不同的路径字段名
      const pathFields = ['resourcePath', 'filePath', 'executablePath']
      for (const field of pathFields) {
        const fieldValue = item[field]
        if (fieldValue) {
          const path = BaseResources.extractPrimitiveValue(fieldValue)
          if (path) return path
        }
      }
      return null
    }

    /**
     * 详情面板 / 右键菜单 共用操作：根据 actionKey 执行对应逻辑，便于复用。
     */
    const handleDetailActionImpl = (actionKey: string, item: any) => {
      switch (actionKey) {
        case 'launch':
          handleResourceAction(item)
          break
        case 'launchWithLocale':
          handleResourceAction(item, { handlerName: 'launchWithLocale' })
          break
        case 'terminate':
          showTerminateConfirmDialog.value = true
          resourceToTerminate.value = item
          break
        case 'folder':
          executeResourceFolderAction(
            item, notify, isElectronEnvironment.value, window.electronAPI, getResourceFilePath
          )
          break
        case 'edit':
          if ((resourcePage as any).showEdit) {
            (resourcePage as any).showEdit(item)
          }
          break
        case 'remove':
          if ((resourcePage as any).deleteItem) {
            (resourcePage as any).deleteItem(item)
          }
          break
        case 'screenshot-folder': {
          const gameId = BaseResources.extractPrimitiveValue(item.id?.value ?? item.id)
          const gameName = BaseResources.extractPrimitiveValue(item.name?.value ?? item.name) ?? ''
          if (!gameId) {
            notify.toast('error', '打开失败', '游戏ID不存在，无法打开截图文件夹')
            break
          }
          if (!isElectronEnvironment.value || !window.electronAPI?.openFolder) {
            notify.toast('error', '打开失败', '当前环境不支持')
            break
          }
          getGameScreenshotFolderPath(gameId, gameName, isElectronEnvironment.value)
            .then(async (gameScreenshotPath) => {
              try {
                if (window.electronAPI?.ensureDirectory) {
                  await window.electronAPI.ensureDirectory(gameScreenshotPath)
                }
                const result = await window.electronAPI!.openFolder(gameScreenshotPath)
                if (result.success) {
                  notify.toast('success', '已打开', `已打开 ${gameName} 的截图文件夹`)
                } else {
                  notify.toast('error', '打开失败', result.error || '未知错误')
                }
              } catch (err: any) {
                notify.toast('error', '打开失败', err.message || '未知错误')
              }
            })
            .catch((err: any) => {
              notify.toast('error', '打开失败', err.message || '未知错误')
            })
          break
        }
        default:
          break
      }
    }

    const confirmScraperUpdate = async (match: any) => {
      const item = scraperCurrentItem.value
      if (!item || !window.electronAPI?.scraperDbApply || !isElectronEnvironment.value) return
      const rt = resourceType.value
      const scraperTable = RESOURCE_TYPE_TO_SCRAPER_TABLE[rt]
      const mainId = BaseResources.extractPrimitiveValue(item.id?.value ?? item.id)
      if (!mainId || !scraperTable || !match?.jsonData) {
        notify.toast('error', '刮削', '参数不完整')
        closeScraperDialog()
        return
      }
      try {
        const res = await window.electronAPI.scraperDbApply(scraperTable, mainId, match.jsonData)
        if (res?.ok) {
          const scraped = typeof match.jsonData === 'string' ? JSON.parse(match.jsonData) : match.jsonData
          for (const [key, value] of Object.entries(scraped)) {
            if (key === 'id' || SCRAPER_ONLY_KEYS.includes(key)) continue
            const f = item[key]
            const current = f && typeof f === 'object' && 'value' in f ? f.value : item[key]
            const isEmpty = current === null || current === undefined || current === ''
            if (isEmpty && value !== null && value !== undefined && value !== '') {
              if (f && typeof f === 'object' && 'value' in f) {
                f.value = value
              } else {
                item[key] = value
              }
            }
          }
          await saveData()
          notify.toast('success', '刮削', '补全成功')
        } else {
          notify.toast('error', '刮削', res?.message || '更新失败')
        }
      } catch (e: any) {
        notify.toast('error', '刮削', e?.message || '更新失败')
      }
      closeScraperDialog()
    }
    const closeScraperDialog = () => {
      showScraperDialog.value = false
      scraperMatches.value = []
      scraperCurrentItem.value = null
    }

    // 右键菜单与详情面板复用同一套逻辑：按 key 派发到 handleDetailActionImpl
    contextMenuHandlers.launch = (item: any) => handleDetailActionImpl('launch', item)
    contextMenuHandlers.launchWithLocale = (item: any) => handleDetailActionImpl('launchWithLocale', item)
    contextMenuHandlers.folder = (item: any) => handleDetailActionImpl('folder', item)
    contextMenuHandlers['screenshot-folder'] = (item: any) => handleDetailActionImpl('screenshot-folder', item)
    contextMenuHandlers.terminate = (item: any) => handleDetailActionImpl('terminate', item)
    contextMenuHandlers.edit = (item: any) => handleDetailActionImpl('edit', item)
    contextMenuHandlers.remove = (item: any) => handleDetailActionImpl('remove', item)

    // Round 4C: 视频显式“使用系统默认程序打开”（默认内置播放，外部打开作为显式操作保留）
    // 必须把原资源的 canonical resourcePath / storageBinding / id / name 完整传给
    // playVideoExternal，由 executeGuardedResourceAction 按稳定卷身份执行硬盘守卫并解析
    // 临时 resolvedPath；不得把 resolvedPath 写回资源，也不得绕过或重复调用守卫。
    contextMenuHandlers['openWithDefault'] = async (item: any) => {
      // canonical 路径：兼容 ResourceField.value 与普通值两种模型（不取已解析路径）
      const canonicalPath = getResourceFilePath(item)
      if (!canonicalPath) {
        notify.toast('error', '打开失败', '视频文件路径不存在')
        return
      }
      // 原资源身份字段：extractPrimitiveValue 递归兼容 ResourceField.value 与普通值
      const storageBinding = BaseResources.extractPrimitiveValue(item.storageBinding)
      const id = BaseResources.extractPrimitiveValue(item.id)
      const name = BaseResources.extractPrimitiveValue(item.name)
      await videoPlaybackComposable.playVideoExternal({
        name: name || '',
        filePath: canonicalPath,
        storageBinding: storageBinding ?? null,
        id: id ?? '',
      })
    }

    contextMenuHandlers.batchAddTag = () => handleBatchAddTag()
    contextMenuHandlers.batchDeleteTag = () => handleBatchDeleteTag()
    contextMenuHandlers.batchDelete = () => handleBatchDelete()
    // Phase 14: 分类管理
    contextMenuHandlers.manageCategories = (item: any) => openCategoryPickerForResource(item)
    contextMenuHandlers.batchAddCategory = () => openBatchCategoryPicker('batchAdd')
    contextMenuHandlers.batchRemoveCategory = () => openBatchCategoryPicker('batchRemove')

    // ==========================================================================
    // 第22阶段｜页面富集任务卸载失效与陈旧整页保存阻断
    // 六类富集作业统一生命周期门禁（generation/dispose/identity，最新批次胜出）。
    // onMounted 与 items.length watcher 只经由 runEnrichmentBatch 调度；
    // 每个 await 返回后必须验证 isCurrent(gen)，字段写入必须经 enrichment.commit
    // 身份门禁（只写当前 items 中同权威身份的实例），saveData 前必须再验证门禁。
    // ==========================================================================

    /**
     * 富集批次唯一执行器（最新批次胜出）。
     * beginBatch 递增 generation：任何一次新调度都使在途旧批次在下一个门禁处失效。
     * 失效批次不写字段、不发布筛选、不提醒、不 saveData、不 sqliteSavePageResources。
     */
    async function runEnrichmentBatch(): Promise<void> {
      const gen = enrichment.beginBatch()
      if (gen === null) return
      // 文件存在性检查
      await checkFileExistenceGated(gen)
      if (!enrichment.isCurrent(gen)) return
      // 自动计算资源大小
      await calculateResourceSizes(gen)
      if (!enrichment.isCurrent(gen)) return
      // 漫画/图片页：刷新所有未设置页数的资源的页数
      await calculateMangaPagesCounts(gen)
      if (!enrichment.isCurrent(gen)) return
      // 番剧页：刷新所有未设置视频数量的资源的视频数
      await calculateAnimeVideoCounts(gen)
      if (!enrichment.isCurrent(gen)) return
      // 视频页：刷新所有未知时长的视频（已有时长的不刷新）
      if (resourceType.value === 'Video') {
        void refreshUnknownVideoDurations(gen)
      }
      // 音频页：刷新所有未知时长的音频（已有时长的不刷新）
      if (resourceType.value === 'Audio' || pageConfig.value?.id === 'audio') {
        void refreshUnknownAudioDurations(gen)
      }
    }

    // 通用的文件存在性检查函数（批次门禁版；公开入口 checkFileExistence 在下方）
    const checkFileExistenceGated = async (gen: number): Promise<void> => {
      if (!enrichment.isCurrent(gen)) return
      if (!isElectronEnvironment.value || !window.electronAPI || !window.electronAPI.checkFileExists) {
        // 如果API不可用，默认设置为存在（同步路径同样经身份门禁提交）
        for (const item of items.value) {
          enrichment.commit(gen, item, (current) => setFileExists(current, true))
        }
        // 更新筛选器数量（仅当前有效批次）
        if (enrichment.isCurrent(gen) && filterComposable.extractAllFilters) {
          filterComposable.extractAllFilters()
          setTimeout(() => {
            if (!enrichment.isCurrent(gen)) return
            publishFilterData(filterComposable.getFilterData())
          }, 100)
        }
        return
      }

      let checkedCount = 0
      let missingCount = 0

      // 批次启动时快照目标资源；提交时按权威身份在当前 items 中重新定位，
      // 晚到结果绝不写入批次启动时捕获的旧对象本身
      const targets = items.value.slice()

      for (const item of targets) {
        // 门禁：批次失效（新批次启动或组件卸载）后立即停止
        if (!enrichment.isCurrent(gen)) return
        // 获取文件路径
        const filePath = getResourceFilePath(item)

        // 如果没有找到路径，标记为不存在
        if (!filePath) {
          enrichment.commit(gen, item, (current) => setFileExists(current, false))
          missingCount++
          checkedCount++
          continue
        }

        try {
          const result = await window.electronAPI.checkFileExists(filePath)
          // await 返回后验证批次仍有效，再经身份门禁写入
          if (!enrichment.isCurrent(gen)) return
          const exists = result.exists || false

          // 更新 fileExists 字段（仅当前 items 中同权威身份的实例）
          enrichment.commit(gen, item, (current) => setFileExists(current, exists))

          if (!exists) {
            missingCount++
          }
        } catch (error) {
          console.error('[GenericResourceView] 检测文件存在性失败:', error)
          if (!enrichment.isCurrent(gen)) return

          // 出错时标记为不存在
          enrichment.commit(gen, item, (current) => setFileExists(current, false))
          missingCount++
        }

        checkedCount++
      }

      // 门禁：批次失效后不显示晚到提醒、不发布陈旧筛选数据
      if (!enrichment.isCurrent(gen)) return

      // 如果有丢失的文件，显示提醒
      if (missingCount > 0) {
        notify.toast('warning', '文件检测完成', `检测到 ${missingCount} 个文件不存在`)
      }

      // 更新筛选器数量（特别是"丢失的资源"筛选器）
      if (filterComposable.extractAllFilters) {
        filterComposable.extractAllFilters()
        // 延迟更新筛选器数据，确保数据已提取；晚到发布被门禁拦截
        setTimeout(() => {
          if (!enrichment.isCurrent(gen)) return
          publishFilterData(filterComposable.getFilterData())
        }, 100)
      }
    }

    /**
     * 文件存在性检查公开入口（保持既有 (): Promise<void> 契约）：
     * 自成一批次，与 runEnrichmentBatch 共享同一 generation 语义（最新批次胜出）。
     */
    const checkFileExistence = async (): Promise<void> => {
      const gen = enrichment.beginBatch()
      if (gen === null) return
      await checkFileExistenceGated(gen)
    }

    // 自动计算资源大小（仅针对配置了 folderSize 且尚未有数据的资源；有值则不覆盖）
    const calculateResourceSizes = async (gen: number) => {
      if (!enrichment.isCurrent(gen)) return
      if (!isElectronEnvironment.value) {
        return
      }

      const cardConfig = ResourceClass.cardDisplayConfig ||
                        (typeof ResourceClass.getCardDisplayConfig === 'function'
                          ? ResourceClass.getCardDisplayConfig()
                          : null)
      if (cardConfig?.badge?.field !== 'folderSize') {
        return
      }

      // 筛选：有 resourcePath，且 folderSize 为 undefined、null 或 0 才计算
      const resourcesToCalculate = items.value.filter((item: any) => {
        const resourcePath = BaseResources.extractPrimitiveValue(
          item.resourcePath?.value || item.resourcePath || item.executablePath?.value || item.executablePath
        )
        if (!resourcePath || typeof resourcePath !== 'string' || !resourcePath.trim()) {
          return false
        }
        const folderSize = BaseResources.extractPrimitiveValue(item.folderSize?.value ?? item.folderSize)
        return folderSize === undefined || folderSize === null || folderSize === 0
      })

      if (resourcesToCalculate.length === 0) {
        return
      }

      // 计算与提交分离：batch 只负责探测，不再直接修改传入资源；
      // 每次探测前后验证 isCurrent，写入必须经 enrichment.commit 身份门禁
      const updatedCount = await calculateResourceSizesBatch(
        resourcesToCalculate,
        isElectronEnvironment.value,
        resourceType.value === 'Game', // 游戏类型计算文件夹大小
        undefined,
        {
          isAlive: () => enrichment.isCurrent(gen),
          commit: (resource, size) => enrichment.commit(gen, resource, (current) => updateResourceSize(current, size)),
        }
      )
      // 保存门禁：仅当前有效批次可触发整页保存
      if (updatedCount > 0 && enrichment.isCurrent(gen)) {
        await saveData()
      }
    }

    // 自动计算漫画/图片页数（仅针对配置了 pagesCount 且尚未有数据的资源；有值则不覆盖）
    const calculateMangaPagesCounts = async (gen: number) => {
      if (!enrichment.isCurrent(gen)) return
      if (!isElectronEnvironment.value || !window.electronAPI) {
        return
      }
      if (!window.electronAPI.listImageFiles && !window.electronAPI.listImageFilesInArchive) {
        return
      }

      const cardConfig = ResourceClass.cardDisplayConfig ||
                        (typeof ResourceClass.getCardDisplayConfig === 'function'
                          ? ResourceClass.getCardDisplayConfig()
                          : null)
      if (cardConfig?.badge?.field !== 'pagesCount') {
        return
      }

      // 筛选：有 resourcePath，且 pagesCount 为空（undefined、null 或 0）才计算
      const resourcesToCalculate = items.value.filter((item: any) => {
        const resourcePath = BaseResources.extractPrimitiveValue(
          item.resourcePath?.value || item.resourcePath
        )
        if (!resourcePath || typeof resourcePath !== 'string' || !resourcePath.trim()) {
          return false
        }
        const pagesCount = BaseResources.extractPrimitiveValue(item.pagesCount?.value ?? item.pagesCount)
        return pagesCount === undefined || pagesCount === null || pagesCount === 0
      })

      if (resourcesToCalculate.length === 0) {
        return
      }

      for (let i = 0; i < resourcesToCalculate.length; i++) {
        // 门禁：批次失效后立即停止
        if (!enrichment.isCurrent(gen)) return
        const item = resourcesToCalculate[i]
        const resourcePath = BaseResources.extractPrimitiveValue(
          item.resourcePath?.value || item.resourcePath
        )
        if (!resourcePath || typeof resourcePath !== 'string' || !resourcePath.trim()) continue
        try {
          let count = 0
          if (/\.(cbz|zip)$/i.test(resourcePath) && window.electronAPI.listImageFilesInArchive) {
            const resp = await window.electronAPI.listImageFilesInArchive(resourcePath)
            count = resp?.success && Array.isArray(resp.files) ? resp.files.length : 0
          } else {
            const resp = await window.electronAPI.listImageFiles(resourcePath)
            count = resp?.success && Array.isArray(resp.files) ? resp.files.length : 0
          }
          // await 返回后验证批次仍有效，再经身份门禁写入当前 items 中同身份实例
          if (!enrichment.isCurrent(gen)) return
          enrichment.commit(gen, item, (current) => {
            if (current.pagesCount && typeof current.pagesCount === 'object' && 'value' in current.pagesCount) {
              current.pagesCount.value = count
            } else if (current.pagesCount !== undefined) {
              current.pagesCount = count
            } else {
              current.pagesCount = count
            }
          })
        } catch (error) {
          console.warn('[GenericResourceView] 获取漫画页数失败:', error)
        }
        if (i < resourcesToCalculate.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 10))
          if (!enrichment.isCurrent(gen)) return
        }
      }
    }

    // 自动计算番剧/视频文件夹的视频数量（仅针对配置了 videoCount 且尚未有数据的资源；有值则不覆盖）
    const calculateAnimeVideoCounts = async (gen: number) => {
      if (!enrichment.isCurrent(gen)) return
      const cardConfig = ResourceClass.cardDisplayConfig ||
                        (typeof ResourceClass.getCardDisplayConfig === 'function'
                          ? ResourceClass.getCardDisplayConfig()
                          : null)
      if (cardConfig?.badge?.field !== 'videoCount') {
        return
      }

      // 筛选：有 resourcePath，且 videoCount 为空（undefined、null 或 0）才计算
      const resourcesToCalculate = items.value.filter((item: any) => {
        const resourcePath = BaseResources.extractPrimitiveValue(
          item.resourcePath?.value || item.resourcePath
        )
        if (!resourcePath || typeof resourcePath !== 'string' || !resourcePath.trim()) {
          return false
        }
        const videoCount = BaseResources.extractPrimitiveValue(item.videoCount)
        return videoCount === undefined || videoCount === null || videoCount === 0
      })

      if (resourcesToCalculate.length === 0) {
        return
      }

      for (let i = 0; i < resourcesToCalculate.length; i++) {
        // 门禁：批次失效后立即停止
        if (!enrichment.isCurrent(gen)) return
        const item = resourcesToCalculate[i]
        const resourcePath = BaseResources.extractPrimitiveValue(
          item.resourcePath?.value || item.resourcePath
        )
        if (!resourcePath || typeof resourcePath !== 'string' || !resourcePath.trim()) continue
        try {
          const folder = { ...item, folderPath: resourcePath }
          const folderVideos = await videoFolderComposable.getFolderVideos(folder)
          // await 返回后验证批次仍有效，再经身份门禁写入
          if (!enrichment.isCurrent(gen)) return
          const count = folderVideos?.length ?? 0
          enrichment.commit(gen, item, (current) => {
            current.videoCount = count
          })
        } catch (error) {
          console.warn('[GenericResourceView] 获取番剧视频数量失败:', error)
          if (!enrichment.isCurrent(gen)) return
          enrichment.commit(gen, item, (current) => {
            current.videoCount = 0
          })
        }
        if (i < resourcesToCalculate.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 10))
          if (!enrichment.isCurrent(gen)) return
        }
      }
    }

    /**
     * 刷新未知时长的视频（仅对 duration 为 0 或未设置的项更新，已有时长的不刷新）
     */
    const refreshUnknownVideoDurations = async (gen: number) => {
      const toUpdate = items.value.filter((item: any) => {
        const duration = BaseResources.extractPrimitiveValue(item.duration?.value ?? item.duration)
        return (duration === undefined || duration === null || duration === 0) && item.resourcePath != null
      })
      if (toUpdate.length === 0) return
      let updatedCount = 0
      for (const item of toUpdate) {
        // 门禁：批次失效后立即停止
        if (!enrichment.isCurrent(gen)) return
        const path = BaseResources.extractPrimitiveValue(item.resourcePath?.value || item.resourcePath)
        if (!path || typeof path !== 'string' || !path.trim()) continue
        try {
          const duration = await getVideoDuration(path)
          // await 返回后验证批次仍有效，再经身份门禁写入
          if (!enrichment.isCurrent(gen)) return
          if (duration > 0) {
            const committed = enrichment.commit(gen, item, (current) => {
              if (current.duration && typeof current.duration === 'object' && 'value' in current.duration) {
                current.duration.value = duration
              } else {
                current.duration = duration
              }
            })
            if (committed) updatedCount++
          }
        } catch (e) {
          console.warn('[GenericResourceView] 获取视频时长失败:', e)
        }
      }
      // 保存门禁：仅当前有效批次可触发整页保存
      if (updatedCount > 0 && enrichment.isCurrent(gen)) {
        await saveData()
      }
    }

    /**
     * 刷新未知时长的音频。
     *
     * 真实身份过滤：仅规范化 resourceType === 'audio' 的项进入探测——
     * audioFolder 等目录型资源（无论是否缺少 duration、是否存在 resourcePath）
     * 绝不把目录路径传给 getAudioDuration，也不会被动态添加 duration 或触发保存。
     * 支持 ResourceField 与普通值两种 resourceType 形式。
     *
     * single-flight（第22阶段）：probeKey → in-flight Promise。同一资源+路径的探测
     * 进行中时，后续批次复用同一 Promise（mounted 与 items.length watcher 可能先后
     * 触发，不重复 IPC）；settle 后条目立即移除（成功/失败都正确释放），由当前
     * 有效批次经门禁提交，失效批次的晚到结果被丢弃。
     */
    const refreshUnknownAudioDurations = async (gen: number) => {
      const toUpdate = items.value.filter((item: any) => {
        // 真实 audio 身份（规范化比较；audioFolder → canonical 'audioFolder' ≠ 'audio'）
        const rawType = BaseResources.extractPrimitiveValue(item.resourceType?.value ?? item.resourceType)
        if (normalizeResourceType(rawType) !== 'audio') return false
        const duration = BaseResources.extractPrimitiveValue(item.duration?.value ?? item.duration)
        return (duration === undefined || duration === null || duration === 0) && item.resourcePath != null
      })
      if (toUpdate.length === 0) return
      let updatedCount = 0
      for (const item of toUpdate) {
        // 门禁：批次失效（新批次启动或组件卸载）后立即停止
        if (!enrichment.isCurrent(gen)) return
        const path = BaseResources.extractPrimitiveValue(item.resourcePath?.value || item.resourcePath)
        if (!path || typeof path !== 'string' || !path.trim()) continue
        const rid = String(BaseResources.extractPrimitiveValue(item.id?.value ?? item.id) ?? '')
        const probeKey = `${rid}::${path}`
        // single-flight 复用：在途探测（无论由哪个批次发起）复用同一 Promise，不重复 IPC
        let probe = audioDurationInFlight.get(probeKey)
        if (!probe) {
          probe = getAudioDuration(path)
          audioDurationInFlight.set(probeKey, probe)
          // settle 后立即移除条目：成功/失败路径都正确释放（最终释放，独立于 dispose）
          probe.then(
            () => { audioDurationInFlight.delete(probeKey) },
            () => { audioDurationInFlight.delete(probeKey) }
          )
        }
        try {
          const duration = await probe
          // await 返回后验证批次仍有效，再经身份门禁写入
          if (!enrichment.isCurrent(gen)) return
          if (duration > 0) {
            const committed = enrichment.commit(gen, item, (current) => {
              if (current.duration && typeof current.duration === 'object' && 'value' in current.duration) {
                current.duration.value = duration
              } else {
                current.duration = duration
              }
            })
            if (committed) updatedCount++
          }
        } catch (e) {
          console.warn('[GenericResourceView] 获取音频时长失败:', e)
        }
      }
      // 保存门禁：仅当前有效批次可触发整页保存
      if (updatedCount > 0 && enrichment.isCurrent(gen)) {
        await saveData()
      }
    }

    // 监听请求更新游戏时长事件（实时更新总时长）
    const handleRequestUpdatePlaytime = (event: CustomEvent) => {
      const { gameId } = event.detail
      const resource = items.value.find((i: any) => (i.id?.value || i.id) === gameId)
      if (resource && gameRunningStore && gameInitialPlayTimes.value) {
        // 如果还没有保存初始值，先保存（第一次更新时）
        if (!gameInitialPlayTimes.value.has(gameId)) {
          const playTimeValue = BaseResources.extractPrimitiveValue(resource.playTime?.value || resource.playTime) || 0
          gameInitialPlayTimes.value.set(gameId, playTimeValue)
        }
        
        // 获取初始 playTime（启动时的值）
        const initialPlayTime = gameInitialPlayTimes.value.get(gameId) || 0
        // 计算当前总时长 = 初始时长 + 会话时长
        const totalPlayTime = gameRunningStore.getCurrentPlayTime(gameId, initialPlayTime)
        // 更新游戏时长（用于显示）
        if (resource.playTime && typeof resource.playTime === 'object' && 'value' in resource.playTime) {
          resource.playTime.value = totalPlayTime
        } else {
          resource.playTime = totalPlayTime
        }
      }
    }
    
    // 监听请求最终游戏时长事件（游戏结束时）
    const handleRequestFinalPlaytime = (event: CustomEvent) => {
      const { gameId } = event.detail
      const resource = items.value.find((i: any) => (i.id?.value || i.id) === gameId)
      if (resource && gameRunningStore && gameInitialPlayTimes.value) {
        // 获取初始 playTime（从保存的初始值获取，如果不存在则使用当前值）
        const currentPlayTime = BaseResources.extractPrimitiveValue(resource.playTime?.value || resource.playTime) || 0
        const initialPlayTime = gameInitialPlayTimes.value.get(gameId) || currentPlayTime
        // 计算最终总时长
        const totalPlayTime = gameRunningStore.getCurrentPlayTime(gameId, initialPlayTime)
        // 更新并保存
        if (resource.playTime && typeof resource.playTime === 'object' && 'value' in resource.playTime) {
          resource.playTime.value = totalPlayTime
        } else {
          resource.playTime = totalPlayTime
        }
        // 清除保存的初始值
        gameInitialPlayTimes.value.delete(gameId)
        
        // 注意：这里不调用保存方法，因为 GenericResourceView 是通用组件，保存逻辑由上层管理
        // 如果需要保存，可以通过事件通知上层组件
      }
    }

    /**
     * Round 22C6：作用域感知的统一刷新（薄适配）。
     * 资源读取/水合/提交唯一实现位于 useResourceCollection：
     * - 普通分类页：collection.loadData(pageId)（sqliteGetPageData）→ loadFolders → refreshFolderChildCounts。
     * - folderWindowScope：仅 collection.loadScoped(folderId)，只刷新该文件夹直接子资源；
     *   禁止 sqliteGetPageData，禁止写入整个分类，不加载文件夹列表，不刷新整个分类。
     */
    async function reloadCurrentView() {
      if (isFolderWindow.value) {
        const scope = props.folderWindowScope
        if (!scope || !scope.folderId) return
        await collection.loadScoped(scope.folderId)
        return
      }
      // 普通分类页
      await collection.loadData(pageConfig.value?.id ?? '')
      await loadFolders()
      await refreshFolderChildCounts()
    }

    onMounted(async () => {
      // Phase 12: 订阅跨窗口收藏广播（主窗口与文件夹窗口两种 shell 均生效；
      // 必须在 scoped 分支 return 之前注册，onBeforeUnmount 释放）
      disposeFavoriteChanged = onFavoriteChanged(handleFavoriteBroadcast)

      // 1. 加载页面数据（Round 22C6：读取/水合/提交唯一实现位于 useResourceCollection）
      const pageId = pageConfig.value?.id
      if (!pageId) {
        throw new Error('[GenericResourceView] 没有 pageId，无法加载数据')
      }
      try {
        if (isFolderWindow.value) {
          // scoped mode — load only folder children；与既有语义一致：不加载文件夹列表、
          // 不消费深链、不加载分页设置、不注册主窗口监听（原 scoped 分支同样提前 return）
          const scope = props.folderWindowScope!
          await collection.loadScoped(scope.folderId)
          return
        } else {
          // Normal mode
          await collection.loadData(pageId)
        }
      } catch (error) {
        // Round 5B-Fix 5：不输出错误堆栈（含本地路径），只保留受控错误日志
        console.error(`[GenericResourceView] 页面数据加载失败:`, error)
        throw error
      }
      // Phase 19 Round 2: 数据加载完成后消费统一深链（resource/folder/mediaGroup）
      if (hasRouterContext && route) {
        consumeUnifiedDeepLink(pageConfig.value?.id || '', (route.query || {}) as Record<string, unknown>)
      }
      // 加载文件夹数据（第8阶段）
      loadFolders().then(() => refreshFolderChildCounts())

      // 3. 加载分页设置
      await resourcePage.loadPaginationSettings(pageId)

      // 4. 注册事件监听器（进程结束事件精确退订：保存 unsubscribe 句柄）
      if (isElectronEnvironment.value && window.electronAPI && window.electronAPI.onGameProcessEnded) {
        gameProcessEndedUnsubscribe = window.electronAPI.onGameProcessEnded((_event: unknown, data: GameProcessEndedEventPayload) => {
          handleGameProcessEnded(data)
        })
      }

      // 游戏页：注册全局截图快捷键（与 GameView 一致）
      if (gameScreenshotComposable?.takeScreenshot && isElectronEnvironment.value && window.electronAPI?.onGlobalScreenshotTrigger) {
        window.electronAPI.onGlobalScreenshotTrigger(() => {
          gameScreenshotComposable.takeScreenshot()
        })
        // 向主进程注册截图快捷键（否则按键无反应）
        if (gameScreenshotComposable.initializeGlobalShortcut) {
          gameScreenshotComposable.initializeGlobalShortcut().then(() => {
          }).catch((e: any) => {
            console.warn('[GenericResourceView] initializeGlobalShortcut 失败:', e)
          })
        } else {
          console.warn('[GenericResourceView] 无 initializeGlobalShortcut，截图键将不会注册')
        }
      } else {
        console.warn('[GenericResourceView] 未注册截图监听，条件不满足')
      }
      
      // 注册游戏时长更新事件监听器（用于实时更新总时长）
      window.addEventListener('game-request-update-playtime', handleRequestUpdatePlaytime as EventListener)
      window.addEventListener('game-request-final-playtime', handleRequestFinalPlaytime as EventListener)
      
      // 启动定时器，定期触发行时长更新（每1秒）（凡使用 launchExecutable 的页面都参与）
      playtimeUpdateTimer = setInterval(() => {
        if (supportsRunningTracking.value) {
          const runningIds = gameRunningStore.runningGameIds
          if (runningIds && runningIds.length > 0) {
            runningIds.forEach((resourceId: string) => {
              const event = new CustomEvent('game-request-update-playtime', {
                detail: { gameId: resourceId }
              })
              window.dispatchEvent(event)
            })
          }
        }
      }, 1000) // 每1秒更新一次
      
      // 组件挂载后自动运行富集批次（第22阶段：统一门禁 runEnrichmentBatch；最新批次胜出）
      // 注意：数据加载在前面已经处理了，这里的 items.value 检查是为了处理传入 props.items 的情况
      if (items.value && items.value.length > 0) {
        await runEnrichmentBatch()
      }
    })
    
    // 组件卸载前清理事件监听器
    onBeforeUnmount(() => {
      // Round 22C6: 作废旧请求，防 dispose 后晚到写入 items/flags/回调（幂等）
      collection.dispose()
      // Round 22C8: 释放详情控制器（清理 open 与 selectedItem；之后 show/close 无副作用）
      detailPanel.dispose()
      // Round 22C9: 释放详情预览 loader（作废 pending 请求并停止 watcher；
      // 之后晚到结果无任何 UI 或资源字段写入）
      previewLoader.dispose()
      // PLAN-030: 释放漫画查看器会话（作废 pending 页面加载；之后晚到结果无任何写入）
      comicViewerSession.dispose()
      // 第22阶段：作废全部在途页面富集批次（幂等）——晚到的文件存在性/大小/页数/
      // 视频数/时长结果不写旧对象、不写当前 items、不发布陈旧筛选、不显示晚到提醒、
      // 不 saveData、不 sqliteSavePageResources；后续调度 beginBatch 返回 null
      enrichment.dispose()
      // 第21阶段 Round 3 v3：注销 import context
      if (unregisterImportContext) { try { unregisterImportContext() } catch (_) {} }
      // Phase 19 Round 2: disposed 作废旧异步操作
      deepLinkDisposed = true
      ++deepLinkOpId
      resetActiveRecFolder()
      // Phase 15: dispose descendant scan engine so late results don't write after unmount
      descendantScan.dispose()
      // Phase 10: 标记 disposed 并使 token 失效
      disposeExpansion()

      // Phase 12: 释放收藏广播订阅与语言切换 watcher
      if (disposeFavoriteChanged) {
        try { disposeFavoriteChanged() } catch (_) { /* 忽略 */ }
        disposeFavoriteChanged = null
      }
      if (typeof (filterComposable as any).stopLocaleWatch === 'function') {
        try { (filterComposable as any).stopLocaleWatch() } catch (_) { /* 忽略 */ }
      }

      window.removeEventListener('game-request-update-playtime', handleRequestUpdatePlaytime as EventListener)
      window.removeEventListener('game-request-final-playtime', handleRequestFinalPlaytime as EventListener)
      // 进程结束事件：精确退订（幂等，不 removeAllListeners）
      if (gameProcessEndedUnsubscribe) {
        gameProcessEndedUnsubscribe()
        gameProcessEndedUnsubscribe = null
      }
      // 清理定时器
      if (playtimeUpdateTimer) {
        clearInterval(playtimeUpdateTimer)
        playtimeUpdateTimer = null
      }
      // 游戏页：移除全局截图监听
      if (isElectronEnvironment.value && window.electronAPI?.removeGlobalScreenshotListener) {
        window.electronAPI.removeGlobalScreenshotListener()
      } else if (isElectronEnvironment.value && window.electronAPI?.removeAllListeners) {
        window.electronAPI.removeAllListeners('global-screenshot-trigger')
      }
    })


    // Phase 10: 页面切换时折叠展开文件夹
    watch(
      () => [pageConfig.value?.id, resourceType.value] as const,
      () => { collapseFolder() }
    )

    // Phase 12: "仅看收藏"激活时折叠已展开的文件夹（文件夹卡整体隐藏）
    watch(favoritesFilterActive, (active) => {
      if (active) {
        try { collapseFolder() } catch (_) { /* 忽略 */ }
      }
    })

    // 监听 items 变化，当数据更新时自动运行富集批次。
    // 第22阶段：与 onMounted 共用唯一执行器 runEnrichmentBatch（最新批次胜出）：
    // 本 watcher 触发的批次使在途旧批次在下一个门禁处失效；卸载后 beginBatch 返回 null，
    // 延迟回调晚到也不会调度任何作业。
    watch(
      () => items.value.length,
      async (newLength, oldLength) => {
        // 只在数据从空变为有数据，或者数据数量变化时检查
        if (newLength > 0 && (oldLength === 0 || newLength !== oldLength)) {
          // 延迟一点执行，确保数据已经更新完成
          await new Promise(resolve => setTimeout(resolve, 100))
          await runEnrichmentBatch()
        }
      },
      { immediate: false }
    )
    
    // 详情面板类型（计算属性）- 完全从资源的配置中读取
    const detailPanelType = computed(() => {
      // 从当前选中资源的配置中读取
      if (resourcePage.selectedItem.value) {
        const selectedItem = resourcePage.selectedItem.value
        const ResourceClass = selectedItem.constructor
        const config = ResourceClass?.detailPanelConfig
        
        // 如果配置中有 type 字段，使用配置的 type
        if (config?.type) {
          return config.type
        }
      }
      
      // 如果配置中没有 type，返回默认值（DetailPanel 需要 type prop）
      return 'game'
    })
    
    // 计算是否应该显示预览（从配置的 previewArea 读取：useSelfFolder = 资源自身文件夹，useScreenshotFolder = 游戏截图文件夹）
    const shouldShowPreview = computed(() => {
      if (!resourcePage.selectedItem.value) return false
      const selectedItem = resourcePage.selectedItem.value
      const ResourceClass = selectedItem.constructor
      const config = ResourceClass?.detailPanelConfig
      const area = config?.previewArea
      return area === 'useSelfFolder' || area === 'useScreenshotFolder'
    })

    // 番剧详情页是否显示视频列表（用于替换视频页时展示集数，包含空列表时显示“未找到视频”）
    const isAnimeWithFolderVideos = computed(() => {
      if (resourceType.value !== 'Anime') return false
      const item = resourcePage.selectedItem.value
      return !!item && Array.isArray(item.folderVideos)
    })

    // 播放番剧文件夹中的视频
    const playFolderVideo = async (video: { name: string; path: string }) => {
      try {
        if (window.electronAPI?.checkFileExists) {
          const result = await window.electronAPI.checkFileExists(video.path)
          if (!result?.exists) {
            notify.toast('error', '播放失败', `番剧文件不存在: ${video.name}`)
            return
          }
        }
        const saveManagerModule = await import('../utils/SaveManager.ts')
        const settings = await saveManagerModule.default.loadSettings()
        // Round 4C: 视频默认内置播放；仅当显式设置为 external 时才用系统默认程序
        const playMode = settings?.videoPlayMode === 'external' ? 'external' : 'internal'
        if (playMode === 'internal') {
          await videoPlaybackComposable.playVideoInternal({ name: video.name, filePath: video.path })
        } else {
          await videoPlaybackComposable.playVideoExternal({ name: video.name, filePath: video.path })
        }
        notify.toast('success', '播放成功', `正在播放: ${video.name}`)
      } catch (error: any) {
        console.error('[GenericResourceView] 播放番剧视频失败:', error)
        notify.toast('error', '播放失败', `播放失败: ${error?.message || '未知错误'}`)
      }
    }

    // 番剧视频缩略图 URL（FolderVideosGrid 使用）
    const getThumbnailUrlForFolderVideo = (thumbnail: string) => {
      return videoThumbnailComposable.getThumbnailUrl(thumbnail)
    }

    const handleFolderVideoThumbnailError = (event: Event) => {
      videoThumbnailComposable.handleThumbnailError(event)
    }

    // 为番剧文件夹中的视频生成缩略图
    const generateFolderVideoThumbnail = async (video: { name: string; path: string; thumbnail?: string; isGeneratingThumbnail?: boolean }, index: number) => {
      const selectedItem = resourcePage.selectedItem.value
      if (!selectedItem) return
      try {
        video.isGeneratingThumbnail = true
        const folderName = BaseResources.extractPrimitiveValue(selectedItem.name?.value || selectedItem.name) || '未知'
        const cleanFolderName = folderName.replace(/[^\w\u4e00-\u9fa5\-_]/g, '_')
        const videoFileName = video.path.split(/[\\/]/).pop() || ''
        const nameWithoutExt = videoFileName.replace(/\.[^/.]+$/, '')
        const cleanVideoName = nameWithoutExt.replace(/[^\w\u4e00-\u9fa5\-_]/g, '_')
        const maxNumber = await videoThumbnailComposable.getMaxFolderVideoThumbnailNumber(cleanFolderName, cleanVideoName)
        const thumbnailFilename = `${cleanFolderName}/${cleanVideoName}_cover_${maxNumber + 1}.jpg`
        if (video.thumbnail?.trim()) {
          await videoThumbnailComposable.deleteOldThumbnail(video.thumbnail)
        }
        const thumbnailPath = await videoThumbnailComposable.generateThumbnailForFolderVideo(video.path, thumbnailFilename)
        if (thumbnailPath) {
          video.thumbnail = thumbnailPath
          const videoInList = selectedItem.folderVideos?.[index]
          if (videoInList) videoInList.thumbnail = thumbnailPath
          const originalItem = items.value.find((i: any) => (i.id?.value || i.id) === (selectedItem.id?.value || selectedItem.id))
          if (originalItem?.folderVideos?.[index]) {
            originalItem.folderVideos[index].thumbnail = thumbnailPath
          }
          try {
            await saveData()
          } catch (e) {
            console.warn('[GenericResourceView] 保存番剧缩略图失败:', e)
          }
          notify.toast('success', '生成成功', `缩略图已生成: ${video.name}`)
        } else {
          notify.toast('error', '生成失败', '无法生成缩略图，请检查视频文件是否有效')
        }
      } catch (error: any) {
        console.error('[GenericResourceView] 生成番剧视频缩略图失败:', error)
        notify.toast('error', '生成失败', `生成缩略图失败: ${error?.message || '未知错误'}`)
      } finally {
        video.isGeneratingThumbnail = false
      }
    }

    const handleRandomizeThumbnail = async (key: string, formData: any, updateThumbnail: (path: string) => void) => {
      try {
        const filePath = formData?.resourcePath
        if (!filePath) {
          notify.toast('warning', '提示', '请先选择视频文件')
          return
        }
        
        const videoName = formData?.name || ''
        const currentThumbnail = formData?.thumbnail || ''

        const thumb = await videoThumbnailComposable.generateThumbnail(filePath, videoName, currentThumbnail)

        if (thumb) {
          if (updateThumbnail) {
            updateThumbnail(thumb)
          }
          notify.toast('success', '设置成功', '已生成随机封面')
        } else {
          notify.toast('warning', '提示', '生成缩略图失败')
        }
      } catch (error: any) {
        console.error('生成随机缩略图失败:', error)
        notify.toast('error', '错误', `生成缩略图失败: ${error.message || '未知错误'}`)
      }
    }
    
    // Round 22C8：已删除 showDetailDialog→showDetailModal 的 watcher 镜像
    // （showDetailModal 现为 controller 打开 Ref 的只读 computed 适配）；
    // 打开右栏的桥接已收敛到 detailPanel 的显式 onOpened 回调。

    // Round 5B-Fix 2：右侧面板开关（toggle/Escape/遮罩）——关闭右侧面板同时关闭资源详情，
    // 保持左右辅助区一致的 隐藏/恢复/Escape/遮罩 契约。
    // 单向契约：open=true 只开右栏，不凭空创建 selectedItem/详情；open=false
    // 先写 right=false 再 closeDetail（同一 controller）。
    function onRightPanelToggle(open: boolean) {
      setWorkspaceRightOpen(open)
      if (!open && detailPanel.showDetailDialog.value) {
        detailPanel.closeDetail()
      }
    }
    // Round 22C9：详情预览加载（图片目录/CBZ/截图/Anime folderVideos/图片设置/
    // detailPages 提交/资源字段回写）已整体收敛到 useResourceViewers（previewLoader）。
    // GRV 不再保留第二套 generation 或晚到提交链；模板继续只读消费 detailPages 与分页结果。
    // 注意：resolveImage 和 handleImageError 来自 imageCacheComposable（通过 ...imageCacheComposable 展开）
    // 不需要单独定义，完全复刻 ImageView.vue 的方式
    
    // PLAN-030：详情预览点击只计算实际索引并准备 album/pages 快照，
    // 然后调用漫画查看器会话的显式 handoff（openFromPreview 原子提交并
    // 经注入回调保持浏览 activity/save，非致命失败不破坏查看器会话）。
    const handleDetailPageClick = (index: number) => {
      // 计算实际索引（考虑分页，使用 composable 的 detailCurrentPageStartIndex）
      const actualIndex = imagePagesComposable.detailCurrentPageStartIndex.value + index
      comicViewerSession.openFromPreview({
        album: resourcePage.selectedItem.value,
        pages: detailPages.value,
        initialPageIndex: actualIndex,
      })
    }
    
    // 处理分页变化
    const handleDetailPageChange = (page: number) => {
      imagePagesComposable.jumpToPageGroup(page)
    }

    // FunGrid 布局相关计算属性
    const displayLayoutConfig = pageConfig.value?.displayLayoutConfig || { minWidth: 200, maxWidth: 400 }

    const displayLayoutBaseWidth = computed(() => {
      // 使用 maxWidth 作为基础宽度，如果没有则使用默认值
      return displayLayoutConfig.maxWidth || 400
    })

    const displayLayoutMinWidth = computed(() => {
      // 使用 minWidth 作为最小缩放宽度
      return displayLayoutConfig.minWidth || 100
    })

    const displayLayoutMaxWidth = computed(() => {
      // 使用 maxWidth 作为最大缩放宽度
      return displayLayoutConfig.maxWidth || undefined
    })

    // 从 layoutStyles 中提取额外的样式（如 justifyContent）
    const customLayoutStyle = computed(() => {
      const layoutStyles = (resourcePage as any).layoutStyles
      if (!layoutStyles) return undefined
      
      const custom: Record<string, string> = {}
      // layoutStyles 是 computed，需要访问 .value
      const styles = layoutStyles.value || layoutStyles
      
      if (styles && typeof styles === 'object' && 'justifyContent' in styles) {
        custom.justifyContent = styles.justifyContent as string
      }
      return Object.keys(custom).length > 0 ? custom : undefined
    })

    // Round 23D 阶段一（第一个内部步骤）：资源与文件夹同网格集合壳。
    // hasVisibleFolders 是“可见文件夹”唯一权威谓词（收藏过滤隐藏文件夹不计入）；
    // mountCollection 与 BaseView 的 has-visible-content 共用同一事实。
    const hasVisibleFolders = computed(() => !favoritesFilterActive.value && (folderComposable.folders.value?.length ?? 0) > 0)
    const mountCollection = computed(() => (resourcePage.paginatedItems.value?.length ?? 0) > 0 || hasVisibleFolders.value)
    // 资源卡唯一身份 key 解析器（保留现有规范 id 语义）。
    const resourceItemKey = (item: BaseResources): string => String(item.id?.value ?? item.id)
    // Round 23D 阶段一内部第二个步骤：资源集合只接受 grid/list 两个真实表现模式；
    // collectionViewMode 把三态 viewMode 约束为 ResourceLibraryCollection 需要的二态（groups 走 FunGrid，不进入集合壳）。
    const collectionViewMode = computed<'grid' | 'list'>(() => (viewMode.value === 'list' ? 'list' : 'grid'))

    // 处理灵活工具栏按钮点击
    const handleButtonClick = async (item: any) => {
      // 支持直接调用 showAddDialogHandler 和其他预设方法
      if (item.action === 'toggleGridList') {
        toggleGridList()
      } else if (item.action === 'toggleViewMode') {
        toggleViewMode()
      } else if (item.action === 'showGroupCreateDialog') {
        showGroupCreateDialog.value = true
      } else if (item.action === 'showAddDialog') {
        resourcePage.showAddDialogHandler()
      } else if (item.action === 'filterBySearch') {
        // 搜索操作不需要额外处理，搜索框已经绑定了 searchQuery
      } else if (item.action === 'showBatchImportDialog') {
        // 第21阶段 Round 3：委托给唯一 BatchImportCoordinator（完整扫描→导入链路）
        clearPendingFolderContext()

        if (!isElectronEnvironment.value || !window.electronAPI) {
          notify.toast('error', '操作失败', '当前环境不支持此功能')
          return
        }

        // 捕获当前 pageId（FolderWindow 可能切换，但按钮点击时锁定）
        const pageId = currentPageId.value || pageConfig.value?.id || ''
        // v10：文件夹目标解析（文件夹窗口 → folderWindowScope.folderId；普通页 → pendingFolderContext）
        const folderTarget = resolveImportFolderTarget()
        const capturedFolderId = folderTarget?.targetFolderId
        const capturedSyncTags = folderTarget?.syncFolderTags
        const capturedFolderTags = folderTarget?.folderTags

        batchImportCoordinator.openForResourcePage({
          pageId,
          resourceType: resourceType.value,
          existingItems: items, saveData, notify,
          targetFolderContext: folderTarget
            ? { targetFolderId: capturedFolderId, syncFolderTags: capturedSyncTags, folderTags: capturedFolderTags }
            : null,
          mgPageId: pageId,
          onCleanup: () => { pendingFolderContext.value = null },
          onImported: async (_summary: BatchImportSummary) => {
            await reloadCurrentView()
            if (capturedFolderId) {
              folderTree?.refreshNode?.(capturedFolderId)
            }
            pendingFolderContext.value = null
          },
        })
      } else if (item.action === 'showBookmarkImportDialog') {
        showBookmarkImportDialog.value = true
      }
    }

    // 关闭书签导入对话框
    const closeBookmarkImportDialog = () => {
      showBookmarkImportDialog.value = false
    }

    // 第21阶段 Round 3：批量导入由 App.vue 的 BatchImportCoordinator 统一管理
    // （不再在本组件内持有独立的 BatchImportDialog 或 useBatchImport 实例）

    // Phase 16: Group handlers
    // Phase 16: computed candidates for change-main picker
    const changeMainCandidates = computed(() => {
      if (!selectedGroup.value) return []
      return selectedGroup.value.members.filter(m =>
        m.resourceType === 'video' && m.role !== 'main'
      )
    })

    async function handleGroupChangeMain() {
      if (!selectedGroup.value || groupMutating.value) return
      if (changeMainCandidates.value.length === 0) { notify.toast('warning', '', t('mediaGroups.noAlternateVideo')); return }
      changeMainSelected.value = ''
      showGroupChangeMainPicker.value = true
    }

    async function handleGroupChangeMainConfirm() {
      if (!selectedGroup.value || !changeMainSelected.value || groupMutating.value) return
      groupMutating.value = true
      try {
        const r = await mg.changeMain(selectedGroup.value.id, changeMainSelected.value, selectedGroup.value.version)
        if (!r.ok) {
          if (r.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('mediaGroups.versionConflict'))
          else notify.toast('error', '', r.message || t('mediaGroups.genericError'))
          return
        }
        showGroupChangeMainPicker.value = false
        const g = await mg.fetchGroup(selectedGroup.value.id)
        if (g) selectedGroup.value = g
        mg.fetchGroups(currentPageId.value)
      } finally { groupMutating.value = false }
    }

    async function handleGroupAddMember() {
      if (!selectedGroup.value || groupMutating.value) return
      showGroupAddMemberPicker.value = true
      addMemberSelected.value = ''
      addMemberRole.value = 'cover'
      mg.refreshUngrouped(currentPageId.value)
    }

    async function handleGroupAddMemberConfirm() {
      if (!addMemberCanConfirm.value) return
      if (!selectedGroup.value || !addMemberSelected.value || groupMutating.value) return
      const [rt, rid] = addMemberSelected.value.split('::')
      if (!rt || !rid) return
      const identity = normalizeMediaResourceIdentity(rt)
      if (!identity) return
      const roles = getCompatibleRolesForAddMember(identity)
      if (roles.length === 0 || !roles.includes(addMemberRole.value)) return
      groupMutating.value = true
      try {
        const r = await mg.addMember(selectedGroup.value.id, rt, rid, addMemberRole.value, selectedGroup.value.version)
        if (!r.ok) {
          if (r.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('mediaGroups.versionConflict'))
          else if (r.code === 'RESOURCE_ALREADY_GROUPED') notify.toast('warning', '', t('mediaGroups.alreadyGrouped'))
          else notify.toast('error', '', r.message || t('mediaGroups.genericError'))
          return
        }
        showGroupAddMemberPicker.value = false
        const g = await mg.fetchGroup(selectedGroup.value.id)
        if (g) selectedGroup.value = g
        mg.fetchGroups(currentPageId.value)
        mg.fetchUngrouped(currentPageId.value)
      } finally { groupMutating.value = false }
    }

    async function handleGroupRemoveMember(memberId: string) {
      if (!selectedGroup.value || groupMutating.value) return
      groupMutating.value = true
      try {
        const r = await mg.removeMember(selectedGroup.value.id, memberId, selectedGroup.value.version)
        if (!r.ok) {
          if (r.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('mediaGroups.versionConflict'))
          else if (r.code === 'MAIN_CANNOT_BE_REMOVED') notify.toast('warning', '', t('mediaGroups.mainCannotBeRemoved'))
          else notify.toast('error', '', r.message || t('mediaGroups.genericError'))
          return
        }
        const g = await mg.fetchGroup(selectedGroup.value.id)
        if (g) selectedGroup.value = g
        mg.fetchGroups(currentPageId.value)
        mg.fetchUngrouped(currentPageId.value)
      } finally { groupMutating.value = false }
    }

    async function handleGroupPlay() {
      if (!selectedGroup.value || !selectedGroup.value.hasMain) {
        notify.toast('warning', '', t('mediaGroups.mainMissingCannotPlay')); return
      }
      const mainMember = selectedGroup.value.members.find(m => m.role === 'main')
      if (!mainMember) { notify.toast('error', '', t('mediaGroups.mainResourceNotFound')); return }

      const resourceId = mainMember.resourceId
      const canonicalIdentity = normalizeMediaResourceIdentity(mainMember.resourceType)
      if (!canonicalIdentity) { notify.toast('error', '', t('mediaGroups.mainResourceNotFound')); return }

      // Step 1: search current items by canonical identity + resourceId
      let item = items.value.find((it: any) => {
        const id = it.id?.value || it.id
        const itIdentity = normalizeMediaResourceIdentity(it.resourceType?.value || it.resourceType)
        return id === resourceId && itIdentity === canonicalIdentity
      })

      // Step 2: fallback SQLite lookup using shared pageId mapping
      if (!item) {
        try {
          const api = (window as any).electronAPI
          const pid = resolveMediaPageId(canonicalIdentity)
          if (pid && api?.sqliteGetPageData) {
            const data = await api.sqliteGetPageData(pid)
            if (data?.ok && Array.isArray(data.data)) {
              const raw = data.data.find((r: any) =>
                r.id === resourceId && normalizeMediaResourceIdentity(r.resourceType) === canonicalIdentity
              )
              if (raw) {
                const ResourceClass = getResourceClassForItem(raw)
                if (ResourceClass) {
                  item = ResourceClass.fromJSON ? ResourceClass.fromJSON(raw) : new ResourceClass(raw)
                }
              }
            }
          }
        } catch (_) {}
      }

      if (!item) { notify.toast('error', '', t('mediaGroups.mainResourceNotFound')); return }

      try {
        const result = await executeActionHandler(item, {
          isElectronEnvironment: isElectronEnvironment.value,
          updateResource: updateResource,
        })
        if (!result.ok) {
          notify.toast('error', '', result.code || t('mediaGroups.playFailed'))
        }
      } catch (e: any) {
        notify.toast('error', '', e?.message || t('mediaGroups.playFailed'))
      }
    }

    const MERGE_LIMIT = 200

    async function handleGroupMerge() {
      if (!selectedGroup.value || groupMutating.value) return
      mergeOffset.value = 0
      mergeSourceGroups.value = []
      showGroupMergeDialog.value = true
      await loadMergeCandidates()
    }

    async function loadMergeCandidates() {
      if (!selectedGroup.value || mergeLoading.value) return
      mergeLoading.value = true
      try {
        const api = (window as any).electronAPI
        if (!api) return
        const r = await api.mediaGroupList({ pageId: selectedGroup.value.pageId, limit: MERGE_LIMIT, offset: mergeOffset.value })
        if (r?.ok && Array.isArray(r.data)) {
          const existing = new Set(mergeSourceGroups.value.map(g => g.id))
          const newItems = r.data.filter((g: any) => g.id !== selectedGroup.value!.id && !existing.has(g.id))
          mergeSourceGroups.value = [...mergeSourceGroups.value, ...newItems]
          mergeHasMore.value = r.data.length >= MERGE_LIMIT
          mergeOffset.value += r.data.length
        }
      } catch (_) {} finally { mergeLoading.value = false }
    }

    function handleMergeLoadMore() { loadMergeCandidates() }
    function roleKey(r: string): string {
      const m: Record<string,string> = { main:'mainResource', cover:'cover', alternateVideo:'alternateVideo', gallery:'gallery', subtitle:'subtitle', audioTrack:'audioTrack', attachment:'attachment' }
      return m[r] || r
    }

    async function handleGroupMergeConfirm(payload: { sourceGroupIds: string[]; expectedVersions: Record<string, number> }) {
      if (!selectedGroup.value || groupMutating.value) return
      if (!payload.sourceGroupIds || payload.sourceGroupIds.length === 0) return
      groupMutating.value = true
      try {
        const r = await mg.mergeGroups(
          payload.sourceGroupIds,
          selectedGroup.value.id,
          payload.expectedVersions
        )
        if (!r.ok) {
          if (r.code === 'VERSION_CONFLICT') { notify.toast('warning', '', t('mediaGroups.versionConflict')); return }
          notify.toast('error', '', r.message || t('mediaGroups.genericError'))
          return
        }
        showGroupMergeDialog.value = false
        mergeSourceGroups.value = []
        const g = await mg.fetchGroup(selectedGroup.value.id)
        if (g) selectedGroup.value = g
        mg.fetchGroups(currentPageId.value)
        mg.fetchUngrouped(currentPageId.value)
      } catch (e: any) {
        notify.toast('error', '', e?.message || t('mediaGroups.genericError'))
      } finally { groupMutating.value = false }
    }

    async function handleGroupSplit() {
      if (!selectedGroup.value || groupMutating.value) return
      if (selectedGroup.value.members.length <= 1) {
        notify.toast('warning', '', t('mediaGroups.cannotSplitSingle'))
        return
      }
      showGroupSplitDialog.value = true
    }

    async function handleGroupSplitConfirm(payload: { memberIds: string[]; newMainMemberId: string; originalReplacementMainMemberId?: string; expectedVersion: number }) {
      if (!selectedGroup.value || groupMutating.value) return
      groupMutating.value = true
      try {
        const r = await mg.splitGroup(
          selectedGroup.value.id,
          payload.memberIds,
          payload.newMainMemberId,
          payload.expectedVersion,
          payload.originalReplacementMainMemberId
        )
        if (!r.ok) {
          if (r.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('mediaGroups.versionConflict'))
          else notify.toast('error', '', r.message || t('mediaGroups.genericError'))
          return
        }
        showGroupSplitDialog.value = false
        const g = await mg.fetchGroup(selectedGroup.value.id)
        if (g) selectedGroup.value = g
        mg.fetchGroups(currentPageId.value)
        mg.fetchUngrouped(currentPageId.value)
      } finally { groupMutating.value = false }
    }

    async function handleGroupDissolve() {
      if (!selectedGroup.value || groupMutating.value) return
      const confirmed = confirm(t('mediaGroups.confirmDissolve'))
      if (!confirmed) return
      groupMutating.value = true
      try {
        const r = await mg.dissolveGroup(selectedGroup.value.id, selectedGroup.value.version)
        if (!r.ok) {
          if (r.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('mediaGroups.versionConflict'))
          else notify.toast('error', '', r.message || t('mediaGroups.genericError'))
          return
        }
        showGroupDetailPanel.value = false
        selectedGroup.value = null
        mg.fetchGroups(currentPageId.value)
        mg.refreshUngrouped(currentPageId.value)
      } finally { groupMutating.value = false }
    }

    function handleGroupCreated() {
      mg.fetchGroups(currentPageId.value)
      mg.refreshUngrouped(currentPageId.value)
    }

    // 第21阶段 Round 3：关闭/确认已由 BatchImportCoordinator 统一处理
    // （不再需要 closeBatchImportDialog / handleBatchImportConfirm）

    // 处理书签导入确认
    const handleBookmarkImportConfirm = async (bookmarks: any[]) => {
      if (bookmarks.length === 0) {
        notify.toast('warning', '提示', '请至少选择一个书签')
        return
      }

      try {
        let addedCount = 0
        let failedCount = 0

        for (const bookmark of bookmarks) {
          // 创建网站资源数据
          const resourceData: any = {
            id: `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            resourceType: 'website',
            name: bookmark.name || '未命名网站',
            description: '',
            resourcePath: bookmark.url,
            tags: bookmark.tags || [],
            visitedSessions: [],
            addedDate: new Date().toISOString()
          }

          // 使用 Website 类创建实例
          const resource = Website.fromJSON(resourceData)
          
          // 检查是否已存在相同URL
          const existingItem = items.value.find((item: any) => {
            const itemUrl = BaseResources.extractPrimitiveValue(
              item.resourcePath?.value || item.resourcePath
            )
            return itemUrl === bookmark.url
          })

          if (existingItem) {
            failedCount++
            continue
          }

          // 添加到列表
          items.value.push(resource)
          addedCount++
        }

        // 保存数据
        if (addedCount > 0) {
          await saveData()
        }

        // 显示通知
        if (addedCount > 0 || failedCount > 0) {
          notify.toast(
            addedCount > 0 ? 'success' : 'warning',
            addedCount > 0 ? '导入成功' : '导入结果',
            addedCount > 0 
              ? `成功导入 ${addedCount} 个书签${failedCount > 0 ? `，${failedCount} 个失败` : ''}`
              : `没有书签被导入（${failedCount} 个失败）`
          )
        }

        // 关闭对话框
        closeBookmarkImportDialog()
      } catch (error) {
        console.error('[GenericResourceView] 书签导入确认失败:', error)
        notify.toast('error', '导入失败', (error as any).message || '未知错误')
      }
    }

    // Phase 19 Round 2 v3: 详情推荐 + 文件夹推荐（nullable context，不用 home fallback）
    const detailRecContext = computed<RecommendationContext | null>(() => {
      // Round 5B-Fix 5：文件夹独立窗口不得创建有效的详情推荐 context
      if (isFolderWindow.value) return null
      const item = resourcePage.selectedItem.value as any
      if (!item || !resourcePage.showDetailDialog.value) return null
      const kind = item.resourceType?.value || item.resourceType || item.constructor?.name
      const rType = normalizeResourceType(kind)
      const rId = BaseResources.extractPrimitiveValue(item?.id?.value ?? item?.id)
      const pid = isFolderWindow.value ? (props.folderWindowScope?.pageId ?? '') : (pageConfig.value?.id ?? '')
      if (!rId || !rType || !pid) return null
      return { kind: 'resource' as const, resourceType: rType, resourceId: String(rId), pageId: pid }
    })
    const detailRecommendations = useRecommendations({
      context: computed(() => detailRecContext.value),
      limit: 4,
    })

    const folderRecContext = computed<RecommendationContext | null>(() => {
      if (isFolderWindow.value) return null
      const fid = activeRecommendationFolderId.value
      const pid = pageConfig.value?.id ?? ''
      if (!fid || !pid) return null
      return { kind: 'folder' as const, folderId: fid, pageId: pid }
    })
    const folderRecommendations = useRecommendations({
      context: computed(() => folderRecContext.value),
      limit: 4,
    })

    // Round 3: 反馈单一所有者（区分详情/文件夹入口）
    let lastFeedbackSource: 'detail' | 'folder' | null = null
    function setFeedbackSource(src: 'detail' | 'folder') { lastFeedbackSource = src }
    function handleRecDismiss(entityKey: string) {
      handleFeedbackDismiss(entityKey, () => {
        if (lastFeedbackSource === 'folder') folderRecommendations.refresh()
        else detailRecommendations.refresh()
      })
    }
    function handleRecReduceTag(tag: string) {
      handleFeedbackReduceTag(tag, () => {
        if (lastFeedbackSource === 'folder') folderRecommendations.refresh()
        else detailRecommendations.refresh()
      })
    }
    function handleRecClearFeedback() {
      handleFeedbackClear(() => {
        if (lastFeedbackSource === 'folder') folderRecommendations.refresh()
        else detailRecommendations.refresh()
      })
    }

    return {
      resourceType, // 返回 computed，保持响应式
      isElectronEnvironment,
      // 多选模式相关
      isMultiSelectMode,
      selectedItems,
      toggleMultiSelectMode,
      isItemSelected,
      toggleSelectItem,
      // 第21阶段 Round 3：批量导入由 App.vue coordinator 统一管理
      batchImportCoordinator,
      // Phase 16: Media groups
      viewMode, toggleViewMode, mg, selectedGroup,
      showGroupCreateDialog, showGroupDetailPanel,
      handleGroupDissolve, handleGroupCreated,
      handleGroupChangeMain, handleGroupChangeMainConfirm,
      handleGroupAddMember, handleGroupAddMemberConfirm, handleGroupRemoveMember,
      handleGroupMerge, handleGroupMergeConfirm,
      handleGroupSplit, handleGroupSplitConfirm,
      handleGroupPlay, handleGroupContextAction,
      handleGroupContextMenu, mgUngroupedItems,
      showGroupContextMenu, groupContextMenuPos, groupMutating,
      showGroupMergeDialog, showGroupSplitDialog, mergeSourceGroups,
      showGroupAddMemberPicker, showGroupChangeMainPicker,
      addMemberSelected, addMemberRole, addMemberCompatibleRoles, addMemberCanConfirm, onAddMemberSelect, changeMainSelected, changeMainCandidates,
      mergeOffset, mergeHasMore, mergeLoading, handleMergeLoadMore, loadMergeCandidates,
      roleKey, t,
      // 书签导入对话框相关
      showBookmarkImportDialog,
      bookmarkImportDialogRef,
      closeBookmarkImportDialog,
      handleBookmarkImportConfirm,
      // 批量增加tag对话框相关
      showBatchAddTagDialog,
      closeBatchAddTagDialog,
      handleBatchAddTagConfirm,
      // 批量删除tag对话框相关
      showBatchDeleteTagDialog,
      closeBatchDeleteTagDialog,
      handleBatchDeleteTagConfirm,
      // 批量删除确认对话框相关
      showBatchDeleteConfirmDialog,
      closeBatchDeleteConfirmDialog,
      handleBatchDeleteConfirm,
      isResourceRunning,
      handleResourceAction,
      terminateGame,
      // PLAN-030：漫画查看器会话状态与方法（同一 ref / 同一函数，不复制第二份）
      showComicViewer: comicViewerSession.showComicViewer,
      currentAlbum: comicViewerSession.currentAlbum,
      pages: comicViewerSession.pages,
      currentPageIndex: comicViewerSession.currentPageIndex,
      closeComicViewer: comicViewerSession.close,
      handleComicViewerPageChange: comicViewerSession.changePage,
      // 小说阅读器相关
      showNovelReader,
      currentReadingNovel,
      showEbookReaderV2,
      ebookReaderV2FilePath,
      ebookNavigation,
      ebookBookAvailable,
      closeNovelReader,
      closeEbookReaderV2,
      handleNavigationUpdated,
      handleRenditionReady,
      handleEbookJumpTo,
      ebookReaderRef,
      getNovelName,
      getNovelAuthor,
      getNovelFilePath,
      getNovelFileType,
      getNovelCurrentPage,
      novelReaderResourceRef,
      getNovelNameByPath,
      handlePdfPageChanged,
      getFileExists, // 获取文件存在性状态
      checkFileExistence, // 文件存在性检查方法（公开入口：自成一批次，受统一门禁约束）
      audioDurationInFlightKeys, // 第22阶段：音频时长 single-flight 在途键观察口
      // FunGrid 布局相关
      displayLayoutBaseWidth,
      displayLayoutMinWidth,
      displayLayoutMaxWidth,
      customLayoutStyle,
      // Round 23D 阶段一（第一个内部步骤）：资源与文件夹同网格集合壳
      hasVisibleFolders,
      mountCollection,
      resourceItemKey,
      // Round 23D 阶段一内部第二个步骤：列表模式与网格/列表切换
      collectionViewMode,
      toggleGridList,
      // 灵活工具栏按钮处理
      handleButtonClick,
      // 对话框配置
      dialogConfig,
      // 详情面板相关（Round 22C8：同一 controller，showDetailDialog/selectedItem/
      // closeDetail 直接引用唯一详情控制器；itemStats/itemActions 由
      // createResourcePage 读取同一 controller.selectedItem）
      showDetailDialog: detailPanel.showDetailDialog,
      selectedItem: detailPanel.selectedItem,
      itemStats: resourcePage.itemStats,
      itemActions: resourcePage.itemActions,
      closeDetail: detailPanel.closeDetail,
      updateResource: resourcePage.updateResource,
      // 详情面板类型映射（计算属性）
      detailPanelType,
      shouldShowPreview,
      // 番剧详情页视频列表（用于替换视频页）
      isAnimeWithFolderVideos,
      playFolderVideo,
      getThumbnailUrlForFolderVideo,
      handleFolderVideoThumbnailError,
      generateFolderVideoThumbnail,
      handleRandomizeThumbnail,
      // 详情页图片预览相关（完全复刻 ImageView.vue）
      // 图片缓存相关
      ...imageCacheComposable,
      // 详情页图片分页相关（排除 loadImageSettings，重命名为 loadImagePagesSettings 避免与方法冲突）
      loadImagePagesSettings: imagePagesComposable.loadImageSettings,
      detailCurrentPage: imagePagesComposable.detailCurrentPage,
      detailPageSize: imagePagesComposable.detailPageSize,
      detailTotalPages: imagePagesComposable.detailTotalPages,
      jumpToPageInput: imagePagesComposable.jumpToPageInput,
      paginatedPages: imagePagesComposable.paginatedPages,
      detailCurrentPageStartIndex: imagePagesComposable.detailCurrentPageStartIndex,
      nextPageGroup: imagePagesComposable.nextPageGroup,
      previousPageGroup: imagePagesComposable.previousPageGroup,
      jumpToPageGroup: imagePagesComposable.jumpToPageGroup,
      resetPagination: imagePagesComposable.resetPagination,
      updateTotalPages: imagePagesComposable.updateTotalPages,
      detailPages,
      // Round 22C9：预览请求边界状态（pending/error 收敛由 previewLoader 唯一拥有）
      previewLoading: previewLoader.isLoading,
      previewError: previewLoader.error,
      handleDetailPageClick,
      handleDetailPageChange,
      // 拖拽相关
      handleFileDrop,
      handleDropError,
      isDragOver,
      handleDragOver,
      handleDragEnter,
      handleDragLeave,
      handleDragDrop,
      // 路径更新对话框相关
      showPathUpdateDialog: resourcePage.showPathUpdateDialog,
      showScraperDialog,
      scraperMatches,
      scraperCurrentItem,
      confirmScraperUpdate,
      closeScraperDialog,
      pathUpdateInfo: resourcePage.pathUpdateInfo,
      closePathUpdateDialog: resourcePage.closePathUpdateDialog,
      confirmPathUpdate,
      pathUpdateDialogTitle,
      pathUpdateDialogDescription,
      pathUpdateItemNameLabel,
      pathUpdateItemName,
      pathUpdateOldPath,
      pathUpdateNewPath,
      pathUpdateMissingLabel,
      pathUpdateFoundLabel,
      pathUpdateQuestion,
      // 强制结束程序确认对话框相关
      showTerminateConfirmDialog,
      resourceToTerminate,
      terminateResourceName,
      closeTerminateConfirmDialog,
      confirmTerminateGame,
      // 详情面板操作处理（与右键菜单共用 handleDetailActionImpl）
      handleDetailAction: handleDetailActionImpl,
      ...resourcePage, // 展开所有方法和属性，使模板可以直接访问
      // Round 23D 阶段一内部第二个步骤：覆盖 resourcePage.toolbarConfig（其 items 为页面配置，
      // 不含模式切换入口），改用本组件产出的 toolbarConfig（含网格/列表/媒体组切换入口）。
      toolbarConfig,
      // Phase 11: unified detail entry with activity recording
      showDetail: showDetailAndRecordActivity,
      // Phase 19 Round 2: 详情推荐 + 文件夹推荐
      detailRecommendations,
      folderRecommendations,
      activeRecommendationFolderId,
      handleFolderRecToggle,
      handleRecDismiss,
      handleRecReduceTag,
      handleRecClearFeedback,
      setFeedbackSource,
      // Phase 12: 收藏（统一切换入口 + "仅看收藏"激活态）
      handleToggleFavorite,
      favoritesFilterActive,
      // 批量操作相关（必须在 ...resourcePage 之后，以覆盖 resourcePage 中的 contextMenuItems）
      handleBatchAddTag,
      handleBatchDeleteTag,
      handleBatchDelete,
      contextMenuItems,

      // Phase 14: 分类选择器 + Tag 契约
      categoryPickerVisible,
      categoryPickerMode,
      categoryPickerMembers,
      categoryPickerSkipped,
      openCategoryPickerForResource,
      openBatchCategoryPicker,
      closeCategoryPicker,
      handleCategoryApplied,
      handleTagClick,

      // Phase 10: 原位展开文件夹
      expandedFolderId,
      expandedChildren,
      expandedChildrenLoading,
      expandedChildrenError,
      expandedChildrenWarning,
      handleFolderClick,
      handleExpandedFolderImport,
      handleDeleteFolderAndCollapse: deleteFolderAndCollapse,
      handleUnassignResourceAndRefresh: unassignResourceAndRefresh,
      handleFolderPickerSelectAndRefresh,
      reloadExpandedChildren,

      // 明确声明方法，确保 TypeScript 能正确识别
      updateScale: resourcePage.updateScale,
      handleEmptyStateAction: resourcePage.handleEmptyStateAction,
      showAddDialogHandler: resourcePage.showAddDialogHandler,
      handleSortChanged: resourcePage.handleSortChanged,
      handleSearchQueryChanged: resourcePage.handleSearchQueryChanged,
      handleSortByChanged: resourcePage.handleSortByChanged,
      handleContextMenuClick: handleContextMenuClickWrapper,
		// 文件夹菜单项调度（第8阶段）
		handleFolderMenuAction(itemKey: string, resource: any) {
			if (itemKey === 'assignToFolder') {
				(this as any).openFolderPickerForResource(resource)
			} else if (itemKey === 'unassignFromFolder') {
				(this as any).handleUnassignResource(resource)
			}
		},
      handlePageChange: resourcePage.handlePageChange,
      // 筛选相关（按照 GameView.vue 的方式暴露所有方法）
      // Round 5B-Fix 4：filterComposable 为普通对象，toRefs(普通对象) 会触发 Vue 警告，
      // 且其属性多为 ref/computed，直接展开即可；以无保留前缀名称暴露引用供 methods 使用。
      ...filterComposable,
      filterComposable,
      // 明确暴露 filteredItems 和 paginatedItems，确保模板能正确访问
      // 重要：使用 filterComposable.filteredGames（即 filteredItems），而不是 resourcePage.filteredItems
      // 因为 resourcePage.filteredItems 可能没有正确响应筛选变化
      filteredItems: filterComposable.filteredGames, // 直接使用筛选 composable 的结果
      paginatedItems: resourcePage.paginatedItems,
      // Round 5B：动态资源页空状态语义键（传给 BaseView 决定 folder/library/search/filter 插画）
      emptyStateKind,
      // Round 5B-Fix 4：暴露文件夹窗口作用域状态（模板需据此隐藏推荐区域）
      isFolderWindow,
      // 编辑对话框相关
      ResourceClass,
      allTags,
      availableTagsByField,
      // 编辑对话框状态和方法（从 resourcePage 获取）
      showEditDialog: resourcePage.showEditDialog,
      editForm: resourcePage.editForm,
      closeEdit: resourcePage.closeEdit,
      handleEditConfirm: resourcePage.handleEditConfirm,
      // 供 App.vue 游戏时长/保存逻辑使用（与 GameView 兼容）：games 即 items，saveGames 即 saveData
      games: items,
      saveGames: saveData,
      // 文件夹（第8阶段）
      folders: folderComposable.folders,
      folderChildCounts,
      showFolderDialog,
      folderDialogMode,
      editingFolder,
      showFolderPicker,
      openAddFolderDialog,
      openEditFolderDialog,
      handleFolderConfirm,
      handleDeleteFolder,
      openFolderPickerForResource,
      handleFolderPickerSelect,
      handleUnassignResource,
      handleMoveResource,
      loadFolders,
      refreshFolderChildCounts,
      // Phase 15: picker state
      currentPageId,
      pendingCreateParentFolderId,
      pickerShowRootOption,
      pickerDisabledFolderIds,
      pickerDescendantScanning,
      pickerDescendantError,
      pickerTitle,
      closeFolderDialog,
      closeFolderPicker,
      handlePickerSelect,
      openFolderPickerForMoveResource,
      openFolderPickerForMoveFolder,
      // Phase 15: nested folder tree
      folderTree,
      showDeleteConfirm,
      deletingFolder,
      deletePreview,
      deletePreviewLoading,
      deleteConfirming,
      deletePreviewError,
      handleDeleteWithPreview: async (folder: any) => {
        deletePreviewLoading.value = true
        deletePreviewError.value = null
        deletingFolder.value = folder
        try {
          const api = (window as any).electronAPI
          const result = await api.folderDeletePreview({ folderId: folder.id })
          if (result.ok) {
            deletePreview.value = result.data
            showDeleteConfirm.value = true
          } else {
            deletePreviewError.value = result.message || '预览失败'
          }
        } catch (e: any) {
          deletePreviewError.value = e?.message || '预览异常'
        } finally {
          deletePreviewLoading.value = false
        }
      },
      handleDeleteConfirm: async (payload: { strategy: string; previewToken: string }) => {
        deleteConfirming.value = true
        const deletedId = deletingFolder.value?.id
        const parentId = deletingFolder.value?.parentFolderId ?? null
        const sourceOpId = crypto.randomUUID()
        folderTree.trackPendingOp(sourceOpId)
        try {
          const api = (window as any).electronAPI
          const result = await api.folderDelete({
            folderId: deletedId,
            strategy: payload.strategy,
            previewToken: payload.previewToken,
            sourceOpId,
          })
          if (result.ok) {
            showDeleteConfirm.value = false
            deletePreview.value = null
            deletingFolder.value = null
            await loadFolders()
            if (parentId) folderTree.invalidateNode(parentId)
            if (deletedId) {
              folderTree.invalidateNode(deletedId)
              if (folderTree.isExpanded(deletedId)) folderTree.collapse(deletedId)
            }
            refreshFolderChildCounts()
          } else {
            deletePreviewError.value = result.message || '删除失败，请重新预览'
            deletePreview.value = null
          }
        } catch (e: any) {
          deletePreviewError.value = e?.message || '删除异常'
          deletePreview.value = null
        } finally {
          folderTree.clearPendingOp(sourceOpId)
          deleteConfirming.value = false
        }
      },
      cancelDelete: () => {
        showDeleteConfirm.value = false
        deletePreview.value = null
        deletingFolder.value = null
        deletePreviewError.value = null
      },
      // Round 4C：个人媒体库工作区外壳（左筛选辅助区 + 主内容区）
      workspaceLeftOpen,
      workspaceRightOpen,
      setWorkspaceLeftOpen,
      setWorkspaceRightOpen,
      onRightPanelToggle,
      // Round 4C：页面级共享页头（pageConfig 驱动）
      pageHeaderTitle,
      pageHeaderDescription,
      pageHeaderIcon,
      // Round 4C：页面内 FilterSidebar 数据镜像与事件转发
      pageFilterData,
      pageFilterLoading,
      publishFilterData,
      dispatchFilterSelect,
      dispatchFilterExclude,
      dispatchFilterClear,
    }

  },
  methods: {
    handleContextMenu(event: MouseEvent, item: any) {
      const baseView = this.$refs.baseView as any
      if (!baseView) return

      // 多选模式：仅显示批量操作菜单
      if ((this as any).isMultiSelectMode) {
        const batchItems = [
          { key: 'batchAddTag', icon: 'tag', label: '批量增加tag' },
          { key: 'batchDeleteTag', icon: 'tag', label: '批量删除tag' },
          { key: 'batchAddCategory', icon: 'category-center', label: i18n.global.t('categories.contextMenu.batchAdd') },
          { key: 'batchRemoveCategory', icon: 'category-center', label: i18n.global.t('categories.contextMenu.batchRemove') },
          { key: 'batchDelete', icon: 'trash', label: '批量删除文件' },
        ]
        baseView.showContextMenuHandler(event, item, batchItems)
        return
      }

      // 为每个资源生成动态右键菜单
      const pfid = item.parentFolderId && typeof item.parentFolderId === 'object' && 'value' in item.parentFolderId
        ? item.parentFolderId.value
        : item.parentFolderId
      const hasParent = pfid != null && String(pfid) !== ''
      const dynamicItems = [
        ...(this.ResourceClass?.contextMenuItems || []),
        { key: 'scraper', icon: 'import', label: '刮削' },
        { key: 'manageCategories', icon: 'category-center', label: i18n.global.t('categories.contextMenu.manage') },
        ...(hasParent
          ? [
              { key: 'moveToFolder', icon: 'folder-open', label: '移动到文件夹' },
              { key: 'unassignFromFolder', icon: 'unlock', label: '解除文件夹归属' },
            ]
          : [
              { key: 'assignToFolder', icon: 'folder', label: '加入文件夹' },
            ]
        ),
      ]
      baseView.showContextMenuHandler(event, item, dynamicItems)
    },

    // 处理文件夹卡片右键菜单（第8阶段）
    handleFolderCardContextMenu(payload: { event: MouseEvent; folder: any; menuItems: Array<{ key: string; icon: string; label: string }> }) {
      const baseView = this.$refs.baseView as any
      if (!baseView) return
      baseView.showContextMenuHandler(payload.event, payload.folder, payload.menuItems)
    },

    // 文件夹右键菜单处理（第8阶段）
    handleFolderContextMenu(event: MouseEvent, folder: any) {
      const self = this as any
      const menuItems = [
        { key: 'editFolder', icon: 'icon:edit', label: '编辑文件夹', action: () => self.openEditFolderDialog(folder) },
        { key: 'deleteFolder', icon: 'icon:trash', label: '删除文件夹', action: async () => {
          const name = folder.name || folder.id
          if (confirm('确定要删除文件夹 "' + name + '" 吗？子资源不会被删除。')) {
            await self.handleDeleteFolder(folder.id)
          }
        }},
      ]
      ;(this.$refs.baseView as any)?.showContextMenuHandler(event, { contextMenuItems: menuItems })
    },
    // 更新筛选器数据到 App.vue（Round 5B-Fix 4：去除高频调试日志，保留必要 warn）
    updateFilterData() {
      const getFilterDataFn = (this as any).getFilterData
      if (getFilterDataFn && typeof getFilterDataFn === 'function') {
        const filterData = getFilterDataFn()
        this.publishFilterData(filterData)
      } else {
        console.warn('[GenericResourceView] getFilterData 方法不存在，无法更新筛选器数据')
      }
    },
    // 处理来自 App.vue 的筛选器事件（动态支持所有筛选器，完全按照 GameView 的方式）
    handleFilterEvent(event, data) {
      const filterKey = data?.filterKey || data

      // 动态获取筛选方法名
      const filterMethodName = `filterBy${filterKey.charAt(0).toUpperCase() + filterKey.slice(1)}`
      const excludeMethodName = `excludeBy${filterKey.charAt(0).toUpperCase() + filterKey.slice(1)}`
      const clearMethodName = `clear${filterKey.charAt(0).toUpperCase() + filterKey.slice(1)}Filter`

      switch (event) {
        case 'filter-select':
          if (this[filterMethodName] && typeof this[filterMethodName] === 'function') {
            this[filterMethodName](data.itemName)
            this.updateFilterData()
          } else {
            console.warn('[GenericResourceView] 筛选方法不存在:', filterMethodName)
          }
          break
        case 'filter-exclude':
          if (this[excludeMethodName] && typeof this[excludeMethodName] === 'function') {
            this[excludeMethodName](data.itemName)
            this.updateFilterData()
          } else {
            console.warn('[GenericResourceView] 排除方法不存在:', excludeMethodName)
          }
          break
        case 'filter-clear':
          if (this[clearMethodName] && typeof this[clearMethodName] === 'function') {
            this[clearMethodName]()
            this.updateFilterData()
          } else {
            console.warn('[GenericResourceView] 清除方法不存在:', clearMethodName)
          }
          break
      }
    }
  },
  async mounted() {
    // 等待下一个 tick，确保数据已完全更新到响应式系统中（完全按照 ImageView loadAlbums 的方式）
    await this.$nextTick()
    
    // 提取所有筛选器数据（使用 useResourceFilter 的方法，完全按照 ImageView loadAlbums 的方式）
    if (this.extractAllFilters && typeof this.extractAllFilters === 'function') {
      this.extractAllFilters()
    } else {
      console.warn('[GenericResourceView] extractAllFilters 方法不存在')
    }

    // 初始化筛选器数据（完全按照 ImageView loadAlbums 的方式）
    this.updateFilterData()
    
    // 注意：不需要在这里注册全局事件监听器
    // ResourceView.vue 已经注册了全局事件监听器，并且会调用这个组件的 handleFilterEvent 方法
    // 这与 GameView.vue 和 ImageView.vue 的实现方式一致
  },
  beforeUnmount() {
    // 注意：不需要清理筛选事件监听器
    // 因为事件监听器是由 ResourceView.vue 注册的，它会负责清理
  }
})
</script>

<style scoped lang="scss">
.generic-resource-view {
  height: 100%;
  display: flex;
  flex-direction: column;
}

// Round 5B-Fix 2：右侧面板空态（未选择资源时打开右侧面板的占位）
.grv-right-panel-empty {
  padding: var(--spacing-xl);
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  text-align: center;
  user-select: none;
}

// Round 4C：个人媒体库工作区外壳（左筛选辅助区 + 主内容区）高度贯通
.generic-resource-workspace {
  flex: 1;
  min-height: 0;
}

.generic-resource-workspace :deep(.adaptive-workspace-shell__main) {
  min-height: 0;
}

.generic-resource-workspace :deep(.library-page-frame) {
  height: 100%;
}

.generic-resource-workspace :deep(.library-page-frame__body),
.generic-resource-workspace :deep(.library-page-frame__main) {
  height: 100%;
}

// resource-content 本身就是 fun-drop-zone，需要直接覆盖样式
.resource-content {
  flex: 1;
  overflow-y: auto;
  
  // 覆盖 FunDropZone 的默认样式（resource-content 本身就是 fun-drop-zone）
  // 布局相关：使用 block 布局，不居中对齐
  display: block !important;
  align-items: unset !important;
  justify-content: unset !important;
  min-height: auto !important;
  height: 100%;
  
  // 移除默认边框和背景
  border: none !important;
  background: transparent !important;
  padding: var(--spacing-xl);
  cursor: default !important;
  
  // 移除默认 hover 效果
  &:hover {
    background: transparent !important;
    border-color: transparent !important;
  }
  
  // 拖拽时才显示边框和背景
  &.drag-over {
    background: rgba(59, 130, 246, 0.1) !important;
    border: 2px dashed var(--accent-color) !important;
    border-radius: var(--radius-xl);
    position: relative;
    
    // 添加拖拽提示遮罩层
    &::before {
      content: '';
      position: absolute;
      inset: 0;
      background: rgba(59, 130, 246, 0.2);
      border-radius: var(--radius-xl);
      z-index: 1;
      pointer-events: none;
    }
    
    // 添加拖拽提示文字
    &::after {
      content: '松开鼠标添加资源';
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      background: rgba(59, 130, 246, 0.9);
      color: white;
      padding: 12px 24px;
      border-radius: var(--radius-md);
      font-size: 16px;
      font-weight: 600;
      z-index: 2;
      pointer-events: none;
      white-space: nowrap;
    }
  }
}

// FunGrid / 资源集合网格拖拽状态样式（Round 23D 阶段一：中央网格经 ResourceLibraryCollection 承载，
// 拖拽时仍以 is-dragging 类保持原 FunGrid 视觉）
:deep(.fun-grid.is-dragging),
:deep(.resource-collection.is-dragging) {
  opacity: 0.5;
  pointer-events: none;
}

// 空网格占位
.empty-grid {
  min-height: 200px;
  
  &.is-dragging {
    opacity: 0.5;
  }
}

/* 小说阅读器样式 */
.novel-reader-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.8);
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
}

.novel-reader-content {
  width: 90%;
  height: 90%;
  background: var(--bg-primary);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.reader-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 24px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-secondary);
}

.reader-title h3 {
  margin: 0;
  font-size: 1.2rem;
  color: var(--text-primary);
}

.reader-author {
  margin: 4px 0 0 0;
  font-size: 0.9rem;
  color: var(--text-secondary);
}

.reader-controls {
  display: flex;
  gap: 8px;
}

.btn-close-reader {
  background: transparent;
  border: none;
  color: var(--text-primary);
  cursor: pointer;
  padding: 8px;
  border-radius: 4px;
  transition: background 0.2s;
}

.btn-close-reader:hover {
  background: var(--bg-tertiary);
}

.btn-icon {
  font-size: 1.2rem;
}

.reader-content {
  flex: 1;
  overflow: auto;
  padding: 24px;
}

.reader-content-wrapper {
  display: flex;
  height: 100%;
  overflow: hidden;
}

.ebook-reader-v2-content {
  display: flex;
  height: 100%;
}

.chapter-navigation-sidebar {
  width: 250px;
  border-right: 1px solid var(--border-color);
  overflow-y: auto;
  background: var(--bg-secondary);
}

.chapter-nav-header {
  padding: 16px;
  border-bottom: 1px solid var(--border-color);
}

.chapter-nav-header h4 {
  margin: 0;
  font-size: 1rem;
  color: var(--text-primary);
}

.reader-content-main {
  flex: 1;
  overflow: hidden;
}

/* 强制结束程序确认对话框样式 */
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: var(--z-modal-backdrop);
}

.modal-content {
  background: var(--bg-secondary);
  border-radius: var(--radius-xl);
  width: 500px;
  max-width: 90vw;
  max-height: 90vh;
  overflow-y: auto;
  box-shadow: 0 20px 40px var(--shadow-medium);
  transition: background-color var(--transition-base);
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: var(--spacing-xl);
  border-bottom: 1px solid var(--border-color);

  h3 {
    color: var(--text-primary);
    margin: 0;
    transition: color var(--transition-base);
  }
}

.btn-close {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 1.5rem;
  cursor: pointer;
  padding: 0;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-md);
  transition: all var(--transition-base);

  &:hover {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }
}

.modal-body {
  padding: var(--spacing-xl);
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-md);
  padding: var(--spacing-xl);
  border-top: 1px solid var(--border-color);
}

.btn-cancel {
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  padding: var(--spacing-md) var(--spacing-xl);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: all var(--transition-base);

  &:hover {
    background: var(--bg-secondary);
  }
}

.btn-confirm {
  background: var(--accent-color);
  color: white;
  border: none;
  padding: var(--spacing-md) var(--spacing-xl);
  border-radius: var(--radius-md);
  cursor: pointer;
  font-weight: 600;
  transition: background var(--transition-base);

  &:hover:not(:disabled) {
    background: var(--accent-hover);
  }
}

/* 响应式设计 */
@media (max-width: 768px) {
  .modal-content {
    width: 95vw;
    margin: var(--spacing-xl);
  }
}

/* 文件夹卡片样式（第8阶段） */
.folder-card {
  border: 2px dashed var(--border-color);
  border-radius: 12px;
  padding: 16px;
  background: var(--bg-secondary);
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 120px;
}
.folder-card:hover {
  border-color: var(--accent-color);
  box-shadow: 0 4px 12px var(--shadow-medium);
}
.folder-card-icon {
  font-size: 2rem;
  text-align: center;
}
.folder-card-name {
  font-weight: 600;
  color: var(--text-primary);
  font-size: 0.95rem;
  text-align: center;
}
.folder-card-desc {
  color: var(--text-secondary);
  font-size: 0.8rem;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.folder-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  justify-content: center;
}
.folder-meta-tag {
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  font-size: 0.7rem;
  padding: 1px 6px;
  border-radius: 4px;
}
.folder-card-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  justify-content: center;
}
.folder-tag {
  background: var(--accent-color);
  color: white;
  font-size: 0.7rem;
  padding: 1px 6px;
  border-radius: 4px;
}
.folder-card-count {
  text-align: center;
  color: var(--text-secondary);
  font-size: 0.75rem;
  margin-top: 4px;
}
</style>
