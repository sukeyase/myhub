# 第23阶段｜分类右栏选中停留、摘要响应更新与交接文档恢复 实施报告（ACCEPT-121 三项阻断返工）

- 状态：**已实施，等待 Codex 独立重新验收；不自行宣称通过。**
- 依据：ACCEPT-121（results/23-category-context-summary-child-navigation-representative-lazy-load-codex-acceptance.md）三项阻断；只关闭这三项，未进入移动父级/拖拽、删除提升收口、Electron 整体验收、23D/23E、第24阶段或桌宠。

## 1. 阻断一｜摘要直属数量与语言必须响应更新
- 文件：src/components/category/center/CategoryContextContent.vue。
- 根因：`const countLabel = countLabelOf(props.count)` 在 setup 时把 props.count 与当时语言翻译结果为普通字符串，组件复用（props.count 改变）或应用内 setLanguage 都不重新计算。
- 修复：改为 `const countLabel = computed(() => countLabelOf(props.count))`（从 vue 引入 computed）。props.count 改变（分类 A→B）或 setLanguage（t() 内部读取 i18n.global.locale.value 这一 reactive ref）都使 computed 重新求值；摘要 DOM 立即显示新数量/新语言。未知继续用占位「—」，绝不伪装为 0。未给组件加 key 强制重建，未用 watch 手工维护重复状态。
- 真实挂载测试（round23-category-context-rail.spec.ts 阻断一 6 例，全部真实 mount CategoryContextContent + setProps + setLanguage）：
  - setProps count 11→22 后 DOM 显示 22 且不再显示 11。
  - null→22 正确更新为真实数量。
  - 22→null 正确回到未知占位。
  - 0 与未知占位明确不同（0 是真实值，未知是占位）。
  - 同一挂载实例 zh-CN→en→ja 数量文案逐次更新。
  - 从分类 A 切到 B 时名称/数量/kind徽标/编辑入口保持同一分类身份（A→B 后仅 B 的字段，无 A 字段混用）。
- 测试实际结果：6/6 通过。

## 2. 阻断二｜选中右栏与进入资源必须分离
- 文件：src/components/category/center/CategoryCard.vue、MyCategoryTreeRow.vue、src/pages/CategoryCenterView.vue、src/tests/round23-category-context-rail.spec.ts（及受影响既有测试 round23-category-hierarchy-tree.spec.ts、category-center-view.spec.ts、category-search-entry.spec.ts）。
- 根因：系统分类卡卡面点击同时 emit select 与 enter；custom 叶子树行点击先 emit select 再 emit enter。父页面把 select 接到右栏上下文、enter 接到 openCategory 导航。真实应用点击后立即离开分类中心，右栏只瞬时出现；既有测试直接 mount CategoryCenterView 未经根 router-view 验证页面被路由卸载，形成假阳性。
- 修复（唯一交互方向）：
  - CategoryCard.vue：卡面点击与卡面自身 Enter 只 emit select（停留分类中心、右栏持续显示系统分类摘要/受限配置入口/空态/代表资源）；进入资源仅经卡内「进入资源」按钮（emit enter）。
  - MyCategoryTreeRow.vue：行体点击与行自身 Enter/Space 只 emit select；有子分类时保持既有展开/收起（emit toggle）；叶子行不再自动导航离开分类中心。进入资源仅经行内「进入资源」按钮与「查看全部」（emit enter）。
  - CategoryCenterView.vue：保持 @select→右栏上下文（handleRowSelect）、@enter→openCategory 路由；菜单、编辑按钮、胶囊、展开按钮、进入按钮均 @click.stop/@keydown.stop 隔离，不误触发行体选择或展开。
- 真实根 router-view 挂载测试（round23-category-context-rail.spec.ts 阻断二 6 例，createRouter + <router-view /> 挂载真实 CategoryCenterView；不依赖 emit 计数或仅 router.currentRoute）：
  - 系统卡面点击：当前路由仍 category-center；CategoryCenterView 未卸载（findComponent 存在）；右栏稳定显示系统分类；categoryMembersHydrate 使用该系统分类 ID。
  - 系统卡内部「进入资源」按钮：才离开分类中心进入系统资源路由；页面卸载（findComponent 消失）。
  - custom 叶子行体点击：路由仍 category-center；组件未卸载；右栏稳定显示该叶分类；代表资源请求使用叶分类 ID。
  - 叶子行内部「进入资源」按钮：才进入 category-detail；页面卸载。
  - 父行点击：仍选中右栏并保持既有展开行为（展开面板出现，路由不变，组件未卸载）。
  - 展开箭头/更多菜单/摘要编辑：不误触发路由或重复请求（箭头仅切换展开、不发起成员请求；更多菜单不导航；摘要编辑按钮打开编辑对话框、不导航、不重复成员请求）。
- 测试实际结果：6/6 通过；受影响既有测试（hierarchy 叶子行点击改选右侧、center-view 卡片点击改选右侧、search-entry CE-06 系统卡面点击改选右侧）均已同步更新并全绿。

## 3. 阻断三｜恢复完整 CURRENT-STATE
- 文件：deepseek-tasks/CURRENT-STATE.md。
- 根因：工作树 CURRENT-STATE 曾被大幅截断，第5～8节整体消失；git diff --numstat 曾显示 20 1664（约 1664 行删除）。
- 修复：以 HEAD 5b5316238d85549b2f7398969a00c5be4ed4c9a1 中的完整版本为基础（git show 只读抽取，未使用 checkout/restore/reset/clean/stash），用字节精确方式写回工作树，恢复全部原有内容（第1～4节完整、第5节当前风险与安全基线、第6节下一唯一任务与准入门禁、第7节阶段状态总表、第8节决策与调整日志，以及第4节 ACCEPT-120 及此前全部交接历史与私人备份记录 879dd9347198465aca637679acbfe484bf0d2522）。再在完整原文基础上增量加入：本阶段实施记录、ACCEPT-121 不通过结论、本次返工实施记录；当前下一唯一动作仍为等待 Codex 重新验收。
- 证据：
  - 恢复前：git diff --numstat -- deepseek-tasks/CURRENT-STATE.md = 20 1664（上千行删除；第5～8节缺失）。
  - 恢复后：git diff --numstat -- deepseek-tasks/CURRENT-STATE.md = 33 2（只表现为必要的状态替换与增量记录，不再出现上千行删除）。
  - 章节核对：第1～8节齐全（## 1..8 均存在）。
  - 行数量级：HEAD 完整版换行数 1893；恢复+增量后工作树换行数 1925（同量级，只因新增记录合理增加约 32 行）。
  - ACCEPT-120 私人备份提交记录 879dd9347198465aca637679acbfe484bf0d2522 仍在文件中。
  - 禁止项均已遵守：未把 240 行截断版登记为新基线；未删除/概括替换/重写既有历史；未提前把下一阶段改成移动父级/拖拽。

## 4. 门禁结果
- npx tsc --noEmit --pretty false：exit 0 / 0 diagnostics。
- round23-category-context-rail.spec.ts：39 passed / 0 failed（26 既有 + 6 阻断一 + 7 阻断二）。
- 规定定向（15 文件组合，含 category-search-entry）：318 passed / 0 failed。
- npm run test:run -- --silent=passed-only：**297 files / 6094 passed / 4 skipped / 0 failed**（0 failed）。说明：本返工期间较多次复跑下 recommendation-performance 的 PERF-02/03/12 曾出现墙钟预算超标（在高负载下如 PERF-03 8027ms vs 6000ms、PERF-12 3866ms vs 6000ms；隔离复跑 PERF-02 3453ms、PERF-03 7256ms、PERF-12 6800ms），该文件经 git diff --name-only 与 git ls-files --others 核实不在本返工任何改动清单中（零接触 recommendation/electron/App/GenericResourceView，依赖图隔离：useRecommendations 不 import useCategories/CategoryCenterView），属既有「性能墙钟类」历史（如 ACCEPT-119 报告的 PERF-03 9245ms、PERF-12 5721ms）。最终标准全量复跑（机器负载较低）**0 failed**——即本返工未引入任何 reg 回归；性能墙钟的时好时坏与本返工无依赖关系，最终是否豁免由 Codex 决定，DeepSeek 不自行宣称通过。
- npm run build：exit 0（1013 modules transformed / built in 12.86s）。
- node scripts/check-ui-emoji.js：exit 0（正式 UI 无 Emoji/符号图标）。
- git diff --check：exit 0 干净（仅 LF→CRLF 工作树提示，无空白错误）。
- node --check：不适用（git status 实证 0 个新增或修改 .js 文件）。
- 新增行/未跟踪文件禁用模式扫描：0 处 as any/: any/<any>/@ts-ignore/@ts-nocheck/unknown as/as unknown。

## 5. 安全终态（开始前与结束前实测一致）
- HEAD：5b5316238d85549b2f7398969a00c5be4ed4c9a1（全程未变化）。
- origin.pushurl=DISABLED；push.default=nothing（未解除）。
- 真实 green-resources-manager/SaveData/database.db：SHA-256 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 / 450560 bytes / UTC 2026-08-25T20:28:11.5803442Z（严格匹配权威基线；测试只用 mock electronAPI / 内存数据，未触碰 SaveData）。
- 主 Backups：670 files / 65863680 bytes。
- pet-data.json：不存在。
- %TEMP% 下 grm-test-* / grm-smoke-* / grm-cdp-* / grm-probe*：均为 0。
- src/fun-ui 用户既有脏子模块原样保留（m，内容零触碰）；桌宠冻结区零改动（无 pet 文件在 diff）。
- 未 commit/push/publish/GitHub 操作；未 reset/checkout/restore/clean/stash；未安装依赖（未 npm install/ci）。
- 未进入移动父级/拖拽、删除提升收口、Electron 整体验收、Round 23D/23E、第24阶段或桌宠。

## 6. 文档同步
- deepseek-tasks/CURRENT-STATE.md：恢复完整第1～8节并增量加入本批实施、ACCEPT-121 不通过、本次返工实施；§1/§6 更新当前唯一动作为等待 Codex 重新验收。
- MASTER-PLAN.md：无阶段结构 / Round 边界变化，未修改。