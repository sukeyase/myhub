# 第23阶段|首页右栏畸形收藏广播布尔门禁修复 - 实施报告

- 日期：2026-08-23
- 阶段：第23阶段|首页右栏畸形收藏广播布尔门禁修复（ACCEPT-073 返工）
- 状态：**已实施，等待 Codex 独立重新验收；不自行宣称通过。**
- 前置：ACCEPT-073 判定不通过，唯一剩余问题为 handleFavoriteChanged 未对 isFavorite 做运行时 boolean 校验。本报告只关闭该阻断，不进入「第23阶段|首页右栏文件夹与资源组成员」。

---

## 1. 实际修改的文件

| 文件 | 变更类型 | 说明 |
|---|---|---|
| `src/components/home/HomeResourceContextContent.vue` | 修改 | 在广播入口 `handleFavoriteChanged` 增加严格运行时门禁 `typeof payload.isFavorite !== 'boolean'` return；门禁位于 favState 写入之前、broadcastRevision 递增之前 |
| `src/tests/round23-home-context-detail.spec.ts` | 修改 | 35 例基础上新增 8 例 isFavorite 畸形值行为测试（共 43 例）；广播 mock 载荷类型放宽为运行时形状（isFavorite 可为 unknown），用于构造缺失/字符串/数字/null 边界，生产类型 FavoriteChangedPayload 保持 boolean 不变 |
| `deepseek-tasks/results/23-home-context-detail-invalid-favorite-payload-fix-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 增量更新 |

范围外未修改任何文件。未修改 `favoriteService.ts`、`useFavorites.ts`、`HomeView.vue`、`HomeWorkspaceShell.vue`、`useHomeSelection.ts`、`useDetailPanelState.ts`、`useWorkspacePanels.ts`、`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`、`ResourceActionHandlers.ts`、Electron/preload/IPC/数据库/迁移/Repository、主题、批量导入、桌宠、package.json/lock/tsconfig/vite。

---

## 2. 门禁位置（生产修复）

`HomeResourceContextContent.vue` 的 `handleFavoriteChanged(payload)`：

```ts
function handleFavoriteChanged(payload: FavoriteChangedPayload): void {
  if (!alive) return
  if (!matchesCurrentIdentity(payload)) return
  if (typeof payload.isFavorite !== 'boolean') return
  broadcastRevision += 1
  favState.value = payload.isFavorite
}
```

关键顺序：
1. `typeof payload.isFavorite !== 'boolean'` 严格门禁**先于** `broadcastRevision += 1`，也**先于** `favState.value = payload.isFavorite`。
2. 非布尔 isFavorite 完全忽略：不写 favState、不递增 broadcastRevision、不改 pending、不产生通知或异常。
3. 合法 true/false 广播在门禁通过后继续正常写入 favState 并递增 broadcastRevision。
4. 保留既有规范 resourceType + resourceId 身份匹配（`matchesCurrentIdentity`）。
5. 保留 `identityGeneration`、`broadcastRevision`、`requestToken` 竞态门禁；保留订阅一次、卸载 disposer 恰一次与 A到B 隔离；未修改 favoriteService 或 IPC 转移职责。

为什么必须先门禁再递增 revision：若畸形广播错误递增了 `broadcastRevision`，会导致“期间已有匹配广播”的误判，从而让本地在途请求的合法 outcome 被错误丢弃。现在畸形广播不触碰 revision，本地请求 settle 时 `broadcastRevision === rev` 仍成立，合法 outcome 正常提交。

---

## 3. 新增测试（round23-home-context-detail.spec.ts，35 -> 43 例）

将广播 mock 的载荷类型放宽为 `BroadcastRuntimePayload { resourceType: string; resourceId: string; isFavorite: unknown }`（仅测试窄化，生产 `FavoriteChangedPayload` 仍为 isFavorite: boolean）。`favoriteService.onFavoriteChanged` 经 `(window).electronAPI` 以 any 形态调用 mock，因此本 mock 回调用运行时载荷类型是干净的无类型断言方案。

新增 8 例（全部为组件行为测试，非源码字符串断言）：

1. **匹配身份但缺失 isFavorite -> 忽略**：`isFavorite: undefined`，aria-pressed 与 `--on` class 不变。
2. **isFavorite 为字符串 "false" -> 忽略**：不显示为已收藏（字符串 "false" 在模板布尔上下文本会为真，布尔门禁必须拦截）。
3. **isFavorite 为字符串 "true" -> 忽略**。
4. **isFavorite 为数字 0 和 1 -> 均忽略**（0 与 1 均非 boolean）。
5. **isFavorite 为 null -> 忽略**。
6. **畸形广播后合法 true 广播仍可更新**：先注入多个畸形广播（"false"/0/undefined），再注入合法 true，aria-pressed 变为 true。
7. **畸形广播后合法 false 广播仍可更新**：先注入畸形广播（"true"/1），再注入合法 false，aria-pressed 变为 false。
8. **畸形广播不递增 broadcastRevision**：发起 deferred 本地 toggle 请求；请求在途注入畸形匹配广播（"false"/0/undefined）；本地请求 resolve 后，其合法 outcome 必须正常提交为已收藏（若畸形广播错误递增 revision，此用例将失败）。

既有 35 例（含广播一致性 9 例、收藏切换、封面失败、长名称 Unicode、Tag 路由、四语言、源码门禁、HomeView 集成、危险动作零接线）全部保留，未删除、未弱化。

---

## 4. 验证命令结果（本轮真实输出）

1. `npx tsc --noEmit --pretty false` -> exit 0 / 0 diagnostics。
2. `npx vitest run src/tests/round23-home-context-detail.spec.ts --silent=passed-only` -> **43 passed / 0 failed**。
3. `npx vitest run src/tests/home-workspace-shell.spec.ts src/tests/round23-home-selection.spec.ts src/tests/round23-home-context-detail.spec.ts --silent=passed-only` -> **105 passed / 0 failed**（11 + 51 + 43）。
4. `npm run test:run -- --silent=passed-only` -> **277 files / 5526 tests：5521 passed / 4 skipped / 1 failed**（唯一失败为既有 `recommendation-performance` PERF-03 6122ms>6000 本机计时抖动；隔离复跑 recommendation-performance **14/14 passed**，按 ACCEPT-034/035/060/071/072 判例，与本轮零相关）。
5. `npm run build` -> exit 0（8.53s）。
6. `npm run electron:smoke` -> **PASS**：app-ready/db-ready/window-created/page-loaded；preload 235 键；显式绝对临时数据根（日志“使用临时数据根（真实 SaveData 不受影响）”）；真实 database.db 后 SHA-256 `165FC9...` 不变；临时目录已清理；正常退出（exit 0）。
7. `git diff --check` -> exit 0（仅 LF/CRLF 提示，无空白错误）。
8. 本批无纯 `.js` 修改 -> `node --check` 不适用（按要求声明）。

---

## 5. 安全基线核对

- HEAD：`9b6f0d50928facee78b33a1165bac3e98bc0b6f9`（与任务给定一致，未回退）。
- `origin.pushurl`：DISABLED；`push.default`：nothing。
- 真实 `SaveData/database.db`：SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC mtime `2026-08-22T06:49:23.0632836Z` —— 三项与授权基线完全一致（前后均复核，本轮未改动）。
- Backups：670 files / 65863680 bytes。
- `pet-data.json`：不存在。
- 桌宠冻结区：零改动。
- `src/fun-ui` 既有脏子模块状态：保留，未修改、未清理、未覆盖。
- 未使用 reset/checkout/restore/clean/stash；未 commit、未 push、未修改 remote。
- 临时产物：`grm-smoke-*` 0；本轮 electron:smoke/ensure-electron-native 产生的空 `grm-abi-probe-*` 临时目录已清理；无新增 tmp/bak/orig/rej/coverage/调试产物。
- 测试仅使用 mock/内存 i18n + 独立绝对临时目录，零访问真实 SaveData。

---

## 6. 范围外明确未进入

- 未进入 23A-12（文件夹/资源组成员）、23A-13（相似推荐）、23A-14（可用性/缺盘）。
- 未修改任何禁止文件（见 §1）；未重构其它区域。

**等待 Codex 独立重新验收，不自行宣称通过。**