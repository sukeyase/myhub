# 第23阶段｜App 壳层窗口监听稳定引用与对称清理（PLAN-B2 实施报告）

- 日期：2026-08-19
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过，验收通过前不得开始任何 UI 重构批次。**
- 前置条件：第23阶段｜安全键 IPC 契约测试类型收窄修复已由 ACCEPT-039 验收通过（PLAN-037 完成）。
- 本轮生产修改文件：仅 `green-resources-manager/src/App.vue`（唯一生产文件）。
- 本轮测试修改文件：新增 `green-resources-manager/src/tests/round23-app-shell-listener-hygiene.spec.ts`（生命周期契约测试，15 例）。
- 本轮文档修改：`deepseek-tasks/CURRENT-STATE.md` 同步 + 本报告。
- 禁止修改面（GRV / 其他页面 / 组件 / 路由 / 主题 / 布局 / 视觉资产 / 两份 preload / global.d.ts / IPC / DB / SaveData / 桌宠冻结区 / package.json / tsconfig / vite 配置 / 性能测试与预算）零改动。

## 1. 实施内容（对应设计 §8.4～§8.5）

### 1.1 治理的 7 项（6 个 window 事件 + 1 个 IPC）

| 项 | 事件/IPC | 修改前 | 修改后 |
|---|---|---|---|
| D | `plugin-show-custom-view` | mounted 内局部 `const handlePluginShowCustomView`（稳定引用但生命周期不可清理，未保存为实例字段、无卸载清理） | 实例字段 `_pluginShowCustomViewHandler`；beforeUnmount 用同一引用 `removeEventListener` 一次并置 null |
| E | `custom-app-title-changed` | 匿名内联箭头 | 实例字段 `_customAppTitleChangedHandler` + 对称清理 |
| F | `custom-app-subtitle-changed` | 匿名内联箭头 | 实例字段 `_customAppSubtitleChangedHandler` + 对称清理 |
| H | `background-image-changed` | 匿名内联 async 箭头 | 实例字段 `_backgroundImageChangedHandler` + 对称清理 |
| I | `safety-key-changed` | 匿名内联 async 箭头 | 实例字段 `_safetyKeyChangedHandler` + 对称清理 |
| J | `custom-pages-updated` | 匿名内联箭头 | 实例字段 `_customPagesUpdatedHandler` + 对称清理 |
| K | `onSafetyKeyTriggered`（IPC） | 直接 `window.electronAPI.onSafetyKeyTriggered(cb)`，返回值被丢弃 | `this._safetyKeyTriggeredUnsubscribe = window.electronAPI.onSafetyKeyTriggered(cb)`（保存真实 preload 返回的退订函数）；beforeUnmount 调用一次并置 null |

### 1.2 不变量（零行为变化）

- 6 个 window 事件的回调体、赋值语义、注册顺序、注册时机零变化；仅把匿名箭头/局部 const 提升为实例字段，并把 addEventListener 参数改为同一实例字段。
- `onSafetyKeyTriggered` 的 channel（`safety-key-triggered`）、回调体、注册时机零变化；仅保存返回的退订函数并在卸载时精确调用。
- 未使用 `removeAllListeners`（App.vue 源码零命中）。
- `appearance-changed` 仍在 folder-window 提前返回**之前**注册、在卸载提前返回**之前**清理（未移动）；D～K 七项仍仅在主窗口路径注册、在主窗口卸载路径清理。
- 既有稳定引用监听（`appearance-changed` / `plugin-navigation-updated` / `home-open-batch-import` / ESC document keydown）未改动。

## 2. 新增生命周期契约测试（round23-app-shell-listener-hygiene.spec.ts，15 例）

覆盖任务要求 1～6 + 设计 §8.6 全部六项：

1. 主窗口挂载后 6 个 window 事件 + `onSafetyKeyTriggered` 均以稳定引用/退订句柄注册一次（行为断言：addEventListener 恰一次且监听器 === vm 稳定字段引用；`onSafetyKeyTriggered` 恰一次且返回值保存到 `_safetyKeyTriggeredUnsubscribe`）。
2. 源码静态断言：7 个事件名无内联箭头注册（`plugin-show-custom-view` 转为实例字段）；7 个实例字段存在；beforeUnmount 对 6 个 window 监听各 `removeEventListener` 一次（同一引用）；`_safetyKeyTriggeredUnsubscribe()` 恰一次；无 `removeAllListeners`。
3. beforeUnmount：6 个 window 事件各精确 `removeEventListener` 恰一次且与挂载时同一引用；`onSafetyKeyTriggered` 退订函数恰调用一次并置 null；6 个 window 字段全部置 null。
4. 卸载后再 dispatch 六个事件：App 状态（customAppTitle/customAppSubtitle/backgroundImagePath/backgroundImageUrl/pluginView.visible/safetyKeyEnabled/pages.length）不再变化。
5. 挂载/卸载循环两次：无重复注册（每次挂载恰 +1 次 add，每次卸载恰 +1 次 remove；第二次挂载后 dispatch 一次状态只变化一次；全部卸载后再 dispatch 状态不变）。
6. 不误删其他订阅者：外部 window 订阅者（`custom-app-title-changed`）在 App 卸载后仍收到事件；外部 IPC 订阅者（第二个 `onSafetyKeyTriggered`）的退订函数未被调用。
7. folder-window 路径：6 个 window 事件与 `onSafetyKeyTriggered` 均不注册；`appearance-changed` 注册一次（提前返回之前）；卸载仅移除 `appearance-changed`。
8. 既有稳定引用监听回归抽样：`appearance-changed`（挂载注册一次、dispatch 生效、卸载精确移除）、`plugin-navigation-updated` / `home-open-batch-import`（注册与移除各一次、稳定引用、dispatch 行为不回归）、ESC document keydown（注册与移除各一次）。
9. 真实 preload 返回的退订函数可被安全调用：`Module._load` 拦截加载真实 `electron/preload.js` 与 `public/preload.js`，验证 `onSafetyKeyTriggered` 返回真实退订函数，重复调用不抛错（幂等），removeListener 使用同一包装函数引用，不调用 removeAllListeners。

测试只访问 mock electronAPI / 内存路由 / 内存 SaveManager，不访问真实 SaveData；新代码无 `any` / `as any` / `unknown as X` / `@ts-ignore` / `@ts-nocheck` / 宽泛索引签名逃逸。

## 3. 验证结果（真实命令输出）

| 验证项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npx.cmd tsc --noEmit --pretty false` | exit 0 / 0 diagnostics |
| 新增生命周期测试 | `npx.cmd vitest run src/tests/round23-app-shell-listener-hygiene.spec.ts` | 1 file / **15 passed / 0 failed** |
| 必跑既有回归（设计 §9.2） | round22c3-app-shell、round22c2-navigation、round22c4-background-tasks、round22c5-app-usage-tracking、fix1-batch-import-overlay、fix2-modal-focus、fix3-esc-handler-regression、round4a/4b-header-ownership、round4c-shell、appearance-startup、appearance-persistence | 12 files / **211 passed / 0 failed** |
| 标准全量 | `npm.cmd run test:run` | 266 files / **5121 passed / 4 skipped / 2 failed**（唯一失败为 recommendation-performance PERF-03 6268ms / PERF-12 6678ms vs 6000ms 计时抖动，低负载隔离复跑 **14/14 passed**，沿用 PERF-03 判例） |
| 构建 | `npm.cmd run build` | exit 0（7.39s；903 modules 级别） |
| diff 检查 | `git diff --check` | exit 0（仅既有 LF/CRLF 提示） |
| preload 语法 | `node --check electron/preload.js` | exit 0 |
| preload 语法 | `node --check public/preload.js` | exit 0 |

> 全量测试计数对照：上一验收 ACCEPT-039 为 265 files / 5108 passed / 4 skipped；本轮新增 1 个 spec（15 例）→ 266 files / 5123 理论通过位，实际 5121 passed + 2 计时抖动失败 + 4 skipped = 5127。新测试 15/15 通过。

## 4. 安全与隔离门禁

- HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（无新提交）、origin.pushurl=DISABLED、push.default=nothing，前后一致。
- 冻结生产文件 SHA-256 前后一致：electron/preload.js `9038F5C42C8E673C187E30B4D514F5EECBBCBA3657B76762AE19719B000B0841`、public/preload.js `70B89F469D18CA9FD669CF39F505FE1514F849346BBFB2AD5E90A272C0983231`、src/global.d.ts `7E14AAA38469DF7A54B1F2AE482EF4457E58B46882D596AB58EA60BC44B3F181`（与 ACCEPT-039 冻结值逐字节一致）。
- 真实 database.db SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`，前后一致。
- 应用根 Backups/ 670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC `2026-08-17T12:23:15.1894422Z`），前后一致。
- pet-data.json 不存在；桌宠冻结区零改动。
- 无本轮新增 tmp/bak/orig/rej 产物。
- 未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash、未 npm install/ci；工作树既有跨阶段未提交修改全部保留。

## 5. 本轮修改文件清单（白名单内）

1. `green-resources-manager/src/App.vue`（生产：7 项稳定引用 + 对称清理）
2. `green-resources-manager/src/tests/round23-app-shell-listener-hygiene.spec.ts`（新增：生命周期契约测试 15 例）
3. `deepseek-tasks/CURRENT-STATE.md`（同步）
4. `deepseek-tasks/results/23-app-shell-listener-lifecycle-report.md`（本报告）

除白名单外无生产/测试文件 diff；不自行宣称通过，等待 Codex 独立验收。
