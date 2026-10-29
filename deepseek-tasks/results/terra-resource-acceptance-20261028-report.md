# 低高度资源页与导航独立验收记录

日期：2026-10-28。owner：`/root/terra_resource_acceptance`；parent：`01a16425-eb5d-7801-a4df-5d155ae7e774`。本批为限定验收，不修改生产、测试或工具。结论是 **部分通过，整体验收 NOT VERIFIED**。

## 已核对的既有门禁

- 导航 JSON：4 个 spec、37/37 通过；资源 JSON：9 个 spec、219/219 通过，均为此前 main 所跑。本任务核对原始 JSON，没有重跑未变化测试。此前 main 报告/当前状态记载 types exit 0；APP renderer Build 日志显示 `built in 6.65s`，当前状态记载 exit 0。构建产物 `dist/index.html` 与该 Build 日志时间相邻。不是本任务新跑的 types 或 Build。
- 最新完整 portable-r8 原始 JSON：813 个 spec 文件、12125 项，其中 11984 通过、24 失败、117 pending，`success=false`。它不能算全量通过，也不能用后续局部通过减算成新全量结果。
- main 已审 APP/N 对应实现一致；本任务复核 APP 中低高度 CSS、资源滚动元素 resolver 及 capture/restore 的连接位置。源码与受控测试不能代替真实标签切换。

## 本轮真实窗口与观察

在原指定 APP `C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager`，用指定 clean Electron 29、`--prod` 和独占 W 的 `temp-data`、`chromium` 启动。启动日志显示临时数据根和 APP dist；PID 42632、启动器 PID 17508、端口 49323。使用当次 `list_apps` 返回的唯一窗口 133412，未沿用历史窗口 ID。系统窗口菜单调整后实际截图宽 802、高 794；helper 回读原始 CSS viewport 800×763。GPU 日志为 d3d11/nvidia。目标是 `#/novels`，4 条合成小说；本轮读取的根状态是 **B、light、frosted**，不是 B dark。截图仅在操作时 inline 显示，没有保存截图文件或图像数据。

**PASS，限定于本实例的 200% 物理滚轮路径：**实际 factor 2、CSS viewport 400×381。主列顶部看到范围与工具栏；从工具栏空白处向下物理滚动，先后观察首张长标题卡片的上、下部分及末卡 `QA-夜色书签-近期活动样本` 的封面部分和标题，再看到完整单页分页，随后反向回到范围和工具栏。另一轮从分页位置反向滚动后再向下返回底部。四条数据只有一页，上一页/下一页为禁用状态。

顶部、底部两轮独立 helper 采样均在同一 APP/route/窗口及实际 200% 下：主列 `overflow-y:auto`、clientHeight 239、scrollHeight 1927，scrollTop 分别 0 和 1688；底部分页 rect top 276、bottom 381.5，落在实际可视高度 381.67 内。外层 document 的 client/scrollHeight 均为 381，外层 frame main 的 scrollTop 为 0，未见页面随同漂移。该只读采样缺 `.resource-content` 和所有卡片祖先字段，不能单独证明其余命中区域、每张卡片所有裁切祖先或所有业务动作。

**PASS，限定缩放读数及恢复：**100/125/150/200 目标 factor 分别为 1/1.25/1.5/2，对应 viewport 800×763、640×610、533×509、400×381；每次回读恢复 factor 1、level 0、800×763，helper/server exit 0，cleanup confirmed。100% 时主列 computed overflowY 为 hidden；此项没有测量旧内层 `.resource-content`。100/125/150 没有逐项人工视觉和操作矩阵，不能升级为这些比例的视觉通过。

**导航部分观察：**在 B light/frosted、200% 打开导航后，Tab 看到主页和资源开关两个焦点轮廓；点击分类收起后侧栏变为图标列。工具的 focused_element 只返回文档，不能据此证明收起后的焦点回归。未完成 Tab/Shift+Tab 至最后分类、资源库及分类中心。此前 main 的 B dark/frosted 200% 滚轮到底及分类中心点击有独立旧证据，本任务没有重复冒充为新观察。

## FAIL 与未验证

- 本轮所执行的上述限定资源滚轮路径未观察到产品失败；不代表完整产品通过。已核对的旧全量 portable-r8 为失败，见上。
- **NOT VERIFIED：低高度文件夹标签各自滚动记忆。**本轮打开小说筛选面板，明确显示“当前页面没有文件夹”；因此没有两个文件夹标签及各自可滚动内容，未创造或移动夹具来凑通过。受控 219 项中的相关用例不能代替此真实交互。
- **NOT VERIFIED：导航末项完整键盘链、Shift+Tab 回程、收起/overlay 关闭后的焦点恢复和焦点环完整裁切。**本轮只到前两个焦点。
- **NOT VERIFIED：多页上一页/下一页/跳转及集合变化；末卡动作/右键、文件夹展开末项；640/641 边界；PageDown/Up、筛选/详情关闭及焦点；A/B/D、light/dark、ordinary/frosted 完整矩阵、宽中窄与 FolderWindow 组合。** B dark 资源主列本次未验；不得从 B light 推定。

## 证据与清理

- `terra-resource-acceptance-20261028-resource-200.json`：顶端逆向回归及 200% 恢复；`terra-resource-acceptance-20261028-bottom-200.json`：分页底部及滚动主列几何；`terra-resource-acceptance-20261028-nav-200.json`：导航观察对应的 200%/恢复；`terra-resource-acceptance-20261028-zoom-{100,125,150}.json`：各比例读数及恢复。这些 JSON 已移除图像数据，helper 的 `status=pass` 仅指观察工具完成，不是视觉或业务整体验收。
- 窗口关闭后应用仍驻留托盘；对本次拥有的启动会话发送 Ctrl+C 后该会话返回 exit 1，不能称应用正常退出码 0。随后按本次 PID/命令行复核，启动器、Electron 和本次 helper 进程均不存在，49323 无监听。额外发现一个由 Codex app-server 启动的独立 `chrome-devtools-mcp.js` PID 43100，创建于本轮启动前；归属和连接活动未确认，未终止它。没有按名称批量终止、删除目录或接触真实 SaveData/Backups。
- 本轮错误及处理见 `terra-resource-acceptance-20261028-errors.md`；仅本报告、错误文件、受控 JSON 和自身唯一回执写入，未改 CURRENT、队列或共享 ledger。
