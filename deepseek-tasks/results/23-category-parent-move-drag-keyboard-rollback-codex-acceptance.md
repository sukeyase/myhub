# 第23阶段｜移动父级交互与拖拽排序键盘替代及失败回滚 Codex 独立验收

验收日期：2026-08-27
验收编号：ACCEPT-123
结论：**不通过。** 移动父级、DFS 排序、拖拽、键盘替代和大部分失败回滚主体成立，但连续同类排序会在首条请求飞行期间静默丢失后续用户操作，违反本批核心队列契约。不得进入删除提升收口或 Electron 整体验收，不得 commit/push。

## 1. 阻断项

### P1：飞行中的 reorder 会被后续 reorder 覆盖并错误移除

位置：`green-resources-manager/src/composables/useCategoryMoveSession.ts:168-179,206-217,220-224`。

实际时序：

1. 第一次 `moveSibling` 入队 reorder A；`processQueue` 取得 `const write = queue[0]` 并等待 A。
2. A 仍在飞行时，第二次 `moveSibling` 入队 reorder B。
3. `enqueue` 发现队尾是 reorder，直接执行 `queue[queue.length - 1] = write`；此时队尾就是仍在飞行的 `queue[0]`，所以 B 覆盖了队列槽位。
4. 处理协程仍持有旧引用 A；A 成功后执行 `queue.shift()`，移除的却是已经替换进去的 B。
5. 最终只发送一次 `categoryReorder`，第二次用户操作静默丢失。

Codex 独立最小真实 Vitest 探针：三项根分类中，B 先下移，第一条请求保持 pending，再立即让 B 上移；正确行为应串行提交两次并回到初始顺序。实测探针失败：`expected vi.fn() to be called 2 times, but got 1 times`。临时探针已从工作树清除。

这不是性能或测试抖动，而是确定性的生产状态机错误。现有测试只覆盖跨父级 drop 的 `moveParent → reorder` 两种不同写类型，没有覆盖“首个 reorder pending 时再次 reorder”，因此形成假阳性。

修复必须明确区分“当前飞行写”和“尚未提交队列”；不得覆盖或 shift 掉飞行期间新加入的写。连续操作的计算基线还必须包含当前乐观队列，不能每次都从 `lastCommitted` 重新计算，否则第二次键盘/菜单操作的语义仍会基于过旧顺序。

### P2：`zoneClass` 返回类型与实际值不一致

位置：`green-resources-manager/src/components/category/center/MyCategoryTreeRow.vue:238-243`。

函数声明为 `zoneClass(...): string`，实际返回 Vue class object。当前 `tsc` 不检查 `.vue` 内部脚本，所以常规 TypeScript 门禁没有发现；运行时 Vue 能消费对象，但类型契约不诚实。返工应改为明确 class-object 类型或删除错误返回注解，并以现有构建和真实挂载测试保持行为。

## 2. 通过的主体证据

- 实际范围符合批次白名单，未修改 repository、IPC、preload、Electron、数据库、删除提升 UI、23D/23E、第24阶段或桌宠。
- `MoveCategoryDialog` 复用 `ParentSelector/eligibleParentsOf`；system 无入口，custom 支持移动到根级和合法父级。
- `reorderPlan.ts` 的 DFS 全集、同级排序、拖拽意图、宽树与深度主体测试通过。
- pointer 放置区、Alt+ArrowUp/Down、ACCEPT-122 的“行体只选择、明确按钮才进入”主体测试通过。
- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 规定相关回归：实际为 16 files / 494 passed / 0 failed；实施报告写成 15 files / 479 passed，漏计 `category-tree-parents.spec.ts` 的 15 例。
- 标准全量：`npm run test:run -- --silent=passed-only`，298 files / 6142 passed / 4 skipped / 0 failed，exit 0。本次 recommendation performance 全部通过；实施报告中的 3 failed 是其较早运行结果，不是 Codex 最终独立结果。
- Build：exit 0，1018 modules，7.70s；只有既有 Sass/Vite 警告。
- Emoji 与 `git diff --check`：exit 0。
- 本批无 JavaScript 新增或修改，`node --check` 不适用；新增差异未引入 any、as any、unknown as、`@ts-ignore` 或 `@ts-nocheck`。

## 3. 安全核对

- HEAD 保持 `b68c498ea6fcc6c22c391e7659ece88037a072dc`；`origin.pushurl=DISABLED`、`push.default=nothing`。
- 真实数据库严格匹配 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7` / 450560 bytes / UTC `2026-08-25T20:28:11.5803442Z`。
- 主 Backups 严格匹配 670 files / 65863680 bytes；`pet-data.json` 不存在。
- `%TEMP%` 下 `grm-test-*`、`grm-smoke-*`、`grm-cdp-*`、`grm-probe*` 终态均为 0；Codex 临时探针文件不存在。
- `src/fun-ui` 用户既有脏子模块原样；桌宠冻结区零改动。
- 因验收不通过，未 commit、未 push。

## 4. 裁定

常规门禁全绿不能替代缺失的连续操作行为。用户在第一次排序等待期间发起第二次操作是本批明确要求支持的正常路径，而当前实现会静默丢失第二次操作。因此 ACCEPT-123 判定不通过。

下一唯一任务：**第23阶段｜连续排序队列飞行项隔离与乐观基线修复**。只修复 ACCEPT-123 阻断并补真实回归；不得进入删除提升、Electron 整体验收或任何后续阶段。
