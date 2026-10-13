# Green Resources Manager（绿色资源管理器）

## 当前开发状态（2026-10-13）

当前开发源码快照：[codex/state-snapshot-20261013](https://github.com/sukeyase/resourcemanage/tree/codex/state-snapshot-20261013)。主分支本轮仅更新此状态说明，保留此前代码基线；下面的近期结果与阻断对应开发快照，不代表主分支已集成这些改动。快照直接包含当前 `fun-ui` 源码以保留本地 UI 改动，本地日常工作区的子模块结构保持不变。

本项目正在重构和桌面可用版收口。这里记录的是**开发中源码快照，不是稳定发行版**；目前仍有已确认的编译和退出编号处理缺陷，不能把分项测试通过理解为整个应用已经验收。

### 已有实现

| 模块 | 当前基础 | 尚待闭合 |
| --- | --- | --- |
| 公共工作区 | 新导航、侧栏、资源卡片、树与 Tag 筛选、右侧详情/推荐、底部分页已有实现和分项回归 | 同版宽窄窗口、缩放、键盘及文件夹窗口完整实机矩阵 |
| 核心资源管理 | 分类、搜索/收藏、批量导入、记录移除、消息与资料设置已有实现 | 同版“导入→分类/Tag→浏览→推荐→搜索/收藏→打开→重启”的完整成功/失败链 |
| 游戏与查看器 | 游戏启动配置、启动确认/防重复、时长归属，以及 TXT/PDF/EPUB、图片漫画、视频音频入口已有受控证据 | 真实 Windows 启动、外部工具适配、格式打开/进度重开与释放 |
| 资源组 | 手动组、跨类型成员、公开元数据和管理入口已有实现 | 真实创建对话框与局部写入退出等待的接线、完整 GUI 管理链 |
| A/B/D 主题 | A 白冰、B 奶油/鼠尾草/淡紫、D 暖蓝；主题资产、按钮语义和字体角色已有实现 | 同版主题宽窄/缩放/对比度与实际显示验收 |
| 安全与恢复 | 保留本地数据、存储绑定、记录移除与物理删除区分；备份/恢复基础和局部退出接口已有实现 | 完整页面保存聚合、renderer/Main 退出握手、恢复回退及 Windows 本地包交付 |

### 最近验证与已知阻断

- 当前 TypeScript 检查失败：`src/composables/useMediaGroups.ts:228` 引用了未声明的 `retiredMediaGroupWriteExitAttemptIds`，实际集合名为 `retiredMediaGroupWriteAttemptIds`。
- 资源组写入退出等待的首次六项受控测试：**5 通过、1 失败**。已取消的旧退出编号，在新退出尝试存在时被错误返回为 `EXIT_ATTEMPT_BUSY`，应为 `STALE_EXIT_ATTEMPT`。
- 补充后的第一项反例也已运行：**1 失败、5 明确跳过**，证明对已退休编号再次 abort 错误返回 `EXIT_NOT_PREPARED`。这不是六项全量结果。
- 修复范围已划定为一个错误集合标识及 prepare/abort/commit 的退休编号判定；修复后需重新执行类型检查与本轮相关的 **19 项**测试，目前尚未完成这轮修后验收。
- `GroupCreateDialog` 当前直接调用原生创建 API；局部 composable 测试不能代表该实际 UI 创建入口已经纳入退出等待。

以上检查在隔离 Node 测试环境中完成，不代表真实 Electron、SQLite 用户库、全部前端页面或安装包通过。没有将旧全量/性能/恢复失败因其它局部通过而清除。

### 下一步

1. 修复资源组退出编号与编译缺陷，完成相关回归。
2. 收口资源页所有已接纳保存操作及 App 与主进程的退出握手。
3. 完成同一产品版本的核心业务链、主题/窗口实机矩阵、恢复回退与 Windows 本地包。

本次 GitHub 备份请求与“阶段成功后提交”分开：开发快照可保留未完成状态，不构成阶段验收或正式发布。上传只应包含源码、项目资产、测试和必要说明；不包含个人 SaveData/Backups、依赖、构建产物、隔离运行目录或私人运行日志。

开发/AI协作先读[当前状态与权限](deepseek-tasks/CURRENT-STATE.md)、[产品计划](deepseek-tasks/MASTER-PLAN.md)、[开发与验收工作流](deepseek-tasks/DEVELOPMENT-WORKFLOW.md)和[当前任务入口](deepseek-tasks/PROMPT-INDEX.md)。[项目目录职责](deepseek-tasks/PROJECT-LAYOUT.md)、[工作树与运行根登记](deepseek-tasks/WORKSPACE-REGISTRY.md)和[当前进度](deepseek-tasks/DEVELOPMENT-PROGRESS.md)说明源码、隔离运行根与进度；唯一应用根入口见[应用目录说明](green-resources-manager/README.md)。下方为一般人工安装说明，不授予自动安装、重建、推送或真实数据验收权限。

**一款 Windows 本地多媒体资源管理器。统一管理游戏、漫画、图片、视频、音频、小说、网站等本地资源，并附带游戏化元素。**

[![Version](https://img.shields.io/badge/version-0.7.5-blue.svg)](https://github.com/sukeyase/resourcemanage) [![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE) [![Platform](https://img.shields.io/badge/platform-Windows-blue.svg)](#) [![Vue](https://img.shields.io/badge/Vue-3-4FC08D.svg)](https://vuejs.org/) [![Electron](https://img.shields.io/badge/Electron-29-47848F.svg)](https://www.electronjs.org/)

应用内帮助页说明记录与实体文件删除的区分、存储绑定和批量导入原则。

## 📑 目录

* [产品介绍](#-产品介绍)
* [项目特色](#-项目特色)
* [技术栈](#-技术栈)
* [开发指南](#️-开发指南)
* [第三方声明](#-第三方声明)
* [许可证](#-许可证)

## 📖 产品介绍

Green Resources Manager 是一款专为本地资源收藏者设计的 Windows 桌面应用。当硬盘里的游戏、漫画、视频、小说越来越多，靠文件夹分类和记忆已经不够用——它提供统一的界面来管理各类多媒体资源，让浏览、搜索、分类和启动都变得优雅高效。

项目处于活跃开发中，当前版本 **0.7.5**。

## ✨ 项目特色

* **多类型统一管理**：游戏、漫画、图片、视频、音频、小说、网站等资源，支持系统分类与自定义分类、标签与多维度筛选
* **内置查看器**：图片、漫画、PDF、TXT、EPUB、视频默认内置打开，同时保留系统默认打开方式
* **资源包与文件夹**：将相关资源组织为资源包（合集）或资源文件夹，快速进入、统一浏览
* **收藏与足迹**：收藏资源、最近浏览、继续阅读（小说进度）与最近播放
* **本地推荐引擎**：基于本地资源数据生成相似推荐
* **游戏体验**：一键启动游戏、游戏时长记录、游戏内截图；内置 Flash 支持（经 Ruffle），无需额外配置
* **批量导入与自动解压**：批量导入本地资源，压缩包自动解压（支持常用密码库）
* **游戏化元素**：成就、桌宠等游戏化功能逐步完善中
* **三套主题**：A / B / D 主题对应三位角色「绯雪」「日代千鹤」「马剃天爱星」，图标与页面体现角色性格与画风
* **四语言**：简体中文 / 繁體中文 / English / 日本語
* **数据本地化**：数据保存在本机（SQLite），自动备份，不依赖网络服务

## 🛠️ 技术栈

* **桌面框架**：Electron 29
* **前端框架**：Vue 3
* **开发语言**：TypeScript
* **构建工具**：Vite
* **数据存储**：better-sqlite3
* **测试**：Vitest（5000+ 测试用例）

## 🧑‍💻 开发指南

### 前置要求

* Node.js（推荐 LTS 版本）
* npm

### 构建步骤

```shell
# 1. 进入应用目录
cd green-resources-manager

# 2. 安装依赖
npm install

# 3. npm run electron-dev会触发preelectron-dev
# 该hook运行scripts/ensure-electron-native.cjs，可能下载预编译模块或回退到electron-rebuild
# 自动化任务不得据此直接下载或重建原生依赖；须有该操作的具体授权

# 4. 开发调试（启动 Vite + Electron）
npm run electron-dev

# 5. 构建安装包
npm run electron-build

# 6. 运行测试；test:run会触发pretest:run，再运行rebuild:node
npm run test:run
```

Node与Electron的better-sqlite3原生ABI不同。`test:run`会重建Node模块，`electron-dev`的前置脚本会先尝试获取Electron预编译模块、失败后尝试`electron-rebuild`；这些npm生命周期hook可能改写依赖或访问网络。它们属于人工安装/启动流程，不是自动化验收授权。不要在真实`SaveData`或`Backups`上运行测试或应用；需要运行应用时，须按当前批次指定的owned隔离环境和独立临时数据根执行。R的物理`node_modules`与登记的owned Node/Electron运行根分开，详见[运行根登记](deepseek-tasks/WORKSPACE-REGISTRY.md)。

依赖已存在且当前批次白名单明确时，可直接调用已有工具入口，绕开npm生命周期hook：

```shell
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vitest/vitest.mjs run src/tests/workspace-tabs-contract.spec.ts
node node_modules/vite/bin/vite.js build
```

以上仅展示TypeScript、单文件定向测试和Vite构建的直接入口，不构成本批运行授权；应在批次指定的应用/owned运行根执行，并只运行白名单内的测试。`workspace-tabs-contract.spec.ts`是现有定向用例示例，不代表全量通过。Vite Build通过不等于Electron启动、安装包或真实业务链通过。

## 📦 第三方声明

* 本项目使用 [Ruffle](https://ruffle.rs) 运行 Flash 游戏（Ruffle 按其自身许可证分发，详见 `green-resources-manager/src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/LICENSE.md`）
* EPUB 阅读器设计参考了 [vue-epub-reader](https://github.com/lyh-create/vue-epub-reader)
* 其余第三方组件保留其各自许可证

## 📄 许可证

本项目采用 [MIT License](LICENSE)。
