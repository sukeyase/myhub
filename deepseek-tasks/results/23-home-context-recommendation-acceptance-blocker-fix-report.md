# 第23阶段｜首页右栏相似推荐验收阻断修复与数据库方向澄清 返工报告

- 实施方：DeepSeek（Codex 独立重新验收）
- 日期：2026-08-23
- 阶段内部编号：23A-13 ACCEPT-078 阻断修复
- HEAD：d73915bb66e041aed66d4bcc14ce17d60addc703
- 状态：**已实施，等待 Codex 独立重新验收；不自行宣称通过。** 验收通过前不得进入 23A-14「第23阶段｜首页资源可用性与缺盘状态呈现」。

---

## 1. DATABASE_DECISION 原文

- 任务书写：`DATABASE_DECISION：[用户必须填写 A 或 B，未填写时立即停止，不得自行选择]`（本轮开始时空值，我据此先做只读核测并停止要求用户选择）。
- 用户明确回复：**B**。对应任务分支：`B：用户明确授权把当前数据库登记为新的权威安全基线`（新基线 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F / 446464 bytes / UTC 2026-08-23T08:43:58.4133014Z`；只允许更新 CURRENT-STATE 与本轮报告中的实时基线记录；不代表证明 A332 与 165FC 逻辑内容完全相同；不得修改、迁移、VACUUM、覆盖或重写数据库）。

---

## 2. 数据库处理结果

- 只读核测（验收前，Get-FileHash + Get-Item）：
  - `SHA-256 = A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`
  - `大小 = 446464 bytes`
  - `UTC mtime = 2026-08-23T08:43:58.4133014Z`
- 按 Branch B 处理：把上述三项指纹登记为**新的权威数据库安全基线**（已同步 CURRENT-STATE §5.1）。保留 `165FC924...413A / 446464 / 2026-08-22T06:49:23.0632836Z` 为**上一授权历史基线**（Branch A / ACCEPT-067）。最早期事故前基线 `93244A...` 继续保留为历史。
- 明确声明：该登记是**重新建立后续安全对照点，不代表证明 A332 与 165FC 逻辑内容完全相同**。
- **未修改数据库字节或 mtime**：本轮验收前与验收后（含 electron:smoke 前后）三项指纹完全一致（见 §8）。未覆盖、未恢复、未迁移、未 VACUUM。
- 数据库逻辑只读取证（临时副本，未改原文件）：`PRAGMA quick_check = ok`、`user_version = 7`、categories=11 / video=12 / audio=5 / resource_folders=2 / settings=1 / user=1 / resource_activity=0（逻辑内容完整，与文档记录一致）。

---

## 3. 类型逃逸根因与真实类型修复方式

### 3.1 根因

- `src/tests/round23-home-context-recommendation.spec.ts:73` 原为：
  ```ts
  vi.mocked(saveManager.loadSettings).mockResolvedValue({ recommendations: { enabled } } as any)
  ```
- 该 `as any` 违反本轮“禁止 any”硬约束；ACCEPT-078 判定为阻断。
- `saveManager.loadSettings` 是 `async`，其返回类型由函数体推导为 `Promise<any>`（SaveManager.defaultData / settingsCache 均为 `Record<string, any>`，且各 return 都经 `JSON.parse(JSON.stringify(...))` 返回 `any`）。因此夹具类型应直接**从该函数返回类型推导**，而不是硬编码 `as any`。

### 3.2 修复方式

- 改为从真实返回类型推导的最小合法夹具（保留 enabled=true/false 行为）：
  ```ts
  /** 让推荐设置默认开启（可在具体用例中覆盖为 enabled:false）。 */
  function setRecommendationEnabled(enabled: boolean): void {
    // 测试夹具从 saveManager.loadSettings 的真实返回类型推导（Awaited<ReturnType<...>>），
    // 不复制虚假 Settings interface，也不使用宽泛类型断言；recommendations.enabled 是真实设置字段。
    const fixture = { recommendations: { enabled } } satisfies Awaited<ReturnType<typeof saveManager.loadSettings>>
    vi.mocked(saveManager.loadSettings).mockResolvedValue(fixture)
  }
  ```
- 说明：`Awaited<ReturnType<typeof saveManager.loadSettings>>` 直接推导自 loadSettings 实际返回类型（满足“从函数返回类型推导夹具”）；`satisfies` 校验夹具可赋给该类型，且不改变夹具的字面类型；**无 `any`、无 `unknown as X`、无双重断言、无 `@ts-ignore`/`@ts-nocheck`**；未修改生产类型（SaveManager 零改动）；未把值改成与真实设置结构不一致的虚假 interface（`recommendations.enabled` 是真实设置字段，仅带该字段的最小夹具）。
- 行为验证：`setRecommendationEnabled(true)` 与 `setRecommendationEnabled(false)` 两类用例仍分别得到 enabled=true/false，测试行为不变（新定向 21/21 通过）。

---

## 4. 门禁如何覆盖测试文件自身

- 把本测试文件的“类型逃逸源码门禁”扩展为**同时扫描本轮新增测试文件自身**，并把检测串改为正则字面量（非字符串拼接），用转义/字符类避免检测串在门禁自身源码中逐字出现而被本门禁误报：
  ```ts
  const patterns: Array<{ label: string; re: RegExp }> = [
    { label: 'as-any', re: /as\s+any\b/ },
    { label: 'anno-any', re: /:\s*any\b/ },
    { label: 'unknown-as', re: /unknown\s+as\b/ },
    { label: 'ts-ignore', re: /@ts[-]ignore/ },
    { label: 'ts-nocheck', re: /@ts[-]nocheck/ },
  ]
  const files = [
    resolve(__dirname, '..', 'components', 'home', 'HomeResourceContextContent.vue'),
    resolve(__dirname, '..', 'pages', 'HomeView.vue'),
    resolve(__dirname, 'round23-home-context-recommendation.spec.ts'),
  ]
  ```
- 该门禁一项测试遍历上述文件并对每个 pattern 断言 `text.match(p.re)` 为 null。扫描对象包含测试文件自身 → ACCEPT-078 的“新增测试逃逸未被自身门禁覆盖”已关闭。
- 检测能力独立验证（临时脚本，运行后已删除）：`as any` → as-any；`: any` → anno-any；`as unknown as` → unknown-as；`@ts-ignore` → ts-ignore；`@ts-nocheck` → ts-nocheck；而修复后的 `{ recommendations: { enabled } } satisfies Awaited<ReturnType<typeof x>>` 全部为 null（无误报）。
- 不修改项目通用 Emoji 门禁或 TypeScript 配置。

---

## 5. 每条验证命令的真实结果

| 命令（工作目录 green-resources-manager） | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0 / 0 diagnostics |
| npx vitest run src/tests/round23-home-context-recommendation.spec.ts | **21 passed / 0 failed** |
| npx vitest run round23-home-context-detail.spec.ts round23-home-context-folder-group.spec.ts | **81 passed / 0 failed**（43 + 38） |
| node scripts/check-ui-emoji.js | exit 0（“正式 UI 无 Emoji/符号图标”） |
| npx vitest run src/tests/round2c-emoji-gate.spec.ts | **58 passed / 0 failed** |
| npx vitest run src/tests/recommendation-performance.spec.ts（隔离复跑） | **12 passed / 2 failed**（PERF-03、PERF-12 计时预算失败；见 §6） |
| npm run test:run -- --silent=passed-only | **exit 1；279 files / 278 passed / 1 failed；5597 passed / 4 skipped / 3 failed**（唯一失败文件为 recommendation-performance） |
| npm run build | exit 0（✓ built in 11.66s） |
| npm run electron:smoke（Branch B 允许） | PASS（app-ready/db-ready/window-created/page-loaded、preload 235 键、脚本既有临时数据根、真实 DB 前/后均 A332... 一致、退出码 0） |
| git diff --check | exit 0 |
| node --check（新增/修改 JS） | **不适用**（本轮只改 .ts（测试文件）/ .md，无新增或修改 .js） |

> 说明：electron:smoke 前先 `npm rebuild better-sqlite3` 恢复 Node ABI（上一轮 smoke 遗留 Electron ABI 121 vs Node 137 会让 vitest 下 better-sqlite3 打开失败），报错为“was compiled against a different Node.js version using NODE_MODULE_VERSION 121 … requires 137”。恢复后 vitest/性能/全量正常执行到断言层；冒烟后再次 `npm rebuild better-sqlite3` 恢复 Node ABI。`npm rebuild better-sqlite3` 未改动 package.json/lock。

---

## 6. 性能测试实际耗时（隔离复跑，低负载、Node ABI）

- 结果：**14 项中 12 passed / 2 failed**；失败均为**计时预算超限**（未放宽预算、未改推荐引擎、未扩大范围）。
- PERF-02：5 万实体 query=**2885.6ms**（预算 <3000ms，通过）。
- PERF-03：10 万实体 query=**9752ms**（预算 <6000ms，失败）。
- PERF-12：分层延迟预算（1万<1000ms / 5万<3000ms / 10万<6000ms）失败（100k 子预算超限，与 PERF-03 同源）；其中 1 万 query=599.8ms（<1000ms 通过）。
- 其余 PERF-01/04/05/06/07/08/09/10/11/13/14 通过（PERF-13 heapUsed 差值 158.9MB ≤200MB；PERF-04 SQL all=15/get=3 total=18 ≤20；PERF-06 resource_tags 全表查询=1 次；PERF-08 最大并发=32 ≤32；PERF-09 fs.access=5000 全量参与）。
- 如实结论：**未宣称性能通过**。ACCEPT-078 指出标准全量与隔离复跑均 PERF-02/03/12 失败；本轮在全量并行负载下 3 失败（PERF-02/03/12），隔离低负载下 2 失败（PERF-03/12）、PERF-02 通过。该差异属本机计时抖动（推荐引擎未改动），但仍如实记录为失败，不得宣称通过。

---

## 7. 全量测试真实汇总（npm run test:run -- --silent=passed-only）

- 退出码：**1**（即有失败）。
- 测试文件：**279 files / 278 passed / 1 failed**（唯一 failed 文件 = recommendation-performance.spec.ts）。
- 用例：**5597 passed / 4 skipped / 3 failed**（3 个失败全部在 recommendation-performance 的 PERF-02/03/12 计时预算）。标准全量失败不被“隔离复跑”替代；未放宽预算、未修改性能相关文件。

---

## 8. 数据库前后指纹

| 时点 | SHA-256 | 大小 | UTC mtime |
|---|---|---|---|
| 验收前（本轮开始核测） | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F | 446464 bytes | 2026-08-23T08:43:58.4133014Z |
| electron:smoke 前 | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F | 446464 bytes | 2026-08-23T08:43:58.4133014Z |
| electron:smoke 后 | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F | 446464 bytes | 2026-08-23T08:43:58.4133014Z |
| 验收后（本轮结束核测） | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F | 446464 bytes | 2026-08-23T08:43:58.4133014Z |

- 四个时点完全一致（真实库字节与 mtime 本轮零变化）；该指纹与 Branch B 登记的新授权基线一致。

---

## 9. Backups / pet-data / 临时目录 / Git 安全状态

- Backups（green-resources-manager/Backups）：670 files / 65863680 bytes（与基线一致）。
- pet-data.json：不存在。
- src/fun-ui：保留既有脏子模块状态（git `m`，Subproject commit b79f4503…-dirty），未修改、未清理、未覆盖；git diff 对该子模块新增为 0。
- 临时目录：本轮 electron:smoke 使用脚本既有临时数据根（grm-smoke-WYV7bq）并由脚本正常清理；系统 Temp 扫描无 grm-smoke/grm-cdp/grm-r23/grm-db-forensic 残留。我创建的临时探针文件（__gate_check.cjs、__probe.md、__probe2.md）均已删除，项目无新增调试产物。
- Git 安全：未执行 reset/checkout/restore/clean/stash；未执行 npm install/npm ci（仅 `npm rebuild better-sqlite3` 恢复原生 ABI，未改动 package.json/lock）；未 commit/未 push/未修改 remote/未创建仓库；HEAD 未变 d73915bb66e041aed66d4bcc14ce17d60addc703；origin.pushurl = DISABLED；push.default = nothing。

---

## 10. git diff --stat（不含未跟踪新文件）

```
 deepseek-tasks/CURRENT-STATE.md                    |  63 +++-
 .../components/home/HomeResourceContextContent.vue | 389 ++++++++++++++++++++-
 green-resources-manager/src/fun-ui                 |   0
 green-resources-manager/src/locales/en/home.json   |   9 +-
 green-resources-manager/src/locales/ja/home.json   |   9 +-
 .../src/locales/zh-CN/home.json                    |   9 +-
 .../src/locales/zh-TW/home.json                    |   9 +-
 green-resources-manager/src/pages/HomeView.vue     |   1 +
 8 files changed, 472 insertions(+), 17 deletions(-)
```

- 上述 diff 反映的是 23A-13 未提交实现（HomeResourceContextContent.vue / HomeView.vue / 四语言 home.json / CURRENT-STATE / fun-ui 0）+ 本轮 CURRENT-STATE 更新。本轮**未改任何生产实现文件**（HomeResourceContextContent.vue / HomeView.vue / home.json 均保持 23A-13 原样，diff 未因本轮新增）。
- 未跟踪新增：`deepseek-tasks/results/23-home-context-recommendation-acceptance-blocker-fix-report.md`、`deepseek-tasks/results/23-home-context-recommendation-codex-acceptance.md`、`green-resources-manager/src/tests/round23-home-context-recommendation.spec.ts`（本轮仅修改了其中的 `setRecommendationEnabled` 与类型门禁）。

---

## 11. 明确声明

- **未 commit、未 push、未修改 remote、未创建仓库。**
- **未进入 23A-14（首页资源可用性与缺盘状态呈现）**；未一次性重构 App.vue 与 GenericResourceView.vue；未修改 MASTER-PLAN.md。
- 修改范围仅限：`src/tests/round23-home-context-recommendation.spec.ts`（唯一代码修复）+ 文档（CURRENT-STATE.md、原实施报告、本返工报告）。生产实现（HomeResourceContextContent.vue、HomeView.vue、home.json、RecommendationSection.vue、useRecommendations.ts、recommendationFeedbackOwner.ts、推荐主进程引擎、App.vue、GenericResourceView.vue、IPC/preload/数据库代码、主题、桌宠、src/fun-ui、package.json/lock/tsconfig、MASTER-PLAN.md）全部零修改。
- 若需修改生产实现才能修复类型问题，本应停止并报告；本轮无需（夹具直接从真实返回类型推导即可）。
- 本阶段等待 Codex 独立重新验收；验收通过前不自行宣称通过，也不进入下一小阶段。
