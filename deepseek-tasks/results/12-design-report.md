# Phase 12 Design Report v5: 收藏筛选与跨类型收藏中心

> **版本**: v5（Codex 第四轮定点修订版，实施前设计，待 Codex 验收）
> **日期**: 2026-07-26
> **平台**: 仅 Windows
> **基线 HEAD**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（工作树含第 2–11 阶段全部未提交修改，本轮未改动任何代码）
> **测试基线**: 49 files, 1186 passed, 1 skipped, 0 failed；`npm run build` 通过
> **约束**: 复用现有 `isFavorite`，不新增收藏表；不改 CollectionsView 合集语义；容器不可收藏；禁止上传/push

---

## v4 → v5 修订摘要（本轮四个阻断项及连带契约；v4 的 malformed JSON 方案已验收通过并完整保留）

| # | v4 问题 | v5 修订 |
|---|---|---|
| 1 | preservePersistedFavorite 的 SELECT 与调用方 INSERT OR REPLACE 非原子——"同一连接"不构成原子性，favorite-set（独立连接）可在两步之间完成 UPDATE 造成收藏回退；deferred 事务在首个写语句前不持写锁，同样可被插队 | "读取既有 isFavorite + 写入资源"整体纳入 **IMMEDIATE 写事务**（better-sqlite3 `transaction(...).immediate()`，SELECT 前即取得写保留锁）；savePageResources 现有事务改为 IMMEDIATE 模式，收藏继承、资源写入、页面索引重建同事务同连接；favorite-set 的 UPDATE 明确运行于 IMMEDIATE 事务——两条写路径经数据库写锁串行化，最终值 = 最后提交的 favorite-set；SQLITE_BUSY → 脱敏结构化 `DATABASE_BUSY` + 自动回滚；新增双连接确定性测试（§6.5） |
| 2 | 真实 saveResourceToTable 支持 `{ id, jsonData: string }` 包装载荷（`jsonToStore = typeof resource.jsonData === 'string' ? resource.jsonData : JSON.stringify(resource)`，:659-661）；v4 helper 只改 `cloned.isFavorite`，包装格式下写库的仍是旧 jsonData 字符串，保护完全失效 | 统一**载荷规范化 helper**：普通对象深拷贝处理；包装格式安全解析 jsonData → 在真实资源对象上继承/规范化 isFavorite → 重新序列化为最终 jsonToStore；外层 timestamp/version 保持现有语义；传入 jsonData 损坏或非普通对象 → `INVALID_INPUT` 不写库；不修改调用方对象与原字符串（§6.5.2） |
| 3 | saveResourceToTable / savePageResources 无 finally，异常路径泄漏连接 | 两函数全路径（成功/业务失败/解析失败/事务回滚/SQLITE_BUSY/页面中途失败）`finally db.close()`；临时文件库测试以"调用后文件可删除"证明无泄漏（Windows 打开句柄阻止删除）（§6.5.4 + T9） |
| 4 | 容器新建规则未封口：新容器行传严格 true 会被存为 true | 新建容器行（audioFolder/videoFolder 身份）**强制 isFavorite=false**，即使传入严格 boolean true；既有容器行历史值仍被动保留（避免隐式清洗）；favorite-set 继续拒绝容器；收藏中心与"仅看收藏"继续排除（§6.5.3 + T9） |

连带更新：T9 重写为 22 it（总计 10 文件预估 133 it）；§9.2 sqlite.js 职责、§9.6 风险表（删除"非原子 SELECT+INSERT 已消除竞态"的说法）、§10.4 修订记录同步。

---

## v3 → v4 修订摘要（历史记录；malformed JSON 方案已验收，json_valid COUNT + CASE 候选查询、audioFolder 仅 JS 行级排除、skippedInvalidRows 精确语义与真实 SQLite 测试全部保留）

| # | v3 问题 | v4 修订 |
|---|---|---|
| 1 | "SQL json_extract 初筛 → JS try/catch 捕获坏行"不成立——Codex 已用 better-sqlite3 + `:memory:` 实测：对 `jsonData='{bad'` 执行 `json_extract` 直接抛 `malformed JSON`，坏行到不了 JS | 每表改为两条固定 SQL：`json_valid(jsonData)=0` 的 COUNT 计入 skippedInvalidRows；候选查询用 **`CASE WHEN json_valid(jsonData)=1 THEN json_extract(...) ELSE 0 END = 1`**，禁止对损坏 JSON 调 json_extract；audio 表的 audioFolder 排除**整体移入 JS 行级身份校验**（删除 v3 的 COALESCE+json_extract SQL 条件，它同样会对坏行抛错）；skippedInvalidRows 语义精确化（§2.7.3） |
| 2 | 普通全对象保存（saveResourceToTable / savePageResources）会用陈旧 payload 覆盖 favorite-set 已写入的 isFavorite——v3 只靠广播缓解并把它列为"后续阶段风险" | 建立 **isFavorite 单写入口**：favorite-set 是修改既有资源收藏状态的唯一权威入口；sqlite.js 新增集中式 `preservePersistedFavorite` helper，普通保存写既有行前先读库、只从数据库继承当前 isFavorite，其余字段照常保存；既有行 JSON 损坏 → 结构化失败 + 事务回滚，禁止静默覆盖；新行仅接受严格 boolean true（§6.5）；风险表中 isFavorite 不再列为可接受风险（§9.6） |

连带更新：测试新增 T9（保存竞态与保留语义，13 it）、T1 增真实 SQLite 损坏 JSON 电池（22→24 it），总计 10 文件预估 124 it；文件清单 sqlite.js 职责扩展；手工验收步骤 3 扩展。

---

## v2 → v3 修订摘要（对应 Codex 七项意见）

| # | v2 问题 | v3 修订 |
|---|---|---|
| 1 | favorite-set 只验证 `resolveTableName(realTypeRaw) === table`，无法区分共表的 audio/audioFolder | 新增集中式**规范身份**函数 `canonicalResourceIdentity`（身份≠表名，audioFolder 是独立身份），favorite-set 按 10 步顺序校验，requestedIdentity 必须严格等于 realIdentity（§6.3），补反向伪造测试矩阵 |
| 2 | scopedSaver `refreshSnapshot(item)` 会把未持久化的其它字段误标已保存 | 改为字段级快照补丁 `applyPersistedPatch(resourceId, { isFavorite })`：解析旧快照、仅改白名单键、损坏/缺失安全失败，绝不整份覆盖（§5.6.1），专属测试 T8 |
| 3 | favoriteStatus 写成对象，违反 filterLibrary 真实工厂契约 `(params) => ({extractFn, matchFn})` | 按工厂契约重设计（`params.getLabel` 每次提取时读当前语言）；语言切换七步规则明确（只清 favorites 状态、更新 title、其它筛选保持、watcher 清理）；测试走真实 `resolveFilterConfigs → getFilterFunctions` 链（§4.1） |
| 4 | 误称 validateMigrations 会向外抛、设计了 MIGRATION_VALIDATE_FAILED | 事实更正：validateMigrations 在 runMigrations 内部 try/catch，乱序/断档/版本过高返回 `{ok:false, code:'CONFIG_ERROR'}`；initializeDatabase 原样透传，wrapper catch 只兜 runMigrations 之外的意外异常（如 :182 的 `db.pragma` 抛错）→ `DATABASE_INITIALIZATION_FAILED`（§1.2），T0 期望改为 CONFIG_ERROR |
| 5 | favoritesList 只靠表集合 + audio SQL 条件，无行级验证 | 每行安全 parse → 身份规范化 → 叶子/容器/表一致性校验，坏行安全跳过并计 `skippedInvalidRows`（全契约五层 + UI 提示），单个坏行不再引发 DATABASE_ERROR（§2.7.3） |
| 6 | 2000 上限未明确聚合方式 | 明确**全局**上限：全表收集（无逐表 LIMIT）→ 行级验证 → 页面归属 → 全局排序（addedDate DESC + 稳定次级键）→ `total` = 截断前有效可导航数 → `slice(0,2000)` → `truncated = total > 2000`（§2.9），补跨表超限测试 |
| 7 | 契约/清单/测试数未同步 | FavoritesListOutput 增 skippedInvalidRows；修改点改为 applyPersistedPatch；新增 resource-identity 模块；测试重排 9 文件预估 109 it（§8/§9） |

（v1 → v2 的十项修订记录保留于 §10 之后的历史摘要。）

---

## 0. 审计范围与方法

（v1/v2 范围不变，全部为对当前工作树真实代码的逐文件审计；此处仅列 v3 增补核实。）

- `src/configs/filters/filterLibrary.ts:25-169`：**库项均为工厂函数** `resourceField/runningStatus/missingResources: (params) => ({ extractFn, matchFn })`；`getFilterFunctions(filterType, params)`（:163-169）执行 `filterLibrary[filterType](params)`，非函数即 throw `未知的 filterType`。`useResourceFilter.resolveFilterConfigs`（:46-84）仅在 `config.filterType && config.params` 同时存在时调用工厂——注入的 favorites 配置**必须携带 params**。
- `electron/database/migrations/migration-runner.js:177-280`：`db.pragma('user_version')`（:182）位于 try 块**之外**；`validateMigrations`（:186）位于 try 块**之内**；外层 catch（:266-278）把配置类错误（乱序、断档、重复、库版本高于程序）折叠为 `{ ok:false, fromVersion, failedVersion:null, appliedMigrations:[], backupPath:null, code:'CONFIG_ERROR', message }`——**不会向调用方抛出**。会逃逸 runMigrations 的只有 :182 pragma 这类 try 前异常。
- `src/types/filter.ts` FilterItem = `{ name, count }`；FilterSidebar 以 item.name 兼作 key/显示/选择值（v2 已核实，维持）。
- `sqlite.js` 全文无 `INSERT INTO pages`（pages 表可空，v2 已核实，维持）。

---

## 1.（前置修复）sqlite.initializeDatabase 缺失

### 1.1 事实（静态确认，v3 更正版）

- `electron/main.js:129` 调用 `await sqlite.initializeDatabase()`；`!ok` 分支消费 `.message`、`.backupPath`（:131-150），成功分支消费 `.appliedMigrations.length`、`.fromVersion`、`.toVersion`、`.backupPath`（:153-158）。
- `sqlite.js` module.exports（:1308）无 initializeDatabase，全 electron 目录无定义。
- `runMigrations(db, options)` 返回形状（全部结构化返回，**配置校验失败不抛**）：
  - 成功 `{ ok:true, fromVersion, toVersion, appliedMigrations:[{version,name}], backupPath|null }`
  - `{ ok:false, code:'CONFIG_ERROR', ... }`——validateMigrations 检出乱序/断档/重复/库版本过高（外层 catch :266-278）
  - `{ ok:false, code:'BACKUP_FAILED', ... }`（:216-226）
  - `{ ok:false, code:'MIGRATION_FAILED', failedVersion, ... }`（:244-254）
  - 唯一逃逸路径：try 块之前的 `db.pragma('user_version')`（:182）抛错（如句柄损坏）。

### 1.2 设计：`sqlite.js` 新增并导出 `initializeDatabase`

```js
/**
 * 应用启动第 0 步：打开数据库并执行待办迁移。
 * 永不 reject —— 所有失败路径折叠为结构化 {ok:false}。
 * @param {object} [options] 仅供测试：{ dbFactory?: () => Database, migrations?, backupDir? }
 */
async function initializeDatabase(options = {}) {
  let db = null
  try {
    const Database = require('better-sqlite3')
    db = options.dbFactory ? options.dbFactory() : new Database(getDatabasePath())
  } catch (err) {
    return {
      ok: false, code: 'DB_OPEN_FAILED',
      message: '无法打开数据库文件，请检查磁盘空间与文件权限后重试',
      fromVersion: null, failedVersion: null, appliedMigrations: [], backupPath: null,
    }
  }
  try {
    const { runMigrations } = require('./migrations/migration-runner')
    // 原样透传：ok:true / CONFIG_ERROR / BACKUP_FAILED / MIGRATION_FAILED
    return await runMigrations(db, {
      migrations: options.migrations,   // undefined → 正式 MIGRATIONS 注册表
      backupDir: options.backupDir,     // undefined → SaveData/Backups
    })
  } catch (err) {
    // 仅兜 runMigrations 之外的意外异常（如 :182 读取 PRAGMA 抛错）。
    // 配置类校验失败不会走到这里（runMigrations 内部已折叠为 CONFIG_ERROR）。
    return {
      ok: false, code: 'DATABASE_INITIALIZATION_FAILED',
      message: '数据库初始化失败，请检查数据库文件完整性后重试',
      fromVersion: null, failedVersion: null, appliedMigrations: [], backupPath: null,
    }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* 关闭失败不掩盖主结果 */ }
  }
}
```

要点：

1. **透传原则**：runMigrations 的四种结构化结果不加工、不改码——main.js 现有消费（.ok/.message/.backupPath/.appliedMigrations/.fromVersion/.toVersion）零改动即兼容；CONFIG_ERROR 的 message 来自 validateMigrations（版本号类信息，无路径），维持既有行为。
2. **wrapper 自有错误码仅两个**：`DB_OPEN_FAILED`（打开失败）与 `DATABASE_INITIALIZATION_FAILED`（意外异常）；两者 message 为**固定文案**，不含 err.message——用户可见弹窗中不出现绝对路径、堆栈或驱动内部信息（规范 3.5）。
3. **安全默认值**：两个 wrapper 错误结果均携带 `fromVersion:null, failedVersion:null, appliedMigrations:[], backupPath:null`——main.js 全部字段访问安全。
4. **finally 关闭**：成功、四种失败、意外异常全路径 `db.close()`；`db.open` 防双关；关闭异常吞掉不掩盖主结果。
5. **永不 reject**：runMigrations 被 await 且在 try 内；函数无可逃逸异步异常路径，main.js 端不产生 unhandled rejection。
6. **测试注入**：`options.dbFactory`（捕获句柄断言关闭）、`options.migrations`（注入必败/乱序迁移表）。

### 1.3 T0 测试覆盖（§8-T0）

成功迁移（临时文件库 v0→v3：返回字段、user_version、resource_folders 表存在）；无待迁移（appliedMigrations 空、backupPath null、无备份文件产生）；注入必败迁移 → `MIGRATION_FAILED` 透传 + user_version 不变 + 备份保留；注入乱序/断档迁移 → **`CONFIG_ERROR` 原样透传**（resolve 非 reject）；dbFactory 返回 pragma 即抛的假句柄 → runMigrations 意外 throw 被 wrapper 折叠为 `DATABASE_INITIALIZATION_FAILED`（resolve 非 reject，message 无路径/堆栈）；dbFactory 本身抛错 → `DB_OPEN_FAILED`；**每条路径后被捕获句柄 `db.open === false`**；导出契约（module.exports 含 async initializeDatabase）；SaveData mtime 前后对照。

---

## 2. 现状审计与收藏中心数据来源

### 2.1–2.6 现状审计结论（与 v2 一致，摘要）

isFavorite 唯一定义在基类（saveable:true、无 defaultValue），11 类 getSaveData 均序列化；**可收藏对象 = 9 个叶子类型**（games/software/manga/singleImage/video/novel/website/audio/other 规范身份），容器（resource_folders、audioFolder、videoFolder/animation）不可收藏。唯一持久化入口为 DetailPanel 星标（其自算 next + 无条件本地写的缺陷由 §5.4 重构解决）。主窗口整页覆盖 vs 文件夹窗口单资源保存两套语义并存；无广播、无跨窗口同步；`extractAllFilters` 无响应式重算。**pages 表可能为空**（sqlite.js 全文无 INSERT INTO pages；getAllTablesData 以硬编码 defaultPageIds 兜底自证）；自定义页存于 JSON 配置链不保证入库——页面清单必须由渲染端提供（§2.7.1）。resourceRouteReference 已建成已测试零接线，本阶段首次消费。旧数据缺 isFavorite 水合为 undefined（falsy），归一化策略见 §7。

### 2.7 favoritesList 查询设计

#### 2.7.1 页面清单来源（渲染端提供）

`useFavorites.ts` 调用前构建有序可导航 pageId 列表：`(await pageConfigManager.getPages()).filter(p => !p.isHidden).map(p => p.id)`——与动态路由同源（router `loadDynamicRoutes` 同滤 isHidden），默认页与自定义页齐备、顺序稳定、每个 pageId 必有路由可导航。作为 `favoritesList({ pageIds })` 必填输入。

#### 2.7.2 主进程 pageId 校验（集中于 `pageIdToPageTableName`）

逐项：string 类型、长度 1–64、白名单正则 `^[a-z0-9][a-z0-9-]*$`（覆盖内置页与 `custom-<epoch>-<hex8>`）；数组去重保序、上限 128；任一元素非 string → `INVALID_INPUT` 整体拒绝；正则不过 → 计入 `skippedPageIds` 跳过。通过后按固定式派生 `${pageId.replace(/-/g,'_')}_page`，**sqlite_master 参数化确认表存在**（getPageData :552-562 模式），不存在 → `skippedPageIds`。pageId 原始形式在任何情况下不进 SQL。隐藏页被渲染端过滤；已删页遗留表不被查询；仅存在于隐藏/已删页索引中的收藏行 → `skippedOrphans`。

#### 2.7.3 行级验证（v4 修订：json_valid 安全初筛 + JS 行级校验）

**事实前提（Codex 实测确认）**：better-sqlite3 下对损坏 JSON（如 `jsonData='{bad'`）执行 `json_extract` 会直接抛 `malformed JSON`——任何 WHERE 子句里的裸 `json_extract`（包括 v3 的 COALESCE 写法）都会让整条查询失败，坏行根本到不了 JS。因此 SQL 初筛全部改为 json_valid 保护形式，每张允许表（表集合 = `RESOURCE_TABLES` 字面量 − videoFolder，表名恒为编译期字面量）执行**两条固定 SQL**：

```sql
-- (a) 损坏行统计（结果累加进 skippedInvalidRows）
SELECT COUNT(*) AS count FROM "<白名单表>" WHERE json_valid(jsonData) = 0

-- (b) 合法 JSON 且可能收藏的候选（CASE 短路：json_valid=0 的行取 0，绝不触发 json_extract）
SELECT id, jsonData, timestamp, version
FROM "<白名单表>"
WHERE CASE
  WHEN json_valid(jsonData) = 1
  THEN json_extract(jsonData, '$.isFavorite')
  ELSE 0
END = 1
```

（`= 1` 同时命中 JSON true 与数字 1，与 §7 归一化口径一致；**无逐表 LIMIT**。）**audio 表的 audioFolder 排除不再使用任何 SQL json_extract 条件**——v3 的 `COALESCE(json_extract(jsonData,'$.resourceType'),...)` 写法作废（对坏行同样抛错），排除职责整体移入下方 JS 行级身份校验。备选方案"全表 SELECT 后全部在 JS 判断"已评估：需把每表全部行载入内存，非收藏行占绝对多数，内存与解析开销显著高于 json_valid+CASE 方案，不采用。

每条候选行继续通过 JS 行级验证：

```js
// 旧数据缺失 resourceType 时的表级默认（与迁移 001 mapTableToResourceType 同源语义）
const TABLE_LEGACY_DEFAULT_TYPE = { games:'game', software:'software', manga:'manga',
  singleImage:'single-image', video:'movie', novel:'novel', website:'website', audio:'audio', other:'other' }

for (const row of candidateRows) {
  let obj
  try { obj = JSON.parse(row.jsonData) } catch { skippedInvalidRows++; continue }   // 1. 兜底 parse（json_valid=1 后理论不发生，保留防线）
  const rawType = obj.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[table]              // 2/3. 真实类型，缺失仅允许表级默认
  const identity = canonicalResourceIdentity(rawType)                               // §6.2 集中式身份函数
  if (!identity) { skippedInvalidRows++; continue }                                 // 未知类型跳过
  if (!LEAF_IDENTITIES.has(identity)) { skippedInvalidRows++; continue }            // 容器（audioFolder/videoFolder）及一切非叶子跳过 —— audio 表的 audioFolder 排除即在此完成
  if (identityToTableName(identity) !== table) { skippedInvalidRows++; continue }   // 身份必须映射回当前查询表
  if (!(obj.isFavorite === true || obj.isFavorite === 1)) { skippedInvalidRows++; continue }  // 严格复核
  validRows.push({ table, id: row.id, identity, obj })
}
```

**skippedInvalidRows 精确语义**：(a) 每张被查询表中所有 `json_valid(jsonData)=0` 的资源行（经 COUNT 查询累加，无论其收藏与否——损坏行无从判断收藏状态，一律计入并外显）；(b) JSON 合法但真实类型未知、容器类型、表与身份不一致的**收藏候选行**；(c) 合法且 isFavorite 为 false/缺失的普通资源行**不计入**（它们不是候选，属正常未收藏）。坏行安全跳过并计数，绝不 throw——**单个损坏行在任何情况下不得使 favoritesList 返回 `DATABASE_ERROR`**（该码仅保留给连接级失败）。`skippedInvalidRows` 进入出参契约五层与 UI 提示条（§2.8A）。

#### 2.7.4 页面归属与唯一键

按调用方 pageIds 顺序逐页读取派生索引表，建 `(canonicalTable, resourceId) → pageId` 映射，先到先得（多页命中取调用方顺序首个可导航页面）。**资源唯一键恒为 `(canonicalTableName, resourceId)` 双元组**（不同表同 id 各自独立）；无归属者 → `skippedOrphans`。

### 2.8 IPC 契约

#### A. `favorites-list-resources`（读）

```ts
interface FavoritesListInput  { pageIds: string[]; types?: string[] }
// types 逐项经 canonicalResourceIdentity 且 ∈ LEAF_IDENTITIES，违者 INVALID_RESOURCE_TYPE；空数组 INVALID_INPUT
interface FavoritesListOutput {
  items: FavoriteResourceRow[]   // { id; resourceType /* 库内真实值的规范身份 */; pageId; jsonData: object }
  total: number                  // 截断前全部有效、可导航收藏数（§2.9）
  truncated: boolean             // total > 2000
  skippedOrphans: number         // 无可导航页面归属的有效收藏行数
  skippedPageIds: string[]       // 校验不过/表不存在被跳过的输入 pageId
  skippedInvalidRows: number     // json_valid=0 损坏行数 + 行级验证淘汰的候选数（未知类型/容器/表身份不一致），§2.7.3 精确语义
}
type FavoritesListError = 'INVALID_INPUT' | 'INVALID_RESOURCE_TYPE' | 'UNAUTHORIZED' | 'DATABASE_ERROR'
```

#### B. `favorite-set`（写，§6.3 十步流程）

```ts
interface FavoriteSetInput  { resourceType: string; resourceId: string; isFavorite: boolean }
interface FavoriteSetOutput { resourceType /* 库内真实类型的规范身份 */; resourceId; isFavorite }
type FavoriteSetError = 'INVALID_INPUT' | 'INVALID_RESOURCE_TYPE' | 'UNSUPPORTED_RESOURCE_TYPE'
                      | 'RESOURCE_TYPE_MISMATCH' | 'RESOURCE_NOT_FOUND' | 'UNAUTHORIZED' | 'DATABASE_ERROR'
```

#### 五层一致性

repository（`listFavorites/setFavorite` + `__setDbFactory` seam）、handler（sender 校验→入参校验→委托→封套 `{ok,code?,message?,data?}`）、electron/preload.js 与 public/preload.js（`favoritesList`/`favoriteSet`/`onResourceFavoriteChanged` 带 disposer，同名同签名）、src/global.d.ts（含 **skippedInvalidRows**/truncated/total/skippedPageIds/pageIds/types 完整类型与错误码）、useFavorites 与 UI 提示条（skippedInvalidRows>0 亦入非阻断提示）——逐字段一致，T2 断言。

广播 `resource-favorite-changed` payload：`{ resourceType: 库内真实规范身份, resourceId, isFavorite }`（完整双元组身份）。

### 2.9 全局 2000 上限与排序（v3 明确）

流水线顺序（**禁止逐表 LIMIT 后拼接**）：

1. 从所有允许表收集全部 SQL 初筛候选行（json_valid + CASE 保护式，无逐表 LIMIT）+ 每表损坏行 COUNT；
2. 行级解析与验证（§2.7.3）；
3. 页面归属映射，排除孤儿（§2.7.4）；
4. **全局排序**：`json addedDate` DESC（缺失视为最旧），次级稳定键 `(canonicalTable, resourceId)` 升序——同刻添加与缺失日期行序确定；
5. `total` = 此刻集合大小（截断前全部有效、可导航收藏数）；
6. `items = sorted.slice(0, 2000)`；
7. `truncated = total > 2000`。

据此不产生类型偏斜（不会某表先占满配额）、items.length ≤ 2000、total 可大于 2000。跨表超限测试见 T1。内存量级评估：仅收藏行参与聚合，单行 jsonData 千字节级，2000+ 行内存占用可接受。

---

## 3. FavoritesView

（结构与 v2 一致，此处保留结论与 v3 契约增量。）

- 路由 `/favorites`（fixedRoutes，邻 `/recent`，requiresFilter:false）；App.vue 侧边栏 `<li>` + `viewConfig.favorites`（loadLastView 白名单必需）；四语言 views.json `favorites.{name,description}`；**不修改 nav.json**。
- 页面壳 `src/pages/FavoritesView.vue` + 业务 `src/composables/useFavorites.ts`（构建 pageIds 输入、水合、筛选状态、防抖重载、订阅生命周期）。
- 筛选状态：nameQuery / selectedTypes（叶子规范身份多选）/ selectedTags（AND）；类型显示名 = 规范身份 → 内置 pageId → pageConfigLoader 页名。
- 卡片直接复用 MediaCard（水合真实类实例 + mediaCardTypeForResource）；取消收藏 = 卡片右键菜单 + 深链后详情星标。
- 点击 → `router.push({ name: ref.pageId, query: { resourceId, resourceType, pageId } })`；GRV 深链消费（inspectResourceReferenceQuery → showDetailAndRecordActivity 恰一次 → removeReferenceFields + replace + 一次性 flag；失败码 toast common.resourceNotFound / resourceReferenceInvalid）。
- 动作零执行、守卫零改动（打开/播放/阅读全在分类页既有链路）。
- 四态 + 提示条：loading / empty（无收藏 vs 筛选无果）/ error（重试）/ 非阻断提示条（`truncated`、`skippedOrphans>0`、`skippedInvalidRows>0`、`skippedPageIds` 非空）。文案入 common.json `favorites.*` 四语言。
- CollectionsView 不 import、不复用、不修改（T7 回归断言）。

---

## 4. 分类页"仅看收藏"

### 4.1 筛选器接入（v3：真实工厂契约）

**filterLibrary 唯一实现，按真实工厂契约**（`filterLibrary[filterType](params)`，经 `getFilterFunctions` 调用）：

```ts
// src/configs/filters/filterLibrary.ts 新增（与 runningStatus/missingResources 同构的工厂）
favoriteStatus: (params: { getLabel: () => string }) => ({
  extractFn: (items: any[]): FilterItem[] => [{
    name: params.getLabel(),          // 每次提取时读取当前语言，不捕获创建时字符串
    count: items.filter(isFavoritableAndFavorited).length,
  }],
  matchFn: (item: any, selected: string[], excluded: string[]): boolean => {
    const favorite = isFavoritableAndFavorited(item)   // 容器恒 false（§5.0）
    if (selected.length > 0 && !favorite) return false // 存在性语义，不比较 name 字符串
    if (excluded.length > 0 && favorite) return false
    return true
  },
}),
```

`useResourceFilter.ts` 在 missingResources 注入点旁注入配置引用（必须带 params，否则 resolveFilterConfigs 不走工厂分支）：

```ts
const favoritesFilterConfig = {
  key: 'favorites',
  title: i18n.global.t('common.favorites.filterTitle'),
  filterType: 'favoriteStatus' as const,
  params: { getLabel: () => i18n.global.t('common.favorites.onlyFavorites') },
}
```

**语言切换规则（七步，注入 composable 内实现）**：`const stopLocaleWatch = watch(i18n.global.locale, () => { ... })`：

1. 仅清除 favorites 的 selected/excluded（`filterStates['favorites'].selected.value = []`、`excluded.value = []`——旧语言 name 值不残留）；
2. 更新注入配置对象的 `title = i18n.global.t('common.favorites.filterTitle')`；
3. extractFn 无需处理——`params.getLabel()` 每次调用即读当前语言（工厂闭包持有 getter 而非字符串）；
4. 调用 `extractAllFilters()`；
5. 触发 `onFiltersRebuilt` 回调（useResourceFilter 新增可选回调参数，GRV 传 `() => updateFilterData()`，把新 title/name 推给 FilterSidebar）；
6. **其它筛选器（tags/developers/missing 等）的 selected/excluded 一律不动**；
7. watcher 清理：stop 句柄由 composable 返回，GRV 在 `onBeforeUnmount` 显式调用（组件 effect scope 自动停止之外的确定性保障）。

### 4.2–4.6 组合、独立性、刷新、零副作用、容器规则

（与 v2 一致）AND 组合免组合专码；filterStates 每实例私有；结果集深层响应式即时重算 + 广播回调内 `extractAllFilters()+updateFilterData()` 刷新计数；纯 computed 零数据副作用（0 次 sqliteSave*、parentFolderId/storageBinding 不变）；favorites 激活时分类文件夹卡整体隐藏 + 已展开者折叠，容器资源卡经 matchFn 恒不显示（anime-series 页开启后空态为裁决直接推论）。

---

## 5. 收藏切换与一致性

### 5.0 容器收藏规则（四层拦截）

裁决维持：resource_folders / audioFolder / videoFolder(animation) 不可收藏；收藏中心不展示；"仅看收藏"不显示；DetailPanel 隐藏星标；favorite-set 拒绝且不可伪造绕过。渲染端判定源 `src/utils/favoriteStatus.ts`（`FAVORITABLE_CANONICAL_TYPES`/`isFavoritableResourceType`/`isResourceFavorited`/`isFavoritableAndFavorited`）；**主进程判定源为 §6.2 的 resource-identity 模块**（独立实现，不依赖渲染端）。四层：入口（DetailPanel v-if）→ 服务（favoriteService 对容器 reject `UNSUPPORTED_RESOURCE_TYPE` 不发 IPC）→ IPC（§6.3 按库内真实身份拒绝）→ 查询/筛选（§2.7.3 行级排除 + matchFn 恒 false）。

### 5.1–5.5 统一入口、真实类型、单资源保存、DetailPanel 重构、连点队列

（与 v2 一致，摘要）`favoriteService.toggleFavorite(resource)` 失败一律 **reject**；GRV onUpdate 不再涉足收藏；DetailPanel 三处改造（星标 `v-if="favoriteAllowed"`、新 prop onToggleFavorite、handleFavoriteClick 重写为纯转发 + catch 保持旧态，移除本地 next 预计算与状态写入）；per-resource desired-state 队列（首击基于权威已提交状态取反，pending 期间基于队列 desiredState 继续翻转，同资源按目标状态顺序串行、前序失败不阻断后继、终态 = 最后点击意图；不采用禁用按钮方案）；commit-after-success；favorite-set 服务端单键 UPDATE 杜绝陈旧快照覆盖。**v4 起 favorite-set 成为修改既有资源 isFavorite 的唯一权威写入口**：普通全对象保存（saveResourceToTable / savePageResources）在 §6.5 的 IMMEDIATE 写事务内经统一载荷规范化 helper 只从数据库继承既有行当前 isFavorite（原子读改写，覆盖普通对象与包装两种保存契约）——广播（§5.6）从此只承担 UI 一致性职责，数据库层正确性由写事务串行化保证，不依赖各窗口内存是否及时同步。

### 5.6 跨窗口同步（方案 A）

广播：favorite-set 成功后 `BrowserWindow.getAllWindows().filter(w => !w.isDestroyed()).forEach(w => w.webContents.send('resource-favorite-changed', { resourceType: 库内真实规范身份, resourceId, isFavorite }))`。

订阅方：

- **GRV**：匹配 = 身份与 id 双条件（`canonicalIdentityOf(实例) === payload.resourceType && id === payload.resourceId`，渲染端经 favoriteStatus.ts 同源身份归一）；命中 → 写 `item.isFavorite.value`（同值幂等跳过）→ `extractAllFilters()+updateFilterData()`；文件夹窗口另调 §5.6.1 的字段级快照补丁。
- **FavoritesView**：false → 按完整键即时移除；true → 300ms 防抖合并重载 favoritesList（新收藏行数据由重载获得）；重载失败保持现有列表 + 非阻断错误条；卸载清 timer + disposer；晚到重载结果以存活 flag 丢弃。
- 发起窗口同值幂等。

### 5.6.1 scopedResourceSaver：字段级快照补丁（v3 取代 refreshSnapshot）

v2 的 `refreshSnapshot(item)` 作废——整份 `getSaveData(item)` 写快照会把 item 上**尚未持久化的其它本地修改**（如未保存的 rating）一并标记为"已保存"，导致后续 `saveDirtyResources` 漏存。改为：

```ts
/**
 * 把"已确认持久化"的字段补丁应用到快照。
 * 仅供收藏广播使用；patch 白名单仅 isFavorite，不得扩展为任意字段写入口。
 */
applyPersistedPatch(resourceId: string, patch: Record<string, unknown>): void {
  const ALLOWED_PATCH_KEYS = new Set(['isFavorite'])
  for (const k of Object.keys(patch)) if (!ALLOWED_PATCH_KEYS.has(k)) return   // 8. 白名单外整体拒绝
  const old = snapshots.get(resourceId)
  if (old === undefined) return                        // 7. 快照不存在：安全失败，不建快照
  let obj
  try { obj = JSON.parse(old) } catch { return }       // 7. 旧快照损坏：安全失败，不吞未保存修改
  obj.isFavorite = patch.isFavorite                    // 3. 只改白名单键
  snapshots.set(resourceId, JSON.stringify(obj))       // 4. 重新序列化写回
  // 5/6. 全程不读当前 item、不调 getSaveData —— rating/comment/tags/storageBinding/parentFolderId 等快照字段原样保留
}
```

行为保证：收藏广播只调用 `applyPersistedPatch(resourceId, { isFavorite: payload.isFavorite })`；item 上未保存的其它修改在快照中仍为旧值 → 下次 `saveDirtyResources` 照常检出并保存；收藏变化本身与快照补丁抵消 → 不触发冗余完整资源保存；快照缺失/损坏时不动快照（该资源下次 diff 全量判脏，宁多存不漏存）；A/B 串行队列逻辑零改动。专属测试 T8。

### 5.7–5.10 三方一致性、不删资源、临时字段、不重复执行

（与 v2 一致）广播闭环覆盖文件夹窗口 ↔ 主窗口（分类页/收藏中心）；favorite-set 仅 UPDATE 无 DELETE、不触页面索引；服务端读改写不接收渲染端运行时字段（resolvedPath 等）；详情打开唯一入口 + 深链一次性 flag + 活动双层去重；收藏不记活动；广播同值幂等。

---

## 6. favorite-set 数据库写入

### 6.2 集中式规范身份函数（v3 新增模块 `electron/database/resource-identity.js`）

**身份 ≠ 表名**：audio 与 audioFolder 共表但身份不同——这是 v2 用 `resolveTableName(x) === table` 校验的根本缺陷。新模块为主进程唯一身份判定源：

```js
/** 别名 → 规范资源身份（返回身份，不是表名；未知 → null） */
const IDENTITY_ALIAS_MAP = Object.freeze({
  game: 'games', games: 'games',
  software: 'software', soft: 'software',
  manga: 'manga', image: 'manga', images: 'manga',
  'single-image': 'singleImage', singleImage: 'singleImage',
  movie: 'video', video: 'video', videos: 'video',
  animation: 'videoFolder', videoFolder: 'videoFolder',
  novel: 'novel', novels: 'novel',
  website: 'website', websites: 'website',
  audio: 'audio',
  audioFolder: 'audioFolder',          // 独立身份，绝不折叠进 audio
  other: 'other',
})
function canonicalResourceIdentity(rawType) {
  if (typeof rawType !== 'string') return null
  return IDENTITY_ALIAS_MAP[rawType] ?? null
}
const LEAF_IDENTITIES = new Set(['games','software','manga','singleImage','video','novel','website','audio','other'])
const CONTAINER_IDENTITIES = new Set(['audioFolder','videoFolder'])
/** 身份 → 表名（audioFolder → audio、videoFolder → videoFolder），委托 resource-table-map 的 RESOURCE_TYPE_TO_TABLE */
function identityToTableName(identity) { ... }
module.exports = { canonicalResourceIdentity, LEAF_IDENTITIES, CONTAINER_IDENTITIES, identityToTableName }
```

favorites-repository 与 favorites-handlers 均从此模块取身份；`resolveTableName` 只用于最终表名派生，不再承担身份判定。

### 6.3 favorite-set 十步流程（IMMEDIATE 写事务内）

（v5 明确：整个十步流程运行于 `db.transaction(...).immediate()`——BEGIN IMMEDIATE 在第 5 步 SELECT 之前即取得写保留锁，与 §6.5 的普通保存写事务按数据库写锁串行化。）

```
 1. requestedIdentity = canonicalResourceIdentity(input.resourceType)
 2. requestedIdentity === null                       → INVALID_RESOURCE_TYPE
 3. CONTAINER_IDENTITIES.has(requestedIdentity)      → UNSUPPORTED_RESOURCE_TYPE（查库前即拒）
 4. table = identityToTableName(requestedIdentity)    // 安全表名（字面量域内）
 5. row = SELECT id, jsonData, timestamp, version FROM "<table>" WHERE id = ?   // 参数化
    无行 → RESOURCE_NOT_FOUND（不建行）
 6. obj = JSON.parse(row.jsonData)；realTypeRaw = obj.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[table]
    realIdentity = canonicalResourceIdentity(realTypeRaw)
 7. realIdentity === null 或 identityToTableName(realIdentity) !== table → RESOURCE_TYPE_MISMATCH
 8. CONTAINER_IDENTITIES.has(realIdentity)           → UNSUPPORTED_RESOURCE_TYPE（库内真实身份判容器，伪造无效）
 9. requestedIdentity !== realIdentity               → RESOURCE_TYPE_MISMATCH
10. obj.isFavorite = input.isFavorite
    UPDATE "<table>" SET jsonData = ?, timestamp = ? WHERE id = ?   // 参数化；version 不在 SET 中逐字保持；
    timestamp 更新为本次写入时刻 ISO 串；响应与广播 resourceType = realIdentity（库内真实值规范身份，不回显 IPC 输入）
```

第 9 步是共表歧义的最终闸门：请求 'audio' 而行内真实 'audioFolder' 在第 8 步已拒；请求 'audioFolder' 而行内真实 'audio' 在第 3 步已拒（且即便越过也在第 9 步身份不等被拒）——**双向伪造均不可达 UPDATE**。同表同身份的别名等价（'video' 请求 vs 库内 'movie' → 同为 'video' 身份）正常放行。

### 6.4 对应测试（§8-T3）

反向伪造矩阵：请求 audioFolder → 真实 audio 行 **拒绝**（步 3）；请求 audio → 真实 audioFolder 行 拒绝（步 8）；请求 video → 真实 movie 行 **允许**（身份一致）；请求 game → 真实 game/games 行 允许（别名归一）；请求 animation/videoFolder → 任何行 拒绝（步 3）；同表不同真实身份 拒绝（步 9，用构造数据行 resourceType:'audioFolder' 置于 audio 表 + 请求 'audio'）；RESOURCE_TYPE_MISMATCH（行内类型与表矛盾构造数据）；version 逐字保持；jsonData 非收藏键逐键保持；RESOURCE_NOT_FOUND 不建行；timestamp 更新；响应/广播身份 = 库内规范身份（请求 'video' 库内 'movie' → 响应 'video'）；UPDATE 不触页面索引；取消收藏后行仍在。

### 6.5 isFavorite 单写入口：IMMEDIATE 写事务 + 统一载荷规范化（v5 修订）

**问题（v5 修订后的完整表述）**：favorite-set 写入新收藏状态后，普通全对象保存（saveResourceToTable 单资源、savePageResources 整页）会携带调用方内存中的陈旧 isFavorite 整行覆盖。v4 的 preservePersistedFavorite 有两个致命缺陷：(a) **非原子**——helper 先 SELECT、调用方再 INSERT OR REPLACE，"同一连接"不构成原子性，favorite-set 使用独立连接，完全可以在 SELECT 与写入之间完成 UPDATE 并提交，收藏仍被回退；deferred 事务在执行首个写语句前不持写锁，SELECT 阶段同样可被其他连接的写事务插队；(b) **对包装载荷无效**——真实 saveResourceToTable 资源分支支持 `{ id, jsonData: string }` 格式（sqlite.js:659-661：`const jsonToStore = (typeof resource.jsonData === 'string') ? resource.jsonData : JSON.stringify(resource)`），v4 只改 `cloned.isFavorite` 顶层键，包装格式下实际写库的仍是原封不动的旧 jsonData 字符串。

**规则**：`favorite-set` 是修改既有资源 isFavorite 的唯一权威入口；普通保存写既有行前必须在**同一 IMMEDIATE 写事务内**读取并继承数据库当前 isFavorite；两种载荷形态（普通对象 / `{id, jsonData}` 包装）都必须被规范化覆盖。这是为单写入口建立的最小字段级保护，不是整页保存机制重构。

#### 6.5.1 事务边界：IMMEDIATE 写事务（原子性的唯一依据）

- `saveResourceToTable` 资源分支：**"SELECT 既有行 + 载荷规范化 + INSERT OR REPLACE"整体包在 `db.transaction(...)` 内并以 `.immediate()` 调用**（等价 `BEGIN IMMEDIATE`）——事务开始即取得写保留锁，其他任何连接（包括 favorite-set 的独立连接）在本事务提交/回滚前无法写库，读取到的既有 isFavorite 必然是最近一次已提交状态。
- `savePageResources`：现有批量事务的调用方式由默认（deferred）改为 **`.immediate()`**；收藏继承、全部资源写入、页面索引 DELETE+重建仍在同一事务、同一连接内，索引重建语义不变。
- `favorite-set`（favorites-repository）：§6.3 十步流程明确运行于 `db.transaction(...).immediate()`，单条参数化 UPDATE 保持原子。
- **串行化论证**：三条写路径全部是 IMMEDIATE 写事务，任一时刻至多一个持有写锁。普通保存的继承读取发生在锁内 → favorite-set 先提交则普通保存必继承其值；普通保存先提交则 favorite-set 随后按 §6.3 覆盖。任何交错下，isFavorite 终值 = **最后完成提交的 favorite-set 写入值**；rating 等其他字段终值 = 最后一次普通保存值。**禁止以"同一连接"、"广播"或 deferred 事务作为并发正确性论据**——广播（§5.6）只承担 UI 一致性。
- **SQLITE_BUSY 与连接级错误**：`.immediate()` 取锁超时（busy_timeout 耗尽）抛 `SQLITE_BUSY` → 事务自动回滚（未提交内容全部撤销、页面索引不变）→ 捕获后按 `err.code === 'SQLITE_BUSY'` 映射为结构化 `{ ok:false, code:'DATABASE_BUSY', message:'数据库忙，请稍后重试' }`；其余驱动异常 → `{ ok:false, code:'DATABASE_ERROR', message:'保存失败，请稍后重试' }`。两函数从此**不再向渲染进程透传 err.message**（消除既有的驱动信息泄漏，行为收紧记入 R8）。

#### 6.5.2 统一载荷规范化 helper（同时覆盖两种保存契约）

`electron/database/sqlite.js` 新增（随 initializeDatabase 一并导出供测试；**必须在已持有 IMMEDIATE 写锁的事务内调用**）：

```js
/**
 * 在 IMMEDIATE 写事务内规范化资源保存载荷并继承数据库权威 isFavorite。
 * 返回 { ok:true, jsonToStore, timestamp, version }
 *    或 { ok:false, code:'INVALID_INPUT' | 'EXISTING_ROW_CORRUPTED' }。
 * 不修改调用方传入对象及其 jsonData 字符串。
 */
function normalizeResourcePayloadForSave(db, tableName, resource) {
  // 1. 得到"真实资源对象" inner（两种契约统一）
  let inner
  if (typeof resource.jsonData === 'string') {
    try { inner = JSON.parse(resource.jsonData) } catch { return { ok: false, code: 'INVALID_INPUT' } }
    if (inner === null || typeof inner !== 'object' || Array.isArray(inner)) {
      return { ok: false, code: 'INVALID_INPUT' }        // 包装体解析后必须是普通对象，否则不写库
    }
  } else {
    inner = JSON.parse(JSON.stringify(resource))          // 普通对象：深拷贝（含丢弃 undefined/函数）
  }

  // 2. 在写锁内读取既有行，继承/规范化 isFavorite
  const existing = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(resource.id)
  if (!existing) {
    // 新行：仅接受严格 boolean true；缺失、"true"、1、其它一律 false
    let fav = inner.isFavorite === true
    // v5 容器新建规则：新建容器行强制 false，即使传入严格 true
    const identity = canonicalResourceIdentity(inner.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[tableName])
    if (identity && CONTAINER_IDENTITIES.has(identity)) fav = false
    inner.isFavorite = fav
  } else {
    let current
    try { current = JSON.parse(existing.jsonData) } catch { return { ok: false, code: 'EXISTING_ROW_CORRUPTED' } }
    // 只从数据库继承当前收藏状态（true/1 → true，其余 → false）；容器行历史值被动保留，不隐式清洗
    inner.isFavorite = current.isFavorite === true || current.isFavorite === 1
  }

  // 3. 重新序列化为最终写库字符串；外层 timestamp/version 保持现有语义
  return {
    ok: true,
    jsonToStore: JSON.stringify(inner),
    timestamp: resource.timestamp != null ? resource.timestamp : new Date().toISOString(),
    version: resource.version != null ? resource.version : null,
  }
}
```

要点：普通对象契约 → 深拷贝后处理其 isFavorite；包装契约 → 安全解析 jsonData、在**解析后的真实资源对象**上继承/规范化、重新 `JSON.stringify` 为最终 jsonToStore（旧字符串不再直通写库）；外层 timestamp/version 逐字沿用现有三元语义；传入对象与原 jsonData 字符串全程不被修改（解析产生新对象）；包装体损坏或非普通对象 → `INVALID_INPUT` 拒写；库内既有 jsonData 损坏 → `EXISTING_ROW_CORRUPTED`。

#### 6.5.3 接入与行为约束

1. `saveResourceToTable` 资源分支（settings/user 特殊分支之后、白名单校验之后）：

```js
const run = db.transaction(() => {
  const norm = normalizeResourcePayloadForSave(db, safeTableName, resource)
  if (!norm.ok) { const e = new Error(norm.code); e.bizCode = norm.code; throw e }
  db.prepare(`INSERT OR REPLACE INTO "${safeTableName}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
    .run(resource.id, norm.jsonToStore, norm.timestamp, norm.version)
})
try {
  run.immediate()
  return { ok: true }
} catch (err) {
  if (err.bizCode) return { ok: false, code: err.bizCode, message: BIZ_MESSAGES[err.bizCode] }
  if (err.code === 'SQLITE_BUSY') return { ok: false, code: 'DATABASE_BUSY', message: '数据库忙，请稍后重试' }
  return { ok: false, code: 'DATABASE_ERROR', message: '保存失败，请稍后重试' }
} finally {
  try { if (db.open) db.close() } catch (_) {}
}
```

2. `savePageResources`：事务改为 `.immediate()` 调用；循环内每资源经同一 helper（同事务同连接，不额外开连接）；任一 helper 失败 → throw → **整事务回滚**（其他资源与页面索引不被部分修改）→ 按上表映射结构化返回；页面索引重建语义不变。
3. settings/user 分支在 helper 之前短路返回，收藏继承逻辑完全不介入，行为保持原样；achievements/pages 等非资源路径不受影响。
4. favorite-set 不经过此 helper；两条路径仅通过数据库写锁交互。
5. version/timestamp 行级列语义不变（helper 原样传递现有三元逻辑的结果）。
6. resolvedPath 等运行时字段：本就不在 getSaveData 输出中；包装契约下解析的是调用方既有序列化产物，helper 不引入新字段。
7. **容器规则（v5 封口）**：既有容器行历史 isFavorite 被动保留（不隐式清洗）；**新建容器行强制 false**（即使传入严格 boolean true）；favorite-set 继续按 §6.3 拒绝容器；收藏中心（§2.7.3）与"仅看收藏"（§4.6）继续排除容器。

#### 6.5.4 连接生命周期（全路径 finally 关闭）

`saveResourceToTable` 与 `savePageResources` 统一改为 try/catch/finally 结构：成功、helper 业务失败（INVALID_INPUT / EXISTING_ROW_CORRUPTED）、JSON 解析失败、事务抛错回滚、SQLITE_BUSY / 驱动异常、整页中途失败——**全部路径经 finally 关闭连接**（`db.open` 防双关）。验证方式：临时文件数据库测试在每条路径调用结束后**删除数据库文件必须成功**（Windows 下未关闭句柄会阻止删除，删除成功即证明无连接泄漏）。

---

## 7. 数据兼容

（与 v2 一致）旧数据缺 isFavorite → undefined 视为 false（不改基类、不加 defaultValue；SQL 缺键 NULL 天然排除；首次收藏 UPDATE 写严格 boolean 自愈）；归一化 helper `v === true || v === 1`，与 SQL `json_extract = 1` 严格等价，不做批量清洗；不修改 ID/resourceType/parentFolderId/storageBinding（UPDATE 单键 + 逐键 deep-equal 测试）；无重复收藏记录（展示层 `(表,id)` 去重）；测试不触真实 SaveData；**不需要 migration**（无 schema 变化、无数据变换、json_extract 扫描量级可接受、user_version 维持 3；initializeDatabase 为接线缺失修复不引入迁移版本；未来如需表达式索引另立 004）。

---

## 8. 测试计划

新增 **10 个测试文件，预估 133 个 it**（基线 1186 之上全新增，不改既有测试文件）。数据库用例一律 `:memory:` 或 os.tmpdir 临时文件库（迁移/备份类必须文件库，按生产语句建表，不用已偏离生产的 createTestDatabaseWithSchema）；Vue 用例挂载真实组件/真实 composable（@vue/test-utils + happy-dom，mock 边界仅 window.electronAPI）；IPC 用例构造 Electron 29 形状 `{ senderFrame: { parent: null, url } }`；筛选集成测试必须走真实 `resolveFilterConfigs → getFilterFunctions → favoriteStatus(params)` 链，不得手写 extractFn 冒充。

| # | 文件 | 预估 it | 覆盖 |
|---|---|---|---|
| T0 | `initialize-database.spec.ts` | 9 | §1.3 全部：成功迁移；无待迁移（零备份产物）；MIGRATION_FAILED 透传（user_version 不变、备份保留）；**乱序/断档 → CONFIG_ERROR 原样透传（resolve）**；pragma 即抛假句柄 → **DATABASE_INITIALIZATION_FAILED**（resolve、message 无路径/堆栈/驱动信息）；dbFactory 抛错 → DB_OPEN_FAILED；每路径句柄 `db.open === false`；导出契约；SaveData mtime 对照 |
| T1 | `favorites-repository.spec.ts` | 24 | 9 叶子类真实 getSaveData 写临时库 → 返回/重开仍 true；缺 isFavorite 不返回；仅返回 =true；pages 表为空 + 默认 `*_page` 有数据 → 正常定位；自定义 pageId（custom-<ts>-<hex8>）定位；`(表,id)` 去重（异表同 id 各自保留、多页命中按序取首）；videoFolder 表整表排除；audio 表 audioFolder 行经 **JS 行级身份校验**排除（无 SQL json_extract 类型条件）；**损坏 JSON 电池（真实 better-sqlite3 执行，禁止 mock 假装 json_extract 安全）**：同表混存 `'{bad'` 损坏行与合法收藏行 → listFavorites 成功返回合法行、skippedInvalidRows 含损坏行、**不返回 DATABASE_ERROR**；audio 表损坏行不触发 audioFolder 过滤异常；多表各有损坏行时计数逐表累加准确；json_valid+CASE 候选查询对纯损坏表返回空集不抛错；**行级验证**：未知 resourceType 跳过、video 表伪造非 movie 身份行跳过、audio 表混入 audioFolder 跳过、缺 resourceType 合法旧行按表默认放行、isFavorite=false 合法行**不计入** invalid、skippedInvalidRows 语义三分（§2.7.3 a/b/c）断言；pageIds 校验（非法字符/超长/表不存在 → skippedPageIds；非 string 元素 → INVALID_INPUT）；孤儿 → skippedOrphans；**跨表 >2000：全局 addedDate DESC + 稳定次级键排序、total、truncated、items.length === 2000、无逐表配额偏斜**；Unicode 名称/tag round-trip |
| T2 | `favorites-ipc.spec.ts` | 13 | 注入样本（SQL 片段/页面别名/settings/user/resource_folders/数字/null/恶意 pageId）→ 对应错误码且 SQL 未执行；favorite-set 入参矩阵；senderFrame 校验（parent 非 null/坏 URL/非白名单 → UNAUTHORIZED，合法放行）；故障注入 db → DATABASE_ERROR 无泄漏；封套形状；**双 preload 加载断言 favoritesList/favoriteSet/onResourceFavoriteChanged 通道与参数、disposer 可用**；**出参契约含 skippedInvalidRows/truncated/total/skippedPageIds**（global.d.ts 经 tsc 链覆盖） |
| T3 | `favorite-set-update.spec.ts` | 12 | §6.4 全矩阵：**audioFolder 请求 → audio 真实行拒绝（反向伪造）**；audio 请求 → audioFolder 真实行拒绝；video↔movie 允许；game↔game/games 允许；animation/videoFolder 请求全拒；同表异身份构造行拒绝（步 9）；RESOURCE_TYPE_MISMATCH（表矛盾行）；version 逐字保持；jsonData 其余键逐键保持；RESOURCE_NOT_FOUND 不建行；timestamp 更新 + 响应/广播 = 库内规范身份；UPDATE 不触页面索引 + 取消后行仍在 |
| T4 | `favorite-service.spec.ts` | 11 | ok:false → reject 且状态不变；IPC reject 同上；commit-after-success；奇偶连点终态（target 序列与 DB 调用序断言）；A 失败 B 照常；跨资源并发；容器本地 reject 零 IPC；末次失败停最后成功值 + toast；Entry 清理后首击回权威态；disposer |
| T5 | `favorites-detail-panel.spec.ts` | 9 | 真实 DetailPanel 挂载：点击调 onToggleFavorite 一次；失败（reject/ok:false 折叠）→ 星标不变；成功 → 响应式翻转（组件无本地写入）；连点 N 次调 N 次（无本地 next 预计算）；容器 item 星标不渲染；无 prop → 兼容 emit 分支；卸载后晚到结果无错；rating/comment 回归 |
| T6 | `favorites-filter.spec.ts` | 13 | **真实链 `resolveFilterConfigs → getFilterFunctions → favoriteStatus(params)`**（不直调手写函数）：FilterItem `{name,count}` 契约、count 只计叶子已收藏、**不出现 filterFactory is not a function**；matchFn 存在性语义；**四语言切换电池**（zh-CN→en→ja→zh-TW 逐一断言：title 更新、item.name 更新、favorites 旧语言 selected/excluded 清空、**tags 等其它筛选状态保持**）；locale watcher 卸载清理；真实 FilterSidebar 挂载 → filter-select → window 事件链 → GRV handleFilterEvent → filteredItems 变化（完整链路，切换语言后仍通过）；与名称/tag/missing 组合；容器卡不显示；文件夹卡隐藏+折叠；实例独立；全程 0 次 sqliteSave* |
| T7 | `favorites-view-sync.spec.ts` | 13 | FavoritesView 四态 + 提示条（含 skippedInvalidRows）；组合筛选；卡片点击 → 精确 ResourceReference query；true 广播 → 防抖重载新卡片真实出现；300ms 多广播合并一次；false → `(身份,id)` 完整键移除（同 id 异身份不误删）；重载失败保列表 + 错误条；卸载清 timer/disposer + 晚到丢弃；GRV 双条件匹配 + extractAllFilters 重算 + 同值幂等；深链全码路径 + 防重 + 守卫链无旁路；CollectionsView 语义回归；SaveData mtime + 临时目录清理 |
| T8 | `favorites-scoped-saver-patch.spec.ts` | 7 | **applyPersistedPatch 专属**（Codex 二場景全覆盖）：快照 rating=1/favorite=false，item 本地改 rating=5 未保存，收 favorite=true 广播补丁 → 快照 = rating=1/favorite=true；随后 saveDirtyResources **仍保存 rating=5**；收藏补丁本身不触发冗余完整保存（同值 diff 抵消）；快照损坏 → 补丁不动快照且未保存修改不被吞（下次全量判脏保存）；resourceId 不存在 → 不建快照；白名单外键（如 rating）→ 整体拒绝；A/B 串行队列行为不回退（复跑既有语义断言） |
| T9 | `favorites-save-preserve.spec.ts` | 22 | **isFavorite 单写入口 / IMMEDIATE 原子性 / 双契约载荷**（真实 sqlite.js 函数 + better-sqlite3 临时文件库）：**A** favorite-set true 后 saveResourceToTable 陈旧普通对象 payload(favorite=false,rating=5) → 终态 true & rating=5；**A-包装** 同场景陈旧 `{id, jsonData:string}` 包装 payload → 终态仍 true & rating=5（v4 失效场景）；**B** 普通保存 rating=5 先、favorite-set true 后 → true & rating=5；**C** 库内 true → 捕获旧 payload(true) → favorite-set false → 普通保存旧 payload → 保持 false；**C-包装** 包装格式旧 payload(true) → 保持 false；**D** savePageResources 陈旧 favorite payload vs 先行 favorite-set → 整页保存后不回退 + 页面索引完整重建；**E** 新资源严格 boolean：true→true；缺失/`"true"`/`1` → false（2 it）；**E-容器** 新建 audioFolder/videoFolder 身份行传严格 true → 强制存 false；**F** 既有行 JSON 损坏：saveResourceToTable → `EXISTING_ROW_CORRUPTED` 不写入；savePageResources → 整事务回滚（其他资源与页面索引不被部分修改）（2 it）；**包装体损坏/解析后非普通对象** → `INVALID_INPUT` 不写库（2 it）；**G** settings/user 保存不经 helper、行为与现状一致；容器既有行历史 isFavorite 被普通保存被动保留；version/timestamp 三元语义保持 + 传入对象与原 jsonData 字符串未被修改（2 it）；**双连接确定性**：连接 A 持 IMMEDIATE 写事务期间，连接 B（busy_timeout=0）写入抛 SQLITE_BUSY 无法插入"读收藏值与写入"之间；A 提交后 B 重试成功，终态 = 最后完成提交的 favorite-set（2 it）；SQLITE_BUSY → 脱敏结构化 `DATABASE_BUSY`（message 无驱动信息）；**连接无泄漏**：成功路径与失败路径（含事务回滚）调用后临时库文件均可删除（Windows 句柄验证）（2 it） |

Codex 修订点 → 测试映射：v3 一 → T3；v3 二 → T8；v3 三 → T6；v3 四 → T0；v3 五 → T1+T2/T7；v3 六 → T1；**v4 一 → T1（损坏 JSON 电池，真实 SQLite，已验收保留）；v4/v5 二 → T9（A–G 竞态、IMMEDIATE 原子性、双契约载荷、双连接、容器新建、连接生命周期）**。

---

## 9. 文件清单与风险

### 9.1 预计新增文件（18）

| # | 文件 | 职责 |
|---|---|---|
| 1 | `electron/database/resource-identity.js` | **集中式规范身份**：IDENTITY_ALIAS_MAP / canonicalResourceIdentity / LEAF_IDENTITIES / CONTAINER_IDENTITIES / identityToTableName（主进程唯一身份判定源） |
| 2 | `electron/database/favorites-repository.js` | favoritesList（pageId 校验、行级验证、(表,id) 去重、全局排序与 2000 上限）+ favorite-set 十步事务；`__setDbFactory` seam；错误脱敏 |
| 3 | `electron/ipc/favorites-handlers.js` | 两通道注册、sender/入参校验、封套、成功广播（isDestroyed 过滤） |
| 4 | `electron/utils/validate-sender-frame.js` | 顶层帧 + URL 白名单校验（folder-window 逻辑独立副本，不改原文件） |
| 5 | `src/services/favoriteService.ts` | desired-state 队列、commit-after-success、失败 reject + toast、广播订阅封装 |
| 6 | `src/utils/favoriteStatus.ts` | 渲染端判定：FAVORITABLE_CANONICAL_TYPES / isFavoritableResourceType / isResourceFavorited / isFavoritableAndFavorited |
| 7 | `src/composables/useFavorites.ts` | pageIds 构建、加载/水合/筛选、防抖重载、订阅生命周期 |
| 8 | `src/pages/FavoritesView.vue` | 收藏中心页面壳 |
| 9–18 | `src/tests/{initialize-database,favorites-repository,favorites-ipc,favorite-set-update,favorite-service,favorites-detail-panel,favorites-filter,favorites-view-sync,favorites-scoped-saver-patch,favorites-save-preserve}.spec.ts` | §8 T0–T9 |

### 9.2 预计修改文件（14）

| # | 文件 | 修改点 |
|---|---|---|
| 1 | `electron/database/sqlite.js` | ① 前置修复：新增并导出 initializeDatabase（§1.2 透传版）；② **isFavorite 单写入口**：新增集中式 `normalizeResourcePayloadForSave` helper（§6.5.2，覆盖普通对象与 `{id, jsonData:string}` 双契约，随导出供测试）；③ saveResourceToTable resource 分支改为 **IMMEDIATE 写事务**（读既有行 + 规范化 + 写入原子完成），settings/user 分支不受影响；④ savePageResources 现有事务改 `.immediate()` 调用并逐资源接入 helper，任一失败整体回滚（页面索引重建语义不变）；⑤ 两函数全路径 **finally 关闭连接**；⑥ SQLITE_BUSY → `DATABASE_BUSY`、其余驱动异常 → `DATABASE_ERROR`（脱敏，不再透传 err.message）。仅字段级最小保护，非整页保存机制重构 |
| 2 | `electron/main.js` | registerFavoritesIpcHandlers 一行注册（initializeDatabase 调用处零改动） |
| 3 | `electron/preload.js` | favoritesList / favoriteSet / onResourceFavoriteChanged（disposer） |
| 4 | `public/preload.js` | 同名同签名三 API |
| 5 | `src/global.d.ts` | §2.8 完整类型（含 **skippedInvalidRows**/truncated/total/skippedPageIds/pageIds/types 与全部错误码） |
| 6 | `src/router/index.ts` | fixedRoutes 增 `/favorites` |
| 7 | `src/App.vue` | 侧边栏 `<li>` + viewConfig.favorites |
| 8 | `src/locales/{zh-CN,zh-TW,en,ja}/views.json` | favorites.{name,description} ×4 |
| 9 | `src/locales/{zh-CN,zh-TW,en,ja}/common.json` | favorites.*（filterTitle/onlyFavorites、空态/错误/重试/提示条含 invalidRows 文案）×4 |
| 10 | `src/configs/filters/filterLibrary.ts` | 新增 favoriteStatus **工厂**（真实契约，唯一实现） |
| 11 | `src/composables/useResourceFilter.ts` | 注入 favorites FilterConfig（带 params.getLabel）+ locale watcher 七步规则 + onFiltersRebuilt 回调参数 |
| 12 | `src/components/DetailPanel.vue` | §5.4 三处（星标 v-if / onToggleFavorite prop / handleFavoriteClick 重写）；rating/comment 不动 |
| 13 | `src/components/GenericResourceView.vue` | 四处小改（生效的第一个 setup return 路径）：on-toggle-favorite 注入；深链消费；favoritesFilterActive 文件夹卡隐藏/折叠；广播订阅/清理（身份+id 双匹配 + extractAllFilters + 文件夹窗口调 applyPersistedPatch） |
| 14 | `src/utils/scopedResourceSaver.ts` | 新增 **applyPersistedPatch(resourceId, patch)**（§5.6.1：白名单仅 isFavorite、旧快照解析、安全失败；不提供 refreshSnapshot） |

### 9.3 明确不修改的敏感文件

CollectionsView.vue、MediaCard.vue（⭐ 只读展示）、GameDetailPanel.vue（死代码不触碰）、FilterSidebar.vue 与 src/types/filter.ts（FilterItem 接口不扩大）、executeGuardedResourceAction.ts、InsertDriveDialogCoordinator.ts、ResourceActionHandlers.ts、electron/window/folder-window.js、resource-table-map.js（只读复用其表名导出；身份判定在新模块）、resource-folder-repository.js、migration-runner.js 与全部既有迁移、SaveManager.ts、CustomPageManager.ts / PageConfigManager.ts（只读消费 getPages）、configs/pages/*.json、nav.json、既有全部测试文件。不新增第三方依赖，不运行 npm install。

### 9.4 回滚策略

新增文件整体删除；14 个修改文件按实施报告 diff 手工反向摘除（禁用 git checkout/restore/reset，工作树含 2–11 阶段未提交修改）。数据层零迁移零清洗：favorite-set UPDATE 写入既有字段合法值，旧代码完全兼容；initializeDatabase 为纯新增导出。IPC/preload/类型随代码一并摘除，无悬挂契约。

### 9.5 Electron 手工验收步骤

1. `npm run electron-dev`：initializeDatabase 修复后正常启动、迁移日志正常；失败路径仅由 T0 自动化覆盖（不在真实 SaveData 上人为构造失败）。
2. 9 个叶子类型页各收藏 1 个资源：星标即时、无整页保存日志风暴；audio 页 AudioFolder 卡与 anime-series 页 VideoFolder 卡详情 → 星标按钮不显示。
3. 完全退出重启 → 收藏保持；取消其一 → 资源仍在。**收藏某资源后立即在详情中修改其评分/备注并保存（普通全对象保存路径）→ 收藏状态不回退**；反向：取消收藏后再保存其它字段 → 仍为未收藏（isFavorite 单写入口人工复核）。
4. 收藏中心：9 类齐现（无容器）；名称/类型/tag 组合筛选；空态/清空；提示条（skipped/truncated/invalidRows 如有）。
5. 新建自定义页并收藏其中资源 → 收藏中心可见、点击跳转该自定义页并弹详情。
6. 点击收藏卡 → 正确页 + 自动详情 + query 清理；详情内启动/播放/阅读 → 拔盘守卫弹窗照常。
7. 分类页"仅看收藏"：仅收藏项；与搜索/tag 叠加；分类文件夹卡隐藏；anime-series 页空态；关闭恢复；**切换四语言各一次**：筛选器标题与条目换语言、favorites 选中态被清除、tags 等其它筛选选中态保持。
8. 文件夹窗口切换子资源收藏 → 主窗口分类页与收藏中心免刷新同步（新收藏出现于收藏中心）；反向同步；连点星标 5 次终态 = 点击意图；随后在文件夹窗口修改同资源其它字段再保存 → 该字段正常入库（快照补丁未吞未保存修改的人工复核）。
9. 收藏中心右键取消 → 卡片即时消失；原分类页资源仍在星标已灭。
10. /collections 合集页照常；中文/日文/emoji 名称与 tag 全流程；四语言无裸 key。

### 9.6 已知风险与非目标

**风险**：R1 **isFavorite 不再是可接受风险**——§6.5 以 IMMEDIATE 写事务实现原子的"读既有收藏值 + 写入"（非原子 SELECT+INSERT 不构成保证，已弃用），收藏字段仅由 favorite-set 修改、普通保存不能覆盖数据库当前收藏状态；整页保存对**其他非收藏字段**的跨窗口并发覆盖（如两窗口同时改同一资源的评分）仍存在，属后续阶段非目标；R2 GRV setup 死代码第二 return（:3993-4042），实施必须落在生效的第一个 return（:3760）路径；R3 extractAllFilters 全局无响应式，收藏计数之外的陈旧不修复；R4 深链新接线，自定义页 + 隐藏页边界依赖 T7 与手工步骤 5；R5 防抖重载为全量拉取（数据集小可接受，出参预留扩展）；R6 全局聚合在收藏行 >2000 时内存排序开销线性增长（量级可接受，已设上限与 truncated 外显）；R7 普通保存对既有损坏行将从"静默覆盖"变为显式失败（EXISTING_ROW_CORRUPTED）——属正确性收紧，但用户可见行为变化需在实施报告中记录；R8 saveResourceToTable / savePageResources 的错误返回从透传 err.message 收紧为脱敏结构化码（DATABASE_BUSY / DATABASE_ERROR / INVALID_INPUT / EXISTING_ROW_CORRUPTED），依赖旧 message 文本的调用方（现网仅以 ok 判定，经 GRV saveData 抛错路径消费）行为需实施时复核并记录。

**非目标**：收藏容器/分类文件夹；MediaCard 卡面一键收藏；收藏排序/置顶/分组；收藏活动记录；推荐收藏加权（阶段 13）；整页保存机制重构；历史 tsc 错误修复；nav.json/resourceTypes.json 孤儿清理；既有 sqlite-* 通道 sender 加固回溯；FilterItem/FilterSidebar 接口扩展。

---

## 10. 裁决与修订记录

### 10.1 v2 轮裁决（维持落定，无待决定项）

| 原编号 | 裁决 | 落点 |
|---|---|---|
| D1 | initializeDatabase 纳入第 12 阶段前置修复 | §1 + T0 + 9.2#1 |
| D2 | videoFolder/animation 与 audioFolder 均为容器不可收藏 | §5.0 四层拦截 + §2.7.3 + §4 + §6.3 |
| D3 | 允许修改 DetailPanel；失败与连点必须正确 | §5.4/§5.5 + T4/T5 |
| D4 | 不修改无消费者的 nav.json | 9.3 |
| D5 | 四语言 i18n 继续，遵守 FilterItem.name 真实接口 | §4.1（v3 依真实工厂契约重设计） |
| D6 | 批准 webContents.send 广播（完整身份、disposer、timer 清理、销毁与晚到测试） | §5.6 + T7 |

### 10.2 v3 轮修订（七项全落定）

favorite-set 规范身份十步校验（§6.2/§6.3 + T3）；applyPersistedPatch 取代 refreshSnapshot（§5.6.1 + T8）；favoriteStatus 真实工厂契约与语言切换七步规则（§4.1 + T6）；runMigrations 事实更正与 CONFIG_ERROR 透传（§1 + T0）；favoritesList 行级验证与 skippedInvalidRows 全契约（§2.7.3/§2.8 + T1/T2/T7）；全局 2000 上限聚合规则（§2.9 + T1）；契约/清单/测试数全表同步（§8/§9）。

### 10.3 v4 轮修订（两项数据正确性阻断点落定）

malformed JSON 安全查询：json_valid COUNT + CASE 保护式候选查询取代裸 json_extract，audioFolder 排除整体移入 JS 行级身份校验，skippedInvalidRows 三分语义（§2.7.3 + T1 真实 SQLite 电池）；isFavorite 单写入口：favorite-set 为唯一权威写入口，sqlite.js 新增 preservePersistedFavorite helper 接入 saveResourceToTable / savePageResources（同事务同连接、损坏行结构化失败回滚、settings/user 不受影响、新行严格 boolean），风险表中 isFavorite 覆盖不再列为可接受风险（§6.5 + T9 + §9.6）。

### 10.4 v5 轮修订（本轮，四项阻断项落定）

普通保存收藏保护原子化：IMMEDIATE 写事务包住"读既有 isFavorite + 写入"，favorite-set / saveResourceToTable / savePageResources 三条写路径经数据库写锁串行化，SQLITE_BUSY 脱敏为 DATABASE_BUSY 并自动回滚（§6.5.1 + T9 双连接测试）；统一载荷规范化 helper 覆盖 `{id, jsonData:string}` 包装契约（解析→继承→重序列化，损坏包装体 INVALID_INPUT 拒写）（§6.5.2 + T9 包装电池）；两保存函数全路径 finally 关闭连接（临时文件可删除性验证）（§6.5.4 + T9）；容器新建规则封口（新容器行强制 false，既有历史值被动保留）（§6.5.3 + T9）。v4 已验收的 malformed JSON 方案（json_valid COUNT + CASE 候选查询、audioFolder 仅 JS 行级排除、skippedInvalidRows 精确语义、真实 SQLite 测试）完整保留。

---

> **v5 报告完成。** 本轮未修改任何项目代码；未访问真实 SaveData；未运行测试；未安装依赖；HEAD 与工作树未提交修改保持原状。等待 Codex 验收。
