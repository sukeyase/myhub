# 漫画提交结果修复：受控复验与构建

2026-10-31，任务 `/root/open_with_combined_gate`。结果：**types、四份受控规格、Vite Build 和 UI emoji 检查通过；仓库 `git diff --check` 失败**。本报告不宣布整体验收或 GUI 通过。

## 准入与安全

- 已读 writer 的 stopWrites 回执 `comic-commit-outcome-fix-20261031-r1-01a16425`、报告/errors；四个改动叶及七个相关依赖，APP/N 共 11/11 逐字节一致。未改写或同步源码、测试、工具或共享文档。
- 新建 owned 根 `.grm-workspaces/terra-open-with-comic-commit-gate-20261031-01`。TEMP/TMP/TMPDIR 指向其 `temp`，GRM_TEMP_DATA_ROOT 指向 `data`；external IO、smoke 和 IPC diagnostic 均为 0。Node `os.tmpdir()` 实测与新 TEMP 一致。测试为合成资源与受控 API/存储；未打开真实 SaveData/Backups、运行 app/GUI/外部程序、安装或 native 重建。
- APP tracked dirty 数量前后均为 223，不能据计数断言整个工作树逐项不变。本轮按授权 Vite Build 更新 APP 的既有 `dist`，未运行 Git 写入或清理历史根。

## 类型与四份完整规格

- N 全局 `tsc --noEmit --pretty false`：14:18:41.345 至 14:18:57.068 +08:00，exit 0，stdout/stderr 为空。
- N Vitest portable 一次运行指定四份完整规格：14:19:05.427 至 14:19:12.714 +08:00，exit 0，**4 文件 78/78 通过，0 failed/pending**；JSON success=true，stderr 未报告 unhandled errors/rejections 或测试超时。
  - `comic-viewer-session.spec.ts` 45/45；`search-resource-action-deep-link.spec.ts` 15/15。
  - `resource-open-with-actions.spec.ts` 10/10；`resource-open-with-menu-owner.spec.ts` 8/8。
- 上次五项首红本次均到达后半并通过：漫画 R1 对 A/B 最终完整 payload（含 openWith）、串行 ACK、双方 activity/visited 的断言；R2/R3 可见提交后关闭/卸载、迟到保存完成、原 action 成功及一次 activity 的断言；S1 A 未提交迟到、B 可见与 A 零保存/activity 对照；网站 SRD-10 K ACK 前零保存/activity，ACK 后等待并检查各一次保存和 `open` activity。
- 新动作规格中网站晚 ACK 无计次、K 返回后 owner 变化不重置 viewer、旧 album load 晚到不提交、外部单图不污染内置 viewer、共享等待者不能伪成功均通过；菜单规格的同 ID 替换、旧 K 晚到、同资源两入口去重和 group 源页保存/activity 对照均通过。漫画 viewer 组件在受控测试中为 stub，不能据此宣称现实窗口/图片可见。
- 测试 stderr 有 91 条 Vue 组件未解析告警、102 条国际化缺键提示、一次 Vite CJS deprecated 提示及 mock 环境的默认设置提示；完整原文保留，未将其视作真实 UI 证据。

## 一次 APP 构建及静态检查

- 前置 types 与四规格均 exit 0、无 unhandled，按明确授权运行 `node node_modules/vite/bin/vite.js build`：14:19:57.869 至 14:20:05.831 +08:00，exit 0。APP 新 `dist/index.html` 的 UTC mtime 为 `2026-10-31T06:20:05.6298499Z`，引用 `dist/assets/main-CkEi81Aj.js`；新包另含 `GenericResourceView-QqADhEdu.js`、`ResourceActionHandlers-Dx7BgAZa.js`。这是 renderer Vite Build，不是 Windows 打包或真实 Electron 启动。
- Build stderr 保留 Vite Node CJS、Sass legacy JS API 与 Sass `@import` 弃用提示，以及 `PluginNavigationManager.ts` 静态/动态同时导入的 chunk 提示；进程 exit 0。
- `node scripts/check-ui-emoji.js`：14:20:16.683 至 14:20:18.145 +08:00，exit 0。
- APP Git 顶层执行 `git diff --check`：14:20:18.167 至 14:20:18.456 +08:00，**exit 2**。输出共 22 条格式诊断：`SearchView.vue` 11 条尾随空白、`FavoritesView.vue` 9 条尾随空白、`GenericResourceView.vue:4758` 1 条尾随空白、`frosted-chrome.scss:137` 1 条文件末尾空行；stderr 另有 8 条 LF→CRLF 工作区警告。此检查覆盖 Git 跟踪的当前完整 dirty diff，不覆盖未跟踪文件；不能仅凭本次输出判断每条修改的原始作者或引入时间。本任务未修、未忽略该红灯。

所有首次 stdout/stderr、JSON、退出码/时间及隔离核对保存在 `.grm-workspaces/terra-open-with-comic-commit-gate-20261031-01/evidence/`；前几轮首红均未覆盖。先前 12 旧规格的其余十个通过结果、M models/S/K/preload 等均为不同次证据，未重跑亦未合并冒称同次全绿。

整体集成、完整回归、真实 Electron/GUI、外部程序、冷启、视觉矩阵和 Windows 交付均 `NOT VERIFIED`。main 审核上述结果并处理 diff-check 边界；本任务不直接修代码或重跑。
