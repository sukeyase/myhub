# 第23阶段｜右栏分类上下文摘要子分类区与代表资源懒加载 Codex 独立验收

- 验收编号：ACCEPT-121
- 日期：2026-08-27
- 结论：**不通过。** 代表资源读取会话、generation 门禁、子分类投影和主要定向测试主体成立，但存在两项真实 UI 行为阻断、一项交接文档破坏；标准全量也未达到 0 failed。不得进入移动父级/拖拽阶段，不得 commit 或 push。

## 1. 实际范围

- 已读取实施报告，但未采信其自验结论。
- 实际生产改动位于 `CategoryCenterView.vue`、`CategoryCard.vue`、`MyCategoryTreeRow.vue`、`myCategoryTree.ts`、新增 `CategoryContextContent.vue`、新增 `useCategoryContextMembers.ts` 及四语言分类文案；新增 `round23-category-context-rail.spec.ts`。
- 未发现 App.vue、GenericResourceView、CategoryResourceView、repository、IPC、preload、Electron、迁移、数据库或桌宠冻结区改动。
- `src/fun-ui` 为用户既有脏子模块，仍保持原样。

## 2. 阻断问题

### P1-1｜摘要直属数量不会随当前分类或语言变化更新

- 文件：`green-resources-manager/src/components/category/center/CategoryContextContent.vue:200`
- 根因：`const countLabel = countLabelOf(props.count)` 在 setup 时把 prop 和当时语言翻译结果求值为普通字符串，不是 computed，也不在模板渲染期重新求值。
- 实际后果：组件从计数 11 的分类切换到计数 22 的分类时仍显示 `11 items`；应用内切换语言时这段数量文案也保持旧语言。
- Codex 真实挂载探针：初始 `count=11` 后 `wrapper.setProps({ count: 22 })`，期望包含 22，实际仍为 `11 items`，1 test / 1 failed。探针随后已删除，项目无残留。
- 现有第 2、4、25 项测试只分别检查首次渲染计数或 aria-label 语言响应，没有覆盖同一挂载实例的 count prop 与数量文案翻译响应。

### P1-2｜系统分类和叶子分类无法稳定选中右栏，点击后立即离开分类中心

- 文件：`green-resources-manager/src/components/category/center/CategoryCard.vue:19-20`、`MyCategoryTreeRow.vue:181-186`，接线位于 `CategoryCenterView.vue`。
- 根因：系统卡点击同时发出 `select` 与 `enter`；叶子树行点击也先发出 `select` 随后发出 `enter`。父页面分别把 select 接到右栏上下文、enter 接到 `openCategory`。
- 实际后果：系统分类或 custom 叶分类虽然瞬时触发代表资源请求，却马上导航到资源页/category-detail 并卸载分类中心，用户不能停留在分类中心查看或操作对应右栏摘要、受限配置入口、空态和代表资源。
- 现有测试直接 mount `CategoryCenterView`，未通过真实根 router-view 验证导航后页面卸载，因此即使 router 已变化仍能继续在已直接挂载的旧 wrapper 上断言右栏，形成假阳性。
- 修复必须给“选中右栏”和“进入资源”提供不会在一次激活中同时执行的真实交互；不得通过阻止路由、伪造 router 或削弱既有进入能力规避。

### P1-3｜CURRENT-STATE 被截断，违反文档交接基线

- `deepseek-tasks/CURRENT-STATE.md` 在 HEAD 中约 1499 行，本轮工作树只剩 240 行；diff 显示约 1675 行删除。
- 第5～8节整体消失，大量已验收历史和私人备份/安全/阶段准入记录被删除。实施报告却称只同步 §1 和 §4，没有披露这次大规模裁剪。
- 必须以 HEAD `5b5316238d85549b2f7398969a00c5be4ed4c9a1` 中的 CURRENT-STATE 为基础保留全部原文，只增量加入本批实施与 ACCEPT-121 返工状态；禁止继续使用当前截断版作为新基线。

## 3. 独立验证结果

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 分类定向：14 files / 339 passed / 0 failed。
- 新增 `round23-category-context-rail.spec.ts`：26 passed，但缺少上述计数响应与真实 router-view 离开页面两类回归覆盖。
- Codex 计数响应真实挂载探针：1 failed，`count` 从 11 改为 22 后仍显示 `11 items`；探针已清除。
- 标准全量：297 files；6077 passed / 4 skipped / 4 failed。失败为 recommendation-performance 的 PERF-02、PERF-03、PERF-12，以及全量高负载下 `round2c-emoji-gate` 的 5 秒超时。
- 隔离复跑：Emoji 文件 58/58 通过；推荐性能仍 3 failed（PERF-02/03/12）。这些性能失败未发现与本批依赖关系，但标准全量终态不能登记为 0 failed。
- `npm run build`：exit 0，1013 modules transformed，built in 13.08s。
- `node scripts/check-ui-emoji.js`：exit 0。
- `git diff --check`：exit 0；只有 LF→CRLF 提示。
- 本轮无新增或修改 JavaScript，`node --check` 不适用。

## 4. 安全终态

- HEAD：`5b5316238d85549b2f7398969a00c5be4ed4c9a1`，未变化。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`；450560 bytes；UTC `2026-08-25T20:28:11.5803442Z`，严格匹配权威基线。
- 主 Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- `grm-test-*`、`grm-smoke-*`、`grm-cdp-*`、`grm-probe*` 终态 0；Codex 探针 0 残留。
- 桌宠冻结区零改动；`src/fun-ui` 用户既有脏状态原样。
- 因验收不通过，未 commit、未 push、未修改 remote；未安装依赖，未执行 reset/checkout/restore/clean/stash。

## 5. 返工准入

- 下一唯一任务：**第23阶段｜分类右栏选中停留、摘要响应更新与交接文档恢复**。
- 只允许关闭以上三项阻断并补充真实行为测试；不得扩张到移动父级、拖拽、删除提升、Electron 整体验收、Round 23D/23E、第24阶段或桌宠。
