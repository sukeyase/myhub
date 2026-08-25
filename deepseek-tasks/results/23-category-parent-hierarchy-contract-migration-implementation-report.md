# 第23阶段｜分类父子层级数据契约与迁移008仓储落地 实施报告

- 日期：2026-08-25
- 依据：Round 23C v4 设计报告（ACCEPT-107 独立验收通过）§15 批 1；MASTER-PLAN.md；CURRENT-STATE.md
- 性质：**生产实施批。已完成并自检全绿，等待 Codex 独立验收；不自行宣称通过。**

---

## 1. 实际修改文件

### 1.1 白名单内（新增/修改）

| 文件 | 变更 |
|---|---|
| `green-resources-manager/electron/database/migrations/migrations/008-category-parent-hierarchy.js` | 新增：parentId 列 + 部分索引 + 幂等护栏 + 自检断言 |
| `green-resources-manager/electron/database/migrations/index.js` | 注册 008（version 严格递增 1..8） |
| `green-resources-manager/electron/database/category-repository.js` | 层级逻辑：ancestors、层级门禁、三错误码（合计 18）、删除提升、CATEGORY_MAX_DEPTH=3 导出 |
| `green-resources-manager/src/types/category.ts` | CategoryRecord.parentId、Create/Update 可选 parentId、CategoryGetResult/CategoryDeleteResult、错误码 15→18 |
| `green-resources-manager/src/global.d.ts` | categoryGet/categoryDelete 返回类型同步；错误码注释更新 |
| `src/locales/{zh-CN,zh-TW,ja,en}/categories.json` | errors.* 各新增三键（四语言键树一致） |
| `src/tests/migration-008-category-parent-hierarchy.spec.ts` | 新增（8 例） |
| `src/tests/category-repository.spec.ts` | 扩展层级测试矩阵（62 例）；夹具升级 001→008；错误码全集断言 15→18 |
| `src/tests/category-ipc.spec.ts` | 扩展 IPC 层级广播契约（20 例）；夹具升级 001→008 |
| `src/tests/category-i18n-contract.spec.ts` | 错误码交叉校验 15→18；新增层级三键四语言齐备断言 |

### 1.2 白名单外的一并必要对齐（如实披露，共 2 个文件 3 处，均为既有硬编码计数/夹具与白名单变更的事实性联动，无行为语义修改）

| 文件 | 原因 | 修改内容 |
|---|---|---|
| `src/tests/migration-004-category-registry.spec.ts` | 其断言「注册表恰为 7 个且最新为 007」被白名单内 index.js 注册 008 必然打破 | 断言更新为 8 个且新增 MIGRATIONS[7]=category-parent-hierarchy 校验（先例：23B-02 轮 preload-contract/media-group-ipc 通道计数随新增通道对齐） |
| `src/tests/category-allowed-types.spec.ts` | 其断言「PUBLIC_ERROR_CODES 合计 15 个」被白名单内三错误码新增必然打破 | 计数断言 15→18，其余原样 |
| `src/tests/migration-005-folder-parent-index.spec.ts` | 其 createV4Db 夹具缺少真实 v4 库必有的分类表族（migration 004 已建），迁移 008 对缺表 fail-closed 属正确行为 | 夹具补建 categories 等 5 张表使其与真实 v4 schema 一致 |

若 Codex 判定上述联动超出许可，可回退这 3 处并就「既有测试与新迁移序列的兼容策略」重新裁决；本批其余全部改动均在白名单内。

## 2. 迁移 008 结构与回滚行为

- 导出 `{ version: 8, name: 'category-parent-hierarchy', up(db), validate(db) }`，头注注明 user_version 由 runner 写入。
- `up()` 步骤：① PRAGMA table_info 幂等护栏（列已存在则跳过加列）；② 无列时 `ALTER TABLE categories ADD COLUMN parentId TEXT REFERENCES categories(id)`（默认 NULL，旧分类升级后全部为根）；③ `CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parentId) WHERE parentId IS NOT NULL`（部分索引天然幂等）；④ 自检：前后行数一致；本次新加列时全部行 parentId 必须 NULL，否则抛错整体回滚。
- `validate()`：parentId 列存在、idx_categories_parent 存在且 SQL 含 WHERE parentId IS NOT NULL。
- 回滚行为（M8-06 实测）：预置同名表迫使 CREATE INDEX 失败时，事务整体回滚——user_version 保持 7、已加的 parentId 列消失、行数不变、备份文件保留。
- 注册：index.js 按 version 升序追加；runner 重复/乱序/断档校验通过（M8-07）。

## 3. 可选 parentId：「省略」与「显式 null」的区别

- **CreateInput.parentId**：省略或 null = 创建为根；非空字符串必须过 validateCategoryId 形状校验（否则事务外 INVALID_INPUT 零触库）。
- **UpdateInput.updates.parentId**：字段省略（含显式 undefined）= 不改变现有 parentId，UPDATE 语句保持既有形态、不引用 parentId 列；显式 null = 移动到根（newParentDepth=0），仍执行子树高度校验。二者在实现中以 `'parentId' in updates && updates.parentId !== undefined` 与 `updates[k] !== undefined` 的 presentKeys 口径严格区分。
- 兼容护栏：未含迁移 008 的历史库（现仅存于旧测试夹具）按升级前语义运行——无 parentId 列时不引用该列；显式请求层级操作会因 SQL 引用缺失列自然 fail-closed（DATABASE_ERROR）。生产库经 runner 恒为 v8+。

## 4. 唯一错误优先级的逐步对应实现（§7-A）

事务外（任一失败 INVALID_INPUT 且零触库，测试 invalidInputTouchesDatabaseZeroTimes 以工厂计数证明 opened=0）：

1. input 普通对象检查 → `updateCategory` 入口；
2. categoryId 过 validateCategoryId；updates 存在时其 parentId 形状校验（null 合法 / 字符串必须合法分类 id）；
3. expectedVersion 正整数；
4. updates 白名单（allowedKeys 增加 parentId）+ displayName/icon/color/description/isHidden/allowedResourceTypes 规范化；
5. 形状失败返回 INVALID_INPUT，不触库。

事务内（同一 IMMEDIATE 写事务、同一权威快照）：

1. SELECT 当前分类行；2. 不存在 → CATEGORY_NOT_FOUND；3. version 不符 → VERSION_CONFLICT；4. system 设置 parentId 或改 allowedResourceTypes → CUSTOM_ONLY_OPERATION；5–10. enforceHierarchyGateTx 单一实现：目标存在且 custom → CATEGORY_INVALID_PARENT → walkAncestorsTx 祖先环检测（遇被移动节点自身 → CATEGORY_PARENT_CYCLE；既有他环 → DATABASE_ERROR）→ 计算 newParentDepth（目标父深度，根=1）→ computeSubtreeHeightTx 后代遍历求 subtreeHeight → 公式超 3 → CATEGORY_PARENT_DEPTH_EXCEEDED；11. allowedResourceTypes 收窄成员冲突检查（其他字段业务校验）；12. 原子 UPDATE（含 parentId 时使用带该列的语句变体）、version+1、updatedAt；13. 提交成功后 handler 恰好广播一次 update。

公开优先级链与设计逐字一致：INVALID_INPUT → CATEGORY_NOT_FOUND → VERSION_CONFLICT → CUSTOM_ONLY_OPERATION → CATEGORY_INVALID_PARENT → CATEGORY_PARENT_CYCLE → CATEGORY_PARENT_DEPTH_EXCEEDED → 其他字段业务错误 → DATABASE_BUSY / DATABASE_ERROR。十项组合用例（staleVersionAndInvalidParentReturnsVersionConflict 等）全部按此优先级断言通过。

## 5. 宽树遍历算法及为何不会误拒 33/100 叶子（§7-B）

- **祖先链**（walkAncestorsTx）：沿单一 parentId 向上，visitedIds 防环；再次遇到 selfCycleId → CATEGORY_PARENT_CYCLE，遇到其他任何节点 → 既有损坏环 fail-closed DATABASE_ERROR；唯一节点数超过 totalCategoryCount（同一事务内 SELECT COUNT(*) FROM categories）→ DATABASE_ERROR。strict 模式下父行缺失同样 fail-closed；getCategory 读路径 strict=false，断链返回可得前缀（§7 行 12）。
- **后代遍历**（computeSubtreeHeightTx）：BFS，队列项为 `{ nodeId, relativeDepth }`（当前节点 relativeDepth=1）；每个唯一节点只处理一次、第二次出现即损坏 fail-closed；上界同 totalCategoryCount；subtreeHeight = 最大 relativeDepth。
- **为何不误拒宽树**：CATEGORY_MAX_DEPTH=3 只是路径深度限制。subtreeHeight 取最大相对深度而非访问节点数——33 或 100 个直接叶子的父分类高度恒为 2（真实建行实测：parentWith33LeafChildrenComputesSubtreeHeightTwo / parentWith100LeafChildrenComputesSubtreeHeightTwo 先移到根下成功 1+2=3，再挂深度 2 目标被拒 2+2=4，反证高度恰为 2）。wideSubtreeDepthFormulaUsesMaxPathNotNodeCount 用等节点数对照对（深径 102 节点 vs 纯宽 102 节点）锁定公式取最大路径：深径被拒、纯宽放行。全程不存在 WALK_CAP、32 步等固定上限。
- **损坏注入实测**：祖先他环（甲乙互指）、被移动节点 parent 指入自身子树、自指节点三类损坏均快速返回 DATABASE_ERROR 不悬挂（corruptAncestorCycleFailsClosedWithoutHanging / corruptDescendantCycleFailsClosedWithoutHanging / duplicateDescendantVisitFailsClosed）。
- **审计**：descendantTraversalVisitsEachUniqueCategoryOnce 通过 prepare 层计数包装证明 5 节点子树恰扫描 5 次；descendantTraversalNeverExceedsAuthoritativeCategoryCount 证明 40 次扫描 ≤ 权威总数。

## 6. 删除提升与 version 递增行为（§7-C）

- 同一 IMMEDIATE 事务顺序：SELECT（NOT_FOUND → SYSTEM_CATEGORY_UNDELETABLE → VERSION_CONFLICT 维持既有顺序）→ 提升直接子分类（单条 UPDATE SET parentId=被删者的父 id、version=version+1、updatedAt=同一次事务生成的 now WHERE parentId=被删 id；每直接子恰递增一次，孙级零接触）→ 清理 category_members → category_pending_members → legacy units tombstone → 最后 DELETE 被删行。
- 返回 `{ removedMembers, removedPending, promotedChildren }`；除 parentId/version/updatedAt 外子分类字段全部原样（deletePromotesSingleChildBumpsVersionOnceAndRefreshesUpdatedAt 逐字段断言）。
- 陈旧期望失效：staleExpectedVersionUpdateAfterPromotionGetsVersionConflict / staleExpectedVersionMoveAfterPromotionGetsVersionConflict 证明提升后旧 expectedVersion 必得 VERSION_CONFLICT。
- 整体回滚：promotionFailureRollsBackAllStructureVersionsAndRelations 在最终 DELETE 注入失败，提升、成员关系全部还原。
- 广播：deleteWithChildrenReturnsPromotedChildrenAndBroadcastsExactlyOnce 证明恰一次 delete 广播；deletePathMakesZeroResourceOrFileDeleteCalls 以 SQL 全量审计证明删除路径零资源表/resource_folders 写操作、资源行完好。grandchildRowsNotIncremented 证明孙级三列零变化。

## 7. 测试执行记录（真实命令与结果）

| # | 命令（cwd = green-resources-manager） | 退出码 | 结果 |
|---|---|---|---|
| 1 | `npx tsc --noEmit --pretty false` | 0 | 0 diagnostics |
| 2 | 定向批次：`npx vitest run migration-008… category-repository category-ipc category-i18n-contract category-allowed-types category-counts category-members category-members-apply category-members-hydrate category-legacy-import fix1-category-create-chain migration-004… migration-runner… preload-contract media-group-ipc` | 0 | **15 files / 408 passed / 0 failed** |
| 3 | `npm run test:run -- --silent=passed-only` | 0 | **290 files / 5863 passed / 4 skipped / 0 failed** |
| 4 | `npm run build` | 0 | ✓ built in 8.79s |
| 5 | `node scripts/check-ui-emoji.js` | 0 | 正式 UI 无 Emoji/符号图标 |
| 6 | `git diff --check` | 0 | 干净（修复一处本批新增 EOF 空行后复跑通过） |
| 7 | `node --check` 于 008 迁移 / category-repository.js / migrations/index.js | 0×3 | 语法通过 |

关键新增/扩展测试文件计数：migration-008 spec 8 例；category-repository.spec 62 例；category-ipc.spec 20 例；category-i18n-contract.spec 9 例。

## 8. Build 结果

- `npm run build` exit 0，✓ built in 8.79s，产物写入 dist/（本轮未运行 Electron smoke，按批 1 门槛无需 Electron；批 10 整体验收统一执行）。

## 9. 数据库与 Git 安全核对（结束前实测）

- 真实 database.db：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC mtime `2026-08-23T08:43:58.4133014Z` —— 开始前与结束前完全一致（本轮全部测试仅使用 :memory: 或独立临时目录）。
- Backups 目录：670 files / 65863680 bytes，与基线一致（本轮全量测试曾经由既有 migration-runner 默认 backupDir 行为产生 3 个 `backup-v0-to-v8-*` 测试工件，已逐一核实并删除，恢复基线）。
- HEAD：`110debbeac686d1ea121b9b6f93fa795f71f268b`（未回退）；`remote.origin.pushurl=DISABLED`；`push.default=nothing`。
- `pet-data.json` 不存在；桌宠冻结区零改动；`src/fun-ui` 既有脏子模块保持原样。
- 未 commit/push/publish/PR；未 reset/checkout/restore/clean/stash；未 npm install/npm ci。
- 本轮调试用临时探针均位于系统 TEMP 并已全部删除；项目内无 tmp/orig/rej/coverage 新增（`.codex-temp` 为 Codex 既有目录）。
- 如实披露：一次临时调试探针曾在未注入临时工厂前调用 repository（默认工厂指向真实库），该次调用立即失败且未产生任何写入（上述三项指纹与 mtime 均未变化的直接证据）；随即修正探针顺序为「先注入临时工厂」，此后全部调用均隔离。

## 10. 范围声明：未实施批 2 及后续功能

本批仅落地 v4 报告 §15 批 1（数据契约 + 迁移 008 + repository + 类型 + 四语言文案 + 测试）。**未进入**：批 2 分类中心工作区外壳与计数纪律、批 3 卡片与更多菜单、批 4 范围搜索父路径、批 5 对话框父级选择与应用内确认、批 6 中央树化与面包屑、批 7 右栏上下文、批 8 移动拖拽键盘替代、批 9 删除收口与三投影一致性、批 10 Electron 真实验收；亦未进入 Round 23D 资源页重构、23E 搜索收藏、第 24 阶段主题精修或桌宠。现有 UI 行为零变化（现 UI 不发送 parentId，升级后全部为根；categoryGet 多返回的 ancestors 与 delete 多返回的 promotedChildren 由现有 UI 忽略）。

完成后立即停止，等待 Codex 独立验收；不自行开始下一个小阶段。
