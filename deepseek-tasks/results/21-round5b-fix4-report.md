# Round 5B-Fix 4 结果报告 — 视频/宠物窗口、GRV 模板状态、发布包旧 IPC 源码

日期：2026-08-13
基线 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
项目：`green-resources-manager`（私人项目，未 commit/push/publish/PR，未上传 GitHub）

## 一、最终结论

**通过。** Codex 审计发现的四类阻断问题均已修复真实实现（非只改断言）：

1. **视频窗口**：统一 file URL → Windows 绝对路径归一化后精确比较（修复 Fix 3 引入的 URL/路径格式不匹配导致视频页永远无法加载）；生命周期创建后捕获 trustedContents 原始引用 + 幂等 cleanup；图标路径开发/生产分别解析并安全降级。
2. **宠物窗口**：恢复 `webSecurity:true`（nodeIntegration:false / contextIsolation:true）；will-navigate 改为精确宠物页面路径授权；生命周期捕获引用 + 幂等 cleanup。
3. **GenericResourceView**：`isFolderWindow` 正确暴露到模板（消除 Vue 警告）；移除 `toRefs(普通对象)` 警告；移除 `_filterComposable` / `_handleContextMenuClickOriginal` 保留前缀；清理 49 处高频调试日志。
4. **发布包**：删除 `public/js/`（22 个旧主进程源码副本，含 7 个原始 ipcMain handler）与 `public/electron.js`（旧主进程入口）；Build 后 `dist/js` 不存在、dist 无 ipcMain 源码、无 Sponsor/Workshop/Scraper。

验证：全量测试 **227 files / 4601 passed / 4 skipped / 0 failed**；Build 通过；tsc 仍 35 条历史错误（本轮 0 新增）；`database.db` 指纹与基线完全一致。

## 二、修改文件清单

| 类别 | 文件 | 改动 |
|---|---|---|
| 视频窗口 | `electron/window/video-window.js` | 精确导航授权（`isAllowedVideoNavigation`）、生命周期 cleanup（捕获 trustedContents + 幂等）、图标路径解析（`resolveVideoIconPath`）、导出纯函数供测试。 |
| 共享工具 | `electron/utils/validate-sender-frame.js` | 新增 `normalizeFileUrlToWindowsPath`（统一 file URL → Windows 绝对路径），供视频/宠物窗口授权复用。 |
| 宠物窗口 | `electron/window/pet-window.js` | `webSecurity:true`；`isAllowedPetNavigation` 精确导航（dev http / prod file 精确路径）；生命周期捕获引用 + 幂等 cleanup；导出 `isAllowedPetNavigation`。 |
| GRV | `src/components/GenericResourceView.vue` | 暴露 `isFolderWindow` 到模板；移除 `toRefs(filterComposable)`（普通对象警告）；`_filterComposable`→`filterComposable`、删除 `_handleContextMenuClickOriginal`；清理 49 处高频调试日志。 |
| 删除 | `public/js/`（22 文件） | 旧主进程源码副本（含 `ipc/dialog-handlers.js`、`file-handlers.js`、`tab-handlers.js` 等 7 个原始 ipcMain handler）。 |
| 删除 | `public/electron.js` | 旧主进程入口（引用已删 public/js）。 |
| 测试新增 | `src/tests/round5b-fix4-video-window.spec.ts` | 16 个用例：导航精确授权 / 图标 / 生命周期（真实调用导出纯函数与 mock electron 的 openVideoWindow）。 |
| 测试新增 | `src/tests/round5b-fix4-pet-window.spec.ts` | 6 个用例：`isAllowedPetNavigation` + `createPetWindow` 安全配置。 |
| 测试更新 | `round5b-fix3-ipc-gate.spec.ts` | 新增 public 静态目录无主进程源码契约测试。 |
| 测试更新 | `round5b-fix3-navigation.spec.ts` | 视频窗口源码契约适配 Fix 4 实现。 |
| 测试更新 | `round5b-component-behavior.spec.ts` | 新增 GRV isFolderWindow / Vue 警告 / 推荐容器 / 保留前缀 mount 测试。 |

## 三、四类问题根因

1. **视频窗口 URL/路径格式不匹配（最严重）**：Fix 3 把导航比较改成 `navPath !== videoPagePath`，但 `navPath` 是 `file:///C:/...`（URL 字符串），`videoPagePath` 是 `C:/...`（Windows 路径字符串），两者格式不同直接小写比较**永远不相等** → `will-navigate` 每次都 preventDefault → **视频播放页根本无法加载**。这是 Codex 审计发现的真实回归。此外 `icon: ../../butter-icon.ico` 指向 `electron/window/../../` = 项目根（错误位置），且生命周期在 `closed` 后再读 `videoWindow.webContents`。
2. **宠物窗口 webSecurity:false**：为兼容本地资源整窗关闭安全策略；`will-navigate` 用 `endsWith('/pet.html')` 模糊判断（任意目录同名页可导航）；`closed` 后读 `petWindow.webContents`。
3. **GRV 模板状态**：`isFolderWindow` 是 `computed`（第 824 行）但未在 setup return 暴露 → 模板（第 145/162 行）访问 undefined → Vue 警告 `Property "isFolderWindow" was accessed during render but is not defined`；`...toRefs(filterComposable)` 对普通对象调用 → Vue 警告 `toRefs() expects a reactive object`；setup return 暴露保留前缀 `_filterComposable` / `_handleContextMenuClickOriginal`；import/筛选/保存流程有大量逐项 `console.log`。
4. **发布包旧 IPC 源码**：`public/js/ipc/` 下保留旧主进程 handler 副本（约 59 处原始 `ipcMain.handle`），Vite `publicDir` 把它们复制进 `dist/js/ipc/`，发布包携带这些旧实现。

## 四、视频 URL/路径归一化方式

`normalizeFileUrlToWindowsPath(fileUrl)`（validate-sender-frame.js）：
1. 只接受 `file:` 协议；http/https/data/javascript 一律返回 `null`。
2. `new URL(fileUrl).pathname` 自动去除 query/hash。
3. `decodeURIComponent` 解码 percent-encoding（含 `%2e%2e`）。
4. 去掉 `file:///C:` 前缀的盘符斜杠。
5. `path.normalize` 解析 `..` 逃逸与分隔符（`/`→`\`）。
6. 转小写（Windows 大小写不敏感）。

`isAllowedVideoNavigation(navigationUrl, videoPagePath)`：比较归一化后的绝对路径与 `path.normalize(videoPagePath).toLowerCase()` **完全相等**；禁止 basename / endsWith / 目录级模糊判断。允许本窗口实际加载/刷新自己的 `video-player.html`；拒绝其他目录同名页、任意 index.html、http/https、data/javascript、编码混淆路径、带 `..` 的逃逸路径。

## 五、视频窗口 cleanup 生命周期

- 创建窗口后立即 `const trustedContents = videoWindow.webContents` 并保存 `trustedContents.id`。
- `cleanup()`：`cleaned` 标志保证只执行一次；从 `videoWindows` 数组移除（`splice`）；`unregisterTrustedWebContents({ id: trustedContents.id })`（不读取已销毁对象）。
- 在 `closed`、`destroyed`、`loadURL` 失败三条路径统一调用 cleanup。
- 测试证明重复触发 closed+destroyed 不会重复注销、数组不残留引用。

## 六、宠物窗口安全方案

- `webSecurity:true`、`nodeIntegration:false`、`contextIsolation:true`、`enableRemoteModule:false`；`setWindowOpenHandler(() => ({ action: 'deny' }))`。
- `isAllowedPetNavigation`：dev 仅允许 `http://localhost:5173/pet.html` 或 `http://127.0.0.1:5173/pet.html`（精确 pathname）；prod 仅允许 file URL 归一化后精确等于真实 `pet.html` 绝对路径。
- 生命周期：创建后捕获 `trustedContents` 引用 + id，closed/destroyed 幂等注销；不再读取已销毁对象。
- IPC 授权：宠物窗口 webContents 已登记为可信，全部 IPC 经 `secureHandle` 统一门禁（真实 webContents 身份 + 顶层帧 + pet.html 精确页面路径），拒绝任意其他 file 页面 / iframe / 外部 URL / 伪 sender。
- 宠物本地资源：`pet.html` 页面资源与页面同源（dev 走 vite http，prod 走 file），`webSecurity:true` 下同源加载不受影响。

## 七、GenericResourceView Vue warning 清理结果

- `isFolderWindow` 已加入 setup return（模板第 145/162 行可用），`folderWindowScope=null → false`、有值 → true（mount 测试验证）。
- `toRefs(filterComposable)` 移除（普通对象警告消除）；保留 `...filterComposable` 直接展开（其属性多为 ref/computed）。
- `_filterComposable` 改名 `filterComposable`（无保留前缀）、`_handleContextMenuClickOriginal` 删除（未使用）；methods 改用 `this.getFilterData`。
- 移除 49 处高频逐项 `console.log`（import/保存/筛选/封面等循环内），保留必要 `console.warn`/`console.error` 与一次性设置日志。
- mount 测试断言：无 `isFolderWindow` / `toRefs()` / `was accessed during render` 警告；文件夹窗口不渲染推荐容器（RecommendationSection stub 不存在）。

## 八、删除的 public/js/ipc 文件列表

`public/js/` 全目录（22 个旧主进程源码副本）：
- `ipc/`：dialog-handlers.js、file-handlers.js、media-handlers.js、path-handlers.js、settings-handlers.js、system-handlers.js、tab-handlers.js（7 个原始 ipcMain handler）
- `menu/`：app-menu.js
- `services/`：api-server.js、auto-updater.js、game-process.js、screenshot.js、shortcuts.js
- `tray/`：system-tray.js
- `utils/`：constants.js、file-utils.js、path-utils.js、windows-utils.js
- `window/`：main-window.js、pet-window.js、tab-manager.js、video-window.js

另删除 `public/electron.js`（旧主进程入口，引用已删的 public/js）。

## 九、public / dist 主进程源码扫描结果

- **public**：`ipcMain.handle` / `ipcMain.on` / `new BrowserWindow` / `shell.openExternal` → **0 处**（排除 themes）。`public/preload.js` 为 preload（仅 contextBridge/ipcRenderer），非主进程源码，保留（preload-contract 测试引用）。
- **dist**：Build 后 `dist/js` 不存在；`ipcMain.handle` / `ipcMain.on` → **0 处**；SponsorView / WorkshopView / ScraperLibraryView → **0 处**。

## 十、命令与结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| Fix 4 定向测试（video 16 + pet 6） | 22 passed | 0 |
| Round 5B 相关测试（ipc-gate/navigation/delete-guard/component-behavior/fix2-security/visual-contract/app-mark/folder-window/preload-contract） | 178 passed | 0 |
| `npm run test:run`（全量） | **227 files / 4601 passed / 4 skipped / 0 failed** | 0 |
| `npm run build` | `✓ built in 5.58s` | 0 |
| `npx tsc --noEmit --pretty false` | 35 条历史错误；本轮文件 0 新增 | 0* |
| `node --check`（video-window / pet-window / validate-sender-frame） | 通过 | 0 |
| `git diff --check` | 干净 | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` / `push.default` | `DISABLED` / `nothing` | 0 |
| 扫描 electron 原始 `ipcMain.handle/on`（除 gate） | 0 处 | - |
| 扫描 public / dist 主进程源码 | 0 处 | - |
| 扫描 `*.tmp` / 调试日志 / 测试产物 | 无（main.js.tmp 与 public/js 已删） | 0 |
| `database.db` 指纹 | 与基线一致（见下） | 0 |

\* tsc 历史 35 条未归零（第 22 阶段范围），本轮无新增诊断。

## 十一、数据库前后指纹

| 项 | 验收基线 | 本轮后 | 结论 |
|---|---|---|---|
| size | 446464 bytes | 446464 bytes | 一致 |
| SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | 一致 |
| 修改时间 | 2026/8/12 22:35:13（mtimeMs=1786545313068.4） | 2026/8/12 22:35:13 | 一致 |

全程只读（`fs.statSync` + SHA-256），未通过 SQLite 或应用打开真实 SaveData。

## 十二、未验证事项

1. **真实视觉验收**：宠物窗口、视频播放窗口的实际渲染/播放未在桌面做手工视觉验收（本轮为工程与安全修复轮）。
2. **ABD v4 候选资产**：未接入 `deepseek-tasks/assets/phase21-theme-packs/v4`，未做视觉验收。
3. `public/preload.js` 为 preload（非主进程源码），保留；若后续与 `electron/preload.js` 合并，可进一步清理重复（本轮未改，避免影响 preload-contract 测试）。
4. 未实施第 22 阶段 TypeScript 历史错误清理。

## 十三、声明

- 全部“通过/PASS”均有真实命令输出与退出码为证；未虚报未运行的验证。
- 未 commit/push/publish；HEAD、pushurl、push.default、真实数据库指纹均未变。
- 未改动 `deepseek-tasks/assets/phase21-theme-packs/v4`。
- 完成后已停止，等待 Codex 验收；未自行开始下一轮。
