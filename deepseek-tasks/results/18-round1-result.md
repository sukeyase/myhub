# 第 18 阶段 Round 1 实施结果报告：批量 Tag + 异步 Availability + 推荐引擎核心

- 任务文件：`deepseek-tasks/18-local-recommendation-engine.md`
- 设计报告：`deepseek-tasks/results/18-design-report.md`（v6，Codex 已批准）
- **范围：仅 Round 1**（批量 Tag + 异步 Availability + recommendation-service 核心引擎，步骤 3—13）
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- 日期：2026-08-03

---

## 〇、安全状态核对（测试前后两次核对，完全一致）

| 项 | 期望 | 测试前实测 | 测试后实测 |
|---|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 | 一致 |
| `remote.origin.pushurl` | `DISABLED` | 一致 | 一致 |
| `push.default` | `nothing` | 一致 | 一致 |
| 真实 DB SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | `7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa` ✓ | 同左 ✓ |
| 真实 DB size | 200704 | 200704 ✓ | 200704 ✓ |
| 真实 DB LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 | 一致 |
| 工作树 | 保留第 1—17 阶段全部未提交修改 | 完整 | 完整 |

未执行任何 git 写操作（无 commit/push/branch/worktree/reset/checkout/restore/stash/clean）；
未安装/删除/升级依赖；未修改 package.json / package-lock.json / node_modules；
未触碰真实 SaveData（仅只读哈希核对）。

---

## 一、实际新增/修改文件（11 个，全部为新增未提交文件）

### 新增生产文件（2）

| 文件 | 内容 |
|---|---|
| `electron/utils/tag-batch-resolver.js` | `resolveTagEntriesBatch(db, entities)` 批量 Tag 解析器 |
| `electron/services/recommendation-service.js` | 推荐引擎核心（步骤 3—13），`createRecommendationService({ acquireDb, availabilityResolver, nowFn })` |

### 修改生产文件（2）

| 文件 | 修改内容 |
|---|---|
| `electron/services/global-search-service.js` | 内部 Tag 读取切换为两阶段批量收集（`resolveTagEntriesBatch`）；`resolveTagEntries` 公开导出签名保留为单实体包装 |
| `electron/services/availability-resolver.js` | 提取共享纯判定 `classifyEntity`；同步 `createAvailabilityResolver` API/行为不变；新增 `createAsyncAvailabilityResolver`（有界并发 32、`fs.promises.access`） |

### 新增测试文件（7）

| 文件 | 用例数 |
|---|---|
| `src/tests/tag-batch-resolver.spec.ts` | 17 |
| `src/tests/recommendation-scoring.spec.ts` | 44 |
| `src/tests/recommendation-media-group.spec.ts` | 29 |
| `src/tests/recommendation-folder-collapse.spec.ts` | 30 |
| `src/tests/recommendation-availability-entity-types.spec.ts` | 41 |
| `src/tests/recommendation-diversity-bucket.spec.ts` | 10 |
| `src/tests/recommendation-concurrency-and-snapshot.spec.ts` | 12 |
| **合计** | **183** |

### 未触及（与 Round 1 无关）

`electron/main.js`、双 preload、`src/global.d.ts`、任何 Vue/i18n 文件、`package.json`/`package-lock.json`、
`storage-resolver.js`、`resource-folder-repository.js`、`media-group-repository.js`、`resource-activity.js`、
`favorites-repository.js`、`sqlite.js`、`search-handlers.js`、`validate-sender-frame.js`、真实 SaveData。
IPC / preload / 类型 / settings 开关 / 性能测试均按指令留给 Round 2/3。

---

## 二、Tag 批量化结构

**`resolveTagEntriesBatch(db, entities)`**（新模块）：

- 请求实体描述符按 `'<entityKind>::<resourceType>::<resourceId>'` 去重收集（非法描述符跳过）；
- **resource_tags 表存在** → 恰好一次全量 `SELECT entityKind, resourceType, resourceId, tagCanonical, tagDisplay FROM resource_tags`，
  内存按 key 分组；只返回请求实体的 Tag（孤儿索引行丢弃）；
  - 表存在但实体 0 行 → 空数组，**不回退 jsonData.tags**（权威语义）；
  - 返回条目按 tagCanonical 确定性排序（不依赖数据库未声明的行顺序），同 canonical 多行去重保留首个；
- **表不存在** → 兼容回退：逐条 `canonicalizeTag(entity.rawTags)`（非字符串/控制字符/超长跳过，
  NFC、全角→半角、ASCII 小写；同 canonical 去重保留首个原始串为 tagDisplay），与既有逐条规则一致；
- 空实体列表 → 立即返回空 Map（零 SQL）；零 N+1（测试断言 100 实体只执行 1 次全量 SELECT）。

**global-search-service.js 两阶段改造**：

- `collectEntities`：Phase 1 收集资源/文件夹描述符（无 Tag 读取）→ Phase 2 单次 `resolveTagEntriesBatch`
  （resource + folder 同一批次）→ Phase 3 构建命中实体；过滤顺序与批量化前逐条一致；
- `collectMediaGroups`：Phase 1 组 + 成员 + 身份验证（无 Tag 读取）→ Phase 2 单次批量 Tag → Phase 3 构建；
- `resolveTagEntries(db, entityKind, resourceType, resourceId, rawTags)` 保留为公开导出兼容签名
  （单实体批量包装），全仓库无其他外部调用方（已 grep 确认）；
- 搜索行为语义不变：resource_tags 权威、0 行不回退、兼容回退规则、audio/audioFolder 身份隔离、
  媒体组展示集合（allValidMembers）与匹配集合（eligibleMembers）分离均保持不变。

**搜索兼容结果**：7 个搜索 spec 全量回归 **74/74 通过**（service/facet/category-media-group/
contract-complete/availability/public-pipeline/db-safety）。

---

## 三、classifyEntity 同步/异步等价矩阵（40 用例实测一致）

共享纯判定 `classifyEntity(entity, volumes, volumeOk, pathApi)` 返回
`{status}` 或 `{status:'needs_fs_check', candidatePath}`，覆盖设计报告 v6 完整 13 步语义：

| # | 场景 | 判定 | 同步/异步 |
|---|---|---|---|
| 1 | HTTP/HTTPS | available（不触碰 fs） | 一致 |
| 2 | 空/非字符串路径（null/''/42） | unknown | 一致 |
| 3 | 卷枚举失败 | 本地 unknown / HTTP available | 一致 |
| 4 | 无 binding 固定盘存在 | available，**candidatePath=原始 resourcePath**（spy 断言） | 一致 |
| 5 | 无 binding 固定盘不存在 | missing | 一致 |
| 6 | 无 binding 非固定盘（USB） | unknown | 一致 |
| 7 | 无 binding 无匹配卷 | unknown | 一致 |
| 8 | 有 binding 在线存在 | available，**candidatePath=normalized**（spy 断言） | 一致 |
| 9 | 有 binding 在线缺失 | missing | 一致 |
| 10 | stableId 无匹配卷 | drive-offline | 一致 |
| 11 | binding.version !== 1 | unknown | 一致 |
| 12 | identityReliable=false | unknown | 一致 |
| 13 | relativePath 缺失且非空串 | unknown | 一致 |
| 14 | relativePath 穿越（`..\Windows`） | unknown | 一致 |
| 15 | volume-serial 重复（匹配卷>1） | unknown | 一致 |
| 16 | 无 ready 卷 | drive-offline | 一致 |
| 17 | normalized 根不在 driveLetters 白名单（drive-relative `C:Windows` 实测触发） | unknown | 一致 |
| 18 | 异步 ENOENT / EACCES / EPERM / 其他 | missing / unknown（单项隔离） | — |
| 19 | 同步 existsSync 抛异常 | unknown | — |
| 20 | classifyEntity 终态不产生 needs_fs_check | HTTP/unknown/drive-offline | — |

**candidatePath 实测**（spy `fs.existsSync` / `fs.promises.access` 参数）：

- 无 binding 固定盘：`'D:\\games\\Elden Ring.exe'` → 传给 fs 的就是**原始 resourcePath**（关键契约）；
- 有 binding：`relativePath='games\\a.exe'` + `driveLetters=['D:']` → `path.win32.normalize('D:\\games\\a.exe')`；
- 异步分支绝不二次构造路径（candidatePath 由 classifyEntity 一次性产生）。

**同步 API 回归**：`createAvailabilityResolver` 行为不变——global-search-availability（14）、
storage-binding-service/model/repository、storage-resolver、storage-path-validation、
storage-guard、storage-guard-coordinator-integration、insert-drive-dialog、storage-ipc(-binding)、
search-authoritative-identity、tag-index-repository、tag-normalization 共 **20 个 spec 481 用例全部通过**。

**异步 API 关键保障**（spy 实测）：整批 `listVolumes()` 恰好 1 次；默认并发峰值 ≤ 32；
配置并发 5 → 峰值 ≤ 5；非法 concurrency（0/负数/NaN/非整数/字符串）回退默认 32 不造成死循环；
超大配置（1000）被安全上限钳制（峰值 ≤ 100）；单项 EACCES/ENOENT 隔离不中断整批；
空批次不调 listVolumes；heartbeat（setInterval 在慢速磁盘 mock 下持续触发）。

---

## 四、推荐核心流水线（createRecommendationService，仅步骤 3—13）

```
步骤 3   单次显式只读事务（db.transaction(fn)()）收集完整快照，事务内禁止 await：
         3a 十张资源表白名单各一次 SELECT（canonical 身份与实际表一致校验）
            → Map<identity::resourceId, {row, parsed, table}>
            resource_folders 一次（pageId ∈ ALLOWED_PAGE_IDS）
            media_groups / media_group_members 各一次（members 按 sortOrder/resourceType/resourceId 确定性排序）
         3b resolveTagEntriesBatch 一次 SQL 批量 Tag
         3c resource_activity 一次（30 天窗口，occurredAt DESC）
         3d 文件夹子树索引（parentFolderId → childFolder，同 pageId 链接；seen + MAX_DEPTH 64 循环保护）
         3e 媒体组成员身份从内存资源 Map 验证（零额外 SQL；audio/audioFolder 共表伪造天然隔离）
         3f context 实体存在性验证（CONTEXT_NOT_FOUND / CONTEXT_TYPE_MISMATCH）
         3g home 兴趣集（仅 home 模式：最近 10 条活动去重、w=0.9^idx、收藏 +0.2 上限 1.0）
（事务完成 → finally 关闭连接 → 之后才执行异步 availability，#C2 在任何 await 前关闭）
步骤 5   include/any/exclude Tag 硬过滤（原子候选：独立资源 + 独立文件夹）
步骤 6   加权 Jaccard / fav / act(min≤3)/3 / fresh(365d) → baseScore
步骤 7   异步批量 Availability（无 AVAILABILITY_CAP 全量参与；单次 listVolumes；
         组 context 的 allValidMembers 并入批量以支撑「媒体组读 eligibleMembers 并集」）
步骤 8   硬过滤：missing/unknown 移除，drive-offline 保留；逻辑文件夹固定 available 不调 resolver
步骤 9   媒体组聚合：eligibleMembers = allValidMembers ∩ {available,drive-offline} ∩ 通过 Tag 硬过滤；
         无命中成员（tagSim=0）的组不产生（available 无关 + unknown 相关 → 组不得推荐）；
         组 Tag 并集 canonical 去重；组产生后 allValidMembers 全部从独立候选移除并进 groupedResIds
步骤 10  文件夹折叠（最深优先）：阈值 ≥2 命中 / ≥0.5 比例 / ≥0.3 平均 baseScore；
         F.baseScore = 0.4×own + 0.6×avg(hits)；Map<entityKey,candidate> 保证同一 folderId 单条；
         被 Tag/availability 排除的资源不促成折叠；折叠命中资源从 Map 移除
步骤 11  pageId 内容类型多样性：typeShare = count(pageId)/max(|S_final|,1)，惩罚 0.05×share
步骤 12  排序：availabilityRank ASC → finalScore DESC → entityKey ASC（localeCompare）
步骤 13  截断到 limit（默认 10，范围 1–50）
```

**关键工程决策（与设计报告一致性的实现说明）**：

1. **组 context 的 T_c 时序**：媒体组 context 的来源 Tag 集 = eligibleMembers 并集，依赖成员
   availability（步骤 7），故 availability 批量解析在纯内存评分前执行（对非组 context 无行为影响）。
2. **无命中成员组不产生**：落实 §8.2「available 无关成员 + unknown 相关成员 → 组不得推荐」——
   matchedMembers（eligible 且成员 tagSim>0）为空即跳过该组。
3. **availability 排除的物理文件夹不可折叠**（availabilityExcludedFolders 集合），成员缺失/unknown
   自动因步骤 8 移出 S(F)。
4. **pageId 只用 IDENTITY_TO_DEFAULT_PAGE_ID 映射**（含 audioFolder→audio 收束），零页面索引表查询；
   与 SYSTEM_CATEGORY_SEED 严格互逆（DIV-07 断言）。
5. **stripInternal**：只构造公开字段（resourcePayload 剔除 resourcePath/storageBinding），
   FC-30 断言 JSON 序列化结果不含内部路径/binding/_tagEntries/_folder。
6. **TEST_DB_NOT_CONFIGURED fail-closed**：测试环境无工厂即抛错，不回退真实 SaveData。
7. 零缓存、零写库、零网络、零遥测。

---

## 五、数据库连接与事务时序（实测）

| 场景 | 断言 | 测试 |
|---|---|---|
| 每次查询独立连接，结束后连接已关闭 | `db.open === false` | CS-01 |
| 单次显式只读事务 | `db.transaction` spy 恰好 1 次 | CS-02 |
| #C2 在任何 await 前关闭 | 事件序 open → transaction → close → resolver 被调时 `dbOpen=false` | CS-03 |
| 全部 prepare（只读 SELECT/sqlite_master）早于 close | invocationCallOrder 比较 | CS-04 |
| 事务快照一致性 | availability 挂起期间另一连接 DELETE 行 → 在途结果仍含该行（不重读） | CS-05 |
| 晚到写入不污染后续查询 | 第二次查询反映删除后的新快照 | CS-06 |
| 并发两查询独立连接独立快照 | Promise.all 结果一致、两连接各自关闭 | CS-07 |
| resolver 抛异常 | fail-safe 返回 ok，不抛、不泄露 | CS-08 |
| 事务异常 → DATABASE_ERROR 脱敏 | 删 media_group_members 表触发；错误路径连接仍关闭 | CS-09 |
| TEST_DB_NOT_CONFIGURED | 无工厂 + 测试环境 rejects 'TEST_DB_NOT_CONFIGURED' | CS-10 |
| 工厂注入/重置 | `__setRecommendationDbFactory` 生效，reset 后恢复 fail-closed | CS-11 |
| heartbeat | 服务 availability 阶段（40 实体慢速 mock）setInterval 持续触发 | CS-12 |

三连接（#C1/#C2/#C3）settings 两次检查相关测试按指令**留到 Round 2**；
Round 1 只测核心服务单连接事务及关闭时序。

---

## 六、每个 spec 真实测试数

| spec | 用例数 | 结果 |
|---|---|---|
| tag-batch-resolver.spec.ts | 17 | 17 passed |
| recommendation-scoring.spec.ts | 44 | 44 passed |
| recommendation-media-group.spec.ts | 29 | 29 passed |
| recommendation-folder-collapse.spec.ts | 30 | 30 passed |
| recommendation-availability-entity-types.spec.ts | 41 | 41 passed |
| recommendation-diversity-bucket.spec.ts | 10 | 10 passed |
| recommendation-concurrency-and-snapshot.spec.ts | 12 | 12 passed |
| **Round 1 新增合计** | **183** | **183 passed, 0 failed** |

定向命令（7 个新 spec 一次运行）：`npx vitest run src/tests/tag-batch-resolver.spec.ts ... src/tests/recommendation-concurrency-and-snapshot.spec.ts` → **7 files, 183 passed**。

---

## 七、回归与全量测试结果

**搜索 + availability/storage 定向回归**（20 个 spec）：

```
npx vitest run src/tests/global-search-*.spec.ts src/tests/storage-*.spec.ts src/tests/insert-drive-dialog.spec.ts src/tests/search-authoritative-identity.spec.ts src/tests/tag-index-repository.spec.ts src/tests/tag-normalization.spec.ts
→ Test Files 20 passed | Tests 481 passed
```

**全量测试**（`npm run test:run`，共执行 4 轮）：

| 轮次 | 结果 | 失败明细 |
|---|---|---|
| 第 1 轮 | 2646 passed / 1 failed / 1 skipped | folder-inline-expand mount 超时（5000ms） |
| 第 2 轮 | 2646 passed / 1 failed / 1 skipped | 同左（输出尾部截断，计数同） |
| 第 3 轮 | 2646 passed / 1 failed / 1 skipped | folder-inline-expand mount 超时 |
| 第 4 轮（最终） | 2643 passed / 3 failed / 2 skipped | resource-folder-ui hook 超时（10000ms）；folder-inline-expand 2 个 mount 超时 |

**偶发失败归因（对照实验证明为既有，非 Round 1 引入）**：

- 失败测试全部为既有 Vue UI 挂载测试（`folder-inline-expand.spec.ts`、`resource-folder-ui.spec.ts`），
  与本次改动文件零交集（未修改任何 Vue/i18n 文件）；
- **对照实验**：临时移走 7 个 Round 1 spec 后全量运行 → 仍 2 个失败
  （`folder-inline-expand` 超时 + `category-members-hydrate` 报错），证明该机器并行负载下的
  既有偶发与 Round 1 无关；
- 上述每个失败测试**单独运行均通过**（folder-inline-expand 66/66、category-members-hydrate 6/6）；
- 4 轮全量中 Round 1 的 7 个 spec 全部通过、0 失败。

**验收线对比**：设计报告基线（Phase 17 验收）2464 passed / 1 skipped / 0 failed；
本轮最差一轮 2643 passed（≥ 2464 ✓），新增 183 用例，失败均为既有 Vue 挂载偶发超时。

---

## 八、Build / tsc / node --check / git diff --check

| 项 | 命令 | 结果 |
|---|---|---|
| Build | `npm run build` | **✓ built in 10.07s**（vite build 成功） |
| tsc | `npx tsc --noEmit --pretty false` | **35 项诊断，0 新增**（与 Phase 17 历史 35 项一致；过程中修复过 1 处本 spec 新增诊断后归零） |
| node --check | 4 个生产文件 | 全部通过（tag-batch-resolver / recommendation-service / global-search-service / availability-resolver） |
| git diff --check | — | 通过（仅 LF→CRLF 提示，无空白错误） |

---

## 九、实施中发现并修复的问题（均在 Round 1 内闭环）

1. `normalizeWeights` 成功路径缺 `ok:true` 字段（导致合法查询误报 INVALID_INPUT）——已修复；
2. 媒体组 context 未排除组自身候选（设计 §三「排除自身」）——步骤 9 增加 `excludedKeys` 检查；
3. 服务每次 query 后 finally 关闭连接——测试共享连接需 close 垫片（测试侧修复，服务行为符合设计）；
4. `folder-inline-expand` 等既有 Vue 挂载测试在机器并行负载下偶发超时——对照实验证明既有，非本轮引入。

---

## 十、未完成内容（明确列为 Round 2/3）

**Round 2（未实施）**：`electron/ipc/recommendation-handlers.js`、`src/types/recommendation.ts`、
`main.js`/双 preload/`src/global.d.ts` 接线、settings 两次检查（#C1/#C3）、
`recommendation-ipc.spec.ts`、`recommendation-settings-toggle.spec.ts`、`recommendation-preload-contract.spec.ts`、
`preload-contract.spec.ts` +2 用例、三连接相关测试。

**Round 3（未实施）**：`recommendation-performance.spec.ts`（1 万/5 万/10 万规模、SQL 执行次数预算、
内存预算实测、分层延迟预算）、双轮全量回归、性能实测确认。

**明确未做**：无 AVAILABILITY_CAP（本轮已实现全量参与，性能量化留 Round 3）；
页面索引表读取（0 次）；迁移 008（无）；缓存（零缓存）；IPC/类型/开关（Round 2）。

---

## 十一、声明

本轮完成了设计报告 v6 Round 1 全部范围：批量 Tag 解析（一次 SQL 零 N+1）、搜索批量化改造
（74/74 回归通过）、classifyEntity 提取 + 同步 API 行为不变（481 回归通过）、异步批量
Availability（有界并发 32、单次 listVolumes、单项隔离、heartbeat 验证）、推荐引擎核心
（步骤 3—13 全量实现）、7 个新 spec 共 183 用例全部通过。安全指纹（HEAD/pushurl/push.default/
真实 DB SHA-256/size/mtime）测试前后完全一致。未执行任何 git 写操作、未改动依赖与真实数据。
