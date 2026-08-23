# 第23阶段｜推荐性能预算可复现性审计与首页推荐测试夹具收口 报告

- 实施方：DeepSeek（Codex 独立验收）
- 日期：2026-08-23
- HEAD：d73915bb66e041aed66d4bcc14ce17d60addc703
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 本轮不进入 23A-14（首页资源可用性与缺盘状态呈现）。
- 范围：①首页推荐测试夹具最小收口（唯一代码改动）；②推荐性能只读重复测量与瓶颈审计；③grm-abi-probe 空目录只读审计；④数据库只读指纹核对。

---

## 0. DATABASE_DECISION / 数据库事实

- 用户已在本轮开始前补充：**用户已在 Codex 对话直接确认 Branch B，并由 ACCEPT-080 登记通过。** 当前权威数据库安全基线：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F / 446464 bytes / UTC 2026-08-23T08:43:58.4133014Z`。
- 本轮只读核测（验收前与验收后）：四项完全一致（见 §9）。**未修改、未恢复、未覆盖、未迁移、未 VACUUM** 真实数据库；未运行 Electron Smoke；测试未访问真实 SaveData。
- `165FC924...413A` 保留为上一授权历史基线；`93244A...63D` 保留为最早期事故前历史基线；本次授权是重新建立后续安全对照点，不证明三份数据库逻辑内容相同。

---

## 1. 测试夹具最小收口 diff 与类型事实

### 1.1 改动（唯一允许修改的现有代码文件）

- 文件：`green-resources-manager/src/tests/round23-home-context-recommendation.spec.ts`。
- 改动前（ACCEPT-079 判定为 vacuous `satisfies any`）：
  ```ts
  function setRecommendationEnabled(enabled: boolean): void {
    const fixture = { recommendations: { enabled } } satisfies Awaited<ReturnType<typeof saveManager.loadSettings>>
    vi.mocked(saveManager.loadSettings).mockResolvedValue(fixture)
  }
  ```
- 改动后（无断言、无显式类型、对象字面量自身推导）：
  ```ts
  function setRecommendationEnabled(enabled: boolean): void {
    // 无断言、无显式类型：夹具由对象字面量自身推导，直接交给 mockImplementation。
    // saveManager.loadSettings 生产返回类型目前仍为 Promise<any>（属既有生产类型，本批不负责修改）；
    // 这里只消除测试中的显式类型逃逸与“已获得真实类型校验”的表述。
    vi.mocked(saveManager.loadSettings).mockImplementation(async () => ({
      recommendations: { enabled },
    }))
  }
  ```

### 1.2 类型事实（如实说明）

- `saveManager.loadSettings` 目前推导返回类型为 `Promise<any>`（`SaveManager.defaultData`/`settingsCache` 均为 `Record<string, any>`，且各 return 均经 `JSON.parse(JSON.stringify(...))`）。**生产返回类型仍然是 any；本小批不负责修改该生产类型。**
- 本改动只消除测试中的显式类型逃逸和“已获得真实类型校验”的虚假表述：`mockImplementation(async () => ({...}))` 把夹具交给 mockImplementation，其返回类型直接由对象字面量推导，无 `any`、无 `unknown as X`、无双重断言、无 `@ts-ignore`/`@ts-nocheck`；未新增虚假 Settings interface；未修改 SaveManager 生产类型。
- enabled=true/false 两类测试行为不变（新定向 21/21 通过）。
- 保留测试文件扫描自身的类型逃逸门禁（检出 `as any`/`: any`/`unknown as`/`@ts-ignore`/`@ts-nocheck`，正则字面量、非字符串拼接），扫描对象含本轮测试文件自身。

---

## 2. 推荐性能测试计时边界代码证据

### 2.1 被测对象与内部 elapsed 边界

- `src/tests/recommendation-performance.spec.ts:162-169` 的 `runQuery`：
  ```ts
  async function runQuery(db, resolver, input = { context: { kind: 'home' }, limit: 50 }) {
    const svc = createRecommendationService({ acquireDb: () => db, availabilityResolver: resolver, nowFn: () => NOW })
    const started = performance.now()
    const r = await svc.query(input)
    const elapsed = performance.now() - started
    if (!r.ok) throw new Error(`query failed: ${r.code}`)
    return { data: r.data, elapsed }
  }
  ```
  **内部 `elapsed` 只测 `svc.query(input)`**（服务创建、DB 构造、resolver 构造、listVolumes 前置均不计数）。
- PERF-01/02/03 断言 `elapsed < 1000/3000/6000`（行 180/191/202）；PERF-12 分层预算（行 326-335）。
- **区分点（ACCEPT-079 强调）：** Vitest 显示的“用例耗时”（如 PERF-03 在完整文件中为 6480/6402/6551ms）包含 `buildLargeDb`（每用例构造 10 万资源 + Tag 行）+ DB + resolver 的搭建；而断言用的是内部 `elapsed`（查询本身，如 5059/5046/5105ms）。二者不可混同：**Vitest 用例耗时超过预算不代表断言违反预算**；预算判断只看内部 `elapsed`。

### 2.2 查询内部阶段（推荐服务真实入口）

- `electron/services/recommendation-service.js` `createRecommendationService(...).query()`（行 492 起）依次：
  - 步骤 1 输入验证（行 494）。
  - 步骤 3 `collectSnapshot`（行 305）：10 张资源表各一次全表 `SELECT id, jsonData FROM "<table>" WHERE json_valid(jsonData)=1`（行 309）并逐个 `safeParse(JSON.parse)` + `canonicalResourceIdentity`（行 310-315）；再读 resource_folders、media_groups/members、`resolveTagEntriesBatch`（行 370）、activity（行 378-380）。
  - 步骤 5 Tag 硬过滤：遍历 `resourceMap.values()`（行 550-556）。
  - 步骤 7 异步 Availability（行 565-605）：为存活原子候选 + 物理文件夹 + 组 context 成员构造 `availBatch`，调用 `availabilityResolver.resolveAvailabilityBatchAsync`（行 595）。
  - 步骤 8-13：Availability 硬过滤、媒体组聚合、文件夹折叠、多样性惩罚、确定性排序、截断。
- 测试的 `makeRealResolver`（行 121-159）让 `fsPromisesApi.access` 每实体 `await delayApprox1ms()`（行 150），`delayApprox1ms`（行 103-112）是 `setImmediate` 递归直到 `performance.now() - start >= 0.9`（约 1ms），以 32 并发处理候选。

---

## 3. 阶段分解测量（100k 实体，低负载真实测量）

- 用临时诊断脚本（系统 Temp，运行后已删除）复现 `buildLargeDb(100000)` 并分段计时：
| 阶段 | 耗时(ms) | 占比 | 证据路径 |
|---|---|---|---|
| 全表读 + JSON.parse + 规范身份 | 359.3 | 7.1% | recommendation-service.js 行 305-315（SELECT 全表 + safeParse） |
| 异步 Availability 等待（模拟 ~1ms/实体 @32 并发） | 3114.7 | 61.7% | recommendation-service.js 行 565-605（resolveAvailabilityBatchAsync）+ performance.spec 行 103-112（delayApprox1ms） |
| 引擎 CPU（Tag 解析 + 评分 + 排序 + 过滤 + 折叠 + 截断） | ≈1572 | 31.2% | recommendation-service.js 步骤 5/8-13 |
| 合计（fullQueryMs） | 5046.0 | 100% | performance.spec 行 162-169（svc.query） |

- **结论性事实：** 100k 查询中 **约 62% 是异步 Availability 等待**（来自测试用模拟延迟），**引擎自身 CPU 工作约 1931ms**（359 + 1572）。引擎 CPU 并非瓶颈。

---

## 4. 重复测量矩阵（全部原始结果，未挑选最好成绩）

环境：Node v24.15.0；CPU Intel Core i9-14900HX；24 核 / 32 逻辑；总内存 15.63GB；测量前可用 4.95GB（free）；无项目相关 Electron/Vite/vitest 残留进程；better-sqlite3 Node ABI（`npm rebuild better-sqlite3` 恢复，非 npm install/ci；未改 package.json/lock）。

### 4.1 完整单文件 3 次（全部 14/14 通过，exit 0）

内部 `elapsed`（ms）与 Vitest 用例耗时（ms）：
| 用例 | 预算 | run1 elapsed / vitest | run2 elapsed / vitest | run3 elapsed / vitest | min / median / max（e） |
|---|---|---|---|---|---|
| PERF-01 | 1000 | 460.6 / 586 | 458.2 / 579 | 460.8 / 583 | 458.2 / 460.6 / 460.8 |
| PERF-02 | 3000 | 2269.2 / 2872 | 2255.2 / 2836 | 2264.4 / 2847 | 2255.2 / 2264.4 / 2269.2 |
| PERF-03 | 6000 | 5059.0 / 6480 | 5046.3 / 6402 | 5104.9 / 6551 | 5046.3 / 5059.0 / 5104.9 |
| PERF-12(1万) | 1000 | 449.2 | 479.3 | 439.3 | 439.3 / 449.2 / 479.3 |
| PERF-12(5万) | 3000 | 2392.3 | 2367.4 | 2384.8 | 2367.4 / 2384.8 / 2392.3 |
| PERF-12(10万) | 6000 | 4888.6 | 4934.5 | 5119.5 | 4888.6 / 4934.5 / 5119.5 |

全部通过（14/14，exit 0）。

### 4.2 单项隔离各 3 次（`-t "PERF-XX:"` 过滤）

| 用例 | 三次 elapsed | 预算 | 全部通过 | min / median / max |
|---|---|---|---|---|
| PERF-02 | 2280.3 / 2271.9 / 2274.7 | 3000 | 是 | 2271.9 / 2274.7 / 2280.3 |
| PERF-03 | 4628.9 / 4658.3 / 4669.2 | 6000 | 是 | 4628.9 / 4658.3 / 4669.2 |
| PERF-12(1万) | 456.8 / 463.7 / 461.9 | 1000 | 是 | 456.8 / 461.9 / 463.7 |
| PERF-12(5万) | 2238.2 / 2291.9 / 2220.1 | 3000 | 是 | 2220.1 / 2238.2 / 2291.9 |
| PERF-12(10万) | 4953.4 / 5081.1 / 5147.5 | 6000 | 是 | 4953.4 / 5081.1 / 5147.5 |

### 4.3 标准全量 1 次

- `npm run test:run -- --silent=passed-only`：exit 0；**279 files / 5600 passed / 4 skipped / 0 failed**（279 个文件全部通过，含 recommendation-performance）。
- 前后可用内存：4.56GB → 4.68GB（未出现内存增长/泄漏迹象）。
- 未见 ABI、句柄或临时目录异常（本轮未运行 Electron/ABI 探针）。

### 4.4 关键可复现性事实

- **低负载下（本轮）**：完整文件 3 次、PERF-02/03/12 各 3 次、标准全量 1 次，均为 14/14 或 0 failed —— 全部通过。
- **高负载/并行下（ACCEPT-079 及此前轮次曾见）**：PERF-02/03/12 超出预算（PERF-03 曾达 9752ms > 6000ms）。
- 因此**引擎并不会“稳定超出预算”**；超预算发生在环境负载较高时。受负载摆幅最大的是异步 Availability 模拟等待（62% 占比、`setImmediate` 事件循环耦合）。

---

## 5. 引擎各阶段瓶颈分析

- 读 + JSON.parse + 规范身份（359ms）：固定开销，随资源数线性，但只占 7%。
- Tag 批量读取（`resolveTagEntriesBatch` 一次 SQL）+ 评分 + 排序 + 过滤 + 折叠 + 截断（≈1572ms 合计）：引擎 CPU 主工作，对 100k 资源相当高效（~1931ms 全 CPU 工作）。
- **异步 Availability（3115ms，62%）**：这一项是测试用模拟延迟（~1ms/实体 @32 并发），`delayApprox1ms` 用 `setImmediate` 递归让出事件循环。**其耗时随事件循环负载大幅波动**——负载越高 `setImmediate` 越慢，单实体延迟超过 1ms，总等待随之膨胀（这正是高负载下超出预算的原因）。
- **无 AVAILABILITY_CAP**（design §17.3）：100k 候选全部参与 availability 解析，故该等待成本与候选数成正比。

---

## 6. 顺序 / GC / 缓存 / 资源污染结论

- **顺序/GC 效应（轻微）**：PERF-03 在完整文件第 3 位执行（前面先建 1 万、5 万库并留 V8 堆垃圾）时内部 elapsed ≈ 5059ms；**隔离运行**时为 ≈ 4658ms，相差约 400ms（约 8%）。这是同文件内前序用例的 GC/堆压力残留，属测试间顺序/GC 影响，但两个值都 < 6000ms，不影响通过。
- **缓存**：无持久缓存；`:memory:` 库每次重建，无跨用例缓存污染。
- **资源释放**：PERF-14（连接/计时器/临时资源释放）与 PERF-13（heapUsed 差值 158.9MB ≤ 200MB，子进程探针）均通过；无句柄泄漏。
- **无 Electron/ABI 切换污染**：本轮未运行 Electron；better-sqlite3 保持 Node ABI。

---

## 7. 结论（A/B/C/D/E）

- **A（引擎稳定超预算）：否。** 低负载下 14/14、标准全量 0 failed 均稳定通过；引擎 CPU 工作约 1931ms（100k）并不成瓶颈；超预算仅是负载升高时的现象。
- **B（计时边界包含不应计入的夹具/环境成本）：是（主因）。** 内部 `elapsed`（查询墙钟）把“模拟异步 Availability 等待”（62%，`setImmediate` 事件循环耦合的 ~1ms/实体模拟延迟）与“引擎 CPU 工作”混在一起。该模拟延迟既不反映生产可靠性成本（真实 `fs.access` 远快于 1ms/实体），又受事件循环负载影响，使 6000ms 预算在负载下被依次放大。这才是“引擎性能”测量被污染、结果不可稳定复现的结构性原因。
- **C（测试间顺序/GC/资源竞争污染）：次要。** PERF-03 完整文件 vs 隔离相差约 400ms（8%），来自前序用例 GC/堆压力；不改变通过与否，但确属测试间顺序效应。
- **D（机器噪声为主）：观测机制。** 同一测试低负载通过、高负载失败（9752ms vs 5046ms）；B 所述的模拟异步等待正是把机器噪声放大进预算的通道。
- **E（多因素共同）：总体定性。** 主因为 B，机制为 D，叠加轻微 C。

## 8. 唯一推荐的下一小阶段

- **推荐：第23阶段｜推荐性能测试计时边界准确性修复**（依据：结论 B 为主；引擎 CPU 非瓶颈，故不推荐“推荐引擎大规模候选查询性能优化”）。
- 本轮**不得实施**，仅给出方向：
  - 精确难点：内部 `elapsed` 把“模拟异步 Availability 等待”（`setImmediate` 事件循环耦合、62% 占比、随环境负载放大）与“引擎 CPU 工作（读+解析+Tag+评分+排序+过滤≈1931ms）”混在同一墙钟内，使预算在负载下失稳。
  - 允许文件：`src/tests/recommendation-performance.spec.ts`（仅计时/测量结构）、`src/tests/helpers/*`（新增确定性 mock 或计时辅助）、本审计报告与 CURRENT-STATE。
  - 禁止文件：`electron/services/recommendation-service.js`（推荐引擎）、`electron/services/availability-resolver.js`、性能预算数值、测试 `timeout`、Vitest 配置、IPC/preload/数据库、`package.json`/`lock`、`App.vue`、`GenericResourceView.vue`、`HomeResourceContextContent.vue`、`HomeView.vue`、四语言 home.json。
  - 行为等价门禁：对固定输入（同 context/limit/weights/tags），`svc.query` 返回的 hits/total/warnings/顺序必须与现状一致；只改变“测量与归属”方式，不改引擎算法。
  - 性能验收矩阵：引擎 CPU 部分（读+解析+Tag+评分+排序+过滤，不含异步等待）单独计时并断言 ≤ 预算；异步 Availability 模拟等待单独报告（明确其负载敏感），二者不混入同一预算；预算数值不得放宽。不能把“放宽阈值”包装成“修正边界”。
  - 证据不足则维持“继续阻断”：因结论明确，本条不适用。

---

## 9. 数据库前后指纹

| 时点 | SHA-256 | 大小 | UTC mtime |
|---|---|---|---|
| 测量前（只读核测） | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F | 446464 | 2026-08-23T08:43:58.4133014Z |
| 测量后（只读核测） | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F | 446464 | 2026-08-23T08:43:58.4133014Z |

- 前后完全一致；与 CURRENT-STATE §5.1 当前权威数据库安全基线（ACCEPT-080）一致；未修改数据库字节或 mtime。

---

## 10. grm-abi-probe 空目录只读审计

- 创建者：`scripts/ensure-electron-native.cjs` `probeElectronAbi()`（行 84 `const userData = path.join(os.tmpdir(), 'grm-abi-probe-${process.pid}-ud')`；行 87 传给 Electron 作为 `--user-data-dir=`）。
- 正常/异常路径清理：`finally`（行 90-92）只 `fs.rmSync(probePath, { force: true })`（删除项目根 `.grm-abi-probe-${process.pid}.js` 探针脚本），**从不删除 `userData` 目录**。因此**正常与异常路径都不清理 `userData`**，根目录残留为空或近空的 `grm-abi-probe-{pid}-ud`。
- 为什么内部文件清理后根目录仍残留：`userData` 是为 Electron `--user-data-dir` 新建的独立目录，使用后没有对应 `rm`/`rmdir`；探针 app 立即 `app.exit()`，Chromium profile 未完整落盘 → 目录多为空。
- 哪些属于本轮之前的既有残留：系统 Temp 现有 12 个 `grm-abi-probe-*` 空目录（创建时间 08-23 午后至 18:20Local），均为此前 electron:smoke/ensure-electron-native 运行所产生。
- 本轮是否新增：**零新增**（本轮未运行 Electron / ensure-electron-native；仅 `npm rebuild better-sqlite3`，不创建该目录）。
- 登记后续语义化任务（本轮不实施）：**第23阶段｜Electron原生模块ABI探针临时目录清理修复** —— 在 `probeElectronAbi` 的 `finally` 中同步清理 `userData`（或改用临时根 + 统一清理），并覆盖正常/异常退出路径。该修复不得与本性能审计混做。

---

## 11. 验证命令真实结果汇总

| 命令（工作目录 green-resources-manager） | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0 / 0 diagnostics |
| npx vitest run src/tests/round23-home-context-recommendation.spec.ts | **21 passed / 0 failed** |
| npx vitest run round23-home-context-detail.spec.ts round23-home-context-folder-group.spec.ts | **81 passed / 0 failed**（43 + 38） |
| node scripts/check-ui-emoji.js | exit 0（“正式 UI 无 Emoji/符号图标”） |
| npx vitest run src/tests/round2c-emoji-gate.spec.ts | **58 passed / 0 failed** |
| recommendation-performance.spec.ts（完整 ×3） | 每轮 14/14，exit 0（见 §4.1） |
| PERF-02/03/12（隔离各 ×3） | 全部通过（见 §4.2） |
| npm run test:run -- --silent=passed-only | exit 0；279 files / **5600 passed / 4 skipped / 0 failed**（前后内存 4.56→4.68GB） |
| npm run build | exit 0（✓ built in 5.92s） |
| git diff --check | exit 0 |
| node --check（新增/修改 JS） | **不适用**（本轮只改 .ts 测试文件与 .md，无新增/修改 .js） |

---

## 12. 安全状态核对

- Backups（green-resources-manager/Backups）：670 files / 65863680 bytes（与基线一致）。
- pet-data.json：不存在。
- src/fun-ui：保留既有脏子模块状态（git `m`，Subproject commit b79f4503…-dirty），未修改、未清理、未覆盖；git diff 对子模块新增为 0。
- 测试未访问真实 SaveData；未运行 Electron Smoke（避免 ABI 切换与探针目录增加）。
- 临时目录：诊断脚本创建于系统 Temp（`__perf_diag.cjs`）并在报告前删除；本轮无新增 grm-abi-probe/grm-smoke/grm-cdp/coverage/bak/orig/rej 产物；既有 12 个 grm-abi-probe 目录**未批量删除**（环境策略曾阻止自动删除；本轮不清理、不绕过）。
- Git 安全：未执行 reset/checkout/restore/clean/stash；未执行 npm install/npm ci（仅 `npm rebuild better-sqlite3` 恢复 ABI，未改 package.json/lock）；未 commit/未 push/未修改 remote/未创建仓库；HEAD 未变 d73915bb66e041aed66d4bcc14ce17d60addc703；origin.pushurl = DISABLED；push.default = nothing。
- 修改范围：仅 `src/tests/round23-home-context-recommendation.spec.ts`（夹具收口）+ 文档（本报告、CURRENT-STATE）。生产实现（推荐引擎、推荐性能测试、推荐仓储、Availability 解析、性能预算、测试 timeout、Vitest 配置、IPC/preload/数据库、App/GRV/HomeResourceContextContent/HomeView/四语言 home.json/package/lock/tsconfig/fun-ui/主题/桌宠/MASTER-PLAN）全部零修改。

## 13. 明确声明

- **未修改推荐引擎、推荐性能测试、性能预算、测试超时或 Vitest 配置。**
- **未进入 23A-14（首页资源可用性与缺盘状态呈现）。**
- **未 commit、未 push、未修改 remote、未创建仓库。**
- 未修改 MASTER-PLAN.md。
- 本阶段等待 Codex 独立验收；验收通过前不自行宣称通过，也不进入下一小阶段。
