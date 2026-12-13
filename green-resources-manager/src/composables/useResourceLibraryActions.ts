import type { ActionExecutionResult } from '../utils/ResourceActionHandlers'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import type { ResourceFolderData } from '../types/ResourceFolder'
import type { ContextMenuItem } from './useResourceContextMenu'
import { normalizeMediaResourceIdentity } from '../utils/mediaResourceIdentity'
import { isFavoritableResourceType } from '../utils/favoriteStatus'
import { isResourceOpenWithChoice } from '../utils/resourceOpenWith'
import type { ResourceOpenWithChoice } from '../types/resourceOpenWith'

export type ResourceActionOptions = {
  readonly handlerName?: string
  readonly temporaryChoice?: ResourceOpenWithChoice | null
}

export type ResourceContextMenuPayload = {
  readonly item: ContextMenuItem
  readonly selectedItem: BaseResources | ResourceFolderData
}

export type FolderContextMenuPayload = {
  readonly event: MouseEvent
  readonly folder: ResourceFolderData
  readonly menuItems: ContextMenuItem[]
}

export type ResourceLibraryActionCallbacks = {
  readonly handleResourceAction: (
    resource: BaseResources,
    options?: ResourceActionOptions,
  ) => Promise<ActionExecutionResult>
  readonly handleContextMenu: (event: MouseEvent, resource: BaseResources) => void
  readonly handleContextMenuClick: (
    payload: ResourceContextMenuPayload,
  ) => void | Promise<void>
  readonly handleFolderCardContextMenu: (payload: FolderContextMenuPayload) => void
  readonly handleFolderClick: (folder: ResourceFolderData) => void | Promise<void>
  readonly handleFolderTreeOpenWindow: (folderId: string) => void | Promise<void>
  readonly handleFolderTreeOpenTab?: (folderId: string) => void | Promise<void>
  readonly showAddDialogHandler: () => void
  readonly openAddFolderDialog: (parentId?: string | null) => void
  readonly isResourceCurrent?: (resource: BaseResources) => boolean
  readonly isFolderCurrent?: (folder: ResourceFolderData) => boolean
  /** A tree open-window event carries only an id, so the caller must verify current membership by id. */
  readonly isFolderIdCurrent?: (folderId: string) => boolean
}

const RESOURCE_MENU_KEYS = new Set([
  'detail',
  'launch',
  'launchWithLocale',
  'terminate',
  'folder',
  'screenshot-folder',
  'update-folder-size',
  'compress',
  'compress-to',
  'compress-here',
  'extract',
  'extract-here',
  'edit',
  'change-cover',
  'dossier',
  'batchDossier',
  'remove',
  'delete',
  'resource-trash',
  'play',
  'addToPlaylist',
  'visit',
  'refresh-favicon',
  'read',
  'read-v2',
  'open',
  'open-with',
  'openWithDefault',
  'scraper',
  'manageCategories',
  'toggleFavorite',
  'assignToFolder',
  'unassignFromFolder',
  'moveToFolder',
  'batchAddTag',
  'batchDeleteTag',
  'batchDelete',
  'batchAddCategory',
  'batchRemoveCategory',
])

const FOLDER_MENU_KEYS = new Set([
  'openFolderInTab',
  'openFolderInWindow',
  'expandFolderInline',
  'createSubfolder',
  'moveFolderAction',
  'editFolderAction',
  'edit-cover',
  'deleteFolderAction',
])

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function primitiveString(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function resourceIdentity(resource: BaseResources): string | null {
  const id = primitiveString(BaseResources.extractPrimitiveValue(resource.id))
  if (!id) return null
  const rawType = BaseResources.extractPrimitiveValue(resource.resourceType)
  if (typeof rawType !== 'string') return null
  const type = normalizeMediaResourceIdentity(rawType)
  if (!type) return null
  return `${type}:${id}`
}

function isResource(value: unknown): value is BaseResources {
  return value instanceof BaseResources && resourceIdentity(value) !== null
}

function isFolder(value: unknown): value is ResourceFolderData {
  if (!isObject(value) || !('id' in value) || primitiveString(value.id) === null) return false
  if ('pageId' in value && typeof value.pageId !== 'string') return false
  if ('resourceType' in value && typeof value.resourceType !== 'string') return false
  if ('name' in value && typeof value.name !== 'string') return false
  return true
}

function isContextMenuItem(value: unknown): value is ContextMenuItem {
  if (!isObject(value) || !('key' in value) || typeof value.key !== 'string' || value.key.trim() === '') {
    return false
  }
  return 'icon' in value && typeof value.icon === 'string'
    && 'label' in value && typeof value.label === 'string'
}

function isMouseEvent(value: unknown): value is MouseEvent {
  return typeof MouseEvent !== 'undefined' && value instanceof MouseEvent
}

function hasValidActionOptions(value: unknown): value is ResourceActionOptions | undefined {
  if (value === undefined) return true
  if (!isObject(value)) return false
  let keys: (string | symbol)[]
  try { keys = Reflect.ownKeys(value) } catch { return false }
  if (keys.some(key => typeof key !== 'string' || !['handlerName', 'temporaryChoice'].includes(key))) return false
  if ('handlerName' in value && value.handlerName !== undefined &&
      (typeof value.handlerName !== 'string' || value.handlerName.trim() === '')) return false
  if ('temporaryChoice' in value && value.temporaryChoice !== null &&
      !isResourceOpenWithChoice(value.temporaryChoice)) return false
  return true
}

export function useResourceLibraryActions(callbacks: ResourceLibraryActionCallbacks) {
  // This is an in-flight duplicate fence only. It owns no selection, dialog,
  // availability, or business state and is cleared as soon as the callback settles.
  const activeDispatches = new Set<string>()

  async function dispatchOnce<T>(key: string, callback: () => Promise<T> | T): Promise<T | undefined> {
    if (activeDispatches.has(key)) return undefined
    activeDispatches.add(key)
    try {
      return await callback()
    } finally {
      activeDispatches.delete(key)
    }
  }

  function isCurrentResource(resource: BaseResources): boolean {
    return callbacks.isResourceCurrent ? callbacks.isResourceCurrent(resource) : true
  }

  function isCurrentFolder(folder: ResourceFolderData): boolean {
    return callbacks.isFolderCurrent ? callbacks.isFolderCurrent(folder) : true
  }

  async function onResourceAction(
    resource: unknown,
    options?: ResourceActionOptions,
  ): Promise<ActionExecutionResult | undefined> {
    if (!isResource(resource) || !isCurrentResource(resource) || !hasValidActionOptions(options)) {
      return undefined
    }
    const identity = resourceIdentity(resource)
    if (!identity) return undefined
    const handlerName = options?.handlerName || ''
    return dispatchOnce(`resource-action:${identity}:${handlerName}`, () =>
      callbacks.handleResourceAction(resource, options),
    )
  }

  function onResourceContextMenu(event: unknown, resource: unknown): void {
    if (!isMouseEvent(event) || !isResource(resource) || !isCurrentResource(resource)) return
    callbacks.handleContextMenu(event, resource)
  }

  async function onContextMenuClick(payload: unknown): Promise<void> {
    if (!isObject(payload) || !('item' in payload) || !('selectedItem' in payload)) return
    const menuItem = payload.item
    if (!isContextMenuItem(menuItem)) return

    const selectedItem = payload.selectedItem
    const key = menuItem.key
    if (isResource(selectedItem)) {
      if (!RESOURCE_MENU_KEYS.has(key) || !isCurrentResource(selectedItem)) return
      const identity = resourceIdentity(selectedItem)
      if (!identity) return
      if (key === 'toggleFavorite') {
        const rawType = BaseResources.extractPrimitiveValue(selectedItem.resourceType?.value ?? selectedItem.resourceType)
        if (typeof rawType !== 'string' || !isFavoritableResourceType(rawType)) return
        // The BaseView consumes duplicate clicks from one menu snapshot. Separate
        // reopened-menu intents must reach favoriteService's existing desired-state queue.
        await callbacks.handleContextMenuClick({ item: menuItem, selectedItem })
        return
      }
      await dispatchOnce(`context-menu:${identity}:${key}`, () =>
        callbacks.handleContextMenuClick({ item: menuItem, selectedItem }),
      )
      return
    }
    if (!isFolder(selectedItem) || !FOLDER_MENU_KEYS.has(key) || !isCurrentFolder(selectedItem)) return
    await dispatchOnce(`folder-menu:${selectedItem.id}:${key}`, () =>
      callbacks.handleContextMenuClick({ item: menuItem, selectedItem }),
    )
  }

  function onFolderCardContextMenu(payload: unknown): void {
    if (!isObject(payload) || !('event' in payload) || !('folder' in payload) || !('menuItems' in payload)) return
    if (!isMouseEvent(payload.event) || !isFolder(payload.folder) || !isCurrentFolder(payload.folder)) return
    if (!Array.isArray(payload.menuItems) || !payload.menuItems.every(isContextMenuItem)) return
    callbacks.handleFolderCardContextMenu({
      event: payload.event,
      folder: payload.folder,
      menuItems: payload.menuItems,
    })
  }

  function onFolderClick(folder: unknown): void | Promise<void> {
    if (!isFolder(folder) || !isCurrentFolder(folder)) return
    return callbacks.handleFolderClick(folder)
  }

  function onFolderTreeOpenWindow(folderId: unknown): void | Promise<void> {
    if (typeof folderId !== 'string' || folderId.trim() === '') return
    if (callbacks.isFolderIdCurrent && !callbacks.isFolderIdCurrent(folderId)) return
    return callbacks.handleFolderTreeOpenWindow(folderId)
  }

  function onFolderTreeOpenTab(folderId: unknown): Promise<unknown> | undefined {
    if (typeof folderId !== 'string' || folderId.trim() === '' || !callbacks.handleFolderTreeOpenTab) return
    if (callbacks.isFolderIdCurrent && !callbacks.isFolderIdCurrent(folderId)) return
    return dispatchOnce(`folder-tree-open-tab:${folderId}`, () => callbacks.handleFolderTreeOpenTab!(folderId))
  }

  return {
    onResourceAction,
    onResourceContextMenu,
    onContextMenuClick,
    onFolderCardContextMenu,
    onFolderClick,
    onFolderTreeOpenWindow,
    onFolderTreeOpenTab,
    onAddItem: callbacks.showAddDialogHandler,
    onAddFolder: callbacks.openAddFolderDialog,
  }
}
