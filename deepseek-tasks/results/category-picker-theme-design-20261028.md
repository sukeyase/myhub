# 分类选择弹窗：已验主题复用合同

2026-10-28；owner `/root/category_picker_theme_design`；parent `01a16425-eb5d-7801-a4df-5d155ae7e774`。DESIGN_SOURCE_READY；本任务未实施、未运行 GUI/门禁。

P=`C:/Users/34036/Desktop/codex/GreenResourcesManager`；APP=`P/.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager`；N=`P/.grm-workspaces/node-current-20261023/green-resources-manager`。

## 已核事实与范围

已读当前规则、相关 MASTER/INDEX、现源/定向 diff、`category-dialog-theme-design-20261027.md` 及 Terra 分类主题、分类业务两份 20261028 报告。直接复用已审 CategoryEdit，不另造主题或预览。

Terra 在稳定 dist、owned `qa-category-business-20261028` 实见：小说右键“管理所属分类”深色白底、浅灰说明偏淡；确认归属、重开及冷启归属/计数通过。Picker 445–446 仍消费旧 `--card-bg/#ffffff`、`--text-color/#1f2937`，504–505 用旧 `--primary-color`；本轮未采 Picker computed，不能把前轮 CategoryEdit 旧变量为空当 Picker 已测根因。Picker 无当前 Git diff，CategoryEdit 既有主题 dirty 保留。

待 main 激活工程：**仅 APP `src/components/category/CategoryPickerDialog.vue` 的 `<style scoped>`**；若批准 Node 镜像，仅 N 同叶。script/template、测试/工具、共享样式/tokens、CategoryEdit/IconPicker、删除/移动兄弟弹窗均冻结。

## 可实施样式合同

| 部位 | 精确复用 |
| --- | --- |
| `.category-dialog-overlay` | 背景 `--bg-overlay`；保 fixed/inset、**z-index:3050**、居中与事件。不加 blur、overflow 裁切、transform/filter/contain/isolation。 |
| `.category-picker-dialog` | 与现 CategoryEdit 相同：背景 `--surface-popover-background` 回退 `--bg-popover`；background-image `--surface-sheet-highlight` 回退 none；边框 `--surface-border-color` 回退 `--border-color`；阴影 `--surface-sheet-shadow` 回退 `--shadow-lg`；文字 `--text-primary`，圆角 `--radius-xl`；backdrop/webkit-backdrop 都用 `--surface-sheet-filter` 回退 none。仅外壳有材料，不复制颜色、透明度、@supports 或主题算法。 |
| 外壳尺寸 | 保 **width:min(460px,92vw)** 和 `max-height:80vh`，再用 `min(80vh,calc(100dvh - var(--spacing-lg) - var(--spacing-lg)))` 限制；box-sizing:border-box、min-width:0、flex column、overflow:hidden。不固定 height/min-height，不扩大到编辑弹窗的 520px/86vh。 |
| header/body/footer | header/footer `flex:0 0 auto`、主题分隔线；纵向 `--spacing-md`、横向 `--spacing-lg`，gap `--spacing-sm`；标题可换行、footer 可 wrap。body `flex:1 1 auto; min-height:0; min-width:0; overflow-y:auto; overflow-x:hidden`，gap `--spacing-md`；列表/提示/按钮保自然高度，列表不另滚动。只有 body 滚动，页脚留在 flex 外框内，不改 fixed/sticky。 |

除遮罩外，规则限定 `.category-picker-dialog` 及其后代，**不用 :deep()** 泛染内嵌编辑弹窗。ordinary/frosted 由现 surface tokens 决定；不要给列表、徽标、页脚再叠 blur/阴影。

- 标题沿用 `--font-size-md/--font-weight-semibold`；正文/名称用 base 字体、`--line-height-base/--font-family-base/--text-primary`。create hint、loading/empty、徽标用 `--font-size-sm/--text-secondary`，去掉文字 opacity 淡化。notice 复用 CategoryEdit 的 warning/error-soft 底、status 侧线和 primary 正文，保出现条件和原文。
- option 保 native checkbox 的整行 label，min-height `--control-min-block-size`、透明 1px 边框、主题圆角、flex-wrap；checkbox/icon 不压缩，checkbox accent 用 `--color-primary`。name `min-width:0; white-space:normal; overflow-wrap:anywhere`，撤掉单行 ellipsis；徽标可换行/max-width:100%，长类型串可断行，不撑宽外壳。
- 用现 DOM 的 `.category-picker-option:has(> input:checked)` 复用 `--action-secondary-bg` 和 primary 边框，原生勾选仍可见。hover 仅 `:not(.disabled)`，用 `--action-secondary-hover`；selected:hover 保 primary 边框。checkbox focus-visible 用 2px primary outline/2px offset；不加状态 class、脚本或新交互。
- `.disabled` 去掉整行 opacity:0.55，改 opacity:1、secondary 字色、not-allowed；保真实 checkbox disabled/勾选，不给可点击 hover。reason 改 small/primary 正文，可配 status-warning 细侧线，去固定 `#b45309`、允许换行；原因不能一起淡化。
- create/取消/确定/close 直接复用 CategoryEdit 的 action-secondary/control 字体、padding、最小高度、圆角与 focus-visible；close 44×44。确定用 `--color-primary/hover/active` 和 `--action-primary-fg`，不固定白字。footer 按钮长文可换行，disabled 仍由原属性决定，复用原禁用表现。

## 冻结业务与嵌套边界

template75–84 的 CategoryEdit 确在父 overlay 内、非 Teleport，位于 Picker 内壳的兄弟位置。只裁切 Picker 内壳，保所有 z-index 数字/DOM 顺序，不移到 body、不改事件/焦点逻辑。保 single/batchAdd/batchRemove、remove 不受类型限制、徽标/原因、根级快捷创建及自动勾选、原子 apply/失败留选择、会话与晚到隔离、Escape/trap/还焦点、冲突重载、父级业务与兼容分类。

## fresh Terra 既有验收入口

工程停写及其他 writer 稳定后，main 串行安排以下完整 spec（APP/N `src/tests/`），不新增镜像 CSS 测试：

| spec | 保护目标 |
| --- | --- |
| `category-picker-dialog.spec.ts` | 预勾选/原子 diff、隐藏徽标、add 禁用与原因/remove 不受限、500 上限/跳过、失败重试、空 diff、重开/冲突、根级创建和四语言。 |
| `category-picker-session.spec.ts` | A/B/卸载/晚到隔离、pending 双击/失败重试；P05 使用真实嵌套 CategoryEdit，保完整树及 parentId:null。 |
| `round23-category-app-confirm-modal.spec.ts` | 编辑脏草稿确认、取消/Escape/还焦点与零写取消；不当 Picker 实机层级证明。 |
| `grv-category-menu.spec.ts` | 单资源/批量菜单到 Picker 的真实引用、空选拒绝；GRV 另一 writer 停写后再合并执行。 |

必要 types/APP renderer Build 交 Terra 用既有直接入口执行；不在半写全局源上跑、不 pretest/native rebuild、不重未变全量。

GUI 首验复走 owned 小说右键“管理所属分类”，B/dark/frosted、800×763/100%，保首现场；采 Picker 背景/文字/filter、modal/body/header/footer rect、body client/scrollHeight/scrollTop，实看白底消失、hint/reason/选中/禁用可读。长名称/长类型/多分类滚至末项再回顶，header/footer 可见且无横溢。ordinary 核 filter:none，其余主题/缩放按 main 既定关键矩阵补，不另建完整 12 状态设计稿。

实际验证既有 Tab/Space/Escape、取消不改归属、确认/重开值，以及内嵌新建取消保父选择/保存自动勾选、层级和焦点。仅 owned 合成数据；已有业务成功是基线，不是修后证明。**Picker 修后 computed、视觉、嵌套键盘、保存与缺项仍 NOT VERIFIED**。本合同无阻塞，交 receipt 后 stopWrites；errors 见同名前缀 `-errors.md`。