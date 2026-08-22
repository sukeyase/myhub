# 第 6 次任务完成报告：异步文件夹候选扫描器（第二次修复版）

**修复日期**: 2026-07-24  
**修复轮次**: 第二轮（歧义扩展名 + 参数校验）

## 验收命令结果

| 命令 | 结果 |
|------|------|
| `npm run test:run`（第 1 次） | **668 passed, 0 failed, 1 skipped** (27 files) |
| `npm run test:run`（第 2 次） | **668 passed, 0 failed, 1 skipped** (27 files) |
| `npx vitest run src/tests/import-scanner.spec.ts --reporter=dot` | **109 passed, 1 skipped** (1 file) |
| `npm run build` | ✅ **built in 4.03s** |
| `npx tsc --noEmit --pretty false` | 退出码 **2**，全部为**历史遗留诊断**，**Phase 6 新增 0** |
| `node --check` ×5 JS 文件 | ✅ 全部通过 (import-scanner.js, import-scanner-handlers.js, electron/preload.js, public/preload.js, electron/main.js) |
| `git diff --check` | ✅（仅预存在的 CRLF warning） |
| `origin.pushurl` | **DISABLED** |
| `push.default` | **nothing** |
| `HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` |

## 本轮修复内容

### 一、修复 suggestedResourceType 歧义扩展名判断

**问题**：`.exe`、`.bat` 被固定映射为 `game`，但实际同时被 `software` 接受。`.pdf` 被固定映射为 `novel`，但实际同时被 `manga` 接受。

**修复**：
- 重写扩展名映射系统。从各资源类型 `acceptedExtensions` 构建反向索引，自动计算歧义集合。
- 被两个或更多具体资源类型同时接受的扩展名一律返回 `null`。
- 计算歧义时排除 `other` 类型的 `*`（否则所有扩展名都会歧义）。
- 歧义扩展名集合由 `buildAmbiguousSet()` 在模块加载时预计算。
- 无歧义映射表 `UNAMBIGUOUS_EXTENSION_TO_TYPE` 由 `buildUnambiguousMap()` 计算。

**歧义扩展名确认**（至少以下返回 null）：

| 扩展名 | 歧义来源 |
|--------|----------|
| `.exe` | game + software |
| `.bat` | game + software |
| `.pdf` | novel + manga |
| `.zip` | game + software + manga |
| `.rar` | game + software + manga |
| `.7z` | game + software + manga |
| `.tar` | game + software |
| `.gz` | game + software |
| `.tar.gz` | game + software |
| `.bz2` | game + software |
| `.tar.bz2` | game + software |
| `.xz` | game + software |
| `.tar.xz` | game + software |

**无歧义类型确认**：

| 扩展名 | 资源类型 |
|--------|----------|
| `.webm` | video |
| `.mp3` | audio |
| `.cbz` | manga |
| `.msi` | software |
| `.epub` | novel |
| `.cbr` | manga |
| `.swf` | game |
| `.lnk` | game |
| `.dmg` | software |
| `.app` | software |
| `.apk` | software |
| `.sh` | software |
| 所有图像/视频/音频/网站/小说扩展名 | 对应唯一类型 |

### 二、补齐 validateScanOptions 参数校验

**新增 `validateExtensionElement()` 函数**：
- 每个元素必须是 string 类型。
- trim 后不得为空。
- 合法特殊标记：`*`、`<folder>`。
- 普通扩展名必须以 `.` 开头且至少还有一个字符。
- 未知但格式合法的扩展名（如 `.xyz`）允许通过，作为扫描过滤条件。

**新增 `recursive` 参数校验**：
- 未提供时默认 `true`（通过 `resolveRecursive()` 函数）。
- 提供时必须严格为 `boolean` 类型。
- `'false'`、`0`、`null`、`{}`、`1`、`'true'` 等非法值返回 `INVALID_RECURSIVE`。

**matchesExtension 防御性加固**：
- 非数组 `extensions` 返回 `false` 而非抛 TypeError。
- 非 string 元素安全跳过。

### 三、新增测试明细

#### 歧义扩展名测试 (getSuggestedResourceType)
- `.exe` 返回 null（game + software 歧义）
- `.bat` 返回 null（game + software 歧义）
- `.pdf` 返回 null（novel + manga 歧义）
- `.zip`/`.rar`/`.7z`/`.tar`/`.gz`/`.tar.gz` 返回 null（多类型歧义）
- `.webm` → video、`.mp3` → audio、`.cbz` → manga、`.msi` → software、`.epub` → novel、`.jpg` → single-image、`.mp4` → video、`.url` → website
- 未知扩展名返回 null
- `AMBIGUOUS_EXTENSIONS` 集合完整性断言
- `UNAMBIGUOUS_EXTENSION_TO_TYPE` 映射断言

#### 参数校验测试 (validateScanOptions / validateExtensionElement)
- extensions 必须是数组
- extensions 不能为空数组
- 拒绝 extensions 包含 `[123]`、`[null]`、`[{}]`、`['']`、`['   ']`、`['.mp3', 123]`
- `recursive` 为 `'false'`/`0`/`null`/`{}`/`1`/`'true'` → `INVALID_RECURSIVE`
- `recursive` 未提供 → 通过验证
- `recursive: true`/`false` → 通过验证
- validateExtensionElement 各边界值独立测试

#### scanImportCandidates 参数错误测试
- 所有非法 extensions 组合 → `INVALID_EXTENSIONS`（在文件系统访问前）
- 所有非法 recursive 值 → `INVALID_RECURSIVE`
- 不允许 SCAN_ERROR 吞掉参数错误

### 四、保留的已有测试

所有递归契约、符号链接 mock、权限错误 mock、禁止同步递归 spy、IPC 契约、preload 一致性、旧 API 兼容测试全部保留并通过。

## 修改文件

### 生产代码
| 文件 | 操作 | 变更内容 |
|------|------|----------|
| `electron/services/import-scanner.js` | 修改 | 歧义扩展名计算、validateScanOptions 扩展、recursive 校验、matchesExtension 防御 |

### 测试代码
| 文件 | 操作 | 变更内容 |
|------|------|----------|
| `src/tests/import-scanner.spec.ts` | 修改 | 歧义扩展名测试、参数校验测试、recursive 校验测试、扩展名元素测试 |

### 未修改
| 文件 | 说明 |
|------|------|
| `electron/ipc/import-scanner-handlers.js` | 无需修改，IPC 层委托验证给服务层 |
| `electron/preload.js` | 无需修改，API 契约未变 |
| `public/preload.js` | 无需修改，API 契约未变 |
| `src/global.d.ts` | 无需修改，接口类型未变 |
| `src/types/batch-import.ts` | 无需修改 |

## 全量测试明细

### 全部 27 个测试文件

| 文件 | 测试数 |
|------|--------|
| preload-contract | 2 |
| storage-resolver | 131 |
| storage-ipc | 20 |
| resource-table-map | 17 |
| example | 2 |
| import-scanner | 109 (+ 1 skipped) |
| achievement-utils | 6 |
| migration-runner | 65 |
| storage-binding-model | 22 |
| migration-002 | 17 |
| generic-resource-folder-guard | 10 |
| storage-guard | 60 |
| storage-guard-coordinator-integration | 3 |
| global-audio-player-guard | 28 |
| media-playback-entry-guard | 11 |
| resource-activity | 24 |
| home-recommendations | 9 |
| resource-detail-entry | 12 |
| storage-ipc-binding | 12 |
| helpers/temp-db | 9 |
| audio-play-confirmation | 62 |
| insert-drive-dialog | 12 |
| resource-route-reference | 7 |
| storage-binding-repository | 5 |
| sqlite-production | 14 |
| AlertService | 36 |
| example tests (from vitest) | 4 |

**总计**: **668 passed, 0 failed, 1 skipped** (27 files)

## TypeScript 诊断分类

| 分类 | 文件 | 错误数 |
|------|------|--------|
| 历史: `src/types/audio` 模块缺失 | audio composables | 4 |
| 历史: `src/types/video` 模块缺失 | video composables | 5 |
| 历史: `src/types/image` 模块缺失 | image composables | 1 |
| 历史: `src/types/novel` 模块缺失 | novel composables | 2 |
| 历史: `useResourceFilter` 类型错误 | useResourceFilter.ts | ~12 |
| 历史: Game composable 类型错误 | game composables | ~5 |
| 历史: Image composable 类型错误 | image composables | ~4 |
| 历史: `locales/index.ts` 类型 | locales/index.ts | 1 |
| 历史: `NotificationService.silent` | NotificationService.ts | 4 |
| 历史: `createResourcePage` 类型 | createResourcePage.ts | 1 |
| **Phase 6 新增** | — | **0** |

tsc 退出码: **2**（全部为历史遗留，Phase 6 未引入新错误）

## ImportScanOptions 最终结构

```ts
interface ImportScanOptions {
  rootDir: string          // 扫描根目录
  strategy: 'all-files' | 'folders-as-resources' | 'launcher-candidates'
  extensions: string[]     // 非空数组，每个元素必须是 string（特殊值: *, <folder>）
  recursive?: boolean      // 默认 true，提供时必须为严格 boolean
}
```

## ImportCandidate 最终结构

```ts
interface ImportCandidate {
  absolutePath: string           // 规范化绝对路径
  relativePath: string           // 相对根目录路径，不逃逸
  kind: 'file' | 'folder'
  name: string
  extension: string              // 小写，含 '.' 前缀。文件夹为 ''
  suggestedResourceType: string | null  // 歧义或未知为 null
  warning: null                  // 始终为 null（警告记录在顶层 warnings）
}
```

## 三种扫描策略最终语义

| 策略 | recursive: true（默认） | recursive: false |
|------|----------------------|------------------|
| `all-files` | 完整递归扫描所有匹配文件 | 仅扫描根目录直接子项 |
| `launcher-candidates` | 完整递归扫描所有匹配文件 | 仅扫描根目录直接子项 |
| `folders-as-resources` | 始终仅扫描直接子项（忽略 recursive） | 始终仅扫描直接子项 |

## `*` 和 `<folder>` 匹配规则

- `*`：匹配任何非目录项（文件）。
- `<folder>`：匹配目录。
- 两者互不重叠，`*` 不匹配目录，`<folder>` 不匹配文件。
- 两者作为 extensions 元素时通过 validateExtensionElement 校验。

## IPC 信息

| 属性 | 值 |
|------|-----|
| IPC 通道名 | `scan-import-candidates` |
| 参数 | `ImportScanOptions` 对象 |
| 返回 | `{ success: true, candidates: ImportCandidate[], warnings: ImportWarning[] }` 或 `{ success: false, code: string, message: string }` |
| 错误码 | `INVALID_OPTIONS`, `INVALID_ROOT_DIR`, `INVALID_STRATEGY`, `INVALID_EXTENSIONS`, `INVALID_RECURSIVE`, `ROOT_NOT_FOUND`, `ROOT_PERMISSION_DENIED`, `ROOT_ERROR`, `NOT_A_DIRECTORY`, `SCAN_ERROR`, `IPC_ERROR` |

## Preload API 名称

| API | 说明 |
|-----|------|
| `scanImportCandidates(options)` | 新异步扫描 API |
| `searchMatchingFiles(rootDir, extensions)` | 旧 API（兼容保留） |

两个 preload (`electron/preload.js`, `public/preload.js`) 和 `src/global.d.ts` 契约一致。

## 无权限目录处理

- 子目录 `readdir` 抛出 `EACCES` 或 `EPERM` → 记录 `PERMISSION_DENIED` warning，继续扫描
- Warning 不含绝对路径、堆栈或原始系统错误码
- 同级可访问目录的候选不丢失
- 根目录本身权限失败 → 返回 `ROOT_PERMISSION_DENIED` 公开错误码，不暴露内部堆栈
- 其他读取错误（如 `EIO`）→ 记录 `READ_DIR_ERROR` warning，整批不失败

## 符号链接处理

- 所有 entry 先调用 `isSymlink()` 检查
- 符号链接一律不加入候选、不递归
- 每个链接记录一次 `SYMLINK_SKIPPED` warning（脱敏相对路径）
- 使用 `realpath` + `visited` Set 双重防止符号链接循环
- 真实符号链接测试在 Windows 上使用 `it.skip` 显式跳过（权限限制）
- Mock 驱动的符号链接跳过、不递归、循环防护测试稳定通过

## 旧 API 兼容方式

- `searchMatchingFiles(rootDir, extensions)` 保留在 `import-scanner.js` 导出中
- 旧 API 继续使用其现有同步实现（`fs.readdirSync`/`fs.statSync`/`fs.existsSync`）
- 新扫描路径不使用任何同步递归 API（运行时 spy 测试验证）
- 两个 preload 都同时暴露新旧两个 API

## 临时测试目录使用

- 所有集成测试使用 `os.tmpdir()` 下随机目录名 `grm-test-scanner-*`
- `afterEach` 使用 `fs.rmSync({ recursive: true, force: true })` 清理
- 不访问真实 SaveData 或用户目录

## 安全配置

| 配置 | 值 |
|------|-----|
| origin.pushurl | DISABLED |
| push.default | nothing |
| HEAD | 4643cb00e9717c13cdae53de51c5aa62c31c86a2 |
| 禁止 commit/push/publish/PR | ✅ 已保持 |
| 不访问真实 SaveData | ✅ 已保持 |

## 尚未验证或存在限制

1. **真实 Windows 符号链接测试**：使用 `it.skip` 显式跳过（需要管理员权限创建符号链接）。Mock 测试完整覆盖跳过、不递归和循环防护。
2. **真实 Windows 受保护目录测试**：使用 mock `fs.promises.readdir` 覆盖 EACCES/EPERM/EIO，不访问真实受保护目录。
3. **全量 tsc --noEmit**：退出码 2，全部为历史遗留错误（audio/video/image/novel 类型模块缺失、useResourceFilter 类型、locales、NotificationService 等），Phase 6 新增 0 个 TypeScript 错误。
4. **Electron 手工验证**：未运行（本阶段不要求修改 UI 或对话框，仅 scanner 服务和 IPC）。
5. **本阶段不涉及**：批量导入对话框、文件夹模型、收藏功能、推荐功能、导入对话框、资源保存流程。

## Definition of Done

- [x] 已实现歧义扩展名正确返回 null（`.exe`/`.bat`/`.pdf`/压缩包）
- [x] 已实现无歧义扩展名正确推荐
- [x] 已实现 extensions 参数逐元素验证
- [x] 已实现 recursive 参数严格 boolean 验证
- [x] 未提供 recursive 时默认 true
- [x] 非法参数在访问文件系统前返回公开错误码
- [x] matchesExtension 不因非法输入抛 TypeError
- [x] 测试覆盖歧义扩展名、参数校验、误输入边界
- [x] 保留 recursive、权限错误、符号链接、spy 和旧 API 兼容测试
- [x] 旧 API searchMatchingFiles 仍存在并兼容
- [x] 未修改导入对话框、资源保存流程
- [x] `npm run test:run` 连续两轮 668 passed, 0 failed
- [x] `npm run build` 通过
- [x] `npx tsc --noEmit` Phase 6 新增错误为 0
- [x] 修改过的 Electron JS 全部通过 `node --check`
- [x] `git diff --check` 通过
- [x] HEAD 保持 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
- [x] origin.pushurl: DISABLED, push.default: nothing
- [x] 未 commit、未 push、未 publish、未 PR
- [x] 未开始第七阶段
