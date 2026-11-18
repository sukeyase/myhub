# 分类选择弹窗主题修复实施报告

日期：2026-10-28  
任务：/root/category_dialog_theme_impl  
状态：SOURCE_IMPLEMENTED；已停写，等待主任务收口与 Terra 验收

## 范围与依据

按激活及 deepseek-tasks/results/category-picker-theme-design-20261028.md，只修改：

- P/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager/src/components/category/CategoryPickerDialog.vue 的 scoped style
- P/.grm-workspaces/node-current-20261023/green-resources-manager/src/components/category/CategoryPickerDialog.vue 的 scoped style

设计记录的既有实机现象为深色主题下 Picker 白底、说明文字偏淡。本任务没有测修后 computed，也没有把 CategoryEditDialog 的旧 token 观测当作 Picker 的实测根因。

## 完成内容

- 遮罩继续使用 fixed/inset、z-index 3050 与原居中布局，背景改用 --bg-overlay；没有新增遮罩 blur、裁切、transform、filter、contain 或 isolation。
- 弹窗复用现有 popover、sheet highlight/filter/border/shadow、text tokens；保留 width:min(460px,92vw) 与 max-height:80vh，并加 100dvh 可用高度上限。外壳为 flex column/overflow hidden，不固定 height 或 min-height。
- header/footer 不收缩并使用主题分隔线；body 为唯一滚动区。列表本身没有滚动容器。
- 标题、hint、loading/empty、notice、name、徽标和禁用原因使用现有文字/状态 tokens。长标题、notice、名称、徽标、原因和操作按钮可以换行，不再使用名称单行省略或整行 disabled opacity。
- 原生 checkbox 保持直接子项与真实 checked/disabled 行为；用 :has(> input:checked) 表达已选行，复用 action-secondary 背景和 primary 边框。复选框保留勾选并有 primary focus-visible 轮廓。
- create、取消、确定和 close 复用控件/动作 tokens、焦点样式和触控尺寸；close 为 44×44，footer 按钮可 wrap。
- 除 overlay 选择器外，36 个样式规则均限制在 .category-picker-dialog 及其后代；未使用 :deep()，不影响其同级内嵌编辑弹窗。没有改模板、脚本、z-index、业务或四个既有 spec。

## 源码复核

- APP 与 N 在编辑前全文相同，编辑后仍相同；APP 目标叶写前无 Git 差异，写后 diff 只涉及该组件的 scoped style。N 目标叶位于根仓库忽略的 workspace 镜像目录，按单叶同步，没有目录覆盖。
- 保留原 UTF-8 无 BOM 与 CRLF；旧 --card-bg、--text-color、--primary-color 和硬编码颜色不再出现在该样式块。
- 源码检查确认唯一 body scroll、原 3050 层级及 460px/80vh 尺寸。精确高度属性检查确认弹窗没有 height/min-height；overlay 没有禁止的裁切/滤镜属性。

## 未运行与待验

按激活指令，未运行测试、types、Build、GUI/native、浏览器、诊断 helper 或外部程序。源审不代表修后视觉或交互通过。

修后 computed、B dark/frosted 实际底色/文字、长列表末项与 header/footer 几何、选中/禁用/键盘状态、取消与确认闭环、普通材质和其他主题/尺寸均为 NOT VERIFIED。待 engine/menu writer 稳定后由 fresh Terra 依据设计稿的既有 spec 与 GUI 入口验收。

没有修改 CURRENT、PROMPT-INDEX、shared ledger、共享组件/tokens、CategoryEditDialog、测试或工具。