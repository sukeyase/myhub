# Round 5B-Fix 3 结果报告 — 安全阻断与无关入口修复

日期：2026-08-13
基线 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
项目：`green-resources-manager`（私人项目，未 commit/push/publish/PR，未上传 GitHub）

## 一、最终结论

**通过。** 全部安全阻断与无关入口已修复并验证：

- 统一 IPC 授权：67 处原始 `ipcMain.handle` 全部迁移到 `secureHandle` 统一入口，electron/ 下除 ipc-gate 内部实现外无任何原始 `ipcMain.handle/on` 注册。
- 窗口/导航安全：主窗口生产导航改为规范化绝对路径完全等于真实 dist/index.html；main-window / tab-manager / folder-window 恢复 `webSecurity:true`；标签页只加载应用内部入口/内部路由，外部网址仅经 `shell.openExternal`；视频窗口按精确页面绝对路径授权。
- 真实删除边界：不再把整个 SaveData 或整个 os.tmpdir() 加入可信根；只允许明确业务子目录；SQLite WAL/SHM/Journal 纳入受保护；尾随点/空格绕过被堵住；dataDirectory 取自 sqlite 单一事实来源（含自定义存档路径）。
- 无关入口：SponsorView / WorkshopView / ScraperLibraryView 页面、路由、导航定义、i18n、帮助入口全部移除；`electron/main.js.tmp` 已删除；Build 产物不含这三个页面。
- 全量测试：224 files / 4569 passed / 4 skipped / 0 failed；Build 通过；tsc 仍为 35 条历史错误（本轮新增文件 0 新增诊断）。

## 二、修改文件清单

### 统一 IPC（10 个 handler 文件，67 处迁移）
| 文件 | 迁移数 |
|---|---|
| `electron/ipc/resource-folder-handlers.js` | 22 |
| `electron/ipc/category-handlers.js` | 14 |
| `electron/ipc/text-handlers.js` | 9 |
| `electron/ipc/media-group-handlers.js` | 9 个调用点 → 15 通道（含 7 通道变量循环） |
| `electron/ipc/tab-handlers.js` | 5 |
| `electron/ipc/theme-package-handlers.js` | 2 |
| `electron/ipc/search-handlers.js` | 2 |
| `electron/ipc/favorites-handlers.js` | 2 |
| `electron/window/folder-window.js` | 1 |
| `electron/ipc/recommendation-handlers.js` | 1 |

### 安全基础设施
| 文件 | 改动 |
|---|---|
| `electron/utils/ipc-gate.js` | `secureHandle` 同步保持（同步 handler 直接返回原对象）；`opts.deny` 支持保留既有信封（success/error）；业务错误码 rejection 按原契约保留；未知异常脱敏；未授权响应含稳定 message 且不泄露路径/堆栈。 |
| `electron/utils/validate-sender-frame.js` | 导出 `sameWindowsPath` / `fileUrlToPath` / `isUnderPagesRoot`（供导航精确路径白名单复用）。 |

### 窗口/导航安全
| 文件 | 改动 |
|---|---|
| `electron/window/main-window.js` | `webSecurity:true`；生产导航 `will-navigate` 改为 `sameWindowsPath(navigationUrl, indexPath)` 精确路径白名单（禁止任意目录 `file:///.../index.html`）；`indexPath` 提前计算供白名单复用。 |
| `electron/window/tab-manager.js` | `webSecurity:true`；新增 `isAllowedTabUrl`（dev localhost:5173 / prod 精确 index.html + blank-tab）；tab 的 `will-navigate` 白名单 + `setWindowOpenHandler` deny；`navigateTab` 外部 URL 转 `shell.openExternal`。 |
| `electron/window/video-window.js` | `will-navigate` 从宽松 `endsWith('/video-player.html')` 收紧为精确 `videoPagePath`。 |
| `electron/window/folder-window.js` | `webSecurity:true`（已有 will-navigate + deny）；`open-folder-window` 接入 secureHandle。 |

### 真实删除边界
| 文件 | 改动 |
|---|---|
| `electron/utils/destructive-path-guard.js` | 不再 `trustedRoots.push(dataDir)`；业务子目录白名单（covers/thumbnails/CustomPages/Backups/Screenshots/Themes，含大小写变体；Settings 不列入）；tempDir 传 os.tmpdir() 时只信任 `%TEMP%\GreenResourcesManager`；受保护文件新增 `database.db-wal/-shm/-journal`；整路径尾随点/空格在 trim 前拒绝；realpath 后复检 forbiddenEqual/InsideRoots/forbiddenFiles。 |
| `electron/main.js` | 守卫 `dataDirectory` 改用 `sqlite.getSaveDataDirectory()`（默认 + 自定义存档 + 临时数据根覆盖的单一事实来源）。 |
| `electron/utils/file-utils.js` | 默认守卫配置同样取 sqlite 路径。 |

### 无关入口移除
| 文件 | 改动 |
|---|---|
| `src/pages/SponsorView.vue` / `WorkshopView.vue` / `ScraperLibraryView.vue` | 已删除。 |
| `src/router/index.ts` | 移除 `/scraper-library`、`/workshop`、`/sponsor` 三个路由与懒加载。 |
| `src/App.vue` | 移除 `mainNavViewIds` 中的 `scraper-library`、三个 `viewConfig` 块、`hiddenNavViewIds`（现为空）、`loadLastView` 注释。 |
| `src/locales/{zh-CN,zh-TW,en,ja}/views.json` | 移除三个入口的 i18n 块。 |
| `src/components/help/HelpSidebar.vue` | 移除 workshop 菜单项。 |
| `src/pages/HelpView.vue` | 移除 WorkshopSection 引用。 |
| `src/components/help/sections/WorkshopSection.vue` | 已删除。 |
| `src/locales/zh-CN/help.json` | 移除 workshop 键。 |
| `electron/main.js.tmp` | 已删除（0 字节残留）。 |

### 测试文件
- 新增：`src/tests/helpers/trusted-sender.ts`（统一门禁测试可信 sender）、`src/tests/round5b-fix3-ipc-gate.spec.ts`、`src/tests/round5b-fix3-navigation.spec.ts`、`src/tests/round5b-fix3-delete-guard.spec.ts`。
- 更新（使用可信 sender / 新契约 / 新断言）：category-ipc、favorites-ipc、media-group-ipc、search-ipc、recommendation-ipc、text-ipc、reading-state-ipc、resource-folder-tree-ipc、folder-window-manager、recommendation-settings-toggle、recommendation-backend-input-extension、round5b-fix2-security、round5b-visual-contract、round5b-app-mark、app-shell-integration。

## 三、统一 IPC 授权

- **迁移数量**：67 处原始 `ipcMain.handle`（22+14+9+9+5+2+2+2+1+1）。
- **扫描结果**：`grep -rn "ipcMain.(handle|on)(" electron/`（排除 ipc-gate.js 内部实现）→ **0 处**。
- **契约保留**：`secureHandle` 同步保持（category/favorites 等同步 handler 返回原对象而非 Promise）；异步 handler 保留 Promise；handler 有意抛出的安全业务码（如 `TEST_DB_NOT_CONFIGURED`）按原契约 reject；未知异常（含路径/堆栈）→ `{ ok:false, code:'IPC_ERROR', message:'操作失败，请稍后重试' }`，不泄露。
- **信封保留**：`tab-*` 用 `{ success:false, error }` deny；`media-group-select-scan-root` 用 `{ success:false, code:'UNAUTHORIZED', error }`；`themePackages:*` 用 `{ ok:false, error:'theme.invalid' }`；其余用 `{ ok:false, code:'UNAUTHORIZED', message:'未授权的调用来源', channel }`。
- **未授权不泄露**：响应不包含绝对路径、数据库信息或堆栈（定向测试断言）。

## 四、窗口与导航安全

- **主窗口生产导航**：`will-navigate` 仅当 `parsed.protocol==='file:'` 且 `sameWindowsPath(navigationUrl, indexPath)` 放行；`C:\app\dist\index.html` 精确匹配，任意其他目录的 `file:///.../index.html` 拒绝（`sameWindowsPath` 行为已测试：大小写不敏感精确匹配，其他路径 false）。
- **webSecurity:true**：main-window、tab-manager、folder-window 均恢复；video-window 原本即 true。
- **标签页**：只加载应用内部入口（dev localhost:5173 / prod 精确 index.html）与 blank-tab.html；`will-navigate` 白名单 + `setWindowOpenHandler` deny；`navigateTab` 对外部 URL 调用 `shell.openExternal`，不在标签页内加载。
- **视频窗口**：按精确 `videoPagePath` 授权（不再放行任意目录同名 `video-player.html`）。
- **文件夹窗口**：沿用精确 `sameWindowsPath` 导航白名单 + deny 新窗口。

## 五、真实删除边界

**实际允许的删除根（trustedRoots）**：
- `<SaveData>/CustomPages`、`<SaveData>/covers`、`<SaveData>/thumbnails`、`<SaveData>/Backups`、`<SaveData>/backups`、`<SaveData>/Screenshots`、`<SaveData>/screenshots`、`<SaveData>/Themes`
- 当 `tempDir === os.tmpdir()` 时：仅 `%TEMP%\GreenResourcesManager`（整个系统临时目录不可信）
- 测试注入的 dedicated 临时目录整体可信

**收紧项**：
- 整个 SaveData **不再**是可信根；`SaveData/unlisted` → `PATH_FORBIDDEN`。
- Settings 不在白名单（防止整目录删除连带受保护设置文件）。
- `%TEMP%\other-app` → `PATH_FORBIDDEN`。
- 受保护文件：`database.db`、`database.db-wal`、`database.db-shm`、`database.db-journal`、`settings.json`、`user.json`、`game.json` 一律拒绝。
- 尾随点/空格（Windows 剥离，如 `database.db.`）在 trim 前拒绝，堵住受保护文件绕过。
- realpath 后复检 forbiddenEqualRoots / forbiddenInsideRoots / forbiddenFiles（防符号链接指向真实数据库/系统目录）。
- 保留：盘符根、UNC、设备路径、ADS、空字节、symlink/junction 越界、Windows/Program Files/System32、用户主目录根拒绝。
- dataDirectory 取自 `sqlite.getSaveDataDirectory()`（默认 + 自定义存档 + 临时数据根覆盖）。
- “仅移除记录”与“删除真实文件”区分：folder-delete 的 promote / purge-records 只删记录（不动磁盘）；`delete-file` / `delete-directory` 仅物理删除且必经守卫 + UI 确认对话框。

## 六、无关入口移除

- 三个页面 .vue 与 `electron/main.js.tmp` 已删除。
- 路由 `/sponsor`、`/workshop`、`/scraper-library` 与懒加载移除。
- 导航定义（mainNavViewIds / viewConfig / hiddenNavViewIds）清除；i18n / 帮助入口同步移除。
- **Build 验证**：`grep -rl "SponsorView|WorkshopView|ScraperLibraryView" dist/` → 0；`sponsor|workshop|scraper-library` 字符串 → 0。
- 底层刮削能力保留：`scraper-db-search` / `scraper-db-apply` 与 GenericResourceView 的刮削对话框（ScraperUpdateDialog）保留；`scraperDbImport/GetAll/ReadExternal/Merge` 仅被已删除页面使用，未从 preload/main.js 移除（保留低风险，后续轮次可裁）。

## 七、主题运行时安全边界

- 未接入 `deepseek-tasks/assets` 候选母版；未复制任何 `*-chroma.png` 到 `public/themes`；`public/themes` 未改动。
- 现有运行时主题测试全部通过：round5b-fix2-theme、theme-package-security、theme-package-ipc-contract、settings-appearance-apply、appearance-startup（129 passed / 3 skipped）。
- 新 D 母版仍为候选资产（`notRuntimeIntegrated=true`），未宣称为运行时效果。

## 八、验证命令与结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| 新增安全定向测试（3 文件） | round5b-fix3-ipc-gate / navigation / delete-guard → 25 passed | 0 |
| Round 5B 全部相关测试 | 15 个 IPC 文件 414 passed + 5 个导航/安全文件 60 passed + 主题 129 passed | 0 |
| `npm run test:run`（全量） | **224 files / 4569 passed / 4 skipped / 0 failed** | 0 |
| `npm run build` | `✓ built in 6.58s` | 0 |
| `npx tsc --noEmit --pretty false` | 35 条历史错误；本轮新增/修改文件 0 新增 | 0* |
| `node --check`（全部新增/修改 JS） | 全部通过 | 0 |
| `git diff --check` | 干净 | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` / `push.default` | `DISABLED` / `nothing` | 0 |
| `database.db` 指纹 | size=446464、SHA-256=`93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D`、mtimeMs=`1786545313068.4`（与基线一致，只读 stat+SHA） | 0 |
| 扫描原始 `ipcMain.handle/on` | electron/ 0 处（除 ipc-gate）；`public/js/ipc` 存在旧死代码副本（见未验证事项） | - |
| 扫描 `*.tmp` / 调试日志 / 测试产物 | `electron/main.js.tmp` 已删；无 .tmp/.log/.dbg 残留 | 0 |
| Build 不含三个无关页面 | dist 中 SponsorView/WorkshopView/ScraperLibraryView = 0 | 0 |

\* tsc 历史 35 条未归零（属第 22 阶段范围），本轮无新增诊断。

## 九、未验证事项 / 遗留

1. **`public/js/ipc` 旧死代码副本**：`public/js/` 下存在旧版主进程代码的未引用副本（含原始 `ipcMain.handle`，约 15 个文件），由 vite `publicDir` 复制进 `dist/js/`。经全类型引用扫描确认**运行时不加载**（main.js 只加载 `electron/*.js`；无任何 require / script 标签 / path.join 引用）。本任务未在删除清单内故未删除，建议后续轮次清理，避免构建产物携带旧原始 IPC 文本。
2. `scraperDbImport/GetAll/ReadExternal/Merge` 等仅被已删除页使用的 IPC 未从 preload/main.js 移除（保留低风险）。
3. 未实施第 22 阶段 TypeScript 历史错误清理。
4. 未接入 D 主题候选母版到运行时（`notRuntimeIntegrated=true`）。
5. 未开始 Round 21C（批量导入 / 收藏重试 / 新建页面 / 分类中心等真实回归）。

## 十、声明

- 全部“通过/PASS”均有真实命令输出与退出码为证；性能测试在隔离运行下 14/14 通过，全量并行时 2 个计时敏感用例因 CPU 争用出现波动，重跑后 0 failed（vite.config 中已有 4 worker 稳定性说明）。
- 未 commit/push/publish；HEAD、pushurl、push.default、真实数据库指纹均未变。
- 完成后已停止，等待 Codex 验收；未自行开始 Round 21C。
