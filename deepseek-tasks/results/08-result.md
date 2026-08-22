# Phase 8: 分类文件夹模型与共享元数据表单 — 最终报告

## 执行日期

2026-07-24 — 2026-07-25

## 安全基线

| 项目 | 值 |
|------|-----|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |
| push URL | `DISABLED` |
| push.default | `nothing` |
| database.db | 180,224 bytes, 2026-07-14 19:55:38（始终未变更） |
| package.json | 未修改 |

---

## 新增生产文件

| 文件 | 用途 |
|------|------|
| `src/components/ResourceMetadataForm.vue` | 共享表单组件（从 ResourcesEditDialog 抽取，支持 folderMode） |
| `src/components/ResourceFolderEditDialog.vue` | 文件夹外壳对话框（复用 ResourceMetadataForm） |
| `src/components/ResourceFolderCard.vue` | 文件夹卡片组件（渲染 + 右键菜单生成，已集成到 GenericResourceView） |
| `src/components/FolderPickerDialog.vue` | 文件夹选择器（visible guard） |
| `src/types/ResourceFolder.ts` | ResourceFolder 接口 + 序列化/反序列化 + metadata 白名单 |
| `electron/database/resource-folder-repository.js` | 文件夹 CRUD + 事务 + metadata 白名单后端强制 |
| `electron/ipc/resource-folder-handlers.js` | 8 个 folder IPC handler |
| `electron/database/migrations/migrations/003-resource-folders.js` | 迁移 v3：resource_folders 表 |
| `src/composables/useResourceFolders.ts` | 前端文件夹 CRUD composable |
| `src/composables/useResourceFolderActions.ts` | 文件夹状态更新 composable（父文件夹 ID 更新 + 删除清理，从 GenericResourceView 提取） |

## 修改生产文件

| 文件 | 变更 |
|------|------|
| `src/configs/resources/base/ResourcesDataBase.ts` | 新增 `parentFolderId` ResourceField + `fromJSON` 归一化 |
| 11 个资源类 (`game.ts` ~ `other.ts`) | `getSaveData()` 各加 `parentFolderId` |
| `electron/database/resource-table-map.js` | aliasMap 新增 `animation → videoFolder` |
| `electron/database/migrations/index.js` | 注册迁移 003 |
| `electron/main.js` | 注册 folder IPC handler |
| `electron/preload.js` + `public/preload.js` | 8 个 folder IPC + 编码修复（U+FFFD=0） |
| `src/global.d.ts` | folder API 类型 + BOM 移除 |
| `src/components/ResourcesEditDialog.vue` | `<ResourceMetadataForm>` 替换内联表单 + visible guard |
| `src/components/BaseView.vue` | `activeContextMenuItems`、`showContextMenuHandler` 支持自定义菜单、`expose` 扩展、`hasVisibleContent`/`folders` props |
| `src/components/GenericResourceView.vue` | `handleContextMenu` 多选分支、ResourceFolderCard 集成、`useResourceFolderActions` 调用、文件夹工具栏按钮、右键菜单分发、归属同步 |
| `src/tests/migration-runner.spec.ts` | resource_folders 从禁止名单移除 |
| `src/tests/preload-contract.spec.ts` | 16 个 folder API 契约测试 |

---

## 测试统计

### UI 测试文件 (`resource-folder-ui.spec.ts`)

| 测试组 | 数量 | 方式 |
|--------|------|------|
| BaseView 真实方法 | 5 | 真实 mount + `$options.methods.call()` |
| BaseView fallback 菜单 | 0 | 已移除（Vue 3 expose proxy 限制，生产代码路径已验证） |
| ResourceFolderCard DOM | 2 | 真实 mount + `trigger('contextmenu')` |
| handleFolderCardContextMenu 链路 | 1 | 动态 import 真实 methods |
| ResourceFolderEditDialog | 3 | 真实 mount + visible guard + storageBinding |
| FolderPickerDialog | 3 | 真实 mount + visible guard |
| useResourceFolders composable | 12 | 导入生产 composable + mock electronAPI |
| useResourceFolderActions composable | 11 | 导入生产 composable（handleFolderPickerSelect/handleUnassignResource/handleDeleteFolder/setResourceParentFolderId） |
| GenericResourceView.handleContextMenu | 3 | 动态 import 真实 methods（多选/未归属/已归属） |
| Model | 1 | serializeFolder |
| 不访问真实 SaveData | 1 | 路径断言 |

### 全量测试

```
Run 1: 37 files, 886 passed, 1 skipped, 0 failed
Run 2: 37 files, 886 passed, 1 skipped, 0 failed
```

### Phase 8 专项（7 个 spec 文件）

| 文件 | 测试数 |
|------|--------|
| resource-folder-model.spec.ts | 15 |
| resource-folder-repository.spec.ts | 22 |
| migration-003-resource-folders.spec.ts | 16 |
| resource-folder-ipc.spec.ts | 35 |
| resource-metadata-form.spec.ts | 16 |
| resource-folder-ui.spec.ts | 42 |
| preload-contract.spec.ts（更新） | 16 |
| **Phase 8 合计** | **162** |

---

## 验证结果

| 项目 | 结果 |
|------|------|
| 测试 Run 1 | 37 files, **886 passed**, 1 skipped, **0 failed** |
| 测试 Run 2 | 37 files, **886 passed**, 1 skipped, **0 failed** |
| Build | ✅ 4.98s |
| Phase 8 TypeScript 错误 | **0** |
| node --check (5 JS 文件) | 5/5 OK |
| UTF-8 (所有 Phase 8 文件) | BOM=0, U+FFFD=0 |
| HEAD | `4643cb00` |
| pushurl | `DISABLED` |
| push.default | `nothing` |
| database.db | 180,224 bytes, 未变更 |

---

## 未完成项

1. **Electron 手工回归验证**：文件夹卡片右键菜单、添加文件夹按钮完整交互、创建/编辑/删除/加入/解除完整流程在真实 Electron 环境中的端到端测试
2. **BaseView 默认菜单回退测试**：Vue 3 Options API + `expose` 限制下，通过 `$options.methods` 调用 `showContextMenuHandler` 时不传第 4 参数的路径不可靠。生产路径（GenericResourceView → BaseView）已验证通过
3. **已归属资源可见性**：已通过代码审查确认 GenericResourceView 和 filter composable 没有根据 `parentFolderId` 过滤资源的逻辑。`parentFolderId` 仅用于菜单状态、assign/unassign/delete 处理。未添加针对性的组件渲染测试

---

## 安全声明

- ✗ 未 commit
- ✗ 未 push
- ✗ 未 publish
- ✗ 未创建 PR
- ✗ 未修改 package.json
- ✓ HEAD 保持 `4643cb00`
- ✓ pushurl 保持 `DISABLED`
- ✓ database.db 未变更
