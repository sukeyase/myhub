# 第22阶段 Round 22C2 Codex 独立验收

- 日期：2026-08-16
- 验收编号：ACCEPT-014
- 结论：**不通过；不得进入 Round 22C3。下一轮仅做 Round 22C2 Fix1。**

## 1. 已确认通过的部分

- `useNavigation.ts` 已承接普通导航、分类导航、lastView 读取/校验/写入及 route watcher handler；App 模板和批量导入 coordinator 的导航回调确实通过薄适配调用该 composable。
- 动态资源页、隐藏页、folder window 排除、单一 watcher 和卸载行为的现有测试通过。
- 本轮未修改 GenericResourceView、批量导入 coordinator、IPC、数据库、主题或桌宠。

## 2. 阻断问题

### P1：启动 lastView 恢复仍在 App.vue 保留第二份导航回退规则

`src/App.vue:1463-1470` 调用 `navigation.loadLastView()` 后，仍直接执行 `$router.push({ name: lastView }).catch(() => $router.push({ name: 'home' }))`。而 `useNavigation.navigateTo()` 已实现另一份“目标导航失败时回退 home，并吞掉回退拒绝”。

因此“失败回退 home”存在两份业务实现，启动恢复也绕过 composable 的统一导航入口。报告声称“导航业务判断仅 useNavigation.ts 一份”与实际代码不符。本轮要求把“路由导航 + lastView 持久化/恢复”作为单一状态域提取，App 只能保留薄调用。

Fix1 应由 composable 提供完整启动恢复入口（例如 `restoreLastView`：读取、校验、导航、失败回退），或由 App 薄调用统一 `navigation.navigateTo(lastView)`；App 不得保留第二个 `$router.push(...).catch(...home)`。现有新增测试没有验证 App 启动恢复经过统一导航入口。

### P2：新增测试重新引入 23 行类型逃逸

`src/tests/round22c2-navigation.spec.ts` 新增了 23 行 `any` / `as any` / `as unknown as Router`，包括第 34、53 行双重 Router 断言、`Record<string, any>`、`window/saveManager/appearanceManager/w.vm as any`、any 参数和 `1 as any`。

第22阶段禁止为新代码和新测试引入类型逃逸；本轮提示词也明确禁止 `any`、`as any` 和 `unknown as X`。应使用最小 Router 接口、明确 App VM/fixture/API 类型及 typed mock，不能用双重断言绕过类型系统。

## 3. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试：6 files / 123 passed / 0 failed。
- 标准 `npm run test:run`：257 files / 4854 passed / 4 skipped / 0 failed，exit 0。
- `npm run build`：通过（Vite 5.4.21，5.38s；仅既有弃用警告）。
- `git diff --check`：exit 0。
- 本轮无新增/修改 JS，`node --check` 不适用。

自动化通过说明现有功能没有明显回归，但不能替代导航唯一所有权和新增类型逃逸两项结构门禁。

## 4. 安全与数据

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`；`push.default=nothing`。
- 真实 `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，完全不变。
- `SaveData/Settings/pet-data.json` 不存在；无 `.tmp`、`.bak`、`.orig` 产物。
- 测试隔离门禁通过；桌宠冻结区无本轮新增改动。

## 5. 下一轮完整要求

Round 22C2 Fix1 只关闭上述两项：把启动恢复导航收敛到 `useNavigation` 唯一生产入口，并清除新增导航测试全部 23 行类型逃逸。Fix1 通过前不得进入 Round 22C3。

完整可复制提示词见本次 Codex 验收回复；实施报告应写入 `deepseek-tasks/results/22-round22c2-fix1-report.md`。
