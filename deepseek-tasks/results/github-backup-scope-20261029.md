# GitHub 备份范围审查（2026-10-29）

## 结论

本审查只覆盖指定的 APP worktree：`P/.grm-workspaces/refresh-a7fb42f-20261017`，生产代码位于其 `green-resources-manager/` 子目录。外层 `P` 根仓库、旧 checkout、Node 镜像和 QA 工作区不是本次备份源；不做同步。

APP 是独立 Git worktree，仓库根为 `.grm-workspaces/refresh-a7fb42f-20261017`，分支为 `codex/refresh-20261017`。外层 `P` 是另一个 `main` 仓库，`P/green-resources-manager/` 是由外层仓库跟踪的旧源目录（该目录本身没有 `.git`）。两边并非同一工作树：APP 代码子树有 2,281 个已跟踪路径；外层旧源有 1,619 个。旧源含 10 个带日期的 `configs/pages/*.json.backup.*` 文件，APP 子树没有这些文件。不要从旧源覆盖、补齐或同步 APP。

## 建议备份白名单

以 APP worktree 为根，仅纳入经过阶段审查的应用源和项目配置：

- `green-resources-manager/src/**`，包括 `src/tests/**`、界面、资源、语言文件和所需第三方许可材料。
- `green-resources-manager/electron/**`
- `green-resources-manager/shared/**`
- `green-resources-manager/configs/**`
- `green-resources-manager/mods/**`
- `green-resources-manager/public/**`（静态资源、主题、图标）
- `green-resources-manager/scripts/**`、`green-resources-manager/tests/**`、`green-resources-manager/prototypes/**`
- `green-resources-manager/docs/**`，以及应用根的 `package.json`、`package-lock.json`、`index.html`、`pet.html`、`vite.config.js`、`tsconfig.json`、`vitest*.config.js`、`.gitignore`、`README.md`、`CHANGELOG.md`。
- APP worktree 根的 `LICENSE`、`README.md`、`README_EN.md` 和 `docs/**` 可按同一备份的文档范围纳入。根下 `deepseek-tasks/archive/**` 是归档资料，不属于应用源码白名单；如需备份，须作为单独的文档范围明确列出。

这是一份路径白名单，不代表已审完每个变更文件。APP 子树在检查时有 301 个变更条目：`src` 245、`public` 33、`electron` 14、`scripts` 8、应用根 1。计数是在主任务完成本轮暂存前观察的，不能当作暂存区计数或阶段验收结果。

## 排除范围与误加入风险

- 整个 `qa/**` 必须排除。检查时有 334 个未跟踪 QA 路径，包括 14 个数据库文件、70 个 `SaveData/` 路径、4 个 `Backups/` 路径、62 个 JSON、72 个图像和 176 个 Chromium 条目；它们位于应用目录之外。只检查了状态路径和元数据，未打开任何 SaveData、Backups 或数据库内容。
- 排除 `green-resources-manager/node_modules/`、`dist/`、`dist-electron/`、`build/`、`coverage/`、`.cache/`、日志、临时 PID、npm 缓存和下载/运行目录。`node_modules` 当前是 junction；不跟随它打包。
- 应用 `.gitignore` 中的 `SaveData`、`Backups/` 规则只作用于 `green-resources-manager/` 子树，不覆盖 worktree 根的兄弟目录 `qa/`。因此 `git add -A` 指向整个 APP worktree 会把 QA 运行数据列为候选；应只暂存白名单路径。
- `green-resources-manager/src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/ruffle.exe` 为 24.62 MiB，Electron 游戏启动代码引用它，打包过滤测试也保留运行文件；它是大体积运行依赖，当前已跟踪。`setup.msi` 为 9.38 MiB；`package.json` 的打包过滤明确排除该 MSI。两者都已在当前仓库历史中跟踪；本审查没有改历史或删除文件。新暂存范围不应引入额外下载副本。

## 敏感项检查

- APP 已跟踪路径名中没有发现 `SaveData/`、`Backups/`、数据库/SQLite、`.env`、私钥/证书文件名；`.env*` 候选路径扫描为空。
- 只对源码与配置候选做了路径/内容模式检查，不打印任何凭据值。两处命中位于消息中心测试夹具，使用 `localhost` / `example.test` 和合成认证/令牌样例，属于测试负例，不是生产凭据。命中文件为 `green-resources-manager/src/tests/message-current-fixture-admission.spec.ts` 与 `green-resources-manager/src/tests/round23-message-center-r4-visual-harness.spec.ts`。
- 仅发现上述 Ruffle EXE/MSI 两个已跟踪的大文件。未读真实数据、未运行测试、未写代码、未执行 Git 写入或推送。

## 交接

实际推送前仍由主任务核对本次暂存区 diff、目标远端/分支与可见性，并确认只包含获准的阶段文件。此审查只给出路径范围和元数据风险，不构成完整源码验收或推送确认。
