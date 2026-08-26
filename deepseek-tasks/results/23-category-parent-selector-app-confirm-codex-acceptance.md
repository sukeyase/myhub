# 第23阶段｜新建编辑分类父级选择与应用内确认替换 Codex 独立验收

- 验收编号：ACCEPT-117
- 日期：2026-08-26
- 结论：**不通过**
- 下一唯一任务：**第23阶段｜分类父级选择器可访问名称修复**

## 1. 独立结论

本批父级候选过滤、子树深度计算、合法宽树处理、损坏数据 fail-closed、层级错误内联、Picker 快捷创建锁定根级，以及两处应用内确认替换的主体实现均通过实际代码与测试复核。TypeScript、定向测试、标准全量测试、Build 和安全门禁也全部通过。

但新增父级选择器存在一个用户可见且可复现的可访问性阻断：`CategoryEditDialog.vue` 已向 `ParentSelector` 传入本地化 `ariaLabel`，`ParentSelector.vue` 也声明了该 prop，但内部真实 `<select>` 没有绑定它。外层字段标题只是普通 `<span>`，没有 `<label for>` 或 `aria-labelledby` 关系，因此最终控件没有可访问名称。独立真实挂载探针读取 `<select>.getAttribute('aria-label')` 得到 `undefined`；探针按验收规则已从工作树移除。

该问题会使屏幕阅读器无法说明这个新下拉框的用途，且当前测试只验证候选与行为，没有断言最终 DOM 的可访问名称。因而本批不得标记完成，也不得进入中央分类树、右栏详情、移动父级菜单或拖拽批次。

## 2. 阻断项

### P1：父级下拉框丢失传入的可访问名称

- 文件：`green-resources-manager/src/components/category/center/ParentSelector.vue`
- 事实：第 52 行声明 `ariaLabel`，第 10～16 行 `<select>` 只绑定 value、disabled、testid 和 change，没有 `aria-label`、`aria-labelledby` 或关联 `<label>`。
- 调用方：`CategoryEditDialog.vue` 传入 `t('categories.edit.parentLabel')`，但该值未到达最终控件。
- 实际结果：真实挂载的父级 `<select>` 的 `aria-label` 为 `undefined`。
- 要求：最小修复是在内部 `<select>` 绑定 `:aria-label="ariaLabel"`；也可建立完整且唯一的 `id`/`for` 或 `aria-labelledby` 关系，但不得产生重复或冲突名称。
- 回归测试：必须真实挂载组件并断言新建、自定义编辑、系统分类禁用三种状态下最终 `<select>` 的准确非空本地化名称；建议同时验证同一挂载实例切换语言后名称随之更新。测试不得只检查 prop、源码字符串或 locale JSON。

## 3. 已通过的主体证据

- `eligibleParentsOf`/`measureSubtreeHeight`：最大深度 3 公式、根级、两层/三层子树、33/100 叶宽树、自身/后代/system/孤儿/自指/环排除及稳定顺序通过。
- `CategoryEditDialog`：显式 `parentId` 回显、脏检测与提交；三类仓储层级错误保持对话框并内联显示；放弃脏编辑走 ConfirmService。
- `CategoryPickerDialog`：快捷创建锁定根级并显式提交 `parentId: null`。
- `CategoryCenterView.resetSystem`：走 ConfirmService，取消零写、防叠加与卸载晚到失效通过。
- 真实应用内确认链覆盖 Escape 取消、默认确认焦点和确认后执行原动作；目标调用点无直接 `window.confirm`，仅 ConfirmService 自带回退仍存在。
- 四语言键树一致；既有范围搜索、卡片菜单、创建链、仓储、IPC、工作区和删除链回归通过。

## 4. 独立门禁结果

- TypeScript：`npx tsc --noEmit --pretty false`，exit 0，0 diagnostics。
- 定向测试：21 files / 364 passed / 0 failed。
- 标准全量：295 files / 6012 passed / 4 skipped / 0 failed。DeepSeek 报告中的单次性能墙钟失败未在本次独立标准全量中复现。
- Build：`npm run build`，exit 0，1005 modules，5.50s。
- UI Emoji 门禁：通过。
- `git diff --check`：exit 0，仅 Git 的 LF/CRLF 提示，无 whitespace error。
- JavaScript 语法检查：本轮无新增或修改 `.js`，不适用。

## 5. 数据与 Git 安全

- HEAD：`baa12759ab405a586ee8ba1767beda9b1826ca90`，未变化。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- `database.db`：SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`；450560 bytes；UTC mtime `2026-08-25T20:28:11.5803442Z`，严格匹配当前权威基线。
- Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- `grm-test-*`、`grm-smoke-*`、`grm-cdp-*`、`grm-probe*` 均为 0。
- `src/fun-ui` 用户既有脏状态原样保留；桌宠冻结区零改动；未安装依赖，未执行 reset/checkout/restore/clean/stash。
- 因验收不通过，本轮不 commit、不 push、不更新私人备份。

## 6. 准入裁定

仅允许实施「第23阶段｜分类父级选择器可访问名称修复」。关闭 P1 并由 Codex 重新验收通过前，不得进入 Round 23C 后续中央分类树、右栏详情、移动父级菜单、拖拽或其他阶段。
