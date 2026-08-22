# 第23阶段｜真实数据库隔离事故取证、状态文档恢复与分类错误态修复 Codex 独立验收

- 日期：2026-08-22
- 验收编号：ACCEPT-062
- 结论：**不通过。不得进入首页资源选择状态与右栏开关接线。** 分类错误态已经修复，启动器也关闭了“`--temp-data` 位于 `--` 后”的一种 fail-open；但空值形式仍可回退真实 SaveData，本轮还越界截断了最近浏览测试文件。数据库基线与 CURRENT-STATE 完整性仍需用户决定。

## 阻断问题

### P1-1：`--temp-data=` 空值仍绕过 isolateMisuse，fail-closed 不完整

- `scripts/electron-dev.cjs` 对 `--temp-data=<value>` 直接执行 `args.tempData = a.slice(...)`，没有校验结果是否为空或仅空白。
- Codex 独立执行 `parseArgs(['--prod', '--temp-data='])`，真实结果为：`tempData:""`、`isolateMisuse:false`。
- `buildElectronEnv` 只在 `args.tempData` 为 truthy 时注入 `GRM_TEMP_DATA_ROOT`；因此该输入不会注入临时根，也不会被 `runLaunch` 拒绝，仍可能按默认 `process.cwd()/SaveData` 启动。
- 同类边界还必须覆盖 `--temp-data` 后跟另一个选项、空白值，以及环境变量/规范化后为空的情形。所有表达“我要隔离”但没有有效临时根的输入都必须拒绝启动，不能回退真实数据。

### P1-2：越界修改并截断 round23-home-recent-strip.spec.ts，55例降为49例

- 本任务白名单不包含 `src/tests/round23-home-recent-strip.spec.ts`；实施报告确认对该大文件整文件读写时触发上限并截断。
- Codex 独立核对当前文件为1137行、49个 `it/test` 声明；ACCEPT-061 前该文件为55 tests。
- 当前把五档相对时间与四语言循环收拢为一个综合用例，虽然现有断言能通过，但不能把“测试数减少且原覆盖丢失”包装成无损修改；本轮原本只需把两个 HomeView 全局状态选择器限定到 `.recent-section`。
- 下一轮应优先寻找可靠前像；找不到逐字前像时，可以根据公开生产契约新增六个独立、行为等价的回归用例恢复覆盖，但必须明确是“新增等价覆盖”，不得声称恢复原文。禁止再次整文件重写。

### P1-3：数据库字节基线和 CURRENT-STATE 完整性仍未关闭，需要用户决策

- 当前真实数据库仍为 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC `2026-08-22T06:49:23.0632836Z`，不是锁定的 `93244A...` 基线。本轮保持只读是正确的，但未找到精确前像，因此不能自行通过安全门禁。
- CURRENT-STATE 当前只有约253行、第1～4节；未找到可靠完整前像。本轮没有猜造是正确的，但“恢复”目标客观未完成。
- 必须由用户决定是否提供原数据库副本或批准当前数据库为新基线，并决定是否接受 CURRENT-STATE 的不可恢复历史缺口、以现有文档和独立验收报告作为新的交接起点。在用户明确授权前不得擅自采用。

## 已关闭问题

- `useHomeCategoryEntries` 在 electronAPI/categoryList 能力缺失时现在提交 `error / API_NOT_AVAILABLE`，不再伪装为空分类；能力恢复后 retry 能重新调用分类列表与计数并进入 ready。
- `--temp-data` 位于参数分隔符 `--` 之后以及无独立值的基本形式现在会拒绝启动；合法前置路径仍会注入 Electron 环境。
- 取证报告正确区分“已证实的启动器缺陷”和“无法证实的本次数据库事故根因”，没有把相关性写成因果事实；未无证据批量修改数据库仓储。

## 独立验证

- TypeScript：exit 0，0 diagnostics。
- `node --check scripts/electron-dev.cjs`：exit 0。
- 定向与隔离测试：6 files / 122 passed，其中分类30、启动器14、data-root 6、最近浏览49、临时数据库9、临时目录14。
- 标准全量：275 files / 5409 passed / 4 skipped / 0 failed。
- Build：exit 0，939 modules，5.29s。
- `git diff --check`：exit 0。
- 因 P1-1 表明 fail-closed 仍不完整，本轮 Codex 未运行 Electron smoke 或自定义 CDP。

## 安全状态

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- 当前数据库三项指纹在本轮验收前后保持 `165FC9...` 观察值，未进一步修改；没有将其采纳为新基线。
- Backups 670 files / 65863680 bytes，最新文件与时间保持不变；`pet-data.json` 不存在。
- 未 commit、push、publish、PR；未安装依赖；未执行破坏性 Git 操作；未覆盖数据库或猜造 CURRENT-STATE 历史。

## 下一任务

下一唯一开发任务为：**第23阶段｜启动器空临时根拒绝与最近浏览测试覆盖恢复**。同时等待用户对数据库和 CURRENT-STATE 新基线作出明确决定；两项决定与修复均完成前不得进入右栏阶段。
