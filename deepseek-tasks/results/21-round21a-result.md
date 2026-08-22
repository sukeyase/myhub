# Round 21A 结果报告 — 真实 Electron 启动链检查与修复

日期：2026-08-12
基线 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
项目：`green-resources-manager`（私人项目，未上传 GitHub，无 commit/push）

## 一、最终结论

**通过。** 真实 Electron 启动链已修复并验证：

- 一键开发启动命令可用（`npm run electron-dev` / `node scripts/electron-dev.cjs`）。
- Electron 真实窗口 + 生产构建页面 + preload 注入 + 正常退出，在临时数据目录中全部通过。
- 建立了验证式原生模块构建（`ensure-electron-native`），杜绝"静默产出错误 ABI"。
- 建立了真实 Electron smoke test（`npm run electron:smoke`），浏览器预览不计为通过。
- 全量测试 4544 passed / 0 failed；Build 通过；`tsc --noEmit` 仍为 35 条历史诊断且 Round 21A 新增文件无新增诊断。

## 二、启动失败的真实根因

复现时的真实错误（`electron .` 直接运行）：

```
electron/main.js:2 → require('electron-updater') → ElectronAppAdapter.js:14
TypeError: Cannot read properties of undefined (reading 'getVersion')
```

根因链：

1. **环境变量 `ELECTRON_RUN_AS_NODE=1`**（本机环境残留）。electron.exe 检测到该变量后以纯 Node 运行：`require('electron')` 解析到 npm 包 `index.js` 返回的**路径字符串**，`app` 等 API 全部为 undefined，electron-updater 的惰性 getter `app.getVersion()` 在模块加载期即崩溃。这是当前启动失败的**直接原因**。
2. **旧 `electron-dev` 脚本**（`concurrently "npm run dev" "wait-on … && electron ."`）：不会清除 `ELECTRON_RUN_AS_NODE`，无进程清理，无临时数据隔离，开发服务器未就绪时无超时失败。
3. **better-sqlite3 ABI 翻转静默失败**：`npm run test:run` 的 `pretest:run` 把 better-sqlite3 重建成 Node ABI（NODE_MODULE_VERSION 137），而 Electron 29 需要 121。`electron-rebuild` 走 prebuild-install 联网下载 Electron 预编译二进制，**缓存缺失且网络受限时静默回退到 node-gyp 用系统 Node 头编译**，产出 137 产物，Electron 启动时数据库迁移失败、应用直接退出。
4. **`electron/services/auto-updater.js` 预先存在的 bug**：`const { secureHandle } = require('../utils/ipc-gate')` 被误放在 `initAutoUpdater` 函数内部，`registerIpcHandlers` 顶层函数调用 `secureHandle` 时 `ReferenceError`，启动即崩溃（smoke 首次运行捕获）。
5. **main-window.js 两处预先存在缺陷**（仅在窗口真正关闭/退出时暴露）：
   - `closed` 事件里访问已销毁的 `mainWindow.webContents` → `Object has been destroyed`。
   - 最小化到托盘在 `close` 事件中 `preventDefault()`，导致 `app.quit()` 被中止、应用无法退出。

## 三、修改文件清单

### 修改（M）
| 文件 | 改动 |
|---|---|
| `electron/main.js` | 新增 `GRM_FORCE_PRODUCTION=1` 覆盖 `isDev`；数据目录/主题根改经 `data-root` 解析；接入 smoke-hooks（安装未捕获异常处理器、发出 app-ready/db-ready 标记）；破坏性路径守卫 dataDirectory 指向 data-root。 |
| `electron/window/main-window.js` | 接入 smoke 标记（window-created / page-loaded / page-load-failed / renderer-gone / renderer-console-error）；page-loaded 后冒烟模式延迟正常退出；冒烟模式不拦截窗口 close（否则 `app.quit()` 被托盘逻辑中止）；`closed` 事件改为用创建时捕获的 `webContents.id` 注销可信身份，不再访问已销毁对象。 |
| `electron/database/sqlite.js` | `getSaveDataDirectory()` 顶部优先 `GRM_TEMP_DATA_ROOT` 覆盖（返回 `<root>/SaveData`，不读取真实设置文件）；冒烟模式缺少临时根时 fail-closed 抛错。 |
| `electron/database/resource-activity.js`（未跟踪新文件） | `getDatabasePath()` 优先 `GRM_TEMP_DATA_ROOT`；冒烟模式缺临时根 fail-closed；导出 `getDatabasePath` 供测试。 |
| `electron/ipc/system-handlers.js` | 内部 `getSaveDataDirectory()` 顶部加 `GRM_TEMP_DATA_ROOT` 覆盖。 |
| `electron/ipc/settings-handlers.js` | `get-save-data-directory` IPC 与存档复制路径改经 `data-root.getSaveDataDir()`。 |
| `electron/services/auto-updater.js` | 把 `secureHandle` 导入移到模块顶层（修复启动 ReferenceError）。 |
| `package.json` | `electron-dev` 改为 `node scripts/electron-dev.cjs`；`preelectron-dev` 改为 `node scripts/ensure-electron-native.cjs`；新增 `electron:prod`、`electron:smoke`。不改依赖、不改 lockfile。 |
| `src/tests/theme-package-ipc-contract.spec.ts` | 断言更新为 data-root 接线（主题根仍指向 SaveData/Themes）。 |

### 新增（??）
| 文件 | 用途 |
|---|---|
| `electron/utils/data-root.js` | 临时数据根解析：`GRM_TEMP_DATA_ROOT` / `GRM_SMOKE_TEST` fail-closed / `getSaveDataDir`。 |
| `electron/smoke/smoke-hooks.js` | 冒烟测试标记输出（`[GRM-SMOKE]<json>`）、未捕获异常处理器（含堆栈）。 |
| `scripts/electron-dev.cjs` | 一键启动器：`--dev/--prod/--temp-data/--smoke/--timeout`；自动起 Vite 并等待就绪；清除 `ELECTRON_RUN_AS_NODE`；子进程清理；信号清理；fail-closed。 |
| `scripts/electron-smoke.cjs` | 真实 Electron smoke test（见第七节）。 |
| `scripts/ensure-electron-native.cjs` | 验证式原生模块构建：prebuild-install(electron) → 真实 Electron ABI 探针 → 回退 electron-rebuild → 再探针 → 失败响亮报错。 |
| `scripts/lib/electron-resolve.cjs` | 读取 `node_modules/electron/path.txt`，可靠去除 CR/LF、校验存在，空/缺失/目标缺失给出明确错误；支持 `GRM_ELECTRON_BIN` 测试覆盖。 |
| `scripts/lib/wait-for-server.cjs` | HTTP 轮询等待开发服务器就绪，超时抛 `SERVER_TIMEOUT`。 |
| `src/tests/electron-path-txt.spec.ts` | path.txt 六种形态定向测试。 |
| `src/tests/electron-wait-server.spec.ts` | 开发服务就绪/超时测试。 |
| `src/tests/electron-launcher.spec.ts` | 启动器集成测试（真实 CLI + 伪二进制）。 |
| `src/tests/data-root-isolation.spec.ts` | 临时数据隔离测试。 |

## 四、关键修复点说明

- **path.txt 规范化**：`readPathTxt()` 用 `replace(/[\r\n]+/g, '').trim()` 去除 CR/LF（兼容 LF、CRLF、无换行），并校验 `dist/<name>` 存在；空内容/文件缺失/目标缺失均抛明确错误。不写死本机绝对路径。
- **ELECTRON_RUN_AS_NODE**：`electron-dev.cjs` 的 `buildElectronEnv` 与 `ensure-electron-native.cjs` 的 `run()` 均显式 `delete env.ELECTRON_RUN_AS_NODE`（注意 spread 不会移除已删除键，须在合并后删除）。
- **临时数据隔离**：`GRM_TEMP_DATA_ROOT=<root>` 时所有数据库/活动/设置/存档路径重定向到 `<root>/SaveData`；`GRM_SMOKE_TEST=1` 缺少临时根时 `getSaveDataDirectory()`/`getDatabasePath()` 抛错（fail-closed），绝不回退真实 SaveData。
- **一键启动**：`npm run electron-dev`（`preelectron-dev` 先验证式构建原生模块）→ 自动起 Vite → 等 `http://localhost:5173` 就绪（可 `--timeout`）→ 启动 Electron。任一步失败返回非零；结束时清理全部子进程。
- **验证式原生构建**：修复 electron-rebuild 静默产出错误 ABI 的问题——构建后用真实 Electron 打开 `:memory:` 验证，失败自动回退，仍失败则非零退出并给出指引。

## 五、新增与修改测试清单

新增 4 个测试文件（23 用例）+ 更新 1 个既有测试：

| 测试 | 覆盖需求点 |
|---|---|
| `electron-path-txt.spec.ts`（7） | path.txt LF / CRLF / 无换行 / 空内容 / 目标不存在 / path.txt 缺失 / 路径含空格 |
| `electron-wait-server.spec.ts`（3） | 开发服务成功就绪 / 开发服务超时 / probe 失败不抛错 |
| `electron-launcher.spec.ts`（7） | 开发服务就绪后启动 Electron / 超时非零退出且清理 Vite / Electron 启动失败清理 / 临时数据目录正确传入且清除 RUN_AS_NODE / 冒烟缺临时根 fail-closed(exit 2) / 生产缺构建产物报错 / 收到退出信号后全部清理 |
| `data-root-isolation.spec.ts`（6） | 临时数据根正确传入 / 冒烟缺临时根抛错 / 默认路径不变 / sqlite 覆盖不读真实设置 / activity 指向临时库 / sqlite 冒烟 fail-closed |
| `theme-package-ipc-contract.spec.ts`（更新） | main.js 主题根经 data-root 接线 |

以上均调用**真实函数/真实脚本/真实子进程**，非字符串搜索伪测试。定向合计 50 用例通过。

## 六、所有验证命令、测试数量和退出码

| 命令 | 结果 | 退出码 |
|---|---|---|
| `npx vitest run`（4 新 + 1 更新文件） | 5 files / 50 passed | 0 |
| `npm run test:run`（全量，含 rebuild:node） | 221 files / **4544 passed + 4 skipped / 0 failed** | 0 |
| `npm run build` | `✓ built in 5.54s` | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史诊断**（`src/composables/...`、`src/utils/NotificationService.ts` 等；Round 21A 新增/修改文件 0 诊断） | 0* |
| `node --check`（全部 Round 21A 文件） | 全部通过 | 0 |
| `git diff --check` | 无空白错误 | 0 |
| `npm run electron:smoke`（真实 Electron smoke test） | **PASS** | 0 |
| `node scripts/electron-dev.cjs --dev --smoke --temp-data …` | **真实 dev 启动 PASS**（Vite 453ms 就绪 → Electron → preload → 退出） | 0 |

\* tsc 有历史错误（基线 35 条，未归零属第 22 阶段范围），命令本身无新增诊断。

## 七、Electron smoke test 真实结果

命令 `npm run electron:smoke`，生产模式加载 `dist/index.html`，临时数据根：

```
[GRM-SMOKE] app-ready     electron=29.4.6 node=20.9.0
[GRM-SMOKE] db-ready      fromVersion=0 toVersion=7   ← 临时库迁移成功
[GRM-SMOKE] window-created id=1
当前环境: 生产环境 / 正在加载文件: ...\dist\index.html
[GRM-SMOKE] page-loaded   preloadPresent=true, apiKeys=235
[smoke] preload API 已注入，共 235 个键
所有全局快捷键已注销 / 系统托盘已销毁 / ✅ HTTP API 服务器已关闭
[electron-dev] Electron 已退出（code=0），已清理子进程
[smoke] PASS — 真实 Electron 窗口 + 页面加载 + preload + 正常退出 + 临时数据隔离
```

- 渲染进程成功执行并写入临时库（日志含 `设置数据保存成功` / `用户数据保存成功`，均指向临时根），页面真实渲染，非浏览器替代。
- 无 `main-error` / `page-load-failed` / `renderer-gone`，渲染进程 `console.error` 计数为 0。
- 应用通过 `app.quit()` 正常退出，`will-quit` 清理（快捷键/托盘/HTTP 服务）全部执行。
- 超时 60s 内完成；测试结束清理临时目录。

## 八、临时数据隔离证据

- smoke 与 dev 启动全程日志显示：`[SQLite] 使用临时数据根（真实 SaveData 不受影响）: <os-tmp>\grm-smoke-*` 或 `[data-root] 使用临时数据根: <os-tmp>\grm-realdev-*`。
- DB 迁移（v0→v7）、设置/用户写入全部发生在临时根。
- 测试结束临时目录被 `fs.rmSync(recursive)` 清理。
- 冒烟模式未提供临时根时，启动器/数据库层均 fail-closed（exit 2 / 抛错），不会回退真实数据。

## 九、真实 SaveData 未变化的前后证据

`SaveData/database.db`（最终状态，与 smoke 前记录一致）：

- 大小：`446464`（字节，未变）
- SHA-256：`93244a70148de96fcceaab028dab38b28af46f8f340d818d4f40e7cf9b5ca63d`（未变）
- 修改时间：`mtimeMs=1786545313068.4148`（未变）

smoke 脚本自身也在每次运行前后记录并断言该文件哈希/大小/时间不变，3 次运行均通过。

## 十、Git 安全配置与 HEAD 复核

- `git rev-parse HEAD` → `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓（未变）
- `git config --get remote.origin.pushurl` → `DISABLED` ✓
- `git config --get push.default` → `nothing` ✓
- `git log --oneline -3` → 仍为 `4643cb0 更新qq链接`，无新增 commit ✓
- 未执行任何 reset/checkout/restore/stash/clean；未触碰工作树既有未提交修改 ✓
- 未安装/升级依赖；`package.json` 仅改脚本；`package-lock.json` 无新增改动（diff 为会话前既有的 0.7.3→0.7.5 版本号）✓
- `node_modules`：唯一变化是 better-sqlite3 按既有工作流在 Node/Electron ABI 间重建（等价于原 `preelectron-dev` 的 electron-rebuild），非依赖变更；测试后当前为 Node ABI（Electron 启动时由 `ensure-electron-native` 自动翻回并验证）✓
- 无残留 Electron / Vite / Node 子进程（`tasklist` 与 `netstat` 5173/8080 均无）✓

## 十一、未完成事项

- `tsc --noEmit` 35 条历史诊断未清理（属第 22 阶段）。
- 未实施 Round 21B / 21C 任何功能。

## 十二、留给 Round 21B 与 Round 21C 的问题

### Round 21B（生产安全阻塞项）
1. 生产导航白名单仍按 `basename === 'index.html'` 放行任意 `file:` 路径（`main-window.js` will-navigate），需改为精确白名单。
2. `webSecurity: false`（`main-window.js`）待恢复，外部链接/新窗口策略待补全。
3. 原始标签页 IPC（`tab-*`）与 `tab-manager.js` 需按新路线图隔离/限制。
4. 删除守卫 `dataDirectory` 语义与"不得把整个 SaveData/系统临时目录当删除根目录"的安全加固。
5. 开发环境视频文件页被错误拒绝的问题。
6. D 主题角色/背景视觉层级问题。
7. `settings-handlers.js` 的 `copySaveDataToNewDirectory` 已接入 data-root，但 `set-save-data-directory` 交互语义需在 21B 复核。

### Round 21C（核心功能真实回归，在 Electron + 临时库 + 临时资源目录中验证）
1. 批量导入全流程（入口/分类/扫描/预览/确认/取消/错误恢复）。
2. 收藏加载失败后的"重试"真实再次请求。
3. 新建页面提交/校验/关闭并立即出现在导航。
4. 分类中心加载/创建/编辑/排序/隐藏/恢复默认。
5. 自定义分类"进入资源/查看资源"动作。
6. 搜索、Tag 追加筛选、收藏、文件夹树、打开/播放/阅读/外部打开、移动硬盘守卫。

## 十三、声明

- 本报告所有"通过/PASS"均有真实命令输出与退出码为证，未虚报任何未运行的验证。
- Round 21A 在范围内完成；未启动 Round 21B/21C。
