# 第23阶段｜删除父分类时子分类提升数量确认与三投影一致性收口（Round 23C 批 9）实施报告

- 日期：2026-08-27
- 性质：**新实施，等待 Codex 独立验收；不自行宣称通过。** 只实施设计 v4 §15 批 9 白名单；未进入批 10（Electron 整体验收）、23D/23E、第 24 阶段或桌宠。
- 权威输入：MASTER-PLAN.md、CURRENT-STATE.md（ACCEPT-125 后）、v4 设计（§7-C/§12/§13/§15 批 9）、23-category-authoritative-response-integrity-identity-rework-codex-acceptance.md（ACCEPT-125）、真实 git 状态与代码。
- 安全：HEAD 前后一致（3fe83dcf21e893ef353c8af8ec45021d79cacf7a）；origin.pushurl=DISABLED、push.default=nothing；真实 database.db 严格匹配 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 / 450560 / UTC 2026-08-25T20:28:11.5803442Z；主 Backups（green-resources-manager\\Backups）670 files / 65863680 bytes；pet-data.json 不存在；四类系统临时项终态 0；src/fun-ui 既有脏子模块原样；桌宠冻结区零改动；未 commit/push/reset/install。

---

## 1. 实际修改文件

| 文件 | 修改类型 |
|---|---|
| green-resources-manager/src/components/category/CategoryDeleteConfirmDialog.vue | 新增 childrenCount prop + 子分类提升数量明示 + system fail-closed 守卫 |
| green-resources-manager/src/pages/CategoryCenterView.vue | 新增 directChildrenCountOf() + 传入 children-count + handleDeleted 改用真实 promotedChildren 回执 |
| green-resources-manager/src/locales/zh-CN/categories.json | delete 节新增 childrenUnknown/childrenZero/childrenPromote 三键 + 更新 note 与 success |
| green-resources-manager/src/locales/zh-TW/categories.json | 同上（繁体） |
| green-resources-manager/src/locales/en/categories.json | 同上（英文） |
| green-resources-manager/src/locales/ja/categories.json | 同上（日文） |
| green-resources-manager/src/tests/category-delete-confirm.spec.ts | 新增批 9 对话框行为用例（含 system fail-closed） |
| green-resources-manager/src/tests/category-center-view.spec.ts | 新增批 9 分类中心行为用例（含提升/撤退/投影同步） |
| green-resources-manager/src/tests/round23-category-projection-consistency.spec.ts | **新增**：center/sidebar/home/category-detail 三投影一致性验证 |

**未进入任何白名单外生产文件**：electron/database/category-repository.js、category IPC、preload、electron/main.js、migrations/schema/database、App.vue、GenericResourceView.vue、CategoryResourceView.vue 生产架构、HomeView.vue 与侧栏生产实现、资源/导入/搜索/收藏/推荐生产逻辑、主题系统、src/fun-ui、桌宠区域、SaveData/Backups/database.db 均零改动。

## 2. childrenCount 的真实计算来源

- 来源：CategoryCenterView.vue 新增 directChildrenCountOf(categoryId): number | null。
- 数据源为**当前权威分类树**：store.categories.value（权威 categoryList 结果），不是任何前端估算值。
- 只统计 parentId === categoryId 的**直接子分类**，绝不统计全部后代（孙级及更深不计入，由批 9-3 用例以「父分类→子分类→孙分类」真实构造验证 childrenCount=1）。
- 未知与真实 0/正数严格区分：
  - store.status.value !== 'loaded'（分类全集尚未成功加载）时返回 null（未知），绝不把未知伪装成 0；
  - 真实 0（无直接子分类）返回 0；
  - 正数按真实数量返回。
- 该数量与资源成员数量（store.countOf，成员关系数）完全独立、互不混淆；对话框内 memberCount 与 childrenCount 分别用不同段落/键展示，批 9 用例以「将解除 9 条分类关系」+「3 个直接子分类将上移一级」同时出现且互不覆盖验证。

## 3. promotedChildren 的消费与 toast 文案

- CategoryDeleteConfirmDialog.confirmDelete() 成功后 emit('confirmed', result.data) 把服务端**完整回执**（含 removedMembers / removedPending / promotedChildren）传给父级。
- CategoryCenterView.handleDeleted(data: CategoryDeleteResult) 改为：
  - 文本使用 t('categories.delete.success', { count: data.removedMembers ?? 0, promoted: data.promotedChildren ?? 0 })；
  - **promotedChildren 来自服务端真实回执**，绝不使用打开确认框时估算的 directChildrenCountOf 冒充（批 9-4 用例故意让估算=1、服务端回执=7，断言 toast 显示「上移 7 个子分类」而非估算的 1）。
- 四语言 success 文案（含 promoted 占位符）：
  - zh-CN：已删除分类并解除 {count} 条关系，上移 {promoted} 个子分类
  - zh-TW：已刪除分類並解除 {count} 條關係，上移 {promoted} 個子分類
  - en：Category deleted; {count} relations removed, {promoted} subcategories promoted
  - ja：カテゴリを削除し、{count} 件の関係を解除しました。{promoted} 個の子カテゴリを上移しました

## 4. 删除确认框明示子分类提升数量（childrenCount 展示）

CategoryDeleteConfirmDialog.vue 正文新增一段 .category-delete-children：

- childrenCount === null → categories.delete.childrenUnknown（「该分类的直接子分类数量暂不可用」），绝不显示 0 或伪升级数量；
- childrenCount === 0 → categories.delete.childrenZero（「此分类没有直接子分类需要上移」）；
- childrenCount >= 1 → categories.delete.childrenPromote（「{count} 个直接子分类将上移一级」）。

确认文案继续明确四项安全语义（note 更新）：只删除分类记录、只解除资源与分类关系、不删除资源记录、不删除磁盘文件；并新增「其直接子分类会提升到被删分类的原父级」。

## 5. 删除后右栏选中状态处理

- 分类中心：删除成功后通过既有广播/重载链（onContextBroadcast → store.handleBroadcast → scheduleReload → categoryList 权威整表重载），选中被删分类的 contextCategory（由 categories.find(id) 派生）随权威列表消失自动清空，回到稳定引导态（#right-content 不渲染，CategoryCenterWorkspace 显示右栏引导文案）。
- 真实挂载证据：批 9-5 用例选中父分类 → 删除 → 触发 delete 广播并推进 timers → 断言 [data-testid=category-context] 不再渲染（右栏退回引导态），且父分类从中心消失。
- 右栏上下文代表资源会话：useCategoryContextMembers.handleBroadcast({ changeType:'delete', categoryId }) 命中当前分类 → deleted=true → 页面 watcher 清空上下文（投影一致性用例专项验证 deleted=true）。
- 被删分类详情/categoryGet：categoryGet(deletedId) 返回 CATEGORY_NOT_FOUND，不显示陈旧记录。

## 6. center / sidebar / home / category-detail 投影刷新证据

三投影一致性由新增 round23-category-projection-consistency.spec.ts 以真实状态链/真实挂载验证：

- center：useCategories 完整权威状态链——delete 广播后 300ms 防抖重载，store.categories 读到父分类消失、子分类以 parentId=null 且 version+1（5→6）出现。
- sidebar 根级投影：visibleCustomCategories(await loadRegistryCategories())——父分类消失、子分类以根级出现在侧栏导航（不再重复显示为子级）。
- home 主要分类入口：useHomeCategoryEntries.load()——父分类消失、子分类以根级入口出现，且入口 id 与权威记录对齐。
- category-detail：**真实挂载 CategoryResourceView**（含路由 + MediaCard stub）——categoryGet 返回被提升子分类的 parentId=null、version=6、ancestors=[]，详情页读取新结构。
- postBroadcastProjectionsReadNewChildVersion：广播后中心与权威 categoryList 记录均读到提升子分类新 version=6。
- 重复广播防抖门禁：连续两次同类型 handleBroadcast 只触发一次 categoryList 重载（不产生重复读 IPC）。
- 广播刷新失败保留式规则：center reloadFailed=true 且保留旧列表；home refreshPreservingSnapshot 失败保留旧快照 + refreshFailed=true，不伪造空数据。

## 7. system / custom 权限矩阵（批 9 不回退）

- system：搜索 / 编辑 / 上移 / 下移 / 隐藏取消隐藏 / 恢复默认；**无删除、无移动父级**。
- custom：搜索 / 编辑 / 上移 / 下移 / 隐藏取消隐藏 / 移动父级 / 删除；**无恢复默认**。
- system 删除安全边界：
  - 页面无删除入口（菜单无 delete 动作，批 9-1 用例验证）；
  - 对话框 fail-closed：CategoryDeleteConfirmDialog.confirmDelete 对 category.kind === 'system' 直接置 SYSTEM_CATEGORY_UNDELETABLE 错误并返回，**绝不调用删除 API**（批 9 对话框用例以伪造 props 传入 system 分类验证 categoryDelete 零调用）。
- 隐藏/取消隐藏与系统分类恢复默认流程走既有广播刷新与既有冲突路径，未经任何削弱（既有回归用例持续通过）。

## 8. 资源与文件删除 API 零调用证据

- 对话框：category-delete-confirm.spec.ts 全 API spy（deleteResourceFromTable / sqliteDeleteResource / deleteFile / trashItem / folderDelete / categoryMembersRemove / categoryMembersApply / sqliteSavePageResources）断言删除流程除 categoryDelete 外**全部零调用**。
- 分类中心：category-center-view.spec.ts 批 9-8 用例同样全 API spy 断言删除路径零资源/文件删除调用。
- 投影一致性：批 1 的 deletePathMakesZeroResourceOrFileDeleteCalls、deleteBroadcastsExactlyOnce 由 category-repository.spec（62 passed）/ category-ipc.spec（20 passed）持续通过（本轮未改后端）。
- 本轮删除仅调用既有 categoryDelete；未新增任何资源删除/批量删除/文件删除/文件夹真实删除/shell 删除/fs.unlink/fs.rm/rmSync 路径。

## 9. 工程门禁结果

| 门禁 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0，0 diagnostics |
| 定向：category-delete-confirm / category-center-view / round23-category-projection-consistency | **58 passed / 0 failed**（22 + 29 + 7） |
| 分类回归（repository / ipc / sidebar-overlay / home-category-entries / resource-view / context-rail / move-reorder / card-menu） | **308 passed / 0 failed** |
| npm run test:run --silent=passed-only（标准全量） | **299 files / 6193 passed / 4 skipped / 0 failed**，exit 0（+1 新增 spec 文件、+约 26 用例；含新建投影一致性 7 例） |
| npm run build | exit 0（6.10s；仅既有 Vite/Sass 警告） |
| node scripts/check-ui-emoji.js | exit 0 |
| git diff --check | exit 0 |
| node --check（本轮新增/修改 JavaScript） | **不适用**（本轮仅改 .vue / .ts / .json，无 .js 生产或测试文件） |
| 新增行扫描 any／as any／unknown as X／@ts-ignore／@ts-nocheck | 0 处 |

批 7/批 8 既有能力（创建、进入、编辑、同级排序、移动父级、拖拽、隐藏、恢复默认、删除、搜索、查看全部）未削弱；ACCEPT-125 已通过的移动父级、拖拽、排序队列与权威响应守卫本轮零改动。

## 10. 安全核对（开始与结束）

- HEAD：开始与结束均为 3fe83dcf21e893ef353c8af8ec45021d79cacf7a（未 commit）。
- origin.pushurl：DISABLED；push.default：nothing；未 push / publish / PR / 修改 remote / worktree / reset / checkout / restore / clean / stash。
- 真实 database.db：SHA-256 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7、450560 bytes、UTC 2026-08-25T20:28:11.5803442Z（前后一致）。
- 主 Backups：green-resources-manager\\Backups 670 files / 65863680 bytes。
- pet-data.json：不存在。
- 四类临时项：grm-test-* / grm-smoke-* / grm-cdp-* / grm-probe* 均为 0。
- src/fun-ui：用户既有脏子模块原样（未进入本轮改动、未纳入暂存）。
- 桌宠冻结区：零改动。
- 未 npm install / npm ci，未新增依赖。

## 11. 未进入范围

批 10（Electron 整体验收）、Round 23D（资源页）、23E（搜索收藏）、第 24 阶段（主题精修）、第 29 阶段桌宠均未进入；未修改任何后端来迎合测试。
