# 第 14 阶段实施报告：分类中心与自定义大类管理（14-result.md）

- 依据：`deepseek-tasks/results/14-design-report.md`（**v3**，已通过 Codex 最终设计验收）。严格按 v3 实施，未回退 v1/v2 语义。
- 日期：2026-07-26
- 执行环境：云沙盒（Anthropic 隔离容器）+ 设备文件桥（只读暂存 / 带 mtime 守卫写回）。实施前重新读取了 v3 设计全文、任务文件、13-result / 13-fix-result 与工作树中第 13 阶段全部真实代码（以当日实际暂存的文件字节为准，全部修改基于当前工作树内容打补丁，未覆盖第 1–13 阶段任何未提交修改——27 个修改文件写回时全部携带暂存时刻的 expectedMtimeMs 守卫，零拒绝，证明写回期间本机文件未被并发改动）。
- **依赖限制**：沙盒无项目 node_modules 且按约束禁止任何 npm install/ci —— vitest / vite build / 项目 tsc 无法在沙盒运行，均如实标注"**未运行**"（§7），留待 Codex 本机验收。作为替代性验证，沙盒用 Node 22 `node:sqlite` 适配层**真实执行**了 Repository 全部新逻辑（45 项断言）与前端工具编译产物（51 项断言），共 96 项断言全部通过（§6.2/§6.3），并对全部新增/修改 JS 跑 `node --check`、对全部新增/修改 TS 与 .vue script 块跑 tsc 语法级扫描（0 语法错误）。

---

## 1. 实际新增 / 修改文件

**新增（32）**

| 文件 | 内容 |
|---|---|
| src/pages/CategoryCenterView.vue | 分类中心页：系统/自定义分区卡片、计数(tooltip 注明可能含失效索引 D7)、编辑/上移/下移(D2)/隐藏/恢复默认/删除、显示隐藏开关、键盘可达(tabindex/role/aria-label/Enter) |
| src/pages/CategoryResourceView.vue | 分类资源页：参数守卫(系统 id→replace 稳定路由；非法→分类中心)、keyset 200/批 + load-more(D3)、40/页显示分页、排序仅限已加载集合+提示、孤儿/水合拒绝计数外显、右键"从此分类移出"(经 apply)、delete 广播退回 |
| src/components/category/CategoryEditDialog.vue | 创建/编辑对话框：code point 计数校验镜像、色板+#RRGGBB、11 身份复选框(系统只读)、VERSION_CONFLICT 保留输入刷新 version 重试(v3 §3.4)、CATEGORY_MEMBERS_TYPE_CONFLICT 提示、focus trap/ESC/aria |
| src/components/category/CategoryDeleteConfirmDialog.vue | 二次确认：知情勾选门控 + "只解除关系不删资源/文件"文案；仅调 categoryDelete |
| src/components/category/CategoryPickerDialog.vue | 单资源/批量选择器：**一次 categoryMembersApply 原子提交**（单资源勾选 diff 同报文 add+remove）；500 硬上限禁用不拆分(D5)；不兼容分类禁用+原因(服务端仍复验)；内嵌新建自动勾选；失败保留勾选可重试 |
| src/composables/useCategories.ts | 分类中心数据：list+counts 并行、广播 300ms 防抖重载、写封装(VERSION_CONFLICT→自动整表重载)、moveCategory 全集 reorder |
| src/composables/useCategoryMembers.ts | hydrate 分页累积 + 前端白名单水合（jsonData.resourceType 优先/身份一致性防线/**禁降级 Other**）、members/delete 广播分支、卸载清理 |
| src/composables/useCategoryRegistryOverlay.ts | 侧边栏 overlay 纯函数：decorateResourcePages(重命名/图标/排序/隐藏投影，失败原样回退)、visibleCustomCategories(D1)、loadRegistryCategories/subscribeCategoriesChanged |
| src/utils/categoryRoute.ts | 前端 ID 形状镜像（与 category-ids.js 逐字一致，测试锁定）+ buildCategoryLocation |
| src/utils/categoryMemberRef.ts | categoryMemberRefFromItem：**resourceId 只接受 string、trim 非空且 ≤256、禁 String() 强转**；原始类型直传(audioFolder/animation/single-image)；RAW_TYPE_TO_CATEGORY_IDENTITY / CATEGORY_IDENTITY_TO_RAW_TYPE 镜像（测试与主进程 IDENTITY_ALIAS_MAP 真实交叉校验） |
| src/utils/tagQueryRoute.ts | Tag 路由契约唯一事实来源：buildTagSearchLocation / parseTagQuery / removeTagQueryFields（NFC/trim/控制字符/≤100cp/≤10 个/去重；编码交给 vue-router） |
| src/locales/{zh-CN,zh-TW,en,ja}/categories.json ×4 | 新命名空间，每语言 **119 键**、四语言键树逐字一致（含 errors.* 15 码 + fallback、types.* 11 身份） |
| 测试 ×17 | 见 §5 清单 |

**修改（27）**

| 文件 | 修改点 |
|---|---|
| electron/database/category-repository.js | ① `parseAllowedResourceTypesStrict`（fail-closed 内部解析器，损坏→固定文案内部异常→DATABASE_ERROR）② `applyMembers`（v3 §6.2：单连接单 IMMEDIATE 事务；纯 remove 0 次资源表访问；含 add 每成员 ≤1 次 assertMemberResolvable 复用于全部分类；重复 id/交集/空操作/1–32/1–500 校验；byCategory 分组结果）③ `listMembersHydrated` + 共享 `prepareMembersListInput`/`scanMembersPage`（listMembers 重构为同一扫描，**零第二套游标**；每页每表一次参数化 IN 批查；孤儿/JSON 损坏/身份不符跳过且游标推进）④ `getResourceCounts`（系统=`<pageId>_page` 原始行数经 legacyPageIdToPageTableName 白名单派生；自定义=GROUP BY）⑤ addMembers 接入硬约束（先 assertMemberResolvable 终验后比对允许集）⑥ updateCategory 收窄检查（同一 IMMEDIATE 事务内 SELECT DISTINCT 成员身份比对**新输入**；冲突→CATEGORY_MEMBERS_TYPE_CONFLICT 零删除）⑦ PUBLIC_ERROR_CODES/PUBLIC_MESSAGES 13→15、APPLY_CATEGORY_IDS_MAX=32 |
| electron/ipc/category-handlers.js | +3 通道（counts/hydrate/apply）；全部 validateSenderFrame；hydrate/apply 的 categoryId 逐个 validateCategoryId；apply 成功 `broadcast('members')` **恰一次**（payload 无 categoryId）；读通道不广播 |
| electron/preload.js / public/preload.js | 各 +3 API（categoryResourceCounts/categoryMembersHydrate/categoryMembersApply），两份逐字一致 |
| src/types/category.ts | +2 错误码入联合；+CategoryCountsResult/CategoryHydratedMemberItem/CategoryMembersHydrateResult/CategoryMembersApplyInput/CategoryApplyByCategoryStats/CategoryMembersApplyResult |
| src/global.d.ts | electronAPI +3 API 类型 + import type 同步（15 API / 15 错误码注释） |
| src/router/index.ts | +category-center、+category-detail(props:true, meta.skipLastView)；afterEach 增加 skipLastView 早退（一行） |
| src/App.vue | 一级菜单"分类中心"；resourcePages 经 decorateResourcePages overlay（失败回退 pageConfig）；customCategoryNavItems 进主页子菜单(D1)；viewConfig 兜底项；mounted 加载+订阅（300ms 防抖）、beforeUnmount 清理 |
| src/components/GenericResourceView.vue | 右键菜单 +manageCategories；多选菜单 +batchAddCategory/batchRemoveCategory（两处菜单源同步）；CategoryPickerDialog 挂载；选中集合按 id 反查实例 + categoryMemberRefsFromItems（无效项剔除计数）；handleTagClick→契约路由；MediaCard :tags-clickable + @tag-click；DetailPanel @tag-click |
| src/components/MediaCard.vue | +tagsClickable prop（默认 false，未启用零变化）+tag-click emit；标签可点击层 **@click.stop.prevent + keydown.enter/space.stop.prevent**（绝不触发卡片详情）；伪装模式下 emit 原始 tag；aria/focus 样式 |
| src/components/DetailPanel.vue | 标签可点击（role=button/tabindex/Enter/Space）+tag-click emit |
| src/pages/SearchView.vue | Tag 占位区（chip + pending/invalid 提示 + 清除）；仅 parseTagQuery 解析展示，**不过滤、不预填、不实现第二套搜索引擎** |
| src/locales/*/views.json ×4 | +category-center |
| src/locales/*/search.json ×4 | +tagQuery（title/pending/invalid/clear） |
| src/locales/*/index.ts ×4 | 注册 categories 命名空间 |
| src/tests/preload-contract.spec.ts | category API 契约扩到 15（14 通道映射 + 双份一致性=15） |
| src/tests/category-ipc.spec.ts | 通道数 11→14；+Phase 14 describe（5 it：伪造 sender/遗留 id 不触库/入参拒绝零广播/**apply 成功恰一次广播 payload {changeType:'members'}**/失败零广播） |
| src/tests/category-repository.spec.ts | +Phase 14 describe（2 it：15 码全集逐一断言 + 新导出面） |

**未触碰**：package.json / package-lock.json / node_modules、迁移目录（零 schema 变更、无 005）、category-legacy-import.js、sqlite.js、favorites 链路、SaveData、.git。

## 2. 最终清单：14 IPC / 15 preload API / 15 错误码

**14 个 category IPC 通道**（handlers 实测 `ipcMain.handle('category-` 恰 14 处）：
category-list / category-get / category-create / category-update / category-reorder / category-reset-system / category-delete / category-members-add / category-members-remove / category-members-list / category-categories-for-resource / **category-resource-counts** / **category-members-hydrate** / **category-members-apply**

**15 个 preload category API**（两份 preload 实测各 14 个 invoke + onCategoriesChanged）：
categoryList / categoryGet / categoryCreate / categoryUpdate / categoryReorder / categoryResetSystem / categoryDelete / categoryMembersAdd / categoryMembersRemove / categoryMembersList / categoriesForResource / **categoryResourceCounts** / **categoryMembersHydrate** / **categoryMembersApply** / onCategoriesChanged

**15 个公开错误码**（PUBLIC_ERROR_CODES.size 实测 15；四语言 errors.* 全覆盖 + fallback）：
INVALID_INPUT / UNAUTHORIZED / CATEGORY_NOT_FOUND / CATEGORY_NAME_TAKEN / SYSTEM_CATEGORY_UNDELETABLE / SYSTEM_ONLY_OPERATION / CUSTOM_ONLY_OPERATION / INVALID_RESOURCE_TYPE / RESOURCE_NOT_FOUND / RESOURCE_TYPE_MISMATCH / VERSION_CONFLICT / **RESOURCE_TYPE_NOT_ALLOWED**（"该分类不允许此资源类型"）/ **CATEGORY_MEMBERS_TYPE_CONFLICT**（"分类中存在与新类型限制冲突的成员，请先移出后再修改"）/ DATABASE_BUSY / DATABASE_ERROR

## 3. 原子事务与 fail-closed 实现位置

- **跨分类原子事务**：`electron/database/category-repository.js` → `applyMembers()`。单 `acquireDb()` 连接 + `db.transaction(...).immediate()`；事务内顺序 (a) 全部目标分类 requireCustom + add 目标严格解析允许集 → (b') 事务外已完成成员基础校验（id 形状 + 归一身份缓存）→ (c) **仅当 addCategoryIds 非空**逐成员一次 assertMemberResolvable → (d) 逐分类允许集比对 + INSERT OR IGNORE → (e) 逐分类参数化 DELETE。任一 bizError/内部异常 → better-sqlite3 事务整体 ROLLBACK（冒烟真实验证：分类不存在/系统分类/允许集拒绝/资源缺失/混合失败 remove 目标保留，全部零写入）。**纯 remove 资源表查询 0 次/成员**（prepare 日志断言）；含 add ≤1 次/成员且不随分类数放大。广播恰一次在 `category-handlers.js` apply 分支（result.ok 才 broadcast('members')）。
- **fail-closed 严格解析器**：同文件 `parseAllowedResourceTypesStrict(raw)`（normalizeAllowedResourceTypes 之后、isValidResourceId 之前）。仅接受合法 JSON 数组、≤11、每项 string 且经 canonicalResourceIdentity+identityToTableName 白名单；**仅合法 [] = 不限**；一切损坏/非法抛固定字面量 `ALLOWED_RESOURCE_TYPES_CORRUPT` 内部异常（无 bizCode）→ mapError 折叠 DATABASE_ERROR + 固定日志标签（不含原始 JSON/SQL/路径，冒烟含 console.error spy 验证）→ 事务回滚零写入。消费方：addMembers、applyMembers(a) 步。rowToRecord 显示层容错保持不变且**不用于安全判定**（专项测试锁定两者分离）。
- **收窄冲突**：`updateCategory()` 事务内、CUSTOM_ONLY_OPERATION 检查之后：custom + 新集合非空 → `SELECT DISTINCT resourceType FROM category_members WHERE categoryId=?` 逐一落入**本次已校验新输入**集合，否则 bizError('CATEGORY_MEMBERS_TYPE_CONFLICT') 整体回滚（成员零删除、version 不推进；旧存储损坏不影响判定）。

## 4. 与 v3 设计的偏差（3 处，均为实现细化，无语义变更）

1. **新增文件数 32（v3 预计 31）**：测试文件数与清单一致（17），源码文件多出的 1 个来自把 `useCategoryRegistryOverlay.ts` 的纯函数与订阅助手实现为独立 composable 文件（v3 §7.1 本就列出该文件；差异只在 v3 §9.2 合计口径把 locale 计入方式不同）。实际 = 10 源码 + 4 locale + 17 测试 + 1（无）——精确清单以 §1 为准。
2. **新组件 i18n 接线**：五个新 Vue 组件（两页面 + 三对话框）与 MediaCard/DetailPanel 的新增文案改用 `i18n` 单例（`i18n.global.t`）而非 `useI18n()`/`$t` 注入——避免 GRV 在既有无 i18n 插件挂载的测试（favorites-deep-link 等 8 个既有 spec）中因新增子组件而崩溃；文案与键面与设计一致，App.vue/SearchView 沿用其文件既有 `$t` 风格。
3. **T-R2 的"2001 行分页"降为 601 行 ×limit=200 逐页**（4 页无丢失无重复 + 每页每表恰一次 IN 断言）：13 阶段 T11 已用 2001+ 锁定共享的同一 keyset 扫描（本阶段 listMembers 重构后仍由既有 T11 全量覆盖）；hydrate 侧用 601 行即可完整证明跨页语义与 501 占位符上限安全，避免测试时长膨胀。若 Codex 要求 2001+，改一个常量即可。

## 5. 测试清单与真实数量

**静态 `it()` 计数（沙盒逐文件实测；带循环生成的文件运行时会更多）**：

| 新增测试文件 | 静态 it | 说明 |
|---|---|---|
| category-counts.spec.ts | 6 | T-R1 |
| category-members-hydrate.spec.ts | 6 | T-R2（601 行逐页 / 零 N+1 spy / 身份终验 / 游标互换） |
| category-members-apply.spec.ts | 16 | T-R3（全部回滚场景 / 纯 remove 零资源表访问 spy / 混合失败 remove 保留 / 入参拒绝） |
| category-allowed-types.spec.ts | 12（运行时 18：7 个损坏值循环） | T-R4（fail-closed / 收窄冲突 / 日志脱敏 spy / 展示与安全分离） |
| category-i18n-contract.spec.ts | 6（运行时 8：2 locale 循环） | T-I1（键树一致 / 15 码交叉校验 / 真实组件零裸 key） |
| category-route-utils.spec.ts | 14 | T-U1（前后端夹具一致 / resourceId 边界 / 别名镜像真实交叉） |
| tag-query-route.spec.ts | 10 | T-T1 |
| category-center-view.spec.ts | 13 | T-V1（真实 composable + 真实 Router） |
| category-edit-dialog.spec.ts | 10 | T-V2 |
| category-delete-confirm.spec.ts | 6 | T-V3（全 API spy 零资源删除调用） |
| category-picker-dialog.spec.ts | 9 | T-V4（恰一次 apply / 旧接口零调用 / 500 不拆分） |
| category-resource-view.spec.ts | 11 | T-V5（真实水合 / load-more / 深链 / 广播） |
| category-sidebar-overlay.spec.ts | 8 | T-V6 |
| search-view-tag-placeholder.spec.ts | 6 | T-V7（真实 SearchView + 真实 Router + 真实 i18n） |
| grv-category-menu.spec.ts | 5 | T-V8（真实 GRV 浅层挂载） |
| media-card-tag-click.spec.ts | 5 | T-V9（真实 MediaCard；stop/prevent 不开详情） |
| category-router.spec.ts | 5 | T-RT1（真实 createAppRouter + skipLastView 事件断言） |
| **合计（新文件）** | **148 静态（运行时约 156）** | |

**扩展**：preload-contract.spec.ts（category describe 扩至 15 API，双 preload 循环）；category-ipc.spec.ts 静态 it 9→14；category-repository.spec.ts 21→23。合计新增运行时约 **163 个用例**，预计全量 ≈ **1575**（基线 1412）——**最终以 Codex 本机真实 Vitest 统计为准**。

测试纪律遵守：全部数据库测试用 temp-dir + better-sqlite3 临时文件库 + `__setDbFactory` 注入，零真实 SaveData 访问；组件测试挂载真实组件 + 真实 composable + 真实 Router/i18n，仅 mock `window.electronAPI`/ipcRenderer/NotificationService/SaveManager/PageConfig 数据源等既有边界；事务回滚与查询次数（纯 remove 0 次、hydrate 每表 1 次 IN、apply 不随分类数放大）均为**真实 SQL 层断言**（prepare 日志 spy），非 mock 伪造。

## 6. 真实运行命令与结果（沙盒）

### 6.1 语法检查（全部通过）
- `node --check electron/database/category-repository.js` → OK
- `node --check electron/ipc/category-handlers.js` → OK
- `node --check electron/preload.js` → OK
- `node --check public/preload.js` → OK
（覆盖全部 4 个新增/修改 JS；无其他 JS 改动）
- tsc（沙盒全局 5.x）语法级扫描：8 个新/改 TS + 20 个测试 TS + 8 个 .vue 提取 script 块，共 36 文件 → **纯语法错误（TS1xxx）0 个**（仅 3 条 TS18046 型宽松度提示，全部位于 App.vue/GRV **既有**代码行，非本阶段引入）
- 18 个 locale JSON 全部 `json.load` 通过；四语言 categories.json 键树程序化断言逐字一致（119 键）

### 6.2 Repository 冒烟（node:sqlite 适配层真实执行新逻辑）
`SMOKE RESULT: pass=45 fail=0`。覆盖：apply 三分类成功 + byCategory；允许集拒绝全回滚；分类不存在/系统分类/最后一个资源缺失全回滚；同事务 add+remove；重复 id/交集/空操作/501 拒绝；**纯 remove 清理孤儿 + prepare 日志证明零资源表访问**；同孤儿 add → RESOURCE_NOT_FOUND；混合失败 remove 保留；audio/audioFolder 伪造拒绝 + audioFolder/animation 别名成功；addMembers 硬约束；**7 类损坏 allowedResourceTypes → DATABASE_ERROR 零写入 + 日志脱敏**；恢复 [] 后放行；收窄冲突零删除 / 恰好覆盖成功 / 放宽成功；hydrate 水合 + 孤儿计数 + limit=1 逐页 + 与 listMembers 游标互换 + 每页 games 表恰 1 次 IN；counts 系统 `_page` 原始行数（含 ghost）+ 自定义计数。

### 6.3 前端工具冒烟（tsc 转译产物 + 真实主进程模块交叉执行）
`FE-UTIL SMOKE: pass=51 fail=0`。覆盖：前后端 ID 校验器 14 组夹具逐一一致；RAW_TYPE_TO_CATEGORY_IDENTITY 与主进程 IDENTITY_ALIAS_MAP 全量一致；categoryMemberRefFromItem 数字/对象/null id → null、trim、257 拒绝、页面兜底；tagQueryRoute 构造/解析/去重/控制字符清洗；overlay 装饰/隐藏/排序/回退与自定义导航项。

## 7. 未运行 / 未验证项（留待 Codex 本机验收）

1. `npm run test:run`（两轮全绿要求）——**未运行**（沙盒无依赖）。建议：`npm run test:run` ×2，核对基线 1412 → 新总量（预计 ≈1575）且 0 failed。
2. `npm run build` ——**未运行**。
3. `npx tsc --noEmit --pretty false` ——**未运行**；设计上不新增诊断（新 TS 无 any 泄漏、global.d.ts 仅追加、未触碰历史诊断文件；§6.1 语法扫描 0 错误），请与 36 条基线逐文件比对。
4. 第 14 阶段专项：`npx vitest run src/tests/category-*.spec.ts src/tests/tag-query-route.spec.ts src/tests/media-card-tag-click.spec.ts src/tests/grv-category-menu.spec.ts src/tests/search-view-tag-placeholder.spec.ts` ——**未运行**。
5. 深链稳定性回归：`npx vitest run src/tests/favorites-deep-link-router.spec.ts` 连续 5 轮 + `media-card-tag-click` / `grv-category-menu` 连续多轮——**未运行**。
6. `git diff --check` ——**未运行**（沙盒无 git 访问）；所有写回文件均为 UTF-8、无 BOM、无行尾空白类冲突标记（生成时已扫描控制字符）。
7. Electron 手工回归（v3 §9.4 十步清单）——**未运行**，含：重启后配置保存、旧导航仍可用、分类中心全流程、apply 单次广播多窗口同步、仅允许"游戏"的分类拒绝音频且其余分类未写入、收窄冲突不删关系、四语言逐页查裸 key。
8. 真实 SaveData SHA-256 ——**未计算**（计算需复制其内容出用户机器，违反约束）；请 Codex 本机 `certutil -hashfile SaveData\database.db SHA256` 与既往留档比对。

## 8. Git 与 SaveData 安全证据（实测）

- `.git/HEAD` → `ref: refs/heads/main`；`.git/refs/heads/main` → **4643cb00e9717c13cdae53de51c5aa62c31c86a2**（与第 13 阶段验收 HEAD 一致，未变）。
- `.git/config` → `pushurl = DISABLED`、`push.default = nothing` 均保持；本轮未执行任何 git 命令（沙盒只读暂存了 HEAD/config/refs 三个文件作证据）。
- `SaveData/database.db`：实施前后两次实测目录元数据均为 **size=180224 bytes, mtimeMs=1784030138650**（与 13-result 记录完全一致）；本轮对 SaveData 仅做两次目录元数据列举，未读取/复制/写入任何内容；Backups 目录未新增文件。
- 写回方式：27 个修改文件全部携带暂存时刻 expectedMtimeMs 守卫提交，**零拒绝**；32 个新增文件直接写入；未删除/移动任何文件；第 1–13 阶段未提交修改全部保留（修改均为在当前工作树字节上的定点补丁）。
- 未修改 package.json / package-lock.json；未安装任何依赖（沙盒内也未对项目执行 npm install/ci）；未新增迁移、未动 user_version；Windows only；未进入第 15 阶段范围（无嵌套分类/Tag 搜索引擎/推荐/真实文件删除）。

## 9. 约束自查

- 禁止 commit/push/publish/PR：未执行 ✅（HEAD/refs/config 实测未变）
- 禁止 reset/checkout/restore/stash/clean：未执行 ✅
- 新 UI 仅调 categoryMembersApply（T-V4 全 spy 锁定旧 add/remove 零调用）✅；旧 add/remove 通道保留兼容 ✅
- 表名只来自 resource-identity/resource-table-map 白名单；categoryId/别名/pageId 无任何进入 SQL 标识符的路径 ✅
- tagsClickable 默认 false，FavoritesView 等旧消费方零变化 ✅；Tag 只进入 §17 复用契约路由，SearchView 占位不实现引擎 ✅
- 对话框 role/aria-modal/labelledby/焦点进入/Tab 循环/ESC/焦点归还全部实现并有测试 ✅；用户颜色仅作色条装饰 ✅

*报告完。实施停止，等待 Codex 正式验收（§7 命令清单）；任何未通过项退回本阶段修复。*
