import { computed, ref, watch, type ComputedRef } from 'vue'

export type QuickLookScope = 'resource-library' | 'category' | 'favorites'
export type QuickLookOpenMode = 'internal' | 'system'

/**
 * Small adapter each resource page registers with the global Quick Look host.
 * The page owns order, selection and normal open behavior; this composable only
 * projects the selected row and moves through that page's live ordered list.
 */
export interface QuickLookContextRegistration<T = unknown> {
  scope: QuickLookScope
  getOrderedItems: () => readonly T[]
  getSelectedItem: () => T | null | undefined
  getKey: (item: T) => string | number | null | undefined
  getResource: (item: T) => unknown
  getResourceType: (item: T) => string
  getTitle: (item: T) => string
  getSubtitle?: (item: T) => string | undefined
  /** Keep the page's own selection synchronized while Quick Look moves. */
  selectItem?: (item: T) => void
  /** Delegate both actions to the page's established guarded action route. */
  openItem: (item: T, mode: QuickLookOpenMode) => unknown | Promise<unknown>
  /** Reactive route/tab guard when more than one page can stay mounted. */
  isActive?: () => boolean
}

export interface QuickLookCurrentItem {
  key: string
  scope: QuickLookScope
  item: unknown
  resource: unknown
  resourceType: string
  title: string
  subtitle?: string
}

interface RegisteredAdapter {
  token: number
  scope: QuickLookScope
  getOrderedItems: () => readonly unknown[]
  getSelectedItem: () => unknown
  getKey: (item: unknown) => string | null
  project: (item: unknown, key: string) => QuickLookCurrentItem | null
  selectItem: (item: unknown) => void
  openItem: (item: unknown, mode: QuickLookOpenMode) => unknown | Promise<unknown>
  isActive?: () => boolean
}

const adapters = new Map<number, RegisteredAdapter>()
const registryRevision = ref(0)
const currentKey = ref<string | null>(null)
const ownerToken = ref<number | null>(null)
const isOpen = ref(false)
const sessionItems = ref<readonly unknown[]>([])
const sessionIndex = ref(-1)
let nextToken = 0

function normalizedKey(value: string | number | null | undefined): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const key = String(value).trim()
  return key ? key : null
}

function readItems(adapter: RegisteredAdapter | null): readonly unknown[] {
  if (!adapter) return []
  try { return adapter.getOrderedItems() } catch { return [] }
}

function readKey(adapter: RegisteredAdapter, item: unknown): string | null {
  try { return adapter.getKey(item) } catch { return null }
}

function chooseActiveAdapter(): RegisteredAdapter | null {
  void registryRevision.value
  const values = [...adapters.values()].reverse()
  return values.find(adapter => {
    try { return adapter.isActive ? adapter.isActive() : true } catch { return false }
  }) ?? null
}

const activeAdapter: ComputedRef<RegisteredAdapter | null> = computed(chooseActiveAdapter)
const orderedItems: ComputedRef<readonly unknown[]> = computed(() => readItems(activeAdapter.value))
const currentIndex: ComputedRef<number> = computed(() =>
  isOpen.value && ownerToken.value === activeAdapter.value?.token ? sessionIndex.value : -1,
)
const currentItem: ComputedRef<QuickLookCurrentItem | null> = computed(() => {
  const adapter = activeAdapter.value
  const index = currentIndex.value
  if (!adapter || index < 0) return null
  const item = sessionItems.value[index]
  if (item === undefined) return null
  const key = readKey(adapter, item)
  return key ? adapter.project(item, key) : null
})

function close(): void {
  isOpen.value = false
  currentKey.value = null
  ownerToken.value = null
  sessionItems.value = []
  sessionIndex.value = -1
}

function openSelected(): boolean {
  const adapter = activeAdapter.value
  if (!adapter) return false
  let selected: unknown
  try { selected = adapter.getSelectedItem() } catch { return false }
  if (selected == null) return false
  const key = readKey(adapter, selected)
  if (!key) return false
  const items = orderedItems.value
  const index = items.findIndex(item => readKey(adapter, item) === key)
  if (index < 0) return false
  sessionItems.value = [...items]
  sessionIndex.value = index
  ownerToken.value = adapter.token
  currentKey.value = key
  isOpen.value = true
  return true
}

function move(delta: number): boolean {
  if (!isOpen.value || !Number.isFinite(delta) || delta === 0) return false
  const adapter = activeAdapter.value
  const items = sessionItems.value
  if (!adapter || ownerToken.value !== adapter.token || items.length < 2) return false
  const oldIndex = currentIndex.value
  if (oldIndex < 0) return false
  const step = Math.trunc(delta)
  const nextIndex = (oldIndex + step % items.length + items.length) % items.length
  const nextItem = items[nextIndex]
  if (nextItem === undefined) return false
  const nextKey = readKey(adapter, nextItem)
  if (!nextKey || nextKey === currentKey.value) return false
  sessionIndex.value = nextIndex
  currentKey.value = nextKey
  adapter.selectItem(nextItem)
  return true
}

async function openCurrent(mode: QuickLookOpenMode): Promise<boolean> {
  const adapter = activeAdapter.value
  const index = currentIndex.value
  if (!adapter || ownerToken.value !== adapter.token || index < 0) return false
  const item = sessionItems.value[index]
  if (item === undefined) return false
  try {
    const outcome = await adapter.openItem(item, mode)
    if (outcome === false || (outcome !== null && typeof outcome === 'object' && 'ok' in outcome && outcome.ok === false)) {
      return false
    }
    close()
    return true
  } catch {
    return false
  }
}

/** Register one page adapter. Unregister is idempotent and closes its session. */
function register<T>(registration: QuickLookContextRegistration<T>): () => void {
  const token = ++nextToken
  const adapt = (item: unknown): T => item as T
  const adapter: RegisteredAdapter = {
    token,
    scope: registration.scope,
    getOrderedItems: () => registration.getOrderedItems(),
    getSelectedItem: () => registration.getSelectedItem(),
    getKey: item => normalizedKey(registration.getKey(adapt(item))),
    project: (item, key) => {
      try {
        return {
          key,
          scope: registration.scope,
          item,
          resource: registration.getResource(adapt(item)),
          resourceType: registration.getResourceType(adapt(item)),
          title: registration.getTitle(adapt(item)),
          subtitle: registration.getSubtitle?.(adapt(item)),
        }
      } catch {
        return null
      }
    },
    selectItem: item => { registration.selectItem?.(adapt(item)) },
    openItem: (item, mode) => registration.openItem(adapt(item), mode),
    ...(registration.isActive ? { isActive: registration.isActive } : {}),
  }
  adapters.set(token, adapter)
  registryRevision.value += 1

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (ownerToken.value === token) close()
    adapters.delete(token)
    registryRevision.value += 1
  }
}

// Route/tab activation is reactive through each registration's isActive callback.
watch(activeAdapter, adapter => {
  if (isOpen.value && ownerToken.value !== adapter?.token) close()
}, { flush: 'sync' })
watch(currentItem, item => {
  if (isOpen.value && !item) close()
}, { flush: 'sync' })

export function useQuickLookContext() {
  return {
    register,
    isOpen,
    currentItem,
    currentIndex,
    itemCount: computed(() => isOpen.value ? sessionItems.value.length : orderedItems.value.length),
    openSelected,
    move,
    openCurrent,
    close,
  }
}
