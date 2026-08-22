# 第 13 阶段实施报告：统一大类注册表与兼容迁移

- 依据：`deepseek-tasks/results/13-design-report.md`（v3，已通过 Codex 验收）
- 实施环境说明（重要，验收前必读）：本轮实施由云端沙盒完成——源码以只读方式同步到沙盒、在沙盒内编写与验证、再逐文件写回工作树。**用户机器上未执行任何命令**（沙盒无法在本机执行命令）；对本机的全部写操作 = 本报告 §1 列出的 19 个代码文件 + 本报告自身。沙盒内曾按初始指令尝试 `npm ci`（两次超时中止，仅影响沙盒临时副本），收到用户"停止安装依赖"指令后立即停止，此后未再运行任何安装/同步命令；本机 `package.json` / `package-lock.json` / `node_modules` / `.git` / `SaveData` 全程未被修改（证据见 §9/§10）。
- 因禁止安装依赖，vitest / tsc / vite build 无法在沙盒运行 → 按规范如实标注"**未运行**"，并提供逐条本机验收命令（§7/§8）。作为替代性验证，沙盒用 Node 22 内置 `node:sqlite` 适配层**真实执行**了迁移 004、repository、遗留导入的核心逻辑，50 项断言全部通过（§7.2）。

---

## 1. 实际新增 / 修改文件

**新增（12）**

| 文件 | 行数(约) | 内容 |
|---|---|---|
| electron/database/category-ids.js | 130 | 冻结常量与校验器单一事实来源：SYSTEM_CATEGORY_IDS、CUSTOM_CATEGORY_ID_RE、LEGACY_PAGE_ID_RE、CATEGORY_TABLES(5表)、SYSTEM_CATEGORY_SEED、validateCategoryId、validateLegacySourcePageId、legacyPageIdToPageTableName、generateCustomCategoryId(crypto.randomBytes)。**无数据库副作用、零依赖** → 被 repository/legacy-import/handlers/004迁移/sqlite.js 共同引用，无循环依赖（实测 require 链通过） |
| electron/database/migrations/migrations/004-category-registry.js | 210 | 5 表 DDL + 4 索引 + 10 系统种子 INSERT OR IGNORE + validate（列全集/索引/种子数/CATEGORY_TABLES 对照/既有 12 表完好）。不读任何 SaveData/configs；user_version 由 runner 写 |
| electron/database/category-repository.js | 700 | 注册表仓库：13 个公开错误码、IMMEDIATE 事务、乐观并发 version、keyset 分页、custom-id 碰撞有限重试（5 次，禁止静默覆盖）、删除级联（成员+pending+单元tombstone）、__setDbFactory 测试 seam |
| electron/database/category-legacy-import.js | 620 | 七类来源只读扫描、逻辑单元状态机、单元级 IMMEDIATE 事务 + 独立 failed 短事务、pending 幂等补齐、test-game 安全映射 |
| electron/ipc/category-handlers.js | 150 | 11 个 IPC 通道：sender 主帧校验 → validateCategoryId → repository；写成功广播 categories-changed（跳过已销毁窗口） |
| src/types/category.ts | 140 | CategoryRecord/CategoryKind/CategoryErrorCode/分页与各接口出入参类型 |
| src/tests/migration-004-category-registry.spec.ts | — | T1/T20（9 个 it） |
| src/tests/category-repository.spec.ts | — | T2/T3/T4/T7（19 个 it） |
| src/tests/category-members.spec.ts | — | T5/T6/T11（16 个 it，含 2001+ 分页） |
| src/tests/category-ipc.spec.ts | — | T8/T19（9 个 it） |
| src/tests/category-legacy-import.spec.ts | — | T10a–T10h/T14–T18（15 个 it） |
| src/tests/sqlite-page-id-guard.spec.ts | — | T12（7 个 it） |

**修改（7）**

| 文件 | 修改点 |
|---|---|
| electron/database/migrations/index.js | require + MIGRATIONS 追加注册 004（升序，实测 `1:initial-baseline | 2:resource-activity | 3:create-resource-folders-table | 4:category-registry`） |
| electron/main.js | 顶部 require categoryHandlers/categoryLegacyImport；favoritesHandlers 注册后追加 `registerCategoryIpcHandlers(ipcMain)`；initializeDatabase 成功分支追加"第 0.5 步"：try/catch 包裹的 `importLegacySources()` + `reconcilePendingMembers()`（失败仅记计数日志、不阻断启动、无路径输出） |
| electron/preload.js | favorites 区块后追加 12 个 category API（11 invoke + onCategoriesChanged） |
| public/preload.js | 同步追加同一批 12 个 API（与 electron/preload.js 逐字一致） |
| src/global.d.ts | 顶部 import type category.ts；electronAPI 追加 12 个 API 类型（含错误码与分页语义注释） |
| electron/database/sqlite.js | 4 处动态页面表入口加固（Codex 裁决 D1）：`getPageData`/`addResourceToPage`/`savePageResources` 函数入口 `legacyPageIdToPageTableName(pageId)` 为 null 即返 `{ok:false, code:'INVALID_INPUT'}`；`getAllTablesData` 循环内 null 即 skip+warn；`savePageResources` 事务内第二处派生同步改用已校验表名。合法 pageId 行为零变化 |
| src/tests/preload-contract.spec.ts | 追加 `category APIs (Phase 13)` describe（3 个 it：两份 preload 各 12 API 通道断言 + 双 preload API 名称集合一致性） |

**与设计报告 v3 的偏差（3 处，均为实施细化，无语义变更）**：
1. preload-contract.spec.ts 进入修改清单（v3 §10 漏列，但 T9 明确要求扩展它）→ 修改文件 6→7。
2. 系统分类应用 S1 名称时若与其他分类 nameKey 冲突：保留注册表现名并在 source detail 记 `nameConflictKeptExisting`（v3 未细化系统侧冲突；自定义侧按 v3 的 `·后缀` 规则实现）。
3. `skipped(NO_REAL_DATA)` 单元的重评估仅由"尚无 source 记录的新来源"触发；同一来源（如 test_game_page 表）事后新增行不重扫（v3 "skipped 非终态"语义的保守实现，避免每次启动重扫；tombstone 终态语义不受影响）。

---

## 2. 迁移 004 与五张表的真实结构

`MIGRATIONS = [001, 002, 003, 004]`；`version: 4, name: 'category-registry'`。up() 实建（与 category-ids.js `CATEGORY_TABLES` 五表字面量一一对应，validate 与 T20 双重断言）：

```sql
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('system','custom')),
  displayName TEXT NOT NULL,
  nameKey TEXT NOT NULL UNIQUE,               -- NFC(trim(displayName)).toLowerCase()
  icon TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  allowedResourceTypes TEXT NOT NULL DEFAULT '[]',
  sortOrder INTEGER NOT NULL,
  isHidden INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,         -- 乐观并发
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE INDEX idx_categories_order ON categories(sortOrder);

CREATE TABLE IF NOT EXISTS category_members (
  categoryId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
  addedAt TEXT NOT NULL,
  PRIMARY KEY (categoryId, resourceType, resourceId));
CREATE INDEX idx_category_members_resource ON category_members(resourceType, resourceId);

CREATE TABLE IF NOT EXISTS category_legacy_units (
  legacyPageKey TEXT PRIMARY KEY,             -- 逻辑单元键 = 旧 pageId
  unitKind TEXT NOT NULL CHECK (unitKind IN ('system','custom','legacy-alias')),
  categoryId TEXT,
  status TEXT NOT NULL CHECK (status IN ('imported','partial','skipped','failed','tombstone')),
  detail TEXT NOT NULL DEFAULT '{}',
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE UNIQUE INDEX idx_legacy_units_category
  ON category_legacy_units(categoryId) WHERE categoryId IS NOT NULL;  -- 一分类至多一单元

CREATE TABLE IF NOT EXISTS category_legacy_sources (
  legacyPageKey TEXT NOT NULL,
  sourceKind TEXT NOT NULL CHECK (sourceKind IN ('page-config','page-order','settings-pages-json',
    'sqlite-pages-table','page-index-members','page-data-json','custom-pages-dir')),
  status TEXT NOT NULL CHECK (status IN ('consumed','skipped','failed')),
  detail TEXT NOT NULL DEFAULT '{}', updatedAt TEXT NOT NULL,
  PRIMARY KEY (legacyPageKey, sourceKind));

CREATE TABLE IF NOT EXISTS category_pending_members (
  categoryId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('RESOURCE_NOT_FOUND','RESOURCE_TYPE_MISMATCH')),
  legacyPageKey TEXT NOT NULL, firstSeenAt TEXT NOT NULL, lastTriedAt TEXT NOT NULL,
  PRIMARY KEY (categoryId, resourceType, resourceId));
CREATE INDEX idx_category_pending_by_unit ON category_pending_members(legacyPageKey);
```

pending reason 全项目统一为 `RESOURCE_NOT_FOUND` / `RESOURCE_TYPE_MISMATCH`（与运行时成员校验错误码同名，CHECK 约束强制；未出现 TYPE_MISMATCH 混用——全库 grep 确认 0 处）。

---

## 3. 旧数据导入状态机实现（category-legacy-import.js）

- **单元发现**：系统 10 id 恒有单元；S3 条目、S4 行、动态 `_page` 表反推（`_`→`-` 双射，先过 validateLegacySourcePageId）、`SaveData/pages/*.json` 文件名，全部归并到 `legacyPageKey`。**同一旧 pageId 跨 S3/S4/S5/S6 只有一个单元、至多一个 categoryId**（反向 UNIQUE 部分索引兜底）。
- **处理顺序**：系统 10 → S3 文件序 → 其余 key 升序（确定性，nameKey 冲突后缀可预测）。
- **每来源幂等门**：`(legacyPageKey, sourceKind)` 行 consumed/skipped → 跳过；failed/无记录 → 处理。
- **tombstone 终态**：单元 tombstone 时，任何来源（含删除后才首次出现的来源）只补记 source 行 `skipped(TOMBSTONED)`，不建分类、不写成员、不写 pending（冒烟+T15 验证）。
- **系统单元**：S1（configs/pages/*.json 的 name/icon/description，含用户改名如"单图喵"）与 S2（pageOrder 的 order/isHidden，fileName 大小写不敏感匹配）一次性应用后记 consumed → 用户此后经 categoryUpdate 的改名不再被覆盖（T10a 验证）；同 id 的 S3/S4 条目记 `skipped(SYSTEM_HANDLED_BY_ACTIVE_CONFIG)`；系统单元不扫 S5/S6、永不 tombstone。
- **custom/legacy-alias 单元事务协议**（用户强调点 2）：读阶段扫描+成员分类 → **IMMEDIATE 事务①一次提交**：categories 行 + 通过校验的 category_members + category_pending_members + 单元行(imported/partial) + 本轮全部 source 行；任何业务错误 → 事务①整体回滚（无任何半态）→ **独立短 IMMEDIATE 事务②** upsert 单元 failed + 来源 failed；事务②再失败 → 仅脱敏 console.error，单元无记录，下次启动重新发现（冒烟 T16 双层验证：一层失败 failed 落库、双层失败零记录且下轮自动恢复）。
- **test-game / 非白名单 id**（用户强调点 4）：只能作 legacyPageKey/sourceId；`validateCategoryId('test-game')===false`（IPC/Repository 全拒）；有效成员+pending 候选均为 0 → `skipped(NO_REAL_DATA)` 不建分类；≥1 → 生成合法 `custom-*` 新 id（crypto 随机 + 冲突重试）建分类并保存单元映射。连 LEGACY_PAGE_ID_RE 都不过的危险 id → 单元 `skipped(INVALID_LEGACY_ID)`，**不派生任何表名、不扫其 S5/S6**。
- 全部来源只读；S6/S3 损坏 → failed/warning 可重试，源文件字节不变（测试含 sha256 前后比对）。

## 4. pending 幂等补齐实现（reconcilePendingMembers）

- 导入时成员三分类：通过→members；**可恢复缺失**（资源表无该 id → RESOURCE_NOT_FOUND；共表身份不符 → RESOURCE_TYPE_MISMATCH）→ pending，单元置 **partial**（不得标最终 imported）；仅"身份经别名归一仍不在 11 身份白名单 / resourceId 非法"→ detail.skippedUnrecoverable（唯一允许直接放弃的情形）。
- 每次启动在导入后运行：按 categoryId 分批、每批一个 IMMEDIATE 事务；重验通过 → `INSERT OR IGNORE` 入 members + 删 pending（**已成功成员永不重复**）；仍缺失 → 仅刷 lastTriedAt；分类已删/单元 tombstone → 只删不补（category-delete 事务内已同步清 pending，此为防御性二道闸）；pending 清零的 partial 单元 → imported。
- 冒烟验证链：缺失→pending(partial) → 资源入库 → 补齐恰一条 → partial→imported → 再跑 import/reconcile 全库 dump 逐字节不变。

## 5. IPC / preload / global.d.ts 接口

- **11 个 IPC 通道**（category-handlers.js，全部先 `validateSenderFrame` 再 `validateCategoryId`，未授权→UNAUTHORIZED，遗留/非法 categoryId→INVALID_INPUT 不触库）：`category-list/get/create/update/reorder/reset-system/delete/members-add/members-remove/members-list/categories-for-resource`。
- 写成功广播 `categories-changed`（payload `{changeType: create|update|reorder|reset|delete|members, categoryId?}`；跳过已销毁窗口；投递抛错不影响主结果）——Codex 裁决 D5。
- `category-members-list`：keyset 分页（limit 1–500 默认 200；不透明 base64 cursor 指向上一页最后被扫描原始行；排序键主键序 (resourceType,resourceId)；total=types 过滤后原始行数；孤儿读时过滤计入 skippedOrphans 且推进游标；>2000 完整可遍历）——Codex 裁决 D2/D3 落实（audioFolder/videoFolder 在身份白名单内；孤儿读时过滤）。
- **两份 preload 逐字一致**追加 12 个 API：`categoryList/categoryGet/categoryCreate/categoryUpdate/categoryReorder/categoryResetSystem/categoryDelete/categoryMembersAdd/categoryMembersRemove/categoryMembersList/categoriesForResource/onCategoriesChanged`（preload-contract.spec 断言两份集合一致且通道名正确）。
- global.d.ts：import type `src/types/category.ts`，12 个 API 全类型签名 + 错误码/分页语义注释；未使用 any 于新增段。

## 6. 每个测试文件的测试数量（本阶段新增/扩展）

| 文件 | it 数 | 覆盖 |
|---|---|---|
| migration-004-category-registry.spec.ts | 9 | T1（v0→4、v3带数据→4、重复 runMigrations、手工重放、validate 抛错、失败回滚 user_version=3）+ T20（新表集合==CATEGORY_TABLES、冻结字面量） |
| category-repository.spec.ts | 19 | T2（种子/重命名/恢复默认/不可删/受保护字段/CUSTOM_ONLY）+ T3（合法 id/nameKey 大小写与 NFC 冲突/VERSION_CONFLICT/删除级联+tombstone）+ T4（50/51 边界、控制字符、恶意 id 表集合不变、color、INVALID_RESOURCE_TYPE）+ T7（DATABASE_ERROR 脱敏、SQLITE_BUSY、码全集） |
| category-members.spec.ts | 16 | T5（多分类/幂等/501 上限/整批回滚/audio-audioFolder 双向 MISMATCH/animation 别名/videoFolder 按 video→NOT_FOUND/系统分类拒绝/移除计数）+ T6（全集校验/版本冲突回滚/version+1）+ T11（2001+ 无丢失无重复/limit 边界/非法 cursor/中途删除无重复/整页孤儿推进游标/types 过滤） |
| category-ipc.spec.ts | 9 | T8（11 通道注册/UNAUTHORIZED 且 repo 未调用/透传/广播+销毁窗口跳过+投递抛错/失败不广播/members 广播)+T19（7 个含 categoryId 通道 × 5 个遗留/恶意 id 全 INVALID_INPUT 且 repo spy 未调用/reorder 含遗留 id 拒绝/合法未知 id 才 NOT_FOUND） |
| category-legacy-import.spec.ts | 15 | T10a 页面 JSON 名称/图标迁移+一次性；T10b pageOrder 排序/隐藏+大小写；T10c pages 表+动态表成员一体导入；T10d 多来源优先级+SYSTEM_HANDLED+后缀；T10e 连跑 3 次 dump 相等；T10f/T15 tombstone 防复活（含晚到来源）；T10g S6 损坏 failed→修复重试+源文件 sha256 不变、S3 损坏 warning；T10h test-game 空跳过/有数据安全映射；T14 单元合并 4 source 行；T16 业务回滚+failed 独立保存、双层失败仅日志；T17 pending 补齐幂等唯一；T18 删除清 pending+tombstone 禁补写 |
| sqlite-page-id-guard.spec.ts | 7 | T12（8 个非法 pageId × 4 入口全拒且 sqlite_master 不变；getAllTablesData 恶意 pages 行跳过；合法内置/custom-*/连字符 id 回归一致；test-game 宽校验仅限遗留路径） |
| preload-contract.spec.ts（扩展） | +3 | T9（两份 preload 各 12 API 通道断言 + API 名称集合一致） |

**新增 it 合计 78**。全部测试仅使用 `temp-dir`/临时文件数据库、`__setDbFactory`/`__setTestDbPath` 注入、文件来源经 `importLegacySources({saveDataDir, appConfigDir, nowMs})` 临时目录注入——**零真实 configs / SaveData 读写**。

---

## 7. 命令执行记录（真实输出摘要；按规范区分"已运行/未运行"）

### 7.1 沙盒内真实运行 ✅

- `node --check` × 10 个新增/修改 JS（category-ids / 004 / category-repository / category-legacy-import / category-handlers / migrations/index / main.js / electron/preload.js / public/preload.js / sqlite.js）：**全部通过，无输出错误**。
- 模块加载与循环依赖检查（`node -e "require(...)"` 全链加载）：
  ```
  handlers exports: registerCategoryIpcHandlers,CATEGORIES_CHANGED_CHANNEL
  MIGRATIONS: 1:initial-baseline | 2:resource-activity | 3:create-resource-folders-table | 4:category-registry
  CATEGORY_TABLES frozen: true 5
  validateCategoryId(test-game): false
  validateLegacySourcePageId(test-game): true
  gen id sample ok: true
  no-cycle load OK
  ```
- **行为级冒烟测试**（Node 22 内置 `node:sqlite` 实现 better-sqlite3 最小适配层，真实执行生产模块；适配层为沙盒工具，非交付物）：
  - `run-smoke.js`：`SMOKE RESULT: passed=45 failed=0` —— 覆盖 004 up/validate/重放幂等/T20 表集合、系统约束/CRUD/Unicode/恶意 id、成员身份（audio/audioFolder 双向、animation 别名、videoFolder 按 video→NOT_FOUND）、整批回滚、2001 成员分页无丢失无重复、整页孤儿推进、reorder、T10a/b/d/e/f/g/h、T14–T18 全链。
  - `run-smoke2.js`：`SMOKE2: ok=5 bad=0` —— test-game 空数据 NO_REAL_DATA 跳过、冲突名 `·<id 末 4 位>` 后缀。
- 新增测试文件静态核对：78 个 it、grep 全库 `TYPE_MISMATCH` 裸用 0 处（仅 RESOURCE_TYPE_MISMATCH）。
- 文件写回：`device_commit_files` 19 文件 `written=19, rejected=0`；7 个修改文件全部带实施前 mtime 守卫提交成功（= 实施期间本机文件无并发改动）。

### 7.2 沙盒内曾运行后被用户指令中止 ⚠️（如实记录）

- `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --no-audit --no-fund`（沙盒副本目录）→ 10 分钟超时 exit 143；`rm -rf node_modules`（仅删沙盒副本产物）+ `npm ci --ignore-scripts` → 同样超时。两次均**只作用于沙盒临时副本**；收到停止指令后未再执行任何安装命令。本机 package.json / package-lock.json 未改（未包含在写回清单，mtime 未变）。

### 7.3 未运行 ❌（沙盒无依赖环境且禁止安装；需在本机执行验收）

以下命令**未运行**，请 Codex 在本机 `green-resources-manager` 目录依次执行并核对：

```powershell
# 第13阶段针对性测试
npx vitest run src/tests/migration-004-category-registry.spec.ts src/tests/category-repository.spec.ts src/tests/category-members.spec.ts src/tests/category-ipc.spec.ts src/tests/category-legacy-import.spec.ts src/tests/sqlite-page-id-guard.spec.ts src/tests/preload-contract.spec.ts
# 全量（两次）
npm run test:run
npm run test:run
# 构建
npm run build
# TypeScript 诊断对比（见 §8）
npx tsc --noEmit --pretty false > tsc-after.txt 2>&1
# 语法（10 个 JS）
node --check electron/database/category-ids.js  # ……（§7.1 清单逐个）
# Git 安全复核
git diff --check
git status --short
git rev-parse HEAD                      # 应为 4643cb00e9717c13cdae53de51c5aa62c31c86a2
git config --get remote.origin.pushurl  # 应为 DISABLED
git config --get push.default           # 应为 nothing
# 真实数据库哈希（见 §9）
certutil -hashfile SaveData\database.db SHA256
```

预期：全量测试 = 基线 1329 + 新增 78 = **1407 个测试**（1406 passed / 1 skipped），两次结果一致；`git status --short` 应显示第 1–12 阶段原有未提交修改 + 本阶段 19 个文件（12 个 `??` 新增、7 个 ` M` 修改），无任何删除或意外文件。

---

## 8. TypeScript 实施前后诊断对比

- `npx tsc --noEmit --pretty false`：**沙盒实施前/后均未运行**（无依赖环境）。无法在此给出逐文件对比，如实说明。
- 设计上保证不新增第 13 阶段诊断：新增 TS 仅 `src/types/category.ts`（纯类型、无值导入、无 any）与 6 个测试文件（沿用既有 spec 模式：createRequire + 显式类型断言）；global.d.ts 仅追加 import type 与接口成员，未触碰任何历史诊断文件；未修改任何 .vue。
- 本机验收流程：在含本次修改的工作树先 `git stash` 是被禁止的——**改用**：`npx tsc --noEmit --pretty false > tsc-after.txt`，与第 12 阶段验收留存的基线诊断清单逐文件比对；若无留存基线，可按文件过滤：`tsc-after.txt` 中不得出现 `src/types/category.ts`、6 个新 spec、`src/global.d.ts` 相关的**新**错误行。发现任何第 13 阶段文件的诊断请退回本阶段修复。

## 9. 真实数据库未变化证据

| 时点 | SaveData/database.db |
|---|---|
| 实施前（同步源码阶段实测目录元数据） | size = **180224** bytes，mtimeMs = **1784030138650** |
| 实施后（全部写回完成后再次实测） | size = **180224** bytes，mtimeMs = **1784030138650** |

二者完全一致（大小与 mtime 均未变）。SHA256 **未计算**：远程计算需把 database.db 复制出用户机器，违反"禁止访问、复制真实 SaveData"约束——本轮对 SaveData 仅做过两次目录元数据列举，从未读取/复制/写入其内容；`Backups/` 目录也未新增文件（004 迁移只会在**应用下次启动**时执行，届时由既有 migration-runner 先自动备份）。请 Codex 在本机以 `certutil -hashfile SaveData\database.db SHA256` 补齐哈希留档（建议在首次启动应用**之前**取一次作为 v3 基线）。

Git 证据（实施后实测 .git 元数据）：`HEAD → refs/heads/main = 4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl = DISABLED`；`push.default = nothing` —— 全部未变；本轮未执行任何 git 写命令。

## 10. 尚未手工验证的 Electron 行为（需 `npm run electron-dev`）

1. 真实启动链：initializeDatabase → 004 迁移（真实 SaveData 首次升级 v3→v4，含自动备份 backup-v3-to-v4-*.db）→ importLegacySources 对真实 configs/pages 与 SaveData 的实际扫描结果（本机若存在真实 pages.json / test_game_page 数据，其导入计数日志）。
2. 渲染进程经真实 preload 调用 12 个 category API 的端到端往返（沙盒验证的是 handler+repository 层与 preload 通道契约，未跑真实 Electron IPC 总线）。
3. categories-changed 广播在主窗口 + 文件夹独立窗口多窗口场景的实际接收。
4. prod 模式 validateSenderFrame（file:// indexPath 路径比较）下的通道可用性。
5. 旧页面回归：10 个资源页加载、收藏中心、文件夹窗口在 v4 库上的行为（设计上零改动——本阶段未触碰任何 .vue/路由/页面配置读取路径，但需人工确认）。
6. `npm run electron-dev` / `npm run build` / 全量 vitest 本身（§7.3）。

---

## 11. 安全约束逐条自查

- 禁止 commit/push/publish/PR：未执行任何 git 写命令 ✅（HEAD/refs/config 实测未变）
- 禁止 reset/checkout/restore/stash/clean：未执行 ✅
- 保留 1–12 阶段全部未提交修改：写回仅 19 个目标文件且全部带 mtime 守卫、零拒绝；未删除/还原任何文件 ✅
- 测试仅 :memory:/临时目录：全部 spec 经 temp-dir/temp-db/工厂注入；零真实 SaveData/configs 访问 ✅
- 不修改 package.json / package-lock.json / 依赖：未写回、内容未动 ✅
- 不做第 14 阶段/UI：未触碰 App.vue、GenericResourceView.vue、router、页面管理 UI、i18n ✅
- CATEGORY_TABLES 覆盖 5 表、表名全字面量、无循环依赖（category-ids 零依赖共享模块）✅
- custom-* id：crypto.randomBytes + 主键冲突有限重试（5 次）✅
- 动态页面表：先 validateLegacySourcePageId 再派生 + 参数化确认；危险 id 不进 SQL 标识符 ✅

*报告完。等待 Codex 本机验收（§7.3 命令清单）；未通过项退回本阶段修复。未开始第 14 阶段。*
