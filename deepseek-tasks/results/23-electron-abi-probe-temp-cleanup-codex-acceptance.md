# 第23阶段｜Electron原生模块ABI探针临时目录清理修复 Codex 独立验收（ACCEPT-083）

验收日期：2026-08-23
结论：**通过。** `probeElectronAbi()` 已改为使用本次调用专属的 `mkdtempSync` 目录，并在成功、ABI失败、resolver失败、run异常及清理异常路径中精确清理自身产物；真实Electron探针执行前后均未新增 `grm-abi-probe-*` 残留。

## 一、代码与安全判断

- `userData` 只在真实 `mkdtempSync(path.join(tmpRoot, 'grm-abi-probe-'))` 成功后赋值，递归删除只作用于该返回路径，不扫描目录、不使用通配符、不删除Temp根。
- `probePath` 与 `userData` 使用两个独立清理保护块；任一清理失败不会阻止另一项，也不会覆盖ABI结果或run抛出的原始异常。
- 生产零参数调用保持兼容；真实Electron解析、`ELECTRON_RUN_AS_NODE`清除、`ABI_PROBE_OK`判断及prebuild/rebuild顺序均未改变。
- 新增8例测试实际经过独立临时文件系统和依赖注入，覆盖成功、失败、resolver异常、run异常、两类清理失败、连续调用和删除范围门禁；不是仅靠字符串存在断言。
- 系统Temp中12个历史 `grm-abi-probe-*-ud` 目录未被删除；本轮只保证新调用自行清理，不追溯清理旧目录。

## 二、Codex独立验证

| 门禁 | 结果 |
|---|---|
| `node --check scripts/ensure-electron-native.cjs` | exit 0 |
| `npx.cmd tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| cleanup + launcher 定向 | 2 files / 35 passed / 0 failed（8 + 27） |
| 真实 `node scripts/ensure-electron-native.cjs` | exit 0；Electron 29.4.6，prebuild-install后ABI验证通过 |
| Temp前后 | 同一组12个历史目录；项目根probe脚本0；新增残留0 |
| 标准全量 | 280 files / 5608 passed / 4 skipped / 0 failed，exit 0 |
| Node ABI恢复验证 | `better-sqlite3` 打开`:memory:`并建表成功 |
| `npm.cmd run build` | exit 0，945 modules，5.42s |
| `git diff --check` | exit 0；只有既有LF/CRLF提示 |

## 三、数据与Git安全

- 验收前HEAD：`64efcba29e824ab8a2dc647f838f30bbea235d89`。
- `origin.pushurl=DISABLED`、`push.default=nothing`；私人backup仍为 `https://github.com/sukeyase/resourcemanage.git`。
- 真实数据库前后均为 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F` / 446464 bytes / UTC `2026-08-23T08:43:58.4133014Z`。
- Backups为670 files / 65863680 bytes；`pet-data.json`不存在；`src/fun-ui`既有脏子模块和桌宠冻结区保持。
- 未修改package/lock、electron-smoke、IPC、数据库、推荐性能契约或23A-14文件；未执行npm install/npm ci。

## 四、放行

下一唯一任务为：**第23阶段｜首页资源可用性与缺盘状态呈现**。必须继续复用推荐命中的四态availability与现有StorageBinding/路径解析契约，不得在渲染阶段重新探测文件系统或回写资源路径。
