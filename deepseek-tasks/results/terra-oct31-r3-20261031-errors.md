# terra_oct31_combined_gate R3 task errors

2026-10-31；owner `/root/terra_oct31_combined_gate`。两次只读搜索出现路径定位失误：

1. 一次猜测 activity 后端的 `electron/ipc/activity-handlers.js`、`electron/database/activity-repository.js`，实际路径不存在；随后用 `rg --files` 找到 `electron/database/resource-activity.js` 和 renderer service。
2. 一次将通配符写成 Windows `rg` 位置参数，导致路径语法错误；随后用目录配 `-g` 成功读取既有 activity 测试。

没有因上述定位失误修改文件或运行额外测试。首轮类型与 Vitest 结果保存在 R3 私有证据中，共享 ledger/queue 未改。
