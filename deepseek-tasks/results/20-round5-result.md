# 第 20 阶段 Round 5 实施报告：路径语义修复（v3）

> **日期**: 2026-08-09（v3：修复 Codex 复验确认的打包级 P1 路径阻塞）
> **范围**: R5 v3（开发环境 / 打包环境 / 临时 cwd / SaveData 路径语义正确修复；不发布、不处理 macOS）
> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；origin.pushurl DISABLED；push.default nothing
> **性质**: 仅生成本地验收/打包产物（dist-electron/v0.7.5/win-unpacked）；未 commit/push/publish；未触碰真实 SaveData

---

## 〇、v3 修复目标与结论（本轮唯一目标）

上一轮（v2）把"全部相对路径"统一重定向到 `APP_ROOT_PATH = path.resolve(__dirname, '../..')`，
并在 PageConfigLoader 内置了第二套简化页面配置（SYSTEM_PAGE_SEEDS）。Codex 复验后确认三个打包级阻塞：

1. **打包静态配置根错误**：打包后 `__dirname/../..` = `resources/app.asar`，内部没有 configs；
   真实配置在 electron-builder `build.extraFiles` 复制的 `win-unpacked/configs`。旧 resolver 会去读
   `app.asar/configs`，导航能出现只是因为内置兜底，不是读到了真实配置。
2. **SaveData 相对路径被错误重定向**：SaveData/... 被指向应用根（打包后甚至可能指向 `resources/app.asar/SaveData`），
   破坏临时 cwd 测试隔离、默认 SaveData 语义、便携运行与 app.asar 只读约束。
3. **内置 PageConfig 成为第二套事实来源**：与真实 configs/pages/*.json 已存在差异，未来会继续漂移。

**v3 结论：以上三个问题全部修复，全部验收条件满足。**

---

## 一、最终路径契约（v3）

| 类别 | 规则 | 开发环境 | 打包环境（win-unpacked） |
|---|---|---|---|
| A. 绝对路径 | `path.isAbsolute` 为 true 的路径（C:\、D:/、UNC、大小写盘符）原样返回，绝不重定位 | 同左 | 同左 |
| B. 静态应用配置 | 仅规范化后明确位于 `configs/` 白名单的相对路径（如 `configs/pages/pageOrder.json`）走静态配置根；必须 containment 校验，逃逸 fail-closed | `项目根/configs`（`path.resolve(__dirname,'../..')/configs`） | `path.resolve(process.resourcesPath,'..')/configs` = `win-unpacked/configs`（绝不解析到 app.asar） |
| C. 用户数据/普通相对路径 | `SaveData/...`、`mods/...` 等其他相对路径基于 `process.cwd()` | `cwd/SaveData/...` | `cwd/SaveData/...`（便携/临时 cwd 语义） |
| D. 配置写入 | `writeJsonFile('configs/...')` 写解析出的静态配置根；`forWrite` 显式排除 app.asar；安装目录不可写 → 结构化写入失败，不回退其他危险目录 | `项目根/configs` | `win-unpacked/configs` |
| E. 用户数据写入 | `writeJsonFile('SaveData/...')` 只写 `process.cwd()/SaveData` | 同左（测试注入 cwd 隔离） | 同左 |

根选择规则：**固定候选 + 存在性验证，确定顺序**——`appRoot` 位于 `app.asar` 内（或显式 isPackaged）时
打包候选（`resourcesPath` 父目录）优先，否则开发候选优先；两者都验证 `configs/` 子目录存在，
都不存在 → 读取/写入均返回结构化错误（`静态配置根不可用`），**绝不**通过"哪里存在文件就随便选哪里"掩盖错误。
不做"全部相对路径指向应用根"的 resolver。

---

## 二、原路径实现为什么错误（v2 → v3）

- `APP_ROOT_PATH = path.resolve(__dirname, '../..')`：开发时 = 项目根（正确），打包后 = `resources/app.asar`（错误）。
  打包产物 app.asar 共 9540 个条目，**无任何 configs 条目**（v3 复验 9541 条，仍无 configs）；
  真实配置经 `build.extraFiles from=configs to=configs` 复制到 `win-unpacked/configs`。
- `resolveAppRelativePath` 无条件重定向所有相对路径：SaveData/... 被指向应用根/asar，
  破坏 cwd 语义与写入隔离；且 `configs/../../SaveData` 等穿越路径可逃逸配置根。
- PageConfigLoader 内置兜底（SYSTEM_PAGE_SEEDS 等）：与真实 JSON 存在差异（anime/audio resourceTypes、
  toolbar/dialog/emptyState/sortOptions/layout 均为简化版），长期掩盖真实路径/配置错误。

---

## 三、实际修改文件

| 文件 | 修改 |
|---|---|
| `electron/utils/path-resolution.js`（**新增**） | 纯 Node 路径解析模块（不依赖 electron app 对象，环境可注入 appRoot/resourcesPath/cwd/isPackaged）：`looksLikeConfigsPath` / `isStaticConfigRelativePath`（containment 校验，fail-closed）/ `resolveStaticConfigRoot`（固定候选+存在性验证，forWrite 排除 app.asar）/ `resolveStaticConfigPath` / `resolveJsonFilePath` / `setPathEnv` / `clearPathEnv` |
| `electron/utils/file-utils.js` | 删除 `APP_ROOT_PATH`/`resolveAppRelativePath`；`readJsonFile`/`writeJsonFile` 改用 `resolveJsonFilePath`（写入带 `forWrite:true`），解析失败/逃逸 → 结构化错误；绝对路径不受影响 |
| `src/configs/pages/PageConfigLoader.ts` | **删除** `SYSTEM_PAGE_SEEDS`/`createDefaultPageConfig`/`DEFAULT_SYSTEM_PAGE_CONFIGS`（第二套事实来源）；加载失败记录结构化错误并返回空配置（导航为空+控制台报错，绝不静默替换）；新增 pageOrder fileName 白名单正则（防路径注入） |
| `src/tests/r5-path-resolution.spec.ts`（**新增**） | 37 项路径契约测试（见第四节） |
| `src/tests/r5-navigation.spec.ts` | 修正 3 项：删除"内置兜底回退"断言 → 改为"结构化错误+空配置"；路由/加载测试改为提供真实 pageOrder+novelPage 数据并断言请求路径契约 |
| `scripts/r5-pack-verify.js`（**新增**） | 打包后只读验证脚本（app.asar 无 configs / external configs 存在 / resolver 打包根精确等于 external / 临时 cwd SaveData 精确等于 temp/SaveData / 真实 SaveData 未被触碰） |

保留上一轮合理修改（未动）：CategoryCenterView"进入资源"按钮、四语言 enterResource 文案、
sidebar.scss nav-menu 独立滚动 + nav-footer 固定底部、分类 overlay 既有测试。未实施完整 UI 重构，
未删除赞助/创意工坊等页面。

---

## 四、新增/修订测试（全部临时目录，禁止真实 SaveData）

### `src/tests/r5-path-resolution.spec.ts`（新增，37 项，`@vitest-environment node`，注入式环境）

| # | 分组 | 用例数 | 覆盖 |
|---|---|---|---|
| 1 | 开发布局解析 | 2 | configs → 项目根/configs；默认候选根 = `__dirname/../..` |
| 2/3 | 打包布局解析 + app.asar 无 configs | 3 | configs → win-unpacked/configs（绝不解析到 app.asar）；asar 内无 configs 时 external 真实配置仍可加载；打包候选根 = `resourcesPath/..` |
| 4 | SaveData cwd 语义 | 3 | SaveData/... 基于注入 cwd；不重定向到应用根/resources |
| 5 | SaveData 写入隔离 | 3 | 只写临时 cwd；应用根/resources/asar 无写入；真实项目 SaveData（database.db mtime+文件清单）不变 |
| 6 | configs 写入 | 4 | 开发=项目根/configs；打包=win-unpacked/configs 不写 asar；configs 仅在 asar 内时读取可回退、写入结构化失败；根均缺失时读写都结构化失败 |
| 7 | 绝对路径 | 3 | 盘符绝对路径/UNC/URL 协议原样返回 |
| 8 | Windows 路径 | 5 | 混合斜杠一致；盘符大小写；configs 前缀大小写不敏感；空/非字符串 fail-closed |
| 9 | 路径穿越 fail-closed | 4 | `configs/../SaveData`、`configs/pages/../../SaveData`、`configs\pages\..\..\SaveData`、`configs/../../..`、`CONFIGS/../../SaveData` 等 9 种逃逸形式全部拒绝；写入逃逸拒绝；合法规范化路径仍解析在根内 |
| 10 | 打包契约 | 1 | package.json `build.extraFiles` 存在 from=configs/to=configs，output 含 dist-electron |
| 11 | 真实配置一致性 | 2 | PageConfigLoader 逐字段加载真实 configs/pages/*.json（10+ 页、顺序与真实 pageOrder 一致、meta.config deep-equal 真实 JSON）；配置缺失 → 结构化错误 + 空配置（不静默） |

### `src/tests/r5-navigation.spec.ts`（修订，13 项）

- 原"readJsonFile 不可用 → 内置 10 系统页面回退"改为"结构化错误 + 空配置（不静默启用简化兜底）"。
- 原"动态路由包含 novels"改为真实 pageOrder+novelPage 数据驱动，断言请求路径
  `configs/pages/pageOrder.json` / `configs/pages/novelPage.json`（真实打包路径契约）。
- "readJsonFile 可用 → 加载真实配置文件"增加请求路径断言。
- 其余 10 项（registry overlay、分类中心进入资源、侧栏滚动契约等）原样保留。

---

## 五、定向测试结果（R1–R5）

| 范围 | 文件数 | 结果 |
|---|---|---|
| R1（text-scan-units/text-encoding/text-encoding-detect） | 3 | 159/159 |
| R2（text-feed-boundary/text-chunk-reader/text-index/text-search/text-session） | 5 | 105/105 |
| R3（text-ipc/novel-model-fields/novel-fingerprint/reading-progress-saver/reading-state-ipc/preload-contract） | 6 | 166/166 |
| R4（text-reader-component/text-reader-newline/reading-concurrency/mobi-unsupported/novel-volume-sort/folder-metadata-whitelist/extension-contract） | 7 | 144/144 |
| R5 导航（r5-navigation） | 1 | 13/13 |
| R5 v3 路径（r5-path-resolution，新增） | 1 | 37/37 |
| storage-guard 系列 | 2 | 63/63 |
| **R1–R5 合计（含 v3 新增）** | **25** | **687/687** |

## 六、全量测试结果

| 命令 | 结果 |
|---|---|
| `npm run test:run`（含 pretest rebuild better-sqlite3 → Node ABI） | **171 files / 3573 passed / 0 failed / 1 skipped**（上轮 170/3536；+1 文件 +37 用例） |
| 打包后复跑 `npm run test:run`（恢复 Node ABI） | **171 files / 3573 passed / 0 failed / 1 skipped** |

## 七、Build 与静态检查

| 项 | 结果 |
|---|---|
| `npm run build` | 通过（6.15s） |
| `npx tsc --noEmit --pretty false` | **35 项错误，与基线一致**；本轮修改文件（PageConfigLoader.ts / r5-navigation.spec.ts / r5-path-resolution.spec.ts）0 错误 |
| `node --check`（9 个主进程文件） | 9/9 通过（含新增 path-resolution.js） |
| `git diff --check` | 通过（仅既有 LF→CRLF 警告） |

## 八、打包结果与产物检查

| 项 | 结果 |
|---|---|
| 命令 | `npx electron-builder --win --dir --config.win.signAndEditExecutable=false`（rebuild better-sqlite3 为 Electron ABI，随后 test:run 恢复 Node ABI） |
| 产物 | `dist-electron/v0.7.5/win-unpacked/`（重新打包，时间戳 2026-08-09） |
| 发布 | 未执行（禁止 publish） |

`scripts/r5-pack-verify.js` 真实检查（全部 PASS）：

1. **app.asar 不包含 configs 条目**（共 9541 条，0 条 configs；`\electron\utils\path-resolution.js` 已在其中）
2. **win-unpacked/configs 存在**
3. **win-unpacked/configs/pages/pageOrder.json 存在**（pages 下 11 个 JSON = pageOrder + 10 页面）
4. **resolver 模拟打包环境返回路径精确等于 external configs**：
   `…\win-unpacked\configs\pages\pageOrder.json`（不含 app.asar）
5. **临时 cwd 下 SaveData 精确等于 temp/SaveData**：`%TEMP%\grm-r5-savedata-…\SaveData\Settings\settings.json`
6. **app.asar / resources / 项目真实 SaveData 均无测试写入**（真实 database.db size=200704、mtime 不变）

打包产物内容抽查（raw asar 字节检索，只读）：
- 主进程：包含 `resolveJsonFilePath`、`静态配置路径逃逸被拒绝`；**不再包含** `resolveAppRelativePath`、`APP_ROOT_PATH`
- 渲染进程：包含 `不启用简化兜底`、`加载真实页面配置失败`；**不再包含** `SYSTEM_PAGE_SEEDS`、`DEFAULT_SYSTEM_PAGE_CONFIGS`

## 九、SaveData 指纹（前后一致）

```
SaveData/database.db
SHA-256:  7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA  （前后一致）
大小:     200704 bytes                                                （前后一致）
修改时间: 2026-07-27T09:25:41.1778380Z                                  （前后一致）
```

仅读取属性/哈希，未打开数据库、未执行 SQL。所有测试写入均在 %TEMP% 临时目录，注入 cwd 隔离。

## 十、安全检查

| 命令 | 结果 |
|---|---|
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） |
| `git config --get remote.origin.pushurl` | DISABLED |
| `git config --get push.default` | nothing |
| commit/push/PR/reset/checkout/clean | 均未执行 |
| package.json / 依赖 | 未修改、未安装 |

## 十一、调用链复核（新 resolver 不破坏既有调用）

| 调用点 | 传入路径 | 类别 | 修复后行为 |
|---|---|---|---|
| PageConfigLoader.ts / PageConfigEditor.vue | `configs/pages/*.json` | 静态 configs | 开发=项目根/configs；打包=win-unpacked/configs（真实外部配置） |
| SaveManager.ts | `SaveData/...`（games/novels/audios/settings/collections/achievements/pages…） | SaveData（cwd 相对） | 基于 process.cwd()，临时 cwd 完全隔离 |
| CustomPageManager.ts | `SaveData/Settings/pages.json` | SaveData（cwd 相对） | 同左 |
| pet-window.js | `path.join(appPath/'..'/cwd, 'SaveData/...')` | 绝对路径 | 原样（不受影响） |
| game-process.js | `path.normalize(绝对路径)` | 绝对路径 | 原样（不受影响） |
| DatabaseView.vue | 用户选择目录 + 相对文件名（绝对基） | 绝对路径 | 原样（不受影响） |
| PluginManager.ts | appRootPath 绝对 / `mods/...` 相对 | 绝对 or cwd 相对 | cwd 相对保持 cwd 语义 |
| file-handlers.js | 纯透传 | — | 无逻辑修改 |

## 十二、未完成项目 / 明确声明

- **未执行 GUI 视觉验收**：本环境为自动化 CLI 会话，未打开应用窗口点击验证；功能正确性由
  687 项定向 + 3573 项全量自动化测试覆盖。
- **未生成任何截图**。
- **等待用户/Codex 启动新版包查看界面**：打包产物位于 `dist-electron/v0.7.5/win-unpacked/`，
  启动后导航/路由应读取 `win-unpacked/configs/pages/*.json` 真实配置（侧栏 10 资源页 + 动态路由），
  SaveData 仍写入启动目录（cwd）下的 SaveData。
- 已知历史问题（未修改，非本轮范围）：`electron-updater` 顶层 require 在非打包环境崩溃（开发模式启动障碍，
  打包产物不受影响）；electron-builder rebuild 后 better-sqlite3 为 Electron ABI，`npm run test:run` 的
  pretest 自动恢复 Node ABI（已两次复跑确认 0 failed）。
- 本轮未实施完整 UI 美化，未删除赞助/创意工坊等页面（留给第 21 阶段）。
