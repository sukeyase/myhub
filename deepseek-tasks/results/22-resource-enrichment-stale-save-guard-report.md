# 第22阶段｜页面富集任务卸载失效与陈旧整页保存阻断 实施报告

- 日期：2026-08-18
- 实施编号：PLAN-034
- 前置验收：ACCEPT-034（判定 PLAN-033 不通过，确认本阻断为 C 类陈旧持久化阻断）
- 性质：最小实施批次。只处理 GenericResourceView 六类页面富集作业的 generation/dispose/identity/保存门禁及定向测试。
- 结论状态：**不自行宣称第22阶段完成；等待 Codex 独立验收。** 未进入第23阶段。

---

## 1. 实际修改文件

| 文件 | 状态 | 内容 |
|---|---|---|
| `src/composables/useResourceEnrichment.ts` | 新增 | 六类富集作业统一生命周期门禁 composable（generation/dispose/identity 提交门禁） |
| `src/utils/ResourceSizeService.ts` | 修改 | `calculateResourceSizesBatch` 计算与提交分离：新增 `ResourceSizeCommitGate`（isAlive/commit），批量函数不再直接修改传入资源；缺门禁 fail-closed 拒绝执行 |
| `src/components/GenericResourceView.vue` | 修改 | 六类富集作业全部重写为 gen 门禁版；新增唯一批次执行器 `runEnrichmentBatch`；onMounted/items.length watcher 只经执行器调度；onBeforeUnmount 新增 `enrichment.dispose()`；音频 single-flight 由 Set 改为 probeKey→Promise 的 Map（跨批次复用）；新增 `audioDurationInFlightKeys` 只读观察口 |
| `src/tests/round22-resource-enrichment-lifecycle.spec.ts` | 新增 | 18 例定向测试（任务强制清单 1~8 全覆盖 + 源码门禁 C1~C3），受控 deferred Promise |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 本轮同步 |

本轮零修改：App.vue、路由、preload/IPC、数据库 schema/migration/repository、主题与 UI 资产、桌宠冻结区、第23阶段设计与实现、MASTER-PLAN 阶段结构、页面信息架构与视觉布局。工作树全部既有未提交修改原样保留（未 reset/checkout/restore/clean/stash）。

## 2. 根因（ACCEPT-034 阻断链，逐环复核确认）

1. GRV `onMounted`（数据加载后）与 `items.length` watcher（100ms 延迟）各自串行启动六类富集作业：`checkFileExistence`、`calculateResourceSizes`、`calculateMangaPagesCounts`、`calculateAnimeVideoCounts`、`refreshUnknownVideoDurations`、`refreshUnknownAudioDurations`。
2. `onBeforeUnmount` 只使资源集合、详情、预览、漫画、深链等控制器失效，**不使上述富集作业失效**，也不递增任何 generation。
3. 多个作业在每个 `await` 返回后**直接修改启动作业时捕获的旧资源对象**（`item.folderSize`、`item.duration`、`item.pagesCount`、`item.videoCount`、`item.fileExists`）。
4. `calculateResourceSizes`、`refreshUnknownVideoDurations`、`refreshUnknownAudioDurations` 在异步写入后继续调用 `saveData()`；普通页面 `saveData` 把**旧组件实例的整个 `items.value`** 映射后经 `sqliteSavePageResources(pageId, saveableData)` 整页写库。
5. `calculateResourceSizesBatch` 自身在每次 `await calculateResourceSize` 后直接 `updateResourceSize(resource, size)`，是一条不受调用方生命周期控制的提交路径。
6. 结果：用户离开页面后，旧富集结果晚到仍能以旧组件快照覆盖同一页面的新数据。固定 pageId 只能证明不写到另一页面，不能证明不覆盖同页较新字段；整页保存恰好放大影响范围。

## 3. generation / dispose / identity 设计

### 3.1 useResourceEnrichment（唯一门禁所有者）

```
let generation = 0        // 批次代次：beginBatch/dispose 递增
let disposed = false

beginBatch(): number | null   // disposed → null（不再调度）；否则 ++generation 并返回令牌
isCurrent(gen): boolean       // !disposed && gen === generation
commit(gen, capturedItem, writer): boolean
dispose(): void               // 幂等；disposed=true 且 ++generation
```

- **generation（最新批次胜出）**：每次 `runEnrichmentBatch` 调 `beginBatch()` 递增代次。任何一次新调度（mounted 批或 watcher 批）立即使在途旧批次的 `isCurrent` 失败——不存在两个都能保存的无门禁批次。
- **dispose（卸载失效）**：`onBeforeUnmount` 调 `dispose()`；之后 `beginBatch` 返回 null（watcher 100ms 延迟回调晚到也不会调度），`isCurrent`/`commit` 全部失败。
- **identity（权威身份提交门禁）**：`commit` 四重验证——① 未 dispose；② gen 仍当前；③ `resourceIdentityKey(capturedItem)` 非 null（复用 useComicViewerSession 导出的权威身份规则 `${resourceType}:${id}`，缺失即 fail-closed）；④ 提交时按该身份在**当前 items** 中重新定位。writer 只作用于查找到的当前实例；查找不到（资源已移除/身份已变化）返回 false，绝不写入。失效批次因此不可能修改“批次启动时捕获的旧对象”——写入目标是按身份重新查找的当前实例，且必须先通过 ①②③④。

### 3.2 GRV 作业层规则

- 六类作业全部改为接收 `gen` 的门禁版；每个 `await` 返回后先 `enrichment.isCurrent(gen)`，字段写入一律经 `enrichment.commit(gen, item, writer)`。
- `runEnrichmentBatch()` 是唯一执行器：作业间串联 `isCurrent` 检查；失效批次在下一个检查点整体退出。
- 三个会保存的作业（sizes/video duration/audio duration）在 `saveData()` 前再验 `isCurrent(gen)` + updatedCount>0。
- `checkFileExistence` 公开入口（保持既有 `() => Promise<void>` 契约）自成一批次；缺失文件提醒与筛选发布（含 setTimeout 100ms 的晚到发布）全部受门禁约束。

### 3.3 calculateResourceSizesBatch 计算/提交分离

- 新增 `ResourceSizeCommitGate { isAlive(): boolean; commit(resource, size): boolean }`，为必选参数（经 `gate?` 接收，缺失时 fail-closed：console.warn 并拒绝整批，返回 0）。
- 批量函数在**每次探测前**与**每次 await 返回后**验证 `gate.isAlive()`；失效立即停止（不再探测、不再提交）。
- 批量函数体内不再出现 `updateResourceSize(`——写入只能来自调用方门禁（GRV 传入 `commit: (resource, size) => enrichment.commit(gen, resource, (current) => updateResourceSize(current, size))`）。
- `updateResourceSize` 保留为纯字段写入器，仅用于门禁提交与既有用户动作流（`calculateAndUpdateResourceSize`，非富集作业，不在本批次范围）。

## 4. 六类富集作业逐项保护

| 作业 | await 后门禁 | 字段写入 | 保存 | 其他副作用 |
|---|---|---|---|---|
| checkFileExistence | 循环每项探测前 + `checkFileExists` 返回后 + catch 分支 | `enrichment.commit` → `setFileExists(current, exists)` | 本就不保存（保持） | 缺失提醒 toast、`extractAllFilters`、setTimeout(100) 发布全部门禁；失效批次不提醒、不发布陈旧筛选数据 |
| calculateResourceSizes | batch 每次探测前后 `gate.isAlive()`（即 `isCurrent(gen)`） | 经 gate.commit → `enrichment.commit` → `updateResourceSize(current, size)` | `updatedCount>0 && isCurrent(gen)` 才 saveData | 无 |
| calculateMangaPagesCounts | 每项循环开始 + listImageFiles(InArchive) 返回后 + 10ms 延迟后 | `enrichment.commit` → 写当前实例 pagesCount（保持 ResourceField/普通值两种形态） | 本就不保存（保持） | 无 |
| calculateAnimeVideoCounts | 同上（getFolderVideos 返回后、catch 分支、延迟后） | `enrichment.commit` → 写当前实例 videoCount（失败写 0 的既有行为保留，同样经门禁） | 本就不保存（保持） | 无 |
| refreshUnknownVideoDurations | 每项循环开始 + getVideoDuration 返回后 | `enrichment.commit` → 写当前实例 duration | `updatedCount>0 && isCurrent(gen)` 才 saveData | 无 |
| refreshUnknownAudioDurations | 每项循环开始 + probe settle 后 | `enrichment.commit` → 写当前实例 duration | `updatedCount>0 && isCurrent(gen)` 才 saveData | single-flight：probeKey→Promise Map；audioFolder 等目录型资源（规范化身份 ≠ 'audio'）绝不探测（既有保护保留） |

## 5. 为什么卸载后不再可能修改旧对象或整页保存

卸载时 `onBeforeUnmount` 调 `enrichment.dispose()`（幂等）：

1. **调度面**：`beginBatch()` 返回 null。watcher 的 100ms 延迟回调晚到后 `runEnrichmentBatch` 直接返回，不启动任何作业。
2. **循环面**：所有在途作业的下一个 `isCurrent(gen)` 检查点立即返回（disposed → false）——不再发起新的 IPC 探测。
3. **写入面**：即使某个 await（卸载前已发起的 IPC）晚到返回，其后的 `isCurrent` 失败 → 不进 `commit`；即便绕过也须通过 `commit` 的 disposed 检查（第一重）→ writer 永不执行。**旧资源对象不被修改**（writer 根本不会运行，且 writer 的目标只能是按身份在当前 items 查到的实例）。
4. **保存面**：三个保存作业的 `saveData` 前有 `isCurrent(gen)` 门禁；`saveData` 只在批次当前时可达。卸载后 `sqliteSavePageResources` 调用次数恒为 0（R1/R2/R3/R6a/R8 均有 0 次断言）。
5. **副作用面**：checkFileExistence 的缺失提醒、`extractAllFilters`、setTimeout(100) 晚到发布全部在门禁之后；失效批次不提醒、不发布（R5 断言 pageFilterData 值同一性与 toast 缺席）。
6. **single-flight 面**：音频探测条目在 Promise settle 时经 `.then(cleanup, cleanup)` 移除，独立于 dispose，最终正确释放（R3 断言 keys 归零）。

“只在 saveData 前加一次 disposed 判断”的不完整修复不存在：每个 await 后、每次写入前、每次保存前均有独立门禁，且写入目标是按权威身份重新定位的当前实例，而非闭包捕获的旧对象。

## 6. 新旧批次竞争语义（最新批次胜出）

- mounted 批与 watcher 批共用同一 generation 计数器与同一执行器。watcher 批在 mounted 批在途时启动 → `beginBatch` 递增代次 → mounted 批在其下一个门禁处失效；反之亦然。
- 旧批次的晚到结果：不写字段（commit 失败）、不计数（updatedCount 不增）、不触发整页保存、不发布筛选、不提醒。
- 音频 single-flight 与代次的交互：旧批次发起的在途探测以 Promise 形式登记在组件级 Map；新批次遇到同 probeKey **复用同一 Promise**（不重复 IPC），settle 后由**当前有效批次**经门禁提交；旧批次对同一 Promise 的等待因门禁失败而丢弃。settle 后条目移除，后续批次若字段仍为空可重新探测。
- mounted 批完成后的 watcher 批（+100ms）：既有“有值则不覆盖”过滤使 folderSize/pagesCount/videoCount/duration 已有值的资源不再计算，因此不产生重复保存（R7a/R7d/R7e 断言保存恰一次）。

## 7. 测试清单与真实数字

新增 `src/tests/round22-resource-enrichment-lifecycle.spec.ts`：**18 例全部通过（18 passed / 0 failed，文件运行 8.27s）**。全部使用受控 deferred Promise 与 typed mock，仅内存数据，不访问真实 SaveData。

| # | 用例 | 覆盖任务强制项 | 结果 |
|---|---|---|---|
| R1 | folderSize 探测 pending 时卸载，结果晚到：旧对象/当前 items 不修改、saveData/sqliteSavePageResources 0 次 | 1 | ✓（2933ms） |
| R2 | 视频时长 pending 时卸载：duration 不写、不保存 | 2 | ✓（308ms） |
| R3 | 音频时长 pending 时卸载：duration 不写、不保存、single-flight 最终释放（keys 归零）、始终仅一次 IPC、audioFolder 路径不探测 | 3 | ✓（307ms） |
| R4a | pagesCount pending 时卸载：不发生晚到写入 | 4 | ✓ |
| R4b | videoCount pending 时卸载：不发生晚到写入 | 4 | ✓ |
| R5 | checkFileExistence pending 时卸载：不写 fileExists、不发布陈旧筛选数据（pageFilterData 值同一性 + 卸载前合法发布 ≥1 证明观察通道有效）、不显示晚到缺失提醒、0 保存 | 5 | ✓（527ms） |
| R6a | folderSize 批次 A 慢、B 后启动先完成：只允许 B 提交（111）；A 晚到（999）不覆盖；保存恰一次（A 不触发整页保存） | 6 | ✓（403ms） |
| R6b | 音频 single-flight 跨批次复用：A pending、B 复用同一 Promise（不重复 IPC），由当前有效批次 B 提交并保存一次 | 6（audio 变体，保 single-flight） | ✓ |
| R7a | games 有效批次：folderSize=424242 写入 + fileExists=false 刷新 + 缺失提醒存在 + 保存恰一次且保存载荷含 folderSize | 7 | ✓（385ms） |
| R7b | manga 有效批次：pagesCount=3 正常写入 | 7 | ✓ |
| R7c | anime 有效批次：videoCount=2 正常写入（仅视频扩展名） | 7 | ✓ |
| R7d | videos 有效批次：duration=90 写入 + 保存恰一次 | 7 | ✓ |
| R7e | audio 有效批次：a1 duration=180 写入 + audioFolder 不探测/不加 duration + 仅一次 IPC + 保存恰一次 + single-flight 释放 | 7 | ✓ |
| R8a | 同 id 但权威 resourceType 不同（software:g1 ≠ game:g1）：旧结果不写入错误资源、旧对象不变、0 保存 | 8 | ✓ |
| R8b | 目标已从当前 items 移除：旧结果无处写入、旧对象不变、0 保存 | 8 | ✓ |
| C1 | 源码门禁：calculateResourceSizesBatch 体内无 updateResourceSize 直接调用；含 gate.isAlive/gate.commit；ResourceSizeCommitGate 与缺门禁 fail-closed 存在 | 要求 6 | ✓ |
| C2 | 源码门禁：GRV 唯一执行器（runEnrichmentBatch ≥3 处）、onBeforeUnmount enrichment.dispose()、旧无门禁串行模式已移除、3 处保存门禁、audioDurationInFlight 为 Map<string, Promise<number>>、enrichment.commit ≥8 处 | 要求 8 补充 | ✓ |
| C3 | 类型逃逸自扫描（动态拼接模式）：useResourceEnrichment.ts 与本测试文件零命中；违规样本全部命中 | 代码质量禁止项 | ✓ |

## 8. 全量、Build、TypeScript、diff check 结果

| 门禁 | 命令 | 结果 |
|---|---|---|
| TypeScript | `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics（实施中多次、最终复核一次） |
| 新增定向测试 | `npx vitest run src/tests/round22-resource-enrichment-lifecycle.spec.ts` | 18 passed / 0 failed（最终复核 8.27s） |
| GRV 相关回归（逐文件隔离） | `npx vitest run <file>` × 11 | comic-viewer-session 45/45；round22c8 31/31；round22c9 25/25；round22c6 25/25；c1-fix1-session-race 7/7；c1-game-running-ownership 10/10；round22c2-navigation 28/28；folder-window-album-activity 12/12；media-group-ui-integration 29/29；recommendation-settings-toggle 18/18；search-authoritative-identity 18/18（含 ADD-01 音频 single-flight）——合计 **248 passed / 0 failed** |
| 标准全量（第 1 次） | `npm run test:run` | 265 files / 5087 passed / 4 skipped / 2 failed；两失败均为 recommendation-performance 计时预算（PERF-03 6054.5ms、PERF-12 6076.2ms，超 6000ms 预算约 1%；与富集门禁无关） |
| 性能抖动隔离复跑 | `npx vitest run src/tests/recommendation-performance.spec.ts` × 4 | 全部 14/14 通过；PERF-03 十万元查询 4857.6 / 5070.9 / 4909.7ms（预算 6000ms），确认为并发负载计时抖动（与 PLAN-033 记录同类） |
| 标准全量（权威复跑） | `npm run test:run` | **265 files / 5089 passed / 4 skipped / 0 failed**，exit 0，72.91s |
| Build | `npm run build` | exit 0；903 modules transformed；built in 5.78s（较 ACCEPT-034 的 902 modules 多 1 = 新 composable；仅既有 Vite/Sass/chunk 警告，无错误） |
| git diff --check | `git diff --check`（scoped + 全树） | exit 0 / exit 0 |
| node --check | 对本轮新增/修改文件核对 | **不适用**：本轮零 .js 文件修改（仅 .vue/.ts） |

## 9. Git、数据库、Backups、pet-data 与桌宠安全结果

改动前基线与改动后复核完全一致：

| 项 | 基线（改动前实测） | 改动后复核 |
|---|---|---|
| HEAD | 4643cb00e9717c13cdae53de51c5aa62c31c86a2 | 4643cb00e9717c13cdae53de51c5aa62c31c86a2（无新提交） |
| remote.origin.pushurl | DISABLED | DISABLED |
| push.default | nothing | nothing |
| SaveData/database.db SHA-256 | 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D | 一致 |
| SaveData/database.db 大小 | 446464 bytes | 一致 |
| SaveData/database.db UTC mtime | 2026-08-12T14:35:13.0684147Z | 一致 |
| Backups 文件数 | 670 | 670 |
| Backups 总大小 | 65863680 bytes | 65863680 bytes |
| Backups 最新文件 | backup-v4-to-v7-2026-08-17T20-23-15.db（UTC 2026-08-17T12:23:15.1894422Z） | 一致 |
| pet-data.json | 不存在（全目录递归 0 个） | 不存在（0 个） |
| 桌宠冻结区 | — | 31 个 pet 相关文件最新 mtime = pet-window.js @ 2026-08-14T16:13:35.7844705Z，早于本轮，零改动 |
| tmp/bak/orig/rej 产物 | — | 应用目录（排除 node_modules/dist/.git）0 个 |

未执行：commit、push、publish、PR、reset、checkout、restore、clean、stash、npm install/ci。工作树既有未提交修改全部保留（git status 中本轮仅新增 4 个条目：2 个 M + 2 个 ??，其余均为既往阶段修改）。本轮临时产物（vitest 输出暂存）已全部清理。

## 10. 明确声明

1. **未进入第23阶段**：本轮未实施任何 UI 重做、信息架构或视觉改动；第23阶段设计未启动。
2. **不自行宣布第22阶段完成**：第22阶段是否关闭、是否重新执行第23阶段准入判定，由 Codex 对本报告（PLAN-034）独立验收后决定。
3. 范围外事项保持原状：saveData 整页覆盖语义统筹（第26阶段候选）、查看器会话统一（第25阶段候选）、时长 interval 多实例整合（第25阶段候选）等 PLAN-033 记录的后续候选未被本轮触碰。

（报告结束。等待 Codex 独立验收。）
