# 第23阶段｜安全键监听契约与壳层清理顺序修订 Codex 独立验收

- 验收编号：ACCEPT-037
- 日期：2026-08-18
- 对象：`deepseek-tasks/results/23-core-interface-information-architecture-design-v2.md`（PLAN-035-v2）
- 结论：**通过；ACCEPT-036 阻断关闭，准许进入“第23阶段｜安全键 IPC 监听退订契约补齐”。**

## 1. 设计修订核验

1. 已把原本不可执行的单批次拆为两个独立、语义化小阶段：先补真实 preload 退订契约，再清理 App.vue 监听生命周期。
2. 第一小阶段白名单准确限定为两份 preload、`src/global.d.ts`、preload 契约测试与文档；明确禁止修改 App.vue、GenericResourceView.vue、页面、路由、数据库、主题、UI 和桌宠。
3. 两份 preload 的目标契约正确：每次订阅创建独立包装函数，注册后返回只调用 `ipcRenderer.removeListener('safety-key-triggered', fn)` 的退订函数；明确禁止 `removeAllListeners`。
4. 契约测试覆盖注册 channel、返回函数、注册/移除同一引用、两个订阅者包装函数不同、退订互不干扰、不调用 removeAllListeners、无载荷回调恰执行一次七项关键行为。
5. 第二小阶段仅在第一小阶段经 Codex 验收后才可开始；届时 App.vue 保存真实退订句柄并精确清理，不再依赖虚假 mock。
6. 已准确纠正两项事实：`plugin-show-custom-view` 是 mounted 内局部稳定引用而非匿名箭头，但目前不可卸载；folder-window 会注册并清理提前返回之前的 `appearance-changed`，只是不注册后续七项主窗口监听。
7. 对外任务标题全部保持“第23阶段｜具体目标”；B1/B2 等仅作为表格辅助索引，不作为任务标题。
8. App.vue 与 GenericResourceView.vue 的实际 LF 统计分别为 1931 和 5713 个换行；mtime 均早于本轮。原报告的统计错误已纠正。

## 2. 范围核验

- 本轮实际交付仅新增 v2 设计报告并同步 CURRENT-STATE。
- v2 报告生成后未发现 `.vue/.ts/.js/.scss/.css` 源文件变化。
- MASTER-PLAN mtime 仍为 UTC `2026-08-17T17:54:52Z`，阶段结构未改变。
- 本轮无 JS 修改，`node --check` 不适用。

## 3. Codex 独立门禁

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 标准全量：265 files / 5089 passed / 4 skipped / 0 failed，exit 0，66.91s。
- Build：903 modules，exit 0，5.19s；仅既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；仅既有 LF/CRLF 提示。

## 4. 安全与隔离

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `remote.origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`，完全一致。
- 应用根 `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`，完全一致。
- `pet-data.json` 不存在；`src/pet-main.ts`、`src/pet-styles.scss`、`src/components/pet/*` 保持既有 mtime，桌宠冻结区零改动。
- 全仓仅有既存 `results/02-result.md.bak`（2026-07-13）；没有本轮新增 tmp/bak/orig/rej 产物。
- 未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash。

## 5. 下一步边界

下一任务固定为 **“第23阶段｜安全键 IPC 监听退订契约补齐”**。只补两份 preload 的精确退订契约、全局类型和契约测试；不得修改 App.vue、GenericResourceView.vue 或任何 UI。该任务通过 Codex 独立验收前，不得进入“App 壳层窗口监听稳定引用与对称清理”。
