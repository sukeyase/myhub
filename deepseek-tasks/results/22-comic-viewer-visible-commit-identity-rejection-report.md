# 第22阶段｜漫画查看器可见提交原子化与身份缺失拒绝 实施报告

- 日期：2026-08-18
- 审计编号：PLAN-032（ACCEPT-032 精确修复轮；不自行宣称已通过，等待 Codex 独立复验）
- 基线：PLAN-031 已实施但 ACCEPT-032 判定不通过：三个阻断——(1) GRV 在保存 pending 前已修改 A.visitedSessions 并发起 saveData，第二次 lease 校验只能阻止最终 open/activityAdd，无法撤销旧 A 的字段修改与保存请求；(2) resourceIdentityKey 在 resourceType 缺失时返回 `:id`，两个缺类型同 id 对象仍会互相匹配；(3) openAlbumHandler 把成功结果 lease 当作可选，无 lease 时跳过校验、回退无 lease open，仍返回成功 read。

## 1. 本轮实际修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/composables/useComicViewerSession.ts` | 修改 | resourceIdentityKey 身份缺失 fail-closed；ComicPagesResult 改为可辨识联合（ok:true 必带 lease）；新增 commitOpen(lease) 唯一可见提交点；isLeaseCurrent 缺身份一律失败 |
| `src/utils/ResourceActionHandlers.ts` | 修改 | 仅漫画/单图 openAlbumHandler 重写为“先可见提交、后持久化”；context 契约 loadAlbumPages 改收 ComicPagesResult、新增 commitComicOpen |
| `src/components/GenericResourceView.vue` | 修改 | context 注入 commitComicOpen（唯一可见提交点）；updateViewInfo 权威身份匹配保持 |
| `src/tests/comic-viewer-session.spec.ts` | 修改 | 原 39 例保留并按新提交语义修正 R1~R3、扩展 R5；新增 S1~S3 与 S2a/b/c 身份单元（39 → 45 例） |
| `src/tests/folder-window-album-activity.spec.ts` | 修改 | 成功 mock 改为真实形状 lease（`{ok:true, pageCount:N, lease}`）；context 补 commitComicOpen；类型化 harness（去掉 `context: any`） |
| `deepseek-tasks/results/22-comic-viewer-visible-commit-identity-rejection-report.md` | 新建 | 本文件 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 登记 PLAN-032（`1/`4/`6/`7/`8） |

未修改：useResourceViewers（详情预览架构零改动）、useDetailPanelState、useResourceCRUD、createResourcePage、ComicViewer.vue、App.vue、推荐、媒体组、其他阅读器/播放器、UI/主题/布局/IPC/数据库/路由/依赖/配置、桌宠冻结区、MASTER-PLAN。未新增依赖，未运行 npm install/npm ci。

## 2. 阻断一：建立唯一“可见提交点”（commitOpen 原子化）

### 2.1 旧流程为何无法撤销已发起的保存

PLAN-031 流程：loadAlbumPages 成功 → 校验 lease → GRV updateViewInfo 修改 A.visitedSessions 并调用 saveData → await 保存 → 再次校验 lease → openViewer(true, lease)。问题：updateViewInfo/saveData 是不可撤销的 activity/save 行为；B、close 或 dispose 若发生在保存 pending 期间，第二次校验只能阻止最终打开与外层 activityAdd，无法撤销 A 已经完成的字段修改与数据库保存请求。测试与报告因此无法证明“旧 A 没有错误 activity/save”。

### 2.2 新语义：可见提交先于一切不可撤销持久化

- `commitOpen(lease): boolean` 在同一同步调用中完成：
  1. 验证未 disposed；
  2. 验证 lease generation 仍当前；
  3. 验证完整权威身份（identity 非空，且与当前 album 权威身份一致）；
  4. 验证 pages 非空且当前 album 存在；
  5. 将查看器置为可见（isOpen=true）；
  6. 返回是否提交成功。
- openAlbumHandler 在 load 成功后先调用 `commitComicOpen(lease)`（GRV 注入 = session.commitOpen）。
- 可见提交失败（B 接管 / close / dispose / 身份缺失 / pages 为空）→ 立即返回 STALE：不修改 visitedSessions、不调用 saveData、不产生任何 activity。
- 可见提交成功：该资源已经真实显示；随后的一次 visitedSessions/save/activity 属于一次真实浏览。
- 保存 pending 期间即使打开 B、close 或 dispose：旧 handler 不再执行任何 open；不得覆盖或重开当前会话；该旧资源已在保存前真实显示，其一次 activity/save 合法；handler 不得把已完成的真实可见提交伪装成失败（保存晚到后仍返回 `{ok:true, action:'read'}`，不重开、不覆盖）。
- 不再使用“先启动保存，保存完成后才决定这次浏览是否有效”的结构；handler 中不存在第二个 open/提交点。

### 2.3 等价性证明

- 任何不可撤销的资源字段修改（visitedSessions）或数据库保存（saveData）都发生在 `commitOpen` 返回 true 之后；在它之前，唯一会修改 session 状态的是 setCurrentAlbum/setCurrentPageIndex/clearPages/loadAlbumPages（内存态，可被后续会话覆盖，且不构成持久化）。
- 提交失败路径上零持久化、零 activity：handler 在调用 updateViewInfo 之前返回。
- 因此满足“持久化真正开始前，可见提交已完成”的证明要求。未使用延时、全局锁、吞 activity、伪取消或删除保存行为；未只改测试规避问题。

## 3. 阻断二：身份缺失 fail-closed（resourceIdentityKey）

- `resourceIdentityKey(item)` 修复后：
  - id 为 undefined / null / 空字符串 / 纯空白 → 返回 null；
  - resourceType 为 undefined / null / 空字符串 / 纯空白 → 返回 null；
  - 只有 id 与 resourceType 都有效才返回 `${resourceType}:${id}`；
  - 缺失类型不再被规范化为空字符串后参与匹配；
  - 两个都缺 resourceType、但 id 相同的对象：key 均为 null，上层写入（GRV updateViewInfo / onViewActivity）对 null key 直接跳过，不得匹配；
  - 一个有类型、一个缺类型：key 分别为 `type:id` 与 null，不得匹配；
  - 覆盖 ResourceField.value（extractPrimitiveValue 递归）与普通字段结构；不依赖对象引用。
- useComicViewerSession（loadAlbumPages lease 身份 / commitOpen / isLeaseCurrent）、GRV direct handler 回写（updateViewInfo）、preview handoff（onViewActivity）继续复用同一 `resourceIdentityKey` 辅助函数。
- isLeaseCurrent 同步收紧：identity 为 null 一律失败，不再退化为 generation 门禁（与 R5 缺身份反例一致）。

## 4. 阻断三：成功结果缺 lease fail-closed

- `ComicPagesResult` 建模为可辨识联合：
  - `ComicPagesSuccess { ok: true; pageCount: number; lease: ComicViewerLease }`——lease 必填；
  - `ComicPagesFailure { ok: false; pageCount: 0; code: string; lease?: ComicViewerLease }`——明确 code，lease 按真实需要（NO_ALBUM/STALE 无）。
- openAlbumHandler：
  - load 结果 `ok:false` → 按 code 返回失败；
  - 成功但 `pageCount === 0` → READ_FAILED；
  - 成功但 lease 缺失（运行时防御，判别联合在类型层已强制）→ `{ok:false, code:'INVALID_COMIC_LEASE'}`；
  - 不调用 updateViewInfo、不调用 show/commit、不产生 visitedSessions/saveData/外层 read activity；
  - 删除无 lease 的旧式成功回退（`context.showComicViewer(true)` 分支）。
- ResourceActionHandlers context 契约：`loadAlbumPages?: (resolvedPath?: string) => Promise<ComicPagesResult>`，新增 `commitComicOpen?: (lease: ComicViewerLease) => boolean`；漫画成功契约在类型层体现 lease 必填，不只依靠运行时约定。
- folder-window-album-activity 等既有成功 mock 已改为真实形状 lease（`{ok:true, pageCount:N, lease}`），不再为旧测试保留 fail-open。

## 5. 新增/修正测试的准确组成（comic-viewer-session.spec.ts，39 → 45 例）

| 测试 | 覆盖 |
|---|---|
| R1（修正）| commit-before-save：A 可见提交并显示后 save pending，B 接管并显示；A 保存晚到不得重开/覆盖 B；A、B 各有且仅一次合法 visitedSessions/save/activity；A handler 返回 `{ok:true, action:'read'}`（不伪装失败）；activityAdd 恰 2 次（a1、b1） |
| R2（修正）| close-after-commit：A 已可见提交并显示后 save pending，用户 close；A 保存晚到不得重新打开；A 的一次 activity/save 合法（close 前已真实显示）；查看器保持关闭；activityAdd 恰 1 次（m1） |
| R3（修正）| dispose-after-commit：A 已显示后 save pending，unmount/dispose；晚到不得写会话状态或重开；已开始的合法保存只完成一次（saveData 1 次、activityAdd 1 次） |
| R4（保留）| preview handoff 同 id 不同 resourceType 只更新完全权威身份匹配者（manga:x1 写入、game:x1 不写入） |
| R5（扩展）| lease 正反例：当前 generation + 完整身份可提交；旧 generation、错误身份、缺身份（identity:null）、close 后、dispose 后一律拒绝（isLeaseCurrent / commitOpen / openViewer 三入口） |
| S1（新增）| stale-before-commit：A load pending，B 接管并完成；A 晚到从未可见提交：A visitedSessions 不变、A saveData 0 次、A activityAdd 0 次、B 仅一次 |
| S2（新增）| 缺 resourceType：GRV 集成——两个同 id 缺类型对象经 direct handler 返回 STALE（零持久化）；preview handoff 打开查看器但不写入 visitedSessions（saveData/activity 均 0 次） |
| S2a/b/c（新增）| resourceIdentityKey 单元：id/type 缺失/空串/纯空白 → null；ResourceField 与普通字段结构覆盖；都有效才返回 `type:id`；缺类型对象不得互相匹配、有类型与缺类型不得匹配（不依赖引用） |
| S3（新增）| 成功结果缺 lease：真实 openAlbumHandler + 真实 useComicViewerSession（仅 loadAlbumPages 注入畸形结果）→ `{ok:false, code:'INVALID_COMIC_LEASE'}`；updateViewInfo/show/commit 全部 0 次；真实 session isOpen 保持 false |

原 39 例全部保留且行为覆盖不降低：R1~R3 按新提交语义修正（旧断言“A 晚到返回 STALE / activityAdd 仅 B”改为“A 已提交后返回成功且 A/B 各一次合法持久化”）；测试 2 的 openViewer(true) 无 lease 拒绝、A/B 页面加载晚到、close/dispose 页面 Promise 晚到、同资源重开、preview 快照、单图/目录/CBZ、EMPTY_DIR/EMPTY_ARCHIVE/LOAD_FAILED、resolvedPath 只读、关闭矩阵、所有权门禁、类型逃逸自扫描均保持。

## 6. 验证统计（本轮实际结果）

- 静态扫描：rg 对 5 个修改文件（会话/测试两个文件五类模式 + 其余文件 forbidden-literal 模式）零命中；`: any` 命中均为历史代码，非本轮新增行；测试自扫描门禁（测试 34）对会话与测试源码零命中。
- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 漫画会话测试：**45/45**（原 39 + S1/S2/S3 + S2a/b/c）。
- 详情预览边界 `round22c9-preview-request-boundary.spec.ts`：25/25（useResourceViewers 零改动）。
- C8 详情状态 `round22c8-detail-panel-state.spec.ts`：31/31。
- folder-window-album-activity：12/12（成功 mock 已带真实 lease）。
- 定向回归（ResourceActionHandlers/StorageBinding/activity/深链/详情相关 17 文件）：**17 files / 327 passed / 0 failed**。
- 标准全量 `npm run test:run -- --silent=passed-only`：**264 files / 5071 passed / 4 skipped / 0 failed，exit 0**（Duration 75.30s；无推荐引擎计时抖动，本轮无失败）。
- `npm run build`：exit 0，**902 modules transformed**（与上一轮一致，本轮未新增模块文件），built in 6.71s；仅既有 Vite/Sass/prism 警告。
- `git diff --check`（全树）：exit 0，0 个 flagged 文件（仅既有 LF/CRLF 提示）。
- 本轮无 JavaScript 修改（仅 .ts/.vue/.md），`node --check` 不适用。

## 7. Git、数据库、Backups、pet-data 与桌宠安全结果

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`（green-resources-manager 应用目录下）：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，门禁前后一致（测试只用 typed mock/内存，不访问真实 SaveData）。
- 应用根 `Backups/`：670 个文件、65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC `2026-08-17T12:23:15.1894422Z`）不变。
- 所有已知位置 `pet-data.json` 均不存在；桌宠冻结区零改动；无本轮 tmp/bak/orig/rej 产物。
- 未安装依赖、未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash、未删除或改写既有 670 个备份。

## 8. CURRENT-STATE 同步

`deepseek-tasks/CURRENT-STATE.md` 已登记 PLAN-032（`1/`4/`6/`7/`8）：明确 ACCEPT-031、ACCEPT-032 不通过历史保留；登记旧流程无法撤销已发起保存的根因、唯一可见提交点语义、提交前 stale（零持久化）与提交后切换/关闭（一次合法持久化、绝不重开）的区分、resourceIdentityKey 缺类型返回 null、成功缺 lease fail-closed、新增测试组成（45 例）与实际验证结果；状态写“等待 Codex 独立复验”，不自行宣称通过；不得进入第 23 阶段。

## 9. 明确声明

- 本报告不自行宣称修复已通过；等待 Codex 独立复验。
- `useResourceViewers.ts` 详情预览架构零改动；`ComicViewer.vue` 零改动；其他 handler 行为保持（仅漫画/单图 openAlbumHandler 与最小 context 类型契约调整）。
- StorageBinding、resolvedPath 只读、canonicalPath 不回写、pendingAction 一次执行守卫保持；单图/目录/CBZ 与 archive URL 行为不变。
- 未进入推荐、媒体组、其他阅读器/播放器、UI、主题、布局、IPC、数据库、路由、依赖、配置、桌宠；未进入第 23 阶段。
- 无 any / as any / as unknown as / unknown as X / @ts-ignore / @ts-nocheck / 虚假 interface；未修改 tsconfig；未用宽泛类型掩盖成功 lease 必填契约（判别联合反向强制 lease 必填）。
