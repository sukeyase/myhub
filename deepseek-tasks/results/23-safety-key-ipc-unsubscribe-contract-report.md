# 第23阶段｜安全键 IPC 监听退订契约补齐 实施报告

- 日期：2026-08-18
- 实施编号：PLAN-036
- 前置验收：ACCEPT-037（PLAN-035-v2 设计修订验收通过，准许实施第一实施小阶段）
- 性质：最小实施批次。只补齐两份 preload 的 `onSafetyKeyTriggered` 精确退订契约、`src/global.d.ts` 安全键类型声明与真实契约测试；不修改 App.vue，不实施任何 UI。
- 结论状态：**不自行宣称通过；等待 Codex 独立验收。** 验收通过前不开始「第23阶段｜App 壳层窗口监听稳定引用与对称清理」。

---

## 1. 实际修改文件（白名单内共 4 个文件 + 2 个文档）

| 文件 | 状态 | 修改内容 |
|---|---|---|
| `green-resources-manager/electron/preload.js` | 修改 | 第 239 行 `onSafetyKeyTriggered` 由 `(callback) => ipcRenderer.on('safety-key-triggered', callback)`（返回 IpcRenderer）改为稳定包装函数 + `removeListener` 精确退订契约 |
| `green-resources-manager/public/preload.js` | 修改 | 第 183 行 `onSafetyKeyTriggered` 同样改为上述契约（与 electron/preload.js 逐字一致） |
| `green-resources-manager/src/global.d.ts` | 修改 | 在 `Window.electronAPI` 事件监听区域（`removeAllListeners` 之后、桌宠功能之前）补齐 `setSafetyKey` 与 `onSafetyKeyTriggered` 显式类型声明；`onSafetyKeyTriggered` 明确返回 `() => void` |
| `green-resources-manager/src/tests/preload-contract.spec.ts` | 修改 | 文件 754 → 926 行；新增 `describe('onSafetyKeyTriggered contract')` 共 18 例（每份 preload 各 8 例 SK-01～SK-08 + 跨文件一致性 SK-09 + setSafetyKey 通道 SK-10）；既有全部契约测试保留未降低 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 本轮同步（状态写为“第23阶段｜安全键 IPC 监听退订契约补齐已实施，等待 Codex 独立验收。”） |
| `deepseek-tasks/results/23-safety-key-ipc-unsubscribe-contract-report.md` | 新增 | 本报告 |

两份 preload 的 `onSafetyKeyTriggered` 最终实现（完全一致）：

```js
onSafetyKeyTriggered: (callback) => {
  const fn = () => callback()
  ipcRenderer.on('safety-key-triggered', fn)
  return () => ipcRenderer.removeListener('safety-key-triggered', fn)
},
```

global.d.ts 补齐声明（位于 `Window.electronAPI` 事件监听区域）：

```ts
// 安全键（主进程全局快捷键）
setSafetyKey: (
  enabled: boolean,
  url: string
) => Promise<{
  success: boolean
  error?: string
}>

onSafetyKeyTriggered: (
  callback: () => void
) => () => void
```

白名单外零修改：App.vue、GenericResourceView.vue、components/*、pages/*、router、数据库与 SaveData、主题 CSS 与视觉资产、桌宠冻结区、package.json、package-lock.json、MASTER-PLAN 全部未触碰；工作树全部既有未提交修改原样保留（未 reset/checkout/restore/clean/stash）。

## 2. 生产实现要点逐项核对

| 要求 | 实现情况 |
|---|---|
| 1. 每次调用 `onSafetyKeyTriggered` 创建新的包装函数 `fn` | ✓ `const fn = () => callback()` 位于调用体内，每次调用新建 |
| 2. 注册使用 `ipcRenderer.on('safety-key-triggered', fn)` | ✓ |
| 3. 返回值必须是函数 | ✓ 返回 `() => ipcRenderer.removeListener('safety-key-triggered', fn)` |
| 4. 退订使用注册时完全相同的 `fn` 引用 | ✓ 闭包捕获同一 `fn`；契约测试 SK-03 断言 `removeListener.mock.calls[0][1] === fn` |
| 5. 每个退订函数只移除自己对应的订阅 | ✓ SK-05 断言 off1 只移除 fn1 |
| 6. 同一 callback 订阅两次产生两个不同包装函数 | ✓ SK-04/SK-08 断言 `fn1 !== fn2` 且 `off1 !== off2` |
| 7. 禁止 `removeAllListeners` | ✓ 实现与测试双重禁止；SK-06 断言调用次数为 0 |
| 8. 不修改事件 channel 名 | ✓ 仍为 `safety-key-triggered` |
| 9. 主进程无载荷，包装函数不传 event/虚假参数 | ✓ `fn = () => callback()`；SK-07 断言带参触发时 callback 恰一次且 0 参数 |
| 10. 不修改其他 preload API | ✓ 仅替换 `onSafetyKeyTriggered` 单行实现 |
| 11. 两份 preload 契约一致 | ✓ 逐字相同；SK-09 行为对比一致 |

## 3. 契约测试清单与七类行为逐项对应

新增 `describe('onSafetyKeyTriggered contract')`（位于既有 `src/tests/preload-contract.spec.ts`，复用既有 `mockElectron()`/loadPreload/restore 基础设施；仅 mock electron 与真实加载两份 preload，不访问真实 SaveData，不扫描源码字符串代替行为测试）。

对 electron/preload 与 public/preload 各执行 SK-01～SK-08（共 16 例），另加跨文件一致性 SK-09、setSafetyKey 通道 SK-10（2 例），合计 **18 例，全部通过**：

| 七类行为 | 用例 | 断言要点 |
|---|---|---|
| 1. 注册 channel 正确 | SK-01（×2 preload） | `on` 以 `('safety-key-triggered', 某函数)` 调用，捕获函数 typeof 为 function |
| 2. 返回值确实是函数 | SK-02（×2 preload） | `typeof off === 'function'` |
| 3. 注册与移除使用同一包装函数引用 | SK-03（×2 preload） | 捕获传给 `on` 的 `fn`；`off()` 后 `removeListener` 以 `('safety-key-triggered', fn)` 调用且 `removeListener.mock.calls[0][1] === fn` |
| 4. 两个订阅者使用不同包装函数 | SK-04（×2 preload） | 连续订阅两次，`calls[0][1] !== calls[1][1]` |
| 5. 退订第一个不会移除第二个 | SK-05（×2 preload） | `off1()` 后 `removeListener` 收到 fn1、未收到 fn2；`off2()` 再独立移除 fn2 |
| 6. 不调用 removeAllListeners | SK-06（×2 preload） | 订阅/退订全路径 `removeAllListeners` 调用次数为 0；removeListener 恰 2 次 |
| 7. 回调桥接正确 | SK-07（×2 preload） | 手动触发捕获包装函数（带多余 event/载荷参数）：callback 恰执行一次且 `cb.mock.calls[0].length === 0`（不接收多余参数）；退订后再次触发不抛错 |

额外验证（任务七要求）：

- 同一业务 callback 订阅两次仍生成两个独立包装函数：SK-08（×2 preload）——`fn1 !== fn2`、`off1 !== off2`。
- `off1()` 与 `off2()` 分别移除自己的包装函数：SK-08 断言 `removeListener` 依次收到 fn1、fn2 且互不误删。
- 两份 preload 行为完全一致：SK-09 —— channel、off 类型、回调触发次数/参数数、removeListener 通道与引用同一性、removeAllListeners 次数完全相等。
- setSafetyKey 通道：SK-10 —— 两份 preload 均 `invoke('set-safety-key', true, url)`，通道名一致。
- 既有 preload 契约测试未删除未降低：`preload-contract.spec.ts` 由 52 例增至 70 例，全部通过。
- 测试不访问真实 SaveData：仅 mock `electron` 模块 + require 两份 preload，零文件系统/数据库访问。

## 4. TypeScript、定向测试、全量、Build、node --check、diff check 真实结果

| 门禁 | 命令 | 结果 |
|---|---|---|
| TypeScript | `npx.cmd tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 定向契约测试 | `npx.cmd vitest run src/tests/preload-contract.spec.ts src/tests/recommendation-preload-contract.spec.ts` | **2 files / 81 passed / 0 failed**，exit 0（preload-contract 70/70，recommendation-preload-contract 11/11） |
| node --check | `node --check electron/preload.js` | exit 0 |
| node --check | `node --check public/preload.js` | exit 0 |
| 标准全量 | `npm.cmd run test:run` | **265 files / 5107 passed / 4 skipped / 0 failed**，exit 0，75.08s（新增 18 例；文件数保持 265，未新增测试文件） |
| Build | `npm.cmd run build` | exit 0；903 modules transformed；built in 5.88s（仅既有 Vite/Sass/chunk 警告，无错误） |
| git diff --check | `git -C <root> diff --check` | exit 0（仅既有 LF/CRLF 提示，无空白错误） |

注：全量 5107 passed 相对上一基线 5089 passed 的 +18 恰为本轮新增契约测试；4 skipped 为既有 skip 项，未变化。

## 5. 安全核对结果（改动前后一致）

| 项 | 要求值 | 实测 |
|---|---|---|
| HEAD | 4643cb00e9717c13cdae53de51c5aa62c31c86a2 | 一致（无新提交） |
| remote.origin.pushurl | DISABLED | DISABLED |
| push.default | nothing | nothing |
| SaveData/database.db SHA-256 | 93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D | 一致 |
| SaveData/database.db 大小 | 446464 bytes | 一致 |
| SaveData/database.db UTC mtime | 2026-08-12T14:35:13.0684147Z | 一致 |
| Backups 文件数 | 670 | 670（应用根 Backups/，排除 .codex-temp 测试目录） |
| Backups 总大小 | 65863680 bytes | 一致 |
| Backups 最新文件 | backup-v4-to-v7-2026-08-17T20-23-15.db（UTC 2026-08-17T12:23:15.1894422Z） | 一致 |
| pet-data.json | 不存在 | 不存在（递归 0 个） |
| 桌宠冻结区 | 零修改 | 全部文件 mtime ≤ 2026-08-14T16:13:35Z（pet-window.js），早于本轮零改动 |
| 新增 tmp/bak/orig/rej | 无 | 全仓（排除 node_modules/dist/.git/.codex-temp）0 个 |
| 本轮修改面 | 仅白名单 | 实测仅 4 个白名单文件 mtime 更新（preload.js ×2、global.d.ts、preload-contract.spec.ts）+ 2 个文档 |

未执行：commit、push、publish、PR、上传 GitHub、reset、checkout、restore、clean、stash、npm install、npm ci。工作树全部既有未提交修改（692 条状态条目）原样保留。

## 6. 明确声明

1. **App.vue、GenericResourceView.vue 与全部 UI 零修改**：未修改任何 Vue 页面/组件、路由、样式、主题或视觉资产。
2. **未开始「第23阶段｜App 壳层窗口监听稳定引用与对称清理」**：未保存任何 App.vue 监听句柄、未做任何 window 事件/onSafetyKeyTriggered 生命周期清理改造。
3. **不自行宣称通过**：本报告仅登记实施事实与验证结果，等待用户提交“验收”后由 Codex 独立验收。
4. 主进程 shortcuts 行为、数据库、迁移、SaveData、批量导入、推荐、媒体组、阅读器、桌宠冻结区均未触碰。

（报告结束。等待 Codex 独立验收。）
