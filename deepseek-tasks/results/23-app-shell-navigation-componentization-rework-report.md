# 第23阶段｜导航组件化测试类型逃逸与样式作用域修复 返工报告

实施日期：2026-08-23
返工对应：ACCEPT-087（第23阶段｜App 壳层导航区域组件化与应用标识收敛 Codex 独立验收，**不通过**）的两个阻断
预期 HEAD：32ae06c1a12198fc04f1965fb7b2a90ff36ec0fc（实测一致，未回退）

> 状态：**已实施，等待 Codex 独立重新验收；不自行宣称通过。**
> 本返工只关闭 ACCEPT-087 的 P1/P2（新增测试类型逃逸 + 样式作用域泄漏），不修改任何生产组件职责、导航事件或视觉设计。

## 1. 结论

ACCEPT-087 判定第 23A-16 组件化批次不通过的两个客观阻断均已闭合：
- **P1**：新增测试 `src/tests/round23-app-shell-navigation-componentization.spec.ts` 第 619～620 行对 `saveManager` / `appearanceManager` 使用的两处 `as unknown as`（真实类型断言逃逸）已改为直接调用公开测试重置方法；无类型逃逸门禁已升级为 TypeScript AST 真实语法节点扫描，并覆盖测试文件自身。
- **P2**：`src/styles/layout/sidebar.scss` 从 App.vue scoped 迁移出的裸全局 `.version` 已收窄为 `.sidebar .version`（作用域收窄，视觉值原样），`.nav-footer .version` 语义保留。

## 2. 返工内容（唯一允许范围）

修改文件（白名单）：
- `green-resources-manager/src/tests/round23-app-shell-navigation-componentization.spec.ts`
- `green-resources-manager/src/styles/layout/sidebar.scss`
- `green-resources-manager/deepseek-tasks/results/23-app-shell-navigation-componentization-report.md`（撤回错误声明 + ACCEPT-087 记录）
- 本返工报告 `green-resources-manager/deepseek-tasks/results/23-app-shell-navigation-componentization-rework-report.md`
- `green-resources-manager/deepseek-tasks/CURRENT-STATE.md`

未修改：`src/App.vue`、`src/components/app-shell/AppSidebar.vue`、`AppBrandMark.vue`、`AppNavMenu.vue`、`AppUserSummaryCard.vue`、`types.ts`、其他既有测试、`GenericResourceView.vue`、`ResourceView.vue`、`HomeView.vue`、`useAppShell.ts`、批量导入协调器/业务流程、Electron main/preload/IPC、数据库/迁移/Repository、推荐引擎、`recommendation-performance.spec.ts`、timeout/Vitest 配置、package.json/lock、tsconfig/Vite 配置、主题资产、桌宠冻结区、`src/fun-ui`、MASTER-PLAN.md、Codex 验收报告。

## 3. P1 修复：类型逃逸 + 门禁自检范围

### 3.1 直接调用公开测试重置方法

`SaveManager.ts:1494` 公开 `__resetSettingsSaveStateForTest()`（返回 void）；`useAppearance.ts:409` 公开 `__resetForTest()`（返回 void）。两处原写法：
```ts
;(saveManager as unknown as { __resetSettingsSaveStateForTest?: () => void }).__resetSettingsSaveStateForTest?.()
;(appearanceManager as unknown as { __resetForTest?: () => void }).__resetForTest?.()
```
改为：
```ts
saveManager.__resetSettingsSaveStateForTest()
appearanceManager.__resetForTest()
```
未使用 `as any` / `unknown as X` / `as unknown as` / `@ts-ignore` / `@ts-nocheck` / 宽泛 Record / 虚假 interface / 动态字符串索引 / `Reflect.get` / 可选链绕类型。

### 3.2 门禁升级为 TypeScript AST 真实语法节点扫描

原“新增代码无类型逃逸”测试只扫描 `AppSidebar.vue` / `AppBrandMark.vue` / `AppNavMenu.vue` / `AppUserSummaryCard.vue` / `types.ts`，**没有扫描测试自身**，因此漏掉 619～620 行。返工后：
- 用项目已有 `typescript` 依赖：`import * as ts from 'typescript'`。
- `ts.createSourceFile()` 解析源码，遍历真实语法节点：
  - `ts.isAsExpression` 且 `node.type.kind === ts.SyntaxKind.AnyKeyword` → 报告 `as-any`；
  - `ts.isAsExpression` 且 `node.type.kind === ts.SyntaxKind.UnknownKeyword` → 报告 `as-unknown`（覆盖 `(x as unknown) as T` 的内层）；
  - 外层断言、其 `expression` 又是断言到 any/unknown → 报告 `as-unknown-as`；
  - 编译抑制指令 `@ts-ignore` / `@ts-nocheck` 用 `ts.getLeadingCommentRanges` / `ts.getTrailingCommentRanges` 只扫描**真实注释节点文本**。
- 新增扫描目标：`round23-app-shell-navigation-componentization.spec.ts`（测试自身）。
- 不禁止正常、明确的非 any 类型断言，如 `w.vm as ComponentPublicInstance & AppVm`（类型为交叉类型而非 AnyKeyword/UnknownKeyword）——不会被门禁标记。
- 字符串字面量、正则字面量、注释里的这些术语**不会**触发 AST 误报（AST 只看语法节点 / 只看注释范围），因此测试描述 / 检测正则 / 注释里的 `as any`、`as unknown as`、`@ts-ignore` 等不会自指误报。
- 新增自检断言：门禁必须识别 `(a as any)` 与 `(a as unknown as { __reset?: () => void }).__reset?.()`（即 ACCEPT-087 旧 619～620 形态），证明“修改前会失败、修改后通过”。

## 4. P2 修复：`.version` 样式作用域

`sidebar.scss` 原为（从 App.vue scoped 迁移，作用域泄漏）：
```scss
.version {
  font-size: 0.75rem;
  color: rgba(255, 255, 255, 0.9);
  margin: 0;
  opacity: 0.8;
  font-weight: 400;
}
```
改为（收窄到 `.sidebar`，放在 `.nav-footer` 之前）：
```scss
.sidebar .version {
  font-size: 0.75rem;
  color: rgba(255, 255, 255, 0.9);
  margin: 0;
  opacity: 0.8;
  font-weight: 400;
}
```
- 视觉值（font-size 0.75rem / color rgba(255,255,255,0.9) / margin 0 / opacity 0.8 / font-weight 400）原样保留。
- 规则置于 `.nav-footer .version`（0.7rem / opacity 0.4 / 居中 / padding 4px 0 0 0 / user-select none）之前，二者 specificity 同为 (0,2,0)，但 `.nav-footer .version` 源序在后，故 footer 版本由 `.nav-footer .version` 覆盖，不会被 `.sidebar .version` 覆盖成品牌样式；品牌区 header 版本由 `.sidebar .version` 命中。
- 未修改颜色/字号/margin/opacity/font-weight/导航布局/其他 sidebar 规则/主题语义。

新增样式门禁（spec 内）：断言 ①不存在裸顶层 `.version {`；②存在 `.sidebar .version {`；③`.nav-footer .version`（嵌套）保留；④App.vue 不重新加入 scoped `.version {`（双份维护已消除）。

## 5. 既有测试修改说明（无削弱）

本返工**未修改** `round22c3-app-shell`、`round5b-app-mark`、`round5b-visual-contract`、`round22c4-background-tasks`、`app-shell-integration` 等既有测试（上一轮已完成所有权断言转移，本轮不再改）。只修改了本批新增的 `round23-app-shell-navigation-componentization.spec.ts`（修复类型逃逸 + 门禁 + 新增 P2 样式门禁 + 自检），共 28 → 29 例（新增 1 例 `.version` 作用域门禁，未删任何既有用例）。

## 6. 验证（本轮真实命令输出）

| 命令 | exit | 真实结果 |
|---|---|---|
| 静态复扫 `rg -n "as unknown as|unknown as|as any|@ts-ignore|@ts-nocheck" src/tests/round23-...spec.ts src/components/app-shell` |（rg 未安装，无输出） | **rg 不可用**；改用等价 `Select-String` 同模式扫描：spec 文件命中 4 行，全部为**非真实类型断言**——①第 49 行 helper JSDoc 描述、②③第 75/76 行 AST 检测代码内的字符串、④第 204 行“App.vue 保留历史 as any”注释；`src/components/app-shell` 目录（4 组件 + types.ts）**0 命中**。真实 TypeScript 类型断言已清零（见 3.1）。 |
| `npx tsc --noEmit --pretty false` | 0 | 0 diagnostics。 |
| `npx vitest run src/tests/round23-app-shell-navigation-componentization.spec.ts` | 0 | Test Files 1 passed；Tests 29 passed。 |
| 定向（round22c3 / app-shell-integration / round5b-app-mark / round5b-visual-contract / nav-icon-integration / round3-navigation） | 0 | 6 files / 106 passed / 0 failed。 |
| `node scripts/check-ui-emoji.js` | 0 | [ui-emoji-gate] 通过：正式 UI 无 Emoji/符号图标。 |
| `npm run build` | 0 | ✓ 960 modules transformed；✓ built in 11.99s。 |
| `git diff --check` | 0 | stdout 无空白错误；仅标准 LF/CRLF autocrlf 警告。 |
| `npm run test:run -- --silent=passed-only`（全量） | 1 | 283 files / 5698 tests：**3 failed / 5691 passed / 4 skipped**。 |
| `npx vitest run src/tests/recommendation-performance.spec.ts`（隔离复跑） | 1 | 14 tests：**3 failed / 11 passed**。 |

### 全量失败明细（真实值，未伪造 0 failed）

全量 `npm run test:run -- --silent=passed-only`：**283 files / 5698 tests：5691 passed / 4 skipped / 3 failed**，exit 1。三个失败均为未经改动的 `recommendation-performance` 墙钟预算：
- PERF-02（5万<3000ms）：全量 3422.1ms → 超预算；
- PERF-03（10万<6000ms）：全量 7884.9ms → 超预算；
- PERF-12（分层 1万<1000 / 5万<3000 / 10万<6000）：全量 3479.05ms → 单项超预算。

隔离复跑 `recommendation-performance.spec.ts`：**3 failed / 11 passed**，exit 1。通过项：PERF-01 1万=582.1ms（<1000）、PERF-04 SQL=18（≤20）、PERF-05 恒定 18、PERF-06 零 N+1、PERF-07 1 次、PERF-08 并发 32、PERF-09 全量 5000、PERF-10 heartbeat=58、PERF-12 1万=590.0ms（<1000）、PERF-13 diff=158.9MB（≤200MB）、PERF-14 释放。失败项：PERF-02 5万=**3168.8ms**（<3000）、PERF-03 10万=**6808.6ms**（<6000）、PERF-12 5万=**3197.04ms**（<3000）。

本轮**未修改**推荐引擎、性能预算、timeout 或 Vitest 配置；这些墙钟预算波动与本机负载（DSH web 服务器 + 系统进程）相关，A/B/D 主题、推荐、首页等与本返工零相关（与 ACCEPT-082/085/086/087 既有判例一致）。

`node --check`：本批无新增或修改纯 `.js` 文件（仅 `.vue` + `.ts` spec + `.scss` + `.md`），因此 `node --check` 明确不适用。

## 7. Electron 抽样

本返工**不再运行 Electron**：返工只修测试类型逃逸与样式作用域、禁止修改生产组件与行为，且明确禁止为凑验证访问真实 SaveData；ACCEPT-087 也确认无需重复运行 Electron。

## 8. 数据库与安全基线（验收前后）

- 真实 `SaveData/database.db`：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`（前后一致）。
- 主 Backups：670 files / 65863680 bytes（不变）。
- `pet-data.json` 不存在；系统 Temp `grm-abi-probe-*-ud`=12（不变）、`grm-smoke-*`=0、`grm-cdp-*`=0。
- `origin.pushurl=DISABLED`；`push.default=nothing`；HEAD `32ae06c`（未回退）；未 commit/push/PR/修改 remote/reset/checkout/restore/clean/stash。
- `src/fun-ui` 既有脏子模块原样保留；桌宠冻结区零改动；无新增 tmp/bak/orig/rej/log/调试产物。

## 9. 声明

**本返工仅完成代码、样式与文档修改；未经任何独立验收；只等待 Codex 独立重新验收，不自行宣称通过。**
下一阶段仍登记为 **第23阶段｜App 壳层全局对话框宿主与启动遮罩组件化**（23A-17），未提前实施。DeepSeek 不处理 GitHub、commit、push 或 PR。