# 第十阶段 "分类页原位展开文件夹" 实施前设计报告 v5

**日期**: 2026-07-25
**状态**: 等待 Codex 最终批准
**项目路径**: `C:\Users\34036\Desktop\codex\GreenResourcesManager\green-resources-manager`

---

## 1. 真实资源类型映射

### 1.1 源数据

```typescript
// src/configs/batchImportResourceMap.ts
export const PRODUCTION_RESOURCE_CLASS_MAP = {
  Game:       { resourceClass: Game,        resourceTypeValue: 'game' },
  Software:   { resourceClass: Software,    resourceTypeValue: 'software' },
  Image:      { resourceClass: Manga,       resourceTypeValue: 'manga' },
  Manga:      { resourceClass: Manga,       resourceTypeValue: 'manga' },
  SingleImage:{ resourceClass: SingleImage, resourceTypeValue: 'single-image' },
  Video:      { resourceClass: Video,       resourceTypeValue: 'movie' },
  Anime:      { resourceClass: VideoFolder, resourceTypeValue: 'animation' },
  Novel:      { resourceClass: Novel,       resourceTypeValue: 'novel' },
  Audio:      { resourceClass: Audio,       resourceTypeValue: 'audio' },
  AudioFolder:{ resourceClass: AudioFolder, resourceTypeValue: 'audioFolder' },
  Website:    { resourceClass: Website,     resourceTypeValue: 'website' },
  Other:      { resourceClass: Other,       resourceTypeValue: 'other' },
}
```

各资源类的 `resourceType` 字段 `defaultValue` (与 `resourceTypeValue` 一致):

| 类 | defaultValue |
|----|-------------|
| Game | `'game'` |
| Software | `'software'` |
| Manga | `'manga'` |
| SingleImage | `'single-image'` |
| Video | `'movie'` |
| VideoFolder | `'animation'` |
| Novel | `'novel'` |
| Audio | `'audio'` |
| AudioFolder | `'audioFolder'` |
| Website | `'website'` |
| Other | `'other'` |

### 1.2 旧数据兼容别名

| 旧值 | 规范值 |
|------|--------|
| `'singleImage'` | `'single-image'` |
| `'video'` | `'movie'` |
| `'videoFolder'` | `'animation'` |

### 1.3 新建 src/utils/resourceTypeRegistry.ts

```typescript
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'

export interface ResourceClassDescriptor {
  resourceClass: any
  resourceTypeValue: string
}

export function createResourceClassByTypeMap(): Record<string, ResourceClassDescriptor> {
  const map: Record<string, ResourceClassDescriptor> = {}

  for (const [, descriptor] of Object.entries(PRODUCTION_RESOURCE_CLASS_MAP)) {
    const key = descriptor.resourceTypeValue
    if (!map[key]) {
      map[key] = descriptor
    }
  }

  const COMPAT_ALIASES: Array<[string, string]> = [
    ['singleImage',  'single-image'],
    ['video',        'movie'],
    ['videoFolder',  'animation'],
  ]

  for (const [alias, canonical] of COMPAT_ALIASES) {
    if (!map[alias]) {
      const descriptor = map[canonical]
      if (descriptor) {
        map[alias] = descriptor
      }
    }
  }

  return map
}

export function resolveChildInstances(
  rawChildren: any[],
  itemsById: Map<string, any>,
  resourceClassByType: Record<string, ResourceClassDescriptor>,
): { instances: any[]; unsupported: any[] } {
  const instances: any[] = []
  const unsupported: any[] = []

  for (const raw of rawChildren) {
    const rawId = String(raw.id ?? '')
    const existing = itemsById.get(rawId)
    if (existing) {
      instances.push(existing)
      continue
    }

    const rawType = String(
      BaseResources.extractPrimitiveValue(raw.resourceType?.value ?? raw.resourceType ?? '')
    ).trim()

    const descriptor = resourceClassByType[rawType]
    if (!descriptor) {
      unsupported.push(raw)
      continue
    }
    if (!descriptor.resourceClass?.fromJSON) {
      unsupported.push(raw)
      continue
    }
    try {
      instances.push(descriptor.resourceClass.fromJSON(raw))
    } catch {
      unsupported.push(raw)
    }
  }

  return { instances, unsupported }
}

export function mediaCardTypeForResource(resourceType: string): string {
  const n = (resourceType || '').toLowerCase().trim()
  const map: Record<string, string> = {
    'game':          'game',
    'software':      'game',
    'manga':         'image',
    'image':         'image',
    'singleimage':   'singleimage',
    'single-image':  'singleimage',
    'video':         'video',
    'movie':         'video',
    'videofolder':   'anime',
    'animation':     'anime',
    'novel':         'novel',
    'website':       'website',
    'audio':         'audio',
    'audiofolder':   'audio',
    'other':         'other',
  }
  return map[n] || 'other'
}
```

---

## 2. 实例查找与实例唯一性

```typescript
function buildItemsById(): Map<string, any> {
  const map = new Map<string, any>()
  for (const item of items.value) {
    const id = String(BaseResources.extractPrimitiveValue(item.id?.value ?? item.id) ?? '')
    if (id) map.set(id, item)
  }
  return map
}
```

复杂度 O(items + children)。同一 ID 的展开卡片与顶层卡片是同一对象引用 (`===`)。

---

## 3. 原位布局

`template v-for` 包裹 `ExpandableResourceFolderCard` + 条件 `FolderChildrenGrid`，展开区 `grid-column: 1 / -1`。DOM 顺序: folder A → A children → folder B。

---

## 4. 操作语义

### 4.1 核心函数

```typescript
function expandFolder(folderId: string) {
  expandedChildrenWarning.value = null
  loadExpandedChildren(folderId)
}

function forceExpandFolder(folderId: string) {
  expandedChildrenWarning.value = null
  loadExpandedChildren(folderId)
}

function collapseFolder() {
  ++loadChildrenToken
  expandedFolderId.value = null
  expandedChildren.value = []
  expandedChildrenLoading.value = false
  expandedChildrenError.value = null
  expandedChildrenWarning.value = null
}

function toggleFolder(folderId: string) {
  if (expandedFolderId.value === folderId) {
    collapseFolder()
  } else {
    expandFolder(folderId)
  }
}
```

切换文件夹时 `expandFolder` 不调用 `collapseFolder`。直接 `loadExpandedChildren`：
- `++loadChildrenToken` 使得旧文件夹的 IPC 晚到响应被 token 检查拒绝。
- `expandedFolderId = folderId` 直接替换，单展开天然满足。
- 旧 folderId 不匹配守卫 `expandedFolderId !== requestedFolderId`，二次拒绝。

### 4.2 文件夹点击

```typescript
function handleFolderClick(folder: ResourceFolderData) {
  if (folder.defaultOpenMode === 'expand') {
    toggleFolder(folder.id)
  } else {
    openEditFolderDialog(folder)
  }
}
```

### 4.3 右键

`handleContextMenuClickWrapper` 新增 `expandFolderInline` → `forceExpandFolder`。`ResourceFolderCard` 菜单增加此项。

### 4.4 双击

不注册 dblclick handler。双击等价于两次 click，最终折叠。

### 4.5 页面切换

```typescript
watch(
  () => [pageConfig.value?.id, resourceType.value],
  () => { collapseFolder() }
)
```

---

## 5. Token 与负载状态

### 5.1 全局变量

```typescript
let loadChildrenToken = 0
let isDisposed = false
let expandedFolderId = ref<string | null>(null)
let expandedChildren = ref<any[]>([])
let expandedChildrenLoading = ref(false)
let expandedChildrenError = ref<string | null>(null)
let expandedChildrenWarning = ref<string | null>(null)
```

`expandedChildrenWarning` 是全报告唯一名称。不存在 `expandedFolderWarning`。

### 5.2 loadExpandedChildren

```typescript
async function loadExpandedChildren(folderId: string) {
  ++loadChildrenToken
  const token = loadChildrenToken
  expandedFolderId.value = folderId
  expandedChildren.value = []
  expandedChildrenLoading.value = true
  expandedChildrenError.value = null
  expandedChildrenWarning.value = null

  try {
    const result = await folderComposable.getChildResourcesResult(folderId)
    if (token !== loadChildrenToken || isDisposed || expandedFolderId.value !== folderId) return

    if (result.ok) {
      const itemsById = buildItemsById()
      const resourceClassByType = createResourceClassByTypeMap()
      const { instances, unsupported } = resolveChildInstances(result.data, itemsById, resourceClassByType)

      if (unsupported.length > 0) {
        console.warn('[loadExpandedChildren] unsupported children:', unsupported.length)
        if (instances.length === 0) {
          expandedChildrenWarning.value =
            `有 ${unsupported.length} 个资源类型暂不支持`
        } else {
          expandedChildrenWarning.value =
            `有 ${unsupported.length} 个资源类型暂不支持，已显示 ${instances.length} 个有效资源`
        }
      }

      expandedChildren.value = instances
    } else {
      expandedChildrenError.value = result.message || '子资源加载失败，请稍后重试'
      expandedChildren.value = []
    }
  } catch (e: any) {
    if (token !== loadChildrenToken || isDisposed || expandedFolderId.value !== folderId) return
    expandedChildrenError.value = '子资源通信失败，请稍后重试'
    expandedChildren.value = []
  } finally {
    if (token === loadChildrenToken && !isDisposed && expandedFolderId.value === folderId) {
      expandedChildrenLoading.value = false
    }
  }
}
```

### 5.3 Token 增量规则

`loadExpandedChildren` 内部递增 token。`collapseFolder` 内部递增 token。不额外递增。

| 动作 | token 变化 | 说明 |
|------|-----------|------|
| IDLE → 展开 B | +1 | loadExpandedChildren 内自增 |
| A 已展开 → 切换展开 B | +1 | expandFolder → loadExpandedChildren，不调 collapseFolder |
| A 已展开 → force 展开 B | +1 | forceExpandFolder → loadExpandedChildren |
| A 已展开 → force reload A | +1 | forceExpandFolder → loadExpandedChildren |
| A 已展开 → 单击 A (折叠) | +1 | toggleFolder → collapseFolder |
| A 已展开 → 删除 A | +1 | handleDeleteFolderAndCollapse → collapseFolder |
| A 已展开 → 页面切换 | +1 | watch → collapseFolder |
| 删除未展开文件夹 B | +0 | handleDeleteFolderAndCollapse 不调 collapseFolder |
| 卸载 | +1 | onBeforeUnmount 在 isDisposed=true 后自增 |

### 5.4 handleDeleteFolderAndCollapse

```typescript
async function handleDeleteFolderAndCollapse(folderId: string): Promise<void> {
  const deletesExpandedFolder = expandedFolderId.value === folderId
  if (deletesExpandedFolder) {
    collapseFolder()
  }
  await handleDeleteFolder(folderId)
}
```

### 5.5 reloadExpandedChildren

```typescript
async function reloadExpandedChildren(folderId: string) {
  expandedChildrenWarning.value = null
  loadExpandedChildren(folderId)
}
```

### 5.6 卸载

```typescript
onBeforeUnmount(() => {
  isDisposed = true
  ++loadChildrenToken
})
```

### 5.7 写入守卫

所有 IPC 回调:
```
token !== loadChildrenToken || isDisposed || expandedFolderId.value !== folderId
```
任一为真则不写入。

---

## 6. MediaCard.vue validator 修改

当前 validator: `['game','image','singleimage','novel','video','audio','folder','anime']`

**修改**: 增加 `'website'` 和 `'other'`。

`MediaCard.vue` 加入修改清单。视觉类型的唯一变更；实际行为由 ResourceClass 的 `actionConfig` 决定。

---

## 7. Repository 层

不修改。真实 API: `getChildResources(folderId)`, 事务 helper: `getChildResourcesTx(db, folderId)`。SQL: `json_extract(jsonData, '$.parentFolderId') = ?`。表名映射: `resolveTableName()`。

---

## 8. 加载结果契约与错误路由

### 8.1 getChildResourcesResult (useResourceFolders.ts 新增)

```typescript
export interface ChildResourcesResult {
  ok: boolean
  data: any[]
  code?: string
  message?: string
}

async function getChildResourcesResult(folderId: string): Promise<ChildResourcesResult> {
  const api = (window as any).electronAPI
  if (!api || typeof api.folderChildren !== 'function') {
    return { ok: false, data: [], code: 'IPC_ERROR', message: '子资源通信失败，请稍后重试' }
  }
  try {
    const result = await api.folderChildren({ folderId })
    if (result.ok) {
      return { ok: true, data: result.data || [] }
    }
    return { ok: false, data: [], code: result.code || 'UNKNOWN', message: result.message || '查询子资源失败' }
  } catch (err: any) {
    console.error('[useResourceFolders] getChildResourcesResult IPC error:', err)
    return { ok: false, data: [], code: 'IPC_ERROR', message: '子资源通信失败，请稍后重试' }
  }
}
```

### 8.2 UI 状态 (FolderChildrenGrid)

| 状态 | loading | error | children.length | warning | 显示 |
|------|---------|-------|-----------------|---------|------|
| loading | true | null | — | null | 骨架屏 |
| 空文件夹 | false | null | 0 | null | "此文件夹为空" + "导入资源" |
| 全部 unsupported | false | null | 0 | "有 N 个..." | warning，不显示空文件夹/导入资源 |
| 正常有资源 | false | null | >0 | null | 子资源网格 |
| 部分 unsupported | false | null | >0 | "有 N 个...已显示 M 个..." | 网格 + 非阻断 warning |
| 加载失败 | false | "..." | 0 | null | 错误消息 + "重试" 按钮 |

---

## 9. 搜索状态

仅 FolderChildrenGrid 持有:

```typescript
data() {
  return {
    inputQuery: '',
    appliedQuery: '',
    debounceTimer: null as ReturnType<typeof setTimeout> | null,
  }
},
computed: {
  filteredChildren() {
    const q = this.appliedQuery.trim()
    if (!q) return this.children
    const nq = q.normalize('NFC').toLocaleLowerCase()
    return this.children.filter((child: any) => {
      const name = String(
        BaseResources.extractPrimitiveValue(child.name?.value ?? child.name) ?? ''
      ).normalize('NFC').toLocaleLowerCase()
      const desc = String(
        BaseResources.extractPrimitiveValue(child.description?.value ?? child.description) ?? ''
      ).normalize('NFC').toLocaleLowerCase()
      const tags: string[] =
        BaseResources.extractPrimitiveValue(child.tags?.value ?? child.tags) ?? []
      return name.includes(nq) || desc.includes(nq) ||
        tags.some((t: string) => String(t).normalize('NFC').toLocaleLowerCase().includes(nq))
    })
  },
},
methods: {
  onSearchInput() {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.appliedQuery = this.inputQuery
      this.visibleCount = 24
    }, 200)
  },
  clearSearch() {
    this.inputQuery = ''
    this.appliedQuery = ''
    this.visibleCount = 24
    if (this.debounceTimer) { clearTimeout(this.debounceTimer); this.debounceTimer = null }
  },
},
watch: {
  folderId() { this.clearSearch() },
},
beforeUnmount() { this.clearSearch() },
```

---

## 10. 分批渲染

仅手动按钮:

```typescript
data() { return { visibleCount: 24 } },
computed: {
  visibleFilteredChildren() { return this.filteredChildren.slice(0, this.visibleCount) },
  hasMore() { return this.visibleCount < this.filteredChildren.length },
},
methods: {
  loadMore() { this.visibleCount = Math.min(this.visibleCount + 24, this.filteredChildren.length) },
},
```

重置 24: appliedQuery 变化、folderId prop 变化、组件重新挂载。

---

## 11. MediaCard 复用与多选

### 11.1 Props 转发

| Prop | 来源 |
|------|------|
| `item` | expandedChildren |
| `type` | `mediaCardTypeForResource(getChildResourceType(child))` |
| `isElectronEnvironment` | GenericResourceView ref |
| `fileExists` | `getFileExists(child)` |
| `scale` | GenericResourceView ref |
| `isRunning` | `isResourceRunning(child)` |
| `isMultiSelectMode` | GenericResourceView ref |
| `isSelected` | `isItemSelected(child)` |

### 11.2 Events 转发

| 子网格 event | GenericResourceView handler |
|-------------|---------------------------|
| `show-detail` | `showDetail(child)` |
| `resource-action` | `handleResourceAction(child)` |
| `context-menu` | `handleContextMenu(event, child)` |
| `toggle-select` | `toggleSelectItem(child)` |

### 11.3 FolderChildrenGrid emits 完整定义

```typescript
emits: [
  'show-detail',       // 点击子资源卡片
  'resource-action',   // 点击播放/打开 action 按钮
  'context-menu',      // 右键子资源
  'toggle-select',     // 多选模式切换选中
  'import-resources',  // 空文件夹 "导入资源" 按钮
  'retry',             // 错误状态 "重试" 按钮
]
```

**空文件夹按钮** (仅真正空文件夹，非全部 unsupported):
```html
<button @click="$emit('import-resources', folderId)">导入资源</button>
```

**错误重试按钮** (仅 error 状态):
```html
<button @click="$emit('retry', folderId)">重试</button>
```

### 11.4 GenericResourceView 模板监听

```vue
<FolderChildrenGrid
  ...
  @show-detail="(child) => showDetail(child)"
  @resource-action="(child) => handleResourceAction(child)"
  @context-menu="(event, child) => handleContextMenu(event, child)"
  @toggle-select="(child) => toggleSelectItem(child)"
  @import-resources="handleExpandedFolderImport"
  @retry="(folderId) => {
    if (folderId === expandedFolderId) reloadExpandedChildren(folderId)
  }"
/>
```

`retry` handler 检查 `folderId === expandedFolderId`；不匹配则忽略。

---

## 12. 导入与刷新链

### 12.1 handleBatchImportConfirm

```typescript
const handleBatchImportConfirm = async (
  selectedCandidates: ImportCandidate[],
  commonTags: string[]
) => {
  const targetFolderId: string | null = pendingFolderContext.value?.folderId ?? null

  try {
    const result = await batchImportService.importSelected(selectedCandidates, commonTags)

    // 仅在有成功导入且有目标文件夹时执行归属
    if (result && targetFolderId) {
      const assignOutcome = await assignImportedResourcesToFolder(
        result,
        targetFolderId,
        (resourceIds, folderId) => folderComposable.assignMany(resourceIds, folderId),
      )

      if (assignOutcome.warning) {
        notify.toast('warning', '归属文件夹失败', assignOutcome.warning)
      }

      if (assignOutcome.assignedCount > 0) {
        await refreshFolderChildCounts()
        if (expandedFolderId.value === targetFolderId) {
          await reloadExpandedChildren(targetFolderId)
        }
      }
    }
  } catch (err: any) {
    console.error('[GenericResourceView] 批量导入失败:', err)
  } finally {
    pendingFolderContext.value = null
  }
}
```

### 12.2 规则

| 场景 | 行为 |
|------|------|
| 全部归属成功 (assignedCount > 0) | refresh counts + reload 展开 children |
| 部分导入且成功项归属成功 | refresh counts + reload |
| assignMany 返回 ok:false | notify warning，不刷新 counts 或 children |
| assignMany throw | notify warning，不刷新 |
| 没有 success resourceId | 跳过 assignMany，不刷新 |
| 导入取消/对话框关闭 | `clearPendingFolderContext()`，不刷新 |
| finally | 清空 `pendingFolderContext` |

### 12.3 空文件夹导入

同样通过 `pendingFolderContext` → `BatchImportDialog` → 上述链。

---

## 13. 归属操作包装

```typescript
async function handleDeleteFolderAndCollapse(folderId: string): Promise<void> {
  const deletesExpandedFolder = expandedFolderId.value === folderId
  if (deletesExpandedFolder) {
    collapseFolder()
  }
  await handleDeleteFolder(folderId)
}

async function handleUnassignResourceAndRefresh(resource: any): Promise<void> {
  await handleUnassignResource(resource)
  await refreshFolderChildCounts()
  if (expandedFolderId.value) {
    await reloadExpandedChildren(expandedFolderId.value)
  }
}

async function handleFolderPickerSelectAndRefresh(selectedFolderId: string): Promise<void> {
  await handleFolderPickerSelect(selectedFolderId)
  await refreshFolderChildCounts()
  if (expandedFolderId.value) {
    await reloadExpandedChildren(expandedFolderId.value)
  }
}
```

all 菜单入口使用包装函数。

---

## 14. 顶层行为

文件夹不受搜索/筛选/排序/分页影响。已归属资源双重出现但同一实例。顶层分页变化保留展开。页面切换 → `collapseFolder()`。

---

## 15. 交互真值表

### 15.1 文件夹操作

| 操作 | 模式 | 行为 | 函数 |
|------|------|------|------|
| 单击 | expand, 未展开 | 展开 | toggleFolder → expandFolder |
| 单击 | expand, 已展开 | 折叠 | toggleFolder → collapseFolder |
| 双击 | expand | 展开→折叠 | toggleFolder × 2 |
| 单击 | window | 编辑对话框 | openEditFolderDialog |
| 右键→在当前页展开 | 任意 | 强制展开/重新加载 | forceExpandFolder |
| 右键→编辑/封面 | 任意 | 编辑对话框 | openEditFolderDialog |
| 右键→删除 | 任意 | 确认+删除+可能折叠 | handleDeleteFolderAndCollapse |

### 15.2 子资源操作

| 操作 | 事件 | 处理 |
|------|------|------|
| 点击 | show-detail | showDetail(child) |
| action | resource-action | handleResourceAction(child) |
| 右键 | context-menu | handleContextMenu(event, child) |
| 多选 | toggle-select | toggleSelectItem(child) |
| 空文件夹导入 | import-resources | handleExpandedFolderImport(folderId) |
| 错误重试 | retry | reloadExpandedChildren(folderId) [仅当 === expandedFolderId] |

### 15.3 顶层操作影响

| 顶层操作 | 影响 |
|---------|------|
| 搜索/筛选/排序/分页 | 无 |
| 页面切换 | 折叠 |

---

## 16. 完整文件清单

### 16.1 新增 (5)

| # | 文件 |
|---|------|
| 1 | `src/utils/resourceTypeRegistry.ts` |
| 2 | `src/components/ExpandableResourceFolderCard.vue` |
| 3 | `src/components/FolderChildrenGrid.vue` |
| 4 | `src/tests/resource-type-registry.spec.ts` |
| 5 | `src/tests/folder-inline-expand.spec.ts` |

### 16.2 修改 (5)

| # | 文件 |
|---|------|
| 1 | `src/components/GenericResourceView.vue` |
| 2 | `src/components/ResourceFolderCard.vue` |
| 3 | `src/components/MediaCard.vue` |
| 4 | `src/composables/useResourceFolders.ts` |
| 5 | `src/tests/resource-folder-ui.spec.ts` |

### 16.3 不修改

`electron/**`, `src/components/DetailPanel.vue`, `src/components/BaseView.vue`, `src/composables/useResourceFolderActions.ts`, `src/composables/useResourceFilter.ts`, `src/composables/usePagination.ts`, `src/configs/batchImportResourceMap.ts`，所有其他测试文件。

---

## 17. 自动化测试清单

### 17.1 resource-type-registry.spec.ts (14)

| # | 测试项 |
|---|--------|
| RT1 | createResourceClassByTypeMap 返回 11 种规范 type |
| RT2 | 'audioFolder' → AudioFolder 类 |
| RT3 | 'audio' → Audio 类 |
| RT4 | 'single-image' → SingleImage 类 |
| RT5 | 'singleImage' (旧别名) → SingleImage 类 |
| RT6 | 'movie' → Video 类 |
| RT7 | 'video' (旧别名) → Video 类 |
| RT8 | 'animation' → VideoFolder 类 |
| RT9 | 'videoFolder' (旧别名) → VideoFolder 类 |
| RT10 | resolveChildInstances items 中找到 → 同一引用 (===) |
| RT11 | resolveChildInstances 未找到 → fromJSON 创建 |
| RT12 | resolveChildInstances 未知 type → unsupported |
| RT13 | mediaCardTypeForResource 全部已知映射 |
| RT14 | mediaCardTypeForResource 未知 → 'other' |

### 17.2 folder-inline-expand.spec.ts (51)

**展开/折叠/操作 (8)**

| # | 测试项 |
|---|--------|
| FC1 | expand 模式单击展开 |
| FC2 | expand 模式已展开单击折叠 |
| FC3 | 展开 A → 展开 B → A 折叠 B 展开 |
| FC4 | expand 模式双击 → 两次 click，最终折叠 |
| FC5 | 组件不存在 dblclick handler |
| FC6 | window 模式单击 → 编辑对话框 |
| FC7 | 右键 expandFolderInline → forceExpandFolder |
| FC8 | 右键 expandFolderInline 已展开 → 重新加载不折叠 |

**Token (8)**

| # | 测试项 |
|---|--------|
| TK1 | IDLE → 展开 B: token +1 |
| TK2 | A 已展开 → 切换展开 B: token +1 (不调 collapseFolder) |
| TK3 | A 已展开 → force B: token +1 |
| TK4 | A 已展开 → force reload A: token +1 |
| TK5 | A 已展开 → collapse: token +1 + loading 立即 false |
| TK6 | 页面切换调用 collapseFolder: token +1 |
| TK7 | A 加载时删除 B: A token 不变可正常完成 |
| TK8 | A 加载时折叠 A: loading 立即 false，晚到被忽略 |

**FolderChildrenGrid (12)**

| # | 测试项 |
|---|--------|
| G1 | loading → 骨架屏 |
| G2 | error → 错误消息 + 重试按钮 |
| G3 | 空 children → 空文件夹 + 导入资源 |
| G4 | 全部 unsupported → warning，不显示空文件夹/导入资源 |
| G5 | 部分 unsupported → 网格 + 非阻断 warning |
| G6 | 搜索无结果 → "未找到匹配资源" |
| G7 | NFC 规范化搜索 |
| G8 | 中文/emoji/大小写搜索 |
| G9 | 200ms debounce → appliedQuery 延迟更新 |
| G10 | 搜索后 visibleCount 重置 24 |
| G11 | clearSearch → inputQuery/appliedQuery/timer 全清空 |
| G12 | folderId prop 变化 → clearSearch + visibleCount=24 |

**分批 (4)**

| # | 测试项 |
|---|--------|
| B1 | 初始 visibleCount = 24 |
| B2 | 加载更多 → visibleCount = 48 |
| B3 | Math.min 不越界 |
| B4 | 1000 条 → DOM 仅 24 |

**MediaCard (8)**

| # | 测试项 |
|---|--------|
| M1 | 全部 props 正确传递 |
| M2 | click → showDetail |
| M3 | action → handleResourceAction |
| M4 | contextmenu → handleContextMenu |
| M5 | 子网格多选 → toggleSelectItem |
| M6 | 子网格和顶层共享 selectedItems |
| M7 | website type → 不警告 |
| M8 | other type → 不警告 |

**导入 (9)**

| # | 测试项 |
|---|--------|
| I1 | 全部归属成功 → refresh counts + reload children |
| I2 | 部分导入但成功项归属成功 → refresh |
| I3 | assignMany ok:false → warning + 不刷新 |
| I4 | assignMany throw → warning + 不刷新 |
| I5 | 没有 success resourceId → 不调用 assignMany |
| I6 | 取消导入 → pendingFolderContext 清空 |
| I7 | 导入期间切换展开 → 晚到刷新被 token 拦截 |
| I8 | 空文件夹 emit import-resources → 正确 folderId |
| I9 | error emit retry → 正确 folderId |

**归属包装 (4)**

| # | 测试项 |
|---|--------|
| W1 | handleDeleteFolderAndCollapse 展开中 → collapse + delete |
| W2 | handleDeleteFolderAndCollapse 未展开 → 只 delete，token 不变 |
| W3 | handleUnassignResourceAndRefresh → counts + reload |
| W4 | handleFolderPickerSelectAndRefresh → counts + reload |

**事件边界 (2)**

| # | 测试项 |
|---|--------|
| EV1 | 旧文件夹晚到 retry → folderId !== expandedFolderId → 忽略 |
| EV2 | onBeforeUnmount 后 catch/finally 不得写状态 |

### 17.3 resource-folder-ui.spec.ts 新增 (7)

| # | 测试项 |
|---|--------|
| U1 | handleContextMenuClick 包含 expandFolderInline 分支 |
| U2 | getChildResourcesResult success |
| U3 | getChildResourcesResult FOLDER_NOT_FOUND |
| U4 | getChildResourcesResult DATABASE_ERROR |
| U5 | getChildResourcesResult IPC throw → IPC_ERROR + 固定 message |
| U6 | getChildResourcesResult api.folderChildren 非函数 → IPC_ERROR |
| U7 | expandedChildrenWarning 作为全报告唯一 warning 名称 |

### 17.4 测试总数

| 文件 | 数量 |
|------|------|
| resource-type-registry.spec.ts | 14 |
| folder-inline-expand.spec.ts | 51 |
| resource-folder-ui.spec.ts (新增部分) | 7 |
| **总计** | **72** |

### 17.5 安全约束

所有 spec mock `window.electronAPI`。不访问真实 SaveData。

---

## 18. 性能验收

| 验收项 | 预期 |
|--------|------|
| 1000 children → 初始 DOM | 24 |
| 加载更多 → | 48 |
| items 查找 | O(items + children) |
| IPC 调用 | 一次 |

---

## 19. 手工回归

1. 展开/折叠/单约束。
2. 右键展开 window 模式。
3. 子资源详情/收藏/操作/右键/多选。
4. 修改同步 (同实例)。
5. 搜索 debounce + NFC + 清空。
6. 空文件夹导入 + 刷新。
7. 全部 unsupported 不显示导入。
8. 删除展开文件夹 → 折叠。
9. 1000 子资源 → 24 → 加载更多。
10. 离线资源 ⚠️ → 守卫弹窗。
11. 页面切换 → 折叠。

---

## 20. 回滚方案

禁止 git checkout、git reset、git restore、git stash、git clean。

1. 删除 5 个新增文件。
2. 对 5 个修改文件手动撤销 Phase 10 专属代码:
   - **GenericResourceView.vue**: 删除 expandedFolderId/expandedChildren/expandedChildrenLoading/expandedChildrenError/expandedChildrenWarning；删除 expandFolder/forceExpandFolder/collapseFolder/toggleFolder/loadExpandedChildren/reloadExpandedChildren/handleExpandedFolderImport/handleDeleteFolderAndCollapse/handleUnassignResourceAndRefresh/handleFolderPickerSelectAndRefresh/buildItemsById；恢复 template 为直接 v-for ResourceFolderCard；删除 template v-for + FolderChildrenGrid；从 handleContextMenuClickWrapper 删除 expandFolderInline；恢复 deleteFolderAction/unassignFromFolder/assignToFolder 为解构函数；删除 watch pageId；删除 onBeforeUnmount isDisposed/token；从 setup return 删除 Phase 10 导出。
   - **ResourceFolderCard.vue**: 从 menuItems 删除 expandFolderInline。
   - **MediaCard.vue**: 从 validator 删除 website 和 other。
   - **useResourceFolders.ts**: 删除 getChildResourcesResult、ChildResourcesResult。
   - **resource-folder-ui.spec.ts**: 删除 expandFolderInline 和 getChildResourcesResult 测试。
3. `npm run build` + `npx vitest run` 确认。

---

**设计报告 v5 完成。等待 Codex 最终批准。**
