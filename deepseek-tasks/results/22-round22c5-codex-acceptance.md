# Round 22C5 Codex 独立验收

- 日期：2026-08-17
- 验收编号：ACCEPT-021
- 结论：**通过；Round 22C5 完成。**

## 1. 独立代码结论

- `src/composables/useAppUsageTracking.ts` 成为 `SaveManager.startUsageTracking()` / `endUsageTracking()` 的唯一生产调用方。
- `src/App.vue` 已删除 `appUsageTimer`、`appSessionStartTime` 以及 `startAppUsageTracking` / `stopAppUsageTracking` 方法体，只保留 created 注入、主窗口 mounted 的 `start()` 和 beforeUnmount 的 `dispose()` 薄调用。
- folder-window 在启动使用时长跟踪之前返回，卸载时也在 dispose 之前返回，不会错误启动或结束主窗口会话。
- composable 对活跃期与 pending 期重复 start、重复 stop/dispose、pending start 后先卸载、start/end 异常及 dispose 后 start 实施了确定的幂等和容错语义；pending start 成功后会串联一次 end，失败时不会误调 end。
- 未引入真实 timer、用户通知、持久化格式或 IPC 变化。
- 新 composable 与新测试未发现 `any`、`as any`、`unknown as X`、`@ts-ignore`、`@ts-nocheck` 或宽泛索引签名；扫描命中只来自说明禁令的注释。
- 本轮没有修改 JavaScript，`node --check` 不适用。

## 2. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：6 files / 127 passed / 0 failed；其中 Round 22C5 新测试 18/18 通过。
- 标准全量 `npm run test:run -- --silent=passed-only`：260 files / 4945 passed / 4 skipped / 0 failed。
- `npm run build`：exit 0，898 modules transformed，5.32s；仅既有 Vite/Sass 警告。
- `git diff --check`：exit 0；只有既有 LF/CRLF 提示，无 whitespace error。

## 3. Git、数据库和隔离门禁

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，完全符合基线。
- 验收窗口内无真实 SaveData 写入；`pet-data.json` 不存在；无 `.tmp`、`.bak`、`.orig` 产物。
- 未执行依赖安装、commit、push、publish、PR、reset、checkout、restore、clean 或 stash。

## 4. 下一步边界

下一轮进入 Round 22C6，只从 `GenericResourceView.vue` 提取资源集合加载状态域的第一小片：普通页面/文件夹窗口数据读取、水合、loading/loaded 状态、刷新与异步晚到保护。不得同时迁移筛选、分页、详情面板、资源动作、媒体查看器或 App 状态域。

