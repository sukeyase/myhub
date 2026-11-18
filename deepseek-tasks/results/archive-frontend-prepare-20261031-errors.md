# Archive 前端只读准备错误记录

2026-10-31 Asia/Shanghai；owner /root/archive_frontend_prepare；parent 01a16425-eb5d-7801-a4df-5d155ae7e774。

1. 初始宽泛 rg --files deepseek-tasks 输出截断；改用准确筛选目标文件，未以截断结果推断完整清单。
2. functions.exec 环境没有 crypto 全局对象，生成 receipt ID 的尝试失败且没有文件副作用；随后用 PowerShell GUID。
3. 首次文档写入尝试因 JS 模板字符串内反引号导致解析失败，apply_patch 未执行、没有文件副作用；随后用不含模板反引号的内容重试。

共享错误 ledger 的精确 archive 搜索无匹配条目，未写 shared ledger。未运行 Git、测试、types、Build、GUI、Electron、压缩工具或 native 程序；未访问真实 SaveData/Backups；未改生产/tests。
