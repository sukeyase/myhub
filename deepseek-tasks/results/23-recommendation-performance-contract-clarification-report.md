# 第23阶段｜推荐性能审计证据可复现化与原始端到端预算契约澄清 报告

- 实施方：DeepSeek（Codex 独立验收）
- 日期：2026-08-23
- HEAD：d73915bb66e041aed66d4bcc14ce17d60addc703
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 本轮不进入 23A-14（首页资源可用性与缺盘状态呈现）。
- 唯一返工依据：ACCEPT-081（results/23-recommendation-performance-reproducibility-audit-codex-acceptance.md）。本报告不再沿用上一份审计报告的结论。
- 修改范围：仅新增本报告 + CURRENT-STATE.md 增量更新 + 纯文本证据文件（results/evidence/23-recommendation-performance-raw-results.txt）。未改动任何生产/测试/脚本/配置文件。

---

## 1. 撤回上一审计中未经证实的结论

依据 ACCEPT-081 与权威设计 results/18-design-report.md §17.3，以下结论**撤回**：

1. 「Availability 模拟等待是不应计入预算的夹具成本」——撤回。§17.3 明确以「并发 32、每项 mock 1ms」为理论下限，并把 ceil(10000/32)*1ms≈313ms、ceil(50000/32)*1ms≈1563ms、ceil(100000/32)*1ms≈3125ms 的 Availability 等待、listVolumes（mock 100ms）与纯内存计算（10 万约 500ms）共同计入 <1000/<3000/<6000ms 墙钟预算；其注释明确「大规模墙钟时间使用宽松阈值，避免机器差异导致假失败」。因此 Availability 等待**属于原契约预算的一部分**，不是「不应计入的夹具成本」。
2. 「真实 fs.access 远快于 1ms/实体」——撤回。没有对 Windows 本地盘、移动硬盘、缺盘或路径失败场景做可复现实测；生产 resolver 用真实 fs.promises.access，项目还必须覆盖移动硬盘可用性；不能用未测量的速度假设证明测试模拟「不反映生产成本」。
3. 「62% Availability 是已被精确证明的主因」——撤回。上一报告的 359.3ms / 3114.7ms / 约 1572ms 分段来自系统 Temp 中「运行后删除」的临时诊断脚本，仓库无脚本/补丁/原始输出/插桩点；1572ms 是「总耗时减去测得项」的残差而非被独立计时的生产阶段。该归因不可独立复现，不得作为精确结论。
4. 「下一步应把 Availability 从性能预算中拆出」——撤回。端到端 <1000/<3000/<6000ms 是已批准的原始预算契约；把它改为只约束部分阶段（即使数字不改）属于契约改变，非用户批准的设计变更。

---

## 2. 四类内容区分

### 2.1 已批准设计事实（18-design-report §17.2/§17.3）

- 不设 CAP——全量参与 availability 解析；listVolumes() 恰好 1 次；有界并发 32；单项失败隔离为 unknown，不中断整批。
- 理论下限（并发 32、每项 mock 1ms）：1 万 ceil(10000/32)*1ms=313ms；5 万 1563ms；10 万 3125ms。
- 加上 listVolumes（mock 100ms）+ 纯内存计算（候选评分/折叠/排序：10 万约 500ms）后的预算：1 万 <1000ms；5 万 <3000ms；10 万 <6000ms。
- 设计注：大规模墙钟使用宽松阈值，避免机器差异导致假失败；延迟预算为设计估算，需实施实测后确认。

### 2.2 当前代码事实

- electron/services/recommendation-service.js 的 createRecommendationService(...).query()（行 492 起）在步骤 7 确实 await availabilityResolver.resolveAvailabilityBatchAsync(...)（行 595），即 Availability 等待属于真实查询链、属于用户可感知墙钟的一部分。
- src/tests/recommendation-performance.spec.ts 的 runQuery（行 162-169）用 performance.now() 包裹 svc.query(input)，得到内部 elapsed = 端到端 svc.query 墙钟；PERF-01/02/03/12 断言用的就是这个内部 elapsed，并施加与 §17.3 一致的 <1000/<3000/<6000ms 预算。
- 测试的 makeRealResolver（行 121-159）让 fsPromisesApi.access 每实体 await delayApprox1ms()（行 150），delayApprox1ms（行 103-112）为 setImmediate 递归直到约 1ms；这是测试对 availability 等待的模拟，也是 §17.3 预算口径的一部分。

### 2.3 可重复测量结果（本轮真实复跑，见 §4/§5 与证据文件）

- 完整文件 ×3、PERF-02/03/12 隔离各 ×3、标准全量 ×1 —— 在当前低负载环境全部通过。
- svc.query 的端到端内部 elapsed 是可复现测量值（例：PERF-03 100k = 4939.0/5026.1/5056.9ms（完整），4632.3/4644.7/4657.4ms（隔离），均 <6000ms）。

### 2.4 尚未得到证明的推测（不作为结论）

- 359.3ms / 3114.7ms / 约 1572ms 精确阶段拆分、以及「62% 是主因」——来自已删除的临时诊断脚本，不可复现，本轮不再主张。
- 「真实 fs.access 远快于 1ms/实体」——未实测，不再主张。
- 「Availability 应移出预算／预算应改为只约束 CPU 阶段」——无用户批准，不作为建议。

---

## 3. 原始端到端预算契约澄清

- 当前预算是 svc.query 的端到端墙钟预算（recommendation-performance.spec.ts 的内部 elapsed）。
- 生产 query() 会 await resolveAvailabilityBatchAsync()，因此 Availability 等待属于真实查询链，用户感知的查询延迟包含它。
- §17.3 预算明确包含 Availability 等待（313/1563/3125ms）+ listVolumes（~100ms）+ 纯内存计算（~200/350/500ms），且用「下限 + 余量」覆盖 CI/Windows 调度波动。在没有用户批准的设计变更前，不得把 Availability 从既有预算移出。
- 低负载通过、高负载偶发失败，只能证明该墙钟测试存在环境敏感性（机器负载、调度、事件循环），不能自动证明计时边界错误，更不能反向授权改变原预算定义或放宽/拆分预算。
- 「总耗时减去某段耗时」的残差不得直接称为精确测得的「引擎 CPU 时间」；只有生产插桩或对生产阶段逐段独立计时才能给出阶段归因。

---

## 4. 可复现证据（完整命令 / exit code / 原始 elapsed / 计数 / 环境）

- 原始记录见：deepseek-tasks/results/evidence/23-recommendation-performance-raw-results.txt。
- 环境：Node v24.15.0；Intel Core i9-14900HX；24 核 / 32 逻辑；总内存 15.63GB；测量前可用 4.61GB（free）；better-sqlite3 Node ABI（npm rebuild better-sqlite3 恢复，非 npm install/ci，未改 package.json/lock）；无项目相关 Electron/Vite/vitest 残留进程。
- 测量顺序：完整文件 ×3 → PERF-02 隔离 ×3 → PERF-03 隔离 ×3 → PERF-12 隔离 ×3 → 标准全量 ×1。
- 数据库指纹（只读）：测量前与后均 A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F / 446464 / 2026-08-23T08:43:58.4133014Z（完全一致；即当前权威基线，见 §10）。

### 4.1 完整文件 ×3（命令：npx vitest run src/tests/recommendation-performance.spec.ts）

| 运行 | exit | PERF-01 | PERF-02 | PERF-03 | PERF-12 1万/5万/10万 | Tests |
|---|---|---|---|---|---|---|
| #1 | 0 | 466.1 | 2228.8 | 5026.1 | 489.1 / 2479.9 / 5018.0 | 14/14 |
| #2 | 0 | 461.5 | 2251.6 | 4939.0 | 445.8 / 2460.4 / 5045.9 | 14/14 |
| #3 | 0 | 487.1 | 2260.4 | 5056.9 | 444.5 / 2441.1 / 4911.1 | 14/14 |

### 4.2 隔离 ×3（命令：npx vitest run src/tests/recommendation-performance.spec.ts -t PERF-02: 等）

| 用例 | #1 | #2 | #3 | 预算 | 全部通过 |
|---|---|---|---|---|---|
| PERF-02 | 2263.5 | 2265.0 | 2327.4 | 3000 | 是 |
| PERF-03 | 4644.7 | 4657.4 | 4632.3 | 6000 | 是 |
| PERF-12(1万) | 457.3 | 465.3 | 460.1 | 1000 | 是 |
| PERF-12(5万) | 2283.5 | 2293.7 | 2265.1 | 3000 | 是 |
| PERF-12(10万) | 5004.0 | 5137.8 | 5047.7 | 6000 | 是 |

### 4.3 标准全量 ×1（命令：npm run test:run -- --silent=passed-only）

- exit 0；Test Files 279 passed (279)；Tests 5600 passed | 4 skipped (5604)；0 failed。
- 可用内存（前后）：4.62GB → 4.65GB（未出现泄漏迹象）。

---

## 5. min / median / max（内部 elapsed，ms）

| 口径 | min | median | max | 预算 |
|---|---|---|---|---|
| PERF-01 完整×3 | 461.5 | 466.1 | 487.1 | 1000 |
| PERF-02 完整×3 | 2228.8 | 2251.6 | 2260.4 | 3000 |
| PERF-02 隔离×3 | 2263.5 | 2265.0 | 2327.4 | 3000 |
| PERF-03 完整×3 | 4939.0 | 5026.1 | 5056.9 | 6000 |
| PERF-03 隔离×3 | 4632.3 | 4644.7 | 4657.4 | 6000 |
| PERF-12(1万) 完整×3 | 444.5 | 445.8 | 489.1 | 1000 |
| PERF-12(5万) 完整×3 | 2441.1 | 2460.4 | 2479.9 | 3000 |
| PERF-12(10万) 完整×3 | 4911.1 | 5018.0 | 5045.9 | 6000 |
| PERF-12(1万) 隔离×3 | 457.3 | 460.1 | 465.3 | 1000 |
| PERF-12(5万) 隔离×3 | 2265.1 | 2283.5 | 2293.7 | 3000 |
| PERF-12(10万) 隔离×3 | 5004.0 | 5047.7 | 5137.8 | 6000 |

---

## 6. 波动范围（结论 B）

- 本环境（低负载）同一口径波动带宽：PERF-03 全部 6 次 4632.3 ~ 5056.9ms（~425ms）；PERF-12(10万) 全部 6 次 4911.1 ~ 5137.8ms（~227ms）；PERF-02 全部 6 次 2228.8 ~ 2327.4ms（~99ms）；全部落在预算内。
- 跨环境历史观察（非本轮测得）：ACCEPT-081 Codex 独立复跑 PERF-03=4443.6ms、PERF-02=2208.4ms、PERF-12 10k/50k/100k=415.0/2144.1/4341.9ms；此前高负载轮次曾见 PERF-03=9752ms（>6000）。即同一测量在不同负载下可从约 4444ms 波动到 9752ms；高负载端的值超出预算。
- 该波动只能说明：端到端墙钟测量存在环境（负载/调度/事件循环）敏感性；不能证明计时边界错误，也不能授权改变预算定义。
- 另：完整文件内 PERF-03 与隔离值相差约 +380ms，与「同文件内前序用例 GC/堆压力」等顺序效应一致，属设计估算口径内的少量偏差；不改变通过与否。

---

## 7. 结论（A/B/C/D/E）

- A. 当前端到端实现是否稳定满足原始预算？ 在本轮测得的低负载环境，是（完整文件 ×3、隔离各 ×3、标准全量 ×1 全部通过，内部 elapsed 均 <1000/<3000/<6000）。但对更高并发负载敏感：历史高负载曾超过预算。准确表述为「在所测条件下满足端到端预算；对任意后台负载无硬保证，但这是墙钟测量的环境敏感性，非已证实的契约违反」。
- B. 不同负载下的波动范围？ 本环境同一口径带宽：PERF-03 4632~5057ms、PERF-12(10万) 4911~5138ms、PERF-02 2229~2327ms（均 <预算）。跨环境历史观察：PERF-03 约 4444ms（Codex 低负载）~ 9752ms（历史高负载），高负载端超出预算。
- C. 哪些阶段归因已被证明，哪些只是理论估算？ 已被证明（通过现有 test 可复现）：svc.query 端到端内部 elapsed。理论估算（§17.3 设计值，本轮未独立插桩实测）：Availability 下限 313/1563/3125ms、listVolumes ~100ms、纯内存计算 ~200/350/500ms。未证明（已撤回）：359.3ms / 3114.7ms / ~1572ms 的精确拆分与「62% 主因」。
- D. 是否有足够证据建议修改生产实现？ 没有。端到端实现满足预算；无已证实的生产瓶颈或缺陷；高负载失败是环境敏感性，非代码缺陷。因此不建议修改生产实现、不建议大规模重构。
- E. 是否需要用户批准改变性能契约？ 需要。若要「把 Availability 从端到端预算移出」「把预算改为只约束 CPU 阶段」或「放宽阈值」，都改变已批准的 §17.3 契约，必须经用户批准的设计变更。当前未批准，维持原端到端预算，不修改测试边界。

- 总述：证据支持以下结论——当前端到端实现满足原始预算（在所测条件下）；不存在已证实的生产瓶颈；因此维持原端到端预算、不修改测试边界；若未来要调整契约需用户批准设计变更。

---

## 8. 推荐下一小阶段（候选，未放行）

- 依据：无生产瓶颈证据 → 不得直接建议大规模重构。
- 候选：第23阶段｜推荐端到端性能余量优化实施前设计 —— 仅作为候选方向：在改任何性能代码前，先形成「端到端余量」的量化设计（含是否/如何提升余量、行为等价门禁与验收矩阵），等待 Codex 验收后才放行；本轮未实施。
- 独立登记（不混做）：第23阶段｜Electron原生模块ABI探针临时目录清理修复 —— ensure-electron-native.cjs 的 probeElectronAbi() 只删 probePath（.js）不删 userData（grm-abi-probe-{pid}-ud），正常/异常路径都残留空目录；继续独立登记，不与本性能审计混做，也不在本轮实施。

---

## 9. 验证命令真实结果

| 命令 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0 / 0 diagnostics |
| npx vitest run src/tests/round23-home-context-recommendation.spec.ts | **21 passed / 0 failed** |
| npx vitest run src/tests/recommendation-performance.spec.ts | 完整 ×3 均 14/14（见 §4.1） |
| npm run test:run -- --silent=passed-only | exit 0；279 files / 5600 passed / 4 skipped / 0 failed |
| npm run build | exit 0（✓ built in 6.09s） |
| git diff --check | exit 0 |
| node --check（新增/修改 JS） | **不适用**（本轮无新增或修改 .js） |

---

## 10. 安全状态

- HEAD：d73915bb66e041aed66d4bcc14ce17d60addc703（未变）。
- 权威数据库基线（ACCEPT-080）：A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F / 446464 / 2026-08-23T08:43:58.4133014Z；本轮测量前/后指纹完全一致；未修改数据库字节或 mtime；未访问业务内容；测试仅 :memory: / mock / 独立临时目录。
- Backups：670 files / 65863680 bytes；pet-data.json 不存在。
- src/fun-ui：既有脏子模块保留（m，Subproject commit b79f4503…-dirty），未修改/未清理/未覆盖；git diff 对子模块新增为 0。
- 未运行 Electron Smoke（本轮禁止，避免 ABI 切换与探针目录增加）；未新增/删除 grm-abi-probe 目录（既有 12 个空 grm-abi-probe-* 目录未触碰）。
- origin.pushurl = DISABLED；push.default = nothing；未 commit、未 push、未修改 remote、未创建仓库；未执行 reset/checkout/restore/clean/stash；未安装依赖（仅 npm rebuild better-sqlite3 恢复 Node ABI，未改 package.json/lock）。
- 未删除或覆盖用户既有未提交修改；本轮仅新增本报告/证据文件并增量更新 CURRENT-STATE.md。
- git diff --stat（当前未提交累计，含上一轮未提交 23A-13 实现与本轮文档增量；本轮本身只新增本报告/证据文件并增量更新 CURRENT-STATE.md）：

```
 deepseek-tasks/CURRENT-STATE.md                    | 123 ++++++-
 .../components/home/HomeResourceContextContent.vue | 389 ++++++++++++++++++++-
 green-resources-manager/src/fun-ui                 |   0
 green-resources-manager/src/locales/en/home.json   |   9 +-
 green-resources-manager/src/locales/ja/home.json   |   9 +-
 .../src/locales/zh-CN/home.json                    |   9 +-
 .../src/locales/zh-TW/home.json                    |   9 +-
 green-resources-manager/src/pages/HomeView.vue     |   1 +
 8 files changed, 532 insertions(+), 17 deletions(-)
```

- 未跟踪新增（本轮交付）：results/23-recommendation-performance-contract-clarification-report.md、results/evidence/23-recommendation-performance-raw-results.txt。

---

## 11. 明确声明

- **未修改任何生产代码、测试代码、脚本代码或配置**（推荐性能测试、推荐引擎、availability-resolver、性能预算、测试 timeout、Vitest 配置、IPC/preload、数据库/迁移/Repository、package.json/lock、App.vue、GenericResourceView.vue、HomeResourceContextContent.vue、HomeView.vue、四语言 home.json、主题、桌宠、MASTER-PLAN.md 全部零修改）。
- **未把 Availability 从端到端预算移出；未把预算拆成只约束 CPU 阶段；未放宽阈值；未增加测试超时。**
- **未进入 23A-14（首页资源可用性与缺盘状态呈现）。**
- **未 commit、未 push、未修改 remote、未创建仓库。**
- 本阶段等待 Codex 独立验收；验收通过前不自行宣称第 23 阶段或 23A-13 通过，也不进入下一小阶段。
