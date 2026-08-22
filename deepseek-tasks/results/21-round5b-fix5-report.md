# Round 5B-Fix 5 结果报告 — file URL 严格解析 / 窗口角色授权 / pet·video 生命周期 / 文件夹窗口推荐隔离 / 日志清理

日期：2026-08-14
基线 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
项目：`green-resources-manager`（私人项目，未 commit/push/publish/PR，未上传 GitHub）
测试环境：Windows 11，Vitest 4.0.18

## 一、最终结论

**通过。** Fix 4 自动化测试全绿但 Codex 真实安全与实现审计未通过的问题全部真实修复（未弱化测试、未删除断言、未伪造报告）：

1. **file URL 路径混淆**：`normalizeFileUrlToWindowsPath` 改为严格 Windows 盘符解析器——在规范化前对原始与 percent-decoded 路径段做全套校验，拒绝 hostname / UNC / 设备路径 / 相对路径 / NUL / 双重编码 / 非法编码 / 任意 literal·encoded `..` / 编码分隔符；query/hash 仅在路径验证后忽略；最终与真实 HTML 绝对路径做大小写不敏感完全相等比较。
2. **窗口角色授权**：trusted 登记表保存真实对象引用 + 明确角色（main/folder/video/pet）；register 强制角色（缺失/未知拒绝）；unregister 必须用登记时原始对象（禁传 `{id}` 临时对象）；secureHandle 支持 `allowedRoles` 在执行 handler 前校验角色；宠物 IPC 逐通道白名单（15 通道全部带角色）；open-external 允许 main/folder/video（视频 preload 唯一通道）；普通主窗口不得调用 pet/video 专属敏感通道。
3. **宠物窗口失败路径**：创建后立即捕获 window/webContents 引用并在任何可能抛错前绑定幂等 cleanup；prod 缺 pet.html 在创建窗口前 fail-closed 抛出；dev/prod loadURL/loadFile rejection 全部 await 处理（无未处理 rejection）；ready-to-show 等晚到回调校验窗口身份；closed+destroyed 重复触发仅清理一次；失败后清理可重建新窗口，旧回调/旧 cleanup 不清新窗口。
4. **视频窗口 cleanup**：注册/注销使用同一原始 trustedContents 对象；loadURL 失败销毁仍存活窗口；cleanup 幂等；videoWindows 不残留失败/销毁窗口；对 renderer 的错误脱敏（绝不返回绝对路径/堆栈/内部异常）。
5. **文件夹窗口推荐隔离**：顶层、嵌套、资源详情三个推荐入口全部 `!isFolderWindow` 守卫；`detailRecContext` 在文件夹窗口返回 null（不创建有效详情推荐 context）；真实 mount 测试实际打开详情验证。
6. **日志清理**：GRV 删除 15 处 console.log + 1 处堆栈日志；5 处 Emoji 日志去除 Emoji；10+ 处含路径/资源名/原始记录的 warn/error 脱敏；静态契约测试保证 GRV 不再出现 console.log/debug。

验证：Fix 5 定向 51 例全绿；Round 5B 全相关 322 例全绿；全量 **232 files / 4652 passed / 4 skipped / 0 failed**；Build 通过；tsc 仍 **35 条历史错误（本轮 0 新增）**，退出码如实 **2**；`node --check` 8 个修改 JS 全过；`git diff --check` 干净；HEAD/pushurl/push.default/数据库指纹均未变。

## 二、修改文件清单

| 类别 | 文件 | 改动 |
|---|---|---|
| 严格解析 | `electron/utils/validate-sender-frame.js` | `strictFileUrlToWindowsPath` 严格解析器；`normalizeFileUrlToWindowsPath` / `fileUrlToPath` / `sameWindowsPath` 全部改为严格实现。 |
| 角色登记 | `electron/utils/trusted-webcontents.js` | 登记表保存 `{wc, role}`；register 强制角色；unregister 严格 `===` 原始对象；新增 `getTrustedRole` / `ROLE_*` / `VALID_ROLES`。 |
| 角色门禁 | `electron/utils/ipc-gate.js` | `secureHandle` 支持 `opts.allowedRoles`；新增 `isRoleAllowed`；未授权（含角色不符）返回稳定公开错误。 |
| 主窗口 | `electron/window/main-window.js` | `registerTrustedWebContents(…, 'main')`；注销改用登记时原始对象引用。 |
| 文件夹窗口 | `electron/window/folder-window.js` | `registerTrustedWebContents(…, 'folder')`；捕获原始引用注销。 |
| 视频窗口 | `electron/window/video-window.js` | 注销用原始对象；loadURL 失败销毁仍存活窗口；`sanitizeVideoError` 脱敏；`register(…, 'video')`；`open-video-window` 仅 main/folder。 |
| 宠物窗口 | `electron/window/pet-window.js` | createPetWindow 重构（fail-closed + 幂等 cleanup + await load + 身份校验）；`register(…, 'pet')`；15 个宠物通道逐条 `allowedRoles` 白名单（4 个入口含 main，11 个仅 pet）。 |
| open-external | `electron/ipc/system-handlers.js` | `open-external` 增加 `allowedRoles: ['main','folder','video']`（视频 preload 唯一通道）。 |
| GRV | `src/components/GenericResourceView.vue` | 详情推荐 `!isFolderWindow` 模板守卫 + `detailRecContext` 文件夹窗口返回 null；日志清理（15 console.log、堆栈、Emoji、路径/资源名脱敏）。 |
| 测试更新 | `src/tests/helpers/trusted-sender.ts` | `makeTrustedSender` 支持 `role`（默认 'main'）。 |
| 测试更新 | `round5b-fix2-security.spec.ts` / `round5b-fix3-ipc-gate.spec.ts` / `storage-ipc.spec.ts` / `storage-ipc-binding.spec.ts` / `theme-package-ipc-contract.spec.ts` | register 调用补角色；theme-package 源码契约断言改为角色化登记。 |
| 测试更新 | `round5b-fix4-pet-window.spec.ts` | `createPetWindow` 改 async，测试 await。 |
| 测试新增 | `round5b-fix5-file-url.spec.ts` | 21 例：严格 file URL 拒绝矩阵。 |
| 测试新增 | `round5b-fix5-role-auth.spec.ts` | 14 例：角色登记/注销/通道白名单。 |
| 测试新增 | `round5b-fix5-pet-window.spec.ts` | 6 例：宠物失败路径/幂等/身份。 |
| 测试新增 | `round5b-fix5-video-window.spec.ts` | 6 例：视频 cleanup/脱敏。 |
| 测试新增 | `round5b-fix5-folder-window-rec.spec.ts` | 4 例：文件夹窗口推荐隔离 mount + 日志契约。 |

## 三、各根因与修复

### 1. file URL 路径混淆（Task 1）
**根因**：Fix 4 的 `normalizeFileUrlToWindowsPath` 只做 `new URL(pathname)` + percent-decode + `path.normalize`。攻击面：
- `file://server/...`、`file://localhost/...` 非空 hostname 未拒绝（UNC 形态）；
- literal `..` 被 URL 解析器提前折叠，未检查原始段；`%2e%2e` 解码后被 `path.normalize` 折叠，即使最终恰好等于受信任页面也放行；
- `%2f` / `%5c` 编码分隔符解码后改变路径层级；
- 双重编码 `%252e` 解码后残留 `%2e`，可二次解码逃逸；
- 设备路径 `\\?\C:`、相对路径、`%00` NUL、非法 percent encoding 未全拒。

**修复**：`strictFileUrlToWindowsPath(fileUrl, lower)` 严格解析：
1. 先在原始字符串剥离 query/hash，只校验路径部分；
2. 协议必须 `file://` 后接单个 `/`（`file://server`、`file://localhost`、`//` 设备形态全拒）；
3. 原始路径段（按 `/` 与 `\` 切分）逐个检查：literal `..`/`.`、含 `%2e`、含 `%2f`/`%5c`、含 `%00` 一律拒；
4. `new URL` 解析二次确认 protocol=file: 且 hostname 为空；
5. `decodeURIComponent`（非法编码抛错→null），必须 `盘符:\` 形态，NUL 拒、双重编码残留（`%XX`）拒；
6. 解码后路径段再查 `..`/`.`；
7. `path.normalize` 去前导 `/` 规范化；比较用统一小写。
`sameWindowsPath` 复用该解析器做大小写不敏感完全相等比较；`isAllowedVideoNavigation` / `isAllowedPetNavigation` 均走该解析器。

### 2. 窗口角色授权（Task 2）
**根因**：登记表只有 `Map<id, wc>`，无角色概念；unregister 传 `{id}` 临时对象（同 id 新窗口可被误清）；secureHandle 无法做通道级角色隔离——主窗口（全量 preload）理论上可调用宠物/视频专属通道。
**修复**：
- 登记表 `Map<id, {wc, role}>`；`registerTrustedWebContents(wc, role)` 角色缺失/未知返回 false；`isTrustedSenderObject` / `getTrustedRole` 都要求 `entry.wc === sender`；
- `unregisterTrustedWebContents(wc)` 必须 `entry.wc === wc`（传 `{id}` 或同 id 异对象返回 false 且不删除）→ 重复注销仅一次、关闭注销后立即失权；
- `secureHandle(ipcMain, ch, handler, { allowedRoles })` 在 `isAuthorizedSender` 通过后再校验角色，未授权一律返回 `{ ok:false, code:'UNAUTHORIZED', message:'未授权的调用来源' }`（不泄露路径/堆栈/数据库）；
- 通道白名单见第六节。

### 3. 宠物窗口失败路径（Task 3）
**根因**：生产找不到 pet.html 时已创建窗口并登记后才 throw（泄漏窗口+身份）；dev `loadURL().catch(() => { throw new Error(...) })` 在异步回调里 throw → 未处理 rejection；cleanup 定义在 load 块之后（load 失败路径不会执行）；ready-to-show 晚到回调无身份校验；closed/destroyed 重复触发可能重复注销。
**修复**（详见第七节 cleanup 路径）：
- prod 在创建 BrowserWindow **之前**解析 pet.html 并 fail-closed 抛出；
- `createPetWindow` 改 async，`await win.loadURL/loadFile` 包 try/catch，失败 → cleanup → throw 脱敏文案；
- 创建窗口后立即捕获 `win`/`trustedContents`，在一切可能抛错前定义并绑定幂等 cleanup（注销原始对象、`petWindow === win` 才清空、销毁仍存活失败窗口、只执行一次）；
- `ready-to-show` 检查 `petWindow !== win` 则跳过；closed/destroyed 均绑定 cleanup。

### 4. 视频窗口 cleanup（Task 4）
**根因**：注销传 `{id: trustedContents.id}`；loadURL 失败只从数组移除+注销，未销毁仍存活窗口；loadURL/catch 直接返回 `err.message`（含 `file:///C:/...` 绝对路径）。
**修复**：注销用原始 `trustedContents` 对象；cleanup 内 `if (videoWindow && !videoWindow.isDestroyed()) videoWindow.destroy()`；新增 `sanitizeVideoError`（拦截盘符路径/UNC/设备路径/堆栈/URL scheme/分隔符路径含扩展名，其余受控文案原样透传）。

### 5. 文件夹窗口推荐隔离（Task 5）
**根因**：顶层/嵌套文件夹推荐已带 `!isFolderWindow`，但**资源详情推荐**（DetailPanel `#extra` 内）没有守卫；`detailRecContext` computed 在文件夹窗口仍能基于 `folderWindowScope.pageId` 构建有效 context。
**修复**：
- 模板：`v-if="!isFolderWindow && detailRecommendations && detailRecommendations.state"`（三个推荐入口现全部带守卫）；
- `detailRecContext`：`if (isFolderWindow.value) return null`——文件夹窗口不创建任何有效详情推荐 context。

### 6. 日志清理（Task 6）
**根因**：Fix 4 后仍残留 15 处 console.log/debug（文件夹大小逐项、分页设置、截图条件、随机封面路径、工具栏点击），以及含 Emoji、绝对路径、资源名、原始记录的 warn/error。
**修复**：删除 15 处 console.log；删除 1 处堆栈日志；5 处 Emoji 日志去除 Emoji；对含路径/资源名/原始数据行/可执行路径的 10+ 处 warn/error 脱敏（详见第八节）。

## 四、file URL 严格拒绝规则（`strictFileUrlToWindowsPath`）

| 输入形态 | 结果 |
|---|---|
| `file:///C:/app/dist/pet.html`（含 query/hash） | 允许（路径验证后忽略 query/hash） |
| 大小写差异 `file:///C:/APP/DIST/PET.HTML` | 允许（Windows 大小写不敏感） |
| literal `../` 绕回真实页面 | 拒绝（即使规范化后相等） |
| `%2e%2e` / `%2e.` / `.%2e` | 拒绝 |
| `%5c` / `%2f` 编码分隔符改变层级 | 拒绝 |
| `file://server/...`（非空 hostname） | 拒绝 |
| `file://localhost/...` | 明确拒绝 |
| UNC / 设备路径（`//server`、`\\?\`） | 拒绝 |
| 相对路径 / 无盘符 / `C:` 后无分隔符 | 拒绝 |
| `data:` / `javascript:` / `http:` / `https:` | 拒绝 |
| `%00` NUL | 拒绝 |
| 双重编码 `%252e` 残留 `%XX` | 拒绝 |
| 非法 percent encoding（`%zz` / `%`） | 拒绝 |

## 五、窗口角色与通道白名单

**角色**：`main`（主窗口）、`folder`（文件夹窗口）、`video`（视频播放窗口）、`pet`（桌宠窗口）。

| 通道 | 归属文件 | 允许角色 |
|---|---|---|
| `show-pet-window` / `hide-pet-window` / `toggle-pet-window` / `is-pet-window-visible` | pet-window | `['pet','main']`（创建/显示/隐藏入口，主窗口 UI/托盘可调） |
| `get-pet-window-position` / `move-pet-window` / `resize-pet-window` / `set-pet-window-zoom` / `get-pet-window-zoom` / `adjust-pet-window-zoom` / `get-pet-data` / `save-pet-data` / `get-pet-affection` / `save-pet-affection` / `get-pet-games-data` | pet-window | `['pet']`（仅桌宠页面） |
| `open-video-window` | video-window | `['main','folder']`（创建入口；视频窗口自身不需再开新窗口） |
| `open-external` | system-handlers | `['main','folder','video']`（视频 preload 唯一暴露通道） |

其余全部 secureHandle 通道未指定 `allowedRoles`（无角色限制，保持既有行为）。未授权（含角色不符）统一返回 `{ ok:false, code:'UNAUTHORIZED', message:'未授权的调用来源' }`，不泄露路径/堆栈/数据库信息。

## 六、宠物/视频窗口 cleanup 路径

**宠物（createPetWindow）**：
- 创建后立即：`petWindow = win` → `trustedContents = win.webContents` → `registerTrustedWebContents(trustedContents, 'pet')` → 定义 cleanup；
- `cleanup()` 幂等（`cleaned` 标志）：① `unregisterTrustedWebContents(trustedContents)`（原始对象）；② `if (petWindow === win) petWindow = null`（不清新实例）；③ `if (!win.isDestroyed()) win.destroy()`；
- 失败路径：prod 缺 pet.html（创建前 throw，无窗口无登记）、dev `await loadURL` rejection、prod `await loadFile` rejection → 统一 `cleanup()` 后 throw 脱敏文案；
- 晚到回调 `ready-to-show` 检查 `petWindow !== win || win.isDestroyed()` 则跳过；
- `closed` / `destroyed` 均绑定 cleanup，重复触发只执行一次。

**视频（openVideoWindow）**：
- 创建后捕获 `trustedContents` → `registerTrustedWebContents(trustedContents, 'video')`；
- `cleanup()` 幂等：从 `videoWindows` splice、`unregisterTrustedWebContents(trustedContents)`、`if (!videoWindow.isDestroyed()) videoWindow.destroy()`；
- `closed` / `destroyed` / `loadURL` 失败三路径统一 cleanup；正常 closed 后不读已销毁 webContents（用捕获引用）；
- 失败/销毁窗口不残留在 `videoWindows`；对 renderer 的错误经 `sanitizeVideoError` 脱敏。

## 七、文件夹窗口推荐隔离测试方式

新增 `round5b-fix5-folder-window-rec.spec.ts`（真实 mount GenericResourceView）：
- `DetailPanel` stub 渲染 `#extra` slot、`RecommendationSection` stub 用可识别 class `recommendation-stub`；
- **文件夹窗口**：`folderChildren` 返回真实资源行 → 设置 `selectedItem = filteredItems[0]` 且 `showDetailDialog = true`（非初始空状态）→ 断言 `.recommendation-stub` **不存在**；
- **普通资源页**：`sqliteGetPageData` 返回同一资源行 → 同样设置详情 → 断言 `.recommendation-stub` **存在**；
- 两个 mount 测试均 spy `console.warn`，出现 `isFolderWindow` / `was accessed during render` / `toRefs()` 等 Vue warning 即判失败；
- 另加静态契约：GRV 无 `console.log/debug`，且 3 个推荐入口均含 `!isFolderWindow` 守卫。

## 八、日志清理明细

**删除的 console.log（15 处）**：检查资源类型配置、开始计算文件夹大小、文件夹大小计算结果、文件夹大小更新成功、准备加载分页设置、分页设置加载完成、截图相关检查、开始生成随机封面、视频文件路径、视频名称、当前缩略图、随机封面生成结果、缩略图生成成功路径、缩略图生成失败、工具栏按钮点击。

**删除/脱敏的 warn/error**：错误堆栈（含本地路径）删除；`⚠️`/`❌`/`🔘` Emoji 5 处去除；`executablePath` 路径、`resourcePath` 路径（2 处）、`path` 路径（2 处）、`itemName` 资源名、`file.name` 资源名、`loadedData[i]` 原始记录（3 处）全部移除；`页面 ${pageId}` 改为受控文案。

**保留**：必要的 `console.error`（数据库/网络/加载异常）；`console.warn` 仅用于真实异常条件（截图条件不满足、筛选方法缺失等），且不再携带路径/资源名/用户数据。

**静态契约**：`GenericResourceView.vue` 全文 `console.log`/`console.debug` 出现次数 = 0。

## 九、命令与结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| Fix 5 定向测试（file-url 21 + role-auth 14 + pet 6 + video 6 + folder-rec 4 = 51）+ Fix 4 定向（video 16 + pet 6 = 22） | **73 passed** | 0 |
| Round 5B 相关测试（round5a/round5b 全量 20 文件） | **322 passed** | 0 |
| `npm run test:run`（全量，含 pretest rebuild） | **232 files / 4652 passed / 4 skipped / 0 failed** | 0 |
| `npm run build` | `✓ built in 5.21s` | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史错误；本轮文件 0 新增**；退出码如实 **2** | 2 |
| `node --check`（8 个修改/新增 JS） | 全部通过 | 0 |
| `git diff --check` | 干净（仅 LF→CRLF 提示，无错误） | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` | `DISABLED` | 0 |
| `git config --get push.default` | `nothing` | 0 |
| 扫描 electron 原始 `ipcMain.handle/on`（除 ipc-gate.js） | **0 处** | - |
| 扫描 public / dist 主进程源码（ipcMain/BrowserWindow/shell.openExternal / Sponsor/Workshop/Scraper） | **0 处**；`dist/js` 不存在 | - |
| 扫描 `*.tmp` / 调试日志 / 测试产物 | 仅发现预存在 `dist-electron/v0.7.5/builder-debug.yml`（2026-08-09 electron-builder 产物，非本轮生成） | 0 |
| `database.db` 指纹 | 与基线一致（见下） | 0 |

\* tsc 历史 35 条未归零（第 22 阶段范围），本轮无新增诊断；退出码按实际报告为 2。

## 十、数据库前后指纹

| 项 | 验收基线 | 本轮后 | 结论 |
|---|---|---|---|
| size | 446464 bytes | 446464 bytes | 一致 |
| SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | 一致 |
| 修改时间 | 2026/8/12 22:35:13（mtimeMs=1786545313068.4148） | mtimeMs=1786545313068.4148 | 一致 |

全程只读（`fs.statSync` + SHA-256），未通过 SQLite 或应用打开真实 SaveData；全部测试使用 :memory: / 临时目录 / 纯 mock / mock electron，新增 5 个 round5b-fix5 测试文件均不访问真实 SaveData（仅头部注释声明不访问）。

## 十一、未验证事项

1. **真实视觉验收**：宠物窗口、视频播放窗口的实际渲染/播放未在桌面做手工视觉验收（本轮为安全与实现审计修复轮）。
2. **ABD v4 候选资产**：未接入 `deepseek-tasks/assets/phase21-theme-packs/v4`，未做视觉验收。
3. **tsc 历史错误**：35 条历史错误未清理（第 22 阶段范围），本轮仅保证 0 新增。
4. **GRV 之外的日志**：`useResourcePage` 分页 composable 的 `[loadPaginationSettings]` console.log、主进程 `main-window.js` 的 `🔍` 日志、`system-handlers.js` 的 `❌` 日志均为本轮范围（GenericResourceView.vue）之外，未改动。
5. `dist-electron/v0.7.5/builder-debug.yml` 为 2026-08-09 预存在的 electron-builder 构建产物，非本轮生成，未删除。
6. GRV 内 2 处 Emoji 位于已注释 UI 占位代码（非日志），非本轮 Emoji 日志范围，保留。

## 十二、声明

- 全部“通过/PASS”均有真实命令输出与退出码为证；tsc 退出码 2、35 条历史错误、本轮 0 新增如实记录。
- 未 commit/push/publish；HEAD、pushurl、push.default、真实数据库指纹均未变。
- 未改动 `deepseek-tasks/assets/phase21-theme-packs/v4`。
- 未弱化测试、未删除既有断言、未伪造报告。
- 完成后已停止，等待 Codex 验收；未自行开始下一轮。
