# 第 22 阶段 Round 22B — 行为保持型 TypeScript 修复与死代码收敛（实施报告）

实施日期：2026-08-16
任务编号：GRM-P22B-20260816-01
结论：**Round 22B 已实施，等待 Codex 独立验收；不得提前开始 Round 22C。**

---

## 1. 执行摘要

1. **TypeScript 清零达成**：npx tsc --noEmit --pretty false 最终 **退出码 0、0 diagnostics**（基线 35 条 → 批 1 删除死代码消除 25 条 → 批 2 修复 10 条）。
2. **删除 19 个确认不可达死文件**（删除前全仓库引用复扫确认零外部调用方，仅 useAudioPlayback 有 1 个测试引用已迁移）。
3. **音频守卫测试迁移**：media-playback-entry-guard.spec.ts 的 4 个依赖死 useAudioPlayback 的音频用例删除；8 项守卫契约已由真实生产入口 executeResourceFolderAction（generic-resource-folder-guard.spec.ts 10 例）+ storage-guard.spec.ts + round4c-open-with-default-guard.spec.ts 完整覆盖（见 §5 映射），安全覆盖不降低。
4. **批 2 新增 types/video.ts**（Video/VideoPathRef/VideoFolder/FolderVideo，按 VideoManager/FolderManager 真实运行时字段定义），修复 usePagination、useResourceFilter、NotificationService。
5. **Build 通过**；**tsc 0 错误**；真实 database.db 指纹、HEAD、push 安全配置全程未变；pet-data.json 未创建；桌宠冻结区零修改；无 .tmp/调试产物。
6. **全量测试**：254 files；仅 recommendation-performance 的 PERF-03/PERF-12 计时抖动（约 6100-6200ms vs 6000ms 预算）偶发失败——与历次验收报告一致的**既有环境计时抖动**，单独复跑 14/14 通过；本轮未引入任何新失败。

---

## 2. 基线核对（开始）

- npx tsc --noEmit --pretty false → 退出码 2，35 条诊断，22 个文件（与预期一致）。
- HEAD 4643cb00e9717c13cdae53de51c5aa62c31c86a2；origin.pushurl=DISABLED；push.default=nothing。
- database.db：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z。

---

## 3. 删除前引用扫描（19 文件逐标识，覆盖 src/electron/shared/configs/scripts/public/测试/动态 import/字符串路径/路由/注册表）

| 标识 | 结果 |
|---|---|
| useAudioDragDrop / useAudioFilter / useAudioManagement | 无引用 |
| useAudioPlayback | 仅 src/tests/media-playback-entry-guard.spec.ts（已迁移） |
| useGameDragAndDrop / useGameFilter / useGamePlayTime / useGameRunning（composable，非 useGameRunningStore） | 无引用 |
| useImageDragDrop / useImageFilter / useImageAlbum | 无引用 |
| useNovelFilter / useNovelManagement | 无引用 |
| useResourceDragDrop | 无引用 |
| useVideoDragDrop / useVideoFilter / useVideoManagement | 无引用 |
| AudioManager | 仅 useAudioManagement（本身死） |
| NovelManager | 仅 useNovelManagement（本身死） |

结论：**无任何新的真实调用方**；仅 useAudioPlayback 有 1 个测试引用（按 §4 迁移）。

### 3.1 删除清单（19 文件，全部 Remove-Item 成功，MISSING=0）

src/composables/audio/{useAudioDragDrop,useAudioFilter,useAudioManagement,useAudioPlayback}.ts、src/composables/game/{useGameDragAndDrop,useGameFilter,useGamePlayTime,useGameRunning}.ts、src/composables/image/{useImageDragDrop,useImageFilter,useImageAlbum}.ts、src/composables/novel/{useNovelFilter,useNovelManagement}.ts、src/composables/useResourceDragDrop.ts、src/composables/video/{useVideoDragDrop,useVideoFilter,useVideoManagement}.ts、src/utils/{AudioManager,NovelManager}.ts。

未删除（保护清单核对通过）：useVideoFolder.ts、useVideoPlayback.ts、VideoManager.ts、useResourceFilter.ts、createResourcePage.ts、GlobalAudioPlayer.vue、ResourceActionHandlers.ts、game-running.ts。

---

## 4. 音频守卫测试迁移

media-playback-entry-guard.spec.ts 原 11 例中 4 例直接 import 死 useAudioPlayback 的 openAudioFolder。真实生产音频"打开所在文件夹"入口是 src/utils/genericResourceFolderAction.ts 的 executeResourceFolderAction（经 executeGuardedResourceAction 守卫 → openFileFolder(resolvedPath)），已由 generic-resource-folder-guard.spec.ts（10 例）测试。

**处置：删除 4 个音频用例 + useAudioPlayback import + makeAudio + type Audio，保留 7 个视频用例（测试生产 useVideoPlayback），重编号 1-7。** 测试文件 11 → 7 例。

### 4.1 8 项守卫契约逐条覆盖映射

| 原音频用例契约 | 真实生产入口既有覆盖 |
|---|---|
| 1. 打开前经过 StorageBinding 守卫 | generic-resource-folder-guard Test 3（unavailable → 0 shell 调用）+ storage-guard.spec.ts audio entry |
| 2. shell 使用临时 resolvedPath | generic-resource-folder-guard Test 1（openFileFolder 用 resolvedPath）+ storage-guard.spec.ts |
| 3. canonicalPath/filePath 不被改写 | generic-resource-folder-guard Test 8 + round4c-open-with-default-guard.spec.ts |
| 4. shell success:false → 失败提示 | generic-resource-folder-guard Test 6/7 + storage-guard.spec.ts |
| 5. shell Promise reject → 失败提示 | generic-resource-folder-guard Test 4/5 + storage-guard.spec.ts |
| 6. storageBinding/id/name 传入守卫 | round4c-open-with-default-guard.spec.ts |
| 7. pendingAction 只执行一次 | generic-resource-folder-guard Test 1（calledTimes 1）+ storage-guard-coordinator-integration.spec.ts |
| 8. resolvedPath 不写回 | generic-resource-folder-guard Test 8 + round4c-open-with-default-guard.spec.ts |

结论：**无覆盖缺口，安全覆盖不降低**；4 个依赖死 composable 的重复用例已删除。

---

## 5. 批次 1 验证

- npx tsc --noEmit --pretty false → 剩余 **10 条**（useVideoFolder 1 + useVideoPlayback 1 + createResourcePage/usePagination 1 + useResourceFilter 3 + NotificationService 4），与预期一致。
- npm run test:run → 253/254 通过，1-2 条 recommendation-performance PERF 计时抖动（见 §8）。
- npm run build → 通过（5.86s）。
- git diff --check → 干净（仅既有 CRLF warning）。

---

## 6. 批次 2：修复剩余 10 条

### 6.1 新增 src/types/video.ts（最小类型，按真实运行时）

- Video：id/name/filePath 必填；storageBinding/fileExists 及 VideoManager 字段（description/tags/actors/series/director/genre/year/duration/thumbnail/watchProgress/watchCount/lastWatched/firstWatched/addedDate/rating/notes）可选。storageBinding 引用 StorageBinding | null。
- VideoPathRef：{ name, filePath, id?, storageBinding? }——GenericResourceView 文件夹视频播放载荷（playVideoInternal({name, filePath})）。
- VideoFolder：id/name/folderPath 必填；resourcePath/resourceType/description/series/tags/actors/voiceActors/productionTeam/thumbnail/visitedSessions/folderVideos 可选。
- FolderVideo：{ name, path, size, thumbnail, isGeneratingThumbnail }（useVideoFolder.getFolderVideos 扫描生成）。
- 无 any、无索引签名、无 ResourceField 臆造。

### 6.2 useVideoPlayback.ts

签名 video: Video | { name: string; filePath: string } → video: Video | VideoPathRef（并 import VideoPathRef）。行为不变（storageBinding/id 仍以 || null/|| '' 兜底）。

### 6.3 createResourcePage/usePagination

usePagination 的 PageConfigForPagination.defaultPageSize 改为可选（internal 已有 || 20 兜底）；未配置默认 20，显式值保持不变。

### 6.4 useResourceFilter/types/filter

- types/filter.ts 新增 ResolvedFilterConfig<T>（fieldAccessor 收窄为函数）。
- resolveFilterConfigs 返回 ResolvedFilterConfig<T>[]，内部统一把字符串 fieldAccessor 收窄为函数；filterType 分支与默认分支显式携带 resolvedFieldAccessor。
- defaultMatchFn 的 config 参数改为 ResolvedFilterConfig<T>。
- 不改变 Tag/分类/收藏/搜索筛选语义。

### 6.5 NotificationService

新增 NotificationOptions（silent/persistent/duration/position/animation/sound），success/error/warning/info 的 options 形参加 : NotificationOptions = {}。silent=true 不写消息中心；silent=false/缺省保持原行为。

---

## 7. 新增定向测试（3 文件，7 例）

- src/tests/notification-service-options.spec.ts（3 例：silent true/false/缺省）。
- src/tests/pagination-default-page-size.spec.ts（2 例：缺省回退 20 / 显式 50）。
- src/tests/resource-filter-accessor.spec.ts（2 例：字符串 fieldAccessor 收窄 + 函数 fieldAccessor）。

定向测试（6 文件 37 例，含迁移后 media-playback-entry-guard + favorites-filter + generic-resource-folder-guard）全部通过。

---

## 8. 全量测试结果（npm run test:run，非交互）

- 测试文件：254 files（基线 251 + 本轮新增 3 个定向测试文件）。
- 三次全量运行中，唯一失败均为 recommendation-performance.spec.ts 的 PERF-03 / PERF-12（10 万实体 < 6000ms 计时预算，实测 6144-6156ms），失败条数在 0-2 之间波动。
- 该测试**单独复跑 14/14 通过**（recommendation-performance.spec.ts 单文件）。
- 判断：这是**既有环境计时抖动**（与 Fix2/Fix3/ACCEPT-005/006/007 历次验收报告记录完全一致），**非本轮引入**；本轮删除死代码、迁移音频用例、新增类型与测试均未产生任何新失败。
- 所有定向测试（§7 的 6 文件 37 例）全部通过。

---

## 9. 最终验证（真实命令输出）

1. **删除前引用扫描**：§3（无新真实调用方）。
2. **批次 1 后 tsc**：10 条（§5）。
3. **相关定向测试**：37 passed / 0 failed（§7）。
4. **npm run test:run**：253/254 files 通过，仅 PERF 计时抖动（§8）。
5. **npm run build**：通过（5.87s，exit 0）。
6. **npx tsc --noEmit --pretty false**：**退出码 0，0 diagnostics**。
7. **git diff --check**：干净（仅既有 CRLF warning）。
8. **git rev-parse HEAD**：4643cb00e9717c13cdae53de51c5aa62c31c86a2。
9. **git config --get remote.origin.pushurl**：DISABLED。
10. **git config --get push.default**：nothing。
11. **database.db 前后**：SHA-256 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D / 446464 bytes / UTC 2026-08-12T14:35:13.0684147Z（前后一致）。
12. **测试未访问真实 SaveData**：全量测试日志仅见"使用临时数据根（真实 SaveData 不受影响）"与 :memory: 隔离，未打开真实数据库。
13. **pet-data.json**：不存在（未创建/修改）。
14. **桌宠冻结区零修改**：本轮 29 个文件变更（删除/修改/新增）均不含 pet 组件/composable/窗口/preload/config/测试；git status 中 pet 文件的 M/D 状态为第 1~21 阶段既有未提交修改。
15. **无 *.tmp / 调试产物**：项目内（排除 node_modules/dist/.git）无 *.tmp/*.log/*.bak。
16. **node --check**：无适用 JS 文件（本轮仅修改/新增 .ts 与 .vue，无 .js）。

---

## 10. 修改文件清单（29 文件）

**删除（19）**：见 §3.1。

**修改（6）**：
- src/tests/media-playback-entry-guard.spec.ts（11→7 例，移除 4 个死音频用例）
- src/composables/video/useVideoPlayback.ts（签名收窄）
- src/composables/usePagination.ts（defaultPageSize 可选）
- src/types/filter.ts（新增 ResolvedFilterConfig）
- src/composables/useResourceFilter.ts（resolveFilterConfigs 收窄 + defaultMatchFn 参数类型）
- src/utils/NotificationService.ts（NotificationOptions）

**新增（4）**：
- src/types/video.ts
- src/tests/notification-service-options.spec.ts
- src/tests/pagination-default-page-size.spec.ts
- src/tests/resource-filter-accessor.spec.ts

---

## 11. 结论

- TypeScript 退出码 0、0 错误，达成第 22 阶段 tsc 清零目标。
- 删除 19 个零调用方死文件，未删除任何仍有真实调用的生产代码。
- 音频守卫安全覆盖不降低（4 个依赖死代码的重复用例已删除，8 项契约由真实生产入口既有测试完整覆盖）。
- 真实生产入口行为保持（video 播放、分页、筛选、通知均保持既有语义）。
- database.db、HEAD、Git 安全配置不变；未触碰桌宠与 UI 阶段。
- 第 22 阶段**未标记完成**；下一轮待 Codex 独立验收，不得提前开始 Round 22C。

（报告结束。）

