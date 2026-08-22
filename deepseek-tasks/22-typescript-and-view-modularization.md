# 第 22 阶段：TypeScript 历史债务清零与大视图模块化

## 前置

第 21 阶段全部 Round 通过验收。此前每阶段均不得新增 TypeScript 诊断。开始前重新固化真实诊断，不能只照抄“35 条”。

## 目标

在第 21 阶段 UI/主题收口后、进入通用资源包与远程开发前，把当前历史 TypeScript 错误清零，并拆分过大的核心视图，建立可靠的静态类型基线。本阶段原则上不改变产品行为。

## 必须实现

- 固化阶段开始时的 `tsc --noEmit --pretty false` 完整诊断清单，逐项做根因修复，禁止用大范围 `any`、`@ts-ignore`、关闭 strict 或排除源文件掩盖错误。
- 补齐缺失模块声明、ResourceField 泛型、NotificationService、媒体类型、preload/global 类型和 Vue 组件类型问题。
- 对 `GenericResourceView.vue` 及其他明显超大文件按现有功能边界拆为 composable、服务和小组件；保持公开 props/events/路由行为，为第 23 阶段通用资源包留出稳定扩展点。
- 拆分必须保留第 21 阶段已验收的 AppPageHeader、AdaptiveWorkspaceShell、页面内 FilterSidebar、LibraryPageFrame、主题资产和视频打开守卫；不得退回 App.vue 全局双页头/双筛选栏。
- 去除重复的页面/搜索/分类逻辑，但不得借机改动数据格式或 UI 设计。
- 为关键拆分建立契约测试，验证监听器清理、异步取消和状态所有权。
- 不实施资源包、模拟器、远程、删除或新 UI；不得用“顺便重构”改变已验收行为。

## 完成标准

- `npx tsc --noEmit --pretty false` 退出码 0。
- 全量测试与构建通过；功能快照/行为测试证明无回归。
- 新增 lint/类型规则只能在无新依赖或经过设计批准时进行，不修改规则来隐藏问题。
- 设计报告：`results/22-design-report.md`；完成报告：`results/22-result.md`。
