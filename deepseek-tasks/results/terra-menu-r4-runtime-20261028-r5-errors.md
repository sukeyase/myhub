# R4 类型修正后复验错误记录

日期：2026-10-28；owner：/root/terra_menu_r4_and_runtime；deliveryId：303025b1-50f3-4778-bb01-073a826fbc63。

- N tsc 修正后一次 exit 0；两完整 spec 首次 8/9，favorite 贯通在查找 FilterSidebar 时失败。原始 r5-tests.log/JSON 保留，后续断言未到达；未重复运行，未 Build 或改产品/tests/tools。
- 只读诊断时一次合并结果超显示预算，且错误猜测 LibraryPageFrame 所在目录导致 rg os error 3；后以 rg --files 找到 library-shell 位置并对关键 GRV/FilterSidebar 及测试源码分段补读。未将截断或不存在路径作为产品证据。
- 复用已有 owned 临时根。先前自动审批拒绝删除该根，本轮未尝试相同清理，也未变更路径绕过；根保留，观察无 SaveData。