# 第 21 阶段 Round 1 修复报告（Codex 验收阻塞项修复）

> **日期**: 2026-08-09
> **范围**: 仅修复 Codex 验收发现的三个阻塞问题（自定义主题 ID 生产链破坏 / 主题包 IPC 伪造 sender 漏洞 / 设置页受控更新不立即应用）；不开始 Round 2
> **基线**: HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；origin.pushurl DISABLED；push.default nothing
> **性质**: 未 commit / push / publish / PR；未安装或修改依赖；未触碰真实 SaveData

---

## 一、根因

### 阻塞一：自定义主题 ID 在完整生产链中被破坏

| 位置 | 问题 |
|---|---|
| `src/models/appearance.ts` `syncLegacyProjection(settings)` | 内部执行 `normalizeAppearance(out.appearance, {})` —— 空 knownThemeIds。已安装并被识别的自定义主题 id 不在内置集、不在空集合 → 回退 `auto`。init → normalize → syncLegacyProjection 链把 `custom-ocean` 清成 `auto`，并落盘。 |
| `src/models/appearance.ts` `updateAppearanceBackground()` | 末尾 `normalizeAppearance(out.appearance, {})` 同样空集合 → 修改背景即清除当前自定义主题（appearance.themeId 变 auto）。 |
| `src/composables/useAppearance.ts` `init()` | 调用 `syncLegacyProjection({ ...migrated.settings, appearance })` 未传 knownThemeIds（known 已在 init 开头取得，但没有传下去）。 |
| `src/pages/SettingsView.vue` 加载链 | 同：`syncLegacyProjection({ ...migrated.settings, appearance })` 未传 known；`updateAppearanceBackground` 未把 knownThemeIds 传给模型函数。 |
| 连带 | `updateAppearanceBackground` 只投影 `backgroundImagePath`、不投影 legacy `theme` → 自定义主题保留后 settings.theme 与 appearance.themeId 分叉。 |

### 阻塞二：主题包 IPC 伪造 sender 漏洞

`electron/ipc/theme-package-handlers.js` 的 `defaultIsTrustedSender` 仅依赖：
`sender.isDestroyed() → false`、`senderFrame.parent === null`、`senderFrame.url === 真实应用 file URL`。
普通对象只要伪造这三个字段（无任何真实 Electron 对象）即返回 true —— 没有任何真实窗口身份校验；
子 frame 与主 frame 无身份关系校验；窗口销毁后也无权限吊销机制。

### 阻塞三：设置页受控更新不立即应用

`SettingsView.updateAppearancePath` / `updateAppearanceBackground` 只写入 `this.settings`，
从不调用 AppearanceManager —— density/fontScale/radius/shadow/accent/背景 修改后要重启才生效。
另：`applyAppearance` 是公共入口且无白名单校验（可被绕过直接写任意 themeId 进 DOM/localStorage）；
`dispose()` 置 `disposed=true` 后重新 `init()` 不会恢复系统主题监听（`updateSystemThemeListener` 开头 `if (this.disposed) return` 永久失效）。

---

## 二、修改文件

| 文件 | 修改 |
|---|---|
| `src/models/appearance.ts` | `syncLegacyProjection(settings, opts)` 新增 `opts.knownThemeIds`；`updateAppearanceBackground` opts 新增 `knownThemeIds` 并用于 normalize；背景更新同时重新投影 legacy `theme = appearance.themeId`（消除分叉） |
| `src/composables/useAppearance.ts` | `init()`：`syncLegacyProjection(..., { knownThemeIds: known })`；init 开头 `this.disposed = false`（dispose 后重新 init 恢复系统监听）；`applyAppearance` 入口统一白名单校验（非法 themeId → 拒绝且不修改 DOM，返回 boolean）；新增 `setKnownThemeIds(ids)`（白名单仍来自主进程列表）；新增 `applyControlledSettings(settings, opts)`（立即应用规范化后的完整 appearance + 背景恰好一次事件；不保存；未知 themeId 硬拒绝） |
| `src/pages/SettingsView.vue` | 加载链 `syncLegacyProjection(..., { knownThemeIds: known })` 且 `appearanceManager.setKnownThemeIds(known)`；`updateAppearancePath` / `updateAppearanceBackground` 成功写入后立即 `applyControlledSettings(r.settings, { knownThemeIds })`；background 更新传 knownThemeIds；`handleSettingUpdate('theme')` 成功时 `setKnownThemeIds`；`'settings.theme'` watcher 增加已应用去重（防双广播） |
| `electron/utils/trusted-webcontents.js`（**新增**） | 可信 webContents 登记表：id → 真实对象引用；`registerTrustedWebContents` / `unregisterTrustedWebContents` / `isTrustedSenderObject`（严格 === 身份）/ `getTrustedWebContentsIds` / `clearTrustedWebContents`（测试隔离） |
| `electron/ipc/theme-package-handlers.js` | `defaultIsTrustedSender` 重写：登记身份（同对象）→ sender 未销毁 → mainFrame 存在 → `senderFrame === sender.mainFrame`（严格同一对象）→ `parent === null` → `validateSenderFrame`（精确入口/dev origin） |
| `electron/window/main-window.js` | 创建时 `registerTrustedWebContents(mainWindow.webContents)`；`closed` 时注销（窗口销毁即失权） |
| `electron/window/folder-window.js` | 创建时 `registerTrustedWebContents(win.webContents)`；`onClosed` 注销 |

---

## 三、真实生产调用链（修复后）

```
App 启动 useAppearance.init
  → refreshKnownThemeIds()（主进程 themePackages:list 校验脱敏）
  → migrateAppearance → normalizeAppearance(known)
  → syncLegacyProjection(known)          ← 自定义主题保留
  → 应用（theme/令牌/背景）+ 仅 changed 时保存一次

SettingsView 加载
  → getKnownThemeIds() → setKnownThemeIds(manager)   ← manager 白名单与已装包同步
  → migrate → normalize(known) → syncLegacyProjection(known)   ← 自定义主题保留
  → 落盘仅当 changed

SettingsView.updateAppearancePath / updateAppearanceBackground
  → applyAppearancePath / updateAppearanceBackground(knownThemeIds)   ← 校验 + 双写
  → appearanceManager.applyControlledSettings(knownThemeIds)
      → normalize(known) → applyAppearance（入口白名单）→ 背景状态恰好一次事件
  → 持久化仍由既有 settings watcher / 保存队列负责（不重复保存、不递归）

handleSettingUpdate('theme')
  → applyAppearancePath(known) 双写 → setKnownThemeIds → settings.theme watcher
  → applyTheme → applyThemeOnly（已应用同值去重）

themePackages:list / get IPC
  → defaultIsTrustedSender：
      event.sender ∈ 登记表（主窗口/文件夹窗口 webContents，严格 === 身份）
      ∧ sender 未销毁 ∧ senderFrame === sender.mainFrame
      ∧ parent === null ∧ URL ∈ 精确入口/dev origin
```

---

## 四、IPC 信任模型（新）

| 规则 | 实现 |
|---|---|
| 1. 真实窗口身份 | `trusted-webcontents` 登记表（id → 对象引用）；仅主窗口/文件夹窗口创建处登记 |
| 2. 严格身份 | `isTrustedSenderObject`：`registered === event.sender`（同一对象）；伪造同 id 的不同对象拒绝 |
| 3. 缺/毁拒绝 | sender / mainFrame / senderFrame 任一缺失、sender 已销毁 → 拒绝 |
| 4. 主帧身份 | `event.senderFrame === event.sender.mainFrame`（严格同一对象） |
| 5. 子 frame 拒绝 | `senderFrame.parent !== null` → 拒绝 |
| 6. URL 精确校验 | 保留 `validateSenderFrame`（生产 file: 精确入口，Windows 大小写不敏感；dev localhost:5173） |
| 7. 销毁失权 | `closed` 事件 unregister → 立即拒绝 |
| 8. 不信任 renderer 参数 | 可信 id 只来自主进程窗口创建登记；不把任意 file:// 页面加入白名单 |
| 9. 错误脱敏 | 仍只返回 `theme.invalid/missing/tooLarge/unsafe` |

---

## 五、新增/修订测试（全部临时目录/mock/:memory:，禁止真实 SaveData）

### 修订 `src/tests/theme-package-ipc-contract.spec.ts`（19 → 27 项）
可信对象必须通过 `makeTrustedSender(id)` 明确登记注入建立，普通对象默认不可信。

| 用例 | 对应验收项 |
|---|---|
| 普通对象伪造正确生产 URL 且未登记 → 拒绝 | 伪造正确 URL 仍 false |
| 伪造相同 sender.id 但不是登记的真实对象 → 拒绝 | 同 id 异对象无法绕过登记关系 |
| 已登记主窗口 sender（注入）→ 通过 | 已登记主窗口通过 |
| 已登记文件夹窗口 sender → 通过 | 文件夹窗口通过 |
| 已登记但已销毁 → 拒绝；unregister 后立即拒绝 | 销毁失权 |
| sender 缺 mainFrame / senderFrame ≠ mainFrame → 拒绝 | 主帧身份 |
| 子 frame（parent≠null）→ 拒绝 | 子 frame 拒绝 |
| 错误 URL（file:///C:/evil）/ HTTP 生产 / 外域 dev → 拒绝；大小写入口 / dev origin → 通过 | URL 矩阵 |
| main.js/窗口文件契约（登记/unregister 存在） | 真实接线 |
| 其余（list/get 脱敏、主题根缺失 fail-closed、preload/global.d.ts 契约）原样 | 回归 |

### 新增 `src/tests/appearance-custom-theme-chain.spec.ts`（10 项，完整链路）
| 用例 | 覆盖 |
|---|---|
| 安装 custom-ocean → 真实 init 链后 settings/appearance 均 custom-ocean，DOM data-theme 应用 | 完整 init 链 |
| syncLegacyProjection(known) 后 themeId 与 legacy theme 都保留 | 投影保留 |
| 修改背景后 custom-ocean 不变（模型 + applyControlledSettings 立即应用） | 背景不清主题 |
| 保存并模拟重启后 custom-ocean 不变 | 重启恢复 |
| 未安装 custom-evil → 回退 auto（白名单不被取消） | 恶意 id 回退 |
| init changed 判定：已规范化 custom-ocean 不误判为需修改 | 落盘幂等 |
| SettingsView 组件级：存档含 custom-ocean + 已安装 → 加载后保留；未安装 → auto | 组件加载链 |
| handleSettingUpdate(theme=custom-ocean) → 双写 + manager 白名单同步 + 立即应用 | 受控主题路径 |
| migrateAppearance 保留结构合法包形旧值 | 迁移链 |

### 新增 `src/tests/settings-appearance-apply.spec.ts`（15 项，立即应用）
| 用例 | 覆盖 |
|---|---|
| density/fontScale/radius/shadow/accent 五项 → data-*/CSS 变量立即更新 | 无需重启 |
| themeId → data-theme 立即更新且 appearance-changed 恰好一次 | 恰好一次 |
| user / none 背景 → background-image-changed 恰好一次（路径/空路径） | 背景事件 |
| 非法枚举/类型/路径/危险键 → settings/DOM/保存/事件零副作用 | 非法零副作用 |
| 非法更新后保持上一个有效外观（不半应用） | 失败保持 |
| 自定义主题下修改外观/背景字段 → themeId 不重置 auto | 主题保留 |
| applyAppearance 未验证 id 拒绝不改 DOM；applyControlledSettings 未知 id 硬拒绝不改 DOM/背景 | 入口不可绕过 |
| dispose → 重新 init 后系统深色监听可重新建立（addEventListener 计数） | dispose/init 恢复 |

---

## 六、命令与真实结果

| 命令 | 结果 |
|---|---|
| `node --check`（5 个主进程文件：trusted-webcontents / theme-package-handlers / main-window / folder-window / validate-sender-frame） | 5/5 通过 |
| 新增/修订 3 个测试文件（theme-package-ipc-contract / appearance-custom-theme-chain / settings-appearance-apply） | **3 files / 52 passed / 0 failed** |
| 第21阶段外观+主题+窗口定向（9 文件） | **9 files / 203 passed / 0 failed / 3 skipped**（3 skipped = symlink/junction 权限测试，既有） |
| `npm run test:run`（全量，含 pretest rebuild better-sqlite3） | **181 files / 3880 passed / 0 failed / 5 skipped** |
| `npm run build` | 通过（5.05s） |
| `npx tsc --noEmit --pretty false` | **35 项错误，与基线一致**；本轮修改文件 0 错误 |
| `git diff --check` | 通过（仅既有 LF→CRLF 警告） |
| `git rev-parse HEAD` | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变） |
| `git config --get remote.origin.pushurl` | DISABLED |
| `git config --get push.default` | nothing |
| commit/push/PR/reset/checkout/clean | 均未执行 |
| package.json / package-lock.json / node_modules | 未修改、未安装 |

## 七、真实 SaveData 指纹（测试前后完全一致）

```
SaveData/database.db
SHA-256:  7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA  （前后一致）
大小:     200704 bytes                                                （前后一致）
修改时间: 2026-07-27T09:25:41.1778380Z                                  （前后一致）
```

仅读取属性/哈希，未打开数据库、未执行 SQL；所有测试均为内存/mock/临时目录。

## 八、未解决事项

- **未执行 GUI 视觉验收、未生成截图**：本环境为自动化 CLI 会话；功能正确性由 203 项阶段定向 + 3880 项全量自动化测试覆盖。等待用户/Codex 启动应用查看界面（主题切换、设置页即时生效、主题包列表）。
- 既有历史问题（未修改，非本轮范围）：`electron-updater` 顶层 require 在非打包环境崩溃；electron-builder rebuild 后 better-sqlite3 ABI 需 `npm run test:run` 恢复（已确认 0 failed）。
- 主题包安装 UI 未在本轮实现（白名单数据源为 SaveData/Themes 目录 + 主进程校验列表）；`applyAppearance` 现为白名单硬校验，后续安装流程写入主题目录后需确保 `getKnownThemeIds()` 刷新（SettingsView 加载与 manager.init 已自动刷新）。

## 九、完成标准核对

- ✅ 自定义主题 ID 在 init / 投影 / 背景更新 / 保存重启全链保留（custom-ocean 全程不变）
- ✅ 未知/恶意 ID 仍回退 auto 或硬拒绝（白名单未被取消）
- ✅ IPC sender：登记身份 + 主帧身份 + 精确 URL；伪造/同 id 异对象/子 frame/销毁 全部拒绝
- ✅ 设置页受控更新立即应用（DOM/CSS 变量/背景事件恰好一次）；非法零副作用；失败保持上一有效外观
- ✅ applyAppearance 入口白名单不可绕过；dispose → init 恢复系统监听
- ✅ 全量测试 0 failed；Build/tsc 通过；真实 SaveData 不变；未 commit/push/publish/PR
