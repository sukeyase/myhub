# 运行中可执行资源的右键语义窄设计

2026-10-28；owner `/root/running_game_menu_design`；parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。状态：SOURCE_DESIGN_ONLY，未实施、未运行门禁、未独立验收。本件只细化公共右键现有问题，不新增产品阶段。

P = C:/Users/34036/Desktop/codex/GreenResourcesManager。
APP = P/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager。
N = P/.grm-workspaces/node-current-20261023/green-resources-manager。

## 1. 已核事实及证据边界

- main 转交的 Terra 实机反例：稳定 dist `main-WidYEd2l.js` 的 KRKR 运行 PID 17028 时，右键仍显示“启动游戏”，点击进入强制结束确认；已取消，未终止。本任务未操作 GUI、端口或该进程，也未把 parent 提供的事实改称本人实测。共享 ledger 2026-10-28 末条也已登记同反例。
- 当前 APP `game.ts:233–236` 固定 `launch/play/启动游戏` 和 `launchWithLocale/website/转区启动`；`soft.ts:147–162` 固定 `launch/play/启动软件`。全 resources 配置检索只这两类使用 `launchExecutable`。游戏详情已有 `terminate/stop/结束游戏` 的 runningAlternative（约398）；本批保卡片和详情原约定。
- `ResourceActionHandlers.ts:327–331` 的普通启动和 `440–444` 的转区启动都在已运行时调用注入的终止确认，再返回 `ALREADY_RUNNING`。因此不是未接线，而是明确启动文案实际进入终止路径。
- GRV `handleContextMenu`（本次读取约7837–7898）已按每张卡的真实登记类递归克隆配置，处理小说/收藏/分类/文件夹归属；尚无运行态投影。`supportsRunningTracking` 取页面类（约1865），不能把它当混合行的菜单能力。运行状态应复用既有 `isResourceRunning` 与 `gameRunningStore.getRunningGame`，不增第二份运行 store。
- BaseView 约360–408 已保当次菜单和原资源引用，只接受当次真实叶子，先消费后 emit；adapter `onContextMenuClick` 约185–205 再核当前实例。GRV 执行链继续向 `executeActionHandler` 注入当前性；后者在路径守卫完成、进入具体 handler 前检查 `context.isCurrent`（约261）。这些实际守卫保留，不复制或绕过。
- 当前终止确认只持 `resourceToTerminate`；确认后按资源路径调用既有 terminate API。现有 store 可读 `pid/startTime`。这里能增加前端菜单目标失效保护；不能宣称解决 native 原子会话身份、PID重用或 wrapper-child 归属。
- 已读 CURRENT、WORKFLOW 最新分工、INDEX 当前覆盖、MASTER §5.3/§7、当前公共菜单设计/R3/R4私报、相关 ledger 末段和相关 Git diff。GRV/ResourceActionHandlers/novel 的 reader writer 正在写；本件行号仅是读取定位，后续应按方法名重新定位，不能用本文整文件旧快照覆盖。

## 2. 最小可见合同

只在真实登记类的 `actionConfig.handlerName === 'launchExecutable'` 时应用下表；当前对应游戏、软件。先投影此状态，再保现有收藏插入、分类、文件夹、详情、编辑等顺序。不得改静态配置对象或菜单树共享对象。

| 实际资源/打开菜单时状态 | 菜单 key / 图标 / 文案 | 点击意图 |
| --- | --- | --- |
| 游戏，未运行 | `launch` / `icon:play` / 既有“启动游戏” | 只请求启动；仍经原路径/配置/压缩包/失败守卫 |
| 游戏，未运行 | `launchWithLocale` / 既有图标和“转区启动” | 只请求既有转区启动；不在本批实现 B4 参数/cwd |
| 游戏，运行中 | 用唯一 `terminate` / `icon:stop` / “强制结束游戏…”替换 `launch` | 进入现有强制结束确认；省略号表示还有确认 |
| 游戏，运行中 | 不展示 `launchWithLocale` | 不把另一个“启动”标签保成第二个终止入口 |
| 软件，未运行 | `launch` / `icon:play` / 既有“启动软件” | 只请求启动 |
| 软件，运行中 | 用唯一 `terminate` / `icon:stop` / “强制结束软件…”替换 `launch` | 进入现有强制结束确认 |
| 图片、漫画、小说、音频、视频、网站、其他、媒体容器、资源文件夹 | 保其现有实际类型/能力菜单 | 不因同页有运行游戏或同 ID 就注入 terminate/locale |

不新增 disabled 菜单协议（当前 ContextMenuItem 无 disabled 字段），不添另一个“运行中”假动作，不改 A/B/D 菜单样式。若将来另一类接入 launchExecutable，须先有其明确资源名文案，不能沿用“游戏”。

## 3. 菜单快照与状态变化

1. 打开菜单只读取当前资源/所属 scope、规范类型/id 与运行状态。运行中时捕获既有 `pid/startTime` 作这一次前端目标的比较值；这是菜单快照，不是新 sessionId/权威身份。可由 GRV 局部快照表关联当次投影叶子，保公开 payload 形状；若使用 WeakMap，按现有原对象/`toRaw` 规则统一菜单叶引用，避免 Vue proxy 键失配。
2. 点击继续先经过 BaseView 当次叶子门禁和 adapter 当前实例门禁。A 被同 id/type 的 B 替换、换 scope、旧菜单叶、再次点击均不得重定向 B。不要改 BaseView/adapter 来旁路它们；本批只补运行状态比较。
3. 未运行时打开的 launch/locale，在点击前已变成运行中：消费旧菜单，零 launch/terminate IPC、零终止确认、零统计写；给一次“运行状态已变化，请重新打开菜单”。运行中的 terminate 在选择前退出或被另一 `pid/startTime` 替换也同样拒绝，不能自动改成启动或终止新一轮。
4. 不能只在 menu click 第一行查状态：原启动链会异步解析路径。菜单的 launch/locale 必须传递仅本次调用的“只启动”意图，直至具体 handler 的运行态分支；若路径解析期间已启动，仍只返回原 `ALREADY_RUNNING`，绝不弹终止确认。最小落点是 GRV 构建本次 ActionHandlerContext 时抑制该明确菜单意图的 `showTerminateConfirmDialog` 注入回调，并做一次状态变化提示；卡片/普通详情调用保现有默认切换行为。可复用既有 current 检查补准入，但不要把“尚未运行”永久混入成功后的 activity/source-current 判断，否则本次成功登记运行态后会误抑制合法成功记账。
5. 菜单 terminate 打开确认时保其捕获目标，确认前再核该资源仍当前且同一 `pid/startTime`。失效则关闭此确认、零 terminate IPC；取消清目标、零终止；不得让一个旧菜单确认终止后来重新启动的记录。只对这个菜单来源追加保护，保现有卡片启停行为与终止实现。
6. 成功、失败、取消、失效后清理本次菜单/确认附带目标；旧回调不得清空后来目标。复用既有组件生命周期与菜单消费路径，不加 watcher轮询、IPC listener、定时器或全局队列。前端校验与 native 实际动作间的原子竞态不在本批作虚假保证，留 B2 正式合同。

## 4. 后续唯一 writer 的精确建议白名单

必须等 reader_action_impl 对共享 GRV 实际 stopWrites、main 审其交付后，再串行交一个 Luna writer；本文不是 ACTIVATE，也不请求当前 reader 停写。不修改已运行的稳定 dist 或 Electron 源。

以下每个相对叶仅允许在上述 APP、N 两根中成对修改/同步，共12个物理叶；main 激活时据当前内容再次确认。一文件一writer，保既有全部 dirty。

| 精确叶（相对于 APP 与 N） | 唯一用途 |
| --- | --- |
| `src/components/GenericResourceView.vue` | 运行态菜单投影、局部快照及当前性复核、菜单专属只启动意图、菜单终止确认旧目标保护 |
| `src/locales/zh-CN/common.json` | 新增下述4键，不改旧翻译 |
| `src/locales/zh-TW/common.json` | 同4键 |
| `src/locales/en/common.json` | 同4键 |
| `src/locales/ja/common.json` | 同4键 |
| `src/tests/desktop-rebuild/running-resource-context-menu.spec.ts`（新） | 真实 GRV/BaseView/FunContextMenu 公开卡片入口的定向行为测试，复用合成夹具；不复制整套业务 owner |

新增键为 `common.executableMenu.forceStopGame`、`forceStopSoftware`、`stateChangedTitle`、`stateChangedBody`。各语言文案：

| 语言 | forceStopGame / forceStopSoftware | stateChangedTitle / stateChangedBody |
| --- | --- | --- |
| zh-CN | 强制结束游戏… / 强制结束软件… | 运行状态已变化 / 请重新打开菜单后再操作。 |
| zh-TW | 強制結束遊戲… / 強制結束軟體… | 執行狀態已變更 / 請重新開啟選單後再操作。 |
| en | Force quit game… / Force quit software… | Running state changed / Reopen the menu before continuing. |
| ja | ゲームを強制終了… / ソフトウェアを強制終了… | 実行状態が変わりました / メニューを開き直してから操作してください。 |

`ResourceActionHandlers.ts`、game.ts、soft.ts、game-running.ts、BaseView、adapter、FunContextMenu 均不需要因本设计主动扩写：前者的共享默认启停保持，用 GRV 本次 context 区分意图；后者已有快照/当前性门禁。不改 package/native、preload/global.d.ts、game-process、后端统计和 session 协议。如果 writer 发现必须扩大叶子，先给实际阻断，main 审后另明确白名单，不能自行扩张。

## 5. 交给 Terra 的最小验证合同（本任务全部未运行）

- 定向真实入口：Game/Software 各未运行→菜单标签/图标/key→只调用正确启动 API；运行中→唯一 stop/force 文案→终止确认；取消零 terminate，确认只对原目标调用一次。游戏运行时 locale 消失，未运行的 locale 仍走原 handler；普通卡片运行中点击仍按原约定进入确认。
- 失效反例：菜单开后 false→true、true→false、同 id 同对象的旧运行→新 pid/startTime、同 id/type A→B、切 scope、旧叶/重复 click；并加一个 deferred 路径解析中 false→true 的 launch 和 locale 反例，断言零终止确认/IPC。已有正确启动/收藏/详情/编辑不能被过宽状态门禁拦截。
- 确认目标：菜单 terminate 确认开后退出/重开/同 id替换，确认零 terminate；取消再开 B 确认不会被 A 的收尾清空。此处仅前端快照测试，不宣称 native 会话原子性。
- 混合普通页、展开缓存或 scoped folder window至少选一个非页面默认类型的游戏/软件菜单正控制；其他资源、AudioFolder/VideoFolder和资源文件夹不误加运行项。验证静态配置未被动态投影污染，第二张卡能正常重开；四语言新文案均是字符串且无 raw key。
- writer 零门禁。停写后 Terra 用既有 Node 入口先 types 和新定向 spec，再按受影响调用链复核已有 `game-running-optional-confirm-guard.spec.ts`、`game-launch-config-context-integration.spec.ts`、`round23-resource-library-actions.spec.ts` 及 `desktop-rebuild/all-resource-context-menu-owner.spec.ts`、`all-resource-context-menu-favorite.spec.ts`；已有 BaseView snapshot 7例不改，有相关失败才扩大。APP Build 与后续 GUI 均由 Terra 串行，native 不重建、不用 pretest。
- 实机用新稳定构建和 owned 合成库，在实际 KRKR窗口仍运行时核“强制结束游戏…”/stop、locale隐藏、打开确认再取消且原进程继续；退出后重新开菜单恢复“启动游戏”。软件同类至少一条正控制；没有合法软件样本则逐项 NOT VERIFIED。GUI不通过文件名/PID存在猜窗口内容，保前述 `main-WidYEd2l.js` 首反例和未终止事实。完整九类公共菜单业务、B2/B3/B4、全A/B/D/缩放仍各自报告，不能由本窄修升级通过。

本任务只完成源码核对和可审设计。未运行 tests/types/Build/GUI/native/脚本、未启动或终止进程、未访问真实SaveData/Backups、未下载/安装、未派生agent、未写 shared/生产/tests/tools。
