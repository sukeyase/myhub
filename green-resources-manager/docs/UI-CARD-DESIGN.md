# 资源卡片：安静、封面优先的资源库

调研日期：2026-10-13。首轮试点为 `MediaCard.vue` 的 `resourceLibraryPresentation` 模式，保留 Vue 3 / fun-ui、既有主题、资源操作和事件边界，不引入新的 UI 框架。

## 设计依据

- [Apple Collections](https://developer.apple.com/design/human-interface-guidelines/collections?changes=_2)：图片集合优先采用可预测的行或网格；文本密集内容适合列表。资源库应便于扫描，而不是使用不规则的仪表盘卡片布局。
- [Fluent 2 Cards](https://fluent2.microsoft.design/components/web/react/core/card/usage/)：卡片围绕单个对象组织内容，保持层级和交互一致，优先展示精简信息。这是设计参考，不是引入 Fluent React 的理由。
- [Material 3 Motion](https://m3.material.io/styles/motion)：当前 M3 Expressive 提供表达性与标准两种运动风格；工具型产品可采用更克制的标准风格。此项目选择短促状态反馈，避免大范围弹跳或封面缩放。
- [Apple Materials](https://developer.apple.com/design/human-interface-guidelines/materials)：Liquid Glass 用于导航和控件层，不适合铺满内容层。此项目保留主题语义色与轻量层次，不在每张资源卡上增加玻璃效果。

以上是官方指南。具体圆角、封面处理与密度取舍是本项目的设计选择，不代表对“最流行样式”的统计结论。

## 推荐方向与备选

默认采用安静的封面库：中性底色、完整封面、清晰标题、少量真实元信息、可辨认的焦点和选择态。

- 沉浸式大封面适合精选内容浏览，但降低管理密度
- 紧凑列表适合检索和批量整理；项目已经提供列表、缩放和全局密度设置，不另建重复机制
- A/B/D 与深色主题继续由现有变量控制；卡片级令牌只改变试点范围

## 首轮实现

- 混合资源封面使用 contain，避免裁掉书名、专辑封面和纵向插画
- 主资源卡标题最多两行；完整名称保留在辅助名称和 title 中
- 选择态不改变卡片边框宽度；评分保留为内侧细色条，避免选中时尺寸跳动
- 详情选择、多选与键盘焦点分别表达；多选保留真实复选框
- 资源卡获得 Enter / Space 入口；嵌套动作和标签不触发卡片主动作
- 无 hover 的设备仍能看到主动作；减少动画和强制颜色模式保留相应处理
- 支持性文字从既有主题语义色推导；内置浅色、深色、A/B/D 配色进行对比度回归检查

## 验收边界

自动化覆盖：原有卡片表现与行为测试，以及新增键盘、复选框、事件隔离、令牌和配色对比度检查。实际组件预览使用合成资源和合成封面，不代表真实用户资源或 Electron 实机截图。

视觉验收仍需在可访问的运行环境完成：窄/宽窗口、200% 缩放、长标题、横向/方形/纵向封面、图片失败、hover、键盘焦点、多选、减少动画，以及大集合滚动。组件测试与打包成功不能替代这些检查。

可访问性参考：[文本对比度](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)、[非文本对比度](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)、[目标尺寸](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum)。普通文字目标至少 4.5:1；必要控件/状态图形至少 3:1；指针目标满足 24×24 CSS px 或相应间距例外。
