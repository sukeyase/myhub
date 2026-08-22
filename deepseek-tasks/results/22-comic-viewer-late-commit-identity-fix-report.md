# 第22阶段｜漫画查看器晚到提交与权威身份修复 实施报告

- 日期：2026-08-18
- 审计编号：PLAN-031（ACCEPT-031 精确修复轮；不自行宣称已通过，等待 Codex 独立复验）
- 基线：漫画查看器会话状态收口（PLAN-030）生产行为通过审查，但 ACCEPT-031 判定不通过：两个生产缺陷（late-commit 会话门禁缺失、preview handoff 回写仅按 id 匹配）。TypeScript exit 0；最近可信全量 264 files / 5060 passed / 4 skipped / 0 failed。

## 1. 本轮实际修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/composables/useComicViewerSession.ts` | 修改 | 新增 ComicViewerLease（绑定 generation + 权威身份）、openViewer(true, lease) 门禁、isLeaseCurrent(lease)、loadAlbumPages 结果携带 lease、resourceIdentityKey 导出为共享辅助函数 |
| `src/utils/ResourceActionHandlers.ts` | 修改 | 最小调整：openAlbumHandler 捕获 lease 并建立会话事务边界（updateViewInfo 前/后双校验、showComicViewer 传 lease、stale 返回 STALE）；context 契约增加 lease 参数与 isComicLeaseCurrent；仅漫画/单图相关契约，其他 handler 行为保持 |
| `src/components/GenericResourceView.vue` | 修改 | updateViewInfo 增加 lease 门禁并改为完整权威身份匹配；onViewActivity（preview handoff）改为 resourceIdentityKey 完整身份匹配；context 注入 isComicLeaseCurrent |
| `src/tests/comic-viewer-session.spec.ts` | 修改 | 原 34 例保留（toMatchObject 适配 lease 字段 + 测试 2 反映 openViewer 门禁）；新增 R1~R5 共 5 例（34 → 39 例） |
| `deepseek-tasks/results/22-comic-viewer-late-commit-identity-fix-report.md` | 新建 | 本文件 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 明确 ACCEPT-031 曾不通过；登记两个缺陷根因/修复与 PLAN-031 等待复验（§1/§4/§6/§7/§8） |

未修改：useResourceViewers（详情预览架构零改动）、useDetailPanelState、useResourceCRUD、createResourcePage、ComicViewer.vue、App.vue、推荐、媒体组、其他阅读器/播放器、UI/主题/布局/IPC/数据库/路由/依赖/配置、桌宠冻结区、MASTER-PLAN。未新增依赖，未运行 npm install/npm ci。

## 2. 缺陷一：load 成功之后至最终可见提交/activity 提交的会话事务边界

### 2.1 根因（ACCEPT-031 2.1）

- `ResourceActionHandlers.ts:386` 在 loadAlbumPages 成功后 `await updateViewInfo(resource)`，随后无条件 `showComicViewer(true)`。
- `useComicViewerSession.openViewer(true)` 只检查 disposed，不验证调用所属 generation/identity。
- 确定性序列：A 页面加载成功、A 的 updateViewInfo/saveData pending → 用户打开 B 或关闭查看器 → A 保存晚到 → A 仍继续 openViewer(true) → 记录从未真正显示的 A activity/save，并在 close 后重新打开空查看器或当前 B 会话。

### 2.2 修复（会话事务 lease）

- 新增明确类型 `ComicViewerLease { generation: number; identity: string | null }`：token 绑定请求 generation 与权威身份 `${resourceType}:${id}`。
- `loadAlbumPages` 对每次请求签发 lease，随结构化结果返回（成功/空/失败均携带；NO_ALBUM/STALE 不携带）。
- `openViewer(show, lease?)`：show=true 时要求 lease 存在且 `isLeaseCurrent(lease)`（未 dispose + generation 仍当前 + 当前 album 权威身份一致）。
- `isLeaseCurrent(lease)` 暴露给 context（`isComicLeaseCurrent`）与 GRV（updateViewInfo 门禁）。
- `openAlbumHandler` 事务边界：loadAlbumPages 成功后捕获 lease → updateViewInfo 前预校验（已过期直接 STALE，不写 activity）→ updateViewInfo(resource, lease)（GRV 内部再次校验 lease 才写入）→ 提交前复检 lease（updateViewInfo/saveData 晚到期间 B/close/dispose 接管时返回 `{ ok:false, code:'STALE' }`，不打开查看器、guard 不记录 read activity）→ showComicViewer(true, lease)。
- 语义保证：旧 A 在 B 接管后不得打开/重开/覆盖 B；close 后旧 handler 完成不得重新打开查看器；dispose 后无会话写入/activity/save；B 成功时只记录 B 一次；direct handler 成功仍只在页面加载成功后记录浏览行为。
- 未使用延时、全局锁、吞 activity、移除 await 或降低失败处理；lease 为生产实际调用路径，非测试专用伪造接口。

## 3. 缺陷二：preview handoff 回写按完整权威身份匹配

### 3.1 根因（ACCEPT-031 2.2）

- `GenericResourceView.vue:1906-1909`（onViewActivity）与 updateViewInfo 都只比较 id；同 id 不同 resourceType 时 visitedSessions 会写到第一个同 id 资源。

### 3.2 修复

- 将 `identityKey` 导出为共享辅助函数 `resourceIdentityKey(item): string | null`（`${resourceType}:${id}`，与 executeGuardedResourceAction.getResourceKey 同一规则；id 缺失返回 null 不参与匹配）。
- GRV 的 onViewActivity 与 updateViewInfo 均改为 `resourceIdentityKey(album) === resourceIdentityKey(item)` 完全匹配。
- 语义：同 id 不同 resourceType 只命中完全同身份实例；id 或 resourceType 缺失不得错误命中；visitedSessions 追加一次、saveData 一次；回调失败仍非致命但不写错资源。
- 未复制多个不一致的身份版本：新生产代码统一使用 `resourceIdentityKey`（useResourceViewers 的私有 identityKey 因禁止修改其架构而保持原状，规则相同）。

## 4. 新增测试的准确组成（comic-viewer-session.spec.ts，34 → 39 例）

| 测试 | 覆盖 |
|---|---|
| R1 | A 页面加载成功、A 的 updateViewInfo/saveData 被 deferred 卡住；B 接管并成功；A 晚到后：当前 album/pages/index/open 仍属于 B；A 不得再次打开查看器；A 的 handler 返回 STALE（不产生错误 activity/save）；activityAdd 恰一次（B），B visitedSessions 长度 1 |
| R2 | close 发生在 A activity/save pending 期间；A 晚到后 showComicViewer 仍 false、album/pages 遵守关闭矩阵（详情未打开 → 清理）、无关闭后的错误 activity/save |
| R3 | unmount/dispose 发生在 A activity/save pending 期间；晚到后无会话写入/activity/save（saveData 仅一次、activityAdd 0、handler STALE） |
| R4 | preview handoff 中存在两个相同 id、不同 resourceType 的 items；只更新 `manga:x1` 完全匹配者；game:x1 的 visitedSessions 保持不变；保存载荷中 game 项保持未更新 |
| R5 | lease 正反例：当前 generation + 当前身份可提交；旧 generation、错误身份、close 后、dispose 后均拒绝提交（isLeaseCurrent + openViewer 门禁） |

原有 34 例全部保留且行为覆盖不降低：仅将结构化结果断言由 `toEqual` 调整为 `toMatchObject`（适配新增 lease 字段），测试 2 按 PLAN-031 门禁语义更新（openViewer(true) 无 lease 被拒绝、携带当前 lease 打开）。A/B 页面加载晚到、close/dispose 页面 Promise 晚到、同资源重开、preview 快照、单图/目录/CBZ、EMPTY_DIR/EMPTY_ARCHIVE/LOAD_FAILED、resolvedPath 只读、关闭矩阵、所有权门禁、类型逃逸自扫描均保持。

## 5. 验证统计（本轮实际结果）

- 静态扫描：真实 ripgrep 对 `useComicViewerSession.ts` 与 `comic-viewer-session.spec.ts` 五类模式（as unknown as / as any / : any / @ts-ignore / @ts-nocheck）全部零命中；修改文件中新增行无类型逃逸（GRV 新行为 `(album: unknown)`，ResourceActionHandlers 仅新增 lease 参数；既有 `any` 为历史代码，非本轮引入）。
- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 新漫画会话测试：**39/39**（原 34 + 新增 R1~R5）。
- 详情预览边界 `round22c9-preview-request-boundary.spec.ts`：25/25（useResourceViewers 零改动）。
- C8 详情状态 `round22c8-detail-panel-state.spec.ts`：31/31。
- 定向回归（ResourceActionHandlers/StorageBinding/activity/深链/详情相关 17 文件）：**17 files / 321 passed / 0 failed**。
- 标准全量 `npm run test:run -- --silent=passed-only`（原始结果如实保留）：第 1 次 264 files / 5063 passed / 4 skipped / 2 failed（仅既有 PERF-03 8682ms / PERF-12 13082ms 计时抖动）；第 2 次 264 files / 5064 passed / 4 skipped / 1 failed（仅 PERF-12 分层抖动）；非 perf 文件 263/264 全绿；隔离复跑 recommendation-performance.spec.ts 14/14。
- `npm run build`：exit 0，902 modules，built in 7.86s。
- `git diff --check`：exit 0，0 个 flagged 文件（修复轮期间曾命中 ResourceActionHandlers.ts:103 既有缩进行尾随空格，已在该行清除）。
- 本轮无 JavaScript 修改（仅 .ts/.vue/.md），`node --check` 不适用。

## 6. Git、数据库、Backups、pet-data 与桌宠安全结果

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，门禁前后一致（测试只用 typed mock/内存，不访问真实 SaveData）。
- 应用根 `Backups/`：670 个文件、65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC `2026-08-17T12:23:15.1894422Z`）不变。
- 所有已知位置 `pet-data.json` 均不存在；桌宠冻结区零改动（mtime 停留 2026-08-10～08-14）；无本轮 tmp/bak/orig/rej 产物。
- 未安装依赖、未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash、未删除或改写既有 670 个备份。

## 7. CURRENT-STATE 同步

`deepseek-tasks/CURRENT-STATE.md` 已登记：明确 ACCEPT-031 曾不通过（含 PLAN-030 末尾错混记录的清除说明——Codex 已清除，本轮未重新加入）；登记两个生产缺陷的根因与修复；新增测试组成（R1~R5，34→39）；状态写“等待 Codex 独立复验”，不自行宣称通过；不得进入第 23 阶段。

## 8. 明确声明

- 本报告不自行宣称修复已通过；等待 Codex 独立复验。
- `useResourceViewers.ts` 详情预览架构零改动；`ComicViewer.vue` 零改动；其他 handler 行为保持（仅漫画/单图 openAlbumHandler 与最小 context 类型契约调整）。
- StorageBinding、resolvedPath 只读、canonicalPath 不回写、pendingAction 一次执行守卫保持；单图/目录/CBZ 与 archive URL 行为不变。
- 未进入推荐、媒体组、其他阅读器/播放器、UI、主题、布局、IPC、数据库、路由、依赖、配置、桌宠；未进入第 23 阶段。
- 无 any / as any / as unknown as / unknown as X / @ts-ignore / @ts-nocheck / 虚假 interface；未修改 tsconfig；未用宽泛 Record 掩盖生产结构。
