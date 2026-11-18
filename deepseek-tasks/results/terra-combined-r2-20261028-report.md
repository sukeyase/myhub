# 组合 R2 首次复验报告

日期：2026-10-28；owner：/root/terra_engine_acceptance；parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774。

## 结果与裁定

**FAIL / FIX_REQUIRED；不执行 Build。** 冻结源码后的 N 全局 TypeScript 检查退出 0；随后两个首次完整测试组共 12 spec、218 项，214 passed、4 failed、0 pending。五个 R2 返修 spec 36/39，七个相关回归 178/179。原始 JSON 与完整日志均保留，无未变重跑、无生产/测试修补。依 main 条件，任一项失败即不进入 APP Vite Build，故本轮 Build NOT RUN。

已读 menu R2 report/errors 和 stopWrites receipt `88ca650b-8970-4b12-8529-fea75ba9b872`、CURRENT 最新状态；主任务明确激活本次门禁，协作列表显示两名工程作者均 completed，main 不写生产。五个 R2 测试叶、菜单六个生产叶、游戏 R2 两个生产叶和 Picker 组件共 14 个指定 APP/N 文件以 `Get-Content -Raw` 后 ordinal 文本比较均 TEXT_MATCH；不声称字节一致，也不将忽略的 workspace 空 Git 状态当干净。没有全量、GUI、Electron、解释器、安装下载、native 重建或 Git 写入。

## TypeScript

N 执行 `node node_modules/typescript/bin/tsc --noEmit --pretty false`，首次退出 0，`terra-combined-r2-20261028-types.log` 保存 `EXIT_CODE=0`。此前组合首轮的 12 条诊断原件未改；本次 0 是本冻结 N 的 TypeScript 检查，不等于 Vue SFC 模板类型检查或 Build。

## 完整测试清单

| 测试（相对 N 的 `src/tests/`） | 首次结果 |
| --- | --- |
| `desktop-rebuild/all-resource-context-menu-owner.spec.ts` | FAIL，4/6 |
| `desktop-rebuild/all-resource-context-menu-favorite.spec.ts` | FAIL，2/3 |
| `desktop-rebuild/resource-crud-unmount-boundaries.spec.ts` | PASS，8/8 |
| `grv-category-menu.spec.ts` | PASS，6/6 |
| `game-launch-config-page-persistence.spec.ts` | PASS，16/16 |
| `round23-resource-library-actions.spec.ts` | FAIL，71/72 |
| `round23-resource-library-context-shell-selection.spec.ts` | PASS，42/42 |
| `favorite-service.spec.ts` | PASS，11/11 |
| `favorite-set-update.spec.ts` | PASS，12/12 |
| `favorites-ipc.spec.ts` | PASS，13/13 |
| `favorites-view-sync.spec.ts` | PASS，22/22 |
| `favorites-scoped-saver-patch.spec.ts` | PASS，7/7 |

此前 `terra-all-resource-context-menu-20261028-first.json` 的 actions 72/72 发生在新菜单/B1 源实施前，不是本冻结源码的结果，故这次按授权首次复测；另外六个相关 spec 未在本任务已读的当前冻结结果中出现。本轮没有重复已过的游戏 R2 131 项、Picker 三个不变文件或旧 menu runtime-contract。

## 四项首失败与源证诊断

1. **收藏 timestamp 断言与现有 repository 合同不一致**：favorite spec `:447` 第一个叶子成功经菜单调用受控的真实 repository 后，实际 timestamp 为本次写入时刻 `2026-10-28T11:46:01.770Z`，期望旧值 `2026-10-28T00:00:00.000Z`。当前 `electron/database/favorites-repository.js:371–374` 参数化 UPDATE 明确写当前 timestamp，保留 version；本轮 `favorite-set-update.spec.ts` 12/12 包含“version 保持、timestamp 更新”旧合同。设计 `all-resource-context-menu-design-20261028.md:93` 要求 jsonData 其余字段、identity/version/页面索引保持，未要求 timestamp 不变；作者实施报告把 timestamp 写成保持与当前 repository 不符。失败前第一叶的 favoriteSet、资源状态、广播、JSON 其余字段及 version 断言已到达；九叶循环后续、页面索引和 cache/scoped 广播仍未完成验证。main 需按真实合同裁定，不能通过改 repository 副作用或删除整条贯通断言刷绿。
2. **AudioFolder 编辑测试选中了 add 对话框**：owner spec `:462–464` 用 `findComponent(ResourcesEditDialog)` 读到 `mode='add'`，而期望 edit。GRV 模板 `:365–387` 同时挂载 add 和 edit 两个同类组件，add 排在前；这一输出与查询第一个实例一致。测试在此失败后未执行 edit 实例身份/真实字段/取消零写断言；不能由此证明实际 edit 已打开或未打开，需按 mode/可见性定位真实 edit 并保留全部业务验证。
3. **展开缓存子项保存后原卡片仍显示旧名**：owner spec `:631–636` 已观察到 `sqliteSaveResource('game', {id:'tree-child', name:'QA tree child edited', ...})` 被调用，且没有整页保存；紧接着原 `replacementCard.props('item').name.value` 仍为 `QA replacement child B`。此受控反例未证明当前真实 UI 或数据库行为，后续取消/删除及独立 scoped 窗口断言未到达。静态可疑点：fixture `:214,231,246–250` 让 folderChildren 返回 `mutableChildRows` 原数组，保存 mock 在同数组原位替换记录；`useFolderTree.ts:87–111` 将返回数组存入缓存，GRV `:4689–4694` 保存 ACK 后再次按原 source 引用核当前性，失败则跳过投影与重载。该共享数组可能使 mock 保存本身提前替换 cache source，从而触发门禁；也可能涉及旧 wrapper 或真实产品投影。当前日志未记录该 guard 的实际返回值/新卡片状态，以上是可检验的源码推断，不据此擅自归类或删断言，交 main 窄范围判定。
4. **普通游戏启动无错误文本时出现内部码**：`round23-resource-library-actions.spec.ts:2020–2035` 模拟 `{success:false}` 且无 error。实际恰一次错误 toast 的第三项为 `LAUNCH_FAILED`，旧测试期望中文“未知错误”；`ResourceActionHandlers.ts:355–357` 把缺失的错误文本回退为同一内部码并直接显示。前次旧源码同一完整 spec 为 72/72，本次 71/72；这是受控可复现的用户提示回归/合同冲突，需 main 决定有界产品修正，不通过改单项期望掩盖。测试在此断言后才检查 launchGame 次数，完整路径不能被称全绿。

以上 source diagnosis 与受控结果分开；没有证据归因于机器负载。各失败原文与所有实际断言保存在日志/JSON。未对真实卡片界面做额外探针或修改数据。

## 环境、隔离和执行

N：`C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/node-current-20261023/green-resources-manager`；Node v24.15.0/ABI 137，现有 Vitest/happy-dom、最多 4 workers，直用 Node，`--no-cache`、不改 timeout/断言，不运行 npm pretest。

收藏贯通、set-update 和 favorites-ipc 使用 `favorites-fixtures` 创建的独立 temp SQLite、真实 repository/受控 IPC，`__setDbFactory` 在每用例前注入 fixture；其他以 mock API/内存或 VM 运行。测试进程的 TMP/TEMP/GRM_TEMP_DATA_ROOT 指向新建的 `C:/Users/34036/AppData/Local/Temp/grm-terra-combined-r2-20261028-01`，先确认 Node tmpdir 一致；context click diagnostic 明确关闭。`round23-resource-library-actions` 仅 require runner 的导出、执行两个纯合同函数及读取源，runner main 未启动。测试后确认独占临时根为空且无 SaveData，以核对后的绝对路径非递归删除空目录。无真实 SaveData/Backups/database 访问。

结果：`terra-combined-r2-20261028-types.log`、`terra-combined-r2-20261028-repaired.log/.json`、`terra-combined-r2-20261028-related.log/.json`；两份 JSON 为 Vitest 生成，log 保完整输出和退出码，逐 spec/测试计数已复核。

```powershell
node node_modules/typescript/bin/tsc --noEmit --pretty false
node node_modules/vitest/vitest.mjs run src/tests/desktop-rebuild/all-resource-context-menu-owner.spec.ts src/tests/desktop-rebuild/all-resource-context-menu-favorite.spec.ts src/tests/desktop-rebuild/resource-crud-unmount-boundaries.spec.ts src/tests/grv-category-menu.spec.ts src/tests/game-launch-config-page-persistence.spec.ts --no-cache --reporter=default --reporter=json "--outputFile.json=C:\Users\34036\Desktop\codex\GreenResourcesManager\deepseek-tasks\results/terra-combined-r2-20261028-repaired.json" --no-color
node node_modules/vitest/vitest.mjs run src/tests/round23-resource-library-actions.spec.ts src/tests/round23-resource-library-context-shell-selection.spec.ts src/tests/favorite-service.spec.ts src/tests/favorite-set-update.spec.ts src/tests/favorites-ipc.spec.ts src/tests/favorites-view-sync.spec.ts src/tests/favorites-scoped-saver-patch.spec.ts --no-cache --reporter=default --reporter=json "--outputFile.json=C:\Users\34036\Desktop\codex\GreenResourcesManager\deepseek-tasks\results/terra-combined-r2-20261028-related.json" --no-color
```

此前首轮、游戏 R2 与本轮均分开保存。Build、完整全量、真实 GUI/视觉、实际游戏引擎、实际跨视图持久与整个项目完成均 NOT VERIFIED。后续应由 main 按已审范围处理四项首红并另行授权复验。

