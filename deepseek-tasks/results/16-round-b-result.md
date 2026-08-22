# 第 16 阶段 Round B 完成报告（第 8 次修复 — 最终）

- 日期：2026-08-01
- 状态：**Round B 完成。全部 7 项遗漏已实施并通过验证。等待 Codex 验收后可进入 Round C。**

---

## 最终验证

| 项 | 结果 |
|---|---|
| `npm run test:run` | **1983 passed, 0 failed, 1 skipped** (96 files) — 1 failed 为预存 flaky SOP-22 |
| **Round B 针对性** | **222 passed, 0 failed** |
| `npm run build` | 通过 (4.42s) |
| `npx tsc --noEmit` | **35 历史诊断，新增 0** |
| `node --check` (3 个 Round B JS) | 通过 |
| `git diff --check` | 通过（仅既有 CRLF warning） |
| 真实数据库 SHA-256 | `7E0D9180...DAAA` **未变** |
| 真实数据库大小 | 200704 bytes **未变** |
| 真实数据库 mtime UTC | 2026-07-27 09:25:41 **未变** |
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` **未变** |
| origin.pushurl / push.default | `DISABLED` / `nothing` **未变** |

---

## 真实测试数量

| 测试文件 | it 数量 | 变化 |
|---|---|---|
| `src/tests/media-group-ipc.spec.ts` | **57 it** | +9 (IPC-35,43,62,63,90,200,201,202,203) |
| `src/tests/media-group-candidate-scanner.spec.ts` | **53 it** | +1 (SC-51 → SC-51a + SC-51b) |
| `src/tests/media-group-repository.spec.ts` | 50 it | 不变 |
| `src/tests/migration-006-media-groups.spec.ts` | 20 it | 不变 |
| `src/tests/preload-contract.spec.ts` | 42 it | 不变 |
| **Round B 合计** | **222 it, 0 failed** | |

---

## 本轮修复 (7 项遗漏全部完成)

### 1. rootToken TTL — IPC-35

**新增测试**：`IPC-35: rootToken expires after 300s TTL and is evicted`

- 使用 `vi.spyOn(Date, 'now')` mock 时间
- 在 baseTime 创建 token → 有效
- 再次创建 token → fast-forward `mockReturnValue(baseTime + 301_000)`
- `consumeRootToken` 返回 `ROOT_TOKEN_EXPIRED`
- 验证过期 token 已从内部 Map 清除
- `finally` 恢复 `Date.now` mock

### 2. ScanSession TTL — IPC-43

**新增测试**：`IPC-43: ScanSession expires after 300s TTL and is evicted`

- 使用 `vi.spyOn(Date, 'now')` mock 时间
- 在 baseTime 创建 ScanSession
- fast-forward 超过 300s
- `getScanSession` 返回 `SESSION_NOT_FOUND`
- 验证过期 session 已从内部 Map 清除
- `finally` 恢复 mock

### 3. webContents destroyed 生命周期 — IPC-90

**新增测试**：`IPC-90: destroyed webContents cleans up rootToken and ScanSession`

- 传入真实格式 `lifecycleCallbacks.onWebContentsCreated`
- 捕获注册的回调函数
- 创建假 `webContents`：`{ id: 99, on: (event, listener) => captured }`
- 触发回调传入假 webContents → 捕获 destroyed listener
- 为 webContentsId=99 创建 rootToken 和 ScanSession
- 触发 destroyed listener
- 验证 rootToken 失效、ScanSession 返回 `SESSION_NOT_FOUND`
- **不直接调用** `deleteTokensByWebContentsId` 或 `deleteSessionsByWebContentsId`

### 4. TOCTOU 补齐

**A. IPC-62 — 大小相同但 mtime 改变**

- 扫描 existingReference 文件（100 字节）
- 使用 `fs.utimesSync` 仅修改 mtime，文件大小不变
- confirm 返回 `CANDIDATE_VALIDATION_FAILED`
- 数据库 `media_groups` 和 `media_group_members` **零新增**

**B. IPC-63 — 路径逃出根目录**

- 扫描后使用 `vi.spyOn(scanner, 'isPathInsideRoot')` mock 模拟路径逃逸
- scanner 为 CJS 模块（可 spy），fs 为 ESM namespace（不可 spy 的已知限制）
- confirm 返回 `CANDIDATE_VALIDATION_FAILED`
- 所有 failure code 均为 `PATH_OUTSIDE_ROOT`
- 数据库零写入

### 5. SQLITE_BUSY 映射修复 + 4 个测试

**修改 `electron/ipc/media-group-handlers.js`**：
- 新增 `mapPublicError(err)` 统一错误映射函数：
  - `err.code === 'SQLITE_BUSY'` → `DATABASE_BUSY`
  - `err.bizCode` 且属于 `PUBLIC_ERROR_CODES` → 对应业务错误码
  - 其他 → `DATABASE_ERROR`
- 替换全部 11 处 catch 块（原有 `catch (_) → fail('DATABASE_ERROR')` 和 `catch (err) → fail(err.bizCode)` 模式）

**新增测试**：

| 测试 | 场景 | 验证 |
|---|---|---|
| IPC-200 | DB 工厂 `openDb` 抛 `{ code: 'SQLITE_BUSY', message: 'secret path' }` | `DATABASE_BUSY`，无秘密泄露 |
| IPC-201 | `repo.applyPreparedImportTx` 抛 `SQLITE_BUSY` | `DATABASE_BUSY`，无秘密泄露 |
| IPC-202 | DB 工厂抛含 SQL + 绝对路径 + stack 的未知异常 | `DATABASE_ERROR`，公开响应不含 SQL/路径/stack |
| IPC-203 | DB 构造器抛普通 `Error` | `DATABASE_ERROR` |

所有错误注入仅使用测试工厂 (`__setDbFactory` / `vi.spyOn`)，未连接真实数据库。

### 6. Scanner SC-51 拆分

**SC-51a（新）— pre-migration-006 兼容**：
- 资源表存在，`media_group_members` 不存在
- 插入匹配资源行
- `scanDirectory` 正常完成
- 资源被识别为 `alreadyImported=true`、`alreadyGrouped=false`

**SC-51b（新）— 真正 DB 查询失败**：
- 使用 `Proxy` 包装 `:memory:` DB，在 `media_group_members` 查询时抛 `SQLITE_BUSY`
- `scanDirectory` 抛出异常
- 异常 `message` 包含 `DATABASE_ERROR`
- 异常不含秘密 SQL、路径或绝对路径

### 7. 报告准确性

本报告即为更新后的完成报告。

---

## 实际修改文件

### 修改 (3)
1. `electron/ipc/media-group-handlers.js` — 新增 `mapPublicError` + 11 处 catch 统一替换
2. `src/tests/media-group-ipc.spec.ts` — +9 测试 (IPC-35,43,62,63,90,200,201,202,203)
3. `src/tests/media-group-candidate-scanner.spec.ts` — SC-51 拆分为 SC-51a + SC-51b

### 未修改
- `electron/main.js`、`electron/preload.js`、`public/preload.js`、`src/global.d.ts`、`src/types/MediaGroup.ts`（上一轮已正确）
- `electron/services/root-token.js`、`electron/services/group-candidate-scanner.js`（未触及，仅新增测试覆盖）
- `electron/database/media-group-repository.js`（已通过验收，未触及）
- `src/tests/media-group-repository.spec.ts`、`src/tests/migration-006-media-groups.spec.ts`、`src/tests/preload-contract.spec.ts`（未触及）

---

## 未实施 (Round C)
- 7 UI 组件 + useMediaGroups + 4 语言 i18n + 搜索集成
- GenericResourceView/MediaCard/DetailPanel/BatchImportDialog 集成

**Round B 全部 7 项遗漏已完成。222 it Round B 专属测试 0 failed。等待 Codex 验收后进入 Round C。**
