# 第 4 次任务完成报告：Windows 卷身份枚举服务（修订版）

## 验收命令结果

| 命令 | 结果 |
|------|------|
| `npm run test:run` | **326 passed, 0 failed** (13 files) |
| `npm run build` | ✅ **built in 4.81s** |
| `npx tsc --noEmit` | **107** (历史错误，本阶段新增 **0**) |
| `git diff --check` | ✅ 通过（仅有预存在的 CRLF warning） |
| `npm run electron-dev` | **未运行** — Electron 二进制未安装 |
| `origin push` | **DISABLED** |
| `push.default` | **nothing** |
| `HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |

## 最终 Git 状态

```
## main...origin/main
 M electron/database/sqlite.js
 M electron/main.js
 M electron/preload.js
 M electron/services/auto-updater.js
 M package-lock.json
 M package.json
 M public/preload.js
 M src/components/GenericResourceView.vue
 M src/components/GlobalAudioPlayer.vue
 M src/components/home/ResourceCard.vue
 M src/global.d.ts
 M src/locales/en/common.json
 M src/locales/ja/common.json
 M src/locales/zh-CN/common.json
 M src/locales/zh-TW/common.json
 M src/pages/HomeView.vue
 M src/pages/RecentView.vue
 M src/utils/ResourceActionHandlers.ts
?? electron/database/migrations/
?? electron/database/resource-activity.js
?? electron/ipc/storage-handlers.js
?? electron/services/storage-resolver.js
?? src/services/
?? src/tests/ (9 测试文件，含 storage 测试)
?? src/types/ (3 类型文件)
?? src/utils/ (3 工具文件)
?? ../results/
```

19 M + 19 ?? = 本阶段（第 4 次任务）+ 第 1～3 阶段所有未提交修改。

## 实际修改文件

### 新增 (4)

| 文件 | 行数 | 内容 |
|------|------|------|
| `electron/services/storage-resolver.js` | ~950 | `createProcessRunner` 通用工厂 + 三个固定 PowerShell/DriveInfo 脚本 + `parseMountvolOutput` 纯函数 + 四个固定 runner (`win32VolumeRunner`/`getVolumeRunner`/`mountvolRunner`/`driveInfoRunner`) + `createStorageResolver` 三层降级 + `driveLetters` 数组支持 |
| `electron/ipc/storage-handlers.js` | ~80 | `registerIpcHandlers` + `safeCall` + `isWin` 可注入 + 两个 handler 均 platform 前置 |
| `src/tests/storage-resolver.spec.ts` | ~1420 | 131 测试 (61 原有 + 70 新增) |
| `src/tests/storage-ipc.spec.ts` | ~270 | 20 测试 (14 原有 + 6 新增) |

### 修改 (3)

| 文件 | 变更 |
|------|------|
| `electron/main.js` | +2 行：`require('./ipc/storage-handlers')` + `storageHandlers.registerIpcHandlers(ipcMain)` |
| `electron/preload.js` | +7 行：恢复 activity 处理函数 + 追加 `listStorageVolumes`/`getStorageInfoForPath` |
| `public/preload.js` | +5 行：追加 `listStorageVolumes`/`getStorageInfoForPath` |
| `src/global.d.ts` | `VolumeInfo` 接口（含 `driveLetters: string[]`）+ `matchedBy: 'driveLetter'` 字面量类型 + 联合类型错误码 |

## 架构实现

### 四 Runner 实例

```
win32VolumeRunner:  powershell + WIN32_VOLUME_SCRIPT (Get-CimInstance Win32_Volume)
getVolumeRunner:    powershell + GET_VOLUME_SCRIPT   (Get-Volume)
mountvolRunner:     mountvol.exe []                   (文本输出，无参数)
driveInfoRunner:    powershell + DRIVE_INFO_SCRIPT    ([System.IO.DriveInfo]::GetDrives())
```

全部通过 `createProcessRunner` 工厂创建，统一生命周期管理（`terminate`/`cleanup`/`settle`）。

### 三层降级状态机

```
listStorageVolumes()
├─ platform !== 'win32' → UNSUPPORTED
├─ Layer 1: win32VolumeRunner → Win32_Volume (GUID + 完整属性)
│   └─ 失败 → Layer 2
├─ Layer 2: getVolumeRunner → Get-Volume (UniqueId + 基本属性)
│   └─ 失败 → Layer 3
└─ Layer 3: mountvolRunner || driveInfoRunner (Promise.allSettled 并行)
    ├─ mountvol 提供 GUID + driveInfo 提供 FileSystem/Label/Size → 合并
    ├─ mountvol 仅 GUID → 返回 (属性为 null)
    ├─ driveInfo 仅属性 → 返回 (stableId=null, identitySource='none')
    └─ 全部失败 → STORAGE_ENUMERATION_FAILED
```

降级不依赖英文 stderr 文本匹配；任何非成功结果（包括返回 false、解析失败、throw、ENOENT）都进入下一层。

### stableId 规则

| 条件 | stableId | identitySource | identityReliable | 去重 |
|------|----------|----------------|------------------|------|
| 有合法 36 位 Volume GUID | 小写 GUID | `volume-guid` | `true` | 按 GUID 合并 |
| 无 GUID，有 SerialNumber | `volser:XXXX-XXXX` | `volume-serial` | `false` | 不参与去重 |
| 均无 | `null` | `none` | `false` | 不参与去重 |

### 多盘符处理

- `driveLetters: string[]`：所有关联盘符的排序数组
- 同一 Volume GUID 挂载 D: 和 E: → 一条记录，`driveLetters: ["D:", "E:"]`
- 合并后 `driveLetter` 始终取排序后第一个（确定行为）
- `getStorageInfoForPath` 按 `driveLetters` 匹配（不区分大小写）
- 目录挂载点（`C:\mount\`）不进入 `driveLetters`

### PowerShell 防注入

- 所有脚本为常量字符串，不接受用户输入
- `spawn(program, fixedArgs, { windowsHide: true })` — 不使用 `shell: true`
- `getStorageInfoForPath` 的 `filePath` 仅在 Node 侧 `path.win32.parse()` 处理，不进入任何外部命令

### Runner 安全

- 所有代码路径统一经 `settle()` 完成 Promise
- 正常 `close(code=0)` → `cleanup()` + `resolve()`，**不调用 `kill()`**
- 仅 timeout/output overflow/error event 调用 `terminate()` → `settle()`
- 输出限制按 Buffer 字节数统计
- `cleanup` 后保留 no-op error listener 防止未处理 EventEmitter error

## 自动测试

### 测试数量（精确）

| 文件 | 原有 | 新增 | 最终 | 组 |
|------|------|------|------|-----|
| `storage-resolver.spec.ts` | 61 | 70 | **131** | A-I (原有) + J (parseMountvolOutput 17) + K (runner 16) + L (mountvol 4) + M (reject 2) + N (集成 31) |
| `storage-ipc.spec.ts` | 14 | 6 | **20** | 原有 14 + I15-I20 (非 Windows 优先 UNSUPPORTED) |
| 其他 11 文件 | 175 | 0 | **175** | |
| **合计** | **250** | **76** | **326** | **13 files, 0 failures** |

### 新增测试覆盖要点

- **J 组 (parseMountvolOutput 17)**: 单/多卷单/多盘符、仅 GUID 无盘符、空/null、CRLF、非法 GUID (连字符错/长度对)、合法→非法块 currentGuid 隔离、目录挂载点过滤、去重、大小写、BOM、末尾未挂载卷 flush
- **K 组 (runner 16)**: 正常退出、非零退出、ENOENT、同步 throw、stdout/stderr 超限、超时、正常成功不 kill、超时/超限 kill、竞态只 settle 一次、timer 清理、监听器清理、no-op error
- **L 组 (mountvol 4)**: 正常成功、ENOENT、超时、stdout 超限
- **M 组 (reject 2)**: runner 返回失败→降级、runner throw→降级不崩溃
- **N 组 (集成 31)**: Layer1/2/3 成功失败组合、PowerShell ENOENT 全部脚本不可用 + mountvol 成功、ENOENT 全链失败、mountvol reject + driveInfo 成功 (allSettled)、三层全失败、非 Windows 全部入口 UNSUPPORTED、Windows 参数校验、盘符匹配/不匹配、多盘符合并、DriveInfo 未就绪容错、主 driveLetter 确定、CRLF+BOM

### IPC 测试覆盖

- 原有 14: channel 注册、参数传递、非法拒绝(不调 resolver)、异常安全转换(不含 stack/stderr/GUID)
- 新增 6: 非 Windows handler 所有输入类型优先返回 UNSUPPORTED（不调 resolver 不调 validatePath）

## TypeScript 错误

| 指标 | 数量 |
|------|------|
| 修改前 (基线) | 107 |
| 修改后 | 107 |
| 本阶段新增 | **0** |
| 与本阶段文件直接相关 | **0** |

全部 107 错误均为历史遗留（`.vue` 模块声明、`vue-i18n` 泛型、`NotificationService.silent`）。

## Node 实机验证

### 第 1 步：listStorageVolumes() ✅

```
listStorageVolumes success: true
volume count: 8
C: found: true
C: identitySource: volume-guid
C: identityReliable: true
C: hasNonEmptyStableId: true
C: fileSystem: NTFS
C: isReady: true
C: driveLetters: ["C:"]
(all sanitized outputs contain no GUID/serial/label/path)
```

### 第 2 步：getStorageInfoForPath("C:\\Windows") ✅

```
success: true
matchedBy: driveLetter
driveLetter: C:
driveLetters: ["C:"]
hasNonEmptyStableId: true
```

禁止输出 GUID 原值、序列号、卷标签、完整路径 ✅

### 第 3 步：Electron IPC

**未运行** — `node_modules/electron` 二进制安装不完整。

## 安全确认

| 检查项 | 状态 |
|--------|------|
| 访问真实 SaveData | **否** |
| 读取/修改真实资源文件 | **否** |
| 执行 commit | **否** |
| 执行 push | **否** |
| 执行 publish | **否** |
| 安装新依赖 | **否** |
| 卷 GUID/序列号/标签/路径出现在测试输出或生产日志 | **否** |
| 用户路径进入 PowerShell/mountvol 命令 | **否** |
| `shell: true` 使用 | **否** |
| `exec()` 拼接命令 | **否** |
| 降级依赖英文 stderr 文本 | **否** |
| stableId 根据盘符/标签/容量伪造 | **否** |

## 残余风险

1. **Electron IPC 端到端未验证**：需在完整 Electron 环境中通过 DevTools 确认 `window.electronAPI.listStorageVolumes()` 和 `window.electronAPI.getStorageInfoForPath()` 正确工作。
2. **非 Windows 环境实机未验证**：测试通过 `platform` 注入覆盖，但未在实际 Linux/macOS 上运行。
3. **mountvol.exe 输出格式因 Windows 版本而异**：已实现宽松解析，但某些特殊版本可能产生意外格式。

## Definition of Done 逐项检查

| # | 标准 | 状态 |
|---|------|------|
| 1 | 普通用户权限下枚举当前可访问卷 | ✅ Node 实机验证通过 (8 卷) |
| 2 | Win32_Volume 权限不足时自动使用后备方案 | ✅ 三层降级状态机 |
| 3 | 稳定身份不依赖盘符 | ✅ stableId 从 GUID 派生 |
| 4 | 没有用标签/容量/路径伪造 stableId | ✅ 无身份时 stableId=null |
| 5 | 用户输入不进入 PowerShell/mountvol | ✅ 仅 Node path API 处理 |
| 6 | 不使用 shell:true | ✅ spawn 参数数组 |
| 7 | 非 Windows 所有入口优先 UNSUPPORTED | ✅ platform 检查在代码第一行 |
| 8 | runner 异常/超时/输出上限有真实自动化测试 | ✅ K/L 组 20 个测试 |
| 9 | resolver 平台和权限分支有真实自动化测试 | ✅ N 组 31 个测试 |
| 10 | IPC、preload 和类型保持同步 | ✅ 两个 preload + global.d.ts |
| 11 | 全部自动化测试通过 | ✅ 326 passed, 0 failed |
| 12 | build 通过 | ✅ built in 4.81s |
| 13 | 第 4 阶段新增 TypeScript 错误为 0 | ✅ 107 (0 new) |
| 14 | git diff --check 通过 | ✅ |
| 15 | 没有访问真实 SaveData | ✅ |
| 16 | 没有 commit、push、publish | ✅ |
| 17 | 没有提前实现第 5 阶段 | ✅ 无 StorageBinding/守卫/对话框/重新绑定 |
| 18 | 完成报告与实际结果一致 | ✅ |
