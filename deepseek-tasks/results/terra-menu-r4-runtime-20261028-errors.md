# R4 菜单门禁任务错误记录

日期：2026-10-28；owner：/root/terra_menu_r4_and_runtime；deliveryId：cc2445d3-6144-4d9f-8d11-d3035e2aa9fa。

1. 只读准备时两次合并输出超过显示预算；改为按实际文件分段读取，不把截断输出当完整证据。
2. 一次 rg 将 Windows 字面通配符作为文件路径导致 os error 123；随后用发现的准确文件路径读取 vite.config.js 等。未写文件或运行门禁。
3. N 首次 tsc 退出 2，owner spec 的 479、494 行各有 TS2339；首输出保存在同前缀 types.log。按红灯边界未跑两个 spec 或 Build，未自行改源。
4. 本任务新建的隔离临时根完成路径、归属、无重解析点和无 SaveData 核对后，拟递归删除该根；exec_command 自动审批返回 blocked by policy，删除未执行。根和 Node 编译缓存保留，未换工具或路径重试。没有清理历史目录。