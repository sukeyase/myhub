# 第23阶段｜分类父级选择器可访问名称修复 实施报告

- 日期：2026-08-26
- 验收对象：ACCEPT-117 唯一阻断 P1（ParentSelector 内部真实 <select> 未绑定 ariaLabel）
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**

## 1. 实际修改文件（严格限定在允许范围内）

| 文件 | 改动 |
|---|---|
| src/components/category/center/ParentSelector.vue | 唯一生产改动：内部真实 <select> 增加 `:aria-label="ariaLabel || undefined"` 绑定，并附注释说明契约（真实控件必须携带调用方传入的本地化可访问名称；空值不渲染属性避免空名称；不用 id/for，多实例无重复 id 风险） |
| src/tests/category-edit-dialog.spec.ts | 新增「批5-R｜父级下拉框可访问名称（ACCEPT-117 P1 回归）」describe：4 个真实 DOM 用例（36 例总数，原 32 例零改动） |

文档：本报告 + deepseek-tasks/CURRENT-STATE.md 最小同步。未触碰任何其他生产或测试文件。

## 2. 修复方式与选择依据

- 采用任务书推荐的最小修复：把已声明的 ariaLabel prop 绑定到最终 <select>。
- 绑定表达式为 `:aria-label="ariaLabel || undefined"`：调用方（CategoryEditDialog）恒传入 t('categories.edit.parentLabel') 的非空译文 → 正常渲染为 aria-label 属性；万一未来出现空字符串入参，Vue 对 undefined 不渲染属性，避免产生“存在但为空”的可访问名称（比渲染 aria-label="" 更安全）。
- 不使用 id/for 或 aria-labelledby：天然不存在重复 id、跨实例冲突或名称二义性问题；disabled 与否不影响属性存在性。
- 名称来源是运行时的 vue-i18n 译文（CategoryEditDialog 模板渲染期求值），无任何硬编码语言；locale 响应式更新会随父组件重渲染流入 prop 并落到 DOM 属性。

## 3. 行为零变化证明

除新增一行 :aria-label 绑定与注释外，ParentSelector 的模板、候选计算、根级选项、父路径消歧、深度提示、fail-closed 提示、disabled 逻辑、change 事件与 v-model 全部逐字保留；eligibleParentsOf、measureSubtreeHeight、ConfirmService、CategoryCenterView.resetSystem、CategoryPickerDialog 根级锁定逻辑均零改动。以下既有测试全部保持通过：

- category-edit-dialog.spec.ts 其余 32 例（候选资格/深度公式/宽树/损坏降级/同名消歧/三码内联/ConfirmService 语义）
- category-tree-parents.spec.ts 15 例纯函数
- category-picker-dialog.spec.ts 17 例（快捷创建根级锁定）
- category-center-view.spec.ts 21 例（恢复默认 ConfirmService 链）
- round23-category-app-confirm-modal.spec.ts 3 例（真实应用内确认链）
- round23-category-card-menu.spec.ts 48 例

## 4. 真实 DOM 回归测试（ACCEPT-117 要求逐条对照）

新增用例全部查询最终 <select> 元素的 getAttribute('aria-label')（即 Codex 探针同一读取路径），断言值与四语言 categories.json 的 edit.parentLabel 逐字比对——测试数据驱动，不硬编码任何语言文案，也不检查 props/源码字符串/locale JSON 本身：

1. 新建分类状态：aria-label 存在、非空且 === zh-CN parentLabel；
2. 自定义分类编辑状态：aria-label 同样准确，且回显行为不受影响；
3. 系统分类 disabled 状态：select 保持 disabled，aria-label 仍存在且准确（禁用不丢名称）；
4. 运行时语言响应：同一挂载实例 zh-CN→en→ja→zh-TW 连续切换，aria-label 逐一等于对应语言的 parentLabel；try/finally 恢复测试前 getCurrentLanguage()，不污染同文件其他用例。

返工有效性双向验证：临时移除该绑定后运行新用例 —— 4 例全部失败（复现 ACCEPT-117 探针现象）；恢复绑定后全绿。回归测试对缺陷真实有效。

## 5. 门禁结果

- npx tsc --noEmit --pretty false：exit 0，0 diagnostics。
- 定向测试（任务书指定 6 个文件全数包含）：category-edit-dialog 36 / category-tree-parents 15 / category-picker-dialog 17 / category-center-view 21 / round23-category-app-confirm-modal 3 / round23-category-card-menu 48 —— **6 files / 140 passed / 0 failed**。
- npm run test:run --silent=passed-only：**295 files / 6016 passed / 4 skipped / 0 failed**（+4 例 = 本轮新增可访问名称回归用例；本轮无任何失败，含墙钟敏感的 recommendation-performance 全数通过）。
- npm run build：exit 0。
- node scripts/check-ui-emoji.js：exit 0（正式 UI 无 Emoji）。
- git diff --check：exit 0。
- 新增/修改 JS：本轮仅改 .vue 与 .ts 测试，**node --check 不适用**。
- 本轮 diff 新增行扫描：0 处 any、@ts-ignore、@ts-nocheck、unknown as X。

## 6. 数据库与 Git 安全核对

- 真实 database.db：SHA-256 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 / 450560 bytes / UTC mtime 2026-08-25T20:28:11.5803442Z —— 开始与结束实测一致，严格匹配权威基线；本轮所有测试只用 mock electronAPI 或内存环境，**未触碰真实 SaveData**。
- pet-data.json：不存在（未创建）。
- grm-test-* / grm-smoke-* / grm-cdp-* / grm-probe*：均为 0，无新增残留。
- HEAD：baa12759ab405a586ee8ba1767beda9b1826ca90，未被修改。
- origin.pushurl=DISABLED；push.default=nothing。
- src/fun-ui 用户既有脏子模块原样保留；桌宠冻结区零改动。
- 未 commit、push、publish、创建 PR；未 reset、checkout、restore、clean、stash；未安装依赖；未上传 GitHub。

## 7. 明确不做事项

- 未进入中央分类树、右栏详情、移动父级菜单、拖拽、批 6 以后任务或其他阶段；
- 未修改 eligibleParentsOf、measureSubtreeHeight、ConfirmService、CategoryCenterView resetSystem、CategoryPickerDialog 根级锁定逻辑；
- 未改动根级选项、候选过滤、父路径消歧、深度公式、剩余深度提示、fail-closed、disabled、提交值与事件行为。

## 8. CURRENT-STATE 同步

已在 deepseek-tasks/CURRENT-STATE.md §1 定位与本报告对应的等待验收条目登记；未改写任何历史记录。
