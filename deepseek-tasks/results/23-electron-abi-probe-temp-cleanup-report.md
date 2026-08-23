# 第23阶段｜Electron原生模块ABI探针临时目录清理修复 实施报告

实施日期：2026-08-23
状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 仅处理 `ensure-electron-native.cjs` 探针临时目录泄漏，不混入推荐性能优化或 23A-14。验收通过后进入 **第23阶段｜首页资源可用性与缺盘状态呈现**。

## 一、根因

`scripts/ensure-electron-native.cjs` 的 `probeElectronAbi()` 此前：

1. 在项目根创建探针脚本：`.grm-abi-probe-${process.pid}.js`。
2. 在系统 Temp 用固定 PID 命名创建 userData：``grm-abi-probe-${process.pid}-ud``。
3. `finally` 只删除 `probePath`，**从不删除 `userData`**。
4. 因此成功、ABI 失败、`resolveElectronExecutable` 抛错、`spawn` 抛错、退出码非零、stdout 不含 `ABI_PROBE_OK` 等所有路径都可能残留 userData 目录。

系统 Temp 当时已有 12 个既有 `grm-abi-probe-*-ud` 空目录（历史泄漏）。

## 二、根因确认（实施前记录）

- 系统 Temp 目录：`C:/Users/34036/AppData/Local/Temp`
- 既有 `grm-abi-probe-*` 目录数量：**12**
- 具体名称：`grm-abi-probe-12460-ud`、`17052-ud`、`19728-ud`、`21148-ud`、`27468-ud`、`29660-ud`、`39072-ud`、`39612-ud`、`39956-ud`、`41660-ud`、`42752-ud`、`8244-ud`
- 项目根 `.grm-abi-probe-*.js` 残留数量：0

## 三、修复内容（仅 `scripts/ensure-electron-native.cjs`）

重构 `probeElectronAbi()`（默认零参数调用保持完全兼容；新增可选依赖注入仅用于测试）：

1. **使用唯一临时目录**：调用专属 userData 目录改用 `fsApi.mkdtempSync(path.join(tmpRoot, 'grm-abi-probe-'))` 生成唯一随机子目录，绝不等同于 Temp 根目录本身。
2. **精确删除**：`finally` 只删除 `mkdtempSync` 实际返回的精确 `userData` 目录：`fsApi.rmSync(userData, { recursive: true, force: true })`。
3. **分别清理**：`probePath` 与 `userData` 各自独立 `try/catch`，一项失败不阻止另一项，也不覆盖已得到的 ABI 结果或原始异常。
4. **未创建不删除**：`userData` 只在 `mkdtempSync` 成功返回后才被赋值；未创建时保持 `null`，`finally` 中的 `if (userData)` 保护不会删除不确定路径。
5. **无通配符 / 无批量扫描 / 无环境变量拼接**：全程不 `readdir`/`glob`，不按 `os.tmpdir()` 或 Temp 根递归删除，不根据未经验证的环境变量拼接删除目标。

可选依赖注入（仅测试用，生产默认调用不传即可）：

- `fs`：文件系统接口（`writeFileSync` / `mkdtempSync` / `rmSync`）
- `root`：探针脚本所在项目根（默认 `ROOT`）
- `tmpdir`：返回临时根目录的函数（默认 `os.tmpdir`）
- `resolveElectronExecutable`：解析函数（默认真实实现）
- `run`：electron 子进程运行函数（默认 `spawnSync` 包装）

**探针行为保持不变**：仍用真实 Electron 验证 better-sqlite3（`require('electron')` + `require('better-sqlite3')` + `:memory:` 建表）；仍清除 `ELECTRON_RUN_AS_NODE`；成功判断仍基于 stdout 中的 `ABI_PROBE_OK`；`main` 中 prebuild-install → electron-rebuild 回退顺序不变；退出码和用户提示不退化。

## 四、新增测试

`green-resources-manager/src/tests/ensure-electron-native-cleanup.spec.ts`（8 例）——直接调用真实 `probeElectronAbi()`，通过可控文件系统与依赖注入覆盖：

1. `ABI_PROBE_OK` → 返回 true；探针脚本被删除；本调用 userData 递归删除；`ELECTRON_RUN_AS_NODE` 仍被清除。
2. stdout 为 `ABI_PROBE_FAIL` → 返回 false；两类临时产物均被删除。
3. `resolveElectronExecutable` 抛错 → 返回 false 并保留 `ABI_PROBE_FAIL` 提示；探针脚本删除；未删除任何不属于本调用的无关目录（哨兵目录保留）。
4. `run`/`spawn` 抛错 → 原异常语义保持（`toThrow`）；探针脚本与已创建 userData 均被删除。
5. `probePath` 删除失败 → 仍尝试删除 userData。
6. `userData` 删除失败 → 不改变已经得到的 ABI 结果（仍返回 true），且不阻止探针脚本清理。
7. 两次连续调用 → mkdtempSync 生成的临时目录互不冲突；每次只清理自己创建的目录。
8. 源码安全门禁 → 只删除 mkdtempSync 精确目录；无 `os.tmpdir()`/Temp 根递归删除；无 readdir/glob 批量扫描；无通配符删除；探针行为（`require('electron')` / `require('better-sqlite3')` / `ABI_PROBE_OK`）保留。

测试不启动真实 Electron、不访问真实 SaveData、不修改真实数据库；所有临时文件均在独立测试临时根 `grm-abi-cleanup-*` 中创建并清理。

## 五、验证结果（本轮真实命令输出）

| 门禁 | 结果 |
|---|---|
| `node --check scripts/ensure-electron-native.cjs` | exit 0 |
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| `npx vitest run src/tests/ensure-electron-native-cleanup.spec.ts` | 8 passed / 0 failed |
| `npx vitest run src/tests/electron-launcher.spec.ts` | 27 passed / 0 failed |
| `node scripts/ensure-electron-native.cjs` | exit 0（Electron 29.4.6；「尝试 prebuild-install(electron)」后「ABI 验证通过」） |
| `npm run test:run -- --silent=passed-only` | **280 files / 5608 passed / 4 skipped / 0 failed**，exit 0 |
| `npm run build` | exit 0，945 modules，5.82s |
| `git diff --check` | exit 0（仅既有 LF/CRLF 提示） |

说明：全量 `test:run` 的 `pretest:run` 自动执行 `npm rebuild better-sqlite3`，把运行 `ensure-electron-native.cjs` 后切换为 Electron ABI 的 better-sqlite3 恢复为 Node ABI；随后全量测试与真实 Node `require('better-sqlite3')` 打开 `:memory:` 建表成功（输出 `better-sqlite3 node-load-ok`），证明已回到 Node ABI，不存在未隔离操作。

### Temp 目录前后核对

| 项目 | 运行 `ensure-electron-native.cjs` 前 | 运行后 | 全量/构建后 |
|---|---|---|---|
| `grm-abi-probe-*` 数量 | 12 | 12 | 12 |
| 既有 `*-ud` 目录 | 12（全部保留） | 12（全部保留） | 12（全部保留） |
| 本调用新增临时目录残留 | 0 | 0 | 0 |
| 新式（非 `-ud`）grm-abi-probe 目录泄漏 | 0 | 0 | 0 |
| 项目根 `.grm-abi-probe-*.js` 残留 | 0 | 0 | 0 |

结论：即使用真实 Electron 成功执行探针（前后共两次 `probeElectronAbi()` 调用），也没有任何新临时目录残留；既有 12 个历史目录未被动过。

## 六、安全与范围

- 验收前 HEAD：`64efcba29e824ab8a2dc647f838f30bbea235d89`（验收后不变）。
- `origin.pushurl=DISABLED`、`push.default=nothing`；私人 backup 指向 `https://github.com/sukeyase/resourcemanage.git`。
- 真实数据库验收前后均为：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- `Backups` 为 670 files / 65863680 bytes；`pet-data.json` 不存在；`src/fun-ui` 既有脏子模块保留原样；桌宠冻结区零改动；未执行 npm install/npm ci。
- 实际修改文件：
  1. `green-resources-manager/scripts/ensure-electron-native.cjs`（+28 / -8）
  2. `green-resources-manager/src/tests/ensure-electron-native-cleanup.spec.ts`（新增，未跟踪）
  3. 本报告
  4. `deepseek-tasks/CURRENT-STATE.md`（增量同步）
- 既有 `green-resources-manager/src/fun-ui` 为长期脏子模块，仅保留、未处理。

## 七、明确声明

- **没有删除 12 个历史 `grm-abi-probe-*-ud` 目录**；它们全部保持原样。
- **没有进入 23A-14**（首页资源可用性与缺盘状态呈现）。
- **没有修改推荐引擎、性能测试或预算**；未触碰 `svc.query` 端到端预算契约。
- **没有 commit 或 push**；未创建仓库、未修改 remote；`origin.pushurl=DISABLED`、`push.default=nothing` 保持。
- 未修改 `electron-smoke.cjs`、`package.json`、lock；未 npm install/npm ci。
- 未修改 HomeView、GenericResourceView、App.vue、IPC、preload、数据库、迁移、Repository、StorageBinding、主题、桌宠。
- 未使用 `any` / `as any` / `unknown as` / `@ts-ignore` / `@ts-nocheck`。
- 未执行 reset / checkout / restore / clean / stash。

## 八、下一任务

等待 Codex 独立验收；通过后进入 **第23阶段｜首页资源可用性与缺盘状态呈现**（23A-14）。DeepSeek 不处理 GitHub、commit 或 push。
