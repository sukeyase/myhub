# Round 5B-Fix 8 结果报告 — 测试隔离（禁读真实 SaveData）/ 真正自定义 SaveData 分支 / 资源计数错误语义 / 桌宠数据损坏保护

日期：2026-08-14
基线 HEAD：`4643cb00e9717c13cdae53de51c5aa62c31c86a2`
项目：`green-resources-manager`（私人项目，未 commit/push/publish/PR，未上传 GitHub）
测试环境：Windows 11，Vitest 4.0.18

## 一、最终结论

**通过。** Fix 7 核心方向正确，但 Codex 安全验收发现的两类真实问题全部修复（未弱化测试、未扩大桌宠 preload）：

1. **测试访问真实 SaveData**：round5b-fix7-pet-data.spec.ts 的 beforeAll/afterAll 用 `existsSync/readFileSync/statSync` 读取真实 `process.cwd()/SaveData/database.db` 与 pet-data.json；另有 4 个历史测试（favorites-save-preserve、initialize-database、sqlite-production、favorites-view-sync）同样 stat 真实 database.db。全部删除；新增静态安全守卫扫描全部测试源码，拒绝 `process.cwd()+SaveData` 读取 / `REAL_*` 变量 / `Get-FileHash` / `__setTestDbPath` 注入真实路径等组合。真实指纹改由测试进程外的 PowerShell 独立验收命令计算。
2. **资源计数把数据库错误伪装成“成功且全 0”**：countRows 捕获所有异常返回 0。改为仅“no such table”（未初始化，按设计）返回 0；malformed / closed / busy / locked / prepare·get 异常 / 非预期错误 → 整个快照返回 `ok:false` + `PET_COUNT_DATABASE_ERROR` / `PET_COUNT_DATABASE_BUSY`，绝不伪造全 0；错误脱敏；所有结束路径 finally close。
3. **桌宠数据读取损坏保护**：readPetDataSafe 把文件不存在 / JSON 损坏 / 权限错误全部当作默认数据，save 可能用默认值覆盖损坏文件。改为明确区分 ENOENT（允许首次创建）/ PET_DATA_CORRUPT（不得覆盖）/ PET_DATA_IO_ERROR（不得覆盖）；save 在已存在文件读取失败时中止；读取数据经白名单 + 数值校验；lastEarningsTime 规范化为严格 ISO 或 null。
4. **真正 settings.json custom 分支测试**：此前“自定义临时 SaveData”只是设 GRM_TEMP_DATA_ROOT 为第二个临时目录，未进入 sqlite.getSaveDataDirectory() 的 settings.json 分支。新增独立 Node 子进程测试（临时 cwd + 真实 settings.json custom 配置），验证目录 = `<customBase>/SaveData`、桌宠路径、save/get 往返。

验证：Fix 8 定向 19 例全绿；Fix 2-8 安全回归 203 例全绿；桌宠全部 69 例全绿；Round 5 全相关 517 例全绿；全量 **243 files / 4738 passed / 4 skipped / 0 failed**（基线 239 / 4718，只增不减）；Build 通过；tsc 仍 **35 条历史错误（本轮 0 新增）**，退出码如实 **2**；`node --check` 全过；`git diff --check` 干净；HEAD/pushurl/push.default 不变；测试进程外 PowerShell 前后指纹完全一致。

## 二、修改文件清单

| 类别 | 文件 | 改动 |
|---|---|---|
| 修改 | `electron/database/pet-resource-counts.js` | 错误语义：仅 `no such table` → 0；其余异常整体失败（PET_COUNT_DATABASE_ERROR / PET_COUNT_DATABASE_BUSY）；无伪造全 0；错误脱敏；新增 `isNoSuchTable` / `isBusyOrLocked` / `classifySqliteError` / `countRows`。 |
| 修改 | `electron/window/pet-window.js` | `PET_DATA_CORRUPT` / `PET_DATA_IO_ERROR` 区分；`sanitizeExistingPetData`（读取白名单 + 数值校验 + ISO 规范化）；`__setPetFsAdapter`（测试注入 fs）；save 在损坏/IO 读取失败时中止；get 透传脱敏错误。 |
| 修改 | `src/composables/pet/usePetResourceEarnings.ts` | 独立 `countError` 状态；失败不覆盖已有计数；`retry()` 再次真实调用。 |
| 修改 | `src/components/pet/PetMenuEarnings.vue` | 错误横幅（“资源统计暂不可用”）+ 重试按钮；四语言内联文案（zh-CN/zh-TW/en/ja）；无 Emoji。 |
| 修改 | `src/tests/round5b-fix7-pet-data.spec.ts` | 删除 REAL_DB / REAL_PET 的 beforeAll/afterAll 读取与 stat/hash。 |
| 修改 | `src/tests/favorites-save-preserve.spec.ts` | 删除真实 database.db mtime 对照（beforeAll/afterAll）；清理未用 import。 |
| 修改 | `src/tests/initialize-database.spec.ts` | 删除真实 database.db mtime 对照。 |
| 修改 | `src/tests/sqlite-production.spec.ts` | 删除真实 database.db mtime 对照。 |
| 修改 | `src/tests/favorites-view-sync.spec.ts` | 删除“测试全程不接触真实 SaveData（stat mtime）”测试；清理未用 import。 |
| 测试新增 | `src/tests/round5b-fix8-test-isolation.spec.ts` | 2 例：静态安全守卫（扫描全部测试源码拒绝真实 SaveData 访问组合）。 |
| 测试新增 | `src/tests/round5b-fix8-pet-data-corruption.spec.ts` | 6 例：损坏 / IO / 缺失 / 校验 / ISO 规范化。 |
| 测试新增 | `src/tests/round5b-fix8-resource-counts.spec.ts` | 10 例：错误语义 / 脱敏 / close 恰好一次 / 无部分成功混合。 |
| 测试新增 | `src/tests/round5b-fix8-custom-savedata.spec.ts` | 1 例：真正 settings.json custom 分支（独立子进程 + 临时 cwd）。 |
| 测试更新 | `src/tests/round5b-fix7-resource-counts.spec.ts` | 工厂抛错断言改为 PET_COUNT_DATABASE_ERROR。 |
| 测试更新 | `src/tests/round5b-fix7-earnings-chain.spec.ts` | 新增 countError / retry / 四语言 / 失败不覆盖计数的契约断言。 |

## 三、测试隔离修复（Task 1）

**根因**：round5b-fix7-pet-data.spec.ts 的 beforeAll/afterAll 用 `existsSync(REAL_DB)`、`readFileSync(REAL_DB)`、`statSync(REAL_DB)`、`createHash` 读取真实 `process.cwd()/SaveData/database.db`，并检查真实 pet-data.json 存在性。另有 4 个历史测试（favorites-save-preserve、initialize-database、sqlite-production、favorites-view-sync）对真实 database.db 做 `statSync` mtime 对照。

**修复**：
- 全部删除对真实 database.db / pet-data.json / SaveData 的读取、stat、hash 与存在性检查。
- 不采用“只读所以安全”解释；真实指纹改由测试进程外 PowerShell `Get-FileHash` / `Get-Item` 独立计算（见第九节）。
- 测试只能使用 `:memory:`、`mkdtempSync` 临时目录、显式注入的 GRM_TEMP_DATA_ROOT / dbFactory / fs adapter。
- 新增静态安全守卫 `round5b-fix8-test-isolation.spec.ts`，扫描 src/tests 全部 .spec.ts，拒绝：
  1. 变量名 `REAL_DB / REAL_PET / realDbFp / realPetFp`；
  2. `process.cwd() + SaveData + database.db` 真实 DB 路径构造；
  3. `readFileSync/statSync/existsSync/createHash/readdirSync` 作用于 `process.cwd()` 下 SaveData；
  4. `Get-FileHash`（PowerShell 哈希）；
  5. `__setTestDbPath(` 注入 `process.cwd()` 派生真实路径；
  6. `process.cwd() + pet-data.json` 真实路径读取。
- 守卫自身只读测试源码（`statSync(self)` 验证自身存在），不读 SaveData。
- 全部临时目录在 afterEach 清理。

## 四、真正 settings.json custom SaveData 分支测试（Task 2）

**根因**：此前“自定义临时 SaveData”只把 GRM_TEMP_DATA_ROOT 设为第二个临时目录——GRM_TEMP_DATA_ROOT 优先级最高，直接返回 `<root>/SaveData`，**从未进入** sqlite.getSaveDataDirectory() 的 settings.json 自定义路径分支。

**修复**：`round5b-fix8-custom-savedata.spec.ts` 使用**独立 Node 子进程**（`spawnSync(process.execPath, ...)`，不修改主进程全局 cwd，不影响并行测试）：
1. 子进程 `process.chdir(<tempCwd>)`；
2. 真实创建 `<tempCwd>/SaveData/Settings/settings.json`，内容 `{ settings: { saveDataLocation: 'custom', saveDataPath: <customBase> } }`；
3. 清除 `GRM_TEMP_DATA_ROOT` / `GRM_SMOKE_TEST` 后真实调用 `sqlite.getSaveDataDirectory()`；
4. 断言目录 = `<customBase>/SaveData`，桌宠路径 = `<customBase>/SaveData/Settings/pet-data.json`；
5. 在该自定义目录完成一次真实 save-pet-data（affection=42, coins=7）/ get-pet-data 往返，并断言文件实际写入自定义路径。
子进程与本测试均不访问项目真实 SaveData（临时 cwd 全部 mkdtempSync，afterEach 清理）。

## 五、资源计数错误语义（Task 3）

| 场景 | 结果 |
|---|---|
| 合法空表 | `ok:true`，各计数 0 |
| 有数据 | `ok:true`，正确计数（games/novel/video+videoFolder/manga+singleImage/audio） |
| `no such table`（未初始化，按设计） | 该表计 0（仅识别此预期情况） |
| `database disk image is malformed` | `ok:false` `PET_COUNT_DATABASE_ERROR`（无伪造全 0） |
| `database is closed` | `ok:false` `PET_COUNT_DATABASE_ERROR` |
| busy / locked（SQLITE_BUSY / SQLITE_LOCKED） | `ok:false` `PET_COUNT_DATABASE_BUSY` |
| prepare / get 异常、非预期 SQLite 错误 | `ok:false` `PET_COUNT_DATABASE_ERROR` |
| 任一计数桶失败 | 整个快照失败（无部分成功数据与 0 混合） |
| 错误信息 | 脱敏：不含路径 / SQL / 堆栈 / 内部异常文本 |
| 结束路径 | 全部 finally close（成功/失败各 close 恰好一次） |

前端：`usePetResourceEarnings.ts` 失败只置 `countError=true`，**不把已有正确计数覆盖成 0**；`PetMenuEarnings.vue` 显示“资源统计暂不可用”+ 重试按钮（`retryLoad` 再次真实调用 getPetResourceCounts）；四语言文案（zh-CN / zh-TW / en / ja）内联映射（桌宠窗口未接入 vue-i18n），无 Emoji；合法真实 0 项（无 countError）与加载失败（countError=true）可区分。

## 六、桌宠数据读取损坏保护（Task 4）

| 读取状态 | 结果 |
|---|---|
| 文件不存在（ENOENT） | `{ ok:true, data:defaultPetData(), missing:true }`（允许首次创建） |
| JSON 损坏 / 非对象 | `{ ok:false, code:'PET_DATA_CORRUPT', message:'桌宠数据已损坏' }`（不得覆盖） |
| 权限 / IO 错误 | `{ ok:false, code:'PET_DATA_IO_ERROR', message:'桌宠数据读取失败' }`（不得覆盖） |

- `save-pet-data` / `save-pet-affection` 在已存在文件读取失败（损坏/IO）时**中止**，返回“桌宠数据保存失败”，绝不用默认值覆盖损坏文件（测试断言原文件字节完全不变）。
- 读取已有数据后经 `sanitizeExistingPetData` 白名单 + 数值校验（affection 等钳制 0-100、coins 非负上限、lastEarningsTime 规范化为严格 ISO 或 null、非法值替换为安全默认且不传给 renderer、未知键丢弃）。
- 权限错误经 `__setPetFsAdapter` 注入 fs adapter 模拟（Windows 跨平台不易稳定模拟）。
- 错误返回不泄露绝对路径 / 堆栈 / 原始文件内容；不使用真实 pet-data.json 测试。

## 七、验证命令与结果

| 命令 | 结果 | 退出码 |
|---|---|---|
| Fix 8 定向（test-isolation 2 + pet-data-corruption 6 + resource-counts 10 + custom-savedata 1） | **19 passed** | 0 |
| Fix 2-8 安全回归（22 个 fix* 文件） | **203 passed** | 0 |
| 桌宠全部测试（11 文件） | **69 passed** | 0 |
| Round 5 全相关（round5a/round5b + storage/theme/folder + data-root/r5-path 38 文件） | **517 passed** | 0 |
| `npm run test:run`（全量，含 pretest rebuild） | **243 files / 4738 passed / 4 skipped / 0 failed**（基线 239/4718，只增不减） | 0 |
| `npm run build` | `✓ built in 6.05s` | 0 |
| `npx tsc --noEmit --pretty false` | **35 条历史错误；本轮文件 0 新增**；退出码如实 **2** | 2 |
| `node --check`（pet-window / pet-resource-counts / pet-preload / main.js） | 全部通过 | 0 |
| `git diff --check` | 干净（仅 LF→CRLF 提示，无错误） | 0 |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） | 0 |
| `git config --get remote.origin.pushurl` | `DISABLED` | 0 |
| `git config --get push.default` | `nothing` | 0 |
| 扫描 electron 原始 `ipcMain.handle/on`（除 ipc-gate.js） | **0 处** | - |
| 扫描 public / dist 主进程源码（ipcMain/BrowserWindow/shell.openExternal） | **0 处** | - |
| 扫描 `*.tmp` / 调试日志 / 测试产物 | 无 | 0 |
| 数据库安全验证（测试进程外 PowerShell） | 前后指纹一致（见下） | - |

\* tsc 历史 35 条未归零（第 22 阶段范围），本轮无新增诊断；退出码按实际报告为 2。

## 八、TypeScript 历史错误数

`npx tsc --noEmit --pretty false`：**35 条历史错误**（与 Fix 7 一致）；本轮新增/修改文件（round5b-fix8-*、pet-resource-counts、pet-window、pet-preload、PetMenuEarnings、usePetResourceEarnings、EarningsProgressBar、EarningsResourceItem、usePetDialog、被清理的 4 个历史测试）**0 条新增诊断**；退出码如实 2。

## 九、测试进程外数据库前后指纹（PowerShell Get-FileHash / Get-Item）

| 项 | 测试运行前 | 测试运行后 | 结论 |
|---|---|---|---|
| `SaveData/database.db` size | 446464 bytes | 446464 bytes | 一致 |
| `SaveData/database.db` SHA-256 | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | `93244A70148DE96FCCEAAB028DAB38B28AF46F8F340D818D4F40E7CF9B5CA63D` | 一致 |
| `SaveData/database.db` 修改时间 | 2026/08/12 22:35:13 | 2026/08/12 22:35:13 | 一致 |
| `SaveData/Settings/pet-data.json` | 不存在 | 不存在 | 一致（前后均缺失） |

前后指纹均在**测试进程外**由 PowerShell `Get-FileHash` / `Get-Item` 计算（围绕 Fix 8 + Fix 7 受影响测试的定向重跑），全程未在 Vitest 内访问真实 SaveData；`pet-data.json` 前后均不存在。

## 十、未验证事项

1. **真实 Electron 桌宠窗口手工验证**：本报告明确声明**未做**桌宠窗口的真实渲染/拖动/缩放/动画/收益视觉验收；也未在真实 Electron 进程内加载 pet-preload / 执行资源计数（仅经 mock、子进程与源码契约验证）。
2. **ABD v4 候选资产**：未接入 `deepseek-tasks/assets/phase21-theme-packs/v4`，未做视觉验收。
3. **tsc 历史错误**：35 条历史错误未清理（第 22 阶段范围），本轮仅保证 0 新增。
4. `sqlite.getSaveDataDirectory` 的默认路径分支与既有 `data-root-isolation.spec.ts` 等测试保持一致（本轮仅修复测试隔离与 custom 分支测试方式，未改动 sqlite.js 生产逻辑）。
5. `pet-main.ts` 单次启动日志 `桌宠 Vue 应用已加载` 保留（非每秒/watch/临时调试输出，不属于本轮范围）。

## 十一、声明

- 全部“通过/PASS”均有真实命令输出与退出码为证；tsc 退出码 2、35 条历史错误、本轮 0 新增如实记录。
- 未 commit/push/publish；HEAD、pushurl、push.default、真实 database.db 与 pet-data.json 指纹均未变（测试进程外 PowerShell 验证）。
- 未改动 `deepseek-tasks/assets/phase21-theme-packs/v4`。
- 未弱化测试、未扩大桌宠 preload（白名单仍为 7 个 API）；修复了 4 个历史测试对真实 SaveData 的 stat/读取（这些测试此前存在真实访问，现全部隔离）。
- 完成后已停止，等待 Codex 验收；未自行开始下一轮。
