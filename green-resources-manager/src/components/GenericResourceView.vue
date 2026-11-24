<template>
  <div ref="workspaceRoot" class="generic-resource-view">
    <!-- Round 4C：个人媒体库工作区外壳（左筛选辅助区 + 主内容区；窄窗覆盖弹出/隐藏） -->
    <AdaptiveWorkspaceShell
      class="generic-resource-workspace"
      :left-open="workspaceLeftVisible"
      :right-open="workspaceRightVisible"
      :layout-pressure="workspaceLayoutPressure"
      @update:host-width="setWorkspaceHostWidth"
      @viewport-mode="setWorkspaceViewportMode"
      :overlay-close-rail="true"
      left-label="筛选"
      right-label="资源详情"
      @update:left-open="onWorkspaceLeftToggle"
      @update:right-open="onRightPanelToggle"
    >
      <template #header>
        <AppPageHeader
          :title="pageHeaderTitle"
          :description="pageHeaderDescription"
          :icon="pageHeaderIcon"
        />
      </template>

      <!-- 左辅助区：同一纵向弹性列。上方为专用文件夹树列（面包屑/树搜索随树状态），下方为既有筛选器。
           两者同时挂载，不做二选一切换；无范围二选一切换状态、无第二套折叠状态；整个左栏仍仅由 workspaceLeftOpen 控制。 -->
      <template #left>
        <div class="grv-left-column">
          <ResourceLibraryFolderTree
            :rows="resourceFolderTreeRows"
            :breadcrumb="resourceFolderBreadcrumb"
            :search-active="resourceFolderSearchActive"
            :search-rows="resourceFolderSearchRows"
            :search-loading="resourceFolderSearchLoading"
            :search-truncated="resourceFolderSearchTruncated"
            :search-skipped-invalid="resourceFolderSearchSkippedInvalid"
            :page-label="pageHeaderTitle"
            :aria-label="pageHeaderTitle"
            :tree-label="resourceFolderTreeLabel"
            @toggle="handleResourceFolderTreeToggle"
            @navigate="handleResourceFolderTreeNavigate"
            @search="handleResourceFolderTreeSearch"
            @open-window="resourceLibraryActions.onFolderTreeOpenWindow"
            @open-tab="resourceLibraryActions.onFolderTreeOpenTab"
            @contextmenu="resourceLibraryActions.onFolderCardContextMenu"
            @search-hit-click="handleResourceFolderTreeSearchHitClick"
          />
          <FilterSidebar
            :filters="pageFilterData.filters"
            :is-loading="pageFilterLoading"
            :scope-key="filterPresentationScopeKey"
            :scope-label="pageHeaderTitle"
            :presentation="filterPresentation"
            :show-tag-filter="false"
            @filter-select="dispatchFilterSelect"
            @filter-exclude="dispatchFilterExclude"
            @filter-clear="dispatchFilterClear"
          />
        </div>
      </template>

      <!-- 主内容区：个人媒体库页框 + 资源画廊网格 -->
      <template #main>
        <LibraryPageFrame>
          <!-- Round 23D 阶段二（第二个内部步骤）：类型范围胶囊。仅十类类型页显示；
              文件夹独立窗口（isFolderWindow）绝不显示类型胶囊（showTypeCapsule 门禁）。 -->
          <template #categories>
            <div class="grv-scope-controls">
              <TypeCapsuleBar
                v-if="showTypeCapsule"
                :current-scope="typeCapsuleCurrentScope"
                :scopes="typeCapsuleScopes"
                :compact="true"
                aria-label="资源类型范围"
                @navigate="handleTypeCapsuleNavigate"
              />
              <ResourceFilterSummary
                :filters="pageFilterData.filters"
                :scope-key="filterPresentationScopeKey"
                :presentation="filterPresentation"
                :show-tag-options="true"
                :collapsible-tag-options="true"
                :is-loading="pageFilterLoading"
                @filter-select="dispatchFilterSelect"
                @filter-exclude="dispatchFilterExclude"
                @filter-clear="dispatchFilterClear"
              />
            </div>
          </template>
          <BaseView
      ref="baseView"
      :items="items"
      :filtered-items="filteredItems"
      :empty-state-kind="emptyStateKind"
      :empty-state-config="scopedEmptyStateConfig"
      :toolbar-config="toolbarConfig" 
      :context-menu-items="contextMenuItems"
      :pagination-config="paginationConfig" 
      :sort-by="sortBy" 
      :search-query="searchQuery"
      :scale="scale" 
      :show-layout-control="true"
      :is-multi-select-mode="isMultiSelectMode"
      :has-visible-content="mountCollection || viewMode === 'groups'"
      :folders="folders"
      @update:scale="updateScale"
      @empty-state-action="handleEmptyStateAction" 
      @add-item="resourceLibraryActions.onAddItem"
      @add-folder="resourceLibraryActions.onAddFolder"
      @button-click="handleButtonClick"
      @sort-changed="handleSortChanged"
      @search-query-changed="handleSearchQueryChanged" 
      @sort-by-changed="handleSortByChanged"
      @context-menu-click="resourceLibraryActions.onContextMenuClick"
      @page-change="handlePageChange"
      @toggle-multi-select="toggleMultiSelectMode">
      
    <!-- 主内容区域 -->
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
            :ref="element => setGameProcessBindingCardElement(item, element)"
            :class="{ 'grv-media-card--non-terminable': shouldHideGameForceStopCardAction(item) }"
            :item="item"
            :type="(resourceType || 'game').toLowerCase()"
            :is-electron-environment="isElectronEnvironment"
            :file-exists="getFileExists(item)"
            :scale="scale"
            :is-running="isResourceRunning(item)"
            :is-multi-select-mode="isMultiSelectMode"
            :is-selected="isItemSelected(item)"
            :is-detail-selected="showDetailDialog && selectedItem === item"
            :tags-clickable="true"
            :resource-library-presentation="true"
            :resource-library-meta="getResourceLibraryCardMeta(item)"
            show-resource-menu
            @click="showDetail(item)"
            @contextmenu.prevent="resourceLibraryActions.onResourceContextMenu($event, item)"
            @action="resourceLibraryActions.onResourceAction"
            @toggle-select="toggleSelectItem(item)"
            @tag-click="handleTagClick"
            :resource-library-summary-only="true"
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
                :is-expanded="folderTree.isExpanded(folder.id)"
                :resource-library-presentation="true"
                @click="resourceLibraryActions.onFolderClick(folder)"
                @contextmenu="resourceLibraryActions.onFolderCardContextMenu"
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
                :resource-library-presentation="true"
                @toggle="(fid: string) => handleFolderRecToggle(fid)"
                @folder-contextmenu="resourceLibraryActions.onFolderCardContextMenu"
                @resource-click="handleFolderTreeResourceAction"
              >
                <template #resource-card="{ resource }">
                  <MediaCard
                    :ref="element => setGameProcessBindingCardElement(getFolderTreeResourceInstance(resource) || resource, element)"
                    :class="{ 'grv-media-card--non-terminable': shouldHideGameForceStopCardAction(getFolderTreeResourceInstance(resource) || resource) }"
                    :item="getFolderTreeResourceInstance(resource) || resource"
                    :type="getFolderTreeMediaCardType(resource)"
                    :scale="scale"
                    :is-electron-environment="isElectronEnvironment"
                    :is-multi-select-mode="isMultiSelectMode"
                    :file-exists="getFileExists(getFolderTreeResourceInstance(resource) || resource)"
                    :is-running="isResourceRunning(getFolderTreeResourceInstance(resource) || resource)"
                    :is-selected="isItemSelected(getFolderTreeResourceInstance(resource) || resource)"
                    :is-detail-selected="showDetailDialog && selectedItem === (getFolderTreeResourceInstance(resource) || resource)"
                    :tags-clickable="true"
                    :resource-library-presentation="true"
                    :resource-library-meta="getFolderTreeResourceMeta(resource)"
                    :show-resource-menu="Boolean(getFolderTreeResourceInstance(resource))"
                    @click="handleFolderTreeResourceClick(resource)"
                    @contextmenu="handleFolderTreeResourceContextMenu($event, resource)"
                    @action="resourceLibraryActions.onResourceAction"
                    @toggle-select="toggleFolderTreeResourceSelection(resource)"
                    @tag-click="handleTagClick"
                    :resource-library-summary-only="true"
                  />
                </template>
              </FolderTreeChildren>
            </div>
          </template>
          </template>
        </template>
      </ResourceLibraryCollection>
      <!-- Phase 16: Groups mode（Round 23D 阶段三第三个内部步骤：收敛为 ResourceLibraryGroupSection 表现组件） -->
      <ResourceLibraryGroupSection
        v-if="viewMode === 'groups'"
        :groups="mg.groups.value"
        :ungrouped="mg.pageUngrouped.value"
        :ungrouped-total="mg.pageUngroupedTotal.value"
        :resources="groupSectionResources"
        :loading="mg.loading.value"
        :load-error="mg.pageUngroupedError.value || mg.loadError.value"
        :ungrouped-has-more="mg.pageUngroupedHasMore.value"
        :ungrouped-loading="mg.pageUngroupedLoading.value"
        @select-group="handleGroupSectionSelect"
        @group-contextmenu="handleGroupSectionContextMenu"
        @member-select="handleGroupSectionMemberSelect"
        @ungrouped-select="handleGroupSectionUngroupedSelect"
        @load-more="mg.loadMorePageUngrouped(currentPageId)"
      />
      <div v-else-if="viewMode === 'grid' || viewMode === 'list'" class="empty-grid" :class="{ 'is-dragging': isDragOver }"></div>
      <!-- Phase 16: toolbar view mode toggle button (rendered via toolbarConfig.buttons) -->
    </div>
          </BaseView>
        </LibraryPageFrame>
      </template>

      <!-- 资源详情优先，其次为当前展开文件夹推荐，最后保留诚实空态。 -->
      <template #right="{ closePanel }">
        <!-- 保持单一右栏面板与关闭入口；上下文状态由 GRV 的真实组/详情/文件夹状态推导。 -->
        <ResourceContextPanel
          v-if="rightContextOwner !== null"
          class="grv-right-context-panel"
          :title="workspaceRightOverlay ? '' : (rightContextOwner === 'group-management' ? (selectedGroup?.displayName?.trim() || $t('common.mediaGroups.openDetail')) : rightContextOwner === 'resource-detail' ? $t('common.mediaGroups.openDetail') : $t('recommendation.generalRecommendation'))"
          :aria-label="rightContextOwner === 'group-management' ? (selectedGroup?.displayName?.trim() || $t('common.mediaGroups.openDetail')) : rightContextOwner === 'resource-detail' ? $t('common.mediaGroups.openDetail') : $t('recommendation.generalRecommendation')"
        >
          <template v-if="!workspaceRightOverlay" #actions>
            <button
              type="button"
              class="grv-right-context-close"
              :aria-label="$t('common.close')"
              :title="$t('common.close')"
              data-testid="grv-right-close"
              @click="closePanel"
            >
              <AppIcon name="close" decorative size="18" />
            </button>
          </template>
          <ResourceLibraryContextContent
            v-if="rightContextOwner === 'resource-detail'"
            :selected-item="selectedItem"
            :detail-panel-type="detailPanelType"
            :is-running="selectedItem ? isResourceRunning(selectedItem) : false"
            :can-terminate="!isGameSessionTerminationForbidden(selectedItem)"
            :visible="workspaceRightOpen"
            :reference="contextReference"
            :parent-folder-id="contextParentFolderId"
            :on-update-resource="updateResource"
            :on-toggle-favorite="handleToggleFavorite"
            :game="gameLaunchConfigGame"
            :launch-tools="gameLaunchToolsEditorValue"
            :launch-tools-read-status="gameLaunchToolsReadStatus"
            :on-retry-launch-tools="retryGameLaunchToolsRead"
            :on-save-game-launch-config="saveGameLaunchConfig"
            :recommendation-visible="!isFolderWindow"
            :recommendation-hits="detailRecommendations.state.hits"
            :recommendation-loading="detailRecommendations.state.loading"
            :recommendation-disabled="detailRecommendations.state.disabled"
            :recommendation-error="detailRecommendations.state.error"
            :recommendation-error-code="detailRecommendations.state.errorCode"
            :recommendation-limit="4"
            :recommendation-feedback-enabled="true"
            @close="closeDetail"
            @action="handleDetailAction"
            @tag-click="handleTagClick"
            @group-member-select="handleContextGroupMemberSelect"
            @select="handleRecommendationSelect"
            @folder-open="handleContextFolderOpen"
            @refresh="detailRecommendations.refresh()"
            @dismiss="setFeedbackSource('detail'); handleRecDismiss($event)"
            @reduce-tag="setFeedbackSource('detail'); handleRecReduceTag($event)"
            @clear-feedback="setFeedbackSource('detail'); handleRecClearFeedback()"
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
                @open-with="(event, video) => handleFolderVideoOpenWith(event, video)"
                @generate-thumbnail="generateFolderVideoThumbnail"
              />
              <!-- Phase 19 Round 2: 资源详情推荐（设计报告 §2）已迁移：
                   详情 RecommendationSection 改由 ResourceLibraryContextContent 经推荐投影
                   props（detailRecommendations.state 只读投影）渲染；GRV 仍唯一持有
                   detailRecommendations，并通过 typed events 回到本组件既有推荐与反馈链。
                   Round 5B-Fix 5：文件夹独立窗口绝不渲染详情推荐（!isFolderWindow 门禁随
                   recommendation-visible 传入 ResourceLibraryContextContent）。 -->
            </template>
          </ResourceLibraryContextContent>
          <MediaGroupDetailPanel
            v-else-if="rightContextOwner === 'group-management'"
            :visible="workspaceRightOpen"
            :group="selectedGroup"
            presentation="context"
            @close="showGroupDetailPanel = false"
            @change-main="handleGroupChangeMain"
            @add-member="handleGroupAddMember"
            @remove-member="handleGroupRemoveMember"
            @dissolve="handleGroupDissolve"
            @select-member="handleContextGroupMemberSelect"
          />
          <RecommendationSection
            v-else-if="rightContextOwner === 'folder-recommendations' && folderRecommendations && folderRecommendations.state"
            layout="context"
            :hits="folderRecommendations.state.hits"
            :loading="folderRecommendations.state.loading"
            :disabled="folderRecommendations.state.disabled"
            :error="folderRecommendations.state.error"
            :error-code="folderRecommendations.state.errorCode"
            :limit="4"
            :feedback-enabled="true"
            @refresh="folderRecommendations.refresh()"
            @select="handleRecommendationSelect"
            @dismiss="setFeedbackSource('folder'); handleRecDismiss($event)"
            @reduce-tag="setFeedbackSource('folder'); handleRecReduceTag($event)"
            @clear-feedback="setFeedbackSource('folder'); handleRecClearFeedback()"
          />
        </ResourceContextPanel>
        <div v-else class="grv-right-panel-empty">{{ $t('common.detail.rightEmptyHint') }}</div>
      </template>
    </AdaptiveWorkspaceShell>

    <ResourceOpenWithDialog
      :visible="showResourceOpenWithDialog"
      :kind="resourceOpenWithDialogOperation?.kind || 'website'"
      :resource-label="resourceOpenWithDialogOperation?.resourceLabel || ''"
      :resource-choice="resourceOpenWithDialogOperation?.resourceChoice ?? null"
      :temporary-choice="resourceOpenWithDialogOperation?.temporaryChoice ?? null"
      :initial-notice-key="resourceOpenWithDialogOperation?.resourceChoiceInvalid ? 'settings.openWith.status.invalidChoice' : null"
      :return-focus-target="resourceOpenWithDialogOperation?.returnFocusTarget ?? null"
      :busy="resourceOpenWithDialogBusy"
      :open-error-key="resourceOpenWithDialogErrorKey"
      @close="closeResourceOpenWithDialog"
      @open="handleOpenWithDialogChoice"
      @update-choice="updateResourceOpenWithTemporaryChoice"
    />

    <GameProcessBindingDialog
      v-if="gameProcessBindingDialogOperation"
      :key="gameProcessBindingDialogOperation.key"
      v-model="showGameProcessBindingDialog"
      :resource-ref="gameProcessBindingDialogOperation.resourceRef"
      :session-id="gameProcessBindingDialogOperation.sessionId"
      :resource-name="gameProcessBindingDialogOperation.resourceName"
      :return-focus-target="gameProcessBindingDialogOperation.returnFocusTarget"
      @session="handleGameProcessBindingSession"
      @close="closeGameProcessBindingDialog"
    />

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
      :resource-class="menuEditResourceClass || ResourceClass"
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
    
    <!-- Escape page/shell stacking contexts, shared by TXT, PDF and EPUB. -->
    <Teleport to="body">
    <!-- 小说阅读器（用于 Novel 资源类型） -->
    <div v-if="showNovelReader && currentReadingNovel" class="novel-reader-overlay" @click="closeNovelReader">
      <div
        ref="novelReaderDialog"
        class="novel-reader-content reader-workspace"
        :class="{ 'novel-reader-content--text': isTextNovelReader }"
        :role="isTextNovelReader ? 'dialog' : undefined"
        :aria-modal="isTextNovelReader ? 'true' : undefined"
        :aria-labelledby="isTextNovelReader ? novelReaderTitleId : undefined"
        :aria-describedby="isTextNovelReader && readerCloseError ? novelReaderCloseErrorId : undefined"
        :tabindex="isTextNovelReader ? -1 : undefined"
        @keydown.capture="handleTextReaderEscape"
        @click.stop
      >
        <div class="reader-header">
          <div class="reader-identity">
            <span class="reader-identity-mark"><AppIcon :name="isTextNovelReader ? 'novel' : 'file'" decorative size="19" /></span>
            <div class="reader-title">
              <h3 class="reader-heading" :id="isTextNovelReader ? novelReaderTitleId : undefined" :title="getNovelName(currentReadingNovel)">{{ getNovelName(currentReadingNovel) }}</h3>
              <p v-if="getNovelAuthor(currentReadingNovel)" class="reader-author">{{ getNovelAuthor(currentReadingNovel) }}</p>
            </div>
          </div>
          <div class="reader-controls">
            <button class="btn-close-reader" @click="closeNovelReader" title="关闭阅读器" aria-label="关闭阅读器">
              <span class="btn-icon"><AppIcon name="close" decorative size="14" /></span>
            </button>
          </div>
        </div>
        <p v-if="isTextNovelReader && readerCloseError" :id="novelReaderCloseErrorId" class="reader-close-error" role="alert" aria-live="assertive">
          {{ readerCloseError }}
        </p>
        <div class="reader-content" :class="{ 'reader-content--text': isTextNovelReader }" ref="readerContent">
          <!-- PDF 文件使用 PDF 阅读器 -->
          <PdfReader
            v-if="getNovelFileType(currentReadingNovel) === 'pdf'"
            :key="novelReaderSession?.key"
            :file-path="novelReaderResolvedPath || getNovelFilePath(currentReadingNovel)"
            :initial-page="getNovelCurrentPage(currentReadingNovel) || 1"
            @page-changed="novelReaderSession?.onPdfPageChanged"
          />
          <!-- 文本格式（统一扩展名契约 TEXT_READER_EXTENSIONS）使用新版分块阅读器 -->
          <TextReader
            ref="textReaderRef"
            :key="novelReaderSession?.key"
            v-else-if="getNovelFileType(currentReadingNovel) === 'text' && novelReaderResourceRef"
            :resource-ref="novelReaderResourceRef"
            :title="getNovelName(currentReadingNovel)"
            :show-title="false"
            @close="closeNovelReader"
          />
        </div>
      </div>
    </div>
    
    <!-- EPUB阅读器V2（用于 Novel 资源类型） -->
    <div v-if="showEbookReaderV2" class="novel-reader-overlay" @click="closeEbookReaderV2">
      <div
        ref="ebookReaderDialog"
        class="novel-reader-content novel-reader-content--epub reader-workspace"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="novelReaderTitleId"
        :aria-describedby="readerCloseError ? novelReaderCloseErrorId : undefined"
        tabindex="-1"
        @keydown.esc="handleEbookReaderEscape"
        @click.stop
      >
        <div class="reader-header">
          <div class="reader-identity">
            <span class="reader-identity-mark"><AppIcon name="novel" decorative size="19" /></span>
            <div class="reader-title">
              <h3 class="reader-heading" :id="novelReaderTitleId" :title="getNovelNameByPath(ebookReaderV2FilePath)">{{ getNovelNameByPath(ebookReaderV2FilePath) }}</h3>
            </div>
          </div>
          <div class="reader-controls">
            <button class="btn-close-reader" @click="closeEbookReaderV2" title="关闭阅读器" aria-label="关闭阅读器">
              <span class="btn-icon"><AppIcon name="close" decorative size="14" /></span>
            </button>
          </div>
        </div>
        <p v-if="readerCloseError" :id="novelReaderCloseErrorId" class="reader-close-error" role="alert">{{ readerCloseError }}</p>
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
              :key="epubReadingSession?.key"
              :initial-location="epubReadingSession?.initialLocation || ''"
              :save-location="epubReadingSession?.saveLocation"
              :file-path="ebookReaderV2FilePath"
              @close="closeEbookReaderV2"
              @reader-escape="handleEbookReaderEscape"
              @navigation-updated="handleNavigationUpdated"
              @rendition-ready="handleRenditionReady"
            />
          </div>
        </div>
      </div>
    </div>
    
    </Teleport>

    <!-- 路径更新确认对话框 -->
    <PathUpdateDialog
      :visible="showPathUpdateDialog"
      v-bind="pathUpdatePresentation"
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
    <Teleport to="body">
      <div
        v-if="showTerminateConfirmDialog"
        ref="terminateDialog"
        class="resource-terminate-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="强制结束程序"
        tabindex="-1"
        @keydown.esc.capture.stop.prevent="closeTerminateConfirmDialog()"
      >
        <AppModal
          :model-value="true"
          title="强制结束程序"
          max-width="30rem"
          @update:model-value="closeTerminateConfirmDialog()"
        >
          <p class="resource-terminate-dialog__question">确定要强制结束程序 <strong>{{ terminateResourceName }}</strong> 吗？</p>
          <p class="resource-terminate-dialog__warning">此操作将立即终止程序进程，未保存的数据可能会丢失。</p>
          <template #footer>
            <AppButton type="secondary" class="resource-terminate-dialog__cancel" @click="closeTerminateConfirmDialog()">取消</AppButton>
            <AppButton type="danger" @click="confirmTerminateGame">确认结束</AppButton>
          </template>
        </AppModal>
      </div>
    </Teleport>
  </div>

  <!-- 批量导入由 App.vue 的 BatchImportCoordinator 接管（第21阶段 Round 3） -->

  <!-- 书签导入对话框 -->
  <BookmarkImportDialog
    ref="bookmarkImportDialogRef"
    :visible="showBookmarkImportDialog"
    @close="closeBookmarkImportDialog"
    @confirm="handleBookmarkImportConfirm"
  />

  <!-- Phase 16: 创建媒体组对话框 -->
  <GroupCreateDialog
    :visible="showGroupCreateDialog"
    :create-group="mg.createGroup"
    :resources="groupSectionResources"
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
    <div class="grm-dialog-header"><h3>{{ $t('common.mediaGroups.addMember') }}</h3><button class="grm-dialog-close" @click="showGroupAddMemberPicker = false" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="16" /></button></div>
    <div class="grm-dialog-body">
      <div v-if="mg.loadError.value" class="grm-error">{{ mg.loadError.value }}</div>
      <div v-if="mg.ungrouped.value.length === 0 && !mg.loadError.value" class="grm-empty">{{ $t('common.mediaGroups.noCandidates') }}</div>
      <div v-else-if="mg.ungrouped.value.length > 0" class="grm-member-list">
        <label v-for="u in mg.ungrouped.value" :key="u.resourceType + '::' + u.resourceId" class="grm-picker-option" :class="{ selected: addMemberSelected === u.resourceType + '::' + u.resourceId }">
          <input type="radio" :value="u.resourceType + '::' + u.resourceId" v-model="addMemberSelected" @change="onAddMemberSelect(u.resourceType)">
          <span>{{ u.resourceType }}/{{ u.resourceId }}</span>
        </label>
      </div>
      <select v-if="addMemberSelected" v-model="addMemberRole" class="grm-select">
        <option v-for="r in addMemberCompatibleRoles" :key="r" :value="r">{{ $t('common.mediaGroups.' + roleKey(r)) }}</option>
      </select>
      <div v-if="mg.ungroupedHasMore.value" class="grm-pagination"><button class="grm-btn" :disabled="mg.ungroupedLoading.value" @click="mg.loadMoreUngrouped(currentPageId)">{{ $t('common.mediaGroups.loadMore') }}</button></div>
    </div>
    <div class="grm-dialog-footer">
      <button class="grm-btn" @click="showGroupAddMemberPicker = false">{{ $t('common.cancel') }}</button>
      <button class="grm-btn grm-btn-primary" :disabled="!addMemberCanConfirm" @click="handleGroupAddMemberConfirm">{{ $t('common.confirm') }}</button>
    </div>
  </div></div>

  <!-- Phase 16: 更换主资源选择器 -->
  <div v-if="showGroupChangeMainPicker" class="grm-dialog-overlay" @mousedown="showGroupChangeMainPicker = false"><div class="grm-dialog" @mousedown.stop role="dialog" aria-modal="true">
    <div class="grm-dialog-header"><h3>{{ $t('common.mediaGroups.changeMain') }}</h3><button class="grm-dialog-close" @click="showGroupChangeMainPicker = false" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="16" /></button></div>
    <div class="grm-dialog-body">
      <div v-if="changeMainCandidates.length === 0" class="grm-empty">{{ $t('common.mediaGroups.noAlternateMainResource') }}</div>
      <label v-for="m in changeMainCandidates" :key="m.id" class="grm-picker-option" :class="{ selected: changeMainSelected === m.id }">
        <input type="radio" :value="m.id" v-model="changeMainSelected">
        <span>{{ m.resourceType }}/{{ m.resourceId }} ({{ m.role }})</span>
      </label>
    </div>
    <div class="grm-dialog-footer">
      <button class="grm-btn" @click="showGroupChangeMainPicker = false">{{ $t('common.cancel') }}</button>
      <button class="grm-btn grm-btn-primary" :disabled="!changeMainCanConfirm" @click="handleGroupChangeMainConfirm">{{ $t('common.confirm') }}</button>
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
    :parent-folder-name="pendingCreateParentFolderName"
    :busy="folderDialogSaving"
    :track-pending-op="(id: string) => folderTree.trackPendingOp(id)"
    :clear-pending-op="(id: string) => folderTree.clearPendingOp(id)"
    @close="closeFolderDialog"
    @confirm="handleFolderConfirm"
  />

  <!-- Phase 15: 树形文件夹选择器 -->
  <FolderPickerDialog
    :visible="showFolderPicker"
    :busy="folderPickerSaving"
    :page-id="currentPageId"
    :show-root-option="pickerShowRootOption"
    :disabled-folder-ids="pickerDisabledFolderIds"
    :title="pickerTitle"
    :descendant-scanning="pickerDescendantScanning"
    :descendant-error="pickerDescendantError"
    @close="closeFolderPicker"
    @select="handlePickerSelect"
    @create-new="openFolderDialogFromPicker"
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
    <div v-for="item in [{l:$t('common.mediaGroups.openDetail'),a:'openDetail'},{l:$t('common.mediaGroups.play'),a:'play'},{l:$t('common.mediaGroups.addMember'),a:'addMember'},{l:$t('common.mediaGroups.changeMain'),a:'changeMain'},{l:$t('common.mediaGroups.merge'),a:'merge'},{l:$t('common.mediaGroups.split'),a:'split'},{type:'sep'},{l:$t('common.mediaGroups.dissolve'),a:'dissolve',danger:true}]" :key="item.a||'sep'" @click="item.a && handleGroupContextAction(item.a)" :style="{padding:'6px 14px',cursor:item.a?'pointer':'default',fontSize:'13px',color:item.danger?'#b91c1c':item.type==='sep'?'transparent':(item.a?'inherit':'transparent'),borderTop:item.type==='sep'?'1px solid rgba(128,128,128,.15)':'none',margin:item.type==='sep'?'3px 0':'0'}">{{ item.type === 'sep' ? '' : item.l }}</div>
  </div>
</template>

<script lang="ts">
import { chooseImageResourceCover, readImageResourceEntries } from '../utils/imageResourceEntries'
import { defineComponent, ref, shallowRef, computed, onMounted, onBeforeUnmount, watch, toRefs, getCurrentInstance, nextTick, toRaw } from 'vue'
import BaseView from './BaseView.vue'
import MediaCard from './MediaCard.vue'
import DetailPanel from './DetailPanel.vue'
import AppIcon from './common/AppIcon.vue'
import AppPageHeader from './common/AppPageHeader.vue'
import AdaptiveWorkspaceShell from './ui-shell/AdaptiveWorkspaceShell.vue'
import LibraryPageFrame from './library-shell/LibraryPageFrame.vue'
import ResourceContextPanel from './library-shell/ResourceContextPanel.vue'
import ResourceLibraryCollection from './resource-library/ResourceLibraryCollection.vue'
import ResourceLibraryFolderTree from './resource-library/ResourceLibraryFolderTree.vue'
import ResourceLibraryContextContent from './resource-library/ResourceLibraryContextContent.vue'
import ResourceLibraryGroupSection from './resource-library/ResourceLibraryGroupSection.vue'
import TypeCapsuleBar from './resource-library/TypeCapsuleBar.vue'
import ResourceFilterSummary from './resource-library/ResourceFilterSummary.vue'
import { createResourceFilterPresentation } from './resource-library/resourceFilterPresentation'
import { buildTypeCapsuleScopes, typeCapsuleRouteName, type TypeCapsuleScope } from './resource-library/typeCapsuleScopes'
import FilterSidebar from './FilterSidebar.vue'
import { useWorkspacePanels } from '../composables/useWorkspacePanels'
import { resolveIconKey } from '../utils/iconRegistry'
import AlbumPagesGrid from './image/AlbumPagesGrid.vue'
import ComicViewer from './ComicViewer.vue'
import PdfReader from './PdfReader.vue'
import TextReader from './TextReader.vue'
import type { UseTextReading } from '../composables/useTextReading'
import EbookReader from './epub-reader-v2/EbookReader.vue'
import ContentView from './epub-reader-v2/ContentView.vue'
import PathUpdateDialog from './PathUpdateDialog.vue'
import { useBatchImportCoordinator } from '../composables/useBatchImportCoordinator'
import { createResourceFromCandidate, normalizePathForComparison } from '../services/BatchImportService'
import type { ParsedBookmark } from '../utils/BookmarkParser'
import { activateFocusTrap, isolateBackground } from '../utils/modalFocus'
import AppModal from './common/AppModal.vue'
import AppButton from './common/AppButton.vue'
import BatchAddTagDialog from './BatchAddTagDialog.vue'
import BatchDeleteTagDialog from './BatchDeleteTagDialog.vue'
import BatchDeleteConfirmDialog from './BatchDeleteConfirmDialog.vue'
import CategoryPickerDialog from './category/CategoryPickerDialog.vue'
import BookmarkImportDialog from './BookmarkImportDialog.vue'
import { createResourcePage } from '../composables/createResourcePage'
import { createPendingWriteExitOwner } from '../composables/createPendingWriteExitOwner'
import confirmService from '../utils/ConfirmService'
import type { PathUpdateInfo, ResourceSortSaveExitOwner } from '../composables/useResourcePage'
import { useDragAndDrop } from '../composables/useDragAndDrop'
import { useResourceFolders } from '../composables/useResourceFolders'
import { useResourceFolderActions } from '../composables/useResourceFolderActions'
import { useResourceLibraryActions, type FolderContextMenuPayload, type ResourceActionOptions } from '../composables/useResourceLibraryActions'
import {
  isBasicExtractArchiveFile,
  isValidArchiveSourcePath,
  useArchive,
  type ArchiveItem,
  type ArchiveOperationResult,
} from '../composables/useArchive'
import { useFolderTree } from '../composables/useFolderTree'
import { useResourceLibraryFolderTree, type FolderTreeSearchRow } from '../composables/useResourceLibraryFolderTree'
import FolderTreeChildren from './FolderTreeChildren.vue'
import FolderBreadcrumb from './FolderBreadcrumb.vue'
import FolderDeleteConfirmDialog from './FolderDeleteConfirmDialog.vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import type { ImportCandidate, BatchImportSummary } from '../types/batch-import'
// 资源类导入
import { Game } from '@resources/game.ts'
import type { GameLaunchConfig } from '../types/gameLaunchConfig.ts'
import { validateGameLaunchConfig } from '../utils/gameLaunchConfig.ts'
import { Software } from '@resources/soft.ts'
import { Manga } from '@resources/manga.ts'
import { SingleImage } from '@resources/singleImage.ts'
import { Video } from '@resources/video.ts'
import { VideoFolder } from '@resources/videoFolder.ts'
import { ResourceField } from '../configs/resources/base/ResourceField.ts'
import { Novel } from '@resources/novel.ts'
import { Website } from '@resources/website.ts'
import websiteManager from '../utils/WebsiteManager'
import { Audio } from '@resources/audio.ts'
import { AudioFolder } from '@resources/audioFolder.ts'
import { Other } from '@resources/other.ts'
import { pageConfigLoader, type PageConfig } from '../configs/pages/PageConfigLoader.ts'
import { executeActionHandler, getActionHandler, type ActionHandlerContext, type ActionExecutionResult, type NovelReaderKind, type NovelReaderProgressPatch } from '../utils/ResourceActionHandlers'
import { reportResourceActionForAcceptance } from '../utils/resourceActionAcceptanceObservation'
import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'
import { resolveResourceAvailability } from '../services/ResourceAvailabilityService'
import type { StorageBinding } from '../types/storageBinding'
import { classifyNovelFile } from '../constants/novelExtensions'
import { executeResourceFolderAction } from '../utils/genericResourceFolderAction'
import { recordActivityFromParts } from '../services/ResourceActivityService'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'
import {
  buildResourceFormCandidate,
  buildResourceModelCandidate,
  buildResourceModelFieldPatch,
  isResourceModelFieldPatchCurrent,
  resourceModelFieldPatchValue,
} from '../utils/resourceModelCandidate'
// Phase 12: 统一收藏切换入口 + 广播订阅 + 深链消费
import { toggleFavorite as toggleFavoriteService, onFavoriteChanged } from '../services/favoriteService'
import { canonicalTypeOf, isFavoritableResourceType, isResourceFavorited } from '../utils/favoriteStatus'
import { inspectResourceReferenceQuery, removeReferenceFields } from '../utils/resourceRouteReference'
import type { WorkspaceTabStateSnapshot } from '../types/workspace-tab'
import { normalizeResourceType, getResourceReferenceFromItem } from '../utils/resourceReference'
import { isRemoteWebsiteResource } from '../utils/resourceLocalAvailability'
import type { ResourceReference } from '../types/resourceReference'
import type { ResourceFolderData } from '../types/ResourceFolder'
import type { HomeContextFolderCrumb } from '../composables/useHomeContextFolder'
import type { HomeGroupMemberSelection } from '../composables/useHomeContextGroup'
import { categoryMemberRefFromItem, categoryMemberRefsFromItems } from '../utils/categoryMemberRef'
import { buildSearchLocation } from '../utils/searchQueryRoute'
import { buildTagSearchLocation } from '../utils/tagQueryRoute'
import { useRoute, useRouter } from 'vue-router'
import i18n from '../locales'
import { useGameRunningStore } from '../stores/game-running'
import type {
  GameSessionBindingSnapshot,
  GameSessionResourceRef,
  GameSessionSnapshot,
} from '../types/gameSession'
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
import type { RecommendationContext, RecommendationHit } from '../types/recommendation'
import { useResourceFilter } from '../composables/useResourceFilter'
import { useResourceCollection } from '../composables/useResourceCollection'
import { buildCategoryLocation } from '../utils/categoryRoute'
import { readMediaResourceRows, hydrateMediaResource, mediaResourceKey, type HydratedMemberResource } from '../utils/mediaResourceHydration'
import { useDetailPanelState } from '../composables/useDetailPanelState'
import { useResourceViewers } from '../composables/useResourceViewers'
import { useComicViewerSession, resourceIdentityKey, type ComicViewerLease } from '../composables/useComicViewerSession'
import { useWorkspaceStartRouteNavigation } from '../composables/useWorkspaceStartNavigation'
// 第22阶段｜页面富集任务卸载失效与陈旧整页保存阻断：六类富集作业统一生命周期门禁
import { useResourceEnrichment } from '../composables/useResourceEnrichment'
import { useImagePages } from '../composables/image/useImagePages'
import { useImageCache } from '../composables/image/useImageCache'
import { useVideoDuration } from '../composables/video/useVideoDuration'
import { useAudioDuration } from '../composables/audio/useAudioDuration'
import { useVideoFolder } from '../composables/video/useVideoFolder'
import { useVideoPlayback } from '../composables/video/useVideoPlayback'
import { useVideoThumbnail } from '../composables/video/useVideoThumbnail'
import ResourceOpenWithDialog from './ResourceOpenWithDialog.vue'
import GameProcessBindingDialog from './GameProcessBindingDialog.vue'
import type { FolderVideo, VideoPathRef, VideoPlaybackResult } from '../types/video'
import type { ResourceOpenWithChoice, ResourceOpenWithKind } from '../types/resourceOpenWith'
import { isResourceOpenWithChoice } from '../utils/resourceOpenWith'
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
import GroupCreateDialog from './GroupCreateDialog.vue'
import GroupMergeConfirmDialog from './GroupMergeConfirmDialog.vue'
import GroupSplitDialog from './GroupSplitDialog.vue'
import MediaGroupDetailPanel from './MediaGroupDetailPanel.vue'
import { useMediaGroups, type MediaGroupWriteExitOwner } from '../composables/useMediaGroups'
import type { MediaGroupData } from '../types/MediaGroup'
import { normalizeMediaResourceIdentity, resolveMediaPageId, getCompatibleRolesForAddMember, getCompatibleRoles, canOwnManualMediaGroup } from '../utils/mediaResourceIdentity'
import { createResourceClassByTypeMap, mediaCardTypeForResource, resolveChildInstances } from '../utils/resourceTypeRegistry'

type TextReaderExitOwner = Pick<UseTextReading, 'prepareExit' | 'abortExit' | 'commitExit'>
type TextReaderModalOwner = TextReaderExitOwner & { handleLocalEscape?: () => boolean }
let nextNovelReaderDialogId = 0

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

type RegisteredResourceDescriptor = {
  readonly pageType: string
  readonly resourceClass: any
  readonly resourceTypeValue: string
  readonly canonicalType: string
}

function registeredResourceDescriptor(rawResource: unknown): RegisteredResourceDescriptor | null {
  if (rawResource === null || typeof rawResource !== 'object') return null
  const raw = rawResource as Record<string, any>
  const rawType = BaseResources.extractPrimitiveValue(raw.resourceType?.value ?? raw.resourceType)
  if (typeof rawType !== 'string') return null
  const canonicalType = normalizeMediaResourceIdentity(rawType)
  if (!canonicalType) return null

  for (const [pageType, descriptor] of Object.entries(resourceClassMap)) {
    if (normalizeMediaResourceIdentity(descriptor.resourceTypeValue) !== canonicalType) continue
    return {
      pageType,
      resourceClass: descriptor.resourceClass,
      resourceTypeValue: descriptor.resourceTypeValue,
      canonicalType,
    }
  }
  return null
}

function registeredResourceInstanceDescriptor(resource: unknown): RegisteredResourceDescriptor | null {
  if (!(resource instanceof BaseResources)) return null
  const descriptor = registeredResourceDescriptor(resource)
  return descriptor && resource instanceof descriptor.resourceClass ? descriptor : null
}

function scraperTableForResource(resource: unknown): string | null {
  const descriptor = registeredResourceInstanceDescriptor(resource)
  if (!descriptor) return null
  const match = Object.entries(resourceClassMap).find(([pageType, candidate]) =>
    candidate.resourceClass === descriptor.resourceClass &&
    normalizeMediaResourceIdentity(candidate.resourceTypeValue) === descriptor.canonicalType &&
    RESOURCE_TYPE_TO_SCRAPER_TABLE[pageType],
  )
  return match ? RESOURCE_TYPE_TO_SCRAPER_TABLE[match[0]] : null
}

function cloneResourceContextMenuItems(items: readonly any[]): any[] {
  return items.map((item) => ({
    ...item,
    ...(Array.isArray(item?.children) ? { children: cloneResourceContextMenuItems(item.children) } : {}),
  }))
}

/** Vue may expose the same instance through its cached proxy or raw object. */
function sameResourceObjectReference(left: unknown, right: unknown): boolean {
  if (left === right) return true
  return left !== null && typeof left === 'object' && right !== null && typeof right === 'object' &&
    toRaw(left) === toRaw(right)
}

function resourceOpenWithKind(resource: unknown): ResourceOpenWithKind | null {
  if (!(resource instanceof BaseResources)) return null
  const rawType = BaseResources.extractPrimitiveValue(resource.resourceType?.value ?? resource.resourceType)
  switch (normalizeMediaResourceIdentity(typeof rawType === 'string' ? rawType : null)) {
    case 'website': return 'website'
    case 'singleImage': return 'singleImage'
    case 'manga': return 'manga'
    case 'video': return 'video'
    default: return null
  }
}

function resourceOpenWithPath(resource: BaseResources, kind: ResourceOpenWithKind, episodePath?: string): string | null {
  if (episodePath !== undefined) return episodePath.trim() ? episodePath : null
  const raw = kind === 'website'
    ? BaseResources.extractPrimitiveValue(resource.resourcePath?.value ?? resource.resourcePath)
    : BaseResources.extractPrimitiveValue(
      resource.resourcePath?.value ?? resource.filePath?.value ?? resource.resourcePath ?? resource.filePath,
    )
  return typeof raw === 'string' && raw.trim() ? raw : null
}

function resourceOpenWithBindingSnapshot(resource: unknown): string | null {
  if (!resource || typeof resource !== 'object') return null
  const binding = BaseResources.extractPrimitiveValue((resource as any).storageBinding?.value ?? (resource as any).storageBinding)
  try { return JSON.stringify(binding ?? null) ?? 'null' } catch { return null }
}

function resourceOpenWithChoice(resource: BaseResources, kind: ResourceOpenWithKind): ResourceOpenWithChoice | null | undefined {
  const field = (resource as any).openWith
  const value = field instanceof ResourceField ? field.value : field
  if (value === undefined || value === null) return null
  if (!isResourceOpenWithChoice(value, kind)) return undefined
  return value.mode === 'program' ? { mode: 'program', programId: value.programId }
    : value.mode === 'internal' ? { mode: 'internal' } : { mode: 'system' }
}

function copyResourceOpenWithChoice(choice: ResourceOpenWithChoice): ResourceOpenWithChoice {
  return choice.mode === 'program'
    ? { mode: 'program', programId: choice.programId }
    : choice.mode === 'internal' ? { mode: 'internal' } : { mode: 'system' }
}

function resourceOpenWithChoiceSignature(resource: BaseResources, kind: ResourceOpenWithKind): string {
  const choice = resourceOpenWithChoice(resource, kind)
  if (choice === undefined) return 'invalid'
  if (choice === null) return 'inherit'
  return choice.mode === 'program' ? `program:${choice.programId}` : choice.mode
}

function resourceOpenWithErrorKey(code: string | undefined): string {
  const keys: Record<string, string> = {
    OPEN_WITH_INVALID_REQUEST: 'invalidRequest',
    OPEN_WITH_INVALID_SETTINGS: 'invalidSettings',
    OPEN_WITH_INVALID_CHOICE: 'invalidChoice',
    OPEN_WITH_SETTINGS_READ_FAILED: 'settingsReadFailed',
    OPEN_WITH_PROGRAM_NOT_FOUND: 'programNotFound',
    OPEN_WITH_PROGRAM_KIND_MISMATCH: 'programKindMismatch',
    OPEN_WITH_PROGRAM_UNAVAILABLE: 'programUnavailable',
    OPEN_WITH_TARGET_INVALID: 'targetInvalid',
    OPEN_WITH_TARGET_UNAVAILABLE: 'targetUnavailable',
    OPEN_WITH_DISPATCH_FAILED: 'dispatchFailed',
    UNSUPPORTED_PLATFORM: 'unsupportedPlatform',
    OPEN_WITH_API_UNAVAILABLE: 'apiUnavailable',
    UNAUTHORIZED: 'unauthorized',
  }
  const key = code ? keys[code] : undefined
  return key ? `settings.openWith.errors.${key}` : 'settings.openWith.temporary.openFailed'
}

export default defineComponent({
  name: 'GenericResourceView',
  components: {
    BaseView,
    MediaCard,
    DetailPanel,
    AppIcon,
    AppModal,
    AppButton,
    AppPageHeader,
    AdaptiveWorkspaceShell,
    LibraryPageFrame,
    ResourceContextPanel,
    ResourceLibraryContextContent,
    ResourceLibraryCollection,
    ResourceLibraryFolderTree,
    TypeCapsuleBar,
    ResourceFilterSummary,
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
    ResourceOpenWithDialog,
    GameProcessBindingDialog,
    BatchAddTagDialog,
    BatchDeleteTagDialog,
    BatchDeleteConfirmDialog,
    CategoryPickerDialog,
    BookmarkImportDialog,
    // Phase 16: Media groups
    // Round 23D 阶段三第三个内部步骤：媒体组主视图收敛为 ResourceLibraryGroupSection（复用 ResourcePackageCardShell）。
    ResourceLibraryGroupSection,
    MediaGroupDetailPanel,
    GroupCreateDialog,
    GroupMergeConfirmDialog,
    GroupSplitDialog,
    // Phase 19 Round 2: 推荐区
    RecommendationSection,
  },
  emits: ['filter-data-updated', 'workspace-ready'],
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
    workspaceTabState: {
      type: Object as () => WorkspaceTabStateSnapshot | null,
      required: false,
      default: null,
    },
  },
  setup(props, { emit }) {
    const t = (key: string) => i18n.global.t(key) as string
    const isFolderWindow = computed(() => props.folderWindowScope !== null)
    // Ordinary resource routes share one panel preference; each folder window uses its own stable scope.
    const folderWindowPanelId = typeof props.folderWindowScope?.folderId === 'string'
      ? props.folderWindowScope.folderId.trim()
      : ''
    const workspacePanelSurfaceKey = isFolderWindow.value
      ? (folderWindowPanelId.length > 0
          ? `resource-library:folder-window:${folderWindowPanelId}`
          : 'resource-library:folder-window')
      : 'resource-library:categories'

    // Round 4C：个人媒体库工作区外壳（左筛选辅助区 + 主内容区；窄窗覆盖弹出/隐藏）
    const workspacePanels = useWorkspacePanels({
      leftOpen: true,
      rightOpen: false,
      surfaceKey: workspacePanelSurfaceKey,
      rememberExplicitChoice: true,
    })
    const {
      leftOpen: workspaceLeftOpen,
      rightOpen: workspaceRightOpen,
      layoutPressure: workspaceLayoutPressure,
      viewportMode: workspaceViewportMode,
      setHostWidth: setWorkspaceHostWidth,
      setViewportMode: setWorkspaceViewportMode,
      setLeftOpen: setWorkspaceLeftOpen,
      setRightOpen: setWorkspaceRightOpen,
      requestPanelOpen: requestWorkspacePanelOpen,
      releasePanelRequest: releaseWorkspacePanelRequest,
    } = workspacePanels
    // Project one overlay at a time without changing the saved open preferences.
    // This matches the aggregate library's existing narrow-workspace behavior.
    const workspaceOverlaySide = ref<'left' | 'right' | null>(null)
    // A docked empty-pane preference is not permission to open a blocking modal.
    const workspaceRightManuallyOpenedOverlay = ref(false)
    const workspaceRightOverlay = computed(() =>
      workspaceViewportMode.value !== 'desktop' || workspaceLayoutPressure.value,
    )
    const workspaceBothOverlay = computed(() =>
      workspaceViewportMode.value === 'compact' || workspaceLayoutPressure.value,
    )
    const workspaceRightEligible = computed(() => workspaceRightOpen.value && (
      !workspaceRightOverlay.value || rightContextOwner.value !== null || workspaceRightManuallyOpenedOverlay.value
    ))
    watch([workspaceViewportMode, workspaceLayoutPressure], () => {
      workspaceRightManuallyOpenedOverlay.value = false
    }, { flush: 'sync' })
    const workspaceVisibleOverlaySide = computed(() => {
      if (!workspaceBothOverlay.value) return null
      if (workspaceOverlaySide.value === 'left' && workspaceLeftOpen.value) return 'left'
      if (workspaceOverlaySide.value === 'right' && workspaceRightEligible.value) return 'right'
      if (workspaceRightEligible.value) return 'right'
      // A saved docked filter preference must not auto-open a modal on resize.
      return null
    })
    watch(workspaceBothOverlay, () => { workspaceOverlaySide.value = null }, { flush: 'sync' })
    const workspaceLeftVisible = computed(() => workspaceBothOverlay.value
      ? workspaceVisibleOverlaySide.value === 'left' : workspaceLeftOpen.value)
    const workspaceRightVisible = computed(() => workspaceBothOverlay.value
      ? workspaceVisibleOverlaySide.value === 'right' : workspaceRightEligible.value)
    function onWorkspaceLeftToggle(open: boolean) {
      if (open && workspaceBothOverlay.value) workspaceOverlaySide.value = 'left'
      setWorkspaceLeftOpen(open)
    }
    const getWorkspacePanelsExitOwner = (): Pick<
      ReturnType<typeof useWorkspacePanels>,
      'prepareExit' | 'abortExit' | 'commitExit'
    > => workspacePanels

    // 页面级共享页头（pageConfig 驱动；icon 经受信注册表解析）
    const pageHeaderTitle = computed(() => props.pageConfig?.name || props.resourceType || '资源')
    const pageHeaderDescription = computed(() => props.pageConfig?.description || '')
    const pageHeaderIcon = computed(() => resolveIconKey(props.pageConfig?.icon || ''))

    // 筛选器数据本地镜像：供页面内 FilterSidebar 渲染（同时保持向上 emit 兼容 App.vue）
    const pageFilterData = ref<{ filters: any[] }>({ filters: [] })
    const pageFilterLoading = ref(true)
    const filterPresentation = createResourceFilterPresentation()
    onBeforeUnmount(() => filterPresentation.dispose())
    const publishFilterData = (filterData: any) => {
      pageFilterData.value = filterData && Array.isArray(filterData.filters) ? filterData : { filters: [] }
      pageFilterLoading.value = false
      emit('filter-data-updated', pageFilterData.value)
    }
    // 本地 FilterSidebar → 直接调用组件 handleFilterEvent（主窗口与文件夹窗口均可用，无全局事件依赖）
    const currentInstance = getCurrentInstance()
    const workspaceRoot = ref<HTMLElement | null>(null)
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
    const toolbarPageConfig = computed(() => props.pageConfig?.id
      ? pageConfigLoader.getPageConfig(props.pageConfig.id)
      : pageConfig.value)
    const resolvedToolbarConfig = computed(() => props.pageConfig?.toolbarConfig ?? toolbarPageConfig.value?.toolbarConfig)
    // Share full definitions with the existing sorter; display-only IDs/labels
    // cannot resolve custom sort IDs through a different system-page config.
    const toolbarSortOptions = computed(() => {
      const canonicalOptions = toolbarPageConfig.value?.sortOptions ?? toolbarPageConfig.value?.toolbarConfig?.sortOptions
      const options = props.pageConfig?.sortOptions ?? props.pageConfig?.toolbarConfig?.sortOptions
        ?? canonicalOptions ?? resolvedToolbarConfig.value?.sortOptions
      // Legacy label-only overrides retain the comparator for the same page/ID.
      // Never infer custom fields or borrow another page's sort definitions.
      return options?.map(option => {
        const canonical = canonicalOptions?.find(candidate => candidate.id === option.id)
        return { ...option, field: option.field ?? canonical?.field, order: option.order ?? canonical?.order }
      })
    })
    const toolbarConfig = computed(() => {
      // Route props contain navigation metadata, not the full JSON configuration.
      // Identity-scoped JSON defaults never borrow another custom page's toolbar;
      // explicit consumer overrides (including empty items/options) win.
      const toolbarPage = toolbarPageConfig.value
      const pageToolbar = resolvedToolbarConfig.value
      const baseItems = pageToolbar?.items ?? []
      const modeButtons: ToolbarModeButton[] = [
        {
          id: 'toggle-grid-list',
          type: 'button',
          buttonType: 'secondary',
          icon: viewMode.value === 'list' ? 'category-center' : 'clipboard',
          label: viewMode.value === 'list' ? '网格' : '列表',
          action: 'toggleGridList',
        },
      ]
      if (canUseMediaGroups.value) {
        modeButtons.push({
          id: 'toggle-groups-mode',
          type: 'button',
          buttonType: 'secondary',
          icon: viewMode.value === 'groups' ? 'clipboard' : 'category-center',
          label: viewMode.value === 'groups' ? '网格' : '媒体组',
          action: 'toggleViewMode',
        })
      }
      if (canUseMediaGroups.value && viewMode.value === 'groups') {
        modeButtons.push({ id: 'create-group', type: 'button', icon: 'plus', label: '创建媒体组', action: 'showGroupCreateDialog' })
      }
      // 右侧控制（多选/布局/排序）：页面基础 items 已含时不再重复添加，避免重复渲染。
      const rightControls: ToolbarModeButton[] = []
      const baseItemTypes = (pageToolbar?.items ?? []).map((item: { type?: string }) => item.type)
      if (!baseItemTypes.includes('multi-select')) rightControls.push({ type: 'multi-select' })
      if (!baseItemTypes.includes('layout')) rightControls.push({ type: 'layout' })
      // 页面的真实排序选项在 pageConfig.sortOptions（顶层），并非一定在 toolbarConfig.sortOptions。
      if (toolbarSortOptions.value?.length && !baseItemTypes.includes('sort')) rightControls.push({ type: 'sort' })
      return {
        ...(pageToolbar ?? {}),
        // Keep the resource page's persistence key when projecting mode buttons.
        pageType: props.pageConfig?.id || toolbarPage?.id || '',
        sortOptions: toolbarSortOptions.value?.map(o => ({ id: o.id, label: o.label })),
        items: [...baseItems, ...modeButtons.filter(button => !baseItems.some(item => item.action === button.action)), ...rightControls],
      }
    })

    // Round 23D 阶段三第三个内部步骤：ResourceLibraryGroupSection 用于成员/未分组规范身份
    // 水合的真实资源集合（当前页已加载资源；由 useResourceCollection 写入 items）。
    // Supplemental, read-only projection. Never enters items or collection/save/filter owners.
    const groupReferencedResources = shallowRef<readonly { resource: HydratedMemberResource; pageId: string }[]>([])
    const groupDialogCandidateResources = shallowRef<readonly { resource: HydratedMemberResource; pageId: string }[]>([])
    const groupSectionResources = computed(() => [
      ...items.value,
      ...groupReferencedResources.value.map(entry => entry.resource),
      ...(showGroupCreateDialog.value && viewMode.value === 'groups'
        ? groupDialogCandidateResources.value.map(entry => entry.resource)
        : []),
    ])

    // Round 23D 阶段一内部第二个步骤：grid/list 切换与 groups 切换互不覆盖，且都不重新加载资源集合。
    // grid <-> list 只改变当前集合表现组件；groups 仍走原 FunGrid 与媒体组状态,仅在进入 groups 时拉取媒体组。
    function toggleViewMode() {
      if (viewMode.value === 'groups') {
        viewMode.value = 'grid'
      } else if (canUseMediaGroups.value) {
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
    type GroupPlayCapture = {
      readonly group: MediaGroupData
      readonly groupId: string
      readonly pageId: string
      readonly version: number
      readonly hasMain: boolean
      readonly mainResourceId: string | null
      readonly mainResourceType: string | null
    }
    const groupContextMenuTarget = ref<GroupPlayCapture | null>(null)
    let groupPlayGeneration = 0

    const captureGroupPlay = (group: MediaGroupData | null | undefined): GroupPlayCapture | null => {
      if (!group) return null
      const main = group.members.find(member => member.role === 'main')
      return {
        group,
        groupId: String(group.id ?? '').trim(),
        pageId: String(group.pageId ?? '').trim(),
        version: group.version,
        hasMain: group.hasMain,
        mainResourceId: main ? String(main.resourceId ?? '').trim() : null,
        mainResourceType: main ? String(main.resourceType ?? '') : null,
      }
    }

    function handleGroupContextMenu(event: MouseEvent, group: MediaGroupData) {
      event.preventDefault()
      selectedGroup.value = group
      groupContextMenuTarget.value = captureGroupPlay(group)
      groupContextMenuPos.value = { x: event.clientX, y: event.clientY }
      showGroupContextMenu.value = true
    }

    function handleGroupContextAction(action: string) {
      const menuGroup = groupContextMenuTarget.value
      const currentGroup = selectedGroup.value
      showGroupContextMenu.value = false
      if (!currentGroup && !(action === 'play' && menuGroup)) return
      switch (action) {
        case 'openDetail': if (currentGroup) openGroupDetail(currentGroup, true); break
        case 'addMember': handleGroupAddMember(); break
        case 'changeMain': handleGroupChangeMain(); break
        case 'merge': handleGroupMerge(); break
        case 'split': handleGroupSplit(); break
        case 'dissolve': handleGroupDissolve(); break
        case 'play': void handleGroupPlayCapture(menuGroup ?? captureGroupPlay(currentGroup)); break
      }
    }

    // Round 23D 阶段三第三个内部步骤：ResourceLibraryGroupSection 事件回到真实回调。
    // select-group → 设置同一 selectedGroup 并打开唯一右栏中的 MediaGroupDetailPanel；
    // group-contextmenu → 复用既有 handleGroupContextMenu；
    // member-select / ungrouped-select → 统一详情选择链 showDetailAndRecordActivity。
    function openGroupDetail(group: MediaGroupData, explicit = false): void {
      selectedGroup.value = group
      showGroupDetailPanel.value = true
      detailPanel.closeDetail()
      if (explicit) onRightPanelToggle(true)
    }

    function handleGroupSectionSelect(group: MediaGroupData) {
      openGroupDetail(group, true)
    }
    function handleGroupSectionContextMenu(event: MouseEvent, group: MediaGroupData) {
      handleGroupContextMenu(event, group)
    }
    function handleGroupSectionMemberSelect(resource: unknown) {
      selectMediaGroupResource(resource)
    }
    function handleGroupSectionUngroupedSelect(resource: unknown) {
      selectMediaGroupResource(resource)
    }

    const showFolderDialog = ref(false)
    const folderDialogMode = ref<'add' | 'edit'>('add')
    const editingFolder = ref<any>(null)
    const showFolderPicker = ref(false)
    const folderPickerSaving = ref(false)
    const folderPickerSaveFailed = ref(false)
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
    const folderDialogSaving = ref(false)
    const folderDialogSaveFailed = ref(false)
    const folderDialogFromPicker = ref(false)
    let folderDialogDisposed = false
    const pendingCreateParentFolderName = computed(() => {
      const parentId = pendingCreateParentFolderId.value
      if (!parentId) return ''
      const known = new Map(folderComposable.folders.value.map(folder => [folder.id, folder]))
      for (const cache of folderTree.childrenCache.value.values()) {
        for (const folder of cache.folders) known.set(folder.id, folder)
      }
      const parts: string[] = []
      const seen = new Set<string>()
      let id: string | null = parentId
      while (id && !seen.has(id)) {
        seen.add(id)
        const folder = known.get(id)
        if (!folder) break
        parts.unshift(folder.name)
        id = folder.parentFolderId ?? null
      }
      return parts.join(' / ') || i18n.global.t('common.folders.tree.unnamed')
    })
    const showSyncTagsDialog = ref(false)
    const showFolderCoverPicker = ref(false)
    // Phase 9: pending folder context for create+import flow
    const pendingFolderContext = ref<{ folderId: string; folderTags: string[]; syncTags: boolean } | null>(null)
    // Phase 15: nested folder tree
    const folderTree = useFolderTree()
    const folderTreeResourceClassByType = createResourceClassByTypeMap()
    const folderTreeResourceInstances = new WeakMap<object, BaseResources>()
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
      return registeredResourceDescriptor(raw)?.resourceClass ?? null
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

    const refreshFolderChildCounts = async (shouldCommit: () => boolean = () => true) => {
      const folders = folderComposable.folders?.value || []
      for (const f of folders) {
        try {
          const count = await folderComposable.getChildCount(f.id)
          if (!shouldCommit()) return
          folderChildCounts.value = { ...folderChildCounts.value, [f.id]: count }
        } catch { /* ignore */ }
      }
    }

    // 文件夹对话框
    const openAddFolderDialog = (parentId?: string | null) => {
      if (folderDialogSaving.value || folderDialogDisposed) return
      folderDialogFromPicker.value = false
      folderDialogMode.value = 'add'
      editingFolder.value = null
      pendingCreateParentFolderId.value = parentId ?? null
      showFolderDialog.value = true
    }

    const openFolderDialogFromPicker = () => {
      if (!showFolderPicker.value || folderDialogSaving.value || folderPickerSaving.value || folderDialogDisposed) return
      openAddFolderDialog()
      folderDialogFromPicker.value = true
      // Suspend presentation only: the existing picker still owns its resource/move target.
      showFolderPicker.value = false
    }

    const openEditFolderDialog = (folder: any) => {
      if (folderDialogSaving.value || folderDialogDisposed) return
      folderDialogFromPicker.value = false
      folderDialogMode.value = 'edit'
      editingFolder.value = folder
      showFolderDialog.value = true
    }

    const closeFolderDialog = () => {
      if (folderDialogSaving.value || folderDialogDisposed) return
      showFolderDialog.value = false
      folderDialogSaveFailed.value = false
      pendingCreateParentFolderId.value = null
      if (folderDialogFromPicker.value) {
        folderDialogFromPicker.value = false
        showFolderPicker.value = true
      }
    }

    const handleFolderConfirm = (folderData: any): Promise<void> => {
      if (folderDialogSaving.value || folderDialogDisposed || pageWrites.isPreparing()) return Promise.resolve()
      const pid = pageConfig.value?.id
      if (!pid) return Promise.resolve()
      const dialogMode = folderDialogMode.value
      const editFolderId = editingFolder.value?.id
      const createParentId = pendingCreateParentFolderId.value
      const sourceOpId = crypto.randomUUID()
      const returnToPicker = folderDialogFromPicker.value
      const dialogScope = batchSaveScopeKey.value
      const dialogScopeVersion = batchSaveScopeVersion
      const isDialogCurrent = () => !folderDialogDisposed
        && dialogScope === batchSaveScopeKey.value && dialogScopeVersion === batchSaveScopeVersion
      folderDialogSaving.value = true
      folderTree.trackPendingOp(sourceOpId)
      // Reuse the page's existing exit owner: an admitted save (including cover
      // finalization) must settle before quit; no second drain lifecycle.
      return pageWrites.track((async () => {
      try {
      if (dialogMode === 'add') {
        const syncTags = folderData.syncTagsToNewImports ?? true
        delete folderData.syncTagsToNewImports
        const result = await folderComposable.createFolder({
          pageId: pid,
          resourceType: canonicalResourceType,
          folder: { ...folderData, parentFolderId: createParentId },
        }, sourceOpId, isDialogCurrent)
        if (!result && isDialogCurrent()) folderDialogSaveFailed.value = true
        if (result && isDialogCurrent()) {
          folderDialogSaveFailed.value = false
          showFolderDialog.value = false
          await refreshFolderChildCounts()
          if (!isDialogCurrent()) return
          if (returnToPicker) {
            folderDialogFromPicker.value = false
            pendingCreateParentFolderId.value = null
            showFolderPicker.value = true
            return
          }
          if (pageWrites.isPreparing()) return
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
        if (editFolderId) {
          // Strip immutable fields from folderUpdate (parentFolderId, cover, etc.)
          const { coverMode, coverResourceId, cachedCoverPath, hasStagingCover, syncTagsToNewImports, parentFolderId, ...updatableFields } = folderData
          const result = await folderComposable.updateFolder(editFolderId, updatableFields, sourceOpId, isDialogCurrent)
          if (!result && isDialogCurrent()) folderDialogSaveFailed.value = true
          if (result && isDialogCurrent()) {
            if (hasStagingCover && coverMode) {
              const finalResult = await coverManager.finalizeFolderCover({
                folderId: editFolderId,
                coverMode,
                coverResourceId,
              })
              if (!isDialogCurrent()) return
              if (!finalResult.ok) {
                folderDialogSaveFailed.value = true
                notify.toast('warning', '封面设置失败', '文件夹信息已保存，封面设置失败：' + (finalResult.message || '未知错误'))
                return
              }
            }
            folderDialogSaveFailed.value = false
            showFolderDialog.value = false
          }
        }
      }
      } catch {
        if (isDialogCurrent()) folderDialogSaveFailed.value = true
      } finally {
        if (folderDialogSaveFailed.value && isDialogCurrent()) {
          notify.toast('error', '保存失败', '文件夹未能完整保存，请重试或取消')
        }
        folderTree.clearPendingOp(sourceOpId)
        folderDialogSaving.value = false
      }
      })())
    }

    // Phase 15: 文件夹选择器
    const openFolderPickerForResource = (resource: any) => {
      if (folderPickerSaving.value || folderDialogDisposed || pageWrites.isPreparing()) return
      pickerMode.value = 'assign-resource'
      pickerTargetResource.value = resource
      pickerTargetFolder.value = null
      showFolderPicker.value = true
    }
    const openFolderPickerForMoveResource = (resource: any) => {
      if (folderPickerSaving.value || folderDialogDisposed || pageWrites.isPreparing()) return
      pickerMode.value = 'move-resource'
      pickerTargetResource.value = resource
      pickerTargetFolder.value = null
      showFolderPicker.value = true
    }
    const openFolderPickerForMoveFolder = (folder: any) => {
      if (folderPickerSaving.value || folderDialogDisposed || pageWrites.isPreparing()) return
      pickerMode.value = 'move-folder'
      pickerTargetFolder.value = folder
      pickerTargetResource.value = null
      showFolderPicker.value = true
    }
    const closeFolderPicker = () => {
      if (folderPickerSaving.value) return
      folderPickerSaveFailed.value = false
      showFolderPicker.value = false
      pickerTargetResource.value = null
      pickerTargetFolder.value = null
    }
    const handlePickerSelect = async (selectedFolderId: string | null) => {
      if (folderPickerSaving.value || pageWrites.isPreparing() || folderDialogDisposed) return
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
      // Resource modes share the existing complete action owner. Never send
      // ResourceField objects through IPC or leave the model stale after assign.
      const resource = pickerTargetResource.value
      if (!resource || (pickerMode.value === 'assign-resource' && !selectedFolderId)) return
      const scope = captureBatchSaveScope()
      const isCurrent = () => isBatchSaveScopeCurrent(scope)
      const previousParent = BaseResources.extractPrimitiveValue(resource.parentFolderId)
      const context = {
        isCurrent,
        // This whole operation is admitted below; persist its captured scope
        // directly rather than enqueueing a nested write behind itself at quit.
        persist: () => persistPageScope(scope),
        refreshCounts: () => refreshFolderChildCounts(isCurrent),
      }
      folderPickerSaving.value = true
      try {
        await enqueueResourceViewWrite(scope, async () => {
          const ok = selectedFolderId
            ? await handleMoveResource(resource, selectedFolderId, context)
            : await handleUnassignResource(resource, context)
          if (!isCurrent()) return
          if (!ok) {
            folderPickerSaveFailed.value = true
            notify.toast('error', '操作失败', '文件夹归属未能完整保存，请重试或取消')
            return
          }
          folderPickerSaveFailed.value = false
          showFolderPicker.value = false
          pickerTargetResource.value = null
          pickerTargetFolder.value = null
          const affected = new Set([previousParent, selectedFolderId].filter((id): id is string => typeof id === 'string' && !!id))
          for (const folderId of affected) {
            if (!isCurrent()) return
            await folderTree.refreshNode(folderId)
          }
          const expanded = expandedFolderId.value
          if (expanded && isCurrent()) await reloadExpandedChildren(expanded)
        })
      } catch {
        if (isCurrent()) {
          folderPickerSaveFailed.value = true
          notify.toast('error', '操作失败', '文件夹归属未能完整保存，请重试或取消')
        }
      } finally {
        folderPickerSaving.value = false
      }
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
    // GenericResourceView resolves system pages. A companion type (e.g. an image)
    // can belong to a group without its page supporting manual group ownership.
    const canUseMediaGroups = computed(() =>
      Boolean(currentPageId.value) && canOwnManualMediaGroup(canonicalResourceType),
    )
    const filterPresentationScopeKey = computed(() => currentPageId.value || canonicalResourceType)
    watch(filterPresentationScopeKey, (scopeKey) => filterPresentation.setScopeKey(scopeKey), { immediate: true })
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
    let groupReadGeneration = 0
    let groupReadDisposed = false
    watch([currentPageId, viewMode, items, mg.groups, mg.pageUngrouped], async () => {
      const generation = ++groupReadGeneration
      groupReferencedResources.value = []
      if (groupReadDisposed || viewMode.value !== 'groups') return
      const current = () => !groupReadDisposed && generation === groupReadGeneration
      const localKeys = new Set(items.value.map(item => mediaResourceKey(item.resourceType, item.id)))
      const refs = [...mg.pageUngrouped.value, ...mg.groups.value.flatMap(group => group.members)]
        .filter(ref => !localKeys.has(mediaResourceKey(ref.resourceType, ref.resourceId)))
      const api = window.electronAPI
      const rows = await readMediaResourceRows(refs,
        api?.sqliteGetPageData ? pageId => api.sqliteGetPageData(pageId) : undefined, current, currentPageId.value,
        api?.categoriesForResource ? reference => api.categoriesForResource(reference) : undefined)
      if (!current()) return
      const resources: { resource: HydratedMemberResource; pageId: string }[] = []
      const seen = new Set<string>()
      for (const reference of refs) {
        const key = mediaResourceKey(reference.resourceType, reference.resourceId)
        if (seen.has(key)) continue
        seen.add(key)
        const resolved = rows.get(key)
        if (!resolved) continue
        const resource = hydrateMediaResource(resolved.row, reference)
        if (resource) resources.push({ resource, pageId: resolved.pageId })
      }
      if (current()) groupReferencedResources.value = resources
    }, { flush: 'sync' })

    // Cross-type candidates are global attachment options, not group-page rows.
    // Hydrate them only for the visible create dialog, incrementally as more candidate
    // pages arrive, and keep successful/missing attempts cached while the options stay put.
    let groupCandidateContext = ''
    let groupCandidateContextGeneration = 0
    let groupCandidateListGeneration = 0
    let groupCandidateRequestGeneration = 0
    let groupCandidateDialogWasVisible = false
    let groupCandidateDisposed = false
    const groupCandidateCache = new Map<string, { resource: HydratedMemberResource; pageId: string }>()
    const groupCandidateAttempted = new Set<string>()
    const groupCandidateInFlight = new Set<string>()
    const clearGroupCandidateCache = () => {
      groupCandidateCache.clear()
      groupCandidateAttempted.clear()
      groupCandidateInFlight.clear()
      groupDialogCandidateResources.value = []
    }
    const publishGroupDialogCandidateResources = () => {
      if (!showGroupCreateDialog.value || viewMode.value !== 'groups') {
        groupDialogCandidateResources.value = []
        return
      }
      const localKeys = new Set(items.value.map(item => mediaResourceKey(item.resourceType, item.id)))
      const seen = new Set<string>()
      const entries: { resource: HydratedMemberResource; pageId: string }[] = []
      for (const reference of mg.ungrouped.value) {
        const key = mediaResourceKey(reference.resourceType, reference.resourceId)
        if (!key || localKeys.has(key) || seen.has(key)) continue
        seen.add(key)
        const cached = groupCandidateCache.get(key)
        if (cached) entries.push(cached)
      }
      groupDialogCandidateResources.value = entries
    }
    watch([currentPageId, viewMode, showGroupCreateDialog, mg.ungrouped, mg.activeUngroupedPageId], async () => {
      const pageId = currentPageId.value
      const view = viewMode.value
      const context = pageId + '\u0000' + view
      if (context !== groupCandidateContext) {
        groupCandidateContext = context
        groupCandidateContextGeneration += 1
        groupCandidateListGeneration += 1
        clearGroupCandidateCache()
      }
      const candidates = mg.activeUngroupedPageId.value === pageId ? mg.ungrouped.value : []
      if (candidates.length === 0) {
        groupCandidateListGeneration += 1
        clearGroupCandidateCache()
      }
      if (!showGroupCreateDialog.value) {
        if (groupCandidateDialogWasVisible) {
          // Stop this dialog's pending page reads. Completed cache entries stay valid;
          // uncompleted candidates were never marked attempted and will be read on reopen.
          groupCandidateRequestGeneration += 1
          groupCandidateInFlight.clear()
        }
        groupCandidateDialogWasVisible = false
        groupDialogCandidateResources.value = []
        return
      }
      groupCandidateDialogWasVisible = true
      if (groupCandidateDisposed || view !== 'groups') {
        groupDialogCandidateResources.value = []
        return
      }
      if (candidates.length === 0) return
      publishGroupDialogCandidateResources()
      const localKeys = new Set(items.value.map(item => mediaResourceKey(item.resourceType, item.id)))
      const refs: { resourceType: string; resourceId: string }[] = []
      const seen = new Set<string>()
      for (const reference of candidates) {
        const key = mediaResourceKey(reference.resourceType, reference.resourceId)
        if (!key || localKeys.has(key) || seen.has(key) || groupCandidateAttempted.has(key) || groupCandidateInFlight.has(key)) continue
        seen.add(key)
        refs.push(reference)
      }
      if (!refs.length) return
      const contextGeneration = groupCandidateContextGeneration
      const listGeneration = groupCandidateListGeneration
      const requestGeneration = groupCandidateRequestGeneration
      const current = () => !groupCandidateDisposed
        && contextGeneration === groupCandidateContextGeneration
        && listGeneration === groupCandidateListGeneration
        && requestGeneration === groupCandidateRequestGeneration
        && currentPageId.value === pageId
        && viewMode.value === 'groups'
        && showGroupCreateDialog.value
      for (const reference of refs) groupCandidateInFlight.add(mediaResourceKey(reference.resourceType, reference.resourceId))
      const api = window.electronAPI
      try {
        const rows = await readMediaResourceRows(refs,
          api?.sqliteGetPageData ? targetPageId => api.sqliteGetPageData(targetPageId) : undefined,
          current,
          pageId,
          api?.categoriesForResource ? reference => api.categoriesForResource(reference) : undefined)
        if (!current()) return
        for (const reference of refs) {
          const key = mediaResourceKey(reference.resourceType, reference.resourceId)
          groupCandidateAttempted.add(key)
          const resolved = rows.get(key)
          if (!resolved) continue
          const resource = hydrateMediaResource(resolved.row, reference)
          if (resource) groupCandidateCache.set(key, { resource, pageId: resolved.pageId })
        }
        publishGroupDialogCandidateResources()
      } finally {
        if (listGeneration === groupCandidateListGeneration
          && requestGeneration === groupCandidateRequestGeneration) {
          for (const reference of refs) groupCandidateInFlight.delete(mediaResourceKey(reference.resourceType, reference.resourceId))
        }
      }
    }, { flush: 'sync' })
    onBeforeUnmount(() => {
      groupReadDisposed = true
      groupReadGeneration += 1
      groupReferencedResources.value = []
      groupCandidateDisposed = true
      groupCandidateContextGeneration += 1
      groupCandidateListGeneration += 1
      clearGroupCandidateCache()
    })

    const isElectronEnvironment = ref(!!(typeof window !== 'undefined' && (window as any).electronAPI))
    const searchQuery = ref('')
    const sortBy = ref('name-asc')
    
    // 多选模式相关
    const isMultiSelectMode = ref(false)
    const selectedItems = ref<Set<string>>(new Set())
    
    // 数据加载状态（Round 22C6：资源集合加载状态域唯一实现位于 useResourceCollection；
    // items 写入唯一位于新 composable，此处仅保留别名供既有深链 watcher 读取）
    let filterFacetRevision = 0
    let filterFacetPublishTimer: ReturnType<typeof setTimeout> | null = null
    function rebuildFilterFacetsAfterCollectionCommit(): void {
      const revision = ++filterFacetRevision
      if (filterFacetPublishTimer !== null) {
        clearTimeout(filterFacetPublishTimer)
        filterFacetPublishTimer = null
      }
      if (typeof filterComposable?.extractAllFilters !== 'function') return
      filterComposable.extractAllFilters()
      filterFacetPublishTimer = setTimeout(() => {
        if (revision !== filterFacetRevision) return
        filterFacetPublishTimer = null
        try { publishFilterData(filterComposable.getFilterData()) } catch (_) { /* Ignore a retired filter owner. */ }
      }, 100)
    }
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
        rebuildFilterFacetsAfterCollectionCommit()
      },
      onScopedCommitted: (committedItems: readonly BaseResources[]) => {
        scopedSaver.initSnapshots(committedItems)
        rebuildFilterFacetsAfterCollectionCommit()
      },
    })
    const isLoadingData = collection.isLoadingData
    const hasLoadedData = collection.hasLoadedData

    const folderTreeRootOwners = computed(() => {
      const owners = new Map<string, Map<string, BaseResources>>()
      for (const candidate of items.value) {
        if (!(candidate instanceof BaseResources)) continue
        const descriptor = registeredResourceInstanceDescriptor(candidate)
        if (!descriptor) continue
        const id = String(BaseResources.extractPrimitiveValue(candidate.id) ?? '')
        if (!id) continue

        let ownersForType = owners.get(descriptor.canonicalType)
        if (!ownersForType) {
          ownersForType = new Map()
          owners.set(descriptor.canonicalType, ownersForType)
        }
        if (!ownersForType.has(id)) ownersForType.set(id, candidate)
      }
      return owners
    })

    /**
     * Folder-tree IPC rows are plain JSON objects. Keep a stable, component-local
     * BaseResources instance for each exact row reference so every displayed and
     * actionable child card shares the normal resource owner without rewriting the
     * tree's plain display cache.
     */
    function getFolderTreeResourceInstance(rawResource: unknown): BaseResources | null {
      if (rawResource instanceof BaseResources) return rawResource
      if (rawResource === null || typeof rawResource !== 'object') return null
      const raw = rawResource as Record<string, any>
      const existingInstance = folderTreeResourceInstances.get(raw)
      if (existingInstance) return existingInstance

      const descriptor = registeredResourceDescriptor(raw)
      const rawId = BaseResources.extractPrimitiveValue(raw.id)
      if (!descriptor || (typeof rawId !== 'string' && typeof rawId !== 'number')) return null
      const resourceId = String(rawId).trim()
      if (!resourceId) return null

      const rootInstance = folderTreeRootOwners.value.get(descriptor.canonicalType)?.get(resourceId)
      if (rootInstance) {
        folderTreeResourceInstances.set(raw, rootInstance)
        return rootInstance
      }

      const rawType = BaseResources.extractPrimitiveValue(raw.resourceType?.value ?? raw.resourceType)
      const rowForRegistry = rawType === descriptor.resourceTypeValue
        ? raw
        : { ...raw, resourceType: descriptor.resourceTypeValue }
      const resolved = resolveChildInstances([rowForRegistry], new Map(), folderTreeResourceClassByType)
      const childInstance = resolved.instances[0]
      if (!(childInstance instanceof BaseResources) ||
          !(childInstance instanceof descriptor.resourceClass) ||
          registeredResourceInstanceDescriptor(childInstance)?.canonicalType !== descriptor.canonicalType) {
        return null
      }
      if (typeof rawType === 'string' && rawType !== descriptor.resourceTypeValue) {
        const resourceTypeField = childInstance.resourceType
        if (resourceTypeField !== null && typeof resourceTypeField === 'object' && 'value' in resourceTypeField) {
          resourceTypeField.value = rawType
        } else {
          ;(childInstance as any).resourceType = rawType
        }
      }
      folderTreeResourceInstances.set(raw, childInstance)
      return childInstance
    }

    function getFolderTreeMediaCardType(rawResource: unknown): string {
      const instance = getFolderTreeResourceInstance(rawResource)
      const rawType = instance
        ? BaseResources.extractPrimitiveValue(instance.resourceType)
        : BaseResources.extractPrimitiveValue((rawResource as any)?.resourceType?.value ?? (rawResource as any)?.resourceType)
      return typeof rawType === 'string' ? mediaCardTypeForResource(rawType) : (resourceType.value || 'Game').toLowerCase()
    }

    function getFolderTreeResourceMeta(rawResource: unknown): string | null {
      const instance = getFolderTreeResourceInstance(rawResource)
      return instance ? getResourceLibraryCardMeta(instance) : null
    }

    function handleFolderTreeResourceAction(rawResource: unknown, options?: { handlerName?: string }) {
      const instance = getFolderTreeResourceInstance(rawResource)
      return instance ? resourceLibraryActions.onResourceAction(instance, options) : undefined
    }

    function handleFolderTreeResourceClick(rawResource: unknown): void {
      const instance = getFolderTreeResourceInstance(rawResource)
      if (instance) showDetailAndRecordActivity(instance)
    }

    function handleFolderTreeResourceContextMenu(event: MouseEvent, rawResource: unknown): void {
      const instance = getFolderTreeResourceInstance(rawResource)
      if (instance) resourceLibraryActions.onResourceContextMenu(event, instance)
    }

    function toggleFolderTreeResourceSelection(rawResource: unknown): void {
      const instance = getFolderTreeResourceInstance(rawResource)
      if (instance) toggleSelectItem(instance)
    }
    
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

    // 批量写入共享一个 pending 锁；对话框 presentation 与异步保存操作分别记账。
    const batchSavePending = ref(false)
    let batchSaveScopeVersion = 0
    let batchSaveDisposed = false
    let batchAddTagPresentationId = 0
    let batchDeleteTagPresentationId = 0
    let batchDeletePresentationId = 0
    const batchSaveScopeKey = computed(() => JSON.stringify([
      isFolderWindow.value ? 'folder-window' : 'page',
      currentPageId.value,
      props.pageConfig?.id ?? '',
      props.resourceType ?? '',
      props.folderWindowScope?.pageId ?? '',
      props.folderWindowScope?.folderId ?? '',
    ]))
    watch(batchSaveScopeKey, () => {
      batchSaveScopeVersion += 1
      batchAddTagPresentationId += 1
      batchDeleteTagPresentationId += 1
      batchDeletePresentationId += 1
      showBatchAddTagDialog.value = false
      showBatchDeleteTagDialog.value = false
      showBatchDeleteConfirmDialog.value = false
      showBookmarkImportDialog.value = false
      // Only the new create/picker handoff is cancelled here; staged-cover edits
      // retain their existing close/finalize owner and cleanup behavior.
      if (folderDialogMode.value === 'add') {
        showFolderDialog.value = false
        folderDialogSaveFailed.value = false
      }
      showFolderPicker.value = false
      folderPickerSaveFailed.value = false
      folderDialogFromPicker.value = false
      pendingCreateParentFolderId.value = null
      pickerTargetResource.value = null
      pickerTargetFolder.value = null
    }, { flush: 'sync' })

    const captureBatchSaveScope = () => ({
      key: batchSaveScopeKey.value,
      version: batchSaveScopeVersion,
      items: items.value,
    })
    const isBatchSaveScopeCurrent = (scope: ReturnType<typeof captureBatchSaveScope>) =>
      !batchSaveDisposed
      && scope.version === batchSaveScopeVersion
      && scope.key === batchSaveScopeKey.value
      && scope.items === items.value

    type ResourceMenuMutationTarget = {
      readonly resource: BaseResources
      readonly id: string
      readonly rawType: string
      readonly canonicalType: string
      readonly resourceClass: any
      readonly scope: ReturnType<typeof captureBatchSaveScope>
      readonly cacheOnly: boolean
      readonly cacheFolderId: string | null
      readonly cacheSource: object | null
      readonly parentFolderId: string | null
    }

    type WebsiteFaviconRefreshOperation = {
      readonly target: ResourceMenuMutationTarget
      readonly resource: Website
      readonly sourcePath: string
      readonly sequence: number
      readonly controller: AbortController
      cancelled: boolean
      completed: boolean
      stopResourcePathWatch: (() => void) | null
    }

    type ExecutableMenuActionKey = 'launch' | 'launchWithLocale' | 'terminate'
    type ExecutableMenuActionSnapshot = {
      readonly target: ResourceMenuMutationTarget | null
      readonly actionKey: ExecutableMenuActionKey
      readonly wasRunning: boolean
      readonly wasPending: boolean
      readonly modernSessionApi: boolean
      readonly pendingSessionId: string | null
      readonly runtime: { readonly pid: number; readonly startTime: number; readonly sessionId?: string } | null
      stateChangeNotified: boolean
    }

    const menuEditTarget = ref<ResourceMenuMutationTarget | null>(null)
    const menuEditResourceClass = ref<any>(ResourceClass)
    const menuRemoveTargets = new Map<string, ResourceMenuMutationTarget>()
    const cacheOnlyResourceSavers = new Map<string, {
      resource: BaseResources
      folderId: string
      saver: ReturnType<typeof createScopedResourceSaver>
    }>()
    const sourceScopedResourceActionSavers = new Map<string, {
      sourcePageId: string
      rawType: string
      sourcePath: string
      saver: ReturnType<typeof createScopedResourceSaver>
    }>()
    const websiteFaviconRefreshByResource = new WeakMap<object, WebsiteFaviconRefreshOperation>()
    const websiteFaviconRefreshOperations = new Set<WebsiteFaviconRefreshOperation>()
    let websiteFaviconRefreshSequence = 0
    let websiteFaviconRefreshDisposed = false
    onBeforeUnmount(() => {
      websiteFaviconRefreshDisposed = true
      for (const operation of [...websiteFaviconRefreshOperations]) cancelWebsiteFaviconRefresh(operation)
      cacheOnlyResourceSavers.clear()
      sourceScopedResourceActionSavers.clear()
    })

    const contextMenuCacheSaverKey = (target: ResourceMenuMutationTarget): string =>
      `${target.canonicalType}::${target.id}`

    const getCacheOnlyResourceSaver = (target: ResourceMenuMutationTarget) => {
      if (!target.cacheOnly || !target.cacheFolderId) throw new Error('CACHE_RESOURCE_SCOPE_REQUIRED')
      const key = contextMenuCacheSaverKey(target)
      const existing = cacheOnlyResourceSavers.get(key)
      if (existing && sameResourceObjectReference(existing.resource, target.resource) && existing.folderId === target.cacheFolderId) {
        return existing.saver
      }
      const saver = createScopedResourceSaver({
        getSaveData: (item: BaseResources) => item.getSaveData(),
        saveResource: async (resourceType: string, data: unknown) => {
          const api = window.electronAPI
          if (!api || typeof api.sqliteSaveResource !== 'function') {
            return { ok: false, message: '资源保存服务不可用' }
          }
          return api.sqliteSaveResource(resourceType, data)
        },
        deleteResource: async (resourceType: string, resourceId: string) => {
          const api = window.electronAPI
          if (!api || typeof api.sqliteDeleteResource !== 'function') {
            return { ok: false, message: '资源记录删除服务不可用' }
          }
          return api.sqliteDeleteResource(resourceType, resourceId)
        },
        extractId: (item: BaseResources) => {
          const rawId = BaseResources.extractPrimitiveValue(item.id)
          return typeof rawId === 'string' && rawId.trim() ? rawId : null
        },
        extractResourceType: (item: BaseResources) => {
          const rawType = BaseResources.extractPrimitiveValue(item.resourceType)
          return typeof rawType === 'string' ? rawType : ''
        },
      })
      saver.initSnapshots([target.resource])
      cacheOnlyResourceSavers.set(key, { resource: target.resource, folderId: target.cacheFolderId, saver })
      return saver
    }

    const buildResourceMenuEditCandidate = (
      target: ResourceMenuMutationTarget,
      updates: Record<string, unknown>,
    ): BaseResources => {
      const currentData = target.resource.getSaveData()
      const candidateData = { ...currentData }
      for (const [key, value] of Object.entries(updates)) {
        // Static model hydration understands ResourceField/ref wrappers while
        // preserving structured JSON members such as openWith.value.
        candidateData[key] = value
      }
      const candidateId = BaseResources.extractPrimitiveValue(candidateData.id)
      const candidateType = BaseResources.extractPrimitiveValue(candidateData.resourceType)
      if (String(candidateId ?? '') !== target.id ||
          typeof candidateType !== 'string' || candidateType !== target.rawType ||
          normalizeMediaResourceIdentity(candidateType) !== target.canonicalType) {
        throw new Error('RESOURCE_IDENTITY_CHANGE_NOT_ALLOWED')
      }
      const resolved = resolveChildInstances([candidateData], new Map(), folderTreeResourceClassByType)
      const candidate = resolved.instances[0]
      if (!(candidate instanceof BaseResources) || !(candidate instanceof target.resourceClass)) {
        throw new Error('RESOURCE_CANDIDATE_CLASS_MISMATCH')
      }
      return candidate
    }

    const projectSavedCandidateToCache = (
      target: ResourceMenuMutationTarget,
      before: Record<string, unknown>,
      after: Record<string, unknown>,
    ): void => {
      for (const [key, value] of Object.entries(after)) {
        if (key === 'id' || key === 'resourceType' || JSON.stringify(before[key]) === JSON.stringify(value)) continue
        const field = Reflect.get(target.resource, key)
        if (field !== null && typeof field === 'object' && 'value' in field) {
          field.value = value
        } else if (key in target.resource) {
          Reflect.set(target.resource, key, value)
        }
        if (target.cacheSource) {
          const sourceField = Reflect.get(target.cacheSource, key)
          if (sourceField !== null && typeof sourceField === 'object' && 'value' in sourceField) {
            sourceField.value = value
          } else {
            Reflect.set(target.cacheSource, key, value)
          }
        }
      }
    }

    const removeCachedResourceReference = (target: ResourceMenuMutationTarget): void => {
      if (!target.cacheFolderId || !target.cacheSource) return
      const current = folderTree.childrenCache.value
      const cached = current.get(target.cacheFolderId)
      if (!cached || !cached.resources.some((candidate: unknown) => sameResourceObjectReference(candidate, target.cacheSource))) return
      const next = new Map(current)
      next.set(target.cacheFolderId, {
        ...cached,
        resources: cached.resources.filter((candidate: unknown) => !sameResourceObjectReference(candidate, target.cacheSource)),
      })
      folderTree.childrenCache.value = next
      folderTreeResourceInstances.delete(target.cacheSource)
      cacheOnlyResourceSavers.delete(contextMenuCacheSaverKey(target))
    }

    function folderTreeResourceSources(resource: BaseResources): Array<{ folderId: string; source: object }> {
      const matches: Array<{ folderId: string; source: object }> = []
      const descriptor = registeredResourceInstanceDescriptor(resource)
      const resourceId = BaseResources.extractPrimitiveValue(resource.id?.value ?? resource.id)
      if (!descriptor || resourceId === null || resourceId === undefined) return matches
      for (const [folderId, cache] of folderTree.childrenCache.value.entries()) {
        for (const candidate of cache.resources) {
          if (candidate === null || typeof candidate !== 'object') continue
          const sourceId = BaseResources.extractPrimitiveValue((candidate as any).id?.value ?? (candidate as any).id)
          const sourceType = BaseResources.extractPrimitiveValue((candidate as any).resourceType?.value ?? (candidate as any).resourceType)
          if (String(sourceId ?? '').trim() !== String(resourceId).trim() ||
              typeof sourceType !== 'string' ||
              normalizeMediaResourceIdentity(sourceType) !== descriptor.canonicalType) continue
          const sameSource = sameResourceObjectReference(candidate, resource) ||
            sameResourceObjectReference(folderTreeResourceInstances.get(candidate as object), resource)
          if (sameSource) matches.push({ folderId, source: candidate as object })
        }
      }
      return matches
    }

    const captureResourceMenuMutationTarget = (resource: unknown): ResourceMenuMutationTarget | null => {
      const descriptor = registeredResourceInstanceDescriptor(resource)
      if (!descriptor) return null
      const item = resource as BaseResources
      const rawId = BaseResources.extractPrimitiveValue(item.id)
      const rawType = BaseResources.extractPrimitiveValue(item.resourceType)
      if ((typeof rawId !== 'string' && typeof rawId !== 'number') || typeof rawType !== 'string') return null
      const id = String(rawId).trim()
      if (!id || normalizeMediaResourceIdentity(rawType) !== descriptor.canonicalType) return null
      const scope = captureBatchSaveScope()
      if (!isBatchSaveScopeCurrent(scope) || !isResourceLibraryPayloadCurrent(item)) return null
      const inRootItems = scope.items.some((candidate) => sameResourceObjectReference(candidate, item))
      const cacheSources = folderTreeResourceSources(item)
      if (!inRootItems && cacheSources.length !== 1) return null
      const cacheOwner = cacheSources.length === 1 ? cacheSources[0] : null
      const parentValue = BaseResources.extractPrimitiveValue((item as any).parentFolderId)
      return {
        resource: item,
        id,
        rawType,
        canonicalType: descriptor.canonicalType,
        resourceClass: descriptor.resourceClass,
        scope,
        cacheOnly: !inRootItems,
        cacheFolderId: cacheOwner?.folderId ?? null,
        cacheSource: cacheOwner?.source ?? null,
        parentFolderId: typeof parentValue === 'string' && parentValue.trim() ? parentValue : null,
      }
    }

    const isResourceMenuMutationTargetCurrent = (target: ResourceMenuMutationTarget): boolean => {
      if (!isBatchSaveScopeCurrent(target.scope) || !isResourceLibraryPayloadCurrent(target.resource)) return false
      const descriptor = registeredResourceInstanceDescriptor(target.resource)
      const rawId = BaseResources.extractPrimitiveValue(target.resource.id)
      const rawType = BaseResources.extractPrimitiveValue(target.resource.resourceType)
      const parentValue = BaseResources.extractPrimitiveValue((target.resource as any).parentFolderId)
      const parentFolderId = typeof parentValue === 'string' && parentValue.trim() ? parentValue : null
      if (!descriptor || descriptor.resourceClass !== target.resourceClass ||
          descriptor.canonicalType !== target.canonicalType ||
          String(rawId ?? '').trim() !== target.id ||
          typeof rawType !== 'string' || rawType !== target.rawType ||
          normalizeMediaResourceIdentity(rawType) !== target.canonicalType ||
          parentFolderId !== target.parentFolderId) return false

      const inRootItems = target.scope.items.some((candidate) => sameResourceObjectReference(candidate, target.resource))
      if (!target.cacheOnly) return inRootItems
      if (inRootItems || !target.cacheSource || !target.cacheFolderId) return false
      return folderTreeResourceSources(target.resource).some(({ folderId, source }) => {
        const sourceParentValue = BaseResources.extractPrimitiveValue(
          (source as any).parentFolderId?.value ?? (source as any).parentFolderId,
        )
        const sourceParentFolderId = typeof sourceParentValue === 'string' && sourceParentValue.trim()
          ? sourceParentValue
          : null
        return folderId === target.cacheFolderId &&
          sameResourceObjectReference(source, target.cacheSource) &&
          sourceParentFolderId === target.parentFolderId &&
          registeredResourceDescriptor(source)?.canonicalType === target.canonicalType
      })
    }

    const cacheOnlyPageIdForTarget = (target: ResourceMenuMutationTarget): string => {
      const pageId = currentPageId.value
      if (!pageId || !target.cacheOnly) throw new Error('CACHE_RESOURCE_SCOPE_REQUIRED')
      return pageId
    }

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
    
    const resourceImportKey = (path: unknown): string | null => {
      if (typeof path !== 'string' || !path.trim() || path.includes('\0')) return null
      if (/^(?:[a-z]:[\\/]|(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+(?:[\\/]|$))/i.test(path)) {
        return 'windows:' + normalizePathForComparison(path)
      }
      return path.startsWith('/') ? 'posix:' + path : null
    }

    type ImportedResources = { resources: BaseResources[]; failed: number; unsupported: number }
    type ResourceImportScope = ReturnType<typeof captureBatchSaveScope>

    const importIntoCurrentCollection = (
      scope: ResourceImportScope,
      keyForPath: (path: unknown) => string | null,
      build: (seen: Set<string>, isCurrent: () => boolean) => Promise<ImportedResources> | ImportedResources,
    ) => enqueueResourceViewWrite(scope, async () => {
      const isCurrent = () => isBatchSaveScopeCurrent(scope)
      if (!isCurrent()) return null
      const seen = new Set<string>()
      for (const item of scope.items) {
        const key = keyForPath(BaseResources.extractPrimitiveValue(item.resourcePath))
        if (key) seen.add(key)
      }
      const { resources, failed, unsupported } = await build(seen, isCurrent)
      if (!isCurrent()) return null
      if (resources.length === 0) return { added: 0, failed, unsupported }

      const folderWindow = props.folderWindowScope
      if (folderWindow) {
        for (const item of resources) item.parentFolderId.value = folderWindow.folderId
        const results = await Promise.allSettled(resources.map(item => scopedSaver.saveDirtyResources([item])))
        const saved = resources.filter((_, index) => results[index].status === 'fulfilled')
        if (!isCurrent()) return null
        scope.items.push(...saved)
        return { added: saved.length, failed: failed + resources.length - saved.length, unsupported }
      }

      await persistPageScope(scope, [...scope.items, ...resources])
      if (!isCurrent()) return null
      scope.items.push(...resources)
      return { added: resources.length, failed, unsupported }
    }, pageWrites.track, false, true)

    async function prepareDroppedResources(
      files: File[],
      seen: Set<string>,
      isCurrent: () => boolean,
    ): Promise<ImportedResources> {
      const resources: BaseResources[] = []
      let failed = 0
      let unsupported = 0
      const descriptors = (props.pageConfig?.resourceTypes ?? [resourceType.value])
        .map(type => PRODUCTION_RESOURCE_CLASS_MAP[type]).filter(Boolean)
      const api = isElectronEnvironment.value ? window.electronAPI : undefined

      for (const file of files) {
        if (!isCurrent()) break
        const path = api?.getPathForFile?.(file) ?? ''
        const key = resourceImportKey(path)
        if (!key || seen.has(key)) {
          failed++
          continue
        }

        try {
          const stats = await api?.getFileStats?.(path)
          if (!isCurrent()) break
          const dot = file.name.lastIndexOf('.')
          const extension = dot >= 0 ? file.name.slice(dot).toLowerCase() : ''
          const isFolder = stats?.isDirectory ?? (!file.type && !/\.\w+$/.test(file.name))
          const descriptor = descriptors.find(({ resourceClass }) => {
            const accepted: string[] = resourceClass.acceptedExtensions ?? []
            return accepted.includes('*') || (isFolder
              ? accepted.includes('<folder>')
              : accepted.some(value => value.toLowerCase() === extension))
          })
          if (!descriptor) {
            unsupported++
            continue
          }

          const resource: BaseResources | null = createResourceFromCandidate({
            absolutePath: path,
            relativePath: file.name,
            kind: isFolder ? 'folder' : 'file',
            name: file.name,
            extension: isFolder ? '' : extension,
            suggestedResourceType: null,
          }, descriptor, [])
          if (!resource) {
            failed++
            continue
          }

          if (resource instanceof Manga && api) {
            const listing = await readImageResourceEntries(api, path).catch(() => null)
            if (!isCurrent()) break
            if (listing) resource.coverPath.value = chooseImageResourceCover(path, listing) ?? ''
          }
          const size = typeof api?.getFileStats === 'function'
            ? stats
            : await api?.getFolderSize?.(path)
          if (!isCurrent()) break
          if (size?.success && typeof size.size === 'number' && 'folderSize' in resource) {
            updateResourceSize(resource, size.size)
          }
          resource.fileExists.value = true
          seen.add(key)
          resources.push(resource)
        } catch (error) {
          console.warn('[GenericResourceView] 读取拖入的文件失败:', error)
          failed++
        }
      }
      return { resources, failed, unsupported }
    }

    const handleFileDrop = async (files: File[]) => {
      if (pageWrites.isPreparing() || files.length === 0) return
      const scope = captureBatchSaveScope()
      try {
        const result = await importIntoCurrentCollection(scope, resourceImportKey,
          (seen, isCurrent) => prepareDroppedResources(files, seen, isCurrent))
        if (!result || !isBatchSaveScopeCurrent(scope)) return
        const { added, failed, unsupported } = result
        if (added > 0) {
          const rejected = failed > 0 ? '，' + failed + ' 个失败' : ''
          const mismatched = unsupported > 0 ? '，' + unsupported + ' 个类型不匹配' : ''
          notify.toast('success', '添加成功', '成功添加 ' + added + ' 个资源' + rejected + mismatched)
        } else if (unsupported > 0) {
          notify.toast('error', '资源类型不匹配', unsupported + ' 个文件的类型不匹配当前页面的配置')
        } else if (failed > 0) {
          notify.toast('error', '添加失败', failed + ' 个文件添加失败（可能已存在）')
        }
      } catch (error) {
        if (!isBatchSaveScopeCurrent(scope)) return
        notify.toast('error', '处理失败', getBatchSaveErrorMessage(error, '保存拖入的文件失败'))
      }
    }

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
      deleteResource: async (resourceType: string, resourceId: string) => {
        return window.electronAPI.sqliteDeleteResource(resourceType, resourceId)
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

    const pageWrites = createPendingWriteExitOwner(
      () => persistPageScope(captureBatchSaveScope()),
      () => folderDialogSaveFailed.value || folderPickerSaveFailed.value,
    )
    let resourceViewSaveTail: Promise<void> | null = null
    const enqueueResourceViewWrite = <T>(
      scope: ReturnType<typeof captureBatchSaveScope>,
      task: (scope: ReturnType<typeof captureBatchSaveScope>) => Promise<T>,
      track: (operation: Promise<T>) => Promise<T> = pageWrites.track,
      allowDuringPageExit = false,
      allowAcceptedScopeAfterChange = false,
    ): Promise<T> => {
      if (pageWrites.isPreparing() && !allowDuringPageExit) return Promise.reject(new Error('EXIT_IN_PROGRESS'))
      const execute = async (): Promise<T> => {
        if (!allowAcceptedScopeAfterChange && !isBatchSaveScopeCurrent(scope)) throw new Error('RESOURCE_SCOPE_CHANGED')
        return task(scope)
      }
      const operation = resourceViewSaveTail ? resourceViewSaveTail.then(execute) : execute()
      const settled = operation.then(() => undefined, () => undefined)
      resourceViewSaveTail = settled
      void settled.then(() => {
        if (resourceViewSaveTail === settled) resourceViewSaveTail = null
      })
      return track(operation)
    }

    const persistPageScope = async (scope: ReturnType<typeof captureBatchSaveScope>, resources = scope.items) => {
        if (!isBatchSaveScopeCurrent(scope)) throw new Error('RESOURCE_SCOPE_CHANGED')
        if (isFolderWindow.value) {
          await scopedSaver.saveDirtyResources(scope.items)
          return
        }

        const pageId = pageConfig.value?.id
        if (!pageId) throw new Error('无法保存数据：pageId 不存在')
        if (!isElectronEnvironment.value || !window.electronAPI?.sqliteSavePageResources) {
          throw new Error('不在 Electron 环境或数据库 API 不可用，无法保存')
        }

        const saveableData = JSON.parse(JSON.stringify(
          resources.map(item => (item as BaseResources).getSaveData()),
        ))
        const result = await window.electronAPI.sqliteSavePageResources(pageId, saveableData)
        if (!result || !result.ok) {
          throw new Error((result && result.message) ? result.message : '保存页面数据到数据库失败')
        }
        return true
    }
    const saveData = () => {
      const scope = captureBatchSaveScope()
      return enqueueResourceViewWrite(scope, persistPageScope)
    }

    const websiteFaviconSourcePath = (resource: Website): string | null => {
      const value = BaseResources.extractPrimitiveValue((resource as any).resourcePath)
      return typeof value === 'string' ? value : null
    }

    const releaseWebsiteFaviconRefresh = (operation: WebsiteFaviconRefreshOperation): void => {
      operation.stopResourcePathWatch?.()
      operation.stopResourcePathWatch = null
      websiteFaviconRefreshOperations.delete(operation)
      const key = toRaw(operation.resource) as object
      if (websiteFaviconRefreshByResource.get(key) === operation) {
        websiteFaviconRefreshByResource.delete(key)
      }
    }

    function cancelWebsiteFaviconRefresh(operation: WebsiteFaviconRefreshOperation): void {
      if (operation.cancelled || operation.completed) return
      operation.cancelled = true
      operation.controller.abort()
      releaseWebsiteFaviconRefresh(operation)
    }

    const isWebsiteFaviconRefreshCurrent = (operation: WebsiteFaviconRefreshOperation): boolean =>
      !websiteFaviconRefreshDisposed &&
      !operation.cancelled &&
      !pageWrites.isPreparing() &&
      operation.target.canonicalType === 'website' &&
      sameResourceObjectReference(operation.target.resource, operation.resource) &&
      isResourceMenuMutationTargetCurrent(operation.target) &&
      websiteFaviconSourcePath(operation.resource) === operation.sourcePath

    const cancelStaleWebsiteFaviconRefreshes = (): void => {
      for (const operation of [...websiteFaviconRefreshOperations]) {
        if (!isWebsiteFaviconRefreshCurrent(operation)) cancelWebsiteFaviconRefresh(operation)
      }
    }

    watch(() => [batchSaveScopeKey.value, currentPageId.value, isFolderWindow.value, ...items.value], cancelStaleWebsiteFaviconRefreshes, { flush: 'sync' })
    watch(() => {
      const current: unknown[] = []
      for (const [folderId, cache] of folderTree.childrenCache.value.entries()) {
        current.push(folderId)
        for (const resource of cache.resources) current.push(resource)
      }
      return current
    }, cancelStaleWebsiteFaviconRefreshes, { flush: 'sync' })

    const handleRefreshWebsiteFavicon = async (resource: unknown): Promise<void> => {
      if (!(resource instanceof Website) || pageWrites.isPreparing()) return
      const target = captureResourceMenuMutationTarget(resource)
      if (!target || target.canonicalType !== 'website' || !isResourceMenuMutationTargetCurrent(target)) return
      const sourcePath = websiteFaviconSourcePath(resource)
      if (sourcePath === null || !sourcePath.trim()) {
        notify.toast('error', '刷新图标', '网站地址无效，未发送请求')
        return
      }

      const resourceKey = toRaw(resource) as object
      const existing = websiteFaviconRefreshByResource.get(resourceKey)
      if (existing && isWebsiteFaviconRefreshCurrent(existing)) {
        notify.toast('info', '刷新图标', '该网站的图标正在刷新')
        return
      }
      if (existing) cancelWebsiteFaviconRefresh(existing)

      const operation: WebsiteFaviconRefreshOperation = {
        target,
        resource,
        sourcePath,
        sequence: ++websiteFaviconRefreshSequence,
        controller: new AbortController(),
        cancelled: false,
        completed: false,
        stopResourcePathWatch: null,
      }
      websiteFaviconRefreshByResource.set(resourceKey, operation)
      websiteFaviconRefreshOperations.add(operation)
      operation.stopResourcePathWatch = watch(
        () => websiteFaviconSourcePath(resource),
        value => { if (value !== sourcePath) cancelWebsiteFaviconRefresh(operation) },
        { flush: 'sync' },
      )

      try {
        if (!isWebsiteFaviconRefreshCurrent(operation)) return
        const loaded = await websiteManager.loadBestFaviconUrl(sourcePath, {
          refreshGeneration: operation.sequence.toString(36),
          signal: operation.controller.signal,
        })
        if (!isWebsiteFaviconRefreshCurrent(operation)) return
        if (!loaded.ok) {
          notify.toast('error', '刷新图标', '未能加载网站图标，原图标已保留')
          return
        }

        const result = await enqueueResourceViewWrite(target.scope, async currentScope => {
          if (!isBatchSaveScopeCurrent(currentScope) || !isWebsiteFaviconRefreshCurrent(operation)) return 'stale' as const
          const currentItem = currentScope.items.find(candidate => sameResourceObjectReference(candidate, resource))
          if (!target.cacheOnly && !currentItem) return 'stale' as const

          const before = resource.getSaveData() as Record<string, unknown>
          const id = BaseResources.extractPrimitiveValue(before.id)
          const rawType = BaseResources.extractPrimitiveValue(before.resourceType)
          if (String(id ?? '').trim() !== target.id || rawType !== target.rawType) return 'stale' as const
          const candidateData = { ...before, favicon: loaded.url }

          if (target.cacheOnly) {
            await getCacheOnlyResourceSaver(target).saveResourceCandidate(resource, candidateData)
          } else if (isFolderWindow.value) {
            await scopedSaver.saveResourceCandidate(resource, candidateData)
          } else {
            const pageId = pageConfig.value?.id
            const api = window.electronAPI
            if (!pageId || !api || typeof api.sqliteSavePageResources !== 'function') {
              throw new Error('SAVE_SERVICE_UNAVAILABLE')
            }
            const saveableData = currentScope.items.map(item =>
              sameResourceObjectReference(item, resource)
                ? candidateData
                : (item as BaseResources).getSaveData(),
            )
            const saved = await api.sqliteSavePageResources(pageId, saveableData)
            if (!saved?.ok) throw new Error('SAVE_FAILED')
          }

          if (!isBatchSaveScopeCurrent(currentScope) || !isWebsiteFaviconRefreshCurrent(operation)) return 'stale' as const
          if (target.cacheOnly) {
            projectSavedCandidateToCache(target, before, candidateData)
          } else {
            const faviconField = (resource as any).favicon
            if (faviconField instanceof ResourceField) faviconField.value = loaded.url
            else (resource as any).favicon = loaded.url
          }
          return 'saved' as const
        })

        if (result === 'saved' && isWebsiteFaviconRefreshCurrent(operation)) {
          notify.toast('success', '刷新图标', '网站图标已更新')
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message !== 'RESOURCE_SCOPE_CHANGED' && message !== 'EXIT_IN_PROGRESS' &&
            isWebsiteFaviconRefreshCurrent(operation)) {
          notify.toast('error', '刷新图标', '保存失败，原图标已保留')
        }
      } finally {
        operation.completed = true
        releaseWebsiteFaviconRefresh(operation)
      }
    }

    type NovelActionSourceCapture = {
      readonly sourcePageId: string
      readonly scope: ReturnType<typeof captureBatchSaveScope>
      readonly isCurrent: () => boolean
    }

    type ResourceOpenWithActionSnapshot = {
      readonly resource: BaseResources
      readonly kind: ResourceOpenWithKind
      readonly id: string
      readonly rawType: string
      readonly canonicalType: string
      readonly sourcePath: string | null
      readonly bindingSnapshot: string | null
      readonly resourceChoice: ResourceOpenWithChoice | null
      readonly temporaryChoice: ResourceOpenWithChoice | null
      readonly resourceChoiceInvalid: boolean
      readonly choiceSignature: string
      readonly scope: ReturnType<typeof captureBatchSaveScope>
      readonly sourcePageId: string
      readonly mutationTarget: ResourceMenuMutationTarget | null
      readonly sourceCaptureCurrent: (() => boolean) | null
      readonly episodeVideo: FolderVideo | null
      readonly returnFocusTarget: HTMLElement | null
      readonly dialogOperationId: number | null
      readonly resourceLabel: string
    }

    const resourceOpenWithMenuSnapshots = new WeakMap<object, ResourceOpenWithActionSnapshot>()
    const resourceOpenWithDialogOperation = shallowRef<ResourceOpenWithActionSnapshot | null>(null)
    const showResourceOpenWithDialog = ref(false)
    const resourceOpenWithDialogBusy = ref(false)
    const resourceOpenWithDialogErrorKey = ref<string | null>(null)
    const resourceOpenWithInFlight = new Set<string>()
    let resourceOpenWithDialogSequence = 0

    type GameProcessBindingDialogOperation = {
      readonly key: string
      readonly resource: BaseResources
      readonly resourceRef: GameSessionResourceRef
      readonly sessionId: string
      readonly resourceName: string
      readonly scope: ReturnType<typeof captureBatchSaveScope>
      readonly returnFocusTarget: HTMLElement | null
      readonly isCurrent: () => boolean
    }
    const gameProcessBindingDialogOperation = shallowRef<GameProcessBindingDialogOperation | null>(null)
    const showGameProcessBindingDialog = ref(false)
    const gameProcessBindingCardElements = new Map<string, HTMLElement>()
    const gameProcessBindingCardResourceKeys = new WeakMap<HTMLElement, string>()

    const captureResourceOpenWithAction = (
      resource: unknown,
      sourceCapture?: NovelActionSourceCapture,
      episodeVideo: FolderVideo | null = null,
      returnFocusTarget: HTMLElement | null = null,
    ): ResourceOpenWithActionSnapshot | null => {
      if (!(resource instanceof BaseResources)) return null
      const kind = episodeVideo ? 'video' : resourceOpenWithKind(resource)
      const rawId = BaseResources.extractPrimitiveValue(resource.id)
      const rawType = BaseResources.extractPrimitiveValue(resource.resourceType)
      if (!kind || (typeof rawId !== 'string' && typeof rawId !== 'number') || typeof rawType !== 'string') return null
      const id = String(rawId).trim()
      const canonicalType = normalizeMediaResourceIdentity(rawType)
      if (!id || !canonicalType) return null
      const mutationTarget = captureResourceMenuMutationTarget(resource)
      if (!mutationTarget && !sourceCapture) return null
      const scope = sourceCapture?.scope ?? mutationTarget?.scope ?? captureBatchSaveScope()
      if (!isBatchSaveScopeCurrent(scope)) return null
      const sourcePageId = sourceCapture?.sourcePageId || (isFolderWindow.value
        ? (props.folderWindowScope?.pageId ?? '')
        : (pageConfig.value?.id ?? '')) || currentPageId.value
      const sourcePath = resourceOpenWithPath(resource, kind, episodeVideo?.path)
      if (!sourcePageId) return null
      const choice = resourceOpenWithChoice(resource, kind)
      return {
        resource,
        kind,
        id,
        rawType,
        canonicalType,
        sourcePath,
        bindingSnapshot: resourceOpenWithBindingSnapshot(resource),
        resourceChoice: choice ?? null,
        temporaryChoice: null,
        resourceChoiceInvalid: choice === undefined,
        choiceSignature: resourceOpenWithChoiceSignature(resource, kind),
        scope,
        sourcePageId,
        mutationTarget,
        sourceCaptureCurrent: sourceCapture?.isCurrent ?? null,
        episodeVideo,
        returnFocusTarget,
        dialogOperationId: null,
        resourceLabel: episodeVideo?.name || String(BaseResources.extractPrimitiveValue(resource.name?.value ?? resource.name) ?? ''),
      }
    }

    const isResourceOpenWithActionCurrent = (snapshot: ResourceOpenWithActionSnapshot): boolean => {
      if (!isBatchSaveScopeCurrent(snapshot.scope)) return false
      if (snapshot.sourceCaptureCurrent && !snapshot.sourceCaptureCurrent()) return false
      if (snapshot.mutationTarget && !isResourceMenuMutationTargetCurrent(snapshot.mutationTarget)) return false
      if (!snapshot.mutationTarget) {
        if (!snapshot.sourceCaptureCurrent && !isResourceLibraryPayloadCurrent(snapshot.resource)) return false
      }
      if (snapshot.dialogOperationId !== null) {
        const owner = resourceOpenWithDialogOperation.value
        if (!owner || owner.dialogOperationId !== snapshot.dialogOperationId ||
            !sameResourceObjectReference(owner.resource, snapshot.resource)) return false
      }
      const rawId = BaseResources.extractPrimitiveValue(snapshot.resource.id)
      const rawType = BaseResources.extractPrimitiveValue(snapshot.resource.resourceType)
      if (String(rawId ?? '').trim() !== snapshot.id || rawType !== snapshot.rawType ||
          normalizeMediaResourceIdentity(typeof rawType === 'string' ? rawType : null) !== snapshot.canonicalType ||
          resourceOpenWithPath(snapshot.resource, snapshot.kind, snapshot.episodeVideo?.path) !== snapshot.sourcePath ||
          resourceOpenWithBindingSnapshot(snapshot.resource) !== snapshot.bindingSnapshot ||
          resourceOpenWithChoiceSignature(snapshot.resource, snapshot.kind) !== snapshot.choiceSignature) return false
      if (snapshot.episodeVideo) {
        if (!sameResourceObjectReference(resourcePage.selectedItem.value, snapshot.resource)) return false
        const videos = BaseResources.extractPrimitiveValue(
          (snapshot.resource as any).folderVideos?.value ?? (snapshot.resource as any).folderVideos,
        )
        if (!Array.isArray(videos) || !videos.some(video => sameResourceObjectReference(video, snapshot.episodeVideo))) return false
      }
      return true
    }

    const openResourceOpenWithDialog = (snapshot: ResourceOpenWithActionSnapshot): void => {
      if (!isResourceOpenWithActionCurrent(snapshot)) return
      const operation: ResourceOpenWithActionSnapshot = {
        ...snapshot,
        dialogOperationId: ++resourceOpenWithDialogSequence,
      }
      resourceOpenWithDialogOperation.value = operation
      showResourceOpenWithDialog.value = true
      resourceOpenWithDialogBusy.value = false
      resourceOpenWithDialogErrorKey.value = null
    }

    const closeResourceOpenWithDialog = (): void => {
      showResourceOpenWithDialog.value = false
      resourceOpenWithDialogOperation.value = null
      resourceOpenWithDialogBusy.value = false
      resourceOpenWithDialogErrorKey.value = null
    }

    const updateResourceOpenWithTemporaryChoice = (choice: ResourceOpenWithChoice): void => {
      const operation = resourceOpenWithDialogOperation.value
      if (!operation || !isResourceOpenWithChoice(choice, operation.kind) ||
          !isResourceOpenWithActionCurrent(operation)) return
      resourceOpenWithDialogOperation.value = {
        ...operation,
        temporaryChoice: copyResourceOpenWithChoice(choice),
      }
    }

    watch(batchSaveScopeKey, () => {
      const operation = resourceOpenWithDialogOperation.value
      if (operation && !isResourceOpenWithActionCurrent(operation)) closeResourceOpenWithDialog()
    }, { flush: 'sync' })
    onBeforeUnmount(closeResourceOpenWithDialog)

    const consumeResourceOpenWithMenuSnapshot = (menuItem: unknown): ResourceOpenWithActionSnapshot | null => {
      if (!menuItem || typeof menuItem !== 'object') return null
      const raw = toRaw(menuItem) as object
      const snapshot = resourceOpenWithMenuSnapshots.get(raw) ?? null
      if (snapshot) resourceOpenWithMenuSnapshots.delete(raw)
      return snapshot
    }

    type NovelReaderSourceSession = {
      readonly key: symbol
      readonly resource: BaseResources
      readonly resourceId: string
      readonly canonicalType: string
      readonly rawType: string
      readonly sourcePageId: string
      readonly sourcePath: string
      readonly scope: ReturnType<typeof captureBatchSaveScope>
      readonly isSourceCurrent: () => boolean
      readonly isPersistenceSourceCurrent: () => boolean
      readonly isActionCurrent: () => boolean
      readonly isSessionCurrent: () => boolean
      readonly progressOwnerKind: 'novel' | 'comic'
      readonly saver: ReturnType<typeof createScopedResourceSaver>
      readonly progressOwner: ReturnType<typeof createPendingWriteExitOwner>
      readonly pendingFields: NovelReaderProgressPatch
      pendingVisitAt: string | null
      pendingCount: number
      retired: boolean
      committed: boolean
      progressErrorShown: boolean
      kind: NovelReaderKind | 'comic' | null
      resolvedPath: string
      onPdfPageChanged: (pageNum: number) => void
      saveProgress: (patch: NovelReaderProgressPatch) => Promise<void>
    }

    const pendingGameLaunchConfigSaves = new Set<Game>()
    const saveGameLaunchConfig = async (
      game: Game,
      input: GameLaunchConfig | null,
    ): Promise<{ ok: boolean; code?: string }> => {
      if (!(game instanceof Game)) return { ok: false, code: 'RESOURCE_NOT_IN_SCOPE' }
      const candidate = validateGameLaunchConfig(input)
      if (!candidate.ok) return { ok: false, code: candidate.code }

      const scope = captureBatchSaveScope()
      if (!isBatchSaveScopeCurrent(scope) || !scope.items.includes(game)) {
        return { ok: false, code: 'RESOURCE_NOT_IN_SCOPE' }
      }
      if (pendingGameLaunchConfigSaves.has(game)) return { ok: false, code: 'BUSY' }
      pendingGameLaunchConfigSaves.add(game)

      try {
        await enqueueResourceViewWrite(scope, async currentScope => {
          if (!currentScope.items.includes(game)) throw new Error('RESOURCE_NOT_IN_SCOPE')
          const candidatePayload = game.getSaveDataWithLaunchConfig(candidate.value)

          if (isFolderWindow.value) {
            await scopedSaver.saveResourceCandidate(game, candidatePayload)
          } else {
            const pageId = pageConfig.value?.id
            if (!pageId) throw new Error('PAGE_UNAVAILABLE')
            if (!isElectronEnvironment.value || !window.electronAPI?.sqliteSavePageResources) {
              throw new Error('SAVE_FAILED')
            }

            const saveableData = currentScope.items.map(item => (
              item === game ? candidatePayload : item.getSaveData()
            ))
            const result = await window.electronAPI.sqliteSavePageResources(pageId, saveableData)
            if (!result || !result.ok) throw new Error('SAVE_FAILED')
          }

          if (!isBatchSaveScopeCurrent(currentScope) || !currentScope.items.includes(game)) {
            throw new Error('RESOURCE_SCOPE_CHANGED')
          }
          const committed = game.setLaunchConfig(candidate.value)
          if (!committed.ok) throw new Error(committed.code)
        })
        return { ok: true }
      } catch (error) {
        const code = error instanceof Error
          && ['RESOURCE_SCOPE_CHANGED', 'RESOURCE_NOT_IN_SCOPE', 'PAGE_UNAVAILABLE', 'INVALID_GAME_LAUNCH_CONFIG'].includes(error.message)
          ? error.message
          : 'SAVE_FAILED'
        return { ok: false, code }
      } finally {
        pendingGameLaunchConfigSaves.delete(game)
      }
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
              const scope = captureBatchSaveScope()
              const item = scope.items.find((i: any) => (i.id?.value || i.id) === result.gameId)
              if (!isBatchSaveScopeCurrent(scope) || !item || !scope.items.includes(item)) return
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
              if (!isBatchSaveScopeCurrent(scope) || !scope.items.includes(item)) return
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
    const detailPanel = useDetailPanelState<unknown>()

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

    // Single latest-intent token for the one shared comic/image viewer. This
    // does not mirror viewer state; it only retires older pending opens.
    let comicOpenRequestGeneration = 0

    // 小说阅读器相关状态（用于 Novel 资源类型）
    const currentReadingNovel = ref<any>(null)
    const showNovelReader = ref(false)
    const textReaderRef = ref<unknown | null>(null)
    const novelReaderDialog = ref<HTMLElement | null>(null)
    const ebookReaderDialog = ref<HTMLElement | null>(null)
    const novelReaderTitleId = `novel-reader-title-${++nextNovelReaderDialogId}`
    const novelReaderCloseErrorId = `${novelReaderTitleId}-close-error`
    const readerCloseError = ref<string | null>(null)
    const showEbookReaderV2 = ref(false)
    const ebookReaderV2FilePath = ref<string>('')
    const epubReadingSession = ref<any>(null)
    const novelReaderSession = shallowRef<NovelReaderSourceSession | null>(null)
    const comicReaderProgressSession = shallowRef<NovelReaderSourceSession | null>(null)
    const novelReaderResolvedPath = ref('')
    const novelReaderSourceSessions = new Set<NovelReaderSourceSession>()
    let novelReaderActionGeneration = 0
    let novelReaderDisposed = false

    // Round 4：TextReader 只接收 resourceRef（不接收 resolvedPath；主进程独立解析）
    const novelReaderResourceRef = computed(() => {
      const novel = currentReadingNovel.value
      if (!novel) return null
      const id = BaseResources.extractPrimitiveValue(novel.id?.value ?? novel.id)
      if (id === undefined || id === null || id === '') return null
      return { resourceType: 'novel', resourceId: String(id) }
    })

    const isTextNovelReader = computed(() => Boolean(
      showNovelReader.value &&
      currentReadingNovel.value &&
      getNovelFileType(currentReadingNovel.value) === 'text'
    ))

    const isTextReaderExitOwner = (value: unknown): value is TextReaderExitOwner => {
      if (typeof value !== 'object' || value === null) return false
      return (
        'prepareExit' in value && typeof value.prepareExit === 'function' &&
        'abortExit' in value && typeof value.abortExit === 'function' &&
        'commitExit' in value && typeof value.commitExit === 'function'
      )
    }

    const getTextReaderExitOwner = (): TextReaderExitOwner | null => {
      const novel = currentReadingNovel.value
      if (
        !showNovelReader.value ||
        !novel ||
        getNovelFileType(novel) !== 'text' ||
        !novelReaderResourceRef.value
      ) return null

      const owner = textReaderRef.value
      return isTextReaderExitOwner(owner) ? owner : null
    }

    const novelSourcePath = (resource: BaseResources): string => String(BaseResources.extractPrimitiveValue(
      resource.resourcePath?.value || resource.filePath?.value || resource.resourcePath || resource.filePath,
    ) ?? '')

    const getNovelReaderSaver = (
      resource: BaseResources,
      resourceId: string,
      canonicalType: string,
      rawType: string,
      scope: ReturnType<typeof captureBatchSaveScope>,
    ): ReturnType<typeof createScopedResourceSaver> => {
      if (scope.items.some(candidate => sameResourceObjectReference(candidate, resource)) &&
          scopedSaver.getSnapshot(resourceId) !== undefined) {
        return scopedSaver
      }

      const cacheSources = folderTreeResourceSources(resource)
      if (cacheSources.length === 1) {
        const descriptor = registeredResourceInstanceDescriptor(resource)
        return getCacheOnlyResourceSaver({
          resource,
          id: resourceId,
          rawType,
          canonicalType,
          resourceClass: descriptor?.resourceClass,
          scope,
          cacheOnly: true,
          cacheFolderId: cacheSources[0].folderId,
          cacheSource: cacheSources[0].source,
          parentFolderId: null,
        })
      }

      const saver = createScopedResourceSaver({
        getSaveData: (item: BaseResources) => item.getSaveData(),
        saveResource: async (resourceType: string, data: unknown) => {
          const api = window.electronAPI
          if (!api || typeof api.sqliteSaveResource !== 'function') {
            return { ok: false, message: '资源保存服务不可用' }
          }
          return api.sqliteSaveResource(resourceType, data)
        },
        extractId: (item: BaseResources) => {
          const id = BaseResources.extractPrimitiveValue(item.id)
          return id === null || id === undefined || String(id).trim() === '' ? null : String(id)
        },
        extractResourceType: (item: BaseResources) => String(BaseResources.extractPrimitiveValue(item.resourceType) ?? ''),
      })
      saver.initSnapshots([resource])
      return saver
    }

    const readerFieldsAreEmpty = (session: NovelReaderSourceSession): boolean =>
      session.pendingVisitAt === null && Object.keys(session.pendingFields).length === 0

    const cleanupRetiredNovelReaderSession = (session: NovelReaderSourceSession): void => {
      if (session.retired && session.pendingCount === 0 && readerFieldsAreEmpty(session)) {
        novelReaderSourceSessions.delete(session)
      }
    }

    const retireNovelReaderSession = (session: NovelReaderSourceSession): void => {
      session.retired = true
      cleanupRetiredNovelReaderSession(session)
    }

    const observeNovelReaderWrite = (
      session: NovelReaderSourceSession,
      operation: Promise<void>,
    ): Promise<void> => {
      session.pendingCount += 1
      void operation.then(
        () => {
          session.pendingCount -= 1
          cleanupRetiredNovelReaderSession(session)
        },
        () => {
          session.pendingCount -= 1
          cleanupRetiredNovelReaderSession(session)
        },
      )
      return operation
    }

    const setNovelField = (resource: BaseResources, fieldName: string, value: unknown): void => {
      const target = resource as any
      const field = target[fieldName]
      if (field && typeof field === 'object' && 'value' in field) field.value = value
      else target[fieldName] = value
    }

    const writeNovelReaderSessionFields = (
      session: NovelReaderSourceSession,
      requireCurrent: boolean,
    ): Promise<void> => {
      const fieldSnapshot: NovelReaderProgressPatch = { ...session.pendingFields }
      const visitSnapshot = session.pendingVisitAt
      if (Object.keys(fieldSnapshot).length === 0 && visitSnapshot === null) return Promise.resolve()

      return enqueueResourceViewWrite(session.scope, async () => {
        const current = () => {
          if (!requireCurrent) return true
          if (!session.committed) return session.isActionCurrent()
          return session.progressOwnerKind === 'comic'
            ? session.isPersistenceSourceCurrent()
            : session.isSessionCurrent()
        }
        if (!current()) throw new Error('RESOURCE_SCOPE_CHANGED')
        const api = window.electronAPI
        if (!api || typeof api.sqliteGetPageData !== 'function') throw new Error('SOURCE_PAGE_UNAVAILABLE')
        const pageResult = await api.sqliteGetPageData(session.sourcePageId)
        if (!current()) throw new Error('RESOURCE_SCOPE_CHANGED')
        if (!pageResult?.ok || !Array.isArray(pageResult.data)) throw new Error('SOURCE_PAGE_UNAVAILABLE')

        const row = pageResult.data.find((candidate: any) =>
          String(candidate?.id ?? '').trim() === session.resourceId &&
          normalizeMediaResourceIdentity(candidate?.resourceType) === session.canonicalType,
        ) as Record<string, unknown> | undefined
        if (!row) throw new Error('RESOURCE_NOT_IN_SOURCE_PAGE')
        const rowPath = String(BaseResources.extractPrimitiveValue(
          (row as any).resourcePath?.value || (row as any).filePath?.value ||
            (row as any).resourcePath || (row as any).filePath,
        ) ?? '')
        if (rowPath !== session.sourcePath) throw new Error('RESOURCE_SOURCE_CHANGED')

        const candidate: Record<string, unknown> = { ...row }
        if (fieldSnapshot.currentPage !== undefined) candidate.currentPage = fieldSnapshot.currentPage
        if (fieldSnapshot.epubLocation !== undefined) candidate.epubLocation = fieldSnapshot.epubLocation
        if (visitSnapshot !== null) {
          const visited = Array.isArray(row.visitedSessions) ? [...row.visitedSessions] : []
          candidate.visitedSessions = visited.includes(visitSnapshot) ? visited : [...visited, visitSnapshot]
        }
        if (!current()) throw new Error('RESOURCE_SCOPE_CHANGED')
        await session.saver.saveResourceCandidate(session.resource, candidate)

        // The accepted write remains attached to its verified source candidate.
        // Comic ACKs may update that exact source item after another album takes
        // over, but never project to the new album or over a newer pending page.
        const newerComicPositionIsPending = session.progressOwnerKind === 'comic' &&
          Array.from(novelReaderSourceSessions).some(candidate =>
            candidate !== session &&
            candidate.progressOwnerKind === 'comic' &&
            candidate.resourceId === session.resourceId &&
            candidate.canonicalType === session.canonicalType &&
            candidate.sourcePageId === session.sourcePageId &&
            candidate.sourcePath === session.sourcePath &&
            candidate.pendingFields.currentPage !== undefined,
          )
        const currentPageAckIsLatest = session.progressOwnerKind !== 'comic' ||
          fieldSnapshot.currentPage === undefined ||
          session.pendingFields.currentPage === undefined ||
          Object.is(session.pendingFields.currentPage, fieldSnapshot.currentPage)
        const stillOwnsLiveModel = session.committed
          ? (session.progressOwnerKind === 'comic'
            ? session.isPersistenceSourceCurrent()
            : session.isSessionCurrent())
          : session.isActionCurrent()
        if (stillOwnsLiveModel) {
          if (fieldSnapshot.currentPage !== undefined && currentPageAckIsLatest && !newerComicPositionIsPending) {
            setNovelField(session.resource, 'currentPage', fieldSnapshot.currentPage)
          }
          if (fieldSnapshot.epubLocation !== undefined) {
            setNovelField(session.resource, 'epubLocation', fieldSnapshot.epubLocation)
          }
          if (visitSnapshot !== null) {
            setNovelField(session.resource, 'visitedSessions', candidate.visitedSessions)
          }
        }
        for (const [field, value] of Object.entries(fieldSnapshot)) {
          if (Object.is((session.pendingFields as any)[field], value)) delete (session.pendingFields as any)[field]
        }
        if (session.pendingVisitAt === visitSnapshot) session.pendingVisitAt = null
      }, operation => operation, true, true)
    }

    const queueNovelReaderSessionFields = (session: NovelReaderSourceSession): Promise<void> => {
      const current = session.committed ? session.isSessionCurrent() : session.isActionCurrent()
      if (!current) return Promise.reject(new Error('RESOURCE_SCOPE_CHANGED'))
      const operation = writeNovelReaderSessionFields(session, true)
      const tracked = session.progressOwner.track(operation)
      return observeNovelReaderWrite(session, tracked)
    }

    const createNovelReaderSourceSession = (
      resource: BaseResources,
      sourcePageId: string,
      scope: ReturnType<typeof captureBatchSaveScope>,
      isSourceCurrent: () => boolean,
      isActionCurrent: () => boolean,
      progressOwnerKind: 'novel' | 'comic' = 'novel',
    ): NovelReaderSourceSession => {
      const resourceIdValue = BaseResources.extractPrimitiveValue(resource.id)
      const rawTypeValue = BaseResources.extractPrimitiveValue(resource.resourceType)
      const resourceId = String(resourceIdValue ?? '').trim()
      const rawType = String(rawTypeValue ?? '')
      const canonicalType = normalizeMediaResourceIdentity(rawType) || ''
      const expectedCanonicalType = progressOwnerKind === 'comic' ? 'manga' : 'novel'
      if (!resourceId || canonicalType !== expectedCanonicalType || !sourcePageId) throw new Error('READER_CONTEXT_UNAVAILABLE')

      const saver = getNovelReaderSaver(resource, resourceId, canonicalType, rawType, scope)
      let session: NovelReaderSourceSession
      const progressOwner = createPendingWriteExitOwner(() => {
        const operation = writeNovelReaderSessionFields(session, false)
        return observeNovelReaderWrite(session, operation)
      })
      session = {
        key: Symbol(`${progressOwnerKind}-reader:${resourceId}`),
        resource,
        resourceId,
        canonicalType,
        rawType,
        sourcePageId,
        sourcePath: novelSourcePath(resource),
        scope,
        isSourceCurrent,
        isPersistenceSourceCurrent: isSourceCurrent,
        isActionCurrent,
        isSessionCurrent: () => (progressOwnerKind === 'comic'
          ? comicReaderProgressSession.value === session
          : novelReaderSession.value === session) && session.isSourceCurrent(),
        progressOwnerKind,
        saver,
        progressOwner,
        pendingFields: {},
        pendingVisitAt: null,
        pendingCount: 0,
        retired: false,
        committed: false,
        progressErrorShown: false,
        kind: null,
        resolvedPath: '',
        onPdfPageChanged: (pageNum: number) => {
          if (session.kind !== 'pdf' || !session.isSessionCurrent() || !Number.isInteger(pageNum) || pageNum < 1) return
          void session.saveProgress({ currentPage: pageNum }).catch(() => {
            if (session.isSessionCurrent() && !session.progressErrorShown) {
              session.progressErrorShown = true
              notify.toast('error', '保存阅读位置失败', '请重试关闭阅读器，以免丢失阅读位置')
            }
          })
        },
        saveProgress: async (patch: NovelReaderProgressPatch) => {
          if (!session.isSessionCurrent()) throw new Error('RESOURCE_SCOPE_CHANGED')
          if (session.kind === 'pdf' || session.kind === 'comic') {
            if (patch.currentPage === undefined || !Number.isInteger(patch.currentPage) || patch.currentPage < 1 ||
                patch.epubLocation !== undefined) throw new Error('INVALID_READER_PROGRESS')
            session.pendingFields.currentPage = patch.currentPage
          } else if (session.kind === 'epub') {
            if (typeof patch.epubLocation !== 'string' || !patch.epubLocation.startsWith('epubcfi(') ||
                patch.epubLocation.length > 10000 || patch.currentPage !== undefined) {
              throw new Error('INVALID_READER_PROGRESS')
            }
            session.pendingFields.epubLocation = patch.epubLocation
          } else {
            throw new Error('READER_PROGRESS_UNAVAILABLE')
          }
          return queueNovelReaderSessionFields(session)
        },
      }
      novelReaderSourceSessions.add(session)
      return session
    }

    const activateComicReaderProgressSession = (session: NovelReaderSourceSession): void => {
      const previous = comicReaderProgressSession.value
      if (previous && previous !== session) retireNovelReaderSession(previous)
      session.kind = 'comic'
      session.committed = true
      comicReaderProgressSession.value = session
    }

    const retireActiveComicReaderProgressSession = (): void => {
      const previous = comicReaderProgressSession.value
      comicReaderProgressSession.value = null
      if (previous) retireNovelReaderSession(previous)
    }

    const createComicReaderProgressSession = (
      resource: BaseResources,
      sourcePageId: string,
      scope: ReturnType<typeof captureBatchSaveScope>,
      isSourceCurrent: () => boolean,
      isActionCurrent: () => boolean,
    ): NovelReaderSourceSession => createNovelReaderSourceSession(
      resource,
      sourcePageId,
      scope,
      isSourceCurrent,
      isActionCurrent,
      'comic',
    )

    const reportComicReaderProgressFailure = (session: NovelReaderSourceSession): void => {
      if (!session.isSessionCurrent() || session.progressErrorShown) return
      session.progressErrorShown = true
      notify.toast('error', '保存阅读位置失败', '请重试关闭漫画查看器，以免丢失阅读位置')
    }

    const saveNovelReaderVisit = (session: NovelReaderSourceSession): Promise<void> => {
      if (!(session.committed ? session.isSessionCurrent() : session.isActionCurrent())) {
        return Promise.reject(new Error('RESOURCE_SCOPE_CHANGED'))
      }
      session.pendingVisitAt ??= new Date().toISOString()
      return queueNovelReaderSessionFields(session)
    }

    const getResourceOpenWithSourceSaver = (
      snapshot: ResourceOpenWithActionSnapshot,
    ): ReturnType<typeof createScopedResourceSaver> => {
      if (snapshot.mutationTarget?.cacheOnly) return getCacheOnlyResourceSaver(snapshot.mutationTarget)
      if (!snapshot.sourcePath) throw new Error('OPEN_WITH_TARGET_INVALID')
      const key = `${snapshot.sourcePageId}::${snapshot.rawType}::${snapshot.id}`
      const existing = sourceScopedResourceActionSavers.get(key)
      if (existing) {
        if (existing.sourcePageId !== snapshot.sourcePageId || existing.rawType !== snapshot.rawType ||
            existing.sourcePath !== snapshot.sourcePath) throw new Error('RESOURCE_SOURCE_CHANGED')
        return existing.saver
      }
      const saver = createScopedResourceSaver({
        getSaveData: (item: BaseResources) => item.getSaveData(),
        saveResource: async (resourceType: string, data: unknown) => {
          const api = window.electronAPI
          if (!api || typeof api.sqliteSaveResource !== 'function') {
            return { ok: false, message: '资源保存服务不可用' }
          }
          return api.sqliteSaveResource(resourceType, data)
        },
        extractId: (item: BaseResources) => {
          const id = BaseResources.extractPrimitiveValue(item.id)
          return id === null || id === undefined || String(id).trim() === '' ? null : String(id)
        },
        extractResourceType: (item: BaseResources) => String(BaseResources.extractPrimitiveValue(item.resourceType) ?? ''),
      })
      saver.initSnapshots([snapshot.resource])
      sourceScopedResourceActionSavers.set(key, {
        sourcePageId: snapshot.sourcePageId,
        rawType: snapshot.rawType,
        sourcePath: snapshot.sourcePath,
        saver,
      })
      return saver
    }

    const readResourceOpenWithSourceRow = async (
      snapshot: ResourceOpenWithActionSnapshot,
    ): Promise<Record<string, unknown>> => {
      if (!isResourceOpenWithActionCurrent(snapshot)) throw new Error('RESOURCE_SCOPE_CHANGED')
      const api = window.electronAPI
      if (!api || typeof api.sqliteGetPageData !== 'function') throw new Error('SOURCE_PAGE_UNAVAILABLE')
      const pageResult = await api.sqliteGetPageData(snapshot.sourcePageId)
      if (!isResourceOpenWithActionCurrent(snapshot)) throw new Error('RESOURCE_SCOPE_CHANGED')
      if (!pageResult?.ok || !Array.isArray(pageResult.data)) throw new Error('SOURCE_PAGE_UNAVAILABLE')
      const row = pageResult.data.find((candidate: any) =>
        String(candidate?.id ?? '').trim() === snapshot.id &&
        candidate?.resourceType === snapshot.rawType &&
        normalizeMediaResourceIdentity(candidate?.resourceType) === snapshot.canonicalType,
      ) as Record<string, unknown> | undefined
      if (!row) throw new Error('RESOURCE_NOT_IN_SOURCE_PAGE')
      const rowPath = resourceOpenWithPath(row as BaseResources, snapshot.kind)
      if (!snapshot.sourcePath) throw new Error('OPEN_WITH_TARGET_INVALID')
      if (rowPath !== snapshot.sourcePath || resourceOpenWithBindingSnapshot(row) !== snapshot.bindingSnapshot) {
        throw new Error('RESOURCE_SOURCE_CHANGED')
      }
      return row
    }

    const resourceVisitedSessions = (resource: unknown): string[] => {
      const value = BaseResources.extractPrimitiveValue((resource as any)?.visitedSessions?.value ?? (resource as any)?.visitedSessions)
      return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
    }

    const setResourceVisitedSessions = (resource: BaseResources, sessions: string[]): void => {
      const field = (resource as any).visitedSessions
      if (field && typeof field === 'object' && 'value' in field) field.value = sessions
      else (resource as any).visitedSessions = sessions
    }

    const recordResourceOpenWithVisit = async (snapshot: ResourceOpenWithActionSnapshot): Promise<void> => {
      if (!isResourceOpenWithActionCurrent(snapshot)) throw new Error('RESOURCE_SCOPE_CHANGED')
      if (!snapshot.sourcePath) throw new Error('OPEN_WITH_TARGET_INVALID')
      const now = new Date().toISOString()
      const target = snapshot.mutationTarget

      if (target && !target.cacheOnly) {
        const item = target.scope.items.find(candidate => sameResourceObjectReference(candidate, snapshot.resource))
        if (!item || !sameResourceObjectReference(item, target.resource)) throw new Error('RESOURCE_SCOPE_CHANGED')
        const previous = resourceVisitedSessions(item)
        const next = [...previous, now]
        setResourceVisitedSessions(item, next)
        try {
          await saveData()
        } catch (error) {
          const current = BaseResources.extractPrimitiveValue((item as any).visitedSessions?.value ?? (item as any).visitedSessions)
          if (Array.isArray(current) && current === next) setResourceVisitedSessions(item, previous)
          throw error
        }
        if (!isResourceOpenWithActionCurrent(snapshot)) throw new Error('RESOURCE_SCOPE_CHANGED')
        return
      }

      const row = await readResourceOpenWithSourceRow(snapshot)
      const previous = BaseResources.extractPrimitiveValue(row.visitedSessions)
      const next = [...(Array.isArray(previous) ? previous.filter((entry): entry is string => typeof entry === 'string') : []), now]
      const candidate = { ...row, visitedSessions: next }
      const saver = getResourceOpenWithSourceSaver(snapshot)
      if (!isResourceOpenWithActionCurrent(snapshot)) throw new Error('RESOURCE_SCOPE_CHANGED')
      await saver.saveResourceCandidate(snapshot.resource, candidate)
      if (!isResourceOpenWithActionCurrent(snapshot)) throw new Error('RESOURCE_SCOPE_CHANGED')
      setResourceVisitedSessions(snapshot.resource, next)
    }

    let novelReaderOpener: HTMLElement | null = null
    let novelReaderFocusReturnPending = false
    let novelReaderGeneration = 0
    let novelReaderFocusScope: {
      dialog: HTMLElement
      resourceKey: string
      generation: number
      deactivateTrap: () => void
      restoreBackground: () => void
    } | null = null

    const focusNovelReaderFallback = () => {
      const heading = document.querySelector<HTMLElement>(
        '.generic-resource-workspace h1, .generic-resource-workspace h2, .generic-resource-workspace [role="heading"]'
      )
      const target = heading || document.querySelector<HTMLElement>('.generic-resource-workspace')
      if (!target) return
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
      target.focus()
    }

    const restoreNovelReaderFocus = () => {
      if (!novelReaderFocusReturnPending) return
      novelReaderFocusReturnPending = false
      const opener = novelReaderOpener
      novelReaderOpener = null
      void nextTick(() => {
        if (novelReaderFocusScope || novelReaderFocusReturnPending) return
        if (!opener?.isConnected || opener.closest('[inert], [aria-hidden="true"]')) {
          focusNovelReaderFallback()
          return
        }
        opener.focus()
        if (document.activeElement !== opener) focusNovelReaderFallback()
      })
    }

    const releaseNovelReaderFocusScope = (restoreFocus: boolean) => {
      const scope = novelReaderFocusScope
      novelReaderFocusScope = null
      if (scope) {
        scope.deactivateTrap()
        scope.restoreBackground()
      }
      if (restoreFocus) restoreNovelReaderFocus()
    }

    const activateNovelReaderFocusScope = (dialog: HTMLElement, resourceKey: string) => {
      const restoreBackground = isolateBackground({ root: document.body, modalElement: dialog })
      const deactivateTrap = activateFocusTrap({
        container: dialog,
        initialFocus: dialog,
      })
      novelReaderFocusScope = {
        dialog,
        resourceKey,
        generation: novelReaderGeneration,
        deactivateTrap,
        restoreBackground,
      }
    }

    const rememberNovelReaderOpener = () => {
      novelReaderFocusReturnPending = true
      const active = document.activeElement
      novelReaderOpener = active instanceof HTMLElement && active !== document.body ? active : null
    }

    watch(showNovelReader, (visible, wasVisible) => {
      const novel = currentReadingNovel.value
      if (!visible || wasVisible || !novel || getNovelFileType(novel) !== 'text') return
      novelReaderGeneration += 1
      readerCloseError.value = null
      rememberNovelReaderOpener()
    }, { flush: 'sync' })

    watch(currentReadingNovel, (novel, previousNovel) => {
      if (!showNovelReader.value || !novel || novel === previousNovel) return
      novelReaderGeneration += 1
      readerCloseError.value = null
      if (getNovelFileType(novel) === 'text' && !novelReaderFocusReturnPending) {
        rememberNovelReaderOpener()
      }
    }, { flush: 'sync' })

    watch(showEbookReaderV2, (visible) => {
      if (visible && !novelReaderFocusReturnPending) rememberNovelReaderOpener()
    }, { flush: 'sync' })

    watch(
      () => [
        isTextNovelReader.value || showEbookReaderV2.value,
        showEbookReaderV2.value ? ebookReaderDialog.value : novelReaderDialog.value,
        novelReaderResourceRef.value?.resourceId,
      ] as const,
      ([visible, dialog, resourceId]) => {
        if (!showNovelReader.value && !showEbookReaderV2.value) {
          releaseNovelReaderFocusScope(true)
          return
        }
        if (!visible) {
          releaseNovelReaderFocusScope(false)
          return
        }
        if (!dialog?.isConnected) return
        const resourceKey = resourceId || ''
        const currentScope = novelReaderFocusScope
        if (
          currentScope &&
          currentScope.dialog === dialog &&
          currentScope.resourceKey === resourceKey &&
          currentScope.generation === novelReaderGeneration
        ) return
        releaseNovelReaderFocusScope(false)
        activateNovelReaderFocusScope(dialog, resourceKey)
      },
      { flush: 'post' }
    )

    onBeforeUnmount(() => {
      novelReaderDisposed = true
      novelReaderActionGeneration += 1
      novelReaderGeneration += 1
      releaseNovelReaderFocusScope(true)
    })

    // 检查 Electron 环境
    isElectronEnvironment.value = !!(window as any).electronAPI

    // 获取排序选项
    const sortOptions = pageConfig.value?.sortOptions || []

    // 游戏运行状态管理（使用 store）
    const gameRunningStore = useGameRunningStore()

    const isModernGameSessionApiAvailable = (): boolean =>
      typeof window.electronAPI?.launchGameSession === 'function'

    const getGameSessionResourceRef = (resource: unknown): GameSessionResourceRef | null => {
      if (!resource || typeof resource !== 'object') return null
      const row = resource as any
      const rawType = BaseResources.extractPrimitiveValue(row.resourceType?.value ?? row.resourceType) ?? row.constructor?.name
      const canonicalType = typeof rawType === 'string'
        ? normalizeMediaResourceIdentity(rawType)
        : ''
      const resourceType = canonicalType === 'game' || canonicalType === 'games'
        ? 'games'
        : canonicalType === 'software' || canonicalType === 'soft'
          ? 'software'
          : null
      const rawId = BaseResources.extractPrimitiveValue(row.id?.value ?? row.id)
      if (!resourceType || (typeof rawId !== 'string' && typeof rawId !== 'number')) return null
      const resourceId = String(rawId).trim()
      return resourceId ? { resourceType, resourceId } : null
    }

    const sameGameSessionResourceRef = (left: GameSessionResourceRef, right: GameSessionResourceRef): boolean =>
      left.resourceType === right.resourceType && left.resourceId === right.resourceId

    const gameSessionCardKey = (resourceRef: GameSessionResourceRef): string =>
      JSON.stringify([resourceRef.resourceType, resourceRef.resourceId])

    const setGameProcessBindingCardElement = (resource: unknown, element: unknown): void => {
      const resourceRef = getGameSessionResourceRef(resource)
      if (!resourceRef) return
      const key = gameSessionCardKey(resourceRef)
      const root = element instanceof HTMLElement ? element : (element as any)?.$el
      if (root instanceof HTMLElement) {
        gameProcessBindingCardElements.set(key, root)
        gameProcessBindingCardResourceKeys.set(root, key)
      }
      else gameProcessBindingCardElements.delete(key)
    }

    const getGameProcessBindingReturnFocusTarget = (resource: unknown): HTMLElement | null => {
      if (typeof document === 'undefined') return null
      const resourceRef = getGameSessionResourceRef(resource)
      const key = resourceRef ? gameSessionCardKey(resourceRef) : null
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const activeCard = active?.closest<HTMLElement>('.media-card--resource-library') ?? null
      if (activeCard?.isConnected && key && gameProcessBindingCardResourceKeys.get(activeCard) === key) return activeCard
      const card = key ? gameProcessBindingCardElements.get(key) : undefined
      if (card?.isConnected) return card
      if (activeCard) return null
      return active?.isConnected && active !== document.body && active !== document.documentElement ? active : null
    }

    const openGameProcessBindingDialog = (
      resource: unknown,
      snapshot: GameSessionBindingSnapshot,
      scope: ReturnType<typeof captureBatchSaveScope>,
      returnFocusTarget: HTMLElement | null,
      isCurrent: () => boolean,
    ): boolean => {
      if (!(resource instanceof BaseResources) || !isBatchSaveScopeCurrent(scope) || !isCurrent()) return false
      const resourceRef = getGameSessionResourceRef(resource)
      const pending = resourceRef ? gameRunningStore.getPendingGameSession(resourceRef) : undefined
      if (!resourceRef || !sameGameSessionResourceRef(snapshot.resourceRef, resourceRef) ||
          snapshot.phase !== 'binding-required' || snapshot.sessionId !== pending?.sessionId) return false

      const resourceName = String(BaseResources.extractPrimitiveValue(resource.name?.value ?? resource.name) ?? '')
      const key = JSON.stringify([resourceRef.resourceType, resourceRef.resourceId, snapshot.sessionId])
      gameProcessBindingDialogOperation.value = {
        key,
        resource,
        resourceRef: { ...resourceRef },
        sessionId: snapshot.sessionId,
        resourceName,
        scope,
        isCurrent,
        returnFocusTarget: returnFocusTarget?.isConnected
          ? returnFocusTarget
          : getGameProcessBindingReturnFocusTarget(resource),
      }
      showGameProcessBindingDialog.value = true
      return true
    }

    const notifyGameProcessBindingPending = (snapshot: GameSessionBindingSnapshot): void => {
      const title = String(i18n.global.t('views.gameProcessBinding.entry'))
      const body = snapshot.bindingReason === 'launch-unconfirmed'
        ? String(i18n.global.t('views.gameProcessBinding.launchUnconfirmed'))
        : String(i18n.global.t('views.gameProcessBinding.timing'))
      notify.toast(snapshot.bindingReason === 'launch-unconfirmed' ? 'warning' : 'info', title, body)
    }

    const closeGameProcessBindingDialog = (): void => {
      showGameProcessBindingDialog.value = false
    }

    const handleGameProcessBindingSession = (snapshot: GameSessionSnapshot): void => {
      gameRunningStore.applyGameSessionSnapshot(snapshot)
      const operation = gameProcessBindingDialogOperation.value
      if (operation && operation.sessionId === snapshot.sessionId &&
          sameGameSessionResourceRef(operation.resourceRef, snapshot.resourceRef) &&
          snapshot.phase !== 'binding-required') {
        showGameProcessBindingDialog.value = false
      }
    }

    const setGameSessionStatValue = (resource: any, fieldName: 'playTime' | 'playCount' | 'visitedSessions', value: unknown): void => {
      const field = resource?.[fieldName]
      if (field && typeof field === 'object' && 'value' in field) field.value = value
      else resource[fieldName] = value
    }

    const projectCommittedGameSessionStats = (): void => {
      for (const item of items.value) {
        const resourceRef = getGameSessionResourceRef(item)
        if (!resourceRef) continue
        const committed = gameRunningStore.getCommittedGameSessionStats(resourceRef)
        if (!committed?.stats) continue
        setGameSessionStatValue(item, 'playTime', committed.stats.playTime)
        setGameSessionStatValue(item, 'playCount', committed.stats.playCount)
        setGameSessionStatValue(item, 'visitedSessions', [...committed.stats.visitedSessions])
      }
    }

    watch(
      () => [gameRunningStore.gameSessionRevision, ...items.value],
      projectCommittedGameSessionStats,
      { immediate: true },
    )
    
    // 存储游戏启动时的初始 playTime（Map<resourceId, initialPlayTime>）
    const gameInitialPlayTimes = ref<Map<string, number>>(new Map())
    
    // 定时器引用（用于定期更新总时长）
    let playtimeUpdateTimer: ReturnType<typeof setInterval> | null = null
    // 进程结束事件订阅的精确退订句柄（onBeforeUnmount 时调用，幂等）
    let gameProcessEndedUnsubscribe: (() => void) | null = null
    
    // 强制结束程序确认对话框状态
    const showTerminateConfirmDialog = ref(false)
    const terminateDialog = ref<HTMLElement | null>(null)
    // A visible confirmation can receive another session for the same resource.
    // Focus ownership follows visibility only; confirmation keeps its existing target guards.
    watch(showTerminateConfirmDialog, (visible, _, onCleanup) => {
      if (!visible) return
      const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
      let release: (() => void) | undefined
      let active = true
      onCleanup(() => {
        active = false
        release?.()
        if (opener?.isConnected && !opener.closest('[inert], [aria-hidden="true"]')) opener.focus()
      })
      void nextTick(() => {
        const dialog = terminateDialog.value
        if (!active || !dialog) return
        const restoreBackground = isolateBackground({ root: document.body, modalElement: dialog })
        const releaseTrap = activateFocusTrap({
          container: dialog,
          initialFocus: dialog.querySelector<HTMLElement>('.resource-terminate-dialog__cancel') ?? dialog,
        })
        release = () => { releaseTrap(); restoreBackground() }
      })
    }, { flush: 'sync' })
    const showScraperDialog = ref(false)
    const scraperMatches = ref<any[]>([])
    const scraperCurrentItem = ref<any>(null)
    const scraperContextTarget = ref<ResourceMenuMutationTarget | null>(null)
    let scraperIntentSequence = 0
    let scraperApplyOperation: {
      intent: number
      target: ResourceMenuMutationTarget
      match: unknown
      promise: Promise<void>
    } | null = null
    let pathUpdateOperation: {
      dialog: PathUpdateInfo
      resource: BaseResources
      target: ResourceMenuMutationTarget
      promise: Promise<void>
    } | null = null
    const resourceToTerminate = ref<any>(null)
    let activeExecutableMenuTerminateTarget: ExecutableMenuActionSnapshot | null = null

    const isScraperEmptyValue = (value: unknown): boolean => value === null || value === undefined || value === ''
    const scraperExcludedFields = new Set([
      'id', 'resourceType', 'resource_type', ...SCRAPER_ONLY_KEYS,
      '__proto__', 'constructor', 'prototype',
    ])
    const scraperFillUpdates = (resource: BaseResources, incoming: Record<string, unknown>): Record<string, unknown> => {
      const updates: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(incoming)) {
        if (scraperExcludedFields.has(key) || isScraperEmptyValue(value)) continue
        const field = Reflect.get(resource, key)
        const current = field instanceof ResourceField ? field.value : field
        if (isScraperEmptyValue(current)) updates[key] = value
      }
      return updates
    }
    const resourceModelPatchForField = (
      resource: BaseResources,
      patches: ReturnType<typeof buildResourceModelFieldPatch>,
      fieldName: string,
    ) => {
      const descriptor = Object.getOwnPropertyDescriptor(resource, fieldName)
      const field = descriptor && 'value' in descriptor ? descriptor.value : Reflect.get(resource, fieldName)
      return field instanceof ResourceField
        ? patches.find(patch => patch.target === field && patch.key === 'value')
        : patches.find(patch => patch.target === resource && patch.key === fieldName)
    }
    const projectResourceMenuCandidateFields = (
      target: ResourceMenuMutationTarget,
      candidateData: Record<string, unknown>,
      patches: ReturnType<typeof buildResourceModelFieldPatch>,
      fieldNames: readonly string[],
    ): { projected: number; skipped: number } => {
      const resource = target.resource
      const eligible: Array<{ key: string; patch: (typeof patches)[number] }> = []
      let skipped = 0
      for (const key of fieldNames) {
        const patch = resourceModelPatchForField(resource, patches, key)
        if (!patch || !isResourceModelFieldPatchCurrent(patch)) {
          skipped += 1
          continue
        }
        eligible.push({ key, patch })
      }

      if (target.cacheOnly && eligible.length > 0) {
        const before = resource.getSaveData() as Record<string, unknown>
        const after = { ...before }
        for (const { key } of eligible) {
          if (Object.prototype.hasOwnProperty.call(candidateData, key)) after[key] = candidateData[key]
        }
        projectSavedCandidateToCache(target, before, after)
      }
      for (const { patch } of eligible) {
        Reflect.set(patch.target, patch.key, resourceModelFieldPatchValue(patch))
      }
      return { projected: eligible.length, skipped }
    }
    const captureResourceFieldPreimage = (resource: BaseResources, fieldName: string) => {
      const descriptor = Object.getOwnPropertyDescriptor(resource, fieldName)
      const field = descriptor && 'value' in descriptor ? descriptor.value : Reflect.get(resource, fieldName)
      if (field instanceof ResourceField) {
        return { target: field, key: 'value', before: JSON.stringify(field.value) }
      }
      return { target: resource, key: fieldName, before: JSON.stringify(field) }
    }
    const readResourceModelValue = (resource: BaseResources, fieldName: string): unknown => {
      const field = Reflect.get(resource, fieldName)
      return field instanceof ResourceField ? field.value : BaseResources.extractPrimitiveValue(field)
    }
    const serializeResourceModelValue = (value: unknown): string | undefined => {
      try { return JSON.stringify(value) } catch { return undefined }
    }

    // 检查运行状态：modern入口按完整类型+ID；缺少modern API的旧环境保留裸ID facade。
    const isResourceRunning = (resource: any): boolean => {
      const resourceId = resource.id?.value || resource.id
      if (!resourceId) return false
      if (isModernGameSessionApiAvailable()) {
        const resourceRef = getGameSessionResourceRef(resource)
        return resourceRef ? gameRunningStore.isGameSessionRunning(resourceRef) : false
      }
      return gameRunningStore.isGameRunning(resourceId)
    }

    // 创建用于筛选的“运行中”函数（游戏/软件等可执行程序共用同一 store）
    const isGameRunningForFilter = (item: any) => {
      if (isModernGameSessionApiAvailable()) {
        const resourceRef = getGameSessionResourceRef(item)
        return resourceRef ? gameRunningStore.isGameSessionRunning(resourceRef) : false
      }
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
      batchAddTagPresentationId += 1
      showBatchAddTagDialog.value = true
    }

    const closeBatchAddTagDialog = () => {
      batchAddTagPresentationId += 1
      showBatchAddTagDialog.value = false
    }

    const handleBatchDeleteTag = () => {
      if (selectedItems.value.size === 0) {
        notify.toast('warning', '批量删除tag', '请先选择要操作的项目')
        return
      }
      batchDeleteTagPresentationId += 1
      showBatchDeleteTagDialog.value = true
    }

    const closeBatchDeleteTagDialog = () => {
      batchDeleteTagPresentationId += 1
      showBatchDeleteTagDialog.value = false
    }

    const handleBatchDelete = () => {
      if (selectedItems.value.size === 0) {
        notify.toast(
          'warning',
          String(i18n.global.t('common.resourceTrash.batchRemoveTitle')),
          String(i18n.global.t('common.resourceTrash.batchRemoveEmpty')),
        )
        return
      }
      batchDeletePresentationId += 1
      showBatchDeleteConfirmDialog.value = true
    }

    const closeBatchDeleteConfirmDialog = () => {
      batchDeletePresentationId += 1
      showBatchDeleteConfirmDialog.value = false
    }

    const isBatchDialogPresentationCurrent = (
      kind: 'add-tag' | 'delete-tag' | 'delete-record',
      presentationId: number,
      scope: ReturnType<typeof captureBatchSaveScope>,
    ) => {
      if (!isBatchSaveScopeCurrent(scope)) return false
      if (kind === 'add-tag') {
        return presentationId === batchAddTagPresentationId && showBatchAddTagDialog.value
      }
      if (kind === 'delete-tag') {
        return presentationId === batchDeleteTagPresentationId && showBatchDeleteTagDialog.value
      }
      return presentationId === batchDeletePresentationId && showBatchDeleteConfirmDialog.value
    }

    const getBatchSaveErrorMessage = (error: unknown, fallback: string) => {
      const message = (error as { message?: unknown } | null)?.message
      if (typeof message === 'string' && message.trim().length > 0) return message
      return error == null ? fallback : String(error)
    }

    const rawBatchTagValue = (value: any) =>
      value && typeof value === 'object' ? toRaw(value) : value

    const restoreBatchTagMutations = (
      scope: ReturnType<typeof captureBatchSaveScope>,
      mutations: Array<{
        item: any
        valueHolder: any | null
        hadOwnTags: boolean
        previousValue: any
        nextValue: string[]
      }>,
    ) => {
      if (!isBatchSaveScopeCurrent(scope)) return
      for (const mutation of mutations) {
        if (!scope.items.includes(mutation.item)) continue
        if (mutation.valueHolder) {
          if (mutation.item.tags !== mutation.valueHolder
            || rawBatchTagValue(mutation.valueHolder.value) !== mutation.nextValue) continue
          mutation.valueHolder.value = mutation.previousValue
        } else {
          if (rawBatchTagValue(mutation.item.tags) !== mutation.nextValue) continue
          if (mutation.hadOwnTags) mutation.item.tags = mutation.previousValue
          else delete mutation.item.tags
        }
      }
    }

    const commitBatchTagChange = async (kind: 'add-tag' | 'delete-tag', tags: string[]) => {
      if (batchSavePending.value) return
      if (!Array.isArray(tags) || tags.length === 0) {
        notify.toast('warning', kind === 'add-tag' ? '批量增加tag' : '批量删除tag', '请至少输入一个标签')
        return
      }

      batchSavePending.value = true
      const scope = captureBatchSaveScope()
      const presentationId = kind === 'add-tag' ? batchAddTagPresentationId : batchDeleteTagPresentationId
      const selectedIds = Array.from(selectedItems.value)
      const submittedTags = [...tags]
      const submittedTagSet = new Set(submittedTags)
      const mutations: Array<{
        item: any
        valueHolder: any | null
        hadOwnTags: boolean
        previousValue: any
        nextValue: string[]
      }> = []
      const title = kind === 'add-tag' ? '批量增加tag' : '批量删除tag'
      let successCount = 0
      let failCount = 0
      let saveCompleted = false

      try {
        for (const itemId of selectedIds) {
          const item = scope.items.find((candidate: any) => (candidate.id?.value || candidate.id) === itemId)
          if (!item) continue
          try {
            const currentTags = BaseResources.extractPrimitiveValue(item.tags?.value ?? item.tags) || []
            const nextTags = kind === 'add-tag'
              ? [...new Set([...currentTags, ...submittedTags])]
              : currentTags.filter((tag: string) => !submittedTagSet.has(tag))
            const valueHolder = item.tags && typeof item.tags === 'object' && 'value' in item.tags
              ? item.tags
              : null
            const storedValue = valueHolder ? valueHolder.value : item.tags
            const mutation = {
              item,
              valueHolder,
              hadOwnTags: Object.prototype.hasOwnProperty.call(item, 'tags'),
              previousValue: Array.isArray(storedValue) ? [...storedValue] : storedValue,
              nextValue: nextTags,
            }

            if (valueHolder) valueHolder.value = nextTags
            else item.tags = nextTags
            mutations.push(mutation)
            successCount += 1
          } catch (error) {
            console.error(`[GenericResourceView] ${kind === 'add-tag' ? '批量增加tag' : '批量删除tag'}失败: ${itemId}`, error)
            failCount += 1
          }
        }

        if (successCount === 0) {
          notify.toast('error', title, kind === 'add-tag' ? '添加失败' : '删除失败')
          return
        }

        await saveData()
        saveCompleted = true
      } catch (error) {
        if (!saveCompleted) {
          restoreBatchTagMutations(scope, mutations)
          if (isBatchSaveScopeCurrent(scope)) {
            const action = kind === 'add-tag' ? '添加' : '删除'
            const detail = getBatchSaveErrorMessage(error, '未知保存错误')
            notify.toast('error', title, `${action}失败，保存未完成：${detail}`)
          }
        }
        return
      } finally {
        batchSavePending.value = false
      }

      if (isBatchDialogPresentationCurrent(kind, presentationId, scope)) {
        const message = kind === 'add-tag'
          ? `成功为 ${successCount} 个项目添加标签${failCount > 0 ? `，${failCount} 个失败` : ''}`
          : `成功从 ${successCount} 个项目删除标签${failCount > 0 ? `，${failCount} 个失败` : ''}`
        notify.toast('success', title, message)
        if (kind === 'add-tag') closeBatchAddTagDialog()
        else closeBatchDeleteTagDialog()
      }
    }

    const handleBatchAddTagConfirm = (tags: string[]) => commitBatchTagChange('add-tag', tags)
    const handleBatchDeleteTagConfirm = (tags: string[]) => commitBatchTagChange('delete-tag', tags)

    const restoreBatchDeletedItems = (
      scope: ReturnType<typeof captureBatchSaveScope>,
      originalOrder: any[],
      removedEntries: Array<{ item: any; index: number }>,
    ) => {
      if (!isBatchSaveScopeCurrent(scope)) return
      for (const entry of removedEntries.slice().sort((left, right) => left.index - right.index)) {
        if (scope.items.includes(entry.item)) continue
        let insertionIndex = -1
        for (let index = entry.index - 1; index >= 0; index -= 1) {
          const previousIndex = scope.items.indexOf(originalOrder[index])
          if (previousIndex >= 0) {
            insertionIndex = previousIndex + 1
            break
          }
        }
        if (insertionIndex < 0) {
          for (let index = entry.index + 1; index < originalOrder.length; index += 1) {
            const nextIndex = scope.items.indexOf(originalOrder[index])
            if (nextIndex >= 0) {
              insertionIndex = nextIndex
              break
            }
          }
        }
        if (insertionIndex < 0) insertionIndex = Math.min(entry.index, scope.items.length)
        scope.items.splice(insertionIndex, 0, entry.item)
      }
    }

    const handleBatchDeleteConfirm = async () => {
      if (batchSavePending.value) return

      batchSavePending.value = true
      const scope = captureBatchSaveScope()
      const presentationId = batchDeletePresentationId
      const selectedIds = Array.from(selectedItems.value)
      const originalOrder = [...scope.items]
      const wasMultiSelectMode = isMultiSelectMode.value
      const removedEntries = selectedIds
        .map((itemId) => {
          const index = originalOrder.findIndex((item: any) => (item.id?.value || item.id) === itemId)
          return index < 0 ? null : { item: originalOrder[index], index }
        })
        .filter((entry): entry is { item: any; index: number } => entry !== null)
      let saveCompleted = false

      try {
        for (const entry of removedEntries.slice().sort((left, right) => right.index - left.index)) {
          const index = scope.items.indexOf(entry.item)
          if (index >= 0) scope.items.splice(index, 1)
        }

        await saveData()
        saveCompleted = true
      } catch (error) {
        if (!saveCompleted) {
          restoreBatchDeletedItems(scope, originalOrder, removedEntries)
          if (isBatchSaveScopeCurrent(scope)) {
            if (isBatchDialogPresentationCurrent('delete-record', presentationId, scope)) {
              selectedItems.value.clear()
              for (const itemId of selectedIds) selectedItems.value.add(itemId)
              isMultiSelectMode.value = wasMultiSelectMode
            }
            const detail = getBatchSaveErrorMessage(error, '未知保存错误')
            notify.toast(
              'error',
              String(i18n.global.t('common.resourceTrash.batchRemoveTitle')),
              String(i18n.global.t('common.resourceTrash.batchRemoveFailure', { detail })),
            )
          }
        }
        return
      } finally {
        batchSavePending.value = false
      }

      if (!isBatchSaveScopeCurrent(scope)) return
      for (const itemId of selectedIds) selectedItems.value.delete(itemId)
      if (isBatchDialogPresentationCurrent('delete-record', presentationId, scope)) {
        if (selectedItems.value.size === 0) isMultiSelectMode.value = false
        closeBatchDeleteConfirmDialog()
      }
      notify.toast(
        'success',
        String(i18n.global.t('common.resourceTrash.batchRemoveSuccessTitle')),
        String(i18n.global.t('common.resourceTrash.batchRemoveSuccess', { count: selectedIds.length })),
      )
    }

    const contextMenuItems = computed(() => {
      if (isMultiSelectMode.value) {
        return [
          { key: 'batchAddTag', icon: 'tag', label: '批量增加tag' },
          { key: 'batchDeleteTag', icon: 'tag', label: '批量删除tag' },
          { key: 'batchAddCategory', icon: 'category-center', label: i18n.global.t('categories.contextMenu.batchAdd') },
          { key: 'batchRemoveCategory', icon: 'category-center', label: i18n.global.t('categories.contextMenu.batchRemove') },
          { key: 'batchDelete', icon: 'trash', label: i18n.global.t('common.resourceTrash.batchRemoveRecords') as string }
        ]
      } else {
        // Single-resource menus are supplied only by handleContextMenu after the
        // actual registered instance has been resolved. Never expose page-class
        // actions as BaseView's fallback for a mixed resource row.
        return []
      }
    })

    // 包装 context menu click handler，先处理文件夹操作
    const handleContextMenuClickWrapper = (payload: any) => {
      const menuItem = payload?.item
      const selectedResource = payload?.selectedItem
      if (menuItem && selectedResource) {
        const key = menuItem.key
        if (key === 'open-with') {
          const snapshot = consumeResourceOpenWithMenuSnapshot(menuItem)
          if (!snapshot || !sameResourceObjectReference(selectedResource, snapshot.resource) ||
              !isResourceOpenWithActionCurrent(snapshot)) return
          openResourceOpenWithDialog(snapshot)
          return
        }
        const executableMenuAction = consumeExecutableMenuActionSnapshot(menuItem)
        if (executableMenuAction) {
          if (!isExecutableMenuActionTargetCurrent(executableMenuAction, selectedResource)) return
          if (!isExecutableMenuActionRuntimeCurrent(executableMenuAction)) {
            reportExecutableMenuStateChanged(executableMenuAction)
            return
          }
          if (executableMenuAction.actionKey === 'terminate') {
            activeExecutableMenuTerminateTarget = executableMenuAction
            return handleDetailActionImpl('terminate', selectedResource)
          }
          return handleResourceActionWithSource(
            selectedResource,
            executableMenuAction.actionKey === 'launchWithLocale' ? { handlerName: 'launchWithLocale' } : undefined,
            undefined,
            executableMenuAction,
          )
        }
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
            return api.openFolderWindow({ folderId: selectedResource.id }).catch((err: any) => {
              console.error('[GenericResourceView] openFolderWindow failed:', err)
            })
          }
          return
        }
        if (key === 'openFolderInTab') {
          return resourceLibraryActions.onFolderTreeOpenTab(selectedResource.id)
        }
        if (key === 'expandFolderInline') {
          if (folderTree.isExpanded(selectedResource.id)) return
          return handleFolderRecToggle(selectedResource.id)
        }
        if (key === 'deleteFolderAction') {
          return handleDeleteWithPreview(selectedResource)
        }
      }
      // 委托给原有 handler
      return resourcePage.handleContextMenuClick(payload)
    }

    // 文件夹删除预览仍由 GRV 的既有确认对话框状态持有；适配层只允许从菜单进入这里。
    const handleDeleteWithPreview = async (folder: ResourceFolderData) => {
      deletePreviewLoading.value = true
      deletePreviewError.value = null
      deletingFolder.value = folder
      try {
        const api = window.electronAPI
        if (!api || typeof api.folderDeletePreview !== 'function') {
          deletePreviewError.value = '预览服务不可用'
          return
        }
        const result = await api.folderDeletePreview({ folderId: folder.id })
        if (result.ok) {
          deletePreview.value = result.data
          showDeleteConfirm.value = true
        } else {
          deletePreviewError.value = result.message || '预览失败'
        }
      } catch (error: unknown) {
        deletePreviewError.value = error instanceof Error ? error.message : '预览异常'
      } finally {
        deletePreviewLoading.value = false
      }
    }


    // 使用通用筛选 composable（传入页面配置 ID 和额外数据）
    const filterComposable = useResourceFilter(
      items,
      searchQuery,
      sortBy,
      pageConfig.value?.id || '',
      { isGameRunning: isGameRunningForFilter },
      // Phase 12: 语言切换重建筛选器后，把新数据推给 FilterSidebar
      {
        onFiltersRebuilt: () => { try { publishFilterData(filterComposable.getFilterData()) } catch (_) { /* 忽略 */ } },
        getSortOptions: () => toolbarSortOptions.value ?? [],
      }
    )

    // ==================== Phase 12: 收藏 ====================
    // Router 安全边界：无 Router 挂载（隔离冒烟测试等）时 useRoute/useRouter 返回 undefined。
    // 深链消费仅在真实 Router 注入时启用；无 Router 时不注册任何读取 route 的 watcher，也绝不抛错。
    const route = useRoute() as ReturnType<typeof useRoute> | undefined
    const router = useRouter() as ReturnType<typeof useRouter> | undefined
    const workspaceStartRouteNavigation = useWorkspaceStartRouteNavigation(router)
    const hasRouterContext = !!(route && router)

    // Round 23D 阶段二（第二个内部步骤）：类型范围胶囊（GRV LibraryPageFrame #categories 槽）。
    // currentScope 从当前真实 pageConfig.id 派生（生产十类类型页 pageConfig.id === 受信路由名）；
    // scopes 从真实 PageConfigLoader 配置 + ACCEPT-147 受信 pageId 白名单派生；点击只走 router。
    // 文件夹窗口（isFolderWindow）绝对不渲染类型胶囊；此处以明确 computed 门禁驱动模板，保持 isFolderWindow 作为唯一判据。
    const showTypeCapsule = computed(() => !isFolderWindow.value)
    const typeCapsuleScopes = computed<TypeCapsuleScope[]>(() => {
      // getAllPageConfigs() 返回 PageConfigMeta[]（含 .config），须映射回真实 PageConfig。
      // 配置加载器在部分测试/受限环境可能未提供 getAllPageConfigs：安全降级为仅“全部”范围，绝不抛错。
      // 必须调用 pageConfigLoader.getAllPageConfigs()（保留 this 绑定，依赖 this.metaConfigs）。
      const configs =
        typeof pageConfigLoader.getAllPageConfigs === 'function'
          ? (pageConfigLoader.getAllPageConfigs() ?? []).map((meta) => meta.config)
          : []
      return buildTypeCapsuleScopes(configs)
    })
    const typeCapsuleCurrentScope = computed<string>(() => {
      const id = props.pageConfig?.id
      return typeof id === 'string' ? id.trim() : ''
    })
    function handleTypeCapsuleNavigate(scopeId: string): void {
      if (typeof scopeId !== 'string') return
      if (scopeId.length === 0) return
      // 当前范围 no-op；未受信 / 空白 scope no-op；只走 router。
      if (scopeId === typeCapsuleCurrentScope.value) return
      const targetName = typeCapsuleRouteName(scopeId)
      if (targetName === null) return
      void router?.push({ name: targetName })
    }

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
      const memberRef = categoryMemberRefFromItem(item)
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
      if (isFolderWindow.value) {
        router.push(buildTagSearchLocation([tag])).catch(() => { /* 忽略 */ })
        return
      }
      const pageId = currentPageId.value
      if (!pageId) return
      router.push(buildSearchLocation({ categoryIds: [pageId], tags: [tag], tagMode: 'all' })).catch(() => { /* 忽略 */ })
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
      const patchedInstances = new Set<BaseResources>()
      const applyFavorite = (item: any): void => {
        if (!(item instanceof BaseResources)) return
        const id = BaseResources.extractPrimitiveValue(item.id?.value ?? item.id)
        if (String(id ?? '') !== payload.resourceId || canonicalTypeOf(item) !== payload.resourceType) return
        const field = item.isFavorite
        const current = field !== null && typeof field === 'object' && 'value' in field ? field.value : field
        const currentBool = current === true || current === 1
        if (currentBool !== payload.isFavorite) {
          if (field !== null && typeof field === 'object' && 'value' in field) field.value = payload.isFavorite
          else item.isFavorite = payload.isFavorite
          changed = true
        }
        patchedInstances.add(item)
        if (isFolderWindow.value) {
          scopedSaver.applyPersistedPatch(String(id), { isFavorite: payload.isFavorite })
        }
        const saver = cacheOnlyResourceSavers.get(`${payload.resourceType}::${payload.resourceId}`)
        if (saver && sameResourceObjectReference(saver.resource, item)) {
          saver.saver.applyPersistedPatch(String(id), { isFavorite: payload.isFavorite })
        }
      }

      for (const item of items.value as any[]) applyFavorite(item)
      for (const cache of folderTree.childrenCache.value.values()) {
        for (const source of cache.resources) {
          if (source === null || typeof source !== 'object') continue
          const sourceId = BaseResources.extractPrimitiveValue((source as any).id?.value ?? (source as any).id)
          if (String(sourceId ?? '') !== payload.resourceId || canonicalTypeOf(source) !== payload.resourceType) continue
          const field = (source as any).isFavorite
          const current = field !== null && typeof field === 'object' && 'value' in field ? field.value : field
          const currentBool = current === true || current === 1
          if (currentBool !== payload.isFavorite) {
            if (field !== null && typeof field === 'object' && 'value' in field) field.value = payload.isFavorite
            else (source as any).isFavorite = payload.isFavorite
            changed = true
          }
          const instance = source instanceof BaseResources ? source : folderTreeResourceInstances.get(source)
          if (instance && !patchedInstances.has(instance)) applyFavorite(instance)
          if (isFolderWindow.value) {
            scopedSaver.applyPersistedPatch(String(sourceId), { isFavorite: payload.isFavorite })
          }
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
          onRightPanelToggle(true)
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
      if (!canUseMediaGroups.value) {
        notify.toast('error', i18n.global.t('common.error') as string, i18n.global.t('common.resourceReferenceInvalid') as string)
        return
      }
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
      openGroupDetail(group)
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
        const current = route!
        const location = current.name !== null
          ? { name: current.name, params: current.params, query: cleaned as any, hash: current.hash }
          : { path: current.path, query: cleaned as any, hash: current.hash }
        void workspaceStartRouteNavigation.replace(location).then(() => {
          if (lastInvalidFingerprint === fp) lastInvalidFingerprint = null
        })
        return
      }

      const fp = fingerprintOf(target)
      if (fp === lastConsumedFingerprint) return
      lastConsumedFingerprint = fp

      const thisOpId = ++deepLinkOpId
      const cleaned = removeAllDeepLinkFields(query)
      const current = route!
      const location = current.name !== null
        ? { name: current.name, params: current.params, query: cleaned as any, hash: current.hash }
        : { path: current.path, query: cleaned as any, hash: current.hash }
      workspaceStartRouteNavigation.replace(location).then(() => {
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

    const isGameSessionTerminationForbidden = (resource: unknown, expectedSessionId?: string): boolean => {
      if (!isModernGameSessionApiAvailable()) return false
      const resourceRef = getGameSessionResourceRef(resource)
      const runtime = resourceRef ? gameRunningStore.getGameSessionRuntime(resourceRef) : undefined
      return Boolean(runtime && runtime.sessionSnapshot?.phase === 'running' &&
        (!expectedSessionId || runtime.sessionId === expectedSessionId) &&
        runtime.sessionSnapshot.canTerminate === false)
    }

    const shouldHideGameForceStopCardAction = (resource: unknown): boolean => {
      const resourceRef = getGameSessionResourceRef(resource)
      return resourceRef?.resourceType === 'games' && isGameSessionTerminationForbidden(resource)
    }

    const notifyGameSessionTerminationForbidden = (): void => {
      notify.toast(
        'warning',
        String(i18n.global.t('common.error')),
        String(i18n.global.t('views.gameProcessBinding.nonTerminable')),
      )
    }

    // 终止游戏方法
    const terminateGame = async (resource: any, expectedSessionId?: string) => {
      try {
        const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name)
        const executablePath = BaseResources.extractPrimitiveValue(
          resource.resourcePath?.value || resource.executablePath?.value || resource.resourcePath || resource.executablePath
        )
        const resourceId = BaseResources.extractPrimitiveValue(resource.id?.value || resource.id)

        const api = isElectronEnvironment.value ? window.electronAPI : undefined
        if (!api) {
          notify.toast('error', '操作失败', '当前环境不支持强制结束程序功能')
          return
        }

        if (isModernGameSessionApiAvailable()) {
          const resourceRef = getGameSessionResourceRef(resource)
          const runtime = resourceRef ? gameRunningStore.getGameSessionRuntime(resourceRef) : undefined
          const sessionId = expectedSessionId ?? runtime?.sessionId
          if (!resourceRef || !sessionId || !runtime || runtime.sessionId !== sessionId) {
            notify.toast(
              'warning',
              String(i18n.global.t('common.executableMenu.stateChangedTitle')),
              String(i18n.global.t('common.executableMenu.stateChangedBody')),
            )
            return
          }
          if (runtime.sessionSnapshot?.phase === 'running' && runtime.sessionSnapshot.canTerminate === false) {
            notifyGameSessionTerminationForbidden()
            return
          }
          if (typeof api.terminateGameSession !== 'function') {
            notify.toast('error', '结束失败', '当前环境不支持游戏会话结束功能')
            return
          }

          const result = await api.terminateGameSession({ resourceRef, sessionId })
          if (result && 'success' in result && result.success === true) {
            const endedSession = result.session
            if (!sameGameSessionResourceRef(endedSession.resourceRef, resourceRef) ||
                endedSession.sessionId !== sessionId || endedSession.phase !== 'ended') {
              notify.toast(
                'warning',
                String(i18n.global.t('common.executableMenu.stateChangedTitle')),
                String(i18n.global.t('common.executableMenu.stateChangedBody')),
              )
              return
            }
            gameRunningStore.applyGameSessionSnapshot(endedSession)
            if (endedSession.statsStatus !== 'saved') {
              notify.toast('warning', '程序已结束', `${resourceName} 已结束，但统计信息尚未保存。`)
            }
            notify.toast('success', '程序已结束', `${resourceName} 已强制结束`)
            return
          }

          const failure = result && typeof result === 'object' && 'ok' in result && result.ok === false && result.code === 'UNAUTHORIZED'
            ? { message: typeof result.message === 'string' ? result.message : '当前窗口无权结束游戏会话' }
            : { message: result && 'error' in result && typeof result.error === 'string' ? result.error : '未知错误' }
          notify.toast('error', '结束失败', `结束失败: ${failure.message}`)
          return
        }

        if (typeof api.terminateGame !== 'function') {
          notify.toast('error', '操作失败', '当前环境不支持强制结束程序功能')
          return
        }
        const result = await api.terminateGame(executablePath, resourceName)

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
    const handleResourceActionWithSource = async (
      resource: any,
      options?: ResourceActionOptions,
      sourceCapture?: NovelActionSourceCapture,
      executableMenuAction?: ExecutableMenuActionSnapshot,
      providedOpenWithSnapshot?: ResourceOpenWithActionSnapshot,
    ) => {
      // 从资源实例获取实际的资源类型
      const actualResourceType = BaseResources.extractPrimitiveValue(
        resource.resourceType?.value || resource.resourceType
      ) || resource?.constructor?.name || resourceType.value

      const actionResourceId = BaseResources.extractPrimitiveValue(resource.id?.value ?? resource.id)
      const actionResourceType = BaseResources.extractPrimitiveValue(resource.resourceType?.value || resource.resourceType) || ''
      const actionGameSessionRef = getGameSessionResourceRef(resource)
      const actionHandlerName = options?.handlerName ??
        (typeof resource.constructor?.getActionHandlerName === 'function'
          ? resource.constructor.getActionHandlerName()
          : null)
      const modernGameSessionLaunchAction = actionGameSessionRef !== null &&
        isModernGameSessionApiAvailable() &&
        (actionHandlerName === 'launchExecutable' || actionHandlerName === 'launchWithLocale')
      const gameProcessBindingReturnTarget = modernGameSessionLaunchAction
        ? getGameProcessBindingReturnFocusTarget(resource)
        : null

      const scope = sourceCapture?.scope ?? captureBatchSaveScope()
      const sourcePageId = sourceCapture?.sourcePageId || (
        isFolderWindow.value ? props.folderWindowScope?.pageId : pageConfig.value?.id
      ) || currentPageId.value
      const canonicalType = normalizeMediaResourceIdentity(actualResourceType)
      const isNovelAction = canonicalType === 'novel'
      const openWithKind = resourceOpenWithKind(resource)
      const isOpenWithAction = openWithKind !== null
      const isComicViewerOpenAction = openWithKind === 'singleImage' || openWithKind === 'manga'
      const openWithSnapshot = isOpenWithAction
        ? (providedOpenWithSnapshot ?? captureResourceOpenWithAction(resource, sourceCapture))
        : null
      if (isOpenWithAction && !openWithSnapshot) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      const openWithDispatchKey = openWithSnapshot
        ? `${openWithSnapshot.rawType}::${openWithSnapshot.id}`
        : null
      // A duplicate entrance for the same resource must not supersede the
      // already-running comic viewer request before it is rejected.
      if (openWithDispatchKey && resourceOpenWithInFlight.has(openWithDispatchKey)) {
        return { ok: false, code: 'ACTION_NOT_EXECUTED' }
      }
      const comicOpenRequestGenerationForAction = isComicViewerOpenAction
        ? ++comicOpenRequestGeneration
        : null
      const actionNeedsCurrentGuard = isNovelAction || sourceCapture !== undefined || isOpenWithAction ||
        modernGameSessionLaunchAction
      const isComicOpenRequestCurrent = () => comicOpenRequestGenerationForAction === null ||
        comicOpenRequestGenerationForAction === comicOpenRequestGeneration
      const novelActionGeneration = isNovelAction ? ++novelReaderActionGeneration : null
      // Once comic open has committed, pending progress stays tied to the captured
      // source page. The row id/type/path check in writeNovelReaderSessionFields is
      // the authoritative source validation; do not bind it to viewer or menu state.
      const isPersistenceSourceCurrent = () => !novelReaderDisposed &&
        isBatchSaveScopeCurrent(scope) && sourcePageId.trim().length > 0
      const isSourceCurrent = () => !novelReaderDisposed && isBatchSaveScopeCurrent(scope) &&
        isComicOpenRequestCurrent() &&
        (sourceCapture ? sourceCapture.isCurrent() : (
          resource instanceof BaseResources && isResourceLibraryPayloadCurrent(resource)
        ))
      const isActionCurrent = () => isSourceCurrent() && !pageWrites.isPreparing() &&
        (novelActionGeneration === null || novelActionGeneration === novelReaderActionGeneration) &&
        (!openWithSnapshot || isResourceOpenWithActionCurrent(openWithSnapshot))
      const isHandlerCurrent = () => {
        if (executableMenuAction) {
          if (!isExecutableMenuActionTargetCurrent(executableMenuAction, resource)) return false
          if (!isExecutableMenuActionRuntimeCurrent(executableMenuAction)) {
            reportExecutableMenuStateChanged(executableMenuAction)
            return false
          }
        }
        return !actionNeedsCurrentGuard || isActionCurrent()
      }
      if (modernGameSessionLaunchAction && actionGameSessionRef) {
        const pending = gameRunningStore.getPendingGameSession(actionGameSessionRef)
        if (pending) {
          if (!isActionCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
          openGameProcessBindingDialog(
            resource,
            pending,
            scope,
            gameProcessBindingReturnTarget,
            isActionCurrent,
          )
          return { ok: true }
        }
      }
      if (isNovelAction && !isActionCurrent()) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      let novelSourceSession: NovelReaderSourceSession | null = null
      if (isNovelAction && resource instanceof BaseResources) {
        try {
          novelSourceSession = createNovelReaderSourceSession(
            resource,
            sourcePageId,
            scope,
            isSourceCurrent,
            isActionCurrent,
          )
        } catch (error) {
          notify.toast('error', '打开失败', error instanceof Error ? error.message : '阅读上下文不可用')
          return { ok: false, code: error instanceof Error ? error.message : 'READER_CONTEXT_UNAVAILABLE' }
        }
      }
      if (isNovelAction && !novelSourceSession) return { ok: false, code: 'READER_CONTEXT_UNAVAILABLE' }
      const detailSelectionAtStart = (detailPanel as any).selectedItem?.value ?? null
      // Preserve a comic action's result after close/dispose only when this
      // exact action passed the real viewer-session commit point.
      let comicOpenCommitted = false
      let comicSourceSession: NovelReaderSourceSession | null = null
      const hasCommittedComicOpen = () => isComicViewerOpenAction && comicOpenCommitted

      if (openWithDispatchKey) resourceOpenWithInFlight.add(openWithDispatchKey)
      if (openWithSnapshot && !openWithSnapshot.mutationTarget && openWithSnapshot.sourceCaptureCurrent) {
        try {
          await readResourceOpenWithSourceRow(openWithSnapshot)
          if (!isActionCurrent()) throw new Error('RESOURCE_SCOPE_CHANGED')
        } catch (error) {
          if (openWithDispatchKey) resourceOpenWithInFlight.delete(openWithDispatchKey)
          const code = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
            ? error.message
            : 'SOURCE_PAGE_UNAVAILABLE'
          return { ok: false, code: code === 'RESOURCE_SOURCE_CHANGED' || code === 'RESOURCE_NOT_IN_SOURCE_PAGE'
            ? 'RESOURCE_SCOPE_CHANGED'
            : code }
        }
      }

      const actionMutationTarget = captureResourceMenuMutationTarget(resource)

      // 构建 handler 上下文
      const context: ActionHandlerContext = {
        isElectronEnvironment: isElectronEnvironment.value,
        isCurrent: actionNeedsCurrentGuard || executableMenuAction ? isHandlerCurrent : undefined,
        temporaryChoice: options?.temporaryChoice ?? null,
        recordResourceOpenVisit: async (targetResource: unknown) => {
          if (!openWithSnapshot || !sameResourceObjectReference(targetResource, openWithSnapshot.resource)) {
            throw new Error('RESOURCE_SCOPE_CHANGED')
          }
          try {
            await recordResourceOpenWithVisit(openWithSnapshot)
          } catch (error) {
            const code = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
              ? error.message
              : ''
            if (code === 'RESOURCE_SOURCE_CHANGED' || code === 'RESOURCE_NOT_IN_SOURCE_PAGE') {
              throw new Error('RESOURCE_SCOPE_CHANGED')
            }
            throw error
          }
        },
        updateResource: async (id: string, updates: unknown) => {
          const target = actionMutationTarget
          const isTargetCurrent = () => !!target && isSourceCurrent() && isResourceMenuMutationTargetCurrent(target)
          if (!target || String(id ?? '') !== target.id || !isTargetCurrent()) throw new Error('RESOURCE_SCOPE_CHANGED')
          if (!updates || typeof updates !== 'object' || Array.isArray(updates)) throw new Error('RESOURCE_UPDATE_INVALID')
          // Own the submitted data before admission; the caller cannot retarget queued work.
          const submitted = JSON.parse(JSON.stringify(updates)) as Record<string, unknown>
          await enqueueResourceViewWrite(target.scope, async () => {
            if (!isTargetCurrent()) throw new Error('RESOURCE_SCOPE_CHANGED')
            const candidate = buildResourceModelCandidate(target.resource, submitted)
            const data = candidate.getSaveData() as Record<string, unknown>
            const patches = buildResourceModelFieldPatch(target.resource, candidate, data)
            const fields = Object.keys(submitted).filter(key => resourceModelPatchForField(target.resource, patches, key))
            if (fields.length === 0) return
            if (target.cacheOnly) {
              await getCacheOnlyResourceSaver(target).saveResourceCandidate(target.resource, data)
            } else if (isFolderWindow.value) {
              await scopedSaver.saveResourceCandidate(target.resource, data)
            } else {
              const candidatePage = target.scope.items.map(current =>
                sameResourceObjectReference(current, target.resource) ? candidate : current,
              )
              await persistPageScope(target.scope, candidatePage)
            }
            if (!isTargetCurrent()) return
            projectResourceMenuCandidateFields(target, data, patches, fields)
          })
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
          const actionIdentity = resourceIdentityKey(resource)
          const item = items.value.find((candidate: any) =>
            String(candidate.id?.value ?? candidate.id ?? '') === String(resourceId) &&
            (!actionNeedsCurrentGuard || (actionIdentity !== null && resourceIdentityKey(candidate) === actionIdentity)),
          )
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
        gameSessionResourceRef: actionGameSessionRef,
        modernGameSessionApi: actionGameSessionRef !== null && isModernGameSessionApiAvailable(),
        registerGameSession: (snapshot: GameSessionSnapshot) => {
          if (!actionGameSessionRef || !sameGameSessionResourceRef(snapshot.resourceRef, actionGameSessionRef)) return false
          return gameRunningStore.applyGameSessionSnapshot(snapshot)
        },
        getPendingGameSession: (resourceRef: GameSessionResourceRef) => {
          if (!actionGameSessionRef || !sameGameSessionResourceRef(resourceRef, actionGameSessionRef)) return undefined
          return gameRunningStore.getPendingGameSession(resourceRef)
        },
        syncGameSession: (target) => {
          if (!actionGameSessionRef || !sameGameSessionResourceRef(target.resourceRef, actionGameSessionRef)) return Promise.resolve(false)
          return gameRunningStore.syncGameSessionTarget(target)
        },
        notifyGameProcessBindingPending: (snapshot: GameSessionBindingSnapshot) => {
          if (!modernGameSessionLaunchAction || !isActionCurrent() || !actionGameSessionRef ||
              !sameGameSessionResourceRef(snapshot.resourceRef, actionGameSessionRef)) return
          notifyGameProcessBindingPending(snapshot)
        },
        closeDetail: () => {
          if (actionNeedsCurrentGuard || (actionGameSessionRef !== null && isModernGameSessionApiAvailable())) {
            // Only close the exact detail that initiated this action; a late A must not close B.
            if (sourceCapture || !isActionCurrent() || !sameResourceObjectReference(detailSelectionAtStart, resource)) return
          }
          if ((resourcePage as any).closeDetail) {
            (resourcePage as any).closeDetail()
          }
        },
        showTerminateConfirmDialog: (resource: any) => {
          if (isGameSessionTerminationForbidden(resource, executableMenuAction?.runtime?.sessionId)) {
            notifyGameSessionTerminationForbidden()
            return
          }
          if (executableMenuAction) {
            if (isExecutableMenuActionTargetCurrent(executableMenuAction, resource) &&
                !isExecutableMenuActionRuntimeCurrent(executableMenuAction)) {
              reportExecutableMenuStateChanged(executableMenuAction)
            }
            return
          }
          activeExecutableMenuTerminateTarget = null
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
          if (openWithSnapshot) {
            if (!sameResourceObjectReference(album, openWithSnapshot.resource) || !isActionCurrent()) return
            await recordResourceOpenWithVisit(openWithSnapshot)
            return
          }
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
        commitComicOpen: (lease: ComicViewerLease) => {
          const album = comicViewerSession.currentAlbum.value
          if (canonicalType === 'manga') {
            if (!(resource instanceof BaseResources) || !sameResourceObjectReference(album, resource)) {
              notify.toast('error', '保存阅读位置不可用', '漫画来源信息无效，未打开可恢复进度的阅读器')
              return false
            }
            try {
              comicSourceSession = createComicReaderProgressSession(
                resource,
                sourcePageId,
                scope,
                isPersistenceSourceCurrent,
                isActionCurrent,
              )
            } catch {
              notify.toast('error', '保存阅读位置不可用', '漫画来源信息无效，未打开可恢复进度的阅读器')
              return false
            }
          }
          const committed = comicViewerSession.commitOpen(lease)
          if (committed) {
            comicOpenCommitted = true
            const progressSession = comicSourceSession
            if (progressSession) {
              activateComicReaderProgressSession(progressSession)
              const savedPage = BaseResources.extractPrimitiveValue(resource.currentPage?.value ?? resource.currentPage)
              if (typeof savedPage === 'number' && Number.isInteger(savedPage) &&
                  savedPage > comicViewerSession.pages.value.length) {
                void progressSession.saveProgress({ currentPage: comicViewerSession.currentPageIndex.value + 1 })
                  .catch(() => reportComicReaderProgressFailure(progressSession))
              }
            } else {
              retireActiveComicReaderProgressSession()
            }
          } else if (comicSourceSession) {
            retireNovelReaderSession(comicSourceSession)
            comicSourceSession = null
          }
          return committed
        },
        // 小说只经同步可见提交点打开；PDF/EPUB 的后续写入仍由该来源 session 持有。
        commitNovelOpen: (novel: BaseResources, kind: NovelReaderKind, resolvedPath: string) => {
          const session = novelSourceSession
          if (!session || session.resource !== novel || session.committed || !session.isActionCurrent()) return false
          if ((kind === 'pdf' || kind === 'epub') && typeof session.saveProgress !== 'function') return false

          const previous = novelReaderSession.value
          if (previous && previous !== session) retireNovelReaderSession(previous)
          novelReaderGeneration += 1
          session.kind = kind
          session.resolvedPath = resolvedPath
          session.committed = true
          currentReadingNovel.value = novel
          novelReaderSession.value = session
          novelReaderResolvedPath.value = resolvedPath
          readerCloseError.value = null

          if (kind === 'epub') {
            showNovelReader.value = false
            showEbookReaderV2.value = true
            ebookReaderV2FilePath.value = resolvedPath
            epubReadingSession.value = {
              key: session.key,
              initialLocation: BaseResources.extractPrimitiveValue(novel.epubLocation?.value ?? novel.epubLocation) || '',
              saveLocation: (cfi: string) => {
                if (novelReaderSession.value !== session || ebookReaderV2FilePath.value !== resolvedPath) {
                  return Promise.reject(new Error('RESOURCE_SCOPE_CHANGED'))
                }
                return session.saveProgress({ epubLocation: cfi })
              },
            }
          } else {
            showEbookReaderV2.value = false
            ebookReaderV2FilePath.value = ''
            epubReadingSession.value = null
            showNovelReader.value = true
          }
          return true
        },
        saveNovelProgress: (novel: BaseResources, kind: NovelReaderKind, patch: NovelReaderProgressPatch) => {
          const session = novelSourceSession
          if (!session || session.resource !== novel || !session.committed || session.kind !== kind) {
            return Promise.reject(new Error('RESOURCE_SCOPE_CHANGED'))
          }
          return session.saveProgress(patch)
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
          const session = novelSourceSession
          if (!session || session.resource !== novel) throw new Error('READER_CONTEXT_UNAVAILABLE')
          await saveNovelReaderVisit(session)
          if (!session.committed) retireNovelReaderSession(session)
        }
      }

      // Phase 11: use executeActionHandler which returns ActionExecutionResult
      // overrideHandlerName is passed as explicit parameter, not by mutating constructor
      let result: ActionExecutionResult
      try {
        result = await executeActionHandler(resource, context, options?.handlerName)
      } finally {
        if (openWithDispatchKey) resourceOpenWithInFlight.delete(openWithDispatchKey)
      }
      if ((isNovelAction || isOpenWithAction || modernGameSessionLaunchAction) &&
          result.ok && !isActionCurrent() && !hasCommittedComicOpen()) {
        result = { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      }
      if (novelSourceSession && !novelSourceSession.committed) retireNovelReaderSession(novelSourceSession)
      if (comicSourceSession && !comicSourceSession.committed) retireNovelReaderSession(comicSourceSession)
      reportResourceActionForAcceptance({
        resourceId: BaseResources.extractPrimitiveValue(resource.id?.value ?? resource.id),
        resourceType: BaseResources.extractPrimitiveValue(resource.resourceType?.value ?? resource.resourceType),
        name: BaseResources.extractPrimitiveValue(resource.name?.value ?? resource.name),
      }, result)

      // 守卫在路径解析失败时已将错误规范化为结果；这类失败没有经过具体 handler，
      // 因此由 GRV 负责一次用户可见反馈。handler 自己产生的失败提示、Coordinator
      // 的取消/重试结果不在这里重复提示。
      if (!result.ok && (result.code === 'RESOURCE_NOT_FOUND' || result.code === 'RESOLVE_FAILED')) {
        notify.toast(
          'error',
          String(i18n.global.t('common.error')),
          String(i18n.global.t('common.resourceNotFound')),
        )
      } else if (!result.ok && result.code === 'ACTION_NOT_EXECUTED' && isOpenWithAction &&
          openWithSnapshot?.dialogOperationId === null) {
        notify.toast(
          'error',
          String(i18n.global.t('settings.openWith.temporary.title')),
          String(i18n.global.t('settings.openWith.temporary.openFailed')),
        )
      } else if (!result.ok && result.code === 'ACTION_NOT_EXECUTED') {
        notify.toast('warning', '阅读器未打开', '本次阅读操作没有执行，请重试')
      } else if (!result.ok && result.code === 'READER_CONTEXT_UNAVAILABLE') {
        notify.toast('error', '打开失败', '阅读器上下文不可用')
      } else if (!result.ok && result.code === 'EPUB_REQUIRED') {
        notify.toast('warning', '格式不支持', 'EPUB 阅读器 V2 仅支持 EPUB 文件')
      } else if (!result.ok && isOpenWithAction && openWithSnapshot?.dialogOperationId === null &&
          result.code !== 'RESOURCE_SCOPE_CHANGED' && result.code !== 'CANCELLED') {
        notify.toast(
          'error',
          String(i18n.global.t('settings.openWith.temporary.title')),
          String(i18n.global.t(resourceOpenWithErrorKey(result.code))),
        )
      }

      // Phase 11: record activity only on confirmed success
      if (result.ok && result.action && (!actionNeedsCurrentGuard || isActionCurrent() || hasCommittedComicOpen())) {
        const rid = hasCommittedComicOpen()
          ? actionResourceId
          : BaseResources.extractPrimitiveValue(resource.id?.value ?? resource.id)
        const rtypeRaw = hasCommittedComicOpen()
          ? actionResourceType
          : BaseResources.extractPrimitiveValue(resource.resourceType?.value || resource.resourceType) || ''
        const activityPageId = hasCommittedComicOpen()
          ? sourcePageId
          : (sourceCapture ? sourcePageId : (isFolderWindow.value
            ? (props.folderWindowScope?.pageId ?? '')
            : (pageConfig.value?.id ?? '')))
        if (rid && rtypeRaw && activityPageId) {
          recordActivityFromParts(String(rid), rtypeRaw, activityPageId, result.action).catch(() => {})
        }
      }

      return result  // ActionExecutionResult — caller can check result.ok and result.action
    }

    const handleResourceAction = (resource: any, options?: ResourceActionOptions) =>
      handleResourceActionWithSource(resource, options)

    // PLAN-030：关闭查看器与翻页统一委托给漫画查看器会话（唯一所有者）。
    // 持久化进度的 close 先 drain 该来源 owner；失败时留在查看器并保留重试状态。
    let comicCloseSequence = 0
    let activeComicCloseAttempt: string | null = null
    const closeComicViewer = async () => {
      if (activeComicCloseAttempt) return
      const session = comicReaderProgressSession.value
      const album = comicViewerSession.currentAlbum.value
      if (session && session.resource === album && session.pendingCount === 0 && readerFieldsAreEmpty(session) &&
          !session.progressOwner.isPreparing()) {
        comicOpenRequestGeneration += 1
        comicViewerSession.close()
        comicReaderProgressSession.value = null
        retireNovelReaderSession(session)
        return
      }
      const attemptId = `comic-close-${++comicCloseSequence}`
      activeComicCloseAttempt = attemptId
      try {
        if (session && session.resource === album) {
          const prepared = await session.progressOwner.owner.prepareExit(attemptId) as { ok?: boolean; code?: string }
          if (!prepared?.ok) throw new Error(prepared?.code || 'SAVE_FAILED')
        }
        if (comicViewerSession.currentAlbum.value !== album || !comicViewerSession.isOpen.value ||
            (session && session.resource === album && comicReaderProgressSession.value !== session)) {
          session?.progressOwner.owner.abortExit(attemptId)
          return
        }
        comicOpenRequestGeneration += 1
        comicViewerSession.close()
        if (session && session.resource === album) {
          comicReaderProgressSession.value = null
          session.progressOwner.owner.abortExit(attemptId)
          retireNovelReaderSession(session)
        }
      } catch {
        session?.progressOwner.owner.abortExit(attemptId)
        if (session && session.resource === album && comicReaderProgressSession.value === session &&
            comicViewerSession.currentAlbum.value === album && comicViewerSession.isOpen.value) {
          notify.toast('error', '保存阅读位置失败', '请重试关闭漫画查看器，以免丢失阅读位置')
        }
      } finally {
        if (activeComicCloseAttempt === attemptId) activeComicCloseAttempt = null
      }
    }
    const handleComicViewerPageChange = (newIndex: number): Promise<void> | void => {
      if (activeComicCloseAttempt || pageWrites.isPreparing()) return
      const session = comicReaderProgressSession.value
      if (session?.progressOwner.isPreparing() || !comicViewerSession.changePage(newIndex)) return
      if (!session || !comicViewerSession.isOpen.value || comicViewerSession.currentAlbum.value !== session.resource ||
          !session.isSessionCurrent()) return
      return session.saveProgress({ currentPage: newIndex + 1 }).catch(() => reportComicReaderProgressFailure(session))
    }

    // 小说阅读器相关方法
    let novelCloseSequence = 0
    let activeNovelCloseAttempt: string | null = null
    const closeNovelReader = async () => {
      if (activeNovelCloseAttempt) return
      const novel = currentReadingNovel.value
      if (!novel) return
      const session = novelReaderSession.value
      const owner = getTextReaderExitOwner()
      const attemptId = `reader-close-${++novelCloseSequence}`
      const generation = novelReaderGeneration
      activeNovelCloseAttempt = attemptId
      readerCloseError.value = null
      try {
        if (session) {
          const prepared = await session.progressOwner.owner.prepareExit(attemptId) as { ok?: boolean; code?: string }
          if (!prepared?.ok) throw new Error(prepared?.code || 'SAVE_FAILED')
        }
        if (owner) {
          const prepared = await owner.prepareExit(attemptId)
          if (!prepared.ok) throw new Error(prepared.code || 'SAVE_FAILED')
        }
        if (
          generation !== novelReaderGeneration ||
          currentReadingNovel.value !== novel ||
          novelReaderSession.value !== session ||
          !showNovelReader.value
        ) {
          owner?.abortExit(attemptId)
          session?.progressOwner.owner.abortExit(attemptId)
          return
        }
        if (owner) {
          const committed = await owner.commitExit(attemptId)
          if (!committed.ok) throw new Error(committed.code || 'SAVE_FAILED')
        }
        if (
          generation !== novelReaderGeneration ||
          currentReadingNovel.value !== novel ||
          novelReaderSession.value !== session ||
          !showNovelReader.value
        ) {
          owner?.abortExit(attemptId)
          session?.progressOwner.owner.abortExit(attemptId)
          return
        }
        showNovelReader.value = false
        currentReadingNovel.value = null
        novelReaderSession.value = null
        novelReaderResolvedPath.value = ''
        session?.progressOwner.owner.abortExit(attemptId)
        if (session) retireNovelReaderSession(session)
      } catch (error) {
        if (
          generation !== novelReaderGeneration ||
          currentReadingNovel.value !== novel ||
          novelReaderSession.value !== session ||
          !showNovelReader.value
        ) {
          owner?.abortExit(attemptId)
          session?.progressOwner.owner.abortExit(attemptId)
          return
        }
        owner?.abortExit(attemptId)
        session?.progressOwner.owner.abortExit(attemptId)
        readerCloseError.value = '保存阅读位置失败，请重试关闭阅读器，以免丢失阅读位置。'
        notify.toast('error', '保存阅读位置失败', '请重试关闭阅读器，以免丢失阅读位置')
      } finally {
        if (activeNovelCloseAttempt === attemptId) activeNovelCloseAttempt = null
      }
    }

    const handleTextReaderEscape = (event: KeyboardEvent) => {
      if (!isTextNovelReader.value || event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      const owner = textReaderRef.value as TextReaderModalOwner | null
      if (typeof owner?.handleLocalEscape === 'function' && owner.handleLocalEscape()) return
      void closeNovelReader()
    }

    const handleEbookReaderEscape = (event: KeyboardEvent) => {
      if (!showEbookReaderV2.value || event.defaultPrevented || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      if (ebookReaderRef.value?.dismissSettings?.()) return
      void closeEbookReaderV2()
    }

    const closeEbookReaderV2 = async () => {
      if (activeNovelCloseAttempt) return
      const session = novelReaderSession.value
      if (!session || session.kind !== 'epub') return
      const novel = currentReadingNovel.value
      const generation = novelReaderGeneration
      const attemptId = `reader-close-${++novelCloseSequence}`
      activeNovelCloseAttempt = attemptId
      readerCloseError.value = null
      const epubSession = epubReadingSession.value
      try {
        await ebookReaderRef.value?.flushLocation?.()
        const prepared = await session.progressOwner.owner.prepareExit(attemptId) as { ok?: boolean; code?: string }
        if (!prepared?.ok) throw new Error(prepared?.code || 'SAVE_FAILED')
        if (generation !== novelReaderGeneration || novelReaderSession.value !== session ||
            epubReadingSession.value !== epubSession || currentReadingNovel.value !== novel || !showEbookReaderV2.value) {
          session.progressOwner.owner.abortExit(attemptId)
          return
        }
        showEbookReaderV2.value = false
        currentReadingNovel.value = null
        novelReaderSession.value = null
        novelReaderResolvedPath.value = ''
        ebookReaderV2FilePath.value = ''
        ebookNavigation.value = null
        ebookBookAvailable.value = false
        ebookRendition.value = null
        epubReadingSession.value = null
        session.progressOwner.owner.abortExit(attemptId)
        retireNovelReaderSession(session)
      } catch (error) {
        session.progressOwner.owner.abortExit(attemptId)
        if (generation === novelReaderGeneration && novelReaderSession.value === session &&
            epubReadingSession.value === epubSession && currentReadingNovel.value === novel && showEbookReaderV2.value) {
          readerCloseError.value = '保存阅读位置失败，请重试关闭阅读器，以免丢失阅读位置。'
          notify.toast('error', '保存阅读位置失败', '请重试关闭阅读器，以免丢失阅读位置')
        }
      } finally {
        if (activeNovelCloseAttempt === attemptId) activeNovelCloseAttempt = null
      }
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
    const handlePdfPageChanged = (sessionKey: symbol, pageNum: number) => {
      const session = novelReaderSession.value
      if (!session || session.key !== sessionKey) return
      session.onPdfPageChanged(pageNum)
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
      showGroupDetailPanel.value = false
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
        onRightPanelToggle(true)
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
        const intent = ++scraperIntentSequence
        showScraperDialog.value = false
        scraperMatches.value = []
        scraperCurrentItem.value = null
        scraperContextTarget.value = null
        const target = captureResourceMenuMutationTarget(item)
        const scraperTable = scraperTableForResource(item)
        if (!target || !scraperTable || !isResourceMenuMutationTargetCurrent(target)) return
        const rawName = Reflect.get(item, 'name')
        const nameValue = rawName instanceof ResourceField ? rawName.value : BaseResources.extractPrimitiveValue(rawName)
        const name = typeof nameValue === 'string' ? nameValue : String(nameValue ?? '')
        const resourcePath = getResourceFilePath(item) || BaseResources.extractPrimitiveValue(
          Reflect.get(item, 'folderPath'),
        ) || ''
        const isCurrentSearch = () => intent === scraperIntentSequence &&
          isResourceMenuMutationTargetCurrent(target) &&
          scraperTableForResource(item) === scraperTable &&
          (() => {
            const currentName = Reflect.get(item, 'name')
            const value = currentName instanceof ResourceField ? currentName.value : BaseResources.extractPrimitiveValue(currentName)
            const currentPath = getResourceFilePath(item) || BaseResources.extractPrimitiveValue(
              Reflect.get(item, 'folderPath'),
            ) || ''
            return (typeof value === 'string' ? value : String(value ?? '')) === name && currentPath === resourcePath
          })()
        if (!isElectronEnvironment.value || !window.electronAPI?.scraperDbSearch) {
          if (isCurrentSearch()) notify.toast('error', '刮削', '当前环境不支持刮削功能')
          return
        }
        try {
          const res = await window.electronAPI.scraperDbSearch(scraperTable, name, resourcePath)
          if (!isCurrentSearch()) return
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
          scraperContextTarget.value = target
          showScraperDialog.value = true
        } catch (e: any) {
          if (isCurrentSearch()) notify.toast('error', '刮削', e?.message || '搜索失败')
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
            registeredResourceInstanceDescriptor(item)?.pageType === 'Game'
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
      const dialog = resourcePage.pathUpdateInfo.value
      const existingItem = dialog.existingItem as BaseResources | null
      const newPath = dialog.newPath
      if (!existingItem || typeof newPath !== 'string' || !newPath.trim()) return
      if (pathUpdateOperation?.dialog === dialog && pathUpdateOperation.resource === existingItem) {
        return pathUpdateOperation.promise
      }

      const target = captureResourceMenuMutationTarget(existingItem)
      const descriptor = registeredResourceInstanceDescriptor(existingItem)
      if (!target || !descriptor || !isResourceMenuMutationTargetCurrent(target)) return
      const itemNameValue = readResourceModelValue(existingItem, 'name')
      const itemName = typeof itemNameValue === 'string' ? itemNameValue : String(itemNameValue ?? '')
      const initialData = existingItem.getSaveData() as Record<string, unknown>
      const pathField = Object.prototype.hasOwnProperty.call(initialData, 'resourcePath')
        ? 'resourcePath'
        : Object.prototype.hasOwnProperty.call(initialData, 'executablePath') ? 'executablePath' : null
      if (!pathField) return

      const updates: Record<string, unknown> = { [pathField]: newPath, fileExists: true }
      const pathPreimages = [
        captureResourceFieldPreimage(existingItem, pathField),
        captureResourceFieldPreimage(existingItem, 'fileExists'),
      ]
      const initialSize = readResourceModelValue(existingItem, 'folderSize')
      const initialSizeSerialized = serializeResourceModelValue(initialSize)
      const sizePreimage = captureResourceFieldPreimage(existingItem, 'folderSize')
      const isDialogTargetCurrent = (scope = target.scope) =>
        resourcePage.showPathUpdateDialog.value &&
        resourcePage.pathUpdateInfo.value === dialog &&
        dialog.existingItem === existingItem && dialog.newPath === newPath &&
        isBatchSaveScopeCurrent(scope) && isResourceMenuMutationTargetCurrent(target)
      const arePathPreimagesCurrent = () => pathPreimages.every(isResourceModelFieldPatchCurrent)

      const operation = (async () => {
        let sizeUpdate: unknown
        if (isElectronEnvironment.value && Object.prototype.hasOwnProperty.call(initialData, 'folderSize')) {
          const sizeCandidate = buildResourceModelCandidate(existingItem, updates)
          try {
            await calculateAndUpdateResourceSize(sizeCandidate, true, descriptor.pageType === 'Game')
            if (!isDialogTargetCurrent() || !arePathPreimagesCurrent()) return
            const measuredSize = readResourceModelValue(sizeCandidate, 'folderSize')
            const currentSize = readResourceModelValue(existingItem, 'folderSize')
            if (serializeResourceModelValue(measuredSize) !== initialSizeSerialized &&
                serializeResourceModelValue(currentSize) === initialSizeSerialized &&
                isResourceModelFieldPatchCurrent(sizePreimage)) {
              sizeUpdate = measuredSize
            }
          } catch (error) {
            console.warn('[GenericResourceView] 获取资源大小失败，继续更新路径:', error)
          }
        }
        if (!isDialogTargetCurrent() || !arePathPreimagesCurrent()) return

        const saveResult = await enqueueResourceViewWrite(target.scope, async currentScope => {
          if (!isDialogTargetCurrent(currentScope) || !arePathPreimagesCurrent()) return { saved: false, stale: true }
          const candidateUpdates = { ...updates }
          if (sizeUpdate !== undefined && isResourceModelFieldPatchCurrent(sizePreimage)) {
            candidateUpdates.folderSize = sizeUpdate
          }
          const candidate = buildResourceModelCandidate(existingItem, candidateUpdates)
          const candidateData = candidate.getSaveData() as Record<string, unknown>
          const patches = buildResourceModelFieldPatch(existingItem, candidate, candidateData)
          const affectedFields = [pathField, 'fileExists']
          if (Object.prototype.hasOwnProperty.call(candidateUpdates, 'folderSize')) affectedFields.push('folderSize')
          const changedFields = affectedFields.filter(key => resourceModelPatchForField(existingItem, patches, key))
          if (changedFields.length === 0) return { saved: false, stale: false }
          if (changedFields.some(key => {
            const patch = resourceModelPatchForField(existingItem, patches, key)
            return !patch || !isResourceModelFieldPatchCurrent(patch)
          })) return { saved: false, stale: true }

          if (target.cacheOnly) {
            await getCacheOnlyResourceSaver(target).saveResourceCandidate(existingItem, candidateData)
          } else {
            await scopedSaver.saveDirtyResources([candidate])
          }
          if (!isDialogTargetCurrent(currentScope)) return { saved: true, stale: true }

          const projection = projectResourceMenuCandidateFields(target, candidateData, patches, changedFields)
          if (!isDialogTargetCurrent(currentScope)) return { saved: true, stale: true }
          resourcePage.closePathUpdateDialog()
          if (projection.skipped > 0) {
            notify.toast('warning', '路径已写入', `资源 "${itemName}" 已保存；当前字段已有变化，界面未覆盖`)
          } else {
            notify.toast('success', '路径更新成功', `资源 "${itemName}" 的路径已更新`)
          }
          if (target.cacheOnly && target.cacheFolderId) {
            try {
              await folderTree.loadChildren(target.cacheFolderId, cacheOnlyPageIdForTarget(target))
            } catch (error) {
              console.warn('[GenericResourceView] 路径已写入，但文件夹子资源刷新失败:', error)
            }
          }
          return { saved: true, stale: false }
        })
        if (saveResult.stale || !saveResult.saved) return
      })()

      pathUpdateOperation = { dialog, resource: existingItem, target, promise: operation }
      try {
        await operation
      } catch (error: any) {
        if (isDialogTargetCurrent()) {
          console.error('[GenericResourceView] 更新资源路径失败:', error)
          notify.toast('error', '更新失败', `更新资源路径失败: ${error?.message || String(error)}`)
        }
      } finally {
        if (pathUpdateOperation?.promise === operation) pathUpdateOperation = null
      }
    }

    // 强制结束程序确认对话框相关方法
    const closeTerminateConfirmDialog = (expectedMenuTarget?: ExecutableMenuActionSnapshot) => {
      if (expectedMenuTarget && activeExecutableMenuTerminateTarget !== expectedMenuTarget) return
      showTerminateConfirmDialog.value = false
      resourceToTerminate.value = null
      activeExecutableMenuTerminateTarget = null
    }

    const confirmTerminateGame = async () => {
      const resource = resourceToTerminate.value
      if (!resource) return
      const menuTarget = activeExecutableMenuTerminateTarget
      if (menuTarget) {
        if (menuTarget.actionKey !== 'terminate' || !menuTarget.target ||
            !sameResourceObjectReference(resource, menuTarget.target.resource) ||
            !isExecutableMenuActionTargetCurrent(menuTarget, resource)) {
          closeTerminateConfirmDialog(menuTarget)
          return
        }
        if (!isExecutableMenuActionRuntimeCurrent(menuTarget)) {
          reportExecutableMenuStateChanged(menuTarget)
          closeTerminateConfirmDialog(menuTarget)
          return
        }
        if (isGameSessionTerminationForbidden(resource, menuTarget.modernSessionApi
          ? menuTarget.runtime?.sessionId
          : undefined)) {
          notifyGameSessionTerminationForbidden()
          closeTerminateConfirmDialog(menuTarget)
          return
        }
        await terminateGame(resource, menuTarget.modernSessionApi ? menuTarget.runtime?.sessionId : undefined)
        closeTerminateConfirmDialog(menuTarget)
        return
      }
      await terminateGame(resource)
      closeTerminateConfirmDialog()
    }

    // 计算属性：获取终止资源的名称
    const terminateResourceName = computed(() => {
      if (!resourceToTerminate.value) return ''
      return BaseResources.extractPrimitiveValue(
        resourceToTerminate.value.name?.value || resourceToTerminate.value.name
      ) || '未知资源'
    })

    // One read-only snapshot supplies the comparison; mutation stays in confirmPathUpdate.
    const pathUpdatePresentation = computed(() => {
      const kind = pageConfig.value?.name || '资源'
      const { existingItem, newPath } = resourcePage.pathUpdateInfo.value
      const name = existingItem ? BaseResources.extractPrimitiveValue(existingItem.name) : ''
      const paths = existingItem
        ? [existingItem.resourcePath, existingItem.executablePath].map(value => BaseResources.extractPrimitiveValue(value))
        : []
      return {
        title: `更新${kind}路径`,
        description: `发现同名但路径不同的${kind}文件：`,
        itemNameLabel: `${kind}名称`,
        itemName: name || '',
        oldPath: paths.find(value => typeof value === 'string' && value.length > 0) || '',
        newPath: newPath || '',
        missingLabel: '文件丢失',
        foundLabel: '文件存在',
        question: '是否要更新路径？',
      }
    })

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
    
    async function refreshEditedFolderChild(target: ResourceMenuMutationTarget): Promise<void> {
      const folderId = target.cacheFolderId
      if (folderId === null) return
      await folderTree.loadChildren(folderId, cacheOnlyPageIdForTarget(target))
      if (!isBatchSaveScopeCurrent(target.scope) || !detailPanel.isOpen.value ||
          !sameResourceObjectReference(detailPanel.selectedItem.value, target.resource)) return

      const matches = folderTree.getCachedChildren(folderId)?.resources.filter(row =>
        String(BaseResources.extractPrimitiveValue(row?.id) ?? '').trim() === target.id &&
        registeredResourceDescriptor(row)?.canonicalType === target.canonicalType,
      )
      if (matches?.length !== 1) return
      const refreshed = getFolderTreeResourceInstance(matches[0])
      if (refreshed && isResourceLibraryPayloadCurrent(refreshed)) detailPanel.show(refreshed)
    }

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
        capturePresentationGuard: () => {
          const scope = captureBatchSaveScope()
          return () => isBatchSaveScopeCurrent(scope)
        },
        onAdd: async (data: any) => {
          const scope = captureBatchSaveScope()
          if (!isBatchSaveScopeCurrent(scope)) return null
          const capturedPageId = pageConfig.value?.id ?? null
          try {
            return await enqueueResourceViewWrite(scope, async currentScope => {
              if (!isBatchSaveScopeCurrent(currentScope)) return null
              let newItem: any = buildResourceFormCandidate(ResourceClass, data)
              const rawId = BaseResources.extractPrimitiveValue(newItem.id)
              const resourceId = typeof rawId === 'string' ? rawId.trim() : ''
              const rawType = BaseResources.extractPrimitiveValue(newItem.resourceType)
              if (!resourceId || typeof rawType !== 'string' || !rawType.trim()) {
                throw new Error('新增资源身份无效')
              }

              const coverPatch = await coverManager.processCoverForResource(
                newItem,
                resourceType.value,
                resourceId,
              )
              if (!isBatchSaveScopeCurrent(currentScope)) return null
              if (coverPatch) newItem = buildResourceModelCandidate(newItem, coverPatch)

              const cardConfig = newItem.constructor?.cardDisplayConfig ||
                (typeof newItem.constructor?.getCardDisplayConfig === 'function'
                  ? newItem.constructor.getCardDisplayConfig()
                  : null)
              if (cardConfig?.badge?.field === 'folderSize' && isElectronEnvironment.value) {
                await calculateAndUpdateResourceSize(
                  newItem,
                  isElectronEnvironment.value,
                  resourceType.value === 'Game',
                )
                if (!isBatchSaveScopeCurrent(currentScope)) return null
              }

              if (!isBatchSaveScopeCurrent(currentScope)) return null
              if (isFolderWindow.value) {
                await scopedSaver.saveDirtyResources([newItem])
              } else {
                if (!capturedPageId) throw new Error('无法保存数据：pageId 不存在')
                const candidateData = newItem.getSaveData()
                const api = window.electronAPI
                if (!api || typeof api.sqliteAddResourceToPage !== 'function') {
                  throw new Error('资源添加服务不可用')
                }
                const result = await api.sqliteAddResourceToPage(
                  capturedPageId,
                  candidateData.resourceType,
                  candidateData,
                )
                if (!result?.ok) {
                  throw new Error(result?.message || '添加资源到页面失败')
                }
              }

              if (isBatchSaveScopeCurrent(currentScope) && !currentScope.items.includes(newItem)) {
                currentScope.items.push(newItem)
              }
              // A committed candidate remains an executed add even if its view retired before ACK.
              return newItem
            })
          } catch (error) {
            if (error instanceof Error && (error.message === 'RESOURCE_SCOPE_CHANGED' || error.message === 'EXIT_IN_PROGRESS')) {
              return null
            }
            throw error
          }
        },
        onUpdate: async (id: string, updates: any): Promise<void | false> => {
          const activeMenuTarget = menuEditTarget.value
          if (activeMenuTarget && resourcePage.showEditDialog.value && activeMenuTarget.id !== id) return false
          const menuTarget = activeMenuTarget?.id === id ? activeMenuTarget : null
          const scope = menuTarget?.scope ?? captureBatchSaveScope()
          if (!isBatchSaveScopeCurrent(scope)) return false
          if (menuTarget && !isResourceMenuMutationTargetCurrent(menuTarget)) return false
          const item: any = menuTarget
            ? menuTarget.resource
            : scope.items.find((candidate: any) => String(BaseResources.extractPrimitiveValue(candidate.id) ?? '') === id)
          if (!item) return false

          if (menuTarget?.cacheOnly) {
            const before = item.getSaveData()
            const descriptor = registeredResourceInstanceDescriptor(item)
            if (!descriptor || !isResourceMenuMutationTargetCurrent(menuTarget)) return false
            const candidate = buildResourceMenuEditCandidate(menuTarget, updates)
            const hasCoverUpdate = ['coverPath', 'cover', 'thumbnail', 'thumbnailPath'].some(
              field => updates[field] !== undefined,
            )
            if (hasCoverUpdate) {
              const processedItem = await coverManager.processCoverForResource(candidate, descriptor.pageType, menuTarget.id)
              if (!isResourceMenuMutationTargetCurrent(menuTarget)) return false
              if (processedItem) Object.assign(candidate, processedItem)
            }
            if (updates.resourcePath && isElectronEnvironment.value) {
              const candidateItem: any = candidate
              const cardConfig = candidateItem.constructor?.cardDisplayConfig ||
                (typeof candidateItem.constructor?.getCardDisplayConfig === 'function'
                  ? candidateItem.constructor.getCardDisplayConfig()
                  : null)
              if (cardConfig?.badge?.field === 'folderSize') {
                const folderSize = BaseResources.extractPrimitiveValue(candidateItem.folderSize?.value ?? candidateItem.folderSize)
                if (folderSize === undefined || folderSize === null) {
                  await calculateAndUpdateResourceSize(candidateItem, isElectronEnvironment.value, descriptor.pageType === 'Game')
                  if (!isResourceMenuMutationTargetCurrent(menuTarget)) return false
                }
              }
            }
            const candidateData = candidate.getSaveData()
            if (!isResourceMenuMutationTargetCurrent(menuTarget)) return false
            const saver = getCacheOnlyResourceSaver(menuTarget)
            try {
              const saved = await enqueueResourceViewWrite(scope, async currentScope => {
                if (!isBatchSaveScopeCurrent(currentScope) || !isResourceMenuMutationTargetCurrent(menuTarget)) {
                  return { persisted: false, projected: false }
                }
                await saver.saveResourceCandidate(item, candidateData)
                if (!isBatchSaveScopeCurrent(currentScope) || !isResourceMenuMutationTargetCurrent(menuTarget)) {
                  return { persisted: true, projected: false }
                }
                projectSavedCandidateToCache(menuTarget, before, candidateData)
                await refreshEditedFolderChild(menuTarget)
                return { persisted: true, projected: true }
              })
              return saved.persisted ? undefined : false
            } catch (error) {
              if (error instanceof Error && error.message === 'RESOURCE_SCOPE_CHANGED') return false
              throw error
            }
          }

          if (menuTarget && !scope.items.some((candidate) => sameResourceObjectReference(candidate, item))) return false
          const descriptor = registeredResourceInstanceDescriptor(item)
          if (menuTarget && !descriptor) return false

          const capturedId = BaseResources.extractPrimitiveValue(item.id)
          const capturedType = BaseResources.extractPrimitiveValue(item.resourceType)
          if (String(capturedId ?? '').trim() !== id || typeof capturedType !== 'string') return false
          const isCapturedTargetCurrent = () => isBatchSaveScopeCurrent(scope) &&
            scope.items.some((candidate) => sameResourceObjectReference(candidate, item)) &&
            String(BaseResources.extractPrimitiveValue(item.id) ?? '').trim() === id &&
            BaseResources.extractPrimitiveValue(item.resourceType) === capturedType &&
            (!menuTarget || (menuTarget.resource === item && isResourceMenuMutationTargetCurrent(menuTarget)))

          try {
            const result = await enqueueResourceViewWrite(scope, async currentScope => {
              if (!isBatchSaveScopeCurrent(currentScope) || !isCapturedTargetCurrent()) return false
              let candidate = buildResourceModelCandidate(item, updates)
              const hasCoverUpdate = ['coverPath', 'cover', 'thumbnail', 'thumbnailPath'].some(
                field => updates[field] !== undefined,
              )
              if (hasCoverUpdate) {
                const coverPatch = await coverManager.processCoverForResource(
                  candidate,
                  descriptor?.pageType ?? resourceType.value,
                  id,
                )
                if (!isCapturedTargetCurrent()) return false
                if (coverPatch) candidate = buildResourceModelCandidate(candidate, coverPatch)
              }

              if (updates.resourcePath && isElectronEnvironment.value) {
                const candidateItem: any = candidate
                const cardConfig = candidateItem.constructor?.cardDisplayConfig ||
                  (typeof candidateItem.constructor?.getCardDisplayConfig === 'function'
                    ? candidateItem.constructor.getCardDisplayConfig()
                    : null)
                if (cardConfig?.badge?.field === 'folderSize') {
                  const folderSize = BaseResources.extractPrimitiveValue(candidateItem.folderSize)
                  if (folderSize === undefined || folderSize === null) {
                    await calculateAndUpdateResourceSize(
                      candidateItem,
                      isElectronEnvironment.value,
                      descriptor?.pageType === 'Game',
                    )
                    if (!isCapturedTargetCurrent()) return false
                  }
                }
              }

              if (!isCapturedTargetCurrent()) return false
              const before = item.getSaveData()
              const candidateData = candidate.getSaveData()
              const modelFieldPatch = menuTarget ? null : buildResourceModelFieldPatch(item, candidate, candidateData)
              if (isFolderWindow.value) {
                await scopedSaver.saveResourceCandidate(item, candidateData)
              } else {
                await scopedSaver.saveDirtyResources([candidate])
              }

              if (isCapturedTargetCurrent()) {
                if (menuTarget) projectSavedCandidateToCache(menuTarget, before, candidateData)
                else {
                  for (const patch of modelFieldPatch ?? []) {
                    if (isResourceModelFieldPatchCurrent(patch)) {
                      Reflect.set(patch.target, patch.key, resourceModelFieldPatchValue(patch))
                    }
                  }
                }
              }
              // The backend ACK owns the write even if the captured view retired while it was pending.
              return undefined
            })
            return result === false ? false : undefined
          } catch (error) {
            if (error instanceof Error && (error.message === 'RESOURCE_SCOPE_CHANGED' || error.message === 'EXIT_IN_PROGRESS')) {
              return false
            }
            throw error
          }
        },
        onDelete: async (id: string): Promise<void | false> => {
          const menuTarget = menuRemoveTargets.get(id) ?? null
          const scope = menuTarget?.scope ?? captureBatchSaveScope()
          if (!isBatchSaveScopeCurrent(scope)) return false
          if (menuTarget && (menuTarget.id !== id || !isResourceMenuMutationTargetCurrent(menuTarget))) return false

          if (menuTarget?.cacheOnly) {
            const saver = getCacheOnlyResourceSaver(menuTarget)
            try {
              const deleted = await enqueueResourceViewWrite(scope, async currentScope => {
                if (!isBatchSaveScopeCurrent(currentScope) || !isResourceMenuMutationTargetCurrent(menuTarget)) {
                  return { deleted: false, projected: false }
                }
                await saver.deleteSavedResource(menuTarget.id, menuTarget.rawType)
                if (!isBatchSaveScopeCurrent(currentScope) || !isResourceMenuMutationTargetCurrent(menuTarget)) {
                  return { deleted: true, projected: false }
                }
                removeCachedResourceReference(menuTarget)
                await folderTree.loadChildren(menuTarget.cacheFolderId!, cacheOnlyPageIdForTarget(menuTarget))
                return { deleted: true, projected: true }
              })
              return deleted.deleted ? undefined : false
            } catch (error) {
              if (error instanceof Error && error.message === 'RESOURCE_SCOPE_CHANGED') return false
              throw error
            }
          }

          const index = menuTarget
            ? scope.items.findIndex((candidate) => sameResourceObjectReference(candidate, menuTarget.resource))
            : scope.items.findIndex((candidate: any) => String(candidate.id?.value ?? candidate.id ?? '') === id)
          if (index < 0) return false
          const item = scope.items[index]
          if (menuTarget && !isResourceMenuMutationTargetCurrent(menuTarget)) return false
          if (isFolderWindow.value) {
            const itemType = menuTarget?.rawType ?? BaseResources.extractPrimitiveValue(item.resourceType?.value ?? item.resourceType)
            try {
              const deleted = await enqueueResourceViewWrite(scope, async currentScope => {
                if (!isBatchSaveScopeCurrent(currentScope) ||
                    !currentScope.items.some((candidate) => sameResourceObjectReference(candidate, item)) ||
                    (menuTarget && !isResourceMenuMutationTargetCurrent(menuTarget))) return false
                await scopedSaver.deleteSavedResource(id, String(itemType ?? ''))
                if (!isBatchSaveScopeCurrent(currentScope) ||
                    (menuTarget && !isResourceMenuMutationTargetCurrent(menuTarget))) {
                  return { deleted: true, projected: false }
                }
                const currentIndex = currentScope.items.findIndex((candidate) => sameResourceObjectReference(candidate, item))
                if (currentIndex >= 0) currentScope.items.splice(currentIndex, 1)
                return { deleted: true, projected: true }
              })
              if (deleted === false) return false
              return deleted.deleted ? undefined : false
            } catch (error) {
              if (error instanceof Error && error.message === 'RESOURCE_SCOPE_CHANGED') return false
              throw error
            }
          }
          scope.items.splice(index, 1)
          await saveData()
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

    watch(resourcePage.showEditDialog, (visible) => {
      if (visible) return
      menuEditTarget.value = null
      menuEditResourceClass.value = ResourceClass
    }, { flush: 'sync' })
    watch(() => resourcePage.selectedItem.value, () => {
      const operation = resourceOpenWithDialogOperation.value
      if (operation?.episodeVideo && !isResourceOpenWithActionCurrent(operation)) closeResourceOpenWithDialog()
    }, { flush: 'sync' })

    // Empty folder copy describes this scope, not its populated parent library.
    const scopedEmptyStateConfig = computed(() => emptyStateKind.value === 'folder'
      ? { ...resourcePage.emptyStateConfig, emptyTitle: t('common.folders.tree.empty'), emptyDescription: '' }
      : resourcePage.emptyStateConfig)

    // 获取文件存在性状态（辅助函数）
    const getFileExists = (item: any): boolean => {
      if (item.fileExists && typeof item.fileExists === 'object' && 'value' in item.fileExists) {
        return item.fileExists.value !== false
      }
      return item.fileExists !== false
    }

    // Round 23D：卡片只显示资源对象已有的格式元信息；不从路径或未知文件状态推断。
    const getResourceLibraryCardMeta = (item: BaseResources): string | null => {
      for (const field of ['format', 'fileType', 'mimeType', 'extension']) {
        const value = BaseResources.extractPrimitiveValue(Reflect.get(item, field))
        if (typeof value === 'string' && value.trim() !== '') return value
      }
      return null
    }

    const availabilityRevisions = new WeakMap<object, number>()
    function markAvailabilityChanged(item: object) {
      const key = toRaw(item)
      availabilityRevisions.set(key, (availabilityRevisions.get(key) ?? 0) + 1)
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

    const archiveMenuKeys = new Set(['compress', 'compress-to', 'compress-here', 'extract', 'extract-here'])
    const archiveMenuItemsWithoutActions = (entries: any[]): any[] => entries.flatMap((entry) => {
      if (!entry || typeof entry !== 'object' || typeof entry.key !== 'string') return [entry]
      if (archiveMenuKeys.has(entry.key)) return []
      if (!Array.isArray(entry.children)) return [entry]
      return [{ ...entry, children: archiveMenuItemsWithoutActions(entry.children) }]
    })

    const archiveBindingSnapshot = (resource: any): string | null => {
      const binding = BaseResources.extractPrimitiveValue(
        resource?.storageBinding?.value ?? resource?.storageBinding,
      )
      try {
        return JSON.stringify(binding ?? null) ?? 'null'
      } catch {
        return null
      }
    }

    const prepareArchiveContextMenuItems = (resource: unknown, entries: any[]): any[] | null => {
      const withoutArchive = archiveMenuItemsWithoutActions(entries)
      const target = captureResourceMenuMutationTarget(resource)
      if (!target || !isResourceMenuMutationTargetCurrent(target)) return null

      const item = resource as BaseResources
      const rawType = BaseResources.extractPrimitiveValue(item.resourceType?.value ?? item.resourceType)
      const typeKey = typeof rawType === 'string' ? rawType.trim().toLowerCase() : ''
      const blockedTypes = new Set(['website', 'mediagroup', 'media-group', 'resourcefolderdata', 'resource-folder'])
      const sourcePath = getResourceFilePath(item)
      const bindingSnapshot = archiveBindingSnapshot(item)
      if (!typeKey || blockedTypes.has(typeKey) || !sourcePath || !isValidArchiveSourcePath(sourcePath) || !bindingSnapshot) {
        return withoutArchive
      }

      const isCurrent = () => !pageWrites.isPreparing() &&
        isResourceMenuMutationTargetCurrent(target) &&
        getResourceFilePath(item) === sourcePath && archiveBindingSnapshot(item) === bindingSnapshot
      if (!isCurrent()) return null

      const projected = [...withoutArchive, {
        key: 'compress',
        icon: 'icon:archive',
        label: '压缩文件',
        children: [
          { key: 'compress-to', icon: 'icon:archive', label: '压缩到指定目录…' },
          { key: 'compress-here', icon: 'icon:archive', label: '压缩到所在目录' },
        ],
      }]
      if (isBasicExtractArchiveFile(sourcePath)) {
        projected.push({
          key: 'extract',
          icon: 'icon:other',
          label: '解压文件',
          children: [
            { key: 'extract', icon: 'icon:other', label: '解压到指定目录…' },
            { key: 'extract-here', icon: 'icon:other', label: '解压到同名文件夹' },
          ],
        })
      }
      return projected
    }

    const archiveActions = useArchive({
      isElectronEnvironment,
      trackOperation: (operation: Promise<ArchiveOperationResult>) => pageWrites.track(operation),
    })

    const executeArchiveMenuAction = async (
      key: 'compress-to' | 'compress-here' | 'extract' | 'extract-here',
      resource: BaseResources,
    ): Promise<void> => {
      if (!isElectronEnvironment.value || pageWrites.isPreparing()) return
      const target = captureResourceMenuMutationTarget(resource)
      if (!target || !isResourceMenuMutationTargetCurrent(target)) return

      const rawType = BaseResources.extractPrimitiveValue(resource.resourceType?.value ?? resource.resourceType)
      const typeKey = typeof rawType === 'string' ? rawType.trim().toLowerCase() : ''
      const blockedTypes = new Set(['website', 'mediagroup', 'media-group', 'resourcefolderdata', 'resource-folder'])
      const sourcePath = getResourceFilePath(resource)
      const binding = BaseResources.extractPrimitiveValue(
        (resource as any).storageBinding?.value ?? (resource as any).storageBinding,
      )
      const bindingSnapshot = archiveBindingSnapshot(resource)
      if (!typeKey || blockedTypes.has(typeKey) || !sourcePath || !isValidArchiveSourcePath(sourcePath) || !bindingSnapshot) {
        notify.toast('warning', '归档操作未执行', '该资源没有可用的本地文件或文件夹路径')
        return
      }
      if ((key === 'extract' || key === 'extract-here') && !isBasicExtractArchiveFile(sourcePath)) {
        notify.toast('warning', '无法解压', '仅支持 ZIP、CBZ 和 7Z 压缩包。')
        return
      }

      const displayName = BaseResources.extractPrimitiveValue(resource.name?.value ?? resource.name)
      const isCurrent = () => !pageWrites.isPreparing() &&
        isResourceMenuMutationTargetCurrent(target) &&
        getResourceFilePath(resource) === sourcePath &&
        archiveBindingSnapshot(resource) === bindingSnapshot
      if (!isCurrent()) return

      const guardedResource = {
        id: target.id,
        name: typeof displayName === 'string' ? displayName : '',
        resourceType: rawType,
        resourcePath: sourcePath,
        storageBinding: binding,
      }

      try {
        await executeGuardedResourceAction(guardedResource, typeKey, async (resolvedPath) => {
          if (!isCurrent()) return
          if (!isValidArchiveSourcePath(resolvedPath)) {
            notify.toast('error', '归档操作未执行', '存储位置没有解析为可用的本地路径')
            return
          }
          const diskName = resolvedPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || ''
          const archiveItem: ArchiveItem = {
            name: typeof displayName === 'string' && displayName ? displayName : diskName,
            path: resolvedPath,
            isArchive: isBasicExtractArchiveFile(resolvedPath),
            isCurrent,
          }
          if (key === 'compress-to') await archiveActions.compressFile(archiveItem)
          else if (key === 'compress-here') await archiveActions.compressFileToCurrentDir(archiveItem)
          else if (key === 'extract') await archiveActions.extractArchive(archiveItem)
          else await archiveActions.extractArchiveToCurrentDir(archiveItem)
        })
      } catch (error: unknown) {
        if (!isCurrent()) return
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
          ? error.code
          : ''
        if (code === 'CANCELLED' || code === 'RESOURCE_SCOPE_CHANGED') return
        const message = error instanceof Error ? error.message : '无法确认资源的本地存储位置'
        notify.toast('error', key.startsWith('compress') ? '压缩失败' : '解压失败', message)
      }
    }

    const openResourceScreenshotFolder = async (item: BaseResources) => {
      const id = BaseResources.extractPrimitiveValue(item?.id)
      const name = String(BaseResources.extractPrimitiveValue(item?.name) ?? '')
      if (id === null || id === undefined || String(id).length === 0) {
        notify.toast('error', '打开失败', '游戏ID不存在，无法打开截图文件夹')
        return
      }
      const api = isElectronEnvironment.value ? window.electronAPI : undefined
      if (!api?.openFolder) {
        notify.toast('error', '打开失败', '当前环境不支持')
        return
      }
      const target = captureResourceMenuMutationTarget(item)
      const isCurrent = () => !!target && isResourceMenuMutationTargetCurrent(target) && !pageWrites.isPreparing()
      if (!isCurrent()) return
      try {
        const directory = await getGameScreenshotFolderPath(String(id), name, true)
        if (!isCurrent()) return
        if (api.ensureDirectory) {
          const ensured = await api.ensureDirectory(directory)
          if (!isCurrent()) return
          if (ensured?.success !== true) throw new Error(ensured?.error || '无法创建截图目录')
        }
        const opened = await api.openFolder(directory)
        if (!isCurrent()) return
        if (opened?.success !== true) throw new Error(opened?.error || '未知错误')
        notify.toast('success', '已打开', `已打开 ${name} 的截图文件夹`)
      } catch (error: unknown) {
        if (isCurrent()) notify.toast('error', '打开失败', error instanceof Error ? error.message : String(error))
      }
    }

    /**
     * 详情面板 / 右键菜单 共用操作：根据 actionKey 执行对应逻辑，便于复用。
     */
    const handleDetailActionImpl = (actionKey: string, item: any) => {
      switch (actionKey) {
        case 'open':
        case 'play':
        case 'read':
        case 'read-v2':
        case 'visit':
        case 'launch':
          if (actionKey === 'read-v2') return handleResourceAction(item, { handlerName: 'openEpubReaderV2' })
          return handleResourceAction(item)
        case 'launchWithLocale':
          return handleResourceAction(item, { handlerName: 'launchWithLocale' })
        case 'terminate':
          if (isGameSessionTerminationForbidden(item)) {
            notifyGameSessionTerminationForbidden()
            break
          }
          showTerminateConfirmDialog.value = true
          resourceToTerminate.value = item
          break
        case 'folder':
          return executeResourceFolderAction(
            item, notify, isElectronEnvironment.value, window.electronAPI, getResourceFilePath
          )
        case 'edit':
          if (!detailPanel.isOpen.value || !sameResourceObjectReference(detailPanel.selectedItem.value, item)) return
          return openResourceEdit(item, { keepDetail: true })
        case 'remove':
        case 'delete':
          if ((resourcePage as any).deleteItem) {
            return (resourcePage as any).deleteItem(item)
          }
          break
        case 'screenshot-folder':
          return openResourceScreenshotFolder(item)
        default:
          break
      }
    }

    const confirmScraperUpdate = async (match: any) => {
      const item = scraperCurrentItem.value
      const target = scraperContextTarget.value
      const intent = scraperIntentSequence
      const isCurrentMatch = () => !!match && typeof match === 'object' && scraperMatches.value.some(
        candidate => candidate === match || toRaw(candidate) === toRaw(match),
      )
      const isCurrentDialog = () => intent === scraperIntentSequence && showScraperDialog.value &&
        scraperCurrentItem.value === item && scraperContextTarget.value === target &&
        !!item && !!target && target.resource === item && isCurrentMatch() &&
        isResourceMenuMutationTargetCurrent(target)
      if (!item || !target || target.resource !== item || !isCurrentMatch() ||
          !isResourceMenuMutationTargetCurrent(target)) return
      if (scraperApplyOperation?.intent === intent && scraperApplyOperation.target === target &&
          (scraperApplyOperation.match === match ||
            (scraperApplyOperation.match !== null && typeof scraperApplyOperation.match === 'object' &&
              toRaw(scraperApplyOperation.match) === toRaw(match)))) return scraperApplyOperation.promise
      if (!window.electronAPI?.scraperDbApply || !isElectronEnvironment.value) {
        if (isCurrentDialog()) {
          notify.toast('error', '刮削', '当前环境不支持刮削功能')
          closeScraperDialog(intent)
        }
        return
      }
      const scraperTable = scraperTableForResource(item)
      const mainId = BaseResources.extractPrimitiveValue(item.id?.value ?? item.id)
      const jsonData = match?.jsonData
      let scraped: unknown = jsonData
      if (typeof jsonData === 'string') {
        try { scraped = JSON.parse(jsonData) } catch { scraped = null }
      }
      if (mainId === null || mainId === undefined || String(mainId).trim() === '' || !scraperTable ||
          scraped === null || typeof scraped !== 'object' || Array.isArray(scraped)) {
        if (isCurrentDialog()) {
          notify.toast('error', '刮削', '参数不完整')
          closeScraperDialog(intent)
        }
        return
      }
      const parsedScraperData = scraped as Record<string, unknown>
      const fillUpdates = scraperFillUpdates(item, parsedScraperData)
      const fillCandidate = buildResourceModelCandidate(item, fillUpdates)
      const fillCandidateData = fillCandidate.getSaveData() as Record<string, unknown>
      const fillPatches = buildResourceModelFieldPatch(item, fillCandidate, fillCandidateData)
      const fillableFields = Object.keys(fillUpdates).filter(key => resourceModelPatchForField(item, fillPatches, key))
      const fillPatchByField = new Map(fillableFields.map(key => [key, resourceModelPatchForField(item, fillPatches, key)!]))
      let backendInput: string
      if (typeof jsonData === 'string') {
        backendInput = jsonData
      } else {
        try {
          const serialized = JSON.stringify(parsedScraperData)
          if (typeof serialized !== 'string') throw new Error('SCRAPER_DATA_NOT_SERIALIZABLE')
          backendInput = serialized
        } catch {
          if (isCurrentDialog()) {
            notify.toast('error', '刮削', '刮削数据无法安全传递')
            closeScraperDialog(intent)
          }
          return
        }
      }

      const operation = (async () => {
        const result = await enqueueResourceViewWrite(target.scope, async currentScope => {
          if (!isBatchSaveScopeCurrent(currentScope) || !isResourceMenuMutationTargetCurrent(target)) {
            return { kind: 'stale' as const }
          }
          const applied = await window.electronAPI!.scraperDbApply!(scraperTable, mainId, backendInput)
          if (!applied?.ok) return { kind: 'failed' as const, message: applied?.message || '更新失败' }
          if (!isBatchSaveScopeCurrent(currentScope) || !isResourceMenuMutationTargetCurrent(target)) {
            return { kind: 'committed-stale' as const }
          }

          let projectionIncomplete = false
          let committedFieldNames: string[] = []
          try {
            const committedData = applied.committedData
            const actualFields = Array.isArray(applied.filledFields)
              ? [...new Set(applied.filledFields.filter((key): key is string =>
                typeof key === 'string' && !scraperExcludedFields.has(key),
              ))]
              : null
            if (!committedData || typeof committedData !== 'object' || Array.isArray(committedData) || !actualFields) {
              projectionIncomplete = fillableFields.length > 0
            } else {
              const committedUpdates: Record<string, unknown> = {}
              for (const key of actualFields) {
                if (!fillableFields.includes(key) || !Object.prototype.hasOwnProperty.call(committedData, key)) {
                  projectionIncomplete = true
                  continue
                }
                const value = committedData[key]
                if (isScraperEmptyValue(value)) {
                  projectionIncomplete = true
                  continue
                }
                committedUpdates[key] = value
              }
              committedFieldNames = Object.keys(committedUpdates)
              const committedCandidate = buildResourceModelCandidate(item, committedUpdates)
              const committedCandidateData = committedCandidate.getSaveData() as Record<string, unknown>
              const committedPatches = buildResourceModelFieldPatch(item, committedCandidate, committedCandidateData)
              const guardedPatches = committedFieldNames.flatMap(key => {
                const beforePatch = fillPatchByField.get(key)
                const afterPatch = resourceModelPatchForField(item, committedPatches, key)
                if (!beforePatch || !afterPatch) {
                  projectionIncomplete = true
                  return []
                }
                return [{ ...afterPatch, before: beforePatch.before, shape: beforePatch.shape }]
              })
              if (committedFieldNames.length !== guardedPatches.length) projectionIncomplete = true
              if (!isBatchSaveScopeCurrent(currentScope) || !isResourceMenuMutationTargetCurrent(target)) {
                return { kind: 'committed-stale' as const }
              }
              const projection = projectResourceMenuCandidateFields(
                target,
                committedCandidateData,
                guardedPatches,
                committedFieldNames,
              )
              if (projection.skipped > 0 || projection.projected !== committedFieldNames.length) {
                projectionIncomplete = true
              }
            }
          } catch (error) {
            projectionIncomplete = true
            console.error('[GenericResourceView] 刮削数据已提交，但界面字段同步失败:', error)
          }

          if (!isBatchSaveScopeCurrent(currentScope) || !isResourceMenuMutationTargetCurrent(target)) {
            return { kind: 'committed-stale' as const }
          }
          if (isCurrentDialog()) {
            closeScraperDialog(intent)
            if (projectionIncomplete) {
              notify.toast('warning', '刮削已写入', '刮削数据已保存，当前界面未能完整同步')
            } else {
              notify.toast('success', '刮削', '补全成功')
            }
          }
          if (target.cacheOnly && target.cacheFolderId) {
            try {
              await folderTree.loadChildren(target.cacheFolderId, cacheOnlyPageIdForTarget(target))
            } catch (error) {
              console.warn('[GenericResourceView] 刮削数据已提交，但文件夹子资源刷新失败:', error)
            }
          }
          return { kind: 'committed' as const }
        })
        if (result.kind === 'failed' && isCurrentDialog()) {
          notify.toast('error', '刮削', result.message)
          closeScraperDialog(intent)
        }
      })()

      const pending = { intent, target, match, promise: operation }
      scraperApplyOperation = pending
      try {
        await operation
      } catch (error: any) {
        if (isCurrentDialog()) {
          notify.toast('error', '刮削', error?.message || '更新失败')
          closeScraperDialog(intent)
        }
      } finally {
        if (scraperApplyOperation === pending) scraperApplyOperation = null
      }
    }
    const closeScraperDialog = (expectedIntent?: number) => {
      if (expectedIntent !== undefined && expectedIntent !== scraperIntentSequence) return
      scraperIntentSequence += 1
      showScraperDialog.value = false
      scraperMatches.value = []
      scraperCurrentItem.value = null
      scraperContextTarget.value = null
    }

    const openResourceEdit = (item: unknown, { keepDetail = false } = {}) => {
      if (menuEditTarget.value || resourcePage.showEditDialog.value) {
        notify.toast('warning', '编辑信息', '已有资源编辑正在进行')
        return
      }
      const target = captureResourceMenuMutationTarget(item)
      if (!target) {
        notify.toast('warning', '编辑信息', '资源已变化，请重新选择后重试')
        return
      }
      menuEditTarget.value = target
      menuEditResourceClass.value = target.resourceClass
      resourcePage.showEdit(target.resource, { keepDetail })
      if (!resourcePage.showEditDialog.value) {
        menuEditTarget.value = null
        menuEditResourceClass.value = ResourceClass
      }
    }

    const removeContextMenuResource = async (item: BaseResources): Promise<void> => {
      const target = captureResourceMenuMutationTarget(item)
      if (!target) {
        notify.toast(
          'warning',
          String(i18n.global.t('common.resourceTrash.removeRecord')),
          String(i18n.global.t('common.resourceTrash.resourceChanged')),
        )
        return
      }
      if (menuRemoveTargets.has(target.id)) {
        notify.toast(
          'warning',
          String(i18n.global.t('common.resourceTrash.removeRecord')),
          String(i18n.global.t('common.resourceTrash.removeAlreadyPending')),
        )
        return
      }
      menuRemoveTargets.set(target.id, target)
      try {
        await handleDetailActionImpl('remove', item)
      } finally {
        if (menuRemoveTargets.get(target.id) === target) menuRemoveTargets.delete(target.id)
      }
    }

    const resourceTrashFailureMessageKey = (code: unknown): string => {
      switch (code) {
        case 'DIRECTORY_TARGET':
        case 'DIRECTORY_REQUIRED':
        case 'DIRECTORY_UNSUPPORTED':
        case 'BINDING_KIND_MISMATCH':
          return 'directoryTarget'
        case 'DIRECTORY_SCAN_LIMIT':
        case 'DIRECTORY_INSPECTION_FAILED':
        case 'DIRECTORY_SCAN_FAILED':
          return 'directoryScanLimit'
        case 'VOLUME_UNAVAILABLE':
        case 'VOLUME_NOT_UNIQUE':
        case 'VOLUME_MISMATCH':
        case 'VOLUME_UNRELIABLE':
        case 'VOLUME_ENUMERATION_FAILED':
          return 'volumeUnavailable'
        case 'TOKEN_EXPIRED':
        case 'TOKEN_INVALID':
        case 'TOKEN_OWNER_MISMATCH':
        case 'PREVIEW_STALE':
          return 'previewStale'
        case 'RESOURCE_NOT_FOUND':
        case 'RESOURCE_TYPE_MISMATCH':
        case 'RESOURCE_ID_MISMATCH':
        case 'RESOURCE_RECORD_INVALID':
          return 'resourceChanged'
        case 'RESOURCE_PATH_MISSING':
        case 'INVALID_BINDING':
        case 'PATH_RESOLUTION_FAILED':
        case 'FILE_MISSING':
        case 'LOCAL_FILE_REQUIRED':
        case 'PATH_INVALID':
        case 'VOLUME_ROOT':
        case 'FILE_INSPECTION_FAILED':
          return 'localFileUnavailable'
        case 'PROTECTED_PATH':
        case 'PROTECTED_PATHS_UNAVAILABLE':
          return 'protectedTarget'
        case 'UNSUPPORTED_PLATFORM':
        case 'UNSUPPORTED':
          return 'unsupported'
        case 'TRASH_FAILED':
          return 'trashFailed'
        case 'SERVICE_UNAVAILABLE':
          return 'serviceUnavailable'
        default:
          return 'genericFailure'
      }
    }

    const showResourceTrashFailure = (code: unknown): void => {
      notify.toast(
        'error',
        String(i18n.global.t('common.resourceTrash.failureTitle')),
        String(i18n.global.t(`common.resourceTrash.errors.${resourceTrashFailureMessageKey(code)}`)),
      )
    }

    const resourceTrashDirectoryTypes = new Set(['manga', 'videoFolder', 'audioFolder'])

    const resourceTrashTargetExpectsDirectory = (target: ResourceMenuMutationTarget): boolean => {
      const binding = BaseResources.extractPrimitiveValue(
        (target.resource as any).storageBinding?.value ?? (target.resource as any).storageBinding,
      )
      const sourcePath = BaseResources.extractPrimitiveValue((target.resource as any).resourcePath)
      const canonicalType = normalizeMediaResourceIdentity(target.rawType)
      return (binding !== null && typeof binding === 'object' && binding.entryKind === 'directory') ||
        (typeof sourcePath === 'string' && /[\\/]$/.test(sourcePath)) ||
        canonicalType === 'videoFolder' || canonicalType === 'audioFolder'
    }

    const isWindowsLocalFileCandidate = (target: ResourceMenuMutationTarget): boolean => {
      const typeKey = target.rawType.trim().toLowerCase()
      const canonicalType = normalizeMediaResourceIdentity(target.rawType)
      const supportsDirectoryTarget = canonicalType !== null && resourceTrashDirectoryTypes.has(canonicalType)
      if (!typeKey || (typeKey.includes('folder') && !supportsDirectoryTarget) || typeKey.includes('group') ||
          isRemoteWebsiteResource(target.resource)) return false
      const binding = BaseResources.extractPrimitiveValue(
        (target.resource as any).storageBinding?.value ?? (target.resource as any).storageBinding,
      )
      const sourcePath = BaseResources.extractPrimitiveValue((target.resource as any).resourcePath)
      if (typeof sourcePath !== 'string' || !/^[a-z]:[\\/]/i.test(sourcePath)) return false
      const nonTrailingPath = sourcePath.replace(/[\\/]+$/, '')
      if (nonTrailingPath.length <= 2) return false
      const hasTrailingSeparator = /[\\/]$/.test(sourcePath)
      const hasDirectoryBinding = binding !== null && typeof binding === 'object' && binding.entryKind === 'directory'
      const isVideoOrAudioFolder = canonicalType === 'videoFolder' || canonicalType === 'audioFolder'
      if ((hasDirectoryBinding || hasTrailingSeparator) && !supportsDirectoryTarget) return false
      if (binding !== null && typeof binding === 'object' && binding.entryKind === 'file' && hasTrailingSeparator) return false
      if (isVideoOrAudioFolder && binding !== null && typeof binding === 'object' && binding.entryKind === 'file') return false
      if (target.canonicalType === 'website') {
        if (hasDirectoryBinding || hasTrailingSeparator) return false
        const extension = sourcePath.slice(sourcePath.lastIndexOf('.')).toLowerCase()
        return Website.acceptedExtensions.includes(extension)
      }
      return true
    }

    const resourceTrashApi = () => {
      const api = (window as any).electronAPI
      if (!isElectronEnvironment.value || typeof api?.resourceTrashPreview !== 'function' ||
          typeof api?.resourceTrashCommit !== 'function') return null
      return api as {
        resourceTrashPreview: (input: { resourceRef: { resourceType: string; resourceId: string } }) => Promise<any>
        resourceTrashCommit: (input: { previewToken: string }) => Promise<any>
      }
    }

    const prepareResourceTrashContextMenuItems = (resource: unknown, entries: any[]): any[] => {
      const projected = [...entries]
      const projectRecordLabels = (items: any[]): void => {
        for (const entry of items) {
          if (!entry || typeof entry !== 'object') continue
          if (entry.key === 'remove' || entry.key === 'delete') {
            entry.label = String(i18n.global.t('common.resourceTrash.removeRecord'))
          }
          if (Array.isArray(entry.children)) projectRecordLabels(entry.children)
        }
      }
      projectRecordLabels(projected)
      const target = captureResourceMenuMutationTarget(resource)
      if (!target || !isResourceMenuMutationTargetCurrent(target) ||
          !isWindowsLocalFileCandidate(target) || !resourceTrashApi()) return projected

      const item = {
        key: 'resource-trash',
        icon: 'icon:trash',
        label: String(i18n.global.t('common.resourceTrash.moveToRecycleBin')),
      }
      const removeIndex = projected.findIndex((entry) => entry?.key === 'remove' || entry?.key === 'delete')
      projected.splice(removeIndex >= 0 ? removeIndex + 1 : projected.length, 0, item)
      return projected
    }

    const moveResourceToRecycleBin = async (resource: BaseResources): Promise<void> => {
      const target = captureResourceMenuMutationTarget(resource)
      const isCurrent = () => !!target && isResourceMenuMutationTargetCurrent(target)
      if (!target || !isCurrent() || !isWindowsLocalFileCandidate(target)) return

      const api = resourceTrashApi()
      if (!api) {
        if (isCurrent()) showResourceTrashFailure('SERVICE_UNAVAILABLE')
        return
      }

      let preview: any
      try {
        if (!isCurrent()) return
        preview = await api.resourceTrashPreview({
          resourceRef: { resourceType: target.rawType, resourceId: target.id },
        })
      } catch {
        if (isCurrent()) showResourceTrashFailure('OPERATION_FAILED')
        return
      }
      if (!isCurrent()) return
      if (!preview?.ok) {
        showResourceTrashFailure(preview?.code)
        return
      }
      const isDirectoryPreview = preview.targetKind === 'directory'
      const directoryCandidate = resourceTrashDirectoryTypes.has(target.canonicalType)
      if (typeof preview.previewToken !== 'string' || !preview.previewToken ||
          typeof preview.targetPath !== 'string' || !preview.volume ||
          typeof preview.volume.driveLetter !== 'string' || typeof preview.volume.fileSystem !== 'string' ||
          preview.count !== 1 || !Number.isSafeInteger(preview.sizeBytes) || preview.sizeBytes < 0 ||
          (preview.targetKind !== undefined && preview.targetKind !== 'file' && preview.targetKind !== 'directory') ||
          (isDirectoryPreview && (!directoryCandidate || !Number.isSafeInteger(preview.fileCount) || preview.fileCount < 0)) ||
          (resourceTrashTargetExpectsDirectory(target) && !isDirectoryPreview)) {
        showResourceTrashFailure('OPERATION_FAILED')
        return
      }

      const volumeLabel = typeof preview.volume.label === 'string' && preview.volume.label.trim()
        ? preview.volume.label
        : String(i18n.global.t('common.resourceTrash.unnamedVolume'))
      const volume = String(i18n.global.t('common.resourceTrash.volumeSummary', {
        driveLetter: preview.volume.driveLetter,
        label: volumeLabel,
        fileSystem: preview.volume.fileSystem,
      }))
      const resourceName = BaseResources.extractPrimitiveValue(target.resource.name)
      let confirmed = false
      try {
        confirmed = await confirmService.confirm(
          String(i18n.global.t(isDirectoryPreview
            ? 'common.resourceTrash.directoryConfirmMessage'
            : 'common.resourceTrash.confirmMessage', {
            name: typeof resourceName === 'string' && resourceName ? resourceName : target.id,
            path: preview.targetPath,
            volume,
            count: preview.count,
            fileCount: preview.fileCount,
            sizeBytes: preview.sizeBytes,
          })),
          String(i18n.global.t(isDirectoryPreview
            ? 'common.resourceTrash.directoryConfirmTitle'
            : 'common.resourceTrash.confirmTitle')),
          true,
        )
      } catch {
        if (isCurrent()) showResourceTrashFailure('OPERATION_FAILED')
        return
      }
      if (!isCurrent() || !confirmed) return

      let result: any
      try {
        if (!isCurrent()) return
        result = await api.resourceTrashCommit({ previewToken: preview.previewToken })
      } catch {
        if (isCurrent()) showResourceTrashFailure('OPERATION_FAILED')
        return
      }
      if (!isCurrent()) return
      if (!result?.ok) {
        showResourceTrashFailure(result?.code)
        return
      }
      if ((isDirectoryPreview && (result.targetKind !== 'directory' ||
          !Number.isSafeInteger(result.fileCount) || result.fileCount < 0)) ||
          (!isDirectoryPreview && result.targetKind === 'directory')) {
        showResourceTrashFailure('OPERATION_FAILED')
        return
      }

      try {
        markAvailabilityChanged(target.resource)
        setFileExists(target.resource, false)
        filterComposable.extractAvailabilityFilters?.()
        const updateFilterData = (currentInstance?.proxy as any)?.updateFilterData
        if (typeof updateFilterData === 'function') updateFilterData.call(currentInstance?.proxy)
      } catch (error) {
        console.error('[GenericResourceView] Recycle Bin availability refresh failed:', error)
      }
      notify.toast(
        'success',
        String(i18n.global.t(isDirectoryPreview
          ? 'common.resourceTrash.directorySuccessTitle'
          : 'common.resourceTrash.successTitle')),
        String(i18n.global.t(isDirectoryPreview
          ? 'common.resourceTrash.directorySuccessBody'
          : 'common.resourceTrash.successBody')),
      )
    }

    contextMenuHandlers.launch = (item: any) => handleDetailActionImpl('launch', item)
    contextMenuHandlers.launchWithLocale = (item: any) => handleDetailActionImpl('launchWithLocale', item)
    contextMenuHandlers.folder = (item: any) => handleDetailActionImpl('folder', item)
    contextMenuHandlers['screenshot-folder'] = (item: any) => handleDetailActionImpl('screenshot-folder', item)
    contextMenuHandlers.terminate = (item: any) => handleDetailActionImpl('terminate', item)
    contextMenuHandlers['compress-to'] = (item: BaseResources) => executeArchiveMenuAction('compress-to', item)
    contextMenuHandlers['compress-here'] = (item: BaseResources) => executeArchiveMenuAction('compress-here', item)
    contextMenuHandlers.extract = (item: BaseResources) => executeArchiveMenuAction('extract', item)
    contextMenuHandlers['extract-here'] = (item: BaseResources) => executeArchiveMenuAction('extract-here', item)
    contextMenuHandlers.edit = (item: any) => openResourceEdit(item)
    contextMenuHandlers.remove = (item: any) => removeContextMenuResource(item)
    contextMenuHandlers.delete = (item: any) => removeContextMenuResource(item)
    contextMenuHandlers['resource-trash'] = (item: BaseResources) => moveResourceToRecycleBin(item)
    contextMenuHandlers.toggleFavorite = async (item: BaseResources) => {
      if (!isResourceLibraryPayloadCurrent(item)) return
      try {
        await handleToggleFavorite(item)
      } catch {
        // favoriteService already reports the single failure toast.
      }
    }
    contextMenuHandlers.play = (item) => handleResourceAction(item)
    contextMenuHandlers.open = (item) => handleResourceAction(item)
    contextMenuHandlers.read = (item) => handleResourceAction(item)
    contextMenuHandlers['read-v2'] = (item) => handleResourceAction(item, { handlerName: 'openEpubReaderV2' })
    contextMenuHandlers.visit = (item) => handleResourceAction(item)
    contextMenuHandlers['refresh-favicon'] = (item: unknown) => handleRefreshWebsiteFavicon(item)
    contextMenuHandlers.addToPlaylist = (item) => {
      const id = BaseResources.extractPrimitiveValue(item.id)
      const filePath = getResourceFilePath(item)
      if (!id || !filePath) return
      window.dispatchEvent(new CustomEvent('global-add-to-playlist', {
        detail: {
          id,
          name: BaseResources.extractPrimitiveValue(item.name) || '',
          filePath,
          resourcePath: filePath,
          storageBinding: BaseResources.extractPrimitiveValue(item.storageBinding) || null,
          artist: BaseResources.extractPrimitiveValue(item.artist) || '',
          duration: BaseResources.extractPrimitiveValue(item.duration) || 0,
          coverPath: BaseResources.extractPrimitiveValue(item.coverPath) || '',
        },
      }))
    }

    // 事件桥只回调当前 GRV 的 Options API 方法；它不读取/创建第二套菜单状态。
    const handleResourceLibraryContextMenu = (event: MouseEvent, resource: BaseResources): void => {
      const proxy = currentInstance?.proxy
      const handler = proxy?.handleContextMenu
      if (typeof handler === 'function') handler(event, resource)
    }
    const handleResourceLibraryFolderContextMenu = (payload: FolderContextMenuPayload): void => {
      const proxy = currentInstance?.proxy
      const handler = proxy?.handleFolderCardContextMenu
      if (typeof handler === 'function') handler(payload)
    }
    function isResourceLibraryPayloadCurrent(resource: BaseResources): boolean {
      const descriptor = registeredResourceInstanceDescriptor(resource)
      const rawId = BaseResources.extractPrimitiveValue(resource.id)
      if (!descriptor || (typeof rawId !== 'string' && typeof rawId !== 'number') || !String(rawId).trim()) return false
      const resourceId = String(rawId).trim()
      const replacedRootInstance = items.value.find((candidate) => {
        if (!(candidate instanceof BaseResources) || sameResourceObjectReference(candidate, resource)) return false
        const candidateId = BaseResources.extractPrimitiveValue(candidate.id)
        const candidateType = BaseResources.extractPrimitiveValue(candidate.resourceType)
        return String(candidateId ?? '').trim() === resourceId &&
          normalizeMediaResourceIdentity(typeof candidateType === 'string' ? candidateType : null) === descriptor.canonicalType
      })
      if (replacedRootInstance) return false
      if (items.value.some((candidate) => sameResourceObjectReference(candidate, resource))) return true
      return folderTreeResourceSources(resource).length > 0
    }

    watch(
      () => {
        const operation = gameProcessBindingDialogOperation.value
        if (!operation) return null
        return {
          scopeCurrent: isBatchSaveScopeCurrent(operation.scope),
          resourceCurrent: operation.isCurrent(),
          pendingSessionId: gameRunningStore.getPendingGameSession(operation.resourceRef)?.sessionId ?? null,
        }
      },
      (state) => {
        const operation = gameProcessBindingDialogOperation.value
        if (!operation || !state) return
        if (!state.scopeCurrent || !state.resourceCurrent) {
          showGameProcessBindingDialog.value = false
          gameProcessBindingDialogOperation.value = null
          return
        }
        if (state.pendingSessionId !== operation.sessionId) showGameProcessBindingDialog.value = false
      },
      { flush: 'sync' },
    )

    const executableMenuActionSnapshots = new WeakMap<object, ExecutableMenuActionSnapshot>()
    const reportExecutableMenuStateChanged = (snapshot: ExecutableMenuActionSnapshot): void => {
      if (snapshot.stateChangeNotified) return
      snapshot.stateChangeNotified = true
      notify.toast(
        'warning',
        String(i18n.global.t('common.executableMenu.stateChangedTitle')),
        String(i18n.global.t('common.executableMenu.stateChangedBody')),
      )
    }
    const isExecutableMenuActionTargetCurrent = (
      snapshot: ExecutableMenuActionSnapshot,
      resource: unknown,
    ): boolean => {
      const target = snapshot.target
      if (!target || !sameResourceObjectReference(resource, target.resource) ||
          !isResourceMenuMutationTargetCurrent(target)) return false
      return true
    }
    const isExecutableMenuActionRuntimeCurrent = (snapshot: ExecutableMenuActionSnapshot): boolean => {
      const target = snapshot.target
      if (!target) return false
      const resourceRef = getGameSessionResourceRef(target.resource)
      const runtime = snapshot.modernSessionApi
        ? (resourceRef ? gameRunningStore.getGameSessionRuntime(resourceRef) : undefined)
        : gameRunningStore.getRunningGame(target.id)
      const pending = snapshot.modernSessionApi && resourceRef
        ? gameRunningStore.getPendingGameSession(resourceRef)
        : undefined
      if (snapshot.wasPending) return pending?.sessionId === snapshot.pendingSessionId
      if (!snapshot.wasRunning) return runtime === undefined && pending === undefined
      return runtime !== undefined && snapshot.runtime !== null &&
        (snapshot.modernSessionApi
          ? runtime.sessionId === snapshot.runtime.sessionId && runtime.sessionSnapshot?.phase === 'running' &&
            !(snapshot.actionKey === 'terminate' && runtime.sessionSnapshot.canTerminate === false)
          : runtime.pid === snapshot.runtime.pid && runtime.startTime === snapshot.runtime.startTime)
    }
    const consumeExecutableMenuActionSnapshot = (menuItem: unknown): ExecutableMenuActionSnapshot | null => {
      if (menuItem === null || typeof menuItem !== 'object') return null
      const rawMenuItem = toRaw(menuItem)
      const snapshot = executableMenuActionSnapshots.get(rawMenuItem as object) ?? null
      if (snapshot) executableMenuActionSnapshots.delete(rawMenuItem as object)
      return snapshot
    }
    const prepareExecutableContextMenuItems = (
      resource: BaseResources,
      descriptor: RegisteredResourceDescriptor,
      items: any[],
    ): any[] => {
      if (descriptor.resourceClass?.actionConfig?.handlerName !== 'launchExecutable' ||
          (descriptor.pageType !== 'Game' && descriptor.pageType !== 'Software')) return items

      const target = captureResourceMenuMutationTarget(resource)
      const modernSessionApi = isModernGameSessionApiAvailable()
      const resourceRef = target ? getGameSessionResourceRef(target.resource) : null
      const pending = modernSessionApi && resourceRef
        ? gameRunningStore.getPendingGameSession(resourceRef)
        : undefined
      const runtime = target
        ? modernSessionApi
          ? (resourceRef ? gameRunningStore.getGameSessionRuntime(resourceRef) : undefined)
          : gameRunningStore.getRunningGame(target.id)
        : undefined
      const wasRunning = runtime !== undefined
      const wasPending = runtime === undefined && pending !== undefined
      const makeSnapshot = (actionKey: ExecutableMenuActionKey): ExecutableMenuActionSnapshot => ({
        target,
        actionKey,
        wasRunning,
        wasPending,
        modernSessionApi,
        pendingSessionId: wasPending ? (pending?.sessionId ?? null) : null,
        runtime: runtime ? {
          pid: runtime.pid,
          startTime: runtime.startTime,
          ...(runtime.sessionId ? { sessionId: runtime.sessionId } : {}),
        } : null,
        stateChangeNotified: false,
      })
      const projectedItems: any[] = []
      for (const item of items) {
        if (item?.key === 'launch') {
          if (wasRunning) {
            if (runtime?.sessionSnapshot?.canTerminate !== false) {
              const labelKey = descriptor.pageType === 'Game'
                ? 'common.executableMenu.forceStopGame'
                : 'common.executableMenu.forceStopSoftware'
              const terminateItem = {
                ...item,
                key: 'terminate',
                icon: 'icon:stop',
                label: String(i18n.global.t(labelKey)),
              }
              executableMenuActionSnapshots.set(toRaw(terminateItem) as object, makeSnapshot('terminate'))
              projectedItems.push(terminateItem)
            }
          } else if (wasPending && modernSessionApi) {
            const chooseProcessItem = {
              ...item,
              label: String(i18n.global.t('views.gameProcessBinding.entry')),
            }
            executableMenuActionSnapshots.set(toRaw(chooseProcessItem) as object, makeSnapshot('launch'))
            projectedItems.push(chooseProcessItem)
          } else {
            executableMenuActionSnapshots.set(toRaw(item) as object, makeSnapshot('launch'))
            projectedItems.push(item)
          }
          continue
        }
        if (item?.key === 'launchWithLocale') {
          if (!wasRunning && !wasPending) {
            executableMenuActionSnapshots.set(toRaw(item) as object, makeSnapshot('launchWithLocale'))
            projectedItems.push(item)
          }
          continue
        }
        if (wasRunning && item?.key === 'terminate') continue
        projectedItems.push(item)
      }
      return projectedItems
    }
    const isFolderLibraryPayloadCurrent = (folder: ResourceFolderData): boolean => {
      if (!folder.id.trim()) return false
      if (folderComposable.folders.value.some((current) => current === folder)) return true
      return Array.from(folderTree.childrenCache.value.values()).some((cache) =>
        cache.folders.some((current) => current === folder),
      )
    }
    const isResourceLibraryFolderIdCurrent = (folderId: string): boolean => {
      if (!folderId.trim()) return false
      if (folderComposable.folders.value.some((folder) => folder.id === folderId)) return true
      return Array.from(folderTree.childrenCache.value.values()).some((cache) =>
        cache.folders.some((folder) => folder.id === folderId),
      )
    }
    const prepareResourceOpenWithContextMenuItems = (
      resource: unknown,
      entries: any[],
      event: MouseEvent,
    ): any[] => {
      const kind = resourceOpenWithKind(resource)
      if (!kind || !(resource instanceof BaseResources)) return entries
      const target = captureResourceMenuMutationTarget(resource)
      if (!target || !isResourceMenuMutationTargetCurrent(target)) return entries
      const eventTarget = event.currentTarget instanceof HTMLElement
        ? event.currentTarget
        : event.target instanceof HTMLElement
          ? (event.target.closest('.media-card') as HTMLElement | null) ?? event.target
          : null
      const snapshot = captureResourceOpenWithAction(resource, undefined, null, eventTarget)
      if (!snapshot || !isResourceOpenWithActionCurrent(snapshot)) return entries
      if (entries.some(item => item?.key === 'open-with')) return entries

      const favoriteIndex = entries.findIndex(item => item?.key === 'toggleFavorite')
      const primaryIndex = entries.findIndex(item => ['visit', 'open', 'play'].includes(item?.key))
      const insertAt = favoriteIndex >= 0
        ? favoriteIndex + 1
        : primaryIndex >= 0 ? primaryIndex + 1 : entries.length
      const item = {
        key: 'open-with',
        icon: 'icon:window',
        label: String(i18n.global.t('settings.openWith.temporary.title')),
      }
      resourceOpenWithMenuSnapshots.set(toRaw(item) as object, snapshot)
      const projected = [...entries]
      projected.splice(insertAt, 0, item)
      return projected
    }

    const resourceLibraryActions = useResourceLibraryActions({
      handleResourceAction: (resource, options) => {
        const operation = resourceOpenWithDialogOperation.value
        if (options?.temporaryChoice != null) {
          if (!operation || !sameResourceObjectReference(resource, operation.resource) ||
              !isResourceOpenWithActionCurrent(operation)) {
            return Promise.resolve({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
          }
          return handleResourceActionWithSource(
            resource,
            options,
            operation.sourceCaptureCurrent ? {
              sourcePageId: operation.sourcePageId,
              scope: operation.scope,
              isCurrent: operation.sourceCaptureCurrent,
            } : undefined,
            undefined,
            operation,
          )
        }
        return handleResourceAction(resource, options)
      },
      handleContextMenu: handleResourceLibraryContextMenu,
      handleContextMenuClick: (payload) => handleContextMenuClickWrapper(payload),
      handleFolderCardContextMenu: handleResourceLibraryFolderContextMenu,
      handleFolderClick: (folder) => handleFolderClick(folder),
      handleFolderTreeOpenWindow: (folderId) => handleResourceFolderTreeOpenWindow(folderId),
      handleFolderTreeOpenTab: (folderId) => handleResourceFolderTreeOpenTab(folderId),
      showAddDialogHandler: () => resourcePage.showAddDialogHandler(),
      openAddFolderDialog: (parentId) => openAddFolderDialog(parentId),
      isResourceCurrent: isResourceLibraryPayloadCurrent,
      isFolderCurrent: isFolderLibraryPayloadCurrent,
      isFolderIdCurrent: isResourceLibraryFolderIdCurrent,
    })

    // Preserve the existing explicit system-default action as a one-time choice
    // through the same guarded K/viewer/statistics chain as every other video open.
    contextMenuHandlers['openWithDefault'] = (item: BaseResources) =>
      handleResourceActionWithSource(item, { temporaryChoice: { mode: 'system' } })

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

    // Reuse checks for records that point at the same path and storage binding.
    // Publish available batches during the scan, then rebuild the filters once.
    const checkFileExistenceGated = async (gen: number): Promise<void> => {
      if (!enrichment.isCurrent(gen)) return
      const localApi = isElectronEnvironment.value ? window.electronAPI : undefined
      const groups = new Map<string, Array<{
        item: typeof items.value[number]
        path: string | null
        binding: StorageBinding | null
        bindingSnapshot: string
        revision: number
      }>>()
      for (const item of items.value) {
        if (isRemoteWebsiteResource(item)) continue
        const path = getResourceFilePath(item)
        const binding: StorageBinding | null = BaseResources.extractPrimitiveValue(item.storageBinding) ?? null
        const bindingSnapshot = resourceOpenWithBindingSnapshot(item)
        if (bindingSnapshot === null) continue
        const key = JSON.stringify([path, bindingSnapshot])
        const group = groups.get(key)
        const revision = availabilityRevisions.get(toRaw(item)) ?? 0
        const target = { item, path, binding, bindingSnapshot, revision }
        if (group) group.push(target)
        else groups.set(key, [target])
      }

      const work = Array.from(groups.values())
      const results = new Map<typeof work[number], { exists: boolean; missing: boolean }>()
      let nextGroup = 0
      let flushQueued = false
      let missingCount = 0

      function flushResults() {
        flushQueued = false
        if (enrichment.isCurrent(gen)) {
          for (const [group, { exists, missing }] of results) {
            for (const target of group) {
              enrichment.commit(gen, target.item, (current) => {
                if (isRemoteWebsiteResource(current) ||
                    (availabilityRevisions.get(toRaw(current)) ?? 0) !== target.revision ||
                    getResourceFilePath(current) !== target.path ||
                    resourceOpenWithBindingSnapshot(current) !== target.bindingSnapshot) return
                setFileExists(current, exists)
                if (missing) missingCount++
              })
            }
          }
        }
        results.clear()
      }

      function accept(group: typeof work[number], exists: boolean, missing: boolean) {
        if (!enrichment.isCurrent(gen)) return
        results.set(group, { exists, missing })
        if (!flushQueued) {
          flushQueued = true
          queueMicrotask(flushResults)
        }
      }

      async function probe(groupsToCheck: typeof work, takeNext: () => number): Promise<void> {
        while (enrichment.isCurrent(gen)) {
          const group = groupsToCheck[takeNext()]
          if (!group) return
          const target = group[0]
          try {
            if (target.binding) {
              if (!localApi?.resolveResourcePath) continue
              const result = await resolveResourceAvailability(target.binding, target.path ?? undefined)
              if (result.success) {
                accept(group, result.status === 'AVAILABLE', result.status === 'RESOURCE_NOT_FOUND')
              }
            } else if (!localApi?.checkFileExists) {
              accept(group, true, false)
            } else if (!target.path) {
              accept(group, false, true)
            } else {
              const result = await localApi.checkFileExists(target.path)
              if (result.success) {
                const exists = result.exists === true
                accept(group, exists, !exists)
              }
            }
          } catch (error) {
            console.warn('[GenericResourceView] 检测文件可用性失败:', error)
          }
        }
      }

      const localGroups = localApi?.checkFilesExist
        ? work.filter(group => !group[0].binding && group[0].path)
        : []
      const batchGroups = new Set(localGroups)
      const singleGroups = work.filter(group => !batchGroups.has(group))
      const singleRange = Array.from({ length: Math.min(8, singleGroups.length) }, () =>
        probe(singleGroups, () => nextGroup++),
      )

      async function checkLocalPaths(): Promise<void> {
        for (let offset = 0; offset < localGroups.length && enrichment.isCurrent(gen); offset += 64) {
          const batch = localGroups.slice(offset, offset + 64)
          try {
            const reply = await localApi?.checkFilesExist?.(batch.map(group => group[0].path ?? ''))
            if (reply?.success && reply.results?.length === batch.length) {
              for (const [index, exists] of reply.results.entries()) {
                if (typeof exists === 'boolean') accept(batch[index], exists, !exists)
              }
              continue
            }
          } catch (error) {
            console.warn('[GenericResourceView] 批量检测不可用，改用逐项检查:', error)
          }

          let next = 0
          await Promise.all(Array.from({ length: Math.min(8, batch.length) }, () =>
            probe(batch, () => next++),
          ))
        }
      }

      await Promise.all([...singleRange, checkLocalPaths()])
      if (!enrichment.isCurrent(gen)) return

      flushResults()

      if (missingCount > 0) {
        notify.toast('warning', '文件检测完成', `检测到 ${missingCount} 个文件不存在`)
      }
      filterComposable.extractAvailabilityFilters?.()
      await nextTick()
      if (enrichment.isCurrent(gen)) publishFilterData(filterComposable.getFilterData())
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

    type EnrichmentRecord = Record<string, unknown>

    function isEnrichmentRecord(value: unknown): value is EnrichmentRecord {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    /** Read ResourceField/ref-like wrappers using the shared resource field semantics. */
    function readEnrichmentField(item: unknown, key: string): unknown {
      if (!isEnrichmentRecord(item)) return undefined
      return BaseResources.extractPrimitiveValue(item[key])
    }

    /** Write through an existing wrapper; add a plain field only when no wrapper exists. */
    function writeEnrichmentField(item: unknown, key: string, value: unknown): boolean {
      if (!isEnrichmentRecord(item)) return false
      let field: unknown = item[key]
      const visited = new Set<object>()
      while (field !== null && typeof field === 'object' && !Array.isArray(field) && 'value' in field) {
        if (visited.has(field)) return false
        visited.add(field)
        const nested = field.value
        if (nested !== null && typeof nested === 'object' && !Array.isArray(nested) && 'value' in nested) {
          field = nested
          continue
        }
        field.value = value
        return true
      }
      item[key] = value
      return true
    }

    function isUnknownEnrichmentValue(value: unknown): boolean {
      return value === null || value === undefined || value === 0
    }

    function validPathValue(value: unknown): string | null {
      return typeof value === 'string' && value.trim().length > 0 ? value : null
    }

    /** Sizes may use the executable path when the resource path is missing. */
    function sizeProbePath(item: unknown): string | null {
      return validPathValue(readEnrichmentField(item, 'resourcePath'))
        ?? validPathValue(readEnrichmentField(item, 'executablePath'))
    }

    /** Folder counts and video durations are tied to the resource folder/file path. */
    function resourceProbePath(item: unknown): string | null {
      return validPathValue(readEnrichmentField(item, 'resourcePath'))
    }

    function stillMatchesProbe(item: unknown, field: string, path: string, capturedValue: unknown, useSizePath: boolean): boolean {
      const currentPath = useSizePath ? sizeProbePath(item) : resourceProbePath(item)
      const currentValue = readEnrichmentField(item, field)
      return currentPath === path
        && isUnknownEnrichmentValue(currentValue)
        && Object.is(currentValue, capturedValue)
    }

    function currentBadgeField(): string | null {
      const config = ResourceClass.cardDisplayConfig
        || (typeof ResourceClass.getCardDisplayConfig === 'function' ? ResourceClass.getCardDisplayConfig() : null)
      if (!isEnrichmentRecord(config)) return null
      const badge = config['badge']
      if (!isEnrichmentRecord(badge)) return null
      return typeof badge['field'] === 'string' ? badge['field'] : null
    }

    // 自动计算资源大小（仅针对配置了 folderSize 且尚未有数据的资源；有值则不覆盖）
    const calculateResourceSizes = async (gen: number): Promise<void> => {
      if (!enrichment.isCurrent(gen)
        || !isElectronEnvironment.value
        || currentBadgeField() !== 'folderSize') return

      const resourcesToCalculate: typeof items.value = []
      const snapshots = new Map<unknown, { path: string; folderSize: unknown }>()
      for (const item of items.value) {
        const path = sizeProbePath(item)
        const folderSize = readEnrichmentField(item, 'folderSize')
        if (!path || !isUnknownEnrichmentValue(folderSize)) continue
        resourcesToCalculate.push(item)
        snapshots.set(item, { path, folderSize })
      }
      if (resourcesToCalculate.length === 0 || !enrichment.isCurrent(gen)) return

      const updatedCount = await calculateResourceSizesBatch(
        resourcesToCalculate,
        isElectronEnvironment.value,
        resourceType.value === 'Game',
        undefined,
        {
          isAlive: () => enrichment.isCurrent(gen),
          commit: (capturedItem, size) => {
            const snapshot = snapshots.get(capturedItem)
            if (!snapshot || !enrichment.isCurrent(gen)) return false
            let wrote = false
            const accepted = enrichment.commit(gen, capturedItem, currentItem => {
              if (!enrichment.isCurrent(gen)
                || !stillMatchesProbe(currentItem, 'folderSize', snapshot.path, snapshot.folderSize, true)) return
              updateResourceSize(currentItem, size)
              wrote = true
            })
            return accepted && wrote
          },
        },
      )
      if (updatedCount > 0 && enrichment.isCurrent(gen)) await saveData()
    }
    function pathForUnknownImageCount(item: unknown): string | null {
      if (!isRecord(item)) return null
      const count = BaseResources.extractPrimitiveValue(item.pagesCount)
      if (count != null && count !== 0) return null
      const path = BaseResources.extractPrimitiveValue(item.resourcePath)
      return typeof path === 'string' && path.trim() ? path : null
    }

    const calculateMangaPagesCounts = async (gen: number) => {
      const api = window.electronAPI
      if (!enrichment.isCurrent(gen) || !isElectronEnvironment.value || !api) return

      const cardConfig = ResourceClass.cardDisplayConfig || ResourceClass.getCardDisplayConfig?.()
      if (cardConfig?.badge?.field !== 'pagesCount') return

      const targets = items.value.flatMap(item => {
        const path = pathForUnknownImageCount(item)
        return path ? [{ item, path }] : []
      })

      for (const [index, { item, path }] of targets.entries()) {
        if (!enrichment.isCurrent(gen)) return
        try {
          const listing = await readImageResourceEntries(api, path)
          if (!enrichment.isCurrent(gen)) return
          if (listing) {
            enrichment.commit(gen, item, current => {
              // A detail preview or a resource edit can finish while this probe is in flight.
              if (pathForUnknownImageCount(current) !== path) return
              if (isRecord(current.pagesCount) && 'value' in current.pagesCount) {
                current.pagesCount.value = listing.entries.length
              } else {
                current.pagesCount = listing.entries.length
              }
            })
          }
        } catch (error) {
          console.warn('[GenericResourceView] 获取漫画页数失败:', error)
        }
        if (index + 1 < targets.length) await new Promise(resolve => setTimeout(resolve, 10))
      }
    }

    // 自动计算番剧/视频文件夹的视频数量（仅针对配置了 videoCount 且尚未有数据的资源；有值则不覆盖）
    const calculateAnimeVideoCounts = async (gen: number): Promise<void> => {
      if (!enrichment.isCurrent(gen) || currentBadgeField() !== 'videoCount') return

      const resourcesToCalculate = items.value.slice()
      for (let index = 0; index < resourcesToCalculate.length; index += 1) {
        if (!enrichment.isCurrent(gen)) return
        const capturedItem = resourcesToCalculate[index]
        const path = resourceProbePath(capturedItem)
        const videoCount = readEnrichmentField(capturedItem, 'videoCount')
        if (path && isUnknownEnrichmentValue(videoCount)) {
          let count = 0
          try {
            const videos = await videoFolderComposable.getFolderVideos({ ...capturedItem, folderPath: path })
            count = Array.isArray(videos) ? videos.length : 0
          } catch (error) {
            console.warn('[GenericResourceView] 获取番剧视频数量失败:', error)
            count = 0
          }
          if (!enrichment.isCurrent(gen)) return
          enrichment.commit(gen, capturedItem, currentItem => {
            if (!enrichment.isCurrent(gen)
              || !stillMatchesProbe(currentItem, 'videoCount', path, videoCount, false)) return
            writeEnrichmentField(currentItem, 'videoCount', count)
          })
        }

        if (index + 1 < resourcesToCalculate.length) {
          await new Promise<void>(resolve => setTimeout(resolve, 10))
          if (!enrichment.isCurrent(gen)) return
        }
      }
    }

    /**
     * 刷新未知时长的视频（仅对 duration 为 0 或未设置的项更新，已有时长的不刷新）
     */
    const refreshUnknownVideoDurations = async (gen: number): Promise<void> => {
      if (!enrichment.isCurrent(gen)) return

      const resourcesToUpdate = items.value.slice()
      let updatedCount = 0
      for (const capturedItem of resourcesToUpdate) {
        if (!enrichment.isCurrent(gen)) return
        const path = resourceProbePath(capturedItem)
        const durationBefore = readEnrichmentField(capturedItem, 'duration')
        if (!path || !isUnknownEnrichmentValue(durationBefore)) continue

        let duration: number
        try {
          duration = await getVideoDuration(path)
        } catch (error) {
          console.warn('[GenericResourceView] 获取视频时长失败:', error)
          continue
        }
        if (!enrichment.isCurrent(gen)) return
        if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) continue

        let wrote = false
        enrichment.commit(gen, capturedItem, currentItem => {
          if (!enrichment.isCurrent(gen)
            || !stillMatchesProbe(currentItem, 'duration', path, durationBefore, false)) return
          wrote = writeEnrichmentField(currentItem, 'duration', duration)
        })
        if (wrote) updatedCount += 1
      }

      if (updatedCount > 0 && enrichment.isCurrent(gen)) await saveData()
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

    const refreshLegacyPlaytimeDisplays = () => {
      if (batchSaveDisposed || !supportsRunningTracking.value) return
      for (const runningId of gameRunningStore.runningGameIds) {
        const id = String(runningId)
        const resource = items.value.find(item => String(BaseResources.extractPrimitiveValue(item.id) ?? '') === id)
        if (!resource) continue
        if (!gameInitialPlayTimes.value.has(id)) {
          const stored = Number(BaseResources.extractPrimitiveValue(resource.playTime))
          gameInitialPlayTimes.value.set(id, Number.isFinite(stored) && stored >= 0 ? stored : 0)
        }
        const baseline = gameInitialPlayTimes.value.get(id) ?? 0
        setGameSessionStatValue(resource, 'playTime', gameRunningStore.getCurrentPlayTime(id, baseline))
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

    let workspaceTabDisposed = false
    const getSortSaveExitOwner = (): ResourceSortSaveExitOwner | null => {
      return workspaceTabDisposed ? null : resourcePage.sortSaveExitOwner
    }
    const getMediaGroupWriteExitOwner = (): MediaGroupWriteExitOwner | null => {
      return workspaceTabDisposed ? null : mg.mediaGroupWriteExitOwner
    }

    function primitiveWorkspaceResourceId(resource: unknown): string | null {
      if (!resource || typeof resource !== 'object' || !('id' in resource)) return null
      const value = BaseResources.extractPrimitiveValue(Reflect.get(resource, 'id'))
      if (typeof value === 'string' && value.trim()) return value
      if (typeof value === 'number' && Number.isFinite(value)) return String(value)
      return null
    }

    function resolveWorkspaceTabScrollElement(): HTMLElement | null {
      const root = workspaceRoot.value
      if (!root) return null

      const main = root.querySelector<HTMLElement>(
        '.generic-resource-workspace > .adaptive-workspace-shell__main',
      )
      const view = main?.ownerDocument.defaultView
      if (main && view) {
        const overflowY = view.getComputedStyle(main).overflowY
        if (overflowY === 'auto' || overflowY === 'scroll') return main
      }

      return root.querySelector<HTMLElement>('.resource-content')
    }

    function captureWorkspaceTabState(): WorkspaceTabStateSnapshot {
      const selectedIds = Array.from(selectedItems.value).filter(id => typeof id === 'string' && id.length <= 256)
      const detailResourceId = primitiveWorkspaceResourceId(detailPanel.selectedItem.value)
      const selectionId = selectedIds[0] || detailResourceId
      const pageNumber = Number(resourcePage.currentPage.value)
      const detailPageNumber = Number(imagePagesComposable.detailCurrentPage.value)
      const scrollTop = resolveWorkspaceTabScrollElement()?.scrollTop ?? 0
      return {
        selectionId,
        selectedIds,
        searchQuery: searchQuery.value,
        sortBy: sortBy.value,
        pageIndex: Number.isInteger(pageNumber) && pageNumber > 0 ? pageNumber - 1 : 0,
        expandedFolderIds: Array.from(folderTree.expandedIds.value),
        scrollTop: Number.isFinite(scrollTop) && scrollTop >= 0 ? scrollTop : 0,
        detail: {
          open: detailPanel.isOpen.value,
          resourceId: detailResourceId,
          pageIndex: Number.isInteger(detailPageNumber) && detailPageNumber > 0 ? detailPageNumber - 1 : 0,
        },
      }
    }

    async function restoreWorkspaceTabState(state: WorkspaceTabStateSnapshot): Promise<void> {
      searchQuery.value = state.searchQuery
      sortBy.value = state.sortBy
      selectedItems.value = new Set(state.selectedIds)
      if (state.selectionId && !selectedItems.value.has(state.selectionId)) selectedItems.value.add(state.selectionId)
      folderTree.expandedIds.value = new Set(state.expandedFolderIds)
      const pageNumber = Math.max(1, state.pageIndex + 1)
      resourcePage.handlePageChange(pageNumber)
      const detailResource = state.detail.resourceId
        ? items.value.find(item => primitiveWorkspaceResourceId(item) === state.detail.resourceId)
        : undefined
      if (state.detail.open && detailResource) {
        detailPanel.show(detailResource)
        imagePagesComposable.detailCurrentPage.value = Math.max(1, state.detail.pageIndex + 1)
      } else {
        detailPanel.close()
      }
      await nextTick()
      if (workspaceTabDisposed) return
      const scrollElement = resolveWorkspaceTabScrollElement()
      if (scrollElement) scrollElement.scrollTop = state.scrollTop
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
          try {
            await collection.loadScoped(scope.folderId)
          } catch (error) {
            if (!props.workspaceTabState) throw error
            if (!workspaceTabDisposed) emit('workspace-ready', { ok: false, folderId: scope.folderId, pageId: scope.pageId })
            return
          }
          if (workspaceTabDisposed) return
          if (props.workspaceTabState) await restoreWorkspaceTabState(props.workspaceTabState)
          if (!workspaceTabDisposed && props.workspaceTabState) emit('workspace-ready', { ok: true, folderId: scope.folderId, pageId: scope.pageId })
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

      // Modern sessions are owned by the App-level listener in both renderers.
      // Keep the old path/PID consumer only for environments with no session API.
      const useLegacyGameLifecycle = !isModernGameSessionApiAvailable()
      if (useLegacyGameLifecycle && !batchSaveDisposed && isElectronEnvironment.value && window.electronAPI && window.electronAPI.onGameProcessEnded) {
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
      
      if (useLegacyGameLifecycle && !batchSaveDisposed) {
        playtimeUpdateTimer = setInterval(refreshLegacyPlaytimeDisplays, 1000)
      }

      // 组件挂载后自动运行富集批次（第22阶段：统一门禁 runEnrichmentBatch；最新批次胜出）
      // 注意：数据加载在前面已经处理了，这里的 items.value 检查是为了处理传入 props.items 的情况
      if (items.value && items.value.length > 0) {
        await runEnrichmentBatch()
      }
    })
    
    // 组件卸载前清理事件监听器
    onBeforeUnmount(() => {
      folderDialogDisposed = true
      folderDialogFromPicker.value = false
      batchSaveDisposed = true
      batchSaveScopeVersion += 1
      batchAddTagPresentationId += 1
      batchDeleteTagPresentationId += 1
      batchDeletePresentationId += 1
      workspaceTabDisposed = true
      // Round 22C6: 作废旧请求，防 dispose 后晚到写入 items/flags/回调（幂等）
      collection.dispose()
      filterFacetRevision += 1
      if (filterFacetPublishTimer !== null) {
        clearTimeout(filterFacetPublishTimer)
        filterFacetPublishTimer = null
      }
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

    // 运行时对象守卫（无类型断言；供右下栏文件夹投影读取真实字段）。
    function isRecord(value: unknown): value is Record<string, unknown> {
      return typeof value === 'object' && value !== null
    }

    // Round 23D 阶段三（第一个内部步骤）：右栏所在文件夹/资源包成员只读投影的真实输入。
    // 只从同一 detailPanel.selectedItem 派生（不创建第二套 selectedItem）；parentFolderId
    // 读取用运行时守卫 isRecord（无类型断言 / 无 any / 非空断言）。
    const contextPageId = computed<string>(() => props.folderWindowScope?.pageId ?? currentPageId.value ?? '')
    const contextReference = computed<ResourceReference | null>(() => {
      const item = detailPanel.selectedItem.value
      if (item === null || item === undefined) return null
      return getResourceReferenceFromItem(item, contextPageId.value)
    })
    const contextParentFolderId = computed<string | null>(() => {
      const item = detailPanel.selectedItem.value
      if (!isRecord(item)) return null
      const raw = BaseResources.extractPrimitiveValue(item.parentFolderId)
      return typeof raw === 'string' && raw.trim() !== '' ? raw : null
    })

    const UNCONFIRMED_GAME_LAUNCH_TOOLS = Object.freeze({ version: 0, profiles: [] })
    const gameLaunchConfigGame = computed<Game | null>(() => {
      const item = detailPanel.selectedItem.value
      return item instanceof Game ? item : null
    })
    const gameLaunchToolsReadStatus = ref<'idle' | 'loading' | 'ready' | 'invalid' | 'error'>('idle')
    const gameLaunchToolsReadValue = shallowRef<unknown>(UNCONFIRMED_GAME_LAUNCH_TOOLS)
    let gameLaunchToolsReadAttempt = 0
    const gameLaunchToolsEditorValue = computed<unknown>(() => (
      gameLaunchToolsReadStatus.value === 'ready'
        ? gameLaunchToolsReadValue.value
        : UNCONFIRMED_GAME_LAUNCH_TOOLS
    ))

    const isCurrentGameLaunchToolsRead = (
      game: Game,
      scope: ReturnType<typeof captureBatchSaveScope>,
      attempt: number,
    ): boolean => isBatchSaveScopeCurrent(scope)
      && gameLaunchToolsReadAttempt === attempt
      && gameLaunchConfigGame.value === game
      && workspaceRightOpen.value
      && scope.items.includes(game)

    const readGameLaunchToolsFor = (game: Game): void => {
      const attempt = ++gameLaunchToolsReadAttempt
      const scope = captureBatchSaveScope()
      gameLaunchToolsReadValue.value = UNCONFIRMED_GAME_LAUNCH_TOOLS
      if (!workspaceRightOpen.value || !isBatchSaveScopeCurrent(scope) || !scope.items.includes(game)) {
        gameLaunchToolsReadStatus.value = 'idle'
        return
      }

      gameLaunchToolsReadStatus.value = 'loading'
      void (async () => {
        try {
          const result = await saveManager.loadGameLaunchToolsResult()
          if (!isCurrentGameLaunchToolsRead(game, scope, attempt)) return
          if (!result.ok) {
            gameLaunchToolsReadStatus.value = result.code === 'INVALID_GAME_LAUNCH_TOOLS' ? 'invalid' : 'error'
            return
          }
          gameLaunchToolsReadValue.value = result.value
          gameLaunchToolsReadStatus.value = 'ready'
        } catch {
          if (isCurrentGameLaunchToolsRead(game, scope, attempt)) {
            gameLaunchToolsReadStatus.value = 'error'
          }
        }
      })()
    }

    const retryGameLaunchToolsRead = (): void => {
      const game = gameLaunchConfigGame.value
      if (game && workspaceRightOpen.value) readGameLaunchToolsFor(game)
    }

    watch(
      [gameLaunchConfigGame, workspaceRightOpen, batchSaveScopeKey, () => items.value],
      ([game, visible]) => {
        if (game && visible) {
          readGameLaunchToolsFor(game)
        } else {
          gameLaunchToolsReadAttempt += 1
          gameLaunchToolsReadValue.value = UNCONFIRMED_GAME_LAUNCH_TOOLS
          gameLaunchToolsReadStatus.value = 'idle'
        }
      },
      { flush: 'sync', immediate: true },
    )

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

    // 番剧单集仍以父级series持有的openWith和StorageBinding打开；视频行只提供单集路径。
    const playFolderVideo = async (
      video: FolderVideo,
      openOptions: { snapshot?: ResourceOpenWithActionSnapshot; temporaryChoice?: ResourceOpenWithChoice | null; silentErrors?: boolean } = {},
    ): Promise<VideoPlaybackResult> => {
      const series = openOptions.snapshot?.resource ?? resourcePage.selectedItem.value
      if (!(series instanceof BaseResources)) return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      const snapshot = openOptions.snapshot ?? captureResourceOpenWithAction(series, undefined, video)
      if (!snapshot || !snapshot.episodeVideo || !isResourceOpenWithActionCurrent(snapshot)) {
        return { ok: false, code: 'RESOURCE_SCOPE_CHANGED' }
      }
      const storageBinding = BaseResources.extractPrimitiveValue(
        (series as any).storageBinding?.value ?? (series as any).storageBinding,
      )
      const pathRef: VideoPathRef = {
        name: video.name,
        filePath: video.path,
        storageBinding: storageBinding ?? null,
        openWith: snapshot.resourceChoice,
      }
      const result = await videoPlaybackComposable.playVideo(pathRef, {
        resourceChoice: snapshot.resourceChoice,
        temporaryChoice: openOptions.temporaryChoice ?? null,
        isCurrent: () => isResourceOpenWithActionCurrent(snapshot),
        silentErrors: openOptions.silentErrors,
      })
      if (result.ok && isResourceOpenWithActionCurrent(snapshot)) {
        notify.toast('success', '播放成功', `正在播放: ${video.name}`)
      }
      return result
    }

    const handleFolderVideoOpenWith = (event: MouseEvent, video: FolderVideo): void => {
      const series = resourcePage.selectedItem.value
      if (!(series instanceof BaseResources)) return
      const currentTarget = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
      const eventTarget = event.target instanceof HTMLElement ? event.target : null
      const opener = currentTarget?.matches('button')
        ? currentTarget
        : (eventTarget?.closest('button') as HTMLElement | null) ??
          currentTarget?.querySelector<HTMLElement>('.open-with-btn') ?? null
      const snapshot = captureResourceOpenWithAction(series, undefined, video, opener)
      if (snapshot && isResourceOpenWithActionCurrent(snapshot)) openResourceOpenWithDialog(snapshot)
    }

    const handleOpenWithDialogChoice = async (choice: ResourceOpenWithChoice): Promise<void> => {
      const currentOperation = resourceOpenWithDialogOperation.value
      if (!currentOperation || !isResourceOpenWithChoice(choice, currentOperation.kind) ||
          !isResourceOpenWithActionCurrent(currentOperation)) {
        closeResourceOpenWithDialog()
        return
      }
      const operation: ResourceOpenWithActionSnapshot = {
        ...currentOperation,
        temporaryChoice: copyResourceOpenWithChoice(choice),
      }
      resourceOpenWithDialogOperation.value = operation

      resourceOpenWithDialogBusy.value = true
      resourceOpenWithDialogErrorKey.value = null
      showResourceOpenWithDialog.value = false
      let result: ActionExecutionResult | VideoPlaybackResult | undefined
      if (operation.episodeVideo) {
        result = await playFolderVideo(operation.episodeVideo, {
          snapshot: operation,
          temporaryChoice: copyResourceOpenWithChoice(choice),
          silentErrors: true,
        })
      } else {
        result = await resourceLibraryActions.onResourceAction(operation.resource, {
          temporaryChoice: copyResourceOpenWithChoice(choice),
        })
      }

      const completedOperation = resourceOpenWithDialogOperation.value
      if (!completedOperation || completedOperation.dialogOperationId !== operation.dialogOperationId) return
      if (!result?.ok) {
        if (result?.code === 'RESOURCE_SCOPE_CHANGED') {
          closeResourceOpenWithDialog()
          return
        }
        resourceOpenWithDialogBusy.value = false
        resourceOpenWithDialogErrorKey.value = resourceOpenWithErrorKey(result?.code)
        showResourceOpenWithDialog.value = true
        return
      }
      closeResourceOpenWithDialog()
    }

    // 番剧视频缩略图 URL（FolderVideosGrid 使用）
    const getThumbnailUrlForFolderVideo = (thumbnail: string) => {
      return videoThumbnailComposable.getThumbnailUrl(thumbnail)
    }

    const handleFolderVideoThumbnailError = (event: Event) => {
      videoThumbnailComposable.handleThumbnailError(event)
    }

    const generateFolderVideoThumbnail = async (video: { name: string; path: string; thumbnail?: string; isGeneratingThumbnail?: boolean }) => {
      const selectedItem = resourcePage.selectedItem.value
      if (!selectedItem || video.isGeneratingThumbnail || pageWrites.isPreparing()) return
      const scope = captureBatchSaveScope()
      const id = BaseResources.extractPrimitiveValue(selectedItem.id?.value ?? selectedItem.id)
      const original = scope.items.find(item => BaseResources.extractPrimitiveValue(item.id?.value ?? item.id) === id)
      const source = video.path
      const folderPath = BaseResources.extractPrimitiveValue(selectedItem.resourcePath)
      const folderName = BaseResources.extractPrimitiveValue(selectedItem.name?.value ?? selectedItem.name) || '未命名'
      const cleanFolderName = folderName.replace(/[^\w\u4e00-\u9fa5\-_]/g, '_')
      const videoFileName = source.split(/[\\/]/).pop() || ''
      const cleanVideoName = videoFileName.replace(/\.[^/.]+$/, '').replace(/[^\w\u4e00-\u9fa5\-_]/g, '_')

      video.isGeneratingThumbnail = true
      try {
        await enqueueResourceViewWrite(scope, async () => {
          const filename = `${cleanFolderName}/${cleanVideoName}_cover_${crypto.randomUUID()}.jpg`
          const thumbnail = await videoThumbnailComposable.generateThumbnailForFolderVideo(source, filename)
          if (!thumbnail) throw new Error('无法生成缩略图，请检查视频文件是否有效')

          const selectedVideo = selectedItem.folderVideos?.find(({ path }: { path: string }) => path === source)
          const originalVideo = original?.folderVideos?.find(({ path }: { path: string }) => path === source)
          if (!isBatchSaveScopeCurrent(scope) || selectedVideo !== video || !originalVideo ||
              BaseResources.extractPrimitiveValue(original?.resourcePath) !== folderPath) {
            await videoThumbnailComposable.deleteOldThumbnail(thumbnail)
            return
          }

          const previous = [video.thumbnail, originalVideo.thumbnail]
          video.thumbnail = thumbnail
          originalVideo.thumbnail = thumbnail
          try {
            await persistPageScope(scope)
          } catch (error) {
            if (video.thumbnail === thumbnail) video.thumbnail = previous[0]
            if (originalVideo.thumbnail === thumbnail) originalVideo.thumbnail = previous[1]
            await videoThumbnailComposable.deleteOldThumbnail(thumbnail)
            throw error
          }

          if (isBatchSaveScopeCurrent(scope)) notify.toast('success', '生成成功', `缩略图已生成: ${video.name}`)
        })
      } catch (error) {
        if (isBatchSaveScopeCurrent(scope)) {
          notify.toast('error', '生成失败', error instanceof Error ? error.message : '无法保存缩略图')
        }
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
        const thumb = await videoThumbnailComposable.generateThumbnail(filePath, videoName)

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
    // （showDetailModal 现为 controller 打开 Ref 的只读 computed 适配）。

    // Round 5B-Fix 2：右侧面板开关（toggle/Escape/遮罩）——关闭右侧面板同时关闭资源详情，
    // 保持左右辅助区一致的 隐藏/恢复/Escape/遮罩 契约。
    // 单向契约：open=true 只开右栏，不凭空创建 selectedItem/详情；open=false
    // 先清组展示并写 right=false，再 closeDetail（同一 controller）。
    function onRightPanelToggle(open: boolean) {
      if (!open) showGroupDetailPanel.value = false
      setWorkspaceRightOpen(open)
      // Resolve pressure changes caused by the toggle before recording user intent.
      workspaceRightManuallyOpenedOverlay.value = open && workspaceRightOverlay.value
      if (open && workspaceBothOverlay.value) workspaceOverlaySide.value = 'right'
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
      const selected = resourcePage.selectedItem.value
      const previewKind = resourceOpenWithKind(selected)
      if (previewKind === 'singleImage' || previewKind === 'manga') {
        comicOpenRequestGeneration += 1
      }
      comicViewerSession.openFromPreview({
        album: selected,
        pages: detailPages.value,
        initialPageIndex: actualIndex,
      })

      if (previewKind !== 'manga' || !(selected instanceof BaseResources)) {
        retireActiveComicReaderProgressSession()
        return
      }

      const scope = captureBatchSaveScope()
      const sourcePageId = (isFolderWindow.value ? props.folderWindowScope?.pageId : pageConfig.value?.id) ||
        currentPageId.value
      const isSourceCurrent = () => !novelReaderDisposed && isBatchSaveScopeCurrent(scope) &&
        sourcePageId.trim().length > 0
      const isActionCurrent = () => isSourceCurrent() && !pageWrites.isPreparing() &&
        comicViewerSession.currentAlbum.value === selected && comicViewerSession.isOpen.value
      try {
        const session = createComicReaderProgressSession(
          selected,
          sourcePageId,
          scope,
          isSourceCurrent,
          isActionCurrent,
        )
        activateComicReaderProgressSession(session)
        void session.saveProgress({ currentPage: comicViewerSession.currentPageIndex.value + 1 })
          .catch(() => reportComicReaderProgressFailure(session))
      } catch {
        retireActiveComicReaderProgressSession()
        notify.toast('error', '保存阅读位置不可用', '漫画来源信息无效，已打开预览页但无法保存阅读位置')
      }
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

    // ==========================================================================
    // Round 23D 阶段一（第三个内部步骤）：专用文件夹树列 / 面包屑 / 树搜索。
    // 仅作为既有文件夹树所有者的类型化表现适配层：不复制 folders / expandedIds / nodeStates /
    // childrenCache，不注册第二套广播 listener，不发起第二次 folderList / folderChildren 加载。
    // ==========================================================================
    const resourceFolderTree = useResourceLibraryFolderTree({
      folders: folderComposable.folders,
      pageId: currentPageId,
      expandedIds: folderTree.expandedIds,
      nodeStates: folderTree.nodeStates,
      childrenCache: folderTree.childrenCache,
      isExpanded: (id: string) => folderTree.isExpanded(id),
      searchMode: folderTree.searchMode,
      searchResults: folderTree.searchResults,
      searchTruncated: folderTree.searchTruncated,
      searchSkippedInvalid: folderTree.searchSkippedInvalid,
      searchLoading: folderTree.searchLoading,
    })
    const {
      treeRows,
      breadcrumb: resourceFolderBreadcrumb,
      setCurrentFolder: setResourceFolderCurrent,
      searchActive: resourceFolderSearchActive,
      searchRows: resourceFolderSearchRows,
      searchLoading: resourceFolderSearchLoading,
      searchTruncated: resourceFolderSearchTruncated,
      searchSkippedInvalid: resourceFolderSearchSkippedInvalid,
    } = resourceFolderTree

    // 面包屑/树当前目标文件夹的祖先链（top-down，含自身），基于当前页真实 folders 结构。
    function resourceFolderAncestorIds(folderId: string): string[] {
      const list = folderComposable.folders.value ?? []
      const byId = new Map<string, { id: string; parentFolderId: string | null }>()
      for (const f of list) byId.set(f.id, f)
      const chain: string[] = []
      const visited = new Set<string>()
      let cur = folderId
      while (cur && !visited.has(cur)) {
        visited.add(cur)
        const f = byId.get(cur)
        if (!f) break
        chain.unshift(cur)
        cur = f.parentFolderId ?? null
      }
      return chain
    }

    // toggle：复用既有 handleFolderRecToggle（useFolderRecommendation -> folderTree.toggleExpand 链）。
    function handleResourceFolderTreeToggle(folderId: string): void {
      handleFolderRecToggle(folderId)
    }

    // navigate：复用既有文件夹导航/展开入口——设置面包屑当前目标，并沿既有 folderTree.expand
    // 展开祖先路径（不触发整页资源加载链，只加载该文件夹直接子项）。
    async function handleResourceFolderTreeNavigate(folderId: string | null): Promise<void> {
      setResourceFolderCurrent(folderId)
      if (!folderId) return
      const chain = resourceFolderAncestorIds(folderId)
      for (const id of chain) {
        if (folderTree.isExpanded(id)) continue
        await folderTree.expand(id, currentPageId.value)
      }
    }

    // open-window：复用既有文件夹新窗口入口。
    function handleResourceFolderTreeOpenWindow(folderId: string): void {
      const api = window.electronAPI
      if (api && typeof api.openFolderWindow === 'function') {
        void api.openFolderWindow({ folderId }).catch((err: unknown) => {
          console.error('[GenericResourceView] openFolderWindow failed:', err)
        })
      }
    }

    async function handleResourceFolderTreeOpenTab(folderId: string): Promise<void> {
      if (!isResourceLibraryFolderIdCurrent(folderId)) return
      const api = window.electronAPI
      const pageId = currentPageId.value
      if (!api?.openFolderInTab || !pageId) return
      const routeTabId = typeof route?.query?.workspaceTabId === 'string' ? route.query.workspaceTabId : null
      if (routeTabId) {
        if (!api.captureFolderTabState) return
        const captured = await api.captureFolderTabState({ tabId: routeTabId, state: captureWorkspaceTabState() })
        if (!captured.success) return
      }
      if (!isResourceLibraryFolderIdCurrent(folderId)) return
      const opened = await api.openFolderInTab({ folderId, pageId, mode: 'explicit-new-tab' })
      if (!opened.success) console.error('[GenericResourceView] openFolderInTab failed:', opened.error)
    }

    // Round 23D 阶段三（第一个内部步骤）：右下栏“所在文件夹路径/资源包成员”事件回真实回调。
    // folder-open → 复用既有文件夹新窗口公开入口（openFolderWindow）；group-member-select →
    // 回到统一选择链（showDetailAndRecordActivity，与资源卡点击同一条链）。
    function handleContextFolderOpen(crumb: HomeContextFolderCrumb): void {
      handleResourceFolderTreeOpenWindow(crumb.id)
    }
    function selectMediaGroupResource(resource: unknown, resolvedPageId?: string): void {
      if (!resource || typeof resource !== 'object' || !('id' in resource) || !('resourceType' in resource)) return
      const key = mediaResourceKey(resource.resourceType, resource.id)
      if (!key) return
      const local = items.value.find(item => mediaResourceKey(item.resourceType, item.id) === key)
      if (local) { showDetailAndRecordActivity(local); return }
      // Foreign resources belong to their destination page's detail/action/save owner.
      const resourceType = normalizeResourceType(BaseResources.extractPrimitiveValue(resource.resourceType))
      const resourceId = BaseResources.extractPrimitiveValue(resource.id)
      const pageId = resolvedPageId ?? groupReferencedResources.value.find(entry => mediaResourceKey(entry.resource.resourceType, entry.resource.id) === key)?.pageId
      if (!pageId || typeof resourceId !== 'string') return
      const target = buildCategoryLocation(pageId)
      if (typeof target === 'string') return
      void router?.push({ ...target, query: { resourceType, resourceId, pageId } }).catch(() => {})
    }
    function handleContextGroupMemberSelect(selection: HomeGroupMemberSelection): void {
      if (mediaResourceKey(selection.resource.resourceType, selection.resource.id)
        !== mediaResourceKey(selection.reference.resourceType, selection.reference.resourceId)) return
      selectMediaGroupResource(selection.resource, selection.reference.pageId)
    }

    function handleRecommendationSelect(hit: RecommendationHit): void {
      if (isFolderWindow.value || !hit || typeof hit !== 'object' || hit.kind !== 'resource') return
      if (hit.folderId !== undefined || hit.groupId !== undefined) return

      const pageId = currentPageId.value
      if (!pageId || typeof hit.pageId !== 'string' || hit.pageId !== pageId) return

      const resourceId = hit.resourceId
      const resourceType = hit.resourceType
      if (typeof resourceId !== 'string' || resourceId.length === 0 || typeof resourceType !== 'string') return
      const canonicalType = normalizeMediaResourceIdentity(resourceType)
      if (!canonicalType) return

      if (hit.reference !== undefined) {
        const reference = hit.reference
        if (
          !reference
          || typeof reference !== 'object'
          || typeof reference.resourceId !== 'string'
          || reference.resourceId !== resourceId
          || typeof reference.resourceType !== 'string'
          || normalizeMediaResourceIdentity(reference.resourceType) !== canonicalType
          || typeof reference.pageId !== 'string'
          || reference.pageId !== pageId
        ) return
      }

      const resource = items.value.find((candidate) => {
        if (!candidate || typeof candidate !== 'object') return false
        const candidateId = BaseResources.extractPrimitiveValue(candidate.id)
        const candidateType = BaseResources.extractPrimitiveValue(candidate.resourceType)
        return typeof candidateId === 'string'
          && candidateId === resourceId
          && typeof candidateType === 'string'
          && normalizeMediaResourceIdentity(candidateType) === canonicalType
      })
      if (!resource) return
      showDetailAndRecordActivity(resource)
    }

    // search：复用既有 folderTree.doSearch / exitSearch（IPC folder-tree-search），
    // 只搜索当前类型页文件夹树，不触碰主搜索/排序/分页/筛选/选择状态。
    function handleResourceFolderTreeSearch(query: string): void {
      const trimmed = typeof query === 'string' ? query.trim() : ''
      if (!trimmed) {
        folderTree.exitSearch()
        return
      }
      void folderTree.doSearch(pageConfig.value?.id ?? currentPageId.value, trimmed)
    }

    // search-hit-click：复用既有 folderTree.onSearchHitClick（exitSearch + locate/expand）。
    function handleResourceFolderTreeSearchHitClick(row: FolderTreeSearchRow): void {
      void folderTree.onSearchHitClick(row.raw)
    }

    // 文件夹窗口模式：把面包屑当前目标初始化为作用域文件夹。
    watch(
      () => props.folderWindowScope,
      (scope) => {
        if (scope?.folderId) setResourceFolderCurrent(scope.folderId)
      },
      { immediate: true },
    )

    const folderTreeLabel = computed(() => t('common.folders.tree.selectFolder'))
    // 处理灵活工具栏按钮点击
    const handleButtonClick = async (item: any) => {
      // 支持直接调用 showAddDialogHandler 和其他预设方法
      if (item.action === 'toggleGridList') {
        toggleGridList()
      } else if (item.action === 'toggleViewMode') {
        toggleViewMode()
      } else if (item.action === 'showGroupCreateDialog') {
        if (canUseMediaGroups.value) showGroupCreateDialog.value = true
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
      const group = selectedGroup.value
      if (!group) return []
      const candidateResourceType = group.pageId === 'games'
        ? 'games'
        : group.pageId === 'novels' ? 'novel' : 'video'
      return group.members.filter(m =>
        m.resourceType === candidateResourceType && m.role !== 'main'
      )
    })
    const changeMainCanConfirm = computed(() => {
      if (!selectedGroup.value || !changeMainSelected.value || groupMutating.value) return false
      return changeMainCandidates.value.some(m => m.id === changeMainSelected.value)
    })

    async function handleGroupChangeMain() {
      if (!selectedGroup.value || groupMutating.value) return
      if (changeMainCandidates.value.length === 0) { notify.toast('warning', '', t('common.mediaGroups.noAlternateMainResource')); return }
      changeMainSelected.value = ''
      showGroupChangeMainPicker.value = true
    }

    async function handleGroupChangeMainConfirm() {
      if (!selectedGroup.value || !changeMainCanConfirm.value) return
      groupMutating.value = true
      try {
        const r = await mg.changeMain(selectedGroup.value.id, changeMainSelected.value, selectedGroup.value.version)
        if (!r.ok) {
          if (r.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
          else notify.toast('error', '', r.message || t('common.mediaGroups.genericError'))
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
          if (r.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
          else if (r.code === 'RESOURCE_ALREADY_GROUPED') notify.toast('warning', '', t('common.mediaGroups.alreadyGrouped'))
          else notify.toast('error', '', r.message || t('common.mediaGroups.genericError'))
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
          if (r.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
          else if (r.code === 'MAIN_CANNOT_BE_REMOVED') notify.toast('warning', '', t('common.mediaGroups.mainCannotBeRemoved'))
          else notify.toast('error', '', r.message || t('common.mediaGroups.genericError'))
          return
        }
        const g = await mg.fetchGroup(selectedGroup.value.id)
        if (g) selectedGroup.value = g
        mg.fetchGroups(currentPageId.value)
        mg.fetchUngrouped(currentPageId.value)
      } finally { groupMutating.value = false }
    }

    async function handleGroupPlay() {
      return handleGroupPlayCapture(captureGroupPlay(selectedGroup.value))
    }

    async function handleGroupPlayCapture(capture: GroupPlayCapture | null) {
      if (!capture || !capture.hasMain || !capture.mainResourceId || !capture.mainResourceType) {
        notify.toast('warning', '', t('common.mediaGroups.mainMissingCannotPlay')); return
      }
      const resourceId = capture.mainResourceId
      const canonicalIdentity = normalizeMediaResourceIdentity(capture.mainResourceType)
      if (!canonicalIdentity || !resourceId) { notify.toast('error', '', t('common.mediaGroups.mainResourceNotFound')); return }

      const scope = captureBatchSaveScope()
      const groupId = capture.groupId
      const groupPageId = capture.pageId
      const groupVersion = capture.version
      const mainType = capture.mainResourceType
      const playGeneration = ++groupPlayGeneration
      const groupIsCurrent = () => {
        if (novelReaderDisposed || !isBatchSaveScopeCurrent(scope) ||
            currentPageId.value !== groupPageId || !groupId || !groupPageId) return false
        const currentGroup = mg.groups.value.find(candidate => String(candidate.id) === groupId)
        if (currentGroup !== capture.group || currentGroup.pageId !== groupPageId || currentGroup.version !== groupVersion ||
            currentGroup.hasMain !== capture.hasMain) return false
        const currentMain = currentGroup.members.find(member => member.role === 'main')
        return !!currentMain && currentMain.role === 'main' &&
          String(currentMain.resourceId ?? '').trim() === resourceId &&
          String(currentMain.resourceType ?? '') === mainType &&
          normalizeMediaResourceIdentity(currentMain.resourceType) === canonicalIdentity
      }
      const isCurrent = () => groupPlayGeneration === playGeneration && groupIsCurrent()
      if (!isCurrent()) return

      const matchesMain = (candidate: unknown): candidate is BaseResources => {
        if (!(candidate instanceof BaseResources)) return false
        const id = BaseResources.extractPrimitiveValue(candidate.id)
        const type = BaseResources.extractPrimitiveValue(candidate.resourceType)
        return String(id ?? '').trim() === resourceId &&
          normalizeMediaResourceIdentity(typeof type === 'string' ? type : null) === canonicalIdentity
      }

      let item: BaseResources | null = scope.items.find(matchesMain) ?? null
      let sourcePageId = item ? groupPageId : ''

      // Reuse the exact current folder-cache instance when the page already owns it.
      if (!item) {
        for (const cache of folderTree.childrenCache.value.values()) {
          const cached = cache.resources.find((row: unknown) => {
            if (!row || typeof row !== 'object') return false
            const instance = row instanceof BaseResources ? row : folderTreeResourceInstances.get(row as object)
            return matchesMain(instance)
          })
          if (cached && typeof cached === 'object') {
            const instance = cached instanceof BaseResources ? cached : folderTreeResourceInstances.get(cached as object)
            if (matchesMain(instance) && isResourceLibraryPayloadCurrent(instance)) {
              item = instance
              sourcePageId = groupPageId
              break
            }
          }
        }
      }

      // Group view already holds rows hydrated from their actual owner pages.
      if (!item) {
        const referenced = groupReferencedResources.value.find(entry => matchesMain(entry.resource))
        if (referenced && isCurrent()) {
          item = referenced.resource as BaseResources
          sourcePageId = referenced.pageId
        }
      }

      // Resolve cross-page and custom-category members through the shared row hydrator.
      if (!item) {
        const api = window.electronAPI
        const rows = await readMediaResourceRows(
          [{ resourceType: mainType, resourceId }],
          api?.sqliteGetPageData ? pageId => api.sqliteGetPageData(pageId) : undefined,
          isCurrent,
          groupPageId,
          api?.categoriesForResource ? reference => api.categoriesForResource(reference) : undefined,
        )
        if (!isCurrent()) return
        const resolved = rows.get(mediaResourceKey(mainType, resourceId))
        if (resolved) {
          const hydrated = hydrateMediaResource(resolved.row, { resourceType: mainType, resourceId })
          if (hydrated instanceof BaseResources && matchesMain(hydrated)) {
            item = hydrated
            sourcePageId = resolved.pageId
          }
        }
      }

      if (!item || !sourcePageId) {
        if (isCurrent()) notify.toast('error', '', t('common.mediaGroups.mainResourceNotFound'))
        return
      }
      if (!isCurrent()) return

      const sourceCapture: NovelActionSourceCapture = { scope, sourcePageId, isCurrent }
      await handleResourceActionWithSource(item, undefined, sourceCapture)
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
          if (r.code === 'VERSION_CONFLICT') { notify.toast('warning', '', t('common.mediaGroups.versionConflict')); return }
          notify.toast('error', '', r.message || t('common.mediaGroups.genericError'))
          return
        }
        showGroupMergeDialog.value = false
        mergeSourceGroups.value = []
        const g = await mg.fetchGroup(selectedGroup.value.id)
        if (g) selectedGroup.value = g
        mg.fetchGroups(currentPageId.value)
        mg.fetchUngrouped(currentPageId.value)
      } catch (e: any) {
        notify.toast('error', '', e?.message || t('common.mediaGroups.genericError'))
      } finally { groupMutating.value = false }
    }

    async function handleGroupSplit() {
      if (!selectedGroup.value || groupMutating.value) return
      if (selectedGroup.value.members.length <= 1) {
        notify.toast('warning', '', t('common.mediaGroups.cannotSplitSingle'))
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
          if (r.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
          else notify.toast('error', '', r.message || t('common.mediaGroups.genericError'))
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
      const group = selectedGroup.value
      if (!group || groupMutating.value) return
      const groupId = group.id
      const expectedVersion = group.version
      const pageId = currentPageId.value
      const confirmed = confirm(t('common.mediaGroups.confirmDissolve'))
      if (!confirmed) return
      groupMutating.value = true
      try {
        const r = await mg.dissolveGroup(groupId, expectedVersion)
        if (!r.ok) {
          if (r.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
          else notify.toast('error', '', r.message || t('common.mediaGroups.genericError'))
          return
        }
        if (currentPageId.value === pageId) {
          if (selectedGroup.value?.id === groupId && selectedGroup.value?.version === expectedVersion) {
            showGroupDetailPanel.value = false
            selectedGroup.value = null
          }
          mg.fetchGroups(pageId)
          mg.refreshUngrouped(pageId)
          mg.refreshPageUngrouped(pageId)
        }
      } finally { groupMutating.value = false }
    }

    function handleGroupCreated() {
      mg.fetchGroups(currentPageId.value)
      mg.refreshUngrouped(currentPageId.value)
      mg.refreshPageUngrouped(currentPageId.value)
    }

    // 第21阶段 Round 3：关闭/确认已由 BatchImportCoordinator 统一处理
    // （不再需要 closeBatchImportDialog / handleBatchImportConfirm）

    const handleBookmarkImportConfirm = async (bookmarks: ParsedBookmark[]) => {
      if (pageWrites.isPreparing() || !showBookmarkImportDialog.value) return
      if (bookmarks.length === 0) {
        notify.toast('warning', '提示', '请至少选择一个书签')
        return
      }

      const scope = captureBatchSaveScope()
      closeBookmarkImportDialog()
      const submitted = bookmarks.map(bookmark => ({ ...bookmark, tags: [...(bookmark.tags ?? [])] }))
      try {
        const result = await importIntoCurrentCollection(scope,
          path => typeof path === 'string' && path ? path : null,
          seen => {
            const resources: BaseResources[] = []
            for (const bookmark of submitted) {
              if (!bookmark.url || seen.has(bookmark.url)) continue
              seen.add(bookmark.url)
              resources.push(Website.fromJSON({
                id: crypto.randomUUID(),
                resourceType: 'website',
                name: bookmark.name || '未命名网站',
                description: '',
                resourcePath: bookmark.url,
                tags: bookmark.tags,
                visitedSessions: [],
                addedDate: new Date().toISOString(),
              }))
            }
            return { resources, failed: submitted.length - resources.length, unsupported: 0 }
          })
        if (!result || !isBatchSaveScopeCurrent(scope)) return
        const { added, failed } = result
        notify.toast(
          added > 0 ? 'success' : 'warning',
          added > 0 ? '导入成功' : '导入结果',
          added > 0
            ? '成功导入 ' + added + ' 个书签' + (failed > 0 ? '，' + failed + ' 个失败' : '')
            : '没有书签被导入（' + failed + ' 个失败）',
        )
      } catch (error) {
        if (!isBatchSaveScopeCurrent(scope)) return
        notify.toast('error', '导入失败', getBatchSaveErrorMessage(error, '保存书签失败'))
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

    // 当前右栏上下文唯一派生源。group/detail/folder 切换时保留同一临时请求，只有
    // null↔有效上下文的边沿申请/释放；useWorkspacePanels 保留显式关闭记忆优先级。
    const rightContextOwner = computed<'group-management' | 'resource-detail' | 'folder-recommendations' | null>(() => {
      if (showGroupDetailPanel.value && selectedGroup.value) return 'group-management'
      if (detailPanel.showDetailDialog.value && detailPanel.selectedItem.value) return 'resource-detail'
      if (folderRecContext.value !== null) return 'folder-recommendations'
      return null
    })
    watch(rightContextOwner, (owner, previousOwner) => {
      if (previousOwner === null && owner !== null) {
        requestWorkspacePanelOpen('right')
        if (workspaceRightOpen.value && workspaceBothOverlay.value) workspaceOverlaySide.value = 'right'
      }
      else if (previousOwner !== null && owner === null) releaseWorkspacePanelRequest('right')
    }, { flush: 'sync' })
    onBeforeUnmount(() => {
      if (rightContextOwner.value !== null) releaseWorkspacePanelRequest('right')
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
      workspaceRoot,
      resourceType, // 返回 computed，保持响应式
      captureWorkspaceTabState,
      restoreWorkspaceTabState,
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
      handleGroupContextMenu, groupSectionResources,
      handleGroupSectionSelect, handleGroupSectionContextMenu,
      handleGroupSectionMemberSelect, handleGroupSectionUngroupedSelect,
      showGroupContextMenu, groupContextMenuPos, groupMutating,
      showGroupMergeDialog, showGroupSplitDialog, mergeSourceGroups,
      showGroupAddMemberPicker, showGroupChangeMainPicker,
      addMemberSelected, addMemberRole, addMemberCompatibleRoles, addMemberCanConfirm, onAddMemberSelect, changeMainSelected, changeMainCandidates, changeMainCanConfirm,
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
      resourceLibraryActions,
      terminateGame,
      // PLAN-030：漫画查看器会话状态与方法（同一 ref / 同一函数，不复制第二份）
      showComicViewer: comicViewerSession.showComicViewer,
      currentAlbum: comicViewerSession.currentAlbum,
      pages: comicViewerSession.pages,
      currentPageIndex: comicViewerSession.currentPageIndex,
      closeComicViewer,
      handleComicViewerPageChange,
      // 小说阅读器相关
      showNovelReader,
      currentReadingNovel,
      isTextNovelReader,
      novelReaderDialog,
      ebookReaderDialog,
      novelReaderTitleId,
      novelReaderCloseErrorId,
      readerCloseError,
      handleTextReaderEscape,
      handleEbookReaderEscape,
      showEbookReaderV2,
      ebookReaderV2FilePath,
      novelReaderSession,
      novelReaderResolvedPath,
      epubReadingSession,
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
      textReaderRef,
      getTextReaderExitOwner,
      getSortSaveExitOwner,
      getMediaGroupWriteExitOwner,
      getPageExitOwners: () => [
        pageWrites.owner,
        getSortSaveExitOwner(),
        getMediaGroupWriteExitOwner(),
        getWorkspacePanelsExitOwner(),
        getTextReaderExitOwner(),
        ...Array.from(novelReaderSourceSessions, session => session.progressOwner.owner),
      ].filter(owner => owner !== null),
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
      // Round 23D 阶段一（第三个内部步骤）：专用文件夹树列 / 面包屑 / 树搜索适配层返回。
      resourceFolderTreeRows: treeRows,
      resourceFolderBreadcrumb,
      resourceFolderSearchActive,
      resourceFolderSearchRows,
      resourceFolderSearchLoading,
      resourceFolderSearchTruncated,
      resourceFolderSearchSkippedInvalid,
      resourceFolderTreeLabel: folderTreeLabel,
      handleResourceFolderTreeToggle,
      handleResourceFolderTreeNavigate,
      handleResourceFolderTreeSearch,
      handleResourceFolderTreeOpenWindow,
      handleResourceFolderTreeSearchHitClick,
      // Round 23D 阶段一内部第二个步骤：列表模式与网格/列表切换
      collectionViewMode,
      toggleGridList,
      // Round 23D 阶段二（第二个内部步骤）：类型范围胶囊（GRV LibraryPageFrame #categories 槽）
      showTypeCapsule,
      typeCapsuleScopes,
      typeCapsuleCurrentScope,
      handleTypeCapsuleNavigate,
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
      // Round 23D 阶段三（第一个内部步骤）：右下栏所在文件夹/资源包成员输入与事件回真实回调
      contextReference,
      contextParentFolderId,
      gameLaunchConfigGame,
      gameLaunchToolsEditorValue,
      gameLaunchToolsReadStatus,
      retryGameLaunchToolsRead,
      saveGameLaunchConfig,
      handleContextFolderOpen,
      handleContextGroupMemberSelect,
      shouldShowPreview,
      // 番剧详情页视频列表（用于替换视频页）
      isAnimeWithFolderVideos,
      playFolderVideo,
      handleFolderVideoOpenWith,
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
      pathUpdatePresentation,
      // 强制结束程序确认对话框相关
      showTerminateConfirmDialog,
      terminateDialog,
      resourceToTerminate,
      terminateResourceName,
      closeTerminateConfirmDialog,
      confirmTerminateGame,
      isGameSessionTerminationForbidden,
      shouldHideGameForceStopCardAction,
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
      rightContextOwner,
      handleFolderRecToggle,
      handleRecommendationSelect,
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
      getFolderTreeResourceInstance,
      getFolderTreeMediaCardType,
      getFolderTreeResourceMeta,
      handleFolderTreeResourceAction,
      handleFolderTreeResourceClick,
      handleFolderTreeResourceContextMenu,
      toggleFolderTreeResourceSelection,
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
      prepareResourceTrashContextMenuItems,
      prepareResourceOpenWithContextMenuItems,
      showResourceOpenWithDialog,
      resourceOpenWithDialogOperation,
      resourceOpenWithDialogBusy,
      resourceOpenWithDialogErrorKey,
      closeResourceOpenWithDialog,
      updateResourceOpenWithTemporaryChoice,
      handleOpenWithDialogChoice,
      gameProcessBindingDialogOperation,
      showGameProcessBindingDialog,
      closeGameProcessBindingDialog,
      handleGameProcessBindingSession,
      setGameProcessBindingCardElement,
      prepareExecutableContextMenuItems,
      prepareArchiveContextMenuItems,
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
      canAcceptResourceFilterInput: () => !workspaceTabDisposed,
      // 明确暴露 filteredItems 和 paginatedItems，确保模板能正确访问
      // 重要：使用 filterComposable.filteredGames（即 filteredItems），而不是 resourcePage.filteredItems
      // 因为 resourcePage.filteredItems 可能没有正确响应筛选变化
      filteredItems: filterComposable.filteredGames, // 直接使用筛选 composable 的结果
      paginatedItems: resourcePage.paginatedItems,
      // Round 5B：动态资源页空状态语义键（传给 BaseView 决定 folder/library/search/filter 插画）
      emptyStateKind,
      scopedEmptyStateConfig,
      // Round 5B-Fix 4：暴露文件夹窗口作用域状态（模板需据此隐藏推荐区域）
      isFolderWindow,
      // 编辑对话框相关
      ResourceClass,
      menuEditResourceClass,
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
      folderPickerSaving,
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
      pendingCreateParentFolderName,
      folderDialogSaving,
      openFolderDialogFromPicker,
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
      handleDeleteWithPreview,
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
      workspaceLeftVisible,
      workspaceRightVisible,
      workspaceRightOverlay,
      workspaceLayoutPressure,
      setWorkspaceHostWidth,
      setWorkspaceViewportMode,
      onWorkspaceLeftToggle,
      setWorkspaceLeftOpen,
      setWorkspaceRightOpen,
      getWorkspacePanelsExitOwner,
      onRightPanelToggle,
      // Round 4C：页面级共享页头（pageConfig 驱动）
      pageHeaderTitle,
      pageHeaderDescription,
      pageHeaderIcon,
      // Round 4C：页面内 FilterSidebar 数据镜像与事件转发
      pageFilterData,
      pageFilterLoading,
      filterPresentation,
      filterPresentationScopeKey,
      publishFilterData,
      dispatchFilterSelect,
      dispatchFilterExclude,
      dispatchFilterClear,
      getResourceLibraryCardMeta,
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
          { key: 'batchDelete', icon: 'trash', label: i18n.global.t('common.resourceTrash.batchRemoveRecords') as string },
        ]
        baseView.showContextMenuHandler(event, item, batchItems)
        return
      }

      const descriptor = registeredResourceInstanceDescriptor(item)
      const staticItems = descriptor?.resourceClass?.contextMenuItems
      if (!descriptor || !Array.isArray(staticItems) || staticItems.length === 0) return

      // Each card owns a fresh recursive projection from its registered runtime class.
      let dynamicItems = cloneResourceContextMenuItems(staticItems)
      const projectExecutableMenu = (this as any).prepareExecutableContextMenuItems
      if (typeof projectExecutableMenu === 'function') {
        dynamicItems = projectExecutableMenu(item, descriptor, dynamicItems)
      }
      const rawType = BaseResources.extractPrimitiveValue(item.resourceType?.value ?? item.resourceType)
      if (typeof rawType === 'string' && normalizeMediaResourceIdentity(rawType) === 'novel') {
        const rawNovelPath = BaseResources.extractPrimitiveValue(
          item.resourcePath?.value || item.filePath?.value || item.resourcePath || item.filePath,
        )
        const isEpub = classifyNovelFile(typeof rawNovelPath === 'string' ? rawNovelPath : '') === 'epub'
        const filterNovelV2 = (entries: any[]): any[] => entries.flatMap((entry) => {
          if (entry?.key === 'read-v2') return isEpub ? [{ ...entry, label: '使用 EPUB 阅读器 V2' }] : []
          if (Array.isArray(entry?.children)) return [{ ...entry, children: filterNovelV2(entry.children) }]
          return [entry]
        })
        dynamicItems = filterNovelV2(dynamicItems)
      }
      if (typeof rawType === 'string' && isFavoritableResourceType(rawType) &&
          !dynamicItems.some(menuItem => menuItem.key === 'toggleFavorite')) {
        const primaryKeys = new Set(['launch', 'terminate', 'open', 'play', 'read', 'read-v2', 'visit'])
        const primaryIndex = dynamicItems.findIndex(menuItem => primaryKeys.has(menuItem.key))
        const detailIndex = dynamicItems.findIndex(menuItem => menuItem.key === 'detail')
        const insertAt = primaryIndex >= 0 ? primaryIndex + 1 : Math.max(0, detailIndex + 1)
        dynamicItems.splice(insertAt, 0, {
          key: 'toggleFavorite',
          icon: isResourceFavorited(item) ? 'star-filled' : 'star-outline',
          label: i18n.global.t(isResourceFavorited(item) ? 'home.favoriteToggleOn' : 'home.favoriteToggleOff') as string,
        })
      }

      const prepareOpenWithMenu = (this as any).prepareResourceOpenWithContextMenuItems
      if (typeof prepareOpenWithMenu === 'function') {
        dynamicItems = prepareOpenWithMenu(item, dynamicItems, event)
      }

      const prepareArchiveMenu = (this as any).prepareArchiveContextMenuItems
      if (typeof prepareArchiveMenu === 'function') {
        const projectedArchiveItems = prepareArchiveMenu(item, dynamicItems)
        if (!projectedArchiveItems) return
        dynamicItems = projectedArchiveItems
      }

      if (scraperTableForResource(item)) {
        dynamicItems.push({ key: 'scraper', icon: 'import', label: '刮削' })
      }
      dynamicItems.push({ key: 'manageCategories', icon: 'category-center', label: i18n.global.t('categories.contextMenu.manage') as string })

      const pfid = BaseResources.extractPrimitiveValue(item.parentFolderId)
      const hasParent = pfid != null && String(pfid) !== ''
      if (hasParent) {
        dynamicItems.push(
          { key: 'moveToFolder', icon: 'folder-open', label: '移动到文件夹' },
          { key: 'unassignFromFolder', icon: 'unlock', label: '解除文件夹归属' },
        )
      } else {
        dynamicItems.push({ key: 'assignToFolder', icon: 'folder', label: '加入文件夹' })
      }
      const prepareTrashItems = (this as any).prepareResourceTrashContextMenuItems
      if (typeof prepareTrashItems === 'function') {
        dynamicItems = prepareTrashItems(item, dynamicItems)
      }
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
    updateFilterData() {
      if (!this.canAcceptResourceFilterInput()) return
      this.publishFilterData(this.filterComposable.getFilterData())
    },
    handleFilterEvent(event, data) {
      if (!this.canAcceptResourceFilterInput()) return
      const filters = this.filterComposable
      const key = typeof data === 'string' ? data : data?.filterKey
      if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(filters.filterStates, key)) return
      const suffix = key.charAt(0).toUpperCase() + key.slice(1)
      let method: string
      switch (event) {
        case 'filter-select': method = `filterBy${suffix}`; break
        case 'filter-exclude': method = `excludeBy${suffix}`; break
        case 'filter-clear': method = `clear${suffix}Filter`; break
        default: return
      }
      if (event !== 'filter-clear' && (typeof data !== 'object' || data === null || typeof data.itemName !== 'string')) return
      if (!Object.prototype.hasOwnProperty.call(filters, method) || typeof filters[method] !== 'function') return
      if (event === 'filter-clear') filters[method]()
      else filters[method](data.itemName)
      this.updateFilterData()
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

.grv-media-card--non-terminable :deep(.media-overlay) {
  display: none;
}

// Keep the scope and disclosure together; no second query or panel state.
.grv-scope-controls {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  width: 100%;
  min-width: 0;
}

.grv-scope-controls :deep(.type-capsule-bar) {
  flex: 0 1 auto;
}

.grv-scope-controls :deep(.resource-filter-summary) {
  flex: 1 1 14rem;
  padding: 0;
  border: 0;
  background: transparent;
}

// Active heading, clear action and chips share available width, while the
// disclosure and its candidates keep their own full-width region below.
.grv-scope-controls :deep(.resource-filter-summary:not(.resource-filter-summary--idle)) {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
}

.grv-scope-controls :deep(.resource-filter-summary:not(.resource-filter-summary--idle) .resource-filter-summary__heading) {
  display: contents;
}

.grv-scope-controls :deep(.resource-filter-summary__conditions) {
  flex: 1 1 auto;
}

.grv-scope-controls :deep(.resource-filter-summary:not(.resource-filter-summary--idle) .resource-filter-summary__tag-options) {
  flex: 1 0 100%;
}

// Retain the accessible section name without an empty visual heading row.
.grv-scope-controls :deep(.resource-filter-summary--idle .resource-filter-summary__heading) {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.grv-scope-controls :deep(.resource-filter-summary--idle .resource-filter-summary__conditions) {
  display: none;
}

.generic-resource-workspace :deep(.library-page-frame__categories) {
  margin: 0;
  padding: var(--spacing-sm) var(--workspace-gutter, 1.25rem);
  overflow: visible;
}

// The toolbar already groups actions by purpose. Let those groups share a row
// whenever their real content fits instead of forcing three rows below 800px.
.generic-resource-workspace :deep(.grm-desktop-toolbar__grid) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-xs) var(--spacing-sm);
}

.generic-resource-workspace :deep(.grm-desktop-toolbar__group--primary),
.generic-resource-workspace :deep(.grm-desktop-toolbar__group--secondary) {
  flex: 0 1 auto;
  justify-content: flex-start;
  max-width: 100%;
}

.generic-resource-workspace :deep(.grm-desktop-toolbar__group--search) {
  flex: 1 1 12rem;
}

.generic-resource-workspace :deep(.grm-desktop-toolbar__search) {
  max-width: none;
}

.generic-resource-workspace :deep(.grm-desktop-toolbar__layout) {
  margin-inline-end: 0;
}

.generic-resource-workspace :deep(.app-page-header__text) {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--spacing-xs) var(--spacing-sm);
}

.generic-resource-workspace :deep(.app-page-header__desc) {
  margin: 0;
}

// Match the shell's themed overlay close control without adding a close owner.
.grv-right-context-close {
  appearance: none;
  display: inline-grid;
  place-items: center;
  flex: 0 0 max(2.75rem, 44px);
  width: max(2.75rem, 44px);
  height: max(2.75rem, 44px);
  padding: 0;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
  // State changes are immediate, including when reduced motion is requested.
  transition: none;
}

.grv-right-context-close:hover {
  border-color: var(--border-color-strong);
  background: var(--bg-input-hover);
  color: var(--text-primary);
}

.grv-right-context-close:focus-visible {
  outline: 0.1875rem solid var(--color-primary);
  outline-offset: 0.125rem;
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
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.generic-resource-workspace.adaptive-workspace-shell {
  --workspace-gap: clamp(0.5rem, 1vw, 0.75rem);
}

@media (max-width: 50rem) {
  .generic-resource-workspace.adaptive-workspace-shell {
    --workspace-gap: 0.5rem;
  }
}

.generic-resource-workspace :deep(.adaptive-workspace-shell__main) {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.generic-resource-workspace :deep(.library-page-frame) {
  position: relative;
  height: 100%;
  min-width: 0;
  min-height: 0;
  border-radius: var(--radius-xl);
}

.generic-resource-workspace :deep(.library-page-frame)::before,
.grv-left-column::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0;
  box-sizing: border-box;
  border-radius: inherit;
  pointer-events: none;
}

.generic-resource-workspace.adaptive-workspace-shell :deep(.adaptive-workspace-shell__panel--right:not(.adaptive-workspace-shell__panel--overlay)) {
  position: relative;
  border-radius: var(--radius-xl);
}

.generic-resource-workspace.adaptive-workspace-shell :deep(.adaptive-workspace-shell__panel--right:not(.adaptive-workspace-shell__panel--overlay))::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0;
  box-sizing: border-box;
  border-radius: inherit;
  pointer-events: none;
}

.generic-resource-workspace :deep(.grv-right-context-panel.resource-context-panel) {
  border: 0;
  padding: 0;
  background: transparent;
  box-shadow: none;
  backdrop-filter: none;
}

.generic-resource-workspace :deep(.adaptive-workspace-shell__panel--left) {
  overflow: hidden;
  scrollbar-gutter: stable;
}

.generic-resource-workspace :deep(.library-page-frame__body),
.generic-resource-workspace :deep(.library-page-frame__main) {
  height: 100%;
}

// 左栏保持一个共享 panel，但树和筛选器各自拥有清晰、局部的滚动边界。
.grv-left-column {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  gap: 0.5rem;
  border-radius: var(--radius-xl);
}

.grv-left-column :deep(.resource-library-folder-tree) {
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
  overflow: hidden;
}

.grv-left-column :deep(.grm-desktop-filter) {
  flex: 0 1 auto;
  width: 100%;
  min-height: 0;
  max-height: 42%;
  overflow-x: hidden;
  overflow-y: auto;
}

.grv-left-column :deep(.resource-library-folder-tree:has(> .resource-library-folder-tree__body > .resource-library-folder-tree__state)) {
  flex: 0 0 auto;
}

.grv-left-column :deep(.resource-library-folder-tree:has(> .resource-library-folder-tree__body > .resource-library-folder-tree__state) .resource-library-folder-tree__state) {
  min-height: 44px;
  padding: var(--spacing-xs) var(--spacing-sm);
  line-height: var(--line-height-base);
  white-space: normal;
}

.grv-left-column :deep(.resource-library-folder-tree:has(> .resource-library-folder-tree__body > .resource-library-folder-tree__state) + .grm-desktop-filter) {
  flex: 1 1 auto;
  max-height: none;
}

// resource-content 是现有 drop zone 宿主；只在资源工作区根下收敛高度和滚动。
.resource-content {
  flex: 1 1 auto;
  display: block;
  min-width: 0;
  min-height: 0;
  height: auto;
  overflow-x: hidden;
  overflow-y: auto;
  padding: var(--spacing-sm) clamp(var(--spacing-md), 2vw, var(--spacing-xl));
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--bg-page) 88%, var(--bg-card));
  cursor: default;

  &:hover {
    background: color-mix(in srgb, var(--bg-page) 82%, var(--bg-card));
  }

  &.drag-over {
    position: relative;
    border: 2px dashed var(--color-primary);
    background: var(--color-primary-soft);

    &::before {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: inherit;
      background: color-mix(in srgb, var(--color-primary) 12%, transparent);
      z-index: 1;
      pointer-events: none;
    }

    &::after {
      content: '松开鼠标添加资源';
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      z-index: 2;
      max-width: calc(100% - 2rem);
      padding: var(--spacing-sm) var(--spacing-lg);
      border-radius: var(--radius-md);
      background: var(--color-primary);
      color: var(--text-on-accent, var(--bg-card));
      font-size: var(--font-size-md);
      font-weight: var(--font-weight-semibold);
      pointer-events: none;
      white-space: nowrap;
      text-overflow: ellipsis;
      overflow: hidden;
    }
  }
}

.generic-resource-workspace :deep(.base-view),
.generic-resource-workspace :deep(.base-view-content),
.generic-resource-workspace :deep(.content-wrapper) {
  min-width: 0;
  min-height: 0;
  height: 100%;
}

.generic-resource-workspace :deep(.base-view-content),
.generic-resource-workspace :deep(.content-wrapper) {
  overflow: hidden;
}

@media (max-height: 640px) {
  .generic-resource-workspace :deep(.adaptive-workspace-shell__main) {
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior-y: contain;
  }

  .generic-resource-workspace :deep(.library-page-frame) {
    flex: 0 0 auto;
    height: auto;
    min-height: 100%;
    overflow: visible;
  }

  .generic-resource-workspace :deep(.library-page-frame__body),
  .generic-resource-workspace :deep(.library-page-frame__main) {
    flex: 0 0 auto;
    height: auto;
    min-height: 0;
    overflow: visible;
  }

  .generic-resource-workspace :deep(.base-view),
  .generic-resource-workspace :deep(.base-view-content),
  .generic-resource-workspace :deep(.content-wrapper) {
    flex: 0 0 auto;
    height: auto;
    min-height: 0;
    overflow: visible;
  }

  .generic-resource-workspace :deep(.base-view .content-wrapper > .resource-content) {
    flex: 0 0 auto;
    height: auto;
    overflow: visible;
  }

  // Let the empty state size the area while keeping the drop target underneath it.
  .generic-resource-workspace :deep(.base-view .content-wrapper > .resource-content:has(+ .fun-empty-state)) {
    position: absolute;
    inset: 0;
  }

  .generic-resource-workspace :deep(.base-view .content-wrapper > .fun-empty-state) {
    position: relative;
    inset: auto;
  }

  .generic-resource-workspace :deep(.base-view .content-wrapper > .fun-empty-state .base-view-empty-state-illustration) {
    inline-size: clamp(4rem, 14vh, 7rem);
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

/* The reader shells own their modal boundary and layout. */
.novel-reader-overlay {
  position: fixed;
  inset: 0;
  z-index: calc(var(--z-modal, 1050) + 10);
  display: grid;
  place-items: center;
  box-sizing: border-box;
  padding: clamp(8px, 2vw, 16px);
  background: var(--bg-overlay);
}

.novel-reader-content {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: min(100%, 76rem);
  height: min(100%, 58rem);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--reader-accent-line);
  border-radius: var(--radius-xl);
  background: var(--reader-chrome);
  color: var(--text-primary);
  box-shadow: var(--surface-sheet-shadow, var(--shadow-lg));
}

.novel-reader-content--text {
  max-width: 1100px;
  max-height: 900px;
}

.reader-header {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 8px var(--reader-inset);
  border-block-end: 1px solid var(--reader-accent-line);
  background: var(--reader-chrome);
}

.reader-title {
  flex: 1 1 auto;
  min-width: 0;
}

.reader-title h3,
.reader-author {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reader-author {
  margin: 2px 0 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.35;
}

.reader-controls { flex: none; }

.btn-close-reader {
  display: inline-grid;
  place-items: center;
  box-sizing: border-box;
  width: var(--control-min-block-size);
  height: var(--control-min-block-size);
  padding: 0;
  border: 1px solid var(--reader-line);
  border-radius: var(--radius-md);
  background: var(--reader-group);
  color: var(--text-primary);
  cursor: pointer;
}

.btn-close-reader:hover { background: var(--action-secondary-hover); border-color: var(--color-primary); }
.btn-close-reader:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.btn-close-reader .btn-icon { display: inline-flex; line-height: 1; }

.reader-close-error {
  flex: 0 0 auto;
  margin: 0;
  padding: 8px var(--reader-inset);
  border-block-end: 1px solid var(--reader-line);
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.reader-content,
.reader-content-wrapper,
.reader-content-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.reader-content,
.reader-content-wrapper { flex: 1 1 auto; }

.reader-content-wrapper {
  grid-template-columns: clamp(10.5rem, 24%, 16rem) minmax(0, 1fr);
}

.ebook-reader-v2-content { background: var(--reader-stage); }

.chapter-navigation-sidebar {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  margin: var(--reader-inset) 0 var(--reader-inset) var(--reader-inset);
  overflow: hidden;
  border: 1px solid var(--reader-line);
  border-radius: var(--radius-md);
  background: var(--reader-chrome);
}

.chapter-nav-header {
  flex: none;
  padding: 10px 12px;
  border-block-end: 1px solid var(--reader-line);
}

.chapter-nav-header h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
}

@media (max-width: 42rem) {
  .reader-content-wrapper {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(5rem, 25%) minmax(0, 1fr);
  }
  .chapter-navigation-sidebar {
    margin: var(--reader-inset) var(--reader-inset) 0;
  }
}

@media (max-height: 479px) {
  .novel-reader-content--text .reader-content--text {
    display: flex;
    overflow: auto;
    overscroll-behavior: contain;
  }

  .novel-reader-content--text .reader-content--text :deep(.text-reader) {
    height: auto;
    min-height: 100%;
    overflow: visible;
  }

  .novel-reader-content--text .reader-content--text :deep(.text-content) {
    flex: 0 0 auto;
    min-height: 16rem;
    overflow: visible;
  }
}

/* Shared modal and action components own the sheet and controls. */
.resource-terminate-dialog__question {
  margin: 0;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.resource-terminate-dialog__warning {
  margin: var(--spacing-md) 0 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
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
  color: var(--action-accent-fg);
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

<style src="../styles/components/reader-workspace.css"></style>
