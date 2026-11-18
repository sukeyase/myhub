# 所有资源右键 R4 夹具修正报告

日期：2026-10-28；完成时间：22:51 Asia/Shanghai。owner/taskId：`/root/menu_r4_fixture`（协作子任务）；独立 sourceThreadId 未向子任务暴露；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`；deliveryId：`9a2f8fd6-efb4-4218-b0df-b36bbce1d7ae`；stopWrites：`true`。

## 授权与范围

按 `CURRENT-STATE.md` 2026-10-28 R4 激活，仅改动并同步以下两叶：

- APP `.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager/src/tests/desktop-rebuild/all-resource-context-menu-owner.spec.ts`
- APP `.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager/src/tests/desktop-rebuild/all-resource-context-menu-favorite.spec.ts`
- 对应 N `.grm-workspaces/node-current-20261023/green-resources-manager/src/tests/desktop-rebuild/` 下同名两叶

没有改生产代码、其他测试或工具。原 R3 报告、错误记录、首失败日志和 JSON 未改。APP 中两测试叶在本轮开始前已显示为未跟踪文件；保留此状态。N 位于被根 `.gitignore` 忽略的工作区目录。

## 修正

1. **AudioFolder 编辑草稿**：依据 `useResourceCRUD.showEdit(item)` 的既有 `{ ...item }` 草稿以及 GRV 向实际编辑对话框传入草稿的路径，移除错误的草稿/原对象引用相等要求。保留实际 `AudioFolder` 类断言，并验证草稿 id、名称、描述、artist 和实际表单字段。取消后验证原 AudioFolder 仍为页面原目标、业务字段未变，整页及单资源保存均未发生。既有同 id 替换的编辑/删除保护测试未放宽。
2. **仅收藏筛选状态**：收藏贯通用例仅为 sender 挂载真实 `FilterSidebar`；其它夹具仍使用原 stub。通过筛选组中真实“仅看收藏”包含按钮触发 FilterSidebar → GRV 的既有事件链开启筛选，验证选中状态。取消收藏后继续验证筛选仍开且 MediaCard 消失，再通过同一真实按钮关闭筛选并验证 MediaCard 恢复，之后继续原有 missing-db-row 与 stale A/B 反例。

missing-row 的 favorite IPC 调用、无广播、未写入缺失行及单错误 toast 断言保留；stale A→B 的零 IPC、B 状态不变和数据库仍 false 断言保留。未 mock 过滤或收藏业务，也未删除这些断言。

## 核对与未验证

- 只读源码确认浅复制与真实筛选组件/事件链；修正前审阅差异只涵盖本报告所述合同与测试入口。
- APP/N 两个文件以 ordinal 文本比较相等。
- 未运行 Vitest、TypeScript、Build、GUI、Electron 或其它门禁；本任务不产生通过/验收结论。R3 的 90/92 与两项首次失败保持原状，等待 Terra 独立复验。
- 未访问真实 SaveData/Backups；未进行 Git 写操作、安装、下载或清理。

## R4 类型窄补

2026-10-28 23:00 Asia/Shanghai；owner/taskId：`/root/menu_r4_fixture`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`；deliveryId：`6b76e03e-66f9-4301-a50c-82771e5ccbcf`；stopWrites：`true`。

Terra 首次 N tsc 的两条 TS2339 指向 owner spec 的 `artist`。按真实源，`PRODUCTION_RESOURCE_CLASS_MAP.AudioFolder` 映射至 `AudioFolder`，该类声明 `artist: ResourceField<string>`；通用 `makeResource` 返回 `BaseResources`，浅复制编辑数据则是 `Partial<T>`。本次只改 owner spec：导入真实 `AudioFolder`，用 `AudioFolder.fromJSON` 建立 typed fixture，将实际对话框的浅复制草稿标为 `Partial<AudioFolder>`。保留 artist 值、表单字段、原目标取消保护和零写断言；未引入 `any`，favorite spec 未改。APP/N owner spec 已同步并 ordinal 文本相等。

未重跑 TypeScript 或任何测试/Build/GUI/Electron 门禁；因此没有确认两条诊断是否消失或业务测试是否通过。保留 Terra 首次 types.log 及原有 R1 receipt。

## R5 favorite 多挂载夹具修正

2026-10-28 23:09 Asia/Shanghai；owner/taskId：`/root/menu_r4_fixture`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`；deliveryId：`52cbc36a-1a14-4185-a1f7-35c18fd7a31c`；stopWrites：`true`。

R5 首次验证 types0、owner 6/6；favorite 贯通在 real FilterSidebar 定位失败，后续筛选/反例尚未执行。源审支持 fixture 根因：favorite 用例先以实际 FilterSidebar 挂载 sender，随后两个 receiver 通过默认选项 stub 该组件；sender helper 在这些挂载之后按组件名查找。当前 Vue Test Utils 每次 mount 都调用 `Vue.transformVNodeArgs(createVNodeTransformer(...stubs...))`；Vue runtime 将 transformer 放在模块级 `vnodeArgsTransformer`，后续 VNode 创建使用最近一次安装的 transformer。因此 receiver 的 stub 配置可能作用于之后 sender 的重新渲染，使按组件实例名定位不稳定。这与 R5 实际失败顺序相符，属于测试夹具跨挂载配置干扰，不是生产行为证据。

仅修改 favorite spec：三个同一贯通用例的 GRV mount 均显式选择真实 FilterSidebar（`FilterSidebar: false`），使三次挂载的该组件策略一致；辅助函数改由 sender 根 DOM 的 `.filter-sidebar` 查找。真实“仅看收藏”按钮的 include click 和 GRV 筛选事件链保留。九类 leaf、DB、广播、filter 状态、missing-row、stale A/B 断言未删减、替换或 mock。APP/N 该 spec 已同步并 ordinal 文本相等；owner spec及其他文件未改。

本次未运行 tests、TypeScript、Build、GUI 或 Electron。R5 原始日志和 JSON 保留，尚未确认该修正的运行结果；不据此宣称测试通过或产品缺陷。

