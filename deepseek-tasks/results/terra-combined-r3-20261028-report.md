# 组合 R3 首次复验报告

日期：2026-10-28；owner：/root/terra_engine_acceptance；parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774。

## 结果

**FAIL / FIX_REQUIRED；不执行 Build。** N 全局 TypeScript 首次检查退出 0；四个完整定向 spec 共 92 项，90 passed、2 failed、0 pending，Vitest 退出 1。原始 JSON 与完整 stdout/stderr 保存，未改源码/测试、未重跑未变失败。依授权，只有 types 和全部定向测试通过才进行 APP Vite Build，本轮不满足条件，故 Build NOT RUN。

两个 R3 writer 均完成并 stopWrites：提示修正 `bbb3f583-3069-4a35-9ae5-7dc51adbf0d5`；菜单 fixture 修正 `468067f8-83d7-467d-88bc-ad24ad65aa1a`。已读其报告/errors/receipt、CURRENT 最新内容及关键源。协作列表确认两作者完成、无其他活跃代码 writer。`ResourceActionHandlers.ts`、owner spec、favorite spec 三个 APP/N 叶经 `Get-Content -Raw` 后 ordinal 文本比较一致，不声明字节一致。

## 完整测试

| 测试（相对 N 的 `src/tests/`） | 首次结果 |
| --- | --- |
| `desktop-rebuild/all-resource-context-menu-owner.spec.ts` | FAIL，5/6 |
| `desktop-rebuild/all-resource-context-menu-favorite.spec.ts` | FAIL，2/3 |
| `round23-resource-library-actions.spec.ts` | PASS，72/72 |
| `game-launch-invalid-config-handler.spec.ts` | PASS，11/11 |

最后一项为 main 授权的可选相关测试：本轮更改普通启动失败提示，现有 spec 对已知引擎失败返回码及零运行登记/零统计有直接覆盖，用于核实错误返回/统计边界；它没有单独断言所有 toast 文案。`round23-resource-library-actions.spec.ts` 原缺 error 时“未知错误”、单次提示断言本次通过。未重跑上一轮其他未变成功文件。

owner 的 cache-only 子项测试本次通过，包含保存后重新定位当前卡片、名称及 `.media-title` DOM、取消/删除和 scoped-window 受控断言；不把 happy-dom 当真实 Electron 视觉。favorite 大贯通用例在最终失败之前已完成九类叶子请求/受控真实 repository/广播/JSON 与 version、timestamp、索引断言，以及跨 cache/scoped 投影和仅收藏筛选取消断言；该整个用例仍为 FAIL，后面的 missing-row/stale-target 分支未被执行。

## 两项首失败与只读诊断

1. **AudioFolder 编辑数据被错误要求为原实例引用**：owner spec `:467–476` 已选中 `mode='edit' && visible` 的真实 ResourcesEditDialog，且其 `resourceClass` 断言为 AudioFolder 后，`toRaw(dialogResourceData) === toRaw(audioFolder)` 失败；实际为内容相同的普通对象。当前 `useResourceCRUD.ts:102–105` 既有 `showEdit(item)` 以 `{ ...item }` 创建 `editForm`，GRV `:384–389` 将该表单副本作为 `resourceData`，因此引用相等断言与现有数据流不符。GRV `:5070–5077` 则单独捕获原资源的 menu edit target 及实际类用于后续身份门禁；两者角色不同。失败之后的字段、取消和零写断言未到达，不能由此称其业务通过，也不能把表单副本直接判为当前产品身份回归。
2. **仅收藏筛选仍开启导致后续 missing row 无可见卡**：favorite spec `:497–518` 打开“仅看收藏”、取消收藏后明确断言筛选仍 active、卡片消失；`:520–526` 随即将默认 `isFavorite=false` 的 `missing-db-row` 放入同一页面并尝试找它的 MediaCard，实际抛 `No rendered MediaCard for missing-db-row`。fixture `favorites-fixtures.ts:142` 默认 false，当前过滤链在仅收藏态只匹配已收藏对象。静态证据支持未恢复筛选状态导致该用例中断；运行未到达 missing-row favorite IPC、单 toast、无广播及后续 stale-A/B 断言，仍 NOT VERIFIED。修复需通过真实筛选状态回到适当入口并保留所有业务反例，不能删掉或 mock 掉这些断言。

以上是首次结果及当前源码解释，非额外运行探针；没有足够证据将失败泛化为产品缺陷或宣布整个菜单通过。所有原始错误和此前 R2 首红保留。

## 环境与证据

N：`C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/node-current-20261023/green-resources-manager`；Node v24.15.0/ABI 137；原有 Vitest/happy-dom、最多 4 workers。直接 Node 入口加 `--no-cache`，不使用 npm pretest、不变更 timeout/断言。收藏用例采用每次新建的合成 SQLite、真实 favorites repository、受控 IPC 和 fake window 广播；其它为 mock API/内存。actions spec 只调用 runner 导出的受控合同函数及读取源，未启动 runner main。

测试进程 TMP/TEMP/GRM_TEMP_DATA_ROOT 指向本轮新建的 `C:/Users/34036/AppData/Local/Temp/grm-terra-combined-r3-20261028-01`，先核 Node tmpdir 一致；结束后检查为空且无 SaveData，核绝对路径并非递归删除空目录。没有访问真实 SaveData/Backups/database。

`terra-combined-r3-20261028-types.log` 保 types 退出 0；`terra-combined-r3-20261028-tests.log` 和 `.json` 保完整测试输出及退出 1。每个 spec 与总数从真实 JSON 复核。

```powershell
node node_modules/typescript/bin/tsc --noEmit --pretty false
node node_modules/vitest/vitest.mjs run src/tests/desktop-rebuild/all-resource-context-menu-owner.spec.ts src/tests/desktop-rebuild/all-resource-context-menu-favorite.spec.ts src/tests/round23-resource-library-actions.spec.ts src/tests/game-launch-invalid-config-handler.spec.ts --no-cache --reporter=default --reporter=json "--outputFile.json=C:\Users\34036\Desktop\codex\GreenResourcesManager\deepseek-tasks\results\terra-combined-r3-20261028-tests.json" --no-color
```

没有 Build、GUI、Electron、解释器、全量、安装下载、native 重建或 Git 写入；真实分类/菜单交互、真实游戏运行、最终组合/项目完成均 NOT VERIFIED。该连续 gate 子任务在本回执后退休，后续实机由 main 授权的 fresh Terra 承接。
