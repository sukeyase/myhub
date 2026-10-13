# Green Resources Manager

For development/AI tasks, start with [current status and permissions](deepseek-tasks/CURRENT-STATE.md), the [development workflow](deepseek-tasks/DEVELOPMENT-WORKFLOW.md), and the [active task index](deepseek-tasks/PROMPT-INDEX.md). The manual setup commands below do not authorize automatic installation, rebuilds, uploads or access to real user data.

**A Windows desktop application for managing local multimedia resources — games, comics, images, videos, audio, novels, websites and more — with gamification elements.**

[![Version](https://img.shields.io/badge/version-0.7.5-blue.svg)](https://github.com/sukeyase/resourcemanage) [![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE) [![Platform](https://img.shields.io/badge/platform-Windows-blue.svg)](#) [![Vue](https://img.shields.io/badge/Vue-3-4FC08D.svg)](https://vuejs.org/) [![Electron](https://img.shields.io/badge/Electron-29-47848F.svg)](https://www.electronjs.org/)

The in-app Help page explains record versus physical-file deletion, storage binding, and batch-import principles.

## 📑 Table of Contents

* [Introduction](#-introduction)
* [Features](#-features)
* [Tech Stack](#-tech-stack)
* [Development](#-development)
* [Third-party Notices](#-third-party-notices)
* [License](#-license)

## 📖 Introduction

Green Resources Manager is a desktop app for local resource collectors. When your games, comics, videos and novels outgrow folder-based organization, it offers a unified interface to browse, search, categorize and launch all kinds of multimedia resources.

The project is under active development. Current version: **0.7.5**.

## ✨ Features

* **Unified management** for games, comics, images, videos, audio, novels and websites — with system & custom categories, tags and multi-dimensional filtering
* **Built-in viewers** for images, comics, PDF, TXT, EPUB and video; system default opening is still available
* **Resource packages & folders** to group related resources and browse them together
* **Favorites & history**: favorites, recently viewed, continue reading (novel progress) and recently played
* **Local recommendation engine** based on your local library
* **Gaming experience**: one-click game launch, play-time tracking, in-game screenshots; Flash support via Ruffle
* **Batch import & auto-extraction** with a common-password dictionary for archives
* **Gamification**: achievements, desktop pet and more (rolling out progressively)
* **Three themes** (A / B / D) with dedicated characters, icons and art styles
* **Four languages**: 简体中文 / 繁體中文 / English / 日本語
* **Local-first data**: everything is stored locally (SQLite) with automatic backups

## 🛠️ Tech Stack

* **Desktop**: Electron 29
* **Frontend**: Vue 3
* **Language**: TypeScript
* **Build**: Vite
* **Storage**: better-sqlite3
* **Testing**: Vitest (5000+ test cases)

## 🧑‍💻 Development

### Prerequisites

* Node.js (LTS recommended)
* npm

### Build Steps

```shell
# 1. Enter the app directory
cd green-resources-manager

# 2. Install dependencies
npm install

# 3. Electron startup uses the project's verified native-preparation hook
# preelectron-dev may download/rebuild modules; AI tasks need explicit permission

# 4. Development mode (Vite + Electron)
npm run electron-dev

# 5. Build the installer
npm run electron-build

# 6. Run tests
npm run test:run
```

Node tests and Electron require different native ABIs. The test:run pretest hook prepares the Node module; this does not prove Electron can load it. Acceptance uses isolated data and dependencies. See CURRENT for the actual environment blocker; a Vite build is not a runtime Electron check.

## 📦 Third-party Notices

* [Ruffle](https://ruffle.rs) is used to run Flash games (distributed under its own license, see `green-resources-manager/src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/LICENSE.md`)
* EPUB reader design references [vue-epub-reader](https://github.com/lyh-create/vue-epub-reader)
* All other third-party components retain their own licenses

## 📄 License

This project is licensed under the [MIT License](LICENSE).
