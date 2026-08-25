# 第23阶段｜分类中心工作区外壳与数据加载状态收口 Codex 独立验收

- 验收编号：ACCEPT-110
- 日期：2026-08-26
- 结论：**不通过**
- 验收对象：`23-category-center-workspace-loading-state-report.md` 与实际工作树

## 1. 结论

三栏薄壳、右栏引导态、工具行槽位、分类中心主状态机、卡片未知计数占位、广播防抖与基础生命周期均已落地，TypeScript、定向、全量和 Build 也全部通过；但仍有两项可由生产代码直接复现的用户可见契约违例，不能进入「收藏馆卡片行重构与权限更多菜单同批落地」。

## 2. 阻断项

### P1-1：首页广播重载的 categoryList 失败会清空旧入口

- `HomeView.vue` 新增的广播 handler 在防抖结束后直接调用 `categoryEntries.load()`。
- `useHomeCategoryEntries.ts` 的 `load()` 在请求开始时立即执行 `entries.value = []`、`status='loading'`；categoryList 返回 `ok:false`、抛错或无效结构后，`commitError()` 再次把 `entries.value=[]`。
- 因此：首页已有一份成功分类入口时，只要其他窗口触发 `categories-changed`，刷新期间旧入口就立即消失；若 categoryList 失败，旧入口持续消失并进入 error。这违反本批“重载失败保留旧分类入口/旧投影”的门禁。
- 新增测试“首页重载失败保留旧分类入口”只让 `categoryResourceCounts` 失败；该路径仍能从成功的 categoryList 重建入口，不能证明 categoryList 失败时保留旧入口。
- 既有 `round23-home-category-entries.spec.ts` 反而明确锁定首次 categoryList 失败时 entries 为空；返工必须区分“首次加载失败”和“已有成功快照后的刷新失败”，不能破坏首次加载错误态。

要求：为首页分类投影增加明确的保留式刷新入口或等价状态语义。首次加载失败仍为 error + 空 entries；已有成功快照后的广播刷新不得在请求开始时清空，categoryList 失败后继续显示旧 entries，并提供非阻断刷新失败状态；成功才原子替换。必须保留 generation 与卸载门禁。

### P1-2：删除确认把未知成员数伪装为真实 0

- `CategoryCenterView.vue` 把 `countOf(categoryId) ?? 0` 传给 `CategoryDeleteConfirmDialog.memberCount`。
- `countOf()` 的新契约中 null 明确表示未知；上述表达式却把 null 转成 0，删除确认正文最终显示“0”，与真实权威 0 无法区分。
- 实施报告承认该行为但以删除成功后的 `removedMembers` 回执作理由；回执只能纠正删除后的 toast，不能纠正用户作出删除决定前看到的虚假数量。
- 这违反本批“未知计数显示占位，绝不显示 0”的硬门禁，并且处于危险操作确认路径。

要求：删除确认的成员数类型必须能表达 `number | null`。未知时使用独立四语言文案或明确占位，不得插入 0；真实权威 0 继续显示 0。只允许为关闭本阻断而窄范围修改 `CategoryDeleteConfirmDialog.vue`，不得提前实现批 9 的 promotedChildren 提示或重构确认交互。

## 3. 已通过部分

- `CategoryCenterWorkspace.vue` 正确复用 `AdaptiveWorkspaceShell` 与 `ResourceContextPanel`；左栏不复制全局导航，右栏只有稳定引导态。
- 范围与搜索槽位均为 `aria-disabled=true` 的非交互占位，没有提前实现批 4。
- `useCategories` 的 `loading/listError/emptyAll/loaded` 状态互斥；分类中心刷新列表失败保留旧列表。
- 分类卡片对未知计数显示占位，真实 0 与 unknown 可区分；`countsUnknown` 提示条行为正确。
- 现有创建、进入、编辑、排序、隐藏、恢复和删除入口仍保留。
- HomeView 广播订阅具备 300ms 防抖、卸载注销和 handler alive 门禁；问题只在它调用的刷新语义。
- 白名单外 `round5b-component-behavior.spec.ts` 文案调整是 emptyAll 新状态的必要事实联动，不要求回退。
- 新增行未发现 `any`、双重 unknown 断言、忽略指令、window.confirm 或配置放宽。

## 4. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 8 个受影响定向文件：8 files / 124 passed / 0 failed。
- 标准全量：**291 files / 5888 passed / 4 skipped / 0 failed**，exit 0。
- Build：通过，992 modules，5.70s。
- `node scripts/check-ui-emoji.js`：通过。
- `git diff --check`：通过。
- 本批没有修改或新增 `.js`，`node --check` 不适用。

全绿不能覆盖上述两个缺失的失败/未知分支测试。

## 5. 数据与 Git 安全

- HEAD 保持 `47657a281ab6e96c7e8993f60b8290533cb0e17b`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 database.db 保持：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；446464 bytes；UTC `2026-08-23T08:43:58.4133014Z`。
- 主 Backups：670 files / 65863680 bytes；pet-data.json 不存在。
- `grm-test-*`、`grm-smoke-*`、`grm-cdp-*` 均为 0；无调试残留。
- `src/fun-ui` 既有脏子模块与桌宠冻结区保持。
- 因验收不通过，本轮未 commit、未 push。

## 6. 下一唯一任务

**第23阶段｜首页分类广播失败保留与删除确认未知计数修复**

只关闭 P1-1 与 P1-2；不得进入收藏馆卡片行、更多菜单、范围搜索、树化、右栏详情或其他后续功能。
