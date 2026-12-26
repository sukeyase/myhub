import CatalogWorkspace from './catalog/CatalogWorkspace.vue'
import { hasCatalogTools, type CatalogRef } from '../services/catalogClient'
import AppSegmentedControl from './common/AppSegmentedControl.vue'
import { authorizeNewResourceSource, captureLibrarySession } from '../services/librarySession'
import ResourceViewOptions from './resource-library/ResourceViewOptions.vue'
import { defaultResourceViewMode, useResourceViewPreference, type ResourceViewMode } from '../composables/useResourceViewPreference'
import { useResourceCardFavorite } from '../composables/useResourceCardFavorite'
import { canOpenDossierStudio, dossierEntity, dossierStudioRequest, getDossierMenuFocus, openDossierEntity, openDossierStudio, studioMenuAction, studioText } from './dossier/dossierStudio'
import type { DossierEntity } from '../types/dossiers'
import { navigateToEditorialFacet, navigateToFacet } from '../utils/facetRoute'
import { matchesEditorialCreator, type EditorialCreatorSelection } from './media-card/editorialCredit'
import { chooseImageResourceCover, readImageResourceEntries } from '../utils/imageResourceEntries'
import { defineComponent, ref, shallowRef, computed, onMounted, onBeforeUnmount, watch, toRefs, getCurrentInstance, nextTick, toRaw, h, type ComponentInjectOptions, type ComponentOptionsMixin, type ExtractPropTypes, type RenderFunction, type SetupContext, type SlotsType } from 'vue'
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
import { useResourceFolderActions } from '../composables/useResourceFolderActions'
import { useResourceLibraryActions, type FolderContextMenuPayload, type ResourceActionOptions } from '../composables/useResourceLibraryActions'
import {
  isBasicExtractArchiveFile,
  isValidArchiveSourcePath,
  useArchive,
  type ArchiveItem,
  type ArchiveOperationResult,
} from '../composables/useArchive'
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
import type { ActionExecutionResult } from '../utils/ResourceActionHandlers'
import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'
import { classifyNovelFile } from '../constants/novelExtensions'
import { executeResourceFolderAction } from '../utils/genericResourceFolderAction'
import { recordActivityFromParts } from '../services/ResourceActivityService'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'
import type { ResourceFieldEditGuard, ResourceSaveGuard } from '../types/resourceEdit'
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
import type { FolderWindowScope, ResourceFolderData } from '../types/ResourceFolder'
import type { HomeContextFolderCrumb } from '../composables/useHomeContextFolder'
import type { HomeGroupMemberSelection } from '../composables/useHomeContextGroup'
import { categoryMemberRefFromItem, categoryMemberRefsFromItems } from '../utils/categoryMemberRef'
import { applyImportedCategoryMemberships } from '../services/category-import-link'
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
import { calculateAndUpdateResourceSize, updateResourceSize } from '../utils/ResourceSizeService.ts'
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
import { useQuickLookContext } from '../composables/useQuickLookContext'
import { hasBlockingShortcutOverlay, isNestedQuickLookInteractiveTarget } from '../utils/quickLookShortcutGuards'
import { useMyhubFilterBridge } from './myhub-resource-view/useMyhubFilterBridge'
import { useMyhubResourceWriteScope } from './myhub-resource-view/useMyhubResourceWriteScope'
import { getBatchSaveErrorMessage, useMyhubBulkActions } from './myhub-resource-view/useMyhubBulkActions'
import { useMyhubMediaGroupActions } from './myhub-resource-view/useMyhubMediaGroupActions'
import { useMyhubMediaGroupReadProjection } from './myhub-resource-view/useMyhubMediaGroupReadProjection'
import { useMediaGroupCardBadges } from '../composables/useMediaGroupCardBadges'
import { foldRepeatedStillMembers } from '../utils/foldRepeatedStillMembers'
import { useMyhubFolderState } from './myhub-resource-view/useMyhubFolderState'
import { useMyhubFolderCoordinator } from './myhub-resource-view/useMyhubFolderCoordinator'
import { useMyhubScraper } from './myhub-resource-view/useMyhubScraper'
import { useMyhubResourceActionDispatch, type MyhubExecutableMenuActionSnapshot, type MyhubNovelActionSourceCapture, type MyhubResourceMenuMutationTarget, type MyhubResourceOpenWithActionSnapshot } from './myhub-resource-view/useMyhubResourceActionDispatch'
import { useMyhubReaderSessions, type MyhubNovelReaderSourceSession } from './myhub-resource-view/useMyhubReaderSessions'
import { useMyhubEnrichmentJobs } from './myhub-resource-view/useMyhubEnrichmentJobs'
import { emitRendererEvent } from '../services/rendererEventBus'
import { useResourceCollection } from '../composables/useResourceCollection'
import { buildCategoryLocation } from '../utils/categoryRoute'
import { readMediaResourceRows, hydrateMediaResource, mediaResourceKey } from '../utils/mediaResourceHydration'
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
import { useInlineFolderMutationRefresh } from '../composables/useInlineFolderMutationRefresh'
// Phase 16: Media groups
import GroupCreateDialog from './GroupCreateDialog.vue'
import GroupMergeConfirmDialog from './GroupMergeConfirmDialog.vue'
import GroupSplitDialog from './GroupSplitDialog.vue'
import MediaGroupDetailPanel from './MediaGroupDetailPanel.vue'
import { useMediaGroups, type MediaGroupWriteExitOwner } from '../composables/useMediaGroups'
import type { MediaGroupData } from '../types/MediaGroup'
import { applyMediaCoverUpdate } from '../utils/applyMediaCoverUpdate'
import { canOpenCoverStudio, resourceCoverTarget } from '../composables/useCoverOverride'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import { openUnifiedCoverStudio } from '../composables/useUnifiedCoverStudio'
import { normalizeMediaResourceIdentity, resolveMediaPageId, getCompatibleRolesForAddMember, getCompatibleRoles, canOwnManualMediaGroup, canViewMediaGroupsForResourcePage, isAnimatedGifResource } from '../utils/mediaResourceIdentity'
import { mediaCardTypeForResource, resolveChildInstances } from '../utils/resourceTypeRegistry'

type TextReaderExitOwner = Pick<UseTextReading, 'prepareExit' | 'abortExit' | 'commitExit'>
type TextReaderModalOwner = TextReaderExitOwner & { handleLocalEscape?: () => boolean }
type ResourceViewContextMenuProxy = {
  handleContextMenu?: (event: MouseEvent, resource: BaseResources) => void
  handleFolderCardContextMenu?: (payload: FolderContextMenuPayload) => void
}
let nextNovelReaderDialogId = 0

// 刮削数据专有字段，不写入主存档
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
type ResourceClassConfig = (typeof resourceClassMap)[string]

function ownResourceClassConfig(resourceType: string): ResourceClassConfig | undefined {
  return Object.prototype.hasOwnProperty.call(resourceClassMap, resourceType)
    ? resourceClassMap[resourceType]
    : undefined
}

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

function resourceOpenWithPath(resource: object, kind: ResourceOpenWithKind, episodePath?: string): string | null {
  if (episodePath !== undefined) return episodePath.trim() ? episodePath : null
  const resourcePath = Reflect.get(resource, 'resourcePath')
  const filePath = Reflect.get(resource, 'filePath')
  const resourcePathValue = resourcePath instanceof ResourceField ? resourcePath.value : resourcePath
  const filePathValue = filePath instanceof ResourceField ? filePath.value : filePath
  const raw = kind === 'website'
    ? BaseResources.extractPrimitiveValue(resourcePathValue)
    : BaseResources.extractPrimitiveValue(resourcePathValue ?? filePathValue)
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

const resourceViewEmits: ['filter-data-updated', 'workspace-ready'] = ['filter-data-updated', 'workspace-ready']
const resourceViewProps = {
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
  }

type MyhubResourceViewSetupProps = ExtractPropTypes<typeof resourceViewProps>
type MyhubResourceViewSetupBindings = Exclude<ReturnType<typeof setupResourceView>, RenderFunction>
type ResourceViewMethodThis = { $refs: { baseView?: unknown } }
type ResourceGroupContextMenuItem = { l?: string; a?: string; type?: 'sep'; danger?: boolean }

const resourceViewComponents = {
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
    ResourceViewOptions,
    CatalogWorkspace,
    AppSegmentedControl,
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
  }
const coverMenuPreviews = new WeakMap<object, string>()

const resourceViewMethods = {
    handleContextMenu(this: ResourceViewMethodThis, event: MouseEvent, item: any) {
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
        if (canOpenDossierStudio()) batchItems.push({ ...studioMenuAction(), key: 'batchDossier' })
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

      if (canOpenCoverStudio() && resourceCoverTarget(rawType, BaseResources.extractPrimitiveValue(item.id))) {
        const detail = dynamicItems.findIndex(entry => entry.key === 'detail')
        const coverAction = { key: 'change-cover', icon: 'manga', label: '更换封面' }
        const trigger = event.currentTarget instanceof Element ? event.currentTarget : event.target
        const foreground = trigger instanceof Element
          ? trigger.closest('[data-myhub-media-card]')?.querySelector<HTMLImageElement>('.media-image > img')
          : undefined
        const defaultSrc = foreground?.currentSrc
        if (defaultSrc) coverMenuPreviews.set(coverAction, defaultSrc)
        dynamicItems.splice(detail + 1, 0, coverAction)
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
      if (canOpenDossierStudio() && dossierEntity(rawType, item.id?.value ?? item.id)) dynamicItems.push(studioMenuAction(event))
      baseView.showContextMenuHandler(event, item, dynamicItems)
    },

    // 处理文件夹卡片右键菜单（第8阶段）
    handleFolderCardContextMenu(this: ResourceViewMethodThis, payload: { event: MouseEvent; folder: any; menuItems: Array<{ key: string; icon: string; label: string }> }) {
      const baseView = this.$refs.baseView as any
      if (!baseView) return
      baseView.showContextMenuHandler(payload.event, payload.folder, payload.menuItems)
    },

    // 文件夹右键菜单处理（第8阶段）
    handleFolderContextMenu(this: ResourceViewMethodThis, event: MouseEvent, folder: any) {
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
      const filterBridgeActions = (this as any).filterBridgeActions
      if (filterBridgeActions && typeof filterBridgeActions.updateFilterData === 'function') {
        filterBridgeActions.updateFilterData()
      }
    },
    handleFilterEvent(event: string, data: unknown) {
      const filterBridgeActions = (this as any).filterBridgeActions
      if (filterBridgeActions && typeof filterBridgeActions.handleFilterEvent === 'function') {
        filterBridgeActions.handleFilterEvent(event, data)
      }
    }
  }

export default defineComponent<
  unknown,
  typeof resourceViewProps,
  string,
  {},
  typeof resourceViewEmits,
  typeof resourceViewEmits[number],
  {},
  MyhubResourceViewSetupBindings,
  {},
  typeof resourceViewMethods,
  ComponentOptionsMixin,
  ComponentOptionsMixin,
  ComponentInjectOptions,
  string,
  SlotsType,
  typeof resourceViewComponents
>({
  name: 'MyhubResourceView',
  components: resourceViewComponents,
  emits: resourceViewEmits,
  props: resourceViewProps,
  setup: setupResourceView,
  methods: resourceViewMethods,
  async mounted() {
    const resourceType = this.pageConfig?.type || this.resourceType || 'Game'
    if (!ownResourceClassConfig(resourceType)) return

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

function setupResourceView(props: MyhubResourceViewSetupProps, { emit }: SetupContext<typeof resourceViewEmits>) {
    const t = (key: string) => i18n.global.t(key) as string
    const resourceType = computed(() => props.pageConfig?.type || props.resourceType || 'Game')
    const resourceConfig = ownResourceClassConfig(resourceType.value)
    if (!resourceConfig) {
      console.error(`未找到资源类型 ${resourceType.value} 的配置`)
      return () => h('div', { class: 'generic-resource-view', role: 'status' }, t('categories.errors.INVALID_RESOURCE_TYPE'))
    }
    const ResourceClass = resourceConfig.resourceClass
    const canonicalResourceType = resourceConfig.resourceTypeValue
    const currentInstance = getCurrentInstance()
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
      // Keep enough room for the resource toolbar before docking either panel.
      centerMinRem: isFolderWindow.value ? undefined : 50,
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
      setWorkspaceLeftOpen(open)
      if (open && workspaceBothOverlay.value) workspaceOverlaySide.value = 'left'
    }
    const getWorkspacePanelsExitOwner = (): Pick<
      ReturnType<typeof useWorkspacePanels>,
      'prepareExit' | 'abortExit' | 'commitExit'
    > => workspacePanels

    // 页面级共享页头（pageConfig 驱动；icon 经受信注册表解析）
    const pageHeaderTitle = computed(() => props.pageConfig?.name || props.resourceType || '资源')
    const pageHeaderDescription = computed(() => props.pageConfig?.description || '')
    const pageHeaderIcon = computed(() => resolveIconKey(props.pageConfig?.icon || ''))

    // 页面内筛选侧栏桥接：同一份筛选 composable / 过滤器数据镜像 / 向上事件。
    const workspaceRoot = ref<HTMLElement | null>(null)
    const resourceFilterBridge = useMyhubFilterBridge({
      emit,
      getFilters: () => filterComposable,
      canAcceptInput: () => !workspaceTabDisposed,
      router: () => router,
      hasRouterContext: () => hasRouterContext,
      isFolderWindow: () => isFolderWindow.value,
      currentPageId: () => currentPageId.value,
    })
    const {
      pageFilterData,
      pageFilterLoading,
      filterPresentation,
      publishFilterData,
      dispatchFilterSelect,
      dispatchFilterExclude,
      dispatchFilterClear,
      handleTagClick,
    } = resourceFilterBridge


    // ==========================================================================
    // ==========================================================================
    // 文件夹状态（第8阶段 + 第9阶段）
    // ==========================================================================
    // Phase 16: Media groups mode
    // Phase 16: Media groups mode。
    const viewMode = ref<ResourceViewMode | 'groups'>('grid')
    const creatorFilter = ref<EditorialCreatorSelection | null>(null)
    function handleCreatorClick(selection: EditorialCreatorSelection) {
      if (!navigateToEditorialFacet(router, selection, workspaceStartRouteNavigation)) creatorFilter.value = selection
    }
    function handleDetailTagClick(tag: string) {
      if (!navigateToFacet(router, 'tag', tag, workspaceStartRouteNavigation)) handleTagClick(tag)
    }
    const cardFavorite = useResourceCardFavorite()
    const collapseRepeatedStills = ref(false)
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
    const scopeActions = computed(() => {
      const baseItems = resolvedToolbarConfig.value?.items ?? []
      const modeButtons: ToolbarModeButton[] = []
      if (canViewMediaGroups.value) {
        modeButtons.push({
          id: 'toggle-groups-mode',
          type: 'button',
          buttonType: 'secondary',
          icon: viewMode.value === 'groups' ? 'clipboard' : 'category-center',
          label: viewMode.value === 'groups' ? t('common.resourceView.' + preferredViewMode.value) : '媒体组',
          action: 'toggleViewMode',
        })
      }
      if (canUseMediaGroups.value && viewMode.value === 'groups') {
        modeButtons.push({ id: 'create-group', type: 'button', icon: 'plus', label: '创建媒体组', action: 'showGroupCreateDialog' })
      }
      if (currentPageId.value === 'single-image' && viewMode.value !== 'groups') {
        modeButtons.push({
          id: 'toggle-collapse-repeated-stills',
          type: 'button',
          buttonType: 'secondary',
          icon: collapseRepeatedStills.value ? 'link' : 'single-image',
          label: t(collapseRepeatedStills.value ? 'collections.expandRepeatedStills' : 'collections.collapseRepeatedStills'),
          action: 'toggleCollapseRepeatedStills',
        })
      }
      const scopeActionIds = [
        'showBookmarkImportDialog',
        'toggleViewMode',
        'showGroupCreateDialog',
        'toggleCollapseRepeatedStills',
      ]
      const configured = baseItems.filter(item => item.type === 'button' && scopeActionIds.some(id => id === item.action))
      return [...configured, ...modeButtons.filter(button => !configured.some(item => item.action === button.action))]
    })
    const toolbarConfig = computed(() => {
      // Route props contain navigation metadata, not the full JSON configuration.
      // Identity-scoped JSON defaults never borrow another custom page's toolbar;
      // explicit consumer overrides (including empty items/options) win.
      const toolbarPage = toolbarPageConfig.value
      const pageToolbar = resolvedToolbarConfig.value
      const baseItems = (pageToolbar?.items ?? []).filter(item =>
        !scopeActions.value.some(action => action.action === item.action),
      )
      // 右侧控制（多选/布局/排序）：页面基础 items 已含时不再重复添加，避免重复渲染。
      const rightControls: ToolbarModeButton[] = []
      const baseItemTypes = (pageToolbar?.items ?? []).map((item: { type?: string }) => item.type)
      if (!baseItemTypes.includes('multi-select')) rightControls.push({ type: 'multi-select' })
      if (!baseItemTypes.includes('layout')) rightControls.push({ type: 'layout' })
      // 页面的真实排序选项在 pageConfig.sortOptions（顶层），并非一定在 toolbarConfig.sortOptions。
      if (toolbarSortOptions.value?.length && !baseItemTypes.includes('sort')) rightControls.push({ type: 'sort' })
      return {
        ...(pageToolbar ?? {}),
        // Keep the resource page's persistence key for layout and sorting.
        pageType: props.pageConfig?.id || toolbarPage?.id || '',
        sortOptions: toolbarSortOptions.value?.map(o => ({ id: o.id, label: o.label })),
        items: [...baseItems, ...rightControls],
      }
    })

    // Round 23D 阶段三第三个内部步骤：ResourceLibraryGroupSection 用于成员/未分组规范身份
    // 水合的真实资源集合（当前页已加载资源；由 useResourceCollection 写入 items）。
    // Supplemental, read-only projection. Never enters items or collection/save/filter owners.
    function toggleViewMode() {
      if (viewMode.value === 'groups') {
        viewMode.value = preferredViewMode.value
      } else if (canViewMediaGroups.value) {
        viewMode.value = 'groups'
        mg.fetchGroups(currentPageId.value)
        mg.fetchUngrouped(currentPageId.value)
        subscribeToMediaGroupChanges()
      }
    }

    // 网格 <-> 列表切换：只更新 viewMode，不调用 sqliteGetPageData/folderList，不创建第二套加载流程。
    function toggleGridList() {
      setCollectionViewMode(viewMode.value === 'list' ? 'grid' : 'list')
    }

    const showGroupContextMenu = ref(false)
    const groupContextMenuPos = ref({ x: 0, y: 0 })
    const groupContextMenuElement = ref<HTMLElement | null>(null)
    const groupContextMenuItems = computed<ResourceGroupContextMenuItem[]>(() => {
      const items: ResourceGroupContextMenuItem[] = [
        { l: t('common.mediaGroups.openDetail'), a: 'openDetail' },
      ]
      if (canOpenDossierStudio()) items.push({ l: studioText('group'), a: 'dossier' })
      if (selectedGroup.value?.pageId !== currentPageId.value || !canUseMediaGroups.value) return items
      items.push(
        { l: t('common.mediaGroups.play'), a: 'play' },
        { l: t('common.mediaGroups.addMember'), a: 'addMember' },
        { l: t('common.mediaGroups.changeMain'), a: 'changeMain' },
        { l: t('common.mediaGroups.merge'), a: 'merge' },
        { l: t('common.mediaGroups.split'), a: 'split' },
        { type: 'sep' },
        { l: t('common.mediaGroups.dissolve'), a: 'dissolve', danger: true },
      )
      return items
    })
    let groupContextMenuGeneration = 0

    function isFolderDeletePreviewLeaf(preview: unknown): boolean {
      return preview !== null && typeof preview === 'object' &&
        'isLeaf' in preview && preview.isLeaf === true
    }

    function closeGroupContextMenu(): void {
      groupContextMenuGeneration += 1
      showGroupContextMenu.value = false
    }

    function handleGroupContextMenuPointerDown(event: PointerEvent): void {
      const target = event.target
      if (target instanceof Node && !groupContextMenuElement.value?.contains(target)) {
        closeGroupContextMenu()
      }
    }

    function handleGroupContextMenuKeydown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      closeGroupContextMenu()
    }

    watch(showGroupContextMenu, (visible) => {
      if (visible) {
        document.addEventListener('pointerdown', handleGroupContextMenuPointerDown, true)
        document.addEventListener('keydown', handleGroupContextMenuKeydown, true)
      } else {
        document.removeEventListener('pointerdown', handleGroupContextMenuPointerDown, true)
        document.removeEventListener('keydown', handleGroupContextMenuKeydown, true)
      }
    }, { flush: 'sync' })

    watch(viewMode, (mode) => {
      if (mode !== 'groups' && showGroupContextMenu.value) closeGroupContextMenu()
    }, { flush: 'sync' })

    onBeforeUnmount(() => {
      document.removeEventListener('pointerdown', handleGroupContextMenuPointerDown, true)
      document.removeEventListener('keydown', handleGroupContextMenuKeydown, true)
    })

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
      const generation = ++groupContextMenuGeneration
      showGroupContextMenu.value = true
      void nextTick(() => {
        const element = groupContextMenuElement.value
        if (!element || !showGroupContextMenu.value || generation !== groupContextMenuGeneration) return
        const bounds = element.getBoundingClientRect()
        const viewportWidth = document.documentElement.clientWidth
        const viewportHeight = document.documentElement.clientHeight
        const margin = 8
        groupContextMenuPos.value = {
          x: Math.max(margin, Math.min(event.clientX, viewportWidth - bounds.width - margin)),
          y: Math.max(margin, Math.min(event.clientY, viewportHeight - bounds.height - margin)),
        }
      })
    }

    function handleGroupContextAction(action: string) {
      const menuGroup = groupContextMenuTarget.value
      const currentGroup = selectedGroup.value
      closeGroupContextMenu()
      if (!currentGroup && !(action === 'play' && menuGroup)) return
      if (action === 'dossier') {
        if (menuGroup?.group === currentGroup) openDossierEntity('mediaGroup', menuGroup?.groupId)
        return
      }
      if (action !== 'openDetail' && currentGroup && !canEditSelectedMediaGroup.value) return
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
          existingItems: items,
          saveData: async () => { await saveData() },
          notify,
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
    const preferredViewMode = useResourceViewPreference(currentPageId, () => defaultResourceViewMode(currentPageId.value))
    watch(currentPageId, () => {
      viewMode.value = preferredViewMode.value
      creatorFilter.value = null
    }, { immediate: true, flush: 'sync' })

    function setCollectionViewMode(mode: ResourceViewMode) {
      preferredViewMode.value = mode
      viewMode.value = mode
    }

    const libraryCoverFits = ['cover', 'contain'] as const
    const libraryCoverFit = ref<(typeof libraryCoverFits)[number]>('cover')
    const showLibraryCoverFit = computed(() =>
      !isFolderWindow.value && viewMode.value !== 'groups' && viewMode.value !== 'list'
        && (currentPageId.value === 'images' || currentPageId.value === 'single-image'),
    )
    function getLibraryCoverShape(cardType: string) {
      if (isFolderWindow.value) return undefined
      switch (cardType) {
        case 'image':
        case 'singleimage':
        case 'novel':
          return 'portrait'
        case 'audio':
          return 'square'
        case 'video':
          return 'landscape'
        default:
          return undefined
      }
    }
    // GenericResourceView resolves system pages. A companion type (e.g. an image)
    // can belong to a group without its page supporting manual group ownership.
    const canUseMediaGroups = computed(() =>
      Boolean(currentPageId.value) && canOwnManualMediaGroup(canonicalResourceType),
    )
    const canViewMediaGroups = computed(() =>
      Boolean(currentPageId.value) && canViewMediaGroupsForResourcePage(canonicalResourceType),
    )
    const canEditSelectedMediaGroup = computed(() =>
      Boolean(selectedGroup.value) && selectedGroup.value?.pageId === currentPageId.value && canUseMediaGroups.value,
    )
    const filterPresentationScopeKey = computed(() => currentPageId.value || canonicalResourceType)
    watch(filterPresentationScopeKey, (scopeKey) => filterPresentation.setScopeKey(scopeKey), { immediate: true })
    // Keep folderTree pageId in sync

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
    const folderState = useMyhubFolderState({ currentPageId, resourceType, canonicalResourceType, items })
    const {
      folderComposable,
      folderTree,
      folderTreeResourceClassByType,
      folderTreeResourceInstances,
      showFolderDialog,
      folderDialogMode,
      editingFolder,
      showFolderPicker,
      folderPickerSaving,
      folderPickerSaveFailed,
      pickerMode,
      pickerTargetResource,
      pickerTargetFolder,
      descendantScan,
      pickerShowRootOption,
      pickerDisabledFolderIds,
      pickerDescendantScanning,
      pickerDescendantError,
      pickerTitle,
      pendingCreateParentFolderId,
      pendingCreateParentFolderName,
      folderDialogSaving,
      folderDialogSaveFailed,
      folderDialogFromPicker,
      isFolderDialogDisposed,
      disposeFolderDialog,
      showSyncTagsDialog,
      showFolderCoverPicker,
      pendingFolderContext,
      showDeleteConfirm,
      deletingFolder,
      deletePreview,
      deletePreviewLoading,
      deleteConfirming,
      deletePreviewError,
      expansion,
      folderQueryTypes,
      folderChildCounts,
      loadFolders,
      refreshFolderChildCounts,
    } = folderState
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
    watch(currentPageId, (pid) => { if (pid) folderTree.setPageId(pid) }, { immediate: true })

    // Phase 19 Round 2 v4: 统一文件夹推荐状态（必须在 currentPageId 定义之后）
    const recFolder = useFolderRecommendation({ folderTree, currentPageId })
    const { activeRecommendationFolderId, setActiveRecFolder, handleFolderRecToggle, resetActiveRecFolder } = recFolder

    const groupReadProjection = useMyhubMediaGroupReadProjection({
      currentPageId,
      viewMode,
      items,
      mg,
      showGroupCreateDialog,
    })
    const {
      groupReferencedResources,
      groupDialogCandidateResources,
      groupSectionResources,
    } = groupReadProjection
    const groupCardBadgeProjection = useMediaGroupCardBadges({
      pageId: currentPageId,
      resourceType: computed(() => canonicalResourceType),
    })
    function subscribeToMediaGroupChanges(): void {
      if (groupsSubscribed) return
      groupsSubscribed = true
      mg.subscribe((payload) => {
        void groupCardBadgeProjection.refresh()
        if (viewMode.value === 'groups' &&
            (payload.pageId === currentPageId.value || payload.invalidateScope === 'page')) {
          mg.fetchGroups(currentPageId.value)
          mg.fetchUngrouped(currentPageId.value)
        }
      })
    }
    if (['videos', 'images', 'single-image'].includes(currentPageId.value) && canViewMediaGroups.value) {
      // Grid cards use the same page-level event owner so new cross-page groups
      // refresh badges and covers even if the user never opens group mode.
      subscribeToMediaGroupChanges()
    }
    function getGroupBadge(item: unknown): string {
      if (!item || typeof item !== 'object') return ''
      const resource = item as { resourceType?: unknown; id?: unknown }
      const type = BaseResources.extractPrimitiveValue(resource.resourceType)
      const id = BaseResources.extractPrimitiveValue(resource.id)
      const match = groupCardBadgeProjection.find(type, id)
      if (!match) return ''
      return match.displayName || String(i18n.global.t('common.mediaGroups.unnamed'))
    }
    function getGroupBadgeId(item: unknown): string | null {
      if (!item || typeof item !== 'object') return null
      const resource = item as { resourceType?: unknown; id?: unknown }
      const type = BaseResources.extractPrimitiveValue(resource.resourceType)
      const id = BaseResources.extractPrimitiveValue(resource.id)
      return groupCardBadgeProjection.find(type, id)?.id ?? null
    }
    let groupBadgeOpenGeneration = 0
    async function handleGroupBadgeClick(groupIdValue: unknown): Promise<void> {
      const groupId = typeof groupIdValue === 'string' ? groupIdValue.trim() : ''
      const pageId = currentPageId.value
      if (!groupId || !pageId) return
      const operation = ++groupBadgeOpenGeneration
      const api = window.electronAPI
      if (!api?.mediaGroupGet) return
      try {
        const result = await api.mediaGroupGet({ groupId })
        if (operation !== groupBadgeOpenGeneration || currentPageId.value !== pageId || !result?.ok || !result.data) return
        openGroupDetail(result.data as MediaGroupData, true)
      } catch {
        // A stale/deleted group badge is a no-op; group details never use the display label as identity.
      }
    }
    watch(currentPageId, () => { groupBadgeOpenGeneration += 1 }, { flush: 'sync' })

    const isElectronEnvironment = ref(!!(typeof window !== 'undefined' && (window as any).electronAPI))
    const searchQuery = ref('')
    const sortBy = ref('name-asc')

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
        scopedSaver.initSnapshots([...committedItems])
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

    function handleFolderTreeResourceClick(rawResource: unknown, event?: MouseEvent): void {
      const instance = getFolderTreeResourceInstance(rawResource)
      if (instance) {
        if (event) rememberQuickLookFolderScope(event)
        showDetailAndRecordActivity(instance)
      }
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

    const bookmarkImportDialogRef = ref<any>(null)

    // The resource write scope owns identity changes and cancels stale dialogs once.
    let resetFolderScope = () => {}
    const writeScope = useMyhubResourceWriteScope({
      items,
      isFolderWindow,
      currentPageId,
      pageConfigId: () => props.pageConfig?.id ?? '',
      resourceTypeProp: () => props.resourceType,
      folderWindowScope: () => props.folderWindowScope as FolderWindowScope | null,
      onScopeChanged: () => resetFolderScope(),
    })
    const {
      showBookmarkImportDialog,
      showBatchAddTagDialog,
      showBatchDeleteTagDialog,
      showBatchDeleteConfirmDialog,
      batchSavePending,
      batchSaveScopeKey,
      captureBatchSaveScope,
      isBatchSaveScopeCurrent,
    } = writeScope

    type ResourceMenuMutationTarget = MyhubResourceMenuMutationTarget<ReturnType<typeof captureBatchSaveScope>>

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
    type ExecutableMenuActionSnapshot = MyhubExecutableMenuActionSnapshot<ReturnType<typeof captureBatchSaveScope>>

    const menuEditTarget = shallowRef<ResourceMenuMutationTarget | null>(null)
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

    const editBaselines = new WeakMap<object, Record<string, unknown>>()
    const buildEditGuard = (baseline: Record<string, unknown>, candidate: Record<string, unknown>): ResourceFieldEditGuard => {
      const before: Record<string, unknown> = Object.create(null)
      for (const key of new Set([...Object.keys(baseline), ...Object.keys(candidate)])) {
        if (key === 'id' || key === 'resourceType') continue
        const previous = baseline[key]
        const next = candidate[key]
        if (typeof previous === 'string' && typeof next === 'string' && previous.trim() === next.trim()) continue
        if (JSON.stringify(previous) !== JSON.stringify(next)) before[key] = previous ?? null
      }
      return { kind: 'resource-fields', before }
    }
    const stableCommittedFields = (item: BaseResources, before: Record<string, unknown>, persisted: Record<string, unknown>) => {
      const current = item.getSaveData()
      return Object.fromEntries(Object.entries(persisted).filter(([key]) =>
        JSON.stringify(current[key]) === JSON.stringify(before[key])))
    }
    const getCacheOnlyResourceSaver = (target: ResourceMenuMutationTarget) => {
      if (!target.cacheOnly || !target.cacheFolderId) throw new Error('CACHE_RESOURCE_SCOPE_REQUIRED')
      const key = contextMenuCacheSaverKey(target)
      const existing = cacheOnlyResourceSavers.get(key)
      if (existing && sameResourceObjectReference(existing.resource, target.resource) && existing.folderId === target.cacheFolderId) {
        return existing.saver
      }
      const saver = createScopedResourceSaver({
        getSaveData: (item: BaseResources) => item.getSaveData(),
        saveResource: async (resourceType: string, data: unknown, expectedName?: ResourceSaveGuard) => {
          const api = window.electronAPI
          if (!api || typeof api.sqliteSaveResource !== 'function') {
            return { ok: false, message: '资源保存服务不可用' }
          }
          return expectedName === undefined
            ? api.sqliteSaveResource(resourceType, data)
            : api.sqliteSaveResource(resourceType, data, expectedName)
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
        if (key === 'id' || key === 'resourceType' || key === 'isFavorite' || JSON.stringify(before[key]) === JSON.stringify(value)) continue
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

    const { getVideoDuration } = useVideoDuration({ timeout: 2_500 })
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
      entries: Array<File | ImportCandidate>,
      seen: Set<string>,
      isCurrent: () => boolean,
      knownStats: Map<string, Awaited<ReturnType<NonNullable<typeof window.electronAPI>['getFileStats']>>> = new Map(),
      storageBindingKeys: Set<string> = new Set(),
    ): Promise<ImportedResources> {
      const resources: BaseResources[] = []
      const bindingTargets: Array<{ resource: BaseResources; path: string }> = []
      let failed = 0
      let unsupported = 0
      const resourceTypes = props.pageConfig?.resourceTypes ?? [resourceType.value]
      const descriptors = resourceTypes.flatMap(type => {
        const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[type]
        return descriptor ? [{ type, descriptor }] : []
      })
      const api = isElectronEnvironment.value ? window.electronAPI : undefined

      for (const entry of entries) {
        if (!isCurrent()) break
        const candidate = 'absolutePath' in entry ? entry as ImportCandidate : null
        const file = candidate ? null : entry as File
        const path = candidate?.absolutePath ?? (file ? api?.getPathForFile?.(file) ?? '' : '')
        const name = candidate?.name ?? file?.name ?? ''
        const key = resourceImportKey(path)
        if (!key || seen.has(key)) {
          failed++
          continue
        }

        try {
          const stats = knownStats.get(path) ?? await api?.getFileStats?.(path)
          if (!isCurrent()) break
          const dot = name.lastIndexOf('.')
          const extension = candidate?.extension ?? (dot >= 0 ? name.slice(dot).toLowerCase() : '')
          const isFolder = candidate ? candidate.kind === 'folder' : (stats?.isDirectory ?? (!file?.type && !/\.\w+$/.test(name)))
          const matching = descriptors.find(({ type, descriptor }) => {
            if (candidate?.classifiedResourceType && candidate.classifiedResourceType !== type) return false
            const { resourceClass } = descriptor
            const accepted: string[] = resourceClass.acceptedExtensions ?? []
            return accepted.includes('*') || (isFolder
              ? accepted.includes('<folder>')
              : accepted.some(value => value.toLowerCase() === extension))
          })
          if (!matching) {
            unsupported++
            continue
          }

          const importCandidate: ImportCandidate = candidate ?? {
            absolutePath: path,
            relativePath: name,
            kind: isFolder ? 'folder' : 'file',
            name,
            extension: isFolder ? '' : extension,
            suggestedResourceType: null,
          }
          const resource: BaseResources | null = createResourceFromCandidate(
            importCandidate,
            matching.descriptor,
            [],
          )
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
          if (storageBindingKeys.has(key)) bindingTargets.push({ resource, path })
        } catch (error) {
          console.warn('[GenericResourceView] 读取拖入的文件失败:', error)
          failed++
        }
      }

      if (bindingTargets.length > 0 && api && isCurrent()) {
        let outcomes: Array<{ success: boolean; data?: { binding?: unknown } }> = []
        if (typeof api.createStorageBindingsBatch === 'function') {
          try {
            const batch = await api.createStorageBindingsBatch(bindingTargets.map(target => target.path))
            if (!isCurrent()) return { resources: [], failed, unsupported }
            if (batch?.success && Array.isArray(batch.data?.results)) outcomes = batch.data.results
          } catch (error) {
            console.warn('[GenericResourceView] 拖入资源 StorageBinding 批量创建失败:', error)
          }
        }

        for (let index = 0; index < bindingTargets.length; index += 1) {
          if (!isCurrent()) return { resources: [], failed, unsupported }
          let outcome = outcomes[index]
          if ((!outcome?.success || !outcome.data?.binding) && typeof api.createStorageBinding === 'function') {
            try {
              outcome = await api.createStorageBinding(bindingTargets[index].path)
            } catch (error) {
              console.warn('[GenericResourceView] 拖入资源 StorageBinding 创建失败:', error)
            }
          }
          if (!isCurrent()) return { resources: [], failed, unsupported }
          if (outcome?.success && outcome.data?.binding) {
            bindingTargets[index].resource.storageBinding.value = outcome.data.binding
          }
        }
      }
      return { resources, failed, unsupported }
    }

    const handleFileDrop = async (files: File[]) => {
      if (pageWrites.isPreparing() || files.length === 0) return
      const scope = captureBatchSaveScope()
      let folderScanFailed = false
      let folderScanEmpty = false
      try {
        const result = await importIntoCurrentCollection(scope, resourceImportKey, async (seen, isCurrent) => {
          const api = isElectronEnvironment.value ? window.electronAPI : undefined
          const expandableTypes = new Set(['Video', 'SingleImage', 'Audio', 'Novel', 'Other'])
          const configuredTypes = props.pageConfig?.resourceTypes ?? [resourceType.value]
          const expandableType = configuredTypes.find(type => expandableTypes.has(type))
          const selectedEntries: Array<File | ImportCandidate> = []
          const directories: string[] = []
          const storageBindingKeys = new Set<string>()
          const knownStats = new Map<string, Awaited<ReturnType<NonNullable<typeof window.electronAPI>['getFileStats']>>>()

          for (const file of files) {
            if (!isCurrent()) break
            const path = api?.getPathForFile?.(file) ?? ''
            if (!expandableType || !resourceImportKey(path) || typeof api?.getFileStats !== 'function') {
              selectedEntries.push(file)
              continue
            }
            try {
              const stats = await api.getFileStats(path)
              if (!isCurrent()) break
              knownStats.set(path, stats)
              if (stats?.isDirectory) directories.push(path)
              else selectedEntries.push(file)
            } catch {
              selectedEntries.push(file)
            }
          }
          if (!isCurrent()) return { resources: [], failed: 0, unsupported: 0 }

          if (directories.length > 0 && api && typeof api.importScanSelectedSources === 'function') {
            try {
              const scan = await api.importScanSelectedSources({
                source: 'drop',
                mode: 'page',
                pageId: currentPageId.value || props.pageConfig?.id || '',
                resourceType: expandableType,
                paths: directories,
              })
              if (!isCurrent()) return { resources: [], failed: 0, unsupported: 0 }
              if (scan.success) {
                for (const candidate of scan.candidates) {
                  const key = resourceImportKey(candidate.absolutePath)
                  if (key) storageBindingKeys.add(key)
                }
                selectedEntries.push(...scan.candidates)
                folderScanEmpty = scan.candidates.length === 0
              } else folderScanFailed = true
            } catch {
              if (!isCurrent()) return { resources: [], failed: 0, unsupported: 0 }
              folderScanFailed = true
            }
          } else if (directories.length > 0) {
            // Old bridges keep the previous direct-folder behavior.
            selectedEntries.push(...files.filter(file => {
              const path = api?.getPathForFile?.(file) ?? ''
              return directories.includes(path)
            }))
          }

          return prepareDroppedResources(selectedEntries, seen, isCurrent, knownStats, storageBindingKeys)
        })
        if (!result || !isBatchSaveScopeCurrent(scope)) return
        const { added, failed, unsupported } = result
        if (folderScanFailed) {
          notify.toast('warning', '文件夹扫描未完成', t('common.batchImport.folderDropScanFailed'))
        } else if (folderScanEmpty && added === 0 && failed === 0 && unsupported === 0) {
          notify.toast('info', '没有可导入文件', t('common.batchImport.folderDropScanEmpty'))
        }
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
      saveResource: async (resourceType: string, data: any, expectedName?: ResourceSaveGuard) => {
        return expectedName === undefined
          ? window.electronAPI.sqliteSaveResource(resourceType, data)
          : window.electronAPI.sqliteSaveResource(resourceType, data, expectedName)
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

    type NovelActionSourceCapture = MyhubNovelActionSourceCapture<ReturnType<typeof captureBatchSaveScope>>

    type ResourceOpenWithActionSnapshot = MyhubResourceOpenWithActionSnapshot<ReturnType<typeof captureBatchSaveScope>>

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

    const pendingGameLaunchConfigSaves = new Set<Game>()
    const saveGameLaunchConfig = async (
      game: Game,
      input: GameLaunchConfig | null,
    ): Promise<{ ok: boolean; code?: string }> => {
      if (!(game instanceof Game)) return { ok: false, code: 'RESOURCE_NOT_IN_SCOPE' }
      const candidate = validateGameLaunchConfig(input)
      if (candidate.ok === false) return { ok: false, code: candidate.code }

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
          if (committed.ok === false) throw new Error(committed.code)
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
      saveData: async () => { await saveData() },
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
      reloadExpandedChildren: async folderId => { await reloadExpandedChildren(folderId) },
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

    const folderCoordinator = useMyhubFolderCoordinator({
      folderState,
      currentPageId,
      pageConfigId: computed(() => pageConfig.value?.id),
      resourceType,
      canonicalResourceType,
      items,
      isElectronEnvironment,
      pendingFolderContext,
      writeScope,
      pageWrites,
      captureBatchSaveScope,
      isBatchSaveScopeCurrent,
      persistPageScope,
      enqueueResourceViewWrite,
      folderActions,
      batchImportCoordinator,
      saveData: async () => { await saveData() },
      reloadCurrentView: async () => { await reloadCurrentView() },
    })
    resetFolderScope = folderCoordinator.resetForScopeChange
    const {
      openAddFolderDialog,
      openEditFolderDialog,
      openFolderDialogFromPicker,
      closeFolderDialog,
      handleFolderConfirm,
      openFolderPickerForResource,
      openFolderPickerForMoveResource,
      openFolderPickerForMoveFolder,
      closeFolderPicker,
      handlePickerSelect,
    } = folderCoordinator

    // FolderPicker select → moveResourceAndRefresh with the current picker target.
    const handleFolderPickerSelectAndRefresh = async (selectedFolderId: string) => {
      const resource = pickerTargetResource.value
      if (!resource) return
      await moveResourceAndRefresh(resource, selectedFolderId)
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
        if (window.electronAPI?.saveMangaReading && album instanceof BaseResources &&
            normalizeMediaResourceIdentity(String(BaseResources.extractPrimitiveValue(album.resourceType))) === 'manga') return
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
    const novelReaderResolvedPath = ref('')
    const unsubscribeMediaCover = window.electronAPI?.onMediaCoverUpdated?.(update => {
      const scope = captureBatchSaveScope()
      if (!isBatchSaveScopeCurrent(scope)) return
      for (const item of scope.items) {
        if (applyMediaCoverUpdate(item, update)) {
          scopedSaver.applyPersistedPatch(update.resourceId, { coverPath: update.coverPath }, 'media-cover')
        }
      }
      for (const cache of folderTree.childrenCache.value.values()) {
        for (const row of cache.resources) {
          if (row && typeof row === 'object') {
            applyMediaCoverUpdate(row, update)
            applyMediaCoverUpdate(folderTreeResourceInstances.get(row), update)
          }
        }
      }
      for (const { resource, saver } of cacheOnlyResourceSavers.values()) {
        if (applyMediaCoverUpdate(resource, update)) {
          saver.applyPersistedPatch(update.resourceId, { coverPath: update.coverPath }, 'media-cover')
        }
      }
      applyMediaCoverUpdate(detailPanel.selectedItem.value, update)
      applyMediaCoverUpdate(comicViewerSession.currentAlbum.value, update)
    })
    onBeforeUnmount(() => unsubscribeMediaCover?.())

    type NovelReaderSourceSession = MyhubNovelReaderSourceSession<ReturnType<typeof captureBatchSaveScope>>
    const readerSessions = useMyhubReaderSessions<ReturnType<typeof captureBatchSaveScope>>({
      scopedSaver,
      folderTreeResourceSources,
      registeredResourceInstanceDescriptor,
      sameResourceObjectReference,
      getCacheOnlyResourceSaver,
      enqueueResourceViewWrite,
      reportProgressFailure: kind => kind === 'comic'
        ? notify.toast('error', '保存阅读位置失败', '请重试关闭漫画查看器，以免丢失阅读位置')
        : notify.toast('error', '保存阅读位置失败', '请重试关闭阅读器，以免丢失阅读位置'),
    })
    const {
      novelReaderSession,
      comicReaderProgressSession,
      beginAction,
      isActionGenerationCurrent,
      isDisposed,
      dispose,
      createNovelReaderSourceSession,
      createComicReaderProgressSession,
      activateComicReaderProgressSession,
      retireActiveComicReaderProgressSession,
      retireNovelReaderSession,
      reportComicReaderProgressFailure,
      saveNovelReaderVisit,
    } = readerSessions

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
      const rowPath = resourceOpenWithPath(row, snapshot.kind)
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

      if (snapshot.canonicalType === 'manga' && window.electronAPI?.saveMangaReading) {
        const result = await window.electronAPI.saveMangaReading({
          resourceId: snapshot.id, sourcePageId: snapshot.sourcePageId, sourcePath: snapshot.sourcePath, visitedAt: now,
        })
        if (result.ok === false) throw new Error(result.code)
        if (!isResourceOpenWithActionCurrent(snapshot)) throw new Error('RESOURCE_SCOPE_CHANGED')
        if (!Array.isArray(result.visitedSessions)) throw new Error('INVALID_MANGA_READING_ACK')
        setResourceVisitedSessions(snapshot.resource, result.visitedSessions)
        const saver = target && !target.cacheOnly ? scopedSaver : getResourceOpenWithSourceSaver(snapshot)
        saver.applyPersistedPatch(snapshot.id, { visitedSessions: result.visitedSessions }, 'manga-reading')
        return
      }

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
    let novelReaderFocusCard: { workspace: HTMLElement; key: string } | null = null
    let pendingNovelDetailOpener: { resource: BaseResources; opener: HTMLElement; workspace: HTMLElement | null } | null = null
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
      const focusCard = novelReaderFocusCard
      novelReaderOpener = null
      novelReaderFocusCard = null
      void nextTick(() => {
        if (novelReaderFocusScope || novelReaderFocusReturnPending) return
        if (opener?.isConnected && !opener.closest('[inert], [aria-hidden="true"]')) {
          opener.focus()
          if (document.activeElement === opener) return
        }
        if (focusCard?.workspace.isConnected) {
          const card = Array.from(focusCard.workspace.querySelectorAll<HTMLElement>('[data-quicklook-key]'))
            .find(element => element.dataset.quicklookKey === focusCard.key &&
              !element.closest('[inert], [aria-hidden="true"]'))
          card?.focus()
          if (document.activeElement === card) return
        }
        focusNovelReaderFallback()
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
      const detailOpener = pendingNovelDetailOpener
      if (detailOpener && sameResourceObjectReference(detailOpener.resource, currentReadingNovel.value)) {
        novelReaderOpener = detailOpener.opener
        const workspace = detailOpener.workspace
        const key = quickLookResourceKey(detailOpener.resource)
        novelReaderFocusCard = workspace && key ? { workspace, key } : null
        return
      }
      const active = document.activeElement
      novelReaderOpener = active instanceof HTMLElement && active !== document.body ? active : null
    }

    watch(showNovelReader, (visible, wasVisible) => {
      const novel = currentReadingNovel.value
      if (!visible || wasVisible || !novel) return
      novelReaderGeneration += 1
      readerCloseError.value = null
      rememberNovelReaderOpener()
    }, { flush: 'sync' })

    watch(currentReadingNovel, (novel, previousNovel) => {
      if (!showNovelReader.value || !novel || novel === previousNovel) return
      novelReaderGeneration += 1
      readerCloseError.value = null
      if (!novelReaderFocusReturnPending) {
        rememberNovelReaderOpener()
      }
    }, { flush: 'sync' })

    watch(showEbookReaderV2, (visible) => {
      if (visible && !novelReaderFocusReturnPending) rememberNovelReaderOpener()
    }, { flush: 'sync' })

    watch(
      () => [
        showNovelReader.value || showEbookReaderV2.value,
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
      dispose()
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
    let pathUpdateOperation: {
      dialog: PathUpdateInfo
      resource: BaseResources
      target: ResourceMenuMutationTarget
      promise: Promise<void>
    } | null = null
    const resourceToTerminate = ref<any>(null)
    let activeExecutableMenuTerminateTarget: ExecutableMenuActionSnapshot | null = null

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
    type ResourceFieldPreimage = { target: object; key: string; before: string | undefined }
    const captureResourceFieldPreimage = (resource: BaseResources, fieldName: string): ResourceFieldPreimage => {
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
    const isResourceFieldPreimageCurrent = (preimage: ResourceFieldPreimage): boolean =>
      serializeResourceModelValue(Reflect.get(preimage.target, preimage.key)) === preimage.before

    const scraper = useMyhubScraper({
      isElectronEnvironment,
      getResourceFilePath: resource => getResourceFilePath(resource),
      captureTarget: captureResourceMenuMutationTarget,
      isTargetCurrent: isResourceMenuMutationTargetCurrent,
      isBatchSaveScopeCurrent,
      enqueueWrite: enqueueResourceViewWrite,
      scraperTableForResource,
      resourceModelPatchForField,
      projectResourceMenuCandidateFields,
      cacheOnlyPageIdForTarget,
      refreshCachedChildren: async (folderId, pageId) => {
        await folderTree.loadChildren(folderId, pageId)
      },
    })
    const {
      showScraperDialog,
      scraperMatches,
      scraperCurrentItem,
      searchScraper,
      confirmScraperUpdate,
      closeScraperDialog,
    } = scraper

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

    const bulkActions = useMyhubBulkActions({
      items,
      expandedChildren,
      resourceType,
      saveData,
      writeScope,
    })
    const {
      isMultiSelectMode,
      selectedItems,
      toggleMultiSelectMode,
      isItemSelected,
      toggleSelectItem,
      handleBatchAddTag,
      closeBatchAddTagDialog,
      handleBatchAddTagConfirm,
      handleBatchDeleteTag,
      closeBatchDeleteTagDialog,
      handleBatchDeleteTagConfirm,
      handleBatchDelete,
      closeBatchDeleteConfirmDialog,
      handleBatchDeleteConfirm,
      contextMenuItems,
      categoryPickerVisible,
      categoryPickerMode,
      categoryPickerMembers,
      categoryPickerSkipped,
      openCategoryPickerForResource,
      openBatchCategoryPicker,
      closeCategoryPicker,
      handleCategoryApplied,
    } = bulkActions

    function openResourceDossier(entities: readonly DossierEntity[], returnFocus?: () => void) {
      if (dossierStudioRequest.value) return
      if (!entities.length) {
        notify.toast('warning', studioText('studio'), t('common.resourceNotFound'))
        return
      }
      if (!openDossierStudio({ entities, returnFocus })) {
        notify.toast('warning', studioText('studio'), studioText('failure'))
      }
    }

    function openBatchDossier() {
      if (!isMultiSelectMode.value) return
      const entities = bulkActions.collectSelectedInstances().instances.flatMap(item => {
        const entity = dossierEntity(item.resourceType?.value ?? item.resourceType, item.id?.value ?? item.id)
        return entity ? [entity] : []
      })
      openResourceDossier(entities)
    }

    // 包装 context menu click handler，先处理文件夹操作
    const handleContextMenuClickWrapper = (payload: any) => {
      const menuItem = payload?.item
      const selectedResource = payload?.selectedItem
      if (menuItem && selectedResource) {
        const key = menuItem.key
        if (key === 'change-cover') {
          const target = resourceCoverTarget(
            BaseResources.extractPrimitiveValue(selectedResource.resourceType),
            BaseResources.extractPrimitiveValue(selectedResource.id),
          )
          if (target && canOpenCoverStudio() && isResourceLibraryPayloadCurrent(selectedResource)) {
            const defaultSrc = coverMenuPreviews.get(toRaw(menuItem))
            openUnifiedCoverStudio(target, { defaultSrc })
          }
          return
        }
        if (key === 'dossier') {
          if (!isMultiSelectMode.value && isResourceLibraryPayloadCurrent(selectedResource)) {
            const entity = dossierEntity(selectedResource.resourceType?.value ?? selectedResource.resourceType, selectedResource.id?.value ?? selectedResource.id)
            openResourceDossier(entity ? [entity] : [], getDossierMenuFocus(menuItem))
          }
          return
        }
        if (key === 'batchDossier') return openBatchDossier()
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
          if (isDisguiseModeEnabled()) return
          if (canOpenCoverStudio() && selectedResource.id) {
            openUnifiedCoverStudio({ targetKind: 'folder', targetType: '', targetId: String(selectedResource.id) })
          } else {
            openEditFolderDialog(selectedResource)
          }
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

    /** 重算筛选计数并推送给 FilterSidebar */
    const pushFilterData = () => {
      try {
        if (filterComposable.extractAllFilters) filterComposable.extractAllFilters()
        publishFilterData(filterComposable.getFilterData())
      } catch (_) { /* 忽略 */ }
    }

    /** 跨窗口收藏广播：规范身份 + resourceId 双条件匹配；同值幂等 */
    let disposeFavoriteChanged: (() => void) | null = null
    let disposeResourceNameChanged: (() => void) | undefined
    let disposeScopedFoldersChanged: (() => void) | undefined

    const matchesCommittedResource = (item: BaseResources, payload: { resourceType: string; resourceId: string }) =>
      String(item.id.value ?? '') === payload.resourceId &&
      normalizeMediaResourceIdentity(item.resourceType.value) === payload.resourceType

    const handleResourceNameCommitted = (payload: { resourceType: string; resourceId: string; name?: string; author?: string }) => {
      if (typeof payload?.resourceType !== 'string' || typeof payload.resourceId !== 'string') return
      const name = typeof payload.name === 'string' ? payload.name : undefined
      const author = payload.resourceType === 'novel' && typeof payload.author === 'string' ? payload.author : undefined
      if (name === undefined && author === undefined) return
      const update = (model: BaseResources) => {
        if (name !== undefined) model.name.value = name
        if (author !== undefined && model instanceof Novel) model.author.value = author
      }
      const patchSnapshot = (saver: typeof scopedSaver, model: BaseResources) => {
        if (name !== undefined) saver.applyPersistedPatch(payload.resourceId, { name }, 'resource-name')
        if (author !== undefined && model instanceof Novel) {
          saver.applyPersistedPatch(payload.resourceId, { author }, 'novel-author')
        }
      }
      if (name !== undefined) {
        collection.patchPending(JSON.stringify(['name', payload.resourceType, payload.resourceId]), hydrated => {
          for (const model of hydrated) {
            if (matchesCommittedResource(model, payload)) model.name.value = name
          }
        })
      }
      if (author !== undefined) {
        collection.patchPending(JSON.stringify(['author', payload.resourceType, payload.resourceId]), hydrated => {
          for (const model of hydrated) {
            if (model instanceof Novel && matchesCommittedResource(model, payload)) model.author.value = author
          }
        })
      }
      for (const item of items.value) {
        if (!(item instanceof BaseResources) || !matchesCommittedResource(item, payload)) continue
        update(item)
        patchSnapshot(scopedSaver, item)
      }
      for (const cache of folderTree.childrenCache.value.values()) {
        for (const source of cache.resources) {
          if (!source || typeof source !== 'object') continue
          const resourceId = BaseResources.extractPrimitiveValue(Reflect.get(source, 'id'))
          const resourceType = BaseResources.extractPrimitiveValue(Reflect.get(source, 'resourceType'))
          if (String(resourceId ?? '') !== payload.resourceId ||
              typeof resourceType !== 'string' || normalizeMediaResourceIdentity(resourceType) !== payload.resourceType) continue
          const instance = source instanceof BaseResources ? source : folderTreeResourceInstances.get(source)
          if (instance) {
            update(instance)
            const saver = cacheOnlyResourceSavers.get(`${payload.resourceType}::${payload.resourceId}`)
            if (saver && sameResourceObjectReference(saver.resource, instance)) {
              patchSnapshot(saver.saver, instance)
            }
          }
          if (!(source instanceof BaseResources)) {
            if (name !== undefined) Reflect.set(source, 'name', name)
            if (author !== undefined) Reflect.set(source, 'author', author)
          }
        }
      }
      const selected = detailPanel.selectedItem.value
      if (selected instanceof BaseResources && matchesCommittedResource(selected, payload)) update(selected)
      pushFilterData()
    }

    const catalogOpen = ref(false)
    const catalogDisguised = ref(isDisguiseModeEnabled())
    const catalogSupported = hasCatalogTools()
    const canOpenCatalog = computed(() => catalogSupported && !isFolderWindow.value && !catalogDisguised.value)
    function syncCatalogDisguise() {
      catalogDisguised.value = isDisguiseModeEnabled()
    }
    if (catalogSupported) {
      onMounted(() => {
        window.addEventListener('disguise-mode-changed', syncCatalogDisguise)
        window.addEventListener('storage', syncCatalogDisguise)
      })
      onBeforeUnmount(() => {
        window.removeEventListener('disguise-mode-changed', syncCatalogDisguise)
        window.removeEventListener('storage', syncCatalogDisguise)
      })
      watch(() => [pageConfig.value?.id, isFolderWindow.value], () => { catalogOpen.value = false }, { flush: 'sync' })
    }
    function openCatalog() {
      if (canOpenCatalog.value && !isDisguiseModeEnabled() && !pageWrites.isPreparing() &&
          !resourcePage.showEditDialog.value && !resourcePage.showAddDialog.value) {
        catalogOpen.value = true
      }
    }

    // Re-read committed tags through the current page owner and patch only the affected field.
    async function refreshCatalogTags(refs: CatalogRef[]) {
      const pageId = pageConfig.value?.id
      const currentLibrary = captureLibrarySession()
      const scope = captureBatchSaveScope()
      const identity = (raw: any) => {
        const type = BaseResources.extractPrimitiveValue(raw?.resourceType)
        const id = BaseResources.extractPrimitiveValue(raw?.id)
        return JSON.stringify([typeof type === 'string' ? normalizeMediaResourceIdentity(type) : null, String(id ?? '')])
      }
      const wanted = new Set(refs.map(identityRef => JSON.stringify([identityRef.resourceType, identityRef.resourceId])))
      const rootItems = scope.items.filter(item => wanted.has(identity(item)))
      const caches = [...folderTree.childrenCache.value.values()].flatMap(cache => cache.resources)
      if (!pageId || !isBatchSaveScopeCurrent(scope) ||
          (!rootItems.length && !caches.some(item => wanted.has(identity(item))))) return
      const refresh = window.electronAPI?.sqliteGetPageData
      if (!refresh) throw new Error('CATALOG_PAGE_UNAVAILABLE')
      const result = await refresh(pageId)
      if (!currentLibrary() || pageConfig.value?.id !== pageId || isDisguiseModeEnabled() ||
          !isBatchSaveScopeCurrent(scope)) return
      if (!result?.ok || !Array.isArray(result.data)) throw new Error('CATALOG_PAGE_UNAVAILABLE')
      const byIdentity = new Map<string, string[]>()
      for (const row of result.data) {
        const key = identity(row)
        const tags = BaseResources.extractPrimitiveValue(row?.tags)
        if (wanted.has(key) && Array.isArray(tags) && tags.every(tag => typeof tag === 'string')) byIdentity.set(key, tags)
      }
      const patchInstance = (item: BaseResources) => {
        const tags = byIdentity.get(identity(item))
        if (tags) item.tags.value = [...tags]
      }
      for (const item of scope.items) if (item instanceof BaseResources) patchInstance(item)
      for (const { resources } of folderTree.childrenCache.value.values()) {
        for (const row of resources) {
          if (!row || typeof row !== 'object') continue
          const tags = byIdentity.get(identity(row))
          if (!tags) continue
          if (row instanceof BaseResources) patchInstance(row)
          else {
            const instance = folderTreeResourceInstances.get(row)
            if (instance) patchInstance(instance)
            Reflect.set(row, 'tags', [...tags])
          }
        }
      }
      const detail = detailPanel.selectedItem.value
      if (detail instanceof BaseResources) patchInstance(detail)
      collection.patchPending(JSON.stringify(['catalog-tags', ...byIdentity.keys()]), hydrated => {
        for (const item of hydrated) patchInstance(item)
      })
      if (byIdentity.size) pushFilterData()
    }

    const handleFavoriteBroadcast = (payload: { resourceType: string; resourceId: string; isFavorite: boolean }) => {
      if (!payload || typeof payload.isFavorite !== 'boolean') return
      collection.patchPending(JSON.stringify(['favorite', payload.resourceType, payload.resourceId]), hydrated => {
        for (const item of hydrated) {
          if (matchesCommittedResource(item, payload)) item.isFavorite.value = payload.isFavorite
        }
      })
      let changed = false
      const patchedInstances = new Set<BaseResources>()
      const applyFavorite = (item: any): void => {
        if (!(item instanceof BaseResources)) return
        const id = BaseResources.extractPrimitiveValue(item.id?.value ?? item.id)
        if (String(id ?? '') !== payload.resourceId || canonicalTypeOf(item) !== payload.resourceType) return
        const field = item.isFavorite
        const current: unknown = field !== null && typeof field === 'object' && 'value' in field
          ? Reflect.get(field, 'value')
          : field
        const currentBool = current === true || current === 1
        if (currentBool !== payload.isFavorite) {
          if (field !== null && typeof field === 'object' && 'value' in field) Reflect.set(field, 'value', payload.isFavorite)
          else Reflect.set(item, 'isFavorite', payload.isFavorite)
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
      if (!canViewMediaGroups.value) {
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
      const hasCompatibleCurrentPageMember = group.members.some((member) =>
        resolveMediaPageId(normalizeMediaResourceIdentity(member.resourceType) ?? '') === currentPageId.value,
      )
      if (group.id !== target.groupId || group.pageId !== target.pageId ||
          (group.pageId !== currentPageId.value && !hasCompatibleCurrentPageMember)) {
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
    const handleResourceActionWithSource =
      useMyhubResourceActionDispatch<ReturnType<typeof captureBatchSaveScope>>({
        items,
        isFolderWindow,
        folderWindowPageId: () => props.folderWindowScope?.pageId,
        pageConfigId: () => pageConfig.value?.id,
        currentPageId,
        resourceType,
        isElectronEnvironment,
        supportsRunningTracking,
        gameInitialPlayTimes,
        showTerminateConfirmDialog,
        resourceToTerminate,
        currentReadingNovel,
        showNovelReader,
        showEbookReaderV2,
        ebookReaderV2FilePath,
        epubReadingSession,
        novelReaderResolvedPath,
        readerCloseError,
        novelReaderSession,
        comicReaderProgressSession,
        comicViewerSession,
        gameRunningStore,
        scopedSaver,
        pageWrites,
        captureBatchSaveScope,
        isBatchSaveScopeCurrent,
        isResourceLibraryPayloadCurrent,
        getGameSessionResourceRef,
        isModernGameSessionApiAvailable,
        getGameProcessBindingReturnFocusTarget,
        resourceOpenWithKind,
        captureResourceOpenWithAction,
        resourceOpenWithInFlight,
        currentComicOpenRequestGeneration: () => comicOpenRequestGeneration,
        advanceComicOpenRequestGeneration: () => ++comicOpenRequestGeneration,
        advanceNovelReaderGeneration: () => ++novelReaderGeneration,
        beginAction,
        isActionGenerationCurrent,
        isDisposed,
        isResourceOpenWithActionCurrent,
        isExecutableMenuActionTargetCurrent: (snapshot, resource) =>
          isExecutableMenuActionTargetCurrent(snapshot, resource),
        isExecutableMenuActionRuntimeCurrent: snapshot =>
          isExecutableMenuActionRuntimeCurrent(snapshot),
        reportExecutableMenuStateChanged: snapshot =>
          reportExecutableMenuStateChanged(snapshot),
        openGameProcessBindingDialog,
        sameResourceObjectReference,
        sameGameSessionResourceRef,
        isResourceRunning,
        isGameSessionTerminationForbidden,
        notifyGameSessionTerminationForbidden,
        notifyGameProcessBindingPending,
        clearActiveExecutableMenuTerminateTarget: () => {
          activeExecutableMenuTerminateTarget = null
        },
        closeResourceDetail: () => (resourcePage as any).closeDetail?.(),
        getDetailSelectedItem: () => detailPanel.selectedItem?.value ?? null,
        saveData,
        captureResourceMenuMutationTarget,
        isResourceMenuMutationTargetCurrent,
        getCacheOnlyResourceSaver,
        persistPageScope,
        enqueueResourceViewWrite,
        buildResourceModelCandidate,
        buildResourceModelFieldPatch,
        resourceModelPatchForField,
        projectResourceMenuCandidateFields,
        resourceOpenWithErrorKey,
        recordResourceOpenWithVisit,
        readResourceOpenWithSourceRow,
        createNovelReaderSourceSession,
        createComicReaderProgressSession,
        activateComicReaderProgressSession,
        retireActiveComicReaderProgressSession,
        retireNovelReaderSession,
        reportComicReaderProgressFailure,
        saveNovelReaderVisit,
      })
    const handleResourceAction = (resource: any, options?: ResourceActionOptions, novelOpener?: HTMLElement) => {
      pendingNovelDetailOpener = null
      if (!novelOpener || !(resource instanceof BaseResources)) return handleResourceActionWithSource(resource, options)
      const detailOpener = {
        resource,
        opener: novelOpener,
        workspace: novelOpener.closest<HTMLElement>('.generic-resource-workspace'),
      }
      pendingNovelDetailOpener = detailOpener
      return handleResourceActionWithSource(resource, options).finally(() => {
        if (pendingNovelDetailOpener === detailOpener) pendingNovelDetailOpener = null
      })
    }

    const quickLookContext = useQuickLookContext()
    const quickLookFolderScope = ref<{ folderId: string; visibleCount: number } | null>(null)
    const quickLookResourceKey = (item: BaseResources): string | null => {
      const reference = getResourceReferenceFromItem(item, currentPageId.value)
      return reference ? `${reference.pageId}::${reference.resourceType}::${reference.resourceId}` : null
    }
    function quickLookOrderedItems(): BaseResources[] {
      const selected = detailPanel.selectedItem.value
      const scope = quickLookFolderScope.value
      const cache = scope ? folderTree.childrenCache.value.get(scope.folderId) : null
      if (selected instanceof BaseResources && scope && cache) {
        const rows = cache.resources.slice(0, Math.max(0, scope.visibleCount))
        const children = rows
          .map((row: unknown) => getFolderTreeResourceInstance(row))
          .filter((item: BaseResources | null): item is BaseResources => item instanceof BaseResources)
        const selectedKey = quickLookResourceKey(selected)
        if (selectedKey && children.some(item => quickLookResourceKey(item) === selectedKey)) return children
      }
      return resourcePage.paginatedItems.value as BaseResources[]
    }
    const unregisterQuickLookContext = quickLookContext.register<BaseResources>({
      scope: 'resource-library',
      getOrderedItems: quickLookOrderedItems,
      getSelectedItem: () => detailPanel.selectedItem.value as BaseResources | null,
      getKey: (item) => {
        const reference = getResourceReferenceFromItem(item, currentPageId.value)
        return reference ? `${reference.pageId}::${reference.resourceType}::${reference.resourceId}` : null
      },
      getResource: item => item,
      getResourceType: item => String(normalizeResourceType(
        BaseResources.extractPrimitiveValue(item.resourceType?.value ?? item.resourceType) ?? currentPageId.value,
      ) ?? currentPageId.value),
      getTitle: item => String(BaseResources.extractPrimitiveValue(item.name?.value ?? item.name) ?? ''),
      getSubtitle: item => {
        const path = BaseResources.extractPrimitiveValue(item.resourcePath?.value ?? item.resourcePath)
        if (typeof path !== 'string') return undefined
        return /\.([a-z0-9]{1,12})$/i.exec(path.split(/[\\/]/).pop() ?? '')?.[1]?.toUpperCase()
      },
      selectItem: item => detailPanel.show(item),
      openItem: async (item, mode) => {
        if (mode === 'system') {
          return await handleResourceActionWithSource(item, { temporaryChoice: { mode: 'system' } })
        }
        return await handleResourceAction(item)
      },
      isActive: () => {
        const routeName = String(route?.name ?? '')
        return !isFolderWindow.value && (!routeName || routeName === currentPageId.value)
      },
    })
    onBeforeUnmount(unregisterQuickLookContext)

    function handleQuickLookKeydown(event: KeyboardEvent, item: BaseResources): void {
      if (!(event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space')) return
      if (isMultiSelectMode.value || hasBlockingShortcutOverlay(false)) return
      const target = event.target
      if (isNestedQuickLookInteractiveTarget(target, event.currentTarget)) return
      if (target instanceof Element) {
        if (target.closest('input, select, textarea, [contenteditable="true"], audio, video')) return
      }
      event.preventDefault()
      event.stopPropagation()
      detailPanel.show(item)
      quickLookContext.openSelected()
    }

    function handleQuickLookRootClick(_event: MouseEvent, item: BaseResources): void {
      quickLookFolderScope.value = null
      showDetailAndRecordActivity(item)
    }

    function rememberQuickLookFolderScope(event: Event): void {
      const target = event.target
      const scopeElement = target instanceof Element ? target.closest<HTMLElement>('[data-quicklook-folder-scope]') : null
      const folderId = scopeElement?.dataset.quicklookFolderScope?.trim() ?? ''
      const visibleCount = Number(scopeElement?.dataset.quicklookVisibleCount)
      quickLookFolderScope.value = folderId && Number.isFinite(visibleCount)
        ? { folderId, visibleCount: Math.max(0, visibleCount) }
        : null
    }

    function handleFolderTreeQuickLookKeydown(event: KeyboardEvent, rawResource: unknown): void {
      if (!(event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space')) return
      if (isMultiSelectMode.value || hasBlockingShortcutOverlay(false)) return
      rememberQuickLookFolderScope(event)
      const instance = getFolderTreeResourceInstance(rawResource)
      if (instance) handleQuickLookKeydown(event, instance)
    }

    // PLAN-030：关闭查看器与翻页统一委托给漫画查看器会话（唯一所有者）。
    // 持久化进度的 close 先 drain 该来源 owner；失败时留在查看器并保留重试状态。
    const readerFieldsAreEmpty = (session: NovelReaderSourceSession): boolean =>
      session.pendingVisitAt === null && Object.keys(session.pendingFields).length === 0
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

    const handleNovelReaderEscape = (event: KeyboardEvent) => {
      if (!showNovelReader.value || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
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
    const filteredItems = computed(() => {
      const selection = creatorFilter.value
      const source = selection
        ? filterComposable.filteredGames.value.filter(item => matchesEditorialCreator(item, selection))
        : filterComposable.filteredGames.value
      if (!collapseRepeatedStills.value || currentPageId.value !== 'single-image') return source
      const identityOf = (item: unknown): { type: string; id: string; path: string } => {
        if (!item || typeof item !== 'object') return { type: '', id: '', path: '' }
        const row = item as { resourceType?: unknown; id?: unknown; resourcePath?: unknown }
        const typeValue = BaseResources.extractPrimitiveValue(row.resourceType)
        const idValue = BaseResources.extractPrimitiveValue(row.id)
        const pathValue = BaseResources.extractPrimitiveValue(row.resourcePath)
        return {
          type: typeof typeValue === 'string' ? typeValue : '',
          id: typeof idValue === 'string' ? idValue : '',
          path: typeof pathValue === 'string' ? pathValue : '',
        }
      }
      return foldRepeatedStillMembers(
        source,
        item => {
          const identity = identityOf(item)
          return normalizeMediaResourceIdentity(identity.type) === 'singleImage'
            && !isAnimatedGifResource(identity.type, identity.path)
        },
        item => {
          const identity = identityOf(item)
          return groupCardBadgeProjection.find(identity.type, identity.id)?.id ?? null
        },
      )
    })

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

    const contextMenuHandlers: Record<string, (item: any) => unknown | Promise<unknown>> = {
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
      scraper: (item: any) => searchScraper(item),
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
      const arePathPreimagesCurrent = () => pathPreimages.every(isResourceFieldPreimageCurrent)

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
                isResourceFieldPreimageCurrent(sizePreimage)) {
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
          if (sizeUpdate !== undefined && isResourceFieldPreimageCurrent(sizePreimage)) {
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

    let pendingAddCategoryIds: string[] = []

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
          const requestedCategoryIds = [...pendingAddCategoryIds]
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

              const currentLibrary = captureLibrarySession()
              const sourceCandidate = newItem.getSaveData()
              const coverSource = ['coverPath', 'cover', 'thumbnail', 'thumbnailPath']
                .map(field => BaseResources.extractPrimitiveValue(newItem[field]))
                .find(value => typeof value === 'string' && value.trim())
              const sourceAllowed = await authorizeNewResourceSource({
                resourceId,
                resourcePath: String(sourceCandidate.resourcePath ?? ''),
                resourceType: rawType,
                coverPath: typeof coverSource === 'string' && !/^data:/i.test(coverSource) ? coverSource : undefined,
                storageBinding: sourceCandidate.storageBinding ?? undefined,
              })
              if (!sourceAllowed) throw new Error('来源受保护或当前无法核实，未生成封面或保存资源')
              if (!currentLibrary() || !isBatchSaveScopeCurrent(currentScope)) return null

              const coverPatch = await coverManager.processCoverForResource(
                newItem,
                resourceType.value,
                resourceId,
              )
              if (!currentLibrary() || !isBatchSaveScopeCurrent(currentScope)) return null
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
                if (!currentLibrary() || !isBatchSaveScopeCurrent(currentScope)) return null
              }

              if (!currentLibrary() || !isBatchSaveScopeCurrent(currentScope)) return null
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

              if (requestedCategoryIds.length > 0) {
                const member = categoryMemberRefFromItem(newItem, resourceType.value)
                const categoryApi = window.electronAPI
                if (member && typeof categoryApi?.categoryMembersApply === 'function') {
                  try {
                    const categoryList = await categoryApi.categoryList()
                    if (!categoryList?.ok || !Array.isArray(categoryList.data?.categories)) {
                      notify.toast('warning', t('categories.detail.title'), t('categories.importSelector.linkFailed'))
                    } else {
                      const allowedResourceTypesByCategory = new Map(
                        categoryList.data.categories.map(category => [category.id, category.allowedResourceTypes]),
                      )
                      const linkResult = await applyImportedCategoryMemberships({
                        api: input => categoryApi.categoryMembersApply(input),
                        categoryIds: requestedCategoryIds,
                        members: [member],
                        allowedResourceTypesByCategory,
                      })
                      if (!linkResult.ok) {
                        notify.toast('warning', t('categories.detail.title'), t('categories.importSelector.linkFailed'))
                      }
                    }
                  } catch {
                    notify.toast('warning', t('categories.detail.title'), t('categories.importSelector.linkFailed'))
                  }
                } else {
                  notify.toast('warning', t('categories.detail.title'), t('categories.importSelector.linkFailed'))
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
          const editForm = resourcePage.editForm.value
          const editing = resourcePage.showEditDialog.value && editForm
          const baseline = editing ? editBaselines.get(editForm) : undefined
          if (editing && !baseline) return false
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
          const candidateUpdates = baseline ? { ...baseline, ...updates } : updates
          const changedInput = (field: string) => updates[field] !== undefined &&
            (!baseline || JSON.stringify(BaseResources.extractPrimitiveValue(updates[field])) !== JSON.stringify(baseline[field]))

          if (menuTarget?.cacheOnly) {
            const before = item.getSaveData()
            const descriptor = registeredResourceInstanceDescriptor(item)
            if (!descriptor || !isResourceMenuMutationTargetCurrent(menuTarget)) return false
            const candidate = buildResourceMenuEditCandidate(menuTarget, candidateUpdates)
            const hasCoverUpdate = ['coverPath', 'cover', 'thumbnail', 'thumbnailPath'].some(
              changedInput,
            )
            if (hasCoverUpdate) {
              const processedItem = await coverManager.processCoverForResource(candidate, descriptor.pageType, menuTarget.id)
              if (!isResourceMenuMutationTargetCurrent(menuTarget)) return false
              if (processedItem) Object.assign(candidate, processedItem)
            }
            if (changedInput('resourcePath') && isElectronEnvironment.value) {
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
                let persisted = candidateData
                if (baseline) {
                  persisted = await saver.saveGuardedEdit(item, candidateData, buildEditGuard(baseline, candidateData),
                    committed => buildResourceModelCandidate(item, committed).getSaveData())
                } else {
                  await saver.saveResourceCandidate(item, candidateData)
                }
                if (!isBatchSaveScopeCurrent(currentScope) || !isResourceMenuMutationTargetCurrent(menuTarget)) {
                  return { persisted: true, projected: false }
                }
                projectSavedCandidateToCache(menuTarget, before, baseline ? stableCommittedFields(item, before, persisted) : persisted)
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
              let candidate = buildResourceModelCandidate(item, candidateUpdates)
              const hasCoverUpdate = ['coverPath', 'cover', 'thumbnail', 'thumbnailPath'].some(
                changedInput,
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

              if (changedInput('resourcePath') && isElectronEnvironment.value) {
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
              let persisted = candidateData
              if (baseline) {
                persisted = await scopedSaver.saveGuardedEdit(item, candidateData, buildEditGuard(baseline, candidateData),
                  committed => buildResourceModelCandidate(item, committed).getSaveData())
              } else if (isFolderWindow.value) {
                await scopedSaver.saveResourceCandidate(item, candidateData)
              } else {
                await scopedSaver.saveDirtyResources([candidate])
              }

              if (isCapturedTargetCurrent()) {
                const projection = baseline ? stableCommittedFields(item, before, persisted) : persisted
                if (menuTarget) projectSavedCandidateToCache(menuTarget, before, projection)
                else {
                  const patches = baseline
                    ? buildResourceModelFieldPatch(item, buildResourceModelCandidate(item, projection), projection)
                    : modelFieldPatch ?? []
                  for (const patch of patches) {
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
      contextMenuItems: contextMenuItems.value,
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

    watch(resourcePage.editForm, (form) => {
      if (!form) return
      const id = BaseResources.extractPrimitiveValue(form.id)
      const type = BaseResources.extractPrimitiveValue(form.resourceType)
      const target = menuEditTarget.value?.resource ?? items.value.find(item =>
        item instanceof BaseResources && item.id.value === id && item.resourceType.value === type,
      )
      if (target instanceof BaseResources && target.id.value === id && target.resourceType.value === type) {
        editBaselines.set(form, JSON.parse(JSON.stringify(target.getSaveData())))
      }
    }, { flush: 'sync' })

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

    const enrichmentJobs = useMyhubEnrichmentJobs({
      getItems: () => items.value,
      enrichment,
      isElectronEnvironment: () => isElectronEnvironment.value,
      getResourceType: () => resourceType.value,
      getPageId: () => pageConfig.value?.id,
      getResourceClass: () => ResourceClass,
      getElectronApi: () => window.electronAPI,
      getResourceFilePath,
      resourceOpenWithBindingSnapshot,
      availabilityRevisions,
      setFileExists,
      extractAvailabilityFilters: () => filterComposable.extractAvailabilityFilters?.(),
      getFilterData: () => filterComposable.getFilterData(),
      publishFilterData,
      updateResourceSize: (item, size) => updateResourceSize(item, size),
      saveData: async () => { await saveData() },
      getFolderVideos: (item, path) => videoFolderComposable.getFolderVideos({ ...item, folderPath: path }),
      getVideoDuration,
      getAudioDuration,
      audioDurationInFlight,
    })
    const { runEnrichmentBatch, checkFileExistence, audioDurationInFlightKeys } = enrichmentJobs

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
    const handleDetailActionImpl = (actionKey: string, item: any, opener?: HTMLElement) => {
      switch (actionKey) {
        case 'open':
        case 'play':
        case 'read':
        case 'read-v2':
        case 'visit':
        case 'launch':
          if (actionKey === 'read-v2') {
            const options = { handlerName: 'openEpubReaderV2' }
            return opener ? handleResourceAction(item, options, opener) : handleResourceAction(item, options)
          }
          if (actionKey === 'read' && opener) return handleResourceAction(item, undefined, opener)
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
      const detail = {
        id,
        name: BaseResources.extractPrimitiveValue(item.name) || '',
        filePath,
        resourcePath: filePath,
        storageBinding: BaseResources.extractPrimitiveValue(item.storageBinding) || null,
        artist: BaseResources.extractPrimitiveValue(item.artist) || '',
        duration: BaseResources.extractPrimitiveValue(item.duration) || 0,
        coverPath: BaseResources.extractPrimitiveValue(item.coverPath) || '',
      }
      emitRendererEvent('global-add-to-playlist', detail)
    }

    // 事件桥只回调当前 GRV 的 Options API 方法；它不读取/创建第二套菜单状态。
    const handleResourceLibraryContextMenu = (event: MouseEvent, resource: BaseResources): void => {
      const proxy = currentInstance?.proxy as unknown as ResourceViewContextMenuProxy | undefined
      const handler = proxy?.handleContextMenu
      if (typeof handler === 'function') handler.call(proxy, event, resource)
    }
    const handleResourceLibraryFolderContextMenu = (payload: FolderContextMenuPayload): void => {
      const proxy = currentInstance?.proxy as unknown as ResourceViewContextMenuProxy | undefined
      const handler = proxy?.handleFolderCardContextMenu
      if (typeof handler === 'function') handler.call(proxy, payload)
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

    const refreshLegacyPlaytimeDisplays = () => {
      if (writeScope.isDisposed() || !supportsRunningTracking.value) return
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
      disposeResourceNameChanged = window.electronAPI?.onResourceNameChanged?.(handleResourceNameCommitted)
      if (isFolderWindow.value) {
        disposeScopedFoldersChanged = window.electronAPI?.onFoldersChanged?.(payload => {
          const scope = props.folderWindowScope
          if (!scope || payload?.changeType !== 'resources-moved' ||
              !payload.affectedFolderIds?.includes(scope.folderId)) return
          const detailId = primitiveWorkspaceResourceId(detailPanel.selectedItem.value)
          void collection.loadScoped(scope.folderId).then(() => {
            if (workspaceTabDisposed || props.folderWindowScope?.folderId !== scope.folderId) return
            if (detailId && primitiveWorkspaceResourceId(detailPanel.selectedItem.value) === detailId) {
              const replacement = items.value.find(item => primitiveWorkspaceResourceId(item) === detailId)
              if (replacement) detailPanel.show(replacement)
              else detailPanel.close()
            }
          }).catch(() => { /* Keep the current snapshot if the scoped read fails. */ })
        })
      }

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
      if (useLegacyGameLifecycle && !writeScope.isDisposed() && isElectronEnvironment.value && window.electronAPI && window.electronAPI.onGameProcessEnded) {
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

      if (useLegacyGameLifecycle && !writeScope.isDisposed()) {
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
      disposeFolderDialog()
      folderDialogFromPicker.value = false
      workspaceTabDisposed = true
      // Round 22C6: 作废旧请求，防 dispose 后晚到写入 items/flags/回调（幂等）
      disposeResourceNameChanged?.()
      disposeScopedFoldersChanged?.()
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
          if (result.ok === false) {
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
      const seriesId = BaseResources.extractPrimitiveValue(series.id)
      const episodeRoot = BaseResources.extractPrimitiveValue(series.resourcePath) ??
        BaseResources.extractPrimitiveValue((series as any).folderPath)
      if (typeof episodeRoot !== 'string' || !episodeRoot) return { ok: false, code: 'OPEN_WITH_TARGET_INVALID' }
      const pathRef: VideoPathRef = {
        episodeRoot,
        ...(typeof seriesId === 'string' && seriesId ? { episodeScope: { kind: 'anime', id: seriesId } } : {}),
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
        const resultCode = result && 'code' in result && typeof result.code === 'string' ? result.code : undefined
        if (resultCode === 'RESOURCE_SCOPE_CHANGED') {
          closeResourceOpenWithDialog()
          return
        }
        resourceOpenWithDialogBusy.value = false
        resourceOpenWithDialogErrorKey.value = resourceOpenWithErrorKey(resultCode)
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
        canonicalPages: previewKind === 'manga' && previewLoader.ownsCanonicalImagePreview(selected),
      })

      if (previewKind !== 'manga' || !(selected instanceof BaseResources)) {
        retireActiveComicReaderProgressSession()
        return
      }

      const scope = captureBatchSaveScope()
      const sourcePageId = (isFolderWindow.value ? props.folderWindowScope?.pageId : pageConfig.value?.id) ||
        currentPageId.value
      const isSourceCurrent = () => !isDisposed() && isBatchSaveScopeCurrent(scope) &&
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
        if (window.electronAPI?.saveMangaReading) session.pendingVisitAt = new Date().toISOString()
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
    watch(creatorFilter, () => { resourcePage.currentPage.value = 1 })
    const mountCollection = computed(() => (resourcePage.paginatedItems.value?.length ?? 0) > 0 || hasVisibleFolders.value)
    // 资源卡唯一身份 key 解析器（保留现有规范 id 语义）。
    const resourceItemKey = (item: BaseResources): string => String(item.id?.value ?? item.id)
    const collectionViewMode = computed(() => viewMode.value === 'groups' ? preferredViewMode.value : viewMode.value)
    const coverIdentity = (item: BaseResources) => quickLookResourceKey(item) || JSON.stringify([currentPageId.value, resourceItemKey(item)])
    const canFavoriteCard = (item: BaseResources) => isFavoritableResourceType(canonicalTypeOf(item))
    function toggleCardFavorite(item: BaseResources) {
      if (!canFavoriteCard(item) || !resourcePage.paginatedItems.value.includes(item) || !isResourceLibraryPayloadCurrent(item)) return
      return cardFavorite.toggle(coverIdentity(item), item)
    }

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
      } else if (item.action === 'toggleCollapseRepeatedStills') {
        if (currentPageId.value === 'single-image') {
          collapseRepeatedStills.value = !collapseRepeatedStills.value
          resourcePage.resetToFirstPage()
        }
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
          existingItems: items,
          saveData: async () => { await saveData() },
          notify,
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

    const mediaGroupActions = useMyhubMediaGroupActions({
      mg,
      currentPageId,
      selectedGroup,
      groupMutating,
      changeMainSelected,
      addMemberSelected,
      addMemberRole,
      addMemberCanConfirm,
      showGroupChangeMainPicker,
      showGroupAddMemberPicker,
      showGroupMergeDialog,
      showGroupSplitDialog,
      showGroupDetailPanel,
      mergeSourceGroups,
      mergeOffset,
      mergeHasMore,
      mergeLoading,
      t,
    })
    const {
      changeMainCandidates,
      changeMainCanConfirm,
      handleGroupChangeMain,
      handleGroupChangeMainConfirm,
      handleGroupAddMember,
      handleGroupAddMemberConfirm,
      handleGroupRemoveMember,
      handleGroupMerge,
      loadMergeCandidates,
      handleMergeLoadMore,
      roleKey,
      handleGroupMergeConfirm,
      handleGroupSplit,
      handleGroupSplitConfirm,
      handleGroupDissolve,
      handleGroupCreated,
    } = mediaGroupActions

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
        if (isDisposed() || !isBatchSaveScopeCurrent(scope) ||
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
      libraryCoverFits,
      libraryCoverFit,
      showLibraryCoverFit,
      getLibraryCoverShape,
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
      viewMode, setCollectionViewMode, creatorFilter, handleCreatorClick, handleDetailTagClick, coverIdentity, canFavoriteCard, cardFavorite, toggleCardFavorite,
      toggleViewMode, mg, selectedGroup,
      showGroupCreateDialog, showGroupDetailPanel,
      handleGroupDissolve, handleGroupCreated,
      handleGroupChangeMain, handleGroupChangeMainConfirm,
      handleGroupAddMember, handleGroupAddMemberConfirm, handleGroupRemoveMember,
      handleGroupMerge, handleGroupMergeConfirm,
      handleGroupSplit, handleGroupSplitConfirm,
      handleGroupPlay, handleGroupContextAction, closeGroupContextMenu,
      handleGroupContextMenu, groupSectionResources,
      handleGroupSectionSelect, handleGroupSectionContextMenu,
      handleGroupSectionMemberSelect, handleGroupSectionUngroupedSelect,
      getGroupBadge, getGroupBadgeId, handleGroupBadgeClick, canEditSelectedMediaGroup,
      showGroupContextMenu, groupContextMenuPos, groupContextMenuElement, groupContextMenuItems, groupMutating,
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
      handleQuickLookKeydown,
      quickLookResourceKey,
      handleQuickLookRootClick,
      handleFolderTreeQuickLookKeydown,
      resourceLibraryActions,
      terminateGame,
      // PLAN-030：漫画查看器会话状态与方法（同一 ref / 同一函数，不复制第二份）
      showComicViewer: comicViewerSession.showComicViewer,
      comicResumedPageIndex: comicViewerSession.resumedPageIndex,
      comicBoundAlbumId: comicViewerSession.boundAlbumId,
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
      handleNovelReaderEscape,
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
        ...readerSessions.getExitOwners(),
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
      handleAddConfirm: (data: any, categoryIds: string[] = []) => {
        pendingAddCategoryIds = Array.isArray(categoryIds) ? [...categoryIds] : []
        return Promise.resolve(resourcePage.handleAddConfirm(data)).finally(() => {
          pendingAddCategoryIds = []
        })
      },
      // Round 23D 阶段一内部第二个步骤：覆盖 resourcePage.toolbarConfig（其 items 为页面配置，
      // 不含模式切换入口），改用本组件产出的 toolbarConfig（含网格/列表/媒体组切换入口）。
      toolbarConfig,
      scopeActions,
      catalogOpen,
      catalogSupported,
      canOpenCatalog,
      openCatalog,
      refreshCatalogTags,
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
      canOpenDossierStudio,
      studioText,
      openBatchDossier,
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
      filteredItems,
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
      isFolderDeletePreviewLeaf,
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
      filterBridgeActions: {
        updateFilterData: resourceFilterBridge.updateFilterData,
        handleFilterEvent: resourceFilterBridge.handleFilterEvent,
      },
      dispatchFilterSelect,
      dispatchFilterExclude,
      dispatchFilterClear,
      getResourceLibraryCardMeta,
    }

}
