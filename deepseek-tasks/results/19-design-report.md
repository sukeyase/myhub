# 第 19 阶段「推荐界面与交互接入」实施前设计报告（v11 最终版）

> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`，第 18 阶段已验收通过。
> **日期**: 2026-08-04
> **状态**: 设计报告，禁止修改代码。
> **自包含声明**: 本文档是第 19 阶段实施的唯一设计依据。全部设计决策、契约、伪代码、文件清单、测试计划均完整内嵌于本文档，不依赖任何旧版本或对话历史。

---

## 1. 源码审计与第 18 阶段契约

### 1.1 关键源码审计结论

| 审计域 | 结论 |
|--------|------|
| 推荐引擎 | `electron/services/recommendation-service.js`（931 行）。管线: 输入校验 → 单事务快照 → Tag 硬过滤 → 评分 → 异步可用性 → 硬过滤 → 媒体组聚合 → 文件夹折叠 → 多样性惩罚 → 确定性排序 → 截断。零缓存、零写库、零网络、零遥测。 |
| 推荐 IPC | `electron/ipc/recommendation-handlers.js`（251 行）。执行顺序: validateSenderFrame → normalizeInput → 设置检查 C1 → service.query → 设置检查 C3 → 脱敏结果。`disabled:true` 不是错误（`ok:true + disabled:true`）。 |
| preload | `electron/preload.js:377` → `recommendQuery: (input) => ipcRenderer.invoke('recommend-query', input)`。 |
| 公开类型 | `src/types/recommendation.ts`（106 行）。`RecommendationHit` 含 `kind/entityKey/pageId/name/tags/score/reasons/availability/resourceType/resourceId/reference/resourcePayload/folderId/groupId/matchedMembers/matchedTagCanonicals/matchedMemberSummary/parentFolderId/ancestors`。 |
| resourcePayload 契约 | `sanitizeResourcePayload` 保留 `resourcePath`/`storageBinding`；剥离 `resolvedPath`、`sourceTable`/`tableName`/`sqlTable`、所有 `_` 前缀内部字段。`storageBinding` 仅可传递给动作守卫，不渲染、不记日志、不写回。 |
| 首页现状 | `HomeView.vue` 使用 `generateRandomRecommendations`（随机 shuffle），未接入引擎。 |
| 资源详情 | `GenericResourceView.vue`（5627 行）内嵌 `DetailPanel`（`#extra` slot）。`showDetail(item)` 需要真实资源类实例（`item.constructor.detailPanelConfig`），普通对象不可直接传入。 |
| 卡片 | `MediaCard` 要求 `item.constructor.getCardDisplayConfig()`；`RecommendationHit` 是纯数据对象无法满足 → 需要专用只读卡片。 |
| 设置链 | `SaveManager.loadSettings()` → `sqliteGetSettings`；`saveSettings()` → `sqliteSaveSettings`。SettingsView 有 1s debounce deep watcher autoSave。 |
| 现有资源深链 | `GenericResourceView.vue:2134-2195` `consumeResourceReference()`: `inspectResourceReferenceQuery` → 权威双匹配（id + normalizeResourceType）→ `action==='open'` 走 `handleResourceAction` 否则 `showDetailAndRecordActivity` → finally 清理 query + `deepLinkBusy=false`。已有 `watch(() => route.query, ...)`。 |
| 第 17 阶段动作深链 | `searchResultActions.ts:58-68` `buildResourceLaunchLink` → `{ name: pageId, query: { resourceId, resourceType, pageId, action: 'open' } }`。 |
| folderGet 契约 | `{ ok: true, data: ResourceFolderDTO } \| { ok: false, code, message }`（`data` 含 `id/pageId/resourceType/name/tags/defaultOpenMode/...`）。现有消费方 `FolderWindowPage.vue:87` 已用 `folderRes.data`。 |
| mediaGroupGet 契约 | `{ ok: true, data: MediaGroupData } \| { ok: false, code, message }`（含 `id/pageId/members/hasMain`）。 |
| entityKey 格式 | `entityKeyOf(kind, type, id) = `${kind}::${type}::${id}``。resource: `resource::<canonicalIdentity>::<resourceId>`；folder: `folder::<folderId>`；group: `group::<groupId>`。canonical identity 白名单: `games/software/manga/singleImage/video/videoFolder/novel/website/audio/audioFolder/other`。 |
| Tag 规范化 | 前端 `src/utils/tagCanonical.ts`（与后端 `electron/utils/tag-normalization.js` 逐字一致）: `typeof !== 'string'→null; NFC; trim; C0/C1→null; >100 codepoint→null; 空白折叠; ASCII 全角→半角; ASCII 小写; 空→null`。`MAX_TAG_CODE_POINTS = 100`。已有 `tag-canonical-consistency.spec.ts`（26 项夹具）防漂移。前端**禁止**直接 import electron CJS（tsconfig 仅 `src/**` + Vite interop 风险）。 |
| 设置保存调用方 | 15 处（App.vue×2、SaveManager 内部×4、SettingsView×5、GeneralSettings、ImageSettings、NovelSettings）。全部经 `saveSettings()`，统一包装后自动进入 FIFO 队列。 |

### 1.2 第 18 阶段公开契约（本阶段依赖）

- `RecommendationResult = { ok: true, data: { hits, total, disabled, warnings } } | { ok: false, code, message }`
- 错误码: `INVALID_INPUT | UNAUTHORIZED | CONTEXT_NOT_FOUND | CONTEXT_TYPE_MISMATCH | DATABASE_BUSY | DATABASE_ERROR`
- `RecommendationContext = {kind:'resource', resourceType, resourceId, pageId} | {kind:'folder', folderId, pageId} | {kind:'mediaGroup', groupId, pageId} | {kind:'home'}`
- 引擎 step 8: `missing`/`unknown` 可用性已过滤，仅 `available`/`drive-offline` 到达 UI
- 引擎 step 9: 媒体组聚合抑制其成员独立出现（`groupedResIds`）
- 引擎 step 10: 文件夹折叠（≥2 命中、比例 ≥0.5、平均分 ≥0.3），`matchedMembers` ≤10

---

## 2. 推荐界面位置

| 位置 | 组件 | 推荐上下文 | 触发时机 |
|------|------|-----------|----------|
| **首页推荐区** | [HomeView.vue](src/pages/HomeView.vue) | `{kind:'home'}` | `mounted()` + 手动刷新按钮 |
| **资源详情-相似推荐** | [GenericResourceView.vue](src/components/GenericResourceView.vue) DetailPanel `#extra` slot | `{kind:'resource', resourceType, resourceId, pageId}` | DetailPanel 打开（300ms 防抖） |
| **文件夹详情-相关推荐** | GenericResourceView 文件夹展开区 | `{kind:'folder', folderId, pageId}` | 文件夹展开 |

**明确暂缓（本阶段不做）**: 媒体组详情推荐、搜索页、收藏页、最近浏览页、FolderWindowPage 独立窗口（`v-if="!isFolderWindow"` gate）、**分类页推荐**。

**分类页推荐说明**: 第 19 阶段原始任务范围仅要求首页、资源详情和文件夹界面，不要求分类页推荐。分类页不做推荐扩展——分类中心现有搜索、展示和管理功能不受任何影响，不修改 `CategoryResourceView.vue`。

---

## 3. 三类推荐卡片

### 3.1 架构

专用只读组件 `src/components/recommendation/RecommendationCard.vue`，**不**把 RecommendationHit 伪装成资源类实例，**不**复用 MediaCard（其要求 `item.constructor.getCardDisplayConfig()`）。

```ts
props: {
  hit: { type: Object, required: true },          // RecommendationHit
  feedbackEnabled: { type: Boolean, default: false },
}
emits: ['select', 'dismiss', 'reduceTag']          // 不发 contextmenu/edit/delete/action
```

### 3.2 resource 命中

| 字段 | 来源 |
|------|------|
| 封面 | `hit.resourcePayload?.coverPath \|\| cover \|\| thumbnail` → resolveImage |
| 标题 | `hit.name` |
| 类型标签 | `hit.resourceType` → i18n `resourceTypes.${type}` |
| 可用性 | `hit.availability`（`drive-offline` 显示离线图标） |
| 理由 | `hit.reasons` → RecommendationReasons |
| 命中标签 | `displayTagsFromHit(hit)`（canonical → 原始大小写映射） |

### 3.3 folder 命中

| 字段 | 来源 |
|------|------|
| 封面 | **默认文件夹 SVG**（按 `hit.pageId` 映射类型图标，同 ExpandableResourceFolderCard `TYPE_ICON_MAP`）。folder hit 无 coverPath，不调用 `getFolderCoverUrl`，不泄露 `physicalFolderPath`/`storageBinding` |
| 标题 | `hit.name` |
| 类型标签 | `$t('search.kinds.folder')` |
| 子项计数 | `hit.matchedMembers?.length \|\| 0` |
| 理由 | `$t('recommendation.reasons.folderCollapse')` + `hit.matchedMemberSummary` |
| 摘要 | `hit.matchedMembers`（name+role，≤10），展开查看，不改变数据库归属 |

### 3.4 mediaGroup 命中

| 字段 | 来源 |
|------|------|
| 封面 | 默认 16:9 placeholder（同 MediaGroupCard `.mgc-cover`） |
| 标题 | `hit.name \|\| hit.groupId` |
| 角色摘要 | `hit.matchedMembers` 去重 role（≤4 chips） |
| 理由 | `$t('recommendation.reasons.groupMembers')` |

### 3.5 禁止操作

| 操作 | 允许 |
|------|------|
| 渲染 DOM / 点击选中 / 理由 / 反馈按钮 | ✅ |
| 右键菜单 / 编辑 / 删除 / 移动 / 解除归属 / 拆组合组 | ❌ |
| 显示 `storageBinding` / `resolvedPath` / `entityKey` / `score` | ❌ |
| 写回数据库 / 模型 | ❌ |

---

## 4. 推荐理由与文件夹命中摘要

### 4.1 理由排序

依赖引擎契约顺序（`buildAtomReasons`）: `tag-overlap` → `favorite` → `recent-activity` → `recently-added`。UI 取 `reasons[0]` 为主理由，`reasons[1]` 为副理由（hover）。`folder-collapse`/`group-members` 为聚合理由各一条。UI **不自行排序**。

### 4.2 文案映射

| code | zh-CN | zh-TW | en | ja |
|------|-------|-------|----|----|
| tag-overlap | 标签相似 | 標籤相似 | Similar tags | タグが似ています |
| favorite | 您收藏过类似资源 | 您收藏過類似資源 | Similar to favorites | お気に入りに類似 |
| recent-activity | 最近浏览过 | 最近瀏覽過 | Recent activity | 最近のアクティビティ |
| recently-added | 最近新增 | 最近新增 | Recently added | 最近追加 |
| folder-collapse | 文件夹中多项匹配 | 資料夾中多項匹配 | Multiple matches | フォルダに複数一致 |
| group-members | 媒体组相关成员 | 媒體組相關成員 | Group members | グループメンバー |

### 4.3 matchedTagCanonicals → displayTags

```ts
// 使用前端 tagCanonical.ts（非 electron CJS）
import { canonicalizeTag } from '@/utils/tagCanonical'

function displayTagsFromHit(hit: RecommendationHit): string[] {
  if (!hit.matchedTagCanonicals?.length) return []
  const map = new Map<string, string>()
  for (const raw of hit.tags) {
    const c = canonicalizeTag(raw)
    if (c && !map.has(c.tagCanonical)) map.set(c.tagCanonical, raw)
  }
  return hit.matchedTagCanonicals
    .map(c => map.get(c) || c)   // 无法映射时安全回退为 canonical
    .slice(0, 3)
}
```

### 4.4 文件夹命中摘要

`RecommendationFolderSummary.vue` 渲染 `hit.matchedMembers`（name+role，≤10）。展开**不**将成员重新加入顶层推荐（引擎已抑制），**不**修改数据库归属。

---

## 5. 推荐关闭语义

- **统一语义**: 完全隐藏（`v-if="!disabled && hits.length > 0"`），不显示关闭占位。
- 关闭后不发起 `recommendQuery`（前端先经 `saveManager.loadSettings()` 读取 `recommendations.enabled`，`false` 时零调用）。
- 已有 hits 立即清空（`disable()` → `hits=[]` + 新 operationId 作废旧回调）。
- 进行中的旧请求结果到达时丢弃（operationId 检查）。
- 重新打开时立即重新查询（`recommendations-toggled` 事件 → refresh）。
- 不影响搜索、收藏、最近浏览、资源数据、活动记录。
- 多窗口限制: 本阶段不实现实时跨窗口同步。FolderWindow 下次打开/刷新时经 `loadSettings()` 获得最新值。

---

## 6. 异步请求状态

### 6.1 useRecommendations 状态

```ts
interface RecommendationState {
  operationId: string | null
  context: RecommendationContext | null
  loading: boolean
  hits: RecommendationHit[]
  total: number
  disabled: boolean
  warnings: string[]
  error: string | null            // 四语言脱敏文案
  errorCode: RecommendationErrorCode | null
  retryTimer: ReturnType<typeof setTimeout> | null
  busyRetryCount: number          // DATABASE_BUSY 自动重试计数（0/1）
}
```

### 6.2 查询主流程

```ts
async function refreshInternal() {
  // operationId 在第一个 await 之前创建
  const opId = crypto.randomUUID()
  state.operationId = opId
  state.loading = true
  state.error = null
  state.errorCode = null

  // 第一个 await: 设置读取
  const settings = await saveManager.loadSettings()
  if (state.operationId !== opId || disposed) return
  if (settings?.recommendations?.enabled === false) {
    state.disabled = true; state.hits = []; state.loading = false; return
  }
  state.disabled = false

  // 第二个 await: 推荐查询
  let result
  try {
    result = await window.electronAPI.recommendQuery({
      context: context.value,
      limit: limit.value,
      ...(feedback ? { excludeEntityKeys: feedback.dismissedEntityKeys.value,
                       tagPenalties: feedback.reducedTagsAsPenalties.value } : {}),
      // Round 1/2 不传 feedback 字段；Round 3 由 composable 参数注入
    })
  } catch {
    if (state.operationId !== opId || disposed) return
    state.error = mapErrorCodeToLocale('DATABASE_ERROR')
    state.errorCode = 'DATABASE_ERROR'
    state.loading = false
    return
  }

  if (state.operationId !== opId || disposed) return

  if (!result.ok) {
    state.error = mapErrorCodeToLocale(result.code)   // 不接收 result.message
    state.errorCode = result.code
    state.loading = false
    if (result.code === 'DATABASE_BUSY' && state.busyRetryCount === 0) {
      state.busyRetryCount = 1
      const retryOpId = opId
      state.retryTimer = setTimeout(() => {
        if (state.operationId !== retryOpId || disposed || state.disabled) return
        state.retryTimer = null
        refreshInternal()                              // 不重置 busyRetryCount
      }, 3000)
    }
    return
  }

  state.hits = result.data.hits
  state.total = result.data.total
  state.disabled = result.data.disabled
  state.warnings = result.data.warnings
  state.loading = false
}
```

### 6.3 DATABASE_BUSY 最多自动重试一次

| 事件 | busyRetryCount |
|------|---------------|
| 手动刷新 / context 变化 | → 0 |
| 首次 BUSY | 0 → 1，安排 3s timer |
| timer 触发后再次 BUSY | 保持 1，不再安排 timer |
| timer 触发后成功 | 保持 1 |
| 开关关闭 / unmount | 清理 timer |

### 6.4 状态枚举

| 状态 | 条件 | 显示 |
|------|------|------|
| loading | 首次请求未返回 | skeleton（limit 个占位） |
| empty | hits.length===0 且非 disabled | `$t('recommendation.empty')` |
| disabled | `data.disabled===true` 或设置关闭 | 区域完全隐藏 |
| error | `errorCode` 非空 | 脱敏文案 + retry 按钮 |
| drive-offline | `hit.availability==='drive-offline'` | 卡片离线图标 + 灰色遮罩 |

### 6.5 卸载与清理

`onBeforeUnmount`（setup 同步阶段注册）: `disposed = true; state.operationId = null; clearTimeout(retryTimer)`。

---

## 7. 深链与验证规则

### 7.1 判别器（pageId 是共享字段，不参与种类判定）

```ts
const hasResourceDiscriminator = hasOwn(query, 'resourceId') || hasOwn(query, 'resourceType') || hasOwn(query, 'action')
const hasFolderDiscriminator  = hasOwn(query, 'folderId')
const hasGroupDiscriminator   = hasOwn(query, 'groupId') || hasOwn(query, 'view')
const selectedKinds = [hasResourceDiscriminator, hasFolderDiscriminator, hasGroupDiscriminator].filter(Boolean).length
```

规则:
- `selectedKinds === 0` → 若单独出现 `pageId` 判 `partial`（invalid），否则 `none`
- `selectedKinds > 1` → `mixed`（invalid）
- resource: 必须 `resourceId + resourceType + pageId`（`action` 可选，`'open'` 或缺失）
- folder: 必须 `folderId + pageId`
- mediaGroup: 必须 `groupId + pageId + view==='groups'`
- 所有字段拒绝数组、空字符串、错误类型
- `pageId` 必须等于当前页面
- partial/mixed → 清理全部深链字段 + 不执行任何动作 + 不 toast 原始输入

### 7.2 类型

```ts
export type DeepLinkTarget =
  | { kind: 'none' }
  | { kind: 'invalid'; code: string }
  | { kind: 'resource'; resourceId: string; resourceType: string; pageId: string; action?: 'open' }
  | { kind: 'folder'; folderId: string; pageId: string }
  | { kind: 'mediaGroup'; groupId: string; pageId: string }
```

### 7.3 action=open 语义（保留第 17 阶段契约）

- action 缺失 → 显示详情（`showDetailAndRecordActivity`）
- action='open' → 完整动作链（`handleResourceAction` → `executeActionHandler` → `executeGuardedResourceAction`）
- 其他 action 值 → INVALID_DEEP_LINK（清理，不执行）
- `removeAllDeepLinkFields` 必须删除 `action`
- 动作只执行一次；RETRY_OK/REBIND_OK 外层不重复执行；`resolvedPath` 不写回

### 7.4 fingerprint（正常目标，JSON.stringify tuple）

禁止手写分隔符拼接（`|`/`=`/`,`/括号在值中可伪造边界）。正常目标 fingerprint 使用**类型化 tuple + JSON.stringify**:

```ts
function fingerprintOf(t: DeepLinkTarget): string | null {
  switch (t.kind) {
    case 'resource':
      return JSON.stringify(['resource', t.pageId, t.resourceType, t.resourceId, t.action || 'detail'])
    case 'folder':
      return JSON.stringify(['folder', t.pageId, t.folderId])
    case 'mediaGroup':
      return JSON.stringify(['mediaGroup', t.pageId, t.groupId, 'groups'])
    default:
      return null
  }
}
```

- 详情与 action=open 是两个不同 fingerprint（末位 `'detail'` vs `'open'`）
- replace 成功回调: `if (lastConsumedFingerprint === fp) lastConsumedFingerprint = null`（允许未来再次导航相同目标；旧 Promise 不能清除新值）
- replace 失败: 保留 fingerprint，阻止相同 query 重复执行
- 无 `fingerprintCleared` 布尔状态（消除 Promise/watcher 竞态）
- **隐私规则**: 全部 fingerprint（正常与 invalid）均为闭包私有内部值，仅用于 replace 去重；**永不写入日志、DOM、toast 或公开错误**（含 console 输出与错误提示文案）

### 7.5 invalid fingerprint（类型标记结构 + JSON.stringify 转义）

先转换每个值为**带类型的结构**，再由 `JSON.stringify` 负责转义（值中的 `|`/`=`/`,`/括号/引号/反斜杠不会伪造字段边界）:

```ts
/** 闭包内私有：类型标记结构；永不写入日志/DOM/toast/公开错误 */
function canonicalizeQueryValue(v: unknown): unknown[] {
  if (v === undefined) return ['undefined']
  if (v === null) return ['null']
  if (typeof v === 'string') return ['string', v]
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return ['nan']                // NaN 独立标记
    if (v === Infinity) return ['infinity']            // +Infinity 独立标记
    if (v === -Infinity) return ['-infinity']          // -Infinity 独立标记
    return ['number', String(v)]                       // finite number
  }
  if (typeof v === 'boolean') return ['boolean', v]
  if (typeof v === 'bigint') return ['bigint', v.toString()]
  if (typeof v === 'symbol') return ['symbol']
  if (typeof v === 'function') return ['function']
  if (Array.isArray(v)) {
    return ['array', ...v.map(canonicalizeQueryValue)] // 逐元素，顺序敏感
  }
  if (typeof v === 'object') {
    const keys = Object.keys(v).sort()                 // 对象键排序
    return ['object', keys.map(k => [k, canonicalizeQueryValue(v[k])])]
  }
  return ['unknown']
}

/** 对象身份 fallback：WeakMap 稳定序号；永不公开 */
let __queryIdCounter = 0
const __queryIdMap = new WeakMap<object, number>()
function identityOf(query: object): number {
  let id = __queryIdMap.get(query)
  if (id === undefined) {
    id = ++__queryIdCounter
    __queryIdMap.set(query, id)
  }
  return id
}

function invalidFingerprintOf(query: Record<string, unknown>): string {
  try {
    const FIELDS = ['resourceId', 'resourceType', 'action', 'folderId', 'groupId', 'view', 'pageId']
    const entries: Array<[string, unknown[]]> = []
    for (const k of FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(query, k)) continue   // 缺失字段不出现
      entries.push([k, canonicalizeQueryValue(query[k])])
    }
    return JSON.stringify(['invalid', entries])
  } catch {
    // canonicalization 异常 → 按 query 对象身份防重的安全 fallback（防 watcher 循环）。
    // JSON tuple 形状：第二元素为字符串，与任何 canonical 结果（第二元素为数组）形状不同，绝不碰撞
    return JSON.stringify(['invalid', 'object-identity', identityOf(query)])
  }
}
```

**区分能力**（无歧义）:

| 输入差异 | canonical 结构 | 判定 |
|----------|---------------|------|
| 字符串含 `,`/`|`/`=`/括号 | `['string', 'a,s:b']` vs `['string', 'a']` | JSON 转义，绝不碰撞 |
| 数组 `['a,s:b']` vs `['a','b']` | `['array', ['string','a,s:b']]` vs `['array', ['string','a'], ['string','b']]` | 不同 |
| 数组顺序 | `['array', ['string','a'], ['string','b']]` vs 反序 | 不同 |
| `s:1` vs `d:1` | `['string','1']` vs `['number','1']` | 不同（类型标记） |
| NaN vs Infinity vs `'NaN'` | `['nan']` vs `['infinity']` vs `['string','NaN']` | 不同（独立标记） |
| null vs 缺失 | `['null']` vs 不出现 | 不同 |
| boolean | `['boolean', true]` | 与 number/string 不同 |
| 对象键顺序 | `['object', [['a',...],['b',...]]]`（键已排序） | 语义相同 → 相同 |
| 嵌套对象值 | 递归结构 | 不同值不同 fingerprint |

**语义保持**:
- `lastInvalidFingerprint` 在调用 `router.replace` **之前**设置
- replace 同步抛错 / Promise reject / 成功三路径明确处理
- 页面切换清除旧 invalid fingerprint 并递增 operationId

```ts
if (target.kind === 'invalid') {
  ++deepLinkOpId                       // 作废旧异步操作
  const fp = invalidFingerprintOf(query)
  if (fp === lastInvalidFingerprint) return   // 相同非法请求且上次未成功 → 不重复处理
  lastInvalidFingerprint = fp
  const cleaned = removeAllDeepLinkFields(query)
  let p
  try { p = router!.replace({ query: cleaned }) } catch { return }  // 同步抛错 → 保留 fp
  if (p && typeof p.catch === 'function') {
    p.then(() => { if (lastInvalidFingerprint === fp) lastInvalidFingerprint = null })
     .catch(() => {})                    // reject → 保留 fp
  } else {
    if (lastInvalidFingerprint === fp) lastInvalidFingerprint = null
  }
  return
}
```

### 7.6 页面切换作废旧深链

```ts
let lastDeepLinkPageId = currentPageId.value

watch(
  [() => currentPageId.value, () => route.query],
  ([pageId, query]) => {
    if (pageId !== lastDeepLinkPageId) {
      lastDeepLinkPageId = pageId
      ++deepLinkOpId
      lastConsumedFingerprint = null
      lastInvalidFingerprint = null
    }
    consumeUnifiedDeepLink(pageId, query)
  },
  { immediate: true },
)
```

即使 query 已是 none，页面变化也必须递增 opId（作废在途 folderGet/mediaGroupGet）。

---

## 8. hydration 与 operationId

### 8.1 hydrateFolder（不接收 opId，纯 IPC + 身份校验）

```ts
// src/composables/useFolderHydration.ts
export interface FolderHydrationResult {
  ok: boolean
  folder?: Record<string, unknown>
  code?: string
}

export async function hydrateFolder(hit: { folderId: string; pageId: string }): Promise<FolderHydrationResult> {
  const result = await window.electronAPI.folderGet({ folderId: hit.folderId })
  if (!result.ok || !result.data) return { ok: false, code: result.code || 'FOLDER_NOT_FOUND' }
  const folder = result.data
  if (folder.id !== hit.folderId || folder.pageId !== hit.pageId) return { ok: false, code: 'IDENTITY_MISMATCH' }
  return { ok: true, folder }
}
```

### 8.2 mediaGroupGet

```ts
async function consumeMediaGroupDeepLink(target: MediaGroupTarget, opId: number) {
  const capturedOpId = opId
  const result = await window.electronAPI.mediaGroupGet({ groupId: target.groupId })
  if (deepLinkDisposed || deepLinkOpId !== capturedOpId) return   // 晚到丢弃
  if (!result.ok || !result.data) { showPublicNotFound(); return }
  const group = result.data
  if (group.id !== target.groupId || group.pageId !== target.pageId) { showPublicNotFound(); return }
  viewMode.value = 'groups'
  selectedGroup.value = group
  showGroupDetailPanel.value = true
}
```

### 8.3 统一 consumer

```ts
function consumeUnifiedDeepLink(pageId: string, query: Record<string, unknown>) {
  if (deepLinkDisposed || isFolderWindow.value) return
  const target = inspectUnifiedDeepLink(query, pageId)
  if (target.kind === 'none') return
  if (target.kind === 'invalid') { /* 见 7.5 */ return }

  const fp = fingerprintOf(target)
  if (fp === lastConsumedFingerprint) return
  lastConsumedFingerprint = fp

  const thisOpId = ++deepLinkOpId
  const cleaned = removeAllDeepLinkFields(query)
  router!.replace({ query: cleaned }).then(() => {
    if (lastConsumedFingerprint === fp) lastConsumedFingerprint = null
  }).catch(() => { /* 保留 fp */ })

  switch (target.kind) {
    case 'resource':   consumeValidatedResourceReference(target, target.action).then(() => { /* busy 已释放 */ }); break
    case 'folder':     consumeFolderDeepLink(target, thisOpId); break
    case 'mediaGroup': consumeMediaGroupDeepLink(target, thisOpId); break
  }
}
```

---

## 9. 动作守卫链

### 9.1 资源动作必须保持 busy 到动作结束

```ts
async function consumeValidatedResourceReference(
  reference: ResourceReference,
  action?: 'open',
): Promise<void> {
  if (deepLinkBusy) return
  deepLinkBusy = true
  try {
    const target = (items.value as any[]).find((it: any) => {
      const id = BaseResources.extractPrimitiveValue(it?.id?.value ?? it?.id)
      if (String(id) !== reference.resourceId) return false
      const rawType = BaseResources.extractPrimitiveValue(it?.resourceType?.value ?? it?.resourceType ?? it?.constructor?.name)
      return normalizeResourceType(rawType) === reference.resourceType
    })
    if (!target) { showPublicNotFound(); return }

    if (action === 'open') {
      await handleResourceAction(target)   // 完整生产动作上下文；失败由动作链内部处理
    } else {
      showDetailAndRecordActivity(target)
    }
  } finally {
    deepLinkBusy = false
  }
}
```

- action 未结束前 `deepLinkBusy=true`，query 重入不能再次执行动作
- Coordinator `pendingAction` 只执行一次（`actionConsumed` 标志）
- RETRY_OK/REBIND_OK 外层不重复执行（协调器 finish 语义）
- `resolvedPath` 仅本次动作使用，不写回模型/数据库/playlist
- 打开/播放/阅读一律经过 `executeGuardedResourceAction`（StorageBinding 解析 + InsertDriveDialogCoordinator）

### 9.2 只保留一套资源深链 consumer

- 从现有 `consumeResourceReference()` 提取生产函数 `consumeValidatedResourceReference(reference, action?)`
- 旧 `watch(() => route.query)`（行 2191-2195）删除，替换为统一深链 watch（7.6）
- 统一 consumer 的 resource 分支调用该生产函数
- 保留: 权威双匹配、action=open、deepLinkBusy、一次性 query 清理、活动记录、完整动作上下文、打开守卫

---

## 10. 推荐开关与设置保存

### 10.1 SettingsView 状态字段（唯一权威状态机）

```ts
data() {
  return {
    recToggleSequence: 0,               // 最新 toggle 序号
    recToggleGeneration: 0,             // finalize 世代（防竞态）
    recCommittedEnabled: true,          // 最后确认成功持久化的推荐值
    recLastBroadcastEnabled: true,      // 最后已广播的推荐值
    recTogglePendingCount: 0,           // 在途/等待 toggle 数
    // ---- deferred dirty 状态机（唯一权威，见第 11 节）----
    recDeferredDirty: false,            // 当前 revision 是否仍未持久化（dirty 与“允许重试”分离）
    recDeferredRevision: 0,             // dirty 快照修订号（单调递增）
    recDeferredAttempts: 0,             // 当前 revision 的尝试次数
    recDeferredExhaustedNotifiedRevision: null,  // 已提示过一次的 revision
    // ------------------------------------------------
    recToggleMutationGuard: false,      // 短生命周期 watcher 抑制
    recLastObservedSettingsSnapshot: null,  // 独立设置快照（不依赖 deep watcher oldSettings）
  }
}
```

### 10.2 GeneralSettings 只发意图

`request-recommendations-toggle(newValue)` 事件。GeneralSettings 不读取完整设置、不调用 saveManager、不调用 sqliteSaveSettings。

### 10.3 mounted 初始化

```ts
const loadedSettings = await saveManager.loadSettings()
// ... 深度合并 ...
const loadedEnabled = loadedSettings?.recommendations?.enabled !== false
this.recCommittedEnabled = loadedEnabled
this.recLastBroadcastEnabled = loadedEnabled
this.recLastObservedSettingsSnapshot = JSON.parse(JSON.stringify(this.settings))
this.isInitializing = false
```

初始化期间: 不触发 watcher、不广播、不安排 autoSave。

### 10.4 唯一权威 toggle handler（try/catch/finally 完整）

```ts
async handleRecommendationsToggleRequest(newValue: boolean) {
  // 值未变化 → no-op（避免 mutation guard 泄漏）
  if ((this.settings.recommendations?.enabled ?? true) === newValue) return

  const seq = ++this.recToggleSequence
  const generation = ++this.recToggleGeneration   // 每个 toggle 推进世代
  this.recTogglePendingCount++

  try {
    this.recToggleMutationGuard = true
    if (!this.settings.recommendations) this.settings.recommendations = {}
    this.settings.recommendations.enabled = newValue

    const result = await saveManager.saveSettings(this.buildCleanSettingsSnapshot())

    // 所有 sequence 的成功都更新 committed baseline（FIFO 顺序反映数据库曾达到的状态）
    if (result) this.recCommittedEnabled = newValue

    // 仅最新 sequence 控制 UI
    if (seq === this.recToggleSequence && !result) {
      this.recToggleMutationGuard = true
      this.settings.recommendations.enabled = this.recCommittedEnabled  // 回滚到 committed，而非 previous
    }
  } catch {
    // 异常按失败处理
    if (seq === this.recToggleSequence) {
      this.recToggleMutationGuard = true
      this.settings.recommendations.enabled = this.recCommittedEnabled
    }
  } finally {
    this.recTogglePendingCount--
    if (this.recTogglePendingCount === 0) {
      // finalize 显式 catch，禁止未处理 Promise rejection
      this.finalizeRecommendationsToggle(generation).catch((err) => {
        console.warn('[SettingsView] finalize failed', err)
      })
    }
  }
}
```

### 10.5 finalize（revision + generation 双检查，受控重试循环）

```ts
const MAX_DEFERRED_ATTEMPTS = 2   // 同一 revision 最多 2 次尝试：初次 + 1 次自动重试

async finalizeRecommendationsToggle(generation: number) {
  const revision = this.recDeferredRevision

  // 1. 有界重试循环：第二次尝试由 finalize 自己明确执行（受控循环），
  //    不依赖未来恰好发生另一个 toggle
  while (this.recDeferredDirty
         && revision === this.recDeferredRevision
         && generation === this.recToggleGeneration
         && this.recTogglePendingCount === 0
         && this.recDeferredAttempts < MAX_DEFERRED_ATTEMPTS) {

    // 构建快照（克隆异常必须捕获，按一次失败处理）
    let snapshot: Record<string, any>
    try {
      snapshot = this.buildDeferredSnapshot()
    } catch {
      this.recDeferredAttempts++
      this.notifyDeferredFailureOnce(revision)
      break
    }

    this.recDeferredAttempts++
    let ok = false
    try {
      ok = await saveManager.saveSettings(snapshot)
    } catch {
      ok = false
    }

    // 每次 await 后重新检查 revision、generation、pendingCount
    if (revision !== this.recDeferredRevision) return   // 新 revision → 退出，不动新状态
    if (generation !== this.recToggleGeneration) return
    if (this.recTogglePendingCount !== 0) return

    if (ok) {
      // 成功：仅 revision/generation 仍匹配时清理 dirty
      this.recDeferredDirty = false
      this.recDeferredAttempts = 0
      this.recDeferredExhaustedNotifiedRevision = null
      break
    }
    // 失败 → 循环继续（若仍允许且 attempts < 2）
  }

  // 2. 两次均失败：dirty 保持 true、attempts=2、不再自动重试、每 revision 只提示一次
  if (this.recDeferredDirty && revision === this.recDeferredRevision) {
    this.notifyDeferredFailureOnce(revision)
  }

  // 3. 每次 await 后检查（含循环退出后）
  if (revision !== this.recDeferredRevision) return
  if (generation !== this.recToggleGeneration) return
  if (this.recTogglePendingCount !== 0) return

  // 4. finalEnabled 只能来自已成功持久化的 recCommittedEnabled（禁止读取乐观 UI）
  const finalEnabled = this.recCommittedEnabled

  // 5. 相同最终状态不重复广播
  if (finalEnabled !== this.recLastBroadcastEnabled) {
    this.recLastBroadcastEnabled = finalEnabled
    window.dispatchEvent(new CustomEvent('recommendations-toggled', {
      detail: { enabled: finalEnabled },
    }))
  }
}

notifyDeferredFailureOnce(revision: number) {
  if (this.recDeferredExhaustedNotifiedRevision !== revision) {
    this.recDeferredExhaustedNotifiedRevision = revision
    notify.toast('error', this.t('settings.saveFailed'), this.t('settings.recommendations.saveFailed'))
  }
}
```

**竞态闭环**:
- toggle1 完成、pendingCount 归零 → finalize(g1) 捕获 revision R1 开始受控重试循环
- toggle2 在等待期间启动 → `++recToggleGeneration` + 乐观修改 UI
- 旧 finalize(g1) 每次 await 返回后: `generation(g1) !== 当前` → 直接 return，**不广播、不清理新一轮状态**
- toggle2 完成后其 finally 触发新 finalize(g2)，必然重新执行收尾 → 不漏
- 若等待期间产生新 dirty revision（其他设置改变）→ `revision` 检查同样拦截旧 finalize
- finalEnabled 来自 committed，绝不读取乐观 UI

---

## 11. deferred 保存失败语义（按 dirty revision 管理的唯一权威状态机）

### 11.1 buildDeferredSnapshot（关键）

deferred 快照中 recommendations 值**必须**取 `recCommittedEnabled`（已持久化真相），不取 UI 乐观值:

```ts
buildDeferredSnapshot() {
  const s = this.buildCleanSettingsSnapshot()          // 完整当前设置（含其他字段修改）
  s.recommendations = { enabled: this.recCommittedEnabled }
  return s
}
```

克隆异常: `buildDeferredSnapshot()` 内 `JSON.parse(JSON.stringify(...))` 抛错时，由 finalize 循环中的 try/catch 捕获，**按一次失败处理**（attempts++）。

### 11.2 revision 生命周期（唯一权威状态机）

| 事件 | recDeferredDirty | recDeferredRevision | recDeferredAttempts | exhaustedNotified |
|------|------------------|---------------------|---------------------|-------------------|
| watcher 判定其他字段变化且 pendingCount>0 | true | `++revision` | → 0 | → null（重新获得额度） |
| finalize 捕获 revision R 并尝试保存 | 保持 true | 不变 | `++attempts` | 不变 |
| 同 revision 保存成功（revision/generation 匹配） | **false** | 不变 | → 0 | → null |
| 同 revision 保存失败（attempts<2） | true | 不变 | 保持 | 不变（循环继续） |
| 两次均失败（attempts=2） | **true（保留）** | 不变 | 2 | → revision（提示一次） |
| 旧 revision 晚到成功/失败 | **不修改**（revision 检查拦截） | **不修改** | **不修改** | **不修改** |
| 普通 autoSave 成功且覆盖当前 revision | false | 不变 | → 0 | → null |

**核心原则**:
1. `recDeferredDirty` 与"是否允许继续重试"（`attempts < MAX`）**分开**；绝不通过清除 dirty 假装已保存。
2. 同一 revision 最多 2 次尝试（初次 + 1 次自动重试），第二次由 finalize 自己的受控循环执行。
3. 两次均失败: dirty 保持 true、attempts=2、不再自动重试、对该 revision 只 toast 一次、**不广播未持久化 UI**。
4. 新设置变化创建新 revision: attempts=0、获得新的两次额度、exhausted 标记重置。
5. 普通 autoSave 成功且确认覆盖当前 revision（`revisionAtSave === recDeferredRevision`）→ dirty=false、attempts=0、清理 exhausted 标记。
6. deferred 成功 → 仅在 revision/generation 仍匹配时清理 dirty，然后才进行最终 committed 广播。
7. finalize 必须被 `.catch()` 显式处理，禁止未处理 Promise rejection（见 10.4）。
8. buildDeferredSnapshot 克隆异常被捕获，按一次失败处理。

### 11.3 普通 autoSave 清理 dirty 的条件

```ts
async autoSave() {
  if (this.isAutoSaving) return
  this.isAutoSaving = true
  try {
    const revisionAtSave = this.recDeferredRevision
    const ok = await saveManager.saveSettings(this.buildCleanSettingsSnapshot())
    if (ok && this.recDeferredDirty && revisionAtSave === this.recDeferredRevision) {
      // 确认保存快照覆盖当前 dirty revision 才清理
      this.recDeferredDirty = false
      this.recDeferredAttempts = 0
      this.recDeferredExhaustedNotifiedRevision = null
    }
  } finally {
    this.isAutoSaving = false
  }
}
```

autoSave 只在 pendingCount===0 时被调度（watcher 分支保证），其快照不包含乐观值，可安全覆盖 dirty。

### 11.4 失败语义汇总

- `saveSettings` 返回 false 或抛错 → **不宣称**完整快照已持久化
- 失败快照**不**写入 committed cache（FIFO 队列只在 IPC ok 时更新 cache）
- 旧 revision 的失败**不**修改新 revision 的 attempts、**不**清理新 dirty、**不**广播
- toggle 广播只依据已成功的 `recCommittedEnabled`
- 旧 deferred 失败**不**回滚或清理新一轮 toggle 状态

---

## 12. watcher 设计（权威分支顺序）

### 12.1 独立快照（不依赖 deep watcher oldSettings）

Vue deep watcher 对嵌套修改 `newSettings === oldSettings`（同一引用），禁止临时克隆 oldSettings 做 diff。

### 12.2 mutation guard 消费规则

- guard 由 toggle handler 在每次设置变更**前**设置为 true（乐观更新与回滚各一次）
- watcher 在回调开头**读取并清除** guard（所有分支共用此消费点）:

```ts
watch: {
  settings: {
    handler(newSettings) {
      if (this.isInitializing) return

      const guard = this.recToggleMutationGuard
      this.recToggleMutationGuard = false      // 所有结束路径已清理

      // 1. 克隆快照（失败处理见 12.4）
      let currentSnapshot: Record<string, any>
      let prevSnapshot: Record<string, any>
      try {
        currentSnapshot = JSON.parse(JSON.stringify(newSettings))
        prevSnapshot = this.recLastObservedSettingsSnapshot || {}
      } catch {
        // 克隆失败: 保守处理 + 保持旧快照，防止永久失同步
        console.warn('[SettingsView] settings snapshot clone failed')
        this.scheduleAutoSave()
        return
      }

      // 2. 分别比较: 其他字段 vs recommendations.enabled
      const prevOther = { ...prevSnapshot }; delete prevOther.recommendations
      const curOther = { ...currentSnapshot }; delete curOther.recommendations
      const otherChanged = JSON.stringify(prevOther) !== JSON.stringify(curOther)
      const prevRec = prevSnapshot.recommendations?.enabled ?? true
      const curRec = currentSnapshot.recommendations?.enabled ?? true
      const recChanged = prevRec !== curRec

      // 3. 分支判定（权威顺序，禁止颠倒）:
      //    ① no-op   ② 受控 toggle-only 跳过   ③ pendingCount>0 → 新 dirty revision   ④ scheduleAutoSave
      if (!otherChanged && !recChanged) {
        // ① 无实际变化 → no-op（不 scheduleAutoSave，无死分支）
      } else if (guard && recChanged && !otherChanged) {
        // ② 受控 toggle-only 修改：
        //    无论 pendingCount 是 0 还是 >0，都跳过 autoSave；
        //    不设置 deferred dirty、不递增 revision、不重置 attempts
      } else if (this.recTogglePendingCount > 0) {
        // ③ 其他字段变化 或 未受控 recommendation 变化 且 toggle 在途：
        //    创建新 dirty revision，attempts 重置为 0，exhausted 标记重置
        this.recDeferredDirty = true
        this.recDeferredRevision++
        this.recDeferredAttempts = 0
        this.recDeferredExhaustedNotifiedRevision = null
      } else {
        // ④ 其余 → scheduleAutoSave
        this.scheduleAutoSave()
      }

      // 4. 回调结束前同步快照
      this.recLastObservedSettingsSnapshot = currentSnapshot
    },
    deep: true,
  },
},
```

### 12.3 分支表（权威顺序）

| 顺序 | guard | recChanged | otherChanged | pendingCount | 行为 |
|------|-------|-----------|--------------|--------------|------|
| ① | — | false | false | — | no-op |
| ② | true | true | false | 0 | toggle-only 跳过（受控，无保存） |
| ② | true | true | false | >0 | toggle-only 跳过（受控，不 deferred、不递增 revision） |
| ③ | — | — | true | >0 | 新 dirty revision（attempts=0，exhausted 重置） |
| ③ | false | true | false | >0 | 未受控 rec 变化 → 新 dirty revision（attempts=0） |
| ④ | — | — | true | 0 | scheduleAutoSave |
| ④ | false | true | false | 0 | 未受控 rec 变化 → scheduleAutoSave（保守兜底） |

**关键修正**: 受控 toggle-only（②）在 pendingCount>0 时**不**进入 deferred revision。同一批次 toggle + 其他设置变化时 `otherChanged=true`，不会被 toggle-only 分支吞掉，必然进入 ③ 产生新 revision。

### 12.4 克隆失败

JSON 克隆失败 → 保守 `scheduleAutoSave()` + 保持 `recLastObservedSettingsSnapshot` 为上次成功值。下次成功克隆重新同步，不会永久失同步。

---

## 13. SaveManager FIFO 完整设计（含克隆异常契约）

### 13.1 enqueueSettingsSave

```ts
// SaveManager.ts
class SaveManager {
  private settingsSaveTail: Promise<void> = Promise.resolve()
  private settingsCache: Record<string, any> | null = null
  private settingsCacheDirty: boolean = false

  /** 串行化 settings 保存。每个调用捕获自己的不可变快照。 */
  enqueueSettingsSave(settings: Record<string, any>): Promise<{ ok: boolean }> {
    // 1. 入队快照克隆放入 try/catch（循环引用/BigInt/抛异常 getter 等）
    let snapshot: Record<string, any>
    try {
      snapshot = JSON.parse(JSON.stringify(settings))
    } catch {
      // 克隆失败: resolve false，不 reject，不调用 IPC，不修改 cache，不破坏 tail
      return Promise.resolve({ ok: false })
    }

    const task = this.settingsSaveTail.then(async () => {
      // 7. IPC 前的二次克隆失败也按当前 task 返回 false
      let payload: Record<string, any>
      try {
        payload = JSON.parse(JSON.stringify(snapshot))
      } catch {
        return { ok: false }
      }

      try {
        const result = await window.electronAPI.sqliteSaveSettings(payload)
        if (!result?.ok) return { ok: false }
        // 5. 只有对应 IPC 成功后才更新 committed settingsCache
        this.settingsCache = JSON.parse(JSON.stringify(snapshot))  // snapshot 来自 JSON，二次序列化安全
        this.settingsCacheDirty = false
        return { ok: true }
      } catch {
        return { ok: false }
      }
    })

    // 7. queue tail 吞掉链错误，后续任务继续；调用方仍获得自己的结果
    this.settingsSaveTail = task.then(
      () => undefined,
      () => undefined,
    )

    return task
  }

  /** 兼容包装: 所有既有调用方（15 处）自动进入同一 FIFO 队列，保持 Promise<boolean> 契约 */
  async saveSettings(settings: Record<string, any>): Promise<boolean> {
    const result = await this.enqueueSettingsSave(settings)
    return result.ok
  }

  /** 测试用: 重置 singleton 队列与 cache，防跨测试污染 */
  __resetSettingsSaveStateForTest() {
    this.settingsSaveTail = Promise.resolve()
    this.settingsCache = null
    this.settingsCacheDirty = false
  }
}
```

### 13.2 九项保证

1. 入队时深拷贝各自 snapshot ✅
2. B 不得越过 A（串行 tail，A 的 IPC 完成前 B 不调用 `sqliteSaveSettings`）✅
3. A 失败不阻塞 B（tail catch）✅
4. 每个调用返回自己的结果（各自 task 的 Promise）✅
5. 只有对应 IPC 成功后才更新 committed settingsCache ✅
6. 失败快照不得污染 `loadSettings()` 返回值（cache 仅在 ok 时更新）✅
7. queue tail 吞掉链错误但调用方仍获得自己的失败结果 ✅
8. 入队克隆失败 → resolve false（不 reject）、不调用 IPC、不修改 cache、不破坏 tail；后续合法保存继续 ✅
9. IPC 前二次克隆失败 → 当前 task 返回 false，其余同 8 ✅

### 13.3 测试重置

每个 spec 的 `beforeEach`: `saveManager.__resetSettingsSaveStateForTest()` + `vi.mocked(window.electronAPI.sqliteSaveSettings).mockReset()`；`afterEach`: 同样重置。全部 mock IPC，不访问真实 SaveData。

---

## 14. 本地反馈（含 localStorage 全部失败语义）

### 14.1 数据模型

```ts
// src/types/recommendationFeedback.ts
export interface RecommendationFeedbackStore {
  version: 1
  dismissedEntityKeys: string[]               // 最大 200，FIFO，使用完整 entityKey
  reducedTags: Record<string, number>         // tag canonical → penalty [0, 0.99]，最大 50 键
  updatedAt: string
}
```

### 14.2 entityKey 规范

直接使用引擎返回的完整 `hit.entityKey`，**不自行拼接**。解析按已知前缀截取（不使用 `split('::')`，resourceId 可含 `::`）:

```js
if (item.startsWith('resource::')) {
  const rest = item.slice('resource::'.length)
  const sepIdx = rest.indexOf('::')
  if (sepIdx <= 0) return null
  const identity = rest.slice(0, sepIdx)
  const resourceId = rest.slice(sepIdx + 2)
  if (!resourceId) return null
  if (!ALLOWED_IDENTITIES.has(identity)) return null
}
// folder::<id> / group::<id> 直接截取前缀后完整 ID
```

### 14.3 服务返回值（区分 load 与 mutation）

```ts
export type FeedbackLoadResult =
  | { ok: true; store: RecommendationFeedbackStore }
  | { ok: false; code: 'STORAGE_ERROR' }

export type FeedbackMutationResult =
  | { ok: true }
  | { ok: false; code: 'STORAGE_ERROR' | 'INVALID_INPUT' }
```

### 14.4 完整失败语义

```ts
const KEY = 'grm-recommendation-feedback'
const MAX_DISMISSED = 200
const MAX_REDUCED_TAGS = 50

function readStore(): FeedbackLoadResult {
  let raw: string | null
  try {
    raw = window.localStorage.getItem(KEY)
  } catch {
    return { ok: false, code: 'STORAGE_ERROR' }        // SecurityError 等 → 不崩溃
  }
  if (raw === null) return { ok: true, store: createEmptyFeedbackStore() }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return fallbackToEmptyStore()                       // JSON 损坏 → 尝试回退空 store
  }
  if (!isValidStore(parsed)) return fallbackToEmptyStore()
  return { ok: true, store: parsed }
}

function fallbackToEmptyStore(): FeedbackLoadResult {
  const empty = createEmptyFeedbackStore()
  const w = writeStore(empty)
  if (!w.ok) return { ok: false, code: 'STORAGE_ERROR' }  // 覆盖写入失败 → STORAGE_ERROR
  return { ok: true, store: empty }
}

function writeStore(store: RecommendationFeedbackStore): FeedbackMutationResult {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(store))
    return { ok: true }
  } catch {
    return { ok: false, code: 'STORAGE_ERROR' }         // QuotaExceeded/SecurityError 等
  }
}

function clearFeedback(): FeedbackMutationResult {
  try {
    window.localStorage.removeItem(KEY)
    this.memoryStore = createEmptyFeedbackStore()
    return { ok: true }
  } catch {
    return { ok: false, code: 'STORAGE_ERROR' }         // 失败不修改内存状态
  }
}
```

### 14.5 变更操作（read-modify-write，写入成功才更新内存）

```ts
dismissEntityKey(entityKey: string): FeedbackMutationResult {
  const load = readStore()
  if (!load.ok) return { ok: false, code: 'STORAGE_ERROR' }
  const next = applyDismiss(load.store, entityKey)   // 纯函数：上限 200 + FIFO
  const w = writeStore(next)
  if (!w.ok) return { ok: false, code: 'STORAGE_ERROR' }
  this.memoryStore = next                             // 仅写入成功后更新内存
  return { ok: true }
}

reduceTag(tag: string, penalty?: number): FeedbackMutationResult {
  const load = readStore()
  if (!load.ok) return { ok: false, code: 'STORAGE_ERROR' }
  const next = applyReduce(load.store, canonicalKey(tag), penalty ?? 0.5)  // 上限 50 键
  const w = writeStore(next)
  if (!w.ok) return { ok: false, code: 'STORAGE_ERROR' }
  this.memoryStore = next
  return { ok: true }
}
```

### 14.6 失败时的行为汇总

| 场景 | 行为 |
|------|------|
| getItem 抛 SecurityError | 返回 STORAGE_ERROR，推荐区不崩溃 |
| JSON 损坏且覆盖写入成功 | 回退空 store（返回 ok:true + 空 store） |
| JSON 损坏且覆盖写入失败 | 返回 STORAGE_ERROR |
| setItem/removeItem/clear 抛异常 | 全部捕获，返回 STORAGE_ERROR |
| 不显示浏览器原始异常 message | 只显示四语言公开错误 |
| 反馈读取失败 | 推荐查询仍按空反馈继续 + 显示一次公开错误（安全降级） |
| 写入失败 | 不刷新、不修改当前 hits |
| 写入失败 | 不更新内存中的 dismissed/reduced 状态 |

### 14.7 单一所有者

| 组件 | 职责 |
|------|------|
| RecommendationCard | 只发 `dismiss`/`reduceTag` 事件（`dismiss` 携带 `hit.entityKey`，`reduceTag` 携带显示 Tag） |
| RecommendationSection | 只透传事件，不写 localStorage、不调用 refresh |
| HomeView / GenericResourceView | 唯一所有者: 写入反馈 + 成功后 refresh 一次；失败显示公开错误 |

```ts
function handleRecommendationDismiss(entityKey: string) {
  const result = feedbackService.dismissEntityKey(entityKey)
  if (result.ok) { recommendations.refresh() }            // 成功才刷新
  else { showPublicFeedbackError() }                       // 失败: 不刷新、不修改 hits
}
```

### 14.8 反馈功能

- 不感兴趣: `dismissEntityKey(entityKey)` → localStorage → refresh → 该 entityKey 不再出现
- 减少 Tag: `reduceTag(canonicalKey(tag), 0.5)` → localStorage → refresh → 命中降权
- 清除反馈: `clearFeedback()` → localStorage 重置
- 反馈**不**修改资源原始 Tag / 收藏 / 评分

---

## 15. Electron 推荐输入扩展

### 15.1 RecommendationQueryInput 扩展（Round 3）

```ts
export interface RecommendationQueryInput {
  context: RecommendationContext
  limit?: number
  includeTags?: string[]
  anyTags?: string[]
  excludeTags?: string[]
  weights?: RecommendationWeights
  // Round 3 新增（可选，旧客户端不传 → 行为不变，向后兼容）
  excludeEntityKeys?: string[]
  tagPenalties?: Record<string, number>
}
```

### 15.2 excludeEntityKeys 严格验证（DB 打开前）

- 必须是数组；原始输入硬上限 2000（防 DoS）
- 每项 string、非空、≤256 code points、无 C0/C1
- 按前缀截取解析（14.2 节）；identity 必须在 canonical 白名单
- 未知 prefix / 空 ID / `resource::unknown::id` 一律拒绝
- 逐项验证结构后 Set 去重（按首次出现），去重结果 ≤200
- `global.d.ts` 无需变化（扩展字段自动生效）

### 15.3 tagPenalties 严格验证（DB 打开前）

```js
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function validateTagPenalties(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: {} }
  if (typeof raw !== 'object') return invalidInput()
  if (Array.isArray(raw)) return invalidInput()
  const proto = Object.getPrototypeOf(raw)
  if (proto !== Object.prototype && proto !== null) return invalidInput()

  const ownKeys = Reflect.ownKeys(raw)            // 包含 symbol 键
  if (ownKeys.length > 50) return invalidInput()

  for (const key of ownKeys) {
    if (typeof key !== 'string') return invalidInput()                    // 拒绝 symbol
    const desc = Object.getOwnPropertyDescriptor(raw, key)
    if (!desc || !desc.enumerable) return invalidInput()                  // 拒绝不可枚举
    if (!('value' in desc)) return invalidInput()                         // 拒绝 getter/setter
    if (DANGEROUS_KEYS.has(key)) return invalidInput()
    const c = canonicalizeTag(key)
    if (!c || c.tagCanonical !== key) return invalidInput()               // 必须已 canonical
    if (DANGEROUS_KEYS.has(c.tagCanonical)) return invalidInput()
  }

  const result = Object.create(null)              // 无原型链输出
  for (const key of ownKeys) {
    if (typeof key !== 'string') continue
    const val = raw[key]
    if (typeof val !== 'number' || !Number.isFinite(val)) return invalidInput()  // 拒绝 NaN/Infinity
    if (val < 0 || val > 0.99) return invalidInput()
    result[key] = val
  }
  return { ok: true, value: result }
}
```

- 上限: 50 个 canonical key；单 key ≤ `MAX_TAG_CODE_POINTS = 100`
- Unicode 合法标签允许（仅拒 C0/C1 与超长）
- 所有错误只返回公开 `INVALID_INPUT`，message 不拼接用户输入 key
- 验证发生在数据库连接前（fail-closed）

### 15.4 错误脱敏

```ts
function mapErrorCodeToLocale(code: string): string {
  const locale = i18n.global.locale.value as string
  const MAP: Record<string, Record<string, string>> = {
    INVALID_INPUT:          { 'zh-CN': '输入无效',           'zh-TW': '輸入無效',           en: 'Invalid input',            ja: '入力が無効です' },
    UNAUTHORIZED:           { 'zh-CN': '未授权',             'zh-TW': '未授權',             en: 'Unauthorized',             ja: '認証されていません' },
    CONTEXT_NOT_FOUND:      { 'zh-CN': '上下文未找到',       'zh-TW': '上下文未找到',       en: 'Context not found',        ja: 'コンテキストが見つかりません' },
    CONTEXT_TYPE_MISMATCH:  { 'zh-CN': '上下文类型不匹配',   'zh-TW': '上下文類型不匹配',   en: 'Context type mismatch',    ja: 'コンテキストタイプが一致しません' },
    DATABASE_BUSY:          { 'zh-CN': '数据库繁忙',         'zh-TW': '資料庫忙碌',         en: 'Database busy',            ja: 'データベースがビジーです' },
    DATABASE_ERROR:         { 'zh-CN': '数据库错误',         'zh-TW': '資料庫錯誤',         en: 'Database error',           ja: 'データベースエラー' },
  }
  return MAP[code]?.[locale] ?? MAP.DATABASE_ERROR[locale]
}
```

UI 只接收公开 `result.code`，不接收/不回显 `result.message`；未知 code → DATABASE_ERROR；原始异常、路径、SQL、binding 不入 DOM。

### 15.5 penalty 评分公式

**普通 context**（`computeTagSimContext` 扩展）:

```
matchContribution(t) = 1 - penalty(t)   （有 penalty）
                     = 1                （无 penalty）
adjustedIntersection = Σ matchContribution(t), t ∈ Tc ∩ Ta
adjustedTagSim = adjustedIntersection / |Tc ∪ Ta|   （denominator 不变）
minimum clamp: matchContribution(t) ≥ 0.01
```

**首页 home**（`computeTagSimHome` 扩展）:

```
adjustedNumerator = Σ [W(t) × (1 - penalty(t))], t ∈ Ta ∩ U
adjustedHomeTagSim = adjustedNumerator / UTotal     （denominator 保持 UTotal）
```

- 只影响 tag 分量，不影响 favorite/activity/freshness
- 文件夹折叠、媒体组聚合必须使用 penalty 后的原子候选分数
- 同输入结果确定（评分前按 canonical key 排序）

---

## 16. 四语言文案

### 16.1 recommendation.json（四语言同结构）

| key | zh-CN |
|-----|-------|
| refresh | 刷新推荐 |
| loading | 加载中... |
| empty | 暂无推荐 |
| error | 推荐加载失败 |
| databaseBusy | 数据库繁忙，稍后重试 |
| driveOffline | 存储设备未连接 |
| generalRecommendation | 为您推荐 |
| notInterested | 不感兴趣 |
| reduceTag | 减少"{tag}"推荐 |
| clearFeedback | 清除推荐反馈 |
| clearFeedbackConfirm | 确定清除所有推荐反馈？ |
| feedbackSaveFailed | 推荐反馈保存失败 |
| feedbackLoadFailed | 推荐反馈读取失败 |
| reasons.tagOverlap | 标签相似 |
| reasons.favorite | 您收藏过类似资源 |
| reasons.recentActivity | 最近浏览过 |
| reasons.recentlyAdded | 最近新增 |
| reasons.folderCollapse | 文件夹中多项匹配 |
| reasons.groupMembers | 媒体组相关成员 |
| folderSummary.hitsInFolder | 此文件夹中命中 {count} 个 |
| folderSummary.expandToSee | 展开查看 |

（zh-TW/en/ja 对应翻译见第 4.2 节理由表与文案约定；所有 key 四语言齐全，测试从生产 i18n 实例遍历验证。）

### 16.2 settings.json 新增

| key | zh-CN |
|-----|-------|
| recommendations.title | 启用智能推荐 |
| recommendations.description | 基于标签和活动推荐相似资源 |
| recommendations.saveFailed | 推荐设置保存失败 |

### 16.3 注册文件

新增 `recommendation.json` 后，四个 locale 的 `index.ts`（zh-CN/zh-TW/en/ja）各新增 import + export。测试必须从生产 i18n 注册入口读取文案，不得直接读 JSON 文件。

---

## 17. 三轮实施与文件清单

### Round 1: 核心推荐 UI（首页 + 状态管理 + 卡片 + 设置队列）

**新增 14**:
1. `src/composables/useRecommendations.ts`
2. `src/components/recommendation/RecommendationSection.vue`
3. `src/components/recommendation/RecommendationCard.vue`
4. `src/components/recommendation/RecommendationReasons.vue`
5. `src/locales/zh-CN/recommendation.json`
6. `src/locales/zh-TW/recommendation.json`
7. `src/locales/en/recommendation.json`
8. `src/locales/ja/recommendation.json`
9. `src/tests/recommendation-ui/useRecommendations.spec.ts`
10. `src/tests/recommendation-ui/RecommendationSection.spec.ts`
11. `src/tests/recommendation-ui/RecommendationCard.spec.ts`
12. `src/tests/recommendation-ui/RecommendationReasons.spec.ts`
13. `src/tests/recommendation-ui/home-recommendations-ui.spec.ts`
14. `src/tests/settings-save-queue.spec.ts`

**修改 10**:
1. `src/pages/HomeView.vue`
2. `src/utils/SaveManager.ts`（enqueueSettingsSave + settingsSaveTail + saveSettings 包装 + __resetSettingsSaveStateForTest）
3. `src/locales/zh-CN/index.ts`
4. `src/locales/zh-TW/index.ts`
5. `src/locales/en/index.ts`
6. `src/locales/ja/index.ts`
7. `src/locales/zh-CN/home.json`
8. `src/locales/zh-TW/home.json`
9. `src/locales/en/home.json`
10. `src/locales/ja/home.json`

**Round 1 操作: 24**

### Round 2: 详情推荐 + 设置开关 + 深链 + FolderWindow gating

**新增 7**:
1. `src/components/recommendation/RecommendationFolderSummary.vue`
2. `src/utils/recommendationDeepLink.ts`
3. `src/composables/useFolderHydration.ts`
4. `src/tests/recommendation-ui/RecommendationFolderSummary.spec.ts`
5. `src/tests/recommendation-ui/recommendation-disabled.spec.ts`
6. `src/tests/recommendation-ui/useFolderHydration.spec.ts`
7. `src/tests/recommendation-ui/deep-link.spec.ts`

**修改 7**:
1. `src/components/GenericResourceView.vue`
2. `src/pages/SettingsView.vue`
3. `src/components/settings/GeneralSettings.vue`
4. `src/locales/zh-CN/settings.json`
5. `src/locales/zh-TW/settings.json`
6. `src/locales/en/settings.json`
7. `src/locales/ja/settings.json`

**Round 2 操作: 14**（不含分类页——第 19 阶段不扩展分类页）

### Round 3: 本地反馈 + 后端输入扩展 + 接线

**新增 5**:
1. `src/composables/recommendationFeedbackService.ts`
2. `src/types/recommendationFeedback.ts`
3. `src/tests/recommendation-ui/recommendationFeedbackService.spec.ts`
4. `src/tests/recommendation-ui/recommendation-action-guard.spec.ts`
5. `src/tests/recommendation-ui/recommendation-backend-input-extension.spec.ts`（含原型污染全套 + penalty 数值验证）

**修改 8**:
1. `src/types/recommendation.ts`
2. `electron/services/recommendation-service.js`
3. `electron/ipc/recommendation-handlers.js`
4. `src/components/recommendation/RecommendationSection.vue`（feedbackEnabled=true 传入 + 事件接线）
5. `src/pages/HomeView.vue`
6. `src/components/GenericResourceView.vue`
7. `src/composables/useRecommendations.ts`（feedback 输入扩展）
8. `src/tests/recommendation-scoring.spec.ts`（追加 penalty 数值测试）

**Round 3 操作: 13**

### 最终数量（v11 核算）

| 指标 | 数值 | 说明 |
|------|------|------|
| 各 Round 操作次数合计 | **51** | 24 + 14 + 13 |
| 唯一涉及文件 | **47** | 26 新增 + 21 已有修改 |
| 新增测试文件 | **13** | R1:6 + R2:4 + R3:3 |
| 修改既有测试文件 | **1** | recommendation-scoring.spec.ts |
| 测试相关文件总数 | **14** | 13 + 1 |

**唯一文件分解**:
- 新增文件唯一数: 26（含 `src/tests/settings-save-queue.spec.ts`；本阶段新建后又修改的 RecommendationSection/useRecommendations/HomeView/GenericResourceView 不再重复计数）
- 已有文件中唯一修改: 21 = Round 1 的 10 + Round 2 的 7 + Round 3 新涉及既有文件 4（recommendation.ts、recommendation-service.js、recommendation-handlers.js、recommendation-scoring.spec.ts）
- 分类页（`CategoryResourceView.vue`）**不**在本阶段清单中

---

## 18. 测试矩阵

| 维度 | 用例 | 文件 | Round |
|------|------|------|-------|
| 三类命中卡片渲染 | 3 | RecommendationCard.spec.ts | 1 |
| 六种理由 × 四语言 | 24 | RecommendationReasons.spec.ts | 1 |
| loading/empty/error/disabled 状态 | 6 | RecommendationSection.spec.ts | 1 |
| operationId 旧结果忽略 | 2 | useRecommendations.spec.ts | 1 |
| BUSY 最多一次重试（fake timer 正确顺序） | 3 | useRecommendations.spec.ts | 1 |
| settings read 晚到 / context 慢快 / disable 在途 / unmount 在途 | 4 | useRecommendations.spec.ts | 1 |
| Round 1 反馈按钮不渲染（feedbackEnabled=false） | 2 | RecommendationReasons.spec.ts | 1 |
| FIFO-01~05 + 既有调用方入队 + singleton 重置 | 7 | settings-save-queue.spec.ts | 1 |
| FIFO-06~09（克隆异常契约） | 4 | settings-save-queue.spec.ts | 1 |
| 首页替换随机推荐 + 点击导航 | 3 | home-recommendations-ui.spec.ts | 1 |
| 文件夹摘要展开 | 3 | RecommendationFolderSummary.spec.ts | 2 |
| 开关关闭零 recommendQuery（前端，mock loadSettings） | 2 | recommendation-disabled.spec.ts | 2 |
| 后端二次保护 disabled:true（回归 ST-06） | 1 | 既有 recommendation-settings-toggle.spec.ts | 2 |
| toggle 成功/失败/回滚/广播 | 6 | recommendation-disabled.spec.ts | 2 |
| DRAIN-RACE-01~04 | 4 | recommendation-disabled.spec.ts | 2 |
| DEFERRED-FAIL-01~03 | 3 | recommendation-disabled.spec.ts | 2 |
| DEFERRED-REV-01~05（dirty revision） | 5 | recommendation-disabled.spec.ts | 2 |
| DEFERRED-RETRY-01~07（受控重试状态机） | 7 | recommendation-disabled.spec.ts | 2 |
| SNAPSHOT-01~03 | 3 | recommendation-disabled.spec.ts | 2 |
| SNAPSHOT-04（toggle-only+pendingCount>0 不 deferred） | 1 | recommendation-disabled.spec.ts | 2 |
| SNAPSHOT-05（toggle+其他字段同 tick 恰一个新 revision） | 1 | recommendation-disabled.spec.ts | 2 |
| SNAPSHOT-06（失败回滚 toggle-only 不重复保存） | 1 | recommendation-disabled.spec.ts | 2 |
| 水合 + pageId 验证 + 晚到丢弃 | 4 | useFolderHydration.spec.ts | 2 |
| DL-01~08（合法深链不误判 mixed） | 8 | deep-link.spec.ts | 2 |
| FP-01~04 / FP-CLEAR-01~03 | 7 | deep-link.spec.ts | 2 |
| FP-ENC-01~06（无歧义编码） | 6 | deep-link.spec.ts | 2 |
| INVALID-FP-01~08（含类型标记 canonical） | 8 | deep-link.spec.ts | 2 |
| PAGE-SWITCH-01~02 / INVALIDATE-01 | 3 | deep-link.spec.ts | 2 |
| 反馈持久化/上限/FIFO/损坏数据 | 6 | recommendationFeedbackService.spec.ts | 3 |
| FEEDBACK-STORAGE-01~05（localStorage 失败语义） | 5 | recommendationFeedbackService.spec.ts | 3 |
| FEEDBACK-OWNER-01~02（单一所有者 spy） | 2 | recommendationFeedbackService.spec.ts | 3 |
| FEEDBACK-FAIL-01（失败不刷新） | 1 | recommendationFeedbackService.spec.ts | 3 |
| guard 链 / Coordinator 一次 / RETRY_OK 不重复 | 6 | recommendation-action-guard.spec.ts | 3 |
| excludeEntityKeys 验证（前缀/白名单/去重/超限/含 `::` ID） | 6 | recommendation-backend-input-extension.spec.ts | 3 |
| tagPenalties 原型污染 PP-01~10（Reflect.ownKeys/getter/symbol/null-prototype） | 10 | recommendation-backend-input-extension.spec.ts | 3 |
| Penalty 普通 context 数值（4）+ 首页数值（3）+ 折叠/聚合（2） | 9 | recommendation-scoring.spec.ts（追加） | 3 |
| 错误码脱敏（六码 × 四语言） | 24 | useRecommendations.spec.ts | 1 |
| 四语言 key 全量 | 全 key × 4 | RecommendationReasons/disabled spec | 1/2 |
| 第 18 阶段 12 个推荐 spec 回归 | 12 | 全量 | 全 |
| 全量测试 maxWorkers 4（2745+） | — | vitest | 全 |
| Build | — | npm run build | 全 |
| tsc 零新增错误 | — | npx tsc --noEmit | 全 |

测试隔离: 全部 mock IPC（`vi.fn` 覆盖 `window.electronAPI.recommendQuery/sqliteGetSettings/sqliteSaveSettings/folderGet/mediaGroupGet`）或 `:memory:` SQLite / 临时目录。**禁止访问真实 SaveData**。

---

## 19. 回滚方案与验证命令

### 19.1 回滚（禁止 Git 命令）

- 每个 Round 开始前保存目标文件的只读 diff 到 `deepseek-tasks/results/19-pre-round{N}-diffs/`
- 回滚使用 `Edit`/`apply_patch` 对具体改动做定向反向修改
- 新增文件仅在确认为本阶段创建且绝对路径位于项目内后移除
- **禁止** reset/checkout/restore/stash/clean/rebase
- 不触碰用户既有未提交修改

### 19.2 验证命令（实施轮内执行）

```bash
cd green-resources-manager
npx vitest run                       # 全量测试（maxWorkers 4）
npx vitest run src/tests/recommendation-*.spec.ts   # 第 18 阶段回归
npx vitest run src/tests/recommendation-ui/ src/tests/settings-save-queue.spec.ts  # 本阶段新增
npx tsc --noEmit                     # 零新增 TypeScript 错误
npx vite build                       # 构建通过
```

不运行安装命令；不访问真实 SaveData。

---

## 20. 安全要求

- 禁止 GitHub/commit/push/publish/PR
- 禁止 reset/checkout/restore/stash/clean
- 保留全部未提交修改
- 不安装、删除或更新依赖；不修改 package.json / package-lock.json
- 不访问或修改真实 SaveData / database.db（SHA256 `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` 仅作只读核对）
- 测试仅使用 mock IPC、`:memory:`、临时目录
- 不改变 `vite.config.js` 的 `maxWorkers: 4`
- HEAD 保持 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；origin pushurl DISABLED；push.default nothing

---

## 21. 最终自检

- [x] 自包含（不依赖任何旧版本或对话历史）
- [x] 首页 + 资源详情 + 文件夹详情推荐区；分类页明确暂缓（不修改 CategoryResourceView.vue）
- [x] 三类卡片、六种理由、文件夹摘要、关闭隐藏、异步状态、三类深链、验证规则、hydration、动作守卫、FIFO 队列、本地反馈、Electron 扩展、四语言、三轮清单、测试矩阵、回滚、验证命令全部内嵌
- [x] fingerprint 使用类型化 tuple + JSON.stringify（无歧义，字符串转义交给 JSON.stringify；`['a,s:b']` 与 `['a','b']` 不碰撞；NaN/Infinity/`'NaN'` 独立标记；对象键排序；canonicalization 异常 → JSON tuple 对象身份 fallback 防 watcher 循环；fingerprint 闭包私有、永不写入日志/DOM/toast/公开错误）（FP-ENC-01~06）
- [x] watcher 分支权威顺序: ① no-op → ② 受控 toggle-only 跳过（无论 pendingCount）→ ③ pendingCount>0 新 dirty revision → ④ scheduleAutoSave（SNAPSHOT-04~06）
- [x] deferred retry 唯一权威状态机: recDeferredDirty / recDeferredRevision / recDeferredAttempts / recDeferredExhaustedNotifiedRevision；dirty 与允许重试分离；finalize 受控循环执行第二次尝试；两次失败保留 dirty + 只提示一次；新 revision 重新获得额度；autoSave 覆盖当前 revision 才清理；finalize 显式 catch 无未处理 rejection；buildDeferredSnapshot 克隆异常按失败处理（DEFERRED-RETRY-01~07）
- [x] 分类页推荐继续暂缓；FIFO 克隆失败返回 false；localStorage 全失败语义；Coordinator 只执行一次；resolvedPath 不持久化
- [x] 唯一数量: 操作 51 / 唯一文件 47 / 新增测试 13 / 修改既有测试 1 / 测试相关 14
- [x] NUL 0、replacement 0、无 git 命令、日期为实际日期（2026-08-04）
- [x] 未修改项目代码

---

> **报告状态**: v11 最终版完成。
> **下一动作**: 等待 Codex 验收。验收通过后从 Round 1 开始实施。
