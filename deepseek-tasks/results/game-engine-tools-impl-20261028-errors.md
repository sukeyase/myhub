# B1 引擎工具实施错误记录

日期：2026-10-28（UTC）  
owner：/root/game_engine_tools_impl  
parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774

- 起步时把多个文档、提示索引和设计合并到一次大输出，内容被截断；随后逐份精确读取，并完整读取设计报告。未把截断文本当作完整依据。
- 一次把游戏字段类型猜到 src/class/game.ts，该路径不存在；随后定位到 src/configs/resources/game.ts 与 src/configs/resources/base/FormField.ts。只有只读路径查询失败，没有写入不存在的文件。
- 一次对整个 APP 状态和共享错误台账做了过宽搜索，输出过大截断；随后改为授权叶与当前专题段查询。未更改共享 ledger。
- 初次对 gameLaunchConfig.ts 使用了删除补丁后才重建文件；源原文件在本任务前为干净状态，我按已读内容立即重建 V1 原有结构并加入 V2，最终 diff 为增量；后来将行尾恢复为 CRLF，并同步验证 APP/N 一致。未修改其它文件作为恢复手段。
- 曾把 SettingsView.vue 的成功快照错误描述为对象展开丢 adapterId。main 审读确认 profile spread 本身会保字段，实际缺陷是硬编码 version=1 造成 V2/V1 非法组合；最终只把提交快照的 version 改为 candidateCopy.version。
- 一次向协作工具传入了无效目标别名，消息未送达；随后改用明确 parent task 路径发送。没有发给外部用户或第三方。

无测试、类型检查、Build、GUI、解释器或其它门禁失败；本任务没有执行这些动作。没有向共享错误账本追加内容。
