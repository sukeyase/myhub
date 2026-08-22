# 第 18 阶段设计报告 v6：本地 Tag 相似推荐引擎

- 任务文件：`deepseek-tasks/18-local-recommendation-engine.md`
- 报告路径：`deepseek-tasks/results/18-design-report.md`
- **版本：v6（修复 classifyEntity candidatePath 契约 + 性能预算重算 + 方案B统一文件数）**
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin` pushurl = `DISABLED`，`push.default = nothing`
- 真实数据库（只读核对）：SHA-256 `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA`；200704 bytes；LastWriteTimeUtc 2026-07-27T09:25:41.1778380Z
- 第 17 阶段已由 Codex 正式验收通过（122 files, 2464 passed, 1 skipped, 0 failed；Build 通过；35 项 tsc 历史诊断）
- 状态：本轮**只做源码审计与设计**，未修改任何项目文件。待 Codex 审批后实施。

---

## 〇、安全状态核对

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 |
| `remote.origin.pushurl` | `DISABLED` | 一致 |
| `push.default` | `nothing` | 一致 |
| 工作树 | 完整保留 | 完整 |
| 真实 DB 指纹 | 不变 | SHA-256 / Size(200704) / mtime 全一致 |

本轮未执行任何 git 写操作、npm 命令、测试运行、迁移、数据库写入。

---

## 一、真实代码审计

### 1.1 第 17 阶段接线（全部确认）

`electron/ipc/search-handlers.js`（203 行，`search-query` + `search-tag-reconcile`）、`electron/main.js` L351 注册、双 preload（`searchQuery` + `searchTagReconcile`）、`src/types/search.ts`（179 行，`SearchQuery` / `UnifiedSearchHit` / `SearchFacet` / `AvailStatus` / `BreadcrumbNode`）、`src/composables/useGlobalSearch.ts`、`src/utils/searchQueryRoute.ts`、`src/utils/searchResultActions.ts`（深链）、`src/utils/tagCanonical.ts`——**全部存在并接线**。

### 1.2 推荐引擎直接复用的既有模块

| 模块 | 位置 | 关键导出 |
|---|---|---|
| 规范身份 | `electron/database/resource-identity.js` | `canonicalResourceIdentity` / `identityToTableName` / `LEAF_IDENTITIES` / `CONTAINER_IDENTITIES` / `TABLE_LEGACY_DEFAULT_TYPE` |
| 表名白名单 | `electron/database/resource-table-map.js` | `RESOURCE_TABLES`（10 表 Set）/ `RESOURCE_TYPE_TO_TABLE` / `NON_RESOURCE_TABLE_NAMES` |
| 页面白名单 | `electron/database/category-ids.js` + `resource-folder-repository.js` L42-46 | `ALLOWED_PAGE_IDS` = `{games, software, images, single-image, videos, anime-series, novels, websites, audio, other}`（10 系统 pageId）；`SYSTEM_CATEGORY_SEED`（每个 pageId 的 `allowedResourceTypes`） |
| Tag 规范化 | `electron/utils/tag-normalization.js` | `canonicalizeTag` / `processTagsList` |
| sender 校验 | `electron/utils/validate-sender-frame.js` | `validateSenderFrame(event)` |
| 卷枚举 | `electron/services/storage-resolver.js` | `listStorageVolumes()` |
| 测试辅助 | `src/tests/helpers/temp-db.ts` | `createTempFileDatabase()`（磁盘 `.db` 文件）/ `createTempDatabase()`（`:memory:`） |

### 1.3 搜索的 pageId 赋值逻辑（决定 §二方案的关键源码）

`global-search-service.js` L133-136：
```js
let pageId = IDENTITY_TO_DEFAULT_PAGE_ID[identity] || 'other'
for (const pid of ALLOWED_PAGE_IDS) {
  const pt = pid.replace(/-/g, '_') + '_page'
  if (!tableExists(db, pt)) continue
  const rows = db.prepare(`SELECT resourceType FROM "${pt}" WHERE resourceId=?`).all(resourceId)
  for (const r of rows) {
    if (canonicalResourceIdentity(r.resourceType) === identity) { pageId = pid; break }
  }
}
```
这是**逐资源 N+1 查询**（每个资源遍历 10 张页面索引表）。推荐引擎**不得复制该模式**。

`IDENTITY_TO_DEFAULT_PAGE_ID` 映射（L10）：
```
games→games  software→software  manga→images  singleImage→single-image
video→videos  videoFolder→anime-series  novel→novels  website→websites
audio→audio  audioFolder→audio  other→other
```

`SYSTEM_CATEGORY_SEED`（`category-ids.js` L49-59）确认每个系统 pageId 的 `allowedResourceTypes` 与上述映射是 1:1 逆关系（唯 `audio` 页面允许 `audio` 和 `audioFolder` 两种身份，两者均回退到 `audio` pageId）。

**结论**：`IDENTITY_TO_DEFAULT_PAGE_ID` 是 canonical identity → 系统 pageId 的 1:1 映射（含 audioFolder→audio 的确定性收束）。搜索的页面索引遍历本质上是冗余确认，其 fallback 行为与直接使用 `IDENTITY_TO_DEFAULT_PAGE_ID` 等价。推荐引擎使用该映射，**不读页面索引表**，零 N+1。

### 1.4 TW-14 已修复

`tag-index-write-path.spec.ts` L257 明确 `__setDbFactory(() => new Database(dbPath2))` 切换旧库工厂，L264 finally 恢复。第 18 阶段无需补正。

---

## 二、实体模型与公开类型

### 2.1 内部候选实体

所有候选存入 `Map<entityKey, candidate>`。同一 `entityKey` 全局唯一——同一 `folderId` 全流程只存在一个条目。

```js
{
  kind: 'resource' | 'folder' | 'mediaGroup',
  entityKey: string,          // 'resource::<identity>::<id>' | 'folder::<id>' | 'group::<id>'
  pageId: string,             // ∈ ALLOWED_PAGE_IDS。资源用 IDENTITY_TO_DEFAULT_PAGE_ID；文件夹用 resource_folders.pageId；媒体组用 media_groups.pageId
  name: string,
  tags: string[],             // tagDisplay 数组（公开前保留）
  isFavorite: boolean,
  activityCount: number,      // 近 30 天活动数，capped 3
  createdAt: string | null,
  parentFolderId: string | null,
  availability: 'available' | 'missing' | 'drive-offline' | 'unknown',
  baseScore: number,          // 步骤6计算，不含typeDivPenalty
  finalScore: number,         // 步骤11计算，clamp(0,1)
  reasons: RecommendationReason[],
  // 身份字段（kind==='resource'时必填）
  resourceType: string | null,
  resourceId: string | null,
  folderId: string | null,    // kind==='folder'时必填
  groupId: string | null,     // kind==='mediaGroup'时必填
  // 命中摘要（组/折叠文件夹有值）
  matchedMembers?: Array<{ resourceType, resourceId, name, role }>,
  matchedTagCanonicals?: string[],
  matchedMemberSummary?: string,
  ancestors?: Array<{ folderId, name }>,
  reference?: ResourceReference,
  resourcePayload?: Record<string, unknown>,
  // === 内部字段（stripInternal 删除） ===
  _availRp: string | null,
  _availBinding: object | null,
  _members: Array<...>,
  _tagEntries: Array<{ tagCanonical, tagDisplay }>,
}
```

### 2.2 公开类型（`src/types/recommendation.ts`）

```ts
import type { AvailStatus, BreadcrumbNode } from './search'
import type { ResourceReference } from './resourceReference'

export type RecommendationKind = 'resource' | 'folder' | 'mediaGroup'

export type RecommendationReasonCode =
  | 'tag-overlap' | 'favorite' | 'recent-activity'
  | 'recently-added' | 'folder-collapse' | 'group-members'

export interface RecommendationReason {
  code: RecommendationReasonCode
  detail: string
  matchedTagCanonicals?: string[]
}

export interface RecommendationHit {
  kind: RecommendationKind
  entityKey: string
  pageId: string
  name: string
  tags: string[]
  score: number                        // 0..1
  reasons: RecommendationReason[]
  availability: AvailStatus
  resourceType?: string
  resourceId?: string
  reference?: ResourceReference
  resourcePayload?: Record<string, unknown>
  folderId?: string
  groupId?: string
  matchedMembers?: Array<{ resourceType: string; resourceId: string; name: string; role: string }>
  matchedTagCanonicals?: string[]
  matchedMemberSummary?: string
  parentFolderId?: string | null
  ancestors?: BreadcrumbNode[]
}

export type RecommendationContext =
  | { kind: 'resource'; resourceType: string; resourceId: string; pageId: string }
  | { kind: 'folder';    folderId: string; pageId: string }
  | { kind: 'mediaGroup'; groupId: string; pageId: string }
  | { kind: 'home' }

export interface RecommendationWeights {
  tag?: number       // [0, 1]
  favorite?: number  // [0, 1]
  activity?: number  // [0, 1]
  freshness?: number // [0, 1]
}

export interface RecommendationQuery {
  context: RecommendationContext
  limit?: number                       // 1–50，默认 10
  includeTags?: string[]               // ≤10
  anyTags?: string[]                   // ≤10
  excludeTags?: string[]               // ≤10
  weights?: RecommendationWeights
}

export interface RecommendationData {
  hits: RecommendationHit[]
  total: number
  disabled: boolean
  warnings: string[]
}

export type RecommendationResult =
  | { ok: true; data: RecommendationData }
  | { ok: false; code: string; message: string }
```

### 2.3 pageId 确定规则（零页面索引 N+1）

| 实体类别 | pageId 来源 |
|---|---|
| 独立资源 | `IDENTITY_TO_DEFAULT_PAGE_ID[canonicalIdentity]`，缺失 → `'other'`。不读页面索引表 |
| 资源文件夹 | `resource_folders.pageId` 列（已加载） |
| 媒体组 | `media_groups.pageId` 列（已加载） |

pageId 必须 ∈ `ALLOWED_PAGE_IDS`（10 系统 pageId——在身份验证阶段即确保）。`custom-*` 分类不作为内容类型使用。

**该映射与搜索 `collectEntities` 的系统 pageId 赋值结果等价**（论据：`SYSTEM_CATEGORY_SEED` 确认每个 system pageId 的 `allowedResourceTypes` 是 `IDENTITY_TO_DEFAULT_PAGE_ID` 的严格逆映射；搜索的页面索引遍历查到的第一个匹配也必然是该默认值）。回归测试断言两者结果一致。

---

## 三、推荐入口

四种 context（`resource` / `folder` / `mediaGroup` / `home`），共用 `recommend-query` IPC。

- **context 模式**：来源 Tag 集 = 该实体经 `resolveTagEntriesBatch` 读出的 canonical 集合（folder 读 entityKind='folder'；媒体组读 eligibleMembers 并集）。排除自身；媒体组上下文额外排除组内全部 allValidMembers。
- **home 模式**：来源 = 近期活动兴趣权重（§四.2），无单一实体。

输入安全：`resourceType` 过 `canonicalResourceIdentity`；`pageId` ∈ `ALLOWED_PAGE_IDS`；`resourceId`/`folderId`/`groupId` 非空 ≤256；表名/身份白名单派生。context 实体验证（步骤 3 事务内从收集数据验证）。

---

## 四、评分模型

### 4.1 权重

默认 `{ tag: 0.55, favorite: 0.20, activity: 0.15, freshness: 0.10 }`。每项 ∈ [0, 1]。全 0 → 回退默认 + warning。非数字/负数/NaN → `INVALID_INPUT`。

### 4.2 Tag 相似度（加权 Jaccard）

**context 模式（普通 Jaccard）**：
```
T_c = 来源实体 canonical tag 集
T_a = 候选 canonical tag 集
tagSim = |T_c ∩ T_a| / max(|T_c ∪ T_a|, 1)      // 0..1；|T_c|=0 时恒 0
```

**home 模式（兴趣加权 Jaccard）**：
```
1. 最近 N=10 条活动（occurredAt DESC，同资源多动作只留最新）。
   资源权重 w_r = 0.9^idx（idx=0 最新；收藏 +0.2，上限 1.0）。
   ∀ t ∈ tags(r)：W(t) += w_r。
2. U = { t : W(t) > 0 }
3. tagSim(a) = Σ_{t∈T_a∩U} W(t) / Σ_{t∈U} W(t)    // 0..1；U 空时恒 0
```

约束：`includeTags`/`anyTags`/`excludeTags` 是硬过滤（步骤 5），不参与评分。`resource_tags` 权威（0 行不回退 jsonData.tags）。计算用 tagCanonical，展示用 tagDisplay。

### 4.3 信号

| 信号 | 公式 | 范围 |
|---|---|---|
| `fav` | 资源 isFavorite?1:0；组=任一 eligibleMember 收藏?1:0；文件夹=0 | {0,1} |
| `act` | min(近30天活动数, 3)/3；组=eligibleMembers 合计 | 0..1 |
| `fresh` | 1−min(1, max(0, (now−createdAt)/365d))；缺 createdAt→0.5 | 0..1 |

### 4.4 内容类型多样性惩罚

- **内容类型** = `pageId`（10 系统 pageId）。资源用 `IDENTITY_TO_DEFAULT_PAGE_ID` 映射，文件夹用 `folder.pageId`，媒体组用 `group.pageId`。
- 计算：步骤 11，在过滤/评分后的全体候选集 `S_final`（Map.values()）上。
- `typeShare(p) = count(候选 pageId === p) / max(|S_final|, 1)`
- `typeDivPenalty = 0.05 × typeShare(entity.pageId)`
- 确定性：`S_final` 完全确定。

### 4.5 最终分数

```
baseScore  = (w_tag·tagSim + w_fav·fav + w_act·act + w_fresh·fresh) / Σw
finalScore = clamp(baseScore − typeDivPenalty, 0, 1)
```

### 4.6 排序键

```
1. availabilityRank ASC   — '0' = available, '1' = drive-offline
2. finalScore DESC         — 双精度
3. entityKey ASC           — localeCompare
```

`drive-offline` 整体排在 `available` 之后（第一级排序键），非仅同分后排。

---

## 五、分实体类型 Availability

### 5.1 判定来源

| 类别 | 判定来源 | 识别条件 |
|---|---|---|
| 独立资源 | AvailabilityResolver（异步 API） | `kind='resource'`，有 `resourcePath` + `storageBinding` |
| 物理文件夹 | AvailabilityResolver（异步 API） | `kind='folder'` 且 `physicalFolderPath` 有效非空串 |
| 逻辑文件夹 | 固定 `available` | `kind='folder'` 且无 `physicalFolderPath` |
| 折叠文件夹 | 命中成员聚合 | `kind='folder'`，步骤 10 折叠产生 |
| 媒体组 | eligibleMembers 聚合 | `kind='mediaGroup'` |

### 5.2 各实体规则

**独立资源**与**物理文件夹**：调用异步批量 Resolver。四态：`available` 保留；`missing` 排除；`drive-offline` 保留尾排；`unknown` 排除。

**逻辑文件夹**：不调 Resolver，直接赋值 `available`。

**折叠文件夹**：从命中成员聚合。任一 `available` → `available`；全 `drive-offline` → `drive-offline`。missing/unknown 成员已在步骤 8 排除。

**媒体组**：从 eligibleMembers 聚合。任一 `available` → `available`；全 `drive-offline` → `drive-offline`；eligibleMembers 为空 → 不产生组。

---

## 六、统一处理流水线（唯一权威）

```
===========================================================================
步骤 1  输入验证
        validateSenderFrame(event)
        context.kind / limit / weights / tags 类型与边界校验
===========================================================================

步骤 2  第一次 settings 检查（连接 #C1）
        #C1 = new Database(path)
        SELECT jsonData FROM settings WHERE id='main'
        JSON.parse → settings.recommendations?.enabled
        键缺失 → true
        #C1.close()
        enabled===false → {ok:true,data:{hits:[],total:0,disabled:true,warnings:[]}}
        #C1 仅访问 settings 表
===========================================================================

步骤 3  显式只读事务（连接 #C2）
        #C2 = new Database(path)
        db.transaction(() => {

          步骤 3a  全量候选收集（每表一次 SELECT，零 N+1）
                  (a) 十张资源表各一次：
                      SELECT id, jsonData FROM "<table>" WHERE json_valid=1
                      构建 Map<identity::resourceId, {row, parsed, table}>
                      跨表身份校验：canonicalResourceIdentity + identityToTableName
                      确定 pageId：IDENTITY_TO_DEFAULT_PAGE_ID[identity]
                      提取 resourcePath / storageBinding / isFavorite /
                        createdAt / parentFolderId
                  (b) resource_folders 一次：
                      SELECT id, pageId, resourceType, jsonData
                      FROM resource_folders
                      WHERE json_valid=1 AND pageId IN (ALLOWED_PAGE_IDS)
                  (c) media_groups 一次：
                      SELECT id, pageId, displayName, createdAt, updatedAt
                      FROM media_groups
                  (d) media_group_members 一次：
                      SELECT resourceType, resourceId, role, groupId, sortOrder
                      FROM media_group_members

          步骤 3b  批量 Tag 解析（一次 SQL）
                  resolveTagEntriesBatch(db, allEntityDescriptors)
                  → Map<entityKey, Array<{tagCanonical,tagDisplay}>>

          步骤 3c  批量活动读取（一次 SQL）
                  SELECT resourceId, resourceType, action, occurredAt
                  FROM resource_activity WHERE occurredAt >= <30天前>
                  ORDER BY occurredAt DESC

          步骤 3d  构建文件夹子树索引
                  parentFolderId → [childFolder] 映射（同 pageId 内）
                  循环保护：seen + MAX_DEPTH 64 + pageId boundary

          步骤 3e  媒体组成员身份验证（从步骤 3a Map 完成，零额外 SQL）
                  对每个成员：declIdent=canonicalResourceIdentity →
                  查找 Map → actualIdent===declIdent && identityToTableName===实际表
                  → 通过则进入 allValidMembers

          步骤 3f  context 实体存在性验证（从步骤 3a 收集数据验证）
                  非 home 模式：在 Map/folders/groups 中确认实体存在且身份一致
                  → 失败则 CONTEXT_NOT_FOUND / CONTEXT_TYPE_MISMATCH

          步骤 3g  构建 home 兴趣集（仅 home 模式）
                  从步骤 3c 计算 §四.2 的 W(t)

        })()  -- 事务提交，#C2 关闭
===========================================================================

步骤 4  #C2 已关闭。以下全部纯内存同步计算，零 DB 访问

步骤 5  硬 Tag 条件过滤（仅对原子候选：独立资源 + 独立文件夹）
        excludeTags 剔除 → includeTags AND → anyTags OR
===========================================================================

步骤 6  对步骤 5 过滤后的原子候选计算 baseScore
        - tagSim 按 §四.2 公式
        - fav / act / fresh 信号
        - baseScore = 加权分（不含 typeDivPenalty）
===========================================================================

步骤 7  Availability 异步批量解析（#C2 已关闭，零 DB 连接）
        - 收集 独立资源 + 物理文件夹（不设 CAP，全量参与）
        - 逻辑文件夹 / 媒体组不参与
        - 单次 listVolumes()
        - 调用 createAsyncAvailabilityResolver 的 resolveAvailabilityBatchAsync()
        - 有界并发 32，fs.promises.access 异步替代 existsSync
        - 单项失败隔离为 unknown
        - 不弹窗 / 不重绑定 / 不写库
        - 详见 §七
===========================================================================

步骤 8  硬 Availability 过滤
        missing → 移除；unknown → 移除；drive-offline → 保留
        逻辑文件夹不参与此过滤
===========================================================================

步骤 9  媒体组聚合
        eligibleMembers = allValidMembers 中 availability∈{available,drive-offline}
          且通过 Tag 硬过滤的成员
        missing/unknown/错误绑定/不可靠身份成员 → 不在 eligibleMembers
        - eligibleMembers 为空 → 不产生组
        - 组 Tag 并集 = eligibleMembers tagEntries canonical 去重
        - 组 tagSim / fav / act / fresh / baseScore / availability
        - matchedMembers ≤ 10，sortOrder 排序
        - 组 allValidMembers 全部进 groupedResIds
===========================================================================

步骤 10 文件夹折叠
        只使用步骤 8 存活 + 不在 groupedResIds 中的资源
        同一 folderId 的独立候选 + 折叠候选 → Map 升级/合并为单条
        详见 §九
===========================================================================

步骤 11 内容类型多样性（pageId）
        typeShare = count(pageId) / max(|S_final|, 1)
        typeDivPenalty = 0.05 × typeShare
        finalScore = clamp(baseScore − typeDivPenalty, 0, 1)
===========================================================================

步骤 12 确定性排序
        availabilityRank ASC → finalScore DESC → entityKey ASC
===========================================================================

步骤 13 截断到 limit
===========================================================================

步骤 14 第二次 settings 检查（连接 #C3）
        #C3 = new Database(path)
        SELECT jsonData FROM settings WHERE id='main'
        JSON.parse → enabled
        #C3.close()
        enabled===false → 丢弃结果，返回 disabled
        #C3 仅访问 settings 表
===========================================================================

步骤 15 stripInternal → 公开 RecommendationResult
===========================================================================
```

### 6.1 连接所有权

| 连接 | 步骤 | 访问的表 | 访问次数 |
|---|---|---|---|
| #C1 | 2 | settings | 1 |
| #C2 | 3 | 10 资源表 + resource_folders + media_groups + media_group_members + resource_tags + resource_activity + sqlite_master | ≤ 18 |
| #C3 | 14 | settings | 1 |

- 全部 `new Database(path)` → try/finally `db.close()`
- #C2 使用 `db.transaction(fn)()` DEFERRED 只读事务，事务内禁止 await
- 三次连接独立，通过测试注入指向同一数据库文件路径
- 测试用 `createTempFileDatabase()` 生成单个 `.db` 文件；单连接纯函数/事务测试可用 `:memory:`

### 6.2 SQL 执行次数预算（方案 B：不读页面索引表）

| 查询 | 次数 | 说明 |
|---|---|---|
| #C1 settings | 1 | 固定 |
| 10 资源表全表 | 10 | 固定（每表 1 次 `SELECT ... WHERE json_valid=1`） |
| resource_folders | 1 | 固定 |
| media_groups | 1 | 固定 |
| media_group_members | 1 | 固定 |
| resource_tags（批量） | 1 | 固定（一次全量 `SELECT`） |
| resource_activity | 1 | 固定 |
| sqlite_master（tableExists） | 0–3 | resource_tags / media_groups / resource_activity 的容错检查 |
| #C3 settings | 1 | 固定 |
| **合计** | **≤ 20** | 不随资源数/Tag数/组数线性增长 |

页面索引表读取：**0 次**（使用 `IDENTITY_TO_DEFAULT_PAGE_ID` 确定性映射，见 §二.3）。

---

## 七、异步批量 Availability（解决主进程阻塞）

### 7.1 问题

`availability-resolver.js` 的 `resolveOne` 使用 `fs.existsSync`——同步磁盘 I/O。搜索在少量结果上调用可接受，但推荐全量候选（可达 10 万）在主进程同步循环调用 `existsSync` 会长时间阻塞事件循环。

### 7.2 方案：共享 classifyEntity + 异步批量 API + 同步 API 共存

**修改** `electron/services/availability-resolver.js`：

**（A）共享判定函数 `classifyEntity`**

提取纯同步逻辑，不含 `existsSync`/`fs.access`。返回两种形状之一：

```js
// 终态——不需要文件系统检查
{ status: 'available' | 'missing' | 'drive-offline' | 'unknown' }

// 需要文件系统检查——candidatePath 由 classifyEntity 一次性构造
{ status: 'needs_fs_check', candidatePath: string }
```

`classifyEntity(entity, volumes, volumeOk, pathApi)` 的完整判定链：

```
1. HTTP/HTTPS → { status: 'available' }。不执行 fs。

2. resourcePath/physicalFolderPath 空或非字符串 → { status: 'unknown' }。

3. volumeOk === false（卷枚举失败）→ { status: 'unknown' }。

4. 无 StorageBinding 或 binding.stableId 为假：
   a. 从原始 resourcePath 解析盘符根（pathApi.parse(rp).root.toUpperCase()）
   b. 在 volumes 中匹配该盘符根（检查 driveLetters 是否包含该根）
   c. 匹配到且为固定盘（isFixedDrive）：
      → { status: 'needs_fs_check', candidatePath: 原始 resourcePath }
      ↑ 关键：candidatePath 是原始 resourcePath，不是二次构造的路径
   d. 否则 → { status: 'unknown' }

5. 有 StorageBinding：
   a. binding.version !== 1 → { status: 'unknown' }
   b. binding.relativePath 缺失且非空串 → { status: 'unknown' }
   c. 按 stableId 匹配卷 → 无匹配 → { status: 'drive-offline' }
   d. identityReliable === false → { status: 'unknown' }
   e. identitySource === 'volume-serial' 且匹配卷 > 1 → { status: 'unknown' }
   f. 选 isReady && driveLetters.length>0 的卷 → 无 → { status: 'drive-offline' }
   g. validateRelativePath(relativePath) 失败 → { status: 'unknown' }
   h. 构造 normalized = pathApi.normalize(pathApi.resolve(currentDrive+'\\', relativePath))
   i. normalized 的根 ∈ readyVol.driveLetters → 否 → { status: 'unknown' }
   j. 全部通过 → { status: 'needs_fs_check', candidatePath: normalized }
```

**（B）同步 API——保留不变**

`resolveOne(entity, volumes, volumeOk)`：
```
result = classifyEntity(entity, volumes, volumeOk, pathApi)
if (result.status !== 'needs_fs_check') return result.status
fsApi.existsSync(result.candidatePath) → true='available', false='missing'
异常 → 'unknown'
```
与既有代码行为完全一致。搜索调用路径不变。

**（C）异步 API——新增**

```js
function createAsyncAvailabilityResolver({
  listVolumes,
  pathApi = path.win32,
  fsPromisesApi = fs.promises,
  concurrency = 32,
}) {
  async function resolveOneAsync(entity, volumes, volumeOk) {
    try {
      const result = classifyEntity(entity, volumes, volumeOk, pathApi)
      if (result.status !== 'needs_fs_check') return result.status

      // candidatePath 已由 classifyEntity 一次性产生——不在此重新构造
      await fsPromisesApi.access(result.candidatePath, fs.constants?.F_OK || 0)
      return 'available'
    } catch (err) {
      if (err && err.code === 'ENOENT') return 'missing'
      return 'unknown'   // EACCES/EPERM/其他 → 单项隔离
    }
  }

  async function resolveAvailabilityBatchAsync(entities) {
    if (!Array.isArray(entities) || entities.length === 0) return new Map()

    let volumes = []
    let volumeOk = true
    try {
      const result = await listVolumes()
      if (result && result.success && Array.isArray(result.data)) volumes = result.data
      else volumeOk = false
    } catch (_) { volumeOk = false }

    const statusMap = new Map()
    for (let i = 0; i < entities.length; i += concurrency) {
      const chunk = entities.slice(i, i + concurrency)
      const results = await Promise.all(
        chunk.map((entity, ci) =>
          resolveOneAsync(entity, volumes, volumeOk).then(s => ({ idx: i + ci, status: s }))
        )
      )
      for (const { idx, status } of results) statusMap.set(idx, status)
    }
    return statusMap
  }

  return { resolveAvailabilityBatchAsync, resolveOneAsync }
}
```

**关键保障**：
- 有界并发 32（`for` + `slice` + `Promise.all` 逐批 await）
- 异步分支**不重新根据 binding 构造路径**——`candidatePath` 由共享 `classifyEntity` 一次性产生
- 单项 `fs.promises.access` 失败 → 隔离为 `unknown`（不导致整批失败）
- 无 binding 固定盘资源传给 fs 检查的是**原始 resourcePath**（`classifyEntity` 步骤 4c）
- 不弹 InsertDriveDialog / 不重绑定 / 不写库
- 整批 1 次 `listVolumes()`
- 同步 API 全部既有行为不变（`classifyEntity` 提取判定逻辑，同步 `resolveOne` 仅把最后一步从内联 `existsSync` 改为调 classifyEntity 后 `existsSync(result.candidatePath)`）
- 不新增 npm 依赖

### 7.3 性能验收要求

| 要求 | 验证方式 |
|---|---|
| 异步阶段不阻塞事件循环 | 测试中 `setInterval` heartbeat 在 availability 期间持续触发（mock fs 延迟 + 真实计时器） |
| 最大并发 ≤ 32 | Spy `fs.promises.access` 的并发调用数 |
| listVolumes 恰好 1 次 | Spy 计数 |
| #C1/#C2 在 availability 前已关闭 | Spy `db.close` 调用时序 |
| 单项失败隔离 | 构造 EACCES/ENOENT → 单项 `unknown`，其余不受影响 |
| 同步 API 既有行为不变 | 既有 availability 相关 spec 全部**回归运行**（不修改 spec 文件内容，仅验证 classifyEntity 提取后同步判定逐条一致） |

---

## 八、媒体组聚合（详细规则）

### 8.1 成员分类

```
allValidMembers（步骤 3e 产出）：
  条件：declIdent=canonicalResourceIdentity → 读真实行 →
        actualIdent===declIdent && identityToTableName===实际表
  排除：伪造身份、孤儿、身份不匹配（含 audio/audioFolder 共表伪造）
  仅表示数据库身份真实

eligibleMembers（步骤 9 确定）：
  allValidMembers 中同时满足：
    (a) availability ∈ {'available', 'drive-offline'}
    (b) 通过 Tag 硬过滤（步骤 5 的 include/exclude/anyTags 条件）
```

### 8.2 排除成员的严格约束

| 成员状态 | 贡献 Tag | 贡献 fav/act/fresh | 进 matchedMembers | 生成理由 | 促成命中 |
|---|---|---|---|---|---|
| missing | ❌ | ❌ | ❌ | ❌ | ❌ |
| unknown（不可解析/错误绑定/不可靠） | ❌ | ❌ | ❌ | ❌ | ❌ |
| 未通过 Tag 硬过滤 | ❌ | ❌ | ❌ | ❌ | ❌ |
| eligibleMember | ✅ | ✅ | ✅ | ✅ | ✅ |

**额外约束**：unknown 成员即使拥有唯一匹配 Tag，组也不得因此命中。available 无关成员 + unknown 相关成员 → 组不得推荐。

### 8.3 聚合计算

- `eligibleMembers.length === 0` → 不产生组候选
- **组 Tag 并集** = eligibleMembers 的 tagEntries canonical 去重
- **组 tagSim** = 按组并集 Tag 作为 T_a 计算
- **组 fav** = 任一 eligibleMember.isFavorite ? 1 : 0
- **组 act** = eligibleMembers 活动数合计
- **组 fresh** = 组自身 `media_groups.createdAt`
- **组 baseScore** = 同上加权公式
- **组 availability** = 任一 eligibleMember available → available；全 drive-offline → drive-offline
- **组 matchedMembers** = eligibleMembers 中 tagSim>0 的成员（≤10，sortOrder）
- **组 reasons** = `[{code:'group-members', matchedTagCanonicals:[交集], detail:'...'}]`
- **去重**：组 allValidMembers 全部 entityKey 进 groupedResIds

---

## 九、文件夹折叠（详细规则）

### 9.1 Map 候选容器

所有候选使用 `Map<entityKey, candidate>`。同一 `folder::<folderId>` 全流程只存在一个条目：
- 独立文件夹候选在步骤 3 后以 `folder::<folderId>` 插入 Map
- 折叠成功 → **原地升级**该条目（kind 保持 `'folder'`，覆盖 baseScore/availability/reasons/matchedMembers），不新增第二条
- 如果独立文件夹因自身 Tag 硬过滤未进入候选，但成员满足折叠条件 → 创建折叠候选插入 Map
- 命中资源从 Map 删除（被抑制）
- `total` / `typeShare` / 排序 / 截断 全部在 Map.values() 上去重后计算

### 9.2 折叠算法

```
自底向上（最深优先）处理每个文件夹 F：

  S(F) = { 步骤 8 后存活的独立资源 r : r.parentFolderId === F.id
           且 r 不在 groupedResIds 中 }
  hits = { r ∈ S(F) : r.tagSim > 0 }

  折叠条件（全部满足）：
    (a) hits.length ≥ 2
    (b) hits.length / max(|S(F)|, 1) ≥ 0.5
    (c) avg(hits 的 baseScore) ≥ 0.3

  满足 → 折叠：
    (1) F 自身 tagSim ← entityKind='folder' 的 resource_tags 条目，按 §四.2 计算
    (2) F.baseScore = 0.4 × scoreFromOwnTag(F) + 0.6 × avg(hits.baseScore)
    (3) F.availability = member avails 聚合（§五）
    (4) F.matchedMemberSummary = 前 3 个 hits 成员名 + "等N个"
    (5) F.matchedTagCanonicals = F 自身 canonical ∩ T_c
    (6) F.reasons = [{code:'folder-collapse', matchedTagCanonicals:[...], detail:'...'}]
    (7) hits 资源全部从 Map 移除
    (8) F 条目原地升级/插入 Map（key = folder::<F.id>）
    (9) S(F) − hits 的未命中成员保持独立候选

  多层嵌套：子层折叠后 hits 从 Map 移除。父层 S(F_parent) 不再含这些资源。
    父层仍需 ≥2 个独立命中资源。循环/孤儿/跨 pageId 由 seen+pageId boundary 隔离。
```

### 9.3 阈值常量

| 常量 | 值 |
|---|---|
| `MIN_HIT_MEMBERS` | 2 |
| `HIT_RATIO_THRESHOLD` | 0.5 |
| `SCORE_THRESHOLD` | 0.3 |
| `FOLDER_SELF_WEIGHT` | 0.4 |
| `MEMBER_AVG_WEIGHT` | 0.6 |

---

## 十、批量 Tag 解析

### 10.1 新增共享模块

**新增** `electron/utils/tag-batch-resolver.js`：

```js
/**
 * @param {Database} db
 * @param {Array<{entityKind, resourceType, resourceId, rawTags?}>} entities
 * @returns {Map<string, Array<{tagCanonical, tagDisplay}>>}
 *         键 = '<entityKind>::<resourceType>::<resourceId>'
 */
function resolveTagEntriesBatch(db, entities) {
  // 1. tableExists('resource_tags') → 是：
  //    SELECT entityKind, resourceType, resourceId, tagCanonical, tagDisplay
  //    FROM resource_tags  （一次 SQL 全量加载）
  //    → 内存按 '<entityKind>::<resourceType>::<resourceId>' 分组到 Map
  //
  // 2. entities 中每条：Map 有 → 直接使用（权威）；
  //    Map 无（表存在但 0 行）→ entries = []（不回退 rawTags）
  //
  // 3. 表不存在 → 兼容回退：
  //    逐条 canonicalizeTag(entity.rawTags)
  //    （规则：typeof!=='string'跳过、控制字符跳过、超长跳过、NFC、全角→半角、ASCII小写）
}
```

### 10.2 搜索适配

**修改** `electron/services/global-search-service.js`：
- 内部 `resolveTagEntries` 逐实体调用替换为 `resolveTagEntriesBatch` 单次调用
- 搜索行为语义不变（resource_tags 权威、0 行不回退、兼容回退规则完全一致）
- 第 17 阶段全部搜索 spec 回归通过即证明无功能变化

### 10.3 推荐引擎使用

步骤 3b 直接 `require('../utils/tag-batch-resolver')`，一次调用得到全部 Tag。

### 10.4 媒体组成员验证

步骤 3a 已将全部资源行加载到 `Map<identity::resourceId, {row, parsed}>`。步骤 3e 从此 Map 查找——**零额外 SQL**。

---

## 十一、全局开关与隐私

### 11.1 存储与读取

- 存储：`settings` 表（id='main'）jsonData 内 `settings.recommendations.enabled`
- 键缺失 → `enabled: true`
- 读取：`SELECT jsonData FROM settings WHERE id='main'` → JSON.parse
- 不受资源表白名单影响（`NON_RESOURCE_TABLE_NAMES` 包含 `'settings'`）

### 11.2 关闭后行为

| 要求 | 设计 |
|---|---|
| 开关检查 | 连接 #C1（步骤 2），**仅**查询 settings 表，立即 close |
| 不读候选 | 步骤 2 返回 disabled 后，步骤 3-13 全部跳过 |
| 不评分 | 步骤 6/10/11 不在执行路径 |
| 不调 listVolumes | 步骤 7 不在执行路径 |
| 不写缓存 | 无缓存 |
| 不返回旧结果 | 无缓存 |
| 计算期间被关闭 | 步骤 14（#C3）二次校验 → 丢弃结果，返回 disabled |
| #C3 的访问 | 仅 settings 表 |
| UI 不显示推荐区 | `disabled: true` + `warnings: ['RECOMMENDATIONS_DISABLED']` |

测试断言：关闭后 `db.prepare` 调用 = 1 次（settings）；资源表/文件夹表/媒体组表/Tag 表/活动表 prepare = 0；`listVolumes()` = 0。

### 11.3 隐私文案

i18n key 契约（第 19 阶段使用）：`recommendations.privacyNotice` / `recommendations.disabledNotice` / `recommendations.enableHint`。

---

## 十二、缓存：零缓存

不做任何缓存。所有变更天然反映在下次请求。

---

## 十三、并发、事务与连接

| 场景 | 设计 |
|---|---|
| 连接 | #C1 / #C2 / #C3 独立 `new Database` → try/finally `db.close()` |
| 读事务 | #C2 `db.transaction(fn)()` DEFERRED 只读事务，保证快照一致性 |
| 异步边界 | 事务内禁止 await。listVolumes + 异步 availability 在 #C2 close 后执行 |
| 并发请求 | 独立连接+独立快照 |
| 脱敏 | 全部异常折叠 `DATABASE_ERROR` |
| 测试 | `TEST_DB_NOT_CONFIGURED` |

---

## 十四、IPC、preload 与类型契约

- 1 个新增 IPC：`recommend-query`（senderFrame 必校验）
- 双 preload 各 +1：`recommendQuery: (input) => ipcRenderer.invoke('recommend-query', input)`
- `src/types/recommendation.ts` — 全部公开类型（§二.2 完整定义）
- `src/global.d.ts` — 类型导入 + API 签名

---

## 十五、公开错误码

`INVALID_INPUT` / `UNAUTHORIZED` / `CONTEXT_NOT_FOUND` / `CONTEXT_TYPE_MISMATCH` / `DATABASE_BUSY` / `DATABASE_ERROR`。`RECOMMENDATIONS_DISABLED` 非错误码（`ok: true` + `disabled: true`）。

---

## 十六、数据库与迁移

不需要 Migration 008。全部现存表覆盖所需数据。`user_version` 保持 7。

---

## 十七、性能预算

### 17.1 SQL 执行次数

| 查询 | 次数 | 随实体数增长？ |
|---|---|---|
| #C1 settings | 1 | 否 |
| 10 资源表 | 10 | 否 |
| resource_folders | 1 | 否 |
| media_groups | 1 | 否 |
| media_group_members | 1 | 否 |
| resource_tags（批量） | 1 | 否 |
| resource_activity | 1 | 否 |
| sqlite_master（容错） | ≤ 3 | 否 |
| #C3 settings | 1 | 否 |
| 页面索引表 | 0 | — |
| **合计** | **≤ 20** | **否** |

性能测试统计的是 `.all()` / `.get()` 执行次数（非 `db.prepare` 次数），断言 ≤ 20 且不随实体数增长。

### 17.2 异步 Availability

- 不设 CAP——全量参与解析
- listVolumes()：恰好 1 次
- 有界并发：32
- 单项失败隔离为 `unknown`——不中断整批

### 17.3 延迟预算（分层，宽松）

理论下限（并发 32、每项 mock 1ms）：
- 1 万：`ceil(10000/32) × 1ms = 313ms`
- 5 万：`ceil(50000/32) × 1ms = 1563ms`
- 10 万：`ceil(100000/32) × 1ms = 3125ms`

加上 listVolumes（mock 100ms）+ 纯内存计算（候选评分/折叠/排序，10 万约 500ms）：

| 规模 | 延迟预算 | 说明 |
|---|---|---|
| 1 万资源 | < 1000ms | 预算 ≈ 313+100+200 = 613ms 理论下限 + 余量 |
| 5 万资源 | < 3000ms | 预算 ≈ 1563+100+350 = 2013ms 理论下限 + 余量 |
| 10 万资源 | < 6000ms | 预算 ≈ 3125+100+500 = 3725ms 理论下限 + 余量 |

注：
- CI/Windows 调度存在波动——大规模墙钟时间使用宽松阈值，避免机器差异导致假失败
- 正确性、事件循环响应性（heartbeat 持续触发）和并发上限（≤32）是**硬断言**
- 延迟预算为设计估算，需实施实测后确认

### 17.4 内存预算

**Tag Map 结构**：
```
Map<entityKey, Array<{tagCanonical: string, tagDisplay: string}>>
```

- 仅保留有候选实体对应的 Tag 条目（`resource_tags` 全量加载后内存过滤，孤儿行丢弃）
- 同一 canonical Tag 在 Map 的每个 entry 中只存一份 `{tagCanonical, tagDisplay}` 对象
- 候选实体数量 = 资源数 + 文件夹数 ≤ 11 万

**内存估算（上限）**：
| 组分 | 估算 |
|---|---|
| 候选实体对象（11 万 × 约 500B） | ≈ 55 MB |
| Tag Map（50 万条目 × 约 150B 含 key+array+两 string） | ≈ 75 MB |
| 文件夹树索引 + 活动 Map + 组数据 | ≈ 20 MB |
| **合计** | **≤ 200 MB** |

预算宽松。性能测试使用 `process.memoryUsage().heapUsed` 前后差值测量（10 万资源 + 50 万 Tag 行规模）。标注：该预算为设计估算，需要实施实测后确认，不得未经实测宣称。

### 17.5 事件循环心跳

异步 availability 阶段使用 `setInterval` / `setTimeout` 验证事件循环未被阻塞（mock fs 延迟下 heartbeat 持续触发）。

---

## 十八、测试矩阵

### 新增测试文件（11 个 spec）

| # | 文件 | 核心覆盖 | ≈用例 |
|---|---|---|---|
| 1 | `tag-batch-resolver.spec.ts` | 批量与逐条等价（表存在/不存在/0行）；规则一致（entityKind区分/非字符串跳过/权威vs回退）；SQL执行次数=1 vs N | 16 |
| 2 | `recommendation-scoring.spec.ts` | 加权Jaccard（context/home）；weights默认/边界/全0回退/非法；无Tag降级；排除自身；三级完整排序键（availRank→score→entityKey）；fav/act/fresh；include/exclude/any硬过滤不评分；resource_tags 0行不回退；typeDivPenalty基于pageId非RecommendationKind；finalScore∈[0,1]；drive-offline整体尾排 | 42 |
| 3 | `recommendation-media-group.spec.ts` | 组Tag并集去重；同组单结果；伪造成员/孤儿/身份不匹配不进allValidMembers；audio/audioFolder共表隔离；eligibleMembers仅available+drive-offline；missing/unknown成员Tag不贡献fav/act/不促成命中；全eligibleMembers=empty不产生组；unknown成员Tag唯一匹配但组不命中；available无关+unknown相关→组不推荐；matchedMembers≤10；成员验证从内存Map零SQL；聚合矩阵≥12组合 | 42 |
| 4 | `recommendation-folder-collapse.spec.ts` | 阈值边界；未达阈值保留独立；多层嵌套最深优先；0.4/0.6权重；摘要+reasons；循环/孤儿/跨pageId；被Tag/availability排除的资源不促成折叠；折叠使用已计算baseScore；逻辑文件夹仍可推荐；同一folderId独立+折叠只返回一条（Map去重） | 36 |
| 5 | `recommendation-availability-entity-types.spec.ts` | 独立资源四态；物理文件夹四态；逻辑文件夹固定available不调resolver；折叠文件夹聚合；媒体组聚合；missing/unknown/错误绑定排除；HTTP available；无CAP全量解析（候选>2000时第2001个available不被截断；2000个drive-offline不截断第2001个available）；**同步/异步等价矩阵（HTTP、空路径、无binding固定盘存在/不存在、有binding在线存在/缺失、drive-offline、错误版本、不可靠身份、relativePath穿越、volume-serial重复、EACCES/EPERM、卷枚举失败——重点锁定无binding固定盘candidatePath=原始resourcePath）；同步classifyEntity提取后既有availability spec全部回归** | 52 |
| 6 | `recommendation-settings-toggle.spec.ts` | 默认开启；关闭后disabled(ok:true)；关闭后仅1次settings prepare+0资源表/文件夹/媒体组/Tag/活动prepare+0 listVolumes；两次校验（关→开恢复；开→计算中关→丢弃）；settings键缺失→开启；三连接指向同一createTempFileDatabase() | 18 |
| 7 | `recommendation-concurrency-and-snapshot.spec.ts` | 并发独立连接；晚到不污染；#C2事务内外部写入→事务内不受影响（快照隔离）；DB close在await前（spy时序）；异常脱敏；TEST_DB_NOT_CONFIGURED；**db-safety测试包含在内（不单独成文件）** | 20 |
| 8 | `recommendation-diversity-bucket.spec.ts` | diversityBucket=pageId非RecommendationKind；高分全games+低分videos/audio→确定性影响；文件夹按folder.pageId、媒体组按group.pageId入bucket；folder/mediaGroup不被误认为新类型；**pageId映射与IDENTITY_TO_DEFAULT_PAGE_ID/SYSTEM_CATEGORY_SEED一致** | 14 |
| 9 | `recommendation-ipc.spec.ts` | senderFrame全校验；四种context验证；非法limit/weights/tags；CONTEXT_NOT_FOUND/CONTEXT_TYPE_MISMATCH；结果上限≤limit；SQL注入→INVALID_INPUT；脱敏 | 20 |
| 10 | `recommendation-preload-contract.spec.ts` | 双preload expose+通道名确认 | 6 |
| 11 | `recommendation-performance.spec.ts` | 1万/5万/10万规模；SQL执行次数(.all/.get)≤20固定不随N增长；Tag批零N+1(spy)；listVolumes恰好1次；**事件循环heartbeat在availability期间持续触发**；**并发上限≤32**；**fs.access异常隔离**；分层延迟预算；process.memoryUsage().heapUsed前后差值≤估算预算；:memory:构造 | 14 |

### 修改既有文件（+2 例 + 回归运行）

| 文件 | 修改内容 |
|---|---|
| `src/tests/preload-contract.spec.ts` | +2（双 preload recommendQuery 通道名断言） |
| `src/tests/global-search-service.spec.ts` | 回归运行（批量 Tag 替换后全量通过） |
| `src/tests/global-search-facet.spec.ts` | 回归运行 |
| `src/tests/global-search-category-media-group.spec.ts` | 回归运行 |
| `src/tests/global-search-contract-complete.spec.ts` | 回归运行 |
| `src/tests/global-search-availability.spec.ts` | 回归运行 |
| `src/tests/global-search-public-pipeline.spec.ts` | 回归运行 |
| 既有 availability 相关 spec（storage-binding-service、availability-resolver 等） | 回归运行（同步 `createAvailabilityResolver` 行为不变——classifyEntity 提取后全部既有 spec 通过） |

同步兼容和同步/异步等价测试全部放入新建的 `recommendation-availability-entity-types.spec.ts`（用例数从 36 → 52），不修改任何既有 availability spec。

### 文件数与用例合计核对

| 类别 | 数量 |
|---|---|
| 新增生产/类型文件 | 4 |
| 新增测试文件 | 11 |
| 新增文件合计 | 15 |
| 修改文件（含 availability-resolver.js） | 7 |
| 新增测试用例 ≈ 合计 | 280 |
| 修改文件新增用例 | 2（preload-contract） |
| 回归运行（不修改内容） | 5 搜索 spec + availability 既有 spec |

---

## 十九、文件清单

### 新增文件（15 个）

| # | 文件 | 类别 |
|---|---|---|
| 1 | `electron/utils/tag-batch-resolver.js` | 生产 |
| 2 | `electron/services/recommendation-service.js` | 生产 |
| 3 | `electron/ipc/recommendation-handlers.js` | 生产 |
| 4 | `src/types/recommendation.ts` | 类型 |
| 5 | `src/tests/tag-batch-resolver.spec.ts` | 测试 |
| 6 | `src/tests/recommendation-scoring.spec.ts` | 测试 |
| 7 | `src/tests/recommendation-media-group.spec.ts` | 测试 |
| 8 | `src/tests/recommendation-folder-collapse.spec.ts` | 测试 |
| 9 | `src/tests/recommendation-availability-entity-types.spec.ts` | 测试 |
| 10 | `src/tests/recommendation-settings-toggle.spec.ts` | 测试 |
| 11 | `src/tests/recommendation-concurrency-and-snapshot.spec.ts` | 测试 |
| 12 | `src/tests/recommendation-diversity-bucket.spec.ts` | 测试 |
| 13 | `src/tests/recommendation-ipc.spec.ts` | 测试 |
| 14 | `src/tests/recommendation-preload-contract.spec.ts` | 测试 |
| 15 | `src/tests/recommendation-performance.spec.ts` | 测试 |

### 修改文件（7 个）

| # | 文件 | 修改内容 |
|---|---|---|
| 1 | `electron/services/availability-resolver.js` | 提取共享 `classifyEntity`；新增 `createAsyncAvailabilityResolver`（有界并发 32、`fs.promises.access`）；保留同步 API 不变 |
| 2 | `electron/services/global-search-service.js` | 内部 `resolveTagEntries` → `resolveTagEntriesBatch`；公开导出兼容 |
| 3 | `electron/main.js` | +`require` + `recommendationHandlers.registerRecommendationIpcHandlers(ipcMain)` |
| 4 | `electron/preload.js` | +1 `recommendQuery` |
| 5 | `public/preload.js` | +1 `recommendQuery` |
| 6 | `src/global.d.ts` | +类型导入 + API 签名 |
| 7 | `src/tests/preload-contract.spec.ts` | +2 用例 |

### 不修改

`package.json`/`package-lock.json`/`node_modules`；`SaveData/database.db`；`storage-resolver.js`（直接复用 `listStorageVolumes`）；`media-group-repository.js`；`resource-folder-repository.js`；`resource-activity.js`；`favorites-repository.js`；`sqlite.js`；`search-handlers.js`；`settings-handlers.js`；`validate-sender-frame.js`；任何 Vue 组件 / i18n 文件。

### 合计

| 指标 | 数量 |
|---|---|
| 新增文件 | 15（4 生产/类型 + 11 测试） |
| 修改文件 | 7 |
| 总实施触及 | 22 |
| 回归验证（不修改） | 5 搜索 spec + availability 既有 spec |

回滚 = 删除 15 个新增文件 + 还原 7 个修改文件的 diff。

---

## 二十、分 Round 实施计划

### Round 1：批量 Tag + 异步 Availability + 推荐引擎核心
- **新增**：`tag-batch-resolver.js`、`recommendation-service.js`
- **修改**：`global-search-service.js`、`availability-resolver.js`
- **测试**：`tag-batch-resolver.spec.ts`、`recommendation-scoring.spec.ts`、`recommendation-media-group.spec.ts`、`recommendation-folder-collapse.spec.ts`、`recommendation-availability-entity-types.spec.ts`、`recommendation-diversity-bucket.spec.ts`、`recommendation-concurrency-and-snapshot.spec.ts`
- **回归**：5 搜索 spec + availability 既有 spec
- **完成标准**：7 新 spec 全部通过；全量测试 ≥ 2464 pass
- **不涉及**：IPC / preload / main.js / global.d.ts

### Round 2：IPC 接线 + 类型 + 开关
- **新增**：`recommendation-handlers.js`、`src/types/recommendation.ts`
- **修改**：`main.js`、`preload.js`×2、`global.d.ts`、`preload-contract.spec.ts`
- **测试**：`recommendation-ipc.spec.ts`、`recommendation-settings-toggle.spec.ts`、`recommendation-preload-contract.spec.ts`
- **完成标准**：全部推荐 spec 通过；`node --check` 全过；全量回归通过

### Round 3：性能 + 综合回归
- **测试**：`recommendation-performance.spec.ts`
- **验证**：全量 test:run ×2、`npx tsc --noEmit`（35 项诊断 0 新增）、`npm run build`、`node --check` ×4 新文件、`git diff --check`、真实 DB SHA-256
- **完成标准**：全量 pass ≥ 2464；Build 通过；指纹匹配；安全配置不变

---

## 二十一、回滚策略

零迁移 / 零 schema 变化 / 零缓存表。回滚 = 删除 15 个新增文件 + 还原 7 个修改文件。生产数据零风险。Round 独立验收。

---

## 二十二、不做事项

- ❌ 第 19 阶段推荐 UI
- ❌ 云端推荐、网络、遥测、ML
- ❌ 移动端、macOS
- ❌ 持久化缓存、LRU
- ❌ 新迁移（Migration 008）
- ❌ AVAILABILITY_CAP
- ❌ 页面索引表查询
- ❌ 修改 Vue 组件 / i18n 文件
- ❌ 新增广播通道
- ❌ 新增依赖 / 修改 package.json
- ❌ commit/push/publish/PR；reset/checkout/restore/stash/clean
- ❌ 访问真实 SaveData（仅人工验收核对指纹）

---

## 二十三、声明

**本轮未修改项目代码、未安装依赖、未运行测试、未触碰真实 SaveData（仅只读核对目录与哈希）。** 本报告为 v5 实施前设计，待 Codex 验收后实施。

（完）
