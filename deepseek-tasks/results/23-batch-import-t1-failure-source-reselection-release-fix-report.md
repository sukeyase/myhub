# 第23阶段｜批量导入失败门禁与来源重选释放修复（ACCEPT-101 返工）报告

- 日期：2026-08-25
- 范围：只关闭 ACCEPT-101 两项生产 P1（T1 全失败仍走 T2、重试/重选不释放旧 source）与一项类型门禁（累计新增 `getExistingItems?: () => any[]`）；**未进入**批量导入元数据、公共 Tag、最终确认页与结果摘要重做，未进入 23B-03。
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 验收前 HEAD：`013962d0264829c68bd7e0d6fe18b865249c102a`；`origin.pushurl=DISABLED`；`push.default=nothing`。

---

## 1. 两项生产缺陷的根因与代码落点

**缺陷 1：T1 返回全失败摘要后仍会执行 T2（useBatchImportCoordinator.ts confirm）**

- 根因：`executeBatchImport()` 的持久化失败被收敛为 `{ succeeded: 0, failed: n }` 摘要而不抛异常；confirm 在（原）第 535 行用 `groupingEnabled + draftSessionToken + draftConfirm.length` 判断，**没有把 `result.succeeded` 纳入 T2 门禁**。因此主资源一个也没写入时，`mediaGroupCommitDraft` 仍会被调用。
- 修复：在 T2 门禁中加入 `result.succeeded > 0`——只有 T1 确实导入至少一个资源才允许尝试 T2；T1 全失败摘要（succeeded=0/failed>0）与 T1 真实抛异常（外层 catch）都必须为零 T2。部分成功进入 T2 后仍服从主进程 fresh resolution 的最终权威（不伪造已导入、不绕过 DraftSession/CAS/事务门禁）。
- 未改变 `executeBatchImport` 的写入/回滚语义；不依赖测试 mock 永远成功；普通导入摘要、`onImported` 与成功通知行为保持稳定（仅 `result.succeeded > 0` 时触发）。

**缺陷 2：重新选择/扫描重试没有释放旧 source，`releaseSource()` 是未接线的死入口（useBatchImportCoordinator.ts / BatchImportDialog.vue）**

- 根因：`useBatchImportCoordinator.ts` 定义并导出 `releaseSource()`（调用 `importSourceRelease`），但全量生产引用复扫没有任何调用方。`BatchImportDialog.vue` 的扫描失败重试 `handleRetryScan()` 调用 `coordinator.close()`（只撤销当前 draft，不放 source）后立即重新 `openForResourcePage`，导致旧 source token 遗留至 TTL，且旧 source 的其他子 draft 不按 “Back/reselect/source release” 契约级联撤销；反复操作累积 source token，可能提前触发容量上限。
- 修复：把 `releaseSource()` 改为 **await 的异步入口**，有 source token 时等待 `importSourceRelease`；成功后再清理旧 operation；明确处理 `{ ok:false }` 与 IPC 异常（不静默创建新 source，返回脱敏、可重试错误）；无 source token 时安全释放本地 operation（不发送空 token）。`handleRetryScan()` 改为先 `await coordinator.releaseSource()`，成功后再 `openForResourcePage`，避免旧源释放与新源创建之间竞态。

**类型门禁：累计新增 `any[]`（BatchImportService.ts）**

- 根因：`preflightImportConflicts` 的参数 `getExistingItems?: () => any[]` 是累计新增一处类型逃逸；其复用 `buildExistingPathSet(getExistingItems: () => any[])` 也迫使调用方继续使用 `any[]`。
- 修复：新增真实最小类型 `ExistingResourcePathLike`（`resourcePath?: string | { value?: string } | null`），把 `buildExistingPathSet`、`preflightImportConflicts` 一并收窄；`BatchImportDependencies.getExistingItems` 同步收窄。未使用 any/`@ts-ignore`/`@ts-nocheck`/`unknown as X`；未改 tsconfig；保持动态 getter 与重复路径规范化行为不变。

---

## 2. T1 成功 / 全失败 / 抛错 / 部分成功到 T2 的完整矩阵

| 场景 | T1 `result.succeeded` | T2 是否尝试（`mediaGroupCommitDraft` 次数） | T2 权威归属 |
|---|---|---|---|
| T1 成功（至少 1 个主资源） | >0 | 仅当 `groupingEnabled && draftSessionToken && draftConfirm` 非空时 1 次 | 主进程 fresh resolution 最终权威；不伪造已导入、不绕过 DraftSession/CAS/事务门禁 |
| T1 部分成功（部分主资源导入） | >0 | 同成功路径（可进 T2）；缺失主资源由 fresh resolution 判定，不为缺失主资源创建错误分组 | 同上 |
| T1 全失败摘要（succeeded=0/failed>0，saveData 被收敛） | 0 | **0 次**（`result.succeeded > 0` 为 false） | 零 T2 调用；零 companion/媒体组/广播 |
| T1 真实抛异常（外层 catch） | —— | **0 次**（异常跳到 confirm 的 catch，未到达 T2） | 零 T2 调用；`confirm` 返回 null |
| 分组关闭 | 任意（含成功/全失败） | **0 次**（`groupingEnabled` 为 false） | 无论 T1 结果如何，T2 始终 0 次 |

约束保持：

- 不修改 `executeBatchImport` 的现有写入/回滚语义（本报告只改 T2 门禁一行）。
- 部分成功进 T2 时，payload 仍来自用户确认的 `draftConfirm`（成员与角色覆盖）；主进程 fresh/事务复核为最终权威。
- 不得通过让测试 mock 永远成功来隐藏失败分支；新增测试覆盖真实失败摘要与真实抛错。
- 普通导入摘要、`onImported` 与通知行为保持稳定（`result.succeeded > 0` 时触发，与 T2 门禁一致）。

---

## 3. Close / Back / 重选 / 重试 / release / TTL / destroyed 作用域矩阵

| 触发 | 调用入口 | 作用域 | draft 状态 | source token | 后续提交返回 |
|---|---|---|---|---|---|
| 普通 Close / ESC / 遮罩 | `close()` → `media-group-revoke-draft`（只撤销当前 draft） | 仅当前 draft | revoked（保留期） | **保留到 TTL**（不释放，沿用既有契约） | `DRAFT_SESSION_REVOKED` |
| Back / 重新选择来源 / source release | `releaseSource()` → `importSourceRelease` | 该 source 全部子 draft | revokeSource + revokeBySource → revoked | 释放（删除/标记） | `DRAFT_SESSION_REVOKED`（子 draft） |
| 扫描失败重试 | `handleRetryScan()` → `await releaseSource()` → `openForResourcePage` | 先释放旧 source（旧子 draft 级联），再创建新 source | 旧 draft 级联 revoked；新 source 可用 | 先释放旧 token，再铸造新 token（串行，无竞态） | 旧：REVOKED；新：active |
| source TTL 到期 | `sourceToken.expireSource` → `draftSession.expireBySource` | 该 source 全部 active/committing 子 draft | expired tombstone | expired（revokeReason=expired） | `DRAFT_SESSION_EXPIRED` |
| session TTL 到期 | `evictExpired`/惰性 | 该 session | expired tombstone | 不变 | `DRAFT_SESSION_EXPIRED` |
| webContents destroyed | `deleteBySender`（lifecycle 接线） | 该 sender 全部 source+draft | 删除记录 | 删除 | `DRAFT_SESSION_NOT_FOUND` |

要点：

- 普通 Close 的作用域**不扩大**：仍只 `media-group-revoke-draft`，不改回 source 级联；只有真实来源替换路径（Back/重选/重试/release）调用 `releaseSource()`/`importSourceRelease`。
- 已通过的父 source TTL → expired、单 draft revoke、destroyed sender 语义保持不变。

---

## 4. releaseSource 的等待、失败与竞态处理

```ts
// useBatchImportCoordinator.ts（改造后）
/** Back/重新选择来源/扫描失败重试：先释放旧 source（等待 importSourceRelease），成功后再清理旧 operation。
 *  有 source token 时等待释放结果；释放失败返回可重试错误，不静默创建新 source。
 *  无 source token（旧环境/回退路径）时仅安全释放本地 operation，不发送空 token。 */
async function releaseSource(): Promise<{ ok: boolean; message?: string }> {
  const ipc = getIpc()
  const src = state.sourceToken
  if (src && ipc && typeof ipc.importSourceRelease === 'function') {
    try {
      const rel = await ipc.importSourceRelease({ sourceToken: src })
      if (rel && rel.ok) {
        dispOp(currentOp)          // 释放成功后清理旧 operation（取消 waiter + 释放锁 + 重置状态）
        return { ok: true }
      }
      // 释放失败：不清空本地状态/旧 source token，保留以便重试；返回脱敏、可重试错误
      return { ok: false, message: '释放旧导入来源失败，请重试' }
    } catch {
      return { ok: false, message: '释放旧导入来源失败，请重试' }
    }
  }
  // 无 source token 或 IPC 不可用：安全释放本地 operation，不发送空 token
  dispOp(currentOp)
  return { ok: true }
}
```

**失败与竞态处理**：

| 情况 | 行为 |
|---|---|
| `importSourceRelease` 返回 `{ok:true}` | `dispOp` 清理旧 operation（含取消 waiter、释放锁、重置状态）→ 返回 `{ok:true}`；调用方随后可创建新 source |
| `importSourceRelease` 返回 `{ok:false}` | **不清空本地状态/旧 source token**；返回 `{ok:false, message:'释放旧导入来源失败，请重试'}`；调用方（handleRetryScan）设置 `state.scanError` 为脱敏消息并返回，**不创建新 source**；可再次重试 |
| `importSourceRelease` 抛异常 | 同上（catch 分支）；不静默继续；显示稳定、脱敏的可重试错误 |
| 无旧 `sourceToken`（非受信/回退路径） | 仅 `dispOp` 本地释放；**不调用** `importSourceRelease`，不发送空 token |
| 快速重复点击重试 | `retrying` 守卫阻断第二击：不并发释放、不并发创建第二个新 source |
| 旧 source 子 draft | 由主进程 `revokeSource + revokeBySource` 级联撤销；重试是**先释放旧 source 再创建新 source**（await 串行），新 source 不会被旧释放操作误伤 |

---

## 5. 删除 any 后的真实类型结构

```ts
// BatchImportService.ts（新增，真实最小类型）
/** 最小既有资源路径读取类型：resourcePath 直接为字符串，或带 value 的引用形态（如 ResourceField/引用对象）。 */
export interface ExistingResourcePathLike {
  resourcePath?: string | { value?: string } | null
}

// BatchImportDependencies.getExistingItems 由 () => any[] 收窄为：
getExistingItems: () => ExistingResourcePathLike[]

// buildExistingPathSet 签名收窄 + 循环改为双分支安全读取（不依赖 any、无 unknown as X）：
export function buildExistingPathSet(getExistingItems: () => ExistingResourcePathLike[]): Set<string> {
  const set = new Set<string>()
  const existingItems = getExistingItems()
  for (const item of existingItems) {
    try {
      const rp = item?.resourcePath
      if (typeof rp === 'string') {
        if (rp.trim() !== '') set.add(normalizePathForComparison(rp))
      } else if (rp && typeof rp === 'object' && 'value' in rp) {
        const v = rp.value
        if (typeof v === 'string' && v.trim() !== '') set.add(normalizePathForComparison(v))
      }
    } catch {
      // 跳过无法读取路径的资源
    }
  }
  return set
}

// preflightImportConflicts 的 getExistingItems 参数收窄：
export function preflightImportConflicts(
  candidates: ImportCandidate[],
  descriptor: ResourceClassDescriptor | undefined,
  getExistingItems?: () => ExistingResourcePathLike[],
): ImportConflictInfo[]
```

要点：类型正确表达了实际读取的 `resourcePath`（直接 string，或带 `value` 字符串的引用形态；可选项缺失时安全跳过）；`buildExistingPathSet` 同时收窄，避免调用方被迫回到 `any[]`。未使用 any/`@ts-ignore`/`@ts-nocheck`/`unknown as X`，未改 tsconfig，未引入虚假宽接口；动态 getter 与重复路径规范化行为保持不变。

---

## 6. 新增测试名称及其实生产入口

全部位于 `src/tests/round23-batch-import-scan-conflict-grouping.spec.ts`（挂载真实 `BatchImportDialog`，读取 `useBatchImportCoordinator` 单例，用 mock electronAPI 驱动真实协调器/扫描入口；仅使用内存/mock，不访问真实 SaveData）。

| 测试 | 真实生产入口 |
|---|---|
| T1 返回全失败摘要（succeeded=0/failed>0）…`mediaGroupCommitDraft` 0 次 | `coordinator.confirm` → `executeBatchImport`（saveData 拒绝）→ T2 门禁 |
| T1 真实抛异常：`mediaGroupCommitDraft` 0 次 | `coordinator.confirm` → `executeBatchImport`（existingItems getter 抛错）→ 外层 catch |
| 分组开启、T1 succeeded>0：T2 恰好一次，payload 来自 draftConfirm | `coordinator.confirm`（saveData 成功）→ `mediaGroupCommitDraft` 参数断言 |
| 分组关闭：无论 T1 成败，`mediaGroupCommitDraft` 0 次 | `coordinator.confirm`（分组默认关闭） |
| 扫描失败重试：释放旧 source 恰好一次并携带旧 sourceToken，随后创建新 source | `handleRetryScan` → `releaseSource()`（`importSourceRelease`）→ `openForResourcePage` |
| 普通 Close 不释放 source，仅撤销当前 draft | `coordinator.close()` → `media-group-revoke-draft` |
| 快速重复点击重试：只释放一次，不并发创建第二个新 source | `handleRetryScan` + `retrying` 守卫 |
| `importSourceRelease` 返回 ok:false：不静默创建新 source，显示脱敏可重试错误 | `handleRetryScan` → `releaseSource()` 失败分支 |
| `importSourceRelease` 抛异常：不静默创建新 source | `releaseSource()` catch 分支 |
| 无旧 sourceToken（非受信路径）重试：不发送空 token | `handleRetryScan` → `releaseSource()`（无 token） |

既有测试（1–16、分组开关、Close、长路径等）全部保留并通过；未删除或弱化任何既有断言。

---

## 7. TypeScript / 定向 / 全量 / Build / Emoji / node check / diff check / Electron smoke（真实结果）

| 验证项 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| 定向（media-group-ipc / preload-contract / commit-revocation-gate / import-policy-contract / entry-unification / scan-conflict-grouping / useBatchImport-concurrency） | **7 files / 240 passed / 0 failed** |
| `npm run test:run -- --silent=passed-only`（全量） | **288 files / 1 file failed；5793 passed / 1 failed / 4 skipped（5798 tests）**。唯一失败为未修改的 `recommendation-performance.spec.ts`（PERF 严格墙钟预算）。隔离复跑该文件 **14/14 passed**，属本机并行负载型墙钟抖动，与本轮零相关（未触碰推荐引擎/预算/timeout） |
| `npm run build` | exit 0，980 modules（6.67s） |
| `node scripts/check-ui-emoji.js` | exit 0，通过：正式 UI 无 Emoji/符号图标 |
| `git diff --check` | exit 0 |
| 新增/修改 JavaScript `node --check` | 9 个文件（media-group-repository.js / dialog-handlers.js / import-scanner-handlers.js / media-group-handlers.js / preload.js / public/preload.js / import-draft-session.js / import-policy.js / import-source-token.js）全部 exit 0。本轮仅改 .ts/.vue，无新增 JS 修改 |
| `npm run rebuild:electron` | exit 0 |
| `npm run electron:smoke` | **PASS**：app-ready / db-ready / window-created / page-loaded；preload 注入 243 键；真实 SaveData 数据库后 SHA-256 `a332b176...90d2f` 前后一致；临时数据根已清理；Electron 正常退出（exit 0） |
| `npm run rebuild:node` | exit 0（恢复 Node ABI） |

声明：全量测试如实报告为 1 file failed / 5793 passed / 4 skipped，不写“全部通过”；唯一失败为既有推荐性能墙钟抖动，隔离复跑通过，已如实记录。

---

## 8. 数据库、Backups、pet-data、Git 与临时目录前后核对

| 项 | 值（前后一致） |
|---|---|
| HEAD | `013962d0264829c68bd7e0d6fe18b865249c102a` |
| origin.pushurl | DISABLED |
| push.default | nothing |
| 真实 `SaveData/database.db` SHA-256 | `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` |
| database.db 大小 | 446464 bytes |
| database.db UTC mtime | `2026-08-23T08:43:58.4133014Z` |
| 主 Backups | 670 files / 65863680 bytes |
| pet-data.json | 不存在 |
| 临时目录 | 无 grm-smoke-* / grm-cdp-* / grm-test-* 残留；仅有一个 2026-08-22 既有 `grm-round23-accept-*` 非空目录保持原样（非本轮产物，未误删/未归因） |
| 用户素材 | disguise/、disguise - 副本/ 与两张 README 图片删除保持原样 |
| `src/fun-ui` | 既有脏子模块（m）保留，未触碰 |
| 三套 D 主题视觉基准 | 零改动 |

未执行 reset/checkout/restore/clean/stash；未覆盖用户修改；未安装依赖（未 npm install/npm ci）；未 commit/push/publish/创建 PR/修改 remote。

---

## 9. 明确未进入事项

- **未进入 23B-03**（批量导入元数据编辑、公共 Tag 编辑、最终确认页、导入结果摘要重做）。
- 未修改 `App.vue` 架构、`GenericResourceView.vue` 架构、既有 `executeBatchImport` 写入/回滚语义、`media-group-confirm-candidates` 对外行为、`applyPreparedImportTx` 对外行为、数据库迁移、主题/首页/分类中心/详情/推荐、桌宠、`src/fun-ui`、`package.json`/lockfile/`tsconfig`、三套 D 主题视觉基准。
- 已通过的主进程 DraftSession/source token/事务协议未被改动（本轮只改 renderer coordinator 一行 T2 门禁、releaseSource 异步化与重试接线，以及 BatchImportService 类型收窄）。
- 未新增 locale 键；未自行标记验收通过。

---

## 10. 文档同步与下一任务

- `CURRENT-STATE.md`：登记本轮实施证据（ACCEPT-101 三项问题已修复，等待 Codex 独立验收）；未进入批量导入元数据/Tag/最终确认页/结果摘要。
- `MASTER-PLAN.md`：更新 23B-02 契约返工块注，登记第七轮实施定稿与等待验收状态；保留 23B-02 未通过、禁止实施/进入 23B-03 的状态与冻结范围。
- 等待 Codex 独立验收。若验收通过，下一唯一任务为按 Codex 结论决定是否进入 23B-03（批量导入元数据 Tag 确认与最终确认结果摘要）；Round 23B 继续冻结 App.vue；不得同时修改协调器公开状态机语义、BatchImportService 持久化/写入语义或 GenericResourceView 架构。
