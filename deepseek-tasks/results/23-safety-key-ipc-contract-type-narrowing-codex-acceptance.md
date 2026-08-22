# 第23阶段｜安全键 IPC 契约测试类型收窄修复 Codex 独立验收

- 验收编号：ACCEPT-039
- 对应实施：PLAN-037
- 日期：2026-08-19
- 结论：**通过**

## 验收范围

本次只验收 LUNA 负责的“第23阶段｜安全键 IPC 契约测试类型收窄修复”。实际代码变更限定在 `green-resources-manager/src/tests/preload-contract.spec.ts` 的新增安全键测试区段；生产 preload、`src/global.d.ts`、App.vue、GenericResourceView、UI、IPC、数据库和桌宠冻结区均未因本轮修复而改变。

## 独立代码核对

- 8 处新增 `(c: any[])` 已替换为 `findChannelCall` / `filterChannelCalls` 的只读 `unknown[]` 参数读取。
- `requireListener` 在调用前以 `typeof candidate === 'function'` 收窄；安全键区段扫描未发现 `any[]`、`: any`、`as any`、`unknown as`、`@ts-ignore` 或 `@ts-nocheck`。
- SK-01～SK-10 与 SK-G1 均保留；没有删除、跳过或弱化既有安全键行为断言。
- 两份生产 preload 与 `src/global.d.ts` 的 ACCEPT-038 冻结 SHA-256 保持一致；19 个不可达文件删除范围及本轮测试区段未引入额外生产修改。

## 独立门禁结果

| 门禁 | 结果 |
|---|---|
| `npx.cmd tsc --noEmit --pretty false` | 通过，0 diagnostics |
| 定向契约测试 | 通过，2 files / 82 passed / 0 failed；preload-contract 71，recommendation 11 |
| `node --check electron/preload.js` | 通过 |
| `node --check public/preload.js` | 通过 |
| `npm.cmd run test:run` | 通过，265 files / 5108 passed / 4 skipped / 0 failed |
| recommendation 性能隔离复跑 | 通过，14 passed / 0 failed；PERF-02、PERF-03、PERF-12 均在预算内 |
| `npm.cmd run build` | 通过，903 modules，5.94s；仅既有 Vite/Sass 警告 |
| `git diff --check` | 通过；仅既有 LF/CRLF 提示 |

实施报告首次在高负载环境记录的 3 个推荐性能超时，已在本次低负载隔离复跑和全量复跑中全部消失，因此不构成阻断，也未修改性能预算或测试。

## 安全与数据核对

- HEAD 仍为 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `remote.origin.pushurl=DISABLED`，`push.default=nothing`。
- `SaveData/database.db` SHA-256 为 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，大小 446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`。
- 应用根 `Backups/` 为 670 files / 65863680 bytes；最新文件仍为 `backup-v4-to-v7-2026-08-17T20-23-15.db`，UTC `2026-08-17T12:23:15.1894422Z`。
- `pet-data.json` 不存在；桌宠冻结区零修改；未新增本轮 tmp/bak/orig/rej 产物。
- 未执行 commit、push、publish、PR、reset、checkout、restore、clean、stash、npm install 或 npm ci。

## 结论与边界

PLAN-037 已通过，允许进入下一独立小阶段“第23阶段｜App 壳层窗口监听稳定引用与对称清理”。下一小阶段只能修改 `src/App.vue`、新增一个生命周期契约测试及文档；不得把 `GenericResourceView.vue` 或全面 UI 重构合并进来。
