# 第23阶段｜安全键 IPC 监听退订契约补齐 Codex 独立验收

- 验收编号：ACCEPT-038
- 日期：2026-08-18
- 对象：`deepseek-tasks/results/23-safety-key-ipc-unsubscribe-contract-report.md`（PLAN-036）
- 结论：**不通过；不得进入 App 壳层窗口监听稳定引用与对称清理。**

## 1. 已通过部分

1. `electron/preload.js:239-243` 与 `public/preload.js:183-187` 均已正确实现每次订阅独立包装函数，并返回只调用 `ipcRenderer.removeListener('safety-key-triggered', fn)` 的退订函数。
2. 两份实现未使用 `removeAllListeners`，channel 保持 `safety-key-triggered`，无载荷事件不会把 Electron event 或虚假参数传给业务 callback。
3. `src/global.d.ts:281-292` 已补齐 `setSafetyKey` 与 `onSafetyKeyTriggered: (callback: () => void) => () => void` 的明确契约。
4. 新增 18 个行为测试覆盖两份 preload、注册/退订同一引用、独立订阅者、同一 callback 重复订阅、无载荷桥接、不调用 removeAllListeners 与 setSafetyKey 通道。
5. App.vue、GenericResourceView.vue、页面、UI、路由、数据库、主题和桌宠未在本轮修改。

## 2. 唯一阻断：新增契约测试引入 8 处显式 any[]

`src/tests/preload-contract.spec.ts` 新增安全键区段中以下行使用 `(c: any[])`：

- 772
- 790
- 803
- 814
- 844
- 862
- 884
- 916

这些写法用于读取 Vitest mock 调用参数，不需要放弃类型检查；可直接改为 `unknown[]` 并在真正调用函数前使用 `typeof value === 'function'` 收窄，或用一个接收 `readonly unknown[]` 的小型安全辅助函数统一处理。它们属于本轮新增代码，不是历史遗留，违反任务中“不得用 any 绕过”的类型要求。

`expect.any(Function)` 是 Vitest API，不属于 TypeScript `any` 类型逃逸，不需要修改。文件顶部既存 `Record<string, any>` 等历史类型不属于本修复轮，不得借机扩大清理范围。

生产 preload 和 global.d.ts 已通过，不允许在修复轮再次修改。

修复轮冻结指纹：`electron/preload.js` SHA-256 `9038F5C42C8E673C187E30B4D514F5EECBBCBA3657B76762AE19719B000B0841`；`public/preload.js` SHA-256 `70B89F469D18CA9FD669CF39F505FE1514F849346BBFB2AD5E90A272C0983231`；`src/global.d.ts` SHA-256 `7E14AAA38469DF7A54B1F2AE482EF4457E58B46882D596AB58EA60BC44B3F181`。复验时三者必须完全一致。

## 3. 独立验证

- TypeScript：exit 0，0 diagnostics。
- 定向契约测试：2 files / 81 passed / 0 failed。首次组合命令发生一次环境访问拒绝，立即以标准独立命令复跑通过，不是产品或测试失败。
- 两份 preload：`node --check` 均 exit 0。
- 标准全量：265 files / 5107 passed / 4 skipped / 0 failed，exit 0，65.76s。
- Build：903 modules，exit 0，5.16s；仅既有警告。
- `git diff --check`：exit 0；仅既有 LF/CRLF 提示。

## 4. 安全与隔离

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `remote.origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 database.db：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`；446464 bytes；UTC mtime `2026-08-12T14:35:13.0684147Z`，完全一致。
- Backups：670 files / 65863680 bytes；最新文件与 mtime 完全一致。
- `pet-data.json` 不存在；桌宠冻结区零改动。
- 全仓仅既存 `results/02-result.md.bak`，无本轮新增 tmp/bak/orig/rej。
- 未安装依赖，未 commit/push/publish/PR，未 reset/checkout/restore/clean/stash。

## 5. 下一步

下一任务固定为 **“第23阶段｜安全键 IPC 契约测试类型收窄修复”**。只修改 `src/tests/preload-contract.spec.ts` 的新增安全键区段、CURRENT-STATE 和报告：清除上述 8 处显式 `any[]`，保持全部 18 个测试及断言强度不降低。修复通过前不得进入 App.vue 生命周期清理。
