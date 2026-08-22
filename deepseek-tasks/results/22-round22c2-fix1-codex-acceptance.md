# 第22阶段 Round 22C2 Fix1 Codex 独立验收

- 日期：2026-08-17
- 验收编号：ACCEPT-015
- 结论：**通过；ACCEPT-014 两项阻断已关闭，Round 22C2 完成。下一轮进入 Round 22C3，且只提取 App 左侧导航栏布局状态域。**

## 1. 独立代码审查

- `src/App.vue` 的启动恢复已变为 `await this.navigation.restoreLastView()` 薄调用；动态页面配置仍先由 `reloadCustomPages()` 完成，之后才恢复 lastView。
- lastView 读取、合法/隐藏页面校验、目标导航、失败回退 home 和回退拒绝吞并均只在 `src/composables/useNavigation.ts` 实现；App 不再保留 `{ name: lastView }` 或第二份 push/catch 回退。
- `round22c2-navigation.spec.ts` 原有 23 行 `any` / `as any` / `as unknown as Router` / `Record<string, any>` 等类型逃逸已全部清除；复扫 `useNavigation.ts` 仅在说明注释中出现禁用词，代码无命中。
- 新测试真实挂载 App 并覆盖合法 lastView、无效 lastView、统一恢复入口、单一 watcher 与卸载行为；单元测试覆盖目标 push 拒绝/同步抛错以及 home 回退自身失败，不存在只依赖实施报告的判断。
- 本轮范围没有修改 GenericResourceView、批量导入 coordinator、IPC、数据库、主题/UI 或桌宠。当前工作树含大量历史未提交修改，均保持原状。

## 2. 独立验证

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向测试（6 文件）：132 passed / 0 failed。
- 标准 `npm run test:run`：257 files / 4863 passed / 4 skipped / 0 failed，exit 0；未使用降低并发或容错参数。
- `npm run build`：通过，Vite 5.4.21，895 modules，5.49s；仅既有 Sass/Vite 警告。
- `git diff --check`：exit 0。
- 本轮范围仅 `.ts` / `.vue` / `.md`，无新增或修改 JS，`node --check` 不适用。

## 3. 安全与隔离

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin.pushurl=DISABLED`；`push.default=nothing`。
- `SaveData/database.db`：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`，446464 bytes，UTC mtime `2026-08-12T14:35:13.0684147Z`，与基线完全一致。
- `SaveData/Settings/pet-data.json` 不存在；未发现 `.tmp` / `.bak` / `.orig` 产物。
- 全量测试中的数据隔离门禁通过；没有证据表明测试访问或修改真实 SaveData。
- 未 commit、push、publish、创建 PR、安装依赖、reset、checkout、restore、clean、stash 或创建额外 worktree。

## 4. 下一轮边界

Round 22C3 只提取 App 左侧导航栏的可见性、宽度、拖拽状态、派生 style 与监听器生命周期到 `useAppShell`。不得同时处理后台任务、导航/lastView、批量导入、GenericResourceView、右侧详情栏、主题/UI 或桌宠；不得改变现有布局和交互。
