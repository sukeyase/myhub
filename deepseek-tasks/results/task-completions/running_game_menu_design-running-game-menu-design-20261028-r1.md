# 运行中资源右键语义设计交付回执

- deliveryId: 54b3d024-22ab-4e02-9e7b-f745e8d14b6c
- actualTaskName / owner: `/root/running_game_menu_design`
- actualAgentId: 当前协作运行可用身份为上述 canonical task path；不伪造独立threadId
- sourceThreadId: 不适用；本子智能体无独立用户可见threadId
- parentThreadId: `01a16425-eb5d-7801-a4df-5d155ae7e774`
- completedAtUTC: 2026-10-28 15:52:00 UTC
- stopWrites: true；设计/errors已收口，本回执唯一且不可变
- status: SOURCE_DESIGN_ONLY
- report: `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/running-game-menu-design-20261028.md`
- errors: `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/running-game-menu-design-20261028-errors.md`

事实：已核game/soft静态launch菜单与普通/locale处理器运行态转终止确认的语义错配；现BaseView叶子快照和adapter当前实例门禁存在，应保留。设计为真实launchExecutable资源运行中投影terminate/stop/强制结束文案，游戏运行中隐藏locale；旧菜单状态变化拒绝且菜单只启动意图不能跨异步路径解析转成终止确认；菜单终止确认前核原资源与既有pid/startTime快照，不扩native会话协议。

后续建议APP/N各六叶：GenericResourceView、四语言common.json、新running-resource-context-menu.spec.ts，共12个物理叶。必须等reader_action_impl实际停写后main审并串行激活唯一Luna writer；不改稳定dist、共享默认卡片启停、ResourceActionHandlers、BaseView/adapter/game-running或B2生命周期协议。

实际只读当前权威、相关源码/diff和私报；仅写上述设计/errors与本回执。未运行tests/types/Build/GUI/native/工具脚本，未操作端口/进程，未访问真实SaveData/Backups，无下载/安装、无派生agent，未写生产/tests/tools/shared。实施、受控、真实验收全部NOT VERIFIED；Terra首反例来自parent与现ledger，未冒称本人实测。
