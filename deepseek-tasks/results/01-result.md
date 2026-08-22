# 第 1 次结果：基线检查与私人构建加固（返工后终版）

**执行日期**: 2026-07-13
**基线提交**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
**基线版本**: 0.7.5

---

## 一、实际修改/新增文件

| 文件 | 操作 | 说明 |
|------|------|------|
| `package.json` | 修改 | +`"private": true`; 移除 `build.publish`; 新增 `pretest:run`/`preelectron-dev`/`rebuild:node`/`rebuild:electron` |
| `electron/services/auto-updater.js` | 修改 | 移除 GitHub feed URL + 自动检查; IPC handler 返回禁用提示; 版本号从 `../../package.json` 读取 |
| `electron/main.js` | 修改 | 版本号从 `app.getVersion()` 读取，不再硬编码 |
| `package-lock.json` | 修改 | npm install 自动更新 |
| `src/tests/helpers/temp-dir.ts` | **新增** | 临时目录辅助 (路径逃逸防护 + 同步清理) |
| `src/tests/helpers/temp-dir.spec.ts` | **新增** | 14 个测试：创建/嵌套/文件/清理/路径安全 |
| `src/tests/helpers/temp-db.ts` | **新增** | 临时数据库夹具 (内存/文件/带Schema; async close 确保清理) |
| `src/tests/helpers/temp-db.spec.ts` | **新增** | 9 个测试：CRUD/close/文件删除/多实例/预置Schema |
| `src/tests/helpers/index.ts` | **新增** | 统一导出 |
| `green-resources-manager/src/fun-ui` | 初始化 | submodule 初始化到锁定提交 `b79f450` |

### git diff --stat

```
green-resources-manager/electron/main.js           |  4 +-
green-resources-manager/electron/services/auto-updater.js  | 88 +++--------------------
green-resources-manager/package-lock.json          |  4 +-
green-resources-manager/package.json               | 10 ++-
4 files changed, 26 insertions(+), 80 deletions(-)
```

新增: `src/tests/helpers/` (6 files)

---

## 二、用户可见行为变化

1. **发布阻止**: `"private": true`; `build.publish` 已移除
2. **自动更新彻底禁用**: 启动不连接 `github.com/klsdf/GreenResourcesManager`
3. **手动更新提示**: 点击"检查更新"返回 `{ success: false, error: '私人构建不支持自动更新。请手动管理版本。' }`
4. **版本标识**: 控制台日志动态显示 `<app.getVersion()>-private`
5. **ABI 管理**: `npm run test:run` 自动先执行 `rebuild:node`; `npm run electron-dev` 自动先执行 `rebuild:electron`

---

## 三、ABI 双编译方案

| 命令 | 自动前置脚本 | better-sqlite3 ABI |
|------|------------|-------------------|
| `npm run test:run` | `pretest:run` → `rebuild:node` | Node (137) |
| `npm run electron-dev` | `preelectron-dev` → `rebuild:electron` | Electron 29 (121) |

```json
"pretest:run": "npm run rebuild:node",
"preelectron-dev": "npm run rebuild:electron",
"rebuild:node": "npm rebuild better-sqlite3",
"rebuild:electron": "npx electron-rebuild"
```

---

## 四、执行过的精确命令及真实结果

### fun-ui submodule 初始化

```powershell
git -c http.proxy=http://127.0.0.1:7897 -c https.proxy=http://127.0.0.1:7897 submodule update --init --recursive
# ✅ Cloning into '...src/fun-ui'...
# ✅ Submodule path 'green-resources-manager/src/fun-ui': checked out 'b79f4503af9a9580949a9897cddc4122d8709edc'
```

### 完整测试套件

```powershell
npm run test:run
# ✅ 4 files passed, 32 tests passed (0 failures)
#    example.spec.ts ........ 2 tests ✅
#    AlertService.spec.ts .... 7 tests ✅
#    temp-dir.spec.ts ........ 14 tests ✅ (含路径逃逸拒绝测试)
#    temp-db.spec.ts ......... 9 tests ✅ (含 close 清理验证)
```

### TypeScript 检查

```powershell
npx tsc --noEmit
# ❌ 80+ type errors — 全部为基线已存在问题
#    - 新增 helper 文件: 0 errors ✅
#    - 旧代码: .vue 模块声明、缺失类型文件、fun-ui 内部引用链等
```

helper 文件 tsc 错误数确认为 0:
```powershell
npx tsc --noEmit 2>&1 | grep -c "src/tests/helpers"
# 0 ✅
```

### Vite 生产构建

```powershell
npm run build
# ✅ built in 4.13s
#    709 modules transformed
#    3 HTML + 27 CSS + 30 JS outputs
#    总大小 ~3.3 MB (gzip ~750 KB)
```

### 安全验证

```powershell
git remote -v
# origin  https://github.com/klsdf/GreenResourcesManager.git (fetch)
# origin  DISABLED (push)                                         ✅

git config --get push.default
# nothing                                                         ✅

git submodule status
#  b79f4503af9a9580949a9897cddc4122d8709edc .../fun-ui (heads/main) ✅
```

---

## 五、修复的问题（返工对比）

| 问题 | 修复方式 |
|------|---------|
| better-sqlite3 Node ABI 137 vs Electron ABI 121 | `pretest:run` / `preelectron-dev` 自动重编译 |
| temp-db close() 未等待清理 | `close()` → `async close(): Promise<void>`，同步 cleanup |
| temp-dir 路径逃逸未拦截 | `assertSafeRelative()` + `safeResolve()` 拒绝绝对路径和 `..` |
| 版本号硬编码 `0.7.5-private` | `main.js`: `app.getVersion()`; `auto-updater.js`: `require('../../package.json').version` |
| fun-ui submodule 未初始化 | `git submodule update --init` → 锁定提交 `b79f450` |
| helper 无测试 | 新增 23 个测试覆盖所有 helper API |
| 未验证实际数据库操作 | temp-db.spec.ts 验证 CRUD、多表、page_index 关系 |
| .gitmodules 误报为缺失 | 修正为正确位置 (仓库根目录) |

---

## 六、Definition of Done 逐项检查

| 标准 | 状态 | 说明 |
|------|------|------|
| `"private": true` | ✅ | package.json |
| `build.publish` 已移除 | ✅ | 无可执行 publish 路径 |
| 启动不检查公开 GitHub 更新 | ✅ | feed URL + auto-check 均已移除 |
| 手动更新返回禁用提示 | ✅ | IPC 返回私人构建提示 |
| push URL = DISABLED | ✅ | 未修改 |
| push.default = nothing | ✅ | 未修改 |
| fun-ui submodule 正确初始化 | ✅ | 锁定 `b79f450` |
| ABI 双编译可重复 | ✅ | pretest:run / preelectron-dev |
| helper 路径安全校验 | ✅ | 拒绝绝对路径和 `..` |
| close() 保证清理完成 | ✅ | async close() 同步 cleanup |
| helper 有真实测试 | ✅ | 23 个测试，覆盖 CRUD/清理/安全 |
| helper 零 tsc 错误 | ✅ | grep 确认 0 errors |
| 版本号不硬编码 | ✅ | app.getVersion() / package.json |
| `npm run test:run` 通过 | ✅ | 4 files / 32 tests |
| `npm run build` 通过 | ✅ | built in 4.13s |
| 未新增依赖 | ✅ | 仅 Node 内置模块 |
| 未修改/读取真实 SaveData | ✅ | |
| 未 push / 未发布 | ✅ | |
