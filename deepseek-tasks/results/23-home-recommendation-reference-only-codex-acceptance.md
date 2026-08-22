# 第23阶段｜首页推荐 reference-only 身份兼容与注释收口 Codex 独立验收

- 验收编号：ACCEPT-071
- 日期：2026-08-23
- 结论：**通过**

## 1. 独立结论

ACCEPT-070 唯一功能阻断已经关闭：resource 推荐的 fallback-presence 不再把所有命中必填的共享 `pageId` 当作 fallback 身份；合法 reference-only 命中能够进入统一选择链，pageId 冲突与部分 fallback 继续 fail-closed。两处旧“点击导航”描述已同步为“进入统一选择链并打开右栏引导态”。

本轮没有进入首页右栏真实详情、文件夹/资源组成员、相似推荐请求或缺盘状态。

## 2. 实际代码证据

- `HomeView.vue` 以顶层 `resourceType/resourceId` 任一非空定义 `fallbackStarted`；`pageId` 只作为共享上下文。
- reference-only 分支要求顶层 pageId 非空并与规范化后的 reference.pageId 一致。
- reference + 部分 fallback 被拒绝；reference + 完整 fallback 逐项规范化比较；无 reference 时只接受完整合法 fallback。
- 51 例 `round23-home-selection` 测试通过真实 RecommendationSection 卡片点击覆盖 reference-only、pageId 冲突、两类部分 fallback、空白字段和纯 fallback，并检查右栏、路由、activity 与保存副作用。
- `useHomeSelection.ts` 本轮未修改；生产和测试文件未发现实际 `any`、`unknown as X`、忽略指令或双重断言。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向：4 files / 77 passed / 0 failed。
- 全量：276 files passed；5479 passed / 4 skipped / 0 failed（5483 total）。实施报告记录的单个性能计时失败未在 Codex 独立运行复现。
- Build：exit 0；940 modules；6.07s。
- Electron smoke：PASS；Electron 29.4.6，preload 235 keys，独立绝对临时根已清理，真实数据库指纹前后不变。
- `git diff --check`：exit 0，仅现有 LF/CRLF 提示。
- 本小批无纯 `.js` 修改，`node --check` 不适用。

## 4. 安全核对

- 验收前 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- origin：`https://github.com/klsdf/GreenResourcesManager.git`；验收阶段 pushurl=`DISABLED`；push.default=`nothing`。
- database.db：`165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC `2026-08-22T06:49:23.0632836Z`，与权威新基线完全一致。
- Backups：670 files / 65863680 bytes；最新文件及 mtime 不变。
- pet-data.json 不存在；Electron smoke 临时目录已清理；本小批未修改桌宠冻结区。
- 工作树中存在此前多阶段未提交修改；验收按本轮允许路径和实际调用链核验，没有覆盖、还原或删除用户修改。

## 5. 阶段决定

首页资源选择状态、资源包/推荐入口、三类身份规范化、冲突 fail-closed 与 reference-only 兼容链正式通过。下一唯一开发任务为：**第23阶段｜首页右栏基础资源详情**。

## 6. 私人 GitHub 备份

依据用户固定流程，本验收通过后由 Codex执行了首次备份安全预审，但**没有 commit 或上传**：

- 当前环境未安装 `gh`，无法通过 GitHub CLI 查询仓库 visibility。
- `git ls-remote https://github.com/klsdf/GreenResourcesManager.git` 因当前 HTTPS 连接到 GitHub 失败，无法用远端访问辅助核验。
- 预审发现 `green-resources-manager/Backups/` 原本未被忽略，670 个真实数据库备份处于未跟踪候选集合。Codex 已仅为备份安全补充应用 `.gitignore` 的 `Backups/` 规则；没有删除、移动或修改任何备份文件。
- `SaveData`、node_modules、dist、coverage、环境文件等已有忽略规则；当前 Git 索引没有匹配到 SaveData/Backups、数据库、私钥或 `.env` 路径。
- 在 PRIVATE visibility 无法独立验证和网络不可用时，不得上传；也没有为了上传而解除 `pushurl=DISABLED` 或修改 `push.default=nothing`。

因此功能验收结论仍为 ACCEPT-071 **通过**，但“首次私人 GitHub 备份”是独立未关闭门禁。仓库隐私和连通性恢复并完成敏感内容审计、提交、推送前，不得开始首页右栏基础资源详情。
