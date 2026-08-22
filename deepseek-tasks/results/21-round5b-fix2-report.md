# 第 21 阶段 Round 5B-Fix 2 实施报告 — Electron 安全阻断修复 + A/B/D 真实视觉收口

- **项目**: GreenResourcesManager（green-resources-manager）
- **阶段**: 21 Round 5B-Fix 2 | **日期**: 2026-08-12
- **基线**: 主仓库 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变）
- **安全声明**: 本轮未 commit / push / publish / PR；未 reset / checkout / restore / stash / clean；未安装/升级/降级/删除依赖；未修改 package.json / package-lock.json；未访问/打开/迁移/修改真实 SaveData；未处理 macOS；未进入第 22～30 阶段；未重新生成/覆盖 `public/themes/**`；正式 UI 未使用 Emoji。
- **验收基线**: 全量 215 files / 4487 passed / 5 skipped / 0 failed；Build 通过；tsc 35 条既有错误（本轮新增 0）。

---

## 1. 实际修改文件

### Electron 主进程（安全整改）

| 文件 | 改动 |
|---|---|
| `electron/utils/ipc-gate.js` | **新增** 统一 IPC sender 授权入口（secureHandle / isAuthorizedSender / denied）。 |
| `electron/utils/validate-sender-frame.js` | 扩展：prod 允许应用自有辅助页面（video-player/pet/blank-tab，须在应用页面根目录内）+ `pagesRoot` 配置。 |
| `electron/utils/destructive-path-guard.js` | **新增** 破坏性路径守卫（盘符根/UNC/系统目录/主目录根/应用根/SaveData 根/数据库/符号链接越界拒绝；受信根内放行）。 |
| `electron/utils/file-utils.js` | `deleteFile`/`deleteDirectory` 先经守卫；新增 `setDeleteGuardConfig`；受保护目标返回稳定错误码。 |
| `electron/window/main-window.js` | 注册 `will-navigate`（仅应用入口）+ `setWindowOpenHandler`（拒绝新窗口）。 |
| `electron/window/video-window.js` | 最小 preload、`webSecurity:true`、移除 `allowRunningInsecureContent`、导航/新窗口限制、登记可信 sender、dev 加载本地 file://。 |
| `electron/preload/video-preload.js` | **新增** 视频窗口最小 preload（只暴露 `openExternal`）。 |
| `electron/window/pet-window.js` | 登记可信 sender + 导航/新窗口限制 + 注销。 |
| `electron/ipc/system-handlers.js` | `open-external` 协议白名单（https:/http:），拒绝 file/data/javascript/vbscript。 |
| `electron/main.js` | `configureSenderValidation({ pagesRoot })`；注入破坏性路径守卫配置；注册统一门。 |

**统一 IPC 门已接入 18 个 handler 文件**（`ipcMain.handle` → `secureHandle(ipcMain, …)`）：
`main.js`、`ipc/file-handlers`、`ipc/system-handlers`、`ipc/settings-handlers`、`ipc/storage-binding-handlers`、`ipc/storage-handlers`、`ipc/path-handlers`、`ipc/media-handlers`、`ipc/dialog-handlers`、`ipc/import-scanner-handlers`、`services/game-process`、`services/screenshot`、`services/shortcuts`、`services/auto-updater`、`tray/system-tray`、`window/main-window`、`window/video-window`、`window/pet-window`。

### 主题 / 运行时 / 国际化

| 文件 | 改动 |
|---|---|
| `src/composables/useAppearance.ts` | auto/a/b/d → `data-theme`=包 id（auto→a），明暗走独立 `data-color-scheme` + `color-scheme`；不再命中 legacy 仓鼠娘橙色。 |
| `src/styles/themes/abd.css` | 基底色移到 `body`，`#app` 透明（不再被不透明背景遮挡负 z-index 装饰层）。 |
| `src/components/theme-icons/AdaptiveThemeIcon.vue` | 补全 width/height/min/max-width/min/max-height/flex-basis/flex-grow/flex-shrink 完整约束。 |
| `src/components/GenericResourceView.vue` | 资源详情接入工作区右侧面板 `#right` slot；开详情→开右栏，关右栏（toggle/Escape/遮罩）→关详情。 |
| `src/App.vue` | `fun-confirm-dialog default-cancel` → 真正 Boolean 绑定。 |
| `src/router/index.ts` | users 空路径子路由命名 + redirect 用路由名（消除 Vue Router 警告）。 |
| `src/composables/useFolderTree.ts` | 仅组件上下文注册 `onBeforeUnmount`（消除无组件上下文警告）。 |
| `src/locales/index.ts` | `setLanguage` 同步 `document.documentElement.lang`。 |
| `src/locales/{ja,en,zh-TW}/settings.json` | 补齐 `cream` 主题名（无中文残留）。 |
| `src/locales/*/common.json` | 新增 `detail.rightEmptyHint`。 |

### 测试

| 文件 | 改动 |
|---|---|
| `src/tests/round5b-fix2-security.spec.ts` | **新增**（17 it）：IPC 门 / 破坏性路径守卫 / file-utils 删除 / 主窗口·视频窗口·open-external 契约。 |
| `src/tests/round5b-fix2-theme.spec.ts` | **新增**（16 it）：auto→A / 装饰层真实 DOM / 工作区面板 / AdaptiveThemeIcon / 四语言 / 已知警告回归。 |
| `src/tests/appearance-persistence.spec.ts` | 更新 2 项为 A 包契约（auto → data-theme=a + data-color-scheme）。 |
| `src/tests/storage-ipc-binding.spec.ts` | 更新为携带受信 sender 事件（适配统一门）。 |
| `src/tests/import-scanner.spec.ts` | 符号链接测试改为按平台能力条件执行（`it.runIf(symlinkSupported())`），不再无条件 `it.skip`。 |

---

## 2. 每个安全问题的根因与修复

### 2.1 主窗口可导航到任意外部页面
- **根因**: `main-window.js` 无 `will-navigate` / `setWindowOpenHandler`；renderer 若被诱导可跳转到任意外部页面，且外部页面继承主窗口完整 preload 权限。
- **修复**: 注册 `will-navigate` 只允许应用入口（dev=localhost/127.0.0.1:5173；prod=file: 应用自身 index.html），`setWindowOpenHandler` 一律拒绝新窗口；外部链接统一经主进程受控 `open-external`（协议白名单 https:/http:）打开。

### 2.2 约 144 个 IPC 通道无统一 sender 校验
- **根因**: 只有 category/favorites/media-group/search/recommend/text/resource-folder/theme-package 等约 69 个通道手写校验；其余 handler 文件完全无 sender gate，任意外部/子帧 renderer 可调用删除、数据库写入、启动、shell、存储绑定等能力。
- **修复**: 建立 `ipc-gate.js` 单一注册包装器 `secureHandle`，强制同时满足：
  1. `event.sender` 是主进程登记的同一真实 webContents 对象（严格 === 身份）；
  2. `senderFrame` 是顶层帧（`frame.parent === null`）；
  3. `senderFrame.url` 是当前窗口允许的精确应用入口 / 应用自有辅助页面；
  4. 窗口销毁 → unregister → 立即失去权限。
  已接入 18 个 handler 文件（覆盖文件读写/删除/重命名、数据库写入、设置、游戏启动终止、shell、存储绑定、导入扫描、压缩解压、截图、自动更新、窗口托盘快捷键、文件选择与真实路径读取等敏感通道）。
  未授权返回稳定公开错误码 `{ ok:false, code:'UNAUTHORIZED' }`，不泄露绝对路径/堆栈/数据库内容（handler 异常同样被收敛为 `{ ok:false, code:'IPC_ERROR' }`）。

### 2.3 破坏性文件接口
- **根因**: `delete-file`/`delete-directory` 无条件调用 `fileUtils.deleteFile/deleteDirectory`；`deleteDirectory` 只依赖固定 C 盘黑名单（`C:\`、`C:\Windows` 等），可被绕过删除任意盘符根、UNC、SaveData、数据库、系统目录，且不校验 symlink/junction 越界、大小写/尾随分隔符/短路径/规范化差异。
- **修复**: 新增 `destructive-path-guard.js`：
  - 拒绝空字节 / ADS / 设备路径 / UNC / 盘符根 / 主目录根 / 应用根 / SaveData 根 / dist/public / Windows·Program Files·System32 系统目录；
  - 拒绝真实数据库 `database.db`、设置、用户数据等受保护文件；
  - 拒绝 symlink/junction/reparse point 越出受信根（realpath 校验）；
  - 大小写/尾随分隔符/规范化差异一律 `path.resolve` + 大小写不敏感比较；
  - 放行：位于受信根（SaveData 子目录 CustomPages/covers/thumbnails/backups/screenshots、应用临时目录）内的合法缓存/封面/缩略图/备份删除。
  - `file-utils.deleteFile/deleteDirectory` 先经守卫，被拒返回稳定 `{ success:false, code:'PATH_FORBIDDEN' }`，不泄露路径。
  - 未提前实现第 25 阶段“用户资源真实删除”产品功能；renderer 可见的通用删除接口已收窄为受信根内删除。

### 2.4 视频窗口
- **根因**: `video-window.js` preload `path.join(__dirname, '../../preload.js')` 指向不存在的项目根 preload；`webSecurity:false` + `allowRunningInsecureContent:true` 关闭整窗安全策略；无导航/新窗口限制。
- **修复**:
  - 新增最小 preload `electron/preload/video-preload.js`，只暴露 `openExternal`（视频页唯一用到 `window.electronAPI.openExternal`）；
  - `webSecurity:true`，移除 `allowRunningInsecureContent`；本地视频经 `file://` 同源访问（dev 也加载本地 file:// 页面，不再依赖 http 页访问 file:// 的关闭策略）；
  - 登记可信 sender（关闭时注销）；注册 `will-navigate`（仅允许应用自有 video-player 页）+ `setWindowOpenHandler` 拒绝新窗口；
  - 内置视频播放与“使用系统默认程序打开”两条路径均保留（后者经 open-external 受控通道）。

---

## 3. IPC 通道迁移清单（已接入统一门）

| 文件 | 通道（示例） |
|---|---|
| `main.js` | sqlite-get-all-tables-data / sqlite-get-page-data / sqlite-save-* / sqlite-delete-resource / sqlite-migrate-* / sqlite-get·save-settings / sqlite-get·save-user / activity-* / scraper-db-* / focus-main-window |
| `ipc/file-handlers` | write·read-json-file / **delete-file / delete-directory** / ensure-directory / write-file / save-thumbnail / list-files / get-file-stats / read-text-file / open-file-folder / backup-save-data-directory 等 |
| `ipc/system-handlers` | get-app-version / get-system-info / **open-external** / compress-file / extract-archive / show-notification / get-file-icon 等 |
| `ipc/settings-handlers` | get·set-save-data-directory / set·get-auto-start |
| `ipc/storage-binding-handlers` | create-storage-binding / resolve-resource-path / rebind-storage / bind-storage-to-resource |
| `ipc/storage-handlers` | list-storage-volumes / get-storage-info-for-path |
| `ipc/path-handlers` | get-file-url / read-file-as-data-url / get-app-root-path |
| `ipc/media-handlers` | open-folder / rename-folder / read-disguise-images |
| `ipc/dialog-handlers` | select-executable-file / select-folder / select-file-with-extensions 等 |
| `ipc/import-scanner-handlers` | scan-import-candidates |
| `services/game-process` | launch-game / launch-game-with-locale / terminate-game / get-all-window-titles-by-pid |
| `services/screenshot` | take-screenshot / get·set-screenshots-directory / get-available-windows |
| `services/shortcuts` | update-global-shortcut / set-safety-key / update-show-window-shortcut |
| `services/auto-updater` | check-for-updates / quit-and-install |
| `tray/system-tray` | create·destroy-tray / set-minimize-to-tray / restore-from-tray 等 |
| `window/main-window` | minimize·maximize·close-window / reload-window / toggle-dev-tools / zoom-* |
| `window/video-window` | open-video-window |
| `window/pet-window` | show·hide·toggle-pet-window / save-pet-data / move-pet-window 等 |

**preload API 收窄**: 新增 `electron/preload/video-preload.js` 只暴露 `openExternal`；视频窗口不再加载主窗口完整 preload。通用 `delete-file`/`delete-directory` 仍保留在 preload（供 SaveManager 合法删除受信根内文件），但主进程侧已加破坏性路径守卫，危险目标一律拒绝。

---

## 4. 主题整改

### 4.1 auto/跟随系统使用 A 配色
- 根因: `useAppearance.applyAppearance` 对 `auto` 写 `data-theme="light|dark"` → 命中 `legacy.css` 仓鼠娘橙色，而 `abd.css` 只匹配 `data-theme="a|b|d"`。
- 修复: `auto`/`a`/`b`/`d` → `data-theme` = 包 id（auto→a），明暗自独立 `data-color-scheme` + `style.colorScheme`；legacy 命名主题（dark/cream 等）保持 `data-theme=主题 id`。系统浅色/深色作为独立 color-scheme 状态，不把 A 主题重新映射成旧 light/dark；`updateSystemThemeListener` 同步更新 `data-color-scheme` 与背景资产（浅色/深色背景正确切换）。

### 4.2 背景 / D 人物真实可见
- 根因: `reset.scss` 给 `#app` 设 `background:var(--bg-primary)`（abd.css 再覆盖为不透明 `--bg-page`），负 z-index 的 `#app::before/after`（主题背景与 D 人物）被不透明 app 背景遮挡。
- 修复: abd.css 把基底色移到 `body`（`[data-theme=a|b|d] body{background:var(--bg-page)}`），`#app` 改 `background:transparent`；装饰层仍为负 z-index + `pointer-events:none`，位于内容下方但可见；内容层/用户背景（page-content `--bg-image-url`）继续覆盖其上；`@supports not color-mix` 纯色回退保留；窄窗/reduced-motion 隐藏 D 人物保留。
- 测试: 真实 DOM 断言 `getComputedStyle(#app).background === 'transparent'`、`body` 有基底色、CSSOM 规则 z-index<0 + pointer-events:none（非仅源码字符串）。

### 4.3 左右辅助区契约（GenericResourceView）
- 根因: GRV 传入 `:right-open` 但 `#right` slot 为空，右侧资源详情仍是外置 DetailPanel，toggle 打开的是空栏。
- 修复: 资源详情移入 `#right` slot；`showDetailDialog → 打开右栏`；右栏关闭（toggle/Escape/遮罩）→ 关闭详情；未选资源显示 `detail.rightEmptyHint`。AdaptiveWorkspaceShell 已具备左右隐藏/恢复/Escape/遮罩，800px 下主列 `minmax(0,1fr)` + 面板 `min(82vw,22rem)` 保证无横向滚动。未改变资源点击/播放/启动/编辑/存储守卫语义。

### 4.4 AdaptiveThemeIcon
- 保留既有尺寸修复，补全 `width/height/min/max-width/min/max-height/flex-basis/flex-grow:0/flex-shrink:0`；14/16/20/24/32/48 逻辑尺寸与 D compact/decorated 规则不变；不读 DPR/zoom；加载失败安全回退 AppIcon。

---

## 5. 小型运行时与国际化

- `App.vue` `fun-confirm-dialog default-cancel` → `:default-cancel="true"`。
- `router/index.ts` users 空路径子路由命名 + `redirect:{name:'users-profile'}`（消除 “route named users has a child without a name and an empty path” 与 “No match for location with path profile” 两条警告）。
- `useFolderTree` 仅组件上下文注册 `onBeforeUnmount`（消除 “onBeforeUnmount is called when there is no active component instance”）。
- `setLanguage` 四语言切换同步 `document.documentElement.lang`。
- ja/en/zh-TW 补齐 `cream` 主题名（クリームアイス / Cream Ice Cream / 奶油冰淇淋），日文/英文无中文残留。
- `import-scanner.spec.ts` 符号链接测试改为 `it.runIf(symlinkSupported())`（Windows junction 无需管理员即可真实执行；受限环境按能力条件跳过）。

---

## 6. 新增测试逐项清单

### `round5b-fix2-security.spec.ts`（17 it）
IPC 门授权（合法主窗/伪造 sender/销毁/子 frame/恶意 URL/prod 页面白名单）；secureHandle 未授权稳定错误码 + handler 异常不泄露；破坏性路径守卫（受信根放行 / 盘符根·UNC·ADS·空字节 / 系统目录·主目录根·应用根·SaveData 根·数据库 / symlink-junction 越界）；file-utils deleteFile/deleteDirectory 守卫接线（合法临时缓存删除成功 / 危险目标拒绝且不泄露路径）；主窗口 will-navigate + 拒绝新窗口契约；视频窗口最小 preload + webSecurity:true + 无 allowRunningInsecureContent + 导航限制；open-external 协议白名单；统一门已接入敏感文件。

### `round5b-fix2-theme.spec.ts`（16 it）
auto→A（data-theme=a + data-color-scheme，不命中 legacy 橙）；A/B/D data-theme/data-theme-pack/color-scheme 契约；legacy 命名主题保持；`#app` 透明 + body 基底色（真实 computed style）；装饰层负 z-index + pointer-events:none（CSSOM 规则关系）；用户背景优先级与清除恢复；工作区左右面板开/关交互；800px 无横向滚动契约；AdaptiveThemeIcon 完整约束（width/height/min/max/flex-basis）；D compact/decorated；四语言 html lang；cream 主题名无中文残留；users 空子路由无警告；default-cancel 布尔绑定；useFolderTree 无组件上下文生命周期无警告。

### 更新既有测试
- `appearance-persistence.spec.ts`：auto 相关 2 项改为 A 包契约。
- `settings-appearance-persistence.spec.ts`：reset→auto 断言改为 data-theme="a" + data-color-scheme。
- `storage-ipc-binding.spec.ts` / `storage-ipc.spec.ts`：handler 调用携带受信 sender 事件（适配统一 IPC 门）。
- `round4c-shell.spec.ts`：右侧 toggle 断言更新为“右侧详情已接入 #right slot → toggle 显示”。
- `import-scanner.spec.ts`：符号链接测试按平台能力条件执行。

---

## 7. 验证结果

| 项 | 结果 |
|---|---|
| 本轮定向测试（security 17 + theme 16） | **33 passed / 0 failed** |
| 受影响回归（storage-ipc 20 + storage-ipc-binding 23 + round4c-shell 11 + settings-appearance-persistence 10 + round5b 系列 + appearance 系列 + import-scanner 等） | **全部 0 failed** |
| 全量测试 | **217 files / 4521 passed / 4 skipped / 0 failed**（上一轮 215/4487/5；本轮 +2 文件 +33 测试，1 项 skip 转为条件执行） |
| Build | **通过（6.98s）** |
| tsc | **35 条历史错误；本轮 0 新增**（与 21-round4a-tsc-diagnostics.txt 逐字节一致） |
| git diff --check | **退出码 0**；仅历史 CRLF 警告 |
| 关键 Electron JS 文件 `node --check` | **全部通过**（ipc-gate / destructive-path-guard / validate-sender-frame / file-utils / 18 个 handler / video-preload 等） |
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` ✓ |
| remote.origin.pushurl | `DISABLED` ✓ |
| push.default | `nothing` ✓ |
| 真实 database.db 指纹 | SHA-256 `7e0d918075da9fe3ed405a65e15cecfb7dd0ac16d4a29bd9fabf479ff797daaa`；size 200704；mtime 2026-07-27 17:25:41 ✓（前后一致，未变） |

---

## 8. 未验证项与后续

1. **未进行真实 Electron 视觉验收**：当前环境不能运行 Windows Electron / 截图；不得用 Vitest 挂载测试冒充视觉通过；不得宣称第 21 阶段完成。
2. **待 Codex 真实视觉矩阵**：A/B/D；跟随系统浅色/深色；100%/125%/150%/200%；800×600 / 1440×900 / 1920×1080；首页、搜索、收藏、分类、动态资源页、设置、文件夹窗口、视频/PDF/EPUB/TXT；左右面板、空状态、错误状态与四语言。
3. **Codex 复核指引**：运行 `scripts/round5b-screenshot-main.js`（失败关闭 + 路径白名单，至少写入一张 PNG 才以 0 退出）完成截图；重点复核：① 视频窗口最小 preload 与本地视频播放（webSecurity:true 下 file→file）；② auto/A/B/D 配色与背景/D 人物真实可见；③ 动态资源页右侧详情面板与 800px 窄窗。
