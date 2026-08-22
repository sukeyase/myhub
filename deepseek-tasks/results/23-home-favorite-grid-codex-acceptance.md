# 第23阶段｜首页收藏资源陈列 Codex 独立验收

- 验收日期：2026-08-22
- 验收编号：ACCEPT-057
- 结论：**不通过。不得进入「第23阶段｜首页资源包预览与真实数据接线」。**
- 实施报告：`results/23-home-favorite-grid-report.md`

## 1. 阻断问题

### P1-1：收藏请求 pending 会被同身份广播重载提前解除，旧请求结果还能覆盖新资源实例状态

真实代码链如下：

1. `src/components/home/HomeResourceCard.vue:108-110` 的 `resetFavState()` 不仅同步收藏状态，还无条件执行 `pending.value = false`。
2. `HomeResourceCard.vue:114-117` 监听 `props.entry.resource`；`useFavorites` 收到 `isFavorite === true` 广播后会在 300ms 防抖后整体重载，`HomeFavoriteGrid` 会为同一身份构造新的 `entry/resource` 实例，因此在原收藏请求仍未 settle 时可以触发该 watcher。
3. watcher 会提前重新启用收藏按钮，用户可再次点击；这违反“pending 期间避免同一操作被重复触发”的本轮硬契约。
4. 原请求之后在 `HomeResourceCard.vue:171-177` settle 时又无条件把旧 `outcome.isFavorite` 写入本地 `favState`，还可能覆盖重载得到的新资源实例所代表的较新已提交状态。

现有第 11 条测试只验证 deferred 请求期间不改变 props 的普通路径，没有覆盖“请求 pending → 同身份广播 true → 防抖重载替换 resource 实例 → 再次点击/旧响应晚到”的真实组合竞态，因此测试绿不能关闭此问题。

修复必须满足：

- 资源实例刷新只同步权威收藏显示，不能清除仍在途请求的 pending。
- pending 必须持续到对应请求真正 settle。
- 请求开始时捕获身份/资源版本；请求晚到时不得把旧结果写到已经被新实例替换的卡片状态。
- 若请求期间资源实例被替换，settle 后应以当前资源实例的已提交状态为准，不得用旧 outcome 覆盖。
- 增加 deferred 回归，证明重载期间按钮仍 disabled/aria-busy、第二次点击不增加调用次数、旧响应不覆盖新实例状态。

### P1-2：实施遗留未声明的调试输出文件

项目根存在未跟踪文件：

`C:\Users\34036\Desktop\codex\GreenResourcesManager\diffcheck.txt`

其创建与最后修改时间均为 `2026-08-21T15:16:05Z`，与本轮生产文件最后修改窗口一致；内容是把 `git diff --check` 输出重定向到文件后的 PowerShell 诊断。实施报告却声明“无新增 tmp/bak/orig/rej”，且未把该文件列入交付物。

修复时只能删除这个已核实的精确文件，禁止使用 `git clean`、通配符或递归删除，禁止影响工作树其他既有未跟踪文件。

## 2. 已通过项目

- 实际范围：新增 `HomeFavoriteGrid.vue`、`HomeResourceCard.vue`、收藏网格 spec；`HomeView.vue` 与四语言 `home.json` 接线符合本轮主体白名单。`useFavorites.ts`、`favoriteService.ts`、`FavoritesView.vue`、旧卡片、IPC、数据库与桌宠未因本轮修改。
- 收藏数据链：使用 `useFavorites` 的 `load/subscribe/dispose`；false 广播按 canonical type + id 精确移除；true 广播沿用 300ms 防抖重载；重载失败保留列表。
- 卡片主体只选择；收藏与更多按钮阻止冒泡；收藏写入只经 `toggleFavorite`；类型胶囊只做客户端过滤。
- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 定向测试：1 file / 23 passed / 0 failed。
- 相关测试：9 files / 237 passed / 0 failed。
- 标准并行全量：273 files / 5333 passed / 4 skipped / 3 failed；失败仅为 `recommendation-performance.spec.ts` 的 PERF-02/03/12 严格计时预算。
- 性能文件隔离：1 file / 14 passed / 0 failed。
- 单 worker 全量：273 files / 5336 passed / 4 skipped / 0 failed。
- Build：exit 0，931 modules，9.03s。
- `git diff --check`：exit 0；仅既有 LF→CRLF warning。
- 本轮应用变更无 `.js` 文件，`node --check` 不适用。
- 真实 Electron smoke：PASS；真实窗口、数据库迁移、preload 235 APIs、页面加载与正常退出均通过；只使用 `grm-smoke-*` 临时数据根并已清理；之后恢复 Node ABI并重跑收藏网格 23/23 通过。

## 3. 安全复核

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- `origin.pushurl=DISABLED`
- `push.default=nothing`
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`；UTC `2026-08-17T12:23:15.1894422Z`
- `pet-data.json`：不存在
- 桌宠冻结区：本轮时间窗口零改动
- 未执行 commit、push、publish、PR、reset、checkout、restore、clean、stash 或依赖安装。

## 4. 下一步

下一任务只能是：**第23阶段｜首页收藏请求与跨窗口重载竞态修复**。

只修复 `HomeResourceCard.vue` 的 pending/资源实例替换/晚到结果竞态，补充 `round23-home-favorite-grid.spec.ts` 回归，删除精确调试产物 `diffcheck.txt`，更新 CURRENT-STATE 与修复报告。不得进入资源包预览，不得扩大到收藏服务、useFavorites、IPC、数据库、主题、右栏或桌宠。
