# 第23阶段｜首页继续阅读与最近播放入口 — 实施报告

- 日期：2026-08-21
- 阶段：第23阶段（Round 23A-06，PLAN-041-v2 §5.1.6 / §10 / 附录 B B-3、B-12）
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 前置：ACCEPT-053 已通过，“首页最近浏览横向陈列”完成，本阶段获准实施。

## 1. 实际修改文件

| 文件 | 操作 | 说明 |
|---|---|---|
| `src/composables/useHomeContinueEntries.ts` | 新增 | 继续阅读 + 最近播放双分区数据组合（独立状态、独立请求代次、卸载门禁） |
| `src/components/home/HomeContinueSection.vue` | 新增 | 两个分区的展示 + 加载/空/错误/重试入口 + select / retry-reading / retry-play / view-all-novels 事件 |
| `src/tests/round23-home-continue.spec.ts` | 新增 | 43 例定向行为测试（对应任务 1～34 全部覆盖） |
| `src/pages/HomeView.vue` | 修改 | 接入组合与组件、转发重试、处理“查看全部小说”既有路由、接收纯选择事件 |
| `src/locales/{zh-CN,zh-TW,en,ja}/home.json` | 修改 | 各 +14 键（51 键，四语言键树完全一致） |
| `src/tests/round23-home-recent-strip.spec.ts` | 最小适配 | 两个“挂载 HomeView”用例的 activityQuery 计数与 mock 队列适配（原因见 §9） |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 状态同步 |

未修改：`useHomeRecentEntries.ts`、`HomeRecentStrip.vue`、`App.vue`、`GenericResourceView.vue`、`RecentView.vue`、`ResourceActivityService.ts`、`resourceActivity.ts`、`global.d.ts`、`reading-state-repository.js`、`text-handlers.js`、两份 preload、主进程/IPC/数据库/迁移、收藏服务、资源包/分类实现、推荐引擎、主题、桌宠冻结区、`package.json`/锁文件/tsconfig/Vite 配置。

## 2. 继续阅读与最近播放的独立数据流

**继续阅读**（只面向小说）：

1. 每轮加载/重试恰调用一次 `window.electronAPI.sqliteGetPageData('novels')`，加载完整小说集合后在渲染层筛选有效进度。
2. **不**从最近活动结果或最近浏览条目筛选小说（两者是不同数据源）。
3. **不**调用任何 reading-state 写接口、不修改任何阅读状态、不访问真实 SaveData。
4. 字段读取复用 `BaseResources.extractPrimitiveValue`（兼容裸值与 `{value:...}` 两种 ResourceField 形状），未另造解包函数。

**最近播放**（只表示最近发生过 play 活动的资源）：

1. 数据来自 `activityQuery({ limit: HOME_RECENT_PLAY_ACTIVITY_LIMIT })`（默认 24），只传合法 `ActivityQueryFilter`，**不传虚构 action filter**。
2. 渲染层防御性校验活动行（字段形状 + action 命中既有四值集合）。
3. 只保留 `action === 'play'`；view/open/read 一律不进入。
4. 同一资源重复 play 只保留最新一项（activityQuery 已按 occurredAt DESC，首个即最新）。
5. 按去重 pageId 每页每轮恰一次 `sqliteGetPageData(pageId)` 水合，成功页按真实 id 建索引，按活动顺序还原。
6. 活动行 resourceType 经 `normalizeResourceType` 后的结果作为权威 canonicalType；水合 JSON 只提供名称/封面/格式等展示字段，缺失或冲突 resourceType 不得覆盖活动身份。
7. 活动指向已删除资源：该项不显示、计入 skipped、不伪造名称或资源对象；页面读取失败（API 缺失/抛错/ok:false/data 非数组）进入错误态且不计入删除 skipped、不冒充空状态。

## 3. 阅读进度合法性规则（qualifyProgress）

- `readProgress` 必须是有限 number：
  - `0 < n < 100` → percent（继续阅读）；
  - `n === 100` → 已读完，不进入继续阅读，也不计入非法计数；
  - `n < 0`、NaN、Infinity、>100、字符串、其他非数字 → 非法，丢弃并计入 `skippedInvalid`（不修正、不截断、不写库）；
  - 缺失或 === 0 时，**才允许**以 currentPage 兜底。
- `currentPage` 兜底：必须为有限整数且 `0 < n <= 100000000`（与 reading-state-repository.js 的 FIELD_LIMITS 同口径）；非整数/负数/0/超上限/字符串/NaN/Infinity 均不得作为有效进度。
- `readProgress` 非法时，currentPage **不得**绕过非法状态（只有缺失或 0 才触发兜底）。
- 可选真实 `currentChapter`：有限正整数且 ≤ 上限才显示，缺失/非法不伪造。

## 4. 排序与上限

- 三级稳定排序：① `visitedSessions` 末项有效时间降序（缺失/无有效时间视为最旧）；② `readProgress` 降序（仅 currentPage 有效项按 0 处理）；③ `id` 升序。
- 展示上限为命名常量：`HOME_CONTINUE_READING_DISPLAY_COUNT = 6`（继续阅读）、`HOME_RECENT_PLAY_DISPLAY_COUNT = 6`（最近播放），均有测试断言。
- 超出部分经“查看全部”进入既有小说资源页路由（`novels`，动态路由由 pageConfig.id 生成），不新增页面、不手写路由。

## 5. 最近播放为何不是续播

- 当前没有权威媒体播放位置（视频 `watchProgress` 是旧链路死字段；漫画/音频/EPUB/PDF 无持久化位置），真正的媒体续播位置属于第25阶段 Round 25C。
- 最近播放分区只显示：小封面 + 真实名称 + 类型·格式 + 相对时间；**不显示**进度条、百分比、已播时间点、剩余时间。
- i18n 键树与 UI 文案一律使用“最近播放”语义；四语言相关键与值均不含“继续播放/继续观看/续播/resume/continue playing”等续播文案（源码门禁 + 值扫描测试）。
- “继续阅读”是小说真实能力，使用 Continue reading / 続きから読む 等对应翻译，不受最近播放门禁影响（门禁只限定最近播放键范围）。

## 6. 水合失败、重试、请求代次与卸载处理

- 两个分区各自维护独立请求代次（generation）与 disposed 门禁；每次 await 后校验代次与 disposed；旧代次晚到结果零写入。
- 错误（API 缺失/抛错/ok:false/data 非数组）进入各自分区错误态，经 `AppStateBlock` 呈现；重试按钮真实重新发起请求（继续阅读重试 → 重新 `sqliteGetPageData('novels')`；最近播放重试 → 重新 `activityQuery` + 页面读取）。
- 卸载（`onScopeDispose`）后成功、失败、异常晚到均零写入（测试覆盖三种晚到）。
- 有效项为 0 时显示稳定空状态，不隐藏分区标题；一个分区失败不清空另一个分区的成功结果。
- 任一最近播放必需页面读取失败 → 最近播放错误态（不把失败伪装成删除 skipped 或空状态）；成功空页 / 读取失败 / stale-disposed 精确区分。

## 7. 点击行为零播放/零启动证据

- 继续阅读项点击只 `emit('select', entry)`；最近播放项点击只 `emit('select', entry)`。
- HomeView 只把 select 事件转换为选中描边（selectedReadingKey / selectedPlayKey），不导航、不启动、不播放、不保存、不写活动。
- 真实 Electron 抽样：点击最近播放项后 URL 不变、无新增页面目标（无视频窗口）、选中描边出现。
- 源码门禁：`HomeContinueSection.vue` 不出现 electronAPI / invoke( / ipcRenderer / router / navigateTo / activityAdd / sqliteSaveResource / sqliteSavePageResources / openVideoWindow / launchGame / openExternal / openFileFolder / updateNovelReadingState / GlobalAudioPlayer / resolveResourcePath / saveData。
- 行为断言：点击后 activityAdd / sqliteSaveResource / sqliteSavePageResources / openVideoWindow / launchGame / openExternal / openFileFolder / updateNovelReadingState 调用全部为 0。

## 8. 四语言文案检查

- 四语言 home.json 键树完全一致（51 键）；新增 14 键：continueReading / recentPlay / continueReadingLoading / recentPlayLoading / noContinueReading / noRecentPlay / continueReadingLoadFailed / recentPlayLoadFailed / retry / continueReadingPercent / continueReadingPage / continueReadingChapter / continueSectionLabel / continueReadingViewAll。
- “查看全部”复用既有 `viewAll` 键。
- 最近播放相关键（recentPlay / recentPlayLoading / noRecentPlay / recentPlayLoadFailed / retry）与值经测试扫描，不含 继续播放/继续观看/续播/resume/continue playing/Continue watching/进度/百分比/时间点/progress/percent。
- 继续阅读文案允许且使用了 Continue Reading / 続きから読む 等真实能力翻译。

## 9. 对既有最近浏览测试的最小适配

- HomeView 现在除最近浏览外还挂载“最近播放”分区，两者各自调用 `activityQuery`；因此 `round23-home-recent-strip.spec.ts` 中两个“挂载 HomeView”用例的 activityQuery 绝对调用次数与 mock 队列需要适配（首轮最近播放分区也消费一次查询，重试需要第三个队列值）。
- 适配只改动这两个用例的 mock 值与计数断言（1→2、2→3），并给“空态”断言限定到 `.recent-section` 作用域；最近浏览自身行为断言（错误态文案、重试真实重发、水合失败语义、选中描边、局部过滤）全部保持。该文件不在禁止触碰清单内，属新分区引入的必要最小适配；`useHomeRecentEntries.ts` 与 `HomeRecentStrip.vue` 零修改。

## 10. 真实 Electron 临时数据根验证（抽样）

- 方式：真实 Windows Electron（生产构建）＋ 独立临时数据根（GRM_TEMP_DATA_ROOT）＋ CDP，真实 IPC 链；**不设置 GRM_SMOKE_TEST**（冒烟模式会在页面加载后 800ms 自动退出，实测发现后已避免），仅用临时数据根重定向全部 SaveData，真实 SaveData 零接触。
- 构造数据（全部经真实 IPC）：小说 A（readProgress 42 + currentChapter 3 + visitedSessions）、小说 B（readProgress 0 + currentPage 12）、小说 C（readProgress 100 已读完）、视频 D；play 活动 2 条（视频 D、小说 A）。
- 结果：
  - 继续阅读渲染 2 项：`抽样继续阅读A`（“已读 42%” + “第 3 章”）、`抽样继续阅读B`（“第 12 页”）；已读完小说 C 不出现。
  - 最近播放渲染 2 项：`抽样继续阅读A`（图书 · TXT）、`抽样播放视频`（视频 · MP4），相对时间“刚刚”；分区文案无进度/百分比/续播词。
  - 点击最近播放项：URL 不变（#/ → #/）、无新增页面目标（未打开视频窗口）、选中描边出现。
  - 主进程输出错误特征扫描 0 条；CDP Runtime.exceptionThrown 0 条。
- 抽样完成后已清理临时数据根、抽样脚本与日志；better-sqlite3 已恢复 Node ABI；无 electron 进程残留。

## 11. TypeScript、定向、回归、全量与 Build（真实结果）

| 门禁 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 定向（round23-home-continue 43 + round23-home-recent-strip 55） | 2 files / **98 passed / 0 failed** |
| 相关回归（首页工作区/搜索/类型胶囊/活动契约/小说模型/阅读状态等 15 文件） | **289 passed / 0 failed** |
| 标准全量 `npm run test:run` | **272 files / 5304 passed / 4 skipped / 1 failed**——唯一失败为既有 recommendation-performance PERF-03 计时抖动（6064ms vs 6000ms 预算，低负载隔离复跑 **14/14 passed**，按 ACCEPT-034/035 判例不视为本批回归；本轮零触碰推荐引擎代码） |
| `npm run build` | exit 0（6.68s） |
| `git diff --check` | exit 0（仅既有换行警告） |
| node --check | 不适用（本批无 .js 修改，仅 .ts/.vue/.json/.md） |

## 12. Git、数据库与安全核对

**CURRENT-STATE.md 重建说明（如实登记）**：更新 CURRENT-STATE.md 时，编辑工具在一次大文件写回中受读取上限影响，意外截断了该文档的历史区间。为不丢失既有未提交内容，已从会话溢出文件中精确恢复 1-223 / 700-1050 / 1200-1481 三个区间的原文，并对缺失区间（第22阶段历史记录与部分调整日志）依据 `deepseek-tasks/results/` 下完整保留的验收/实施记录逐条重建（标题、日期、ACCEPT/PLAN 编号、结论、验证数字均以验收文件为准）。文档当前状态、新实施记录、风险、下一任务、阶段状态表与调整日志均已同步；重建的历史条目与原始排版存在差异，但事实可追溯。
- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`（前后一致；测试与抽样全部使用 mock/内存/临时数据根，零访问）。
- 应用根 `Backups/`：670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（不变）。
- `pet-data.json` 不存在（两处路径均 False）；桌宠冻结区零改动（关键文件 mtime 全部为 2026-08-14，早于本轮）。
- 无新增 tmp/bak/orig/rej/调试脚本/日志；抽样临时目录与脚本已清理；无 electron 进程残留。
- 未 commit/push/publish/PR；未 reset/checkout/restore/clean/stash；未安装依赖（仅执行既有 rebuild 脚本切换 better-sqlite3 ABI 并已恢复）；工作树既有未提交修改全部保留。

## 13. 明确声明

本轮**没有**提前实施：收藏资源/收藏陈列、资源包/资源组预览、主要分类入口、统一选中状态与右栏详情（右栏业务接线在 23A-10 之后）、相似推荐、缺盘徽标。也没有实现媒体续播位置（属第25阶段 Round 25C），没有修改任何 reading-state 写路径，没有把 resolvedPath 写回模型或数据库。

## 14. 下一轮边界

等待 Codex 独立验收；验收通过前不得开始 23A-07 或任何后续首页小阶段。验收通过后的下一小阶段为「第23阶段｜首页收藏资源陈列」（23A-07）。
