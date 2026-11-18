# 所有资源右键 R4 夹具修正错误记录

日期：2026-10-28；owner/taskId：`/root/menu_r4_fixture`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`；deliveryId：`9a2f8fd6-efb4-4218-b0df-b36bbce1d7ae`。

- 首次读取 Skill 时使用了错误的用户级路径；文件不存在且没有写入。随后按技能清单从仓库 `.agents/skills/awesome-bug-fix/SKILL.md` 读取完整内容，并遵守项目覆盖规则。
- 两次较大的补丁因上下文不匹配被 `apply_patch` 原子拒绝，没有产生部分编辑；改为按精确上下文分段修改。
- 初始 `git diff --no-index` 仅作 APP 与 N 目标叶对照；其 CRLF 提示是 Git 的读出提示，未改动文件。最终两对叶均已同步并完成 ordinal 文本相等检查。
- 未运行测试、类型检查、Build、GUI 或 Electron；未改共享错误台账。未发现产品缺陷或范围外写入。

## R4 类型窄补

2026-10-28 23:00 Asia/Shanghai；owner/taskId：`/root/menu_r4_fixture`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`；deliveryId：`6b76e03e-66f9-4301-a50c-82771e5ccbcf`。

- 按首次 tsc 原文定位到 BaseResources 静态类型缺少 AudioFolder 专属 `artist`；依据实际 AudioFolder 类和 `useResourceCRUD` 的 Partial<T> 草稿合同添加精确类型，没有放宽断言或改生产。
- APP/N owner spec 同步后文本相等；未执行任何门禁或运行检查。首失败保持原件，待 Terra 再验。

## R5 favorite 多挂载夹具修正

2026-10-28 23:09 Asia/Shanghai；owner/taskId：`/root/menu_r4_fixture`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`；deliveryId：`52cbc36a-1a14-4185-a1f7-35c18fd7a31c`。

- R5 首失败前两 receiver 与 sender 使用了不一致的 FilterSidebar stub 策略。只读核 Vue Test Utils 按 mount 设置模块级 VNode transformer、runtime 后续创建使用最近设置的 transformer；静态因果与失败顺序相符。
- 三个同用例挂载现统一显式使用真实 FilterSidebar，helper 改由 sender 根 DOM 定位；真实按钮 click 保留。未执行门禁；未发现产品缺陷或范围外写入。

