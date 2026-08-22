# Round 2C Emoji 清理执行规范（子代理专用）

## 目标
把「正式 Vue 模板 / locale JSON / public HTML」中的 Emoji/符号图标全部清除，
使 `node scripts/check-ui-emoji.js` 通过（exit 0）。

## 总原则（必须遵守）
1. **不改业务逻辑**：不改事件、props、emits、条件、状态机、路由、删除/覆盖确认步骤。
2. **功能图标 → AppIcon**：正式功能/状态图标一律改用 `<AppIcon>` 组件渲染。
   - 模板中已经用了 `<AppIcon>` 的文件，直接复用；没用的必须**新增 import** 并（Options API 需）注册 components。
   - Options API 示例：`import AppIcon from './common/AppIcon.vue'`（按相对路径）+ `components: { AppIcon }`。
   - `<script setup>` 示例：`import AppIcon from '../../components/common/AppIcon.vue'`（按相对路径）。
   - 相对路径规则：从被改文件出发到 `src/components/common/AppIcon.vue`。
3. **装饰性文本 Emoji → 剥离为纯文本**：帮助文档标题、统计标签、正文里的装饰 Emoji
   （如 `title="🎮 游戏管理模块"`、`⏰ 时间统计`、`📊 字段`、`🔥🔥`）→ **删掉 Emoji，保留文字含义**。
   例如 `title="🎮 游戏管理模块"` → `title="游戏管理模块"`。
4. **危险操作（删除/覆盖/强制结束）必须保留明确文字和确认步骤**：只换图标，文字不能删。
5. **用户内容（资源名/tag/正文）中的 Emoji 绝不修改**。
6. 关闭按钮 `✕` → `<AppIcon name="close" decorative size="14" />`，**必须保留 aria-label 或 title**；
   原按钮若有 `:aria-label="$t('common.close')"` 保留之，若无则补 `:aria-label="$t('common.close')"`（四语言 common.close 已存在）。
7. AppIcon 用法：
   - `<AppIcon name="close" decorative size="14" />`（装饰 → aria-hidden）
   - 需要可访问名的：`<AppIcon name="..." label="..." size="16" />`（role=img）
   - `name` 传**规范键**；若值是变量（如 `item.icon`）传 `:name="resolveIconKey(item.icon)"` 且需 import resolveIconKey。
8. 不要改 console.log / 注释里的 Emoji（门禁豁免）。
9. 不要动 `<template>` 之外（script/style）的 Emoji，除非它是「正式图标配置字段」
   （如 HelpSidebar menuItems 的 `icon: '📖'` → 改为规范键 `icon: 'novel'`，并让 FunMenu 用 AppIcon 渲染）。

## Emoji → AppIcon 规范键映射（以 iconRegistry legacy map 为准）
| Emoji | 规范键 |
|---|---|
| ✕ | close |
| ✓ | check |
| ⚠️ ⚠ | warning |
| ✅ | check-circle |
| ❌ | x-circle |
| 🔍 | search |
| 📁 | folder |
| 📂 | folder-open |
| 📄 | file |
| 📚 | novel |
| 🎮 | game |
| 💾 | software |
| 🖼️ | manga |
| 🎬 | video |
| 📺 | anime |
| 🌐 | website |
| 🎵 | audio |
| 📦 | other |
| ⚙️ | settings |
| 👤 | user |
| 📢 | messages |
| ❓ | help |
| 📋 | changelog |
| ❤️ | favorites |
| ➕ | plus |
| 📥 | import |
| ✏️ | edit |
| 🗑️ | trash |
| 👁️ | eye |
| ▶ | play |
| ⏹️ | stop |
| ⏳ | spinner |
| 🔄 | refresh |
| 🔁 | repeat |
| 🔀 | shuffle |
| 🔊 | volume |
| 🔇 | volume-mute |
| ⏮️ | skip-back |
| ⏭️ | skip-forward |
| ⏸️ | pause |
| 📸 | camera |
| 📊 | chart |
| 🗜️ | archive |
| 🔖 | bookmark |
| 🔗 | link |
| 🏷️ | tag |
| 🔓 | unlock |
| 🎨 | palette |
| 🧩 | puzzle |
| 🐾 | paw |
| ⭐ | star-filled |
| ☆ | star-outline |
| 🗃️ | category-center |
| 🗂️ | folder |
| → | chevron-right |
| ← | chevron-left |
| ▲ | chevron-up |
| ▼ | chevron-down |
| ◀ | chevron-left |
| ⌂ | home |

**没有映射键的 Emoji（装饰用途）→ 直接剥离，保留文字。**
包括：🐛 💡 ☰ ➤ 🧪 📭 📝 🚫 🔌 📡 💼 🐙 📖 ✨ 📜 📧 💬 👍 ⌨ 🎯 🔥 ♂ 📷 🪙 💕 🏆 🔒 ⏰ 📅 🕒 🕐 ⏱ 📈 📷 🎲 🔔 等。

## 提交要求
- 只改分配给你的文件，别碰别人的。
- 不要运行 git 命令（不能 commit/reset/checkout/stash）。
- 不要运行测试/构建。
- 改完后跑 `node scripts/check-ui-emoji.js`（只读），把剩余「你的文件」违规清单留在最终报告里。
