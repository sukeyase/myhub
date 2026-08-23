# 第23阶段|首页右栏收藏广播一致性修复 - 实施报告

- 日期：2026-08-23
- 阶段：第23阶段|首页右栏收藏广播一致性修复（ACCEPT-072 返工）
- 状态：**已实施，等待 Codex 独立重新验收；不自行宣称通过。**
- 前置：ACCEPT-072 判定不通过，唯一阻断为 HomeResourceContextContent.vue 未消费收藏状态跨窗口广播。本报告只关闭该阻断，不进入「第23阶段|首页右栏文件夹与资源组成员」。

---

## 1. 实际修改的文件

| 文件 | 变更类型 | 说明 |
|---|---|---|
| `src/components/home/HomeResourceContextContent.vue` | 修改 | 复用 `favoriteService.onFavoriteChanged` 建立广播订阅；按规范 `resourceType + resourceId` 与当前 `detail.reference` 精确匹配；身份代次 + 广播修订号 + 请求 token 三重门禁处理请求/广播竞态；卸载恰好调用一次 disposer |
| `src/tests/round23-home-context-detail.spec.ts` | 修改 | 26 例基础上新增 9 例广播一致性行为测试（共 35 例）；新增真实 preload 订阅形状 mock（捕获 `onResourceFavoriteChanged` callback，返回可断言 disposer） |
| `deepseek-tasks/results/23-home-context-detail-broadcast-fix-report.md` | 新增 | 本报告 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 增量更新 |

范围外未修改任何文件。未修改 `favoriteService.ts`、`useFavorites.ts`、`HomeView.vue`、`HomeWorkspaceShell.vue`、`useHomeSelection.ts`、`useDetailPanelState.ts`、`useWorkspacePanels.ts`、`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`、`ResourceActionHandlers.ts`、Electron/preload/IPC/数据库/迁移/Repository、主题、批量导入、桌宠、package.json/lock/tsconfig/vite。

---

## 2. 广播身份比较方式

组件通过 `onFavoriteChanged(handleFavoriteChanged)`（favoriteService 唯一服务入口）建立订阅；不直接调用 `window.electronAPI.onResourceFavoriteChanged`，未另建第二套服务入口。

`handleFavoriteChanged(payload)` 只在一个条件下更新右栏收藏状态：

- `alive === true`（组件未被卸载）；
- `matchesCurrentIdentity(payload)` 为 true，即：`normalizeResourceType(payload.resourceType) === props.detail.reference.resourceType` 且 `payload.resourceId === props.detail.reference.resourceId`。

说明：`normalizeResourceType` 是项目既有的权威规范化（与全应用同源，别名折叠）；`detail.reference` 是 HomeView 经 `createResourceReference`/`normalizeResourceType` 生成的规范 ResourceReference。匹配只依据规范 resourceType + resourceId，不使用名称、`pageId`、数组位置或非权威 key。

- 同 ID、不同 resourceType 的广播：`normalizeResourceType(其它类型) !== 当前 resourceType` -> 忽略；
- 不同 resourceId 的广播：`payload.resourceId !== 当前 resourceId` -> 忽略；
- 空白 resourceType：`normalizeResourceType(空串) === 空字符串 !== 当前 resourceType` -> 忽略；
- 未知/容器类型：经规范化回退为空/未匹配 -> 忽略；
- 畸形/非字符串 payload：`favoriteService.onFavoriteChanged` 内部的守卫（`typeof resourceId !== string || typeof resourceType !== string`）提前返回，不会进入业务回调；组件自身的 `matchesCurrentIdentity` 仅对 string 比对，安全。

---

## 3. 生命周期

- **订阅一次**：组件 setup 时调用 `disposeFavoriteChanged = onFavoriteChanged(handleFavoriteChanged)`。环境不支持时 `onFavoriteChanged` 返回 no-op disposer，组件仍安全。
- **卸载恰好一次**：`onBeforeUnmount` 中置 `alive = false`，若 `disposeFavoriteChanged` 非空则调用并置回 `null`。卸载后晚到广播因 `alive === false` 直接 return，零状态写入、零异常、零通知。
- **A到B 切换隔离**：`watch(() => props.detail)` 在实体切换时递增 `identityGeneration`（作废旧身份的在途请求与旧广播）、重置封面失败态、清空收藏 pending、并 `resyncFavorite()` 到新实体已提交状态。旧实体 A 的广播即使晚到，`matchesCurrentIdentity` 因当前 reference 已是 B 而返回 false，不会污染 B。
- **封面失败态/pending/favState 随实体切换正确隔离**：封面失败态在 watch 中清零；收藏显示由 `resyncFavorite()` 同步到新实体；在途 pending 由请求的 finally 结束。

---

## 4. 本地请求与广播竞态处理

本地收藏请求仍然只经 `favoriteService.toggleFavorite`（唯一入口）。`handleFavorite()` 采用三重门禁隔离竞态：

1. **身份代次**：请求开始时捕获 `identityGeneration`；settle（成功/失败/finally）时若 `gen !== identityGeneration` 则实体已切换（A到B），不写 favState、不回滚、不强改 pending。
2. **请求 token**：每次发起请求 `++requestToken` 并捕获 `token`；settle 时若 `token !== requestToken` 说明已有更新请求，不写状态、不强改 pending；pending 只由发起请求真正 settle 结束。
3. **广播修订号**：请求开始时捕获 `broadcastRevision`；settle 时若 `broadcastRevision !== rev` 说明期间有匹配广播更新了 favState（更权威/更新），不得用旧 outcome 覆盖较新广播状态，保留广播结果。

响应真实顺序说明：本窗口自己发起的 `favorite-set` 会先由主进程广播 `resource-favorite-changed`，再完成 invoke 返回。因此本地请求在途时自身也会收到匹配广播（`broadcastRevision` 会变化）；组件因此在 settle 时以修订号是否变化判断是否还有比本地 outcome 更新的状态：若无变化则用 outcome（commit-after-success）；若有变化则保留广播状态。这同时兼容了自己发起与其它窗口并发修改两种真实时序。

- 失败回滚：失败时仅在 `token === requestToken && gen === identityGeneration && broadcastRevision === rev` 下 `favState = isResourceFavorited(props.detail.resource)`（回到已提交状态），不伪造成功；toast 由 favoriteService 统一发出。
- `pending` 期间 `if (pending.value) return` 防止对同一当前实体重复发起请求（幂等）。
- 不通过 `setTimeout`、强制重载列表或再次查询数据库掩盖竞态。
---

## 5. 新增测试（round23-home-context-detail.spec.ts，26 -> 35 例）

新增 `installBroadcastApi()` mock：模拟真实 preload 订阅形状 `onResourceFavoriteChanged(callback) -> disposer`。`favoriteService.onFavoriteChanged` 会在内部包一层校验后注册给 preload；测试捕获该 wrapper 作为广播回调，逐个触发等价于真实广播到来；并用 `disposers` 记录每次注册返回的 disposer 以便断言。

新增 9 例：

1. **匹配当前 resourceType + resourceId 的广播更新 aria-pressed 与图标**：命中 `games + g1` 广播置 true/false，`aria-pressed` 与 `--on` class 同步变化。
2. **同 resourceId、不同 resourceType 的广播不更新**：`novel/g1`、`video/g1` 广播不改 `aria-pressed`。
3. **不同 resourceId 的广播不更新**：`games/g2` 广播不改 `aria-pressed`。
4. **A到B 切换后 A 的广播不污染 B**：先 A 收藏 true，切到 B（初始 false），A 的 `games/g1` 晚到广播不改变 B；B 的 `novel/n1` 匹配广播可正常更新 B。
5. **B 的匹配广播可正常更新 B**：并入用例 4 末段断言。
6. **组件卸载调用 disposer 恰一次**：`onResourceFavoriteChanged` 恰调用一次、返回的 disposer 恰调用一次。
7. **卸载后晚到回调零状态写入、零异常**：卸载后触发广播不抛异常。
8. **本地 toggle 请求 pending 时收到匹配广播，旧请求 resolve 后不得覆盖广播状态**：点击后在途广播 true、再广播 false，随后本地请求 resolve true；断言最终保留广播的 false（不覆盖）。
9. **旧实体请求晚到不得结束新实体 pending 或覆盖新实体状态**：A 请求在途，切到 B，A 的 resolve 晚到不影响 B 的 pending/状态；B 可再正常发起并完成。

既有 26 例（成功/失败回滚/pending 幂等/不可收藏/封面失败/长名称 Unicode/Tag 路由/四语言/源码门禁/HomeView 集成/危险动作零接线）全部保留，未删除、未弱化。

---

## 6. 验证命令结果（本轮真实输出）

1. `npx tsc --noEmit --pretty false` -> exit 0 / 0 diagnostics。
2. `npx vitest run src/tests/round23-home-context-detail.spec.ts --silent=passed-only` -> **35 passed / 0 failed**。
3. `npx vitest run src/tests/home-workspace-shell.spec.ts src/tests/round23-home-selection.spec.ts src/tests/round23-home-context-detail.spec.ts --silent=passed-only` -> **97 passed / 0 failed**（11 + 51 + 35）。
4. `npm run test:run -- --silent=passed-only` -> **277 files / 5518 tests：5514 passed / 4 skipped / 0 failed**。
5. `npm run build` -> exit 0（8.79s）。
6. `npm run electron:smoke` -> **PASS**：app-ready/db-ready/window-created/page-loaded；preload 235 键；显式绝对临时数据根 `grm-smoke-1D366H`（日志“使用临时数据根（真实 SaveData 不受影响）”）；真实 database.db 后 SHA-256 `165FC9...` 不变；临时目录已清理；正常退出（exit 0）。
7. `git diff --check` -> exit 0（仅 LF/CRLF 提示，无空白错误）。
8. 本批无纯 `.js` 修改 -> `node --check` 不适用（按要求声明）。

---

## 7. 安全基线核对

- HEAD：`9b6f0d50928facee78b33a1165bac3e98bc0b6f9`（与任务给定一致，未回退）。
- `origin.pushurl`：DISABLED；`push.default`：nothing。
- 真实 `SaveData/database.db`：SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC mtime `2026-08-22T06:49:23.0632836Z` —— 三项与授权基线完全一致（前后均复核，本轮未改动）。
- Backups：670 files / 65863680 bytes。
- `pet-data.json`：不存在。
- 桌宠冻结区：零改动。
- `src/fun-ui` 既有脏子模块状态：保留，未修改、未清理、未覆盖。
- 未使用 reset/checkout/restore/clean/stash；未 commit、未 push、未修改 remote。
- 临时产物：`grm-smoke-*` 0（electron:smoke 已清理）；无新增 tmp/bak/orig/rej/coverage/调试产物。
- 测试仅使用 mock/内存 i18n + 独立绝对临时目录，零访问真实 SaveData。

---

## 8. 范围外明确未进入

- 未进入 23A-12（文件夹/资源组成员）、23A-13（相似推荐）、23A-14（可用性/缺盘）。
- 未修改任何禁止文件（见 §1）；未重构其它区域。

**等待 Codex 独立重新验收，不自行宣称通过。**
