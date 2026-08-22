# 第22阶段｜漫画查看器会话状态收口 实施报告

- 日期：2026-08-18
- 审计编号：PLAN-030（历史设计对应：C7 设计报告 §6 的 Round 22C10 候选；按用户决定，任务主标题使用语义化标题）
- 结论性质：本报告不自行宣称已通过；等待 Codex 独立验收。
- 基线：详情预览异步隔离与过期结果防护已通过 ACCEPT-030；tsc exit 0 / 0 diagnostics；最近可信全量 263 files / 5026 passed / 4 skipped / 0 failed；Build 901 modules；应用根 Backups/ 670 个文件。

## 1. 本轮实际修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/composables/useComicViewerSession.ts` | 新建 | 漫画查看器会话唯一所有者（见 §2/§3/§4） |
| `src/components/GenericResourceView.vue` | 修改 | 薄适配：删除 4 个 viewer refs 定义、删除 loadAlbumPages 完整实现、close/page-change 委托、handleDetailPageClick 改显式 handoff、context 只注入会话方法、onBeforeUnmount 增 dispose、返回同一状态引用 |
| `src/tests/comic-viewer-session.spec.ts` | 新建 | 34 例（20 控制器单元 + 9 真实 GRV/handler 集成 + 5 源码所有权门禁），覆盖任务要求 1~35 |
| `deepseek-tasks/results/22-comic-viewer-session-report.md` | 新建 | 本文件 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 登记 PLAN-030（§1/§4/§6/§7/§8） |

未修改：`src/composables/useResourceViewers.ts`（详情预览 loader 零改动）、useDetailPanelState、useResourceCRUD、createResourcePage、`src/utils/ResourceActionHandlers.ts`（架构/handler 顺序未改，类型接口适配无需修改）、`src/components/ComicViewer.vue`（零改动）、App.vue、推荐、媒体组、其他阅读器/播放器、UI/主题/布局/IPC/数据库/路由/依赖/配置、桌宠冻结区、MASTER-PLAN。未新增依赖，未运行 npm install/npm ci。

## 2. 新会话控制器的唯一所有权与接口

### 2.1 唯一所有权（本 composable 内收敛）

- `currentAlbum`（shallowRef，保持 album 原始引用身份）、`pages`、`currentPageIndex`、`isOpen`（`showComicViewer` 同一 ref 别名）。
- 页面加载 generation、disposed 状态、当前会话资源身份（权威身份键 `${type}:${id}`，与 executeGuardedResourceAction.getResourceKey 同一规则）。
- `loadAlbumPages` 的成功、空结果、失败与过期（STALE）结果结算。
- `close` / `dispose` 生命周期；`openFromPreview` 显式 handoff；`changePage` 翻页委托。

### 2.2 接口（ComicViewerSessionDeps 注入 + ComicViewerSessionController 返回）

``ts
export interface ComicViewerSessionDeps {
  electronApi?: ComicViewerElectronApi            // listImageFiles / listImageFilesInArchive?
  isElectronEnvironment: () => boolean
  isDetailOpen: () => boolean                     // close 语义：详情打开保留 album/pages
  onViewActivity?: (album: unknown) => Promise<void> | void   // handoff 浏览回调（非致命）
}

export interface ComicViewerSessionController {
  currentAlbum: Ref<unknown | null>
  pages: Ref<string[]>
  currentPageIndex: Ref<number>
  isOpen: Ref<boolean>
  showComicViewer: Ref<boolean>                   // 同一 ref 别名
  setCurrentAlbum: (album: unknown) => void       // ResourceActionHandlers 兼容
  setCurrentPageIndex: (index: number) => void
  clearPages: () => void
  loadAlbumPages: (resolvedPath?: string) => Promise<{ ok: boolean; pageCount: number; code?: string }>
  openViewer: (show: boolean) => void
  close: () => void
  dispose: () => void
  openFromPreview: (input: { album: unknown; pages: readonly string[]; initialPageIndex: number }) => void
  changePage: (index: number) => void
}
``

GRV 只做薄适配：`currentAlbum/pages/currentPageIndex/showComicViewer` 返回同一 ref；`closeComicViewer`/`handleComicViewerPageChange` 返回会话的 `close`/`changePage`；`useImageCache` 的 `isComicViewer` 改收会话 `isOpen`（同一 ref）；模板与既有测试的 `vm.showComicViewer/vm.pages/vm.currentPageIndex/vm.currentAlbum` 语义不变。

## 3. ResourceActionHandlers 兼容映射与两条入口

### 3.1 兼容映射（ActionHandlerContext，未改 ResourceActionHandlers.ts）

| context 方法 | 会话方法 | 行为 |
|---|---|---|
| `setCurrentAlbum(album)` | `setCurrentAlbum` | 设置当前会话资源（dispose 后无副作用） |
| `setCurrentPageIndex(index)` | `setCurrentPageIndex` | 设置索引 |
| `clearPages()` | `clearPages` | 清空 pages |
| `loadAlbumPages(resolvedPath?)` | `loadAlbumPages` | 加载页面（结构化结果；stale 返回 STALE） |
| `showComicViewer(show)` | `openViewer` | 显示/隐藏查看器 |
| `updateViewInfo(album)` | GRV 注入保持 | 浏览 activity/save（handler 成功路径调用） |

handler 成功顺序保持：1 set album/index/clear → 2 load pages → 3 仅成功后 updateViewInfo → 4 show viewer → 5 返回 read activity；pendingAction 一次执行守卫不变。

### 3.2 两条入口

1. **direct handler 入口**（卡片/深链/动作）：openAlbum/openImage handler → context 方法 → 会话 setCurrentAlbum → loadAlbumPages（含 generation/identity 门禁）→ 成功才 updateViewInfo + showComicViewer。
2. **preview handoff 入口**（详情预览点击）：GRV `handleDetailPageClick` 只计算 `detailCurrentPageStartIndex + index`，并调用 `comicViewerSession.openFromPreview({ album, pages: detailPages.value, initialPageIndex })`；会话内部对 pages 做稳定快照后原子提交 album/pages/index/open，并经注入的 `onViewActivity` 回调保持浏览 activity/save（非致命失败不破坏会话）。

## 4. generation / identity / close / dispose 状态机

| 状态 | 语义 |
|---|---|
| `generation` | 每次 loadAlbumPages 递增；close/dispose/openFromPreview 也递增以作废 pending |
| `currentRequestIdentity` | loadAlbumPages 发起时捕获的权威身份键；close/dispose/handoff 置 null |
| `disposed` | dispose 置 true；此后一切方法/晚到结果无副作用 |
| 提交门禁 `isCurrentRequest(gen)` | 未 dispose + gen === generation + 当前 album 权威身份与请求一致（身份缺失退化为 generation 门禁） |

- 任何异步结果写入 `pages` 前必须通过门禁；过期请求返回 `{ ok:false, pageCount:0, code:'STALE' }`，不写 pages、不改 currentPageIndex、不打开查看器，handler 因 !ok 提前返回，从而不触发 updateViewInfo/activity/save。
- `close`：generation+=1、isOpen=false、currentPageIndex=0；`isDetailOpen()` 为真时保留 album/pages，为假时清空 album/pages；重复 close 幂等。
- `dispose`：disposed=true、generation+=1、isOpen=false、currentPageIndex=0、currentAlbum=null、pages=[]；重复 dispose 幂等。
- 不要求底层 Electron Promise 真正取消，只要求逻辑失效。

## 5. 行为保持证据

### 5.1 resolvedPath 只读使用与 canonicalPath 不变（要求 11/29）

- 单元测试 11：`loadAlbumPages('D:\resolved\dir')` → listImageFiles 只收到 `D:\resolved\dir`，`album.resourcePath` 保持 `D:\canonical\dir` 不变。
- GRV 集成测试 29：守卫返回 resolvedPath `D:\resolved\album`，listImageFiles 收到该路径；items 中 m1 的 canonical resourcePath `D:\canonical\album` 未被写回。

### 5.2 activity/save 执行次数

- 单元测试 20：openFromPreview 触发 onViewActivity 恰好 1 次；回调 reject 不破坏会话。
- 集成测试 21：单图成功 → activityAdd 恰 1 次（action=read）、m1.visitedSessions 长度 1、saveData 恰 1 次。
- 集成测试 23：失败/空列表 → 不显示查看器、activityAdd 0 次、无 visitedSessions 新增。
- 集成测试 24：A/B 并发，B 成功 → activityAdd 恰 1 次（resourceId=b1），a1.visitedSessions 保持空、b1.visitedSessions 长度 1。

### 5.3 关闭语义矩阵（要求 17/18/26/27）

| 场景 | isOpen | currentPageIndex | currentAlbum | pages | 右栏/详情 |
|---|---|---|---|---|---|
| 详情打开时 close（单元 17 / 集成 26） | false | 0 | 保留 | 保留 | 右栏与详情保持 |
| 非详情打开时 close（单元 18 / 集成 27） | false | 0 | null | [] | 不改变其他状态 |
| 重复 close / 重复 dispose（单元 16） | 幂等 | 幂等 | 幂等 | 幂等 | 不抛错 |

### 5.4 加载结果（要求 3~10）

| 场景 | 结果 | pages |
|---|---|---|
| 单图 jpg/png/.../heif | ok:true, pageCount:1 | [filePath] |
| 目录成功 | ok:true, pageCount:N | [files] |
| CBZ/ZIP 成功 | ok:true, pageCount:N | `archive:///<normalized>#<encoded>` 列表 |
| CBZ 空 | ok:false, code:EMPTY_ARCHIVE | [] |
| 目录空 | ok:false, code:EMPTY_DIR | [] |
| 加载失败/异常 | ok:false, code:LOAD_FAILED | [] |
| API 不可用 | ok:false, code:API_NOT_AVAILABLE | [] |
| 无 album | ok:false, code:NO_ALBUM | — |
| 无路径 | ok:false, code:NO_PATH | — |
| 过期请求 | ok:false, code:STALE | 不写 |

### 5.5 竞态结果（要求 12~15）

- 单元 12（A慢B快）：A 晚到返回 STALE，`pages` 仍为 B 的列表，currentPageIndex 不变，isOpen 不变。
- 单元 13（close 后晚到）：STALE，不重新填充 pages、不打开查看器。
- 单元 14（dispose 后晚到）：STALE，不写任何会话状态。
- 单元 15（同资源重开）：新 generation 先完成，旧请求晚到返回 STALE，不覆盖。
- 集成 24（A/B 并发 handler）：旧 handler 返回 STALE，不显示旧资源、不重复 activity。

### 5.6 GRV 移除的重复状态与加载实现

- 删除 `const currentAlbum = ref<any>(null)` / `const currentPageIndex = ref(0)` / `const pages = ref<string[]>([])` / `const showComicViewer = ref(false)`。
- 删除 context 中 `loadAlbumPages` 完整实现（单图/CBZ/目录/错误码分支）与 setCurrentAlbum/setCurrentPageIndex/clearPages/showComicViewer 的内联写入。
- 删除 `closeComicViewer` / `handleComicViewerPageChange` 的状态实现。
- `handleDetailPageClick` 改为只计算索引并调用 openFromPreview（activity/save 经注入回调保持）。
- GRV 无第二套 viewer generation、pages loader 或镜像 watcher（源码门禁 31/32/33 证实）。

## 6. 测试与验证统计（本轮实际结果）

### 6.1 类型逃逸扫描

- 真实 ripgrep（`@vscode/ripgrep-win32-x64/bin/rg.exe`）对 `useComicViewerSession.ts` 与 `comic-viewer-session.spec.ts` 五类模式（as unknown as / as any / : any / @ts-ignore / @ts-nocheck）全部零命中（退出码 1）。
- 测试 34 自扫描（动态拼接模式）对两文件同样零命中，人工违规样本命中、安全守卫样本不误命中。

### 6.2 TypeScript

`npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。

### 6.3 新测试与既有回归

- 新测试 `comic-viewer-session.spec.ts`：1 file / **34 passed** / 0 failed（20 控制器单元 + 9 真实 GRV/handler 集成 + 5 源码所有权门禁；异步竞态全部使用可控 deferred Promise）。
- 详情预览边界 `round22c9-preview-request-boundary.spec.ts`：25/25（useResourceViewers 零改动）。
- C8 详情状态 `round22c8-detail-panel-state.spec.ts`：31/31。
- 定向回归（ResourceActionHandlers/StorageBinding/图片漫画/封面/activity/深链/详情相关 17 文件）：**17 files / 316 passed / 0 failed**：comic-viewer-session、round22c9、round22c8、search-resource-action-deep-link、folder-window-album-activity、round4c-open-with-default-guard、round5a-cover-migration、round5a-cover-fallback、round5b-screenshot-safety、favorites-deep-link-router、favorites-detail-panel、round5b-fix5-folder-window-rec、media-group-grv-integration、search-authoritative-identity、media-playback-entry-guard、recommendation-ui/recommendation-action-guard、round22c6-resource-collection。

### 6.4 标准全量 `npm run test:run -- --silent=passed-only`（原始结果如实保留）

- 第 1 次：**264 files / 5058 passed / 4 skipped / 2 failed，exit 1**——仅既有 recommendation-performance PERF-03（8567ms）与 PERF-12（13081ms）计时抖动；非 perf 文件 263/264 全绿（264 = 263 + 新增 1 个测试文件；5058 = 5024 + 新增 34 例）。
- 第 2 次：264 files / 5059 passed / 4 skipped / 1 failed，exit 1——仅既有 PERF-12（13086ms）计时抖动；非 perf 文件 263/264 全绿。
- 结论：两次全量的唯一失败均为既有推荐引擎性能预算在系统负载下的计时抖动（与 C8/C9 各轮记录的同一环境限制一致），隔离复跑 recommendation-performance.spec.ts 14/14 通过。
- 隔离复跑 `recommendation-performance.spec.ts`：14/14 passed（低负载下通过，与既有各轮一致）。

### 6.5 Build

`npm run build`：exit 0，**902 modules** transformed（901 + 新会话 composable），built in 7.71s；仅既有 Vite/Sass/prism 警告。

### 6.6 静态门禁与 node --check

- `git diff --check`（全树）：exit 0，0 个 flagged 文件。
- 本轮无 JavaScript 修改（仅 .ts/.vue/.md），`node --check` 不适用。

## 7. Git、数据库、Backups、pet-data 与桌宠安全结果

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`（green-resources-manager 应用目录下）：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，全部测试与 Build 前后一致（无真实 SaveData 写入；测试只用内存/typed mock）。
- 应用根 `Backups/`：670 个文件、65863680 bytes；最新文件 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC mtime `2026-08-17T12:23:15.1894422Z`）——全量与定向测试后均不变。
- 所有已知位置（应用与仓库根、SaveData/Settings 与 SaveData 下）`pet-data.json` 均不存在。
- 桌宠冻结区零改动：shared/pet-layout.json、electron/window/pet-window.js、electron/preload/pet-preload.js、src/config/petActivity.ts、src/components/pet/**、src/composables/pet/** mtime 均停留 2026-08-10～2026-08-14，早于本轮。
- 无本轮 tmp/bak/orig/rej 调试产物（应用目录递归扫描 0 个）。
- 未安装依赖、未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash、未删除或改写既有 670 个备份。

## 8. CURRENT-STATE 同步

`deepseek-tasks/CURRENT-STATE.md` 已登记 PLAN-030（§1/§4/§6/§7/§8）：实施记录、34 例测试、定向/全量/Build 原始结果、安全门禁与下一步（详情预览与漫画查看器两大状态域均已完成收口；下一候选为第 23 阶段前的剩余状态域审计）。

## 9. 明确声明

- 本报告不自行宣称已通过；等待 Codex 独立验收。
- `useResourceViewers.ts` 生产行为零改动；详情预览与漫画查看器未合并为同一个大控制器；useDetailPanelState 仍是详情选择与开关唯一所有者；右栏单向契约不变。
- `ResourceActionHandlers.ts` 架构与 handler 顺序未修改（context 类型适配无需改动）；`ComicViewer.vue` 零改动；StorageBinding、resolvedPath/canonicalPath 不回写、失败提示与 pendingAction 一次执行守卫不降低；单图/目录/CBZ 加载与 archive URL 行为不变。
- 未进入推荐、媒体组、其他阅读器（PDF/TXT/EPUB/小说）或播放器（视频/音频）；未补接 RecommendationCard select；未修改 App.vue、UI、主题、布局、IPC、数据库、路由、依赖、配置或桌宠；未进入第 23 阶段。
- 测试未访问真实 SaveData、未向应用根 Backups 写入；deferred-Promise 均由测试精确控制 resolve/reject 顺序；无 any / as any / as unknown as / @ts-ignore / @ts-nocheck / 虚假 interface。
