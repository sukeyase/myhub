# Round 5B-Fix 6 结果报告 — 宠物窗口最小 preload / 角色×精确页面联合授权 / 辅助窗口默认关闭 / 视频规范 URL

日期：2026-08-14
基线 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
项目：`green-resources-manager`（私人项目，未 commit/push/publish/PR，未上传 GitHub）
测试环境：Windows 11，Vitest 4.0.18

## 一、最终结论

**通过。** Fix 5 自动化全绿但 Codex 真实验收发现的宠物窗口 preload、辅助窗口最小权限、角色/页面联合授权问题全部真实修复（未弱化测试、未删除断言、未伪造报告）：

1. **宠物窗口最小 preload**：新建 `electron/preload/pet-preload.js`，只暴露宠物页面真实调用链所需的 7 个 API；禁止删除/SQLite/外部程序/通用 invoke；API 对象 Object.freeze；开发/生产统一解析到该文件，文件缺失在创建 BrowserWindow 前 fail-closed。
2. **角色×精确页面联合授权**：`validateSenderFrame` 现在同时校验顶层帧 + 已登记角色 + 该角色精确页面；移除共享 AUX_PAGE_BASENAMES；建立 main/folder/pet/video 各自精确页面映射；pet 配 video 页、video 配 pet 页、main 配辅助页一律拒绝。
3. **未声明角色白名单默认关闭**：`secureHandle` 未指定 `allowedRoles` 时默认仅允许 main/folder；video/pet 必须显式列入白名单；高风险通道（delete-file / sqlite-save / folder-delete 等）对 pet/video 拒绝、main/folder 保持兼容，未授权时 handler 不执行。
4. **视频页面规范 URL**：`pathToFileURL` + `URL.searchParams` 构造 `file:///C:/...`，禁止手工拼接；loadURL 实参可直接交给 `isAllowedVideoNavigation` 精确校验返回 true；中文/空格/#/? 正确编码。

验证：Fix 6 定向 30 例全绿；Fix 2-6 回归 146 例全绿；Round 5 全相关 352 例全绿；全量 **235 files / 4682 passed / 4 skipped / 0 failed**；Build 通过；tsc 仍 **35 条历史错误（本轮 0 新增）**，退出码如实 **2**；`node --check` 全过；`git diff --check` 干净；HEAD/pushurl/push.default/数据库指纹均未变。

## 二、修改文件清单

| 类别 | 文件 | 改动 |
|---|---|---|
| 新增 | `electron/preload/pet-preload.js` | 桌宠窗口最小 preload（7 个白名单 API + 输入校验 + Object.freeze）。 |
| 宠物窗口 | `electron/window/pet-window.js` | preload 改为解析到 `electron/preload/pet-preload.js` 且缺失 fail-closed；prod 下 `setRolePagePath('pet', petHtmlPath)`。 |
| 视频窗口 | `electron/window/video-window.js` | `buildVideoPageUrl`（pathToFileURL + searchParams）；`setRolePagePath('video', videoPlayerHtmlPath)`；loadURL 用规范 URL。 |
| 联合授权 | `electron/utils/validate-sender-frame.js` | 新增 `setRolePagePath` / `isPageAllowedForRole`；`validateSenderFrame` 改为角色感知（顶层帧 + 角色 + 精确页面）；移除 AUX_PAGE_BASENAMES / isUnderPagesRoot。 |
| 通道默认 | `electron/utils/ipc-gate.js` | 未指定 `allowedRoles` → 默认 `['main','folder']`；新增 `defaultAllowedRoles()`。 |
| 测试更新 | `round5b-fix2-security.spec.ts` | prod 角色×精确页面联合授权测试重写（main 配辅助页拒绝；video/pet 各自精确页）。 |
| 测试更新 | `round5b-fix5-role-auth.spec.ts` | pet prod 测试补 `setRolePagePath('pet')`，并新增 pet 配 video/index 页拒绝断言。 |
| 测试新增 | `round5b-fix6-pet-preload.spec.ts` | 10 例：pet-preload 文件契约 / 运行时白名单 / 输入校验 / BrowserWindow 接线 / 缺失 fail-closed。 |
| 测试新增 | `round5b-fix6-role-page.spec.ts` | 15 例：角色×页面联合授权 / 默认关闭 / 高风险通道反例 / 源码契约。 |
| 测试新增 | `round5b-fix6-video-url.spec.ts` | 5 例：buildVideoPageUrl 规范 URL / 编码字符 / loadURL 实参精确校验。 |

未改动 `electron/utils/trusted-webcontents.js`（Fix 5 已具备角色登记能力，本轮沿用）。

## 三、宠物最小 preload 完整 API 白名单

依据真实宠物页面调用链（`src/composables/pet/usePetData.ts` / `usePetEarnings.ts` / `usePetZoom.ts` / `usePetInteraction.ts`）：

| API | 对应 IPC 通道 | 输入校验 |
|---|---|---|
| `getPetData` | `get-pet-data` | 无 |
| `savePetData` | `save-pet-data` | 必须对象；affection/appetite/sleepiness/libido 钳制 0-100；coins 非负；非法对象返回 `{success:false}` 不触发 invoke |
| `getPetGamesData` | `get-pet-games-data` | 无 |
| `getPetWindowPosition` | `get-pet-window-position` | 无 |
| `movePetWindow` | `move-pet-window` | 坐标必须有限数字（`Number.isFinite`），否则返回错误不触发 invoke |
| `getPetWindowZoom` | `get-pet-window-zoom` | 无 |
| `setPetWindowZoom` | `set-pet-window-zoom` | 钳制 -3..3，非法输入回退 0 |

API 对象整体 `Object.freeze`；不暴露 `ipcRenderer`。

## 四、明确禁止的 API

- 删除类：`deleteFile` / `deleteDirectory` / `delete-file` / `delete-directory`
- SQLite：任意 `sqlite-*` 通道
- 资源/文件夹/分类/媒体组删除：`folder-delete` / `category-delete` / `media-group-dissolve` 等
- 外部程序 / shell：`openExternal` / `openFolder` / `show-notification` / `launch-game` / `extract-archive`
- 通用包装器：任意 `ipcRenderer.invoke/send/on` 直通、`invoke: ipcRenderer` 包装

## 五、各窗口角色对应的精确页面

| 角色 | 生产环境 | 开发环境 |
|---|---|---|
| main | 真实 `dist/index.html`（大小写不敏感精确相等） | `localhost:5173` / `127.0.0.1:5173`（Vite 应用入口） |
| folder | 真实 `index.html` 且 hash 为 `#/folder/...` 路由 | `localhost:5173`（文件夹窗口入口/路由） |
| pet | 真实 `dist/pet.html` | `localhost:5173/pet.html`（精确 pathname） |
| video | 真实发布 `video-player.html`（file URL，开发/生产一致） | 同左（file://video-player.html） |

页面路径由主进程在窗口创建时经 `setRolePagePath(role, path)` 确定（main 由 `configureSenderValidation.indexPath`），禁止 renderer 声明角色或页面。**任意角色 + 非本角色页面一律拒绝**：pet 配 video 页、video 配 pet 页、main 配辅助页、folder 无 `#/folder/` 路由均拒绝；iframe、同 id 伪对象、关闭后对象拒绝。

## 六、secureHandle 默认角色策略

- 未指定 `allowedRoles`（undefined/null/空）→ 默认 `['main','folder']`（主资源管理与文件夹窗口兼容）。
- video / pet 角色必须被通道**显式列入** `allowedRoles` 才能调用。
- pet 专属通道 `['pet']`；主窗口控制桌宠显示/隐藏入口 `['pet','main']`；`open-external`（视频 preload 唯一通道）`['main','folder','video']`；`open-video-window` `['main','folder']`。
- 未授权时 handler 不执行，返回稳定脱敏错误 `{ ok:false, code:'UNAUTHORIZED', message:'未授权的调用来源' }`（不泄露路径/堆栈/数据库）。
- 保留旧 handler 正常返回值与 Promise rejection 契约（同步返回原对象、异步返回 Promise、业务错误码 rejection 保留）。

## 七、视频规范 file URL 构造方式

`buildVideoPageUrl(videoPlayerHtmlPath, filePath, title)`：
1. `pathToFileURL(videoPlayerHtmlPath)` → 规范 `file:///C:/...`；
2. `u.searchParams.set('path', filePath)` / `set('title', title)`；
3. `u.toString()` 交给 `loadURL`（禁止手工 `file://${path}` 拼接）。

`isAllowedVideoNavigation(navigationUrl, videoPagePath)` 复用严格解析器（去 query/hash 后精确比较），因此**传给 loadURL 的同一个 URL 直接可被导航纯函数接受并返回 true**；中文/空格/#/? 经 searchParams 正确编码，query/hash 不影响页面精确比较。

## 八、真实集成测试方式

- **pet-preload 运行时白名单**：mock `electron` 的 `contextBridge.exposeInMainWorld` / `ipcRenderer.invoke`，加载真实 pet-preload.js，断言暴露 7 个白名单 API、不存在删除/SQLite/外部程序通道、`Object.isFrozen`，并实际调用验证 invoke 通道名与输入钳制。
- **BrowserWindow 接线**：mock electron BrowserWindow，真实调用 `createPetWindow`，断言 `webPreferences.preload` 文件真实存在、basename 为 `pet-preload.js`、不等于 `preload.js`。
- **preload 缺失 fail-closed**：mock `fs.existsSync` 隐藏 `pet-preload.js`，断言创建窗口前抛错且 `instances.length===0`、trusted 登记为空。
- **角色×页面联合授权**：prod 配置 indexPath/petHtmlPath/videoHtmlPath，登记 main/folder/video/pet 四个真实对象，用 `secureHandle` 真实包装器验证全链路（身份+角色+页面+allowedRoles）。
- **open-external 授权链**：dev 下 video 角色从 `file://video-player.html?path=...` 调用 `['main','folder','video']` 通道 → 执行；pet 角色在 dev pet 页面 → 拒绝。
- **高风险通道反例**：对 `delete-file` / `sqlite-save-page-resources` / `sqlite-save-settings` / `folder-delete` / `category-delete` 注册 stub handler（无 allowedRoles），pet/video → UNAUTHORIZED 且 handler 不执行，main/folder → 执行；源码契约断言高风险注册文件使用 secureHandle 且不白名单 pet/video。

## 九、命令与结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| Fix 6 定向（pet-preload 10 + role-page 15 + video-url 5） | **30 passed** | 0 |
| Fix 2-6 回归（14 个 fix* 文件） | **146 passed** | 0 |
| Round 5 全部相关（round5a/round5b 23 文件） | **352 passed** | 0 |
| `npm run test:run`（全量，含 pretest rebuild） | **235 files / 4682 passed / 4 skipped / 0 failed** | 0 |
| `npm run build` | `✓ built in 4.94s` | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史错误；本轮文件 0 新增**；退出码如实 **2** | 2 |
| `node --check`（pet-preload / pet-window / video-window / validate-sender-frame / ipc-gate） | 全部通过 | 0 |
| `git diff --check` | 干净（仅 LF→CRLF 提示，无错误） | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` | `DISABLED` | 0 |
| `git config --get push.default` | `nothing` | 0 |
| 扫描 electron 原始 `ipcMain.handle/on`（除 ipc-gate.js） | **0 处** | - |
| 扫描 public / dist 主进程源码（ipcMain/BrowserWindow/shell.openExternal） | **0 处**；`dist/js` 不存在 | - |
| 扫描 `*.tmp` / 调试日志 / 测试产物 | 无（含本轮新建的 3 个 fix6 spec 之外无残留） | 0 |
| `database.db` 指纹 | 与基线一致（见下） | 0 |

\* tsc 历史 35 条未归零（第 22 阶段范围），本轮无新增诊断；退出码按实际报告为 2。

## 十、数据库前后指纹

| 项 | 验收基线 | 本轮后 | 结论 |
|---|---|---|---|
| size | 446464 bytes | 446464 bytes | 一致 |
| SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | 一致 |
| 修改时间 | 2026/8/12 22:35:13（mtimeMs=1786545313068.4148） | mtimeMs=1786545313068.4148 | 一致 |

全程只读（`fs.statSync` + SHA-256），未通过 SQLite 或应用打开真实 SaveData；全部测试使用 :memory: / 临时目录 / mock / 纯字符串；round5b-fix6 三个新测试文件均不访问真实 SaveData（仅头部注释声明不访问）。

## 十一、未验证事项

1. **真实视觉验收**：宠物窗口、视频播放窗口的实际渲染/播放/拖动/缩放未在桌面做手工视觉验收（本轮为安全与最小权限修复轮）。
2. **ABD v4 候选资产**：未接入 `deepseek-tasks/assets/phase21-theme-packs/v4`，未做视觉验收。
3. **tsc 历史错误**：35 条历史错误未清理（第 22 阶段范围），本轮仅保证 0 新增。
4. **真实 Electron 运行验证**：`electron/preload/pet-preload.js` 与 `video-preload.js` 的运行时行为经 mock 验证，未在真实 Electron 进程内加载确认（需真实启动应用的冒烟/验收）。
5. `electron/preload/` 目录在 HEAD 中为未跟踪新增（video-preload.js 自 Fix 4 即未提交，本轮新增 pet-preload.js），符合“不 commit”约束。

## 十二、声明

- 全部“通过/PASS”均有真实命令输出与退出码为证；tsc 退出码 2、35 条历史错误、本轮 0 新增如实记录。
- 未 commit/push/publish；HEAD、pushurl、push.default、真实数据库指纹均未变。
- 未改动 `deepseek-tasks/assets/phase21-theme-packs/v4`。
- 未弱化测试、未删除既有断言、未伪造报告；两项旧测试（fix2 prod 授权、fix5 pet prod）因安全模型收紧而按新行为更新为更强断言。
- 完成后已停止，等待 Codex 验收；未自行开始下一轮。
