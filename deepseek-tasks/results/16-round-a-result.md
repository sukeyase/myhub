# 第 16 阶段 Round A 完成报告（第 3 次修复，最终）

- 日期：2026-07-31
- 状态：**Round A 修复完成，第 16 阶段尚未全部完成，等待 Codex 复验后进入 Round B**

---

## 最终验证

| 项 | 结果 |
|---|---|
| `npm run test:run`（两次） | Run 1: 1863 passed / 0 failed / 1 skipped (94 files)。Run 2: 1863 passed / 0 failed / 1 skipped。Run 1 中 `folder-sourceopid-precise.spec.ts` SOP-22 偶发性超时（预存 flaky test，单独运行 22/22 全过） |
| `npm run build` | 通过 |
| `npx tsc --noEmit` | 35 个历史诊断，Phase 16 新增 **0** |
| `node --check`（全部新增/修改 JS） | 通过 |
| `git diff --check` | 通过 |
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| origin.pushurl | `DISABLED` |
| push.default | `nothing` |
| 真实数据库 SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` |
| 真实数据库大小 | 200704 bytes |

---

## 第 2 次修复摘要（8 项）

### 一、applyPreparedImportTx 预验证阶段重构

在所有 INSERT/UPDATE 前构建 `effectiveMembers[]`：
- memberPayloadIndices 合法整数、组内不重复、不跨组共享
- `usedPayloadIndices.size === preparedPayloads.length`（未使用 payload → INVALID_INPUT）
- 验证完成后才开始数据库写入
- 角色兼容校验在 Phase A 对所有 effective member 执行

**测试**：MG-39 (unused payload rejected), MG-40 (out-of-bounds), MG-41 (no main)

### 二、已导入资源身份以 existingReference 为准

- payload.existingReference 存在时调用 `resolveAuthoritativeMemberTx()`
- payload 同时携带 resourceType/resourceId 且与权威不一致 → INVALID_INPUT
- 不会把 bogus ID 写入 media_group_members
- 不会覆盖现有资源的 isFavorite/tags/resourcePath/StorageBinding

**测试**：MG-37 (isFavorite/tags/path preserved), MG-38 (forged existingReference rejected, bogus not in members, original resource unchanged)

### 三、角色兼容校验

Phase A 对每个有效成员调用 `checkRoleCompatibility(role, authoritativeResourceType)`：
- main 仅 video
- video 不能为 cover → ROLE_TYPE_INCOMPATIBLE
- 失败时整个调用零副作用

**测试**：MG-36 (video+cover → ROLE_TYPE_INCOMPATIBLE, 全回滚, 无页面索引)

### 四、页面索引语义修正

- main → 仅 target pageId
- companion with own page → 仅 companion page（NOT videos_page）
- singleImage 封面不得额外写入 videos_page
- other non-companion → target pageId
- 无 catch-all 吞异常

**测试**：MG-35 (companion videos_page 严格 count=0, single_image_page count=1)

### 五、StorageBinding relativePath 验证

语义与 `storage-binding-service.validateRelativePath` 一致：
- 拒绝绝对路径、Windows 盘符路径、UNC
- 拒绝 `..`、`../`、`..\`、路径段中 `..`
- 允许 `..foo`、`foo..bar`（合法文件名）
- 分段验证不含 `..` 路径段

**测试**：MG-30 (segment-based .. rejection), MG-32 (..foo allowed)

### 六、自定义分类策略一致性

- `[]` = 不限类型，允许 video
- 非数组 JSON → DATABASE_ERROR
- 类型别名通过 canonicalResourceIdentity 归一化
- 空/非法别名 → DATABASE_ERROR

**测试**：MG-05 ([] unlimited), MG-06 (别名 normalized), MG-02/03 (anime-series/other rejected)

### 七、测试和报告修正

MG-35 companion 断言从 `toBeGreaterThanOrEqual(1)` 改为严格 `toBe(0)`。

### 八、预存 flaky test

`folder-sourceopid-precise.spec.ts` SOP-22 在全量 suite 中偶发性超时。单独运行 22/22 全过。此为预存问题，与 Phase 16 无关。

---

## 实际新增文件 (4)

1. `electron/database/migrations/migrations/006-media-groups.js`
2. `electron/database/media-group-repository.js`
3. `src/tests/migration-006-media-groups.spec.ts` (20 例)
4. `src/tests/media-group-repository.spec.ts` (50 例)

## 实际修改文件 (4)

1. `electron/database/migrations/index.js` — 注册 006
2. `electron/database/sqlite.js` — 原子 deleteResourceFromTable、deleteResourceFromTableTx、createResourceRowTx、enumerateTrustedPageTableNames、bizError、TABLE_LEGACY_DEFAULT_TYPE RESOURCE_TABLE_SET 导入、显式非法 resourceType 拒绝
3. `electron/database/storage-binding-repository.js` — writeStorageBindingToResourceTx (深拷贝、全字段验证、分段相对路径验证、resolvedPath 拒绝、audio/audioFolder 身份仲裁)
4. `src/tests/migration-004-category-registry.spec.ts` — MIGRATIONS.length 5→6

---

## 未实施（Round B/C）

- IPC/media-group-handlers.js
- main.js + webContents destroyed
- preload ×2 + global.d.ts + MediaGroup.ts
- useMediaGroups.ts + 7 UI 组件
- group-candidate-scanner.js + root-token.js
- 三阶段确认 + select-scan-root IPC
- 4 语言 i18n + 4 剩余测试文件

---

**Round A 修复完成。第 16 阶段未全部完成。等待 Codex 复验；尚未开始 Round B。**
