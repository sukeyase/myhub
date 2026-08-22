# 第 22 阶段 Round 22C2 Fix1 — 启动恢复收敛 + 23 行类型逃逸清除（实施报告）

实施日期：2026-08-16
任务编号：GRM-P22C2-Fix1
结论：**Round 22C2 Fix1 已实施，等待 Codex 验收**（关闭 ACCEPT-014 两项阻断，不自行宣称通过，不得进入 Round 22C3）。

---

## 1. 目标

关闭 ACCEPT-014 两项结构阻断：

- **P1**：启动 lastView 恢复收敛到 useNavigation 唯一生产入口，App.vue 不再保留第二份 `$router.push({name:lastView}).catch(...home)` 回退判断。
- **P2**：清除 `src/tests/round22c2-navigation.spec.ts` 全部 23 行新增类型逃逸（`as unknown as Router`、`Record<string, any>`、`window/saveManager/appearanceManager/w.vm as any`、`any` 参数、`1 as any`）。

---

## 2. P1 修复：启动恢复唯一所有权

### 2.1 实现

- `src/composables/useNavigation.ts` 新增 `restoreLastView(): Promise<string>`：内部 `loadLastView()`（读取/校验）→ `navigateTo(lastView)`（复用统一导航：目标 push、失败回退 home、吞掉回退自身拒绝/同步抛错），返回恢复页面 ID 供日志使用。
- `src/App.vue` mounted 改为薄调用：`const lastView = await this.navigation.restoreLastView()` 后保留既有日志。删除原 `this.$router.push({ name: lastView }).catch(() => this.$router.push({ name: 'home' }))` 与整段 try/catch（restoreLastView 内部已吞错，不再抛出）。
- 启动顺序不变：`reloadCustomPages()`（含 `updateDynamicRoutes`）完成、动态路由已更新后，才 `await this.navigation.restoreLastView()`。

### 2.2 唯一所有权复扫结果

- `src/App.vue`：`lastView` 仅剩 `this.navigation.restoreLastView()` 一行薄调用与日志；`navigateTo`/`navigateToCustomCategory` 为薄适配；`persistCurrentView` 由单一 route watcher 调用。无 `saveCurrentView`/`loadLastView` 方法定义，无 `{ name: lastView }`，无第二份 `$router.push(...).catch(...home)`。
- `src/composables/useNavigation.ts`：导航 + lastView 持久化/恢复（navigateTo/navigateToCustomCategory/saveCurrentView/loadLastView/restoreLastView/persistCurrentView）唯一实现；无 `watch(`/`$watch`（不拥有 watcher）。
- App.vue 仅一个 route watcher（另有一个 `_batchImportPhaseWatcherStop` 属批量导入 phase watcher，非导航域）。

---

## 3. P2 修复：23 行类型逃逸逐项处置

（原行号指 ACCEPT-014 所指的 round22c2-navigation.spec.ts 行号；全部已消除。）

| # | 原行 | 逃逸 | 处置 |
|---|---|---|---|
| 1 | 34 | `as unknown as Router`（makePushMock） | 在 useNavigation 定义 `NavigationRouter` 最小结构接口（仅 `push(to: RouteLocationRaw): Promise<unknown>`）；测试 `vi.fn<NavigationRouter['push']>()` 直接满足，不再断言为 Router |
| 2 | 53 | `as unknown as Router`（setupNav） | 同上：`router: NavigationRouter = opts.pushMock ? { push: opts.pushMock } : real`（real Router 结构满足该接口） |
| 3 | 170 | `Record<string, any>`（STUBS） | `Record<string, Component>`（vue 具体类型，值非 any） |
| 4 | 203 | `Record<string, any>`（electron api） | 定义具体 `ElectronApiMock` 接口（每个方法显式签名，opaque 载荷用 `unknown`） |
| 5 | 283 | `(window as any).electronAPI = api` | `Object.assign(window, { electronAPI: api })`（无断言，运行时写入 window） |
| 6 | 307 | `Record<string, any>`（store） | `AppTestSettings` 接口 + `SaveState { data, lastViewWrites }` |
| 7 | 309 | `(s: any)`（saveSettings mock） | `(settings: AppTestSettings)` 显式注解 |
| 8 | 310 | `as any`（loadUserProfile） | 移除 `as any`，`mockResolvedValue` 直接接受类型化字面量 |
| 9 | 313 | `(saveManager as any).__resetSettingsSaveStateForTest` | 直接 `saveManager.__resetSettingsSaveStateForTest()`（公开方法） |
| 10 | 314 | `(appearanceManager as any).__resetForTest` | 直接 `appearanceManager.__resetForTest()`（公开方法） |
| 11 | 315 | `1 as any`（setInterval） | 移除整行（autoBackup 禁用时 mounted 不调用 setInterval，无需 mock） |
| 12-18 | 335/362/377/381/389/392/397 | `(w.vm as any)` ×7 | 定义 `AppVm { pages, navigation, batchImportCoordinator }` 接口 + `BatchImportCoordinatorTestApi`；统一用 `w.vm as ComponentPublicInstance & AppVm`（单一交叉类型断言，非双重断言） |
| 19 | 340 | `saveManager: any`（lastViewWriteCount） | 改为 `lastViewWriteCount(state: SaveState, ...)`，用 `state.lastViewWrites` 数组统计 |
| 20 | 342 | `(c: any[])` | 不再检查 `mock.calls`，改用 `SaveState.lastViewWrites` 记录每次 lastView 写入 |
| 21 | 346 | `w: any`（navItemByText） | `w: VueWrapper` |
| 22 | 347 | `(el: any)` | `DOMWrapper<Element>`（`el.text()` 推断为 string） |
| 23 | 356 | `(window as any)`（delete） | `delete window.electronAPI`（electronAPI 为可选属性，可直接 delete） |

复扫结果：`useNavigation.ts` 与 `round22c2-navigation.spec.ts` 中 `any`/`as any`/`as unknown as X`/`@ts-ignore`/`@ts-nocheck`/`Record<string, any>` = **0**（useNavigation 注释中出现 "any" 字样仅为文档说明）；App.vue 的 `any`/`as any` 均为既有（非本轮新增，位于本轮未触碰的行）。

---

## 4. 实际修改文件

1. `src/composables/useNavigation.ts`：新增 `NavigationRouter` 最小接口（`NavigationDeps.router` 由 `Router` 改为 `NavigationRouter`）、`restoreLastView()` 生产入口、`pushHome`/`pushCategoryCenter` 回退内部 try/catch 吞同步抛错。
2. `src/App.vue`：mounted 启动恢复改薄调用 `this.navigation.restoreLastView()`，删除第二份 push/catch 回退与整段 try/catch。
3. `src/tests/round22c2-navigation.spec.ts`：清除 23 行类型逃逸；新增 9 例（restoreLastView 单元 5 + 启动恢复 App 集成 2 + 源码所有权门禁 1 + home 同步抛错 1），共 28 例。
4. `deepseek-tasks/CURRENT-STATE.md`（§1/§6/§7/§8，见 §8）。
5. `deepseek-tasks/results/22-round22c2-fix1-report.md`（本报告）。

未修改：GenericResourceView、useBatchImportCoordinator、router/index.ts、preload/IPC、数据库、主题/UI、其他页面、资源模型、StorageBinding、播放器、桌宠、package.json/tsconfig/vite.config.js。

---

## 5. 测试映射（新增/调整）

`round22c2-navigation.spec.ts`（28 例）：

| 要求 | 测试 |
|---|---|
| 合法静态页启动恢复进入该路由 + 统一 restore 入口 | `restoreLastView restores valid static page`（单元）+ `startup restore enters valid static lastView`（真实 App.vue） |
| 动态资源页恢复（真实生产 restore 入口） | `restoreLastView restores dynamic resource page`（真实 memory router + validViewIds 含 games） |
| 隐藏/不存在 lastView 进入 home | `restoreLastView hidden or nonexistent lastView enters home`（单元）+ `startup restore enters home for nonexistent lastView`（真实 App.vue） |
| 目标 push rejected 回退 home、home 再失败不产生未处理拒绝 | `restoreLastView target push rejects` / `...sync-throws and home push also fails` / `navigateTo home fallback sync-throws` |
| App 无第二份 lastView push/catch | `App source owns no second lastView push/catch fallback`（紧邻范围源码门禁） |
| 既有 template 点击/coordinator 回调/单一 watcher/卸载不写/folder window | 保留原 19 例（template click、coordinator、single watcher、unmount、folder window 排除、navigateTo/navigateToCustomCategory/loadLastView/persistCurrentView 等） |

既有 fix2/fix3 批量导入导航、焦点、ESC 不回归：由既有 `fix2-modal-focus`、`fix3-esc-handler-regression`、`round3-navigation`、`nav-icon-integration`、`search-query-route` 定向运行确认。

---

## 6. 命令汇总

1. **npx tsc --noEmit --pretty false**：exit 0 / 0 diagnostics。
2. **新导航测试**（round22c2-navigation）：**28 passed / 0 failed**。
3. **定向 6 文件**（round22c2-navigation + nav-icon-integration + round3-navigation + fix2-modal-focus + fix3-esc-handler-regression + search-query-route）：标准（maxWorkers=4）下 round3 冷缓存 GenericResourceView 编译超 5000ms 超时 1 例（单独复跑 42/42 通过，非回归）；**`--maxWorkers=2` 下 6 files / 132 passed / 0 failed**。
4. **npm run test:run 标准命令**（maxWorkers=4）：**257 files / 4859 passed / 4 skipped / 4 failed**；4 失败均为既有计时抖动（recommendation-performance PERF-02 3950ms/3000ms、PERF-03 8652ms/6000ms、PERF-12 3301ms/3000ms 计时抖动 + round2c-emoji-gate 子进程 `node scripts/check-ui-emoji.js` 争用超时），**非 Fix1 引入**；单独复跑 PERF 14/14、emoji 门禁 39/39、round3 42/42 均通过。
5. **npm run test:run -- --maxWorkers=2**：**257 files / 4861 passed / 4 skipped / 2 failed**（仅剩 PERF-03 6367ms/6000ms、PERF-12 6155ms/6000ms 计时抖动）。本机 CPU 无法在标准并行度下稳定满足 PERF 6000ms 硬预算（与 Round 22C1/22C2 一致的既有环境限制，Codex 验收机 0 failed）。
6. **npm run build**：exit 0（895 modules / 8.12s）。
7. **git diff --check**：exit 0。
8. **node --check**：本轮无 JS 修改（仅 .ts/.vue/.md），**不适用**。
9. **类型逃逸复扫**：useNavigation.ts / round22c2-navigation.spec.ts 的 `any`/`as any`/`as unknown as X`/`@ts-ignore`/`@ts-nocheck`/`Record<string, any>` = 0；App.vue 无本轮新增。
10. **唯一所有权复扫**：lastView 启动恢复/普通导航/失败回退业务判断仅 useNavigation 一份；App 仅薄调用。

---

## 7. 安全指纹

- HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）。
- origin.pushurl：DISABLED；push.default：nothing。
- database.db：SHA-256 `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` / 446464 bytes / UTC `2026-08-12T14:35:13.0684147Z`。
- pet-data.json：不存在。
- 测试全 mock/内存，未访问真实 SaveData；桌宠冻结区无改动；无 .tmp/.bak/.orig；未 commit/push/publish/PR/安装依赖/reset/checkout/restore/clean/stash/worktree。
- 本轮新增文件无 Emoji。

---

## 8. 结论与下一步边界

- ACCEPT-014 两项阻断已关闭：启动恢复收敛到 `useNavigation.restoreLastView` 唯一生产入口；23 行类型逃逸全部清除。
- 标准 `npm run test:run` 在本机仍存在既有 PERF 计时抖动（6000ms 硬预算）与偶发子进程/编译争用超时，均非 Fix1 回归；建议 Codex 在验收机按标准命令复核。
- **Round 22C2 Fix1 已实施，等待 Codex 验收；不得自行进入 Round 22C3。**

（报告结束。）