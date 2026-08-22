# 第23阶段｜最近播放完整跳过计数修复 Codex 独立验收

日期：2026-08-21  
验收编号：ACCEPT-056  
结论：**通过。ACCEPT-055 剩余生产阻断关闭，23A-06「首页继续阅读与最近播放入口」完成。允许进入「第23阶段｜首页收藏资源陈列」。**

## 1. 独立代码结论

- 最近播放对 `activityQuery({limit:24})` 返回的合法 play 活动完整去重，收集全部相关 pageId 后每页每轮恰水合一次。
- 水合循环完整遍历 `uniqueRows`，不再因成功条目达到 6 项而提前结束；已删除、缺 id、缺 name 等无法构建展示项的活动均计入完整 `skipped`。
- 成功条目先按活动顺序收集，循环结束后才执行 `.slice(0, HOME_RECENT_PLAY_DISPLAY_COUNT)`，所以展示仍最多 6 项，后续有效项不会挤掉更早条目。
- 前 6 条删除、第 7 条有效的补位行为继续通过；页面失败仍整体错误，未提交部分 entries/skipped；活动身份、重试、generation/dispose 和点击只选择契约没有倒退。
- CURRENT-STATE 保留了 Codex 对 §6 的局部事实修正，没有重新指向已完成的 23A-04，也未整文件重写。

## 2. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向：2 files / 106 passed / 0 failed（51 + 55）。
- 首页、搜索、活动、阅读与推荐相关回归：14 files / 338 passed / 0 failed。
- 标准全量：272 files / **5313 passed / 4 skipped / 0 failed**。实施报告记录的性能计时波动在本次独立全量中未形成失败。
- `npm run build`：exit 0，908 modules，5.89s。
- `git diff --check`：exit 0，仅既有 LF/CRLF 警告。
- 本批无 `.js` 源文件修改，`node --check` 不适用。

## 3. 安全核对

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，前后完全一致。
- `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`，不变。
- `pet-data.json` 两处均不存在；桌宠冻结区无本轮改动；无 tmp/orig/rej、Codex 临时测试或调试产物残留。
- 未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash；长期脏工作树保留。

## 4. 下一任务

下一任务：**第23阶段｜首页收藏资源陈列**。只实施 23A-07 的真实收藏资源网格、收藏切换与跨窗口同步；不得混入资源包、主要分类或右栏。
