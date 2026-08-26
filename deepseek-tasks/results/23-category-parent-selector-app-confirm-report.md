# 第23阶段｜新建编辑分类父级选择与应用内确认替换 实施报告

- 日期：2026-08-26
- 阶段：Round 23C 批 5（v4 设计 §15 批 5；ACCEPT-116 准入）
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 唯一公式与算法口径：v4 设计 §7-A / §7-B（newParentDepth + subtreeHeight ≤ CATEGORY_MAX_DEPTH=3）。

## 1. 实际修改文件（全部在允许范围内）

生产代码：

| 文件 | 改动 |
|---|---|
| src/utils/categoryTree.ts | 追加批 5 纯函数集：CATEGORY_MAX_DEPTH=3 导出、ParentCandidateNode/EligibleParentCandidate/EligibleParentsResult 类型、measureSubtreeHeight、eligibleParentsOf；批 4 的 buildCategoryNodeIndex/categoryParentPath 零改动 |
| src/components/category/center/ParentSelector.vue | 新增共享件（根级 + 合法 custom 候选下拉、父路径消歧、移动后层级与剩余深度提示、损坏 fail-closed 提示） |
| src/components/category/CategoryEditDialog.vue | 新增 categories/lockParentToRoot props；form.parentId 状态与回显；父级字段（system 禁用）；层级三码内联 parentError；提交显式携带 parentId；放弃脏编辑改走 ConfirmService；isDirty 计入 parentId |
| src/components/category/CategoryPickerDialog.vue | 内嵌快捷创建传 lock-parent-to-root 与 categories；新增 picker.createRootHint 提示行；其余逻辑零改动 |
| src/pages/CategoryCenterView.vue | 仅 resetSystem 调用点：window.confirm → confirmService.confirm；新增进行中防叠加与 viewDisposed 卸载门禁；向对话框传入 categories |

语言文件：四语言 categories.json 各新增 10 键（edit.discardTitle、edit.parentLabel、edit.parentRootOption、edit.parentOptionLevel、edit.parentDepthHintRoot、edit.parentDepthHint、edit.parentDepthMax、edit.parentSystemLocked、edit.parentDataInvalid、picker.createRootHint），键树四语言一致（159 键，category-i18n-contract 持续绿）。

测试：

- 扩展 src/tests/category-edit-dialog.spec.ts（32 例，原 10 例语义保留，放弃关闭用例改为 ConfirmService 表达）
- 扩展 src/tests/category-center-view.spec.ts（21 例；恢复默认用例改写为 ConfirmService 并新增 window.confirm 零调用/防叠加/卸载晚到 3 例）
- 扩展 src/tests/round23-category-card-menu.spec.ts（48 例全数保留；reset 用例改走 ConfirmService mock）
- 扩展 src/tests/category-picker-dialog.spec.ts（17 例；新增快捷创建根级契约 4 例）
- 新增 src/tests/category-tree-parents.spec.ts（15 例纯函数测试）
- 新增 src/tests/round23-category-app-confirm-modal.spec.ts（3 例真实 ConfirmService+FunConfirmDialog 应用内确认链路）

文档：deepseek-tasks/CURRENT-STATE.md 最小同步；本报告。MASTER-PLAN.md 未修改（无阶段结构变化）。

白名单外改动：无。（round23-category-card-menu.spec.ts 属“本轮直接相关测试”：其第 314 行用例直接驱动本轮替换的 CategoryCenterView.resetSystem 调用点。）

## 2. ParentSelector 数据流

```
useCategories().categories（renderer 权威列表投影，只读）
  └─ CategoryEditDialog（props.categories）
       └─ ParentSelector
            ├─ eligibleParentsOf(categoryId ?? null, categories)   // utils/categoryTree.ts 纯函数
            │    ├─ ok=false → 控件禁用 + parentDataInvalid 警示（不声称任何候选可用）
            │    └─ candidates[] → <option> 根级('' 值) + 每个合法 custom 目标
            │         option 文案 = [祖先路径 /] 名称（第 N 层）
            ├─ v-model ←→ form.parentId（null=根级）
            └─ 深度提示：parentDepthHintRoot / parentDepthHint / parentDepthMax
```

- 选择器零 IPC：候选完全由已加载列表派生；repository 是最终安全门禁。
- system 分类编辑：控件禁用 + parentSystemLocked 说明；form.parentId 保持 null；提交 updates 不含 parentId 字段（协议不变）。
- 快捷创建（CategoryPickerDialog）：lockParentToRoot 直接隐藏整个父级字段，提交恒为显式 parentId: null。

## 3. eligibleParentsOf 算法

输入：currentCategoryId（null=新建）、readonly ParentCandidateNode[]（权威列表）。流程：

1. index = buildCategoryNodeIndex(categories)（重复 id 首个生效，确定性）；
2. 自身子树高度 ownHeight：新建=null → 恒按叶节点 1；否则 measureSubtreeHeight(index, currentId)；不可测（环/自指/缺失）→ 返回 {ok:false, ownSubtreeHeight:null, candidates:[]} 整体 fail-closed；
3. 按输入数组顺序逐个评估候选（index.get(id)!==node 的后续重复跳过）：
   - 排除自身（node.id === currentCategoryId）；
   - 排除非 custom（kind !== 'custom'，system 恒不可作父级）；
   - 沿单一 parentId 上行走祖先链：visited 集合（初始含自身）；遇 currentCategoryId → 该目标位于自身子树内（成环）排除；遇 visited 命中（自指/他环）排除；index 缺失（孤儿链）排除；visited.size 超过去重节点总数排除（终止安全上界）；
   - 深度门禁：targetDepth（沿链计数，根=1）+ ownHeight ≤ CATEGORY_MAX_DEPTH(=3)，违反排除；
   - 通过者产出 { id, displayName, parentPath(根→直接父), levelAfterMove=targetDepth+1, remainingDepth=3-(targetDepth+ownHeight) }。
4. 输出沿用权威列表顺序（确定可复现），不修改输入数组。

## 4. newParentDepth + subtreeHeight 计算证据

- newParentDepth = 候选目标自身的深度：代码中沿候选父链上行时以 depth=1 起、每遇一个真实祖先 +1（根分类 depth=1）；移到根级时对话框不经此路径——根级选项由 rootAllowed = ok && ownSubtreeHeight ≤ 3 单独判定，对应 newParentDepth=0（与 repository moveToRootUsesNewParentDepthZero 同口径）。
- subtreeHeight 由 measureSubtreeHeight 计算：BFS 队列项 {id, relativeDepth}，当前节点 relativeDepth=1，取最大 relativeDepth；叶=1。
- 测试证据（category-tree-parents.spec.ts / category-edit-dialog.spec.ts 真实驱动）：
  - 三层链 A→B→C 编辑 A：ownSubtreeHeight=3，任何非根目标 depth≥1 → ≥4>3 全部拒绝，仅剩根级（0+3=3 合法）；对照编辑 B（高 2）：depth1 目标 1+2=3 合法、depth2 目标 2+2=4 拒绝；
  - 两层子树用例锁定「按子树高度而非自身深度」：K1/K2 叶子的父 P1 移动时 Qc(depth2) 被拒、Q/X(depth1) 放行。

## 5. 宽树不误拒证明

- 高度实现为最大相对深度而非后代/访问计数：33 个直接叶子的宽父 measureSubtreeHeight=2（category-tree-parents.spec「33 个直接叶子的宽树」用例断言 ownSubtreeHeight===2）；100 个直接叶子同证（独立用例）。
- 无任何固定步数上限：两类遍历的唯一终止上界是去重后的唯一节点总数（visited.size > index.size 才判损坏）；拥有任意多同级叶子的合法父分类不受影响。
- 组件级证据：category-edit-dialog.spec「合法宽树真实构造 33 个直接叶子」真实挂载对话框构造 35 节点夹具，宽父编辑时独立根仍是合法候选、33 个叶子全部因“是后代”被排除、选中后提示剩余 0 级（已达上限）——后代数量多但最大路径浅未被误判超深。

## 6. 损坏数据降级策略

- 当前分类自身处于环中（A↔B 互指、自指）：measureSubtreeHeight 返回 null → eligibleParentsOf 整体 fail-closed（ok=false、候选空）；ParentSelector 显示「分类层级数据异常，父级选择暂不可用」（role=alert）并禁用控件；有限时间返回（visited 判环 + 唯一节点数上界），绝不挂起。
- 危险目标逐个排除：自指目标（parentId=自身）、他环互指目标、孤儿链（指向不存在节点）均不进入候选；正常候选保留（纯函数测试「自指/祖先环/孤儿链目标被逐个排除」）。
- 编辑中父链缺失（当前 parentId 为幽灵引用）：控件可用、不崩溃、不为缺失值伪造深度提示。
- renderer 只做提示过滤：伪造请求绕过 UI 时 repository 在 IMMEDIATE 事务内以权威数据库状态重新校验并拒绝（批 1 forgedRendererRequestStillUsesRepositoryTraversal 已锁）。

## 7. 三个层级错误的内联映射

CategoryEditDialog.submit 结果分支新增 HIERARCHY_ERROR_CODES 分支（先经既有 CATEGORY_NAME_TAKEN / VERSION_CONFLICT / CATEGORY_MEMBERS_TYPE_CONFLICT 协议之后）：

| 服务端错误码 | 内联呈现位置 | 文案键（zh-CN） |
|---|---|---|
| CATEGORY_INVALID_PARENT | 父级字段下 [data-testid="parent-error"]（role=alert） | categories.errors.CATEGORY_INVALID_PARENT「目标父分类不存在或不能作为父级」 |
| CATEGORY_PARENT_CYCLE | 同上 | 「不能将分类移动到自身或它的下级分类」 |
| CATEGORY_PARENT_DEPTH_EXCEEDED | 同上 | 「超出最大分类层级（最多三级）」 |

失败语义实测（it.each 三例 + 重试例）：对话框保持打开（close 不 emit）、名称输入与父级选择原样保留、submitting 在 finally 复位（保存按钮重新可点、可立即重试成功）、无乐观插入、不清空表单。CATEGORY_NAME_TAKEN / VERSION_CONFLICT（categoryGet 刷新版本 + conflict 通知）/ CATEGORY_MEMBERS_TYPE_CONFLICT 既有协议逐字保留。

## 8. 两处 window.confirm 替换及取消/确认/卸载语义

| 调用点 | 原实现 | 现实现 |
|---|---|---|
| CategoryEditDialog.requestClose（放弃脏编辑） | window.confirm(discardConfirm) | confirmService.confirm(t('categories.edit.discardConfirm'), t('categories.edit.discardTitle'), false)，GlobalDialogHost 注入的真实 FunConfirmDialog 应用内模态 |
| CategoryCenterView.resetSystem（恢复系统默认值） | window.confirm(resetConfirm) | confirmService.confirm(resetConfirm(name), t('categories.card.reset'), false) |

共同语义（均有行为测试）：

- 不直接调用 window.confirm（center-view 用例以 spy 断言原生 confirm 零调用且流程完成）；
- 取消 → 保持打开 / categoryResetSystem 零调用（零写 IPC）；
- 确认后才执行原动作（恰一次 close / 恰一次既有 resetSystem 封装，载荷 {categoryId, expectedVersion} 协议不变）；
- defaultCancel=false → 初始焦点落在模态「确定」按钮：原生 Enter 即确认（Escape 由 FunConfirmDialog 的 document keydown 处理为取消）；round23-category-app-confirm-modal.spec 以未 mock 的 ConfirmService + 真实 FunConfirmDialog 驱动 Escape 取消与焦点激活确认两条链路（happy-dom 不合成按钮 Enter 点击，故以点击焦点元素等价驱动，注释如实说明）；
- 进行中重复触发不叠加第二个确认请求（closeConfirmInFlight / resetConfirmInFlight 门禁，结束后可再次发起）；
- 组件卸载后晚到的确认结果被丢弃（disposed/viewDisposed 门禁）：不再 emit close、不调用 reset。

ConfirmService.ts 与 GlobalDialogHost.vue 本体零修改（服务契约、init/show/confirm 签名与未初始化回退行为保持原样）。

## 9. CategoryPickerDialog 根级快捷创建证明

- 内嵌 CategoryEditDialog 显式传入 lock-parent-to-root：打开快捷创建后 [data-testid="parent-selector"] 与父级字段整体不存在（测试断言）；
- 提交载荷断言 'parentId' in payload === true 且 === null（显式 null，非 undefined）；
- 文案 picker.createRootHint「快捷创建的分类将保存在根级；完整父级选择请前往分类中心。」四语言齐备，并以 zh-CN/zh-TW/en/ja 四次真实挂载断言渲染文本与语言文件一致；
- 既有快速创建（保存后自动勾选新分类）、选择 diff apply、失败保留勾选重试、conflict 重载（既有直调用例保留）全部持续绿。

## 10. 测试文件、测试数与结果

定向（本轮新增/修改/直接相关，全部通过）：

| 文件 | 例数 |
|---|---|
| category-tree-parents.spec.ts（新） | 15 |
| round23-category-app-confirm-modal.spec.ts（新） | 3 |
| category-edit-dialog.spec.ts | 32 |
| category-center-view.spec.ts | 21 |
| round23-category-card-menu.spec.ts | 48 |
| category-picker-dialog.spec.ts | 17 |
| fix1-category-create-chain.spec.ts | 2 |
| round23-category-scope-search.spec.ts | 18 |
| category-i18n-contract.spec.ts | 9 |
| category-repository.spec.ts（层级与宽树） | 62 |
| category-ipc.spec.ts | 20 |
| round23-category-center-workspace.spec.ts / category-delete-confirm / category-resource-view / round5b-component-behavior / r5-navigation / category-sidebar-overlay / category-search-entry / grv-category-menu / category-counts / category-route-utils | 合计 73+（全绿） |

标准全量：npm run test:run -- --silent=passed-only（结果见 §11）。

## 11. TypeScript、定向测试、全量测试、Build、Emoji、diff check

（以下为本轮最终门禁记录；执行时间 2026-08-26 晚）

- npx tsc --noEmit --pretty false：exit 0，0 diagnostics。
- 定向测试：见 §10，全数通过。
- npm run test:run --silent=passed-only：**295 files / 6011 passed / 4 skipped / 1 failed（+49 例净增 = 本轮新增用例）**。唯一失败为 recommendation-performance.spec.ts PERF-12 分层预算墙钟抖动（3247ms vs 3000ms 预算，超 8%；全量运行期间桌面存在浏览器/KOOK 等活跃负载）；该文件随后隔离复跑 **14 passed / 0 failed**（PERF-01=523ms、PERF-02=2643~3316ms 波动区间、PERF-03=5765ms 均入预算），与既有轮次的墙钟豁免口径一致；其余 294 个文件全部通过，分类定向无一失败。
- npm run build：exit 0（vite build 成功，6.37s，main/pdf-vendor 等产物正常生成）。
- node scripts/check-ui-emoji.js：exit 0。
- git diff --check：干净。
- 新增/修改 JS 逐个 node --check：本轮零 .js 新增或修改（仅 .vue/.ts/.json/.md），node --check 不适用。
- 本轮 diff（924 行新增）扫描：0 处 any、@ts-ignore、@ts-nocheck、unknown as X。
- rg 确认：src 下 window.confirm 仅剩 utils/ConfirmService.ts:43（服务自带未初始化回退，属既有全局契约，本轮禁止修改且未修改）；两个目标调用点零残留。

开发过程记录：全量首轮 PERF-02/03/12 出现墙钟抖动（预算超 8~11%，当时桌面存在浏览器/KOOK/启动器等活跃负载）；隔离复跑两轮前段仍抖、静置 60 秒后第三轮 14/14 全过（PERF-01=…ms 等），确认为既有豁免口径内的环境性抖动，与本轮分类 UI/测试改动无关（本轮未触碰推荐引擎任何文件）。

## 12. 数据库和安全核对

- 真实 database.db（green-resources-manager/SaveData/database.db）：开始与结束均为 SHA-256 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 / 450560 bytes / UTC 2026-08-25T20:28:11.5803442Z（严格匹配 ACCEPT-114 权威基线；本轮所有测试只用 mock electronAPI 或内存库，未打开真实 SaveData）。
- Backups：670 files / 65863680 bytes 不变；pet-data.json 不存在。
- 系统 TEMP grm-test-* / grm-smoke-* / grm-cdp-* / grm-probe* 均为 0。
- HEAD：baa12759ab405a586ee8ba1767beda9b1826ca90（开始前与结束前一致）；origin.pushurl=DISABLED；push.default=nothing 保持；未 commit/push/publish/PR、未 reset/checkout/restore/clean/stash、未安装依赖。
- 冻结区核对：src/fun-ui 既有脏子模块原样（用户既有状态）；桌宠冻结区零改动；App.vue、GenericResourceView、CategoryResourceView、HomeView、CategoryDeleteConfirmDialog、useCategories 主体、electron/**、preload、IPC、migration、database、tsconfig、package.json 全部零改动；中央分类树/右栏详情/更多菜单“移动到其他父级”/拖拽排序/键盘移动/删除提升提示未提前进入。

## 13. 明确未进入的后续功能

- 中央我的分类树化（MyCategoriesPanel 收起/展开行、子分类胶囊）与详情页面包屑（批 6）；
- 右栏分类上下文摘要、子分类区、代表资源懒加载（批 7）；
- 更多菜单「移动到其他父级…」入口、指针拖拽排序、Alt+方向键键盘替代与移动会话回滚（批 8；本轮 ParentSelector 仅作为对话框内共享件就位，供批 8 复用）；
- 删除确认框「M 个子分类将上移一级」提升提示与三投影一致性专项（批 9）；
- Electron 真实验收、响应式矩阵、层级整体收口（批 10）；
- Round 23D 资源页、23E 搜索收藏、第 24 阶段主题精修、桌宠（第 29 阶段）。

## 14. CURRENT-STATE 同步

已在 deepseek-tasks/CURRENT-STATE.md §1 定位与 §4 最新证据置顶登记本批实施条目（等待验收措辞）；未改写任何历史记录。
