# GreenResourcesManager 应用目录

本目录（R）是唯一 Vue 3 / Electron 产品源码根；仓库项目根（P）保存协作文档与隔离运行副本，R不是第二个Git仓库。当前实现、权限和进度以项目根文档为准：

- [当前状态与权限](../deepseek-tasks/CURRENT-STATE.md)
- [产品计划](../deepseek-tasks/MASTER-PLAN.md)
- [开发与验收工作流](../deepseek-tasks/DEVELOPMENT-WORKFLOW.md)
- [当前任务入口](../deepseek-tasks/PROMPT-INDEX.md)
- [项目目录职责](../deepseek-tasks/PROJECT-LAYOUT.md)
- [工作树与运行根登记](../deepseek-tasks/WORKSPACE-REGISTRY.md)
- [当前进度](../deepseek-tasks/DEVELOPMENT-PROGRESS.md)

应用内帮助页面的实现位于 [HelpView.vue](./src/pages/HelpView.vue)。

## 目录职责

- `src/`：Vue渲染端、页面、类型和测试；[渲染端源码索引](./src/README.md)说明当前模块入口。`src/fun-ui/`是已初始化子模块，保留其现有修改，不覆盖或向上游推送。
- `src/config/`与`src/configs/`用途不同：前者放渲染端的局部配置/映射（如`homeTypeChips.ts`、`petActivity.ts`），后者放资源类型定义及页面、筛选配置；Vite别名`@resources`指向`src/configs/resources/`。
- `electron/`：Electron主进程、窗口和IPC实现。
- `shared/`：当前宠物布局资产为`pet-layout.json`；渲染端的`src/config/petActivity.ts`与`src/components/pet/PetView.vue`、主进程的`electron/window/pet-window.js`读取其中的活动开关或窗口/角色几何参数。它目前是共享JSON资产，不是通用TypeScript合同层。
- R顶层的`configs/`、`public/`：应用配置及静态资源；此处`configs/`与`src/configs/`是不同路径，后者见上条。
- `scripts/`：开发、运行和原生模块准备脚本；npm生命周期hook可能重建依赖或访问网络。
- `node_modules/`：R内的物理依赖目录，与隔离运行根的依赖及原生ABI分开管理。
- 项目根 `deepseek-tasks/`：当前状态、设计、目录说明和验收证据，不是产品源码。
- 项目根 `.grm-workspaces/`：隔离运行副本和证据目录，不会自动与R同步，也不因此成为额外Git工作树或可删除目录；当前owned Node/Electron根见运行根登记。
- `SaveData/`、`Backups/`：本地个人数据，保留原文件；禁止让测试、SQLite或未授权应用运行打开、复制或清理它们。

## 直接验证入口

只有在依赖已经存在、当前批次明确授权且运行于批次指定的应用/owned环境时，才使用已安装的本地工具。以下是既有入口示例，不授予本批运行权限：

```shell
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vitest/vitest.mjs run src/tests/workspace-tabs-contract.spec.ts
node node_modules/vite/bin/vite.js build
```

测试只运行当前批次白名单中的准确spec；上述单文件示例不代表全量测试通过。需要验证完整应用时，使用[工作树与运行根登记](../deepseek-tasks/WORKSPACE-REGISTRY.md)中当前批次指定的owned Node或Electron根和独立临时数据根。Node与Electron的better-sqlite3 ABI不同；不得在一个根重建后假设另一个根仍可用，也不得接触真实`SaveData/`或`Backups/`。

`npm run test:run`会触发`pretest:run`，再调用`npm run rebuild:node`重建Node原生模块。`npm run electron-dev`会触发`preelectron-dev`，运行`ensure-electron-native.cjs`，尝试获取Electron预编译模块并在失败后回退到`electron-rebuild`；它还会启动Vite与Electron。不要把这些生命周期hook当作纯测试命令，执行重建、下载或启动前须有对应批次授权。Vite Build通过不等于Electron实际运行、安装包或业务链验收通过。
