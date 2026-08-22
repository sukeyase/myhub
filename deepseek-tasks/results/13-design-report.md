# 第 13 阶段设计报告：统一大类注册表与兼容迁移

- 阶段任务文件：`deepseek-tasks/13-unified-category-registry.md`
- 报告路径：`deepseek-tasks/results/13-design-report.md`
- 报告性质：实施前检查与设计（本轮未修改任何项目代码、未运行任何 git 写命令）
- 检查方式说明：本轮通过远程会话桥接实际读取了项目源代码、数据库迁移、页面配置、两份 preload、`global.d.ts`、`.git` 元数据（HEAD / refs / logs / index / config）。git 状态摘要由 `.git/index` 与工作区文件的 mtime/size 比对得出（详见 §1.1 的方法与局限说明）。**实施轮开始前仍必须在本机实际运行 `git status --short --branch`、`git rev-parse HEAD`、`git remote -v` 复核。**

* * *

## 1\. 当前真实状态盘点

### 1\.1 Git 状态（实际检查结果）

实际读取 `.git` 元数据：

- `HEAD` → `refs/heads/main`；`refs/heads/main` \= `4643cb00e9717c13cdae53de51c5aa62c31c86a2`，**与基线提交完全一致，没有任何本地提交**。
- `logs/HEAD` 仅 4 条：1 条 clone、3 条 `git stash` 产生的 `reset: moving to HEAD`（stash 内部动作，HEAD 未移动）。`ORIG_HEAD` 也是基线提交。存在 `AUTO_MERGE`（f81e7559…）与 `refs/codex/turn-diffs/*` 检查点引用，均为 Codex 工具自身的记录，不影响工作区。
- 安全配置核验（`.git/config` 实读）：`origin.pushurl = DISABLED`、`push.default = nothing`、fetch 地址保留 —— **保护配置完整，未被破坏**。
- 子模块：`green-resources-manager/src/fun-ui`（.gitmodules 指向 fun\-ui 仓库），index 中记录为 gitlink，工作区已展开为普通目录（含自身 `.git`）。

未提交修改摘要（index ↔ 工作区 mtime/size 对比；第 1–12 阶段全部成果均以未提交修改形式存在，**必须原样保留，禁止 reset/checkout/restore/stash/clean**）：

**已跟踪且被修改（节选，src 侧共 40 个）**：`src/App.vue`、`src/router/index.ts`、`src/global.d.ts`、`src/components/GenericResourceView.vue`（165KB→196KB）、`BatchImportDialog.vue`、`ResourcesEditDialog.vue`、`DetailPanel.vue`、`MediaCard.vue`、`BaseView.vue`、`GlobalAudioPlayer.vue`、`src/configs/resources/*.ts`（全部资源类）、`src/configs/resources/base/ResourcesDataBase.ts`、`src/configs/filters/filterLibrary.ts`、`src/composables/useResourceFilter.ts` 等、4 语言 `views.json`/`common.json`、`src/utils/CoverManager.ts`、`ResourceActionHandlers.ts`。

**已跟踪且被修改（electron/根）**：`electron/main.js`、`electron/preload.js`、`electron/database/sqlite.js`、`electron/services/auto-updater.js`、`electron/window/main-window.js`、`public/preload.js`、`package.json`、`package-lock.json`。

**新增未跟踪（节选，src 侧共 146 个）**：`src/services/*`（BatchImportService、favoriteService、ResourceActivityService、ResourceAvailabilityService 等）、`src/composables/useBatchImport.ts`、`useFavorites.ts`、`useResourceFolders.ts` 等、`src/types/`（batch\-import、storageBinding、resourceActivity、resourceReference、ResourceFolder、resourceCardItem）、`src/utils/`（resourceTypeRegistry、scopedResourceSaver、favoriteStatus、resourceRouteReference 等）、`src/pages/FavoritesView.vue`、`FolderWindowPage.vue`、10 个文件夹/收藏相关组件、`src/tests/` 全部约 65 个 spec 与 helpers、`src/fun-ui/` 全目录。

**新增未跟踪（electron 侧）**：`database/migrations/`（index、migration\-runner、001/002/003）、`database/resource-table-map.js`、`resource-identity.js`、`favorites-repository.js`、`resource-folder-repository.js`、`resource-activity.js`、`storage-binding-repository.js`、`ipc/favorites-handlers.js`、`resource-folder-handlers.js`、`storage-handlers.js`、`storage-binding-handlers.js`、`import-scanner-handlers.js`、`services/import-scanner.js`、`storage-resolver.js`、`storage-binding-service.js`、`utils/validate-sender-frame.js`、`resolve-preload-path.js`、`folder-cover-cache.js`、`window/folder-window.js`。

方法局限：mtime/size 对比无法区分“内容真实变化”与“仅触碰时间戳”，且 index 中存在 racily\-clean（size 记 0）条目；上表以“工作区晚于 clone 时间且尺寸不符”为准，与第 12 阶段完成报告的文件清单相互印证一致。实施轮以本机 `git status` 输出为准。

### 1\.2 两套（实为三处）页面/分类事实来源的真实状态

**A. 旧 CustomPageManager（`src/utils/CustomPageManager.ts`）— 休眠但未拆除**

- 持久化位置：`SaveData/Settings/pages.json`（经 `saveManager.readJsonFile/writeJsonFile`）。
- 自定义页 ID 生成规则：`custom-<Date.now()>-<8位hex>`；受保护字段 `id`/`type`/`isDefault` 不可改；`deletePage` 拒绝删默认页，删除自定义页时会调用 `saveManager.deletePageData(id)` 删除 `SaveData/CustomPages/<pageId>` 目录。
- 默认页 11 个：games/software/images/single\-image/videos/anime\-series/novels/websites/audio/other \+ **test\-game**（isDefault:false，遗留测试页）。
- **当前全仓库无任何模块 import 它**（仅 PageConfigManager 的注释提及）。即：代码是孤儿，但老用户存档里可能仍存在 `pages.json` 与 `CustomPages/` 数据，且数据库里可能仍有对应 `custom_..._page` / `test_game_page` 动态表。

**B. 新 JSON 页面配置系统（在用，唯一 UI 事实来源）**

- 配置文件：应用根 `configs/pages/*.json`（10 个页面配置）\+ `pageOrder.json`（fileName/order/isDefault/isHidden）。随安装包以 `extraFiles` 形式分发（package.json build.extraFiles: configs → configs）。
- 加载链：`src/configs/pages/PageConfigLoader.ts`（渲染进程经 `electronAPI.readJsonFile('configs/pages/…')` 读取，相对路径由主进程 file\-utils 解析）→ `src/utils/PageConfigManager.ts`（转成 `PageConfig`，type 取 `resourceTypes[0]`）→ `App.vue`（子菜单渲染、viewConfig 合并）与 `src/router/index.ts`（`createResourceRoute` 动态路由，path\=`/${id}`，name\=id）。
- 可变操作现状：`PageManagementSettings.vue` 支持拖拽排序与隐藏（写回 `pageOrder.json`）；`PageConfigEditor.vue` 直接**覆写页面配置 JSON 本体**（name/icon/description 等），因此“重命名”当前是改静态配置文件，目录里已堆积 10 个 `*.backup.*` 备份文件。“添加新页面”按钮被注释禁用 —— **当前版本实际不能创建自定义页**。
- 隐患：`pageOrder.json` 引用 `gamePage.json`/`imagePage.json`，磁盘文件实为 `GamePage.json`/`ImagePage.json`，仅靠 Windows 大小写不敏感存活。

**C. SQLite 侧第三处事实：动态 `<pageId>_page` 表 \+ 遗留 `pages` 表**

- `electron/database/sqlite.js` 在 4 处用 `` `${pageId.replace(/-/g, '_')}_page` `` 动态派生表名并 `CREATE TABLE IF NOT EXISTS`：`getAllTablesData()`（含硬编码 defaultPageIds 数组，**含 test\-game**）、`getPageData()`、`addResourceToPage()`、`savePageResources()`。页面索引表结构：`(id TEXT PK, resourceType TEXT, resourceId TEXT)`，其中 resourceType 历史上既写过表名（savePageResources 写 dbTableName）也写过类型别名（addResourceToPage 透传）。
- **这 4 处均未做 pageId 白名单校验**。表名虽用双引号包裹，但 pageId 含 `"` 时可逃逸标识符引号 —— 这正是本阶段要消除的 SQL 风险面。第 12 阶段已经在 `favorites-repository.js` 给出正确样板：`PAGE_ID_RE = /^[a-z0-9][a-z0-9-]*$/`、长度 ≤64、`pageIdToPageTableName()` 派生 \+ `tableExists()` 参数化确认，原始 pageId 永不进 SQL。
- 另存在遗留 `pages` 表（id/name/description/icon/addedDate/updatedDate），仅 `getAllTablesData` 创建并读取，无写入方，属第四处半死事实来源。
- 附带记录（非本阶段修复项）：`getResourcesFromJsonTable()` 的 games 分支把 `conditions.developer/publisher/name` 直接拼进 LIKE 字符串，存在注入风险，输入来源为渲染进程。

### 1\.3 页面 ID / 路由 / 资源类型 / 表名全量映射（实测盘点）

| pageId（\=路由 name/path） | 配置文件 | 前端 ResourceType（types/page.ts） | 模型 resourceType 值 | 规范身份（resource\-identity） | 真实资源表 | 页面索引表 |
| --- | --- | --- | --- | --- | --- | --- |
| games | GamePage.json | Game | game | games | games | games\_page |
| software | softwarePage.json | Software | software | software | software | software\_page |
| images | ImagePage.json | Image（resourceTypes:\["Image","Manga"\]） | manga | manga | manga | images\_page |
| single\-image | singleImagePage.json | SingleImage | single\-image | singleImage | singleImage | single\_image\_page |
| videos | videoPage.json | Video | movie | video | video | videos\_page |
| anime\-series | animePage.json | Anime | animation | videoFolder | videoFolder | anime\_series\_page |
| novels | novelPage.json | Novel | novel | novel | novel | novels\_page |
| websites | websitePage.json | Website | website | website | website | websites\_page |
| audio | audioPage.json | Audio | audio / audioFolder | audio / audioFolder | audio（共表） | audio\_page |
| other | otherPage.json | Other | other | other | other | other\_page |
| test\-game（遗留） | 无 JSON 配置 | Game | game | games | games | test\_game\_page |

三层类型体系（必须区分，不得混用）：

1. 前端页面级 `ResourceType`（PascalCase 10 个，`src/types/page.ts` RESOURCE\_TYPES）；
2. 资源模型 `resourceType` 值（`PRODUCTION_RESOURCE_CLASS_MAP` 的 resourceTypeValue：game/software/manga/single\-image/movie/animation/novel/audio/audioFolder/website/other，另有旧别名 singleImage/video/videoFolder 由 `resourceTypeRegistry.ts` 兼容）；
3. 主进程规范身份（`resource-identity.js` IDENTITY\_ALIAS\_MAP → 11 个身份：9 个叶子 LEAF\_IDENTITIES \+ audioFolder/videoFolder 容器身份；身份 ≠ 表名，audio 与 audioFolder 共 audio 表）。

### 1\.4 数据库与迁移现状

- 迁移框架（第 2 阶段建立，实读确认）：`PRAGMA user_version` 为唯一权威版本；`migrations/index.js` 注册 `MIGRATIONS = [001-initial-baseline, 002-resource-activity, 003-resource-folders]`，**当前最高版本 3**；`migration-runner.js` 做重复/乱序/断档/超版本校验，待执行迁移前用 SQLite backup API 建一致性备份（默认 `SaveData/Backups/backup-v{from}-to-v{to}-<ts>.db`，完整性校验后保留），每条迁移在独立事务中执行 `up` \+ 可选 `validate` \+ 写 user\_version，失败自动回滚、保留备份，返回结构化结果（ok / CONFIG\_ERROR / BACKUP\_FAILED / MIGRATION\_FAILED）。`sqlite.js#initializeDatabase()` 在 `main.js` app.whenReady 第 0 步调用，失败弹窗并退出。
- 既有表：10 个资源表（id/jsonData/timestamp/version）、settings、user、achievements、resource\_activity（002）、resource\_folders（003：id/pageId/resourceType/jsonData/timestamp/version \+ idx\_resource\_folders\_page）、遗留 pages 表、若干动态 `_page` 表。
- 表名安全：`resource-table-map.js` 提供 `RESOURCE_TABLES` 白名单（10 表）、`RESOURCE_TYPE_TO_TABLE`、`resolveTableName()`（别名归一 \+ 双重白名单校验）、`isAllowedTableName()`（含 settings/user 特例）。`sqlite.js` 的资源表访问已全部走它；**动态页面表是唯一未收白名单的口子**（见 §1.2C）。

### 1\.5 既有 Repository / IPC / preload / 类型链路基线（本阶段的实现样板）

第 12 阶段 `favorites-repository.js` \+ `favorites-handlers.js` 是经过验收的完整样板，本阶段直接复刻其模式：

- Repository：`__setDbFactory/__resetDbFactory` 测试注入 seam（测试禁止访问真实 SaveData）；`PUBLIC_ERROR_CODES` 白名单 \+ `fail(code)` 脱敏（未知异常折叠为 DATABASE\_ERROR，`SQLITE_BUSY` → DATABASE\_BUSY，绝不透传驱动 err.message）；写路径用 `db.transaction(...).immediate()`（IMMEDIATE 写事务，SELECT\-校验\-UPDATE 原子）；`finally` 中关连接。
- IPC：`registerXxxIpcHandlers(ipcMain, deps)`，每通道先 `validateSenderFrame(event)`（`utils/validate-sender-frame.js`：顶层帧 \+ dev 仅 localhost:5173 \+ prod 仅同路径 file:），未授权返回 `{ ok:false, code:'UNAUTHORIZED' }`；写成功后向所有存活窗口广播（`resource-favorite-changed` 先例）。
- preload：**两份都要同步** —— `electron/preload.js`（主窗口/文件夹窗口，经 `resolve-preload-path.js` 解析）与 `public/preload.js`（同名 API 子集副本）。第 12 阶段两份均已加 favoritesList/favoriteSet/onResourceFavoriteChanged，`src/tests/preload-contract.spec.ts` 对两份 preload 做契约测试。
- 类型：`src/global.d.ts` 中 electronAPI 接口逐通道声明（含错误码注释）。
- 返回封套统一：`{ ok: true, data? } | { ok: false, code, message }`。
- 测试基线（README 记录 \+ 第 12 阶段验收）：369 个测试文件、1329 个测试（1328 passed / 1 skipped）、构建通过；全量 tsc 有历史遗留诊断，第 22 阶段前**不得新增诊断**。

### 1\.6 问题清单（本阶段要解决的 / 记录在案的）

| \# | 问题 | 本阶段处理 |
| --- | --- | --- |
| P1 | 页面/分类元数据存在 3\+ 处事实来源（configs JSON、休眠 pages.json、DB pages 表、硬编码 defaultPageIds） | 建唯一分类注册表（categories 表），元数据归一；七类旧来源逐项迁移设计见 §4.3 |
| P2 | 动态 `<pageId>_page` 表名在 sqlite.js 4 处无白名单校验 | 新代码零动态表；旧 4 处加 PAGE\_ID\_RE 校验（**Codex 已裁决：本阶段实施**，见 §7.4） |
| P3 | 重命名 \= 覆写静态配置 JSON，且改名会破坏“配置即默认值” | 注册表分离“稳定 ID/不可变”与“可变显示元数据”；现有自定义名称经一次性导入迁入注册表（§4.3\-S1） |
| P4 | 自定义页会生成动态 SQL 表（旧机制）且当前 UI 已禁用创建 | 自定义分类走 categories \+ category\_members，两张固定表；旧动态表成员关系迁入 category\_members（§4.3\-S5/S6） |
| P5 | test\-game 遗留页 id 不符自定义白名单 | 按 §4.5 安全映射：无真实成员则跳过，有则生成合法 custom\-\* 新 id 并记录来源映射（**Codex 已裁决：不得按原方案直接导入**） |
| P6 | `pageOrder.json` 文件名大小写不一致、games 分支 LIKE 拼接注入 | 记录在案，不在本阶段修（§11）；S2 导入按大小写不敏感匹配文件名规避前者影响 |

## 2\. 唯一分类注册表数据模型

### 2\.1 设计原则

- **稳定 ID 不可变**：系统分类 id 沿用现有 pageId（games/software/…/other），与路由、页面索引表派生名、现有数据完全对齐；重命名只改 displayName，**永不**改 id、路由、表名、资源类型。
- **显示元数据可变**：displayName/icon/color/description/sortOrder/isHidden 全部可变，带乐观并发版本号。
- **自定义分类零动态表**：只写 categories \+ category\_members 两张固定表；一个资源可属多个自定义分类；删除分类只删关系。
- **本阶段只做数据层与接口**：不改任何 UI/导航/路由读取路径，旧页面加载行为零回归。

### 2\.2 表结构（迁移 004 建表 DDL，共 5 张新表）

```sql
CREATE TABLE IF NOT EXISTS categories (
  id                   TEXT PRIMARY KEY,                -- 稳定不可变 ID（validateCategoryId，见 §7.2）
  kind                 TEXT NOT NULL CHECK (kind IN ('system','custom')),
  displayName          TEXT NOT NULL,                   -- 可变显示名（NFC 规范化后存储）
  nameKey              TEXT NOT NULL UNIQUE,            -- 唯一键 = NFC(trim(displayName)).toLowerCase()
  icon                 TEXT NOT NULL DEFAULT '',
  color                TEXT NOT NULL DEFAULT '',        -- '' 或 #RRGGBB
  description          TEXT NOT NULL DEFAULT '',
  allowedResourceTypes TEXT NOT NULL DEFAULT '[]',      -- JSON 数组，元素为规范身份（§7.3）
  sortOrder            INTEGER NOT NULL,
  isHidden             INTEGER NOT NULL DEFAULT 0,
  version              INTEGER NOT NULL DEFAULT 1,      -- 乐观并发计数器
  createdAt            TEXT NOT NULL,
  updatedAt            TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_categories_order ON categories(sortOrder);

CREATE TABLE IF NOT EXISTS category_members (
  categoryId   TEXT NOT NULL,
  resourceType TEXT NOT NULL,      -- 规范身份（写入前经 canonicalResourceIdentity 归一）
  resourceId   TEXT NOT NULL,
  addedAt      TEXT NOT NULL,
  PRIMARY KEY (categoryId, resourceType, resourceId)
);

CREATE INDEX IF NOT EXISTS idx_category_members_resource
  ON category_members(resourceType, resourceId);

-- 遗留导入逻辑单元（§4.4）：同一旧 pageId 跨 S3/S4/S5/S6 只对应一个单元、至多一个分类
CREATE TABLE IF NOT EXISTS category_legacy_units (
  legacyPageKey TEXT PRIMARY KEY,   -- 逻辑单元键 = 旧 pageId（trim 后原文；参数化存取，永不进 SQL 标识符）
  unitKind      TEXT NOT NULL CHECK (unitKind IN ('system','custom','legacy-alias')),
  categoryId    TEXT,               -- 目标分类；skipped/failed 可为 NULL；tombstone 保留历史值
  status        TEXT NOT NULL CHECK (status IN ('imported','partial','skipped','failed','tombstone')),
  detail        TEXT NOT NULL DEFAULT '{}',  -- JSON：计数与原因码（不含路径/用户输入回显）
  createdAt     TEXT NOT NULL,
  updatedAt     TEXT NOT NULL
);

-- 一个分类至多归属一个逻辑单元（反向唯一）
CREATE UNIQUE INDEX IF NOT EXISTS idx_legacy_units_category
  ON category_legacy_units(categoryId) WHERE categoryId IS NOT NULL;

-- 单元内每个具体来源的消耗记录（只读扫描的幂等依据）
CREATE TABLE IF NOT EXISTS category_legacy_sources (
  legacyPageKey TEXT NOT NULL,
  sourceKind    TEXT NOT NULL CHECK (sourceKind IN (
    'page-config','page-order','settings-pages-json',
    'sqlite-pages-table','page-index-members','page-data-json','custom-pages-dir')),
  status        TEXT NOT NULL CHECK (status IN ('consumed','skipped','failed')),
  detail        TEXT NOT NULL DEFAULT '{}',
  updatedAt     TEXT NOT NULL,
  PRIMARY KEY (legacyPageKey, sourceKind)
);

-- 尚未进入资源表的旧成员：不丢弃，留待后续幂等补齐（§4.6）
CREATE TABLE IF NOT EXISTS category_pending_members (
  categoryId    TEXT NOT NULL,
  resourceType  TEXT NOT NULL,     -- 规范身份
  resourceId    TEXT NOT NULL,
  reason        TEXT NOT NULL CHECK (reason IN ('RESOURCE_NOT_FOUND','TYPE_MISMATCH')),
  legacyPageKey TEXT NOT NULL,     -- 来源单元（追溯与 tombstone 清理）
  firstSeenAt   TEXT NOT NULL,
  lastTriedAt   TEXT NOT NULL,
  PRIMARY KEY (categoryId, resourceType, resourceId)
);

CREATE INDEX IF NOT EXISTS idx_category_pending_by_unit
  ON category_pending_members(legacyPageKey);
```

说明：

- 不启用 SQLite 外键（项目现有连接均未开 `PRAGMA foreign_keys`，行为保持一致）；引用完整性由 Repository 事务保证：删除分类时同事务删 category\_members、删 category\_pending\_members、将对应逻辑单元置为 tombstone（§4.4）。
- `nameKey` 承载显示名唯一性（Unicode 规则见 §3.3）；UNIQUE 索引让并发写在 DB 层兜底（冲突折叠为 `CATEGORY_NAME_TAKEN`）。
- `category_members.resourceType` 存**规范身份**，读写两端都经 `canonicalResourceIdentity` 归一，天然兼容 `audio`/`audioFolder`、`animation`/`videoFolder` 等既有别名。
- 系统分类**不**在 category\_members 中物化成员：系统分类资源集合继续等于现有页面数据（`<pageId>_page` 索引 \+ 资源表），注册表只接管元数据；避免与 savePageResources “清空重建”式索引双写冲突，系统成员关系不丢失。category\_members 仅存自定义分类成员（含从旧来源迁入的）。
- 三张 legacy 表共同保证：同一旧 pageId 多来源只生成一个分类、重启不重做、删除不复活（即使新来源后出现）、失败可重试、缺失成员不永久丢弃（完整状态机见 §4.4–§4.6）。

### 2\.3 系统分类种子（SYSTEM\_CATEGORY\_SEED，冻结常量）

| id | displayName（默认） | icon | 默认 order | allowedResourceTypes |
| --- | --- | --- | --- | --- |
| games | 游戏 | 🎮 | 1 | \["games"\] |
| software | 软件 | 💾 | 2 | \["software"\] |
| images | 漫画 | 🖼️ | 3 | \["manga"\] |
| single\-image | 单图 | 🖼️ | 4 | \["singleImage"\] |
| videos | 电影 | 🎬 | 5 | \["video"\] |
| anime\-series | 番剧 | 📺 | 6 | \["videoFolder"\] |
| novels | 小说 | 📚 | 7 | \["novel"\] |
| websites | 网站 | 🌐 | 8 | \["website"\] |
| audio | 声音 | 🎵 | 9 | \["audio","audioFolder"\] |
| other | 其它 | 📦 | 10 | \["other"\] |

种子为主进程内冻结常量（不在迁移时读 configs JSON —— 迁移必须确定性、不依赖运行环境文件）。description 取自现有页面 JSON 的默认描述文案。`恢复默认` 操作也从该常量取值。

* * *

## 3\. 系统分类与自定义分类约束

### 3\.1 能力矩阵

| 操作 | 系统分类（kind\='system'） | 自定义分类（kind\='custom'） |
| --- | --- | --- |
| 重命名 displayName / 改 icon / color / description | ✅（不改 id） | ✅ |
| 排序 sortOrder | ✅ | ✅ |
| 隐藏 isHidden | ✅ | ✅ |
| 恢复默认（displayName/icon/color/description → 种子值） | ✅ category\-reset\-system | ❌（SYSTEM\_ONLY\_OPERATION） |
| 创建 | ❌（仅迁移种子/启动补种） | ✅ category\-create |
| 删除 | ❌（SYSTEM\_CATEGORY\_UNDELETABLE） | ✅（同事务级联删成员关系，绝不删资源/文件） |
| 修改 id / kind | ❌ 永远不可（INVALID\_INPUT） | ❌ 永远不可 |
| 修改 allowedResourceTypes | ❌（系统分类由种子决定） | ✅（仅可设白名单内身份） |
| 成员写入 category\_members | ❌ 本阶段不物化（见 §2.2） | ✅ |

### 3\.2 自定义分类 ID 规则

- **由主进程生成，客户端不得指定**：`custom-<Date.now()>-<8位随机hex>`（沿用旧 CustomPageManager 规则，保证旧自定义页 id 可原样导入同一命名空间）。
- 校验正则：`^custom-[0-9]{10,16}-[0-9a-f]{8}$`，且总长 ≤ 64；同时满足既有 `PAGE_ID_RE = /^[a-z0-9][a-z0-9-]*$/`（favorites 已用它约束 pageId），保证未来任何按 pageId 派生的路径都安全。
- 系统分类 id 校验：必须 ∈ SYSTEM\_CATEGORY\_SEED 的 10 个 id 集合。
- 任何 id 入参在进任何 SQL 前必须通过上述白名单校验（参数化绑定 \+ 白名单双保险；id 永不拼接进 SQL 文本）。

### 3\.3 显示名与元数据校验（Unicode 规则）

- displayName：`String` → NFC 规范化 → trim；长度按 Unicode code point 计 1–50；拒绝含 C0/C1 控制字符与换行（正则 `/[\u0000-\u001F\u007F-\u009F]/`）；允许中文/emoji/空格。
- nameKey \= `NFC(trim(displayName)).toLowerCase()`；**全表唯一（系统\+自定义共用一个命名空间）**；冲突 → `CATEGORY_NAME_TAKEN`。大小写不敏感仅影响 ASCII/有大小写映射的字符，中文不受影响。
- icon：NFC \+ trim，长度 ≤ 16 code points，同样拒绝控制字符；允许空串（前端回退默认图标）。
- color：`''` 或 `^#[0-9a-fA-F]{6}$`，否则 INVALID\_INPUT。
- description：NFC，长度 ≤ 500 code points，拒绝控制字符（保留 `\n` 可读性？——不保留，与单行 UI 一致，`\n` 一并拒绝）。
- allowedResourceTypes：数组，每个元素经 `canonicalResourceIdentity` 归一，必须 ∈ §7.3 身份白名单；去重；长度 ≤ 11；空数组含义为“不限类型”。
- isHidden：严格 boolean；sortOrder：非负整数。
- 所有校验失败统一 `INVALID_INPUT`（不回显用户输入内容，避免日志/错误泄露）。

* * *

## 4\. 分类成员关系与兼容迁移

### 4\.1 成员关系语义

- `category-members-add`：批量 `{ categoryId, members: [{resourceType, resourceId}] }`，单事务原子写入；逐条校验：categoryId 先过 `validateCategoryId`（§7.2，test\-game 等遗留 id 直接 INVALID\_INPUT）且存在、kind\='custom'；resourceType 归一后在身份白名单；resourceId 非空字符串 ≤256；**资源存在性校验**：`identityToTableName(identity)` 得白名单表名后 `SELECT 1 FROM "<表>" WHERE id = ?`（参数化），不存在 → 整批回滚 `RESOURCE_NOT_FOUND`（运行时 API 严格拒绝，**不写入 pending**，pending 仅属遗留导入链路 §4.6）。已存在成员幂等（`INSERT OR IGNORE`，返回 addedCount/duplicateCount）。批量上限 500 条/次。
- `category-members-remove`：同构，删除不存在的关系计入 missingCount，不报错；整批单事务。
- 多分类：PK(categoryId,resourceType,resourceId) 只约束“同一分类内不重复”，同一资源加入任意多个自定义分类天然成立。
- 删除分类（category\-delete）：单事务内依次 `DELETE FROM category_members WHERE categoryId=?` → `DELETE FROM category_pending_members WHERE categoryId=?` → 对应逻辑单元置 tombstone（§4.4） → `DELETE FROM categories WHERE id=? AND kind='custom' AND version=?`；**绝不触碰资源表、resource\_folders、`_page` 表或磁盘文件**。
- 资源被删除后的悬挂成员（**Codex 已裁决：读时过滤**）：`category-members-list` 逐行回查资源表，缺失行计入 `skippedOrphans` 并跳过，不修改数据；本阶段不改动 `deleteResourceFromTable`。分页遍历时孤儿行仍推进游标（§6.1），不会造成死循环。
- audio/audioFolder 共表边界：成员校验中“资源存在”只证明 id 在表中；身份一致性再校验一步——读出该行 jsonData 的 `resourceType`（缺失时用 `TABLE_LEGACY_DEFAULT_TYPE[表]`），归一后必须与请求身份相符（audio 表里 audioFolder 行不可按 audio 身份加入，反之亦然），不符 → `RESOURCE_TYPE_MISMATCH`。与 favorites `setFavorite` 步骤 6–9 同构，同样适用于 videoFolder。

### 4\.2 Schema 迁移：`004-category-registry.js`

```
version: 4, name: 'category-registry'
up(db):
  1. CREATE TABLE IF NOT EXISTS categories …（§2.2 DDL）
  2. CREATE TABLE IF NOT EXISTS category_members …
  3. CREATE TABLE IF NOT EXISTS category_legacy_units …
  4. CREATE TABLE IF NOT EXISTS category_legacy_sources …
  5. CREATE TABLE IF NOT EXISTS category_pending_members …
  6. 全部 CREATE INDEX IF NOT EXISTS / UNIQUE 索引（含 idx_legacy_units_category 部分唯一索引）
  7. 种子：对 SYSTEM_CATEGORY_SEED 逐行 INSERT OR IGNORE（已存在行绝不覆盖）
validate(db):
  - PRAGMA table_info 校验 5 张新表必需列全集
  - sqlite_master 校验全部索引存在
  - SELECT COUNT(*) FROM categories WHERE kind='system' 恰为 10，且 id 集合与种子一致
  - 新表集合与 CATEGORY_TABLES 常量（§7.1）逐一对应
  - 复用 003 模式校验 10 个既有资源表 + resource_folders + resource_activity 完好
```

- 幂等性双保险：migration\-runner 靠 user\_version 保证只执行一次；up 本身全部 IF NOT EXISTS / INSERT OR IGNORE，被手工重放也无副作用。
- **迁移 004 不读任何 SaveData / configs 文件**（迁移必须确定性可重放）；旧数据读取全部在 §4.3–§4.6 的运行时导入步骤完成。迁移不删任何旧表（`pages` 表、动态 `_page` 表全部原样保留）。
- `migrations/index.js` 尾部追加注册 004（严格升序声明）。

### 4\.3 旧分类数据来源全量清单与逐项迁移设计（7 项）

运行时导入步骤 `importLegacySources()`（`electron/database/category-legacy-import.js`，`main.js` 在 `initializeDatabase()` 成功后调用；扫描到的每个旧 pageId 先归入 §4.4 的逻辑导入单元再处理；测试可注入 `{ saveDataDir, appConfigDir, now }`）。总览：

| \# | 来源 | 真实用途（实测） | 是否迁移 | 迁移字段 | 优先级 | 无法读取/不存在时 |
| --- | --- | --- | --- | --- | --- | --- |
| S1 | `configs/pages/*.json`（当前生效） | 在用页面配置：id/name/icon/description/resourceTypes \+ 视图配置；用户经 PageConfigEditor 改名即覆写此文件（如“单图喵”） | ✅ 系统分类显示元数据 | name→displayName、icon→icon、description→description、resourceTypes→allowedResourceTypes（经生产映射归一为身份） | 系统显示元数据**最高** | 单元/来源记 failed 可重试；单文件损坏仅该 pageId 回退种子默认 |
| S2 | `configs/pages/pageOrder.json`（当前生效） | 在用页面顺序/隐藏：fileName/order/isDefault/isHidden | ✅ 系统 sortOrder/isHidden | order→sortOrder、isHidden→isHidden；fileName→pageId 经读取对应配置文件的 id 字段（**大小写不敏感**匹配，规避 P6） | 高于种子默认 | failed 可重试；缺条目的页面用种子顺序 |
| S3 | `SaveData/Settings/pages.json`（旧 CustomPageManager） | 休眠遗留页面列表：默认页副本 \+ custom\-\* 自定义页 \+ test\-game | ✅ custom\-\* 条目 →自定义分类；test\-game/其他非白名单 id 走 §4.5（同一单元机制） | name/icon/description、type→allowedResourceTypes（前端 ResourceType→身份）、order→sortOrder（\+100 偏移置于系统分类之后） | 自定义元数据**第一** | 不存在 → 无此来源；损坏 → 相关单元 failed 可重试 |
| S4 | SQLite `pages` 表（遗留） | 更早期页面元数据表（id/name/description/icon/addedDate），当前代码只建/读不写 | ✅ 仅补 S3 未覆盖的 custom\-\*/非白名单 id（同单元内合并） | name/description/icon；addedDate→createdAt 参考 | 自定义元数据**第二**（同单元已由 S3 供元数据则 source 行记 skipped:SUPERSEDED） | 表不存在 → 无此来源 |
| S5 | 动态 `<pageId>_page` 表 | 页面成员索引：系统页**在用**；custom\-\*/test\-game 页为遗留真实成员关系 | 系统单元：**不复制**（事实来源保持 `_page` 表，见 §2.2，成员关系不丢失）；custom/legacy\-alias 单元：✅ → category\_members（可恢复缺失者 → pending，§4.6） | resourceType（历史值兼容表名与别名，经 canonicalResourceIdentity 归一）、resourceId；addedAt\=导入时刻 | 自定义成员来源之一（与 S6 并集去重） | 表不存在 → 此来源成员 0 |
| S6 | `SaveData/pages/<pageId>.json` | SaveManager 旧统一页面数据文件（完整资源对象数组，loadPageData/savePageData 路径） | custom/legacy\-alias 单元：✅ 仅提取成员对 (resourceType,resourceId)；**资源对象本体不迁移**（资源数据迁移是既有 DatabaseView 迁移工具的职责） | 每个对象的 resourceType（归一）\+ id | 自定义成员来源之二（与 S5 并集去重） | 不存在 → 此来源成员 0；损坏 → 该单元 failed 可重试 |
| S7 | `SaveData/CustomPages/<pageId>/` | CustomPageManager 每页数据目录（封面等杂项，格式不定） | ❌ 不解析、不迁移、不删除 | — | — | 仅在单元 detail 中记录目录存在与否（source 行 skipped，informational），供用户手工处理 |

**冲突与优先级规则（逐条；均以 §4.4 逻辑单元为粒度）**：

1. 系统单元（10 个 id）：displayName/icon/description ← S1；sortOrder/isHidden ← S2；S3/S4 中出现的同 id 条目一律忽略（source 行记 skipped，原因 `SYSTEM_HANDLED_BY_ACTIVE_CONFIG`）——S1/S2 是当前生效系统，S3 是休眠副本。系统单元的 S5/S6 不读。
2. 自定义单元元数据：S3 \> S4。同单元两处都有 → 整条取 S3，S4 的 source 行记 skipped(`SUPERSEDED_BY_SETTINGS_PAGES`)；仅 S4 有 → 取 S4。
3. 自定义单元成员：S5 ∪ S6 并集，去重键 \= `归一身份::resourceId`；每条过 §4.1 存在性 \+ 身份一致性校验：通过 → category\_members；**可恢复缺失（RESOURCE\_NOT\_FOUND / TYPE\_MISMATCH）→ category\_pending\_members，不丢弃**（§4.6）；仅身份/resourceId 本身非法才计入 detail.skippedUnrecoverable；**源文件永远不动**。
4. **元数据、成员、pending、状态是一个导入单元的同一事务**：categories 行 \+ 通过校验的 category\_members 行 \+ category\_pending\_members 行 \+ 单元行 \+ 本轮 source 行在**同一 IMMEDIATE 事务**内提交——不允许“迁了分类名称、丢了成员关系”的半态；失败语义见 §4.4 事务协议（回滚后独立短事务记 failed）。
5. 只有元数据、零成员的 custom\-\* 单元：**仍导入**（用户建过的分类本身是数据）。legacy\-alias 单元（test\-game 类）例外——零有效成员且零 pending 候选则 skipped（§4.5）。
6. nameKey 冲突：导入顺序确定（先系统 10 个应用 S1/S2 → S3 按文件内顺序 → S4 按 addedDate ASC、同刻按 id ASC）；后来者冲突 → displayName 追加后缀 `·<id 末 4 位>` 重试一次；再冲突 → 该单元记 failed(`NAME_CONFLICT`)。
7. 系统单元显示元数据为**一次性应用**：S1/S2 应用成功后 source 行记 `consumed`（单元行 status\='imported'，categoryId\=pageId）；此后任何启动都不再用 configs JSON 覆写注册表——用户经新 IPC 改的名字不会被冲掉。

### 4\.4 legacy 导入逻辑单元与持久化状态机（category\_legacy\_units / category\_legacy\_sources）

**逻辑单元（import unit）**：同一旧 pageId 可能同时出现在 S3、S4、S5、S6（及 S7 目录）——这些来源**必须归入同一个逻辑单元**，至多产生一个 categoryId。

- 单元键 `legacyPageKey` \= 旧 pageId（trim 后原文，大小写敏感；仅作为参数化列值，永不拼进 SQL 标识符）。扫描任一来源发现的 pageId 先映射到单元，再处理。
- `unitKind` 判定：∈ 10 个系统 id → `system`；匹配 `^custom-[0-9]{10,16}-[0-9a-f]{8}$` → `custom`；其余能通过 `validateLegacySourcePageId`（§7.2）→ `legacy-alias`（含 test\-game）；连 legacy 校验都不过的 id → 建单元直接 skipped(`INVALID_LEGACY_ID`)，**绝不用其派生任何表名、不扫其 S5/S6**。
- 反向唯一：`idx_legacy_units_category` 保证一个分类至多属于一个单元；单元内多来源共享同一 categoryId。
- **系统单元（S1/S2 规则）**：10 个系统 pageId 各自一个单元，`unitKind='system'`，categoryId\=pageId（种子已建）；来源 `page-config`/`page-order` 各消耗一次（显示元数据一次性应用）；同 id 的 S3/S4 条目记 source 行 skipped(`SYSTEM_HANDLED_BY_ACTIVE_CONFIG`)；系统单元不扫 S5/S6（成员事实源保持 `_page` 表）；系统分类不可删 → 系统单元永不进入 tombstone。

**单元状态转换**：

```
(无记录) --扫描发现任一来源--> [处理中，事务内]
  ├─ 成功且无 pending 成员 ──→ imported
  ├─ 成功但存在 pending 成员 ─→ partial
  ├─ 无可导数据 / 系统副本 / INVALID_LEGACY_ID / test-game 零真实成员 ─→ skipped
  └─ 业务异常（事务整体回滚后，独立短事务记录）─→ failed
failed  --下次启动重试--> imported | partial | skipped | failed
partial --pending 清零（§4.6 补齐）--> imported
imported | partial --用户删除分类--> tombstone（终态）
skipped --发现尚无 source 记录的新来源--> 重新评估（非终态）
tombstone --> 终态：任何来源（**含删除之后才出现的新来源**）一律只记 source 行
            skipped(TOMBSTONED)，不建分类、不写成员、不写 pending
```

**每次启动的扫描协议**（`importLegacySources()`，`main.js` 在 initializeDatabase 成功后调用）：枚举候选来源（只读：文件存在性/表存在性检查，开销极小）；对每个 `(legacyPageKey, sourceKind)`：单元为 tombstone → 记 skipped(TOMBSTONED) 后跳过；source 行已 `consumed`/`skipped` → 跳过（**不重复导入**）；`failed` 或无记录 → 处理。处理以单元为粒度合并该单元本轮待处理的全部来源。

**事务协议（失败语义修正）**，每单元：

1. 读阶段（写事务外）：采集各来源、按 §4.3 优先级合并、逐成员预校验，生成导入计划。
2. **IMMEDIATE 事务 ①**：categories 行 \+ 全部通过校验的 category\_members 行 \+ category\_pending\_members 行 \+ 单元行（imported/partial/skipped）\+ 本轮全部 source 行（consumed/skipped）——**同一事务提交，任意业务错误抛出 → 全部回滚**，不留任何半态（包括状态行）。
3. 回滚完成后，**独立短 IMMEDIATE 事务 ②**：upsert 单元行 status\='failed' \+ 失败来源 source 行 status\='failed'（含原因码）。
4. 若事务 ② 本身也失败：仅 console.error 记录脱敏日志（错误码，不含路径/SQL），不再重试写状态；下次启动扫描时该单元无记录/旧状态 → 自然重新发现并重试（整体幂等，不丢数据不重复）。
5. 对应自动化测试：“业务回滚但 failed 状态成功保存”与“事务 ② 也失败仅日志”均在 §9 T16 覆盖。

**删除防复活（单元级）**：`deleteCategory` 成功事务内：删 category\_members → 删 category\_pending\_members → `UPDATE category_legacy_units SET status='tombstone', updatedAt=? WHERE categoryId=?` → 删 categories 行。tombstone 作用于**整个逻辑单元**（以 legacyPageKey 为键）：即使删除后某个旧来源才首次出现（如用户事后恢复了旧 `SaveData/pages/<id>.json`），扫描命中同一 legacyPageKey → 直接 skipped(TOMBSTONED)，**分类不复活、成员不回写**。无单元归属的手建分类删除时无需 tombstone（无 legacy 来源可复活）。

**可测试性**：两张状态表可经注入 db 直接断言；`importLegacySources(options)` 接受 `{ saveDataDir, appConfigDir, now }`；返回结构化报告 `{ units: {imported, partial, skipped, failed, tombstoned}, members: {added, pending, skippedUnrecoverable}, sources: {consumed, skipped, failed} }`；repository 提供只读 `getLegacyUnits()` / `getLegacySourceEntries()`（测试与完成报告用，不暴露为 IPC）。

### 4\.5 test\-game 与非白名单遗留 pageId 的安全映射（按逻辑单元处理）

- 适用对象：`unitKind='legacy-alias'` 的单元（既非系统 id、又不匹配 custom\-\* 正则）。现网已知实例：`test-game`；规则防御性覆盖任何手改/异常 id。**此类 id 只能作为 legacyPageKey/sourceId 存在，永不作为 categories.id，也永不被任何 IPC 接受为 categoryId**（validateCategoryId 拒绝 → INVALID\_INPUT，§7.2）。
- **多来源同单元**：test\-game 同时出现在 S3 条目、`test_game_page` 表（S5）、`SaveData/pages/test-game.json`（S6）时，全部归入 legacyPageKey\='test\-game' 这一个单元 → **至多生成一个合法 custom\-* 分类*\*（反向唯一索引兜底）。
- **真实数据判定**：validMembers \= S5 ∪ S6 成员经存在性 \+ 身份校验后的数量，pendingCandidates \= 可恢复缺失成员数（§4.6）。`validMembers == 0 且 pendingCandidates == 0` → 单元 skipped(`NO_REAL_DATA`)，**不建分类**——只有空 `test_game_page` 表或默认配置痕迹的用户，升级后**不会**凭空出现“测试游戏”分类。（skipped 非终态：若之后扫描到新来源且单元未 tombstone，可重新评估。）
- `validMembers ≥ 1 或 pendingCandidates ≥ 1` → 生成合法新 id `custom-<导入时刻>-<hex8>`（过 §3.2/§7.2 白名单）；displayName 取 S3 条目 name（如“测试游戏”），否则用 pageId 字面值（均过 §3.3 校验与冲突后缀规则）；kind\='custom'；有效成员入 category\_members、可恢复缺失成员入 category\_pending\_members；单元行 `legacyPageKey='test-game', categoryId=新 id, status=imported|partial` 保存来源映射，可追溯且幂等。
- 危险遗留 id（连 `validateLegacySourcePageId` 都不过，如含 `"` 或超长）：建单元直接 skipped(`INVALID_LEGACY_ID`)，**不派生任何 `_page` 表名、不读其 S5/S6**。
- 原 `test_game_page` 表、S6 文件、S3 条目一概不动；tombstone/重试/删除防复活语义完全同 §4.4（按单元）。

### 4\.6 待处理成员（category\_pending\_members）与幂等补齐

\*\*原则：尚未进入资源表的旧成员不永久丢弃。\*\*导入时成员校验结果分三类：

| 结果 | 处理 | 理由 |
| --- | --- | --- |
| 通过（存在且身份一致） | 写入 category\_members | — |
| 可恢复缺失：资源表无此 id（`RESOURCE_NOT_FOUND`）或库内身份不符（`TYPE_MISMATCH`） | 写入 category\_pending\_members，单元置 **partial**（不得标成最终 imported） | 资源可能稍后经 DatabaseView 迁移工具/重新导入进库，或错身份行被修正 |
| 永久不可恢复：resourceType 经别名归一后仍不在 11 身份白名单，或 resourceId 非法（空/非字符串/\>256） | 不入 pending，计入单元 detail.skippedUnrecoverable | 此类行无法定位目标资源，不存在可补齐的未来；**仅此情形允许直接 skipped** |

**补齐流程** `reconcilePendingMembers()`（每次启动在 importLegacySources 之后执行；也可被测试直接调用）：

1. 逐 categoryId 分批，每批一个 IMMEDIATE 事务。
2. 每条 pending 行重跑 §4.1 存在性 \+ 身份校验：通过 → `INSERT OR IGNORE INTO category_members` \+ `DELETE` 该 pending 行（已在 members 中则 INSERT 被 IGNORE、pending 照删 —— **已成功成员永不重复**）；仍缺失 → 仅刷新 lastTriedAt。
3. 防复活：categoryId 已不存在、或所属单元 status\='tombstone' 的 pending 行 → 直接 DELETE，**绝不补写**（category\-delete 事务内已同步清理，此处为防御性二道闸）。
4. 批内任一异常 → 该批回滚，pending 行原地保留，下次启动重试（幂等）。
5. 补齐后：pending 清零的单元在短事务内 partial → imported；成功补齐产生 categories\-changed(`members`) 广播。
6. 运行时 `category-members-add` API 保持严格语义（RESOURCE\_NOT\_FOUND 即拒绝），**不**写 pending——pending 仅服务于遗留导入链路。
7. 对应测试：“第一次资源不存在 → pending；资源入库后再次启动 → 自动补齐且唯一；第三次零变化”及 tombstone 禁补写，见 §9 T17/T18。

## 5\. Repository、事务、乐观并发与错误码

### 5\.1 模块与职责

`electron/database/category-ids.js`（新增，无依赖常量/校验模块）：

- `SYSTEM_CATEGORY_IDS`（10 个，冻结）、`CUSTOM_CATEGORY_ID_RE`、`LEGACY_PAGE_ID_RE`（即 favorites 的 PAGE\_ID\_RE）、长度上限。
- `validateCategoryId(id)` 与 `validateLegacySourcePageId(id)`（职责划分见 §7.2）。
- 被 category\-repository、category\-handlers、category\-legacy\-import、以及 sqlite.js 动态页面表加固（§7.4）共同引用，正则只存一份。

`electron/database/category-repository.js`（新增，CommonJS，与既有仓库同风格）：

- 连接管理：`acquireDb()` \+ `__setDbFactory/__resetDbFactory`（测试注入 `:memory:`/临时文件库；**测试绝不触真实 SaveData**）；每次调用开/关连接，`finally` 关闭。
- 依赖：`category-ids.js`、`resource-table-map.js`（表白名单）、`resource-identity.js`（身份归一）、`sqlite.js#getDatabasePath`。种子/错误码/上限常量集中导出。
- 公开 API（全部同步 better\-sqlite3，统一封套；含 categoryId 入参的每一个都先过 validateCategoryId）：
  `listCategories()` / `getCategory(id)` / `createCategory(input)` / `updateCategory(input)` / `reorderCategories(input)` / `resetSystemCategory(input)` / `deleteCategory(input)` / `addMembers(input)` / `removeMembers(input)` / `listMembers(input)`（keyset 分页，§6.1） / `listCategoriesForResource(input)` / `getLegacyUnits()` / `getLegacySourceEntries()`（只读，测试/报告用）。

`electron/database/category-legacy-import.js`（新增）：七类旧来源扫描、逻辑单元归并、优先级合并、单元事务协议与状态机（§4.3–§4.5）、pending 补齐（§4.6）；导出 `importLegacySources(options)` 与 `reconcilePendingMembers(options)`；与 repository 共用 dbFactory seam 与常量。拆成独立模块：导入逻辑体量大、只在启动执行，与常驻 CRUD 分离便于测试与审查。

### 5\.2 事务纪律

- **一切写操作**（create/update/reorder/reset/delete/addMembers/removeMembers/导入单元/补齐批）在 `db.transaction(fn).immediate()` 中执行：事务开始即取写保留锁，锁内完成“SELECT 现状 → 校验 → 写入”，杜绝 check\-then\-act 竞态（与 Phase 12 favorite\-set 同构）。
- 批量操作（成员批量增删、reorder、单元导入、pending 补齐批）单事务：任何一条失败 → 整体回滚，绝无半批落库。
- **失败状态写入协议（遗留导入专用，§4.4）**：业务事务整体回滚完成后，用**独立短 IMMEDIATE 事务**另行 upsert failed 状态；若连状态写入都失败，仅记脱敏日志，留待下次启动重新发现——**绝不在同一事务内混写“业务数据 \+ 失败状态”**。
- 读操作不开显式事务（better\-sqlite3 单语句已一致）；listMembers 的“逐行回查资源表”在同一连接内完成。

### 5\.3 乐观并发

- `categories.version` 为整数计数器，读接口全部回传。
- `updateCategory` / `resetSystemCategory` / `deleteCategory` 必须携带 `expectedVersion`（正整数）；事务内 `SELECT version` 比对，不一致 → `VERSION_CONFLICT`（不写库，消息提示“分类已被其他窗口修改，请刷新后重试”）；一致则执行写入且 `version = version + 1`、刷新 `updatedAt`。
- `reorderCategories` 携带 `expectedVersions: Record<id, number>`（须覆盖全部现有分类 id，缺一/多一均 INVALID\_INPUT —— 语义沿用 CustomPageManager.reorderPages 的全集校验）；任一版本不符 → VERSION\_CONFLICT 整体回滚；成功后每行 version\+1。
- 成员增删不做版本校验（成员表以 PK 幂等语义为准，避免把分类元数据版本变成成员写入的人为瓶颈）；categoryId 存在性与 kind 校验仍在锁内进行。
- 多窗口一致性：写成功后主进程广播 `categories-changed`（§6.3），其他窗口据此刷新并拿到新 version。

### 5\.4 公开错误码（PUBLIC\_ERROR\_CODES 全集）

| code | 含义 | 触发点 |
| --- | --- | --- |
| INVALID\_INPUT | 参数缺失/类型错/校验失败/批量超限 | 全部入口 |
| UNAUTHORIZED | sender 帧校验失败 | 全部 IPC handler |
| CATEGORY\_NOT\_FOUND | 分类不存在 | get/update/delete/reset/成员操作 |
| CATEGORY\_NAME\_TAKEN | nameKey 唯一性冲突 | create/update/import |
| SYSTEM\_CATEGORY\_UNDELETABLE | 试图删除系统分类 | delete |
| SYSTEM\_ONLY\_OPERATION | reset 作用于非系统分类 | reset\-system |
| CUSTOM\_ONLY\_OPERATION | 系统分类上执行仅限自定义的操作（改 allowedResourceTypes、成员写入） | update/addMembers/removeMembers |
| INVALID\_RESOURCE\_TYPE | 身份不在白名单 | addMembers/listMembers/types 过滤 |
| RESOURCE\_NOT\_FOUND | 成员资源在对应表中不存在 | addMembers |
| RESOURCE\_TYPE\_MISMATCH | 请求身份与库内真实身份不符（含 audio/audioFolder 共表伪造） | addMembers |
| VERSION\_CONFLICT | 乐观并发版本不符 | update/reset/delete/reorder |
| DATABASE\_BUSY | SQLITE\_BUSY | 全部 |
| DATABASE\_ERROR | 其他一切异常的折叠值 | 全部 |

- 文案表 PUBLIC\_MESSAGES 全部为固定中文短句（沿用 Phase 12 风格），**不含路径、SQL、驱动消息、用户输入回显**；未知 code 一律折叠为 DATABASE\_ERROR。console.error 仅记录 `err.message`，不打印完整资源路径。
- 本阶段无新增 UI 文案，i18n 键不动（与第 12 阶段“repository 层固定中文脱敏文案”先例一致；第 14 阶段做 UI 时再进 i18n 体系）。

* * *

## 6\. IPC、preload、global.d.ts 完整接口

### 6\.1 IPC 通道（`electron/ipc/category-handlers.js` 新增；全部经 validateSenderFrame）

**全局规则**：所有携带 categoryId 的通道在触库前先过 `validateCategoryId`（§7.2）——`test-game`、`games_page`、含引号/超长等任何非白名单 id 一律返回 INVALID\_INPUT（不是 CATEGORY\_NOT\_FOUND，不查库）。

| 通道 | 入参 | 成功返回 data | 主要错误码 |
| --- | --- | --- | --- |
| category\-list | `{}` 或省略 | `{ categories: CategoryRecord[] }`（按 sortOrder，含隐藏项，含 version） | DATABASE\_\* |
| category\-get | `{ categoryId }` | `{ category: CategoryRecord }` | INVALID\_INPUT, CATEGORY\_NOT\_FOUND |
| category\-create | `{ displayName, icon?, color?, description?, allowedResourceTypes? }` | `{ category }`（服务端生成 id/kind\='custom'） | INVALID\_INPUT, CATEGORY\_NAME\_TAKEN |
| category\-update | `{ categoryId, expectedVersion, updates: { displayName?, icon?, color?, description?, isHidden?, allowedResourceTypes? } }` | `{ category }` | VERSION\_CONFLICT, CATEGORY\_NAME\_TAKEN, CUSTOM\_ONLY\_OPERATION（updates 含 allowedResourceTypes 且目标为系统分类）, INVALID\_INPUT（updates 含 id/kind/sortOrder） |
| category\-reorder | `{ orderedIds: string[], expectedVersions: Record<string,number> }` | `{ categories }`（全量新序） | INVALID\_INPUT（非全集/含非法 id）, VERSION\_CONFLICT |
| category\-reset\-system | `{ categoryId, expectedVersion }` | `{ category }`（回种子显示元数据，保留 sortOrder/isHidden） | SYSTEM\_ONLY\_OPERATION, VERSION\_CONFLICT |
| category\-delete | `{ categoryId, expectedVersion }` | `{ removedMembers: number, removedPending: number }`（同事务：删成员 \+ 删 pending \+ 逻辑单元置 tombstone，§4.4） | SYSTEM\_CATEGORY\_UNDELETABLE, VERSION\_CONFLICT |
| category\-members\-add | `{ categoryId, members: [{resourceType, resourceId}] }`（≤500） | `{ addedCount, duplicateCount }` | CUSTOM\_ONLY\_OPERATION, RESOURCE\_NOT\_FOUND, RESOURCE\_TYPE\_MISMATCH, INVALID\_RESOURCE\_TYPE |
| category\-members\-remove | `{ categoryId, members: [...] }` | `{ removedCount, missingCount }` | 同上（无 RESOURCE\_\* 校验） |
| category\-members\-list | `{ categoryId, types?, limit?, cursor? }` | `{ items, total, nextCursor, skippedOrphans, limit }`（**稳定 keyset 分页**，规格见下） | CATEGORY\_NOT\_FOUND, INVALID\_RESOURCE\_TYPE, INVALID\_INPUT（非法 cursor/limit） |
| category\-categories\-for\-resource | `{ resourceType, resourceId }` | `{ categoryIds: string[] }` | INVALID\_RESOURCE\_TYPE |

**category\-members\-list 分页规格（支持任意规模成员完整访问，无全局截断）**：

- `limit`：默认 200，范围 1–500；越界 → INVALID\_INPUT。

- **稳定排序键**：主键序 `(resourceType ASC, resourceId ASC)`（二元组在分类内唯一，天然稳定，不依赖 rowid/时间戳）。

- `cursor`：不透明字符串 \= base64(JSON `{t: <resourceType>, i: <resourceId>}`)，服务端签发，指向**上一页最后一条被扫描的原始行**（含被孤儿过滤行——整页孤儿时游标仍前进，无死循环）；省略 \= 从头开始；无法解码/字段非法 → INVALID\_INPUT；无服务端状态，跨请求长期有效。

- 查询形态（参数化 keyset）：`WHERE categoryId=? AND (resourceType>? OR (resourceType=? AND resourceId>?)) ORDER BY resourceType, resourceId LIMIT ?+1`，多取 1 行判定 nextCursor；null \= 遍历完成。

- `total`：`SELECT COUNT(*)`（按 types 过滤）的**原始成员行数**（即时值）；`items` 为孤儿过滤后的行，故一页 items 可能 \< limit 而仍有 nextCursor（skippedOrphans 说明差额）。

- **并发语义**：keyset 游标在并发增删下**永不产生重复**；游标位置之前新增的成员不出现在本次遍历后续页（客户端凭 categories\-changed 广播整表刷新）；遍历中被删成员自然消失。

- 超过 2000 条成员：逐页遍历完整访问（T11 用 2001\+ 验证无丢失/无重复）。

- 封套统一 `{ ok, data?, code?, message? }`；handler 只做“非空/形状 \+ validateCategoryId”前置检查即委托 Repository。

- 广播（**Codex 已裁决：实现**）：category\-create/update/reorder/reset/delete、成员增删及 pending 补齐成功后，向所有存活窗口 `webContents.send('categories-changed', { changeType, categoryId? })`（跳过已销毁窗口，失败不影响主结果）。

- `main.js`：`categoryHandlers.registerCategoryIpcHandlers(ipcMain)` 在既有 favoritesHandlers 注册处之后追加；initializeDatabase 成功分支依次调用 `importLegacySources()`、`reconcilePendingMembers()` 并 console 记录计数（不含路径）。

### 6\.2 preload（两份都改，保持逐字对齐）

`electron/preload.js` 与 `public/preload.js` 末尾（favorites 区块之后）各追加：

```js
// 统一分类注册表（第13阶段）
categoryList: () => ipcRenderer.invoke('category-list'),
categoryGet: (input) => ipcRenderer.invoke('category-get', input),
categoryCreate: (input) => ipcRenderer.invoke('category-create', input),
categoryUpdate: (input) => ipcRenderer.invoke('category-update', input),
categoryReorder: (input) => ipcRenderer.invoke('category-reorder', input),
categoryResetSystem: (input) => ipcRenderer.invoke('category-reset-system', input),
categoryDelete: (input) => ipcRenderer.invoke('category-delete', input),
categoryMembersAdd: (input) => ipcRenderer.invoke('category-members-add', input),
categoryMembersRemove: (input) => ipcRenderer.invoke('category-members-remove', input),
categoryMembersList: (input) => ipcRenderer.invoke('category-members-list', input),
categoriesForResource: (input) => ipcRenderer.invoke('category-categories-for-resource', input),
onCategoriesChanged: (callback) => {
  const fn = (event, data) => callback(data)
  ipcRenderer.on('categories-changed', fn)
  return () => ipcRenderer.removeListener('categories-changed', fn)
},
```

### 6\.3 global.d.ts 类型（追加段）

```ts
// 统一分类注册表（第13阶段）
// 错误码：INVALID_INPUT | UNAUTHORIZED | CATEGORY_NOT_FOUND | CATEGORY_NAME_TAKEN
//        | SYSTEM_CATEGORY_UNDELETABLE | SYSTEM_ONLY_OPERATION | CUSTOM_ONLY_OPERATION
//        | INVALID_RESOURCE_TYPE | RESOURCE_NOT_FOUND | RESOURCE_TYPE_MISMATCH
//        | VERSION_CONFLICT | DATABASE_BUSY | DATABASE_ERROR
categoryList: () => Promise<{ ok: boolean; data?: { categories: CategoryRecord[] }; code?: string; message?: string }>
categoryGet: (input: { categoryId: string }) => Promise<{ ok: boolean; data?: { category: CategoryRecord }; code?: string; message?: string }>
categoryCreate: (input: { displayName: string; icon?: string; color?: string; description?: string; allowedResourceTypes?: string[] }) => Promise<{ ok: boolean; data?: { category: CategoryRecord }; code?: string; message?: string }>
categoryUpdate: (input: { categoryId: string; expectedVersion: number; updates: { displayName?: string; icon?: string; color?: string; description?: string; isHidden?: boolean; allowedResourceTypes?: string[] } }) => Promise<{ ok: boolean; data?: { category: CategoryRecord }; code?: string; message?: string }>
categoryReorder: (input: { orderedIds: string[]; expectedVersions: Record<string, number> }) => Promise<{ ok: boolean; data?: { categories: CategoryRecord[] }; code?: string; message?: string }>
categoryResetSystem: (input: { categoryId: string; expectedVersion: number }) => Promise<{ ok: boolean; data?: { category: CategoryRecord }; code?: string; message?: string }>
categoryDelete: (input: { categoryId: string; expectedVersion: number }) => Promise<{ ok: boolean; data?: { removedMembers: number }; code?: string; message?: string }>
categoryMembersAdd: (input: { categoryId: string; members: Array<{ resourceType: string; resourceId: string }> }) => Promise<{ ok: boolean; data?: { addedCount: number; duplicateCount: number }; code?: string; message?: string }>
categoryMembersRemove: (input: { categoryId: string; members: Array<{ resourceType: string; resourceId: string }> }) => Promise<{ ok: boolean; data?: { removedCount: number; missingCount: number }; code?: string; message?: string }>
// total = types 过滤后的原始成员行数（即时值）；items 为孤儿过滤后的行；
// nextCursor=null 表示遍历完成；cursor 不透明、跨请求有效（keyset 分页，见设计报告 §6.1）
categoryMembersList: (input: { categoryId: string; types?: string[]; limit?: number; cursor?: string }) => Promise<{ ok: boolean; data?: { items: Array<{ resourceType: string; resourceId: string; addedAt: string }>; total: number; nextCursor: string | null; skippedOrphans: number; limit: number }; code?: string; message?: string }>
categoriesForResource: (input: { resourceType: string; resourceId: string }) => Promise<{ ok: boolean; data?: { categoryIds: string[] }; code?: string; message?: string }>
onCategoriesChanged: (callback: (payload: { changeType: 'create' | 'update' | 'reorder' | 'reset' | 'delete' | 'members'; categoryId?: string }) => void) => () => void
```

`CategoryRecord` 与共享输入类型放入新文件 `src/types/category.ts`（含 `CategoryKind = 'system' | 'custom'`、`CATEGORY_ERROR_CODES` 联合类型、分页游标输入输出类型），global.d.ts 顶部按既有模式 `import type`。不在多个组件重复声明近似接口。

## 7\. SQL 表名与资源类型白名单

### 7\.1 固定表名白名单（本阶段新增）

- 新增常量（覆盖**全部** 5 张新表）：

```js
const CATEGORY_TABLES = Object.freeze([
  'categories',
  'category_members',
  'category_legacy_units',
  'category_legacy_sources',
  'category_pending_members',
])
```

仅供 category\-repository / category\-legacy\-import 内部使用；五个表名全部以**代码字面量**写死在 SQL 中，**不存在任何“由输入派生表名”的路径**；迁移 004 的 validate 与 §9 T20 断言“实建新表集合 \=\= CATEGORY\_TABLES”，防止后续新表漏登记。

- 自定义分类**绝不**生成 `custom_..._page` 之类动态表；成员与待处理成员全部落在固定表。
- 资源表访问：只经 `canonicalResourceIdentity` → `identityToTableName`（内部即 RESOURCE\_TYPE\_TO\_TABLE 白名单）；返回 null 即拒绝，表名永不来自用户输入。
- 页面索引表派生：仅 legacy 扫描（§4.3 S5）与 sqlite.js 加固后的既有路径使用，且必须先过 `validateLegacySourcePageId`/`LEGACY_PAGE_ID_RE` 再派生；校验不过的 id 绝不派生表名（§4.5）。

### 7\.2 ID 校验拆分：两个职责互斥的校验器（category\-ids.js）

| 校验器 | 接受集合 | 使用方 | 禁止事项 |
| --- | --- | --- | --- |
| `validateCategoryId(id)` | 仅 `SYSTEM_CATEGORY_IDS`（10 个）∪ `^custom-[0-9]{10,16}-[0-9a-f]{8}$`（≤64） | **所有** Repository 公开 API 与 IPC handler 的 categoryId 入参（入库前第一道闸） | `test-game` 等遗留 id 不在集合内 → **INVALID\_INPUT（不触库，不是 CATEGORY\_NOT\_FOUND）**；测试 T19 逐通道验证 |
| `validateLegacySourcePageId(id)` | `LEGACY_PAGE_ID_RE = /^[a-z0-9][a-z0-9-]*$/` 且 ≤64（较宽，接受 test\-game） | **仅** category\-legacy\-import 的只读旧数据扫描；以及作为 sqlite.js 动态页面表加固（§7.4）的共享正则 | 永不用于 categories.id 写入、永不作为 IPC categoryId 通行证；校验不过的危险 id 绝不派生任何 SQL 表名（§4.5 INVALID\_LEGACY\_ID） |

- `test-game` 只能作为 legacyPageKey/sourceId 存在（§4.5）；其对应分类若存在，必为合法 custom\-\* id。
- 两校验器及正则常量单一事实来源于 `category-ids.js`，禁止在其他模块复制副本。
- 所有 id 入参无论通过哪个校验器，进 SQL 时一律作为参数化绑定值，永不拼接进 SQL 文本。

### 7\.3 资源类型（身份）白名单

- 成员/过滤接受的规范身份 \= `resource-identity.js` 的 11 个身份全集：9 个叶子（games/software/manga/singleImage/video/novel/website/audio/other）\+ audioFolder \+ videoFolder。
- 说明：videoFolder（番剧）与 audioFolder 是真实资源表行（anime\-series 页与 audio 页的实际资源），不同于 resource\_folders 容器；收藏排除容器是收藏语义，分类语义允许全部 11 种身份（第 14 阶段 UI 可再收窄）。resource\_folders 容器（分类内文件夹）不在成员白名单——其 id 不在 10 资源表中，加入请求会自然落到 RESOURCE\_NOT\_FOUND。
- 兼容映射逐字沿用现网：`audio`/`audioFolder` 共 audio 表、`animation`→`videoFolder`、`image/images`→`manga`、`movie/video/videos`→`video`、`single-image/singleImage`→`singleImage`、`soft`→`software` 等（IDENTITY\_ALIAS\_MAP 为唯一别名事实来源，本阶段不复制副本）。

### 7\.4 旧动态页面表入口加固（**Codex 已裁决：本阶段实施**）

`sqlite.js` 的 `getPageData` / `addResourceToPage` / `savePageResources` / `getAllTablesData` 四处，在拼 `${pageId.replace(/-/g,'_')}_page` 之前插入与 favorites 相同的 `PAGE_ID_RE`（`/^[a-z0-9][a-z0-9-]*$/`）\+ 长度 ≤64 校验：非法 pageId 直接返回 `{ ok:false, code:'INVALID_INPUT' }`（getAllTablesData 中跳过该 id 并继续）。校验 helper 与 favorites 的 `pageIdToPageTableName` 共享同一正则常量（抽到公共位置或按现有先例复制并加注释，实施时取最小 diff 方案）。合法 pageId（现网全部内置页与 custom\-\* 页）行为零变化。配套测试 `sqlite-page-id-guard.spec.ts`（必做，见 §9 T12）。

## 8\. 回滚与旧数据兼容

### 8\.1 迁移回滚

- 004 执行前 migration\-runner 自动生成一致性备份 `SaveData/Backups/backup-v3-to-v4-<时间戳>.db` 并做 integrity\_check；up/validate 任一失败 → 事务回滚，user\_version 停留在 3，备份保留，应用启动时弹结构化错误（现有 main.js 行为），旧数据完好。
- 人工回退路径：用备份文件覆盖 `database.db` 即回到 v3；五张新表（categories / category\_members / category\_legacy\_units / category\_legacy\_sources / category\_pending\_members）均为纯新增，不承载既有数据，删除即完全回退。备份恢复会连同单元/来源/pending 状态一起回到备份时刻（含 tombstone），恢复后首次启动按当时状态表决定行为——属备份语义，实施完成报告中向用户明示。
- 前向保护：升级到 v4 后，若用旧程序（最高支持 v3）打开该库，validateMigrations 抛“数据库版本高于程序支持版本”→ CONFIG\_ERROR → 拒绝启动（既有框架的有意行为，实施完成报告中向用户明示）。

### 8\.2 旧数据兼容承诺（逐条对照任务要求）

- **不改变现有资源 JSON**：本阶段不写任何资源表行、不动 jsonData 结构。
- 现有 `configs/pages/*.json`、`pageOrder.json`：只读（S1/S2 一次性导入），不修改、不重命名；页面导航/路由/GenericResourceView 读取路径零改动 → 旧页面加载行为不回归。
- `SaveData/Settings/pages.json`、`SaveData/pages/*.json`、`SaveData/CustomPages/`：只读导入，绝不写回/删除。
- 动态 `_page` 表、遗留 `pages` 表：原样保留（仅加 §7.4 的入参校验，不改结构不删表不删行）。
- 导入状态表（§4.4）保证：重启不重复导入、删除不复活、失败可安全重试。
- 没有分类数据的旧库：迁移后得到 10 个系统分类种子（随后被 S1/S2 的当前显示名/顺序一次性覆盖）\+ 空成员表，一切现有功能不受影响。
- 降级\-再升级：INSERT OR IGNORE 种子 \+ 状态表保证用户改名与删除不被覆盖/复活。

## 9\. 自动化测试矩阵

约束：全部使用 `src/tests/helpers/temp-db.ts`（`:memory:` / 临时文件库）与 `__setDbFactory` 注入；文件类来源（S1–S3、S6、S7）经 `importLegacySources({ saveDataDir, appConfigDir })` 注入 `temp-dir.ts` 创建的临时目录夹具；**任何测试不得读写真实 SaveData 与真实 configs 目录**。新增测试文件不触碰历史遗留 tsc 诊断文件；每个新 .js 通过 `node --check`。

| \# | 测试组 | 文件（新增） | 关键用例 |
| --- | --- | --- | --- |
| T1 | 迁移幂等/升级 | migration\-004\-category\-registry.spec.ts | 空库 v0→4 一次到位（**5 表**\+索引\+10 种子）；带 1–12 阶段数据的 v3 库 →4 数据完好；重复 runMigrations 零变化；手工重放 up 幂等；validate 在缺列/缺索引/种子数≠10/新表集合≠CATEGORY\_TABLES 时抛错回滚；失败时 user\_version 停在 3 |
| T2 | 系统分类约束 | category\-repository.spec.ts | 10 种子存在；重命名后 id/kind/sortOrder 不变、version\+1；恢复默认回种子值；删系统分类 → SYSTEM\_CATEGORY\_UNDELETABLE；改 id/kind/系统 allowedResourceTypes → 拒绝 |
| T3 | 自定义 CRUD | 同上 | 创建返回合法 custom\- id；nameKey 冲突（“Abc”/“abc”、NFC 组合字）→ CATEGORY\_NAME\_TAKEN；错 expectedVersion → VERSION\_CONFLICT 未写库；删除级联清成员\+pending、资源行仍在、单元转 tombstone |
| T4 | Unicode/恶意输入 | 同上 | 中文/emoji/50 code point 边界；51 拒绝；控制字符拒绝；`x"; DROP TABLE games;--`、`../../evil`、超长 id → INVALID\_INPUT 且 sqlite\_master 表集合不变；color 非法拒绝 |
| T5 | 成员与身份校验 | category\-members.spec.ts | 单资源加入 3 分类；重复加入幂等；批量 500 上限；批中一条失败整批回滚；**audio 表 audioFolder 行按 audio 身份 → RESOURCE\_TYPE\_MISMATCH（反向同理）**；**videoFolder 经 `animation` 别名 → 成功，经 `video` → 拒绝**；系统分类成员写入 → CUSTOM\_ONLY\_OPERATION |
| T6 | 排序/并发 | 同上 | reorder 全集校验；expectedVersions 任一不符整体回滚；成功后 version\+1 且顺序持久 |
| T7 | 错误脱敏 | category\-repository.spec.ts | 注入抛错 dbFactory：返回码 ∈ PUBLIC\_ERROR\_CODES，message 固定文案、不含 path/SQL/驱动消息；SQLITE\_BUSY → DATABASE\_BUSY |
| T8 | IPC 层 | category\-ipc.spec.ts | 伪造 event → UNAUTHORIZED 且 repository 未被调用；合法帧全通道透传；写成功广播 categories\-changed、窗口销毁不炸 |
| T9 | preload 契约 | preload\-contract.spec.ts（扩展） | 两份 preload 均暴露 12 个新 API 且通道名正确 |
| T10a | 导入：当前页面 JSON | category\-legacy\-import.spec.ts | 夹具 configs 中自定义名称（“单图喵”）/icon → 导入后 displayName 命中；导入后用户改名，再跑导入 → 不被覆写（一次性） |
| T10b | 导入：pageOrder | 同上 | 乱序\+isHidden\+大小写不一致 fileName → sortOrder/isHidden 正确；缺条目用种子顺序 |
| T10c | 导入：pages 表\+动态成员 | 同上 | S4 行 \+ `custom_..._page` 成员 \+ S6 文件 → 元数据与成员（S5∪S6 去重、归一、校验）一事务导入；人为使成员写入失败 → 分类行也不落库 |
| T10d | 导入：多来源冲突 | 同上 | 同 id S3\+S4 → 取 S3、S4 记 SUPERSEDED；系统 id 现于 S3 → SYSTEM\_HANDLED\_BY\_ACTIVE\_CONFIG；nameKey 冲突后缀；再冲突 failed(NAME\_CONFLICT) |
| T10e | 导入：重复启动 | 同上 | 连跑 3 次 → 第 2/3 次零新增（全库 dump 对比）；状态不回退 |
| T10f | 导入：删除防复活 | 同上 | 导入 → 删除 → 单元 tombstone → 再跑 → 不复活 |
| T10g | 导入：失败重试 | 同上 | 损坏 pages.json → 该单元 failed、其他正常；修复后重跑转 imported；损坏期间源文件字节不变（hash 对比） |
| T10h | 导入：test\-game | 同上 | 空数据 → skipped(NO\_REAL\_DATA) 不建分类；有数据 → 合法 custom\-\* 新 id \+ 单元映射 \+ 成员 |
| T11 | 成员分页 | category\-members.spec.ts | 2001\+ 成员逐页遍历无丢失/无重复；limit 边界；非法 cursor → INVALID\_INPUT；遍历中途删除无重复；整页孤儿游标仍推进；total 语义 |
| T12 | 动态 pageId 加固 | sqlite\-page\-id\-guard.spec.ts | 4 入口非法 pageId → INVALID\_INPUT/跳过且无新表；合法 pageId 行为与加固前一致 |
| T13 | 回归护栏 | （既有全量） | `npm run test:run` 全量通过（基线 1329 不回归）；`npm run build` 通过；`npx tsc --noEmit` 诊断不高于基线 |
| T14 | 单元：多来源合并 | category\-legacy\-import.spec.ts | 同一 custom\-\* pageId 同时铺在 S3\+S4\+S5\+S6 → 恰生成 **1** 个分类、1 条单元行、4 条 source 行（consumed/SUPERSEDED）；反向唯一索引生效 |
| T15 | 单元：晚到来源不复活 | 同上 | 仅 S3 导入 → 删除（tombstone）→ 之后才向夹具添加 S4 行/S6 文件 → 再跑导入 → 不建分类，新 source 行记 skipped(TOMBSTONED) |
| T16 | 事务：失败语义 | 同上 | 注入使成员写入抛错 → 业务事务整体回滚（无 categories/members/pending/状态半态），随后独立短事务的 failed 状态**成功保存**；再注入使状态写入也失败 → 仅脱敏日志、不抛出、下次启动重新发现 |
| T17 | pending：补齐 | 同上 | 首次导入时成员资源不在库 → 入 pending、单元 partial；向 games 表插入该资源 → reconcile → 成员出现且**仅一条**、pending 清除、单元转 imported；第三次运行零变化；TYPE\_MISMATCH 行修正后同理补齐 |
| T18 | pending：tombstone 禁补写 | 同上 | 有 pending 的分类被删除 → pending 同事务清空；人为残留 pending 行 \+ 单元 tombstone → reconcile 只删不补 |
| T19 | IPC：遗留 id 拒绝 | category\-ipc.spec.ts | categoryId\='test\-game'（及 'games\_page'、'x"y' 等）传入 get/update/delete/reset/members\-\*/members\-list → 全部 INVALID\_INPUT，repository 未触库（spy） |
| T20 | 表白名单覆盖 | migration\-004\-category\-registry.spec.ts | CATEGORY\_TABLES 内容 \=\= 004 实际新建表集合（sqlite\_master 对比）；常量为冻结字面量数组 |

验收命令（实施轮逐条真实运行并记录输出；未运行必须写“未运行”）：`npm run test:run`、`npx tsc --noEmit`、`npm run build`、对每个新增/修改 .js 执行 `node --check`、`git diff --check`、`git status --short`，并复核真实 SaveData 目录未变及 `.git/config` 保护未被改动。

## 10\. 预计新增 / 修改文件

**新增（12）**

| 文件 | 作用 |
| --- | --- |
| electron/database/migrations/migrations/004\-category\-registry.js | 建 5 张新表（categories / category\_members / category\_legacy\_units / category\_legacy\_sources / category\_pending\_members）\+ 索引 \+ 系统种子 \+ validate |
| electron/database/category\-ids.js | SYSTEM\_CATEGORY\_IDS / CUSTOM\_CATEGORY\_ID\_RE / LEGACY\_PAGE\_ID\_RE / validateCategoryId / validateLegacySourcePageId（全部使用方共享，单一事实来源） |
| electron/database/category\-repository.js | 注册表仓库：CRUD/排序/恢复默认/成员/keyset 分页；错误码、CATEGORY\_TABLES、乐观并发 |
| electron/database/category\-legacy\-import.js | 逻辑单元扫描与归并、优先级合并、单元事务协议、状态机、test\-game 映射、pending 补齐（§4.3–§4.6） |
| src/types/category.ts | CategoryRecord/CategoryKind/错误码联合类型/分页与接口入参出参类型 |
| electron/ipc/category\-handlers.js | 12 个 IPC 通道 \+ validateCategoryId 前置校验 \+ sender 校验 \+ categories\-changed 广播 |
| src/tests/migration\-004\-category\-registry.spec.ts | T1/T20 |
| src/tests/category\-repository.spec.ts | T2/T3/T4/T7 |
| src/tests/category\-members.spec.ts | T5/T6/T11 |
| src/tests/category\-ipc.spec.ts | T8/T19 |
| src/tests/category\-legacy\-import.spec.ts | T10a–T10h/T14–T18 |
| src/tests/sqlite\-page\-id\-guard.spec.ts | T12（Codex 已裁决必做） |

**修改（6）**

| 文件 | 修改点 |
| --- | --- |
| electron/database/migrations/index.js | 追加 require \+ MIGRATIONS 注册 004（升序） |
| electron/main.js | 注册 categoryHandlers；initializeDatabase 成功后依次调用 importLegacySources、reconcilePendingMembers 并记录计数 |
| electron/preload.js | 追加 12 个 category API |
| public/preload.js | 同步追加同一批 API |
| src/global.d.ts | electronAPI 追加类型段 \+ import type category.ts |
| electron/database/sqlite.js | 4 处动态页面表入口接入 category\-ids.js 的 LEGACY\_PAGE\_ID\_RE 校验（Codex 已裁决实施；不改合法路径行为） |

不新增任何 npm 依赖；不引入原生模块；不触碰 GenericResourceView.vue、App.vue、router、任何 .vue 文件与 i18n 文件。

## 11\. 明确不做事项

1. **不做分类中心 UI**：无新页面、无导航项、无路由改动、无 App.vue/PageManagementSettings/PageConfigEditor 改动（任务 14 范围）。
2. 不做嵌套分类/文件夹树（任务 15）、跨媒体资源组（16）、Tag 搜索与查询契约（17）、推荐（18/19）。
3. 不做任何磁盘文件操作与资源删除语义变化；删除分类只删关系行。
4. 不修改现有资源 JSON（jsonData）结构，不给资源写入分类字段。
5. 不删除/改写 `<pageId>_page` 动态表、遗留 `pages` 表、`SaveData/Settings/pages.json`、`SaveData/CustomPages/`、`configs/pages/*.json` 与其 backup 文件；不移除 CustomPageManager.ts 孤儿代码（清理留待任务 22 类型债务阶段统一处理）。
6. 不切换前端页面导航/路由/页面配置的读取来源（本阶段注册表只对新 IPC 可见；重命名暂不影响侧边栏显示，属预期，第 14 阶段接管）。
7. 不修复 `getResourcesFromJsonTable` games 分支的 LIKE 拼接注入与 `pageOrder.json` 文件名大小写问题（已记录在案，避免无关修改扩大 diff；建议后续阶段处理）。
8. 不新增 i18n 键（无新 UI 文案；错误消息沿用 repository 固定中文脱敏文案先例）。
9. 不新增依赖、不升级依赖、不做无关重构/格式化。
10. 不 commit、不 push、不建 PR、不 publish；不使用 reset/checkout/restore/stash/clean；不触碰真实 SaveData 与 `.git/config` 保护配置；保留现有全部未提交修改。

* * *

## 12\. Codex 裁决记录与修订说明（第 3 版）

**首轮裁决（继续有效）**：D1 动态 pageId 加固本阶段实施（§7.4/T12）；D2 audioFolder/videoFolder 入成员白名单（§7.3/T5）；D3 悬挂成员读时过滤（§4.1/§6.1）；D5 categories\-changed 广播（§6.1）。第 2 版保留项同样继续有效：稳定 keyset 分页与 2001\+ 测试（§6.1/T11）、临时数据库/临时目录测试约束（§9）。

**第 3 版针对第 2 轮验收意见的修订**：

| \# | 验收意见 | 修订落实 |
| --- | --- | --- |
| R1 | 多来源合并为逻辑导入单元 | §2.2/§4.4：重设为 `category_legacy_units`（主键 legacyPageKey，含完整 DDL、反向唯一索引、状态转换图）\+ `category_legacy_sources`（单元×来源消耗记录）；同一旧 pageId 跨 S3/S4/S5/S6 归同一单元、至多一个 categoryId；tombstone 作用于整单元，删除后即使晚到新来源也不复活（T14/T15）；系统 S1/S2 单元规则与 test\-game 按单元处理均已明确（§4.4/§4.5） |
| R2 | 失败事务语义 | §4.4 事务协议/§5.2：业务数据与成功状态同一 IMMEDIATE 事务；业务错误整体回滚；回滚后独立短事务 upsert failed；状态写入再失败仅脱敏日志、下次重新发现；T16 覆盖两层失败 |
| R3 | 不永久丢弃未入库成员 | §2.2/§4.6：新增 `category_pending_members`；RESOURCE\_NOT\_FOUND/TYPE\_MISMATCH 入 pending、单元置 partial（不得标最终 imported）；`reconcilePendingMembers()` 每次启动幂等补齐（INSERT OR IGNORE 保证不重复）；tombstone/删除后 pending 清除且禁补写；仅“身份非法/resourceId 非法”才允许永久 skipped；T17/T18 |
| R4 | ID 校验拆分 | §7.2/§5.1：新增 category\-ids.js，validateCategoryId（仅 10 系统 id \+ 合法 custom\-\*，全部 Repository/IPC 使用）与 validateLegacySourcePageId（仅只读扫描）分离；test\-game 只能作 legacy sourceId；危险 id 不派生表名（INVALID\_LEGACY\_ID）；IPC 传 test\-game → INVALID\_INPUT（T19） |
| R5 | 表白名单补全 | §7.1：CATEGORY\_TABLES 扩为 5 表全集，全部字面量；004 validate 与 T20 断言实建表集合一致 |
| R6 | 补充测试 | §9：新增 T14–T20（单元合并、晚到来源不复活、test\-game 单一映射、事务失败语义、pending 补齐、tombstone 禁补写、IPC 拒遗留 id、白名单覆盖） |

*报告完（第 3 版）。继续等待 Codex 验收；本轮仅修订设计报告，未修改任何项目代码，未开始第 14 阶段。*
