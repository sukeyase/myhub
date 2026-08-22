# 第 19 阶段 Round 2 实施报告（v4 最终版）

> **日期**: 2026-08-05
> **依据**: `19-design-report.md`（v11 最终版）
> **状态**: Round 2 完成；**未实施 Round 3**。
> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（保持），origin pushurl DISABLED（保持），push.default nothing（保持）。

---

## 1. 文件清单

### 新增文件

| # | 文件 | 说明 |
|---|------|------|
| 1 | `src/utils/recommendationDeepLink.ts` | 深链判别（inspectUnifiedDeepLink / fingerprintOf / invalidFingerprintOf / removeAllDeepLinkFields） |
| 2 | `src/composables/useFolderHydration.ts` | 文件夹水合（folderGet + id/pageId 身份校验） |
| 3 | `src/composables/useFolderRecommendation.ts` | 文件夹推荐统一状态（handleFolderRecToggle / resetActiveRecFolder） |
| 4 | `src/components/recommendation/RecommendationFolderSummary.vue` | 折叠式文件夹命中成员摘要 |
| 5 | `src/tests/recommendation-ui/deep-link.spec.ts` | DL-01~08、FP-01~04、INVALID-FP 编码 |
| 6 | `src/tests/recommendation-ui/useFolderHydration.spec.ts` | 水合成功/FOLDER_NOT_FOUND/IDENTITY_MISMATCH |
| 7 | `src/tests/recommendation-ui/RecommendationFolderSummary.spec.ts` | 展开/折叠渲染 |
| 8 | `src/tests/recommendation-ui/recommendation-disabled.spec.ts` | 开关关闭零 IPC、disabled:true、四语言 key |
| 9 | `src/tests/recommendation-ui/folder-recommendations-integration.spec.ts` | 生产 composable + FolderTreeChildren 真实 mount（toggle/slot/递归） |
| 10 | `src/tests/recommendation-ui/settings-toggle-state-machine.spec.ts` | toggle 持久化/回滚/广播/竞态/deferred revision/同 tick |

### 修改文件

| # | 文件 | 变更 |
|---|------|------|
| 1 | `src/composables/useRecommendations.ts` | nullable context + recommendations-toggled 监听 |
| 2 | `src/components/GenericResourceView.vue` | 统一深链 consumer、detailRecommendations/folderRecommendations composable、useFolderRecommendation 接线、DetailPanel #extra slot、FolderTreeChildren #recommendation slot |
| 3 | `src/components/FolderTreeChildren.vue` | #recommendation 槽位递归透传 + 每层渲染扩展点 |
| 4 | `src/components/recommendation/RecommendationCard.vue` | RecommendationFolderSummary 替代静态文本 |
| 5 | `src/pages/SettingsView.vue` | 推荐开关状态机（§10-§12） |
| 6 | `src/components/settings/GeneralSettings.vue` | 推荐 SettingToggle |
| 7–10 | `src/locales/{zh-CN,zh-TW,en,ja}/settings.json` | recommendations.title/description/saveFailed |
| 11 | `src/tests/recommendation-ui/RecommendationCard.spec.ts` | 断言更新匹配新组件 |

---

## 2. 核心实现

### 深链统一
- 删旧 `consumeResourceReference` 与旧 watcher，单一 `{ immediate: true }` watcher
- resource/folder/mediaGroup 全经 `inspectUnifiedDeepLink`
- `consumeValidatedResourceReference` 提取，`await handleResourceAction` 保持 busy
- `deepLinkDisposed` + unmount/页面切换递增 opId
- mediaGroup: id/pageId 校验 + viewMode/selectedGroup/showGroupDetailPanel
- `hasLoadedData` ref 防 immediate watcher 空 items 误消费

### 文件夹推荐
- `useFolderRecommendation` composable（提取为生产模块，测试独立引用）
- `handleFolderRecToggle`: 展开→set active；折叠非 active→不清空
- `resetActiveRecFolder`: 页面切换/unmount 清空
- FolderTreeChildren `#recommendation` slot 递归透传 + 每层渲染点
- GRV 模板提供 slot 内容（`activeRecommendationFolderId === nestedFid`）

### 推荐开关状态机
- 11 状态字段 (§10.1)、watcher 权威分支 (§12)、toggle handler (§10.4)
- finalize 受控重试 MAX_DEFERRED_ATTEMPTS=2、revision+generation 双检查
- 广播 recommendations-toggled CustomEvent
- useRecommendations 监听 toggled: false→disable, true(+non-null ctx)→refresh

---

## 3. 验证结果

| 命令 | 结果 |
|------|------|
| `npm run test:run` | **146 文件 / 2904 通过 / 1 跳过 / 0 失败** |
| `npm run build` | ✓ 5.28s |
| `npx tsc --noEmit` | Round 2 文件零错误 |
| `git diff --check` | 0 |
| HEAD | 4643cb00e9717c13cdae53de51c5aa62c31c86a2（不变） |
| origin.pushurl | DISABLED（不变） |
| push.default | nothing（不变） |

---

## 4. 测试文件明细

| 文件 | 测试数 | 覆盖 |
|------|--------|------|
| deep-link.spec.ts | 18 | DL-01~08 / FP-01~04 / INVALID-FP / removeAllDeepLinkFields / fingerprint 隐私 |
| useFolderHydration.spec.ts | 5 | FOLDER_NOT_FOUND ×2 / IDENTITY_MISMATCH ×2 / 成功 |
| RecommendationFolderSummary.spec.ts | 3 | 初始折叠 / 展开渲染 / 空成员 |
| recommendation-disabled.spec.ts | 10 | 关闭零 IPC / disabled:true / 持久化 / 广播 / 四语言 key / mixed 边界 |
| folder-recommendations-integration.spec.ts | 10 | useFolderRecommendation composable ×3 / nullable context ×2 / FolderTreeChildren mount (toggle + recursive slot) ×3 / toggled ×2 |
| settings-toggle-state-machine.spec.ts | 10 | 持久化/回滚/广播/竞态/deferred revision ×3/同 tick/toggle-only/初始化零副作用 |
| **合计** | **56** | |

---

## 5. 数据库与文件系统

| 指标 | 实施前后 | 一致 |
|------|----------|------|
| database.db SHA-256 | `7E0D9180…DAAA` | ✅ |
| database.db size | 200704 | ✅ |
| database.db mtime | 2026-07-27 09:25:41 | ✅ |
| 全部 SaveData 文件 mtime | 零变化 | ✅ |

## 6. 声明

- **未实施 Round 3**：未修改 feedbackService、recommendation.ts（后端）、handler/service、scoring spec。
- 未安装/更新依赖。未修改 package.json / package-lock.json / vite.config.js。
- 未执行任何 Git 写操作。未访问或修改真实 SaveData。

---

**下一动作**: 等待 Codex 验收。
