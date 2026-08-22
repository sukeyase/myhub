# 第 18 阶段 Round 2 实施结果报告：IPC 接线、公开类型和推荐开关

- 任务文件：`deepseek-tasks/18-local-recommendation-engine.md`
- 设计报告：`deepseek-tasks/results/18-design-report.md`（v6，Codex 已批准）
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- 日期：2026-08-03

---

## 〇、安全状态核对（测试后最终值）

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 |
| `remote.origin.pushurl` | `DISABLED` | 一致 |
| `push.default` | `nothing` | 一致 |
| 真实 DB SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 |
| 真实 DB size | 200704 | 一致 |
| 真实 DB LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 |

未 commit、未 push、未 publish、未创建 PR；未安装/删除/升级依赖；未修改 package.json/package-lock.json/node_modules；未创建数据库迁移；未修改任何 Vue 组件和 i18n 文件；未访问真实 SaveData（仅只读哈希核对）。

---

## 一、实际新增/修改文件（10 个）

### 新增（5）

| 文件 | 内容 |
|---|---|
| `electron/ipc/recommendation-handlers.js` | `registerRecommendationIpcHandlers(ipcMain)`：`recommend-query` 通道 + C1/C3 settings 两次检查 + 错误脱敏 |
| `src/types/recommendation.ts` | 全部公开类型（RecommendationKind / RecommendationReasonCode / RecommendationReason / RecommendationHit / RecommendationContext / RecommendationQueryInput / RecommendationData / RecommendationErrorCode / RecommendationResult） |
| `src/tests/recommendation-ipc.spec.ts` | 18 用例（RI-01～18） |
| `src/tests/recommendation-settings-toggle.spec.ts` | 18 用例（ST-01～18） |
| `src/tests/recommendation-preload-contract.spec.ts` | 11 用例（RP-01～06 × 两份 preload） |

### 修改（5）

| 文件 | 修改内容 |
|---|---|
| `electron/main.js` | +`require('./ipc/recommendation-handlers')`；在 searchHandlers 注册后 +1 行 `registerRecommendationIpcHandlers(ipcMain)`（只注册一次，不改既有注册顺序/生命周期） |
| `electron/preload.js` | +`recommendQuery: (input) => ipcRenderer.invoke('recommend-query', input)` |
| `public/preload.js` | 同上，通道名完全一致 |
| `src/global.d.ts` | +`import type { RecommendationQueryInput, RecommendationResult }`；+`recommendQuery(input): Promise<RecommendationResult>` |
| `src/tests/preload-contract.spec.ts` | +3 用例（electron/public recommendQuery 暴露 + 通道名一致） |

### 未修改（明确）

任何 Vue 组件、i18n 文件、`electron/services/recommendation-service.js`（Round 1 核心零改动——三连接编排全部在 handler 层完成，C2 由 service 内部管理，未触碰已验收语义）、`package.json`/`package-lock.json`、真实 SaveData。

---

## 二、IPC 与三连接时序（实测）

```
步骤 1   validateSenderFrame(event) 首先执行 → 非法 → UNAUTHORIZED（0 数据库访问，RI-02 断言）
         非普通对象输入 → INVALID_INPUT（0 数据库访问，RI-04 断言）
步骤 2   第一次 settings 检查（连接 #C1）
         SELECT jsonData FROM settings WHERE id='main'（固定字面量 SQL）
         settings.recommendations?.enabled 键缺失 → true；JSON 解析失败 → true（ST-15）
         enabled=false → 立即返回 {ok:true, data:{hits:[], total:0, disabled:true,
           warnings:['RECOMMENDATIONS_DISABLED']}}
         关闭路径：1 次 settings prepare；资源表/文件夹/媒体组/Tag/活动 0 查询（ST-06/07）；
         listVolumes 0（ST-08）；availability 0 调用（ST-09）
步骤 3–13  createRecommendationService（连接 #C2 由 service 内部打开 → 事务 → finally 关闭 → await availability）
         Round 1 核心零改动：评分/媒体组/折叠/深拷贝/脱敏语义保持（12 个推荐相关 spec 全量回归）
步骤 14   第二次 settings 检查（连接 #C3）——计算期间开关被关闭 → 丢弃已计算结果返回 disabled（ST-10）
步骤 15   返回已 strip/sanitize 的公开结果（disabled:false + hits/total/warnings）
```

**连接所有权实测**（ST-12/13/14/18）：
- C1/C2/C3 为三个独立连接实例（`conns[0] !== conns[1] !== conns[2]`）
- 三个连接都指向同一临时数据库文件（`paths.every(p => p === dbPath)`）
- 每个连接最终 `open === false`（真实 close，无 close 垫片）
- 并发两请求 6 个连接全部关闭，结果互不污染

**错误折叠**（`mapPublicError`）：
- `SQLITE_BUSY` → `DATABASE_BUSY`（ST-17）
- 公开错误码（INVALID_INPUT/UNAUTHORIZED/CONTEXT_NOT_FOUND/CONTEXT_TYPE_MISMATCH）直通
- 未知异常 → `DATABASE_ERROR`，message 固定脱敏，不含 SQL/路径/表名/堆栈（RI-16）
- `TEST_DB_NOT_CONFIGURED` 穿透（fail-closed），绝不回退真实 SaveData（RI-18）

**生产装配**：`createRecommendationService` + `createAsyncAvailabilityResolver({ listVolumes: listStorageVolumes })`（复用既有模块，未复制 StorageBinding 解析逻辑；测试经 `__setAvailabilityResolver` 注入 mock）。

---

## 三、公开类型（src/types/recommendation.ts）

- 完整实现设计报告 §2.2：RecommendationKind / RecommendationReasonCode（6 码）/ RecommendationReason / RecommendationHit / RecommendationContext（4 种）/ RecommendationQueryInput / RecommendationData（含 disabled）/ RecommendationErrorCode（§15 六码）/ RecommendationResult。
- 复用 `AvailStatus` / `BreadcrumbNode`（`./search`）与 `ResourceReference`（`./resourceReference`）。
- `resourcePayload` 类型为 `Record<string, unknown>`，注释声明保留 canonical resourcePath/storageBinding；类型层面无 resolvedPath 与任何内部辅助字段。
- 无大范围 any 掩盖契约（仅 resourcePayload 为未知键值的 Record，符合公开载荷语义）。

---

## 四、新增测试真实数量

| spec | 用例数 | 核心覆盖 |
|---|---|---|
| recommendation-ipc.spec.ts | 18 | senderFrame 允许/拒绝；四 context；CONTEXT_NOT_FOUND / CONTEXT_TYPE_MISMATCH；limit/weights/tags 边界；SQL 注入仅作值处理；结果 ≤ limit；公开结果无内部字段/表名；resourcePath/storageBinding 供守卫；错误脱敏；未授权/非法输入 0 数据库访问；TEST_DB_NOT_CONFIGURED |
| recommendation-settings-toggle.spec.ts | 18 | 键缺失默认开启；recommendations 缺失默认开启；enabled=true 正常；enabled=false disabled；RECOMMENDATIONS_DISABLED；关闭后仅 1 次 settings 查询；资源表 0 查询；listVolumes 0；availability 0；计算期间关闭 → C3 丢弃；重开恢复；C1/C2/C3 独立连接；同文件；全部关闭；JSON 异常确定性；DATABASE_ERROR 脱敏；SQLITE_BUSY → DATABASE_BUSY；并发不污染 |
| recommendation-preload-contract.spec.ts | 11 | 两份 preload 暴露 recommendQuery；invoke recommend-query；参数原样转交；Promise 原样返回；不新增广播通道；通道名一致 |
| preload-contract.spec.ts（扩展） | +3 | 两份 preload recommendQuery 暴露 + 通道名一致 |
| **Round 2 新增合计** | **50** | |

---

## 五、测试结果

### 定向（12 个推荐相关 spec，一次运行）

```
Test Files  12 passed (12)
     Tests  309 passed (309)
```

（Round 1 八个 spec 214 + Round 2 四个 spec 95 = 309）

### 全量（两轮，均为 0 failed）

```
第一轮：Test Files 133 passed (133) | Tests 2728 passed | 1 skipped (2729)
第二轮：Test Files 133 passed (133) | Tests 2728 passed | 1 skipped (2729)
```

**0 failed。**

### 测试过程中的负载问题与修复（如实记录）

全量并行下既有 `folder-inline-expand.spec.ts`（Vue 挂载 smoke，5s 超时）偶发超时。对照实验证明：**临时移走 Round 2 新增的 3 个 spec 后全量 0 failed**——新增 spec 的重复建表成本叠加推高了机器并行负载。修复：`recommendation-ipc.spec.ts` 与 `recommendation-settings-toggle.spec.ts` 改为 **beforeAll 建模板库 + beforeEach 复制文件**（每测试仍为独立文件数据库，连接可真实关闭），单 spec 耗时从 ~1.6s/1.2s 降至 ~0.65s 合计；修复后全量连续两轮 0 failed。该 Vue 测试单独运行始终 66/66 通过，未修改任何既有测试文件内容。

---

## 六、Build / tsc / node --check / git diff --check

| 项 | 结果 |
|---|---|
| `npm run build` | **✓ built in 4.21s** |
| `npx tsc --noEmit --pretty false` | **35 项诊断，0 新增**。全部为既有文件，实际分布跨 audio/game/image/novel/video 等多个目录（NotificationService 4 + composables/* 31）；**本轮新增文件（recommendation.ts / 三个新 spec / global.d.ts 推荐签名）0 错误** |
| `node --check` | 8 个文件全部通过：recommendation-handlers.js、main.js、preload.js、public/preload.js、tag-batch-resolver.js、recommendation-service.js、global-search-service.js、availability-resolver.js |
| `git diff --check` | 通过（仅 LF→CRLF 提示，无空白错误） |
| 临时数据库清理 | 两轮全量 + 定向均无 `cleanup failed`、无 EPERM |

---

## 七、声明

- 未 commit、未 push、未 publish、未创建 PR。
- Round 1 核心（recommendation-service.js 等 4 个生产文件 + 8 个 spec）零回退、零重写，全量回归通过。
- 未实施 Round 3（性能大规模测试）；未实现推荐 UI（第 19 阶段）；未做缓存/网络/遥测/新迁移/页面索引表查询。
- 未修改任何 Vue 组件和 i18n 文件。
