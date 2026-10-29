# 阅读动作设计任务错误记录

2026-10-28；owner `/root/resource_reader_action_design`。只写本私件；共享 ledger 由 main 审后 EOF 追加。

1. 初次把多份规则、报告和源码合并读取，数次输出被截断；后续改准确文件/行段逐个读取。未把截断内容当完整源证或验收结果。
2. 探索中猜了不存在的 readingProgressSaver、ResourceActionGuard/Coordinator、数据库/测试/helper 路径，并向 rg 传 Windows 字面通配路径；工具报错后按真实 import/rg --files 和实际目录校正。没有从搜索错误推断服务不存在，没有运行测试或生成文件。
3. 一次在 P 工作目录给 APP 的相对 GRV 路径，Get-Content 失败后循环产生重复空数组错误；该次还用过宽 ledger 关键词导致大量截断。随后切明确 APP 路径读取，ledger 改精确 ERR-064 起的相关行段。未修改共享 ledger、源文件或真实数据。

没有生产/测试/工具写入、门禁、GUI、helper、下载、安装或派生产物；以上只读读取错误均已纠正，首工具输出保留。
