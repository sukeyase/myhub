# 第 22 阶段 Round 22B Fix1 — 清除新增 any 类型逃逸（实施报告）

实施日期：2026-08-16
任务编号：GRM-P22B-Fix1
结论：**Round 22B Fix1 已实施，等待 Codex 复验；不得自行宣称 Round 22B 已通过，不得进入 Round 22C。**

---

## 1. 目标与范围

Round 22B 首次验收（ACCEPT-010）不通过，唯一阻断是新增内容含 7 处 any/as any 类型逃逸。本轮只清除这 7 处，保持筛选运行时行为完全不变。

**只修改（4 文件）**：
- green-resources-manager/src/types/filter.ts
- green-resources-manager/src/tests/resource-filter-accessor.spec.ts
- deepseek-tasks/results/22-round22b-fix1-report.md（本报告）
- deepseek-tasks/CURRENT-STATE.md

**明确未修改**：19 个已删除文件、media-playback-entry-guard.spec.ts、src/types/video.ts、usePagination、NotificationService、useVideoPlayback、App.vue、GenericResourceView.vue、IPC/Electron/数据库/配置/主题/UI/桌宠、package.json/package-lock.json/tsconfig，以及其他任何生产或测试文件。

---

## 2. 7 处类型逃逸 → 安全类型（逐条）

### 2.1 src/types/filter.ts（2 处）

| 位置 | 原写法（逃逸） | 修复后 |
|---|---|---|
| 第 80 行 | ResolvedFilterConfig<T = any> | ResolvedFilterConfig<T>（去掉默认 any） |
| 第 81 行 | fieldAccessor?: (item: T) => any | fieldAccessor?: (item: T) => unknown（返回 unknown，不设 any） |

设计说明：访问器结果本身是任意字段值（string/number/string[] 等），其精确形状随筛选器而异，用 unknown 表达"未知但存在"最诚实。调用方（useResourceFilter 的 extractAllFilters / filteredItems / defaultMatchFn）均通过 String()、Array.isArray()、!= null 处理，对 unknown 完全兼容，运行时行为不变。

### 2.2 src/tests/resource-filter-accessor.spec.ts（5 处）

| 位置 | 原写法（逃逸） | 修复后 |
|---|---|---|
| 第 13 行 | fieldAccessor: (item: any) => item.name | fieldAccessor: (item: TestItem) => item.name（明确测试资源类型） |
| 第 32 行 | useResourceFilter(...) as any | useResourceFilter<TestItem>(...)（真实泛型） |
| 第 35 行 | .find((f: any) => f.key === 'name') | .find((f) => f.key === 'name')（由真实返回类型推断） |
| 第 41 行 | useResourceFilter(...) as any | useResourceFilter<TestItem>(...) |
| 第 44 行 | .find((f: any) => f.key === 'custom') | .find((f) => f.key === 'custom') |

新增接口：interface TestItem { name: string }，作为明确测试资源形状。断言用 nameFilter?.items（可选链 + 真实 FilterItem[] 推断），不使用任何断言逃逸。

---

## 3. 完整命令结果（真实输出）

### 3.1 禁用写法扫描（两处允许修改的源码/测试）

- src/types/filter.ts：仅 FilterConfig 的 5 处历史 any（第 19/35/52/62/74 行，Round 22B 以前已存在，按任务要求不清理）；新增 ResolvedFilterConfig（第 80-82 行）无 any/as any/@ts-ignore/@ts-nocheck/unknown as X。
- src/tests/resource-filter-accessor.spec.ts：0 处 any/as any/@ts-ignore/@ts-nocheck/unknown as X（连注释中的字面量也已改写，避免 grep 误命中）。

### 3.2 npx tsc --noEmit --pretty false

exit 0，0 diagnostics。

### 3.3 定向测试（6 文件）

notification-service-options + pagination-default-page-size + resource-filter-accessor + media-playback-entry-guard + favorites-filter + generic-resource-folder-guard → **6 files / 37 passed / 0 failed**。

### 3.4 npm run test:run

- 标准命令（配置 maxWorkers: 4）：本机偶发 1 条 recommendation-performance PERF-03 计时抖动（约 6100ms vs 6000ms 预算），为**既有环境计时问题**（CPU 并行争用），非 Fix1 引入（Fix1 仅改类型 + 测试文件，零运行时/性能影响）。
- 降低并行度复验 npm run test:run -- --maxWorkers=2 → **254 files / 4818 passed / 4 skipped / 0 failed**（117.26s），与 ACCEPT-010 记录完全一致。
- recommendation-performance.spec.ts 单独复跑 14/14 通过。

### 3.5 npm run build

exit 0（约 6.01s）。

### 3.6 git diff --check

干净（仅既有 CRLF 提示）。

### 3.7 node --check

不适用：本轮仅修改/新增 .ts 文件，无 JS 文件。

### 3.8 Git 与数据库安全

- HEAD：4643cb00e9717c13cdae53de51c5aa62c31c86a2
- origin.pushurl：DISABLED
- push.default：nothing
- database.db：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z（前后一致）
- pet-data.json：不存在（未创建/修改）
- 桌宠冻结区：无本轮新改动（git status 中 pet 文件 M/D 为第 1~21 阶段既有修改）
- 无 *.tmp / 调试产物

---

## 4. 结论

- 7 处新增 any/as any 已全部消除，改用安全泛型（ResolvedFilterConfig<T> + fieldAccessor 返回 unknown）与明确测试资源类型（TestItem + useResourceFilter<TestItem>）。
- 字符串 fieldAccessor 转函数、函数 fieldAccessor 保持原行为语义不变。
- tsc 0、定向 37 例、全量 0 failed（低并行度）、Build 通过；数据库指纹、HEAD、push 安全配置不变；未触碰桌宠与 UI。
- **Round 22B 未通过；Fix1 已实施，等待 Codex 复验；未进入 Round 22C。**

（报告结束。）
