# 第23阶段｜首页右栏畸形收藏广播布尔门禁修复 Codex 独立验收

- 日期：2026-08-23
- 验收编号：ACCEPT-074
- 对象：`results/23-home-context-detail-invalid-favorite-payload-fix-report.md`
- 结论：**通过。ACCEPT-073 的唯一剩余阻断已经关闭，23A-11 系列正式完成；允许进入「第23阶段｜首页右栏文件夹与资源组成员」。**

## 1. 独立代码结论

- `HomeResourceContextContent.vue` 在身份匹配之后、`broadcastRevision` 递增和 `favState` 写入之前执行 `typeof payload.isFavorite !== 'boolean'` fail-closed 门禁。
- 缺失、字符串、数字和 `null` 均不会写收藏状态或递增广播修订号；合法 `true` / `false` 广播继续生效。
- 新增测试使用 `isFavorite: unknown` 表达真实运行时输入，没有用 `any`、类型断言或 TypeScript 抑制绕过门禁。
- 8 个新增行为用例覆盖 `undefined`、`"false"`、`"true"`、`0`、`1`、`null`、畸形值后合法布尔广播，以及畸形广播不作废在途本地请求结果。
- 未修改 `favoriteService.ts`、IPC、数据库、主题、桌宠或 23A-12 范围；既有 `src/fun-ui` 脏子模块保持原样。

## 2. 独立验证

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 定向测试：`round23-home-context-detail.spec.ts` 43/43；核心三文件 105/105。
- 标准全量：277 files / 5521 passed / 4 skipped / 1 failed；唯一失败为无关的 `electron-launcher.spec.ts` 5 秒超时。该文件脱离全量并发后独立复跑 27/27，通过，同一用例耗时 441ms，判定为并发负载时序波动，不构成本批功能回归。
- Build：943 modules，exit 0。
- Electron smoke：PASS；真实窗口、页面、235 个 preload API、正常退出和临时数据隔离均通过。
- `git diff --check`：exit 0；本批无 `.js/.cjs/.mjs` 修改，`node --check` 不适用。

## 3. 安全核对

- 验收前 HEAD 与私人远端 `backup/main` 均为 `9b6f0d50928facee78b33a1165bac3e98bc0b6f9`。
- 旧公开 `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实数据库验收前后保持 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / `2026-08-22T06:49:23.0632836Z`。
- Backups 保持 670 files / 65863680 bytes；`pet-data.json` 不存在；`grm-smoke-*`、`grm-cdp-*` 临时目录为 0。
- 测试与 Electron smoke 使用 mock、内存或独立临时根，没有把真实 SaveData 用作测试目录。

## 4. 放行结论

23A-11 的基础详情、收藏广播一致性和畸形广播门禁已经形成完整闭环。下一唯一开发任务是 **「第23阶段｜首页右栏文件夹与资源组成员」**；不得同时进入相似推荐、完整缺盘状态、App.vue 或 GenericResourceView.vue 重构。

## 5. 验收后私人备份

- 功能与验收闭环提交：`4b4f6667e0c89871a3a045f07423967a8ed20c08`。
- 显式推送到已验证私人仓库 `sukeyase/resourcemanage` 的 `main`；推送后远端 main 与该提交一致。
- 匿名 GitHub API 请求返回 404，旧公开 origin 的禁推配置仍保持 `DISABLED` / `nothing`。
- 备份候选预审无 SaveData、Backups、database.db、环境文件、私钥特征或超过 100MB 的文件；既有 `src/fun-ui` 脏子模块没有进入提交。
