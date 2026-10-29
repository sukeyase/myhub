# 分类编辑弹窗主题修复实施报告

日期：2026-10-28  
状态：SOURCE_IMPLEMENTED；已停写，等待主任务验收

## 范围与依据

按当前激活，只修改以下两份 CategoryEditDialog.vue 的 <style scoped>：

- P/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager/src/components/category/CategoryEditDialog.vue
- P/.grm-workspaces/node-current-20261023/green-resources-manager/src/components/category/CategoryEditDialog.vue

依据 deepseek-tasks/results/category-dialog-theme-design-20261027.md 第 3.1、3.2、3.3 节和主任务在 CURRENT 中记录的 B/dark/frosted 观测。原源码把弹窗背景/文字接到未定义的 --card-bg、--text-color，样式改为已存在的 popover/sheet 与正文 tokens。

## 完成内容

- 弹窗使用现有 overlay、popover、sheet highlight/filter/border/shadow tokens；ordinary/frosted 仍由既有材料变量决定，未添加主题分支或全局 token。
- 弹窗改为 flex column，header/footer 不收缩，.category-dialog-body 成为唯一纵向滚动区；保留 520px/92vw、86vh 的原关系，并以 100dvh - 2 × spacing-lg 限制可用高度。
- 统一标题、字段、输入、placeholder、提示、错误、父级原生 select、复选框、footer/close/无颜色按钮的主题颜色、字号、触控尺寸和 focus-visible 样式；保存动作沿用现有 primary/action tokens，disabled 仍有视觉区分。
- 只在当前弹窗 scoped :deep() 中处理 ParentSelector 与 CategoryIconPicker。图标选项区域是单一内凹层；保留原四列/窄屏两列规则、图标/文案/未知值/无图标/custom 输入及 disabled 协议，明确默认、hover、selected、selected:hover、focus-visible、disabled 状态。
- 颜色 preset 的 22px 尺寸、模板、inline 值、点击区、ARIA 与业务逻辑均未改；只把选中边缘改用 --color-primary。

## 源码复核

- APP 与 N 在编辑前全文相同，编辑后全文仍相同；两边只替换同一 scoped 样式块，没有整目录同步。
- APP 的目标叶编辑前无 Git 改动；修改后 APP Git diff 仅列该组件，变化位于原 <style scoped> 范围。N 叶位于根仓库忽略的工作区镜像目录，写前确认与 APP 全文一致，写后再次确认一致。
- 样式块仍唯一；--card-bg 和 --text-color 已从该组件移除。输入表单模板、颜色 swatch 模板和完整 script 未改。
- 写入保留 UTF-8 无 BOM 与 CRLF 换行。现有 surface-material.scss / tokens.css 已含所用 tokens。

## 未运行与未验证

按激活指令，未运行测试、types、Build、GUI/native、浏览器、诊断 helper 或下载工具。源码结果不代表修后 computed 或视觉通过。

以下仍待 Terra 6.1/max 验收：B dark/frosted 修后底色和文字 computed、body/header/footer 实际几何与末项滚动、图标/父级/输入/按钮的鼠标键盘焦点与禁用态、A/B/D × light/dark × ordinary/frosted 材料矩阵，以及窄屏/缩放和原生菜单可读性。

写入的任务文件：本报告、同名前缀 errors 文件和唯一 completion receipt。没有修改 CURRENT、PROMPT-INDEX、shared ledger、共享组件、tokens、模板、脚本、测试或工具。