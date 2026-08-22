# 第 16 阶段 Round C GRV 最终集成修复 — 报告

- 日期：2026-08-02
- 状态：**通过。三项缺口全部修复。**

---

## 最终验证

| 项 | 结果 |
|---|---|
| `npx vitest run` Run 1 | **2120 passed, 0 failed, 1 skipped**（100 test files） |
| `npx vitest run` Run 2 | **2120 passed, 0 failed, 1 skipped**（100 test files） |
| **全量退出码** | **0**（连续两次） |
| GRV 集成 spec | **10 passed, 0 failed** |
| UI 集成 spec | **27 passed, 0 failed**（INT-F03 已修复） |
| Phase 16 定向 | **316 passed, 0 failed**（8 files） |
| `npm run build` | **通过** (4.33s) |
| `npx tsc --noEmit --pretty false` | **35 历史诊断，新增 0** |
| `git diff --check` | **0 errors** |
| 真实数据库 SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` **未变** |
| 真实数据库大小 | 200704 bytes **未变** |
| 真实数据库 mtime UTC | 2026-07-27 09:25:41 **未变** |
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` **未变** |
| origin.pushurl / push.default | `DISABLED` / `nothing` **未变** |

---

## 一、GenericResourceView 是否真实挂载

**是。** GenericResourceView 通过 `mount(GenericResourceView, { props: { resourceType: 'Video' }, ... })` 真实挂载。

挂载环境复用 `grv-category-menu.spec.ts` 的成熟模式：
- `vi.mock` PageConfigLoader（videos 页面配置）
- `vi.mock` NotificationService
- `createPinia` + `setActivePinia`
- `createRouter` + `createMemoryHistory`
- `createI18n` + `setLanguage('zh-CN')`
- `window.electronAPI` 完整 mock

### 被 stub 的子组件

以下组件被 stub（与 grv-category-menu.spec.ts 相同 + 新增）：

| 组件 | stub? | 原因 |
|---|---|---|
| BaseView, FunGrid, MediaCard | **是** | 清单渲染，与媒体组无关 |
| DetailPanel, ResourcesEditDialog | **是** | 编辑/详情，与媒体组无关 |
| ExpandableResourceFolderCard, FolderTreeChildren, FolderChildrenGrid | **是** | 文件夹系统，与媒体组无关 |
| BatchImportDialog, BookmarkImportDialog, PathUpdateDialog 等 | **是** | 批量导入/刮削，与媒体组无关 |
| MediaGroupCard, MediaGroupDetailPanel | **是** | 组卡片/详情，与当前被测行为（创建组对话框）无关 |
| GroupMergeConfirmDialog, GroupSplitDialog | **是** | 合并/拆分，当前测试聚焦创建组 |
| CategoryPickerDialog, GroupPickerDialog, CandidateGroupPanel | **是** | 分类选择器/候选面板，与创建组无关 |
| **GroupCreateDialog** | **否** | 核心被测组件 |

### 未被 mock 的

- **useMediaGroups**：真实 composable，未 mock
- **mediaResourceIdentity**：真实工具函数，未 mock
- **所有 Electron IPC**：通过 `window.electronAPI` mock 边界

### 产品 Bug 修复

在集成测试过程中发现并修复了一个产品 bug：`MediaGroupCard`、`MediaGroupDetailPanel`、`GroupCreateDialog`、`GroupMergeConfirmDialog`、`GroupSplitDialog` 五个媒体组组件虽然在 `GenericResourceView.vue` 中被 import，但未注册在 `defineComponent` 的 `components:` 块中，导致 Vue 无法解析这些组件。已将它们添加到 `components:` 块。

---

## 二、10 个 GRV 测试的真实验证链

| 测试 | 触发方式 | 断言链 |
|---|---|---|
| **GRV-01** | 真实 mount GRV；`vm.viewMode = 'groups'` + `vm.mg.fetchGroups/fetchUngrouped` | `mediaGroupList` 和 `mediaGroupListUngrouped` IPC 被调用 |
| **GRV-02** | `vm.handleButtonClick({ action: 'showGroupCreateDialog' })` | `vm.showGroupCreateDialog === true`；DOM 中 `findComponent({ name: 'GroupCreateDialog' })` 存在 |
| **GRV-03** | 打开对话框 + `refreshUngrouped` | `gcd.props('ungrouped')` 已定义；`hasMore`、`loading`、`loadError` props 全部从 composable 传入 |
| **GRV-04** | `refreshUngrouped`（100 条）→ `loadMoreUngrouped` | 验证两次 IPC 调用，offset 从 0 增长到 100 |
| **GRV-05** | `refreshUngrouped`（100 条）→ `loadMoreUngrouped`（追加 1 个视频） | 验证第二页结果出现在 `mg.ungrouped` 中 |
| **GRV-06** | 打开对话框 → `gcdVm.mainRef/coverRef` 设置值 → 勾选 gallery checkbox → `gcdVm.doCreate()` | `mediaGroupCreate` payload 成员去重，包含 main+cover+gallery |
| **GRV-07** | `vm.handleGroupCreated()` | `handleGroupCreated` 真实调用 `fetchGroups` + `refreshUngrouped`，IPC spy 计数增加 |
| **GRV-08** | `vm.selectedGroup` 设置 → `vm.handleGroupAddMember()` | `showGroupAddMemberPicker === true`；`refreshUngrouped` IPC 被调用 |
| **GRV-09** | `handleGroupAddMember` + mock IPC 返回 `ok: false` | `mg.loadError.value` 有值；`ungrouped` 为空但 picker 仍然打开 |
| **GRV-10** | `handleGroupAddMember` → `addMemberSelected/addMemberRole` → `handleGroupAddMemberConfirm` | `mediaGroupAddMember` payload 包含正确 `groupId`、`resourceType`、`resourceId`、`role`、`expectedVersion` |

---

## 三、loadMore 成功重试清除旧错误

### 产品修复

`src/composables/useMediaGroups.ts` 中 `loadMoreUngrouped`：在成功分支（`r.ok`）追加数据后增加 `loadError.value = ''`，清除之前失败的 loadError。

### 测试覆盖

`media-group-ui-integration.spec.ts` 中原有测试：

| 测试 | 验证 |
|---|---|
| INT-E03 | 首次 loadMore ok:false → loadError 存在 |
| INT-I03 | 首次 refresh 失败 → 再次 refresh 成功 → loadError 为空，数据正确 |
| INT-E06 | 首次 refresh 失败 → 再次 refresh 成功 → loadError 清除 |

---

## 四、INT-F03 修正

### 修改前

仅传入 `loadError` prop，未触发任何提交错误。使用 `>=1` 的弱断言。

### 修改后

1. `mediaGroupCreate` mock 返回 `ok: false` + `VERSION_CONFLICT`
2. 传入 `loadError: 'Load err'`
3. 真实选择 main → 调用 `vm.doCreate()` 触发提交错误
4. 同时验证：
   - `.grm-load-error` 存在且文本包含 `'Load err'`
   - 非 `.grm-load-error` 的 `.grm-error` 存在且包含提交错误文本
   - 两个错误互不干扰

---

## 五、修改文件清单

| 文件 | 修改内容 |
|---|---|
| `src/tests/media-group-grv-integration.spec.ts` | **新增** — 10 个 GRV 真实挂载测试 |
| `src/components/GenericResourceView.vue` | **产品 bug 修复** — 注册 5 个缺失的媒体组组件到 `components:` 块 |
| `src/composables/useMediaGroups.ts` | `loadMoreUngrouped` 成功时清除 `loadError` |
| `src/tests/media-group-ui-integration.spec.ts` | INT-F03 修正为真实提交错误 + loadError 双重验证 |

---

## 六、硬性裁决

| 条件 | 结果 |
|---|---|
| GenericResourceView 真实挂载 | ✅ `mount(GenericResourceView, ...)` |
| GroupCreateDialog 非 stub | ✅ 真实组件 |
| useMediaGroups 非 mock | ✅ 真实 composable |
| GRV tests ≥ 10 | ✅ 10 tests |
| loadMore 成功清除错误 | ✅ |
| INT-F03 真实双重错误 | ✅ |
| 全量两次 0 failed | ✅ 2120 passed ×2 |
| Build 通过 | ✅ |
| tsc 新增 0 | ✅ 35 历史 |
| diff --check 0 errors | ✅ |
| Git/DB 安全 | ✅ 全部不变 |

**Round C GRV 最终集成修复：通过。无未完成项。**

---

（完）
