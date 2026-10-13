# Green Resources Manager（绿色资源管理器）

## 当前开发状态（2026-10-14）

当前开发分支：[amadeus/resource-manager-refresh](https://github.com/sukeyase/resourcemanage/tree/amadeus/resource-manager-refresh)。
这是开发版本，尚未完成原生桌面和安装包验收，也没有合并到主分支。

资源组保存/退出握手、卡片与资源搜索、备份正确性，以及 Linux 路径和可写数据目录等改进已进入本分支。
最新 TypeScript 检查和生产构建通过；完整测试为 **9,813 通过、155 失败、1 跳过**，不能视为全量验收通过。

请先阅读 [当前发布验收状态](green-resources-manager/docs/release-status.md)，其中列明已实现功能、
剩余失败、真实桌面验收清单和功能边界。快照备份目前仅支持创建与校验，不提供可执行恢复；
不安全的在线存储搬迁已停用，已有自定义库加载不变。Linux 仍需独立实机验收。

本快照缺少部分历史 `deepseek-tasks` 文档；旧链接与历史测试记录不能替代当前版本验证。
提交不包含个人 SaveData/Backups、依赖和构建产物。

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
