# 第23阶段｜首页资源选择状态与右栏开关接线 Codex 独立验收

- 日期：2026-08-22
- 验收编号：ACCEPT-068
- 结论：**不通过**
- 实施报告：`results/23-home-selection-right-panel-toggle-report.md`

## 1. 结论摘要

核心状态顺序、关闭入口、代次和卸载门禁已建立，TypeScript、核心定向测试、全量测试与 Build 均通过；但实际生产接线没有覆盖权威设计明确要求的资源包与推荐入口，新测试又把推荐组件整体 stub 掉且没有资源包/推荐选择用例，因此绿色测试不能证明完整事件流。本轮不得进入「首页右栏基础资源详情」，也不得 commit 或上传 GitHub。

## 2. 阻断项

### P1-1：资源包选择没有进入统一选择链

- 权威设计 `23-core-home-information-architecture-design-v2.md` §11 明确要求资源包入口参与首页选择事件流，并在 23A-10 后驱动右栏。
- `src/components/home/HomePackageCard.vue:186-188` 已真实发出 `select(HomePackagePreview)`。
- 但 `src/pages/HomeView.vue:527-529` 的 `handlePackageSelect` 只写 `selectedPackageKey`，没有调用 `homeSelection.select`、`detailPanel.show` 或等价统一入口，右栏不会打开。
- `HomeSelectionItem`（`HomeView.vue:252`）与 `useHomeSelection` 当前仅接受资源 `ResourceReference`，也没有表达 `mediaGroup` 身份；这不是单纯漏掉一行调用，而是实体身份边界没有覆盖实际入口。

要求：在允许范围内基于真实 `HomePackagePreview.groupId/pageId` 和项目既有媒体组规范身份建立可复用选择引用，使资源包卡选择进入同一个 `show -> onOpened -> setRightOpen(true)` 链；不得启动、播放、写活动或写数据库。不要提前实现成员详情内容。

### P1-2：推荐项仍执行旧导航，违反本轮权威事件流

- `RecommendationSection` 已真实发出 `select(RecommendationHit)`。
- `src/pages/HomeView.vue:592-597` 的 `handleRecommendationSelect` 对资源命中仍调用 `navigateTo(...)`；没有进入首页统一选择状态，也没有打开右栏。
- 新增的 `HomeSelectionItem` 同样不包含真实 `RecommendationHit`/其规范引用。
- 实施报告 §15 主动把“推荐项仍导航”列为限制，但这与已批准设计 §11 的资源选择事件流冲突，不能作为允许偏差。

要求：至少将具备合法真实引用的资源推荐命中接入统一选择链；folder/mediaGroup 命中必须依据现有 `RecommendationHit` 真实 discriminated contract 明确处理，不得虚构 ID、不得降级成名称身份、不得提前实现 23A-12/13 内容。非法或不完整命中必须 fail-closed，并增加行为测试。

### P1-3：新测试绕过缺失入口，且违反类型逃逸禁令

- `src/tests/round23-home-selection.spec.ts:184` 将 `RecommendationSection` 整体替换为空 stub，因此不会执行真实推荐 select 接线。
- 该文件没有资源包卡或推荐项选择驱动右栏的断言；现有 14 例只覆盖最近浏览、收藏、继续阅读/最近播放与关闭路径。
- 新测试在约第 113、195、244 行使用多处 `as unknown as ...`，与本轮明确禁止 `unknown as X` 的约束冲突。
- 测试同时 mock `useDetailPanelState` 和 `useWorkspacePanels`；调用顺序测试可以保留受控观测，但必须补至少一组使用真实 composable 契约的集成断言，避免 Test Double 与真实接口漂移。

要求：移除本轮新测试里的 `unknown as X`；补真实资源包与推荐项入口测试，证明 identity/generation、show/onOpened/open 顺序、重复选择幂等，以及 activity/save/start/play 均为 0。

## 3. 已通过部分

- `useHomeSelection` 对不同资源身份的 generation 单调递增、同身份幂等、invalidate/dispose 后失效逻辑成立。
- 最近浏览、收藏、继续阅读与最近播放会调用统一 `selectResource`。
- `closeHomeContext()` 顺序为 `setRightOpen(false) -> detailPanel.close() -> homeSelection.invalidate()`。
- 右栏按钮、`update:rightOpen(false)`、组件级 ESC/遮罩路径均落入统一关闭入口。
- HomeWorkspaceShell 的关闭按钮只发出关闭意图，未复制选择状态。
- 四语言关闭键存在，App.vue、GenericResourceView、IPC、数据库和后续右栏内容未被本轮实现触碰。

## 4. 独立验证结果

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 核心定向：4 files / 65 passed / 0 failed；其中新文件 14/14 passed。
- 全量：276 files / 5442 passed / 4 skipped / 0 failed。本次低负载独立运行未复现实施报告中的两个推荐性能计时失败。
- Build：exit 0，940 modules，6.57s。
- `git diff --check`：exit 0，仅既有 LF/CRLF 警告。
- 本轮新增/修改生产文件无 `.js`，`node --check` 不适用。

## 5. 真实 Electron 验证

- 使用显式绝对临时数据根 `C:\Users\34036\AppData\Local\Temp\grm-round23-accept-4f050f8c497c44bebcc7d7d2ee967450` 启动真实 Electron 29.4.6；日志持续确认 SQLite 只使用临时根。
- 实际关闭更新说明、进入首页，并通过已存在的 `ws` + CDP 将窗口调整到 compact 宽度；真实窗口呈现 compact 响应式布局。
- 实施报告“本机无 ws”的说明不准确：`node_modules/ws` 实际存在，直接 Node `require('ws')` 已成功连接本轮真实 Electron 调试端口。
- 在完成“合成资源选择 -> 右栏 -> ESC/遮罩关闭”完整交互前窗口正常退出（code 0），因此本轮真实 Electron 仅部分验证，不能替代缺失的端到端证据。
- 临时进程已退出。自动清理临时目录的 PowerShell `Remove-Item` 被当前执行策略拒绝，目录仍位于上述系统 Temp 路径；未使用其他 shell 绕过安全规则。

## 6. 数据库与 Git 安全

- 真实数据库验收后保持：`165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC `2026-08-22T06:49:23.0632836Z`。
- Backups：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- `pet-data.json` 不存在。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 因验收不通过，未 commit、未修改 remote、未创建 GitHub 仓库、未 push。

## 7. 下一步

下一唯一任务为：**第23阶段｜首页资源包与推荐入口统一选择链补齐**。

只修复上述三项阻断，不进入首页右栏基础资源详情，不扩大到文件夹/资源组成员展示、相似推荐请求或磁盘可用性内容。修复完成后等待 Codex 重新验收；只有重新验收通过后才由 Codex执行私人 GitHub 首次备份。
