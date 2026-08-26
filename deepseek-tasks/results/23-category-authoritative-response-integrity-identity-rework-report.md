# 第23阶段｜分类移动会话权威响应完整性与身份校验修复（ACCEPT-124 返工）实施报告

- 日期：2026-08-27
- 性质：**ACCEPT-124 定向返工**。只关闭成功封套权威响应完整性与身份校验阻断；未进入删除父分类时的子分类提升 UI 收口（批 9）、Electron 整体验收（批 10）、23D/23E、第 24 阶段或桌宠。
- 权威输入：MASTER-PLAN.md、CURRENT-STATE.md（ACCEPT-124 后）、23-category-continuous-reorder-inflight-queue-rework-report.md、23-category-continuous-reorder-inflight-queue-rework-codex-acceptance.md（ACCEPT-124）、真实 git 状态与代码。
- 安全：HEAD 前后一致（b68c498ea6fcc6c22c391e7659ece88037a072dc）；origin.pushurl=DISABLED、push.default=nothing；真实 database.db 严格匹配 97BE8CB3…87EF7 / 450560 / UTC 2026-08-25T20:28:11.5803442Z；主 Backups 670 / 65863680；pet-data.json 不存在；四类系统临时项终态 0；src/fun-ui 既有脏子模块原样；桌宠冻结区零改动；未 commit/push/reset/install。

---

## 1. CategoryRecord 运行时守卫（逐字段规则）

useCategoryMoveSession.ts 新增 isRecord 与 isCategoryRecord。isCategoryRecord(value: unknown): value is CategoryRecord 逐字段验证（不靠类型断言冒充验证，逐字段通过后才以类型谓词返回）：

- id：非空 string（trim 后非空）。
- kind：严格为 "system" 或 "custom"。
- displayName / icon / color / description：string。
- allowedResourceTypes：数组且每项为 string。
- parentId：string 或 null；若 kind === "system" 则 parentId 必须为 null。
- sortOrder：有限整数（Number.isInteger；拒绝 NaN/Infinity/小数/字符串）。
- isHidden：boolean。
- version：有限非负整数（Number.isInteger 且 >= 0；拒绝负数/小数/字符串/NaN/Infinity）。
- createdAt / updatedAt：string。

isRecord(value): value is Record<string, unknown> 仅用于读取 IPC 成功封套的 data，不冒充完整 CategoryRecord；全部用类型谓词收窄，无 unknown as X。

## 2. reorder 全集身份验证算法

isValidReorderResult(result, expectedIds)（expectedIds = 该次 reorder 发出时权威全集快照的 ID 集合）：

1. result.ok !== true → 无效。
2. data 必须是可索引对象（isRecord），data.categories 必须是数组。
3. 每项通过 isCategoryRecord 完整守卫。
4. 返回长度 === expectedIds.length。
5. ID 无重复（Set.size === 数组长度）。
6. ID 集合严格相等（Set 大小相等且 expectedIds 的每个 id 都在返回集中），不允许缺失/额外 ID。
7. 不依赖数组顺序比较集合；最终数组顺序仍作为服务端权威排序使用（applyReorderSuccess 用返回顺序）。
8. 验证完成前不修改 lastCommitted / store.categories / 显示状态。

验证基准绑定到实际发出该次 reorder 时的权威快照（每次发送前捕获 lastCommitted.map(id)），绝不用晚到后变化的数组做含糊比较。

## 3. move 请求/响应身份绑定

isValidMoveResult(result, ctx)（ctx = 本次 move 请求的身份：categoryId / targetParentId / expectedVersion / existingKind）：

1. result.ok !== true → 无效。
2. data 必须为可索引对象，category 必须存在。
3. category 通过 isCategoryRecord 完整守卫。
4. category.id 严格等于请求 categoryId。
5. category.parentId 严格等于提交 targetParentId。
6. category.kind 与提交前既有 kind 一致（system/custom 不得无故改变）。
7. category.version 为有限非负整数（isCategoryRecord 已确认）且大于提交前 expectedVersion。
8. 验证完成前不推进 lastCommitted。

## 4. 畸形响应的回滚与清队列行为

无效的 ok:true 响应在 executeOp 中被判为失败并返回 failureOf(DATABASE_ERROR, context)（reorder → reorder；moveParent → move）。processQueue 收到失败后 handleFailure：

- 清空 pending（清除依赖失败乐观状态、尚未提交的操作；禁止继续发送陈旧 orderedIds）。
- 非 VERSION_CONFLICT：恢复到最后一次成功后的完整 lastCommitted（refreshDisplay），不修改 store.categories，onFailure 恰好一次。
- 不触发 onConflict；不自动重试；不继续发送后续 pending IPC；不产生第二次 toast。

## 5. 新增回归测试（round23-category-move-reorder.spec.ts，73 例 = 58 既有 + 15 新增）

1. reorder 返回 categories 缺失 → 失败回滚。
2. reorder 返回空数组（权威非空）→ 无效，原列表保持。
3. reorder 返回权威子集（A/B）→ 无效，不缩短。
4. reorder 返回额外 ID（A/B/C/X）→ 无效，X 不注入。
5. reorder 返回重复 ID（A/B/B）→ 无效（长度碰巧相同）。
6. reorder 返回残缺 id-only 对象（Codex 原反例）→ 失败回滚。
7. reorder 字段类型错误（表驱动：kind/allowedResourceTypes/parentId/sortOrder NaN/Infinity/string/version 负数/小数/字符串/isHidden）→ 逐项不写权威状态。
8. reorder 返回完整合法全集但顺序改变 → 接受并使用返回顺序，不误报 DATABASE_ERROR。
9. move 返回错误 categoryId → 无效，请求分类不被当成功，DATABASE_ERROR/move 一次。
10. move 返回残缺对象（只 {id}）→ 无效，原 parentId/version 保持。
11. move 返回 parentId 不一致 → 无效，不继续发送依赖的 reorder。
12. move 字段类型错误（表驱动：version/kind/parentId/allowedResourceTypes/isHidden）→ 不写权威状态。
13. move 返回合法完整目标记录 → 正常推进，version 更新，不误报。
14. 畸形响应清队列：第一条 pending + 两个后续；畸形 ok:true 后两后续不发、pendingCount=0、isProcessing=false、onFailure 一次、onConflict 0 次。
15. dispose 后畸形响应晚到 → 零状态写入、零 toast、零后续 IPC。

反向有效性验证：临时恢复旧的“仅校验字符串 id”逻辑后，上述用例 2/3/4/5/6/7/9/10/11/12/14 均失败（共 11 例）；恢复正式修复后 73/73 全绿；临时探针文件已清除。

## 6. 验证结果

- npx tsc --noEmit --pretty false：0 diagnostics。
- round23-category-move-reorder.spec.ts：**73 passed / 0 failed**。
- 规定相关 16 文件：**16 files / 519 passed / 0 failed**。
- 全量 npx vitest run --silent=passed-only：**298 files / 6165 passed / 4 skipped / 2 failed**（2 项均为 recommendation-performance.spec.ts 的 PERF-03/12 墙钟超标：8306>6000、13158>6000，本机多次复跑稳定出现；该文件与本批改动零接触，属既有性能墙钟豁免口径；Codex 独立环境曾复跑 0 failed）。其余 6165 全过（含 15 个新回归）。
- npm run build：exit 0，1018 modules，8.91s；node scripts/check-ui-emoji.js：exit 0；git diff --check：干净（exit 0）。
- 新增/修改均为 .ts/.md；无 .js 新增或修改，node --check 不适用；新增行无 any/as any/unknown as X/@ts-ignore/@ts-nocheck（仅注释里提及“unknown as X”作为禁止项说明）。
- 安全：HEAD b68c498…072dc；origin.pushurl=DISABLED、push.default=nothing；database.db 97BE8CB3…87EF7 / 450560 / UTC 2026-08-25T20:28:11.5803442Z；Backups 670 / 65863680；pet-data 不存在；grm-test/grm-smoke/grm-cdp/grm-probe 终态均为 0；fun-ui 原样；桌宠冻结区零改动；未 commit/push。

## 7. 已通过的队列修复未回退

inFlight 与 pending 分离、连续反向排序两次、连续同方向基于乐观、乐观边界零写、reorder pending 时 moveParent 不丢、moveParent pending 时 sibling reorder 按新父级重算、首条失败清依赖队列、VERSION_CONFLICT 权威重载、dispose 后晚到零写入零 toast、pendingCount 口径、zoneClass 的 Record<string, boolean> 类型 —— 全部在既有 58 例 + 本批 15 例中保持通过（73/73）。

## 8. 未进入下一阶段

本轮只做 ACCEPT-124 定向返工。未进入批 9（删除提升收口）、批 10（Electron 整体验收）、23D/23E、第 24 阶段或桌宠；未触碰 repository、IPC、preload、electron/main.js、migrations/schema/database、CategoryEditDialog、CategoryResourceView、GenericResourceView、App.vue、资源管理/批量导入/搜索收藏、删除提升 UI、src/fun-ui。未修改 reorderPlan.ts / MyCategoryTreeRow.vue / CategoryCenterView.vue / MoveCategoryDialog.vue / useCategories.ts（会话层复用其原语即可完成正确语义）。

不自行宣称通过；等待 Codex 独立验收。
