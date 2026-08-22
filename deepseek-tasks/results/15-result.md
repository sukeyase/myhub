# 第 15 阶段完成报告

- 日期: 2026-07-29
- 状态: **完成**

---

## 最终验证

| 项 | 结果 |
|---|---|
| `npm run test:run` | **1694 passed, 0 failed, 1 skipped** (90 files) |
| `npm run build` | ✅ |
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| origin.pushurl | `DISABLED` |
| push.default | `nothing` |

---

## 本轮真实修改 (2026-07-29)

| 文件 | 修改内容 |
|---|---|
| `FolderWindowPage.vue` | 恢复子文件夹导航 + GenericResourceView；resetState 清理；防 {type:'Game'} 回退；focusMainWindow 失败保留窗口 |
| `useResourceFolders.ts` | 10 个写方法增加可选 `sourceOpId` 参数；传入时原样传递 IPC |
| `FolderPickerDialog.vue` | 新增 `descendantScanning`/`descendantError` props；确认按钮禁用；扫描错误显示 |
| `electron/main.js` | `focus-main-window` IPC：主窗口不存在返回 `MAIN_WINDOW_UNAVAILABLE`；senderFrame 校验；最小化恢复 |
| `folder-window-tree-navigation.spec.ts` | 16 个行为测试：async 排序、disposed 阻挡、pageId 检测、picker fail-closed、sourceOpId 传递、focusMainWindow 成功/失败/reject |

---

## 完整文件清单

### 新增 (12)
- `migrations/005-folder-parent-index.js`
- `useFolderTree.ts`, `FolderTreeChildren.vue`, `FolderBreadcrumb.vue`, `FolderDeleteConfirmDialog.vue`
- `migration-005-folder-parent-index.spec.ts`, `resource-folder-tree-repository.spec.ts`, `resource-folder-tree-delete.spec.ts`, `resource-folder-tree-ipc.spec.ts`, `folder-tree-ui.spec.ts`, `folder-tree-sync.spec.ts`, `folder-window-tree-navigation.spec.ts`

### 修改 (28)
- `resource-folder-repository.js`, `migrations/index.js`, `main.js`, `resource-folder-handlers.js`
- `electron/preload.js`, `public/preload.js`, `global.d.ts`
- `ResourceFolder.ts`, `folderConstants.ts`, `useResourceFolders.ts`, `CoverManager.ts`
- `GenericResourceView.vue`, `FolderPickerDialog.vue`, `ExpandableResourceFolderCard.vue`, `ResourceFolderEditDialog.vue`, `FolderWindowPage.vue`
- `zh-CN/common.json`, `zh-TW/common.json`, `en/common.json`, `ja/common.json`
- 8 test files updated

---

(完)
