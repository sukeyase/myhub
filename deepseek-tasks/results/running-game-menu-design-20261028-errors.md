# running_game_menu_design 任务错误记录

2026-10-28；owner `/root/running_game_menu_design`；parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。

1. 多次合读文档/搜索或带长路径的源码片段超出输出预算；一次相关关键词搜索覆盖共享ledger历史造成明显过宽输出。没有把截断当全文或证据。后改 CURRENT当前覆盖、WORKFLOW最新小段、MASTER §5.3/§7、ledger尾部和具体方法段读取。一次diff筛选把后续CSS大hunk一起包含，输出也截断；未据该片段宣称完整diff审查。无文件/运行副作用。
2. 首次猜 `src/configs/resources/software.ts` 不存在；随后以 `rg --files` 找到实际 `soft.ts` 并读取。无写入。
3. 一次把 `src/types/*.ts` 作为rg字面路径导致Windows路径错误；相关 ContextMenuItem 定义已从两个实际组件/组合函数文件读取，不再依赖该失败查询。
4. 一次在APP cwd用相对 `deepseek-tasks/MASTER-PLAN.md` 查询失败；后从P根读取准确段落。未把不存在的路径当材料缺失。
5. 一次向PowerShell使用shell式 `{zh-CN,zh-TW,en,ja}` 路径展开，整条命令在解析期失败、查询均未执行；后显式列四个实际路径，确认新键名称无既有命中，并完成launchExecutable配置检索。无源/数据/运行副作用。

预防：按rg枚举后的精确路径、小段输出读取；区分P与APP工作目录；PowerShell显式路径数组，不使用bash式路径展开。共享ledger由main审后EOF追加，本任务未改shared。

6. 交付元数据纠正：唯一immutable receipt 的 completedAtUTC 误填15:52:00；同次实际只读时钟输出为2026-10-28T15:46:05.9995532Z，receipt紧接其后写入。原receipt不改、不另造替代receipt。此条是封存后的errors勘误；截至本条落盘才完成全部文档停写。上一只读文件展示表列宽过窄且输出末尾轻微截断，已获得存在性与报告收口内容，不据显示表的截断长度认定文件字节数。
