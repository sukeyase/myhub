# 2026-10-31 互斥夹具与类型修复 R1

- 时间：2026-10-31 01:35 Asia/Shanghai
- 实施任务：`/root/oct31_fixture_types_fix`
- parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`
- 状态：四叶实现并同步完成；等待 Terra 验证。未自验，不代表测试或类型检查通过。

## 授权范围

只改 APP 与 N 下的四个测试叶：

1. `src/tests/media-group-novel-action-owner.spec.ts`
2. `src/tests/desktop-rebuild/folder-current-exit-owners.spec.ts`
3. `src/tests/desktop-rebuild/grv-text-reader-exit-owner.spec.ts`
4. `src/tests/desktop-rebuild/folder-menu-expand-inline.spec.ts`

未改生产代码、`resource-reader-action-contract.spec.ts` 或其他测试/工具文件。

## 首证与根因

已读取 `terra-combined-oct31-20261031-report.md`、`types-first.log`、`types-first.json` 与 `tests-first.json`。原 types 首检列出 21 个错误：`folder-current-exit-owners` 1 个、`folder-menu-expand-inline` 19 个、`grv-text-reader-exit-owner` 1 个。首个组合测试结果为 17 个文件、139 项通过、12 项失败；其中媒体组 spec 的 10 项全部在 `mountGameGroup()` 调用真实 `toggleViewMode()` 时因 fixture 未提供 `onMediaGroupsChanged` 而中断。

- 媒体组：真实 `useMediaGroups` 会调用 `window.electronAPI.onMediaGroupsChanged` 并在 `onUnmounted` 调用返回的 disposer。preload 实现通过注册 listener 并返回 `removeListener` 清理函数。原测试 API 缺失该方法，因此十个 case 尚未到其后续业务断言。
- 阅读器两个夹具：`SyntheticNovel` 明确列出资源字段，但合成 API 按实际写接口将源行保存为 `Record<string, unknown>[]`；类型没有索引签名，导致 `SyntheticNovel[]` 无法赋给记录数组。该错误不涉及数据转换；现有副本/克隆行为须保留。
- 文件夹菜单：`FolderFixture.wrapper` 被显式写成默认 `VueWrapper`，抹掉 `mount(GenericResourceView)` 推断出的组件公开实例类型，产生 19 个字段访问错误。该 spec 原首测 3/3 通过；这是测试 helper 的类型表达缺口。

## 修复

- 媒体组夹具现在实现类型正确的订阅 API：注册 callback 到本地 listener 集合，返回会移除同一 callback 的 disposer，并记录注册/释放次数。首屏组加载后断言 listener 已注册且仅有一个活动订阅；显式卸载和 `afterEach` 断言所有订阅均释放且每个 disposer 恰好调用一次。被测 `useMediaGroups` owner 未被 mock；合成源行和 API 的 JSON clone/save 语义没有改变。
- 两个 `SyntheticNovel` 接口现在扩展 `Record<string, unknown>`，让 fixture 行符合既有 API 类型合同；没有添加 `any`、断言绕过或运行时映射。
- 菜单 fixture 使用 type-only 的 `GenericResourceView` 类型，并将 `FolderFixture.wrapper` 精确标成 `VueWrapper<InstanceType<typeof GenericResourceViewComponent>>`，保留 `mount()` 的公开实例类型推断。

## 同步与验证边界

四个 APP 叶已复制到精确 N 目标叶；同步后四个文件均逐行一致（媒体组 780 行、文件夹当前 owner 949 行、GRV 文本 owner 1247 行、文件夹菜单 543 行）。N 同步前的四叶差异已检查：两份既有 owner spec 只差本次接口类型扩展，菜单 spec 只差本次类型导入/返回类型，媒体组差异对应本次订阅 fixture/生命周期记录与断言。

按授权，本任务没有运行 tests、TypeScript、Build、GUI、native 或派生检查；未作 Git 写操作。原始首失败报告与日志保持不变。下游是否清除 21 个类型错误、媒体组十项是否越过缺失 API 后通过，以及相关 reader suite 结果，均待 Terra 验证。`resource-reader-action-contract` 的两项失败保持原 owner 范围，不在本任务中修复或复验。

## R2 窄修（2026-10-31 01:47 Asia/Shanghai）

Terra R2 报告剩余一条 TS2554：`media-group-novel-action-owner.spec.ts:627` 调用 `unmountOwned(wrapper)` 少传 `store`；同文件 helper 定义为 `unmountOwned(wrapper, store)`，且另外两个调用点已传入 `store`。仅将该调用改为 `unmountOwned(wrapper, store)`，没有改变 helper 协议、断言或业务代码。该单叶已从 APP 同步到 N，二者同步后逐行相同（780 行）。按授权未运行 tests、TypeScript、Build、GUI、native 或派生检查，也未作 Git 写操作；Terra 后续验证仍待执行。

## R3 oracle 更正（2026-10-31 01:51 Asia/Shanghai）

根据 main 提供的 Terra R3 结果，types 为 0；5 个 spec 共 33/34，唯一失败是 Game 对照的 activity `resourceType` 期望写成 `game`，实际为 `games`。参数化对照现新增 `expectedActivityType`：Game 使用 `games`，Video 使用 `video`，activity 断言读取该显式字段。组模型仍使用 `memberType` (`game`/`video`)，未调用被测 normalize 函数生成期望；身份、page、action、reader 及其他断言不变。仅该 spec 已同步至 N，780 行逐行一致。没有运行门禁；后续结果待 Terra 验证。
