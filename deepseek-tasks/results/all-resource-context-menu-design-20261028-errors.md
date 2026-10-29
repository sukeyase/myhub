# 所有资源右键设计任务错误记录

2026-10-28；owner `/root/all_resource_context_menu_design`。仅任务私有错误；共享 ledger 由 main 审后追加。

1. 首次将源码/diff/整份报告批在大输出中，输出截断。后续按准确文件和行段分开读取，未以截断内容当完整矩阵或验收证据。
2. `results` 简写最初解析为 P/results，读取 Terra 报告失败；另一次未显式 workdir 的读取也失败。用 `rg --files` 确认真实 Terra 原件在 P/deepseek-tasks/results，并改为明确绝对根/工作目录读取。报告写入前 main 明确本设计 canonical 路径；未在 P/results 写任何本任务原件，没有删除/迁移历史。
3. 两次 repo 相对文件探索猜错 batchImportResourceMap、runtime spec、cover composable 路径，以及带 `*` 的 Windows 字面路径造成 rg 错误；分别用文件清单或准确现存路径校正。没有从搜索错误推断“不存在服务”。旧 WebsiteManager/useArchive/backend 均已按真实源码补查。
4. 一次 Git diff 在 P 根使用 APP 相对路径，输出为空；重做 APP 显式工作目录下的准确 status/diff，完整读 GRV 当前 diff，并确认其余首批相关生产叶没有本工作树 diff。未把空结果当干净证据，没有 Git 写操作。
5. 读取相关共享 ledger 时误在 APP 工作目录给 P 相对路径，失败后从 P 正确读取 ERR-064～068。没有修改共享 ledger、CURRENT 或队列。

本轮没有执行生产/测试/工具写入，没有运行门禁或 GUI；上述均为只读探索与报告路径纠正。
