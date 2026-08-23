# Green Resources Manager（绿色资源管理器）

**一款 Windows 本地多媒体资源管理器。统一管理游戏、漫画、图片、视频、音频、小说、网站等本地资源，并附带游戏化元素。**

[![Version](https://img.shields.io/badge/version-0.7.5-blue.svg)](https://github.com/sukeyase/resourcemanage) [![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE) [![Platform](https://img.shields.io/badge/platform-Windows-blue.svg)](#) [![Vue](https://img.shields.io/badge/Vue-3-4FC08D.svg)](https://vuejs.org/) [![Electron](https://img.shields.io/badge/Electron-29-47848F.svg)](https://www.electronjs.org/)

📖 [**帮助手册**](./help-site/index.html)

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

# 3. 原生模块与 Electron 对齐
# 若运行时报 NODE_MODULE_VERSION 不匹配，需按 Electron 29 重新编译 better-sqlite3：
npx electron-rebuild

# 4. 开发调试（启动 Vite + Electron）
npm run electron-dev

# 5. 构建安装包
npm run electron-build

# 6. 运行测试
npm run test:run
```

## 📦 第三方声明

* 本项目使用 [Ruffle](https://ruffle.rs) 运行 Flash 游戏（Ruffle 按其自身许可证分发，详见 `green-resources-manager/src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/LICENSE.md`）
* EPUB 阅读器设计参考了 [vue-epub-reader](https://github.com/lyh-create/vue-epub-reader)
* 其余第三方组件保留其各自许可证

## 📄 许可证

本项目采用 [MIT License](LICENSE)。
