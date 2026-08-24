# 第23阶段｜批量导入扫描冲突与资源分组流程 Codex 独立验收

- 日期：2026-08-24
- 验收编号：ACCEPT-092
- 对象：23B-02「批量导入扫描冲突与资源分组流程」
- 结论：**不通过**
- 验收前 HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`

## 1. 结论

本轮的组件拆分、样式、编译、自动化测试、Build 与 Electron smoke 均可运行，但关键生产行为没有满足设计与实施提示词，因此不得进入「第23阶段｜批量导入元数据 Tag 确认与结果摘要」。

阻断不是测试波动，而是可从真实调用链直接证明的上下文错误与数据契约缺口。新增测试通过手工构造生产扫描器不会产生的数据，并把一次性文件夹操作 context 同时注册成页面通用 context，掩盖了真实产品路径。

## 2. P1：重试会丢失当前文件夹导入上下文

`BatchImportDialog.vue:385-393` 的 `handleRetryScan()` 通过 `getRegisteredContext(pid)` 取得页面注册表 context，随后 `coordinator.close()` 释放当前操作，再用该通用 context 重新 `openForResourcePage()`。

真实生产链中二者不是同一对象：

- `GenericResourceView.vue:1779-1797` 注册的是页面长期 context；普通页面时 `targetFolderContext` 为 null，只有 folder-window scope 才携带固定文件夹。
- 展开文件夹导入、创建文件夹后自动导入和工具栏当前文件夹导入分别在 `GenericResourceView.vue:1115`、`:1231`、`:4402` 以一次性 `openForResourcePage({...targetFolderContext...})` 传入具体目标文件夹。
- 因此扫描失败后点击重试，会从当前一次性 context 切换成页面通用 context；目标文件夹、syncFolderTags、folderTags 可能丢失，后续导入会落到错误作用域。

新增测试 `round23-batch-import-scan-conflict-grouping.spec.ts:282` 手工执行 `registerPageContext('games', ctx)`，把同一个 folder context 同时伪装成长期注册 context，所以无法复现生产缺陷。

## 3. P1：扫描告警与“重复冲突”没有进入界面

生产扫描器 `electron/services/import-scanner.js:318` 创建的每个 candidate 都固定 `warning:null`；权限、读取失败、符号链接跳过等真实扫描告警写入顶层 `warnings[]`（`:252`、`:261`、`:357`）。协调器当前只保存 `sr.candidates`，没有把 `sr.warnings` 放入 state。

新增测试却在 `round23-batch-import-scan-conflict-grouping.spec.ts:221`、`:240` 直接向 candidate 注入 warning，以此宣称“部分失败可读”。该数据在真实扫描链不会出现，所以测试是不可达夹具，实际 UI 看不到真实顶层扫描 warnings。

同时，扫描阶段没有 existingItems/数据库重复判定结果；`duplicateInDB` 与 `duplicateInBatch` 只存在于确认后的 BatchImportSummary。当前所谓 `BatchImportConflictBadge` 只能显示 `suggestedResourceType===null` 或不可达的 candidate.warning，无法完成设计要求的重复导入解释。

实施报告已承认顶层 warnings、扫描期重复判定、单文件选择和真正返回上一步均无法在冻结契约下完成。实施提示词要求遇到这类契约阻断时停止并报告，不应将不完整实现标记为“已实施，等待验收”。

## 4. 其他设计缺口

- 选择源仍只有 coordinator 内的 `selectFolder()`；没有“选择文件或文件夹”二元步骤。
- 扫描阶段 `rootPath` 被固定传空串，用户看不到刚选择的扫描根。
- 没有真正的返回动作；返回被等同于关闭流程。
- 分组步骤仍另外调用 `mediaGroupSelectScanRoot()`，要求用户重新选目录，并非直接消费本次批量导入 `scanImportCandidates` 的候选。它是真实媒体组扫描，但不是设计所述“由本次真实扫描结果形成的分组建议”。

上述问题需要先修订 Round 23B 的冻结契约和数据所有权设计；不能继续在 BatchImportDialog 内以第二套本地状态或不可达测试夹具绕过。

## 5. 独立验证结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 新增测试：1 file / 16 passed。
- 批量导入、扫描、媒体组、入口、焦点与 ESC 定向：12 files / 328 passed。
- 标准全量：286 files / 5754 passed / 4 skipped / 0 failed。
- `node scripts/check-ui-emoji.js`：通过。
- `npm run build`：通过。
- `git diff --check`：通过，仅 LF/CRLF 提示。
- 无新增/修改 JS，`node --check` 不适用。
- `npm run electron:smoke`：PASS；临时数据根、窗口/页面加载、preload 235 keys、正常退出。
- Electron 后 `npm run rebuild:node` 恢复 Node ABI；新增测试、folder-create-import 与 Build 再次通过。

这些绿灯证明工程可编译运行，但现有测试没有覆盖上述生产 context 差异与真实 warnings 数据路径，不能替代行为验收。

## 6. 数据与 Git 安全

- 真实 `SaveData/database.db`：`A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`，验收前后一致。
- 主 `Backups/`：670 files / 65863680 bytes。
- `pet-data.json` 不存在；`grm-smoke-*` / `grm-cdp-*` 为 0。
- HEAD 仍为 `013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- `src/fun-ui` 既有脏嵌套工作区保持；桌宠冻结区无改动。
- 验收不通过，未 commit、未 push。

## 7. 下一步

不得进入 23B-03。下一唯一任务是只读设计返工：**第23阶段｜批量导入扫描源选择与上下文安全重试契约修订设计**。

该设计必须先决定 coordinator 如何持有当前不可变 ResourcePageImportContext、扫描根路径与顶层 warnings，以及文件/文件夹源选择和返回动作如何进入唯一状态机；设计经 Codex 验收后，才能返工实现。
