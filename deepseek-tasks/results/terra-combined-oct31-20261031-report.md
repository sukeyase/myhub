# 2026-10-31 恢复组合首次验证

owner：`/root/terra_oct31_combined_gate`；parentThreadId：`01a16425-eb5d-7801-a4df-5d155ae7e774`。状态：`FIX_REQUIRED / BUILD_NOT_RUN`。这是本任务受控门禁结果；main 的综合审查、产品实机、完整阶段和最终交付均未完成。

## 准入和冻结

- 按 CURRENT 2026-10-31 新 ACTIVATE，读取工作流、INDEX/MASTER 相关部分、项目 Skill 规则、独立验收 Skill、reader/menu 和 ONS 实施报告/回执及 archive 修后报告；作者均报告 stopWrites。查询 results 和本任务 visualizations 的相关文件名、最近回执、owned 根及进程，没有发现暂停前同版组合的完整记录或仍运行的该组合 Node/Electron 进程；仅表述所查范围，不证明任何没有产出记录的进程从未启动。
- 先在 APP/N 逐字节比较 58 个相关叶：生产、配置、相关直接依赖、八份 reader/menu spec、两 ONS spec、archive 六叶、十个对照及配置；全部相等。证据为 `terra-combined-oct31-20261031-leaves.json`。随后对诊断所需的 `src/composables/useMediaGroups.ts` 和 `src/services/executeGuardedResourceAction.ts` 比较，也相等；不是对 APP/N 整棵目录的全量一致性结论。APP 目标叶 Git 状态、相关 diff 与实际源码已读，保留原 dirty 和未跟踪文件。
- 预先枚举 5 个修后 renderer spec、2 个 ONS spec、10 个直接启动/确认/ACK/重复启动/终止/统计对照，一次 Vitest 运行：见 `terra-combined-oct31-20261031-plan.json`。后几类对照涉及受修改的启动服务、终止菜单和 handler 的统计边界。没有重跑已绿 archive 39 项和三份未改 renderer spec；它们的旧结果发生于以前组合，不能当作当前源码完整回归通过。
- N 为 Node 24.15.0/ABI 137、Vitest 4.0.18、TypeScript 5.9.3；APP Electron 安装包版本 29.4.6，项目记录 ABI 121，未启动 Electron 核查 ABI。APP/N 已安装 Vue 和 reactivity 均为 3.5.27。N 与 APP 使用各自既有 node_modules junction；未重建/切换 native、安装或调用 npm pretest。
- 首次创建专属 `.grm-workspaces/terra-combined-oct31-20261031-owned`，TEMP/TMP/TMPDIR 指向该根，运行后保留其中的 node-compile-cache。renderer 使用合成 electronAPI/数据；ONS、direct/ACK/duplicate/termination 使用加载真实源码的受限 VM 和合成 fs/child/timer，statistics 使用内存回调。未打开真实 SaveData/Backups，未启动应用、GUI、游戏或引擎。结束后的进程查询未发现命令行关联本次 APP/N/owned 根的 Node/Electron 进程；未杀进程。

## 类型检查首次结果

在 N 直接执行 `node node_modules/typescript/bin/tsc --noEmit --pretty false`，2026-10-30T17:20:53.483Z 至 17:21:11.816Z，exit 2。完整首日志和元数据分别为 `terra-combined-oct31-20261031-types-first.log`、`terra-combined-oct31-20261031-types-first.json`。共 21 条诊断，均定位在测试文件：

- `desktop-rebuild/folder-current-exit-owners.spec.ts:336` 与 `desktop-rebuild/grv-text-reader-exit-owner.spec.ts:385` 各一条 TS2322：`SyntheticNovel[]` 赋给 `Record<string, unknown>[]`，接口缺字符串索引签名。这里是合成 source/page rows 的类型边界。
- `desktop-rebuild/folder-menu-expand-inline.spec.ts` 有 19 条 TS2339，位置 388–538，访问 wrapper.vm 上的 `items`、`folderTree`、`loadFolders` 或 `folders`，当前推断的 Vue 公共实例类型不包含这些字段。该文件实际运行 3/3 通过不能消除类型错误。

## 单次 17-spec Vitest 首次结果

在 N 直接使用现有 Vitest 入口，`run --no-cache --no-color --reporter=default --reporter=json`，2026-10-30T17:22:07.031Z 至 17:22:18.674Z，exit 1。首日志、JSON 和命令元数据分别为 `terra-combined-oct31-20261031-tests-first.log`、`terra-combined-oct31-20261031-tests-first.json`、`terra-combined-oct31-20261031-tests-first-meta.json`。共 **17 文件：15 通过、2 失败；151 项：139 通过、12 失败、0 pending**。JSON 中 34 suites 含嵌套 suite，不是文件数。

| 文件 | 通过 / 失败 |
| --- | --- |
| resource-reader-action-contract | 6 / 2 |
| media-group-novel-action-owner | 0 / 10 |
| desktop-rebuild/grv-text-reader-exit-owner | 8 / 0 |
| desktop-rebuild/folder-menu-expand-inline | 3 / 0 |
| desktop-rebuild/running-resource-context-menu | 3 / 0 |
| game-launch-engine-tools-execution | 52 / 0 |
| game-launch-invalid-config-handler | 12 / 0 |
| game-launch-direct-config-execution | 5 / 0 |
| game-launch-direct-config-boundary | 7 / 0 |
| game-process-start-confirmation-boundary | 5 / 0 |
| game-process-start-confirmation-supplement | 4 / 0 |
| game-process-launch-acknowledgement | 4 / 0 |
| game-duplicate-launch-reservation-boundary | 6 / 0 |
| game-duplicate-launch-contract-stage-a | 7 / 0 |
| game-process-owned-termination-contract | 7 / 0 |
| game-launch-statistics-save-boundary | 4 / 0 |
| game-launch-statistics-contract | 6 / 0 |

ONS 两份共 64 项和十份共享启动对照 55 项受控通过，不能代替官方引擎、应用 ACK 或 GUI/token 验收。此前取消确认按钮的首红，对应当前 `running-resource-context-menu` 文件 3/3；folder menu 3/3、TXT owner 8/8 同样仅为所断言的受控范围。

## 红灯只读诊断

1. 十个 media-group case 全部在 `mountGameGroup` 的 `vm.toggleViewMode()` 抛 `api(...).onMediaGroupsChanged is not a function`：测试的 `createGroupStore` 未提供此方法；实际 `electron/preload.js:453–456` 提供订阅并返回卸载函数，`useMediaGroups.ts:585–595` 会调用。它们在 `mediaGroupList` 和后续真实组菜单/reader 业务断言前中断。最早可确认的是合成接口缺口；修此缺口后会出现什么结果尚未验证。
2. `resource-reader-action-contract:369` 的 EPUB 显式菜单 case 已通过菜单筛选、V2 可见、路径与未调用外部打开，随后源记录 `visitedSessions` 仍为空；下一条 `sqliteSaveResource` 断言未到。`:418` 的 PDF 同资源重开 case 已打开 reader 并触发翻页，但未进入被 hold 的保存；重开 B、晚 ACK 与写入断言未到。首日志中两 case 在 `saveNovelReaderVisit:3260` 均出现 `RESOURCE_SCOPE_CHANGED`；整份日志有 13 条同类“更新访问记录失败”警告，包括部分已绿 TXT owner case，不能用那些 case 的绿灯证明访问记录成功。
3. 对两项 reader 红灯的源码机制是强证据支持的诊断，尚未修后验证：`GenericResourceView.vue:2979` 用深层 `ref` 保存 plain `session`；`:3216` 闭包以 `novelReaderSession.value === session` 判断身份，`:4464` 将原对象赋入 ref。当前 Vue 3.5.27 的 `@vue/reactivity/dist/reactivity.cjs.js:1462,1470–1508` 显示普通 ref 对对象取 reactive 值，因此读取的是代理、闭包持有原对象，比较不相等。已提交内部 reader 后 `saveNovelReaderVisit` 先调用该身份判断；PDF `onPdfPageChanged:3227–3229` 也用它，EPUB 保存回调 `:4475–4479` 另有相同的代理/原对象比较。日志和失败支持访问记录及 PDF 首次保存的受控故障；EPUB 保存影响是源码推论，实际后续业务、真实界面和修复后行为未验。
4. 同一身份问题还引出源码风险：`:3254` 向普通 `Set` 加入原 session，关闭路径从 ref 取代理后传给 `retireNovelReaderSession`，`:3077–3085` 用传入对象删除 Set，`:7681–7688` 将 Set 中 owners 加入退出集合。未在本轮独立断言是否残留 owner，因此这是待验证的潜在生命周期风险，不当作已运行失败。
5. `ResourceActionHandlers.ts:663–675` 在可见提交后捕获阅读统计错误并继续返回成功；这解释了部分打开/退出测试可绿而日志仍有失败，不代表访问记录持久化已通过。

## 安全与未验证

类型及 Vitest 均红，因此按明确条件没有运行 APP Vite Build。没有修改任何源码、测试或工具，也没有重复失败测试、扩大到全量测试、调用 pretest/native、访问真实数据、GUI/引擎、提交或推送。首 JSON/log、以往首证、此前 39/39 及原 33/26 均保留。应由 main 审阅后安排有界修正；真实 EPUB/PDF 内容、组入口/进度、ONS token/应用 ACK、正式 Electron 组合及完整阶段仍 `NOT VERIFIED`。
