# 引擎、菜单与分类选择器实机任务错误记录

完成：2026-10-29 00:38 Asia/Shanghai；owner：/root/terra_menu_r4_and_runtime；deliveryId：9dc23f88-e811-458d-a998-c86b255091eb。

1. 首次应用启动日志误命名为 terra-engine-menu-runtime-20261028-app.log，未使用原 terra-menu-r4-runtime-20261028 私件前缀。日志已经产生并通知 main，main 明确准许保原路径；没有移动、覆盖或删除原件，后续私件均用原前缀。
2. Windows 文件选择器的文件名控件 set_value 报 element 449 is not available in cached app state for electron.exe，未发生输入。重新观察后通过可见文件夹导航和真实文件类型选择完成，不将控制工具问题称为产品失败，也未写数据库绕过。
3. ONS 初版及修正版各一次应用启动均未观察到 token；独立诊断仅一次，PowerShell 记录 0/空 stdout/stderr，未捕获诊断 PID。未追加重复运行或推断成功。原日志和两份不同 fixture 保留。
4. KRKR 运行中右键“启动游戏”出现强制结束确认；已选择取消。文件夹右键“在当前页展开”后即时及紧随观察未见子卡，普通展开冷启正控制可见；不重复同右键。
5. 分类选择器窄窗尝试：系统菜单快捷键未改变尺寸，直接拖动后截图宽度仍 1188；未把该尝试当窄窗通过。只有一条分类，无长列表滚动证据。
6. 一次读取旧大型 JSON 时输出被截断；另一次 rg 从 APP cwd 同时引用不存在的 deepseek-tasks 路径报 os error 2。随后定位项目根并以现有 helper 的小字段、准确路径补读；未将截断或不存在路径当证据。
7. 请求刷新已正常退出的 KRKR/Electron 窗口分别返回 window not usable / no screenshot targets；随后用指定 PID 和 launcher/log 检查退出，不再对失效窗口输入。