# Round 5B-Fix 7 结果报告 — 开发角色×精确页面 / 桌宠数据唯一来源 / 资源计数真实链路 / 输入收紧 / 调试清理

日期：2026-08-14
基线 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
项目：`green-resources-manager`（私人项目，未 commit/push/publish/PR，未上传 GitHub）
测试环境：Windows 11，Vitest 4.0.18

## 一、最终结论

**通过。** Fix 6 新增测试与全量全绿，但 Codex 实际安全与功能链验收发现的三类阻断问题全部真实修复（未删除断言、未弱化测试、未扩大桌宠 preload 权限）：

1. **开发环境“角色 × 精确页面”授权**：`isPageAllowedForRole` 不再对 main/folder 放行任意 localhost:5173 路径。页面策略改为**在窗口登记时绑定到具体 webContents 对象**（registerTrustedWebContents pageSpec + getTrustedEntry），彻底移除全局 setRolePagePath（消除 TOCTOU / 后创建窗口覆盖）。main 只允许应用主入口 shell，folder 只允许主入口 + `#/folder/` 路由，pet 只允许 `/pet.html`，video 只允许登记时绑定的精确 file://video-player.html。`/@fs/...`、`/@id/...`、`/src/...`、`/node_modules/...`、`/arbitrary.html` 全部拒绝。
2. **桌宠存档目录唯一事实来源**：删除 pet-window.js 中全部 `appPath/SaveData`、`appPath/../SaveData`、`process.cwd()/SaveData` 猜测数组；统一走 `sqlite.getSaveDataDirectory()`（默认 / 自定义 / GRM_TEMP_DATA_ROOT 临时数据根 / 冒烟 fail-closed），固定 `<SaveData>\Settings\pet-data.json`。
3. **桌宠资源数量与收益真实链路**：PetMenuEarnings.vue / usePetResourceEarnings.ts 移除 SaveManager 依赖，改用专用只读聚合接口 `getPetResourceCounts`（主进程 SQLite 资源表真实计数，覆盖游戏/小说/视频/图片/音频）；废弃 games.json 与 `get-pet-games-data` 移除；死代码 usePetEarnings.ts 删除。

验证：Fix 7 定向 35 例全绿；Fix 2-7 安全回归 182 例全绿；桌宠全部 48 例全绿；Round 5 全相关 388 例全绿；全量 **239 files / 4718 passed / 4 skipped / 0 failed**（基线 235 files / 4682 passed，只增不减）；Build 通过；tsc 仍 **35 条历史错误（本轮 0 新增）**，退出码如实 **2**；`node --check` 全过；`git diff --check` 干净；HEAD/pushurl/push.default 不变；database.db 与 pet-data.json 前后指纹不变。

## 二、修改文件清单

| 类别 | 文件 | 改动 |
|---|---|---|
| 新增 | `electron/database/pet-resource-counts.js` | SQLite 资源表聚合计数（games/novel/video+videoFolder/manga+singleImage/audio），dbFactory 注入 + fail-closed + finally close。 |
| 修改 | `electron/utils/trusted-webcontents.js` | 登记项增加**绑定页面策略** `page`；新增 `getTrustedEntry`；register 第三参 pageSpec。 |
| 修改 | `electron/utils/validate-sender-frame.js` | 移除 setRolePagePath / 全局 pet·video 路径；`isPageAllowedForEntry`（按窗口登记条目校验）；dev 精确主入口/folder 路由/pet/video；`isPageAllowedForRole` 供 will-navigate 复用。 |
| 修改 | `electron/window/main-window.js` | will-navigate 改用 `isPageAllowedForRole(navigationUrl,'main')`（不再端口级放宽）；register 携带 `{type:'main'}`。 |
| 修改 | `electron/window/folder-window.js` | isAllowedNavigation 改用共享 `isPageAllowedForRole(url,'folder')`；register 携带 `{type:'folder'}`。 |
| 修改 | `electron/window/video-window.js` | register 携带 `{type:'video', path: videoPlayerHtmlPath}`（绑定窗口）。 |
| 修改 | `electron/window/pet-window.js` | register 携带 `{type:'pet', path: petHtmlPath}`；数据目录唯一来源 `resolvePetDataFilePath()`；save 白名单 + handler 端复校验；新增 `get-pet-resource-counts`，移除 `get-pet-games-data`。 |
| 修改 | `electron/preload/pet-preload.js` | 移除 getPetGamesData，新增 getPetResourceCounts；savePetData 字段白名单 + 严格校验。 |
| 修改 | `electron/main.js` | 注入 pet 资源计数 dbFactory（测试环境 fail-closed）。 |
| 修改 | `src/composables/pet/usePetResourceEarnings.ts` | 移除 SaveManager，改用 getPetResourceCounts。 |
| 修改 | `src/components/pet/PetMenuEarnings.vue` | 移除 SaveManager，改用 getPetResourceCounts；删除每秒 console.log / watch 调试日志。 |
| 修改 | `src/components/pet/EarningsProgressBar.vue` / `EarningsResourceItem.vue` | 删除每秒/watch 调试 console.log。 |
| 修改 | `src/composables/pet/usePetDialog.ts` | 删除区域对话调试 console.log。 |
| 修改 | `src/global.d.ts` | getPetResourceCounts 类型替换 getPetGamesData。 |
| 删除 | `src/composables/pet/usePetEarnings.ts` | 死代码（无任何引用），且调用废弃 getPetGamesData，安全删除。 |
| 测试更新 | `round5b-fix2-security.spec.ts` / `round5b-fix3-navigation.spec.ts` / `round5b-fix5-role-auth.spec.ts` / `round5b-fix6-role-page.spec.ts` / `round5b-fix6-pet-preload.spec.ts` | 适配按窗口绑定页面策略的新模型 + 新 will-navigate 契约 + 新 preload 白名单。 |
| 测试新增 | `round5b-fix7-dev-auth.spec.ts` | 16 例：开发角色×精确页面矩阵（含 @fs/@id/src/node_modules 反例）。 |
| 测试新增 | `round5b-fix7-pet-data.spec.ts` | 7 例：数据目录唯一来源 / 临时根读写 / 自定义临时根 / 冒烟 fail-closed / 错误脱敏 / 真实 pet-data.json 未触碰。 |
| 测试新增 | `round5b-fix7-resource-counts.spec.ts` | 6 例：真实 SQLite 临时库插入多类资源验证计数 / 表别名归一 / finally close / fail-closed / 错误脱敏。 |
| 测试新增 | `round5b-fix7-earnings-chain.spec.ts` | 6 例：收益链路移除 SaveManager / 调试输出清理 / preload 能力契约。 |

## 三、三个阻断问题根因与修复

### 1. 开发环境“角色 × 精确页面”授权
**根因**：Fix 6 的 `isPageAllowedForRole` 在开发模式对 main/folder 仅校验 localhost/127.0.0.1:5173 后直接返回 true。Codex 实际复现：
- `main + http://localhost:5173/pet.html → true`
- `main + http://localhost:5173/arbitrary.html → true`
- `main + http://localhost:5173/@fs/C:/Windows/win.ini → true`
- folder 同样放行。且页面路径用全局 `setRolePagePath` 保存，后创建窗口可覆盖（TOCTOU）。

**修复**：
- 页面策略绑定到**具体已登记的真实 webContents 对象**：`registerTrustedWebContents(wc, role, pageSpec)`，登记项保存 `{ wc, role, page }`；`getTrustedEntry(sender)` 严格 === 身份取回条目。
- `isPageAllowedForEntry(senderUrl, entry)` 校验：video 恒为绑定 file 路径；dev main 只允许 pathname `/` 或 `/index.html`；dev folder 只允许 `/` 或 `/index.html` 且 hash 以 `#/folder/` 开头；dev pet 只允许 `/pet.html`。
- 移除全局 `setRolePagePath` 与 `petHtmlPath/videoHtmlPath` 配置字段。
- main-window / folder-window 的 will-navigate 复用同一规则（`isPageAllowedForRole`）。

### 2. 桌宠存档目录唯一事实来源
**根因**：get-pet-data、save-pet-data、get-pet-games-data、save-pet-affection、get-pet-affection 各自枚举 `appPath/SaveData`、`appPath/../SaveData`、`process.cwd()/SaveData`，绕过 sqlite 的默认/自定义/临时数据根逻辑。

**修复**：
- 新增 `resolvePetDataFilePath()`：`sqlite.getSaveDataDirectory() + Settings/pet-data.json`，全部数据 handler 复用同一函数。
- 删除全部 possiblePaths 数据目录猜测；pet-window.js 不再出现 `path.join(appPath,'SaveData'...)` / `path.join(process.cwd(),'SaveData'...)`。
- 冒烟（GRM_SMOKE_TEST=1 缺 GRM_TEMP_DATA_ROOT）由 getSaveDataDirectory 抛错 → handler 返回脱敏错误，不泄漏临时路径。

### 3. 桌宠资源数量与收益真实链路
**根因**：PetMenuEarnings.vue / usePetResourceEarnings.ts 仍 `import saveManager`，而桌宠最小 preload 不暴露 readJsonFile → SaveManager 降级 localStorage → 资源数量与金币收益错误显示 0。get-pet-games-data 读废弃 games.json 且只覆盖游戏。

**修复**：
- 新增 `getPetResourceCounts(dbFactory)`：只返回数字（games/novels/videos/images/audios/total），绝不返回资源记录/路径/封面/games 数组；表映射见第六节；dbFactory 缺省时测试环境 fail-closed（`PET_COUNT_DB_NOT_CONFIGURED`）；连接 finally close。
- preload 暴露 `getPetResourceCounts`（仍 Object.freeze、最小权限），移除 getPetGamesData。
- PetMenuEarnings.vue / usePetResourceEarnings.ts 改用 `window.electronAPI.getPetResourceCounts`，删除 SaveManager 依赖。
- 确认 usePetEarnings.ts 无任何调用后安全删除。

## 四、开发环境完整角色 × 页面授权矩阵

| 输入 | main | folder | pet | video |
|---|---|---|---|---|
| `/` | 允许 | 拒绝（无 #/folder/） | 拒绝 | — |
| `/index.html` | 允许 | 拒绝 | 拒绝 | — |
| `/pet.html` | 拒绝 | 拒绝 | 允许 | — |
| `/arbitrary.html` | 拒绝 | 拒绝 | 拒绝 | — |
| `/@fs/C:/Windows/win.ini` | 拒绝 | 拒绝 | 拒绝 | — |
| `/@id/vue` | 拒绝 | 拒绝 | 拒绝 | — |
| `/src/main.ts` | 拒绝 | 拒绝 | 拒绝 | — |
| `/node_modules/vue/dist/vue.js` | 拒绝 | 拒绝 | 拒绝 | — |
| `/#/folder/f1?pageId=videos` | — | 允许 | — | — |
| `/#/settings` | — | 拒绝 | — | — |
| `/#/home` | — | 拒绝 | — | — |
| `file:///C:/app/public/html/video-player.html?path=...` | — | — | — | 允许 |
| 其他 file / https / 非 5173 / 外域 | 拒绝 | 拒绝 | 拒绝 | 拒绝 |

（同 id 伪 sender、iframe、销毁后 sender 一律拒绝；均经 round5b-fix7-dev-auth.spec.ts 真实断言。）

## 五、桌宠 preload 最终 API 白名单

| API | 通道 | 说明 |
|---|---|---|
| `getPetData` | `get-pet-data` | 读桌宠数据 |
| `savePetData` | `save-pet-data` | 写桌宠数据（字段白名单 + 数值钳制） |
| `getPetResourceCounts` | `get-pet-resource-counts` | SQLite 资源聚合计数（只返回数字） |
| `getPetWindowPosition` | `get-pet-window-position` | 窗口位置 |
| `movePetWindow` | `move-pet-window` | 拖动 |
| `getPetWindowZoom` | `get-pet-window-zoom` | 缩放读取 |
| `setPetWindowZoom` | `set-pet-window-zoom` | 缩放设置（-3..3） |

明确禁止：deleteFile/deleteDirectory、任意 SQLite、文件夹/分类/媒体组删除、shell/openExternal、通用 invoke/send/on 包装器、废弃 getPetGamesData。API 对象 Object.freeze；非法输入拒绝且不触发 ipcRenderer.invoke；handler 端再次校验。

## 六、桌宠资源计数的 SQLite 表映射

| 计数桶 | SQL 表（白名单） | 说明 |
|---|---|---|
| games | `games` | — |
| novels | `novel` | — |
| videos | `video` + `videoFolder` | videoFolder（animation/番剧）计入视频 |
| images | `manga` + `singleImage` | single-image 计入图片 |
| audios | `audio` | audioFolder 与 audio 共表 |

页面别名（movie→video、animation→videoFolder、single-image→singleImage 等）不直接成为表名；表名全部经 `isAllowedTableName` 白名单校验。只返回数字，不返回资源记录/路径/封面/完整数组。

## 七、桌宠数据真实存放路径唯一来源

```
resolvePetDataFilePath() = sqlite.getSaveDataDirectory() + 'Settings/pet-data.json'
```
- 默认 SaveData：`<cwd>/SaveData`
- 自定义 SaveData：settings.json 的 saveDataLocation=custom 路径
- 临时数据根：`GRM_TEMP_DATA_ROOT=<root>` → `<root>/SaveData`
- 冒烟：`GRM_SMOKE_TEST=1` 且缺 `GRM_TEMP_DATA_ROOT` → fail-closed（handler 返回脱敏错误）
- 写入前确保 `Settings/` 目录存在；所有 handler（get/save-pet-data、get/save-pet-affection）复用同一函数。

## 八、验证命令与结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| Fix 7 定向（dev-auth 16 + pet-data 7 + resource-counts 6 + earnings-chain 6） | **35 passed** | 0 |
| Fix 2-7 安全回归（18 个 fix* 文件） | **182 passed** | 0 |
| 桌宠全部测试（7 文件） | **48 passed** | 0 |
| Round 5 全部相关（round5a/round5b 27 文件） | **388 passed** | 0 |
| `npm run test:run`（全量，含 pretest rebuild） | **239 files / 4718 passed / 4 skipped / 0 failed**（基线 235/4682，只增不减） | 0 |
| `npm run build` | `✓ built in 5.10s` | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史错误；本轮文件 0 新增**；退出码如实 **2** | 2 |
| `node --check`（9 个新增/修改 JS） | 全部通过 | 0 |
| `git diff --check` | 干净（仅 LF→CRLF 提示，无错误） | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` | `DISABLED` | 0 |
| `git config --get push.default` | `nothing` | 0 |
| 扫描 electron 原始 `ipcMain.handle/on`（除 ipc-gate.js） | **0 处** | - |
| 扫描 public / dist 主进程源码（ipcMain/BrowserWindow/shell.openExternal） | **0 处**；`dist/js` 不存在 | - |
| 扫描 `*.tmp` / 调试日志 / 测试产物 | 无 | 0 |
| `database.db` / `pet-data.json` 指纹 | 与验收前一致（见下） | 0 |

\* tsc 历史 35 条未归零（第 22 阶段范围），本轮无新增诊断；退出码按实际报告为 2。

## 九、数据库与 pet-data.json 前后指纹

| 项 | 验收前 | 本轮后 | 结论 |
|---|---|---|---|
| `SaveData/database.db` size | 446464 bytes | 446464 bytes | 一致 |
| `SaveData/database.db` SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | 一致 |
| `SaveData/database.db` 修改时间 | 2026/8/12 22:35:13（mtimeMs=1786545313068.4148） | mtimeMs=1786545313068.4148 | 一致 |
| `SaveData/Settings/pet-data.json` | 不存在（ABSENT） | 不存在（ABSENT） | 一致（全程只读指纹，未创建未改写） |
| `SaveData/pet-data.json` | 不存在（ABSENT） | 不存在（ABSENT） | 一致 |

pet-data.json 前后只做只读指纹统计（beforeAll/afterAll），全部桌宠数据测试在 GRM_TEMP_DATA_ROOT 临时目录内读写，真实 pet-data.json 保持缺失。

## 十、未验证事项

1. **真实 Electron 桌宠窗口手工验证**：本报告明确声明**未做**桌宠窗口的真实渲染/拖动/缩放/动画视觉验收；也未在真实 Electron 进程内加载 pet-preload 验证（仅经 mock electron 与源码契约验证）。
2. **ABD v4 候选资产**：未接入 `deepseek-tasks/assets/phase21-theme-packs/v4`，未做视觉验收。
3. **tsc 历史错误**：35 条历史错误未清理（第 22 阶段范围），本轮仅保证 0 新增。
4. **自定义 SaveData 分支**：sqlite.getSaveDataDirectory 的自定义路径分支（settings.json）沿用既有实现（data-root-isolation.spec.ts 覆盖临时根），本轮未重复测试其内部解析。
5. `pet-main.ts` 的单次启动日志 `桌宠 Vue 应用已加载` 保留（非每秒/watch/临时调试输出，不属于本轮清理范围）。

## 十一、声明

- 全部“通过/PASS”均有真实命令输出与退出码为证；tsc 退出码 2、35 条历史错误、本轮 0 新增如实记录。
- 未 commit/push/publish；HEAD、pushurl、push.default、真实 database.db 与 pet-data.json 指纹均未变。
- 未改动 `deepseek-tasks/assets/phase21-theme-packs/v4`。
- 未弱化测试、未删除既有断言、未扩大桌宠 preload 权限（7 个白名单 API 保持最小）；数项旧测试因安全模型收紧按新行为更新为更强断言。
- 完成后已停止，等待 Codex 验收；未自行开始下一轮。
