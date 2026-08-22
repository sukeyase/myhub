# 第23阶段｜首页工作区测试 electronAPI 类型逃逸修复（实施报告）

- 日期：2026-08-20
- 状态：**已实施，等待 Codex 重新验收；验收通过前不得开始 H2。**
- 触发：ACCEPT-043 重新验收唯一阻断——H1 新增 `src/tests/home-workspace-shell.spec.ts` 存在两处 `(window as any).electronAPI`，与该文件第17行及 `results/23-home-workspace-shell-report.md` 的“新代码无 any / as any”声明矛盾。

## 1. 声明修正（如实记录）

- H1 实施报告（`results/23-home-workspace-shell-report.md` §2 末句）曾声明“新代码无 any / as any / unknown as X / @ts-ignore / @ts-nocheck / 宽泛索引签名逃逸”，该声明与实际源码不符：`home-workspace-shell.spec.ts:41` 与 `:54` 确有两处 `(window as any).electronAPI` 类型逃逸。此错误声明现由本报告与 CURRENT-STATE.md 修正。
- 本报告如实列出修复前后的代码形式（见 §2），并新增源码门禁测试持续验证该声明（见 §3）。

## 2. 修复内容（仅测试文件，生产代码零修改）

严格白名单：`green-resources-manager/src/tests/home-workspace-shell.spec.ts`、`deepseek-tasks/CURRENT-STATE.md`、本报告。HomeView.vue / HomeWorkspaceShell.vue / i18n / App.vue / GenericResourceView.vue / preload / tsconfig / vite / 依赖均未修改。

### 2.1 清理处（原第41行 afterEach）

修复前：

```ts
afterEach(() => {
  setLanguage(originalLanguage)
  delete (window as any).electronAPI
})
```

修复后：

```ts
afterEach(() => {
  setLanguage(originalLanguage)
  // electronAPI 经 vi.stubGlobal 注入，统一由 unstubAllGlobals 恢复原状（原值不存在则删除）
  vi.unstubAllGlobals()
})
```

### 2.2 注入处（原第54行 installElectronApi）

修复前：

```ts
;(window as any).electronAPI = api
return api
```

修复后：

```ts
vi.stubGlobal('electronAPI', api)
return api
```

说明：`vi.stubGlobal('electronAPI', api)` 在 happy-dom 环境中定义 `globalThis.electronAPI`（`globalThis === window`），生产代码经 `window.electronAPI` 读取的行为完全不变；`vi.unstubAllGlobals()` 恢复原状——原值不存在则删除，语义与原 `delete window.electronAPI` 一致（Vitest 4 实现：首次 stub 保存 `Object.getOwnPropertyDescriptor(globalThis, name)`，恢复时无原值则 `Reflect.deleteProperty`）。

### 2.3 文件头部声明注释

原第17行声明保留（修复后与事实一致），并补充一行说明该声明由门禁测试持续验证。

## 3. 新增类型逃逸门禁测试（第11例，原10例零删除零弱化）

新增 `describe('H1 新增测试代码类型逃逸门禁')`，1 例 `it`：动态拼接六类禁用模式（`any[]` / `: any` / `as any` / `unknown as` / `@ts-ignore` / `@ts-nocheck`），读取本文件自身源码，只扫描首个 `import {` 之后的代码区段（头部注释中的声明性措辞不参与自扫描），断言零命中。沿用 PLAN-029 / SK-G1 判例（禁用短语不以字面量出现在源码中，避免自扫描误判）。原 10 例（外壳 4 例 + HomeView 集成 5 例 + i18n 1 例）全部保留，断言未删除、未跳过、未弱化。

## 4. 验证结果（真实命令输出）

| 验证项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | npx.cmd tsc --noEmit --pretty false | exit 0 / 0 diagnostics |
| H1 定向测试 | npx.cmd vitest run src/tests/home-workspace-shell.spec.ts | 1 file / **11 passed / 0 failed**（原10例 + 新增门禁1例） |
| 合并定向回归 | npx.cmd vitest run（22C1～C9、资源富集生命周期、分页/通知、安全键契约、App 监听、H1 共16 files） | **16 files / 339 passed / 0 failed**（较 ACCEPT-043 的 338 多 1 = 新增门禁例） |
| 标准全量 | npm.cmd run test:run | 267 files / **5133 passed / 4 skipped / 1 failed**（唯一失败为 recommendation-performance PERF-12 6247ms vs 6000ms 计时抖动；低负载隔离复跑 **14/14 passed**，PERF-12 5550.5ms < 6000ms，沿用 PERF-03 判例；本轮未触碰推荐引擎任何代码） |
| 构建 | npm.cmd run build | exit 0（7.20s，HomeView 独立 chunk 构建成功；仅既有 Sass/npm 弃用警告） |
| diff 检查 | git diff --check | exit 0（仅既有 LF/CRLF 提示） |
| preload 语法 | node --check electron/preload.js / public/preload.js | 均 exit 0 |

## 5. 安全指纹（全部不变）

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（无新提交）；origin.pushurl=DISABLED；push.default=nothing。
- 真实 database.db：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`。
- 应用根 Backups：670 files / 65863680 bytes / 最新 `backup-v4-to-v7-2026-08-17T20-23-15.db`（UTC `2026-08-17T12:23:15.1894422Z`）。
- pet-data.json：不存在。
- 桌宠冻结区：45 个 pet 相关源文件 max mtime `2026-08-14T16:16:11.176Z`，零改动。
- 无本轮新增 tmp/bak/orig/rej。

## 6. 范围与下一任务

- 本轮仅修改 H1 新增测试与文档：生产代码（HomeView.vue / HomeWorkspaceShell.vue / i18n / App.vue / GenericResourceView.vue / preload / 数据库 / 主题 / 桌宠冻结区）零修改；未 commit / push / publish / PR / reset / checkout / restore / clean / stash / npm install / npm ci。
- 下一任务：**等待 Codex 重新验收（ACCEPT-043 复验）**；通过前不得开始 H2「第23阶段｜首页中央内容区重建（标题/搜索/类型胶囊）」；任何时刻不得同批重构 App.vue 与 GenericResourceView.vue。
- 详细证据：本报告。
