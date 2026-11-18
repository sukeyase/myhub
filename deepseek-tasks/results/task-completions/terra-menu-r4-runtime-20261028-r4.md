# 引擎、菜单与分类选择器实机回执

- deliveryId：9dc23f88-e811-458d-a998-c86b255091eb
- taskId/owner：/root/terra_menu_r4_and_runtime（协作子任务）
- sourceThreadId：未暴露独立 threadId；未创建新对话
- parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774
- completedAt：2026-10-29 00:38 Asia/Shanghai
- stopWrites：true；本任务交付后退休
- 结果：PARTIAL / FIX REQUIRED。KRKR x64 自有脚本 token、正常退出与冷启次数/时长限定通过；ONS 首版与 R2 应用启动均未观察到 token，独立一次诊断记录 LASTEXITCODE 0、空输出，原因未定。
- 实机缺口：运行中的游戏右键“启动游戏”弹强制结束确认，已取消；文件夹右键当前页展开后未见子卡，冷启后普通展开显示子卡，folderId 未获。
- 已观察：游戏/小说收藏筛选与取消、详情和编辑取消；B/dark/frosted 及 ordinary 选择器有界视觉/计算值，小说分类与文件夹归属冷启仍在。
- 清理：两次 Electron/launcher 正常 exit 0，49323 无监听，owned QA 根保留；未重试此前被拒绝删除的临时根。
- 未验证：ONS 内容成功及退出/计时、缺工具/脚本完整反例、重复启动竞态、其他类型/媒体容器、窄窗/长列表滚动、完整主题与 Windows 打包。
- report：C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-menu-r4-runtime-20261028-runtime-report.md
- errors：C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-menu-r4-runtime-20261028-runtime-errors.md
- evidence：C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-engine-menu-runtime-20261028-app.log；原前缀 reopen.log、ons-r2-diagnostic.log、picker-observations.json；截图仅 inline。