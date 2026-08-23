# 第23阶段｜首页右栏相似推荐与异步状态隔离（23A-13）实施报告

- 实施方：DeepSeek（Codex 独立验收）
- 日期：2026-08-23
- 阶段内部编号：23A-13
- HEAD：d73915bb66e041aed66d4bcc14ce17d60addc703
- 状态：**已实施；ACCEPT-078 独立验收判定“不通过”后，本轮完成阻断修复（测试类型逃逸 + 按用户 Branch B 授权把 A332 登记为新权威基线 + 如实复跑性能），等待 Codex 独立重新验收；不自行宣称通过。** 验收通过前不得进入 23A-14「第23阶段｜首页资源可用性与缺盘状态呈现」。详见 results/23-home-context-recommendation-acceptance-blocker-fix-report.md。

---

## 1. 实际修改文件（白名单内，零越界）

| 文件 | 改动 |
|---|---|
| src/components/home/HomeResourceContextContent.vue | 右栏新增“相似推荐”只读分区（独立 useRecommendations 实例、context 为 {kind:'resource',resourceType,resourceId,pageId}、7 态、重试、可用性、点击统一选链）；新增推荐相关只读逻辑与样式 |
| src/pages/HomeView.vue | 仅 +1 行：给 HomeResourceContextContent 绑定 @recommendation-select=handleRecommendationSelect（复用既有统一选链入口，未新增路由） |
| src/locales/zh-CN/home.json | +9 推荐键 |
| src/locales/en/home.json | +9 推荐键 |
| src/locales/ja/home.json | +9 推荐键 |
| src/locales/zh-TW/home.json | +9 推荐键 |
| src/tests/round23-home-context-recommendation.spec.ts | 新增定向测试（21 例） |
| deepseek-tasks/CURRENT-STATE.md | 本阶段状态同步 |
| deepseek-tasks/results/23-home-context-recommendation-report.md | 本报告 |

**明确零修改文件（Git 状态未出现）：** RecommendationSection.vue、useRecommendations.ts、recommendationFeedbackOwner.ts、Electron 主进程推荐引擎、preload、IPC、数据库 schema/迁移、App.vue、GenericResourceView.vue、主题系统、帮助站源码与 build-help 产物、桌宠代码、src/fun-ui（既有脏子模块保留原样）、MASTER-PLAN.md、tsconfig。

新增推荐 i18n 键（四语言一致）：contextRecommendation、contextRecommendationLoading、contextRecommendationEmpty、contextRecommendationDisabled、contextRecommendationOffline、contextRecommendationMissing、contextRecommendationUnknown。

---

## 2. 真实接口与数据流证据（实测，非臆造）

### 2.1 useRecommendations 签名（src/composables/useRecommendations.ts）

- 选项：interface UseRecommendationsOptions { context: Ref<RecommendationContext | null> | (() => RecommendationContext | null) | RecommendationContext | null; limit?: Ref<number> | number }。
- 返回：{ state, refresh, disable }；state 含 operationId、context、loading、hits、total、disabled、warnings、error、errorCode、retryTimer、busyRetryCount。
- 上下文变化 watch（无 immediate）：null/undefined → disable()；非空 → refreshInternal()。
- 每次 refreshInternal 以 crypto.randomUUID() 生成新 operationId，并在每次写状态前（settings 读取后、recommendQuery 调用后、成功写入前）校验 state.operationId !== opId || disposed。该 opId 守卫是本轮“陈旧请求隔离”的权威机制，**右栏实例直接复用，未另造一套**。

### 2.2 RecommendationContext（src/types/recommendation.ts:56-60）

联合：{ kind:'resource'; resourceType; resourceId; pageId } | { kind:'folder'; folderId; pageId } | { kind:'mediaGroup'; groupId; pageId } | { kind:'home' }。右栏**只使用** { kind:'resource', resourceType, resourceId, pageId }（来自选中资源 detail.reference），**未新增 kind:'detail' 或任何未经契约支持的字段**。

### 2.3 RecommendationHit（src/types/recommendation.ts:28-54）

字段面：kind、entityKey、pageId、name、tags、score、reasons、availability: AvailStatus、resourceType?/resourceId?/reference?、resourcePayload?、folderId?、groupId?、matchedMembers?/matchedTagCanonicals?/matchedMemberSummary?/parentFolderId?/ancestors?。AvailStatus = 'available' | 'missing' | 'drive-offline' | 'unknown'（src/types/search.ts:13，本阶段保留全部四态语义）。

### 2.4 recommendQuery 调用形状

window.electronAPI.recommendQuery({ context, limit, ...feedbackPayload })，其中 feedbackPayload 仅在反馈 store 非空时含 excludeEntityKeys/tagPenalties（Round 3 语义）。右栏调用 limit: 3。

---

## 3. 首页主推荐 vs 右栏推荐 的实例隔离方式

- 首页主区推荐：HomeView.setup 中 useRecommendations({ context: { kind:'home' }, limit: 6 })（既有语义）。
- 右栏推荐：HomeResourceContextContent 中**另一个独立** useRecommendations({ context: computed<RecommendationContext|null>, limit: 3 })。
- 两者是两个独立 composable 实例，各自持有独立 operationId/loading/error/hits/disabled/retryTimer/feedbackLoadFailedShown；互不写入、互不共用状态对象；未引入任何新的全局推荐状态所有者；未修改 recommendationFeedbackOwner.ts 职责边界（handleFeedbackDismiss/ReduceTag/Clear 仍只服务首页主区推荐刷新）。
- 实例独立性由测试 #11 验证：给同一 recommendQuery mock 按 context.kind 返回不同结果/错误，断言主区与右栏 items、错误、重试互不干扰。

---

## 4. operationId 陈旧请求隔离证据

- 复用 useRecommendations 内置 opId 守卫：每次刷新先生成新 operationId，写状态前校验 operationId === opId && !disposed。
- A→B 切换：A 的 recommendQuery 晚到后，其 refreshInternal 检测到 state.operationId 已被 B 的新代次替代 → 直接 return，零写入（测试 #3）。
- A→B→A：第一轮 A 晚到不覆盖第二轮 A（测试 #3b）。
- context 变 null / 组件卸载：useRecommendations 的 onBeforeUnmount 置 disposed=true 并作废 operationId、清空 retryTimer；晚到结果零写入、零异常（测试 #4）。
- 右栏组件仅在被选中资源（homeContextDetail 非空）时挂载；未选中时组件不存在，context 不为非空、不发起请求、不残留上一资源推荐（测试 #1 HomeView 集成）。

---

## 5. 点击推荐进入统一选择链的证据

- 右栏推荐项（availability='available'）点击 → HomeResourceContextContent emit recommendation-select（携带真实 RecommendationHit）。
- HomeView 绑定 @recommendation-select=handleRecommendationSelect（既有入口），其内部走 recommendationHitReference(hit)（fail-closed、跨 kind 冲突拒绝）+ commitSelection(hit, reference) → useHomeSelection.select → useDetailPanelState.show(hit)，从而更新当前选择与右栏上下文。
- **不**直接播放/启动/打开/删除/写库；**不**新增路由跳转；**不**绕开既有 ResourceReference 规范（recommendationHitReference 用权威 createResourceReference 规范化）。
- 不可用命中（missing/drive-offline/unknown）渲染为禁用 + 离线/不可用状态；点击不触发 recommendation-select、不解析路径、不启动、不写活动（测试 #10）。
- 折叠：同文件夹/资源组命中直接渲染引擎返回的 matchedMembers/折叠命中为单条，不自行展开为多行，不实现第二套折叠（测试 #8）。

---

## 6. 可用性与 StorageBinding 安全说明

- 保留 RecommendationHit.availability 四态（available/missing/drive-offline/unknown）：只有 available 视作可点击；其余显示离线/不可用态，不表现为正常可启动资源。
- **渲染阶段不调用 resolveResourcePath**；封面来自 resourcePayload.coverPath/cover/thumbnail 真实持久化字段（BaseResources.extractPrimitiveValue 只读），无封面用受信 AppIcon 类型占位。
- **不写回** resolvedPath / canonicalPath / StorageBinding / 数据库资源记录：右栏推荐代码零 resolveResourcePath、零 saveData、零 sqliteSaveResource、零 StorageBinding 引用（源码门禁断言通过；组件/页面无危险 handler）。
- 评分来自 resourcePayload.rating（有限正数才显示）；收藏来自 resourcePayload.isFavorite（严格 boolean 才显示）；缺失字段自然降级（不渲染 / 空占位），绝不伪造。

---

## 7. 每条验证命令的真实结果

| 命令（工作目录 green-resources-manager） | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0 / 0 diagnostics |
| npx vitest run src/tests/round23-home-context-recommendation.spec.ts | **21 passed / 0 failed** |
| npx vitest run round23-home-context-detail.spec.ts round23-home-context-folder-group.spec.ts | **81 passed / 0 failed**（43 + 38） |
| 首页/推荐/资源动作守卫核心回归（11 files） | **400 passed / 0 failed** |
| node scripts/check-ui-emoji.js | exit 0（“正式 UI 无 Emoji/符号图标”） |
| npx vitest run src/tests/round2c-emoji-gate.spec.ts | **58 passed / 0 failed** |
| npm run test:run | 首次 **279 files / 5600 passed / 4 skipped / 0 failed**；重复运行仅既有机器计时/子进程超时用例间歇失败（见下） |
| npm run build | exit 0（Vite build，5.82s） |
| npm run electron:smoke | **PASS**（app-ready/db-ready/window-created/page-loaded、preload 235 键、真实 DB 前/后指纹守卫通过、临时数据根已清理、退出码 0） |
| git diff --check | exit 0 |
| node --check（新增/修改 JS） | **不适用**（本轮仅改 .vue/.ts/.json/.md，无新增/修改 .js） |

> 说明：任务文档写作 npm run test:electron-smoke，但 package.json 实际脚本名为 electron:smoke；本轮运行的是实际存在的 npm run electron:smoke。

### 全量测试汇总（npm run test:run）

- 首次运行 npm run test:run：**279 files / 5600 passed / 4 skipped / 0 failed**。
- 重复运行（本机负载升高后）：仅既有“机器计时/子进程超时”类用例间歇失败——recommendation-performance.spec.ts 的 PERF-02/03/12（5 万/10 万实体真实核心流程 <3000/<6000ms 计时预算；本阶段未触碰推荐引擎）与 round2c-emoji-gate.spec.ts 的 node scripts/check-ui-emoji.js 子进程 5000ms 超时。隔离复跑：check-ui-emoji.js exit 0；round2c-emoji-gate.spec.ts 58/58 通过；recommendation-performance.spec.ts 当下高负载下 11 passed / 3 failed（全为计时预算 exceed）。属既有“本机计时抖动”判例（ACCEPT-034/035/060），与本轮改动零相关。

### Build / Electron Smoke / Emoji

- Build：exit 0。Electron smoke：PASS（见上）。
- Emoji 门禁：check-ui-emoji.js exit 0；round2c-emoji-gate.spec.ts 58/58。**本轮未运行 npm run build-help**（帮助站源码与构建产物本轮禁止修改/重写）。

---

## 8. 数据库指纹核查（ACCEPT-078 不通过 → 本轮按用户 Branch B 授权登记新基线）

| 项 | 任务/文档基线（Branch A 授权，ACCEPT-067） | 本轮实测（Get-FileHash + Get-Item） |
|---|---|---|
| SHA-256 | 165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A | A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F |
| 大小 | 446464 bytes | 446464 bytes（相同） |
| UTC mtime | 2026-08-22T06:49:23.0632836Z | 2026-08-23T08:43:58.413Z |

**披露（原 23A-13 结论）：** 字节 SHA-256 与基线不一致（大小相同、mtime 变为 08-23）。只读取证（临时复制副本，未改原文件）确认：PRAGMA quick_check = ok；user_version = 7；表齐全；逻辑计数 categories=11 / video=12 / audio=5 / resource_folders=2 / settings=1 / user=1 / resource_activity=0 与文档记录的“逻辑内容完整”基线一致。即：**逻辑内容完整，但字节哈希不是原授权基线**。

**ACCEPT-078 与本轮方向澄清：** ACCEPT-078 判定 23A-13 因真实 database.db 偏离授权基线等原因不通过；用户于 2026-08-23 明确选择 Branch B，授权把当前真库 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F / 446464 / 2026-08-23T08:43:58.4133014Z` 登记为新的权威数据库安全基线（保留 `165FC924...413A` 为上一授权历史基线；明确“重新建立后续安全对照点，不代表证明两库逻辑内容完全相同”）；未修改数据库字节或 mtime。详见 results/23-home-context-recommendation-acceptance-blocker-fix-report.md。

**我的验证与该偏差的归因说明：**

- 本轮所有 vitest 均使用 vi.stubGlobal('electronAPI', mock)、内存 i18n、内存 router、:memory: 或独立临时目录；**不访问真实 SaveData**。
- electron:smoke 使用显式绝对临时数据根（日志输出“使用临时数据根（真实 SaveData 不受影响）: …grm-smoke-Lkd9Jb”），其真实 DB **前/后指纹守卫 PASS**（“SHA-256 前后变化”“大小或 mtime 变化”两条失败断言均未命中），说明 smoke 运行期间真实 DB 未被修改。
- 我未运行任何写入/迁移/VACUUM/覆盖/恢复真实数据库的命令；未发现本会话残留的项目关联 Electron 进程。
- 我无法证明该字节变化发生的具体时刻与来源（未在本轮开始时先测基线指纹）。按项目“真实数据库隔离事故”判例（ACCEPT-066/067），**如实披露并请 Codex 裁决**；本报告**不做**任何“数据库一致”或“安全通过”的断言。未尝试覆盖、恢复、迁移或 VACUUM 真实数据库。

---

## 9. 安全状态核对

- Backups（green-resources-manager/Backups）：670 files / 65863680 bytes（与基线一致）。
- pet-data.json：不存在。
- src/fun-ui：保留既有脏子模块状态（git “m green-resources-manager/src/fun-ui”，Subproject commit b79f4503…-dirty），**未修改、未清理、未覆盖**；git diff 对子模块新增为 0。
- 无新增 grm-smoke-*/grm-cdp-*/coverage/tmp/bak/orig/rej/diffcheck 调试产物（项目与系统 Temp 扫描均为空；smoke 临时目录已清理）。
- origin.pushurl = DISABLED；push.default = nothing（未改）。
- Git 安全：未执行 reset/checkout/restore/clean/stash；未执行 npm install/npm ci；未 commit/push/修改 remote；未创建仓库。HEAD 未变：d73915bb66e041aed66d4bcc14ce17d60addc703。

---

## 10. git diff --stat（不含未跟踪新测试文件）

```
 .../components/home/HomeResourceContextContent.vue | 389 ++++++++++++++++++++-
 green-resources-manager/src/fun-ui                 |   0
 green-resources-manager/src/locales/en/home.json   |   9 +-
 green-resources-manager/src/locales/ja/home.json   |   9 +-
 .../src/locales/zh-CN/home.json                    |   9 +-
 .../src/locales/zh-TW/home.json                    |   9 +-
 green-resources-manager/src/pages/HomeView.vue     |   1 +
 7 files changed, 421 insertions(+), 5 deletions(-)
```

未跟踪新增：src/tests/round23-home-context-recommendation.spec.ts（新测试文件）。

---

## 11. 已知限制

- 右栏推荐只读展示：不提供反馈（不感兴趣/降低 Tag）按钮，recommendationFeedbackOwner 职责边界未扩展；反馈仍只属于首页主区推荐。
- 未接入推荐排名的“分数/理由”展示（右栏层级最低，只做强弱信息摘要）。
- 当前右栏推荐仅在 {kind:'resource'} 时启用；folder/mediaGroup 推荐点击会进入统一选链（与首页主区行为一致，但右栏详情会回退为引导态）。
- 本轮数据库字节哈希与基线不一致，已如实披露并请 Codex 裁决（见 §8），未先行断言安全通过。

---

## 12. 明确声明

- **未 commit、未 push、未修改 remote、未创建仓库。**
- 未进入 23A-14（首页资源可用性与缺盘状态呈现）；未一次性重构 App.vue 与 GenericResourceView.vue；未修改 MASTER-PLAN.md。
- 本阶段等待 Codex 独立验收；验收通过前不自行宣称通过，也不进入下一小阶段。
