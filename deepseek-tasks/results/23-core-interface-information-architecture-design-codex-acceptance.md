# 第23阶段｜核心界面信息架构与重构边界设计 Codex 独立验收

- 验收编号：ACCEPT-036
- 日期：2026-08-18
- 对象：`deepseek-tasks/results/23-core-interface-information-architecture-design.md`（PLAN-035）
- 结论：**不通过；不得开始 App 壳层监听清理或任何第23阶段 UI 实施。**

## 1. 已确认成立的设计部分

1. 报告确实以 `deepseek-tasks/assets/visual-baselines/d-home-target-v1-text-spec.md` 为可执行视觉基准，逐项给出首页、App 壳层和页面级右栏的责任归属，没有把目标误读为商务仪表盘、落地页或单纯卡片墙。
2. App 壳层目标树、GenericResourceView 工作区目标树、状态所有权映射、页面共享/非共享边界、A/B/D 结构共享与第24阶段视觉精修边界总体可执行。
3. 右栏保持页面级上下文职责；批量导入保持独立居中流程；App.vue 与 GenericResourceView.vue 不在同一小阶段同时重构；桌宠保持冻结。
4. 小阶段的对外标题均使用“第23阶段｜具体目标”的语义化格式。报告内部 B1～B13 仅为表格索引，不得在后续给用户的任务标题中替代语义化标题。
5. 本轮代码与测试零修改事实成立：报告生成后未发现 `.vue/.ts/.js/.scss/.css` 源码改动；App.vue 为 1816 行，GenericResourceView.vue 为 5412 行；MASTER-PLAN 阶段结构未变化。

## 2. 阻断项：首个实施规格建立在错误的安全键 IPC 退订契约上

报告 §9 B1、§11.2、§11.5～§11.7 同时要求：

- 7 处监听全部稳定引用并在 `beforeUnmount` 对称清理；
- `onSafetyKeyTriggered` 若返回退订函数则保存并调用；
- 禁止修改 IPC/preload/electron；
- 测试 mock 按 preload 的实际返回类型断言。

真实代码与上述前提冲突：

1. `green-resources-manager/electron/preload.js:239` 为 `onSafetyKeyTriggered: (callback) => ipcRenderer.on('safety-key-triggered', callback)`。
2. `green-resources-manager/public/preload.js:183` 同样直接返回 `ipcRenderer.on(...)`。
3. Electron 的 `ipcRenderer.on` 返回 IpcRenderer 对象，不是取消订阅函数；两份 preload 均未为这个 channel 包装 `removeListener`。
4. 现有 App 相关测试却普遍使用 `onSafetyKeyTriggered: vi.fn().mockReturnValue(() => {})`，并在局部 Window 类型中声明返回 `() => void`。该 mock 不代表真实 preload，若按报告直接实施，会产生“测试证明已退订、真实应用没有退订”的假阳性。
5. 虽然 preload 暴露了 `removeAllListeners(channel)`，但用它清理 `safety-key-triggered` 会删除该 channel 的全部订阅者，不具备订阅所有权隔离，不能作为精确对称清理方案。
6. `plugin-show-custom-view` 当前回调虽是 mounted 内局部 `const`，但没有保存到实例、也没有卸载清理；报告把它概括为“匿名监听”措辞不准确，但其生命周期问题本身成立。

因此，当前白名单“只改 App.vue + 一个 spec”无法同时满足“7 处全部对称清理”“真实契约测试”和“禁止改 preload”。这不是文案瑕疵，而是会制造真实 IPC 监听泄漏和错误测试结论的实施阻断。

## 3. 必须如何修订

下一轮仍然只能做设计修订，不得修改生产代码或测试。修订后的 PLAN-035 v2 必须：

1. 把首个实施小阶段改为语义化标题 **“第23阶段｜安全键 IPC 监听退订契约补齐”**，作为 App 壳层监听清理的前置任务。
2. 明确未来实施时同步修改两份真实 preload：`electron/preload.js` 与 `public/preload.js`。两者的 `onSafetyKeyTriggered(callback)` 必须各自创建并注册包装函数，并返回只移除该包装函数的 `() => ipcRenderer.removeListener('safety-key-triggered', fn)`；禁止使用 `removeAllListeners`。
3. 明确补齐 `src/global.d.ts` 的 `onSafetyKeyTriggered` 返回类型，并修正相关测试中的伪造签名/mock；新增/扩展 preload contract 测试，验证两份 preload 都返回退订函数、回调数据桥接正确、多个订阅者互不干扰、一次退订只移除自身包装函数。
4. 该前置小阶段不得修改 App.vue、GenericResourceView.vue、页面、路由、数据库、主题、UI 或桌宠；完成并经 Codex 验收后，才执行第二个语义化小阶段 **“第23阶段｜App 壳层窗口监听稳定引用与对称清理”**。
5. 第二个小阶段再修改 App.vue，将 6 个 DOM window 事件与 `onSafetyKeyTriggered` 全部保存稳定引用/退订句柄并精确清理；其测试必须使用真实 preload 契约，不得继续用无依据的 `mockReturnValue(() => {})` 掩盖契约缺失。
6. 修订 §9、§10、§11、§12 测试矩阵、批次数量和 CURRENT-STATE；保持所有其他已确认的架构边界不扩张。对外任务标题继续只用语义化标题，内部索引不得成为任务名。

## 4. Codex 独立验证

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 标准全量：265 files / 5089 passed / 4 skipped / 0 failed，exit 0；本次 PERF-12 为 4583.9ms，未发生抖动失败。
- Build：903 modules，exit 0，5.32s；仅既有 Vite/Sass/chunk 警告。
- `git diff --check`：exit 0；仅既有 LF/CRLF 提示。
- 本轮设计未修改 JS，`node --check` 不适用。

## 5. 安全与隔离

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `remote.origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- 应用根 `Backups/`：670 files / 65863680 bytes；最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`，与基线完全一致。
- `pet-data.json` 不存在；`src/pet-main.ts`、`src/pet-styles.scss`、`src/components/pet/*` mtime 均保持既有基线，桌宠冻结区零改动。
- 全仓仅有既存 `results/02-result.md.bak`（UTC 2026-07-13）这一历史备份；未发现本轮新增 `.tmp/.bak/.orig/.rej` 产物。未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash。

## 6. 最终判定

PLAN-035 的主体信息架构可保留，但第一实施小阶段存在确定性契约反证，故本次验收不通过。下一轮只修订设计报告与 CURRENT-STATE；修订通过前不得实施 preload、App.vue 或 UI。
