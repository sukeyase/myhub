# 第23阶段｜首页资源选择状态与右栏开关接线（23A-10）实施报告

- 日期：2026-08-22
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 数据库基线：采用方案 A（用户已授权）。当前真实基线三项指纹（与 ACCEPT-067 一致）：
  - SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A`
  - 大小 `446464 bytes`
  - UTC mtime `2026-08-22T06:49:23.0632836Z`
  - 旧的 `93244A...63D` 仅保留为事故前历史参考，不再作为当前验收基线。

## 1. 本轮目标

在首页建立“当前选中实体”的唯一状态所有者（`HomeView` 经 `useDetailPanelState`），并把“选择资源→打开右栏→统一关闭”接线接通。右栏仍只呈现既有引导态，不实现真实详情内容。

## 2. 实际修改文件清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/composables/useHomeSelection.ts` | 新增 | 首页选中身份键 + 单调请求代次的唯一实现 |
| `src/pages/HomeView.vue` | 修改 | 接入唯一选中所有者与统一关闭入口 |
| `src/components/home/HomeWorkspaceShell.vue` | 修改 | 新增右栏关闭按钮（仅服务右栏关闭，不改 header 插槽） |
| `src/locales/zh-CN/home.json` | 修改 | +1 键 `workspaceRightClose` |
| `src/locales/zh-TW/home.json` | 修改 | +1 键 `workspaceRightClose` |
| `src/locales/ja/home.json` | 修改 | +1 键 `workspaceRightClose` |
| `src/locales/en/home.json` | 修改 | +1 键 `workspaceRightClose` |
| `src/tests/round23-home-selection.spec.ts` | 新增 | 定向测试（14 例） |
| `deepseek-tasks/results/23-home-selection-right-panel-toggle-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 仅增量追加当前阶段条目 |

## 3. 每个文件的具体修改

### 3.1 `src/composables/useHomeSelection.ts`（新增）

- 复用真实 `src/types/resourceReference.ts` 的 `ResourceReference`（`{ resourceId, resourceType, pageId }`），不编造新 interface。
- `buildHomeSelectionKey(reference)`：身份键 = resourceType + 英文冒号 + resourceId（规范身份 + id，例如 `games:g1`）。
- `useHomeSelection()`：
  - `select(reference)`：切换不同实体时 generation 单调递增并成为当前；同一实体幂等（不递增、changed=false）；dispose 后无副作用。
  - `isCurrent(reference, generation)`：身份与代次同时命中当前才为 true；dispose/空恒 false。
  - `invalidate()`：递增代次并清空当前身份（旧代次即刻失效，仍可重新选择）。
  - `dispose()`：置 disposed + 清空；之后 select 无副作用、isCurrent 恒 false。
  - `current: Ref<HomeSelectionEntry | null>`：当前身份快照。
- 本阶段不新增任何异步详情请求；本组合不写库、不记录活动、不启动/播放。

### 3.2 `src/pages/HomeView.vue`（修改）

- 新增 import：`useDetailPanelState`、`useHomeSelection`、`ResourceReference`、`HomeFavoriteEntry`。
- 新增 `type HomeSelectionItem`（真实导出的类型联合：`HomeRecentEntry | HomeFavoriteEntry | HomeContinueReadingEntry | HomeRecentPlayEntry`）。
- `setup()` 中新增：`const homeSelection = useHomeSelection()`；`const detailPanel = useDetailPanelState` 并传入 `{ onOpened: () => workspacePanels.setRightOpen(true) }`。
- `return` 增加 `workspacePanels`、`homeSelection`、`detailPanel`（移除原 `setWorkspaceRightOpen` 返回）。
- 模板：`@update:right-open="handleWorkspaceRightUpdate"`，新增 `@close="closeHomeContext"`。
- `methods` 新增 `selectResource(item)`、`closeHomeContext()`、`handleWorkspaceRightUpdate(open)`；并接入 `handleRecentSelect` / `handleFavoriteSelect` / `handleContinueSectionSelect`（均先记录描边键，再 `selectResource`）。
- 新增 `beforeUnmount()`：`homeSelection.dispose()` + `detailPanel.dispose()`。
- 未修改：推荐点击（仍导航）、分类导航（仍导航）、资源包卡选择（仍只设置包描边键，不打开右栏）。

### 3.3 `src/components/home/HomeWorkspaceShell.vue`（修改）

- `defineEmits` 新增 `close: []`。
- `#right` 模板的 `ResourceContextPanel` 增加 `#actions` 插槽，内含一个关闭按钮（`data-testid="home-workspace-right-close"`、`aria-label=$t('home.workspaceRightClose')`、`@click="emit('close')"`）。
- 新增最小 scoped 样式 `.home-workspace-shell__close`。
- 未修改主 header 插槽（`#header` 的 `AppPageHeader` 保持不变）；未修改 `AdaptiveWorkspaceShell` 现有契约。

### 3.4 四语言 `home.json`

各 +1 键 `workspaceRightClose`（zh-CN「关闭资源详情」、zh-TW「關閉資源詳情」、ja「リソース詳細を閉じる」、en「Close resource details」）。

## 4. 首页选择状态的唯一所有权说明

- 唯一所有者是 `HomeView` 经 `useDetailPanelState` 注入的 `detailPanel` 控制器（保存 `selectedItem`/`isOpen`）。
- 首页子组件（最近浏览/收藏/继续阅读/最近播放）只 `emit('select', item)`，不保存第二份 `selectedItem`。
- `HomeView` 内的 `selectedRecentKey`/`selectedFavoriteKey`/`selectedReadingKey`/`selectedPlayKey`/`selectedPackageKey` 是各分区描边高亮的展示键（位于唯一所有者 `HomeView` 内），不是第二份“选中详情”状态；右栏详情唯一真相只来自 `detailPanel`。
- `useHomeSelection` 只负责身份键与请求代次，不复制选中项。

## 5. show → onOpened → setRightOpen(true) 的证据

`selectResource(item)`：`homeSelection.select(reference)`（记录身份/代次）→ changed 为真才 `detailPanel.show(item)`；`useDetailPanelState.show` 内部先写 `selectedItem` 再置 `isOpen`，状态提交完成后触发 `onOpened`，`onOpened` 调用 `workspacePanels.setRightOpen(true)`。

测试（`round23-home-selection.spec.ts`）用受控 Test Double 记录调用顺序，断言：

    expect(seq.calls).toEqual(["show", "setRightOpen:true"])
    expect(w.find(".resource-context-panel").exists()).toBe(true)

即先 `show(item)`，再 `onOpened`→`setRightOpen(true)`，且右栏元素随后可见（不是只断言最终 rightOpen=true）。

## 6. 统一关闭顺序及所有关闭入口

**唯一关闭函数** `closeHomeContext()`，语义顺序固定：

1. `workspacePanels.setRightOpen(false)`
2. `useDetailPanelState.close()`（先关 isOpen 再清 selectedItem）
3. `homeSelection.invalidate()`（递增代次并清空当前身份，作废在途请求）

**所有关闭来源都调用同一 `closeHomeContext`**：

| 来源 | 路径 |
|---|---|
| 右栏内部关闭按钮 | `HomeWorkspaceShell emit('close')` → `HomeView @close="closeHomeContext"` |
| update:rightOpen(false) | AdaptiveWorkspaceShell/HomeWorkspaceShell emit update:rightOpen=false → `HomeView handleWorkspaceRightUpdate(false)` → `closeHomeContext` |
| ESC | AdaptiveWorkspaceShell 的 window keydown → closeOverlays() → emit update:rightOpen=false → `closeHomeContext` |
| tablet/compact 遮罩 | 遮罩按钮 @click=closeOverlays() → emit update:rightOpen=false → `closeHomeContext` |
| 右侧折叠按钮（桌面/闭合） | toggleRight() → emit update:rightOpen=false → `closeHomeContext` |

`handleWorkspaceRightUpdate(open)`：open 为 false → `closeHomeContext()`；open 为 true（手动显示右栏，无选中）→ `setRightOpen(true)`，不建立选择状态。

## 7. identity / generation / dispose 设计

- 身份键 = canonicalType + 冒号 + id（规范身份，如 games/manga/singleImage/video/novel/...）。
- `select(reference)`：不同实体 → generation += 1；同一实体幂等不递增。
- `isCurrent(reference, generation)`：身份与代次同时命中才为真。
- `invalidate()` / `dispose()`：递增代次并清空当前身份；dispose 后 select 无副作用、isCurrent 恒 false。
- 未来异步消费者（文件夹/资源组/可用性）在 await 后调用 `isCurrent(reference, generation)` 即可丢弃迟到结果。

## 8. A→B 迟到结果失效证据

`useHomeSelection` 真实实现单元测试（a=games:g1 gen1；b=games:g2 gen2）：

    expect(bOut.generation).toBeGreaterThan(aOut.generation)
    expect(sel.isCurrent(refA, aOut.generation)).toBe(false) // A 的迟到结果失效
    expect(sel.isCurrent(refB, bOut.generation)).toBe(true)  // B 当前有效
    expect(sel.isCurrent(refA, bOut.generation)).toBe(false) // 身份不同也不命中

证明 A 的迟到结果（持有旧 generation/identity）无法覆盖 B。

## 9. 重复选择幂等证据

    const first = sel.select(refA)
    const second = sel.select(refA)
    expect(second.changed).toBe(false)
    expect(second.generation).toBe(first.generation)

HomeView 集成：同一卡片连续点击两次，`seq.calls` 无第二次 `show`（toEqual([])），`current.generation === 1`；不重复递增代次、不重复打开。

## 10. activity / save / start / play 均为 0 的证据

    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()

- 选择过程 `activityAdd` 0 次、`sqliteSaveResource` 0 次。
- 选择只调用 `useDetailPanelState.show` 与 `useWorkspacePanels.setRightOpen(true)`；不调用任何启动/播放/打开 handler（源码无此接线）。
- 不写数据库（无 sqliteSaveResource / saveData 调用）、不弹通知（无 Notification 调用）。

## 11. Electron 临时数据目录与人工验证结果

- 使用 `scripts/electron-smoke.cjs`（其内部用 `fs.mkdtempSync(path.join(os.tmpdir(), 'grm-smoke-'))` 生成**显式绝对临时数据目录**）：
  - 临时数据根：`C:/Users/34036/AppData/Local/Temp/grm-smoke-QtcwbF`。
  - 日志明确打印：`[SQLite] 使用临时数据根（真实 SaveData 不受影响）` 与 `[data-root] 使用临时数据根: ...grm-smoke-QtcwbF（真实 SaveData 不受影响）`。
  - 迁移/备份均落在临时根内（`...grm-smoke-QtcwbF/SaveData/Backups/backup-v0-to-v7-...db`）。
- 结果（真实 `electron.exe`，生产模式加载 dist）：`app-ready`、`db-ready`、`window-created`、`page-loaded`、`preloadPresent=true`（235 键）全部通过；`[smoke] PASS`；应用正常退出（code 0）。
- 真实 `SaveData/database.db` 三项指纹前后不变：SHA `165FC924...` / `446464` bytes / mtime `2026-08-22T06:49:23.0632836Z`。
- 临时目录已清理（运行后 `grm-smoke-*` 数量 = 0）。

**已知缺口**：本轮未执行 ESC 与 tablet/compact 遮罩的**真实 CDP 交互**验证。原因：本机无 `ws`/`puppeteer`/`chrome-remote-interface` CDP 客户端，且本轮禁止 `npm install`，无法注入 WebSocket/CDP 客户端；本仓库也未保留可复用 CDP 脚本。该行为已由真实组件级测试覆盖：
- `src/tests/ui-framework/adaptive-workspace-shell.spec.ts`（真实组件）：tablet（宽 1000）下右栏为 overlay 且点击遮罩 emit update:rightOpen=false；compact（宽 700）下 ESC 同时关闭左右 overlay；desktop（宽 1280）下 ESC 不关闭。
- `src/tests/round23-home-selection.spec.ts`（HomeView 接线）：ESC 与遮罩都会触发同一 `closeHomeContext`（`seq.calls === ["setRightOpen:false","close"]`，且 current 清空）。
- 结论：隔离安全性已由 `electron-smoke` 真实验证（启动器使用显式绝对临时数据根、真实数据库指纹前后不变）；ESC 与遮罩的端到端 CDP 交互留给 Codex 按既有方法验证。

## 12. 所有测试、TypeScript、Build 的真实结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- `npx vitest run src/tests/round23-home-selection.spec.ts`：**14 passed / 0 failed / 0 skipped**。
- 相关首页/工作区/面板/壳层/详情状态回归（home-workspace-shell、ui-framework/adaptive-workspace-shell、round22c8-detail-panel-state、round23-home-recent-strip、round23-home-favorite-grid、round23-home-package-preview、round23-home-category-entries、round23-home-continue、round23-home-type-chips、round23-home-search-route、home-recommendations）：**11 files / 318 passed / 0 failed**。
- `npm run test:run -- --silent=passed-only`：**276 files / 5446 tests：5440 passed / 4 skipped / 2 failed**。2 个失败均为既有 `recommendation-performance` 的 PERF-03（10 万实体 7324ms > 6000ms）与 PERF-12（5 万 3295ms > 3000ms）本机计时预算抖动，与本轮（未触碰推荐引擎）无关，属既有已知模式（ACCEPT-034/035/060 判例）。
- `npm run build`：exit 0，`✓ built in 9.04s`。
- `git diff --check`：exit 0。
- `node --check`：**不适用**（本轮未修改任何纯 `.js` 文件；改动为 `.ts` composable、`.vue` 组件、`.json` 文案与 `.md` 文档）。

## 13. Git 与数据库安全核对

- `git rev-parse HEAD`：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `git config --get remote.origin.pushurl`：`DISABLED`。
- `git config --get push.default`：`nothing`。
- 未 commit / 未 push / 未 publish / 未创建 PR / 未修改 remote / 未解除 push 防护。
- 数据库前后三项指纹一致：SHA `165FC9...`、`446464` bytes、`2026-08-22T06:49:23.0632836Z`（运行前后均复核）。
- Backups：`670 files / 65863680 bytes`；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（mtime `2026-08-17T12:23:15.1894422Z`，未变）。
- `SaveData/pet-data.json`：**不存在**（Test-Path == False）。
- 桌宠冻结区（src/components/pet/**、src/composables/pet/**、shared/pet-layout.json、electron/window/pet-window.js、electron/preload/pet-preload.js、src/config/petActivity.ts、src/tests/**/pet*.spec.*）：**零修改**。
- 无新增 tmp/bak/orig/rej、调试脚本或覆盖率垃圾文件；临时 `grm-smoke-*`/`grm-round23-*` 目录数量 = 0，未遗留 Electron 临时数据目录。
- 测试只 mock `window.electronAPI` / 内存 router / i18n，零访问真实 `SaveData`；唯一 Electron 验证经 `--temp-data` 显式隔离，真实 `database.db` 前后指纹不变。

## 14. 范围外文件零修改证明

- 本次会话仅对以下路径执行 edit/write（白名单之内）：`useHomeSelection.ts`、`HomeView.vue`、`HomeWorkspaceShell.vue`、四语言 `home.json`、`round23-home-selection.spec.ts`、以及文档两份。
- 未修改：`src/App.vue`、`GenericResourceView.vue`、`useDetailPanelState.ts`、`useWorkspacePanels.ts`、`AdaptiveWorkspaceShell.vue` 现有契约、`DetailPanel.vue` 及旧详情架构、Electron main/preload/IPC、数据库/迁移/Repository、主题架构、桌宠文件、`package.json`/锁文件/`tsconfig`、以及阶段 23 后续任务生产代码。
- 未新增任何依赖。
- 工作树中存在大量**先前各轮未提交**的修改/未跟踪文件（本仓库此前未 commit），它们不属于本轮改动；本轮只在其上做增量改动。`git diff --name-status` 对 `HomeView.vue` 的 711+/419- 为累计未提交差异，不是本轮单独改动量；本轮新增的纯新文件为 `useHomeSelection.ts`（??）、`round23-home-selection.spec.ts`（??）。

## 15. 已知限制

1. 本轮不实现真实右栏详情内容（仅保留既有引导态）；`HomeWorkspaceShell` 的 `#right-content` 默认插槽仍为 `workspaceRightGuide` 引导态。
2. 资源包卡选择、推荐项点击、分类导航仍保留原语义（包选择只设置描边；推荐/分类仍导航），未接入右栏。
3. 真实 Electron 的 ESC / tablet/compact 遮罩 **CDP 交互**未执行（本机无 CDP 客户端且禁止 npm install）；已由真实组件级测试与 HomeView 接线测试覆盖，端到端留给 Codex。
4. `HomeView.vue` 中既有 `(this as any).recommendations.refresh()`（推荐反馈回调）为先前轮次既有代码，本轮未引入、未改动；本轮新增生产代码零 `any`/`@ts-ignore`/`@ts-nocheck`/`unknown as X`。

## 16. 明确说明未实现真实右栏详情内容

本轮仅为“首页资源选择状态与右栏开关接线”。右栏仍只显示既有引导态（`workspaceRightGuide`），未实现：真实资源详情、文件夹详情、资源组详情、相似推荐、磁盘可用性/缺盘提示、异步封面/元数据/详情加载、播放/启动/打开资源、活动历史写入、数据库写入。这些属于后续 `23A-11~14` 阶段。

## 17. 完成边界

- 本轮到此停止。未进入右栏真实详情、文件夹详情、资源组详情、相似推荐或磁盘可用性任务。
- 未 commit、未 push。等待 Codex 独立验收。
