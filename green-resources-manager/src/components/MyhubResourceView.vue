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
      :left-label="$t('views.resourceLibraryAggregate.leftPanelLabel')"
      :right-label="$t('views.resourceLibraryAggregate.rightPanelLabel')"
      @update:left-open="onWorkspaceLeftToggle"
      @update:right-open="onRightPanelToggle"
    >
      <template #header>
        <AppPageHeader
          layout="page"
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
              <div v-if="scopeActions.length || canOpenCatalog" class="grv-scope-actions">
                <AppButton
                  v-for="item in scopeActions"
                  :key="item.action"
                  type="secondary"
                  size="sm"
                  variant="soft"
                  :disabled="'disabled' in item && Boolean(item.disabled)"
                  @click="handleButtonClick(item)"
                >
                  <AppIcon v-if="item.icon" :name="item.icon" decorative size="14" />
                  {{ item.label }}
                </AppButton>
                <AppButton v-if="canOpenCatalog" data-testid="catalog-open" type="secondary" size="sm"
                  variant="soft" icon="clipboard" aria-haspopup="dialog" :aria-expanded="catalogOpen" @click="openCatalog">
                  整理
                </AppButton>
              </div>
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

    <template #toolbar-secondary>
      <AppButton v-if="isMultiSelectMode && selectedItems.size && canOpenDossierStudio()" type="secondary" size="sm" variant="soft"
        @click="openBatchDossier">{{ studioText('entry') }}</AppButton>
      <AppSegmentedControl
        v-if="showLibraryCoverFit"
        v-model="libraryCoverFit"
        :options="libraryCoverFits.map(value => ({
          value,
          label: $t('common.mediaCoverFit.' + value),
          testId: 'resource-cover-fit-' + value,
        }))"
        :aria-label="$t('common.mediaCoverFit.label')"
        size="sm"
        pressed
      />
      <ResourceViewOptions :model-value="viewMode === 'groups' ? null : collectionViewMode" @update:model-value="setCollectionViewMode" />
      <AppButton v-if="creatorFilter" type="secondary" size="sm" variant="soft" @click="creatorFilter = null">
        {{ $t('common.resourceView.clearCreator', { name: creatorFilter.name }) }}
      </AppButton>
    </template>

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
        v-if="viewMode !== 'groups' && mountCollection"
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
        <template #item="{ item, viewMode: itemViewMode }">
          <MediaCard
            :key="item.id?.value || item.id"
            :ref="element => setGameProcessBindingCardElement(item, element)"
            :class="{
              'grv-media-card--non-terminable': shouldHideGameForceStopCardAction(item),
              'grv-media-card--deferred': itemViewMode === 'grid',
            }"
            :masonry="itemViewMode === 'masonry'"
            :cover-identity="coverIdentity(item)"
            :masonry-cover-fit="showLibraryCoverFit ? libraryCoverFit : 'cover'"
            :masonry-favorite="canFavoriteCard(item)"
            :favorite-pending="cardFavorite.pending.has(coverIdentity(item))"
            @creator-click="handleCreatorClick"
            @favorite-toggle="toggleCardFavorite(item)"
            @masonry-menu="resourceLibraryActions.onResourceContextMenu($event, item)"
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
            :data-library-cover-shape="getLibraryCoverShape(getFolderTreeMediaCardType(item))"
            :data-library-cover-fit="showLibraryCoverFit ? libraryCoverFit : undefined"
            :resource-library-meta="getResourceLibraryCardMeta(item)"
            :group-badge="getGroupBadge(item)"
            :group-badge-id="getGroupBadgeId(item)"
            show-resource-menu
            role="button"
            tabindex="0"
            data-quicklook-selectable="true"
            :data-quicklook-current="selectedItem === item ? 'true' : undefined"
            :data-quicklook-key="quickLookResourceKey(item) || undefined"
            @keydown.capture="handleQuickLookKeydown($event, item)"
            @click="handleQuickLookRootClick($event, item)"
            @contextmenu.prevent="resourceLibraryActions.onResourceContextMenu($event, item)"
            @action="resourceLibraryActions.onResourceAction"
            @toggle-select="toggleSelectItem(item)"
            @tag-click="handleTagClick"
            @group-badge-click="handleGroupBadgeClick"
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
                    :data-library-cover-shape="getLibraryCoverShape(getFolderTreeMediaCardType(resource))"
                    :data-library-cover-fit="showLibraryCoverFit ? libraryCoverFit : undefined"
                    :resource-library-meta="getFolderTreeResourceMeta(resource)"
                    :show-resource-menu="Boolean(getFolderTreeResourceInstance(resource))"
                    role="button"
                    tabindex="0"
                    data-quicklook-selectable="true"
                    :data-quicklook-current="selectedItem === (getFolderTreeResourceInstance(resource) || resource) ? 'true' : undefined"
                    @click="handleFolderTreeResourceClick(resource, $event)"
                    @keydown.capture="handleFolderTreeQuickLookKeydown($event, resource)"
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
        :disguise-mode="filterPresentation.getDisguiseMode()"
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
      <div v-else class="empty-grid" :class="{ 'is-dragging': isDragOver }"></div>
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
            :media-bookmarks-enabled="!isFolderWindow"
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
            @tag-click="handleDetailTagClick"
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
            :editable="canEditSelectedMediaGroup"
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
      :enable-custom-category-selection="true"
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
      :enable-custom-category-selection="false"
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
      :resumed-page-index="comicResumedPageIndex"
      :bound-album-id="isFolderWindow ? null : comicBoundAlbumId"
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
        role="dialog"
        aria-modal="true"
        :aria-labelledby="novelReaderTitleId"
        :aria-describedby="readerCloseError ? novelReaderCloseErrorId : undefined"
        tabindex="-1"
        @keydown.capture="handleNovelReaderEscape"
        @click.stop
      >
        <div class="reader-header">
          <div class="reader-identity">
            <span class="reader-identity-mark"><AppIcon :name="isTextNovelReader ? 'novel' : 'file'" decorative size="19" /></span>
            <div class="reader-title">
              <h3 class="reader-heading" :id="novelReaderTitleId" :title="getNovelName(currentReadingNovel)">{{ getNovelName(currentReadingNovel) }}</h3>
              <p v-if="getNovelAuthor(currentReadingNovel)" class="reader-author">{{ getNovelAuthor(currentReadingNovel) }}</p>
            </div>
          </div>
          <div class="reader-controls">
            <button class="btn-close-reader" @click="closeNovelReader" title="关闭阅读器" aria-label="关闭阅读器">
              <span class="btn-icon"><AppIcon name="close" decorative size="14" /></span>
            </button>
          </div>
        </div>
        <p v-if="readerCloseError" :id="novelReaderCloseErrorId" class="reader-close-error" role="alert" aria-live="assertive">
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
    :is-leaf="isFolderDeletePreviewLeaf(deletePreview)"
    :preview="deletePreview"
    :loading-preview="deletePreviewLoading"
    :error-msg="deletePreviewError"
    :confirming="deleteConfirming"
    @cancel="cancelDelete"
    @confirm="handleDeleteConfirm"
  />

  <CatalogWorkspace v-if="catalogSupported" v-model:open="catalogOpen" :after-tags-commit="refreshCatalogTags" />

  <!-- Phase 16: HTML-based group context menu (i18n) -->
  <div v-if="showGroupContextMenu" ref="groupContextMenuElement" class="group-context-menu" :style="{ position: 'fixed', left: groupContextMenuPos.x + 'px', top: groupContextMenuPos.y + 'px', zIndex: 9999, background: 'var(--bg-popover)', color: 'var(--text-primary)', border: '1px solid var(--border-color, #e2e8f0)', borderRadius: '8px', boxShadow: '0 4px 16px rgba(0,0,0,.15)', padding: '6px 0', minWidth: '180px', maxWidth: 'calc(100vw - 16px)', maxHeight: 'calc(100vh - 16px)', overflowY: 'auto', overscrollBehavior: 'contain', boxSizing: 'border-box' }" @click.stop @mouseleave="closeGroupContextMenu">
    <div v-for="item in groupContextMenuItems" :key="item.a||'sep'" @click="item.a && handleGroupContextAction(item.a)" :style="{padding:'6px 14px',cursor:item.a?'pointer':'default',fontSize:'13px',color:item.danger?'color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary))':item.type==='sep'?'transparent':(item.a?'var(--text-primary)':'transparent'),borderTop:item.type==='sep'?'1px solid rgba(128,128,128,.15)':'none',margin:item.type==='sep'?'3px 0':'0'}">{{ item.type === 'sep' ? '' : item.l }}</div>
  </div>
</template>

<script lang="ts">
import MyhubResourceViewSetup from './MyhubResourceViewSetup'

export default MyhubResourceViewSetup
</script>

<style scoped lang="scss" src="./myhub-resource-view/MyhubResourceView.scss"></style>

<style src="../styles/components/reader-workspace.css"></style>
