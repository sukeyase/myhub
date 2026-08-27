# 第23阶段｜分类广播投影测试设置存储类型收窄（ACCEPT-127 唯一剩余阻断）实施报告

- 日期：2026-08-27
- 性质：**ACCEPT-127 定向返工**。只收窄新增测试文件中的两处显式字符串键类型，未改任何生产代码，未进入第23阶段批10、23D/23E、第 24 阶段或桌宠。
- 权威输入：MASTER-PLAN.md、CURRENT-STATE.md（ACCEPT-127 后）、23-category-delete-result-integrity-real-broadcast-projection-rework-report.md（ACCEPT-126 返工报告）、23-category-delete-result-integrity-real-broadcast-projection-rework-codex-acceptance.md（ACCEPT-127）、真实 git 状态与代码。
- 安全：HEAD 前后一致（3fe83dcf21e893ef353c8af8ec45021d79cacf7a）；origin.pushurl=DISABLED、push.default=nothing；真实 database.db 严格匹配 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 / 450560 / UTC 2026-08-25T20:28:11.5803442Z；主 Backups（green-resources-manager\\Backups）670 files / 65863680 bytes；pet-data.json 不存在；四类系统临时项终态 0；src/fun-ui 既有脏子模块原样（未触碰）；桌宠冻结区零改动；未 commit/push/reset/install。

---

## 1. 实际修改

仅修改一个测试文件（且只为关闭 ACCEPT-127 的类型门禁）：`green-resources-manager/src/tests/round23-category-projection-consistency.spec.ts` 的 `makeMemorySettingsStore()` 设置存储夹具：

- 第 305 行：`const data: Record<string, any> = {}` → `const data: Record<string, unknown> = {}`；
- 第 307 行：`load: () => JSON.parse(JSON.stringify(data))` → `load: (): Record<string, unknown> => JSON.parse(JSON.stringify(data))`（显式返回类型收窄）；
- 第 308 行：`save: (settings: Record<string, any>) => ...` → `save: (settings: Record<string, unknown>): boolean => ...`；
- 函数上方注释改写为不写任何禁止项字面量的说明（避免扫描误报）。

**未修改任何生产代码**（App / HomeView / CategoryResourceView / useCategoryMembers / CategoryDeleteConfirmDialog / CategoryCenterView 等零改动）；未修改旧验收报告；未修改 tsconfig / locales / 其他测试文件。

## 2. 类型选择原因

- 选择 `Record<string, unknown>` 而非 `Record<string, any>`：该夹具只要求「任意字符串键的普通对象」作为设置存储。用 `unknown` 作为值类型是最小且诚实的收窄——它表示「值类型未知」，不再把值静默放宽为完整宽松类型，同时保留 JSON 深拷贝与 Object.assign 的运行行为不变。
- `Record<string, number>` / `Record<string, string>` 等更窄类型不适用：App 的设置数据包含主题、背景图片路径、上次视图等异构字符串值，用更具体类型会引入错误的不变量；`Record<string, unknown>` 是反映真实结构的恰当局部类型。
- 不引入 `as any` / `unknown as X` / `@ts-ignore` / `@ts-nocheck`：这些只会把类型问题转移到别处，属于本批硬性禁止。
- `JSON.parse` 返回类型为库声明的宽松类型（标准库行为，非源码字面量）；源码不包含任何禁止词字面量，运行时行为（深拷贝、Object.assign、设置读写）与收窄前完全一致。

## 3. 全文件类型逃逸扫描（实际执行）

对整个新增测试文件 `round23-category-projection-consistency.spec.ts` 逐行扫描以下五类字面量：

| 模式 | 命中数 |
|---|---|
| any（\bany\b） | 0 |
| as any | 0 |
| unknown as | 0 |
| @ts-ignore | 0 |
| @ts-nocheck | 0 |

整文件 5 类字面量合计 **0 处**。扫描范围覆盖整个新增测试文件（含 App / HomeView / CategoryResourceView 真实挂载夹具、settings store、router、mount 辅助等全部源码行）。

## 4. 命令与真实结果

| 命令 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0，0 diagnostics |
| npx vitest run category-delete-confirm / category-center-view / category-resource-view / round23-category-projection-consistency | **4 files / 99 passed / 0 failed**（46 + 30 + 18 + 5） |
| npx vitest run category-repository / category-ipc / category-sidebar-overlay / round23-home-category-entries / round23-category-context-rail / round23-category-move-reorder / round23-category-card-menu | **7 files / 290 passed / 0 failed** |
| npm run test:run --silent=passed-only（标准全量，单独运行） | **299 files / 6213 passed / 4 skipped / 3 failed**——3 条失败均为 recommendation-performance PERF-02（3437ms>3000）、PERF-03（7438ms>6000）、PERF-12（3694ms>3000）墙钟断言；非性能模块 298 files 全部通过。 |
| npx vitest run src/tests/recommendation-performance.spec.ts（隔离复跑） | **3 failed / 11 passed**（PERF-02 3991ms / PERF-03 9766ms / PERF-12 5622ms）。本批仅做类型收窄、零运行时改动，且用户确认正在运行游戏占据 CPU；与 ACCEPT-127 结论「性能超时由用户运行游戏造成，非本轮阻断」一致。标准全量结果已在上一行如实记录，未隐瞒。 |
| npm run build | exit 0（12.67s；仅既有 Vite/Sass 警告） |
| node scripts/check-ui-emoji.js | exit 0 |
| git diff --check | exit 0 |
| node --check（新增/修改 JavaScript） | **不适用**（本轮仅改 .ts 测试，无 .js 生产或测试文件） |

## 5. 保留项核对（未回退）

- App、HomeView、CategoryResourceView 的真实挂载投影测试全部保留（5 例，含 sidebar App 广播消费者、home HomeView 广播消费者、detail CategoryResourceView 广播消费者）。
- 真实捕获并触发各消费者注册的 categories-changed 回调，未退回主动调用 loader / 只断言 mock。
- 分类删除回执逐字段 fail-closed 测试（category-delete-confirm 46 例）全部保留并通过。
- 当前分类自删除安全退出行为、父级/其他结构变化只刷新元数据不重复加载成员、generation / categoryId / 卸载 / 防抖门禁全部保留（项目一致性测试 5 例 + category-resource-view 18 例通过）。

## 6. 安全核对（开始与结束）

- HEAD 开始与结束均为 3fe83dcf21e893ef353c8af8ec45021d79cacf7a（未 commit）。
- origin.pushurl = DISABLED；push.default = nothing；未 push / publish / PR / 修改 remote / worktree / reset / checkout / restore / clean / stash / 安装依赖。
- 真实 database.db：SHA-256 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7、450560 bytes、UTC 2026-08-25T20:28:11.5803442Z（前后一致）。
- 主 Backups：green-resources-manager\\Backups 670 files / 65863680 bytes。
- pet-data.json：不存在；grm-test-* / grm-smoke-* / grm-cdp-* / grm-probe* 终态 0。
- src/fun-ui 用户既有脏子模块原样（未进入本轮改动、未进入暂存）；桌宠冻结区零改动。

## 7. 未进入范围

第23阶段批10（Electron 整体验收）、Round 23D（资源页）、23E（搜索收藏）、第 24 阶段（主题精修）、第 29 阶段桌宠均未进入；未修改任何生产代码或后端。
