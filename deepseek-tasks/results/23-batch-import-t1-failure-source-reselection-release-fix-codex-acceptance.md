# 第23阶段｜批量导入失败门禁与来源重选释放修复 Codex 独立验收

- 验收编号：ACCEPT-102
- 日期：2026-08-25
- 结论：**通过**
- 范围：ACCEPT-101 两项生产 P1 与一项类型门禁；未进入批量导入元数据、公共 Tag、最终确认页与结果摘要重做

## 1. 独立代码结论

- `useBatchImportCoordinator.confirm()` 的 T2 门禁已加入 `result.succeeded > 0`。T1 返回全失败摘要或真实抛异常时，`mediaGroupCommitDraft` 不可达；T1 部分成功或成功后仍由主进程 fresh resolution、DraftSession/CAS 与事务复核决定有效分组。
- `BatchImportDialog.handleRetryScan()` 已改为先 `await coordinator.releaseSource()`，释放成功后才重新 `openForResourcePage()`；返回失败或抛异常时保留旧状态、显示脱敏可重试错误并停止创建新 source。`retrying` 阻止重复点击并发。
- 普通 Close 仍只调用 sender 约束的 `mediaGroupRevokeDraft`，没有退回 source 级联；无旧 source token 时只释放本地 operation，不发送空 token。
- `BatchImportService.ts` 已用最小真实 `ExistingResourcePathLike` 收窄动态 getter、`buildExistingPathSet` 与 preflight 参数；累计新增代码扫描不再命中 `any`、`@ts-ignore`、`@ts-nocheck` 或 `unknown as X`。
- 新增测试挂载真实 `BatchImportDialog` 并驱动真实 coordinator/service 路径，覆盖全失败摘要、抛错、成功、分组关闭、旧 source 串行释放、普通 Close、快速重试、释放失败/异常与无旧 token；不是字符串快照或孤立 helper 测试。

## 2. 独立验证结果

- TypeScript：`npx tsc --noEmit --pretty false` exit 0，0 diagnostics。
- 定向：7 files / 240 passed / 0 failed。
- 标准全量：288 files / 5794 passed / 4 skipped / 0 failed；本次未复现实施报告记录的推荐性能墙钟失败。
- Build：`npm run build` exit 0，980 modules。
- UI Emoji 门禁、`git diff --check` 通过。
- 9 个累计新增/修改 JavaScript 文件 `node --check` 全部 exit 0。
- `npm run rebuild:electron` 通过；Electron smoke PASS，捕获 app-ready/db-ready/window-created/page-loaded，preload 243 键，正常退出，独立临时数据根已清理；随后 `npm run rebuild:node` 通过并恢复 Node ABI。

## 3. 数据与安全

- HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db` 验收及 Electron smoke 前后均为 SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- 本轮 smoke 临时根已清理；2026-08-22 的一个既有 `grm-round23-accept-*` 非空目录保持原样。
- 用户确认的 disguise/README 图片删除、`src/fun-ui` 既有脏状态、桌宠冻结区和 D 主题视觉基准保持原样。
- 验收阶段未 reset/checkout/restore/clean/stash，未安装依赖，未访问或修改真实 SaveData。

## 4. 结论与准入

ACCEPT-101 的两项生产 P1 与一项类型门禁全部关闭，且既有批量导入受信 source、DraftSession、分组确认、终态回执和事务门禁回归均通过，因此 **ACCEPT-102 通过**。

23B-02「扫描、冲突解释与资源分组」整体完成。下一唯一任务：**第23阶段｜批量导入元数据 Tag 确认与结果摘要**。Round 23B 继续冻结 `App.vue` 与 `GenericResourceView.vue` 架构；不得同时进入分类中心或其他 Round。

## 5. 私人备份状态

- 验收通过后已完成暂存集敏感路径、密钥特征、大文件、`.gitignore` 与子模块审计；SaveData、Backups、database.db、pet-data、环境文件、凭据、node_modules、dist 和构建包均未进入提交，`src/fun-ui` 既有脏嵌套工作区未暂存。
- 已创建本地验收备份提交；向既有私人远端 `backup=https://github.com/sukeyase/resourcemanage.git` 推送时，本机到 GitHub 的 `127.0.0.1` 代理连接失败，未能上传。公开 `origin` 的 pushurl 继续保持 `DISABLED`；待网络恢复后由 Codex 重试私人远端推送。
