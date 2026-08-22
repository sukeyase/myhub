# 第22阶段｜详情预览异步隔离与过期结果防护 实施报告

- 日期：2026-08-18
- 审计编号：PLAN-028（历史追踪：Round 22C9；按用户决定，任务主标题使用语义化标题，不再以流水编号为题）
- 结论性质：本报告不自行宣称已通过；等待 Codex 独立验收。
- 后续修正：ACCEPT-029 验收不通过后，本报告已按验收结论修正（PLAN-029 修复轮见 `results/22-detail-preview-acceptance-gates-fix-report.md`）：测试双重类型断言、scoped diff check 声明与测试数量记录按事实修正。
- 基线：Round 22C8 已通过 ACCEPT-028（Fix1 关闭 U+0008 假阴性）；tsc exit 0 / 0 diagnostics；最近可信全量 262 files / 5001 passed / 4 skipped / 0 failed；Build 900 modules；应用根 Backups/ 670 个文件。

## 1. 本轮实际修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/composables/useResourceViewers.ts` | 新建 | 详情预览请求边界唯一 loader（见 §2/§3/§4） |
| `src/components/GenericResourceView.vue` | 修改 | 薄适配：创建 loader、注入 C8 controller 的 selectedItem/isOpen 与 Electron API/设置/分页/截图路径/folderVideos 回调；删除旧详情预览 watcher；onBeforeUnmount 增 previewLoader.dispose()；返回 previewLoading/previewError |
| `src/tests/round22c9-preview-request-boundary.spec.ts` | 新建 | 23 例：15 个 loader 单元测试（1～12、13a、13b、13c）+ 3 个真实 GRV 集成测试（B1/B2/B3）+ 5 个源码所有权门禁（14a～14e），覆盖任务要求 1~14 |
| `deepseek-tasks/results/22-round22c9-report.md` | 新建 | 本文件 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 登记 PLAN-028（§1/§4/§6/§7/§8） |

未修改：MASTER-PLAN（阶段结构未变）、useDetailPanelState、useResourceCRUD、createResourcePage、useImagePages（接口未变，仍由 GRV 实例化并经 loader 注入回调驱动）、useImageCache、useVideoFolder、DetailPanel.vue、ResourceActionHandlers.ts、推荐、媒体组、查看器/播放器、App.vue、数据库、依赖、配置、路由、桌宠冻结区。未新增任何依赖，未运行 npm install/npm ci。

## 2. 新 loader 的所有权与接口

### 2.1 所有权（本 composable 内收敛）

- 详情预览异步加载的全部真实分支：Image/Manga 自身图片目录、CBZ/ZIP archive 图片列表、游戏截图目录、Anime folderVideos、图片预览设置加载。
- `detailPages` 提交：唯一写入方（ref 本体由 GRV 创建并注入，与 C6 items 同一模式）。
- pending/loading/error 收敛：`isLoading` / `error` refs。
- pagesCount / folderVideos / videoCount 资源字段回写（统一身份门禁）。
- 请求 generation、disposed 状态、当前请求资源身份。

### 2.2 接口（ResourceViewerDeps 注入 + ResourceViewerController 返回）

``ts
export interface ResourceViewerDeps {
  selectedItem: Ref<unknown | null>          // C8 controller（只读消费）
  isOpen: Ref<boolean>                        // C8 controller（只读消费）
  resourceType: () => string                  // 页面资源类型（Anime 判定）
  items: Ref<unknown[]>                       // 同身份实例回写查找
  detailPages: Ref<string[]>                  // 唯一提交目标
  electronApi?: PreviewElectronApi            // listImageFiles / listImageFilesInArchive? / listFiles?
  isElectronEnvironment: () => boolean
  loadImageSettings: () => Promise<void>      // useImagePages
  resetPagination: () => void                 // useImagePages
  updateTotalPages: () => void                // useImagePages
  getGameScreenshotFolderPath: (gameId, gameName, isElectronEnvironment) => Promise<string>
  getFolderVideos: (folder: VideoFolder) => Promise<FolderVideo[]>   // useVideoFolder
}

export interface ResourceViewerController {
  detailPages: Ref<string[]>   // 同一 ref
  isLoading: Ref<boolean>
  error: Ref<string | null>
  dispose: () => void          // 作废 pending + 停止 watcher
}
``

GRV 只做薄适配：创建 loader（注入 C8 controller 的 selectedItem/isOpen 与既有 Electron API、设置读取、分页、截图路径、folderVideos 回调）；模板继续消费只读的 detailPages 与分页结果（useImagePages 仍由 GRV 创建，loader 经注入回调驱动其设置/分页）；useImageCache 仍接收同一 detailPages ref。旧 GRV 详情预览 watcher（`watch(() => [resourcePage.showDetailDialog.value, resourcePage.selectedItem.value], ...)`）已整体删除。

## 3. generation / identity / dispose 状态机

| 状态 | 位置 | 语义 |
|---|---|---|
| `generation` | loader 闭包 let | 每次开始新详情预览请求 ++generation；close 分支 generation += 1 作废全部 pending；dispose 再递增 |
| `currentRequestIdentity` | loader 闭包 let | 请求发起时捕获的权威身份键；close/dispose 后置 null |
| `disposed` | loader 闭包 let | dispose 置 true；此后 watch 回调直接返回，晚到结果一律丢弃 |
| `isLoading` / `error` | ref | 请求开始 true / null；仅当前有效请求结束或失败才结算；close/dispose 归零 |

提交门禁 `isCurrentRequest(gen)`（需求 2 的四重验证，全部通过才允许任何提交/回写）：

1. !disposed；
2. gen === generation（仍是当前 generation）；
3. isOpen.value === true（详情仍打开）；
4. identityKey(selectedItem.value) === currentRequestIdentity（当前 selectedItem 的权威身份与请求资源一致）。

身份规则（需求 9）：使用项目现有权威资源身份，与 executeGuardedResourceAction.getResourceKey 同一规则——BaseResources.extractPrimitiveValue 提取 id 与 resourceType，键为 `${resourceType}:${id}`；id 缺失返回 null（不参与 items 身份匹配，避免错误命中）。不依赖对象引用，不发明与现有规则冲突的身份。

dispose（需求 5/10）：disposed=true; generation+=1; currentRequestIdentity=null; stopWatch(); isLoading=false; error=null; detailPages=[]。dispose 后晚到结果不产生任何 UI 或资源字段写入；重复 dispose 幂等。不要求底层 Electron Promise 真可取消（需求 10 明确允许逻辑失效）。

## 4. 每个加载分支的迁移位置

| 分支 | 旧位置（GRV watcher） | 新位置（useResourceViewers） | 保持的行为 |
|---|---|---|---|
| 1 Image/Manga 自身图片目录 | watcher 内 listImageFiles(resourcePath) | loadImagePreview 的 useSelfFolder 分支 | 先 detailPages=[] + resetPagination()；成功提交 files + updateTotalPages()；失败只 log |
| 2 CBZ/ZIP archive 图片列表 | watcher 内 listImageFilesInArchive + archive URL 映射 | loadImagePreview 的 useSelfFolder 分支 cbz/zip 分支 | `archive:///<path>#<entry>` URL 格式不变（encodeURIComponent）；空结果不提交 |
| 3 游戏截图目录 | watcher 内 getGameScreenshotFolderPath 后 listImageFiles | loadImagePreview 的 useScreenshotFolder 分支 | 多 await 链每个恢复后校验门禁（A 的路径晚到不再发起 A 的 listImageFiles） |
| 4 Anime folderVideos | watcher 内 videoFolderComposable.getFolderVideos | loadAnimeFolderVideos | 判定不变（页面类型 Anime + resourcePath + !folderVideos）；成功写 folderVideos/videoCount 到当前资源与 items 同身份实例；失败仅当前有效请求写 folderVideos=[] |
| 5 图片预览设置加载 | watcher 内 loadImageSettings | loadImagePreview 开头（嵌套 try/warn） | 失败仅 console.warn 回退；晚到设置不影响新资源预览（门禁） |
| 6 detailPages 提交及分页更新 | watcher 内 detailPages.value = files + updateTotalPages() | loadImagePreview 提交段（门禁后） | 仅当前有效请求提交；A 晚到不覆盖全局 detailPages |
| 7 pagesCount / folderVideos / videoCount 回写 | watcher 内直接写 selectedItem / items 实例 | writePagesCount / writeFolderVideos（统一身份门禁） | 仅当前有效请求成功回写当前资源及 items 同身份实例；旧 A 不写、不误写 B |

## 5. A/B、close、unmount、同资源重开测试证据

全部使用 deferred-Promise 精确控制 resolve/reject 顺序（直接执行真实 composable 或真实挂载 GRV，非字符串断言）：

| 需求 | 测试 | 证据 |
|---|---|---|
| 1 图片目录 A 慢 B 快只显示 B | A1 | B 先 resolve → detailPages=[b1,b2]；A 晚到 → 仍 [b1,b2]，A.pagesCount 保持 0 |
| 2 archive A 不串入 B | A2 | A 的 listImageFilesInArchive 晚到 → detailPages 仍 B 的目录文件，无 archive:// 条目 |
| 3 截图多 await 链切换资源旧结果失效 | A3 | A 的路径晚到后不再发起 A 的 listImageFiles（调用次数恰 1 次、只针对 B） |
| 4 Anime A 成功晚到不写过期字段 | A4 | A 晚到后 A.folderVideos/videoCount 保持 undefined（selectedItem 与 items 中 A 实例都未写） |
| 5 Anime A 失败晚到不写 folderVideos=[] | A5 | A 晚到失败后 A.folderVideos 保持 undefined，B 数据不受影响，error 保持 null |
| 6 当前有效 Anime 成功写当前资源及 items 同身份实例 | A6 | selectedItem（独立对象）与 items 中同身份实例均写入 folderVideos(3)/videoCount(3)；不同身份实例未写 |
| 7 图片 pagesCount 同身份回写 | A7 | selectedItem 与 items 中同身份实例 pagesCount=3；不同身份保持 0 |
| 8 close 后图片晚到无写入 | A8 | close 后 resolve → detailPages 保持 []，pagesCount 不变，error null |
| 9 close 后 Anime 晚到无字段回写 | A9 | close 后 resolve → folderVideos/videoCount 保持 undefined |
| 10 unmount/dispose 后晚到无写入 | A10 | dispose 后图片与 Anime 晚到均无 detailPages/字段写入，isLoading=false |
| 11 同资源重开旧 generation 不覆盖 | A11 | 重开新请求先提交 [new1,new2]；旧请求晚到 → 不覆盖 |
| 12 图片设置晚到不影响新资源预览 | A12 | A 的设置晚到 → 不发起 A 的 listImageFiles，B 预览不受影响 |
| 13 当前有效失败保持既有清理/提示；过期失败不清 B | A13a/b/c | 图片失败 → detailPages 保持 []、error=加载图片列表失败；Anime 失败 → folderVideos=[]；过期失败 → 不写 A、不清 B、error 保持 null |
| 13 C8 controller/右栏单向契约/activity 顺序无回归 | B3 + C8 31 例 | show 先开详情再记 activity；DetailPanel close 右栏保持打开且预览清空；toggle/ESC false 同时关右栏与详情 |
| 1/3/7 真实 Manga 自目录 A/B 串页 | B1（真实 GRV 挂载） | 点击 m1/m2 → listImageFiles 按路径排队；B 先提交 detailPages=[m2-*]；A 晚到不覆盖；items 中 m2.pagesCount=3、m1 保持 5 |
| 4/6/7 真实 Anime folderVideos 链 | B2（真实 GRV 挂载 + 真实 useVideoFolder） | 点击 a1 → 真实 getFolderVideos → listFiles 排队；resolve 2 个视频 → selectedItem.folderVideos 长度 2、videoCount 2；items 同身份实例同步 |
| 14 源码所有权门禁 | 14a~14e | GRV 无 detailPages.value =、无 selectedItem.folderVideos/videoCount/pagesCount 写入、无旧 watcher 模式、无 ++generation；loader 唯一拥有 generation/isCurrentRequest/identityKey/dispose/提交/回写；loader 无 C8 状态/右栏/activity/推荐/媒体组/阅读器/存储绑定越界；14d 当时只扫描 loader，测试文件自身的双重断言漏检，由 ACCEPT-029 发现并在 PLAN-029 修复轮关闭（新增 14f/14g 自扫描） |

## 6. 资源字段真实写入对象

- Anime 成功：writeFolderVideos 写入 selectedItem.folderVideos / selectedItem.videoCount，以及 items 中按权威身份（`${resourceType}:${id}`）匹配的同身份实例（若为同一对象引用则跳过重复写）。生产环境中 selectedItem 与 items 实例常为同一对象（引用身份保持），行为与旧代码一致；身份不同但同 key 时按需求 7 写两处。
- 图片成功：writePagesCount 按既有条件写入 selectedItem.pagesCount（ResourceField 对象写 .value；否则已定义时写普通值），并写入 items 中同身份实例。
- Anime 失败（仅当前有效请求）：selectedItem.folderVideos = []（既有行为；不写 items 实例）。
- 旧 A 晚到：四重门禁任一不满足即整体丢弃，不写 A 对象、不写 A 在 items 中的实例、不写 B。

## 7. 定向、全量、Build 原始统计

### 7.1 TypeScript

npx tsc --noEmit --pretty false：exit 0，0 diagnostics（多次运行一致）。

### 7.2 新增与定向测试（本实施轮）

- 新测试 round22c9-preview-request-boundary.spec.ts：1 file / 23 passed / 0 failed（15 个 loader 单元测试 1～12、13a、13b、13c + 3 个真实 GRV 集成测试 B1/B2/B3 + 5 个源码所有权门禁 14a～14e）。
- Round 22C8 详情状态测试 round22c8-detail-panel-state.spec.ts：1 file / 31 passed / 0 failed（未降低）。
- 定向回归（图片/漫画、游戏截图、Anime、详情、收藏深链、文件夹窗口、媒体组、ResourceActionHandlers 相关 15 文件）：15 files / 249 passed / 0 failed：
  round22c9、round22c8、round22c6-resource-collection、favorites-deep-link-router、favorites-detail-panel、round5b-fix5-folder-window-rec、media-group-grv-integration、search-resource-action-deep-link、search-authoritative-identity、folder-window-album-activity、round4c-open-with-default-guard、media-playback-entry-guard、recommendation-ui/recommendation-action-guard、round5a-cover-migration、round5b-screenshot-safety。

### 7.3 标准全量 npm run test:run -- --silent=passed-only（四次，原始结果如实保留）

| 次数 | 结果 | 失败详情 |
|---|---|---|
| 第 1 次 | 263 files / 5022 passed / 4 skipped / 2 failed，exit 1 | 仅既有 recommendation-performance PERF-03（8238ms vs 6000ms）与 PERF-12（12998ms）计时抖动 |
| 第 2 次 | 263 files / 5023 passed / 4 skipped / 1 failed，exit 1 | 仅 PERF-03（9007ms） |
| 第 3 次 | 263 files / 5023 passed / 4 skipped / 1 failed，exit 1 | 仅 PERF-12（14181ms） |
| 第 4 次 | 263 files / 5022 passed / 4 skipped / 2 failed，exit 1 | 仅 PERF-03（8134ms）与 PERF-12（13163ms） |
| 隔离复跑 | recommendation-performance.spec.ts 单独运行 14/14 passed | 低负载下全部通过 |

四次全量中所有非 perf 文件（262/263）全部通过，含新增 23 例、C8 31 例与全部定向回归；唯一失败均为既有推荐引擎性能预算在系统负载下的计时抖动，与 C8/C7 各轮记录的同一环境限制一致（Codex 验收机曾取得 0 failed）。263 = 既有 262 + 新增 1 个测试文件。

### 7.4 Build

npm run build：exit 0，901 modules transformed，built in 8.28s；仅既有 Vite/Sass/prism 警告。

### 7.5 静态门禁（按 ACCEPT-029 事实修正）

- 原实施轮 scoped diff check 声明有误：当时以仓库根目录执行 `git diff --check -- src/...` 路径缺少 green-resources-manager/ 前缀，实际匹配空集而 exit 0（空通过）。ACCEPT-029 发现 `GenericResourceView.vue:2187` 为只含空格的新增行，全树与正确路径 scoped 检查均 exit 2。
- 该尾随空格已由 PLAN-029 修复轮删除（仅删该空行空格）；修复后正确路径 scoped 与全树 `git diff --check` 均 exit 0（见修复报告 §4）。
- 全树 `git -c core.autocrlf=false diff --check` 会命中本工作树跨阶段未提交修改中 CRLF 行尾与 LF 索引不一致的既有文件（如 SaveManager.ts，mtime 2026-08-11），属行尾规范化提示而非本轮新增真实尾随空格；默认配置下全树检查仅命中 GRV:2187（已在修复轮关闭）。
- 本轮无 JavaScript 修改（仅 .ts/.vue/.md），node --check 不适用。

## 8. Git、数据库、Backups、pet-data 与桌宠安全结果

- HEAD：4643cb00e9717c13cdae53de51c5aa62c31c86a2（未变）。
- origin.pushurl=DISABLED；push.default=nothing。
- 真实 SaveData/database.db（green-resources-manager 应用目录下）：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D，446464 bytes，UTC mtime 2026-08-12T14:35:13.0684147Z，全部测试与 Build 前后一致（无真实 SaveData 写入；测试只用内存/typed mock）。
- 应用根 Backups/：门禁前后均为 670 个文件、65863680 bytes；最新文件仍为 backup-v4-to-v7-2026-08-17T20-23-15.db（UTC mtime 2026-08-17T12:23:15.1894422Z）；四次全量、定向、Build 均未向应用根 Backups/ 新增或改写文件。
- pet-data.json 不存在（SaveData/Settings/pet-data.json 未创建）。
- 桌宠冻结区零改动：shared/pet-layout.json、electron/window/pet-window.js、electron/preload/pet-preload.js、src/config/petActivity.ts、src/components/pet/**、src/composables/pet/** 的 mtime 均停留在 2026-08-10～2026-08-14，早于本轮（本轮文件 mtime 为 2026-08-17T18:08～18:16Z）。
- 无本轮 tmp/bak/orig/rej 调试产物（应用目录递归扫描 0 个）。
- 未安装依赖、未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash、未删除或改写既有 670 个备份。

## 9. CURRENT-STATE 同步

deepseek-tasks/CURRENT-STATE.md 已登记 PLAN-028（§1/§4/§6/§7/§8）：实施记录、23 例测试、定向/全量/Build 原始结果、安全门禁与下一步。PLAN-027 已用于“后续小阶段标题语义化”文档决策，本实施不使用该编号；本实施审计编号为 PLAN-028（历史追踪 Round 22C9）。

## 10. 明确声明

- 本报告不自行宣称已通过；等待 Codex 独立验收。ACCEPT-029 判定不通过后，唯一修复任务为“第22阶段｜详情预览验收门禁修复与文档一致性”（PLAN-029），已另行实施。
- 未进入查看器会话收口：未迁移 currentAlbum/pages/currentPageIndex、ComicViewer、PDF/TXT/EPUB/小说阅读器、播放器。
- 未进入第 23 阶段或任何其他禁止范围：未补接 RecommendationCard 的 select；未迁移推荐 hits/loading/timer/listener；未迁移媒体组对话框；未修改 ResourceActionHandlers 架构；未修改 App.vue；未修改 UI、主题、布局、IPC、数据库或 Electron 安全边界；未修改桌宠。
- C8 的 useDetailPanelState 仍是 selectedItem 与详情开关的唯一所有者；show/close/dispose、右栏单向契约与 activity 顺序未改变；showDetailModal 仍为只读 computed 适配；StorageBinding/resolvedPath/canonicalPath、失败提示与 pendingAction 一次执行守卫未降低。
- 原有预览成功路径、archive URL 格式、截图路径规则、Anime 数据结构与分页行为保持（useImagePages 接口未改，分页 refs 仍由 GRV 的 imagePagesComposable 提供并经 loader 注入回调驱动）。
- 测试未访问真实 SaveData、未向应用根 Backups 写入；deferred-Promise 均由测试精确控制 resolve/reject 顺序。原实施轮测试文件存在 13 处双重类型断言（ACCEPT-029 阻断一），且原报告“没有 unknown as X”与“scoped diff check exit 0”声明不实；两项均已在 PLAN-029 修复轮关闭。
