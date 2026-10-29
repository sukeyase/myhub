# B1 游戏引擎 Stage A 独立验收报告

日期：2026-10-28；owner：/root/terra_engine_acceptance；parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774。

## 裁定与范围

Stage A 为 **FAIL / FIX_REQUIRED**：三次首次完整定向运行共 23 个 spec、291 项，281 passed、10 failed、0 pending。B1 13 个获批 spec 中实际运行 11 个：220 项，213 passed、7 failed；另外两个读取当前活动 GRV 源的 spec 未运行。另运行 12 个互不相交的旧合同对照：71 项，68 passed、3 failed。不能据局部绿声称 B1 已完成或实际引擎可用。全部失败和原始日志保留，未修改测试、未重复未变失败。

本阶段授权仅为只读审查及不与 menu/picker 活动写入相交的 N 定向测试。无全局类型检查、Build、GUI、Electron、解释器、安装、下载、native 重建或真实数据库/SaveData/Backups 访问。真实运行、最终集成及 custom/locale/session 后续均 NOT VERIFIED。收到 main 中途消息时三组独立门禁均已完成；此后无新增门禁。

## 来源、边界和依赖

已读 CURRENT 最新覆盖、MASTER 游戏范围、DEVELOPMENT-WORKFLOW、PROMPT-INDEX 相关项、项目 Skill 规则与 independent-acceptance Skill、本批设计/实施报告/errors/receipt 97af5ba3-fc43-479f-b6c6-420d02dafc3d、相关 ledger 和实际测试/关键生产路径。设计 6 节 10 个生产叶加后授权 SettingsView，共 11 生产叶；9 个原测试、2 个新测试及后加 exit-preparation、ui oracle 共 13 spec；另 2 自有脚本 fixture，共 26 叶。APP 与 N 以上每个叶在测试前直接逐字节比较均 MATCH，未用 hash。

26 叶具体为：

- 生产：`src/types/gameLaunchConfig.ts`、`src/utils/gameLaunchConfig.ts`、`src/types/gameLaunchTools.ts`、`src/utils/gameLaunchTools.ts`、`src/components/GameLaunchConfigEditor.vue`、`src/components/settings/GameLaunchToolsSettings.vue`、`src/configs/resources/game.ts`、`src/utils/ResourceActionHandlers.ts`、`src/global.d.ts`、`electron/services/game-process.js`、`src/pages/SettingsView.vue`。
- 测试：下表的 13 个 B1 spec；包括后授权 `desktop-rebuild/game-launch-tools-exit-preparation.spec.ts` 与 `game-launch-tools-ui.spec.ts`，未沿用作者报告末尾的旧 11 数量。
- fixture：`src/tests/fixtures/game-engine-runtime/krkrz/startup.tjs`、`src/tests/fixtures/game-engine-runtime/onsyuri/0.txt`；没有执行或复制它们。

实际产品 APP/N 位于根 `.gitignore:14` 的 `.grm-workspaces/` 下，根 Git 对这些叶的 `status/diff` 为空并不能证明它们干净，也不能重建作者增量。根工作树大量既有 dirty；本轮粗粒度状态输出截断，未据其判断完整基线。这里提供逐叶 APP/N 一致和关键链的当前源审，而非声称本轮独立完成全部历史 preimage/diff 归属审计。main 的既有源审独立保留。

为每个拟运行 spec 追踪静态相对 import/动态字面 import、Vue 组件依赖及源码读取，并逐项检查 VM/fake API：已运行文件的可见依赖未命中当前 menu 写入的 `GenericResourceView.vue`、`BaseView.vue`、`useResourceCRUD.ts`、`useResourceLibraryActions.ts`、`audioFolder.ts`、`videoFolder.ts` 和三 menu spec，也未命中当前 `CategoryPickerDialog.vue`。`game-launch-config-context-integration.spec.ts` 第 144 行和 `game-launch-config-page-persistence.spec.ts` 第 119 行均直接读取 GRV；前者导入图还可达 audioFolder/videoFolder，故两者均未运行。此为静态依赖检查，不声称完整动态运行时追踪。

新 engine spec 仅在 Node 读取 N 的 `electron/services/game-process.js` 源到 VM；其 require 白名单将 `child_process`、`fs`、SQLite settings、Electron、windows 工具和 smoke adapter 指向 fake，未知 require 抛错，内存 fake filesystem/child/timers，不调用真实解释器或数据库。旧 process/shortcut 对照同样读取 service 到封闭 VM，受控假 child/fs，preload 边界用假 Electron；renderer 测试使用 happy-dom、合成路径和 mock/in-memory `electronAPI`。设置类测试静态图含 `GeneralSettings.vue` 的条件动态 `DisguiseManager.js` 导入；被运行的相关设置 fixture 将 GeneralSettings stub，未触及活动叶。

N 当前 Node v24.15.0 / ABI 137，Vitest 4.0.18，Vite 5.4.21；按既有配置 happy-dom、最多 4 workers，直接 `node node_modules/vitest/vitest.mjs`，使用 `--no-cache`，未运行 npm pretest。三份 JSON 均为 Vitest 实际生成，三份 log 保留首次输出与退出码 1。

## B1 每个 spec

| 完整路径（均相对 N） | 结果 |
| --- | --- |
| `src/tests/game-launch-engine-tools-execution.spec.ts` | FAIL，36/37 |
| `src/tests/game-launch-config-model.spec.ts` | PASS，49/49 |
| `src/tests/game-launch-config-editor.spec.ts` | FAIL，19/20 |
| `src/tests/game-launch-config-context-integration.spec.ts` | NOT VERIFIED，直接读取活动 GRV |
| `src/tests/game-launch-config-page-persistence.spec.ts` | NOT VERIFIED，直接读取活动 GRV |
| `src/tests/game-launch-tools-settings.spec.ts` | PASS，33/33 |
| `src/tests/game-launch-tools-ui-persistence.spec.ts` | FAIL，8/10 |
| `src/tests/game-launch-tools-trusted-read.spec.ts` | FAIL，22/23 |
| `src/tests/game-launch-invalid-config-handler.spec.ts` | FAIL，10/11 |
| `src/tests/resource-metadata-form.spec.ts` | PASS，17/17 |
| `src/tests/desktop-rebuild/game-launch-tools-exit-preparation.spec.ts` | FAIL，4/5 |
| `src/tests/game-launch-tools-ui.spec.ts` | PASS，11/11，包括授权后的未知 version 3 场景 |
| `src/tests/game-launch-engine-add-flow.spec.ts` | PASS，4/4 |

## 旧合同对照

| 完整路径（均相对 N 的 `src/tests/`） | 结果 |
| --- | --- |
| `game-launch-direct-config-execution.spec.ts` | PASS，5/5 |
| `game-launch-direct-config-boundary.spec.ts` | FAIL，5/7 |
| `game-shortcut-path-literal.spec.ts` | PASS，12/12 |
| `game-shortcut-argument-boundary.spec.ts` | PASS，4/4 |
| `game-process-launch-acknowledgement.spec.ts` | PASS，4/4 |
| `game-process-start-confirmation-boundary.spec.ts` | PASS，5/5 |
| `game-process-start-confirmation-supplement.spec.ts` | PASS，4/4 |
| `game-process-owned-termination-contract.spec.ts` | PASS，7/7 |
| `game-duplicate-launch-reservation-boundary.spec.ts` | FAIL，5/6 |
| `game-duplicate-launch-contract-stage-a.spec.ts` | PASS，7/7 |
| `game-launch-statistics-contract.spec.ts` | PASS，6/6 |
| `game-launch-statistics-save-boundary.spec.ts` | PASS，4/4 |

## 首失败与源证诊断（均未改或重跑）

1. **XP3 有效入口缺少预期 spawn**：engine spec 447–457 行期望 spawn，但第 454 行实际 `spawnCalls[0]` 为 undefined。静态核查：`OwnedFileSystem` 只登记显式条目，`addKrkrFiles` 374–381 行登记 anchor、tool、project 目录，但没有登记 XP3 所在 `R:\Owned Mount\games` 父目录；该用例只追加 XP3 文件。生产 `game-process.js:666–692` 将 XP3 的父目录作为 resource cwd 并检查它是可读目录。故缺失 fake 父目录是明确可疑的夹具问题，静态推断会走 `INVALID_GAME_LAUNCH_WORKING_DIRECTORY`；该失败运行没有打印 operation 的实际返回码，不能当作已测返回码。XP3 完整 argv/cwd/ACK 仍 NOT VERIFIED，也不能由此排除产品问题。
2. **编辑器旧工具配置不能原样提交：产品合同阻断**：`game-launch-config-editor.spec.ts:491–513` 用合法 V1 tool、无 entry 和无效 registry，预期原 V1 调用 saveConfig，实际调用次数 0。`GameLaunchConfigEditor.vue:777–800` 对所有 tool 草稿构造 V2；旧配置未选入口时 entry 为 null，`draftError/canSaveDraft` 还因缺入口、合法 registry 中找不到原选项而阻止提交。既有盘上 V1 未因此被覆盖，但该场景不能按原合同原样提交合法 V1，与设计的 V1 无损读写及保留旧选择存在直接冲突。应作为产品/合同阻断交 main 判定和安排受限修复，不能删旧断言或只改 fixture；不延伸成对所有 V1 操作失败的结论。
3. **unknown V2 adapter 测试没有放入 launchTools**：`game-launch-tools-trusted-read.spec.ts:230–243` 的新参数化分支只为旧 `an invalid profile` 包装 `{ launchTools: ... }`，unknown adapter 则把 registry 直接放在 `settings.game`；生产 `SaveManager.ts:68–78` 找不到 `game.launchTools` 返回空。实际收到 `{ok:true,value:null}`。这是本次失败的明确 fixture 输入形状问题，不构成对正确嵌套的 unknown adapter 可信读通过；该场景仍须修正后验证。独立 validator unknown adapter 和正确嵌套 kind/adapter 不匹配的其他测试分别在本次通过，不能替代缺失场景。
4. **V2 父页面保存回读断言中断**：`game-launch-tools-ui-persistence.spec.ts:241–250,362–386` 的 `gameSettings(wrapper)` 已返回 game 子对象，`savedTools` 却再次读取传入对象的 `.game`；`savedTools(gameSettings(wrapper))` 因此返回 undefined。运行已到达一次 `sqliteSaveSettings` 调用，但在第 382 行失败后，后续 persisted payload、`loadGameLaunchToolsResult()` 和父页面 V2 值断言未执行。此错误调用可静态解释 undefined，不能证明真正写入/重读正确，也不能排除产品缺陷。
5. **两个 V2 空 registry 旧无效预期**：`game-launch-tools-ui-persistence.spec.ts:538–542` 和 `desktop-rebuild/game-launch-tools-exit-preparation.spec.ts:879–885` 将 `{version:2,profiles:[]}` 当未知/无效版本，分别未见 invalid 文案和 repair 按钮。现在源码 validator 支持 V2 且空 profiles 合法，main 仅授权另一 `game-launch-tools-ui.spec.ts` 的未知版本 oracle 改为 3。两处剩余旧 oracle 与本批支持 V2 的合同冲突；确认修复/取消/退出握手在各自失败点之后未覆盖，不能删除断言、直接宣布这两条业务通过。
6. **脚本锚点断言与初始 fixture 不一致**：`game-launch-invalid-config-handler.spec.ts:337–371` 先用 `RAW_RESOURCE_PATH` 的 `original.exe` 替换成 `startup.tjs` 创建 Game，第 370 行却期望原来的 `original.exe`；实际为 `startup.tjs`。此前 API 参数、成功效果及引擎提示断言已到达，但失败后的配置断言未执行；不能把此错误期望当完整持久化或路径不变证明。
7. **旧 direct 对照的非 direct 错误码变化**：`game-launch-direct-config-boundary.spec.ts:529–539,596–606` 将有效 V1 tool 与 locale 同视为 `GAME_LAUNCH_MODE_UNSUPPORTED`，现在 V1 tool 按设计返回 `GAME_LAUNCH_ENTRY_REQUIRED`；两条在错误码断言失败，后续零 spawn/统计断言未执行。`game-duplicate-launch-reservation-boundary.spec.ts:716–738` 的 V1 tool 缺 `toolId` 仍期望 UNSUPPORTED，实际严格校验返回 `INVALID_GAME_LAUNCH_CONFIG`。这些预期变化应由 main 对照合同裁定并授权修复；未重写断言。其他单独 V1 tool 拒绝/零 spawn 用例在 engine spec 通过，不能代替这三条完整对照。

没有证据把失败归因于并发 writer 或环境负载；只依据以上 source/首次结果说明观察。也没有足够证据把所有失败直接定性为产品缺陷或保证产品无缺陷。

## 保存的原件与执行

工作目录 N：`C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/node-current-20261023/green-resources-manager`。所有调用共用 `--no-cache --reporter=default --reporter=json --outputFile.json=<对应 JSON> --no-color`，没有更改 worker 数、超时或断言。

以下 `$out` 分别为结果目录中的 `terra-engine-acceptance-20261028-stage-a-engine.json`、`-b1-isolated.json`、`-comparators.json`；标准输出和错误重定向到同名 `.log`，每组退出 1。

```powershell
node node_modules/vitest/vitest.mjs run src/tests/game-launch-engine-tools-execution.spec.ts --no-cache --reporter=default --reporter=json "--outputFile.json=$out" --no-color
node node_modules/vitest/vitest.mjs run src/tests/game-launch-config-model.spec.ts src/tests/game-launch-config-editor.spec.ts src/tests/game-launch-tools-settings.spec.ts src/tests/game-launch-tools-ui-persistence.spec.ts src/tests/game-launch-tools-trusted-read.spec.ts src/tests/game-launch-invalid-config-handler.spec.ts src/tests/resource-metadata-form.spec.ts src/tests/desktop-rebuild/game-launch-tools-exit-preparation.spec.ts src/tests/game-launch-tools-ui.spec.ts src/tests/game-launch-engine-add-flow.spec.ts --no-cache --reporter=default --reporter=json "--outputFile.json=$out" --no-color
node node_modules/vitest/vitest.mjs run src/tests/game-launch-direct-config-execution.spec.ts src/tests/game-launch-direct-config-boundary.spec.ts src/tests/game-shortcut-path-literal.spec.ts src/tests/game-shortcut-argument-boundary.spec.ts src/tests/game-process-launch-acknowledgement.spec.ts src/tests/game-process-start-confirmation-boundary.spec.ts src/tests/game-process-start-confirmation-supplement.spec.ts src/tests/game-process-owned-termination-contract.spec.ts src/tests/game-duplicate-launch-reservation-boundary.spec.ts src/tests/game-duplicate-launch-contract-stage-a.spec.ts src/tests/game-launch-statistics-contract.spec.ts src/tests/game-launch-statistics-save-boundary.spec.ts --no-cache --reporter=default --reporter=json "--outputFile.json=$out" --no-color
```

JSON 实际结果逐文件计数及完整 failureMessages 为原始证据；log 包含完整命令输出。无全局 types、Build、GUI、真实官方 binary、XP3 真实素材、真实存储绑定映射、完整 UI 保存/重载、GRV 消费、全量组合或项目整体通过证据。待 main 审核首红并安排精确修复，活动 writer 停写后另行授权后续阶段。

