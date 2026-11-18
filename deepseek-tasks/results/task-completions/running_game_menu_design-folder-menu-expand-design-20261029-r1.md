# 文件夹菜单当前页展开窄设计回执

- deliveryId: f11a1b42-ba25-4931-bc4d-59d24d509882
- actualTaskName / owner: `/root/running_game_menu_design`
- actualAgentId: 当前协作可获得的实际身份为上述canonical task path
- sourceThreadId: 不适用；本子智能体无独立用户可见threadId
- parentThreadId: `01a16425-eb5d-7801-a4df-5d155ae7e774`
- completedAtUTC: 2026-10-28 16:35:01 UTC
- stopWrites: true；私有设计/errors已收口，本回执唯一且不可变
- status: SOURCE_DESIGN_ONLY
- report: `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/folder-menu-expand-design-20261029.md`
- errors: `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/folder-menu-expand-design-20261029-errors.md`

事实：已核右键expandFolderInline调用旧useInlineFolderExpansion.forceExpandFolder，但可见template只读新folderTree的isExpanded/expandedIds/childrenCache。最小生产仅GRV该菜单分支：未展开转handleFolderRecToggle，已展开直接返回；不无条件toggle、不经过可能打开window的handleFolderClick。保新树现owner/slot水合/cache保存及workspace schema；不删除或重构旧展开系统。

后续建议APP/N各GRV同一生产叶与新tests/desktop-rebuild/folder-menu-expand-inline.spec.ts，共4物理叶。可在reader实际停写、main审交付后，与运行态菜单交同一Luna writer串行集成；本件不授源码写权。测试必须真实folder卡→BaseView/FunContextMenu DOM选择→新树孩子可见，涵盖重复展开幂等、window偏好显式覆盖、nested/旧folder对象及错误负控制；现有直接folderTree.expand测试不能覆盖菜单接线。

实际只读权威、源码、相关Git diff/测试和ledger尾部；仅写上述report/errors与本receipt。未运行tests/types/Build/GUI/native/工具脚本，未连接端口或操作进程，未访问真实SaveData/Backups，未下载安装/派生agent，未改production/tests/tools/shared。实机现象仅来自parent，不冒称本人重现；实施、修后受控及真实GUI全部NOT VERIFIED。
