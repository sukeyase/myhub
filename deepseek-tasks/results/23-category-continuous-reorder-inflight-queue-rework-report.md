# 第23阶段｜连续排序队列飞行项隔离与乐观基线修复（ACCEPT-123 返工）实施报告

- 日期：2026-08-27
- 性质：**ACCEPT-123 定向返工**。只关闭验收阻断（连续排序队列飞行项覆盖/误移除、zoneClass 返回类型不诚实）；未进入删除父分类时的子分类提升 UI 收口（批 9）、Electron 整体验收（批 10）、23D/23E、第 24 阶段或桌宠。
- 权威输入：MASTER-PLAN.md、CURRENT-STATE.md（ACCEPT-123 后）、v4 设计、23-category-parent-move-drag-keyboard-rollback-report.md（批 8 实施报告）、23-category-parent-move-drag-keyboard-rollback-codex-acceptance.md（ACCEPT-123）、真实 git 状态与代码。
- 安全：HEAD 前后一致（b68c498ea6fcc6c22c391e7659ece88037a072dc）；origin.pushurl=DISABLED、push.default=nothing；真实 database.db 严格匹配 97BE8CB3…87EF7 / 450560 / UTC 2026-08-25T20:28:11.5803442Z；主 Backups 670 / 65863680；pet-data.json 不存在；四类系统临时项终态 0；src/fun-ui 既有脏子模块原样；桌宠冻结区零改动；未 commit/push/reset/install。

---

## 1. 根因

原 useCategoryMoveSession 用单一 queue 数组：queue[0] 既是「当前飞行写」又是待提交队列的队首。

1. 第一次 moveSibling 入队 reorder A；processQueue 取 const write = queue[0]（A）并等待。
2. A 飞行期间第二次 moveSibling 入队 reorder B；enqueue 发现队尾是 reorder，执行 queue[queue.length - 1] = write；因队尾就是 queue[0]（飞行中），B 覆盖了 A 的槽位。
3. 处理协程仍持有 A；A 成功后 queue.shift()，移除的却是被替换进去的 B。
4. 最终只发送一次 categoryReorder，第二次用户操作静默丢失。

另：moveSibling 从 lastCommitted（过旧）计算 orderedIds，忽略飞行/排队操作形成的顺序；且 zoneClass(kind) 注解为 string 实际返回 class object，类型不诚实。

## 2. in-flight 与 pending 的新状态模型

useCategoryMoveSession 重写为四个明确状态：

- inFlight：当前已发出、正在等待结果的唯一写（同一时间最多一个，null 时表示空闲）。
- pending：尚未发出的语义操作队列（不带预计算 orderedIds）。
- lastCommitted：最后一次成功提交后的完整权威分类快照（乐观回滚目标 + expectedVersions 唯一来源）。
- categories/display：lastCommitted + inFlight 乐观效果 + pending 乐观效果（每次入队/成功/回滚后整体重新派生）。

不可变约束：已发出的 in-flight 写永不被新操作覆盖、替换或错误 shift；成功只完成当前 in-flight 身份，绝不依据可能已经变化的 queue[0]。pendingCount 唯一口径 = inFlight(1 或 0) + pending.length。同一时间最多一个实际 IPC 写请求；第二个操作在第一个响应之后才发出。不通过禁用交互规避连续操作。

## 3. 新操作采用的乐观基线

队列保存语义操作（CategoryQueueOp）：moveSibling(categoryId, direction) / moveToParent(categoryId, targetParentId) / drop(intent)。在真正轮到它发送时才从最新权威/已成功状态（lastCommitted）计算 orderedIds 与 parentId；expectedVersions 只在发送 IPC 时用 computeExpectedVersions(lastCommitted) 生成，绝不用乐观展示顺序。若权威成功结果与原乐观假设不同，尚未发送的操作按其用户语义重新基于权威结果计算，不盲发陈旧 orderedIds；不自动无限重试。

乐观展示由 applyActionsOptimistic(lastCommitted, [inFlight, ...pending]) 派生：每个语义操作按顺序应用其完整效果（moveSibling 用 computeSiblingMoveOrderedIds 遇边界不变、moveToParent 遇同父不变、drop 用 resolveDropPlan 遇非法不变），因此展示与发送时的边界/非法行为一致。

## 4. 合并规则

- 绝不合并或替换 in-flight。
- 合并只允许发生在尚未提交的 pending 尾部；本实现选择不合并连续排序，从而保证：
  - B 下移再上移表现为两个顺序操作，最终回到原位。
  - B 连续下移两次时，第二次基于第一次乐观结果；若第一次后已到边界，第二次为明确零写（moveSibling 在入队以当前乐观树做边界判定，边界返回零 IPC 不入队）。
  - 反向操作不会被错误压成第一次操作。
  - moveParent 与 reorder 的依赖顺序保持（drop 先 updateCategory(parentId) 再按成功后的权威树提交 reorder）。

## 5. 成功、失败、冲突、dispose 时序

成功：executeOp 用服务端权威结果推进 lastCommitted（reorder 用 data.categories，moveParent 用 data.category 补丁）；下一条操作使用更新后的版本；飞行期间加入的 pending 保留不丢；同一操作不重复发送。

普通失败（reject / ok:false / 无效返回结构 / 层级码 / DATABASE_ERROR）：handleFailure 清空 pending（清除依赖失败乐观状态、未提交的操作），恢复到最后一次成功后的完整权威状态，显示一次稳定错误提示（onFailure）。不继续发送陈旧 orderedIds。

VERSION_CONFLICT：handleFailure 重载权威全集（fetchAuthoritative）并以首个成功提交方为准（lastCommitted / display 更新为权威），清空依赖 pending；不采用 last-writer-wins；不自动重试；冲突提示恰好一次（onConflict）。不重复 toast。

dispose：置 disposed、inFlight=null、pending=[]、pendingCount=0、isProcessing=false；processQueue 每次 await 后检查 disposed，飞行结果晚到零写入、零 toast、零后续 IPC；终态一致。

## 6. zoneClass 类型修复

MyCategoryTreeRow.vue：zoneClass(kind): string → zoneClass(kind): Record<string, boolean>（诚实 class-object 返回类型）。不改变既有 active/illegal CSS 行为及 :class 绑定；由真实挂载 DOM class 断言覆盖（用例 10）。

## 7. 新增回归测试（round23-category-move-reorder.spec.ts，58 例 = 48 既有 + 10 新增）

1. 飞行中连续反向排序：串行两次、第二次用第一次成功后的新版本、最终回原位、零失败提示 —— 通过。
2. 飞行中连续同方向排序：基于乐观结果、最终 A,C,D,B、不重复提交同一 orderedIds、串行 —— 通过。
3. 乐观后到达边界：第二次同向移动零写，不基于旧 lastCommitted 重复排序 —— 通过。
4. reorder pending 期间加入 moveParent：moveParent 保留、第一条完成后才发送、用新版本 —— 通过。
5. moveParent pending 期间加入 sibling reorder：不并发、按新父级/兄弟集合重新计算（预期 [A,B,D,C,E]）—— 通过。
6. 第一条成功、第二条失败：最终恢复到最后一次成功状态、依赖队列清空、只一次失败提示 —— 通过。
7. 第一条失败：后续两个操作都不发送、恢复 lastCommitted、终态稳定 —— 通过。
8. VERSION_CONFLICT：刷新只保留外部成功方状态、pending 不发送、不自动重试、冲突提示恰好一次 —— 通过。
9. dispose：第一条 pending 且有后续操作；dispose 后第一条晚到、第二条永不发送、页面状态/提示不更新 —— 通过。
10. zoneClass：真实挂载 active/illegal 类断言（非源码字符串检查）—— 通过。

反向有效性验证：临时恢复「覆盖 queue[0]」旧逻辑后运行——用例 1、用例 2、用例 6 均失败（expected 2 calls, got 1）；恢复修复后 58/58 全绿；临时探针文件已清除。

## 8. 验证结果

- npx tsc --noEmit --pretty false：0 diagnostics。
- 新增/全量定向：round23-category-move-reorder.spec.ts **58 passed / 0 failed**。
- 规定相关 16 文件（hierarchy-tree、tree-parents、card-menu、context-rail、center-view、edit-dialog、repository、ipc、preload-contract、resource-view、sidebar-overlay、home-category-entries、search-entry、scope-search、route-utils、move-reorder）：**16 files / 504 passed / 0 failed**。
- 全量 npx vitest run --silent=passed-only：**298 files / 6149 passed / 4 skipped / 3 failed**（3 项均为 recommendation-performance.spec.ts 的 PERF-02/03/12 墙钟超标：4800>3000、10134>6000、5988>3000，本机多次复跑稳定出现；该文件与本批改动零接触，属既有性能墙钟豁免口径；Codex 独立环境曾复跑 0 failed）。其余 6149 全过（含 10 个新回归）。
- npm run build：exit 0，1018 modules，11.89s；node scripts/check-ui-emoji.js：exit 0；git diff --check：干净（exit 0）。
- 新增/修改均为 .ts/.vue/.md；无 .js 新增或修改，node --check 不适用；新增行无 any/as any/unknown as/@ts-ignore/@ts-nocheck。
- 安全：HEAD b68c498…072dc；origin.pushurl=DISABLED、push.default=nothing；database.db 97BE8CB3…87EF7 / 450560 / UTC 2026-08-25T20:28:11.5803442Z；Backups 670 / 65863680；pet-data 不存在；grm-test/grm-smoke/grm-cdp/grm-probe 终态均为 0；fun-ui 原样；桌宠冻结区零改动；未 commit/push。

## 9. 未进入下一阶段

本轮只做 ACCEPT-123 定向返工。未进入批 9（删除提升收口）、批 10（Electron 整体验收）、23D/23E、第 24 阶段或桌宠；未触碰 repository、IPC、preload、electron/main.js、migrations/schema/database、CategoryEditDialog、CategoryResourceView、GenericResourceView、App.vue、资源管理/批量导入/搜索收藏、删除提升 UI、src/fun-ui。未修改 reorderPlan.ts（会话层复用其原语即可完成正确语义，无需调整）。

不自行宣称通过；等待 Codex 独立验收。
