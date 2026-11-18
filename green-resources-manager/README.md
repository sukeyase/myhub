# myhub 应用目录

myhub（我的仓库）0.1.0 的 Vue/Electron 应用源码位于本目录。仓库默认分支包含完整源码，普通开发无需任务激活或内部验收目录。

## 准备与启动

本轮使用 Node.js 24、Electron 45.3.3、better-sqlite3 13.2.0 和 SQLite 3.54.1 验证。当前 SQLite 驱动采用 Node-API，同一份匹配平台和架构的驱动已在 Node 24 与 Electron 45 下验证，不需要因二者切换反复重建。

从仓库根进入 `green-resources-manager` 后安装锁定依赖并启动。

```powershell
npm ci
npm run electron-dev
```

启动器会检查原生驱动，并启动 Vite 和 Electron。仅调前端可运行 `npm run dev`。启动选项见 `node scripts/electron-dev.cjs --help`。

开发或测试前保护自己的 `SaveData`、`Backups` 和媒体文件。测试使用独立临时目录，勿让测试连接个人资料。

## 检查与测试

```powershell
node node_modules/typescript/bin/tsc --noEmit
npm run build
npm run test:portable
```

TypeScript 项目检查与 Vite 的 Vue 编译相互补充。三类测试按实际前提使用。

- 可移植组合 `test:portable` 执行普通单元和集成规格。配置排除六份依赖历史证据的规格和五份独立 Windows 原生规格。本次 Windows 机器另对 `packaged-linux-config-overlay.spec.ts` 使用显式排除，原因是其 Linux 符号链接夹具无法在当前权限下创建。
- Windows 原生层 `npm run test:windows-native` 仅在 Windows 执行，使用受控的文件系统与恢复夹具。平台无法提供的符号链接和目录重命名能力会按规格标明跳过。
- 历史证据与构建产物层分别为 `npm run test:historical`、`npm run test:artifacts`，需对应证据或已生成的产物。它们的前提见 [测试分层](docs/testing-layers.md)，不作为普通启动的前提。

本次完整 Windows 可执行组合使用下面的命令。`test:run` 仍保留旧的原生重建前置脚本，当前已验证的 Node-API 环境使用上述分层入口即可。

```powershell
node node_modules/vitest/vitest.mjs run --config vitest.portable.config.js --exclude src/tests/packaged-linux-config-overlay.spec.ts
```

## 构建 Windows 安装版和便携版

```powershell
npm run build:game-process-tracker
npm run build
node --require ./scripts/electron-builder-nsis-compat.cjs ./node_modules/electron-builder/cli.js --win --x64 --publish never --config.npmRebuild=false --config.nodeGypRebuild=false
```

构建器使用清单锁定的 Electron，默认输出在 `dist-electron/v0.1.0`。本机已有经验证的 Electron 分发时，可显式传入 `--config.electronDist=<目录>`。输出目录可用 `--config.directories.output=<目录>` 指定。不会自动创建 GitHub Release 或上传 EXE。

当前 Windows 产物命名为 `myhub_Setup_0.1.0.exe` 与 `myhub_Portable_0.1.0.exe`。构建成功和实际安装验收分别记录，覆盖范围见 [验收状态](docs/release-status.md)。

## 使用说明与来源

[使用说明](docs/user-guide.md) · [当前源码与素材说明](docs/source-ownership.md) · [本地 HTTP 接口状态](docs/local-http-api.md)

myhub 自有代码使用根目录 MIT。第三方组件、角色与素材分别保留其许可证和权利说明，见根目录 NOTICE。
