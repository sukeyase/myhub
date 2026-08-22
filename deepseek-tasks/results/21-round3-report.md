# 第 21 阶段 Round 3 实施报告（v11）

- **项目**: GreenResourcesManager | **阶段**: 21 Round 3 v11 | **日期**: 2026-08-10
- **基线**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2` (未变)

---

## 一、v11 修复清单

### 1. folderTags 不可变快照权威合并（coordinator.confirm）
- **useBatchImportCoordinator** 新增 `buildEffectiveTags(userTags, targetContext)`：
  - 先规范化调用方传入的 commonTags
  - 仅当 `op.targetContext.syncFolderTags === true` 时合并 `op.targetContext.folderTags`
  - trim、去空值、NFC 规范化（`tag.normalize('NFC')`）
  - 按规范化值稳定去重，保持首次出现顺序
- `confirm()` 生成 `effectiveTags` 并作为 `BatchImportRequest.commonTags` 传给 `executeBatchImport`（不再只传调用方 commonTags）
- 最终标签读取自**操作级私有快照** `op.targetContext`，不读可变的 `state.targetFolderContext.folderTags`

### 2. BatchImportDialog 只提交用户标签（推荐方案）
- `BatchImportDialog.handleConfirm` 改为 `emit('confirm', selected, [...commonTags.value])`
- 移除原基于 `props.targetFolderContext`（公开 state）的预合并逻辑
- 文件夹标签合并由 coordinator 基于私有快照统一完成

### 3. 未改动项
- v10 的文件夹窗口归属、folderWindowScope 刷新、普通页有/无目标、targetFolderId 快照
- v9 的 reloadCurrentView、Audio 双类型刷新、权威候选、路径归一化、异常清理、并发锁、路由措辞
- GenericResourceView 其余逻辑（除非测试证明必须修改——本轮无需）

---

## 二、修改文件

| 文件 | 变更 |
|---|---|
| `src/composables/useBatchImportCoordinator.ts` | 新增 `buildEffectiveTags`；confirm 用 effectiveTags |
| `src/components/BatchImportDialog.vue` | handleConfirm 只提交用户 commonTags，移除公开 state 预合并 |
| `src/tests/round3-navigation.spec.ts` | 新增 2 个 folderTags 测试 |

---

## 三、测试结果（Vitest 最终实际分文件数量）

### round3-navigation.spec.ts: **41 tests**, 0 failed
### batch-import-dialog.spec.ts: **13 tests**, 0 failed
### batch-import-service.spec.ts: **23 tests**, 0 failed
### useBatchImport-concurrency.spec.ts: **7 tests**, 0 failed

**要求组总计: 4 files, 84 passed, 0 failed**

### 全量: 182 files, 3921 passed, 5 skipped, 0 failed

---

## 四、新增测试（真实 save 链）

1. **folderTags 不可变快照**：操作开始 folderTags=`['原始标签',' A ']`、syncFolderTags=true；deferred 扫描期间修改原数组 + 替换 `state.targetFolderContext` 为 `['恶意标签']`；confirm `['用户标签','A']` → 断言真实保存数据（item.tags + getSaveData）：
   - 含 `用户标签`、`A`、`原始标签`
   - **不含** `恶意标签`
   - `A` 只出现一次（`' A '` trim 后与 `A` 去重）
   - `parentFolderId` 仍为原始 `fid-9`（非 EVIL）
2. **syncFolderTags=false**：folderTags `['文件夹标签']` 不被自动合并，仅保留用户标签

> 断言检查的是 executeBatchImport 之后真实创建的资源对象（item.tags / item.getSaveData()），非仅辅助函数。

---

## 五、构建 / 类型

| 项 | 值 |
|---|---|
| build | ✓ 5.05s |
| tsc total | 35 (全部历史) |
| tsc Round 3 文件 | **0** |
| git diff --check | 通过 |

---

## 六、安全验证

| HEAD | pushurl | push.default | DB size | DB SHA-256 |
|---|---|---|---|---|
| `4643cb00` | DISABLED | nothing | 200704 (前后一致) | `7E0D9180...797DAAA` (前后一致) |

数据库大小、修改时间（2026-07-27T17:25:41）、SHA-256 前后完全一致。

---

## 七、剩余未完成项

- [ ] 文件夹窗口真实 Electron UI 视觉验收
- [ ] 四语言文案

**状态**: v11 完成，等待验收。
