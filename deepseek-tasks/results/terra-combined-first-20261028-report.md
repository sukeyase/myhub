# 组合稳定源码首次门禁报告：右键、分类 Picker 与游戏集成

日期：2026-10-28；owner：/root/terra_engine_acceptance；parentThreadId：01a16425-eb5d-7801-a4df-5d155ae7e774。

## 裁定与范围

**FAIL / FIX_REQUIRED**。全局 TypeScript 首次运行退出 2，输出 12 条诊断；随后三组指定定向测试均首次完整运行，共 9 spec、74 项：66 passed、8 failed、0 pending，另有 2 条未处理的 Promise rejection。均保留首轮原始日志和 Vitest JSON；未改生产、测试或工具，也未重跑未变失败。

菜单与 Picker 作者各已交 stopWrites 回执：`5fdd6651-ebf4-420d-8ebf-140fbb1d21a9`、`23ac5dcd-5991-4772-8f2d-325f76bff7c1`。main 在本轮激活消息确认所有生产 writer 已完成并冻结写入。已读 CURRENT 最新内容及两批设计、实施 report/errors/receipt；本轮运行权来自 main 组合激活消息。无 Build、GUI、Electron、外部解释器、安装、下载、native rebuild 或真实 SaveData/Backups/数据库访问；真实交互、视觉和最终集成仍 NOT VERIFIED。

## 源码与安全边界

生产 APP 和 Node 镜像 N 的 10 个相关叶测试前逐字节一致：

- 六个菜单生产叶：`src/components/GenericResourceView.vue`、`src/components/BaseView.vue`、`src/composables/useResourceLibraryActions.ts`、`src/composables/useResourceCRUD.ts`、`src/configs/resources/audioFolder.ts`、`src/configs/resources/videoFolder.ts`。
- 三个菜单测试叶：`src/tests/desktop-rebuild/all-resource-context-menu-owner.spec.ts`、`all-resource-context-menu-favorite.spec.ts`、`resource-context-menu-runtime-contract.spec.ts`。
- Picker 叶：`src/components/category/CategoryPickerDialog.vue`。

这是两副本一致性检查，不是对它们的历史变更归属或最终合并的证明；APP/N 属根 Git 忽略的工作目录，不以空 Git diff 充当干净证明。冻结后才运行包含 GRV 的测试。读取测试直接/动态导入及 DB fixture：多数使用 happy-dom、内存对象和 mock electronAPI；游戏两测试从 N 读取 GRV script 片段并放入 VM，DB 调用为 vi.fn；分类测试亦以合成 API 回包。

收藏 spec 使用 `helpers/favorites-fixtures.ts` 的 `mkdtempSync` 新目录/`test.db`，生产 schema 与真实 favorites repository/IPC handler；每次 `beforeEach` 先把 repository 的 `__setDbFactory` 设置为该库，renderer API 与窗口广播为合成对象。测试没有连接用户数据库。为有界隔离，事先核对并新建唯一 `C:/Users/34036/AppData/Local/Temp/grm-terra-combined-first-20261028-01`，测试进程的 `TMP`、`TEMP` 和 `GRM_TEMP_DATA_ROOT` 均指向该根；Node 检查 `os.tmpdir()` 与其一致。测试后确认该目录为空、无 SaveData，再按精确绝对路径非递归删除空目录，结果不存在。各轮中没有安装或交换 Node/Electron native 模块。

N Node v24.15.0/ABI 137，Vitest 4.0.18，Vite 5.4.21；维持配置 happy-dom 和最多 4 workers，使用直接 Node 入口、`--no-cache`，不运行 npm pretest、不改 timeout/断言。

## TypeScript 首次结果

`node node_modules/typescript/bin/tsc --noEmit --pretty false`，退出 2；`terra-combined-first-20261028-types.log` 完整保留：

- 菜单新测试 6 条 TS2339：favorite 397 行与 owner 551、581、610、617、622 行，DOMWrapper 没有 `props`。
- 既有 `resource-crud-unmount-boundaries.spec.ts:569,948` 共 2 条 TS2322：`Promise<false | void>` / `ObservedPromise<false | void>` 与原 `void` 期望不兼容。当前 `useResourceCRUD.ts` 的 update/delete 协议已含 `false`；需协调生产合同和旧测试类型，不凭 tsc 判断实际删除行为。
- 游戏相关 4 条：`game-launch-engine-add-flow.spec.ts:95` DOMWrapper 不能赋 VueWrapper；`game-launch-engine-tools-execution.spec.ts:417` 找不到 `afterEach` 名称；`src/utils/gameLaunchTools.ts:152–153` 的 `unknown` 未被类型接受为 adapter id。

以上为本次冻结组合首次结果；没有本轮变更前独立 tsc 基线，不能仅凭这次运行断言所有错误都是本批引入。`tsc` 结果不等于 Vue SFC 模板完整类型验证。

## 指定完整测试结果

| 测试文件（相对 N 的 `src/tests/`） | 结果 |
| --- | --- |
| `desktop-rebuild/all-resource-context-menu-owner.spec.ts` | FAIL，4/6 |
| `desktop-rebuild/all-resource-context-menu-favorite.spec.ts` | FAIL，1/3 |
| `desktop-rebuild/resource-context-menu-runtime-contract.spec.ts` | PASS，7/7 |
| `category-picker-dialog.spec.ts` | PASS，17/17 |
| `category-picker-session.spec.ts` | PASS，6/6 |
| `round23-category-app-confirm-modal.spec.ts` | PASS，6/6 |
| `grv-category-menu.spec.ts` | FAIL，5/6 |
| `game-launch-config-context-integration.spec.ts` | PASS，7/7 |
| `game-launch-config-page-persistence.spec.ts` | FAIL，13/16；本文件另 2 个未处理 rejection |

菜单 owner 的已过项目包括九类/容器实例菜单、VideoFolder open guard、A→B 迟到拒绝与删除后保留 B；测试是受控挂载，不是所有资源真实运行验收。favorite 的 desired-state 队列单项通过，但九类贯通项目在首个 cache card 断言就中断，不能称九类真实 DB/广播贯通。Picker 的三个完整 spec 为受控交互，不是修后实际视觉。游戏 context 的 7 项包括合成 API、真实 Game/editor 与提取的 GRV 保存闭包，但不是完整 Electron 添加→启动链。

## 首失败及只读诊断

1. **两处 DOMWrapper 错用造成贯通测试中断**：favorite `:395–397`、owner `:549–551` 都使用 `wrapper.find('.folder-tree-children .media-card')` 获 DOMWrapper，随后调用其不存在的 `props('item')`，首轮分别抛 TypeError；相同错误也是上面 6 条菜单测试类型错误来源。两用例在断点后才做 cache-only 菜单、收藏 DB 广播或编辑/删除验证，未到达部分 NOT VERIFIED；即使定位到测试 API，不能推断产品链已经正确。
2. **favorite 语言断言**：favorite `:176–186` 给 mount 注入单独 zh-CN i18n，但 `GenericResourceView.vue:815,7425` 的菜单 label 使用模块导入的全局 i18n；该运行实际为 `Remove from favorites`，测试硬编码 `取消收藏` 于 `:545` 失败。该 case 首个状态失败后，剩余状态及容器/文件夹/组排除未执行。静态证据支持 fixture 的两个 i18n owner 未同步；不把英文结果当作生产语言切换已验证，也不凭此放宽断言。
3. **AudioFolder 编辑用例错误字段预期**：owner `:438–450` 把 `audioCount` 放进 fromJSON 输入，断言 stub 对话框的 resourceData 含该属性。`audioFolder.ts` 中 audioCount 仅作为卡片展示配置字段，不是 AudioFolder 的 ResourceField，故当前实例没有该属性；此前 resourceClass 确认为 AudioFolder。此测试使用 `ResourcesEditDialogStub`，并非真实编辑表单；失败后的取消/零写断言未到达，需以真实类字段与实际目标验证，不直接宣称业务通过。
4. **分类菜单旧公开形状断言**：`grv-category-menu.spec.ts:155–163` 直接检查非多选 `vm.contextMenuItems` 含 `manageCategories`，实际为空数组。当前 GRV `:3380–3395` 为避免页面类型 fallback 有意令非多选 computed 返回空，`:7409–7432` 在实际对象右键时才投影包含 `manageCategories`。这解释静态接口与旧断言冲突，但失败前没有执行后面的多选断言；需由 main 将旧测试改为经实际菜单入口验证并保留全部业务要求，不能只删断言。该 spec 其他单资源 handler、批量和空选用例在本轮通过。
5. **游戏页保存/删除 VM fixture 缺新闭包依赖**：`game-launch-config-page-persistence.spec.ts:119–168,225–253` 提取有限 GRV 闭包到 VM，未提供 `menuRemoveTargets`。当前生产 GRV `:2117` 定义该 Map，`:4758–4759` 的 onDelete 引用它；第一个失败直接为 `ReferenceError: menuRemoveTargets is not defined`，另外两个测试分别出现未处理相同 ReferenceError 后的列表/调用次数失败。两条 unhandled rejection 原样保留。GRV 的 onDelete 还引用 `sameResourceObjectReference` 等上下文，不能只加一个占位就声称 fixture/业务闭合；修复必须让真实依赖和断言完整可执行。三条删除时序实际合同未验证，不把 VM 的缺变量简单称生产运行时缺变量。

以上是首轮观测和静态推断，不替代后续 main 审核、限定修复与完整重验。无证据将这些失败归因机器负载或并行 writer。

## 原始输出与命令

工作目录 N：`C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/node-current-20261023/green-resources-manager`。三条 Vitest 命令中的 `$out` 分别为结果目录对应 `terra-combined-first-20261028-menu.json`、`-picker.json`、`-game-deferred.json`，stdout/stderr 分别完整保存到同名 `.log`；每条退出 1。types log 退出 2。

```powershell
node node_modules/typescript/bin/tsc --noEmit --pretty false
node node_modules/vitest/vitest.mjs run src/tests/desktop-rebuild/all-resource-context-menu-owner.spec.ts src/tests/desktop-rebuild/all-resource-context-menu-favorite.spec.ts src/tests/desktop-rebuild/resource-context-menu-runtime-contract.spec.ts --no-cache --reporter=default --reporter=json "--outputFile.json=$out" --no-color
node node_modules/vitest/vitest.mjs run src/tests/category-picker-dialog.spec.ts src/tests/category-picker-session.spec.ts src/tests/round23-category-app-confirm-modal.spec.ts src/tests/grv-category-menu.spec.ts --no-cache --reporter=default --reporter=json "--outputFile.json=$out" --no-color
node node_modules/vitest/vitest.mjs run src/tests/game-launch-config-context-integration.spec.ts src/tests/game-launch-config-page-persistence.spec.ts --no-cache --reporter=default --reporter=json "--outputFile.json=$out" --no-color
```

没有重复 Stage A 任何已运行 spec；两项原 GRV 冲突项是本轮首次运行。全量套件、其他菜单相关回归、Build、真实 GUI/视觉、真实 KRKR/ONS、XP3、custom/locale/session、全应用右键和最终阶段关闭均 NOT VERIFIED。按 main 安排的模块化 R2 处理首失败，不在验收任务自行修复。
